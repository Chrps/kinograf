#!/usr/bin/env bash
# Look for credentials that are about to become public. GitHub's own secret
# scanning does not know about TMDB tokens, and this repo's one real secret is a
# TMDB v4 read token, so the check has to live here.
#
#   ./scripts/secret-scan.sh            scan what is staged (what the hook runs)
#   ./scripts/secret-scan.sh --tree     scan every publishable file in the tree
#   ./scripts/secret-scan.sh --history  scan every commit ever made
#   ./scripts/secret-scan.sh --all      all three
#
# Exits non-zero on the first mode that finds something. Matches are printed
# truncated: this runs in CI, and echoing a live token into a public build log
# would finish the job the commit started.
#
# A line that genuinely needs a secret-shaped string (a doc example, a test
# fixture) can carry the pragma `secret-scan:allow` and is skipped.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

# --- rules -------------------------------------------------------------------
#
# Two tiers, because they earn trust differently.
#
# `strict` rules match a shape that essentially cannot occur by accident — a
# three-part JWT, an AKIA prefix, a PEM header. Only the explicit pragma
# silences them.
#
# `loose` rules are worth having but do fire on placeholders: a 32-hex string is
# a TMDB v3 key *or* a checksum, and "TOKEN=" is followed by a real value or by
# "your-token-here". These are additionally skipped when the line carries an
# obvious placeholder marker, so `.env.example` does not have to be excluded
# wholesale — a real token pasted into it still trips the strict rules.
#
# Fields are tab-separated: name, tier, ERE.
RULES=$(
  cat <<'EOF'
jwt	strict	eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}
supabase-secret-key	strict	sb_secret_[A-Za-z0-9_-]{16,}
supabase-publishable-key	strict	sb_publishable_[A-Za-z0-9_-]{16,}
aws-access-key-id	strict	AKIA[0-9A-Z]{16}
github-token	strict	gh[pousr]_[A-Za-z0-9]{30,}
github-pat	strict	github_pat_[A-Za-z0-9_]{30,}
anthropic-key	strict	sk-ant-[A-Za-z0-9_-]{30,}
openai-key	strict	sk-(proj-)?[A-Za-z0-9]{20,}
google-api-key	strict	AIza[0-9A-Za-z_-]{35}
slack-token	strict	xox[baprs]-[A-Za-z0-9-]{20,}
stripe-key	strict	(sk|rk)_(live|test)_[A-Za-z0-9]{20,}
private-key	strict	-----BEGIN ([A-Z]+ )?PRIVATE KEY-----
db-url-with-password	strict	postgres(ql)?://[^:/@[:space:]]+:[^@[:space:]]+@
tmdb-v3-key	loose	\b[0-9a-f]{32}\b
credential-assignment	loose	(SERVICE_ROLE|SECRET|READ_TOKEN|ACCESS_TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD)[A-Z_]*[[:space:]]*[:=][[:space:]]*['\"]?[A-Za-z0-9_.+/-]{20,}
EOF
)

# Anything that reads as a stand-in rather than a credential. Only consulted for
# `loose` rules.
PLACEHOLDER='your-|your_|<[a-zA-Z]|\.\.\.|…|\$\{|\$[A-Z_]+|%s|xxx|XXX|changeme|change-me|placeholder|example|dummy|fake|redacted|REPLACE|TODO|sha256|sha512|integrity'

PRAGMA='secret-scan:allow'

# One pass to find candidate lines cheaply, then per-rule attribution in the
# shell on the few that survive.
COMBINED=$(printf '%s\n' "$RULES" | cut -f3 | paste -sd '|' -)

# --- line sources ------------------------------------------------------------
#
# Each emits `path:line:content`.

# Added lines only. A secret already sitting in HEAD is the --history mode's
# problem; blocking every future commit over it would just teach --no-verify.
staged_lines() {
  git diff --cached -U0 --no-color --diff-filter=ACMR |
    awk '
      /^\+\+\+ b\// { path = substr($0, 7); next }
      /^\+\+\+ / { path = "?"; next }
      /^@@ / {
        match($0, /\+[0-9]+/)
        ln = substr($0, RSTART + 1, RLENGTH - 1) + 0
        next
      }
      /^\+/ { print path ":" ln ":" substr($0, 2); ln++ }
    '
}

# Everything `git add -A` would stage, so untracked-but-not-ignored files are
# covered too — that is the set that actually lands on GitHub.
tree_lines() {
  local files=()
  while IFS= read -r -d '' f; do files+=("$f"); done < <(
    git ls-files --cached --others --exclude-standard -z
  )
  [ ${#files[@]} -eq 0 ] && return 0
  # -I drops binaries; awk keeps filename and line number together.
  printf '%s\0' "${files[@]}" |
    xargs -0 grep -Il '' 2>/dev/null |
    tr '\n' '\0' |
    xargs -0 -r awk '{ print FILENAME ":" FNR ":" $0 }' 2>/dev/null || true
}

# Added lines across all reachable commits, so a secret that was committed and
# later deleted is still caught — removing the file does not remove the blob.
history_lines() {
  git log --all --full-history -p --no-color --diff-filter=ACMR \
    --format='commit %h' 2>/dev/null |
    awk '
      /^commit [0-9a-f]+$/ { c = $2; next }
      /^\+\+\+ b\// { path = substr($0, 7); next }
      /^@@ / {
        match($0, /\+[0-9]+/)
        ln = substr($0, RSTART + 1, RLENGTH - 1) + 0
        next
      }
      /^\+/ { print c ":" path ":" ln ":" substr($0, 2); ln++ }
    '
}

# --- scanning ----------------------------------------------------------------

mask() {
  local s=$1
  if [ ${#s} -le 8 ]; then
    printf '%s' "********"
  else
    printf '%s…(%d chars)' "${s:0:6}" "${#s}"
  fi
}

# Reads `location:content` lines on stdin, prints findings, returns 1 if any.
scan_stream() {
  local label=$1 found=0 line loc content name tier re hit
  while IFS= read -r line; do
    # Location is everything up to the last colon that precedes the content;
    # the awk sources put content after the third (history) or second (others)
    # colon, so split on the known prefix depth instead of guessing.
    case $label in
      history)
        loc="$(printf '%s' "$line" | cut -d: -f1-3)"
        content="$(printf '%s' "$line" | cut -d: -f4-)"
        ;;
      *)
        loc="$(printf '%s' "$line" | cut -d: -f1-2)"
        content="$(printf '%s' "$line" | cut -d: -f3-)"
        ;;
    esac

    # The pragma is an escape hatch for lines that must look like secrets.
    [[ $content == *"$PRAGMA"* ]] && continue

    while IFS=$'\t' read -r name tier re; do
      [ -z "$name" ] && continue
      # `--` matters: the private-key pattern starts with a dash, and without it
      # grep reads the pattern as options and the rule silently never fires.
      hit="$(printf '%s' "$content" | grep -oE -- "$re" | head -1 || true)"
      [ -z "$hit" ] && continue
      if [ "$tier" = loose ] && printf '%s' "$content" | grep -qE -- "$PLACEHOLDER"; then
        continue
      fi
      printf '  %s\n    %s  %s\n' "$loc" "$name" "$(mask "$hit")"
      found=1
    done <<<"$RULES"
  done < <(grep -E "$COMBINED" || true)
  return $found
}

run_mode() {
  local mode=$1 rc=0
  case $mode in
    staged) staged_lines | scan_stream staged || rc=$? ;;
    tree) tree_lines | scan_stream tree || rc=$? ;;
    history) history_lines | scan_stream history || rc=$? ;;
  esac
  if [ $rc -ne 0 ]; then
    echo "secret-scan: possible credentials in $mode (above)" >&2
    return 1
  fi
  echo "secret-scan: $mode clean"
}

case "${1:-}" in
  "" | --staged) run_mode staged ;;
  --tree) run_mode tree ;;
  --history) run_mode history ;;
  --all)
    rc=0
    run_mode staged || rc=1
    run_mode tree || rc=1
    run_mode history || rc=1
    exit $rc
    ;;
  # The header comment is the help text. Read to the first non-comment line
  # rather than a fixed range, so editing the header cannot leak code into it.
  -h | --help) awk 'NR>1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0" ;;
  *)
    echo "usage: $0 [--staged|--tree|--history|--all]" >&2
    exit 2
    ;;
esac
