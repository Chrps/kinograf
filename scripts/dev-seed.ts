#!/usr/bin/env bun
/**
 * Dev-only catalogue seed.
 *
 *   bun run dev:seed [--count=2000] [--min-votes=500]
 *
 * The browser reads the catalogue through Supabase's PostgREST API. The dev
 * database has no PostgREST in front of it and the container has no
 * docker-in-docker, so `supabase start` is not an option either — which leaves
 * the app with no films to show locally, however complete the backfill is.
 *
 * This writes a slice of `public.movies` to a JSON file that the app loads in
 * dev builds only, so the deck, search and film pages have something real to
 * work with without anyone needing a cloud project. It is a development
 * convenience and nothing more:
 *
 *   - The output is gitignored and never enters a production build. It is picked
 *     up through `import.meta.glob`, which resolves to nothing when the file is
 *     absent, so CI builds neither need it nor include it.
 *   - The app reports this state as "dev seed" rather than as a real catalogue,
 *     because a stand-in that claims to be the real thing is worse than an
 *     empty screen.
 *   - Synopsis, cast and backdrops still need the TMDB edge function. Only the
 *     columns `movies` actually stores are here.
 */

import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
// Reuses the libpq-socket-URL translation that tmdb-sync.ts owns; importing is
// safe because that file guards its entry point behind `import.meta.main`.
import { connect } from "./tmdb-sync";

const OUT = new URL("../src/dev/catalogue.json", import.meta.url).pathname;

const databaseUrl = process.env.DATABASE_URL ?? "";
if (!databaseUrl) {
  console.error("DATABASE_URL is not set. Try: export DATABASE_URL='postgresql:///movie2?host=/tmp'");
  process.exit(1);
}

function numberArg(name: string, fallback: number): number {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    console.error(`Invalid --${name}: ${raw}`);
    process.exit(1);
  }
  return value;
}

const count = numberArg("count", 2000);
const minVotes = numberArg("min-votes", 500);

const sql = connect(databaseUrl);

try {
  // Ordered by popularity so the deck has recognisable films to open with, and
  // floored at a vote count so the recommender's confidence term has something
  // to work with — the same reasoning as candidatePool() in the app.
  /** Mirrors MovieRow, except release_date arrives from the driver as a Date. */
  interface SeedRow {
    tmdb_id: number;
    title: string;
    release_date: Date | string | null;
    poster_path: string | null;
    genre_ids: number[];
    vote_average: number | null;
    vote_count: number;
    popularity: number | null;
    original_language: string | null;
    runtime: number | null;
  }

  const rows = (await sql`
    select tmdb_id, title, release_date, poster_path, genre_ids,
           vote_average, vote_count, popularity, original_language, runtime
      from public.movies
     where vote_count >= ${minVotes}
     order by popularity desc nulls last
     limit ${count}
  `) as SeedRow[];

  if (rows.length === 0) {
    console.error(
      "No films matched. Is the catalogue backfilled? Check:\n" +
        "  ./scripts/db.sh psql -c 'select count(*) from public.movies;'",
    );
    process.exit(1);
  }

  // release_date arrives as a Date from the driver; the app's MovieRow expects
  // the ISO date string the column actually holds.
  const films = rows.map((r) => ({
    ...r,
    release_date:
      r.release_date instanceof Date
        ? r.release_date.toISOString().slice(0, 10)
        : (r.release_date ?? null),
  })) satisfies { runtime: number | null; poster_path: string | null }[];

  await mkdir(dirname(OUT), { recursive: true });
  const json = JSON.stringify(films);
  await Bun.write(OUT, json);

  const withRuntime = films.filter((f) => f.runtime != null).length;
  const withPoster = films.filter((f) => f.poster_path != null).length;
  console.log(
    `Wrote ${films.length} films to src/dev/catalogue.json (${(json.length / 1024).toFixed(0)} KiB)\n` +
      `  ${withPoster} have a poster · ${withRuntime} have a runtime · min ${minVotes} votes\n` +
      `Restart \`bun run dev\` to pick it up.`,
  );
} finally {
  await sql.close();
}
