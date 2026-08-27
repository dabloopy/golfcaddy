# Caddybot ml/ toolchain — reproducible training, ballistics fitting, and golden-fixture export.
#
# Scope: Python is NEVER a runtime service (CLAUDE.md, non-negotiable rule #3). This image exists
# solely so `uv run python -m caddybot_ml.export`, `ruff check`, and `pytest` behave identically on
# a laptop and in CI. There is no server in this repo and this image is never deployed anywhere —
# it is a local/CI dev tool, invoked on demand (see docker-compose.yml). Do not add a WSGI/ASGI
# server, EXPOSE a port, or otherwise treat this as a service image.
#
# Build:  docker build -t caddybot-ml .
# Run:    docker run --rm -v "$PWD/ml":/workspace/ml -w /workspace/ml caddybot-ml pytest
# Or, more conveniently: docker compose run --rm ml pytest   (see docker-compose.yml)

FROM python:3.12-slim

# uv installed via the official static binary — no pip bootstrap, pinned version for reproducible
# builds across laptop and CI.
COPY --from=ghcr.io/astral-sh/uv:0.5.11 /uv /uvx /usr/local/bin/

# build-essential in case any scientific-Python dependency needs to compile from sdist.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace/ml

# ml/pyproject.toml (and ml/uv.lock, once committed) define the Python toolchain. Everything under
# ml/ is copied in one layer; source changes will invalidate `uv sync`'s cache same as they would
# with any single-directory Python project. That's an acceptable trade for not fighting Docker's
# wildcard-COPY semantics over an optional lock file during Phase 0/1.
COPY ml/ ./

ENV UV_PROJECT_ENVIRONMENT=/workspace/ml/.venv \
    UV_LINK_MODE=copy \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/workspace/ml/.venv/bin:${PATH}"

# Prefer a locked, reproducible sync; fall back to an unlocked sync only if uv.lock isn't present
# yet (no lockfile has been committed). This also warms the layer cache for
# a plain `docker build` / `docker run`; docker-compose.yml re-syncs at container start too,
# because it mounts .venv as a named volume separate from this build-time layer (see the entrypoint
# script for why).
RUN uv sync --frozen || uv sync

COPY docker/ml-entrypoint.sh /usr/local/bin/ml-entrypoint.sh
RUN chmod +x /usr/local/bin/ml-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/ml-entrypoint.sh"]
CMD ["pytest"]
