// Rate limiting, with Cloudflare's rate limiting bindings (counters per minute, kept by
// Cloudflare: no database write). Limits are set in wrangler.jsonc:
//   RL_LOGIN  /auth/login and /auth/callback, per IP address (each one calls Battle.net)
//   RL_WRITE  POST requests under /api/ (sync, orders, cancellations), per user
//   RL_READ   GET requests under /api/ (catalog, suggestions...), per IP address
// Over the limit, the answer is 429 {"error": "rate_limited"} with Retry-After.

import type { MiddlewareHandler } from "hono";
import type { AppEnv, Deps } from "./env";

type Limiter = Parameters<Deps["limit"]>[1];

function clientIp(header: (name: string) => string | undefined): string {
    return header("CF-Connecting-IP") ?? "unknown";
}

function tooMany(c: Parameters<MiddlewareHandler<AppEnv>>[0]) {
    c.header("Retry-After", "60");
    return c.json({ error: "rate_limited" }, 429);
}

// Before authentication: login routes and public reads, by IP address.
export function limitByIp(deps: Deps): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
        const path = c.req.path;
        let limiter: Limiter | null = null;
        if (path === "/auth/login" || path === "/auth/callback") limiter = "RL_LOGIN";
        else if (path.startsWith("/api/") && path !== "/api/health" && (c.req.method === "GET" || c.req.method === "HEAD")) limiter = "RL_READ";
        if (limiter && !(await deps.limit(c.env, limiter, `ip:${clientIp((n) => c.req.header(n))}`))) return tooMany(c);
        await next();
    };
}

// After authentication: writes, by user (by IP address when not logged in: they fail anyway).
export function limitWrites(deps: Deps): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
        if (c.req.path.startsWith("/api/") && c.req.method !== "GET" && c.req.method !== "HEAD") {
            const user = c.get("user");
            const key = user ? `user:${user.id}` : `ip:${clientIp((n) => c.req.header(n))}`;
            if (!(await deps.limit(c.env, "RL_WRITE", key))) return tooMany(c);
        }
        await next();
    };
}
