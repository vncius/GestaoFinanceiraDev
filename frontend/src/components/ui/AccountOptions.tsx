import { useTranslation } from 'react-i18next';
import { Account } from '../../types';
import { isReserveAccount, regularAccounts } from '../../utils/accounts';
import { sortByName } from '../../utils/sort';

// <option>s de conta em ordem alfabética, com as reservas em grupo próprio no fim.
export function AccountOptions({ accounts }: { accounts: Account[] }) {
  const { t } = useTranslation('common');
  const reserves = sortByName(accounts.filter(isReserveAccount));
  const option = (a: Account) => <option key={a.id} value={a.id}>{a.name}</option>;
  return (
    <>
      {sortByName(regularAccounts(accounts)).map(option)}
      {reserves.length > 0 && <optgroup label={t('reserves.group')}>{reserves.map(option)}</optgroup>}
    </>
  );
}
