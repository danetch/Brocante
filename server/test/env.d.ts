import type { Env as AppBindings } from "../src/env";

// Bindings seen by the tests through `env` from "cloudflare:test".
declare global {
    namespace Cloudflare {
        interface Env extends AppBindings {
            TEST_MIGRATIONS: unknown;
        }
    }
}

export {};
