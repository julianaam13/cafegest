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

No Windows também pode fazer duplo clique em **`iniciar.bat`**: arranca o Docker, espera que a aplicação esteja pronta e escreve no fim *"CafeGest pronto: abra http://localhost:8080"* (o mesmo aviso aparece em `docker compose logs backend`).

Abra **http://localhost:8080**. É só neste computador (a porta não fica exposta à rede) e, como `localhost` é considerado seguro pelos navegadores, **não há aviso de certificado**. Para os telemóveis, ver [Acesso de fora do café (Tailscale)](#acesso-de-fora-do-café-tailscale). O primeiro arranque cria as tabelas e os dados de demonstração.

| Utilizador | Palavra-passe | Perfil |
|---|---|---|
| `gerente` | `gerente123` | gerente (tudo) |
| `stock` | `stock123` | gestor de stock (compras no supermercado, stock, plano só para ver) |

As palavras-passe vêm do `.env` (`GERENTE_PASSWORD`, `STOCK_PASSWORD`). Com `SEED_DEMO=true`, são repostas a cada arranque, por isso mudar o `.env` e fazer `docker compose up -d` basta (também desbloqueia a conta).

Parar: `docker compose down` (os dados ficam guardados). Apagar tudo, incluindo dados: `docker compose down -v`.

### Contas

Só existem duas contas: o **gerente** e o **gestor de stock**. Não há criação de contas nem modo alternável
(ver a decisão em [docs/comparacao-utilizadores.md](docs/comparacao-utilizadores.md)). Bases de dados antigas
são migradas sozinhas no arranque: a conta partilhada passa a `stock` e as contas individuais são removidas.

| | Gerente | Gestor de stock |
|---|---|---|
| Início | hoje, ajustar doses, stock baixo, por encomendar, a chegar | compras por fazer, stock baixo (compras), hoje |
| Checklist de compras | sim | sim (também sem login neste telemóvel, ver abaixo) |
| Stock: ver quantidades e custo médio | sim | sim |
| Stock: entradas, saídas, perdas | todos os produtos | todos os produtos |
| Stock: criar, editar, apagar e corrigir o último preço | todos | só os de compra (supermercado / sem fornecedor); os de encomenda são do gerente |
| Planeamento e Receitas | ver e editar o plano; receitas | só ver o plano (com as quantidades de cada prato); sem receitas |
| Compras e Encomendas | os dois separadores; pede compras | só a lista de compras |
| Encomendas, fornecedores, vendas, estatísticas, épocas festivas, administração | sim | não (o menu não aparece e a API responde 403) |

### Assistente (sem IA)

Em **Assistente** há um guia que faz uma pergunta de cada vez, com botões, para quem não sabe onde está cada coisa:
receitas (ver, criar ou editar pelo nome), plano da semana (acrescentar, mudar doses, trocar, mudar de dia, remover,
copiar a semana anterior), produtos (ver, criar, editar, entradas/saídas), fornecedores, encomendas (criar, "já encomendei",
"chegou" com preço) e "o que precisa de atenção". Cada pessoa só vê o que o seu perfil permite. Mostra um resumo e
só grava quando se confirma. Não usa inteligência artificial: as receitas são as do café (quem cozinha sabe-as) e
a app só faz as contas (doses, stock, compras, custos). Ao escrever um ingrediente sugere a quantidade média por dose
que o café já usa noutros pratos.

### Receitas e plano semanal

- **Quantidades para N doses**: escrevem-se as quantidades para o número de doses que se quiser (ex.: 2,5 kg para 10);
  a app guarda por dose (0,25 kg) e ajusta a qualquer número de doses. Aceita g/ml nos produtos em kg/l.
- **Servir em (opcional)**: ao criar uma receita escolhem-se logo os dias (esta semana, a próxima ou outra data), com as
  mesmas doses ou doses diferentes por dia.
- **Prato repetido no mesmo dia**: ao acrescentar um prato que já lá está, pergunta se soma as doses, substitui ou escolhe
  outro dia. Ao **copiar a semana anterior** para uma semana que já tem pratos, pergunta se os mantém ou substitui tudo.
- **Dias que já passaram** só se veem: não se acrescentam nem mudam pratos (a página e a API recusam).
- **Versões das receitas**: ao mudar os ingredientes escolhe-se a partir de quando valem (hoje ou outra data) e vê-se o
  impacto (dias do plano afetados, o que muda na lista de compras, custo por dose). Os dias anteriores continuam com a
  receita antiga, por isso o histórico não muda. O stock não é tocado.
- Se o plano for alterado noutro separador enquanto se edita, ao guardar a página avisa e pede para recarregar.
- **Ajustar doses pelas vendas**: no Início (só o gerente) e no assistente aparecem os pratos planeados cujas doses não
  batem com as vendas do mesmo dia da semana nas últimas 4 semanas (pelo menos 2 registos em Vendas → Pratos).
  Sugere diminuir se vende 80% ou menos do planeado, e aumentar se vende tudo ou esgotou. É só uma sugestão: aplica-se
  com um clique no assistente.

### Checklist de compras (também sem ligação)

Em **Checklist de compras** o gestor de stock vê a lista da semana, marca o que comprou (pode corrigir a quantidade e,
se quiser, indicar o preço) e carrega em **Confirmar compras**: o que foi comprado entra no stock e sai da lista; o que
ficou por comprar continua lá.

- **Sem ligação ao servidor** (na loja, fora do Wi-Fi do café): a última lista fica guardada no telemóvel, as compras
  confirmadas ficam numa fila no telemóvel e **sincronizam sozinhas** quando houver ligação (ou em *Sincronizar agora*).
- **Sem duplicados:** cada compra leva um identificador próprio. Se o envio for repetido depois de uma falha, o servidor
  reconhece-o e não soma outra vez ao stock.
- **Para abrir a aplicação sem ligação**, o telemóvel tem de a ter aberto antes (e instalada: *Adicionar ao ecrã principal*)
  e o endereço tem de ser **HTTPS de confiança**: os navegadores só deixam guardar a aplicação assim. O endereço
  `https://….ts.net` do Tailscale já é (ver a secção seguinte). Em `http://localhost` (neste computador) também funciona.
- **Checklist sem login neste telemóvel** (só o gestor de stock): com a sessão iniciada, no fundo da Checklist, *Usar a
  checklist neste telemóvel sem login*. A partir daí, ao abrir a app sem sessão (mesmo sem rede) abre logo na Checklist,
  com a última lista guardada; o botão **Entrar** leva ao login para o resto da app. Só dá acesso à checklist (ver a lista,
  registar compras); vale 30 dias (`SESSION_DAYS_STOCK` no `.env`, 0 desliga); no servidor fica só o hash; podem ser
  vários telemóveis. O gerente vê e termina cada um em **Administração → Checklist em telemóveis**: no próximo contacto
  com o servidor o telemóvel apaga o acesso e a lista guardada (com a app aberta confirma a cada 30 s, ao voltar à app e logo
  que volta a rede). Sem falar com o servidor há **mais de 12 horas** (sem rede / sem Tailscale), a checklist deixa de abrir
  até haver ligação. *Desativar neste telemóvel* funciona mesmo sem rede. As compras feitas na checklist sem login levam o identificador do telemóvel: se o acesso tiver sido terminado, **não entram** (nem se alguém iniciar sessão com a palavra-passe e as reenviar) e o telemóvel avisa quais não foram registadas. Mudar ou repor a palavra-passe do stock também termina todos.
- **Preço fora do normal** (ver *Compras, encomendas e preços*): a checklist avisa logo, mesmo sem rede (leva o último
  preço de cada produto). Recusado → corrigir na linha; fora do normal → **Está certo** / **Corrigir**. Se o servidor ainda
  assim o estranhar ao sincronizar, a compra não entra no stock e aparece em **Preços para rever**.

### Acesso de fora do café (Tailscale)

Para usar o CafeGest no telemóvel, no café ou fora (por exemplo na loja, com dados móveis), usa-se o **Tailscale**: uma
rede privada (VPN, sobre WireGuard) entre o PC do café e os telemóveis autorizados. O servidor **não fica exposto à
Internet**: não se abrem portas no router, e só os dispositivos que o gerente aprovou chegam à aplicação. O plano
gratuito chega para um café (confirme as condições atuais em tailscale.com).

1. Criar uma conta em tailscale.com. Na consola de administração, em **DNS**, ligar o **MagicDNS** e os **HTTPS Certificates**.
2. No PC do café (onde corre o Docker): instalar o Tailscale e entrar com essa conta.
3. Ainda no PC, num terminal: `tailscale serve --bg http://127.0.0.1:8080`. O comando mostra o endereço, do tipo
   `https://nome-do-pc.nome-da-rede.ts.net`, com **certificado válido** (sem avisos). Fica ativo mesmo depois de reiniciar.
   Para desligar: `tailscale serve reset`. Para ver o estado: `tailscale serve status`.
4. Em cada telemóvel: instalar a app Tailscale, entrar (com a mesma conta ou por convite) e deixar ligada.
5. No telemóvel, abrir o endereço `https://….ts.net`, entrar no CafeGest e *Adicionar ao ecrã principal*.

**Não use `tailscale funnel`**: isso publicava a aplicação na Internet para qualquer pessoa. Para tirar o acesso a um
telemóvel perdido: consola do Tailscale → *Machines* → remover o dispositivo (e mudar a palavra-passe da conta CafeGest).
A porta 8080 continua só em `localhost`: quem está no Wi-Fi do café sem Tailscale não chega à aplicação.

### API e contrato (OpenAPI)

O contrato da API está em [docs/openapi.yaml](docs/openapi.yaml) (OpenAPI 3.0, desenhado primeiro) com a
autenticação por sessão (Bearer JWT). O teste `backend/test/openapi.test.js` confirma que o
documento é válido, que cada caminho descrito existe e que os protegidos recusam pedidos sem credenciais.

## Compras, encomendas e preços

- **Fornecedores**: *por encomenda* (o gerente encomenda) ou *no supermercado* (vai-se à loja; aparece na checklist). Os de encomenda entregam **uma vez por semana** (o fornecedor passa à sexta e entrega à segunda) ou **todos os dias** (pão, bolos, salgados, fruta). Produtos sem fornecedor contam como supermercado. Os dias de entrega escolhem-se com um clique e o horário pode ser igual todos os dias ou **diferente por dia** (no cartão, os dias seguidos com o mesmo horário juntam-se: "Seg a Sex 07:00-09:00 · Sáb 08:00-10:00").
- **Às 9h** de cada dia sai do stock o que o plano desse dia usa (as doses planeadas, vendam-se ou não). Se o servidor estiver desligado às 9h, sai quando voltar a ligar. Os movimentos ficam como "Plano de dd/mm".
- **Lista de compras** (supermercado) = o que o plano ainda gasta **de hoje até ao fim da semana** − stock − o que já está encomendado. Ao sábado à tarde e ao domingo vai até ao próximo dia com plano. Não há mínimos.
- **Produtos por nível** (sal, salsa…): em "pouco"/"acabou" entram na lista sem quantidade. O stock vê "Por definir pelo gerente"; o gerente vê "! falta a quantidade" a laranja, carrega em **+**, escreve quanto e fica um pedido.
- **Pedido do gerente**: compra-se mesmo que haja stock (uma só linha por produto; menu ⋯ *Editar pedido* / *Tirar pedido*; nota até 40 caracteres). Vai **sempre para o Supermercado** na checklist — também num produto de encomenda que acabou a meio da semana.
- **Encomendas** (gerente), num só sítio:
  - **Por encomendar**, por fornecedor (cada fornecedor abre e fecha): as encomendas criadas à mão e as **sugestões** da app. A encomenda de sexta chega na segunda e tem de durar até ao domingo seguinte, por isso conta-se **o que vai haver no dia da entrega** (o stock gasta-se até lá) e pede-se o que falta para essa semana: produtos do plano pelo plano; bebidas, gelados, chocolates e afins pelas **vendas das últimas 4 semanas**. O ⓘ explica de onde vem cada número. *Já encomendei* passa tudo para "A chegar".
  - **A chegar**, por fornecedor: encomendas feitas (*Chegou* pede o preço) e as **entregas diárias** de hoje (*Chegou* / *Chegou tudo*; no ⋯, *Não chegou*).
  - **Entregas diárias combinadas**: o que cada fornecedor traz todos os dias (quantidade por dia e **preço**). Combinam-se em *+ Nova encomenda* → *Todos os dias*; no ⋯, *Mudar o combinado* e *Parar*. Ao chegar, entra no stock com o preço combinado (conta no custo médio e no gasto por fornecedor).
  - **Embalagens**: encomenda-se à embalagem (ex.: 20 grades = 480 un); o stock e as vendas contam unidades. A embalagem é do produto (opcional; vazio = encomenda-se à unidade / ao kg).
  - **Nota** das encomendas criadas à mão (ex.: "Para as tostas"): aparece no Início e muda-se no ⋯ (*Editar nota*). Se já houver uma encomenda aberta do mesmo produto, a *Nova encomenda* avisa e pede só a quantidade a mais.
  - **Histórico**: encomendas recebidas / canceladas e as entregas diárias (chegou / não chegou).
- **Stock baixo** (Início) = urgente: o que não chega para hoje e amanhã segundo o plano (a contar com o que já vem a caminho), bebidas e afins que **acabam antes da próxima entrega** (segunda; ex.: "acaba ~qui · entrega seg") e produtos por nível em "pouco"/"acabou". A seta destes produtos deixa escolher *Comprar no supermercado* (pedido do gerente com o que falta até à entrega) ou *Ver encomenda*; por baixo do nome aparece o estado ("na lista · 94 un", "encomendado · 168 un"). As entregas diárias não contam (chegam todos os dias).
- **Quantidades**: tudo o que se pesa está em kg / g / l (alface, couve, pão de forma…); pão, broas, bebidas, bolos e chocolates à unidade. Abaixo de 1 kg / 1 l mostram-se em g / ml.
- **Preços fora do normal** (checklist e receção de encomendas), comparados com o **último preço** pago (ou o custo médio, se ainda não há preços):
  - **recusado** (corrigir): 100 € ou mais por unidade, ou 3 vezes o último preço, ou um terço ou menos;
  - **pede confirmação** (*Está certo* / *Corrigir*): mais de 50% acima do último preço, metade ou menos, ou total da linha de 500 € ou mais;
  - quando confirmado, **entra sempre no stock e no custo médio**; recusado ou por confirmar, não entra nada. Na receção de encomendas o aviso aparece dentro da janela, junto ao botão.
  Limites em `backend/src/lib/pricing.js` (e iguais em `frontend/src/lib/priceCheck.js`, para avisar sem rede). Um engano corrige-se em Stock → ⋯ → Corrigir último preço.
- **Vendas** (ligadas ao stock): *Recebido* (o que chegou nesse dia: encomendas, entregas diárias, compras; as correções de vendas não contam) e *Disponível* (o que há) são automáticos; *Vendidos* e *Dispensados* (o que se deitou fora; só nos produtos de entrega diária) saem do stock ao guardar cada linha. Os **artigos feitos no café** (tosta mista, torrada, sandes) não têm stock: cada venda gasta os ingredientes (ex.: tosta mista = 2 fatias de pão de forma, fiambre, queijo, manteiga); criam-se, editam-se e apagam-se em *Artigos feitos no café*. No separador **Pratos** aparecem só os pratos do plano desse dia (Pratos, Sopas e Extras — arroz, batata frita, salada), cada um com o seu *Guardar*; *Mostrar todos* deixa registar outro.
- **Início**: Gerente — **Hoje** à esquerda (do tamanho do que tem; cresce ao abrir um prato) e, à direita, **Ajustar doses** | **Stock baixo** e, por baixo, **Por encomendar | A chegar** (este por fornecedor). Gestor de stock — **Hoje | Stock baixo | Compras por fazer**. Os blocos de uma fila têm a mesma altura (ao abrir um prato só o *Hoje* cresce) e *Ver todos* quando não cabe.
- **Receitas**: nome · custo por dose · preço · margem (prato do dia: 6 €, com sopa incluída; sopa sozinha: 1,50 €). Os acompanhamentos de todos os dias (arroz, batata frita, salada) têm a **quantidade gasta por dia**, sem doses. Editar uma receita que não está no plano guarda logo (não pergunta a partir de quando).
- **Plano da semana em agenda** (Pratos / Sopas / Todos os dias). *Editar plano* abre os campos.
- **Dados de demonstração**: catálogo de um café com fornecedores por marca (simulados), bebidas com o tamanho no nome (ex.: "Super Bock 33 cl", grade de 24, ~20 grades por semana), fruta, épocas festivas da pastelaria (bolo-rei, bolo-rei de chocolate, torta de noz, pão de ló, bolo de bolacha…), 60 dias de vendas e o plano semanal do café. Acompanhamentos por dia: arroz 2 kg, batata frita 3 kg, salada 1 kg de alface + 1 kg de tomate + 0,3 kg de cebola; panados (prato do dia alternativo) ~2 kg por dia. Para recriar os dados: `docker compose down -v && docker compose up -d --build`.

## O que o protótipo faz (percurso de demonstração)

1. **Iniciar sessão** — permissões por perfil.
2. **Stock** — produtos, entradas/saídas/perdas, stock baixo pelo plano e pelas vendas, embalagens e entregas diárias, histórico de movimentos.
3. **Planeamento e Receitas** — receitas com ingredientes (para as doses do plano), plano semanal em agenda.
4. **Compras e Encomendas** — lista de compras automática do supermercado (de hoje até ao fim da semana, com pedidos do gerente) e encomendas: sugestões calculadas (plano e vendas), "Já encomendei", "Chegou" e entregas diárias (o stock atualiza-se).
5. **Vendas** — registo diário ligado ao stock (vendidos e dispensados saem do stock, com *Guardar* por linha); **estatísticas** em 3 separadores: Vendas (mais/menos vendidos, esgotam, dispensam-se, evolução), Pratos (vendidos e lucro, com pesquisa) e Custos (consumo por semana, custo médio e gasto por fornecedor, com pesquisa).
6. **Épocas festivas** — um cartão por produto (com fornecedor) e o histórico numa linha, o porquê no ⓘ; *Novo produto* (fica também no stock); marcar e **Criar encomendas** cria-as; os já encomendados ficam a cinzento. As sobras calculam-se (comprado − vendido).
7. **Administração** (gerente) — contas (repor palavra-passe, desbloquear) e registo de auditoria.
8. **Assistente** — guia passo a passo (receitas e plano, produtos, encomendas, resumo do dia), sem IA.
9. Extras: fornecedores, lista de compras em PDF e texto para WhatsApp, pesquisa na checklist, stock por nível (sal, açúcar…), ecrãs adaptados ao telemóvel, modo escuro automático.

## Testes e evidências

```bash
cd backend && npm install
npm test                                              # 115 testes: regras de negócio, validação, API, permissões, falha da BD
E2E_URL=http://localhost:8080/api npm run test:e2e    # 12 testes contra a aplicação REAL (com o Docker a correr)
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

## Não consigo entrar (login)

Corra `./scripts/verificar-login.sh`. Mostra se as contas `gerente` e `stock` existem, se estão ativas ou bloqueadas e se a
palavra-passe do `.env` confere com a base de dados. As palavras-passe vêm do `.env` (`GERENTE_PASSWORD=gerente123`,
`STOCK_PASSWORD=stock123`); com `SEED_DEMO=true` são repostas a cada arranque, por isso basta editar o `.env` e correr
`docker compose up -d --build`. Atenção: se já tinha um `.env` seu, o ficheiro novo não o substitui, confirme os valores lá.
Depois de 5 palavras-passe erradas a conta fica bloqueada **1 minuto** (`LOCK_MINUTES` no `.env`).

## Custos, lucro e pratos

- **Custo médio** de cada ingrediente: Stock, Editar produto (€ por unidade). Ao marcar uma encomenda como *Chegou* pode indicar
  o preço pago; o custo passa a ser a média ponderada pelas quantidades (só o gerente vê custos).
- **Receitas**: preço de venda e estimativa de pratos por semana. A tabela mostra custo por dose e margem.
- **Vendas, separador Pratos**: registar os pratos vendidos por dia. Com isso, Estatísticas mostra o **lucro por prato**
  (pratos vendidos x preço, menos o custo dos ingredientes desses pratos) e o gasto por fornecedor.
- **Ingredientes por semana** (Receitas): usa a média dos pratos vendidos nas últimas 4 semanas; enquanto não houver vendas
  registadas, usa a estimativa de pratos por semana. Compara com o stock e mostra o que falta.
- Os ingredientes gastos nos pratos **não são abatidos automaticamente ao stock**: os cálculos de lucro e consumo são teóricos
  (pratos vendidos x quantidade da receita). As saídas de stock continuam a ser registadas à mão.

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

Ver [docs/limitacoes-e-proximos-passos.md](docs/limitacoes-e-proximos-passos.md). Em resumo: os telemóveis precisam do Tailscale
(ver docs/seguranca-e-redes.md), sem rede só funciona a checklist de compras, e as funcionalidades extra (comparação de preços
entre supermercados, jornais/revistas VASP, tarefas e calendário) ainda não estão implementadas.

Os dados, nomes de fornecedores e palavras-passe do `.env.example` são **fictícios e só para demonstração**.
