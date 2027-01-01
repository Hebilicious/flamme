//! Operation-level diffing and cardinality regression analysis (`flamme diff` / `operations.diff`).
//!
//! Compares current compiled operations against base-revision operations (compiled in memory
//! from git merge-base or read from base `persisted.json`). Canonicalizes parsed ASTs so
//! whitespace/formatting edits produce zero diff, and pairs body-identical renames so route
//! file renames never cause false new-operation or cost regressions.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::cardinality::{DocumentCardinality, analyze_document_cardinality};
use crate::contract::ArtifactKind;
use crate::graphql::ast::{Definition, Document, OperationType};
use crate::graphql::{parse_document, print_document};
use crate::naming::compare_names;
use crate::schema::{SchemaIndex, SchemaIndexOptions, build_schema_index};

/// One operation supplied on either the base or current side of an operations diff.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffOperationInput {
    pub name: String,
    pub raw: String,
}

/// Threshold controlling when `operations.diff` returns a negative AcidCat verdict (`ok: false`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffFailOn {
    #[default]
    None,
    Regression,
    Unbounded,
    Removed,
    Any,
}

/// How the base revision's operations were obtained.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffBaseSource {
    Persisted,
    Compiled,
}

/// Request payload for `analyze_diff` (NAPI/WASI entry point).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationsDiffRequest {
    pub base_ref: String,
    pub merge_base: String,
    pub base_source: DiffBaseSource,
    pub base_schema_sdl: String,
    pub current_schema_sdl: String,
    pub base_operations: Vec<DiffOperationInput>,
    pub current_operations: Vec<DiffOperationInput>,
    #[serde(default)]
    pub fail_on: DiffFailOn,
    #[serde(default)]
    pub markdown: bool,
    #[serde(default)]
    pub client: Option<String>,
}

/// Change status of one operation in `operations.diff`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffOperationStatus {
    Added,
    Removed,
    Changed,
}

/// One added, removed, or changed operation reported by `operations.diff`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffOperationEntry {
    pub name: String,
    pub kind: ArtifactKind,
    pub status: DiffOperationStatus,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub before_cardinality: Option<DocumentCardinality>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub after_cardinality: Option<DocumentCardinality>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub regression: Option<String>,
}

/// Aggregate counts across an `operations.diff` run.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationsDiffSummary {
    pub added: usize,
    pub removed: usize,
    pub changed: usize,
    pub unchanged: usize,
    pub renamed: usize,
    pub regressions: usize,
    pub unbounded: usize,
}

/// Response payload returned by `analyze_diff`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationsDiffResponse {
    pub ok: bool,
    pub base_ref: String,
    pub merge_base: String,
    pub base_source: DiffBaseSource,
    pub fail_on: DiffFailOn,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub client: Option<String>,
    pub summary: OperationsDiffSummary,
    pub operations: Vec<DiffOperationEntry>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub markdown: Option<String>,
}

struct ParsedOp {
    name: String,
    kind: ArtifactKind,
    canonical_body: String,
    anonymous_body: String,
    cardinality: DocumentCardinality,
}

/// Compares `request.base_operations` against `request.current_operations`.
pub fn analyze_diff(request: &OperationsDiffRequest) -> Result<OperationsDiffResponse, String> {
    let opts = SchemaIndexOptions::default();
    let base_schema = build_schema_index(&request.base_schema_sdl, &opts, "<base-schema>")
        .map_err(|e| e.message)?;
    let current_schema = build_schema_index(&request.current_schema_sdl, &opts, "<current-schema>")
        .map_err(|e| e.message)?;

    let base_map = parse_operation_map(&base_schema, &request.base_operations)?;
    let current_map = parse_operation_map(&current_schema, &request.current_operations)?;

    let mut summary = OperationsDiffSummary::default();
    let mut entries: Vec<DiffOperationEntry> = Vec::new();
    let mut unmatched_base: Vec<&ParsedOp> = Vec::new();
    let mut unmatched_current: Vec<&ParsedOp> = Vec::new();

    for (name, cur_op) in &current_map {
        match base_map.get(name) {
            Some(base_op) => {
                if base_op.canonical_body == cur_op.canonical_body
                    && base_op.cardinality == cur_op.cardinality
                {
                    summary.unchanged += 1;
                    continue;
                }
                record_changed(base_op, cur_op, &mut summary, &mut entries);
            }
            None => unmatched_current.push(cur_op),
        }
    }

    for (name, base_op) in &base_map {
        if !current_map.contains_key(name) {
            unmatched_base.push(base_op);
        }
    }

    let mut base_by_anon: HashMap<&str, Vec<&ParsedOp>> = HashMap::new();
    for base_op in &unmatched_base {
        base_by_anon
            .entry(base_op.anonymous_body.as_str())
            .or_default()
            .push(*base_op);
    }

    let mut paired_base_names: HashSet<&str> = HashSet::new();
    let mut genuinely_added: Vec<&ParsedOp> = Vec::new();
    for cur_op in unmatched_current {
        let matched = base_by_anon
            .get_mut(cur_op.anonymous_body.as_str())
            .and_then(|bucket| {
                bucket
                    .iter()
                    .position(|candidate| candidate.kind == cur_op.kind)
                    .map(|idx| bucket.remove(idx))
            });
        if let Some(base_op) = matched {
            paired_base_names.insert(base_op.name.as_str());
            if base_op.cardinality == cur_op.cardinality {
                summary.renamed += 1;
            } else {
                record_changed(base_op, cur_op, &mut summary, &mut entries);
            }
        } else {
            genuinely_added.push(cur_op);
        }
    }

    for cur_op in genuinely_added {
        let regression = if cur_op.cardinality.unbounded_count > 0 {
            summary.unbounded += 1;
            Some("New operation selects an unbounded list.".to_string())
        } else {
            None
        };
        if regression.is_some() {
            summary.regressions += 1;
        }
        summary.added += 1;
        entries.push(DiffOperationEntry {
            name: cur_op.name.clone(),
            kind: cur_op.kind,
            status: DiffOperationStatus::Added,
            before_cardinality: None,
            after_cardinality: Some(cur_op.cardinality.clone()),
            regression,
        });
    }

    for base_op in unmatched_base {
        if paired_base_names.contains(base_op.name.as_str()) {
            continue;
        }
        summary.removed += 1;
        entries.push(DiffOperationEntry {
            name: base_op.name.clone(),
            kind: base_op.kind,
            status: DiffOperationStatus::Removed,
            before_cardinality: Some(base_op.cardinality.clone()),
            after_cardinality: None,
            regression: None,
        });
    }

    entries.sort_by(|a, b| compare_names(&a.name, &b.name));

    let failed = match request.fail_on {
        DiffFailOn::None => false,
        DiffFailOn::Regression => summary.regressions > 0,
        DiffFailOn::Unbounded => summary.unbounded > 0,
        DiffFailOn::Removed => summary.removed > 0,
        DiffFailOn::Any => summary.added > 0 || summary.removed > 0 || summary.changed > 0,
    };

    let markdown = request
        .markdown
        .then(|| render_markdown(request, &summary, &entries));

    Ok(OperationsDiffResponse {
        ok: !failed,
        base_ref: request.base_ref.clone(),
        merge_base: request.merge_base.clone(),
        base_source: request.base_source,
        fail_on: request.fail_on,
        client: request.client.clone(),
        summary,
        operations: entries,
        markdown,
    })
}

fn parse_operation_map(
    schema: &SchemaIndex,
    inputs: &[DiffOperationInput],
) -> Result<BTreeMap<String, ParsedOp>, String> {
    let mut map = BTreeMap::new();
    for input in inputs {
        let doc = parse_document(&input.raw).map_err(|err| {
            format!(
                "Cannot parse GraphQL operation \"{}\": {}",
                input.name, err.message
            )
        })?;
        let Some(kind) = operation_kind_of(&doc) else {
            continue;
        };
        let canonical_body = print_document(&doc);
        let anonymous_body = anonymous_canonical_body(&doc);
        let cardinality =
            analyze_document_cardinality(schema, &doc, Some(&input.name), &HashMap::new());
        map.insert(
            input.name.clone(),
            ParsedOp {
                name: input.name.clone(),
                kind,
                canonical_body,
                anonymous_body,
                cardinality,
            },
        );
    }
    Ok(map)
}

fn operation_kind_of(doc: &Document) -> Option<ArtifactKind> {
    for def in &doc.definitions {
        if let Definition::Operation(op) = def {
            return Some(match op.operation {
                OperationType::Query => ArtifactKind::Query,
                OperationType::Mutation => ArtifactKind::Mutation,
                OperationType::Subscription => ArtifactKind::Subscription,
            });
        }
    }
    None
}

fn anonymous_canonical_body(doc: &Document) -> String {
    let mut cloned = doc.clone();
    for def in &mut cloned.definitions {
        if let Definition::Operation(op) = def {
            op.name = None;
        }
    }
    print_document(&cloned)
}

fn record_changed(
    base_op: &ParsedOp,
    cur_op: &ParsedOp,
    summary: &mut OperationsDiffSummary,
    entries: &mut Vec<DiffOperationEntry>,
) {
    let regression = detect_regression(&base_op.cardinality, &cur_op.cardinality);
    if regression.is_some() {
        summary.regressions += 1;
    }
    if cur_op.cardinality.unbounded_count > 0 {
        summary.unbounded += 1;
    }
    summary.changed += 1;
    entries.push(DiffOperationEntry {
        name: cur_op.name.clone(),
        kind: cur_op.kind,
        status: DiffOperationStatus::Changed,
        before_cardinality: Some(base_op.cardinality.clone()),
        after_cardinality: Some(cur_op.cardinality.clone()),
        regression,
    });
}

fn detect_regression(before: &DocumentCardinality, after: &DocumentCardinality) -> Option<String> {
    if after.unbounded_count > before.unbounded_count {
        return Some(format!(
            "Unbounded list count increased from {} to {}.",
            before.unbounded_count, after.unbounded_count
        ));
    }
    if after.max_depth > before.max_depth {
        return Some(format!(
            "Nested list depth increased from {} to {}.",
            before.max_depth, after.max_depth
        ));
    }
    match (&before.worst_bound, &after.worst_bound) {
        (Some(before_b), Some(after_b)) => {
            if after_b.compare_cost(before_b) == std::cmp::Ordering::Greater {
                Some(format!(
                    "Worst list bound regressed from {} to {}.",
                    before_b.display_short(),
                    after_b.display_short()
                ))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn bound_label(card: Option<&DocumentCardinality>) -> String {
    match card.and_then(|c| c.worst_bound.as_ref()) {
        Some(bound) => bound.display_short(),
        None => "single".to_string(),
    }
}

fn render_markdown(
    request: &OperationsDiffRequest,
    summary: &OperationsDiffSummary,
    entries: &[DiffOperationEntry],
) -> String {
    let mut lines = Vec::new();
    let short_sha = &request.merge_base[..request.merge_base.len().min(8)];
    let source_label = match request.base_source {
        DiffBaseSource::Persisted => "persisted.json",
        DiffBaseSource::Compiled => "in-memory compile",
    };
    lines.push(format!(
        "### Flamme Operations Diff (`{}` @ `{}` via {})",
        request.base_ref, short_sha, source_label
    ));
    lines.push(String::new());
    lines.push(format!(
        "- Added: **{}** | Changed: **{}** | Removed: **{}** | Unchanged: **{}** | Renamed (ignored): **{}** | Cardinality regressions: **{}**",
        summary.added,
        summary.changed,
        summary.removed,
        summary.unchanged,
        summary.renamed,
        summary.regressions
    ));
    lines.push(String::new());
    if entries.is_empty() {
        lines.push("No operation changes detected.".to_string());
        return lines.join("\n");
    }
    lines.push("| Operation | Status | Before | After | Notes |".to_string());
    lines.push("| --- | --- | --- | --- | --- |".to_string());
    for entry in entries {
        let status = match entry.status {
            DiffOperationStatus::Added => "added",
            DiffOperationStatus::Removed => "removed",
            DiffOperationStatus::Changed => "changed",
        };
        let before = if entry.status == DiffOperationStatus::Added {
            "—".to_string()
        } else {
            bound_label(entry.before_cardinality.as_ref())
        };
        let after = if entry.status == DiffOperationStatus::Removed {
            "—".to_string()
        } else {
            bound_label(entry.after_cardinality.as_ref())
        };
        let note = entry.regression.as_deref().unwrap_or("—");
        lines.push(format!(
            "| `{}` | {} | `{}` | `{}` | {} |",
            entry.name, status, before, after, note
        ));
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const SDL: &str = r#"
type Query {
  items(limit: Int): [Item!]!
  allItems: [Item!]!
}
type Item {
  id: ID!
  name: String!
  subItems(limit: Int): [Item!]!
}
"#;

    fn run_diff(
        base: Vec<(&str, &str)>,
        current: Vec<(&str, &str)>,
        fail_on: DiffFailOn,
        markdown: bool,
    ) -> OperationsDiffResponse {
        analyze_diff(&OperationsDiffRequest {
            base_ref: "main".to_string(),
            merge_base: "abcdef1234567890".to_string(),
            base_source: DiffBaseSource::Compiled,
            base_schema_sdl: SDL.to_string(),
            current_schema_sdl: SDL.to_string(),
            base_operations: base
                .into_iter()
                .map(|(name, raw)| DiffOperationInput {
                    name: name.to_string(),
                    raw: raw.to_string(),
                })
                .collect(),
            current_operations: current
                .into_iter()
                .map(|(name, raw)| DiffOperationInput {
                    name: name.to_string(),
                    raw: raw.to_string(),
                })
                .collect(),
            fail_on,
            markdown,
            client: None,
        })
        .expect("diff")
    }

    #[test]
    fn ignores_whitespace_only_edits_and_pure_route_renames() {
        let resp = run_diff(
            vec![
                (
                    "ListItems",
                    "query ListItems { items(limit: 10) { id name } }",
                ),
                ("Route__old", "query Route__old { items(limit: 5) { id } }"),
            ],
            vec![
                (
                    "ListItems",
                    "query ListItems {\n  items(limit: 10) {\n    id\n    name\n  }\n}\n",
                ),
                ("Route__new", "query Route__new { items(limit: 5) { id } }"),
            ],
            DiffFailOn::Regression,
            true,
        );
        assert!(resp.ok);
        assert_eq!(resp.summary.unchanged, 1);
        assert_eq!(resp.summary.renamed, 1);
        assert_eq!(resp.summary.added, 0);
        assert_eq!(resp.summary.removed, 0);
        assert_eq!(resp.summary.changed, 0);
        assert_eq!(resp.summary.regressions, 0);
        assert!(resp.operations.is_empty());
        assert!(
            resp.markdown
                .as_deref()
                .is_some_and(|m| m.contains("No operation changes detected."))
        );
    }

    #[test]
    fn detects_cardinality_regressions_and_fails_on_regression_or_unbounded() {
        let resp = run_diff(
            vec![("ListItems", "query ListItems { items(limit: 10) { id } }")],
            vec![
                (
                    "ListItems",
                    "query ListItems { items(limit: 10) { id subItems(limit: 5) { id } } }",
                ),
                ("Danger", "query Danger { allItems { id } }"),
            ],
            DiffFailOn::Regression,
            true,
        );
        assert!(!resp.ok);
        assert_eq!(resp.summary.changed, 1);
        assert_eq!(resp.summary.added, 1);
        assert_eq!(resp.summary.regressions, 2);
        assert_eq!(resp.summary.unbounded, 1);
        let md = resp.markdown.expect("markdown");
        assert!(md.contains("| `ListItems` | changed | `literal(10)` | `literal(50)` |"));
        assert!(md.contains("| `Danger` | added | `—` | `unbounded` |"));
    }

    #[test]
    fn formatting_invariance_holds_across_whitespace_comments_and_commas() {
        let base_op = "query ListItems { items(limit: 10) { id name } }";
        let variants = [
            "query ListItems{items(limit:10){id name}}",
            "query ListItems {\n  items(limit: 10) {\n    id,\n    name,\n  }\n}\n",
            "# leading comment\nquery ListItems {\n  # field comment\n  items( limit : 10 ) { id, name }\n}\n",
            "query   ListItems\t{\r\n\titems(limit:   10)\r\n\t{\r\n\t\tid\r\n\t\tname\r\n\t}\r\n}",
        ];
        for variant in variants {
            let resp = run_diff(
                vec![("ListItems", base_op)],
                vec![("ListItems", variant)],
                DiffFailOn::Any,
                false,
            );
            assert!(
                resp.ok,
                "formatting variant should produce zero diff: {variant}"
            );
            assert_eq!(resp.summary.unchanged, 1);
            assert!(resp.operations.is_empty());
        }
    }

    #[test]
    fn rename_does_not_mask_schema_driven_cardinality_regression() {
        let base_sdl = "type Query { items: Item }\ntype Item { id: ID! }\n";
        let next_sdl = "type Query { items: [Item!]! }\ntype Item { id: ID! }\n";
        let resp = analyze_diff(&OperationsDiffRequest {
            base_ref: "main".to_string(),
            merge_base: "abcdef12".to_string(),
            base_source: DiffBaseSource::Compiled,
            base_schema_sdl: base_sdl.to_string(),
            current_schema_sdl: next_sdl.to_string(),
            base_operations: vec![DiffOperationInput {
                name: "Route__old".to_string(),
                raw: "query Route__old { items { id } }".to_string(),
            }],
            current_operations: vec![DiffOperationInput {
                name: "Route__new".to_string(),
                raw: "query Route__new { items { id } }".to_string(),
            }],
            fail_on: DiffFailOn::Regression,
            markdown: false,
            client: None,
        })
        .expect("diff");
        assert!(!resp.ok);
        assert_eq!(resp.summary.renamed, 0);
        assert_eq!(resp.summary.changed, 1);
        assert_eq!(resp.summary.regressions, 1);
    }
}
