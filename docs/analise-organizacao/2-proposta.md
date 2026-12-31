# Proposta: organizar o app para o dia a dia

Escrita em 2026-12-22, a partir do [levantamento do código](1-codigo.md) e do relatório de dados reais (fora do repositório). As sete etapas já foram implementadas (ver [Status](#status)); o texto abaixo descreve o app como era antes delas.

## Resumo

- **Conta** é onde o dinheiro entra e sai. **Reserva** é uma parte que você separou. **Categoria** é o motivo do gasto.
- Aposentadoria, reserva da família e reserva do caminhão deixam de ser contas e viram **reservas**. O app passa a mostrar quanto está **livre** e quanto está **reservado**.
- "Me pagar" vira uma **obrigação do mês**: aparece como pendente, você marca como feita e o dinheiro passa de livre para reservado. Não conta como gasto.
- A **Conta PJ** só é encerrada com saldo zero e nada pendente. **Não a desative agora**: o histórico dela sumiria de "Todas as contas".
- **Movimentações** passa a ter dois blocos: o que falta fazer e o que já aconteceu, do mais recente para o mais antigo, com a data em que foi pago.
- Os dois totais diferentes no Início **são um erro do app**: "Saldo hoje" ignora o que você já pagou de meses seguintes. Nenhum dado foi perdido.
- São sete etapas pequenas. As duas primeiras arrumam a lista e o saldo; nenhuma exige converter dados antigos.
- Das quatro decisões da seção 7, duas já foram tomadas (Marketplace e ordem da lista).

## Status

| Etapa | Situação |
|---|---|
| 1. Movimentações em ordem | Implementada em 2026-12-22 |
| 2. Saldo de hoje correto | Implementada em 2026-12-22 |
| 3. Reservas, livre × reservado | Implementada em 2026-12-22 |
| 4. Aporte mensal como obrigação | Implementada em 2026-12-22 |
| 5. Ver por categoria ou conta, e data do pagamento | Implementada em 2026-12-22 |
| 6. Encerrar conta sem perder histórico | Implementada em 2026-12-22 |
| 7. Ajuste da reserva com histórico | Implementada em 2026-12-23 |

## 1. O modelo

Para saber onde algo entra, faça as perguntas nesta ordem e pare no primeiro "sim":

1. **Tem extrato próprio no banco, ou é um negócio que recebe e paga por conta própria?** → **Conta.** Ex.: Conta Principal, Caminhão (MEI).
2. **É um dinheiro separado, esperando a hora de ser usado?** → **Reserva.** Ex.: Aposentadoria.
3. **É só o motivo de um gasto ou de uma entrada?** → **Categoria.** Ex.: Combustível, Saúde.

Os nomes podem conviver: o conserto do caminhão tem *categoria* Caminhão e pode ser pago com a *Reserva* do caminhão.

### Como a reserva funciona

Cada reserva diz onde o dinheiro está guardado. Exemplo fictício: o banco mostra 5.000 e você separou 2.000 para a família.

```
Conta Principal — no banco: 5.000
   livre ................ 3.000
   Reserva da família ... 2.000
```

| Situação | O que você faz no app | O que muda |
|---|---|---|
| Separar o dinheiro do mês | Marca "Guardar: Aposentadoria" como feito | Livre diminui, reservado aumenta. Não é gasto. |
| O dinheiro da reserva vai de fato para outro banco ou investimento | Troca o "guardada em" da reserva | O "no banco" da conta antiga diminui. A reserva não muda e nada vira gasto. |
| Gastar da reserva | Lança a despesa escolhendo a reserva em vez da conta | A reserva diminui e o gasto conta **uma vez**, no dia em que aconteceu. O livre não muda. |
| O gasto foi no cartão | Ao pagar a fatura, devolve o valor da reserva para o livre | A fatura já é o gasto; a devolução não conta como entrada. |
| Rendimento ou diferença com o banco | Ajusta o saldo da reserva, com motivo | Fica no histórico da reserva, fora do Entrou/Saiu. |
| Livre ficou negativo | O app avisa | Você reservou mais do que tem. |

### Por que este caminho

Sua ideia, "ser como uma conta, mas contar como saldo", serve quase ao pé da letra. Por dentro, a reserva continua sendo uma conta com a marca "reserva", mas some da lista de contas e aparece como parte do saldo. Os cálculos atuais continuam valendo e a marca pode ser desfeita.

| Alternativa | Por que perde |
|---|---|
| Continuar com uma conta por objetivo | O saldo da Principal não bate com o banco e nada mostra o que está livre. |
| Criar reservas do zero, separadas das contas | Você veria a mesma tela, mas seria preciso converter dados e refazer o cálculo de saldo. |
| Reservas fora do fluxo (ideia B1 original) | Não vira obrigação do mês e o saldo livre continua maior do que é. |
| Lançar o aporte como despesa comum | Aparece como obrigação, mas conta como gasto e o dinheiro guardado some. |
| Usar só categorias | Mostra para onde foi, não quanto está guardado. |

**Ideia B1 (caixinhas):** passa a fazer parte desta proposta. Ficam o ajuste manual com histórico (data, valor anterior, valor novo, motivo) e a reserva fora do saldo do dia a dia. Muda um ponto: o aporte aparece no fluxo como obrigação.

## 2. Hoje → como fica

| Conta hoje | Como fica |
|---|---|
| Conta Principal | **Conta.** É a da casa. |
| Conta PJ | **Conta até encerrar**, depois só histórico (seção 3). |
| Caminhão (MEI) | **Conta.** O negócio recebe e paga por ela. Se por enquanto usar o mesmo banco da Principal, o extrato do banco será a soma das duas. |
| Conta Marketplace | **Conta** (decidido em 2026-12-23; antes seria reserva). |
| Reserva do caminhão | **Reserva.** |
| Reserva da família | **Reserva.** |
| Aposentadoria | **Reserva.** |

**Marketplace (revisto em 2026-12-23): continua como conta comum.** O que segue é a decisão anterior, de 2026-12-22, que não vale mais: é um dinheiro separado para trabalhar lá. As vendas e os custos não são lançados aqui; uma vez por mês o saldo é atualizado, só para acompanhar a evolução. Isso usa o ajuste com histórico da etapa 7, que não conta como entrada nem gasto.

| Transferência prevista hoje | Como fica |
|---|---|
| Aposentadoria, todo mês | **Aporte mensal fixo**, obrigação de cada mês. |
| Reserva da família, janeiro e fevereiro | **Dois aportes com data.** O de fevereiro só é marcado depois que a nota entrar. |
| Reserva do caminhão, janeiro | **Aporte com data.** |
| Provisão de manutenção do caminhão | **Aporte** para a mesma Reserva do caminhão, saindo da conta do caminhão quando ela estiver em uso. |
| Da PJ para a casa e para o salário | **Continua transferência**: o dinheiro muda de conta. |
| Do Caminhão (MEI) para a casa, por quinzena | **Continua transferência.** Com a etapa 4, vira duas transferências mensais fixas. |

As transferências já cadastradas continuam valendo. Não é preciso apagar nem refazer.

## 3. Encerramento da Conta PJ

Desativar hoje esconderia o histórico em "Todas as contas", tiraria o saldo do total e deixaria os previstos sem aparecer na lista. O app só impede a desativação se a conta paga algum cartão. E não há botão para reativar.

1. **Agora:** não desative. Troque a conta pagadora do cartão que usa a PJ. A fatura aberta acompanha a troca; as já pagas não mudam. Se a PJ ainda vai pagar a próxima fatura, troque logo depois.
2. **Janeiro:** marque nota, imposto, contabilidade e custos de encerramento só quando acontecerem. Encerre a contabilidade fixa depois da última cobrança.
3. **Reservas:** só marque o aporte como feito quando o dinheiro estiver separado de verdade. Como a PJ vai fechar, nenhuma reserva deve terminar guardada nela.
4. **Fevereiro:** receba a última nota, pague o último imposto e transfira o que sobrar. Mantenha a conta do banco aberta até lá.
5. **Confira:** saldo do app igual ao do banco, os dois em zero; nada pendente nos meses seguintes; nenhum cartão ligado a ela.
6. **Depois da etapa 6:** use "Encerrar conta". Ela sai das escolhas, mas continua nos meses antigos. Se a etapa ainda não existir, deixe a conta zerada e ativa; isso não atrapalha nenhum número. A baixa da empresa em si é com a contabilidade.

## 4. Movimentações

O que incomoda hoje: a data recomeça em cada bloco, a lista vai do mais antigo ao mais novo, mostra o vencimento mesmo quando foi pago em outro dia, e a conta é só uma etiqueta pequena.

| | Hoje | Proposta |
|---|---|---|
| Blocos | Atrasados, A vencer, Concluídos (fechado) | **Falta fazer** (atrasados primeiro) e **Já aconteceu** (aberto) |
| Ordem | Mais antigo primeiro; no mesmo dia, alfabética | Falta fazer: o que vence antes. Já aconteceu: **mais recente primeiro**, com um título por dia |
| Data | Vencimento | **Dia do pagamento**; o vencimento aparece ao lado se for diferente |
| Resumo do topo | Seis números sempre | Só os que importam; o que está zerado some |
| Aportes em "Todas as contas" | Não aparecem | Aparecem em cinza, sem somar em Entrou/Saiu |

**Padrão ao abrir:** mês atual, ordenado por data, na última conta que você escolheu. Com menos contas na lista, "Todas" também fica mais limpa.

**Decisão D8 do plano de UX:** ela criou os três blocos em ordem crescente. O bom dela fica: o pendente continua no topo. Muda o resto, porque um mês quitado vira um único bloco fechado e, quando aberto, segue a ordem contrária à do extrato do banco.

**Agrupar por categoria:** vale como opção, não como padrão. Responde "onde gastei", mas quebra a sequência dos dias, e faturas e transferências não têm categoria. Proponho um botão **Ver por: Data, Categoria ou Conta**, que reorganiza só o "Já aconteceu" e mostra o subtotal de cada grupo (desde 2026-12-31, também o "Falta fazer"). Em Categoria, as compras do cartão entram no lugar da fatura, para não somar duas vezes.

### Como ficaria (valores fictícios, com todas as etapas prontas)

```
Movimentações            [Todas as contas v]   [< março/2027 >]   [+ Novo]
Livre hoje 4.000    Entrou 7.000    Saiu 2.500
Falta pagar 900     Falta guardar 300     Livre no fim do mês 2.800
[Buscar...]  [Todos | Entradas | Saídas]     Ver por: [Data] Categoria  Conta

FALTA FAZER (4)
 [ ] 15/03  Internet                 Moradia · Principal            -100  ATRASADO
 [ ] 20/03  Guardar: Aposentadoria   Principal → reserva             200
 [ ] 22/03  Fatura do cartão         Principal                      -800
 [ ] 25/03  Guardar: Família         Principal → reserva             100

JÁ ACONTECEU (6)
 quinta, 18/03
 [x] Diesel                          Combustível · Caminhão (MEI)   -400
 terça, 16/03
 [x] Plano de saúde                  Saúde · Principal              -350  vencia 25/03
 [x] Mercado                         Mercado · Principal            -250
 quarta, 10/03
 [x] Guardar: Reserva do caminhão    Caminhão (MEI) → reserva      1.000
 sexta, 05/03
 [x] Aluguel                         Moradia · Principal          -1.500
 [x] Frete recebido                  Frete · Caminhão (MEI)       +7.000
```

## 5. Início

Você disse que ele já dá para usar, então mudam só três coisas:

1. **Número principal:** "Livre hoje", com a divisão por conta logo abaixo, para o dinheiro do caminhão não parecer dinheiro da casa. Em seguida, "Reservado" e "Total".
2. **Reservas:** uma lista curta, com nome e quanto há em cada uma.
3. **Falta este mês:** ganha a linha "Falta guardar", separada de "Falta pagar".

### Os dois totais diferentes: é bug

- **Causa, confirmada no código:** "Saldo hoje" soma só o que pertence ao mês atual ou aos anteriores. A lista "Saldo de cada conta hoje" soma tudo o que já foi pago. Uma fatura de janeiro paga em dezembro sai da lista, mas não sai do "Saldo hoje". A diferença vista no relatório de dados é igual ao valor de uma fatura de janeiro já paga; não consultei o banco de novo.
- **Qual está certo:** o da lista, que é o menor. O dinheiro já saiu.
- **Onde mais aparece:** no "Saldo" de Movimentações e no previsto do mês atual. Vale para qualquer conta de mês seguinte paga adiantada, não só fatura.
- **Correção:** usar o saldo real das contas no mês atual e mostrar "Pago adiantado de outros meses" nos detalhes, para a soma fechar.

## 6. Etapas

### Hoje, sem código

1. No seletor, escolha **uma conta por vez** em vez de "Todas as contas". O navegador lembra a escolha.
2. Renomeie as três contas de objetivo: "Reserva · Aposentadoria", "Reserva · Família" e "Reserva · Caminhão".
3. Para ver os aportes pendentes, abra a **conta de onde o dinheiro sai**. Marque quando separar o dinheiro; não os lance como despesa.
4. Até a etapa 2, confie em **"Saldo de cada conta hoje"**. Fica na análise completa do Início e só aparece com "Todas as contas" selecionada.
5. Não crie contas novas para objetivos e siga o passo 1 da seção 3 para a PJ.

### Com código

Cada etapa funciona sozinha, salvo quando diz "depende". Todas incluem textos nos três idiomas, testes e `CHANGELOG.md`. "Migração" quer dizer converter dados que já existem.

**Etapa 1 — Movimentações em ordem**
- *Você ganha:* a lista passa a parecer um extrato, com o pendente em cima.
- *Código:* `movements.ts` (`groupBySituation`), `MovementsList.tsx`, `SummaryBar.tsx`, `useCollapsibleSections.ts`. Hoje `invoice.paymentDate` recebe o vencimento; a data real da fatura está no `actualDate` da transação de pagamento, e a API precisa devolvê-la.
- *Migração:* nenhuma. *Risco:* baixo. `actualDate` mistura instante do clique e data pura: converter com cuidado de fuso. O mês do item continua sendo o do vencimento. *Modelo/esforço:* Sonnet 5.6, médio.

**Etapa 2 — Saldo de hoje correto**
- *Você ganha:* um único total, igual ao dinheiro que existe.
- *Código:* resumo em `cash-flow.service.ts`, `month-summary.ts`, `Dashboard.tsx`, `SummaryBar.tsx`; conferir o relatório. Manter a regra "saldo inicial do mês seguinte = final do anterior" e tratar o adiantado como linha própria, só no mês atual.
- *Migração:* nenhuma. *Risco:* baixo a médio, porque o número aparece em três telas. Testar fatura, conta e entrada adiantadas. *Modelo/esforço:* Opus 5.6, médio.

**Etapa 3 — Reservas, livre × reservado**
- *Você ganha:* as três reservas saem da lista de contas e o Início mostra o que está livre.
- *Código:* dois campos opcionais em `accounts` (marca de reserva e "guardada em"), Configurações, seletor, formulários, transferências, Início, backup/restauração. `isReserve` do Início passa a usar a marca. Aportes aparecem em "Todas" (`getConsolidatedCashFlow`), com cuidado para não alterar somas do relatório. Bloquear a desativação de conta que guarda reserva.
- *Migração:* nenhuma automática; você marca as três contas na tela. Faça um backup antes. *Risco:* médio. *Modelo/esforço:* Opus 5.6, alto.

**Etapa 4 — Aporte mensal como obrigação** (depende da 3)
- *Você ganha:* "me pagar" aparece todo mês sozinho, em "Falta guardar". Serve também para o salário que sai do caminhão.
- *Código:* transferência fixa em `transfers.service.ts` e `ensureFixedTransactions`, gerando sempre o par completo; editar e excluir "só este" ou "este e os próximos" nas duas pontas; pendentes no Início e em "Todas".
- *Já pronto pela etapa 3:* aportes pendentes já aparecem em "Todas" e no livre previsto, e o resumo da API já traz o valor (`expectedReserveTransfers`); falta mostrá-los como "Falta guardar" e criar a série mensal.
- *Migração:* nenhuma; os aportes já cadastrados continuam avulsos. Ao criar a série, não repetir esses meses. *Risco:* médio a alto, por duplicidade ou par incompleto. *Modelo/esforço:* Opus 5.6, alto. Até lá, cadastre os aportes mês a mês, como já faz.

**Etapa 5 — Ver por categoria ou conta, e corrigir a data do pagamento**
- *Você ganha:* a visão por categoria quando quiser, e pode informar que pagou em outro dia.
- *Código:* `movements.ts`, barra de filtros, compras do cartão (já usadas no filtro por categoria). Hoje informar a data move o vencimento, o que pode trocar o item de mês e duplicar um lançamento fixo: gravar só em `actualDate`. O relatório e o "Imposto a pagar" ainda leem `actualDate` sem ajustar o fuso e podem mostrar o dia seguinte para pagamentos marcados à noite (visto na etapa 1): corrigir aqui.
- *Mudou com a etapa 4:* a transferência fixa guarda o mês que representa em `recurringMonth`, então a data do pagamento não pode alterar esse campo.
- *Migração:* nenhuma. *Risco:* baixo na visão, médio na data. *Modelo/esforço:* Sonnet 5.6, alto.

**Etapa 6 — Encerrar conta sem perder histórico** (pronta até o fim de fevereiro)
- *Você ganha:* a PJ sai do caminho e os meses antigos continuam completos.
- *Código:* data de encerramento em `accounts`; exigir saldo zero, nada pendente, nenhuma série fixa, cartão ou reserva ligada; manter a conta no consolidado e no relatório; permitir reabrir. Com saldo zero, ela não altera o total de hoje.
- *Mudou com a etapa 4:* transferência fixa mensal com a conta em qualquer das pontas também conta como série fixa e precisa ser encerrada antes.
- *Mudou com a etapa 5:* "Ver por: Conta" tira o nome de cada grupo da lista de contas da tela, que precisa continuar trazendo a encerrada.
- *Migração:* nenhuma. *Risco:* médio. *Modelo/esforço:* Opus 5.6, médio.

**Etapa 7 — Ajuste da reserva com histórico (ideia B1)** (depende da 3)
- *Você ganha:* registra rendimento ou correção sem inventar entrada ou gasto, e acompanha mês a mês a evolução do Marketplace.
- *Código:* usar o tipo `ADJUSTMENT`, que existe sem uso; incluí-lo nos saldos e fora do Entrou/Saiu; tela de histórico. O motivo é texto livre: criptografar (`encryptedFields` e `ENCRYPTED_FIELDS`).
- *Mudou com a etapa 3:* em "Todas" o saldo é só o livre, então ajuste feito numa reserva não pode entrar nessa soma, só em Reservado e Total.
- *Mudou com a etapa 5:* se o ajuste aparecer em Movimentações, nas visões por categoria e conta ele precisa ficar fora de Entrou/Saiu, como as transferências.
- *Mudou com a etapa 6:* ajuste novo, ou excluir um antigo, em conta encerrada precisa ser recusado no servidor (`assertAccountsOpen`), para o saldo dela continuar zero.
- *Como ficou:* o lançamento guarda só a diferença; saldo anterior e novo são sempre calculados, então corrigir algo antigo corrige o histórico inteiro. Corrigir uma atualização antiga não mexe na diferença das seguintes: o saldo de hoje muda junto, e a tela avisa antes de salvar. O resumo por mês do histórico usa o dia em que cada coisa foi feita; o de Movimentações continua pelo mês previsto.
- *Migração:* nenhuma. *Risco:* médio, pois mexe no cálculo do saldo. *Modelo/esforço:* Opus 5.6, alto.

### De fora, de propósito

- **Valor-alvo, prazo e barra de progresso das reservas:** primeiro o hábito de separar.
- **Orçamento por categoria.** Hoje você abate à mão, no nome do lançamento, o que foi no cartão. É um problema real, mas é outro projeto (ligado à ideia B2).
- **Uma reserva dividida em dois lugares.** Se acontecer, crie duas reservas.
- **Reserva automática por percentual:** continua desligada, porque marca como feito sem perguntar.
- **Juntar ou apagar categorias, conexão com banco e qualquer sugestão de onde investir.**

## 7. O que só você pode decidir

1. ~~Marketplace/marketing é conta ou reserva?~~ **Decidido em 2026-12-23: conta** (a decisão de 2026-12-22, reserva, foi desfeita).
2. **Onde está guardado o dinheiro de cada reserva?** Recomendo registrar **o lugar onde ele estiver de verdade**, sem mover nada só por causa do app. A única restrição é não terminar na PJ.
3. **Quando encerrar a PJ no app?** Recomendo **depois do último imposto pago e do saldo zerado**, previsto para o fim de fevereiro, já com a etapa 6.
4. ~~A lista pode mostrar o mais recente primeiro, com o pendente no topo?~~ **Decidido em 2026-12-22: sim.** Substitui a ordem da D8 do plano de UX.
