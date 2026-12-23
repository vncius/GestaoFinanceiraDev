import { PiggyBank, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui/Button';

// Diz que Movimentações está mostrando uma reserva (aberta pelo Início) e como
// voltar para as contas. É daqui que se atualiza o saldo dela e se vê a evolução.
export function ReserveBar({
  name,
  heldIn,
  onClose,
  onUpdateBalance,
  onHistory,
}: {
  name: string;
  heldIn: string | null;
  onClose: () => void;
  onUpdateBalance: () => void;
  onHistory: () => void;
}) {
  const { t } = useTranslation('cashFlow');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-900/20 px-4 py-2.5">
      <PiggyBank size={18} className="shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-teal-900 dark:text-teal-200 truncate">{t('reserveView.title', { name })}</p>
        <p className="text-xs text-teal-700 dark:text-teal-400 truncate">
          {heldIn ? t('reserves.heldIn', { ns: 'common', account: heldIn }) : t('reserves.outside', { ns: 'common' })}
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-teal-800 dark:text-teal-300 hover:underline"
      >
        <X size={14} /> {t('reserveView.close')}
      </button>
      <div className="flex w-full gap-2">
        <Button size="sm" onClick={onUpdateBalance}>{t('balanceUpdate.update', { ns: 'common' })}</Button>
        <Button size="sm" variant="secondary" onClick={onHistory}>{t('balanceUpdate.history', { ns: 'common' })}</Button>
      </div>
    </div>
  );
}
