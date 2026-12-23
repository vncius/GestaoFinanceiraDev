// Todos os valores em centavos.

export interface InsightMonth {
  month: number;
  year: number;
}

export interface SpendingComparison {
  // Gasto de cada mês de `closedMonths`, na mesma ordem.
  byMonth: number[];
  // Mês em andamento: parcial, fora da média e da variação.
  currentMonth: number;
  // Média de `byMonth`; null sem nenhum mês fechado.
  average: number | null;
  // Último mês fechado contra a média; null com menos de dois meses fechados.
  variation: number | null;
  // Em %, uma casa decimal; null também quando a média não é positiva.
  variationPercent: number | null;
}

export interface CategoryComparison extends SpendingComparison {
  categoryId: string | null;
  categoryName: string;
}

export interface CategoriesInsight {
  // Do mais antigo ao mais recente. Começa no primeiro mês com gasto pago, então
  // pode ter menos meses do que o pedido, ou nenhum.
  closedMonths: InsightMonth[];
  currentMonth: InsightMonth;
  total: SpendingComparison;
  // Maior média primeiro.
  categories: CategoryComparison[];
}
