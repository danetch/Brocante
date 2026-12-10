import { createApp } from "./app";
import { runMaintenance } from "./cron";
import type { Env } from "./env";

const app = createApp();

export default {
    fetch: app.fetch,
    async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
        ctx.waitUntil(runMaintenance(env, Math.floor(Date.now() / 1000)).then((r) => console.log("maintenance", r)));
    },
} satisfies ExportedHandler<Env>;
