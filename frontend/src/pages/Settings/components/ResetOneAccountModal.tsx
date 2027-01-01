import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AccountsService } from '../../../services/accounts.service';
import { Account, ClosingBlocker } from '../../../types';
import { Button } from '../../../components/ui/Button';
import { LoadingSpinner } from '../../../components/ui/LoadingSpinner';
import { Modal } from '../../../components/ui/Modal';
import { BlockerList } from './BlockerList';
import { Field, INPUT } from './settingsUi';

// Resetar uma conta: apaga os lançamentos dela e a desativa. Não tem volta, então
// pede a palavra digitada. Montar com `key` da conta, para o texto começar vazio.
export function ResetOneAccountModal({
  account,
  resetting,
  onClose,
  onConfirm,
  onResolve,
}: {
  account: Account;
  resetting: boolean;
  onClose: () => void;
  onConfirm: (account: Account) => void;
  onResolve: (account: Account, blocker: ClosingBlocker) => void;
}) {
  const { t } = useTranslation('settings');
  const [text, setText] = useState('');
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['accountReset', account.id],
    queryFn: () => AccountsService.getReset(account.id),
    staleTime: 0,
    gcTime: 0,
  });
  const blockers = data?.blockers ?? [];
  const word = t('accounts.reset.word');
  const ready = !!data && !isFetching && blockers.length === 0 && text.trim().toUpperCase() === word;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('accounts.reset.title', { name: account.name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('actions.cancel')}</Button>
          <Button variant="danger" loading={resetting} disabled={!ready} onClick={() => onConfirm(account)}>
            {t('accounts.reset.action')}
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
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('accounts.reset.pendingIntro')}</p>
          <BlockerList blockers={blockers} onResolve={(b) => onResolve(account, b)} />
        </div>
      ) : (
        <div className="space-y-4 text-sm text-gray-600 dark:text-gray-300">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>{t('accounts.reset.removes')}</li>
            <li>{t('accounts.reset.keeps')}</li>
            <li>{t('accounts.reset.links')}</li>
            <li>{t('accounts.reset.deactivates')}</li>
          </ul>
          <p className="font-medium text-red-600 dark:text-red-400">{t('accounts.reset.warning')}</p>
          <Field label={t('general.resetConfirmInputLabel', { word })}>
            <input
              className={INPUT}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={word}
              autoComplete="off"
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}
