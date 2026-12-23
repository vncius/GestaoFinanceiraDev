import { ChevronUp, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CashFlowSummary } from '../../../types';
import { formatCurrency } from '../../../utils/money';
import { HelpTip } from '../../../components/ui/Tooltip';
import { projectionRange, reserveLines, summarizeMonth } from '../../../utils/month-summary';
import { formatMonthYearShort } from '../../../utils/date';

// Resumo do mês no topo de Movimentações (U9 do plano de UX). Antes era uma
// barra fixa no rodapé com até 10 números; agora é uma linha —
// o que já aconteceu e o que ainda falta — e o resto fica em "Ver detalhes".

function Cell({
  label,
  value,
  color,
  tooltip,
  bold = false,
}: {
  label: string;
  value: number;
  color: string;
  tooltip?: string;
  bold?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
        {label}
        {tooltip && <HelpTip text={tooltip} />}
      </p>
      <p className={`${bold ? 'text-[15px] sm:text-xl xl:text-lg 2xl:text-xl font-bold' : 'text-sm sm:text-lg xl:text-base 2xl:text-lg font-semibold'} ${color} truncate`}>
        {formatCurrency(value)}
      </p>
    </div>
  );
}

const balanceColor = (v: number) => (v < 0 ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400');

export function SummaryBar({
  summary: s,
  month,
  year,
  expanded,
  onToggleExpanded,
  free = false,
}: {
  summary: CashFlowSummary;
  month: number;
  year: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  // Há reservas e a tela não é a de uma delas: o saldo é o dinheiro livre.
  free?: boolean;
}) {
  const { t, i18n } = useTranslation('cashFlow');
  const v = summarizeMonth(s);
  // Em mês futuro os previstos acumulam desde o mês atual (U3).
  const range = projectionRange(month, year);
  const rangeLabel = range
    ? t('summaryBar.projectionRange', {
        from: formatMonthYearShort(range.from.month, range.from.year, i18n.language),
        to: formatMonthYearShort(range.to.month, range.to.year, i18n.language),
      })
    : null;

  // Mesmos números, com o nome de "livre" quando há reservas.
  const named = (key: 'initial' | 'finalBalance' | 'projectedBalance' | 'projectedInitialBalance') => {
    const base = free ? `summaryBar.free.${key}` : `summaryBar.${key}`;
    return { label: t(base), tooltip: t(`${base}Tooltip`) };
  };
  const reserveDetails = (which: 'realized' | 'expected') =>
    reserveLines(v, which).map(({ key, value }) => ({
      label: t(`reserves.lines.${key}`, { ns: 'common' }),
      value,
      tooltip: t(`reserves.lines.${key}Tooltip`, { ns: 'common' }),
    }));

  const details: { label: string; value: number; tooltip?: string }[] = [
    { ...named('initial'), value: v.initialBalance },
    ...(v.betweenAccounts !== 0
      ? [{ label: t('summaryBar.betweenAccounts'), value: v.betweenAccounts, tooltip: t('summaryBar.betweenAccountsTooltip') }]
      : []),
    ...(['advanceIncome', 'advanceExpenses', 'advanceBetweenAccounts'] as const)
      .filter((key) => v[key] !== 0)
      .map((key) => ({ label: t(`summaryBar.${key}`), value: v[key], tooltip: t(`summaryBar.${key}Tooltip`) })),
    ...reserveDetails('realized'),
    ...(v.adjustments !== 0
      ? [{ label: t('summaryBar.adjustments'), value: v.adjustments, tooltip: t('summaryBar.adjustmentsTooltip') }]
      : []),
    { ...named('projectedInitialBalance'), value: v.projectedBase },
    { label: t('summaryBar.expectedIncome'), value: v.expectedIncome },
    { label: t('summaryBar.expectedExpense'), value: v.expectedExpenses },
    ...(v.expectedBetweenAccounts !== 0
      ? [{ label: t('summaryBar.expectedBetweenAccounts'), value: v.expectedBetweenAccounts }]
      : []),
    ...reserveDetails('expected'),
  ];

  // Sem nada pendente, o previsto só repetiria o saldo.
  const showProjected =
    !!rangeLabel ||
    v.projectedBalance !== v.balance ||
    v.pendingIncome !== 0 ||
    v.pendingExpenses !== 0 ||
    v.pendingSavings !== 0;

  return (
    <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 px-4 py-3 sm:px-5">
      {/* Uma linha só em tela larga; nas menores, quebra em colunas alinhadas.
          Zerados somem (menos os saldos): "Falta pagar 0" não ajuda. */}
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-3 gap-y-2 xl:flex xl:flex-wrap xl:items-center xl:gap-x-5 2xl:gap-x-8">
        {v.income !== 0 && <Cell label={t('summaryBar.income')} value={v.income} color="text-green-600 dark:text-green-400" />}
        {v.expenses !== 0 && <Cell label={t('summaryBar.expense')} value={v.expenses} color="text-red-500 dark:text-red-400" />}
        <Cell {...named('finalBalance')} value={v.balance} color={balanceColor(v.balance)} bold />
        {v.pendingIncome !== 0 && (
          <Cell label={t('summaryBar.pendingIncome')} value={v.pendingIncome} color="text-gray-700 dark:text-gray-200" />
        )}
        {v.pendingExpenses !== 0 && (
          <Cell label={t('summaryBar.pendingExpenses')} value={v.pendingExpenses} color="text-gray-700 dark:text-gray-200" />
        )}
        {v.pendingSavings !== 0 && (
          <Cell
            label={t('summaryBar.pendingSavings')}
            tooltip={t('summaryBar.pendingSavingsTooltip')}
            value={v.pendingSavings}
            color="text-gray-700 dark:text-gray-200"
          />
        )}
        {showProjected && (
          <Cell {...named('projectedBalance')} value={v.projectedBalance} color={balanceColor(v.projectedBalance)} bold />
        )}
        <button
          onClick={onToggleExpanded}
          className="inline-flex items-center gap-1 self-center justify-self-start xl:ml-auto shrink-0 py-1 rounded-md text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-100"
          aria-expanded={expanded}
        >
          {expanded ? t('summaryBar.collapse') : t('summaryBar.expand')}
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {rangeLabel && (
        <p className="mt-2 text-[11px] font-medium text-amber-700 dark:text-amber-400 text-right">{rangeLabel}</p>
      )}

      {expanded && (
        <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 border-t border-gray-100 dark:border-gray-700 pt-3">
          {details.map((d) => (
            <div key={d.label} className="flex items-center justify-between gap-2 text-sm">
              <dt className="inline-flex items-center gap-1 text-gray-500 dark:text-gray-400">
                {d.label}
                {d.tooltip && <HelpTip text={d.tooltip} />}
              </dt>
              <dd className="font-semibold text-gray-800 dark:text-gray-100">{formatCurrency(d.value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
