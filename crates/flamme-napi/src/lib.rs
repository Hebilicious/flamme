//! The napi-rs binding for the Flamme Rust compiler.
//!
//! Two JSON-in/JSON-out entry points over one pipeline:
//!
//! - `compile(requestJson) -> responseJson` takes the discovered files with their
//!   text, for a caller that walked and read the project itself;
//! - `compileProject(requestJson) -> responseJson` takes the resolved config (its
//!   `projectDir`, `runtimeDir` and include/exclude globs) and walks, stats and reads
//!   the project itself.
//!
//! Both carry the resolved config, the SDL, the run options and the previous run's
//! cache, and both return the tree the run has to land plus the diagnostics, the
//! artifact metadata and the cache state the next run continues from. Keeping the
//! boundary at JSON rather than at napi objects means the native module has no
//! JavaScript-facing types to keep in sync, and the TypeScript side owns
//! serialization.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use napi_derive::napi;
use serde::Serialize;

/// Session table backing active `flamme lsp` language-server instances.
struct LspRegistry {
    next_id: u32,
    sessions: HashMap<u32, flamme_lsp::LspServer>,
}

/// Session table backing active TypeScript 7.1 content-mapper project instances.
struct ContentMapperRegistry {
    next_id: u32,
    projects: HashMap<u32, flamme_core::content_mapper::ContentMapperProject>,
}

fn content_mapper_registry() -> &'static Mutex<ContentMapperRegistry> {
    static REGISTRY: OnceLock<Mutex<ContentMapperRegistry>> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        Mutex::new(ContentMapperRegistry {
            next_id: 1,
            projects: HashMap::new(),
        })
    })
}

fn lsp_registry() -> &'static Mutex<LspRegistry> {
    static REGISTRY: OnceLock<Mutex<LspRegistry>> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        Mutex::new(LspRegistry {
            next_id: 1,
            sessions: HashMap::new(),
        })
    })
}

/// JSON payload returned by [`lsp_handle_message`].
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LspHandleResponse {
    messages: Vec<String>,
    exit_code: Option<i32>,
}

/// The crate version, reported by `flamme --version` diagnostics and by tests.
#[napi]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Compiles one project from the files the caller discovered and read.
///
/// `request_json` is a `flamme_core::request::CompileRequest`; the return value is
/// the `CompileResponse` of the same crate. A malformed request throws a
/// JavaScript `Error` carrying the serde message, which the TypeScript caller
/// reports as an `FLM2002`-shaped failure rather than crashing the process.
///
/// The body runs inside `catch_unwind`: a panic in the compiler must surface as a
/// JavaScript exception the caller can fall back from, never as an abort that takes
/// the build (or the dev server) down with it.
#[napi]
pub fn compile(request_json: String) -> napi::Result<String> {
    guarded(&request_json, flamme_core::compile)
}

/// Compiles one project by walking its `projectDir` itself.
///
/// The request is the same shape; its `files` must be absent, because the walk is
/// what this entry point is for (`flamme_core::request::CompileRequest::files` states
/// the contract, and a request that carries the field is rejected with `FLM2011`
/// rather than silently walked). Reading is all it does to the filesystem: nothing
/// under `runtimeDir` is written.
#[napi]
pub fn compile_project(request_json: String) -> napi::Result<String> {
    guarded(&request_json, flamme_core::compile_project)
}

/// Creates a new in-process [`flamme_lsp::LspServer`] session from an optional
/// [`flamme_lsp::WorkspacePreset`] JSON string and returns its numeric session id.
#[napi]
pub fn lsp_create_session(preset_json: String) -> napi::Result<u32> {
    guarded_call(|| {
        let server = if preset_json.trim().is_empty() || preset_json.trim() == "{}" {
            flamme_lsp::LspServer::new()
        } else {
            let preset: flamme_lsp::WorkspacePreset =
                serde_json::from_str(&preset_json).map_err(|error| {
                    napi::Error::new(
                        napi::Status::InvalidArg,
                        format!("flamme: invalid LSP preset: {error}"),
                    )
                })?;
            flamme_lsp::LspServer::with_preset(preset)
        };
        let mut guard = lsp_registry().lock().map_err(|_| {
            napi::Error::new(
                napi::Status::GenericFailure,
                "flamme: LSP session lock poisoned",
            )
        })?;
        let id = guard.next_id;
        guard.next_id = guard.next_id.wrapping_add(1).max(1);
        guard.sessions.insert(id, server);
        Ok(id)
    })
}

/// Processes one JSON-RPC message for `session_id` and returns `{ messages, exitCode }` JSON.
#[napi]
pub fn lsp_handle_message(session_id: u32, message_json: String) -> napi::Result<String> {
    guarded_call(|| {
        let mut guard = lsp_registry().lock().map_err(|_| {
            napi::Error::new(
                napi::Status::GenericFailure,
                "flamme: LSP session lock poisoned",
            )
        })?;
        let server = guard.sessions.get_mut(&session_id).ok_or_else(|| {
            napi::Error::new(
                napi::Status::InvalidArg,
                format!("flamme: unknown LSP session id {session_id}"),
            )
        })?;
        let messages = server.handle_message(&message_json);
        let exit_code = server.exit_code();
        serde_json::to_string(&LspHandleResponse {
            messages,
            exit_code,
        })
        .map_err(|error| {
            napi::Error::new(
                napi::Status::GenericFailure,
                format!("flamme: cannot serialize LSP response: {error}"),
            )
        })
    })
}

/// Closes and drops an in-process LSP session.
#[napi]
pub fn lsp_close_session(session_id: u32) -> napi::Result<()> {
    guarded_call(|| {
        let mut guard = lsp_registry().lock().map_err(|_| {
            napi::Error::new(
                napi::Status::GenericFailure,
                "flamme: LSP session lock poisoned",
            )
        })?;
        guard.sessions.remove(&session_id);
        Ok(())
    })
}

/// Opens a persistent TypeScript 7.1 content-mapper project session and caches parsed schemas.
#[napi]
pub fn content_mapper_open_project(request_json: String) -> napi::Result<u32> {
    guarded_call(|| {
        let request: flamme_core::content_mapper::ContentMapperOpenRequest =
            serde_json::from_str(&request_json).map_err(|error| {
                napi::Error::new(
                    napi::Status::InvalidArg,
                    format!("flamme: invalid content-mapper open request: {error}"),
                )
            })?;
        let project = flamme_core::content_mapper::ContentMapperProject::open(request).map_err(
            |error| napi::Error::new(napi::Status::InvalidArg, error),
        )?;
        let mut guard = content_mapper_registry().lock().map_err(|_| {
            napi::Error::new(
                napi::Status::GenericFailure,
                "flamme: content-mapper registry lock poisoned",
            )
        })?;
        let id = guard.next_id;
        guard.next_id = guard.next_id.wrapping_add(1).max(1);
        guard.projects.insert(id, project);
        Ok(id)
    })
}

/// Transforms one `.gql` / `.graphql` file inside an open content-mapper project session.
#[napi]
pub fn content_mapper_transform(project_id: u32, request_json: String) -> napi::Result<String> {
    guarded_call(|| {
        let request: flamme_core::content_mapper::ContentMapperTransformRequest =
            serde_json::from_str(&request_json).map_err(|error| {
                napi::Error::new(
                    napi::Status::InvalidArg,
                    format!("flamme: invalid content-mapper transform request: {error}"),
                )
            })?;
        let guard = content_mapper_registry().lock().map_err(|_| {
            napi::Error::new(
                napi::Status::GenericFailure,
                "flamme: content-mapper registry lock poisoned",
            )
        })?;
        let project = guard.projects.get(&project_id).ok_or_else(|| {
            napi::Error::new(
                napi::Status::InvalidArg,
                format!("flamme: unknown content-mapper project id {project_id}"),
            )
        })?;
        let result = project.transform(&request);
        serde_json::to_string(&result).map_err(|error| {
            napi::Error::new(
                napi::Status::GenericFailure,
                format!("flamme: cannot serialize content-mapper result: {error}"),
            )
        })
    })
}

/// Closes and drops an open content-mapper project session.
#[napi]
pub fn content_mapper_close_project(project_id: u32) -> napi::Result<()> {
    guarded_call(|| {
        let mut guard = content_mapper_registry().lock().map_err(|_| {
            napi::Error::new(
                napi::Status::GenericFailure,
                "flamme: content-mapper registry lock poisoned",
            )
        })?;
        guard.projects.remove(&project_id);
        Ok(())
    })
}

/// Wraps any fallible Rust call in `catch_unwind`.
fn guarded_call<T>(run: impl FnOnce() -> napi::Result<T>) -> napi::Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)) {
        Ok(result) => result,
        Err(payload) => {
            let detail = payload
                .downcast_ref::<&str>()
                .map(|message| (*message).to_string())
                .or_else(|| payload.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown panic".to_string());
            Err(napi::Error::new(
                napi::Status::GenericFailure,
                format!("flamme: the native compiler panicked: {detail}"),
            ))
        }
    }
}

/// One entry point's body, wrapped in the panic guard and the JSON codec.
fn guarded(
    request_json: &str,
    run: fn(&flamme_core::request::CompileRequest) -> flamme_core::request::CompileResponse,
) -> napi::Result<String> {
    guarded_call(|| compile_inner(request_json, run))
}

/// The compiling half of an entry point, separated so the panic guard wraps all of it.
fn compile_inner(
    request_json: &str,
    run: fn(&flamme_core::request::CompileRequest) -> flamme_core::request::CompileResponse,
) -> napi::Result<String> {
    let request: flamme_core::request::CompileRequest = serde_json::from_str(request_json)
        .map_err(|error| {
            napi::Error::new(
                napi::Status::InvalidArg,
                format!("flamme: invalid compile request: {error}"),
            )
        })?;
    let response = run(&request);
    serde_json::to_string(&response).map_err(|error| {
        napi::Error::new(
            napi::Status::GenericFailure,
            format!("flamme: cannot serialize the compile response: {error}"),
        )
    })
}
