//! Automated LSP 3.17 protocol tests for `flamme-lsp`.
//!
//! Covers lifecycle transitions, schema field completion, Flamme directive completion,
//! hover documentation, fragment spread go-to-definition, real-time FLM diagnostic
//! updates on edit across `.gql`, `.vue`, and `.ts` files, and the stdio binary.

use std::fs;
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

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
    assert_eq!(
        init_responses[0]["result"]["capabilities"]["referencesProvider"],
        true
    );
    assert_eq!(
        init_responses[0]["result"]["capabilities"]["codeActionProvider"]["codeActionKinds"],
        json!(["quickfix"])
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
fn excluded_files_are_ignored_in_overlays_and_requests() {
    let ws = TempWorkspace::new("excluded");
    let valid_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    ...Ex\n  }\n}\n",
    );
    let excluded_uri = ws.write(
        "other/External.gql",
        "fragment ExternalFrag on Species {\n  nonExistentField\n}\n",
    );

    let mut server = init_server(&ws);

    let open_notifs = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": excluded_uri,
                    "languageId": "graphql",
                    "version": 1,
                    "text": "fragment ExternalFrag on Species {\n  nonExistentField\n}\n"
                }
            }
        }),
    );
    assert!(open_notifs.is_empty());

    let excluded_comp = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 40,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": excluded_uri },
                "position": { "line": 1, "character": 2 }
            }
        }),
    );
    assert_eq!(excluded_comp[0]["result"], Value::Null);

    let valid_spread_comp = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 41,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": valid_uri },
                "position": { "line": 3, "character": 9 }
            }
        }),
    );
    assert!(labels_of(&valid_spread_comp[0]).is_empty());

    let outside_dir =
        std::env::temp_dir().join(format!("flamme-lsp-outside-{}", std::process::id()));
    let _ = fs::create_dir_all(&outside_dir);
    let outside_file = outside_dir.join("Outside.gql");
    fs::write(&outside_file, "fragment OutsideFrag on Species { id }\n").expect("write outside");
    let outside_uri = path_to_uri(&outside_file.to_string_lossy());
    let mut broad_server = LspServer::with_preset(flamme_lsp::WorkspacePreset {
        config: Some(flamme_core::RustConfig {
            project_dir: ws.path().to_string_lossy().into_owned(),
            include: vec!["**/*.gql".to_string()],
            ..flamme_core::RustConfig::default()
        }),
        schema_sdl: Some(TEST_SCHEMA.to_string()),
        schema_file: Some(ws.path().join("schema.json").to_string_lossy().into_owned()),
    });
    let _ = send(
        &mut broad_server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "rootUri": ws.root_uri() }
        }),
    );
    let outside_open = send(
        &mut broad_server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": outside_uri,
                    "languageId": "graphql",
                    "version": 1,
                    "text": "fragment OutsideFrag on Species { id }\n"
                }
            }
        }),
    );
    assert!(outside_open.is_empty());
    let outside_comp = send(
        &mut broad_server,
        json!({
            "jsonrpc": "2.0",
            "id": 42,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": outside_uri },
                "position": { "line": 0, "character": 34 }
            }
        }),
    );
    assert_eq!(outside_comp[0]["result"], Value::Null);

    let json_schema_path = ws.path().join("schema.json");
    fs::write(&json_schema_path, r#"{"__schema":{}}"#).expect("write schema.json");
    let json_schema_uri = path_to_uri(&json_schema_path.to_string_lossy());
    let _ = send(
        &mut broad_server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didClose",
            "params": { "textDocument": { "uri": json_schema_uri } }
        }),
    );
    let valid_comp = send(
        &mut broad_server,
        json!({
            "jsonrpc": "2.0",
            "id": 43,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": valid_uri },
                "position": { "line": 2, "character": 4 }
            }
        }),
    );
    assert!(labels_of(&valid_comp[0]).contains(&"name".to_string()));
    let _ = fs::remove_dir_all(&outside_dir);
}

#[test]
fn discarded_schema_edits_restore_disk_schema_on_close() {
    let ws = TempWorkspace::new("schema-close");
    let query_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    na\n  }\n}\n",
    );
    let schema_uri = path_to_uri(&ws.path().join("schema.graphql").to_string_lossy());
    let mut server = init_server(&ws);

    let broken_notifs = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": schema_uri,
                    "languageId": "graphql",
                    "version": 1,
                    "text": "type Query { broken"
                }
            }
        }),
    );
    assert!(broken_notifs.iter().any(|n| {
        n["params"]["diagnostics"]
            .as_array()
            .is_some_and(|d| d.iter().any(|item| item["code"] == "FLM2002"))
    }));

    let comp_while_broken = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 50,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": query_uri },
                "position": { "line": 3, "character": 6 }
            }
        }),
    );
    assert_eq!(comp_while_broken[0]["result"], Value::Null);

    let _ = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didClose",
            "params": { "textDocument": { "uri": schema_uri } }
        }),
    );

    let comp_after_close = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 51,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": query_uri },
                "position": { "line": 3, "character": 6 }
            }
        }),
    );
    assert_eq!(labels_of(&comp_after_close[0]), vec!["name"]);
}

#[test]
fn input_object_arguments_preserve_nested_field_completion() {
    let ws = TempWorkspace::new("input-object");
    let query_uri = ws.write(
        "src/Info.gql",
        "query Info {\n  species(filter: { active: true }) {\n    fl\n  }\n}\n",
    );
    let mut server = init_server(&ws);

    let comp = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "id": 60,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": query_uri },
                "position": { "line": 2, "character": 6 }
            }
        }),
    );
    assert_eq!(labels_of(&comp[0]), vec!["flavor_text"]);
}

#[test]
fn directive_snippets_respect_client_snippet_support_capability() {
    let ws = TempWorkspace::new("snippets");
    let query_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    moves(first: 1) @pag\n  }\n}\n",
    );

    let mut plain_server = init_server(&ws);
    let plain_comp = send(
        &mut plain_server,
        json!({
            "jsonrpc": "2.0",
            "id": 70,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": query_uri },
                "position": { "line": 2, "character": 24 }
            }
        }),
    );
    let plain_item = &plain_comp[0]["result"]["items"][0];
    assert_eq!(plain_item["label"], "@paginate");
    assert_eq!(plain_item["insertText"], "paginate");
    assert_eq!(plain_item["insertTextFormat"], 1);
    assert_eq!(plain_item["textEdit"]["newText"], "@paginate");

    let mut snippet_server = LspServer::new();
    let _ = send(
        &mut snippet_server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "rootUri": ws.root_uri(),
                "capabilities": {
                    "textDocument": {
                        "completion": {
                            "completionItem": { "snippetSupport": true }
                        }
                    }
                }
            }
        }),
    );
    let snippet_comp = send(
        &mut snippet_server,
        json!({
            "jsonrpc": "2.0",
            "id": 71,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": query_uri },
                "position": { "line": 2, "character": 24 }
            }
        }),
    );
    let snippet_item = &snippet_comp[0]["result"]["items"][0];
    assert_eq!(snippet_item["label"], "@paginate");
    assert_eq!(snippet_item["insertTextFormat"], 2);
    assert!(
        snippet_item["textEdit"]["newText"]
            .as_str()
            .unwrap_or("")
            .contains("${1|")
    );
}

/// Ensures the spawned `flamme-lsp` child process is always reaped on drop.
struct ChildGuard(Child);

impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn stdio_binary_handles_framed_lsp_session_end_to_end() {
    let ws = TempWorkspace::new("stdio");
    let query_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    na\n  }\n}\n",
    );

    let bin = env!("CARGO_BIN_EXE_flamme-lsp");
    let child = Command::new(bin)
        .arg("--stdio")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn flamme-lsp binary");
    let mut guard = ChildGuard(child);

    let mut stdin = guard.0.stdin.take().expect("child stdin");
    let stdout = guard.0.stdout.take().expect("child stdout");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(msg)) = read_message(&mut reader) {
            if tx.send(msg).is_err() {
                break;
            }
        }
    });

    let read_next = || -> Value {
        let raw = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("timed out waiting for flamme-lsp response");
        serde_json::from_str(&raw).expect("parse JSON-RPC message")
    };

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
    let init_msg = read_next();
    assert_eq!(init_msg["id"], 1);
    assert_eq!(init_msg["result"]["serverInfo"]["name"], "flamme-lsp");

    send_frame(
        &mut stdin,
        json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }),
    );
    let diag_msg = read_next();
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
    let comp_msg = read_next();
    assert_eq!(labels_of(&comp_msg), vec!["name"]);

    send_frame(
        &mut stdin,
        json!({ "jsonrpc": "2.0", "id": 3, "method": "shutdown" }),
    );
    let shut_msg = read_next();
    assert_eq!(shut_msg["id"], 3);
    assert_eq!(shut_msg["result"], Value::Null);

    send_frame(&mut stdin, json!({ "jsonrpc": "2.0", "method": "exit" }));
    drop(stdin);

    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    let status = loop {
        if let Some(status) = guard.0.try_wait().expect("poll flamme-lsp exit") {
            break status;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "timed out waiting for flamme-lsp process exit"
        );
        std::thread::sleep(Duration::from_millis(10));
    };
    assert!(status.success(), "expected exit 0, got {status:?}");
}

fn locations_of(response: &Value) -> Vec<(String, u64, u64, u64, u64)> {
    response["result"]
        .as_array()
        .expect("references location array")
        .iter()
        .map(|loc| {
            (
                loc["uri"].as_str().expect("uri").to_string(),
                loc["range"]["start"]["line"].as_u64().expect("start line"),
                loc["range"]["start"]["character"]
                    .as_u64()
                    .expect("start char"),
                loc["range"]["end"]["line"].as_u64().expect("end line"),
                loc["range"]["end"]["character"].as_u64().expect("end char"),
            )
        })
        .collect()
}

fn request_references(
    server: &mut LspServer,
    id: u64,
    uri: &str,
    line: u64,
    character: u64,
    include_declaration: bool,
) -> Value {
    send(
        server,
        json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "textDocument/references",
            "params": {
                "textDocument": { "uri": uri },
                "position": { "line": line, "character": character },
                "context": { "includeDeclaration": include_declaration }
            }
        }),
    )
    .into_iter()
    .next()
    .expect("references response")
}

#[test]
fn references_finds_fragments_and_schema_fields_across_gql_vue_fragment_ts_and_schema() {
    let ws = TempWorkspace::new("references");
    let card_vue_uri = ws.write(
        "src/components/Card.vue",
        concat!(
            "<template><div>🔥 Pokémon</div></template><fragment lang=\"graphql\">fragment Card on Species {\n",
            "  id\n",
            "  # 🔥 é\n",
            "  displayName: name\n",
            "  flavor_text\n",
            "}\n",
            "</fragment>\n",
        ),
    );
    let info_gql_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    name\n    ...Card\n  }\n}\n",
    );
    let list_ts_uri = ws.write(
        "src/list.ts",
        r#"import { graphql } from '$flamme';

export const List = graphql(`
  query List {
    favorites {
      id
      label: name
      ...Card
    }
  }
`);
"#,
    );
    let schema_uri = path_to_uri(&ws.path().join("schema.graphql").to_string_lossy());

    let mut server = init_server(&ws);

    let line0 = "<template><div>🔥 Pokémon</div></template><fragment lang=\"graphql\">fragment Card on Species {";
    let card_def_start: u64 = line0[..line0.find("Card").unwrap()].encode_utf16().count() as u64;
    let card_def_end = card_def_start + 4;
    let species_on_start: u64 = line0[..line0.find("Species").unwrap()]
        .encode_utf16()
        .count() as u64;

    let frag_refs_no_decl =
        request_references(&mut server, 100, &card_vue_uri, 0, card_def_start + 1, false);
    let mut expected_spreads = vec![
        (info_gql_uri.clone(), 4, 7, 4, 11),
        (list_ts_uri.clone(), 7, 9, 7, 13),
    ];
    expected_spreads.sort();
    assert_eq!(locations_of(&frag_refs_no_decl), expected_spreads);

    let frag_refs_with_decl = request_references(&mut server, 101, &info_gql_uri, 4, 8, true);
    let mut expected_with_decl = expected_spreads.clone();
    expected_with_decl.push((card_vue_uri.clone(), 0, card_def_start, 0, card_def_end));
    expected_with_decl.sort();
    assert_eq!(locations_of(&frag_refs_with_decl), expected_with_decl);

    let schema_name_line = TEST_SCHEMA
        .lines()
        .position(|line| line.contains("name: String!"))
        .expect("Species.name line") as u64;
    let schema_name_col = TEST_SCHEMA
        .lines()
        .nth(schema_name_line as usize)
        .unwrap()
        .find("name")
        .unwrap() as u64;

    let field_refs_from_schema = request_references(
        &mut server,
        102,
        &schema_uri,
        schema_name_line,
        schema_name_col + 1,
        false,
    );
    let mut expected_name_refs = vec![
        (card_vue_uri.clone(), 3, 15, 3, 19),
        (info_gql_uri.clone(), 3, 4, 3, 8),
        (list_ts_uri.clone(), 6, 13, 6, 17),
    ];
    expected_name_refs.sort();
    assert_eq!(locations_of(&field_refs_from_schema), expected_name_refs);

    let field_refs_from_aliased_vue =
        request_references(&mut server, 103, &card_vue_uri, 3, 16, true);
    let mut expected_name_with_decl = expected_name_refs.clone();
    expected_name_with_decl.push((
        schema_uri.clone(),
        schema_name_line,
        schema_name_col,
        schema_name_line,
        schema_name_col + 4,
    ));
    expected_name_with_decl.sort();
    assert_eq!(
        locations_of(&field_refs_from_aliased_vue),
        expected_name_with_decl
    );

    let alias_cursor = request_references(&mut server, 104, &card_vue_uri, 3, 5, false);
    assert_eq!(alias_cursor["result"], Value::Null);

    let type_refs_from_vue =
        request_references(&mut server, 105, &card_vue_uri, 0, species_on_start + 2, false);
    let mut expected_type_refs = vec![
        (schema_uri.clone(), 4, 33, 4, 40),
        (schema_uri.clone(), 6, 14, 6, 21),
        (schema_uri.clone(), 14, 11, 14, 18),
        (
            card_vue_uri.clone(),
            0,
            species_on_start,
            0,
            species_on_start + 7,
        ),
    ];
    expected_type_refs.sort();
    assert_eq!(locations_of(&type_refs_from_vue), expected_type_refs);

    let schema_species_line = TEST_SCHEMA
        .lines()
        .position(|line| line.starts_with("type Species {"))
        .expect("type Species line") as u64;
    let type_refs_with_decl =
        request_references(&mut server, 106, &schema_uri, schema_species_line, 6, true);
    let mut expected_type_with_decl = expected_type_refs;
    expected_type_with_decl.push((
        schema_uri.clone(),
        schema_species_line,
        5,
        schema_species_line,
        12,
    ));
    expected_type_with_decl.sort();
    assert_eq!(locations_of(&type_refs_with_decl), expected_type_with_decl);
}

#[test]
fn references_tracks_unsaved_editor_overlays_and_reverts_on_close() {
    let ws = TempWorkspace::new("references-overlay");
    let card_vue_uri = ws.write(
        "src/components/Card.vue",
        "<template><div /></template>\n<fragment lang=\"graphql\">\nfragment Card on Species {\n  id\n}\n</fragment>\n",
    );
    let info_gql_uri = ws.write(
        "src/Info.gql",
        "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n  }\n}\n",
    );
    let schema_uri = path_to_uri(&ws.path().join("schema.graphql").to_string_lossy());

    let mut server = init_server(&ws);

    let initial = request_references(&mut server, 110, &card_vue_uri, 2, 10, false);
    assert!(locations_of(&initial).is_empty());

    let _ = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": info_gql_uri,
                    "languageId": "graphql",
                    "version": 1,
                    "text": "query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    flavor_text\n    ...Card\n  }\n}\n"
                }
            }
        }),
    );

    let after_open = request_references(&mut server, 111, &card_vue_uri, 2, 10, false);
    assert_eq!(
        locations_of(&after_open),
        vec![(info_gql_uri.clone(), 4, 7, 4, 11)]
    );

    let shifted_schema = format!("\n\n{TEST_SCHEMA}");
    let _ = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": schema_uri,
                    "languageId": "graphql",
                    "version": 1,
                    "text": shifted_schema
                }
            }
        }),
    );
    let shifted_flavor_line = shifted_schema
        .lines()
        .position(|line| line.contains("flavor_text: String!"))
        .expect("flavor_text line") as u64;
    let flavor_refs =
        request_references(&mut server, 112, &schema_uri, shifted_flavor_line, 3, true);
    let mut expected_flavor = vec![
        (info_gql_uri.clone(), 3, 4, 3, 15),
        (
            schema_uri.clone(),
            shifted_flavor_line,
            2,
            shifted_flavor_line,
            13,
        ),
    ];
    expected_flavor.sort();
    assert_eq!(locations_of(&flavor_refs), expected_flavor);

    let _ = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didClose",
            "params": { "textDocument": { "uri": info_gql_uri } }
        }),
    );

    let after_close = request_references(&mut server, 113, &card_vue_uri, 2, 10, false);
    assert!(locations_of(&after_close).is_empty());
}

#[test]
fn references_respects_client_scoping_in_multi_client_workspaces() {
    let ws = TempWorkspace::new("references-client-scope");
    let admin_uri = ws.write(
        "src/admin/AdminSpecies.gql",
        "query AdminSpecies($id: Int! = 1) {\n  species(id: $id) {\n    id\n    name\n  }\n}\n",
    );
    let storefront_uri = ws.write(
        "src/storefront/ShopSpecies.gql",
        "query ShopSpecies($id: Int! = 1) {\n  species(id: $id) {\n    id\n    name\n  }\n}\n",
    );
    let schema_path = ws
        .path()
        .join("schema.graphql")
        .to_string_lossy()
        .into_owned();
    let schema_uri = path_to_uri(&schema_path);

    let mut admin_server = LspServer::with_preset(flamme_lsp::WorkspacePreset {
        config: Some(flamme_core::RustConfig {
            project_dir: ws.path().to_string_lossy().into_owned(),
            include: vec!["src/admin/**/*.{vue,ts,gql,graphql}".to_string()],
            client: Some("admin".to_string()),
            ..flamme_core::RustConfig::default()
        }),
        schema_sdl: Some(TEST_SCHEMA.to_string()),
        schema_file: Some(schema_path),
    });
    let _ = send(
        &mut admin_server,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "rootUri": ws.root_uri() }
        }),
    );

    let schema_name_line = TEST_SCHEMA
        .lines()
        .position(|line| line.contains("name: String!"))
        .expect("Species.name line") as u64;

    let admin_refs =
        request_references(&mut admin_server, 2, &schema_uri, schema_name_line, 3, false);
    assert_eq!(locations_of(&admin_refs), vec![(admin_uri, 3, 4, 3, 8)]);

    let storefront_refs = request_references(&mut admin_server, 3, &storefront_uri, 3, 5, false);
    assert_eq!(storefront_refs["result"], Value::Null);
}

fn request_code_actions(
    server: &mut LspServer,
    id: u64,
    uri: &str,
    start_line: u64,
    start_char: u64,
    end_line: u64,
    end_char: u64,
) -> Value {
    send(
        server,
        json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "textDocument/codeAction",
            "params": {
                "textDocument": { "uri": uri },
                "range": {
                    "start": { "line": start_line, "character": start_char },
                    "end": { "line": end_line, "character": end_char }
                },
                "context": { "diagnostics": [] }
            }
        }),
    )
    .into_iter()
    .next()
    .expect("codeAction response")
}

#[test]
fn code_actions_return_versioned_workspace_edits_in_gql_vue_and_ts() {
    let ws = TempWorkspace::new("code-actions");
    let mut_gql_uri = ws.write(
        "src/Toggle.gql",
        "mutation Toggle($id: Int!) @cache(policy: NetworkOnly) {\n  toggleFavorite(id: $id) {\n    species { id }\n  }\n}\n",
    );
    let card_vue_uri = ws.write(
        "src/components/Card.vue",
        concat!(
            "<template><div>🔥 Pokémon</div></template>",
            "<fragment lang=\"graphql\">fragment Card on Species @cache(policy: CacheOnly) {\n",
            "  id @required\n",
            "  name\n",
            "}\n</fragment>\n",
        ),
    );
    let partial_ts_uri = ws.write(
        "src/partial.ts",
        "import { graphql } from '$flamme';\n\nexport const Partial = graphql(`\n  query Partial @cache(partial: true) {\n    species(id: 1) { id ...Card }\n  }\n`);\n",
    );

    let mut server = init_server(&ws);

    let _ = send(
        &mut server,
        json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": mut_gql_uri,
                    "languageId": "graphql",
                    "version": 7,
                    "text": "mutation Toggle($id: Int!) @cache(policy: NetworkOnly) {\n  toggleFavorite(id: $id) {\n    species { id }\n  }\n}\n"
                }
            }
        }),
    );

    let gql_actions = request_code_actions(&mut server, 200, &mut_gql_uri, 0, 27, 0, 33);
    let gql_list = gql_actions["result"].as_array().expect("actions array");
    assert_eq!(gql_list.len(), 1);
    assert_eq!(gql_list[0]["kind"], "quickfix");
    assert_eq!(gql_list[0]["title"], "Remove ineffective @cache directive");
    assert_eq!(
        gql_list[0]["edit"]["documentChanges"][0]["textDocument"],
        json!({ "uri": mut_gql_uri, "version": 7 })
    );
    assert_eq!(
        gql_list[0]["edit"]["documentChanges"][0]["edits"],
        json!([{
            "range": { "start": { "line": 0, "character": 26 }, "end": { "line": 0, "character": 54 } },
            "newText": ""
        }])
    );

    let vue_line0 = "<template><div>🔥 Pokémon</div></template><fragment lang=\"graphql\">fragment Card on Species @cache(policy: CacheOnly) {";
    let vue_edit_start = vue_line0[..vue_line0.find(" @cache").unwrap()]
        .encode_utf16()
        .count() as u64;
    let vue_edit_end = vue_edit_start + " @cache(policy: CacheOnly)".encode_utf16().count() as u64;
    let vue_actions =
        request_code_actions(&mut server, 201, &card_vue_uri, 0, vue_edit_start + 1, 0, vue_edit_end);
    let vue_list = vue_actions["result"].as_array().expect("vue actions");
    assert_eq!(vue_list.len(), 1);
    assert_eq!(
        vue_list[0]["edit"]["documentChanges"][0]["textDocument"],
        json!({ "uri": card_vue_uri, "version": Value::Null })
    );
    assert_eq!(
        vue_list[0]["edit"]["documentChanges"][0]["edits"],
        json!([{
            "range": {
                "start": { "line": 0, "character": vue_edit_start },
                "end": { "line": 0, "character": vue_edit_end }
            },
            "newText": ""
        }])
    );

    let required_actions = request_code_actions(&mut server, 202, &card_vue_uri, 1, 5, 1, 14);
    assert_eq!(required_actions["result"], json!([]));

    let ts_actions = request_code_actions(&mut server, 203, &partial_ts_uri, 3, 16, 3, 37);
    let ts_list = ts_actions["result"].as_array().expect("ts actions");
    assert_eq!(ts_list.len(), 1);
    assert_eq!(ts_list[0]["title"], "Replace @cache(partial: true) with @partial");
    assert_eq!(
        ts_list[0]["edit"]["documentChanges"][0]["edits"],
        json!([{
            "range": { "start": { "line": 3, "character": 16 }, "end": { "line": 3, "character": 37 } },
            "newText": "@partial"
        }])
    );
}
