# Segurança e redes

## 1. Arquitetura de rede

Diagrama completo: [diagrama-rede.png](diagrama-rede.png) (também no fim deste documento).

```
 Telemóveis / PCs do café                 Servidor (Docker Compose)
 ┌──────────────┐    HTTPS    ┌───────────────────────────────────────────────────────┐
 │ Browser      │────────────▶│  web (nginx :443 TLS) ← ÚNICO serviço exposto         │
 └──────────────┘  HTTPS 8443 │     │ /api/*    (:80 só redireciona)               │                                          │
                              │ ═══ frontend_net ═══════════════════════════════════  │
                              │     ▼                                                 │
                              │  backend (Node/Express :3000)                         │
                              │     │                                                 │
                              │ ═══ backend_net  (internal: sem internet/anfitrião) ═ │
                              │     ▼                         ▲                       │
                              │  db (MySQL 8, sem portas publicadas)   backup ────────┘
                              └───────────────────────────────────────────────────────┘
```

- Só o **nginx** publica uma porta. O backend só é alcançável através dele; a **base de dados não tem nenhuma porta
  publicada** e vive numa rede Docker `internal`, sem acesso à internet.
- O nginx serve o frontend e encaminha `/api` (proxy). Acrescenta cabeçalhos de segurança (CSP, `X-Frame-Options`,
  `nosniff`, `Referrer-Policy`) e limita o tamanho dos pedidos.
- O backend corre com um utilizador sem privilégios (não é root) e liga-se à BD com um utilizador próprio da
  aplicação (`cafegest`, só com acesso à sua base), não com o `root` (que só o serviço de cópias usa).

## 2. Autenticação e sessões

| Medida | Como está |
|---|---|
| Palavras-passe | Guardadas com **bcrypt** (custo 10); nunca em texto simples; a API nunca devolve hashes. Mínimo 8 caracteres. |
| Sessão | Token **JWT** (HS256) com expiração (`JWT_EXPIRES_IN`, 2 h por omissão), guardado em `sessionStorage` (desaparece ao fechar o separador). |
| Conta desativada | Efeito **imediato**: a cada pedido o backend confirma na BD que a conta continua ativa. |
| Força bruta | Bloqueio da conta 1 min após 5 palavras-passe erradas (HTTP 423) + limite de 15 tentativas de login / min por IP. |
| Enumeração de utilizadores | Mesma mensagem e tempo de resposta parecido para "utilizador inexistente" e "palavra-passe errada". |
| Segredos | `JWT_SECRET` e palavras-passe vêm do `.env` (fora do código). O arranque avisa nos logs se o segredo for fraco/de demonstração. |

## 3. Controlo de acesso (RBAC, menor privilégio)

A decisão é tomada **no backend** (`backend/src/permissions.js`); esconder botões na interface é só conveniência.

| Funcionalidade | Gestor de stock | Gerente |
|---|:-:|:-:|
| Ver produtos, quantidades e **custo médio**; registar entradas/saídas/perdas (todos os produtos) | ✔ | ✔ |
| Criar produtos; editar produtos **de compra** (supermercado / sem fornecedor) | ✔ | ✔ |
| Editar produtos **de encomenda** (talho, padaria, pastelaria, bebidas) | ✘ (403) | ✔ |
| Apagar produtos; **acertar inventário**; corrigir o último preço | ✘ | ✔ |
| Checklist de compras (com preço) | ✔ | ✔ |
| Ver o plano semanal (com quantidades por prato); ver a parte "Compras" da lista | ✔ | ✔ |
| Criar/editar receitas e plano | ✘ | ✔ |
| Encomendas (ver, criar, marcar "encomendado"/"recebido") | ✘ | ✔ |
| Fornecedores (criar/editar; o stock só lê os nomes para escolher o fornecedor de um produto de compra) | ✘ | ✔ |
| Vendas, **estatísticas**, épocas festivas | ✘ | ✔ |
| Gerir utilizadores, chaves, telemóveis; ver auditoria | ✘ | ✔ |

Os alertas (`/alerts`) do gestor de stock só incluem produtos de compra e nenhuma encomenda.

Reflete o funcionamento do café: o gerente decide e encomenda aos fornecedores; o gestor de stock (que também
cozinha) faz as compras no supermercado, regista o stock e vê o plano. Tentativas negadas ficam registadas na auditoria (`acesso_negado`).

## 4. Integridade e validação de dados

- **SQL injection:** todas as queries usam parâmetros (`?`); as poucas partes dinâmicas (`ORDER BY`, agrupamento,
  `LIMIT`) vêm de listas fixas ou de números validados. Há teste automático para isto.
- **Entradas:** quantidades (números positivos, máx. 3 casas decimais, limite máximo, vírgula decimal aceite),
  datas reais, tamanhos de texto, enumerados. Quantidade inválida → HTTP 400 + aviso em português, **sem escrever na BD**.
- **Stock nunca negativo:** regra no backend, `CHECK` na BD, e `SELECT … FOR UPDATE` dentro de transação para que
  registos simultâneos não corrompam o stock (testado com 20 pedidos simultâneos).
- **XSS:** o React escapa o conteúdo por omissão; não se usa `dangerouslySetInnerHTML`; há CSP no nginx.
- **Auditoria:** tabela `audit_log` (quem, o quê, quando; o IP só nos eventos de início de sessão) e `stock_movements` guarda o utilizador de cada movimento.
- **Logs:** JSON, um evento por linha; nunca incluem palavras-passe nem tokens.

### Ligação backend ↔ MySQL (decisão consciente)

O MySQL 8 autentica por omissão com `caching_sha2_password`, que precisa da chave RSA do servidor. Numa ligação **sem
TLS** a biblioteca `mysql2` só a aceita com `allowPublicKeyRetrieval` (`DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true`, por omissão).
O risco que o aviso descreve (alguém no caminho substituir a chave e recuperar a palavra-passe) **não se aplica aqui**,
porque a ligação é feita numa rede Docker `internal`, isolada, só entre contentores. Se a BD ficasse noutra máquina
ou numa rede partilhada, a alternativa correta é **TLS na ligação à BD** e `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=false`.

## 5. Disponibilidade, falhas e cópias de segurança

- **Base de dados em baixo:** a API responde **HTTP 503** com `{"code":"DB_UNAVAILABLE"}` e `Retry-After`; o backend
  **não rebenta** e **recupera sozinho** quando o MySQL volta (o pool reconecta). A interface mostra o aviso.
  Se a BD estiver em baixo ao arrancar, o backend espera até 60 s antes de seguir em modo degradado.
- **Cópias:** automáticas (diárias, últimas 14) e manuais; restauro por script. Ver o teste em
  `evidencias/execucao-inicial/falha-bd-e-restauro.txt`.
- **Plano de recuperação:** (1) `docker compose ps` / logs; (2) se a BD não arranca, `./scripts/restore.sh <cópia>`;
  (3) validar em `/api/health`. As cópias estão em `./backups` — **devem ser copiadas também para fora do servidor**
  (disco externo/nuvem), senão um avaria do disco perde tudo.
- **Sem internet no café:** com o servidor **na rede local do café**, a aplicação continua a funcionar em todos os
  dispositivos ligados ao Wi-Fi mesmo sem internet. Não há modo offline *no telemóvel*: sem ligação ao servidor, a
  interface mostra "Sem ligação ao servidor".

## 6. Onde alojar (cloud vs. servidor local)

| | Servidor local no café (ex.: mini-PC) | Cloud (VPS) |
|---|---|---|
| Internet cai | Continua a funcionar na rede local | Deixa de funcionar |
| Exposição | Só rede local (menor superfície de ataque) | Exposto à internet (precisa de HTTPS, firewall, atualizações) |
| Custo/manutenção | Hardware + cópias manuais fora do local | Mensalidade; o fornecedor trata do hardware |
| Acesso de casa | Precisa de VPN | Direto |

Para este caso (uso interno, sem monetização, dados sensíveis do negócio) a recomendação é **servidor local + VPN
(ex.: WireGuard/Tailscale) só se o gerente precisar de aceder de fora**, em vez de abrir portas à internet.

## 7. HTTPS

- **Modo normal**: HTTP só em `127.0.0.1:8080` (este computador). Nada fica exposto à rede e o navegador trata `localhost` como
  contexto seguro (sem aviso de certificado).
- **Modo HTTPS** (`docker-compose.https.yml`), para outros dispositivos: o nginx serve só TLS 1.2/1.3 (a porta 80 redireciona).
  O arranque gera uma **CA local** e um certificado do servidor assinado por ela (`frontend/05-cert.sh`), no volume `certs`.
  Para aceder por IP/nome, definir `CERT_SAN` (ex.: `CERT_SAN=IP:192.168.1.50`). O navegador deixa de avisar depois de importar
  `cafegest-ca.crt` (uma vez por dispositivo; ver README). Alternativa: certificado Let's Encrypt de um domínio montado em
  `/etc/nginx/certs/cafegest.crt|key`; nesse caso ativar o cabeçalho **HSTS** (comentado no `nginx.https.conf`).
- Sem HTTPS, a palavra-passe e o token de sessão iriam em texto simples pela rede Wi-Fi (risco de interceção).

## 8. RGPD (dados pessoais)

- Dados pessoais tratados: nome e utilizador dos funcionários, data do último acesso e **IP nos eventos de início de sessão** (o IP deixou de ser guardado nas restantes ações nem aparece no ecrã).
- **Minimização:** não se guarda morada, telefone, NIF, etc. dos funcionários. Os fornecedores são empresas.
- **Acesso:** só o gerente vê utilizadores e auditoria. Desativar uma conta tira o acesso sem apagar o histórico.
- Falta (para uso real): política de retenção do `audit_log` e informar os funcionários do registo de atividade.

## Assistente (sem IA)

- O assistente deixou de usar um serviço de IA: não há chave de API externa nem dados a sair do servidor por causa dele.
  Decisão: a receita é conhecimento da equipa, a IA não é fiável nas quantidades, tem custo e enviaria dados a terceiros.
- Usa as mesmas rotas e permissões que as páginas (só o gerente cria/edita receitas e muda o plano).
- Rede: o `backend` está na `frontend_net` e na `backend_net` (interna); a base de dados continua apenas na rede interna, sem saída.

## Diagrama de rede e implementação

![Diagrama de rede](diagrama-rede.png)

(Versão vetorial: [diagrama-rede.svg](diagrama-rede.svg).) Resumo: o PC do café usa `http://localhost:8080`; os telemóveis
entram pelo **Tailscale** (rede privada cifrada, HTTPS válido em `*.ts.net`), que entrega os pedidos ao nginx em localhost;
o nginx fala com o backend na `frontend_net`; o backend fala com a base de dados na `backend_net`, que é **interna**
(sem Internet nem acesso ao anfitrião) e onde a BD não publica nenhuma porta. A Internet só é usada em saída, e só
para o Tailscale (coordenação e ligação cifrada com os telemóveis) e para uma cópia externa dos backups (recomendada).

## 5.1. O que acontece quando a ligação falha

| Falha | Efeito | Reação |
|---|---|---|
| **Internet do café em baixo** | O PC do café continua a funcionar. Os telemóveis (Tailscale) não chegam ao servidor: a checklist guarda as compras e sincroniza quando a ligação voltar. | Automática |
| **Telemóvel sem rede (na loja)** | A checklist guardada continua a abrir; as compras ficam numa fila e sincronizam sem duplicar. | Automática |
| **Tailscale em baixo ou app desligada** | Como "sem rede" no telemóvel; o PC do café não é afetado. | Ligar a app Tailscale |
| **Wi-Fi/LAN em baixo** | Os telemóveis não chegam ao servidor: a aplicação mostra erro de ligação e nada se perde, porque nada foi enviado. | Reentrar quando voltar |
| **Servidor em baixo** | Indisponível até voltar. | `docker compose up -d`; backup se houver dano |
| **Base de dados em baixo** | A API responde 503 com mensagem clara; o resto do sistema continua de pé (testado em `teste-falha-bd.sh`). | Recuperação por backup |
| **Pedido a falhar a meio** | Operações compostas (ex.: movimentos de stock) são transações: ou entram completas ou não entram. | Automática |

**Limitação assumida:** só a checklist de compras funciona sem rede (com sincronização sem duplicados). As outras páginas
precisam de ligação, porque sincronizar alterações feitas por duas pessoas ao mesmo stock obrigaria a resolver conflitos.

## Acesso remoto: porquê Tailscale (e não Telegram nem abrir portas)

Ameaças consideradas: tentativas de adivinhar palavras-passe por estranhos, interceção do tráfego, falhas na própria
aplicação ao alcance de qualquer pessoa, perda de um telemóvel autorizado, e dados do café em serviços de terceiros.

| Opção | Servidor exposto à Internet | Quem chega à aplicação | Terceiros veem dados | Offline com fila |
|---|---|---|---|---|
| Abrir porta no router / Tailscale Funnel | **Sim** | Qualquer pessoa com o endereço | Não / tráfego passa pelo serviço | Sim |
| Bot de Telegram | Não (só ligações de saída) | Chats autorizados | **Sim** (bots sem cifragem ponta a ponta) | Não |
| **Tailscale (sem Funnel)** — escolhido | **Não** | **Só dispositivos aprovados** | Não (WireGuard ponta a ponta; o serviço só coordena) | Sim |

- **Decisão:** acesso remoto só por Tailscale (`tailscale serve`, nunca `funnel`). É um modelo de confiança zero: estar
  na Internet, ou até no Wi-Fi do café, não chega; é preciso ser um dispositivo aprovado *e* ter conta no CafeGest.
- **HTTPS válido sem domínio próprio:** o Tailscale emite o certificado para `*.ts.net`, por isso a PWA instala-se e
  o service worker funciona, sem a CA local nem avisos no navegador.
- **Superfície de ataque:** a porta da aplicação continua só em `127.0.0.1`; não há portas abertas no router.
- **Risco residual:** um telemóvel autorizado perdido ou roubado. Mitigação: bloqueio de ecrã, remover o dispositivo na
  consola do Tailscale, mudar a palavra-passe da conta CafeGest; as sessões expiram em 2 h.
- **Contrapartida:** é preciso instalar a app Tailscale uma vez em cada telemóvel (fica ligada em segundo plano).
- O bot do Telegram que existia como alternativa foi retirado por estes motivos.

## Chaves de API e clientes não-navegador

Outras aplicações (não o navegador) podem autenticar-se com uma **chave de API** (`X-API-Key`), em vez de uma sessão.
Hoje nenhuma parte do CafeGest precisa delas; ficam como ponto de integração, com estas proteções:

- **Só o hash (SHA-256) fica na base de dados**; a chave completa só aparece uma vez, ao ser criada. Uma fuga da BD não dá chaves utilizáveis.
- **Âmbito mínimo ("checklist")**: ver a lista de compras, confirmar compras e ver alertas. Uma chave não consegue gerir contas, criar chaves, nem sequer ler produtos (testado: 403).
- **Revogável a qualquer momento** pelo gerente; revogar, errar a chave ou desativar a conta dão 401 imediatamente. Cada uso fica na auditoria com o nome da chave.
- **Comparação em tempo constante** (`timingSafeEqual`) e prefixo público para localizar a chave sem a expor.

## Checklist sem login no telemóvel (credencial do dispositivo)

Problema: a sessão normal vive em `sessionStorage` e desaparece ao fechar a app, por isso sem rede não se conseguia
voltar a entrar para ver a lista. Solução, com **menor privilégio**:

- **Só a conta de stock e só a checklist.** Com a sessão normal (palavra-passe) iniciada, o stock ativa *Usar a checklist
  neste telemóvel sem login* (`POST /auth/device-session`). O servidor gera um token aleatório de 256 bits
  (`cgd_<8 hex>_<64 hex>`), devolve-o **uma única vez** e guarda só o **hash SHA-256** (`device_sessions`).
- O telemóvel guarda o token em `localStorage` e troca-o (`POST /auth/refresh`, limite de pedidos próprio) por um
  **JWT de 2 h com `scope: checklist`**. O middleware só deixa esse JWT ler a lista de compras, registar compras e ver os
  alertas; tudo o resto dá **403** (testado). Não serve para mudar a palavra-passe nem criar outro token.
- **Expira** ao fim de `SESSION_DAYS_STOCK` dias (30; `0` desliga). **Revogável**: o gerente vê cada telemóvel em
  Administração ("Checklist no telemóvel de Ana") e termina-o; mudar/repor a palavra-passe do stock termina todos.
  Cada JWT de checklist é confirmado na BD a cada pedido, por isso terminar tem efeito no **próximo contacto**: o servidor
  responde 401 e a app apaga o token e as listas guardadas.
- Sem rede, a app abre na checklist com a última lista guardada; as compras vão para a fila (sem duplicados, ver abaixo).
- **Risco aceite:** quem tiver o telemóvel desbloqueado vê a lista e pode registar compras durante esse período (impacto
  baixo: não vê contas, encomendas nem vendas, e cada compra fica na auditoria como "stock"). Mitigação: terminar em
  Administração, desativar no próprio telemóvel, prazo de 30 dias.

## Preços fora do normal (integridade dos custos)

Um erro de escrita no preço (ex.: 800 € em vez de 8,00 €) estragaria o custo médio e o lucro por prato. O servidor
compara cada preço com o **último preço pago** do produto (`backend/src/lib/pricing.js`): ≥ 100 €/unidade ou 3x / ⅓ do
último é **recusado**; > +50%, ≤ metade ou total ≥ 500 € **pede confirmação**. Recusado ou por confirmar, **nada é gravado**
(nem stock nem custo); a compra volta ao telemóvel para corrigir. Confirmado, entra sempre no custo médio. A checklist faz
a mesma verificação localmente (sem rede) e o servidor volta a verificar ao sincronizar.

## Sincronização offline sem duplicados

As compras confirmadas na checklist levam um `op_id` gerado no telemóvel. O servidor regista-o numa tabela (`purchase_ops`, chave
primária) **na mesma transação** que atualiza o stock: se o pedido for repetido depois de uma falha de ligação, a compra aparece como
`duplicate` e não soma outra vez. Se a base de dados estiver em baixo, a API responde 503 e o telemóvel mantém a fila (testado).

## Palavras-passe de demonstração

`gerente123` e `stock123` são **só para a demonstração**. Quando estão em uso, o servidor regista um aviso no arranque.
Numa instalação real, definir `GERENTE_PASSWORD` e `STOCK_PASSWORD` no `.env`, `SEED_DEMO=false` e um `JWT_SECRET` aleatório.
