FROM node:22-bookworm-slim

ARG USERNAME=node

RUN apt-get update && apt-get install -y --no-install-recommends \
      git \
      ca-certificates \
      curl \
      less \
      ripgrep \
      jq \
      unzip \
      openssh-client \
      postgresql \
      postgresql-client \
      procps \
    && rm -rf /var/lib/apt/lists/*

# openssh-client is here for `git push` over an SSH remote, and for nothing else.
# No key is baked in or generated: the private key stays on the host and only the
# agent socket is forwarded in (VS Code does this automatically; run.sh passes it
# through explicitly), so the container can *use* the key without ever holding a
# copy of it. Nothing is added to ~/.ssh.

# GitHub's SSH host keys, so the first `git push` neither prompts to trust an
# unknown host nor hangs waiting for an answer that a non-interactive caller
# cannot give. Fetched from GitHub's own metadata endpoint over TLS, which is a
# verified source — unlike `ssh-keyscan`, which trusts whatever answers. If
# GitHub ever rotates these, rebuild the image.
RUN curl -fsSL https://api.github.com/meta \
      | jq -r '.ssh_keys[] | "github.com " + .' > /etc/ssh/ssh_known_hosts \
    && test -s /etc/ssh/ssh_known_hosts

# Installed globally as root so the unprivileged user can't modify it.
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force

# Bun is the project runtime + package manager. Installed as root into
# /usr/local so the unprivileged user can run but not modify it.
ENV BUN_INSTALL=/usr/local
RUN curl -fsSL https://bun.sh/install | bash \
    && rm -rf /usr/local/install-cache \
    && bun --version

# PostgreSQL 15 ships with bookworm but its binaries aren't on PATH. The dev
# database runs *inside* this container as the unprivileged user (there is no
# docker-in-docker here) with its data directory under /workspace/.pgdata.
ENV PATH=/usr/lib/postgresql/15/bin:$PATH
ENV PGDATA=/workspace/.pgdata PGHOST=/tmp PGDATABASE=movie2 PGUSER=node

# Config and history live here. A fresh named volume inherits the
# ownership of the image directory it shadows, which is why these are
# created and chowned before the volumes are attached.
# The VS Code extensions directory is here for the same reason: without it the
# volume devcontainer.json attaches would be created root-owned, and VS Code
# runs as ${USERNAME} — extensions would fail to install with no clear error.
RUN mkdir -p /home/${USERNAME}/.claude /commandhistory /workspace \
      /home/${USERNAME}/.vscode-server/extensions \
    && chown -R ${USERNAME}:${USERNAME} /home/${USERNAME}/.claude /commandhistory /workspace \
      /home/${USERNAME}/.vscode-server

USER ${USERNAME}
WORKDIR /workspace
ENV SHELL=/bin/bash
