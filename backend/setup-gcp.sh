#!/usr/bin/env bash
set -euo pipefail

# CourseMatch GCP infrastructure setup (one-time).
#
# Provisions what the two deploy paths expect, in an empty project:
#   - the API: Artifact Registry for its images; .github/workflows/deploy.yml builds, checks and
#     deploys them to Cloud Run on every push to main, with the secrets stored in GitHub;
#   - the worker: an e2-micro VM laid out for ./deploy.sh worker (/srv/coursematch).
# Requires: gcloud CLI authenticated with coursematch-production.
#
# Usage: ./setup-gcp.sh

PROJECT="coursematch-production"
REGION="us-central1"
ZONE="us-central1-a"

echo "=== CourseMatch GCP Setup for project: $PROJECT ==="

# ── Step 1: Enable required APIs ──────────────────────────────────
echo "[1/3] Enabling GCP APIs..."
gcloud services enable \
    run.googleapis.com \
    artifactregistry.googleapis.com \
    compute.googleapis.com \
    aiplatform.googleapis.com \
    --project="$PROJECT"

# ── Step 2: Create Artifact Registry repo ──────────────────────────
echo "[2/3] Creating Artifact Registry repository..."
gcloud artifacts repositories create coursematch \
    --repository-format=docker \
    --location="$REGION" \
    --project="$PROJECT" \
    --description="CourseMatch Docker images" \
    2>/dev/null || echo "  (repo already exists)"

# ── Step 3: Create GCE e2-micro VM (Always Free tier) ─────────────
# Debian 12's python3 (3.11) builds each release's virtualenv. /app is created by the first
# ./deploy.sh worker, as a link to that release.
echo "[3/3] Creating GCE e2-micro VM..."
if gcloud compute instances describe coursematch-worker --zone="$ZONE" --project="$PROJECT" &>/dev/null; then
    echo "  VM already exists, skipping creation."
else
    gcloud compute instances create coursematch-worker \
        --project="$PROJECT" \
        --zone="$ZONE" \
        --machine-type=e2-micro \
        --image-family=debian-12 \
        --image-project=debian-cloud \
        --boot-disk-size=20GB \
        --boot-disk-type=pd-standard \
        --tags=coursematch-worker \
        --scopes=cloud-platform \
        --metadata=startup-script='#!/bin/bash
apt-get update
apt-get install -y python3 python3-venv libpq-dev
useradd -m -s /bin/bash coursematch || true
install -d -m 755 /srv/coursematch /srv/coursematch/releases
install -d -m 750 -g coursematch /srv/coursematch/shared
install -d -m 755 -o coursematch -g coursematch /var/log/coursematch
'
    echo "  VM created. Wait ~60s for startup script to finish."
fi

echo ""
echo "=== Setup complete ==="
echo ""
echo "Next steps:"
echo "  1. API secrets go in the GitHub repository (Settings > Secrets > Actions):"
echo "     GCP_SA_KEY, DATABASE_URL, UW_API_KEY, API_KEYS_TXT, VERTEX_PROJECT_ID, CLERK_ISSUER, RESEND_API_KEY."
echo "  2. The worker's own settings and keys go on the VM, in /srv/coursematch/shared, readable by"
echo "     the coursematch group only. Write the worker's .env there (from .env.example, with"
echo "     production values); never copy a development .env, which may point at another database:"
echo "       gcloud compute ssh coursematch-worker --zone=$ZONE --project=$PROJECT"
echo "       sudoedit /srv/coursematch/shared/.env"
echo "       sudo chgrp coursematch /srv/coursematch/shared/.env && sudo chmod 640 /srv/coursematch/shared/.env"
echo "     and the same group and mode for api_keys.txt (and gcp.json, if the VM does not use its"
echo "     own service account for Vertex AI)."
echo "  3. Deploy the worker with: ./deploy.sh worker"
echo "  4. The deploy workflow updates an existing Cloud Run service. In a new project its first run"
echo "     pushes the image, then stops at 'Keep traffic on the revisions that serve it now'. Create"
echo "     the service once from that image, then re-run the workflow:"
echo "       gcloud run deploy coursematch-api --image=$REGION-docker.pkg.dev/$PROJECT/coursematch/api:<commit> \\"
echo "         --region=$REGION --project=$PROJECT --allow-unauthenticated"
