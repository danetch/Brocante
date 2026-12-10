//! Runs one synchronization pass from the command line (for testing against a server).
//! Usage: cargo run -p brocante-core --example sync_once -- <server-url> <token> <World of Warcraft folder>

use brocante_core::api::Api;
use brocante_core::engine::{sync_once, SyncState};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, server, token, wow] = args.as_slice() else {
        eprintln!("usage: sync_once <server-url> <token> <World of Warcraft folder>");
        std::process::exit(2);
    };
    let mut state = SyncState::default();
    let api = Api::new(server);
    match sync_once(&api, token, Some(std::path::Path::new(wow)), &mut state, false).await {
        Ok(report) => println!("{}", serde_json::to_string_pretty(&report).unwrap()),
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
    }
}
