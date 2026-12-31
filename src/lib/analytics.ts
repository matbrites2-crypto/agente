import {
  Category,
  CategoryBudgetProgress,
  CategorySummaryItem,
  CreditCard,
  DashboardAnalytics,
  DebtItem,
  FamilyContextForAI,
  FamilyGroup,
  FamilyMemberSummary,
  FamilySharedExpense,
  FamilySharedGoal,
  FinancialAlert,
  FinancialContextForAI,
  FinancialGoal,
  InvestmentItem,
  MonthForecast,
  MonthlyPoint,
  RecurringTransaction,
  Transaction,
  Wallet,
} from '../types/finance';
import { convertToBRLCents, DEFAULT_FX_RATES, FxRatesMap } from './fxRates';
import {
  formatCurrencyBRL,
  formatDateBR,
  getCurrentMonthYearSaoPaulo,
  getFullMonthLabel,
  getMonthLabel,
  getTodaySaoPauloISO,
} from './formatters';
import { isBoletoTransaction } from './importIntelligence';

export type BoletoDueStatus = 'paid' | 'overdue' | 'due_soon' | 'open';

export function diffDaysISO(targetISO: string, baseISO: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetISO) || !/^\d{4}-\d{2}-\d{2}$/.test(baseISO)) {
    return 0;
  }
  const targetMs = Date.UTC(
    Number(targetISO.slice(0, 4)),
    Number(targetISO.slice(5, 7)) - 1,
    Number(targetISO.slice(8, 10))
  );
  const baseMs = Date.UTC(
    Number(baseISO.slice(0, 4)),
    Number(baseISO.slice(5, 7)) - 1,
    Number(baseISO.slice(8, 10))
  );
  return Math.round((targetMs - baseMs) / 86_400_000);
}

export function getBoletoDueStatus(tx: Transaction, todayISO: string = getTodaySaoPauloISO()): BoletoDueStatus {
  if (tx.boletoPaid) return 'paid';
  const days = diffDaysISO(tx.date, todayISO);
  if (days < 0) return 'overdue';
  if (days <= 5) return 'due_soon';
  return 'open';
}

export interface InvoicesAndBoletosSummary {
  cardsMonthSpendCents: number;
  cardsMonthPaidCents: number;
  cardsMonthOpenCents: number;
  cardsOpenUpToMonthCents: number;
  cardsAllTimeOpenCents: number;
  boletosMonthTotalCents: number;
  boletosMonthPaidCents: number;
  boletosMonthOpenCents: number;
  boletosOpenUpToMonthCents: number;
  boletosOpenCount: number;
  boletosOverdueCount: number;
  boletosOverdueCents: number;
  boletosDueSoonCount: number;
  boletosDueSoonCents: number;
  totalMonthInvoicesCents: number;
  totalMonthPaidCents: number;
  totalOpenUpToMonthCents: number;
}

export function computeInvoicesAndBoletosSummary(
  transactions: Transaction[],
  cards: CreditCard[],
  selectedMonth: number,
  selectedYear: number
): InvoicesAndBoletosSummary {
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const todayISO = getTodaySaoPauloISO();
  const cardIdSet = new Set(cards.map((c) => c.id));

  const cardMonthSpend = new Map<string, number>();
  const cardMonthPaid = new Map<string, number>();
  const cardUpToSpend = new Map<string, number>();
  const cardUpToPaid = new Map<string, number>();
  const cardAllSpend = new Map<string, number>();
  const cardAllPaid = new Map<string, number>();

  let boletosMonthTotalCents = 0;
  let boletosMonthPaidCents = 0;
  let boletosMonthOpenCents = 0;
  let boletosOpenUpToMonthCents = 0;
  let boletosOpenCount = 0;
  let boletosOverdueCount = 0;
  let boletosOverdueCents = 0;
  let boletosDueSoonCount = 0;
  let boletosDueSoonCents = 0;

  for (const tx of transactions) {
    if (tx.isInvoicePayment) {
      if (tx.cardId && cardIdSet.has(tx.cardId)) {
        const effMonth =
          tx.invoiceMonthKey && /^\d{4}-\d{2}$/.test(tx.invoiceMonthKey)
            ? tx.invoiceMonthKey
            : tx.date.slice(0, 7);
        cardAllPaid.set(tx.cardId, (cardAllPaid.get(tx.cardId) ?? 0) + tx.amountCents);
        if (effMonth === selectedKey) {
          cardMonthPaid.set(tx.cardId, (cardMonthPaid.get(tx.cardId) ?? 0) + tx.amountCents);
        }
        if (effMonth <= selectedKey) {
          cardUpToPaid.set(tx.cardId, (cardUpToPaid.get(tx.cardId) ?? 0) + tx.amountCents);
        }
      }
      continue;
    }

    if (tx.type !== 'expense') continue;

    if (tx.cardId && cardIdSet.has(tx.cardId)) {
      const mKey = tx.date.slice(0, 7);
      cardAllSpend.set(tx.cardId, (cardAllSpend.get(tx.cardId) ?? 0) + tx.amountCents);
      if (mKey === selectedKey) {
        cardMonthSpend.set(tx.cardId, (cardMonthSpend.get(tx.cardId) ?? 0) + tx.amountCents);
      }
      if (mKey <= selectedKey) {
        cardUpToSpend.set(tx.cardId, (cardUpToSpend.get(tx.cardId) ?? 0) + tx.amountCents);
      }
      continue;
    }

    if (isBoletoTransaction(tx)) {
      const mKey = tx.date.slice(0, 7);
      const status = getBoletoDueStatus(tx, todayISO);
      if (mKey === selectedKey) {
        boletosMonthTotalCents += tx.amountCents;
        if (tx.boletoPaid) boletosMonthPaidCents += tx.amountCents;
        else boletosMonthOpenCents += tx.amountCents;
      }
      if (!tx.boletoPaid && mKey <= selectedKey) {
        boletosOpenUpToMonthCents += tx.amountCents;
        boletosOpenCount += 1;
      }
      if (status === 'overdue') {
        boletosOverdueCount += 1;
        boletosOverdueCents += tx.amountCents;
      } else if (status === 'due_soon') {
        boletosDueSoonCount += 1;
        boletosDueSoonCents += tx.amountCents;
      }
    }
  }

  let cardsMonthSpendCents = 0;
  let cardsMonthPaidCents = 0;
  let cardsMonthOpenCents = 0;
  let cardsOpenUpToMonthCents = 0;
  let cardsAllTimeOpenCents = 0;

  for (const c of cards) {
    const ms = cardMonthSpend.get(c.id) ?? 0;
    const mp = cardMonthPaid.get(c.id) ?? 0;
    const us = cardUpToSpend.get(c.id) ?? 0;
    const up = cardUpToPaid.get(c.id) ?? 0;
    const as = cardAllSpend.get(c.id) ?? 0;
    const ap = cardAllPaid.get(c.id) ?? 0;

    cardsMonthSpendCents += ms;
    cardsMonthPaidCents += mp;
    cardsMonthOpenCents += Math.max(0, ms - mp);
    cardsOpenUpToMonthCents += Math.max(0, us - up);
    cardsAllTimeOpenCents += Math.max(0, as - ap);
  }

  return {
    cardsMonthSpendCents,
    cardsMonthPaidCents,
    cardsMonthOpenCents,
    cardsOpenUpToMonthCents,
    cardsAllTimeOpenCents,
    boletosMonthTotalCents,
    boletosMonthPaidCents,
    boletosMonthOpenCents,
    boletosOpenUpToMonthCents,
    boletosOpenCount,
    boletosOverdueCount,
    boletosOverdueCents,
    boletosDueSoonCount,
    boletosDueSoonCents,
    totalMonthInvoicesCents: cardsMonthSpendCents + boletosMonthTotalCents,
    totalMonthPaidCents: cardsMonthPaidCents + boletosMonthPaidCents,
    totalOpenUpToMonthCents: cardsOpenUpToMonthCents + boletosOpenUpToMonthCents,
  };
}

function toMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function addMonthsToKey(year: number, month: number, offset: number): string {
  const zeroBased = month - 1 + offset;
  const nextYear = year + Math.floor(zeroBased / 12);
  const nextMonth = ((zeroBased % 12) + 12) % 12 + 1;
  return toMonthKey(nextYear, nextMonth);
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
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = toMonthKey(currentPeriod.year, currentPeriod.month);
  const balanceCutoffKey = selectedKey > currentMonthKey ? selectedKey : currentMonthKey;

  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);

  let monthIncomeCents = 0;
  let monthExpenseCents = 0;
  let prevMonthIncomeCents = 0;
  let prevMonthExpenseCents = 0;

  const expenseByCatMap = new Map<string, { name: string; color: string; totalCents: number; count: number }>();
  const monthlyBucketMap = new Map<string, { incomeCents: number; expenseCents: number }>();

  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer) continue;

    const mKey = tx.date.slice(0, 7);
    if (mKey <= balanceCutoffKey) {
      if (tx.type === 'income') {
        totalIncomeAllTime += tx.amountCents;
      } else {
        totalExpenseAllTime += tx.amountCents;
      }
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

export function computeCategoryBudgets(
  categories: Category[],
  transactions: Transaction[],
  selectedMonth: number,
  selectedYear: number
): CategoryBudgetProgress[] {
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);
  const spentByCategory = new Map<string, number>();
  const prevSpentByCategory = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
    if (tx.date.startsWith(selectedKey)) {
      spentByCategory.set(
        tx.categoryId,
        (spentByCategory.get(tx.categoryId) ?? 0) + tx.amountCents
      );
    } else if (tx.date.startsWith(prevKey)) {
      prevSpentByCategory.set(
        tx.categoryId,
        (prevSpentByCategory.get(tx.categoryId) ?? 0) + tx.amountCents
      );
    }
  }

  return categories
    .filter(
      (cat) =>
        cat.type === 'expense' &&
        typeof cat.monthlyLimitCents === 'number' &&
        cat.monthlyLimitCents > 0
    )
    .map((cat) => {
      const baseLimitCents = cat.monthlyLimitCents ?? 0;
      const prevSpent = prevSpentByCategory.get(cat.id) ?? 0;
      const rolloverCents =
        cat.rolloverEnabled && prevSpent > 0 && prevSpent < baseLimitCents
          ? Math.min(baseLimitCents, baseLimitCents - prevSpent)
          : 0;
      const limitCents = baseLimitCents + rolloverCents;
      const spentCents = spentByCategory.get(cat.id) ?? 0;
      const percentage = limitCents > 0 ? Math.round((spentCents / limitCents) * 1000) / 10 : 0;
      const status: CategoryBudgetProgress['status'] =
        spentCents > limitCents ? 'exceeded' : percentage >= 80 ? 'warning' : 'within';
      return {
        categoryId: cat.id,
        categoryName: cat.name,
        color: cat.color,
        limitCents,
        rolloverCents,
        spentCents,
        remainingCents: limitCents - spentCents,
        percentage,
        status,
      };
    })
    .sort((a, b) => b.percentage - a.percentage);
}

export function computeMonthForecast(
  transactions: Transaction[],
  recurringTransactions: RecurringTransaction[],
  selectedMonth: number,
  selectedYear: number
): MonthForecast {
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = toMonthKey(currentPeriod.year, currentPeriod.month);
  const threeMonthsAheadKey = addMonthsToKey(selectedYear, selectedMonth, 3);

  let realizedIncomeCents = 0;
  let realizedExpenseCents = 0;
  let balanceThroughSelectedMonth = 0;
  let futureCardInstallments3MonthsCents = 0;

  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer) continue;
    const mKey = tx.date.slice(0, 7);

    if (mKey <= selectedKey) {
      balanceThroughSelectedMonth += tx.type === 'income' ? tx.amountCents : -tx.amountCents;
    }

    if (mKey === selectedKey) {
      if (tx.type === 'income') realizedIncomeCents += tx.amountCents;
      else realizedExpenseCents += tx.amountCents;
    } else if (
      mKey > selectedKey &&
      mKey <= threeMonthsAheadKey &&
      tx.type === 'expense' &&
      (Boolean(tx.cardId) || (typeof tx.installmentTotal === 'number' && tx.installmentTotal > 1))
    ) {
      futureCardInstallments3MonthsCents += tx.amountCents;
    }
  }

  let pendingRecurringIncomeCents = 0;
  let pendingRecurringExpenseCents = 0;

  if (selectedKey >= currentMonthKey) {
    for (const r of recurringTransactions) {
      if (!r.active) continue;
      if (selectedKey === currentMonthKey && r.lastGeneratedMonth === currentMonthKey) {
        continue;
      }
      if (r.type === 'income') pendingRecurringIncomeCents += r.amountCents;
      else pendingRecurringExpenseCents += r.amountCents;
    }
  }

  const projectedIncomeCents = realizedIncomeCents + pendingRecurringIncomeCents;
  const projectedExpenseCents = realizedExpenseCents + pendingRecurringExpenseCents;
  const projectedResultCents = projectedIncomeCents - projectedExpenseCents;
  const projectedEndBalanceCents =
    balanceThroughSelectedMonth + pendingRecurringIncomeCents - pendingRecurringExpenseCents;

  return {
    realizedIncomeCents,
    realizedExpenseCents,
    pendingRecurringIncomeCents,
    pendingRecurringExpenseCents,
    projectedIncomeCents,
    projectedExpenseCents,
    projectedResultCents,
    projectedEndBalanceCents,
    futureCardInstallments3MonthsCents,
  };
}

export function computeFinancialAlerts(
  transactions: Transaction[],
  categories: Category[],
  cards: CreditCard[],
  recurringTransactions: RecurringTransaction[],
  goals: FinancialGoal[],
  selectedMonth: number,
  selectedYear: number
): FinancialAlert[] {
  const alerts: FinancialAlert[] = [];
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = toMonthKey(currentPeriod.year, currentPeriod.month);
  const todayISO = getTodaySaoPauloISO();
  const todayDay = Number(todayISO.slice(8, 10));

  // 1. Category Budgets Alerts
  const budgets = computeCategoryBudgets(categories, transactions, selectedMonth, selectedYear);
  for (const b of budgets) {
    if (b.status === 'exceeded') {
      alerts.push({
        id: `budget-exceeded-${b.categoryId}`,
        severity: 'critical',
        title: `Orçamento excedido em ${b.categoryName}`,
        detail: `${formatCurrencyBRL(b.spentCents)} gastos de ${formatCurrencyBRL(b.limitCents)} (${b.percentage.toFixed(0)}%).`,
        actionLabel: 'Ajustar orçamento',
        actionTab: 'categories',
      });
    } else if (b.status === 'warning') {
      alerts.push({
        id: `budget-warning-${b.categoryId}`,
        severity: 'warning',
        title: `${b.categoryName} chegou a ${b.percentage.toFixed(0)}% do teto`,
        detail: `Restam ${formatCurrencyBRL(b.remainingCents)} do orçamento mensal.`,
        actionLabel: 'Ver categorias',
        actionTab: 'categories',
      });
    }
  }

  // 2. Credit Card Utilization & Closing/Due Reminders
  const cardUpToMonthSpend = new Map<string, number>();
  const cardUpToMonthPaid = new Map<string, number>();
  const cardAllSpend = new Map<string, number>();
  const cardAllPaid = new Map<string, number>();

  for (const tx of transactions) {
    if (!tx.cardId) continue;
    const mKey = tx.isInvoicePayment
      ? tx.invoiceMonthKey || tx.date.slice(0, 7)
      : tx.date.slice(0, 7);

    if (tx.isInvoicePayment) {
      cardAllPaid.set(tx.cardId, (cardAllPaid.get(tx.cardId) ?? 0) + tx.amountCents);
      if (mKey <= selectedKey) {
        cardUpToMonthPaid.set(
          tx.cardId,
          (cardUpToMonthPaid.get(tx.cardId) ?? 0) + tx.amountCents
        );
      }
      continue;
    }
    if (tx.type !== 'expense') continue;
    cardAllSpend.set(tx.cardId, (cardAllSpend.get(tx.cardId) ?? 0) + tx.amountCents);
    if (mKey <= selectedKey) {
      cardUpToMonthSpend.set(
        tx.cardId,
        (cardUpToMonthSpend.get(tx.cardId) ?? 0) + tx.amountCents
      );
    }
  }

  for (const card of cards) {
    const upToMonthSpend = cardUpToMonthSpend.get(card.id) ?? 0;
    const upToMonthPaid = cardUpToMonthPaid.get(card.id) ?? 0;
    const unpaidCurrent = Math.max(0, upToMonthSpend - upToMonthPaid);
    const allSpend = cardAllSpend.get(card.id) ?? 0;
    const allPaid = cardAllPaid.get(card.id) ?? 0;
    const committedCents = Math.max(0, allSpend - allPaid);

    if (card.limitCents > 0) {
      const pct = (committedCents / card.limitCents) * 100;
      if (pct > 100) {
        alerts.push({
          id: `card-over-${card.id}`,
          severity: 'critical',
          title: `Limite comprometido no cartão ${card.name}`,
          detail: `${formatCurrencyBRL(committedCents)} comprometidos (fatura + parcelas) sobre limite de ${formatCurrencyBRL(card.limitCents)}.`,
          actionLabel: 'Abrir Faturas',
          actionTab: 'cards',
        });
      } else if (pct >= 80) {
        alerts.push({
          id: `card-warn-${card.id}`,
          severity: 'warning',
          title: `${card.name} com ${pct.toFixed(0)}% do limite comprometido`,
          detail: `Disponível real estimado: ${formatCurrencyBRL(Math.max(0, card.limitCents - committedCents))}.`,
          actionLabel: 'Ver faturas',
          actionTab: 'cards',
        });
      }
    }

    if (selectedKey === currentMonthKey && unpaidCurrent > 0 && card.dueDay > 0) {
      const daysToDue = card.dueDay - todayDay;
      if (daysToDue >= 0 && daysToDue <= 5) {
        alerts.push({
          id: `card-due-${card.id}`,
          severity: daysToDue <= 2 ? 'warning' : 'info',
          title:
            daysToDue === 0
              ? `Fatura de ${card.name} vence hoje`
              : `Fatura de ${card.name} vence em ${daysToDue} dia${daysToDue > 1 ? 's' : ''}`,
          detail: `Saldo em aberto: ${formatCurrencyBRL(unpaidCurrent)}.`,
          actionLabel: 'Conciliar fatura',
          actionTab: 'cards',
        });
      }
    }
  }

  // 2b. Overdue, Due-Soon & Open Boletos Alerts
  const boletoItems = transactions.filter((tx) => isBoletoTransaction(tx));
  const overdueBoletos = boletoItems.filter(
    (tx) => !tx.boletoPaid && getBoletoDueStatus(tx, todayISO) === 'overdue'
  );
  const dueSoonBoletos = boletoItems.filter(
    (tx) => !tx.boletoPaid && getBoletoDueStatus(tx, todayISO) === 'due_soon'
  );

  if (overdueBoletos.length > 0 && selectedKey === currentMonthKey) {
    const overdueTotal = overdueBoletos.reduce((sum, tx) => sum + tx.amountCents, 0);
    alerts.push({
      id: 'boletos-overdue',
      severity: 'critical',
      title: `${overdueBoletos.length} ${
        overdueBoletos.length === 1 ? 'boleto vencido' : 'boletos vencidos'
      }`,
      detail: `Total em atraso: ${formatCurrencyBRL(overdueTotal)}. Regularize ou marque como pago em Faturas.`,
      actionLabel: 'Ver vencidos',
      actionTab: 'cards',
    });
  } else if (dueSoonBoletos.length > 0 && selectedKey === currentMonthKey) {
    const dueSoonTotal = dueSoonBoletos.reduce((sum, tx) => sum + tx.amountCents, 0);
    alerts.push({
      id: 'boletos-due-soon',
      severity: 'warning',
      title: `${dueSoonBoletos.length} ${
        dueSoonBoletos.length === 1 ? 'boleto vence em breve' : 'boletos vencem em breve'
      }`,
      detail: `Vencimento nos próximos 5 dias · Total: ${formatCurrencyBRL(dueSoonTotal)}.`,
      actionLabel: 'Abrir Faturas',
      actionTab: 'cards',
    });
  } else {
    const openBoletos = boletoItems.filter(
      (tx) => !tx.boletoPaid && tx.date.slice(0, 7) <= currentMonthKey
    );
    if (openBoletos.length > 0 && selectedKey === currentMonthKey) {
      const openBoletosTotal = openBoletos.reduce((sum, tx) => sum + tx.amountCents, 0);
      alerts.push({
        id: 'boletos-open-month',
        severity: 'info',
        title: `${openBoletos.length} ${
          openBoletos.length === 1 ? 'boleto em aberto' : 'boletos em aberto'
        } em Faturas`,
        detail: `Total pendente para pagamento: ${formatCurrencyBRL(openBoletosTotal)}.`,
        actionLabel: 'Abrir Faturas',
        actionTab: 'cards',
      });
    }
  }

  // 3. Overdue Recurring Items (in current month)
  const overdueRecurrings = recurringTransactions.filter(
    (r) =>
      r.active &&
      r.lastGeneratedMonth !== currentMonthKey &&
      (r.frequency !== 'yearly' || r.targetMonth === currentPeriod.month) &&
      r.dayOfMonth <= todayDay
  );
  if (overdueRecurrings.length > 0) {
    alerts.push({
      id: 'recurring-overdue',
      severity: 'warning',
      title: `${overdueRecurrings.length} ${
        overdueRecurrings.length === 1
          ? 'recorrência com data atingida'
          : 'recorrências com data atingida'
      }`,
      detail: `Ex.: ${overdueRecurrings[0].description} (dia ${overdueRecurrings[0].dayOfMonth}).`,
      actionLabel: 'Lançar pendentes',
      actionTab: 'transactions',
      actionSection: 'recurring',
    });
  }

  // 4. Goals Deadlines
  const todayDateMs = Date.UTC(
    Number(todayISO.slice(0, 4)),
    Number(todayISO.slice(5, 7)) - 1,
    Number(todayISO.slice(8, 10))
  );
  for (const g of goals) {
    if (g.status === 'completed' || !g.deadline || g.targetCents <= 0) continue;
    const progress = (g.currentCents / g.targetCents) * 100;
    if (progress >= 100) continue;

    if (/^\d{4}-\d{2}-\d{2}$/.test(g.deadline)) {
      const deadlineMs = Date.UTC(
        Number(g.deadline.slice(0, 4)),
        Number(g.deadline.slice(5, 7)) - 1,
        Number(g.deadline.slice(8, 10))
      );
      const daysRemaining = Math.round((deadlineMs - todayDateMs) / 86_400_000);
      if (daysRemaining < 0) {
        alerts.push({
          id: `goal-overdue-${g.id}`,
          severity: 'warning',
          title: `Prazo atingido na meta "${g.title}"`,
          detail: `Acumulado: ${formatCurrencyBRL(g.currentCents)} de ${formatCurrencyBRL(g.targetCents)} (${progress.toFixed(0)}%).`,
          actionLabel: 'Abrir Metas',
          actionTab: 'categories',
          actionSection: 'goals',
        });
      } else if (daysRemaining <= 30 && progress < 80) {
        alerts.push({
          id: `goal-soon-${g.id}`,
          severity: 'info',
          title: `Meta "${g.title}" vence em ${daysRemaining} dia${daysRemaining !== 1 ? 's' : ''}`,
          detail: `Faltam ${formatCurrencyBRL(Math.max(0, g.targetCents - g.currentCents))} para atingir o objetivo.`,
          actionLabel: 'Fazer aporte',
          actionTab: 'categories',
          actionSection: 'goals',
        });
      }
    }
  }

  // 5. Mid-Month Spending Pace Alerts (when viewing current month, from day 5 onwards)
  if (selectedKey === currentMonthKey && todayDay >= 5) {
    const daysInMonth = new Date(currentPeriod.year, currentPeriod.month, 0).getDate();
    const monthProgressPct = Math.round((todayDay / daysInMonth) * 100);

    // Overall income pace check
    let monthIncomeCents = 0;
    let monthExpenseCents = 0;
    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer || !tx.date.startsWith(selectedKey)) continue;
      if (tx.type === 'income') monthIncomeCents += tx.amountCents;
      else monthExpenseCents += tx.amountCents;
    }

    if (monthIncomeCents > 0 && monthExpenseCents <= monthIncomeCents) {
      const expensePct = (monthExpenseCents / monthIncomeCents) * 100;
      if (expensePct >= 65 && expensePct >= monthProgressPct + 25) {
        alerts.push({
          id: 'pace-income-high',
          severity: 'warning',
          title: 'Ritmo de gastos acelerado neste mês',
          detail: `Você já usou ${expensePct.toFixed(0)}% da renda recebida até o dia ${todayDay} de ${daysInMonth} (${monthProgressPct}% do mês).`,
          actionLabel: 'Ver gastos',
          actionTab: 'transactions',
        });
      }
    }

    // Per-category budget pace check (only those not yet exceeded)
    for (const b of budgets) {
      if (b.status === 'exceeded') continue;
      if (b.percentage >= 60 && b.percentage >= monthProgressPct + 25) {
        alerts.push({
          id: `pace-budget-${b.categoryId}`,
          severity: 'warning',
          title: `Ritmo acelerado em ${b.categoryName}`,
          detail: `${b.percentage.toFixed(0)}% do limite usado até o dia ${todayDay} de ${daysInMonth} (${monthProgressPct}% do mês).`,
          actionLabel: 'Ver gastos',
          actionTab: 'transactions',
        });
      }
    }
  }

  const severityWeight: Record<FinancialAlert['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };

  return alerts
    .sort((a, b) => severityWeight[a.severity] - severityWeight[b.severity])
    .slice(0, 6);
}

export function buildFinancialContextForAI(
  transactions: Transaction[],
  categories: Category[],
  selectedMonth: number,
  selectedYear: number,
  recurringTransactions: RecurringTransaction[] = [],
  goals: FinancialGoal[] = [],
  cards: CreditCard[] = [],
  extra?: {
    wallets?: Wallet[];
    investments?: InvestmentItem[];
    debts?: DebtItem[];
    fxRates?: FxRatesMap;
    familySharedGoals?: FamilySharedGoal[];
    familySharedExpenses?: FamilySharedExpense[];
  }
): FinancialContextForAI {
  const analytics = computeDashboardAnalytics(transactions, categories, selectedMonth, selectedYear);
  const budgets = computeCategoryBudgets(categories, transactions, selectedMonth, selectedYear);
  const forecast = computeMonthForecast(transactions, recurringTransactions, selectedMonth, selectedYear);
  const alerts = computeFinancialAlerts(
    transactions,
    categories,
    cards,
    recurringTransactions,
    goals,
    selectedMonth,
    selectedYear
  );

  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = toMonthKey(currentPeriod.year, currentPeriod.month);

  // Previous month expenses by category for trend comparison
  const prevCatTotals = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer) continue;
    if (tx.type === 'expense' && tx.date.startsWith(prevKey)) {
      prevCatTotals.set(tx.categoryId, (prevCatTotals.get(tx.categoryId) ?? 0) + tx.amountCents);
    }
  }

  const topExpensesMonth = transactions
    .filter((t) => !t.isInvoicePayment && !t.isTransfer && t.type === 'expense' && t.date.startsWith(selectedKey))
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 8)
    .map((t) => ({
      descricao: t.description,
      categoria: t.categoryName,
      valor: formatCurrencyBRL(t.amountCents),
      data: formatDateBR(t.date),
    }));

  const activeRecurrings = recurringTransactions.filter((r) => r.active);
  const recurringIncomeTotal = activeRecurrings
    .filter((r) => r.type === 'income')
    .reduce((sum, r) => sum + r.amountCents, 0);
  const recurringExpenseTotal = activeRecurrings
    .filter((r) => r.type === 'expense')
    .reduce((sum, r) => sum + r.amountCents, 0);
  const pendingCurrentMonth = activeRecurrings.filter(
    (r) => r.lastGeneratedMonth !== currentMonthKey
  ).length;

  const invoicesSummary = computeInvoicesAndBoletosSummary(
    transactions,
    cards,
    selectedMonth,
    selectedYear
  );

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
      tipo: t.isInvoicePayment
        ? 'Conciliação de fatura'
        : t.type === 'income'
        ? 'Receita'
        : 'Despesa',
      descricao: t.description,
      categoria: t.categoryName,
      valor: formatCurrencyBRL(t.amountCents),
      data: formatDateBR(t.date),
    })),
    ...(budgets.length > 0
      ? {
          orcamentosMesSelecionado: budgets.map((b) => ({
            categoria: b.categoryName,
            limiteMensal: formatCurrencyBRL(b.limitCents),
            gastoNoMes: formatCurrencyBRL(b.spentCents),
            utilizadoPct: `${b.percentage.toFixed(1).replace('.', ',')}%`,
            situacao:
              b.status === 'exceeded'
                ? 'Excedido'
                : b.status === 'warning'
                ? 'Próximo do limite'
                : 'Dentro do limite',
          })),
        }
      : {}),
    ...(activeRecurrings.length > 0
      ? {
          recorrenciasAtivas: {
            receitasFixasMensais: formatCurrencyBRL(recurringIncomeTotal),
            despesasFixasMensais: formatCurrencyBRL(recurringExpenseTotal),
            pendentesNoMesAtual: pendingCurrentMonth,
            itens: activeRecurrings.slice(0, 20).map((r) => ({
              descricao: r.description,
              tipo: r.type === 'income' ? 'Receita' : 'Despesa',
              valor: formatCurrencyBRL(r.amountCents),
              diaVencimento: r.dayOfMonth,
              categoria: r.categoryName,
            })),
          },
        }
      : {}),
    previsaoFechamentoMes: {
      receitaProjetada: formatCurrencyBRL(forecast.projectedIncomeCents),
      despesaProjetada: formatCurrencyBRL(forecast.projectedExpenseCents),
      resultadoProjetado: formatCurrencyBRL(forecast.projectedResultCents),
      saldoProjetadoFimMes: formatCurrencyBRL(forecast.projectedEndBalanceCents),
      parcelasCartaoProximos3Meses: formatCurrencyBRL(forecast.futureCardInstallments3MonthsCents),
    },
    ...(goals.length > 0
      ? {
          metasFinanceiras: goals.map((g) => {
            const pct = g.targetCents > 0 ? Math.round((g.currentCents / g.targetCents) * 1000) / 10 : 0;
            return {
              titulo: g.title,
              acumulado: formatCurrencyBRL(g.currentCents),
              objetivo: formatCurrencyBRL(g.targetCents),
              progressoPct: `${pct.toFixed(1).replace('.', ',')}%`,
              prazo: g.deadline ? formatDateBR(g.deadline) : 'Sem prazo definido',
              situacao: g.status === 'completed' ? 'Concluída' : 'Em andamento',
            };
          }),
        }
      : {}),
    ...(alerts.length > 0
      ? {
          alertasAtivos: alerts.map((a) => ({
            severidade: a.severity === 'critical' ? 'Crítico' : a.severity === 'warning' ? 'Atenção' : 'Informativo',
            titulo: a.title,
            detalhe: a.detail,
          })),
        }
      : {}),
    faturasEBoletosMes: {
      cartoesNoMes: formatCurrencyBRL(invoicesSummary.cardsMonthSpendCents),
      cartoesEmAberto: formatCurrencyBRL(invoicesSummary.cardsOpenUpToMonthCents),
      boletosNoMes: formatCurrencyBRL(invoicesSummary.boletosMonthTotalCents),
      boletosEmAberto: formatCurrencyBRL(invoicesSummary.boletosOpenUpToMonthCents),
      boletosVencidosQtd: invoicesSummary.boletosOverdueCount,
      boletosVencidosTotal: formatCurrencyBRL(invoicesSummary.boletosOverdueCents),
      boletosVencendoEmBreveQtd: invoicesSummary.boletosDueSoonCount,
      totalPagosNoMes: formatCurrencyBRL(invoicesSummary.totalMonthPaidCents),
      totalEmAbertoAteOMes: formatCurrencyBRL(invoicesSummary.totalOpenUpToMonthCents),
    },
    ...((extra?.wallets && extra.wallets.length > 0) ||
    (extra?.investments && extra.investments.length > 0) ||
    (extra?.debts && extra.debts.length > 0)
      ? (() => {
          const rates = extra.fxRates || DEFAULT_FX_RATES;
          const totalWallets = (extra.wallets || []).reduce(
            (s, w) => s + convertToBRLCents(w.balanceCents, w.currency, rates),
            0
          );
          const totalInvestments = (extra.investments || []).reduce(
            (s, i) => s + i.currentCents,
            0
          );
          const totalDebts = (extra.debts || []).reduce((s, d) => s + d.balanceCents, 0);
          const kindLabel: Record<string, string> = {
            checking: 'Conta corrente',
            savings: 'Poupança',
            cash: 'Dinheiro',
            voucher: 'VR/VA',
            investment: 'Investimento',
          };
          return {
            carteirasEPatrimonio: {
              totalCarteiras: formatCurrencyBRL(totalWallets),
              totalInvestimentos: formatCurrencyBRL(totalInvestments),
              totalDividas: formatCurrencyBRL(totalDebts),
              patrimonioLiquido: formatCurrencyBRL(totalWallets + totalInvestments - totalDebts),
              carteiras: (extra.wallets || []).map((w) => ({
                nome: w.currency && w.currency !== 'BRL' ? `${w.name} (${w.currency})` : w.name,
                tipo: kindLabel[w.kind] || w.kind,
                saldo: formatCurrencyBRL(convertToBRLCents(w.balanceCents, w.currency, rates)),
              })),
            },
          };
        })()
      : {}),
    ...(extra?.investments && extra.investments.length > 0
      ? (() => {
          const totalInvested = extra.investments.reduce((s, i) => s + i.investedCents, 0);
          const totalCurrent = extra.investments.reduce((s, i) => s + i.currentCents, 0);
          const gainCents = totalCurrent - totalInvested;
          const gainPct =
            totalInvested > 0 ? ((gainCents / totalInvested) * 100).toFixed(2).replace('.', ',') : '0,00';
          return {
            investimentosResumo: {
              totalAplicado: formatCurrencyBRL(totalInvested),
              valorAtualTotal: formatCurrencyBRL(totalCurrent),
              lucroPrejuizoTotal: formatCurrencyBRL(gainCents),
              rentabilidadePct: `${gainPct}%`,
              quantidadeAtivos: extra.investments.length,
              ativos: extra.investments.slice(0, 15).map((i) => {
                const iGain =
                  i.investedCents > 0
                    ? (((i.currentCents - i.investedCents) / i.investedCents) * 100)
                        .toFixed(2)
                        .replace('.', ',')
                    : '0,00';
                return {
                  nome: i.name,
                  tipo: i.assetType,
                  valorAtual: formatCurrencyBRL(i.currentCents),
                  rentabilidadePct: `${iGain}%`,
                };
              }),
            },
          };
        })()
      : {}),
    ...(extra?.debts && extra.debts.length > 0
      ? {
          dividasEFinanciamentos: {
            totalEmAberto: formatCurrencyBRL(extra.debts.reduce((s, d) => s + d.balanceCents, 0)),
            parcelaMinimaTotalMensal: formatCurrencyBRL(
              extra.debts.reduce((s, d) => s + d.minPaymentCents, 0)
            ),
            itens: extra.debts.map((d) => ({
              nome: d.name,
              saldoDevedor: formatCurrencyBRL(d.balanceCents),
              jurosMensalPct: `${d.monthlyInterestPct.toFixed(2).replace('.', ',')}% a.m.`,
              parcelaMinima: formatCurrencyBRL(d.minPaymentCents),
              diaVencimento: d.dueDay,
            })),
          },
        }
      : {}),
    ...(extra?.familySharedGoals && extra.familySharedGoals.length > 0
      ? {
          metasFamiliaresResumo: extra.familySharedGoals.map((g) => {
            const pct = g.targetCents > 0 ? Math.round((g.currentCents / g.targetCents) * 1000) / 10 : 0;
            return {
              titulo: g.title,
              acumulado: formatCurrencyBRL(g.currentCents),
              objetivo: formatCurrencyBRL(g.targetCents),
              progressoPct: `${pct.toFixed(1).replace('.', ',')}%`,
              prazo: g.deadline ? formatDateBR(g.deadline) : 'Sem prazo',
            };
          }),
        }
      : {}),
    ...(extra?.familySharedExpenses && extra.familySharedExpenses.some((e) => !e.settled)
      ? (() => {
          const open = extra.familySharedExpenses.filter((e) => !e.settled);
          return {
            despesasCompartilhadasAbertas: {
              quantidade: open.length,
              totalAberto: formatCurrencyBRL(open.reduce((s, e) => s + e.amountCents, 0)),
              itens: open.slice(0, 15).map((e) => ({
                descricao: e.description,
                valor: formatCurrencyBRL(e.amountCents),
                pagoPor: e.paidByName,
                data: formatDateBR(e.date),
              })),
            },
          };
        })()
      : {}),
  };
}

export function buildFamilyContextForAI(
  family: FamilyGroup,
  totalMembersCount: number,
  memberSummaries: FamilyMemberSummary[],
  selectedMonth: number,
  selectedYear: number,
  sharedGoals: FamilySharedGoal[] = [],
  sharedExpenses: FamilySharedExpense[] = []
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
    ...(sharedGoals.length > 0
      ? {
          metasCompartilhadasFamilia: sharedGoals.map((g) => {
            const pct = g.targetCents > 0 ? Math.round((g.currentCents / g.targetCents) * 1000) / 10 : 0;
            return {
              titulo: g.title,
              acumulado: formatCurrencyBRL(g.currentCents),
              objetivo: formatCurrencyBRL(g.targetCents),
              progressoPct: `${pct.toFixed(1).replace('.', ',')}%`,
              prazo: g.deadline ? formatDateBR(g.deadline) : 'Sem prazo',
            };
          }),
        }
      : {}),
    ...(sharedExpenses.some((e) => !e.settled)
      ? (() => {
          const open = sharedExpenses.filter((e) => !e.settled);
          return {
            despesasCompartilhadasAbertas: {
              quantidade: open.length,
              totalAberto: formatCurrencyBRL(open.reduce((s, e) => s + e.amountCents, 0)),
              itens: open.slice(0, 15).map((e) => ({
                descricao: e.description,
                valor: formatCurrencyBRL(e.amountCents),
                pagoPor: e.paidByName,
                data: formatDateBR(e.date),
                divisao: e.splitMode === 'proportional' ? 'Proporcional à renda' : 'Igualitária',
              })),
            },
          };
        })()
      : {}),
  };
}

