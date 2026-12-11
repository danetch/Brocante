import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { runMaintenance } from "../src/cron";
import { normalize, qualityRank } from "../src/util";
import { SWORD, SWORD_KEY, WOOL, WOOL_KEY, createTestApp } from "./helpers";

const SELLER = {
    id: 1001, battletag: "Danetch#1234",
    characters: [
        { name: "Lofo", realm: "Ysondre", slug: "ysondre", faction: "HORDE" as const },
        { name: "Lofoct", realm: "Culte de la Rivenoire", slug: "culte-de-la-rivenoire", faction: "ALLIANCE" as const },
    ],
};
const BUYER = {
    id: 2002, battletag: "Acheteur#5678",
    characters: [
        { name: "Grokk", realm: "Ysondre", slug: "ysondre", faction: "HORDE" as const },
        { name: "Elune", realm: "Ysondre", slug: "ysondre", faction: "ALLIANCE" as const },
    ],
};

function syncBody(characters: { key: string; listings: unknown[] }[], events: unknown[] = []) {
    return { version: 1, source: "ACCOUNT1", characters, events };
}

function listing(key: string, link: string, quantity: number, price: number, status = "active") {
    return { key, link, itemID: Number(/item:(\d+)/.exec(key)![1]), quantity, price, status };
}

describe("Brocante server", () => {
    let t: ReturnType<typeof createTestApp>;
    let seller: ReturnType<ReturnType<typeof createTestApp>["api"]>;
    let buyer: ReturnType<ReturnType<typeof createTestApp>["api"]>;
    let buyerChars: { id: number; name: string; faction: string }[];

    beforeEach(async () => {
        // The database is shared by the tests of this file: start each test empty.
        await env.DB.batch(["events", "orders", "listings", "sessions", "oauth_states", "characters", "realms", "users"]
            .map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
        t = createTestApp();
        seller = t.api(await t.loginApp("code-seller", SELLER));
        buyer = t.api(await t.loginApp("code-buyer", BUYER));
        buyerChars = (await buyer.get("/api/me")).body.characters;
    });

    it("normalizes realm names the same way for the addon and the API", () => {
        expect(normalize("CultedelaRivenoire")).toBe(normalize("Culte de la Rivenoire"));
        expect(normalize("MarécagesdeZangar")).toBe(normalize("marecages-de-zangar"));
    });

    it("reads the crafting quality of reagents", () => {
        expect(qualityRank("|cff…|Hitem:1|h[Minerai |A:Professions-ChatIcon-Quality-12-Tier2:17:15::1|a]|h|r")).toEqual({ rank: 2, ranks: 2 });
        expect(qualityRank("|cff…|Hitem:1|h[Lin |A:Professions-ChatIcon-Quality-Tier3:17:15::1|a]|h|r")).toEqual({ rank: 3, ranks: 3 });
        expect(qualityRank(WOOL)).toBeNull();
    });

    it("logs in with Battle.net and stores characters with their connected realm", async () => {
        const me = await seller.get("/api/me");
        expect(me.status).toBe(200);
        expect(me.body.battletag).toBe("Danetch#1234");
        expect(me.body.characters).toHaveLength(2);
        const lofo = me.body.characters.find((c: any) => c.name === "Lofo");
        expect(lofo).toMatchObject({ realm: "Ysondre", connectedRealmId: 1335, faction: "HORDE" });
        const user = await env.DB.prepare("SELECT bnet_hash FROM users WHERE battletag = 'Danetch#1234'").first<{ bnet_hash: string }>();
        expect(user!.bnet_hash).not.toContain("1001"); // only a keyed hash is stored
    });

    it("rejects requests without a session", async () => {
        const res = await t.request("/api/me");
        expect(res.status).toBe(401);
    });

    it("refuses a callback with an unknown state", async () => {
        const res = await t.request("/auth/callback?code=x&state=forged");
        expect(res.status).toBe(400);
    });

    it("requires the site's origin for cookie sessions", async () => {
        const cookie = await t.loginWeb("code-web", BUYER);
        const ok = await t.request("/api/me", { headers: { Cookie: cookie } });
        expect(ok.status).toBe(200);
        const body = JSON.stringify({ listingId: 1, buyerCharacterId: 1 });
        const forged = await t.request("/api/orders", { method: "POST", headers: { Cookie: cookie }, body });
        expect(forged.status).toBe(403);
    });

    it("synchronizes listings and reports unknown characters", async () => {
        const res = await seller.post("/api/sync", syncBody([
            { key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000), listing(SWORD_KEY, SWORD, 1, 2_000_000)] },
            { key: "Inconnu-Ysondre", listings: [listing(WOOL_KEY, WOOL, 1, 10000)] },
            { key: "Lofoct-CultedelaRivenoire", listings: [] },
        ]));
        expect(res.status).toBe(200);
        expect(res.body.unknownCharacters).toEqual(["Inconnu-Ysondre"]);
        const rows = await env.DB.prepare("SELECT name, status FROM listings ORDER BY name").all();
        expect(rows.results).toEqual([{ name: "Épée de test", status: "active" }, { name: "Étoffe de laine", status: "active" }]);

        // A listing no longer sent has been withdrawn in the game.
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const wool = await env.DB.prepare("SELECT status FROM listings WHERE item_key = ?").bind(WOOL_KEY).first();
        expect(wool).toEqual({ status: "removed" });
    });

    it("rejects malformed sync requests", async () => {
        expect((await seller.post("/api/sync", { version: 2 })).status).toBe(400);
        expect((await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [{ key: "x" }] }]))).status).toBe(400);
    });

    it("shows every market, with filters, and tells where each listing is", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const grokk = buyerChars.find((c) => c.name === "Grokk")!;   // Horde, Ysondre: same market
        const elune = buyerChars.find((c) => c.name === "Elune")!;   // Alliance: other faction

        const all = await buyer.get("/api/catalog");
        expect(all.body.entries).toHaveLength(1);
        expect(all.body.entries[0]).toMatchObject({ connectedRealmId: 1335, faction: "HORDE", sellerRealm: "Ysondre" });

        const same = await buyer.get(`/api/catalog?realm=1335&faction=HORDE`);
        expect(same.body.entries).toHaveLength(1);
        expect(same.body.entries[0]).toMatchObject({ name: "Épée de test", seller: "Lofo", price: 2_000_000, sellerCompleted: 0 });

        const other = await buyer.get(`/api/catalog?realm=1335&faction=ALLIANCE`);
        expect(other.body.entries).toHaveLength(0);

        // Public browsing, and search.
        const pub = await t.request("/api/catalog?realm=1335&faction=horde&q=%C3%A9p%C3%A9e", { headers: {} });
        expect(((await pub.json()) as any).entries).toHaveLength(1);

        // The seller does not see his own listings when shopping.
        const sellerChars = (await seller.get("/api/me")).body.characters;
        const lofo = sellerChars.find((c: any) => c.name === "Lofo");
        expect((await seller.get("/api/catalog")).body.entries).toHaveLength(0);
    });

    it("runs a whole sale: order, shipping, payment", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const grokk = buyerChars.find((c) => c.name === "Grokk")!;
        const entry = (await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries[0];

        // Elune (Alliance) cannot buy from a Horde seller; Grokk can, once.
        const elune = buyerChars.find((c) => c.name === "Elune")!;
        expect((await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: elune.id })).body.error).toBe("not_same_market");
        const placed = await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: grokk.id });
        expect(placed.status).toBe(201);
        expect((await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: grokk.id })).status).toBe(409);
        expect((await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries).toHaveLength(0);

        // Both addons receive the order through their app.
        const forSeller = await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const orderId = String(placed.body.id);
        expect(forSeller.body.orders).toEqual([{
            id: orderId, seller: "Lofo-Ysondre", buyer: "Grokk-Ysondre", key: SWORD_KEY, link: SWORD,
            itemID: 12345, quantity: 1, price: 2_000_000, status: "reserved", role: "seller",
            shipBy: t.clock.now + 72 * 3600, payBy: null, buyerCompleted: 0, buyerUnpaid: 0,
        }]);
        const forBuyer = (await buyer.post("/api/sync", syncBody([]))).body.orders;
        expect(forBuyer).toHaveLength(1);
        expect(forBuyer[0].role).toBe("buyer");

        // Seller sends the mail.
        t.clock.now += 3600;
        const sent = await seller.post("/api/sync", syncBody(
            [{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000, "shipped")] }],
            [{ id: 10, ts: t.clock.now, type: "order_sent", character: "Lofo-Ysondre", orderId }],
        ));
        expect(sent.body.lastEventId).toBe(10);
        let order = await env.DB.prepare("SELECT status, sent_at, pay_by FROM orders WHERE id = ?").bind(orderId).first<any>();
        expect(order.status).toBe("sent");
        expect(order.pay_by - order.sent_at).toBe(2 * 86400);

        // Buyer pays (and the same event sent twice is only applied once).
        const paid = { id: 7, ts: t.clock.now + 60, type: "order_paid", character: "Grokk-Ysondre", orderId };
        await buyer.post("/api/sync", { ...syncBody([], [paid]), source: "ACCOUNT2" });
        await buyer.post("/api/sync", { ...syncBody([], [paid]), source: "ACCOUNT2" });
        order = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(orderId).first();
        expect(order.status).toBe("paid");

        // Seller collects the payment; the addon has dropped the sold listing.
        const done = await seller.post("/api/sync", syncBody(
            [{ key: "Lofo-Ysondre", listings: [] }],
            [{ id: 11, ts: t.clock.now + 120, type: "order_payment_received", character: "Lofo-Ysondre", orderId, amount: 2_000_000 }],
        ));
        expect(done.body.orders).toEqual([]);
        order = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(orderId).first();
        expect(order.status).toBe("completed");
        const sold = await env.DB.prepare("SELECT status FROM listings WHERE item_key = ?").bind(SWORD_KEY).first();
        expect(sold).toEqual({ status: "sold" });

        const history = (await buyer.get("/api/orders")).body.orders;
        expect(history[0]).toMatchObject({ role: "buyer", status: "completed", seller: "Lofo-Ysondre" });
    });

    it("ignores order events from the wrong character", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const grokk = buyerChars.find((c) => c.name === "Grokk")!;
        const entry = (await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries[0];
        const { id } = (await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: grokk.id })).body;
        // The buyer claims the order was sent: not his role.
        await buyer.post("/api/sync", syncBody([], [{ id: 1, type: "order_sent", character: "Grokk-Ysondre", orderId: String(id) }]));
        const order = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(id).first();
        expect(order).toEqual({ status: "reserved" });
    });

    it("puts the listing back on sale when an order is cancelled or not sent in time", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const grokk = buyerChars.find((c) => c.name === "Grokk")!;
        const entry = (await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries[0];

        const first = (await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: grokk.id })).body;
        expect((await buyer.post(`/api/orders/${first.id}/cancel`)).status).toBe(200);
        expect((await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries).toHaveLength(1);

        const second = (await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: grokk.id })).body;
        t.clock.now += 72 * 3600 + 1;
        // The seller keeps synchronizing, but never sends the mail.
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const result = await runMaintenance(env, t.clock.now);
        expect(result.expiredOrders).toBe(1);
        const order = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(second.id).first();
        expect(order).toEqual({ status: "expired" });
        // The seller may have stopped playing: hidden until the next synchronization.
        expect((await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries).toHaveLength(0);
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const back = (await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries;
        expect(back).toHaveLength(1);
        expect(back[0].sellerExpired).toBe(1); // shows in the seller's reputation
    });

    it("handles an unpaid mail coming back", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000)] }]));
        const grokk = buyerChars.find((c) => c.name === "Grokk")!;
        const entry = (await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries[0];
        const { id } = (await buyer.post("/api/orders", { listingId: entry.id, buyerCharacterId: grokk.id })).body;
        const orderId = String(id);
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000, "shipped")] }],
            [{ id: 1, type: "order_sent", character: "Lofo-Ysondre", orderId }]));
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000, "returned")] }],
            [{ id: 2, type: "order_returned", character: "Lofo-Ysondre", orderId }]));
        expect(await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(id).first()).toEqual({ status: "returned" });
        // The unpaid return counts in the buyer's reputation, visible to sellers.
        const sold = (await seller.get("/api/orders")).body.orders[0];
        expect(sold).toMatchObject({ role: "seller", buyerUnpaid: 1, buyerCompleted: 0 });

        // Once taken back from the mailbox, the addon lists it as active again.
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000)] }]));
        expect((await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries).toHaveLength(1);
    });

    it("suggests item names and computes statistics", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [
            listing(WOOL_KEY, WOOL, 20, 50000), listing(SWORD_KEY, SWORD, 1, 2_000_000)] }]));
        const res = await t.request("/api/suggest?q=etof");
        expect(((await res.json()) as any).suggestions).toEqual([{ name: "Étoffe de laine", count: 1 }]);
        expect(((await (await t.request("/api/suggest?q=e")).json()) as any).suggestions).toEqual([]);

        const stats = (await (await t.request("/api/stats")).json()) as any;
        expect(stats).toEqual({ listings: 2, items: 2, sellers: 1, markets: 1, sales: 0, gold: 0, openOrders: 0 });
    });

    it("lists markets publicly and the seller's own listings", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000)] }]));
        const res = await t.request("/api/markets");
        const { markets } = (await res.json()) as any;
        const ysondre = markets.find((m: any) => m.connectedRealmId === 1335);
        expect(ysondre).toMatchObject({ realms: ["Ysondre"], horde: 1, alliance: 0 });
        expect(markets.find((m: any) => m.connectedRealmId === 1086)).toMatchObject({ horde: 0, alliance: 0 });

        const mine = (await seller.get("/api/my-listings")).body.listings;
        expect(mine).toEqual([expect.objectContaining({ character: "Lofo-Ysondre", name: "Étoffe de laine", status: "active" })]);
        expect((await buyer.get("/api/my-listings")).body.listings).toEqual([]);
    });

    it("hides listings whose seller stopped synchronizing", async () => {
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000)] }]));
        t.clock.now += 15 * 86400;
        expect((await runMaintenance(env, t.clock.now)).staleListings).toBe(1);
        const grokk = buyerChars.find((c) => c.name === "Grokk")!;
        expect((await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries).toHaveLength(0);
        await seller.post("/api/sync", syncBody([{ key: "Lofo-Ysondre", listings: [listing(WOOL_KEY, WOOL, 20, 50000)] }]));
        expect((await buyer.get(`/api/catalog?realm=1335&faction=HORDE`)).body.entries).toHaveLength(1);
    });
});
