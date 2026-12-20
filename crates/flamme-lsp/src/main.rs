//! Standalone stdio entry point for `flamme-lsp`.

use std::io::{self, BufReader};
use std::process::ExitCode;

use flamme_lsp::LspServer;
use flamme_lsp::protocol::{read_message, write_message};

fn main() -> ExitCode {
    for arg in std::env::args().skip(1) {
        if arg == "--version" || arg == "-v" {
            println!("flamme-lsp {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        if arg == "--help" || arg == "-h" {
            println!("flamme-lsp — GraphQL Language Server for Flamme");
            println!();
            println!("Usage: flamme-lsp [--stdio] [--version] [--help]");
            return ExitCode::SUCCESS;
        }
    }

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut writer = stdout.lock();
    let mut server = LspServer::new();

    loop {
        let message = match read_message(&mut reader) {
            Ok(Some(body)) => body,
            Ok(None) => break,
            Err(_) => return ExitCode::FAILURE,
        };
        for outgoing in server.handle_message(&message) {
            if write_message(&mut writer, &outgoing).is_err() {
                return ExitCode::FAILURE;
            }
        }
        if let Some(code) = server.exit_code() {
            return if code == 0 {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            };
        }
    }

    match server.exit_code() {
        Some(0) | None => ExitCode::SUCCESS,
        Some(_) => ExitCode::FAILURE,
    }
}
