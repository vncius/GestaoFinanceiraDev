import { Archive, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Account } from '../../../types';
import { closedOn, isReserveAccount } from '../../../utils/accounts';

// Diz que Movimentações está mostrando uma conta encerrada ou desativada
// (aberta por Configurações → Contas) e como voltar para as contas.
// Se era uma reserva, a evolução dela continua disponível para consulta.
export function InactiveAccountBar({ account, onClose, onHistory }: { account: Account; onClose: () => void; onHistory: () => void }) {
  const { t } = useTranslation('cashFlow');
  const date = closedOn(account);
  return (
    <div className="flex items-center gap-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-800 px-4 py-2.5">
      <Archive size={18} className="shrink-0 text-gray-500 dark:text-gray-400" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">{t('reserveView.title', { name: account.name })}</p>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          {date ? t('closedAccount.closedOn', { date }) : t('closedAccount.deactivated')}
        </p>
      </div>
      {isReserveAccount(account) && (
        <button
          type="button"
          onClick={onHistory}
          className="shrink-0 text-xs font-medium text-gray-700 dark:text-gray-200 hover:underline"
        >
          {t('balanceUpdate.history', { ns: 'common' })}
        </button>
      )}
      <button
        type="button"
        onClick={onClose}
        className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-gray-700 dark:text-gray-200 hover:underline"
      >
        <X size={14} /> {t('reserveView.close')}
      </button>
    </div>
  );
}
