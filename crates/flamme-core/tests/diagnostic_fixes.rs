//! Integration tests for AST-span-backed diagnostic fix proposals (`FLM-186`).

use flamme_core::config::RustConfig;
use flamme_core::diagnostics::DiagnosticFix;
use flamme_core::extract::{DocumentSurface, SourceFile, extract_project};
use flamme_core::offsets::SourceText;
use flamme_core::schema::{SchemaIndexOptions, build_schema_index};
use flamme_core::validate::{ValidateOptions, prepare_project, validate_project};

const SCHEMA: &str = r#"
type Query {
  species(id: Int!): Species
}

type Mutation {
  toggle(id: Int!): Species
}

type Species {
  id: Int!
  name: String!
}
"#;

fn apply_fix(source: &str, fix: &DiagnosticFix) -> String {
    let text = SourceText::new(source);
    let mut edits = fix.edits.clone();
    edits.sort_by_key(|e| (e.start_offset, e.end_offset));
    let mut out = source.to_string();
    for edit in edits.into_iter().rev() {
        let start_b = text.to_byte(edit.start_offset);
        let end_b = text.to_byte(edit.end_offset);
        out.replace_range(start_b..end_b, &edit.new_text);
    }
    out
}

fn run_validate(files: Vec<(&str, &str)>) -> Vec<flamme_core::diagnostics::Diagnostic> {
    let config = RustConfig {
        project_dir: "/proj".to_string(),
        runtime_dir: "/proj/.flamme".to_string(),
        include: vec!["src/**/*.{gql,vue,ts}".to_string()],
        ..RustConfig::default()
    };
    let schema = build_schema_index(SCHEMA, &SchemaIndexOptions::from_config(&config), "schema.graphql")
        .expect("valid schema");
    let source_files: Vec<SourceFile> = files
        .into_iter()
        .map(|(rel, text)| SourceFile {
            relative: rel.to_string(),
            absolute: format!("/proj/{rel}"),
            text: text.to_string(),
            size: text.len() as u64,
            mtime_ms: 0.0,
        })
        .collect();
    let extracted = extract_project(&config, &source_files);
    let prepared = prepare_project(&config, &schema, &extracted.documents);
    validate_project(&ValidateOptions {
        schema: &schema,
        documents: &extracted.documents,
        index: &prepared.index,
        config: &config,
        imports: &extracted.imports,
        imported_names: &extracted.imported_names,
    })
}

#[test]
fn emits_verified_utf16_fixes_for_flm1071_and_flm1077_and_never_strips_flm1072() {
    let gql_src = "mutation Toggle($id: Int!) @cache(policy: NetworkOnly) {\n  toggle(id: $id) { id }\n}\n";
    let vue_src = concat!(
        "<template><div>🔥 Pokémon</div></template>",
        "<fragment lang=\"graphql\">fragment Card on Species @cache(policy: CacheOnly) {\n",
        "  id @required\n",
        "  name\n",
        "}\n</fragment>\n",
    );
    let ts_src = "import { graphql } from '$flamme';\nexport const PartialQ = graphql(`\n  query PartialQ @cache(partial: true) {\n    species(id: 1) { id ...Card }\n  }\n`);\n";
    let escaped_ts_src = "import { graphql } from '$flamme';\nexport const Escaped = graphql(\"mutation Escaped \\u0040cache(policy: NetworkOnly) { toggle(id: 1) { id } }\");\n";

    let diagnostics = run_validate(vec![
        ("src/Toggle.gql", gql_src),
        ("src/Card.vue", vue_src),
        ("src/partial.ts", ts_src),
        ("src/escaped.ts", escaped_ts_src),
    ]);

    let gql_diag = diagnostics
        .iter()
        .find(|d| d.code == "FLM1071" && d.location.file == "src/Toggle.gql")
        .expect("FLM1071 on Toggle.gql");
    let gql_fix = gql_diag.fix.as_ref().expect("FLM1071 fix on Toggle.gql");
    assert_eq!(
        apply_fix(gql_src, gql_fix),
        "mutation Toggle($id: Int!) {\n  toggle(id: $id) { id }\n}\n"
    );

    let vue_diag = diagnostics
        .iter()
        .find(|d| d.code == "FLM1071" && d.location.file == "src/Card.vue")
        .expect("FLM1071 on Card.vue");
    let vue_fix = vue_diag.fix.as_ref().expect("FLM1071 fix on Card.vue");
    assert_eq!(
        apply_fix(vue_src, vue_fix),
        concat!(
            "<template><div>🔥 Pokémon</div></template>",
            "<fragment lang=\"graphql\">fragment Card on Species {\n",
            "  id @required\n",
            "  name\n",
            "}\n</fragment>\n",
        )
    );

    let required_diag = diagnostics
        .iter()
        .find(|d| d.code == "FLM1072")
        .expect("FLM1072 warning on non-null id @required");
    assert!(
        required_diag.fix.is_none(),
        "FLM1072 must not auto-strip @required"
    );

    let partial_diag = diagnostics
        .iter()
        .find(|d| d.code == "FLM1077" && d.location.file == "src/partial.ts")
        .expect("FLM1077 on partial.ts");
    let partial_fix = partial_diag.fix.as_ref().expect("FLM1077 fix on partial.ts");
    assert_eq!(
        apply_fix(ts_src, partial_fix),
        "import { graphql } from '$flamme';\nexport const PartialQ = graphql(`\n  query PartialQ @partial {\n    species(id: 1) { id ...Card }\n  }\n`);\n"
    );

    let escaped_diag = diagnostics
        .iter()
        .find(|d| d.code == "FLM1071" && d.location.file == "src/escaped.ts")
        .expect("FLM1071 on escaped.ts");
    assert!(
        escaped_diag.fix.is_none(),
        "escaped JS string literal must not emit a corrupting host-file fix"
    );

    let already_partial = run_validate(vec![(
        "src/AlreadyPartial.gql",
        "query AlreadyPartial @partial @cache(partial: true) { species(id: 1) { id } }\n",
    )]);
    let dup_diag = already_partial
        .iter()
        .find(|d| d.code == "FLM1077")
        .expect("FLM1077 on already-partial query");
    assert!(
        dup_diag.fix.is_none(),
        "must not propose @partial replacement when @partial is already present"
    );
}

#[test]
fn never_emits_fix_for_synthetic_composed_documents() {
    let config = RustConfig {
        project_dir: "/proj".to_string(),
        runtime_dir: "/proj/.flamme".to_string(),
        include: vec!["src/**/*.gql".to_string()],
        ..RustConfig::default()
    };
    let schema = build_schema_index(SCHEMA, &SchemaIndexOptions::from_config(&config), "schema.graphql")
        .expect("valid schema");
    let raw_file = SourceFile {
        relative: "src/Route.gql".to_string(),
        absolute: "/proj/src/Route.gql".to_string(),
        text: "mutation Route__M @cache(policy: NetworkOnly) { toggle(id: 1) { id } }\n".to_string(),
        size: 69,
        mtime_ms: 0.0,
    };
    let mut extracted = extract_project(&config, &[raw_file]);
    extracted.documents[0].surface = DocumentSurface::Composed;
    let prepared = prepare_project(&config, &schema, &extracted.documents);
    let diagnostics = validate_project(&ValidateOptions {
        schema: &schema,
        documents: &extracted.documents,
        index: &prepared.index,
        config: &config,
        imports: &extracted.imports,
        imported_names: &extracted.imported_names,
    });
    let diag = diagnostics
        .iter()
        .find(|d| d.code == "FLM1071")
        .expect("FLM1071 reported");
    assert!(
        diag.fix.is_none(),
        "synthetic composed documents must never emit source edits"
    );
}
