# Layout de importação

O app importa três tipos de arquivo:

| Importação | Formatos | Onde | O que grava |
|---|---|---|---|
| [Extrato bancário](#1-extrato-bancário) | `.csv`, `.ofx` | Movimentações → menu "⋯" → Importar extrato bancário; Configurações → Seus dados | Entradas e gastos em uma conta |
| [Fatura de cartão](#2-fatura-de-cartão) | `.ofx` | Cartões → Importar Fatura (OFX) | Compras, parcelas e estornos do cartão |
| [Backup](#3-backup-restauração) | `.json` | Configurações → Seus dados | **Substitui** os dados da conta |

Vale para todas: até 20 MB por envio e 20 chamadas de importação a cada 10 minutos (a prévia e a confirmação contam separadamente). Salve os arquivos em **UTF-8**.

Extrato e fatura mostram uma prévia; nada é gravado antes da confirmação.

---

## 1. Extrato bancário

### 1.1 CSV

| Coluna | Obrigatória | Nomes aceitos no cabeçalho | Formato |
|---|---|---|---|
| Data | Sim | `data`, `date` | `DD/MM/AAAA` ou `AAAA-MM-DD` |
| Descrição | Sim | `descricao`, `descrição`, `description`, `historico`, `histórico` | Texto |
| Valor | Sim | `valor`, `amount`, `value` | Positivo = entrada; negativo = saída |

- **Separador:** `;` se a primeira linha tiver `;`; senão `,`.
- **Cabeçalho:** opcional. Sem ele, a ordem é Data, Descrição, Valor. Com ele, a ordem é livre e colunas extras são ignoradas. Maiúsculas não importam.
- **Aspas:** campo com o separador vai entre aspas (`"Mercado; filial 2"`); aspas internas são duplicadas. Quebra de linha dentro do campo não é aceita.
- **Linhas descartadas sem aviso:** as que não têm data, descrição ou valor, ou cujo valor não é número.

Exemplo:

```csv
Data;Descrição;Valor
05/12/2026;PIX recebido Cliente A;1500,00
06/12/2026;Conta de luz;-230,45
2026-12-07;Tarifa bancária;-12,90
```

#### Valores

| Escrito | Lido como |
|---|---|
| `1500,00` · `1.500,00` · `R$ 1.500,00` · `1500.00` | R$ 1.500,00 |
| `-230,45` · `-R$ 230,45` | saída de R$ 230,45 |

Evite:

| Escrito | Problema |
|---|---|
| `1,500.00` (padrão americano) | Lido como R$ 1,50 |
| `1.500` (milhar sem centavos) | Lido como R$ 1,50 |
| `(230,45)` | Linha descartada |
| `230,45 D` | Vira **entrada**; use o sinal `-` |
| `0,00` | Desmarque na prévia, senão o lote inteiro é recusado |
| Débito e crédito em colunas separadas | Não suportado; junte em uma coluna com sinal |

#### Datas

Use dia e mês com dois dígitos e ano com quatro. Outros formatos (`5/12/2026`, `05/12/26`, `05-12-2026`) **não são recusados**: passam como texto e gravam uma data inválida. Confira a coluna de data na prévia.

### 1.2 OFX (extrato)

Reconhecido pela extensão `.ofx` ou pela tag `<OFX>`. Cada lançamento é um bloco `<STMTTRN>…</STMTTRN>`.

| Tag | Obrigatória | Uso |
|---|---|---|
| `DTPOSTED` | Sim | Data; usa os 8 primeiros dígitos (`AAAAMMDD`) |
| `TRNAMT` | Sim | Valor, com **ponto** decimal; o sinal define entrada ou saída |
| `NAME` ou `MEMO` | Sim (uma delas) | Descrição; `NAME` tem prioridade |

```
<STMTTRN>
<DTPOSTED>20261206120000
<TRNAMT>-230.45
<MEMO>Conta de luz
</STMTTRN>
```

### 1.3 Prévia e gravação

- Escolha a **conta de destino** (uma por importação).
- É possível marcar ou desmarcar linhas e inverter entrada/saída. Data, descrição e valor não são editáveis.
- Vêm desmarcadas:
  - **possível duplicado:** mesma data, valor e descrição de um lançamento já existente;
  - **possível pagamento de fatura:** saída com "fatura" ou "pagamento/pgto cartão" na descrição (o gasto já entra pelo cartão).
- Entrada é gravada como *recebida*; saída, como *gasto extra pago*. A data prevista e a efetiva são a data do arquivo.
- Os lançamentos entram **sem categoria**.

---

## 2. Fatura de cartão

Somente OFX.

| Tag | Obrigatória | Uso |
|---|---|---|
| `DTPOSTED` | Sim | Data da compra (`AAAAMMDD`) |
| `TRNAMT` | Sim | **Negativo = compra; positivo = estorno/crédito** |
| `NAME` ou `MEMO` | Sim (uma delas) | Descrição |
| `FITID` | Não | Identificador do banco; detecta reimportação com mais segurança |

**Parcelas:** compra com `NN/MM` no fim da descrição (ex.: `LOJA XYZ 03/12`) é reconhecida como parcela 3 de 12. O sufixo sai da descrição. Se marcada a opção de parcelas futuras, o app cria da 3ª à 12ª, todas com o mesmo valor (as anteriores não são recriadas).

**Fatura de destino:** compra com dia **anterior** ao fechamento entra na fatura do próprio mês; no dia do fechamento ou depois, na do mês seguinte.

**Na prévia:**

- Editáveis: descrição, tipo (à vista ou estorno) e categoria.
- Categoria é obrigatória. A sugestão é feita por IA (descrições e nomes das categorias são enviados ao provedor); sem sugestão, usa uma categoria "Outros", se houver.
- Vêm desmarcadas:
  - **possível duplicado:** mesmo `FITID`, ou mesmo valor na mesma fatura (com `FITID` igual, dá para sobrescrever o lançamento anterior);
  - **possível pagamento da fatura anterior:** valor positivo com "pagamento" ou "pgto";
  - **fatura diferente** da que está aberta na tela.

---

## 3. Backup (restauração)

O arquivo é o `.json` gerado pela própria exportação de backup. **Restaurar apaga e substitui** os dados atuais e exige confirmação.

```json
{
  "version": 2,
  "exportedAt": "2026-12-22T12:00:00.000Z",
  "data": {
    "accounts": [],
    "categories": [],
    "settings": [],
    "financialTransactions": [],
    "creditCards": [],
    "creditCardEntries": [],
    "creditCardInstallments": [],
    "creditCardInvoices": []
  }
}
```

- As oito listas são obrigatórias (podem ser vazias), com até 50.000 itens cada.
- Cada item precisa de `id`. O dono (`tenantId`) é sempre o de quem importa.
- Valores em **centavos inteiros** (`150000` = R$ 1.500,00); percentual de imposto em pontos-base (`600` = 6%).
- Campos desconhecidos só são aceitos com valor simples (sem objetos ou listas).
- Tipos de conta não fazem parte do arquivo.
- `closedAt` (opcional, em contas): data e hora em que a conta foi encerrada; só vale com `active: false`. Inativa sem ele = desativada, fora de "Todas as contas".
- Contas aceitam dois campos opcionais: `isReserve` (é uma reserva) e `heldInAccountId` (`id` da conta comum onde ela está guardada; `null` = fora das contas do app). Backups antigos, sem eles, restauram normalmente. Se a conta apontada não existir, estiver inativa ou for outra reserva, a reserva volta como fora das contas.
- Atualizações de saldo de reserva são itens de `financialTransactions` com `type: "ADJUSTMENT"`: `amount` é a diferença (0 = só conferido), com a conta em `targetAccountId` (aumento) ou `sourceAccountId` (queda) e o motivo em `notes`. Backups antigos, sem elas, restauram normalmente.

---

## CSV exportado pelo app

O CSV de lançamentos exportado pode ser lido pela importação de extrato, mas só **Data, Descrição e Valor** são aproveitados. Categoria, conta, tipo e status se perdem, e transferências viram entradas e saídas comuns. Para mover ou restaurar dados, use o backup.
