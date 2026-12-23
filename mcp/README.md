# Servidor MCP da Gestão Financeira

Permite perguntar ao Claude sobre os seus dados do app ("quanto gastei com mercado em março?"). Roda no seu computador, chama a API do app com um token seu e **só lê**: não há como criar, alterar ou pagar nada por aqui.

O que o Claude consulta passa pela Anthropic, como qualquer conversa. Veja a Política de Privacidade do app.

## Instalar

Precisa do Node 22 ou mais novo.

```powershell
cd mcp
npm ci
npm run build
```

Use `npm ci`, não `npm install`: o npm 10 falha ao recalcular as dependências deste pacote.

## Criar o token

No app, abra **Configurações → Acesso do Claude**, crie um token e copie: ele aparece uma única vez. Cole só no seu terminal ou no arquivo de configuração do Claude no seu computador. **Nunca** numa conversa, em `.mcp.json` ou em outro arquivo do projeto.

`GF_API_URL` é o endereço da API: no domínio do app, termina em `/api` (exemplo: `https://meu-app.exemplo/api`). Precisa ser `https://`; só `localhost` e `127.0.0.1` aceitam `http://`.

## Claude Code

No PowerShell, na pasta `mcp`. O primeiro comando pede o token, para ele não ficar no histórico do terminal:

```powershell
$token = Read-Host "Cole o token"
```

```powershell
claude mcp add gestao-financeira --scope user --env "GF_API_URL=https://meu-app.exemplo/api" --env "GF_TOKEN=$token" -- node "$PWD\dist\index.js"
```

```powershell
Remove-Variable token
```

Confira com `claude mcp list`. O escopo `user` guarda a configuração, com o token, no seu usuário do computador, fora do projeto.

## Claude Desktop

Em **Configurações → Desenvolvedor → Editar configuração**, acrescente em `claude_desktop_config.json` (com o caminho completo e `\\` no Windows) e reinicie o Claude:

```json
{
  "mcpServers": {
    "gestao-financeira": {
      "command": "node",
      "args": ["C:\\caminho\\do\\projeto\\mcp\\dist\\index.js"],
      "env": {
        "GF_API_URL": "https://meu-app.exemplo/api",
        "GF_TOKEN": "cole o token aqui"
      }
    }
  }
}
```

## Ferramentas

| Ferramenta | O que traz |
|---|---|
| `listar_contas` | Contas e reservas, saldo livre e guardado, hoje |
| `listar_categorias` | Categorias ativas |
| `resumo_do_mes` | Os números do Início: entrou, saiu, o que falta, previsão, vencimentos, categorias, evolução |
| `extrato_do_mes` | Lançamentos do mês, com filtro por tipo, categoria e texto |
| `fatura_do_cartao` | Cartões e, com o ID de um deles, a fatura do mês com as compras |

Os valores saem em reais. Listas longas são cortadas com aviso, e os totais contam tudo. Consultar um mês no app cria os lançamentos fixos dele, como abrir a tela; por isso o limite é 1 mês à frente.

## Se algo falhar

- **Token recusado:** venceu, foi revogado ou caiu com "sair de todos os dispositivos". Crie outro, rode `claude mcp remove gestao-financeira --scope user` e adicione de novo.
- **O app não respondeu em 90 segundos:** o servidor gratuito do Render estava parado. Tente de novo em um minuto.
- **429 hibernate-rate-limited:** o Render recusou acordar o servidor. É preciso um Manual Deploy no painel dele.
- **Computador perdido ou token exposto:** revogue em **Configurações → Acesso do Claude**.

## Desenvolvimento

`npm run typecheck` · `npm run build` · `npm test`. Testes e experiências só com dados fictícios, nunca com produção. Plano e decisões em [`docs/plano-mcp.md`](../docs/plano-mcp.md).
