#!/usr/bin/env bash
#
# Build + deploy the digisac-webhook VPS service with a health check and
# automatic rollback. Run this from your dev machine:
#
#   ./vps/deploy.sh
#
# It will: build (tsc) -> tarball dist + manifests -> ship to the VPS ->
# back up the current dist -> swap -> pm2 restart -> health check ->
# roll back automatically if the health check fails -> prune old backups.
#
# Override any of these via env vars if the box ever moves:
#   VPS_HOST=root@1.2.3.4 VPS_DIR='~/digisac-webhook' APP_NAME=digisac-webhook \
#   HEALTH_PORT=3011 KEEP_BACKUPS=5 ./vps/deploy.sh
#
set -euo pipefail

VPS_HOST="${VPS_HOST:-root@187.77.236.157}"
VPS_DIR="${VPS_DIR:-~/digisac-webhook}"
APP_NAME="${APP_NAME:-digisac-webhook}"
HEALTH_PORT="${HEALTH_PORT:-3011}"
KEEP_BACKUPS="${KEEP_BACKUPS:-5}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=15)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

TS="$(date +%Y%m%d-%H%M%S)"
TARBALL="/tmp/${APP_NAME}-deploy-${TS}.tgz"
# scp expands ~ on the remote side; the remote script re-derives the absolute path.
REMOTE_TARBALL="${VPS_DIR}/_deploy-${TS}.tgz"

log() { printf '\033[1;34m[deploy]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[deploy] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

cleanup_local() { rm -f "$TARBALL"; }
trap cleanup_local EXIT

# 1) Build -------------------------------------------------------------------
log "Building (tsc)..."
npm run build >/dev/null || die "build failed — aborting (nothing was deployed)"
[ -f dist/index.js ] || die "dist/index.js missing after build — aborting"

# 2) Package -----------------------------------------------------------------
log "Packaging dist + manifests..."
tar czf "$TARBALL" dist package.json package-lock.json ecosystem.config.cjs
log "Tarball: $TARBALL ($(du -h "$TARBALL" | cut -f1))"

# 3) Ship --------------------------------------------------------------------
log "Uploading to ${VPS_HOST}:${REMOTE_TARBALL} ..."
scp "${SSH_OPTS[@]}" "$TARBALL" "${VPS_HOST}:${REMOTE_TARBALL}" >/dev/null

# 4) Remote: backup -> swap -> restart -> healthcheck -> rollback-on-fail ----
log "Swapping in the new build on the VPS..."
ssh "${SSH_OPTS[@]}" "$VPS_HOST" \
  "VPS_DIR='${VPS_DIR}' APP_NAME='${APP_NAME}' HEALTH_PORT='${HEALTH_PORT}' KEEP_BACKUPS='${KEEP_BACKUPS}' TS='${TS}' bash -s" <<'REMOTE'
set -euo pipefail
VPS_DIR="$(eval echo "$VPS_DIR")"   # expand ~ to an absolute path once
cd "$VPS_DIR"
REMOTE_TARBALL="${VPS_DIR}/_deploy-${TS}.tgz"
[ -f "$REMOTE_TARBALL" ] || { echo "  !! uploaded tarball not found at $REMOTE_TARBALL — aborting"; exit 1; }

BACKUP="dist.prev.deploy-${TS}"
STAGING="_staging-${TS}"

echo "  -> backing up current dist to ${BACKUP}"
cp -a dist "$BACKUP"

echo "  -> extracting new build"
rm -rf "$STAGING" && mkdir "$STAGING"
tar --warning=no-timestamp -xzf "$REMOTE_TARBALL" -C "$STAGING"
[ -f "$STAGING/dist/index.js" ] || { echo "  !! staged dist/index.js missing — aborting, current build untouched"; rm -rf "$STAGING" "$REMOTE_TARBALL" "$BACKUP"; exit 1; }

echo "  -> swapping dist"
rm -rf dist && mv "$STAGING/dist" dist
rm -rf "$STAGING" "$REMOTE_TARBALL"

echo "  -> pm2 restart ${APP_NAME}"
pm2 restart "$APP_NAME" --update-env >/dev/null

echo "  -> health check on http://127.0.0.1:${HEALTH_PORT}/health"
OK=0
for i in $(seq 1 15); do
  sleep 2
  if curl -fsS -m 3 "http://127.0.0.1:${HEALTH_PORT}/health" 2>/dev/null | grep -q '"status":"ok"'; then
    OK=1; break
  fi
done

if [ "$OK" != "1" ]; then
  echo "  !! HEALTH CHECK FAILED — rolling back to ${BACKUP}"
  mv dist "dist.failed-${TS}"
  mv "$BACKUP" dist
  pm2 restart "$APP_NAME" --update-env >/dev/null
  sleep 3
  if curl -fsS -m 3 "http://127.0.0.1:${HEALTH_PORT}/health" 2>/dev/null | grep -q '"status":"ok"'; then
    echo "  -> rollback OK — service is healthy on the previous build. Bad build kept at dist.failed-${TS}"
  else
    echo "  !!! ROLLBACK ALSO UNHEALTHY — manual intervention needed. Previous build at dist.failed-${TS}, last-good copy gone."
  fi
  exit 1
fi

echo "  -> healthy. pruning old backups (keeping ${KEEP_BACKUPS})"
prune() { ls -dt $1 2>/dev/null | tail -n +"$2" | xargs -r rm -rf || true; }
prune 'dist.prev.deploy-*' "$((KEEP_BACKUPS + 1))"
prune 'dist.failed-*' 2

echo "  -> pm2 status:"
pm2 jlist 2>/dev/null | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{for(const a of JSON.parse(d))if(a.name===process.env.APP_NAME)console.log("     "+a.name,a.pm2_env.status,"restarts="+a.pm2_env.restart_time)})' || true
REMOTE

log "✅ Deploy complete — ${APP_NAME} is live and healthy."
