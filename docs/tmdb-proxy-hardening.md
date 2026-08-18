# TMDB proxy hardening

Spec for `supabase/functions/tmdb/`, and now also a description of it —
everything in the "required" section below is implemented. The pure logic
(routing, upstream URL construction, trimming, CORS, bucket keys) lives in
`lib.ts` and is unit tested; `index.ts` is the I/O around it and needs the
Supabase CLI to exercise. Caching is documented separately in
[tmdb-cache.md](tmdb-cache.md).

One deviation from the original spec, noted where it applies below: the separate
credits route is gone.

## The threat

The TMDB key never reaches the browser: the client calls our edge function, the
function calls TMDB with the key from `supabase secrets`, and only the response
comes back. That part is sound and needs no further work.

What is *not* protected by that arrangement is the function itself. Its URL is
public and unauthenticated by default, so anyone who opens devtools can see the
endpoint and call it directly. The key does not leak, but **our quota does**, and
sustained abuse through the proxy gets the key flagged exactly as if we had
scraped TMDB ourselves. Everything below exists to make the proxy useless as a
general-purpose TMDB relay.

## Required before the app is public

### 1. Endpoint allowlist

Only these upstream calls may be reachable, matched exactly — not by prefix, and
never by concatenating a caller-supplied path onto the TMDB base URL:

| Client route | Upstream | Purpose |
|---|---|---|
| `GET /tmdb/movie/:id` | `/movie/{id}?append_to_response=credits` | detail page: overview, runtime, genres, cast, directors |
| `GET /tmdb/search?q=` | `/search/movie` | "search all of TMDB" fallback |

`:id` must parse as a positive integer and `q` must be length-capped (say 200
chars). Anything else returns 404 without touching TMDB. In particular
**`/discover` is not proxied at all** — that is the bulk endpoint, it is what the
sync job is for, and exposing it turns the proxy into a catalogue scraper.

**The separate `/credits` route was dropped.** Appending credits to the detail
call costs nothing extra upstream and halves the requests a film page spends;
keeping a second route would have meant two cache entries and two rate-limit
tokens for one screen. `/tmdb/movie/:id/credits` now 404s like any other
unmatched path.

`page` on search is clamped to 1–5 rather than rejected. A caller walking pages
is not an error, but deep pagination is how a search endpoint quietly becomes a
bulk one.

### 2. Parameter allowlist

Do not forward the caller's query string. Build the upstream URL from scratch
with only the parameters the route needs (`language`, `page` for search, and
nothing else). `page` must be clamped to a sane maximum.

### 3. Method and origin

`GET` and `OPTIONS` only. CORS `Access-Control-Allow-Origin` set to the GitHub
Pages origin plus `http://localhost:*` for dev — not `*`. CORS is not a security
boundary on its own (it does not stop curl), which is why it is not doing the
heavy lifting here.

### 4. Per-caller rate limiting

A token bucket keyed by `auth.uid()` when a JWT is present, otherwise by client
IP. Something like 30 requests/minute with a small burst is far above what real
UI use needs and far below anything that would worry TMDB. Exceeding it returns
`429` with `Retry-After`. Signed-out use has to keep working
([AGENTS.md](../AGENTS.md)), so the anonymous path cannot simply be closed — but
it should get the tighter bucket of the two.

Supabase verifies the JWT for us when the function is not set to
`--no-verify-jwt`; if anonymous access is allowed, the function must verify the
token itself when one is supplied rather than trusting a header.

**Implemented differently, deliberately.** Signed-out use is a feature, so the
function is deployed `--no-verify-jwt` — and it then does *not* verify the
signature either. It reads the `sub` claim unverified and keys the bucket on
`sub|ip`, falling back to `anon|ip`.

The reasoning: the only thing that consumes this value is the bucket key, and
the client IP is part of it. Forging a `sub` therefore buys an attacker nothing
that rotating it does not already require rotating the IP for — which is the
same work as evading an IP-only limiter. Verifying properly would mean an auth
round trip on *every* request, cache hits included, to defend a value nothing
else trusts. If anything but rate limiting ever reads the token, this trade
stops being sound and the verification has to go in.

Limits as built: 60/min with a burst of 20 for a token-bearing caller, 30/min
with a burst of 10 anonymously. The bucket lives in `public.tmdb_rate_limit`
rather than in the function's memory, because edge isolates are recycled and run
in parallel — a per-isolate counter resets itself for free, which is no limit at
all. If the limiter is unreachable the function **fails closed** with a 503: not
knowing whether a caller has spent their budget is exactly the case an unmetered
proxy is trying to avoid.

### 5. Response caching

Movie metadata barely changes. Send `Cache-Control: public, max-age=86400` on
detail responses and cache upstream results (Deno cache or a small table keyed by
`tmdb_id`) so repeat views cost nothing. This is the single biggest reduction in
upstream calls and it doubles as rate-limit headroom. Search responses can take a
shorter TTL, ~5 minutes.

Built as `public.tmdb_cache`, plus an IndexedDB layer in the browser. Sizing,
the six-month retention limit TMDB's terms impose, and eviction are all in
[tmdb-cache.md](tmdb-cache.md). Two things from there matter to this file:

- The function applies the six-month cutoff **explicitly on its own reads**. It
  connects as `service_role`, which bypasses RLS, so the `tmdb_cache_read_fresh`
  policy that protects the browser does not protect the proxy.
- Responses are trimmed before they are stored or returned — 49 KB of raw
  detail-plus-credits becomes ~850 bytes. The cache budget depends on it.

### 6. Error hygiene

Never pass an upstream error body through verbatim — TMDB error responses can
echo request details. Map upstream failures onto our own status codes and a
generic message. Never log the key, and never include it in a response header.

## Worth doing, not blocking

- ~~**Runtime write-back.**~~ Done. The detail route fills `movies.runtime` when
  it is null, and never overwrites a value — the same rule the sync job follows.
  That is how the column gets filled for films people actually look at, which is
  what "hours watched" aggregates over. See [tmdb-ingest.md](tmdb-ingest.md).
- ~~**Kill switch.**~~ Done, as `TMDB_PROXY_DISABLED=1`; setting the secret
  returns 503 without calling TMDB, no redeploy needed.
- **Daily quota ceiling.** Still open. A counter that trips the kill switch
  automatically — the same "a bug cannot become a scrape" reasoning as
  `--max-requests` in the sync job. The rate limiter bounds any single caller;
  it does not bound the sum of all of them.

## Deploying it

```bash
supabase secrets set TMDB_READ_TOKEN=...            # v4 read access token
supabase secrets set ALLOWED_ORIGINS=https://chrps.github.io
supabase functions deploy tmdb --no-verify-jwt      # signed-out use must work
```

`ALLOWED_ORIGINS` is scheme+host only — an `Origin` header never carries the
`/kinograf/` path, so putting it there matches nothing and closes the proxy to
the very site it is meant to serve. It is also lowercased by the browser
whatever case the account uses.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected by the platform. The
service role key is needed because `tmdb_cache` and `tmdb_rate_limit`
deliberately have no write policy — it is read from the environment at runtime
and, per [AGENTS.md](../AGENTS.md), must never appear in this repo.

To stop abuse without a redeploy:

```bash
supabase secrets set TMDB_PROXY_DISABLED=1
```

## Explicitly not mitigations

- Obfuscating the function URL. It is in the bundle; treat it as published.
- A client-side rate limit. Trivially bypassed; useful only for UX debouncing.
