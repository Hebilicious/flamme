//! Workspace state: schema indexing, file discovery, open-document overlays,
//! real-time FLM diagnostics, and LSP query execution.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;

use flamme_core::config::RustConfig;
use flamme_core::diagnostics::{Diagnostic, DiagnosticFix, Severity, SourceLocation, sort_diagnostics};
use flamme_core::extract::{
    GraphQLBlock, SourceFile, extract_graphql_blocks, extract_project, is_included,
};
use flamme_core::graphql::ast::Definition;
use flamme_core::offsets::{Offset, SourceText, to_posix};
use flamme_core::schema::{SchemaIndex, SchemaIndexOptions, build_schema_index};
use flamme_core::usage::UsageIndex;
use flamme_core::validate::{ValidateOptions, file_offset_of, prepare_project, validate_project};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::analysis::{
    AnalysisContext, FragmentIndexEntry, ReferenceTarget, apply_text_change, complete, definition,
    hover, offsets_to_range, reference_target_at_cursor, scan_block_fragments, schema_file_uri,
    schema_reference_target_at_cursor, schema_type_usage_locs,
};
use crate::docs::SchemaMeta;
use crate::protocol::{
    CodeAction, CodeActionContext, CodeDescription, CompletionList, DIAGNOSTIC_SEVERITY_ERROR,
    DIAGNOSTIC_SEVERITY_INFO, DIAGNOSTIC_SEVERITY_WARNING, DiagnosticRelatedInformation, Hover,
    Location, LspDiagnostic, OptionalVersionedTextDocumentIdentifier, Position,
    PublishDiagnosticsParams, Range, TextDocumentContentChangeEvent, TextDocumentEdit, TextEdit,
    WorkspaceEdit,
};
use crate::uri::{join_project_path, path_to_uri, relative_to_project, uri_to_path};

const ERROR_DOCS_BASE_URL: &str = "https://flamme.hebilicious.workers.dev/errors";

/// Pre-resolved project configuration and SDL injected by `flamme lsp` or tests.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePreset {
    #[serde(default)]
    pub config: Option<RustConfig>,
    #[serde(default)]
    pub schema_sdl: Option<String>,
    /// Path or label identifying the schema source.
    #[serde(default)]
    pub schema_file: Option<String>,
}

/// One editor-open document buffer overriding disk contents.
#[derive(Clone, Debug)]
struct OpenDocument {
    uri: String,
    absolute: String,
    relative: String,
    version: i64,
    text: String,
}

/// Explicit ownership state for the active schema source.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SchemaOverlay {
    /// Active schema matches the disk or preset SDL.
    Disk,
    /// An editor buffer currently owns unsaved edits to the schema file.
    Open,
}

/// Live workspace backing an initialized LSP session.
pub struct Workspace {
    config: RustConfig,
    schema_file: String,
    schema_uri: Option<String>,
    disk_schema_sdl: String,
    schema_overlay: SchemaOverlay,
    schema_sdl: String,
    schema_source: SourceText,
    schema_lines: Vec<Offset>,
    schema_index: Option<SchemaIndex>,
    schema_meta: Option<SchemaMeta>,
    schema_error: Option<String>,
    snippet_support: bool,
    disk_files: BTreeMap<String, SourceFile>,
    open_files: HashMap<String, OpenDocument>,
    fragments: HashMap<String, FragmentIndexEntry>,
    usage_index: Option<UsageIndex>,
    fixes_by_uri: HashMap<String, Vec<(LspDiagnostic, DiagnosticFix)>>,
    published_uris: HashSet<String>,
}

impl Workspace {
    /// Initializes a workspace from an optional preset, root path, and LSP `initializationOptions`.
    pub fn load(
        preset: Option<WorkspacePreset>,
        root_dir: Option<String>,
        init_options: Option<&Value>,
        snippet_support: bool,
    ) -> Self {
        let from_init: Option<WorkspacePreset> =
            init_options.and_then(|value| serde_json::from_value(value.clone()).ok());
        let merged = merge_presets(preset, from_init);

        let project_dir = merged
            .config
            .as_ref()
            .filter(|cfg| !cfg.project_dir.is_empty())
            .map(|cfg| to_posix(&cfg.project_dir))
            .or_else(|| root_dir.map(|dir| to_posix(&dir)))
            .unwrap_or_else(|| {
                std::env::current_dir()
                    .map(|path| to_posix(&path.to_string_lossy()))
                    .unwrap_or_else(|_| ".".to_string())
            });

        let (mut config, discovered_schema_path) = match merged.config {
            Some(mut cfg) => {
                if cfg.project_dir.is_empty() {
                    cfg.project_dir = project_dir.clone();
                }
                if cfg.runtime_dir.is_empty() {
                    cfg.runtime_dir = join_project_path(&cfg.project_dir, ".flamme");
                }
                if cfg.include.is_empty() {
                    cfg.include = default_include();
                }
                if cfg.exclude.is_empty() {
                    cfg.exclude = default_exclude(&cfg.runtime_dir_name());
                }
                (cfg, None)
            }
            None => discover_config(&project_dir),
        };

        let (schema_file, schema_sdl) = if let Some(sdl) = merged.schema_sdl {
            let file = merged.schema_file.unwrap_or_else(|| "<inline>".to_string());
            (file, sdl)
        } else {
            load_schema_from_disk(&config.project_dir, discovered_schema_path.as_deref())
        };

        if !schema_file.is_empty() && !schema_file.starts_with('<') {
            let rel = relative_to_project(&config.project_dir, &schema_file);
            if !rel.is_empty() && !rel.starts_with("..") && !config.exclude.contains(&rel) {
                config.exclude.push(rel);
            }
        }

        let mut workspace = Self {
            config,
            schema_file: String::new(),
            schema_uri: None,
            disk_schema_sdl: schema_sdl.clone(),
            schema_overlay: SchemaOverlay::Disk,
            schema_sdl: String::new(),
            schema_source: SourceText::new(""),
            schema_lines: vec![0],
            schema_index: None,
            schema_meta: None,
            schema_error: None,
            snippet_support,
            disk_files: BTreeMap::new(),
            open_files: HashMap::new(),
            fragments: HashMap::new(),
            usage_index: None,
            fixes_by_uri: HashMap::new(),
            published_uris: HashSet::new(),
        };

        workspace.set_schema(&schema_file, &schema_sdl);
        workspace.reload_disk_files();
        workspace.refresh_index_only();
        workspace
    }

    /// Indexes a new schema SDL string and updates cached AST metadata.
    fn set_schema(&mut self, file: &str, sdl: &str) {
        self.schema_file = file.to_string();
        self.schema_uri = schema_file_uri(file);
        self.schema_sdl = sdl.to_string();
        self.schema_source = SourceText::new(sdl);
        self.schema_lines = self.schema_source.build_line_index();
        if sdl.trim().is_empty() {
            self.schema_index = None;
            self.schema_meta = None;
            self.schema_error = Some(
                "No GraphQL schema found. Configure `schemaPath` in `flamme.config.ts` or add `schema.graphql`."
                    .to_string(),
            );
            return;
        }
        let options = SchemaIndexOptions::from_config(&self.config);
        match build_schema_index(sdl, &options, file) {
            Ok(index) => {
                let meta = SchemaMeta::from_schema(&index);
                self.schema_meta = Some(meta);
                self.schema_index = Some(index);
                self.schema_error = None;
            }
            Err(error) => {
                self.schema_index = None;
                self.schema_meta = None;
                self.schema_error = Some(error.message);
            }
        }
    }

    /// Walks the project directory and reads all included source files from disk.
    pub fn reload_disk_files(&mut self) {
        self.disk_files.clear();
        let root = Path::new(&self.config.project_dir);
        if !root.is_dir() {
            return;
        }
        let mut discovered = Vec::new();
        walk_dir(root, &self.config, &mut discovered);
        discovered.sort_by(|a, b| a.relative.cmp(&b.relative));
        for entry in discovered {
            self.disk_files.insert(entry.relative.clone(), entry);
        }
    }

    /// Opens a document in the editor overlay and recomputes workspace diagnostics.
    pub fn did_open(
        &mut self,
        uri: String,
        version: i64,
        text: String,
    ) -> Vec<PublishDiagnosticsParams> {
        let Some(absolute) = uri_to_path(&uri) else {
            return Vec::new();
        };
        if self.is_editable_schema_path(&absolute) {
            self.schema_overlay = SchemaOverlay::Open;
            self.set_schema(&absolute, &text);
            return self.recompute_diagnostics();
        }
        let Some(relative) = self.included_relative_path(&absolute) else {
            return Vec::new();
        };
        let key = to_posix(&absolute);
        self.open_files.insert(
            key,
            OpenDocument {
                uri,
                absolute,
                relative,
                version,
                text,
            },
        );
        self.recompute_diagnostics()
    }

    /// Applies content changes to an open document and recomputes workspace diagnostics.
    pub fn did_change(
        &mut self,
        uri: &str,
        version: i64,
        changes: &[TextDocumentContentChangeEvent],
    ) -> Vec<PublishDiagnosticsParams> {
        let Some(absolute) = uri_to_path(uri) else {
            return Vec::new();
        };
        if self.is_editable_schema_path(&absolute) {
            let mut updated = self.schema_sdl.clone();
            for change in changes {
                updated = apply_text_change(&updated, change.range, &change.text);
            }
            self.schema_overlay = SchemaOverlay::Open;
            self.set_schema(&absolute, &updated);
            return self.recompute_diagnostics();
        }
        let Some(relative) = self.included_relative_path(&absolute) else {
            return Vec::new();
        };
        let key = to_posix(&absolute);
        if let Some(doc) = self.open_files.get_mut(&key) {
            for change in changes {
                doc.text = apply_text_change(&doc.text, change.range, &change.text);
            }
            doc.version = version;
        } else {
            let mut text = fs::read_to_string(&absolute).unwrap_or_default();
            for change in changes {
                text = apply_text_change(&text, change.range, &change.text);
            }
            self.open_files.insert(
                key,
                OpenDocument {
                    uri: uri.to_string(),
                    absolute,
                    relative,
                    version,
                    text,
                },
            );
        }
        self.recompute_diagnostics()
    }

    /// Handles `didSave`, refreshing the overlay or disk snapshot and recomputing diagnostics.
    pub fn did_save(&mut self, uri: &str, text: Option<String>) -> Vec<PublishDiagnosticsParams> {
        if let Some(absolute) = uri_to_path(uri) {
            if self.is_editable_schema_path(&absolute) {
                let sdl = text.unwrap_or_else(|| fs::read_to_string(&absolute).unwrap_or_default());
                self.disk_schema_sdl = sdl.clone();
                self.set_schema(&absolute, &sdl);
                return self.recompute_diagnostics();
            }
            let Some(relative) = self.included_relative_path(&absolute) else {
                return Vec::new();
            };
            if let Some(saved_text) = text {
                let key = to_posix(&absolute);
                if let Some(doc) = self.open_files.get_mut(&key) {
                    doc.text = saved_text.clone();
                }
                self.disk_files.insert(
                    relative.clone(),
                    SourceFile {
                        relative,
                        absolute,
                        text: saved_text,
                        size: 0,
                        mtime_ms: 0.0,
                    },
                );
            }
        }
        self.recompute_diagnostics()
    }

    /// Removes a document from the open overlay and restores its disk contents if present.
    pub fn did_close(&mut self, uri: &str) -> Vec<PublishDiagnosticsParams> {
        if let Some(absolute) = uri_to_path(uri) {
            if self.is_editable_schema_path(&absolute) {
                self.schema_overlay = SchemaOverlay::Disk;
                let restored =
                    fs::read_to_string(&absolute).unwrap_or_else(|_| self.disk_schema_sdl.clone());
                self.disk_schema_sdl = restored.clone();
                self.set_schema(&absolute, &restored);
                return self.recompute_diagnostics();
            }
        }
        let key = uri_to_path(uri)
            .map(|p| to_posix(&p))
            .unwrap_or_else(|| uri.to_string());
        if let Some(removed) = self.open_files.remove(&key) {
            if self.included_relative_path(&removed.absolute).is_some() {
                if let Ok(bytes) = fs::read(&removed.absolute) {
                    let text = String::from_utf8_lossy(&bytes).into_owned();
                    let size = bytes.len() as u64;
                    self.disk_files.insert(
                        removed.relative.clone(),
                        SourceFile {
                            relative: removed.relative,
                            absolute: removed.absolute,
                            text,
                            size,
                            mtime_ms: 0.0,
                        },
                    );
                } else {
                    self.disk_files.remove(&removed.relative);
                }
            }
        }
        self.recompute_diagnostics()
    }

    /// Handles watched file system changes by refreshing disk files and non-open schema.
    pub fn did_change_watched_files(&mut self, uris: &[String]) -> Vec<PublishDiagnosticsParams> {
        let mut reload_schema = false;
        for uri in uris {
            if let Some(absolute) = uri_to_path(uri) {
                if self.is_editable_schema_path(&absolute) {
                    reload_schema = true;
                }
            }
        }
        if reload_schema {
            if let Ok(sdl) = fs::read_to_string(&self.schema_file) {
                self.disk_schema_sdl = sdl.clone();
                if matches!(self.schema_overlay, SchemaOverlay::Disk) {
                    let file = self.schema_file.clone();
                    self.set_schema(&file, &sdl);
                }
            }
        }
        self.reload_disk_files();
        self.recompute_diagnostics()
    }

    pub fn completion(&self, uri: &str, position: Position) -> Option<CompletionList> {
        let (source_file, blocks) = self.document_and_blocks(uri)?;
        let ctx = self.analysis_context()?;
        complete(&source_file.text, &blocks, position, &ctx)
    }

    pub fn hover(&self, uri: &str, position: Position) -> Option<Hover> {
        let (source_file, blocks) = self.document_and_blocks(uri)?;
        let ctx = self.analysis_context()?;
        hover(&source_file.text, &blocks, position, &ctx)
    }

    pub fn definition(&self, uri: &str, position: Position) -> Option<Location> {
        let (source_file, blocks) = self.document_and_blocks(uri)?;
        let ctx = self.analysis_context()?;
        definition(&source_file.text, &blocks, position, &ctx)
    }

    /// Finds workspace-wide references to the fragment, schema field, or schema type at `position`.
    pub fn references(
        &self,
        uri: &str,
        position: Position,
        include_declaration: bool,
    ) -> Option<Vec<Location>> {
        let absolute = uri_to_path(uri)?;
        let schema = self.schema_index.as_ref()?;
        let schema_meta = self.schema_meta.as_ref()?;
        let usage = self.usage_index.as_ref()?;

        let target = if self.is_schema_path(&absolute) {
            schema_reference_target_at_cursor(
                &self.schema_source,
                &self.schema_lines,
                schema,
                position,
            )?
        } else {
            let (source_file, blocks) = self.document_and_blocks(uri)?;
            let ctx = self.analysis_context()?;
            reference_target_at_cursor(&source_file.text, &blocks, position, &ctx)?
        };

        let mut locations = Vec::new();
        let source_loc = |file: &str, line: u32, col: u32, end_line: u32, end_col: u32| Location {
            uri: self.resolve_diagnostic_uri(file),
            range: one_based_span_to_range(line, col, end_line, end_col),
        };
        let schema_loc = |schema_uri: &str, loc: flamme_core::graphql::ast::Loc| Location {
            uri: schema_uri.to_string(),
            range: offsets_to_range(
                &self.schema_lines,
                self.schema_source.utf16_len(),
                loc.start,
                loc.end,
            ),
        };

        match target {
            ReferenceTarget::Fragment { name } => {
                if let Some(spans) = usage.fragment_spreads.get(&name) {
                    locations.extend(spans.iter().map(|s| {
                        source_loc(&s.file, s.line, s.column, s.end_line, s.end_column)
                    }));
                }
                if include_declaration {
                    if let Some(entry) = self.fragments.get(&name) {
                        locations.push(Location {
                            uri: entry.uri.clone(),
                            range: entry.name_range,
                        });
                    }
                }
            }
            ReferenceTarget::SchemaMember { parent_type, name } => {
                if let Some(entry) = usage
                    .entries
                    .iter()
                    .find(|item| item.parent_type == parent_type && item.name == name)
                {
                    locations.extend(entry.sites.iter().map(|s| {
                        source_loc(&s.file, s.line, s.column, s.end_line, s.end_column)
                    }));
                }
                if include_declaration {
                    if let Some(schema_uri) = self.schema_uri.as_deref() {
                        if let Some(type_meta) = schema_meta.types.get(&parent_type) {
                            let decl_loc = type_meta
                                .fields
                                .get(&name)
                                .and_then(|field| field.name_loc)
                                .or_else(|| type_meta.enum_values.get(&name).copied());
                            if let Some(loc) = decl_loc {
                                locations.push(schema_loc(schema_uri, loc));
                            }
                        }
                    }
                }
            }
            ReferenceTarget::SchemaType { name } => {
                if let Some(spans) = usage.type_references.get(&name) {
                    locations.extend(spans.iter().map(|s| {
                        source_loc(&s.file, s.line, s.column, s.end_line, s.end_column)
                    }));
                }
                if let Some(schema_uri) = self.schema_uri.as_deref() {
                    let user_sdl_len = self.schema_source.utf16_len();
                    locations.extend(
                        schema_type_usage_locs(schema, user_sdl_len, &name)
                            .into_iter()
                            .map(|loc| schema_loc(schema_uri, loc)),
                    );
                    if include_declaration {
                        if let Some(loc) =
                            schema_meta.types.get(&name).and_then(|meta| meta.name_loc)
                        {
                            locations.push(schema_loc(schema_uri, loc));
                        }
                    }
                }
            }
        }

        locations.sort();
        locations.dedup();
        Some(locations)
    }

    /// Returns quick-fix [`CodeAction`] items overlapping `range` in `uri`.
    pub fn code_actions(
        &self,
        uri: &str,
        range: Range,
        context: &CodeActionContext,
    ) -> Option<Vec<CodeAction>> {
        let absolute = uri_to_path(uri)?;
        let relative = self.included_relative_path(&absolute)?;
        if let Some(only) = &context.only {
            let allows_quickfix = only
                .iter()
                .any(|kind| kind.is_empty() || kind == "quickfix" || kind.starts_with("quickfix."));
            if !allows_quickfix {
                return Some(Vec::new());
            }
        }

        let canonical_uri = self.resolve_diagnostic_uri(&relative);
        let Some(entries) = self.fixes_by_uri.get(&canonical_uri) else {
            return Some(Vec::new());
        };

        let mut actions = Vec::new();
        for (lsp_diag, fix) in entries {
            if !context.diagnostics.is_empty()
                && !context
                    .diagnostics
                    .iter()
                    .any(|item| item.code == lsp_diag.code && item.range == lsp_diag.range)
            {
                continue;
            }
            let matches_diag = ranges_intersect(lsp_diag.range, range);
            let matches_edit = fix.edits.iter().any(|edit| {
                self.resolve_diagnostic_uri(&edit.file) == canonical_uri
                    && ranges_intersect(fix_edit_range(edit), range)
            });
            if !matches_diag && !matches_edit {
                continue;
            }

            let mut edits_by_uri: BTreeMap<String, Vec<TextEdit>> = BTreeMap::new();
            for edit in &fix.edits {
                let target_uri = self.resolve_diagnostic_uri(&edit.file);
                edits_by_uri.entry(target_uri).or_default().push(TextEdit {
                    range: fix_edit_range(edit),
                    new_text: edit.new_text.clone(),
                });
            }

            let document_changes: Vec<TextDocumentEdit> = edits_by_uri
                .into_iter()
                .map(|(target_uri, edits)| {
                    let version = uri_to_path(&target_uri)
                        .and_then(|path| self.open_files.get(&to_posix(&path)))
                        .map(|doc| doc.version);
                    TextDocumentEdit {
                        text_document: OptionalVersionedTextDocumentIdentifier {
                            uri: target_uri,
                            version,
                        },
                        edits,
                    }
                })
                .collect();

            actions.push(CodeAction {
                title: fix.title.clone(),
                kind: "quickfix".to_string(),
                diagnostics: Some(vec![lsp_diag.clone()]),
                is_preferred: Some(true),
                edit: WorkspaceEdit { document_changes },
            });
        }

        Some(actions)
    }

    /// Re-extracts and validates the entire workspace (with open overlays), returning
    /// `textDocument/publishDiagnostics` payloads for all affected URIs.
    pub fn recompute_diagnostics(&mut self) -> Vec<PublishDiagnosticsParams> {
        let files = self.merged_files();
        let extracted = extract_project(&self.config, &files);
        let mut all_diagnostics: Vec<Diagnostic> = Vec::new();
        all_diagnostics.extend(extracted.diagnostics.iter().cloned());

        self.fragments.clear();
        self.usage_index = None;
        self.fixes_by_uri.clear();

        for doc in &extracted.documents {
            let uri = path_to_uri(&doc.file);
            let line_index = doc.source.build_line_index();
            for def in &doc.ast.definitions {
                if let Definition::Fragment(frag) = def {
                    let loc = frag.name.loc.or(frag.loc);
                    let range = match loc {
                        Some(span) => {
                            let start = file_offset_of(doc, span.start);
                            let end = file_offset_of(doc, span.end);
                            offsets_to_range(&line_index, doc.source.utf16_len(), start, end)
                        }
                        None => Range::default(),
                    };
                    self.fragments.insert(
                        frag.name.value.clone(),
                        FragmentIndexEntry {
                            name: frag.name.value.clone(),
                            type_condition: frag.type_condition.name.value.clone(),
                            uri: uri.clone(),
                            relative_path: doc.relative_path.clone(),
                            name_range: range,
                            snippet: doc.raw.trim().to_string(),
                        },
                    );
                }
            }
        }

        for file in &files {
            let blocks = extract_graphql_blocks(&self.config, file);
            let uri = path_to_uri(&file.absolute);
            scan_block_fragments(
                &uri,
                &file.relative,
                &file.text,
                &blocks,
                &mut self.fragments,
            );
        }

        if let Some(schema) = &self.schema_index {
            all_diagnostics.extend(schema.diagnostics.iter().cloned());
            let prepared = prepare_project(&self.config, schema, &extracted.documents);
            all_diagnostics.extend(prepared.diagnostics.iter().cloned());

            self.usage_index = Some(UsageIndex::build(
                schema,
                &extracted.documents,
                &prepared.index,
                false,
            ));

            let validation = validate_project(&ValidateOptions {
                schema,
                documents: &extracted.documents,
                index: &prepared.index,
                config: &self.config,
                imports: &extracted.imports,
                imported_names: &extracted.imported_names,
            });
            all_diagnostics.extend(validation);
        } else if let Some(schema_err) = &self.schema_error {
            let target_file = if self.schema_file.is_empty() || self.schema_file.starts_with('<') {
                "flamme.config.ts".to_string()
            } else {
                relative_to_project(&self.config.project_dir, &self.schema_file)
            };
            all_diagnostics.push(Diagnostic {
                code: "FLM2002".to_string(),
                severity: Severity::Error,
                message: schema_err.clone(),
                location: SourceLocation {
                    file: target_file,
                    line: 1,
                    column: 1,
                    length: 1,
                },
                related: None,
                hint: None,
                fix: None,
            });
        }

        sort_diagnostics(&mut all_diagnostics);

        let file_texts: HashMap<String, SourceText> = files
            .iter()
            .map(|file| (path_to_uri(&file.absolute), SourceText::new(&file.text)))
            .collect();

        let mut grouped: BTreeMap<String, Vec<LspDiagnostic>> = BTreeMap::new();
        for diag in &all_diagnostics {
            let uri = self.resolve_diagnostic_uri(&diag.location.file);
            let lsp_diag = self.to_lsp_diagnostic(diag, file_texts.get(&uri));
            if let Some(fix) = &diag.fix {
                self.fixes_by_uri
                    .entry(uri.clone())
                    .or_default()
                    .push((lsp_diag.clone(), fix.clone()));
            }
            grouped.entry(uri).or_default().push(lsp_diag);
        }

        let mut next_published: HashSet<String> = HashSet::new();
        let mut notifications: Vec<PublishDiagnosticsParams> = Vec::new();

        let open_version_by_uri: HashMap<&str, i64> = self
            .open_files
            .values()
            .map(|doc| (doc.uri.as_str(), doc.version))
            .collect();

        for (uri, diagnostics) in &grouped {
            next_published.insert(uri.clone());
            notifications.push(PublishDiagnosticsParams {
                uri: uri.clone(),
                version: open_version_by_uri.get(uri.as_str()).copied(),
                diagnostics: diagnostics.clone(),
            });
        }

        for old_uri in &self.published_uris {
            if !next_published.contains(old_uri) {
                notifications.push(PublishDiagnosticsParams {
                    uri: old_uri.clone(),
                    version: open_version_by_uri.get(old_uri.as_str()).copied(),
                    diagnostics: Vec::new(),
                });
            }
        }

        for open in self.open_files.values() {
            if !next_published.contains(&open.uri) && !self.published_uris.contains(&open.uri) {
                notifications.push(PublishDiagnosticsParams {
                    uri: open.uri.clone(),
                    version: Some(open.version),
                    diagnostics: Vec::new(),
                });
            }
        }

        self.published_uris = next_published;
        notifications
    }

    /// Populates fragment and list indices without publishing diagnostics.
    fn refresh_index_only(&mut self) {
        let _ = self.recompute_diagnostics();
        self.published_uris.clear();
    }

    /// Builds an [`AnalysisContext`] when a valid schema is loaded.
    fn analysis_context(&self) -> Option<AnalysisContext<'_>> {
        let schema = self.schema_index.as_ref()?;
        let schema_meta = self.schema_meta.as_ref()?;
        Some(AnalysisContext {
            schema,
            schema_meta,
            schema_source: &self.schema_source,
            schema_lines: &self.schema_lines,
            schema_uri: self.schema_uri.as_deref(),
            fragments: &self.fragments,
            snippet_support: self.snippet_support,
        })
    }

    /// Resolves the current text and GraphQL blocks for `uri` (preferring open overlays).
    fn document_and_blocks(&self, uri: &str) -> Option<(SourceFile, Vec<GraphQLBlock>)> {
        let absolute = uri_to_path(uri)?;
        let relative = self.included_relative_path(&absolute)?;
        let key = to_posix(&absolute);
        let source_file = if let Some(open) = self.open_files.get(&key) {
            SourceFile {
                relative: open.relative.clone(),
                absolute: open.absolute.clone(),
                text: open.text.clone(),
                size: open.text.len() as u64,
                mtime_ms: 0.0,
            }
        } else if let Some(disk) = self.disk_files.get(&relative) {
            disk.clone()
        } else {
            let text = fs::read_to_string(&absolute).ok()?;
            let size = text.len() as u64;
            SourceFile {
                relative,
                absolute,
                text,
                size,
                mtime_ms: 0.0,
            }
        };
        let blocks = extract_graphql_blocks(&self.config, &source_file);
        Some((source_file, blocks))
    }

    /// Merges disk files with open-document overlays, sorted by relative path.
    fn merged_files(&self) -> Vec<SourceFile> {
        let mut by_relative: BTreeMap<String, SourceFile> = self.disk_files.clone();
        for open in self.open_files.values() {
            by_relative.insert(
                open.relative.clone(),
                SourceFile {
                    relative: open.relative.clone(),
                    absolute: open.absolute.clone(),
                    text: open.text.clone(),
                    size: open.text.len() as u64,
                    mtime_ms: 0.0,
                },
            );
        }
        by_relative.into_values().collect()
    }

    /// Returns the project-relative posix path when `absolute` lies strictly inside
    /// `project_dir` and matches `config.include` / `exclude`.
    fn included_relative_path(&self, absolute: &str) -> Option<String> {
        let root = to_posix(&self.config.project_dir)
            .trim_end_matches('/')
            .to_string();
        let target = to_posix(absolute);
        let relative = target.strip_prefix(&format!("{root}/"))?;
        if relative.is_empty()
            || relative.starts_with('/')
            || relative.split('/').any(|segment| segment == "..")
        {
            return None;
        }
        if !is_included(&self.config, relative) {
            return None;
        }
        Some(relative.to_string())
    }

    /// True when `absolute` points to the workspace's active schema file.
    fn is_schema_path(&self, absolute: &str) -> bool {
        if self.schema_file.is_empty() || self.schema_file.starts_with('<') {
            return false;
        }
        to_posix(&self.schema_file) == to_posix(absolute)
    }

    /// True when `absolute` points to a raw SDL schema file (not a converted introspection JSON file).
    fn is_editable_schema_path(&self, absolute: &str) -> bool {
        self.is_schema_path(absolute) && !self.schema_file.to_ascii_lowercase().ends_with(".json")
    }

    /// Converts a diagnostic's relative or absolute file path into a `file://` URI,
    /// preferring the client's open URI when the file is open in the editor.
    fn resolve_diagnostic_uri(&self, file: &str) -> String {
        let abs = join_project_path(&self.config.project_dir, file);
        let key = to_posix(&abs);
        if let Some(open) = self.open_files.get(&key) {
            return open.uri.clone();
        }
        path_to_uri(&abs)
    }

    fn to_lsp_diagnostic(&self, diag: &Diagnostic, source: Option<&SourceText>) -> LspDiagnostic {
        let range = source_location_to_range(&diag.location, source);
        let severity = match diag.severity {
            Severity::Error => DIAGNOSTIC_SEVERITY_ERROR,
            Severity::Warning => DIAGNOSTIC_SEVERITY_WARNING,
            Severity::Info => DIAGNOSTIC_SEVERITY_INFO,
        };
        let message = match &diag.hint {
            Some(hint) => format!("{}\n\nhint: {hint}", diag.message),
            None => diag.message.clone(),
        };
        let related_information = diag.related.as_ref().map(|items| {
            items
                .iter()
                .map(|entry| DiagnosticRelatedInformation {
                    location: Location {
                        uri: self.resolve_diagnostic_uri(&entry.location.file),
                        range: source_location_to_range(&entry.location, None),
                    },
                    message: entry.message.clone(),
                })
                .collect()
        });
        LspDiagnostic {
            range,
            severity,
            code: diag.code.clone(),
            code_description: Some(CodeDescription {
                href: format!("{ERROR_DOCS_BASE_URL}/{}", diag.code),
            }),
            source: "flamme".to_string(),
            message,
            related_information,
        }
    }
}

fn fix_edit_range(edit: &flamme_core::diagnostics::TextFixEdit) -> Range {
    Range {
        start: Position {
            line: edit.start_line,
            character: edit.start_column,
        },
        end: Position {
            line: edit.end_line,
            character: edit.end_column,
        },
    }
}

/// True when two LSP ranges overlap, or a zero-width cursor sits within the other range.
fn ranges_intersect(a: Range, b: Range) -> bool {
    if a.start == a.end {
        b.start <= a.start && a.start <= b.end
    } else if b.start == b.end {
        a.start <= b.start && b.start <= a.end
    } else {
        a.start < b.end && b.start < a.end
    }
}

/// Converts 1-based UTF-16 start and end coordinates into a 0-based LSP [`Range`].
fn one_based_span_to_range(line: u32, column: u32, end_line: u32, end_column: u32) -> Range {
    let start = Position {
        line: line.saturating_sub(1),
        character: column.saturating_sub(1),
    };
    let end = Position {
        line: end_line.max(line).saturating_sub(1),
        character: end_column.saturating_sub(1),
    };
    Range {
        start,
        end: end.max(start),
    }
}

/// Converts a 1-based UTF-16 [`SourceLocation`] into a 0-based UTF-16 LSP [`Range`].
fn source_location_to_range(loc: &SourceLocation, source: Option<&SourceText>) -> Range {
    let line = loc.line.saturating_sub(1);
    let start_char = loc.column.saturating_sub(1);
    let length = loc.length.max(1);
    let end_char = match source {
        Some(text) => {
            let line_index = text.build_line_index();
            let line_start = line_index.get(line as usize).copied().unwrap_or(0);
            let next_start = line_index
                .get(line as usize + 1)
                .copied()
                .unwrap_or(text.utf16_len());
            let line_len = next_start.saturating_sub(line_start);
            (start_char + length).min(line_len.max(start_char + 1))
        }
        None => start_char + length,
    };
    Range {
        start: Position {
            line,
            character: start_char,
        },
        end: Position {
            line,
            character: end_char,
        },
    }
}

/// Merges a host-supplied preset with client `initializationOptions`.
fn merge_presets(
    host: Option<WorkspacePreset>,
    client: Option<WorkspacePreset>,
) -> WorkspacePreset {
    match (host, client) {
        (Some(mut a), Some(b)) => {
            if b.config.is_some() {
                a.config = b.config;
            }
            if b.schema_sdl.is_some() {
                a.schema_sdl = b.schema_sdl;
            }
            if b.schema_file.is_some() {
                a.schema_file = b.schema_file;
            }
            a
        }
        (Some(a), None) => a,
        (None, Some(b)) => b,
        (None, None) => WorkspacePreset::default(),
    }
}

/// Default discovery globs when no config file specifies `include`.
fn default_include() -> Vec<String> {
    vec!["**/*.{vue,ts,tsx,gql,graphql}".to_string()]
}

/// Default exclusion globs when no config file specifies `exclude`.
fn default_exclude(runtime_dir_name: &str) -> Vec<String> {
    vec![
        "**/*.d.ts".to_string(),
        "**/node_modules/**".to_string(),
        "**/.git/**".to_string(),
        "**/dist/**".to_string(),
        format!("{runtime_dir_name}/**"),
    ]
}

/// Discovers a fallback [`RustConfig`] and optional `schemaPath` from project files.
fn discover_config(project_dir: &str) -> (RustConfig, Option<String>) {
    let mut config = RustConfig {
        project_dir: project_dir.to_string(),
        runtime_dir: join_project_path(project_dir, ".flamme"),
        include: default_include(),
        exclude: default_exclude(".flamme"),
        ..RustConfig::default()
    };
    let mut schema_path: Option<String> = None;

    let json_config = join_project_path(project_dir, "flamme.config.json");
    if let Ok(raw) = fs::read_to_string(&json_config) {
        if let Ok(value) = serde_json::from_str::<Value>(&raw) {
            if let Some(path) = value.get("schemaPath").and_then(Value::as_str) {
                if schema_path.is_none() {
                    schema_path = Some(path.to_string());
                }
            }
            if let Some(arr) = value.get("include").and_then(Value::as_array) {
                let items: Vec<String> = arr
                    .iter()
                    .filter_map(Value::as_str)
                    .map(String::from)
                    .collect();
                if !items.is_empty() {
                    config.include = items;
                }
            }
            if let Some(arr) = value.get("exclude").and_then(Value::as_array) {
                let items: Vec<String> = arr
                    .iter()
                    .filter_map(Value::as_str)
                    .map(String::from)
                    .collect();
                if !items.is_empty() {
                    config.exclude = items;
                }
            }
            if let Some(runtime) = value.get("runtimeDir").and_then(Value::as_str) {
                config.runtime_dir = join_project_path(project_dir, runtime);
            }
        }
    }

    if schema_path.is_none() {
        for name in [
            "flamme.config.ts",
            "flamme.config.mts",
            "flamme.config.js",
            "flamme.config.mjs",
        ] {
            let candidate = join_project_path(project_dir, name);
            if let Ok(raw) = fs::read_to_string(&candidate) {
                if let Some(found) = extract_string_property(&raw, "schemaPath") {
                    schema_path = Some(found);
                    break;
                }
            }
        }
    }

    (config, schema_path)
}

/// Extracts a simple string literal property (`key: '...'` or `key: "..."`) from a TS/JS config.
fn extract_string_property(source: &str, key: &str) -> Option<String> {
    let idx = source.find(key)?;
    let after_key = &source[idx + key.len()..];
    let colon = after_key.find(':')?;
    let rest = after_key[colon + 1..].trim_start();
    let quote = rest.chars().next()?;
    if quote != '\'' && quote != '"' {
        return None;
    }
    let body = &rest[1..];
    let end = body.find(quote)?;
    Some(body[..end].to_string())
}

/// Loads schema SDL from disk using an explicit path or conventional schema file names.
fn load_schema_from_disk(project_dir: &str, explicit: Option<&str>) -> (String, String) {
    let mut candidates: Vec<String> = Vec::new();
    if let Some(path) = explicit {
        candidates.push(join_project_path(project_dir, path));
    }
    for rel in [
        "schema.graphql",
        "schema.gql",
        "server/schema.graphql",
        "server/schema.gql",
        "src/schema.graphql",
        ".flamme/schema.graphql",
    ] {
        candidates.push(join_project_path(project_dir, rel));
    }
    for candidate in candidates {
        if let Ok(sdl) = fs::read_to_string(&candidate) {
            return (candidate, sdl);
        }
    }
    (String::new(), String::new())
}

/// Depth-first directory walk discovering source files matching `config.include` / `exclude`.
fn walk_dir(dir: &Path, config: &RustConfig, out: &mut Vec<SourceFile>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<_> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .collect();
    paths.sort();

    for path in paths {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name == "node_modules" || name == ".git" || name == ".flamme" || name == "target" {
            continue;
        }
        if path.is_dir() {
            walk_dir(&path, config, out);
            continue;
        }
        if !path.is_file() {
            continue;
        }
        let absolute = to_posix(&path.to_string_lossy());
        let relative = relative_to_project(&config.project_dir, &absolute);
        if !is_included(config, &relative) {
            continue;
        }
        if let Ok(bytes) = fs::read(&path) {
            let size = bytes.len() as u64;
            let text = String::from_utf8_lossy(&bytes).into_owned();
            out.push(SourceFile {
                relative,
                absolute,
                text,
                size,
                mtime_ms: 0.0,
            });
        }
    }
}
