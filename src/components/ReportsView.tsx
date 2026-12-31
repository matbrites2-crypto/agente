import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, Download, FileSpreadsheet, FileText, Printer, Receipt, Tag } from 'lucide-react';
import { ExecutiveSummaryModal } from './ExecutiveSummaryModal';
import { AnnualIRSummaryModal } from './reports/AnnualIRSummaryModal';
import { FxRatesMap } from '../lib/fxRates';
import { computeDashboardAnalytics, getBoletoDueStatus } from '../lib/analytics';
import { exportReportToExcel, exportReportToPDF } from '../lib/exportReports';
import { isBoletoTransaction } from '../lib/importIntelligence';
import { classifyExpenseSpendingGroup } from '../lib/spendingAgent';
import {
  formatCurrencyBRL,
  formatDateBR,
  getCurrentMonthYearSaoPaulo,
  getTodaySaoPauloISO,
  MONTH_NAMES_PT,
} from '../lib/formatters';
import {
  Category,
  CategorySummaryItem,
  CreditCard,
  DebtItem,
  InvestmentItem,
  SpendingGroupPreference,
  Transaction,
  Wallet,
} from '../types/finance';

interface ReportsViewProps {
  transactions: Transaction[];
  categories: Category[];
  cards?: CreditCard[];
  wallets?: Wallet[];
  debts?: DebtItem[];
  investments?: InvestmentItem[];
  fxRates?: FxRatesMap;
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

function ReportsTooltipBRL({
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

export function ReportsView({
  transactions,
  categories,
  cards = [],
  wallets = [],
  debts = [],
  investments = [],
  fxRates,
  userName,
}: ReportsViewProps) {
  const current = getCurrentMonthYearSaoPaulo();
  const [execOpen, setExecOpen] = useState(false);
  const [irOpen, setIrOpen] = useState(false);
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [originFilter, setOriginFilter] = useState<string>('all');
  const [reviewYear, setReviewYear] = useState<number>(current.year);
  const [customStart, setCustomStart] = useState(`${current.year}-01-01`);
  const [customEnd, setCustomEnd] = useState(getTodaySaoPauloISO());
  const isCustomRangeInvalid =
    preset === 'custom' && Boolean(customStart && customEnd && customStart > customEnd);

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

  const filteredSourceTransactions = useMemo(() => {
    if (originFilter === 'all') return transactions;
    if (originFilter === '__account__') {
      return transactions.filter((t) => !t.cardId && !isBoletoTransaction(t));
    }
    if (originFilter === '__boleto__') {
      return transactions.filter((t) => isBoletoTransaction(t));
    }
    return transactions.filter((t) => t.cardId === originFilter);
  }, [transactions, originFilter]);

  const periodTransactions = useMemo(
    () =>
      filteredSourceTransactions.filter((t) => {
        if (startDate && t.date < startDate) return false;
        if (endDate && t.date > endDate) return false;
        return true;
      }),
    [filteredSourceTransactions, startDate, endDate]
  );

  const reportSummary = useMemo(() => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const tx of periodTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      if (tx.type === 'income') incomeCents += tx.amountCents;
      else expenseCents += tx.amountCents;
    }

    let totalAllTimeBalance = 0;
    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      totalAllTimeBalance += tx.type === 'income' ? tx.amountCents : -tx.amountCents;
    }

    const savingsRatePct =
      incomeCents > 0 ? Math.round(((incomeCents - expenseCents) / incomeCents) * 1000) / 10 : null;

    return {
      incomeCents,
      expenseCents,
      resultCents: incomeCents - expenseCents,
      accumulatedBalanceCents: totalAllTimeBalance,
      savingsRatePct,
    };
  }, [periodTransactions, transactions]);

  const invoicesBreakdown = useMemo(() => {
    const todayISO = getTodaySaoPauloISO();
    let cardExpensesCents = 0;
    let cardPaymentsCents = 0;
    let boletosPaidCents = 0;
    let boletosOpenCents = 0;
    let boletosOverdueCents = 0;
    let boletosOverdueCount = 0;

    for (const tx of periodTransactions) {
      if (tx.isTransfer) continue;
      if (tx.isInvoicePayment) {
        if (tx.cardId) cardPaymentsCents += tx.amountCents;
        continue;
      }
      if (tx.type !== 'expense') continue;
      if (tx.cardId) {
        cardExpensesCents += tx.amountCents;
      } else if (isBoletoTransaction(tx)) {
        const st = getBoletoDueStatus(tx, todayISO);
        if (st === 'paid') {
          boletosPaidCents += tx.amountCents;
        } else {
          boletosOpenCents += tx.amountCents;
          if (st === 'overdue') {
            boletosOverdueCents += tx.amountCents;
            boletosOverdueCount += 1;
          }
        }
      }
    }

    return {
      cardExpensesCents,
      cardPaymentsCents,
      boletosPaidCents,
      boletosOpenCents,
      boletosOverdueCents,
      boletosOverdueCount,
      totalBoletosCents: boletosPaidCents + boletosOpenCents,
    };
  }, [periodTransactions]);

  const categoryBreakdown: CategorySummaryItem[] = useMemo(() => {
    const colorMap = new Map<string, string>();
    for (const c of categories) colorMap.set(c.id, c.color);

    const map = new Map<string, { name: string; color: string; totalCents: number; count: number }>();
    for (const tx of periodTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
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
    () =>
      computeDashboardAnalytics(
        filteredSourceTransactions,
        categories,
        current.month,
        current.year
      ),
    [filteredSourceTransactions, categories, current.month, current.year]
  );

  const spendingSplit = useMemo(() => {
    const catNameMap = new Map<string, string>();
    const catGroupMap = new Map<string, SpendingGroupPreference | undefined>();
    for (const c of categories) {
      catNameMap.set(c.id, c.name);
      catGroupMap.set(c.id, c.spendingGroup);
    }

    let essentialsCents = 0;
    let discretionaryCents = 0;
    let otherCents = 0;

    for (const tx of periodTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
      const g = classifyExpenseSpendingGroup(
        tx.description,
        catNameMap.get(tx.categoryId) || tx.categoryName,
        tx.notes,
        tx.spendingGroup,
        catGroupMap.get(tx.categoryId)
      );
      if (g === 'essencial') essentialsCents += tx.amountCents;
      else if (g === 'nao_essencial') discretionaryCents += tx.amountCents;
      else otherCents += tx.amountCents;
    }

    const byMonth = monthlyAnalytics.monthlySeries.map((pt) => {
      let ess = 0;
      let disc = 0;
      let oth = 0;
      for (const tx of filteredSourceTransactions) {
        if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
        if (!tx.date.startsWith(pt.monthKey)) continue;
        const g = classifyExpenseSpendingGroup(
          tx.description,
          catNameMap.get(tx.categoryId) || tx.categoryName,
          tx.notes,
          tx.spendingGroup,
          catGroupMap.get(tx.categoryId)
        );
        if (g === 'essencial') ess += tx.amountCents;
        else if (g === 'nao_essencial') disc += tx.amountCents;
        else oth += tx.amountCents;
      }
      return {
        label: pt.label,
        essentialsCents: ess,
        discretionaryCents: disc,
        otherCents: oth,
      };
    });

    const total = essentialsCents + discretionaryCents + otherCents;
    return {
      essentialsCents,
      discretionaryCents,
      otherCents,
      essentialsPct: total > 0 ? Math.round((essentialsCents / total) * 100) : 0,
      discretionaryPct: total > 0 ? Math.round((discretionaryCents / total) * 100) : 0,
      otherPct: total > 0 ? Math.round((otherCents / total) * 100) : 0,
      byMonth,
    };
  }, [categories, periodTransactions, filteredSourceTransactions, monthlyAnalytics.monthlySeries]);

  const availableReviewYears = useMemo(() => {
    const years = new Set<number>([current.year]);
    for (const tx of transactions) {
      const y = Number(tx.date.slice(0, 4));
      if (Number.isFinite(y) && y > 2000) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [transactions, current.year]);

  const annualReview = useMemo(() => {
    const prefix = `${reviewYear}-`;
    let incomeCents = 0;
    let expenseCents = 0;
    let txCount = 0;
    const byMonth = Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      label: MONTH_NAMES_PT[idx] || String(idx + 1),
      incomeCents: 0,
      expenseCents: 0,
      resultCents: 0,
    }));
    const catTotals = new Map<string, { name: string; totalCents: number }>();

    for (const tx of filteredSourceTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer || !tx.date.startsWith(prefix)) continue;
      const mIdx = Number(tx.date.slice(5, 7)) - 1;
      txCount += 1;
      if (tx.type === 'income') {
        incomeCents += tx.amountCents;
        if (byMonth[mIdx]) byMonth[mIdx].incomeCents += tx.amountCents;
      } else {
        expenseCents += tx.amountCents;
        if (byMonth[mIdx]) byMonth[mIdx].expenseCents += tx.amountCents;
        const cur = catTotals.get(tx.categoryId) || { name: tx.categoryName, totalCents: 0 };
        cur.totalCents += tx.amountCents;
        catTotals.set(tx.categoryId, cur);
      }
    }

    for (const m of byMonth) m.resultCents = m.incomeCents - m.expenseCents;
    const activeMonths = byMonth.filter((m) => m.incomeCents > 0 || m.expenseCents > 0);
    const bestMonth =
      activeMonths.length > 0
        ? [...activeMonths].sort((a, b) => b.resultCents - a.resultCents)[0]
        : null;
    const heaviestMonth =
      activeMonths.length > 0
        ? [...activeMonths].sort((a, b) => b.expenseCents - a.expenseCents)[0]
        : null;
    const topCategory =
      catTotals.size > 0
        ? Array.from(catTotals.values()).sort((a, b) => b.totalCents - a.totalCents)[0]
        : null;
    const resultCents = incomeCents - expenseCents;
    const savingsRatePct =
      incomeCents > 0 ? Math.round((resultCents / incomeCents) * 1000) / 10 : null;

    const prevYear = reviewYear - 1;
    const prevPrefix = `${prevYear}-`;
    let prevIncomeCents = 0;
    let prevExpenseCents = 0;
    let prevTxCount = 0;
    for (const tx of filteredSourceTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer || !tx.date.startsWith(prevPrefix)) continue;
      prevTxCount += 1;
      if (tx.type === 'income') prevIncomeCents += tx.amountCents;
      else prevExpenseCents += tx.amountCents;
    }

    return {
      txCount,
      incomeCents,
      expenseCents,
      resultCents,
      savingsRatePct,
      bestMonth,
      heaviestMonth,
      topCategory,
      prevYear,
      prevIncomeCents,
      prevExpenseCents,
      prevResultCents: prevIncomeCents - prevExpenseCents,
      prevTxCount,
    };
  }, [filteredSourceTransactions, reviewYear]);

  // Daily running cashflow for the target month (current month or selected range's end month)
  const dailyCashflow = useMemo(() => {
    const refMonthKey =
      preset === 'last_month'
        ? startDate.slice(0, 7)
        : preset === 'custom' && endDate
        ? endDate.slice(0, 7)
        : `${current.year}-${String(current.month).padStart(2, '0')}`;
    const [y, m] = refMonthKey.split('-').map(Number);
    const daysInMonth = y && m ? new Date(y, m, 0).getDate() : 30;
    const byDay = new Map<number, { inc: number; exp: number }>();

    for (const tx of filteredSourceTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer || !tx.date.startsWith(refMonthKey)) continue;
      const day = Number(tx.date.slice(8, 10));
      if (!Number.isFinite(day)) continue;
      const cur = byDay.get(day) || { inc: 0, exp: 0 };
      if (tx.type === 'income') cur.inc += tx.amountCents;
      else cur.exp += tx.amountCents;
      byDay.set(day, cur);
    }

    let running = 0;
    let minRunning = 0;
    const points: Array<{ day: string; balanceCents: number; flowCents: number }> = [];
    for (let d = 1; d <= daysInMonth; d += 1) {
      const entry = byDay.get(d);
      const flow = entry ? entry.inc - entry.exp : 0;
      running += flow;
      if (running < minRunning) minRunning = running;
      points.push({
        day: String(d).padStart(2, '0'),
        balanceCents: running,
        flowCents: flow,
      });
    }
    const negativeDays = points.filter((p) => p.balanceCents < 0).length;
    return {
      monthLabel: `${MONTH_NAMES_PT[(m || 1) - 1]}/${y}`,
      points,
      negativeDays,
      endBalanceCents: running,
    };
  }, [filteredSourceTransactions, preset, startDate, endDate, current.year, current.month]);

  // Tag breakdown for period expenses
  const tagBreakdown = useMemo(() => {
    const map = new Map<string, { totalCents: number; count: number }>();
    for (const tx of periodTransactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
      if (!tx.tags || tx.tags.length === 0) continue;
      for (const raw of tx.tags) {
        const tag = raw.trim().toLowerCase();
        if (!tag) continue;
        const cur = map.get(tag) || { totalCents: 0, count: 0 };
        cur.totalCents += tx.amountCents;
        cur.count += 1;
        map.set(tag, cur);
      }
    }
    const total = reportSummary.expenseCents;
    return Array.from(map.entries())
      .map(([tag, val]) => ({
        tag,
        totalCents: val.totalCents,
        count: val.count,
        pct: total > 0 ? Math.round((val.totalCents / total) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalCents - a.totalCents);
  }, [periodTransactions, reportSummary.expenseCents]);

  const extendedSummary = useMemo(
    () => ({
      ...reportSummary,
      essentialsCents: spendingSplit.essentialsCents,
      discretionaryCents: spendingSplit.discretionaryCents,
      otherCents: spendingSplit.otherCents,
    }),
    [reportSummary, spendingSplit]
  );

  const exportExtra = useMemo(
    () => ({
      wallets,
      debts,
      annualComparison: {
        year: reviewYear,
        incomeCents: annualReview.incomeCents,
        expenseCents: annualReview.expenseCents,
        prevYear: annualReview.prevYear,
        prevIncomeCents: annualReview.prevIncomeCents,
        prevExpenseCents: annualReview.prevExpenseCents,
      },
    }),
    [wallets, debts, reviewYear, annualReview]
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
            onClick={() => setIrOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-amber-500/35 bg-[#111827] hover:bg-amber-950/30 text-xs font-medium text-amber-300 transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Resumo IR
          </button>

          <button
            type="button"
            onClick={() => setExecOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-emerald-500/35 bg-[#111827] hover:bg-emerald-950/30 text-xs font-medium text-emerald-300 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Resumo executivo
          </button>

          <button
            type="button"
            onClick={() =>
              exportReportToPDF(
                periodTransactions,
                categoryBreakdown,
                extendedSummary,
                periodLabel,
                userName,
                exportExtra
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
                extendedSummary,
                periodLabel,
                exportExtra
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

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filtrar relatório por origem"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">Todas as origens</option>
            <option value="__account__">Conta / Pix / Dinheiro</option>
            <option value="__boleto__">Somente Boletos</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                Cartão: {c.name}
              </option>
            ))}
          </select>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Data inicial do relatório"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular"
              />
              <span className="text-xs text-slate-500">até</span>
              <input
                type="date"
                aria-label="Data final do relatório"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular"
              />
            </div>
          )}
        </div>
      </div>

      {isCustomRangeInvalid && (
        <div className="p-3 rounded-lg bg-amber-950/35 border border-amber-700/50 text-xs text-amber-200">
          A data inicial está posterior à data final. Ajuste o período personalizado para visualizar os lançamentos.
        </div>
      )}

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

      {/* Faturas e Boletos in Period */}
      {(invoicesBreakdown.cardExpensesCents > 0 ||
        invoicesBreakdown.cardPaymentsCents > 0 ||
        invoicesBreakdown.totalBoletosCents > 0) && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-400" />
              Resumo de Faturas e Boletos ({periodLabel})
            </h2>
            <span className="text-xs text-slate-400 font-mono-tabular">
              Total em faturas/boletos:{' '}
              {formatCurrencyBRL(
                invoicesBreakdown.cardExpensesCents + invoicesBreakdown.totalBoletosCents
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-slate-800/80">
            <div className="space-y-1">
              <p className="text-xs text-slate-400">Compras em cartões</p>
              <p className="font-mono-tabular text-base font-semibold text-slate-100">
                {formatCurrencyBRL(invoicesBreakdown.cardExpensesCents)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                Conciliado: {formatCurrencyBRL(invoicesBreakdown.cardPaymentsCents)}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-slate-400">Boletos pagos</p>
              <p className="font-mono-tabular text-base font-semibold text-emerald-400">
                {formatCurrencyBRL(invoicesBreakdown.boletosPaidCents)}
              </p>
              <p className="text-[11px] text-slate-500">Quitados no período</p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-slate-400">Boletos em aberto</p>
              <p
                className={`font-mono-tabular text-base font-semibold ${
                  invoicesBreakdown.boletosOpenCents > 0 ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                {formatCurrencyBRL(invoicesBreakdown.boletosOpenCents)}
              </p>
              <p className="text-[11px] text-slate-500">Pendentes de pagamento</p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-slate-400">Boletos vencidos</p>
              <p
                className={`font-mono-tabular text-base font-semibold ${
                  invoicesBreakdown.boletosOverdueCount > 0 ? 'text-red-400' : 'text-slate-300'
                }`}
              >
                {formatCurrencyBRL(invoicesBreakdown.boletosOverdueCents)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                {invoicesBreakdown.boletosOverdueCount > 0
                  ? `${invoicesBreakdown.boletosOverdueCount} ${
                      invoicesBreakdown.boletosOverdueCount === 1
                        ? 'boleto em atraso'
                        : 'boletos em atraso'
                    }`
                  : 'Nenhum em atraso'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Essencial vs. Extra breakdown & 6-month evolution */}
      {(spendingSplit.essentialsCents > 0 ||
        spendingSplit.discretionaryCents > 0 ||
        spendingSplit.otherCents > 0) && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Essenciais vs. Extras ({periodLabel})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Acompanhe a evolução do que é necessário e do que pode ser cortado
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                Essenciais:{' '}
                <span className="font-mono-tabular font-medium text-slate-100">
                  {formatCurrencyBRL(spendingSplit.essentialsCents)} ({spendingSplit.essentialsPct}%)
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
                Extras:{' '}
                <span className="font-mono-tabular font-medium text-slate-100">
                  {formatCurrencyBRL(spendingSplit.discretionaryCents)} (
                  {spendingSplit.discretionaryPct}%)
                </span>
              </span>
            </div>
          </div>

          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <BarChart data={spendingSplit.byMonth}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis
                  stroke="#64748B"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `R$ ${Math.round(Number(v) / 100)}`}
                />
                <Tooltip content={<ReportsTooltipBRL />} />
                <Bar
                  dataKey="essentialsCents"
                  name="Essenciais"
                  stackId="split"
                  fill="#3B82F6"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="discretionaryCents"
                  name="Extras"
                  stackId="split"
                  fill="#FBBF24"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="otherCents"
                  name="Outros"
                  stackId="split"
                  fill="#64748B"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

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
        <div className="lg:col-span-7 min-w-0 bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Comparação e Evolução Mensal (6 meses)
          </h2>

          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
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
                <Tooltip content={<ReportsTooltipBRL />} />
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
                  <th className="py-2 font-medium text-right">Poupança</th>
                  <th className="py-2 font-medium text-right">Acumulado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {monthlyAnalytics.monthlySeries.map((pt) => {
                  const savingsPct =
                    pt.incomeCents > 0
                      ? Math.round(((pt.incomeCents - pt.expenseCents) / pt.incomeCents) * 100)
                      : null;
                  return (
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
                      <td
                        className={`py-2 font-mono-tabular text-right ${
                          savingsPct === null
                            ? 'text-slate-500'
                            : savingsPct >= 20
                            ? 'text-emerald-400'
                            : savingsPct >= 0
                            ? 'text-amber-300'
                            : 'text-red-400'
                        }`}
                      >
                        {savingsPct === null ? '—' : `${savingsPct}%`}
                      </td>
                      <td className="py-2 font-mono-tabular text-right text-slate-300">
                        {formatCurrencyBRL(pt.accumulatedBalanceCents)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Daily Running Cashflow Chart */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Fluxo de caixa diário ({dailyCashflow.monthLabel})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Saldo acumulado dia a dia ao longo do mês
              {dailyCashflow.negativeDays > 0
                ? ` · ${dailyCashflow.negativeDays} dia(s) no vermelho`
                : ' · nenhum dia negativo'}
            </p>
          </div>
          <span
            className={`font-mono-tabular text-sm font-semibold ${
              dailyCashflow.endBalanceCents >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            Fechamento: {formatCurrencyBRL(dailyCashflow.endBalanceCents)}
          </span>
        </div>
        <div className="h-52 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
            <AreaChart data={dailyCashflow.points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="dailyCashGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
              <XAxis dataKey="day" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis
                stroke="#64748B"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `R$ ${Math.round(Number(v) / 100)}`}
              />
              <Tooltip content={<ReportsTooltipBRL />} />
              <ReferenceLine y={0} stroke="#EF4444" strokeDasharray="3 3" />
              <Area
                type="monotone"
                dataKey="balanceCents"
                name="Saldo acumulado"
                stroke="#10B981"
                strokeWidth={2}
                fill="url(#dailyCashGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Tag Breakdown (only shown when tags exist in period) */}
      {tagBreakdown.length > 0 && (
        <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
            <Tag className="w-4 h-4 text-blue-400" />
            Gastos por Tag ({periodLabel})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {tagBreakdown.map((item) => (
              <div
                key={item.tag}
                className="p-3.5 rounded-lg bg-[#0B1120] border border-slate-800/80 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-blue-300">#{item.tag}</span>
                  <span className="font-mono-tabular text-slate-200 font-semibold">
                    {formatCurrencyBRL(item.totalCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-tabular">
                  <span>{item.count} lançamento(s)</span>
                  <span>{item.pct.toFixed(1).replace('.', ',')}%</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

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
                    <td className="py-2.5 px-4 text-slate-200">
                      {tx.description}
                      {tx.isInvoicePayment ? (
                        <span className="ml-2 text-[11px] text-emerald-400">
                          · Conciliação (não duplica despesa)
                        </span>
                      ) : isBoletoTransaction(tx) ? (
                        (() => {
                          const st = getBoletoDueStatus(tx);
                          const label =
                            st === 'paid'
                              ? 'Boleto pago'
                              : st === 'overdue'
                              ? 'Boleto vencido'
                              : 'Boleto em aberto';
                          const tone =
                            st === 'paid'
                              ? 'text-emerald-400'
                              : st === 'overdue'
                              ? 'text-red-400'
                              : 'text-amber-300';
                          return <span className={`ml-2 text-[11px] ${tone}`}>· {label}</span>;
                        })()
                      ) : null}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-400">{tx.categoryName}</td>
                    <td
                      className={`py-2.5 px-6 font-mono-tabular text-right font-medium ${
                        tx.isInvoicePayment
                          ? 'text-slate-400'
                          : tx.type === 'income'
                          ? 'text-emerald-400'
                          : 'text-red-400'
                      }`}
                    >
                      {tx.isInvoicePayment ? '' : tx.type === 'income' ? '+ ' : '- '}
                      {formatCurrencyBRL(tx.amountCents)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {/* Annual Review: Seu ano em números */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-indigo-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Seu ano em números ({reviewYear})
              </h2>
              <p className="text-xs text-slate-400">
                Resumo consolidado do ano selecionado com destaque para economia e maiores gastos
              </p>
            </div>
          </div>
          <select
            aria-label="Selecionar ano do resumo"
            value={reviewYear}
            onChange={(e) => setReviewYear(Number(e.target.value))}
            className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular focus:border-blue-500 focus:outline-none"
          >
            {availableReviewYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>

        {annualReview.txCount === 0 ? (
          <p className="text-xs text-slate-500">
            Nenhum lançamento registrado em {reviewYear} para o filtro atual.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-800/80">
            <div className="p-4 rounded-lg bg-[#0B1120] border border-slate-800/80 space-y-1">
              <p className="text-xs text-slate-400">Entradas no ano</p>
              <p className="font-mono-tabular text-lg font-semibold text-emerald-400">
                {formatCurrencyBRL(annualReview.incomeCents)}
              </p>
              <p className="text-[11px] text-slate-500">
                {annualReview.txCount} movimentações válidas
              </p>
            </div>

            <div className="p-4 rounded-lg bg-[#0B1120] border border-slate-800/80 space-y-1">
              <p className="text-xs text-slate-400">Despesas no ano</p>
              <p className="font-mono-tabular text-lg font-semibold text-red-400">
                {formatCurrencyBRL(annualReview.expenseCents)}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {annualReview.topCategory
                  ? `Maior: ${annualReview.topCategory.name} (${formatCurrencyBRL(
                      annualReview.topCategory.totalCents
                    )})`
                  : 'Sem despesas'}
              </p>
            </div>

            <div className="p-4 rounded-lg bg-[#0B1120] border border-slate-800/80 space-y-1">
              <p className="text-xs text-slate-400">Guardado no ano</p>
              <p
                className={`font-mono-tabular text-lg font-semibold ${
                  annualReview.resultCents >= 0 ? 'text-blue-400' : 'text-red-400'
                }`}
              >
                {formatCurrencyBRL(annualReview.resultCents)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                {annualReview.savingsRatePct !== null
                  ? `Taxa de poupança: ${annualReview.savingsRatePct.toFixed(1).replace('.', ',')}%`
                  : 'Sem receitas registradas'}
              </p>
            </div>

            <div className="p-4 rounded-lg bg-[#0B1120] border border-slate-800/80 space-y-1.5">
              <div>
                <p className="text-[11px] text-slate-500">Melhor mês</p>
                <p className="text-xs font-medium text-emerald-400 font-mono-tabular">
                  {annualReview.bestMonth
                    ? `${annualReview.bestMonth.label} (${formatCurrencyBRL(
                        annualReview.bestMonth.resultCents
                      )})`
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Mês mais pesado</p>
                <p className="text-xs font-medium text-amber-300 font-mono-tabular">
                  {annualReview.heaviestMonth && annualReview.heaviestMonth.expenseCents > 0
                    ? `${annualReview.heaviestMonth.label} (${formatCurrencyBRL(
                        annualReview.heaviestMonth.expenseCents
                      )})`
                    : '—'}
                </p>
              </div>
            </div>
          </div>
        )}

        {annualReview.prevTxCount > 0 && (
          <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-300">
              Comparativo ano contra ano ({reviewYear} vs {annualReview.prevYear})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                <p className="text-slate-400">Receitas</p>
                <p className="font-mono-tabular text-sm font-semibold text-emerald-400 mt-0.5">
                  {formatCurrencyBRL(annualReview.incomeCents)}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  {annualReview.prevYear}: {formatCurrencyBRL(annualReview.prevIncomeCents)} (
                  {annualReview.incomeCents >= annualReview.prevIncomeCents ? '+' : ''}
                  {formatCurrencyBRL(annualReview.incomeCents - annualReview.prevIncomeCents)})
                </p>
              </div>
              <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                <p className="text-slate-400">Despesas</p>
                <p className="font-mono-tabular text-sm font-semibold text-red-400 mt-0.5">
                  {formatCurrencyBRL(annualReview.expenseCents)}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  {annualReview.prevYear}: {formatCurrencyBRL(annualReview.prevExpenseCents)} (
                  {annualReview.expenseCents >= annualReview.prevExpenseCents ? '+' : ''}
                  {formatCurrencyBRL(annualReview.expenseCents - annualReview.prevExpenseCents)})
                </p>
              </div>
              <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80">
                <p className="text-slate-400">Resultado</p>
                <p
                  className={`font-mono-tabular text-sm font-semibold mt-0.5 ${
                    annualReview.resultCents >= 0 ? 'text-blue-400' : 'text-red-400'
                  }`}
                >
                  {formatCurrencyBRL(annualReview.resultCents)}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  {annualReview.prevYear}: {formatCurrencyBRL(annualReview.prevResultCents)} (
                  {annualReview.resultCents >= annualReview.prevResultCents ? '+' : ''}
                  {formatCurrencyBRL(annualReview.resultCents - annualReview.prevResultCents)})
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      <ExecutiveSummaryModal
        isOpen={execOpen}
        onClose={() => setExecOpen(false)}
        userName={userName}
        selectedMonth={current.month}
        selectedYear={current.year}
        transactions={transactions}
        categories={categories}
        cards={cards}
        wallets={wallets}
        debts={debts}
        investments={investments}
      />

      <AnnualIRSummaryModal
        open={irOpen}
        onClose={() => setIrOpen(false)}
        year={reviewYear}
        transactions={transactions}
        investments={investments}
        wallets={wallets}
        debts={debts}
        fxRates={fxRates}
      />
    </div>
  );
}
