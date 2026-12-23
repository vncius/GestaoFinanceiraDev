import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { AccountsService, BalanceUpdatePayload } from '../../services/accounts.service';
import { Account, BalanceUpdate, ReserveHistory, ReserveMonth } from '../../types';
import { isReserveAccount } from '../../utils/accounts';
import { formatDate, formatMonthYearShort } from '../../utils/date';
import { floatToCents, formatCurrency, formatSigned } from '../../utils/money';
import { invalidateDerivedData } from '../../utils/query-invalidation';
import { localDayKey } from '../../pages/CashFlow/movements';
import { isFutureDay } from '../movement/PaymentDateField';
import { Button } from '../ui/Button';
import { CurrencyInput } from '../ui/CurrencyInput';
import { DateInput } from '../ui/DateInput';
import { IconActionButton } from '../ui/IconActionButton';
import { LoadingSpinner } from '../ui/LoadingSpinner';
import { Modal } from '../ui/Modal';

// Atualização de saldo de uma reserva (etapa 7 da proposta de organização):
// informar quanto há nela, ver a evolução e corrigir ou excluir o que foi
// informado. Um modal só, que troca de tela: dois abertos fechariam juntos no Esc.

export type ReserveBalanceScreen =
  | { type: 'history' }
  | { type: 'new' }
  | { type: 'edit' | 'delete'; updateId: string };

type ReserveAccount = Pick<Account, 'id' | 'name' | 'active' | 'isReserve'>;

const INPUT =
  'w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500';
const LABEL = 'block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1';
const HEADING = 'text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400';
const MAX_REASON = 500;
const RECENT_MONTHS = 12;

export function ReserveBalanceModal({
  account,
  initial,
  onClose,
}: {
  account: ReserveAccount;
  initial: ReserveBalanceScreen;
  onClose: () => void;
}) {
  const { t } = useTranslation('common');
  const qc = useQueryClient();
  const [screen, setScreen] = useState<ReserveBalanceScreen>(initial);

  const history = useQuery({
    queryKey: ['balanceUpdates', account.id],
    queryFn: () => AccountsService.getReserveHistory(account.id),
    // Sempre do servidor: qualquer lançamento da reserva muda estes saldos.
    staleTime: 0,
    gcTime: 0,
  });

  const refresh = () => {
    invalidateDerivedData(qc);
    return qc.invalidateQueries({ queryKey: ['balanceUpdates'] });
  };
  // Depois de salvar, a evolução já com a novidade: é a pergunta de quem atualiza.
  const save = useMutation({
    mutationFn: ({ updateId, payload }: { updateId?: string; payload: BalanceUpdatePayload }) =>
      updateId
        ? AccountsService.updateBalanceUpdate(account.id, updateId, payload)
        : AccountsService.createBalanceUpdate(account.id, payload),
    onSuccess: async () => { await refresh(); setScreen({ type: 'history' }); },
  });
  const remove = useMutation({
    mutationFn: (updateId: string) => AccountsService.deleteBalanceUpdate(account.id, updateId),
    onSuccess: async () => { await refresh(); setScreen({ type: 'history' }); },
  });

  const { name } = account;
  const target =
    'updateId' in screen ? history.data?.updates.find((u) => u.id === screen.updateId) : undefined;
  // Quem abriu direto numa tela volta para onde estava; quem veio do histórico, para ele.
  const leave = () => (initial.type === 'history' ? setScreen({ type: 'history' }) : onClose());

  if (screen.type === 'new' || (screen.type === 'edit' && target)) {
    return (
      <BalanceForm
        key={target?.id ?? 'new'}
        title={t(target ? 'balanceUpdate.editTitle' : 'balanceUpdate.formTitle', { name })}
        accountId={account.id}
        update={target}
        saving={save.isPending}
        onClose={onClose}
        onCancel={leave}
        onDelete={target && (() => setScreen({ type: 'delete', updateId: target.id }))}
        onSave={(payload) => save.mutate({ updateId: target?.id, payload })}
      />
    );
  }

  if (screen.type === 'delete' && target) {
    return (
      <Modal
        open
        onClose={onClose}
        title={t('balanceUpdate.deleteTitle')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={leave}>{t('balanceUpdate.cancel')}</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(target.id)}>
              {t('balanceUpdate.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {t('balanceUpdate.deleteText', { date: formatDate(target.date), difference: formatSigned(target.difference) })}
        </p>
      </Modal>
    );
  }

  const canUpdate = account.active && isReserveAccount(account);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('balanceUpdate.historyTitle', { name })}
      size="lg"
      footer={canUpdate && <Button onClick={() => setScreen({ type: 'new' })}>{t('balanceUpdate.update')}</Button>}
    >
      {history.data ? (
        <div className="space-y-5">
          {!canUpdate && (
            <p className="rounded-lg bg-gray-100 dark:bg-gray-700/60 px-3 py-2 text-xs text-gray-600 dark:text-gray-300">
              {t(account.active ? 'balanceUpdate.notReserve' : 'balanceUpdate.closed')}
            </p>
          )}
          <Evolution history={history.data} />
          <Updates
            updates={history.data.updates}
            onEdit={canUpdate ? (updateId) => setScreen({ type: 'edit', updateId }) : undefined}
            onDelete={account.active ? (updateId) => setScreen({ type: 'delete', updateId }) : undefined}
          />
        </div>
      ) : history.isError ? (
        <Retry message={t('balanceUpdate.loadError')} onRetry={() => history.refetch()} />
      ) : (
        <LoadingSpinner className="!py-6" message={t('balanceUpdate.loading')} />
      )}
    </Modal>
  );
}

function Retry({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation('common');
  return (
    <div role="alert" className="space-y-2 text-sm text-red-600 dark:text-red-400">
      <p>{message}</p>
      <Button size="sm" variant="secondary" onClick={onRetry}>{t('balanceUpdate.retry')}</Button>
    </div>
  );
}

// ── Informar ou corrigir ──────────────────────────────────────────────────────

function BalanceForm({
  title,
  accountId,
  update,
  saving,
  onClose,
  onCancel,
  onDelete,
  onSave,
}: {
  title: string;
  accountId: string;
  update?: BalanceUpdate;
  saving: boolean;
  onClose: () => void;
  onCancel: () => void;
  onDelete?: () => void;
  onSave: (payload: BalanceUpdatePayload) => void;
}) {
  const { t } = useTranslation('common');
  const [value, setValue] = useState(update ? String(update.balance / 100) : '');
  const [date, setDate] = useState(update?.date ?? localDayKey());
  const [reason, setReason] = useState(update?.reason ?? '');

  const today = localDayKey();
  const future = isFutureDay(date);
  const preview = useQuery({
    queryKey: ['balanceUpdatePreview', accountId, date, update?.id ?? null],
    queryFn: () => AccountsService.previewBalanceUpdate(accountId, date, update?.id),
    enabled: date !== '' && !future,
    staleTime: 0,
    gcTime: 0,
  });

  const informed = value === '' ? null : floatToCents(Number(value));
  const difference = informed === null || !preview.data ? null : informed - preview.data.previousBalance;
  // A diferença aparece sempre antes de salvar.
  const ready = difference !== null && !preview.isFetching && !future;

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          {onDelete && (
            <Button variant="ghost" className="mr-auto !text-red-600 dark:!text-red-400" onClick={onDelete}>
              {t('balanceUpdate.delete')}
            </Button>
          )}
          <Button variant="secondary" onClick={onCancel}>{t('balanceUpdate.cancel')}</Button>
          <Button type="submit" form="balance-update" loading={saving} disabled={!ready}>{t('balanceUpdate.save')}</Button>
        </>
      }
    >
      <form
        id="balance-update"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !saving) onSave({ balance: informed!, date, reason: reason.trim() || null });
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className={LABEL}>{t(date === today ? 'balanceUpdate.balanceNow' : 'balanceUpdate.balanceOnDate')}</span>
            <CurrencyInput className={INPUT} value={value} onChange={setValue} allowZero />
          </label>
          <div>
            <span className={LABEL}>{t('balanceUpdate.date')}</span>
            <DateInput className={INPUT} value={date} onChange={setDate} max={today} aria-label={t('balanceUpdate.date')} />
          </div>
        </div>
        {future && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">{t('balanceUpdate.future')}</p>
        )}

        <label className="block">
          <span className={LABEL}>{t('balanceUpdate.reason')}</span>
          <input
            className={INPUT}
            value={reason}
            maxLength={MAX_REASON}
            placeholder={t('balanceUpdate.reasonPlaceholder')}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>

        {date !== '' && !future && (
          preview.isError ? (
            <Retry message={t('balanceUpdate.previewError')} onRetry={() => preview.refetch()} />
          ) : (
            <div aria-live="polite" className="rounded-lg bg-gray-50 dark:bg-gray-900/40 px-3 py-3 space-y-1.5 text-sm">
              {!preview.data ? (
                <p className="text-gray-500 dark:text-gray-400">{t('balanceUpdate.calculating')}</p>
              ) : (
                <>
                  <p className="flex justify-between gap-3 text-gray-600 dark:text-gray-300">
                    <span>{t('balanceUpdate.computed', { date: formatDate(date) })}</span>
                    <span className="whitespace-nowrap">{formatCurrency(preview.data.previousBalance)}</span>
                  </p>
                  {difference !== null && (
                    <>
                      <p className="flex justify-between gap-3 font-semibold text-gray-900 dark:text-gray-50">
                        <span>{t('balanceUpdate.difference')}</span>
                        <span className="whitespace-nowrap">{formatSigned(difference)}</span>
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {t(difference === 0 ? 'balanceUpdate.noDifference' : 'balanceUpdate.notExpense')}
                      </p>
                      {preview.data.laterMovements !== 0 && (
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                          {t('balanceUpdate.laterMovements', {
                            amount: formatSigned(preview.data.laterMovements),
                            balance: formatCurrency(informed! + preview.data.laterMovements),
                          })}
                        </p>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )
        )}
      </form>
    </Modal>
  );
}

// ── Está evoluindo? ───────────────────────────────────────────────────────────

function Evolution({ history }: { history: ReserveHistory }) {
  const { t, i18n } = useTranslation('common');
  const [all, setAll] = useState(false);
  const { months } = history;
  const shown = all ? months : months.slice(0, RECENT_MONTHS);
  const hasDirect = months.some((m) => m.direct !== 0);
  // Saldo primeiro: no celular é ele que precisa aparecer sem rolar para o lado.
  const columns = ['month', 'balance', 'contributions', 'adjustments', ...(hasDirect ? ['direct'] : [])];
  // Zero é "—": o que importa é o mês em que algo aconteceu.
  const amount = (n: number) => (n === 0 ? '—' : formatSigned(n));
  // Conferido sem diferença aparece como R$ 0,00; sem atualização, "—".
  const variation = (m: ReserveMonth) => (m.updatesCount === 0 ? '—' : formatSigned(m.adjustments));

  return (
    <section>
      <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
        {t('balanceUpdate.currentBalance')}
        <span className="block text-2xl font-bold text-gray-900 dark:text-gray-50">{formatCurrency(history.currentBalance)}</span>
      </p>
      <h4 className={`${HEADING} mb-1`}>{t('balanceUpdate.byMonth')}</h4>
      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm tabular-nums">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400">
              {columns.map((c, i) => (
                <th key={c} scope="col" className={`py-1.5 font-medium ${i === 0 ? 'text-left' : 'pl-2 text-right'}`}>
                  {t(`balanceUpdate.columns.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {shown.map((m) => (
              <tr key={`${m.year}-${m.month}`} className="whitespace-nowrap text-gray-600 dark:text-gray-300">
                <th scope="row" className="py-1.5 text-left font-normal">{formatMonthYearShort(m.month, m.year, i18n.language)}</th>
                <td className="py-1.5 pl-2 text-right font-semibold text-gray-900 dark:text-gray-50">{formatCurrency(m.balance)}</td>
                <td className="py-1.5 pl-2 text-right">{amount(m.contributions)}</td>
                <td className="py-1.5 pl-2 text-right">{variation(m)}</td>
                {hasDirect && <td className="py-1.5 pl-2 text-right">{amount(m.direct)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {months.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline">
          {t('balanceUpdate.showAllMonths', { count: months.length })}
        </button>
      )}
      <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
        {t('balanceUpdate.legend')}{hasDirect && ` ${t('balanceUpdate.legendDirect')}`}
      </p>
    </section>
  );
}

function Updates({
  updates,
  onEdit,
  onDelete,
}: {
  updates: BalanceUpdate[];
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
}) {
  const { t } = useTranslation('common');
  return (
    <section>
      <h4 className={HEADING}>{t('balanceUpdate.updates')}</h4>
      {updates.length === 0 ? (
        <p className="py-3 text-sm text-gray-500 dark:text-gray-400">{t('balanceUpdate.empty')}</p>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {updates.map((u) => (
            <li key={u.id} className="flex items-start gap-2 py-2.5">
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap justify-between gap-x-3 text-gray-800 dark:text-gray-100">
                  <span className="font-medium">{formatDate(u.date)}</span>
                  <span className="font-semibold whitespace-nowrap">{formatSigned(u.difference)}</span>
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('balanceUpdate.fromTo', { from: formatCurrency(u.previousBalance), to: formatCurrency(u.balance) })}
                  {u.difference === 0 && ` · ${t('balanceUpdate.checked')}`}
                </p>
                {u.reason && <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-300 break-words">{u.reason}</p>}
              </div>
              {onEdit && (
                <IconActionButton
                  title={t('balanceUpdate.edit', { date: formatDate(u.date) })}
                  onClick={() => onEdit(u.id)}
                  className="text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"
                >
                  <Pencil size={14} />
                </IconActionButton>
              )}
              {onDelete && (
                <IconActionButton
                  title={t('balanceUpdate.remove', { date: formatDate(u.date) })}
                  onClick={() => onDelete(u.id)}
                  className="text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
                >
                  <Trash2 size={14} />
                </IconActionButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
