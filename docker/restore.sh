#!/usr/bin/env sh
set -eu
if [ "$#" -ne 1 ] || [ ! -s "$1" ]; then
  echo "Usage: $0 <non-empty custom-format dump>" >&2
  exit 2
fi
if [ "${CONFIRM_DESTRUCTIVE_RESTORE:-}" != "YES" ]; then
  echo "Set CONFIRM_DESTRUCTIVE_RESTORE=YES to replace the current erp_dev database." >&2
  exit 2
fi
cat "$1" | docker compose exec -T db pg_restore -U erp -d erp_dev --clean --if-exists --no-owner
echo "Restore completed from $1"
