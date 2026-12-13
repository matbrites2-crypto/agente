import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { computeDashboardAnalytics } from '../lib/analytics';
import { exportReportToExcel, exportReportToPDF } from '../lib/exportReports';
import {
  formatCurrencyBRL,
  formatDateBR,
  getCurrentMonthYearSaoPaulo,
  getTodaySaoPauloISO,
} from '../lib/formatters';
import { Category, CategorySummaryItem, Transaction } from '../types/finance';

interface ReportsViewProps {
  transactions: Transaction[];
  categories: Category[];
  userName: string;
}

type PeriodPreset = 'this_month' | 'last_month' | 'last_3_months' | 'this_year' | 'custom';

function getMonthRangeISO(year: number, month: number): { start: string; end: string } {
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(year, month, 0).getDate();
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function ReportsView({ transactions, categories, userName }: ReportsViewProps) {
  const current = getCurrentMonthYearSaoPaulo();
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [customStart, setCustomStart] = useState(`${current.year}-01-01`);
  const [customEnd, setCustomEnd] = useState(getTodaySaoPauloISO());

  const { startDate, endDate, periodLabel } = useMemo(() => {
    if (preset === 'this_month') {
      const r = getMonthRangeISO(current.year, current.month);
      return {
        startDate: r.start,
        endDate: r.end,
        periodLabel: `Mês Atual (${String(current.month).padStart(2, '0')}/${current.year})`,
      };
    }
    if (preset === 'last_month') {
      const lm = current.month === 1 ? 12 : current.month - 1;
      const ly = current.month === 1 ? current.year - 1 : current.year;
      const r = getMonthRangeISO(ly, lm);
      return {
        startDate: r.start,
        endDate: r.end,
        periodLabel: `Mês Anterior (${String(lm).padStart(2, '0')}/${ly})`,
      };
    }
    if (preset === 'last_3_months') {
      let m = current.month - 2;
      let y = current.year;
      if (m <= 0) {
        m += 12;
        y -= 1;
      }
      const start = getMonthRangeISO(y, m).start;
      const end = getMonthRangeISO(current.year, current.month).end;
      return {
        startDate: start,
        endDate: end,
        periodLabel: 'Últimos 3 Meses',
      };
    }
    if (preset === 'this_year') {
      return {
        startDate: `${current.year}-01-01`,
        endDate: `${current.year}-12-31`,
        periodLabel: `Ano ${current.year}`,
      };
    }
    return {
      startDate: customStart,
      endDate: customEnd,
      periodLabel: `${formatDateBR(customStart)} a ${formatDateBR(customEnd)}`,
    };
  }, [preset, current.month, current.year, customStart, customEnd]);

  const periodTransactions = useMemo(
    () =>
      transactions.filter((t) => {
        if (startDate && t.date < startDate) return false;
        if (endDate && t.date > endDate) return false;
        return true;
      }),
    [transactions, startDate, endDate]
  );

  const reportSummary = useMemo(() => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const tx of periodTransactions) {
      if (tx.type === 'income') incomeCents += tx.amountCents;
      else expenseCents += tx.amountCents;
    }

    let totalAllTimeBalance = 0;
    for (const tx of transactions) {
      totalAllTimeBalance += tx.type === 'income' ? tx.amountCents : -tx.amountCents;
    }

    return {
      incomeCents,
      expenseCents,
      resultCents: incomeCents - expenseCents,
      accumulatedBalanceCents: totalAllTimeBalance,
    };
  }, [periodTransactions, transactions]);

  const categoryBreakdown: CategorySummaryItem[] = useMemo(() => {
    const colorMap = new Map<string, string>();
    for (const c of categories) colorMap.set(c.id, c.color);

    const map = new Map<string, { name: string; color: string; totalCents: number; count: number }>();
    for (const tx of periodTransactions) {
      if (tx.type !== 'expense') continue;
      const cur = map.get(tx.categoryId) || {
        name: tx.categoryName,
        color: colorMap.get(tx.categoryId) || '#64748B',
        totalCents: 0,
        count: 0,
      };
      cur.totalCents += tx.amountCents;
      cur.count += 1;
      map.set(tx.categoryId, cur);
    }

    return Array.from(map.entries())
      .map(([categoryId, val]) => ({
        categoryId,
        categoryName: val.name,
        color: val.color,
        totalCents: val.totalCents,
        percentage:
          reportSummary.expenseCents > 0
            ? Math.round((val.totalCents / reportSummary.expenseCents) * 1000) / 10
            : 0,
        count: val.count,
      }))
      .sort((a, b) => b.totalCents - a.totalCents);
  }, [periodTransactions, categories, reportSummary.expenseCents]);

  const monthlyAnalytics = useMemo(
    () => computeDashboardAnalytics(transactions, categories, current.month, current.year),
    [transactions, categories, current.month, current.year]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Relatórios Financeiros
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Análise detalhada por período, comparativo mensal e exportação em PDF ou Excel
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              exportReportToPDF(
                periodTransactions,
                categoryBreakdown,
                reportSummary,
                periodLabel,
                userName
              )
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <FileText className="w-4 h-4 text-red-400" />
            Exportar PDF
          </button>

          <button
            type="button"
            onClick={() =>
              exportReportToExcel(
                periodTransactions,
                categoryBreakdown,
                monthlyAnalytics.monthlySeries,
                reportSummary,
                periodLabel
              )
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Exportar Excel
          </button>
        </div>
      </div>

      {/* Period Selector */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B1120] border border-slate-800 rounded-lg">
          {(
            [
              { id: 'this_month', label: 'Este mês' },
              { id: 'last_month', label: 'Mês anterior' },
              { id: 'last_3_months', label: 'Últimos 3 meses' },
              { id: 'this_year', label: 'Ano atual' },
              { id: 'custom', label: 'Personalizado' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreset(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                preset === item.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular"
            />
            <span className="text-xs text-slate-500">até</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular"
            />
          </div>
        )}
      </div>

      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Receitas no período</p>
          <p className="font-mono-tabular text-xl font-semibold text-emerald-400 mt-2">
            {formatCurrencyBRL(reportSummary.incomeCents)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Despesas no período</p>
          <p className="font-mono-tabular text-xl font-semibold text-red-400 mt-2">
            {formatCurrencyBRL(reportSummary.expenseCents)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Resultado do período</p>
          <p
            className={`font-mono-tabular text-xl font-semibold mt-2 ${
              reportSummary.resultCents >= 0 ? 'text-blue-400' : 'text-red-400'
            }`}
          >
            {formatCurrencyBRL(reportSummary.resultCents)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Saldo acumulado total</p>
          <p className="font-mono-tabular text-xl font-semibold text-slate-100 mt-2">
            {formatCurrencyBRL(reportSummary.accumulatedBalanceCents)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Category Breakdown */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Gastos por Categoria ({periodLabel})
          </h2>

          {categoryBreakdown.length === 0 ? (
            <p className="text-sm text-slate-400 py-8 text-center">
              Sem despesas registradas neste período.
            </p>
          ) : (
            <div className="space-y-3.5">
              {categoryBreakdown.map((item) => (
                <div key={item.categoryId} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium">{item.categoryName}</span>
                    <span className="font-mono-tabular text-slate-300">
                      {formatCurrencyBRL(item.totalCents)} · {item.percentage.toFixed(1).replace('.', ',')}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#0B1120] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, item.percentage)}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Monthly Comparison Chart & Table */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Comparação e Evolução Mensal (6 meses)
          </h2>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyAnalytics.monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis
                  stroke="#64748B"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `R$ ${Math.round(Number(v) / 100)}`}
                />
                <Tooltip
                  formatter={(value: unknown) => formatCurrencyBRL(Number(value ?? 0))}
                  contentStyle={{
                    backgroundColor: '#0B1120',
                    borderColor: '#334155',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="incomeCents" name="Receitas" fill="#16A34A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenseCents" name="Despesas" fill="#EF4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto pt-2 border-t border-slate-800/80">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-2 font-medium">Mês</th>
                  <th className="py-2 font-medium text-right">Receitas</th>
                  <th className="py-2 font-medium text-right">Despesas</th>
                  <th className="py-2 font-medium text-right">Resultado</th>
                  <th className="py-2 font-medium text-right">Acumulado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {monthlyAnalytics.monthlySeries.map((pt) => (
                  <tr key={pt.monthKey}>
                    <td className="py-2 text-slate-200 font-medium">{pt.label}</td>
                    <td className="py-2 font-mono-tabular text-right text-emerald-400">
                      {formatCurrencyBRL(pt.incomeCents)}
                    </td>
                    <td className="py-2 font-mono-tabular text-right text-red-400">
                      {formatCurrencyBRL(pt.expenseCents)}
                    </td>
                    <td
                      className={`py-2 font-mono-tabular text-right ${
                        pt.resultCents >= 0 ? 'text-blue-400' : 'text-red-400'
                      }`}
                    >
                      {formatCurrencyBRL(pt.resultCents)}
                    </td>
                    <td className="py-2 font-mono-tabular text-right text-slate-300">
                      {formatCurrencyBRL(pt.accumulatedBalanceCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Period Transactions History */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Extrato do Período ({periodTransactions.length} movimentações)
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
            <Download className="w-3.5 h-3.5" />
            Pronto para exportação
          </span>
        </div>

        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="py-3 px-6 font-medium">Data</th>
                <th className="py-3 px-4 font-medium">Descrição</th>
                <th className="py-3 px-4 font-medium">Categoria</th>
                <th className="py-3 px-6 font-medium text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {periodTransactions.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-400">
                    Nenhuma movimentação encontrada para o período selecionado.
                  </td>
                </tr>
              ) : (
                periodTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 px-6 font-mono-tabular text-xs text-slate-400">
                      {formatDateBR(tx.date)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-200">{tx.description}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-400">{tx.categoryName}</td>
                    <td
                      className={`py-2.5 px-6 font-mono-tabular text-right font-medium ${
                        tx.type === 'income' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : '-'} {formatCurrencyBRL(tx.amountCents)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
