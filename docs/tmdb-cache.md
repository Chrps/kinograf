# Caching TMDB

What is cached, where, how much it costs, and why images are not part of it.
Every number below was measured, not estimated — the method is at the bottom so
it can be re-run when TMDB's payloads change.

## The three layers

```
browser HTTP cache   posters + backdrops, from image.tmdb.org, ~1 year
        │            (TMDB's own CDN and TMDB's own headers — not ours)
IndexedDB            trimmed detail records, ~5,000 films, 6 months
        │            src/lib/detail-cache.ts
public.tmdb_cache    trimmed detail records, 50 MB, 6 months, shared by everyone
        │            written only by the edge function, as service_role
TMDB
```

A film detail page therefore costs an upstream request only the first time
*anyone* opens it, and no network at all the second time *you* do.

Search is not persisted anywhere. A search is a query, not an entity —
yesterday's results for "the" are worth nothing — so it gets a five-minute
browser TTL and stops there.

## Images are not cached by us, and must not be

`image.tmdb.org` needs no API key. A request with no `Authorization` header at
all returns the image, along with:

```
cache-control: public, max-age=31919000    # 369 days
```

So the browser HTTP cache already does this job, with better eviction than
anything we would write, using TMDB's own headers on TMDB's own URLs. Copying
those bytes into our storage would be strictly worse, and the arithmetic is not
close:

| Asset | Measured mean |
|---|---|
| poster `w92` | 5.2 KB |
| poster `w154` | 12.2 KB |
| poster `w185` | 17.0 KB |
| poster `w342` | 45.1 KB |
| poster `w500` | 109.0 KB |
| backdrop `w1280` | 164.0 KB |
| backdrop `original` | 165.5 KB |

One `w342` poster is 54× a trimmed detail record. The entire 50 MB database
budget would hold about **1,100 posters** — and we would pay egress to serve
them. `original` is 1% larger than `w1280`, which is why the app never asks for
it.

## The trim is the whole design

TMDB's detail-plus-credits response averages **49 KB**, because it returns the
complete cast and crew: one measured film came back with 138 cast members. The
film screen shows about eight names.

| | Raw | Gzipped |
|---|---|---|
| `/movie/{id}` | 1,567 B | 915 B |
| `/movie/{id}/credits` | 47,660 B | 9,961 B |
| both, via `append_to_response` | 49,228 B | 10,855 B |
| **trimmed to what is rendered** | **832 B** | 560 B |

`trimDetail()` in `supabase/functions/tmdb/lib.ts` keeps overview, backdrop
path, runtime, tagline, original title, genre ids, eight cast members and the
directors. On *The Dark Knight* that is 80,811 B → 885 B, a 91× reduction.

Cast is stored as `[name, character]` tuples rather than objects. The key names
would cost ~240 bytes per film — roughly 10 MB across a full cache — to carry
information the position already does. `castList()` in `src/lib/tmdb.ts` turns
them back into objects so components never see tuples.

## What 50 MB holds

Measured by loading 20,000 trimmed records into Postgres with a primary key and
a timestamp index:

| Stored as | Bytes/row | Films in 50 MB |
|---|---|---|
| `jsonb`, trimmed | 1,211 | **~43,000** |
| `text`, trimmed | 1,064 | ~49,000 |
| `jsonb`, raw response | ~52,000 | ~1,000 |

`jsonb` was chosen over `text` despite costing 14% more: it can be queried and
partially read, and 43,000 films is already far more than the cap needs to hold.
For scale the whole catalogue is 65,569 films, so 50 MB covers about two thirds
of every film we know about — and only films someone actually opened are ever in
there. **The cap is a runaway guard, not a working constraint.**

Adding 50 MB to the 23 MB `movies` already uses leaves plenty of room in
Supabase's free 500 MB.

## The browser side

`localStorage` is ~5 MB per origin and most engines store it as UTF-16, so the
usable budget is ~2.5 MB of JSON — and `src/lib/catalogue.ts` already spends
most of that on the catalogue cache (4,000 rows × 232 B ≈ 1.8 MB as UTF-16).
Detail records were therefore put in **IndexedDB**, whose quota is a share of
free disk rather than a fixed ceiling. At ~850 B per record the 5,000-entry cap
is roughly **4 MB** — more films than anyone opens, and imperceptible on disk.

Putting them in `localStorage` would have risked evicting the log, which is the
one thing in this app that cannot be re-fetched.

## Six months is a limit, not a setting

From TMDB's [API terms of use](https://www.themoviedb.org/api-terms-of-use), you
may not:

> "Cache, for longer than 6 months, any information obtained through or from
> TMDB or the TMDB APIs."

So the TTL is a contractual ceiling. It is enforced in four places, because one
of them will eventually be missed:

1. **`tmdb_cache_read_fresh`**, the RLS policy, hides expired rows from the
   browser even before anything deletes them.
2. **The edge function** applies the same cutoff explicitly on its own reads —
   `service_role` bypasses RLS, so the policy does not protect it.
3. **`tmdb_cache_sweep()`** hard-deletes them daily.
4. **`readDetail()`** in the browser treats an expired entry as a miss and
   deletes it.

Attribution is the other obligation. The terms require the notice the settings
screen carries *and* the TMDB logo, sized less prominently than our own
branding. **The logo is not yet in the app** — that is an open gap.

## Eviction

- **New data replaces old** by construction: the write is an upsert keyed on
  `tmdb_id`, and it restarts that film's six months.
- **TTL first**, then **least-recently-used** until the payloads fit the budget.
  The two use different clocks on purpose: `fetched_at` answers "may we still
  hold this", `last_accessed_at` answers "is it worth holding".
- The SQL sweep is a single pass — a running total over rows ordered
  most-recently-used first, deleting everything past the line — and measures
  live payload bytes rather than `pg_total_relation_size`, so table bloat
  awaiting a vacuum cannot make it evict rows it did not need to.
- Reads bump `last_accessed_at` only once a day, so browsing does not turn every
  read into a write.

## A note on the read policy

The browser does not currently read `public.tmdb_cache` directly — it goes
through the edge function, which reads the table as `service_role`. The
`tmdb_cache_read_fresh` policy and the `select` grant to `anon`/`authenticated`
exist anyway, for two reasons: they are defence in depth on a table holding data
we are only conditionally allowed to keep, and they leave the door open to an
obvious optimisation.

That optimisation: on a cache hit the client could read the row straight from
PostgREST and skip the function entirely — no invocation, no rate-limit token,
one fewer hop. It would cost an extra round trip on a miss, so it is only worth
doing once the hit rate is known to be high. Not built.

Run daily from the TMDB refresh workflow, or by hand:

```bash
bun run cache:sweep                    # 50 MB default
bun run cache:sweep -- --budget-mb=20
```

## Re-measuring

The payload sizes are the only numbers here that TMDB can change under us. To
check them, fetch a spread of films with `append_to_response=credits`, compare
`JSON.stringify(raw).length` against `JSON.stringify(trimDetail(raw)).length`,
and load the result into a scratch table to get bytes-per-row:

```sql
select pg_total_relation_size('scratch.t') / count(*) from scratch.t;
```

If the trimmed mean moves far from ~850 bytes, the "43,000 films in 50 MB"
figure above moves with it.
