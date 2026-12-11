// Catalog, orders and the user's own data.

import type { Deps, Env } from "./env";
import { DAY, HOUR, HttpError, normalize, qualityRank } from "./util";

export const SHIP_DELAY = 72 * HOUR;     // the seller has 3 days to send an order
export const STALE_AFTER = 14 * DAY;     // listings not synchronized for 2 weeks are hidden
export const MAX_OPEN_ORDERS = 20;       // per buyer account

export interface MyCharacter {
    id: number;
    name: string;
    realm: string;
    connectedRealmId: number | null;
    faction: string;
    level: number | null;
}

export async function myCharacters(env: Env, userId: number): Promise<MyCharacter[]> {
    const rows = await env.DB.prepare(
        `SELECT id, name, realm_name, connected_realm_id, faction, level FROM characters
         WHERE user_id = ? ORDER BY realm_name, name`,
    ).bind(userId).all<{ id: number; name: string; realm_name: string; connected_realm_id: number | null; faction: string; level: number | null }>();
    return rows.results.map((r) => ({
        id: r.id, name: r.name, realm: r.realm_name, connectedRealmId: r.connected_realm_id, faction: r.faction, level: r.level,
    }));
}

export interface CatalogQuery {
    connectedRealmId?: number;  // all markets when absent
    faction?: string;           // ALLIANCE | HORDE, both when absent
    search?: string;
    excludeUserId?: number;
    limit: number;
    offset: number;
}

export interface CatalogEntry {
    id: number;
    itemId: number | null;
    itemKey: string;
    link: string;
    name: string;
    quantity: number;
    price: number;
    seller: string;
    sellerRealm: string;
    connectedRealmId: number;
    faction: string;
    lastSeen: number;
    sellerCompleted: number;   // orders completed as a seller
    sellerExpired: number;     // orders the seller never sent
    quality: { rank: number; ranks: number } | null;  // crafting quality of reagents
}

// Active listings, on every market or filtered by market and faction. Anyone can buy from any
// market by creating a character there: the site tells which listings the buyer can receive.
export async function catalog(env: Env, deps: Deps, q: CatalogQuery): Promise<CatalogEntry[]> {
    const conditions = ["l.status = 'active'", "l.last_seen >= ?", "c.connected_realm_id IS NOT NULL"];
    const params: unknown[] = [deps.now() - STALE_AFTER];
    if (q.connectedRealmId) {
        conditions.push("c.connected_realm_id = ?");
        params.push(q.connectedRealmId);
    }
    if (q.faction) {
        conditions.push("c.faction = ?");
        params.push(q.faction);
    }
    const search = q.search ? normalize(q.search) : "";
    if (search) {
        // Normalized text contains letters and digits only: no LIKE wildcard to escape.
        conditions.push("l.search_name LIKE ?");
        params.push(`%${search}%`);
    }
    if (q.excludeUserId) {
        conditions.push("c.user_id <> ?");
        params.push(q.excludeUserId);
    }
    params.push(q.limit, q.offset);
    const rows = await env.DB.prepare(
        `SELECT l.id, l.item_id, l.item_key, l.link, l.name, l.quantity, l.price, l.last_seen, c.name AS seller, c.realm_name,
            c.connected_realm_id, c.faction,
            (SELECT COUNT(*) FROM orders o JOIN characters sc ON sc.id = o.seller_character_id
              WHERE sc.user_id = c.user_id AND o.status = 'completed') AS completed,
            (SELECT COUNT(*) FROM orders o JOIN characters sc ON sc.id = o.seller_character_id
              WHERE sc.user_id = c.user_id AND o.status = 'expired') AS expired
         FROM listings l JOIN characters c ON c.id = l.character_id
         WHERE ${conditions.join(" AND ")}
         ORDER BY l.name COLLATE NOCASE, l.price
         LIMIT ? OFFSET ?`,
    ).bind(...params).all<{
        id: number; item_id: number | null; item_key: string; link: string; name: string; quantity: number; price: number;
        last_seen: number; seller: string; realm_name: string; connected_realm_id: number; faction: string;
        completed: number; expired: number;
    }>();
    return rows.results.map((r) => ({
        id: r.id, itemId: r.item_id, itemKey: r.item_key, link: r.link, name: r.name, quantity: r.quantity, price: r.price,
        seller: r.seller, sellerRealm: r.realm_name, connectedRealmId: r.connected_realm_id, faction: r.faction,
        lastSeen: r.last_seen, sellerCompleted: r.completed, sellerExpired: r.expired, quality: qualityRank(r.link),
    }));
}

// Item names for the search box, most offered first; names starting with the text come first.
export async function suggest(env: Env, deps: Deps, text: string): Promise<{ name: string; count: number }[]> {
    const search = normalize(text);
    if (search.length < 2) return [];
    const rows = await env.DB.prepare(
        `SELECT l.name, COUNT(*) AS n, MAX(l.search_name LIKE ?) AS prefix
         FROM listings l
         WHERE l.status = 'active' AND l.last_seen >= ? AND l.search_name LIKE ?
         GROUP BY l.name
         ORDER BY prefix DESC, n DESC, l.name COLLATE NOCASE
         LIMIT 8`,
    ).bind(`${search}%`, deps.now() - STALE_AFTER, `%${search}%`).all<{ name: string; n: number }>();
    return rows.results.map((r) => ({ name: r.name, count: r.n }));
}

export interface Stats {
    listings: number;        // active listings
    items: number;           // distinct items on sale
    sellers: number;         // accounts with active listings
    markets: number;         // connected-realm groups with active listings
    sales: number;           // completed orders
    gold: number;            // copper exchanged through completed orders
    openOrders: number;      // reserved or in the mail
}

export async function stats(env: Env, deps: Deps): Promise<Stats> {
    const fresh = deps.now() - STALE_AFTER;
    const listings = await env.DB.prepare(
        `SELECT COUNT(*) AS listings, COUNT(DISTINCT l.item_key) AS items, COUNT(DISTINCT c.user_id) AS sellers,
                COUNT(DISTINCT c.connected_realm_id) AS markets
         FROM listings l JOIN characters c ON c.id = l.character_id
         WHERE l.status = 'active' AND l.last_seen >= ?`,
    ).bind(fresh).first<{ listings: number; items: number; sellers: number; markets: number }>();
    const orders = await env.DB.prepare(
        `SELECT SUM(status = 'completed') AS sales, COALESCE(SUM(CASE WHEN status = 'completed' THEN price END), 0) AS gold,
                SUM(status IN ('reserved', 'sent', 'paid')) AS open
         FROM orders`,
    ).first<{ sales: number | null; gold: number; open: number | null }>();
    return {
        listings: listings?.listings ?? 0, items: listings?.items ?? 0, sellers: listings?.sellers ?? 0,
        markets: listings?.markets ?? 0, sales: orders?.sales ?? 0, gold: orders?.gold ?? 0, openOrders: orders?.open ?? 0,
    };
}

// ----------------------------------------------------------------------------
// Orders
// ----------------------------------------------------------------------------
export async function placeOrder(env: Env, deps: Deps, userId: number, listingId: number, buyerCharacterId: number) {
    const now = deps.now();
    const db = env.DB;
    const buyer = await db.prepare(
        "SELECT id, user_id, connected_realm_id, faction FROM characters WHERE id = ?",
    ).bind(buyerCharacterId).first<{ id: number; user_id: number; connected_realm_id: number | null; faction: string }>();
    if (!buyer || buyer.user_id !== userId) throw new HttpError(403, "not_your_character");

    const listing = await db.prepare(
        `SELECT l.id, l.item_key, l.item_id, l.link, l.name, l.quantity, l.price, l.status, l.last_seen,
                c.id AS seller_id, c.user_id AS seller_user, c.connected_realm_id, c.faction
         FROM listings l JOIN characters c ON c.id = l.character_id WHERE l.id = ?`,
    ).bind(listingId).first<{
        id: number; item_key: string; item_id: number | null; link: string; name: string; quantity: number; price: number;
        status: string; last_seen: number; seller_id: number; seller_user: number; connected_realm_id: number | null; faction: string;
    }>();
    if (!listing || listing.status !== "active" || listing.last_seen < now - STALE_AFTER) {
        throw new HttpError(409, "listing_unavailable");
    }
    if (listing.seller_user === userId) throw new HttpError(409, "own_listing");
    if (listing.connected_realm_id === null || listing.connected_realm_id !== buyer.connected_realm_id
        || listing.faction !== buyer.faction) {
        throw new HttpError(409, "not_same_market"); // mail cannot reach this character
    }

    const open = await db.prepare(
        `SELECT COUNT(*) AS n FROM orders o JOIN characters b ON b.id = o.buyer_character_id
         WHERE b.user_id = ? AND o.status IN ('reserved', 'sent')`,
    ).bind(userId).first<{ n: number }>();
    if ((open?.n ?? 0) >= MAX_OPEN_ORDERS) throw new HttpError(429, "too_many_open_orders");

    // Reserve atomically: only one buyer can take an active listing.
    const reserved = await db.prepare(
        "UPDATE listings SET status = 'reserved', updated_at = ? WHERE id = ? AND status = 'active'",
    ).bind(now, listing.id).run();
    if (reserved.meta.changes !== 1) throw new HttpError(409, "listing_unavailable");

    const order = await db.prepare(
        `INSERT INTO orders (listing_id, seller_character_id, buyer_character_id, item_key, item_id, link, name,
                             quantity, price, status, created_at, updated_at, ship_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?) RETURNING id`,
    ).bind(listing.id, listing.seller_id, buyer.id, listing.item_key, listing.item_id, listing.link, listing.name,
        listing.quantity, listing.price, now, now, now + SHIP_DELAY).first<{ id: number }>();
    return { id: order!.id, shipBy: now + SHIP_DELAY };
}

// The buyer or the seller can cancel an order that has not been sent yet.
export async function cancelOrder(env: Env, deps: Deps, userId: number, orderId: number) {
    const now = deps.now();
    const db = env.DB;
    const order = await db.prepare(
        `SELECT o.id, o.listing_id, o.status, s.user_id AS seller_user, b.user_id AS buyer_user
         FROM orders o JOIN characters s ON s.id = o.seller_character_id JOIN characters b ON b.id = o.buyer_character_id
         WHERE o.id = ?`,
    ).bind(orderId).first<{ id: number; listing_id: number; status: string; seller_user: number; buyer_user: number }>();
    if (!order || (order.seller_user !== userId && order.buyer_user !== userId)) throw new HttpError(404, "order_not_found");
    if (order.status !== "reserved") throw new HttpError(409, "order_not_cancellable");
    await db.batch([
        db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ? AND status = 'reserved'")
            .bind(now, now, order.id),
        db.prepare("UPDATE listings SET status = 'active', updated_at = ? WHERE id = ? AND status = 'reserved'")
            .bind(now, order.listing_id),
    ]);
}

export interface MyOrder {
    id: number;
    role: "buyer" | "seller";
    itemId: number | null;
    itemKey: string;
    link: string;
    name: string;
    quantity: number;
    price: number;
    status: string;
    seller: string;
    buyer: string;
    createdAt: number;
    shipBy: number;
    payBy: number | null;
    mismatch: string | null;
    quality: { rank: number; ranks: number } | null;
    buyerCompleted: number;   // the buyer's reputation, useful to the seller
    buyerUnpaid: number;
}

export async function myOrders(env: Env, userId: number): Promise<MyOrder[]> {
    const rows = await env.DB.prepare(
        `SELECT o.id, o.item_id, o.item_key, o.link, o.name, o.quantity, o.price, o.status, o.created_at, o.ship_by, o.pay_by, o.mismatch,
                s.name || '-' || s.realm_name AS seller, b.name || '-' || b.realm_name AS buyer, s.user_id AS seller_user,
                (SELECT COUNT(*) FROM orders x JOIN characters xb ON xb.id = x.buyer_character_id
                  WHERE xb.user_id = b.user_id AND x.status = 'completed') AS buyer_completed,
                (SELECT COUNT(*) FROM orders x JOIN characters xb ON xb.id = x.buyer_character_id
                  WHERE xb.user_id = b.user_id AND x.status = 'returned') AS buyer_unpaid
         FROM orders o JOIN characters s ON s.id = o.seller_character_id JOIN characters b ON b.id = o.buyer_character_id
         WHERE s.user_id = ? OR b.user_id = ?
         ORDER BY o.id DESC LIMIT 100`,
    ).bind(userId, userId).all<{
        id: number; item_id: number | null; item_key: string; link: string; name: string; quantity: number; price: number;
        status: string; created_at: number;
        ship_by: number; pay_by: number | null; mismatch: string | null; seller: string; buyer: string; seller_user: number;
        buyer_completed: number; buyer_unpaid: number;
    }>();
    return rows.results.map((r) => ({
        id: r.id, role: r.seller_user === userId ? "seller" : "buyer", itemId: r.item_id, itemKey: r.item_key, link: r.link, name: r.name, quantity: r.quantity,
        price: r.price, status: r.status, seller: r.seller, buyer: r.buyer, createdAt: r.created_at, shipBy: r.ship_by,
        payBy: r.pay_by, mismatch: r.mismatch, quality: qualityRank(r.link),
        buyerCompleted: r.buyer_completed, buyerUnpaid: r.buyer_unpaid,
    }));
}

// ----------------------------------------------------------------------------
// Markets and the seller's own listings
// ----------------------------------------------------------------------------
export interface Market {
    connectedRealmId: number;
    realms: string[];
    alliance: number;   // active listings
    horde: number;
}

// Connected-realm groups known to the server, with their realms and active listings per faction.
export async function markets(env: Env, deps: Deps): Promise<Market[]> {
    const realms = await env.DB.prepare(
        "SELECT connected_realm_id, name FROM realms WHERE region = ? AND connected_realm_id IS NOT NULL ORDER BY name",
    ).bind(env.REGION).all<{ connected_realm_id: number; name: string }>();
    const counts = await env.DB.prepare(
        `SELECT c.connected_realm_id, c.faction, COUNT(*) AS n FROM listings l JOIN characters c ON c.id = l.character_id
         WHERE l.status = 'active' AND l.last_seen >= ? AND c.connected_realm_id IS NOT NULL
         GROUP BY c.connected_realm_id, c.faction`,
    ).bind(deps.now() - STALE_AFTER).all<{ connected_realm_id: number; faction: string; n: number }>();
    const byId = new Map<number, Market>();
    for (const r of realms.results) {
        const m = byId.get(r.connected_realm_id) ?? { connectedRealmId: r.connected_realm_id, realms: [], alliance: 0, horde: 0 };
        m.realms.push(r.name);
        byId.set(r.connected_realm_id, m);
    }
    for (const c of counts.results) {
        const m = byId.get(c.connected_realm_id);
        if (!m) continue;
        if (c.faction === "ALLIANCE") m.alliance = c.n;
        if (c.faction === "HORDE") m.horde = c.n;
    }
    return [...byId.values()].sort((a, b) => a.realms[0].localeCompare(b.realms[0]));
}

export interface MyListing {
    id: number;
    character: string;
    itemId: number | null;
    itemKey: string;
    link: string;
    name: string;
    quantity: number;
    price: number;
    status: string;
    lastSeen: number;
    quality: { rank: number; ranks: number } | null;
}

export async function myListings(env: Env, userId: number): Promise<MyListing[]> {
    const rows = await env.DB.prepare(
        `SELECT l.id, c.name || '-' || c.realm_name AS character, l.item_id, l.item_key, l.link, l.name, l.quantity,
                l.price, l.status, l.last_seen
         FROM listings l JOIN characters c ON c.id = l.character_id
         WHERE c.user_id = ? AND l.status NOT IN ('removed', 'sold')
         ORDER BY character, l.name COLLATE NOCASE`,
    ).bind(userId).all<{
        id: number; character: string; item_id: number | null; item_key: string; link: string; name: string;
        quantity: number; price: number; status: string; last_seen: number;
    }>();
    return rows.results.map((r) => ({
        id: r.id, character: r.character, itemId: r.item_id, itemKey: r.item_key, link: r.link, name: r.name,
        quantity: r.quantity, price: r.price, status: r.status, lastSeen: r.last_seen, quality: qualityRank(r.link),
    }));
}
