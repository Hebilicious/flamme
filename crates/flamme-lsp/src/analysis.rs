//! Cursor analysis, schema-aware completion, hover docs, and go-to-definition.

use std::collections::HashMap;

use flamme_core::extract::GraphQLBlock;
use flamme_core::offsets::{Offset, SourceText, column_at, line_at};
use flamme_core::schema::{SchemaField, SchemaIndex, SchemaType, SchemaTypeKind, type_ref_string};

use crate::docs::{DIRECTIVE_CATALOG, DirectiveLocation, SchemaMeta, lookup_directive};
use crate::protocol::{
    COMPLETION_KIND_CLASS, COMPLETION_KIND_ENUM, COMPLETION_KIND_ENUM_MEMBER,
    COMPLETION_KIND_FIELD, COMPLETION_KIND_INTERFACE, COMPLETION_KIND_KEYWORD,
    COMPLETION_KIND_PROPERTY, COMPLETION_KIND_REFERENCE, COMPLETION_KIND_STRUCT,
    COMPLETION_KIND_TYPE_PARAMETER, COMPLETION_KIND_VARIABLE, CompletionItem, CompletionList,
    Hover, INSERT_TEXT_FORMAT_PLAIN, INSERT_TEXT_FORMAT_SNIPPET, Location, MarkupContent, Position,
    Range, TextEdit,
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

/// One registered `@list(name:)` across the workspace.
#[derive(Clone, Debug)]
pub struct ListIndexEntry {
    /// The `@list(name:)` name.
    pub name: String,
    pub element_type: String,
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
    /// Workspace `@list` registrations.
    pub lists: &'a [ListIndexEntry],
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
        .unwrap_or(block.offset)
}

/// Token kind produced by the tolerant GraphQL scanner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TokenKind {
    Name,
    At,
    Spread,
    Dot,
    LBrace,
    RBrace,
    LParen,
    RParen,
    Colon,
    Dollar,
    Equals,
    LBracket,
    RBracket,
    Bang,
    String,
    Number,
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
        if b == b'.' {
            if i + 2 < len && bytes[i + 1] == b'.' && bytes[i + 2] == b'.' {
                i += 3;
                tokens.push(Token {
                    kind: TokenKind::Spread,
                    text: "...".to_string(),
                    start: source.to_utf16(start_byte),
                    end: source.to_utf16(i),
                });
            } else {
                i += 1;
                tokens.push(Token {
                    kind: TokenKind::Dot,
                    text: ".".to_string(),
                    start: source.to_utf16(start_byte),
                    end: source.to_utf16(i),
                });
            }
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
                if i > len {
                    i = len;
                }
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
                kind: TokenKind::String,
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
        if b.is_ascii_digit() || (b == b'-' && i + 1 < len && bytes[i + 1].is_ascii_digit()) {
            i += 1;
            while i < len && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'.') {
                i += 1;
            }
            tokens.push(Token {
                kind: TokenKind::Number,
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
            '$' => TokenKind::Dollar,
            '=' => TokenKind::Equals,
            '[' => TokenKind::LBracket,
            ']' => TokenKind::RBracket,
            '!' => TokenKind::Bang,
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
    FieldArgs { parent_type: String, field: String },
    FragmentArgs,
    Variables,
}

/// One active selection-set brace frame.
#[derive(Clone, Debug)]
struct BraceFrame {
    parent_type: Option<String>,
    is_mutation: bool,
}

/// Context computed by scanning tokens up to an offset.
#[derive(Clone, Debug)]
struct CursorState {
    brace_stack: Vec<BraceFrame>,
    paren_stack: Vec<ParenFrame>,
    pending: PendingHeader,
    in_mutation: bool,
}

impl CursorState {
    fn current_type(&self) -> Option<&str> {
        self.brace_stack
            .last()
            .and_then(|frame| frame.parent_type.as_deref())
    }
}

/// Advances a cursor state machine across `tokens[..limit]`.
fn compute_state(
    tokens: &[Token],
    limit: usize,
    schema: &SchemaIndex,
    schema_meta: &SchemaMeta,
) -> CursorState {
    let mut brace_stack: Vec<BraceFrame> = Vec::new();
    let mut paren_stack: Vec<ParenFrame> = Vec::new();
    let mut pending = PendingHeader::None;
    let mut in_mutation = false;
    let mut i = 0usize;

    while i < limit {
        let token = &tokens[i];
        match token.kind {
            TokenKind::LBrace if paren_stack.is_empty() => {
                let next_type = match &pending {
                    PendingHeader::Operation { root_type, kind } => {
                        in_mutation = *kind == DirectiveLocation::Mutation;
                        Some(root_type.clone())
                    }
                    PendingHeader::FragmentDef { type_condition, .. } => {
                        in_mutation = false;
                        type_condition.clone()
                    }
                    PendingHeader::InlineFragment { type_condition, .. } => {
                        type_condition.clone().or_else(|| {
                            brace_stack
                                .last()
                                .and_then(|frame| frame.parent_type.clone())
                        })
                    }
                    PendingHeader::Field { name } => brace_stack
                        .last()
                        .and_then(|frame| frame.parent_type.as_deref())
                        .and_then(|parent| schema.field_type(parent, name))
                        .map(|ty| ty.named_type().name.value.clone()),
                    PendingHeader::None | PendingHeader::FragmentSpread => {
                        if brace_stack.is_empty() {
                            in_mutation = false;
                            Some(schema_meta.query_type.clone())
                        } else {
                            None
                        }
                    }
                };
                brace_stack.push(BraceFrame {
                    parent_type: next_type,
                    is_mutation: in_mutation,
                });
                pending = PendingHeader::None;
            }
            TokenKind::RBrace if paren_stack.is_empty() => {
                brace_stack.pop();
                in_mutation = brace_stack.last().is_some_and(|frame| frame.is_mutation);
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
                } else {
                    match &pending {
                        PendingHeader::Operation { .. } | PendingHeader::FragmentDef { .. } => {
                            ParenFrame::Variables
                        }
                        PendingHeader::Field { name } => ParenFrame::FieldArgs {
                            parent_type: brace_stack
                                .last()
                                .and_then(|frame| frame.parent_type.clone())
                                .unwrap_or_default(),
                            field: name.clone(),
                        },
                        PendingHeader::FragmentSpread => ParenFrame::FragmentArgs,
                        _ => ParenFrame::Variables,
                    }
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
                            let is_alias = i + 1 < limit && tokens[i + 1].kind == TokenKind::Colon;
                            if is_alias {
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
        in_mutation,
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

    let (limit, prefix, prefix_start_block) = split_at_cursor(&tokens, local_offset);
    let state = compute_state(&tokens, limit, ctx.schema, ctx.schema_meta);

    if limit >= 1 && tokens[limit - 1].kind == TokenKind::At {
        let at_start_file = block_offset_to_file_offset(block, tokens[limit - 1].start);
        let replace_range =
            offsets_to_range(&line_index, source.utf16_len(), at_start_file, file_offset);
        let location = directive_location_for(&state);
        return Some(complete_directives(location, &prefix, replace_range, ctx));
    }

    if let Some(paren) = state.paren_stack.last() {
        let after_colon = limit >= 2
            && tokens[limit - 1].kind == TokenKind::Colon
            && tokens[limit - 2].kind == TokenKind::Name;
        let arg_name = if after_colon {
            Some(tokens[limit - 2].text.as_str())
        } else {
            None
        };
        match paren {
            ParenFrame::Directive { name } => {
                if let Some(arg) = arg_name {
                    return Some(complete_directive_arg_values(name, arg, &prefix, ctx));
                }
                return Some(complete_directive_args(name, &prefix, ctx));
            }
            ParenFrame::FieldArgs { parent_type, field } => {
                if let Some(arg) = arg_name {
                    return Some(complete_field_arg_values(
                        parent_type,
                        field,
                        arg,
                        &prefix,
                        ctx,
                    ));
                }
                return Some(complete_field_args(parent_type, field, &prefix, ctx));
            }
            ParenFrame::Variables => {
                let expecting_type = limit >= 1
                    && matches!(
                        tokens[limit - 1].kind,
                        TokenKind::Colon | TokenKind::LBracket
                    );
                if expecting_type {
                    return Some(complete_input_types(&prefix, ctx));
                }
                return Some(CompletionList {
                    is_incomplete: false,
                    items: Vec::new(),
                });
            }
            ParenFrame::FragmentArgs => {
                return Some(CompletionList {
                    is_incomplete: false,
                    items: Vec::new(),
                });
            }
        }
    }

    if limit >= 1 && tokens[limit - 1].kind == TokenKind::Spread {
        let parent_type = state.current_type().unwrap_or(&ctx.schema_meta.query_type);
        return Some(complete_fragment_spreads(
            parent_type,
            state.in_mutation,
            &prefix,
            ctx,
        ));
    }

    if limit >= 1 && tokens[limit - 1].kind == TokenKind::Name && tokens[limit - 1].text == "on" {
        let parent_type = if state.brace_stack.is_empty() {
            None
        } else {
            state.current_type()
        };
        return Some(complete_type_conditions(parent_type, &prefix, ctx));
    }

    if let Some(parent_type) = state.current_type() {
        let _ = prefix_start_block;
        return Some(complete_fields(parent_type, &prefix, ctx));
    }

    Some(complete_top_level_keywords(&prefix))
}

/// Splits `tokens` at `cursor`, returning `(tokens_before_cursor, typed_prefix, prefix_start)`.
fn split_at_cursor(tokens: &[Token], cursor: Offset) -> (usize, String, Offset) {
    let mut index = 0usize;
    while index < tokens.len() && tokens[index].end < cursor {
        index += 1;
    }
    if index < tokens.len() {
        let tok = &tokens[index];
        if tok.kind == TokenKind::Name && tok.start <= cursor && cursor <= tok.end {
            let cut = (cursor - tok.start) as usize;
            let prefix: String = tok.text.chars().take(cut).collect();
            return (index, prefix, tok.start);
        }
        if tok.start == cursor {
            return (index, String::new(), cursor);
        }
        if tok.end == cursor {
            return (index + 1, String::new(), cursor);
        }
    }
    (index, String::new(), cursor)
}

/// Case-insensitive prefix match helper.
fn matches_prefix(candidate: &str, prefix: &str) -> bool {
    if prefix.is_empty() {
        return true;
    }
    candidate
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
                let signature = format!("{}{}: {}", field.name, args, return_type);
                let mut doc = format!("```graphql\n{parent_type}.{signature}\n```");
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
                items.push(CompletionItem {
                    label: field.name.clone(),
                    kind: Some(COMPLETION_KIND_FIELD),
                    detail: Some(return_type),
                    documentation: Some(MarkupContent::markdown(doc)),
                    deprecated: field_meta
                        .and_then(|meta| meta.deprecation_reason.as_ref().map(|_| true)),
                    insert_text: Some(field.name.clone()),
                    insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                    text_edit: None,
                    sort_text: Some(format!("0_{}", field.name)),
                });
            }
        }
    }

    if matches_prefix("__typename", prefix) {
        items.push(CompletionItem {
            label: "__typename".to_string(),
            kind: Some(COMPLETION_KIND_FIELD),
            detail: Some("String!".to_string()),
            documentation: Some(MarkupContent::markdown(
                "```graphql\n__typename: String!\n```\n\nThe runtime GraphQL object type name.",
            )),
            deprecated: None,
            insert_text: Some("__typename".to_string()),
            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
            text_edit: None,
            sort_text: Some("9___typename".to_string()),
        });
    }

    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes Flamme, standard GraphQL, and custom schema directives at `location`.
fn complete_directives(
    location: DirectiveLocation,
    prefix: &str,
    replace_range: Range,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    for entry in DIRECTIVE_CATALOG {
        if !entry.locations.contains(&location) {
            continue;
        }
        if !matches_prefix(entry.name, prefix) {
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
            deprecated: None,
            insert_text: Some(insert_body.to_string()),
            insert_text_format: Some(format),
            text_edit: Some(TextEdit {
                range: replace_range,
                new_text: format!("@{insert_body}"),
            }),
            sort_text: Some(format!("0_{}", entry.name)),
        });
    }

    for custom in &ctx.schema_meta.custom_directives {
        if !custom.locations.contains(&location) || !matches_prefix(&custom.name, prefix) {
            continue;
        }
        let args = if custom.arguments.is_empty() {
            String::new()
        } else {
            let list: Vec<String> = custom
                .arguments
                .iter()
                .map(|(n, ty, _)| format!("{n}: {ty}"))
                .collect();
            format!("({})", list.join(", "))
        };
        let mut doc = format!("```graphql\ndirective @{}{}\n```", custom.name, args);
        if let Some(description) = &custom.description {
            doc.push_str(&format!("\n\n{description}"));
        }
        items.push(CompletionItem {
            label: format!("@{}", custom.name),
            kind: Some(COMPLETION_KIND_KEYWORD),
            detail: Some("Schema directive".to_string()),
            documentation: Some(MarkupContent::markdown(doc)),
            deprecated: None,
            insert_text: Some(custom.name.clone()),
            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
            text_edit: Some(TextEdit {
                range: replace_range,
                new_text: format!("@{}", custom.name),
            }),
            sort_text: Some(format!("1_{}", custom.name)),
        });
    }

    CompletionList {
        is_incomplete: false,
        items,
    }
}

fn complete_directive_args(
    directive: &str,
    prefix: &str,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    if let Some(doc) = lookup_directive(directive) {
        for arg in doc.arguments {
            if !matches_prefix(arg.name, prefix) {
                continue;
            }
            let detail = match arg.default_value {
                Some(def) => format!("{} = {}", arg.type_str, def),
                None => arg.type_str.to_string(),
            };
            items.push(CompletionItem {
                label: arg.name.to_string(),
                kind: Some(COMPLETION_KIND_PROPERTY),
                detail: Some(detail),
                documentation: Some(MarkupContent::markdown(arg.description)),
                deprecated: None,
                insert_text: Some(format!("{}: ", arg.name)),
                insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                text_edit: None,
                sort_text: None,
            });
        }
    } else if let Some(custom) = ctx
        .schema_meta
        .custom_directives
        .iter()
        .find(|d| d.name == directive)
    {
        for (name, ty, desc) in &custom.arguments {
            if !matches_prefix(name, prefix) {
                continue;
            }
            items.push(CompletionItem {
                label: name.clone(),
                kind: Some(COMPLETION_KIND_PROPERTY),
                detail: Some(ty.clone()),
                documentation: desc.as_deref().map(MarkupContent::markdown),
                deprecated: None,
                insert_text: Some(format!("{name}: ")),
                insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                text_edit: None,
                sort_text: None,
            });
        }
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes enum or boolean values for a directive argument.
fn complete_directive_arg_values(
    directive: &str,
    argument: &str,
    prefix: &str,
    _ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    if let Some(doc) = lookup_directive(directive) {
        if let Some(arg) = doc.arguments.iter().find(|entry| entry.name == argument) {
            if !arg.enum_values.is_empty() {
                for value in arg.enum_values {
                    if !matches_prefix(value, prefix) {
                        continue;
                    }
                    items.push(CompletionItem {
                        label: (*value).to_string(),
                        kind: Some(COMPLETION_KIND_ENUM_MEMBER),
                        detail: Some(arg.type_str.to_string()),
                        documentation: None,
                        deprecated: None,
                        insert_text: Some((*value).to_string()),
                        insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                        text_edit: None,
                        sort_text: None,
                    });
                }
            } else if arg.type_str.starts_with("Boolean") {
                for value in ["true", "false"] {
                    if matches_prefix(value, prefix) {
                        items.push(CompletionItem {
                            label: value.to_string(),
                            kind: Some(COMPLETION_KIND_KEYWORD),
                            detail: Some("Boolean".to_string()),
                            documentation: None,
                            deprecated: None,
                            insert_text: Some(value.to_string()),
                            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                            text_edit: None,
                            sort_text: None,
                        });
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

fn complete_field_args(
    parent_type: &str,
    field_name: &str,
    prefix: &str,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    let Some(schema_type) = ctx.schema.named_type(parent_type) else {
        return CompletionList {
            is_incomplete: false,
            items,
        };
    };
    let Some(field) = schema_type
        .fields
        .iter()
        .find(|entry| entry.name == field_name)
    else {
        return CompletionList {
            is_incomplete: false,
            items,
        };
    };
    let field_meta = ctx
        .schema_meta
        .types
        .get(parent_type)
        .and_then(|meta| meta.fields.get(field_name));

    for arg in &field.arguments {
        if !matches_prefix(&arg.name, prefix) {
            continue;
        }
        let ty = type_ref_string(&arg.type_node);
        let desc = field_meta.and_then(|meta| meta.arg_descriptions.get(&arg.name));
        items.push(CompletionItem {
            label: arg.name.clone(),
            kind: Some(COMPLETION_KIND_VARIABLE),
            detail: Some(ty),
            documentation: desc.map(MarkupContent::markdown),
            deprecated: None,
            insert_text: Some(format!("{}: ", arg.name)),
            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
            text_edit: None,
            sort_text: None,
        });
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes enum or boolean values for a schema field argument.
fn complete_field_arg_values(
    parent_type: &str,
    field_name: &str,
    argument: &str,
    prefix: &str,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    let Some(arg_type) = ctx.schema.argument_type(parent_type, field_name, argument) else {
        return CompletionList {
            is_incomplete: false,
            items,
        };
    };
    let named = &arg_type.named_type().name.value;
    if named == "Boolean" {
        for value in ["true", "false"] {
            if matches_prefix(value, prefix) {
                items.push(CompletionItem {
                    label: value.to_string(),
                    kind: Some(COMPLETION_KIND_KEYWORD),
                    detail: Some("Boolean".to_string()),
                    documentation: None,
                    deprecated: None,
                    insert_text: Some(value.to_string()),
                    insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                    text_edit: None,
                    sort_text: None,
                });
            }
        }
        return CompletionList {
            is_incomplete: false,
            items,
        };
    }
    let enum_meta = ctx.schema_meta.types.get(named);
    for value in ctx.schema.enum_values(named) {
        if !matches_prefix(value, prefix) {
            continue;
        }
        let desc = enum_meta.and_then(|meta| meta.enum_descriptions.get(value));
        items.push(CompletionItem {
            label: value.clone(),
            kind: Some(COMPLETION_KIND_ENUM_MEMBER),
            detail: Some(named.clone()),
            documentation: desc.map(MarkupContent::markdown),
            deprecated: None,
            insert_text: Some(value.clone()),
            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
            text_edit: None,
            sort_text: None,
        });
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
    if parent_possible.is_empty() || frag_possible.is_empty() {
        return false;
    }
    parent_possible
        .iter()
        .any(|candidate| frag_possible.contains(candidate))
}

/// Completes compatible workspace fragments and mutation list-operation spreads after `...`.
fn complete_fragment_spreads(
    parent_type: &str,
    in_mutation: bool,
    prefix: &str,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    let mut fragments: Vec<&FragmentIndexEntry> = ctx.fragments.values().collect();
    fragments.sort_by(|a, b| a.name.cmp(&b.name));

    for fragment in fragments {
        if !matches_prefix(&fragment.name, prefix) {
            continue;
        }
        if !types_overlap(ctx.schema, parent_type, &fragment.type_condition) {
            continue;
        }
        let doc = format!(
            "```graphql\n{}\n```\n\nDefined in `{}`",
            fragment.snippet, fragment.relative_path
        );
        items.push(CompletionItem {
            label: fragment.name.clone(),
            kind: Some(COMPLETION_KIND_REFERENCE),
            detail: Some(format!("fragment on {}", fragment.type_condition)),
            documentation: Some(MarkupContent::markdown(doc)),
            deprecated: None,
            insert_text: Some(fragment.name.clone()),
            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
            text_edit: None,
            sort_text: Some(format!("0_{}", fragment.name)),
        });
    }

    if in_mutation {
        for list in ctx.lists {
            if !types_overlap(ctx.schema, parent_type, &list.element_type) {
                continue;
            }
            for action in ["insert", "remove", "toggle", "upsert"] {
                let label = format!("{}_{action}", list.name);
                if !matches_prefix(&label, prefix) {
                    continue;
                }
                items.push(CompletionItem {
                    label: label.clone(),
                    kind: Some(COMPLETION_KIND_REFERENCE),
                    detail: Some(format!("Flamme @list {action} on {}", list.element_type)),
                    documentation: Some(MarkupContent::markdown(format!(
                        "Synthesized Flamme list operation that performs `{action}` on `@list(name: \"{}\")`.",
                        list.name
                    ))),
                    deprecated: None,
                    insert_text: Some(label),
                    insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                    text_edit: None,
                    sort_text: Some(format!("1_{}_{action}", list.name)),
                });
            }
        }
    }

    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes GraphQL composite types after `on`.
fn complete_type_conditions(
    parent_type: Option<&str>,
    prefix: &str,
    ctx: &AnalysisContext<'_>,
) -> CompletionList {
    let mut items = Vec::new();
    for schema_type in &ctx.schema.types {
        if !matches!(
            schema_type.kind,
            SchemaTypeKind::Object | SchemaTypeKind::Interface | SchemaTypeKind::Union
        ) {
            continue;
        }
        if !matches_prefix(&schema_type.name, prefix) {
            continue;
        }
        if let Some(parent) = parent_type {
            if !types_overlap(ctx.schema, parent, &schema_type.name) {
                continue;
            }
        }
        items.push(type_completion_item(schema_type, ctx.schema_meta));
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Completes GraphQL input-compatible types inside variable definitions.
fn complete_input_types(prefix: &str, ctx: &AnalysisContext<'_>) -> CompletionList {
    let mut items = Vec::new();
    for schema_type in &ctx.schema.types {
        if !matches!(
            schema_type.kind,
            SchemaTypeKind::Scalar | SchemaTypeKind::Enum | SchemaTypeKind::InputObject
        ) {
            continue;
        }
        if !matches_prefix(&schema_type.name, prefix) {
            continue;
        }
        items.push(type_completion_item(schema_type, ctx.schema_meta));
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

fn type_completion_item(schema_type: &SchemaType, schema_meta: &SchemaMeta) -> CompletionItem {
    let (kind, label_kind) = match schema_type.kind {
        SchemaTypeKind::Object => (COMPLETION_KIND_CLASS, "type"),
        SchemaTypeKind::Interface => (COMPLETION_KIND_INTERFACE, "interface"),
        SchemaTypeKind::Union => (COMPLETION_KIND_INTERFACE, "union"),
        SchemaTypeKind::Enum => (COMPLETION_KIND_ENUM, "enum"),
        SchemaTypeKind::InputObject => (COMPLETION_KIND_STRUCT, "input"),
        SchemaTypeKind::Scalar => (COMPLETION_KIND_TYPE_PARAMETER, "scalar"),
    };
    let description = schema_meta
        .types
        .get(&schema_type.name)
        .and_then(|meta| meta.description.as_deref());
    let mut doc = format!("```graphql\n{label_kind} {}\n```", schema_type.name);
    if let Some(text) = description {
        doc.push_str(&format!("\n\n{text}"));
    }
    CompletionItem {
        label: schema_type.name.clone(),
        kind: Some(kind),
        detail: Some(label_kind.to_string()),
        documentation: Some(MarkupContent::markdown(doc)),
        deprecated: None,
        insert_text: Some(schema_type.name.clone()),
        insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
        text_edit: None,
        sort_text: None,
    }
}

fn complete_top_level_keywords(prefix: &str) -> CompletionList {
    let mut items = Vec::new();
    for (kw, detail) in [
        ("query", "GraphQL query operation"),
        ("mutation", "GraphQL mutation operation"),
        ("subscription", "GraphQL subscription operation"),
        ("fragment", "GraphQL fragment definition"),
    ] {
        if matches_prefix(kw, prefix) {
            items.push(CompletionItem {
                label: kw.to_string(),
                kind: Some(COMPLETION_KIND_KEYWORD),
                detail: Some(detail.to_string()),
                documentation: None,
                deprecated: None,
                insert_text: Some(format!("{kw} ")),
                insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
                text_edit: None,
                sort_text: None,
            });
        }
    }
    CompletionList {
        is_incomplete: false,
        items,
    }
}

/// Resolved symbol under the cursor for hover and go-to-definition.
enum SymbolAtCursor {
    Directive {
        name: String,
        range: Range,
    },
    DirectiveArg {
        directive: String,
        name: String,
        range: Range,
    },
    FragmentSpread {
        name: String,
        range: Range,
    },
    FragmentDefinition {
        name: String,
        range: Range,
    },
    TypeName {
        name: String,
        range: Range,
    },
    Field {
        parent_type: String,
        name: String,
        range: Range,
    },
    FieldArg {
        parent_type: String,
        field: String,
        name: String,
        range: Range,
    },
    Variable {
        name: String,
        range: Range,
    },
}

fn symbol_at_cursor(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<(SymbolAtCursor, GraphQLBlock, Vec<Token>, usize)> {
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
        return Some((
            SymbolAtCursor::Directive {
                name: token.text.clone(),
                range: dir_range,
            },
            block.clone(),
            tokens,
            token_idx,
        ));
    }

    if token_idx >= 1 && tokens[token_idx - 1].kind == TokenKind::Dollar {
        let dollar_start = block_offset_to_file_offset(block, tokens[token_idx - 1].start);
        let var_range = offsets_to_range(&line_index, source.utf16_len(), dollar_start, range_end);
        return Some((
            SymbolAtCursor::Variable {
                name: token.text.clone(),
                range: var_range,
            },
            block.clone(),
            tokens,
            token_idx,
        ));
    }

    if token_idx >= 1 && tokens[token_idx - 1].kind == TokenKind::Spread && token.text != "on" {
        return Some((
            SymbolAtCursor::FragmentSpread {
                name: token.text.clone(),
                range,
            },
            block.clone(),
            tokens,
            token_idx,
        ));
    }

    if token_idx >= 1
        && tokens[token_idx - 1].kind == TokenKind::Name
        && tokens[token_idx - 1].text == "fragment"
    {
        return Some((
            SymbolAtCursor::FragmentDefinition {
                name: token.text.clone(),
                range,
            },
            block.clone(),
            tokens,
            token_idx,
        ));
    }

    if token_idx >= 1
        && tokens[token_idx - 1].kind == TokenKind::Name
        && tokens[token_idx - 1].text == "on"
    {
        return Some((
            SymbolAtCursor::TypeName {
                name: token.text.clone(),
                range,
            },
            block.clone(),
            tokens,
            token_idx,
        ));
    }

    let state = compute_state(&tokens, token_idx, ctx.schema, ctx.schema_meta);

    if let Some(paren) = state.paren_stack.last() {
        let followed_by_colon =
            token_idx + 1 < tokens.len() && tokens[token_idx + 1].kind == TokenKind::Colon;
        match paren {
            ParenFrame::Directive { name } if followed_by_colon => {
                return Some((
                    SymbolAtCursor::DirectiveArg {
                        directive: name.clone(),
                        name: token.text.clone(),
                        range,
                    },
                    block.clone(),
                    tokens,
                    token_idx,
                ));
            }
            ParenFrame::FieldArgs { parent_type, field } if followed_by_colon => {
                return Some((
                    SymbolAtCursor::FieldArg {
                        parent_type: parent_type.clone(),
                        field: field.clone(),
                        name: token.text.clone(),
                        range,
                    },
                    block.clone(),
                    tokens,
                    token_idx,
                ));
            }
            ParenFrame::Variables if !followed_by_colon => {
                if ctx.schema.named_type(&token.text).is_some() {
                    return Some((
                        SymbolAtCursor::TypeName {
                            name: token.text.clone(),
                            range,
                        },
                        block.clone(),
                        tokens,
                        token_idx,
                    ));
                }
            }
            _ => {}
        }
        return None;
    }

    if let Some(parent_type) = state.current_type() {
        let is_alias =
            token_idx + 1 < tokens.len() && tokens[token_idx + 1].kind == TokenKind::Colon;
        if is_alias {
            return None;
        }
        return Some((
            SymbolAtCursor::Field {
                parent_type: parent_type.to_string(),
                name: token.text.clone(),
                range,
            },
            block.clone(),
            tokens,
            token_idx,
        ));
    }

    None
}

/// Computes hover documentation at `position` inside `file_text`.
pub fn hover(
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<Hover> {
    let (symbol, _, _, _) = symbol_at_cursor(file_text, blocks, position, ctx)?;
    match symbol {
        SymbolAtCursor::Directive { name, range } => {
            if let Some(doc) = lookup_directive(&name) {
                return Some(Hover {
                    contents: MarkupContent::markdown(doc.markdown()),
                    range: Some(range),
                });
            }
            let custom = ctx
                .schema_meta
                .custom_directives
                .iter()
                .find(|entry| entry.name == name)?;
            let mut text = format!("```graphql\ndirective @{}\n```", custom.name);
            if let Some(desc) = &custom.description {
                text.push_str(&format!("\n\n{desc}"));
            }
            Some(Hover {
                contents: MarkupContent::markdown(text),
                range: Some(range),
            })
        }
        SymbolAtCursor::DirectiveArg {
            directive,
            name,
            range,
        } => {
            let doc = lookup_directive(&directive)?;
            let arg = doc.arguments.iter().find(|entry| entry.name == name)?;
            let default = match arg.default_value {
                Some(def) => format!(" = {def}"),
                None => String::new(),
            };
            let text = format!(
                "```graphql\n@{directive}({}: {}{default})\n```\n\n{}",
                arg.name, arg.type_str, arg.description
            );
            Some(Hover {
                contents: MarkupContent::markdown(text),
                range: Some(range),
            })
        }
        SymbolAtCursor::FragmentSpread { name, range }
        | SymbolAtCursor::FragmentDefinition { name, range } => {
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
        SymbolAtCursor::TypeName { name, range } => {
            let schema_type = ctx.schema.named_type(&name)?;
            let kind = match schema_type.kind {
                SchemaTypeKind::Object => "type",
                SchemaTypeKind::Interface => "interface",
                SchemaTypeKind::Union => "union",
                SchemaTypeKind::Enum => "enum",
                SchemaTypeKind::InputObject => "input",
                SchemaTypeKind::Scalar => "scalar",
            };
            let mut text = format!("```graphql\n{kind} {}\n```", schema_type.name);
            if let Some(desc) = ctx
                .schema_meta
                .types
                .get(&name)
                .and_then(|meta| meta.description.as_deref())
            {
                text.push_str(&format!("\n\n{desc}"));
            }
            if !schema_type.interfaces.is_empty() {
                text.push_str(&format!(
                    "\n\n*Implements:* `{}`",
                    schema_type.interfaces.join("`, `")
                ));
            }
            if !schema_type.union_types.is_empty() {
                text.push_str(&format!(
                    "\n\n*Members:* `{}`",
                    schema_type.union_types.join("`, `")
                ));
            }
            let keys = ctx.schema.key_fields_for_type(&name);
            if !keys.is_empty() {
                text.push_str(&format!("\n\n*Cache keys:* `{}`", keys.join("`, `")));
            }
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
        SymbolAtCursor::FieldArg {
            parent_type,
            field,
            name,
            range,
        } => {
            let arg_type = ctx.schema.argument_type(&parent_type, &field, &name)?;
            let ty = type_ref_string(arg_type);
            let mut text =
                format!("```graphql\n(argument) {parent_type}.{field}({name}: {ty})\n```");
            if let Some(desc) = ctx
                .schema_meta
                .types
                .get(&parent_type)
                .and_then(|meta| meta.fields.get(&field))
                .and_then(|fmeta| fmeta.arg_descriptions.get(&name))
            {
                text.push_str(&format!("\n\n{desc}"));
            }
            Some(Hover {
                contents: MarkupContent::markdown(text),
                range: Some(range),
            })
        }
        SymbolAtCursor::Variable { name, range } => Some(Hover {
            contents: MarkupContent::markdown(format!("```graphql\n${name}\n```")),
            range: Some(range),
        }),
    }
}

/// Computes go-to-definition at `position` inside `file_text`.
pub fn definition(
    file_uri: &str,
    file_text: &str,
    blocks: &[GraphQLBlock],
    position: Position,
    ctx: &AnalysisContext<'_>,
) -> Option<Location> {
    let (symbol, block, tokens, _) = symbol_at_cursor(file_text, blocks, position, ctx)?;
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
        SymbolAtCursor::Field {
            parent_type, name, ..
        } => {
            let schema_uri = ctx.schema_uri?;
            let loc = ctx
                .schema_meta
                .types
                .get(&parent_type)?
                .fields
                .get(&name)?
                .name_loc?;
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
        SymbolAtCursor::Variable { name, .. } => {
            let source = SourceText::new(file_text);
            let line_index = source.build_line_index();
            for i in 1..tokens.len() {
                if tokens[i - 1].kind == TokenKind::Dollar
                    && tokens[i].kind == TokenKind::Name
                    && tokens[i].text == name
                    && i + 1 < tokens.len()
                    && tokens[i + 1].kind == TokenKind::Colon
                {
                    let start = block_offset_to_file_offset(&block, tokens[i - 1].start);
                    let end = block_offset_to_file_offset(&block, tokens[i].end);
                    return Some(Location {
                        uri: file_uri.to_string(),
                        range: offsets_to_range(&line_index, source.utf16_len(), start, end),
                    });
                }
            }
            None
        }
        _ => None,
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
