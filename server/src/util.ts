export const DAY = 24 * 3600;
export const HOUR = 3600;

// Realm and character names are compared in a normalized form, so that the addon's
// "CultedelaRivenoire" matches the API's "Culte de la Rivenoire" / "culte-de-la-rivenoire",
// and "MarécagesdeZangar" matches "marecages-de-zangar".
export function normalize(text: string): string {
    return text
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
}

// Character names keep their letters (accents included) but not their case.
export function normalizeName(name: string): string {
    return name.normalize("NFC").toLocaleLowerCase();
}

// Realm as the addon writes it in "Name-Realm" (GetNormalizedRealmName: no spaces or hyphens).
export function addonRealm(realmName: string): string {
    return realmName.replace(/[\s-]/g, "");
}

// Splits the addon's "Name-Realm".
export function splitCharacterKey(key: string): { name: string; realm: string } | null {
    const i = key.indexOf("-");
    if (i <= 0 || i === key.length - 1) return null;
    return { name: key.slice(0, i), realm: key.slice(i + 1) };
}

// "|cff0070dd|Hitem:...|h[Name]|h|r" -> "Name"
export function nameFromLink(link: string): string {
    const m = /\|h\[(.*?)\]\|h/.exec(link);
    return m ? m[1].replace(/\|A[^|]*\|a/g, "").trim() : "?";
}

// Crafting quality shown in the link as an atlas icon:
//   "|A:Professions-ChatIcon-Quality-Tier2:...|a"      (3 ranks, The War Within)
//   "|A:Professions-ChatIcon-Quality-12-Tier1:...|a"   (2 ranks, Midnight)
export function qualityRank(link: string): { rank: number; ranks: number } | null {
    const m = /Professions-ChatIcon-Quality-(?:(\d+)-)?Tier(\d)/.exec(link);
    if (!m) return null;
    return { rank: Number(m[2]), ranks: m[1] === "12" ? 2 : 3 };
}

export function randomToken(bytes = 32): string {
    const data = crypto.getRandomValues(new Uint8Array(bytes));
    return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toHex(buffer: ArrayBuffer): string {
    return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text: string): Promise<string> {
    return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export async function hmac(secret: string, text: string): Promise<string> {
    const key = await crypto.subtle.importKey(
        "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

export class HttpError extends Error {
    constructor(public status: number, public code: string, message?: string) {
        super(message ?? code);
    }
}
