import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AccountsService } from '../../../services/accounts.service';
import { Account, ClosingBlocker } from '../../../types';
import { Button } from '../../../components/ui/Button';
import { LoadingSpinner } from '../../../components/ui/LoadingSpinner';
import { Modal } from '../../../components/ui/Modal';
import { formatMonthYear } from '../../../utils/date';
import { formatCurrency } from '../../../utils/money';

// Encerrar conta: mostra o que falta resolver, item por item, e só libera o
// botão com a lista vazia. O servidor confere tudo de novo ao encerrar.
export function CloseAccountModal({
  account,
  closing,
  onClose,
  onConfirm,
  onResolve,
}: {
  account: Account | null;
  closing: boolean;
  onClose: () => void;
  onConfirm: (account: Account) => void;
  onResolve: (account: Account, blocker: ClosingBlocker) => void;
}) {
  const { t } = useTranslation('settings');
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['accountClosing', account?.id],
    queryFn: () => AccountsService.getClosing(account!.id),
    enabled: !!account,
    // Sempre do servidor: o que faltava pode ter sido resolvido em outra tela.
    staleTime: 0,
    gcTime: 0,
  });

  if (!account) return null;
  const blockers = data?.blockers ?? [];
  const ready = !!data && !isFetching && blockers.length === 0;

  const text = (b: ClosingBlocker) =>
    t(`accounts.closing.blockers.${b.kind}`, { count: b.count, amount: formatCurrency(b.amount ?? 0) });
  // Nomes do que é cadastro ou série; para o resto, o primeiro mês onde olhar.
  const detail = (b: ClosingBlocker) =>
    [
      b.items?.map((i) => i.name).join(', '),
      b.month && b.year ? t('accounts.closing.firstMonth', { month: formatMonthYear(b.month, b.year) }) : null,
    ].filter(Boolean).join(' · ');

  return (
    <Modal
      open
      onClose={onClose}
      title={t('accounts.closing.title', { name: account.name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('actions.cancel')}</Button>
          <Button loading={closing} disabled={!ready} onClick={() => onConfirm(account)}>
            {t('accounts.closing.confirm')}
          </Button>
        </>
      }
    >
      {!data && isFetching ? (
        <LoadingSpinner className="!py-6" message={t('accounts.closing.checking')} />
      ) : isError || !data ? (
        <div role="alert" className="space-y-3 text-sm text-red-600 dark:text-red-400">
          <p>{t('accounts.closing.checkError')}</p>
          <Button size="sm" variant="secondary" onClick={() => refetch()}>{t('accounts.closing.retry')}</Button>
        </div>
      ) : blockers.length > 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('accounts.closing.pendingIntro')}</p>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700 rounded-lg border border-gray-200 dark:border-gray-700">
            {blockers.map((b) => (
              <li key={b.kind} className="flex items-start gap-2.5 px-3 py-3">
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-medium text-gray-800 dark:text-gray-100">{text(b)}</p>
                  {detail(b) && <p className="text-xs text-gray-600 dark:text-gray-300 break-words">{detail(b)}</p>}
                  <p className="text-xs text-gray-500 dark:text-gray-400">{t(`accounts.closing.how.${b.kind}`)}</p>
                  <button
                    type="button"
                    onClick={() => onResolve(account, b)}
                    className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {t(`accounts.closing.where.${b.kind}`)} <ArrowRight size={12} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex items-start gap-2.5">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-green-600 dark:text-green-400" aria-hidden />
          <div className="space-y-2 text-sm text-gray-600 dark:text-gray-300">
            <p className="font-medium text-gray-800 dark:text-gray-100">{t('accounts.closing.readyTitle')}</p>
            <p>{t('accounts.closing.readyText')}</p>
          </div>
        </div>
      )}
    </Modal>
  );
}
