# Contas de utilizador: decisão final

O formulário (ponto 5) pede para comparar contas individuais e conta partilhada em **segurança**,
**rastreabilidade** e **facilidade de utilização**. O protótipo chegou a implementar as duas abordagens
(alternáveis com `USER_MODE`); a comparação mantém-se abaixo e a **decisão final** foi esta:

> **Duas contas apenas: `gerente` e `stock` (gestor de stock).** Já não existe `USER_MODE` nem criação de contas.

O `stock` é a conta usada por quem trabalha em stock, compras e vendas. O gerente continua a poder repor
palavras-passe, desbloquear/desativar contas e consultar a auditoria. Cada conta pode alterar a sua palavra-passe.

## Consequências da decisão (para a análise)

- **Rastreabilidade:** o histórico de stock e a auditoria distinguem *gerente* de *stock*, mas não *qual pessoa*
  da equipa de stock fez cada ação (limitação assumida da conta partilhada).
- **Segurança:** menos contas para gerir; contudo a palavra-passe do `stock` é conhecida por quem trabalha em stock.
  Mitigações já existentes: bloqueio por tentativas falhadas (que, nesta conta, afeta toda a equipa de stock),
  palavra-passe com mínimo de 8 caracteres, sessão curta (2 h), o gerente repõe a palavra-passe quando alguém sai,
  e as ações sensíveis (apagar produtos de encomenda, encomendas, estatísticas, utilizadores) continuam só para o gerente.
- **Facilidade de utilização:** um único login para a equipa de stock, sem contas a criar.
- **Auditoria:** o IP deixou de aparecer no ecrã e só se guarda nos eventos de início de sessão
  (login, falhado, bloqueado, recusado), que são os relevantes para segurança.

## Comparação original (referência)

| | contas individuais | conta partilhada |
|---|---|---|
| Rastreabilidade | cada ação com o nome de quem a fez | tudo aparece como a conta partilhada |
| Segurança | uma palavra-passe por pessoa; desativa-se só quem sai; bloqueio afeta só essa pessoa | palavra-passe conhecida por todos; quando alguém sai é preciso mudá-la; bloqueio afeta todos |
| Facilidade | mais contas e palavras-passe | um único login |

A evidência da comparação feita com os dois modos está em `evidencias/execucao-inicial/comparacao-modos-utilizadores.txt`
(gerada com a versão anterior do protótipo, que tinha o modo alternável).
