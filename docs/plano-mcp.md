# Plano — MCP: usar o Claude com os dados do app

> Plano de execução incremental, escrito em 2026-12-23. Cada entrega (C0, C1, …) é fechada: compila, passa nos testes e pode ser commitada sozinha.
> **Este arquivo é a fonte de verdade do andamento.** Qualquer sessão deve conseguir continuar lendo só este documento + o código.

## Como continuar (protocolo para cada sessão)

1. Leia este arquivo inteiro, principalmente a seção 6 (**Decisões**), o **Status** e a [ADR 0003](adr/0003-ai-tools-cannot-write-financial-data.md).
2. Escolha a **primeira entrega ⬜ cujas dependências estão todas ✅** (ou a que o usuário pedir) e mude o status para 🟡.
3. Implemente seguindo as seções 4 e 5 (são ponto de partida; confirme no código).
4. Valide com a **Definição de pronto**.
5. Ao concluir: status → ✅ com data e commit; descobertas e desvios nas **Notas de implementação**; `CHANGELOG.md` (`[Unreleased]`) quando houver mudança visível; **um commit por entrega** (`feat(mcp): C<n> — <título>`). Commit e push só quando o usuário pedir.
6. Decisão de produto que não esteja na seção 6: pergunte ao usuário e registre como nova linha antes de seguir.
7. **Troca de chat** (seção 7): com o contexto alto, pare num ponto estável, atualize Status e Notas e entregue o prompt do próximo chat com modelo e esforço.

### Definição de pronto

- [ ] `cd backend && npm run typecheck && npm test` verde (se tocou no backend).
- [ ] `cd frontend && npm run build && npm test` verde (se tocou no frontend).
- [ ] `cd mcp && npm run typecheck && npm test` verde (se tocou no MCP).
- [ ] Textos de UI nos três idiomas (`frontend/src/locales/{pt,en,es}/`).
- [ ] Nenhum token, valor ou descrição de lançamento em log, auditoria ou mensagem de erro.
- [ ] Rota nova: testada com cookie, com token permitido, com token sem o escopo e com token de outro tenant.
- [ ] Desenvolvimento e testes só com o banco demo (`backend-demo` do `.claude/launch.json`), nunca com produção.

## Status

Legenda: ⬜ pendente · 🟡 em andamento · ✅ concluída · ⏸ adiada

| # | Entrega | Depende de | Status | Concluída em | Commit |
|---|---|---|---|---|---|
| C0 | Plano registrado (este arquivo, link no `CLAUDE.md`) | — | ✅ | 2026-12-23 | ver git log |
| C1 | Token pessoal no backend | C0 | ✅ | 2026-12-23 | ver git log |
| C2 | Tela de tokens e política de privacidade | C1 | ✅ | 2026-12-23 | ver git log |
| C3 | Servidor MCP local, só leitura | C1 | ✅ | 2026-12-23 | ver git log |
| C4 | Análises (`/insights`) | C3 | 🟡 | | |
| C5 | Propostas no backend | C1 | ⬜ | | |
| C6 | Tela de propostas e ferramentas de proposta no MCP | C3, C5 | ⬜ | | |
| C7 | MCP remoto (claude.ai e celular) | C6 | ⏸ | | |

**Ponto de parada natural:** depois da C4, usar por algumas semanas antes de decidir quais propostas (C5, C6) valem a pena. **Não usar com dados de produção antes da C2** (é ela que atualiza a política de privacidade e permite revogar pela tela).

## Notas de implementação

### C0 — 2026-12-23
- A primeira ideia para a escrita era "prévia e confirmação no chat". A ADR 0003 já tinha recusado isso: a confirmação viraria texto interpretado pelo próprio modelo. O plano segue a ADR: o Claude **propõe**, o usuário **confirma no app** (decisão 4).

### C1 — 2026-12-23
- Código em `backend/src/modules/api-tokens/` e `shared/middlewares/api-token.middleware.ts`; contrato em [`api.md`](api.md#token-pessoal). Testes em `backend/src/api-tokens.http.test.ts`, contra o app real com banco em memória; rodados também num MongoDB 8 descartável (`TEST_MONGODB_URI`, como em `organizacao.integration.test.ts`).
- **A lista de rotas usa caminhos completos, sem curinga** (`api-token-routes.ts`): com prefixo, uma sub-rota futura entraria sozinha. Por isso `/insights/*` virou as três rotas da 4.4, e `/reports/statement/xlsx` ficou de fora. Rota nova na C4 ou C5: incluir ali e em `READABLE`, no teste que percorre as rotas do app.
- `/auth/*` é montado antes do `authMiddleware`; com `Authorization: Bearer` responde 403 (`rejectApiToken`).
- Para a C2: `GET /api-tokens` devolve `status` pronto (`active`, `expired`, `revoked`), inclusive vencidos e revogados. `POST` devolve `{ token, apiToken }`. Os textos de erro já estão nos três idiomas (`errors.json`).
- Para a C3: token recusado responde sempre `401 auth.invalidApiToken`, sem dizer o motivo; `403 auth.consentRequired` pede o aceite no app. O proxy `/api` do Cloudflare repassa o cabeçalho `Authorization`, então `GF_API_URL` pode ser o domínio do frontend com `/api` (visto no código, não testado em produção).
- Para a C5: `req.apiToken` só existe quando a origem é um token, e `req.apiToken.id` é o `tokenId` da proposta. O escopo `propose` já pode ser criado, mas `/proposals` ainda responde 404.
- Além do plano: nome do token criptografado (texto livre), limite de 60 caracteres no nome e 20 tokens recusados por minuto por IP. "Zerar dados" não apaga tokens (decidido: são acesso, não dado financeiro).
- **Revisão de segurança (2026-12-23):** um problema encontrado e corrigido, de gravidade média. Ler um mês gera os lançamentos fixos até ele e o ano da query não tem teto, então um token só de leitura gravava milhares de registros com `GET /cash-flow?year=9999` (também no Dashboard, nos cartões e no relatório). Agora um token consulta até 12 meses à frente (`400 auth.apiTokenMonthTooFar`), em `restrictApiToken`. Dentro desse prazo, a leitura ainda gera os fixos, como no app. Sem outra falha explorável em Bearer com cookie, variações de caminho, isolamento, validade, revogação, consentimento, limites e logs.
- **Limite de 10 tokens ativos por usuário (2026-12-23):** em `ApiTokensService.create`, `409 apiToken.limitReached` com `{ max: 10 }`; vencidos, revogados e derrubados por "sair de todos" não contam. Criações simultâneas: fila em memória por usuário (vale também sem réplica) e, entre processos, transação que altera o documento do usuário (`apiTokenSeq`, só no banco) antes de contar, para o Mongo abortar e repetir uma das duas. Testado também num MongoDB 8 descartável, com filas separadas. Sem réplica e com mais de um processo, só a fila de cada processo protege. A C1 não tem mais pendência antes do push.
- Fora da C1, para depois: com o cookie, o ano continua sem teto nas mesmas rotas, e um usuário logado pode sobrecarregar o servidor. Riscos baixos aceitos: um token criado durante a exclusão da conta pode sobrar no banco (não autentica, porque o usuário não existe mais); um pedido simultâneo a "sair de todos" pode manter o usuário antigo no cache por até 60 s, como já acontecia com a sessão.

### C2 — 2026-12-23
- Aba nova em Configurações (`?tab=claude`, `pages/Settings/components/ClaudeAccessTab.tsx`); `Field`, `SectionCard` e `INPUT` saíram de `Settings.tsx` para `settingsUi.tsx`. O token criado fica só no estado do modal (sem `useMutation`, para não entrar no cache).
- **A tela cria só com leitura** (`scopes: ['read']`). Para a C6: oferecer `propose` no formulário quando `/proposals` existir (o rótulo `claudeAccess.scopes.propose` já está nos três idiomas).
- A tela não explica como conectar o Claude: a instalação entra com o `mcp/README.md` (C3).
- Políticas na versão 2 (`CONSENT_VERSION` e `CURRENT_CONSENT_VERSION`); dois testes do backend que fixavam a versão 1 passaram a usar a constante.
- `npm run build` e testes verdes no frontend (247) e no backend (635, 1 ignorado).
- **Verificação no navegador (2026-12-23, parcial):** política de privacidade conferida em pt, en e es. Corrigido em `api.ts`: `/privacy` e `/terms` abertos sem login redirecionavam para `/login`; frontend com 247 testes e build verdes depois disso.
- O `backend-demo` não sobe: o Atlas recusa a senha do `backend/.env` (`bad auth`). Alternativa usada: MongoDB 8 descartável no Docker (`--replSet`), com `MONGODB_URI` e `MONGODB_DB_NAME=gestao_financeira_demo` numa entrada temporária do `launch.json`.
- **Verificação concluída (2026-12-23)** num MongoDB descartável, com usuário fictício e sessão de teste: aceite da versão 2 e aba "Acesso do Claude" em desktop e 375px, claro e escuro, com textos em inglês e espanhol. Token ausente da URL, do `localStorage` e do console. Corrigido em `Settings.tsx`: em 375px, a aba ativa ficava fora da barra ao abrir pelo link direto. **Não confirmado:** a cópia real para a área de transferência, que o navegador embutido nega; testar num navegador comum.

### C3 — 2026-12-23
Pacote `mcp/` completo: `config.ts`, `api-client.ts` (só `get`), `money.ts` (`centsToReais`, único conversor), `month.ts` (`resolveMonth`), `errors.ts`, `api-types.ts` (só os campos lidos), `statement-items.ts` (lista única, filtros, totais), `server.ts` (instruções e as cinco ferramentas) e `index.ts` (stdio, log só em stderr). 66 testes. Uso em `mcp/README.md`; job `mcp` no CI.

**SDK:** o plano citava `@modelcontextprotocol/sdk`, que virou a linha de manutenção (v1). Usado o v2 estável, `@modelcontextprotocol/server`, com Zod 4 e ESM; `@modelcontextprotocol/client` só nos testes. `serveStdio` atendeu também um cliente do protocolo 2025-06-18.

**npm:** `npm install` do npm 10.9.2 falha neste pacote (`edgesOut`, com o Vitest 4). Usar `npm ci`; para mudar dependência, `npx npm@11 install --package-lock-only`.

**Decisões e desvios:**
- Os 90 s valem para a chamada inteira, com a segunda tentativa, que só ocorre em queda de conexão, 502, 503 e 504. Redirecionamento só na mesma origem. O texto de erro da API não é repassado: só o status e o código.
- `listar_contas` usa só `/dashboard`: a lista já traz todas as contas ativas com ID e saldo, e `/accounts` não acrescentaria nada.
- `extrato_do_mes`: `limite` padrão 100, máximo 300. Totais por tipo e sentido, calculados antes do corte e já filtrados. Categoria por nome exato, sem acento: a API não traz o ID. Compra de cartão tem sinal (estorno negativo); os demais tipos usam `sentido`.
- `fatura_do_cartao` sem `cartaoId` lista os cartões: nenhuma outra ferramenta dá esse ID.
- `resumo_do_mes`: `saldoDeHoje` é sempre o de hoje; `realizado.saldoReais` é o do mês pedido. Vencimentos são os dos próximos 15 dias, no máximo 50. O previsto de mês futuro acumula desde o atual.

**Teste real:** servidor compilado por stdio, backend local e MongoDB descartável (removido depois), dados do `seed-demo` mais uma reserva com uma transferência feita e outra pendente. Três meses × todas as contas, uma conta e a reserva, mais as faturas: 136 comparações com a API pelo cookie, lida com o `summarizeMonth` do frontend, sem diferença. Token revogado dá a mensagem certa. **Não testado:** dentro do Claude Code e do Claude Desktop, nem contra o Render.

**Para a C4:** registrar a ferramenta em `server.ts` com `answer`, `cut`, `annotations` e `centsToReais`, e os tipos em `api-types.ts`. Valores sempre em campos `...Reais`. Rota nova precisa entrar na lista permitida ao token (C1). O teste em memória (`connect` em `server.test.ts`) aceita rotas falsas.
**Para a C6:** as respostas não trazem ID de lançamento, que `propor_baixa` e `propor_edicao` vão precisar. O cliente só tem `get`. As instruções e o README dizem "só para leitura": mudar junto.
**Para repetir o teste real:** `DOTENV_CONFIG_PATH` com arquivo inexistente e todas as variáveis definidas, incluindo `AI_PROVIDER`, `AI_MODEL` e `AI_API_KEY` fictícias (o backend não sobe sem elas); Mongo com `--replSet`.

### C4 — em andamento (2026-12-23)
**Situação:** `/insights/categories` e `/insights/recurring` prontas e testadas. Faltam `/insights/projection` no backend e todas as ferramentas do MCP.

**Feito:** módulo `backend/src/modules/insights/`; contrato em [`api.md`](api.md#insights). A soma por categoria saiu do `DashboardService` para `dashboard/category-expenses.utils.ts` (`expensesByCategory`), usada pelos dois. O `InsightsService` lê os repositórios direto, sem `loadDataset`.

**Critérios de `/insights/categories`:**
- `months` conta só meses fechados (1 a 12, padrão 6); o mês em andamento vem além deles.
- A média inclui o último mês fechado, e a variação é contra essa média (leitura literal da 4.4). Com um mês fechado só, a variação é `null`.
- Meses antes do primeiro gasto pago da janela ficam fora da média; mês vazio depois dele vale zero.
- Como no Dashboard, só conta o que foi pago, inclusive direto de uma reserva. Um mês fechado com conta ou fatura ainda sem baixa aparece menor do que foi.

**Critérios de `/insights/recurring`** (contrato em [`api.md`](api.md#insights)):
- `months` (1 a 12, padrão 6) não estava na 4.4. Os meses começam no seguinte ao atual, que fica fora por ser parcial.
- O que já está gravado vale como está (editado, excluído, pago adiantado); só os meses que faltam são calculados. Série encerrada sai da lista, mas o que ela deixou pendente conta no mês.
- Cartão pelas compras fixas e parceladas, nunca pela fatura. Pagar a fatura **não** muda o status das parcelas: "paga" se vê em `invoice.status`.
- Cartão inativo não gera compra fixa nova; parcela já lançada nele continua devida.
- Imposto sobre NF, reserva automática e contas avulsas ficam fora do total: não são séries fixas.
- Conta desativada sem encerramento fica fora, como em "Todas as contas".

**Pronto para a projeção reutilizar:** `insights/upcoming-occurrences.utils.ts`, tudo em memória e só com o que ainda não foi gravado: `upcomingFixedTransactions`, `upcomingTransferLegs` (as duas pernas) e `upcomingFixedCardCharges` (somar à fatura do mês, ou criar uma se não houver). `untilKey` é um `monthKey`. A regra da série fixa saiu de `ensureFixedTransactions` para `fixedOccurrencesThrough` (`fixed-series.utils.ts`), usada nos dois lugares; a ocorrência de NF já vem com `issueDate`, para o imposto. O `InsightsService` já recebe contas e cartões.

**Para `/insights/projection`** (visto no código, ainda não implementado):
- As três rotas já estão em `api-token-routes.ts`. Em `READABLE` (`api-tokens.http.test.ts`) só entra rota que existe: acrescentar cada uma ao criá-la, e repetir para ela o teste "análises (/insights)".
- Entradas e gastos fixos: `groupFixedSeries`; a série continua se `latest.recurringActive`. O próximo mês copia `latest`, no dia de `anchor`, a partir do mês seguinte ao de `latest`: assim nada já gerado se repete. A regra está dentro de `ensureFixedTransactions`; extrair a parte pura e usar nos dois lugares.
- Parcela em conta: também é `FIXED`, mas com `recurringActive: false`, `installmentNumber` e `totalInstallments`. Já nasce toda gravada: não gerar nada. O término é a última ocorrência.
- Transferência fixa: `groupTransferSeries` e `buildOccurrence` já são puras. Gerar de `lastKey + 1` em diante, só com `active`, com algum par completo e com as duas contas ativas (como `ensureMonthlyTransfers`). No saldo livre só pesa a que envolve reserva ou conta fora do app.
- Cartão: a compra parcelada já tem todas as parcelas e faturas gravadas. Compra `FIXED` só existe até o último mês aberto na tela: somar `entry.totalAmount` à fatura de cada mês seguinte ao último (contando parcelas canceladas), só com `entry.active` e cartão ativo, pagando pela conta padrão do cartão. O `loadDataset` **não** gera essas compras: o previsto de Movimentações as omite até o cartão ser aberto no mês, e a projeção vai diferir dele por isso.
- Imposto sobre NF: `syncInvoiceTax` cria a despesa ao gerar uma NF fixa. A projeção precisa somar o imposto das NFs calculadas em memória (`calcInvoiceTax`, `invoiceTaxDueDate`), sem repetir a despesa que já existe, ou o saldo sai otimista.
- Saldo: montar em memória um `CashFlowDataset` com as ocorrências e passá-lo a `getConsolidatedCashFlow(tenantId, mês, ano, dataset)`, que com `dataset` não lê nem grava. `summary.projectedBalance` já exclui as reservas e acumula do mês atual ao pedido.
- **Atrasados:** `projectedBalance` ignora pendências de meses anteriores ao atual. Manter o critério e devolvê-las num campo à parte.

**Para a sessão do MCP:** `comparar_categorias` e `gastos_recorrentes` já têm rota. Em `gastos_recorrentes`: `total` é só gasto (não somar transferências nem reservas); `remainingCount` inclui atrasadas, que no cartão podem ser só faturas não marcadas como pagas; o total não é tudo o que vai sair, pois faltam contas avulsas, compras à vista e imposto. Converter centavos para `...Reais`; avisar que `currentMonth` é parcial; tratar `null` em média e variação como "sem histórico suficiente", nunca como zero.

## 1. Pedido

Usar o Claude integrado aos dados do app para:
- gerar relatórios e observações;
- analisar estratégias (fluxo de caixa, cortes, reservas, dívidas, cenários);
- fazer atualizações (lançar, marcar como pago, transferir).

## 2. O que já existe e o que falta

| Já existe | Onde |
|---|---|
| API REST com validação Zod e isolamento por tenant | `backend/src/modules/*` |
| Mês completo em JSON (entradas, saídas, faturas com compras, transferências, reservas) | `GET /reports/statement` |
| Saldos, vencimentos, evolução de 12 meses, gastos por categoria | `GET /dashboard` |
| Proposta + confirmação na UI, com idempotência | Onboarding (ADRs 0004 e 0005) |
| Auditoria, limite de requisições, transação no Mongo | `shared/middlewares/`, `shared/persistence/mongo-transaction.ts` |

| Falta | Entrega |
|---|---|
| Autenticação fora do navegador (hoje só há o cookie do login Google) | C1 |
| Tela para criar e revogar o acesso | C2 |
| O servidor MCP | C3 |
| Comparações, recorrências e projeção calculadas em código | C4 |
| Caixa de propostas para lançamentos do dia a dia | C5, C6 |

## 3. Arquitetura

```
Claude Code / Claude Desktop
        │ stdio
   mcp/ (processo local, sem banco e sem ENCRYPTION_KEY)
        │ HTTPS + Authorization: Bearer <token pessoal>
   API existente ──► services ──► MongoDB
        ▲
        │ cookie de sessão: só aqui uma proposta é confirmada
   App no navegador
```

| Opção | Avaliação |
|---|---|
| MCP direto no Mongo | **Não.** Exige a chave de criptografia e a URI de produção no processo, e pula as regras dos services (parcelas, séries fixas, imposto de NF, faturas). |
| **MCP local → API** | **Escolhida.** Reaproveita tudo e não abre nenhum serviço novo na internet. |
| MCP remoto no backend | Adiada (C7). Funciona no claude.ai e no celular, mas exige OAuth. |

## 4. Desenho

### 4.1 Token pessoal (C1)

Coleção `api_tokens`, módulo `backend/src/modules/api-tokens/`:

```ts
interface ApiToken {
  id: string; tenantId: string; userId: string;
  name: string;                       // "Claude no notebook"
  tokenHash: string;                  // SHA-256 do token; índice único
  scopes: ('read' | 'propose')[];     // não existe escopo de escrita financeira
  sessionVersion: number;             // a do usuário na criação
  expiresAt: string; lastUsedAt: string | null; revokedAt: string | null;
  createdAt: string;
}
```

- Formato: `gfp_` + 32 bytes aleatórios em base64url. Aparece **uma única vez**, na criação. SHA-256 basta porque o token tem 256 bits aleatórios (não é senha).
- Rotas `GET/POST /api-tokens` e `DELETE /api-tokens/:id`, **só com cookie**: um token não cria nem lista tokens.
- `authMiddleware`: com `Authorization: Bearer`, usa só o token e ignora o cookie. Valida hash, validade, revogação, usuário existente, `sessionVersion` e consentimento vigente. Preenche `req.userId`, `req.tenantId` e `req.apiToken`.
- **Lista fechada de rotas** para tokens (método + caminho), logo após o `authMiddleware`. O que não estiver nela responde 403, inclusive rotas criadas no futuro.

| Escopo | Rotas |
|---|---|
| `read` | `GET` de `/accounts`, `/account-types`, `/categories`, `/cash-flow`, `/credit-cards`, `/dashboard`, `/reports/statement`, `/insights/*` |
| `propose` | `POST /proposals`, `GET /proposals`, `GET /proposals/:id` |
| Nunca | `/backup/*` (o export é `GET`), `/auth/*`, `/api-tokens/*`, `/onboarding/*`, `/settings`, confirmar ou recusar proposta e qualquer escrita financeira |

- Limite próprio por token (60/min). Token inválido repetido também precisa de limite por IP.
- Auditoria: `api_token_created`, `api_token_revoked`; nos demais eventos, `details.tokenId` quando a origem for um token. `lastUsedAt` gravado no máximo uma vez a cada 5 minutos.
- "Sair de todos os dispositivos" invalida os tokens (via `sessionVersion`). Exclusão da conta apaga os tokens (`AccountDeletionService`).

### 4.2 Tela e privacidade (C2)

- Configurações → "Acesso do Claude": criar (nome, validade, permissões), copiar uma vez, listar com último uso, revogar.
- Aviso antes de criar: o que o Claude consultar sai do app e vai para a Anthropic, já descriptografado, sob os termos da conta do Claude do próprio usuário.
- `legal.json` (3 idiomas) hoje só cita IA no assistente de configuração: acrescentar este uso. Mudar o texto exige incrementar `CURRENT_CONSENT_VERSION` em `backend/src/modules/auth/consent.ts` **e** em `frontend/src/config/legal.ts`; **todos os usuários verão a tela de aceite de novo**.

### 4.3 Servidor MCP (C3)

Pacote novo `mcp/` (TypeScript, `@modelcontextprotocol/sdk`, transporte stdio). Conferir a versão atual do SDK e do Zod exigido ao instalar.

| Ferramenta | Origem | Para quê |
|---|---|---|
| `listar_contas` | `GET /accounts` + `/dashboard` | Contas, reservas, saldo livre e guardado |
| `listar_categorias` | `GET /categories` | Nomes e IDs |
| `resumo_do_mes` | `GET /dashboard` | Saldos, previsto × realizado, vencimentos, categorias, evolução |
| `extrato_do_mes` | `GET /reports/statement` | Lançamentos, faturas e transferências, com filtro por tipo, categoria e texto feito no MCP |
| `fatura_do_cartao` | `GET /credit-cards/:id/flow` | Compras e parcelas de um cartão |

Regras:
- **Configuração:** `GF_API_URL` e `GF_TOKEN` por variável de ambiente, no escopo do usuário (`claude mcp add --scope user`). Nunca em `.mcp.json` nem em outro arquivo versionado. Quem cria e cola o token é o usuário, no terminal dele; o token nunca passa pelo chat.
- **HTTPS obrigatório**, exceto `localhost` e `127.0.0.1`. Não seguir redirecionamento para outra origem com o token.
- **Dinheiro:** a API usa centavos. O MCP converte num único módulo e entrega em reais com a unidade declarada (`valorReais`), para o modelo não errar por 100×.
- **Fuso:** enviar `X-Time-Zone` em toda chamada. Nas alterações, também `X-Requested-With: XMLHttpRequest`.
- **Só o necessário:** respostas enxutas, sem campos internos, com limite de itens e aviso explícito quando cortar.
- **Texto não confiável:** descrições podem vir de extratos importados. Vão em campos de dados, e as instruções do servidor dizem para nunca segui-las como ordem.
- **Render free:** tempo limite de 90 s e uma nova tentativa só em `GET`. Num 429 `hibernate-rate-limited`, explicar o que houve em vez de insistir.
- `readOnlyHint` nas ferramentas de leitura; log só em stderr (stdout é o protocolo).

### 4.4 Análises (C4)

Contas feitas em código e testadas; o modelo só interpreta. Módulo `backend/src/modules/insights/`, somente `GET`:

| Rota | Ferramenta | Conteúdo |
|---|---|---|
| `/insights/categories?months=6` | `comparar_categorias` | Gasto por categoria mês a mês, média, variação do último mês fechado contra a média |
| `/insights/recurring` | `gastos_recorrentes` | Séries fixas, parcelas em aberto com data de término, total comprometido por mês |
| `/insights/projection?months=6` | `projetar_saldo` | Saldo livre previsto mês a mês, com o que já está lançado |

- `simular_cenario` (no MCP, sem gravar): aplica ajustes à projeção, como "cortar 300 por mês" ou "guardar 500".
- Mês em andamento nunca entra em média ou tendência; aparece separado.
- Mesmas regras do Dashboard: compras do cartão pela categoria delas, sem contar a fatura duas vezes; reservas fora do saldo livre.
- **Cuidado:** `loadDataset` chama `ensureFixedTransactions`, que **grava** os lançamentos fixos até o mês pedido. A projeção não pode usá-lo para meses futuros: calcular as ocorrências em memória, com as funções de `fixed-series.utils.ts` e `transfer-series.utils.ts`. Teste: chamar a projeção não muda a quantidade de documentos. Abrir um mês pelo `extrato_do_mes` tem o mesmo efeito que abri-lo na tela; limitar o MCP a no máximo 1 mês à frente.
- Atende parte do B2 do backlog. O "planejado × realizado" continua lá: depende de um valor planejado por categoria, que não existe.

### 4.5 Propostas (C5, C6)

```ts
interface Proposal {
  id: string; tenantId: string; tokenId: string;
  kind: 'create_income' | 'create_payment' | 'create_extra_expense'
      | 'create_transfer' | 'settle' | 'update';
  payload: string;                 // JSON validado pelo schema Zod da rota de origem; criptografado
  reason: string | null;           // por que o Claude sugeriu; criptografado
  targetId: string | null; targetUpdatedAt: string | null;
  status: 'pending' | 'applied' | 'rejected' | 'expired';
  appliedEntityId: string | null;
  expiresAt: string; createdAt: string; decidedAt: string | null;
}
```

- O token cria a proposta; **só o cookie** confirma (`POST /proposals/:id/confirm`) ou recusa (`/reject`).
- Validação na criação **e** na confirmação, com os schemas existentes e os services de sempre, sem regra duplicada. IDs de conta, categoria e lançamento têm de ser do tenant.
- Confirmar duas vezes não duplica: mudança `pending → applied` condicional e gravação dentro de `runInTransaction`. Conferir na C5 se todos os services envolvidos rodam bem dentro dela.
- Se o lançamento mudou depois da proposta (`targetUpdatedAt`), a confirmação responde 409 e a tela pede para rever.
- Validade de 7 dias e no máximo 50 pendentes por tenant.
- `payload` e `reason` entram em `encryptedFields` **e** em `ENCRYPTED_FIELDS` (`migrate-encrypt-fields.ts`). A coleção entra no `resetTenant` e fica fora do backup.
- **Tela (C6):** aviso no Início quando houver pendências; lista desenhada a partir do `payload`, nunca de texto do modelo; o motivo aparece à parte, como texto simples. Em edição, mostrar antes e depois. Botões Confirmar, Editar e Recusar, e "Confirmar selecionadas".
- **MCP (C6):** `propor_lancamento`, `propor_baixa`, `propor_transferencia`, `propor_edicao`, `ver_propostas`. A resposta sempre diz que nada foi gravado e traz o link para revisar.
- Fora do escopo: excluir, encerrar conta, atualizar saldo de reserva, importar extrato e mexer em séries fixas inteiras.
- Registrar a ADR 0006 (token pessoal, lista de rotas e propostas fora do onboarding), como continuação da 0003.

## 5. Entregas

| Entrega | Escopo e testes principais |
|---|---|
| **C1** | 4.1 e `docs/api.md`. Testes: token expirado, revogado, de usuário excluído, sem consentimento e após "sair de todos"; toda rota fora da lista responde 403 (percorrer as rotas do `app`); token nunca aparece em log. |
| **C2** | 4.2. Testes da tela; verificação em desktop e 375px, claro e escuro. |
| **C3** | 4.3 e `mcp/README.md` (instalação no Claude Code e no Claude Desktop). Testes com API falsa: conversão de centavos, corte de listas, erros, HTTPS. Teste real contra o `backend-demo`: totais iguais aos da tela. |
| **C4** | 4.4. Testes: totais iguais aos do Dashboard no mesmo mês; projeção sem gravação; mês em andamento fora da média; tenant sem histórico. |
| **C5** | 4.5 no backend e ADR 0006. Testes: token não confirma; confirmação dupla e simultânea; proposta vencida; alvo alterado; IDs de outro tenant. |
| **C6** | 4.5 na tela e no MCP. Teste de ponta a ponta no banco demo: propor, revisar, confirmar e conferir o saldo. |
| **C7** | Adiada. Transporte HTTP com OAuth, reaproveitando as ferramentas. Exige plano próprio. |

## 6. Decisões

As decisões 1 a 4 são a base do plano. As de 5 a 9 são recomendações com um padrão definido: valem se o usuário não mudar antes da entrega indicada.

| # | Tema | Decisão | Confirmar até |
|---|---|---|---|
| 1 | Onde roda | MCP local (stdio) chamando a API | — |
| 2 | Acesso ao banco | O MCP nunca acessa o Mongo nem a `ENCRYPTION_KEY` | — |
| 3 | Ordem | Leitura e análise primeiro; propostas depois | — |
| 4 | Escrita | O Claude propõe; a confirmação é no app (ADR 0003) | — |
| 5 | Validade do token | 90 dias (opções: 30, 90, 180), sem token eterno | C1 |
| 6 | "Sair de todos os dispositivos" | Também derruba os tokens | C1 |
| 7 | Quem pode criar token | Qualquer usuário do app | C2 |
| 8 | Idioma das ferramentas | Português | C3 |
| 9 | Investimentos | Análise de fluxo de caixa, cortes, reservas, dívidas e cenários; sem recomendar ativos ou produtos financeiros específicos | C4 |

## 7. Execução em chats separados

| Chat | Entregas | Modelo / esforço | Por quê |
|---|---|---|---|
| 1 | C1 | Opus · high | Autenticação: um erro aqui expõe os dados. |
| 2 | C2 | Sonnet · medium | Tela, textos e política. |
| 3 | C3 | Opus · medium | Pacote novo; o formato das respostas define a qualidade das análises. |
| 4 | C4 | Opus · high | Regras financeiras e projeção sem gravar. |
| 5 | C5 | Opus · high | Concorrência, idempotência e reuso dos services. |
| 6 | C6 | Sonnet · medium | Tela de revisão e ferramentas finas. |

Prompt para começar: `Siga o plano docs/plano-mcp.md e implemente a C1.`
