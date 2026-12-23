import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { QuickAddModal } from './QuickAddModal';
import { DialogProvider } from '../../contexts/DialogContext';
import { useAccount } from '../../contexts/AccountContext';
import { CashFlowService } from '../../services/cash-flow.service';

vi.mock('../../contexts/AccountContext', () => ({ useAccount: vi.fn() }));
vi.mock('../../contexts/MonthContext', () => ({ useMonth: () => ({ month: 10, year: 2026 }) }));
vi.mock('../../services/categories.service', () => ({
  CategoriesService: { findAll: vi.fn().mockResolvedValue([{ id: 'c', name: 'Mercado', type: 'EXPENSE', active: true }]) },
}));
vi.mock('../../services/cash-flow.service', () => ({
  CashFlowService: { createPayment: vi.fn().mockResolvedValue({ id: 'tx' }), payPayment: vi.fn().mockResolvedValue({}) },
}));

function renderModal(accountCount: number, url = '/cash-flow') {
  const accounts = [
    ...Array.from({ length: accountCount }, (_, i) => ({ id: `a${i}`, name: `Conta ${i}`, active: true })),
    ...(url.includes('reserve=') ? [{ id: 'r', name: 'Reserva', active: true, isReserve: true }] : []),
  ];
  vi.mocked(useAccount).mockReturnValue({ accountId: 'a0', accounts } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <DialogProvider>
          <QuickAddModal open onClose={() => {}} />
        </DialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QuickAddModal', () => {
  it('abre o formulário único (Entrada/Saída) sem atalho de transferência com uma conta', () => {
    renderModal(1);
    expect(screen.getByText('Novo lançamento')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Saída' })).toBeTruthy();
    expect(screen.queryByText('Transferência entre suas contas')).toBeNull();
  });

  it('com duas contas, o atalho troca para o formulário de transferência', () => {
    renderModal(2);
    fireEvent.click(screen.getByText('Transferência entre suas contas'));
    expect(screen.getByText('Nova Transferência')).toBeTruthy();
  });

  it('com uma reserva aberta, o gasto sai dela e a conta fica à vista', () => {
    renderModal(2, '/cash-flow?reserve=r');
    expect((screen.getByRole('option', { name: 'Reserva' }).closest('select') as HTMLSelectElement).value).toBe('r');
  });

  it('"Já paguei" em outro dia envia a data informada no pagamento', async () => {
    renderModal(1);
    // As categorias chegam depois de abrir: escolhe na lista.
    const option = await screen.findByRole('option', { name: 'Mercado' });
    fireEvent.change(option.closest('select')!, { target: { value: 'c' } });
    fireEvent.change(screen.getByPlaceholderText(/Ex\.:/), { target: { value: 'Feira' } });
    fireEvent.change(screen.getByPlaceholderText('R$ 0,00'), { target: { value: '4550' } });
    fireEvent.click(screen.getByLabelText('Já paguei'));
    fireEvent.click(screen.getByText('Pagou em outro dia?'));
    fireEvent.change(screen.getByLabelText('Dia do pagamento'), { target: { value: '2025-02-27' } });
    fireEvent.click(screen.getByText('Salvar'));
    await waitFor(() => expect(CashFlowService.payPayment).toHaveBeenCalledWith('tx', { actualDate: '2025-02-27' }));
  });
});
