# Secret scanning

## Why this exists

This is a public repo whose one real credential is a **TMDB v4 read token**. That
token is a JWT, it lives in a gitignored `.env`, and it is passed to CI as an
Actions secret — but nothing structural stops it from being pasted into a source
file, a doc, or `.env.example`.

GitHub's push protection would not catch that. Its partner-pattern list covers
AWS, Stripe, Slack and friends; TMDB is not a partner, so a committed TMDB token
gets no warning at all. The repo therefore has to know its own risk.

The other reason is the failure mode. The dev container runs agents with
permission prompts disabled and the whole repo writable. A file written in the
container is a file that can be committed, and a leaked token cannot be recalled
once it is on a public remote — deleting the file leaves the blob reachable in
history. The cheapest place to stop that is before the commit object exists.

## The three layers

| Layer | Runs | Scans |
|---|---|---|
| [`.githooks/pre-commit`](../.githooks/pre-commit) | every commit | lines the commit **adds** |
| [`secret-scan.yml`](../.github/workflows/secret-scan.yml) → `repo-rules` | push, PR | whole tree + every commit |
| [`secret-scan.yml`](../.github/workflows/secret-scan.yml) → `gitleaks` | push, PR | every commit, broad ruleset |

All three call the same script, [`scripts/secret-scan.sh`](../scripts/secret-scan.sh),
except the gitleaks job. Two scanners is deliberate: the repo's own rules know
about TMDB tokens and nothing general does, while gitleaks carries a maintained
ruleset for the hundreds of formats this repo will never enumerate.

The hook scans **added lines only**, not the whole staged file. Scanning
everything would mean a secret already sitting in `HEAD` blocks every future
commit until it is dealt with, which in practice teaches people to reach for
`--no-verify` and gets the hook ignored for real findings too. Pre-existing
secrets are the `--history` mode's job.

`--tree` scans everything `git add -A` would stage — tracked *and*
untracked-but-not-ignored — because that is the set that actually reaches GitHub.
A file being untracked today is not protection.

## Modes

```bash
./scripts/secret-scan.sh            # staged changes (what the hook runs)
./scripts/secret-scan.sh --tree     # every publishable file
./scripts/secret-scan.sh --history  # every commit ever made
./scripts/secret-scan.sh --all      # all three; bun run secrets:scan
```

Findings are printed **truncated** (`eyJhbG…(239 chars)`). CI logs on a public
repo are public, so a scanner that echoed the token it found would finish the
leak rather than prevent it.

## Two tiers of rule

`strict` rules match shapes that essentially cannot occur by accident — a
three-part JWT, an `AKIA` prefix, a PEM header, a Postgres URL with a password.
Only an explicit pragma silences them.

`loose` rules are worth having but do fire on placeholders: a 32-hex string is a
TMDB v3 key *or* a checksum, and `TOKEN=` is followed by a real value or by
`your-token-here`. These are additionally skipped when the line carries an
obvious placeholder marker (`your-`, `<…>`, `${…}`, `example`, `sha256`, …).

That two-tier split is what lets `.env.example` be scanned like any other file
instead of excluded wholesale. Its placeholders do not trip the loose rules, and
a real token pasted over one of them still trips `jwt`, which no placeholder
marker can silence.

## Escape hatch

A line that must contain a secret-shaped string — a doc example, a test fixture —
carries the pragma:

```ts
const exampleJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkb2NzIn0.aaaa"; // secret-scan:allow
```

For gitleaks, add the finding's fingerprint to `.gitleaksignore`.

Use the pragma for strings that are *not* secrets. If something is a real
credential, the fix is `.env` or an Actions secret, never the pragma.

## If a real secret was committed

The hook failing means nothing escaped — unstage and move the value. If it
already reached a commit, treat the value as **burned**, because it is:

1. Rotate it first. A TMDB token is regenerated at
   [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api); a
   Supabase `service_role` key under Settings → API Keys. Rotation is what
   actually ends the exposure.
2. Update the consumers — `.env` locally, and the repository's Actions secrets.
3. Only then rewrite history if you want the blob gone (`git filter-repo`). If
   the commit was already pushed to a public remote, assume it was scraped;
   rewriting history is cleanup, not remediation.

## Adding a rule

Rules live in the `RULES` heredoc in
[`scripts/secret-scan.sh`](../scripts/secret-scan.sh), tab-separated as
`name`, `tier`, `ERE`. After adding one, check it both ways:

```bash
./scripts/secret-scan.sh --tree   # must stay clean: no false positives
# then plant a fake credential in a scratch file and confirm it is caught
```

Both halves matter. A rule that never fires is worse than no rule, because it
reads like coverage — the `private-key` rule shipped broken for exactly this
reason. Its pattern starts with `-`, `grep -oE "$pattern"` parsed it as options,
and a `2>/dev/null` hid the error, so it silently matched nothing until it was
tested against a planted key. Patterns are matched with `grep -oE --` now.
