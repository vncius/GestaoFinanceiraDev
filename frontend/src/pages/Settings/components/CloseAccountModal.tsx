import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AccountsService } from '../../../services/accounts.service';
import { Account, ClosingBlocker } from '../../../types';
import { Button } from '../../../components/ui/Button';
import { LoadingSpinner } from '../../../components/ui/LoadingSpinner';
import { Modal } from '../../../components/ui/Modal';
import { BlockerList } from './BlockerList';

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
          <BlockerList blockers={blockers} onResolve={(b) => onResolve(account, b)} />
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
