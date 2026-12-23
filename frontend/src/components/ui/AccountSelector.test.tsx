import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AccountSelector } from './AccountSelector';
import { useAccount } from '../../contexts/AccountContext';

vi.mock('../../contexts/AccountContext', () => ({ useAccount: vi.fn() }));

const Search = () => <output>{useLocation().search}</output>;
const render = (ui: React.ReactElement, url = '/cash-flow') =>
  rtlRender(<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>);

const setAccountId = vi.fn();
const setViewAll = vi.fn();
const account = (id: string, name: string) => ({ id, name }) as never;

function mockAccount(overrides: Record<string, unknown> = {}) {
  vi.mocked(useAccount).mockReturnValue({
    accountId: 'pj',
    setAccountId,
    viewAll: true,
    setViewAll,
    scopeAccountId: null,
    accounts: [account('pj', 'PJ'), account('pf', 'PF')],
    inactiveAccounts: [],
    activeAccount: null,
    ...overrides,
  });
}

describe('AccountSelector', () => {
  beforeEach(() => {
    setAccountId.mockReset();
    setViewAll.mockReset();
  });

  it('com uma conta só, não aparece', () => {
    mockAccount({ accounts: [account('pj', 'PJ')] });
    const { container } = render(<AccountSelector allowAll />);
    expect(container.innerHTML).toBe('');
  });

  it('com allowAll, oferece "Todas as contas" e mostra-a selecionada', () => {
    mockAccount();
    render(<AccountSelector allowAll />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(screen.getByText('Todas as contas')).toBeTruthy();
    expect(select.value).toBe('__ALL__');
  });

  it('sem allowAll, não oferece "Todas" e mostra a última conta específica', () => {
    mockAccount();
    render(<AccountSelector />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(screen.queryByText('Todas as contas')).toBeNull();
    expect(select.value).toBe('pj');
  });

  it('escolher uma conta com allowAll sai do consolidado', () => {
    mockAccount();
    render(<AccountSelector allowAll />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'pf' } });
    expect(setViewAll).toHaveBeenCalledWith(false);
    expect(setAccountId).toHaveBeenCalledWith('pf');
  });

  it('escolher "Todas" mantém a última conta específica', () => {
    mockAccount({ viewAll: false, scopeAccountId: 'pj' });
    render(<AccountSelector allowAll />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '__ALL__' } });
    expect(setViewAll).toHaveBeenCalledWith(true);
    expect(setAccountId).not.toHaveBeenCalled();
  });

  const reserve = { id: 'apos', name: 'Aposentadoria', isReserve: true } as never;

  it('reserva não é opção', () => {
    mockAccount({ accounts: [account('pj', 'PJ'), reserve] });
    render(<AccountSelector allowAll />);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Todas as contas', 'PJ']);
  });

  it('com uma reserva aberta, mostra qual é, e escolher uma conta sai dela', () => {
    mockAccount({ accounts: [account('pj', 'PJ'), reserve] });
    render(<><AccountSelector allowAll /><Search /></>, '/cash-flow?reserve=apos');
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.selectedOptions[0].textContent).toBe('Aposentadoria');
    fireEvent.change(select, { target: { value: 'pj' } });
    expect(setAccountId).toHaveBeenCalledWith('pj');
    expect(screen.getByRole('status').textContent).toBe('');
  });

  const closed = { id: 'x', name: 'Encerrada', active: false, closedAt: '2027-02-28T12:00:00.000Z' } as never;

  it('conta encerrada não é opção, mas mantém "Todas as contas" com uma aberta só', () => {
    mockAccount({ accounts: [account('pj', 'PJ')], inactiveAccounts: [closed] });
    render(<AccountSelector allowAll />);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Todas as contas', 'PJ']);
  });

  it('desativada antiga não traz o seletor de volta', () => {
    mockAccount({ accounts: [account('pj', 'PJ')], inactiveAccounts: [{ id: 'y', name: 'Antiga', active: false }] });
    const { container } = render(<AccountSelector allowAll />);
    expect(container.innerHTML).toBe('');
  });

  it('com a encerrada aberta, mostra qual é, e escolher outra sai dela', () => {
    mockAccount({ inactiveAccounts: [closed] });
    render(<><AccountSelector allowAll /><Search /></>, '/cash-flow?closed=x');
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.selectedOptions[0].textContent).toBe('Encerrada');
    fireEvent.change(select, { target: { value: 'pf' } });
    expect(setAccountId).toHaveBeenCalledWith('pf');
    expect(screen.getByRole('status').textContent).toBe('');
  });
});
