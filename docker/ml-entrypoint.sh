#!/bin/sh
# Entrypoint for the caddybot-ml image. Ensures the uv-managed venv is in sync with
# ml/pyproject.toml (needed every run when .venv lives in a named volume that's separate from the
# image's build-time layer — see docker-compose.yml) and then execs whatever command was passed,
# e.g. `pytest`, `ruff check .`, `python -m caddybot_ml.export`.
set -e

cd /workspace/ml
uv sync --frozen --extra dev 2>/dev/null || uv sync --extra dev

exec uv run "$@"
