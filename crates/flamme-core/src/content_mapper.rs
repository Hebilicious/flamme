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
use crate::glob::matches_glob;
use crate::graphql::ast::{
    Definition, Directive, Field, FragmentDefinition, InlineFragment, Loc, OperationDefinition,
    OperationType, SchemaDocument, Selection, SelectionSet, TypeDefinition, TypeNode,
    TypeSystemDefinition, VariableDefinition,
};
use crate::graphql::{parse_document, parse_type, parse_type_system_document};
use crate::naming::{compare_names, is_identifier, json_string};
use crate::offsets::to_posix;
use crate::schema::{
    SchemaIndex, SchemaIndexOptions, SchemaTypeKind, build_schema_index, list_depth,
    type_ref_string,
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

        emit_document_module(self, client, &abs_file, &request.content, &operations, &fragments)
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

    fn schema_import_specifier(&self, client: &CompiledClient, from_abs_file: &str) -> Option<String> {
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
            writer.push_line(&format!("import type {def_ty} from {};", json_string(&spec)));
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
            let members = ty
                .union_types
                .iter()
                .map(|m| format!("__FlammeSchema[{}]", json_string(m)))
                .collect::<Vec<_>>()
                .join(" | ");
            writer.push("\treadonly ");
            writer.push(&ty.name);
            writer.push(": ");
            writer.push(if members.is_empty() { "never" } else { &members });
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
        for field in &ty.fields {
            writer.push("\t\treadonly ");
            if is_identifier(&field.name) {
                writer.push(&field.name);
            } else {
                writer.push(&json_string(&field.name));
            }
            writer.push(": ");
            writer.push(&schema_field_ts_type(&field.type_node, &client.schema, &client.config));
            writer.push_line(";");
        }
        writer.push_line("\t};");
    }
    writer.push_line("}");
    writer.finish(Vec::new())
}

/// Emits the TypeScript type of a schema output field for `__FlammeSchema`, indexing composite
/// types back into `__FlammeSchema` / `__FlammeUnions` so pure Vue plugins can project selections.
fn schema_field_ts_type(
    type_node: &TypeNode,
    schema: &SchemaIndex,
    config: &RustConfig,
) -> String {
    match type_node {
        TypeNode::NonNull(node) => schema_field_ts_type_non_null(&node.type_node, schema, config),
        other => format!("{} | null", schema_field_ts_type_non_null(other, schema, config)),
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
            format!("readonly ({})[]", schema_field_ts_type(&node.type_node, schema, config))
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

/// Collected cross-file metadata discovered while emitting definitions in one `.gql` file.
#[derive(Default)]
struct FileCollect {
    used_enums: BTreeSet<String>,
    used_inputs: BTreeSet<String>,
    used_scalars: BTreeSet<String>,
    uses_loading: bool,
    uses_incremental: bool,
    uses_fragment_ref: bool,
    list_defs: BTreeMap<String, String>,
    spread_checks: Vec<SpreadCheck>,
}

struct SpreadCheck {
    fragment_name: String,
    loc: Option<Loc>,
    compatible_owners: Vec<String>,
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
    let mut local_fragments: BTreeSet<String> = BTreeSet::new();
    for frag in fragments {
        local_fragments.insert(frag.name.value.clone());
    }

    for op in operations {
        collect_variables(&op.variable_definitions, &client.schema, &client.config, &mut collect);
        let root_type = operation_root_type(op.operation);
        if find_directive(&op.directives, "loading").is_some() {
            collect.uses_loading = true;
        }
        collect_selection(
            &op.selection_set,
            root_type,
            &client.schema,
            &client.config,
            &mut collect,
        );
    }
    for frag in fragments {
        collect_variables(&frag.variable_definitions, &client.schema, &client.config, &mut collect);
        collect.uses_fragment_ref = true;
        if find_directive(&frag.directives, "loading").is_some() {
            collect.uses_loading = true;
        }
        collect_selection(
            &frag.selection_set,
            &frag.type_condition.name.value,
            &client.schema,
            &client.config,
            &mut collect,
        );
    }
    expand_reachable_inputs(&client.schema, &client.config, &mut collect);

    let mut writer = MappedWriter::new(content);

    let mut runtime_imports = vec!["Artifact"];
    if collect.uses_fragment_ref {
        runtime_imports.push("FragmentRef");
    }
    if collect.uses_loading {
        runtime_imports.push("LoadingType");
    }
    if collect.uses_incremental {
        runtime_imports.push("Incremental");
        runtime_imports.push("QueryResult");
    }
    writer.push_line(&format!(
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
            writer.push_line(&format!("import type {def_ty} from {};", json_string(&spec)));
        }
        if !named.is_empty() {
            writer.push_line(&format!(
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
            writer.push_line(&format!(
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
                writer.push_line(&format!("type {e}$options = {union};"));
            }
        }
        for inp in &collect.used_inputs {
            if let Some(fields) = client.schema.input_types.get(inp) {
                writer.push_line(&format!("interface {inp} {{"));
                for (field_name, type_str) in fields.iter() {
                    let optional = !type_str.ends_with('!');
                    let ts_type =
                        ts_type_for_type_str(type_str, &client.schema, &client.config, true);
                    writer.push_line(&format!(
                        "\treadonly {}{}: {ts_type};",
                        quote_key(field_name),
                        if optional { "?" } else { "" }
                    ));
                }
                writer.push_line("}");
            }
        }
    }

    writer.push_line("");
    writer.push_line("declare global {");
    writer.push_line("\tinterface FlammeFragmentRegistry {}");
    writer.push_line("\tinterface FlammeListRegistry {}");
    writer.push_line("}");
    writer.push_line("type __FlammeFragmentUnmasked<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly unmasked: infer U } ? U : {}) : {};");
    writer.push_line("type __FlammeFragmentOwner<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly owner: infer O } ? O : never) : never;");
    writer.push_line("type __FlammeFragmentSpreads<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly spreads: infer S } ? S : {}) : {};");
    writer.push_line("");

    let client_key = json_string(&client.name);
    let mut exported_fragments: Vec<(String, String, Vec<String>)> = Vec::new();
    let mut default_candidate: Option<String> = None;

    for frag in fragments {
        let name = &frag.name.value;
        let owner = &frag.type_condition.name.value;
        let loading = find_directive(&frag.directives, "loading").is_some();

        let mut nested_spreads: Vec<String> = Vec::new();
        collect_direct_spread_names(&frag.selection_set, &mut nested_spreads);
        nested_spreads.sort_by(|a, b| compare_names(a, b));
        nested_spreads.dedup();
        nested_spreads.retain(|s| s != name && list_fragment_action(s).is_none());

        let mut direct_spreads: Vec<String> = vec![name.clone()];
        direct_spreads.extend(nested_spreads.iter().cloned());
        direct_spreads.sort_by(|a, b| compare_names(a, b));
        direct_spreads.dedup();

        writer.push("export type ");
        writer.push(name);
        writer.push_line("$key = {");
        writer.push_line("\treadonly \" $fragments\": {");
        for spread_name in &direct_spreads {
            writer.push("\t\treadonly ");
            writer.push(&quote_key(spread_name));
            writer.push_line(": FragmentRef | undefined;");
        }
        writer.push_line("\t};");
        writer.push_line("};");
        writer.push_line("");

        writer.push("export type ");
        writer.push(name);
        writer.push("$data = ");
        emit_selection_type(
            &mut writer,
            &frag.selection_set,
            owner,
            &client.schema,
            &client.config,
            EmitMode::FragmentData { loading },
            0,
            &client.name,
            &mut collect,
        );
        writer.push_line(";");

        writer.push("export type ");
        writer.push(name);
        writer.push("$unmasked = ");
        emit_selection_type(
            &mut writer,
            &frag.selection_set,
            owner,
            &client.schema,
            &client.config,
            EmitMode::Unmasked,
            0,
            &client.name,
            &mut collect,
        );
        writer.push_line(";");

        let input_type_name = if frag.variable_definitions.is_empty() {
            "never".to_string()
        } else {
            emit_variables_type(
                &mut writer,
                name,
                &frag.variable_definitions,
                &[],
                &client.schema,
                &client.config,
            );
            format!("{name}$input")
        };

        writer.push_line(&format!(
            "export type {name} = Artifact<'fragment', {name}$data, {input_type_name}, {name}$key>;"
        ));
        writer.push_line(&format!("export type {name}$artifact = {name};"));
        writer.push("export declare const ");
        writer.push_mapped_verbatim(name, frag.name.loc, GRAPHQL_SPAN_FEATURES);
        writer.push_line(&format!(": {name};"));
        writer.push_line("");

        exported_fragments.push((name.clone(), owner.clone(), nested_spreads));
    }

    for op in operations {
        let name = match &op.name {
            Some(n) => n.value.clone(),
            None => continue,
        };
        let root_type = operation_root_type(op.operation);
        let kind_str = op.operation.as_str();
        let has_loading = has_any_loading_directive(op);

        writer.push("export type ");
        writer.push(&name);
        writer.push("$result = ");
        emit_selection_type(
            &mut writer,
            &op.selection_set,
            root_type,
            &client.schema,
            &client.config,
            EmitMode::OperationResult { has_loading },
            0,
            &client.name,
            &mut collect,
        );
        if has_loading {
            writer.push(" | ");
            emit_selection_type(
                &mut writer,
                &op.selection_set,
                root_type,
                &client.schema,
                &client.config,
                EmitMode::LoadingFrame {
                    cascading: find_directive(&op.directives, "loading").is_some(),
                },
                0,
                &client.name,
                &mut collect,
            );
        }
        writer.push_line(";");

        let extra_vars = collect_paginate_variables(&op.selection_set, root_type, &client.schema);
        emit_variables_type(
            &mut writer,
            &name,
            &op.variable_definitions,
            &extra_vars,
            &client.schema,
            &client.config,
        );

        writer.push("export type ");
        writer.push(&name);
        writer.push("$unmasked = ");
        emit_selection_type(
            &mut writer,
            &op.selection_set,
            root_type,
            &client.schema,
            &client.config,
            EmitMode::Unmasked,
            0,
            &client.name,
            &mut collect,
        );
        writer.push_line(";");

        if op.operation == OperationType::Mutation {
            writer.push("export type ");
            writer.push(&name);
            writer.push("$optimistic = ");
            emit_selection_type(
                &mut writer,
                &op.selection_set,
                root_type,
                &client.schema,
                &client.config,
                EmitMode::Optimistic,
                0,
                &client.name,
                &mut collect,
            );
            writer.push_line(";");
        }

        let mut labels: BTreeSet<String> = BTreeSet::new();
        collect_incremental_labels(&op.selection_set, &mut labels);
        for label in labels {
            let helper = pascal_case(&label);
            writer.push_line(&format!(
                "export declare function is{helper}Ready(result: QueryResult<{name}$result>): boolean;"
            ));
            writer.push_line(&format!(
                "export declare function has{helper}<T>(value: Incremental<T>): value is T;"
            ));
        }

        writer.push_line(&format!(
            "export type {name} = Artifact<'{kind_str}', {name}$result, {name}$input, never>;"
        ));
        writer.push_line(&format!("export type {name}$artifact = {name};"));
        writer.push("export declare const ");
        if let Some(op_name) = &op.name {
            writer.push_mapped_verbatim(&name, op_name.loc, GRAPHQL_SPAN_FEATURES);
        } else {
            writer.push(&name);
        }
        writer.push_line(&format!(": {name};"));
        writer.push_line("");
    }

    if operations.len() == 1 {
        if let Some(op_name) = &operations[0].name {
            default_candidate = Some(op_name.value.clone());
        }
    } else if operations.is_empty() && fragments.len() == 1 {
        default_candidate = Some(fragments[0].name.value.clone());
    }
    if let Some(def_name) = default_candidate {
        writer.push_line(&format!("export default {def_name};"));
    }

    if !exported_fragments.is_empty() || !collect.list_defs.is_empty() {
        writer.push_line("");
        writer.push_line("declare global {");
        if !exported_fragments.is_empty() {
            writer.push_line("\tinterface FlammeFragmentRegistry {");
            for (frag_name, owner, nested_spreads) in &exported_fragments {
                let entry_key = json_string(&format!("{}:{frag_name}", client.name));
                let mut spreads_expr =
                    format!("{{ readonly {}: FragmentRef }}", quote_key(frag_name));
                for nested in nested_spreads {
                    spreads_expr.push_str(&format!(
                        " & __FlammeFragmentSpreads<{client_key}, {}>",
                        json_string(nested),
                    ));
                }
                writer.push_line(&format!(
                    "\t\treadonly {entry_key}: {{ readonly owner: {}; readonly key: {frag_name}$key; readonly spreads: {spreads_expr}; readonly unmasked: {frag_name}$unmasked; }};",
                    json_string(owner),
                ));
            }
            writer.push_line("\t}");
        }
        if !collect.list_defs.is_empty() {
            writer.push_line("\tinterface FlammeListRegistry {");
            for (list_name, elem_type) in &collect.list_defs {
                let entry_key = json_string(&format!("{}:{list_name}", client.name));
                writer.push_line(&format!(
                    "\t\treadonly {entry_key}: {};",
                    json_string(elem_type)
                ));
            }
            writer.push_line("\t}");
        }
        writer.push_line("}");
    }

    for (idx, check) in collect.spread_checks.iter().enumerate() {
        if list_fragment_action(&check.fragment_name).is_some()
            || local_fragments.contains(&check.fragment_name)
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
        writer.push(&format!(
            "type __FlammeSpreadCheck_{idx} = __FlammeFragmentOwner<{client_key}, \""
        ));
        writer.push_mapped_verbatim(&check.fragment_name, check.loc, GRAPHQL_SPAN_FEATURES);
        writer.push_line(&format!("\"> extends {owners} ? true : never;"));
    }

    writer.finish(Vec::new())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EmitMode {
    OperationResult { has_loading: bool },
    FragmentData { loading: bool },
    LoadingFrame { cascading: bool },
    Unmasked,
    Optimistic,
}

fn operation_root_type(op: OperationType) -> &'static str {
    match op {
        OperationType::Query => "Query",
        OperationType::Mutation => "Mutation",
        OperationType::Subscription => "Subscription",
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

fn collect_direct_spread_names(set: &SelectionSet, out: &mut Vec<String>) {
    for sel in &set.selections {
        match sel {
            Selection::FragmentSpread(s) => {
                if find_directive(&s.directives, "as").is_none()
                    && list_fragment_action(&s.name.value).is_none()
                {
                    out.push(s.name.value.clone());
                }
            }
            Selection::InlineFragment(i) => {
                if i.type_condition.is_none() {
                    collect_direct_spread_names(&i.selection_set, out);
                }
            }
            Selection::Field(_) => {}
        }
    }
}

fn collect_incremental_labels(set: &SelectionSet, out: &mut BTreeSet<String>) {
    for sel in &set.selections {
        match sel {
            Selection::Field(f) => {
                if let Some(label) = directive_string_argument(find_directive(&f.directives, "stream"), "label") {
                    out.insert(label);
                }
                if let Some(sub) = &f.selection_set {
                    collect_incremental_labels(sub, out);
                }
            }
            Selection::FragmentSpread(s) => {
                if let Some(label) = directive_string_argument(find_directive(&s.directives, "defer"), "label") {
                    out.insert(label);
                }
            }
            Selection::InlineFragment(i) => {
                if let Some(label) = directive_string_argument(find_directive(&i.directives, "defer"), "label") {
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
                if find_directive(&field.directives, "loading").is_some() {
                    collect.uses_loading = true;
                }
                if find_directive(&field.directives, "stream").is_some() {
                    collect.uses_incremental = true;
                }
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
            Selection::FragmentSpread(spread) => {
                if list_fragment_action(&spread.name.value).is_none() {
                    collect.uses_fragment_ref = true;
                }
                if find_directive(&spread.directives, "loading").is_some() {
                    collect.uses_loading = true;
                }
                if find_directive(&spread.directives, "defer").is_some() {
                    collect.uses_incremental = true;
                }
            }
            Selection::InlineFragment(inline) => {
                if find_directive(&inline.directives, "loading").is_some() {
                    collect.uses_loading = true;
                }
                if find_directive(&inline.directives, "defer").is_some() {
                    collect.uses_incremental = true;
                }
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

fn ts_type_for_leaf(named: &str, schema: &SchemaIndex, config: &RustConfig, enum_suffix: bool) -> String {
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
                if non_null { arr } else { format!("{arr} | null") }
            }
            TypeNode::Named(n) => {
                let leaf = ts_type_for_leaf(&n.name.value, schema, config, enum_suffix);
                if non_null { leaf } else { format!("{leaf} | null") }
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
        writer.push_line(&format!("export type {doc_name}$input = Record<string, never>;"));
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

#[allow(clippy::too_many_arguments)]
fn emit_selection_type(
    writer: &mut MappedWriter,
    set: &SelectionSet,
    parent_type: &str,
    schema: &SchemaIndex,
    config: &RustConfig,
    mode: EmitMode,
    depth: usize,
    client_name: &str,
    collect: &mut FileCollect,
) {
    let typed_branches: Vec<&InlineFragment> = set
        .selections
        .iter()
        .filter_map(|sel| match sel {
            Selection::InlineFragment(inline) if inline.type_condition.is_some() => Some(inline),
            _ => None,
        })
        .collect();

    if !typed_branches.is_empty() && !matches!(mode, EmitMode::Optimistic) {
        let mut branch_types: BTreeMap<String, Vec<&InlineFragment>> = BTreeMap::new();
        for branch in &typed_branches {
            let cond = branch
                .type_condition
                .as_ref()
                .map(|c| c.name.value.as_str())
                .unwrap_or(parent_type);
            let possible = schema.possible_types_of(cond);
            if possible.is_empty() {
                branch_types.entry(cond.to_string()).or_default().push(branch);
            } else {
                for concrete in possible {
                    branch_types.entry(concrete.clone()).or_default().push(branch);
                }
            }
        }
        writer.push("(");
        let mut first = true;
        for (concrete, branches) in &branch_types {
            if !first {
                writer.push(" | ");
            }
            first = false;
            emit_object_selection(
                writer,
                set,
                branches,
                concrete,
                Some(concrete),
                schema,
                config,
                mode,
                depth,
                client_name,
                collect,
            );
        }
        if !first {
            writer.push(" | ");
        }
        emit_object_selection(
            writer,
            set,
            &[],
            parent_type,
            Some("%other"),
            schema,
            config,
            mode,
            depth,
            client_name,
            collect,
        );
        writer.push(")");
        return;
    }

    emit_object_selection(
        writer,
        set,
        &[],
        parent_type,
        None,
        schema,
        config,
        mode,
        depth,
        client_name,
        collect,
    );
}

#[allow(clippy::too_many_arguments)]
fn emit_object_selection(
    writer: &mut MappedWriter,
    set: &SelectionSet,
    extra_branches: &[&InlineFragment],
    parent_type: &str,
    typename_literal: Option<&str>,
    schema: &SchemaIndex,
    config: &RustConfig,
    mode: EmitMode,
    depth: usize,
    client_name: &str,
    collect: &mut FileCollect,
) {
    let indent = "\t".repeat(depth + 1);
    let close_indent = "\t".repeat(depth);

    let mut fields: Vec<(&Field, bool)> = Vec::new();
    let mut spreads: Vec<(String, Option<Loc>, bool, Option<String>)> = Vec::new();
    let mut unmasked_spreads: Vec<String> = Vec::new();

    collect_object_members(
        set,
        false,
        &mut fields,
        &mut spreads,
        &mut unmasked_spreads,
    );
    for branch in extra_branches {
        collect_object_members(
            &branch.selection_set,
            is_conditional(&branch.directives),
            &mut fields,
            &mut spreads,
            &mut unmasked_spreads,
        );
    }

    let is_optimistic = matches!(mode, EmitMode::Optimistic);
    writer.push_line("{");

    if let Some(lit) = typename_literal {
        writer.push_line(&format!(
            "{indent}readonly __typename: {};",
            json_string(lit)
        ));
    }

    let mut emitted_keys: BTreeSet<String> = BTreeSet::new();
    for (field, inherited_cond) in fields {
        let response_key = field
            .alias
            .as_ref()
            .map(|a| a.value.as_str())
            .unwrap_or(field.name.value.as_str());
        if !emitted_keys.insert(response_key.to_string()) {
            continue;
        }
        let key_loc = field
            .alias
            .as_ref()
            .and_then(|a| a.loc)
            .or(field.name.loc);
        let cond = inherited_cond || is_conditional(&field.directives);
        let is_stream = find_directive(&field.directives, "stream").is_some();
        let is_required = find_directive(&field.directives, "required").is_some();
        let has_list_id = find_directive(&field.directives, "includeListID").is_some();
        let field_loading = find_directive(&field.directives, "loading");

        writer.push(&indent);
        writer.push("readonly ");
        if is_identifier(response_key) {
            writer.push_mapped_verbatim(response_key, key_loc, GRAPHQL_SPAN_FEATURES);
        } else {
            writer.push(&json_string(response_key));
        }
        if cond || is_optimistic {
            writer.push("?");
        }
        writer.push(": ");

        if field.name.value == "__typename" {
            if let Some(lit) = typename_literal {
                writer.push(&json_string(lit));
            } else {
                writer.push(&json_string(parent_type));
            }
            writer.push_line(";");
            continue;
        }

        let Some(ft) = schema.field_type(parent_type, &field.name.value) else {
            writer.push_line("unknown;");
            continue;
        };
        let named = unwrap_named_type(ft);
        let is_leaf = schema.is_leaf(named);
        let non_null_outer = matches!(ft, TypeNode::NonNull(_)) || is_required;

        let inner_mode = match mode {
            EmitMode::LoadingFrame { cascading } => {
                let next_cascading = cascading || field_loading.is_some();
                EmitMode::LoadingFrame {
                    cascading: next_cascading,
                }
            }
            other => other,
        };

        let child_has_required = field
            .selection_set
            .as_ref()
            .is_some_and(selection_has_direct_required);

        if is_stream {
            writer.push("Incremental<");
        }

        if is_leaf {
            let depth_lists = list_depth(ft);
            let base = ts_type_for_type_node(ft, schema, config, true);
            let adjusted = if is_required {
                base.strip_suffix(" | null").unwrap_or(&base).to_string()
            } else {
                base
            };
            match mode {
                EmitMode::LoadingFrame { cascading }
                    if cascading || field_loading.is_some() =>
                {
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
                EmitMode::FragmentData { loading } if loading || field_loading.is_some() => {
                    if depth_lists > 0 {
                        let leaf_ty = ts_type_for_leaf(named, schema, config, true);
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
        } else if let Some(sub) = &field.selection_set {
            let depth_lists = list_depth(ft);
            for _ in 0..depth_lists {
                writer.push("ReadonlyArray<");
            }
            let nullable_elem = !non_null_outer || child_has_required;
            emit_selection_type(
                writer,
                sub,
                named,
                schema,
                config,
                inner_mode,
                depth + 1,
                client_name,
                collect,
            );
            for _ in 0..depth_lists {
                writer.push(">");
            }
            if has_list_id {
                writer.push(" & { readonly __id: string }");
            }
            if nullable_elem && !is_optimistic {
                writer.push(" | null");
            }
        } else {
            writer.push("unknown");
        }

        if is_stream {
            writer.push(">");
        }
        writer.push_line(";");
    }

    if !matches!(mode, EmitMode::Unmasked | EmitMode::Optimistic) {
        let mut regular_spreads: Vec<(String, Option<Loc>, bool)> = Vec::new();
        let mut aliased_spreads: Vec<(String, String, Option<Loc>, bool)> = Vec::new();
        for (frag_name, loc, cond, alias) in spreads {
            if list_fragment_action(&frag_name).is_some() {
                continue;
            }
            let compatible = compatible_owner_types(parent_type, schema);
            if matches!(mode, EmitMode::OperationResult { .. } | EmitMode::FragmentData { .. }) {
                collect.spread_checks.push(SpreadCheck {
                    fragment_name: frag_name.clone(),
                    loc,
                    compatible_owners: compatible,
                });
            }
            if let Some(alias_name) = alias {
                aliased_spreads.push((alias_name, frag_name, loc, cond));
            } else {
                regular_spreads.push((frag_name, loc, cond));
            }
        }

        for (alias_name, frag_name, loc, cond) in aliased_spreads {
            writer.push_line(&format!(
                "{indent}readonly {}{}: {{ readonly \" $fragments\": {{ readonly {}: FragmentRef{} }} }};",
                quote_key(&alias_name),
                if cond { "?" } else { "" },
                quote_key(&frag_name),
                if cond { " | undefined" } else { "" }
            ));
            let _ = loc;
        }

        if !regular_spreads.is_empty() {
            writer.push_line(&format!("{indent}readonly \" $fragments\": {{"));
            let mut seen_spread: BTreeSet<String> = BTreeSet::new();
            let mut transitive_terms: Vec<(String, bool)> = Vec::new();
            for (frag_name, loc, cond) in regular_spreads {
                if !seen_spread.insert(frag_name.clone()) {
                    continue;
                }
                writer.push(&format!("{indent}\treadonly "));
                if is_identifier(&frag_name) {
                    writer.push_mapped_verbatim(&frag_name, loc, GRAPHQL_SPAN_FEATURES);
                } else {
                    writer.push(&json_string(&frag_name));
                }
                writer.push_line(if cond {
                    ": FragmentRef | undefined;"
                } else {
                    ": FragmentRef;"
                });
                if list_fragment_action(&frag_name).is_none() {
                    transitive_terms.push((frag_name, cond));
                }
            }
            writer.push(&format!("{indent}}}"));
            for (frag_name, cond) in transitive_terms {
                let term = format!(
                    "__FlammeFragmentSpreads<{}, {}>",
                    json_string(client_name),
                    json_string(&frag_name),
                );
                if cond {
                    writer.push(&format!(" & Partial<{term}>"));
                } else {
                    writer.push(&format!(" & {term}"));
                }
            }
            writer.push_line(";");
        }
    }

    if !matches!(mode, EmitMode::Unmasked | EmitMode::Optimistic) {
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
    }

    writer.push(&format!("{close_indent}}}"));

    if matches!(mode, EmitMode::Unmasked) {
        let client_key = json_string(client_name);
        let mut seen: BTreeSet<String> = BTreeSet::new();
        for frag_name in unmasked_spreads {
            if list_fragment_action(&frag_name).is_some() || !seen.insert(frag_name.clone()) {
                continue;
            }
            writer.push(&format!(
                " & __FlammeFragmentUnmasked<{client_key}, {}>",
                json_string(&frag_name)
            ));
        }
    }
}

fn collect_object_members<'a>(
    set: &'a SelectionSet,
    inherited_cond: bool,
    fields: &mut Vec<(&'a Field, bool)>,
    spreads: &mut Vec<(String, Option<Loc>, bool, Option<String>)>,
    unmasked_spreads: &mut Vec<String>,
) {
    for sel in &set.selections {
        match sel {
            Selection::Field(f) => fields.push((f, inherited_cond)),
            Selection::FragmentSpread(s) => {
                let cond = inherited_cond
                    || is_conditional(&s.directives)
                    || find_directive(&s.directives, "defer").is_some();
                let alias = directive_string_argument(find_directive(&s.directives, "as"), "name");
                unmasked_spreads.push(s.name.value.clone());
                spreads.push((s.name.value.clone(), s.name.loc, cond, alias));
            }
            Selection::InlineFragment(inline) if inline.type_condition.is_none() => {
                let cond = inherited_cond
                    || is_conditional(&inline.directives)
                    || find_directive(&inline.directives, "defer").is_some();
                collect_object_members(&inline.selection_set, cond, fields, spreads, unmasked_spreads);
            }
            Selection::InlineFragment(_) => {}
        }
    }
}

fn selection_has_direct_required(set: &SelectionSet) -> bool {
    set.selections.iter().any(|sel| match sel {
        Selection::Field(f) => find_directive(&f.directives, "required").is_some(),
        _ => false,
    })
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

/// Validates that `type_ref_string` stays referenced so unused imports never warn.
#[allow(dead_code)]
fn _keep_type_ref(node: &TypeNode) -> String {
    type_ref_string(node)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_project(sdl: &str) -> ContentMapperProject {
        let mut config = RustConfig::default();
        config.project_dir = "/proj".into();
        config.include = vec!["src/**/*.{gql,graphql}".into()];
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

    #[test]
    fn emits_schema_enums_and_inputs_with_valid_span_maps() {
        let sdl = "enum Status { OPEN CLOSED }\ninput Filter { status: Status, limit: Int! }\ntype Query { ok: Boolean! }\n";
        let proj = test_project(sdl);
        let res = proj.transform(&ContentMapperTransformRequest {
            file_name: "/proj/schema.graphql".into(),
            content: sdl.into(),
        });
        assert!(res.diagnostics.is_empty());
        assert!(res.text.contains("export type Status = \"OPEN\" | \"CLOSED\";"));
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
        assert!(res.text.contains("readonly sprites: __FlammeSchema[\"Sprites\"] | null;"));
        assert!(res.text.contains("readonly SearchResult: __FlammeSchema[\"Species\"] | __FlammeSchema[\"Move\"];"));
        assert!(res.text.contains("readonly Node: {\n\t\treadonly __typename: \"Species\" | \"Move\";"));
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

    fn assert_valid_mappings(virtual_text: &str, original_text: &str, mappings: &[SpanMapSegment]) {
        let v_u16: Vec<u16> = virtual_text.encode_utf16().collect();
        let o_u16: Vec<u16> = original_text.encode_utf16().collect();
        let mut prev_v_end = 0usize;
        for &(vs, vl, os, ol, kind, _feat) in mappings {
            assert!(vs >= prev_v_end, "virtual segments must be ordered and disjoint");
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
