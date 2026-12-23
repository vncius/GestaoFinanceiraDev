import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../../i18n';
import { TransferModal } from './TransferModal';
import { DialogProvider } from '../../../contexts/DialogContext';
import { TransferFlowItem } from '../../../types';

const accounts = [
  { id: 'pf', name: 'Pessoal', active: true },
  { id: 'pj', name: 'Empresa', active: true },
  { id: 'rs', name: 'Reserva', active: true },
] as never;

describe('TransferModal — edição', () => {
  it('usa a conta da própria perna, não a última conta selecionada (visão "Todas as contas")', () => {
    const item: TransferFlowItem = {
      id: 'leg', transferGroupId: 'g', accountId: 'pj', direction: 'OUT', description: 'Pró-labore',
      amount: 600000, expectedDate: '2026-10-06T12:00:00.000Z', actualDate: null, status: 'PENDING',
      notes: null, counterpartAccountId: 'rs', counterpartAccountName: 'Reserva', isAutoReserve: false, isReserveMove: false, recurrence: 'UNIQUE',
    };
    const onSave = vi.fn();
    render(
      <DialogProvider>
        <TransferModal open onClose={() => {}} item={item} accountId="pf" accounts={accounts} month={10} year={2026} onSave={onSave} isSaving={false} />
      </DialogProvider>,
    );
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ sourceAccountId: 'pj', targetAccountId: 'rs' }));
  });
});

describe('TransferModal — repetir todo mês', () => {
  const renderModal = (item?: TransferFlowItem) => {
    const onSave = vi.fn();
    render(
      <DialogProvider>
        <TransferModal open onClose={() => {}} item={item} accountId="pf" accounts={accounts} month={10} year={2026} onSave={onSave} isSaving={false} />
      </DialogProvider>,
    );
    return onSave;
  };
  const fill = () => {
    const [description] = screen.getAllByRole('textbox');
    fireEvent.change(description, { target: { value: 'Salário' } });
    fireEvent.change(screen.getAllByRole('textbox')[1], { target: { value: '100,00' } });
  };

  it('desligado, cria uma transferência avulsa como antes', () => {
    const onSave = renderModal();
    fill();
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('recurrence');
  });

  it('ligado, explica o que acontece e cria a série', () => {
    const onSave = renderModal();
    fill();
    fireEvent.click(screen.getByLabelText('Repetir todo mês'));
    expect(screen.getByText(/aparece como pendente/)).toBeTruthy();
    expect(screen.getByText('Primeira data *')).toBeTruthy();
    fireEvent.click(screen.getByText('Salvar'));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ recurrence: 'FIXED', description: 'Salário' }));
  });

  it('na edição, avisa que repete, sem deixar trocar', () => {
    renderModal({
      id: 'leg', transferGroupId: 'g', accountId: 'pj', direction: 'OUT', description: 'Salário', amount: 1000,
      expectedDate: '2026-10-06T00:00:00.000Z', actualDate: null, status: 'PENDING', notes: null,
      counterpartAccountId: 'rs', counterpartAccountName: 'Reserva', isAutoReserve: false, isReserveMove: false, recurrence: 'FIXED',
    });
    expect(screen.getByText(/Repete todo mês/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('TransferModal — reservas', () => {
  const withReserve = [
    { id: 'pf', name: 'Pessoal', active: true },
    { id: 'apos', name: 'Aposentadoria', active: true, isReserve: true },
    { id: 'pj', name: 'Empresa', active: true },
  ] as never;
  const open = (defaultTargetId?: string) =>
    render(
      <DialogProvider>
        <TransferModal open onClose={() => {}} accountId="pf" defaultTargetId={defaultTargetId} accounts={withReserve} month={10} year={2026} onSave={() => {}} isSaving={false} />
      </DialogProvider>,
    );

  it('oferece a reserva em grupo próprio na origem e no destino, e sugere conta comum', () => {
    open();
    const [source, target] = screen.getAllByRole('combobox') as HTMLSelectElement[];
    for (const select of [source, target]) {
      const group = select.querySelector('optgroup')!;
      expect(group.label).toBe('Reservas');
      expect(group.textContent).toBe('Aposentadoria');
    }
    expect(source.value).toBe('pf');
    expect(target.value).toBe('pj');
  });

  it('aberta a partir de uma reserva, sugere ela como destino', () => {
    open('apos');
    expect((screen.getAllByRole('combobox')[1] as HTMLSelectElement).value).toBe('apos');
  });
});
