//! Cursor analysis, schema-aware completion, hover docs, and go-to-definition.

use std::collections::HashMap;

use flamme_core::extract::GraphQLBlock;
use flamme_core::graphql::ast::{Loc, TypeDefinition, TypeSystemDefinition};
use flamme_core::offsets::{Offset, SourceText, column_at, line_at};
use flamme_core::schema::{SchemaField, SchemaIndex, SchemaTypeKind, type_ref_string};

use crate::docs::{DIRECTIVE_CATALOG, DirectiveLocation, SchemaMeta, lookup_directive};
use crate::protocol::{
    COMPLETION_KIND_ENUM_MEMBER, COMPLETION_KIND_FIELD, COMPLETION_KIND_KEYWORD,
    COMPLETION_KIND_REFERENCE, CompletionItem, CompletionList, Hover, INSERT_TEXT_FORMAT_PLAIN,
    INSERT_TEXT_FORMAT_SNIPPET, Location, MarkupContent, Position, Range, TextEdit,
};
use crate::uri::path_to_uri;

/// One indexed fragment definition across the workspace.
#[derive(Clone, Debug)]
pub struct FragmentIndexEntry {
    pub name: String,
    /// Target GraphQL type condition (`on <Type>`).
    pub type_condition: String,
    /// Document URI containing the fragment.
    pub uri: String,
    /// Project-relative posix path for display in hover cards.
    pub relative_path: String,
    /// Exact range of the fragment's name identifier.
    pub name_range: Range,
    /// Raw GraphQL definition text for hover previews.
    pub snippet: String,
}

/// Workspace context needed to serve completion, hover, and go-to-definition.
pub struct AnalysisContext<'a> {
    pub schema: &'a SchemaIndex,
    /// Descriptions, SDL locations, and root types extracted from the schema AST.
    pub schema_meta: &'a SchemaMeta,
    /// Schema SDL source text, for mapping SDL `Loc`s to LSP ranges.
    pub schema_source: &'a SourceText,
    /// Schema SDL line index.
    pub schema_lines: &'a [Offset],
    /// Schema file URI when backed by a real file on disk.
    pub schema_uri: Option<&'a str>,
    /// Workspace fragment definitions keyed by fragment name.
    pub fragments: &'a HashMap<String, FragmentIndexEntry>,
    /// True when the editor advertised LSP completion snippet support.
    pub snippet_support: bool,
}

/// Converts a zero-based LSP UTF-16 `Position` to a UTF-16 offset in `text`.
pub fn position_to_offset(text: &SourceText, line_index: &[Offset], position: Position) -> Offset {
    let line = position.line as usize;
    let line_start = line_index
        .get(line)
        .copied()
        .unwrap_or_else(|| line_index.last().copied().unwrap_or(0));
    let next_line_start = line_index
        .get(line + 1)
        .copied()
        .unwrap_or(text.utf16_len());
    (line_start + position.character)
        .min(next_line_start)
        .min(text.utf16_len())
}

/// Converts a UTF-16 offset in a source file into a zero-based LSP `Position`.
pub fn offset_to_position(line_index: &[Offset], utf16_len: u32, offset: Offset) -> Position {
    let clamped = offset.min(utf16_len);
    Position {
        line: line_at(line_index, clamped).saturating_sub(1),
        character: column_at(line_index, clamped).saturating_sub(1),
    }
}

/// Converts a half-open UTF-16 offset span `[start, end)` into an LSP `Range`.
pub fn offsets_to_range(
    line_index: &[Offset],
    utf16_len: u32,
    start: Offset,
    end: Offset,
) -> Range {
    Range {
        start: offset_to_position(line_index, utf16_len, start),
        end: offset_to_position(line_index, utf16_len, end.max(start)),
    }
}

/// Applies one LSP `didChange` edit (full replacement or incremental range) to `text`.
pub fn apply_text_change(text: &str, range: Option<Range>, replacement: &str) -> String {
    let Some(range) = range else {
        return replacement.to_string();
    };
    let source = SourceText::new(text);
    let line_index = source.build_line_index();
    let start_u16 = position_to_offset(&source, &line_index, range.start);
    let end_u16 = position_to_offset(&source, &line_index, range.end).max(start_u16);
    let start_byte = source.to_byte(start_u16);
    let end_byte = source.to_byte(end_u16).max(start_byte);
    let mut updated =
        String::with_capacity(text.len() - (end_byte - start_byte) + replacement.len());
    updated.push_str(&text[..start_byte]);
    updated.push_str(replacement);
    updated.push_str(&text[end_byte..]);
    updated
}

/// Maps an absolute UTF-16 file offset into a block-local UTF-16 offset when inside `block`.
pub fn file_offset_to_block_offset(block: &GraphQLBlock, file_offset: Offset) -> Option<Offset> {
    if file_offset < block.start || file_offset > block.end {
        return None;
    }
    let idx = block
        .source_offsets
        .partition_point(|&entry| entry <= file_offset);
    let local = idx
        .saturating_sub(1)
        .min(block.source_offsets.len().saturating_sub(1));
    Some(local as Offset)
}

/// Maps a block-local UTF-16 offset back to an absolute UTF-16 file offset.
pub fn block_offset_to_file_offset(block: &GraphQLBlock, block_offset: Offset) -> Offset {
    let idx = (block_offset as usize).min(block.source_offsets.len().saturating_sub(1));
    block
        .source_offsets
        .get(idx)
        .copied()
        .unwrap_or(block.start)
}

/// Token kind produced by the tolerant GraphQL scanner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TokenKind {
    Name,
    At,
    Spread,
    LBrace,
    RBrace,
    LParen,
    RParen,
    Colon,
    Other,
}

/// One token in a GraphQL block with UTF-16 start/end offsets.
#[derive(Clone, Debug)]
struct Token {
    kind: TokenKind,
    text: String,
    start: Offset,
    end: Offset,
}

/// Lexes a GraphQL block tolerantly without failing on incomplete input.
fn tokenize_graphql(text: &str) -> Vec<Token> {
    let source = SourceText::new(text);
    let bytes = text.as_bytes();
    let len = bytes.len();
    let mut tokens = Vec::new();
    let mut i = 0usize;

    while i < len {
        let b = bytes[i];
        if matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b',') {
            i += 1;
            continue;
        }
        if b == b'#' {
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        let start_byte = i;
        if b == b'.' && i + 2 < len && bytes[i + 1] == b'.' && bytes[i + 2] == b'.' {
            i += 3;
            tokens.push(Token {
                kind: TokenKind::Spread,
                text: "...".to_string(),
                start: source.to_utf16(start_byte),
                end: source.to_utf16(i),
            });
            continue;
        }
        if b == b'"' {
            if i + 2 < len && bytes[i + 1] == b'"' && bytes[i + 2] == b'"' {
                i += 3;
                while i + 2 < len {
                    if bytes[i] == b'\\' && i + 3 < len {
                        i += 2;
                        continue;
                    }
                    if bytes[i] == b'"' && bytes[i + 1] == b'"' && bytes[i + 2] == b'"' {
                        i += 3;
                        break;
                    }
                    i += 1;
                }
                i = i.min(len);
            } else {
                i += 1;
                while i < len {
                    if bytes[i] == b'\\' && i + 1 < len {
                        i += 2;
                        continue;
                    }
                    if bytes[i] == b'"' || bytes[i] == b'\n' {
                        if bytes[i] == b'"' {
                            i += 1;
                        }
                        break;
                    }
                    i += 1;
                }
            }
            tokens.push(Token {
                kind: TokenKind::Other,
                text: text[start_byte..i].to_string(),
                start: source.to_utf16(start_byte),
                end: source.to_utf16(i),
            });
            continue;
        }
        if b.is_ascii_alphabetic() || b == b'_' {
            i += 1;
            while i < len && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            tokens.push(Token {
                kind: TokenKind::Name,
                text: text[start_byte..i].to_string(),
                start: source.to_utf16(start_byte),
                end: source.to_utf16(i),
            });
            continue;
        }
        let ch = text[i..].chars().next().unwrap_or(' ');
        i += ch.len_utf8();
        let kind = match ch {
            '@' => TokenKind::At,
            '{' => TokenKind::LBrace,
            '}' => TokenKind::RBrace,
            '(' => TokenKind::LParen,
            ')' => TokenKind::RParen,
            ':' => TokenKind::Colon,
            _ => TokenKind::Other,
        };
        tokens.push(Token {
            kind,
            text: ch.to_string(),
            start: source.to_utf16(start_byte),
            end: source.to_utf16(i),
        });
    }

    tokens
}

/// Active header before a `{` opens a selection set.
#[derive(Clone, Debug)]
enum PendingHeader {
    None,
    Operation {
        kind: DirectiveLocation,
        root_type: String,
    },
    FragmentDef {
        type_condition: Option<String>,
        saw_on: bool,
    },
    Field {
        name: String,
    },
    InlineFragment {
        type_condition: Option<String>,
        saw_on: bool,
    },
    FragmentSpread,
}

#[derive(Clone, Debug)]
enum ParenFrame {
    Directive { name: String },
    Variables,
    Other,
}

/// Context computed by scanning tokens up to an offset.
#[derive(Clone, Debug)]
struct CursorState {
    brace_stack: Vec<Option<String>>,
    paren_stack: Vec<ParenFrame>,
    pending: PendingHeader,
}

impl CursorState {
    fn current_type(&self) -> Option<&str> {
        self.brace_stack.last().and_then(|ty| ty.as_deref())
    }
}

/// Advances a cursor state machine across `tokens[..limit]`.
fn compute_state(
    tokens: &[Token],
    limit: usize,
    schema: &SchemaIndex,
    schema_meta: &SchemaMeta,
) -> CursorState {
    let mut brace_stack: Vec<Option<String>> = Vec::new();
    let mut paren_stack: Vec<ParenFrame> = Vec::new();
    let mut pending = PendingHeader::None;
    let mut i = 0usize;

    while i < limit {
        let token = &tokens[i];
        match token.kind {
            TokenKind::LBrace if paren_stack.is_empty() => {
                let next_type = match &pending {
                    PendingHeader::Operation { root_type, .. } => Some(root_type.clone()),
                    PendingHeader::FragmentDef { type_condition, .. } => type_condition.clone(),
                    PendingHeader::InlineFragment { type_condition, .. } => type_condition
                        .clone()
                        .or_else(|| brace_stack.last().cloned().flatten()),
                    PendingHeader::Field { name } => brace_stack
                        .last()
                        .and_then(|parent| parent.as_deref())
                        .and_then(|parent| schema.field_type(parent, name))
                        .map(|ty| ty.named_type().name.value.clone()),
                    PendingHeader::None | PendingHeader::FragmentSpread => brace_stack
                        .is_empty()
                        .then(|| schema_meta.query_type.clone()),
                };
                brace_stack.push(next_type);
                pending = PendingHeader::None;
            }
            TokenKind::RBrace if paren_stack.is_empty() => {
                brace_stack.pop();
                pending = PendingHeader::None;
            }
            TokenKind::LParen => {
                let frame = if i >= 2
                    && tokens[i - 2].kind == TokenKind::At
                    && tokens[i - 1].kind == TokenKind::Name
                {
                    ParenFrame::Directive {
                        name: tokens[i - 1].text.clone(),
                    }
                } else if matches!(
                    pending,
                    PendingHeader::Operation { .. } | PendingHeader::FragmentDef { .. }
                ) {
                    ParenFrame::Variables
                } else {
                    ParenFrame::Other
                };
                paren_stack.push(frame);
            }
            TokenKind::RParen => {
                paren_stack.pop();
            }
            TokenKind::Spread if paren_stack.is_empty() => {
                if i + 1 < limit
                    && tokens[i + 1].kind == TokenKind::Name
                    && tokens[i + 1].text == "on"
                {
                    pending = PendingHeader::InlineFragment {
                        type_condition: None,
                        saw_on: true,
                    };
                    i += 2;
                    continue;
                }
                if i + 1 < limit && tokens[i + 1].kind == TokenKind::Name {
                    pending = PendingHeader::FragmentSpread;
                    i += 2;
                    continue;
                }
                pending = PendingHeader::InlineFragment {
                    type_condition: None,
                    saw_on: false,
                };
            }
            TokenKind::At if paren_stack.is_empty() => {
                if i + 1 < limit && tokens[i + 1].kind == TokenKind::Name {
                    i += 2;
                    continue;
                }
            }
            TokenKind::Name if paren_stack.is_empty() => {
                if brace_stack.is_empty() {
                    match &mut pending {
                        PendingHeader::None => match token.text.as_str() {
                            "query" => {
                                pending = PendingHeader::Operation {
                                    kind: DirectiveLocation::Query,
                                    root_type: schema_meta.query_type.clone(),
                                };
                            }
                            "mutation" => {
                                pending = PendingHeader::Operation {
                                    kind: DirectiveLocation::Mutation,
                                    root_type: schema_meta
                                        .mutation_type
                                        .clone()
                                        .unwrap_or_else(|| "Mutation".to_string()),
                                };
                            }
                            "subscription" => {
                                pending = PendingHeader::Operation {
                                    kind: DirectiveLocation::Subscription,
                                    root_type: schema_meta
                                        .subscription_type
                                        .clone()
                                        .unwrap_or_else(|| "Subscription".to_string()),
                                };
                            }
                            "fragment" => {
                                pending = PendingHeader::FragmentDef {
                                    type_condition: None,
                                    saw_on: false,
                                };
                            }
                            _ => {}
                        },
                        PendingHeader::FragmentDef {
                            type_condition,
                            saw_on,
                        } => {
                            if token.text == "on" {
                                *saw_on = true;
                            } else if *saw_on && type_condition.is_none() {
                                *type_condition = Some(token.text.clone());
                            }
                        }
                        _ => {}
                    }
                } else {
                    match &mut pending {
                        PendingHeader::InlineFragment {
                            type_condition,
                            saw_on,
                        } => {
                            if token.text == "on" && !*saw_on {
                                *saw_on = true;
                            } else if *saw_on && type_condition.is_none() {
                                *type_condition = Some(token.text.clone());
                            } else {
                                pending = PendingHeader::Field {
                                    name: token.text.clone(),
                                };
                            }
                        }
                        _ => {
                            if i + 1 < limit && tokens[i + 1].kind == TokenKind::Colon {
                                i += 2;
                                continue;
                            }
                            pending = PendingHeader::Field {
                                name: token.text.clone(),
                            };
                        }
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }

    CursorState {
        brace_stack,
        paren_stack,
        pending,
    }
}

/// Infers the active directive location from the pending header right before `@`.
fn directive_location_for(state: &CursorState) -> DirectiveLocation {
    if matches!(state.paren_stack.last(), Some(ParenFrame::Variables)) {
        return DirectiveLocation::VariableDefinition;
    }
    match &state.pending {
        PendingHeader::Operation { kind, .. } => *kind,
        PendingHeader::FragmentDef { .. } => DirectiveLocation::FragmentDefinition,
        PendingHeader::FragmentSpread => DirectiveLocation::FragmentSpread,
        PendingHeader::InlineFragment { .. } => DirectiveLocation::InlineFragment,
        PendingHeader::Field { .. } => DirectiveLocation::Field,
        PendingHeader::None => {
            if state.brace_stack.is_empty() {
                DirectiveLocation::Query
            } else {
                DirectiveLocation::Field
            }
        }
    }
}

/// Computes LSP completions at `position` inside `file_text`.
pub fn complete(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<CompletionList> {
    let source = SourceText::new(file_text);
    let line_index = source.build_line_index();
    let file_offset = position_to_offset(&source, &line_index, position);

    let block = blocks
        .iter()
        .find(|block| file_offset_to_block_offset(block, file_offset).is_some())?;
    let local_offset = file_offset_to_block_offset(block, file_offset)?;
    let tokens = tokenize_graphql(&block.text);

    let (limit, prefix) = split_at_cursor(&tokens, local_offset);
    let state = compute_state(&tokens, limit, ctx.schema, ctx.schema_meta);

    if limit >= 1 && tokens[limit - 1].kind == TokenKind::At {
        let at_start_file = block_offset_to_file_offset(block, tokens[limit - 1].start);
        let replace_range =
            offsets_to_range(&line_index, source.utf16_len(), at_start_file, file_offset);
        let location = directive_location_for(&state);
        return Some(complete_directives(location, &prefix, replace_range, ctx));
    }

    if let Some(ParenFrame::Directive { name }) = state.paren_stack.last() {
        let after_colon = limit >= 2
            && tokens[limit - 1].kind == TokenKind::Colon
            && tokens[limit - 2].kind == TokenKind::Name;
        if after_colon {
            return Some(complete_directive_arg_values(
                name,
                &tokens[limit - 2].text,
                &prefix,
            ));
        }
        return Some(CompletionList {
            is_incomplete: false,
            items: Vec::new(),
        });
    }

    if !state.paren_stack.is_empty() {
        return Some(CompletionList {
            is_incomplete: false,
            items: Vec::new(),
        });
    }

    if limit >= 1 && tokens[limit - 1].kind == TokenKind::Spread {
        let parent_type = state.current_type().unwrap_or(&ctx.schema_meta.query_type);
        return Some(complete_fragment_spreads(parent_type, &prefix, ctx));
    }

    let parent_type = state.current_type()?;
    Some(complete_fields(parent_type, &prefix, ctx))
}

/// Splits `tokens` at `cursor`, returning `(tokens_before_cursor, typed_prefix)`.
fn split_at_cursor(tokens: &[Token], cursor: Offset) -> (usize, String) {
    let mut index = 0usize;
    while index < tokens.len() && tokens[index].end < cursor {
        index += 1;
    }
    if index < tokens.len() {
        let tok = &tokens[index];
        if tok.kind == TokenKind::Name && tok.start <= cursor && cursor <= tok.end {
            let cut = (cursor - tok.start) as usize;
            let prefix: String = tok.text.chars().take(cut).collect();
            return (index, prefix);
        }
        if tok.start == cursor {
            return (index, String::new());
        }
        if tok.end == cursor {
            return (index + 1, String::new());
        }
    }
    (index, String::new())
}

/// Case-insensitive prefix match helper.
fn matches_prefix(candidate: &str, prefix: &str) -> bool {
    prefix.is_empty()
        || candidate
            .to_ascii_lowercase()
            .starts_with(&prefix.to_ascii_lowercase())
}

/// Formats a field's arguments as `(a: Int!, b: String)` or empty string.
fn format_field_args(field: &SchemaField) -> String {
    if field.arguments.is_empty() {
        return String::new();
    }
    let rendered: Vec<String> = field
        .arguments
        .iter()
        .map(|arg| format!("{}: {}", arg.name, type_ref_string(&arg.type_node)))
        .collect();
    format!("({})", rendered.join(", "))
}

fn complete_fields(parent_type: &str, prefix: &str, ctx: &AnalysisContext<'_>) -> CompletionList {
    let mut items = Vec::new();
    let type_meta = ctx.schema_meta.types.get(parent_type);
    let key_fields = ctx.schema.key_fields_for_type(parent_type);

    if let Some(schema_type) = ctx.schema.named_type(parent_type) {
        if matches!(
            schema_type.kind,
            SchemaTypeKind::Object | SchemaTypeKind::Interface
        ) {
            for field in &schema_type.fields {
                if !matches_prefix(&field.name, prefix) {
                    continue;
                }
                let field_meta = type_meta.and_then(|meta| meta.fields.get(&field.name));
                let args = format_field_args(field);
                let return_type = type_ref_string(&field.type_node);
                let mut doc = format!(
                    "```graphql\n{parent_type}.{}{args}: {return_type}\n```",
                    field.name
                );
                if key_fields.iter().any(|key| key == &field.name) {
                    doc.push_str("\n\n*Flamme cache key field*");
                }
                if let Some(description) = field_meta.and_then(|meta| meta.description.as_deref()) {
                    doc.push_str(&format!("\n\n{description}"));
                }
                if let Some(reason) = field_meta.and_then(|meta| meta.deprecation_reason.as_deref())
                {
                    doc.push_str(&format!("\n\n**Deprecated:** {reason}"));
                }
                let mut item =
                    CompletionItem::plain(&field.name, COMPLETION_KIND_FIELD, return_type);
                item.documentation = Some(MarkupContent::markdown(doc));
                item.deprecated =
                    field_meta.and_then(|meta| meta.deprecation_reason.as_ref().map(|_| true));
                item.sort_text = Some(format!("0_{}", field.name));
                items.push(item);
            }
        }
    }

    if matches_prefix("__typename", prefix) {
        let mut item = CompletionItem::plain("__typename", COMPLETION_KIND_FIELD, "String!");
        item.documentation = Some(MarkupContent::markdown(
            "```graphql\n__typename: String!\n```\n\nThe runtime GraphQL object type name.",
        ));
        item.sort_text = Some("9___typename".to_string());
        items.push(item);
    }

    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes Flamme and standard GraphQL directives valid at `location`.
fn complete_directives(
    location: DirectiveLocation,
    prefix: &str,
    replace_range: Range,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    for entry in DIRECTIVE_CATALOG {
        if !entry.locations.contains(&location) || !matches_prefix(entry.name, prefix) {
            continue;
        }
        let use_snippet = ctx.snippet_support && entry.is_snippet;
        let insert_body = if use_snippet {
            entry.snippet
        } else {
            entry.name
        };
        let format = if use_snippet {
            INSERT_TEXT_FORMAT_SNIPPET
        } else {
            INSERT_TEXT_FORMAT_PLAIN
        };
        items.push(CompletionItem {
            label: format!("@{}", entry.name),
            kind: Some(COMPLETION_KIND_KEYWORD),
            detail: Some(entry.detail.to_string()),
            documentation: Some(MarkupContent::markdown(entry.markdown())),
            insert_text: Some(insert_body.to_string()),
            insert_text_format: Some(format),
            text_edit: Some(TextEdit {
                range: replace_range,
                new_text: format!("@{insert_body}"),
            }),
            sort_text: Some(format!("0_{}", entry.name)),
            ..CompletionItem::default()
        });
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes enum or boolean values for a directive argument.
fn complete_directive_arg_values(directive: &str, argument: &str, prefix: &str) -> CompletionList {
    let mut items = Vec::new();
    if let Some(doc) = lookup_directive(directive) {
        if let Some(arg) = doc.arguments.iter().find(|entry| entry.name == argument) {
            if !arg.enum_values.is_empty() {
                for value in arg.enum_values {
                    if matches_prefix(value, prefix) {
                        items.push(CompletionItem::plain(
                            *value,
                            COMPLETION_KIND_ENUM_MEMBER,
                            arg.type_str,
                        ));
                    }
                }
            } else if arg.type_str.starts_with("Boolean") {
                for value in ["true", "false"] {
                    if matches_prefix(value, prefix) {
                        items.push(CompletionItem::plain(
                            value,
                            COMPLETION_KIND_KEYWORD,
                            "Boolean",
                        ));
                    }
                }
            }
        }
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// True when a fragment on `fragment_type` may be spread inside `parent_type`.
fn types_overlap(schema: &SchemaIndex, parent_type: &str, fragment_type: &str) -> bool {
    if parent_type == fragment_type {
        return true;
    }
    let parent_possible = schema.possible_types_of(parent_type);
    let frag_possible = schema.possible_types_of(fragment_type);
    !parent_possible.is_empty()
        && !frag_possible.is_empty()
        && parent_possible
            .iter()
            .any(|candidate| frag_possible.contains(candidate))
}

/// Completes compatible workspace fragments after `...`.
fn complete_fragment_spreads(
    parent_type: &str,
    prefix: &str,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    let mut fragments: Vec<&FragmentIndexEntry> = ctx.fragments.values().collect();
    fragments.sort_by(|a, b| a.name.cmp(&b.name));

    for fragment in fragments {
        if !matches_prefix(&fragment.name, prefix)
            || !types_overlap(ctx.schema, parent_type, &fragment.type_condition)
        {
            continue;
        }
        let doc = format!(
            "```graphql\n{}\n```\n\nDefined in `{}`",
            fragment.snippet, fragment.relative_path
        );
        let mut item = CompletionItem::plain(
            &fragment.name,
            COMPLETION_KIND_REFERENCE,
            format!("fragment on {}", fragment.type_condition),
        );
        item.documentation = Some(MarkupContent::markdown(doc));
        item.sort_text = Some(format!("0_{}", fragment.name));
        items.push(item);
    }

    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Resolved symbol under the cursor for hover, go-to-definition, and references.
enum SymbolAtCursor {
    Directive {
        name: String,
        range: Range,
    },
    FragmentDef {
        name: String,
    },
    FragmentSpread {
        name: String,
        range: Range,
    },
    TypeName {
        name: String,
    },
    Field {
        parent_type: String,
        name: String,
        range: Range,
    },
}

/// Resolved target for `textDocument/references`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReferenceTarget {
    /// A named GraphQL fragment (`fragment Foo on Bar` or `...Foo`).
    Fragment { name: String },
    /// A schema member coordinate (`Type.field`, `Input.field`, `Enum.VALUE`).
    SchemaMember { parent_type: String, name: String },
    /// A schema type name (`Species`, `Node`, `FilterInput`, `Status`, `SearchResult`, etc.).
    SchemaType { name: String },
}

fn symbol_at_cursor(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<SymbolAtCursor> {
    let source = SourceText::new(file_text);
    let line_index = source.build_line_index();
    let file_offset = position_to_offset(&source, &line_index, position);

    let block = blocks
        .iter()
        .find(|block| file_offset_to_block_offset(block, file_offset).is_some())?;
    let local_offset = file_offset_to_block_offset(block, file_offset)?;
    let tokens = tokenize_graphql(&block.text);

    let token_idx = tokens.iter().position(|tok| {
        tok.kind == TokenKind::Name && tok.start <= local_offset && local_offset <= tok.end
    })?;
    let token = &tokens[token_idx];
    let range_start = block_offset_to_file_offset(block, token.start);
    let range_end = block_offset_to_file_offset(block, token.end);
    let range = offsets_to_range(&line_index, source.utf16_len(), range_start, range_end);

    if token_idx >= 1 && tokens[token_idx - 1].kind == TokenKind::At {
        let at_start = block_offset_to_file_offset(block, tokens[token_idx - 1].start);
        let dir_range = offsets_to_range(&line_index, source.utf16_len(), at_start, range_end);
        return Some(SymbolAtCursor::Directive {
            name: token.text.clone(),
            range: dir_range,
        });
    }

    if token_idx >= 1 && tokens[token_idx - 1].kind == TokenKind::Spread && token.text != "on" {
        return Some(SymbolAtCursor::FragmentSpread {
            name: token.text.clone(),
            range,
        });
    }

    let state = compute_state(&tokens, token_idx, ctx.schema, ctx.schema_meta);

    if state.brace_stack.is_empty()
        && state.paren_stack.is_empty()
        && token_idx >= 1
        && tokens[token_idx - 1].kind == TokenKind::Name
        && tokens[token_idx - 1].text == "fragment"
    {
        return Some(SymbolAtCursor::FragmentDef {
            name: token.text.clone(),
        });
    }

    if state.paren_stack.is_empty()
        && token_idx >= 1
        && tokens[token_idx - 1].kind == TokenKind::Name
        && tokens[token_idx - 1].text == "on"
        && matches!(
            state.pending,
            PendingHeader::FragmentDef { saw_on: true, .. }
                | PendingHeader::InlineFragment { saw_on: true, .. }
        )
    {
        return Some(SymbolAtCursor::TypeName {
            name: token.text.clone(),
        });
    }

    if matches!(state.paren_stack.last(), Some(ParenFrame::Variables))
        && token_idx >= 1
        && (tokens[token_idx - 1].kind == TokenKind::Colon
            || (tokens[token_idx - 1].kind == TokenKind::Other
                && tokens[token_idx - 1].text == "["))
    {
        return Some(SymbolAtCursor::TypeName {
            name: token.text.clone(),
        });
    }

    if !state.paren_stack.is_empty() {
        return None;
    }

    if let Some(parent_type) = state.current_type() {
        let is_alias =
            token_idx + 1 < tokens.len() && tokens[token_idx + 1].kind == TokenKind::Colon;
        if !is_alias {
            return Some(SymbolAtCursor::Field {
                parent_type: parent_type.to_string(),
                name: token.text.clone(),
                range,
            });
        }
    }

    None
}

/// Resolves the symbol target for `textDocument/references` in an executable source file.
pub fn reference_target_at_cursor(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<ReferenceTarget> {
    match symbol_at_cursor(file_text, blocks, position, ctx)? {
        SymbolAtCursor::FragmentDef { name } | SymbolAtCursor::FragmentSpread { name, .. } => {
            Some(ReferenceTarget::Fragment { name })
        }
        SymbolAtCursor::Field {
            parent_type, name, ..
        } => {
            if name.starts_with("__") {
                return None;
            }
            ctx.schema.field_type(&parent_type, &name)?;
            Some(ReferenceTarget::SchemaMember { parent_type, name })
        }
        SymbolAtCursor::TypeName { name } => {
            ctx.schema.named_type(&name)?;
            Some(ReferenceTarget::SchemaType { name })
        }
        SymbolAtCursor::Directive { .. } => None,
    }
}

fn loc_contains(loc: Option<Loc>, offset: Offset) -> bool {
    loc.is_some_and(|span| span.start <= offset && offset <= span.end)
}

/// Resolves the symbol target for `textDocument/references` inside the schema SDL file.
pub fn schema_reference_target_at_cursor(
    schema_source: &SourceText,
    schema_lines: &[Offset],
    schema: &SchemaIndex,
    position: Position,
) -> Option<ReferenceTarget> {
    let offset = position_to_offset(schema_source, schema_lines, position);
    let user_sdl_len = schema_source.utf16_len();

    for def in &schema.document.definitions {
        let TypeSystemDefinition::Type(type_def) = def else {
            continue;
        };
        if let Some(loc) = type_def.loc() {
            if loc.start >= user_sdl_len {
                continue;
            }
        }
        match type_def {
            TypeDefinition::Object(node) => {
                if loc_contains(node.name.loc, offset) {
                    return Some(ReferenceTarget::SchemaType {
                        name: node.name.value.clone(),
                    });
                }
                for iface in &node.interfaces {
                    if loc_contains(iface.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaType {
                            name: iface.name.value.clone(),
                        });
                    }
                }
                for field in &node.fields {
                    if loc_contains(field.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaMember {
                            parent_type: node.name.value.clone(),
                            name: field.name.value.clone(),
                        });
                    }
                    let ret = field.type_node.named_type();
                    if loc_contains(ret.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaType {
                            name: ret.name.value.clone(),
                        });
                    }
                    for arg in &field.arguments {
                        let arg_ty = arg.type_node.named_type();
                        if loc_contains(arg_ty.name.loc, offset) {
                            return Some(ReferenceTarget::SchemaType {
                                name: arg_ty.name.value.clone(),
                            });
                        }
                    }
                }
            }
            TypeDefinition::Interface(node) => {
                if loc_contains(node.name.loc, offset) {
                    return Some(ReferenceTarget::SchemaType {
                        name: node.name.value.clone(),
                    });
                }
                for iface in &node.interfaces {
                    if loc_contains(iface.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaType {
                            name: iface.name.value.clone(),
                        });
                    }
                }
                for field in &node.fields {
                    if loc_contains(field.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaMember {
                            parent_type: node.name.value.clone(),
                            name: field.name.value.clone(),
                        });
                    }
                    let ret = field.type_node.named_type();
                    if loc_contains(ret.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaType {
                            name: ret.name.value.clone(),
                        });
                    }
                    for arg in &field.arguments {
                        let arg_ty = arg.type_node.named_type();
                        if loc_contains(arg_ty.name.loc, offset) {
                            return Some(ReferenceTarget::SchemaType {
                                name: arg_ty.name.value.clone(),
                            });
                        }
                    }
                }
            }
            TypeDefinition::InputObject(node) => {
                if loc_contains(node.name.loc, offset) {
                    return Some(ReferenceTarget::SchemaType {
                        name: node.name.value.clone(),
                    });
                }
                for field in &node.fields {
                    if loc_contains(field.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaMember {
                            parent_type: node.name.value.clone(),
                            name: field.name.value.clone(),
                        });
                    }
                    let field_ty = field.type_node.named_type();
                    if loc_contains(field_ty.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaType {
                            name: field_ty.name.value.clone(),
                        });
                    }
                }
            }
            TypeDefinition::Enum(node) => {
                if loc_contains(node.name.loc, offset) {
                    return Some(ReferenceTarget::SchemaType {
                        name: node.name.value.clone(),
                    });
                }
                for val in &node.values {
                    if loc_contains(val.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaMember {
                            parent_type: node.name.value.clone(),
                            name: val.name.value.clone(),
                        });
                    }
                }
            }
            TypeDefinition::Union(node) => {
                if loc_contains(node.name.loc, offset) {
                    return Some(ReferenceTarget::SchemaType {
                        name: node.name.value.clone(),
                    });
                }
                for member in &node.types {
                    if loc_contains(member.name.loc, offset) {
                        return Some(ReferenceTarget::SchemaType {
                            name: member.name.value.clone(),
                        });
                    }
                }
            }
            TypeDefinition::Scalar(node) => {
                if loc_contains(node.name.loc, offset) {
                    return Some(ReferenceTarget::SchemaType {
                        name: node.name.value.clone(),
                    });
                }
            }
        }
    }

    None
}

/// Collects every non-declaration reference to `type_name` inside the user's schema SDL.
pub fn schema_type_usage_locs(
    schema: &SchemaIndex,
    user_sdl_len: Offset,
    type_name: &str,
) -> Vec<Loc> {
    let mut locs = Vec::new();
    for def in &schema.document.definitions {
        match def {
            TypeSystemDefinition::Schema(schema_def) => {
                if schema_def.loc.is_some_and(|l| l.start >= user_sdl_len) {
                    continue;
                }
                for op in &schema_def.operation_types {
                    if op.type_name.value == type_name {
                        if let Some(loc) = op.type_name.loc {
                            locs.push(loc);
                        }
                    }
                }
            }
            TypeSystemDefinition::Type(type_def) => {
                if type_def.loc().is_some_and(|l| l.start >= user_sdl_len) {
                    continue;
                }
                match type_def {
                    TypeDefinition::Object(node) => {
                        for iface in &node.interfaces {
                            if iface.name.value == type_name {
                                if let Some(loc) = iface.name.loc {
                                    locs.push(loc);
                                }
                            }
                        }
                        for field in &node.fields {
                            let ret = field.type_node.named_type();
                            if ret.name.value == type_name {
                                if let Some(loc) = ret.name.loc {
                                    locs.push(loc);
                                }
                            }
                            for arg in &field.arguments {
                                let arg_ty = arg.type_node.named_type();
                                if arg_ty.name.value == type_name {
                                    if let Some(loc) = arg_ty.name.loc {
                                        locs.push(loc);
                                    }
                                }
                            }
                        }
                    }
                    TypeDefinition::Interface(node) => {
                        for iface in &node.interfaces {
                            if iface.name.value == type_name {
                                if let Some(loc) = iface.name.loc {
                                    locs.push(loc);
                                }
                            }
                        }
                        for field in &node.fields {
                            let ret = field.type_node.named_type();
                            if ret.name.value == type_name {
                                if let Some(loc) = ret.name.loc {
                                    locs.push(loc);
                                }
                            }
                            for arg in &field.arguments {
                                let arg_ty = arg.type_node.named_type();
                                if arg_ty.name.value == type_name {
                                    if let Some(loc) = arg_ty.name.loc {
                                        locs.push(loc);
                                    }
                                }
                            }
                        }
                    }
                    TypeDefinition::InputObject(node) => {
                        for field in &node.fields {
                            let field_ty = field.type_node.named_type();
                            if field_ty.name.value == type_name {
                                if let Some(loc) = field_ty.name.loc {
                                    locs.push(loc);
                                }
                            }
                        }
                    }
                    TypeDefinition::Union(node) => {
                        for member in &node.types {
                            if member.name.value == type_name {
                                if let Some(loc) = member.name.loc {
                                    locs.push(loc);
                                }
                            }
                        }
                    }
                    TypeDefinition::Enum(_) | TypeDefinition::Scalar(_) => {}
                }
            }
            TypeSystemDefinition::Directive(dir) => {
                if dir.loc.is_some_and(|l| l.start >= user_sdl_len) {
                    continue;
                }
                for arg in &dir.arguments {
                    let arg_ty = arg.type_node.named_type();
                    if arg_ty.name.value == type_name {
                        if let Some(loc) = arg_ty.name.loc {
                            locs.push(loc);
                        }
                    }
                }
            }
        }
    }
    locs
}

/// Computes hover documentation at `position` inside `file_text`.
pub fn hover(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<Hover> {
    let symbol = symbol_at_cursor(file_text, blocks, position, ctx)?;
    match symbol {
        SymbolAtCursor::Directive { name, range } => {
            let doc = lookup_directive(&name)?;
            Some(Hover {
                contents: MarkupContent::markdown(doc.markdown()),
                range: Some(range),
            })
        }
        SymbolAtCursor::FragmentSpread { name, range } => {
            let fragment = ctx.fragments.get(&name)?;
            let text = format!(
                "```graphql\n{}\n```\n\nDefined in `{}`",
                fragment.snippet, fragment.relative_path
            );
            Some(Hover {
                contents: MarkupContent::markdown(text),
                range: Some(range),
            })
        }
        SymbolAtCursor::Field {
            parent_type,
            name,
            range,
        } => {
            if name == "__typename" {
                return Some(Hover {
                    contents: MarkupContent::markdown(
                        "```graphql\n__typename: String!\n```\n\nThe runtime GraphQL object type name.",
                    ),
                    range: Some(range),
                });
            }
            let schema_type = ctx.schema.named_type(&parent_type)?;
            let field = schema_type.fields.iter().find(|entry| entry.name == name)?;
            let args = format_field_args(field);
            let return_type = type_ref_string(&field.type_node);
            let mut text = format!(
                "```graphql\n{parent_type}.{}{args}: {return_type}\n```",
                field.name
            );
            let keys = ctx.schema.key_fields_for_type(&parent_type);
            if keys.iter().any(|key| key == &name) {
                text.push_str("\n\n*Flamme cache key field*");
            }
            if let Some(field_meta) = ctx
                .schema_meta
                .types
                .get(&parent_type)
                .and_then(|meta| meta.fields.get(&name))
            {
                if let Some(desc) = &field_meta.description {
                    text.push_str(&format!("\n\n{desc}"));
                }
                if let Some(reason) = &field_meta.deprecation_reason {
                    text.push_str(&format!("\n\n**Deprecated:** {reason}"));
                }
            }
            Some(Hover {
                contents: MarkupContent::markdown(text),
                range: Some(range),
            })
        }
        SymbolAtCursor::FragmentDef { .. } | SymbolAtCursor::TypeName { .. } => None,
    }
}

/// Computes go-to-definition at `position` inside `file_text`.
pub fn definition(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<Location> {
    let symbol = symbol_at_cursor(file_text, blocks, position, ctx)?;
    match symbol {
        SymbolAtCursor::FragmentSpread { name, .. } => {
            let entry = ctx.fragments.get(&name)?;
            Some(Location {
                uri: entry.uri.clone(),
                range: entry.name_range,
            })
        }
        SymbolAtCursor::TypeName { name, .. } => {
            let schema_uri = ctx.schema_uri?;
            let loc = ctx.schema_meta.types.get(&name)?.name_loc?;
            let range = offsets_to_range(
                ctx.schema_lines,
                ctx.schema_source.utf16_len(),
                loc.start,
                loc.end,
            );
            Some(Location {
                uri: schema_uri.to_string(),
                range,
            })
        }
        SymbolAtCursor::Directive { .. }
        | SymbolAtCursor::Field { .. }
        | SymbolAtCursor::FragmentDef { .. } => None,
    }
}

/// Scans raw GraphQL blocks for fragment definitions even when sibling documents fail to parse.
pub fn scan_block_fragments(
    file_uri: &str,
    relative_path: &str,
    file_text: &str,
    blocks: &[GraphQLBlock],
    out: &mut HashMap<String, FragmentIndexEntry>,
) {
    let source = SourceText::new(file_text);
    let line_index = source.build_line_index();
    for block in blocks {
        let tokens = tokenize_graphql(&block.text);
        let mut i = 0usize;
        while i + 3 < tokens.len() {
            if tokens[i].kind == TokenKind::Name
                && tokens[i].text == "fragment"
                && tokens[i + 1].kind == TokenKind::Name
            {
                let name_tok = &tokens[i + 1];
                let mut cursor = i + 2;
                if cursor < tokens.len() && tokens[cursor].kind == TokenKind::LParen {
                    let mut depth = 1usize;
                    cursor += 1;
                    while cursor < tokens.len() && depth > 0 {
                        match tokens[cursor].kind {
                            TokenKind::LParen => depth += 1,
                            TokenKind::RParen => depth -= 1,
                            _ => {}
                        }
                        cursor += 1;
                    }
                }
                if cursor + 1 < tokens.len()
                    && tokens[cursor].kind == TokenKind::Name
                    && tokens[cursor].text == "on"
                    && tokens[cursor + 1].kind == TokenKind::Name
                {
                    let type_condition = tokens[cursor + 1].text.clone();
                    let start = block_offset_to_file_offset(block, name_tok.start);
                    let end = block_offset_to_file_offset(block, name_tok.end);
                    let name_range = offsets_to_range(&line_index, source.utf16_len(), start, end);
                    out.entry(name_tok.text.clone())
                        .or_insert_with(|| FragmentIndexEntry {
                            name: name_tok.text.clone(),
                            type_condition,
                            uri: file_uri.to_string(),
                            relative_path: relative_path.to_string(),
                            name_range,
                            snippet: block.text.trim().to_string(),
                        });
                }
            }
            i += 1;
        }
    }
}

/// Resolves a schema file path to a `file://` URI when backed by a real file on disk.
pub fn schema_file_uri(schema_file: &str) -> Option<String> {
    if schema_file.is_empty()
        || schema_file.starts_with('<')
        || schema_file.starts_with("http://")
        || schema_file.starts_with("https://")
    {
        return None;
    }
    Some(path_to_uri(schema_file))
}
