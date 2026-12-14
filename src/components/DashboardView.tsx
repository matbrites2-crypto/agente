import React, { useMemo } from 'react';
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
  ArrowDownRight,
  ArrowUpRight,
  Plus,
  Scale,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { computeDashboardAnalytics } from '../lib/analytics';
import {
  formatCurrencyBRL,
  formatDateBR,
  getCurrentMonthYearSaoPaulo,
  getFullMonthLabel,
  MONTH_NAMES_PT,
} from '../lib/formatters';
import { AppTab, Category, Transaction } from '../types/finance';

interface DashboardViewProps {
  transactions: Transaction[];
  categories: Category[];
  loading: boolean;
  selectedMonth: number;
  selectedYear: number;
  onChangeMonth: (month: number) => void;
  onChangeYear: (year: number) => void;
  onOpenNewTransaction: (defaultType?: 'income' | 'expense') => void;
  onNavigateTab: (tab: AppTab) => void;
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
  transactions,
  categories,
  loading,
  selectedMonth,
  selectedYear,
  onChangeMonth,
  onChangeYear,
  onOpenNewTransaction,
  onNavigateTab,
}: DashboardViewProps) {
  const analytics = useMemo(
    () => computeDashboardAnalytics(transactions, categories, selectedMonth, selectedYear),
    [transactions, categories, selectedMonth, selectedYear]
  );

  const availableYears = useMemo(() => {
    const years = new Set<number>([selectedYear, getCurrentMonthYearSaoPaulo().year]);
    for (const tx of transactions) {
      const y = Number(tx.date.slice(0, 4));
      if (Number.isFinite(y) && y > 2000) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [transactions, selectedYear]);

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

      {/* Charts Row 1: Receitas x Despesas & Despesas por Categoria */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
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

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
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
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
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
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Evolução do Saldo Acumulado
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Trajetória patrimonial ao longo dos últimos 6 meses
            </p>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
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
                      {tx.type === 'income' ? 'Receita' : 'Despesa'} · {tx.categoryName}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs text-slate-400">
                      {formatDateBR(tx.date)}
                    </td>
                    <td
                      className={`py-3 px-6 font-mono-tabular text-right font-medium ${
                        tx.type === 'income' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : '-'} {formatCurrencyBRL(tx.amountCents)}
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
