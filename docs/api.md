# Referência da API

Base URL em desenvolvimento: `http://localhost:3100`.

Todos os endpoints (exceto `/health`) retornam JSON. Erros de validação (Zod) retornam `400` com `{ error: 'Erro de validação', details: [{ field, message }] }`. Erros de negócio (`AppError`) retornam o `statusCode` da regra violada com `{ error: string }`.

Valores monetários são sempre inteiros em centavos, tanto no corpo das requisições quanto nas respostas.

**Autenticação e multi-tenant**: toda rota (exceto `/health` e `/auth/*`) exige um cookie de sessão válido, obtido via `POST /auth/google` (ID-token do provedor), ou um [token pessoal](#token-pessoal), que só alcança algumas rotas. O `tenantId` é resolvido a partir do JWT da sessão (ou do token) pelo `authMiddleware` — nunca de um header do cliente. Cada usuário recebe um tenant novo e vazio; a base mínima (conta principal, tipos de conta e categorias) só é criada automaticamente se o usuário optar por "Configuração Manual" no onboarding (`POST /onboarding/skip` → `backend/src/modules/tenant-bootstrap/`) — quem segue pelo assistente de IA tem essas entidades propostas/criadas pelo próprio onboarding.

**Onboarding e IA**: endpoints de `/onboarding/*` (chat conversacional, draft e confirmação da configuração inicial) estão documentados em [`docs/architecture/onboarding-ai.md`](architecture/onboarding-ai.md), não nesta referência.

- [Token pessoal](#token-pessoal)
- [Accounts](#accounts)
- [Categories](#categories)
- [Settings](#settings)
- [Cash Flow](#cash-flow)
- [Transfers](#transfers)
- [Credit Cards](#credit-cards)
- [Dashboard](#dashboard)
- [Insights](#insights)
- [Reports](#reports)
- [Backup](#backup)

---

## Token pessoal

Acesso fora do navegador, para o servidor MCP (ver [`plano-mcp.md`](plano-mcp.md), 4.1). Enviar `Authorization: Bearer gfp_...`; com esse cabeçalho o cookie é ignorado, mesmo que o token seja recusado. Requisições que não são `GET` continuam exigindo `X-Requested-With: XMLHttpRequest`.

As rotas abaixo aceitam **só o cookie**: um token não cria, lista nem revoga tokens.

| Método | Rota | Body |
|--------|------|------|
| GET    | `/api-tokens` | — `[{ id, name, scopes, status, expiresAt, lastUsedAt, createdAt }]`, do mais novo para o mais antigo, com vencidos e revogados. `status`: `active`, `expired` ou `revoked` (inclui os derrubados por "sair de todos os dispositivos") |
| POST   | `/api-tokens` | `{ name, expiresInDays?, scopes? }` — `name` até 60 caracteres; `expiresInDays` 30, 90 (padrão) ou 180; `scopes` com `read` (padrão) e/ou `propose`. Retorna `201 { token, apiToken }`; **`token` só aparece nesta resposta**. Até 10 tokens ativos por usuário (vencidos, revogados e derrubados não contam); acima disso, `409 apiToken.limitReached` com `params.max` |
| DELETE | `/api-tokens/:id` | — revoga na hora; `204` também se já estava revogado; `404 apiToken.notFound` |

O que cada escopo alcança (lista fechada em `backend/src/modules/api-tokens/api-token-routes.ts`; rota nova só entra se for escrita lá):

| Escopo | Rotas |
|---|---|
| `read` | Os `GET` de `/accounts`, `/account-types`, `/categories`, `/cash-flow`, `/credit-cards` e `/dashboard`; `GET /reports/statement` (sem o XLSX); `GET /insights/categories` e `GET /insights/recurring`; `/insights/projection` (prevista, C4) |
| `propose` | `POST /proposals`, `GET /proposals`, `GET /proposals/:id` (previstas, C5) |

| Resposta | Quando |
|---|---|
| `401 auth.invalidApiToken` | Token inexistente, vencido, revogado, de conta excluída ou anterior a "sair de todos os dispositivos". O motivo não é detalhado |
| `403 auth.consentRequired` | Aceite das políticas pendente |
| `403 auth.apiTokenRouteForbidden` | Rota fora da lista, inclusive `/auth/*` e rotas inexistentes |
| `403 auth.apiTokenMissingScope` | Falta o escopo em `params.scope` |
| `400 auth.apiTokenMonthTooFar` | `month`/`year` mais de 12 meses à frente (`params.max`): ler um mês gera os lançamentos fixos até ele. Só vale para tokens |
| `429 common.rateLimited` | Mais de 60 requisições por minuto no token, ou mais de 20 tokens recusados por minuto no IP. Traz `Retry-After` |

Auditoria: `api_token_created` e `api_token_revoked`; nos demais eventos, `details.tokenId` indica que a origem foi um token. Excluir a conta apaga os tokens; "zerar dados" não.

## Accounts

Contas (ex.: Conta Principal, Reserva de Emergência). `GET /` retorna só contas ativas.

Encerrar conta: `closedAt` (instante do encerramento) com `active = false`. Conta inativa sem `closedAt` foi desativada antes de existir o encerramento e continua fora dos consolidados. Qualquer lançamento, transferência ou pagamento novo numa conta encerrada, e reverter, excluir ou mudar valor/conta de um item dela, responde `409 account.closed` (`params.account`). Regras em [`domain-logic.md`](domain-logic.md#5-encerrar-conta).

Reserva: `isReserve` marca a conta como dinheiro separado e `heldInAccountId` diz em qual conta comum ativa ele está (`null` = fora das contas do app). Sem os campos, a conta é comum. Erros: `account.reserveHolderInvalid`, `account.reserveNeedsAccount` e `account.holdsReservesCannotMark`.

Reserva automática (refactor de contas PF/PJ, entrega E8 — ver [`docs/refactor-contas-pf-pj.md`](refactor-contas-pf-pj.md)): `autoReserveEnabled`/`autoReservePercentage`/`autoReserveTargetAccountId` ficam na conta de **origem** (não mais na conta marcada como reserva). Ao receber uma entrada nessa conta, uma transferência automática de `autoReservePercentage`% do valor é gerada para `autoReserveTargetAccountId` — ver [Transfers](#transfers). `POST /accounts` aceita a regra sem validar (fica inerte até ter destino); `PUT /accounts/:id`, ao ativar ou já ter a regra ativa, exige `autoReserveTargetAccountId` diferente do próprio id e apontando para uma conta existente e ativa (`400 account.autoReserveTargetRequired`/`account.autoReserveSameAccount`, `404 account.autoReserveTargetNotFound`).

| Método | Rota          | Body / Query                                                                 |
|--------|---------------|-------------------------------------------------------------------------------|
| GET    | `/accounts`     | —                                                                              |
| GET    | `/accounts/:id` | —                                                                              |
| POST   | `/accounts`     | `{ name, accountTypeId?, initialBalance?, initialBalanceDate?, autoReserveEnabled?, autoReservePercentage?, autoReserveTargetAccountId?, isReserve?, heldInAccountId? }` |
| PUT    | `/accounts/:id` | mesmos campos, todos opcionais                                                |
| GET    | `/accounts/inactive` | — encerradas e desativadas, com `lastMovementMonth` (`"AAAA-MM"` ou `null`) |
| GET    | `/accounts/:id/closing` | — `{ accountId, blockers: [{ kind, count, amount?, month?, year?, accountId?, items? }] }`; lista vazia = pode encerrar |
| POST   | `/accounts/:id/close` | — confere tudo de novo; `409 account.closeBlocked` se ainda houver impedimento |
| POST   | `/accounts/:id/reopen` | — vale para encerrada e desativada; `409 account.alreadyOpen` se já estiver aberta |
| GET    | `/accounts/:id/reset` | — mesmo formato de `/closing`, só com `PAYS_CARDS`, `PENDING_INVOICES` e `LAST_ACCOUNT`; lista vazia = pode resetar |
| POST   | `/accounts/:id/reset` | `{ confirm: true }` — apaga os lançamentos da conta e a desativa; irreversível; `409 account.resetBlocked` se houver impedimento. Até 5 por hora, somando com `/backup/reset` |
| GET    | `/accounts/:id/balance-updates` | — histórico de uma reserva: `{ accountId, currentBalance, updates: [{ id, date, previousBalance, balance, difference, reason }], months: [{ month, year, contributions, adjustments, direct, updatesCount, balance }] }`, do mais recente para o mais antigo. Vale também para encerrada |
| GET    | `/accounts/:id/balance-updates/preview` | `?date=AAAA-MM-DD&updateId=` — `{ previousBalance, laterMovements }`: saldo na data e o que já foi feito depois. `updateId` = a atualização em correção |
| POST   | `/accounts/:id/balance-updates` | `{ balance, date, reason? }` — `balance` ≥ 0 em centavos; a diferença é calculada no servidor. `400 account.balanceUpdateInFuture`, `account.balanceUpdateInvalidDate` ou `account.balanceUpdateNotReserve`; `409 account.closed` |
| PUT    | `/accounts/:id/balance-updates/:updateId` | mesmo corpo do POST; `404 account.balanceUpdateNotFound` |
| DELETE | `/accounts/:id/balance-updates/:updateId` | — cancela a atualização; aceita também conta que deixou de ser reserva |

Atualizações de saldo são lançamentos `ADJUSTMENT` (ver [lógica de domínio](domain-logic.md), seção 6). As datas são validadas no fuso do cabeçalho `X-Time-Zone`.

## Categories

Categorias de receita/despesa.

| Método | Rota             | Body / Query                                     |
|--------|------------------|---------------------------------------------------|
| GET    | `/categories`      | `?type=INCOME\|EXPENSE` (opcional)                 |
| GET    | `/categories/:id`  | —                                                   |
| POST   | `/categories`      | `{ name, type: 'INCOME'|'EXPENSE' }`               |
| PUT    | `/categories/:id`  | campos opcionais                                    |
| DELETE | `/categories/:id`  | — (soft delete)                                     |

## Settings

Configurações globais (singleton — sempre um único registro).

| Método | Rota        | Body / Query |
|--------|-------------|--------------|
| GET    | `/settings`   | —              |
| PUT    | `/settings`   | `{ dashboardScope?: 'CONSOLIDATED'\|'ACCOUNT' }` — `mainAccountId` foi removido (refactor de contas PF/PJ, entrega E5: cada conta agora é seu próprio contexto financeiro; ver [`docs/refactor-contas-pf-pj.md`](refactor-contas-pf-pj.md)). Limites de faturamento, período de controle e Nota Fiscal já haviam saído na E4. |

## Cash Flow

O mês atual e o "hoje" de `GET /cash-flow`, `GET /dashboard`, `GET /reports/statement` e das datas de transferência são os do cabeçalho `X-Time-Zone` (IANA; padrão `America/Sao_Paulo`).

Fluxo de caixa **por conta** (entradas, pagamentos, gastos extraordinários, transferências e faturas de cartão do mês daquela conta) + CRUD de entradas, pagamentos e gastos extraordinários. Com `accountId`, o resumo é daquela conta; sem ele, de "Todas as contas" (ativas e encerradas), com saldo e previsto só das contas comuns.

Desde a E7, `GET /cash-flow` também retorna `transfers` — a(s) perna(s) de transferência (ver [Transfers](#transfers)) que tocam a conta selecionada naquele mês, já com a contraparte resolvida (`counterpartAccountId`/`counterpartAccountName`, já que a outra perna pertence a outra conta e não aparece em nenhuma outra lista da resposta). Os totais de `summary` (`receivedIncome`/`paidPayments`/`expectedIncome`/`expectedPayments`/`realizedBalance`/`projectedBalance`) já incluem as transferências efetivadas/pendentes da conta e as detalham em `transferInflow`/`transferOutflow` (e nos `expected*`). Os demais campos do resumo (adiantados, reservas, falta guardar) estão em [`domain-logic.md`](domain-logic.md), seção 3.

`GET /cash-flow` também traz `adjustments` (`{ id, accountId, amount, date, reason }`, `amount` com sinal): as atualizações de saldo da conta no mês, vazio em "Todas as contas". `summary.adjustments` é a soma delas; em "Todas as contas", só as de contas que não são mais reserva.

`/cash-flow/income` é o CRUD de entrada (`FinancialTransaction` tipo `INCOME`) e a única fonte de `entries` no `GET /cash-flow`. O módulo `/receivables` foi removido (refactor de contas PF/PJ, entrega E3 — ver [`docs/refactor-contas-pf-pj.md`](refactor-contas-pf-pj.md)); dados antigos foram migrados para `income` pelo script `migrate-receivables-to-income` (removido do código após a migração — disponível no commit `9acc18c`).

| Método | Rota                               | Body / Query |
|--------|-------------------------------------|--------------|
| GET    | `/cash-flow`                          | `?month=&year=&accountId=` (todos obrigatórios) — dispara a geração sob demanda de ocorrências fixas antes de responder; `404 account.notFound` se a conta não existir. Imposto sobre NF: a despesa "Imposto a pagar" em `payments` traz `invoiceTaxCount` (NFs que ela soma) e cada NF em `entries` traz `invoiceTaxPaid` (imposto da competência já pago → NF travada) |
| GET    | `/cash-flow/invoice-tax/:id`          | `:id` = id da despesa "Imposto a pagar" (`originType: INVOICE_TAX`). Resposta: `{ expense, invoices: [{ id, description, amount, taxRateBps, issueDate, expectedDate, status, tax }], calculatedTotal }` — NFs pendentes/recebidas da conta + competência, ordenadas por emissão; `calculatedTotal` é a soma dos `tax` (difere de `expense.amount` quando o valor real do DAS foi informado na baixa). `404 invoiceTax.notFound` se o id não for de uma despesa de imposto |
| POST   | `/cash-flow/income`                   | `?accountId=` (obrigatório — default de `targetAccountId` quando o corpo não informa) — corpo: `{ description, categoryId, amount, expectedDate, targetAccountId?, recurrence?, installmentsCount?, notes? }` — com `installmentsCount` (2–480) cria todas as parcelas de valor `amount` e devolve a primeira |
| PUT    | `/cash-flow/income/:id`               | campos opcionais |
| DELETE | `/cash-flow/income/:id`               | `?scope=&month=&year=` (mesma regra de recorrência fixa acima) |
| POST   | `/cash-flow/income/:id/receive`       | `{ actualDate?, amountReceived? }` (opcional) — marca como `RECEIVED`; ver [Dia do pagamento](#dia-do-pagamento) |
| PUT    | `/cash-flow/income/:id/payment-date`  | `{ actualDate }` — corrige o dia de uma entrada já recebida |
| POST   | `/cash-flow/income/:id/revert`        | — volta para `PENDING` |
| POST   | `/cash-flow/payments`                 | `?accountId=` (obrigatório — default de `sourceAccountId`) — corpo: `{ description, categoryId, amount, expectedDate, sourceAccountId?, recurrence?, installmentsCount?, notes? }` — com `installmentsCount` (2–480) cria todas as parcelas de valor `amount` e devolve a primeira |
| PUT    | `/cash-flow/payments/:id`             | campos opcionais |
| DELETE | `/cash-flow/payments/:id`             | `?scope=&month=&year=` (mesma regra de recorrência fixa acima) |
| POST   | `/cash-flow/payments/:id/pay`         | `{ actualDate?, amountPaid? }` (opcional) |
| POST   | `/cash-flow/payments/:id/revert`      | — |
| PUT    | `/cash-flow/payments/:id/payment-date` | `{ actualDate }` — corrige o dia de um pagamento já pago |
| POST   | `/cash-flow/extra-expenses`           | `?accountId=` (obrigatório) — mesmo shape de `payments` |
| PUT    | `/cash-flow/extra-expenses/:id`       | idem |
| DELETE | `/cash-flow/extra-expenses/:id`       | idem |
| POST   | `/cash-flow/extra-expenses/:id/pay`   | idem |
| POST   | `/cash-flow/extra-expenses/:id/revert`| idem |
| PUT    | `/cash-flow/extra-expenses/:id/payment-date` | idem |

### Dia do pagamento

`actualDate` é o dia em que o dinheiro se moveu; `expectedDate` (vencimento, que define o mês do item) nunca muda por causa dele. Sem `actualDate` no corpo, grava o instante atual. Informado, é o dia no formato `AAAA-MM-DD` (grava meio-dia UTC) e não pode ser futuro no fuso do cabeçalho `X-Time-Zone` (IANA; padrão `America/Sao_Paulo`) — `400 transaction.invalidPaymentDate`/`transaction.paymentDateInFuture`. As rotas `payment-date` respondem `400 transaction.notSettledCannotDate` se o item não estiver efetivado.

Fatura de cartão: cartões continuam globais ao tenant (`GET /credit-cards` lista todos, de qualquer conta), mas a saída de uma fatura só aparece no fluxo da conta que a paga — `invoice.paymentAccountId ?? card.defaultPaymentAccountId`.

## Transfers

Transferência entre contas do mesmo tenant (refactor de contas PF/PJ, entrega E7 — ver [`docs/refactor-contas-pf-pj.md`](refactor-contas-pf-pj.md)). Sempre gera **duas** `FinancialTransaction` tipo `TRANSFER` ligadas por `transferGroupId` — uma saída (`sourceAccountId`, status `PAID`) na conta de origem e uma entrada (`targetAccountId`, status `RECEIVED`) na conta de destino, ambas já efetivadas na data informada (uma transferência entre contas próprias representa um movimento que já aconteceu, não uma obrigação futura; a transferência fixa mensal, abaixo, é a exceção). O identificador usado nas rotas de edição/exclusão/reversão é o `transferGroupId` do par, não o `id` de uma perna individual.

**Reserva automática (entrega E8)**: transferências também podem ser geradas automaticamente pelo `CashFlowService` — `originType: AUTO_RESERVE` em vez de `TRANSFER` — quando `POST /cash-flow/income/:id/receive` confirma uma entrada numa conta com regra ativa (ver [Accounts](#accounts)). O par nasce com `originId` apontando para a entrada que o originou; reverter essa entrada (`POST /cash-flow/income/:id/revert`) reverte o par em cascata, e recebê-la de novo reconfirma o mesmo par (sem duplicar) com o valor recalculado. Endpoints deste módulo funcionam sobre esses pares como qualquer outro, mas normalmente não precisam ser chamados diretamente para eles — o ciclo de vida é o da entrada de origem. `GET /cash-flow` marca essas pernas com `isAutoReserve: true`.

**Transferência fixa mensal**: com `recurrence: "FIXED"` o par nasce sempre pendente e se repete todo mês. Cada mês tem um `transferGroupId` próprio e o mesmo `recurringGroupId`, e é gerado quando `GET /cash-flow` ou `GET /dashboard` chega nele (ver [`docs/domain-logic.md`](domain-logic.md)). Editar e excluir exigem `?scope=CURRENT|CURRENT_AND_FUTURE` (`400 transaction.updateScopeRequired`/`transaction.deleteScopeRequired` sem ele); o escopo vale para as duas pernas e não altera meses já efetivados.

| Método | Rota                          | Body / Query |
|--------|-------------------------------|--------------|
| POST   | `/transfers`                    | `{ sourceAccountId, targetAccountId, amount, date, description, notes?, recurrence? }` — `400 transfer.sameAccount` se as contas forem iguais; `404 transfer.sourceAccountNotFound`/`transfer.targetAccountNotFound` se alguma conta não existir ou estiver inativa |
| PUT    | `/transfers/:transferGroupId`   | `?scope=` (obrigatório na fixa) — campos opcionais (mesmo shape do POST, sem `recurrence`) — aplicados às duas pernas |
| DELETE | `/transfers/:transferGroupId`   | `?scope=` (obrigatório na fixa) — `400 transfer.settledCannotDelete` se as pernas ainda estiverem efetivadas — reverta primeiro |
| POST   | `/transfers/:transferGroupId/settle` | `{ actualDate? }` — efetiva as duas pernas |
| PUT    | `/transfers/:transferGroupId/payment-date` | `{ actualDate }` — corrige o dia nas duas pernas |
| POST   | `/transfers/:transferGroupId/revert` | volta as duas pernas para `PENDING` (`actualDate: null`) — `400 transfer.notSettledCannotRevert` se já não estiverem efetivadas |

## Credit Cards

Cartões, lançamentos (à vista/parcelado/fixo), fatura por mês. Ver [`docs/domain-logic.md`](domain-logic.md) para a regra de fechamento/parcelamento/recorrência.

| Método | Rota                                          | Body / Query |
|--------|------------------------------------------------|--------------|
| GET    | `/credit-cards`                                   | `?month=&year=` (opcionais — default é o mês atual) |
| POST   | `/credit-cards`                                   | `{ name, bank, closingDay, dueDay, limit?, defaultPaymentAccountId? }` |
| PUT    | `/credit-cards/:id`                               | campos opcionais |
| DELETE | `/credit-cards/:id`                               | — (soft delete) |
| GET    | `/credit-cards/:id/flow`                          | `?month=&year=` (obrigatórios) — parcelas + fatura daquele mês |
| POST   | `/credit-cards/:id/entries`                       | `{ description, expenseCategoryId, totalAmount, purchaseDate, entryType: 'CASH'\|'INSTALLMENT'\|'FIXED', installmentsCount? (≥2, obrigatório se INSTALLMENT), notes? }` |
| PUT    | `/credit-cards/:id/entries/:entryId`              | campos opcionais — mudar `totalAmount`/`purchaseDate`/`entryType`/`installmentsCount` recria as parcelas |
| DELETE | `/credit-cards/:id/entries/:entryId`              | `?scope=CURRENT\|CURRENT_AND_FUTURE&month=&year=` obrigatórios se a entry for `FIXED` |
| POST   | `/credit-cards/:id/invoices/:invoiceId/pay`       | `{ paymentAccountId?, actualDate? }` (opcional) — ver [Dia do pagamento](#dia-do-pagamento) |
| PUT    | `/credit-cards/:id/invoices/:invoiceId/payment-date` | `{ actualDate }` — corrige o dia de uma fatura paga |
| POST   | `/credit-cards/:id/invoices/:invoiceId/revert`    | — reverte fatura paga |

## Dashboard

Agregações para a tela inicial (saldos, resumo do mês, alertas, vencimentos próximos, evolução mensal, breakdown por categoria).

| Método | Rota         | Query |
|--------|--------------|-------|
| GET    | `/dashboard`   | `?month=&year=&upcomingDays=` (default 15) `&evolutionMonths=` (default 6) `&accountId=` — todos opcionais, exceto `accountId` quando `settings.dashboardScope === 'ACCOUNT'` (`400 dashboard.accountRequired` se faltar). Em `CONSOLIDATED` (default), `monthSummary`/`upcomingDues`/`alerts`/`monthlyEvolution`/`categoryBreakdown` somam todas as contas ativas e encerradas; em `ACCOUNT`, são só da conta informada. `accounts` traz `list` (com `isReserve`, `heldInAccountId` e `reserved`, o que está guardado naquela conta), `freeBalance`, `reservedBalance` e `totalBalance` (soma dos dois): sem `accountId`, de todas as contas ativas; com ele, da conta e das reservas guardadas nela. `upcomingDues` inclui transferências pendentes (`SAVING` = guardar, `TRANSFER` = entre contas comuns). |

## Insights

Análises prontas, só leitura: nenhuma rota daqui grava, nem gera lançamentos fixos. O mês em andamento é o do cabeçalho `X-Time-Zone`.

| Método | Rota | Query / resposta |
|--------|------|------------------|
| GET    | `/insights/categories` | `?months=` (1 a 12, padrão 6): meses fechados a comparar. Retorna `{ closedMonths: [{ month, year }], currentMonth: { month, year }, total, categories }`. |
| GET    | `/insights/recurring` | `?months=` (1 a 12, padrão 6): próximos meses a somar, a partir do seguinte ao atual. Retorna `{ currentMonth, fixedIncome, fixedExpenses, installments, incomeInstallments, fixedTransfers, upcomingMonths }`. |

### `/insights/categories`

`total` e cada item de `categories` (que tem também `categoryId`, ou `null`, e `categoryName`) trazem, em centavos:

- `byMonth`: gasto de cada mês de `closedMonths`, na mesma ordem (do mais antigo ao mais recente).
- `currentMonth`: gasto do mês em andamento, parcial. Não entra na média nem na variação.
- `average`: média de `byMonth`; `null` sem mês fechado.
- `variation`: último mês fechado menos a média (que inclui esse mês); `null` com menos de dois meses fechados.
- `variationPercent`: a mesma variação em %, com uma casa; `null` também quando a média não é positiva.

`closedMonths` começa no primeiro mês da janela com gasto pago e pode ter menos meses do que o pedido. O critério é o de `categoryBreakdown.expenses` do Dashboard: só o que foi pago, pelo mês previsto, em todas as contas e reservas; compras do cartão na categoria delas, no mês da fatura, só depois de paga.

### `/insights/recurring`

Valores em centavos. Itens de conta e de cartão trazem `description`, `source` (`ACCOUNT` ou `CARD`), `sourceName`, `categoryId` (ou `null`) e `categoryName`.

- `fixedIncome` e `fixedExpenses`: séries que continuam, com `amount` (o valor que os próximos meses copiam) e `day` (no cartão, o vencimento da fatura).
- `installments` (gastos) e `incomeInstallments` (a receber, só em conta): parcelamentos com algo em aberto. `totalInstallments`; `nextNumber`, `nextMonth` e `amount` da próxima parcela sem pagamento; `remainingCount` e `remainingAmount`, com as atrasadas e a do mês atual; `overdueCount`, quantas são de meses anteriores; `endMonth`, o mês da última não cancelada. No cartão, a parcela só deixa de faltar quando a fatura é marcada como paga.
- `fixedTransfers`: transferências fixas que continuam. `amount`, `day`, `fromAccountName`, `toAccountName` e `direction` (`TO_RESERVE`, `FROM_RESERVE` ou `BETWEEN_ACCOUNTS`).
- `upcomingMonths`: por mês, `total` = `fixedExpenses` + `installments`. Fora do total: `income` (entradas fixas e parcelas a receber), `toReserves`, `fromReserves` e `betweenAccounts`.

Mês já gravado vale como está: o que foi editado, excluído ou pago adiantado não é recalculado, e o que uma série encerrada deixou pendente ainda conta. O cartão entra pelas compras fixas e parceladas, nunca pelo total da fatura. Não entram: compras à vista, contas avulsas, imposto sobre NF, reserva automática e contas desativadas sem encerramento.

## Reports

Relatório do extrato do mês (ver [`docs/plano-relatorio-extrato.md`](plano-relatorio-extrato.md)). Base única do XLSX e da página de impressão. Valores em centavos.

| Método | Rota                 | Query |
|--------|----------------------|-------|
| GET    | `/reports/statement` | `?month=&year=` (obrigatórios) `&accountId=` (opcional; sem ele = todas as contas ativas e encerradas). Retorna `{ month, year, scope: { accountId, accountName }, generatedAt, summary, accounts, categories: { income, expenses }, evolution, incomes, expenses, invoices, transfers, adjustments }`. `adjustments` lista as atualizações de saldo de todas as contas do escopo, com o motivo. `summary` é o mesmo do `GET /cash-flow` no mesmo escopo; `categories` e `evolution` (12 meses, só realizado) vêm do Dashboard; `accounts` traz saldo inicial e final (realizado) do mês por conta (a encerrada só nos meses em que teve movimento ou saldo); `invoices` lista as faturas da referência com as compras (sem o crédito do pagamento nem parcelas canceladas; estorno com valor negativo e `refund: true`). No consolidado, transferências entre contas ativas ou encerradas não aparecem. Auditado como `statement_exported` (`format: 'json'`, mês, ano e escopo). |
| GET    | `/reports/statement/xlsx` | Mesma query de `/reports/statement` + `&lang=pt\|en\|es` (padrão `pt`; rótulos das abas e colunas). Retorna o `.xlsx` como anexo (`extrato-AAAA-MM-todas-as-contas.xlsx` ou `extrato-AAAA-MM-<conta-slug>.xlsx`) com as abas Resumo, Entradas, Saídas, Cartões, Transferências, Categorias e Evolução, mais Saldo atualizado quando houver. Auditado como `statement_exported` (`format: 'xlsx'`). |

## Backup

Backup completo, exportação de lançamentos em CSV e importação de extrato bancário (CSV/OFX). Todos os dados são escopados pelo tenant da requisição.

| Método | Rota                       | Body / Query |
|--------|----------------------------|--------------|
| GET    | `/backup/export`             | — retorna `{ version, exportedAt, data: { accounts, categories, settings, financialTransactions, creditCards, creditCardEntries, creditCardInstallments, creditCardInvoices } }` como download |
| POST   | `/backup/import`              | `{ confirm: true, bundle }` — **destrutivo**: substitui todos os dados do tenant pelos do bundle. `tenantId` de cada registro é sempre re-carimbado com o tenant de quem importa, nunca confia no valor do arquivo. Bundles antigos com a chave `receivables` continuam aceitos (ignorada) |
| GET    | `/backup/export-csv`          | `?from=YYYY-MM-DD&to=YYYY-MM-DD` ou `?all=true` — CSV (delimitador `;`) com todos os `FinancialTransaction` do período |
| POST   | `/backup/statement/parse`     | `{ filename, content }` — detecta CSV vs OFX pela extensão/conteúdo, retorna `{ entries: [{ date, description, amount, type, possibleDuplicate }] }` **sem persistir** |
| POST   | `/backup/statement/import`    | `{ accountId, entries }` — cria um `FinancialTransaction` por entrada revisada na pré-visualização |
