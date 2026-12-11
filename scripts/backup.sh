#!/usr/bin/env bash
# Cópia de segurança manual. Uso (na pasta do projeto):  ./scripts/backup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
file="backups/cafegest-manual-$(date +%Y%m%d-%H%M%S).sql.gz"
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -u root --single-transaction --routines --no-tablespaces "$MYSQL_DATABASE"' | gzip > "$file"
echo "Cópia criada: $file"
