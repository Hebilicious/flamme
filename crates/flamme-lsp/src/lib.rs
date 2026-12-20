//! The Flamme GraphQL Language Server (`flamme-lsp`).
//!
//! Powered directly by [`flamme_core`], this crate provides schema-aware field
//! completion, Flamme directive completion (`@list`, `@paginate`, `@as`, `@required`,
//! `@loading`, `@defer`, `@stream`, and more), hover documentation, fragment spread
//! go-to-definition, and real-time `FLM` diagnostics for `.gql`/`.graphql` files
//! and `graphql(...)` blocks inside `.vue` and `.ts`/`.tsx` files.

pub mod analysis;
pub mod docs;
pub mod protocol;
pub mod server;
pub mod uri;
pub mod workspace;

pub use server::LspServer;
pub use workspace::WorkspacePreset;
