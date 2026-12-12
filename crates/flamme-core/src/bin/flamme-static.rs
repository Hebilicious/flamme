//! Cold start for declarative projects. The CLI handles updates and diagnostic reporting.

use std::fs;
use std::io;
use std::path::{Component, Path};
use std::process::ExitCode;

use flamme_core::{CompileRequest, OutFile, RustConfig, SchemaInput, compile_project};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Project {
    schema_path: String,
    include: Vec<String>,
    #[serde(default)]
    inline_leaf_fragments: bool,
}

fn main() -> ExitCode {
    match generate() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(125),
        Err(error) => {
            eprintln!("flamme-static: {error}");
            ExitCode::FAILURE
        }
    }
}

fn read(path: &str) -> io::Result<String> {
    fs::read_to_string(path).map_err(|err| io::Error::new(err.kind(), format!("{path}: {err}")))
}

fn generate() -> io::Result<bool> {
    let root = std::env::current_dir()?;
    let output = root.join(".flamme");
    if output.try_exists()? || root.join("src/pages").try_exists()? {
        return Ok(false);
    }
    let project: Project = match serde_json::from_str(&read("flamme.config.json")?) {
        Ok(project) => project,
        Err(error) if error.is_data() => return Ok(false),
        Err(error) => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("flamme.config.json: {error}"),
            ));
        }
    };
    if !project.schema_path.ends_with(".graphql")
        || project.include.is_empty()
        || !project.include.iter().all(|pattern| {
            (pattern.ends_with(".gql") || pattern.ends_with(".graphql"))
                && pattern.starts_with(|ch: char| ch.is_ascii_alphanumeric())
                && !pattern.contains("..")
                && !pattern.contains('\\')
        })
    {
        return Ok(false);
    }
    let config = RustConfig {
        project_dir: root.to_string_lossy().into_owned(),
        runtime_dir: output.to_string_lossy().into_owned(),
        include: project.include,
        exclude: vec![
            "**/*.d.ts".into(),
            "**/node_modules/**".into(),
            ".flamme/**".into(),
        ],
        inline_leaf_fragments: project.inline_leaf_fragments,
        ..RustConfig::default()
    };
    let response = compile_project(&CompileRequest {
        config,
        schema: SchemaInput {
            sdl: read(&project.schema_path)?,
            file: project.schema_path,
        },
        files: None,
        options: Default::default(),
        persisted_committed: None,
        persisted_path: None,
        cache: None,
        route_documents: None,
        sources: None,
    });
    if !response.diagnostics.is_empty() || response.files.is_empty() {
        return Ok(false);
    }
    let staging = root.join(format!(".flamme-{}.tmp", std::process::id()));
    fs::create_dir(&staging)?;
    if let Err(error) = publish(&response.files, &staging, &output) {
        let _ = fs::remove_dir_all(staging);
        return Err(error);
    }
    for file in response.files {
        println!(".flamme/{}", file.path);
    }
    Ok(true)
}

fn publish(files: &[OutFile], staging: &Path, output: &Path) -> io::Result<()> {
    for file in files {
        let path = Path::new(&file.path);
        if !path
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        {
            return Err(io::Error::other("invalid generated path"));
        }
        let destination = staging.join(path);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(destination, &file.contents)?;
    }
    fs::rename(staging, output)
}
