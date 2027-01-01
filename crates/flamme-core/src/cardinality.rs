//! Static list-cardinality analysis (`flamme explain` and `flamme diff`).
//!
//! Walks an operation or fragment AST against a [`SchemaIndex`] and classifies every
//! list or Relay connection field into one of four honest bound kinds:
//! - `literal`: guaranteed non-negative integer literal cap (never on `@paginate` fields),
//! - `default`: overridable default cap (variable with integer default, or `@paginate` literal),
//! - `variable`: runtime-controlled variable cap with no static default,
//! - `unbounded`: no static or variable cap (or an unbounded nested list dimension).
//!
//! Nested list bounds are multiplied only when justified: two `literal` bounds multiply to a
//! `literal` product, any `literal`/`default` mix multiplies to an overridable `default` product,
//! and any `variable` or `unbounded` factor propagates honestly without fabricating a numeric cap.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::graphql::ast::{
    Argument, Definition, Document, Field, FragmentDefinition, Selection, SelectionSet, Value,
};
use crate::graphql::parse_document;
use crate::schema::{
    SchemaField, SchemaIndex, SchemaIndexOptions, SchemaTypeKind, build_schema_index, list_depth,
    type_ref_string,
};
use crate::validate::find_directive;

const LIMIT_ARGUMENT_NAMES: &[&str] = &[
    "first",
    "last",
    "limit",
    "take",
    "count",
    "pageSize",
    "perPage",
    "size",
    "max",
    "maxResults",
];

/// Honest static bound kind for one list or Relay connection field.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CardinalityBoundKind {
    Literal,
    Default,
    Variable,
    Unbounded,
}

impl CardinalityBoundKind {
    /// Ordering rank from tightest (`Literal`) to loosest (`Unbounded`).
    pub fn severity_rank(self) -> u8 {
        match self {
            CardinalityBoundKind::Literal => 0,
            CardinalityBoundKind::Default => 1,
            CardinalityBoundKind::Variable => 2,
            CardinalityBoundKind::Unbounded => 3,
        }
    }
}

/// Static upper bound on one list selection or multiplied nested path.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardinalityBound {
    pub kind: CardinalityBoundKind,
    /// Numeric upper bound when `kind` is `literal` or `default`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub value: Option<u64>,
    /// Limit argument name that supplied this bound, when applicable.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub argument: Option<String>,
    /// Variable name backing a `default` or `variable` bound, when applicable.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub variable: Option<String>,
}

impl CardinalityBound {
    pub fn literal(value: u64, argument: Option<String>) -> Self {
        Self {
            kind: CardinalityBoundKind::Literal,
            value: Some(value),
            argument,
            variable: None,
        }
    }

    pub fn default_bound(value: u64, argument: Option<String>, variable: Option<String>) -> Self {
        Self {
            kind: CardinalityBoundKind::Default,
            value: Some(value),
            argument,
            variable,
        }
    }

    pub fn variable(argument: Option<String>, variable: Option<String>) -> Self {
        Self {
            kind: CardinalityBoundKind::Variable,
            value: None,
            argument,
            variable,
        }
    }

    pub fn unbounded() -> Self {
        Self {
            kind: CardinalityBoundKind::Unbounded,
            value: None,
            argument: None,
            variable: None,
        }
    }

    /// Formats the bound concisely for CLI/Markdown summaries (e.g. `literal(20)`, `default(50)`, `variable`, `unbounded`).
    pub fn display_short(&self) -> String {
        match (self.kind, self.value) {
            (CardinalityBoundKind::Literal, Some(v)) => format!("literal({v})"),
            (CardinalityBoundKind::Default, Some(v)) => format!("default({v})"),
            (CardinalityBoundKind::Literal, None) => "literal".to_string(),
            (CardinalityBoundKind::Default, None) => "default".to_string(),
            (CardinalityBoundKind::Variable, _) => "variable".to_string(),
            (CardinalityBoundKind::Unbounded, _) => "unbounded".to_string(),
        }
    }

    /// Compares two bounds from tightest to loosest (higher means costlier / less constrained).
    pub fn compare_cost(&self, other: &Self) -> std::cmp::Ordering {
        self.kind
            .severity_rank()
            .cmp(&other.kind.severity_rank())
            .then_with(|| self.value.cmp(&other.value))
    }
}

/// One list or Relay connection selection analyzed inside a document.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardinalityEntry {
    /// Response field path from the document root.
    pub path: Vec<String>,
    /// Declared GraphQL return type of the field.
    pub field_type: String,
    /// `true` when the field returns a Relay connection object rather than a direct `[...]` list.
    pub connection: bool,
    /// 1-based list nesting depth at this field.
    pub depth: u32,
    /// Direct bound declared on this field alone.
    pub own_bound: CardinalityBound,
    /// Multiplied effective bound along the enclosing list path from root.
    pub effective_bound: CardinalityBound,
}

/// Aggregate static list-cardinality report for one operation or fragment.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentCardinality {
    pub lists: Vec<CardinalityEntry>,
    pub max_depth: u32,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub worst_bound: Option<CardinalityBound>,
    pub literal_count: usize,
    pub default_count: usize,
    pub variable_count: usize,
    pub unbounded_count: usize,
}

/// Request payload for the `analyze_cardinality` NAPI/WASI entry point.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardinalityRequest {
    pub schema_sdl: String,
    pub document_raw: String,
    #[serde(default)]
    pub document_name: Option<String>,
    #[serde(default)]
    pub variable_defaults: HashMap<String, i64>,
}

/// Largest exact integer representable in JSON / JavaScript (`2^53 - 1`).
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

/// Multiplies an enclosing list bound with an inner list bound honestly.
pub fn multiply_bounds(
    outer: Option<&CardinalityBound>,
    inner: &CardinalityBound,
) -> CardinalityBound {
    let Some(outer) = outer else {
        return inner.clone();
    };
    match (outer.kind, inner.kind) {
        (CardinalityBoundKind::Unbounded, _) | (_, CardinalityBoundKind::Unbounded) => {
            CardinalityBound::unbounded()
        }
        (CardinalityBoundKind::Variable, _) | (_, CardinalityBoundKind::Variable) => {
            CardinalityBound::variable(None, None)
        }
        (CardinalityBoundKind::Literal, CardinalityBoundKind::Literal) => {
            let a = outer.value.unwrap_or(0);
            let b = inner.value.unwrap_or(0);
            match a
                .checked_mul(b)
                .filter(|&product| product <= MAX_SAFE_INTEGER)
            {
                Some(product) => CardinalityBound::literal(product, None),
                None => CardinalityBound::unbounded(),
            }
        }
        (
            CardinalityBoundKind::Literal | CardinalityBoundKind::Default,
            CardinalityBoundKind::Literal | CardinalityBoundKind::Default,
        ) => {
            let a = outer.value.unwrap_or(0);
            let b = inner.value.unwrap_or(0);
            match a
                .checked_mul(b)
                .filter(|&product| product <= MAX_SAFE_INTEGER)
            {
                Some(product) => CardinalityBound::default_bound(product, None, None),
                None => CardinalityBound::unbounded(),
            }
        }
    }
}

/// Entry point for NAPI/WASI cardinality analysis of one printed or authored GraphQL document.
pub fn analyze_cardinality_request(
    request: &CardinalityRequest,
) -> Result<DocumentCardinality, String> {
    let schema = build_schema_index(
        &request.schema_sdl,
        &SchemaIndexOptions::default(),
        "<schema>",
    )
    .map_err(|err| err.message)?;
    let document = parse_document(&request.document_raw).map_err(|err| err.message)?;
    Ok(analyze_document_cardinality(
        &schema,
        &document,
        request.document_name.as_deref(),
        &request.variable_defaults,
    ))
}

/// Analyzes static list cardinality for an operation or fragment inside `document`.
pub fn analyze_document_cardinality(
    schema: &SchemaIndex,
    document: &Document,
    target_name: Option<&str>,
    extra_defaults: &HashMap<String, i64>,
) -> DocumentCardinality {
    let mut fragments: HashMap<&str, &FragmentDefinition> = HashMap::new();
    for def in &document.definitions {
        if let Definition::Fragment(frag) = def {
            fragments.insert(frag.name.value.as_str(), frag);
        }
    }

    let mut var_defaults: HashMap<String, Option<i64>> = extra_defaults
        .iter()
        .map(|(k, v)| (k.clone(), Some(*v)))
        .collect();

    let root = select_root_definition(document, target_name);
    let Some((root_type, selection_set, root_var_defs)) = root else {
        return DocumentCardinality::default();
    };

    for vdef in root_var_defs {
        let default_int = vdef.default_value.as_ref().and_then(int_value_of);
        var_defaults.insert(vdef.variable.name.value.clone(), default_int);
    }

    let mut walker = CardinalityWalker {
        schema,
        fragments: &fragments,
        var_defaults: &var_defaults,
        entries: Vec::new(),
        path: Vec::new(),
        visited_frags: HashSet::new(),
    };
    walker.walk_selection_set(
        &root_type,
        selection_set,
        WalkScope {
            outer_bound: None,
            depth: 0,
            inside_connection_wrapper: false,
        },
    );

    summarize(walker.entries)
}

fn select_root_definition<'a>(
    document: &'a Document,
    target_name: Option<&str>,
) -> Option<(
    String,
    &'a SelectionSet,
    &'a [crate::graphql::ast::VariableDefinition],
)> {
    if let Some(name) = target_name {
        for def in &document.definitions {
            match def {
                Definition::Operation(op)
                    if op.name.as_ref().map(|n| n.value.as_str()) == Some(name) =>
                {
                    let root_ty = root_type_name(op.operation);
                    return Some((root_ty, &op.selection_set, &op.variable_definitions));
                }
                Definition::Fragment(frag) if frag.name.value == name => {
                    return Some((
                        frag.type_condition.name.value.clone(),
                        &frag.selection_set,
                        &[],
                    ));
                }
                _ => {}
            }
        }
    }
    for def in &document.definitions {
        if let Definition::Operation(op) = def {
            return Some((
                root_type_name(op.operation),
                &op.selection_set,
                &op.variable_definitions,
            ));
        }
    }
    for def in &document.definitions {
        if let Definition::Fragment(frag) = def {
            return Some((
                frag.type_condition.name.value.clone(),
                &frag.selection_set,
                &[],
            ));
        }
    }
    None
}

fn root_type_name(op: crate::graphql::ast::OperationType) -> String {
    match op {
        crate::graphql::ast::OperationType::Query => "Query".to_string(),
        crate::graphql::ast::OperationType::Mutation => "Mutation".to_string(),
        crate::graphql::ast::OperationType::Subscription => "Subscription".to_string(),
    }
}

#[derive(Clone)]
struct WalkScope {
    outer_bound: Option<CardinalityBound>,
    depth: u32,
    inside_connection_wrapper: bool,
}

struct CardinalityWalker<'a> {
    schema: &'a SchemaIndex,
    fragments: &'a HashMap<&'a str, &'a FragmentDefinition>,
    var_defaults: &'a HashMap<String, Option<i64>>,
    entries: Vec<CardinalityEntry>,
    path: Vec<String>,
    visited_frags: HashSet<String>,
}

impl<'a> CardinalityWalker<'a> {
    fn walk_selection_set(
        &mut self,
        parent_type: &str,
        selection_set: &SelectionSet,
        scope: WalkScope,
    ) {
        for selection in &selection_set.selections {
            match selection {
                Selection::Field(field) => {
                    self.walk_field(parent_type, field, &scope);
                }
                Selection::InlineFragment(inline) => {
                    let next_type = inline
                        .type_condition
                        .as_ref()
                        .map(|tc| tc.name.value.as_str())
                        .unwrap_or(parent_type);
                    self.walk_selection_set(next_type, &inline.selection_set, scope.clone());
                }
                Selection::FragmentSpread(spread) => {
                    let name = spread.name.value.as_str();
                    if let Some(frag) = self.fragments.get(name)
                        && self.visited_frags.insert(name.to_string())
                    {
                        self.walk_selection_set(
                            &frag.type_condition.name.value,
                            &frag.selection_set,
                            scope.clone(),
                        );
                        self.visited_frags.remove(name);
                    }
                }
            }
        }
    }

    fn walk_field(&mut self, parent_type: &str, field: &Field, scope: &WalkScope) {
        let field_name = field.name.value.as_str();
        if field_name.starts_with("__") {
            return;
        }
        let Some(field_def) = self
            .schema
            .named_type(parent_type)
            .and_then(|t| t.fields.iter().find(|f| f.name == field_name))
        else {
            return;
        };
        let response_key = field
            .alias
            .as_ref()
            .map(|a| a.value.clone())
            .unwrap_or_else(|| field.name.value.clone());
        let named_return = field_def.type_node.named_type().name.value.clone();
        let ldepth = list_depth(&field_def.type_node);
        let is_conn_wrapper_field =
            scope.inside_connection_wrapper && (field_name == "edges" || field_name == "nodes");

        self.path.push(response_key);

        let is_connection =
            ldepth == 0 && is_connection_field(self.schema, field_def, &named_return);
        let mut next_scope = WalkScope {
            outer_bound: scope.outer_bound.clone(),
            depth: scope.depth,
            inside_connection_wrapper: false,
        };

        if is_connection {
            let own = classify_field_bound(field, field_def, self.var_defaults);
            let effective = multiply_bounds(scope.outer_bound.as_ref(), &own);
            let entry_depth = scope.depth + 1;
            self.entries.push(CardinalityEntry {
                path: self.path.clone(),
                field_type: type_ref_string(&field_def.type_node),
                connection: true,
                depth: entry_depth,
                own_bound: own,
                effective_bound: effective.clone(),
            });
            next_scope = WalkScope {
                outer_bound: Some(effective),
                depth: entry_depth,
                inside_connection_wrapper: true,
            };
        } else if ldepth > 0 && !is_conn_wrapper_field {
            let mut own = classify_field_bound(field, field_def, self.var_defaults);
            if ldepth > 1 {
                own = CardinalityBound::unbounded();
            }
            let effective = multiply_bounds(scope.outer_bound.as_ref(), &own);
            let entry_depth = scope.depth + ldepth as u32;
            self.entries.push(CardinalityEntry {
                path: self.path.clone(),
                field_type: type_ref_string(&field_def.type_node),
                connection: false,
                depth: entry_depth,
                own_bound: own,
                effective_bound: effective.clone(),
            });
            next_scope = WalkScope {
                outer_bound: Some(effective),
                depth: entry_depth,
                inside_connection_wrapper: false,
            };
        }

        if let Some(sub) = &field.selection_set {
            self.walk_selection_set(&named_return, sub, next_scope);
        }

        self.path.pop();
    }
}

fn is_connection_field(schema: &SchemaIndex, field_def: &SchemaField, named_return: &str) -> bool {
    let Some(ret_ty) = schema.named_type(named_return) else {
        return false;
    };
    if !matches!(
        ret_ty.kind,
        SchemaTypeKind::Object | SchemaTypeKind::Interface
    ) {
        return false;
    }
    let has_edges_list = ret_ty
        .fields
        .iter()
        .any(|f| (f.name == "edges" || f.name == "nodes") && list_depth(&f.type_node) > 0);
    if !has_edges_list {
        return false;
    }
    let has_page_info = ret_ty.fields.iter().any(|f| f.name == "pageInfo");
    let accepts_page_arg = field_def.arguments.iter().any(|arg| {
        LIMIT_ARGUMENT_NAMES.contains(&arg.name.as_str())
            && arg.type_node.named_type().name.value == "Int"
    });
    has_page_info || accepts_page_arg
}

fn classify_field_bound(
    field: &Field,
    field_def: &SchemaField,
    var_defaults: &HashMap<String, Option<i64>>,
) -> CardinalityBound {
    let has_paginate = find_directive(&field.directives, "paginate").is_some();
    let int_limit_args: HashSet<&str> = field_def
        .arguments
        .iter()
        .filter(|arg| {
            LIMIT_ARGUMENT_NAMES.contains(&arg.name.as_str())
                && arg.type_node.named_type().name.value == "Int"
        })
        .map(|arg| arg.name.as_str())
        .collect();

    if int_limit_args.is_empty() {
        return CardinalityBound::unbounded();
    }

    let mut concrete_bounds: Vec<CardinalityBound> = Vec::new();
    let mut variable_args: Vec<(String, String)> = Vec::new();
    let mut provided_args: HashSet<&str> = HashSet::new();

    for arg in &field.arguments {
        let arg_name = arg.name.value.as_str();
        if !int_limit_args.contains(arg_name) {
            continue;
        }
        provided_args.insert(arg_name);
        classify_one_limit_arg(
            arg,
            has_paginate,
            var_defaults,
            &mut concrete_bounds,
            &mut variable_args,
        );
    }

    if !concrete_bounds.is_empty() {
        let mut best = concrete_bounds.remove(0);
        for other in concrete_bounds {
            if other.compare_cost(&best) == std::cmp::Ordering::Greater {
                best = other;
            }
        }
        if !variable_args.is_empty() && best.kind == CardinalityBoundKind::Literal {
            best.kind = CardinalityBoundKind::Default;
        }
        return best;
    }

    if let Some((arg_name, var_name)) = variable_args.into_iter().next() {
        return CardinalityBound::variable(Some(arg_name), Some(var_name));
    }

    for schema_arg in &field_def.arguments {
        if int_limit_args.contains(schema_arg.name.as_str())
            && !provided_args.contains(schema_arg.name.as_str())
            && let Some(def_val) = schema_arg.default_value.as_ref().and_then(int_value_of)
            && def_val >= 0
        {
            return CardinalityBound::default_bound(
                def_val as u64,
                Some(schema_arg.name.clone()),
                None,
            );
        }
    }

    CardinalityBound::unbounded()
}

fn classify_one_limit_arg(
    arg: &Argument,
    has_paginate: bool,
    var_defaults: &HashMap<String, Option<i64>>,
    concrete: &mut Vec<CardinalityBound>,
    variables: &mut Vec<(String, String)>,
) {
    let arg_name = arg.name.value.clone();
    match &arg.value {
        Value::IntValue { value, .. } => {
            if let Ok(parsed) = value.parse::<i64>()
                && parsed >= 0
            {
                if has_paginate {
                    concrete.push(CardinalityBound::default_bound(
                        parsed as u64,
                        Some(arg_name.clone()),
                        Some(arg_name),
                    ));
                } else {
                    concrete.push(CardinalityBound::literal(parsed as u64, Some(arg_name)));
                }
            }
        }
        Value::Variable(var) => {
            let var_name = var.name.value.clone();
            if let Some(Some(default_int)) = var_defaults.get(&var_name)
                && *default_int >= 0
            {
                concrete.push(CardinalityBound::default_bound(
                    *default_int as u64,
                    Some(arg_name),
                    Some(var_name),
                ));
            } else {
                variables.push((arg_name, var_name));
            }
        }
        _ => {}
    }
}

fn int_value_of(value: &Value) -> Option<i64> {
    match value {
        Value::IntValue { value, .. } => value.parse::<i64>().ok(),
        _ => None,
    }
}

fn summarize(lists: Vec<CardinalityEntry>) -> DocumentCardinality {
    let mut summary = DocumentCardinality {
        lists,
        ..DocumentCardinality::default()
    };
    for entry in &summary.lists {
        if entry.depth > summary.max_depth {
            summary.max_depth = entry.depth;
        }
        match entry.effective_bound.kind {
            CardinalityBoundKind::Literal => summary.literal_count += 1,
            CardinalityBoundKind::Default => summary.default_count += 1,
            CardinalityBoundKind::Variable => summary.variable_count += 1,
            CardinalityBoundKind::Unbounded => summary.unbounded_count += 1,
        }
        let replace = match &summary.worst_bound {
            None => true,
            Some(current) => {
                entry.effective_bound.compare_cost(current) == std::cmp::Ordering::Greater
            }
        };
        if replace {
            summary.worst_bound = Some(entry.effective_bound.clone());
        }
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;

    const SDL: &str = r#"
type Query {
  species(first: Int, after: String, last: Int, before: String): SpeciesConnection!
  allSpecies: [Species!]!
  items(limit: Int): [Item!]!
  matrix(limit: Int): [[Int!]!]!
}

type SpeciesConnection {
  edges: [SpeciesEdge!]!
  pageInfo: PageInfo!
}

type SpeciesEdge {
  node: Species!
}

type PageInfo {
  hasNextPage: Boolean!
}

type Species {
  id: ID!
  name: String!
  moves(first: Int, after: String, last: Int, before: String): MoveConnection!
  tags: [String!]!
}

type MoveConnection {
  edges: [MoveEdge!]!
  pageInfo: PageInfo!
}

type MoveEdge {
  node: Move!
}

type Move {
  id: ID!
  name: String!
}

type Item {
  id: ID!
  subItems(limit: Int): [Item!]!
}
"#;

    fn analyze(raw: &str) -> DocumentCardinality {
        analyze_cardinality_request(&CardinalityRequest {
            schema_sdl: SDL.to_string(),
            document_raw: raw.to_string(),
            document_name: None,
            variable_defaults: HashMap::new(),
        })
        .expect("cardinality analysis")
    }

    #[test]
    fn distinguishes_literal_default_paginate_variable_and_unbounded_bounds() {
        let literal = analyze("query Q { items(limit: 10) { id } }");
        assert_eq!(literal.lists.len(), 1);
        assert_eq!(
            literal.lists[0].effective_bound.kind,
            CardinalityBoundKind::Literal
        );
        assert_eq!(literal.lists[0].effective_bound.value, Some(10));

        let paginated_authored =
            analyze("query Q { species(first: 50) @paginate { edges { node { id } } } }");
        assert_eq!(paginated_authored.lists.len(), 1);
        assert!(paginated_authored.lists[0].connection);
        assert_eq!(
            paginated_authored.lists[0].effective_bound.kind,
            CardinalityBoundKind::Default
        );
        assert_eq!(paginated_authored.lists[0].effective_bound.value, Some(50));

        let paginated_lowered = analyze(
            "query Q($first: Int = 50, $after: String, $last: Int, $before: String) { species(first: $first, after: $after, last: $last, before: $before) { edges { node { id } } } }",
        );
        assert_eq!(paginated_lowered.lists.len(), 1);
        assert_eq!(
            paginated_lowered.lists[0].effective_bound.kind,
            CardinalityBoundKind::Default
        );
        assert_eq!(paginated_lowered.lists[0].effective_bound.value, Some(50));

        let variable = analyze("query Q($n: Int!) { items(limit: $n) { id } }");
        assert_eq!(
            variable.lists[0].effective_bound.kind,
            CardinalityBoundKind::Variable
        );
        assert_eq!(variable.lists[0].effective_bound.value, None);

        let unbounded = analyze("query Q { allSpecies { id } }");
        assert_eq!(
            unbounded.lists[0].effective_bound.kind,
            CardinalityBoundKind::Unbounded
        );
        assert_eq!(unbounded.unbounded_count, 1);

        let nested_matrix = analyze("query Q { matrix(limit: 5) }");
        assert_eq!(
            nested_matrix.lists[0].effective_bound.kind,
            CardinalityBoundKind::Unbounded
        );
        assert_eq!(nested_matrix.max_depth, 2);
    }

    #[test]
    fn multiplies_nested_bounds_honestly() {
        let lit_x_lit = analyze("query Q { items(limit: 10) { subItems(limit: 20) { id } } }");
        assert_eq!(lit_x_lit.max_depth, 2);
        assert_eq!(
            lit_x_lit.lists[1].effective_bound.kind,
            CardinalityBoundKind::Literal
        );
        assert_eq!(lit_x_lit.lists[1].effective_bound.value, Some(200));

        let lit_x_default =
            analyze("query Q($sub: Int = 5) { items(limit: 10) { subItems(limit: $sub) { id } } }");
        assert_eq!(
            lit_x_default.lists[1].effective_bound.kind,
            CardinalityBoundKind::Default
        );
        assert_eq!(lit_x_default.lists[1].effective_bound.value, Some(50));

        let lit_x_var =
            analyze("query Q($sub: Int!) { items(limit: 10) { subItems(limit: $sub) { id } } }");
        assert_eq!(
            lit_x_var.lists[1].effective_bound.kind,
            CardinalityBoundKind::Variable
        );
        assert_eq!(lit_x_var.lists[1].effective_bound.value, None);

        let lit_x_unbounded = analyze("query Q { species(first: 10) { edges { node { tags } } } }");
        assert_eq!(lit_x_unbounded.lists.len(), 2);
        assert_eq!(
            lit_x_unbounded.lists[0].effective_bound.kind,
            CardinalityBoundKind::Literal
        );
        assert_eq!(
            lit_x_unbounded.lists[1].effective_bound.kind,
            CardinalityBoundKind::Unbounded
        );
        assert_eq!(
            lit_x_unbounded.worst_bound.as_ref().map(|b| b.kind),
            Some(CardinalityBoundKind::Unbounded)
        );
    }

    #[test]
    fn explicit_null_does_not_inherit_schema_default_and_overflow_is_unbounded() {
        let sdl = r#"
type Query {
  items(limit: Int = 10): [Item!]!
}
type Item {
  id: ID!
  subItems(limit: Int): [Item!]!
}
"#;
        let omitted = analyze_cardinality_request(&CardinalityRequest {
            schema_sdl: sdl.to_string(),
            document_raw: "query Q { items { id } }".to_string(),
            document_name: None,
            variable_defaults: HashMap::new(),
        })
        .expect("omitted");
        assert_eq!(
            omitted.lists[0].effective_bound.kind,
            CardinalityBoundKind::Default
        );
        assert_eq!(omitted.lists[0].effective_bound.value, Some(10));

        let explicit_null = analyze_cardinality_request(&CardinalityRequest {
            schema_sdl: sdl.to_string(),
            document_raw: "query Q { items(limit: null) { id } }".to_string(),
            document_name: None,
            variable_defaults: HashMap::new(),
        })
        .expect("explicit null");
        assert_eq!(
            explicit_null.lists[0].effective_bound.kind,
            CardinalityBoundKind::Unbounded
        );

        let overflow = analyze_cardinality_request(&CardinalityRequest {
            schema_sdl: sdl.to_string(),
            document_raw:
                "query Q { items(limit: 2147483647) { subItems(limit: 2147483647) { id } } }"
                    .to_string(),
            document_name: None,
            variable_defaults: HashMap::new(),
        })
        .expect("overflow");
        assert_eq!(
            overflow.lists[1].effective_bound.kind,
            CardinalityBoundKind::Unbounded,
            "product exceeding JS MAX_SAFE_INTEGER must not fabricate a capped literal"
        );
    }
}
