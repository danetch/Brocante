import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { appVersion, compareVersions } from "../src/util";
import { createTestApp } from "./helpers";

describe("companion app version", () => {
    it("reads the version from the User-Agent", () => {
        expect(appVersion("BrocanteCompanion/0.1.0")).toBe("0.1.0");
        expect(appVersion("BrocanteCompanion/0.2.0-beta1 extra")).toBe("0.2.0-beta1");
        expect(appVersion("Mozilla/5.0 (Windows NT 10.0)")).toBeNull();
        expect(appVersion(undefined)).toBeNull();
    });

    it("compares versions like the app does", () => {
        expect(compareVersions("0.1.0", "0.2.0")).toBe(-1);
        expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
        expect(compareVersions("1.0", "1.0.0")).toBe(0);
        expect(compareVersions("0.1.0-beta1", "0.1.0")).toBe(-1);
        expect(compareVersions("0.1.0-beta2", "0.1.0-beta10")).toBe(-1);
        expect(compareVersions("0.1.0-beta.2", "0.1.0-beta.10")).toBe(-1);
        expect(compareVersions("0.1.0-alpha", "0.1.0-beta")).toBe(-1);
    });

    it("asks outdated apps to update, and only them", async () => {
        const t = createTestApp();
        const min = env.MIN_APP_VERSION!;
        expect(min).toBeTruthy();
        const call = (ua: string) => t.request("/api/health", { headers: { "User-Agent": ua } });

        const old = await call("BrocanteCompanion/0.0.9");
        expect(old.status).toBe(426);
        expect(await old.json()).toEqual({ error: "app_outdated", minVersion: min });

        expect((await call(`BrocanteCompanion/${min}`)).status).toBe(200);
        expect((await call("BrocanteCompanion/99.0.0")).status).toBe(200);
        expect((await call("Mozilla/5.0")).status).toBe(200);
        // Before authentication: an outdated app gets 426 even with a dead session.
        const sync = await t.request("/api/sync", {
            method: "POST",
            headers: { "User-Agent": "BrocanteCompanion/0.0.1", Authorization: "Bearer nope" },
            body: "{}",
        });
        expect(sync.status).toBe(426);
    });
});
