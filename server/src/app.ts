import { Hono } from "hono";
import { authMiddleware, authRoutes, requireUser } from "./auth";
import { type AppEnv, type Deps, defaultDeps } from "./env";
import { cancelOrder, catalog, markets, myCharacters, myListings, myOrders, placeOrder, stats, suggest } from "./market";
import { limitByIp, limitWrites } from "./ratelimit";
import { sync } from "./sync";
import { HttpError, appVersion, compareVersions } from "./util";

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

    // Companion apps older than MIN_APP_VERSION are refused with 426 and asked to update
    // (their version is in the User-Agent). Browsers are not concerned.
    app.use("/api/*", async (c, next) => {
        const version = appVersion(c.req.header("User-Agent"));
        const min = c.env.MIN_APP_VERSION;
        if (version && min && compareVersions(version, min) < 0) {
            return c.json({ error: "app_outdated", minVersion: min }, 426);
        }
        await next();
    });

    app.use("*", limitByIp(deps));
    app.use("*", authMiddleware(deps));
    app.use("*", limitWrites(deps));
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

    // Every market by default; ?realm=<connectedRealmId> and ?faction=ALLIANCE|HORDE narrow it down.
    // Logged-in users do not see their own listings.
    app.get("/api/catalog", async (c) => {
        const user = c.get("user");
        const realm = c.req.query("realm");
        const connectedRealmId = realm ? intParam(realm, "realm") : undefined;
        const factionParam = (c.req.query("faction") ?? "").toUpperCase();
        if (factionParam && factionParam !== "ALLIANCE" && factionParam !== "HORDE") throw new HttpError(400, "bad_faction");
        const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 100);
        const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
        const search = (c.req.query("q") ?? "").trim().slice(0, 64) || undefined;
        const entries = await catalog(c.env, deps, {
            connectedRealmId, faction: factionParam || undefined, search, limit, offset, excludeUserId: user?.id,
        });
        return c.json({ entries });
    });

    app.get("/api/suggest", async (c) => {
        const text = (c.req.query("q") ?? "").slice(0, 64);
        return c.json({ suggestions: await suggest(c.env, deps, text) });
    });

    app.get("/api/stats", async (c) => {
        c.header("Cache-Control", "public, max-age=60");
        return c.json(await stats(c.env, deps));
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
