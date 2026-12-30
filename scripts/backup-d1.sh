#!/usr/bin/env bash
# Nightly backup of the remote Qamra D1 database.
#
#   scripts/backup-d1.sh
#
# Writes /home/ubuntu/qamra-backups/qamra-YYYYMMDD-HHMMSS.sql.gz (mode 600), keeps the
# newest 30 backups, logs to /home/ubuntu/qamra-backups/backup.log, and exits non-zero on
# failure. Wrangler output is captured in the log and never includes credentials on success;
# on failure the captured output is logged with token-like values redacted.
set -euo pipefail
umask 077

REPO_DIR="${QAMRA_REPO_DIR:-/home/ubuntu/Qamra}"
BACKUP_DIR="${QAMRA_BACKUP_DIR:-/home/ubuntu/qamra-backups}"
KEEP=30
CONFIG="wrangler.local.jsonc"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
LOG="$BACKUP_DIR/backup.log"
touch "$LOG"
chmod 600 "$LOG"

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*" >> "$LOG"
}

TMP_SQL=""
TMP_OUT=""
cleanup() {
  [ -n "$TMP_SQL" ] && rm -f "$TMP_SQL" "$TMP_SQL.gz"
  [ -n "$TMP_OUT" ] && rm -f "$TMP_OUT"
}
trap cleanup EXIT

fail() {
  log "ERROR: $*"
  if [ -n "$TMP_OUT" ] && [ -s "$TMP_OUT" ]; then
    sed -E 's/(token|secret|password|authorization|api[_-]?key)([^[:alnum:]]+)[^[:space:]]+/\1\2[redacted]/Ig' "$TMP_OUT" \
      | tail -n 40 >> "$LOG" || true
  fi
  exit 1
}

cd "$REPO_DIR" || fail "cannot cd to $REPO_DIR"
[ -f "$CONFIG" ] || fail "$CONFIG not found in $REPO_DIR"

WRANGLER="$REPO_DIR/node_modules/.bin/wrangler"
if [ ! -x "$WRANGLER" ]; then
  WRANGLER="$(command -v wrangler || true)"
fi
[ -n "$WRANGLER" ] || fail "wrangler not found"

STAMP="$(TZ=Africa/Casablanca date '+%Y%m%d-%H%M%S')"
FINAL="$BACKUP_DIR/qamra-$STAMP.sql.gz"
TMP_SQL="$(mktemp "$BACKUP_DIR/.qamra-$STAMP.XXXXXX.sql")"
TMP_OUT="$(mktemp "$BACKUP_DIR/.wrangler-output.XXXXXX")"

if ! "$WRANGLER" d1 export qamra --remote --config "$CONFIG" --output "$TMP_SQL" > "$TMP_OUT" 2>&1; then
  fail "wrangler d1 export failed"
fi
[ -s "$TMP_SQL" ] || fail "wrangler d1 export produced an empty file"
grep -q "CREATE TABLE" "$TMP_SQL" || fail "export does not look like a SQL dump"

chmod 600 "$TMP_SQL"
gzip -c "$TMP_SQL" > "$TMP_SQL.gz" || fail "gzip failed"
chmod 600 "$TMP_SQL.gz"
mv "$TMP_SQL.gz" "$FINAL" || fail "could not move backup into place"
chmod 600 "$FINAL"

# Keep the newest $KEEP backups.
mapfile -t OLD < <(ls -1t "$BACKUP_DIR"/qamra-*.sql.gz 2>/dev/null | tail -n +"$((KEEP + 1))")
for f in "${OLD[@]:-}"; do
  [ -n "$f" ] && rm -f -- "$f"
done

log "OK: wrote $(basename "$FINAL") ($(stat -c %s "$FINAL") bytes)"
