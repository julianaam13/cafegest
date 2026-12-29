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
- **Sem mínimos nem validades:** a lista de compras e as sugestões contam o plano (de hoje até ao fim da semana; nas encomendas, até ao fim da semana seguinte) e, nas bebidas e afins, as vendas das últimas 4 semanas. O plano sai do stock às 9h pelas doses planeadas, por isso o stock só bate certo se as diferenças (o que se gastou a mais ou a menos) forem acertadas no Stock.
- Receitas em **doses**; não há conversões de unidades (kg ↔ g).

## Funcionalidades extra ainda por fazer (pelo seu documento)

Comparação de preços entre supermercados e histórico de preços · controlo diário de jornais e revistas (VASP) ·
tarefas e calendário · contagem de inventário guiada · notificações por email · leitura de código de barras · modo
offline no telemóvel · vários estabelecimentos. A arquitetura (rotas por módulo, `permissions.js`, tabelas independentes)
permite acrescentá-las módulo a módulo.
- **Offline limitado à checklist:** abre sem rede só se a aplicação já estava aberta/instalada e o endereço é HTTPS de confiança. Com a *checklist sem login neste telemóvel* (só o gestor de stock) abre mesmo depois de fechar a app; sem isso, a sessão tem de existir antes de ficar sem rede. Não há sincronização offline das restantes páginas.
- **Checklist sem login:** quem tiver o telemóvel desbloqueado vê a lista e regista compras até o gerente terminar o acesso (ou 30 dias). Com rede, o telemóvel confirma o acesso a cada 30 s, ao voltar à app, ao marcar um produto e logo que volta a rede; sem rede não há maneira de saber que foi terminado, por isso, sem confirmar com o servidor há mais de 12 horas, a checklist deixa de abrir até haver ligação. As compras feitas nesse telemóvel depois de o acesso ser terminado são recusadas pelo servidor; quem alterasse à mão o armazenamento do navegador poderia tirar-lhes a marca do telemóvel, mas para as enviar precisaria na mesma de uma sessão válida (palavra-passe), que fica no registo de atividade.
- **Fornecedores de demonstração por marca** (Coca-Cola, Sumol+Compal, Super Bock, Luso, Olá, Ferrero, Mars, Nestlé, Matutano, Pringles, Salgados, Lanches): são estimativas, tal como os preços e as quantidades.
- **Dados simulados:** fornecedores, horários, preços, tamanhos das caixas (exceto a Super Bock, grade de 24) e as quantidades das receitas de terça a sábado (marcadas "rever").
- **Acesso de fora pelo Tailscale:** cada telemóvel precisa da app Tailscale instalada e ligada. Sem Internet no telemóvel, só se vê a lista guardada e as compras sincronizam depois. Não foi testado aqui com uma conta Tailscale real (só a aplicação, em localhost).
- **A fila offline usa `localStorage`** (produto, quantidade e preço; sem palavras-passe). O token da checklist sem login também fica em `localStorage` (só dá acesso à checklist e é revogável).
