# Plano de testes (formulário, ponto 7)

Resultados guardados em `evidencias/`. Tipos de teste: **U** unitário (regras puras), **A** API com BD simulada
(`npm test`), **I** integração com a aplicação e MySQL reais (`npm run test:e2e`), **S** script de sistema.

## Caso normal — "registo e atualização do stock"

| Verificação | Teste |
|---|---|
| Entrada e saída atualizam a quantidade; ficam no histórico com o utilizador | I `stock: entrada e saída…` |
| Aceita vírgula decimal (`2,5`) | A `quantidade válida com vírgula…` |
| Lista de compras = necessário do plano + mínimo − stock | U `lista de compras: …` (4 testes), I `planeamento…` |
| Encomenda recebida entra no stock | I `encomendas: gerente cria, funcionário recebe…` |
| Vendas/sobras e estatísticas | I `vendas e estatísticas…`, U `estatísticas: …` |
| Comparação sazonal e sugestão de quantidade | U `sazonal: …` (5), I `sazonais: …` |

## Caso de falha — "indisponibilidade da base de dados MySQL"

| Verificação | Teste |
|---|---|
| Com a BD em baixo a API devolve **503** com mensagem clara e `Retry-After`; não rebenta | A `FALHA da BD…`, S `scripts/teste-falha-bd.sh` |
| Recupera sozinha quando a BD volta | A (mesmo teste), S (mesmo script) |
| Recuperar dados a partir de cópia após perda | S `scripts/teste-backup-restore.sh` |
| Evidência já obtida | `evidencias/execucao-inicial/falha-bd-e-restauro.txt` |

## Caso-limite — "quantidades inválidas"

Negativa, zero, texto, vazio, `null`, `NaN`, `Infinity`, notação científica, valor enorme, 4+ casas decimais,
objeto/array, e retirar mais do que existe → **HTTP 400 + aviso**, e o stock **não** muda.
Testes: U `quantity: rejeita valores inválidos`, A `CASO-LIMITE…` (2), I `CASO-LIMITE…`, e na interface o aviso
aparece em vermelho no próprio formulário. Também: vendido + sobras > comprado (sazonais), data de venda futura.

## Segurança (extra, apoia o foco do protótipo)

Permissões por perfil (A, I) · bloqueio após 5 falhas e desbloqueio (I) · não revela se o utilizador existe (A) ·
hashes nunca saem da API (A, I) · SQL injection (A, I) · 20 saídas simultâneas nunca deixam stock negativo (I) ·
auditoria regista as ações (I) · os dois modos de utilizadores (A, `comparacao-modos-utilizadores.txt`).

## Resultados obtidos até agora

- `npm test`: **47/47** passam (`evidencias/execucao-inicial/testes-unitarios-e-api.txt`).
- `npm run test:e2e`: **12/12** passam, repetido 4 vezes seguidas (`testes-integracao.txt`).
- **Ambiente dessas execuções:** MariaDB 10.11 (não MySQL 8) e backend a correr diretamente com Node, **sem Docker**
  (o ambiente de desenvolvimento não tinha Docker). Os scripts `teste-falha-bd.sh` e `teste-backup-restore.sh` e o
  `docker-compose.yml` ainda **não foram executados** — corra-os no seu computador e guarde as evidências que geram.

## Checklist de compras, chaves de API, acesso remoto e contrato (acrescentado)

| Caso | Tipo | Esperado | Onde está a evidência |
|---|---|---|---|
| Compra confirmada entra no stock | normal | movimento "entrada", stock = antes + comprado, auditoria | `backend/test/purchases.test.js` |
| Mesmo `op_id` reenviado depois de uma falha | falha / recuperação | resposta `duplicate`, nenhum movimento novo | `purchases.test.js` |
| Base de dados em baixo ao confirmar | falha | 503; o telemóvel mantém a fila | `purchases.test.js`, `frontend/test/offlineQueue.test.js` |
| Quantidade negativa, lote vazio ou com 101 itens | limite | 400 | `purchases.test.js` |
| Chave de API fora do âmbito, revogada ou com conta desativada | segurança | 403 / 401 | `backend/test/apikeys.test.js` |
| Chave de API nunca guardada em claro | segurança | na BD só o hash | `apikeys.test.js` |
| Telemóvel com Tailscale abre `https://….ts.net` | normal | sem aviso de certificado; PWA instala | manual (README, "Acesso de fora do café") |
| Telemóvel sem Tailscale (ou no Wi-Fi do café) tenta `http://IP-do-PC:8080` | segurança | não liga (porta só em localhost) | manual |
| Dispositivo removido na consola do Tailscale | segurança | deixa de chegar à aplicação | manual |
| Contrato OpenAPI válido e coerente com as rotas | normal | cada caminho existe; os protegidos dão 401 sem credenciais | `backend/test/openapi.test.js` |
| Fila offline sobrevive a recarregar e a armazenamento corrompido | recuperação | fila intacta / sem erros | `frontend/test/offlineQueue.test.js` |

Executar: `cd backend && npm test` e `cd frontend && npm test`.

