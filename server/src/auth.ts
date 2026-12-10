// Battle.net login, sessions and authentication middleware.
//
// Web:  /auth/login -> Battle.net -> /auth/callback -> session cookie -> "/"
// App:  /auth/login?app=1&port=N -> Battle.net -> /auth/callback
//       -> http://127.0.0.1:N/callback?token=... (the companion app listens on that port)

import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as bnet from "./blizzard";
import type { AppEnv, Deps, Env } from "./env";
import { DAY, HttpError, hmac, normalize, normalizeName, randomToken, sha256 } from "./util";

export const SESSION_COOKIE = "broc_session";
const STATE_TTL = 10 * 60;
const SESSION_TTL = { web: 30 * DAY, app: 90 * DAY } as const;
const REALM_TTL = 7 * DAY;

// ----------------------------------------------------------------------------
// Sessions
// ----------------------------------------------------------------------------
export async function createSession(env: Env, now: number, userId: number, kind: "web" | "app"): Promise<string> {
    const token = randomToken();
    await env.DB.prepare(
        "INSERT INTO sessions (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(await sha256(token), userId, kind, now, now + SESSION_TTL[kind]).run();
    return token;
}

// Reads the session from "Authorization: Bearer <token>" (app) or the session cookie (web).
export function authMiddleware(deps: Deps): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
        c.set("user", null);
        c.set("sessionKind", null);
        const header = c.req.header("Authorization");
        const token = header?.startsWith("Bearer ") ? header.slice(7) : getCookie(c, SESSION_COOKIE);
        if (token) {
            const now = deps.now();
            const row = await c.env.DB.prepare(
                `SELECT s.token_hash, s.kind, u.id, u.battletag FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ? AND s.expires_at > ?`,
            ).bind(await sha256(token), now).first<{ token_hash: string; kind: "web" | "app"; id: number; battletag: string | null }>();
            if (row) {
                c.set("user", { id: row.id, battletag: row.battletag });
                c.set("sessionKind", row.kind);
                await c.env.DB.prepare("UPDATE sessions SET last_used_at = ? WHERE token_hash = ?").bind(now, row.token_hash).run();
            }
        }
        await next();
    };
}

// Requires a logged-in user. Cookie sessions must also come from our own pages (CSRF).
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
    const user = c.get("user");
    if (!user) throw new HttpError(401, "not_logged_in");
    if (c.get("sessionKind") === "web" && c.req.method !== "GET") {
        const origin = c.req.header("Origin");
        const expected = new URL(c.env.PUBLIC_URL).origin;
        if (origin !== expected) throw new HttpError(403, "bad_origin");
    }
    await next();
};

// ----------------------------------------------------------------------------
// Login: user, characters and their connected realms
// ----------------------------------------------------------------------------
async function upsertUser(env: Env, now: number, bnetId: number, battletag: string | null): Promise<number> {
    const hash = await hmac(env.HASH_SECRET, `${env.REGION}:${bnetId}`);
    const row = await env.DB.prepare(
        `INSERT INTO users (bnet_hash, battletag, created_at, last_login_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (bnet_hash) DO UPDATE SET battletag = excluded.battletag, last_login_at = excluded.last_login_at
         RETURNING id`,
    ).bind(hash, battletag, now, now).first<{ id: number }>();
    return row!.id;
}

// Connected-realm ids, cached in the realms table.
async function resolveRealms(env: Env, deps: Deps, now: number, realms: Map<string, string>): Promise<Map<string, number | null>> {
    const result = new Map<string, number | null>();
    const missing: string[] = [];
    for (const slug of realms.keys()) {
        const row = await env.DB.prepare(
            "SELECT connected_realm_id, updated_at FROM realms WHERE region = ? AND slug = ?",
        ).bind(env.REGION, slug).first<{ connected_realm_id: number | null; updated_at: number }>();
        if (row && row.connected_realm_id !== null && now - row.updated_at < REALM_TTL) {
            result.set(slug, row.connected_realm_id);
        } else {
            missing.push(slug);
        }
    }
    if (missing.length > 0) {
        const token = await bnet.clientToken(env, deps);
        for (const slug of missing) {
            const id = await bnet.connectedRealmId(env, deps, token, slug);
            result.set(slug, id);
            await env.DB.prepare(
                `INSERT INTO realms (region, slug, norm, name, connected_realm_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT (region, slug) DO UPDATE SET name = excluded.name, norm = excluded.norm,
                     connected_realm_id = excluded.connected_realm_id, updated_at = excluded.updated_at`,
            ).bind(env.REGION, slug, normalize(realms.get(slug)!), realms.get(slug)!, id, now).run();
        }
    }
    return result;
}

async function saveCharacters(env: Env, deps: Deps, now: number, userId: number, characters: bnet.ProfileCharacter[]) {
    const realms = new Map<string, string>();
    for (const ch of characters) realms.set(ch.realm.slug, ch.realm.name);
    const connected = await resolveRealms(env, deps, now, realms);
    const statements = characters.map((ch) =>
        env.DB.prepare(
            `INSERT INTO characters (user_id, region, name, name_norm, realm_slug, realm_norm, realm_name,
                                     connected_realm_id, faction, level, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (region, realm_norm, name_norm) DO UPDATE SET
                 user_id = excluded.user_id, name = excluded.name, realm_slug = excluded.realm_slug,
                 realm_name = excluded.realm_name, connected_realm_id = excluded.connected_realm_id,
                 faction = excluded.faction, level = excluded.level, updated_at = excluded.updated_at`,
        ).bind(userId, env.REGION, ch.name, normalizeName(ch.name), ch.realm.slug, normalize(ch.realm.name),
            ch.realm.name, connected.get(ch.realm.slug) ?? null, ch.faction.type, ch.level ?? null, now),
    );
    if (statements.length > 0) await env.DB.batch(statements);
}

// Full login once Battle.net has sent the user back with a code. Returns the user id.
export async function completeLogin(env: Env, deps: Deps, code: string): Promise<number> {
    const now = deps.now();
    const token = await bnet.exchangeCode(env, deps, code);
    const info = await bnet.userInfo(deps, token);
    const characters = await bnet.profileCharacters(env, deps, token);
    const userId = await upsertUser(env, now, info.id, info.battletag ?? null);
    await saveCharacters(env, deps, now, userId, characters);
    return userId;
}

// ----------------------------------------------------------------------------
// Routes
// ----------------------------------------------------------------------------
export function authRoutes(deps: Deps) {
    const app = new Hono<AppEnv>();

    app.get("/login", async (c) => {
        const isApp = c.req.query("app") === "1";
        let port: number | null = null;
        if (isApp) {
            port = Number(c.req.query("port"));
            if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new HttpError(400, "bad_port");
        }
        const state = randomToken(24);
        await c.env.DB.prepare("INSERT INTO oauth_states (state, kind, port, created_at) VALUES (?, ?, ?, ?)")
            .bind(state, isApp ? "app" : "web", port, deps.now()).run();
        return c.redirect(bnet.authorizeUrl(c.env, state));
    });

    app.get("/callback", async (c) => {
        const state = c.req.query("state") ?? "";
        const code = c.req.query("code");
        const pending = await c.env.DB.prepare("DELETE FROM oauth_states WHERE state = ? RETURNING kind, port, created_at")
            .bind(state).first<{ kind: "web" | "app"; port: number | null; created_at: number }>();
        if (!pending || deps.now() - pending.created_at > STATE_TTL) throw new HttpError(400, "bad_state");
        if (!code) throw new HttpError(400, "login_cancelled");

        const userId = await completeLogin(c.env, deps, code);
        const token = await createSession(c.env, deps.now(), userId, pending.kind);
        if (pending.kind === "app") {
            return c.redirect(`http://127.0.0.1:${pending.port}/callback?token=${encodeURIComponent(token)}`);
        }
        setCookie(c, SESSION_COOKIE, token, {
            httpOnly: true,
            secure: c.env.PUBLIC_URL.startsWith("https://"),
            sameSite: "Lax",
            path: "/",
            maxAge: SESSION_TTL.web,
        });
        return c.redirect("/");
    });

    app.post("/logout", async (c) => {
        const header = c.req.header("Authorization");
        const token = header?.startsWith("Bearer ") ? header.slice(7) : getCookie(c, SESSION_COOKIE);
        if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
        deleteCookie(c, SESSION_COOKIE, { path: "/" });
        return c.json({ ok: true });
    });

    return app;
}
