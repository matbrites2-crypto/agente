import {
  Category,
  CategorySummaryItem,
  DashboardAnalytics,
  FamilyContextForAI,
  FamilyGroup,
  FamilyMemberSummary,
  FinancialContextForAI,
  MonthlyPoint,
  Transaction,
} from '../types/finance';
import {
  formatCurrencyBRL,
  formatDateBR,
  getFullMonthLabel,
  getMonthLabel,
  getTodaySaoPauloISO,
} from './formatters';

function toMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function getPreviousMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function computeDashboardAnalytics(
  transactions: Transaction[],
  categories: Category[],
  selectedMonth: number,
  selectedYear: number
): DashboardAnalytics {
  const categoryColorMap = new Map<string, string>();
  for (const cat of categories) {
    categoryColorMap.set(cat.id, cat.color);
  }

  let totalIncomeAllTime = 0;
  let totalExpenseAllTime = 0;

  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);

  let monthIncomeCents = 0;
  let monthExpenseCents = 0;
  let prevMonthIncomeCents = 0;
  let prevMonthExpenseCents = 0;

  const expenseByCatMap = new Map<string, { name: string; color: string; totalCents: number; count: number }>();
  const monthlyBucketMap = new Map<string, { incomeCents: number; expenseCents: number }>();

  for (const tx of transactions) {
    const mKey = tx.date.slice(0, 7);
    if (tx.type === 'income') {
      totalIncomeAllTime += tx.amountCents;
    } else {
      totalExpenseAllTime += tx.amountCents;
    }

    const bucket = monthlyBucketMap.get(mKey) || { incomeCents: 0, expenseCents: 0 };
    if (tx.type === 'income') {
      bucket.incomeCents += tx.amountCents;
    } else {
      bucket.expenseCents += tx.amountCents;
    }
    monthlyBucketMap.set(mKey, bucket);

    if (mKey === selectedKey) {
      if (tx.type === 'income') {
        monthIncomeCents += tx.amountCents;
      } else {
        monthExpenseCents += tx.amountCents;
        const existingCat = expenseByCatMap.get(tx.categoryId) || {
          name: tx.categoryName || 'Outros gastos',
          color: categoryColorMap.get(tx.categoryId) || '#64748B',
          totalCents: 0,
          count: 0,
        };
        existingCat.totalCents += tx.amountCents;
        existingCat.count += 1;
        expenseByCatMap.set(tx.categoryId, existingCat);
      }
    } else if (mKey === prevKey) {
      if (tx.type === 'income') {
        prevMonthIncomeCents += tx.amountCents;
      } else {
        prevMonthExpenseCents += tx.amountCents;
      }
    }
  }

  const currentBalanceCents = totalIncomeAllTime - totalExpenseAllTime;
  const monthResultCents = monthIncomeCents - monthExpenseCents;
  const prevMonthResultCents = prevMonthIncomeCents - prevMonthExpenseCents;

  const expensesByCategory: CategorySummaryItem[] = Array.from(expenseByCatMap.entries())
    .map(([categoryId, info]) => ({
      categoryId,
      categoryName: info.name,
      color: info.color,
      totalCents: info.totalCents,
      percentage: monthExpenseCents > 0 ? Math.round((info.totalCents / monthExpenseCents) * 1000) / 10 : 0,
      count: info.count,
    }))
    .sort((a, b) => b.totalCents - a.totalCents);

  // Build 6-month series ending at selectedMonth/selectedYear
  const last6Months: Array<{ year: number; month: number; key: string }> = [];
  let cursorYear = selectedYear;
  let cursorMonth = selectedMonth;
  for (let i = 0; i < 6; i++) {
    last6Months.unshift({
      year: cursorYear,
      month: cursorMonth,
      key: toMonthKey(cursorYear, cursorMonth),
    });
    const p = getPreviousMonth(cursorYear, cursorMonth);
    cursorYear = p.year;
    cursorMonth = p.month;
  }

  // Accumulated balance up to before the first month in the 6-month window
  const firstWindowKey = last6Months[0]?.key ?? selectedKey;
  let runningBalance = 0;
  for (const [mKey, bucket] of monthlyBucketMap.entries()) {
    if (mKey < firstWindowKey) {
      runningBalance += bucket.incomeCents - bucket.expenseCents;
    }
  }

  const monthlySeries: MonthlyPoint[] = last6Months.map((m) => {
    const bucket = monthlyBucketMap.get(m.key) || { incomeCents: 0, expenseCents: 0 };
    const resultCents = bucket.incomeCents - bucket.expenseCents;
    runningBalance += resultCents;
    return {
      monthKey: m.key,
      label: getMonthLabel(m.year, m.month),
      incomeCents: bucket.incomeCents,
      expenseCents: bucket.expenseCents,
      resultCents,
      accumulatedBalanceCents: runningBalance,
    };
  });

  const selectedMonthTransactions = transactions.filter((t) => t.date.startsWith(selectedKey));
  const recentTransactions = (
    selectedMonthTransactions.length > 0 ? selectedMonthTransactions : transactions
  ).slice(0, 6);

  // Financial Health Summary
  let health: DashboardAnalytics['health'];
  if (monthIncomeCents === 0 && monthExpenseCents === 0) {
    health = {
      status: 'Sem dados',
      savingsRatePct: 0,
      commitmentPct: 0,
      summaryText:
        'Cadastre suas receitas e despesas do período para acompanhar sua taxa de poupança e comprometimento da renda.',
    };
  } else if (monthIncomeCents === 0 && monthExpenseCents > 0) {
    health = {
      status: 'Crítico',
      savingsRatePct: -100,
      commitmentPct: 100,
      summaryText:
        'Há despesas registradas neste mês sem receitas correspondentes. Verifique seus lançamentos ou reserve cobertura de saldo.',
    };
  } else {
    const savingsRatePct = Math.round(((monthIncomeCents - monthExpenseCents) / monthIncomeCents) * 1000) / 10;
    const commitmentPct = Math.round((monthExpenseCents / monthIncomeCents) * 1000) / 10;

    if (savingsRatePct >= 20) {
      health = {
        status: 'Saudável',
        savingsRatePct,
        commitmentPct,
        summaryText: `Excelente equilíbrio: você está poupando ${savingsRatePct.toFixed(1).replace('.', ',')}% da sua renda mensal, mantendo os gastos sob controle.`,
      };
    } else if (savingsRatePct >= 0) {
      health = {
        status: 'Atenção',
        savingsRatePct,
        commitmentPct,
        summaryText: `Saldo positivo, porém ${commitmentPct.toFixed(1).replace('.', ',')}% da sua renda já está comprometida. Avalie reduzir gastos supérfluos.`,
      };
    } else {
      health = {
        status: 'Crítico',
        savingsRatePct,
        commitmentPct,
        summaryText: `Suas despesas superaram as receitas em ${formatCurrencyBRL(Math.abs(monthResultCents))} neste mês. Priorize cortes nas principais categorias.`,
      };
    }
  }

  return {
    currentBalanceCents,
    monthIncomeCents,
    monthExpenseCents,
    monthResultCents,
    prevMonthIncomeCents,
    prevMonthExpenseCents,
    prevMonthResultCents,
    incomeDeltaPct: calcDeltaPct(monthIncomeCents, prevMonthIncomeCents),
    expenseDeltaPct: calcDeltaPct(monthExpenseCents, prevMonthExpenseCents),
    resultDeltaPct: calcDeltaPct(monthResultCents, prevMonthResultCents),
    expensesByCategory,
    monthlySeries,
    recentTransactions,
    health,
  };
}

export function buildFinancialContextForAI(
  transactions: Transaction[],
  categories: Category[],
  selectedMonth: number,
  selectedYear: number
): FinancialContextForAI {
  const analytics = computeDashboardAnalytics(transactions, categories, selectedMonth, selectedYear);
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);

  // Previous month expenses by category for trend comparison
  const prevCatTotals = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.type === 'expense' && tx.date.startsWith(prevKey)) {
      prevCatTotals.set(tx.categoryId, (prevCatTotals.get(tx.categoryId) ?? 0) + tx.amountCents);
    }
  }

  const topExpensesMonth = transactions
    .filter((t) => t.type === 'expense' && t.date.startsWith(selectedKey))
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 8)
    .map((t) => ({
      descricao: t.description,
      categoria: t.categoryName,
      valor: formatCurrencyBRL(t.amountCents),
      data: formatDateBR(t.date),
    }));

  return {
    referencia: {
      mesSelecionado: getFullMonthLabel(selectedYear, selectedMonth),
      hojeBrasil: formatDateBR(getTodaySaoPauloISO()),
      totalMovimentacoesRegistradas: transactions.length,
    },
    indicadoresGerais: {
      saldoAtualAcumulado: formatCurrencyBRL(analytics.currentBalanceCents),
      receitasMesSelecionado: formatCurrencyBRL(analytics.monthIncomeCents),
      despesasMesSelecionado: formatCurrencyBRL(analytics.monthExpenseCents),
      resultadoMesSelecionado: formatCurrencyBRL(analytics.monthResultCents),
      receitasMesAnterior: formatCurrencyBRL(analytics.prevMonthIncomeCents),
      despesasMesAnterior: formatCurrencyBRL(analytics.prevMonthExpenseCents),
      taxaPoupancaMesPct: `${analytics.health.savingsRatePct.toFixed(1).replace('.', ',')}%`,
    },
    despesasPorCategoriaMesSelecionado: analytics.expensesByCategory.map((cat) => {
      const prevVal = prevCatTotals.get(cat.categoryId) ?? 0;
      const delta = calcDeltaPct(cat.totalCents, prevVal);
      const deltaStr =
        delta === null
          ? prevVal === 0
            ? 'Novo gasto neste mês'
            : 'N/A'
          : `${delta >= 0 ? '+' : ''}${delta.toFixed(1).replace('.', ',')}%`;
      return {
        categoria: cat.categoryName,
        valor: formatCurrencyBRL(cat.totalCents),
        participacaoPct: `${cat.percentage.toFixed(1).replace('.', ',')}%`,
        variacaoVsMesAnterior: deltaStr,
      };
    }),
    maioresDespesasMesSelecionado: topExpensesMonth,
    evolucaoUltimos6Meses: analytics.monthlySeries.map((pt) => ({
      mes: pt.label,
      receitas: formatCurrencyBRL(pt.incomeCents),
      despesas: formatCurrencyBRL(pt.expenseCents),
      resultado: formatCurrencyBRL(pt.resultCents),
      saldoAcumulado: formatCurrencyBRL(pt.accumulatedBalanceCents),
    })),
    ultimasMovimentacoes: transactions.slice(0, 10).map((t) => ({
      tipo: t.type === 'income' ? 'Receita' : 'Despesa',
      descricao: t.description,
      categoria: t.categoryName,
      valor: formatCurrencyBRL(t.amountCents),
      data: formatDateBR(t.date),
    })),
  };
}

export function buildFamilyContextForAI(
  family: FamilyGroup,
  totalMembersCount: number,
  memberSummaries: FamilyMemberSummary[],
  selectedMonth: number,
  selectedYear: number
): FamilyContextForAI {
  let totalBalanceCents = 0;
  let totalIncomeCents = 0;
  let totalExpenseCents = 0;
  const categoryTotals = new Map<string, number>();

  const resumoPorMembro = memberSummaries.map((s) => {
    totalBalanceCents += s.currentBalanceCents;
    totalIncomeCents += s.monthIncomeCents;
    totalExpenseCents += s.monthExpenseCents;

    let parsedCats: Array<{ name: string; totalCents: number }> = [];
    if (s.topCategoriesJson) {
      try {
        const raw = JSON.parse(s.topCategoriesJson);
        if (Array.isArray(raw)) {
          parsedCats = raw.filter(
            (c) => c && typeof c.name === 'string' && typeof c.totalCents === 'number'
          );
        }
      } catch {
        parsedCats = [];
      }
    }

    for (const c of parsedCats) {
      categoryTotals.set(c.name, (categoryTotals.get(c.name) ?? 0) + c.totalCents);
    }

    return {
      nome: s.displayName,
      mesReferencia: s.monthKey,
      receitasMes: formatCurrencyBRL(s.monthIncomeCents),
      despesasMes: formatCurrencyBRL(s.monthExpenseCents),
      saldoAcumulado: formatCurrencyBRL(s.currentBalanceCents),
      principaisCategoriasDespesa: parsedCats.slice(0, 5).map((c) => ({
        categoria: c.name,
        valor: formatCurrencyBRL(c.totalCents),
      })),
    };
  });

  const categoriasConsolidadasDespesa = Array.from(categoryTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([categoria, cents]) => ({
      categoria,
      valorTotalFamilia: formatCurrencyBRL(cents),
    }));

  return {
    modo: 'familia_compartilhada',
    nomeFamilia: family.name,
    mesReferencia: getFullMonthLabel(selectedYear, selectedMonth),
    hojeBrasil: formatDateBR(getTodaySaoPauloISO()),
    membrosNoGrupo: totalMembersCount,
    membrosCompartilhandoResumo: memberSummaries.length,
    totaisConsolidadosFamilia: {
      saldoAcumuladoConsolidado: formatCurrencyBRL(totalBalanceCents),
      receitasMesFamilia: formatCurrencyBRL(totalIncomeCents),
      despesasMesFamilia: formatCurrencyBRL(totalExpenseCents),
      resultadoMesFamilia: formatCurrencyBRL(totalIncomeCents - totalExpenseCents),
    },
    resumoPorMembro,
    categoriasConsolidadasDespesa,
  };
}

