import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Flag,
  Landmark,
  Plus,
  Receipt,
  Target,
} from 'lucide-react';
import {
  computeCategoryBudgets,
  computeDashboardAnalytics,
  computeFinancialAlerts,
  computeInvoicesAndBoletosSummary,
  computeMonthForecast,
} from '../lib/analytics';
import { computeSpendingDiagnostic } from '../lib/spendingAgent';
import {
  ClosingChecklistManualState,
  computeFutureBillCalendar,
  computeGoalCutImpact,
  computeMonthlyClosingChecklist,
  detectDuplicateCharges,
  detectFixedBillHikes,
} from '../lib/financialInsights';
import { SpendingAgentPanel } from './SpendingAgentPanel';
import { FutureCommitmentsPanel } from './FutureCommitmentsPanel';
import { DuplicateAndHikePanel } from './DuplicateAndHikePanel';
import { MonthlyClosingChecklist } from './MonthlyClosingChecklist';
import {
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
  getCurrentMonthYearSaoPaulo,
  getFullMonthLabel,
  MONTH_NAMES_PT,
} from '../lib/formatters';
import {
  contributeToGoal,
  postRecurringTransactionsBatch,
  saveClosingChecklist,
  updateCategoryMonthlyLimit,
} from '../services/firestoreService';
import {
  AppTab,
  Category,
  ClosingChecklistDoc,
  CreditCard,
  DebtItem,
  FinancialGoal,
  InvestmentItem,
  RecurringTransaction,
  Transaction,
  Wallet,
} from '../types/finance';
import { BackupReminderBanner } from './BackupReminderBanner';
import { convertToBRLCents, DEFAULT_FX_RATES, formatCurrencyByCode, FxRatesMap } from '../lib/fxRates';

interface DashboardViewProps {
  uid: string;
  transactions: Transaction[];
  categories: Category[];
  cards?: CreditCard[];
  wallets?: Wallet[];
  investments?: InvestmentItem[];
  debts?: DebtItem[];
  fxRates?: FxRatesMap;
  goals?: FinancialGoal[];
  recurringTransactions?: RecurringTransaction[];
  closingChecklistDoc?: ClosingChecklistDoc | null;
  loading: boolean;
  selectedMonth: number;
  selectedYear: number;
  onChangeMonth: (month: number) => void;
  onChangeYear: (year: number) => void;
  onOpenNewTransaction: (defaultType?: 'income' | 'expense') => void;
  onNavigateTab: (tab: AppTab) => void;
  onOpenRecurring?: () => void;
  onOpenGoals?: () => void;
  onAskAssistant?: (prompt: string) => void;
  onDownloadBackup?: () => void;
}

function SimpleDelta({
  deltaPct,
  inverse = false,
}: {
  deltaPct: number | null;
  inverse?: boolean;
}) {
  if (deltaPct === null || deltaPct === 0) {
    return (
      <span className="text-xs text-slate-500">
        {deltaPct === 0 ? 'Igual ao mês passado' : 'Sem base no mês passado'}
      </span>
    );
  }
  const up = deltaPct > 0;
  const good = inverse ? !up : up;
  const pctText = `${Math.abs(deltaPct).toFixed(0)}%`;
  return (
    <span className={`text-xs font-medium ${good ? 'text-emerald-400' : 'text-red-400'}`}>
      {up ? `↑ ${pctText}` : `↓ ${pctText}`} vs. mês passado
    </span>
  );
}

function ChartTooltipBRL({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-xs space-y-1 shadow-xl">
      {label && <p className="font-medium text-slate-200">{label}</p>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-4">
          <span className="text-slate-400">{entry.name}:</span>
          <span className="font-mono-tabular font-medium text-slate-100">
            {formatCurrencyBRL(Number(entry.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  );
}

export function DashboardView({
  uid,
  transactions,
  categories,
  cards = [],
  wallets = [],
  investments = [],
  debts = [],
  fxRates = DEFAULT_FX_RATES,
  goals = [],
  recurringTransactions = [],
  closingChecklistDoc = null,
  loading,
  selectedMonth,
  selectedYear,
  onChangeMonth,
  onChangeYear,
  onOpenNewTransaction,
  onNavigateTab,
  onOpenRecurring,
  onOpenGoals,
  onAskAssistant,
  onDownloadBackup,
}: DashboardViewProps) {
  const [viewMode, setViewMode] = useState<'simple' | 'details'>('simple');
  const [postingRecurring, setPostingRecurring] = useState(false);
  const [recurringFeedback, setRecurringFeedback] = useState<string | null>(null);
  const [recurringError, setRecurringError] = useState<string | null>(null);
  const [contributingGoalId, setContributingGoalId] = useState<string | null>(null);
  const [limitFeedback, setLimitFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    null
  );
  const selectedMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const dismissedStorageKey = `nexo_dismissed_issues_${uid}`;
  const closingStorageKey = `nexo_closing_${uid}_${selectedMonthKey}`;
  const onboardingStorageKey = `nexo_onboarding_dismissed_${uid}`;

  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(onboardingStorageKey) === '1';
    } catch {
      return false;
    }
  });

  const dismissOnboarding = () => {
    setOnboardingDismissed(true);
    try {
      localStorage.setItem(onboardingStorageKey, '1');
    } catch {
      // ignore storage errors
    }
  };

  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(dismissedStorageKey);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [closingManual, setClosingManual] = useState<ClosingChecklistManualState>(() => {
    try {
      const raw = localStorage.getItem(closingStorageKey);
      return raw ? (JSON.parse(raw) as ClosingChecklistManualState) : {};
    } catch {
      return {};
    }
  });

  React.useEffect(() => {
    if (closingChecklistDoc && closingChecklistDoc.monthKey === selectedMonthKey) {
      setClosingManual({
        reviewedIssues: Boolean(closingChecklistDoc.reviewedIssues),
        reviewedBudgets: Boolean(closingChecklistDoc.reviewedBudgets),
        savedSurplus: Boolean(closingChecklistDoc.savedSurplus),
        plannedNextMonth: Boolean(closingChecklistDoc.plannedNextMonth),
      });
      return;
    }
    try {
      const raw = localStorage.getItem(closingStorageKey);
      setClosingManual(raw ? (JSON.parse(raw) as ClosingChecklistManualState) : {});
    } catch {
      setClosingManual({});
    }
  }, [closingStorageKey, closingChecklistDoc, selectedMonthKey]);

  const dismissIssueId = (id: string) => {
    setDismissedIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-100);
      try {
        localStorage.setItem(dismissedStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const persistClosingState = (next: ClosingChecklistManualState) => {
    try {
      localStorage.setItem(closingStorageKey, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    saveClosingChecklist(uid, selectedMonthKey, {
      reviewedIssues: Boolean(next.reviewedIssues),
      reviewedBudgets: Boolean(next.reviewedBudgets),
      savedSurplus: Boolean(next.savedSurplus),
      plannedNextMonth: Boolean(next.plannedNextMonth),
    }).catch((err) => {
      console.error('Erro ao salvar checklist na nuvem:', err);
    });
  };

  const toggleClosingManual = (key: keyof ClosingChecklistManualState) => {
    setClosingManual((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      persistClosingState(next);
      return next;
    });
  };

  const analytics = useMemo(
    () => computeDashboardAnalytics(transactions, categories, selectedMonth, selectedYear),
    [transactions, categories, selectedMonth, selectedYear]
  );

  const categoryBudgets = useMemo(
    () => computeCategoryBudgets(categories, transactions, selectedMonth, selectedYear),
    [categories, transactions, selectedMonth, selectedYear]
  );

  const forecast = useMemo(
    () => computeMonthForecast(transactions, recurringTransactions, selectedMonth, selectedYear),
    [transactions, recurringTransactions, selectedMonth, selectedYear]
  );

  const invoicesSummary = useMemo(
    () => computeInvoicesAndBoletosSummary(transactions, cards, selectedMonth, selectedYear),
    [transactions, cards, selectedMonth, selectedYear]
  );

  const spendingDiagnostic = useMemo(
    () =>
      computeSpendingDiagnostic(
        transactions,
        categories,
        cards,
        recurringTransactions,
        selectedMonth,
        selectedYear
      ),
    [transactions, categories, cards, recurringTransactions, selectedMonth, selectedYear]
  );

  const alerts = useMemo(
    () =>
      computeFinancialAlerts(
        transactions,
        categories,
        cards,
        recurringTransactions,
        goals,
        selectedMonth,
        selectedYear
      ),
    [transactions, categories, cards, recurringTransactions, goals, selectedMonth, selectedYear]
  );

  const goalImpacts = useMemo(
    () =>
      computeGoalCutImpact(
        goals,
        analytics.monthResultCents,
        spendingDiagnostic.totalPotentialMonthlySavingsCents
      ),
    [goals, analytics.monthResultCents, spendingDiagnostic.totalPotentialMonthlySavingsCents]
  );

  const goalImpactById = useMemo(
    () => new Map(goalImpacts.map((item) => [item.goalId, item])),
    [goalImpacts]
  );

  const futureCalendar = useMemo(
    () =>
      computeFutureBillCalendar(
        transactions,
        cards,
        recurringTransactions,
        selectedMonth,
        selectedYear,
        6
      ),
    [transactions, cards, recurringTransactions, selectedMonth, selectedYear]
  );

  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);

  const detectedDuplicates = useMemo(
    () =>
      detectDuplicateCharges(transactions, selectedMonth, selectedYear).filter(
        (pair) => !dismissedSet.has(pair.id)
      ),
    [transactions, selectedMonth, selectedYear, dismissedSet]
  );

  const detectedHikes = useMemo(
    () =>
      detectFixedBillHikes(
        transactions,
        recurringTransactions,
        selectedMonth,
        selectedYear
      ).filter((hike) => !dismissedSet.has(hike.id)),
    [transactions, recurringTransactions, selectedMonth, selectedYear, dismissedSet]
  );

  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
  const pendingRecurring = useMemo(
    () =>
      recurringTransactions.filter((r) => r.active && r.lastGeneratedMonth !== currentMonthKey),
    [recurringTransactions, currentMonthKey]
  );

  const closingChecklist = useMemo(
    () =>
      computeMonthlyClosingChecklist({
        invoicesSummary,
        pendingRecurringCount: pendingRecurring.length,
        categoryBudgets,
        duplicatesCount: detectedDuplicates.length,
        hikesCount: detectedHikes.length,
        monthResultCents: analytics.monthResultCents,
        hasActiveGoals: goalImpacts.length > 0,
        manual: closingManual,
      }),
    [
      invoicesSummary,
      pendingRecurring.length,
      categoryBudgets,
      detectedDuplicates.length,
      detectedHikes.length,
      analytics.monthResultCents,
      goalImpacts.length,
      closingManual,
    ]
  );

  const pendingExpenseTotal = useMemo(
    () =>
      pendingRecurring
        .filter((r) => r.type === 'expense')
        .reduce((sum, r) => sum + r.amountCents, 0),
    [pendingRecurring]
  );

  const handlePostPendingRecurring = async () => {
    if (pendingRecurring.length === 0 || postingRecurring) return;
    setRecurringError(null);
    setRecurringFeedback(null);
    setPostingRecurring(true);
    try {
      const count = await postRecurringTransactionsBatch(
        uid,
        pendingRecurring,
        currentPeriod.year,
        currentPeriod.month
      );
      setRecurringFeedback(
        `${count} ${
          count === 1 ? 'conta fixa lançada' : 'contas fixas lançadas'
        } em ${getFullMonthLabel(currentPeriod.year, currentPeriod.month)}.`
      );
    } catch (err) {
      setRecurringError(
        formatUserErrorMessage(err, 'Não foi possível lançar as contas pendentes.')
      );
    } finally {
      setPostingRecurring(false);
    }
  };

  const handleDashboardContribute = async (goal: FinancialGoal, amountCents: number = 10000) => {
    if (contributingGoalId || amountCents <= 0) return;
    setContributingGoalId(goal.id);
    setLimitFeedback(null);
    try {
      await contributeToGoal(uid, goal, amountCents);
      if (amountCents >= analytics.monthResultCents && analytics.monthResultCents > 0) {
        setClosingManual((prev) => {
          const next = { ...prev, savedSurplus: true };
          persistClosingState(next);
          return next;
        });
      }
      setLimitFeedback({
        type: 'ok',
        text: `${formatCurrencyBRL(amountCents)} guardados na meta "${goal.title}".`,
      });
    } catch (err) {
      setLimitFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Não foi possível registrar o aporte na meta.'),
      });
    } finally {
      setContributingGoalId(null);
    }
  };

  const handleChecklistAction = (itemId: string) => {
    if (itemId === 'bills') {
      onNavigateTab('cards');
    } else if (itemId === 'recurring') {
      if (pendingRecurring.length > 0) {
        void handlePostPendingRecurring();
      } else if (onOpenRecurring) {
        onOpenRecurring();
      } else {
        onNavigateTab('transactions');
      }
    } else if (itemId === 'issues') {
      setViewMode('details');
    } else if (itemId === 'budgets') {
      onNavigateTab('categories');
    } else if (itemId === 'plan') {
      if (goalImpacts.length > 0 && analytics.monthResultCents > 0) {
        if (onOpenGoals) onOpenGoals();
        else onNavigateTab('categories');
      } else {
        handleAsk(
          `Monte um plano simples para fechar ${monthLabel} e começar o próximo mês gastando menos.`
        );
      }
    }
  };

  const handleAsk = (prompt: string) => {
    if (onAskAssistant) {
      onAskAssistant(prompt);
    } else {
      onNavigateTab('assistant');
    }
  };

  const handleApplyCategoryLimit = async (
    categoryId: string,
    categoryName: string,
    limitCents: number
  ) => {
    setLimitFeedback(null);
    try {
      await updateCategoryMonthlyLimit(uid, categoryId, limitCents);
      setLimitFeedback({
        type: 'ok',
        text: `Teto mensal de ${formatCurrencyBRL(limitCents)} aplicado em ${categoryName}.`,
      });
    } catch (err) {
      setLimitFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Não foi possível aplicar o limite nesta categoria.'),
      });
      throw err;
    }
  };

  const availableYears = useMemo(() => {
    const years = new Set<number>([selectedYear, currentPeriod.year]);
    for (const tx of transactions) {
      const y = Number(tx.date.slice(0, 4));
      if (Number.isFinite(y) && y > 2000) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [transactions, selectedYear, currentPeriod.year]);

  // Top 5 categories + grouped "Outros" for easy reading
  const topCategoriesDisplay = useMemo(() => {
    const all = analytics.expensesByCategory;
    if (all.length <= 5) return all;
    const head = all.slice(0, 5);
    const rest = all.slice(5);
    const restTotal = rest.reduce((s, c) => s + c.totalCents, 0);
    const restPct =
      analytics.monthExpenseCents > 0
        ? Math.round((restTotal / analytics.monthExpenseCents) * 1000) / 10
        : 0;
    return [
      ...head,
      {
        categoryId: '__others__',
        categoryName: `Outras (${rest.length})`,
        color: '#64748B',
        totalCents: restTotal,
        percentage: restPct,
        count: rest.reduce((s, c) => s + c.count, 0),
      },
    ];
  }, [analytics.expensesByCategory, analytics.monthExpenseCents]);

  const monthLabel = getFullMonthLabel(selectedYear, selectedMonth);

  const monthVerdict =
    analytics.monthIncomeCents === 0 && analytics.monthExpenseCents === 0
      ? 'Sem lançamentos neste mês'
      : analytics.monthResultCents > 0
      ? 'Você está no azul'
      : analytics.monthResultCents === 0
      ? 'Contas empatadas'
      : 'Você gastou mais do que ganhou';

  const topUrgentAlerts = useMemo(
    () => alerts.filter((a) => a.severity === 'critical' || a.severity === 'warning').slice(0, 3),
    [alerts]
  );

  const hasBillsSummary =
    invoicesSummary.totalMonthInvoicesCents > 0 ||
    invoicesSummary.totalOpenUpToMonthCents > 0 ||
    invoicesSummary.boletosOverdueCount > 0 ||
    invoicesSummary.boletosDueSoonCount > 0;

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-64 bg-slate-800/60 rounded-lg animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 bg-[#111827] border border-slate-800 rounded-xl animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
          <div className="h-72 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Seu resumo de {monthLabel}
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">{monthVerdict}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Selecionar mês"
            value={selectedMonth}
            onChange={(e) => onChangeMonth(Number(e.target.value))}
            className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            {MONTH_NAMES_PT.map((name, idx) => (
              <option key={name} value={idx + 1}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Selecionar ano"
            value={selectedYear}
            onChange={(e) => onChangeYear(Number(e.target.value))}
            className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-sm text-slate-100 font-mono-tabular focus:border-blue-500 focus:outline-none"
          >
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onOpenNewTransaction('expense')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Lançar
          </button>
        </div>
      </div>

      {onDownloadBackup && (
        <BackupReminderBanner uid={uid} onDownloadBackup={onDownloadBackup} />
      )}

      {(wallets.length > 0 || investments.length > 0 || debts.length > 0) && (() => {
        const walletsBRL = wallets.reduce(
          (s, w) => s + convertToBRLCents(w.balanceCents, w.currency, fxRates),
          0
        );
        const investmentsTotal = investments.reduce((s, i) => s + i.currentCents, 0);
        const debtsTotal = debts.reduce((s, d) => s + d.balanceCents, 0);
        const netWorth = walletsBRL + investmentsTotal - debtsTotal;
        return (
          <button
            type="button"
            onClick={() => onNavigateTab('planning')}
            className="w-full text-left bg-[#111827] border border-slate-800/90 hover:border-slate-700 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Patrimônio líquido consolidado
              </p>
              <p
                data-nexo-currency="true"
                className={`text-lg font-semibold font-mono-tabular ${
                  netWorth >= 0 ? 'text-blue-400' : 'text-rose-400'
                }`}
              >
                {formatCurrencyBRL(netWorth)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular">
              <span className="text-slate-300">
                Bancos: <strong className="text-emerald-400">{formatCurrencyBRL(walletsBRL)}</strong>
              </span>
              <span className="text-slate-300">
                Investimentos:{' '}
                <strong className="text-sky-400">{formatCurrencyBRL(investmentsTotal)}</strong>
              </span>
              {debtsTotal > 0 && (
                <span className="text-slate-300">
                  Dívidas: <strong className="text-rose-400">-{formatCurrencyBRL(debtsTotal)}</strong>
                </span>
              )}
              <ArrowRight className="w-4 h-4 text-slate-500" />
            </div>
          </button>
        );
      })()}

      {/* Prominent Banks Overview */}
      {(() => {
        const totalBanksBRL = wallets.reduce(
          (s, w) => s + convertToBRLCents(w.balanceCents, w.currency, fxRates),
          0
        );
        return (
          <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Landmark className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-100">
                    Meus Bancos
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {wallets.length > 0 ? (
                      <>
                        {wallets.length} {wallets.length === 1 ? 'banco cadastrado' : 'bancos cadastrados'}
                        {' · '}
                        Saldo total{' '}
                        <span
                          data-nexo-currency="true"
                          className={`font-mono-tabular font-semibold ${
                            totalBanksBRL >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatCurrencyBRL(totalBanksBRL)}
                        </span>
                      </>
                    ) : (
                      'Cadastre seus bancos e contas para acompanhar saldos e movimentações.'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('planning')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {wallets.length > 0 ? 'Gerenciar bancos' : 'Adicionar banco'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {wallets.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {wallets.map((w) => {
                  const brlCents = convertToBRLCents(w.balanceCents, w.currency, fxRates);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onNavigateTab('planning')}
                      className="text-left rounded-lg border border-slate-800 bg-[#0B1120] hover:border-slate-700 px-3.5 py-3 transition-colors cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: w.color }}
                        />
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {w.name}
                        </span>
                      </div>
                      <p
                        data-nexo-currency="true"
                        className={`font-mono-tabular text-base font-semibold ${
                          w.balanceCents >= 0 ? 'text-slate-100' : 'text-rose-400'
                        }`}
                      >
                        {formatCurrencyByCode(w.balanceCents, w.currency || 'BRL')}
                      </p>
                      {w.currency && w.currency !== 'BRL' && (
                        <p className="text-[11px] font-mono-tabular text-slate-400">
                          ≈ {formatCurrencyBRL(brlCents)}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })()}

      {/* First-steps Onboarding Checklist (dismissible, only when incomplete) */}
      {(() => {
        if (onboardingDismissed) return null;
        const hasIncome = transactions.some(
          (t) => !t.isInvoicePayment && !t.isTransfer && t.type === 'income'
        );
        const hasWallet = (wallets?.length ?? 0) > 0;
        const hasCard = cards.length > 0;
        const hasLimit = categories.some(
          (c) => c.type === 'expense' && (c.monthlyLimitCents ?? 0) > 0
        );
        const stepsDone = [hasIncome, hasWallet, hasCard, hasLimit].filter(Boolean).length;
        if (stepsDone === 4) return null;
        const progressPct = Math.round((stepsDone / 4) * 100);
        return (
          <section className="bg-[#111827] border border-blue-500/25 rounded-xl p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Primeiros passos ({stepsDone}/4 concluídos)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Configure estes 4 itens para liberar análises, patrimônio e alertas completos do seu mês.
                </p>
              </div>
              <button
                type="button"
                onClick={dismissOnboarding}
                className="text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Ocultar
              </button>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => onOpenNewTransaction('income')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  hasIncome
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-[#0B1120] border-slate-800 hover:border-blue-500/50 text-slate-200'
                }`}
              >
                <p className="text-xs font-medium">
                  {hasIncome ? '✓ Renda registrada' : '1. Registrar sua renda'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {hasIncome ? 'Base mensal pronta' : 'Ajuda a calcular sobra e cortes'}
                </p>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('planning')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  hasWallet
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-[#0B1120] border-slate-800 hover:border-blue-500/50 text-slate-200'
                }`}
              >
                <p className="text-xs font-medium">
                  {hasWallet ? '✓ Banco criado' : '2. Cadastrar um banco'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {hasWallet ? 'Saldo acompanhado' : 'Acompanhe contas e patrimônio'}
                </p>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('cards')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  hasCard
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-[#0B1120] border-slate-800 hover:border-blue-500/50 text-slate-200'
                }`}
              >
                <p className="text-xs font-medium">
                  {hasCard ? '✓ Cartão cadastrado' : '3. Cadastrar um cartão'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {hasCard ? 'Faturas organizadas' : 'Acompanhe fechamento e parcelas'}
                </p>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('categories')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  hasLimit
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-[#0B1120] border-slate-800 hover:border-blue-500/50 text-slate-200'
                }`}
              >
                <p className="text-xs font-medium">
                  {hasLimit ? '✓ Teto definido' : '4. Definir um teto mensal'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {hasLimit ? 'Alertas ativos' : 'Receba aviso antes de estourar'}
                </p>
              </button>
            </div>
          </section>
        );
      })()}

      {/* 4 Easy-to-Read Main Numbers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-400">
            {analytics.monthResultCents >= 0 ? 'Sobrou no mês' : 'Faltou no mês'}
          </p>
          <p
            className={`font-mono-tabular text-2xl font-semibold ${
              analytics.monthResultCents > 0
                ? 'text-emerald-400'
                : analytics.monthResultCents < 0
                ? 'text-red-400'
                : 'text-slate-100'
            }`}
          >
            {formatCurrencyBRL(analytics.monthResultCents)}
          </p>
          <p className="text-xs text-slate-500">
            {analytics.monthIncomeCents > 0
              ? `${analytics.health.savingsRatePct >= 0 ? 'Guardando' : 'Acima em'} ${Math.abs(
                  analytics.health.savingsRatePct
                ).toFixed(0)}% da renda`
              : 'Entradas menos saídas do mês'}
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-400">Quanto entrou</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-400">
            {formatCurrencyBRL(analytics.monthIncomeCents)}
          </p>
          <SimpleDelta deltaPct={analytics.incomeDeltaPct} />
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-400">Quanto saiu</p>
          <p className="font-mono-tabular text-2xl font-semibold text-red-400">
            {formatCurrencyBRL(analytics.monthExpenseCents)}
          </p>
          <SimpleDelta deltaPct={analytics.expenseDeltaPct} inverse />
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-400">Saldo total na conta</p>
          <p
            className={`font-mono-tabular text-2xl font-semibold ${
              analytics.currentBalanceCents >= 0 ? 'text-slate-50' : 'text-red-400'
            }`}
          >
            {formatCurrencyBRL(analytics.currentBalanceCents)}
          </p>
          <p className="text-xs text-slate-500">Acumulado até hoje</p>
        </div>
      </div>

      {/* Calm View Switcher */}
      <div className="border-b border-slate-800 flex items-center gap-6">
        <button
          type="button"
          onClick={() => setViewMode('simple')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            viewMode === 'simple'
              ? 'border-blue-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Visão simples
        </button>
        <button
          type="button"
          onClick={() => setViewMode('details')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            viewMode === 'details'
              ? 'border-blue-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Gráficos e detalhes
        </button>
      </div>

      {limitFeedback && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            limitFeedback.type === 'ok'
              ? 'bg-emerald-950/40 border-emerald-800/70 text-emerald-200'
              : 'bg-red-950/40 border-red-800/70 text-red-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {limitFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span>{limitFeedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setLimitFeedback(null)}
            className="text-slate-300 hover:text-white whitespace-nowrap shrink-0 underline underline-offset-2"
          >
            Fechar
          </button>
        </div>
      )}

      {viewMode === 'simple' ? (
        <div className="space-y-6">
          {/* Needs Attention (only shown when something actually requires action) */}
          {(topUrgentAlerts.length > 0 ||
            pendingRecurring.length > 0 ||
            recurringFeedback ||
            recurringError) && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-xl px-6 py-4 space-y-1">
              <div className="flex items-center justify-between gap-2 pb-1">
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Precisa da sua atenção
                </h2>
              </div>

              <ul className="divide-y divide-slate-800/70">
                {recurringError && (
                  <li className="py-2.5 text-xs text-red-300">{recurringError}</li>
                )}

                {recurringFeedback && pendingRecurring.length === 0 && (
                  <li className="py-2.5 flex items-center gap-2 text-xs text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{recurringFeedback}</span>
                  </li>
                )}

                {pendingRecurring.length > 0 && (
                  <li className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <CalendarClock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-sm text-slate-100">
                          {pendingRecurring.length}{' '}
                          {pendingRecurring.length === 1
                            ? 'conta fixa falta lançar neste mês'
                            : 'contas fixas faltam lançar neste mês'}
                        </p>
                        {pendingExpenseTotal > 0 && (
                          <p className="text-xs text-slate-400 font-mono-tabular">
                            Total de despesas: {formatCurrencyBRL(pendingExpenseTotal)}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={postingRecurring}
                      onClick={handlePostPendingRecurring}
                      className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap shrink-0"
                    >
                      {postingRecurring ? 'Lançando...' : 'Lançar agora'}
                    </button>
                  </li>
                )}

                {topUrgentAlerts.map((alert) => (
                  <li
                    key={alert.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          alert.severity === 'critical' ? 'text-red-400' : 'text-amber-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm text-slate-100">{alert.title}</p>
                        <p className="text-xs text-slate-400">{alert.detail}</p>
                      </div>
                    </div>
                    {alert.actionTab && alert.actionLabel && (
                      <button
                        type="button"
                        onClick={() => {
                          if (alert.actionSection === 'recurring' && onOpenRecurring) {
                            onOpenRecurring();
                          } else if (alert.actionSection === 'goals' && onOpenGoals) {
                            onOpenGoals();
                          } else if (alert.actionTab) {
                            onNavigateTab(alert.actionTab);
                          }
                        }}
                        className="self-start sm:self-auto inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
                      >
                        {alert.actionLabel}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Core 2-Column Question Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* 1. Para onde foi seu dinheiro */}
            <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-100">
                      Para onde foi seu dinheiro
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Seus maiores gastos em {monthLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('transactions')}
                    className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
                  >
                    Ver gastos
                  </button>
                </div>

                {topCategoriesDisplay.length === 0 ? (
                  <div className="py-10 text-center space-y-2.5">
                    <p className="text-sm text-slate-400">
                      Você ainda não lançou despesas em {monthLabel}.
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenNewTransaction('expense')}
                      className="text-xs font-medium text-blue-400 hover:text-blue-300"
                    >
                      Registrar primeira despesa
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4 pt-1">
                    {topCategoriesDisplay.map((cat) => (
                      <div key={cat.categoryId} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="text-slate-200 truncate">{cat.categoryName}</span>
                          <span className="font-mono-tabular font-medium text-slate-100 whitespace-nowrap shrink-0">
                            {formatCurrencyBRL(cat.totalCents)}{' '}
                            <span className="text-xs font-normal text-slate-400">
                              ({cat.percentage.toFixed(0)}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-[#0B1120] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(100, Math.max(4, cat.percentage))}%`,
                              backgroundColor: cat.color,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {topCategoriesDisplay.length > 0 && (
                <p className="text-xs text-slate-500 pt-3 border-t border-slate-800/70">
                  Total gasto no mês:{' '}
                  <span className="font-mono-tabular font-medium text-slate-200">
                    {formatCurrencyBRL(analytics.monthExpenseCents)}
                  </span>
                </p>
              )}
            </section>

            {/* 2. Onde cortar para economizar */}
            <SpendingAgentPanel
              compact
              diagnostic={spendingDiagnostic}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onNavigateTab={onNavigateTab}
              onOpenRecurring={onOpenRecurring}
              onAskAssistant={handleAsk}
              onShowDetails={() => setViewMode('details')}
              onApplyCategoryLimit={handleApplyCategoryLimit}
            />
          </div>

          {/* Simple Bills Strip (Cartões & Boletos) */}
          {hasBillsSummary && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-xl px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
                <div className="flex items-center gap-2.5">
                  <CreditCardIcon className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="text-slate-400">Cartões em aberto:</span>
                  <span className="font-mono-tabular font-semibold text-slate-100">
                    {formatCurrencyBRL(invoicesSummary.cardsOpenUpToMonthCents)}
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <Receipt className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-slate-400">Boletos em aberto:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      invoicesSummary.boletosOverdueCount > 0 ? 'text-red-400' : 'text-slate-100'
                    }`}
                  >
                    {formatCurrencyBRL(invoicesSummary.boletosOpenUpToMonthCents)}
                  </span>
                  {invoicesSummary.boletosOverdueCount > 0 && (
                    <span className="text-xs text-red-400 font-medium">
                      ({invoicesSummary.boletosOverdueCount}{' '}
                      {invoicesSummary.boletosOverdueCount === 1 ? 'vencido' : 'vencidos'})
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('cards')}
                className="self-start sm:self-auto inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
              >
                Ver Faturas e Boletos
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </section>
          )}

          {/* Duplicate charges & fixed-bill hikes (shown only when there is something to review) */}
          <DuplicateAndHikePanel
            duplicates={detectedDuplicates}
            hikes={detectedHikes}
            onDismissDuplicate={dismissIssueId}
            onDismissHike={dismissIssueId}
            onOpenTransactions={() => onNavigateTab('transactions')}
            onAskAssistant={handleAsk}
          />

          {/* Goal acceleration linked to suggested spending cuts */}
          {goalImpacts.length > 0 && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                    <Flag className="w-4 h-4 text-emerald-400 shrink-0" />
                    Seus cortes aceleram suas metas
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Veja quanto tempo você ganha guardando o que sobra ou cortando gastos extras
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => (onOpenGoals ? onOpenGoals() : onNavigateTab('categories'))}
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
                >
                  Ver metas
                </button>
              </div>

              <ul className="divide-y divide-slate-800/70">
                {goalImpacts.slice(0, 2).map((impact) => {
                  const goal = goals.find((g) => g.id === impact.goalId);
                  if (!goal) return null;
                  return (
                    <li
                      key={impact.goalId}
                      className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium text-slate-100 truncate">
                          {impact.goalTitle}{' '}
                          <span className="font-mono-tabular text-xs font-normal text-slate-400">
                            ({impact.currentPct.toFixed(0)}%)
                          </span>
                        </p>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {impact.summaryText}
                        </p>
                      </div>

                      {impact.suggestedSurplusCents > 0 && (
                        <button
                          type="button"
                          disabled={contributingGoalId === goal.id}
                          onClick={() =>
                            handleDashboardContribute(goal, impact.suggestedSurplusCents)
                          }
                          className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap shrink-0"
                        >
                          {contributingGoalId === goal.id
                            ? 'Guardando...'
                            : `Guardar sobra (${formatCurrencyBRL(impact.suggestedSurplusCents)})`}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Compact Recent Transactions */}
          <section className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800/80 flex items-center justify-between gap-4">
              <h2 className="font-display text-base font-semibold text-slate-100">
                Últimos lançamentos
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('transactions')}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
              >
                Ver todos
              </button>
            </div>

            {analytics.recentTransactions.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm text-slate-400">
                  Você ainda não tem lançamentos cadastrados.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenNewTransaction('income')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Fazer primeiro lançamento
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <tbody className="divide-y divide-slate-800/60 text-sm">
                    {analytics.recentTransactions.slice(0, 5).map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-6">
                          <p className="font-medium text-slate-200">{tx.description}</p>
                          <p className="text-xs text-slate-500">
                            {tx.isInvoicePayment ? 'Pagamento de fatura' : tx.categoryName} ·{' '}
                            <span className="font-mono-tabular">{formatDateBR(tx.date)}</span>
                          </p>
                        </td>
                        <td
                          className={`py-3 px-6 font-mono-tabular text-right font-medium whitespace-nowrap ${
                            tx.isInvoicePayment
                              ? 'text-slate-300'
                              : tx.type === 'income'
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }`}
                        >
                          {tx.isInvoicePayment ? '' : tx.type === 'income' ? '+ ' : '- '}
                          {formatCurrencyBRL(tx.amountCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Monthly Closing Checklist */}
          <MonthlyClosingChecklist
            monthLabel={monthLabel}
            items={closingChecklist.items}
            doneCount={closingChecklist.doneCount}
            totalCount={closingChecklist.totalCount}
            progressPct={closingChecklist.progressPct}
            onToggleManual={toggleClosingManual}
            onItemAction={handleChecklistAction}
            postingRecurring={postingRecurring}
          />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Full Agent Diagnostic (50/30/20 + all recommendations + repeated purchases) */}
          <SpendingAgentPanel
            diagnostic={spendingDiagnostic}
            selectedMonth={selectedMonth}
            selectedYear={selectedYear}
            onNavigateTab={onNavigateTab}
            onOpenRecurring={onOpenRecurring}
            onAskAssistant={handleAsk}
            onApplyCategoryLimit={handleApplyCategoryLimit}
          />

          {/* Previsão de Fechamento do Mês */}
          <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-indigo-400" />
                  Como o mês deve fechar
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Soma o que já aconteceu com suas contas fixas pendentes
                </p>
              </div>
              {forecast.futureCardInstallments3MonthsCents > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('cards')}
                  className="self-start sm:self-auto inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                >
                  <CreditCardIcon className="w-3.5 h-3.5 text-blue-400" />
                  Parcelas nos próximos 3 meses:{' '}
                  <span className="font-mono-tabular font-semibold text-amber-300">
                    {formatCurrencyBRL(forecast.futureCardInstallments3MonthsCents)}
                  </span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-800/80">
              <div className="space-y-1">
                <span className="text-xs text-slate-400">Entradas previstas</span>
                <p className="font-mono-tabular text-lg font-semibold text-emerald-400">
                  {formatCurrencyBRL(forecast.projectedIncomeCents)}
                </p>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-400">Saídas previstas</span>
                <p className="font-mono-tabular text-lg font-semibold text-red-400">
                  {formatCurrencyBRL(forecast.projectedExpenseCents)}
                </p>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-400">Resultado previsto</span>
                <p
                  className={`font-mono-tabular text-lg font-semibold ${
                    forecast.projectedResultCents >= 0 ? 'text-blue-400' : 'text-red-400'
                  }`}
                >
                  {formatCurrencyBRL(forecast.projectedResultCents)}
                </p>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-400">Saldo final previsto</span>
                <p
                  className={`font-mono-tabular text-lg font-semibold ${
                    forecast.projectedEndBalanceCents >= 0 ? 'text-slate-100' : 'text-red-400'
                  }`}
                >
                  {formatCurrencyBRL(forecast.projectedEndBalanceCents)}
                </p>
              </div>
            </div>
          </section>

          {/* 6-Month Future Commitments Calendar + "Cabe essa parcela?" Simulator */}
          <FutureCommitmentsPanel calendar={futureCalendar} />

          {/* Duplicate Charges & Fixed Bill Hikes Detector */}
          <DuplicateAndHikePanel
            showWhenEmpty
            duplicates={detectedDuplicates}
            hikes={detectedHikes}
            onDismissDuplicate={dismissIssueId}
            onDismissHike={dismissIssueId}
            onOpenTransactions={() => onNavigateTab('transactions')}
            onAskAssistant={handleAsk}
          />

          {/* 6-Month Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="min-w-0 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  Entradas e saídas (6 meses)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">Compare mês a mês o que entrou e saiu</p>
              </div>
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
                  <BarChart data={analytics.monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748B" fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis
                      stroke="#64748B"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `R$ ${Math.round(Number(v) / 100)}`}
                    />
                    <Tooltip content={<ChartTooltipBRL />} />
                    <Bar dataKey="incomeCents" name="Entrou" fill="#16A34A" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="expenseCents" name="Saiu" fill="#EF4444" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="min-w-0 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  Evolução do seu saldo
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">Saldo acumulado nos últimos 6 meses</p>
              </div>
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
                  <AreaChart data={analytics.monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="nexoBalanceGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748B" fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis
                      stroke="#64748B"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `R$ ${Math.round(Number(v) / 100)}`}
                    />
                    <Tooltip content={<ChartTooltipBRL />} />
                    <Area
                      type="monotone"
                      dataKey="accumulatedBalanceCents"
                      name="Saldo"
                      stroke="#3B82F6"
                      strokeWidth={2}
                      fill="url(#nexoBalanceGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Faturas e Boletos (Detailed) */}
          {hasBillsSummary && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-amber-400" />
                  Faturas e boletos ({monthLabel})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab('cards')}
                  className="self-start sm:self-auto text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
                >
                  Abrir Faturas
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-800/80">
                <div className="space-y-1">
                  <span className="text-xs text-slate-400">Cartões no mês</span>
                  <p className="font-mono-tabular text-lg font-semibold text-slate-100">
                    {formatCurrencyBRL(invoicesSummary.cardsMonthSpendCents)}
                  </p>
                  <span className="text-[11px] text-slate-500 font-mono-tabular">
                    Em aberto: {formatCurrencyBRL(invoicesSummary.cardsOpenUpToMonthCents)}
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-slate-400">Boletos no mês</span>
                  <p className="font-mono-tabular text-lg font-semibold text-slate-100">
                    {formatCurrencyBRL(invoicesSummary.boletosMonthTotalCents)}
                  </p>
                  <span className="text-[11px] text-slate-500 font-mono-tabular">
                    Em aberto: {formatCurrencyBRL(invoicesSummary.boletosOpenUpToMonthCents)}
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-slate-400">Pagos no mês</span>
                  <p className="font-mono-tabular text-lg font-semibold text-emerald-400">
                    {formatCurrencyBRL(invoicesSummary.totalMonthPaidCents)}
                  </p>
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-slate-400">Total em aberto</span>
                  <p
                    className={`font-mono-tabular text-lg font-semibold ${
                      invoicesSummary.boletosOverdueCount > 0
                        ? 'text-red-400'
                        : invoicesSummary.totalOpenUpToMonthCents > 0
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                    }`}
                  >
                    {formatCurrencyBRL(invoicesSummary.totalOpenUpToMonthCents)}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Limites de gasto (Orçamentos) & Metas */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Target className="w-4 h-4 text-blue-400" />
                  Limites por categoria
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab('categories')}
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
                >
                  Configurar
                </button>
              </div>

              {categoryBudgets.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  Defina um limite mensal para suas categorias em Categorias para acompanhar aqui.
                </p>
              ) : (
                <div className="space-y-4 pt-1">
                  {categoryBudgets.map((item) => {
                    const barColor =
                      item.status === 'exceeded'
                        ? 'bg-red-500'
                        : item.status === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500';
                    return (
                      <div key={item.categoryId} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-200 truncate">
                            {item.categoryName}
                          </span>
                          <span className="font-mono-tabular text-slate-300 shrink-0">
                            {formatCurrencyBRL(item.spentCents)} /{' '}
                            {formatCurrencyBRL(item.limitCents)}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-[#0B1120] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${barColor}`}
                            style={{ width: `${Math.min(100, Math.max(0, item.percentage))}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Flag className="w-4 h-4 text-emerald-400" />
                  Metas e reservas
                </h2>
                <button
                  type="button"
                  onClick={() => (onOpenGoals ? onOpenGoals() : onNavigateTab('categories'))}
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
                >
                  {goals.length > 0 ? 'Gerenciar' : 'Criar meta'}
                </button>
              </div>

              {goals.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  Crie metas como Reserva de Emergência ou Viagem para acompanhar seu progresso.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {goals.slice(0, 4).map((goal) => {
                    const pct =
                      goal.targetCents > 0
                        ? Math.min(100, Math.round((goal.currentCents / goal.targetCents) * 1000) / 10)
                        : 0;
                    const done = goal.status === 'completed' || goal.currentCents >= goal.targetCents;
                    const impact = goalImpactById.get(goal.id);
                    return (
                      <li key={goal.id} className="py-3 first:pt-1 last:pb-0 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-100 truncate">
                              {goal.title}
                            </p>
                            <p className="text-xs text-slate-400 font-mono-tabular">
                              {formatCurrencyBRL(goal.currentCents)} de{' '}
                              {formatCurrencyBRL(goal.targetCents)} ({pct.toFixed(0)}%)
                            </p>
                          </div>
                          {!done ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {impact && impact.suggestedSurplusCents > 0 && (
                                <button
                                  type="button"
                                  disabled={contributingGoalId === goal.id}
                                  onClick={() =>
                                    handleDashboardContribute(goal, impact.suggestedSurplusCents)
                                  }
                                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] font-medium text-white whitespace-nowrap"
                                >
                                  {contributingGoalId === goal.id
                                    ? '...'
                                    : `Sobra (${formatCurrencyBRL(impact.suggestedSurplusCents)})`}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={contributingGoalId === goal.id}
                                onClick={() => handleDashboardContribute(goal, 10000)}
                                className="px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-[11px] font-medium text-emerald-300 whitespace-nowrap"
                              >
                                {contributingGoalId === goal.id ? '...' : '+ R$ 100'}
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs font-medium text-emerald-400 shrink-0">
                              Concluída
                            </span>
                          )}
                        </div>
                        <div className="w-full h-2 bg-[#0B1120] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              done ? 'bg-emerald-500' : 'bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {!done && impact && (
                          <p className="text-[11px] text-slate-500 leading-relaxed">
                            {impact.summaryText}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
