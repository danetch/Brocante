//! What goes to the server and back (see server/README.md, `POST /api/sync`),
//! and the Data.lua file read by the addon.

use crate::lua::quote;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SyncListing {
    pub key: String,
    pub link: String,
    #[serde(rename = "itemID", skip_serializing_if = "Option::is_none")]
    pub item_id: Option<i64>,
    pub quantity: i64,
    pub price: i64,
    pub status: String,
    #[serde(rename = "lastSeen", skip_serializing_if = "Option::is_none")]
    pub last_seen: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SyncCharacter {
    pub key: String,
    pub listings: Vec<SyncListing>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SyncRequest {
    pub version: u32,
    pub source: String,
    pub characters: Vec<SyncCharacter>,
    pub events: Vec<Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Order {
    pub id: String,
    pub seller: String,
    pub buyer: String,
    pub key: String,
    pub link: String,
    #[serde(rename = "itemID")]
    pub item_id: Option<i64>,
    pub quantity: i64,
    pub price: i64,
    pub status: String,
    /// "seller" or "buyer", from the point of view of the logged-in player.
    #[serde(default)]
    pub role: Option<String>,
    #[serde(rename = "shipBy", default)]
    pub ship_by: Option<i64>,
    #[serde(rename = "payBy", default)]
    pub pay_by: Option<i64>,
    /// Buyer's reputation, shown to the seller in the game.
    #[serde(rename = "buyerCompleted", default)]
    pub buyer_completed: Option<i64>,
    #[serde(rename = "buyerUnpaid", default)]
    pub buyer_unpaid: Option<i64>,
}

impl Order {
    pub fn is_seller(&self) -> bool {
        self.role.as_deref() == Some("seller")
    }
    pub fn is_buyer(&self) -> bool {
        self.role.as_deref() == Some("buyer")
    }
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncResponse {
    pub last_event_id: i64,
    pub unknown_characters: Vec<String>,
    pub orders: Vec<Order>,
}

fn int(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64))
}

/// Builds the sync request of one account folder from its parsed saved variables.
/// Only the events after `after_event_id` (already acknowledged by the server) are sent.
pub fn sync_request(source: &str, vars: &Map<String, Value>, after_event_id: i64) -> SyncRequest {
    let db = vars.get("BrocanteDB").cloned().unwrap_or(Value::Null);
    let mut characters = Vec::new();
    if let Some(chars) = db.get("characters").and_then(Value::as_object) {
        for (key, ch) in chars {
            let mut listings = Vec::new();
            if let Some(map) = ch.get("listings").and_then(Value::as_object) {
                for (item_key, l) in map {
                    let (Some(link), Some(quantity), Some(price)) =
                        (l.get("link").and_then(Value::as_str), l.get("quantity").and_then(int), l.get("price").and_then(int))
                    else {
                        continue;
                    };
                    if quantity < 1 || price < 1 {
                        continue;
                    }
                    listings.push(SyncListing {
                        key: l.get("key").and_then(Value::as_str).unwrap_or(item_key).to_string(),
                        link: link.to_string(),
                        item_id: l.get("itemID").and_then(int),
                        quantity,
                        price,
                        status: l.get("status").and_then(Value::as_str).unwrap_or("active").to_string(),
                        last_seen: l.get("lastSeen").and_then(int),
                    });
                }
            }
            listings.sort_by(|a, b| a.key.cmp(&b.key));
            characters.push(SyncCharacter { key: key.clone(), listings });
        }
    }
    let events = db
        .get("events")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter(|e| e.get("id").and_then(int).is_some_and(|id| id > after_event_id))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    SyncRequest { version: 1, source: source.to_string(), characters, events }
}

/// Content of Brocante_Data/Data.lua.
pub fn data_lua(orders: &[Order], generated_at: i64) -> String {
    let mut out = String::from(
        "-- Written by the Brocante companion app. Do not edit: it is overwritten at each synchronization.\n\
         -- Loaded by the game at login and on /reload. Format: docs/formats.md\n",
    );
    out.push_str("BrocanteData = {\n    version = 1,\n");
    out.push_str(&format!("    generatedAt = {generated_at},\n    orders = {{\n"));
    for o in orders {
        out.push_str("        {\n");
        out.push_str(&format!("            id = {},\n", quote(&o.id)));
        out.push_str(&format!("            seller = {},\n", quote(&o.seller)));
        out.push_str(&format!("            buyer = {},\n", quote(&o.buyer)));
        out.push_str(&format!("            key = {},\n", quote(&o.key)));
        out.push_str(&format!("            link = {},\n", quote(&o.link)));
        if let Some(id) = o.item_id {
            out.push_str(&format!("            itemID = {id},\n"));
        }
        out.push_str(&format!("            quantity = {},\n", o.quantity));
        out.push_str(&format!("            price = {},\n", o.price));
        out.push_str(&format!("            status = {},\n", quote(&o.status)));
        if let Some(n) = o.buyer_completed {
            out.push_str(&format!("            buyerCompleted = {n},\n"));
        }
        if let Some(n) = o.buyer_unpaid {
            out.push_str(&format!("            buyerUnpaid = {n},\n"));
        }
        out.push_str("        },\n");
    }
    out.push_str("    },\n}\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lua::parse_saved_variables;
    use serde_json::json;

    const SAVED: &str = r#"
BrocanteDB = {
["characters"] = {
["Lofo-Ysondre"] = {
["listings"] = {
["item:1::"] = { ["key"] = "item:1::", ["link"] = "|Hitem:1|h[A]|h", ["itemID"] = 1, ["quantity"] = 2,
                 ["price"] = 30000, ["status"] = "shipped", ["lastSeen"] = 100 },
["item:2::"] = { ["link"] = "|Hitem:2|h[B]|h", ["quantity"] = 1, ["price"] = 10000 },
},
},
["Sy-Ysondre"] = { ["listings"] = {} },
},
["events"] = {
{ ["id"] = 4, ["type"] = "listing_created" },
{ ["id"] = 5, ["type"] = "order_sent", ["orderId"] = "17", ["character"] = "Lofo-Ysondre" },
},
["testOrders"] = { { ["id"] = "T1" } },
}
"#;

    #[test]
    fn builds_the_sync_request() {
        let vars = parse_saved_variables(SAVED).unwrap();
        let req = sync_request("DANETCHERRY", &vars, 4);
        assert_eq!(req.source, "DANETCHERRY");
        assert_eq!(req.characters.len(), 2);
        let lofo = req.characters.iter().find(|c| c.key == "Lofo-Ysondre").unwrap();
        assert_eq!(lofo.listings.len(), 2);
        assert_eq!(lofo.listings[0].status, "shipped");
        assert_eq!(lofo.listings[1].key, "item:2::");
        assert_eq!(lofo.listings[1].status, "active");
        assert_eq!(req.events, vec![json!({"id": 5, "type": "order_sent", "orderId": "17", "character": "Lofo-Ysondre"})]);
        let body = serde_json::to_value(&req).unwrap();
        assert_eq!(body["characters"][0]["listings"][0]["itemID"], json!(1));
        assert_eq!(body["characters"][0]["listings"][0]["lastSeen"], json!(100));
    }

    #[test]
    fn writes_data_lua_the_addon_can_read() {
        let orders = vec![Order {
            id: "17".into(), seller: "Lofo-Ysondre".into(), buyer: "Grokk-Ysondre".into(), key: "item:1::".into(),
            link: "|cffa335ee|Hitem:1|h[Épée \"test\"]|h|r".into(), item_id: Some(1), quantity: 1, price: 2_000_000,
            status: "reserved".into(), role: Some("seller".into()), ship_by: Some(1), pay_by: None,
            buyer_completed: Some(3), buyer_unpaid: Some(1),
        }];
        let text = data_lua(&orders, 1_800_000_000);
        let vars = parse_saved_variables(&text).unwrap();
        assert_eq!(vars["BrocanteData"]["version"], json!(1));
        assert_eq!(vars["BrocanteData"]["orders"][0]["link"], json!(orders[0].link));
        assert_eq!(vars["BrocanteData"]["orders"][0]["price"], json!(2_000_000));
        assert_eq!(vars["BrocanteData"]["orders"][0]["buyerUnpaid"], json!(1));
        let empty = parse_saved_variables(&data_lua(&[], 0)).unwrap();
        assert_eq!(empty["BrocanteData"]["orders"], json!({}));
    }
}
