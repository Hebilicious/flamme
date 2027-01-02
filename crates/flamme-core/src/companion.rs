//! Fragment pagination documents (research §3).
//!
//! A fragment that owns a `@paginate` field cannot page itself: a fragment has no
//! request of its own. Houdini therefore generates two things for it
//! (`packages/houdini-core/plugin/lists/paginationDocuments.go:566-713, 856-864`):
//!
//! - an internal clone of the fragment, `<FragmentName>_paginated`, whose paginated
//!   field carries the page arguments as the canonical page **variables**; and
//! - a companion **query**, `<FragmentName>_Pagination_Query`, that re-resolves the
//!   fragment's owner record by key (`node(id: $id) { ... on T { ... } }` for a
//!   `Node` type) and spreads the clone, so that query is what a page request sends.
//!
//! The clone is `internal`: it gets no artifact of its own, and its printed text is
//! folded into the companion's `raw`. The companion's `refetch.path` drops its first
//! element, because the fragment's own data has no wrapper field
//! (`documents/artifacts/selection.go:366-375`).
//!
//! The companion is generated for every fragment with a `@paginate` field, spread or
//! not, and its name depends only on the fragment's name, so several spreads of one
//! fragment share one companion.

use crate::config::RustConfig;
use crate::contract::{ArtifactKind, RefetchTargetSpec};
use crate::diagnostics::{Diagnostic, DiagnosticInput, Severity, SourceLocation};
use crate::extract::{DocumentSurface, RawDocument};
use crate::graphql::ast::{
    Argument, Definition, Field, FragmentDefinition, Name, Selection, SelectionSet, TypeNode,
    Value, Variable,
};
use crate::graphql::print_value;
use crate::ir::{print_companion_clone, PaginatedField};
use crate::offsets::{Offset, SourceText};
use crate::paginate::{
    is_page_argument, schema_page_argument_type, CURSOR_ARGUMENTS, OFFSET_ARGUMENTS,
};
use crate::schema::{type_ref_string, SchemaIndex};
use crate::validate::{DocumentIndex, FragmentDefinition as IndexedFragment};

/// The companion query's name suffix (`graphql.PaginationQuerySuffix`).
pub const PAGINATION_QUERY_SUFFIX: &str = "_Pagination_Query";

/// The refetch companion query's default name suffix.
pub const REFETCH_QUERY_SUFFIX: &str = "_Refetch_Query";

/// The internal clone's name suffix.
pub const PAGINATED_SUFFIX: &str = "_paginated";

/// The internal refetch clone's name suffix (used when a fragment declares arguments).
pub const REFETCH_CLONE_SUFFIX: &str = "_refetch";

/// The wrapper field a non-operation type condition is resolved through.
pub const NODE_FIELD: &str = "node";

/// The batched wrapper field a schema may expose alongside `node(id:)`.
pub const NODES_FIELD: &str = "nodes";

/// One synthesized companion: the fragment it belongs to, the clone's name and the
/// query document itself.
#[derive(Clone)]
pub struct Companion {
    /// The fragment whose `@paginate` field the companion pages.
    pub fragment: String,
    /// The internal clone's name (`<fragment>_paginated`).
    pub clone: String,
    /// Target metadata describing how the companion resolves the owner record.
    pub target: RefetchTargetSpec,
    /// The companion query document.
    pub document: RawDocument,
}

/// One synthesized refetch companion for a `Node` (or `resolveQuery`) fragment.
#[derive(Clone)]
pub struct RefetchCompanion {
    /// The fragment whose owner record this companion refetches.
    pub fragment: String,
    /// Target metadata for batched missing-field recovery and refetching.
    pub target: RefetchTargetSpec,
    /// The companion query document (`<Fragment>_Refetch_Query` or `@refetchable(queryName:)`).
    pub document: RawDocument,
}

/// What one companion pass produced: pagination companions, refetch companions, the
/// index extended with their clones, and every companion document in generation order.
pub struct CompanionSet {
    /// One entry per paginated fragment.
    pub companions: Vec<Companion>,
    /// One entry per eligible `Node` / refetchable fragment.
    pub refetch_companions: Vec<RefetchCompanion>,
    /// The project index plus one fragment entry per clone.
    pub index: DocumentIndex,
    /// All synthesized companion documents (pagination + refetch).
    pub documents: Vec<RawDocument>,
}

/// Builds one companion per fragment that owns a `@paginate` field.
pub fn build_companions(
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
    config: &RustConfig,
    diagnostics: &mut Vec<Diagnostic>,
) -> CompanionSet {
    let mut companions: Vec<Companion> = Vec::new();
    let mut refetch_companions: Vec<RefetchCompanion> = Vec::new();
    let mut extended = index.clone();
    let mut generated: Vec<RawDocument> = Vec::new();
    let mut used_names: std::collections::HashSet<String> =
        documents.iter().map(|doc| doc.name.clone()).collect();
    let list_fragments = crate::ir::list_fragment_names(extended.lists.keys().into_iter());
    for document in documents {
        if document.kind != ArtifactKind::Fragment {
            continue;
        }
        let Some(Definition::Fragment(node)) = document.ast.definitions.first() else {
            continue;
        };
        let condition = node.type_condition.name.value.clone();
        let entity = resolve_entity(schema, config, &condition);
        let declared = crate::fragment_arguments::declared_arguments(node).unwrap_or_default();

        let pagination = paginated_fields(schema, config, node);
        if !pagination.fields.is_empty() {
            let Some(entity) = entity.as_ref() else {
                diagnostics.push(companion_unresolvable(document, &condition, node, "@paginate"));
                continue;
            };
            let clone = format!("{}{PAGINATED_SUFFIX}", node.name.value);
            let companion_name = format!("{}{PAGINATION_QUERY_SUFFIX}", node.name.value);
            let clone_node = clone_definition(node, &clone, &pagination.fields);
            let clone_text =
                print_companion_clone(&clone_node, schema, &pagination.specs, &list_fragments);
            let reserved: Vec<&str> = std::iter::once(entity.arg_name.as_str())
                .chain(
                    pagination
                        .fields
                        .iter()
                        .flat_map(|entry| page_variable_names(entry.method).iter().copied()),
                )
                .collect();
            let clashes: Vec<&crate::fragment_arguments::DeclaredArgument> = declared
                .iter()
                .filter(|argument| reserved.contains(&argument.name.as_str()))
                .collect();
            if !clashes.is_empty() {
                for argument in clashes {
                    diagnostics.push(
                        DiagnosticInput::error(
                            "FLM1059",
                            format!(
                                "Variable \"${}\" of fragment \"{}\" is also a variable of its pagination companion \"{companion_name}\" (the owner's key or a page argument), so a page request could not tell the two apart; rename it.",
                                argument.name, node.name.value
                            ),
                            crate::validate::document_location(document, argument.loc),
                        )
                        .build(),
                    );
                }
                continue;
            }
            let fragment_variables = format_fragment_variables(&declared);
            let raw = companion_text(
                schema,
                &companion_name,
                &clone,
                &condition,
                entity,
                &pagination,
                &fragment_variables,
                &clone_text,
            );
            let ast = match crate::graphql::parse_document(&raw) {
                Ok(ast) => ast,
                Err(error) => {
                    diagnostics.push(
                        DiagnosticInput::error(
                            "FLM2002",
                            format!(
                                "The generated pagination companion \"{companion_name}\" does not parse: {error}"
                            ),
                            SourceLocation::config(),
                        )
                        .build(),
                    );
                    continue;
                }
            };
            extended.fragments.insert(
                clone.clone(),
                IndexedFragment {
                    name: clone.clone(),
                    type_condition: condition.clone(),
                    document: documents.len() + generated.len(),
                    definition: 1,
                },
            );
            extended
                .spread_graph
                .insert(clone.clone(), spread_names(&clone_node.selection_set));
            let synthesized = RawDocument {
                name: companion_name,
                kind: ArtifactKind::Query,
                raw,
                file: document.file.clone(),
                relative_path: format!("{}{PAGINATION_QUERY_SUFFIX}", document.relative_path),
                surface: DocumentSurface::File,
                offset: 0,
                start: 0,
                end: 0 as Offset,
                source_offsets: Vec::new(),
                ast,
                source: SourceText::new(""),
            };
            used_names.insert(synthesized.name.clone());
            generated.push(synthesized.clone());
            companions.push(Companion {
                fragment: node.name.value.clone(),
                clone,
                target: entity.to_target_spec(&condition),
                document: synthesized,
            });
        }

        let refetchable_name = refetchable_query_name(node);
        if let Some(explicit_name) = &refetchable_name {
            let Some(entity) = entity.as_ref() else {
                diagnostics.push(companion_unresolvable(
                    document,
                    &condition,
                    node,
                    "@refetchable",
                ));
                continue;
            };
            let clashes: Vec<&crate::fragment_arguments::DeclaredArgument> = declared
                .iter()
                .filter(|argument| argument.name == entity.arg_name)
                .collect();
            if !clashes.is_empty() {
                for argument in clashes {
                    diagnostics.push(
                        DiagnosticInput::error(
                            "FLM1059",
                            format!(
                                "Variable \"${}\" of fragment \"{}\" is also a variable of its @refetchable companion \"{explicit_name}\" (the owner's key), so a refetch request could not tell the two apart; rename it.",
                                argument.name, node.name.value
                            ),
                            crate::validate::document_location(document, argument.loc),
                        )
                        .build(),
                    );
                }
                continue;
            }
            if used_names.contains(explicit_name) {
                diagnostics.push(
                    DiagnosticInput::error(
                        "FLM1004",
                        format!(
                            "@refetchable(queryName: \"{explicit_name}\") on fragment \"{}\" collides with an existing document name; choose a unique queryName.",
                            node.name.value
                        ),
                        SourceLocation {
                            file: document.relative_path.clone(),
                            line: 1,
                            column: 1,
                            length: 1,
                        },
                    )
                    .build(),
                );
                continue;
            }
        }

        if let Some(entity) = entity.as_ref() {
            if declared.iter().any(|arg| arg.name == entity.arg_name) {
                continue;
            }
            let companion_name = refetchable_name
                .clone()
                .unwrap_or_else(|| format!("{}{REFETCH_QUERY_SUFFIX}", node.name.value));
            if used_names.contains(&companion_name) {
                continue;
            }
            let fragment_variables = format_fragment_variables(&declared);
            let needs_clone = !declared.is_empty() || !pagination.fields.is_empty();
            let (spread_name, clone_name, clone_text, clone_node) = if !needs_clone {
                (node.name.value.clone(), None, String::new(), None)
            } else {
                let clone = format!("{}{REFETCH_CLONE_SUFFIX}", node.name.value);
                let mut cloned = node.clone();
                cloned.name = Name::synthetic(&clone);
                cloned.variable_definitions = Vec::new();
                strip_paginate_directives(&mut cloned.selection_set);
                let text = print_companion_clone(&cloned, schema, &[], &list_fragments);
                (clone.clone(), Some(clone), text, Some(cloned))
            };
            let raw = refetch_companion_text(
                &companion_name,
                &spread_name,
                &condition,
                entity,
                &fragment_variables,
                &clone_text,
            );
            let ast = match crate::graphql::parse_document(&raw) {
                Ok(ast) => ast,
                Err(error) => {
                    diagnostics.push(
                        DiagnosticInput::error(
                            "FLM2002",
                            format!(
                                "The generated refetch companion \"{companion_name}\" does not parse: {error}"
                            ),
                            SourceLocation::config(),
                        )
                        .build(),
                    );
                    continue;
                }
            };
            if let (Some(clone), Some(cloned)) = (&clone_name, &clone_node) {
                extended.fragments.insert(
                    clone.clone(),
                    IndexedFragment {
                        name: clone.clone(),
                        type_condition: condition.clone(),
                        document: documents.len() + generated.len(),
                        definition: 1,
                    },
                );
                extended
                    .spread_graph
                    .insert(clone.clone(), spread_names(&cloned.selection_set));
            }
            let synthesized = RawDocument {
                name: companion_name.clone(),
                kind: ArtifactKind::Query,
                raw,
                file: document.file.clone(),
                relative_path: format!("{}{REFETCH_QUERY_SUFFIX}", document.relative_path),
                surface: DocumentSurface::File,
                offset: 0,
                start: 0,
                end: 0 as Offset,
                source_offsets: Vec::new(),
                ast,
                source: SourceText::new(""),
            };
            used_names.insert(companion_name);
            generated.push(synthesized.clone());
            refetch_companions.push(RefetchCompanion {
                fragment: node.name.value.clone(),
                target: entity.to_target_spec(&condition),
                document: synthesized,
            });
        } else if config
            .types
            .get(&condition)
            .and_then(|type_config| type_config.resolve_query.as_ref())
            .is_some()
        {
            diagnostics.push(companion_unresolvable(
                document,
                &condition,
                node,
                "types.<T>.resolveQuery",
            ));
        }
    }

    if config.defer == "client" {
        validate_client_defer_targets(documents, index, schema, config, diagnostics);
    }

    CompanionSet {
        companions,
        refetch_companions,
        index: extended,
        documents: generated,
    }
}

/// Validates that every `@defer` spread in client mode (including transitively inside fragments)
/// targets a resolvable entity (`FLM1047`) and rejects inline `@defer` in client mode (`FLM1008`).
fn validate_client_defer_targets(
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
    config: &RustConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    fn is_active_defer(directive: &crate::graphql::ast::Directive) -> bool {
        directive.name.value == "defer"
            && !matches!(
                directive.argument("if").map(|arg| &arg.value),
                Some(Value::BooleanValue { value: false, .. })
            )
    }

    fn walk(
        owner: &RawDocument,
        selection_set: &SelectionSet,
        documents: &[RawDocument],
        index: &DocumentIndex,
        schema: &SchemaIndex,
        config: &RustConfig,
        visited: &mut std::collections::HashSet<String>,
        reported: &mut std::collections::HashSet<(String, u32)>,
        diagnostics: &mut Vec<Diagnostic>,
    ) {
        for selection in &selection_set.selections {
            match selection {
                Selection::FragmentSpread(spread) => {
                    let deferred = spread.directives.iter().any(is_active_defer);
                    if let Some(fragment) = index.fragment_node(documents, &spread.name.value) {
                        if deferred {
                            let condition = &fragment.type_condition.name.value;
                            if resolve_entity(schema, config, condition).is_none() {
                                let key =
                                    (owner.name.clone(), spread.loc.map(|l| l.start).unwrap_or(0));
                                if reported.insert(key) {
                                    diagnostics.push(companion_unresolvable(
                                        owner,
                                        condition,
                                        fragment,
                                        "client-mode @defer",
                                    ));
                                }
                            }
                        }
                        if visited.insert(fragment.name.value.clone()) {
                            walk(
                                owner,
                                &fragment.selection_set,
                                documents,
                                index,
                                schema,
                                config,
                                visited,
                                reported,
                                diagnostics,
                            );
                        }
                    }
                }
                Selection::InlineFragment(inline) => {
                    if let Some(directive) = inline.directives.iter().find(|d| is_active_defer(d)) {
                        let key = (
                            owner.name.clone(),
                            directive.loc.map(|l| l.start).unwrap_or(0),
                        );
                        if reported.insert(key) {
                            let location = directive
                                .loc
                                .map(|loc| {
                                    crate::offsets::location_at(
                                        &owner.source,
                                        &owner.relative_path,
                                        loc.start as Offset,
                                        loc.end.saturating_sub(loc.start).max(1),
                                    )
                                })
                                .unwrap_or_else(|| SourceLocation {
                                    file: owner.relative_path.clone(),
                                    line: 1,
                                    column: 1,
                                    length: 1,
                                });
                            diagnostics.push(
                                DiagnosticInput::error(
                                    "FLM1008",
                                    "Inline @defer is not supported under defer: 'client'; extract the deferred selection into a named fragment on a resolvable entity.",
                                    location,
                                )
                                .build(),
                            );
                        }
                    }
                    walk(
                        owner,
                        &inline.selection_set,
                        documents,
                        index,
                        schema,
                        config,
                        visited,
                        reported,
                        diagnostics,
                    );
                }
                Selection::Field(field) => {
                    if let Some(nested) = &field.selection_set {
                        walk(
                            owner,
                            nested,
                            documents,
                            index,
                            schema,
                            config,
                            visited,
                            reported,
                            diagnostics,
                        );
                    }
                }
            }
        }
    }
    let mut reported: std::collections::HashSet<(String, u32)> = std::collections::HashSet::new();
    for document in documents {
        let mut visited: std::collections::HashSet<String> = std::collections::HashSet::new();
        match document.ast.definitions.first() {
            Some(Definition::Operation(operation)) => {
                walk(
                    document,
                    &operation.selection_set,
                    documents,
                    index,
                    schema,
                    config,
                    &mut visited,
                    &mut reported,
                    diagnostics,
                );
            }
            Some(Definition::Fragment(fragment)) => {
                visited.insert(fragment.name.value.clone());
                walk(
                    document,
                    &fragment.selection_set,
                    documents,
                    index,
                    schema,
                    config,
                    &mut visited,
                    &mut reported,
                    diagnostics,
                );
            }
            _ => {}
        }
    }
}

fn format_fragment_variables(
    declared: &[crate::fragment_arguments::DeclaredArgument],
) -> Vec<String> {
    declared
        .iter()
        .filter_map(|argument| {
            let type_node = argument.type_node.as_ref()?;
            let default = argument
                .default
                .as_ref()
                .map(|value| format!(" = {}", print_value(value)))
                .unwrap_or_default();
            Some(format!(
                "${}: {}{default}",
                argument.name,
                type_node.to_type_string()
            ))
        })
        .collect()
}

/// The diagnostic for a fragment whose owner record cannot be re-resolved.
///
/// Shared across `@paginate`, `<Fragment>_Refetch_Query`, and client-mode `@defer`.
fn companion_unresolvable(
    document: &RawDocument,
    condition: &str,
    node: &FragmentDefinition,
    feature: &str,
) -> Diagnostic {
    DiagnosticInput {
        code: "FLM1047".into(),
        severity: Some(Severity::Error),
        message: format!(
            "Document \"{}\" uses {feature} but its type condition \"{condition}\" is invalid. It must either implement Node or have a type_configs entry with a valid resolve_query.",
            node.name.value
        ),
        location: SourceLocation {
            file: document.relative_path.clone(),
            line: 1,
            column: 1,
            length: 1,
        },
        related: None,
        hint: Some(format!(
            "make \"{condition}\" implement Node with an `id: ID!` field, or configure a valid `types.{condition}.resolveQuery` (`field`, `arg`, `key`, and optional list `batchField`/`batchArg`)"
        )),
        fix: None,
    }
    .build()
}

/// The owner type's key field and the wrapper field that resolves it.
struct Entity {
    /// The wrapper field's name (`node`).
    field: String,
    /// The owner key field read from the cache (`id`).
    key_field: String,
    /// The root query argument name (`id`).
    arg_name: String,
    /// The root query argument's GraphQL type, printed (`ID!`).
    arg_type: String,
    /// `true` when the root field returns an abstract type (`Node`) and needs `... on T`.
    inline_fragment: bool,
    /// Optional batched `nodes(ids: [ID!]!)` root field metadata.
    batch: Option<(String, String, String)>,
}

impl Entity {
    fn to_target_spec(&self, target_type: &str) -> RefetchTargetSpec {
        RefetchTargetSpec {
            field: self.field.clone(),
            key_field: self.key_field.clone(),
            arg_name: self.arg_name.clone(),
            arg_type: self.arg_type.clone(),
            target_type: target_type.to_string(),
            inline_fragment: self.inline_fragment,
            batch_field: self.batch.as_ref().map(|entry| entry.0.clone()),
            batch_arg: self.batch.as_ref().map(|entry| entry.1.clone()),
            batch_arg_type: self.batch.as_ref().map(|entry| entry.2.clone()),
        }
    }
}

/// Detects a Relay-style `Query.nodes(ids: [ID!]!): [Node]` root field for batched refetching.
fn detect_nodes_root(schema: &SchemaIndex, query_type: &str) -> Option<(String, String, String)> {
    let return_type = schema.field_type(query_type, NODES_FIELD)?;
    let is_list_return = matches!(return_type, TypeNode::List(_))
        || matches!(return_type, TypeNode::NonNull(inner) if matches!(inner.type_node.as_ref(), TypeNode::List(_)));
    if !is_list_return || return_type.named_type().name.value != "Node" {
        return None;
    }
    let query_entry = schema.named_type(query_type)?;
    let field = query_entry.fields.iter().find(|entry| entry.name == NODES_FIELD)?;
    let arg = field
        .arguments
        .iter()
        .find(|entry| entry.name == "ids")
        .or_else(|| (field.arguments.len() == 1).then(|| &field.arguments[0]))?;
    let is_list_arg = matches!(arg.type_node, TypeNode::List(_))
        || matches!(&arg.type_node, TypeNode::NonNull(inner) if matches!(inner.type_node.as_ref(), TypeNode::List(_)));
    if !is_list_arg {
        return None;
    }
    Some((
        NODES_FIELD.to_string(),
        arg.name.clone(),
        type_ref_string(&arg.type_node),
    ))
}

/// Reads `@refetchable(queryName: "...")` from a fragment definition, when present.
fn refetchable_query_name(node: &FragmentDefinition) -> Option<String> {
    let directive = node
        .directives
        .iter()
        .find(|directive| directive.name.value == "refetchable")?;
    let argument = directive.argument("queryName")?;
    match &argument.value {
        Value::StringValue { value, .. } if !value.is_empty() => Some(value.clone()),
        _ => None,
    }
}

/// Validates an explicit `resolveQuery.batchField` / `batchArg` bulk root field.
fn resolve_configured_batch(
    schema: &SchemaIndex,
    query_type: &str,
    condition: &str,
    inline_fragment: bool,
    batch_field: &str,
    batch_arg: Option<&str>,
) -> Option<(String, String, String)> {
    let return_type = schema.field_type(query_type, batch_field)?;
    let is_list_return = matches!(return_type, TypeNode::List(_))
        || matches!(return_type, TypeNode::NonNull(inner) if matches!(inner.type_node.as_ref(), TypeNode::List(_)));
    if !is_list_return {
        return None;
    }
    let return_named = return_type.named_type().name.value.as_str();
    let matches_return = if inline_fragment {
        return_named == condition
            || schema
                .possible_types_of(return_named)
                .iter()
                .any(|name| name == condition)
    } else {
        return_named == condition
    };
    if !matches_return {
        return None;
    }
    let arg_name = batch_arg.unwrap_or("ids");
    let arg_type = schema.argument_type(query_type, batch_field, arg_name)?;
    let is_list_arg = matches!(arg_type, TypeNode::List(_))
        || matches!(arg_type, TypeNode::NonNull(inner) if matches!(inner.type_node.as_ref(), TypeNode::List(_)));
    if !is_list_arg {
        return None;
    }
    Some((
        batch_field.to_string(),
        arg_name.to_string(),
        type_ref_string(arg_type),
    ))
}

/// Resolves an entity via an explicit `types.<Type>.resolveQuery` config entry.
fn resolve_configured_entity(
    schema: &SchemaIndex,
    condition: &str,
    rq: &crate::config::ResolveQueryConfig,
) -> Option<Entity> {
    let query_type = crate::ir::root_type_of(ArtifactKind::Query, schema);
    let return_type = schema.field_type(&query_type, &rq.field)?;
    let is_list_return = matches!(return_type, TypeNode::List(_))
        || matches!(return_type, TypeNode::NonNull(inner) if matches!(inner.type_node.as_ref(), TypeNode::List(_)));
    if is_list_return {
        return None;
    }
    let return_named = return_type.named_type().name.value.as_str();
    let matches_return = return_named == condition
        || schema
            .possible_types_of(return_named)
            .iter()
            .any(|name| name == condition);
    if !matches_return {
        return None;
    }
    let keys = schema.key_fields_for_type(condition);
    let key_field = match rq.key.as_deref() {
        Some(key) => key,
        None if keys.len() == 1 => keys[0].as_str(),
        None => return None,
    };
    schema.field_type(condition, key_field)?;
    let arg_name = rq.arg.as_deref().unwrap_or(key_field);
    let arg_type = schema.argument_type(&query_type, &rq.field, arg_name)?;
    let inline_fragment = return_named != condition;
    let batch = match rq.batch_field.as_deref() {
        Some(batch_field) => Some(resolve_configured_batch(
            schema,
            &query_type,
            condition,
            inline_fragment,
            batch_field,
            rq.batch_arg.as_deref(),
        )?),
        None => None,
    };
    Some(Entity {
        field: rq.field.clone(),
        key_field: key_field.to_string(),
        arg_name: arg_name.to_string(),
        arg_type: type_ref_string(arg_type),
        inline_fragment,
        batch,
    })
}

/// The entity resolution of a fragment's type condition, or `None` when the type
/// cannot be re-resolved from its keys alone.
fn resolve_entity(
    schema: &SchemaIndex,
    config: &RustConfig,
    condition: &str,
) -> Option<Entity> {
    if let Some(rq) = config
        .types
        .get(condition)
        .and_then(|type_config| type_config.resolve_query.as_ref())
    {
        return resolve_configured_entity(schema, condition, rq);
    }
    let keys = schema.key_fields_for_type(condition);
    if keys.len() != 1 {
        return None;
    }
    if !schema
        .possible_types_of("Node")
        .iter()
        .any(|name| name == condition)
    {
        return None;
    }
    let key_field = &keys[0];
    schema.field_type("Node", key_field)?;
    let query_type = crate::ir::root_type_of(ArtifactKind::Query, schema);
    schema.field_type(&query_type, NODE_FIELD)?;
    let (arg_name, arg_type) = if let Some(arg_type) =
        schema.argument_type(&query_type, NODE_FIELD, "id")
    {
        ("id".to_string(), arg_type)
    } else if let Some(arg_type) = schema.argument_type(&query_type, NODE_FIELD, key_field) {
        (key_field.clone(), arg_type)
    } else {
        let query_entry = schema.named_type(&query_type)?;
        let node_field = query_entry.fields.iter().find(|entry| entry.name == NODE_FIELD)?;
        if node_field.arguments.len() == 1 {
            let arg = &node_field.arguments[0];
            (arg.name.clone(), &arg.type_node)
        } else {
            (key_field.clone(), schema.field_type(condition, key_field)?)
        }
    };
    Some(Entity {
        field: NODE_FIELD.to_string(),
        key_field: key_field.clone(),
        arg_name,
        arg_type: type_ref_string(arg_type),
        inline_fragment: true,
        batch: detect_nodes_root(schema, &query_type),
    })
}

/// One paginated field of a fragment: its root-relative path, its strategy, and the
/// AST node the clone rewrites.
struct PaginatedInFragment<'a> {
    path: Vec<String>,
    parent_type: String,
    method: &'static str,
    node: &'a Field,
}

/// The paginated fields of a fragment, with the specs the printer needs.
struct FragmentPagination<'a> {
    fields: Vec<PaginatedInFragment<'a>>,
    specs: Vec<PaginatedField>,
}

/// Walks a fragment's own selections for `@paginate` fields.
fn paginated_fields<'a>(
    schema: &SchemaIndex,
    config: &RustConfig,
    fragment: &'a FragmentDefinition,
) -> FragmentPagination<'a> {
    let mut fields: Vec<PaginatedInFragment<'a>> = Vec::new();
    collect_paginated(
        schema,
        config,
        &fragment.selection_set,
        &fragment.type_condition.name.value,
        &mut Vec::new(),
        &mut fields,
    );
    let specs = fields
        .iter()
        .map(|entry| PaginatedField {
            path: entry.path.clone(),
            mode: paginate_mode(entry.node, config),
            method: entry.method.to_string(),
            direction: "forward".to_string(),
            parent_type: fragment.type_condition.name.value.clone(),
            page_size: page_size_of(entry.node),
            embedded: true,
        })
        .collect();
    FragmentPagination { fields, specs }
}

/// The recursive half of [`paginated_fields`].
fn collect_paginated<'a>(
    schema: &SchemaIndex,
    config: &RustConfig,
    selection_set: &'a SelectionSet,
    parent_type: &str,
    path: &mut Vec<String>,
    out: &mut Vec<PaginatedInFragment<'a>>,
) {
    for selection in &selection_set.selections {
        match selection {
            Selection::Field(field) => {
                let key = field.response_key().to_string();
                let named = schema
                    .field_type(parent_type, &field.name.value)
                    .map(|node| node.named_type().name.value.clone())
                    .unwrap_or_default();
                path.push(key);
                if field
                    .directives
                    .iter()
                    .any(|directive| directive.name.value == "paginate")
                {
                    out.push(PaginatedInFragment {
                        path: path.clone(),
                        parent_type: parent_type.to_string(),
                        method: if schema.field_type(&named, "edges").is_some() {
                            "cursor"
                        } else {
                            "offset"
                        },
                        node: field,
                    });
                }
                if let Some(nested) = &field.selection_set {
                    collect_paginated(schema, config, nested, &named, path, out);
                }
                path.pop();
            }
            Selection::InlineFragment(inline) => {
                let condition = inline
                    .type_condition
                    .as_ref()
                    .map(|condition| condition.name.value.clone())
                    .unwrap_or_else(|| parent_type.to_string());
                collect_paginated(schema, config, &inline.selection_set, &condition, path, out);
            }
            Selection::FragmentSpread(_) => {}
        }
    }
}

/// The mode a `@paginate` field resolves to.
fn paginate_mode(field: &Field, config: &RustConfig) -> String {
    field
        .directives
        .iter()
        .find(|directive| directive.name.value == "paginate")
        .and_then(|directive| directive.argument("mode"))
        .and_then(|argument| match &argument.value {
            Value::EnumValue { value, .. } => Some(value.clone()),
            _ => None,
        })
        .unwrap_or_else(|| config.default_paginate_mode.clone())
}

/// The page size a field applies: the `first`/`last`/`limit` literal, else 10.
fn page_size_of(field: &Field) -> i64 {
    for argument in &field.arguments {
        if !matches!(argument.name.value.as_str(), "first" | "last" | "limit") {
            continue;
        }
        if let Value::IntValue { value, .. } = &argument.value {
            return value.trim().parse::<i64>().unwrap_or(10);
        }
    }
    10
}

/// A copy of a fragment under a new name whose paginated fields bind the canonical
/// page variables (`paginationDocuments.go:647-672`).
fn clone_definition(
    fragment: &FragmentDefinition,
    clone: &str,
    fields: &[PaginatedInFragment<'_>],
) -> FragmentDefinition {
    let mut cloned = fragment.clone();
    cloned.name = Name::synthetic(clone);
    cloned.variable_definitions = Vec::new();
    cloned.selection_set = rewrite_selection(&fragment.selection_set, &mut Vec::new(), fields);
    cloned
}

/// Rewrites the paginated fields of a cloned selection set to bind the page variables.
fn rewrite_selection(
    selection_set: &SelectionSet,
    path: &mut Vec<String>,
    fields: &[PaginatedInFragment<'_>],
) -> SelectionSet {
    let mut rewritten = selection_set.clone();
    for selection in &mut rewritten.selections {
        match selection {
            Selection::Field(field) => {
                path.push(field.response_key().to_string());
                if let Some(entry) = fields.iter().find(|entry| entry.path == *path) {
                    field.arguments = page_arguments(entry);
                }
                if let Some(nested) = &field.selection_set {
                    field.selection_set = Some(rewrite_selection(nested, path, fields));
                }
                path.pop();
            }
            Selection::InlineFragment(inline) => {
                inline.selection_set = rewrite_selection(&inline.selection_set, path, fields);
            }
            Selection::FragmentSpread(_) => {}
        }
    }
    rewritten
}

/// A paginated field's arguments with the page arguments bound to the canonical
/// page variables; every other argument is untouched.
fn page_arguments(entry: &PaginatedInFragment<'_>) -> Vec<Argument> {
    let mut arguments: Vec<Argument> = entry
        .node
        .arguments
        .iter()
        .filter(|argument| !is_page_argument(&argument.name.value, entry.method))
        .cloned()
        .collect();
    for name in page_variable_names(entry.method) {
        arguments.push(Argument {
            name: Name::synthetic(*name),
            value: Value::Variable(Variable {
                name: Name::synthetic(*name),
                loc: None,
            }),
            loc: None,
        });
    }
    arguments
}

/// Prints a companion wrapper query (`query <name>(...) { <field>(...) { ... } }`) with an
/// optional appended internal clone fragment.
fn wrapper_companion_text(
    name: &str,
    spread: &str,
    condition: &str,
    entity: &Entity,
    extra_variables: &[String],
    clone_text: &str,
) -> String {
    let mut variables = vec![format!("${}: {}", entity.arg_name, entity.arg_type)];
    variables.extend(extra_variables.iter().cloned());
    let body = if entity.inline_fragment {
        format!(
            "\t{}({}: ${}) {{\n\t\t... on {condition} {{\n\t\t\t...{spread} @mask_disable\n\t\t}}\n\t}}",
            entity.field, entity.arg_name, entity.arg_name
        )
    } else {
        format!(
            "\t{}({}: ${}) {{\n\t\t...{spread} @mask_disable\n\t}}",
            entity.field, entity.arg_name, entity.arg_name
        )
    };
    if clone_text.is_empty() {
        format!("query {name}({}) {{\n{body}\n}}\n", variables.join(", "))
    } else {
        format!(
            "query {name}({}) {{\n{body}\n}}\n\n{clone_text}\n",
            variables.join(", ")
        )
    }
}

/// The companion's text: the wrapper query plus the internal clone.
fn companion_text(
    schema: &SchemaIndex,
    name: &str,
    clone: &str,
    condition: &str,
    entity: &Entity,
    pagination: &FragmentPagination<'_>,
    fragment_variables: &[String],
    clone_text: &str,
) -> String {
    let mut extra = fragment_variables.to_vec();
    for entry in &pagination.fields {
        for variable in page_variable_names(entry.method) {
            extra.push(format!(
                "${variable}: {}{}",
                schema_page_argument_type(
                    schema,
                    &entry.parent_type,
                    &entry.node.name.value,
                    variable
                ),
                page_default(entry, variable)
            ));
        }
    }
    wrapper_companion_text(name, clone, condition, entity, &extra, clone_text)
}

/// The refetch companion's query text (with optional internal clone when needed).
fn refetch_companion_text(
    name: &str,
    spread: &str,
    condition: &str,
    entity: &Entity,
    fragment_variables: &[String],
    clone_text: &str,
) -> String {
    wrapper_companion_text(name, spread, condition, entity, fragment_variables, clone_text)
}

/// The `keyRaw` of the paginated field one document reads, following its `refetch.path`.
pub fn paginated_field_key(document: &crate::contract::IrDocument) -> Option<String> {
    let path = document
        .refetch
        .as_ref()
        .map(|refetch| refetch.path.clone())?;
    let mut selection = &document.selection;
    let mut spec = None;
    for (index, name) in path.iter().enumerate() {
        let field = selection.fields.get(name)?;
        if index == path.len() - 1 {
            spec = Some(field);
            break;
        }
        selection = field.selection.as_ref()?;
    }
    spec.map(|field| field.key_raw.clone())
}

/// Overrides the `keyRaw` of the paginated field at `path` (a document's own
/// `paginated` entry), so a companion writes the key the fragment reads.
pub fn set_paginated_field_key(
    document: &mut crate::contract::IrDocument,
    path: &[String],
    key: &str,
) {
    fn descend(selection: &mut crate::contract::SubscriptionSelection, path: &[String], key: &str) {
        let Some((name, rest)) = path.split_first() else {
            return;
        };
        let Some(field) = selection.fields.get(name).cloned() else {
            return;
        };
        let mut field = field;
        if rest.is_empty() {
            field.key_raw = key.to_string();
            selection.fields.insert(name.clone(), field);
            return;
        }
        if let Some(nested) = field.selection.as_mut() {
            descend(nested, rest, key);
        }
        if let Some(branches) = field.abstract_fields.as_mut() {
            let names: Vec<String> =
                branches.keys().into_iter().map(str::to_string).collect();
            for branch_name in names {
                let mut branch = branches.get(&branch_name).cloned().unwrap_or_default();
                descend(&mut branch, rest, key);
                branches.insert(branch_name, branch);
            }
        }
        selection.fields.insert(name.clone(), field);
    }
    descend(&mut document.selection, path, key);
}

/// The page variables a strategy uses, in the runtime's canonical order.
fn page_variable_names(method: &str) -> &'static [&'static str] {
    if method == "offset" {
        OFFSET_ARGUMENTS
    } else {
        CURSOR_ARGUMENTS
    }
}

/// The literal default of one page variable, when the fragment's field applies one.
fn page_default(entry: &PaginatedInFragment<'_>, name: &str) -> String {
    let literal = entry
        .node
        .arguments
        .iter()
        .find(|argument| argument.name.value == name);
    match literal.map(|argument| &argument.value) {
        Some(Value::Variable(_)) | None => String::new(),
        Some(value) => format!(" = {}", print_value(value)),
    }
}

/// Strips `@paginate` directives from a refetch clone so the refetch companion does not inject
/// cursor/offset pagination variables.
fn strip_paginate_directives(selection_set: &mut SelectionSet) {
    for selection in &mut selection_set.selections {
        match selection {
            Selection::Field(field) => {
                field.directives.retain(|d| d.name.value != "paginate");
                if let Some(nested) = &mut field.selection_set {
                    strip_paginate_directives(nested);
                }
            }
            Selection::InlineFragment(inline) => {
                strip_paginate_directives(&mut inline.selection_set);
            }
            Selection::FragmentSpread(_) => {}
        }
    }
}

/// Every fragment name spread anywhere in a selection set.
fn spread_names(selection_set: &SelectionSet) -> Vec<String> {
    let mut names = Vec::new();
    for selection in &selection_set.selections {
        match selection {
            Selection::FragmentSpread(spread) => names.push(spread.name.value.clone()),
            Selection::InlineFragment(inline) => names.extend(spread_names(&inline.selection_set)),
            Selection::Field(field) => {
                if let Some(nested) = &field.selection_set {
                    names.extend(spread_names(nested));
                }
            }
        }
    }
    names
}
