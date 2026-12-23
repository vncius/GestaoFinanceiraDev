import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// Item antigo de uma conta encerrada: o que mexe no saldo fica travado.
export function ClosedAccountNote({ name }: { name: string }) {
  const { t } = useTranslation('cashFlow');
  return (
    <p className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-900/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
      <Lock size={14} className="mt-0.5 shrink-0" aria-hidden />
      {t('closedAccount.locked', { account: name })}
    </p>
  );
}

export const LOCKED_FIELDSET = 'min-w-0 border-0 p-0 m-0 opacity-60';
