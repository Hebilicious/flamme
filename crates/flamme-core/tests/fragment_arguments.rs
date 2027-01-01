//! Fragment arguments (`spec/spec.md` §7.15, the fragment-arguments RFC syntax), aliased spreads (`@as`)
//! and conditional spreads (§7.6), asserted on the artifacts, the printed documents and the
//! diagnostics the compiler produces for inline documents.

use flamme_core::config::RustConfig;
use flamme_core::contract::{ArtifactKind, GraphQLValue, IrDocument, SubscriptionSelection};
use flamme_core::diagnostics::Diagnostic;
use flamme_core::emit::emit_artifact;
use flamme_core::extract::{DocumentSurface, RawDocument};
use flamme_core::ir::build_ir;
use flamme_core::offsets::{Offset, SourceText};
use flamme_core::schema::{SchemaIndexOptions, build_schema_index};
use flamme_core::validate::{ValidateOptions, prepare_project, validate_project};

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
fn compile_against(
    sdl: &str,
    documents: Vec<RawDocument>,
) -> (Vec<IrDocument>, Vec<Diagnostic>, Vec<String>) {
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
    let conditional = flamme_core::emit::conditional_fragments(&artifacts);
    let modules = artifacts
        .iter()
        .map(|entry| emit_artifact(entry, &schema, &config, &conditional))
        .collect();
    (artifacts, diagnostics, modules)
}

/// The artifact of one document by name.
fn artifact<'a>(artifacts: &'a [IrDocument], name: &str) -> &'a IrDocument {
    artifacts
        .iter()
        .find(|entry| entry.name == name)
        .expect("the artifact exists")
}

/// The emitted module of one document by name.
fn module<'a>(artifacts: &[IrDocument], modules: &'a [String], name: &str) -> &'a str {
    let index = artifacts
        .iter()
        .position(|entry| entry.name == name)
        .expect("the artifact exists");
    &modules[index]
}

/// The selection of the `species` field of a query.
fn species(document: &IrDocument) -> &SubscriptionSelection {
    document
        .selection
        .fields
        .get("species")
        .and_then(|field| field.selection.as_ref())
        .expect("species")
}

/// The diagnostics as `code: message` lines.
fn messages(diagnostics: &[Diagnostic]) -> Vec<String> {
    diagnostics
        .iter()
        .map(|entry| format!("{}: {}", entry.code, entry.message))
        .collect()
}

const LOCALIZED_NAME: &str =
    "fragment LocalizedName($locale: String! = \"en\") on Species { name(locale: $locale) }";

#[test]
fn a_bound_spread_prints_a_clone_and_records_its_arguments() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info { species(id: 1) { id ...LocalizedName(locale: \"ja\") } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let spread = species(info)
        .fragments
        .get("LocalizedName")
        .expect("the reference");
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
    assert!(!info.raw.contains("LocalizedName("), "{}", info.raw);
}

#[test]
fn an_unbound_argument_takes_its_default() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info { species(id: 1) { id ...LocalizedName } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let spread = species(info)
        .fragments
        .get("LocalizedName")
        .expect("the reference");
    assert_eq!(
        spread.arguments.get("locale"),
        Some(&GraphQLValue::StringValue { value: "en".into() })
    );
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        "name(locale: \"en\")"
    );
}

#[test]
fn the_fragment_artifact_reads_through_its_own_variable() {
    let (artifacts, _, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info { species(id: 1) { id ...LocalizedName } }",
        ),
    ]);
    let own = artifact(&artifacts, "LocalizedName");
    assert_eq!(
        own.selection.fields.get("name").expect("name").key_raw,
        "name(locale: $locale)"
    );
    let text = module(&artifacts, &modules, "LocalizedName");
    assert!(
        text.contains("readonly LocalizedName: FragmentRef;"),
        "{text}"
    );
}

#[test]
fn an_enum_binding_is_keyed_the_way_the_runtime_evaluates_it() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Name",
            "fragment Name($format: NameFormat! = Display) on Species { name(format: $format) }",
        ),
        query(
            "Info",
            "query Info { species(id: 1) { id ...Name(format: Slug) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        "name(format: \"Slug\")"
    );
    assert!(info.raw.contains("name(format: Slug)"), "{}", info.raw);
}

#[test]
fn a_variable_binding_keeps_the_operation_variable() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info($lang: String!) { species(id: 1) { id ...LocalizedName(locale: $lang) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        "name(locale: $lang)"
    );
    assert_eq!(
        species(info)
            .fragments
            .get("LocalizedName")
            .expect("reference")
            .arguments
            .get("locale"),
        Some(&GraphQLValue::Variable {
            name: "lang".into()
        })
    );
    assert!(info.raw.contains("name(locale: $lang)"), "{}", info.raw);
}

#[test]
fn a_nested_binding_resolves_through_the_enclosing_fragment() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment(
            "Header",
            "fragment Header($lang: String!) on Species { id ...LocalizedName(locale: $lang) }",
        ),
        query(
            "Info",
            "query Info { species(id: 1) { ...Header(lang: \"fr\") } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let header = artifact(&artifacts, "Header");
    assert_eq!(
        header
            .selection
            .fragments
            .get("LocalizedName")
            .expect("reference")
            .arguments
            .get("locale"),
        Some(&GraphQLValue::Variable {
            name: "lang".into()
        })
    );
    let info = artifact(&artifacts, "Info");
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        "name(locale: \"fr\")"
    );
    assert_eq!(
        species(info)
            .fragments
            .get("LocalizedName")
            .expect("reference")
            .arguments
            .get("locale"),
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
            "query Info { species(id: 1) { id name ...LocalizedName(locale: \"en\") @as(name: \"english\") ...LocalizedName(locale: \"ja\") @as(name: \"japanese\") } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let selection = species(info);
    assert!(selection.fragments.get("LocalizedName").is_none());
    let english = selection.fragment_aliases.get("english").expect("english");
    let japanese = selection
        .fragment_aliases
        .get("japanese")
        .expect("japanese");
    assert_eq!(english.fragment, "LocalizedName");
    assert_eq!(
        japanese.arguments.get("locale"),
        Some(&GraphQLValue::StringValue { value: "ja".into() })
    );
    let keys: Vec<&str> = selection
        .fields
        .iter()
        .filter(|(_, field)| field.key_raw.starts_with("name("))
        .map(|(_, field)| field.key_raw.as_str())
        .collect();
    assert_eq!(keys, vec!["name(locale: \"en\")", "name(locale: \"ja\")"]);
    assert_eq!(
        selection.fields.get("name").expect("own name").key_raw,
        "name"
    );
    assert_eq!(
        info.raw.matches("fragment LocalizedName_").count(),
        2,
        "{}",
        info.raw
    );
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
    let spread = species(info)
        .fragments
        .get("LocalizedName")
        .expect("reference");
    let directives = spread.directives.as_ref().expect("the condition");
    assert_eq!(directives[0].name, "include");
    let text = module(&artifacts, &modules, "Info");
    assert!(
        text.contains("LocalizedName: FragmentRef | undefined;"),
        "{text}"
    );
    assert!(text.contains("Sprite: undefined;"), "{text}");
}

#[test]
fn a_conditional_aliased_spread_is_undefined_in_the_type() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info($withName: Boolean!) { species(id: 1) { id ...LocalizedName(locale: \"ja\") @as(name: \"japanese\") @include(if: $withName) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let text = module(&artifacts, &modules, "Info");
    assert!(text.contains("} | undefined;"), "{text}");
}

#[test]
fn arguments_and_with_are_replaced_by_the_rfc_syntax() {
    let lines = messages(&compile(vec![
        fragment("Old", "fragment Old on Species @arguments(locale: { type: \"String\" }) { id name(locale: $locale) }"),
        query("Info", "query Info { species(id: 1) { id ...Old @with(locale: \"ja\") } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1061: Directive \"@arguments\" was replaced by the fragment-arguments syntax; declare the variables on the fragment: fragment Name($locale: String! = \"en\") on Type.".to_string()), "{lines:?}");
    assert!(lines.contains(&"FLM1061: Directive \"@with\" was replaced by the fragment-arguments syntax; pass the arguments on the spread: ...Name(locale: \"ja\").".to_string()), "{lines:?}");
    assert!(
        lines.iter().all(|line| !line.starts_with("FLM1008")),
        "{lines:?}"
    );
}

/// The codes one set of documents reports.
fn codes(documents: Vec<RawDocument>) -> Vec<String> {
    compile(documents)
        .1
        .into_iter()
        .map(|entry| entry.code)
        .collect()
}

#[test]
fn a_variable_that_is_not_an_input_type_or_declared_twice_is_flm1051() {
    let lines = messages(&compile(vec![
        fragment("Bad", "fragment Bad($locale: Strin!, $size: Int, $size: Int) on Species { name(locale: $locale) stats(scale: $size) { hp } }"),
        query("Info", "query Info { species(id: 1) { id ...Bad(locale: \"x\") } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1051: Variable \"$locale\" of fragment \"Bad\" has the type \"Strin!\", which is not an input type of the schema.".to_string()), "{lines:?}");
    assert!(
        lines.contains(
            &"FLM1051: Fragment \"Bad\" declares the variable \"$size\" more than once."
                .to_string()
        ),
        "{lines:?}"
    );
}

#[test]
fn a_default_of_the_wrong_type_is_flm1052() {
    let lines = messages(
        &compile(vec![
            fragment(
                "Bad",
                "fragment Bad($locale: String! = 3) on Species { name(locale: $locale) }",
            ),
            query("Info", "query Info { species(id: 1) { id ...Bad } }"),
        ])
        .1,
    );
    assert!(lines.contains(&"FLM1052: The default of variable \"$locale\" of fragment \"Bad\" does not fit its type \"String!\": 3 is not a \"String!\".".to_string()), "{lines:?}");
}

#[test]
fn an_undeclared_or_repeated_argument_is_flm1053() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id ...LocalizedName(lang: \"ja\") other: evolvesFrom(depth: 1) { id ...LocalizedName(locale: \"a\", locale: \"b\") } } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1053: ...LocalizedName(lang: …) passes an argument the fragment does not declare; it declares $locale.".to_string()), "{lines:?}");
    assert!(
        lines.contains(
            &"FLM1053: ...LocalizedName(locale: …) passes \"locale\" more than once.".to_string()
        ),
        "{lines:?}"
    );
}

#[test]
fn an_argument_of_the_wrong_type_is_flm1054() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info($n: Int!, $term: String) { species(id: 1) { id ...LocalizedName(locale: 3) evolvesFrom(depth: 1) { id ...LocalizedName(locale: $n) } } }"),
        fragment("Filtered", "fragment Filtered($filter: [String]) on Species { name(locale: \"x\") @include(if: true) stats(scale: 1) { hp } evolvesFrom(depth: 1) { id } id ...LocalizedName(locale: \"a\") }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1054: ...LocalizedName(locale: …) does not fit the variable's type \"String!\": 3 is not a \"String!\".".to_string()), "{lines:?}");
    assert!(lines.contains(&"FLM1054: ...LocalizedName(locale: …) does not fit the variable's type \"String!\": \"$n\" is declared as \"Int!\".".to_string()), "{lines:?}");
}

#[test]
fn a_list_or_object_argument_holding_a_variable_is_flm1054() {
    let lines = messages(&compile(vec![
        fragment("Many", "fragment Many($locales: [String]) on Species { id name(locale: \"x\") @skip(if: false) l: name(locale: $locales) }"),
        query("Info", "query Info($lang: String) { species(id: 1) { id ...Many(locales: [$lang]) } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1054: ...Many(locales: …) does not fit the variable's type \"[String]\": a list or object containing a variable cannot be part of a cache key; pass the variable itself, or a literal.".to_string()), "{lines:?}");
}

#[test]
fn a_missing_required_variable_is_flm1055() {
    let lines = messages(
        &compile(vec![
            fragment(
                "Required",
                "fragment Required($locale: String!) on Species { name(locale: $locale) }",
            ),
            query("Info", "query Info { species(id: 1) { id ...Required } }"),
        ])
        .1,
    );
    assert!(lines.contains(&"FLM1055: The spread of \"Required\" does not pass the required variable \"$locale\" (\"String!\", no default); write ...Required(locale: …).".to_string()), "{lines:?}");
}

#[test]
fn two_unaliased_bindings_on_one_record_are_flm1056() {
    let lines = messages(
        &compile(vec![
            fragment("LocalizedName", LOCALIZED_NAME),
            fragment(
                "Header",
                "fragment Header on Species { id ...LocalizedName(locale: \"fr\") }",
            ),
            query(
                "Info",
                "query Info { species(id: 1) { id ...LocalizedName(locale: \"ja\") ...Header } }",
            ),
        ])
        .1,
    );
    assert!(lines.contains(&"FLM1056: Fragment \"LocalizedName\" is spread twice on one record with different arguments, (locale: \"ja\") and (locale: \"fr\"), but a record has one \" $fragments\" slot per fragment.".to_string()), "{lines:?}");
}

#[test]
fn an_unused_fragment_variable_is_flm1060() {
    let lines = messages(&compile(vec![
        fragment("Unused", "fragment Unused($locale: String, $show: Boolean = true) on Species { id ...Plain @include(if: $show) }"),
        fragment("Plain", "fragment Plain on Species { name }"),
        query("Info", "query Info { species(id: 1) { id ...Unused } }"),
    ])
    .1);
    assert!(lines.contains(&"FLM1060: Variable \"$locale\" is declared by fragment \"Unused\" but never used in it; a fragment variable is scoped to its fragment, so use it there or remove it.".to_string()), "{lines:?}");
    assert!(
        lines
            .iter()
            .all(|line| !line.contains("\"$show\" is declared")),
        "{lines:?}"
    );
}

#[test]
fn a_fragment_variable_shadows_an_operation_variable() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment(
            "Outer",
            "fragment Outer on Species { id ...LocalizedName(locale: $locale) }",
        ),
        query(
            "Info",
            "query Info($locale: String!) { species(id: 1) { id ...Outer other: evolvesFrom(depth: 1) { id ...LocalizedName(locale: \"ja\") } } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        "name(locale: $locale)"
    );
    let unused = messages(
        &compile(vec![
            fragment("LocalizedName", LOCALIZED_NAME),
            query(
                "Shadowed",
                "query Shadowed($locale: String) { species(id: 1) { id ...LocalizedName } }",
            ),
        ])
        .1,
    );
    assert!(
        unused
            .iter()
            .any(|line| line
                .contains("Variable \"$locale\" is never used in operation \"Shadowed\"")),
        "{unused:?}"
    );
}

#[test]
fn a_field_clash_with_a_bound_spread_says_to_add_as() {
    let reported = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query("Info", "query Info { species(id: 1) { id name(locale: \"en\") ...LocalizedName(locale: \"ja\") } }"),
    ])
    .1;
    let clash = reported
        .iter()
        .find(|entry| entry.code == "FLM1007")
        .expect("the overlap is reported");
    assert_eq!(
        clash.hint.as_deref(),
        Some(
            "the fragment spread with arguments selects \"name\" too; give that spread its own reference with @as(name: \"…\"), as in ...LocalizedName(locale: \"ja\") @as(name: \"localizedName\")"
        )
    );
}

#[test]
fn as_misuse_is_flm1057() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Sprite", "fragment Sprite on Sprites { back }"),
        query(
            "Info",
            "query Info { species(id: 1) { id name ...LocalizedName @as(name: \"name\") ...LocalizedName(locale: \"ja\") @as(name: \"1x\") ...LocalizedName(locale: \"de\") @as(name: \"de\") @mask_disable sprites { ...Sprite @as(name: \"s\") } } }",
        ),
    ])
    .1);
    for expected in [
        "FLM1057: @as(name: \"name\") collides with the field \"name\" in the same selection.",
        "FLM1057: @as on the spread of \"LocalizedName\" requires a name: @as(name: \"japanese\"), a string literal that is a valid GraphQL name.",
        "FLM1057: @as on the spread of \"LocalizedName\" names a reference, but the spread is unmasked (@mask_disable), so it has none; remove one of the two directives.",
        "FLM1057: @as on the spread of \"Sprite\" names a reference, but \"Sprites\" has no key fields, so the spread has none.",
    ] {
        assert!(
            lines.iter().any(|line| line == expected),
            "missing {expected}: {lines:?}"
        );
    }
}

#[test]
fn a_binding_conflict_on_an_inline_value_is_reported_by_graphql_validation() {
    let found = codes(vec![
        fragment(
            "Front",
            "fragment Front($size: Int) on Species { sprites { front(size: $size) } }",
        ),
        query(
            "Info",
            "query Info { species(id: 1) { id ...Front(size: 1) @as(name: \"small\") ...Front(size: 2) @as(name: \"large\") } }",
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
    assert!(
        info.raw.contains("fragment Plain on Species"),
        "{}",
        info.raw
    );
    assert!(info.raw.contains("...Plain"), "{}", info.raw);
}

#[test]
fn an_unbound_argument_is_recorded_apart_from_the_bound_ones() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Loc",
            "fragment Loc($locale: String) on Species { name(locale: $locale) }",
        ),
        query(
            "Q",
            "query Q($locale: String) { species(id: 1) { id ...Loc } other: species(id: 2) { id name(locale: $locale) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let q = artifact(&artifacts, "Q");
    let spread = species(q).fragments.get("Loc").expect("reference");
    assert!(
        spread.arguments.get("locale").is_none(),
        "an unbound argument is not bound to null"
    );
    assert_eq!(spread.unbound, Some(vec!["locale".to_string()]));
    assert_eq!(
        species(q).fields.get("name").expect("name").key_raw,
        "name(locale: null)"
    );
}

#[test]
fn an_explicit_null_binding_is_not_an_unbound_argument() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Loc",
            "fragment Loc($locale: String) on Species { name(locale: $locale) }",
        ),
        query(
            "Q",
            "query Q { species(id: 1) { id ...Loc(locale: null) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let spread = species(artifact(&artifacts, "Q"))
        .fragments
        .get("Loc")
        .expect("reference")
        .clone();
    assert_eq!(
        spread.arguments.get("locale"),
        Some(&GraphQLValue::NullValue)
    );
    assert_eq!(spread.unbound, None);
}

#[test]
fn a_spread_condition_on_an_operation_variable_inside_a_fragment_is_flm1058() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Cond", "fragment Cond on Species { id ...LocalizedName @include(if: $show) }"),
        fragment("Ok", "fragment Ok($show: Boolean!) on Species { id ...LocalizedName @include(if: $show) }"),
        query("Q", "query Q($show: Boolean!) { species(id: 1) { id ...Cond ...Ok(show: $show) } }"),
    ])
    .1);
    let flm1058: Vec<&String> = lines
        .iter()
        .filter(|line| line.starts_with("FLM1058"))
        .collect();
    assert_eq!(flm1058.len(), 1, "{lines:?}");
    assert!(
        flm1058[0].contains("inside fragment \"Cond\" reads \"$show\""),
        "{lines:?}"
    );
}

#[test]
fn an_alias_colliding_with_a_field_of_an_unmasked_spread_is_flm1057() {
    let lines = messages(&compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("L", "fragment L on Species { id name }"),
        query("Q", "query Q { species(id: 1) { id ...L @mask_disable ...LocalizedName(locale: \"ja\") @as(name: \"name\") } }"),
    ])
    .1);
    assert!(
        lines.contains(
            &"FLM1057: @as(name: \"name\") collides with the field \"name\" in the same selection."
                .to_string()
        ),
        "{lines:?}"
    );
}

#[test]
fn an_alias_inside_an_unmasked_spread_becomes_the_parents_property() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment(
            "Plate",
            "fragment Plate on Species { id ...LocalizedName(locale: \"ja\") @as(name: \"japanese\") }",
        ),
        query(
            "Q",
            "query Q { species(id: 1) { id ...Plate @mask_disable } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let q = artifact(&artifacts, "Q");
    let alias = species(q)
        .fragment_aliases
        .get("japanese")
        .expect("the alias is the parent's own");
    assert_eq!(
        alias.arguments.get("locale"),
        Some(&GraphQLValue::StringValue { value: "ja".into() })
    );
    assert!(module(&artifacts, &modules, "Q").contains("readonly japanese: {"));
}

#[test]
fn an_inline_field_whose_own_arguments_depend_on_the_binding_is_aliased() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "St",
            "fragment St($scale: Int = 1) on Species { stats(scale: $scale) { hp } }",
        ),
        query(
            "Q",
            "query Q { species(id: 1) { id ...St ...St(scale: 2) @as(name: \"doubled\") } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let q = artifact(&artifacts, "Q");
    let keys: Vec<&str> = species(q)
        .fields
        .values()
        .map(|field| field.key_raw.as_str())
        .collect();
    assert!(
        keys.contains(&"stats(scale: 1)") && keys.contains(&"stats(scale: 2)"),
        "{keys:?}"
    );
    assert!(q.raw.contains(": stats(scale: 2)"), "{}", q.raw);
}

#[test]
fn a_literal_enum_is_keyed_like_a_bound_one() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Name",
            "fragment Name($format: NameFormat! = Display) on Species { name(format: $format) }",
        ),
        query(
            "Bound",
            "query Bound { species(id: 1) { id ...Name(format: Slug) } }",
        ),
        query(
            "Literal",
            "query Literal { species(id: 1) { id name(format: Slug) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let bound = &species(artifact(&artifacts, "Bound"))
        .fields
        .get("name")
        .expect("name")
        .key_raw;
    let literal = &species(artifact(&artifacts, "Literal"))
        .fields
        .get("name")
        .expect("name")
        .key_raw;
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
        fragment("Moves", "fragment Moves($count: Int! = 2) on Species { id moves(first: $count) @paginate(mode: Infinite) { edges { node { id name } } } }"),
        query("Q", "query Q { species(id: 1) { id ...Moves(count: 3) } }"),
    ])
    .1);
    assert!(lines.iter().any(|line| line.starts_with("FLM1034: Field \"moves\" in document \"Moves\" takes its \"first\" from the fragment variable \"$count\"")), "{lines:?}");
    assert!(
        !lines
            .iter()
            .any(|line| line.contains("must have either a \"first\"")),
        "{lines:?}"
    );
}

#[test]
fn a_single_page_key_spells_an_enum_literal_like_a_bound_one() {
    let sdl = PAGED_SCHEMA.replace(
        "moves(first: Int, after: String, last: Int, before: String)",
        "moves(first: Int, after: String, last: Int, before: String, sort: Sort)",
    ) + "enum Sort { Asc Desc }\n";
    let (artifacts, diagnostics, _) = compile_against(
        &sdl,
        vec![
            fragment(
                "Moves",
                "fragment Moves($sort: Sort = Desc) on Species { id moves(first: 2, sort: $sort) @paginate(mode: SinglePage) { edges { node { id } } } }",
            ),
            query("Bound", "query Bound { species(id: 1) { id ...Moves } }"),
            query(
                "Literal",
                "query Literal { species(id: 1) { id moves(first: 2, sort: Desc) @paginate(mode: SinglePage) { edges { node { id } } } } }",
            ),
        ],
    );
    assert!(
        diagnostics
            .iter()
            .all(|entry| entry.severity != flamme_core::diagnostics::Severity::Error),
        "{:?}",
        messages(&diagnostics)
    );
    let key = |name: &str| {
        species(artifact(&artifacts, name))
            .fields
            .get("moves")
            .expect("moves")
            .key_raw
            .clone()
    };
    assert_eq!(key("Bound"), key("Literal"));
    assert!(
        key("Literal").contains("sort: \"Desc\""),
        "{}",
        key("Literal")
    );
}

#[test]
fn an_inline_fragment_condition_reaches_the_spreads_inside_it() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Q",
            "query Q($show: Boolean!) { species(id: 1) { id ... @include(if: $show) { ...LocalizedName } } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let spread = species(artifact(&artifacts, "Q"))
        .fragments
        .get("LocalizedName")
        .expect("reference")
        .clone();
    assert_eq!(
        spread.directives.expect("the inline fragment's condition")[0].name,
        "include"
    );
    assert!(module(&artifacts, &modules, "Q").contains("LocalizedName: FragmentRef | undefined;"));
}

#[test]
fn flm1058_covers_an_inline_condition_and_spares_an_unmasked_spread() {
    let lines = messages(
        &compile(vec![
            fragment("Plain", "fragment Plain on Species { id }"),
            fragment(
                "Inline",
                "fragment Inline on Species { id ... @include(if: $show) { ...Plain } }",
            ),
            fragment(
                "Unmasked",
                "fragment Unmasked on Species { id ...Plain @mask_disable @include(if: $show) }",
            ),
            query(
                "Q",
                "query Q($show: Boolean!) { species(id: 1) { id ...Inline ...Unmasked } }",
            ),
        ])
        .1,
    );
    let flm1058: Vec<&String> = lines
        .iter()
        .filter(|line| line.starts_with("FLM1058"))
        .collect();
    assert_eq!(flm1058.len(), 1, "{lines:?}");
    assert!(
        flm1058[0].contains(
            "on an inline fragment around the spread of \"Plain\" inside fragment \"Inline\""
        ),
        "{lines:?}"
    );
}

#[test]
fn a_key_accepts_undefined_only_for_a_fragment_used_under_a_condition() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment(
            "Plain",
            "fragment Plain on Species { evolvesFrom(depth: 1) { id } }",
        ),
        query(
            "Info",
            "query Info($show: Boolean!) { species(id: 1) { id ...LocalizedName ...Plain @include(if: $show) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let strict = module(&artifacts, &modules, "LocalizedName");
    assert!(
        strict.contains("\t\treadonly LocalizedName: FragmentRef;\n"),
        "{strict}"
    );
    let loose = module(&artifacts, &modules, "Plain");
    assert!(
        loose.contains("\t\treadonly Plain: FragmentRef | undefined;\n"),
        "{loose}"
    );
    let parent = module(&artifacts, &modules, "Info");
    assert!(
        parent.contains("Plain: FragmentRef | undefined;"),
        "{parent}"
    );
}

#[test]
fn a_conditional_inline_fragment_or_alias_makes_the_key_accept_undefined() {
    let (artifacts, diagnostics, modules) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        fragment("Plain", "fragment Plain on Species { name }"),
        query(
            "Info",
            "query Info($show: Boolean!) { species(id: 1) { id ... @skip(if: $show) { ...Plain } ...LocalizedName(locale: \"ja\") @as(name: \"japanese\") @include(if: $show) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    assert!(
        module(&artifacts, &modules, "Plain").contains("readonly Plain: FragmentRef | undefined;")
    );
    assert!(
        module(&artifacts, &modules, "LocalizedName")
            .contains("readonly LocalizedName: FragmentRef | undefined;")
    );
}

#[test]
fn an_unset_operation_variable_gives_way_to_the_fragment_default() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Name",
            "fragment Name($format: NameFormat = Slug) on Species { name(format: $format) }",
        ),
        query(
            "Info",
            "query Info($format: NameFormat) { species(id: 1) { id ...Name(format: $format) } }",
        ),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    let synthesized = "format__or_Name_format";
    assert!(
        info.raw
            .contains(&format!("query Info(${synthesized}: NameFormat = Slug)")),
        "{}",
        info.raw
    );
    assert!(
        info.raw.contains(&format!("name(format: ${synthesized})")),
        "{}",
        info.raw
    );
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        format!("name(format: ${synthesized})")
    );
    assert_eq!(
        species(info)
            .fragments
            .get("Name")
            .expect("reference")
            .arguments
            .get("format"),
        Some(&GraphQLValue::Variable {
            name: synthesized.into()
        })
    );
    let input = &info.input;
    assert_eq!(input.derived.get(synthesized), Some(&"format".to_string()));
    assert_eq!(
        input.defaults.get(synthesized),
        Some(&serde_json::json!("Slug"))
    );
    assert!(input.fields.contains_key("format") && !input.fields.contains_key(synthesized));
    assert!(!info.raw.contains("$format:"), "{}", info.raw);
    assert_eq!(info.strip_variables, vec!["format".to_string()]);
}

#[test]
fn an_unbound_forwarded_variable_gives_way_to_the_inner_default() {
    let (artifacts, diagnostics, _) = compile(vec![
        fragment(
            "Inner",
            "fragment Inner($locale: String = \"en\") on Species { name(locale: $locale) }",
        ),
        fragment(
            "Outer",
            "fragment Outer($lang: String) on Species { id ...Inner(locale: $lang) }",
        ),
        query("Info", "query Info { species(id: 1) { id ...Outer } }"),
    ]);
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert!(info.raw.contains("name(locale: \"en\")"), "{}", info.raw);
    assert_eq!(
        species(info).fields.get("name").expect("name").key_raw,
        "name(locale: \"en\")"
    );
    let outer = artifact(&artifacts, "Outer");
    let inner = outer
        .selection
        .fragments
        .get("Inner")
        .expect("the inner reference");
    assert_eq!(
        inner.arguments.get("locale"),
        Some(&GraphQLValue::Variable {
            name: "lang".into()
        })
    );
    assert_eq!(
        inner.defaults.get("locale"),
        Some(&GraphQLValue::StringValue { value: "en".into() })
    );
}

#[test]
fn a_nullable_variable_does_not_fit_a_non_null_argument_with_a_default() {
    let (_, diagnostics, _) = compile(vec![
        fragment("LocalizedName", LOCALIZED_NAME),
        query(
            "Info",
            "query Info($lang: String) { species(id: 1) { id ...LocalizedName(locale: $lang) } }",
        ),
    ]);
    assert!(
        messages(&diagnostics)
            .iter()
            .any(|line| line.starts_with("FLM1054:")
                && line.contains("\"$lang\" is declared as \"String\"")),
        "{:?}",
        messages(&diagnostics)
    );
}

#[test]
fn an_unbound_variable_inside_an_input_object_leaves_its_field_out() {
    let sdl = SCHEMA
        .replace(
            "hp: Int! }",
            "hp: Int! }\ninput Filter { lang: String = \"en\" depth: Int }",
        )
        .replace(
            "evolvesFrom(depth: Int)",
            "evolvesFrom(depth: Int, filter: Filter)",
        );
    let (artifacts, diagnostics, _) = compile_against(
        &sdl,
        vec![
            fragment(
                "Parent",
                "fragment Parent($lang: String) on Species { evolvesFrom(filter: { lang: $lang, depth: 1 }) { id } }",
            ),
            query("Info", "query Info { species(id: 1) { id ...Parent } }"),
        ],
    );
    assert!(diagnostics.is_empty(), "{:?}", messages(&diagnostics));
    let info = artifact(&artifacts, "Info");
    assert!(
        info.raw.contains("evolvesFrom(filter: {depth: 1})"),
        "{}",
        info.raw
    );
    let operation_key = species(info)
        .fields
        .get("evolvesFrom")
        .expect("evolvesFrom")
        .key_raw
        .clone();
    let fragment_key = artifact(&artifacts, "Parent")
        .selection
        .fields
        .get("evolvesFrom")
        .expect("evolvesFrom")
        .key_raw
        .clone();
    assert_eq!(
        operation_key,
        fragment_key.replace("$lang", "null"),
        "{operation_key} / {fragment_key}"
    );
}

#[test]
fn an_error_inside_a_clone_points_into_the_fragment_file() {
    let mapped = |mut document: RawDocument| {
        document.source_offsets = (0..=document.raw.len() as Offset).collect();
        document
    };
    let (_, diagnostics, _) = compile(vec![
        mapped(fragment(
            "Required",
            "fragment Required($n: Int = 1) on Species {\n  evolvesFrom(depth: $n) { id }\n  stats(scale: $u) { hp }\n}",
        )),
        mapped(query(
            "Info",
            "query Info { species(id: 1) { id ...Required(n: 2) } }",
        )),
    ]);
    let undefined = diagnostics
        .iter()
        .find(|entry| entry.code == "FLM1007" && entry.message.contains("\"$u\""))
        .unwrap_or_else(|| panic!("{:?}", messages(&diagnostics)));
    assert_eq!(undefined.location.file, "src/Required.gql");
    assert_eq!(
        (undefined.location.line, undefined.location.column),
        (3, 16)
    );
    assert!(
        undefined.message.starts_with("src/Required.gql:3:16 "),
        "{}",
        undefined.message
    );
}
