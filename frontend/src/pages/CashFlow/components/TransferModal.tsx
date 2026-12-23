import { useState } from 'react';
import { Check, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Account, TransferFlowItem } from '../../../types';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { CurrencyInput } from '../../../components/ui/CurrencyInput';
import { DateInput } from '../../../components/ui/DateInput';
import { CreateTransferPayload } from '../../../services/transfers.service';
import { floatToCents, centsToFloat } from '../../../utils/money';
import { toInputDate, defaultEntryDateISO } from '../../../utils/date';
import { useDialog } from '../../../contexts/DialogContext';
import { getMissingFields, missingFieldsMessage } from '../../../utils/validation';
import { sortByName } from '../../../utils/sort';
import { closedAmong, regularAccounts } from '../../../utils/accounts';
import { ClosedAccountNote, LOCKED_FIELDSET } from '../../../components/ui/ClosedAccountNote';
import { AccountOptions } from '../../../components/ui/AccountOptions';
import { Field, INPUT } from './shared';
import { actualDayKey } from '../movements';
import { isFutureDay, PaymentDateField } from '../../../components/movement/PaymentDateField';

interface TransferFormState {
  description: string;
  amount: string;
  date: string;
  sourceAccountId: string;
  targetAccountId: string;
  notes: string;
  repeat: boolean;
}

export function TransferModal({
  open,
  onClose,
  item,
  accountId,
  defaultTargetId,
  accounts,
  month,
  year,
  onSave,
  isSaving,
  onSettle,
  onPaymentDate,
  onRevert,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  item?: TransferFlowItem;
  accountId: string;
  // Destino sugerido numa transferência nova (a reserva aberta na tela).
  defaultTargetId?: string;
  accounts: Account[];
  month: number;
  year: number;
  // `paidOn` só vem quando o dia em que foi feita também mudou.
  onSave: (data: CreateTransferPayload, paidOn?: string) => void;
  isSaving: boolean;
  onSettle?: (transferGroupId: string, paidOn?: string) => void;
  // Correção só do dia em que foi feita (vale para as duas contas).
  onPaymentDate?: (transferGroupId: string, paidOn: string) => void;
  onRevert?: (transferGroupId: string) => void;
  onDelete?: (item: TransferFlowItem) => void;
}) {
  const { t } = useTranslation('cashFlow');
  const isEdit = !!item;
  // As pontas da própria transferência continuam na lista mesmo já encerradas.
  const ends = item ? [item.accountId, item.counterpartAccountId] : [];
  const activeAccounts = sortByName(accounts.filter((a) => a.active || ends.includes(a.id)));
  const closedAccount = closedAmong(accounts, ...ends);

  const init = (): TransferFormState => {
    if (item) {
      // A conta "desta" perna é a do próprio item — na visão "Todas as
      // contas" ela pode não ser a conta selecionada por último (U17).
      const ownAccountId = item.accountId ?? accountId;
      const isOut = item.direction === 'OUT';
      return {
        description: item.description,
        amount: String(centsToFloat(item.amount)),
        date: toInputDate(item.expectedDate),
        sourceAccountId: isOut ? ownAccountId : item.counterpartAccountId,
        targetAccountId: isOut ? item.counterpartAccountId : ownAccountId,
        notes: item.notes ?? '',
        repeat: item.recurrence === 'FIXED',
      };
    }
    const others = activeAccounts.filter((a) => a.id !== accountId);
    const fallbackTarget = defaultTargetId ?? (regularAccounts(others)[0] ?? others[0])?.id ?? '';
    return {
      description: '',
      amount: '',
      date: defaultEntryDateISO(month, year),
      sourceAccountId: accountId,
      targetAccountId: fallbackTarget,
      notes: '',
      repeat: false,
    };
  };

  const [form, setForm] = useState<TransferFormState>(init);
  // Como o formulário abriu: diz se algo além do dia em que foi feita mudou.
  const [initial, setInitial] = useState<TransferFormState>(form);
  const [lastOpen, setLastOpen] = useState(false);
  const done = item?.status === 'PAID' || item?.status === 'RECEIVED';
  const storedPaidOn = done && item?.actualDate ? actualDayKey(item.actualDate) : '';
  const [paidOn, setPaidOn] = useState(storedPaidOn);
  if (open && !lastOpen) {
    const next = init();
    setForm(next);
    setInitial(next);
    setPaidOn(storedPaidOn);
    setLastOpen(true);
  }
  if (!open && lastOpen) setLastOpen(false);

  const { alert } = useDialog();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const amount = floatToCents(parseFloat(form.amount) || 0);
    const missing = getMissingFields([
      { label: t('transferModal.validation.description'), valid: !!form.description },
      { label: t('transferModal.validation.amount'), valid: !!amount },
      { label: t('transferModal.validation.sourceAccount'), valid: !!form.sourceAccountId },
      { label: t('transferModal.validation.targetAccount'), valid: !!form.targetAccountId },
    ]);
    if (missing.length > 0) { await alert(missingFieldsMessage(missing)); return; }
    if (form.sourceAccountId === form.targetAccountId) {
      await alert(t('transferModal.validation.sameAccount'));
      return;
    }
    const newPaidOn = done && paidOn && paidOn !== storedPaidOn ? paidOn : undefined;
    if (newPaidOn && isFutureDay(newPaidOn)) { await alert(t('paymentDate.future', { ns: 'common' })); return; }
    if (newPaidOn && onPaymentDate && JSON.stringify(form) === JSON.stringify(initial)) {
      onPaymentDate(item!.transferGroupId, newPaidOn);
      onClose();
      return;
    }
    const payload: CreateTransferPayload = {
      description: form.description,
      amount,
      date: new Date(form.date).toISOString(),
      sourceAccountId: form.sourceAccountId,
      targetAccountId: form.targetAccountId,
      notes: form.notes || null,
      ...(!isEdit && form.repeat ? { recurrence: 'FIXED' as const } : {}),
    };
    if (newPaidOn) onSave(payload, newPaidOn);
    else onSave(payload);
  }

  const set = (k: keyof TransferFormState) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const isSettled = item?.status === 'PAID' || item?.status === 'RECEIVED';
  const isPending = item?.status === 'PENDING';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? t('transferModal.title.edit') : t('transferModal.title.new')}
      footer={
        <>
          {isEdit && !closedAccount && (isPending || isSettled) && onDelete && (
            <button
              type="button"
              title={t('transferModal.delete')}
              aria-label={t('transferModal.delete')}
              onClick={() => { onClose(); onDelete(item!); }}
              className="md:hidden mr-auto p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg"
            >
              <Trash2 size={16} />
            </button>
          )}
          <Button variant="secondary" onClick={onClose}>{t('transferModal.cancel')}</Button>
          {isEdit && !closedAccount && isPending && onSettle && (
            <Button
              variant="secondary"
              icon={<Check size={14} />}
              onClick={() => {
                if (paidOn && isFutureDay(paidOn)) { void alert(t('paymentDate.future', { ns: 'common' })); return; }
                if (paidOn) onSettle(item!.transferGroupId, paidOn);
                else onSettle(item!.transferGroupId);
                onClose();
              }}
            >
              {t('transferModal.settle')}
            </Button>
          )}
          {isEdit && !closedAccount && isSettled && onRevert && (
            <Button
              variant="secondary"
              icon={<RotateCcw size={14} />}
              onClick={() => { onRevert(item!.transferGroupId); onClose(); }}
            >
              {t('transferModal.revert')}
            </Button>
          )}
          <Button loading={isSaving} onClick={handleSubmit as never}>{t('transferModal.save')}</Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label={t('transferModal.fields.description')}>
          <input className={INPUT} value={form.description} onChange={set('description')} required />
        </Field>
        {closedAccount && <ClosedAccountNote name={closedAccount.name} />}
        <fieldset disabled={!!closedAccount} className={`space-y-4 ${closedAccount ? LOCKED_FIELDSET : 'min-w-0'}`}>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('transferModal.fields.sourceAccount')}>
            <select className={INPUT} value={form.sourceAccountId} onChange={set('sourceAccountId')}>
              <AccountOptions accounts={activeAccounts} />
            </select>
          </Field>
          <Field label={t('transferModal.fields.targetAccount')}>
            <select className={INPUT} value={form.targetAccountId} onChange={set('targetAccountId')}>
              <AccountOptions accounts={activeAccounts} />
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('transferModal.fields.amount')}>
            <CurrencyInput
              className={INPUT}
              value={form.amount}
              onChange={(v) => setForm((f) => ({ ...f, amount: v }))}
            />
          </Field>
          <Field label={t(!isEdit && form.repeat ? 'transferModal.fields.firstDate' : 'transferModal.fields.date')}>
            <DateInput className={INPUT} value={form.date} onChange={(v) => setForm((f) => ({ ...f, date: v }))} required />
          </Field>
        </div>
        </fieldset>
        {isEdit ? form.repeat && (
          <p className="text-xs text-gray-600 dark:text-gray-300">{t('transferModal.repeats')}</p>
        ) : (
          <div>
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200 cursor-pointer">
              <input
                type="checkbox"
                className="rounded"
                checked={form.repeat}
                onChange={(e) => setForm((f) => ({ ...f, repeat: e.target.checked }))}
              />
              {t('transferModal.fields.repeat')}
            </label>
            {form.repeat && (
              <p className="ml-6 mt-1 text-xs text-gray-500 dark:text-gray-400">{t('transferModal.fields.repeatHint')}</p>
            )}
          </div>
        )}
        {isEdit && open && (isPending || isSettled) && (
          <PaymentDateField action="done" settled={isSettled} value={paidOn} onChange={setPaidOn} />
        )}
        <Field label={t('transferModal.fields.notes')}>
          <textarea className={INPUT} rows={2} value={form.notes} onChange={set('notes')} />
        </Field>
      </form>
    </Modal>
  );
}
