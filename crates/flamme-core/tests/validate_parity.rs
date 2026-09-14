//! Parity test for the validation port (`crates/flamme-core/src/validate.rs`).
//!
//! Every fixture project under `tests/fixtures/validate_*` is compiled twice: by the
//! TypeScript oracle and by the Rust port running exactly the stages the oracle's
//! `run()` runs before the IR:
//!
//! ```text
//! build_schema_index -> extract_project -> prepare_project -> validate_project
//! ```
//!
//! The oracle's diagnostics for each fixture are frozen in `<fixture>/expected.json`
//! by `tests/fixtures/make_validate_oracle.mjs` (which runs the real
//! `crates/flamme-core/tests/oracle.mjs`: `resolveConfig` + the TypeScript compiler).
//! The test compares the port's diagnostics against that snapshot **as whole
//! diagnostics, in order** - code, severity, message, file, line, column, length,
//! related locations and hint - because the oracle's order is the validation order
//! (schema, extraction, prepare, validate) and the related locations are part of the
//! contract. `oracle_snapshots_are_current` re-runs the live oracle and checks the
//! snapshot still describes it whenever the oracle builds; it says so loudly instead
//! of passing silently when Node or `packages/core/dist` cannot produce JSON.
//!
//! ## What this corpus proves
//!
//! * the FLM1001-FLM1016 table the validator owns, FLM1019-FLM1021, FLM1023,
//!   FLM1024, FLM1026 and FLM1031, plus the extraction-side FLM1011 (a document
//!   that does not parse), FLM1015 (schema `@key`) and FLM1027 (an inline query in
//!   a component), see [`COVERED_CODES`];
//! * the `graphql.validate` rules the corpus can reach, see
//!   [`COVERED_GRAPHQL_RULES`]. `ExecutableDefinitionsRule`,
//!   `UniqueOperationNamesRule`, `UniqueFragmentNamesRule` and
//!   `LoneAnonymousOperationRule` are structurally unreachable in this pipeline
//!   (one definition per document, and the validation document holds one operation
//!   plus name-keyed fragments; FLM1003 owns the anonymous-operation case);
//! * `prepare_project`'s facts: fragment type conditions, list registrations and
//!   the spread graph (asserted directly, below).
//!
//! ## Known gaps
//!
//! * `OverlappingFieldsCanBeMergedRule` is **not ported** (see the `TODO` in
//!   `validate.rs`). No fixture the parity assertions cover relies on it;
//!   `overlapping_fields_can_be_merged_is_not_ported` is `#[ignore]`d and exists to
//!   keep the gap visible rather than silently unclaimed.
//! * `graphql-js`'s `assertValidSchema` (the check `validate()` runs before the
//!   rules) is not ported. An SDL that `buildSchema` accepts but the schema
//!   validator rejects - a `@deprecated` required argument, for instance - makes the
//!   oracle report `FLM2002 Invalid schema: ...` once per document, where the port
//!   reports nothing; the corpus keeps such an SDL out. The schema port owns schema
//!   loading, and `run_validation` does map a thrown `GraphQLError` (a subscription
//!   whose `@skip`/`@include` reads a variable with no runtime value) to FLM2002.

mod support;

use std::path::Path;
use std::process::Command;

use flamme_core::diagnostics::Diagnostic;
use flamme_core::extract::extract_project;
use flamme_core::schema::{SchemaIndexOptions, build_schema_index};
use flamme_core::validate::{DocumentIndex, ValidateOptions, prepare_project, validate_project};
use support::fixture;

/// The FLM codes this corpus proves byte-identical.
const COVERED_CODES: &[&str] = &[
    "FLM1001", "FLM1002", "FLM1003", "FLM1004", "FLM1005", "FLM1006", "FLM1007", "FLM1008",
    "FLM1009", "FLM1010", "FLM1011", "FLM1012", "FLM1013", "FLM1014", "FLM1015", "FLM1016",
    "FLM1019", "FLM1020", "FLM1021", "FLM1023", "FLM1024", "FLM1026", "FLM1027", "FLM1031",
];

/// The `graphql.validate` rules the port implements, in `specifiedRules` order.
/// `KnownFragmentNamesRule` and `NoUnusedFragmentsRule` are excluded by the oracle
/// itself (FLM1001 and FLM1002 own those cases).
const COVERED_GRAPHQL_RULES: &[&str] = &[
    "ExecutableDefinitionsRule",
    "UniqueOperationNamesRule",
    "LoneAnonymousOperationRule",
    "SingleFieldSubscriptionsRule",
    "KnownTypeNamesRule",
    "FragmentsOnCompositeTypesRule",
    "VariablesAreInputTypesRule",
    "ScalarLeafsRule",
    "FieldsOnCorrectTypeRule",
    "UniqueFragmentNamesRule",
    "PossibleFragmentSpreadsRule",
    "NoFragmentCyclesRule",
    "UniqueVariableNamesRule",
    "NoUndefinedVariablesRule",
    "NoUnusedVariablesRule",
    "KnownDirectivesRule",
    "UniqueDirectivesPerLocationRule",
    "KnownArgumentNamesRule",
    "UniqueArgumentNamesRule",
    "ValuesOfCorrectTypeRule",
    "ProvidedRequiredArgumentsRule",
    "VariablesInAllowedPositionRule",
    "UniqueInputFieldNamesRule",
    "MaxIntrospectionDepthRule",
    "NoDeprecatedCustomRule",
];

/// The rules this port does **not** implement. Kept explicit so the gap is visible.
const UNPORTED_GRAPHQL_RULES: &[&str] = &["OverlappingFieldsCanBeMergedRule"];

/// Every fixture the parity assertions cover.
const FIXTURES: &[&str] = &["validate_ok", "validate_rules"];

/// One fixture compiled by the port's four pre-IR stages.
struct Validated {
    index: DocumentIndex,
    diagnostics: Vec<Diagnostic>,
    expected: Vec<Diagnostic>,
}

/// The frozen oracle diagnostics of one fixture.
fn expected_diagnostics(name: &str) -> Vec<Diagnostic> {
    let path = fixture(name).join("expected.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| {
        panic!(
            "{} is missing ({}); regenerate it with node crates/flamme-core/tests/fixtures/make_validate_oracle.mjs",
            path.display(),
            error
        )
    });
    serde_json::from_str(&text).expect("expected.json deserializes into diagnostics")
}

/// Runs `build_schema_index -> extract_project -> prepare_project -> validate_project`.
fn validate(name: &str) -> Validated {
    let expected = expected_diagnostics(name);
    let (oracle, _live) = oracle(name);
    let options = SchemaIndexOptions::from_config(&oracle.config);
    let schema = build_schema_index(&oracle.schema.sdl, &options, &oracle.schema.file)
        .unwrap_or_else(|error| panic!("{name}: the schema did not index: {}", error.message));
    let extraction = extract_project(&oracle.config, &oracle.inputs);
    let prepared = prepare_project(&oracle.config, &schema, &extraction.documents);
    let validated = validate_project(&ValidateOptions {
        config: &oracle.config,
        schema: &schema,
        documents: &extraction.documents,
        imports: &extraction.imports,
        imported_names: &extraction.imported_names,
        index: &prepared.index,
    });
    // The order `generate.ts` assembles diagnostics in: schema, extraction, prepare, validate.
    let mut diagnostics: Vec<Diagnostic> = Vec::new();
    diagnostics.extend(schema.diagnostics.iter().cloned());
    diagnostics.extend(extraction.diagnostics.iter().cloned());
    diagnostics.extend(prepared.diagnostics.iter().cloned());
    diagnostics.extend(validated);
    Validated { index: prepared.index, diagnostics, expected }
}

/// Asserts two diagnostic lists are equal, reporting the first difference instead
/// of dumping both lists.
fn assert_diagnostics(expected: &[Diagnostic], actual: &[Diagnostic], context: &str) {
    if expected == actual {
        return;
    }
    let limit = expected.len().max(actual.len());
    for index in 0..limit {
        match (expected.get(index), actual.get(index)) {
            (Some(left), Some(right)) if left == right => {}
            (left, right) => panic!(
                "{context}: first difference at diagnostic #{index}\n  oracle: {left:?}\n  rust:   {right:?}"
            ),
        }
    }
    panic!("{context}: lists differ in length");
}

/// The codes a diagnostic list reports, in order.
fn codes_of(diagnostics: &[Diagnostic]) -> Vec<&str> {
    diagnostics.iter().map(|diagnostic| diagnostic.code.as_str()).collect()
}

/// Runs the oracle for one fixture. The oracle prints its JSON last, so a
/// stale-`dist` rebuild banner on stdout (which `support::run_oracle` would choke
/// on) is skipped rather than parsed.
fn oracle(name: &str) -> (support::Oracle, Vec<Diagnostic>) {
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/oracle.mjs");
    let output = Command::new("node").arg(&script).arg(fixture(name)).output().expect(
        "run the oracle: is node on PATH? pass `--nocapture` to see the oracle's stderr",
    );
    let stdout = String::from_utf8_lossy(&output.stdout);
    let body: String = stdout
        .lines()
        .skip_while(|line| line.trim() != "{")
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        !body.is_empty() && output.status.success(),
        "the oracle produced no JSON for {name}: {:?}\n{}\n{}",
        output.status,
        stdout,
        String::from_utf8_lossy(&output.stderr)
    );
    let value: serde_json::Value =
        serde_json::from_str(&body).expect("the oracle printed valid JSON");
    let diagnostics: Vec<Diagnostic> =
        serde_json::from_value(value["diagnostics"].clone()).expect("diagnostics deserialize");
    (support::oracle_from_json(&value), diagnostics)
}

/// A valid multi-document project: no diagnostics, and the index facts the IR needs.
#[test]
fn validate_ok_matches_the_oracle() {
    let validated = validate("validate_ok");
    assert_diagnostics(&validated.expected, &validated.diagnostics, "validate_ok");
    assert!(
        validated.diagnostics.is_empty(),
        "validate_ok is the clean fixture, but the port reported {:?}",
        codes_of(&validated.diagnostics)
    );

    let index = &validated.index;
    assert_eq!(index.operations.len(), 3, "three operations in validate_ok");
    assert_eq!(index.fragments.len(), 2, "SpeciesCard and SpeciesHeader");
    assert_eq!(
        index.fragments["SpeciesCard"].type_condition, "Species",
        "fragment type condition"
    );
    assert_eq!(index.fragments["SpeciesHeader"].type_condition, "Species");

    // The spread graph: neither fragment spreads another.
    let mut spread_names: Vec<&str> = index.spread_graph.keys().map(String::as_str).collect();
    spread_names.sort_unstable();
    assert_eq!(spread_names, vec!["SpeciesCard", "SpeciesHeader"]);
    assert!(index.spread_graph["SpeciesCard"].is_empty());
    assert!(index.spread_graph["SpeciesHeader"].is_empty());

    // The list registry, with its element type, connection flag and spec.
    let list = index.lists.get("AllSpecies").expect("AllSpecies is registered");
    assert_eq!(list.name, "AllSpecies");
    assert_eq!(list.type_name, "Species");
    assert!(list.connection, "AllSpecies is a connection");
    assert_eq!(list.spec.name, "AllSpecies");
    assert_eq!(list.spec.type_name, "Species");
    assert!(list.spec.connection);
    assert_ne!(list.offset, 0, "the @list directive has an absolute offset");

    // No cycle in a clean project.
    assert!(flamme_core::validate::find_fragment_cycle("SpeciesCard", index).is_none());
}

/// The rule corpus: every FLM code and every `graphql.validate` message.
#[test]
fn validate_rules_matches_the_oracle() {
    let validated = validate("validate_rules");
    assert_diagnostics(&validated.expected, &validated.diagnostics, "validate_rules");

    // Coverage guard: the corpus has to keep producing each code, or the parity
    // above would pass while proving nothing.
    let produced: std::collections::HashSet<&str> =
        codes_of(&validated.diagnostics).into_iter().collect();
    for code in COVERED_CODES {
        assert!(
            produced.contains(code),
            "the corpus stopped covering {code}; the parity assertion no longer proves it"
        );
    }

    // A cycle is a printable chain, and `findFragmentCycle` reports the oracle's own.
    let cycle = flamme_core::validate::find_fragment_cycle("CycleA", &validated.index)
        .expect("CycleA takes part in a cycle");
    assert_eq!(cycle, vec!["CycleA", "CycleB", "CycleA"]);

    // The spread graph is per fragment, in source order.
    assert_eq!(validated.index.spread_graph["CycleA"], vec!["CycleB"]);
    assert_eq!(validated.index.spread_graph["CycleB"], vec!["CycleA"]);
    assert!(validated.index.spread_graph["SpeciesId"].is_empty());

    // Fragment type conditions survive the index, unknown conditions included.
    assert_eq!(validated.index.fragments["SpeciesId"].type_condition, "Species");
    assert_eq!(validated.index.fragments["PageInfoFields"].type_condition, "PageInfo");
    assert_eq!(validated.index.fragments["UnknownThing"].type_condition, "Missing");

    // `@list` registrations: the first declaration wins, and the conflict is reported.
    let bad = validated.index.lists.get("Bad").expect("Bad is registered");
    assert_eq!(bad.type_name, "Species", "the first @list(name: \"Bad\") wins");
    assert!(!bad.connection);
    let species = validated.index.lists.get("Species").expect("Species is registered");
    assert_eq!(species.type_name, "Species");
    assert!(!species.connection);

    // The conflict is reported twice: `prepareProject` registers, then
    // `validateProject` re-registers into the index it was handed, exactly like the
    // oracle (which mutates the same map twice).
    let conflicts = validated
        .diagnostics
        .iter()
        .filter(|diagnostic| diagnostic.code == "FLM1012")
        .count();
    assert_eq!(conflicts, 2, "FLM1012 is reported by prepare and again by validate");
}

/// The snapshots still describe the live oracle, when the oracle can be run.
#[test]
fn oracle_snapshots_are_current() {
    let mut checked = 0usize;
    for name in FIXTURES {
        let expected = expected_diagnostics(name);
        let (_view, live) = oracle(name);
        assert_eq!(live, expected, "{name}: the live oracle moved away from expected.json");
        checked += 1;
    }
    assert!(
        !expected_diagnostics("validate_rules").is_empty(),
        "the rule corpus must carry diagnostics"
    );
    eprintln!("validate_parity: {checked}/{} fixtures re-checked against the live oracle", FIXTURES.len());
}

/// The rules this port does not implement, asserted as a list so a future port has
/// to update this test rather than leave the gap unmentioned.
#[test]
fn unported_rules_are_named() {
    assert_eq!(UNPORTED_GRAPHQL_RULES, &["OverlappingFieldsCanBeMergedRule"]);
    assert!(!COVERED_GRAPHQL_RULES.contains(&"OverlappingFieldsCanBeMergedRule"));
    assert!(COVERED_GRAPHQL_RULES.contains(&"MaxIntrospectionDepthRule"));
}

/// Documents the known gap instead of claiming coverage: the oracle reports the
/// conflict, the port does not (the fixture is deliberately outside [`FIXTURES`],
/// and this test is ignored).
#[test]
#[ignore = "OverlappingFieldsCanBeMergedRule is not ported; see the TODO in validate.rs"]
fn overlapping_fields_can_be_merged_is_not_ported() {
    let validated = validate("validate_overlap");
    assert_diagnostics(
        &validated.expected,
        &validated.diagnostics,
        "OverlappingFieldsCanBeMergedRule is not ported",
    );
}
