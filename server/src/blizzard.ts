// Battle.net OAuth and World of Warcraft APIs.
// https://develop.battle.net/documentation

import type { Deps, Env } from "./env";
import { HttpError } from "./util";

const OAUTH_HOST = "https://oauth.battle.net";

function apiHost(region: string): string {
    return `https://${region}.api.blizzard.com`;
}

export function redirectUri(env: Env): string {
    return `${env.PUBLIC_URL.replace(/\/$/, "")}/auth/callback`;
}

export function authorizeUrl(env: Env, state: string): string {
    const params = new URLSearchParams({
        response_type: "code",
        client_id: env.BNET_CLIENT_ID,
        redirect_uri: redirectUri(env),
        scope: "wow.profile",
        state,
    });
    return `${OAUTH_HOST}/authorize?${params}`;
}

async function tokenRequest(env: Env, deps: Deps, body: Record<string, string>): Promise<string> {
    const res = await deps.fetch(`${OAUTH_HOST}/token`, {
        method: "POST",
        headers: {
            Authorization: "Basic " + btoa(`${env.BNET_CLIENT_ID}:${env.BNET_CLIENT_SECRET}`),
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(body),
    });
    if (!res.ok) throw new HttpError(502, "bnet_token_failed", `Battle.net token: ${res.status}`);
    const data = (await res.json()) as { access_token?: string };
    if (!data.access_token) throw new HttpError(502, "bnet_token_failed");
    return data.access_token;
}

// User token from the authorization code.
export function exchangeCode(env: Env, deps: Deps, code: string): Promise<string> {
    return tokenRequest(env, deps, { grant_type: "authorization_code", code, redirect_uri: redirectUri(env) });
}

// Application token, for the game data API (realms).
export function clientToken(env: Env, deps: Deps): Promise<string> {
    return tokenRequest(env, deps, { grant_type: "client_credentials" });
}

async function getJson<T>(deps: Deps, url: string, token: string): Promise<{ status: number; data: T | null }> {
    const res = await deps.fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: (await res.json()) as T };
}

export interface BnetUser {
    id: number;
    battletag?: string;
}

export async function userInfo(deps: Deps, token: string): Promise<BnetUser> {
    const { data } = await getJson<BnetUser>(deps, `${OAUTH_HOST}/userinfo`, token);
    if (!data || typeof data.id !== "number") throw new HttpError(502, "bnet_userinfo_failed");
    return data;
}

export interface ProfileCharacter {
    name: string;
    level?: number;
    realm: { slug: string; name: string; id?: number };
    faction: { type: string };
}

interface ProfileResponse {
    wow_accounts?: { id: number; characters?: ProfileCharacter[] }[];
}

// All WoW characters of the account. An account without any character answers 404.
export async function profileCharacters(env: Env, deps: Deps, token: string): Promise<ProfileCharacter[]> {
    const region = env.REGION;
    const url = `${apiHost(region)}/profile/user/wow?namespace=profile-${region}&locale=fr_FR`;
    const { status, data } = await getJson<ProfileResponse>(deps, url, token);
    if (status === 404) return [];
    if (!data) throw new HttpError(502, "bnet_profile_failed", `Battle.net profile: ${status}`);
    return (data.wow_accounts ?? []).flatMap((account) => account.characters ?? []);
}

// Connected-realm group of a realm, from the game data API.
export async function connectedRealmId(env: Env, deps: Deps, token: string, slug: string): Promise<number | null> {
    const region = env.REGION;
    const url = `${apiHost(region)}/data/wow/realm/${encodeURIComponent(slug)}?namespace=dynamic-${region}&locale=fr_FR`;
    const { data } = await getJson<{ connected_realm?: { href?: string } }>(deps, url, token);
    const href = data?.connected_realm?.href ?? "";
    const m = /connected-realm\/(\d+)/.exec(href);
    return m ? Number(m[1]) : null;
}
