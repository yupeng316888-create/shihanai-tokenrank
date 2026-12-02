#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${TOKENRANK_DB_PATH:-/var/lib/shihanai-tokenrank/tokenrank.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/shihanai-tokenrank}"
mkdir -p "$BACKUP_DIR"

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/tokenrank-${STAMP}.db"

node -e '
import { DatabaseSync } from "node:sqlite";
const [src, dst] = process.argv.slice(1);
const db = new DatabaseSync(src, { readOnly: true });
db.exec(`VACUUM INTO \x27${dst.replace(/\x27/g, "\x27\x27")}\x27`);
db.close();
' "$DB_PATH" "$OUT_FILE"

chmod 0640 "$OUT_FILE"
ls -1t "$BACKUP_DIR"/tokenrank-*.db 2>/dev/null | tail -n +15 | xargs -r rm -f
echo "✓ SQLite backup created: $OUT_FILE"
