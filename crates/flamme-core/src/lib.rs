//! The Flamme compiler, in Rust.
//!
//! The crate is a pure library: it never reads a file, never walks a directory and
//! never touches the clock. [`compile`] takes a [`CompileRequest`] carrying the
//! resolved config, the SDL and every discovered source file with its text, and
//! returns the whole generated tree as an in-memory map plus the diagnostics and
//! the artifact metadata. The TypeScript side keeps everything that is
//! orchestration (config loading, discovery, the incremental cache, the plugin
//! host, the atomic writer and route planning), and `packages/core` keeps the
//! TypeScript compiler as the parity oracle.

pub mod config;
pub mod contract;
pub mod diagnostics;
pub mod emit;
pub mod extract;
pub mod generate;
pub mod glob;
pub mod graphql;
pub mod hash;
pub mod ir;
pub mod js;
pub mod naming;
pub mod offsets;
pub mod page_module;
pub mod paginate;
pub mod persisted;
pub mod props;
pub mod request;
pub mod schema;
pub mod sfc;
pub mod validate;

pub use config::RustConfig;
pub use contract::{ArtifactKind, CachePolicy, GraphQLValue, IrDocument};
pub use diagnostics::{Diagnostic, Severity, SourceLocation};
pub use generate::compile;
pub use request::{
    CompileOptions, CompileRequest, CompileResponse, CompiledArtifact, ExtractedDocument,
    OutFile, SchemaInput,
};
