#!/bin/bash
# Cópias de segurança automáticas (corre dentro do serviço "backup").
# Faz uma cópia no arranque e depois de BACKUP_INTERVAL_HOURS em BACKUP_INTERVAL_HOURS.
set -uo pipefail

INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
KEEP="${BACKUP_KEEP:-14}"

while true; do
  ts="$(date +%Y%m%d-%H%M%S)"
  file="/backups/cafegest-${ts}.sql.gz"
  if MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -h db -u root \
       --single-transaction --routines --no-tablespaces "$DB_NAME" | gzip > "${file}.tmp"; then
    mv "${file}.tmp" "$file"
    echo "[backup] $(date -Iseconds) OK: $file"
  else
    rm -f "${file}.tmp"
    echo "[backup] $(date -Iseconds) FALHOU (base de dados indisponível?)"
  fi

  # Mantém apenas as BACKUP_KEEP cópias mais recentes
  i=0
  for old in $(ls -1t /backups/cafegest-*.sql.gz 2>/dev/null); do
    i=$((i + 1))
    if [ "$i" -gt "$KEEP" ]; then rm -f "$old"; fi
  done

  sleep $((INTERVAL_HOURS * 3600))
done
