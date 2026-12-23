import { Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useAccount } from '../../contexts/AccountContext';
import { sortByName } from '../../utils/sort';
import { isClosedAccount, isReserveAccount, regularAccounts } from '../../utils/accounts';

const ALL = '__ALL__';
const OPENED = '__OPENED__';

// allowAll: telas que aceitam visão consolidada (Dashboard) oferecem "Todas
// as contas"; as que exigem uma conta (Fluxo de Caixa) mostram a última conta
// específica escolhida. Com uma conta só não há o que escolher.
// Reservas não são opção. Com uma delas aberta em Movimentações (?reserve=), o
// seletor só mostra qual é; escolher uma conta sai dela. O mesmo vale para uma
// conta encerrada ou desativada (?closed=), aberta por Configurações.
export function AccountSelector({ allowAll = false }: { allowAll?: boolean }) {
  const { t } = useTranslation('common');
  const { accountId, setAccountId, viewAll, setViewAll, accounts, inactiveAccounts = [] } = useAccount();
  const [params, setParams] = useSearchParams();
  const sortedAccounts = sortByName(regularAccounts(accounts));
  const opened =
    accounts.find((a) => a.id === params.get('reserve') && isReserveAccount(a)) ??
    inactiveAccounts.find((a) => a.id === params.get('closed'));

  // Com uma encerrada, "Todas as contas" ainda mostra mais do que a única aberta.
  if (accounts.length <= 1 && !inactiveAccounts.some(isClosedAccount)) return null;

  const value = opened ? OPENED : allowAll && viewAll ? ALL : accountId ?? '';

  function handleChange(next: string) {
    if (opened) {
      setParams((prev) => { prev.delete('reserve'); prev.delete('closed'); return prev; }, { replace: true });
    }
    if (next === ALL) {
      setViewAll(true);
      return;
    }
    if (allowAll) setViewAll(false);
    setAccountId(next);
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0 lg:shrink-0">
      <Wallet size={15} className="text-gray-400 dark:text-gray-500 shrink-0" />
      <select
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        aria-label={t('accountSelector.label')}
        className="bg-transparent text-sm font-semibold text-gray-800 dark:text-gray-100 rounded-lg py-1.5 pl-1 pr-1 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors focus:outline-none w-full min-w-0 lg:min-w-[7rem] max-w-[160px] sm:max-w-[220px] truncate"
      >
        {opened && (
          <option value={OPENED} disabled className="text-gray-900 dark:text-gray-100">
            {opened.name}
          </option>
        )}
        {allowAll && (
          <option value={ALL} className="text-gray-900 dark:text-gray-100">
            {t('accountSelector.all')}
          </option>
        )}
        {sortedAccounts.map((a) => (
          <option key={a.id} value={a.id} className="text-gray-900 dark:text-gray-100">
            {a.name}
          </option>
        ))}
      </select>
    </div>
  );
}
