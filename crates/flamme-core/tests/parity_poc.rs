//! The acceptance parity test in Rust: the Rust compiler reproduces the TypeScript
//! compiler's generated tree byte for byte and its diagnostics exactly, on the PoC
//! fixture project (the seven documents of `research/pokedex-example-spec.md` C).

mod support;

use support::{assert_parity, fixture};

#[test]
fn poc_tree_and_diagnostics_match_the_typescript_oracle() {
    let (tree, diagnostics) = assert_parity(&fixture("poc"), &[]);
    assert_eq!(tree.len(), 16, "the PoC tree has 16 files");
    assert_eq!(diagnostics.len(), 1, "the PoC project reports one warning");
}
