//! Fragment arguments (`spec/spec.md` §7.15), in the syntax of the GraphQL fragment-arguments RFC
//! (graphql-spec PR #1224, a draft at RFC stage 2, implemented by graphql-js 17 behind
//! `experimentalFragmentArguments`): a fragment declares variables, `fragment F($size: Int = 50) on
//! User`, and a spread binds them, `...F(size: 100)`; plus Flamme's own `@as(name:)` on a spread,
//! and the clones a bound spread is printed as.
//!
//! A server need not implement the RFC: every spread of a fragment that declares variables is
//! resolved into a **clone**, a fragment definition named `<Name>_<6 base36 chars>` (§4.6) with no
//! variables, whose selection carries the bound values in place of the fragment's own variables.
//! The clone exists only in the printed document and in the validation pass; the artifact keeps the
//! original fragment name and records the bound values on the spread, which is what the reference
//! carries at runtime.
//!
//! A spread with `@as(name:)` is an **aliased** spread, which goes beyond the RFC (the RFC requires
//! overlapping spreads of one fragment to pass identical arguments): its clone hashes the same
//! arguments plus the key `"@as"`, and every field of the fragment's own record whose arguments
//! depend on a fragment variable (or a link whose subtree does) is aliased `<responseKey>_<suffix>`
//! on the wire, so two bindings of one fragment on one record never merge into one response field.
//! A field stored inline (an embedded composite) whose own arguments do not depend keeps its name:
//! aliasing it would make two response keys write one inline slot.
//!
//! The IR (`ir.rs`), the printer and the validation pass all resolve bindings through this
//! module, so the wire document, the artifact selection and the diagnostics agree.

use std::collections::{HashMap, HashSet};

use crate::contract::GraphQLValue;
use crate::extract::RawDocument;
use crate::graphql::ast::{
    Argument, Definition, Directive, Field, FragmentDefinition, FragmentSpread, ListType, Loc,
    Name, NamedType, NonNullType, ObjectField, Selection, SelectionSet, TypeNode, Value, Variable,
    VariableDefinition,
};
use crate::js::JsObject;
use crate::schema::{SchemaIndex, SchemaTypeKind};
use crate::validate::{DocumentIndex, find_directive, value_node_to_graphql_value};

/// The directive that names a second binding of a fragment on one record.
pub const AS: &str = "as";

/// The directives that declared and bound fragment arguments before the RFC syntax replaced them.
pub const REPLACED_DIRECTIVES: &[&str] = &["arguments", "with"];

/// The key an aliased clone adds to the hashed arguments, so its name differs from the plain one.
const ALIASED_KEY: &str = "@as";

/// One variable a fragment declares: `fragment F($size: Int! = 50) on User`.
#[derive(Clone, Debug)]
pub struct DeclaredArgument {
    /// The variable name, which is also the argument a spread binds it with.
    pub name: String,
    /// The declared type.
    pub type_node: Option<TypeNode>,
    /// The default value, when the declaration carries one.
    pub default: Option<Value>,
    /// The location of the declaration.
    pub loc: Option<Loc>,
}

/// The variables a fragment declares, or `None` when it declares none.
pub fn declared_arguments(fragment: &FragmentDefinition) -> Option<Vec<DeclaredArgument>> {
    if fragment.variable_definitions.is_empty() {
        return None;
    }
    Some(
        fragment
            .variable_definitions
            .iter()
            .map(|definition| DeclaredArgument {
                name: definition.variable.name.value.clone(),
                type_node: Some(definition.type_node.clone()),
                default: definition.default_value.clone(),
                loc: definition.loc,
            })
            .collect(),
    )
}

/// `true` when the fragment declares at least one variable, which is when its spreads are cloned.
pub fn takes_arguments(fragment: &FragmentDefinition) -> bool {
    !fragment.variable_definitions.is_empty()
}

/// Parses a type reference written as a string (`"String!"`, `"[Int!]"`); `None` when malformed.
pub fn parse_type_text(text: &str) -> Option<TypeNode> {
    let bytes: Vec<char> = text.trim().chars().collect();
    let mut at = 0;
    let node = parse_type_at(&bytes, &mut at)?;
    if at == bytes.len() { Some(node) } else { None }
}

/// One type reference starting at `at`.
fn parse_type_at(text: &[char], at: &mut usize) -> Option<TypeNode> {
    skip_spaces(text, at);
    let inner = if text.get(*at) == Some(&'[') {
        *at += 1;
        let element = parse_type_at(text, at)?;
        skip_spaces(text, at);
        if text.get(*at) != Some(&']') {
            return None;
        }
        *at += 1;
        TypeNode::List(ListType {
            type_node: Box::new(element),
            loc: None,
        })
    } else {
        let start = *at;
        while let Some(character) = text.get(*at) {
            let valid = character.is_ascii_alphanumeric() || *character == '_';
            if !valid {
                break;
            }
            *at += 1;
        }
        let name: String = text[start..*at].iter().collect();
        let first = name.chars().next()?;
        if first.is_ascii_digit() {
            return None;
        }
        TypeNode::Named(NamedType {
            name: Name::synthetic(name),
            loc: None,
        })
    };
    skip_spaces(text, at);
    if text.get(*at) == Some(&'!') {
        *at += 1;
        skip_spaces(text, at);
        return Some(TypeNode::NonNull(NonNullType {
            type_node: Box::new(inner),
            loc: None,
        }));
    }
    Some(inner)
}

/// Advances past spaces.
fn skip_spaces(text: &[char], at: &mut usize) {
    while text
        .get(*at)
        .is_some_and(|character| character.is_whitespace())
    {
        *at += 1;
    }
}

/// The value each declared variable takes at one spread: `Some` in the scope of the document
/// being resolved, `None` when it is unbound (no argument on the spread and no default).
pub type Bindings = Vec<(String, Option<Value>)>;

/// Resolves a spread's bindings: its argument seen through the enclosing scope, else the declared
/// default, else unbound.
pub fn resolve_bindings(
    declared: &[DeclaredArgument],
    spread: &FragmentSpread,
    scope: Option<&Bindings>,
    fragment: &str,
    operation: &[VariableDefinition],
    synthesized: &mut Vec<Synthesized>,
) -> Bindings {
    declared
        .iter()
        .map(|argument| {
            let given = spread
                .arguments
                .iter()
                .find(|entry| entry.name.value == argument.name);
            let value = match given {
                Some(given) => {
                    resolve_value(&given.value, scope).or_else(|| argument.default.clone())
                }
                None => argument.default.clone(),
            };
            let value = match (value, &argument.default, &argument.type_node) {
                (Some(Value::Variable(variable)), Some(default), Some(type_node))
                    if may_be_unset(operation, &variable.name.value) =>
                {
                    let synthesis = Synthesized {
                        name: format!("{}__or_{fragment}_{}", variable.name.value, argument.name),
                        source: variable.name.value.clone(),
                        type_node: type_node.clone(),
                        default: default.clone(),
                    };
                    let replaced = Value::Variable(Variable {
                        name: Name {
                            value: synthesis.name.clone(),
                            loc: variable.name.loc,
                        },
                        loc: variable.loc,
                    });
                    if !synthesized.iter().any(|entry| entry.name == synthesis.name) {
                        synthesized.push(synthesis);
                    }
                    Some(replaced)
                }
                (value, _, _) => value,
            };
            (argument.name.clone(), value)
        })
        .collect()
}

/// An operation variable that stands in for a fragment variable's default (graphql-spec PR #1224,
/// `CoerceArgumentValues`): when a spread passes an operation variable that may be unset (nullable,
/// no default) to a fragment variable that has a default, the RFC gives the fragment's default if
/// the operation variable is not provided. Fragment variables are compiled away, so the clone reads
/// this synthesized variable instead, declared with the fragment's type and default, and the
/// runtime copies the source variable into it whenever the caller provides one (`input.derived`).
/// The wire, the cache key and the reference therefore all see the same value.
#[derive(Clone, Debug)]
pub struct Synthesized {
    /// The synthesized variable's name: `<source>__or_<Fragment>_<variable>`.
    pub name: String,
    /// The operation variable it copies when that one is provided.
    pub source: String,
    /// The fragment variable's type.
    pub type_node: TypeNode,
    /// The fragment variable's default.
    pub default: Value,
}

impl Synthesized {
    /// The variable definition the operation declares for it: `$<name>: <Type> = <default>`.
    pub fn definition(&self) -> VariableDefinition {
        VariableDefinition {
            description: None,
            variable: Variable {
                name: Name::synthetic(self.name.clone()),
                loc: None,
            },
            type_node: self.type_node.clone(),
            default_value: Some(self.default.clone()),
            directives: Vec::new(),
            loc: None,
        }
    }
}

/// `true` when an operation variable may be absent from a request: nullable and without a
/// default. A variable the operation does not declare is not an operation variable here.
fn may_be_unset(operation: &[VariableDefinition], name: &str) -> bool {
    operation.iter().any(|definition| {
        definition.variable.name.value == name
            && definition.default_value.is_none()
            && !matches!(definition.type_node, TypeNode::NonNull(_))
    })
}

/// A value seen through a scope: a variable the scope binds becomes its bound value (moved to
/// the variable's own location), `None` when the scope leaves it unbound. Inside an object an
/// unbound variable leaves its field out, so the input field's own default applies, as it would
/// for an unset variable; inside a list it becomes `null`, because a list has no slot to omit.
pub fn resolve_value(value: &Value, scope: Option<&Bindings>) -> Option<Value> {
    let Some(scope) = scope else {
        return Some(value.clone());
    };
    match value {
        Value::Variable(variable) => {
            match scope.iter().find(|(name, _)| name == &variable.name.value) {
                Some((_, bound)) => bound.clone().map(|bound| relocated(bound, variable.loc)),
                None => Some(value.clone()),
            }
        }
        Value::ListValue { values, loc } => Some(Value::ListValue {
            values: values
                .iter()
                .map(|entry| {
                    resolve_value(entry, Some(scope))
                        .unwrap_or(Value::NullValue { loc: entry.loc() })
                })
                .collect(),
            loc: *loc,
        }),
        Value::ObjectValue { fields, loc } => Some(Value::ObjectValue {
            fields: fields
                .iter()
                .filter_map(|field| {
                    resolve_value(&field.value, Some(scope)).map(|value| ObjectField {
                        value,
                        ..field.clone()
                    })
                })
                .collect(),
            loc: *loc,
        }),
        _ => Some(value.clone()),
    }
}

/// A value placed where the variable it replaces was written, so a diagnostic about it points
/// at the use of the argument inside the fragment.
fn relocated(value: Value, loc: Option<Loc>) -> Value {
    match value {
        Value::Variable(mut variable) => {
            variable.loc = loc;
            Value::Variable(variable)
        }
        Value::IntValue { value, .. } => Value::IntValue { value, loc },
        Value::FloatValue { value, .. } => Value::FloatValue { value, loc },
        Value::StringValue { value, block, .. } => Value::StringValue { value, block, loc },
        Value::BooleanValue { value, .. } => Value::BooleanValue { value, loc },
        Value::NullValue { .. } => Value::NullValue { loc },
        Value::EnumValue { value, .. } => Value::EnumValue { value, loc },
        Value::ListValue { values, .. } => Value::ListValue { values, loc },
        Value::ObjectValue { fields, .. } => Value::ObjectValue { fields, loc },
    }
}

/// The bound arguments as the artifact records them on the spread. An unbound argument is left
/// out (it is recorded in [`unbound_names`] instead), which keeps it distinct from an explicit
/// `F(name: null)`: the wire omits it, so the server applies its own default, and the reference
/// carries no key for it, so a page request omits it too.
pub fn binding_arguments(bindings: &Bindings) -> JsObject<GraphQLValue> {
    let mut arguments = JsObject::new();
    for (name, value) in bindings {
        if let Some(value) = value {
            arguments.insert(name.clone(), value_node_to_graphql_value(value));
        }
    }
    arguments
}

/// The declared defaults of the variables a spread passes a variable to, which the runtime falls
/// back to when that variable is unset where the reference is built.
pub fn variable_defaults(
    declared: &[DeclaredArgument],
    bindings: &Bindings,
) -> JsObject<GraphQLValue> {
    let mut defaults = JsObject::new();
    for (name, value) in bindings {
        if !matches!(value, Some(Value::Variable(_))) {
            continue;
        }
        if let Some(default) = declared
            .iter()
            .find(|entry| &entry.name == name)
            .and_then(|entry| entry.default.as_ref())
        {
            defaults.insert(name.clone(), value_node_to_graphql_value(default));
        }
    }
    defaults
}

/// The declared arguments a spread leaves unbound, or `None` when it binds every one. The writer
/// sets them to `undefined` over the parent's variables, so a parent variable that shares a name
/// never leaks into the fragment's cache keys.
pub fn unbound_names(bindings: &Bindings) -> Option<Vec<String>> {
    let names: Vec<String> = bindings
        .iter()
        .filter(|(_, value)| value.is_none())
        .map(|(name, _)| name.clone())
        .collect();
    if names.is_empty() { None } else { Some(names) }
}

/// The canonical text of a binding, which is what two spreads are compared by.
pub fn binding_key(bindings: &Bindings) -> String {
    crate::naming::canonical_json(&crate::naming::CanonicalInput::Fields(&binding_arguments(
        bindings,
    )))
}

/// A binding as a reader writes it: `(locale: "ja")`, every value the spread resolves to.
pub fn binding_text(bindings: &Bindings) -> String {
    let bound: Vec<String> = bindings
        .iter()
        .filter_map(|(name, value)| {
            value
                .as_ref()
                .map(|value| format!("{name}: {}", crate::graphql::print_value(value)))
        })
        .collect();
    format!("({})", bound.join(", "))
}

/// The clone a bound spread prints as: `<Name>_<6 base36 chars>` over the canonical arguments,
/// plus `"@as": true` for the aliased variant (§4.6).
pub fn clone_name(fragment: &str, bindings: &Bindings, aliased: bool) -> String {
    let mut arguments = binding_arguments(bindings);
    if aliased {
        arguments.insert(ALIASED_KEY, GraphQLValue::BooleanValue { value: true });
    }
    crate::naming::clone_fragment_name(fragment, &arguments)
}

/// The six hash characters of a clone name, which an aliased clone suffixes its fields with.
pub fn clone_suffix(clone: &str) -> String {
    clone
        .chars()
        .rev()
        .take(6)
        .collect::<Vec<char>>()
        .into_iter()
        .rev()
        .collect()
}

/// The alias name a spread's `@as(name:)` carries, when it is a string literal.
pub fn alias_of(spread: &FragmentSpread) -> Option<String> {
    let directive = find_directive(&spread.directives, AS)?;
    match &directive.argument("name")?.value {
        Value::StringValue { value, .. } => Some(value.clone()),
        _ => None,
    }
}

/// The fields of an aliased clone that need an alias, and the suffix they take.
#[derive(Clone, Debug)]
pub struct Aliasing {
    /// The fragment's declared argument names: a field depends on a binding when it reads one.
    pub names: Vec<String>,
    /// The clone's hash characters.
    pub suffix: String,
}

/// The wire alias of a field on an aliased clone's own record, or `None` when the field keeps
/// its response key. A field whose own arguments read a binding is aliased whatever its value is:
/// its `keyRaw` differs per binding, so each binding writes its own slot, an inline one included.
/// A field whose arguments do not depend is aliased only when its value is a record (the bindings
/// below it are written into that record by key); an inline value without dependent arguments
/// keeps its name, because two response keys would write one inline slot.
pub fn field_alias(
    field: &Field,
    parent_type: &str,
    aliasing: &Aliasing,
    schema: &SchemaIndex,
) -> Option<String> {
    let own = field
        .arguments
        .iter()
        .any(|argument| value_uses(&argument.value, &aliasing.names));
    let nested = field
        .selection_set
        .as_ref()
        .is_some_and(|set| selection_set_uses(set, &aliasing.names));
    if !own && !nested {
        return None;
    }
    let field_type = schema.field_type(parent_type, &field.name.value)?;
    let named = field_type.named_type().name.value.as_str();
    let separable = own || (schema.is_composite(named) && !schema.is_embedded(named));
    if !separable {
        return None;
    }
    Some(format!("{}_{}", field.response_key(), aliasing.suffix))
}

/// `true` when a value reads one of `names`.
pub fn value_uses(value: &Value, names: &[String]) -> bool {
    match value {
        Value::Variable(variable) => names.iter().any(|name| name == &variable.name.value),
        Value::ListValue { values, .. } => values.iter().any(|entry| value_uses(entry, names)),
        Value::ObjectValue { fields, .. } => {
            fields.iter().any(|field| value_uses(&field.value, names))
        }
        _ => false,
    }
}

/// `true` when a field below this selection set reads one of `names` in an argument, or a
/// nested spread binds one of them.
fn selection_set_uses(set: &SelectionSet, names: &[String]) -> bool {
    set.selections.iter().any(|selection| match selection {
        Selection::Field(field) => {
            field
                .arguments
                .iter()
                .any(|argument| value_uses(&argument.value, names))
                || field
                    .selection_set
                    .as_ref()
                    .is_some_and(|nested| selection_set_uses(nested, names))
        }
        Selection::InlineFragment(inline) => selection_set_uses(&inline.selection_set, names),
        Selection::FragmentSpread(spread) => spread
            .arguments
            .iter()
            .any(|argument| value_uses(&argument.value, names)),
    })
}

/// A field with its own arguments and directives seen through a scope; an argument bound to
/// nothing is left out. The nested selection set is untouched.
pub fn resolved_field(field: &Field, scope: &Bindings) -> Field {
    Field {
        arguments: field
            .arguments
            .iter()
            .filter_map(|argument| {
                resolve_value(&argument.value, Some(scope)).map(|value| Argument {
                    value,
                    ..argument.clone()
                })
            })
            .collect(),
        directives: field
            .directives
            .iter()
            .map(|directive| resolved_directive(directive, Some(scope)))
            .collect(),
        ..field.clone()
    }
}

/// `true` when `name` is read anywhere in a fragment's own selection: a field's or a directive's
/// argument, or a spread's argument, without following named spreads (the RFC's rule that every
/// fragment variable is used).
pub fn selection_set_reads(set: &SelectionSet, name: &str) -> bool {
    let names = [name.to_string()];
    let directives_read = |directives: &[Directive]| {
        directives.iter().any(|directive| {
            directive
                .arguments
                .iter()
                .any(|argument| value_uses(&argument.value, &names))
        })
    };
    set.selections.iter().any(|selection| match selection {
        Selection::Field(field) => {
            field
                .arguments
                .iter()
                .any(|argument| value_uses(&argument.value, &names))
                || directives_read(&field.directives)
                || field
                    .selection_set
                    .as_ref()
                    .is_some_and(|nested| selection_set_reads(nested, name))
        }
        Selection::InlineFragment(inline) => {
            directives_read(&inline.directives) || selection_set_reads(&inline.selection_set, name)
        }
        Selection::FragmentSpread(spread) => {
            spread
                .arguments
                .iter()
                .any(|argument| value_uses(&argument.value, &names))
                || directives_read(&spread.directives)
        }
    })
}

/// A directive with its argument values seen through a scope; an unbound variable is `null`.
fn resolved_directive(directive: &Directive, scope: Option<&Bindings>) -> Directive {
    if scope.is_none() {
        return directive.clone();
    }
    Directive {
        arguments: directive
            .arguments
            .iter()
            .map(|argument| Argument {
                value: resolve_value(&argument.value, scope).unwrap_or(Value::NullValue {
                    loc: argument.value.loc(),
                }),
                ..argument.clone()
            })
            .collect(),
        ..directive.clone()
    }
}

/// The JSON text the runtime's key maker writes for a bound value (`JSON.stringify` of the value
/// `evaluateValue` produces), or `None` when the value is not a literal without variables.
pub fn key_text(value: &Value) -> Option<String> {
    if let Value::Variable(variable) = value {
        return Some(format!("${}", variable.name.value));
    }
    if value_uses_any_variable(value) {
        return None;
    }
    serde_json::to_string(&crate::ir::value_from_ast(value)).ok()
}

/// `true` when a literal contains a variable anywhere.
pub fn value_uses_any_variable(value: &Value) -> bool {
    match value {
        Value::Variable(_) => true,
        Value::ListValue { values, .. } => values.iter().any(value_uses_any_variable),
        Value::ObjectValue { fields, .. } => fields
            .iter()
            .any(|field| value_uses_any_variable(&field.value)),
        _ => false,
    }
}

/// Rewrites a `keyRaw` for a binding: each `$name` the bindings declare becomes the text the
/// runtime would produce for the bound value, so the parent writes the record field the
/// fragment's own read resolves (`name(locale: $locale)` → `name(locale: "ja")`). An unbound
/// argument becomes `null`, which is what the runtime writes for a missing variable.
pub fn bind_key_raw(key_raw: &str, bindings: &Bindings) -> String {
    if !key_raw.contains('$') {
        return key_raw.to_string();
    }
    let characters: Vec<char> = key_raw.chars().collect();
    let mut out = String::with_capacity(key_raw.len());
    let mut index = 0;
    let mut in_string = false;
    while index < characters.len() {
        let character = characters[index];
        if in_string && character == '\\' {
            out.push(character);
            if let Some(next) = characters.get(index + 1) {
                out.push(*next);
            }
            index += 2;
            continue;
        }
        if character == '"' {
            in_string = !in_string;
        }
        if character == '$' && !in_string {
            let start = index + 1;
            let mut end = start;
            while characters
                .get(end)
                .is_some_and(|next| next.is_ascii_alphanumeric() || *next == '_')
            {
                end += 1;
            }
            let name: String = characters[start..end].iter().collect();
            match bindings.iter().find(|(declared, _)| declared == &name) {
                Some((_, Some(value))) => {
                    out.push_str(&key_text(value).unwrap_or_else(|| "null".to_string()))
                }
                Some((_, None)) => out.push_str("null"),
                None => {
                    out.push('$');
                    out.push_str(&name);
                }
            }
            index = end;
            continue;
        }
        out.push(character);
        index += 1;
    }
    out
}

/// One fragment definition of a resolved document: a clone or a fragment that takes no
/// arguments, with the document it was declared in.
#[derive(Clone, Debug)]
pub struct ResolvedFragment {
    /// The printed name: the clone name, or the fragment's own.
    pub name: String,
    /// The fragment the definition was resolved from.
    pub original: String,
    /// The resolved definition.
    pub definition: FragmentDefinition,
    /// Index of the document that declares the original fragment.
    pub document: usize,
    /// The binding a clone was made for, as written (`(locale: "ja")`); `None` for a fragment that
    /// declares no variables.
    pub binding: Option<String>,
}

/// Two bindings of one fragment that would share one unaliased ` $fragments` slot (`FLM1056`).
#[derive(Clone, Debug)]
pub struct SlotConflict {
    /// The fragment bound twice.
    pub fragment: String,
    /// The spread, in the resolved document, whose contribution conflicts.
    pub loc: Option<Loc>,
    /// The binding already in the slot, as written (`(locale: "en")`).
    pub first: String,
    /// The conflicting binding, as written.
    pub second: String,
}

/// A document with every bound spread resolved to its clone.
#[derive(Clone, Debug)]
pub struct Resolution {
    /// The document's own definition, with its spreads renamed to their clones.
    pub root: Definition,
    /// Every fragment the root reaches, resolved, sorted by printed name.
    pub fragments: Vec<ResolvedFragment>,
    /// Slot conflicts in the root's own selection sets.
    pub conflicts: Vec<SlotConflict>,
    /// The variables synthesized for fragment defaults. A source the resolved document no longer
    /// reads is left out of the operation's definitions, and counts as used.
    pub synthesized: Vec<Synthesized>,
    /// The operation variables left out of the printed operation because only synthesized
    /// variables read them; the runtime does not send them (`stripVariables`).
    pub replaced: Vec<String>,
}

/// `true` when a definition reaches a fragment that declares arguments, or a spread that carries
/// arguments or `@as`; a document that does neither is printed and validated exactly as written.
pub fn needs_resolution(
    definition: &Definition,
    documents: &[RawDocument],
    index: &DocumentIndex,
) -> bool {
    let root = match definition {
        Definition::Operation(node) => &node.selection_set,
        Definition::Fragment(node) => &node.selection_set,
        Definition::TypeSystem(_) => return false,
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut pending: Vec<&SelectionSet> = vec![root];
    while let Some(set) = pending.pop() {
        for selection in &set.selections {
            match selection {
                Selection::Field(field) => {
                    if let Some(nested) = &field.selection_set {
                        pending.push(nested);
                    }
                }
                Selection::InlineFragment(inline) => pending.push(&inline.selection_set),
                Selection::FragmentSpread(spread) => {
                    if !spread.arguments.is_empty()
                        || find_directive(&spread.directives, AS).is_some()
                    {
                        return true;
                    }
                    let name = &spread.name.value;
                    if !seen.insert(name.clone()) {
                        continue;
                    }
                    if let Some(fragment) = index.fragment_node(documents, name) {
                        if takes_arguments(fragment) {
                            return true;
                        }
                        pending.push(&fragment.selection_set);
                    }
                }
            }
        }
    }
    false
}

/// Resolves one definition: renames every bound spread to its clone and builds the clones.
pub fn resolve_definition(
    definition: &Definition,
    documents: &[RawDocument],
    index: &DocumentIndex,
    schema: &SchemaIndex,
    default_masking: bool,
) -> Resolution {
    let mut resolver = Resolver {
        documents,
        index,
        schema,
        default_masking,
        fragments: Vec::new(),
        done: HashSet::new(),
        clones: HashMap::new(),
        operation: match definition {
            Definition::Operation(node) => node.variable_definitions.clone(),
            _ => Vec::new(),
        },
        synthesized: Vec::new(),
    };
    let mut replaced_sources: Vec<String> = Vec::new();
    let root = match definition {
        Definition::Operation(node) => {
            let root_type = crate::ir::root_type_of(
                match node.operation {
                    crate::graphql::ast::OperationType::Query => {
                        crate::contract::ArtifactKind::Query
                    }
                    crate::graphql::ast::OperationType::Mutation => {
                        crate::contract::ArtifactKind::Mutation
                    }
                    crate::graphql::ast::OperationType::Subscription => {
                        crate::contract::ArtifactKind::Subscription
                    }
                },
                schema,
            );
            let mut rewritten = node.clone();
            rewritten.selection_set =
                resolver.rewrite_set(&node.selection_set, &root_type, None, None);
            let fragments = &resolver.fragments;
            let still_read = |name: &str| {
                selection_set_reads(&rewritten.selection_set, name)
                    || fragments.iter().any(|fragment| {
                        selection_set_reads(&fragment.definition.selection_set, name)
                    })
            };
            let replaced: Vec<String> = resolver
                .synthesized
                .iter()
                .map(|entry| entry.source.clone())
                .filter(|source| !still_read(source))
                .collect();
            rewritten
                .variable_definitions
                .retain(|definition| !replaced.contains(&definition.variable.name.value));
            replaced_sources = replaced;
            rewritten
                .variable_definitions
                .extend(resolver.synthesized.iter().map(Synthesized::definition));
            Definition::Operation(rewritten)
        }
        Definition::Fragment(node) => {
            resolver.done.insert(node.name.value.clone());
            let mut rewritten = node.clone();
            rewritten.selection_set = resolver.rewrite_set(
                &node.selection_set,
                &node.type_condition.name.value,
                None,
                None,
            );
            Definition::Fragment(rewritten)
        }
        Definition::TypeSystem(_) => definition.clone(),
    };
    let own_name = match definition {
        Definition::Fragment(node) => Some(node.name.value.clone()),
        _ => None,
    };
    resolver
        .fragments
        .retain(|fragment| Some(&fragment.name) != own_name.as_ref());
    resolver.fragments.sort_by(|a, b| a.name.cmp(&b.name));
    let mut conflicts = Vec::new();
    let root_set = match &root {
        Definition::Operation(node) => Some(&node.selection_set),
        Definition::Fragment(node) => Some(&node.selection_set),
        Definition::TypeSystem(_) => None,
    };
    if let Some(set) = root_set {
        resolver.find_conflicts(set, &mut conflicts);
    }
    Resolution {
        root,
        fragments: resolver.fragments,
        conflicts,
        synthesized: resolver.synthesized,
        replaced: replaced_sources,
    }
}

/// The resolution walk's state.
struct Resolver<'a> {
    documents: &'a [RawDocument],
    index: &'a DocumentIndex,
    schema: &'a SchemaIndex,
    default_masking: bool,
    fragments: Vec<ResolvedFragment>,
    done: HashSet<String>,
    /// Clone name → (original fragment, canonical binding, the binding as written).
    clones: HashMap<String, (String, String, String)>,
    /// The operation's own variable definitions; empty when the root is a fragment.
    operation: Vec<VariableDefinition>,
    /// The variables synthesized for fragment defaults (see [`Synthesized`]).
    synthesized: Vec<Synthesized>,
}

impl Resolver<'_> {
    /// Rewrites one selection set: bound values substituted, bound spreads renamed, the fields of
    /// an aliased clone's own record aliased.
    fn rewrite_set(
        &mut self,
        set: &SelectionSet,
        parent_type: &str,
        scope: Option<&Bindings>,
        aliasing: Option<&Aliasing>,
    ) -> SelectionSet {
        let mut selections = Vec::with_capacity(set.selections.len());
        for selection in &set.selections {
            selections.push(match selection {
                Selection::Field(field) => {
                    Selection::Field(self.rewrite_field(field, parent_type, scope, aliasing))
                }
                Selection::InlineFragment(inline) => {
                    let mut rewritten = inline.clone();
                    let condition = inline
                        .type_condition
                        .as_ref()
                        .map(|condition| condition.name.value.clone())
                        .unwrap_or_else(|| parent_type.to_string());
                    rewritten.directives = inline
                        .directives
                        .iter()
                        .map(|directive| resolved_directive(directive, scope))
                        .collect();
                    rewritten.selection_set =
                        self.rewrite_set(&inline.selection_set, &condition, scope, aliasing);
                    Selection::InlineFragment(rewritten)
                }
                Selection::FragmentSpread(spread) => Selection::FragmentSpread(
                    self.rewrite_spread(spread, scope, aliasing.is_some()),
                ),
            });
        }
        SelectionSet {
            selections,
            loc: set.loc,
        }
    }

    /// One field: arguments and directives through the scope, the alias, the nested set.
    fn rewrite_field(
        &mut self,
        field: &Field,
        parent_type: &str,
        scope: Option<&Bindings>,
        aliasing: Option<&Aliasing>,
    ) -> Field {
        let mut rewritten = field.clone();
        if scope.is_some() {
            rewritten.arguments = field
                .arguments
                .iter()
                .filter_map(|argument| {
                    resolve_value(&argument.value, scope).map(|value| Argument {
                        value,
                        ..argument.clone()
                    })
                })
                .collect();
        }
        rewritten.directives = field
            .directives
            .iter()
            .map(|directive| resolved_directive(directive, scope))
            .collect();
        if let Some(aliasing) = aliasing {
            if let Some(alias) = field_alias(field, parent_type, aliasing, self.schema) {
                let loc = field
                    .alias
                    .as_ref()
                    .map_or(field.name.loc, |alias| alias.loc);
                rewritten.alias = Some(Name { value: alias, loc });
            }
        }
        if let Some(nested) = &field.selection_set {
            let child_type = self
                .schema
                .field_type(parent_type, &field.name.value)
                .map(|node| node.named_type().name.value.clone())
                .unwrap_or_else(|| parent_type.to_string());
            rewritten.selection_set = Some(self.rewrite_set(nested, &child_type, scope, None));
        }
        rewritten
    }

    /// One spread: a bound spread is renamed to its clone, which is built on first use.
    fn rewrite_spread(
        &mut self,
        spread: &FragmentSpread,
        scope: Option<&Bindings>,
        inherited_aliasing: bool,
    ) -> FragmentSpread {
        let mut rewritten = spread.clone();
        rewritten.arguments = Vec::new();
        rewritten.directives = spread
            .directives
            .iter()
            .map(|directive| resolved_directive(directive, scope))
            .collect();
        let name = spread.name.value.clone();
        let Some(entry) = self.index.fragments.get(&name) else {
            return rewritten;
        };
        let document = entry.document;
        let Some(fragment) = self.index.fragment_node(self.documents, &name) else {
            return rewritten;
        };
        let declared = declared_arguments(fragment).unwrap_or_default();
        if declared.is_empty() {
            if self.done.insert(name.clone()) {
                let mut plain = fragment.clone();
                plain.variable_definitions = Vec::new();
                plain.selection_set = self.rewrite_set(
                    &fragment.selection_set,
                    &fragment.type_condition.name.value,
                    None,
                    None,
                );
                self.fragments.push(ResolvedFragment {
                    name: name.clone(),
                    original: name,
                    definition: plain,
                    document,
                    binding: None,
                });
            }
            return rewritten;
        }
        let aliased = inherited_aliasing || find_directive(&spread.directives, AS).is_some();
        let mut synthesized = std::mem::take(&mut self.synthesized);
        let bindings = resolve_bindings(
            &declared,
            spread,
            scope,
            &name,
            &self.operation,
            &mut synthesized,
        );
        self.synthesized = synthesized;
        let clone = clone_name(&name, &bindings, aliased);
        rewritten.name = Name {
            value: clone.clone(),
            loc: spread.name.loc,
        };
        self.clones.insert(
            clone.clone(),
            (
                name.clone(),
                binding_key(&bindings),
                binding_text(&bindings),
            ),
        );
        if self.done.insert(clone.clone()) {
            let aliasing = aliased.then(|| Aliasing {
                names: declared
                    .iter()
                    .map(|argument| argument.name.clone())
                    .collect(),
                suffix: clone_suffix(&clone),
            });
            let mut definition = fragment.clone();
            definition.name = Name {
                value: clone.clone(),
                loc: fragment.name.loc,
            };
            definition.variable_definitions = Vec::new();
            definition.selection_set = self.rewrite_set(
                &fragment.selection_set,
                &fragment.type_condition.name.value,
                Some(&bindings),
                aliasing.as_ref(),
            );
            self.fragments.push(ResolvedFragment {
                name: clone,
                original: name,
                definition,
                document,
                binding: Some(binding_text(&bindings)),
            });
        }
        rewritten
    }

    /// Reports every selection set of the resolved root where two bindings of one fragment would
    /// share one ` $fragments` slot.
    fn find_conflicts(&self, set: &SelectionSet, conflicts: &mut Vec<SlotConflict>) {
        let mut slots: Vec<(String, String, String)> = Vec::new();
        self.collect_slots(set, None, &mut slots, conflicts, &mut Vec::new());
        self.descend_conflicts(set, conflicts);
    }

    /// Recurses into the fields of a selection set, checking each nested set.
    fn descend_conflicts(&self, set: &SelectionSet, conflicts: &mut Vec<SlotConflict>) {
        for selection in &set.selections {
            match selection {
                Selection::Field(field) => {
                    if let Some(nested) = &field.selection_set {
                        self.find_conflicts(nested, conflicts);
                    }
                }
                Selection::InlineFragment(inline) => {
                    self.descend_conflicts(&inline.selection_set, conflicts)
                }
                Selection::FragmentSpread(_) => {}
            }
        }
    }

    /// Adds the slot entries a selection set contributes at its own level: its masked unaliased
    /// spreads, the entries those spreads' fragments contribute, and its inline fragments'.
    fn collect_slots(
        &self,
        set: &SelectionSet,
        origin: Option<Loc>,
        slots: &mut Vec<(String, String, String)>,
        conflicts: &mut Vec<SlotConflict>,
        visiting: &mut Vec<String>,
    ) {
        for selection in &set.selections {
            match selection {
                Selection::Field(_) => {}
                Selection::InlineFragment(inline) => {
                    self.collect_slots(&inline.selection_set, origin, slots, conflicts, visiting)
                }
                Selection::FragmentSpread(spread) => {
                    if find_directive(&spread.directives, AS).is_some() {
                        continue;
                    }
                    let printed = &spread.name.value;
                    let (original, binding, text) = match self.clones.get(printed) {
                        Some((original, binding, text)) => {
                            (original.clone(), binding.clone(), text.clone())
                        }
                        None => (printed.clone(), "{}".to_string(), "()".to_string()),
                    };
                    let loc = origin.or(spread.loc);
                    if self.masked(spread) {
                        match slots.iter().find(|(name, _, _)| name == &original) {
                            Some((_, first, first_text)) if first != &binding => {
                                let duplicate = conflicts.iter().any(|conflict| {
                                    conflict.fragment == original && conflict.loc == loc
                                });
                                if !duplicate {
                                    conflicts.push(SlotConflict {
                                        fragment: original.clone(),
                                        loc,
                                        first: first_text.clone(),
                                        second: text.clone(),
                                    });
                                }
                            }
                            Some(_) => {}
                            None => slots.push((original.clone(), binding.clone(), text.clone())),
                        }
                    }
                    if visiting.iter().any(|name| name == printed) {
                        continue;
                    }
                    let Some(resolved) = self
                        .fragments
                        .iter()
                        .find(|fragment| &fragment.name == printed)
                    else {
                        continue;
                    };
                    visiting.push(printed.clone());
                    self.collect_slots(
                        &resolved.definition.selection_set,
                        loc,
                        slots,
                        conflicts,
                        visiting,
                    );
                    visiting.pop();
                }
            }
        }
    }

    /// `true` when a spread hands out a reference rather than inlining its fields.
    fn masked(&self, spread: &FragmentSpread) -> bool {
        if find_directive(&spread.directives, "mask_disable").is_some() {
            return false;
        }
        if find_directive(&spread.directives, "mask_enable").is_some() {
            return true;
        }
        self.default_masking
    }
}

/// Why a bound value does not fit the type its argument declares, or `None` when it does.
///
/// A variable fits when its declared type may flow into the argument's (`variable_type` looks
/// it up in the enclosing scope; an unknown variable is left to `NoUndefinedVariables`). As in
/// graphql-js 17, the argument's own default does not let a nullable variable into a non-null
/// argument: only the variable's own non-null default does. A
/// literal fits by GraphQL input coercion: `null` only where the type is nullable, a single
/// value where a list is expected, an enum value of the enum, an object with known fields of
/// the input type and every non-null field present.
pub fn binding_problem(
    schema: &SchemaIndex,
    declared: &TypeNode,
    value: &Value,
    variable_type: &dyn Fn(&str) -> Option<(TypeNode, bool)>,
) -> Option<String> {
    if let Value::Variable(variable) = value {
        let (found, variable_default) = variable_type(&variable.name.value)?;
        if variable_flows(&found, variable_default, declared) {
            return None;
        }
        return Some(format!(
            "\"${}\" is declared as \"{}\"",
            variable.name.value,
            found.to_type_string()
        ));
    }
    if value_uses_any_variable(value) {
        return Some(
            "a list or object containing a variable cannot be part of a cache key; pass the variable itself, or a literal"
                .to_string(),
        );
    }
    if literal_fits(schema, declared, value) {
        None
    } else {
        Some(format!(
            "{} is not a \"{}\"",
            crate::graphql::print_value(value),
            declared.to_type_string()
        ))
    }
}

/// `true` when a variable of type `found` may be used where `expected` is declared.
fn variable_flows(found: &TypeNode, found_default: bool, expected: &TypeNode) -> bool {
    match (found, expected) {
        (TypeNode::NonNull(found), TypeNode::NonNull(expected)) => {
            variable_flows(&found.type_node, false, &expected.type_node)
        }
        (TypeNode::NonNull(found), expected) => variable_flows(&found.type_node, false, expected),
        (found, TypeNode::NonNull(expected)) => {
            found_default && variable_flows(found, false, &expected.type_node)
        }
        (TypeNode::List(found), TypeNode::List(expected)) => {
            variable_flows(&found.type_node, false, &expected.type_node)
        }
        (TypeNode::Named(found), TypeNode::Named(expected)) => {
            found.name.value == expected.name.value
        }
        _ => false,
    }
}

/// `true` when a literal is a valid input value for `expected`.
pub fn literal_fits(schema: &SchemaIndex, expected: &TypeNode, value: &Value) -> bool {
    match expected {
        TypeNode::NonNull(inner) => {
            !matches!(value, Value::NullValue { .. })
                && literal_fits(schema, &inner.type_node, value)
        }
        _ if matches!(value, Value::NullValue { .. }) => true,
        _ if matches!(value, Value::Variable(_)) => true,
        TypeNode::List(inner) => match value {
            Value::ListValue { values, .. } => values
                .iter()
                .all(|entry| literal_fits(schema, &inner.type_node, entry)),
            single => literal_fits(schema, &inner.type_node, single),
        },
        TypeNode::Named(named) => named_literal_fits(schema, &named.name.value, value),
    }
}

/// `true` when a literal fits a named input type.
fn named_literal_fits(schema: &SchemaIndex, name: &str, value: &Value) -> bool {
    match name {
        "Int" => matches!(value, Value::IntValue { value, .. } if value.parse::<i32>().is_ok()),
        "Float" => matches!(value, Value::IntValue { .. } | Value::FloatValue { .. }),
        "String" => matches!(value, Value::StringValue { .. }),
        "Boolean" => matches!(value, Value::BooleanValue { .. }),
        "ID" => matches!(value, Value::StringValue { .. } | Value::IntValue { .. }),
        _ => match schema.type_kind(name) {
            Some(SchemaTypeKind::Enum) => match value {
                Value::EnumValue { value, .. } => {
                    schema.enum_values(name).iter().any(|entry| entry == value)
                }
                _ => false,
            },
            Some(SchemaTypeKind::InputObject) => match value {
                Value::ObjectValue { fields, .. } => {
                    let Some(declared) = schema.input_fields(name) else {
                        return false;
                    };
                    let known = fields.iter().all(|field| {
                        declared.get(&field.name.value).is_some_and(|type_text| {
                            parse_type_text(type_text)
                                .is_some_and(|node| literal_fits(schema, &node, &field.value))
                        })
                    });
                    let complete = declared.iter().all(|(field, type_text)| {
                        !type_text.ends_with('!')
                            || fields.iter().any(|entry| &entry.name.value == field)
                    });
                    known && complete
                }
                _ => false,
            },
            Some(SchemaTypeKind::Scalar) => true,
            _ => false,
        },
    }
}

/// `true` when a named type is a valid argument type: a scalar, an enum or an input object.
pub fn is_input_type(schema: &SchemaIndex, node: &TypeNode) -> bool {
    let name = node.named_type().name.value.as_str();
    if matches!(name, "Int" | "Float" | "String" | "Boolean" | "ID") {
        return true;
    }
    matches!(
        schema.type_kind(name),
        Some(SchemaTypeKind::Scalar | SchemaTypeKind::Enum | SchemaTypeKind::InputObject)
    )
}
