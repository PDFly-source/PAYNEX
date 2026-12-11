// Bounded growth for the rate_limits table.
//
// Every distinct (routeClass, ip) pair writes one row and no code path removed
// them, so the table grew with the number of IPs that ever reached the API.
// Pruning is deliberately best-effort: a cleanup failure must never fail the
// scheduled batch or a payment request.

export const RATE_LIMIT_RETENTION_SECONDS = 86400;

export async function pruneRateLimits(env, retentionSeconds = RATE_LIMIT_RETENTION_SECONDS) {
  try {
    if (!env?.DB?.prepare) return { pruned: false, reason: "no_database" };
    const result = await env.DB.prepare(
      "DELETE FROM rate_limits WHERE window_started_at < unixepoch() - ?"
    ).bind(retentionSeconds).run();
    return { pruned: true, deleted: Number(result?.meta?.changes ?? 0) };
  } catch (error) {
    return { pruned: false, reason: String(error?.message || "prune_failed").slice(0, 120) };
  }
}
