//! Automated LSP 3.17 protocol tests for `flamme-lsp`.
//!
//! Covers lifecycle transitions, schema field completion, Flamme directive completion,
//! hover documentation, fragment spread go-to-definition, real-time FLM diagnostic
//! updates on edit across `.gql`, `.vue`, and `.ts` files, and the stdio binary.

use std::fs;
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use flamme_lsp::LspServer;
use flamme_lsp::protocol::{read_message, write_message};
use flamme_lsp::uri::path_to_uri;
use serde_json::{Value, json};

const TEST_SCHEMA: &str = r#"
"""Root query entry point."""
type Query {
  """Look up a single species by id."""
  species(id: Int!, delay: Int): Species
  """User's favorite species list."""
  favorites: [Species!]!
}

type Mutation {
  toggleFavorite(id: Int!): ToggleFavoriteOutput!
}

type ToggleFavoriteOutput {
  species: Species!
}

"""A Pokémon species record."""
type Species {
  """Unique species identifier."""
  id: Int!
  """Display name of the species."""
  name: String!
  """Pokedex flavor description."""
  flavor_text: String!
  """Sprite URLs for the species."""
  sprites: SpeciesSprites!
  """Paginated moves learnset."""
  moves(first: Int, after: String, last: Int, before: String): SpeciesMoveConnection!
}

type SpeciesSprites {
  """Front-facing sprite URL."""
  front: String!
  """Back-facing sprite URL."""
  back: String!
}

type SpeciesMoveConnection {
  edges: [SpeciesMoveEdge!]!
  pageInfo: PageInfo!
}

type SpeciesMoveEdge {
  cursor: String!
  node: SpeciesMove!
}

type SpeciesMove {
  learned_at: Int!
  method: String!
}

type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}
"#;

/// Temporary fixture project deleted automatically on drop.
struct TempWorkspace {
    dir: PathBuf,
}

impl TempWorkspace {
    fn new(label: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "flamme-lsp-test-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(dir.join("src/components")).expect("create fixture dirs");
        fs::write(dir.join("schema.graphql"), TEST_SCHEMA).expect("write schema");
        fs::write(
            dir.join("flamme.config.json"),
            json!({
                "schemaPath": "./schema.graphql",
                "include": ["src/**/*.{vue,ts,gql,graphql}"]
            })
            .to_string(),
        )
        .expect("write flamme.config.json");
        Self { dir }
    }

    fn write(&self, rel: &str, content: &str) -> String {
        let abs = self.dir.join(rel);
        if let Some(parent) = abs.parent() {
            fs::create_dir_all(parent).expect("create parent dirs");
        }
        fs::write(&abs, content).expect("write fixture file");
        path_to_uri(&abs.to_string_lossy())
    }

    fn root_uri(&self) -> String {
        path_to_uri(&self.dir.to_string_lossy())
    }

    fn path(&self) -> &Path {
        &self.dir
    }
}

impl Drop for TempWorkspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn send(server: &mut LspServer, payload: Value) -> Vec<Value> {
    server
        .handle_message(&payload.to_string())
        .into_iter()
        .map(|raw| serde_json::from_str(&raw).expect("valid JSON-RPC output"))
        .collect()
}

fn init_server(workspace: &TempWorkspace) -> LspServer {
    let mut server = LspServer::new();
    let init_responses = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "rootUri": workspace.root_uri(),
                "capabilities": {}
            }
        }),
    );
    assert_eq!(init_responses.len(), 1);
    assert_eq!(
        init_responses[0]["result"]["serverInfo"]["name"],
        "flamme-lsp"
    );
    assert_eq!(
        init_responses[0]["result"]["capabilities"]["hoverProvider"],
        true
    );
    assert_eq!(
        init_responses[0]["result"]["capabilities"]["definitionProvider"],
        true
    );
    let _ = send(
        &mut server,
        json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }),
    );
    server
}

fn labels_of(response: &Value) -> Vec<String> {
    response["result"]["items"]
        .as_array()
        .expect("completion items array")
        .iter()
        .filter_map(|item| item["label"].as_str().map(String::from))
        .collect()
}

#[test]
fn lifecycle_state_machine_enforces_lsp_handshake_and_shutdown() {
    let ws = TempWorkspace::new("lifecycle");
    let mut server = LspServer::new();

    let pre_init = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": "file:///tmp/x.gql" },
                "position": { "line": 0, "character": 0 }
            }
        }),
    );
    assert_eq!(pre_init[0]["error"]["code"], -32002);

    let _ = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "initialize",
            "params": { "rootUri": ws.root_uri() }
        }),
    );

    let double_init = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "initialize",
            "params": { "rootUri": ws.root_uri() }
        }),
    );
    assert_eq!(double_init[0]["error"]["code"], -32600);

    let shutdown = send(
        &mut server,
        json!({ "jsonrpc": "2.0", "id": 4, "method": "shutdown" }),
    );
    assert_eq!(shutdown[0]["result"], Value::Null);
    assert_eq!(server.exit_code(), None);

    let post_shutdown = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": "file:///tmp/x.gql" },
                "position": { "line": 0, "character": 0 }
            }
        }),
    );
    assert_eq!(post_shutdown[0]["error"]["code"], -32600);

    let _ = send(&mut server, json!({ "jsonrpc": "2.0", "method": "exit" }));
    assert_eq!(server.exit_code(), Some(0));

    let mut unclean = LspServer::new();
    let _ = send(&mut unclean, json!({ "jsonrpc": "2.0", "method": "exit" }));
    assert_eq!(unclean.exit_code(), Some(1));
}

#[test]
fn schema_field_and_directive_completion_work_in_gql_vue_and_ts() {
    let ws = TempWorkspace::new("completion");
    let sprite_vue_uri = ws.write(
        "src/components/SpriteInfo.vue",
        r#"<script setup lang="ts">
import { graphql } from '$flamme';

const SpriteInfo = graphql(`
  fragment SpriteInfo on Species {
    id
    name
    sprites {
      fr
    }
  }
`);
</script>
"#,
    );
    let page_gql_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) @ {\n  species(id: $id) {\n    id\n    fl\n    moves(first: 1) @ {\n      edges {\n        node {\n          learned_at\n        }\n      }\n    }\n    ...SpriteInfo @\n  }\n}\n",
    );
    let ts_uri = ws.write(
        "src/favorites.ts",
        r#"import { graphql } from '$flamme';

export const Favorites = graphql(`
  query Favorites {
    favorites @list(name: "Favs") {
      id
      ...Sp
    }
  }
`);
"#,
    );

    let mut server = init_server(&ws);

    let nested_vue = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": sprite_vue_uri },
                "position": { "line": 8, "character": 8 }
            }
        }),
    );
    assert_eq!(labels_of(&nested_vue[0]), vec!["front"]);

    let field_gql = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": page_gql_uri },
                "position": { "line": 3, "character": 6 }
            }
        }),
    );
    assert_eq!(labels_of(&field_gql[0]), vec!["flavor_text"]);

    let query_dirs = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 12,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": page_gql_uri },
                "position": { "line": 0, "character": 27 }
            }
        }),
    );
    let query_dir_labels = labels_of(&query_dirs[0]);
    assert!(query_dir_labels.contains(&"@loading".to_string()));
    assert!(query_dir_labels.contains(&"@cache".to_string()));
    assert!(query_dir_labels.contains(&"@dedupe".to_string()));

    let field_dirs = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 13,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": page_gql_uri },
                "position": { "line": 4, "character": 21 }
            }
        }),
    );
    let field_dir_labels = labels_of(&field_dirs[0]);
    assert!(field_dir_labels.contains(&"@paginate".to_string()));
    assert!(field_dir_labels.contains(&"@list".to_string()));
    assert!(field_dir_labels.contains(&"@loading".to_string()));
    assert!(field_dir_labels.contains(&"@required".to_string()));
    assert!(field_dir_labels.contains(&"@stream".to_string()));

    let spread_dirs = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 14,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": page_gql_uri },
                "position": { "line": 11, "character": 19 }
            }
        }),
    );
    let spread_dir_labels = labels_of(&spread_dirs[0]);
    assert!(spread_dir_labels.contains(&"@as".to_string()));
    assert!(spread_dir_labels.contains(&"@required".to_string()));
    assert!(spread_dir_labels.contains(&"@defer".to_string()));
    assert!(spread_dir_labels.contains(&"@loading".to_string()));
    assert!(spread_dir_labels.contains(&"@mask_disable".to_string()));

    let ts_spread = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 15,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": ts_uri },
                "position": { "line": 6, "character": 11 }
            }
        }),
    );
    assert_eq!(labels_of(&ts_spread[0]), vec!["SpriteInfo"]);
}

#[test]
fn hover_and_fragment_go_to_definition_work_across_gql_vue_and_ts() {
    let ws = TempWorkspace::new("hover-def");
    let sprite_vue_uri = ws.write(
        "src/components/SpriteInfo.vue",
        r#"<script setup lang="ts">
import { graphql } from '$flamme';

export const SpriteInfo = graphql(`
  fragment SpriteInfo on Species {
    id
    name
    sprites {
      front
    }
  }
`);
</script>
"#,
    );
    let info_gql_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) @loading {\n  species(id: $id) {\n    id\n    name\n    ...SpriteInfo @defer(label: \"sprite\")\n  }\n}\n",
    );
    let ts_uri = ws.write(
        "src/summary.ts",
        r#"import { graphql } from '$flamme';

export const Summary = graphql(`
  query Summary {
    favorites {
      id
      ...SpriteInfo
    }
  }
`);
"#,
    );

    let mut server = init_server(&ws);

    let field_hover = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 20,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": info_gql_uri },
                "position": { "line": 1, "character": 4 }
            }
        }),
    );
    let field_md = field_hover[0]["result"]["contents"]["value"]
        .as_str()
        .expect("hover text");
    assert!(field_md.contains("Query.species(id: Int!, delay: Int): Species"));
    assert!(field_md.contains("Look up a single species by id."));

    let dir_hover = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 21,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": info_gql_uri },
                "position": { "line": 4, "character": 20 }
            }
        }),
    );
    let dir_md = dir_hover[0]["result"]["contents"]["value"]
        .as_str()
        .expect("directive hover");
    assert!(dir_md.contains("directive @defer"));

    let spread_hover = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 22,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": info_gql_uri },
                "position": { "line": 4, "character": 10 }
            }
        }),
    );
    let spread_md = spread_hover[0]["result"]["contents"]["value"]
        .as_str()
        .expect("spread hover");
    assert!(spread_md.contains("fragment SpriteInfo on Species"));
    assert!(spread_md.contains("src/components/SpriteInfo.vue"));

    let def_from_gql = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 23,
            "method": "textDocument/definition",
            "params": {
                "textDocument": { "uri": info_gql_uri },
                "position": { "line": 4, "character": 10 }
            }
        }),
    );
    assert_eq!(def_from_gql[0]["result"]["uri"], sprite_vue_uri);
    assert_eq!(def_from_gql[0]["result"]["range"]["start"]["line"], 4);
    assert_eq!(def_from_gql[0]["result"]["range"]["start"]["character"], 11);

    let def_from_ts = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 24,
            "method": "textDocument/definition",
            "params": {
                "textDocument": { "uri": ts_uri },
                "position": { "line": 6, "character": 12 }
            }
        }),
    );
    assert_eq!(def_from_ts[0]["result"]["uri"], sprite_vue_uri);
    assert_eq!(def_from_ts[0]["result"]["range"]["start"]["line"], 4);

    let schema_uri = path_to_uri(&ws.path().join("schema.graphql").to_string_lossy());
    let def_type = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 25,
            "method": "textDocument/definition",
            "params": {
                "textDocument": { "uri": sprite_vue_uri },
                "position": { "line": 4, "character": 27 }
            }
        }),
    );
    assert_eq!(def_type[0]["result"]["uri"], schema_uri);
}

#[test]
fn diagnostics_update_live_on_edit_and_clear_when_fixed() {
    let ws = TempWorkspace::new("diagnostics");
    let info_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    doesNotExist\n  }\n}\n",
    );
    let vue_uri = ws.write(
        "src/components/Bad.vue",
        r#"<script setup lang="ts">
import { graphql } from '$flamme';

const Bad = graphql(`
  fragment Bad on Species {
    id
    missingField
  }
`);
</script>
"#,
    );

    let mut server = init_server(&ws);

    let open_notifs = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": info_uri,
                    "languageId": "graphql",
                    "version": 1,
                    "text": "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    doesNotExist\n  }\n}\n"
                }
            }
        }),
    );
    let info_pub = open_notifs
        .iter()
        .find(|n| n["params"]["uri"] == info_uri)
        .expect("diagnostics published for Info.gql");
    let diags = info_pub["params"]["diagnostics"]
        .as_array()
        .expect("diagnostics array");
    assert!(!diags.is_empty());
    assert!(diags[0]["code"].as_str().unwrap_or("").starts_with("FLM"));
    assert_eq!(diags[0]["source"], "flamme");
    assert_eq!(diags[0]["range"]["start"]["line"], 3);

    let vue_pub = open_notifs
        .iter()
        .find(|n| n["params"]["uri"] == vue_uri)
        .expect("diagnostics published for Bad.vue");
    assert!(
        !vue_pub["params"]["diagnostics"]
            .as_array()
            .expect("vue diags")
            .is_empty()
    );

    let fix_gql = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didChange",
            "params": {
                "textDocument": { "uri": info_uri, "version": 2 },
                "contentChanges": [{
                    "text": "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    name\n    ...Bad\n  }\n}\n"
                }]
            }
        }),
    );
    let transitive_gql = fix_gql
        .iter()
        .find(|n| n["params"]["uri"] == info_uri)
        .expect("transitive diagnostic published for Info.gql while Bad.vue is broken");
    assert!(
        transitive_gql["params"]["diagnostics"]
            .as_array()
            .expect("gql diags")
            .iter()
            .any(|d| d["message"].as_str().unwrap_or("").contains("missingField"))
    );

    let fix_vue = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didChange",
            "params": {
                "textDocument": { "uri": vue_uri, "version": 2 },
                "contentChanges": [{
                    "text": "<script setup lang=\"ts\">\nimport { graphql } from '$flamme';\n\nconst Bad = graphql(`\n  fragment Bad on Species {\n    id\n    name\n  }\n`);\n</script>\n"
                }]
            }
        }),
    );
    let cleared_vue = fix_vue
        .iter()
        .find(|n| n["params"]["uri"] == vue_uri)
        .expect("cleared diagnostics published for Bad.vue");
    assert_eq!(cleared_vue["params"]["diagnostics"], json!([]));
    let cleared_gql = fix_vue
        .iter()
        .find(|n| n["params"]["uri"] == info_uri)
        .expect("cleared diagnostics published for Info.gql once Bad.vue is fixed");
    assert_eq!(cleared_gql["params"]["diagnostics"], json!([]));
}

#[test]
fn directive_argument_and_enum_completion_works() {
    let ws = TempWorkspace::new("directive-args");
    let gql_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) @cache(policy: ) {\n  species(id: $id) {\n    id\n    moves(first: 1) @paginate(mode: ) {\n      edges {\n        node {\n          learned_at\n        }\n      }\n    }\n  }\n}\n",
    );
    let mut server = init_server(&ws);

    let cache_policies = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 30,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": gql_uri },
                "position": { "line": 0, "character": 41 }
            }
        }),
    );
    let policy_labels = labels_of(&cache_policies[0]);
    assert!(policy_labels.contains(&"CacheOrNetwork".to_string()));
    assert!(policy_labels.contains(&"NetworkOnly".to_string()));

    let paginate_modes = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 31,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": gql_uri },
                "position": { "line": 3, "character": 36 }
            }
        }),
    );
    let mode_labels = labels_of(&paginate_modes[0]);
    assert!(mode_labels.contains(&"SinglePage".to_string()));
    assert!(mode_labels.contains(&"Infinite".to_string()));
}

#[test]
fn stdio_binary_handles_framed_lsp_session_end_to_end() {
    let ws = TempWorkspace::new("stdio");
    let query_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    na\n  }\n}\n",
    );

    let bin = env!("CARGO_BIN_EXE_flamme-lsp");
    let mut child = Command::new(bin)
        .arg("--stdio")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn flamme-lsp binary");

    let mut stdin = child.stdin.take().expect("child stdin");
    let mut stdout = BufReader::new(child.stdout.take().expect("child stdout"));

    let send_frame = |writer: &mut dyn Write, value: Value| {
        write_message(writer, &value.to_string()).expect("write framed LSP message");
    };

    send_frame(
        &mut stdin,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "rootUri": ws.root_uri() }
        }),
    );
    let init_raw = read_message(&mut stdout)
        .expect("read init")
        .expect("init body");
    let init_msg: Value = serde_json::from_str(&init_raw).expect("parse init");
    assert_eq!(init_msg["id"], 1);
    assert_eq!(init_msg["result"]["serverInfo"]["name"], "flamme-lsp");

    send_frame(
        &mut stdin,
        json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }),
    );
    let diag_raw = read_message(&mut stdout)
        .expect("read diag")
        .expect("diag body");
    let diag_msg: Value = serde_json::from_str(&diag_raw).expect("parse diag");
    assert_eq!(diag_msg["method"], "textDocument/publishDiagnostics");

    send_frame(
        &mut stdin,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": query_uri },
                "position": { "line": 3, "character": 6 }
            }
        }),
    );
    let comp_raw = read_message(&mut stdout)
        .expect("read completion")
        .expect("completion body");
    let comp_msg: Value = serde_json::from_str(&comp_raw).expect("parse completion");
    assert_eq!(labels_of(&comp_msg), vec!["name"]);

    send_frame(
        &mut stdin,
        json!({ "jsonrpc": "2.0", "id": 3, "method": "shutdown" }),
    );
    let shut_raw = read_message(&mut stdout)
        .expect("read shutdown")
        .expect("shutdown body");
    let shut_msg: Value = serde_json::from_str(&shut_raw).expect("parse shutdown");
    assert_eq!(shut_msg["id"], 3);
    assert_eq!(shut_msg["result"], Value::Null);

    send_frame(&mut stdin, json!({ "jsonrpc": "2.0", "method": "exit" }));
    drop(stdin);

    let status = child.wait().expect("wait for flamme-lsp exit");
    assert!(status.success(), "expected exit 0, got {status:?}");
}
