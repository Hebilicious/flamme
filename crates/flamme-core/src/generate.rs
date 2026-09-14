//! The compile driver: schema → extract → prepare → validate → IR → emit.
//!
//! This is the native counterpart of `run()` plus the built-in half of
//! `emitProject()` in `packages/core/src/generate.ts`. What stays in TypeScript is
//! orchestration: config loading, discovery and file reading, the incremental
//! cache, the plugin host, the atomic writer with its rollback and tombstones, and
//! route planning. The native call is therefore a pure function of its request and
//! returns the whole tree as data.

use crate::config::RustConfig;
use crate::diagnostics::{
    Diagnostic, DiagnosticInput, Severity, SourceLocation, create_diagnostic, has_errors,
};
use crate::emit::emit_tree;
use crate::extract::{DocumentSurface, extract_project};
use crate::ir::build_ir;
use crate::persisted::{PERSISTED_MANIFEST_FILE, persisted_manifest_diagnostic};
use crate::request::{
    CompileRequest, CompileResponse, CompiledArtifact, ExtractedDocument, ExtractedImport, OutFile,
};
use crate::schema::{SchemaIndexOptions, build_schema_index};
use crate::validate::{ValidateOptions, prepare_project, validate_project};

/// The `FLM2002` diagnostic a schema that cannot be indexed reports.
fn schema_diagnostic(message: &str) -> Diagnostic {
    create_diagnostic(DiagnosticInput {
        code: "FLM2002".into(),
        severity: Some(Severity::Error),
        message: message.to_string(),
        location: SourceLocation::config(),
        related: None,
        hint: None,
    })
}

/// Compiles one project and returns the generated tree plus every diagnostic.
pub fn compile(request: &CompileRequest) -> CompileResponse {
    let config: &RustConfig = &request.config;
    let mut diagnostics: Vec<Diagnostic> = Vec::new();

    let options = SchemaIndexOptions::from_config(config);
    let schema = match build_schema_index(&request.schema.sdl, &options, &request.schema.file) {
        Ok(schema) => schema,
        Err(error) => {
            return CompileResponse {
                files: Vec::new(),
                diagnostics: vec![schema_diagnostic(&error.message)],
                artifacts: Vec::new(),
                extraction_diagnostics: Vec::new(),
                documents: Vec::new(),
                imports: Vec::new(),
                imported_names: Vec::new(),
                ir_documents: None,
            };
        }
    };
    diagnostics.extend(schema.diagnostics.iter().cloned());

    let extracted = extract_project(config, &request.files);
    diagnostics.extend(extracted.diagnostics.iter().cloned());

    let prepared = prepare_project(config, &schema, &extracted.documents);
    diagnostics.extend(prepared.diagnostics.iter().cloned());
    diagnostics.extend(validate_project(&ValidateOptions {
        config,
        schema: &schema,
        documents: &extracted.documents,
        imports: &extracted.imports,
        imported_names: &extracted.imported_names,
        index: &prepared.index,
    }));

    let mut documents = Vec::new();
    if !has_errors(&diagnostics) {
        for document in &extracted.documents {
            documents.push(build_ir(
                document,
                &extracted.documents,
                &prepared.index,
                &schema,
                config,
            ));
        }
    }

    let mut files: Vec<OutFile> = Vec::new();
    if !has_errors(&diagnostics) {
        files = emit_tree(&documents, &schema, config, request.options.persisted)
            .into_iter()
            .map(|(path, contents)| OutFile { path, contents })
            .collect();
        if request.options.persisted && request.options.check {
            // Check mode writes nothing: the persisted plugin reports the drift
            // instead, and a project that does not compile keeps its ordinary
            // diagnostics only (the guard above is the same one).
            let file = request
                .persisted_path
                .clone()
                .unwrap_or_else(|| PERSISTED_MANIFEST_FILE.to_string());
            if let Some(diagnostic) = persisted_manifest_diagnostic(
                &documents,
                &file,
                request.persisted_committed.as_deref(),
            ) {
                diagnostics.push(diagnostic);
            }
        }
    }

    let artifacts = documents
        .iter()
        .map(|document| CompiledArtifact {
            name: document.name.clone(),
            kind: document.kind,
            hash: document.hash.clone(),
            raw: document.raw.clone(),
            file: document.file.clone(),
            source: document.source.clone(),
            artifact_file: document.artifact_module_path(),
            paginated: document.paginated.clone(),
            lists: document.lists.clone(),
        })
        .collect();

    let documents_out = extracted
        .documents
        .iter()
        .map(|document| ExtractedDocument {
            name: document.name.clone(),
            kind: document.kind,
            raw: document.raw.clone(),
            file: document.file.clone(),
            relative_path: document.relative_path.clone(),
            surface: match document.surface {
                DocumentSurface::File => "file".into(),
                DocumentSurface::Tag => "tag".into(),
                DocumentSurface::Script => "script".into(),
                DocumentSurface::Module => "module".into(),
            },
            offset: document.offset,
            start: document.start,
            end: document.end,
            source_offsets: document.source_offsets.clone(),
        })
        .collect();

    let imports = extracted
        .imports
        .iter()
        .map(|entry| ExtractedImport {
            file: entry.file.clone(),
            relative_path: entry.relative_path.clone(),
            specifier: entry.specifier.clone(),
            resolved: entry.resolved.clone(),
            offset: entry.offset,
        })
        .collect();

    CompileResponse {
        files,
        diagnostics,
        artifacts,
        extraction_diagnostics: extracted.diagnostics.clone(),
        documents: documents_out,
        imports,
        imported_names: extracted.imported_names.clone(),
        ir_documents: if request.options.include_ir { Some(documents) } else { None },
    }
}
