# CafeGest — gestão integrada para cafés

Protótipo da disciplina de **Redes e Segurança (TAC)**. Aplicação Web para gerir stock, planear refeições,
gerar listas de compras, acompanhar vendas/sobras e decidir encomendas de épocas festivas.

**Stack:** React (Vite) · Node.js + Express · MySQL 8 · Docker Compose · nginx.

## Como correr (Docker Compose)

Requisitos: Docker Desktop (ou Docker + Compose).

```bash
cp .env.example .env        # Windows PowerShell: copy .env.example .env
docker compose up -d --build
```

Abra **https://localhost:8443** (a porta 8080 só redireciona). Na primeira vez o navegador avisa do certificado: ver [Aviso de segurança no navegador](#aviso-de-segurança-no-navegador-https). O primeiro arranque cria as tabelas e os dados de demonstração.

| Utilizador | Palavra-passe | Perfil |
|---|---|---|
| `gerente` | `gerente123` | gerente (tudo) |
| `stock` | `stock123` | gestor de stock (stock, compras, vendas) |

As palavras-passe vêm do `.env` (`GERENTE_PASSWORD`, `STOCK_PASSWORD`). Com `SEED_DEMO=true`, são repostas a cada arranque, por isso mudar o `.env` e fazer `docker compose up -d` basta (também desbloqueia a conta).

Parar: `docker compose down` (os dados ficam guardados). Apagar tudo, incluindo dados: `docker compose down -v`.

### Contas

Só existem duas contas: o **gerente** e o **gestor de stock**. Não há criação de contas nem modo alternável
(ver a decisão em [docs/comparacao-utilizadores.md](docs/comparacao-utilizadores.md)). Bases de dados antigas
são migradas sozinhas no arranque: a conta partilhada passa a `stock` e as contas individuais são removidas.

### Assistente com IA (opcional)

Em **✨ Assistente** há um guia passo a passo para criar receitas, produtos e encomendas. Para receitas,
propõe os ingredientes por dose (ingrediente · quantidade · unidade) e o utilizador revê antes de guardar.
Funciona sem IA, com uma pequena base local de pratos. Para usar IA, ponha `ANTHROPIC_API_KEY` no `.env`
(só o nome do prato sai do servidor). O `backend` já tem saída para a Internet através da `frontend_net`;
a `backend_net` continua interna (a BD não tem saída).

## O que o protótipo faz (percurso de demonstração)

1. **Iniciar sessão** — permissões por perfil.
2. **Stock** — produtos, entradas/saídas/perdas, mínimos com alerta, validades, histórico de movimentos.
3. **Planeamento** — receitas com ingredientes, plano semanal, comparação com o stock e **lista de compras automática**.
4. **Encomendas** — o gerente decide as quantidades; o responsável pelas compras contacta o fornecedor e marca "encomendado" / "chegou" (o stock atualiza-se).
5. **Vendas** — registo diário de vendidos e sobras; **estatísticas** (mais/menos vendidos, esgotados, sobras em excesso, tendência, dia da semana).
6. **Épocas festivas** — comprado/vendido/sobras por ano, comparação entre anos e **quantidade sugerida** para o ano seguinte.
7. **Administração** (gerente) — contas (repor palavra-passe, desbloquear) e registo de auditoria.
8. **Assistente** — guia passo a passo (receitas com sugestão de ingredientes, produtos, encomendas, resumo do dia).
9. Extras: fornecedores, exportação para Excel (CSV), lista de compras em PDF e texto para WhatsApp, stock por nível (sal, açúcar…), ecrãs adaptados ao telemóvel, modo escuro automático.

## Testes e evidências

```bash
cd backend && npm install
npm test                                              # 64 testes: regras de negócio, validação, API, permissões, falha da BD
NODE_TLS_REJECT_UNAUTHORIZED=0 E2E_URL=https://localhost:8443/api npm run test:e2e    # 12 testes contra a aplicação REAL (com o Docker a correr)
./scripts/teste-falha-bd.sh                           # para o MySQL, observa a reação e a recuperação
./scripts/teste-backup-restore.sh                     # cópia -> perda de dados simulada -> restauro
```

Os scripts guardam o resultado em `evidencias/`. Os logs da aplicação (JSON, um evento por linha) ficam no
volume `app_logs`: `docker compose logs backend` ou `docker compose exec backend cat /app/logs/app.log`.
A pasta `evidencias/execucao-inicial/` tem o resultado das execuções feitas durante o desenvolvimento.

Mapeamento com o formulário (ponto 7) em [docs/plano-de-testes.md](docs/plano-de-testes.md).

## Cópias de segurança

- Automáticas: o serviço `backup` faz uma cópia no arranque e depois a cada `BACKUP_INTERVAL_HOURS` (24 h), guarda as últimas `BACKUP_KEEP` (14) em `./backups`.
- Manual: `./scripts/backup.sh`
- Restauro: `./scripts/restore.sh backups/cafegest-AAAAMMDD-HHMMSS.sql.gz`

## Aviso de segurança no navegador (HTTPS)

O CafeGest cria sozinho uma pequena **autoridade certificadora local** e um certificado assinado por ela. O navegador
não a conhece, por isso mostra o aviso até a importar **uma só vez**:

1. Abra **https://localhost:8443/cafegest-ca.crt** (aceite o aviso desta vez) para descarregar `cafegest-ca.crt`.
2. **Firefox**: Definições → Privacidade e Segurança → *Ver certificados…* → separador *Autoridades* → *Importar…* →
   escolher o ficheiro → marcar *Confiar nesta CA para identificar sites*.
3. **Chrome / Edge** (Windows): duplo clique no ficheiro → *Instalar certificado* → *Computador local* → *Colocar todos os
   certificados no seguinte arquivo* → **Autoridades de Certificação de Raiz Fidedignas**.
4. Feche e abra o navegador. O aviso desaparece e o cadeado fica normal.

Se já tinha corrido uma versão antiga, o volume `certs` ainda tem o certificado autoassinado antigo. Para o trocar:
`docker compose down`, `docker volume rm cafegest_certs`, `docker compose up -d --build` (não apaga a base de dados).
O certificado do servidor renova-se sozinho quando faltarem menos de 30 dias; a CA dura 10 anos, por isso não é preciso importar outra vez.

## Alterações que não aparecem logo

Com `docker compose up -d --build` o frontend é compilado e fica estático: cada alteração ao código pede um novo build,
e o navegador pode mostrar a versão antiga (agora o `index.html` já não fica em cache; use Ctrl+F5 uma vez).
Para ver alterações **na hora** enquanto programa, use o modo desenvolvimento:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
# abrir http://localhost:5173  (frontend recarrega sozinho; o backend reinicia ao gravar)
```

## Resolução de problemas

**O backend fica `unhealthy` / "dependency failed to start"**: o backend não está a chegar à base de dados. Veja o motivo:

```bash
docker compose ps
docker compose logs backend      # procure a linha "db_wait": mostra o código do erro e uma sugestão
docker compose logs db
```

| Sinal no log | Causa provável | O que fazer |
|---|---|---|
| `ER_ACCESS_DENIED_ERROR` | Já existia um volume de dados (de uma execução anterior) criado com **outras palavras-passe**; mudar o `.env` não as altera | Repor no `.env` as palavras-passe antigas, **ou** recomeçar do zero com `docker compose down -v` (apaga os dados) e `docker compose up -d --build` |
| `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` | O MySQL 8 usa `caching_sha2_password` e a ligação sem TLS precisa de `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` (já é o valor por omissão nesta versão) | Atualizar para a versão mais recente e `docker compose up -d --build`. **Não** é preciso apagar o volume |
| `ECONNREFUSED` / `ENOTFOUND` | O MySQL ainda está a arrancar ou parou | Esperar um pouco; `docker compose logs db` |
| `ER_BAD_DB_ERROR` | `DB_NAME` diferente do usado ao criar o volume | Igual à primeira linha |
| `Utilizador ou palavra-passe incorretos` | Volume antigo com outras palavras-passe | Reiniciar com `docker compose up -d` (repõe as do `.env` se `SEED_DEMO=true`) |
| `seed_failed` | O esquema só é carregado quando o volume é criado | `docker compose down -v` e arrancar de novo |

Depois de alterar o `.env` ou o código: `docker compose up -d --build`.
Nota: `/api/live` diz se o processo está vivo (usado pelo Docker); `/api/health` confirma também a base de dados.

## Desenvolvimento sem Docker (opcional)

Precisa de Node 20+ e de um MySQL 8 local com a base `cafegest` (carregue `db/schema.sql`).

```bash
cd backend  && npm install && DB_HOST=localhost DB_PASSWORD=... JWT_SECRET=... SEED_DEMO=true npm start   # porta 3000
cd frontend && npm install && npm run dev                                                                 # porta 5173, com proxy para /api
```

## Estrutura

```
backend/src/     app.js, server.js, config.js, db.js, seed.js, permissions.js
  lib/           logic.js (regras puras), validate.js (validação), stock.js, audit.js, errors.js
  middleware/    auth.js (JWT), errorHandler.js (503 se a BD falhar)
  routes/        auth, users, products, suppliers, recipes, plans, orders, sales, seasonal
backend/test/        testes unitários e de API (BD simulada)
backend/test-e2e/    testes de integração contra a aplicação real
frontend/src/    pages/ (um ficheiro por ecrã), api.js, auth.jsx, ui.jsx, styles.css
db/schema.sql    esquema MySQL
scripts/         backup, restauro e testes de falha
docs/            segurança e redes (com diagrama), comparação de utilizadores, plano de testes, limitações
```

## Limitações conhecidas

Ver [docs/limitacoes-e-proximos-passos.md](docs/limitacoes-e-proximos-passos.md). Em resumo: o HTTPS usa certificado autoassinado
(ver docs/seguranca-e-redes.md), não há modo offline, e as funcionalidades extra (comparação de preços
entre supermercados, jornais/revistas VASP, tarefas e calendário) ainda não estão implementadas.

Os dados, nomes de fornecedores e palavras-passe do `.env.example` são **fictícios e só para demonstração**.
