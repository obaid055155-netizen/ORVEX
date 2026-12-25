#!/usr/bin/env bash
set -euo pipefail

# Restores ORVEX SQLite database from Litestream R2/S3 replica to a target file.
# Usage: LITESTREAM_BUCKET=... LITESTREAM_ENDPOINT=... LITESTREAM_ACCESS_KEY_ID=... LITESTREAM_SECRET_ACCESS_KEY=... ./scripts/litestream-restore.sh /tmp/orvex-restored.db

TARGET_PATH="${1:-}"
CONFIG_PATH="${LITESTREAM_CONFIG:-./litestream.yml}"
LITESTREAM_BIN="${LITESTREAM_BIN:-litestream}"

if [[ -z "$TARGET_PATH" ]]; then
  echo "Usage: $0 <output-db-path>" >&2
  exit 1
fi

for var in ORVEX_DB_PATH LITESTREAM_BUCKET LITESTREAM_ENDPOINT LITESTREAM_ACCESS_KEY_ID LITESTREAM_SECRET_ACCESS_KEY; do
  if [[ -z "${!var:-}" ]]; then
    echo "Missing required environment variable: $var" >&2
    exit 1
  fi
done

if [[ -e "$TARGET_PATH" ]]; then
  echo "Refusing to overwrite existing file: $TARGET_PATH" >&2
  exit 1
fi

mkdir -p "$(dirname "$TARGET_PATH")"

"$LITESTREAM_BIN" restore \
  -config "$CONFIG_PATH" \
  -integrity-check full \
  -o "$TARGET_PATH" \
  "$ORVEX_DB_PATH"

echo "Restore and integrity check succeeded: $TARGET_PATH"
