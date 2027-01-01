//! Glob matching for the document discovery rules. Port of `packages/core/src/glob.ts`
//! (the pattern half; the directory walk stays in TypeScript).

use crate::offsets::to_posix;

/// Expands the first `{a,b}` group in `pattern` into one pattern per alternative.
/// Nested groups are not supported (the config schema does not use them).
pub fn expand_braces(pattern: &str) -> Vec<String> {
    let Some(open) = pattern.find('{') else {
        return vec![pattern.to_string()];
    };
    let Some(close) = pattern[open..].find('}').map(|offset| open + offset) else {
        return vec![pattern.to_string()];
    };
    let prefix = &pattern[..open];
    let suffix = &pattern[close + 1..];
    pattern[open + 1..close]
        .split(',')
        .flat_map(|alternative| expand_braces(&format!("{prefix}{alternative}{suffix}")))
        .collect()
}

/// Escapes one pattern character for a regular expression.
fn escape_reg_exp(char: char) -> String {
    if "\\^$.*+?()[]{}|/".contains(char) {
        format!("\\{char}")
    } else {
        char.to_string()
    }
}

/// Translates one expanded glob into a regular expression source string.
/// `**\/` matches zero or more directories, `*` and `?` never cross a `/`.
pub fn glob_to_regexp(pattern: &str) -> String {
    let chars: Vec<char> = pattern.chars().collect();
    let mut source = String::new();
    let mut index = 0usize;
    while index < chars.len() {
        let char = chars[index];
        if char == '*' {
            let is_double = chars.get(index + 1) == Some(&'*');
            if is_double {
                index += 1;
                if chars.get(index + 1) == Some(&'/') {
                    index += 1;
                    source.push_str("(?:.*/)?");
                } else {
                    source.push_str(".*");
                }
            } else {
                source.push_str("[^/]*");
            }
        } else if char == '?' {
            source.push_str("[^/]");
        } else {
            source.push_str(&escape_reg_exp(char));
        }
        index += 1;
    }
    format!("^{source}$")
}

/// True when the posix path `path` matches the glob `pattern`.
pub fn matches_glob(pattern: &str, path: &str) -> bool {
    compile_glob(pattern)(&to_posix(path))
}

fn compile_glob(pattern: &str) -> impl Fn(&str) -> bool {
    let negated = pattern.starts_with('!');
    let alternatives: Vec<_> = expand_braces(pattern.strip_prefix('!').unwrap_or(pattern))
        .iter()
        .filter_map(|one| SimpleRegex::new(&glob_to_regexp(one)))
        .collect();
    move |candidate| alternatives.iter().any(|regex| regex.is_match(candidate)) != negated
}

/// True when any pattern matches; negated patterns subtract from the set.
pub fn matches_any<S: AsRef<str>>(patterns: &[S], path: &str) -> bool {
    compile_patterns(patterns)(path)
}

pub(crate) fn compile_patterns<S: AsRef<str>>(patterns: &[S]) -> impl Fn(&str) -> bool {
    let rules: Vec<_> = patterns
        .iter()
        .map(|pattern| {
            let pattern = pattern.as_ref();
            let include = !pattern.starts_with('!');
            (
                include,
                compile_glob(pattern.strip_prefix('!').unwrap_or(pattern)),
            )
        })
        .collect();
    move |path| {
        let candidate = to_posix(path);
        let mut matched = false;
        for (include, matches) in &rules {
            if matches(&candidate) {
                matched = *include;
            }
        }
        matched
    }
}

/// Compiled directory-pruning predicate derived from positive `include` patterns.
///
/// Returns `true` when a directory at project-relative posix path `rel_dir` can contain
/// at least one file matching one of the patterns, allowing walks to skip unrelated
/// sibling trees before calling `readdir`.
pub(crate) struct DirPruner {
    patterns: Vec<Vec<SegmentMatcher>>,
}

enum SegmentMatcher {
    DoubleStar,
    Literal(String),
    Wildcard(SimpleRegex),
}

impl SegmentMatcher {
    fn from_segment(segment: &str) -> Self {
        if segment.contains("**") {
            Self::DoubleStar
        } else if !segment.contains('*') && !segment.contains('?') {
            Self::Literal(segment.to_string())
        } else {
            match SimpleRegex::new(&glob_to_regexp(segment)) {
                Some(regex) => Self::Wildcard(regex),
                None => Self::DoubleStar,
            }
        }
    }

    fn matches(&self, segment: &str) -> bool {
        match self {
            Self::DoubleStar => true,
            Self::Literal(expected) => expected == segment,
            Self::Wildcard(regex) => regex.is_match(segment),
        }
    }
}

impl DirPruner {
    /// Builds a pruner from positive (non-negated) glob patterns.
    pub(crate) fn new<S: AsRef<str>>(patterns: &[S]) -> Self {
        let mut compiled = Vec::new();
        for raw in patterns {
            let raw = raw.as_ref();
            if raw.starts_with('!') {
                continue;
            }
            for expanded in expand_braces(raw) {
                let normalized = to_posix(&expanded);
                let trimmed = normalized.strip_prefix("./").unwrap_or(&normalized);
                if trimmed.is_empty() {
                    continue;
                }
                let segments: Vec<SegmentMatcher> = trimmed
                    .split('/')
                    .map(SegmentMatcher::from_segment)
                    .collect();
                compiled.push(segments);
            }
        }
        Self { patterns: compiled }
    }

    /// True when the directory at project-relative posix path `rel_dir` may contain a match.
    pub(crate) fn should_enter(&self, rel_dir: &str) -> bool {
        let normalized = to_posix(rel_dir);
        let trimmed = normalized.strip_prefix("./").unwrap_or(&normalized);
        if trimmed.is_empty() || trimmed == "." {
            return true;
        }
        let dir_segs: Vec<&str> = trimmed.split('/').collect();
        self.patterns.iter().any(|pattern_segs| {
            for (index, dir_seg) in dir_segs.iter().enumerate() {
                let Some(p_seg) = pattern_segs.get(index) else {
                    return false;
                };
                if matches!(p_seg, SegmentMatcher::DoubleStar) {
                    return true;
                }
                if !p_seg.matches(dir_seg) {
                    return false;
                }
            }
            dir_segs.len() < pattern_segs.len()
        })
    }
}

/// A tiny backtracking matcher for the restricted regexp language
/// [`glob_to_regexp`] produces: literals, `.`, character classes `[^/]`,
/// `[^/]*`, `.*`, `(?:.*/)?` and anchors.
#[derive(Debug, Clone)]
pub struct SimpleRegex {
    nodes: Vec<Node>,
}

#[derive(Debug, Clone)]
enum Node {
    /// A literal character.
    Char(char),
    /// Any character.
    Any,
    /// Any character except `/`.
    NotSlash,
    /// Zero or more of any character.
    AnyStar,
    /// Zero or more characters that are not `/`.
    NotSlashStar,
    /// Zero or more directories, including none.
    OptionalDirs,
}

impl SimpleRegex {
    /// Parses the source string [`glob_to_regexp`] produced.
    pub fn new(source: &str) -> Option<Self> {
        let text = source.strip_prefix('^')?.strip_suffix('$')?;
        let chars: Vec<char> = text.chars().collect();
        let mut nodes = Vec::new();
        let mut index = 0usize;
        while index < chars.len() {
            match chars[index] {
                '\\' => {
                    index += 1;
                    nodes.push(Node::Char(*chars.get(index)?));
                }
                '.' => {
                    if chars.get(index + 1) == Some(&'*') {
                        nodes.push(Node::AnyStar);
                        index += 1;
                    } else {
                        nodes.push(Node::Any);
                    }
                }
                '[' => {
                    if chars.get(index + 1) == Some(&'^') && chars.get(index + 2) == Some(&'/') {
                        if chars.get(index + 3) == Some(&']') {
                            if chars.get(index + 4) == Some(&'*') {
                                nodes.push(Node::NotSlashStar);
                                index += 4;
                            } else {
                                nodes.push(Node::NotSlash);
                                index += 3;
                            }
                        } else {
                            return None;
                        }
                    } else {
                        return None;
                    }
                }
                '(' => {
                    let rest: String = chars[index..].iter().collect();
                    if rest.starts_with("(?:.*/)?") {
                        nodes.push(Node::OptionalDirs);
                        index += 8;
                        continue;
                    }
                    return None;
                }
                char => nodes.push(Node::Char(char)),
            }
            index += 1;
        }
        Some(Self { nodes })
    }

    /// True when the whole `text` matches.
    pub fn is_match(&self, text: &str) -> bool {
        let chars: Vec<char> = text.chars().collect();
        matches_from(&self.nodes, &chars, 0, 0)
    }
}

/// Backtracking matcher over a node list and an input.
fn matches_from(nodes: &[Node], input: &[char], node_index: usize, input_index: usize) -> bool {
    if node_index == nodes.len() {
        return input_index == input.len();
    }
    match &nodes[node_index] {
        Node::Char(expected) => {
            input.get(input_index) == Some(expected)
                && matches_from(nodes, input, node_index + 1, input_index + 1)
        }
        Node::Any => {
            input_index < input.len() && matches_from(nodes, input, node_index + 1, input_index + 1)
        }
        Node::NotSlash => {
            input.get(input_index).is_some_and(|char| *char != '/')
                && matches_from(nodes, input, node_index + 1, input_index + 1)
        }
        Node::AnyStar => {
            for next in input_index..=input.len() {
                if matches_from(nodes, input, node_index + 1, next) {
                    return true;
                }
            }
            false
        }
        Node::NotSlashStar => {
            let mut next = input_index;
            loop {
                if matches_from(nodes, input, node_index + 1, next) {
                    return true;
                }
                if input.get(next).is_some_and(|char| *char != '/') {
                    next += 1;
                } else {
                    return false;
                }
            }
        }
        Node::OptionalDirs => {
            if matches_from(nodes, input, node_index + 1, input_index) {
                return true;
            }
            let mut next = input_index;
            while next < input.len() {
                if input[next] == '/' && matches_from(nodes, input, node_index + 1, next + 1) {
                    return true;
                }
                next += 1;
            }
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn braces_expand() {
        assert_eq!(expand_braces("a/{b,c}.ts"), vec!["a/b.ts", "a/c.ts"]);
    }

    #[test]
    fn glob_star_does_not_cross_slash() {
        assert!(matches_glob("src/*.ts", "src/a.ts"));
        assert!(!matches_glob("src/*.ts", "src/nested/a.ts"));
        assert!(matches_glob("src/**/*.ts", "src/nested/a.ts"));
        assert!(matches_glob("src/**/*.ts", "src/a.ts"));
    }

    #[test]
    fn negated_patterns_subtract() {
        assert!(!matches_any(
            &["src/**/*.ts", "!src/skip/**"],
            "src/skip/a.ts"
        ));
        assert!(matches_any(
            &["src/**/*.ts", "!src/skip/**"],
            "src/keep/a.ts"
        ));
    }

    #[test]
    fn dir_pruner_skips_unrelated_prefixes_and_keeps_matching_ancestors() {
        let pruner = DirPruner::new(&[
            "packages/hoppscotch-common/src/**/*.{gql,vue,ts}",
            "packages/app-*/lib/*.ts",
        ]);
        assert!(pruner.should_enter("packages"));
        assert!(pruner.should_enter("packages/hoppscotch-common"));
        assert!(pruner.should_enter("packages/hoppscotch-common/src"));
        assert!(pruner.should_enter("packages/hoppscotch-common/src/deep/nested"));
        assert!(!pruner.should_enter("packages/hoppscotch-backend"));
        assert!(!pruner.should_enter("packages/hoppscotch-common/test"));
        assert!(pruner.should_enter("packages/app-web"));
        assert!(pruner.should_enter("packages/app-web/lib"));
        assert!(!pruner.should_enter("packages/app-web/lib/sub"));
        assert!(!pruner.should_enter("other"));
    }

    #[test]
    fn dir_pruner_handles_parent_traversal_prefixes() {
        let pruner = DirPruner::new(&["../shared/src/**/*.ts"]);
        assert!(pruner.should_enter(".."));
        assert!(pruner.should_enter("../shared"));
        assert!(pruner.should_enter("../shared/src"));
        assert!(pruner.should_enter("../shared/src/deep"));
        assert!(!pruner.should_enter("../other"));
        assert!(!pruner.should_enter("../shared/test"));
        assert!(!pruner.should_enter("src"));
    }
}
