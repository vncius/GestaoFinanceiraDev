import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import '../../../i18n';
import { InvoiceTaxModal } from './InvoiceTaxModal';
import { DialogProvider } from '../../../contexts/DialogContext';
import { FinancialTransaction } from '../../../types';

vi.mock('../../../services/cash-flow.service', () => ({
  CashFlowService: { getInvoiceTax: async () => ({ invoices: [], calculatedTotal: 0, competence: null }) },
}));

// Pago em 18/03 às 22h no Brasil: o instante já é dia 19 em UTC.
const expense = {
  id: 'tax', description: 'Imposto', amount: 5000, status: 'PAID', sourceAccountId: 'a', notes: null,
  expectedDate: '2025-04-20T00:00:00.000Z', actualDate: '2025-03-19T01:00:00.000Z',
} as FinancialTransaction;

describe('Imposto a pagar — data do pagamento', () => {
  beforeAll(() => { vi.stubEnv('TZ', 'America/Sao_Paulo'); });
  afterAll(() => { vi.unstubAllEnvs(); });

  it('mostra o dia do usuário e corrige só a data', () => {
    const onPaymentDate = vi.fn();
    const onSave = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DialogProvider>
          <InvoiceTaxModal
            open onClose={() => {}} expense={expense} accounts={[{ id: 'a', name: 'Conta', active: true }] as never}
            saving={false} paying={false} onSave={onSave} onPay={() => {}} onPaymentDate={onPaymentDate} onRevert={() => {}}
          />
        </DialogProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/18\/03\/2025/, { selector: 'span.rounded-full' })).toBeTruthy();
    const input = screen.getByLabelText('Dia do pagamento') as HTMLInputElement;
    expect(input.value).toBe('2025-03-18');
    fireEvent.change(input, { target: { value: '2025-03-17' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onPaymentDate).toHaveBeenCalledWith('2025-03-17');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('conta pagadora encerrada: sem desmarcar, com vencimento e conta travados', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DialogProvider>
          <InvoiceTaxModal
            open onClose={() => {}} expense={expense}
            accounts={[{ id: 'b', name: 'Outra', active: true }, { id: 'a', name: 'Empresa', active: false, closedAt: '2025-05-01T12:00:00.000Z' }] as never}
            saving={false} paying={false} onSave={() => {}} onPay={() => {}} onPaymentDate={() => {}} onRevert={() => {}}
          />
        </DialogProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/A conta Empresa está encerrada/)).toBeTruthy();
    expect(screen.queryByText('Desmarcar pagamento')).toBeNull();
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect([select.disabled, select.value]).toEqual([true, 'a']);
  });
});
