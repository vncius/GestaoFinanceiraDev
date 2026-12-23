import { addMonths } from '../../shared/utils/date.utils';
import { CategoryExpensesSource, expensesByCategory, UNCATEGORIZED } from '../dashboard/category-expenses.utils';
import { CategoriesInsight, InsightMonth, SpendingComparison } from './insights.types';

const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);

export function compareSpending(byMonth: number[], currentMonth: number): SpendingComparison {
  const average = byMonth.length > 0 ? Math.round(sum(byMonth) / byMonth.length) : null;
  // Com um mês só, a média é ele mesmo: não há com o que comparar.
  const variation = average !== null && byMonth.length > 1 ? byMonth[byMonth.length - 1] - average : null;
  return {
    byMonth,
    currentMonth,
    average,
    variation,
    variationPercent:
      variation !== null && average !== null && average > 0 ? Math.round((variation / average) * 1000) / 10 : null,
  };
}

// Gasto por categoria nos `months` meses fechados antes de `current`, mais o mês
// em andamento à parte.
export function compareCategories(
  source: CategoryExpensesSource,
  categoryNames: Map<string, string>,
  current: InsightMonth,
  months: number,
): CategoriesInsight {
  const totalsOf = ({ month, year }: InsightMonth) => expensesByCategory(source, month, year);
  const window = Array.from({ length: months }, (_, i) => {
    const { month, year } = addMonths(current.month, current.year, i - months);
    return { period: { month, year }, totals: totalsOf({ month, year }) };
  });
  // Mês anterior ao primeiro gasto não é "gasto zero": é antes de usar o app, e
  // puxaria a média para baixo. Mês vazio no meio conta como zero.
  const first = window.findIndex((m) => m.totals.size > 0);
  const closed = first === -1 ? [] : window.slice(first);
  const currentTotals = totalsOf(current);

  const keys = new Set([...closed.flatMap((m) => [...m.totals.keys()]), ...currentTotals.keys()]);
  const categories = [...keys]
    .map((key) => ({
      categoryId: key === '' ? null : key,
      categoryName: categoryNames.get(key) ?? UNCATEGORIZED,
      ...compareSpending(closed.map((m) => m.totals.get(key) ?? 0), currentTotals.get(key) ?? 0),
    }))
    .sort((a, b) => (b.average ?? 0) - (a.average ?? 0) || b.currentMonth - a.currentMonth);

  return {
    closedMonths: closed.map((m) => m.period),
    currentMonth: current,
    total: compareSpending(closed.map((m) => sum([...m.totals.values()])), sum([...currentTotals.values()])),
    categories,
  };
}
