import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
    const migrations = await readD1Migrations("./migrations");
    return {
        plugins: [
            cloudflareTest({
                wrangler: { configPath: "./wrangler.jsonc" },
                miniflare: {
                    bindings: {
                        TEST_MIGRATIONS: migrations,
                        BNET_CLIENT_ID: "test-client",
                        BNET_CLIENT_SECRET: "test-secret",
                        HASH_SECRET: "test-hash-secret",
                        PUBLIC_URL: "https://brocante.test",
                    },
                },
            }),
        ],
        test: { setupFiles: ["./test/setup.ts"] },
    };
});
