import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  CalendarClock,
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Flag,
  Info,
  Plus,
  Receipt,
  Scale,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  computeCategoryBudgets,
  computeDashboardAnalytics,
  computeFinancialAlerts,
  computeInvoicesAndBoletosSummary,
  computeMonthForecast,
} from '../lib/analytics';
import {
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
  getCurrentMonthYearSaoPaulo,
  getFullMonthLabel,
  MONTH_NAMES_PT,
} from '../lib/formatters';
import { contributeToGoal, postRecurringTransactionsBatch } from '../services/firestoreService';
import {
  AppTab,
  Category,
  CreditCard,
  FinancialGoal,
  RecurringTransaction,
  Transaction,
} from '../types/finance';

interface DashboardViewProps {
  uid: string;
  transactions: Transaction[];
  categories: Category[];
  cards?: CreditCard[];
  goals?: FinancialGoal[];
  recurringTransactions?: RecurringTransaction[];
  loading: boolean;
  selectedMonth: number;
  selectedYear: number;
  onChangeMonth: (month: number) => void;
  onChangeYear: (year: number) => void;
  onOpenNewTransaction: (defaultType?: 'income' | 'expense') => void;
  onNavigateTab: (tab: AppTab) => void;
  onOpenRecurring?: () => void;
  onOpenGoals?: () => void;
}

function DeltaLabel({
  deltaPct,
  inverseSemantic = false,
}: {
  deltaPct: number | null;
  inverseSemantic?: boolean;
}) {
  if (deltaPct === null) {
    return <span className="text-xs text-slate-500">Sem base no mês anterior</span>;
  }
  const isPositive = deltaPct >= 0;
  const good = inverseSemantic ? !isPositive : isPositive;
  const formatted = `${isPositive ? '+' : ''}${deltaPct.toFixed(1).replace('.', ',')}% vs. mês anterior`;

  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium font-mono-tabular ${
        deltaPct === 0 ? 'text-slate-400' : good ? 'text-emerald-400' : 'text-red-400'
      }`}
    >
      {deltaPct !== 0 &&
        (isPositive ? (
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
        ))}
      {formatted}
    </span>
  );
}

function ChartTooltipBRL({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2.5 text-xs space-y-1.5 shadow-xl">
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
  goals = [],
  recurringTransactions = [],
  loading,
  selectedMonth,
  selectedYear,
  onChangeMonth,
  onChangeYear,
  onOpenNewTransaction,
  onNavigateTab,
  onOpenRecurring,
  onOpenGoals,
}: DashboardViewProps) {
  const [postingRecurring, setPostingRecurring] = useState(false);
  const [recurringFeedback, setRecurringFeedback] = useState<string | null>(null);
  const [recurringError, setRecurringError] = useState<string | null>(null);
  const [contributingGoalId, setContributingGoalId] = useState<string | null>(null);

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

  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
  const pendingRecurring = useMemo(
    () =>
      recurringTransactions.filter((r) => r.active && r.lastGeneratedMonth !== currentMonthKey),
    [recurringTransactions, currentMonthKey]
  );

  const pendingTotals = useMemo(() => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const r of pendingRecurring) {
      if (r.type === 'income') incomeCents += r.amountCents;
      else expenseCents += r.amountCents;
    }
    return { incomeCents, expenseCents };
  }, [pendingRecurring]);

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
          count === 1 ? 'lançamento recorrente registrado' : 'lançamentos recorrentes registrados'
        } em ${getFullMonthLabel(currentPeriod.year, currentPeriod.month)}.`
      );
    } catch (err) {
      setRecurringError(
        formatUserErrorMessage(err, 'Não foi possível lançar as recorrências pendentes.')
      );
    } finally {
      setPostingRecurring(false);
    }
  };

  const handleDashboardContribute = async (goal: FinancialGoal) => {
    if (contributingGoalId) return;
    setContributingGoalId(goal.id);
    try {
      await contributeToGoal(uid, goal, 10000);
    } catch (err) {
      console.error('Erro ao registrar aporte rápido:', err);
    } finally {
      setContributingGoalId(null);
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

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-64 bg-slate-800/60 rounded-lg animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-80 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
          <div className="h-80 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Period Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Visão Geral Financeira
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Indicadores consolidados para {getFullMonthLabel(selectedYear, selectedMonth)}
          </p>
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
            Nova movimentação
          </button>
        </div>
      </div>

      {/* 4 Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">Saldo atual acumulado</span>
            <Wallet className="w-4 h-4 text-blue-400 shrink-0" />
          </div>
          <p
            className={`font-mono-tabular text-2xl font-semibold ${
              analytics.currentBalanceCents >= 0 ? 'text-slate-50' : 'text-red-400'
            }`}
          >
            {formatCurrencyBRL(analytics.currentBalanceCents)}
          </p>
          <span className="text-xs text-slate-500">Total histórico de receitas menos despesas</span>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">Receitas do mês</span>
            <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
          </div>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-400">
            {formatCurrencyBRL(analytics.monthIncomeCents)}
          </p>
          <DeltaLabel deltaPct={analytics.incomeDeltaPct} />
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">Despesas do mês</span>
            <TrendingDown className="w-4 h-4 text-red-400 shrink-0" />
          </div>
          <p className="font-mono-tabular text-2xl font-semibold text-red-400">
            {formatCurrencyBRL(analytics.monthExpenseCents)}
          </p>
          <DeltaLabel deltaPct={analytics.expenseDeltaPct} inverseSemantic />
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">Resultado mensal</span>
            <Scale className="w-4 h-4 text-indigo-400 shrink-0" />
          </div>
          <p
            className={`font-mono-tabular text-2xl font-semibold ${
              analytics.monthResultCents >= 0 ? 'text-blue-400' : 'text-red-400'
            }`}
          >
            {formatCurrencyBRL(analytics.monthResultCents)}
          </p>
          <DeltaLabel deltaPct={analytics.resultDeltaPct} />
        </div>
      </div>

      {/* Proactive Financial Alerts */}
      {alerts.length > 0 && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-400" />
              Alertas e Pontos de Atenção
            </h2>
            <span className="text-xs font-mono-tabular text-slate-400">
              {alerts.length} {alerts.length === 1 ? 'alerta ativo' : 'alertas ativos'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {alerts.map((alert) => {
              const borderClass =
                alert.severity === 'critical'
                  ? 'border-red-500/35 bg-red-500/5'
                  : alert.severity === 'warning'
                  ? 'border-amber-500/35 bg-amber-500/5'
                  : 'border-blue-500/30 bg-blue-500/5';
              const iconEl =
                alert.severity === 'critical' ? (
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                ) : alert.severity === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                );

              return (
                <div
                  key={alert.id}
                  className={`rounded-lg border p-3.5 flex items-start justify-between gap-3 ${borderClass}`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {iconEl}
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-slate-100">{alert.title}</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{alert.detail}</p>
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
                      className="text-[11px] font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0 pt-0.5"
                    >
                      {alert.actionLabel}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pending Recurring Transactions Action Strip */}
      {(pendingRecurring.length > 0 || recurringFeedback || recurringError) && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          {recurringError ? (
            <p className="text-xs text-red-300">{recurringError}</p>
          ) : recurringFeedback && pendingRecurring.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{recurringFeedback}</span>
            </div>
          ) : (
            <div className="flex items-start gap-3 min-w-0">
              <CalendarClock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-semibold text-slate-100">
                  {pendingRecurring.length}{' '}
                  {pendingRecurring.length === 1
                    ? 'recorrência pendente para'
                    : 'recorrências pendentes para'}{' '}
                  {getFullMonthLabel(currentPeriod.year, currentPeriod.month)}
                </p>
                <p className="text-xs text-slate-400">
                  {pendingTotals.incomeCents > 0 && (
                    <>
                      Receitas previstas:{' '}
                      <span className="font-mono-tabular text-emerald-400">
                        {formatCurrencyBRL(pendingTotals.incomeCents)}
                      </span>
                      {pendingTotals.expenseCents > 0 ? ' · ' : ''}
                    </>
                  )}
                  {pendingTotals.expenseCents > 0 && (
                    <>
                      Despesas fixas:{' '}
                      <span className="font-mono-tabular text-red-400">
                        {formatCurrencyBRL(pendingTotals.expenseCents)}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => (onOpenRecurring ? onOpenRecurring() : onNavigateTab('transactions'))}
              className="text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
            >
              Gerenciar recorrentes
            </button>
            {pendingRecurring.length > 0 && (
              <button
                type="button"
                disabled={postingRecurring}
                onClick={handlePostPendingRecurring}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                {postingRecurring
                  ? 'Lançando...'
                  : `Lançar pendências (${pendingRecurring.length})`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Previsão de Fechamento do Mês */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-indigo-400" />
              Previsão de Fechamento ({getFullMonthLabel(selectedYear, selectedMonth)})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Combina lançamentos realizados, parcelas já agendadas e recorrências ativas pendentes
            </p>
          </div>
          {forecast.futureCardInstallments3MonthsCents > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('cards')}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              <CreditCardIcon className="w-3.5 h-3.5 text-blue-400" />
              Parcelas próximos 3 meses:{' '}
              <span className="font-mono-tabular font-semibold text-amber-300">
                {formatCurrencyBRL(forecast.futureCardInstallments3MonthsCents)}
              </span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-800/80">
          <div className="space-y-1">
            <span className="text-xs text-slate-400">Receita projetada</span>
            <p className="font-mono-tabular text-lg font-semibold text-emerald-400">
              {formatCurrencyBRL(forecast.projectedIncomeCents)}
            </p>
            <span className="text-[11px] text-slate-500">
              {forecast.pendingRecurringIncomeCents > 0
                ? `+ ${formatCurrencyBRL(forecast.pendingRecurringIncomeCents)} recorrente`
                : 'Tudo lançado'}
            </span>
          </div>

          <div className="space-y-1">
            <span className="text-xs text-slate-400">Despesa projetada</span>
            <p className="font-mono-tabular text-lg font-semibold text-red-400">
              {formatCurrencyBRL(forecast.projectedExpenseCents)}
            </p>
            <span className="text-[11px] text-slate-500">
              {forecast.pendingRecurringExpenseCents > 0
                ? `+ ${formatCurrencyBRL(forecast.pendingRecurringExpenseCents)} recorrente`
                : 'Sem pendências fixas'}
            </span>
          </div>

          <div className="space-y-1">
            <span className="text-xs text-slate-400">Resultado projetado no mês</span>
            <p
              className={`font-mono-tabular text-lg font-semibold ${
                forecast.projectedResultCents >= 0 ? 'text-blue-400' : 'text-red-400'
              }`}
            >
              {formatCurrencyBRL(forecast.projectedResultCents)}
            </p>
            <span className="text-[11px] text-slate-500">Receitas menos despesas previstas</span>
          </div>

          <div className="space-y-1">
            <span className="text-xs text-slate-400">Saldo projetado fim do mês</span>
            <p
              className={`font-mono-tabular text-lg font-semibold ${
                forecast.projectedEndBalanceCents >= 0 ? 'text-slate-100' : 'text-red-400'
              }`}
            >
              {formatCurrencyBRL(forecast.projectedEndBalanceCents)}
            </p>
            <span className="text-[11px] text-slate-500">Caixa acumulado ao encerrar o mês</span>
          </div>
        </div>
      </div>

      {/* Resumo de Faturas e Boletos */}
      {(invoicesSummary.totalMonthInvoicesCents > 0 ||
        invoicesSummary.totalOpenUpToMonthCents > 0 ||
        invoicesSummary.boletosOverdueCount > 0 ||
        invoicesSummary.boletosDueSoonCount > 0) && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                <Receipt className="w-4 h-4 text-amber-400" />
                Faturas e Boletos ({getFullMonthLabel(selectedYear, selectedMonth)})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Visão consolidada de cartões e boletos pagos vs. em aberto
              </p>
            </div>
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
              <span className="text-xs text-slate-400">Pagos / conciliados no mês</span>
              <p className="font-mono-tabular text-lg font-semibold text-emerald-400">
                {formatCurrencyBRL(invoicesSummary.totalMonthPaidCents)}
              </p>
              <span className="text-[11px] text-slate-500 font-mono-tabular">
                Cartões: {formatCurrencyBRL(invoicesSummary.cardsMonthPaidCents)} · Boletos:{' '}
                {formatCurrencyBRL(invoicesSummary.boletosMonthPaidCents)}
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-xs text-slate-400">Total em aberto até o mês</span>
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
              <span className="text-[11px] font-mono-tabular text-slate-500">
                {invoicesSummary.boletosOverdueCount > 0 ? (
                  <span className="text-red-400 font-medium">
                    {invoicesSummary.boletosOverdueCount}{' '}
                    {invoicesSummary.boletosOverdueCount === 1
                      ? 'boleto vencido'
                      : 'boletos vencidos'}
                  </span>
                ) : invoicesSummary.boletosDueSoonCount > 0 ? (
                  <span className="text-amber-300 font-medium">
                    {invoicesSummary.boletosDueSoonCount}{' '}
                    {invoicesSummary.boletosDueSoonCount === 1
                      ? 'boleto vence em até 5d'
                      : 'boletos vencem em até 5d'}
                  </span>
                ) : invoicesSummary.totalOpenUpToMonthCents === 0 ? (
                  'Tudo em dia'
                ) : (
                  `${invoicesSummary.boletosOpenCount} ${
                    invoicesSummary.boletosOpenCount === 1
                      ? 'boleto pendente'
                      : 'boletos pendentes'
                  }`
                )}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Charts Row 1: Receitas x Despesas & Despesas por Categoria */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 min-w-0 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Receitas e Despesas (6 meses)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Comparativo mensal de entradas e saídas em R$
              </p>
            </div>
          </div>

          <div className="h-72 w-full min-w-0">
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
                <Bar dataKey="incomeCents" name="Receitas" fill="#16A34A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenseCents" name="Despesas" fill="#EF4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Despesas por Categoria
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Distribuição dos gastos em {getFullMonthLabel(selectedYear, selectedMonth)}
            </p>
          </div>

          {analytics.expensesByCategory.length === 0 ? (
            <div className="h-72 flex flex-col items-center justify-center text-center px-4">
              <p className="text-sm text-slate-400">
                Nenhuma despesa registrada neste período.
              </p>
              <button
                type="button"
                onClick={() => onOpenNewTransaction('expense')}
                className="mt-3 text-xs font-medium text-blue-400 hover:text-blue-300"
              >
                Registrar primeira despesa
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                  <PieChart>
                    <Pie
                      data={analytics.expensesByCategory}
                      dataKey="totalCents"
                      nameKey="categoryName"
                      innerRadius={52}
                      outerRadius={80}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {analytics.expensesByCategory.map((item) => (
                        <Cell key={item.categoryId} fill={item.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltipBRL />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {analytics.expensesByCategory.map((item) => (
                  <div key={item.categoryId} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="text-slate-300 truncate">{item.categoryName}</span>
                    </div>
                    <span className="font-mono-tabular text-slate-200 shrink-0">
                      {item.percentage.toFixed(0)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Charts Row 2: Evolução do Saldo & Resumo da Saúde Financeira */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 min-w-0 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Evolução do Saldo Acumulado
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Trajetória patrimonial ao longo dos últimos 6 meses
            </p>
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
                  name="Saldo acumulado"
                  stroke="#3B82F6"
                  strokeWidth={2}
                  fill="url(#nexoBalanceGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Saúde Financeira */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-100">
                Resumo da Saúde Financeira
              </h2>
              <span
                className={`text-xs font-semibold ${
                  analytics.health.status === 'Saudável'
                    ? 'text-emerald-400'
                    : analytics.health.status === 'Atenção'
                    ? 'text-amber-400'
                    : analytics.health.status === 'Crítico'
                    ? 'text-red-400'
                    : 'text-slate-400'
                }`}
              >
                {analytics.health.status}
              </span>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">
              {analytics.health.summaryText}
            </p>
          </div>

          <div className="space-y-4 pt-4 border-t border-slate-800/80">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-400">Taxa de poupança mensal</span>
              <span className="font-mono-tabular font-semibold text-slate-100">
                {analytics.health.savingsRatePct.toFixed(1).replace('.', ',')}%
              </span>
            </div>

            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-400">Comprometimento da renda</span>
              <span className="font-mono-tabular font-semibold text-slate-100">
                {analytics.health.commitmentPct.toFixed(1).replace('.', ',')}%
              </span>
            </div>

            <div className="w-full h-2 bg-[#0B1120] rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  analytics.health.commitmentPct <= 75
                    ? 'bg-emerald-500'
                    : analytics.health.commitmentPct <= 95
                    ? 'bg-amber-500'
                    : 'bg-red-500'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, analytics.health.commitmentPct))}%` }}
              />
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('assistant')}
              className="w-full py-2.5 px-4 rounded-lg border border-indigo-500/40 bg-indigo-600/10 hover:bg-indigo-600/20 text-xs font-medium text-indigo-300 transition-colors"
            >
              Consultar Assistente IA sobre como economizar
            </button>
          </div>
        </div>
      </div>

      {/* Orçamentos Mensais por Categoria */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <Target className="w-4 h-4 text-blue-400" />
              Orçamentos por Categoria
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Acompanhamento dos tetos mensais em {getFullMonthLabel(selectedYear, selectedMonth)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('categories')}
            className="self-start sm:self-auto text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
          >
            Configurar tetos em Categorias
          </button>
        </div>

        {categoryBudgets.length === 0 ? (
          <div className="py-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              Você ainda não definiu limites mensais para suas categorias de despesa. Defina tetos
              como Alimentação, Transporte ou Lazer para acompanhar os gastos aqui.
            </p>
            <button
              type="button"
              onClick={() => onNavigateTab('categories')}
              className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              Definir orçamentos
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 pt-2 border-t border-slate-800/80">
            {categoryBudgets.map((item) => {
              const barWidth = Math.min(100, Math.max(0, item.percentage));
              const barColor =
                item.status === 'exceeded'
                  ? 'bg-red-500'
                  : item.status === 'warning'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500';
              const statusText =
                item.status === 'exceeded'
                  ? `Excedido em ${formatCurrencyBRL(Math.abs(item.remainingCents))}`
                  : item.status === 'warning'
                  ? `Próximo do limite · restam ${formatCurrencyBRL(item.remainingCents)}`
                  : `Dentro do limite · restam ${formatCurrencyBRL(item.remainingCents)}`;
              const statusColor =
                item.status === 'exceeded'
                  ? 'text-red-400'
                  : item.status === 'warning'
                  ? 'text-amber-400'
                  : 'text-emerald-400';

              return (
                <div key={item.categoryId} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-medium text-slate-200 truncate">
                        {item.categoryName}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-slate-300 shrink-0">
                      {formatCurrencyBRL(item.spentCents)} / {formatCurrencyBRL(item.limitCents)}
                    </span>
                  </div>

                  <div className="w-full h-2 bg-[#0B1120] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className={`font-medium ${statusColor}`}>{statusText}</span>
                    <span className="font-mono-tabular text-slate-400">
                      {item.percentage.toFixed(0)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Metas Financeiras e Reserva de Emergência */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <Flag className="w-4 h-4 text-emerald-400" />
              Metas Financeiras e Reservas
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Progresso dos seus objetivos de curto, médio e longo prazo
            </p>
          </div>
          <button
            type="button"
            onClick={() => (onOpenGoals ? onOpenGoals() : onNavigateTab('categories'))}
            className="self-start sm:self-auto text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
          >
            {goals.length > 0 ? 'Gerenciar metas' : 'Criar primeira meta'}
          </button>
        </div>

        {goals.length === 0 ? (
          <div className="py-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              Crie metas como Reserva de Emergência, Viagem ou Quitação de Dívida para acompanhar seus aportes mensais.
            </p>
            <button
              type="button"
              onClick={() => (onOpenGoals ? onOpenGoals() : onNavigateTab('categories'))}
              className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              Nova meta
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
            {goals.slice(0, 4).map((goal) => {
              const pct =
                goal.targetCents > 0
                  ? Math.min(100, Math.round((goal.currentCents / goal.targetCents) * 1000) / 10)
                  : 0;
              const remaining = Math.max(0, goal.targetCents - goal.currentCents);
              const done = goal.status === 'completed' || remaining === 0;

              return (
                <div
                  key={goal.id}
                  className="bg-[#0B1120] border border-slate-800/80 rounded-lg p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">{goal.title}</p>
                      <p className="text-[11px] text-slate-400 font-mono-tabular">
                        {formatCurrencyBRL(goal.currentCents)} de {formatCurrencyBRL(goal.targetCents)}
                      </p>
                    </div>
                    {!done ? (
                      <button
                        type="button"
                        disabled={contributingGoalId === goal.id}
                        onClick={() => handleDashboardContribute(goal)}
                        className="px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0"
                      >
                        {contributingGoalId === goal.id ? '...' : '+ R$ 100'}
                      </button>
                    ) : (
                      <span className="text-[11px] font-medium text-emerald-400 whitespace-nowrap shrink-0">
                        Concluída
                      </span>
                    )}
                  </div>

                  <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        done ? 'bg-emerald-500' : 'bg-blue-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {done
                        ? 'Objetivo alcançado'
                        : `Faltam ${formatCurrencyBRL(remaining)}`}
                    </span>
                    <span className="font-mono-tabular text-slate-200">{pct.toFixed(0)}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Últimas Movimentações */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Últimas Movimentações
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Lançamentos recentes da sua conta
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('transactions')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
          >
            Ver histórico completo
          </button>
        </div>

        {analytics.recentTransactions.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-400">
              Você ainda não possui movimentações cadastradas.
            </p>
            <button
              type="button"
              onClick={() => onOpenNewTransaction('income')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
            >
              <Plus className="w-4 h-4" />
              Registrar primeira movimentação
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 px-6 font-medium">Descrição</th>
                  <th className="py-3 px-4 font-medium">Categoria</th>
                  <th className="py-3 px-4 font-medium">Data</th>
                  <th className="py-3 px-6 font-medium text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {analytics.recentTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-6 font-medium text-slate-200">{tx.description}</td>
                    <td className="py-3 px-4 text-slate-400 text-xs">
                      {tx.isInvoicePayment
                        ? `Conciliação · ${tx.categoryName}`
                        : `${tx.type === 'income' ? 'Receita' : 'Despesa'} · ${tx.categoryName}`}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs text-slate-400">
                      {formatDateBR(tx.date)}
                    </td>
                    <td
                      className={`py-3 px-6 font-mono-tabular text-right font-medium ${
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
      </div>
    </div>
  );
}
