// Synchronization passes against a fake server.

use brocante_core::api::{Api, ApiError};
use brocante_core::engine::{sync_once, SyncError, SyncState};
use brocante_core::lua::parse_saved_variables;
use brocante_core::protocol::sync_request;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// A one-route HTTP server answering POST /api/sync with `reply`, recording request bodies.
async fn fake_server(status: u16, reply: Value) -> (String, Arc<Mutex<Vec<Value>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let recorded = bodies.clone();
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0u8; 65536];
            // Read headers, then the body announced by Content-Length.
            let body = loop {
                let n = socket.read(&mut chunk).await.unwrap();
                buf.extend_from_slice(&chunk[..n]);
                if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&buf[..end]).to_lowercase();
                    let len: usize = headers.lines().find_map(|l| l.strip_prefix("content-length:"))
                        .map(|v| v.trim().parse().unwrap()).unwrap_or(0);
                    while buf.len() < end + 4 + len {
                        let n = socket.read(&mut chunk).await.unwrap();
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    break buf[end + 4..end + 4 + len].to_vec();
                }
            };
            if !body.is_empty() {
                recorded.lock().unwrap().push(serde_json::from_slice(&body).unwrap());
            }
            let text = reply.to_string();
            let response = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                text.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    (url, bodies)
}

fn game_dir(saved: &str) -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let wow = tmp.path().join("World of Warcraft");
    let sv = wow.join("_retail_/WTF/Account/MYACCOUNT/SavedVariables");
    std::fs::create_dir_all(&sv).unwrap();
    std::fs::create_dir_all(wow.join("_retail_/Interface/AddOns")).unwrap();
    std::fs::write(sv.join("Brocante.lua"), saved).unwrap();
    (tmp, wow)
}

const SAVED: &str = r#"
BrocanteDB = {
["characters"] = { ["Lofo-Ysondre"] = { ["listings"] = {
  ["item:1::"] = { ["key"] = "item:1::", ["link"] = "|Hitem:1|h[A]|h", ["quantity"] = 2, ["price"] = 30000, ["status"] = "active" },
} } },
["events"] = { { ["id"] = 1, ["type"] = "listing_created" }, { ["id"] = 2, ["type"] = "listing_updated" } },
}
"#;

fn reply(last_event_id: i64) -> Value {
    json!({ "lastEventId": last_event_id, "unknownCharacters": [], "orders": [{
        "id": "17", "seller": "Lofo-Ysondre", "buyer": "Grokk-Ysondre", "key": "item:1::", "link": "|Hitem:1|h[A]|h",
        "itemID": 1, "quantity": 2, "price": 30000, "status": "reserved", "role": "seller", "shipBy": 100 }] })
}

#[tokio::test]
async fn uploads_changes_then_only_polls() {
    let (_tmp, wow) = game_dir(SAVED);
    let (url, bodies) = fake_server(200, reply(2)).await;
    let api = Api::new(&url);
    let mut state = SyncState::default();

    let report = sync_once(&api, "token", Some(&wow), &mut state, false).await.unwrap();
    assert_eq!(report.uploaded_accounts, vec!["MYACCOUNT"]);
    assert!(report.wrote_data);
    assert_eq!(state.last_event_ids["MYACCOUNT"], 2);
    let first = bodies.lock().unwrap()[0].clone();
    assert_eq!(first["source"], "MYACCOUNT");
    assert_eq!(first["characters"][0]["listings"][0]["price"], 30000);
    assert_eq!(first["events"].as_array().unwrap().len(), 2);

    // The addon reads the orders from Data.lua.
    let data = std::fs::read_to_string(wow.join("_retail_/Interface/AddOns/Brocante_Data/Data.lua")).unwrap();
    let vars = parse_saved_variables(&data).unwrap();
    assert_eq!(vars["BrocanteData"]["orders"][0]["buyer"], "Grokk-Ysondre");
    assert!(wow.join("_retail_/Interface/AddOns/Brocante_Data/Brocante_Data.toc").is_file());

    // Nothing changed: a light request, and Data.lua is left alone.
    let report = sync_once(&api, "token", Some(&wow), &mut state, false).await.unwrap();
    assert!(report.uploaded_accounts.is_empty());
    assert!(!report.wrote_data);
    let second = bodies.lock().unwrap()[1].clone();
    assert_eq!(second["characters"], json!([]));
    assert_eq!(second["events"], json!([]));

    // Forced: uploaded again, without the events already acknowledged.
    sync_once(&api, "token", Some(&wow), &mut state, true).await.unwrap();
    let third = bodies.lock().unwrap()[2].clone();
    assert_eq!(third["events"], json!([]));
}

#[tokio::test]
async fn reports_an_expired_session() {
    let (_tmp, wow) = game_dir(SAVED);
    let (url, _) = fake_server(401, json!({"error": "not_logged_in"})).await;
    let err = sync_once(&Api::new(&url), "old", Some(&wow), &mut SyncState::default(), false).await.unwrap_err();
    assert!(matches!(err, SyncError::Api(ApiError::Unauthorized)));
}

#[tokio::test]
async fn reports_an_outdated_app() {
    let (_tmp, wow) = game_dir(SAVED);
    let (url, _) = fake_server(426, json!({"error": "app_outdated", "minVersion": "9.0.0"})).await;
    let err = sync_once(&Api::new(&url), "t", Some(&wow), &mut SyncState::default(), false).await.unwrap_err();
    assert!(matches!(err, SyncError::Api(ApiError::Outdated { min_version }) if min_version == "9.0.0"));
}

#[tokio::test]
async fn needs_the_game_folder() {
    let err = sync_once(&Api::new("http://127.0.0.1:9"), "t", None, &mut SyncState::default(), false).await.unwrap_err();
    assert!(matches!(err, SyncError::NoWowDir));
}

#[tokio::test]
async fn skips_a_half_written_file() {
    let (_tmp, wow) = game_dir("BrocanteDB = {\n[\"characters\"] = {");
    let (url, bodies) = fake_server(200, reply(0)).await;
    let report = sync_once(&Api::new(&url), "t", Some(&wow), &mut SyncState::default(), false).await.unwrap();
    assert!(report.uploaded_accounts.is_empty());
    assert_eq!(report.warnings.len(), 1);
    assert_eq!(bodies.lock().unwrap()[0]["characters"], json!([])); // orders still fetched
}

#[tokio::test]
async fn reports_new_orders_and_shipped_purchases() {
    let (_tmp, wow) = game_dir(SAVED);
    let mut state = SyncState::default();
    // First pass: baseline, nothing announced.
    let (url, _) = fake_server(200, json!({ "lastEventId": 0, "unknownCharacters": [], "orders": [
        { "id": "1", "seller": "Lofo-Ysondre", "buyer": "G-Ysondre", "key": "k", "link": "l", "itemID": 1,
          "quantity": 1, "price": 1, "status": "reserved", "role": "seller", "shipBy": 1 },
        { "id": "2", "seller": "S-Ysondre", "buyer": "Lofo-Ysondre", "key": "k", "link": "l", "itemID": 1,
          "quantity": 1, "price": 1, "status": "reserved", "role": "buyer", "shipBy": 1 }] })).await;
    let report = sync_once(&Api::new(&url), "t", Some(&wow), &mut state, false).await.unwrap();
    assert!(report.new_to_send.is_empty() && report.new_to_collect.is_empty());

    // Then: a new order to send, and the purchase has been mailed.
    let (url, _) = fake_server(200, json!({ "lastEventId": 0, "unknownCharacters": [], "orders": [
        { "id": "1", "seller": "Lofo-Ysondre", "buyer": "G-Ysondre", "key": "k", "link": "l", "itemID": 1,
          "quantity": 1, "price": 1, "status": "reserved", "role": "seller", "shipBy": 1 },
        { "id": "2", "seller": "S-Ysondre", "buyer": "Lofo-Ysondre", "key": "k", "link": "l", "itemID": 1,
          "quantity": 1, "price": 1, "status": "sent", "role": "buyer", "shipBy": 1, "payBy": 9 },
        { "id": "3", "seller": "Lofo-Ysondre", "buyer": "H-Ysondre", "key": "k", "link": "l", "itemID": 1,
          "quantity": 1, "price": 1, "status": "reserved", "role": "seller", "shipBy": 1 }] })).await;
    let report = sync_once(&Api::new(&url), "t", Some(&wow), &mut state, false).await.unwrap();
    assert_eq!(report.new_to_send.iter().map(|o| o.id.as_str()).collect::<Vec<_>>(), vec!["3"]);
    assert_eq!(report.new_to_collect.iter().map(|o| o.id.as_str()).collect::<Vec<_>>(), vec!["2"]);
}

#[tokio::test]
async fn reminds_once_before_a_purchase_goes_back() {
    let (_tmp, wow) = game_dir(SAVED);
    let soon = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64 + 3 * 3600;
    let (url, _) = fake_server(200, json!({ "lastEventId": 0, "unknownCharacters": [], "orders": [
        { "id": "7", "seller": "S-Ysondre", "buyer": "Lofo-Ysondre", "key": "k", "link": "l", "itemID": 1,
          "quantity": 1, "price": 1, "status": "sent", "role": "buyer", "shipBy": 1, "payBy": soon }] })).await;
    let mut state = SyncState::default();
    let api = Api::new(&url);
    let first = sync_once(&api, "t", Some(&wow), &mut state, false).await.unwrap();
    assert_eq!(first.collect_soon.len(), 1);
    let second = sync_once(&api, "t", Some(&wow), &mut state, false).await.unwrap();
    assert!(second.collect_soon.is_empty());
}

/// Reads a real saved-variables file when BROCANTE_REAL_SV points to one (not in the repository).
#[test]
fn reads_a_real_saved_variables_file() {
    let Ok(path) = std::env::var("BROCANTE_REAL_SV") else { return };
    let bytes = std::fs::read(path).unwrap();
    let vars = parse_saved_variables(&String::from_utf8_lossy(&bytes)).unwrap();
    let request = sync_request("REAL", &vars, 0);
    let listings: usize = request.characters.iter().map(|c| c.listings.len()).sum();
    println!("characters: {}, listings: {listings}, events: {}", request.characters.len(), request.events.len());
    assert!(!request.characters.is_empty());
    assert!(serde_json::to_string(&request).unwrap().len() > 1000);
}
