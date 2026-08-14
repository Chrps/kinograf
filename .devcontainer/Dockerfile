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
      postgresql \
      postgresql-client \
      procps \
    && rm -rf /var/lib/apt/lists/*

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
RUN mkdir -p /home/${USERNAME}/.claude /commandhistory /workspace \
    && chown -R ${USERNAME}:${USERNAME} /home/${USERNAME}/.claude /commandhistory /workspace

USER ${USERNAME}
WORKDIR /workspace
ENV SHELL=/bin/bash
