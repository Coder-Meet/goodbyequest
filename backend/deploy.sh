#!/usr/bin/env bash
#
# Deploys the worker VM. The API is deployed only by .github/workflows/deploy.yml, on a push to
# main; `./deploy.sh api` explains that and stops.
#
#   ./deploy.sh worker [--dry-run] [COMMIT]
#
# COMMIT (default HEAD) must already be on origin/main. The worker runs code that was pushed,
# never the working tree: uncommitted files, the local .env and the key files cannot reach the VM
# (audit traps 1 and 15).
#
# On this machine: `git archive` of COMMIT, limited to the paths the worker runs (WORKER_PATHS),
# refused if it holds a settings or key file. --dry-run stops there and prints the plan; it never
# touches the VM. Otherwise the archive is copied to the VM and vm_release runs there, as root:
#
#   1. Checks the VM: the layout below, the shared files, the role in .env, no old crontab that
#      would run the jobs a second time, and free disk space.
#   2. Builds /srv/coursematch/releases/<commit>: the code, a GIT_SHA file, links to the VM's own
#      .env, api_keys.txt and gcp.json in /srv/coursematch/shared (provisioned on the VM, never
#      shipped), and a virtualenv with exactly requirements.lock (no dependency resolution).
#   3. Before anything changes, as the service user: the imports, the key count, and the
#      database schema is not behind the code (alembic/README.md, "Release order").
#   4. Points /app at the new release in one step, installs and enables the poller unit, installs
#      the crontab for the service user and the rotation of its logs, and restarts the poller.
#   5. Waits for the poller's heartbeat. Without one, /app goes back to the previous release (its
#      unit and crontab too) and the deploy fails.
#
# The unit (worker/systemd/coursematch-poller.service) and the crontab (worker/crontab) name only
# /app and /app/venv, so they never change from one release to the next.
#
# Adopting the VM: once, by hand, before the first release. Until then /app is a folder that holds
# the code, the settings, the keys and possibly the only copy of uwflow.py (audit D-02). Keep all of
# it; move it aside:
#
#   gcloud compute ssh coursematch-worker --project=coursematch-production --zone=us-central1-a
#   crontab -l > ~/crontab-before-release.txt; sudo crontab -l -u root > ~/root-crontab-before-release.txt
#   crontab -r                     # and `sudo crontab -r -u root` if that one runs the jobs
#   sudo systemctl stop coursematch-poller
#   sudo install -d -m 755 /srv/coursematch /srv/coursematch/releases
#   sudo install -d -m 750 -g coursematch /srv/coursematch/shared
#   sudo install -m 640 -g coursematch /app/.env /app/api_keys.txt /srv/coursematch/shared/
#   sudo install -m 640 -g coursematch /app/gcp.json /srv/coursematch/shared/   # only if it exists
#   sudo mv /app /srv/coursematch/legacy-app-$(date -u +%Y%m%d)
#   pgrep -af worker.cron_jobs     # wait until this prints nothing: no old job still runs
#   sudo install -d -m 755 -o coursematch -g "$(id -gn coursematch)" /var/log/coursematch
#   sudo chown -R coursematch:"$(id -gn coursematch)" /var/log/coursematch
#   sudo rm -f /tmp/coursematch-*.lock
#   exit
#
# The last three matter because the new jobs run as coursematch: a log the old jobs' user left
# behind would make their `>>` fail, and a lock file another user owns cannot be opened in /tmp
# (fs.protected_regular), so the job would never start and record nothing.
#
# Then check /srv/coursematch/shared/.env (production DATABASE_URL, no DEPLOYMENT_ROLE other than
# worker, no GIT_SHA; /app/.env.local is not carried over), and run `./deploy.sh worker`.

set -euo pipefail

PROJECT="coursematch-production"
ZONE="us-central1-a"
VM_NAME="coursematch-worker"
# Everything the poller and the cron jobs import or read. Nothing else is shipped.
WORKER_PATHS=(coursematch worker scripts/count_keys.py requirements.lock walking_times.json)
WORK_DIR=""

die() {
    echo "deploy.sh: $*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Usage:
  ./deploy.sh worker [--dry-run] [COMMIT]   deploy COMMIT (default HEAD, must be on origin/main) to the worker VM
  ./deploy.sh api                           the API deploys only from GitHub Actions; explains how
EOF
}

refuse_api() {
    cat >&2 <<'EOF'
The API is deployed only by .github/workflows/deploy.yml, on a push to main. That workflow builds
the image, checks it, deploys a revision with no traffic and moves traffic only once the revision
answers /readyz on that commit. A second deploy path would bring back the settings it overwrote.

To go back to an earlier revision:
  gcloud run revisions list --service=coursematch-api --region=us-central1 --project=coursematch-production
  gcloud run services update-traffic coursematch-api --region=us-central1 --project=coursematch-production \
    --to-revisions=<revision>=100
EOF
    exit 1
}

cleanup_local() {
    if [ -n "$WORK_DIR" ]; then
        rm -rf "$WORK_DIR"
    fi
}

# Refuses an archive that holds a settings or key file, whatever path it was tracked under.
check_archive() {
    local archive=$1 listing forbidden
    listing=$(tar -tzf "$archive")
    [ -n "$listing" ] || die "the archive is empty"
    forbidden=$(grep -E '(^|/)(\.env(\..*)?|api_keys\.txt|emails\.txt|gcp\.json)$' <<<"$listing" || true)
    if [ -n "$forbidden" ]; then
        die "the archive holds files that must stay off the VM's code: $(tr '\n' ' ' <<<"$forbidden")"
    fi
}

remote_script() {
    local name
    echo 'set -euo pipefail'
    for name in $(declare -F | awk '$3 ~ /^vm_/ { print $3 }'); do
        declare -f "$name"
    done
    echo 'vm_release "$@"'
}

deploy_worker() {
    local dry_run=0 commit="" sha archive remote_archive files size
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --dry-run) dry_run=1 ;;
            -*) usage >&2; exit 2 ;;
            *) [ -z "$commit" ] || { usage >&2; exit 2; }; commit=$1 ;;
        esac
        shift
    done
    commit=${commit:-HEAD}

    cd "$(dirname "${BASH_SOURCE[0]}")"
    git fetch --quiet origin main
    sha=$(git rev-parse --verify --quiet "${commit}^{commit}") || die "no commit named '$commit'"
    git merge-base --is-ancestor "$sha" origin/main ||
        die "$sha is not on origin/main: push it first; the worker runs only pushed code"

    WORK_DIR=$(mktemp -d)
    trap cleanup_local EXIT
    archive="$WORK_DIR/coursematch-worker-$sha.tar.gz"
    git archive --format=tar.gz -o "$archive" "$sha" -- "${WORKER_PATHS[@]}"
    check_archive "$archive"
    files=$(tar -tzf "$archive" | grep -vc '/$' || true)
    size=$(du -k "$archive" | awk '{ print $1 }')

    echo "Commit:  $sha ($(git log -1 --format=%s "$sha"))"
    echo "Archive: $files files, $size KB, from: ${WORKER_PATHS[*]}"
    echo "Target:  $VM_NAME ($PROJECT, $ZONE): /srv/coursematch/releases/$sha, then /app points at it"
    if [ "$dry_run" -eq 1 ]; then
        echo "Dry run: nothing was copied to the VM or run there."
        return 0
    fi

    remote_archive="/tmp/coursematch-worker-$sha.tar.gz"
    remote_script > "$WORK_DIR/release.sh"
    gcloud compute scp --project="$PROJECT" --zone="$ZONE" "$archive" "$VM_NAME:$remote_archive"
    gcloud compute ssh "$VM_NAME" --project="$PROJECT" --zone="$ZONE" \
        --command="sudo bash -s -- $sha $remote_archive" < "$WORK_DIR/release.sh"
    echo "The worker runs $sha."
}

# ── On the VM (sent by remote_script; every function named vm_* goes) ──────────────
# Paths and limits can be overridden through the environment, which is how the tests run this
# against a scratch folder; on the VM the defaults apply.

vm_log() {
    echo "[vm $(date -u +%H:%M:%S)] $*"
}

vm_die() {
    echo "[vm] deploy refused or failed: $*" >&2
    exit 1
}

vm_cleanup() {
    rm -f "$VM_ARCHIVE"
    rmdir "$VM_LOCK" 2>/dev/null || true
}

vm_release() {
    local sha=$1 archive=$2
    : "${COURSEMATCH_HOME:=/srv/coursematch}" "${APP_LINK:=/app}" "${SERVICE_USER:=coursematch}"
    : "${UNIT_DIR:=/etc/systemd/system}" "${LOGROTATE_DIR:=/etc/logrotate.d}" "${LOG_DIR:=/var/log/coursematch}"
    : "${HEARTBEAT_TIMEOUT_SECONDS:=180}" "${HEARTBEAT_INTERVAL_SECONDS:=10}"
    : "${KEEP_RELEASES:=3}" "${MIN_FREE_KB:=3000000}"
    local release="$COURSEMATCH_HOME/releases/$sha" previous

    [[ $sha =~ ^[0-9a-f]{40}$ ]] || vm_die "not a full commit id: $sha"
    [ -f "$archive" ] || vm_die "no archive at $archive"
    VM_ARCHIVE=$archive
    VM_LOCK="$COURSEMATCH_HOME/.deploy-lock"
    mkdir "$VM_LOCK" 2>/dev/null || vm_die "another deploy holds $VM_LOCK (remove it if none is running)"
    trap vm_cleanup EXIT

    vm_check_host
    previous=$(vm_live_release)
    [ "$previous" != "$release" ] || vm_die "$sha is already the live release"
    vm_build_release "$sha" "$archive" "$release"
    vm_verify_release "$release"

    vm_log "Switching $APP_LINK to $sha (live until now: ${previous:-none})"
    if vm_activate "$release" && vm_restart_poller "$release"; then
        vm_prune "$release" "$previous"
        vm_log "Worker runs $sha."
        return 0
    fi
    vm_log "The new release did not start cleanly."
    journalctl -u coursematch-poller -n 40 --no-pager || true
    if [ -z "$previous" ]; then
        vm_die "there is no previous release to go back to; the poller is not running cleanly"
    fi
    vm_log "Going back to $previous"
    if vm_activate "$previous" && vm_restart_poller "$previous"; then
        vm_die "rolled back to $(basename "$previous"), which records heartbeats again"
    fi
    vm_die "rolled back to $(basename "$previous"), but it records no heartbeat either: see journalctl -u coursematch-poller"
}

vm_check_host() {
    local shared="$COURSEMATCH_HOME/shared" file role user crontab_lines free
    if [ -e "$APP_LINK" ] && [ ! -L "$APP_LINK" ]; then
        vm_die "$APP_LINK is a folder, not a link to a release: adopt the VM first (deploy.sh, 'Adopting the VM')"
    fi
    for file in .env api_keys.txt; do
        [ -f "$shared/$file" ] || vm_die "missing $shared/$file: provision it on the VM (deploy.sh, 'Adopting the VM')"
    done
    # systemd's EnvironmentFile= overrides the unit's own DEPLOYMENT_ROLE=worker (audit trap 21).
    role=$(sed -n 's/^[[:space:]]*DEPLOYMENT_ROLE[[:space:]]*=[[:space:]]*//p' "$shared/.env" | tail -n 1 | tr -d "\"'[:space:]")
    case "$role" in
        "" | worker) ;;
        *) vm_die "$shared/.env sets DEPLOYMENT_ROLE=$role; the worker runs as worker" ;;
    esac
    # The settings read GIT_SHA before the release's GIT_SHA file, so a line here would put a
    # stale commit on every job_runs row.
    if grep -Eq '^[[:space:]]*(export[[:space:]]+)?GIT_SHA[[:space:]]*=' "$shared/.env"; then
        vm_die "$shared/.env sets GIT_SHA; remove that line: each release's GIT_SHA file names its commit"
    fi
    id "$SERVICE_USER" >/dev/null 2>&1 || vm_die "there is no user $SERVICE_USER"
    # The release installs the jobs for the service user; a copy elsewhere would run them twice.
    for user in root ${SUDO_USER:+"$SUDO_USER"}; do
        [ "$user" != "$SERVICE_USER" ] || continue
        crontab_lines=$(crontab -l -u "$user" 2>/dev/null || true)
        case "$crontab_lines" in
            *worker.cron_jobs*) vm_die "the crontab of $user runs worker.cron_jobs too; save it, then remove it (crontab -r -u $user)" ;;
        esac
    done
    free=$(df -Pk "$COURSEMATCH_HOME" | awk 'NR == 2 { print $4 }')
    [ "$free" -ge "$MIN_FREE_KB" ] || vm_die "only $free KB free under $COURSEMATCH_HOME; a release with its virtualenv needs about 1.5 GB"
}

vm_live_release() {
    if [ -L "$APP_LINK" ]; then
        readlink "$APP_LINK"
    fi
}

vm_build_release() {
    local sha=$1 archive=$2 release=$3 file shared="$COURSEMATCH_HOME/shared"
    rm -rf "$release"  # an earlier attempt at this commit; the live release was refused above
    mkdir -p "$release"
    tar -xzf "$archive" -C "$release"
    printf '%s\n' "$sha" > "$release/GIT_SHA"
    for file in .env api_keys.txt gcp.json; do
        if [ -f "$shared/$file" ]; then
            ln -s "$shared/$file" "$release/$file"
        fi
    done
    vm_log "Building the virtualenv from requirements.lock (a few minutes)"
    python3 -m venv "$release/venv"
    "$release/venv/bin/python" -m pip install --quiet --no-cache-dir --disable-pip-version-check \
        --no-deps -r "$release/requirements.lock"
    "$release/venv/bin/python" -m pip check
}

# The release's Python, as the service user, from the release folder. The checks below pass their
# code in single quotes, so the code itself never contains one.
vm_as_service() {
    local release=$1
    shift
    (cd "$release" && runuser -u "$SERVICE_USER" -- env DEPLOYMENT_ROLE=worker "$release/venv/bin/python" "$@")
}

vm_verify_release() {
    local release=$1
    vm_log "Checking the release as $SERVICE_USER: imports, keys, database schema"
    vm_as_service "$release" -c '# check:imports
import worker.main, worker.cron_jobs, worker.canary' ||
        vm_die "the release does not import as $SERVICE_USER (traceback above)"
    vm_as_service "$release" scripts/count_keys.py --min 50 ||
        vm_die "too few UW API keys in $COURSEMATCH_HOME/shared/api_keys.txt"
    vm_as_service "$release" -c '# check:schema
import sys
from coursematch.database.connection import SCHEMA_REVISION, read_schema_state
state = read_schema_state()
current = state.current or "no revision"
print(f"Database schema at {current}; this code needs {SCHEMA_REVISION}")
sys.exit(1 if state.is_behind else 0)' ||
        vm_die "the database schema is behind this code: apply the migrations first (alembic/README.md)"
}

# Every step returns its failure: this runs inside `if`, where set -e does not apply.
vm_activate() {
    local release=$1
    vm_point_app_to "$release" || return 1
    install -m 644 "$release/worker/systemd/coursematch-poller.service" "$UNIT_DIR/coursematch-poller.service" || return 1
    systemctl daemon-reload || return 1
    systemctl enable coursematch-poller || return 1
    install -d -m 755 -o "$SERVICE_USER" -g "$(id -gn "$SERVICE_USER")" "$LOG_DIR" || return 1
    crontab -u "$SERVICE_USER" "$release/worker/crontab" || return 1
    vm_install_logrotate
}

# Replaces the link in one rename, so /app never points nowhere and never at a half-built release.
vm_point_app_to() {
    local target=$1 staged="$APP_LINK.next"
    rm -f "$staged" || return 1
    ln -s "$target" "$staged" || return 1
    python3 -c 'import os, sys; os.replace(sys.argv[1], sys.argv[2])' "$staged" "$APP_LINK"
}

vm_install_logrotate() {
    local group
    group=$(id -gn "$SERVICE_USER") || return 1
    cat > "$LOGROTATE_DIR/coursematch" <<EOF
# Installed by deploy.sh: the cron jobs' logs (worker/crontab).
$LOG_DIR/*.log {
    su $SERVICE_USER $group
    weekly
    rotate 8
    compress
    delaycompress
    missingok
    notifempty
}
EOF
}

# Once `systemctl restart` returns, the old process has exited, so a heartbeat recorded from the
# next whole second on can only come from the new one.
vm_restart_poller() {
    local release=$1 since
    systemctl restart coursematch-poller || return 1
    since=$(($(date -u +%s) + 1))
    vm_wait_for_heartbeat "$release" "$since"
}

vm_wait_for_heartbeat() {
    local release=$1 since=$2 waited=0
    vm_log "Waiting up to ${HEARTBEAT_TIMEOUT_SECONDS} s for a heartbeat from the restarted poller"
    while :; do
        if vm_as_service "$release" -c '# check:heartbeat
import sys
from coursematch.ops.heartbeat import last_beat
beat = last_beat("watchlist-poller")
sys.exit(0 if beat is not None and beat.timestamp() >= float(sys.argv[1]) else 1)' "$since" 2>/dev/null; then
            vm_log "The poller recorded a heartbeat."
            return 0
        fi
        [ "$waited" -lt "$HEARTBEAT_TIMEOUT_SECONDS" ] || return 1
        sleep "$HEARTBEAT_INTERVAL_SECONDS"
        waited=$((waited + HEARTBEAT_INTERVAL_SECONDS))
    done
}

# Keeps the newest KEEP_RELEASES releases, and always the live one and the one it replaced.
vm_prune() {
    local current=$1 previous=$2 kept=0 dir name
    while IFS= read -r dir; do
        dir=${dir%/}
        name=$(basename "$dir")
        [[ $name =~ ^[0-9a-f]{40}$ ]] || continue
        kept=$((kept + 1))
        if [ "$kept" -le "$KEEP_RELEASES" ] || [ "$dir" = "$current" ] || [ "$dir" = "$previous" ]; then
            continue
        fi
        vm_log "Removing the old release $name"
        rm -rf "$dir"
    done < <(ls -1dt "$COURSEMATCH_HOME"/releases/*/ 2>/dev/null)
}

main() {
    case "${1:-}" in
        worker) shift; deploy_worker "$@" ;;
        api) refuse_api ;;
        -h | --help) usage ;;
        *) usage >&2; exit 2 ;;
    esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    main "$@"
fi
