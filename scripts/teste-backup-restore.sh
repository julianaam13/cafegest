#!/usr/bin/env bash
# Teste de RECUPERAÇÃO: cria uma cópia de segurança, simula perda de dados e restaura.
# O resultado fica guardado em evidencias/ (para o relatório).
#
# Uso (na pasta do projeto, com "docker compose up -d" já feito e SEED_DEMO=true):
#   ./scripts/teste-backup-restore.sh
#
# ATENÇÃO: apaga produtos e vendas da base de dados durante o teste (e depois restaura-os).
# Não corra com dados reais sem ter outra cópia de segurança.
set -uo pipefail
cd "$(dirname "$0")/.."

mkdir -p evidencias backups
OUT="evidencias/backup-restore-$(date +%Y%m%d-%H%M%S).txt"
log() { echo "$@" | tee -a "$OUT"; }
sql() { docker compose exec -T db sh -c "MYSQL_PWD=\"\$MYSQL_ROOT_PASSWORD\" mysql -u root -N \"\$MYSQL_DATABASE\" -e \"$1\"" 2>/dev/null | tr -d '\r'; }
count() { sql "SELECT COUNT(*) FROM $1"; }

log "=== Teste de cópia de segurança e recuperação — $(date -Iseconds) ==="

P0=$(count products); S0=$(count sales); U0=$(count users)
log; log "1) Estado inicial: produtos=$P0 vendas=$S0 utilizadores=$U0"
if [ -z "$P0" ] || [ "$P0" = "0" ]; then log "Sem dados para testar (arranque com SEED_DEMO=true)."; exit 1; fi

log; log "2) Cópia de segurança"
./scripts/backup.sh | tee -a "$OUT"
FILE=$(ls -1t backups/cafegest-manual-*.sql.gz | head -1)
log "  Ficheiro: $FILE ($(du -h "$FILE" | cut -f1))"

log; log "3) DESASTRE simulado: apagar todos os produtos e vendas"
sql "SET FOREIGN_KEY_CHECKS=0; TRUNCATE products; TRUNCATE sales; SET FOREIGN_KEY_CHECKS=1;"
log "  Depois do desastre: produtos=$(count products) vendas=$(count sales)"

log; log "4) Recuperação a partir da cópia"
./scripts/restore.sh "$FILE" | tee -a "$OUT"

P1=$(count products); S1=$(count sales); U1=$(count users)
log; log "5) Estado final: produtos=$P1 vendas=$S1 utilizadores=$U1"
if [ "$P0" = "$P1" ] && [ "$S0" = "$S1" ] && [ "$U0" = "$U1" ]; then
  log "RESULTADO: recuperação completa (os números coincidem com o estado inicial)."; RC=0
else
  log "RESULTADO: FALHOU — os números não coincidem."; RC=1
fi
log "Evidência guardada em $OUT"
exit "$RC"
