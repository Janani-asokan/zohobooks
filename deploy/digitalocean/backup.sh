#!/usr/bin/env bash
# Nightly database copy, kept 14 days in /opt/corpus360/backups (on the Droplet's own disk).
#
# The dump goes to a temporary file and is only put in place once it looks like a readable archive. Writing
# straight to the final name truncated it before pg_dump had run, so a night when the database was down left
# a zero-byte file carrying that date: it looks like a backup in the folder, and restores nothing. Worse, on
# a date that already had a good copy, the empty file replaced it.
set -euo pipefail
dir=/opt/corpus360/backups
day=$(date +%F)
mkdir -p "$dir"
cd /opt/corpus360/src/deploy/digitalocean
tmp="$dir/.ledgerly-$day.part"
trap 'rm -f "$tmp"' EXIT
docker compose --env-file /opt/corpus360/.env exec -T db pg_dump -U ledgerly -d ledgerly -Fc > "$tmp"
# pg_dump can exit 0 having written nothing useful, so check this is a custom-format archive with some size
# to it before it is allowed to stand as the night's backup.
if [ ! -s "$tmp" ] || [ "$(head -c 5 "$tmp")" != "PGDMP" ] || [ "$(stat -c %s "$tmp")" -lt 1024 ]; then
  echo "Backup refused: $(stat -c %s "$tmp" 2>/dev/null || echo 0) bytes and not a readable dump. Yesterday's copy is left alone." >&2
  exit 1
fi
mv -f "$tmp" "$dir/ledgerly-$day.dump"
find "$dir" -name 'ledgerly-*.dump' -mtime +14 -delete
echo "Backed up to $dir/ledgerly-$day.dump ($(stat -c %s "$dir/ledgerly-$day.dump") bytes)"
