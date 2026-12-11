//! One synchronization pass.
//!
//! For each WoW account folder whose Brocante.lua changed since the last pass (the game
//! writes it at logout and on /reload), the listings and new events are sent to the server.
//! When nothing changed, the server is only asked for the current orders. The orders are
//! then written to Brocante_Data/Data.lua, if they changed.

use crate::api::{Api, ApiError};
use crate::lua::parse_saved_variables;
use crate::protocol::{data_lua, sync_request, Order, SyncRequest};
use crate::wow;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::UNIX_EPOCH;

/// Remembered between passes (saved by the app).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SyncState {
    /// Highest event id acknowledged by the server, per account folder.
    pub last_event_ids: BTreeMap<String, i64>,
    /// Modification time (ms) of each account's Brocante.lua at its last successful upload.
    pub uploaded_mtimes: BTreeMap<String, u64>,
    /// Orders last written to Data.lua.
    pub written_orders: Option<Vec<Order>>,
    /// Purchases already reminded as about to come back unpaid.
    #[serde(default)]
    pub reminded: std::collections::BTreeSet<String>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Report {
    pub uploaded_accounts: Vec<String>,
    pub orders: usize,
    pub unknown_characters: Vec<String>,
    pub wrote_data: bool,
    /// Orders that appeared since the previous pass, to send (the player is the seller).
    pub new_to_send: Vec<Order>,
    /// The player's purchases that the seller has just mailed.
    pub new_to_collect: Vec<Order>,
    /// Purchases in the mail that will go back to the seller within a day if not collected.
    pub collect_soon: Vec<Order>,
    /// Problems that did not stop the pass (e.g. a file being written by the game).
    pub warnings: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error("World of Warcraft folder not found")]
    NoWowDir,
    #[error(transparent)]
    Api(#[from] ApiError),
    #[error("cannot write {path}: {message}")]
    Write { path: String, message: String },
}

const DATA_TOC: &str = "## Interface: 120107\n## Title: Brocante (data)\n\
## Notes: Data written by the Brocante companion app. Do not edit by hand.\n\
## Notes-frFR: Données écrites par l'app compagnon Brocante. Ne pas modifier à la main.\n\
## Author: danetch\n\nData.lua\n";

const REMIND_BEFORE_SECS: i64 = 24 * 3600;

fn mtime_ms(path: &Path) -> Option<u64> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(modified.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// True when an account's Brocante.lua changed since it was last uploaded.
pub fn has_changes(wow_dir: &Path, state: &SyncState) -> bool {
    let Some(retail) = wow::retail_dir(wow_dir) else { return false };
    wow::accounts(&retail)
        .iter()
        .any(|a| mtime_ms(&a.saved_variables).is_some_and(|m| state.uploaded_mtimes.get(&a.name) != Some(&m)))
}

/// Runs one pass. `force` uploads every account even if its file did not change.
pub async fn sync_once(
    api: &Api,
    token: &str,
    wow_dir: Option<&Path>,
    state: &mut SyncState,
    force: bool,
) -> Result<Report, SyncError> {
    let retail = wow_dir.and_then(wow::retail_dir).ok_or(SyncError::NoWowDir)?;
    let accounts = wow::accounts(&retail);
    let mut report = Report::default();
    let mut orders: Option<Vec<Order>> = None;

    for account in &accounts {
        let Some(mtime) = mtime_ms(&account.saved_variables) else { continue };
        if !force && state.uploaded_mtimes.get(&account.name) == Some(&mtime) {
            continue;
        }
        let bytes = match std::fs::read(&account.saved_variables) {
            Ok(b) => b,
            Err(e) => {
                report.warnings.push(format!("{}: {e}", account.name));
                continue;
            }
        };
        let vars = match parse_saved_variables(&String::from_utf8_lossy(&bytes)) {
            Ok(v) => v,
            Err(e) => {
                // Probably being written by the game: try again at the next pass.
                report.warnings.push(format!("{}: {e}", account.name));
                continue;
            }
        };
        let after = state.last_event_ids.get(&account.name).copied().unwrap_or(0);
        let request = sync_request(&account.name, &vars, after);
        let response = api.sync(token, &request).await?;
        state.last_event_ids.insert(account.name.clone(), response.last_event_id.max(after));
        state.uploaded_mtimes.insert(account.name.clone(), mtime);
        report.uploaded_accounts.push(account.name.clone());
        report.unknown_characters.extend(response.unknown_characters);
        orders = Some(response.orders);
    }

    // Nothing uploaded: just fetch the current orders.
    let orders = match orders {
        Some(o) => o,
        None => {
            let source = accounts.first().map(|a| a.name.clone()).unwrap_or_else(|| "none".into());
            let request = SyncRequest { version: 1, source, characters: vec![], events: vec![] };
            api.sync(token, &request).await?.orders
        }
    };
    report.orders = orders.len();
    // Purchases about to go back unpaid: one reminder each, a day before.
    let now = now_secs();
    for order in &orders {
        if order.is_buyer() && order.status == "sent" && !state.reminded.contains(&order.id) {
            if let Some(pay_by) = order.pay_by {
                if pay_by > now && pay_by - now <= REMIND_BEFORE_SECS {
                    state.reminded.insert(order.id.clone());
                    report.collect_soon.push(order.clone());
                }
            }
        }
    }
    state.reminded.retain(|id| orders.iter().any(|o| &o.id == id));

    // What changed for the player since the last pass (nothing to announce on the very first one).
    if let Some(previous) = &state.written_orders {
        let before = |id: &str| previous.iter().find(|o| o.id == id);
        for order in &orders {
            let old = before(&order.id);
            if order.is_seller() && order.status == "reserved" && old.is_none() {
                report.new_to_send.push(order.clone());
            }
            if order.is_buyer() && order.status == "sent" && old.is_none_or(|o| o.status != "sent") {
                report.new_to_collect.push(order.clone());
            }
        }
    }

    let dir = wow::data_addon_dir(&retail);
    let data_file = dir.join("Data.lua");
    if state.written_orders.as_ref() != Some(&orders) || !data_file.is_file() {
        let write = || -> std::io::Result<()> {
            std::fs::create_dir_all(&dir)?;
            let toc = dir.join("Brocante_Data.toc");
            if !toc.is_file() {
                std::fs::write(&toc, DATA_TOC)?;
            }
            // Write then rename, so the game never reads a half-written file.
            let tmp = dir.join("Data.lua.tmp");
            std::fs::write(&tmp, data_lua(&orders, now_secs()))?;
            std::fs::rename(&tmp, &data_file)
        };
        write().map_err(|e| SyncError::Write { path: data_file.display().to_string(), message: e.to_string() })?;
        state.written_orders = Some(orders);
        report.wrote_data = true;
    }
    Ok(report)
}
