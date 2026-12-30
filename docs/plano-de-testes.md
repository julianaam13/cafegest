# Plano de testes

Resultados guardados em `evidencias/`. Tipos de teste: **U** unitário (regras puras), **A** API com BD simulada
(`npm test`), **I** integração com a aplicação e a base de dados reais (`npm run test:e2e`), **S** script de sistema.
Nas tabelas das rondas, **E2E** (`fase3` a `fase7`) é o percurso no browser automatizado (Playwright) feito durante o
desenvolvimento, como gerente e como gestor de stock, no PC e com o ecrã de um telemóvel.

## Caso normal — "registo e atualização do stock"

| Verificação | Teste |
|---|---|
| Entrada e saída atualizam a quantidade; ficam no histórico com o utilizador | I `stock: entrada e saída…` |
| Aceita vírgula decimal (`2,5`) | A `quantidade válida com vírgula…` |
| Lista de compras = o que o plano ainda gasta − stock − já encomendado (sem mínimo) | U `lista de compras: …`, I `planeamento…` |
| Encomenda recebida entra no stock | I `encomendas: só o gerente encomenda e recebe; o stock entra…` |
| Vendas/sobras e estatísticas | I `vendas e estatísticas…`, U `estatísticas: …` |
| Comparação sazonal e sugestão de quantidade | U `sazonal: …` (5), I `épocas festivas: …` |

## Caso de falha — "indisponibilidade da base de dados MySQL"

| Verificação | Teste |
|---|---|
| Com a BD em baixo a API devolve **503** com mensagem clara e `Retry-After`; não rebenta | A `FALHA da BD…`, S `scripts/teste-falha-bd.sh` |
| Recupera sozinha quando a BD volta | A (mesmo teste), S (mesmo script) |
| Recuperar dados a partir de cópia após perda | S `scripts/teste-backup-restore.sh` |
| Evidência | `evidencias/falha-bd-e-restauro.txt` |

## Caso-limite — "quantidades inválidas"

Negativa, zero, texto, vazio, `null`, `NaN`, `Infinity`, notação científica, valor enorme, 4+ casas decimais,
objeto/array, e retirar mais do que existe → **HTTP 400 + aviso**, e o stock **não** muda.
Testes: U `quantity: rejeita valores inválidos`, A `CASO-LIMITE…` (2), I `CASO-LIMITE…`, e na interface o aviso
aparece em vermelho no próprio formulário. Também: vendido + sobras > comprado (sazonais), data de venda futura.

## Segurança (extra, apoia o foco do protótipo)

Permissões por perfil (A, I) · bloqueio após 5 falhas e desbloqueio (I) · não revela se o utilizador existe (A) ·
hashes nunca saem da API (A, I) · SQL injection (A, I) · 20 saídas simultâneas nunca deixam stock negativo (I) ·
auditoria regista as ações (I).

## Resultados (última execução)

| Conjunto | Resultado | Evidência |
|---|---|---|
| Backend: `cd backend && npm test` | **123/123** | `evidencias/testes-backend.txt` |
| Frontend: `cd frontend && npm test` | **16/16** | `evidencias/testes-frontend.txt` |
| Integração: `npm run test:e2e` contra a aplicação real | **12/12** | `evidencias/testes-integracao.txt` |
| Falha da BD, recuperação e restauro de uma cópia | 503 com a BD parada, recupera sozinho, dados restaurados | `evidencias/falha-bd-e-restauro.txt` |
| Percurso no browser (E2E `fase7`, Playwright, no desenvolvimento) | **32/32** | os scripts não estão no repositório; o percurso vê-se no vídeo (`video_demo/`) |
| nmap e OWASP ZAP | ver a última tabela | `evidencias/nmap-*.txt`, `evidencias/zap-*.html` |

Os testes de integração e o teste de falha correram com MariaDB 10.11 e o backend a correr diretamente com Node
(sem Docker). O nmap e o ZAP correram com a aplicação completa em Docker Compose (MySQL 8), no PC de desenvolvimento.
Com Docker, `scripts/teste-falha-bd.sh` e `scripts/teste-backup-restore.sh` repetem o teste de falha e guardam o
resultado em `evidencias/`.

## Checklist de compras, acesso remoto e contrato (acrescentado)

| Caso | Tipo | Esperado | Onde está a evidência |
|---|---|---|---|
| Compra confirmada entra no stock | normal | movimento "entrada", stock = antes + comprado, auditoria | `backend/test/purchases.test.js` |
| Mesmo `op_id` reenviado depois de uma falha | falha / recuperação | resposta `duplicate`, nenhum movimento novo | `purchases.test.js` |
| Base de dados em baixo ao confirmar | falha | 503; o telemóvel mantém a fila | `purchases.test.js`, `frontend/test/offlineQueue.test.js` |
| Quantidade negativa, lote vazio ou com 101 itens | limite | 400 | `purchases.test.js` |
| Pedido com cabeçalho `X-API-Key` (as chaves de API foram retiradas) | segurança | 401 | `purchases.test.js` |
| Telemóvel com Tailscale abre `https://….ts.net` | normal | sem aviso de certificado; PWA instala | manual (README, "Acesso pelo telemóvel (Tailscale)") |
| Telemóvel sem Tailscale (ou no Wi-Fi do café) tenta `http://IP-do-PC:8080` | segurança | não liga (porta só em localhost) | manual |
| Dispositivo removido na consola do Tailscale | segurança | deixa de chegar à aplicação | manual |
| Contrato OpenAPI válido e coerente com as rotas | normal | cada caminho existe; os protegidos dão 401 sem credenciais | `backend/test/openapi.test.js` |

## Ronda 3: permissões do stock, preços, checklist sem login, plano em agenda

| Caso | Tipo | Esperado | Onde está a evidência |
|---|---|---|---|
| Stock tenta encomendas, vendas, fornecedores (escrita), estatísticas, épocas | segurança | 403; o menu não mostra essas páginas | `backend/test/stockrole.test.js`, E2E |
| Stock edita produto de encomenda / associa a fornecedor de encomenda | segurança | 403 "só o gerente" | `stockrole.test.js`, E2E |
| Stock regista perda num produto de encomenda | normal | aceite | `stockrole.test.js`, E2E |
| Alertas do stock | normal | só produtos de compra, sem encomendas | `stockrole.test.js` |
| Preço 800 €/kg | limite | recusado: "800,00 € por kg é demasiado alto. Corrija o valor que pagou." | `pricing.test.js`, `purchases.test.js`, `frontend/test/priceCheck.test.js` |
| Preço 3x / ⅓ do último | limite | recusado, nada gravado | `pricing.test.js`, `purchases.test.js`, E2E |
| Preço +30% / -30% do último, ou total ≥ 300 € | limite | pede "Está certo"; sem confirmar não entra no stock nem no custo | `purchases.test.js`, E2E |
| Preço confirmado | normal | entra no stock e no custo médio | `purchases.test.js`, E2E |
| Novo produto: custo 48 € numa água a 1 € | limite | recusado: "O custo (48,00 €) é mais do triplo do preço de venda (1,00 €)" | `forms-prices.test.js`, demo |
| Produto, artigo feito no café ou prato abaixo do custo | limite | pede "Está certo"; sem confirmar nada é gravado | `forms-prices.test.js`, demo |
| Preço de venda ≥ 100 € (produto ou prato) | limite | recusado | `forms-prices.test.js` |
| Preço combinado de entrega diária fora do normal | limite | as mesmas regras das compras (recusa / pede confirmação) | `consumption.test.js` |
| Artigo feito no café sem ingrediente suficiente | falha | "Torrada: falta Pão de forma fatiado (há 0,5 kg, são precisos 1,4 kg)"; nada sai do stock | demo |
| Mudar depressa de dia / época (respostas fora de ordem) | limite | mostra sempre o último dia / época escolhida (respostas antigas ignoradas) | demo |
| Servidor devolve compra por rever (telemóvel sem último preço) | falha | sai da fila, aparece em "Preços para rever" | `frontend/test/offlineQueue.test.js`, E2E |
| Ativar checklist sem login | normal | token só uma vez; na BD só o hash; gerente não pode ativar | `backend/test/device.test.js`, E2E |
| Fechar e abrir a app (com e sem rede) | normal | abre direto na checklist com "Entrar"; compras sem rede sincronizam | E2E |
| Token do telemóvel noutras rotas | segurança | 403 | `device.test.js`, E2E |
| Gerente termina o telemóvel | segurança | 401 no próximo contacto; a app apaga o token e as listas | `device.test.js`, E2E |
| Plano: agenda só de ver, 3 blocos; telemóvel um dia de cada vez | normal | sem campos até "Editar plano"; abre em hoje | E2E |
| Notificação de sucesso | normal | desaparece sozinha ao fim de ~5 s | E2E |
| Fila offline sobrevive a recarregar e a armazenamento corrompido | recuperação | fila intacta / sem erros | `frontend/test/offlineQueue.test.js` |

Executar: `cd backend && npm test` e `cd frontend && npm test`.


## Ronda 4: Compras e Encomendas, mínimo pela semana, Início, receitas para as doses do plano

| Caso | Tipo | Esperado | Onde está a evidência |
|---|---|---|---|
| Comprar/encomendar = plano da semana + mínimo extra − stock − encomendado | normal | quantidades certas; sem "quantidade habitual" | `backend/test/shopping.test.js`, `logic.test.js` |
| Produto por nível em "pouco"/"acabou" | normal | entra sem quantidade; quem compra escreve | `logic.test.js`, E2E (`fase4`) |
| Pedido do gerente para um produto que já está na lista | limite | uma só linha, com a quantidade e a nota do gerente | `shopping.test.js`, E2E |
| Pedir outra vez o mesmo produto | limite | atualiza o pedido (sem duplicados) | `shopping.test.js` |
| Pedido do gerente comprado na checklist | normal | o pedido fica feito e sai da lista | E2E |
| Stock pede compra / pede produto de encomenda | segurança | 403 / 400 | `shopping.test.js` |
| Encomenda ao supermercado | limite | 400 "acrescente-o à lista de compras" | `shopping.test.js`, E2E |
| Stock apaga produto de compra / de encomenda | segurança | 200 / 403 | `shopping.test.js`, E2E |
| Stock corrige o último preço de um produto de compra | normal | aceite, custo médio recalculado | `pricing.test.js` |
| Stock baixo = não chega para hoje e amanhã | normal | lista só com o urgente; mostra o que já está encomendado | `shopping.test.js`, E2E |
| Falta encomendar agrupado por fornecedor → Encomendar | normal | cria as encomendas "por fazer ao fornecedor" | E2E |
| Receita abre com as doses do plano; mudar doses mostra a diferença | normal | quantidades × doses, coluna Diferença | E2E |
| "Mudar o plano" para um dia que já tem o prato | limite | Substituir (por omissão) ou Manter; sem Somar | E2E |
| Copiar a semana anterior | normal | a semana fica com as mesmas doses | E2E |
| Pratos vendidos por dia servido / por semana (só semanas com vendas) | normal | médias certas | E2E |
| Vendas: vendido + sobras > disponível | limite | Recebido a laranja + uma linha de aviso | E2E |
| Abrir a app com o servidor sem responder (Tailscale sem Internet) | falha | a checklist aparece logo com a lista guardada (pedidos com limite de 10 s; páginas 4 s) | E2E |
| Acesso do telemóvel terminado | segurança | aviso "foi terminado" (não "sessão expirou") | E2E (`fase3`) |


## Ronda 6: sem mínimos nem validades, plano às 9h, encomendas num só sítio, vendas ligadas ao stock

| Caso | Tipo | Esperado | Onde está a evidência |
|---|---|---|---|
| Lista de compras de hoje até ao fim da semana; depois das 9h conta a partir de amanhã | normal | dias que já passaram não contam | `backend/test/shopping.test.js` |
| Sábado à tarde / domingo | limite | vai até ao próximo dia com plano (segunda) | `shopping.test.js` |
| Às 9h sai do stock o plano do dia; nunca fica negativo; só uma vez por dia | normal / limite | saídas "Plano de dd/mm" | `backend/test/consumption.test.js` |
| Servidor desligado às 9h | falha | ao ligar, faz os dias em falta | `consumption.test.js` |
| Sugestões de encomenda: plano até ao fim da semana seguinte; balcão pelas vendas, em embalagens inteiras | normal | quantidades certas (ex.: 30 grades) | `logic.test.js`, `shopping.test.js` |
| Stock baixo: plano hoje/amanhã (a contar com o que vem a caminho), < 2 dias de vendas, por nível | normal | entregas diárias não contam | `logic.test.js` |
| Pedido do gerente de um produto de encomenda | normal | vai para a checklist (supermercado) | `shopping.test.js`, `purchases.js` |
| "Já encomendei" / "Chegou" / "Chegou tudo" (entrega diária) | normal | estados e stock certos; entrega diária só uma vez por dia | E2E `fase6`, `consumption.test.js` |
| Chegou com preço absurdo | limite | erro dentro da janela, nada entra no stock | E2E `fase6` |
| Vendas: vendidos e dispensados saem do stock; corrigir só desconta a diferença | normal | stock certo | `api.test.js`, E2E `fase6` |
| Dispensados num produto que não é de entrega diária | limite | 400 | `api.test.js` |
| Tosta mista vendida | normal | sai 0,07 kg de pão de forma (e fiambre, queijo, manteiga) | E2E `fase6` |
| Épocas: sobras calculadas; vendido > comprado | limite | sobras = comprado − vendido; 400 | `api.test.js` |
| Épocas: novo produto e encomendado | normal | fica no stock a 0; cartão a cinzento | E2E `fase6` |
| Épocas: registo do ano atual (ex.: Ano Novo 2026 em dezembro de 2026) | limite | fica só nos Registos: não muda as sugestões nem cria cartão até ao ano seguinte | `forms-prices.test.js` |
| Épocas: registo de um ano seguinte (ex.: 2028 em 2026) | limite | recusado: "O ano não pode ser depois de 2026." (o campo também não deixa) | `forms-prices.test.js` |
| Checklist aberta e acesso terminado | segurança | ao marcar, bloqueia e volta ao início de sessão | E2E `fase6` |


## Ronda 7: entregas diárias como encomendas, sugestões a partir do dia da entrega, stock baixo até à entrega

| Caso | Tipo | Esperado | Onde está a evidência |
|---|---|---|---|
| Sugestões de encomenda: o stock gasta-se até à entrega (segunda); pede-se o que falta para a semana seguinte | normal | Coca-Cola 60 em stock, 22/dia, entrega daqui a 7 dias → 7 packs (168 un), não 10 | `logic.test.js`, `shopping.test.js`, E2E `fase7` |
| Stock baixo (balcão): o stock não chega até à próxima entrega | normal | "acaba ~qui · entrega seg"; à segunda o que está a chegar conta | `logic.test.js`, E2E `fase7` |
| Stock baixo → "Comprar no supermercado" | normal | pedido do gerente com o que falta até à entrega, na checklist em Supermercado | E2E `fase7` |
| Pedido do gerente de qualquer produto | normal | vai sempre para Supermercado na checklist | `shopping.test.js`, E2E `fase7` |
| Entrega diária: Chegou / Não chegou / Chegou tudo | normal | entra o combinado com o preço (custo médio e gasto por fornecedor); "não chegou" fica a 0; só uma vez por dia | `consumption.test.js`, E2E `fase7` |
| Combinar, mudar e parar uma entrega diária | normal / segurança | só o gerente; não no supermercado | `consumption.test.js`, E2E `fase7` |
| Editar um produto não apaga a entrega diária combinada | limite | o combinado fica | E2E `fase7` |
| Encomenda com embalagem | normal | escreve-se em embalagens (20 grades = 480 un) | E2E `fase7`, `units.test.js` |
| Vendas: corrigir vendidos / dispensados | limite | o Recebido não muda | E2E `fase7` |
| Esgotou / sobra muitas vezes | normal | esgotou = vendeu tudo o que havia; sobra em mais de metade dos dias | `logic.test.js` |
| Checklist: desativar no telemóvel sem rede | segurança | apaga o acesso e volta ao início de sessão | E2E `fase7` |
| Checklist sem ligação ao servidor há mais de 12 h | segurança | não abre até haver ligação | E2E `fase7` |
| Acesso terminado enquanto estava sem rede | segurança | bloqueia logo que volta a rede | E2E `fase7` |
| Compras feitas sem rede num telemóvel cujo acesso foi terminado | segurança / recuperação | não entram (stock e preço iguais), saem da fila, aviso com o que não foi registado; recusadas também se reenviadas com a palavra-passe; ficam no registo de atividade | `purchases.test.js`, `offlineQueue.test.js`, E2E `fase7` |
| Stock baixo depois de "Comprar no supermercado" | normal | aviso a verde; a linha mostra "na lista · 94 un" | E2E `fase7` |
| Nova encomenda de um produto que já tem encomenda aberta | limite | aviso com o que já está encomendado | E2E `fase7` |
| Nota de uma encomenda | normal | muda-se no ⋯ e aparece no Início | E2E `fase7` |
| Histórico das encomendas | normal | inclui as entregas diárias (chegou / não chegou) | E2E `fase7` |
| Registar no Stock | normal | só Entrada, Saída e Perda (sem "Acertar inventário") | E2E `fase7` |
| Artigo feito no café apagado | normal | deixa de aparecer nas Vendas | E2E `fase7` |
| Vendas › Pratos | normal | só os do plano do dia (Pratos / Sopas / Extras); "Mostrar todos" | E2E `fase7` |
| Fornecedor com horário diferente por dia | normal | guarda por dia; no cartão junta os dias seguidos | E2E `fase7` |
| Lista de compras: produto por nível sem quantidade | normal | "! falta a quantidade" a laranja (gerente) | E2E `fase7` |
| Estatísticas: Esgotam / Dispensam-se | normal | etiquetas da mesma largura, "Ver todos" à mesma altura | E2E `fase7` |
| Arranque | normal | `/api/health` com `ready: true` depois dos dados iniciais; aviso "CafeGest pronto: abra …" | `api.test.js`, `iniciar.bat` |

## Verificações de rede e segurança (ferramentas externas)

| Caso | Tipo | Esperado | Observado | Evidência |
|---|---|---|---|---|
| nmap às portas 8080, 3000, 3306 e 443 em localhost, no IP do Wi-Fi e no IP do Tailscale | segurança (rede) | só 8080 em localhost e 443 pelo Tailscale; backend e MySQL nunca expostos | igual ao esperado | `evidencias/nmap-localhost.txt`, `nmap-wifi.txt`, `nmap-tailscale.txt` |
| OWASP ZAP baseline (análise passiva) a http://localhost:8080 | segurança (web) | sem alertas altos | antes: 0 altos, 2 médios (CSP sem `base-uri` e com `'unsafe-inline'` nos estilos), 4 baixos (cabeçalhos Cross-Origin-* e Permissions-Policy em falta), 4 informativos | `evidencias/zap-baseline-antes.html` |
| O mesmo, depois de corrigir os cabeçalhos no nginx | recuperação | médios e baixos corrigidos | 0 médios, 0 baixos; ficam 4 alertas informativos explicados (falso positivo "db" no JS minificado; dois de cache dos ficheiros com hash, de propósito; "aplicação moderna"). Na consola do ZAP: avisos 6 → 3, verificações aprovadas 62 → 65 | `evidencias/zap-baseline-depois.html`, `frontend/nginx.conf` |
