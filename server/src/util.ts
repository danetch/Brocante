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

// Version of the companion app, from its User-Agent ("BrocanteCompanion/0.1.0"); null for browsers.
export function appVersion(userAgent: string | undefined): string | null {
    return /\bBrocanteCompanion\/([0-9][\w.+-]*)/.exec(userAgent ?? "")?.[1] ?? null;
}

// Compares versions such as "0.1.0", "0.1.0-beta2" or "1.2" (semantic versioning: a
// pre-release comes before the release). Same rules as the app (companion/core/src/addon.rs).
export function compareVersions(a: string, b: string): number {
    const split = (v: string) => {
        const [core, ...pre] = v.split("+")[0].split("-");
        return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: pre.length ? pre.join("-") : null };
    };
    const word = (s: string) => {
        const m = /^(\D*)(\d*)$/.exec(s);
        return m ? { letters: m[1], num: m[2] === "" ? -1 : Number(m[2]) } : { letters: s, num: -1 };
    };
    const cmpPre = (p: string, q: string) => {
        const x = p.split("."), y = q.split(".");
        for (let i = 0; i < Math.max(x.length, y.length); i++) {
            if (x[i] === undefined) return -1;
            if (y[i] === undefined) return 1;
            const nx = /^\d+$/.test(x[i]), ny = /^\d+$/.test(y[i]);
            let o: number;
            if (nx && ny) o = Number(x[i]) - Number(y[i]);
            else if (nx) o = -1;
            else if (ny) o = 1;
            else {
                const a = word(x[i]), b = word(y[i]);
                o = a.letters < b.letters ? -1 : a.letters > b.letters ? 1 : a.num - b.num;
            }
            if (o !== 0) return Math.sign(o);
        }
        return 0;
    };
    const va = split(a), vb = split(b);
    for (let i = 0; i < Math.max(va.nums.length, vb.nums.length); i++) {
        const o = (va.nums[i] ?? 0) - (vb.nums[i] ?? 0);
        if (o !== 0) return Math.sign(o);
    }
    if (va.pre === null) return vb.pre === null ? 0 : 1;
    if (vb.pre === null) return -1;
    return cmpPre(va.pre, vb.pre);
}
