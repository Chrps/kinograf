#!/usr/bin/env bash
# Build + enter the sandbox with plain Docker (no devcontainer CLI needed).
#   ./.devcontainer/run.sh           -> interactive shell
#   ./.devcontainer/run.sh claude   -> straight into claude
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="movie2-sandbox"

docker build -t "$IMAGE" "$REPO/.devcontainer"

docker volume create movie2-claude-config >/dev/null
docker volume create movie2-bash-history >/dev/null

# devcontainer.json does this in postCreateCommand, but this script does not read
# that file, so the secret-scanning pre-commit hook would be inactive here.
# .git/config is inside the bind mount, so setting it out here is what the
# container sees.
git -C "$REPO" config core.hooksPath .githooks 2>/dev/null || true

# The SSH agent socket, so `git push` over an SSH remote works in here. Only the
# socket crosses the boundary, never the key itself: the container can ask the
# host to sign with the key but cannot read it, and nothing is written to
# ~/.ssh. VS Code's devcontainer support does this on its own, which is why
# devcontainer.json needs no equivalent; this script has to be explicit.
#
# Skipped entirely when the host has no agent running, rather than mounting a
# path that does not exist — docker would create a directory there and ssh would
# fail with something unhelpful about the socket.
ssh_args=()
if [ -n "${SSH_AUTH_SOCK:-}" ] && [ -S "${SSH_AUTH_SOCK}" ]; then
  ssh_args=(-v "$SSH_AUTH_SOCK:/ssh-agent" -e SSH_AUTH_SOCK=/ssh-agent)
elif [ "$(uname -s)" = "Darwin" ]; then
  # Docker Desktop for Mac exposes the host agent at this fixed path instead of
  # forwarding $SSH_AUTH_SOCK, which does not resolve inside the VM.
  ssh_args=(-v /run/host-services/ssh-auth.sock:/ssh-agent -e SSH_AUTH_SOCK=/ssh-agent)
else
  echo "note: no SSH agent found on the host — an SSH git remote will not work" >&2
  echo "      (start one with \`eval \$(ssh-agent) && ssh-add\`, or use an HTTPS remote)" >&2
fi

# Vite dev (5173) and preview (4173). Bound to the host's loopback rather than
# 0.0.0.0 on purpose: the dev server is for the person at this machine, and
# publishing it to every interface would put it on the local network. Vite is
# configured with `host: true` so it listens on 0.0.0.0 *inside* the container,
# which is what these mappings need in order to reach it.
exec docker run --rm -it \
  --security-opt=no-new-privileges \
  --cap-drop=ALL \
  -p 127.0.0.1:5173:5173 \
  -p 127.0.0.1:4173:4173 \
  -v "$REPO:/workspace" \
  -v movie2-claude-config:/home/node/.claude \
  -v movie2-bash-history:/commandhistory \
  "${ssh_args[@]}" \
  -e HISTFILE=/commandhistory/.bash_history \
  -w /workspace \
  "$IMAGE" "${@:-bash}"
