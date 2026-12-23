import { List, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui/Button';
import { InactiveAccount } from '../../../types';
import { closedOn, isReserveAccount } from '../../../utils/accounts';
import { sortByName } from '../../../utils/sort';

// Contas fora de uso: as encerradas (histórico completo em "Todas as contas") ou
// as desativadas antes de existir o encerramento.
export function InactiveAccountsList({
  title,
  hint,
  accounts,
  reopeningId,
  onOpen,
  onReopen,
}: {
  title: string;
  hint: string;
  accounts: InactiveAccount[];
  reopeningId: string | null;
  onOpen: (account: InactiveAccount) => void;
  onReopen: (account: InactiveAccount) => void;
}) {
  const { t } = useTranslation('settings');
  if (accounts.length === 0) return null;
  return (
    <section aria-label={title} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700">
      <div className="px-3 sm:px-5 py-3 border-b border-gray-100 dark:border-gray-700">
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200">{title}</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>
      </div>
      <ul className="divide-y divide-gray-50 dark:divide-gray-700">
        {sortByName(accounts).map((a) => {
          const date = closedOn(a);
          const detail = [
            isReserveAccount(a) ? t('accounts.inactive.reserve') : null,
            date ? t('accounts.inactive.closedOn', { date }) : null,
          ].filter(Boolean).join(' · ');
          return (
            <li key={a.id} className="flex flex-col sm:flex-row sm:items-center gap-2 px-3 sm:px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">{a.name}</p>
                {detail && <p className="text-xs text-gray-500 dark:text-gray-400">{detail}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" icon={<List size={13} />} onClick={() => onOpen(a)}>
                  {t('accounts.inactive.open')}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<RotateCcw size={13} />}
                  loading={reopeningId === a.id}
                  onClick={() => onReopen(a)}
                >
                  {t('accounts.inactive.reopen')}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
