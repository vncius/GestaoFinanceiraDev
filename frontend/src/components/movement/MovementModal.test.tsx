import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { MovementModal, MovementSubmit } from './MovementModal';
import { DialogProvider } from '../../contexts/DialogContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Category, FinancialTransaction } from '../../types';

const categories = [
  { id: 'mercado', name: 'Mercado', type: 'EXPENSE', active: true },
  { id: 'salario', name: 'Salário', type: 'INCOME', active: true },
] as Category[];
const accounts = [{ id: 'a1', name: 'Conta', active: true }] as never;

function renderForm(props: Partial<React.ComponentProps<typeof MovementModal>> = {}) {
  const onSubmit = vi.fn<(d: MovementSubmit) => void>();
  render(
    <QueryClientProvider client={new QueryClient()}>
    <DialogProvider>
      <MovementModal
        open
        onClose={() => {}}
        categories={categories}
        accounts={accounts}
        defaultAccountId="a1"
        month={10}
        year={2026}
        saving={false}
        onSubmit={onSubmit}
        {...props}
      />
    </DialogProvider>
    </QueryClientProvider>,
  );
  return { onSubmit };
}

function fill(description: string, amount: string) {
  fireEvent.change(screen.getByPlaceholderText(/Ex\.:/), { target: { value: description } });
  fireEvent.change(screen.getByPlaceholderText('R$ 0,00'), { target: { value: amount } });
}

describe('MovementModal', () => {
  it('cria uma saída comum (pagamento) com os campos essenciais', () => {
    const { onSubmit } = renderForm();
    fill('Feira', '4550');
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'payment',
        settleNow: false,
        payload: expect.objectContaining({ description: 'Feira', amount: 4550, categoryId: 'mercado', recurrence: 'UNIQUE', sourceAccountId: 'a1' }),
      }),
    );
  });

  it('trocar para Entrada usa categorias de entrada e "Já recebi" pede efetivação', () => {
    const { onSubmit } = renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Entrada' }));
    fill('Salário', '500000');
    fireEvent.click(screen.getByLabelText('Já recebi'));
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'income', settleNow: true, payload: expect.objectContaining({ categoryId: 'salario', targetAccountId: 'a1' }) }),
    );
  });

  it('gasto pode sair de uma reserva (em grupo próprio); entrada volta para conta comum', () => {
    const { onSubmit } = renderForm({
      accounts: [
        { id: 'a1', name: 'Conta', active: true },
        { id: 'a2', name: 'Outra', active: true },
        { id: 'r1', name: 'Férias', active: true, isReserve: true },
      ] as never,
      defaultAccountId: 'r1',
      accountProminent: true,
    });
    expect(document.querySelector('optgroup')!.label).toBe('Reservas');
    fill('Hotel', '90000');
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ payload: expect.objectContaining({ sourceAccountId: 'r1' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'Entrada' }));
    expect(document.querySelector('optgroup')).toBeNull();
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ payload: expect.objectContaining({ targetAccountId: 'a1' }) }));
  });

  it('"Mais opções" guarda fixo e fora do comum', () => {
    const { onSubmit } = renderForm();
    fill('Conserto', '30000');
    fireEvent.click(screen.getByText('Mais opções'));
    fireEvent.click(screen.getByLabelText('Repete todo mês'));
    fireEvent.click(screen.getByLabelText('Gasto fora do comum'));
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'extra', payload: expect.objectContaining({ recurrence: 'FIXED' }) }),
    );
  });

  it('na edição, o tipo fica travado e há "Marcar como pago"', () => {
    const tx = {
      id: 't1', type: 'PAYMENT', description: 'Aluguel', categoryId: 'mercado', amount: 150000,
      expectedDate: '2026-10-05T12:00:00.000Z', status: 'PENDING', sourceAccountId: 'a1', targetAccountId: null,
      notes: null, recurrence: 'UNIQUE',
    } as FinancialTransaction;
    renderForm({ item: { kind: 'payment', tx }, onSettle: vi.fn() });
    expect(screen.getByText('Editar saída')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Entrada' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Marcar como pago')).toBeTruthy();
    expect(screen.queryByLabelText('Já paguei')).toBeNull();
  });
});

describe('MovementModal — nota fiscal (I7)', () => {
  const nfAccounts = [
    { id: 'a1', name: 'PJ', active: true, invoiceTaxEnabled: true, invoiceTaxDefaultRateBps: 600, invoiceTaxDueDay: 20 },
  ] as never;

  it('conta que emite NF: marcada, alíquota padrão, prévia e payload com alíquota e emissão', () => {
    const { onSubmit } = renderForm({ accounts: nfAccounts });
    fireEvent.click(screen.getByRole('button', { name: 'Entrada' }));
    fill('Cliente', '1000000');
    expect((screen.getByLabelText('Nota fiscal') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByPlaceholderText('6') as HTMLInputElement).value).toBe('6');
    expect(screen.getByText(/Imposto R\$\s600,00/)).toBeTruthy();
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'income', payload: expect.objectContaining({ taxRateBps: 600, issueDate: expect.any(String) }) }),
    );
  });

  it('alíquota vazia bloqueia o salvamento', () => {
    const { onSubmit } = renderForm({ accounts: nfAccounts });
    fireEvent.click(screen.getByRole('button', { name: 'Entrada' }));
    fill('Cliente', '1000000');
    fireEvent.change(screen.getByPlaceholderText('6'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('conta sem NF: entrada comum não manda alíquota', () => {
    const { onSubmit } = renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Entrada' }));
    fill('Salário', '500000');
    fireEvent.click(screen.getByText('Salvar'));
    const payload = (onSubmit.mock.calls[0][0] as unknown as { payload: Record<string, unknown> }).payload;
    expect('taxRateBps' in payload).toBe(false);
  });
});

describe('MovementModal — NF com imposto pago (I8)', () => {
  const nfAccounts = [
    { id: 'a1', name: 'PJ', active: true, invoiceTaxEnabled: true, invoiceTaxDefaultRateBps: 600, invoiceTaxDueDay: 20 },
  ] as never;
  const nfTx = {
    id: 'nf1', type: 'INCOME', description: 'Cliente', categoryId: 'salario', amount: 1000000,
    expectedDate: '2026-10-10T00:00:00.000Z', actualDate: null, status: 'PENDING', sourceAccountId: null,
    targetAccountId: 'a1', originType: null, originId: null, taxRateBps: 600, issueDate: '2026-10-05T00:00:00.000Z',
    notes: null, recurrence: 'UNIQUE', recurringGroupId: null, recurringActive: true, createdAt: '', updatedAt: '',
  } as FinancialTransaction;

  it('mostra o aviso, trava valor e datas e esconde o excluir', () => {
    renderForm({ accounts: nfAccounts, item: { kind: 'income', tx: { ...nfTx, invoiceTaxPaid: true } }, onDelete: vi.fn() });
    expect(screen.getByText(/O imposto de out\/26 já foi pago/)).toBeTruthy();
    expect(screen.getByPlaceholderText('R$ 0,00').matches(':disabled')).toBe(true);
    expect(screen.getByPlaceholderText('6').matches(':disabled')).toBe(true);
    expect(screen.getByPlaceholderText(/Ex\.:/).matches(':disabled')).toBe(false);
    expect(screen.queryByLabelText('Excluir')).toBeNull();
  });

  it('sem imposto pago, a NF segue editável', () => {
    renderForm({ accounts: nfAccounts, item: { kind: 'income', tx: nfTx }, onDelete: vi.fn() });
    expect(screen.queryByText(/já foi pago/)).toBeNull();
    expect((screen.getByPlaceholderText('R$ 0,00') as HTMLInputElement).disabled).toBe(false);
  });
});

describe('MovementModal — compra no cartão (U18)', () => {
  const cards = [{ id: 'nu', name: 'Nubank', active: true }] as never;

  it('saída paga com cartão vira lançamento parcelado do cartão', () => {
    const { onSubmit } = renderForm({ cards });
    fill('Geladeira', '300000');
    fireEvent.change(screen.getByDisplayValue('Conta (débito, Pix, dinheiro)'), { target: { value: 'nu' } });
    fireEvent.change(screen.getByDisplayValue('À vista'), { target: { value: '3' } });
    expect(screen.queryByLabelText('Já paguei')).toBeNull();
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: 'card',
      cardId: 'nu',
      payload: expect.objectContaining({ description: 'Geladeira', totalAmount: 300000, entryType: 'INSTALLMENT', installmentsCount: 3, expenseCategoryId: 'mercado' }),
    });
  });

  it('sem cartão, não mostra "Pagar com"', () => {
    renderForm();
    expect(screen.queryByText('Pagar com')).toBeNull();
  });
});

describe('MovementModal — parcelado na conta', () => {
  it('manda o valor da parcela e a quantidade, com prévia do total', () => {
    const { onSubmit } = renderForm();
    fill('Lote', '120000');
    fireEvent.click(screen.getByLabelText('Parcelado'));
    fireEvent.change(screen.getByPlaceholderText('48'), { target: { value: '48' } });
    expect(screen.getByText('Valor da parcela')).toBeTruthy();
    expect(screen.getByText(/48x de R\$\s1\.200,00 = R\$\s57\.600,00/)).toBeTruthy();
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'payment', payload: expect.objectContaining({ amount: 120000, installmentsCount: 48 }) }),
    );
  });

  it('sem quantidade válida, não salva', () => {
    const { onSubmit } = renderForm();
    fill('Lote', '120000');
    fireEvent.click(screen.getByLabelText('Parcelado'));
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('MovementModal — item de conta encerrada', () => {
  const tx = {
    id: 't', description: 'Aluguel', amount: 9000, status: 'PAID', categoryId: 'mercado', sourceAccountId: 'x', recurrence: 'UNIQUE',
    expectedDate: '2026-10-05T00:00:00.000Z', actualDate: '2026-10-05T00:00:00.000Z', notes: null,
  } as FinancialTransaction;

  it('trava valor, data e conta, sem excluir, e reenvia a conta dela', () => {
    const { onSubmit } = renderForm({
      item: { kind: 'payment', tx },
      accounts: [
        { id: 'a1', name: 'Conta', active: true },
        { id: 'x', name: 'Empresa', active: false, closedAt: '2026-11-01T12:00:00.000Z' },
      ] as never,
      accountProminent: true,
      onDelete: vi.fn(),
    });
    expect(screen.getByText(/A conta Empresa está encerrada/)).toBeTruthy();
    expect(screen.getByPlaceholderText('R$ 0,00').closest('fieldset')?.disabled).toBe(true);
    expect((screen.getByDisplayValue('Empresa') as HTMLElement).closest('fieldset')?.disabled).toBe(true);
    expect(screen.queryByTitle('Excluir')).toBeNull();
    fireEvent.change(screen.getByDisplayValue('Aluguel'), { target: { value: 'Aluguel da sala' } });
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ description: 'Aluguel da sala', amount: 9000, sourceAccountId: 'x' }),
    }));
  });
});
