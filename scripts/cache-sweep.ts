#!/usr/bin/env bun
/**
 * Server-side cache maintenance.
 *
 *   bun run scripts/cache-sweep.ts [--budget-mb=50]
 *
 * Two things, in order of authority:
 *
 *   1. Delete `tmdb_cache` rows older than six months. This is not a tuning
 *      knob — TMDB's API terms forbid caching their data for longer than that,
 *      so it is a hard delete on a schedule.
 *   2. Evict least-recently-used rows until the payloads fit the byte budget.
 *
 * Then it clears stale rate-limit buckets, which are worthless the moment a
 * caller stops calling and would otherwise accumulate one row per IP forever.
 *
 * The work itself is `public.tmdb_cache_sweep()` in db/schema.sql; this is the
 * thing that calls it daily from GitHub Actions. It runs with the database URL
 * rather than through PostgREST because both functions are deliberately not
 * callable by anyone but service_role.
 */

// The dev database is a unix socket spelled the libpq way, which Bun.sql cannot
// parse; tmdb-sync.ts already owns that translation, so reuse it rather than
// keeping a second copy in step. Importing is safe: that file guards its entry
// point behind `import.meta.main`.
import { connect } from "./tmdb-sync";

const databaseUrl = process.env.DATABASE_URL ?? "";
if (!databaseUrl) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const budgetArg = process.argv.find((a) => a.startsWith("--budget-mb="));
const budgetMb = Number(budgetArg?.split("=")[1] ?? 50);
if (!Number.isFinite(budgetMb) || budgetMb <= 0) {
  console.error(`Invalid budget: ${budgetArg}`);
  process.exit(1);
}
const budgetBytes = Math.round(budgetMb * 1024 * 1024);

const sql = connect(databaseUrl);

try {
  const [result] = (await sql`
    select expired, evicted, bytes_after
      from public.tmdb_cache_sweep(${budgetBytes}::bigint)
  `) as { expired: number; evicted: number; bytes_after: number }[];

  const [counted] = (await sql`
    select count(*)::int as rows from public.tmdb_cache
  `) as { rows: number }[];

  const used = (result?.bytes_after ?? 0) / 1024 / 1024;
  console.log(
    `tmdb_cache: ${counted?.rows ?? 0} films, ${used.toFixed(1)} MB of ${budgetMb} MB ` +
      `(${result?.expired ?? 0} expired, ${result?.evicted ?? 0} evicted)`,
  );

  // A bucket untouched for a day has long since refilled to full, so keeping it
  // changes nothing except the size of the table.
  const [swept] = (await sql`
    with gone as (
      delete from public.tmdb_rate_limit
       where updated_at < now() - interval '1 day'
      returning 1
    )
    select count(*)::int as count from gone
  `) as { count: number }[];
  console.log(`tmdb_rate_limit: ${swept?.count ?? 0} stale buckets cleared`);
} finally {
  await sql.close();
}
