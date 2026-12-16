export interface Env {
    DB: D1Database;
    REGION: string;        // Battle.net region of this server, e.g. "eu"
    PUBLIC_URL: string;    // base URL of this server, used for the OAuth redirect
    BNET_CLIENT_ID: string;
    BNET_CLIENT_SECRET: string;
    HASH_SECRET: string;   // key for hashing Battle.net ids
    MIN_APP_VERSION?: string; // older companion apps are asked to update (426)
    // Rate limiting bindings (see ratelimit.ts and wrangler.jsonc).
    RL_LOGIN?: RateLimit;
    RL_WRITE?: RateLimit;
    RL_READ?: RateLimit;
}

// External dependencies, replaceable in tests.
export interface Deps {
    fetch: typeof fetch;
    now: () => number; // seconds
    // true if the request may go on (see ratelimit.ts).
    limit: (env: Env, limiter: "RL_LOGIN" | "RL_WRITE" | "RL_READ", key: string) => Promise<boolean>;
}

export const defaultDeps: Deps = {
    fetch: (input, init) => fetch(input, init),
    now: () => Math.floor(Date.now() / 1000),
    limit: async (env, limiter, key) => {
        const binding = env[limiter];
        return binding ? (await binding.limit({ key })).success : true;
    },
};

export interface AuthUser {
    id: number;
    battletag: string | null;
}

export type AppEnv = {
    Bindings: Env;
    Variables: { user: AuthUser | null; sessionKind: "web" | "app" | null };
};
