// Periodic maintenance (Cron Trigger, every 15 minutes).

import type { Env } from "./env";
import { STALE_AFTER } from "./market";

export interface MaintenanceResult {
    expiredOrders: number;
    staleListings: number;
}

export async function runMaintenance(env: Env, now: number): Promise<MaintenanceResult> {
    const db = env.DB;

    // Orders the seller did not send in time. The seller may have stopped playing: the listing
    // is hidden ("stale") until the seller's next synchronization puts it back on sale.
    const expired = await db.prepare(
        `UPDATE orders SET status = 'expired', expired_at = ?, updated_at = ?
         WHERE status = 'reserved' AND ship_by < ? RETURNING listing_id`,
    ).bind(now, now, now).all<{ listing_id: number }>();
    if (expired.results.length > 0) {
        await db.batch(expired.results.map((r) =>
            db.prepare("UPDATE listings SET status = 'stale', updated_at = ? WHERE id = ? AND status = 'reserved'")
                .bind(now, r.listing_id)));
    }

    // Listings whose seller has not synchronized for too long are hidden until the next sync.
    const stale = await db.prepare(
        "UPDATE listings SET status = 'stale', updated_at = ? WHERE status = 'active' AND last_seen < ?",
    ).bind(now, now - STALE_AFTER).run();

    // Clean-up.
    await db.batch([
        db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
        db.prepare("DELETE FROM oauth_states WHERE created_at < ?").bind(now - 3600),
    ]);

    return { expiredOrders: expired.results.length, staleListings: stale.meta.changes };
}
