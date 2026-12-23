# Análise 1 — como o código atual organiza o dinheiro

Levantamento só de leitura em 2026-12-22 (sem rodar o app nem acessar o banco). Caminhos:
`B/` = `backend/src/modules/`, `F/` = `frontend/src/`, `CF` = `B/cash-flow/cash-flow.service.ts`.

## 1. Contas

- Modelo: nome, `accountTypeId`, saldo inicial, `active`, regra de reserva automática e de imposto sobre NF (`B/accounts/accounts.types.ts:1-21`).
- "Tipo" é só um rótulo livre (`B/account-types/account-types.types.ts:1-8`); nenhum cálculo o usa. Um tenant novo recebe "Conta Principal" e "Reserva de Emergência" (`B/tenant-bootstrap/tenant-bootstrap.service.ts:6-7`).
- Saldo não é gravado: saldo inicial + tudo `PAID`/`RECEIVED` com a conta como destino, menos como origem (`backend/src/shared/utils/balance.utils.ts:22-52`). `initialBalanceDate` é ignorado no cálculo. Pagar uma fatura grava uma transação `CREDIT_CARD_PAYMENT` na conta pagadora (`B/credit-cards/credit-cards.service.ts:750-771`), por isso entra nesse saldo.
- Saldo inicial não pode ser negativo (`B/accounts/accounts.schemas.ts:6`).
- **Não há exclusão, só desativação** (`active: false`, `B/accounts/accounts.service.ts:89-103`). Só é bloqueada se a conta paga fatura de cartão ativo (`:91-101`). Saldo diferente de zero, pendências e recorrências **não** bloqueiam. Não há reativação pela API (`update` exige conta ativa, `:18-24`, `:54-55`).

O que acontece ao desativar a PJ (lido no código, não testado):

| Onde | Efeito |
|---|---|
| Movimentações "Todas as contas" | Histórico e pendências da PJ **somem** (só contas ativas, `CF:171-173`). Transferências com contas ativas ficam, com o nome da PJ (`CF:175-177`, `:313`). |
| Relatório do extrato | Mesmo recorte (`B/reports/reports.service.ts:44-45`). |
| Saldo total do Início | Deixa de somar o que sobrou na PJ (`B/dashboard/dashboard.service.ts:77`, `:118-127`). |
| Início: vencimentos, alertas, evolução e categorias | No consolidado **continuam incluindo** a PJ (`matchesScope` não filtra inativas, `dashboard.service.ts:83-84`, `:147-163`, `:222-340`). Os números divergem de Movimentações. |
| Recorrências fixas da PJ | **Continuam sendo geradas** todo mês (`CF:985-1047` não olha a conta): viram "atrasados" no Início que não aparecem em Movimentações. |
| Reserva automática apontando para ela | Fica inerte, sem aviso (`CF:611-612`). |

Para aposentar a PJ sem sujeira: encerrar as séries fixas, resolver pendências e transferir o saldo **antes** de desativar. Nada no código conduz isso.

## 2. Metas, reservas, orçamento, envelopes

- **Metas, orçamento e envelopes não existem** (busca no código). `TransactionType.RESERVE` e `ADJUSTMENT` estão no enum sem uso (`B/financial-transactions/financial-transactions.types.ts:10-12`).
- O que existe é a **reserva automática** entre contas: a conta de origem guarda % e destino (`accounts.types.ts:9-15`); ao receber uma entrada nasce uma transferência já efetivada, descrita "Reserva automática — …" (`CF:602-626`). Reverter ou excluir a entrada desfaz (`CF:564-589`). Editar o valor de entrada já recebida não recalcula (`CF:599-600`).
- Limites: uma regra por conta de origem, um destino, só percentual (sem valor fixo mensal).
- Telas: cadastro da conta (`F/pages/Settings/Settings.tsx:481-490`), selo na linha da lista (`F/pages/CashFlow/components/MovementsList.tsx:141`), ícone em "saldos por conta" no Início, só em "Todas" (`F/pages/Dashboard/Dashboard.tsx:430-441`, `:524`), onboarding. "É reserva" = "é destino de alguma regra ativa" (`dashboard.service.ts:113-117`); uma conta de reserva alimentada à mão não é marcada.

## 3. Transferências

- **Dois registros** `TRANSFER` com o mesmo `transferGroupId`: perna de saída (só `sourceAccountId`) e de entrada (só `targetAccountId`), gravadas juntas (`B/transfers/transfers.service.ts:74-123`).
- Data de hoje ou passada nasce efetivada; futura nasce `PENDING` (`:93-98`). São sempre únicas, **sem recorrência**, sem categoria (`:79`, `:86-88`). Efetivar grava as duas (`:192-213`); excluir só se pendente, vira `CANCELED` (`:171-187`).
- Lista por conta: aparece a perna da conta, com "de/para" (`CF:313-344`). No consolidado, transferência **entre duas contas ativas não aparece** (`CF:175-177`). Ou seja, "guardei dinheiro na reserva" é invisível na visão "Todas".
- Totais: fora de Entrou/Saiu e de Falta pagar/receber (`CF:421-434`); ficam em campos próprios e entram só nos saldos (`CF:351-390`, `:412-419`, `:483-490`). Na barra, linha "Entre suas contas" (`F/pages/CashFlow/components/SummaryBar.tsx:67-75`). Somem da lista com o filtro Entradas/Saídas (`F/pages/CashFlow/CashFlow.tsx:524`).
- **Transferência pendente não aparece** em vencimentos do Início (`dashboard.service.ts:141-154`) nem conta como obrigação.

## 4. Contas a pagar e recorrências

- Não há entidade "conta a pagar": é uma `FinancialTransaction` `PAYMENT`/`EXTRA_EXPENSE` `PENDING` com `sourceAccountId` e categoria obrigatória (`CF:708-741`, `B/cash-flow/cash-flow.schemas.ts:31-39`).
- Fluxo: criar → pagar (joinha) → `PAID`; reverter volta a `PENDING` (`CF:1055-1098`). Ao pagar, `expectedDate = actualDate informado ?? expectedDate` e `actualDate` recebe o instante do clique (`CF:1081-1094`); a tela não envia data.
- Fixo mensal: `recurrence: FIXED` + `recurringGroupId`; as ocorrências são criadas sob demanda ao abrir um mês (`CF:194-195`, `:985-1047`). Editar/excluir com escopo "atual" ou "atual e futuras" (`CF:813-890`, `:943-979`). Parcelamento cria a série inteira de uma vez (`CF:746-770`).
- Reaproveitável para um "me pagar" mensal:
  - a série fixa (geração, escopo, encerramento) é agnóstica ao tipo (`CF:983-984`), mas copia o último registro (`CF:1030-1041`): uma transferência fixa exigiria gerar **o par** com um `transferGroupId` novo, o que o código atual não faz;
  - par pendente + efetivar pelo joinha já existe (`transfers.service.ts:98-123`, `:192-213`);
  - "lançamento derivado ligado à origem" já existe duas vezes (reserva automática, `CF:602-626`; imposto, `CF:1213-1254`);
  - atrasados/a vencer da lista já aceitam transferência pendente (`F/pages/CashFlow/movements.ts:183-191`); resumo e Início, não.
- Se o "me pagar" for um `PAYMENT` comum, aparece como obrigação em todo lugar de graça, mas conta como **gasto** (Saiu, categorias, evolução) e não credita reserva nenhuma.

## 5. Tela de Movimentações

- Componente: `F/pages/CashFlow/CashFlow.tsx` + `components/MovementsList.tsx` + `movements.ts`.
- Endpoint: `GET /cash-flow?month&year[&accountId]` (`B/cash-flow/cash-flow.routes.ts:9`, `cash-flow.controller.ts:19-25`), que devolve cinco listas separadas (`CF:449-463`). Compras de cartão vêm de outra chamada, só com filtro de categoria (`CashFlow.tsx:74-78`).
- **Sem paginação**; o recorte é o mês de `expectedDate` (faturas: mês da fatura, `CF:251-253`).
- Ordenação **só no cliente** (o servidor devolve na ordem do Mongo, `backend/src/shared/persistence/mongo-store.ts:77-80`): três grupos, **Atrasados → A vencer → Concluídos**; dentro de cada um, data **crescente** (dia de `expectedDate`; fatura usa `dueDate`), desempate por **descrição** alfabética (`movements.ts:183-191`).
- Filtros: Todos/Entradas/Saídas, categorias, busca, tipo (fixo, fora do comum, fatura, transferência) (`movements.ts:227-261`, `CashFlow.tsx:347-373`). Agrupamento: só por situação. "Concluídos" começa **recolhido** (`CashFlow.tsx:683`).
- Misturado na mesma lista: previsto e realizado, entradas, pagamentos, gastos fora do comum, transferências (manuais e automáticas), faturas como uma linha, parcelas, "Imposto a pagar" (`movements.ts:89-166`).

Por que parece fora de ordem:
1. A data recomeça três vezes (um bloco por situação); marcar o joinha faz a linha pular para outro bloco.
2. Ordem do mais antigo para o mais novo, o contrário de um extrato de banco.
3. No mesmo dia, ordem alfabética, sem relação com quando foi lançado; entradas e saídas se intercalam.
4. A data mostrada é a **prevista**, não a do pagamento: pagar adiantado ou atrasado não muda a posição, e `actualDate` não aparece na lista (`movements.ts:73`; `CF:1081-1092`).
5. Com filtro de categoria, compras do cartão mostram a data da compra mas ordenam pelo vencimento da fatura (`movements.ts:142-143`): datas visivelmente embaralhadas.
6. Em "Todas as contas" não há agrupamento por conta, só um selo na linha (`MovementsList.tsx:125`).

Não há saldo corrente por linha nem visão cronológica única.

## 6. PJ / pessoal

- **Não há campo nem conceito formal**: a separação PF/PJ é "uma conta para cada" (`docs/refactor-contas-pf-pj.md`, E1–E9; `B/onboarding/onboarding-prompts.ts:27`).
- Vestígios: slogan "Controle PJ / Pessoal" (`F/locales/pt/layout.json:3`), categoria padrão "Projeto PJ" (`tenant-bootstrap.service.ts:11`), imposto sobre NF ligável por conta (`accounts.types.ts:16-19`, um "Imposto a pagar" por conta + mês, `CF:72-78`).
- Interface: seletor de conta / "Todas as contas" (`F/contexts/AccountContext.tsx:88-89`). Categorias, cartões e configurações são globais ao tenant.
- Consequência: a PJ pode deixar de ser usada sem mudar modelo; as NFs e impostos antigos continuam presos a ela.

## 7. O que os documentos já dizem

- `docs/backlog.md` **B1 — caixinhas**: reservas "apenas para visualização do patrimônio total (não entram no fluxo do dia a dia)", saldo ajustado à mão com histórico (data, anterior, novo, motivo). **Atenção:** difere da ideia atual (reserva alimentada por um "me pagar" mensal, que entra no fluxo). A proposta precisa reconciliar as duas.
- `docs/backlog.md` **B2**: relatório mensal com IA; depende de valor planejado por categoria/mês, que não existe.
- `docs/plano-simplificacao-ux.md`: transferência não é ganho nem gasto (D2, `:69-72`); lista única Atrasados → A vencer → Concluídos, por data (D8, `:114`); seletor sem saldo por conta (`:436`); esconder o que o perfil não usa (`:285`). A ordenação atual foi **decisão**, não acidente.
- `docs/refactor-contas-pf-pj.md`: conta = contexto financeiro; limites e "contas a receber" foram removidos.
- `docs/plano-imposto-nf.md`: despesa derivada por conta + competência; reserva automática independente do imposto (decisão 8, `:261`).

## Restrições para a proposta

**Fácil de estender** (sem migração)
- Ordenação, agrupamento e filtros da lista: tudo em `movements.ts`, com testes. Mostrar ou ordenar por `actualDate` também (o campo já existe; hoje guarda o instante do clique, não uma data escolhida).
- Mostrar transferências (ou só as de reserva) no consolidado: mudança em `CF:175-177`, com efeito no relatório.
- Campos opcionais novos em conta ou transação (padrão já usado por NF e parcelas, `accounts.types.ts:16-19`).

**Médio**
- Transferência recorrente ou "a pagar": gerar pares na recorrência, escopo de edição/exclusão para as duas pernas, incluir nos pendentes do resumo e do Início. Dados antigos não mudam.
- Coleção nova (reserva/objetivo): repositório, rotas, telas, backup/restauração (`B/backup/`), exclusão de conta do usuário, onboarding; texto livre pessoal entra em `encryptedFields` e `ENCRYPTED_FIELDS`. Começa vazia.

**Caro de mudar**
- A fórmula de saldo e o invariante "início do mês seguinte = saldo do anterior" (`CF:346-350`, `:436-442`), repetidos em fluxo, Início e relatório.
- `source/targetAccountId` como única noção de "onde o dinheiro está"; índices e filtros dependem disso.
- A divisão entradas/pagamentos/extras/transferências/faturas na resposta da API (`CF:449-463`), consumida por tela, "Limpar mês" e relatório.

**Migração por caminho** (sem escolher)

| Caminho | O que é | Migração |
|---|---|---|
| A. Manter reserva = conta, melhorar a apresentação | "Me pagar" como transferência fixa pendente | Nenhuma; só dados novos. |
| B. Reserva = saldo separado dentro de uma conta (envelope) | Saldo da conta não muda; há "livre" e "reservado" | Para cada conta-reserva atual: criar o objetivo, mover o saldo para a conta real (transferência ou ajuste de saldo inicial), decidir o destino do histórico `TRANSFER` (manter como histórico ou converter em aportes), desligar `autoReserve*`, desativar a conta. Desativar faz o histórico dela sumir do consolidado (seção 1). |
| C. Caixinhas só de patrimônio (B1) | Fora do fluxo, ajuste manual | Zerar/transferir as contas-reserva para fora e desativá-las; registrar o saldo como ajuste inicial da caixinha. O "me pagar" teria de ser ligado à parte. |

Em B e C há uma decisão de domínio anterior à técnica: se o dinheiro reservado continua no saldo da conta, se "me pagar" conta como gasto, e o que acontece quando o usuário gasta da reserva. Os dados reais (quantas contas-reserva, volume de transferências, pendências na PJ) ficam por conta da análise de dados.
