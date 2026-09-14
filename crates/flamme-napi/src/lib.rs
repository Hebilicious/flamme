//! The napi-rs binding for the Flamme Rust compiler.
//!
//! One JSON-in/JSON-out entry point: `compile(requestJson) -> responseJson`. The
//! request carries everything the compiler may not read for itself (the resolved
//! config, the SDL, every discovered source file with its text, the committed
//! persisted manifest), and the response carries the whole generated tree as data
//! plus the diagnostics and the artifact metadata. Keeping the boundary at JSON
//! rather than at napi objects means the native module has no JavaScript-facing
//! types to keep in sync, and the TypeScript side owns serialization.

use napi_derive::napi;

/// The crate version, reported by `flamme --version` diagnostics and by tests.
#[napi]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Compiles one project.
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
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| compile_inner(&request_json))) {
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

/// The compiling half of [`compile`], separated so the panic guard wraps all of it.
fn compile_inner(request_json: &str) -> napi::Result<String> {
    let request: flamme_core::request::CompileRequest =
        serde_json::from_str(request_json).map_err(|error| {
            napi::Error::new(
                napi::Status::InvalidArg,
                format!("flamme: invalid compile request: {error}"),
            )
        })?;
    let response = flamme_core::compile(&request);
    serde_json::to_string(&response).map_err(|error| {
        napi::Error::new(
            napi::Status::GenericFailure,
            format!("flamme: cannot serialize the compile response: {error}"),
        )
    })
}
