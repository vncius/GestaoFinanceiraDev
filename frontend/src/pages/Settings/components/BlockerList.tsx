import { AlertCircle, ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ClosingBlocker } from '../../../types';
import { formatMonthYear } from '../../../utils/date';
import { formatCurrency } from '../../../utils/money';

// O que falta resolver antes de encerrar ou resetar uma conta, item por item.
export function BlockerList({ blockers, onResolve }: { blockers: ClosingBlocker[]; onResolve: (blocker: ClosingBlocker) => void }) {
  const { t } = useTranslation('settings');
  const text = (b: ClosingBlocker) =>
    t(`accounts.closing.blockers.${b.kind}`, { count: b.count, amount: formatCurrency(b.amount ?? 0) });
  // Nomes do que é cadastro ou série; para o resto, o primeiro mês onde olhar.
  const detail = (b: ClosingBlocker) =>
    [
      b.items?.map((i) => i.name).join(', '),
      b.month && b.year ? t('accounts.closing.firstMonth', { month: formatMonthYear(b.month, b.year) }) : null,
    ].filter(Boolean).join(' · ');
  return (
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
              onClick={() => onResolve(b)}
              className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              {t(`accounts.closing.where.${b.kind}`)} <ArrowRight size={12} aria-hidden />
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
