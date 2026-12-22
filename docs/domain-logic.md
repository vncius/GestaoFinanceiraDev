# Lógica de domínio: fatura de cartão e lançamentos recorrentes

Este documento centraliza as duas regras de negócio mais não-óbvias do sistema, que hoje só existem espalhadas em comentários inline. Ambas vivem no backend, em `backend/src/modules/`.

## Convenções gerais

- **Datas**: sempre que uma data ISO precisa ser decomposta em ano/mês/dia, o código faz isso via `string.slice(0, 10).split('-')` (`monthYearOf` em `shared/utils/date.utils.ts`), nunca via `new Date(iso).getMonth()`. Passar por `Date` sofre o deslocamento de fuso horário: `new Date('2026-06-01T00:00:00.000Z')` em UTC-3 vira 31/05 21:00 local, o que classificaria um lançamento do dia 1º de junho como maio.
- **Dinheiro**: todo valor monetário é um inteiro em centavos. `toCents`/`fromCents`/`formatCurrency` em `shared/utils/money.utils.ts`.

## 1. Fatura de cartão de crédito

Módulo: `backend/src/modules/credit-cards/credit-cards.service.ts`.

### 1.1 Em qual fatura uma compra cai

Toda compra tem uma `purchaseDate` e o cartão tem um `closingDay` (dia do fechamento, 1–28). `getInvoiceMonth` decide o mês/ano da fatura:

- Se o dia da compra é **< closingDay**, a compra entra na fatura do mês corrente.
- Se é **≥ closingDay**, entra na fatura do mês seguinte (rolando o ano se for compra em dezembro). O próprio dia do fechamento já conta como início do ciclo seguinte (é assim que os bancos exportam o OFX: `DTSTART` do extrato coincide com o dia do fechamento anterior).

```ts
private getInvoiceMonth(purchaseDateISO: string, closingDay: number): { month: number; year: number }
```

Cada `CreditCardEntry` grava o `closingDayUsed` no momento da criação. Uma compra parcelada recriada depois (`updateEntry`) usa esse valor congelado, **não** o `closingDay` atual do cartão — o fechamento pode ter mudado desde a compra original, mas o parcelamento já em andamento não deve pular de mês retroativamente.

### 1.2 Parcelamento

`createEntry`/`updateEntry` dividem `totalAmount` em `count` parcelas: `base = floor(totalAmount / count)`, e o resto da divisão inteira é somado à **primeira** parcela (`amount = base + (i === 0 ? remainder : 0)`), para que a soma das parcelas seja sempre exatamente `totalAmount` sem perder centavos.

Cada parcela `i` cai no mês `addMonths(firstMonth, firstYear, i)` — mês da primeira parcela + i meses.

### 1.3 Faturas são criadas sob demanda

Não existe uma tabela de "todas as faturas futuras". `findOrCreateInvoice(cardId, month, year, dueDay)` busca a fatura daquele cartão+mês e cria uma nova (com `totalAmount: 0`, status `OPEN`) se não existir. O total da fatura (`recalcInvoiceTotal`/`recalcInvoiceTotals`) é recalculado somando as parcelas não-canceladas vinculadas a ela, toda vez que uma parcela é criada, cancelada ou uma fatura é estornada.

### 1.4 Lançamentos fixos (assinaturas) no cartão

Um `CreditCardEntry` do tipo `FIXED` (ex.: assinatura mensal) representa uma recorrência por tempo indeterminado. Diferente de um parcelamento (que já nasce com todas as `N` parcelas), um lançamento fixo só tem a parcela do mês em que foi criado — as próximas são geradas **sob demanda**, em `ensureFixedInstallments`, toda vez que o usuário navega até um mês (`findAll`/`getCardFlow`):

1. Encontra a última parcela existente da entry (`lastMonth`/`lastYear`).
2. Se já cobre o mês pedido (`targetMonth`/`targetYear`), não faz nada.
3. Caso contrário, gera uma parcela para cada mês entre a última existente e o mês alvo (todas com o mesmo `amount = entry.totalAmount`, já que não há parcelamento).

Isso significa que **o histórico de parcelas de um lançamento fixo cresce conforme o usuário navega no tempo**, não é pré-gerado.

### 1.5 Exclusão de lançamento fixo: escopo

Como um lançamento fixo é "infinito", excluir precisa de um escopo (`deleteFixedEntry`):

- `CURRENT`: cancela só a parcela do mês de referência informado. A recorrência continua ativa para os meses seguintes.
- `CURRENT_AND_FUTURE`: cancela a parcela do mês de referência em diante e marca a entry como `active: false`, encerrando a recorrência. Meses **anteriores** ao de referência nunca são alterados — o histórico já lançado/pago é imutável.

O mesmo padrão de escopo (`CURRENT` vs `CURRENT_AND_FUTURE`) se repete em pagamentos, gastos extraordinários e recebíveis fixos (ver seção 2).

## 2. Lançamentos recorrentes (fixos) fora do cartão

Módulo: `backend/src/modules/cash-flow/cash-flow.service.ts` (`ensureFixedTransactions`) — agnóstico ao `TransactionType`, materializa a recorrência de `PAYMENT`, `EXTRA_EXPENSE` e `INCOME` igualmente (o antigo módulo `receivables`, que tinha sua própria implementação equivalente, foi removido no refactor de contas PF/PJ, entrega E3 — ver `docs/refactor-contas-pf-pj.md`; entradas nativas no fluxo de caixa já usam este mesmo mecanismo).

Um lançamento com `recurrence: FIXED` também é gerado sob demanda, mas por um mecanismo ligeiramente diferente do cartão, porque aqui não existe um "dia de fechamento": a recorrência é ancorada no **dia do mês da primeira ocorrência da série**.

1. Todos os lançamentos fixos são agrupados por `recurringGroupId` (o id do lançamento raiz da série; `null` para lançamentos `UNIQUE`).
2. Dentro de cada grupo, encontra a ocorrência mais recente (`latest`) e a mais antiga (`anchor`, cujo dia do mês é o "ancorador" — `anchorDay`).
3. Se `latest.recurringActive === false`, a série foi encerrada por um delete `CURRENT_AND_FUTURE` — não gera mais nada.
4. Se o mês de `latest` já é ≥ ao mês pedido, nada a fazer.
5. Caso contrário, cria uma ocorrência por mês entre `latest` e o mês pedido, todas com o dia `anchorDay` (com `addMonths(..., anchorDay)`, que faz clamp para o último dia do mês em meses mais curtos — ex.: ancorado no dia 31, fevereiro usa dia 28/29).

Cada nova ocorrência copia os dados de `latest` (categoria, valor, conta, etc.), com `status` resetado para pendente/esperado e o mesmo `recurringGroupId`.

Isso roda toda vez que `GET /cash-flow` é chamado para um mês (`ensureFixedTransactions`), então a série "alcança" o mês pedido antes de qualquer leitura ou escrita subsequente.

### Parcelamento em conta

Com `installmentsCount` (2 a 480) na criação, `createWithInstallments` grava a série inteira de uma vez, uma parcela por mês no dia da primeira (com clamp em meses curtos); `amount` é o valor de **cada parcela**, não o total. As parcelas são `FIXED` com `recurringActive: false`, então o mecanismo acima nunca gera meses além da última, e edição/exclusão com escopo funcionam igual às fixas. `installmentNumber`/`totalInstallments` distinguem parcela de lançamento fixo na interface e no relatório. Entrada com nota fiscal não pode ser parcelada (`transaction.invoiceCannotInstall`).

## 3. Resumo do mês (Início, Movimentações e Relatório)

Regra única em `frontend/src/utils/month-summary.ts` (`summarizeMonth`), sobre o `CashFlowSummary` do backend:

- **Entrou** = entradas recebidas. **Saiu** = pagamentos + gastos fora do comum + faturas pagas.
- **Transferência não é ganho nem gasto**: aparece à parte como "Entre suas contas" (recebidas − enviadas) e só quando ≠ 0. Na visão "Todas as contas", transferências entre duas contas ativas se anulam e somem da lista.
- **Saldo** = saldo inicial + entrou − saiu ± entre suas contas (= `realizedBalance`).
- **Falta receber / Falta pagar** = pendentes **só do mês selecionado** (`pendingIncome`/`pendingExpenses`; faturas com total 0 não contam).
- **Previsto** = `projectedBalance` = saldo realizado + tudo que ainda está pendente no intervalo. Em mês futuro o intervalo vai do mês atual até o selecionado, e a interface diz isso explicitamente ("Previstos acumulados de out/26 a dez/26").

## 4. Imposto sobre nota fiscal ("Imposto a pagar")

Plano e decisões em `docs/plano-imposto-nf.md` (revisa a D2 de `docs/refactor-contas-pf-pj.md`). Recálculo implementado no backend (`CashFlowService.syncInvoiceTax`, I3); bloqueios na I4; telas a partir da I6. Esta seção é atualizada a cada entrega.

- Uma entrada é **NF** quando tem `taxRateBps` (alíquota em centésimos de ponto percentual, 600 = 6,00%) e `issueDate` (data de emissão). A data de recebimento continua sendo `expectedDate` e define o fluxo de caixa.
- Competência = **mês de emissão**. O imposto vence no mês seguinte (dia `invoiceTaxDueDay` da conta, padrão 20).
- Gera-se **uma despesa por conta da NF + mês de competência** (`PAYMENT`, `originType = INVOICE_TAX`, `originId = "<accountId>:<AAAA-MM>"`), como a fatura de cartão: criada sob demanda e recalculada do zero, nunca incrementada.
- Valor = soma de `round(valor × alíquota)` por NF, só NFs pendentes ou recebidas (canceladas e revertidas ficam de fora). Sem NFs, a despesa é cancelada; NF nova a reativa.
- A despesa não pode ser excluída nem ter o valor editado; o vencimento, a conta pagadora e as observações sim. Com o imposto pago, as NFs do mês ficam travadas até desmarcar o pagamento.
