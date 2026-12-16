import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { defaultDeps, type Deps } from "../src/env";
import { createTestApp } from "./helpers";

const ACCOUNT = { id: 3003, battletag: "Pressé#1", characters: [{ name: "Vite", realm: "Ysondre", slug: "ysondre", faction: "HORDE" as const }] };

// A fake limiter: `max` requests per limiter and key, and a record of what was asked.
function fakeLimiter(max: number) {
    const counts = new Map<string, number>();
    const seen: string[] = [];
    const limit: Deps["limit"] = async (_env, limiter, key) => {
        seen.push(`${limiter} ${key}`);
        const n = (counts.get(`${limiter} ${key}`) ?? 0) + 1;
        counts.set(`${limiter} ${key}`, n);
        return n <= max;
    };
    return { limit, seen };
}

describe("rate limiting", () => {
    it("uses the bindings declared in wrangler.jsonc", async () => {
        expect(env.RL_LOGIN && env.RL_WRITE && env.RL_READ).toBeTruthy();
        const t = createTestApp({ limit: defaultDeps.limit });
        // A fresh address, so that other tests do not count.
        const ip = `203.0.113.${Math.floor(Math.random() * 250)}-${Date.now()}`;
        const statuses: number[] = [];
        for (let i = 0; i < 21; i++) {
            const res = await t.request("/auth/login", { headers: { "CF-Connecting-IP": ip } });
            statuses.push(res.status);
        }
        expect(statuses.slice(0, 20).every((s) => s === 302)).toBe(true);
        expect(statuses[20]).toBe(429);
        const other = await t.request("/auth/login", { headers: { "CF-Connecting-IP": `${ip}-other` } });
        expect(other.status).toBe(302);
    });

    it("limits logins and reads by address, writes by user", async () => {
        const { limit, seen } = fakeLimiter(1000);
        const t = createTestApp({ limit });
        const token = await t.loginApp("code-rl", ACCOUNT);
        const headers = { Authorization: `Bearer ${token}`, "CF-Connecting-IP": "198.51.100.7" };
        await t.request("/api/catalog", { headers });
        await t.request("/api/health", { headers });
        await t.request("/api/sync", { method: "POST", headers, body: JSON.stringify({ version: 1, source: "A", characters: [], events: [] }) });
        const me = (await (await t.request("/api/me", { headers })).json()) as { battletag: string };
        expect(me.battletag).toBe("Pressé#1");
        expect(seen).toContain("RL_LOGIN ip:unknown");
        expect(seen).toContain("RL_READ ip:198.51.100.7");
        expect(seen.filter((s) => s.startsWith("RL_WRITE"))).toEqual([expect.stringMatching(/^RL_WRITE user:\d+$/)]);
        expect(seen.filter((s) => s.startsWith("RL_READ"))).toHaveLength(2); // catalog and me, not health
    });

    it("answers 429 with Retry-After over the limit", async () => {
        const { limit } = fakeLimiter(2);
        const t = createTestApp({ limit });
        const token = await t.loginApp("code-rl2", ACCOUNT);
        const post = () => t.request("/api/orders/1/cancel", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
        expect((await post()).status).not.toBe(429);
        expect((await post()).status).not.toBe(429);
        const third = await post();
        expect(third.status).toBe(429);
        expect(third.headers.get("Retry-After")).toBe("60");
        expect(await third.json()).toEqual({ error: "rate_limited" });
    });
});
