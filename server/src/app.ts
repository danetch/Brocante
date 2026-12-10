import { Hono } from "hono";
import { authMiddleware, authRoutes, requireUser } from "./auth";
import { type AppEnv, type Deps, defaultDeps } from "./env";
import { cancelOrder, catalog, markets, myCharacters, myListings, myOrders, placeOrder } from "./market";
import { sync } from "./sync";
import { HttpError } from "./util";

function intParam(value: string | undefined, name: string): number {
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `bad_${name}`);
    return n;
}

export function createApp(deps: Deps = defaultDeps) {
    const app = new Hono<AppEnv>();

    app.onError((err, c) => {
        if (err instanceof HttpError) return c.json({ error: err.code }, err.status as 400);
        console.error(err);
        return c.json({ error: "internal_error" }, 500);
    });

    app.use("*", authMiddleware(deps));
    app.route("/auth", authRoutes(deps));

    app.get("/api/health", (c) => c.json({ ok: true }));

    // --- The logged-in user -------------------------------------------------
    app.get("/api/me", requireUser, async (c) => {
        const user = c.get("user")!;
        return c.json({ battletag: user.battletag, characters: await myCharacters(c.env, user.id) });
    });

    // --- Companion app ------------------------------------------------------
    app.post("/api/sync", requireUser, async (c) => {
        const body = await c.req.json().catch(() => null);
        return c.json(await sync(c.env, deps, c.get("user")!.id, body));
    });

    app.get("/api/my-listings", requireUser, async (c) => c.json({ listings: await myListings(c.env, c.get("user")!.id) }));

    // --- Markets and catalog -----------------------------------------------
    app.get("/api/markets", async (c) => c.json({ markets: await markets(c.env, deps) }));

    // Either ?buyer=<characterId> (logged in: that character's market, without own listings)
    // or ?realm=<connectedRealmId>&faction=ALLIANCE|HORDE (public browsing).
    app.get("/api/catalog", async (c) => {
        const user = c.get("user");
        let connectedRealmId: number;
        let faction: string;
        const buyerParam = c.req.query("buyer");
        if (buyerParam) {
            if (!user) throw new HttpError(401, "not_logged_in");
            const buyer = (await myCharacters(c.env, user.id)).find((ch) => ch.id === Number(buyerParam));
            if (!buyer || buyer.connectedRealmId === null) throw new HttpError(403, "not_your_character");
            connectedRealmId = buyer.connectedRealmId;
            faction = buyer.faction;
        } else {
            connectedRealmId = intParam(c.req.query("realm"), "realm");
            faction = (c.req.query("faction") ?? "").toUpperCase();
            if (faction !== "ALLIANCE" && faction !== "HORDE") throw new HttpError(400, "bad_faction");
        }
        const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 100);
        const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
        const search = (c.req.query("q") ?? "").trim().slice(0, 64) || undefined;
        const entries = await catalog(c.env, deps, {
            connectedRealmId, faction, search, limit, offset, excludeUserId: user?.id,
        });
        return c.json({ connectedRealmId, faction, entries });
    });

    // --- Orders -------------------------------------------------------------
    app.get("/api/orders", requireUser, async (c) => c.json({ orders: await myOrders(c.env, c.get("user")!.id) }));

    app.post("/api/orders", requireUser, async (c) => {
        const body = (await c.req.json().catch(() => ({}))) as { listingId?: unknown; buyerCharacterId?: unknown };
        const order = await placeOrder(c.env, deps, c.get("user")!.id,
            intParam(String(body.listingId), "listing"), intParam(String(body.buyerCharacterId), "buyer"));
        return c.json(order, 201);
    });

    app.post("/api/orders/:id/cancel", requireUser, async (c) => {
        await cancelOrder(c.env, deps, c.get("user")!.id, intParam(c.req.param("id"), "order"));
        return c.json({ ok: true });
    });

    return app;
}
