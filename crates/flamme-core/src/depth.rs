//! The document depth limit: the one bound that keeps a deeply nested document from
//! overflowing the native stack.
//!
//! Recursion over a document is unavoidable in the parser, the IR, the emitter and
//! `serde_json`, and a stack overflow is not a catchable failure: `catch_unwind` in
//! `crates/flamme-napi` cannot see it, so the process used to die with SIGSEGV on a
//! 700-deep document. The fix is to refuse the document before the recursion starts,
//! at the two points where arbitrary text becomes an arbitrary tree:
//!
//! - [`MAX_PARSE_NESTING`] is the parser's own ceiling. The parser has to descend
//!   before any tree exists to measure, so its bound is lexical: a pre-parse scan of
//!   the source counts `{`, `[` and `(` nesting outside strings and comments. A
//!   source past it is a syntax error, and the parser never recurses into it.
//! - [`MAX_SELECTION_DEPTH`] is the reported limit for a document. It is measured on
//!   the parsed tree by [`document_depth`], which walks iteratively, and enforced by
//!   the session before `prepare`, `validate`, the IR, emit or the response
//!   serialization can see the document. It is an order of magnitude below the depth
//!   the compiler was observed to survive, so the margin covers a smaller stack on
//!   another platform, and it is far above what a hand-written document uses (a real
//!   query nests a handful of selection sets).
//!
//! Both bounds are on the compiler's own input, never on the schema's shape: a field
//! whose type refers to itself is fine, and only the document's nesting is counted.

use crate::graphql::ast::{Definition, Document, Selection, SelectionSet};

/// The deepest selection-set nesting one document may carry.
///
/// The compiler survived 600 nested selection sets and died between 600 and 700, so
/// 128 keeps a margin of more than four times on the observed budget while staying
/// far above any document written by hand. A document past it is reported as
/// `FLM1049` and dropped, exactly as a document that cannot be parsed is.
pub const MAX_SELECTION_DEPTH: usize = 128;

/// The nesting the parser refuses to descend into, measured lexically.
///
/// The parser must recurse before a tree exists, so it cannot use
/// [`MAX_SELECTION_DEPTH`]; this ceiling only has to be past anything the parser can
/// survive and is checked before the first recursive call, so it is safe on every
/// platform. Measured on a 2 MiB stack: the release parser parses a 2000-deep source
/// and overflows at 4000, a debug build overflows between 600 and 1000, and the
/// native module runs on Node's main thread, whose stack is larger than a test
/// thread's. 1024 is above the 700-deep document this limit was added for and below
/// every measured release limit, so a source that reaches the parser's recursion is
/// one the parser has room for. It is also eight times the reported limit, which
/// leaves room for deeply nested argument values.
pub const MAX_PARSE_NESTING: usize = 1024;

/// The deepest selection-set nesting in `document`.
///
/// The operation's (or fragment's) own selection set is depth 1 and every nested set
/// adds one. The walk is iterative, so it is safe on a document of any depth the
/// parser accepted, and it does not follow fragment spreads: a spread is a
/// reference, not a nesting, so splitting a chain across fragments lowers every
/// definition's depth.
pub fn document_depth(document: &Document) -> usize {
    let mut deepest = 0;
    for definition in &document.definitions {
        let root = match definition {
            Definition::Operation(operation) => &operation.selection_set,
            Definition::Fragment(fragment) => &fragment.selection_set,
            // A type system definition has no selection set, and the extraction rejects
            // the document before this walk sees it.
            Definition::TypeSystem(_) => continue,
        };
        deepest = deepest.max(selection_set_depth(root));
    }
    deepest
}

/// The deepest nesting of one selection set, itself included, walked iteratively.
fn selection_set_depth(root: &SelectionSet) -> usize {
    let mut deepest = 0;
    let mut stack: Vec<(&SelectionSet, usize)> = vec![(root, 1)];
    while let Some((set, depth)) = stack.pop() {
        deepest = deepest.max(depth);
        for selection in &set.selections {
            match selection {
                Selection::Field(field) => {
                    if let Some(nested) = &field.selection_set {
                        stack.push((nested, depth + 1));
                    }
                }
                Selection::InlineFragment(fragment) => {
                    stack.push((&fragment.selection_set, depth + 1));
                }
                Selection::FragmentSpread(_) => {}
            }
        }
    }
    deepest
}

/// The first lexical nesting past `max`, as `(depth, byte offset)`.
///
/// The scan skips comments, strings and block strings, so a brace inside a string
/// literal is not nesting; anything else it meets is structure. It is iterative and
/// allocation free, so it is safe on a source of any size. `None` means the source
/// stays within `max`.
pub fn scan_nesting(source: &str, max: usize) -> Option<(usize, usize)> {
    let bytes = source.as_bytes();
    let length = bytes.len();
    let mut index = 0usize;
    let mut depth = 0usize;
    while index < length {
        match bytes[index] {
            b'#' => {
                while index < length && bytes[index] != b'\n' {
                    index += 1;
                }
            }
            b'"' => {
                if bytes.get(index + 1) == Some(&b'"') && bytes.get(index + 2) == Some(&b'"') {
                    // A block string: `\"""` is an escaped terminator, `"""` ends it.
                    index += 3;
                    while index < length {
                        if bytes[index] == b'\\'
                            && bytes.get(index + 1) == Some(&b'"')
                            && bytes.get(index + 2) == Some(&b'"')
                            && bytes.get(index + 3) == Some(&b'"')
                        {
                            index += 4;
                            continue;
                        }
                        if bytes[index] == b'"'
                            && bytes.get(index + 1) == Some(&b'"')
                            && bytes.get(index + 2) == Some(&b'"')
                        {
                            index += 3;
                            break;
                        }
                        index += 1;
                    }
                } else {
                    // A plain string. A newline ends it here; the lexer reports the
                    // unterminated literal with graphql-js's own message.
                    index += 1;
                    while index < length {
                        match bytes[index] {
                            b'\\' => index += 2,
                            b'"' => {
                                index += 1;
                                break;
                            }
                            b'\n' | b'\r' => break,
                            _ => index += 1,
                        }
                    }
                }
            }
            b'{' | b'[' | b'(' => {
                depth += 1;
                if depth > max {
                    return Some((depth, index));
                }
                index += 1;
            }
            b'}' | b']' | b')' => {
                depth = depth.saturating_sub(1);
                index += 1;
            }
            _ => index += 1,
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graphql::parser::parse_document;

    /// A deep document is measured exactly, and the walk is iterative.
    #[test]
    fn the_depth_of_a_document_is_its_deepest_selection_set() {
        let document = parse_document("query Deep { me { friends { id } } }").expect("parses");
        assert_eq!(document_depth(&document), 3);

        // 400 nested selection sets, under the parser's own ceiling: the walk must
        // measure it without recursing, since that is what makes it safe on a
        // document the parser accepted at the ceiling itself. The depth is kept well
        // under the ceiling because a debug build's frames are larger and this test
        // runs on the harness's thread stack.
        let mut body = "id".to_string();
        for _ in 0..400 {
            body = format!("friends {{ {body} }}");
        }
        let deep = parse_document(&format!("query Deep {{ me {{ {body} }} }}")).expect("parses");
        assert_eq!(document_depth(&deep), 402);
    }

    /// The parser refuses a source past its ceiling before it descends, so the guard
    /// is what keeps a pathological document from overflowing the stack.
    #[test]
    fn the_parser_refuses_a_source_past_its_ceiling() {
        let deep = "{".repeat(MAX_PARSE_NESTING + 100);
        let error = parse_document(&deep).expect_err("past the ceiling");
        assert_eq!(
            error.message,
            format!(
                "Syntax Error: the source nests deeper than {} levels; the compiler cannot parse it.",
                MAX_PARSE_NESTING
            )
        );
        // The position is the character that crossed the ceiling, not the source's
        // start: the scan reports as it goes and never builds a tree.
        assert_eq!(error.line, 1);
        assert_eq!(error.column, (MAX_PARSE_NESTING + 1) as u32);
    }

    /// A fragment is its own root: a spread does not add to the spreader's depth.
    #[test]
    fn a_fragment_spread_is_not_a_nesting() {
        let document = parse_document(
            "query Deep { me { ...More } }\nfragment More on User { friends { friends { id } } }",
        )
        .expect("parses");
        // The query nests two sets and the fragment three; the spread is a reference,
        // so the document's depth is the fragment's three, never two plus three.
        assert_eq!(document_depth(&document), 3);
    }

    /// The scan counts structure and ignores strings and comments.
    #[test]
    fn the_lexical_scan_skips_strings_and_comments() {
        assert_eq!(scan_nesting("{ a }", 4), None);
        assert_eq!(scan_nesting("{ a(b: \"{{{{\") }", 4), None);
        assert_eq!(scan_nesting("{ a(b: \"\"\"{{{{\"\"\") }", 4), None);
        assert_eq!(scan_nesting("# {\n{ a }", 4), None);
        assert_eq!(scan_nesting("{{{{{", 4).map(|(depth, _)| depth), Some(5));
        // The byte offset is the opening character that crossed the limit.
        assert_eq!(scan_nesting("{ {{{", 2), Some((3, 3)));
    }
}

