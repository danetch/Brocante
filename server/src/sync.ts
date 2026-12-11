// Synchronization with the companion app.
//
// The app sends, for one WoW account folder (`source`), the content of the addon's saved
// variables: every character's listings (complete state) and the event journal since the
// last acknowledged event. The server answers with the orders the addon must know about,
// which the app writes into Brocante_Data/Data.lua.

import type { Deps, Env } from "./env";
import { DAY, HttpError, addonRealm, nameFromLink, normalize, normalizeName, splitCharacterKey } from "./util";

export const COD_DELAY = 2 * DAY; // unpaid cash-on-delivery mails go back after 2 days

export interface SyncListing {
    key: string;
    link: string;
    itemID?: number;
    quantity: number;
    price: number;
    status: string; // addon status: active | missing | shipped | returned
    lastSeen?: number;
}

export interface SyncCharacter {
    key: string; // "Name-Realm" as the addon writes it
    listings: SyncListing[];
}

export interface SyncEvent {
    id: number;
    ts?: number;
    type: string;
    character?: string;
    orderId?: string | number;
    [field: string]: unknown;
}

export interface SyncRequest {
    version: number;
    source: string; // WoW account folder name (e.g. "DANETCHERRY")
    characters: SyncCharacter[];
    events: SyncEvent[];
}

// Order as the addon expects it in BrocanteData.orders.
export interface AddonOrder {
    id: string;
    seller: string;
    buyer: string;
    key: string;
    link: string;
    itemID: number | null;
    quantity: number;
    price: number;
    status: string;
    role: "seller" | "buyer";   // from the point of view of the user who synchronizes
    shipBy: number;             // the seller must send it before
    payBy: number | null;       // once sent: the buyer must collect it before
    buyerCompleted: number;     // buyer's reputation: purchases paid
    buyerUnpaid: number;        // buyer's reputation: mails that came back unpaid
}

interface CharacterRow {
    id: number;
    user_id: number;
    name: string;
    realm_name: string;
}

const MAX_LISTINGS = 2000;
const MAX_EVENTS = 1000;

function validate(body: unknown): SyncRequest {
    const req = body as SyncRequest;
    if (!req || typeof req !== "object" || req.version !== 1 || typeof req.source !== "string" || req.source === ""
        || !Array.isArray(req.characters) || !Array.isArray(req.events)) {
        throw new HttpError(400, "bad_sync_request");
    }
    let count = 0;
    for (const ch of req.characters) {
        if (typeof ch.key !== "string" || !Array.isArray(ch.listings)) throw new HttpError(400, "bad_character");
        for (const l of ch.listings) {
            count++;
            if (typeof l.key !== "string" || typeof l.link !== "string" || !Number.isInteger(l.quantity) || l.quantity < 1
                || !Number.isInteger(l.price) || l.price < 1 || typeof l.status !== "string") {
                throw new HttpError(400, "bad_listing");
            }
        }
    }
    if (count > MAX_LISTINGS || req.events.length > MAX_EVENTS) throw new HttpError(413, "too_large");
    return req;
}

// The user's character matching an addon "Name-Realm" key, if any.
async function findCharacter(env: Env, userId: number, key: string): Promise<CharacterRow | null> {
    const parts = splitCharacterKey(key);
    if (!parts) return null;
    return env.DB.prepare(
        `SELECT id, user_id, name, realm_name FROM characters
         WHERE region = ? AND name_norm = ? AND realm_norm = ? AND user_id = ?`,
    ).bind(env.REGION, normalizeName(parts.name), normalize(parts.realm), userId).first<CharacterRow>();
}

function addonStatusToServer(status: string): string {
    switch (status) {
        case "active": return "active";
        case "missing": return "missing";
        case "returned": return "returned";
        case "shipped": return "shipped";
        default: return "missing";
    }
}

// Listings of one character: the app's state is complete, so anything not sent is withdrawn.
async function syncListings(env: Env, now: number, character: CharacterRow, listings: SyncListing[]) {
    const existing = await env.DB.prepare(
        "SELECT id, item_key, status FROM listings WHERE character_id = ?",
    ).bind(character.id).all<{ id: number; item_key: string; status: string }>();
    const byKey = new Map(existing.results.map((r) => [r.item_key, r]));
    const seen = new Set<string>();
    const statements: D1PreparedStatement[] = [];

    for (const l of listings) {
        seen.add(l.key);
        const current = byKey.get(l.key);
        const lastSeen = Math.min(l.lastSeen ?? now, now);
        if (current && (current.status === "reserved" || current.status === "shipped")) {
            // An order is in progress: the lot is frozen, only refresh the display data.
            const name = nameFromLink(l.link);
            statements.push(env.DB.prepare("UPDATE listings SET link = ?, name = ?, search_name = ?, last_seen = ? WHERE id = ?")
                .bind(l.link, name, normalize(name), lastSeen, current.id));
            continue;
        }
        statements.push(env.DB.prepare(
            `INSERT INTO listings (character_id, item_key, item_id, link, name, search_name, quantity, price, status,
                                   created_at, updated_at, last_seen)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (character_id, item_key) DO UPDATE SET
                 item_id = excluded.item_id, link = excluded.link, name = excluded.name, search_name = excluded.search_name,
                 quantity = excluded.quantity, price = excluded.price, status = excluded.status,
                 updated_at = excluded.updated_at, last_seen = excluded.last_seen`,
        ).bind(character.id, l.key, l.itemID ?? null, l.link, nameFromLink(l.link), normalize(nameFromLink(l.link)), l.quantity, l.price,
            addonStatusToServer(l.status), now, now, lastSeen));
    }

    for (const row of existing.results) {
        if (seen.has(row.item_key)) continue;
        if (row.status === "active" || row.status === "missing" || row.status === "returned" || row.status === "stale") {
            statements.push(env.DB.prepare("UPDATE listings SET status = 'removed', updated_at = ? WHERE id = ?")
                .bind(now, row.id));
        } else if (row.status === "reserved") {
            // Withdrawn by the seller before sending: the order is cancelled.
            statements.push(env.DB.prepare("UPDATE listings SET status = 'removed', updated_at = ? WHERE id = ?")
                .bind(now, row.id));
            statements.push(env.DB.prepare(
                `UPDATE orders SET status = 'cancelled', cancelled_at = ?, updated_at = ?
                 WHERE listing_id = ? AND status = 'reserved'`,
            ).bind(now, now, row.id));
        }
    }
    if (statements.length > 0) await env.DB.batch(statements);
}

// Applies one order event reported by the addon, if it is consistent with the order.
async function applyOrderEvent(env: Env, now: number, event: SyncEvent, character: CharacterRow) {
    const orderId = Number(event.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) return; // test orders ("T1") stay local
    const order = await env.DB.prepare(
        "SELECT id, listing_id, seller_character_id, buyer_character_id, status FROM orders WHERE id = ?",
    ).bind(orderId).first<{ id: number; listing_id: number; seller_character_id: number; buyer_character_id: number; status: string }>();
    if (!order) return;
    const ts = Math.min(typeof event.ts === "number" ? event.ts : now, now);
    const isSeller = order.seller_character_id === character.id;
    const isBuyer = order.buyer_character_id === character.id;
    const db = env.DB;

    switch (event.type) {
        case "order_sent":
            if (isSeller && order.status === "reserved") {
                await db.batch([
                    db.prepare("UPDATE orders SET status = 'sent', sent_at = ?, pay_by = ?, updated_at = ? WHERE id = ?")
                        .bind(ts, ts + COD_DELAY, now, order.id),
                    db.prepare("UPDATE listings SET status = 'shipped', updated_at = ? WHERE id = ?").bind(now, order.listing_id),
                ]);
            }
            break;
        case "order_paid":
            if (isBuyer && order.status === "sent") {
                await db.prepare("UPDATE orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ?")
                    .bind(ts, now, order.id).run();
            }
            break;
        case "order_payment_received":
            if (isSeller && (order.status === "sent" || order.status === "paid")) {
                await db.batch([
                    db.prepare(`UPDATE orders SET status = 'completed', completed_at = ?, paid_at = COALESCE(paid_at, ?),
                                updated_at = ? WHERE id = ?`).bind(ts, ts, now, order.id),
                    db.prepare("UPDATE listings SET status = 'sold', updated_at = ? WHERE id = ?").bind(now, order.listing_id),
                ]);
            }
            break;
        case "order_returned":
            if (isSeller && order.status === "sent") {
                await db.batch([
                    db.prepare("UPDATE orders SET status = 'returned', returned_at = ?, updated_at = ? WHERE id = ?")
                        .bind(ts, now, order.id),
                    db.prepare("UPDATE listings SET status = 'returned', updated_at = ? WHERE id = ?").bind(now, order.listing_id),
                ]);
            }
            break;
        case "order_mismatch":
            if (isBuyer && order.status === "sent") {
                const reasons = typeof event.reasons === "string" ? event.reasons.slice(0, 500) : "mismatch";
                await db.prepare("UPDATE orders SET mismatch = ?, updated_at = ? WHERE id = ?").bind(reasons, now, order.id).run();
            }
            break;
    }
}

// Orders involving the user's characters that the addon must handle.
export async function ordersForAddon(env: Env, userId: number): Promise<AddonOrder[]> {
    const rows = await env.DB.prepare(
        `SELECT o.id, o.item_key, o.item_id, o.link, o.quantity, o.price, o.status, o.ship_by, o.pay_by,
                (SELECT COUNT(*) FROM orders x JOIN characters xb ON xb.id = x.buyer_character_id
                  WHERE xb.user_id = b.user_id AND x.status = 'completed') AS buyer_completed,
                (SELECT COUNT(*) FROM orders x JOIN characters xb ON xb.id = x.buyer_character_id
                  WHERE xb.user_id = b.user_id AND x.status = 'returned') AS buyer_unpaid,
                s.user_id AS seller_user, s.name AS seller_name, s.realm_name AS seller_realm, b.name AS buyer_name, b.realm_name AS buyer_realm
         FROM orders o
         JOIN characters s ON s.id = o.seller_character_id
         JOIN characters b ON b.id = o.buyer_character_id
         WHERE o.status IN ('reserved', 'sent') AND (s.user_id = ? OR b.user_id = ?)
         ORDER BY o.id`,
    ).bind(userId, userId).all<{
        id: number; item_key: string; item_id: number | null; link: string; quantity: number; price: number; status: string;
        ship_by: number; pay_by: number | null; buyer_completed: number; buyer_unpaid: number;
        seller_user: number; seller_name: string; seller_realm: string; buyer_name: string; buyer_realm: string;
    }>();
    return rows.results.map((r) => ({
        id: String(r.id),
        seller: `${r.seller_name}-${addonRealm(r.seller_realm)}`,
        buyer: `${r.buyer_name}-${addonRealm(r.buyer_realm)}`,
        key: r.item_key,
        link: r.link,
        itemID: r.item_id,
        quantity: r.quantity,
        price: r.price,
        status: r.status,
        role: r.seller_user === userId ? "seller" : "buyer",
        shipBy: r.ship_by,
        payBy: r.pay_by,
        buyerCompleted: r.buyer_completed,
        buyerUnpaid: r.buyer_unpaid,
    }));
}

export interface SyncResult {
    lastEventId: number;            // highest event id stored: the app can forget earlier ones
    unknownCharacters: string[];    // not found on the user's Battle.net account: log in again
    orders: AddonOrder[];
}

export async function sync(env: Env, deps: Deps, userId: number, body: unknown): Promise<SyncResult> {
    const req = validate(body);
    const now = deps.now();
    const characters = new Map<string, CharacterRow>();
    const unknown: string[] = [];

    for (const ch of req.characters) {
        const row = await findCharacter(env, userId, ch.key);
        if (!row) {
            unknown.push(ch.key);
            continue;
        }
        characters.set(ch.key, row);
        await syncListings(env, now, row, ch.listings);
    }

    // Events, in order, once each.
    let lastEventId = 0;
    const events = [...req.events].filter((e) => Number.isInteger(e.id) && typeof e.type === "string")
        .sort((a, b) => a.id - b.id);
    for (const event of events) {
        lastEventId = Math.max(lastEventId, event.id);
        const inserted = await env.DB.prepare(
            `INSERT INTO events (user_id, source, client_id, character, type, payload, ts, received_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, source, client_id) DO NOTHING`,
        ).bind(userId, req.source, event.id, event.character ?? null, event.type, JSON.stringify(event).slice(0, 4000),
            typeof event.ts === "number" ? event.ts : null, now).run();
        if (inserted.meta.changes === 0) continue; // already received
        if (!event.type.startsWith("order_") || !event.character) continue;
        const character = characters.get(event.character) ?? await findCharacter(env, userId, event.character);
        if (character) await applyOrderEvent(env, now, event, character);
    }

    return { lastEventId, unknownCharacters: unknown, orders: await ordersForAddon(env, userId) };
}
