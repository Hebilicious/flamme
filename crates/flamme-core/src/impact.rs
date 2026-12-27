//! Schema-to-schema impact analysis (`flamme impact` and `flamme mcp`).
//!
//! Compares the workspace's current schema against a proposed next schema while retaining
//! the valid baseline usage index and operation reachability even when the proposed schema
//! invalidates current source documents. Optionally validates deployed `persisted.json`
//! manifest operations using plain GraphQL validation, marking manifest-only operations as
//! `deployedOnly: true`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::config::RustConfig;
use crate::contract::ArtifactKind;
use crate::diagnostics::{Diagnostic, DiagnosticInput, SourceLocation, create_diagnostic};
use crate::extract::{DocumentSurface, RawDocument, extract_project};
use crate::graphql::ast::{Definition, Document, TypeDefinition, TypeNode, TypeSystemDefinition};
use crate::graphql::{parse_document, print_value};
use crate::naming::compare_names;
use crate::request::SchemaInput;
use crate::schema::{
    SchemaField, SchemaIndex, SchemaIndexOptions, SchemaInputValue, SchemaType, SchemaTypeKind,
    build_schema_index, type_ref_string,
};
use crate::session::load_source_files;
use crate::usage::{
    DocumentUsageExtractor, UsageIndex, UsageSite, collect_enum_deprecations,
    compute_fragment_operations,
};
use crate::validate::{
    DocumentIndex, PlainDiagnostic, PlainValidator, deprecation_reason, prepare_project,
};

/// Impact severity classification for one schema change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImpactSeverity {
    Safe,
    Deprecated,
    Risk,
    Breaking,
}

/// Threshold controlling when `schema.impact` returns a negative verdict (`ok: false`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FailOnLevel {
    #[default]
    Breaking,
    Risk,
    Deprecated,
    None,
}

impl FailOnLevel {
    fn fails(self, severity: ImpactSeverity) -> bool {
        match self {
            FailOnLevel::None => false,
            FailOnLevel::Breaking => severity == ImpactSeverity::Breaking,
            FailOnLevel::Risk => matches!(severity, ImpactSeverity::Breaking | ImpactSeverity::Risk),
            FailOnLevel::Deprecated => matches!(
                severity,
                ImpactSeverity::Breaking | ImpactSeverity::Risk | ImpactSeverity::Deprecated
            ),
        }
    }
}

/// One raw `persisted.json` manifest supplied to `analyze_impact`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactManifestInput {
    /// Display path of the manifest file.
    pub path: String,
    /// Raw UTF-8 contents of the manifest file.
    pub contents: String,
}

/// Request payload for `analyze_impact` (NAPI/WASI entry point).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactRequest {
    /// Resolved client config.
    pub config: RustConfig,
    /// Current workspace schema SDL.
    pub current_schema: SchemaInput,
    /// Proposed next schema SDL.
    pub next_schema: SchemaInput,
    /// Optional deployed `persisted.json` manifests to validate with plain GraphQL validation.
    #[serde(default)]
    pub manifests: Vec<ImpactManifestInput>,
    /// Failure threshold (`breaking` by default).
    #[serde(default)]
    pub fail_on: FailOnLevel,
    /// Optional client label when scoped to one client of a multi-client project.
    #[serde(default)]
    pub client: Option<String>,
}

/// One authored source site affected by a schema change.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AffectedSourceSite {
    /// Owning document name.
    pub document: String,
    /// Document kind (`query`, `mutation`, `subscription`, or `fragment`).
    pub kind: ArtifactKind,
    /// Project-relative POSIX file path.
    pub file: String,
    /// 1-based line number.
    pub line: u32,
    /// 1-based column number.
    pub column: u32,
    /// Transitive operations reaching this site.
    pub operations: Vec<String>,
    /// New validation errors under the proposed schema, when breaking.
    pub errors: Vec<String>,
}

/// One deployed manifest operation affected by a schema change.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AffectedDeployedOperation {
    /// Manifest path this operation came from.
    pub manifest: String,
    /// Persisted operation name.
    pub operation: String,
    /// Persisted operation id, when present in the manifest.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub id: Option<String>,
    /// `true` when this deployed operation no longer exists in current workspace source.
    pub deployed_only: bool,
    /// New plain-GraphQL validation errors under the proposed schema, when breaking.
    pub errors: Vec<String>,
}

/// One classified schema change and its affected source/deployed surface.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactChange {
    /// Classified severity (`breaking`, `risk`, `deprecated`, or `safe`).
    pub severity: ImpactSeverity,
    /// Named change or compatibility risk kind (e.g. `field-removed`, `output-nullability-widened`, `enum-value-added`).
    pub kind: String,
    /// Schema coordinate affected (e.g. `Species.name`, `Query.species(id:)`, `Region.HOENN`).
    pub coordinate: String,
    /// Plain-language description of the schema change.
    pub message: String,
    pub affected_source: Vec<AffectedSourceSite>,
    pub affected_deployed: Vec<AffectedDeployedOperation>,
}

/// Aggregate counts across an impact analysis run.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactSummary {
    pub breaking: usize,
    pub risk: usize,
    pub deprecated: usize,
    pub safe: usize,
    pub source_documents: usize,
    pub deployed_operations: usize,
    pub deployed_only_operations: usize,
}

/// Response payload returned by `analyze_impact`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactResponse {
    /// `true` when no change meets or exceeds `fail_on`.
    pub ok: bool,
    pub fail_on: FailOnLevel,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub client: Option<String>,
    pub summary: ImpactSummary,
    pub changes: Vec<ImpactChange>,
    pub diagnostics: Vec<Diagnostic>,
    /// Present when any supplied manifest file was malformed JSON or invalid GraphQL.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub manifest_error: Option<String>,
}

/// Parsed persisted operation from a `--manifest` file.
struct DeployedOp {
    manifest: String,
    name: String,
    id: Option<String>,
    deployed_only: bool,
    coordinates: HashSet<(String, String)>,
    used_types: HashSet<String>,
    new_errors: Vec<String>,
    new_deprecations: Vec<String>,
}

/// Inputs bundled for in-memory impact analysis.
struct ImpactContext<'a> {
    current_schema: &'a SchemaIndex,
    next_schema: &'a SchemaIndex,
    current_validator: &'a PlainValidator<'a>,
    next_validator: &'a PlainValidator<'a>,
    documents: &'a [RawDocument],
    index: &'a DocumentIndex,
    fail_on: FailOnLevel,
    client: Option<String>,
}

/// Precomputed source validation diff for one authored document.
struct SourceValidationDiff {
    document: String,
    kind: ArtifactKind,
    file: String,
    new_errors: Vec<PlainDiagnostic>,
    new_deprecations: Vec<PlainDiagnostic>,
}

/// Analyzes the impact of migrating from `current_schema` to `next_schema`.
pub fn analyze_impact(request: &ImpactRequest) -> ImpactResponse {
    let options = SchemaIndexOptions::from_config(&request.config);
    let current_schema = match build_schema_index(
        &request.current_schema.sdl,
        &options,
        &request.current_schema.file,
    ) {
        Ok(schema) => schema,
        Err(error) => return schema_error_response(request, &request.current_schema.file, error.message),
    };
    let next_schema = match build_schema_index(
        &request.next_schema.sdl,
        &options,
        &request.next_schema.file,
    ) {
        Ok(schema) => schema,
        Err(error) => return schema_error_response(request, &request.next_schema.file, error.message),
    };

    let current_validator = match PlainValidator::new(&current_schema) {
        Ok(v) => v,
        Err(message) => return schema_error_response(request, &request.current_schema.file, message),
    };
    let next_validator = match PlainValidator::new(&next_schema) {
        Ok(v) => v,
        Err(message) => return schema_error_response(request, &request.next_schema.file, message),
    };

    let mut diagnostics = Vec::new();
    diagnostics.extend(current_schema.diagnostics.iter().cloned());

    let files = load_source_files(&request.config, &mut diagnostics);
    let extraction = extract_project(&request.config, &files);
    diagnostics.extend(extraction.diagnostics.iter().cloned());

    let prepared = prepare_project(&request.config, &current_schema, &extraction.documents);
    diagnostics.extend(prepared.diagnostics.iter().cloned());

    let parsed_manifests = match parse_manifests(&request.manifests) {
        Ok(ops) => ops,
        Err(message) => {
            return ImpactResponse {
                ok: false,
                fail_on: request.fail_on,
                client: request.client.clone(),
                summary: ImpactSummary::default(),
                changes: Vec::new(),
                diagnostics,
                manifest_error: Some(message),
            };
        }
    };

    let mut response = analyze_impact_in_memory(
        &ImpactContext {
            current_schema: &current_schema,
            next_schema: &next_schema,
            current_validator: &current_validator,
            next_validator: &next_validator,
            documents: &extraction.documents,
            index: &prepared.index,
            fail_on: request.fail_on,
            client: request.client.clone(),
        },
        parsed_manifests,
    );
    response.diagnostics = diagnostics;
    response
}

fn analyze_impact_in_memory(
    ctx: &ImpactContext<'_>,
    raw_manifests: Vec<RawManifestOp>,
) -> ImpactResponse {
    let authored_docs: Vec<&RawDocument> = ctx
        .documents
        .iter()
        .filter(|doc| doc.surface != DocumentSurface::Composed)
        .collect();

    let source_op_names: HashSet<&str> = authored_docs
        .iter()
        .filter(|doc| doc.kind != ArtifactKind::Fragment)
        .map(|doc| doc.name.as_str())
        .collect();

    let baseline_usage = UsageIndex::build(ctx.current_schema, ctx.documents, ctx.index, false);
    let fragment_ops = compute_fragment_operations(&authored_docs, ctx.index);

    let mut source_diffs: HashMap<String, SourceValidationDiff> = HashMap::new();
    for doc in &authored_docs {
        let (base_errs, base_deps) =
            ctx.current_validator
                .validate_raw_document(doc, ctx.documents, ctx.index);
        let (next_errs, next_deps) =
            ctx.next_validator
                .validate_raw_document(doc, ctx.documents, ctx.index);
        let base_err_set: HashSet<&str> = base_errs.iter().map(|e| e.message.as_str()).collect();
        let added_errs: Vec<PlainDiagnostic> = next_errs
            .into_iter()
            .filter(|err| !base_err_set.contains(err.message.as_str()))
            .collect();
        let base_dep_set: HashSet<&str> = base_deps.iter().map(|e| e.message.as_str()).collect();
        let added_deps: Vec<PlainDiagnostic> = next_deps
            .into_iter()
            .filter(|dep| !base_dep_set.contains(dep.message.as_str()))
            .collect();
        if !added_errs.is_empty() || !added_deps.is_empty() {
            source_diffs.insert(
                doc.name.clone(),
                SourceValidationDiff {
                    document: doc.name.clone(),
                    kind: doc.kind,
                    file: doc.relative_path.clone(),
                    new_errors: added_errs,
                    new_deprecations: added_deps,
                },
            );
        }
    }

    let mut deployed_ops: Vec<DeployedOp> = Vec::with_capacity(raw_manifests.len());
    let manifest_extractor = (!raw_manifests.is_empty())
        .then(|| DocumentUsageExtractor::new(ctx.current_schema, &baseline_usage));
    for item in raw_manifests {
        let (base_errs, base_deps) = ctx.current_validator.validate_document(&item.document);
        let (next_errs, next_deps) = ctx.next_validator.validate_document(&item.document);
        let base_err_set: HashSet<&str> = base_errs.iter().map(String::as_str).collect();
        let added_errs: Vec<String> = next_errs
            .into_iter()
            .filter(|err| !base_err_set.contains(err.as_str()))
            .collect();
        let base_dep_set: HashSet<&str> = base_deps.iter().map(String::as_str).collect();
        let added_deps: Vec<String> = next_deps
            .into_iter()
            .filter(|dep| !base_dep_set.contains(dep.as_str()))
            .collect();
        let (coordinates, used_types) = manifest_extractor
            .as_ref()
            .expect("extractor initialized when manifests are non-empty")
            .extract(&item.document);
        let deployed_only = !source_op_names.contains(item.name.as_str());
        deployed_ops.push(DeployedOp {
            manifest: item.manifest,
            name: item.name,
            id: item.id,
            deployed_only,
            coordinates,
            used_types,
            new_errors: added_errs,
            new_deprecations: added_deps,
        });
    }

    let mut raw_changes = diff_schemas(ctx.current_schema, ctx.next_schema);

    let mut claimed_source_errors: HashSet<(String, String)> = HashSet::new();
    let mut claimed_deployed_errors: HashSet<(String, String, String)> = HashSet::new();

    let mut changes: Vec<ImpactChange> = Vec::with_capacity(raw_changes.len());
    for raw in raw_changes.drain(..) {
        let mut affected_source = find_affected_source(
            &raw,
            &baseline_usage,
            &source_diffs,
            &fragment_ops,
            &mut claimed_source_errors,
        );
        let mut affected_deployed =
            find_affected_deployed(&raw, &deployed_ops, &mut claimed_deployed_errors);

        if raw.requires_validation_error {
            affected_source.retain(|s| !s.errors.is_empty());
            affected_deployed.retain(|d| !d.errors.is_empty());
        }

        let has_new_errors = affected_source.iter().any(|s| !s.errors.is_empty())
            || affected_deployed.iter().any(|d| !d.errors.is_empty());
        let has_affected = !affected_source.is_empty() || !affected_deployed.is_empty();

        let severity = if has_new_errors {
            ImpactSeverity::Breaking
        } else if !has_affected {
            ImpactSeverity::Safe
        } else {
            raw.base_severity
        };

        affected_source.sort_by(|a, b| {
            compare_names(&a.file, &b.file)
                .then_with(|| a.line.cmp(&b.line))
                .then_with(|| a.column.cmp(&b.column))
                .then_with(|| compare_names(&a.document, &b.document))
        });
        affected_deployed.sort_by(|a, b| {
            compare_names(&a.manifest, &b.manifest)
                .then_with(|| compare_names(&a.operation, &b.operation))
        });

        changes.push(ImpactChange {
            severity,
            kind: raw.kind,
            coordinate: raw.coordinate,
            message: raw.message,
            affected_source,
            affected_deployed,
        });
    }

    for (doc_name, diff) in &source_diffs {
        let unclaimed: Vec<&PlainDiagnostic> = diff
            .new_errors
            .iter()
            .filter(|err| !claimed_source_errors.contains(&(doc_name.clone(), err.message.clone())))
            .collect();
        if unclaimed.is_empty() {
            continue;
        }
        let first = unclaimed[0];
        let ops = if diff.kind == ArtifactKind::Fragment {
            fragment_ops.get(doc_name).cloned().unwrap_or_default()
        } else {
            vec![diff.document.clone()]
        };
        changes.push(ImpactChange {
            severity: ImpactSeverity::Breaking,
            kind: "operation-invalidated".to_string(),
            coordinate: diff.document.clone(),
            message: format!(
                "Document \"{}\" is no longer valid against the proposed schema.",
                diff.document
            ),
            affected_source: vec![AffectedSourceSite {
                document: diff.document.clone(),
                kind: diff.kind,
                file: if first.file.is_empty() {
                    diff.file.clone()
                } else {
                    first.file.clone()
                },
                line: first.line,
                column: first.column,
                operations: ops,
                errors: unclaimed.into_iter().map(|e| e.message.clone()).collect(),
            }],
            affected_deployed: Vec::new(),
        });
    }

    for dep in &deployed_ops {
        let unclaimed: Vec<String> = dep
            .new_errors
            .iter()
            .filter(|err| {
                !claimed_deployed_errors.contains(&(
                    dep.manifest.clone(),
                    dep.name.clone(),
                    (*err).clone(),
                ))
            })
            .cloned()
            .collect();
        if unclaimed.is_empty() {
            continue;
        }
        changes.push(ImpactChange {
            severity: ImpactSeverity::Breaking,
            kind: "operation-invalidated".to_string(),
            coordinate: dep.name.clone(),
            message: format!(
                "Deployed operation \"{}\" ({}) is no longer valid against the proposed schema.",
                dep.name, dep.manifest
            ),
            affected_source: Vec::new(),
            affected_deployed: vec![AffectedDeployedOperation {
                manifest: dep.manifest.clone(),
                operation: dep.name.clone(),
                id: dep.id.clone(),
                deployed_only: dep.deployed_only,
                errors: unclaimed,
            }],
        });
    }

    changes.sort_by(|a, b| {
        b.severity
            .cmp(&a.severity)
            .then_with(|| compare_names(&a.coordinate, &b.coordinate))
            .then_with(|| compare_names(&a.kind, &b.kind))
    });

    let mut summary = ImpactSummary {
        source_documents: authored_docs.len(),
        deployed_operations: deployed_ops.len(),
        deployed_only_operations: deployed_ops.iter().filter(|d| d.deployed_only).count(),
        ..ImpactSummary::default()
    };
    let mut failed = false;
    for change in &changes {
        match change.severity {
            ImpactSeverity::Breaking => summary.breaking += 1,
            ImpactSeverity::Risk => summary.risk += 1,
            ImpactSeverity::Deprecated => summary.deprecated += 1,
            ImpactSeverity::Safe => summary.safe += 1,
        }
        if ctx.fail_on.fails(change.severity) {
            failed = true;
        }
    }

    ImpactResponse {
        ok: !failed,
        fail_on: ctx.fail_on,
        client: ctx.client.clone(),
        summary,
        changes,
        diagnostics: Vec::new(),
        manifest_error: None,
    }
}

fn schema_error_response(request: &ImpactRequest, file: &str, message: String) -> ImpactResponse {
    ImpactResponse {
        ok: false,
        fail_on: request.fail_on,
        client: request.client.clone(),
        summary: ImpactSummary::default(),
        changes: Vec::new(),
        diagnostics: vec![create_diagnostic(DiagnosticInput::error(
            "FLM2002",
            message,
            SourceLocation::document(file),
        ))],
        manifest_error: None,
    }
}

struct RawManifestOp {
    manifest: String,
    name: String,
    id: Option<String>,
    document: Document,
}

fn parse_manifests(manifests: &[ImpactManifestInput]) -> Result<Vec<RawManifestOp>, String> {
    let mut ops = Vec::new();
    for manifest in manifests {
        let value: serde_json::Value = serde_json::from_str(&manifest.contents).map_err(|err| {
            format!(
                "Malformed manifest \"{}\": invalid JSON ({err}).",
                manifest.path
            )
        })?;
        let obj = value.as_object().ok_or_else(|| {
            format!(
                "Malformed manifest \"{}\": expected a JSON object.",
                manifest.path
            )
        })?;
        let entries = obj
            .get("operations")
            .and_then(|v| v.as_array())
            .ok_or_else(|| {
                format!(
                    "Malformed manifest \"{}\": missing \"operations\" array.",
                    manifest.path
                )
            })?;
        for (idx, entry) in entries.iter().enumerate() {
            let Some(entry_obj) = entry.as_object() else {
                return Err(format!(
                    "Malformed manifest \"{}\": operations[{idx}] must be an object.",
                    manifest.path
                ));
            };
            let Some(name) = entry_obj.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                return Err(format!(
                    "Malformed manifest \"{}\": operations[{idx}] is missing a non-empty \"name\" string.",
                    manifest.path
                ));
            };
            let Some(body) = entry_obj.get("body").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) else {
                return Err(format!(
                    "Malformed manifest \"{}\": operations[{idx}] (\"{name}\") is missing a non-empty \"body\" string.",
                    manifest.path
                ));
            };
            let id = entry_obj
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let document = parse_document(body).map_err(|err| {
                format!(
                    "Malformed manifest \"{}\": operation \"{name}\" has invalid GraphQL body ({err}).",
                    manifest.path
                )
            })?;
            let mut op_names: Vec<Option<&str>> = Vec::new();
            for def in &document.definitions {
                match def {
                    Definition::Operation(op) => {
                        op_names.push(op.name.as_ref().map(|n| n.value.as_str()));
                    }
                    Definition::Fragment(_) => {}
                    Definition::TypeSystem(_) => {
                        return Err(format!(
                            "Malformed manifest \"{}\": operation \"{name}\" contains schema definitions instead of an executable operation.",
                            manifest.path
                        ));
                    }
                }
            }
            if op_names.len() != 1 {
                return Err(format!(
                    "Malformed manifest \"{}\": entry \"{name}\" must define exactly one GraphQL operation (found {}).",
                    manifest.path,
                    op_names.len()
                ));
            }
            if op_names[0] != Some(name) {
                return Err(format!(
                    "Malformed manifest \"{}\": entry \"{name}\" does not match GraphQL operation name {:?}.",
                    manifest.path, op_names[0]
                ));
            }
            ops.push(RawManifestOp {
                manifest: manifest.path.clone(),
                name: name.to_string(),
                id,
                document,
            });
        }
    }
    Ok(ops)
}

/// How a structural schema change maps onto baseline coordinates / types.
enum MatchTarget {
    /// Exact `(parent_type, member_name)` coordinate.
    Coordinate(String, String),
    /// Any usage of `type_name` (either as parent type or as field return/input type).
    Type(String),
    /// Unaffected / additive-only change.
    None,
}

struct RawSchemaChange {
    base_severity: ImpactSeverity,
    kind: String,
    coordinate: String,
    message: String,
    target: MatchTarget,
    /// Quoted symbol tokens matched against new plain-GraphQL validation errors.
    /// Empty when this change kind cannot produce plain-GraphQL rule errors.
    error_tokens: Vec<String>,
    /// When true, only sites/operations that actually failed plain-GraphQL validation
    /// count as affected (e.g. removing an optional argument nobody passed).
    requires_validation_error: bool,
    /// When non-empty, only sites/operations whose new plain-GraphQL deprecation warnings
    /// match one of these tokens count as affected (e.g. newly deprecated arguments).
    deprecation_tokens: Vec<String>,
}

impl RawSchemaChange {
    fn new(
        base_severity: ImpactSeverity,
        kind: impl Into<String>,
        coordinate: impl Into<String>,
        message: impl Into<String>,
        target: MatchTarget,
    ) -> Self {
        Self {
            base_severity,
            kind: kind.into(),
            coordinate: coordinate.into(),
            message: message.into(),
            target,
            error_tokens: Vec::new(),
            requires_validation_error: false,
            deprecation_tokens: Vec::new(),
        }
    }

    fn with_error_tokens(mut self, tokens: Vec<String>) -> Self {
        self.error_tokens = tokens;
        self
    }

    fn requiring_validation_error(mut self) -> Self {
        self.requires_validation_error = true;
        self
    }

    fn with_deprecation_tokens(mut self, tokens: Vec<String>) -> Self {
        self.deprecation_tokens = tokens;
        self
    }
}

fn diff_schemas(current: &SchemaIndex, next: &SchemaIndex) -> Vec<RawSchemaChange> {
    let cur_types = user_type_map(current);
    let next_types = user_type_map(next);
    let cur_enum_dep = collect_enum_deprecations(current);
    let next_enum_dep = collect_enum_deprecations(next);
    let cur_input_defaults = input_field_defaults(current);
    let next_input_defaults = input_field_defaults(next);

    let mut changes = Vec::new();

    for (name, cur_ty) in &cur_types {
        let Some(next_ty) = next_types.get(name) else {
            changes.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "type-removed",
                    name.clone(),
                    format!("Type \"{name}\" was removed."),
                    MatchTarget::Type(name.clone()),
                )
                .with_error_tokens(vec![format!("\"{name}\"")]),
            );
            continue;
        };

        if cur_ty.kind != next_ty.kind {
            changes.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "type-kind-changed",
                    name.clone(),
                    format!(
                        "Type \"{name}\" changed kind from {:?} to {:?}.",
                        cur_ty.kind, next_ty.kind
                    ),
                    MatchTarget::Type(name.clone()),
                )
                .with_error_tokens(vec![format!("\"{name}\"")]),
            );
            continue;
        }

        match cur_ty.kind {
            SchemaTypeKind::Object | SchemaTypeKind::Interface => {
                diff_object_or_interface(name, cur_ty, next_ty, &mut changes);
            }
            SchemaTypeKind::InputObject => {
                diff_input_object(
                    name,
                    cur_ty,
                    next_ty,
                    &cur_input_defaults,
                    &next_input_defaults,
                    &mut changes,
                );
            }
            SchemaTypeKind::Enum => {
                diff_enum(name, cur_ty, next_ty, &cur_enum_dep, &next_enum_dep, &mut changes);
            }
            SchemaTypeKind::Union => {
                diff_union(name, cur_ty, next_ty, &mut changes);
            }
            SchemaTypeKind::Scalar => {}
        }
    }

    for (name, next_ty) in &next_types {
        if !cur_types.contains_key(name) {
            changes.push(RawSchemaChange::new(
                ImpactSeverity::Safe,
                "type-added",
                name.clone(),
                format!("Type \"{name}\" was added."),
                MatchTarget::None,
            ));
            for iface in &next_ty.interfaces {
                if cur_types.contains_key(iface) {
                    changes.push(RawSchemaChange::new(
                        ImpactSeverity::Risk,
                        "interface-implementor-added",
                        format!("{iface}.{name}"),
                        format!("Object \"{name}\" now implements interface \"{iface}\"."),
                        MatchTarget::Type(iface.clone()),
                    ));
                }
            }
        }
    }

    changes
}

fn diff_object_or_interface(
    type_name: &str,
    cur: &SchemaType,
    next: &SchemaType,
    out: &mut Vec<RawSchemaChange>,
) {
    let cur_ifaces: BTreeSet<&str> = cur.interfaces.iter().map(String::as_str).collect();
    let next_ifaces: BTreeSet<&str> = next.interfaces.iter().map(String::as_str).collect();
    for removed in cur_ifaces.difference(&next_ifaces) {
        out.push(
            RawSchemaChange::new(
                ImpactSeverity::Breaking,
                "interface-implementation-removed",
                format!("{type_name}.{removed}"),
                format!("Type \"{type_name}\" no longer implements \"{removed}\"."),
                MatchTarget::Type((*removed).to_string()),
            )
            .with_error_tokens(vec![format!("\"{type_name}\""), format!("\"{removed}\"")])
            .requiring_validation_error(),
        );
    }
    for added in next_ifaces.difference(&cur_ifaces) {
        out.push(RawSchemaChange::new(
            ImpactSeverity::Risk,
            "interface-implementor-added",
            format!("{added}.{type_name}"),
            format!("Type \"{type_name}\" now implements interface \"{added}\"."),
            MatchTarget::Type((*added).to_string()),
        ));
    }

    let cur_fields: BTreeMap<&str, &SchemaField> =
        cur.fields.iter().map(|f| (f.name.as_str(), f)).collect();
    let next_fields: BTreeMap<&str, &SchemaField> =
        next.fields.iter().map(|f| (f.name.as_str(), f)).collect();

    for (field_name, cur_f) in &cur_fields {
        let coord = format!("{type_name}.{field_name}");
        let Some(next_f) = next_fields.get(field_name) else {
            out.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "field-removed",
                    coord.clone(),
                    format!("Field \"{coord}\" was removed."),
                    MatchTarget::Coordinate(type_name.to_string(), (*field_name).to_string()),
                )
                .with_error_tokens(vec![format!("\"{field_name}\"")]),
            );
            continue;
        };

        let cur_type_str = type_ref_string(&cur_f.type_node);
        let next_type_str = type_ref_string(&next_f.type_node);
        if cur_type_str != next_type_str {
            let (sev, kind, msg) = classify_output_type_change(
                &coord,
                &cur_f.type_node,
                &next_f.type_node,
                &cur_type_str,
                &next_type_str,
            );
            let mut change = RawSchemaChange::new(
                sev,
                kind,
                coord.clone(),
                msg,
                MatchTarget::Coordinate(type_name.to_string(), (*field_name).to_string()),
            );
            if sev == ImpactSeverity::Breaking {
                change = change.with_error_tokens(vec![format!("\"{field_name}\"")]);
            }
            out.push(change);
        }

        diff_arguments(type_name, field_name, &cur_f.arguments, &next_f.arguments, out);
        diff_deprecation(
            &coord,
            "field-deprecated",
            &cur_f.directives,
            &next_f.directives,
            MatchTarget::Coordinate(type_name.to_string(), (*field_name).to_string()),
            Vec::new(),
            out,
        );
    }

    for field_name in next_fields.keys() {
        if !cur_fields.contains_key(field_name) {
            let coord = format!("{type_name}.{field_name}");
            out.push(RawSchemaChange::new(
                ImpactSeverity::Safe,
                "field-added",
                coord.clone(),
                format!("Field \"{coord}\" was added."),
                MatchTarget::None,
            ));
        }
    }
}

fn diff_arguments(
    type_name: &str,
    field_name: &str,
    cur_args: &[SchemaInputValue],
    next_args: &[SchemaInputValue],
    out: &mut Vec<RawSchemaChange>,
) {
    let cur_map: BTreeMap<&str, &SchemaInputValue> =
        cur_args.iter().map(|a| (a.name.as_str(), a)).collect();
    let next_map: BTreeMap<&str, &SchemaInputValue> =
        next_args.iter().map(|a| (a.name.as_str(), a)).collect();

    for (arg_name, cur_a) in &cur_map {
        let coord = format!("{type_name}.{field_name}({arg_name}:)");
        let target = MatchTarget::Coordinate(type_name.to_string(), field_name.to_string());
        let Some(next_a) = next_map.get(arg_name) else {
            out.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "argument-removed",
                    coord.clone(),
                    format!("Argument \"{coord}\" was removed."),
                    target,
                )
                .with_error_tokens(vec![format!("\"{arg_name}\"")])
                .requiring_validation_error(),
            );
            continue;
        };

        let cur_t = type_ref_string(&cur_a.type_node);
        let next_t = type_ref_string(&next_a.type_node);
        if cur_t != next_t {
            let (sev, kind) = classify_input_type_change(&cur_a.type_node, &next_a.type_node);
            let mut change = RawSchemaChange::new(
                sev,
                kind,
                coord.clone(),
                format!("Argument \"{coord}\" changed type from \"{cur_t}\" to \"{next_t}\"."),
                MatchTarget::Coordinate(type_name.to_string(), field_name.to_string()),
            );
            if sev != ImpactSeverity::Safe {
                change = change.with_error_tokens(vec![
                    format!("\"{arg_name}\""),
                    format!("\"{next_t}\""),
                ]);
            }
            if sev == ImpactSeverity::Breaking {
                change = change.requiring_validation_error();
            }
            out.push(change);
        }

        let cur_def = cur_a.default_value.as_ref().map(print_value);
        let next_def = next_a.default_value.as_ref().map(print_value);
        if cur_def != next_def {
            let mut change = RawSchemaChange::new(
                ImpactSeverity::Risk,
                "argument-default-changed",
                coord.clone(),
                format!(
                    "Default value for argument \"{coord}\" changed from {} to {}.",
                    cur_def.as_deref().unwrap_or("none"),
                    next_def.as_deref().unwrap_or("none")
                ),
                MatchTarget::Coordinate(type_name.to_string(), field_name.to_string()),
            );
            if matches!(next_a.type_node, TypeNode::NonNull(_)) && next_a.default_value.is_none() {
                change = change.with_error_tokens(vec![format!(
                    "Field \"{field_name}\" argument \"{arg_name}\""
                )]);
            }
            out.push(change);
        }

        diff_deprecation(
            &coord,
            "argument-deprecated",
            &cur_a.directives,
            &next_a.directives,
            MatchTarget::Coordinate(type_name.to_string(), field_name.to_string()),
            vec![format!(
                "Field \"{type_name}.{field_name}\" argument \"{arg_name}\""
            )],
            out,
        );
    }

    for (arg_name, next_a) in &next_map {
        if cur_map.contains_key(arg_name) {
            continue;
        }
        let coord = format!("{type_name}.{field_name}({arg_name}:)");
        let is_required =
            matches!(next_a.type_node, TypeNode::NonNull(_)) && next_a.default_value.is_none();
        if is_required {
            out.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "required-argument-added",
                    coord.clone(),
                    format!(
                        "Required argument \"{coord}\" ({}) without default value was added.",
                        type_ref_string(&next_a.type_node)
                    ),
                    MatchTarget::Coordinate(type_name.to_string(), field_name.to_string()),
                )
                .with_error_tokens(vec![format!("\"{arg_name}\"")])
                .requiring_validation_error(),
            );
        } else {
            out.push(RawSchemaChange::new(
                ImpactSeverity::Safe,
                "optional-argument-added",
                coord.clone(),
                format!("Optional argument \"{coord}\" was added."),
                MatchTarget::None,
            ));
        }
    }
}

fn diff_input_object(
    type_name: &str,
    cur: &SchemaType,
    next: &SchemaType,
    cur_defaults: &HashMap<(String, String), String>,
    next_defaults: &HashMap<(String, String), String>,
    out: &mut Vec<RawSchemaChange>,
) {
    let cur_fields: BTreeMap<&str, &SchemaField> =
        cur.fields.iter().map(|f| (f.name.as_str(), f)).collect();
    let next_fields: BTreeMap<&str, &SchemaField> =
        next.fields.iter().map(|f| (f.name.as_str(), f)).collect();

    for (field_name, cur_f) in &cur_fields {
        let coord = format!("{type_name}.{field_name}");
        let target = MatchTarget::Coordinate(type_name.to_string(), (*field_name).to_string());
        let Some(next_f) = next_fields.get(field_name) else {
            out.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "input-field-removed",
                    coord.clone(),
                    format!("Input field \"{coord}\" was removed."),
                    target,
                )
                .with_error_tokens(vec![format!("\"{field_name}\"")]),
            );
            continue;
        };

        let cur_t = type_ref_string(&cur_f.type_node);
        let next_t = type_ref_string(&next_f.type_node);
        if cur_t != next_t {
            let (sev, kind) = classify_input_type_change(&cur_f.type_node, &next_f.type_node);
            let mut change = RawSchemaChange::new(
                sev,
                kind,
                coord.clone(),
                format!("Input field \"{coord}\" changed type from \"{cur_t}\" to \"{next_t}\"."),
                MatchTarget::Coordinate(type_name.to_string(), (*field_name).to_string()),
            );
            if sev != ImpactSeverity::Safe {
                change = change.with_error_tokens(vec![
                    format!("\"{field_name}\""),
                    format!("\"{next_t}\""),
                ]);
            }
            out.push(change);
        }

        let key = (type_name.to_string(), (*field_name).to_string());
        let cur_def = cur_defaults.get(&key);
        let next_def = next_defaults.get(&key);
        if cur_def != next_def {
            out.push(
                RawSchemaChange::new(
                    ImpactSeverity::Risk,
                    "input-field-default-changed",
                    coord.clone(),
                    format!(
                        "Default value for input field \"{coord}\" changed from {} to {}.",
                        cur_def.map(String::as_str).unwrap_or("none"),
                        next_def.map(String::as_str).unwrap_or("none")
                    ),
                    MatchTarget::Type(type_name.to_string()),
                )
                .with_error_tokens(vec![format!("\"{coord}\""), format!("\"{field_name}\"")]),
            );
        }

        diff_deprecation(
            &coord,
            "input-field-deprecated",
            &cur_f.directives,
            &next_f.directives,
            MatchTarget::Coordinate(type_name.to_string(), (*field_name).to_string()),
            Vec::new(),
            out,
        );
    }

    for (field_name, next_f) in &next_fields {
        if cur_fields.contains_key(field_name) {
            continue;
        }
        let coord = format!("{type_name}.{field_name}");
        let key = (type_name.to_string(), (*field_name).to_string());
        let has_default = next_defaults.contains_key(&key);
        if matches!(next_f.type_node, TypeNode::NonNull(_)) && !has_default {
            out.push(
                RawSchemaChange::new(
                    ImpactSeverity::Breaking,
                    "required-input-field-added",
                    coord.clone(),
                    format!(
                        "Required input field \"{coord}\" ({}) without default value was added.",
                        type_ref_string(&next_f.type_node)
                    ),
                    MatchTarget::Type(type_name.to_string()),
                )
                .with_error_tokens(vec![format!("\"{coord}\""), format!("\"{field_name}\"")]),
            );
        } else {
            out.push(RawSchemaChange::new(
                ImpactSeverity::Safe,
                "optional-input-field-added",
                coord.clone(),
                format!("Optional input field \"{coord}\" was added."),
                MatchTarget::None,
            ));
        }
    }
}

fn diff_enum(
    type_name: &str,
    cur: &SchemaType,
    next: &SchemaType,
    cur_dep: &HashMap<(String, String), String>,
    next_dep: &HashMap<(String, String), String>,
    out: &mut Vec<RawSchemaChange>,
) {
    let cur_vals: BTreeSet<&str> = cur.enum_values.iter().map(String::as_str).collect();
    let next_vals: BTreeSet<&str> = next.enum_values.iter().map(String::as_str).collect();

    for removed in cur_vals.difference(&next_vals) {
        let coord = format!("{type_name}.{removed}");
        out.push(
            RawSchemaChange::new(
                ImpactSeverity::Breaking,
                "enum-value-removed",
                coord.clone(),
                format!("Enum value \"{coord}\" was removed."),
                MatchTarget::Coordinate(type_name.to_string(), (*removed).to_string()),
            )
            .with_error_tokens(vec![format!("\"{removed}\"")]),
        );
    }

    for added in next_vals.difference(&cur_vals) {
        let coord = format!("{type_name}.{added}");
        out.push(RawSchemaChange::new(
            ImpactSeverity::Risk,
            "enum-value-added",
            coord.clone(),
            format!("Enum value \"{coord}\" was added to \"{type_name}\"."),
            MatchTarget::Type(type_name.to_string()),
        ));
    }

    for kept in cur_vals.intersection(&next_vals) {
        let key = (type_name.to_string(), (*kept).to_string());
        if !cur_dep.contains_key(&key)
            && let Some(reason) = next_dep.get(&key)
        {
            let coord = format!("{type_name}.{kept}");
            out.push(RawSchemaChange::new(
                ImpactSeverity::Deprecated,
                "enum-value-deprecated",
                coord.clone(),
                format!("Enum value \"{coord}\" is newly deprecated: {reason}"),
                MatchTarget::Coordinate(type_name.to_string(), (*kept).to_string()),
            ));
        }
    }
}

fn diff_union(
    type_name: &str,
    cur: &SchemaType,
    next: &SchemaType,
    out: &mut Vec<RawSchemaChange>,
) {
    let cur_members: BTreeSet<&str> = cur.union_types.iter().map(String::as_str).collect();
    let next_members: BTreeSet<&str> = next.union_types.iter().map(String::as_str).collect();

    for removed in cur_members.difference(&next_members) {
        let coord = format!("{type_name}.{removed}");
        out.push(
            RawSchemaChange::new(
                ImpactSeverity::Breaking,
                "union-member-removed",
                coord.clone(),
                format!("Union member \"{removed}\" was removed from \"{type_name}\"."),
                MatchTarget::Coordinate(type_name.to_string(), (*removed).to_string()),
            )
            .with_error_tokens(vec![format!("\"{removed}\"")]),
        );
    }

    for added in next_members.difference(&cur_members) {
        let coord = format!("{type_name}.{added}");
        out.push(RawSchemaChange::new(
            ImpactSeverity::Risk,
            "union-member-added",
            coord.clone(),
            format!("Union member \"{added}\" was added to \"{type_name}\"."),
            MatchTarget::Type(type_name.to_string()),
        ));
    }
}

fn diff_deprecation(
    coord: &str,
    kind: &str,
    cur_directives: &[crate::graphql::ast::Directive],
    next_directives: &[crate::graphql::ast::Directive],
    target: MatchTarget,
    deprecation_tokens: Vec<String>,
    out: &mut Vec<RawSchemaChange>,
) {
    let cur = deprecation_reason(cur_directives);
    let next = deprecation_reason(next_directives);
    if cur.is_none()
        && let Some(reason) = next
    {
        out.push(
            RawSchemaChange::new(
                ImpactSeverity::Deprecated,
                kind,
                coord,
                format!("\"{coord}\" is newly deprecated: {reason}"),
                target,
            )
            .with_deprecation_tokens(deprecation_tokens),
        );
    }
}

fn classify_output_type_change(
    coord: &str,
    cur: &TypeNode,
    next: &TypeNode,
    cur_str: &str,
    next_str: &str,
) -> (ImpactSeverity, &'static str, String) {
    if is_output_narrowing(cur, next) {
        return (
            ImpactSeverity::Safe,
            "output-nullability-narrowed",
            format!("Field \"{coord}\" narrowed return type from \"{cur_str}\" to \"{next_str}\"."),
        );
    }
    if is_output_narrowing(next, cur) {
        return (
            ImpactSeverity::Risk,
            "output-nullability-widened",
            format!("Field \"{coord}\" widened output nullability from \"{cur_str}\" to \"{next_str}\"."),
        );
    }
    (
        ImpactSeverity::Breaking,
        "field-type-changed",
        format!("Field \"{coord}\" changed return type from \"{cur_str}\" to \"{next_str}\"."),
    )
}

/// True when `next` is strictly non-null-narrower than `cur` with identical named type and list structure.
fn is_output_narrowing(cur: &TypeNode, next: &TypeNode) -> bool {
    match (cur, next) {
        (TypeNode::NonNull(c), TypeNode::NonNull(n)) => is_output_narrowing(&c.type_node, &n.type_node),
        (c, TypeNode::NonNull(n)) => is_same_or_narrower(c, &n.type_node),
        (TypeNode::List(c), TypeNode::List(n)) => is_output_narrowing(&c.type_node, &n.type_node),
        _ => false,
    }
}

fn is_same_or_narrower(cur: &TypeNode, next: &TypeNode) -> bool {
    match (cur, next) {
        (TypeNode::Named(c), TypeNode::Named(n)) => c.name.value == n.name.value,
        (TypeNode::List(c), TypeNode::List(n)) => is_same_or_narrower(&c.type_node, &n.type_node),
        (TypeNode::NonNull(c), TypeNode::NonNull(n)) => is_same_or_narrower(&c.type_node, &n.type_node),
        (c, TypeNode::NonNull(n)) => is_same_or_narrower(c, &n.type_node),
        _ => false,
    }
}

fn classify_input_type_change(cur: &TypeNode, next: &TypeNode) -> (ImpactSeverity, &'static str) {
    if is_output_narrowing(cur, next) {
        (ImpactSeverity::Risk, "input-nullability-narrowed")
    } else if is_output_narrowing(next, cur) {
        (ImpactSeverity::Safe, "input-nullability-widened")
    } else {
        (ImpactSeverity::Breaking, "argument-type-changed")
    }
}

fn user_type_map(schema: &SchemaIndex) -> BTreeMap<String, &SchemaType> {
    let user_len = schema.sdl.len() as u32;
    let mut map = BTreeMap::new();
    for ty in &schema.types {
        if ty.name.starts_with("__") {
            continue;
        }
        if let Some(loc) = ty.loc
            && !schema.sdl.is_empty()
            && loc.start >= user_len
        {
            continue;
        }
        if ty.kind == SchemaTypeKind::Scalar
            && matches!(ty.name.as_str(), "Int" | "Float" | "String" | "Boolean" | "ID")
        {
            continue;
        }
        map.insert(ty.name.clone(), ty);
    }
    map
}

fn input_field_defaults(schema: &SchemaIndex) -> HashMap<(String, String), String> {
    let mut map = HashMap::new();
    for def in &schema.document.definitions {
        if let TypeSystemDefinition::Type(TypeDefinition::InputObject(input_def)) = def {
            for field in &input_def.fields {
                if let Some(default_value) = &field.default_value {
                    map.insert(
                        (input_def.name.value.clone(), field.name.value.clone()),
                        print_value(default_value),
                    );
                }
            }
        }
    }
    map
}

fn error_matches_tokens(err: &str, tokens: &[String]) -> bool {
    tokens.iter().any(|token| err.contains(token.as_str()))
}

fn unwrap_type_string(type_str: &str) -> &str {
    type_str.trim_matches(|c| c == '[' || c == ']' || c == '!')
}

fn find_affected_source(
    raw: &RawSchemaChange,
    usage: &UsageIndex,
    source_diffs: &HashMap<String, SourceValidationDiff>,
    fragment_ops: &HashMap<String, Vec<String>>,
    claimed: &mut HashSet<(String, String)>,
) -> Vec<AffectedSourceSite> {
    if !raw.deprecation_tokens.is_empty() {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for (doc_name, diff) in source_diffs {
            for dep in &diff.new_deprecations {
                if !error_matches_tokens(&dep.message, &raw.deprecation_tokens) {
                    continue;
                }
                let file = if dep.file.is_empty() {
                    diff.file.clone()
                } else {
                    dep.file.clone()
                };
                if !seen.insert((file.clone(), dep.line, dep.column)) {
                    continue;
                }
                let operations = if diff.kind == ArtifactKind::Fragment {
                    fragment_ops.get(doc_name).cloned().unwrap_or_default()
                } else {
                    vec![diff.document.clone()]
                };
                out.push(AffectedSourceSite {
                    document: diff.document.clone(),
                    kind: diff.kind,
                    file,
                    line: dep.line,
                    column: dep.column,
                    operations,
                    errors: Vec::new(),
                });
            }
        }
        return out;
    }

    let matching_sites: Vec<&UsageSite> = match &raw.target {
        MatchTarget::None => Vec::new(),
        MatchTarget::Coordinate(parent, member) => usage
            .entries
            .iter()
            .filter(|e| e.parent_type == *parent && e.name == *member)
            .flat_map(|e| e.sites.iter())
            .collect(),
        MatchTarget::Type(type_name) => usage
            .entries
            .iter()
            .filter(|e| {
                e.used
                    && (e.parent_type == *type_name
                        || unwrap_type_string(&e.type_name) == type_name.as_str())
            })
            .flat_map(|e| e.sites.iter())
            .collect(),
    };

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for site in matching_sites {
        let key = (
            site.document.clone(),
            site.file.clone(),
            site.line,
            site.column,
        );
        if !seen.insert(key) {
            continue;
        }
        let mut errs = Vec::new();
        if !raw.error_tokens.is_empty() {
            for name in std::iter::once(&site.document).chain(site.operations.iter()) {
                if let Some(diff) = source_diffs.get(name) {
                    for err in &diff.new_errors {
                        if error_matches_tokens(&err.message, &raw.error_tokens) {
                            claimed.insert((name.clone(), err.message.clone()));
                            if !errs.contains(&err.message) {
                                errs.push(err.message.clone());
                            }
                        }
                    }
                }
            }
        }
        out.push(AffectedSourceSite {
            document: site.document.clone(),
            kind: site.kind,
            file: site.file.clone(),
            line: site.line,
            column: site.column,
            operations: site.operations.clone(),
            errors: errs,
        });
    }
    out
}

fn find_affected_deployed(
    raw: &RawSchemaChange,
    deployed: &[DeployedOp],
    claimed: &mut HashSet<(String, String, String)>,
) -> Vec<AffectedDeployedOperation> {
    let mut out = Vec::new();
    for op in deployed {
        let matches = match &raw.target {
            MatchTarget::None => false,
            MatchTarget::Coordinate(parent, member) => {
                op.coordinates.contains(&(parent.clone(), member.clone()))
            }
            MatchTarget::Type(type_name) => op.used_types.contains(type_name),
        };
        if !matches {
            continue;
        }
        if !raw.deprecation_tokens.is_empty()
            && !op
                .new_deprecations
                .iter()
                .any(|dep| error_matches_tokens(dep, &raw.deprecation_tokens))
        {
            continue;
        }
        let mut errs = Vec::new();
        if !raw.error_tokens.is_empty() {
            for err in &op.new_errors {
                if error_matches_tokens(err, &raw.error_tokens) {
                    claimed.insert((op.manifest.clone(), op.name.clone(), err.clone()));
                    errs.push(err.clone());
                }
            }
        }
        out.push(AffectedDeployedOperation {
            manifest: op.manifest.clone(),
            operation: op.name.clone(),
            id: op.id.clone(),
            deployed_only: op.deployed_only,
            errors: errs,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extract::SourceFile;

    fn source(relative: &str, text: &str) -> SourceFile {
        SourceFile {
            relative: relative.to_string(),
            absolute: format!("/project/{relative}"),
            text: text.to_string(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        }
    }

    fn run_in_memory(
        current_sdl: &str,
        next_sdl: &str,
        files: Vec<SourceFile>,
        manifests: Vec<ImpactManifestInput>,
        fail_on: FailOnLevel,
    ) -> ImpactResponse {
        let mut cfg = RustConfig::default();
        cfg.project_dir = "/project".to_string();
        cfg.include = vec!["src/**/*.gql".to_string()];
        cfg.fragment_ownership = "off".to_string();
        let opts = SchemaIndexOptions::from_config(&cfg);
        let cur = build_schema_index(current_sdl, &opts, "current.graphql").expect("cur");
        let next = build_schema_index(next_sdl, &opts, "next.graphql").expect("next");
        let cur_v = PlainValidator::new(&cur).expect("cur valid");
        let next_v = PlainValidator::new(&next).expect("next valid");
        let extracted = extract_project(&cfg, &files);
        let prepared = prepare_project(&cfg, &cur, &extracted.documents);
        let parsed = parse_manifests(&manifests).expect("valid manifests");
        analyze_impact_in_memory(
            &ImpactContext {
                current_schema: &cur,
                next_schema: &next,
                current_validator: &cur_v,
                next_validator: &next_v,
                documents: &extracted.documents,
                index: &prepared.index,
                fail_on,
                client: None,
            },
            parsed,
        )
    }

    const BASE_SDL: &str = r#"
type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}

type Species {
  id: ID!
  name: String!
  flavor: String!
  unusedField: String
}

enum Region {
  KANTO
  JOHTO
}
"#;

    #[test]
    fn classifies_breaking_risk_deprecated_safe_and_deployed_only_operations() {
        let next_sdl = r#"
type Query {
  species(id: Int! = 2): Species
  region(id: ID!): Region
  addedField: String
}

type Species {
  id: ID!
  name: String
  flavor: String! @deprecated(reason: "Use bio.")
}

enum Region {
  KANTO
  JOHTO
  HOENN
}
"#;
        let files = vec![
            source(
                "src/Card.gql",
                "fragment Card on Species {\n  name\n  flavor\n}\n",
            ),
            source(
                "src/GetSpecies.gql",
                "query GetSpecies {\n  species(id: 1) {\n    ...Card\n  }\n  region(id: \"1\")\n}\n",
            ),
        ];
        let manifest = ImpactManifestInput {
            path: "deployed/persisted.json".to_string(),
            contents: r#"{
              "format": "flamme-persisted-query-manifest",
              "version": 1,
              "operations": [
                {
                  "id": "abc123",
                  "name": "LegacyAppQuery",
                  "type": "query",
                  "body": "query LegacyAppQuery { species(id: 1) { unusedField } }"
                }
              ]
            }"#
            .to_string(),
        };

        let response = run_in_memory(BASE_SDL, next_sdl, files, vec![manifest], FailOnLevel::Breaking);

        assert!(!response.ok, "removing Species.unusedField breaks deployed LegacyAppQuery");
        assert_eq!(response.summary.deployed_operations, 1);
        assert_eq!(response.summary.deployed_only_operations, 1);

        let removed = response
            .changes
            .iter()
            .find(|c| c.coordinate == "Species.unusedField")
            .expect("Species.unusedField change");
        assert_eq!(removed.severity, ImpactSeverity::Breaking);
        assert!(removed.affected_source.is_empty());
        assert_eq!(removed.affected_deployed.len(), 1);
        assert_eq!(removed.affected_deployed[0].operation, "LegacyAppQuery");
        assert!(removed.affected_deployed[0].deployed_only);
        assert!(!removed.affected_deployed[0].errors.is_empty());

        let widened = response
            .changes
            .iter()
            .find(|c| c.kind == "output-nullability-widened" && c.coordinate == "Species.name")
            .expect("output nullability risk");
        assert_eq!(widened.severity, ImpactSeverity::Risk);
        assert_eq!(widened.affected_source[0].operations, vec!["GetSpecies"]);

        let default_changed = response
            .changes
            .iter()
            .find(|c| c.kind == "argument-default-changed")
            .expect("argument default risk");
        assert_eq!(default_changed.severity, ImpactSeverity::Risk);

        let enum_added = response
            .changes
            .iter()
            .find(|c| c.kind == "enum-value-added" && c.coordinate == "Region.HOENN")
            .expect("enum evolution risk");
        assert_eq!(enum_added.severity, ImpactSeverity::Risk);

        let deprecated = response
            .changes
            .iter()
            .find(|c| c.kind == "field-deprecated" && c.coordinate == "Species.flavor")
            .expect("newly deprecated field");
        assert_eq!(deprecated.severity, ImpactSeverity::Deprecated);

        let safe_add = response
            .changes
            .iter()
            .find(|c| c.kind == "field-added" && c.coordinate == "Query.addedField")
            .expect("safe field addition");
        assert_eq!(safe_add.severity, ImpactSeverity::Safe);
    }

    #[test]
    fn unaffected_removals_report_as_safe_and_pass() {
        let next_sdl = r#"
type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}

type Species {
  id: ID!
  name: String!
  flavor: String!
}

enum Region {
  KANTO
  JOHTO
}
"#;
        let files = vec![source(
            "src/GetSpecies.gql",
            "query GetSpecies { species(id: 1) { name } }\n",
        )];

        let response = run_in_memory(BASE_SDL, next_sdl, files, vec![], FailOnLevel::Breaking);
        assert!(response.ok);
        assert_eq!(response.summary.breaking, 0);
        assert_eq!(response.summary.safe, 1);
        assert_eq!(response.changes[0].coordinate, "Species.unusedField");
        assert_eq!(response.changes[0].severity, ImpactSeverity::Safe);
    }

    #[test]
    fn malformed_manifests_return_clear_error() {
        let bad_json = parse_manifests(&[ImpactManifestInput {
            path: "bad.json".to_string(),
            contents: "{not json".to_string(),
        }]);
        assert!(bad_json.is_err());

        let bad_body = parse_manifests(&[ImpactManifestInput {
            path: "bad-gql.json".to_string(),
            contents: r#"{"operations":[{"name":"Broken","body":"query {"}]}"#.to_string(),
        }]);
        assert!(bad_body.is_err());

        let fragment_only = parse_manifests(&[ImpactManifestInput {
            path: "frag-only.json".to_string(),
            contents: r#"{"operations":[{"name":"FragOnly","body":"fragment FragOnly on Species { name }"}]}"#.to_string(),
        }]);
        assert!(fragment_only.is_err());

        let name_mismatch = parse_manifests(&[ImpactManifestInput {
            path: "mismatch.json".to_string(),
            contents: r#"{"operations":[{"name":"ExpectedName","body":"query OtherName { species(id: 1) { name } }"}]}"#.to_string(),
        }]);
        assert!(name_mismatch.is_err());
    }

    #[test]
    fn unused_optional_argument_and_interface_removal_are_safe_and_deprecated_argument_reports_exact_site()
    {
        let cur_sdl = r#"
interface Named {
  name: String!
}
type Query {
  species(id: Int! = 1, legacyTag: String, unusedOpt: Int): Species
  named: Named
}
type Species implements Named {
  id: ID!
  name: String!
}
"#;
        let next_sdl = r#"
interface Named {
  name: String!
}
type Query {
  species(id: Int! = 1, legacyTag: String @deprecated(reason: "Use id."), unusedOpt: String): Species
  named: Named
}
type Species {
  id: ID!
  name: String!
}
"#;
        let files = vec![source(
            "src/UseLegacy.gql",
            "query UseLegacy {\n  clean: species(id: 1) { name }\n  dep: species(legacyTag: \"kanto\") { name }\n  named { name }\n}\n",
        )];

        let dep_gate = run_in_memory(cur_sdl, next_sdl, files.clone(), vec![], FailOnLevel::Deprecated);
        assert!(!dep_gate.ok);
        assert_eq!(dep_gate.summary.breaking, 0);
        assert_eq!(dep_gate.summary.deprecated, 1);

        let risk_gate = run_in_memory(cur_sdl, next_sdl, files, vec![], FailOnLevel::Risk);
        assert!(risk_gate.ok);

        let unused_opt = dep_gate
            .changes
            .iter()
            .find(|c| c.coordinate == "Query.species(unusedOpt:)")
            .expect("unusedOpt change");
        assert_eq!(unused_opt.severity, ImpactSeverity::Safe);

        let iface_removed = dep_gate
            .changes
            .iter()
            .find(|c| c.kind == "interface-implementation-removed")
            .expect("interface implementation removal");
        assert_eq!(iface_removed.severity, ImpactSeverity::Safe);

        let dep_arg = dep_gate
            .changes
            .iter()
            .find(|c| c.coordinate == "Query.species(legacyTag:)" && c.kind == "argument-deprecated")
            .expect("argument-deprecated change");
        assert_eq!(dep_arg.severity, ImpactSeverity::Deprecated);
        assert_eq!(
            dep_arg.affected_source.len(),
            1,
            "only the alias passing legacyTag should be reported, not the sibling alias"
        );
        assert_eq!(dep_arg.affected_source[0].line, 3);
    }

    #[test]
    fn removing_non_null_argument_default_breaks_only_its_own_field() {
        let cur_sdl = r#"
type Query {
  species(id: Int! = 1): Species
  other(id: Int = 1): Species
}
type Species {
  id: ID!
  name: String!
}
"#;
        let next_sdl = r#"
type Query {
  species(id: Int!): Species
  other(id: Int = 2): Species
}
type Species {
  id: ID!
  name: String!
}
"#;
        let files = vec![source(
            "src/MissingDefault.gql",
            "query MissingDefault {\n  species { name }\n  other { name }\n}\n",
        )];

        let response = run_in_memory(cur_sdl, next_sdl, files, vec![], FailOnLevel::Breaking);
        assert!(!response.ok);

        let species_default = response
            .changes
            .iter()
            .find(|c| c.coordinate == "Query.species(id:)")
            .expect("species default removal");
        assert_eq!(species_default.severity, ImpactSeverity::Breaking);

        let other_default = response
            .changes
            .iter()
            .find(|c| c.coordinate == "Query.other(id:)")
            .expect("other default change");
        assert_eq!(
            other_default.severity,
            ImpactSeverity::Risk,
            "unrelated required-arg error on Query.species must not promote Query.other default change to breaking"
        );
    }

    #[test]
    fn co_occurring_breaking_and_risk_changes_keep_distinct_severities_and_plain_manifest_validation()
    {
        let next_sdl = r#"
type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}

type Species {
  id: ID!
  flavor: String
}

enum Region {
  KANTO
  JOHTO
}
"#;
        let files = vec![source(
            "src/GetSpecies.gql",
            "query GetSpecies {\n  species(id: 1) {\n    name\n    flavor\n  }\n}\n",
        )];
        let manifest = ImpactManifestInput {
            path: "old/persisted.json".to_string(),
            contents: r#"{
              "operations": [
                {
                  "name": "weird_lowercase_legacy_op",
                  "body": "query weird_lowercase_legacy_op { species(id: 1) { ...InlinePart } } fragment InlinePart on Species { flavor }"
                }
              ]
            }"#
            .to_string(),
        };

        let response = run_in_memory(BASE_SDL, next_sdl, files, vec![manifest], FailOnLevel::Breaking);
        assert!(!response.ok);

        let removed = response
            .changes
            .iter()
            .find(|c| c.coordinate == "Species.name")
            .expect("Species.name removed");
        assert_eq!(removed.severity, ImpactSeverity::Breaking);
        assert_eq!(removed.affected_source.len(), 1);
        assert!(!removed.affected_source[0].errors.is_empty());

        let widened = response
            .changes
            .iter()
            .find(|c| c.coordinate == "Species.flavor" && c.kind == "output-nullability-widened")
            .expect("Species.flavor widened");
        assert_eq!(
            widened.severity,
            ImpactSeverity::Risk,
            "risk change in same op as breaking removal must not be promoted to breaking"
        );
        assert!(widened.affected_source[0].errors.is_empty());
        assert_eq!(widened.affected_deployed.len(), 1);
        assert!(widened.affected_deployed[0].deployed_only);
        assert!(
            widened.affected_deployed[0].errors.is_empty(),
            "plain GraphQL validation must not fail Flamme naming/ownership rules on deployed manifests"
        );
    }

    #[test]
    fn shared_manifest_extractor_isolates_per_operation_fragments_and_captures_enum_and_input_usage()
    {
        let base_sdl = r#"
type Query {
  search(filter: SearchFilter): SearchResult
}

input SearchFilter {
  region: Region
  tag: String
}

enum Region {
  KANTO
  JOHTO
}

union SearchResult = Species | Trainer

type Species {
  id: ID!
  name: String!
}

type Trainer {
  id: ID!
  badge: String!
}
"#;
        let next_sdl = r#"
type Query {
  search(filter: SearchFilter): SearchResult
}

input SearchFilter {
  region: Region
}

enum Region {
  KANTO
}

union SearchResult = Trainer

type Species {
  id: ID!
  name: String!
}

type Trainer {
  id: ID!
  badge: String!
}
"#;
        let manifest = ImpactManifestInput {
            path: "deployed/persisted.json".to_string(),
            contents: r#"{
              "operations": [
                {
                  "name": "OpSpecies",
                  "body": "query OpSpecies { search(filter: { region: JOHTO, tag: \"a\" }) { ...Shared } } fragment Shared on Species { id name }"
                },
                {
                  "name": "OpTrainer",
                  "body": "query OpTrainer { search(filter: { region: KANTO }) { ...Shared } } fragment Shared on Trainer { id badge }"
                }
              ]
            }"#
            .to_string(),
        };

        let response = run_in_memory(base_sdl, next_sdl, vec![], vec![manifest], FailOnLevel::Breaking);
        assert!(!response.ok);

        let removed_union_member = response
            .changes
            .iter()
            .find(|c| c.coordinate == "SearchResult.Species")
            .expect("SearchResult.Species removed");
        assert_eq!(removed_union_member.severity, ImpactSeverity::Breaking);
        assert_eq!(
            removed_union_member
                .affected_deployed
                .iter()
                .map(|op| op.operation.as_str())
                .collect::<Vec<_>>(),
            vec!["OpSpecies"],
            "fragment_type_condition lookup for same-named Shared fragments must attribute SearchResult.Species only to OpSpecies"
        );

        let removed_tag = response
            .changes
            .iter()
            .find(|c| c.coordinate == "SearchFilter.tag")
            .expect("SearchFilter.tag removed");
        assert_eq!(removed_tag.severity, ImpactSeverity::Breaking);
        assert_eq!(
            removed_tag
                .affected_deployed
                .iter()
                .map(|op| op.operation.as_str())
                .collect::<Vec<_>>(),
            vec!["OpSpecies"]
        );

        let removed_enum = response
            .changes
            .iter()
            .find(|c| c.coordinate == "Region.JOHTO")
            .expect("Region.JOHTO removed");
        assert_eq!(removed_enum.severity, ImpactSeverity::Breaking);
        assert_eq!(
            removed_enum
                .affected_deployed
                .iter()
                .map(|op| op.operation.as_str())
                .collect::<Vec<_>>(),
            vec!["OpSpecies"]
        );
    }
}
