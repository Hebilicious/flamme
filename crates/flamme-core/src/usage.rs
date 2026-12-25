//! Shared schema-coordinate usage index (`flamme usage`, `flamme mcp`, `flamme impact`, and `flamme-lsp`).
//!
//! Indexes every user-defined schema type (objects, interfaces, unions, enums, and input objects)
//! against authored GraphQL documents only: compiler-injected keys/`__typename`, composed
//! `Route__*` queries (`DocumentSurface::Composed`), and synthesized pagination/refetch companions
//! are never conflated with authored selections.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::config::RustConfig;
use crate::contract::ArtifactKind;
use crate::diagnostics::{Diagnostic, DiagnosticInput, SourceLocation, create_diagnostic};
use crate::extract::{DocumentSurface, RawDocument, extract_project};
use crate::graphql::ast::{
    Argument, Definition, Directive, Loc, Selection, SelectionSet, TypeDefinition, TypeNode,
    TypeSystemDefinition, Value,
};
use crate::graphql::print_value;
use crate::ir::root_type_of;
use crate::naming::compare_names;
use crate::offsets::{Offset, SourceText, location_at_indexed};
use crate::request::SchemaInput;
use crate::schema::{SchemaIndex, SchemaIndexOptions, SchemaTypeKind, build_schema_index, type_ref_string};
use crate::session::load_source_files;
use crate::validate::{
    DocumentIndex, ValidateOptions, collect_spread_names, deprecation_reason, document_location,
    file_offset_of, prepare_project, validate_project,
};

/// Schema type kind as reported in usage entries.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UsageTypeKind {
    Object,
    Interface,
    Union,
    Enum,
    Input,
}

/// Member kind of one schema coordinate entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UsageMemberKind {
    Field,
    InputField,
    EnumValue,
    UnionMember,
}

/// Whether a same-client Query root-field overlap is provably exact or conditional on variables.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OverlapEquality {
    Exact,
    Conditional,
}

/// One direct authored reference site for a schema coordinate.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSite {
    /// Owning operation or fragment name.
    pub document: String,
    /// Kind of the owning document.
    pub kind: ArtifactKind,
    /// Project-relative POSIX file path.
    pub file: String,
    /// 1-based line number of the authored token.
    pub line: u32,
    /// 1-based column number of the authored token.
    pub column: u32,
    /// Host-file 1-based UTF-16 end line of the authored token (in-process callers such as `flamme-lsp`).
    #[serde(skip)]
    pub end_line: u32,
    /// Host-file 1-based UTF-16 end column (exclusive) of the authored token (in-process callers such as `flamme-lsp`).
    #[serde(skip)]
    pub end_column: u32,
    /// Response alias when the selection aliased the schema field.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub alias: Option<String>,
    /// Sorted unique authored operations that transitively reach this site.
    pub operations: Vec<String>,
}

/// One authored token span for a fragment spread or schema type reference.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReferenceSpan {
    /// Owning operation or fragment name.
    pub document: String,
    /// Project-relative POSIX file path.
    pub file: String,
    /// 1-based UTF-16 start line.
    pub line: u32,
    /// 1-based UTF-16 start column.
    pub column: u32,
    /// 1-based UTF-16 end line.
    pub end_line: u32,
    /// 1-based UTF-16 end column (exclusive).
    pub end_column: u32,
}

/// Usage record for one schema coordinate (`Type.field`, `Enum.VALUE`, `Input.field`, `Union.Member`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageEntry {
    /// Canonical schema coordinate (`ParentType.memberName`).
    pub coordinate: String,
    /// Declaring schema parent type name.
    pub parent_type: String,
    pub parent_kind: UsageTypeKind,
    /// Actual schema field name, input field name, enum value, or union member type name.
    pub name: String,
    pub member_kind: UsageMemberKind,
    /// Declared GraphQL type string (or enum/member type name).
    #[serde(rename = "type")]
    pub type_name: String,
    /// True when the schema marks this field or enum value `@deprecated`.
    pub deprecated: bool,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub deprecation_reason: Option<String>,
    /// True when at least one authored document references this coordinate.
    pub used: bool,
    /// Sorted unique aliases used across authored sites.
    pub aliases: Vec<String>,
    /// Sorted unique authored operations that transitively reach any site.
    pub operations: Vec<String>,
    /// Direct authored sites referencing this coordinate.
    pub sites: Vec<UsageSite>,
    /// Client name for multi-client reports.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub client: Option<String>,
}

/// One Query root selection participating in a same-client root-field overlap.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootFieldSelectionSite {
    /// Query operation name.
    pub operation: String,
    /// Project-relative POSIX file path where the field was selected.
    pub file: String,
    /// 1-based line number of the root field token.
    pub line: u32,
    /// 1-based column number of the root field token.
    pub column: u32,
    /// Response alias, when present.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub alias: Option<String>,
    /// Canonicalized argument text for this selection (empty when unargumented).
    pub args: String,
    /// True when any argument value contains a GraphQL variable.
    pub has_variables: bool,
}

/// Non-failing root-field overlap among same-client Query operations.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootFieldOverlap {
    /// Query root field name.
    pub field: String,
    /// Whether the overlap has identical literal arguments or depends on runtime variables.
    pub equality: OverlapEquality,
    /// Canonicalized argument signature (`""` for unargumented, `"id: 1"` for exact, or `"id: <variable>"` for conditional arguments).
    pub canonical_args: String,
    /// Participating Query root selections.
    pub operations: Vec<RootFieldSelectionSite>,
    /// Client name for multi-client reports.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub client: Option<String>,
}

/// Reusable in-memory schema usage index for CLI, MCP, impact analysis, and LSP references.
#[derive(Clone, Debug)]
pub struct UsageIndex {
    /// Every indexed schema coordinate, sorted by `(parent_type, name)`.
    pub entries: Vec<UsageEntry>,
    /// Non-failing same-client Query root-field overlaps (populated when requested).
    pub overlaps: Vec<RootFieldOverlap>,
    /// Sorted user-defined schema type names present in the index.
    pub available_types: Vec<String>,
    /// Number of authored documents analyzed (excluding `DocumentSurface::Composed`).
    pub documents: usize,
    /// Authored fragment spread sites (`...FragmentName`), keyed by fragment name.
    pub fragment_spreads: BTreeMap<String, Vec<ReferenceSpan>>,
    /// Authored schema type references (`on Type`, `$var: Type`), keyed by type name.
    pub type_references: BTreeMap<String, Vec<ReferenceSpan>>,
}

impl UsageIndex {
    /// Builds the schema-coordinate usage index, computing same-client Query root overlaps only when requested.
    pub fn build(
        schema: &SchemaIndex,
        documents: &[RawDocument],
        index: &DocumentIndex,
        include_overlaps: bool,
    ) -> Self {
        let authored_docs: Vec<&RawDocument> = documents
            .iter()
            .filter(|doc| doc.surface != DocumentSurface::Composed)
            .collect();

        let (mut entries, lookup, available_types) = seed_schema_entries(schema);
        let directive_args = collect_directive_arguments(schema);
        let fragment_ops = compute_fragment_operations(&authored_docs, index);
        let mut fragment_spreads: BTreeMap<String, Vec<ReferenceSpan>> = BTreeMap::new();
        let mut type_references: BTreeMap<String, Vec<ReferenceSpan>> = BTreeMap::new();

        let mut collector = UsageCollector {
            schema,
            documents,
            index,
            directive_args: &directive_args,
            entries: &mut entries,
            lookup: &lookup,
            fragment_spreads: &mut fragment_spreads,
            type_references: &mut type_references,
            current_line_index: Vec::new(),
        };

        for doc in &authored_docs {
            let Some(definition) = doc.ast.definitions.first() else {
                continue;
            };
            collector.current_line_index = doc.source.build_line_index();
            match definition {
                Definition::Operation(op) => {
                    let root_type = root_type_of(doc.kind, schema);
                    let ops = vec![doc.name.clone()];
                    collector.walk_directives(doc, &op.directives, &ops);
                    for var in &op.variable_definitions {
                        let named = var.type_node.named_type();
                        collector.record_type_reference(&named.name.value, doc, named.name.loc);
                        collector.walk_directives(doc, &var.directives, &ops);
                        if let Some(default) = &var.default_value {
                            collector.walk_value(doc, default, &var.type_node, &ops);
                        }
                    }
                    collector.walk_selection_set(doc, &root_type, &op.selection_set, &ops);
                }
                Definition::Fragment(frag) => {
                    let ops = fragment_ops.get(&doc.name).cloned().unwrap_or_default();
                    collector.record_type_reference(
                        &frag.type_condition.name.value,
                        doc,
                        frag.type_condition.name.loc,
                    );
                    collector.walk_directives(doc, &frag.directives, &ops);
                    for var in &frag.variable_definitions {
                        let named = var.type_node.named_type();
                        collector.record_type_reference(&named.name.value, doc, named.name.loc);
                        collector.walk_directives(doc, &var.directives, &ops);
                        if let Some(default) = &var.default_value {
                            collector.walk_value(doc, default, &var.type_node, &ops);
                        }
                    }
                    collector.walk_selection_set(
                        doc,
                        &frag.type_condition.name.value,
                        &frag.selection_set,
                        &ops,
                    );
                }
                Definition::TypeSystem(_) => {}
            }
        }

        for entry in &mut entries {
            finalize_entry(entry);
        }
        for spans in fragment_spreads.values_mut() {
            finalize_reference_spans(spans);
        }
        for spans in type_references.values_mut() {
            finalize_reference_spans(spans);
        }

        let overlaps = if include_overlaps {
            compute_root_field_overlaps(schema, &authored_docs, documents, index)
        } else {
            Vec::new()
        };

        UsageIndex {
            entries,
            overlaps,
            available_types,
            documents: authored_docs.len(),
            fragment_spreads,
            type_references,
        }
    }
}

/// Request payload for `analyze_usage` (NAPI/WASI entry point).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRequest {
    /// Resolved client config.
    pub config: RustConfig,
    pub schema: SchemaInput,
    /// Optional type name (`Species`) or schema coordinate (`Species.name`) filter.
    #[serde(default)]
    pub type_filter: Option<String>,
    /// When true, return only coordinates with zero authored references.
    #[serde(default)]
    pub unused_only: bool,
    /// When true, include same-client Query root-field overlaps.
    #[serde(default)]
    pub include_overlaps: bool,
    /// Optional client label attached to entries and overlaps.
    #[serde(default)]
    pub client: Option<String>,
}

/// Response payload returned by `analyze_usage`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageResponse {
    /// Client label when supplied on the request.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub client: Option<String>,
    /// Count of analyzed authored documents.
    pub documents: usize,
    /// Matching usage entries.
    pub entries: Vec<UsageEntry>,
    /// Same-client Query root-field overlaps when requested.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub overlaps: Option<Vec<RootFieldOverlap>>,
    /// Compiler diagnostics (schema, extraction, prepare, validation).
    pub diagnostics: Vec<Diagnostic>,
    /// True when `type_filter` is absent or matched at least one type/coordinate.
    pub type_filter_matched: bool,
    /// Sorted available user schema type names (used for `NotFound` suggestions).
    pub available_types: Vec<String>,
}

/// Analyzes schema coordinate usage for one client workspace.
pub fn analyze_usage(request: &UsageRequest) -> UsageResponse {
    let options = SchemaIndexOptions::from_config(&request.config);
    let schema = match build_schema_index(&request.schema.sdl, &options, &request.schema.file) {
        Ok(schema) => schema,
        Err(error) => {
            return UsageResponse {
                client: request.client.clone(),
                documents: 0,
                entries: Vec::new(),
                overlaps: request.include_overlaps.then(Vec::new),
                diagnostics: vec![create_diagnostic(DiagnosticInput::error(
                    "FLM2002",
                    error.message,
                    SourceLocation::document(&request.schema.file),
                ))],
                type_filter_matched: true,
                available_types: Vec::new(),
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

    let usage = UsageIndex::build(
        &schema,
        &extraction.documents,
        &prepared.index,
        request.include_overlaps,
    );

    let (filtered_entries, type_filter_matched) = filter_entries(
        usage.entries,
        request.type_filter.as_deref(),
        request.unused_only,
        request.client.as_deref(),
    );

    let overlaps = if request.include_overlaps {
        let mut items = usage.overlaps;
        if let Some(client) = &request.client {
            for item in &mut items {
                item.client = Some(client.clone());
            }
        }
        Some(items)
    } else {
        None
    };

    UsageResponse {
        client: request.client.clone(),
        documents: usage.documents,
        entries: filtered_entries,
        overlaps,
        diagnostics,
        type_filter_matched,
        available_types: usage.available_types,
    }
}

fn filter_entries(
    entries: Vec<UsageEntry>,
    type_filter: Option<&str>,
    unused_only: bool,
    client: Option<&str>,
) -> (Vec<UsageEntry>, bool) {
    let mut matched = type_filter.is_none();
    let mut out = Vec::new();
    for mut entry in entries {
        if let Some(filter) = type_filter {
            let matches_filter = match filter.split_once('.') {
                Some((ty, member)) => entry.parent_type == ty && entry.name == member,
                None => entry.parent_type == filter,
            };
            if !matches_filter {
                continue;
            }
            matched = true;
        }
        if unused_only && entry.used {
            continue;
        }
        if let Some(name) = client {
            entry.client = Some(name.to_string());
        }
        out.push(entry);
    }
    (out, matched)
}

/// Seeds one `UsageEntry` per user-defined schema coordinate.
fn seed_schema_entries(
    schema: &SchemaIndex,
) -> (Vec<UsageEntry>, HashMap<(String, String), usize>, Vec<String>) {
    let enum_deprecations = collect_enum_deprecations(schema);
    let user_sdl_len = SourceText::new(&schema.sdl).utf16_len();

    let mut entries = Vec::new();
    let mut available_types = Vec::new();

    for ty in &schema.types {
        if ty.name.starts_with("__") {
            continue;
        }
        if let Some(loc) = ty.loc {
            if !schema.sdl.is_empty() && loc.start >= user_sdl_len {
                continue;
            }
        }
        let parent_kind = match ty.kind {
            SchemaTypeKind::Scalar => continue,
            SchemaTypeKind::Object => UsageTypeKind::Object,
            SchemaTypeKind::Interface => UsageTypeKind::Interface,
            SchemaTypeKind::Union => UsageTypeKind::Union,
            SchemaTypeKind::Enum => UsageTypeKind::Enum,
            SchemaTypeKind::InputObject => UsageTypeKind::Input,
        };

        available_types.push(ty.name.clone());

        match ty.kind {
            SchemaTypeKind::Object | SchemaTypeKind::Interface | SchemaTypeKind::InputObject => {
                let member_kind = if ty.kind == SchemaTypeKind::InputObject {
                    UsageMemberKind::InputField
                } else {
                    UsageMemberKind::Field
                };
                for field in &ty.fields {
                    let reason = deprecation_reason(&field.directives);
                    entries.push(UsageEntry {
                        coordinate: format!("{}.{}", ty.name, field.name),
                        parent_type: ty.name.clone(),
                        parent_kind,
                        name: field.name.clone(),
                        member_kind,
                        type_name: type_ref_string(&field.type_node),
                        deprecated: reason.is_some(),
                        deprecation_reason: reason,
                        used: false,
                        aliases: Vec::new(),
                        operations: Vec::new(),
                        sites: Vec::new(),
                        client: None,
                    });
                }
            }
            SchemaTypeKind::Enum => {
                for value in &ty.enum_values {
                    let reason = enum_deprecations
                        .get(&(ty.name.clone(), value.clone()))
                        .cloned();
                    entries.push(UsageEntry {
                        coordinate: format!("{}.{value}", ty.name),
                        parent_type: ty.name.clone(),
                        parent_kind,
                        name: value.clone(),
                        member_kind: UsageMemberKind::EnumValue,
                        type_name: ty.name.clone(),
                        deprecated: reason.is_some(),
                        deprecation_reason: reason,
                        used: false,
                        aliases: Vec::new(),
                        operations: Vec::new(),
                        sites: Vec::new(),
                        client: None,
                    });
                }
            }
            SchemaTypeKind::Union => {
                for member in &ty.union_types {
                    entries.push(UsageEntry {
                        coordinate: format!("{}.{member}", ty.name),
                        parent_type: ty.name.clone(),
                        parent_kind,
                        name: member.clone(),
                        member_kind: UsageMemberKind::UnionMember,
                        type_name: member.clone(),
                        deprecated: false,
                        deprecation_reason: None,
                        used: false,
                        aliases: Vec::new(),
                        operations: Vec::new(),
                        sites: Vec::new(),
                        client: None,
                    });
                }
            }
            SchemaTypeKind::Scalar => {}
        }
    }

    entries.sort_by(|a, b| {
        compare_names(&a.parent_type, &b.parent_type).then_with(|| compare_names(&a.name, &b.name))
    });
    available_types.sort_by(|a, b| compare_names(a, b));

    let mut lookup = HashMap::with_capacity(entries.len());
    for (idx, entry) in entries.iter().enumerate() {
        lookup.insert((entry.parent_type.clone(), entry.name.clone()), idx);
    }

    (entries, lookup, available_types)
}

fn collect_directive_arguments(schema: &SchemaIndex) -> HashMap<(String, String), TypeNode> {
    let mut map = HashMap::new();
    for def in &schema.document.definitions {
        if let TypeSystemDefinition::Directive(dir) = def {
            for arg in &dir.arguments {
                map.insert(
                    (dir.name.value.clone(), arg.name.value.clone()),
                    arg.type_node.clone(),
                );
            }
        }
    }
    map
}

pub(crate) fn collect_enum_deprecations(schema: &SchemaIndex) -> HashMap<(String, String), String> {
    let mut map = HashMap::new();
    for def in &schema.document.definitions {
        if let TypeSystemDefinition::Type(TypeDefinition::Enum(enum_def)) = def {
            for val in &enum_def.values {
                if let Some(reason) = deprecation_reason(&val.directives) {
                    map.insert((enum_def.name.value.clone(), val.name.value.clone()), reason);
                }
            }
        }
    }
    map
}

pub(crate) fn compute_fragment_operations(
    authored_docs: &[&RawDocument],
    index: &DocumentIndex,
) -> HashMap<String, Vec<String>> {
    let mut direct_ops: HashMap<String, BTreeSet<String>> = HashMap::new();
    let mut authored_fragments: HashSet<String> = HashSet::new();

    for doc in authored_docs {
        match doc.ast.definitions.first() {
            Some(Definition::Operation(op)) => {
                for frag in collect_spread_names(&op.selection_set) {
                    direct_ops.entry(frag).or_default().insert(doc.name.clone());
                }
            }
            Some(Definition::Fragment(frag)) => {
                authored_fragments.insert(frag.name.value.clone());
            }
            _ => {}
        }
    }

    let mut reverse_spreads: HashMap<String, Vec<String>> = HashMap::new();
    for (from, targets) in &index.spread_graph {
        if !authored_fragments.contains(from) {
            continue;
        }
        for target in targets {
            reverse_spreads
                .entry(target.clone())
                .or_default()
                .push(from.clone());
        }
    }

    let mut result = HashMap::new();
    for frag in &authored_fragments {
        let mut ops = BTreeSet::new();
        let mut visited = HashSet::new();
        let mut queue = VecDeque::new();
        visited.insert(frag.clone());
        queue.push_back(frag.clone());
        while let Some(current) = queue.pop_front() {
            if let Some(direct) = direct_ops.get(&current) {
                for op in direct {
                    ops.insert(op.clone());
                }
            }
            if let Some(parents) = reverse_spreads.get(&current) {
                for parent in parents {
                    if visited.insert(parent.clone()) {
                        queue.push_back(parent.clone());
                    }
                }
            }
        }
        result.insert(frag.clone(), ops.into_iter().collect());
    }
    result
}

struct UsageCollector<'a> {
    schema: &'a SchemaIndex,
    documents: &'a [RawDocument],
    index: &'a DocumentIndex,
    directive_args: &'a HashMap<(String, String), TypeNode>,
    entries: &'a mut [UsageEntry],
    lookup: &'a HashMap<(String, String), usize>,
    fragment_spreads: &'a mut BTreeMap<String, Vec<ReferenceSpan>>,
    type_references: &'a mut BTreeMap<String, Vec<ReferenceSpan>>,
    current_line_index: Vec<Offset>,
}

impl<'a> UsageCollector<'a> {
    fn span_of(&self, doc: &RawDocument, loc: Option<Loc>) -> (SourceLocation, u32, u32) {
        let start_local = loc.map(|l| l.start).unwrap_or(0);
        let end_local = loc.map(|l| l.end).unwrap_or(start_local);
        let start_file = file_offset_of(doc, start_local);
        let end_file = file_offset_of(doc, end_local).max(start_file);
        let start_loc = location_at_indexed(
            &self.current_line_index,
            doc.source.utf16_len(),
            &doc.relative_path,
            start_file,
            1,
        );
        let end_loc = location_at_indexed(
            &self.current_line_index,
            doc.source.utf16_len(),
            &doc.relative_path,
            end_file,
            1,
        );
        (start_loc, end_loc.line, end_loc.column)
    }

    fn record_fragment_spread(&mut self, name: &str, doc: &RawDocument, loc: Option<Loc>) {
        let (start_loc, end_line, end_column) = self.span_of(doc, loc);
        self.fragment_spreads
            .entry(name.to_string())
            .or_default()
            .push(ReferenceSpan {
                document: doc.name.clone(),
                file: start_loc.file,
                line: start_loc.line,
                column: start_loc.column,
                end_line,
                end_column,
            });
    }

    fn record_type_reference(&mut self, name: &str, doc: &RawDocument, loc: Option<Loc>) {
        let (start_loc, end_line, end_column) = self.span_of(doc, loc);
        self.type_references
            .entry(name.to_string())
            .or_default()
            .push(ReferenceSpan {
                document: doc.name.clone(),
                file: start_loc.file,
                line: start_loc.line,
                column: start_loc.column,
                end_line,
                end_column,
            });
    }

    fn walk_directives(
        &mut self,
        doc: &RawDocument,
        directives: &[Directive],
        operations: &[String],
    ) {
        for directive in directives {
            for arg in &directive.arguments {
                if let Some(arg_type) = self
                    .directive_args
                    .get(&(directive.name.value.clone(), arg.name.value.clone()))
                {
                    let arg_type = arg_type.clone();
                    self.walk_value(doc, &arg.value, &arg_type, operations);
                }
            }
        }
    }

    fn record(
        &mut self,
        parent_type: &str,
        member: &str,
        doc: &RawDocument,
        loc: Option<Loc>,
        alias: Option<String>,
        operations: &[String],
    ) {
        let Some(&idx) = self.lookup.get(&(parent_type.to_string(), member.to_string())) else {
            return;
        };
        let (where_, end_line, end_column) = self.span_of(doc, loc);
        self.entries[idx].sites.push(UsageSite {
            document: doc.name.clone(),
            kind: doc.kind,
            file: where_.file,
            line: where_.line,
            column: where_.column,
            end_line,
            end_column,
            alias,
            operations: operations.to_vec(),
        });
    }

    fn record_union_condition(
        &mut self,
        union_type: &str,
        condition: &str,
        doc: &RawDocument,
        loc: Option<crate::graphql::ast::Loc>,
        operations: &[String],
    ) {
        let Some(ty) = self.schema.named_type(union_type) else {
            return;
        };
        if ty.kind != SchemaTypeKind::Union {
            return;
        }
        if ty.union_types.iter().any(|member| member == condition) {
            self.record(union_type, condition, doc, loc, None, operations);
            return;
        }
        if self.schema.type_kind(condition) == Some(SchemaTypeKind::Interface) {
            let matching: Vec<String> = ty
                .union_types
                .iter()
                .filter(|member| self.schema.interfaces_of(member).iter().any(|i| i == condition))
                .cloned()
                .collect();
            for member in matching {
                self.record(union_type, &member, doc, loc, None, operations);
            }
        }
    }

    fn walk_selection_set(
        &mut self,
        doc: &RawDocument,
        parent_type: &str,
        selection_set: &SelectionSet,
        operations: &[String],
    ) {
        for selection in &selection_set.selections {
            match selection {
                Selection::Field(field) => {
                    self.walk_directives(doc, &field.directives, operations);
                    let field_name = field.name.value.as_str();
                    if field_name.starts_with("__") {
                        continue;
                    }
                    let alias = field.alias.as_ref().map(|name| name.value.clone());
                    self.record(
                        parent_type,
                        field_name,
                        doc,
                        field.name.loc.or(field.loc),
                        alias,
                        operations,
                    );
                    for arg in &field.arguments {
                        if let Some(arg_type) =
                            self.schema.argument_type(parent_type, field_name, &arg.name.value)
                        {
                            let arg_type = arg_type.clone();
                            self.walk_value(doc, &arg.value, &arg_type, operations);
                        }
                    }
                    if let Some(sub) = &field.selection_set {
                        if let Some(field_type) = self.schema.field_type(parent_type, field_name) {
                            let next_parent = field_type.named_type().name.value.clone();
                            self.walk_selection_set(doc, &next_parent, sub, operations);
                        }
                    }
                }
                Selection::InlineFragment(inline) => {
                    self.walk_directives(doc, &inline.directives, operations);
                    let target = match &inline.type_condition {
                        Some(cond) => {
                            let cond_loc = cond.name.loc.or(inline.loc);
                            self.record_type_reference(&cond.name.value, doc, cond_loc);
                            self.record_union_condition(
                                parent_type,
                                &cond.name.value,
                                doc,
                                cond_loc,
                                operations,
                            );
                            cond.name.value.as_str()
                        }
                        None => parent_type,
                    };
                    self.walk_selection_set(doc, target, &inline.selection_set, operations);
                }
                Selection::FragmentSpread(spread) => {
                    self.walk_directives(doc, &spread.directives, operations);
                    let spread_loc = spread.name.loc.or(spread.loc);
                    self.record_fragment_spread(&spread.name.value, doc, spread_loc);
                    if let Some(frag_def) = self.index.fragments.get(&spread.name.value) {
                        let condition = frag_def.type_condition.clone();
                        self.record_union_condition(
                            parent_type,
                            &condition,
                            doc,
                            spread_loc,
                            operations,
                        );
                    }
                    if !spread.arguments.is_empty() {
                        if let Some(frag_node) =
                            self.index.fragment_node(self.documents, &spread.name.value)
                        {
                            for arg in &spread.arguments {
                                if let Some(var_def) = frag_node
                                    .variable_definitions
                                    .iter()
                                    .find(|v| v.variable.name.value == arg.name.value)
                                {
                                    let var_type = var_def.type_node.clone();
                                    self.walk_value(doc, &arg.value, &var_type, operations);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    fn walk_value(
        &mut self,
        doc: &RawDocument,
        value: &Value,
        expected_type: &TypeNode,
        operations: &[String],
    ) {
        match value {
            Value::ListValue { values, .. } => {
                let inner = unwrap_list_element(expected_type);
                for item in values {
                    self.walk_value(doc, item, inner, operations);
                }
            }
            Value::ObjectValue { fields, .. } => {
                let input_name = expected_type.named_type().name.value.clone();
                if self.schema.type_kind(&input_name) != Some(SchemaTypeKind::InputObject) {
                    return;
                }
                for obj_field in fields {
                    self.record(
                        &input_name,
                        &obj_field.name.value,
                        doc,
                        obj_field.name.loc.or(obj_field.loc),
                        None,
                        operations,
                    );
                    let next_type = self
                        .schema
                        .named_type(&input_name)
                        .and_then(|ty| ty.fields.iter().find(|f| f.name == obj_field.name.value))
                        .map(|f| f.type_node.clone());
                    if let Some(field_type) = next_type {
                        self.walk_value(doc, &obj_field.value, &field_type, operations);
                    }
                }
            }
            Value::EnumValue { value: enum_val, loc } => {
                let enum_name = expected_type.named_type().name.value.clone();
                if self.schema.type_kind(&enum_name) == Some(SchemaTypeKind::Enum) {
                    self.record(&enum_name, enum_val, doc, *loc, None, operations);
                }
            }
            _ => {}
        }
    }
}

fn unwrap_list_element(type_node: &TypeNode) -> &TypeNode {
    match type_node {
        TypeNode::NonNull(node) => unwrap_list_element(&node.type_node),
        TypeNode::List(node) => &node.type_node,
        TypeNode::Named(_) => type_node,
    }
}

fn finalize_reference_spans(spans: &mut Vec<ReferenceSpan>) {
    spans.sort_by(|a, b| {
        compare_names(&a.file, &b.file)
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.column.cmp(&b.column))
            .then_with(|| a.end_line.cmp(&b.end_line))
            .then_with(|| a.end_column.cmp(&b.end_column))
            .then_with(|| compare_names(&a.document, &b.document))
    });
    spans.dedup();
}

fn finalize_entry(entry: &mut UsageEntry) {
    entry.sites.sort_by(|a, b| {
        compare_names(&a.file, &b.file)
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.column.cmp(&b.column))
            .then_with(|| compare_names(&a.document, &b.document))
            .then_with(|| a.alias.cmp(&b.alias))
    });
    entry.sites.dedup();
    entry.used = !entry.sites.is_empty();

    let mut aliases = BTreeSet::new();
    let mut operations = BTreeSet::new();
    for site in &entry.sites {
        if let Some(alias) = &site.alias {
            aliases.insert(alias.clone());
        }
        for op in &site.operations {
            operations.insert(op.clone());
        }
    }
    entry.aliases = aliases.into_iter().collect();
    entry.operations = operations.into_iter().collect();
}

/// One analyzed root field selection inside a Query operation.
struct RootSelectionRecord {
    site: RootFieldSelectionSite,
    arg_values: BTreeMap<String, Value>,
}

fn compute_root_field_overlaps(
    schema: &SchemaIndex,
    authored_docs: &[&RawDocument],
    all_documents: &[RawDocument],
    index: &DocumentIndex,
) -> Vec<RootFieldOverlap> {
    let query_type = root_type_of(ArtifactKind::Query, schema);
    let mut collector = RootFieldCollector {
        query_type: &query_type,
        all_documents,
        index,
        by_field: BTreeMap::new(),
    };
    for doc in authored_docs {
        if doc.kind != ArtifactKind::Query {
            continue;
        }
        let Some(Definition::Operation(op)) = doc.ast.definitions.first() else {
            continue;
        };
        let mut visited_frags = HashSet::new();
        collector.collect(&doc.name, doc, &op.selection_set, &mut visited_frags);
    }
    let by_field = collector.by_field;

    let mut overlaps = Vec::new();
    for (field, records) in by_field {
        let mut exact_buckets: BTreeMap<String, Vec<&RootSelectionRecord>> = BTreeMap::new();
        for record in &records {
            if !record.site.has_variables {
                exact_buckets
                    .entry(record.site.args.clone())
                    .or_default()
                    .push(record);
            }
        }
        for (canonical_args, group) in exact_buckets {
            let distinct_ops: HashSet<&str> =
                group.iter().map(|r| r.site.operation.as_str()).collect();
            if distinct_ops.len() >= 2 {
                overlaps.push(RootFieldOverlap {
                    field: field.clone(),
                    equality: OverlapEquality::Exact,
                    canonical_args,
                    operations: sorted_root_sites(group.iter().map(|r| r.site.clone())),
                    client: None,
                });
            }
        }

        let n = records.len();
        let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
        for i in 0..n {
            for j in (i + 1)..n {
                if records[i].site.operation == records[j].site.operation {
                    continue;
                }
                if !(records[i].site.has_variables || records[j].site.has_variables) {
                    continue;
                }
                if root_args_compatible(&records[i], &records[j]) {
                    adj[i].push(j);
                    adj[j].push(i);
                }
            }
        }
        let mut seen = vec![false; n];
        for start in 0..n {
            if seen[start] || adj[start].is_empty() {
                continue;
            }
            let mut component = Vec::new();
            let mut queue = VecDeque::new();
            seen[start] = true;
            queue.push_back(start);
            while let Some(u) = queue.pop_front() {
                component.push(u);
                for &v in &adj[u] {
                    if !seen[v] {
                        seen[v] = true;
                        queue.push_back(v);
                    }
                }
            }
            let distinct_ops: HashSet<&str> = component
                .iter()
                .map(|&idx| records[idx].site.operation.as_str())
                .collect();
            if distinct_ops.len() >= 2 {
                let canonical_args = summarize_conditional_args(&component, &records);
                overlaps.push(RootFieldOverlap {
                    field: field.clone(),
                    equality: OverlapEquality::Conditional,
                    canonical_args,
                    operations: sorted_root_sites(
                        component.iter().map(|&idx| records[idx].site.clone()),
                    ),
                    client: None,
                });
            }
        }
    }

    overlaps.sort_by(|a, b| {
        compare_names(&a.field, &b.field)
            .then_with(|| a.equality.cmp(&b.equality))
            .then_with(|| compare_names(&a.canonical_args, &b.canonical_args))
    });
    overlaps
}

struct RootFieldCollector<'a> {
    query_type: &'a str,
    all_documents: &'a [RawDocument],
    index: &'a DocumentIndex,
    by_field: BTreeMap<String, Vec<RootSelectionRecord>>,
}

impl<'a> RootFieldCollector<'a> {
    fn collect(
        &mut self,
        operation_name: &str,
        source_doc: &RawDocument,
        selection_set: &SelectionSet,
        visited_frags: &mut HashSet<String>,
    ) {
        for selection in &selection_set.selections {
            match selection {
                Selection::Field(field) => {
                    if field.name.value.starts_with("__") {
                        continue;
                    }
                    let where_ = document_location(source_doc, field.name.loc.or(field.loc));
                    let (args, arg_values) = canonicalize_arguments(&field.arguments);
                    let has_variables = arg_values.values().any(value_has_variable);
                    self.by_field
                        .entry(field.name.value.clone())
                        .or_default()
                        .push(RootSelectionRecord {
                            site: RootFieldSelectionSite {
                                operation: operation_name.to_string(),
                                file: where_.file,
                                line: where_.line,
                                column: where_.column,
                                alias: field.alias.as_ref().map(|a| a.value.clone()),
                                args,
                                has_variables,
                            },
                            arg_values,
                        });
                }
                Selection::InlineFragment(inline) => {
                    let matches_query = inline
                        .type_condition
                        .as_ref()
                        .is_none_or(|cond| cond.name.value == self.query_type);
                    if matches_query {
                        self.collect(
                            operation_name,
                            source_doc,
                            &inline.selection_set,
                            visited_frags,
                        );
                    }
                }
                Selection::FragmentSpread(spread) => {
                    if !visited_frags.insert(spread.name.value.clone()) {
                        continue;
                    }
                    if let Some(entry) = self.index.fragments.get(&spread.name.value) {
                        if entry.type_condition == self.query_type {
                            if let Some(frag_doc) = self.all_documents.get(entry.document) {
                                if let Some(Definition::Fragment(frag_node)) =
                                    frag_doc.ast.definitions.get(entry.definition)
                                {
                                    self.collect(
                                        operation_name,
                                        frag_doc,
                                        &frag_node.selection_set,
                                        visited_frags,
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

fn canonicalize_arguments(arguments: &[Argument]) -> (String, BTreeMap<String, Value>) {
    let mut sorted: Vec<&Argument> = arguments.iter().collect();
    sorted.sort_by(|a, b| compare_names(&a.name.value, &b.name.value));

    let mut parts = Vec::with_capacity(sorted.len());
    let mut arg_values = BTreeMap::new();

    for arg in sorted {
        let printed = canonical_value(&arg.value);
        parts.push(format!("{}: {printed}", arg.name.value));
        arg_values.insert(arg.name.value.clone(), arg.value.clone());
    }
    (parts.join(", "), arg_values)
}

fn canonical_value(value: &Value) -> String {
    match value {
        Value::ObjectValue { fields, .. } => {
            let mut sorted: Vec<(&str, String)> = fields
                .iter()
                .map(|field| (field.name.value.as_str(), canonical_value(&field.value)))
                .collect();
            sorted.sort_by(|a, b| compare_names(a.0, b.0));
            let inner: Vec<String> = sorted
                .into_iter()
                .map(|(name, val)| format!("{name}: {val}"))
                .collect();
            format!("{{{}}}", inner.join(", "))
        }
        Value::ListValue { values, .. } => {
            let inner: Vec<String> = values.iter().map(canonical_value).collect();
            format!("[{}]", inner.join(", "))
        }
        other => print_value(other),
    }
}

fn value_has_variable(value: &Value) -> bool {
    match value {
        Value::Variable(_) => true,
        Value::ListValue { values, .. } => values.iter().any(value_has_variable),
        Value::ObjectValue { fields, .. } => fields.iter().any(|f| value_has_variable(&f.value)),
        _ => false,
    }
}

fn root_args_compatible(a: &RootSelectionRecord, b: &RootSelectionRecord) -> bool {
    let map_a: BTreeMap<&str, &Value> = a.arg_values.iter().map(|(k, v)| (k.as_str(), v)).collect();
    let map_b: BTreeMap<&str, &Value> = b.arg_values.iter().map(|(k, v)| (k.as_str(), v)).collect();
    maps_compatible(&map_a, &map_b)
}

fn maps_compatible(map_a: &BTreeMap<&str, &Value>, map_b: &BTreeMap<&str, &Value>) -> bool {
    let keys: BTreeSet<&str> = map_a.keys().chain(map_b.keys()).copied().collect();
    for key in keys {
        match (map_a.get(key), map_b.get(key)) {
            (Some(va), Some(vb)) => {
                if !values_compatible(va, vb) {
                    return false;
                }
            }
            (Some(v), None) | (None, Some(v)) => {
                if !matches!(v, Value::NullValue { .. } | Value::Variable(_)) {
                    return false;
                }
            }
            (None, None) => {}
        }
    }
    true
}

fn values_compatible(a: &Value, b: &Value) -> bool {
    if matches!(a, Value::Variable(_)) || matches!(b, Value::Variable(_)) {
        return true;
    }
    match (a, b) {
        (Value::ObjectValue { fields: fa, .. }, Value::ObjectValue { fields: fb, .. }) => {
            let map_a: BTreeMap<&str, &Value> =
                fa.iter().map(|f| (f.name.value.as_str(), &f.value)).collect();
            let map_b: BTreeMap<&str, &Value> =
                fb.iter().map(|f| (f.name.value.as_str(), &f.value)).collect();
            maps_compatible(&map_a, &map_b)
        }
        (Value::ListValue { values: la, .. }, Value::ListValue { values: lb, .. }) => {
            la.len() == lb.len()
                && la
                    .iter()
                    .zip(lb.iter())
                    .all(|(va, vb)| values_compatible(va, vb))
        }
        _ => canonical_value(a) == canonical_value(b),
    }
}

fn summarize_conditional_args(indices: &[usize], records: &[RootSelectionRecord]) -> String {
    let mut arg_names = BTreeSet::new();
    for &idx in indices {
        for key in records[idx].arg_values.keys() {
            arg_names.insert(key.clone());
        }
    }
    if arg_names.is_empty() {
        return String::new();
    }
    let mut parts = Vec::new();
    for name in arg_names {
        let mut literals = BTreeSet::new();
        let mut any_var_or_missing = false;
        for &idx in indices {
            match records[idx].arg_values.get(&name) {
                Some(val) if !value_has_variable(val) => {
                    literals.insert(canonical_value(val));
                }
                _ => {
                    any_var_or_missing = true;
                }
            }
        }
        if !any_var_or_missing && literals.len() == 1 {
            let val = literals.into_iter().next().unwrap();
            parts.push(format!("{name}: {val}"));
        } else {
            parts.push(format!("{name}: <variable>"));
        }
    }
    parts.join(", ")
}

fn sorted_root_sites(
    iter: impl IntoIterator<Item = RootFieldSelectionSite>,
) -> Vec<RootFieldSelectionSite> {
    let mut sites: Vec<RootFieldSelectionSite> = iter.into_iter().collect();
    sites.sort_by(|a, b| {
        compare_names(&a.operation, &b.operation)
            .then_with(|| compare_names(&a.file, &b.file))
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.column.cmp(&b.column))
    });
    sites.dedup();
    sites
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

    fn base_config() -> RustConfig {
        let mut cfg = RustConfig::default();
        cfg.project_dir = "/project".to_string();
        cfg.include = vec!["src/**/*.{gql,vue,ts}".to_string()];
        cfg.fragment_ownership = "off".to_string();
        cfg
    }

    fn build_from_sources(sdl: &str, files: Vec<SourceFile>, include_overlaps: bool) -> UsageIndex {
        let cfg = base_config();
        let schema = build_schema_index(sdl, &SchemaIndexOptions::from_config(&cfg), "schema.graphql")
            .expect("schema");
        let extracted = extract_project(&cfg, &files);
        let prepared = prepare_project(&cfg, &schema, &extracted.documents);
        UsageIndex::build(&schema, &extracted.documents, &prepared.index, include_overlaps)
    }

    const TEST_SCHEMA: &str = r#"
interface Node {
  id: ID!
  nodeLabel: String
}

type Query {
  species(id: Int!): Species
  search(filter: SearchFilter): [SearchResult!]!
  favorites: [Species!]!
  node(id: ID!): Node
}

type Species implements Node {
  id: ID!
  nodeLabel: String
  name: String!
  oldName: String @deprecated(reason: "Use name.")
  unusedField: String
}

type Trainer implements Node {
  id: ID!
  nodeLabel: String
  badgeCount: Int!
}

union SearchResult = Species | Trainer

enum Region {
  KANTO
  JOHTO @deprecated(reason: "Legacy")
  HOENN
}

input SearchFilter {
  region: Region
  query: String
  unusedInput: Boolean
}
"#;

    #[test]
    fn indexes_objects_interfaces_unions_enums_inputs_aliases_and_transitive_ops() {
        let index = build_from_sources(
            TEST_SCHEMA,
            vec![
                source(
                    "src/Frag.gql",
                    "fragment SpeciesCard on Species {\n  displayName: name\n  oldName\n}\n",
                ),
                source(
                    "src/Page.gql",
                    "query GetSpecies {\n  species(id: 1) {\n    ...SpeciesCard\n  }\n  search(filter: { region: KANTO, query: \"pika\" }) {\n    ... on Species {\n      name\n    }\n  }\n  node(id: \"1\") {\n    nodeLabel\n  }\n}\n",
                ),
            ],
            false,
        );

        assert_eq!(index.documents, 2);
        let find = |coord: &str| {
            index
                .entries
                .iter()
                .find(|e| e.coordinate == coord)
                .unwrap_or_else(|| panic!("missing {coord}"))
        };

        let species_name = find("Species.name");
        assert!(species_name.used);
        assert_eq!(species_name.aliases, vec!["displayName"]);
        assert_eq!(species_name.operations, vec!["GetSpecies"]);
        assert_eq!(species_name.sites.len(), 2);
        assert_eq!(species_name.sites[0].document, "SpeciesCard");
        assert_eq!(species_name.sites[0].alias.as_deref(), Some("displayName"));
        assert_eq!(species_name.sites[0].operations, vec!["GetSpecies"]);

        let species_id = find("Species.id");
        assert!(!species_id.used, "compiler-injected key id must not count as authored usage");

        let species_old = find("Species.oldName");
        assert!(species_old.used);
        assert!(species_old.deprecated);
        assert_eq!(species_old.deprecation_reason.as_deref(), Some("Use name."));

        assert!(!find("Species.unusedField").used);

        let node_label = find("Node.nodeLabel");
        assert!(node_label.used);
        assert_eq!(node_label.parent_kind, UsageTypeKind::Interface);

        let union_species = find("SearchResult.Species");
        assert!(union_species.used);
        assert_eq!(union_species.member_kind, UsageMemberKind::UnionMember);
        assert!(!find("SearchResult.Trainer").used);

        let region_kanto = find("Region.KANTO");
        assert!(region_kanto.used);
        assert_eq!(region_kanto.member_kind, UsageMemberKind::EnumValue);
        let region_johto = find("Region.JOHTO");
        assert!(!region_johto.used);
        assert!(region_johto.deprecated);
        assert_eq!(region_johto.deprecation_reason.as_deref(), Some("Legacy"));

        let filter_region = find("SearchFilter.region");
        assert!(filter_region.used);
        assert_eq!(filter_region.member_kind, UsageMemberKind::InputField);
        assert!(!find("SearchFilter.unusedInput").used);
    }

    #[test]
    fn reports_overlaps_with_canonicalized_args_and_conditional_variables() {
        let index = build_from_sources(
            TEST_SCHEMA,
            vec![
                source("src/A.gql", "query A { favorites { name } species(id: 1) { name } }\n"),
                source("src/B.gql", "query B { favorites { name } species(id: 2) { name } }\n"),
                source("src/C.gql", "query C($id: Int!) { species(id: $id) { name } }\n"),
                source(
                    "src/D.gql",
                    "query D { search(filter: { query: \"a\", region: KANTO }) { ... on Species { name } } }\n",
                ),
                source(
                    "src/E.gql",
                    "query E { search(filter: { region: KANTO, query: \"a\" }) { ... on Species { name } } }\n",
                ),
            ],
            true,
        );

        let fav = index
            .overlaps
            .iter()
            .find(|o| o.field == "favorites")
            .expect("favorites overlap");
        assert_eq!(fav.equality, OverlapEquality::Exact);
        assert_eq!(fav.canonical_args, "");
        assert_eq!(fav.operations.len(), 2);

        let search = index
            .overlaps
            .iter()
            .find(|o| o.field == "search")
            .expect("canonicalized object args overlap");
        assert_eq!(search.equality, OverlapEquality::Exact);
        assert_eq!(search.canonical_args, "filter: {query: \"a\", region: KANTO}");

        assert!(
            index
                .overlaps
                .iter()
                .all(|o| !(o.field == "species" && o.equality == OverlapEquality::Exact)),
            "species(id: 1) vs species(id: 2) must not be exact overlap"
        );

        let species_cond = index
            .overlaps
            .iter()
            .find(|o| o.field == "species" && o.equality == OverlapEquality::Conditional)
            .expect("species with $id overlaps conditionally");
        assert_eq!(species_cond.canonical_args, "id: <variable>");
        assert_eq!(species_cond.operations.len(), 3);
    }

    #[test]
    fn composed_documents_are_excluded_from_usage_index() {
        let cfg = base_config();
        let schema = build_schema_index(
            TEST_SCHEMA,
            &SchemaIndexOptions::from_config(&cfg),
            "schema.graphql",
        )
        .expect("schema");
        let extracted = extract_project(
            &cfg,
            &[source("src/A.gql", "query A { favorites { name } }\n")],
        );
        let mut docs = extracted.documents;
        let mut composed = docs[0].clone();
        composed.name = "Route__index".to_string();
        composed.surface = DocumentSurface::Composed;
        docs.push(composed);

        let prepared = prepare_project(&cfg, &schema, &docs);
        let index = UsageIndex::build(&schema, &docs, &prepared.index, false);
        assert_eq!(index.documents, 1);
        assert!(index.overlaps.is_empty(), "overlaps skipped when not requested");
        let entry = index
            .entries
            .iter()
            .find(|e| e.coordinate == "Species.name")
            .expect("Species.name");
        assert_eq!(entry.operations, vec!["A"]);
        assert_eq!(entry.sites.len(), 1);
    }

    #[test]
    fn tracks_directive_arguments_multi_hop_fragments_and_rejects_incompatible_nested_object_overlaps() {
        let schema_sdl = format!("directive @regionTag(region: Region!) on FIELD\n{TEST_SCHEMA}");
        let index = build_from_sources(
            &schema_sdl,
            vec![
                source("src/Inner.gql", "fragment Inner on Species { name @regionTag(region: HOENN) }\n"),
                source("src/Outer.gql", "fragment Outer on Species { ...Inner }\n"),
                source(
                    "src/Q1.gql",
                    "query Q1($q: String) { species(id: 1) { ...Outer } search(filter: { region: KANTO, query: $q }) { ... on Species { name } } }\n",
                ),
                source(
                    "src/Q2.gql",
                    "query Q2($q: String) { search(filter: { region: JOHTO, query: $q }) { ... on Species { name } } }\n",
                ),
            ],
            true,
        );

        let hoenn = index
            .entries
            .iter()
            .find(|e| e.coordinate == "Region.HOENN")
            .expect("Region.HOENN");
        assert!(hoenn.used, "enum literal inside custom directive must be indexed");
        assert_eq!(hoenn.operations, vec!["Q1"], "multi-hop fragment reaches Q1");

        assert!(
            index.overlaps.iter().all(|o| o.field != "search"),
            "filter with conflicting literal region KANTO vs JOHTO must not overlap despite variable query: {:?}",
            index.overlaps
        );
    }
}
