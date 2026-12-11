#!/usr/bin/env bash
# Teste de FALHA: indisponibilidade da base de dados MySQL.
# Pára o MySQL, verifica como a aplicação reage e confirma que recupera quando volta.
# O resultado fica guardado em evidencias/ (para o relatório).
#
# Uso (na pasta do projeto, com "docker compose up -d" já feito e SEED_DEMO=true):
#   ./scripts/teste-falha-bd.sh
set -uo pipefail
cd "$(dirname "$0")/.."

BASE="${BASE_URL:-https://localhost:${HTTPS_PORT:-8443}}"
USER_NAME="${TEST_USER:-gerente}"
USER_PASS="${TEST_PASSWORD:-Gerente-Demo-2026}"
mkdir -p evidencias
OUT="evidencias/falha-bd-$(date +%Y%m%d-%H%M%S).txt"

log() { echo "$@" | tee -a "$OUT"; }
http() { curl -sk -m 15 -o /tmp/cg_body.txt -w "%{http_code}" "$@"; }
FAILS=0
check() { # check <descrição> <esperado> <obtido>
  if [ "$2" = "$3" ]; then log "  [OK]    $1 (HTTP $3)"; else log "  [FALHOU] $1: esperado HTTP $2, obtido $3"; FAILS=$((FAILS + 1)); fi
}

log "=== Teste de falha da base de dados — $(date -Iseconds) ==="
log "Aplicação: $BASE"

log; log "1) Situação normal"
code=$(http -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d "{\"username\":\"$USER_NAME\",\"password\":\"$USER_PASS\"}")
check "login" 200 "$code"
TOKEN=$(sed -n 's/.*"token":"\([^"]*\)".*/\1/p' /tmp/cg_body.txt)
if [ -z "$TOKEN" ]; then log "Não foi possível iniciar sessão. Confirme SEED_DEMO=true e as palavras-passe."; exit 1; fi
check "listar produtos" 200 "$(http -H "Authorization: Bearer $TOKEN" "$BASE/api/products")"
check "health" 200 "$(http "$BASE/api/health")"

log; log "2) FALHA: a parar o contentor MySQL"
docker compose stop db >/dev/null 2>&1 && log "  MySQL parado."
sleep 3
check "health devolve 'degradado'" 503 "$(http "$BASE/api/health")";  log "     resposta: $(cat /tmp/cg_body.txt)"
check "listar produtos devolve aviso claro" 503 "$(http -H "Authorization: Bearer $TOKEN" "$BASE/api/products")"; log "     resposta: $(cat /tmp/cg_body.txt)"
check "registar movimento é recusado (nada se perde em silêncio)" 503 "$(http -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"type":"entrada","qty":1}' "$BASE/api/products/1/movements")"
if [ "$(docker compose ps --status running --services 2>/dev/null | grep -c '^backend$')" = "1" ]; then
  log "  [OK]    o backend continua a correr (não rebentou)"; else log "  [FALHOU] o backend parou"; FAILS=$((FAILS + 1)); fi
log "  Últimas linhas do log da aplicação:"
docker compose logs --no-log-prefix --tail 5 backend 2>/dev/null | grep -i db_unavailable | tail -2 | sed 's/^/     /' | tee -a "$OUT"

log; log "3) RECUPERAÇÃO: a voltar a ligar o MySQL"
docker compose start db >/dev/null 2>&1
for i in $(seq 1 40); do
  [ "$(http "$BASE/api/health")" = "200" ] && break
  sleep 3
done
check "health volta a 'ok' sem reiniciar o backend" 200 "$(http "$BASE/api/health")"
check "listar produtos volta a funcionar" 200 "$(http -H "Authorization: Bearer $TOKEN" "$BASE/api/products")"

log; if [ "$FAILS" -eq 0 ]; then log "RESULTADO: todos os testes passaram."; else log "RESULTADO: $FAILS verificação(ões) falharam."; fi
log "Evidência guardada em $OUT"
exit "$FAILS"
