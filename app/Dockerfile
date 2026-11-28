# Wolfi (Chainguard): uv builds the venv in the -dev image; the runtime image has Python and
# its libraries only, no shell or package manager. Both pinned by digest (Dependabot).
FROM cgr.dev/chainguard/python:latest-dev@sha256:a940d25c3807f523fc5b9bd6e9af0b95f04483d60c7434cd365cdb6fece39cd5 AS build
USER root
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv

# Dependencies resolve from the lockfile first so image layers cache on them,
# not on every source edit.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY src ./src
RUN uv sync --frozen --no-dev

FROM cgr.dev/chainguard/python:latest@sha256:f166d50e3c50e03e7648641203735fabb68d9f762e6739a15d4e2bde4ae2f24f
WORKDIR /app
COPY --from=build /app /app
ENV PATH="/app/.venv/bin:$PATH"
# root, as on the Debian image: the room-state and clip volumes hold its root-owned files.
USER root
EXPOSE 8080
ENTRYPOINT []
CMD ["uvicorn", "tsdfm.main:app", "--host", "0.0.0.0", "--port", "8080"]
