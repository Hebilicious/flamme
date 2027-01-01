//! The normalized artifact IR (`spec/spec.md` §3, §4.6).
//! Port of `packages/core/src/ir.ts`.
//!
//! One pass over a validated document produces the `selection` tree the artifact
//! literal stores, the printed `raw` string whose exact bytes the hash is taken
//! over, and the metadata the type generator needs.
//!
//! Two orderings coexist on purpose (§4.6): the artifact's maps are emitted sorted,
//! while the generated *types* follow insertion (source) order.

use std::rc::Rc;

use crate::config::RustConfig;
use crate::contract::{
    ArtifactKind, CachePolicy, DeferredSpec, DirectiveSpec, FieldSpec, FragmentAliasSpec,
    FragmentSpec, GraphQLValue, InputObject, IrDocument, ListOperation, ListSpec, ListWhen,
    LoadingListSpec, LoadingSpec, PaginationSpec, RefetchSpec, SubscriptionSelection,
    WhenCondition,
};
use crate::extract::RawDocument;
use crate::fragment_arguments::{self, Aliasing, Bindings};
use crate::graphql::ast::{
    Argument, Definition, Directive, Field, FragmentDefinition, FragmentSpread,
    OperationDefinition, OperationType, Selection, SelectionSet, TypeNode, Value,
    VariableDefinition,
};
use crate::graphql::{print_type_node, print_value};
use crate::js::JsObject;
use crate::paginate::{
    CURSOR_ARGUMENTS, CursorArgumentPlan, page_argument_plan, print_key_argument,
};
use crate::schema::{SchemaIndex, SchemaTypeKind, list_depth, type_ref_string};
use crate::validate::{
    DocumentIndex, PASS_THROUGH_DIRECTIVES, directive_string_argument, find_directive,
    list_fragment_action, value_node_to_graphql_value,
};

/// The `__typename` response key.
const TYPENAME: &str = "__typename";

/// The cursor-variable bindings a `@paginate` field needs, keyed by argument name.
///
/// A binding's `value` is the literal the user wrote for that cursor argument, kept
/// as the variable's default; `None` means the document wrote no literal, which is
/// the difference between `$after: String` and `$after: String = null` in `raw` and
/// between an absent and a `null` entry in `input.defaults`.
pub type InjectedVariables = Vec<(String, CursorBinding)>;

/// One injected cursor variable.
#[derive(Clone, Debug)]
pub struct CursorBinding {
    /// The argument the variable binds to (`first`, `after`, …).
    pub argument: String,
    /// The variable's declared type.
    pub type_name: String,
    /// The value the artifact stores, when the document declared one.
    pub value: Option<GraphQLValue>,
}

/// A paginated field the IR records.
#[derive(Clone, Debug)]
pub struct PaginatedField {
    /// Field path from the artifact root.
    pub path: Vec<String>,
    /// `SinglePage` or `Infinite`.
    pub mode: String,
    /// `cursor` for a connection, `offset` for a list (Houdini's `selection.go:1099-1104`).
    pub method: String,
    /// `both`, `forward` or `backward`, from the schema's directional support.
    pub direction: String,
    /// The parent type name.
    pub parent_type: String,
    /// Page size.
    pub page_size: i64,
    /// `true` when the paginated field lives in a fragment rather than in the
    /// document's own selection (Houdini's `documents.kind == 'fragment'`).
    pub embedded: bool,
}

/// The mutable state one `buildIr` call threads through the walk.
struct State<'a> {
    schema: &'a SchemaIndex,
    config: &'a RustConfig,
    index: &'a DocumentIndex,
    documents: &'a [RawDocument],
    is_fragment: bool,
    /// `<selection path>.<key field>` → the type whose key field was injected there.
    injected_keys: Vec<(String, String)>,
    /// Variable name → the cursor binding. A JavaScript `Map`: the last write wins
    /// and an existing key keeps its original position.
    injected_variables: InjectedVariables,
    /// The document's variable definitions (`$first: Int = 10`), for `pageSize`.
    variable_defaults: Vec<(String, Value)>,
    paginated: Vec<PaginatedField>,
    lists: Vec<String>,
    /// Selection path → the list operations a mutation spread produced there.
    operations: Vec<(String, Vec<ListOperation>)>,
    /// The `@defer`/`@stream` targets found while walking the document (§7.13).
    deferred: Vec<DeferredSpec>,
    /// Labels already handed out, so a derived label never collides with an explicit one.
    deferred_labels: Vec<String>,
    /// Label → owning fragment name (or `""` for the operation) so distinct fragments never collide.
    deferred_label_owners: std::collections::HashMap<String, String>,
    /// `(fragment_name, source_label)` → uniquified wire label for `raw` rewriting.
    fragment_label_rewrites: std::collections::HashMap<(String, String), String>,
    /// `true` once a field marked `@optimisticKey` was built (§7.14).
    optimistic_keys: bool,
    /// The operation's own variable definitions; empty for a fragment.
    operation_variables: Vec<VariableDefinition>,
    /// The variables synthesized for fragment defaults (§7.15).
    synthesized: Vec<fragment_arguments::Synthesized>,
}

/// The walk's context, mirroring `Context` in `ir.ts`.
#[derive(Clone)]
struct Context {
    parent_type: String,
    path: Vec<String>,
    cascade: bool,
    root: bool,
    /// The GraphQL field name whose selection this is (`myEdges` aliases `edges`).
    field_name: Option<String>,
    /// Fragments currently being inlined, so a cycle cannot recurse forever.
    inlining: Vec<String>,
    /// The bindings of the fragment being inlined, in the document's own scope (§7.15).
    bindings: Option<Rc<Bindings>>,
    /// The aliasing of an aliased clone's own record, `None` below its first field.
    aliasing: Option<Rc<Aliasing>>,
}

/// Builds the IR for one validated document.
pub fn build_ir(
    document: &RawDocument,
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
    config: &RustConfig,
) -> IrDocument {
    build_ir_with_types(
        document,
        documents,
        index,
        schema,
        config,
        fragment_types(documents, index),
    )
}

pub(crate) fn fragment_types(
    documents: &[RawDocument],
    index: &DocumentIndex,
) -> Vec<(String, String)> {
    let mut fragment_types: Vec<(String, String)> = Vec::new();
    for entry in documents {
        if let Some(Definition::Fragment(node)) = entry.ast.definitions.first() {
            if index.fragments.contains_key(&node.name.value)
                && !fragment_types
                    .iter()
                    .any(|(name, _)| name == &node.name.value)
            {
                fragment_types.push((
                    node.name.value.clone(),
                    node.type_condition.name.value.clone(),
                ));
            }
        }
    }
    fragment_types
}

pub(crate) fn build_ir_with_types(
    document: &RawDocument,
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
    config: &RustConfig,
    fragment_types: Vec<(String, String)>,
) -> IrDocument {
    let definition = match document.ast.definitions.first() {
        Some(definition) => definition,
        None => panic!(
            "Document \"{}\" has no operation or fragment definition.",
            document.name
        ),
    };
    let is_fragment = matches!(definition, Definition::Fragment(_));
    let mut state = State {
        schema,
        config,
        index,
        documents,
        is_fragment,
        injected_keys: Vec::new(),
        injected_variables: Vec::new(),
        variable_defaults: definition_variable_defaults(definition),
        paginated: Vec::new(),
        lists: Vec::new(),
        operations: Vec::new(),
        deferred: Vec::new(),
        deferred_labels: Vec::new(),
        deferred_label_owners: std::collections::HashMap::new(),
        fragment_label_rewrites: std::collections::HashMap::new(),
        optimistic_keys: false,
        operation_variables: match definition {
            Definition::Operation(node) => node.variable_definitions.clone(),
            _ => Vec::new(),
        },
        synthesized: Vec::new(),
    };
    let root_type = if is_fragment {
        definition_type_condition(definition).to_string()
    } else {
        root_type_of(document.kind, schema)
    };
    let loading = document_loading(definition);
    let mut selection = state.build_selection(
        definition_selection_set(definition),
        &Context {
            parent_type: root_type.clone(),
            path: Vec::new(),
            cascade: loading == Some("global"),
            root: is_fragment,
            field_name: None,
            inlining: Vec::new(),
            bindings: None,
            aliasing: None,
        },
    );
    if is_fragment {
        selection = state.inject_keys(selection, &root_type, &[], loading == Some("global"));
    }

    let document_deferred = state.deferred.clone();
    let document_label_rewrites = state.fragment_label_rewrites.clone();

    let mut fragment_selections: Vec<(String, SubscriptionSelection)> = Vec::new();
    for name in transitive_spreads(definition, index) {
        let Some(fragment) = index.fragment_node(documents, &name) else {
            continue;
        };
        let built = state.build_selection(
            &fragment.selection_set,
            &Context {
                parent_type: fragment.type_condition.name.value.clone(),
                path: vec![name.clone()],
                cascade: false,
                root: true,
                field_name: None,
                inlining: Vec::new(),
                bindings: None,
                aliasing: None,
            },
        );
        fragment_selections.push((name, built));
    }

    let paginated = state.paginated.first().cloned();
    let has_client_defer = config.defer == "client"
        && !is_fragment
        && document_deferred
            .iter()
            .any(|spec| spec.client == Some(true));
    let has_label_rewrites = !is_fragment && !document_label_rewrites.is_empty();
    let wire_documents_owned: Option<Vec<RawDocument>> = if has_client_defer || has_label_rewrites {
        Some(
            documents
                .iter()
                .map(|doc| {
                    let mut cloned = doc.clone();
                    if let Some(Definition::Fragment(frag)) = cloned.ast.definitions.first_mut() {
                        if has_client_defer {
                            strip_client_deferred_spreads(&mut frag.selection_set);
                        }
                        if has_label_rewrites {
                            rewrite_fragment_defer_labels(
                                &frag.name.value,
                                &mut frag.selection_set,
                                &document_label_rewrites,
                            );
                        }
                    }
                    cloned
                })
                .collect(),
        )
    } else {
        None
    };
    let wire_documents = wire_documents_owned.as_deref().unwrap_or(documents);
    let mut wire: Option<Definition> = None;
    let mut client_defer_stripped_vars: Vec<String> = Vec::new();
    if has_client_defer {
        let mut cloned = definition.clone();
        if let Definition::Operation(operation) = &mut cloned {
            strip_client_deferred_spreads(&mut operation.selection_set);
        }
        wire = Some(cloned);
    }
    if config.inline_leaf_fragments
        && !is_fragment
        && state.paginated.is_empty()
        && !fragment_arguments::needs_resolution(
            wire.as_ref().unwrap_or(definition),
            wire_documents,
            index,
        )
    {
        let target = wire.get_or_insert_with(|| definition.clone());
        if let Definition::Operation(operation) = target {
            inline_leaf_fragments(
                &mut operation.selection_set,
                &root_type,
                wire_documents,
                index,
                schema,
            );
        }
    }
    if has_client_defer {
        if let Some(target) = wire.as_mut() {
            let used = collect_used_variables(target, wire_documents, index);
            if let Definition::Operation(operation) = target {
                let mut kept = Vec::with_capacity(operation.variable_definitions.len());
                for var in operation.variable_definitions.drain(..) {
                    if used.contains(&var.variable.name.value) {
                        kept.push(var);
                    } else {
                        client_defer_stripped_vars.push(var.variable.name.value);
                    }
                }
                operation.variable_definitions = kept;
            }
        }
    }
    let printed = wire.as_ref().unwrap_or(definition);
    let raw = print_raw(
        document,
        printed,
        wire_documents,
        index,
        schema,
        if state.paginated.is_empty() {
            &[]
        } else {
            &state.paginated
        },
        &state.injected_variables,
    );

    let paginated_paths: Vec<Vec<String>> = state
        .paginated
        .iter()
        .map(|entry| entry.path.clone())
        .collect();
    let is_query = document.kind == ArtifactKind::Query;
    IrDocument {
        name: document.name.clone(),
        kind: document.kind,
        hash: crate::hash::hash_document(&raw),
        raw,
        file: document.file.clone(),
        source: document.relative_path.clone(),
        root_type,
        selection,
        input: build_input(
            definition,
            schema,
            &state.injected_variables,
            &state.synthesized,
        ),
        refetch: paginated
            .as_ref()
            .map(|entry| refetch_of(entry, &document.name)),
        plugin_data: build_plugin_data(definition),
        enable_loading_state: loading.map(str::to_string),
        policy: if is_query {
            Some(policy_of(definition, config))
        } else {
            None
        },
        partial: if is_query {
            Some(partial_of(definition))
        } else if document.kind == ArtifactKind::Fragment && partial_of(definition) {
            Some(true)
        } else {
            None
        },
        paginated: paginated_paths,
        lists: state.lists.clone(),
        deferred: if document_deferred.is_empty() {
            None
        } else {
            Some(document_deferred)
        },
        pagination_companion: None,
        refetch_companion: None,
        refetch_target: None,
        client_deferred_companions: Vec::new(),
        optimistic_keys: if state.optimistic_keys {
            Some(true)
        } else {
            None
        },
        injected_keys: state.injected_keys.clone(),
        fragment_types,
        fragment_selections,
        document: document.clone(),
        strip_variables: {
            let mut stripped = if state.synthesized.is_empty() {
                Vec::new()
            } else {
                fragment_arguments::resolve_definition(definition, documents, index, schema, true)
                    .replaced
            };
            for name in client_defer_stripped_vars {
                if !stripped.contains(&name) {
                    stripped.push(name);
                }
            }
            stripped
        },
    }
}

/// The directives of an operation or fragment definition.
fn definition_directives(definition: &Definition) -> &[Directive] {
    match definition {
        Definition::Operation(node) => &node.directives,
        Definition::Fragment(node) => &node.directives,
        Definition::TypeSystem(_) => &[],
    }
}

/// The document's variable definitions that carry a default, in declaration order.
///
/// Houdini's `pageSize` falls back from the applied page argument to the default of
/// the variable used there (`lists/validate.go:649`).
fn definition_variable_defaults(definition: &Definition) -> Vec<(String, Value)> {
    let Definition::Operation(node) = definition else {
        return Vec::new();
    };
    node.variable_definitions
        .iter()
        .filter_map(|variable| {
            variable
                .default_value
                .clone()
                .map(|value| (variable.variable.name.value.clone(), value))
        })
        .collect()
}

/// The selection set of an operation or fragment definition.
///
/// A type system definition has none; the extraction rejects such a document before
/// the IR is built, and the shared empty set keeps the signature total.
fn definition_selection_set(definition: &Definition) -> &SelectionSet {
    static EMPTY: SelectionSet = SelectionSet {
        selections: Vec::new(),
        loc: None,
    };
    match definition {
        Definition::Operation(node) => &node.selection_set,
        Definition::Fragment(node) => &node.selection_set,
        Definition::TypeSystem(_) => &EMPTY,
    }
}

/// The type condition of a fragment definition; the caller knows it is one.
fn definition_type_condition(definition: &Definition) -> &str {
    match definition {
        Definition::Fragment(node) => &node.type_condition.name.value,
        Definition::Operation(_) | Definition::TypeSystem(_) => "",
    }
}

/// The root type name an artifact of this kind is selected against.
pub fn root_type_of(kind: ArtifactKind, schema: &SchemaIndex) -> String {
    let operation = match kind {
        ArtifactKind::Mutation => OperationType::Mutation,
        ArtifactKind::Subscription => OperationType::Subscription,
        ArtifactKind::Query | ArtifactKind::Fragment => OperationType::Query,
    };
    schema_root_type(schema, operation)
}

/// `schema.getQueryType()?.name ?? 'Query'`, and its mutation/subscription forms.
///
/// An explicit `schema { … }` definition wins; otherwise graphql-js falls back to
/// the conventional names, and the oracle answers `Query` for a root the schema
/// does not declare at all.
fn schema_root_type(schema: &SchemaIndex, operation: OperationType) -> String {
    for definition in &schema.document.definitions {
        if let crate::graphql::ast::TypeSystemDefinition::Schema(node) = definition {
            for entry in &node.operation_types {
                if entry.operation == operation {
                    return entry.type_name.value.clone();
                }
            }
        }
    }
    let default = match operation {
        OperationType::Query => "Query",
        OperationType::Mutation => "Mutation",
        OperationType::Subscription => "Subscription",
    };
    if schema.named_type(default).is_some() {
        default.to_string()
    } else {
        "Query".to_string()
    }
}

/// `documentLoading`: `@loading` on the definition, or on any nested selection.
fn document_loading(definition: &Definition) -> Option<&'static str> {
    if find_directive(definition_directives(definition), "loading").is_some() {
        return Some("global");
    }
    if has_loading(definition_selection_set(definition)) {
        Some("local")
    } else {
        None
    }
}

/// True when any selection of the set, at any depth, carries `@loading`.
fn has_loading(selection_set: &SelectionSet) -> bool {
    for selection in &selection_set.selections {
        if find_directive(selection_directives(selection), "loading").is_some() {
            return true;
        }
        let nested = match selection {
            Selection::Field(node) => node.selection_set.as_ref(),
            Selection::InlineFragment(node) => Some(&node.selection_set),
            Selection::FragmentSpread(_) => None,
        };
        if let Some(nested) = nested {
            if has_loading(nested) {
                return true;
            }
        }
    }
    false
}

/// The directives of one selection.
fn selection_directives(selection: &Selection) -> &[Directive] {
    match selection {
        Selection::Field(node) => &node.directives,
        Selection::FragmentSpread(node) => &node.directives,
        Selection::InlineFragment(node) => &node.directives,
    }
}

/// The cache policy a query artifact carries.
fn policy_of(definition: &Definition, config: &RustConfig) -> CachePolicy {
    let directive = find_directive(definition_directives(definition), "cache");
    let value = directive
        .and_then(|directive| directive.argument("policy"))
        .map(|entry| &entry.value);
    let text = match value {
        Some(Value::EnumValue { value, .. }) => Some(value.as_str()),
        _ => None,
    };
    match text {
        Some("CacheOrNetwork") => CachePolicy::CacheOrNetwork,
        Some("NetworkOnly") => CachePolicy::NetworkOnly,
        Some("CacheAndNetwork") => CachePolicy::CacheAndNetwork,
        Some("CacheOnly") => CachePolicy::CacheOnly,
        _ => config.default_cache_policy,
    }
}

/// `true` when the query or fragment definition carries `@partial`.
fn partial_of(definition: &Definition) -> bool {
    find_directive(definition_directives(definition), "partial").is_some()
}

/// The plugin data a `@dedupe` definition contributes.
fn build_plugin_data(definition: &Definition) -> JsObject<serde_json::Value> {
    let mut data = JsObject::new();
    let Some(directive) = find_directive(definition_directives(definition), "dedupe") else {
        return data;
    };
    let cancel_first = directive.argument("cancelFirst").map(|entry| &entry.value);
    let match_mode = directive.argument("match").map(|entry| &entry.value);
    let mut dedupe = serde_json::Map::new();
    dedupe.insert(
        "cancelFirst".to_string(),
        serde_json::Value::Bool(matches!(
            cancel_first,
            Some(Value::BooleanValue { value: true, .. })
        )),
    );
    dedupe.insert(
        "match".to_string(),
        serde_json::Value::String(
            match match_mode {
                Some(Value::EnumValue { value, .. }) if value == "all" => "all",
                _ => "variables",
            }
            .to_string(),
        ),
    );
    data.insert("dedupe", serde_json::Value::Object(dedupe));
    data
}

/// Every fragment a definition reaches through spreads, sorted by name.
pub fn transitive_spreads(definition: &Definition, index: &DocumentIndex) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    fn walk(index: &DocumentIndex, name: &str, found: &mut Vec<String>) {
        if found.iter().any(|entry| entry == name) {
            return;
        }
        found.push(name.to_string());
        if let Some(spreads) = index.spread_graph.get(name) {
            for spread in spreads {
                walk(index, spread, found);
            }
        }
    }
    for spread in spread_names(definition_selection_set(definition)) {
        walk(index, &spread, &mut found);
    }
    if let Definition::Fragment(node) = definition {
        found.retain(|name| name != &node.name.value);
    }
    found.sort();
    found
}

/// Every fragment name spread anywhere in a selection set, in source order.
fn spread_names(selection_set: &SelectionSet) -> Vec<String> {
    let mut names = Vec::new();
    for selection in &selection_set.selections {
        match selection {
            Selection::FragmentSpread(node) => names.push(node.name.value.clone()),
            Selection::InlineFragment(node) => names.extend(spread_names(&node.selection_set)),
            Selection::Field(node) => {
                if let Some(nested) = &node.selection_set {
                    names.extend(spread_names(nested));
                }
            }
        }
    }
    names
}

/// The variables spec of one document (`input` in the artifact literal).
fn build_input(
    definition: &Definition,
    schema: &SchemaIndex,
    injected: &InjectedVariables,
    synthesized: &[fragment_arguments::Synthesized],
) -> InputObject {
    let mut fields: JsObject<String> = JsObject::new();
    let mut defaults: JsObject<serde_json::Value> = JsObject::new();
    let mut types: JsObject<JsObject<String>> = JsObject::new();
    if let Definition::Operation(operation) = definition {
        for variable in &operation.variable_definitions {
            let name = variable.variable.name.value.clone();
            fields.insert(name.clone(), print_type_node(&variable.type_node));
            if let Some(default) = &variable.default_value {
                defaults.insert(name.clone(), value_from_ast(default));
            }
            collect_input_types(&variable.type_node, schema, &mut types);
        }
        for name in injected_variable_order_from(injected) {
            let Some(variable) = map_get(injected, name) else {
                continue;
            };
            if fields.contains_key(name) {
                continue;
            }
            fields.insert(name.to_string(), variable.type_name.clone());
            if let Some(value) = &variable.value {
                defaults.insert(name.to_string(), json_from_graphql_value(value));
            }
        }
    } else if let Definition::Fragment(fragment) = definition {
        for variable in &fragment.variable_definitions {
            let name = variable.variable.name.value.clone();
            fields.insert(name.clone(), print_type_node(&variable.type_node));
            if let Some(default) = &variable.default_value {
                defaults.insert(name.clone(), value_from_ast(default));
            }
            collect_input_types(&variable.type_node, schema, &mut types);
        }
    }
    let mut derived: JsObject<String> = JsObject::new();
    for synthesis in synthesized {
        defaults.insert(synthesis.name.clone(), value_from_ast(&synthesis.default));
        derived.insert(synthesis.name.clone(), synthesis.source.clone());
    }
    InputObject {
        fields,
        types,
        defaults,
        runtime_scalars: JsObject::new(),
        derived,
    }
}

/// Records the input object type a variable's type names, and every nested input object type
/// transitively reachable through its fields (guarded against cycles).
fn collect_input_types(
    node: &TypeNode,
    schema: &SchemaIndex,
    types: &mut JsObject<JsObject<String>>,
) {
    fn visit_named(type_name: &str, schema: &SchemaIndex, types: &mut JsObject<JsObject<String>>) {
        if types.contains_key(type_name) {
            return;
        }
        if let Some(fields) = schema.input_fields(type_name) {
            types.insert(type_name.to_string(), fields.clone());
            for field_type in fields.values() {
                if let Ok(parsed) = crate::graphql::parse_type(field_type) {
                    visit_named(&parsed.named_type().name.value, schema, types);
                }
            }
        }
    }
    visit_named(&node.named_type().name.value, schema, types);
}

/// `valueFromAst`: a value node as plain JSON, with JavaScript number semantics.
pub(crate) fn value_from_ast(node: &Value) -> serde_json::Value {
    match node {
        Value::IntValue { value, .. } => {
            serde_json::Value::Number(js_number(parse_js_number(value)))
        }
        Value::FloatValue { value, .. } => {
            serde_json::Value::Number(js_number(parse_js_number(value)))
        }
        Value::StringValue { value, .. } | Value::EnumValue { value, .. } => {
            serde_json::Value::String(value.clone())
        }
        Value::BooleanValue { value, .. } => serde_json::Value::Bool(*value),
        Value::NullValue { .. } | Value::Variable(_) => serde_json::Value::Null,
        Value::ListValue { values, .. } => {
            serde_json::Value::Array(values.iter().map(value_from_ast).collect())
        }
        Value::ObjectValue { fields, .. } => {
            let mut result = serde_json::Map::new();
            for field in fields {
                result.insert(field.name.value.clone(), value_from_ast(&field.value));
            }
            serde_json::Value::Object(result)
        }
    }
}

/// The plain-JSON form of an already-normalized GraphQL value (a cursor default).
fn json_from_graphql_value(value: &GraphQLValue) -> serde_json::Value {
    match value {
        GraphQLValue::IntValue { value } | GraphQLValue::FloatValue { value } => {
            serde_json::Value::Number(js_number(parse_js_number(value)))
        }
        GraphQLValue::StringValue { value } | GraphQLValue::EnumValue { value } => {
            serde_json::Value::String(value.clone())
        }
        GraphQLValue::BooleanValue { value } => serde_json::Value::Bool(*value),
        GraphQLValue::NullValue | GraphQLValue::Variable { .. } => serde_json::Value::Null,
        GraphQLValue::ListValue { values } => {
            serde_json::Value::Array(values.iter().map(json_from_graphql_value).collect())
        }
        GraphQLValue::ObjectValue { fields } => serde_json::Value::Object(
            fields
                .iter()
                .map(|(key, entry)| (key.to_string(), json_from_graphql_value(entry)))
                .collect(),
        ),
    }
}

/// `Number.parseInt`/`Number.parseFloat`: the text as a JavaScript number.
fn parse_js_number(text: &str) -> f64 {
    text.parse::<f64>().unwrap_or(f64::NAN)
}

/// A JavaScript number as a JSON number, integral values kept integral.
fn js_number(value: f64) -> serde_json::Number {
    if value.is_finite() && value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        serde_json::Number::from(value as i64)
    } else {
        serde_json::Number::from_f64(value).unwrap_or_else(|| serde_json::Number::from(0))
    }
}

/// The shared `__typename` spec: `{ type: 'String', modifiers: 'String!', keyRaw: '__typename' }`.
fn typename_spec() -> FieldSpec {
    FieldSpec {
        type_name: "String".to_string(),
        modifiers: "String!".to_string(),
        key_raw: TYPENAME.to_string(),
        ..Default::default()
    }
}

/// An explicitly authored or visible `__typename` spec (`visible: true`).
fn visible_typename_spec() -> FieldSpec {
    FieldSpec {
        visible: Some(true),
        ..typename_spec()
    }
}

/// The concat key of a selection path, `path.join('.')`.
fn key(path: &[String]) -> String {
    path.join(".")
}

/// `keyOf`: the concat key of a path plus one more segment.
fn key_of(path: &[String], name: &str) -> String {
    let mut joined = path.join(".");
    if !joined.is_empty() {
        joined.push('.');
    }
    joined.push_str(name);
    joined
}

/// A JavaScript `Map.get` over an association list.
fn map_get<'a, T>(entries: &'a [(String, T)], key: &str) -> Option<&'a T> {
    entries
        .iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value)
}

/// A JavaScript `Map.set`: an existing key keeps its position, a new one appends.
fn map_set<T>(entries: &mut Vec<(String, T)>, key: String, value: T) {
    if let Some(entry) = entries.iter_mut().find(|(name, _)| *name == key) {
        entry.1 = value;
        return;
    }
    entries.push((key, value));
}

/// A JavaScript `new Map(pairs)`: the first position wins, the last value wins.
fn dedupe_by<T>(items: impl IntoIterator<Item = T>, key: impl Fn(&T) -> String) -> Vec<T> {
    let mut result: Vec<T> = Vec::new();
    let mut keys: Vec<String> = Vec::new();
    for item in items {
        let item_key = key(&item);
        match keys.iter().position(|entry| *entry == item_key) {
            Some(position) => result[position] = item,
            None => {
                keys.push(item_key);
                result.push(item);
            }
        }
    }
    result
}

/// `getNamedType(node).name`.
fn named_type_of(node: &TypeNode) -> &str {
    &node.named_type().name.value
}

/// `isNonNullType(node)`.
fn is_non_null_type(node: &TypeNode) -> bool {
    matches!(node, TypeNode::NonNull(_))
}

impl State<'_> {
    /// Builds one selection set; insertion order is the source order (§4.6).
    fn build_selection(
        &mut self,
        selection_set: &SelectionSet,
        context: &Context,
    ) -> SubscriptionSelection {
        let mut fields: JsObject<FieldSpec> = JsObject::new();
        let mut fragments: JsObject<FragmentSpec> = JsObject::new();
        let mut aliases: JsObject<FragmentAliasSpec> = JsObject::new();
        let mut injections: JsObject<FieldSpec> = JsObject::new();
        let mut branches: JsObject<SubscriptionSelection> = JsObject::new();
        if context.root || !context.path.is_empty() {
            let auto_visible = self.config.default_fragment_masking == "disable";
            fields.insert(
                TYPENAME,
                if auto_visible {
                    visible_typename_spec()
                } else {
                    typename_spec()
                },
            );
        }

        for selection in &selection_set.selections {
            match selection {
                Selection::Field(node) => {
                    let alias = context.aliasing.as_deref().and_then(|aliasing| {
                        fragment_arguments::field_alias(
                            node,
                            &context.parent_type,
                            aliasing,
                            self.schema,
                        )
                    });
                    let response_key = alias.unwrap_or_else(|| node.response_key().to_string());
                    let spec = self.build_field(node, context, &response_key);
                    if let Some(spec) = spec {
                        let merged = merge_field_spec(fields.get(&response_key), &spec);
                        fields.insert(response_key, merged);
                    }
                }
                Selection::FragmentSpread(node) => {
                    let name = node.name.value.clone();
                    if let Some((list, action)) = list_fragment_action(&name) {
                        let path_key = key(&context.path);
                        let mut operations = map_get(&self.operations, &path_key)
                            .cloned()
                            .unwrap_or_default();
                        let list_target = directive_string_argument(
                            find_directive(&node.directives, "listTarget"),
                            "name",
                        );
                        let all_lists = find_directive(&node.directives, "allLists").is_some();
                        operations.push(ListOperation {
                            action: action.clone(),
                            list: list_target.clone().unwrap_or(list),
                            position: Some(list_position_of(node, self.config)),
                            target: Some(if all_lists {
                                "all".to_string()
                            } else if list_target.is_some() {
                                "single".to_string()
                            } else {
                                self.config.default_list_target.clone()
                            }),
                            path: None,
                            when: list_when_of(node),
                            list_id: find_directive(&node.directives, "listID")
                                .and_then(|directive| directive.argument("value"))
                                .map(|argument| value_node_to_graphql_value(&argument.value)),
                        });
                        map_set(&mut self.operations, path_key, operations);
                        continue;
                    }
                    let Some(fragment) = self.index.fragment_node(self.documents, &name) else {
                        continue;
                    };
                    let fragment = fragment.clone();
                    let declared =
                        fragment_arguments::declared_arguments(&fragment).unwrap_or_default();
                    let bindings = (!declared.is_empty()).then(|| {
                        Rc::new(fragment_arguments::resolve_bindings(
                            &declared,
                            node,
                            context.bindings.as_deref(),
                            &name,
                            &self.operation_variables,
                            &mut self.synthesized,
                        ))
                    });
                    let alias = fragment_arguments::alias_of(node);
                    let aliasing = match &bindings {
                        Some(bindings) if alias.is_some() || context.aliasing.is_some() => {
                            Some(Rc::new(Aliasing {
                                names: declared
                                    .iter()
                                    .map(|argument| argument.name.clone())
                                    .collect(),
                                suffix: fragment_arguments::clone_suffix(
                                    &fragment_arguments::clone_name(&name, bindings, true),
                                ),
                            }))
                        }
                        _ => None,
                    };
                    let arguments = bindings
                        .as_deref()
                        .map(fragment_arguments::binding_arguments)
                        .unwrap_or_default();
                    let unbound = bindings
                        .as_deref()
                        .and_then(fragment_arguments::unbound_names);
                    let argument_defaults = bindings
                        .as_deref()
                        .map(|bindings| fragment_arguments::variable_defaults(&declared, bindings))
                        .unwrap_or_default();
                    let conditions = spread_conditions(node, context.bindings.as_deref());
                    let loading =
                        context.cascade || find_directive(&node.directives, "loading").is_some();
                    let masked = spread_is_masked(node, self.config);
                    let when = when_directives_of(node);
                    let required = find_directive(&node.directives, "required").is_some();
                    let defer = find_directive(&node.directives, "defer").map(|directive| {
                        let owner = context.inlining.last().map(String::as_str).unwrap_or("");
                        fragment_defer_spec(self, directive, &context.path, Some(&name), owner)
                    });
                    if let Some(spec) = &defer {
                        self.deferred.push(spec.clone());
                    }
                    let mut alias_fragments: JsObject<FragmentSpec> = JsObject::new();
                    let narrowing = is_narrowing_type_condition(
                        &context.parent_type,
                        &fragment.type_condition.name.value,
                        self.schema,
                    );
                    let mut branch_fields: JsObject<FieldSpec> = JsObject::new();
                    let mut branch_fragments: JsObject<FragmentSpec> = JsObject::new();
                    let mut branch_aliases: JsObject<FragmentAliasSpec> = JsObject::new();
                    let mut branch_sub_branches: JsObject<SubscriptionSelection> = JsObject::new();
                    let (target_fields, target_fragments, target_aliases, target_branches) =
                        if narrowing {
                            (
                                &mut branch_fields,
                                &mut branch_fragments,
                                &mut branch_aliases,
                                &mut branch_sub_branches,
                            )
                        } else {
                            (&mut fields, &mut fragments, &mut aliases, &mut branches)
                        };
                    if masked && alias.is_none() {
                        let spec = FragmentSpec {
                            arguments: arguments.clone(),
                            loading: if loading { Some(true) } else { None },
                            when: if when.is_empty() {
                                None
                            } else {
                                Some(when_conditions(&when))
                            },
                            defer: defer.clone(),
                            directives: conditions.clone(),
                            unbound: unbound.clone(),
                            defaults: argument_defaults.clone(),
                        };
                        let merged = merge_fragment_spec(target_fragments.get(&name), &spec);
                        target_fragments.insert(name.clone(), merged);
                    }
                    if !context.inlining.contains(&fragment.name.value) {
                        let mut inlining = context.inlining.clone();
                        inlining.push(fragment.name.value.clone());
                        let inline_context = Context {
                            parent_type: fragment.type_condition.name.value.clone(),
                            path: context.path.clone(),
                            cascade: loading,
                            root: false,
                            field_name: context.field_name.clone(),
                            inlining,
                            bindings: bindings.clone(),
                            aliasing,
                        };
                        let nested_fragments = if alias.is_some() {
                            &mut alias_fragments
                        } else {
                            target_fragments
                        };
                        inline_fragment(
                            target_fields,
                            nested_fragments,
                            target_branches,
                            &fragment,
                            self,
                            &inline_context,
                            masked,
                            &when,
                            required,
                            defer.clone(),
                            conditions.as_ref(),
                            alias.is_some(),
                            if masked { None } else { Some(target_aliases) },
                        );
                    }
                    if let (Some(alias), true) = (alias, masked) {
                        target_aliases.insert(
                            alias,
                            FragmentAliasSpec {
                                fragment: name.clone(),
                                arguments,
                                loading: if loading { Some(true) } else { None },
                                directives: conditions,
                                unbound,
                                defaults: argument_defaults,
                                fragments: alias_fragments,
                            },
                        );
                    }
                    if narrowing {
                        let contributed_abstract = abstract_fields_of(
                            &branch_fields,
                            &branch_fragments,
                            &branch_aliases,
                            &branch_sub_branches,
                        );
                        let contributed = SubscriptionSelection {
                            fields: branch_fields,
                            fragments: branch_fragments,
                            abstract_fields: contributed_abstract.unwrap_or_default(),
                            fragment_aliases: branch_aliases,
                        };
                        merge_branch_targets(
                            &mut branches,
                            &context.parent_type,
                            &fragment.type_condition.name.value,
                            &contributed,
                            self.schema,
                        );
                    }
                }
                Selection::InlineFragment(node) => {
                    let condition = node
                        .type_condition
                        .as_ref()
                        .map(|entry| entry.name.value.clone());
                    let inline_defer = find_directive(&node.directives, "defer").map(|directive| {
                        let owner = context.inlining.last().map(String::as_str).unwrap_or("");
                        fragment_defer_spec(self, directive, &context.path, None, owner)
                    });
                    if let Some(spec) = &inline_defer {
                        self.deferred.push(spec.clone());
                    }
                    let raw = self.build_selection(
                        &node.selection_set,
                        &Context {
                            parent_type: condition
                                .clone()
                                .unwrap_or_else(|| context.parent_type.clone()),
                            ..context.clone()
                        },
                    );
                    let inline_conditions =
                        conditions_of(&node.directives, context.bindings.as_deref());
                    let nested = match &inline_defer {
                        None => raw,
                        Some(spec) => mark_deferred_selection(&raw, spec),
                    };
                    let conditioned_nested =
                        apply_selection_conditions(&nested, inline_conditions.as_deref());
                    if let Some(condition) = &condition {
                        merge_branch_targets(
                            &mut branches,
                            &context.parent_type,
                            condition,
                            &conditioned_nested,
                            self.schema,
                        );
                    } else {
                        for (name, spec) in conditioned_nested.fields.iter() {
                            if name == TYPENAME && spec.visible != Some(true) {
                                continue;
                            }
                            let merged = merge_field_spec(fields.get(name), spec);
                            fields.insert(name.to_string(), merged);
                        }
                        for (name, spec) in conditioned_nested.fragments.iter() {
                            if !fragments.contains_key(name) {
                                fragments.insert(name.to_string(), spec.clone());
                            }
                        }
                        for (name, spec) in conditioned_nested.fragment_aliases.iter() {
                            if !aliases.contains_key(name) {
                                aliases.insert(name.to_string(), spec.clone());
                            }
                        }
                        for (cond, branch) in conditioned_nested.abstract_fields.iter() {
                            if cond == "%other" {
                                continue;
                            }
                            merge_branch_targets(
                                &mut branches,
                                &context.parent_type,
                                cond,
                                branch,
                                self.schema,
                            );
                        }
                    }
                }
            }
        }

        let parent_path: Vec<String> = if context.path.is_empty() {
            Vec::new()
        } else {
            context.path[..context.path.len() - 1].to_vec()
        };
        let field_name = context.field_name.clone().unwrap_or_default();
        if field_name == "edges" && is_paginated(self, &parent_path) {
            let cursor = self.schema.field_type(&context.parent_type, "cursor");
            injections.insert(
                "cursor",
                FieldSpec {
                    type_name: match cursor {
                        None => "String".to_string(),
                        Some(node) => named_type_of(node).to_string(),
                    },
                    modifiers: match cursor {
                        None => "String".to_string(),
                        Some(node) => type_ref_string(node),
                    },
                    key_raw: "cursor".to_string(),
                    nullable: match cursor {
                        None => None,
                        Some(node) if is_non_null_type(node) => None,
                        Some(_) => Some(true),
                    },
                    loading: if context.cascade {
                        Some(LoadingSpec {
                            kind: "value".to_string(),
                            list: None,
                        })
                    } else {
                        None
                    },
                    visible: Some(false),
                    ..Default::default()
                },
            );
        }
        if field_name == "pageInfo" && is_paginated(self, &parent_path) {
            let mut ordered: JsObject<FieldSpec> = JsObject::new();
            let typename = fields
                .get(TYPENAME)
                .filter(|spec| spec.visible == Some(true))
                .cloned()
                .unwrap_or_else(typename_spec);
            ordered.insert(TYPENAME, typename);
            for name in ["endCursor", "hasNextPage", "hasPreviousPage", "startCursor"] {
                let spec = page_info_field(
                    self,
                    name,
                    fields.get(name),
                    context.cascade,
                    self.is_fragment,
                );
                ordered.insert(name, spec);
            }
            let mut result = SubscriptionSelection {
                fields: ordered,
                ..Default::default()
            };
            if !fragments.is_empty() {
                result.fragments = fragments;
            }
            return result;
        }

        let mut fields = with_injections(fields, &injections);
        if !branches.is_empty() && (!context.path.is_empty() || self.is_fragment) {
            let merged = merge_field_spec(fields.get(TYPENAME), &visible_typename_spec());
            fields.insert(TYPENAME, merged);
        }
        let abstract_fields = abstract_fields_of(&fields, &fragments, &aliases, &branches);
        let mut result = SubscriptionSelection {
            fields,
            ..Default::default()
        };
        if !fragments.is_empty() {
            result.fragments = fragments;
        }
        result.fragment_aliases = aliases;
        if let Some(abstract_fields) = abstract_fields {
            result.abstract_fields = abstract_fields;
        }
        result
    }

    /// One field of a selection set.
    fn build_field(
        &mut self,
        node: &Field,
        context: &Context,
        response_key: &str,
    ) -> Option<FieldSpec> {
        let schema = self.schema;
        if node.name.value == TYPENAME {
            return Some(FieldSpec {
                directives: conditions_of(&node.directives, context.bindings.as_deref()),
                ..visible_typename_spec()
            });
        }
        let field_type = schema
            .field_type(&context.parent_type, &node.name.value)?
            .clone();
        let named = named_type_of(&field_type).to_string();
        let path: Vec<String> = context
            .path
            .iter()
            .cloned()
            .chain([response_key.to_string()])
            .collect();
        let loading_directive = find_directive(&node.directives, "loading");
        let paginate_directive = find_directive(&node.directives, "paginate");
        let list_directive = find_directive(&node.directives, "list");
        let cascade = context.cascade || loading_directive.is_some();

        let pagination = paginate_directive
            .and_then(|_| self.register_pagination(node, &named, &path, &context.parent_type));
        let cursor_plan = pagination
            .as_ref()
            .map(|spec| page_argument_plan(node, &spec.method));
        if let Some(plan) = &cursor_plan {
            for binding in &plan.bindings {
                let value = plan
                    .literals
                    .iter()
                    .find(|(name, _)| name == &binding.name)
                    .map(|(_, value)| value.clone());
                map_set(
                    &mut self.injected_variables,
                    binding.name.clone(),
                    CursorBinding {
                        argument: binding.argument.clone(),
                        type_name: binding.type_name.clone(),
                        value,
                    },
                );
            }
        }

        let mut child = node.selection_set.as_ref().map(|selection_set| {
            self.build_selection(
                selection_set,
                &Context {
                    parent_type: named.clone(),
                    path: path.clone(),
                    cascade,
                    root: false,
                    field_name: Some(node.name.value.clone()),
                    inlining: Vec::new(),
                    bindings: context.bindings.clone(),
                    aliasing: None,
                },
            )
        });
        if !schema.is_leaf(&named) {
            child = child.map(|current| self.inject_keys(current, &named, &path, cascade));
        }
        if let Some(current) = child.as_ref() {
            if pagination.as_ref().is_some_and(|spec| spec.paginated)
                && current.fields.get("pageInfo").is_none()
            {
                let mut ordered: JsObject<FieldSpec> = JsObject::new();
                ordered.insert(TYPENAME, typename_spec());
                let page_info_visible = self.is_fragment;
                for name in ["endCursor", "hasNextPage", "hasPreviousPage", "startCursor"] {
                    let spec = page_info_field(self, name, None, cascade, page_info_visible);
                    ordered.insert(name, spec);
                }
                let mut fields = current.fields.clone();
                fields.insert(
                    "pageInfo",
                    FieldSpec {
                        type_name: "PageInfo".to_string(),
                        modifiers: "PageInfo!".to_string(),
                        key_raw: "pageInfo".to_string(),
                        selection: Some(SubscriptionSelection {
                            fields: ordered,
                            ..Default::default()
                        }),
                        loading: if cascade {
                            Some(LoadingSpec {
                                kind: "continue".to_string(),
                                list: None,
                            })
                        } else {
                            None
                        },
                        visible: Some(self.is_fragment),
                        ..Default::default()
                    },
                );
                child = Some(SubscriptionSelection {
                    fields,
                    fragments: current.fragments.clone(),
                    abstract_fields: current.abstract_fields.clone(),
                    fragment_aliases: current.fragment_aliases.clone(),
                });
            }
        }

        if let Some(current) = child.as_ref() {
            if pagination.as_ref().is_some_and(|spec| spec.paginated)
                && current.fields.get("edges").is_none()
            {
                if let Some(edges) = injected_edges(self, &named, &path, cascade) {
                    let mut fields = current.fields.clone();
                    fields.insert("edges", edges);
                    child = Some(SubscriptionSelection {
                        fields,
                        fragments: current.fragments.clone(),
                        abstract_fields: current.abstract_fields.clone(),
                        fragment_aliases: current.fragment_aliases.clone(),
                    });
                }
            }
        }

        let include_list_id = find_directive(&node.directives, "includeListID").is_some();
        let list = list_directive
            .or(paginate_directive)
            .and_then(|directive| build_list(self, directive, &field_type, include_list_id));
        let loading = loading_spec(loading_directive, cascade, child.is_some(), &field_type);
        let resolved_mode = paginate_directive.map(|_| {
            pagination
                .as_ref()
                .map(|spec| spec.mode.clone())
                .unwrap_or_else(|| paginate_mode(node, self.config))
        });
        let bound_node = context
            .bindings
            .as_deref()
            .map(|bindings| fragment_arguments::resolved_field(node, bindings));
        let directives = recorded_directives(
            bound_node.as_ref().unwrap_or(node),
            resolved_mode.as_deref(),
        );
        let updates = updates_for(
            self,
            &path,
            child.as_ref(),
            &node.name.value,
            pagination.as_ref(),
        );
        let args = node.arguments.clone();
        let operations = map_get(&self.operations, &key(&path)).cloned();
        let abstract_field = !schema.possible_types_of(&named).is_empty();
        let required = find_directive(&node.directives, "required").is_some();
        let child_has_required = child.as_ref().is_some_and(selection_has_required_child);
        let optimistic_key = find_directive(&node.directives, "optimisticKey").is_some();
        if optimistic_key {
            self.optimistic_keys = true;
        }
        let stream = find_directive(&node.directives, "stream")
            .map(|directive| stream_defer_spec(self, directive, &path));
        if let Some(spec) = &stream {
            self.deferred.push(spec.clone());
        }

        let mut spec = FieldSpec {
            type_name: named.clone(),
            modifiers: type_ref_string(&field_type),
            key_raw: match context.bindings.as_deref() {
                Some(bindings) => fragment_arguments::bind_key_raw(
                    &key_raw_for(
                        &node.name.value,
                        pagination.as_ref(),
                        &args,
                        cursor_plan.as_ref(),
                    ),
                    bindings,
                ),
                None => key_raw_for(
                    &node.name.value,
                    pagination.as_ref(),
                    &args,
                    cursor_plan.as_ref(),
                ),
            },
            selection: child,
            visible: Some(true),
            loading,
            list,
            pagination,
            updates,
            operations,
            ..Default::default()
        };
        if !required {
            if !is_non_null_type(&field_type) || child_has_required {
                spec.nullable = Some(true);
            } else if spec.pagination.is_some() {
                spec.nullable = Some(false);
            }
        } else {
            spec.required = Some(true);
        }
        if optimistic_key {
            spec.optimistic_key = Some(true);
        }
        let filter_args = bound_node.as_ref().map_or(&args, |bound| &bound.arguments);
        if spec.list.is_some() && !filter_args.is_empty() {
            spec.filters = Some(JsObject::from_pairs(filter_args.iter().map(|argument| {
                (
                    argument.name.value.clone(),
                    value_node_to_graphql_value(&argument.value),
                )
            })));
        }
        if !directives.is_empty() {
            spec.directives = Some(directives);
        }
        if let Some(stream) = stream {
            spec.defer = Some(stream);
        }
        if abstract_field {
            if let Some(abstract_fields) = spec
                .selection
                .as_ref()
                .map(|child| child.abstract_fields.clone())
                .filter(|fields| !fields.is_empty())
            {
                spec.abstract_ = Some(true);
                spec.abstract_fields = Some(abstract_fields);
                if child_has_required {
                    spec.abstract_has_required = Some(true);
                }
            }
        }
        Some(spec)
    }

    /// Registers a `@paginate` field and returns its spec.
    ///
    /// The spec follows Houdini's two independent rules (`lists/validate.go:1382-1388`,
    /// `artifacts/selection.go:1099-1113`):
    ///
    /// - **method** is the connection-ness of the field's *value type*: an object type
    ///   (`edges`/`pageInfo`) paginates by cursor, a list type by offset;
    /// - **direction** and `supportsForward`/`supportsBackward` come from the **schema's**
    ///   argument definitions on the field (`first`/`after`, `last`/`before`), never from
    ///   the arguments the document happens to apply. Offset pagination is forward-only.
    ///
    /// A field that is neither a connection nor a list is `FLM1063`; the spec is `None` so
    /// nothing downstream treats it as paginated.
    fn register_pagination(
        &mut self,
        node: &Field,
        type_name: &str,
        path: &[String],
        parent_type: &str,
    ) -> Option<PaginationSpec> {
        let schema = self.schema;
        let mode = paginate_mode(node, self.config);
        let connection = schema.field_type(type_name, "edges").is_some();
        let list = schema
            .field_type(parent_type, &node.name.value)
            .is_some_and(|node| crate::schema::list_depth(node) > 0);
        if !connection && !list {
            return None;
        }
        let page_size = self.page_size_of(node);
        let argument_int = |name: &str| {
            schema
                .argument_type(parent_type, &node.name.value, name)
                .map(|node| node.named_type().name.value.as_str())
                == Some("Int")
        };
        let has_argument = |name: &str| {
            schema
                .argument_type(parent_type, &node.name.value, name)
                .is_some()
        };
        let (method, supports_forward, supports_backward) = if connection {
            (
                "cursor",
                argument_int("first") && has_argument("after"),
                argument_int("last") && has_argument("before"),
            )
        } else {
            ("offset", true, false)
        };
        let direction = if supports_forward && supports_backward {
            "both"
        } else if supports_backward {
            "backward"
        } else {
            "forward"
        };
        self.paginated.push(PaginatedField {
            path: path.to_vec(),
            mode: mode.clone(),
            method: method.to_string(),
            direction: direction.to_string(),
            parent_type: parent_type.to_string(),
            page_size,
            embedded: self.is_fragment,
        });
        let mut element = schema.field_type(type_name, "edges");
        while let Some(node) = element {
            match node {
                TypeNode::List(inner) => element = Some(&inner.type_node),
                TypeNode::NonNull(inner) => element = Some(&inner.type_node),
                TypeNode::Named(_) => break,
            }
        }
        let cursor = element.and_then(|node| schema.field_type(named_type_of(node), "cursor"));
        Some(PaginationSpec {
            path: path.to_vec(),
            method: method.to_string(),
            mode,
            page_size,
            embedded: self.is_fragment,
            target_type: parent_type.to_string(),
            paginated: connection,
            direction: direction.to_string(),
            supports_forward,
            supports_backward,
            cursor_type: if connection {
                cursor.map(|node| named_type_of(node).to_string())
            } else {
                None
            },
        })
    }

    /// The page size of a `@paginate` field: the literal applied to `first`, `last` or
    /// `limit`, else the default of the variable applied there, else Flamme's 10
    /// (Houdini's `discovered_lists.page_size`, `validate.go:649`).
    fn page_size_of(&self, node: &Field) -> i64 {
        for argument in &node.arguments {
            let name = argument.name.value.as_str();
            if name != "first" && name != "last" && name != "limit" {
                continue;
            }
            let literal = match &argument.value {
                Value::IntValue { value, .. } => Some(value.as_str()),
                Value::Variable(variable) => self
                    .variable_defaults
                    .iter()
                    .find(|(name, _)| name == &variable.name.value)
                    .and_then(|(_, value)| match value {
                        Value::IntValue { value, .. } => Some(value.as_str()),
                        _ => None,
                    }),
                _ => None,
            };
            if let Some(literal) = literal {
                return parse_js_number(literal) as i64;
            }
        }
        10
    }

    /// Injects the key field of a composite type right after `__typename` (§3.5).
    fn inject_keys(
        &mut self,
        selection: SubscriptionSelection,
        type_name: &str,
        path: &[String],
        cascade: bool,
    ) -> SubscriptionSelection {
        let schema = self.schema;
        let mut injections: JsObject<FieldSpec> = JsObject::new();
        for name in schema.key_fields_for_type(type_name) {
            if selection.fields.contains_key(name)
                || selection
                    .abstract_fields
                    .values()
                    .any(|branch| branch.fields.contains_key(name))
            {
                continue;
            }
            let Some(field_type) = schema.field_type(type_name, name) else {
                continue;
            };
            if !schema.is_leaf(named_type_of(field_type)) {
                continue;
            }
            injections.insert(
                name.clone(),
                FieldSpec {
                    type_name: if name == "id" {
                        "ID".to_string()
                    } else {
                        named_type_of(field_type).to_string()
                    },
                    modifiers: type_ref_string(field_type),
                    key_raw: name.clone(),
                    nullable: if is_non_null_type(field_type) {
                        None
                    } else {
                        Some(true)
                    },
                    loading: if cascade {
                        Some(LoadingSpec {
                            kind: "value".to_string(),
                            list: None,
                        })
                    } else {
                        None
                    },
                    visible: Some(true),
                    ..Default::default()
                },
            );
            map_set(
                &mut self.injected_keys,
                key_of(path, name),
                type_name.to_string(),
            );
        }
        SubscriptionSelection {
            fields: with_injections(selection.fields, &injections),
            ..selection
        }
    }
}

/// True when a path is a registered `@paginate` path.
fn is_paginated(state: &State, path: &[String]) -> bool {
    state.paginated.iter().any(|entry| entry.path == path)
}

/// The `edges { __typename node { __typename } }` selection a paginated connection needs when the
/// document selects only `nodes`.
///
/// The injection is the reference's repair of a connection without `edges { node }`
/// (`lists/validate.go:953-1020`): the field is internal (`visible: false`, like the injected
/// `pageInfo` cursors), and the node's `__typename` is what tells the writer which concrete type an
/// edge's node has. A connection whose edge type declares no `node` gets no `node` selection, and a
/// schema with no `edges` field on the connection gets no injection at all (`review-f3`).
fn injected_edges(
    state: &mut State,
    connection_type: &str,
    path: &[String],
    cascade: bool,
) -> Option<FieldSpec> {
    let schema = state.schema;
    let edges_type = schema.field_type(connection_type, "edges")?;
    let mut element = edges_type;
    loop {
        match element {
            TypeNode::List(inner) => element = &inner.type_node,
            TypeNode::NonNull(inner) => element = &inner.type_node,
            TypeNode::Named(_) => break,
        }
    }
    let edge_name = named_type_of(element).to_string();
    let mut fields: JsObject<FieldSpec> = JsObject::new();
    fields.insert(TYPENAME, typename_spec());
    if let Some(node_type) = schema.field_type(&edge_name, "node") {
        let node_name = named_type_of(node_type).to_string();
        let mut node_fields: JsObject<FieldSpec> = JsObject::new();
        node_fields.insert(TYPENAME, typename_spec());
        let mut node_path: Vec<String> = path.to_vec();
        node_path.push("edges".to_string());
        node_path.push("node".to_string());
        let node_selection = state.inject_keys(
            SubscriptionSelection {
                fields: node_fields,
                ..Default::default()
            },
            &node_name,
            &node_path,
            cascade,
        );
        fields.insert(
            "node",
            FieldSpec {
                type_name: node_name,
                modifiers: type_ref_string(node_type),
                key_raw: "node".to_string(),
                nullable: if is_non_null_type(node_type) {
                    None
                } else {
                    Some(true)
                },
                selection: Some(node_selection),
                visible: Some(false),
                ..Default::default()
            },
        );
    }
    Some(FieldSpec {
        type_name: edge_name,
        modifiers: type_ref_string(edges_type),
        key_raw: "edges".to_string(),
        nullable: if is_non_null_type(edges_type) {
            None
        } else {
            Some(true)
        },
        selection: Some(SubscriptionSelection {
            fields,
            ..Default::default()
        }),
        loading: if cascade {
            Some(LoadingSpec {
                kind: "continue".to_string(),
                list: None,
            })
        } else {
            None
        },
        visible: Some(false),
        ..Default::default()
    })
}

/// One of the four `pageInfo` fields of a paginated connection.
fn page_info_field(
    state: &State,
    name: &str,
    existing: Option<&FieldSpec>,
    cascade: bool,
    visible: bool,
) -> FieldSpec {
    if let Some(existing) = existing {
        return existing.clone();
    }
    let field_type = state.schema.field_type("PageInfo", name);
    FieldSpec {
        type_name: match field_type {
            None => "String".to_string(),
            Some(node) => named_type_of(node).to_string(),
        },
        modifiers: match field_type {
            None => "String".to_string(),
            Some(node) => type_ref_string(node),
        },
        key_raw: name.to_string(),
        nullable: match field_type {
            Some(node) if is_non_null_type(node) => None,
            _ => Some(true),
        },
        loading: if cascade {
            Some(LoadingSpec {
                kind: "value".to_string(),
                list: None,
            })
        } else {
            None
        },
        visible: Some(visible),
        ..Default::default()
    }
}

/// True when one of the selection's own fields carries `@required`.
///
/// Only the direct children count: the required field's null bubbles exactly one
/// level, to the field that holds the selection, and that field is the one marked
/// nullable.
fn selection_has_required_child(selection: &SubscriptionSelection) -> bool {
    if selection
        .fields
        .values()
        .any(|spec| spec.required == Some(true))
    {
        return true;
    }
    selection.abstract_fields.values().any(|branch| {
        branch
            .fields
            .values()
            .any(|spec| spec.required == Some(true))
    })
}

/// True when the spread's fields stay hidden from the parent's own result (D3).
fn spread_is_masked(node: &FragmentSpread, config: &RustConfig) -> bool {
    if find_directive(&node.directives, "mask_disable").is_some() {
        return false;
    }
    if find_directive(&node.directives, "mask_enable").is_some() {
        return true;
    }
    config.default_fragment_masking == "enable"
}

/// Inlines one spread's fields into the enclosing selection.
#[allow(clippy::too_many_arguments)]
fn inline_fragment(
    fields: &mut JsObject<FieldSpec>,
    fragments: &mut JsObject<FragmentSpec>,
    branches: &mut JsObject<SubscriptionSelection>,
    fragment: &FragmentDefinition,
    state: &mut State,
    context: &Context,
    masked: bool,
    when: &[DirectiveSpec],
    required: bool,
    defer: Option<DeferredSpec>,
    conditions: Option<&Vec<DirectiveSpec>>,
    aliased: bool,
    aliases: Option<&mut JsObject<FragmentAliasSpec>>,
) {
    let mut built = state.build_selection(&fragment.selection_set, context);
    if masked {
        hide_selection(&mut built);
    }
    let mut field_conditions: Vec<DirectiveSpec> = when.to_vec();
    if let Some(conds) = conditions {
        field_conditions.extend(conds.iter().cloned());
    }
    for (name, spec) in built.fields.iter() {
        let contributed = if name == TYPENAME && spec.visible != Some(true) {
            mark_spread(spec, when, required, defer.as_ref())
        } else {
            mark_spread(spec, &field_conditions, required, defer.as_ref())
        };
        if name == TYPENAME {
            if !fields.contains_key(name) || contributed.visible == Some(true) {
                let merged = merge_field_spec(fields.get(name), &contributed);
                fields.insert(name.to_string(), merged);
            }
            continue;
        }
        let merged = merge_field_spec(fields.get(name), &contributed);
        fields.insert(name.to_string(), merged);
    }
    let spread_conds = if aliased { None } else { conditions };
    for (name, spec) in built.fragments.iter() {
        let mut contributed = spec.clone();
        if let Some(conditions) = spread_conds {
            let mut directives = conditions.clone();
            directives.extend(spec.directives.clone().unwrap_or_default());
            contributed.directives = Some(directives);
        }
        let merged = merge_fragment_spec(fragments.get(name), &contributed);
        fragments.insert(name.to_string(), merged);
    }
    let keep_branch_aliases = aliases.is_some();
    if let Some(aliases) = aliases {
        for (name, spec) in built.fragment_aliases.iter() {
            let mut contributed = spec.clone();
            if let Some(conditions) = spread_conds {
                let mut directives = conditions.clone();
                directives.extend(spec.directives.clone().unwrap_or_default());
                contributed.directives = Some(directives);
            }
            if !aliases.contains_key(name) {
                aliases.insert(name.to_string(), contributed);
            }
        }
    }
    for (cond, branch) in built.abstract_fields.iter() {
        if cond == "%other" {
            continue;
        }
        let mut branch_fields: JsObject<FieldSpec> = JsObject::new();
        for (name, spec) in branch.fields.iter() {
            if name == TYPENAME {
                continue;
            }
            let contributed = mark_spread(spec, &field_conditions, required, defer.as_ref());
            branch_fields.insert(name.to_string(), contributed);
        }
        let mut branch_fragments: JsObject<FragmentSpec> = JsObject::new();
        if !aliased {
            for (name, spec) in branch.fragments.iter() {
                let mut contributed = spec.clone();
                if let Some(conditions) = spread_conds {
                    let mut directives = conditions.clone();
                    directives.extend(spec.directives.clone().unwrap_or_default());
                    contributed.directives = Some(directives);
                }
                branch_fragments.insert(name.to_string(), contributed);
            }
        }
        let mut branch_aliases: JsObject<FragmentAliasSpec> = JsObject::new();
        if keep_branch_aliases {
            for (name, spec) in branch.fragment_aliases.iter() {
                let mut contributed = spec.clone();
                if let Some(conditions) = spread_conds {
                    let mut directives = conditions.clone();
                    directives.extend(spec.directives.clone().unwrap_or_default());
                    contributed.directives = Some(directives);
                }
                branch_aliases.insert(name.to_string(), contributed);
            }
        }
        let contributed_branch = SubscriptionSelection {
            fields: branch_fields,
            fragments: branch_fragments,
            abstract_fields: branch.abstract_fields.clone(),
            fragment_aliases: branch_aliases,
        };
        merge_branch_targets(
            branches,
            &context.parent_type,
            cond,
            &contributed_branch,
            state.schema,
        );
    }
}

/// The `@include`/`@skip` directives of a spread, with their `if:` seen through the bindings
/// in scope: the artifact records them on the spread so a read can leave the reference out.
fn spread_conditions(
    node: &FragmentSpread,
    scope: Option<&Bindings>,
) -> Option<Vec<DirectiveSpec>> {
    conditions_of(&node.directives, scope)
}

/// The `@include`/`@skip` of a spread or an inline fragment, recorded with their `if:` seen
/// through the bindings in scope; `None` without either.
fn conditions_of(directives: &[Directive], scope: Option<&Bindings>) -> Option<Vec<DirectiveSpec>> {
    let directives: Vec<DirectiveSpec> = directives
        .iter()
        .filter(|directive| matches!(directive.name.value.as_str(), "include" | "skip"))
        .map(|directive| DirectiveSpec {
            name: directive.name.value.clone(),
            arguments: JsObject::from_pairs(directive.arguments.iter().map(|argument| {
                let value = fragment_arguments::resolve_value(&argument.value, scope)
                    .unwrap_or(Value::NullValue { loc: None });
                (
                    argument.name.value.clone(),
                    value_node_to_graphql_value(&value),
                )
            })),
        })
        .collect();
    if directives.is_empty() {
        None
    } else {
        Some(directives)
    }
}

/// The marks one spread puts on the fields it contributes: its conditions,
/// `@required` and `@defer`.
fn mark_spread(
    spec: &FieldSpec,
    when: &[DirectiveSpec],
    required: bool,
    defer: Option<&DeferredSpec>,
) -> FieldSpec {
    let mut with_when = spec.clone();
    if !when.is_empty() {
        let mut directives = spec.directives.clone().unwrap_or_default();
        directives.extend(when.iter().cloned());
        with_when.directives = Some(directives);
    }
    let mut marked = if required {
        as_required(&with_when)
    } else {
        with_when
    };
    if let Some(defer) = defer {
        marked.defer = Some(defer.clone());
    }
    marked
}

/// The `@when`/`@when_not` directives of a spread, as the artifact records them.
fn when_directives_of(node: &FragmentSpread) -> Vec<DirectiveSpec> {
    let mut result = Vec::new();
    for directive in &node.directives {
        let name = directive.name.value.as_str();
        if name != "when" && name != "when_not" {
            continue;
        }
        let argument = directive.argument("argument").map(|entry| &entry.value);
        let Some(Value::StringValue { value, .. }) = argument else {
            continue;
        };
        let mut arguments = JsObject::new();
        arguments.insert(
            "argument",
            GraphQLValue::StringValue {
                value: value.clone(),
            },
        );
        result.push(DirectiveSpec {
            name: name.to_string(),
            arguments,
        });
    }
    result
}

/// The `when` metadata of a spread's `fragments` entry.
fn when_conditions(directives: &[DirectiveSpec]) -> Vec<WhenCondition> {
    let mut conditions = Vec::new();
    for directive in directives {
        let Some(GraphQLValue::StringValue { value }) = directive.arguments.get("argument") else {
            continue;
        };
        conditions.push(WhenCondition {
            variable: value.clone(),
            polarity: directive.name == "when",
        });
    }
    conditions
}

/// The `@when` / `@when_not` filters of a list-operation spread (§4).
///
/// Houdini records the two polarities separately and compares each entry, resolved
/// against the mutation's variables, with the list's own stored filters
/// (`documents/artifacts/selection.go:1572-1606`).
fn list_when_of(node: &FragmentSpread) -> Option<ListWhen> {
    let mut when = ListWhen::default();
    for directive in &node.directives {
        let must = match directive.name.value.as_str() {
            "when" => true,
            "when_not" => false,
            _ => continue,
        };
        for argument in &directive.arguments {
            let value = value_node_to_graphql_value(&argument.value);
            if must {
                when.must.insert(argument.name.value.clone(), value);
            } else {
                when.must_not.insert(argument.name.value.clone(), value);
            }
        }
    }
    if when.is_empty() { None } else { Some(when) }
}

/// The position of a generated list insert (§7.10).
fn list_position_of(node: &FragmentSpread, config: &RustConfig) -> String {
    if find_directive(&node.directives, "prepend").is_some() {
        return "first".to_string();
    }
    if find_directive(&node.directives, "append").is_some() {
        return "last".to_string();
    }
    config.default_list_position.clone()
}

/// Merge directions for the fields of an Infinite connection, and for an offset field itself (§6.8).
fn updates_for(
    state: &State,
    path: &[String],
    child: Option<&SubscriptionSelection>,
    field_name: &str,
    pagination: Option<&PaginationSpec>,
) -> Option<Vec<String>> {
    child?;
    if let Some(pagination) = pagination {
        if pagination.method == "offset" {
            return if pagination.mode == "Infinite" {
                Some(vec!["append".to_string()])
            } else {
                None
            };
        }
    }
    let parent: &[String] = if path.is_empty() {
        &[]
    } else {
        &path[..path.len() - 1]
    };
    let infinite = state
        .paginated
        .iter()
        .any(|entry| entry.path == parent && entry.mode == "Infinite");
    if !infinite {
        return None;
    }
    match field_name {
        "edges" | "endCursor" | "hasNextPage" => Some(vec!["append".to_string()]),
        "startCursor" | "hasPreviousPage" => Some(vec!["prepend".to_string()]),
        _ => None,
    }
}

/// `SinglePage` or `Infinite` for a `@paginate` field.
fn paginate_mode(node: &Field, config: &RustConfig) -> String {
    let value = find_directive(&node.directives, "paginate")
        .and_then(|directive| directive.argument("mode"))
        .map(|entry| &entry.value);
    let text = match value {
        Some(Value::EnumValue { value, .. }) => Some(value.as_str()),
        _ => None,
    };
    match text {
        Some("Infinite") => "Infinite".to_string(),
        Some("SinglePage") => "SinglePage".to_string(),
        _ => config.default_paginate_mode.clone(),
    }
}

/// The `keyRaw` of one field: the field name plus its arguments.
fn key_raw_for(
    response_key: &str,
    pagination: Option<&PaginationSpec>,
    args: &[Argument],
    cursor_plan: Option<&CursorArgumentPlan>,
) -> String {
    let printed: Vec<String> = match (pagination, cursor_plan) {
        (Some(pagination), Some(plan)) if pagination.mode == "SinglePage" => {
            plan.key_arguments.clone()
        }
        _ => args.iter().map(print_key_argument).collect(),
    };
    if pagination.is_some_and(|pagination| pagination.mode == "Infinite") {
        return if printed.is_empty() {
            format!("{response_key}::paginated")
        } else {
            format!("{response_key}({})::paginated", printed.join(", "))
        };
    }
    if printed.is_empty() {
        response_key.to_string()
    } else {
        format!("{response_key}({})", printed.join(", "))
    }
}

/// `@list(name:)` on a field, or `@paginate(name:)`, which enrols the connection in
/// the same system (§7.10). `@includeListID` on the field exposes the opaque id.
fn build_list(
    state: &State,
    directive: &Directive,
    field_type: &TypeNode,
    include_list_id: bool,
) -> Option<ListSpec> {
    let name = directive_string_argument(Some(directive), "name")?;
    if name.is_empty() {
        return None;
    }
    let registered = state.index.lists.get(&name);
    Some(ListSpec {
        name: name.clone(),
        connection: registered.map(|entry| entry.connection).unwrap_or(false),
        type_name: match registered {
            Some(entry) => entry.type_name.clone(),
            None => named_type_of(field_type).to_string(),
        },
        include_list_id: if include_list_id { Some(true) } else { None },
    })
}

/// The refetch spec the runtime's page handlers consume (§6.8).
///
/// Every value is the planner's: `method` from the field's value type, `direction` from
/// the schema's directional support. Nothing here is guessed from the applied arguments.
fn refetch_of(paginated: &PaginatedField, document: &str) -> RefetchSpec {
    let path = if document.ends_with(crate::companion::PAGINATION_QUERY_SUFFIX)
        && paginated.path.len() > 1
    {
        paginated.path[1..].to_vec()
    } else {
        paginated.path.clone()
    };
    RefetchSpec {
        path,
        method: paginated.method.clone(),
        mode: paginated.mode.clone(),
        page_size: paginated.page_size,
        embedded: paginated.embedded,
        target_type: paginated.parent_type.clone(),
        paginated: true,
        direction: paginated.direction.clone(),
    }
}

/// The directives of a field the artifact keeps.
///
/// `resolved_mode` is the mode a `@paginate` actually paginates with, which is the configured
/// default when the document spelled none; recording the raw spelling made a bare `@paginate`
/// claim `SinglePage` beside an `Infinite` pagination spec.
fn recorded_directives(node: &Field, resolved_mode: Option<&str>) -> Vec<DirectiveSpec> {
    let mut result = Vec::new();
    for directive in &node.directives {
        let name = directive.name.value.as_str();
        if name == "paginate" {
            let mut arguments = JsObject::new();
            arguments.insert(
                "mode",
                GraphQLValue::EnumValue {
                    value: resolved_mode.unwrap_or("SinglePage").to_string(),
                },
            );
            result.push(DirectiveSpec {
                name: name.to_string(),
                arguments,
            });
        } else if name == "include" || name == "skip" || name == "stream" {
            let arguments = JsObject::from_pairs(directive.arguments.iter().map(|argument| {
                (
                    argument.name.value.clone(),
                    value_node_to_graphql_value(&argument.value),
                )
            }));
            result.push(DirectiveSpec {
                name: name.to_string(),
                arguments,
            });
        }
    }
    result
}

/// `@loading`: the frame kind and, for a counted list, its depth and count.
fn loading_spec(
    directive: Option<&Directive>,
    cascade: bool,
    composite: bool,
    field_type: &TypeNode,
) -> Option<LoadingSpec> {
    if !cascade && directive.is_none() {
        return None;
    }
    let count = directive
        .and_then(|directive| directive.argument("count"))
        .map(|entry| &entry.value);
    let literal = match count {
        Some(Value::IntValue { value, .. }) => Some(parse_js_number(value) as i64),
        _ => None,
    };
    let list = list_depth(field_type) > 0;
    let kind = if list && literal.is_none() {
        "value"
    } else if composite {
        "continue"
    } else {
        "value"
    };
    Some(LoadingSpec {
        kind: kind.to_string(),
        list: literal.map(|count| LoadingListSpec {
            depth: list_depth(field_type) as i64,
            count,
        }),
    })
}

/// Merges two specs for the same response key, deep-merging their selections (A6).
fn merge_field_spec(existing: Option<&FieldSpec>, spec: &FieldSpec) -> FieldSpec {
    let Some(existing) = existing else {
        return spec.clone();
    };
    let base = if existing.visible == Some(true) || spec.visible != Some(true) {
        existing
    } else {
        spec
    };
    let directives = merge_field_directives(existing, spec);
    let mut merged = match directives {
        None => without_directives(base),
        Some(directives) => {
            let mut merged = base.clone();
            merged.directives = Some(directives);
            merged
        }
    };
    if existing.required == Some(true) || spec.required == Some(true) {
        merged = as_required(&merged);
    }
    if let Some(defer) = existing.defer.clone().or_else(|| spec.defer.clone()) {
        merged.defer = Some(defer);
    }
    let left = existing.selection.as_ref();
    let right = spec.selection.as_ref();
    merged.selection = match (left, right) {
        (None, None) => None,
        (None, Some(right)) => Some(right.clone()),
        (Some(left), None) => Some(left.clone()),
        (Some(left), Some(right)) => Some(merge_selection(left, right)),
    };
    if existing.abstract_fields.is_some() || spec.abstract_fields.is_some() {
        let mut base = merged.selection.clone().unwrap_or_default();
        if base.fields.contains_key(TYPENAME) {
            let promoted = merge_field_spec(base.fields.get(TYPENAME), &visible_typename_spec());
            base.fields.insert(TYPENAME, promoted);
        }
        let mut combined: JsObject<SubscriptionSelection> = JsObject::new();
        for side in [
            existing.abstract_fields.as_ref(),
            spec.abstract_fields.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            for (name, branch) in side.iter() {
                if name == "%other" {
                    continue;
                }
                let current = combined.get(name).cloned().unwrap_or_else(|| base.clone());
                combined.insert(
                    name.to_string(),
                    merge_selection(&current, &without_typename(branch)),
                );
            }
        }
        combined.insert("%other", base.clone());
        merged.selection = Some(base);
        merged.abstract_ = Some(true);
        merged.abstract_fields = Some(combined);
    }
    merged
}

/// A copy of `spec` marked `@required`: non-null, so no `nullable` flag.
fn as_required(spec: &FieldSpec) -> FieldSpec {
    let mut required = spec.clone();
    required.nullable = None;
    required.required = Some(true);
    required
}

/// A copy of `spec` without its `directives` member.
fn without_directives(spec: &FieldSpec) -> FieldSpec {
    let mut copy = spec.clone();
    copy.directives = None;
    copy
}

/// `true` for the compiler-only conditional-selection directives.
fn is_when_directive(directive: &DirectiveSpec) -> bool {
    directive.name == "when" || directive.name == "when_not"
}

/// The identity of one condition, so two spreads with the same one merge.
fn when_directive_key(directive: &DirectiveSpec) -> String {
    let argument = directive.arguments.get("argument");
    let value = match argument {
        Some(GraphQLValue::StringValue { value }) => value.as_str(),
        _ => "",
    };
    format!("{}:{}", directive.name, value)
}

/// The directive list of a merged field.
fn merge_field_directives(existing: &FieldSpec, spec: &FieldSpec) -> Option<Vec<DirectiveSpec>> {
    let left = existing.directives.clone().unwrap_or_default();
    let right = spec.directives.clone().unwrap_or_default();
    let base = if existing.visible == Some(true) || spec.visible != Some(true) {
        &left
    } else {
        &right
    };
    let is_condition =
        |directive: &DirectiveSpec| matches!(directive.name.as_str(), "include" | "skip");
    let same_visibility = (existing.visible == Some(true)) == (spec.visible == Some(true));
    let both_undeferred = existing.defer.is_none() && spec.defer.is_none();
    let passthrough: Vec<DirectiveSpec> = if same_visibility && both_undeferred {
        let left_conds: Vec<DirectiveSpec> = left
            .iter()
            .filter(|directive| is_condition(directive))
            .cloned()
            .collect();
        let right_conds: Vec<DirectiveSpec> = right
            .iter()
            .filter(|directive| is_condition(directive))
            .cloned()
            .collect();
        let kept_conds = if !left_conds.is_empty() && left_conds == right_conds {
            left_conds
        } else {
            Vec::new()
        };
        let non_cond = base
            .iter()
            .filter(|directive| !is_when_directive(directive) && !is_condition(directive))
            .cloned();
        kept_conds.into_iter().chain(non_cond).collect()
    } else {
        base.iter()
            .filter(|directive| !is_when_directive(directive))
            .cloned()
            .collect()
    };
    let left_when: Vec<&DirectiveSpec> = left
        .iter()
        .filter(|directive| is_when_directive(directive))
        .collect();
    let right_when: Vec<&DirectiveSpec> = right
        .iter()
        .filter(|directive| is_when_directive(directive))
        .collect();
    let when: Vec<DirectiveSpec> = if left_when.is_empty() || right_when.is_empty() {
        Vec::new()
    } else {
        dedupe_by(
            left_when.into_iter().chain(right_when).cloned(),
            when_directive_key,
        )
    };
    if passthrough.is_empty() && when.is_empty() {
        return None;
    }
    Some(passthrough.into_iter().chain(when).collect())
}

/// Merges two `fragments` map entries for one fragment name.
fn merge_fragment_spec(existing: Option<&FragmentSpec>, spec: &FragmentSpec) -> FragmentSpec {
    let Some(existing) = existing else {
        return spec.clone();
    };
    let loading = existing.loading == Some(true) || spec.loading == Some(true);
    let when = match (&existing.when, &spec.when) {
        (Some(left), Some(right)) => Some(dedupe_by(
            left.iter().chain(right.iter()).cloned(),
            |entry| format!("{}:{}", entry.polarity, entry.variable),
        )),
        _ => None,
    };
    FragmentSpec {
        arguments: spec.arguments.clone(),
        loading: if loading { Some(true) } else { None },
        when,
        defer: existing.defer.clone().or_else(|| spec.defer.clone()),
        directives: merge_spread_conditions(existing.directives.as_ref(), spec.directives.as_ref()),
        unbound: spec.unbound.clone(),
        defaults: spec.defaults.clone(),
    }
}

/// The conditions of a reference two spreads contribute: it is present when either spread is,
/// so an unconditional spread wins, and two different conditions (a disjunction the directive
/// list cannot express) leave the reference unconditional.
fn merge_spread_conditions(
    left: Option<&Vec<DirectiveSpec>>,
    right: Option<&Vec<DirectiveSpec>>,
) -> Option<Vec<DirectiveSpec>> {
    match (left, right) {
        (Some(left), Some(right)) if left == right => Some(left.clone()),
        _ => None,
    }
}

/// Merges `source` into `target` keeping the target's own entries first. Nested fields merge
/// like top-level ones, so the order of spreads and fields never changes what may be read.
fn merge_selection(
    target: &SubscriptionSelection,
    source: &SubscriptionSelection,
) -> SubscriptionSelection {
    let mut fields = target.fields.clone();
    let mut fragments = target.fragments.clone();
    for (name, spec) in source.fields.iter() {
        if name == TYPENAME {
            if !fields.contains_key(name) || spec.visible == Some(true) {
                let merged = merge_field_spec(fields.get(name), spec);
                fields.insert(name.to_string(), merged);
            }
            continue;
        }
        let Some(existing) = fields.get(name) else {
            fields.insert(name.to_string(), spec.clone());
            continue;
        };
        let merged = merge_field_spec(Some(existing), spec);
        fields.insert(name.to_string(), merged);
    }
    for (name, spec) in source.fragments.iter() {
        let merged = merge_fragment_spec(fragments.get(name), spec);
        fragments.insert(name.to_string(), merged);
    }
    let mut fragment_aliases = target.fragment_aliases.clone();
    for (name, spec) in source.fragment_aliases.iter() {
        if !fragment_aliases.contains_key(name) {
            fragment_aliases.insert(name.to_string(), spec.clone());
        }
    }
    SubscriptionSelection {
        fields,
        fragments,
        abstract_fields: JsObject::new(),
        fragment_aliases,
    }
}

/// Applies `@include`/`@skip` conditions from an enclosing inline fragment across a selection tree.
fn apply_selection_conditions(
    source: &SubscriptionSelection,
    inline_conditions: Option<&[DirectiveSpec]>,
) -> SubscriptionSelection {
    let Some(conds) = inline_conditions else {
        return source.clone();
    };
    let append_conds = |directives: &Option<Vec<DirectiveSpec>>| {
        let mut all = conds.to_vec();
        all.extend(directives.clone().unwrap_or_default());
        Some(all)
    };
    let mut fields: JsObject<FieldSpec> = JsObject::new();
    for (name, spec) in source.fields.iter() {
        let contributed = if name == TYPENAME {
            spec.clone()
        } else {
            mark_spread(spec, conds, false, None)
        };
        fields.insert(name.to_string(), contributed);
    }
    let mut fragments: JsObject<FragmentSpec> = JsObject::new();
    for (name, spec) in source.fragments.iter() {
        let mut spec = spec.clone();
        spec.directives = append_conds(&spec.directives);
        fragments.insert(name.to_string(), spec);
    }
    let mut fragment_aliases: JsObject<FragmentAliasSpec> = JsObject::new();
    for (name, spec) in source.fragment_aliases.iter() {
        let mut spec = spec.clone();
        spec.directives = append_conds(&spec.directives);
        fragment_aliases.insert(name.to_string(), spec);
    }
    let mut abstract_fields: JsObject<SubscriptionSelection> = JsObject::new();
    for (name, branch) in source.abstract_fields.iter() {
        abstract_fields.insert(
            name.to_string(),
            apply_selection_conditions(branch, Some(conds)),
        );
    }
    SubscriptionSelection {
        fields,
        fragments,
        abstract_fields,
        fragment_aliases,
    }
}

/// True when `condition` narrows an abstract `parent_type` (interface or union) to a subtype,
/// rather than matching the enclosing type or one of its super-interfaces.
pub(crate) fn is_narrowing_type_condition(
    parent_type: &str,
    condition: &str,
    schema: &SchemaIndex,
) -> bool {
    if condition == parent_type {
        return false;
    }
    match schema.type_kind(parent_type) {
        Some(SchemaTypeKind::Interface) => !schema
            .interfaces_of(parent_type)
            .iter()
            .any(|iface| iface == condition),
        Some(SchemaTypeKind::Union) => true,
        _ => false,
    }
}

/// The concrete object types `condition` matches within `parent_type`.
fn applicable_concrete_types(
    parent_type: &str,
    condition: &str,
    schema: &SchemaIndex,
) -> Vec<String> {
    let cond_types = schema.possible_types_of(condition);
    if cond_types.is_empty() {
        return vec![condition.to_string()];
    }
    let parent_types = schema.possible_types_of(parent_type);
    if parent_types.is_empty() {
        return cond_types.to_vec();
    }
    let filtered: Vec<String> = cond_types
        .iter()
        .filter(|name| parent_types.iter().any(|candidate| candidate == *name))
        .cloned()
        .collect();
    if filtered.is_empty() {
        cond_types.to_vec()
    } else {
        filtered
    }
}

/// Records `selection` (including any nested `abstract_fields`) into `branches` keyed by
/// applicable concrete object types.
fn merge_branch_targets(
    branches: &mut JsObject<SubscriptionSelection>,
    parent_type: &str,
    condition: &str,
    selection: &SubscriptionSelection,
    schema: &SchemaIndex,
) {
    let targets = applicable_concrete_types(parent_type, condition, schema);
    if selection.abstract_fields.is_empty() {
        let stripped = without_typename(selection);
        for target in &targets {
            let base = branches.get(target).cloned().unwrap_or_default();
            branches.insert(target.clone(), merge_selection(&base, &stripped));
        }
        return;
    }
    let mut covered: Vec<String> = Vec::new();
    for (inner_cond, inner_branch) in selection.abstract_fields.iter() {
        if inner_cond == "%other" {
            continue;
        }
        let inner_targets = applicable_concrete_types(condition, inner_cond, schema);
        for target in inner_targets {
            if !targets.iter().any(|candidate| candidate == &target) {
                continue;
            }
            if !covered.iter().any(|existing| existing == &target) {
                covered.push(target.clone());
            }
            merge_branch_targets(branches, condition, &target, inner_branch, schema);
        }
    }
    let base_selection = without_typename(selection);
    for target in &targets {
        if covered.iter().any(|existing| existing == target) {
            continue;
        }
        let base = branches.get(target).cloned().unwrap_or_default();
        branches.insert(target.clone(), merge_selection(&base, &base_selection));
    }
}

/// The §9.2 abstract union: one branch per inline-fragment condition, each the
/// parent's own fields plus that branch's, and an explicit `%other` fallback.
fn abstract_fields_of(
    common: &JsObject<FieldSpec>,
    common_fragments: &JsObject<FragmentSpec>,
    common_aliases: &JsObject<FragmentAliasSpec>,
    branches: &JsObject<SubscriptionSelection>,
) -> Option<JsObject<SubscriptionSelection>> {
    let conditions = branches.keys();
    if conditions.is_empty() {
        return None;
    }
    let mut result: JsObject<SubscriptionSelection> = JsObject::new();
    let base = SubscriptionSelection {
        fields: common.clone(),
        fragments: common_fragments.clone(),
        fragment_aliases: common_aliases.clone(),
        ..Default::default()
    };
    for condition in conditions {
        let branch = branches.get(condition).cloned().unwrap_or_default();
        let merged = merge_selection(&base, &without_typename(&branch));
        result.insert(condition.to_string(), merged);
    }
    result.insert("%other", base);
    Some(result)
}

/// A copy of a selection without its `__typename` field.
fn without_typename(selection: &SubscriptionSelection) -> SubscriptionSelection {
    let mut fields: JsObject<FieldSpec> = JsObject::new();
    for (name, spec) in selection.fields.iter() {
        if name != TYPENAME {
            fields.insert(name.to_string(), spec.clone());
        }
    }
    SubscriptionSelection {
        fields,
        fragments: selection.fragments.clone(),
        abstract_fields: selection.abstract_fields.clone(),
        fragment_aliases: selection.fragment_aliases.clone(),
    }
}

/// Hides a spread's field (and its nested selections) from the parent's masked read.
pub(crate) fn hide_field(field: &mut FieldSpec) {
    field.visible = Some(false);
    if let Some(nested) = &mut field.selection {
        hide_selection(nested);
    }
    if let Some(branches) = &mut field.abstract_fields {
        for branch in branches.values_mut() {
            hide_selection(branch);
        }
    }
}

/// Hides a spread's fields from the parent's masked read.
fn hide_selection(selection: &mut SubscriptionSelection) {
    for branch in selection.abstract_fields.values_mut() {
        hide_selection(branch);
    }
    for field in selection.fields.values_mut() {
        hide_field(field);
    }
}

/// Places injections directly after `__typename` in a field record.
fn with_injections(
    fields: JsObject<FieldSpec>,
    injections: &JsObject<FieldSpec>,
) -> JsObject<FieldSpec> {
    if injections.is_empty() {
        return fields;
    }
    let mut result: JsObject<FieldSpec> = JsObject::new();
    if let Some(spec) = fields.get(TYPENAME) {
        result.insert(TYPENAME, spec.clone());
    }
    for (name, spec) in injections.iter() {
        result.insert(name.to_string(), spec.clone());
    }
    for (name, spec) in fields.iter() {
        if name != TYPENAME && !result.contains_key(name) {
            result.insert(name.to_string(), spec.clone());
        }
    }
    result
}

/// The `if:` argument of a `@defer`/`@stream`, serialized; absent means `true`.
fn defer_if_argument(directive: &Directive) -> Option<GraphQLValue> {
    directive
        .argument("if")
        .map(|entry| value_node_to_graphql_value(&entry.value))
}

/// The explicit `label:` of a `@defer`/`@stream`.
fn defer_label_argument(directive: &Directive) -> Option<String> {
    directive_string_argument(Some(directive), "label")
}

/// The label a patch will carry, plus the original author label when uniquified across fragments.
fn defer_label_with_owner(
    state: &mut State,
    directive: &Directive,
    fallback: &str,
    owner: &str,
) -> (String, Option<String>) {
    if let Some(explicit) = defer_label_argument(directive) {
        if !owner.is_empty() {
            if let Some(mapped) = state
                .fragment_label_rewrites
                .get(&(owner.to_string(), explicit.clone()))
            {
                return (mapped.clone(), Some(explicit));
            }
        }
        if let Some(existing_owner) = state.deferred_label_owners.get(&explicit) {
            if existing_owner == owner {
                return (explicit, None);
            }
            let mut suffix = 2;
            let mut candidate = format!("{explicit}_{suffix}");
            while state.deferred_labels.contains(&candidate)
                || state.deferred_label_owners.contains_key(&candidate)
            {
                suffix += 1;
                candidate = format!("{explicit}_{suffix}");
            }
            state.deferred_labels.push(candidate.clone());
            state
                .deferred_label_owners
                .insert(candidate.clone(), owner.to_string());
            if !owner.is_empty() {
                state
                    .fragment_label_rewrites
                    .insert((owner.to_string(), explicit.clone()), candidate.clone());
            }
            return (candidate, Some(explicit));
        }
        if !state.deferred_labels.contains(&explicit) {
            state.deferred_labels.push(explicit.clone());
        }
        state
            .deferred_label_owners
            .insert(explicit.clone(), owner.to_string());
        return (explicit, None);
    }
    let mut label = fallback.to_string();
    let mut suffix = 2;
    while state.deferred_labels.contains(&label) || state.deferred_label_owners.contains_key(&label)
    {
        label = format!("{fallback}_{suffix}");
        suffix += 1;
    }
    state.deferred_labels.push(label.clone());
    state
        .deferred_label_owners
        .insert(label.clone(), owner.to_string());
    (label, None)
}

/// The label a patch will carry (for `@stream`).
fn defer_label(state: &mut State, directive: &Directive, fallback: &str) -> String {
    defer_label_with_owner(state, directive, fallback, "").0
}

/// `true` when `@defer` carries a literal `if: false`, meaning the spread is never deferred.
fn is_static_false_defer(directive: &Directive) -> bool {
    matches!(
        directive.argument("if").map(|arg| &arg.value),
        Some(Value::BooleanValue { value: false, .. })
    )
}

/// The `@defer` metadata of a spread or inline fragment at `path`.
fn fragment_defer_spec(
    state: &mut State,
    directive: &Directive,
    path: &[String],
    fragment: Option<&str>,
    owner: &str,
) -> DeferredSpec {
    let fallback = match fragment {
        Some(name) => name.to_string(),
        None => {
            if path.is_empty() {
                "defer_root".to_string()
            } else {
                format!("defer_{}", path.join("_"))
            }
        }
    };
    let if_argument = defer_if_argument(directive);
    let client = if state.config.defer == "client"
        && fragment.is_some()
        && !is_static_false_defer(directive)
    {
        Some(true)
    } else {
        None
    };
    let (label, source_label) = defer_label_with_owner(state, directive, &fallback, owner);
    DeferredSpec {
        label,
        source_label,
        owner_fragment: if owner.is_empty() {
            None
        } else {
            Some(owner.to_string())
        },
        path: path.to_vec(),
        kind: "fragment".to_string(),
        if_value: if_argument,
        fragment: fragment.map(str::to_string),
        initial_count: None,
        client,
    }
}

/// The `@stream` metadata of a list field at `path`.
fn stream_defer_spec(state: &mut State, directive: &Directive, path: &[String]) -> DeferredSpec {
    let count = directive.argument("initialCount").map(|entry| &entry.value);
    let initial_count = match count {
        Some(Value::IntValue { value, .. }) => parse_js_number(value) as i64,
        _ => 0,
    };
    let if_argument = defer_if_argument(directive);
    DeferredSpec {
        label: defer_label(state, directive, &format!("stream_{}", path.join("_"))),
        source_label: None,
        owner_fragment: None,
        path: path.to_vec(),
        kind: "list".to_string(),
        if_value: if_argument,
        fragment: None,
        initial_count: Some(initial_count),
        client: None,
    }
}

/// Rewrites duplicate `@defer(label:)` literals in a cloned transitive fragment definition.
fn rewrite_fragment_defer_labels(
    fragment_name: &str,
    selection_set: &mut SelectionSet,
    rewrites: &std::collections::HashMap<(String, String), String>,
) {
    fn rewrite_directives(
        fragment_name: &str,
        directives: &mut [Directive],
        rewrites: &std::collections::HashMap<(String, String), String>,
    ) {
        for directive in directives {
            if directive.name.value != "defer" {
                continue;
            }
            for arg in &mut directive.arguments {
                if arg.name.value != "label" {
                    continue;
                }
                if let Value::StringValue { value, .. } = &mut arg.value {
                    if let Some(mapped) = rewrites.get(&(fragment_name.to_string(), value.clone()))
                    {
                        *value = mapped.clone();
                    }
                }
            }
        }
    }
    for selection in &mut selection_set.selections {
        match selection {
            Selection::FragmentSpread(spread) => {
                rewrite_directives(fragment_name, &mut spread.directives, rewrites);
            }
            Selection::InlineFragment(inline) => {
                rewrite_directives(fragment_name, &mut inline.directives, rewrites);
                rewrite_fragment_defer_labels(fragment_name, &mut inline.selection_set, rewrites);
            }
            Selection::Field(field) => {
                if let Some(nested) = &mut field.selection_set {
                    rewrite_fragment_defer_labels(fragment_name, nested, rewrites);
                }
            }
        }
    }
}

/// Removes active `@defer`-annotated fragment spreads from a wire operation in `defer: 'client'` mode.
fn strip_client_deferred_spreads(selection_set: &mut SelectionSet) {
    selection_set
        .selections
        .retain(|selection| match selection {
            Selection::FragmentSpread(spread) => !spread.directives.iter().any(|directive| {
                directive.name.value == "defer" && !is_static_false_defer(directive)
            }),
            _ => true,
        });
    for selection in &mut selection_set.selections {
        match selection {
            Selection::Field(field) => {
                if let Some(nested) = &mut field.selection_set {
                    strip_client_deferred_spreads(nested);
                }
            }
            Selection::InlineFragment(inline) => {
                strip_client_deferred_spreads(&mut inline.selection_set);
            }
            Selection::FragmentSpread(_) => {}
        }
    }
}

/// Collects every variable name referenced by `definition` and its remaining transitive fragments.
fn collect_used_variables(
    definition: &Definition,
    documents: &[RawDocument],
    index: &DocumentIndex,
) -> std::collections::HashSet<String> {
    fn visit_value(value: &Value, used: &mut std::collections::HashSet<String>) {
        match value {
            Value::Variable(var) => {
                used.insert(var.name.value.clone());
            }
            Value::ListValue { values, .. } => {
                for entry in values {
                    visit_value(entry, used);
                }
            }
            Value::ObjectValue { fields, .. } => {
                for field in fields {
                    visit_value(&field.value, used);
                }
            }
            _ => {}
        }
    }
    fn visit_directives(directives: &[Directive], used: &mut std::collections::HashSet<String>) {
        for directive in directives {
            for arg in &directive.arguments {
                visit_value(&arg.value, used);
            }
        }
    }
    fn visit_selection(selection_set: &SelectionSet, used: &mut std::collections::HashSet<String>) {
        for selection in &selection_set.selections {
            match selection {
                Selection::Field(field) => {
                    for arg in &field.arguments {
                        visit_value(&arg.value, used);
                    }
                    visit_directives(&field.directives, used);
                    if let Some(nested) = &field.selection_set {
                        visit_selection(nested, used);
                    }
                }
                Selection::InlineFragment(inline) => {
                    visit_directives(&inline.directives, used);
                    visit_selection(&inline.selection_set, used);
                }
                Selection::FragmentSpread(spread) => {
                    for arg in &spread.arguments {
                        visit_value(&arg.value, used);
                    }
                    visit_directives(&spread.directives, used);
                }
            }
        }
    }
    let mut used = std::collections::HashSet::new();
    visit_directives(definition_directives(definition), &mut used);
    visit_selection(definition_selection_set(definition), &mut used);
    for name in transitive_spreads_from_docs(definition, documents, index) {
        if let Some(fragment) = index.fragment_node(documents, &name) {
            visit_directives(&fragment.directives, &mut used);
            visit_selection(&fragment.selection_set, &mut used);
        }
    }
    used
}

/// A copy of `spec` marked as delivered by the defer `metadata`.
fn as_deferred(spec: &FieldSpec, metadata: &DeferredSpec) -> FieldSpec {
    let mut copy = spec.clone();
    copy.defer = Some(metadata.clone());
    copy
}

/// [`as_deferred`] over every field of a selection.
fn mark_deferred_selection(
    selection: &SubscriptionSelection,
    metadata: &DeferredSpec,
) -> SubscriptionSelection {
    let mut fields: JsObject<FieldSpec> = JsObject::new();
    for (name, spec) in selection.fields.iter() {
        let spec = if name == TYPENAME {
            spec.clone()
        } else {
            as_deferred(spec, metadata)
        };
        fields.insert(name.to_string(), spec);
    }
    let mut abstract_fields: JsObject<SubscriptionSelection> = JsObject::new();
    for (name, branch) in selection.abstract_fields.iter() {
        abstract_fields.insert(name.to_string(), mark_deferred_selection(branch, metadata));
    }
    SubscriptionSelection {
        fields,
        fragments: selection.fragments.clone(),
        abstract_fields,
        fragment_aliases: selection.fragment_aliases.clone(),
    }
}

/// Specializes only the wire tree. A sole spread leaves no sibling response keys to reorder.
fn inline_leaf_fragments(
    set: &mut SelectionSet,
    parent: &str,
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
) {
    for selection in &mut set.selections {
        let Selection::Field(field) = selection else {
            continue;
        };
        let Some(child) = &mut field.selection_set else {
            continue;
        };
        let Some(ty) = schema.field_type(parent, &field.name.value) else {
            continue;
        };
        let name = named_type_of(ty);
        let [Selection::FragmentSpread(spread)] = child.selections.as_slice() else {
            inline_leaf_fragments(child, name, documents, index, schema);
            continue;
        };
        let Some(fragment) = index.fragment_node(documents, &spread.name.value) else {
            continue;
        };
        if spread.directives.is_empty()
            && spread.arguments.is_empty()
            && fragment.type_condition.name.value == name
            && fragment.directives.is_empty()
            && fragment.variable_definitions.is_empty()
            && fragment.selection_set.selections.iter().all(|entry| {
                matches!(entry, Selection::Field(leaf) if leaf.selection_set.is_none()
                    && leaf.directives.is_empty())
            })
        {
            child.clone_from(&fragment.selection_set);
        }
    }
}

/// The immutable state one `printRaw` call threads through the printer.
struct PrintState<'a> {
    schema: &'a SchemaIndex,
    paginated: &'a [PaginatedField],
    list_fragments: Vec<String>,
    /// The cursor variables the operation has to declare for its `@paginate` field.
    injected_variables: &'a InjectedVariables,
    /// Keep the compiler's own directives (`@paginate`, `@list`, …) in the printed
    /// text. `true` only while the companion clone is being generated: its **text** is
    /// re-parsed to build the companion's IR, so the directives have to survive, while
    /// the artifact's final `raw` still strips them.
    keep_compiler_directives: bool,
}

/// The per-selection-set options of the printer.
struct PrintOptions {
    parent_type: String,
    path: Vec<String>,
    depth: usize,
    source_order: bool,
    fragment_definition: bool,
    inline_fragment: bool,
}

/// One entry of a printed selection set.
struct Entry {
    name: String,
    text: String,
    spread: bool,
}

/// Prints a document's `raw`: the definition plus every transitively referenced
/// fragment, joined by a blank line with a trailing newline (§4.4a).
pub fn print_raw(
    document: &RawDocument,
    definition: &Definition,
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
    paginated: &[PaginatedField],
    injected_variables: &InjectedVariables,
) -> String {
    let _ = document;
    let state = PrintState {
        schema,
        paginated,
        list_fragments: list_fragment_names(index.lists.keys().into_iter()),
        injected_variables,
        keep_compiler_directives: false,
    };
    let source_order = matches!(definition, Definition::Fragment(_));
    if fragment_arguments::needs_resolution(definition, documents, index) {
        let resolution =
            fragment_arguments::resolve_definition(definition, documents, index, schema, true);
        let mut parts = vec![print_definition(&resolution.root, &state, source_order)];
        for fragment in &resolution.fragments {
            parts.push(print_definition(
                &Definition::Fragment(fragment.definition.clone()),
                &state,
                false,
            ));
        }
        return parts.join("");
    }
    let mut parts = vec![print_definition(definition, &state, source_order)];
    for name in transitive_spreads_from_docs(definition, documents, index) {
        if let Some(fragment) = index.fragment_node(documents, &name) {
            parts.push(print_definition(
                &Definition::Fragment(fragment.clone()),
                &state,
                false,
            ));
        }
    }
    parts.join("")
}

/// Transitive spreads computed directly from `documents` so stripped client-mode `@defer` spreads
/// are omitted from the printed wire document.
fn transitive_spreads_from_docs(
    definition: &Definition,
    documents: &[RawDocument],
    index: &DocumentIndex,
) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    fn walk(documents: &[RawDocument], index: &DocumentIndex, name: &str, found: &mut Vec<String>) {
        if found.iter().any(|entry| entry == name) {
            return;
        }
        let Some(fragment) = index.fragment_node(documents, name) else {
            return;
        };
        found.push(name.to_string());
        for nested in spread_names(&fragment.selection_set) {
            walk(documents, index, &nested, found);
        }
    }
    for spread in spread_names(definition_selection_set(definition)) {
        walk(documents, index, &spread, &mut found);
    }
    if let Definition::Fragment(node) = definition {
        found.retain(|name| name != &node.name.value);
    }
    found.sort();
    found
}

/// Every `<list>_<action>` fragment name the project's lists generate.
pub fn list_fragment_names<'a>(lists: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut names = Vec::new();
    for name in lists {
        for action in ["insert", "remove", "toggle", "upsert"] {
            names.push(format!("{name}_{action}"));
        }
    }
    names
}

/// Prints a fragment's canonical sorted wire definition (`fragment Name on Type{...}`),
/// matching what operations emit when they transitively reference it.
pub(crate) fn print_fragment_wire_sdl(
    document: &IrDocument,
    schema: &SchemaIndex,
    list_fragments: &[String],
) -> Option<String> {
    if document.kind != ArtifactKind::Fragment || !document.input.fields.is_empty() {
        return None;
    }
    let definition = document.document.ast.definitions.first()?;
    if matches!(
        definition,
        Definition::Fragment(fragment)
            if fragment
                .directives
                .iter()
                .any(|directive| directive.name.value == "arguments")
    ) {
        return None;
    }
    let empty = InjectedVariables::new();
    let state = PrintState {
        schema,
        paginated: &[],
        list_fragments: list_fragments.to_vec(),
        injected_variables: &empty,
        keep_compiler_directives: false,
    };
    Some(print_definition(definition, &state, false))
}

/// Prints a paginated fragment's internal clone (§3): the fragment's own text with
/// every `@paginate` field binding the canonical page variables and its connection
/// carrying the injected `pageInfo`.
pub fn print_companion_clone(
    node: &FragmentDefinition,
    schema: &SchemaIndex,
    paginated: &[PaginatedField],
    list_fragments: &[String],
) -> String {
    let empty = InjectedVariables::new();
    let state = PrintState {
        schema,
        paginated,
        list_fragments: list_fragments.to_vec(),
        injected_variables: &empty,
        keep_compiler_directives: true,
    };
    print_definition(&Definition::Fragment(node.clone()), &state, true)
}

/// One definition plus its (sorted or source-ordered) selection set.
///
/// A type system definition has no root selection; the extraction rejects such a
/// document before any IR is printed, and the shared empty set keeps the match total.
fn print_definition(definition: &Definition, state: &PrintState, source_order: bool) -> String {
    static EMPTY: SelectionSet = SelectionSet {
        selections: Vec::new(),
        loc: None,
    };
    let (header, root, selection_set, is_fragment) = match definition {
        Definition::Fragment(node) => (
            format!(
                "fragment {} on {}",
                node.name.value, node.type_condition.name.value
            ),
            node.type_condition.name.value.clone(),
            &node.selection_set,
            true,
        ),
        Definition::Operation(node) => (
            format!(
                "{}{}{}",
                node.operation.as_str(),
                match &node.name {
                    Some(name) => format!(" {}", name.value),
                    None => String::new(),
                },
                print_variables(node, state),
            ),
            root_type_of(operation_kind(node.operation), state.schema),
            &node.selection_set,
            false,
        ),
        Definition::TypeSystem(_) => (String::new(), String::new(), &EMPTY, false),
    };
    let body = print_selections(
        selection_set,
        state,
        &PrintOptions {
            parent_type: root,
            path: Vec::new(),
            depth: 1,
            source_order,
            fragment_definition: is_fragment,
            inline_fragment: false,
        },
    );
    format!("{header}{{{body}}}")
}

/// The artifact kind of an operation type.
fn operation_kind(operation: OperationType) -> ArtifactKind {
    match operation {
        OperationType::Query => ArtifactKind::Query,
        OperationType::Mutation => ArtifactKind::Mutation,
        OperationType::Subscription => ArtifactKind::Subscription,
    }
}

/// The declared order of the injected page variables: the four cursors canonically, then any
/// other binding (an offset field's `limit`/`offset`) in the order the plan recorded it.
fn injected_variable_order<'a>(state: &'a PrintState) -> Vec<&'a str> {
    injected_variable_order_from(state.injected_variables)
}

/// [`injected_variable_order`] over a bare binding list.
fn injected_variable_order_from<'a>(injected: &'a InjectedVariables) -> Vec<&'a str> {
    let mut names: Vec<&str> = CURSOR_ARGUMENTS
        .iter()
        .copied()
        .filter(|name| map_get(injected, name).is_some())
        .collect();
    for (name, _) in injected {
        if !names.contains(&name.as_str()) {
            names.push(name.as_str());
        }
    }
    names
}

/// `($a: Int = 1, $b: String)`, with the injected cursor variables appended.
fn print_variables(definition: &OperationDefinition, state: &PrintState) -> String {
    let variables = &definition.variable_definitions;
    let mut parts: Vec<String> = variables.iter().map(print_variable_definition).collect();
    for name in injected_variable_order(state) {
        let Some(variable) = map_get(state.injected_variables, name) else {
            continue;
        };
        if variables
            .iter()
            .any(|entry| entry.variable.name.value == *name)
        {
            continue;
        }
        let value = match &variable.value {
            None => String::new(),
            Some(value) => format!(" = {}", print_graphql_value(value)),
        };
        parts.push(format!("${name}: {}{value}", variable.type_name));
    }
    if parts.is_empty() {
        String::new()
    } else {
        format!("({})", parts.join(", "))
    }
}

/// One variable definition, as graphql-js prints it.
fn print_variable_definition(node: &VariableDefinition) -> String {
    let mut text = format!(
        "${}: {}",
        node.variable.name.value,
        print_type_node(&node.type_node)
    );
    if let Some(default) = &node.default_value {
        text.push_str(&format!(" = {}", print_value(default)));
    }
    if !node.directives.is_empty() {
        let directives: Vec<String> = node.directives.iter().map(print_directive).collect();
        text.push(' ');
        text.push_str(&directives.join(" "));
    }
    text
}

/// One directive, as graphql-js prints it: `@name(a: 1)`.
fn print_directive(node: &Directive) -> String {
    let arguments: Vec<String> = node.arguments.iter().map(print_argument).collect();
    if arguments.is_empty() {
        format!("@{}", node.name.value)
    } else {
        format!("@{}({})", node.name.value, arguments.join(", "))
    }
}

/// One argument, as graphql-js prints it: `name: value`.
fn print_argument(node: &Argument) -> String {
    format!("{}: {}", node.name.value, print_value(&node.value))
}

/// One already-normalized GraphQL value, as graphql-js prints a value node.
///
/// The block-string form cannot be recovered from a [`GraphQLValue`], which stores
/// the decoded string; a block-string cursor default therefore prints quoted.
fn print_graphql_value(value: &GraphQLValue) -> String {
    match value {
        GraphQLValue::Variable { name } => format!("${name}"),
        GraphQLValue::IntValue { value }
        | GraphQLValue::FloatValue { value }
        | GraphQLValue::EnumValue { value } => value.clone(),
        GraphQLValue::StringValue { value } => print_string(value),
        GraphQLValue::BooleanValue { value } => if *value { "true" } else { "false" }.to_string(),
        GraphQLValue::NullValue => "null".to_string(),
        GraphQLValue::ListValue { values } => {
            let values: Vec<String> = values.iter().map(print_graphql_value).collect();
            format!("[{}]", values.join(", "))
        }
        GraphQLValue::ObjectValue { fields } => {
            let fields: Vec<String> = fields
                .iter()
                .map(|(name, value)| format!("{name}: {}", print_graphql_value(value)))
                .collect();
            format!("{{{}}}", fields.join(", "))
        }
    }
}

/// `printString` from `language/printString.js`: control characters and
/// `"`/`\`/DEL/C1 escaped, everything else literal.
fn print_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for character in text.chars() {
        let code = character as u32;
        match code {
            0x08 => out.push_str("\\b"),
            0x09 => out.push_str("\\t"),
            0x0a => out.push_str("\\n"),
            0x0c => out.push_str("\\f"),
            0x0d => out.push_str("\\r"),
            0x22 => out.push_str("\\\""),
            0x5c => out.push_str("\\\\"),
            _ if code <= 0x1f || (0x7f..=0x9f).contains(&code) => {
                out.push_str(&format!("\\u{code:04X}"))
            }
            _ => out.push(character),
        }
    }
    out.push('"');
    out
}

/// One printed selection set, one entry per line.
fn print_selections(
    selection_set: &SelectionSet,
    state: &PrintState,
    options: &PrintOptions,
) -> String {
    let mut entries: Vec<Entry> = Vec::new();
    let mut present: Vec<String> = Vec::new();
    let paginated_here = state
        .paginated
        .iter()
        .any(|entry| entry.path == options.path && entry.method == "cursor");
    let parent_path: &[String] = if options.path.is_empty() {
        &[]
    } else {
        &options.path[..options.path.len() - 1]
    };
    let is_edge = options.path.last().is_some_and(|name| name == "edges")
        && state
            .paginated
            .iter()
            .any(|entry| entry.path == parent_path && entry.mode == "SinglePage");
    let is_page_info = options.path.last().is_some_and(|name| name == "pageInfo")
        && state
            .paginated
            .iter()
            .any(|entry| entry.path == parent_path);

    for selection in &selection_set.selections {
        match selection {
            Selection::FragmentSpread(node) => {
                if state
                    .list_fragments
                    .iter()
                    .any(|name| name == &node.name.value)
                {
                    continue;
                }
                entries.push(Entry {
                    name: node.name.value.clone(),
                    text: print_spread(node),
                    spread: true,
                });
            }
            Selection::InlineFragment(node) => {
                let condition = node
                    .type_condition
                    .as_ref()
                    .map(|entry| entry.name.value.clone());
                let inner = print_selections(
                    &node.selection_set,
                    state,
                    &PrintOptions {
                        parent_type: condition
                            .clone()
                            .unwrap_or_else(|| options.parent_type.clone()),
                        path: options.path.clone(),
                        depth: options.depth + 1,
                        source_order: options.source_order,
                        fragment_definition: false,
                        inline_fragment: true,
                    },
                );
                let head = format!(
                    "...{}{}",
                    match &condition {
                        Some(condition) => format!(" on {condition}"),
                        None => String::new(),
                    },
                    print_pass_through_directives(&node.directives),
                );
                entries.push(Entry {
                    name: condition.unwrap_or_default(),
                    text: format!("{head}{{{inner}}}"),
                    spread: true,
                });
            }
            Selection::Field(node) => {
                let response_key = node.response_key().to_string();
                present.push(response_key.clone());
                let text = print_field(node, state, options, &response_key);
                entries.push(Entry {
                    name: response_key,
                    text,
                    spread: false,
                });
            }
        }
    }

    if is_edge && !present.iter().any(|name| name == "cursor") {
        entries.push(Entry {
            name: "cursor".to_string(),
            text: "cursor".to_string(),
            spread: false,
        });
    }
    if is_page_info {
        for name in ["endCursor", "hasNextPage", "hasPreviousPage", "startCursor"] {
            if !present.iter().any(|present_name| present_name == name) {
                entries.push(Entry {
                    name: name.to_string(),
                    text: name.to_string(),
                    spread: false,
                });
            }
        }
    }
    if paginated_here && !present.iter().any(|name| name == "pageInfo") {
        entries.push(Entry {
            name: "pageInfo".to_string(),
            text: "pageInfo{__typename endCursor hasNextPage hasPreviousPage startCursor}"
                .to_string(),
            spread: false,
        });
    }
    if paginated_here && !present.iter().any(|name| name == "edges") {
        if let Some(edges_type) = state.schema.field_type(&options.parent_type, "edges") {
            let mut element = edges_type;
            loop {
                match element {
                    TypeNode::List(inner) => element = &inner.type_node,
                    TypeNode::NonNull(inner) => element = &inner.type_node,
                    TypeNode::Named(_) => break,
                }
            }
            let node_type = state.schema.field_type(named_type_of(element), "node");
            let node = match node_type {
                None => String::new(),
                Some(node_type) => {
                    let node_name = named_type_of(node_type);
                    let mut inner: Vec<&str> = vec![TYPENAME];
                    inner.extend(leaf_key_fields(state.schema, node_name));
                    format!(" node{{{}}}", inner.join(" "))
                }
            };
            entries.push(Entry {
                name: "edges".to_string(),
                text: format!("edges{{{TYPENAME}{node}}}"),
                spread: false,
            });
        }
    }
    if !state.keep_compiler_directives
        && !options.inline_fragment
        && (!options.path.is_empty() || options.fragment_definition)
    {
        for name in leaf_key_fields(state.schema, &options.parent_type) {
            if present.iter().any(|existing| existing == name)
                || selection_set_has_field(selection_set, name)
            {
                continue;
            }
            entries.push(Entry {
                name: name.to_string(),
                text: name.to_string(),
                spread: false,
            });
            present.push(name.to_string());
        }
    }
    if !present.iter().any(|name| name == TYPENAME)
        && (!options.path.is_empty() || options.source_order || options.fragment_definition)
    {
        entries.push(Entry {
            name: TYPENAME.to_string(),
            text: TYPENAME.to_string(),
            spread: false,
        });
    }

    let ordered = if options.source_order {
        entries
    } else {
        sort_entries(entries)
    };
    let mut out = String::new();
    for entry in &ordered {
        if !out.is_empty() && !out.ends_with('}') && !entry.text.starts_with("...") {
            out.push(' ');
        }
        out.push_str(&entry.text);
    }
    out
}

/// Operations print sorted with `__typename` first and spreads last (§4.6).
fn sort_entries(entries: Vec<Entry>) -> Vec<Entry> {
    let mut typename: Vec<Entry> = Vec::new();
    let mut fields: Vec<Entry> = Vec::new();
    let mut spreads: Vec<Entry> = Vec::new();
    for entry in entries {
        if entry.spread {
            spreads.push(entry);
        } else if entry.name == TYPENAME {
            typename.push(entry);
        } else {
            fields.push(entry);
        }
    }
    fields.sort_by(|a, b| crate::naming::compare_names(&a.name, &b.name));
    spreads.sort_by(|a, b| crate::naming::compare_names(&a.name, &b.name));
    typename.into_iter().chain(fields).chain(spreads).collect()
}

/// One field, with its arguments, directives and nested selection.
fn print_field(
    node: &Field,
    state: &PrintState,
    options: &PrintOptions,
    response_key: &str,
) -> String {
    let path: Vec<String> = options
        .path
        .iter()
        .cloned()
        .chain([response_key.to_string()])
        .collect();
    let paginated_here = state.paginated.iter().find(|entry| entry.path == path);
    let args: Vec<String> = match paginated_here {
        Some(entry) => page_argument_plan(node, &entry.method).arguments,
        None => node.arguments.iter().map(print_argument).collect(),
    };
    let alias = match &node.alias {
        Some(alias) => format!("{}: ", alias.value),
        None => String::new(),
    };
    let directives = if state.keep_compiler_directives {
        print_compiler_directives(&node.directives)
    } else {
        print_pass_through_directives(&node.directives)
    };
    let head = format!(
        "{alias}{}{}{}",
        node.name.value,
        if args.is_empty() {
            String::new()
        } else {
            format!("({})", args.join(", "))
        },
        directives,
    );
    let Some(selection_set) = &node.selection_set else {
        return head;
    };
    let named = state
        .schema
        .field_type(&options.parent_type, &node.name.value);
    let inner = print_selections(
        selection_set,
        state,
        &PrintOptions {
            parent_type: match named {
                Some(node) => named_type_of(node).to_string(),
                None => options.parent_type.clone(),
            },
            path,
            depth: options.depth + 1,
            source_order: options.source_order,
            fragment_definition: false,
            inline_fragment: false,
        },
    );
    format!("{head}{{{inner}}}")
}

/// Leaf key fields declared on `type_name` that can be injected into wire selections.
fn leaf_key_fields<'a>(schema: &'a SchemaIndex, type_name: &str) -> Vec<&'a str> {
    schema
        .key_fields_for_type(type_name)
        .iter()
        .filter(|name| {
            schema
                .field_type(type_name, name)
                .is_some_and(|field_type| schema.is_leaf(named_type_of(field_type)))
        })
        .map(String::as_str)
        .collect()
}

/// True when `selection_set` already selects `name` directly or inside an inline fragment.
fn selection_set_has_field(selection_set: &SelectionSet, name: &str) -> bool {
    selection_set
        .selections
        .iter()
        .any(|selection| match selection {
            Selection::Field(field) => field.response_key() == name,
            Selection::InlineFragment(inline) => {
                selection_set_has_field(&inline.selection_set, name)
            }
            Selection::FragmentSpread(_) => false,
        })
}

/// A fragment spread without its compiler-only directives.
fn print_spread(node: &FragmentSpread) -> String {
    format!(
        "...{}{}{}",
        node.name.value,
        print_pass_through_directives(&node.directives),
        print_when_condition(node),
    )
}

/// `@when(argument: "x")` → `@include(if: $x)`, `@when_not(argument: "x")` → `@skip(if: $x)`.
fn print_when_condition(node: &FragmentSpread) -> String {
    let mut parts: Vec<String> = Vec::new();
    for directive in &node.directives {
        let name = directive.name.value.as_str();
        if name != "when" && name != "when_not" {
            continue;
        }
        let Some(variable) = directive_string_argument(Some(directive), "argument") else {
            continue;
        };
        parts.push(if name == "when" {
            format!(" @include(if: ${variable})")
        } else {
            format!(" @skip(if: ${variable})")
        });
    }
    parts.join("")
}

/// The `@include`/`@skip` directives of a node, printed for `raw`.
fn print_pass_through_directives(directives: &[Directive]) -> String {
    directives
        .iter()
        .filter(|directive| PASS_THROUGH_DIRECTIVES.contains(&directive.name.value.as_str()))
        .map(|directive| format!(" {}", print_directive(directive)))
        .collect::<Vec<String>>()
        .join("")
}

/// Every directive the compiler owns, as written (`@paginate`, `@list`, `@includeListID`).
fn print_compiler_directives(directives: &[Directive]) -> String {
    directives
        .iter()
        .filter(|directive| !PASS_THROUGH_DIRECTIVES.contains(&directive.name.value.as_str()))
        .map(|directive| format!(" {}", print_directive(directive)))
        .collect::<Vec<String>>()
        .join("")
}

/// The operation type of a definition, for the IR's root selection.
pub fn operation_type_of(definition: &Definition) -> Option<OperationType> {
    match definition {
        Definition::Operation(node) => Some(node.operation),
        Definition::Fragment(_) => None,
        Definition::TypeSystem(_) => None,
    }
}

/// `true` when a field spec is the injected `__typename`.
///
/// True for the compiler-injected `__typename` spec (by identity). A user field the
/// document aliases *to* `__typename` looks the same structurally but is a normal
/// selected field, so it must keep its `visible: true` in the artifact.
pub fn is_injected_typename(spec: &FieldSpec) -> bool {
    spec.key_raw == TYPENAME && spec.visible != Some(true) && spec.selection.is_none()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn injected_typename_needs_the_invisible_shape() {
        assert!(is_injected_typename(&typename_spec()));
        let mut masked = typename_spec();
        masked.visible = Some(false);
        assert!(is_injected_typename(&masked));
        let aliased = FieldSpec {
            type_name: "String".to_string(),
            modifiers: "String!".to_string(),
            key_raw: TYPENAME.to_string(),
            visible: Some(true),
            ..Default::default()
        };
        assert!(!is_injected_typename(&aliased));
    }

    #[test]
    fn print_string_matches_graphql_js() {
        assert_eq!(print_string("abc"), "\"abc\"");
        assert_eq!(print_string("a\nb"), "\"a\\nb\"");
        assert_eq!(print_string("\u{7f}"), "\"\\u007F\"");
        assert_eq!(print_string("\u{1}"), "\"\\u0001\"");
        assert_eq!(print_string("é"), "\"é\"");
    }

    #[test]
    fn joining_paths_uses_dots() {
        assert_eq!(key(&[]), "");
        assert_eq!(key(&["a".to_string(), "b".to_string()]), "a.b");
        assert_eq!(key_of(&[], "id"), "id");
        assert_eq!(key_of(&["a".to_string()], "id"), "a.id");
    }

    #[test]
    fn map_set_keeps_the_first_position() {
        let mut entries: Vec<(String, i32)> = Vec::new();
        map_set(&mut entries, "a".to_string(), 1);
        map_set(&mut entries, "b".to_string(), 2);
        map_set(&mut entries, "a".to_string(), 3);
        assert_eq!(entries, vec![("a".to_string(), 3), ("b".to_string(), 2)]);
    }

    #[test]
    fn dedupe_is_first_position_last_value() {
        let deduped = dedupe_by(vec![("a", 1), ("b", 2), ("a", 3)], |entry| {
            entry.0.to_string()
        });
        assert_eq!(deduped, vec![("a", 3), ("b", 2)]);
    }

    #[test]
    fn print_selections_injects_missing_leaf_key_fields_matching_inject_keys() {
        use crate::config::{RustConfig, TypeConfig};
        use crate::extract::SourceFile;
        use crate::request::{CompileOptions, CompileRequest, SchemaInput};

        let mut config = RustConfig::default();
        config.types.insert(
            "Singleton".to_string(),
            TypeConfig {
                keys: Some(vec![TYPENAME.to_string()]),
                ..Default::default()
            },
        );
        let schema_sdl = r#"
            interface Node { id: ID! }
            type Query {
                id: ID!
                node(id: ID!): Node
                systemState: SystemState!
                article: Article!
                composite: Composite!
                embedded: Embedded!
                singleton: Singleton!
            }
            type Mutation {
                translateArticle(text: String!): TranslatePayload!
            }
            type SystemState implements Node { id: ID! status: String! }
            type Article @key(fields: ["slug"]) { slug: String! title: String! }
            type Composite @key(fields: ["orgId", "number"]) { orgId: ID! number: Int! label: String! }
            type Embedded { note: String! }
            type Singleton { version: String! }
            type TranslatePayload { article: SystemState! }
        "#;
        let query_source = r#"
            query StatusQuery {
                systemState {
                    status
                    ... on SystemState {
                        status
                    }
                }
                aliased: systemState {
                    stateId: id
                    status
                }
                article { title }
                composite { orgId label }
                embedded { note }
                singleton { version }
                spreadState: systemState { ...StateStatus }
                nodeWithInlineKey: node(id: "1") {
                    ... on SystemState {
                        id
                        status
                    }
                }
                nodeWithoutKey: node(id: "2") {
                    ... on SystemState {
                        status
                    }
                }
            }
        "#;
        let mutation_source = r#"
            mutation Translate($text: String!) {
                translateArticle(text: $text) {
                    article { status }
                }
            }
        "#;
        let fragment_source = r#"
            fragment StateStatus on SystemState {
                status
            }
        "#;
        let make_file = |relative: &str, text: &str| SourceFile {
            absolute: format!("/project/{relative}"),
            relative: relative.to_string(),
            text: text.to_string(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        };
        let response = crate::compile(&CompileRequest {
            route_documents: None,
            config,
            schema: SchemaInput {
                sdl: schema_sdl.to_string(),
                file: "/project/schema.graphql".to_string(),
            },
            files: Some(vec![
                make_file("src/StatusQuery.gql", query_source),
                make_file("src/Translate.gql", mutation_source),
                make_file("src/StateStatus.gql", fragment_source),
            ]),
            options: CompileOptions {
                check: false,
                persisted: false,
                files: None,
                include_ir: true,
                save_cache: false,
            },
            persisted_committed: None,
            persisted_path: None,
            cache: None,
            sources: None,
        });
        assert!(
            response.diagnostics.is_empty(),
            "unexpected diagnostics: {:?}",
            response.diagnostics
        );
        let ir = response.ir_documents.as_ref().expect("ir_documents");
        let status_query = ir
            .iter()
            .find(|doc| doc.name == "StatusQuery")
            .expect("StatusQuery");
        let translate = ir
            .iter()
            .find(|doc| doc.name == "Translate")
            .expect("Translate");
        let fragment = ir
            .iter()
            .find(|doc| doc.name == "StateStatus")
            .expect("StateStatus");
        let fragment_file = response
            .files
            .iter()
            .find(|file| file.path == "artifacts/StateStatus.ts")
            .expect("StateStatus artifact");

        assert_eq!(
            status_query.raw,
            "query StatusQuery{aliased: systemState{__typename id stateId: id status}article{__typename slug title}composite{__typename label number orgId}embedded{__typename note}nodeWithInlineKey: node(id: \"1\"){__typename... on SystemState{__typename id status}}nodeWithoutKey: node(id: \"2\"){__typename id... on SystemState{__typename status}}singleton{__typename version}spreadState: systemState{__typename id...StateStatus}systemState{__typename id status... on SystemState{__typename status}}}fragment StateStatus on SystemState{__typename id status}"
        );
        assert_eq!(
            translate.raw,
            "mutation Translate($text: String!){translateArticle(text: $text){__typename article{__typename id status}}}"
        );
        assert!(
            fragment.raw.contains("id"),
            "fragment raw must include injected id: {}",
            fragment.raw
        );
        assert!(
            fragment_file.contents.contains(
                "export const _r = \"fragment StateStatus on SystemState{__typename id status}\""
            ),
            "fragment _r must include injected id: {}",
            fragment_file.contents
        );

        let field_has = |selection: &SubscriptionSelection, parent: &str, key: &str| {
            selection
                .fields
                .get(parent)
                .and_then(|spec| spec.selection.as_ref())
                .is_some_and(|child| child.fields.contains_key(key))
        };
        assert!(!status_query.selection.fields.contains_key("id"));
        assert!(field_has(&status_query.selection, "systemState", "id"));
        assert!(field_has(&status_query.selection, "aliased", "id"));
        assert!(field_has(&status_query.selection, "article", "slug"));
        assert!(field_has(&status_query.selection, "composite", "number"));
        assert!(!field_has(&status_query.selection, "embedded", "id"));
        assert!(!field_has(&status_query.selection, "singleton", "id"));
        assert!(!field_has(
            &status_query.selection,
            "nodeWithInlineKey",
            "id"
        ));
        assert!(field_has(&status_query.selection, "nodeWithoutKey", "id"));
        let translate_article = translate
            .selection
            .fields
            .get("translateArticle")
            .and_then(|spec| spec.selection.as_ref())
            .expect("translateArticle selection");
        assert!(field_has(translate_article, "article", "id"));
        assert!(fragment.selection.fields.contains_key("id"));
    }
}
