//! Explicit LSP 3.17 lifecycle state machine and JSON-RPC request dispatcher.

use serde_json::{Value, json};

use crate::protocol::{
    CodeActionParams, DidChangeTextDocumentParams, DidChangeWatchedFilesParams,
    DidCloseTextDocumentParams, DidOpenTextDocumentParams, DidSaveTextDocumentParams,
    ERROR_INVALID_PARAMS, ERROR_INVALID_REQUEST, ERROR_METHOD_NOT_FOUND, ERROR_PARSE_ERROR,
    ERROR_SERVER_NOT_INITIALIZED, IncomingMessage, InitializeParams, NotificationMessage,
    PublishDiagnosticsParams, ReferenceParams, ResponseMessage, TextDocumentPositionParams,
};
use crate::uri::uri_to_path;
use crate::workspace::{Workspace, WorkspacePreset};

/// Exhaustive LSP server lifecycle state machine.
enum ServerState {
    /// Waiting for `initialize`.
    Uninitialized { preset: Option<WorkspacePreset> },
    /// Initialized and serving editor requests.
    Running(Box<Workspace>),
    /// Received `shutdown`; waiting for `exit`.
    ShuttingDown,
    /// Received `exit`; process should terminate with `0` if `clean`, else `1`.
    Exited { clean: bool },
}

/// Stateful Flamme GraphQL Language Server driven by raw JSON-RPC payloads.
pub struct LspServer {
    state: ServerState,
}

impl Default for LspServer {
    fn default() -> Self {
        Self::new()
    }
}

impl LspServer {
    /// Creates an uninitialized server that discovers config/schema on `initialize`.
    pub fn new() -> Self {
        Self {
            state: ServerState::Uninitialized { preset: None },
        }
    }

    /// Creates an uninitialized server pre-loaded with a resolved config and schema SDL.
    pub fn with_preset(preset: WorkspacePreset) -> Self {
        Self {
            state: ServerState::Uninitialized {
                preset: Some(preset),
            },
        }
    }

    /// Returns the process exit code once `exit` has been received, or `None` while running.
    pub fn exit_code(&self) -> Option<i32> {
        match self.state {
            ServerState::Exited { clean: true } => Some(0),
            ServerState::Exited { clean: false } => Some(1),
            _ => None,
        }
    }

    /// Processes one JSON-RPC message string and returns zero or more outgoing JSON-RPC strings.
    pub fn handle_message(&mut self, raw: &str) -> Vec<String> {
        let message: IncomingMessage = match serde_json::from_str(raw) {
            Ok(msg) => msg,
            Err(error) => {
                return vec![serialize_response(ResponseMessage::err(
                    Value::Null,
                    ERROR_PARSE_ERROR,
                    format!("invalid JSON-RPC payload: {error}"),
                ))];
            }
        };
        self.dispatch(message)
    }

    /// Dispatches one parsed JSON-RPC message according to the current [`ServerState`].
    fn dispatch(&mut self, message: IncomingMessage) -> Vec<String> {
        let Some(method) = message.method else {
            return Vec::new();
        };

        if method == "exit" {
            let clean = matches!(self.state, ServerState::ShuttingDown);
            self.state = ServerState::Exited { clean };
            return Vec::new();
        }

        match &mut self.state {
            ServerState::Uninitialized { .. } => {
                if method == "initialize" {
                    let id = message.id.unwrap_or(Value::Null);
                    let params: InitializeParams = match message.params {
                        Some(value) => match serde_json::from_value(value) {
                            Ok(parsed) => parsed,
                            Err(error) => {
                                return vec![serialize_response(ResponseMessage::err(
                                    id,
                                    ERROR_INVALID_PARAMS,
                                    format!("invalid initialize params: {error}"),
                                ))];
                            }
                        },
                        None => InitializeParams::default(),
                    };
                    let root_dir = resolve_root_dir(&params);
                    let preset = match std::mem::replace(&mut self.state, ServerState::ShuttingDown)
                    {
                        ServerState::Uninitialized { preset } => preset,
                        _ => None,
                    };
                    let workspace = Workspace::load(
                        preset,
                        root_dir,
                        params.initialization_options.as_ref(),
                        params.supports_snippets(),
                    );
                    self.state = ServerState::Running(Box::new(workspace));
                    return vec![serialize_response(ResponseMessage::ok(
                        id,
                        initialize_result(),
                    ))];
                }
                if let Some(id) = message.id {
                    return vec![serialize_response(ResponseMessage::err(
                        id,
                        ERROR_SERVER_NOT_INITIALIZED,
                        "server has not been initialized",
                    ))];
                }
                Vec::new()
            }
            ServerState::ShuttingDown | ServerState::Exited { .. } => {
                if let Some(id) = message.id {
                    return vec![serialize_response(ResponseMessage::err(
                        id,
                        ERROR_INVALID_REQUEST,
                        "server is shutting down",
                    ))];
                }
                Vec::new()
            }
            ServerState::Running(workspace) => match method.as_str() {
                "initialize" => {
                    if let Some(id) = message.id {
                        return vec![serialize_response(ResponseMessage::err(
                            id,
                            ERROR_INVALID_REQUEST,
                            "server is already initialized",
                        ))];
                    }
                    Vec::new()
                }
                "initialized" => {
                    let diagnostics = workspace.recompute_diagnostics();
                    serialize_diagnostics(diagnostics)
                }
                "shutdown" => {
                    self.state = ServerState::ShuttingDown;
                    if let Some(id) = message.id {
                        return vec![serialize_response(ResponseMessage::ok(id, Value::Null))];
                    }
                    Vec::new()
                }
                "textDocument/didOpen" => {
                    let Ok(params) = parse_params::<DidOpenTextDocumentParams>(message.params)
                    else {
                        return Vec::new();
                    };
                    let doc = params.text_document;
                    let diagnostics = workspace.did_open(doc.uri, doc.version, doc.text);
                    serialize_diagnostics(diagnostics)
                }
                "textDocument/didChange" => {
                    let Ok(params) = parse_params::<DidChangeTextDocumentParams>(message.params)
                    else {
                        return Vec::new();
                    };
                    let diagnostics = workspace.did_change(
                        &params.text_document.uri,
                        params.text_document.version,
                        &params.content_changes,
                    );
                    serialize_diagnostics(diagnostics)
                }
                "textDocument/didSave" => {
                    let Ok(params) = parse_params::<DidSaveTextDocumentParams>(message.params)
                    else {
                        return Vec::new();
                    };
                    let diagnostics = workspace.did_save(&params.text_document.uri, params.text);
                    serialize_diagnostics(diagnostics)
                }
                "textDocument/didClose" => {
                    let Ok(params) = parse_params::<DidCloseTextDocumentParams>(message.params)
                    else {
                        return Vec::new();
                    };
                    let diagnostics = workspace.did_close(&params.text_document.uri);
                    serialize_diagnostics(diagnostics)
                }
                "workspace/didChangeWatchedFiles" => {
                    let Ok(params) = parse_params::<DidChangeWatchedFilesParams>(message.params)
                    else {
                        return Vec::new();
                    };
                    let uris: Vec<String> = params.changes.into_iter().map(|e| e.uri).collect();
                    let diagnostics = workspace.did_change_watched_files(&uris);
                    serialize_diagnostics(diagnostics)
                }
                "textDocument/completion" => {
                    let Some(id) = message.id else {
                        return Vec::new();
                    };
                    let params = match parse_params::<TextDocumentPositionParams>(message.params) {
                        Ok(parsed) => parsed,
                        Err(error) => {
                            return vec![serialize_response(ResponseMessage::err(
                                id,
                                ERROR_INVALID_PARAMS,
                                error,
                            ))];
                        }
                    };
                    let result = workspace
                        .completion(&params.text_document.uri, params.position)
                        .map(|list| serde_json::to_value(list).unwrap_or(Value::Null))
                        .unwrap_or(Value::Null);
                    vec![serialize_response(ResponseMessage::ok(id, result))]
                }
                "textDocument/hover" => {
                    let Some(id) = message.id else {
                        return Vec::new();
                    };
                    let params = match parse_params::<TextDocumentPositionParams>(message.params) {
                        Ok(parsed) => parsed,
                        Err(error) => {
                            return vec![serialize_response(ResponseMessage::err(
                                id,
                                ERROR_INVALID_PARAMS,
                                error,
                            ))];
                        }
                    };
                    let result = workspace
                        .hover(&params.text_document.uri, params.position)
                        .map(|hover| serde_json::to_value(hover).unwrap_or(Value::Null))
                        .unwrap_or(Value::Null);
                    vec![serialize_response(ResponseMessage::ok(id, result))]
                }
                "textDocument/definition" => {
                    let Some(id) = message.id else {
                        return Vec::new();
                    };
                    let params = match parse_params::<TextDocumentPositionParams>(message.params) {
                        Ok(parsed) => parsed,
                        Err(error) => {
                            return vec![serialize_response(ResponseMessage::err(
                                id,
                                ERROR_INVALID_PARAMS,
                                error,
                            ))];
                        }
                    };
                    let result = workspace
                        .definition(&params.text_document.uri, params.position)
                        .map(|loc| serde_json::to_value(loc).unwrap_or(Value::Null))
                        .unwrap_or(Value::Null);
                    vec![serialize_response(ResponseMessage::ok(id, result))]
                }
                "textDocument/references" => {
                    let Some(id) = message.id else {
                        return Vec::new();
                    };
                    let params = match parse_params::<ReferenceParams>(message.params) {
                        Ok(parsed) => parsed,
                        Err(error) => {
                            return vec![serialize_response(ResponseMessage::err(
                                id,
                                ERROR_INVALID_PARAMS,
                                error,
                            ))];
                        }
                    };
                    let result = workspace
                        .references(
                            &params.text_document.uri,
                            params.position,
                            params.context.include_declaration,
                        )
                        .map(|locs| serde_json::to_value(locs).unwrap_or(Value::Null))
                        .unwrap_or(Value::Null);
                    vec![serialize_response(ResponseMessage::ok(id, result))]
                }
                "textDocument/codeAction" => {
                    let Some(id) = message.id else {
                        return Vec::new();
                    };
                    let params = match parse_params::<CodeActionParams>(message.params) {
                        Ok(parsed) => parsed,
                        Err(error) => {
                            return vec![serialize_response(ResponseMessage::err(
                                id,
                                ERROR_INVALID_PARAMS,
                                error,
                            ))];
                        }
                    };
                    let result = workspace
                        .code_actions(&params.text_document.uri, params.range, &params.context)
                        .map(|actions| serde_json::to_value(actions).unwrap_or(Value::Null))
                        .unwrap_or_else(|| Value::Array(Vec::new()));
                    vec![serialize_response(ResponseMessage::ok(id, result))]
                }
                "$/cancelRequest" | "$/setTrace" => Vec::new(),
                _ => {
                    if let Some(id) = message.id {
                        return vec![serialize_response(ResponseMessage::err(
                            id,
                            ERROR_METHOD_NOT_FOUND,
                            format!("method not supported: {method}"),
                        ))];
                    }
                    Vec::new()
                }
            },
        }
    }
}

/// Capabilities advertised in the `initialize` response.
fn initialize_result() -> Value {
    json!({
        "capabilities": {
            "positionEncoding": "utf-16",
            "textDocumentSync": {
                "openClose": true,
                "change": 1,
                "save": { "includeText": true }
            },
            "completionProvider": {
                "triggerCharacters": [".", "@", ":", "(", "\"", "$"]
            },
            "hoverProvider": true,
            "definitionProvider": true,
            "referencesProvider": true,
            "codeActionProvider": {
                "codeActionKinds": ["quickfix"]
            }
        },
        "serverInfo": {
            "name": "flamme-lsp",
            "version": env!("CARGO_PKG_VERSION")
        }
    })
}

fn resolve_root_dir(params: &InitializeParams) -> Option<String> {
    if let Some(uri) = &params.root_uri {
        if let Some(path) = uri_to_path(uri) {
            return Some(path);
        }
    }
    if let Some(folders) = &params.workspace_folders {
        for folder in folders {
            if let Some(path) = uri_to_path(&folder.uri) {
                return Some(path);
            }
        }
    }
    params.root_path.clone()
}

fn parse_params<T: serde::de::DeserializeOwned>(params: Option<Value>) -> Result<T, String> {
    let value = params.ok_or_else(|| "missing params".to_string())?;
    serde_json::from_value(value).map_err(|error| format!("invalid params: {error}"))
}

fn serialize_response(response: ResponseMessage) -> String {
    serde_json::to_string(&response).unwrap_or_else(|_| {
        r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"serialization error"}}"#
            .to_string()
    })
}

/// Serializes `textDocument/publishDiagnostics` notifications.
fn serialize_diagnostics(entries: Vec<PublishDiagnosticsParams>) -> Vec<String> {
    entries
        .into_iter()
        .filter_map(|params| {
            let value = serde_json::to_value(params).ok()?;
            serde_json::to_string(&NotificationMessage::new(
                "textDocument/publishDiagnostics",
                value,
            ))
            .ok()
        })
        .collect()
}
