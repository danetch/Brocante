import { env } from "cloudflare:test";
import { createApp } from "../src/app";
import type { Deps } from "../src/env";

// A fake Battle.net: each authorization code logs in one account.
export interface FakeAccount {
    id: number;
    battletag: string;
    characters: { name: string; realm: string; slug: string; faction: "ALLIANCE" | "HORDE"; level?: number }[];
}

export const CONNECTED_REALMS: Record<string, number> = {
    ysondre: 1335,
    "culte-de-la-rivenoire": 1086,
    "marecages-de-zangar": 1388,
};

// Rate limiting is off by default in tests (`limit` replaces it).
export function createTestApp(options: { limit?: Deps["limit"] } = {}) {
    const clock = { now: 1_800_000_000 };
    const accounts = new Map<string, FakeAccount>();
    const calls: string[] = [];

    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
        const json = (data: unknown, status = 200) =>
            new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
        const auth = new Headers(init?.headers).get("Authorization") ?? "";

        if (url.hostname === "oauth.battle.net" && url.pathname === "/token") {
            const body = new URLSearchParams(String(init?.body));
            if (body.get("grant_type") === "client_credentials") return json({ access_token: "app-token" });
            const code = body.get("code")!;
            return accounts.has(code) ? json({ access_token: `user-${code}` }) : json({ error: "invalid_grant" }, 400);
        }
        const account = auth.startsWith("Bearer user-") ? accounts.get(auth.slice("Bearer user-".length)) : undefined;
        if (url.hostname === "oauth.battle.net" && url.pathname === "/userinfo") {
            return account ? json({ id: account.id, battletag: account.battletag }) : json({}, 401);
        }
        if (url.pathname === "/profile/user/wow") {
            if (!account) return json({}, 401);
            if (account.characters.length === 0) return json({}, 404);
            return json({
                wow_accounts: [{
                    id: 1,
                    characters: account.characters.map((c) => ({
                        name: c.name, level: c.level ?? 90,
                        realm: { slug: c.slug, name: c.realm },
                        faction: { type: c.faction },
                    })),
                }],
            });
        }
        const realm = /^\/data\/wow\/realm\/(.+)$/.exec(url.pathname);
        if (realm) {
            const id = CONNECTED_REALMS[decodeURIComponent(realm[1])];
            return id ? json({ connected_realm: { href: `https://eu.api.blizzard.com/data/wow/connected-realm/${id}?namespace=dynamic-eu` } }) : json({}, 404);
        }
        return json({ error: "unexpected" }, 500);
    }) as typeof fetch;

    const deps: Deps = { fetch: fakeFetch, now: () => clock.now, limit: options.limit ?? (async () => true) };
    const app = createApp(deps);

    const request = (path: string, init: RequestInit = {}) => app.request(path, init, env);

    // Logs an account in through the companion-app flow and returns its bearer token.
    async function loginApp(code: string, account: FakeAccount): Promise<string> {
        accounts.set(code, account);
        const start = await request("/auth/login?app=1&port=4567");
        const state = new URL(start.headers.get("Location")!).searchParams.get("state")!;
        const done = await request(`/auth/callback?code=${code}&state=${state}`);
        const location = new URL(done.headers.get("Location")!);
        if (location.host !== "127.0.0.1:4567") throw new Error(`unexpected redirect ${location}`);
        return location.searchParams.get("token")!;
    }

    // Same through the web flow; returns the session cookie.
    async function loginWeb(code: string, account: FakeAccount): Promise<string> {
        accounts.set(code, account);
        const start = await request("/auth/login");
        const state = new URL(start.headers.get("Location")!).searchParams.get("state")!;
        const done = await request(`/auth/callback?code=${code}&state=${state}`);
        const cookie = done.headers.get("Set-Cookie")!;
        return cookie.split(";")[0];
    }

    function api(token: string) {
        const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
        return {
            get: async (path: string) => {
                const res = await request(path, { headers });
                return { status: res.status, body: (await res.json()) as any };
            },
            post: async (path: string, body: unknown = {}) => {
                const res = await request(path, { method: "POST", headers, body: JSON.stringify(body) });
                return { status: res.status, body: (await res.json()) as any };
            },
        };
    }

    return { app, clock, calls, request, loginApp, loginWeb, api };
}

export const WOOL = "|cff0070dd|Hitem:2589::::::::90:581:::::::::|h[Étoffe de laine]|h|r";
export const WOOL_KEY = "item:2589::::::::::::::::::";
export const SWORD = "|cffa335ee|Hitem:12345::::::::90:581:::::1:28:2699:::::|h[Épée de test]|h|r";
export const SWORD_KEY = "item:12345:::::::::::::1:28:2699:::::";
