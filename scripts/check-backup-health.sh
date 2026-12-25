#!/usr/bin/env bash
set -euo pipefail

# Health check for Litestream replication.
# Checks Prometheus metrics endpoint and alerts (exit != 0) if Litestream is down or WAL grows unexpectedly.

METRICS_URL="${LITESTREAM_METRICS_URL:-http://127.0.0.1:9095/metrics}"
DB_PATH="${ORVEX_DB_PATH:-data/orvex.db}"
MAX_WAL_BYTES="${MAX_WAL_BYTES:-67108864}" # 64 MB warning threshold

metrics="$(curl -fsS --max-time 5 "$METRICS_URL" 2>/dev/null || true)"
if [[ -z "$metrics" ]]; then
  echo "ALERT: Litestream metrics endpoint unreachable at $METRICS_URL" >&2
  exit 2
fi

if ! echo "$metrics" | grep -q "litestream_"; then
  echo "ALERT: Unexpected response from Litestream metrics endpoint" >&2
  exit 2
fi

wal_file="${DB_PATH}-wal"
if [[ -f "$wal_file" ]]; then
  wal_size="$(wc -c < "$wal_file" | tr -d ' ')"
  if (( wal_size > MAX_WAL_BYTES )); then
    echo "ALERT: SQLite WAL file size ($wal_size bytes) exceeds threshold ($MAX_WAL_BYTES bytes)" >&2
    exit 3
  fi
fi

echo "OK: Litestream metrics reachable and WAL within safe limits."
