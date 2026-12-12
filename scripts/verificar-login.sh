#!/bin/sh
# Mostra se as contas gerente/stock existem e se a palavra-passe do .env confere com a base de dados.
cd "$(dirname "$0")/.." && docker compose exec backend node src/check-login.js
