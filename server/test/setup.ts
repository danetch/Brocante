import { applyD1Migrations, env } from "cloudflare:test";

// Fresh schema for every test file (storage is isolated per test file).
await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }).TEST_MIGRATIONS);
