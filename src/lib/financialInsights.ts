import {
  CategoryBudgetProgress,
  CreditCard,
  FinancialGoal,
  RecurringTransaction,
  Transaction,
} from '../types/finance';
import { diffDaysISO, InvoicesAndBoletosSummary } from './analytics';
import {
  formatCurrencyBRL,
  getCurrentMonthYearSaoPaulo,
  getMonthLabel,
} from './formatters';
import { isBoletoTransaction } from './importIntelligence';

function toMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function addMonths(
  year: number,
  month: number,
  offset: number
): { year: number; month: number; key: string; label: string } {
  const zeroBased = month - 1 + offset;
  const nextYear = year + Math.floor(zeroBased / 12);
  const nextMonth = (((zeroBased % 12) + 12) % 12) + 1;
  return {
    year: nextYear,
    month: nextMonth,
    key: toMonthKey(nextYear, nextMonth),
    label: getMonthLabel(nextYear, nextMonth),
  };
}

function getPreviousMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function normalizeDescription(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bparc(?:ela)?\.?\s*\d+\s*(?:\/|de)\s*\d+\b/gi, '')
    .replace(/\(\s*\d+\s*\/\s*\d+\s*\)/g, '')
    .replace(/\b\d{1,2}\s*\/\s*\d{1,2}\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================
// 1. Ligar cortes sugeridos às metas financeiras
// ============================================================

export interface GoalCutImpact {
  goalId: string;
  goalTitle: string;
  remainingCents: number;
  currentPct: number;
  baselineMonthlyCents: number;
  withCutsMonthlyCents: number;
  monthsBaseline: number | null;
  monthsWithCuts: number | null;
  monthsSaved: number | null;
  suggestedSurplusCents: number;
  summaryText: string;
}

export function computeGoalCutImpact(
  goals: FinancialGoal[],
  monthlyResultCents: number,
  potentialMonthlySavingsCents: number
): GoalCutImpact[] {
  const activeGoals = goals.filter(
    (g) => g.status !== 'completed' && g.targetCents > 0 && g.currentCents < g.targetCents
  );

  const baselineMonthlyCents = Math.max(0, monthlyResultCents);
  const safeSavingsCents = Math.max(0, potentialMonthlySavingsCents);
  const withCutsMonthlyCents = baselineMonthlyCents + safeSavingsCents;

  return activeGoals.map((goal) => {
    const remainingCents = Math.max(0, goal.targetCents - goal.currentCents);
    const currentPct = Math.min(100, Math.round((goal.currentCents / goal.targetCents) * 1000) / 10);

    const monthsBaseline =
      baselineMonthlyCents > 0 ? Math.ceil(remainingCents / baselineMonthlyCents) : null;
    const monthsWithCuts =
      withCutsMonthlyCents > 0 ? Math.ceil(remainingCents / withCutsMonthlyCents) : null;

    const monthsSaved =
      monthsBaseline !== null && monthsWithCuts !== null && monthsBaseline > monthsWithCuts
        ? monthsBaseline - monthsWithCuts
        : null;

    const suggestedSurplusCents =
      monthlyResultCents > 0 ? Math.min(monthlyResultCents, remainingCents) : 0;

    let summaryText = '';
    if (safeSavingsCents > 0 && monthsWithCuts !== null) {
      if (monthsSaved !== null && monthsSaved > 0) {
        summaryText = `Aplicando os cortes (+${formatCurrencyBRL(
          safeSavingsCents
        )}/mês), você chega lá em ${monthsWithCuts} ${
          monthsWithCuts === 1 ? 'mês' : 'meses'
        } (${monthsSaved} ${monthsSaved === 1 ? 'mês' : 'meses'} antes).`;
      } else {
        summaryText = `Guardando ${formatCurrencyBRL(
          withCutsMonthlyCents
        )}/mês com os cortes, você atinge essa meta em ${monthsWithCuts} ${
          monthsWithCuts === 1 ? 'mês' : 'meses'
        }.`;
      }
    } else if (monthsBaseline !== null) {
      summaryText = `Mantendo a sobra atual (${formatCurrencyBRL(
        baselineMonthlyCents
      )}/mês), faltam cerca de ${monthsBaseline} ${
        monthsBaseline === 1 ? 'mês' : 'meses'
      }.`;
    } else {
      summaryText =
        'Registre entradas ou corte gastos extras para calcular em quantos meses você atinge essa meta.';
    }

    return {
      goalId: goal.id,
      goalTitle: goal.title,
      remainingCents,
      currentPct,
      baselineMonthlyCents,
      withCutsMonthlyCents,
      monthsBaseline,
      monthsWithCuts,
      monthsSaved,
      suggestedSurplusCents,
      summaryText,
    };
  });
}

// ============================================================
// 2. Calendário de faturas futuras (6 meses) + Simulador
// ============================================================

export interface FutureMonthCommitment {
  key: string;
  label: string;
  cardInstallmentsCents: number;
  boletosCents: number;
  recurringExpensesCents: number;
  totalCommittedCents: number;
  itemCount: number;
  estimatedIncomeCents: number;
  freeMarginCents: number;
}

export interface FutureBillCalendar {
  months: FutureMonthCommitment[];
  estimatedMonthlyIncomeCents: number;
  incomeSourceLabel: string;
  totalCommitted6MonthsCents: number;
  peakMonth: FutureMonthCommitment | null;
  reliefMonth: FutureMonthCommitment | null;
}

export function computeFutureBillCalendar(
  transactions: Transaction[],
  cards: CreditCard[],
  recurringTransactions: RecurringTransaction[],
  selectedMonth: number,
  selectedYear: number,
  horizonMonths: number = 6
): FutureBillCalendar {
  const cardIdSet = new Set(cards.map((c) => c.id));
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = toMonthKey(currentPeriod.year, currentPeriod.month);

  // Estimate monthly income using up to 3 most recent months ending at selectedMonth
  const incomeByMonth = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'income') continue;
    const mKey = tx.date.slice(0, 7);
    incomeByMonth.set(mKey, (incomeByMonth.get(mKey) ?? 0) + tx.amountCents);
  }

  let recentIncomeSum = 0;
  let recentIncomeMonths = 0;
  for (let offset = 0; offset >= -2; offset--) {
    const m = addMonths(selectedYear, selectedMonth, offset);
    const val = incomeByMonth.get(m.key) ?? 0;
    if (val > 0) {
      recentIncomeSum += val;
      recentIncomeMonths += 1;
    }
  }

  const activeRecurringIncome = recurringTransactions
    .filter((r) => r.active && r.type === 'income')
    .reduce((sum, r) => sum + r.amountCents, 0);

  let estimatedMonthlyIncomeCents = 0;
  let incomeSourceLabel = 'Sem renda cadastrada';
  if (recentIncomeMonths > 0) {
    estimatedMonthlyIncomeCents = Math.round(recentIncomeSum / recentIncomeMonths);
    incomeSourceLabel =
      recentIncomeMonths === 1
        ? 'Baseado na renda do mês atual'
        : `Média das últimas ${recentIncomeMonths} rendas mensais`;
  } else if (activeRecurringIncome > 0) {
    estimatedMonthlyIncomeCents = activeRecurringIncome;
    incomeSourceLabel = 'Baseado nas receitas fixas cadastradas';
  }

  const months: FutureMonthCommitment[] = [];
  const monthMap = new Map<string, FutureMonthCommitment>();
  const existingDescAmountByMonth = new Map<string, Set<string>>();

  for (let offset = 1; offset <= horizonMonths; offset++) {
    const m = addMonths(selectedYear, selectedMonth, offset);
    const entry: FutureMonthCommitment = {
      key: m.key,
      label: m.label,
      cardInstallmentsCents: 0,
      boletosCents: 0,
      recurringExpensesCents: 0,
      totalCommittedCents: 0,
      itemCount: 0,
      estimatedIncomeCents: estimatedMonthlyIncomeCents,
      freeMarginCents: 0,
    };
    months.push(entry);
    monthMap.set(m.key, entry);
    existingDescAmountByMonth.set(m.key, new Set());
  }

  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
    const mKey = tx.date.slice(0, 7);
    const bucket = monthMap.get(mKey);
    if (!bucket) continue;

    const sig = `${normalizeDescription(tx.description)}|${tx.amountCents}`;
    existingDescAmountByMonth.get(mKey)?.add(sig);

    const isCardTx = Boolean(tx.cardId && cardIdSet.has(tx.cardId));
    const isInstallmentTx = typeof tx.installmentTotal === 'number' && tx.installmentTotal > 1;
    if (isCardTx || isInstallmentTx) {
      bucket.cardInstallmentsCents += tx.amountCents;
      bucket.itemCount += 1;
    } else if (isBoletoTransaction(tx)) {
      bucket.boletosCents += tx.amountCents;
      bucket.itemCount += 1;
    }
  }

  // Add active recurring expenses for future months (avoiding obvious duplicate matches already posted)
  const activeRecurringExpenses = recurringTransactions.filter(
    (r) => r.active && r.type === 'expense'
  );
  for (const bucket of months) {
    if (bucket.key > currentMonthKey) {
      const existingSet = existingDescAmountByMonth.get(bucket.key);
      for (const r of activeRecurringExpenses) {
        const sig = `${normalizeDescription(r.description)}|${r.amountCents}`;
        if (existingSet?.has(sig)) continue;
        bucket.recurringExpensesCents += r.amountCents;
        bucket.itemCount += 1;
      }
    }
    bucket.totalCommittedCents =
      bucket.cardInstallmentsCents + bucket.boletosCents + bucket.recurringExpensesCents;
    bucket.freeMarginCents =
      bucket.estimatedIncomeCents > 0
        ? bucket.estimatedIncomeCents - bucket.totalCommittedCents
        : 0;
  }

  const totalCommitted6MonthsCents = months.reduce((sum, m) => sum + m.totalCommittedCents, 0);
  const nonZeroMonths = months.filter((m) => m.totalCommittedCents > 0);
  const peakMonth =
    nonZeroMonths.length > 0
      ? nonZeroMonths.reduce((max, cur) =>
          cur.totalCommittedCents > max.totalCommittedCents ? cur : max
        )
      : null;

  let reliefMonth: FutureMonthCommitment | null = null;
  if (peakMonth && months.length >= 2) {
    const firstVal = months[0].totalCommittedCents;
    for (let i = 1; i < months.length; i++) {
      if (firstVal > 0 && months[i].totalCommittedCents <= firstVal * 0.75) {
        reliefMonth = months[i];
        break;
      }
    }
  }

  return {
    months,
    estimatedMonthlyIncomeCents,
    incomeSourceLabel,
    totalCommitted6MonthsCents,
    peakMonth,
    reliefMonth,
  };
}

export interface InstallmentSimulationResult {
  installmentCents: number;
  verdict: 'fits' | 'tight' | 'over' | 'no_income';
  verdictTitle: string;
  verdictDetail: string;
  worstMarginCents: number;
  worstMonthLabel: string;
  affectedMonths: Array<{
    key: string;
    label: string;
    beforeCommittedCents: number;
    afterCommittedCents: number;
    afterFreeMarginCents: number;
  }>;
}

export function simulateInstallmentImpact(
  calendar: FutureBillCalendar,
  totalAmountCents: number,
  installments: number,
  startOffsetIndex: number = 0
): InstallmentSimulationResult | null {
  if (totalAmountCents <= 0 || installments < 1) return null;
  const clampedCount = Math.min(24, Math.max(1, Math.trunc(installments)));
  const clampedStart = Math.max(0, Math.min(calendar.months.length - 1, startOffsetIndex));
  const installmentCents = Math.round(totalAmountCents / clampedCount);

  const affectedMonths: InstallmentSimulationResult['affectedMonths'] = [];
  for (let i = clampedStart; i < calendar.months.length && i < clampedStart + clampedCount; i++) {
    const m = calendar.months[i];
    const afterCommittedCents = m.totalCommittedCents + installmentCents;
    const afterFreeMarginCents =
      calendar.estimatedMonthlyIncomeCents > 0
        ? calendar.estimatedMonthlyIncomeCents - afterCommittedCents
        : 0;
    affectedMonths.push({
      key: m.key,
      label: m.label,
      beforeCommittedCents: m.totalCommittedCents,
      afterCommittedCents,
      afterFreeMarginCents,
    });
  }

  if (calendar.estimatedMonthlyIncomeCents <= 0) {
    return {
      installmentCents,
      verdict: 'no_income',
      verdictTitle: `Parcela estimada: ${formatCurrencyBRL(installmentCents)}/mês`,
      verdictDetail:
        'Cadastre suas receitas para o app comparar automaticamente se essa parcela cabe na sua renda mensal.',
      worstMarginCents: 0,
      worstMonthLabel: affectedMonths[0]?.label || '',
      affectedMonths,
    };
  }

  const worst = affectedMonths.reduce((min, cur) =>
    cur.afterFreeMarginCents < min.afterFreeMarginCents ? cur : min
  );
  const comfortThreshold = Math.max(
    30000,
    Math.round(calendar.estimatedMonthlyIncomeCents * 0.2)
  );

  let verdict: InstallmentSimulationResult['verdict'] = 'fits';
  let verdictTitle = 'Cabe com folga no seu orçamento';
  let verdictDetail = `Mesmo no mês mais apertado (${worst.label}), ainda sobram cerca de ${formatCurrencyBRL(
    worst.afterFreeMarginCents
  )} para gastos do dia a dia.`;

  if (worst.afterFreeMarginCents < 0) {
    verdict = 'over';
    verdictTitle = 'Não cabe sem cortar outros gastos';
    verdictDetail = `Em ${worst.label}, essa parcela deixaria suas contas fixas e faturas ${formatCurrencyBRL(
      Math.abs(worst.afterFreeMarginCents)
    )} acima da renda estimada.`;
  } else if (worst.afterFreeMarginCents < comfortThreshold) {
    verdict = 'tight';
    verdictTitle = 'Cabe, mas aperta o mês';
    verdictDetail = `Em ${worst.label}, sobram apenas ${formatCurrencyBRL(
      worst.afterFreeMarginCents
    )} livres após parcelas e contas fixas. Avalie reduzir o valor ou esperar desafogar.`;
  }

  return {
    installmentCents,
    verdict,
    verdictTitle,
    verdictDetail,
    worstMarginCents: worst.afterFreeMarginCents,
    worstMonthLabel: worst.label,
    affectedMonths,
  };
}

// ============================================================
// 3. Detector de cobranças duplicadas e reajustes de contas fixas
// ============================================================

export interface DuplicateChargePair {
  id: string;
  description: string;
  categoryName: string;
  amountCents: number;
  dateA: string;
  dateB: string;
  txIdA: string;
  txIdB: string;
  daysApart: number;
}

export function detectDuplicateCharges(
  transactions: Transaction[],
  selectedMonth: number,
  selectedYear: number
): DuplicateChargePair[] {
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const candidates = transactions.filter((tx) => {
    if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') return false;
    return tx.date.startsWith(selectedKey);
  });

  // Sort ascending by date
  const sorted = [...candidates].sort((a, b) => a.date.localeCompare(b.date));
  const pairs: DuplicateChargePair[] = [];
  const usedPairs = new Set<string>();

  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const normA = normalizeDescription(a.description);
    if (!normA || a.amountCents <= 0) continue;

    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (a.amountCents !== b.amountCents) continue;

      const daysApart = Math.abs(diffDaysISO(b.date, a.date));
      if (daysApart > 3) break;

      // Skip legitimate installments of the same purchase
      if (
        a.installmentGroupId &&
        b.installmentGroupId &&
        a.installmentGroupId === b.installmentGroupId
      ) {
        continue;
      }
      if (
        typeof a.installmentTotal === 'number' &&
        a.installmentTotal > 1 &&
        typeof b.installmentTotal === 'number' &&
        b.installmentTotal > 1 &&
        a.installmentNumber !== b.installmentNumber
      ) {
        continue;
      }

      const normB = normalizeDescription(b.description);
      if (normA !== normB) continue;

      const pairId = [a.id, b.id].sort().join('__');
      if (usedPairs.has(pairId)) continue;
      usedPairs.add(pairId);

      pairs.push({
        id: pairId,
        description: a.description,
        categoryName: a.categoryName || 'Outros',
        amountCents: a.amountCents,
        dateA: a.date,
        dateB: b.date,
        txIdA: a.id,
        txIdB: b.id,
        daysApart,
      });
    }
  }

  return pairs.sort((a, b) => b.amountCents - a.amountCents).slice(0, 8);
}

export interface FixedBillHike {
  id: string;
  description: string;
  categoryName: string;
  prevCents: number;
  currentCents: number;
  deltaCents: number;
  deltaPct: number;
  sourceLabel: string;
}

const FIXED_CATEGORY_REGEX =
  /moradia|aluguel|condominio|conta|energia|luz|agua|internet|telefone|celular|assinatura|streaming|saude|plano|escola|educa|academia|seguro/i;

export function detectFixedBillHikes(
  transactions: Transaction[],
  recurringTransactions: RecurringTransaction[],
  selectedMonth: number,
  selectedYear: number
): FixedBillHike[] {
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);

  const recurringNormSet = new Set(
    recurringTransactions
      .filter((r) => r.active && r.type === 'expense')
      .map((r) => normalizeDescription(r.description))
      .filter(Boolean)
  );

  const groupMonth = (monthKey: string) => {
    const map = new Map<
      string,
      { label: string; categoryName: string; amountCents: number; count: number; isBoleto: boolean }
    >();
    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
      if (!tx.date.startsWith(monthKey)) continue;
      if (typeof tx.installmentTotal === 'number' && tx.installmentTotal > 1) continue;
      const key = normalizeDescription(tx.description);
      if (!key) continue;
      const cur = map.get(key) || {
        label: tx.description,
        categoryName: tx.categoryName || 'Outros',
        amountCents: 0,
        count: 0,
        isBoleto: false,
      };
      cur.amountCents += tx.amountCents;
      cur.count += 1;
      cur.isBoleto = cur.isBoleto || isBoletoTransaction(tx);
      map.set(key, cur);
    }
    return map;
  };

  const currMap = groupMonth(selectedKey);
  const prevMap = groupMonth(prevKey);
  const hikes: FixedBillHike[] = [];

  for (const [key, curr] of currMap.entries()) {
    const previous = prevMap.get(key);
    if (!previous) continue;

    // Only compare likely fixed/recurring bills (avoid variable grocery/restaurant noise)
    const isRecurringMatch = recurringNormSet.has(key);
    const isBoletoMatch = curr.isBoleto || previous.isBoleto;
    const isSingleFixedCategory =
      curr.count === 1 &&
      previous.count === 1 &&
      FIXED_CATEGORY_REGEX.test(`${curr.categoryName} ${curr.label}`);

    if (!isRecurringMatch && !isBoletoMatch && !isSingleFixedCategory) continue;

    const deltaCents = curr.amountCents - previous.amountCents;
    if (deltaCents < 300 || previous.amountCents <= 0) continue;

    const deltaPct = Math.round((deltaCents / previous.amountCents) * 1000) / 10;
    if (deltaPct < 4) continue;

    hikes.push({
      id: `hike-${key}-${selectedKey}`,
      description: curr.label,
      categoryName: curr.categoryName,
      prevCents: previous.amountCents,
      currentCents: curr.amountCents,
      deltaCents,
      deltaPct,
      sourceLabel: isRecurringMatch
        ? 'Conta recorrente'
        : isBoletoMatch
        ? 'Boleto'
        : 'Conta mensal',
    });
  }

  return hikes.sort((a, b) => b.deltaCents - a.deltaCents).slice(0, 6);
}

// ============================================================
// 4. Checklist de fechamento do mês
// ============================================================

export interface ClosingChecklistManualState {
  reviewedIssues?: boolean;
  reviewedBudgets?: boolean;
  savedSurplus?: boolean;
  plannedNextMonth?: boolean;
}

export interface ClosingChecklistItem {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  autoDone: boolean;
  manualKey?: keyof ClosingChecklistManualState;
  actionLabel?: string;
}

export function computeMonthlyClosingChecklist(params: {
  invoicesSummary: InvoicesAndBoletosSummary;
  pendingRecurringCount: number;
  categoryBudgets: CategoryBudgetProgress[];
  duplicatesCount: number;
  hikesCount: number;
  monthResultCents: number;
  hasActiveGoals: boolean;
  manual: ClosingChecklistManualState;
}): {
  items: ClosingChecklistItem[];
  doneCount: number;
  totalCount: number;
  progressPct: number;
} {
  const {
    invoicesSummary,
    pendingRecurringCount,
    categoryBudgets,
    duplicatesCount,
    hikesCount,
    monthResultCents,
    hasActiveGoals,
    manual,
  } = params;

  const openBills =
    invoicesSummary.boletosOpenUpToMonthCents + invoicesSummary.cardsOpenUpToMonthCents;
  const billsAutoDone =
    openBills === 0 && invoicesSummary.boletosOverdueCount === 0;

  const recurringAutoDone = pendingRecurringCount === 0;

  const totalIssues = duplicatesCount + hikesCount;
  const issuesAutoDone = totalIssues === 0;

  const exceededCount = categoryBudgets.filter((b) => b.status === 'exceeded').length;
  const budgetsAutoDone = exceededCount === 0;

  const items: ClosingChecklistItem[] = [
    {
      id: 'bills',
      title: 'Conferir boletos e faturas do mês',
      detail: billsAutoDone
        ? 'Nenhum boleto vencido ou fatura em aberto até este mês.'
        : `${
            invoicesSummary.boletosOverdueCount > 0
              ? `${invoicesSummary.boletosOverdueCount} vencido(s) · `
              : ''
          }${formatCurrencyBRL(openBills)} em aberto para conferir.`,
      done: billsAutoDone,
      autoDone: billsAutoDone,
      actionLabel: billsAutoDone ? undefined : 'Abrir Faturas',
    },
    {
      id: 'recurring',
      title: 'Lançar contas fixas pendentes',
      detail: recurringAutoDone
        ? 'Todas as suas contas fixas do mês já foram lançadas.'
        : `${pendingRecurringCount} ${
            pendingRecurringCount === 1 ? 'conta fixa pendente' : 'contas fixas pendentes'
          } para lançar.`,
      done: recurringAutoDone,
      autoDone: recurringAutoDone,
      actionLabel: recurringAutoDone ? undefined : 'Lançar agora',
    },
    {
      id: 'issues',
      title: 'Revisar cobranças duplicadas e reajustes',
      detail: issuesAutoDone
        ? 'Nenhuma duplicidade ou aumento inesperado encontrado.'
        : `${totalIssues} ${
            totalIssues === 1 ? 'aviso encontrado' : 'avisos encontrados'
          } para conferir neste mês.`,
      done: issuesAutoDone || Boolean(manual.reviewedIssues),
      autoDone: issuesAutoDone,
      manualKey: issuesAutoDone ? undefined : 'reviewedIssues',
      actionLabel: issuesAutoDone ? undefined : 'Ver detalhes',
    },
    {
      id: 'budgets',
      title: 'Revisar gastos acima do teto',
      detail: budgetsAutoDone
        ? 'Nenhuma categoria ultrapassou o limite mensal.'
        : `${exceededCount} ${
            exceededCount === 1 ? 'categoria passou' : 'categorias passaram'
          } do limite definido.`,
      done: budgetsAutoDone || Boolean(manual.reviewedBudgets),
      autoDone: budgetsAutoDone,
      manualKey: budgetsAutoDone ? undefined : 'reviewedBudgets',
      actionLabel: budgetsAutoDone ? undefined : 'Ver limites',
    },
    {
      id: 'plan',
      title:
        monthResultCents > 0
          ? 'Guardar a sobra e planejar o próximo mês'
          : 'Revisar metas e planejar o próximo mês',
      detail:
        monthResultCents > 0
          ? hasActiveGoals
            ? `Sobraram ${formatCurrencyBRL(
                monthResultCents
              )} — que tal mandar parte para sua meta?`
            : `Sobraram ${formatCurrencyBRL(monthResultCents)} neste mês.`
          : 'Defina um corte principal antes do próximo mês começar.',
      done: Boolean(manual.savedSurplus || manual.plannedNextMonth),
      autoDone: false,
      manualKey: 'plannedNextMonth',
      actionLabel: hasActiveGoals && monthResultCents > 0 ? 'Ver metas' : 'Pedir plano à IA',
    },
  ];

  const doneCount = items.filter((item) => item.done).length;
  const totalCount = items.length;
  return {
    items,
    doneCount,
    totalCount,
    progressPct: Math.round((doneCount / totalCount) * 100),
  };
}
