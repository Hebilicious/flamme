//! LSP 3.17 JSON-RPC wire types and `Content-Length` stdio framing.

use std::io::{self, BufRead, Write};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// JSON-RPC error code when a request arrives before `initialize`.
pub const ERROR_SERVER_NOT_INITIALIZED: i32 = -32002;
/// JSON-RPC error code for an invalid request in the current server state.
pub const ERROR_INVALID_REQUEST: i32 = -32600;
/// JSON-RPC error code for an unknown method.
pub const ERROR_METHOD_NOT_FOUND: i32 = -32601;
/// JSON-RPC error code for invalid method parameters.
pub const ERROR_INVALID_PARAMS: i32 = -32602;
/// JSON-RPC error code for malformed JSON.
pub const ERROR_PARSE_ERROR: i32 = -32700;

pub const DIAGNOSTIC_SEVERITY_ERROR: u32 = 1;
pub const DIAGNOSTIC_SEVERITY_WARNING: u32 = 2;
pub const DIAGNOSTIC_SEVERITY_INFO: u32 = 3;

pub const COMPLETION_KIND_FIELD: u32 = 5;
/// LSP completion item kind: keyword / directive.
pub const COMPLETION_KIND_KEYWORD: u32 = 14;
/// LSP completion item kind: reference / fragment spread.
pub const COMPLETION_KIND_REFERENCE: u32 = 18;
pub const COMPLETION_KIND_ENUM_MEMBER: u32 = 20;

pub const INSERT_TEXT_FORMAT_PLAIN: u32 = 1;
pub const INSERT_TEXT_FORMAT_SNIPPET: u32 = 2;

/// One incoming JSON-RPC 2.0 message.
#[derive(Clone, Debug, Deserialize)]
pub struct IncomingMessage {
    /// Request id when present; absent on notifications.
    #[serde(default)]
    pub id: Option<Value>,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub params: Option<Value>,
}

/// One JSON-RPC 2.0 response error object.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ResponseError {
    pub code: i32,
    pub message: String,
}

/// One outgoing JSON-RPC 2.0 response.
#[derive(Clone, Debug, Serialize)]
pub struct ResponseMessage {
    /// Protocol version (`"2.0"`).
    pub jsonrpc: &'static str,
    /// Echoed request id.
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ResponseError>,
}

impl ResponseMessage {
    /// Builds a successful JSON-RPC response.
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    /// Builds an error JSON-RPC response.
    pub fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(ResponseError {
                code,
                message: message.into(),
            }),
        }
    }
}

/// One outgoing JSON-RPC 2.0 notification.
#[derive(Clone, Debug, Serialize)]
pub struct NotificationMessage {
    /// Protocol version (`"2.0"`).
    pub jsonrpc: &'static str,
    pub method: &'static str,
    pub params: Value,
}

impl NotificationMessage {
    pub fn new(method: &'static str, params: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            method,
            params,
        }
    }
}

/// Zero-based UTF-16 position in a text document.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Position {
    /// Zero-based line number.
    pub line: u32,
    /// Zero-based UTF-16 character offset on the line.
    pub character: u32,
}

/// Zero-based half-open range in a text document.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Range {
    /// Inclusive start position.
    pub start: Position,
    /// Exclusive end position.
    pub end: Position,
}

/// A location inside a workspace resource.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Location {
    pub uri: String,
    pub range: Range,
}

/// Identifies a text document by URI.
#[derive(Clone, Debug, Deserialize)]
pub struct TextDocumentIdentifier {
    pub uri: String,
}

/// Identifies a versioned text document.
#[derive(Clone, Debug, Deserialize)]
pub struct VersionedTextDocumentIdentifier {
    pub uri: String,
    /// Monotonic document version.
    pub version: i64,
}

/// Full text document payload sent on `didOpen`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDocumentItem {
    pub uri: String,
    /// Initial document version.
    pub version: i64,
    pub text: String,
}

/// One content change sent on `didChange`.
#[derive(Clone, Debug, Deserialize)]
pub struct TextDocumentContentChangeEvent {
    /// Replaced range when incremental, or `None` for full-document replacement.
    #[serde(default)]
    pub range: Option<Range>,
    pub text: String,
}

/// Parameters for `textDocument/didOpen`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DidOpenTextDocumentParams {
    pub text_document: TextDocumentItem,
}

/// Parameters for `textDocument/didChange`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DidChangeTextDocumentParams {
    pub text_document: VersionedTextDocumentIdentifier,
    /// Ordered list of changes.
    pub content_changes: Vec<TextDocumentContentChangeEvent>,
}

/// Parameters for `textDocument/didSave`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DidSaveTextDocumentParams {
    pub text_document: TextDocumentIdentifier,
    #[serde(default)]
    pub text: Option<String>,
}

/// Parameters for `textDocument/didClose`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DidCloseTextDocumentParams {
    pub text_document: TextDocumentIdentifier,
}

/// One workspace folder sent during `initialize`.
#[derive(Clone, Debug, Deserialize)]
pub struct WorkspaceFolder {
    pub uri: String,
}

/// Parameters for `initialize`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitializeParams {
    #[serde(default)]
    pub root_uri: Option<String>,
    /// Legacy workspace root path.
    #[serde(default)]
    pub root_path: Option<String>,
    #[serde(default)]
    pub workspace_folders: Option<Vec<WorkspaceFolder>>,
    #[serde(default)]
    pub initialization_options: Option<Value>,
    #[serde(default)]
    pub capabilities: Option<Value>,
}

impl InitializeParams {
    /// True when the client advertises `textDocument.completion.completionItem.snippetSupport: true`.
    pub fn supports_snippets(&self) -> bool {
        self.capabilities
            .as_ref()
            .and_then(|caps| caps.pointer("/textDocument/completion/completionItem/snippetSupport"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    }
}

/// One watched file event inside `workspace/didChangeWatchedFiles`.
#[derive(Clone, Debug, Deserialize)]
pub struct FileEvent {
    pub uri: String,
}

/// Parameters for `workspace/didChangeWatchedFiles`.
#[derive(Clone, Debug, Deserialize)]
pub struct DidChangeWatchedFilesParams {
    pub changes: Vec<FileEvent>,
}

/// Parameters for position-based requests (`completion`, `hover`, `definition`).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDocumentPositionParams {
    pub text_document: TextDocumentIdentifier,
    pub position: Position,
}

/// Context flags for `textDocument/references`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceContext {
    #[serde(default)]
    pub include_declaration: bool,
}

/// Parameters for `textDocument/references`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceParams {
    pub text_document: TextDocumentIdentifier,
    pub position: Position,
    #[serde(default)]
    pub context: ReferenceContext,
}

/// Context payload for `textDocument/codeAction`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeActionContext {
    #[serde(default)]
    pub diagnostics: Vec<LspDiagnostic>,
    #[serde(default)]
    pub only: Option<Vec<String>>,
}

/// Parameters for `textDocument/codeAction`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeActionParams {
    pub text_document: TextDocumentIdentifier,
    pub range: Range,
    #[serde(default)]
    pub context: CodeActionContext,
}

/// Text document identifier with an optional version for versioned workspace edits.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OptionalVersionedTextDocumentIdentifier {
    pub uri: String,
    pub version: Option<i64>,
}

/// One versioned text document edit inside a [`WorkspaceEdit`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDocumentEdit {
    pub text_document: OptionalVersionedTextDocumentIdentifier,
    pub edits: Vec<TextEdit>,
}

/// LSP 3.17 versioned workspace edit returned by quick-fix code actions.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEdit {
    pub document_changes: Vec<TextDocumentEdit>,
}

/// One quick-fix code action returned by `textDocument/codeAction`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeAction {
    pub title: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagnostics: Option<Vec<LspDiagnostic>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_preferred: Option<bool>,
    pub edit: WorkspaceEdit,
}

/// Markdown or plain-text markup block.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MarkupContent {
    /// `"markdown"` or `"plaintext"`.
    pub kind: String,
    pub value: String,
}

impl MarkupContent {
    /// Creates a Markdown markup block.
    pub fn markdown(value: impl Into<String>) -> Self {
        Self {
            kind: "markdown".to_string(),
            value: value.into(),
        }
    }
}

/// One text replacement inside a document.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEdit {
    pub range: Range,
    pub new_text: String,
}

/// One LSP completion suggestion.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionItem {
    pub label: String,
    /// LSP `CompletionItemKind`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<u32>,
    /// Short type signature or detail string.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Rich documentation shown in the completion popup.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub documentation: Option<MarkupContent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deprecated: Option<bool>,
    /// Text inserted on accept.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub insert_text: Option<String>,
    /// Insert text format (`1` plain text, `2` snippet).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub insert_text_format: Option<u32>,
    /// Exact replacement edit when the completion spans a trigger character such as `@`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_edit: Option<TextEdit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_text: Option<String>,
}

impl CompletionItem {
    /// Creates a plain-text completion item whose insert text matches `label`.
    pub fn plain(label: impl Into<String>, kind: u32, detail: impl Into<String>) -> Self {
        let label = label.into();
        Self {
            insert_text: Some(label.clone()),
            insert_text_format: Some(INSERT_TEXT_FORMAT_PLAIN),
            label,
            kind: Some(kind),
            detail: Some(detail.into()),
            ..Self::default()
        }
    }
}

/// A list of completion items returned by `textDocument/completion`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionList {
    /// Whether further typing should re-query the server.
    pub is_incomplete: bool,
    pub items: Vec<CompletionItem>,
}

/// Result of `textDocument/hover`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hover {
    pub contents: MarkupContent,
    /// Highlighted symbol range.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<Range>,
}

/// Link to online documentation for a diagnostic code.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CodeDescription {
    /// Target URL.
    pub href: String,
}

/// Secondary location attached to an LSP diagnostic.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiagnosticRelatedInformation {
    pub location: Location,
    /// Explanation of the secondary location.
    pub message: String,
}

/// One diagnostic published via `textDocument/publishDiagnostics`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspDiagnostic {
    pub range: Range,
    /// Severity (`1` error, `2` warning, `3` info).
    pub severity: u32,
    /// Stable diagnostic code (`FLM1001`, etc.).
    pub code: String,
    /// Link to the code's documentation page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code_description: Option<CodeDescription>,
    /// Diagnostic producer (`"flamme"`).
    pub source: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub related_information: Option<Vec<DiagnosticRelatedInformation>>,
}

/// Payload for `textDocument/publishDiagnostics`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublishDiagnosticsParams {
    pub uri: String,
    /// Optional document version when open.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<i64>,
    pub diagnostics: Vec<LspDiagnostic>,
}

/// Reads one `Content-Length`-framed JSON-RPC payload from `reader`.
///
/// Returns `Ok(None)` on clean EOF between messages.
pub fn read_message<R: BufRead + ?Sized>(reader: &mut R) -> io::Result<Option<String>> {
    let mut content_length: Option<usize> = None;
    let mut saw_header = false;
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line)?;
        if read == 0 {
            if !saw_header {
                return Ok(None);
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "unexpected EOF while reading LSP headers",
            ));
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            if saw_header {
                break;
            }
            continue;
        }
        saw_header = true;
        if let Some((name, value)) = trimmed.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-length") {
                let parsed = value.trim().parse::<usize>().map_err(|error| {
                    io::Error::new(
                        io::ErrorKind::InvalidData,
                        format!("invalid Content-Length header: {error}"),
                    )
                })?;
                content_length = Some(parsed);
            }
        }
    }
    let length = content_length.ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidData, "missing Content-Length header")
    })?;
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body)?;
    String::from_utf8(body)
        .map(Some)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

/// Writes one `Content-Length`-framed JSON-RPC payload to `writer` and flushes.
pub fn write_message<W: Write + ?Sized>(writer: &mut W, payload: &str) -> io::Result<()> {
    write!(
        writer,
        "Content-Length: {}\r\n\r\n{}",
        payload.len(),
        payload
    )?;
    writer.flush()
}
