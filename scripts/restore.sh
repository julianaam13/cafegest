#!/usr/bin/env bash
# Recupera a base de dados a partir de uma cópia de segurança.
# Uso:  ./scripts/restore.sh backups/cafegest-AAAAMMDD-HHMMSS.sql.gz
# ATENÇÃO: substitui TODOS os dados atuais pelos da cópia.
set -euo pipefail
cd "$(dirname "$0")/.."

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "Uso: $0 <ficheiro .sql.gz>"
  echo "Cópias disponíveis:"; ls -1t backups/*.sql.gz 2>/dev/null || echo "  (nenhuma)"
  exit 1
fi

echo "A parar o backend para evitar escritas durante a recuperação..."
docker compose stop backend >/dev/null
echo "A restaurar $file ..."
gunzip -c "$file" | docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -u root "$MYSQL_DATABASE"'
echo "A reiniciar o backend..."
docker compose start backend >/dev/null
echo "Recuperação concluída."
