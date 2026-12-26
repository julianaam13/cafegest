# Limitações conhecidas e próximos passos

## Não verificado ainda (faça antes de entregar)

1. **`docker compose up`** nunca foi executado (sem Docker no ambiente de desenvolvimento). O YAML é válido e a lógica
   foi testada por partes, mas podem aparecer erros de arranque na primeira execução. Se aparecer algum, envie o log.
2. **MySQL 8:** o SQL foi testado em **MariaDB 10.11**. Deve ser compatível, mas não está provado em MySQL 8.
3. **Scripts de backup/falha em Docker** (`teste-falha-bd.sh`, `teste-backup-restore.sh`, `backup-loop.sh`): só a sintaxe
   foi verificada; os mesmos comandos de dump/restore foram testados à mão em MariaDB.
4. **Interface:** percorrida num browser automatizado (desktop e 390 px de largura) sem erros, mas não testada
   com utilizadores reais nem em telemóveis reais.

## Limitações de segurança aceites (e como melhorar)

- **HTTP em localhost** — só serve este computador; os telemóveis entram pelo Tailscale (HTTPS válido em `*.ts.net`). Sem Tailscale não há outra forma de entrar de outro dispositivo.
- **Sem 2FA** — foi retirado para simplificar o acesso; as proteções de acesso são palavra-passe com hash, bloqueio da conta após falhas e limite de pedidos. Pode voltar a ser acrescentado.
- **Sem rede só funciona a checklist de compras** (com sincronização sem duplicados); as restantes páginas precisam de ligação (ver `seguranca-e-redes.md` §5.1).
- **Terminar sessão não invalida o token** (JWT sem estado): continua válido até expirar (2 h). Mitigação existente:
  contas desativadas são recusadas de imediato. Melhoria: lista de tokens revogados.
- **Token em `sessionStorage`:** um XSS conseguiria lê-lo. Mitigado por React + CSP; alternativa: cookie `HttpOnly`.
- **Bloqueio de conta** protege contra adivinhação mas permite que um atacante bloqueie uma conta de propósito.
- **Limites de pedidos em memória** (por processo): suficiente para uma instância.
- Sem política de retenção do registo de auditoria.

## Limitações funcionais

- **Sugestão sazonal:** usa média ponderada das vendas dos últimos 3 anos + margem (5 % ou 15 % se esgotou). Se as vendas
  **estão a subir todos os anos** a média ponderada fica atrás da tendência (ex.: Sonhos 70→80→85 sugere 85). É um
  apoio à decisão do gerente, não uma previsão.
- A lista de compras assume **stock mínimo** como reserva e não considera o que já está encomendado e a caminho.
- Receitas em **doses**; não há conversões de unidades (kg ↔ g).

## Funcionalidades extra ainda por fazer (pelo seu documento)

Comparação de preços entre supermercados e histórico de preços · controlo diário de jornais e revistas (VASP) ·
tarefas e calendário · contagem de inventário guiada · notificações por email · leitura de código de barras · modo
offline no telemóvel · vários estabelecimentos. A arquitetura (rotas por módulo, `permissions.js`, tabelas independentes)
permite acrescentá-las módulo a módulo.
- **Offline limitado à checklist:** abre sem rede só se a aplicação já estava aberta/instalada e o endereço é HTTPS de confiança. Com a *checklist sem login neste telemóvel* (só o gestor de stock) abre mesmo depois de fechar a app; sem isso, a sessão tem de existir antes de ficar sem rede. Não há sincronização offline das restantes páginas.
- **Checklist sem login:** quem tiver o telemóvel desbloqueado vê a lista e regista compras até o gerente terminar o acesso (ou 30 dias). O gerente só vê o efeito de "terminar" quando o telemóvel volta a contactar o servidor.
- **Fornecedores de demonstração por marca** (Coca-Cola, Sumol+Compal, Super Bock, Luso, Olá, Ferrero, Mars, Nestlé, Matutano, Pringles, Salgados, Lanches): são estimativas, tal como os preços e as quantidades.
- **Pendentes de confirmar com o café:** cerveja à pressão (finos: barril, quantos finos, como se regista), filetes/iscas, cortes de carne, frango, amêijoas, tostas/sandes, prato do dia com ou sem sopa, sabores de Compal, unidades de encomenda (alheira, cerveja), mínimos, composição da salada (hoje é uma estimativa "rever") e tamanhos das embalagens.
- **Acesso de fora pelo Tailscale:** cada telemóvel precisa da app Tailscale instalada e ligada. Sem Internet no telemóvel, só se vê a lista guardada e as compras sincronizam depois. Não foi testado aqui com uma conta Tailscale real (só a aplicação, em localhost).
- **A fila offline usa `localStorage`** (produto, quantidade e preço; sem palavras-passe). O token da checklist sem login também fica em `localStorage` (só dá acesso à checklist e é revogável).
