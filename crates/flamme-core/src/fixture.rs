//! Deterministic GraphQL test fixture generator (`flamme fixture` and `flamme mcp`).
//!
//! Walks a compiled [`IrDocument`]'s normalized selection tree against the [`SchemaIndex`] and
//! [`RustConfig`] to emit minimal, deterministic JSON payloads that satisfy
//! `@flamme-graphql/runtime/testing` (`createMockClient` and `mockFragment`) validation unedited.
//!
//! Cyclic schemas terminate cleanly via an ancestor composite-type bound (`MAX_TYPE_REVISIT`) and
//! hard nesting depth cap (`HARD_MAX_DEPTH`), emitting `[]` for cyclic lists and `null` for cyclic
//! nullable objects. Abstract selections (unions and interfaces) always emit a concrete
//! `__typename` matching `--type` when supplied or a deterministic member of `possibleTypes`.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::config::RustConfig;
use crate::contract::{ArtifactKind, FieldSpec, IrDocument, SubscriptionSelection};
use crate::diagnostics::{
    Diagnostic, DiagnosticInput, Severity, SourceLocation, create_diagnostic, sort_diagnostics,
};
use crate::extract::{DocumentSurface, extract_project};
use crate::graphql::ast::TypeNode;
use crate::ir::build_ir;
use crate::naming::compare_names;
use crate::request::SchemaInput;
use crate::schema::{SchemaIndex, SchemaIndexOptions, SchemaTypeKind, build_schema_index};
use crate::session::load_source_files;
use crate::validate::{ValidateOptions, parse_type_ref, prepare_project, validate_project};

const DEFAULT_SEED: u64 = 1;
const MAX_TYPE_REVISIT: usize = 2;
const HARD_MAX_DEPTH: usize = 64;

fn default_seed() -> u64 {
    DEFAULT_SEED
}

/// Request payload for [`generate_fixture`].
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureRequest {
    /// Resolved client compiler config.
    pub config: RustConfig,
    /// Schema SDL and file path.
    pub schema: SchemaInput,
    /// Operation or fragment name to generate a fixture for.
    pub name: String,
    /// When `true`, resolve only fragment definitions matching `name`.
    #[serde(default)]
    pub fragment: bool,
    /// Optional concrete object type override for abstract union/interface selections.
    #[serde(default)]
    pub type_name: Option<String>,
    /// Deterministic PRNG seed (defaults to `1`).
    #[serde(default = "default_seed")]
    pub seed: u64,
    /// Optional client label for multi-client projects.
    #[serde(default)]
    pub client: Option<String>,
}

/// Explicit metadata for one custom scalar materialized in a generated fixture.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomScalarFixture {
    /// GraphQL custom scalar name.
    pub name: String,
    /// Configured TypeScript target type when declared in `config.scalars`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub ts_type: Option<String>,
    /// Representative deterministic JSON wire value emitted for this scalar.
    pub example: Value,
}

/// Detail returned when `--type` does not match any valid concrete type for the target document.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvalidTypeDetail {
    /// Requested type name that failed validation.
    pub requested: String,
    /// Abstract or root type name checked against `requested`.
    pub abstract_type: String,
    /// Valid concrete type names accepted for that type.
    pub possible_types: Vec<String>,
}

/// Deterministic fixture generated for one compiled operation or fragment.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFixture {
    /// Operation or fragment name.
    pub name: String,
    /// Document kind (`query`, `mutation`, `subscription`, or `fragment`).
    pub kind: ArtifactKind,
    /// Root GraphQL type name (`Query`, `Mutation`, `Subscription`, or fragment type condition).
    pub root_type: String,
    /// Seed used to derive deterministic values.
    pub seed: u64,
    /// Generated JSON payload ready for `createMockClient` (`{ data }`) or `mockFragment`.
    pub data: Value,
    /// Deterministic variables matching the document's declared inputs, when present.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub variables: Option<Value>,
    /// Sorted list of custom scalars materialized in `data` or `variables`.
    pub custom_scalars: Vec<CustomScalarFixture>,
    /// Concrete `__typename` selected for each abstract selection path (`"$root"` for root type).
    pub selected_types: BTreeMap<String, String>,
}

/// Response returned by [`generate_fixture`].
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureResponse {
    /// Generated fixture, absent on error, missing document, or invalid `--type`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub fixture: Option<DocumentFixture>,
    /// Sorted available document or fragment names for `NotFound` suggestions.
    pub available: Vec<String>,
    /// Compiler diagnostics produced while compiling the workspace.
    pub diagnostics: Vec<Diagnostic>,
    /// Present when `type_name` did not match a valid concrete type in the target document.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub invalid_type: Option<InvalidTypeDetail>,
    /// Client label echoed from the request when present.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub client: Option<String>,
}

/// Compiles one client workspace in memory and generates a deterministic fixture for `request.name`.
pub fn generate_fixture(request: &FixtureRequest) -> FixtureResponse {
    let options = SchemaIndexOptions::from_config(&request.config);
    let schema = match build_schema_index(&request.schema.sdl, &options, &request.schema.file) {
        Ok(schema) => schema,
        Err(error) => {
            return FixtureResponse {
                fixture: None,
                available: Vec::new(),
                diagnostics: vec![create_diagnostic(DiagnosticInput::error(
                    "FLM2002",
                    error.message,
                    SourceLocation::document(&request.schema.file),
                ))],
                invalid_type: None,
                client: request.client.clone(),
            };
        }
    };

    let mut diagnostics: Vec<Diagnostic> = Vec::new();
    diagnostics.extend(schema.diagnostics.iter().cloned());

    let files = load_source_files(&request.config, &mut diagnostics);
    let extraction = extract_project(&request.config, &files);
    diagnostics.extend(extraction.diagnostics.iter().cloned());

    let prepared = prepare_project(&request.config, &schema, &extraction.documents);
    diagnostics.extend(prepared.diagnostics.iter().cloned());

    let validated = validate_project(&ValidateOptions {
        config: &request.config,
        schema: &schema,
        documents: &extraction.documents,
        imports: &extraction.imports,
        imported_names: &extraction.imported_names,
        index: &prepared.index,
    });
    diagnostics.extend(validated);
    sort_diagnostics(&mut diagnostics);

    let authored_docs: Vec<_> = extraction
        .documents
        .iter()
        .filter(|doc| doc.surface != DocumentSurface::Composed)
        .collect();

    let mut available: Vec<String> = authored_docs
        .iter()
        .filter(|doc| !request.fragment || doc.kind == ArtifactKind::Fragment)
        .map(|doc| doc.name.clone())
        .collect();
    available.sort_by(|a, b| compare_names(a, b));
    available.dedup();

    if diagnostics.iter().any(|diag| diag.severity == Severity::Error) {
        return FixtureResponse {
            fixture: None,
            available,
            diagnostics,
            invalid_type: None,
            client: request.client.clone(),
        };
    }

    let target = authored_docs
        .iter()
        .copied()
        .find(|doc| doc.name == request.name && (!request.fragment || doc.kind == ArtifactKind::Fragment));

    let Some(target) = target else {
        return FixtureResponse {
            fixture: None,
            available,
            diagnostics,
            invalid_type: None,
            client: request.client.clone(),
        };
    };

    let ir = build_ir(
        target,
        &extraction.documents,
        &prepared.index,
        &schema,
        &request.config,
    );

    match generate_ir_fixture(
        &ir,
        &schema,
        &request.config,
        request.type_name.as_deref(),
        request.seed,
    ) {
        Ok(fixture) => FixtureResponse {
            fixture: Some(fixture),
            available,
            diagnostics,
            invalid_type: None,
            client: request.client.clone(),
        },
        Err(invalid_type) => FixtureResponse {
            fixture: None,
            available,
            diagnostics,
            invalid_type: Some(invalid_type),
            client: request.client.clone(),
        },
    }
}

/// Generates a deterministic [`DocumentFixture`] from an already compiled [`IrDocument`].
pub fn generate_ir_fixture(
    ir: &IrDocument,
    schema: &SchemaIndex,
    config: &RustConfig,
    type_override: Option<&str>,
    seed: u64,
) -> Result<DocumentFixture, InvalidTypeDetail> {
    let fragment_selections: HashMap<&str, &SubscriptionSelection> = ir
        .fragment_selections
        .iter()
        .map(|(name, sel)| (name.as_str(), sel))
        .collect();
    let fragment_types: HashMap<&str, &str> = ir
        .fragment_types
        .iter()
        .map(|(name, ty)| (name.as_str(), ty.as_str()))
        .collect();

    let mut generator = FixtureGenerator {
        schema,
        config,
        fragment_selections: &fragment_selections,
        fragment_types: &fragment_types,
        seed,
        type_override,
        type_override_matched: false,
        first_abstract_mismatch: None,
        custom_scalars: BTreeMap::new(),
        selected_types: BTreeMap::new(),
        path: Vec::new(),
        type_stack: Vec::new(),
    };

    let root_is_abstract = is_abstract(schema, &ir.root_type);
    if let Some(requested) = type_override
        && root_is_abstract
    {
        let possible = schema.possible_types_of(&ir.root_type);
        if !possible.iter().any(|candidate| candidate == requested) {
            return Err(InvalidTypeDetail {
                requested: requested.to_string(),
                abstract_type: ir.root_type.clone(),
                possible_types: possible.to_vec(),
            });
        }
    }

    let data = generator.build_object(&ir.root_type, &ir.selection, None, 0, true);

    if let Some(requested) = type_override
        && !generator.type_override_matched
        && requested != ir.root_type
    {
        if let Some(mismatch) = generator.first_abstract_mismatch {
            return Err(mismatch);
        }
        return Err(InvalidTypeDetail {
            requested: requested.to_string(),
            abstract_type: ir.root_type.clone(),
            possible_types: vec![ir.root_type.clone()],
        });
    }

    let variables = generator.build_variables(ir);
    let custom_scalars = generator.custom_scalars.into_values().collect();

    Ok(DocumentFixture {
        name: ir.name.clone(),
        kind: ir.kind,
        root_type: ir.root_type.clone(),
        seed,
        data,
        variables,
        custom_scalars,
        selected_types: generator.selected_types,
    })
}

struct FixtureGenerator<'a> {
    schema: &'a SchemaIndex,
    config: &'a RustConfig,
    fragment_selections: &'a HashMap<&'a str, &'a SubscriptionSelection>,
    fragment_types: &'a HashMap<&'a str, &'a str>,
    seed: u64,
    type_override: Option<&'a str>,
    type_override_matched: bool,
    first_abstract_mismatch: Option<InvalidTypeDetail>,
    custom_scalars: BTreeMap<String, CustomScalarFixture>,
    selected_types: BTreeMap<String, String>,
    path: Vec<String>,
    type_stack: Vec<String>,
}

impl<'a> FixtureGenerator<'a> {
    fn build_object(
        &mut self,
        declared_type: &str,
        selection: &SubscriptionSelection,
        field_abstract_fields: Option<&crate::js::JsObject<SubscriptionSelection>>,
        depth: usize,
        is_root: bool,
    ) -> Value {
        let abstract_type = is_abstract(self.schema, declared_type);
        let concrete_type = if abstract_type {
            self.choose_concrete_type(declared_type, is_root)
        } else {
            declared_type.to_string()
        };

        self.type_stack.push(concrete_type.clone());
        let mut object = Map::new();
        if abstract_type {
            object.insert("__typename".to_string(), Value::String(concrete_type.clone()));
        }

        let mut visited_frags = HashSet::new();
        self.populate_selection(&concrete_type, selection, &mut object, depth, &mut visited_frags);

        if let Some(branch) = selection
            .abstract_fields
            .get(&concrete_type)
            .or_else(|| selection.abstract_fields.get("%other"))
        {
            self.populate_selection(&concrete_type, branch, &mut object, depth, &mut visited_frags);
        }

        if let Some(branches) = field_abstract_fields
            && let Some(branch) = branches
                .get(&concrete_type)
                .or_else(|| branches.get("%other"))
        {
            self.populate_selection(&concrete_type, branch, &mut object, depth, &mut visited_frags);
        }

        self.type_stack.pop();
        Value::Object(object)
    }

    fn populate_selection(
        &mut self,
        concrete_type: &str,
        selection: &SubscriptionSelection,
        object: &mut Map<String, Value>,
        depth: usize,
        visited_frags: &mut HashSet<String>,
    ) {
        let mut field_keys: Vec<&str> = selection.fields.keys();
        field_keys.sort_by(|a, b| compare_names(a, b));

        for key in field_keys {
            if object.contains_key(key) {
                continue;
            }
            let Some(spec) = selection.fields.get(key) else {
                continue;
            };
            if key == "__typename" {
                object.insert("__typename".to_string(), Value::String(concrete_type.to_string()));
                continue;
            }
            self.path.push(key.to_string());
            let value = self.build_field_value(concrete_type, key, spec, depth);
            self.path.pop();
            object.insert(key.to_string(), value);
        }

        let mut frag_names: Vec<&str> = selection.fragments.keys();
        frag_names.sort_by(|a, b| compare_names(a, b));
        for frag_name in frag_names {
            self.merge_fragment_spread(concrete_type, frag_name, object, depth, visited_frags);
        }

        let mut alias_keys: Vec<&str> = selection.fragment_aliases.keys();
        alias_keys.sort_by(|a, b| compare_names(a, b));
        for alias in alias_keys {
            if let Some(alias_spec) = selection.fragment_aliases.get(alias) {
                self.merge_fragment_spread(
                    concrete_type,
                    &alias_spec.fragment,
                    object,
                    depth,
                    visited_frags,
                );
            }
        }
    }

    fn merge_fragment_spread(
        &mut self,
        concrete_type: &str,
        frag_name: &str,
        object: &mut Map<String, Value>,
        depth: usize,
        visited_frags: &mut HashSet<String>,
    ) {
        if !visited_frags.insert(frag_name.to_string()) {
            return;
        }
        if let Some(type_cond) = self.fragment_types.get(frag_name)
            && !self.type_matches(concrete_type, type_cond)
        {
            return;
        }
        let Some(frag_selection) = self.fragment_selections.get(frag_name).copied() else {
            return;
        };
        self.populate_selection(concrete_type, frag_selection, object, depth, visited_frags);
        if let Some(branch) = frag_selection
            .abstract_fields
            .get(concrete_type)
            .or_else(|| frag_selection.abstract_fields.get("%other"))
        {
            self.populate_selection(concrete_type, branch, object, depth, visited_frags);
        }
    }

    fn build_field_value(
        &mut self,
        parent_type: &str,
        field_key: &str,
        spec: &FieldSpec,
        depth: usize,
    ) -> Value {
        let shape = if spec.modifiers.trim().is_empty() {
            parse_type_ref(&spec.type_name)
        } else {
            parse_type_ref(spec.modifiers.trim())
        };
        let force_non_null = spec.required == Some(true);
        self.build_shaped_value(parent_type, field_key, spec, &shape, force_non_null, depth)
    }

    fn build_shaped_value(
        &mut self,
        parent_type: &str,
        field_key: &str,
        spec: &FieldSpec,
        shape: &TypeNode,
        non_null: bool,
        depth: usize,
    ) -> Value {
        match shape {
            TypeNode::NonNull(inner) => {
                self.build_shaped_value(parent_type, field_key, spec, &inner.type_node, true, depth)
            }
            TypeNode::List(inner) => {
                let target_type = inner.type_node.named_type().name.value.as_str();
                if self.should_terminate_cycle(target_type, depth) {
                    return Value::Array(Vec::new());
                }
                self.path.push("0".to_string());
                let element = self.build_shaped_value(
                    parent_type,
                    field_key,
                    spec,
                    &inner.type_node,
                    false,
                    depth,
                );
                self.path.pop();
                Value::Array(vec![element])
            }
            TypeNode::Named(named) => {
                let type_name = named.name.value.as_str();
                let is_composite = spec.selection.is_some()
                    || spec.abstract_fields.is_some()
                    || self.schema.is_composite(type_name);
                if !is_composite {
                    let hash = hash_path(self.seed, &self.path);
                    return self.build_leaf_value(parent_type, field_key, type_name, hash);
                }
                if depth >= HARD_MAX_DEPTH {
                    return Value::Null;
                }
                if !non_null && self.should_terminate_cycle(type_name, depth) {
                    return Value::Null;
                }
                let empty = SubscriptionSelection::default();
                let nested = spec.selection.as_ref().unwrap_or(&empty);
                self.build_object(
                    type_name,
                    nested,
                    spec.abstract_fields.as_ref(),
                    depth + 1,
                    false,
                )
            }
        }
    }

    fn should_terminate_cycle(&self, type_name: &str, depth: usize) -> bool {
        if depth >= HARD_MAX_DEPTH {
            return true;
        }
        if !self.schema.is_composite(type_name) {
            return false;
        }
        let target_names: Vec<&str> = if is_abstract(self.schema, type_name) {
            self.schema
                .possible_types_of(type_name)
                .iter()
                .map(String::as_str)
                .collect()
        } else {
            vec![type_name]
        };
        let visits = self
            .type_stack
            .iter()
            .filter(|active| target_names.contains(&active.as_str()))
            .count();
        visits >= MAX_TYPE_REVISIT
    }

    fn choose_concrete_type(&mut self, abstract_type: &str, is_root: bool) -> String {
        let possible = self.schema.possible_types_of(abstract_type);
        let chosen = if let Some(requested) = self.type_override {
            if possible.iter().any(|candidate| candidate == requested) {
                self.type_override_matched = true;
                requested.to_string()
            } else {
                if self.first_abstract_mismatch.is_none() {
                    self.first_abstract_mismatch = Some(InvalidTypeDetail {
                        requested: requested.to_string(),
                        abstract_type: abstract_type.to_string(),
                        possible_types: possible.to_vec(),
                    });
                }
                pick_seeded_member(possible, self.seed, &self.path)
                    .unwrap_or_else(|| abstract_type.to_string())
            }
        } else {
            pick_seeded_member(possible, self.seed, &self.path)
                .unwrap_or_else(|| abstract_type.to_string())
        };
        let key = if is_root || self.path.is_empty() {
            "$root".to_string()
        } else {
            self.path.join(".")
        };
        self.selected_types.insert(key, chosen.clone());
        chosen
    }

    fn type_matches(&self, concrete_type: &str, type_cond: &str) -> bool {
        if concrete_type == type_cond {
            return true;
        }
        self.schema
            .possible_types_of(type_cond)
            .iter()
            .any(|candidate| candidate == concrete_type)
    }

    fn build_leaf_value(
        &mut self,
        parent_type: &str,
        field_key: &str,
        type_name: &str,
        hash: u64,
    ) -> Value {
        match type_name {
            "ID" => {
                let prefix = if parent_type.is_empty() {
                    "id".to_string()
                } else {
                    parent_type.to_ascii_lowercase()
                };
                Value::String(format!("{prefix}_{}", 1 + (hash % 999)))
            }
            "Int" => Value::Number(serde_json::Number::from(1 + (hash % 1000))),
            "Float" => {
                let scaled = (100 + (hash % 9900)) as f64 / 100.0;
                serde_json::Number::from_f64(scaled)
                    .map(Value::Number)
                    .unwrap_or_else(|| Value::Number(serde_json::Number::from(1)))
            }
            "Boolean" => Value::Bool((hash & 1) == 0),
            "String" => {
                let value = match field_key {
                    "cursor" | "startCursor" | "endCursor" | "after" | "before" => {
                        format!("cursor_{}", 1 + (hash % 999))
                    }
                    _ => format!("{field_key}_{}", 1 + (hash % 999)),
                };
                Value::String(value)
            }
            _ => {
                if let Some(SchemaTypeKind::Enum) = self.schema.type_kind(type_name) {
                    let values = self.schema.enum_values(type_name);
                    if let Some(picked) = values.get((hash as usize) % values.len().max(1)) {
                        return Value::String(picked.clone());
                    }
                }
                self.build_custom_scalar(type_name, hash)
            }
        }
    }

    fn build_custom_scalar(&mut self, type_name: &str, hash: u64) -> Value {
        let ts_type = self
            .config
            .scalars
            .get(type_name)
            .and_then(|cfg| cfg.type_name.clone());
        let lower = type_name.to_ascii_lowercase();
        let value = match ts_type.as_deref() {
            Some("number") => Value::Number(serde_json::Number::from(1 + (hash % 1000))),
            Some("boolean") => Value::Bool((hash & 1) == 0),
            Some("bigint") => Value::String(format!("{}", 1 + (hash % 999_999))),
            Some("Date") => {
                let day = 1 + (hash % 28);
                let hour = (hash / 28) % 24;
                let minute = (hash / 672) % 60;
                Value::String(format!("2026-01-{day:02}T{hour:02}:{minute:02}:00.000Z"))
            }
            _ if lower.contains("datetime") || lower.contains("timestamp") => {
                let day = 1 + (hash % 28);
                let hour = (hash / 28) % 24;
                let minute = (hash / 672) % 60;
                Value::String(format!("2026-01-{day:02}T{hour:02}:{minute:02}:00.000Z"))
            }
            _ if lower == "date" || lower == "naivedate" => {
                let day = 1 + (hash % 28);
                Value::String(format!("2026-01-{day:02}"))
            }
            _ if lower == "time" || lower == "naivetime" => {
                let hour = hash % 24;
                let minute = (hash / 24) % 60;
                Value::String(format!("{hour:02}:{minute:02}:00Z"))
            }
            _ if lower == "url" || lower == "uri" => {
                Value::String(format!("https://example.invalid/{}", 1 + (hash % 999)))
            }
            _ if lower == "email" || lower == "emailaddress" => {
                Value::String(format!("user{}@example.invalid", 1 + (hash % 999)))
            }
            _ if lower == "uuid" || lower == "guid" => {
                let a = (hash >> 32) as u32;
                let b = (hash >> 16) as u16;
                let c = 0x4000 | ((hash as u16) & 0x0fff);
                let d = 0x8000 | (((hash.rotate_left(13)) as u16) & 0x3fff);
                let e = hash.wrapping_mul(0x9e37_79b9_7f4a_7c15) & 0xffff_ffff_ffff;
                Value::String(format!("{a:08x}-{b:04x}-{c:04x}-{d:04x}-{e:012x}"))
            }
            _ if lower == "json" || lower == "jsonobject" => {
                let mut map = Map::new();
                map.insert(
                    "key".to_string(),
                    Value::String(format!("value_{}", 1 + (hash % 99))),
                );
                Value::Object(map)
            }
            _ if lower == "bigint" || lower == "long" || lower == "int64" => {
                Value::String(format!("{}", 1 + (hash % 999_999)))
            }
            _ => Value::String(format!("{type_name}_{}", 1 + (hash % 999))),
        };

        self.custom_scalars
            .entry(type_name.to_string())
            .or_insert_with(|| CustomScalarFixture {
                name: type_name.to_string(),
                ts_type,
                example: value.clone(),
            });
        value
    }

    fn build_variables(&mut self, ir: &IrDocument) -> Option<Value> {
        if ir.input.fields.is_empty() {
            return None;
        }
        let mut keys: Vec<&str> = ir.input.fields.keys();
        keys.sort_by(|a, b| compare_names(a, b));
        let mut map = Map::new();
        for name in keys {
            let Some(type_str) = ir.input.fields.get(name) else {
                continue;
            };
            let value = if let Some(default_val) = ir.input.defaults.get(name) {
                default_val.clone()
            } else {
                let shape = parse_type_ref(type_str.trim());
                let mut path = vec!["$variables".to_string(), name.to_string()];
                let mut input_stack = Vec::new();
                self.build_input_value(name, &shape, false, &mut path, &mut input_stack, 0)
            };
            map.insert(name.to_string(), value);
        }
        Some(Value::Object(map))
    }

    fn build_input_value(
        &mut self,
        field_name: &str,
        shape: &TypeNode,
        non_null: bool,
        path: &mut Vec<String>,
        input_stack: &mut Vec<String>,
        depth: usize,
    ) -> Value {
        match shape {
            TypeNode::NonNull(inner) => {
                self.build_input_value(field_name, &inner.type_node, true, path, input_stack, depth)
            }
            TypeNode::List(inner) => {
                let named = inner.type_node.named_type().name.value.as_str();
                if depth >= HARD_MAX_DEPTH
                    || input_stack.iter().filter(|t| t.as_str() == named).count() >= MAX_TYPE_REVISIT
                {
                    return Value::Array(Vec::new());
                }
                path.push("0".to_string());
                let item = self.build_input_value(
                    field_name,
                    &inner.type_node,
                    false,
                    path,
                    input_stack,
                    depth,
                );
                path.pop();
                Value::Array(vec![item])
            }
            TypeNode::Named(named) => {
                let type_name = named.name.value.as_str();
                if let Some(fields) = self.schema.input_fields(type_name) {
                    if depth >= HARD_MAX_DEPTH {
                        return Value::Null;
                    }
                    let visits = input_stack.iter().filter(|t| t.as_str() == type_name).count();
                    if !non_null && visits >= MAX_TYPE_REVISIT {
                        return Value::Null;
                    }
                    input_stack.push(type_name.to_string());
                    let mut field_names: Vec<&str> = fields.keys();
                    field_names.sort_by(|a, b| compare_names(a, b));
                    let mut obj = Map::new();
                    for child_name in field_names {
                        if let Some(child_type) = fields.get(child_name) {
                            let child_shape = parse_type_ref(child_type.trim());
                            path.push(child_name.to_string());
                            let child_val = self.build_input_value(
                                child_name,
                                &child_shape,
                                false,
                                path,
                                input_stack,
                                depth + 1,
                            );
                            path.pop();
                            obj.insert(child_name.to_string(), child_val);
                        }
                    }
                    input_stack.pop();
                    return Value::Object(obj);
                }
                let hash = hash_path(self.seed, path);
                self.build_leaf_value("Input", field_name, type_name, hash)
            }
        }
    }
}

fn is_abstract(schema: &SchemaIndex, type_name: &str) -> bool {
    matches!(
        schema.type_kind(type_name),
        Some(SchemaTypeKind::Union | SchemaTypeKind::Interface)
    )
}

fn pick_seeded_member(possible: &[String], seed: u64, path: &[String]) -> Option<String> {
    if possible.is_empty() {
        return None;
    }
    let idx = if seed == DEFAULT_SEED {
        0
    } else {
        (hash_path(seed, path) as usize) % possible.len()
    };
    possible.get(idx).cloned()
}

/// Deterministic 64-bit FNV-1a hash mixed with splitmix64 finalizer over `(seed, path)`.
fn hash_path(seed: u64, path: &[String]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325 ^ seed.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    for segment in path {
        for byte in segment.as_bytes() {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash ^= hash >> 30;
    hash = hash.wrapping_mul(0xbf58_476d_1ce4_e5b9);
    hash ^= hash >> 27;
    hash = hash.wrapping_mul(0x94d0_49bb_1331_11eb);
    hash ^ (hash >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::ScalarConfig;
    use crate::extract::{SourceFile, extract_project};
    use crate::validate::prepare_project;

    const TEST_SCHEMA: &str = r#"
scalar DateTime
scalar URL
scalar BigInt
scalar HexColor
scalar TimestampCount
scalar JsonFlag

enum ElementType {
  GRASS
  FIRE
  WATER
}

interface Node {
  id: ID!
}

union SearchResult = Species | Trainer

type Query {
  species(id: ID!, filter: SpeciesFilter): Species
  search(term: String!): [SearchResult!]!
  user(id: ID!): User
  speciesConnection(first: Int, after: String): SpeciesConnection!
}

type Species implements Node {
  id: ID!
  name: String!
  power: Int!
  weight: Float!
  favorite: Boolean!
  element: ElementType!
  createdAt: DateTime!
  homepage: URL!
  totalSeen: BigInt!
  color: HexColor!
  timestampCount: TimestampCount!
  jsonFlag: JsonFlag!
  tags: [[String!]!]!
}

type Trainer implements Node {
  id: ID!
  name: String!
  badgeCount: Int!
}

type User {
  id: ID!
  name: String!
  bestFriend: User
  friends: [User!]!
}

type SpeciesConnection {
  edges: [SpeciesEdge!]!
  pageInfo: PageInfo!
}

type SpeciesEdge {
  cursor: String!
  node: Species!
}

type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}

input SpeciesFilter {
  element: ElementType
  nested: SpeciesFilter
}
"#;

    fn compile_ir(
        files: &[(&str, &str)],
        name: &str,
        fragment: bool,
        config: &RustConfig,
    ) -> (IrDocument, SchemaIndex) {
        let options = SchemaIndexOptions::from_config(config);
        let schema = build_schema_index(TEST_SCHEMA, &options, "schema.graphql").unwrap();
        let sources: Vec<SourceFile> = files
            .iter()
            .map(|(path, content)| SourceFile {
                relative: (*path).to_string(),
                absolute: (*path).to_string(),
                text: (*content).to_string(),
                size: content.len() as u64,
                mtime_ms: 0.0,
            })
            .collect();
        let extraction = extract_project(config, &sources);
        assert!(extraction.diagnostics.is_empty(), "{:?}", extraction.diagnostics);
        let prepared = prepare_project(config, &schema, &extraction.documents);
        let validated = validate_project(&ValidateOptions {
            config,
            schema: &schema,
            documents: &extraction.documents,
            imports: &extraction.imports,
            imported_names: &extraction.imported_names,
            index: &prepared.index,
        });
        assert!(
            validated.iter().all(|d| d.severity != Severity::Error),
            "{:?}",
            validated
        );
        let target = extraction
            .documents
            .iter()
            .find(|doc| doc.name == name && (!fragment || doc.kind == ArtifactKind::Fragment))
            .unwrap();
        let ir = build_ir(target, &extraction.documents, &prepared.index, &schema, config);
        (ir, schema)
    }

    fn base_config() -> RustConfig {
        let mut config = RustConfig::default();
        config.scalars.insert(
            "DateTime",
            ScalarConfig {
                type_name: Some("Date".to_string()),
                ..Default::default()
            },
        );
        config.scalars.insert(
            "BigInt",
            ScalarConfig {
                type_name: Some("bigint".to_string()),
                ..Default::default()
            },
        );
        config.scalars.insert(
            "TimestampCount",
            ScalarConfig {
                type_name: Some("number".to_string()),
                ..Default::default()
            },
        );
        config.scalars.insert(
            "JsonFlag",
            ScalarConfig {
                type_name: Some("boolean".to_string()),
                ..Default::default()
            },
        );
        config
    }

    #[test]
    fn generates_deterministic_operation_with_scalars_enums_nested_lists_and_variables() {
        let config = base_config();
        let (ir, schema) = compile_ir(
            &[(
                "src/SpeciesDetail.gql",
                "query SpeciesDetail($id: ID!, $filter: SpeciesFilter) { species(id: $id, filter: $filter) { id name power weight favorite element createdAt homepage totalSeen color timestampCount jsonFlag tags } }",
            )],
            "SpeciesDetail",
            false,
            &config,
        );

        let first = generate_ir_fixture(&ir, &schema, &config, None, 1).unwrap();
        let second = generate_ir_fixture(&ir, &schema, &config, None, 1).unwrap();
        assert_eq!(first, second);

        let third = generate_ir_fixture(&ir, &schema, &config, None, 42).unwrap();
        assert_ne!(first.data, third.data);

        let species = first.data["species"].as_object().unwrap();
        assert_eq!(species["__typename"], Value::String("Species".to_string()));
        assert!(species["id"].as_str().unwrap().starts_with("species_"));
        assert!(species["power"].as_i64().unwrap() >= 1);
        assert!(species["weight"].as_f64().unwrap() > 0.0);
        assert!(species["favorite"].is_boolean());
        assert!(["GRASS", "FIRE", "WATER"].contains(&species["element"].as_str().unwrap()));
        assert!(species["createdAt"].as_str().unwrap().ends_with("Z"));
        assert!(
            species["homepage"]
                .as_str()
                .unwrap()
                .starts_with("https://example.invalid/")
        );
        assert!(species["totalSeen"].as_str().unwrap().parse::<u64>().is_ok());
        assert!(species["color"].as_str().unwrap().starts_with("HexColor_"));
        assert!(species["timestampCount"].as_i64().unwrap() >= 1);
        assert!(species["jsonFlag"].is_boolean());
        assert!(species["tags"][0][0].is_string());

        let scalar_names: Vec<&str> = first
            .custom_scalars
            .iter()
            .map(|entry| entry.name.as_str())
            .collect();
        assert_eq!(
            scalar_names,
            vec!["BigInt", "DateTime", "HexColor", "JsonFlag", "TimestampCount", "URL"]
        );
        assert_eq!(
            first
                .custom_scalars
                .iter()
                .find(|entry| entry.name == "DateTime")
                .and_then(|entry| entry.ts_type.as_deref()),
            Some("Date")
        );

        let vars = first.variables.as_ref().unwrap().as_object().unwrap();
        assert!(vars["id"].is_string());
        assert!(vars["filter"].is_object());
    }

    #[test]
    fn terminates_cleanly_on_cyclic_object_and_list_selections() {
        let config = base_config();
        let (ir, schema) = compile_ir(
            &[(
                "src/CyclicUser.gql",
                "query CyclicUser($id: ID!) { user(id: $id) { id name bestFriend { id name bestFriend { id name bestFriend { id name } } friends { id name } } friends { id name friends { id name } } } }",
            )],
            "CyclicUser",
            false,
            &config,
        );

        let fixture = generate_ir_fixture(&ir, &schema, &config, None, 1).unwrap();
        let user = &fixture.data["user"];
        assert!(user["bestFriend"].is_object());
        assert!(user["bestFriend"]["bestFriend"].is_null());
        assert_eq!(user["bestFriend"]["friends"], Value::Array(Vec::new()));
        assert!(user["friends"][0].is_object());
        assert_eq!(user["friends"][0]["friends"], Value::Array(Vec::new()));
    }

    #[test]
    fn handles_unions_interfaces_type_override_and_invalid_type() {
        let config = base_config();
        let (ir, schema) = compile_ir(
            &[
                (
                    "src/SearchCard.gql",
                    "fragment SearchCard on SearchResult { __typename ... on Species { id name element } ... on Trainer { id name badgeCount } }",
                ),
                (
                    "src/Search.gql",
                    "query Search($term: String!) { search(term: $term) { ...SearchCard } }",
                ),
            ],
            "SearchCard",
            true,
            &config,
        );

        let default_fix = generate_ir_fixture(&ir, &schema, &config, None, 1).unwrap();
        assert_eq!(
            default_fix.data["__typename"],
            Value::String("Species".to_string())
        );
        assert!(default_fix.data.get("element").is_some());
        assert_eq!(
            default_fix.selected_types.get("$root").map(String::as_str),
            Some("Species")
        );

        let trainer_fix =
            generate_ir_fixture(&ir, &schema, &config, Some("Trainer"), 1).unwrap();
        assert_eq!(
            trainer_fix.data["__typename"],
            Value::String("Trainer".to_string())
        );
        assert!(trainer_fix.data["badgeCount"].as_i64().unwrap() >= 1);
        assert_eq!(
            trainer_fix.selected_types.get("$root").map(String::as_str),
            Some("Trainer")
        );

        let err = generate_ir_fixture(&ir, &schema, &config, Some("UnknownType"), 1).unwrap_err();
        assert_eq!(err.requested, "UnknownType");
        assert_eq!(err.abstract_type, "SearchResult");
        assert_eq!(err.possible_types, vec!["Species", "Trainer"]);
    }

    #[test]
    fn populates_paginate_connections_and_transitive_fragments() {
        let config = base_config();
        let (ir, schema) = compile_ir(
            &[
                (
                    "src/SpeciesBadge.gql",
                    "fragment SpeciesBadge on Species { element color }",
                ),
                (
                    "src/SpeciesRow.gql",
                    "fragment SpeciesRow on Species { id name ...SpeciesBadge }",
                ),
                (
                    "src/ListSpecies.gql",
                    "query ListSpecies($first: Int = 10) { speciesConnection(first: $first) @paginate { edges { cursor node { ...SpeciesRow } } pageInfo { hasNextPage hasPreviousPage startCursor endCursor } } }",
                ),
            ],
            "ListSpecies",
            false,
            &config,
        );

        let fixture = generate_ir_fixture(&ir, &schema, &config, None, 1).unwrap();
        let conn = &fixture.data["speciesConnection"];
        let edge = &conn["edges"][0];
        assert!(edge["cursor"].as_str().unwrap().starts_with("cursor_"));
        assert!(edge["node"]["id"].is_string());
        assert!(edge["node"]["name"].is_string());
        assert!(edge["node"]["element"].is_string());
        assert!(edge["node"]["color"].is_string());
        assert!(conn["pageInfo"]["hasNextPage"].is_boolean());
        assert_eq!(fixture.variables.as_ref().unwrap()["first"], Value::from(10));
    }

    #[test]
    fn handles_interfaces_aliases_and_operation_level_type_override() {
        let config = base_config();
        let (ir, schema) = compile_ir(
            &[
                (
                    "src/SpeciesBadge.gql",
                    "fragment SpeciesBadge on Species { element }",
                ),
                (
                    "src/SearchWithAlias.gql",
                    "query SearchWithAlias($term: String!) { results: search(term: $term) { __typename ... on Species { id displayName: name ...SpeciesBadge @as(name: \"badge\") } ... on Trainer { id badgeCount } } }",
                ),
            ],
            "SearchWithAlias",
            false,
            &config,
        );

        let trainer = generate_ir_fixture(&ir, &schema, &config, Some("Trainer"), 1).unwrap();
        assert_eq!(
            trainer.data["results"][0]["__typename"],
            Value::String("Trainer".to_string())
        );
        assert!(trainer.data["results"][0]["badgeCount"].as_i64().unwrap() >= 1);
        assert_eq!(
            trainer.selected_types.get("results.0").map(String::as_str),
            Some("Trainer")
        );

        let species = generate_ir_fixture(&ir, &schema, &config, Some("Species"), 1).unwrap();
        assert_eq!(
            species.data["results"][0]["__typename"],
            Value::String("Species".to_string())
        );
        assert!(species.data["results"][0]["displayName"].is_string());
        assert!(species.data["results"][0]["element"].is_string());

        let invalid = generate_ir_fixture(&ir, &schema, &config, Some("Bogus"), 1).unwrap_err();
        assert_eq!(invalid.requested, "Bogus");
        assert_eq!(invalid.abstract_type, "SearchResult");
        assert_eq!(invalid.possible_types, vec!["Species", "Trainer"]);
    }
}
