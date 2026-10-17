//! Fragment arguments (`spec/spec.md` §7.15): `@arguments`, `@with`, aliased spreads (`@as`)
//! and conditional spreads (§7.6), asserted on the artifacts, the printed documents and the
//! diagnostics the compiler produces for inline documents.

use flamme_core::config::RustConfig;
use flamme_core::contract::{ArtifactKind, GraphQLValue, IrDocument, SubscriptionSelection};
use flamme_core::diagnostics::Diagnostic;
use flamme_core::emit::emit_artifact;
use flamme_core::extract::{DocumentSurface, RawDocument};
use flamme_core::ir::build_ir;
use flamme_core::offsets::{Offset, SourceText};
use flamme_core::schema::{build_schema_index, SchemaIndexOptions};
use flamme_core::validate::{prepare_project, validate_project, ValidateOptions};

/// A schema with argument-taking fields on a keyed record, an embedded type and a link.
const SCHEMA: &str = r#"
type Query {
	species(id: Int!): Species
	all: [Species!]!
}
enum NameFormat { Display Slug }
type Species {
	id: Int!
	name(format: NameFormat = Display, locale: String): String!
	sprites: Sprites!
	evolvesFrom(depth: Int): Species
	stats(scale: Int): Stats!
}
type Sprites { front(size: Int): String! back: String! }
type Stats { hp: Int! }
"#;

/// One inline document.
fn document(name: &str, kind: ArtifactKind, text: &str) -> RawDocument {
    let ast = flamme_core::graphql::parse_document(text)
        .unwrap_or_else(|error| panic!("the test document parses: {error}\n{text}"));
    RawDocument {
        name: name.to_string(),
        kind,
        raw: text.to_string(),
        file: format!("src/{name}.gql"),
        relative_path: format!("src/{name}.gql"),
        surface: DocumentSurface::File,
        offset: 0,
        start: 0,
        end: text.len() as Offset,
        source_offsets: Vec::new(),
        ast,
        source: SourceText::new(text),
    }
}

/// A fragment document.
fn fragment(name: &str, text: &str) -> RawDocument {
    document(name, ArtifactKind::Fragment, text)
}

/// A query document.
fn query(name: &str, text: &str) -> RawDocument {
    document(name, ArtifactKind::Query, text)
}

/// Compiles a set of inline documents with the default config.
fn compile(documents: Vec<RawDocument>) -> (Vec<IrDocument>, Vec<Diagnostic>, Vec<String>) {
    compile_against(SCHEMA, documents)
}

/// Compiles a set of inline documents against another schema.
fn compile_against(sdl: &str, documents: Vec<RawDocument>) -> (Vec<IrDocument>, Vec<Diagnostic>, Vec<String>) {
    let config = RustConfig::default();
    let schema = build_schema_index(sdl, &SchemaIndexOptions::from_config(&config), "<inline>")
        .expect("the test schema indexes");
    let prepared = prepare_project(&config, &schema, &documents);
    let mut diagnostics: Vec<Diagnostic> = prepared.diagnostics.clone();
    diagnostics.extend(validate_project(&ValidateOptions {
        config: &config,
        schema: &schema,
        documents: &documents,
        imports: &[],
        imported_names: &[],
        index: &prepared.index,
    }));
    let artifacts: Vec<IrDocument> = documents
        .iter()
        .map(|entry| build_ir(entry, &documents, &prepared.index, &schema, &config))
        .collect();
    let modules = artifacts.iter().map(|entry| emit_artifact(entry, &schema, &config)).collect();
    (artifacts, diagnostics, modules)
}

/// The artifact of one document by name.
fn artifact<'a>(artifacts: &'a [IrDocument], name: &str) -> &'a IrDocument {
    artifacts.iter().find(|entry| entry.name == name).expect("the artifact exists")
}

/// The emitted module of one document by name.
fn module<'a>(artifacts: &[IrDocument], modules: &'a [String], name: &str) -> &'a str {
    let index = artifacts.iter().position(|entry| entry.name == name).expect("the artifact exists");
    &modules[index]
}

/// The selection of the `species` field of a query.
fn species(document: &IrDocument) -> &SubscriptionSelection {
    document.selection.fields.get("species").and_then(|field| field.selection.as_ref()).expect("species")
}

/// The diagnostics as `code: message` lines.
fn messages(diagnostics: &[Diagnostic]) -> Vec<String> {
    diagnostics.iter().map(|entry| format!("{}: {}", entry.code, entry.message)).collect()
}

const LOCALIZED_NAME: &str =
    "fragment LocalizedName on Species @arguments(locale: { type: \"String!\", default: \"en\" }) { name(locale: $locale) }";

#[test]
fn a_bound_spread_prints_a_clone_and_records_its_arguments() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName @with(locale: \"ja\") } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let spread = species(info).fragments.get("LocalizedName").expect("the reference");
    assert_eq!(
        spread.arguments.get("locale"),
        Some(&GraphQLValue::StringValue { value: "ja".into() })
    );
    let field = species(info).fields.get("name").expect("the inlined field");
    assert_eq!(field.key_raw, "name(locale: \"ja\")");
    assert_eq!(field.visible, Some(false));
    assert!(info.raw.contains("...LocalizedName_"), "{}", info.raw);
    assert!(info.raw.contains("name(locale: \"ja\")"), "{}", info.raw);
    assert!(!info.raw.contains("$locale"), "{}", info.raw);
    assert!(!info.raw.contains("@with"), "{}", info.raw);
}

#[test]
fn an_unbound_argument_takes_its_default() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let spread = species(info).fragments.get("LocalizedName").expect("the reference");
    assert_eq!(
        spread.arguments.get("locale"),
        Some(&GraphQLValue::StringValue { value: "en".into() })
    );
    assert_eq!(species(info).fields.get("name").expect("name").key_raw, "name(locale: \"en\")");
}

#[test]
fn the_fragment_artifact_reads_through_its_own_variable() {
    let (artifacts, _, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName } }"),
    ]);
    let own = artifact(&artifacts, "LocalizedName");
    assert_eq!(own.selection.fields.get("name").expect("name").key_raw, "name(locale: $locale)");
    let text = module(&artifacts, &modules, "LocalizedName");
    assert!(text.contains("readonly LocalizedName: FragmentRef | undefined;"), "{text}");
}

#[test]
fn an_enum_binding_is_keyed_the_way_the_runtime_evaluates_it() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Name",
            "fragment Name on Species @arguments(format: { type: \"NameFormat!\", default: Display }) { name(format: $format) }",
        ),
        query("Info", "query Info { species(id: 1) { id ...Name @with(format: Slug) } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert_eq!(species(info).fields.get("name").expect("name").key_raw, "name(format: \"Slug\")");
    assert!(info.raw.contains("name(format: Slug)"), "{}", info.raw);
}

#[test]
fn a_variable_binding_keeps_the_operation_variable() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info($lang: String!) { species(id: 1) { id ...LocalizedName @with(locale: $lang) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert_eq!(species(info).fields.get("name").expect("name").key_raw, "name(locale: $lang)");
    assert_eq!(
        species(info).fragments.get("LocalizedName").expect("reference").arguments.get("locale"),
        Some(&GraphQLValue::Variable { name: "lang".into() })
    );
    assert!(info.raw.contains("name(locale: $lang)"), "{}", info.raw);
}

#[test]
fn a_nested_binding_resolves_through_the_enclosing_fragment() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment(
            "Header",
            "fragment Header on Species @arguments(lang: { type: \"String!\" }) { id ...LocalizedName @with(locale: $lang) }",
        ),
        query("Info", "query Info { species(id: 1) { ...Header @with(lang: \"fr\") } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let header = artifact(&artifacts, "Header");
    assert_eq!(
        header.selection.fragments.get("LocalizedName").expect("reference").arguments.get("locale"),
        Some(&GraphQLValue::Variable { name: "lang".into() })
    );
    let info = artifact(&artifacts, "Info");
    assert_eq!(species(info).fields.get("name").expect("name").key_raw, "name(locale: \"fr\")");
    assert_eq!(
        species(info).fragments.get("LocalizedName").expect("reference").arguments.get("locale"),
        Some(&GraphQLValue::StringValue { value: "fr".into() })
    );
    assert!(info.raw.contains("name(locale: \"fr\")"), "{}", info.raw);
}

#[test]
fn aliased_spreads_are_two_references_and_two_wire_fields() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info { species(id: 1) { id name ...LocalizedName @with(locale: \"en\") @as(name: \"english\") ...LocalizedName @with(locale: \"ja\") @as(name: \"japanese\") } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let selection = species(info);
    assert!(selection.fragments.get("LocalizedName").is_none());
    let english = selection.fragment_aliases.get("english").expect("english");
    let japanese = selection.fragment_aliases.get("japanese").expect("japanese");
    assert_eq!(english.fragment, "LocalizedName");
    assert_eq!(japanese.arguments.get("locale"), Some(&GraphQLValue::StringValue { value: "ja".into() }));
    let keys: Vec<&str> = selection
        .fields
        .iter()
        .filter(|(_, field)| field.key_raw.starts_with("name("))
        .map(|(_, field)| field.key_raw.as_str())
        .collect();
    assert_eq!(keys, vec!["name(locale: \"en\")", "name(locale: \"ja\")"]);
    assert_eq!(selection.fields.get("name").expect("own name").key_raw, "name");
    assert_eq!(info.raw.matches("fragment LocalizedName_").count(), 2, "{}", info.raw);
    let text = module(&artifacts, &modules, "Info");
    assert!(text.contains("readonly english: {"), "{text}");
    assert!(text.contains("readonly japanese: {"), "{text}");
}

#[test]
fn a_conditional_spread_records_its_condition_and_types_it() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Sprite", "fragment Sprite on Species { sprites { back } }"),
        query(
            "Info",
            "query Info($withName: Boolean!) { species(id: 1) { id ...LocalizedName @include(if: $withName) ...Sprite @skip(if: true) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let spread = species(info).fragments.get("LocalizedName").expect("reference");
    let directives = spread.directives.as_ref().expect("the condition");
    assert_eq!(directives[0].name, "include");
    let text = module(&artifacts, &modules, "Info");
    assert!(text.contains("LocalizedName: FragmentRef | undefined;"), "{text}");
    assert!(text.contains("Sprite: undefined;"), "{text}");
}

#[test]
fn a_conditional_aliased_spread_is_undefined_in_the_type() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info($withName: Boolean!) { species(id: 1) { id ...LocalizedName @with(locale: \"ja\") @as(name: \"japanese\") @include(if: $withName) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let text = module(&artifacts, &modules, "Info");
    assert!(text.contains("} | undefined;"), "{text}");
}

#[test]
fn arguments_and_with_are_no_longer_reserved() {
    let (_, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName @with(locale: \"ja\") } }"),
    ]);
    assert!(diagnostics.iter().all(|entry| entry.code != "FLM1008"), "{:?}", messages(&diagnostics));
}

/// The codes one set of documents reports.
fn codes(documents: Vec<RawDocument>) -> Vec<String> {
    compile(documents).1.into_iter().map(|entry| entry.code).collect()
}

#[test]
fn a_malformed_declaration_is_flm1051() {
    let reported = compile(vec![
        fragment("Bad", "fragment Bad on Species @arguments(locale: { type: \"Strin!\" }, size: 3) { name(locale: $locale) }"),
        query("Info", "query Info { species(id: 1) { id ...Bad @with(locale: \"x\") } }"),
    ])
    .1;
    let lines = messages(&reported);
    assert!(lines.iter().any(|line| line.starts_with("FLM1051: Argument \"locale\" of fragment \"Bad\" declares the type \"Strin!\"")), "{lines:?}");
    assert!(lines.iter().any(|line| line.starts_with("FLM1051: Argument \"size\" of fragment \"Bad\" must be declared")), "{lines:?}");
}

#[test]
fn a_default_of_the_wrong_type_is_flm1052() {
    let lines = messages(&compile(vec![
        fragment("Bad", "fragment Bad on Species @arguments(locale: { type: \"String!\", default: 3 }) { name(locale: $locale) }"),
        query("Info", "query Info { species(id: 1) { id ...Bad } }"),
    ])
    .1);
    assert!(lines.iter().any(|line| line.starts_with("FLM1052: The default of argument \"locale\" of fragment \"Bad\" does not fit its type \"String!\": 3 is not a \"String!\".")), "{lines:?}");
}

#[test]
fn an_undeclared_binding_is_flm1053() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName @with(lang: \"ja\") } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1053: @with(lang: …) on the spread of \"LocalizedName\" names an argument the fragment does not declare; it declares locale.".to_string()), "{lines:?}");
}

#[test]
fn a_binding_of_the_wrong_type_is_flm1054() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info($n: Int!) { species(id: 1) { id ...LocalizedName @with(locale: 3) evolvesFrom(depth: 1) { id ...LocalizedName @with(locale: $n) } } }"),
    ])
    .1);
    assert!(lines.iter().any(|line| line == "FLM1054: @with(locale: …) on the spread of \"LocalizedName\" does not fit the declared type \"String!\": 3 is not a \"String!\"."), "{lines:?}");
    assert!(lines.iter().any(|line| line == "FLM1054: @with(locale: …) on the spread of \"LocalizedName\" does not fit the declared type \"String!\": \"$n\" is declared as \"Int!\"."), "{lines:?}");
}

#[test]
fn a_missing_required_binding_is_flm1055() {
    let lines = messages(&compile(vec![
        fragment("Required", "fragment Required on Species @arguments(locale: { type: \"String!\" }) { name(locale: $locale) }"),
        query("Info", "query Info { species(id: 1) { id ...Required } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1055: The spread of \"Required\" does not bind the required argument \"locale\" (\"String!\", no default); add @with(locale: …).".to_string()), "{lines:?}");
}

#[test]
fn two_unaliased_bindings_on_one_record_are_flm1056() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Header", "fragment Header on Species { id ...LocalizedName @with(locale: \"fr\") }"),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName @with(locale: \"ja\") ...Header } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1056: Fragment \"LocalizedName\" is spread twice on one record with different arguments, @with(locale: \"ja\") and @with(locale: \"fr\"), but a record has one \" $fragments\" slot per fragment.".to_string()), "{lines:?}");
}

#[test]
fn as_misuse_is_flm1057() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Sprite", "fragment Sprite on Sprites { back }"),
        query(
            "Info",
            "query Info { species(id: 1) { id name ...LocalizedName @as(name: \"name\") ...LocalizedName @with(locale: \"ja\") @as(name: \"1x\") ...LocalizedName @with(locale: \"de\") @as(name: \"de\") @mask_disable sprites { ...Sprite @as(name: \"s\") } } }",
        ),
    ])
    .1);
    for expected in [
        "FLM1057: @as(name: \"name\") collides with the field \"name\" in the same selection.",
        "FLM1057: @as on the spread of \"LocalizedName\" requires a name: @as(name: \"japanese\"), a string literal that is a valid GraphQL name.",
        "FLM1057: @as on the spread of \"LocalizedName\" names a reference, but the spread is unmasked (@mask_disable), so it has none; remove one of the two directives.",
        "FLM1057: @as on the spread of \"Sprite\" names a reference, but \"Sprites\" has no key fields, so the spread has none.",
    ] {
        assert!(lines.iter().any(|line| line == expected), "missing {expected}: {lines:?}");
    }
}

#[test]
fn a_binding_conflict_on_an_inline_value_is_reported_by_graphql_validation() {
    let found = codes(vec![
        fragment(
            "Front",
            "fragment Front on Species @arguments(size: { type: \"Int\" }) { sprites { front(size: $size) } }",
        ),
        query(
            "Info",
            "query Info { species(id: 1) { id ...Front @with(size: 1) @as(name: \"small\") ...Front @with(size: 2) @as(name: \"large\") } }",
        ),
    ]);
    assert!(found.contains(&"FLM1007".to_string()), "{found:?}");
}

#[test]
fn a_document_without_bindings_prints_as_before() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("Plain", "fragment Plain on Species { name }"),
        query("Info", "query Info { species(id: 1) { id ...Plain } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert!(info.raw.contains("fragment Plain on Species"), "{}", info.raw);
    assert!(info.raw.contains("...Plain"), "{}", info.raw);
}

#[test]
fn an_unbound_argument_is_recorded_apart_from_the_bound_ones() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("Loc", "fragment Loc on Species @arguments(locale: { type: \"String\" }) { name(locale: $locale) }"),
        query("Q", "query Q($locale: String) { species(id: 1) { id ...Loc } other: species(id: 2) { id name(locale: $locale) } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let q = artifact(&artifacts, "Q");
    let spread = species(q).fragments.get("Loc").expect("reference");
    assert!(spread.arguments.get("locale").is_none(), "an unbound argument is not bound to null");
    assert_eq!(spread.unbound, Some(vec!["locale".to_string()]));
    assert_eq!(species(q).fields.get("name").expect("name").key_raw, "name(locale: null)");
}

#[test]
fn an_explicit_null_binding_is_not_an_unbound_argument() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("Loc", "fragment Loc on Species @arguments(locale: { type: \"String\" }) { name(locale: $locale) }"),
        query("Q", "query Q { species(id: 1) { id ...Loc @with(locale: null) } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let spread = species(artifact(&artifacts, "Q")).fragments.get("Loc").expect("reference").clone();
    assert_eq!(spread.arguments.get("locale"), Some(&GraphQLValue::NullValue));
    assert_eq!(spread.unbound, None);
}

#[test]
fn a_spread_condition_on_an_operation_variable_inside_a_fragment_is_flm1058() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Cond", "fragment Cond on Species { id ...LocalizedName @include(if: $show) }"),
        fragment("Ok", "fragment Ok on Species @arguments(show: { type: \"Boolean!\" }) { id ...LocalizedName @include(if: $show) }"),
        query("Q", "query Q($show: Boolean!) { species(id: 1) { id ...Cond ...Ok @with(show: $show) } }"),
    ])
    .1);
    let flm1058: Vec<&String> = lines.iter().filter(|line| line.starts_with("FLM1058")).collect();
    assert_eq!(flm1058.len(), 1, "{lines:?}");
    assert!(flm1058[0].contains("inside fragment \"Cond\" reads \"$show\""), "{lines:?}");
}

#[test]
fn an_alias_colliding_with_a_field_of_an_unmasked_spread_is_flm1057() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("L", "fragment L on Species { id name }"),
        query("Q", "query Q { species(id: 1) { id ...L @mask_disable ...LocalizedName @with(locale: \"ja\") @as(name: \"name\") } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1057: @as(name: \"name\") collides with the field \"name\" in the same selection.".to_string()), "{lines:?}");
}

#[test]
fn an_alias_inside_an_unmasked_spread_becomes_the_parents_property() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Plate", "fragment Plate on Species { id ...LocalizedName @with(locale: \"ja\") @as(name: \"japanese\") }"),
        query("Q", "query Q { species(id: 1) { id ...Plate @mask_disable } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let q = artifact(&artifacts, "Q");
    let alias = species(q).fragment_aliases.get("japanese").expect("the alias is the parent's own");
    assert_eq!(alias.arguments.get("locale"), Some(&GraphQLValue::StringValue { value: "ja".into() }));
    assert!(module(&artifacts, &modules, "Q").contains("readonly japanese: {"));
}

#[test]
fn an_inline_field_whose_own_arguments_depend_on_the_binding_is_aliased() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("St", "fragment St on Species @arguments(scale: { type: \"Int\", default: 1 }) { stats(scale: $scale) { hp } }"),
        query("Q", "query Q { species(id: 1) { id ...St ...St @with(scale: 2) @as(name: \"doubled\") } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let q = artifact(&artifacts, "Q");
    let keys: Vec<&str> = species(q).fields.values().map(|field| field.key_raw.as_str()).collect();
    assert!(keys.contains(&"stats(scale: 1)") && keys.contains(&"stats(scale: 2)"), "{keys:?}");
    assert!(q.raw.contains(": stats(scale: 2)"), "{}", q.raw);
}

#[test]
fn a_literal_enum_is_keyed_like_a_bound_one() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("Name", "fragment Name on Species @arguments(format: { type: \"NameFormat!\", default: Display }) { name(format: $format) }"),
        query("Bound", "query Bound { species(id: 1) { id ...Name @with(format: Slug) } }"),
        query("Literal", "query Literal { species(id: 1) { id name(format: Slug) } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let bound = &species(artifact(&artifacts, "Bound")).fields.get("name").expect("name").key_raw;
    let literal = &species(artifact(&artifacts, "Literal")).fields.get("name").expect("name").key_raw;
    assert_eq!(bound, literal);
    assert_eq!(literal, "name(format: \"Slug\")");
}

const PAGED_SCHEMA: &str = r#"
type Query { species(id: Int!): Species node(id: ID!): Node }
interface Node { id: ID! }
type Species implements Node { id: ID! moves(first: Int, after: String, last: Int, before: String): MoveConnection! }
type MoveConnection { edges: [MoveEdge!]! pageInfo: PageInfo! }
type MoveEdge { cursor: String! node: Move! }
type Move { id: ID! name: String! }
type PageInfo { hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String endCursor: String }
"#;

#[test]
fn a_page_size_bound_by_a_fragment_argument_is_reported_accurately() {
    let lines = messages(&compile_against(PAGED_SCHEMA, vec![
        fragment("Moves", "fragment Moves on Species @arguments(count: { type: \"Int!\", default: 2 }) { id moves(first: $count) @paginate(mode: Infinite) { edges { node { id name } } } }"),
        query("Q", "query Q { species(id: 1) { id ...Moves @with(count: 3) } }"),
    ])
    .1);
    assert!(lines.iter().any(|line| line.starts_with("FLM1034: Field \"moves\" in document \"Moves\" takes its \"first\" from the fragment argument \"$count\"")), "{lines:?}");
    assert!(!lines.iter().any(|line| line.contains("must have either a \"first\"")), "{lines:?}");
}

#[test]
fn a_single_page_key_spells_an_enum_literal_like_a_bound_one() {
    let sdl = PAGED_SCHEMA.replace(
        "moves(first: Int, after: String, last: Int, before: String)",
        "moves(first: Int, after: String, last: Int, before: String, sort: Sort)",
    ) + "enum Sort { Asc Desc }\n";
    let (artifacts, diagnostics, _) = compile_against(&sdl, vec![
        fragment("Moves", "fragment Moves on Species @arguments(sort: { type: \"Sort\", default: Desc }) { id moves(first: 2, sort: $sort) @paginate(mode: SinglePage) { edges { node { id } } } }"),
        query("Bound", "query Bound { species(id: 1) { id ...Moves } }"),
        query("Literal", "query Literal { species(id: 1) { id moves(first: 2, sort: Desc) @paginate(mode: SinglePage) { edges { node { id } } } } }"),
    ]);
    assert!(diagnostics.iter().all(|entry| entry.severity != flamme_core::diagnostics::Severity::Error), "{:?}", messages(&diagnostics));
    let key = |name: &str| species(artifact(&artifacts, name)).fields.get("moves").expect("moves").key_raw.clone();
    assert_eq!(key("Bound"), key("Literal"));
    assert!(key("Literal").contains("sort: \"Desc\""), "{}", key("Literal"));
}

#[test]
fn an_inline_fragment_condition_reaches_the_spreads_inside_it() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Q", "query Q($show: Boolean!) { species(id: 1) { id ... @include(if: $show) { ...LocalizedName } } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let spread = species(artifact(&artifacts, "Q")).fragments.get("LocalizedName").expect("reference").clone();
    assert_eq!(spread.directives.expect("the inline fragment's condition")[0].name, "include");
    assert!(module(&artifacts, &modules, "Q").contains("LocalizedName: FragmentRef | undefined;"));
}

#[test]
fn flm1058_covers_an_inline_condition_and_spares_an_unmasked_spread() {
    let lines = messages(&compile(vec![
        fragment("Plain", "fragment Plain on Species { id }"),
        fragment("Inline", "fragment Inline on Species { id ... @include(if: $show) { ...Plain } }"),
        fragment("Unmasked", "fragment Unmasked on Species { id ...Plain @mask_disable @include(if: $show) }"),
        query("Q", "query Q($show: Boolean!) { species(id: 1) { id ...Inline ...Unmasked } }"),
    ])
    .1);
    let flm1058: Vec<&String> = lines.iter().filter(|line| line.starts_with("FLM1058")).collect();
    assert_eq!(flm1058.len(), 1, "{lines:?}");
    assert!(flm1058[0].contains("on an inline fragment around the spread of \"Plain\" inside fragment \"Inline\""), "{lines:?}");
}
