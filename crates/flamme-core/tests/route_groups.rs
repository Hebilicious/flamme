//! A parenthesised directory shares a layout; it declares no page.
//!
//! `(name)/+page.gql` (with `(name)/+page.vue`, or a `(name)/+page.ts` exporting
//! `Page`) used to be the route-group-as-second-document form. It is `FLM1050`
//! now: a group directory may declare a layout and its document, and a selection a
//! component renders is a fragment (`useFragment`) or a component-owned query
//! (`useQuery`). The TypeScript half is
//! `packages/core/test/route-groups.test.ts`.

use std::fs;
use std::path::{Path, PathBuf};

use flamme_core::RustConfig;
use flamme_core::offsets::to_posix;
use flamme_core::request::{CompileOptions, CompileRequest, SchemaInput};

/// A schema with one keyed type, so the queries below compile cleanly.
const SCHEMA: &str = "type Query {\n  species(id: Int!): Species\n}\n\ntype Species {\n  id: ID!\n  name: String!\n}\n";

/// The page's own document, beside the page.
const PAGE: &str = "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n  }\n}\n";

/// A second selection, written the way the group form wrote it.
const GROUP_PAGE: &str =
    "query SpeciesTypes($id: Int! = 1) {\n  species(id: $id) {\n    name\n  }\n}\n";

/// A scratch project with a page, its document and the files one test adds.
fn scratch(name: &str, files: &[(&str, &str)]) -> PathBuf {
    let root = std::env::temp_dir().join(format!("flamme-groups-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("server")).expect("mkdir server");
    fs::write(root.join("server/schema.graphql"), SCHEMA).expect("write schema");
    for (relative, text) in files {
        let path = root.join(relative);
        fs::create_dir_all(path.parent().expect("a parent directory")).expect("mkdir");
        fs::write(&path, text).expect("write file");
    }
    root
}

/// Removes a scratch project (the tests run in one process, so each names its own).
fn dispose(root: &Path) {
    let _ = fs::remove_dir_all(root);
}

/// The request one test runs: the scratch project walked by `compile_project`.
fn request(root: &Path) -> CompileRequest {
    CompileRequest {
        route_documents: None,
        config: RustConfig {
            project_dir: to_posix(&root.to_string_lossy()),
            runtime_dir: to_posix(&root.join("generated").to_string_lossy()),
            include: vec!["src/**/*".into()],
            ..RustConfig::default()
        },
        schema: SchemaInput {
            sdl: SCHEMA.into(),
            file: "server/schema.graphql".into(),
        },
        files: None,
        options: CompileOptions::default(),
        persisted_committed: None,
        persisted_path: None,
        cache: None,
        sources: None,
    }
}

/// Every diagnostic code of one response, in order.
fn codes(response: &flamme_core::CompileResponse) -> Vec<&str> {
    response
        .diagnostics
        .iter()
        .map(|diagnostic| diagnostic.code.as_str())
        .collect()
}

/// The `FLM1050` diagnostics of one response.
fn group_diagnostics(
    response: &flamme_core::CompileResponse,
) -> Vec<&flamme_core::diagnostics::Diagnostic> {
    response
        .diagnostics
        .iter()
        .filter(|diagnostic| diagnostic.code == "FLM1050")
        .collect()
}

/// A page document directly inside a parenthesised directory is `FLM1050`, at
/// the file's own position, with the two replacements in its hint.
#[test]
fn a_page_document_inside_a_group_is_flm1050() {
    let root = scratch(
        "document",
        &[
            (
                "src/pages/[[id]].vue",
                "<template><RouterView /></template>\n",
            ),
            ("src/pages/[[id]]/+page.gql", PAGE),
            ("src/pages/[[id]]/(types)/+page.gql", GROUP_PAGE),
        ],
    );
    let response = flamme_core::compile_project(&request(&root));
    assert_eq!(
        codes(&response),
        vec!["FLM1050"],
        "the group document is the only error"
    );
    let diagnostic = group_diagnostics(&response)[0];
    assert_eq!(
        diagnostic.location.file,
        "src/pages/[[id]]/(types)/+page.gql"
    );
    assert_eq!(
        (diagnostic.location.line, diagnostic.location.column),
        (1, 1)
    );
    let message = &diagnostic.message;
    assert!(
        message.contains("src/pages/[[id]]/(types)/+page.gql"),
        "names the file: {message}"
    );
    assert!(
        message.contains("(types)"),
        "names the group directory: {message}"
    );
    let hint = diagnostic.hint.as_deref().expect("a hint");
    assert!(
        hint.contains("useFragment"),
        "the hint names the fragment replacement: {hint}"
    );
    assert!(
        hint.contains("useQuery"),
        "the hint names the component-owned query: {hint}"
    );
    dispose(&root);
}

/// The component spelling of the same form is `FLM1050` too: the file is what
/// the convention refuses, not only its document.
#[test]
fn a_page_component_inside_a_group_is_flm1050() {
    let root = scratch(
        "component",
        &[
            (
                "src/pages/[[id]].vue",
                "<template><RouterView /></template>\n",
            ),
            ("src/pages/[[id]]/+page.gql", PAGE),
            (
                "src/pages/[[id]]/(types)/+page.vue",
                "<template><ul /></template>\n",
            ),
        ],
    );
    let response = flamme_core::compile_project(&request(&root));
    assert_eq!(codes(&response), vec!["FLM1050"]);
    assert_eq!(
        group_diagnostics(&response)[0].location.file,
        "src/pages/[[id]]/(types)/+page.vue"
    );
    dispose(&root);
}

/// The module spelling (`+page.ts` exporting `Page`) is the same form.
#[test]
fn a_page_module_inside_a_group_is_flm1050() {
    let root = scratch(
        "module",
        &[
            (
                "src/pages/[[id]].vue",
                "<template><RouterView /></template>\n",
            ),
            ("src/pages/[[id]]/+page.gql", PAGE),
            (
                "src/pages/[[id]]/(types)/+page.ts",
                "import { graphql } from '$flamme'\n\nexport const Page = graphql`query SpeciesTypes($id: Int! = 1) { species(id: $id) { name } }`\n",
            ),
        ],
    );
    let response = flamme_core::compile_project(&request(&root));
    assert_eq!(codes(&response), vec!["FLM1050"]);
    assert_eq!(
        group_diagnostics(&response)[0].location.file,
        "src/pages/[[id]]/(types)/+page.ts"
    );
    dispose(&root);
}

/// A group declares a layout: `+layout.vue` and its document are legal, and so
/// is a directory below the group, `+page.vue` and all.
#[test]
fn a_group_may_declare_a_layout_and_hold_pages_below_it() {
    let root = scratch(
        "layout",
        &[
            (
                "src/pages/+layout.vue",
                "<template><RouterView /></template>\n",
            ),
            (
                "src/pages/index.vue",
                "<template><h1>Home</h1></template>\n",
            ),
            (
                "src/pages/(shell)/+layout.vue",
                "<template><main><slot /></main></template>\n",
            ),
            (
                "src/pages/(shell)/+layout.gql",
                "query Chrome {\n  species(id: 1) {\n    id\n  }\n}\n",
            ),
            (
                "src/pages/(shell)/about/+page.vue",
                "<template><h1>About</h1></template>\n",
            ),
            (
                "src/pages/(shell)/about/+page.gql",
                "query About {\n  species(id: 2) {\n    id\n  }\n}\n",
            ),
        ],
    );
    let response = flamme_core::compile_project(&request(&root));
    assert_eq!(
        codes(&response),
        Vec::<&str>::new(),
        "a group layout is legal"
    );
    let mut names: Vec<&str> = response
        .artifacts
        .iter()
        .map(|artifact| artifact.name.as_str())
        .collect();
    names.sort_unstable();
    assert_eq!(
        names,
        vec!["About", "Chrome"],
        "the layout and the page documents compile"
    );
    dispose(&root);
}
