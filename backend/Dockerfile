# The production API image. Only .github/workflows/deploy.yml builds it, and every image passes
# the checks there (key count, imports, exactly the locked packages, the commit it reports, the
# tests) before it is pushed.
#
# The Python version and Debian release are the ones requirements.lock was frozen in (its
# header), so the pins and the interpreter move together, on purpose, never on a rebuild.
FROM python:3.11.15-slim-trixie

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc libpq-dev && \
    rm -rf /var/lib/apt/lists/*

# Install the pinned versions when requirements.lock exists (it is written by
# scripts/freeze_from_image.sh from the image production runs); fall back to the
# unpinned requirements.txt only when there is no lock yet. The [k] makes the
# lock optional for COPY: a pattern that matches nothing is not an error.
COPY requirements.txt requirements.loc[k] ./
RUN if [ -f requirements.lock ]; then \
      echo "Installing pinned dependencies from requirements.lock" && \
      pip install --no-cache-dir -r requirements.lock; \
    else \
      echo "WARNING: no requirements.lock, installing UNPINNED requirements.txt" && \
      pip install --no-cache-dir -r requirements.txt; \
    fi

# .dockerignore is an allowlist: only the files the service and the in-image checks need.
COPY . .

# What this image is: the commit it was built from, which GET /readyz reports and the deploy
# waits for, and the environment it serves. They belong to the image rather than to one deploy
# command, so a rollback to an older revision reports that revision's commit. Set last, so a
# new commit reuses every layer above.
ARG GIT_SHA=""
ENV GIT_SHA=${GIT_SHA} \
    ENVIRONMENT=production

EXPOSE 8080

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--log-level", "info"]
