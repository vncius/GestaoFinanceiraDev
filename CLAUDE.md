# CLAUDE.md

## Planos

- **Segurança e LGPD** — [`docs/plano-seguranca.md`](docs/plano-seguranca.md) (S1–S15 concluídas; relatório de 2026-10-15 em [`docs/relatorio-seguranca-2026-10-15.md`](docs/relatorio-seguranca-2026-10-15.md); restam as **Ações de deploy**, feitas fora do código).
- **Simplificação da UX** — [`docs/plano-simplificacao-ux.md`](docs/plano-simplificacao-ux.md) (U1–U21 concluídas).

Ao pedir para "continuar o plano", "seguir para a próxima etapa" ou citar uma entrega (S1…, U1…): leia o plano inteiro e siga a seção **Como continuar**. O plano é a fonte de verdade do andamento: atualize a tabela **Status** e as **Notas de implementação** ao concluir cada entrega.

- **Imposto sobre NF ("Imposto a pagar")** — [`docs/plano-imposto-nf.md`](docs/plano-imposto-nf.md) (I0–I9; execução em chats separados, ver seção 7 do plano).
- **Relatório do extrato (Excel e PDF)** — [`docs/plano-relatorio-extrato.md`](docs/plano-relatorio-extrato.md) (R0–R5 concluídas; falta a verificação manual anotada nas Notas da R5).
- **Organização do dia a dia (contas, reservas e Movimentações)** — [`docs/analise-organizacao/2-proposta.md`](docs/analise-organizacao/2-proposta.md) (etapas 1–7 implementadas; andamento na tabela Status).
- **MCP (usar o Claude com os dados do app)** — [`docs/plano-mcp.md`](docs/plano-mcp.md) (C0–C7; C1 a C3 concluídas; C4 em andamento: pronta só `/insights/categories`, faltam `/insights/recurring` e `/insights/projection` no backend e, depois, as ferramentas do MCP; escrita só por proposta confirmada no app, ADR 0003).

## Backlog

Ideias para depois (fora do plano atual): [`docs/backlog.md`](docs/backlog.md).

## Comandos

- Frontend: `cd frontend && npm run build` (inclui `tsc`) · `npm test`
- Backend: `cd backend && npm run typecheck` · `npm test`
- MCP: `cd mcp && npm run typecheck` · `npm run build` · `npm test` (instalar com `npm ci`; uso em [`mcp/README.md`](mcp/README.md))
- Dev servers: `.claude/launch.json` (`backend` :3100, `frontend` :3101)
- Docker apontando para produção (http://localhost:8080): `docker compose --env-file <arquivo do usuário> up -d --build` — passo a passo no README ("Rodando com Docker"). O arquivo de variáveis de produção é do usuário e fica fora do projeto: nunca ler. Logs: `docker logs gestao-financeira-backend-1` (`docker compose logs` exige o `--env-file`).

## Convenções

- Textos de UI sempre nos três idiomas: `frontend/src/locales/{pt,en,es}/`.
- Valores monetários em centavos (inteiros).
- Registrar mudanças em `CHANGELOG.md` (`[Unreleased]`).
- Segurança: toda requisição que altera dados precisa do cabeçalho `X-Requested-With` (já no `api.ts`); campos de texto livre novos com dado pessoal entram em `encryptedFields` do repositório **e** em `ENCRYPTED_FIELDS` (`backend/src/shared/migrations/migrate-encrypt-fields.ts`); campo criptografado nunca pode ser usado em filtro do Mongo.
