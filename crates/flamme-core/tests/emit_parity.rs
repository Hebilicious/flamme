//! The emitter's tests, beyond the PoC acceptance run: enum unions, input
//! interfaces and scalar modules (`graphql/enums.ts`, `graphql/inputs.ts`),
//! `props.ts` across root types, `ambient.d.ts`, `manifest.json` with lists,
//! pagination and persisted ids, `persisted.json` and the `FLM1025` drift check.
//!
//! Every comparison is byte-exact against a frozen snapshot of the TypeScript
//! compiler's output (`tests/fixtures/frozen/emit_parity.json`, one verbatim run per
//! fixture); the compiler under test is the Rust port. Whenever two texts differ the
//! assertion prints the first differing line and both variants.

mod support;

use flamme_core::config::{RustConfig, ScalarConfig};
use flamme_core::contract::{ArtifactKind, IrDocument, SubscriptionSelection};
use flamme_core::diagnostics::Diagnostic;
use flamme_core::emit;
use flamme_core::extract::{DocumentSurface, RawDocument};
use flamme_core::graphql::ast::Document;
use flamme_core::js::JsObject;
use flamme_core::offsets::SourceText;
use flamme_core::persisted::persisted_manifest_diagnostic;
use flamme_core::request::CompileOptions;
use flamme_core::schema::{SchemaIndex, SchemaIndexOptions, build_schema_index};
use serde::Deserialize;
use support::{Frozen, assert_frozen, compile_frozen, fixture, frozen};

/// Asserts two texts are byte-identical, reporting the first differing line.
fn assert_same_text(what: &str, expected: &str, actual: &str) {
    if expected == actual {
        return;
    }
    let expected_lines: Vec<&str> = expected.lines().collect();
    let actual_lines: Vec<&str> = actual.lines().collect();
    let position = expected_lines
        .iter()
        .zip(actual_lines.iter())
        .position(|(left, right)| left != right)
        .unwrap_or_else(|| expected_lines.len().min(actual_lines.len()));
    let expected_len = expected.lines().count();
    let actual_len = actual.lines().count();
    panic!(
        "{what} differs\n  first difference at line {} (frozen {expected_len} lines, rust {actual_len} lines)\n  frozen: {:?}\n  rust:   {:?}",
        position + 1,
        expected_lines.get(position).copied().unwrap_or("<missing>"),
        actual_lines.get(position).copied().unwrap_or("<missing>"),
    );
}

/// A document with only the fields one emitter reads, for the direct comparisons.
fn stub_document(name: &str, kind: ArtifactKind, hash: &str, raw: &str) -> IrDocument {
    let file = format!("src/{name}.gql");
    IrDocument {
        name: name.to_string(),
        kind,
        raw: raw.to_string(),
        hash: hash.to_string(),
        file: file.clone(),
        source: file.clone(),
        root_type: "Query".to_string(),
        selection: SubscriptionSelection::default(),
        input: Default::default(),
        refetch: None,
        plugin_data: JsObject::new(),
        enable_loading_state: None,
        policy: None,
        partial: None,
        paginated: Vec::new(),
        lists: Vec::new(),
        deferred: None,
        pagination_companion: None,
        client_deferred_companions: Vec::new(),
        refetch_companion: None,
        refetch_target: None,
        optimistic_keys: None,
        injected_keys: Vec::new(),
        fragment_types: Vec::new(),
        fragment_selections: Vec::new(),
        document: RawDocument {
            name: name.to_string(),
            kind,
            raw: raw.to_string(),
            file: file.clone(),
            relative_path: file,
            surface: DocumentSurface::File,
            offset: 0,
            start: 0,
            end: 0,
            source_offsets: Vec::new(),
            ast: Document {
                definitions: Vec::new(),
            },
            source: SourceText::new(""),
        },
        strip_variables: Vec::new(),
    }
}

/// The suite's frozen snapshots, read once per test binary.
fn snapshots() -> &'static serde_json::Value {
    static SNAPSHOTS: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
    SNAPSHOTS.get_or_init(|| frozen("emit_parity"))
}

#[test]
fn enums_inputs_and_scalar_modules_match_the_frozen_expectation() {
    let (tree, diagnostics) =
        assert_frozen(&fixture("emit_enums"), &[], &snapshots()["emit_enums"]);
    assert_eq!(diagnostics.len(), 0);
    let enums = &tree["graphql/enums.ts"];
    assert!(
        enums.contains("export type Rarity$options ="),
        "the enum union is emitted"
    );
    assert!(
        enums.contains("  | \"Legendary\""),
        "every enum value is a union member"
    );
    let inputs = &tree["graphql/inputs.ts"];
    assert!(inputs.contains("export interface SpeciesFilter {"));
    assert!(
        inputs.contains("readonly nested?: SpeciesFilter | null;"),
        "a nested input object types as itself"
    );
    assert!(
        inputs.contains("readonly rarities?: ReadonlyArray<Rarity$options> | null;"),
        "an input field types as the generated enum union"
    );
    let artifact = &tree["artifacts/Enums.ts"];
    assert!(artifact.contains("import type { Rarity$options } from '../graphql/enums'"));
    assert!(artifact.contains("import type { Date } from './scalars'"));
    assert!(artifact.contains("import type JsonValue from './scalars'"));
    assert!(artifact.contains("import type { SpeciesFilter } from '../graphql/inputs'"));
    assert!(
        artifact.contains("\"huge\": 1e+21,") && artifact.contains("\"small\": 1e-7,"),
        "a float default renders the way JavaScript's String(number) renders it"
    );
    assert!(
        artifact.contains("\"ratio\": 1.5,"),
        "a plain float default keeps its digits"
    );
    assert!(
        artifact
            .find("\"name\": \"bulbasaur\"")
            .expect("the object default")
            < artifact
                .find("\"limit\": 3")
                .expect("the object default's second key"),
        "an object default keeps the source key order, not a sorted one"
    );
}

#[test]
fn props_across_root_types_match_the_frozen_expectation() {
    let (tree, _diagnostics) =
        assert_frozen(&fixture("props_multi"), &[], &snapshots()["props_multi"]);
    let props = &tree["props.ts"];
    for name in ["MoveA", "QueryFrag", "SpeciesA", "SpeciesB"] {
        assert!(
            props.contains(&format!("export const {name}Prop = {{")),
            "{name} descriptor"
        );
        assert!(
            props.contains(&format!("export function is{name}Key")),
            "{name} validator"
        );
    }
    assert!(
        props.contains("  speciesMove: {"),
        "SpeciesMove lowers to speciesMove"
    );
    assert!(props.contains("  query: {"), "Query lowers to query");
    assert!(props.contains("import type { SpeciesA$key } from './artifacts/SpeciesA'"));
}

#[test]
fn a_name_collision_between_an_operation_and_a_fragment_matches_the_frozen_expectation() {
    let (tree, diagnostics) = assert_frozen(
        &fixture("name_collision"),
        &[],
        &snapshots()["name_collision"],
    );
    assert!(tree.is_empty(), "an error diagnostic emits no tree");
    assert_eq!(diagnostics.len(), 1);
    assert_eq!(diagnostics[0].code, "FLM1020");
    assert!(
        diagnostics[0]
            .message
            .contains("collide onto one artifact name")
    );
    assert!(
        diagnostics[0].related.is_some(),
        "the fragment's location is related"
    );
}

#[test]
fn an_unusable_document_name_matches_the_frozen_expectation() {
    let (tree, diagnostics) = assert_frozen(
        &fixture("unusable_name"),
        &[],
        &snapshots()["unusable_name"],
    );
    assert!(tree.is_empty(), "a rejected name emits no tree");
    assert_eq!(diagnostics.len(), 1);
    assert_eq!(diagnostics[0].code, "FLM1019");
    assert!(
        diagnostics[0]
            .message
            .contains("cannot be used as a TypeScript identifier")
    );
}

#[test]
fn lists_pagination_and_persisted_queries_match_the_frozen_expectation() {
    let (tree, diagnostics) = assert_frozen(
        &fixture("persisted_lists"),
        &["--persisted"],
        &snapshots()["persisted_lists_persisted"],
    );
    assert_eq!(diagnostics.len(), 0);
    let manifest = &tree["manifest.json"];
    assert!(
        manifest.contains("\"lists\": {"),
        "the @list registration is in the manifest"
    );
    assert!(
        manifest.contains("\"Found\": {"),
        "the list is keyed by its name"
    );
    assert!(
        manifest.contains("\"fragments\": {}"),
        "a project without fragments"
    );
    assert!(
        manifest.contains("\"paginated\": {"),
        "the paginated document is recorded"
    );
    assert!(
        manifest.contains("\"persisted\": {"),
        "--persisted registers the id map"
    );
    let persisted = &tree["persisted.json"];
    assert!(persisted.starts_with("{\n  \"format\": \"flamme-persisted-query-manifest\","));
    assert!(persisted.contains("\"idRule\": \"sha256(raw)\""));
    assert!(persisted.contains("\"type\": \"mutation\""));
    let favorites = &tree["artifacts/Favorites.ts"];
    assert!(
        favorites.contains("\"list\": {"),
        "the artifact carries the list metadata"
    );
    let add_favorite = &tree["artifacts/AddFavorite.ts"];
    assert!(
        add_favorite.contains("\"operations\": ["),
        "the payload carries list operations"
    );
    assert!(add_favorite.contains("\"action\": \"toggle\""));
}

#[test]
fn deferred_branches_and_optimistic_keys_match_the_frozen_expectation() {
    let (tree, diagnostics) = assert_frozen(
        &fixture("emit_branches"),
        &[],
        &snapshots()["emit_branches"],
    );
    assert_eq!(diagnostics.len(), 1, "@required on a non-null field warns");
    let deferred = &tree["artifacts/Deferred.ts"];
    assert!(
        deferred.contains("export function isPreviewReady(result: QueryResult<Deferred$result>)")
    );
    assert!(
        deferred.contains("export function hasPreview("),
        "the stream/defer key predicate"
    );
    assert!(deferred.contains("value: Incremental<NonNullable<Deferred$unmasked[\"species\"]>>"));
    assert!(deferred.contains("value[\"flavorText\"] !== undefined;"));
    assert!(
        deferred.contains("export function isPreview2Ready("),
        "two labels that pascal-case alike get numbered helpers"
    );
    assert!(
        deferred.contains(
            "NonNullable<Extract<NonNullable<NonNullable<Deferred$unmasked[\"species\"]>[\"creature\"]>, { readonly flavorText?: unknown }>[\"flavorText\"]>"
        ),
        "a defer target inside a union renders through Extract"
    );
    assert!(
        deferred.contains("\"flavorText\" in value && value[\"flavorText\"] !== undefined;"),
        "and its key test needs the `in` guard"
    );
    assert!(
        deferred.contains("readonly __typename: \"%other\";"),
        "the union fallback branch"
    );
    assert!(deferred.contains("\"policy\": \"NetworkOnly\""));
    assert!(deferred.contains("\"partial\": true"));
    assert!(
        deferred.contains("\"deferred\": ["),
        "the recorded defer/stream targets"
    );
    let rename = &tree["artifacts/Rename.ts"];
    assert!(rename.contains("export type Rename$optimistic = {"));
    assert!(rename.contains("\"optimisticKeys\": true"));
    let watch = &tree["artifacts/Watch.ts"];
    assert!(watch.contains(
        "export type Watch = Artifact<'subscription', Watch$result, Watch$input, never>"
    ));
}

#[test]
fn emit_tree_contributes_files_in_plugin_order() {
    let project = fixture("poc");
    let (frozen_run, response) =
        compile_frozen(&project, &["--persisted"], &snapshots()["poc_persisted"]);
    support::assert_matches(&project, &frozen_run, &response);
    let paths: Vec<String> = response
        .files
        .iter()
        .map(|file| file.path.clone())
        .collect();
    let first_aggregate = paths
        .iter()
        .position(|path| !path.starts_with("artifacts/"))
        .expect("the tree has aggregate members");
    assert!(
        paths[..first_aggregate]
            .iter()
            .all(|path| path.ends_with(".ts")),
        "the artifacts come first"
    );
    assert_eq!(
        &paths[first_aggregate..],
        [
            "index.ts",
            "ambient.d.ts",
            "props.ts",
            "schema.graphql",
            "graphql/enums.ts",
            "graphql/inputs.ts",
            "tsconfig.json",
            "runtime/index.ts",
            "runtime/selection.ts",
            "manifest.json",
            "persisted.json",
        ]
    );
}

#[test]
fn persisted_check_mode_reports_a_missing_manifest() {
    let project = fixture("persisted_lists");
    let snapshot = &snapshots()["persisted_lists_check_persisted"];
    let frozen_run = Frozen::from_json(&project, snapshot);
    assert!(frozen_run.files.is_empty(), "check mode writes no tree");
    assert_eq!(
        frozen_run.diagnostics.len(),
        1,
        "the committed manifest is missing"
    );
    let path = frozen_run.diagnostics[0].location.file.clone();
    let response = flamme_core::compile(&flamme_core::request::CompileRequest {
        route_documents: None,
        config: frozen_run.config.clone(),
        schema: frozen_run.schema.clone(),
        files: Some(frozen_run.inputs.clone()),
        options: CompileOptions {
            check: true,
            persisted: true,
            files: None,
            include_ir: false,
            save_cache: false,
        },
        persisted_committed: None,
        persisted_path: Some(path.clone()),
        cache: None,
        sources: None,
    });
    assert_eq!(response.diagnostics.len(), 1);
    assert!(
        response.files.is_empty(),
        "check mode skips emitting the output tree"
    );
    let diagnostic = &response.diagnostics[0];
    assert_eq!(diagnostic.code, "FLM1025");
    assert_eq!(diagnostic.message, frozen_run.diagnostics[0].message);
    assert_eq!(diagnostic.hint, frozen_run.diagnostics[0].hint);
    assert_eq!(diagnostic.location, frozen_run.diagnostics[0].location);
    assert!(
        diagnostic.message.contains(&path),
        "the message names the manifest"
    );
}

#[derive(Deserialize)]
struct PersistedCase {
    name: String,
    path: String,
    committed: Option<String>,
    diagnostic: Option<Diagnostic>,
}

#[derive(Deserialize)]
struct CaseDocument {
    name: String,
    kind: ArtifactKind,
    hash: String,
    raw: String,
}

#[derive(Deserialize)]
struct PersistedDump {
    cases: Vec<PersistedCase>,
    documents: Vec<CaseDocument>,
}

/// The persisted-manifest drift cases (`missing`, `current`, `stale-id`,
/// `extra-id`, `dropped-id` and `unreadable`) and the PoC documents they run
/// against, frozen from the TypeScript implementation at a fixed path.
#[test]
fn persisted_id_drift_matches_the_frozen_implementation() {
    let dump: PersistedDump = serde_json::from_value(snapshots()["persisted_cases"].clone())
        .expect("the frozen persisted cases deserialize");
    let documents: Vec<IrDocument> = dump
        .documents
        .into_iter()
        .map(|document| stub_document(&document.name, document.kind, &document.hash, &document.raw))
        .collect();
    assert!(documents.len() >= 3, "the PoC has three operations");
    assert_eq!(dump.cases.len(), 6);
    for case in &dump.cases {
        let actual =
            persisted_manifest_diagnostic(&documents, &case.path, case.committed.as_deref());
        assert_eq!(
            actual.as_ref(),
            case.diagnostic.as_ref(),
            "the FLM1025 diagnostic for the {} manifest differs",
            case.name
        );
    }
    let by_name = |name: &str| {
        dump.cases
            .iter()
            .find(|case| case.name == name)
            .expect("case")
    };
    assert!(
        by_name("current").diagnostic.is_none(),
        "a current manifest reports nothing"
    );
    for name in [
        "missing",
        "stale-id",
        "extra-id",
        "dropped-id",
        "unreadable",
    ] {
        assert!(
            by_name(name).diagnostic.is_some(),
            "{name} reports a diagnostic"
        );
    }
    assert!(
        by_name("stale-id")
            .diagnostic
            .as_ref()
            .expect("stale")
            .message
            .contains("is stale")
    );
}

/// `withGeneratedBanner` on every shape it accepts, against the frozen output of the
/// TypeScript implementation for the same ten inputs.
#[test]
fn with_generated_banner_matches_the_frozen_implementation() {
    let expected: Vec<String> = serde_json::from_value(snapshots()["banner"].clone())
        .expect("the frozen banner cases deserialize");
    let banner = emit::GENERATED_BANNER;
    let inputs = [
        format!("{banner}\nexport const a = 1\n"),
        "// GENERATED by something, do not edit.\nexport const a = 1\n".to_string(),
        "// GENERATED by something, do not edit.\n//\nexport const a = 1\n".to_string(),
        "// GENERATED by something, do not edit.\n// a note\nexport const a = 1\n".to_string(),
        "// GENERATED by something else.\nexport const a = 1\n".to_string(),
        "export const a = 1\n".to_string(),
        String::new(),
        "// GENERATED by something, do not edit.".to_string(),
        "// GENERATED by something, do not edit.\r\nexport const a = 1\r\n".to_string(),
        banner.to_string(),
    ];
    assert_eq!(expected.len(), inputs.len());
    for (index, input) in inputs.iter().enumerate() {
        assert_same_text(
            &format!("withGeneratedBanner({index})"),
            &expected[index],
            &emit::with_generated_banner(input),
        );
    }
    assert!(
        expected[1].starts_with(banner),
        "a generation header is rewritten"
    );
    assert!(
        expected[2].starts_with(&format!("{banner}\nexport const")),
        "the bare `//` goes too"
    );
    assert_eq!(
        expected[9], banner,
        "an already-bannered module is returned unchanged"
    );
}

/// A [`SchemaIndex`] built from `sdl` with `has_key_directive` overridden for `emit_schema_file` cases.
fn schema_with_sdl(sdl: &str, has_key_directive: bool) -> SchemaIndex {
    let mut index = build_schema_index(sdl, &SchemaIndexOptions::default(), "schema.graphql")
        .expect("schema parses");
    index.has_key_directive = has_key_directive;
    index
}

/// `emitSchemaFile` on schemas that declare some, none or all of the compiler's
/// directives, including one written across two lines and one only mentioned in a
/// comment, against the frozen output of the TypeScript implementation.
#[test]
fn schema_file_directive_merging_matches_the_frozen_implementation() {
    let expected: Vec<String> = serde_json::from_value(snapshots()["schema_file"].clone())
        .expect("the frozen schema cases deserialize");
    let plain = "type Query {\n  id: ID!\n}";
    let cases: [(String, bool); 8] = [
        (plain.to_string(), false),
        (
            "directive @key(fields: [String!]!) on OBJECT | INTERFACE\n\ntype Query {\n  id: ID!\n}\n"
                .to_string(),
            true,
        ),
        (
            "enum PaginateMode {\n  SinglePage\n  Infinite\n}\n\ntype Query {\n  id: ID!\n}\n"
                .to_string(),
            false,
        ),
        (
            "directive   @key(fields: [String!]!) on OBJECT | INTERFACE\n\ntype Query {\n  id: ID!\n}\n"
                .to_string(),
            false,
        ),
        (
            "type Query {\n  id: ID!\n}\n\ndirective\n  @key(fields: [String!]!) on OBJECT | INTERFACE\n"
                .to_string(),
            false,
        ),
        (
            "# directive @key(fields: [String!]!) on OBJECT | INTERFACE\ntype Query {\n  id: ID!\n}\n"
                .to_string(),
            false,
        ),
        (
            "directive @keyrings(x: Int) on OBJECT\n\ntype Query {\n  id: ID!\n}\n".to_string(),
            false,
        ),
        ("type Query { id: ID! }".to_string(), false),
    ];
    assert_eq!(expected.len(), cases.len());
    for (index, (sdl, has_key_directive)) in cases.iter().enumerate() {
        assert_same_text(
            &format!("emitSchemaFile({index})"),
            &expected[index],
            &emit::emit_schema_file(&schema_with_sdl(sdl, *has_key_directive)),
        );
    }
    assert!(
        expected[0].contains("enum DedupeMatchMode { variables all }"),
        "the missing definitions are appended in the compiler's own order"
    );
    assert!(
        expected[0].contains("directive @mask_disable on FRAGMENT_SPREAD"),
        "including the later directive definitions"
    );
    assert_eq!(
        expected[1],
        "directive @key(fields: [String!]!) on OBJECT | INTERFACE\n\ntype Query {\n  id: ID!\n}\n",
        "a schema that already declares @key is passed through verbatim"
    );
    assert!(
        !expected[2].contains("enum PaginateMode { SinglePage Infinite }"),
        "a declared enum is not added twice"
    );
    assert!(
        expected[2].contains("directive @key(fields: [String!]!)"),
        "the definitions it does not declare are still added"
    );
    assert!(
        expected[3].contains("directive   @key("),
        "the schema's own spelling survives"
    );
    assert!(
        !expected[3].contains("\ndirective @key(fields: [String!]!) on OBJECT | INTERFACE\n"),
        "extra whitespace still counts as a declaration"
    );
    assert!(
        !expected[4].contains("\ndirective @key(fields: [String!]!) on OBJECT | INTERFACE\n"),
        "so does one written across a line break"
    );
    assert!(
        expected[5].contains("\ndirective @key(fields: [String!]!) on OBJECT | INTERFACE\n"),
        "a mention in a comment is not a declaration"
    );
    assert!(
        expected[6].contains("\ndirective @key(fields: [String!]!) on OBJECT | INTERFACE\n"),
        "a differently named directive is not @key"
    );
    assert!(
        expected[7].ends_with("}\n"),
        "a schema without a trailing newline gains one"
    );
}

#[derive(Deserialize)]
struct EmitterDump {
    index: String,
}

/// `emitAmbient` and `emitIndex` on documents that share a name, which no project
/// can compile: the barrel keys its map by the raw text and dedupes it.
#[test]
fn ambient_and_index_match_the_frozen_expectation_for_same_named_documents() {
    let dump: EmitterDump = serde_json::from_value(snapshots()["ambient"].clone())
        .expect("the frozen ambient dump deserializes");
    let documents = vec![
        stub_document(
            "Info",
            ArtifactKind::Query,
            "",
            "query Info {\n    __typename\n}\n",
        ),
        stub_document(
            "Info",
            ArtifactKind::Fragment,
            "",
            "fragment Info on Species {\n    id\n}\n",
        ),
        stub_document(
            "Info",
            ArtifactKind::Query,
            "",
            "query Info {\n    __typename\n}\n",
        ),
        stub_document(
            "Alpha",
            ArtifactKind::Fragment,
            "",
            "fragment Alpha on Species {\n    id\n}\n",
        ),
        stub_document(
            "Beta",
            ArtifactKind::Query,
            "",
            "query Beta {\n    __typename\n}\n",
        ),
        stub_document(
            "info",
            ArtifactKind::Query,
            "",
            "query info {\n    __typename\n}\n",
        ),
    ];
    assert_same_text("emitIndex", &dump.index, &emit::emit_index(&documents));
    assert_eq!(dump.index.matches("DocumentMap {").count(), 1);
}

#[test]
fn emit_inputs_imports_used_enums_and_resolves_configured_scalars() {
    let sdl = r#"
        scalar DateTime
        scalar ISO8601DateTime
        scalar Decimal
        scalar JsonMap
        scalar Cursor
        scalar UnusedScalar
        scalar UnconfiguredScalar
        enum Role { Admin Member }
        enum Status { Active Archived }
        enum UnusedEnum { Hidden }
        input FilterInput {
            roles: [Role!]!
            status: Status
            backupStatus: Status
            createdAt: DateTime!
            updatedAt: ISO8601DateTime
            amount: Decimal!
            meta: JsonMap
            after: Cursor
            raw: UnconfiguredScalar
        }
        type Query { ping(filter: FilterInput): Boolean }
    "#;
    let mut config = RustConfig::default();
    config.scalars.insert(
        "DateTime",
        ScalarConfig {
            type_name: Some("Date".into()),
            module: Some("./scalars".into()),
            ..Default::default()
        },
    );
    config.scalars.insert(
        "ISO8601DateTime",
        ScalarConfig {
            type_name: Some("Date".into()),
            module: Some("./scalars".into()),
            ..Default::default()
        },
    );
    config.scalars.insert(
        "Decimal",
        ScalarConfig {
            type_name: Some("Decimal".into()),
            module: Some("decimal.js".into()),
            default: Some(true),
            ..Default::default()
        },
    );
    config.scalars.insert(
        "JsonMap",
        ScalarConfig {
            type_name: Some("ReadonlyMap<string, unknown>".into()),
            module: Some("immutable".into()),
            ..Default::default()
        },
    );
    config.scalars.insert(
        "Cursor",
        ScalarConfig {
            type_name: Some("string".into()),
            ..Default::default()
        },
    );
    config.scalars.insert(
        "UnusedScalar",
        ScalarConfig {
            type_name: Some("UnusedType".into()),
            module: Some("./unused".into()),
            ..Default::default()
        },
    );

    let index = build_schema_index(
        sdl,
        &SchemaIndexOptions::from_config(&config),
        "schema.graphql",
    )
    .expect("schema builds");
    assert!(index.diagnostics.is_empty(), "{:?}", index.diagnostics);

    let output = emit::emit_inputs(&index, &config);
    let expected = [
        "/** This file is automatically generated by Flamme. Do not edit. */",
        "",
        "import type { Role$options, Status$options } from './enums'",
        "import type { Date } from './scalars'",
        "import type Decimal from 'decimal.js'",
        "",
        "export interface FilterInput {",
        "  readonly after?: string | null;",
        "  readonly amount: Decimal;",
        "  readonly backupStatus?: Status$options | null;",
        "  readonly createdAt: Date;",
        "  readonly meta?: ReadonlyMap<string, unknown> | null;",
        "  readonly raw?: unknown | null;",
        "  readonly roles: ReadonlyArray<Role$options>;",
        "  readonly status?: Status$options | null;",
        "  readonly updatedAt?: Date | null;",
        "}",
        "",
    ]
    .join("\n");
    assert_same_text("emit_inputs", &expected, &output);
}

/// `options.check` skips `emit_tree_with_types` while still returning compiled artifacts.
#[test]
fn check_mode_skips_emit_tree_while_returning_artifacts() {
    let project = fixture("persisted_lists");
    let frozen_run = Frozen::from_json(&project, &snapshots()["persisted_lists_check_persisted"]);
    let base_request = |check| flamme_core::request::CompileRequest {
        route_documents: None,
        config: frozen_run.config.clone(),
        schema: frozen_run.schema.clone(),
        files: Some(frozen_run.inputs.clone()),
        options: CompileOptions {
            check,
            persisted: false,
            files: None,
            include_ir: false,
            save_cache: false,
        },
        persisted_committed: None,
        persisted_path: None,
        cache: None,
        sources: None,
    };
    let checked = flamme_core::compile(&base_request(true));
    assert!(
        checked
            .diagnostics
            .iter()
            .all(|d| d.severity != flamme_core::diagnostics::Severity::Error)
    );
    assert!(
        checked.files.is_empty(),
        "check mode skips emitting the output tree"
    );
    assert!(
        !checked.artifacts.is_empty(),
        "check mode still produces compiled artifacts"
    );
    let emitted_run = flamme_core::compile(&base_request(false));
    assert!(
        !emitted_run.files.is_empty(),
        "non-check mode emits the output tree"
    );
}

#[test]
fn overlapping_conditional_and_unconditional_inline_branches_stay_order_independent() {
    let sdl = r#"
        interface Node { id: ID! }
        type Species implements Node { id: ID! region: String! }
        type Trainer implements Node { id: ID! badgeCount: Int! }
        union SearchResult = Species | Trainer
        type Query { search: [SearchResult!]! }
    "#;
    let first_order = r#"
        query Q($show: Boolean!) {
            search {
                ... on Node @include(if: $show) { identifier: id }
                ... on Species { identifier: id }
            }
        }
    "#;
    let second_order = r#"
        query Q($show: Boolean!) {
            search {
                ... on Species { identifier: id }
                ... on Node @include(if: $show) { identifier: id }
            }
        }
    "#;
    let compile_one = |doc: &str| {
        let mut config = RustConfig::default();
        config.project_dir = "/project".into();
        let files = vec![flamme_core::extract::SourceFile {
            relative: "src/Q.gql".into(),
            absolute: "/project/src/Q.gql".into(),
            text: doc.into(),
            size: doc.len() as u64,
            mtime_ms: 0.0,
        }];
        let schema = flamme_core::request::SchemaInput {
            sdl: sdl.into(),
            file: "schema.graphql".into(),
        };
        let response = support::compile_with(
            &files,
            &config,
            &schema,
            CompileOptions {
                include_ir: true,
                ..Default::default()
            },
        );
        assert!(
            response.diagnostics.is_empty(),
            "{:?}",
            response.diagnostics
        );
        response
            .ir_documents
            .expect("ir")
            .into_iter()
            .next()
            .expect("Q")
    };
    let a = compile_one(first_order);
    let b = compile_one(second_order);
    for doc in [&a, &b] {
        let branches = doc
            .selection
            .fields
            .get("search")
            .and_then(|field| field.abstract_fields.as_ref())
            .expect("abstract fields");
        assert!(
            branches
                .get("Species")
                .and_then(|branch| branch.fields.get("identifier"))
                .and_then(|field| field.directives.as_ref())
                .is_none(),
            "unconditional concrete branch must win over conditional interface branch"
        );
        assert!(
            branches
                .get("Trainer")
                .and_then(|branch| branch.fields.get("identifier"))
                .and_then(|field| field.directives.as_ref())
                .is_some(),
            "conditional interface branch stays conditional on Trainer"
        );
    }
}

#[test]
fn masked_wrapped_composite_and_list_fields_do_not_leak_into_parent_types() {
    let sdl = r#"
        type Profile { bio: String! }
        type User {
            id: ID!
            name: String!
            profile: Profile
            friends: [User!]!
            mentor: User
        }
        type Query { viewer: User }
    "#;
    let sources = [
        ("src/FriendCard.gql", "fragment FriendCard on User { name }"),
        (
            "src/Child.gql",
            "fragment Child on User { profile { bio } friends { id ...FriendCard } }",
        ),
        (
            "src/VisibleChild.gql",
            "fragment VisibleChild on User { mentor { id } }",
        ),
        (
            "src/ParentFrag.gql",
            "fragment ParentFrag on User { id ...Child ...VisibleChild @mask_disable }",
        ),
        (
            "src/Parent.gql",
            "query Parent { viewer { id ...Child ...VisibleChild @mask_disable ...ParentFrag } }",
        ),
    ];
    let files: Vec<flamme_core::extract::SourceFile> = sources
        .into_iter()
        .map(|(relative, text)| flamme_core::extract::SourceFile {
            relative: relative.into(),
            absolute: format!("/project/{relative}"),
            text: text.into(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        })
        .collect();
    let config = RustConfig {
        project_dir: "/project".into(),
        ..Default::default()
    };
    let schema = flamme_core::request::SchemaInput {
        sdl: sdl.into(),
        file: "schema.graphql".into(),
    };
    let response = support::compile_with(&files, &config, &schema, CompileOptions::default());
    assert!(
        response.diagnostics.is_empty(),
        "{:?}",
        response.diagnostics
    );

    let artifact_text = |name: &str| {
        response
            .files
            .iter()
            .find(|file| file.path == format!("artifacts/{name}.ts"))
            .unwrap_or_else(|| panic!("missing artifact {name}"))
            .contents
            .clone()
    };

    let parent = artifact_text("Parent");
    let parent_result = &parent[parent.find("export type Parent$result").unwrap()
        ..parent.find("export type Parent$input").unwrap()];
    let parent_unmasked = &parent[parent.find("export type Parent$unmasked").unwrap()..];
    for leaked in ["profile", "friends", "Record<string, never>"] {
        assert!(
            !parent_result.contains(leaked),
            "Parent$result leaked `{leaked}`:\n{parent_result}"
        );
    }
    assert!(
        parent_result.contains("readonly mentor:"),
        "unmasked spread preserved:\n{parent_result}"
    );
    for expected in ["readonly profile:", "readonly friends:"] {
        assert!(
            parent_unmasked.contains(expected),
            "Parent$unmasked missing `{expected}`"
        );
    }

    let parent_frag = artifact_text("ParentFrag");
    let frag_data = &parent_frag[parent_frag.find("export type ParentFrag$data").unwrap()
        ..parent_frag.find("export type ParentFrag$unmasked").unwrap()];
    for leaked in ["profile", "friends", "Record<string, never>"] {
        assert!(
            !frag_data.contains(leaked),
            "ParentFrag$data leaked `{leaked}`:\n{frag_data}"
        );
    }
    assert!(
        frag_data.contains("readonly mentor:"),
        "unmasked spread preserved:\n{frag_data}"
    );
}

#[test]
fn emit_ambient_excludes_routing_and_non_file_surfaces_and_escapes_quotes() {
    let sdl = "type User { id: ID! name: String! }\ntype Query { viewer: User }\ntype Mutation { ping: Boolean! }";
    let sources = [
        (
            "src/fragments/user's.gql",
            "fragment UserCard on User { name }",
        ),
        (
            "src/routes/[[id]]/+page.gql",
            "query PageInfo { viewer { id ...UserCard } }",
        ),
        (
            "src/mutations/Inline.ts",
            "import { graphql } from '$flamme'\nexport const doc = graphql`mutation InlineMut { ping }`\n",
        ),
    ];
    let files: Vec<flamme_core::extract::SourceFile> = sources
        .into_iter()
        .map(|(relative, text)| flamme_core::extract::SourceFile {
            relative: relative.into(),
            absolute: format!("/project/{relative}"),
            text: text.into(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        })
        .collect();
    let config = RustConfig {
        project_dir: "/project".into(),
        ..Default::default()
    };
    let schema = flamme_core::request::SchemaInput {
        sdl: sdl.into(),
        file: "schema.graphql".into(),
    };
    let response = support::compile_with(&files, &config, &schema, CompileOptions::default());
    assert!(
        response.diagnostics.is_empty(),
        "{:?}",
        response.diagnostics
    );

    let ambient = &response
        .files
        .iter()
        .find(|file| file.path == "ambient.d.ts")
        .expect("ambient.d.ts")
        .contents;
    let expected = [
        "/** This file is automatically generated by Flamme. Do not edit. */",
        "",
        "declare module '*/user\\'s.gql' {",
        "\tconst document: typeof import('./artifacts/UserCard')['default']",
        "\texport { document as UserCard }",
        "\texport default document",
        "\texport type UserCard$data = import('./artifacts/UserCard').UserCard$data",
        "\texport type UserCard$key = import('./artifacts/UserCard').UserCard$key",
        "}",
        "",
    ]
    .join("\n");
    assert_same_text("ambient.d.ts", &expected, ambient);
}

#[test]
fn concrete_subtype_spread_on_interface_and_union_routes_into_abstract_fields() {
    let sdl = "\
interface ProjectLike {
  name: String!
}
type GlobalProject implements ProjectLike {
  id: ID!
  name: String!
  projectRoot: String!
}
type LocalProject implements ProjectLike {
  id: ID!
  name: String!
  localPath: String!
}
interface KeyedNode {
  id: ID!
}
type Article implements KeyedNode {
  id: ID!
  title: String!
}
type Video implements KeyedNode {
  id: ID!
  duration: Int!
}
union SearchItem = GlobalProject | LocalProject
type Query {
  projects: [ProjectLike!]!
  nodes: [KeyedNode!]!
  search: [SearchItem!]!
}
";
    let sources = [
        (
            "src/GlobalProjectCard.gql",
            "fragment GlobalProjectCard on GlobalProject { id projectRoot }",
        ),
        (
            "src/ArticleCard.gql",
            "fragment ArticleCard on Article { title }",
        ),
        (
            "src/Dashboard.gql",
            "query Dashboard { projects { __typename ...GlobalProjectCard } nodes { __typename ...ArticleCard } search { __typename ...GlobalProjectCard } }",
        ),
    ];
    let files: Vec<flamme_core::extract::SourceFile> = sources
        .into_iter()
        .map(|(relative, text)| flamme_core::extract::SourceFile {
            relative: relative.into(),
            absolute: format!("/project/{relative}"),
            text: text.into(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        })
        .collect();
    let config = RustConfig {
        project_dir: "/project".into(),
        ..Default::default()
    };
    let schema = flamme_core::request::SchemaInput {
        sdl: sdl.into(),
        file: "schema.graphql".into(),
    };
    let response = support::compile_with(
        &files,
        &config,
        &schema,
        CompileOptions {
            include_ir: true,
            ..Default::default()
        },
    );
    assert!(
        response.diagnostics.is_empty(),
        "{:?}",
        response.diagnostics
    );

    let ir = response
        .ir_documents
        .as_ref()
        .and_then(|docs| docs.iter().find(|doc| doc.name == "Dashboard"))
        .expect("Dashboard IR");

    let projects = ir.selection.fields.get("projects").expect("projects field");
    assert_eq!(projects.abstract_, Some(true));
    assert!(
        projects
            .selection
            .as_ref()
            .expect("selection")
            .fragments
            .is_empty(),
        "concrete-subtype spread must not sit on parent ProjectLike selection"
    );
    let proj_branches = projects
        .abstract_fields
        .as_ref()
        .expect("projects abstract_fields");
    assert!(
        proj_branches
            .get("GlobalProject")
            .expect("GlobalProject branch")
            .fragments
            .contains_key("GlobalProjectCard")
    );
    assert!(
        proj_branches
            .get("%other")
            .expect("%other branch")
            .fragments
            .is_empty()
    );

    let nodes = ir.selection.fields.get("nodes").expect("nodes field");
    assert_eq!(nodes.abstract_, Some(true));
    assert!(
        nodes
            .selection
            .as_ref()
            .expect("selection")
            .fragments
            .is_empty()
    );
    let node_branches = nodes
        .abstract_fields
        .as_ref()
        .expect("nodes abstract_fields");
    assert!(
        node_branches
            .get("Article")
            .expect("Article branch")
            .fragments
            .contains_key("ArticleCard")
    );
    assert!(
        node_branches
            .get("%other")
            .expect("%other branch")
            .fragments
            .is_empty()
    );

    let search = ir.selection.fields.get("search").expect("search field");
    assert_eq!(search.abstract_, Some(true));
    let search_branches = search
        .abstract_fields
        .as_ref()
        .expect("search abstract_fields");
    assert!(
        search_branches
            .get("GlobalProject")
            .expect("GlobalProject branch")
            .fragments
            .contains_key("GlobalProjectCard")
    );
    assert!(
        search_branches
            .get("%other")
            .expect("%other branch")
            .fragments
            .is_empty()
    );

    let artifact = &response
        .files
        .iter()
        .find(|file| file.path == "artifacts/Dashboard.ts")
        .expect("Dashboard.ts")
        .contents;
    let result_type = &artifact[artifact.find("export type Dashboard$result").unwrap()
        ..artifact.find("export type Dashboard$input").unwrap()];
    assert!(
        result_type.contains("readonly __typename: \"GlobalProject\";"),
        "{result_type}"
    );
    assert!(
        result_type.contains("GlobalProjectCard: FragmentRef;"),
        "{result_type}"
    );
    assert!(
        result_type.contains("readonly __typename: \"Article\";"),
        "{result_type}"
    );
    assert!(
        result_type.contains("ArticleCard: FragmentRef;"),
        "{result_type}"
    );
    assert_eq!(
        result_type.matches("ArticleCard: FragmentRef;").count(),
        1,
        "ArticleCard must appear only on the Article branch, not %other:\n{result_type}"
    );
    assert_eq!(
        result_type
            .matches("GlobalProjectCard: FragmentRef;")
            .count(),
        2,
        "GlobalProjectCard must appear once on projects GlobalProject and once on search GlobalProject:\n{result_type}"
    );
}

#[test]
fn operation_artifacts_share_fragment_selection_subtrees_and_drop_emitted_size() {
    let sdl = "\
type Avatar { id: ID! url: String! width: Int! height: Int! alt: String }
type User { id: ID! name: String! handle: String! bio: String avatar: Avatar! }
type Project { id: ID! title: String! description: String slug: String! owner: User! }
type Query {
  projectsA: [Project!]!
  projectsB: [Project!]!
  projectsC: [Project!]!
  projectsD: [Project!]!
}
";
    let sources = [
        (
            "src/UserBadge.gql",
            "fragment UserBadge on User { id name handle bio avatar { id url width height alt } }",
        ),
        (
            "src/ProjectCard.gql",
            "fragment ProjectCard on Project { id title description slug owner { ...UserBadge } }",
        ),
        (
            "src/OpA.gql",
            "query OpA { projectsA { id ...ProjectCard } }",
        ),
        (
            "src/OpB.gql",
            "query OpB { projectsB { id ...ProjectCard } }",
        ),
        (
            "src/OpC.gql",
            "query OpC { projectsC { id ...ProjectCard } }",
        ),
        (
            "src/OpD.gql",
            "query OpD { projectsD { id ...ProjectCard @mask_disable } }",
        ),
    ];
    let files: Vec<flamme_core::extract::SourceFile> = sources
        .into_iter()
        .map(|(relative, text)| flamme_core::extract::SourceFile {
            relative: relative.into(),
            absolute: format!("/project/{relative}"),
            text: text.into(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        })
        .collect();
    let config = RustConfig {
        project_dir: "/project".into(),
        ..Default::default()
    };
    let schema = flamme_core::request::SchemaInput {
        sdl: sdl.into(),
        file: "schema.graphql".into(),
    };
    let response = support::compile_with(&files, &config, &schema, CompileOptions::default());
    assert!(
        response.diagnostics.is_empty(),
        "{:?}",
        response.diagnostics
    );

    let file_of = |path: &str| {
        &response
            .files
            .iter()
            .find(|file| file.path == path)
            .unwrap_or_else(|| panic!("missing {path}"))
            .contents
    };
    let user_badge = file_of("artifacts/UserBadge.ts");
    let project_card = file_of("artifacts/ProjectCard.ts");
    let op_a = file_of("artifacts/OpA.ts");
    let op_d = file_of("artifacts/OpD.ts");
    let selection_helpers = file_of("runtime/selection.ts");

    assert!(user_badge.contains("export const _s = "), "{user_badge}");
    assert!(
        user_badge.contains("export const _r = \"fragment UserBadge on User{"),
        "{user_badge}"
    );
    assert!(user_badge.contains("\"raw\": \"\""), "{user_badge}");
    assert!(
        project_card.contains("import { _s as _f0 } from './UserBadge.js'"),
        "{project_card}"
    );
    assert!(project_card.contains("_sf([[_f0, 1]],"), "{project_card}");
    assert!(
        op_a.contains("import { _s as _f0, _r as _r0 } from './ProjectCard.js'"),
        "{op_a}"
    );
    assert!(op_a.contains("_sf([[_f0, 1]],"), "{op_a}");
    assert!(
        !op_a.contains("\"height\":"),
        "OpA must not duplicate UserBadge fields:\n{op_a}"
    );
    assert!(
        op_d.contains("_sf([[_f0, 0]]"),
        "unmasked spread shares unmasked base:\n{op_d}"
    );
    assert!(
        !op_d.contains("\"height\":"),
        "OpD must not duplicate UserBadge fields:\n{op_d}"
    );
    assert!(
        selection_helpers.contains("export function _sel("),
        "{selection_helpers}"
    );
    assert!(
        selection_helpers.contains("export function _sf("),
        "{selection_helpers}"
    );
}

#[test]
fn runtime_cache_keys_omits_redundant_default_keys_and_preserves_overrides() {
    let sdl = "\
type DefaultItem { id: ID! name: String! }
type OptOutItem { id: ID! name: String! }
type SchemaKeyItem @key(fields: [\"code\"]) { id: ID! code: String! name: String! }
type ConfigKeyItem { id: ID! slug: String! name: String! }
type OnlyIdItem { id: ID! name: String! }
type Query {
  defaultItem: DefaultItem
  optOutItem: OptOutItem
  schemaKeyItem: SchemaKeyItem
  configKeyItem: ConfigKeyItem
  onlyIdItem: OnlyIdItem
}
";
    let files = vec![flamme_core::extract::SourceFile {
        relative: "src/Items.gql".into(),
        absolute: "/project/src/Items.gql".into(),
        text: "query Items { defaultItem { name } optOutItem { id name } schemaKeyItem { code name } configKeyItem { slug name } onlyIdItem { id name } }".into(),
        size: 138,
        mtime_ms: 0.0,
    }];
    let mut types = flamme_core::js::JsObject::new();
    types.insert(
        "OptOutItem",
        flamme_core::config::TypeConfig {
            keys: Some(Vec::new()),
            ..Default::default()
        },
    );
    types.insert(
        "ConfigKeyItem",
        flamme_core::config::TypeConfig {
            keys: Some(vec!["slug".into()]),
            ..Default::default()
        },
    );
    let config = RustConfig {
        project_dir: "/project".into(),
        types,
        ..Default::default()
    };
    let schema = flamme_core::request::SchemaInput {
        sdl: sdl.into(),
        file: "schema.graphql".into(),
    };
    let response = support::compile_with(&files, &config, &schema, CompileOptions::default());
    assert!(
        response.diagnostics.is_empty(),
        "{:?}",
        response.diagnostics
    );

    let runtime_index = &response
        .files
        .iter()
        .find(|file| file.path == "runtime/index.ts")
        .expect("runtime/index.ts")
        .contents;
    assert!(
        !runtime_index.contains("\"DefaultItem\""),
        "default-keyed type should be omitted from cacheKeys:\n{runtime_index}"
    );
    assert!(
        !runtime_index.contains("\"OnlyIdItem\""),
        "default-keyed type should be omitted from cacheKeys:\n{runtime_index}"
    );
    assert!(
        runtime_index.contains("\"OptOutItem\": [],"),
        "explicit keys: [] opt-out must be emitted:\n{runtime_index}"
    );
    assert!(
        runtime_index.contains("\"SchemaKeyItem\": [\"code\"],"),
        "@key override must be emitted:\n{runtime_index}"
    );
    assert!(
        runtime_index.contains("\"ConfigKeyItem\": [\"slug\"],"),
        "types.<Type>.keys override must be emitted:\n{runtime_index}"
    );

    let composite_config = RustConfig {
        project_dir: "/project".into(),
        default_keys: vec!["id".into(), "tenantId".into()],
        ..Default::default()
    };
    let composite_response = support::compile_with(
        &files,
        &composite_config,
        &schema,
        CompileOptions::default(),
    );
    assert!(
        composite_response.diagnostics.is_empty(),
        "{:?}",
        composite_response.diagnostics
    );
    let composite_runtime = &composite_response
        .files
        .iter()
        .find(|file| file.path == "runtime/index.ts")
        .expect("runtime/index.ts")
        .contents;
    assert!(
        composite_runtime.contains("\"OnlyIdItem\": [\"id\"],"),
        "partial match against composite defaultKeys must be emitted:\n{composite_runtime}"
    );
}

#[test]
fn standalone_emit_artifact_and_emit_selection_helpers_share_sel_contract() {
    let config = RustConfig::default();
    let schema = build_schema_index(
        "type Query { ping: String }",
        &SchemaIndexOptions::default(),
        "schema.graphql",
    )
    .expect("schema builds");
    let helpers = emit::emit_selection_helpers(true, false);
    assert!(
        helpers.contains("export function _sel("),
        "standalone emit_selection_helpers must export _sel for standalone emit_artifact:\n{helpers}"
    );
    assert!(
        !helpers.contains("export * from '@flamme-graphql/runtime'"),
        "runtime/selection.ts must have no runtime dependency on @flamme-graphql/runtime:\n{helpers}"
    );
    let doc = stub_document("Ping", ArtifactKind::Query, "abc", "query Ping{ping}");
    let conditional = std::collections::HashSet::new();
    let artifact = emit::emit_artifact(&doc, &schema, &config, &conditional);
    assert!(
        artifact.contains("import { _sel } from '../runtime/selection.js'"),
        "standalone emit_artifact imports _sel from runtime/selection.js:\n{artifact}"
    );
    assert!(
        !artifact.contains("_sf"),
        "standalone emit_artifact disables cross-artifact _sf sharing:\n{artifact}"
    );
}
