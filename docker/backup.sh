#!/usr/bin/env sh
set -eu
target_dir="${1:-./backups}"
mkdir -p "$target_dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
docker compose exec -T db pg_dump -U erp -d erp_dev -Fc > "$target_dir/construction-erp-$stamp.dump"
test -s "$target_dir/construction-erp-$stamp.dump"
echo "Created $target_dir/construction-erp-$stamp.dump"
