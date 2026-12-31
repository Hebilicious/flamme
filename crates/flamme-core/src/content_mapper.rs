//! Single-file TypeScript 7.1 Content Mapper emitter (`@flamme-graphql/content-mapper`).
//!
//! Each `transform` call is a pure function of `(fileName, content, cachedSchemaIndex, config)`
//! with zero cross-file filesystem reads, keeping TypeScript's `.tsbuildinfo` and watch caches
//! 100% sound. Cross-file ambient fragment spreads, `@list` registrations, and transitive keys
//! link through TypeScript `declare global` interface merging (`FlammeFragmentRegistry`,
//! `FlammeListRegistry`), so moving, creating, renaming, or editing unsaved `.gql` buffers
//! propagates natively through TypeScript's type checker.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::config::RustConfig;
use crate::contract::ArtifactKind;
use crate::glob::matches_glob;
use crate::graphql::ast::{
    Definition, Directive, Field, FragmentDefinition, Loc, OperationDefinition, OperationType,
    SchemaDocument, Selection, SelectionSet, TypeDefinition, TypeNode, TypeSystemDefinition,
    VariableDefinition,
};
use crate::graphql::{parse_document, parse_type, parse_type_system_document};
use crate::js::JsObject;
use crate::naming::{compare_names, is_identifier, json_string};
use crate::offsets::to_posix;
use crate::schema::{
    SchemaIndex, SchemaIndexOptions, SchemaTypeKind, build_schema_index, list_depth,
};
use crate::validate::{directive_string_argument, find_directive, list_fragment_action};

/// Language-service feature bitmask for mapped GraphQL tokens:
/// `Definition (8) | TypeDefinition (16) | References (64) | Rename (256) = 344`.
///
/// Omits `Hover (1)`, `Completion (4)`, `Formatting (2048)`, and `SemanticTokens (8192)` so
/// TypeScript's language server does not collide with `flamme-lsp` inside `.gql` files while
/// still providing cross-language Go-to-Definition, Find References, and Rename across
/// `.vue`/`.ts` <-> `.gql` <-> `schema.graphql`.
const GRAPHQL_SPAN_FEATURES: u32 = 8 | 16 | 64 | 256;

/// `SpanMapKind::Verbatim` from TypeScript's `contentmapper.schema.json`.
const SPAN_KIND_VERBATIM: u8 = 0;

/// One configured GraphQL client passed to [`ContentMapperProject::open`].
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapperClientSpec {
    /// Client name (`"default"` in single-client projects, or `"shop"`, `"cms"`, etc.).
    pub name: String,
    /// Full SDL text of the client's schema.
    pub schema_sdl: String,
    /// Absolute posix path to the schema file on disk, when backed by a local `.graphql`/`.gql` file.
    #[serde(default)]
    pub schema_path: Option<String>,
    /// Resolved compiler configuration for this client.
    pub config: RustConfig,
}

/// Request payload for opening a content-mapper project session.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapperOpenRequest {
    /// Absolute posix path to the project directory.
    pub project_dir: String,
    /// Optional TypeScript `rootDir` (absolute posix path); schemas outside it are inlined to avoid TS6059.
    #[serde(default)]
    pub root_dir: Option<String>,
    /// Configured clients (always at least one).
    pub clients: Vec<ContentMapperClientSpec>,
}

/// Request payload for transforming one `.gql` / `.graphql` file.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapperTransformRequest {
    /// Absolute path of the mapped file.
    pub file_name: String,
    /// Current source text (may be an unsaved editor buffer).
    pub content: String,
}

/// Mapper-authored diagnostic in UTF-16 code unit coordinates (matches `contentmapper.schema.json`).
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapperDiagnostic {
    pub message_text: String,
    pub start: usize,
    pub length: usize,
    pub code: i32,
}

/// `[virtualStart, virtualLength, originalStart, originalLength, kind, features]`
pub type SpanMapSegment = (usize, usize, usize, usize, u8, u32);

/// Response payload matching TypeScript 7.1 `TransformResult`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapperTransformResult {
    pub text: String,
    pub extension: String,
    pub mappings: Vec<SpanMapSegment>,
    pub diagnostics: Vec<ContentMapperDiagnostic>,
}

/// Cached per-client state held across `transform` calls inside an opened project.
struct CompiledClient {
    name: String,
    schema: SchemaIndex,
    schema_path: Option<String>,
    config: RustConfig,
}

/// Persistent project session holding pre-indexed schemas for instant single-file transforms.
pub struct ContentMapperProject {
    project_dir: String,
    root_dir: Option<String>,
    clients: Vec<CompiledClient>,
}

impl ContentMapperProject {
    /// Opens a project and parses every client's schema SDL once.
    pub fn open(request: ContentMapperOpenRequest) -> Result<Self, String> {
        let project_dir = normalize_abs(&request.project_dir);
        let root_dir = request.root_dir.map(|d| normalize_abs(&d));
        let mut clients = Vec::with_capacity(request.clients.len());
        for spec in request.clients {
            let options = SchemaIndexOptions::from_config(&spec.config);
            let file_label = spec
                .schema_path
                .as_deref()
                .map(normalize_abs)
                .unwrap_or_else(|| "<inline>".to_string());
            let schema = build_schema_index(&spec.schema_sdl, &options, &file_label)
                .map_err(|err| format!("flamme content-mapper ({}): {}", spec.name, err.message))?;
            clients.push(CompiledClient {
                name: spec.name,
                schema,
                schema_path: spec.schema_path.map(|p| normalize_abs(&p)),
                config: spec.config,
            });
        }
        Ok(Self {
            project_dir,
            root_dir,
            clients,
        })
    }

    /// Transforms one `.gql` / `.graphql` source file purely from its content and cached schema.
    pub fn transform(
        &self,
        request: &ContentMapperTransformRequest,
    ) -> ContentMapperTransformResult {
        let abs_file = normalize_abs(&request.file_name);

        if let Some(client) = self
            .clients
            .iter()
            .find(|c| c.schema_path.as_deref() == Some(abs_file.as_str()))
        {
            return emit_schema_module(self, client, &abs_file, &request.content);
        }

        let Some(client) = self.client_for_file(&abs_file) else {
            return empty_module();
        };

        let parsed = match parse_document(&request.content) {
            Ok(doc) => doc,
            Err(error) => {
                let total_u16 = utf16_len(&request.content);
                let (start, length) = match error.loc {
                    Some(loc) => {
                        let s = (loc.start as usize).min(total_u16);
                        let e = (loc.end as usize).min(total_u16).max(s);
                        let len = if e > s { e - s } else { (total_u16 - s).min(1) };
                        (s, len)
                    }
                    None => (0, total_u16.min(1)),
                };
                return ContentMapperTransformResult {
                    text: "export {};\n".to_string(),
                    extension: ".ts".to_string(),
                    mappings: Vec::new(),
                    diagnostics: vec![ContentMapperDiagnostic {
                        message_text: format!("GraphQL syntax error: {}", error.message),
                        start,
                        length,
                        code: 1011,
                    }],
                };
            }
        };

        let mut operations: Vec<&OperationDefinition> = Vec::new();
        let mut fragments: Vec<&FragmentDefinition> = Vec::new();
        for def in &parsed.definitions {
            match def {
                Definition::Operation(op) => operations.push(op),
                Definition::Fragment(frag) => fragments.push(frag),
                Definition::TypeSystem(_) => {}
            }
        }

        if operations.is_empty() && fragments.is_empty() {
            return empty_module();
        }

        emit_document_module(
            self,
            client,
            &abs_file,
            &request.content,
            &operations,
            &fragments,
        )
    }

    fn client_for_file(&self, abs_file: &str) -> Option<&CompiledClient> {
        let rel = strip_dir_prefix(abs_file, &self.project_dir)?;
        for client in &self.clients {
            if matches_client(&client.config, rel) {
                return Some(client);
            }
        }
        None
    }

    fn schema_import_specifier(
        &self,
        client: &CompiledClient,
        from_abs_file: &str,
    ) -> Option<String> {
        let schema_abs = client.schema_path.as_deref()?;
        if strip_dir_prefix(schema_abs, &self.project_dir).is_none() {
            return None;
        }
        if let Some(root) = self.root_dir.as_deref() {
            if strip_dir_prefix(schema_abs, root).is_none() {
                return None;
            }
        }
        Some(relative_module_path(from_abs_file, schema_abs))
    }
}

fn empty_module() -> ContentMapperTransformResult {
    ContentMapperTransformResult {
        text: "export {};\n".to_string(),
        extension: ".ts".to_string(),
        mappings: Vec::new(),
        diagnostics: Vec::new(),
    }
}

fn normalize_abs(path: &str) -> String {
    let posix = to_posix(path);
    if posix.len() > 1 && posix.ends_with('/') {
        posix.trim_end_matches('/').to_string()
    } else {
        posix
    }
}

fn strip_dir_prefix<'a>(abs_file: &'a str, dir: &str) -> Option<&'a str> {
    let rest = abs_file.strip_prefix(dir)?;
    rest.strip_prefix('/')
}

fn matches_client(config: &RustConfig, rel_path: &str) -> bool {
    let included = config
        .include
        .iter()
        .any(|pattern| matches_glob(pattern, rel_path));
    if !included {
        return false;
    }
    let excluded = config
        .exclude
        .iter()
        .any(|pattern| matches_glob(pattern, rel_path));
    !excluded
}

fn relative_module_path(from_file: &str, to_file: &str) -> String {
    let from_dir = match from_file.rfind('/') {
        Some(idx) => &from_file[..idx],
        None => "",
    };
    let from_parts: Vec<&str> = from_dir.split('/').filter(|p| !p.is_empty()).collect();
    let to_parts: Vec<&str> = to_file.split('/').filter(|p| !p.is_empty()).collect();
    let mut common = 0usize;
    while common < from_parts.len()
        && common < to_parts.len()
        && from_parts[common] == to_parts[common]
    {
        common += 1;
    }
    let mut rel_parts: Vec<&str> = Vec::new();
    for _ in common..from_parts.len() {
        rel_parts.push("..");
    }
    for part in &to_parts[common..] {
        rel_parts.push(part);
    }
    let joined = rel_parts.join("/");
    if joined.starts_with('.') {
        joined
    } else {
        format!("./{joined}")
    }
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// Extracts the UTF-16 slice `[start..start+len]` from `original_u16` and compares it with `text`.
fn slice_matches_u16(original_u16: &[u16], start: usize, len: usize, text: &str) -> bool {
    let Some(slice) = original_u16.get(start..start.saturating_add(len)) else {
        return false;
    };
    let mut iter = text.encode_utf16();
    for &unit in slice {
        if iter.next() != Some(unit) {
            return false;
        }
    }
    iter.next().is_none()
}

/// Virtual TypeScript buffer that records valid, ordered, disjoint UTF-16 `SpanMapSegment`s.
struct MappedWriter {
    text: String,
    virtual_u16: usize,
    original_u16: Vec<u16>,
    mappings: Vec<SpanMapSegment>,
}

impl MappedWriter {
    fn new(original: &str) -> Self {
        Self {
            text: String::with_capacity(original.len().saturating_mul(3).max(512)),
            virtual_u16: 0,
            original_u16: original.encode_utf16().collect(),
            mappings: Vec::new(),
        }
    }

    fn push(&mut self, s: &str) {
        self.text.push_str(s);
        self.virtual_u16 += utf16_len(s);
    }

    fn push_line(&mut self, s: &str) {
        self.push(s);
        self.push("\n");
    }

    /// Writes `text` and, when `loc` matches `text` verbatim inside the original UTF-16 buffer,
    /// emits a `Verbatim` span mapping with `features`.
    fn push_mapped_verbatim(&mut self, text: &str, loc: Option<Loc>, features: u32) {
        let v_start = self.virtual_u16;
        let v_len = utf16_len(text);
        self.text.push_str(text);
        self.virtual_u16 += v_len;

        if v_len == 0 {
            return;
        }
        let Some(loc) = loc else {
            return;
        };
        let o_start = loc.start as usize;
        let o_end = loc.end as usize;
        let o_len = o_end.saturating_sub(o_start);
        if o_len != v_len || !slice_matches_u16(&self.original_u16, o_start, o_len, text) {
            return;
        }
        if let Some(last) = self.mappings.last() {
            if last.0 + last.1 > v_start {
                return;
            }
        }
        let overlaps_original = self
            .mappings
            .iter()
            .any(|seg| seg.2 < o_start + o_len && o_start < seg.2 + seg.3);
        if overlaps_original {
            return;
        }
        self.mappings
            .push((v_start, v_len, o_start, o_len, SPAN_KIND_VERBATIM, features));
    }

    fn finish(self, diagnostics: Vec<ContentMapperDiagnostic>) -> ContentMapperTransformResult {
        ContentMapperTransformResult {
            text: self.text,
            extension: ".ts".to_string(),
            mappings: self.mappings,
            diagnostics,
        }
    }
}

/// Emits virtual TypeScript declarations for a local `schema.graphql` file (enums, input objects,
/// and the `__FlammeSchema` / `__FlammeUnions` output-type maps consumed by `@vue/content-mapper`).
fn emit_schema_module(
    project: &ContentMapperProject,
    client: &CompiledClient,
    abs_file: &str,
    content: &str,
) -> ContentMapperTransformResult {
    let mut writer = MappedWriter::new(content);
    let mut scalar_modules: BTreeMap<String, Vec<(String, bool)>> = BTreeMap::new();
    for cfg in client.config.scalars.values() {
        if let (Some(type_name), Some(module_spec)) = (&cfg.type_name, &cfg.module) {
            let resolved_spec = if module_spec.starts_with('.') {
                let target = normalize_abs(&format!("{}/{}", project.project_dir, module_spec));
                relative_module_path(abs_file, &target)
            } else {
                module_spec.clone()
            };
            scalar_modules
                .entry(resolved_spec)
                .or_default()
                .push((type_name.clone(), cfg.default == Some(true)));
        }
    }
    for (spec, items) in scalar_modules {
        let mut defaults: Vec<String> = Vec::new();
        let mut named: Vec<String> = Vec::new();
        for (ty, is_default) in items {
            if is_default {
                if !defaults.contains(&ty) {
                    defaults.push(ty);
                }
            } else if !named.contains(&ty) {
                named.push(ty);
            }
        }
        for def_ty in defaults {
            writer.push_line(&format!(
                "import type {def_ty} from {};",
                json_string(&spec)
            ));
        }
        if !named.is_empty() {
            named.sort();
            writer.push_line(&format!(
                "import type {{ {} }} from {};",
                named.join(", "),
                json_string(&spec)
            ));
        }
    }
    let parsed: Option<SchemaDocument> = parse_type_system_document(content).ok();
    let mut def_locs: BTreeMap<String, Loc> = BTreeMap::new();
    let mut input_field_locs: BTreeMap<(String, String), Loc> = BTreeMap::new();
    if let Some(doc) = parsed {
        for def in &doc.definitions {
            if let TypeSystemDefinition::Type(type_def) = def {
                match type_def {
                    TypeDefinition::Enum(e) => {
                        if let Some(loc) = e.name.loc {
                            def_locs.entry(e.name.value.clone()).or_insert(loc);
                        }
                    }
                    TypeDefinition::InputObject(inp) => {
                        if let Some(loc) = inp.name.loc {
                            def_locs.entry(inp.name.value.clone()).or_insert(loc);
                        }
                        for f in &inp.fields {
                            if let Some(loc) = f.name.loc {
                                input_field_locs
                                    .entry((inp.name.value.clone(), f.name.value.clone()))
                                    .or_insert(loc);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    let mut enum_names: Vec<&str> = client.schema.enums.keys();
    enum_names.sort_by(|a, b| compare_names(a, b));
    for name in enum_names {
        let Some(values) = client.schema.enums.get(name) else {
            continue;
        };
        if name == "PaginateMode" || name == "CachePolicy" || name == "DedupeMatchMode" {
            continue;
        }
        let union = values
            .iter()
            .map(|v| json_string(v))
            .collect::<Vec<_>>()
            .join(" | ");
        writer.push("export type ");
        writer.push_mapped_verbatim(name, def_locs.get(name).copied(), GRAPHQL_SPAN_FEATURES);
        writer.push(" = ");
        writer.push(&union);
        writer.push_line(";");
        writer.push_line(&format!("export type {name}$options = {name};"));
    }

    let mut input_names: Vec<&str> = client.schema.input_types.keys();
    input_names.sort_by(|a, b| compare_names(a, b));
    for name in input_names {
        let Some(fields) = client.schema.input_types.get(name) else {
            continue;
        };
        writer.push("export interface ");
        writer.push_mapped_verbatim(name, def_locs.get(name).copied(), GRAPHQL_SPAN_FEATURES);
        writer.push_line(" {");
        for (field_name, type_str) in fields.iter() {
            let optional = !type_str.ends_with('!');
            let ts_type = ts_type_for_type_str(type_str, &client.schema, &client.config, false);
            writer.push("\treadonly ");
            if is_identifier(field_name) {
                writer.push_mapped_verbatim(
                    field_name,
                    input_field_locs
                        .get(&(name.to_string(), field_name.to_string()))
                        .copied(),
                    GRAPHQL_SPAN_FEATURES,
                );
            } else {
                writer.push(&json_string(field_name));
            }
            if optional {
                writer.push("?");
            }
            writer.push(": ");
            writer.push(&ts_type);
            writer.push_line(";");
        }
        writer.push_line("}");
    }

    let mut composite_types: Vec<&crate::schema::SchemaType> = client
        .schema
        .types
        .iter()
        .filter(|ty| {
            matches!(
                ty.kind,
                SchemaTypeKind::Object | SchemaTypeKind::Interface | SchemaTypeKind::Union
            )
        })
        .collect();
    composite_types.sort_by(|a, b| compare_names(&a.name, &b.name));
    writer.push_line("export interface __FlammeSchema {");
    for ty in &composite_types {
        if ty.kind == SchemaTypeKind::Union {
            let mut seen_members: BTreeSet<&str> = BTreeSet::new();
            let members = ty
                .union_types
                .iter()
                .filter(|m| seen_members.insert(m.as_str()))
                .map(|m| format!("__FlammeSchema[{}]", json_string(m)))
                .collect::<Vec<_>>()
                .join(" | ");
            writer.push("\treadonly ");
            writer.push(&ty.name);
            writer.push(": ");
            writer.push(if members.is_empty() {
                "never"
            } else {
                &members
            });
            writer.push_line(";");
            continue;
        }
        writer.push("\treadonly ");
        writer.push(&ty.name);
        writer.push_line(": {");
        writer.push("\t\treadonly __typename: ");
        if ty.kind == SchemaTypeKind::Interface {
            let possible = client.schema.possible_types_of(&ty.name);
            if possible.is_empty() {
                writer.push("string");
            } else {
                let union = possible
                    .iter()
                    .map(|m| json_string(m))
                    .collect::<Vec<_>>()
                    .join(" | ");
                writer.push(&union);
            }
        } else {
            writer.push(&json_string(&ty.name));
        }
        writer.push_line(";");
        let mut seen_fields: BTreeSet<&str> = BTreeSet::new();
        for field in &ty.fields {
            if !seen_fields.insert(field.name.as_str()) {
                continue;
            }
            writer.push("\t\treadonly ");
            if is_identifier(&field.name) {
                writer.push(&field.name);
            } else {
                writer.push(&json_string(&field.name));
            }
            writer.push(": ");
            writer.push(&schema_field_ts_type(
                &field.type_node,
                &client.schema,
                &client.config,
            ));
            writer.push_line(";");
        }
        writer.push_line("\t};");
    }
    writer.push_line("}");
    writer.finish(Vec::new())
}

/// Emits the TypeScript type of a schema output field for `__FlammeSchema`, indexing composite
/// types back into `__FlammeSchema` / `__FlammeUnions` so pure Vue plugins can project selections.
fn schema_field_ts_type(type_node: &TypeNode, schema: &SchemaIndex, config: &RustConfig) -> String {
    match type_node {
        TypeNode::NonNull(node) => schema_field_ts_type_non_null(&node.type_node, schema, config),
        other => format!(
            "{} | null",
            schema_field_ts_type_non_null(other, schema, config)
        ),
    }
}

fn schema_field_ts_type_non_null(
    type_node: &TypeNode,
    schema: &SchemaIndex,
    config: &RustConfig,
) -> String {
    match type_node {
        TypeNode::NonNull(node) => schema_field_ts_type_non_null(&node.type_node, schema, config),
        TypeNode::List(node) => {
            format!(
                "readonly ({})[]",
                schema_field_ts_type(&node.type_node, schema, config)
            )
        }
        TypeNode::Named(node) => {
            let n = node.name.value.as_str();
            if let Some(ty) = schema.named_type(n) {
                match ty.kind {
                    SchemaTypeKind::Object | SchemaTypeKind::Interface | SchemaTypeKind::Union => {
                        return format!("__FlammeSchema[{}]", json_string(n));
                    }
                    SchemaTypeKind::Enum => {
                        return n.to_string();
                    }
                    SchemaTypeKind::Scalar | SchemaTypeKind::InputObject => {}
                }
            }
            if let Some(scalar) = config.scalars.get(n)
                && let Some(type_name) = &scalar.type_name
            {
                return type_name.clone();
            }
            match n {
                "ID" | "String" => "string".to_string(),
                "Int" | "Float" => "number".to_string(),
                "Boolean" => "boolean".to_string(),
                _ => "unknown".to_string(),
            }
        }
    }
}

/// Collected cross-file metadata discovered while lowering and emitting a `.gql` file.
#[derive(Default)]
struct FileCollect {
    used_enums: BTreeSet<String>,
    used_inputs: BTreeSet<String>,
    used_scalars: BTreeSet<String>,
    list_defs: BTreeMap<String, String>,
    spread_checks: Vec<SpreadCheck>,
}

struct SpreadCheck {
    fragment_name: String,
    loc: Option<Loc>,
    compatible_owners: Vec<String>,
}

struct ExportedFragment {
    name: String,
    owner: String,
    loading: bool,
    masked_nested: Vec<String>,
    unmasked_nested: Vec<String>,
    selection: MappedSelection,
}

/// Emits virtual TypeScript for an executable `.gql` / `.graphql` file.
fn emit_document_module(
    project: &ContentMapperProject,
    client: &CompiledClient,
    abs_file: &str,
    content: &str,
    operations: &[&OperationDefinition],
    fragments: &[&FragmentDefinition],
) -> ContentMapperTransformResult {
    let mut collect = FileCollect::default();
    let mut local_fragments: BTreeSet<&str> = BTreeSet::new();
    for frag in fragments {
        local_fragments.insert(frag.name.value.as_str());
    }

    for op in operations {
        collect_variables(
            &op.variable_definitions,
            &client.schema,
            &client.config,
            &mut collect,
        );
        let root_type = operation_root_type(op.operation, &client.schema);
        collect_selection(
            &op.selection_set,
            &root_type,
            &client.schema,
            &client.config,
            &mut collect,
        );
    }
    for frag in fragments {
        collect_variables(
            &frag.variable_definitions,
            &client.schema,
            &client.config,
            &mut collect,
        );
        collect_selection(
            &frag.selection_set,
            &frag.type_condition.name.value,
            &client.schema,
            &client.config,
            &mut collect,
        );
    }
    expand_reachable_inputs(&client.schema, &client.config, &mut collect);

    let mut body = MappedWriter::new(content);
    let client_key = json_string(&client.name);
    let mut exported_fragments: Vec<ExportedFragment> = Vec::new();
    let mut default_candidate: Option<String> = None;

    let local_fragment_owners: BTreeMap<String, String> = fragments
        .iter()
        .map(|f| (f.name.value.clone(), f.type_condition.name.value.clone()))
        .collect();

    let lower_ctx = LowerCtx {
        schema: &client.schema,
        config: &client.config,
        local_fragment_owners: &local_fragment_owners,
    };

    for frag in fragments {
        let name = &frag.name.value;
        let owner = &frag.type_condition.name.value;
        let loading = find_directive(&frag.directives, "loading").is_some();
        let lowered = lower_selection(&lower_ctx, &frag.selection_set, LowerScope::root(owner));

        let mut masked_nested: Vec<String> = lowered
            .masked_spreads
            .keys()
            .into_iter()
            .filter(|s| *s != name.as_str())
            .map(str::to_string)
            .collect();
        masked_nested.sort_by(|a, b| compare_names(a, b));
        masked_nested.dedup();

        let mut unmasked_nested: Vec<String> = lowered
            .unmasked_spreads
            .keys()
            .into_iter()
            .filter(|s| *s != name.as_str())
            .map(str::to_string)
            .collect();
        unmasked_nested.sort_by(|a, b| compare_names(a, b));
        unmasked_nested.dedup();

        let mut direct_spreads: Vec<String> = vec![name.clone()];
        direct_spreads.extend(masked_nested.iter().cloned());
        direct_spreads.sort_by(|a, b| compare_names(a, b));
        direct_spreads.dedup();

        body.push("export type ");
        body.push(name);
        body.push_line("$key = {");
        body.push_line("\treadonly \" $fragments\": {");
        for spread_name in &direct_spreads {
            body.push("\t\treadonly ");
            body.push(&quote_key(spread_name));
            body.push_line(": FragmentRef | undefined;");
        }
        body.push("\t}");
        for nested in &unmasked_nested {
            body.push(&format!(
                " & __FlammeMaybeRefs<__FlammeFragmentNestedSpreads<{client_key}, {}>>",
                json_string(nested),
            ));
        }
        body.push_line(";");
        body.push_line("};");
        body.push_line("");

        let mut emit_ctx = EmitCtx {
            schema: &client.schema,
            config: &client.config,
            client_name: &client.name,
            collect: &mut collect,
        };

        body.push("export type ");
        body.push(name);
        body.push("$data = ");
        emit_selection_type(
            &mut body,
            &mut emit_ctx,
            &lowered,
            owner,
            EmitMode::FragmentData { loading },
            0,
            true,
        );
        body.push_line(";");

        body.push("export type ");
        body.push(name);
        body.push("$unmasked = ");
        emit_selection_type(
            &mut body,
            &mut emit_ctx,
            &lowered,
            owner,
            EmitMode::Unmasked,
            0,
            false,
        );
        body.push_line(";");

        let input_type_name = if frag.variable_definitions.is_empty() {
            "never".to_string()
        } else {
            emit_variables_type(
                &mut body,
                name,
                &frag.variable_definitions,
                &[],
                &client.schema,
                &client.config,
            );
            format!("{name}$input")
        };

        body.push_line(&format!(
            "export type {name} = Artifact<'fragment', {name}$data, {input_type_name}, {name}$key>;"
        ));
        body.push_line(&format!("export type {name}$artifact = {name};"));
        body.push("export declare const ");
        body.push_mapped_verbatim(name, frag.name.loc, GRAPHQL_SPAN_FEATURES);
        body.push_line(&format!(": {name};"));
        body.push_line("");

        exported_fragments.push(ExportedFragment {
            name: name.clone(),
            owner: owner.clone(),
            loading,
            masked_nested,
            unmasked_nested,
            selection: lowered,
        });
    }

    for op in operations {
        let name = match &op.name {
            Some(n) => n.value.clone(),
            None => continue,
        };
        let root_type = operation_root_type(op.operation, &client.schema);
        let kind_str = op.operation.as_str();
        let has_loading = has_any_loading_directive(op);
        let lowered = lower_selection(&lower_ctx, &op.selection_set, LowerScope::root(&root_type));

        let mut emit_ctx = EmitCtx {
            schema: &client.schema,
            config: &client.config,
            client_name: &client.name,
            collect: &mut collect,
        };

        body.push("export type ");
        body.push(&name);
        body.push("$result = ");
        emit_selection_type(
            &mut body,
            &mut emit_ctx,
            &lowered,
            &root_type,
            EmitMode::OperationResult { has_loading },
            0,
            true,
        );
        if has_loading {
            body.push(" | ");
            emit_selection_type(
                &mut body,
                &mut emit_ctx,
                &lowered,
                &root_type,
                EmitMode::LoadingFrame {
                    cascading: find_directive(&op.directives, "loading").is_some(),
                },
                0,
                true,
            );
        }
        body.push_line(";");

        let extra_vars = collect_paginate_variables(&op.selection_set, &root_type, &client.schema);
        emit_variables_type(
            &mut body,
            &name,
            &op.variable_definitions,
            &extra_vars,
            &client.schema,
            &client.config,
        );

        body.push("export type ");
        body.push(&name);
        body.push("$unmasked = ");
        emit_selection_type(
            &mut body,
            &mut emit_ctx,
            &lowered,
            &root_type,
            EmitMode::Unmasked,
            0,
            false,
        );
        body.push_line(";");

        if op.operation == OperationType::Mutation {
            body.push("export type ");
            body.push(&name);
            body.push("$optimistic = ");
            emit_selection_type(
                &mut body,
                &mut emit_ctx,
                &lowered,
                &root_type,
                EmitMode::Optimistic,
                0,
                false,
            );
            body.push_line(";");
        }

        let mut labels: BTreeSet<String> = BTreeSet::new();
        collect_incremental_labels(&op.selection_set, &mut labels);
        for label in labels {
            let helper = pascal_case(&label);
            body.push_line(&format!(
                "export declare function is{helper}Ready(result: QueryResult<{name}$result>): boolean;"
            ));
            body.push_line(&format!(
                "export declare function has{helper}<T>(value: Incremental<T>): value is T;"
            ));
        }

        body.push_line(&format!(
            "export type {name} = Artifact<'{kind_str}', {name}$result, {name}$input, never>;"
        ));
        body.push_line(&format!("export type {name}$artifact = {name};"));
        body.push("export declare const ");
        if let Some(op_name) = &op.name {
            body.push_mapped_verbatim(&name, op_name.loc, GRAPHQL_SPAN_FEATURES);
        } else {
            body.push(&name);
        }
        body.push_line(&format!(": {name};"));
        body.push_line("");
    }

    if operations.len() == 1 {
        if let Some(op_name) = &operations[0].name {
            default_candidate = Some(op_name.value.clone());
        }
    } else if operations.is_empty() && fragments.len() == 1 {
        default_candidate = Some(fragments[0].name.value.clone());
    }
    if let Some(def_name) = default_candidate {
        body.push_line(&format!("export default {def_name};"));
    }

    if !exported_fragments.is_empty() || !collect.list_defs.is_empty() {
        body.push_line("");
        body.push_line("declare global {");
        if !exported_fragments.is_empty() {
            body.push_line("\tinterface FlammeFragmentRegistry {");
            for frag in &exported_fragments {
                let entry_key = json_string(&format!("{}:{}", client.name, frag.name));
                let mut nested_terms: Vec<String> = Vec::new();
                for nested in &frag.masked_nested {
                    nested_terms.push(format!(
                        "__FlammeFragmentSpreads<{client_key}, {}>",
                        json_string(nested),
                    ));
                }
                for nested in &frag.unmasked_nested {
                    nested_terms.push(format!(
                        "__FlammeFragmentNestedSpreads<{client_key}, {}>",
                        json_string(nested),
                    ));
                }
                let mut spreads_expr =
                    format!("{{ readonly {}: FragmentRef }}", quote_key(&frag.name));
                for term in &nested_terms {
                    spreads_expr.push_str(&format!(" & {term}"));
                }
                let nested_field = if nested_terms.is_empty() {
                    String::new()
                } else {
                    format!(" readonly nestedSpreads: {};", nested_terms.join(" & "))
                };
                body.push(&format!(
                    "\t\treadonly {entry_key}: {{ readonly owner: {}; readonly key: {}$key; readonly spreads: {spreads_expr};{nested_field} readonly inlined: ",
                    json_string(&frag.owner),
                    frag.name,
                ));
                if frag.loading {
                    let mut emit_ctx = EmitCtx {
                        schema: &client.schema,
                        config: &client.config,
                        client_name: &client.name,
                        collect: &mut collect,
                    };
                    emit_selection_type(
                        &mut body,
                        &mut emit_ctx,
                        &frag.selection,
                        &frag.owner,
                        EmitMode::Inlined,
                        2,
                        true,
                    );
                } else {
                    body.push(&format!("{}$data", frag.name));
                }
                body.push_line(&format!("; readonly unmasked: {}$unmasked; }};", frag.name));
            }
            body.push_line("\t}");
        }
        if !collect.list_defs.is_empty() {
            body.push_line("\tinterface FlammeListRegistry {");
            for (list_name, elem_type) in &collect.list_defs {
                let entry_key = json_string(&format!("{}:{list_name}", client.name));
                body.push_line(&format!(
                    "\t\treadonly {entry_key}: {};",
                    json_string(elem_type)
                ));
            }
            body.push_line("\t}");
        }
        body.push_line("}");
    }

    for (idx, check) in collect.spread_checks.iter().enumerate() {
        if list_fragment_action(&check.fragment_name).is_some()
            || local_fragments.contains(check.fragment_name.as_str())
        {
            continue;
        }
        if check.compatible_owners.is_empty() {
            continue;
        }
        let owners = check
            .compatible_owners
            .iter()
            .map(|o| json_string(o))
            .collect::<Vec<_>>()
            .join(" | ");
        body.push(&format!(
            "type __FlammeSpreadCheck_{idx} = __FlammeFragmentOwner<{client_key}, \""
        ));
        body.push_mapped_verbatim(&check.fragment_name, check.loc, GRAPHQL_SPAN_FEATURES);
        body.push_line(&format!("\"> extends {owners} ? true : never;"));
    }

    let mut header = MappedWriter::new("");
    let mut runtime_imports = vec!["Artifact"];
    if body.text.contains("FragmentRef") {
        runtime_imports.push("FragmentRef");
    }
    if body.text.contains("LoadingType") || body.text.contains("__FlammeToLoading<") {
        runtime_imports.push("LoadingType");
    }
    if body.text.contains("Incremental<") {
        runtime_imports.push("Incremental");
    }
    if body.text.contains("QueryResult<") {
        runtime_imports.push("QueryResult");
    }
    header.push_line(&format!(
        "import type {{ {} }} from '@flamme-graphql/runtime';",
        runtime_imports.join(", ")
    ));

    let mut scalar_modules: BTreeMap<String, Vec<(String, bool)>> = BTreeMap::new();
    for scalar_name in &collect.used_scalars {
        if let Some(cfg) = client.config.scalars.get(scalar_name) {
            if let (Some(type_name), Some(module_spec)) = (&cfg.type_name, &cfg.module) {
                let resolved_spec = if module_spec.starts_with('.') {
                    let target = normalize_abs(&format!("{}/{}", project.project_dir, module_spec));
                    relative_module_path(abs_file, &target)
                } else {
                    module_spec.clone()
                };
                scalar_modules
                    .entry(resolved_spec)
                    .or_default()
                    .push((type_name.clone(), cfg.default == Some(true)));
            }
        }
    }
    for (spec, items) in scalar_modules {
        let mut defaults: Vec<String> = Vec::new();
        let mut named: Vec<String> = Vec::new();
        for (ty, is_default) in items {
            if is_default {
                if !defaults.contains(&ty) {
                    defaults.push(ty);
                }
            } else if !named.contains(&ty) {
                named.push(ty);
            }
        }
        for def_ty in defaults {
            header.push_line(&format!(
                "import type {def_ty} from {};",
                json_string(&spec)
            ));
        }
        if !named.is_empty() {
            header.push_line(&format!(
                "import type {{ {} }} from {};",
                named.join(", "),
                json_string(&spec)
            ));
        }
    }

    let schema_import = project.schema_import_specifier(client, abs_file);
    let mut schema_import_names: Vec<String> = Vec::new();
    if let Some(ref spec) = schema_import {
        for e in &collect.used_enums {
            schema_import_names.push(format!("{e}$options"));
        }
        for inp in &collect.used_inputs {
            schema_import_names.push(inp.clone());
        }
        if !schema_import_names.is_empty() {
            header.push_line(&format!(
                "import type {{ {} }} from {};",
                schema_import_names.join(", "),
                json_string(spec)
            ));
        }
    } else {
        for e in &collect.used_enums {
            if let Some(values) = client.schema.enums.get(e) {
                let union = values
                    .iter()
                    .map(|v| json_string(v))
                    .collect::<Vec<_>>()
                    .join(" | ");
                header.push_line(&format!("type {e}$options = {union};"));
            }
        }
        for inp in &collect.used_inputs {
            if let Some(fields) = client.schema.input_types.get(inp) {
                header.push_line(&format!("interface {inp} {{"));
                for (field_name, type_str) in fields.iter() {
                    let optional = !type_str.ends_with('!');
                    let ts_type =
                        ts_type_for_type_str(type_str, &client.schema, &client.config, true);
                    header.push_line(&format!(
                        "\treadonly {}{}: {ts_type};",
                        quote_key(field_name),
                        if optional { "?" } else { "" }
                    ));
                }
                header.push_line("}");
            }
        }
    }

    header.push_line("");
    header.push_line("declare global {");
    header.push_line("\tinterface FlammeFragmentRegistry {}");
    header.push_line("\tinterface FlammeListRegistry {}");
    header.push_line("}");
    if body.text.contains("__FlammeFragmentUnmasked<") {
        header.push_line("type __FlammeFragmentUnmasked<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly unmasked: infer U } ? U : {}) : {};");
    }
    if body.text.contains("__FlammeFragmentInlined<") {
        header.push_line("type __FlammeFragmentInlined<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly inlined: infer I } ? I : FlammeFragmentRegistry[`${C}:${F}`] extends { readonly unmasked: infer U } ? U : {}) : {};");
    }
    if body.text.contains("__FlammeFragmentOwner<") {
        header.push_line("type __FlammeFragmentOwner<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly owner: infer O } ? O : never) : never;");
    }
    if body.text.contains("__FlammeFragmentSpreads<") {
        header.push_line("type __FlammeFragmentSpreads<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly spreads: infer S } ? S : {}) : {};");
    }
    if body.text.contains("__FlammeFragmentNestedSpreads<") {
        header.push_line("type __FlammeFragmentNestedSpreads<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly nestedSpreads: infer S } ? S : {}) : {};");
    }
    if body.text.contains("__FlammeStripFragments<") {
        header.push_line("type __FlammeStripFragments<T> = T extends unknown ? Omit<T, \" $fragments\"> : never;");
    }
    if body.text.contains("__FlammeMaybeRefs<") || body.text.contains("__FlammeConditionalInlined<")
    {
        header.push_line(
            "type __FlammeMaybeRefs<S> = { readonly [K in keyof S]: S[K] | undefined };",
        );
    }
    if body.text.contains("__FlammeConditionalInlined<") {
        header.push_line("type __FlammeConditionalInlined<T> = T extends unknown ? Partial<Omit<T, \" $fragments\">> & (T extends { readonly \" $fragments\": infer F } ? { readonly \" $fragments\": __FlammeMaybeRefs<F> } : {}) : never;");
    }
    if body.text.contains("__FlammeToLoading<") {
        header.push_line("type __FlammeToLoading<T> = T extends readonly (infer E)[] ? ReadonlyArray<__FlammeToLoading<E>> : T extends object ? { readonly [K in keyof T]: K extends \" $fragments\" ? T[K] : __FlammeToLoading<T[K]> } : LoadingType;");
    }
    if body.text.contains("__FlammeIsUniversal<") {
        header.push_line("type __FlammeIsUniversal<O, S> = [O] extends [never] ? false : [O] extends [S] ? true : false;");
    }
    if body.text.contains("__FlammeExpandOwner<") {
        header.push_line("type __FlammeExpandOwner<O, M> = O extends keyof M ? M[O] : O;");
    }
    if body.text.contains("__FlammeMatchesConcrete<") {
        header.push_line("type __FlammeMatchesConcrete<O, U, S> = [O] extends [never] ? false : [O] extends [S] ? true : U extends O ? true : false;");
    }
    if body.text.contains("__FlammeWithFragments<") {
        header.push_line("type __FlammeWithFragments<M> = [keyof M] extends [never] ? {} : { readonly \" $fragments\": M };");
    }
    if body.text.contains("__FlammeMerge<") {
        header.push_line("type __FlammeOptionalKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];");
        header.push_line("type __FlammeRequiredKeys<T> = Exclude<keyof T, __FlammeOptionalKeys<T>>;");
        header.push_line("type __FlammeIsEmptyObj<T> = [keyof T] extends [never] ? true : string extends keyof T ? true : false;");
        header.push_line("type __FlammeIsAbstract<T> = \"%other\" extends (T extends { readonly __typename: infer N } ? N : never) ? true : false;");
        header.push_line("type __FlammeBranchOf<T, K extends string> = __FlammeIsAbstract<T> extends true ? ([Extract<T, { readonly __typename: K }>] extends [never] ? Omit<Extract<T, { readonly __typename: \"%other\" }>, \"__typename\"> & { readonly __typename: K } : Extract<T, { readonly __typename: K }>) : Omit<T, \"__typename\"> & { readonly __typename: K };");
        header.push_line("type __FlammeMergeObj<A, B> = __FlammeIsEmptyObj<A> extends true ? B : __FlammeIsEmptyObj<B> extends true ? A : { readonly [K in __FlammeRequiredKeys<A> | __FlammeRequiredKeys<B>]: K extends keyof A ? (K extends keyof B ? (K extends \" $fragments\" ? A[K] & B[K] : __FlammeMerge<Exclude<A[K], undefined>, Exclude<B[K], undefined>>) : A[K]) : (K extends keyof B ? B[K] : never) } & { readonly [K in Exclude<__FlammeOptionalKeys<A> | __FlammeOptionalKeys<B>, __FlammeRequiredKeys<A> | __FlammeRequiredKeys<B>>]?: K extends keyof A ? (K extends keyof B ? (K extends \" $fragments\" ? A[K] & B[K] : __FlammeMerge<Exclude<A[K], undefined>, Exclude<B[K], undefined>>) : A[K]) : (K extends keyof B ? B[K] : never) };");
        header.push_line("type __FlammeMergeNonNull<A, B> = [A] extends [never] ? B : [B] extends [never] ? A : [A] extends [B] ? ([B] extends [A] ? A : __FlammeMergeNonNullStep<A, B>) : __FlammeMergeNonNullStep<A, B>;");
        header.push_line("type __FlammeMergeNonNullStep<A, B> = [A] extends [readonly (infer EA)[]] ? ([B] extends [readonly (infer EB)[]] ? ReadonlyArray<__FlammeMerge<EA, EB>> & (A extends { readonly __id: string } ? { readonly __id: string } : B extends { readonly __id: string } ? { readonly __id: string } : unknown) : A & B) : __FlammeIsAbstract<A> extends true ? (({ [K in Exclude<(A extends { readonly __typename: infer N extends string } ? N : never) | (__FlammeIsAbstract<B> extends true ? (B extends { readonly __typename: infer M extends string } ? M : never) : never), \"%other\">]: __FlammeMergeObj<__FlammeBranchOf<A, K>, __FlammeBranchOf<B, K>> }[Exclude<(A extends { readonly __typename: infer N extends string } ? N : never) | (__FlammeIsAbstract<B> extends true ? (B extends { readonly __typename: infer M extends string } ? M : never) : never), \"%other\">]) | __FlammeMergeObj<__FlammeBranchOf<A, \"%other\">, __FlammeBranchOf<B, \"%other\">>) : __FlammeIsAbstract<B> extends true ? __FlammeMergeNonNullStep<B, A> : [A] extends [object] ? ([B] extends [object] ? __FlammeMergeObj<A, B> : A & B) : A & B;");
        header.push_line("type __FlammeMerge<A, B> = __FlammeMergeNonNull<Exclude<A, null | undefined | symbol>, Exclude<B, null | undefined | symbol>> | Extract<A | B, symbol> | (null extends A ? (null extends B ? null : never) : never) | (undefined extends A ? (undefined extends B ? undefined : never) : never);");
    }
    header.push_line("");

    let header_u16 = header.virtual_u16;
    let mut text = header.text;
    text.push_str(&body.text);
    let mappings = body
        .mappings
        .into_iter()
        .map(|(vs, vl, os, ol, kind, feat)| (vs + header_u16, vl, os, ol, kind, feat))
        .collect();
    ContentMapperTransformResult {
        text,
        extension: ".ts".to_string(),
        mappings,
        diagnostics: Vec::new(),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EmitMode {
    OperationResult { has_loading: bool },
    FragmentData { loading: bool },
    Inlined,
    LoadingFrame { cascading: bool },
    Unmasked,
    Optimistic,
}

/// Normalized selection IR mirroring `ir.rs`'s `SubscriptionSelection` while keeping UTF-16 `Loc`s
/// for span maps and cross-file spreads that cannot be read from disk in single-file mode.
#[derive(Clone, Debug, Default)]
struct MappedSelection {
    fields: JsObject<MappedField>,
    masked_spreads: JsObject<MappedSpread>,
    unmasked_spreads: JsObject<MappedSpread>,
    aliased_spreads: JsObject<MappedAliasSpread>,
    branches: JsObject<MappedSelection>,
}

#[derive(Clone, Debug)]
struct MappedField {
    field_name: String,
    key_loc: Option<Loc>,
    conditional: bool,
    is_stream: bool,
    is_required: bool,
    has_list_id: bool,
    has_loading: bool,
    forced_record: bool,
    selection: Option<MappedSelection>,
}

#[derive(Clone, Debug)]
struct MappedSpread {
    name: String,
    loc: Option<Loc>,
    conditional: bool,
    has_loading: bool,
}

#[derive(Clone, Debug)]
struct MappedAliasSpread {
    alias: String,
    fragment: String,
    loc: Option<Loc>,
    conditional: bool,
}

/// True when a fragment spread stays masked (mirrors `ir.rs::spread_is_masked`).
fn spread_is_masked(directives: &[Directive], config: &RustConfig) -> bool {
    if find_directive(directives, "mask_disable").is_some() {
        return false;
    }
    if find_directive(directives, "mask_enable").is_some() {
        return true;
    }
    config.default_fragment_masking == "enable"
}

/// True when the outermost GraphQL type (unwrapping `NonNull`) is a list (mirrors `emit.rs::is_list_type`).
fn is_list_type(node: &TypeNode) -> bool {
    match node {
        TypeNode::List(_) => true,
        TypeNode::NonNull(inner) => matches!(inner.type_node.as_ref(), TypeNode::List(_)),
        TypeNode::Named(_) => false,
    }
}

/// True when a non-list composite field gets a synthetic record via `@paginate` or `@list(name:)`
/// even if its schema type has no key fields (mirrors `emit.rs::forced_record`).
fn is_forced_record(field: &Field, field_type: &TypeNode, schema: &SchemaIndex) -> bool {
    if is_list_type(field_type) {
        return false;
    }
    if directive_string_argument(find_directive(&field.directives, "list"), "name")
        .is_some_and(|n| !n.is_empty())
    {
        return true;
    }
    if let Some(paginate) = find_directive(&field.directives, "paginate") {
        let has_name =
            directive_string_argument(Some(paginate), "name").is_some_and(|n| !n.is_empty());
        let named = unwrap_named_type(field_type);
        let is_connection = schema.field_type(named, "edges").is_some();
        return has_name || is_connection;
    }
    false
}

struct LowerCtx<'a> {
    schema: &'a SchemaIndex,
    config: &'a RustConfig,
    local_fragment_owners: &'a BTreeMap<String, String>,
}

#[derive(Clone, Copy)]
struct LowerScope<'a> {
    parent_type: &'a str,
    conditional: bool,
    loading: bool,
}

impl<'a> LowerScope<'a> {
    fn root(parent_type: &'a str) -> Self {
        Self {
            parent_type,
            conditional: false,
            loading: false,
        }
    }
}

struct EmitCtx<'a> {
    schema: &'a SchemaIndex,
    config: &'a RustConfig,
    client_name: &'a str,
    collect: &'a mut FileCollect,
}

fn lower_selection(
    ctx: &LowerCtx<'_>,
    set: &SelectionSet,
    scope: LowerScope<'_>,
) -> MappedSelection {
    let mut out = MappedSelection::default();
    lower_into(ctx, set, scope, &mut out);
    out
}

fn lower_into(
    ctx: &LowerCtx<'_>,
    set: &SelectionSet,
    scope: LowerScope<'_>,
    out: &mut MappedSelection,
) {
    for sel in &set.selections {
        match sel {
            Selection::Field(field) => {
                let response_key = field
                    .alias
                    .as_ref()
                    .map(|a| a.value.as_str())
                    .unwrap_or(field.name.value.as_str());
                let key_loc = field.alias.as_ref().and_then(|a| a.loc).or(field.name.loc);
                let cond = scope.conditional || is_conditional(&field.directives);
                let is_stream = find_directive(&field.directives, "stream").is_some();
                let is_required = find_directive(&field.directives, "required").is_some();
                let has_list_id = find_directive(&field.directives, "includeListID").is_some();
                let has_loading =
                    scope.loading || find_directive(&field.directives, "loading").is_some();
                let field_type = if field.name.value == "__typename" {
                    None
                } else {
                    ctx.schema.field_type(scope.parent_type, &field.name.value)
                };
                let forced_record =
                    field_type.is_some_and(|ft| is_forced_record(field, ft, ctx.schema));
                let sub_selection = match (&field.selection_set, field_type) {
                    (Some(sub), Some(ft)) => {
                        let named = unwrap_named_type(ft);
                        Some(lower_selection(ctx, sub, LowerScope::root(named)))
                    }
                    _ => None,
                };
                let mapped = MappedField {
                    field_name: field.name.value.clone(),
                    key_loc,
                    conditional: cond,
                    is_stream,
                    is_required,
                    has_list_id,
                    has_loading,
                    forced_record,
                    selection: sub_selection,
                };
                insert_field(&mut out.fields, response_key, mapped);
            }
            Selection::FragmentSpread(spread) => {
                if list_fragment_action(&spread.name.value).is_some() {
                    continue;
                }
                let cond = scope.conditional
                    || is_conditional(&spread.directives)
                    || find_directive(&spread.directives, "defer").is_some();
                let has_loading =
                    scope.loading || find_directive(&spread.directives, "loading").is_some();
                let masked = spread_is_masked(&spread.directives, ctx.config);
                let alias =
                    directive_string_argument(find_directive(&spread.directives, "as"), "name");
                let loc = spread.name.loc;

                let insert_into = |target: &mut MappedSelection, spread_loc: Option<Loc>| {
                    if let Some(alias_name) = &alias {
                        if masked {
                            insert_alias_spread(
                                &mut target.aliased_spreads,
                                MappedAliasSpread {
                                    alias: alias_name.clone(),
                                    fragment: spread.name.value.clone(),
                                    loc: spread_loc,
                                    conditional: cond,
                                },
                            );
                        }
                    } else if masked {
                        insert_spread(
                            &mut target.masked_spreads,
                            MappedSpread {
                                name: spread.name.value.clone(),
                                loc: spread_loc,
                                conditional: cond,
                                has_loading,
                            },
                        );
                    } else {
                        insert_spread(
                            &mut target.unmasked_spreads,
                            MappedSpread {
                                name: spread.name.value.clone(),
                                loc: spread_loc,
                                conditional: cond,
                                has_loading,
                            },
                        );
                    }
                };

                if let Some(owner) = ctx.local_fragment_owners.get(&spread.name.value) {
                    if crate::ir::is_narrowing_type_condition(scope.parent_type, owner, ctx.schema)
                    {
                        let targets = resolve_inline_targets(scope.parent_type, owner, ctx.schema);
                        for (idx, concrete) in targets.into_iter().enumerate() {
                            let mut branch =
                                out.branches.get(&concrete).cloned().unwrap_or_default();
                            insert_into(&mut branch, if idx == 0 { loc } else { None });
                            out.branches.insert(concrete, branch);
                        }
                        continue;
                    }
                }

                insert_into(out, loc);
            }
            Selection::InlineFragment(inline) => {
                let cond = scope.conditional
                    || is_conditional(&inline.directives)
                    || find_directive(&inline.directives, "defer").is_some();
                let has_loading =
                    scope.loading || find_directive(&inline.directives, "loading").is_some();
                if let Some(type_cond) = &inline.type_condition {
                    let cond_name = type_cond.name.value.as_str();
                    let targets = resolve_inline_targets(scope.parent_type, cond_name, ctx.schema);
                    if ctx.schema.type_kind(scope.parent_type) == Some(SchemaTypeKind::Object)
                        && targets.len() == 1
                        && targets[0] == scope.parent_type
                    {
                        lower_into(
                            ctx,
                            &inline.selection_set,
                            LowerScope {
                                parent_type: scope.parent_type,
                                conditional: cond,
                                loading: has_loading,
                            },
                            out,
                        );
                    } else {
                        for concrete in targets {
                            let mut branch =
                                out.branches.get(&concrete).cloned().unwrap_or_default();
                            lower_into(
                                ctx,
                                &inline.selection_set,
                                LowerScope {
                                    parent_type: &concrete,
                                    conditional: cond,
                                    loading: has_loading,
                                },
                                &mut branch,
                            );
                            out.branches.insert(concrete, branch);
                        }
                    }
                } else {
                    lower_into(
                        ctx,
                        &inline.selection_set,
                        LowerScope {
                            parent_type: scope.parent_type,
                            conditional: cond,
                            loading: has_loading,
                        },
                        out,
                    );
                }
            }
        }
    }
}

fn resolve_inline_targets(parent_type: &str, cond_name: &str, schema: &SchemaIndex) -> Vec<String> {
    let cond_possible = schema.possible_types_of(cond_name);
    let parent_possible = schema.possible_types_of(parent_type);
    if cond_possible.is_empty() {
        return vec![cond_name.to_string()];
    }
    if parent_possible.is_empty() {
        return cond_possible.to_vec();
    }
    cond_possible
        .iter()
        .filter(|name| parent_possible.contains(name))
        .cloned()
        .collect()
}

fn mark_selection_conditional(selection: &MappedSelection) -> MappedSelection {
    let mut out = selection.clone();
    for field in out.fields.values_mut() {
        field.conditional = true;
    }
    for spread in out.masked_spreads.values_mut() {
        spread.conditional = true;
    }
    for spread in out.unmasked_spreads.values_mut() {
        spread.conditional = true;
    }
    for alias in out.aliased_spreads.values_mut() {
        alias.conditional = true;
    }
    for branch in out.branches.values_mut() {
        *branch = mark_selection_conditional(branch);
    }
    out
}

fn merge_conditional_map<V: Clone>(
    left: &JsObject<V>,
    right: &JsObject<V>,
    merge_both: impl Fn(&V, &V) -> V,
    mark_only: impl Fn(&V) -> V,
) -> JsObject<V> {
    let mut out = JsObject::new();
    for (key, l_val) in left.iter() {
        let merged = match right.get(key) {
            Some(r_val) => merge_both(l_val, r_val),
            None => mark_only(l_val),
        };
        out.insert(key, merged);
    }
    for (key, r_val) in right.iter() {
        if !left.contains_key(key) {
            out.insert(key, mark_only(r_val));
        }
    }
    out
}

fn merge_conditional_spreads(
    left: &JsObject<MappedSpread>,
    right: &JsObject<MappedSpread>,
) -> JsObject<MappedSpread> {
    merge_conditional_map(
        left,
        right,
        |l, r| MappedSpread {
            name: l.name.clone(),
            loc: l.loc.or(r.loc),
            conditional: l.conditional || r.conditional,
            has_loading: l.has_loading || r.has_loading,
        },
        |s| MappedSpread {
            conditional: true,
            ..s.clone()
        },
    )
}

fn merge_conditional_selections(
    left: &MappedSelection,
    right: &MappedSelection,
) -> MappedSelection {
    MappedSelection {
        fields: merge_conditional_map(
            &left.fields,
            &right.fields,
            |l, r| merge_field_inner(l, r, true),
            |f| MappedField {
                conditional: true,
                ..f.clone()
            },
        ),
        masked_spreads: merge_conditional_spreads(&left.masked_spreads, &right.masked_spreads),
        unmasked_spreads: merge_conditional_spreads(
            &left.unmasked_spreads,
            &right.unmasked_spreads,
        ),
        aliased_spreads: merge_conditional_map(
            &left.aliased_spreads,
            &right.aliased_spreads,
            |l, r| MappedAliasSpread {
                alias: l.alias.clone(),
                fragment: l.fragment.clone(),
                loc: l.loc.or(r.loc),
                conditional: l.conditional || r.conditional,
            },
            |a| MappedAliasSpread {
                conditional: true,
                ..a.clone()
            },
        ),
        branches: merge_conditional_map(
            &left.branches,
            &right.branches,
            merge_conditional_selections,
            mark_selection_conditional,
        ),
    }
}

/// Deep-merges two specs for the same response key (mirrors `ir.rs::merge_field_spec`).
fn merge_field(existing: &MappedField, incoming: &MappedField) -> MappedField {
    merge_field_inner(existing, incoming, false)
}

fn merge_field_inner(
    existing: &MappedField,
    incoming: &MappedField,
    under_disjunction: bool,
) -> MappedField {
    let selection = if under_disjunction {
        match (&existing.selection, &incoming.selection) {
            (None, None) => None,
            (Some(l), None) => Some(mark_selection_conditional(l)),
            (None, Some(r)) => Some(mark_selection_conditional(r)),
            (Some(l), Some(r)) => Some(merge_conditional_selections(l, r)),
        }
    } else {
        match (&existing.selection, &incoming.selection) {
            (None, None) => None,
            (Some(left), None) => Some(left.clone()),
            (None, Some(right)) => Some(right.clone()),
            (Some(left), Some(right)) => match (existing.conditional, incoming.conditional) {
                (false, false) => Some(merge_selection(left, right)),
                (true, false) => Some(merge_selection(&mark_selection_conditional(left), right)),
                (false, true) => Some(merge_selection(left, &mark_selection_conditional(right))),
                (true, true) => Some(merge_conditional_selections(left, right)),
            },
        }
    };
    MappedField {
        field_name: existing.field_name.clone(),
        key_loc: existing.key_loc.or(incoming.key_loc),
        conditional: if under_disjunction {
            existing.conditional || incoming.conditional
        } else {
            existing.conditional && incoming.conditional
        },
        is_stream: existing.is_stream || incoming.is_stream,
        is_required: existing.is_required || incoming.is_required,
        has_list_id: existing.has_list_id || incoming.has_list_id,
        has_loading: existing.has_loading || incoming.has_loading,
        forced_record: existing.forced_record || incoming.forced_record,
        selection,
    }
}

fn insert_field(target: &mut JsObject<MappedField>, response_key: &str, incoming: MappedField) {
    if let Some(existing) = target.get(response_key) {
        let merged = merge_field(existing, &incoming);
        target.insert(response_key, merged);
    } else {
        target.insert(response_key, incoming);
    }
}

fn insert_spread(target: &mut JsObject<MappedSpread>, incoming: MappedSpread) {
    if let Some(existing) = target.get(&incoming.name).cloned() {
        target.insert(
            incoming.name.clone(),
            MappedSpread {
                name: existing.name,
                loc: existing.loc.or(incoming.loc),
                conditional: existing.conditional && incoming.conditional,
                has_loading: existing.has_loading || incoming.has_loading,
            },
        );
    } else {
        target.insert(incoming.name.clone(), incoming);
    }
}

fn insert_alias_spread(target: &mut JsObject<MappedAliasSpread>, incoming: MappedAliasSpread) {
    if let Some(existing) = target.get(&incoming.alias).cloned() {
        target.insert(
            incoming.alias.clone(),
            MappedAliasSpread {
                alias: existing.alias,
                fragment: existing.fragment,
                loc: existing.loc.or(incoming.loc),
                conditional: existing.conditional && incoming.conditional,
            },
        );
    } else {
        target.insert(incoming.alias.clone(), incoming);
    }
}

/// Deep-merges `source` into `target` keeping `target`'s key order (mirrors `ir.rs::merge_selection`).
fn merge_selection(target: &MappedSelection, source: &MappedSelection) -> MappedSelection {
    let mut merged = target.clone();
    for (key, field) in source.fields.iter() {
        insert_field(&mut merged.fields, key, field.clone());
    }
    for (_, spread) in source.masked_spreads.iter() {
        insert_spread(&mut merged.masked_spreads, spread.clone());
    }
    for (_, spread) in source.unmasked_spreads.iter() {
        insert_spread(&mut merged.unmasked_spreads, spread.clone());
    }
    for (_, alias) in source.aliased_spreads.iter() {
        insert_alias_spread(&mut merged.aliased_spreads, alias.clone());
    }
    for (branch_name, branch) in source.branches.iter() {
        if let Some(existing) = merged.branches.get(branch_name) {
            let combined = merge_selection(existing, branch);
            merged.branches.insert(branch_name, combined);
        } else {
            merged.branches.insert(branch_name, branch.clone());
        }
    }
    merged
}

fn combine_common_and_branch(
    common: &MappedSelection,
    branch: &MappedSelection,
) -> MappedSelection {
    let base = MappedSelection {
        fields: common.fields.clone(),
        masked_spreads: common.masked_spreads.clone(),
        unmasked_spreads: common.unmasked_spreads.clone(),
        aliased_spreads: common.aliased_spreads.clone(),
        branches: JsObject::new(),
    };
    merge_selection(&base, branch)
}

/// Resolves the root type name for an operation through `ir::root_type_of`, honoring custom
/// `schema { query / mutation / subscription }` definitions.
fn operation_root_type(op: OperationType, schema: &SchemaIndex) -> String {
    let kind = match op {
        OperationType::Query => ArtifactKind::Query,
        OperationType::Mutation => ArtifactKind::Mutation,
        OperationType::Subscription => ArtifactKind::Subscription,
    };
    crate::ir::root_type_of(kind, schema)
}

/// TypeScript type of `__typename` for `parent_type`: concrete literal on objects/branches,
/// union of possible concrete literals (or `string` when none exist) on abstract types.
fn typename_ts_type(
    parent_type: &str,
    typename_literal: Option<&str>,
    schema: &SchemaIndex,
) -> String {
    if let Some(lit) = typename_literal {
        return json_string(lit);
    }
    match schema.type_kind(parent_type) {
        Some(SchemaTypeKind::Object) => json_string(parent_type),
        Some(SchemaTypeKind::Interface | SchemaTypeKind::Union) => {
            let possible = schema.possible_types_of(parent_type);
            if possible.is_empty() {
                "string".to_string()
            } else {
                possible
                    .iter()
                    .map(|member| json_string(member))
                    .collect::<Vec<_>>()
                    .join(" | ")
            }
        }
        _ => "string".to_string(),
    }
}

fn quote_key(name: &str) -> String {
    if is_identifier(name) {
        name.to_string()
    } else {
        json_string(name)
    }
}

fn pascal_case(input: &str) -> String {
    let mut out = String::new();
    let mut cap = true;
    for ch in input.chars() {
        if !ch.is_ascii_alphanumeric() {
            cap = true;
            continue;
        }
        if cap {
            out.push(ch.to_ascii_uppercase());
            cap = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn is_conditional(directives: &[Directive]) -> bool {
    find_directive(directives, "include").is_some() || find_directive(directives, "skip").is_some()
}

fn has_any_loading_directive(op: &OperationDefinition) -> bool {
    if find_directive(&op.directives, "loading").is_some() {
        return true;
    }
    fn walk(set: &SelectionSet) -> bool {
        for sel in &set.selections {
            match sel {
                Selection::Field(f) => {
                    if find_directive(&f.directives, "loading").is_some() {
                        return true;
                    }
                    if let Some(sub) = &f.selection_set {
                        if walk(sub) {
                            return true;
                        }
                    }
                }
                Selection::FragmentSpread(s) => {
                    if find_directive(&s.directives, "loading").is_some() {
                        return true;
                    }
                }
                Selection::InlineFragment(i) => {
                    if find_directive(&i.directives, "loading").is_some() || walk(&i.selection_set)
                    {
                        return true;
                    }
                }
            }
        }
        false
    }
    walk(&op.selection_set)
}

fn collect_incremental_labels(set: &SelectionSet, out: &mut BTreeSet<String>) {
    for sel in &set.selections {
        match sel {
            Selection::Field(f) => {
                if let Some(label) =
                    directive_string_argument(find_directive(&f.directives, "stream"), "label")
                {
                    out.insert(label);
                }
                if let Some(sub) = &f.selection_set {
                    collect_incremental_labels(sub, out);
                }
            }
            Selection::FragmentSpread(s) => {
                if let Some(label) =
                    directive_string_argument(find_directive(&s.directives, "defer"), "label")
                {
                    out.insert(label);
                }
            }
            Selection::InlineFragment(i) => {
                if let Some(label) =
                    directive_string_argument(find_directive(&i.directives, "defer"), "label")
                {
                    out.insert(label);
                }
                collect_incremental_labels(&i.selection_set, out);
            }
        }
    }
}

fn collect_variables(
    vars: &[VariableDefinition],
    schema: &SchemaIndex,
    config: &RustConfig,
    collect: &mut FileCollect,
) {
    for var in vars {
        let named = unwrap_named_type(&var.type_node);
        record_named_type(named, schema, config, collect);
    }
}

fn collect_selection(
    set: &SelectionSet,
    parent_type: &str,
    schema: &SchemaIndex,
    config: &RustConfig,
    collect: &mut FileCollect,
) {
    for sel in &set.selections {
        match sel {
            Selection::Field(field) => {
                if field.name.value == "__typename" {
                    continue;
                }
                if let Some(ft) = schema.field_type(parent_type, &field.name.value) {
                    let named = unwrap_named_type(ft);
                    record_named_type(named, schema, config, collect);
                    if let Some(list_name) =
                        directive_string_argument(find_directive(&field.directives, "list"), "name")
                    {
                        collect.list_defs.insert(list_name, named.to_string());
                    }
                    if let Some(sub) = &field.selection_set {
                        collect_selection(sub, named, schema, config, collect);
                    }
                }
            }
            Selection::FragmentSpread(_) => {}
            Selection::InlineFragment(inline) => {
                let next_parent = inline
                    .type_condition
                    .as_ref()
                    .map(|c| c.name.value.as_str())
                    .unwrap_or(parent_type);
                collect_selection(&inline.selection_set, next_parent, schema, config, collect);
            }
        }
    }
}

fn expand_reachable_inputs(schema: &SchemaIndex, config: &RustConfig, collect: &mut FileCollect) {
    let mut queue: Vec<String> = collect.used_inputs.iter().cloned().collect();
    while let Some(name) = queue.pop() {
        let Some(fields) = schema.input_types.get(&name) else {
            continue;
        };
        for (_, type_str) in fields.iter() {
            if let Ok(node) = parse_type(type_str) {
                let named = unwrap_named_type(&node);
                if schema.type_kind(named) == Some(SchemaTypeKind::InputObject)
                    && collect.used_inputs.insert(named.to_string())
                {
                    queue.push(named.to_string());
                } else {
                    record_named_type(named, schema, config, collect);
                }
            }
        }
    }
}

fn record_named_type(
    named: &str,
    schema: &SchemaIndex,
    config: &RustConfig,
    collect: &mut FileCollect,
) {
    match schema.type_kind(named) {
        Some(SchemaTypeKind::Enum) => {
            collect.used_enums.insert(named.to_string());
        }
        Some(SchemaTypeKind::InputObject) => {
            collect.used_inputs.insert(named.to_string());
        }
        Some(SchemaTypeKind::Scalar) => {
            if config.scalars.get(named).is_some() {
                collect.used_scalars.insert(named.to_string());
            }
        }
        _ => {}
    }
}

fn unwrap_named_type(node: &TypeNode) -> &str {
    match node {
        TypeNode::Named(n) => &n.name.value,
        TypeNode::List(l) => unwrap_named_type(&l.type_node),
        TypeNode::NonNull(nn) => unwrap_named_type(&nn.type_node),
    }
}

fn built_in_scalar(name: &str) -> Option<&'static str> {
    match name {
        "String" | "ID" => Some("string"),
        "Int" | "Float" => Some("number"),
        "Boolean" => Some("boolean"),
        _ => None,
    }
}

fn ts_type_for_leaf(
    named: &str,
    schema: &SchemaIndex,
    config: &RustConfig,
    enum_suffix: bool,
) -> String {
    if let Some(scalar) = built_in_scalar(named) {
        return scalar.to_string();
    }
    if let Some(cfg) = config.scalars.get(named) {
        if let Some(ty) = &cfg.type_name {
            return ty.clone();
        }
    }
    match schema.type_kind(named) {
        Some(SchemaTypeKind::Enum) => {
            if enum_suffix {
                format!("{named}$options")
            } else {
                named.to_string()
            }
        }
        Some(SchemaTypeKind::InputObject) => named.to_string(),
        _ => "unknown".to_string(),
    }
}

fn ts_type_for_type_node(
    node: &TypeNode,
    schema: &SchemaIndex,
    config: &RustConfig,
    enum_suffix: bool,
) -> String {
    fn inner(
        node: &TypeNode,
        non_null: bool,
        schema: &SchemaIndex,
        config: &RustConfig,
        enum_suffix: bool,
    ) -> String {
        match node {
            TypeNode::NonNull(nn) => inner(&nn.type_node, true, schema, config, enum_suffix),
            TypeNode::List(l) => {
                let elem = inner(&l.type_node, false, schema, config, enum_suffix);
                let arr = format!("ReadonlyArray<{elem}>");
                if non_null {
                    arr
                } else {
                    format!("{arr} | null")
                }
            }
            TypeNode::Named(n) => {
                let leaf = ts_type_for_leaf(&n.name.value, schema, config, enum_suffix);
                if non_null {
                    leaf
                } else {
                    format!("{leaf} | null")
                }
            }
        }
    }
    inner(node, false, schema, config, enum_suffix)
}

fn ts_type_for_type_str(
    type_str: &str,
    schema: &SchemaIndex,
    config: &RustConfig,
    enum_suffix: bool,
) -> String {
    match parse_type(type_str) {
        Ok(node) => ts_type_for_type_node(&node, schema, config, enum_suffix),
        Err(_) => "unknown".to_string(),
    }
}

fn collect_paginate_variables(
    set: &SelectionSet,
    parent_type: &str,
    schema: &SchemaIndex,
) -> Vec<(String, String)> {
    let mut vars: Vec<(String, String)> = Vec::new();
    fn walk(
        set: &SelectionSet,
        parent_type: &str,
        schema: &SchemaIndex,
        vars: &mut Vec<(String, String)>,
    ) {
        for sel in &set.selections {
            if let Selection::Field(f) = sel {
                let Some(ft) = schema.field_type(parent_type, &f.name.value) else {
                    continue;
                };
                let named = unwrap_named_type(ft);
                if find_directive(&f.directives, "paginate").is_some() {
                    let is_connection = schema
                        .named_type(named)
                        .is_some_and(|t| t.fields.iter().any(|ff| ff.name == "edges"));
                    if is_connection {
                        for (v, ty) in [
                            ("first", "Int"),
                            ("after", "String"),
                            ("last", "Int"),
                            ("before", "String"),
                        ] {
                            if !vars.iter().any(|(k, _)| k == v) {
                                vars.push((v.to_string(), ty.to_string()));
                            }
                        }
                    } else {
                        for (v, ty) in [("limit", "Int"), ("offset", "Int")] {
                            if !vars.iter().any(|(k, _)| k == v) {
                                vars.push((v.to_string(), ty.to_string()));
                            }
                        }
                    }
                }
                if let Some(sub) = &f.selection_set {
                    walk(sub, named, schema, vars);
                }
            }
        }
    }
    walk(set, parent_type, schema, &mut vars);
    vars
}

fn emit_variables_type(
    writer: &mut MappedWriter,
    doc_name: &str,
    vars: &[VariableDefinition],
    extra: &[(String, String)],
    schema: &SchemaIndex,
    config: &RustConfig,
) {
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut entries: Vec<(String, Option<Loc>, bool, String)> = Vec::new();
    for var in vars {
        let name = var.variable.name.value.clone();
        seen.insert(name.clone());
        let is_non_null = matches!(var.type_node, TypeNode::NonNull(_));
        let optional = var.default_value.is_some() || !is_non_null;
        let ts_type = ts_type_for_type_node(&var.type_node, schema, config, true);
        entries.push((name, var.variable.name.loc, optional, ts_type));
    }
    for (name, ty) in extra {
        if seen.insert(name.clone()) {
            let ts_type = ts_type_for_type_str(ty, schema, config, true);
            entries.push((name.clone(), None, true, ts_type));
        }
    }
    entries.sort_by(|a, b| compare_names(&a.0, &b.0));

    if entries.is_empty() {
        writer.push_line(&format!(
            "export type {doc_name}$input = Record<string, never>;"
        ));
        return;
    }
    writer.push_line(&format!("export type {doc_name}$input = {{"));
    for (name, loc, optional, ts_type) in entries {
        writer.push("\treadonly ");
        if is_identifier(&name) {
            writer.push_mapped_verbatim(&name, loc, GRAPHQL_SPAN_FEATURES);
        } else {
            writer.push(&json_string(&name));
        }
        if optional {
            writer.push("?");
        }
        writer.push(": ");
        writer.push(&ts_type);
        writer.push_line(";");
    }
    writer.push_line("};");
}

fn strip_field_locs(selection: &MappedSelection) -> MappedSelection {
    let mut fields = JsObject::new();
    for (k, f) in selection.fields.iter() {
        fields.insert(
            k,
            MappedField {
                key_loc: None,
                selection: f.selection.as_ref().map(strip_field_locs),
                ..f.clone()
            },
        );
    }
    MappedSelection {
        fields,
        masked_spreads: JsObject::new(),
        unmasked_spreads: JsObject::new(),
        aliased_spreads: JsObject::new(),
        branches: JsObject::new(),
    }
}

#[derive(Clone, Copy)]
enum TypenameEmit<'a> {
    None,
    Literal(&'a str),
    TypeExpr(&'a str),
}

#[derive(Clone, Copy)]
enum SpreadFilterTarget<'a> {
    Concrete(&'a str),
    Other,
}

#[derive(Clone, Copy)]
enum AddrCheck<'a> {
    Always(bool),
    Expr(&'a str),
}

fn expand_owner_ts(raw_owner: &str, sub_iface_map_ts: Option<&str>) -> String {
    match sub_iface_map_ts {
        Some(map_ts) => format!("__FlammeExpandOwner<{raw_owner}, {map_ts}>"),
        None => raw_owner.to_string(),
    }
}

fn unmasked_spread_term(
    spread: &MappedSpread,
    mode: EmitMode,
    addressable: bool,
    client_key: &str,
) -> String {
    let base = format!(
        "__FlammeFragmentInlined<{client_key}, {}>",
        json_string(&spread.name)
    );
    match mode {
        EmitMode::LoadingFrame { cascading } => {
            let shaped = if addressable {
                base
            } else {
                format!("__FlammeStripFragments<{base}>")
            };
            if cascading || spread.has_loading {
                format!("__FlammeToLoading<{shaped}>")
            } else if spread.conditional {
                if addressable {
                    format!("__FlammeConditionalInlined<{shaped}>")
                } else {
                    format!("Partial<{shaped}>")
                }
            } else {
                shaped
            }
        }
        _ => {
            if addressable {
                if spread.conditional {
                    format!("__FlammeConditionalInlined<{base}>")
                } else {
                    base
                }
            } else if spread.conditional {
                format!("Partial<__FlammeStripFragments<{base}>>")
            } else {
                format!("__FlammeStripFragments<{base}>")
            }
        }
    }
}

struct FilteredSpreadTerms {
    intersections: Vec<String>,
    merges: Vec<String>,
}

fn build_filtered_spread_terms(
    selection: &MappedSelection,
    mode: EmitMode,
    client_key: &str,
    target: SpreadFilterTarget<'_>,
    addr: AddrCheck<'_>,
    super_ts: &str,
    sub_iface_map_ts: Option<&str>,
) -> FilteredSpreadTerms {
    let check_for = |name: &str| -> String {
        let raw = format!("__FlammeFragmentOwner<{client_key}, {}>", json_string(name));
        match target {
            SpreadFilterTarget::Concrete(expr) => {
                let expanded = expand_owner_ts(&raw, sub_iface_map_ts);
                format!("__FlammeMatchesConcrete<{expanded}, {expr}, {super_ts}>")
            }
            SpreadFilterTarget::Other => format!("__FlammeIsUniversal<{raw}, {super_ts}>"),
        }
    };

    let mut intersections: Vec<String> = Vec::new();
    let mut merges: Vec<String> = Vec::new();
    if matches!(mode, EmitMode::Unmasked) {
        let mut seen: BTreeSet<&str> = BTreeSet::new();
        let all = selection
            .masked_spreads
            .values()
            .map(|s| (s.name.as_str(), s.conditional))
            .chain(
                selection
                    .unmasked_spreads
                    .values()
                    .map(|s| (s.name.as_str(), s.conditional)),
            )
            .chain(
                selection
                    .aliased_spreads
                    .values()
                    .map(|a| (a.fragment.as_str(), a.conditional)),
            );
        for (name, cond) in all {
            if !seen.insert(name) {
                continue;
            }
            let check = check_for(name);
            let expr = format!(
                "__FlammeFragmentUnmasked<{client_key}, {}>",
                json_string(name)
            );
            let shaped = if cond {
                format!("Partial<{expr}>")
            } else {
                expr
            };
            merges.push(format!("({check} extends true ? {shaped} : {{}})"));
        }
        return FilteredSpreadTerms {
            intersections,
            merges,
        };
    }

    if !selection.masked_spreads.is_empty() && !matches!(addr, AddrCheck::Always(false)) {
        let mut m_terms: Vec<String> = Vec::new();
        for (_, spread) in selection.masked_spreads.iter() {
            let check = check_for(&spread.name);
            let entry = if spread.conditional {
                format!(
                    "{{ readonly {}: FragmentRef | undefined }} & __FlammeMaybeRefs<__FlammeFragmentSpreads<{client_key}, {}>>",
                    quote_key(&spread.name),
                    json_string(&spread.name)
                )
            } else {
                format!(
                    "{{ readonly {}: FragmentRef }} & __FlammeFragmentSpreads<{client_key}, {}>",
                    quote_key(&spread.name),
                    json_string(&spread.name)
                )
            };
            m_terms.push(format!("({check} extends true ? ({entry}) : unknown)"));
        }
        let wrapped = format!("__FlammeWithFragments<{}>", m_terms.join(" & "));
        match addr {
            AddrCheck::Always(true) => intersections.push(wrapped),
            AddrCheck::Expr(expr) => intersections.push(format!("({expr} ? {wrapped} : {{}})")),
            AddrCheck::Always(false) => {}
        }
    }

    if !selection.aliased_spreads.is_empty() && !matches!(addr, AddrCheck::Always(false)) {
        for (_, alias) in selection.aliased_spreads.iter() {
            let check = check_for(&alias.fragment);
            let entry = format!(
                "{{ readonly {}{}: {{ readonly \" $fragments\": {{ readonly {}: FragmentRef{} }} }} }}",
                quote_key(&alias.alias),
                if alias.conditional { "?" } else { "" },
                quote_key(&alias.fragment),
                if alias.conditional {
                    " | undefined"
                } else {
                    ""
                }
            );
            let term = format!("({check} extends true ? {entry} : {{}})");
            match addr {
                AddrCheck::Always(true) => intersections.push(term),
                AddrCheck::Expr(expr) => intersections.push(format!("({expr} ? {term} : {{}})")),
                AddrCheck::Always(false) => {}
            }
        }
    }

    for (_, spread) in selection.unmasked_spreads.iter() {
        let check = check_for(&spread.name);
        let shaped = match addr {
            AddrCheck::Always(is_addr) => unmasked_spread_term(spread, mode, is_addr, client_key),
            AddrCheck::Expr(expr) => format!(
                "({expr} ? {} : {})",
                unmasked_spread_term(spread, mode, true, client_key),
                unmasked_spread_term(spread, mode, false, client_key),
            ),
        };
        merges.push(format!("({check} extends true ? {shaped} : {{}})"));
    }

    FilteredSpreadTerms {
        intersections,
        merges,
    }
}

fn emit_with_filtered_terms(
    writer: &mut MappedWriter,
    terms: &FilteredSpreadTerms,
    emit_base: impl FnOnce(&mut MappedWriter),
) {
    for _ in 0..terms.merges.len() {
        writer.push("__FlammeMerge<");
    }
    emit_base(writer);
    for term in &terms.intersections {
        writer.push(" & ");
        writer.push(term);
    }
    for term in &terms.merges {
        writer.push(", ");
        writer.push(term);
        writer.push(">");
    }
}

fn emit_abstract_spread_selection(
    writer: &mut MappedWriter,
    ctx: &mut EmitCtx<'_>,
    selection: &MappedSelection,
    parent_type: &str,
    mode: EmitMode,
    depth: usize,
    addressable: bool,
) {
    let client_key = json_string(ctx.client_name);
    if matches!(
        mode,
        EmitMode::OperationResult { .. } | EmitMode::FragmentData { .. }
    ) {
        let compatible = compatible_owner_types(parent_type, ctx.schema);
        for (_, spread) in selection.masked_spreads.iter() {
            ctx.collect.spread_checks.push(SpreadCheck {
                fragment_name: spread.name.clone(),
                loc: spread.loc,
                compatible_owners: compatible.clone(),
            });
        }
        for (_, spread) in selection.unmasked_spreads.iter() {
            ctx.collect.spread_checks.push(SpreadCheck {
                fragment_name: spread.name.clone(),
                loc: spread.loc,
                compatible_owners: compatible.clone(),
            });
        }
        for (_, alias) in selection.aliased_spreads.iter() {
            ctx.collect.spread_checks.push(SpreadCheck {
                fragment_name: alias.fragment.clone(),
                loc: alias.loc,
                compatible_owners: compatible.clone(),
            });
        }
    }

    let possible = ctx.schema.possible_types_of(parent_type);
    let possible_ts = possible
        .iter()
        .map(|c| json_string(c))
        .collect::<Vec<_>>()
        .join(" | ");

    let mut super_owners: Vec<String> = vec![parent_type.to_string()];
    if ctx.schema.type_kind(parent_type) == Some(SchemaTypeKind::Interface) {
        for iface in ctx.schema.interfaces_of(parent_type) {
            if !super_owners.contains(iface) {
                super_owners.push(iface.clone());
            }
        }
    }
    let super_ts = super_owners
        .iter()
        .map(|s| json_string(s))
        .collect::<Vec<_>>()
        .join(" | ");

    let keyed_concrete: Vec<String> = possible
        .iter()
        .filter(|c| !ctx.schema.is_embedded(c))
        .map(|c| json_string(c))
        .collect();
    let keyed_expr = if keyed_concrete.is_empty() {
        None
    } else {
        Some(format!("__FlammeU extends {}", keyed_concrete.join(" | ")))
    };

    let mut sub_ifaces: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for concrete in possible {
        for iface in ctx.schema.interfaces_of(concrete) {
            if !super_owners.contains(iface) {
                sub_ifaces
                    .entry(iface.clone())
                    .or_default()
                    .push(concrete.clone());
            }
        }
    }
    let sub_iface_map_ts = if sub_ifaces.is_empty() {
        None
    } else {
        let entries = sub_ifaces
            .iter()
            .map(|(iface, concretes)| {
                let union = concretes
                    .iter()
                    .map(|c| json_string(c))
                    .collect::<Vec<_>>()
                    .join(" | ");
                format!("readonly {}: {union}", quote_key(iface))
            })
            .collect::<Vec<_>>()
            .join("; ");
        Some(format!("{{ {entries} }}"))
    };

    let mut direct_names: Vec<&str> = Vec::new();
    for name in selection
        .masked_spreads
        .values()
        .map(|s| s.name.as_str())
        .chain(selection.unmasked_spreads.values().map(|s| s.name.as_str()))
        .chain(
            selection
                .aliased_spreads
                .values()
                .map(|a| a.fragment.as_str()),
        )
    {
        if !direct_names.contains(&name) {
            direct_names.push(name);
        }
    }
    let all_narrowed_ts = direct_names
        .iter()
        .map(|name| {
            let raw = format!("__FlammeFragmentOwner<{client_key}, {}>", json_string(name));
            let expanded = expand_owner_ts(&raw, sub_iface_map_ts.as_deref());
            format!("Extract<Exclude<{expanded}, {super_ts}>, {possible_ts}>")
        })
        .collect::<Vec<_>>()
        .join(" | ");

    let fields_only_unmapped = strip_field_locs(selection);
    let mapped_addr = match keyed_expr.as_deref() {
        Some(expr) => AddrCheck::Expr(expr),
        None => AddrCheck::Always(false),
    };

    if selection.branches.is_empty() {
        writer.push(&format!("([{all_narrowed_ts}] extends [never] ? "));
        emit_object_selection(
            writer,
            ctx,
            selection,
            ObjectEmitTarget {
                parent_type,
                typename: TypenameEmit::None,
                mode,
                depth,
                addressable,
                record_spread_checks: false,
            },
        );
        writer.push(&format!(" : (({{ [__FlammeU in {all_narrowed_ts}]: "));
        let mapped_terms = build_filtered_spread_terms(
            selection,
            mode,
            &client_key,
            SpreadFilterTarget::Concrete("__FlammeU"),
            mapped_addr,
            &super_ts,
            sub_iface_map_ts.as_deref(),
        );
        emit_with_filtered_terms(writer, &mapped_terms, |w| {
            emit_object_selection(
                w,
                ctx,
                &fields_only_unmapped,
                ObjectEmitTarget {
                    parent_type,
                    typename: TypenameEmit::TypeExpr("__FlammeU"),
                    mode,
                    depth,
                    addressable: false,
                    record_spread_checks: false,
                },
            );
        });
        writer.push(&format!(" }})[{all_narrowed_ts}] | "));
        let other_terms = build_filtered_spread_terms(
            selection,
            mode,
            &client_key,
            SpreadFilterTarget::Other,
            AddrCheck::Always(addressable),
            &super_ts,
            sub_iface_map_ts.as_deref(),
        );
        emit_with_filtered_terms(writer, &other_terms, |w| {
            emit_object_selection(
                w,
                ctx,
                &fields_only_unmapped,
                ObjectEmitTarget {
                    parent_type,
                    typename: TypenameEmit::Literal("%other"),
                    mode,
                    depth,
                    addressable,
                    record_spread_checks: false,
                },
            );
        });
        writer.push("))");
        return;
    }

    writer.push("(");
    let fields_only_mapped = MappedSelection {
        fields: selection.fields.clone(),
        ..Default::default()
    };
    let mut explicit_names: Vec<String> = Vec::new();
    for (idx, (concrete, branch)) in selection.branches.iter().enumerate() {
        if idx > 0 {
            writer.push(" | ");
        }
        explicit_names.push(json_string(concrete));
        let base_fields = if idx == 0 {
            &fields_only_mapped
        } else {
            &fields_only_unmapped
        };
        let combined = combine_common_and_branch(base_fields, branch);
        let branch_addressable = !ctx.schema.is_embedded(concrete);
        let concrete_lit = json_string(concrete);
        let branch_terms = build_filtered_spread_terms(
            selection,
            mode,
            &client_key,
            SpreadFilterTarget::Concrete(&concrete_lit),
            AddrCheck::Always(branch_addressable),
            &super_ts,
            sub_iface_map_ts.as_deref(),
        );
        emit_with_filtered_terms(writer, &branch_terms, |w| {
            emit_object_selection(
                w,
                ctx,
                &combined,
                ObjectEmitTarget {
                    parent_type: concrete,
                    typename: TypenameEmit::Literal(concrete),
                    mode,
                    depth,
                    addressable: branch_addressable,
                    record_spread_checks: true,
                },
            );
        });
    }
    let extra_narrowed_ts = format!("Exclude<{all_narrowed_ts}, {}>", explicit_names.join(" | "));
    writer.push(&format!(" | ({{ [__FlammeU in {extra_narrowed_ts}]: "));
    let mapped_terms = build_filtered_spread_terms(
        selection,
        mode,
        &client_key,
        SpreadFilterTarget::Concrete("__FlammeU"),
        mapped_addr,
        &super_ts,
        sub_iface_map_ts.as_deref(),
    );
    emit_with_filtered_terms(writer, &mapped_terms, |w| {
        emit_object_selection(
            w,
            ctx,
            &fields_only_unmapped,
            ObjectEmitTarget {
                parent_type,
                typename: TypenameEmit::TypeExpr("__FlammeU"),
                mode,
                depth,
                addressable: false,
                record_spread_checks: false,
            },
        );
    });
    writer.push(&format!(" }})[{extra_narrowed_ts}] | "));
    let other_terms = build_filtered_spread_terms(
        selection,
        mode,
        &client_key,
        SpreadFilterTarget::Other,
        AddrCheck::Always(addressable),
        &super_ts,
        sub_iface_map_ts.as_deref(),
    );
    emit_with_filtered_terms(writer, &other_terms, |w| {
        emit_object_selection(
            w,
            ctx,
            &fields_only_unmapped,
            ObjectEmitTarget {
                parent_type,
                typename: TypenameEmit::Literal("%other"),
                mode,
                depth,
                addressable,
                record_spread_checks: false,
            },
        );
    });
    writer.push(")");
}

fn emit_selection_type(
    writer: &mut MappedWriter,
    ctx: &mut EmitCtx<'_>,
    selection: &MappedSelection,
    parent_type: &str,
    mode: EmitMode,
    depth: usize,
    addressable: bool,
) {
    let is_abstract = matches!(
        ctx.schema.type_kind(parent_type),
        Some(SchemaTypeKind::Interface | SchemaTypeKind::Union)
    );
    let has_direct_spreads = !selection.masked_spreads.is_empty()
        || !selection.aliased_spreads.is_empty()
        || !selection.unmasked_spreads.is_empty();
    if is_abstract
        && has_direct_spreads
        && !ctx.schema.possible_types_of(parent_type).is_empty()
        && !matches!(mode, EmitMode::Optimistic)
    {
        emit_abstract_spread_selection(
            writer,
            ctx,
            selection,
            parent_type,
            mode,
            depth,
            addressable,
        );
        return;
    }

    if !selection.branches.is_empty() && !matches!(mode, EmitMode::Optimistic) {
        writer.push("(");
        let mut first = true;
        for (concrete, branch) in selection.branches.iter() {
            if !first {
                writer.push(" | ");
            }
            first = false;
            let combined = combine_common_and_branch(selection, branch);
            let branch_addressable = !ctx.schema.is_embedded(concrete);
            emit_object_selection(
                writer,
                ctx,
                &combined,
                ObjectEmitTarget {
                    parent_type: concrete,
                    typename: TypenameEmit::Literal(concrete),
                    mode,
                    depth,
                    addressable: branch_addressable,
                    record_spread_checks: true,
                },
            );
        }
        if !first {
            writer.push(" | ");
        }
        let other = MappedSelection {
            fields: selection.fields.clone(),
            masked_spreads: selection.masked_spreads.clone(),
            unmasked_spreads: selection.unmasked_spreads.clone(),
            aliased_spreads: selection.aliased_spreads.clone(),
            branches: JsObject::new(),
        };
        emit_object_selection(
            writer,
            ctx,
            &other,
            ObjectEmitTarget {
                parent_type,
                typename: TypenameEmit::Literal("%other"),
                mode,
                depth,
                addressable,
                record_spread_checks: true,
            },
        );
        writer.push(")");
        return;
    }

    emit_object_selection(
        writer,
        ctx,
        selection,
        ObjectEmitTarget {
            parent_type,
            typename: TypenameEmit::None,
            mode,
            depth,
            addressable,
            record_spread_checks: true,
        },
    );
}

#[derive(Clone, Copy)]
struct ObjectEmitTarget<'a> {
    parent_type: &'a str,
    typename: TypenameEmit<'a>,
    mode: EmitMode,
    depth: usize,
    addressable: bool,
    record_spread_checks: bool,
}

fn emit_object_selection(
    writer: &mut MappedWriter,
    ctx: &mut EmitCtx<'_>,
    selection: &MappedSelection,
    target: ObjectEmitTarget<'_>,
) {
    let ObjectEmitTarget {
        parent_type,
        typename,
        mode,
        depth,
        addressable,
        record_spread_checks,
    } = target;
    let indent = "\t".repeat(depth + 1);
    let close_indent = "\t".repeat(depth);
    let is_optimistic = matches!(mode, EmitMode::Optimistic);
    let client_key = json_string(ctx.client_name);

    if record_spread_checks
        && matches!(
            mode,
            EmitMode::OperationResult { .. } | EmitMode::FragmentData { .. }
        )
    {
        let compatible = compatible_owner_types(parent_type, ctx.schema);
        for (_, spread) in selection.masked_spreads.iter() {
            ctx.collect.spread_checks.push(SpreadCheck {
                fragment_name: spread.name.clone(),
                loc: spread.loc,
                compatible_owners: compatible.clone(),
            });
        }
        for (_, spread) in selection.unmasked_spreads.iter() {
            ctx.collect.spread_checks.push(SpreadCheck {
                fragment_name: spread.name.clone(),
                loc: spread.loc,
                compatible_owners: compatible.clone(),
            });
        }
        for (_, alias) in selection.aliased_spreads.iter() {
            ctx.collect.spread_checks.push(SpreadCheck {
                fragment_name: alias.fragment.clone(),
                loc: alias.loc,
                compatible_owners: compatible.clone(),
            });
        }
    }

    let has_typename = !matches!(typename, TypenameEmit::None);
    let emit_masked_refs =
        addressable && !matches!(mode, EmitMode::Unmasked | EmitMode::Optimistic);
    let has_loading_frame_prop = matches!(
        mode,
        EmitMode::LoadingFrame { .. }
            | EmitMode::OperationResult { has_loading: true }
            | EmitMode::FragmentData { loading: true }
    );
    let has_object_members = has_typename
        || !selection.fields.is_empty()
        || (emit_masked_refs
            && (!selection.masked_spreads.is_empty() || !selection.aliased_spreads.is_empty()))
        || has_loading_frame_prop;

    let intersections = build_spread_intersections(selection, mode, addressable, &client_key);

    if !has_object_members {
        if intersections.is_empty() {
            writer.push("Record<string, never>");
        } else if intersections.len() == 1 {
            writer.push(&intersections[0]);
        } else {
            for _ in 0..intersections.len() - 1 {
                writer.push("__FlammeMerge<");
            }
            writer.push(&intersections[0]);
            for term in &intersections[1..] {
                writer.push(", ");
                writer.push(term);
                writer.push(">");
            }
        }
        return;
    }

    for _ in 0..intersections.len() {
        writer.push("__FlammeMerge<");
    }

    writer.push_line("{");

    match typename {
        TypenameEmit::None => {}
        TypenameEmit::Literal(lit) => {
            writer.push_line(&format!(
                "{indent}readonly __typename: {};",
                json_string(lit)
            ));
        }
        TypenameEmit::TypeExpr(expr) => {
            writer.push_line(&format!("{indent}readonly __typename: {expr};"));
        }
    }

    for (response_key, field) in selection.fields.iter() {
        if has_typename && response_key == "__typename" {
            continue;
        }
        writer.push(&indent);
        writer.push("readonly ");
        if is_identifier(response_key) {
            writer.push_mapped_verbatim(response_key, field.key_loc, GRAPHQL_SPAN_FEATURES);
        } else {
            writer.push(&json_string(response_key));
        }
        if field.conditional || is_optimistic {
            writer.push("?");
        }
        writer.push(": ");

        if field.field_name == "__typename" {
            let lit = match typename {
                TypenameEmit::Literal(lit) => Some(lit),
                TypenameEmit::None | TypenameEmit::TypeExpr(_) => None,
            };
            writer.push(&typename_ts_type(parent_type, lit, ctx.schema));
            writer.push_line(";");
            continue;
        }

        let Some(ft) = ctx.schema.field_type(parent_type, &field.field_name) else {
            writer.push_line("unknown;");
            continue;
        };
        let named = unwrap_named_type(ft);
        let is_leaf = ctx.schema.is_leaf(named);
        let non_null_outer = matches!(ft, TypeNode::NonNull(_)) || field.is_required;

        let inner_mode = match mode {
            EmitMode::LoadingFrame { cascading } => EmitMode::LoadingFrame {
                cascading: cascading || field.has_loading,
            },
            other => other,
        };

        let child_has_required = field
            .selection
            .as_ref()
            .is_some_and(selection_has_direct_required);

        if field.is_stream {
            writer.push("Incremental<");
        }

        if is_leaf {
            let depth_lists = list_depth(ft);
            let base = ts_type_for_type_node(ft, ctx.schema, ctx.config, true);
            let adjusted = if field.is_required {
                base.strip_suffix(" | null").unwrap_or(&base).to_string()
            } else {
                base
            };
            match mode {
                EmitMode::LoadingFrame { cascading } if cascading || field.has_loading => {
                    if depth_lists > 0 {
                        for _ in 0..depth_lists {
                            writer.push("ReadonlyArray<");
                        }
                        writer.push("LoadingType");
                        for _ in 0..depth_lists {
                            writer.push(">");
                        }
                    } else {
                        writer.push("LoadingType");
                    }
                }
                EmitMode::FragmentData { loading } if loading || field.has_loading => {
                    if depth_lists > 0 {
                        let leaf_ty = ts_type_for_leaf(named, ctx.schema, ctx.config, true);
                        for _ in 0..depth_lists {
                            writer.push("ReadonlyArray<");
                        }
                        writer.push(&format!("LoadingType | {leaf_ty}"));
                        for _ in 0..depth_lists {
                            writer.push(">");
                        }
                        if !non_null_outer {
                            writer.push(" | null");
                        }
                    } else {
                        writer.push(&format!("LoadingType | {adjusted}"));
                    }
                }
                _ => writer.push(&adjusted),
            }
        } else if let Some(sub) = &field.selection {
            let depth_lists = list_depth(ft);
            for _ in 0..depth_lists {
                writer.push("ReadonlyArray<");
            }
            let nullable_elem = !non_null_outer || child_has_required;
            let child_addressable = !ctx.schema.is_embedded(named) || field.forced_record;
            emit_selection_type(
                writer,
                ctx,
                sub,
                named,
                inner_mode,
                depth + 1,
                child_addressable,
            );
            for _ in 0..depth_lists {
                writer.push(">");
            }
            if field.has_list_id {
                writer.push(" & { readonly __id: string }");
            }
            if nullable_elem && !is_optimistic {
                writer.push(" | null");
            }
        } else {
            writer.push("unknown");
        }

        if field.is_stream {
            writer.push(">");
        }
        writer.push_line(";");
    }

    if emit_masked_refs {
        for (_, alias) in selection.aliased_spreads.iter() {
            writer.push_line(&format!(
                "{indent}readonly {}{}: {{ readonly \" $fragments\": {{ readonly {}: FragmentRef{} }} }};",
                quote_key(&alias.alias),
                if alias.conditional { "?" } else { "" },
                quote_key(&alias.fragment),
                if alias.conditional { " | undefined" } else { "" }
            ));
        }

        if !selection.masked_spreads.is_empty() {
            writer.push_line(&format!("{indent}readonly \" $fragments\": {{"));
            let mut transitive_terms: Vec<(&str, bool)> = Vec::new();
            for (_, spread) in selection.masked_spreads.iter() {
                writer.push(&format!("{indent}\treadonly "));
                if is_identifier(&spread.name) {
                    writer.push_mapped_verbatim(&spread.name, spread.loc, GRAPHQL_SPAN_FEATURES);
                } else {
                    writer.push(&json_string(&spread.name));
                }
                writer.push_line(if spread.conditional {
                    ": FragmentRef | undefined;"
                } else {
                    ": FragmentRef;"
                });
                transitive_terms.push((spread.name.as_str(), spread.conditional));
            }
            writer.push(&format!("{indent}}}"));
            for (frag_name, cond) in transitive_terms {
                let term = format!(
                    "__FlammeFragmentSpreads<{client_key}, {}>",
                    json_string(frag_name),
                );
                if cond {
                    writer.push(&format!(" & __FlammeMaybeRefs<{term}>"));
                } else {
                    writer.push(&format!(" & {term}"));
                }
            }
            writer.push_line(";");
        }
    }

    match mode {
        EmitMode::LoadingFrame { .. } => {
            writer.push_line(&format!("{indent}readonly \" $loadingFrame\": true;"));
        }
        EmitMode::OperationResult { has_loading: true }
        | EmitMode::FragmentData { loading: true } => {
            writer.push_line(&format!("{indent}readonly \" $loadingFrame\"?: undefined;"));
        }
        _ => {}
    }

    writer.push(&format!("{close_indent}}}"));

    for term in intersections {
        writer.push(", ");
        writer.push(&term);
        writer.push(">");
    }
}

fn build_spread_intersections(
    selection: &MappedSelection,
    mode: EmitMode,
    addressable: bool,
    client_key: &str,
) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    match mode {
        EmitMode::Unmasked => {
            let mut seen: BTreeSet<&str> = BTreeSet::new();
            let all = selection
                .masked_spreads
                .values()
                .map(|s| (s.name.as_str(), s.conditional))
                .chain(
                    selection
                        .unmasked_spreads
                        .values()
                        .map(|s| (s.name.as_str(), s.conditional)),
                )
                .chain(
                    selection
                        .aliased_spreads
                        .values()
                        .map(|a| (a.fragment.as_str(), a.conditional)),
                );
            for (name, cond) in all {
                if !seen.insert(name) {
                    continue;
                }
                let expr = format!(
                    "__FlammeFragmentUnmasked<{client_key}, {}>",
                    json_string(name)
                );
                if cond {
                    terms.push(format!("Partial<{expr}>"));
                } else {
                    terms.push(expr);
                }
            }
        }
        EmitMode::OperationResult { .. } | EmitMode::FragmentData { .. } | EmitMode::Inlined => {
            for (_, spread) in selection.unmasked_spreads.iter() {
                let base = format!(
                    "__FlammeFragmentInlined<{client_key}, {}>",
                    json_string(&spread.name)
                );
                let expr = if addressable {
                    if spread.conditional {
                        format!("__FlammeConditionalInlined<{base}>")
                    } else {
                        base
                    }
                } else if spread.conditional {
                    format!("Partial<__FlammeStripFragments<{base}>>")
                } else {
                    format!("__FlammeStripFragments<{base}>")
                };
                terms.push(expr);
            }
        }
        EmitMode::LoadingFrame { cascading } => {
            for (_, spread) in selection.unmasked_spreads.iter() {
                let base = format!(
                    "__FlammeFragmentInlined<{client_key}, {}>",
                    json_string(&spread.name)
                );
                let shaped = if addressable {
                    base
                } else {
                    format!("__FlammeStripFragments<{base}>")
                };
                let expr = if cascading || spread.has_loading {
                    format!("__FlammeToLoading<{shaped}>")
                } else if spread.conditional {
                    if addressable {
                        format!("__FlammeConditionalInlined<{shaped}>")
                    } else {
                        format!("Partial<{shaped}>")
                    }
                } else {
                    shaped
                };
                terms.push(expr);
            }
        }
        EmitMode::Optimistic => {
            for (_, spread) in selection.unmasked_spreads.iter() {
                let base = format!(
                    "__FlammeFragmentInlined<{client_key}, {}>",
                    json_string(&spread.name)
                );
                terms.push(format!("Partial<__FlammeStripFragments<{base}>>"));
            }
        }
    }
    terms
}

fn selection_has_direct_required(selection: &MappedSelection) -> bool {
    selection.fields.values().any(|f| f.is_required)
        || selection
            .branches
            .values()
            .any(|b| b.fields.values().any(|f| f.is_required))
}

fn compatible_owner_types(parent_type: &str, schema: &SchemaIndex) -> Vec<String> {
    let mut out: BTreeSet<String> = BTreeSet::new();
    out.insert(parent_type.to_string());
    for iface in schema.interfaces_of(parent_type) {
        out.insert(iface.clone());
    }
    for possible in schema.possible_types_of(parent_type) {
        out.insert(possible.clone());
        for iface in schema.interfaces_of(possible) {
            out.insert(iface.clone());
        }
    }
    out.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_project(sdl: &str) -> ContentMapperProject {
        test_project_with_config(
            sdl,
            RustConfig {
                project_dir: "/proj".into(),
                include: vec!["src/**/*.{gql,graphql}".into()],
                ..Default::default()
            },
        )
    }

    #[test]
    fn emits_schema_enums_and_inputs_with_valid_span_maps() {
        let sdl = "enum Status { OPEN CLOSED }\ninput Filter { status: Status, limit: Int! }\ntype Query { ok: Boolean! }\n";
        let proj = test_project(sdl);
        let res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/schema.graphql".into(),
            content: sdl.into(),
        });
        assert!(res.diagnostics.is_empty());
        assert!(
            res.text
                .contains("export type Status = \"OPEN\" | \"CLOSED\";")
        );
        assert!(res.text.contains("export interface Filter {"));
        assert!(res.text.contains("export interface __FlammeSchema {"));
        assert!(res.text.contains("readonly ok: boolean;"));
        assert!(!res.mappings.is_empty());
        assert_valid_mappings(&res.text, sdl, &res.mappings);
    }

    #[test]
    fn emits_schema_output_and_union_maps_for_vue_fragment_blocks() {
        let sdl = "type Query { search: [SearchResult!]! node: Node }\ninterface Node { id: ID! }\nunion SearchResult = Species | Move\ntype Species implements Node { id: ID! name: String! sprites: Sprites }\ntype Sprites { front: String }\ntype Move implements Node { id: ID! power: Int }\n";
        let proj = test_project(sdl);
        let res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/schema.graphql".into(),
            content: sdl.into(),
        });
        assert!(res.diagnostics.is_empty());
        assert!(res.text.contains("export interface __FlammeSchema {"));
        assert!(
            res.text
                .contains("readonly sprites: __FlammeSchema[\"Sprites\"] | null;")
        );
        assert!(res.text.contains(
            "readonly SearchResult: __FlammeSchema[\"Species\"] | __FlammeSchema[\"Move\"];"
        ));
        assert!(
            res.text
                .contains("readonly Node: {\n\t\treadonly __typename: \"Species\" | \"Move\";")
        );
    }

    #[test]
    fn emits_query_and_fragment_with_global_registry_and_span_maps() {
        let sdl = "type Query { species(id: Int! = 1): Species }\ntype Species { id: ID! name: String! }\n";
        let proj = test_project(sdl);

        let frag_src = "fragment SpriteInfo on Species {\n  id\n  name\n}\n";
        let frag_res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/SpriteInfo.gql".into(),
            content: frag_src.into(),
        });
        assert!(frag_res.diagnostics.is_empty());
        assert!(frag_res.text.contains("export type SpriteInfo$key ="));
        assert!(frag_res.text.contains("export type SpriteInfo$data ="));
        assert!(frag_res.text.contains("export default SpriteInfo;"));
        assert!(frag_res.text.contains("interface FlammeFragmentRegistry"));
        assert_valid_mappings(&frag_res.text, frag_src, &frag_res.mappings);

        let query_src = "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    ...SpriteInfo\n  }\n}\n";
        let query_res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/Info.gql".into(),
            content: query_src.into(),
        });
        assert!(query_res.diagnostics.is_empty());
        assert!(query_res.text.contains("export type Info$result ="));
        assert!(query_res.text.contains("readonly id?: number;"));
        assert!(query_res.text.contains("readonly SpriteInfo: FragmentRef;"));
        assert!(query_res.text.contains("export default Info;"));
        assert!(query_res.text.contains("__FlammeSpreadCheck_0"));
        assert_valid_mappings(&query_res.text, query_src, &query_res.mappings);
    }

    #[test]
    fn reports_only_syntax_errors_as_mapper_diagnostics() {
        let sdl = "type Query { ok: Boolean! }\n";
        let proj = test_project(sdl);
        let res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/Broken.gql".into(),
            content: "query Broken { ok ".into(),
        });
        assert_eq!(res.diagnostics.len(), 1);
        assert_eq!(res.diagnostics[0].code, 1011);
    }

    fn test_project_with_config(sdl: &str, config: RustConfig) -> ContentMapperProject {
        ContentMapperProject::open(ContentMapperOpenRequest {
            project_dir: "/proj".into(),
            root_dir: Some("/proj".into()),
            clients: vec![ContentMapperClientSpec {
                name: "default".into(),
                schema_sdl: sdl.into(),
                schema_path: Some("/proj/schema.graphql".into()),
                config,
            }],
        })
        .expect("project opens")
    }

    fn compile_with_emit(
        sdl: &str,
        config: RustConfig,
        files: &[(&str, &str)],
    ) -> BTreeMap<String, String> {
        let request = crate::request::CompileRequest {
            config,
            schema: crate::request::SchemaInput {
                sdl: sdl.to_string(),
                file: "/proj/schema.graphql".to_string(),
            },
            files: Some(
                files
                    .iter()
                    .map(|(path, content)| {
                        let relative = path.strip_prefix("/proj/").unwrap_or(path).to_string();
                        crate::extract::SourceFile {
                            relative,
                            absolute: (*path).to_string(),
                            text: (*content).to_string(),
                            size: content.len() as u64,
                            mtime_ms: 0.0,
                        }
                    })
                    .collect(),
            ),
            options: crate::request::CompileOptions::default(),
            persisted_committed: None,
            persisted_path: None,
            cache: None,
            sources: None,
            route_documents: None,
        };
        let response = crate::compile(&request);
        let errors: Vec<_> = response
            .diagnostics
            .iter()
            .filter(|d| d.severity == crate::diagnostics::Severity::Error)
            .collect();
        assert!(errors.is_empty(), "unexpected compile errors: {errors:?}");
        response
            .files
            .into_iter()
            .map(|f| (f.path, f.contents))
            .collect()
    }

    fn type_block<'a>(source: &'a str, marker: &str) -> &'a str {
        let start = source
            .find(marker)
            .unwrap_or_else(|| panic!("missing `{marker}` in:\n{source}"));
        let rest = &source[start..];
        let end = rest[marker.len()..]
            .find("\nexport ")
            .map(|offset| marker.len() + offset)
            .unwrap_or(rest.len());
        &rest[..end]
    }

    #[test]
    fn embedded_keyability_matches_emit_for_inline_keyed_descendant_and_paginated_connection() {
        let sdl = "\
type Query {
  species(id: Int!): Species
  moves(first: Int, after: String): MoveConnection!
}
type Species {
  id: ID!
  name: String!
  stats: Stats!
}
type Stats {
  hp: Int!
  attack: Int!
}
type MoveConnection {
  edges: [MoveEdge!]!
  pageInfo: PageInfo!
}
type MoveEdge {
  cursor: String
  node: Move!
}
type Move {
  id: ID!
  name: String!
}
type PageInfo {
  startCursor: String
  endCursor: String
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
}
";
        let stats_frag = "fragment StatsInfo on Stats { attack }\n";
        let species_frag = "fragment SpeciesInfo on Species { name }\n";
        let move_frag = "fragment MoveInfo on Move { name }\n";
        let conn_frag = "fragment ConnInfo on MoveConnection { pageInfo { hasNextPage } }\n";
        let info_query = "\
query Info($id: Int! = 1) {
  species(id: $id) {
    id
    stats {
      hp
      ...StatsInfo
    }
    ...SpeciesInfo
  }
  moves {
    edges {
      cursor
      node {
        id
        ...MoveInfo
      }
    }
  }
}
";
        let paged_query = "\
query Paged {
  moves(first: 5) @paginate(mode: SinglePage, name: \"PagedMoves\") {
    ...ConnInfo
    edges {
      node {
        id
      }
    }
  }
}
";
        let config = RustConfig {
            project_dir: "/proj".into(),
            runtime_dir: "/proj/.flamme".into(),
            include: vec!["src/**/*.{gql,graphql}".into()],
            ..Default::default()
        };

        let emitted = compile_with_emit(
            sdl,
            config.clone(),
            &[
                ("/proj/src/StatsInfo.gql", stats_frag),
                ("/proj/src/SpeciesInfo.gql", species_frag),
                ("/proj/src/MoveInfo.gql", move_frag),
                ("/proj/src/ConnInfo.gql", conn_frag),
                ("/proj/src/Info.gql", info_query),
                ("/proj/src/Paged.gql", paged_query),
            ],
        );
        let emit_info = type_block(&emitted["artifacts/Info.ts"], "export type Info$result =");
        let emit_paged = type_block(&emitted["artifacts/Paged.ts"], "export type Paged$result =");

        let proj = test_project_with_config(sdl, config);
        let cm_info = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/Info.gql".into(),
            content: info_query.into(),
        });
        let cm_paged = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/Paged.gql".into(),
            content: paged_query.into(),
        });
        assert!(cm_info.diagnostics.is_empty());
        assert!(cm_paged.diagnostics.is_empty());
        assert_valid_mappings(&cm_info.text, info_query, &cm_info.mappings);
        assert_valid_mappings(&cm_paged.text, paged_query, &cm_paged.mappings);

        let cm_info_result = type_block(&cm_info.text, "export type Info$result =");
        let cm_paged_result = type_block(&cm_paged.text, "export type Paged$result =");

        assert!(
            !emit_info.contains("StatsInfo"),
            "emit must not emit $fragments on embedded Stats"
        );
        assert!(
            !cm_info_result.contains("StatsInfo"),
            "content_mapper must not emit $fragments on embedded Stats:\n{cm_info_result}"
        );
        assert!(emit_info.contains("SpeciesInfo: FragmentRef;"));
        assert!(cm_info_result.contains("SpeciesInfo: FragmentRef;"));
        assert!(emit_info.contains("MoveInfo: FragmentRef;"));
        assert!(cm_info_result.contains("MoveInfo: FragmentRef;"));

        assert!(emit_paged.contains("ConnInfo: FragmentRef;"));
        assert!(
            cm_paged_result.contains("ConnInfo: FragmentRef;"),
            "forced-record @paginate connection must remain addressable:\n{cm_paged_result}"
        );

        let union_sdl = "\
type Query {
  search: SearchResult
  stats: Stats
}
union SearchResult = Species | Move
type Species { id: ID! name: String! }
type Move { name: String! power: Int! }
type Stats { hp: Int! }
";
        let union_query = "\
query SearchEmbedded {
  search {
    ... on Species {
      id
      ...SpeciesCard
    }
    ... on Move {
      name
      ...MoveCard
    }
  }
  stats {
    hp
    ...StatsCard @as(name: \"card\")
  }
}
";
        let union_proj = test_project(union_sdl);
        let cm_union = union_proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/SearchEmbedded.gql".into(),
            content: union_query.into(),
        });
        assert!(cm_union.diagnostics.is_empty());
        assert_valid_mappings(&cm_union.text, union_query, &cm_union.mappings);
        let cm_union_result = type_block(&cm_union.text, "export type SearchEmbedded$result =");
        assert!(cm_union_result.contains("SpeciesCard: FragmentRef;"));
        assert!(
            !cm_union_result.contains("MoveCard"),
            "embedded concrete union branch must not emit $fragments:\n{cm_union_result}"
        );
        assert!(
            !cm_union_result.contains("StatsCard"),
            "@as on embedded type must not emit $fragments:\n{cm_union_result}"
        );
    }

    #[test]
    fn fragment_masking_directives_and_default_config_match_emit() {
        let sdl = "\
type Query {
  species: Species
  stats: Stats
}
type Species {
  id: ID!
  name: String!
  flavor: String
}
type Stats {
  hp: Int!
  attack: Int!
}
";
        let name_frag = "fragment SpeciesName on Species { name }\n";
        let flavor_frag = "fragment SpeciesFlavor on Species { flavor }\n";
        let stats_frag = "fragment StatsAttack on Stats { attack }\n";
        let wrapper_frag = "\
fragment SpeciesWrapper on Species {
  id
  ...SpeciesName @mask_disable
  ...SpeciesFlavor @mask_enable
}
";
        let query_src = "\
query MaskCheck {
  species {
    id
    ...SpeciesName @mask_disable
    ...SpeciesFlavor @mask_enable
  }
  stats {
    hp
    ...StatsAttack @mask_disable
  }
}
";
        let wrapper_query = "\
query WrapperHost {
  species {
    id
    ...SpeciesWrapper
  }
}
";
        let enabled_cfg = RustConfig {
            project_dir: "/proj".into(),
            runtime_dir: "/proj/.flamme".into(),
            include: vec!["src/**/*.{gql,graphql}".into()],
            default_fragment_masking: "enable".into(),
            ..Default::default()
        };

        let emitted_enabled = compile_with_emit(
            sdl,
            enabled_cfg.clone(),
            &[
                ("/proj/src/SpeciesName.gql", name_frag),
                ("/proj/src/SpeciesFlavor.gql", flavor_frag),
                ("/proj/src/StatsAttack.gql", stats_frag),
                ("/proj/src/SpeciesWrapper.gql", wrapper_frag),
                ("/proj/src/WrapperHost.gql", wrapper_query),
                ("/proj/src/MaskCheck.gql", query_src),
            ],
        );
        let emit_result = type_block(
            &emitted_enabled["artifacts/MaskCheck.ts"],
            "export type MaskCheck$result =",
        );
        let emit_wrapper_key = type_block(
            &emitted_enabled["artifacts/SpeciesWrapper.ts"],
            "export type SpeciesWrapper$key =",
        );

        let proj_enabled = test_project_with_config(sdl, enabled_cfg);
        let cm_query = proj_enabled.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/MaskCheck.gql".into(),
            content: query_src.into(),
        });
        let cm_wrapper = proj_enabled.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/SpeciesWrapper.gql".into(),
            content: wrapper_frag.into(),
        });
        assert_valid_mappings(&cm_query.text, query_src, &cm_query.mappings);
        assert_valid_mappings(&cm_wrapper.text, wrapper_frag, &cm_wrapper.mappings);

        let cm_result = type_block(&cm_query.text, "export type MaskCheck$result =");
        let cm_wrapper_key = type_block(&cm_wrapper.text, "export type SpeciesWrapper$key =");

        assert!(!emit_result.contains("SpeciesName: FragmentRef"));
        assert!(emit_result.contains("SpeciesFlavor: FragmentRef"));
        assert!(
            !cm_result.contains("SpeciesName: FragmentRef"),
            "@mask_disable must not emit SpeciesName in $fragments:\n{cm_result}"
        );
        assert!(
            cm_result.contains("__FlammeFragmentInlined<\"default\", \"SpeciesName\">"),
            "@mask_disable must inline SpeciesName:\n{cm_result}"
        );
        assert!(
            cm_result.contains("SpeciesFlavor: FragmentRef;"),
            "@mask_enable must emit SpeciesFlavor in $fragments:\n{cm_result}"
        );
        assert!(
            cm_result.contains("__FlammeFragmentInlined<\"default\", \"StatsAttack\">"),
            "@mask_disable on embedded Stats must still inline StatsAttack:\n{cm_result}"
        );
        assert!(!cm_result.contains("StatsAttack: FragmentRef"));

        assert!(!emit_wrapper_key.contains("SpeciesName"));
        assert!(emit_wrapper_key.contains("SpeciesFlavor"));
        assert!(
            !cm_wrapper_key.contains("readonly SpeciesName:"),
            "$key must exclude @mask_disable spreads as direct keys:\n{cm_wrapper_key}"
        );
        assert!(cm_wrapper_key.contains("readonly SpeciesFlavor: FragmentRef | undefined;"));

        let default_query = "\
query DefaultUnmasked {
  species {
    id
    ...SpeciesName
    ...SpeciesFlavor @mask_enable
  }
}
";
        let disabled_cfg = RustConfig {
            project_dir: "/proj".into(),
            runtime_dir: "/proj/.flamme".into(),
            include: vec!["src/**/*.{gql,graphql}".into()],
            default_fragment_masking: "disable".into(),
            ..Default::default()
        };

        let emitted_disabled = compile_with_emit(
            sdl,
            disabled_cfg.clone(),
            &[
                ("/proj/src/SpeciesName.gql", name_frag),
                ("/proj/src/SpeciesFlavor.gql", flavor_frag),
                ("/proj/src/DefaultUnmasked.gql", default_query),
            ],
        );
        let emit_default = type_block(
            &emitted_disabled["artifacts/DefaultUnmasked.ts"],
            "export type DefaultUnmasked$result =",
        );
        let proj_disabled = test_project_with_config(sdl, disabled_cfg);
        let cm_default = proj_disabled.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/DefaultUnmasked.gql".into(),
            content: default_query.into(),
        });
        let cm_default_result =
            type_block(&cm_default.text, "export type DefaultUnmasked$result =");

        assert!(!emit_default.contains("SpeciesName: FragmentRef"));
        assert!(emit_default.contains("SpeciesFlavor: FragmentRef"));
        assert!(
            !cm_default_result.contains("SpeciesName: FragmentRef"),
            "defaultFragmentMasking: disable must unmask bare spreads:\n{cm_default_result}"
        );
        assert!(
            cm_default_result.contains("__FlammeFragmentInlined<\"default\", \"SpeciesName\">"),
            "defaultFragmentMasking: disable must inline bare spreads:\n{cm_default_result}"
        );
        assert!(
            cm_default_result.contains("SpeciesFlavor: FragmentRef;"),
            "@mask_enable must override defaultFragmentMasking: disable:\n{cm_default_result}"
        );
    }

    #[test]
    fn resolves_custom_schema_root_operation_types_matching_emit() {
        let sdl = "\
schema {
  query: Queries
  mutation: Mutations
  subscription: Subscriptions
}
type Queries {
  ticket(id: ID!): Ticket
}
type Mutations {
  closeTicket(id: ID!): Ticket!
}
type Subscriptions {
  ticketUpdated(id: ID!): Ticket!
}
type Ticket {
  id: ID!
  title: String!
}
";
        let query_src = "query GetTicket($id: ID!) { ticket(id: $id) { id title } }\n";
        let mut_src = "mutation CloseTicket($id: ID!) { closeTicket(id: $id) { id title } }\n";
        let sub_src =
            "subscription WatchTicket($id: ID!) { ticketUpdated(id: $id) { id title } }\n";

        let config = RustConfig {
            project_dir: "/proj".into(),
            runtime_dir: "/proj/.flamme".into(),
            include: vec!["src/**/*.{gql,graphql}".into()],
            ..Default::default()
        };
        let emitted = compile_with_emit(
            sdl,
            config.clone(),
            &[
                ("/proj/src/GetTicket.gql", query_src),
                ("/proj/src/CloseTicket.gql", mut_src),
                ("/proj/src/WatchTicket.gql", sub_src),
            ],
        );
        let proj = test_project_with_config(sdl, config);

        for (file, src, op) in [
            ("/proj/src/GetTicket.gql", query_src, "GetTicket"),
            ("/proj/src/CloseTicket.gql", mut_src, "CloseTicket"),
            ("/proj/src/WatchTicket.gql", sub_src, "WatchTicket"),
        ] {
            let emit_res = type_block(
                &emitted[&format!("artifacts/{op}.ts")],
                &format!("export type {op}$result ="),
            );
            let cm = proj.transform(&ContentMapperTransformRequest {
                file_name: file.into(),
                content: src.into(),
            });
            assert!(cm.diagnostics.is_empty());
            assert_valid_mappings(&cm.text, src, &cm.mappings);
            let cm_res = type_block(&cm.text, &format!("export type {op}$result ="));
            assert!(emit_res.contains("readonly title: string;"));
            assert!(
                cm_res.contains("readonly title: string;") && !cm_res.contains("unknown"),
                "{op} must resolve custom root operation type:\n{cm_res}"
            );
        }
    }

    #[test]
    fn abstract_typename_without_duplicates_and_deep_merged_composite_fields_match_emit() {
        let sdl = "\
type Query {
  projectLike: ProjectLike
  emptyIface: EmptyIface
  search: SearchResult
  project: Project
}
interface ProjectLike {
  id: ID!
  author: Author!
}
interface EmptyIface {
  id: ID!
}
union SearchResult = Project | Group
type Project implements ProjectLike {
  id: ID!
  name: String!
  author: Author!
}
type Group implements ProjectLike {
  id: ID!
  path: String!
  author: Author!
}
type Author {
  id: ID!
  name: String!
  email: String!
  avatar: String
}
";
        let bare_abstract = "\
query BareAbstract {
  projectLike {
    __typename
    id
  }
  emptyIface {
    __typename
    id
  }
  search {
    __typename
  }
}
";
        let explicit_typename_and_merge = "\
query ExplicitAndMerged($a: Boolean!, $b: Boolean!, $c: Boolean!) {
  projectLike {
    __typename
    kind: __typename
    author {
      id
    }
    ... on Project {
      __typename
      name
      author {
        name
      }
    }
    ... on ProjectLike {
      author {
        email
      }
    }
  }
  project {
    id
    author {
      id
      name
    }
    author {
      email
      avatar
    }
    condAuthor: author @include(if: $a) {
      id
      name
      avatar
    }
    condAuthor: author @include(if: $b) {
      id
      email
      avatar @include(if: $c)
    }
  }
  nestedCond: project @include(if: $a) {
    author {
      id
      name
    }
    ...ProjectA
  }
  nestedCond: project @include(if: $b) {
    author @include(if: $c) {
      id
      email
    }
    ...ProjectA @include(if: $c)
  }
}
";
        let config = RustConfig {
            project_dir: "/proj".into(),
            runtime_dir: "/proj/.flamme".into(),
            include: vec!["src/**/*.{gql,graphql}".into()],
            ..Default::default()
        };
        let emitted = compile_with_emit(
            sdl,
            config.clone(),
            &[
                (
                    "/proj/src/ProjectA.gql",
                    "fragment ProjectA on Project { id }\n",
                ),
                ("/proj/src/BareAbstract.gql", bare_abstract),
                (
                    "/proj/src/ExplicitAndMerged.gql",
                    explicit_typename_and_merge,
                ),
            ],
        );
        let emit_merged = type_block(
            &emitted["artifacts/ExplicitAndMerged.ts"],
            "export type ExplicitAndMerged$result =",
        );

        let proj = test_project_with_config(sdl, config);
        let cm_bare = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/BareAbstract.gql".into(),
            content: bare_abstract.into(),
        });
        assert!(cm_bare.diagnostics.is_empty());
        assert_valid_mappings(&cm_bare.text, bare_abstract, &cm_bare.mappings);
        let bare_res = type_block(&cm_bare.text, "export type BareAbstract$result =");
        assert!(
            !bare_res.contains("\"ProjectLike\"")
                && !bare_res.contains("\"EmptyIface\"")
                && !bare_res.contains("\"SearchResult\""),
            "must never emit abstract interface/union name as __typename:\n{bare_res}"
        );
        assert!(
            bare_res.contains("readonly __typename: \"Project\" | \"Group\";"),
            "interface/union __typename should list concrete possible types:\n{bare_res}"
        );
        assert!(
            bare_res.contains("readonly __typename: string;"),
            "interface with no implementors should type __typename as string:\n{bare_res}"
        );

        let cm_merged = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/ExplicitAndMerged.gql".into(),
            content: explicit_typename_and_merge.into(),
        });
        assert!(cm_merged.diagnostics.is_empty());
        assert_valid_mappings(
            &cm_merged.text,
            explicit_typename_and_merge,
            &cm_merged.mappings,
        );
        let merged_res = type_block(&cm_merged.text, "export type ExplicitAndMerged$result =");

        for branch_lit in ["\"Project\"", "\"Group\"", "\"%other\""] {
            let needle = format!("readonly __typename: {branch_lit};");
            assert_eq!(
                merged_res.matches(&needle).count(),
                1,
                "expected exactly one {needle} (no TS2300 duplicate) in:\n{merged_res}"
            );
        }
        assert!(merged_res.contains("readonly kind: \"Project\";"));
        assert!(merged_res.contains("readonly kind: \"Group\";"));
        assert!(merged_res.contains("readonly kind: \"%other\";"));

        let emit_project_branch =
            object_block_containing(emit_merged, "readonly __typename: \"Project\";");
        assert!(
            emit_project_branch.contains("readonly id: string;")
                && emit_project_branch.contains("readonly name: string;")
        );
        let emit_project_block = object_block_after(emit_merged, "readonly project:");
        let emit_plain_author = object_block_after(emit_project_block, "readonly author:");
        assert!(
            emit_plain_author.contains("readonly id: string;")
                && emit_plain_author.contains("readonly name: string;")
                && emit_plain_author.contains("readonly email: string;")
                && emit_plain_author.contains("readonly avatar: string | null;")
        );

        let project_branch =
            object_block_containing(merged_res, "readonly __typename: \"Project\";");
        let group_branch = object_block_containing(merged_res, "readonly __typename: \"Group\";");
        let other_branch = object_block_containing(merged_res, "readonly __typename: \"%other\";");

        assert!(
            project_branch.contains("readonly id: string;")
                && project_branch.contains("readonly name: string;")
                && project_branch.contains("readonly email: string;"),
            "Project branch must deep-merge common + Project + ProjectLike author fields:\n{project_branch}"
        );
        assert!(
            group_branch.contains("readonly id: string;")
                && group_branch.contains("readonly email: string;")
                && !group_branch.contains("readonly name: string;"),
            "Group branch must deep-merge common + ProjectLike author fields only:\n{group_branch}"
        );
        assert!(
            other_branch.contains("readonly id: string;")
                && !other_branch.contains("readonly email: string;"),
            "%other branch must keep only common author fields:\n{other_branch}"
        );

        let project_block = object_block_after(merged_res, "readonly project:");
        let plain_author = object_block_after(project_block, "readonly author:");
        let cond_author = object_block_after(project_block, "readonly condAuthor?:");
        assert!(
            plain_author.contains("readonly id: string;")
                && plain_author.contains("readonly name: string;")
                && plain_author.contains("readonly email: string;")
                && plain_author.contains("readonly avatar: string | null;"),
            "same-selection-set repeated composite fields must deep-merge:\n{plain_author}"
        );
        assert!(
            cond_author.contains("readonly id: string;")
                && cond_author.contains("readonly name?: string;")
                && cond_author.contains("readonly email?: string;")
                && cond_author.contains("readonly avatar?: string | null;"),
            "two conditional repeated composite selections must keep unconditional shared children required and conditional/disjoint children optional:\n{cond_author}"
        );

        let nested_cond = object_block_after(merged_res, "readonly nestedCond?:");
        let nested_author = object_block_after(nested_cond, "readonly author?:");
        assert!(
            nested_author.contains("readonly id: string;")
                && nested_author.contains("readonly name?: string;")
                && nested_author.contains("readonly email?: string;"),
            "shared unconditional grandchildren stay required while disjoint grandchildren stay optional:\n{nested_author}"
        );
        assert!(
            nested_cond.contains("readonly ProjectA: FragmentRef | undefined;"),
            "conditional spread under doubly-conditional merge must stay optional:\n{nested_cond}"
        );
    }

    #[test]
    fn concrete_subtype_fragment_spread_on_interface_routes_fragments_to_concrete_branch() {
        let sdl = "\
interface ProjectLike {
  name: String!
}
type GlobalProject implements ProjectLike {
  id: ID!
  name: String!
  projectRoot: String!
}
type LocalProject implements ProjectLike {
  id: ID!
  name: String!
}
interface KeyedNode {
  id: ID!
}
type Article implements KeyedNode {
  id: ID!
  title: String!
}
type Video implements KeyedNode {
  id: ID!
  duration: Int!
}
type Query {
  projects: [ProjectLike!]!
  nodes: [KeyedNode!]!
}
";
        let proj = test_project(sdl);

        let same_file = "\
fragment GlobalProjectCard on GlobalProject {
  id
  projectRoot
}
query LocalProjects {
  projects {
    __typename
    ...GlobalProjectCard
  }
}
";
        let local_res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/LocalProjects.gql".into(),
            content: same_file.into(),
        });
        assert!(local_res.diagnostics.is_empty());
        let local_result = type_block(&local_res.text, "export type LocalProjects$result =");
        let global_branch = object_block_containing(local_result, "\"GlobalProject\"");
        assert!(
            global_branch.contains("readonly \" $fragments\":"),
            "GlobalProject branch must carry $fragments:\n{global_branch}"
        );
        assert!(
            global_branch.contains("GlobalProjectCard: FragmentRef"),
            "GlobalProject branch must include GlobalProjectCard:\n{global_branch}"
        );
        let other_branch = object_block_containing(local_result, "\"%other\"");
        assert!(
            !other_branch.contains("GlobalProjectCard"),
            "%other branch must not carry GlobalProjectCard:\n{other_branch}"
        );
        assert_valid_mappings(&local_res.text, same_file, &local_res.mappings);

        let cross_file = "\
query CrossProjects {
  projects {
    __typename
    ...GlobalProjectCard
  }
  nodes {
    __typename
    ...ArticleCard
  }
}
";
        let cross_res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/CrossProjects.gql".into(),
            content: cross_file.into(),
        });
        assert!(cross_res.diagnostics.is_empty());
        let cross_result = type_block(&cross_res.text, "export type CrossProjects$result =");
        assert!(
            cross_result.contains("__FlammeMatchesConcrete<"),
            "cross-file abstract spreads must dispatch by concrete owner:\n{cross_result}"
        );
        assert!(
            cross_result.contains("__FlammeWithFragments<"),
            "cross-file concrete branch must attach $fragments for keyed concrete subtypes:\n{cross_result}"
        );
        assert!(
            cross_res.text.contains("type __FlammeMatchesConcrete<"),
            "header must emit __FlammeMatchesConcrete helper"
        );
        assert!(
            cross_res.text.contains("type __FlammeWithFragments<"),
            "header must emit __FlammeWithFragments helper"
        );
        assert_valid_mappings(&cross_res.text, cross_file, &cross_res.mappings);
    }

    #[test]
    fn deduplicates_extend_type_fields_in_flamme_schema() {
        let sdl = "\
type Query {
  _: String
  ping: String!
}
extend type Query {
  _: String
  pong: Int!
}
interface Node {
  id: ID!
}
extend interface Node {
  id: ID!
  label: String
}
type Post implements Node {
  id: ID!
  label: String
}
extend type Post {
  id: ID!
  title: String!
}
union Search = Post
extend union Search = Post
";
        let proj = test_project(sdl);
        let res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/schema.graphql".into(),
            content: sdl.into(),
        });
        assert!(res.diagnostics.is_empty());
        let schema_block = object_block_after(&res.text, "export interface __FlammeSchema");
        let query_block = object_block_after(schema_block, "readonly Query:");
        assert_eq!(query_block.matches("readonly _:").count(), 1, "{query_block}");
        assert_eq!(query_block.matches("readonly ping:").count(), 1, "{query_block}");
        assert_eq!(query_block.matches("readonly pong:").count(), 1, "{query_block}");
        let node_block = object_block_after(schema_block, "readonly Node:");
        assert_eq!(node_block.matches("readonly id:").count(), 1, "{node_block}");
        assert_eq!(node_block.matches("readonly label:").count(), 1, "{node_block}");
        let post_block = object_block_after(schema_block, "readonly Post:");
        assert_eq!(post_block.matches("readonly id:").count(), 1, "{post_block}");
        assert_eq!(post_block.matches("readonly title:").count(), 1, "{post_block}");
        assert!(
            schema_block.contains("readonly Search: __FlammeSchema[\"Post\"];"),
            "union members must be deduplicated:\n{schema_block}"
        );
    }

    #[test]
    fn unmasked_spread_uses_flamme_merge_instead_of_union_collapsing_intersection() {
        let sdl = "\
union SearchResult = Post | User
type Post { id: ID! title: String! }
type User { id: ID! name: String! }
type Query {
  search: [SearchResult!]!
}
";
        let proj = test_project(sdl);
        let query_src = "\
query SearchPage {
  ...UserSearch @mask_disable
  search {
    ... on Post {
      id
      title
    }
  }
}
";
        let res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/src/SearchPage.gql".into(),
            content: query_src.into(),
        });
        assert!(res.diagnostics.is_empty());
        let result_block = type_block(&res.text, "export type SearchPage$result =");
        assert!(
            result_block.contains("__FlammeMerge<"),
            "unmasked spread must merge with __FlammeMerge instead of `&`:\n{result_block}"
        );
        assert!(
            !result_block.contains("} & __FlammeFragmentInlined<"),
            "must not intersect unmasked fragment directly with `&`:\n{result_block}"
        );
        assert!(res.text.contains("type __FlammeMerge<A, B> ="));
        assert_valid_mappings(&res.text, query_src, &res.mappings);
    }

    fn object_block_containing<'a>(source: &'a str, needle: &str) -> &'a str {
        let pos = source
            .find(needle)
            .unwrap_or_else(|| panic!("missing `{needle}` in:\n{source}"));
        let open = source[..pos]
            .rfind('{')
            .unwrap_or_else(|| panic!("missing opening brace before `{needle}`"));
        slice_balanced_braces(source, open)
    }

    fn object_block_after<'a>(source: &'a str, marker: &str) -> &'a str {
        let pos = source
            .find(marker)
            .unwrap_or_else(|| panic!("missing `{marker}` in:\n{source}"));
        let rel_open = source[pos..]
            .find('{')
            .unwrap_or_else(|| panic!("missing opening brace after `{marker}`"));
        slice_balanced_braces(source, pos + rel_open)
    }

    fn slice_balanced_braces(source: &str, open: usize) -> &str {
        let mut depth = 0usize;
        for (offset, ch) in source[open..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        return &source[open..=open + offset];
                    }
                }
                _ => {}
            }
        }
        panic!("unbalanced braces starting at {open}")
    }

    fn assert_valid_mappings(virtual_text: &str, original_text: &str, mappings: &[SpanMapSegment]) {
        let v_u16: Vec<u16> = virtual_text.encode_utf16().collect();
        let o_u16: Vec<u16> = original_text.encode_utf16().collect();
        let mut prev_v_end = 0usize;
        for &(vs, vl, os, ol, kind, _feat) in mappings {
            assert!(
                vs >= prev_v_end,
                "virtual segments must be ordered and disjoint"
            );
            assert!(vs + vl <= v_u16.len(), "virtual segment out of bounds");
            assert!(os + ol <= o_u16.len(), "original segment out of bounds");
            if kind == SPAN_KIND_VERBATIM {
                assert_eq!(vl, ol);
                assert_eq!(&v_u16[vs..vs + vl], &o_u16[os..os + ol]);
            }
            prev_v_end = vs + vl;
        }
    }
}
