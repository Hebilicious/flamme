//! Shared helpers for the parity tests: run the TypeScript oracle, compile the same
//! inputs with the Rust compiler and compare the two.
//!
//! `#![allow(dead_code)]` because every integration test binary includes this module
//! and uses a subset of it.

#![allow(dead_code)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

use flamme_core::config::RustConfig;
use flamme_core::diagnostics::Diagnostic;
use flamme_core::extract::SourceFile;
use flamme_core::request::{CompileOptions, CompileRequest, CompileResponse, SchemaInput};

/// The repository root.
pub fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().expect("repo root")
}

/// A fixture project directory under `crates/flamme-core/tests/fixtures`.
pub fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)
}

/// Everything one oracle run prints.
pub struct Oracle {
    /// The resolved config, as TypeScript resolved it.
    pub config: RustConfig,
    /// The schema the oracle compiled against.
    pub schema: SchemaInput,
    /// Every discovered input file, with its text.
    pub inputs: Vec<SourceFile>,
    /// The generated tree, keyed by path relative to `runtimeDir`.
    pub files: BTreeMap<String, String>,
    /// Every diagnostic of the run.
    pub diagnostics: Vec<Diagnostic>,
}

/// Runs `crates/flamme-core/tests/oracle.mjs` over `project`.
pub fn run_oracle(project: &Path, extra_args: &[&str]) -> Oracle {
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/oracle.mjs");
    let output = Command::new("node")
        .arg(&script)
        .arg(project)
        .args(extra_args)
        .output()
        .expect("run the oracle: is node on PATH?");
    if !output.status.success() {
        panic!(
            "oracle failed: {}\n{}",
            output.status,
            String::from_utf8_lossy(&output.stderr)
        );
    }
    let value: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("oracle printed JSON");
    oracle_from_json(&value)
}

/// Builds the [`Oracle`] view of a parsed oracle document.
pub fn oracle_from_json(value: &serde_json::Value) -> Oracle {
    let config: RustConfig =
        serde_json::from_value(value["config"].clone()).expect("resolved config deserializes");
    let schema: SchemaInput =
        serde_json::from_value(value["schema"].clone()).expect("schema deserializes");
    let inputs: Vec<SourceFile> =
        serde_json::from_value(value["inputs"].clone()).expect("inputs deserialize");
    let mut files = BTreeMap::new();
    for file in value["files"].as_array().expect("files is an array") {
        files.insert(
            file["path"].as_str().expect("path").to_string(),
            file["contents"].as_str().expect("contents").to_string(),
        );
    }
    let diagnostics: Vec<Diagnostic> =
        serde_json::from_value(value["diagnostics"].clone()).expect("diagnostics deserialize");
    Oracle { config, schema, inputs, files, diagnostics }
}

/// Compiles a fixture with the Rust compiler, from the oracle's own inputs.
pub fn compile_with(inputs: &[SourceFile], config: &RustConfig, schema: &SchemaInput, options: CompileOptions) -> CompileResponse {
    flamme_core::compile(&CompileRequest {
        route_documents: None,
        config: config.clone(),
        schema: schema.clone(),
        files: Some(inputs.to_vec()),
        options,
        persisted_committed: None,
        persisted_path: None,
        cache: None,
        sources: None,
    })
}

/// The generated tree of a response, keyed by path relative to `runtimeDir`.
pub fn tree_of(response: &CompileResponse) -> BTreeMap<String, String> {
    response.files.iter().map(|file| (file.path.clone(), file.contents.clone())).collect()
}

/// The comparable tuple of one diagnostic: code, severity, file, line, column, message.
pub fn diagnostic_key(diagnostic: &Diagnostic) -> (String, String, String, u32, u32, String) {
    (
        diagnostic.code.clone(),
        flamme_core::diagnostics::severity_name(diagnostic.severity).to_string(),
        diagnostic.location.file.clone(),
        diagnostic.location.line,
        diagnostic.location.column,
        diagnostic.message.clone(),
    )
}

/// Every diagnostic of a slice, as comparable tuples.
pub fn diagnostic_keys(diagnostics: &[Diagnostic]) -> Vec<(String, String, String, u32, u32, String)> {
    diagnostics.iter().map(diagnostic_key).collect()
}

/// Asserts that a Rust compile of `project` reproduces the oracle byte for byte.
///
/// Returns `(tree, diagnostics)` for tests that want to assert more.
pub fn assert_parity(project: &Path, extra_args: &[&str]) -> (BTreeMap<String, String>, Vec<Diagnostic>) {
    let oracle = run_oracle(project, extra_args);
    let check = extra_args.contains(&"--check");
    let options = CompileOptions {
        check,
        persisted: extra_args.contains(&"--persisted"),
        files: None,
        include_ir: false,
        save_cache: false,
    };
    let response = compile_with(&oracle.inputs, &oracle.config, &oracle.schema, options);
    let tree = tree_of(&response);

    let oracle_paths: Vec<&String> = oracle.files.keys().collect();
    let rust_paths: Vec<&String> = tree.keys().collect();
    assert_eq!(
        oracle_paths, rust_paths,
        "generated tree paths differ for {}",
        project.display()
    );
    for (path, expected) in &oracle.files {
        let actual = tree.get(path).expect("path present");
        if actual != expected {
            let expected_lines: Vec<&str> = expected.lines().collect();
            let actual_lines: Vec<&str> = actual.lines().collect();
            let first = expected_lines
                .iter()
                .zip(actual_lines.iter())
                .position(|(a, b)| a != b)
                .unwrap_or_else(|| expected_lines.len().min(actual_lines.len()));
            panic!(
                "{} differs for {}\n  first difference at line {}\n  oracle: {:?}\n  rust:   {:?}",
                path,
                project.display(),
                first + 1,
                expected_lines.get(first).unwrap_or(&"<missing>"),
                actual_lines.get(first).unwrap_or(&"<missing>"),
            );
        }
    }

    let expected_diagnostics = diagnostic_keys(&oracle.diagnostics);
    let actual_diagnostics = diagnostic_keys(&response.diagnostics);
    assert_eq!(
        expected_diagnostics,
        actual_diagnostics,
        "diagnostics differ for {}",
        project.display()
    );
    (tree, response.diagnostics)
}

/// Writes a file into a scratch directory (for tests that need a project on disk).
pub fn write_tree(root: &Path, files: &BTreeMap<String, String>) {
    for (path, contents) in files {
        let absolute = root.join(path);
        std::fs::create_dir_all(absolute.parent().expect("parent")).expect("mkdir");
        std::fs::write(&absolute, contents).expect("write");
    }
}
