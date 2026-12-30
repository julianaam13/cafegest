# CafeGest

Aplicação web para gerir o stock, as compras e as encomendas de um café, com uma checklist de compras no telemóvel que funciona sem rede.

Projeto individual da unidade curricular **Tópicos Avançados de Computação**, UMAIA.

## Descrição do tema

Num café familiar há duas pessoas a tratar do stock: o **gerente**, que planeia os pratos da semana e encomenda aos
fornecedores, e o **gestor de stock**, que vai às compras ao supermercado. Hoje isto faz-se em papel e de cabeça.

O CafeGest liga o plano da semana ao stock e às compras:

- calcula a **lista de compras** a partir do plano e do que há em stock;
- sugere as **encomendas** aos fornecedores pelo plano e pelas vendas;
- leva ao telemóvel uma **checklist de compras** que funciona sem rede e sincroniza depois, sem duplicados;
- regista vendas, custos e épocas festivas, com estatísticas e sugestões.

O foco de redes e segurança é dar acesso pelo telemóvel **sem expor o PC do café à Internet**: a aplicação só escuta
em `localhost` e os telemóveis entram pelo **Tailscale** (rede privada, HTTPS válido, nenhuma porta aberta no router).

## Organização do repositório

* Nota técnica: [relatorio](relatorio/) ([PDF](relatorio/main.pdf))
* Vídeo de demonstração: [video_demo](video_demo/)
* Segurança e redes: [docs/seguranca-e-redes.md](docs/seguranca-e-redes.md)
* Plano de testes: [docs/plano-de-testes.md](docs/plano-de-testes.md)
* Documentação OpenAPI: [docs/openapi.yaml](docs/openapi.yaml)
* Evidências: [evidencias](evidencias/)
* Backend: [backend/src](backend/src/) (rotas em `routes/`, regras em `lib/`, perfis em `permissions.js`)
* Testes do backend: [backend/test](backend/test/) e [backend/test-e2e](backend/test-e2e/)
* Frontend: [frontend/src](frontend/src/) (um ficheiro por página em `pages/`)
* Base de dados: [db/schema.sql](db/schema.sql)
* Scripts de cópias e testes de falha: [scripts](scripts/)

## Relatório

A nota técnica está em [relatorio/main.pdf](relatorio/main.pdf): problema e público-alvo, proposta de valor, soluções
existentes, arquitetura e decisão técnica, testes e evidências, contributo próprio e uso de IA.

### Compilar o relatório

A pasta [relatorio](relatorio/) tem tudo o que é preciso: `main.tex`, `preambulo.tex`, `referencias.bib` e
`figuras/arquitetura.tex` (o diagrama é desenhado em LaTeX, sem imagens).

- **Overleaf:** criar um projeto novo com *Upload Project* (um `.zip` da pasta `relatorio/`), confirmar que o
  *Main document* é `main.tex` e o compilador é *pdfLaTeX*, e carregar em *Recompile*. A bibliografia é feita sozinha.
- **No computador:** instalar o [TeX Live](https://tug.org/texlive/) ou o [MiKTeX](https://miktex.org/) e, na pasta
  `relatorio/`:

  ```bash
  latexmk -pdf main.tex
  ```

  Sem `latexmk`, a sequência equivalente é `pdflatex main.tex`, `bibtex main`, `pdflatex main.tex`,
  `pdflatex main.tex`. O resultado é `relatorio/main.pdf`.

## Como correr

Requisitos: Docker Desktop.

```bash
cp .env.example .env        # Windows PowerShell: copy .env.example .env
docker compose up -d --build
```

As palavras-passe vêm do `.env` (`GERENTE_PASSWORD`, `STOCK_PASSWORD`): troque-as antes de usar.

No Windows também pode fazer duplo clique em **`iniciar.bat`**, que espera pela aplicação e escreve no fim
*"CafeGest pronto: abra http://localhost:8080"*.

Abra **http://localhost:8080**. O primeiro arranque cria as tabelas e carrega os **dados de demonstração**
(catálogo do café, fornecedores, 60 dias de vendas, plano da semana e épocas festivas).

| Utilizador | Palavra-passe (com o `.env.example` sem alterações) |
|---|---|
| `gerente` | `gerente12345678` |
| `stock` | `stock12345678` |

- Parar: `docker compose down` (os dados ficam guardados).
- Recomeçar com os dados de demonstração: `docker compose down -v && docker compose up -d --build`.
- Para repetir a demonstração, siga a ordem do [vídeo](#vídeo-de-demonstração).

## Funcionalidades

### Início
- **Gerente**: o plano de hoje, *Ajustar doses* (pratos planeados que vendem menos ou esgotam, pelas vendas das últimas
  4 semanas), stock baixo, por encomendar e a chegar (encomendas).
- **Gestor de stock**: hoje, stock baixo e compras por fazer.
- Cada sugestão explica o porquê (i) e leva à página certa.

### Stock
- Produtos com quantidade, custo médio, fornecedor e embalagem se for o caso.
- Registar entrada, saída e perda; histórico de movimentos com quem fez cada um.
- Produtos por nível (sal, açúcar…): "há", "pouco" ou "acabou", sem contar.
- Criar, editar e apagar produtos; corrigir o último preço pago.
- Quantidades em kg / l (mostradas em g / ml abaixo de 1) ou à unidade.

### Planeamento e receitas
- Plano da semana em agenda (Pratos, Sopas, Todos os dias), com *Editar plano*.
- Acrescentar um prato a vários dias; se já lá estiver, escolher substituir ou manter.
- Copiar a semana anterior.
- Receitas com ingredientes para qualquer número de doses, custo por dose, preço e margem.
- Ao escrever um ingrediente, sugere a quantidade média por dose que o café já usa.
- Versões das receitas: a mudança vale a partir de uma data, com o impacto no plano, nas compras e no custo.
- Aviso se o plano for alterado noutro sítio enquanto se edita.

### Compras e encomendas
- **Lista de compras** do supermercado, calculada pelo plano e pelo stock, com os pedidos do gerente.
  Descarregar em PDF ou copiar como texto.
- **Encomendas** por fornecedor: sugestões em embalagens inteiras, nova encomenda com nota, *Já encomendei*,
  *Chegou* com o preço pago, entregas diárias combinadas (*Chegou*, *Chegou tudo*, *Não chegou*) e histórico.

### Checklist de compras
- Marcar o que se comprou, corrigir a quantidade e indicar o preço; pesquisa na lista.
- **Funciona sem rede e sincroniza depois**; compras com preço estranho ficam em *Preços para rever*.
- **Checklist sem login** no telemóvel do gestor de stock, que se pode desativar mesmo sem rede.
- **Preços fora do normal:** a checklist avisa logo, mesmo sem rede (guarda o último preço de cada produto). Se o telemóvel não conseguiu avisar (sem último preço guardado, ou preço desatualizado), o servidor verifica de novo ao sincronizar: a compra não entra no stock e fica em Preços para rever, mostra o aviso, onde se confirma, corrige ou descarta.

### Fornecedores
- Por encomenda ou no supermercado; entrega semanal ou diária.
- Dias e horário de entrega, que pode ser diferente em cada dia.

### Vendas
- **Produtos**: vendidos e dispensados por dia, com *Recebido* e *Disponível* automáticos; cada linha guarda à parte.
- **Artigos feitos no café** (tosta mista, sandes, ...): cada venda gasta os ingredientes.
- **Pratos**: os pratos do plano do dia (*Mostrar todos* para os outros).

### Estatísticas
- **Vendas**: mais e menos vendidos, o que esgota e o que se deita fora com frequência, evolução por dia, semana, mês e dia da semana.
- **Pratos**: vendidos por dia e por semana, e lucro por prato.
- **Custos**: consumo por semana, custo médio e gasto por fornecedor.

### Épocas festivas
- Natal, Páscoa, Ano Novo e outras: um cartão por produto com a quantidade sugerida e o histórico dos anos anteriores.
- Registar comprado e vendido de cada ano (as sobras calculam-se); novo produto da época; criar as encomendas.

### Assistente
- Guia com botões para receitas, plano, produtos, fornecedores e encomendas, com resumo antes de gravar. Sem IA.

### Administração e conta
- Contas: repor a palavra-passe, desbloquear, desativar.
- Telemóveis com a checklist sem login: ver e terminar o acesso.
- Registo de atividade (auditoria), com filtro por utilizador.
- Cada utilizador pode mudar a sua palavra-passe.
- Cópias de segurança automáticas da base de dados.

## Perfis e permissões

Há duas contas: `gerente` e `stock` (gestor de stock). O que o perfil não pode não aparece no menu e a API responde 403.

| | Gerente | Gestor de stock |
|---|---|---|
| Início | hoje, ajustar doses, stock baixo, por encomendar, a chegar | compras por fazer, stock baixo, hoje |
| Checklist de compras | sim | sim (também sem login no telemóvel dele) |
| Stock: ver quantidades e custo médio | sim | sim |
| Stock: entradas, saídas e perdas | todos os produtos | todos os produtos |
| Stock: criar, editar, apagar, corrigir o último preço | todos | só os produtos de supermercado |
| Planeamento e receitas | ver e editar | só ver o plano |
| Compras e encomendas | lista de compras e encomendas | só a lista de compras |
| Fornecedores, vendas, estatísticas, épocas festivas, administração | sim | não |

A conta `stock` é partilhada pela equipa do stock: é mais simples, mas o registo de atividade não distingue qual
pessoa fez cada ação.

## Acesso pelo telemóvel (Tailscale)

O Tailscale cria uma rede privada (VPN sobre WireGuard) entre o PC do café e os telemóveis autorizados. Não se abrem
portas no router e só os dispositivos aprovados chegam à aplicação.

1. Criar uma conta em tailscale.com. Na consola, em **DNS**, ligar o **MagicDNS** e os **HTTPS Certificates**.
2. No PC do café: instalar o Tailscale e entrar com essa conta.
3. No PC, num terminal: `tailscale serve --bg http://127.0.0.1:8080`. Mostra o endereço
   `https://nome-do-pc.nome-da-rede.ts.net`, com certificado válido. Ver o estado: `tailscale serve status`;
   desligar: `tailscale serve reset`.
4. Em cada telemóvel: instalar a app Tailscale e entrar.
5. No telemóvel: abrir o endereço `https://….ts.net`, entrar no CafeGest e *Adicionar ao ecrã principal*.

## Vídeo de demonstração

[`video_demo/video_demo.mp4`](video_demo/video_demo.mp4) (≈3,5 min, com voz e legendas, dados fictícios). Mostra, por esta ordem:

1. **Início** do gerente: o que precisa de atenção hoje, com o porquê de cada sugestão; stock baixo → pedir no supermercado.
2. **Receitas**: criar uma receita com ingredientes, doses e preço; custo por dose e margem calculados.
3. **Planeamento**: pôr o novo prato no plano de domingo.
4. **Lista de compras**: sai do plano e do stock; pedidos à mão com nota.
5. **Encomendas**: sugestões em packs por fornecedor, ajustar e marcar como encomendado; receber o café com o preço
   pago (a app avisa se o preço fugir muito do habitual) e a entrega diária da padaria.
6. **No telemóvel**: entrar como gestor de stock, a checklist de compras por loja; marcar o que se comprou e o preço;
   sem rede a compra fica guardada; quando a rede volta, sincroniza sem duplicados (acesso pelo Tailscale).
7. **Stock**: o que se comprou no telemóvel já entrou; registar perdas.
8. **Vendas** do dia (cada venda sai do stock) e pratos vendidos.
9. **Estatísticas**: o que vende, esgota e sobra.
10. **Épocas festivas**: sugestões com base nos anos anteriores e encomendas criadas de uma vez.
11. **Fornecedores**: contactos e dias e horas de entrega.
12. **Assistente**: fazer uma encomenda passo a passo.
13. **Administração**: contas, telemóveis autorizados e registo de atividade (as compras do telemóvel aparecem lá).

## Segurança

- **Rede**: a aplicação só escuta em `127.0.0.1:8080`; os telemóveis entram pelo Tailscale. O backend e o MySQL não
  têm portas abertas, e a base de dados está numa rede Docker interna, sem saída.
- **Contas**: palavras-passe com hash (bcrypt); bloqueio de 1 minuto depois de 5 tentativas erradas; limite de pedidos
  de login por minuto; a resposta não revela se o utilizador existe.
- **Sessões**: tokens com validade de 2 h; contas desativadas são recusadas logo.
- **Perfis**: cada rota verifica a permissão no servidor; os acessos negados ficam no registo de atividade.
- **Checklist sem login**: só dá acesso à checklist, é guardada no servidor só como hash e pode ser terminada.
- **Validação**: todas as quantidades, datas e preços são validados no servidor; consultas SQL com parâmetros.
- **Cabeçalhos** no nginx: CSP sem `unsafe-inline`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` e
  `Cross-Origin-*`, verificados com o OWASP ZAP.
- **Falhas**: com a base de dados em baixo a API responde 503 e recupera sozinha.

Detalhe em [docs/seguranca-e-redes.md](docs/seguranca-e-redes.md).

## Regras de funcionamento

### Lista de compras e encomendas

- **Lista de compras** (supermercado) = o que o plano gasta de hoje até ao fim da semana − stock − o que já está
  encomendado. Os produtos por nível (sal, salsa…) entram quando estão em "pouco" ou "acabou".
- **Pedidos do gerente**: o gerente pode pôr qualquer produto na lista, com quantidade e nota.
- **Às 9h** sai do stock o que o plano desse dia usa ("Plano de dd/mm").
- **Encomendas** (só o gerente): sugestões por fornecedor, para durar até à entrega seguinte, a partir do plano e,
  nas bebidas e afins, das vendas das últimas 4 semanas, em embalagens inteiras. *Já encomendei* passa para
  "A chegar"; *Chegou* pede o preço e o stock entra.
- **Entregas diárias** (pão, bolos, salgados, fruta): quantidade e preço combinados; *Chegou* / *Não chegou*.
- **Stock baixo**: o que não chega para hoje e amanhã, ou acaba antes da próxima entrega.

### Preços

Cada preço é comparado com o último pago (ou com o custo médio). Vale na checklist, na receção de encomendas e nas
entregas diárias.

| Situação | O que acontece |
|---|---|
| 100 € ou mais por unidade, ou 3 vezes o último preço, ou um terço ou menos | recusado: é preciso corrigir |
| Mais de 30% acima, 30% ou mais abaixo, ou total da linha de 300 € ou mais | pede confirmação (*Está certo* / *Corrigir*) |
| Confirmado | entra no stock e no custo médio |

Nos produtos, artigos feitos no café e pratos: preço de venda ou custo de 100 € ou mais, ou custo mais de 3 vezes o
preço de venda, é recusado; vender abaixo do custo pede confirmação. Os limites estão em `backend/src/lib/pricing.js`
(e iguais em `frontend/src/lib/priceCheck.js`, para avisar sem rede).

### Checklist de compras no telemóvel

- **Sem rede**: a lista fica guardada no telemóvel e as compras confirmadas ficam numa fila que **sincroniza sozinha**
  quando há ligação.
- **Sem duplicados**: cada compra leva um identificador; se o envio se repetir, o servidor não soma outra vez.
- Para abrir sem rede, a app tem de ter sido aberta antes e o endereço tem de ser HTTPS de confiança (o do Tailscale é).
- **Checklist sem login** (só o gestor de stock): ativa-se no fundo da checklist. Só dá acesso à checklist, vale 30 dias,
  fica no servidor só como hash e o gerente pode terminá-la em *Administração*. Compras feitas num telemóvel com o
  acesso terminado não entram. Sem contacto com o servidor há mais de 12 h, deixa de abrir até haver ligação.

### Receitas, plano e vendas

- As quantidades escrevem-se para qualquer número de doses; a app guarda por dose e ajusta ao plano.
- Ao mudar uma receita escolhe-se a partir de quando vale; os dias anteriores ficam com a versão antiga.
- Os dias que já passaram só se veem.
- **Vendas** ligadas ao stock: o que se vende (e o que se deita fora, nas entregas diárias) sai do stock. Os artigos
  feitos no café (tosta mista, sandes) gastam os ingredientes. Corrigir uma venda só desconta a diferença.
- **Épocas festivas**: a sugestão usa os 3 anos anteriores (média ponderada + 5%, ou 15% se esgotou). Um registo do
  ano atual só conta a partir do ano seguinte.
- **Assistente**: guia com botões, uma pergunta de cada vez (receitas, plano, produtos, encomendas). Não usa IA.

## Testes e evidências

```bash
cd backend && npm install && npm test        # 123 testes: regras, validação, API, permissões, preços, falha da BD
cd frontend && npm install && npm test       # 16 testes: fila sem rede, unidades, avisos de preço
cd backend && E2E_URL=http://localhost:8080/api npm run test:e2e   # 12 testes contra a aplicação real (Docker a correr)
./scripts/teste-falha-bd.sh                  # para o MySQL, observa a reação e a recuperação
./scripts/teste-backup-restore.sh            # cópia → perda de dados simulada → restauro
```

O teste de integração entra com as contas `gerente` e `stock`. Se não houver variáveis `GERENTE_PASSWORD` e
`STOCK_PASSWORD` no terminal, usa as do `.env.example` (`gerente12345678` e `stock12345678`); se mudou as palavras-passe
no `.env`, defina-as também no terminal. Em PowerShell (com a aplicação a correr, e a partir da pasta `backend`):

```powershell
$env:E2E_URL = "http://localhost:8080/api"
npm run test:e2e
```

Altera dados de demonstração: use-o só com `SEED_DEMO=true`. Se repetir, espere 1 minuto (limite de logins por minuto).

Os resultados estão em [evidencias](evidencias/): testes, falha da BD e restauro, nmap (localhost, Wi-Fi e Tailscale) e
OWASP ZAP (antes e depois de corrigir o nginx). A lista de casos (normal, falha, limite) está em
[docs/plano-de-testes.md](docs/plano-de-testes.md).

## Limitações conhecidas

- Cada telemóvel precisa da app Tailscale; sem ela só se entra no próprio PC.
- Sem rede só funciona a checklist de compras.
- Sem 2FA. Terminar a sessão não invalida o token, que vale até expirar (2 h).
- O OWASP ZAP foi passivo e sem sessão (verificou os cabeçalhos); os ataques à API (SQL injection, valores inválidos, permissões) estão cobertos pelos testes automáticos. Falta um scan ativo com sessão.
- Nos telemóveis reais o teste foi manual (Tailscale, instalar a app, compra sem rede); a fila sem rede tem testes automáticos.
- Por fazer: comparação de preços entre supermercados, jornais e revistas, tarefas e calendário, leitura de código de barras.

## Galeria

| Descrição | Imagem |
|---|---|
| Início do gerente | <img src="docs/imagens/inicio-gerente.jpg" alt="Início do gerente" width="570"/> |
| Início do gestor de stock | <img src="docs/imagens/inicio-stock.jpg" alt="Início do gestor de stock" width="570"/> |
| Plano da semana | <img src="docs/imagens/planeamento.jpg" alt="Plano da semana" width="570"/> |
| Receita com custo e margem | <img src="docs/imagens/receita.jpg" alt="Receita" width="570"/> |
| Lista de compras | <img src="docs/imagens/lista-compras.jpg" alt="Lista de compras" width="570"/> |
| Encomendas | <img src="docs/imagens/encomendas.jpg" alt="Encomendas" width="570"/> |
| Estatísticas | <img src="docs/imagens/estatisticas.jpg" alt="Estatísticas" width="570"/> |
| Épocas festivas | <img src="docs/imagens/epocas.jpg" alt="Épocas festivas" width="570"/> |
| Administração | <img src="docs/imagens/administracao.jpg" alt="Administração" width="570"/> |
| Telemóvel: checklist | <img src="docs/imagens/telemovel-checklist.jpg" alt="Checklist no telemóvel" width="260"/> |
| Telemóvel: sem rede | <img src="docs/imagens/telemovel-sem-rede.jpg" alt="Checklist sem rede" width="260"/> |

## Tecnologias

* [React](https://react.dev/) + [Vite](https://vite.dev/) - Interface (PWA)
* [Node.js](https://nodejs.org/en/) + [Express](https://expressjs.com/) - API
* [MySQL 8.0](https://www.mysql.com/) - Base de dados
* [nginx](https://nginx.org/) - Serve a interface e encaminha `/api`, cabeçalhos de segurança
* [Docker Compose](https://docs.docker.com/compose/) - Contentores e redes (a BD fica numa rede interna)
* [Tailscale](https://tailscale.com/) - Acesso dos telemóveis por rede privada

### Bibliotecas e ferramentas

* [mysql2](https://www.npmjs.com/package/mysql2) - Ligação à base de dados
* [bcryptjs](https://www.npmjs.com/package/bcryptjs) - Hash das palavras-passe
* [jsonwebtoken](https://www.npmjs.com/package/jsonwebtoken) - Sessões
* [helmet](https://www.npmjs.com/package/helmet) e [express-rate-limit](https://www.npmjs.com/package/express-rate-limit) - Cabeçalhos de segurança e limite de pedidos
* [React Router](https://reactrouter.com/) - Páginas da interface
* [jsPDF](https://www.npmjs.com/package/jspdf) - Lista de compras em PDF
* [nmap](https://nmap.org/) e [OWASP ZAP](https://www.zaproxy.org/) - Verificação das portas e dos cabeçalhos

