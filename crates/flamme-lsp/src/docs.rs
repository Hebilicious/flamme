//! Flamme directive documentation catalog and schema AST metadata extraction.

use std::collections::HashMap;

use flamme_core::graphql::ast::{
    Directive, DirectiveDefinition, FieldDefinition, InputValueDefinition, Loc, TypeDefinition,
    TypeSystemDefinition, Value,
};
use flamme_core::schema::{SchemaIndex, type_ref_string};

/// Executable GraphQL locations where a directive may appear.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum DirectiveLocation {
    /// `query Foo @dir`
    Query,
    /// `mutation Foo @dir`
    Mutation,
    /// `subscription Foo @dir`
    Subscription,
    /// `field @dir`
    Field,
    /// `fragment Foo on Bar @dir`
    FragmentDefinition,
    /// `...Foo @dir`
    FragmentSpread,
    /// `... on Bar @dir`
    InlineFragment,
    /// `$x: Int @dir`
    VariableDefinition,
}

impl DirectiveLocation {
    /// Parses a GraphQL SDL directive location name.
    pub fn from_sdl(name: &str) -> Option<Self> {
        match name {
            "QUERY" => Some(Self::Query),
            "MUTATION" => Some(Self::Mutation),
            "SUBSCRIPTION" => Some(Self::Subscription),
            "FIELD" => Some(Self::Field),
            "FRAGMENT_DEFINITION" => Some(Self::FragmentDefinition),
            "FRAGMENT_SPREAD" => Some(Self::FragmentSpread),
            "INLINE_FRAGMENT" => Some(Self::InlineFragment),
            "VARIABLE_DEFINITION" => Some(Self::VariableDefinition),
            _ => None,
        }
    }

    /// The canonical GraphQL SDL location spelling.
    pub fn as_sdl(self) -> &'static str {
        match self {
            Self::Query => "QUERY",
            Self::Mutation => "MUTATION",
            Self::Subscription => "SUBSCRIPTION",
            Self::Field => "FIELD",
            Self::FragmentDefinition => "FRAGMENT_DEFINITION",
            Self::FragmentSpread => "FRAGMENT_SPREAD",
            Self::InlineFragment => "INLINE_FRAGMENT",
            Self::VariableDefinition => "VARIABLE_DEFINITION",
        }
    }
}

/// Documentation for one argument of a directive.
#[derive(Clone, Copy, Debug)]
pub struct DirectiveArgDoc {
    pub name: &'static str,
    pub type_str: &'static str,
    /// Default value literal when present.
    pub default_value: Option<&'static str>,
    /// Allowed enum literals when the argument is an enum.
    pub enum_values: &'static [&'static str],
    pub description: &'static str,
}

/// Documentation for one Flamme or standard GraphQL directive.
#[derive(Clone, Copy, Debug)]
pub struct DirectiveDoc {
    /// Directive name without `@`.
    pub name: &'static str,
    /// Full SDL-style signature.
    pub signature: &'static str,
    /// Short detail line shown in completion lists.
    pub detail: &'static str,
    /// Markdown summary shown in completion and hover popups.
    pub summary: &'static str,
    pub locations: &'static [DirectiveLocation],
    pub arguments: &'static [DirectiveArgDoc],
    /// Snippet inserted when accepting the completion item (without leading `@`).
    pub snippet: &'static str,
    /// Whether `snippet` uses LSP snippet tab-stops.
    pub is_snippet: bool,
}

impl DirectiveDoc {
    /// Renders rich Markdown documentation for hover and completion popups.
    pub fn markdown(&self) -> String {
        let mut out = format!("```graphql\n{}\n```\n\n{}", self.signature, self.summary);
        if !self.arguments.is_empty() {
            out.push_str("\n\n**Arguments**\n");
            for arg in self.arguments {
                let default = match arg.default_value {
                    Some(value) => format!(" = `{value}`"),
                    None => String::new(),
                };
                out.push_str(&format!(
                    "- `{}`: `{}`{} — {}\n",
                    arg.name, arg.type_str, default, arg.description
                ));
            }
        }
        let locs: Vec<&str> = self.locations.iter().map(|loc| loc.as_sdl()).collect();
        out.push_str(&format!("\n*Valid on:* `{}`", locs.join(" | ")));
        out
    }
}

/// Complete catalog of Flamme compiler directives and standard/incremental GraphQL directives.
pub const DIRECTIVE_CATALOG: &[DirectiveDoc] = &[
    DirectiveDoc {
        name: "list",
        signature: "directive @list(name: String!, connection: Boolean) on FIELD",
        detail: "Flamme named cache list",
        summary: "Registers a list or connection field under a named list in Flamme's normalized cache so mutations can spread `<Name>_insert`, `<Name>_remove`, `<Name>_toggle`, and `<Name>_upsert`.",
        locations: &[DirectiveLocation::Field],
        arguments: &[
            DirectiveArgDoc {
                name: "name",
                type_str: "String!",
                default_value: None,
                enum_values: &[],
                description: "Globally unique list identifier used by mutation list operations.",
            },
            DirectiveArgDoc {
                name: "connection",
                type_str: "Boolean",
                default_value: None,
                enum_values: &[],
                description: "Explicitly marks whether the field is a Relay connection.",
            },
        ],
        snippet: "list(name: \"$1\")",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "paginate",
        signature: "directive @paginate(mode: PaginateMode, name: String) on FIELD",
        detail: "Flamme cursor/offset pagination",
        summary: "Enables cursor or offset pagination on a field, powering `loadNextPage()` and `loadPreviousPage()` on `useQuery` and `usePaginatedFragment`.",
        locations: &[DirectiveLocation::Field],
        arguments: &[
            DirectiveArgDoc {
                name: "mode",
                type_str: "PaginateMode",
                default_value: Some("Infinite"),
                enum_values: &["SinglePage", "Infinite"],
                description: "`SinglePage` replaces each page; `Infinite` merges pages into one list.",
            },
            DirectiveArgDoc {
                name: "name",
                type_str: "String",
                default_value: None,
                enum_values: &[],
                description: "Optional `@list` name to also register the paginated field as a mutable list.",
            },
        ],
        snippet: "paginate(mode: ${1|Infinite,SinglePage|})",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "loading",
        signature: "directive @loading(count: Int, cascade: Boolean) on QUERY | MUTATION | SUBSCRIPTION | FIELD | FRAGMENT_DEFINITION | FRAGMENT_SPREAD",
        detail: "Flamme skeleton loading placeholders",
        summary: "Generates typed `PendingValue` (`LoadingType`) placeholder frames for skeleton UIs, narrowed with `isPending()` and `isLoaded()`.",
        locations: &[
            DirectiveLocation::Query,
            DirectiveLocation::Mutation,
            DirectiveLocation::Subscription,
            DirectiveLocation::Field,
            DirectiveLocation::FragmentDefinition,
            DirectiveLocation::FragmentSpread,
        ],
        arguments: &[
            DirectiveArgDoc {
                name: "count",
                type_str: "Int",
                default_value: None,
                enum_values: &[],
                description: "Number of placeholder items to emit for a list field while loading.",
            },
            DirectiveArgDoc {
                name: "cascade",
                type_str: "Boolean",
                default_value: Some("true"),
                enum_values: &[],
                description: "Whether loading placeholders cascade into nested selections.",
            },
        ],
        snippet: "loading",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "as",
        signature: "directive @as(name: String!) on FRAGMENT_SPREAD",
        detail: "Flamme aliased fragment spread",
        summary: "Aliases a fragment spread onto a dedicated property and cache key so the same fragment can be spread multiple times on one record with different arguments.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[DirectiveArgDoc {
            name: "name",
            type_str: "String!",
            default_value: None,
            enum_values: &[],
            description: "Property name on the parent data object that receives this fragment reference.",
        }],
        snippet: "as(name: \"$1\")",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "required",
        signature: "directive @required on FIELD | FRAGMENT_SPREAD",
        detail: "Flamme non-null field assertion",
        summary: "Marks a nullable field or fragment spread as required at read time, narrowing its generated TypeScript type to non-null.",
        locations: &[DirectiveLocation::Field, DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "required",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "defer",
        signature: "directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT",
        detail: "GraphQL incremental delivery (@defer)",
        summary: "Defers delivery of a fragment spread or inline fragment so the initial payload renders immediately and deferred patches stream into the cache.",
        locations: &[
            DirectiveLocation::FragmentSpread,
            DirectiveLocation::InlineFragment,
        ],
        arguments: &[
            DirectiveArgDoc {
                name: "if",
                type_str: "Boolean",
                default_value: Some("true"),
                enum_values: &[],
                description: "Defers only when true.",
            },
            DirectiveArgDoc {
                name: "label",
                type_str: "String",
                default_value: None,
                enum_values: &[],
                description: "Unique label identifying this deferred patch for `<Deferred>` and `useDeferred`.",
            },
        ],
        snippet: "defer(label: \"$1\")",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "stream",
        signature: "directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD",
        detail: "GraphQL incremental delivery (@stream)",
        summary: "Streams list items incrementally after delivering `initialCount` elements in the initial payload.",
        locations: &[DirectiveLocation::Field],
        arguments: &[
            DirectiveArgDoc {
                name: "if",
                type_str: "Boolean",
                default_value: Some("true"),
                enum_values: &[],
                description: "Streams only when true.",
            },
            DirectiveArgDoc {
                name: "label",
                type_str: "String",
                default_value: None,
                enum_values: &[],
                description: "Unique label identifying this streamed list patch.",
            },
            DirectiveArgDoc {
                name: "initialCount",
                type_str: "Int",
                default_value: Some("0"),
                enum_values: &[],
                description: "Number of list elements included in the initial payload.",
            },
        ],
        snippet: "stream(label: \"$1\", initialCount: ${2:0})",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "cache",
        signature: "directive @cache(policy: CachePolicy, partial: Boolean) on QUERY | MUTATION | SUBSCRIPTION",
        detail: "Flamme per-operation cache policy",
        summary: "Overrides the default cache policy and partial-data behavior for an operation.",
        locations: &[
            DirectiveLocation::Query,
            DirectiveLocation::Mutation,
            DirectiveLocation::Subscription,
        ],
        arguments: &[
            DirectiveArgDoc {
                name: "policy",
                type_str: "CachePolicy",
                default_value: None,
                enum_values: &[
                    "CacheOrNetwork",
                    "NetworkOnly",
                    "CacheAndNetwork",
                    "CacheOnly",
                ],
                description: "Cache read/fetch strategy for the operation.",
            },
            DirectiveArgDoc {
                name: "partial",
                type_str: "Boolean",
                default_value: None,
                enum_values: &[],
                description: "Whether partial cached results may be emitted before the network settles.",
            },
        ],
        snippet: "cache(policy: ${1|CacheOrNetwork,NetworkOnly,CacheAndNetwork,CacheOnly|})",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "dedupe",
        signature: "directive @dedupe(cancelFirst: Boolean, match: DedupeMatchMode) on QUERY | MUTATION",
        detail: "Flamme in-flight request deduplication",
        summary: "Controls how concurrent in-flight requests for the same operation are deduplicated or superseded.",
        locations: &[DirectiveLocation::Query, DirectiveLocation::Mutation],
        arguments: &[
            DirectiveArgDoc {
                name: "cancelFirst",
                type_str: "Boolean",
                default_value: Some("false"),
                enum_values: &[],
                description: "When true, aborts the earlier in-flight request instead of joining it.",
            },
            DirectiveArgDoc {
                name: "match",
                type_str: "DedupeMatchMode",
                default_value: Some("variables"),
                enum_values: &["variables", "all"],
                description: "`variables` matches identical variables; `all` deduplicates every call of the operation.",
            },
        ],
        snippet: "dedupe(cancelFirst: ${1|true,false|})",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "mask_enable",
        signature: "directive @mask_enable on FRAGMENT_SPREAD",
        detail: "Enable runtime fragment masking",
        summary: "Explicitly enables runtime fragment masking on this spread.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "mask_enable",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "mask_disable",
        signature: "directive @mask_disable on FRAGMENT_SPREAD",
        detail: "Disable runtime fragment masking",
        summary: "Opt-out of runtime fragment masking for this spread so the parent receives the fragment's fields directly.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "mask_disable",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "prepend",
        signature: "directive @prepend on FRAGMENT_SPREAD",
        detail: "Insert at start of @list",
        summary: "Places items inserted by a `<List>_insert`, `<List>_toggle`, or `<List>_upsert` spread at the beginning of the list.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "prepend",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "append",
        signature: "directive @append on FRAGMENT_SPREAD",
        detail: "Insert at end of @list",
        summary: "Places items inserted by a `<List>_insert`, `<List>_toggle`, or `<List>_upsert` spread at the end of the list.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "append",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "listTarget",
        signature: "directive @listTarget(name: String!) on FRAGMENT_SPREAD",
        detail: "Target a specific @list",
        summary: "Names the `@list` targeted by a mutation list-operation spread.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[DirectiveArgDoc {
            name: "name",
            type_str: "String!",
            default_value: None,
            enum_values: &[],
            description: "Name of the target `@list`.",
        }],
        snippet: "listTarget(name: \"$1\")",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "allLists",
        signature: "directive @allLists on FRAGMENT_SPREAD",
        detail: "Apply list operation to all filter variants",
        summary: "Applies a mutation list-operation spread to every cached filtered instance of the target `@list`.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "allLists",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "when",
        signature: "directive @when on FRAGMENT_SPREAD",
        detail: "Filter @list operation by arguments",
        summary: "Applies a list operation only to cached `@list` instances whose field arguments match the given filter pairs.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "when($1)",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "when_not",
        signature: "directive @when_not on FRAGMENT_SPREAD",
        detail: "Exclude @list instances by arguments",
        summary: "Excludes cached `@list` instances whose field arguments match the given filter pairs.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[],
        snippet: "when_not($1)",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "listID",
        signature: "directive @listID(value: ID!) on FRAGMENT_SPREAD",
        detail: "Target one @list instance by opaque ID",
        summary: "Targets one specific `@list` instance using the opaque `__id` stamped by `@includeListID`.",
        locations: &[DirectiveLocation::FragmentSpread],
        arguments: &[DirectiveArgDoc {
            name: "value",
            type_str: "ID!",
            default_value: None,
            enum_values: &[],
            description: "Variable or literal holding the opaque list id.",
        }],
        snippet: "listID(value: \\$$1)",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "includeListID",
        signature: "directive @includeListID on FIELD",
        detail: "Expose opaque __id on a @list field",
        summary: "Stamps an opaque `__id` property onto a `@list` field at runtime for targeted `@listID` mutations.",
        locations: &[DirectiveLocation::Field],
        arguments: &[],
        snippet: "includeListID",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "optimisticKey",
        signature: "directive @optimisticKey on FIELD",
        detail: "Optimistic temporary ID remapping",
        summary: "Marks the key field on a mutation payload so Flamme stamps a temporary optimistic ID and remaps it to the server ID on confirmation.",
        locations: &[DirectiveLocation::Field],
        arguments: &[],
        snippet: "optimisticKey",
        is_snippet: false,
    },
    DirectiveDoc {
        name: "include",
        signature: "directive @include(if: Boolean!) on FIELD | FRAGMENT_SPREAD | INLINE_FRAGMENT",
        detail: "GraphQL conditional inclusion",
        summary: "Directs the executor to include this field or fragment only when the `if` argument is true.",
        locations: &[
            DirectiveLocation::Field,
            DirectiveLocation::FragmentSpread,
            DirectiveLocation::InlineFragment,
        ],
        arguments: &[DirectiveArgDoc {
            name: "if",
            type_str: "Boolean!",
            default_value: None,
            enum_values: &["true", "false"],
            description: "Included when true.",
        }],
        snippet: "include(if: \\$$1)",
        is_snippet: true,
    },
    DirectiveDoc {
        name: "skip",
        signature: "directive @skip(if: Boolean!) on FIELD | FRAGMENT_SPREAD | INLINE_FRAGMENT",
        detail: "GraphQL conditional exclusion",
        summary: "Directs the executor to skip this field or fragment when the `if` argument is true.",
        locations: &[
            DirectiveLocation::Field,
            DirectiveLocation::FragmentSpread,
            DirectiveLocation::InlineFragment,
        ],
        arguments: &[DirectiveArgDoc {
            name: "if",
            type_str: "Boolean!",
            default_value: None,
            enum_values: &["true", "false"],
            description: "Skipped when true.",
        }],
        snippet: "skip(if: \\$$1)",
        is_snippet: true,
    },
];

/// Looks up one built-in Flamme or GraphQL directive by name (without `@`).
pub fn lookup_directive(name: &str) -> Option<&'static DirectiveDoc> {
    DIRECTIVE_CATALOG.iter().find(|entry| entry.name == name)
}

/// Extracted metadata for one schema field from the SDL AST.
#[derive(Clone, Debug, Default)]
pub struct SchemaFieldMeta {
    /// SDL description text.
    pub description: Option<String>,
    /// Deprecation reason when `@deprecated` is attached.
    pub deprecation_reason: Option<String>,
    /// Location of the field name in the schema SDL.
    pub name_loc: Option<Loc>,
    /// Argument descriptions keyed by argument name.
    pub arg_descriptions: HashMap<String, String>,
}

/// Extracted metadata for one schema type from the SDL AST.
#[derive(Clone, Debug, Default)]
pub struct SchemaTypeMeta {
    /// SDL description text.
    pub description: Option<String>,
    /// Location of the type name in the schema SDL.
    pub name_loc: Option<Loc>,
    /// Field metadata keyed by field name.
    pub fields: HashMap<String, SchemaFieldMeta>,
    /// Enum value descriptions keyed by value name.
    pub enum_descriptions: HashMap<String, String>,
}

/// Custom directive declared in the user's schema SDL.
#[derive(Clone, Debug)]
pub struct CustomDirectiveMeta {
    /// Directive name without `@`.
    pub name: String,
    /// SDL description text.
    pub description: Option<String>,
    /// Valid executable locations.
    pub locations: Vec<DirectiveLocation>,
    /// Argument name, type string, and optional description.
    pub arguments: Vec<(String, String, Option<String>)>,
}

/// Descriptions, deprecation reasons, SDL locations, and custom directives parsed from `SchemaIndex`.
#[derive(Clone, Debug, Default)]
pub struct SchemaMeta {
    /// Type metadata keyed by type name.
    pub types: HashMap<String, SchemaTypeMeta>,
    /// Custom directives declared in the user's schema beyond [`DIRECTIVE_CATALOG`].
    pub custom_directives: Vec<CustomDirectiveMeta>,
    pub query_type: String,
    pub mutation_type: Option<String>,
    pub subscription_type: Option<String>,
}

impl SchemaMeta {
    /// Extracts metadata from `schema.document`.
    pub fn from_schema(schema: &SchemaIndex) -> Self {
        let mut meta = Self {
            types: HashMap::new(),
            custom_directives: Vec::new(),
            query_type: "Query".to_string(),
            mutation_type: schema
                .named_type("Mutation")
                .map(|_| "Mutation".to_string()),
            subscription_type: schema
                .named_type("Subscription")
                .map(|_| "Subscription".to_string()),
        };

        for definition in &schema.document.definitions {
            match definition {
                TypeSystemDefinition::Schema(schema_def) => {
                    for op in &schema_def.operation_types {
                        match op.operation {
                            flamme_core::graphql::ast::OperationType::Query => {
                                meta.query_type = op.type_name.value.clone();
                            }
                            flamme_core::graphql::ast::OperationType::Mutation => {
                                meta.mutation_type = Some(op.type_name.value.clone());
                            }
                            flamme_core::graphql::ast::OperationType::Subscription => {
                                meta.subscription_type = Some(op.type_name.value.clone());
                            }
                        }
                    }
                }
                TypeSystemDefinition::Type(type_def) => {
                    record_type_meta(&mut meta.types, type_def);
                }
                TypeSystemDefinition::Directive(dir_def) => {
                    if lookup_directive(&dir_def.name.value).is_none() {
                        record_custom_directive(&mut meta.custom_directives, dir_def);
                    }
                }
            }
        }

        meta
    }
}

/// Records description and locations for one type definition or extension.
fn record_type_meta(types: &mut HashMap<String, SchemaTypeMeta>, type_def: &TypeDefinition) {
    let entry = types.entry(type_def.name().to_string()).or_default();
    match type_def {
        TypeDefinition::Object(node) => {
            if !node.is_extension {
                entry.name_loc = node.name.loc.or(node.loc);
            }
            if entry.description.is_none() {
                entry.description = node.description.as_deref().map(unquote_description);
            }
            record_fields(&mut entry.fields, &node.fields);
        }
        TypeDefinition::Interface(node) => {
            if !node.is_extension {
                entry.name_loc = node.name.loc.or(node.loc);
            }
            if entry.description.is_none() {
                entry.description = node.description.as_deref().map(unquote_description);
            }
            record_fields(&mut entry.fields, &node.fields);
        }
        TypeDefinition::Union(node) => {
            if !node.is_extension {
                entry.name_loc = node.name.loc.or(node.loc);
            }
            if entry.description.is_none() {
                entry.description = node.description.as_deref().map(unquote_description);
            }
        }
        TypeDefinition::Enum(node) => {
            if !node.is_extension {
                entry.name_loc = node.name.loc.or(node.loc);
            }
            if entry.description.is_none() {
                entry.description = node.description.as_deref().map(unquote_description);
            }
            for value in &node.values {
                if let Some(description) = &value.description {
                    entry
                        .enum_descriptions
                        .insert(value.name.value.clone(), unquote_description(description));
                }
            }
        }
        TypeDefinition::InputObject(node) => {
            if !node.is_extension {
                entry.name_loc = node.name.loc.or(node.loc);
            }
            if entry.description.is_none() {
                entry.description = node.description.as_deref().map(unquote_description);
            }
            record_input_fields(&mut entry.fields, &node.fields);
        }
        TypeDefinition::Scalar(node) => {
            if !node.is_extension {
                entry.name_loc = node.name.loc.or(node.loc);
            }
            if entry.description.is_none() {
                entry.description = node.description.as_deref().map(unquote_description);
            }
        }
    }
}

/// Records object or interface field metadata.
fn record_fields(target: &mut HashMap<String, SchemaFieldMeta>, fields: &[FieldDefinition]) {
    for field in fields {
        let mut arg_descriptions = HashMap::new();
        for arg in &field.arguments {
            if let Some(description) = &arg.description {
                arg_descriptions.insert(arg.name.value.clone(), unquote_description(description));
            }
        }
        target.insert(
            field.name.value.clone(),
            SchemaFieldMeta {
                description: field.description.as_deref().map(unquote_description),
                deprecation_reason: deprecation_reason(&field.directives),
                name_loc: field.name.loc.or(field.loc),
                arg_descriptions,
            },
        );
    }
}

/// Records input object field metadata.
fn record_input_fields(
    target: &mut HashMap<String, SchemaFieldMeta>,
    fields: &[InputValueDefinition],
) {
    for field in fields {
        target.insert(
            field.name.value.clone(),
            SchemaFieldMeta {
                description: field.description.as_deref().map(unquote_description),
                deprecation_reason: deprecation_reason(&field.directives),
                name_loc: field.name.loc.or(field.loc),
                arg_descriptions: HashMap::new(),
            },
        );
    }
}

fn record_custom_directive(target: &mut Vec<CustomDirectiveMeta>, directive: &DirectiveDefinition) {
    let locations: Vec<DirectiveLocation> = directive
        .locations
        .iter()
        .filter_map(|loc| DirectiveLocation::from_sdl(&loc.value))
        .collect();
    if locations.is_empty() {
        return;
    }
    let arguments = directive
        .arguments
        .iter()
        .map(|arg| {
            (
                arg.name.value.clone(),
                type_ref_string(&arg.type_node),
                arg.description.as_deref().map(unquote_description),
            )
        })
        .collect();
    target.push(CustomDirectiveMeta {
        name: directive.name.value.clone(),
        description: directive.description.as_deref().map(unquote_description),
        locations,
        arguments,
    });
}

/// Extracts the `@deprecated(reason: ...)` message when present.
fn deprecation_reason(directives: &[Directive]) -> Option<String> {
    let deprecated = directives
        .iter()
        .find(|dir| dir.name.value == "deprecated")?;
    if let Some(arg) = deprecated.argument("reason") {
        if let Value::StringValue { value, .. } = &arg.value {
            return Some(value.clone());
        }
    }
    Some("No longer supported".to_string())
}

/// Removes outer quotes from a GraphQL AST description literal (`"..."` or `"""..."""`).
fn unquote_description(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(inner) = trimmed
        .strip_prefix("\"\"\"")
        .and_then(|s| s.strip_suffix("\"\"\""))
    {
        return inner.trim().to_string();
    }
    if let Some(inner) = trimmed.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        return inner.replace("\\\"", "\"").replace("\\n", "\n");
    }
    trimmed.to_string()
}
