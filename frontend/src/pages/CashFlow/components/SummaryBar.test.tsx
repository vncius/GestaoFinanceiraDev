import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../../i18n';
import { SummaryBar } from './SummaryBar';
import { formatCurrency } from '../../../utils/money';
import { CashFlowSummary } from '../../../types';

const base: CashFlowSummary = {
  initialBalance: 100000,
  projectedInitialBalance: 150000,
  receivedIncome: 50000,
  expectedIncome: 0,
  paidPayments: 0,
  expectedPayments: 20000,
  paidExtraExpenses: 0,
  expectedExtraExpenses: 0,
  paidCreditCardInvoices: 0,
  creditCardInvoices: 0,
  pendingIncome: 0,
  pendingIncomeCount: 0,
  pendingExpenses: 20000,
  pendingExpensesCount: 1,
  pendingSavings: 0,
  pendingSavingsCount: 0,
  transferInflow: 0,
  transferOutflow: 0,
  expectedTransferInflow: 0,
  expectedTransferOutflow: 0,
  advanceIncome: 0,
  advanceExpenses: 0,
  advanceTransferInflow: 0,
  advanceTransferOutflow: 0,
  reserveTransfers: 0,
  expectedReserveTransfers: 0,
  advanceReserveTransfers: 0,
  reserveIncome: 0,
  expectedReserveIncome: 0,
  reserveExpenses: 0,
  expectedReserveExpenses: 0,
  adjustments: 0,
  realizedBalance: 150000,
  projectedBalance: 130000,
};

const now = new Date();
const currentMonth = now.getMonth() + 1;
const currentYear = now.getFullYear();
const future = new Date(currentYear, now.getMonth() + 2, 1);

function renderBar(summary: CashFlowSummary, month = currentMonth, year = currentYear, expanded = true) {
  return render(
    <SummaryBar summary={summary} month={month} year={year} expanded={expanded} onToggleExpanded={() => {}} />,
  );
}

describe('SummaryBar', () => {
  it('mostra o que já aconteceu e o que falta, sem detalhes até pedir', () => {
    renderBar({ ...base, paidPayments: 1000, pendingIncome: 5000 }, currentMonth, currentYear, false);
    for (const label of ['Entrou', 'Saiu', 'Saldo', 'Falta receber', 'Falta pagar', 'Previsto']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText('Saldo no início do mês')).toBeNull();
  });

  it('"Falta guardar" fica separado de "Falta pagar" e some quando é zero', () => {
    const { unmount } = renderBar(base);
    expect(screen.queryByText('Falta guardar')).toBeNull();
    unmount();
    renderBar({ ...base, pendingIncome: 5000, pendingSavings: 12345, pendingSavingsCount: 1 });
    expect(screen.getByText('Falta guardar').closest('div')!.textContent).toContain('123,45');
    expect(screen.getByText('Falta pagar').closest('div')!.textContent).toContain('200,00');
  });

  it('atualização de saldo é uma linha própria dos detalhes, fora de Entrou e Saiu', () => {
    const { unmount } = renderBar(base);
    expect(screen.queryByText('Saldo atualizado (ajustes)')).toBeNull();
    unmount();
    renderBar({ ...base, paidPayments: 1000, adjustments: -12345, realizedBalance: base.realizedBalance - 12345 });
    expect(screen.getByText('Saldo atualizado (ajustes)').closest('div')!.textContent).toContain('-R$');
    expect(screen.getByText('Entrou').closest('div')!.textContent).toContain(formatCurrency(base.receivedIncome));
    expect(screen.getByText('Saiu').closest('div')!.textContent).toContain(formatCurrency(1000));
  });

  it('sem transferências no mês, os detalhes não mostram "Entre suas contas"', () => {
    renderBar(base);
    expect(screen.getByText('Saldo no início do mês')).toBeTruthy();
    expect(screen.queryByText('Entre suas contas')).toBeNull();
  });

  it('transferência fica fora de Saiu e aparece em "Entre suas contas"', () => {
    renderBar({ ...base, transferOutflow: 30000, realizedBalance: 120000 });
    expect(screen.getByText('Entre suas contas')).toBeTruthy();
    expect(screen.queryByText('Saiu')).toBeNull();
  });

  it('mostra os adiantados em linha própria só quando não são zero', () => {
    const { unmount } = renderBar(base);
    expect(screen.queryByText(/adiantado/i)).toBeNull();
    unmount();

    renderBar({ ...base, advanceExpenses: 12345, realizedBalance: 137655 });
    expect(screen.getByText('Pago adiantado de outros meses').closest('div')!.textContent).toContain('123,45');
    expect(screen.queryByText('Recebido adiantado de outros meses')).toBeNull();
    expect(screen.queryByText('Adiantado entre suas contas')).toBeNull();
    expect(screen.queryByText('Saiu')).toBeNull();
  });

  it('esconde o que está zerado, mas nunca o saldo', () => {
    renderBar(
      { ...base, receivedIncome: 0, pendingExpenses: 0, realizedBalance: 0, projectedBalance: 0 },
      currentMonth, currentYear, false,
    );
    for (const label of ['Entrou', 'Saiu', 'Falta receber', 'Falta pagar']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.getByText('Saldo')).toBeTruthy();
    // Sem pendências, repetiria o saldo.
    expect(screen.queryByText('Previsto')).toBeNull();
  });

  it('com reservas, fala em livre e mostra o que foi guardado e pago por elas', () => {
    render(
      <SummaryBar
        summary={{ ...base, transferOutflow: 30000, reserveTransfers: -30000, reserveExpenses: 9000, expectedReserveTransfers: -5000 }}
        month={currentMonth} year={currentYear} expanded onToggleExpanded={() => {}} free
      />,
    );
    for (const label of ['Livre', 'Livre previsto', 'Livre no início do mês', 'Livre atual']) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText('Saldo')).toBeNull();
    expect(screen.queryByText('Entre suas contas')).toBeNull();
    const line = (label: string) => screen.getByText(label).closest('div')!.textContent;
    expect(line('Guardado em reservas')).toContain('300,00');
    expect(line('Pago direto das reservas')).toContain('90,00');
    expect(line('Previsto guardar em reservas')).toContain('50,00');
    expect(screen.queryByText('Recebido direto nas reservas')).toBeNull();
  });

  it('em mês futuro, avisa que os previstos são acumulados', () => {
    renderBar(base, future.getMonth() + 1, future.getFullYear());
    expect(screen.getByText(/Previstos acumulados de/)).toBeTruthy();
  });

  it('no mês atual não mostra intervalo acumulado', () => {
    renderBar(base);
    expect(screen.queryByText(/Previstos acumulados de/)).toBeNull();
  });
});
