import React, { useMemo, useState } from 'react';
import { CalendarRange, SlidersHorizontal } from 'lucide-react';
import {
  AnnualProvision,
  Category,
  RecurringTransaction,
  Transaction,
} from '../../types/finance';
import { formatCurrencyBRL } from '../../lib/formatters';
import { getMonthlyEquivalentCents } from '../../lib/subscriptions';

interface AnnualBudgetMatrixPanelProps {
  year: number;
  transactions: Transaction[];
  categories: Category[];
  recurringTransactions: RecurringTransaction[];
  annualProvisions: AnnualProvision[];
}

const MONTH_NAMES = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

export const AnnualBudgetMatrixPanel: React.FC<AnnualBudgetMatrixPanelProps> = ({
  year,
  transactions,
  categories,
  recurringTransactions,
  annualProvisions,
}) => {
  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense').sort((a, b) => a.name.localeCompare(b.name)),
    [categories]
  );

  const [simCategoryId, setSimCategoryId] = useState<string>('');
  const [simReductionPct, setSimReductionPct] = useState<number>(20);

  const effectiveSimCatId = simCategoryId || expenseCategories[0]?.id || '';

  const matrix = useMemo(() => {
    const activeRecs = recurringTransactions.filter((r) => r.active);
    const months = MONTH_NAMES.map((label, idx) => {
      const m = idx + 1;
      const monthKey = `${year}-${String(m).padStart(2, '0')}`;

      let realizedIncomeCents = 0;
      let realizedExpenseCents = 0;
      for (const tx of transactions) {
        if (tx.isInvoicePayment || tx.isTransfer) continue;
        if (!tx.date.startsWith(monthKey)) continue;
        if (tx.type === 'income') realizedIncomeCents += tx.amountCents;
        else realizedExpenseCents += tx.amountCents;
      }

      const recIncomeCents = activeRecs
        .filter((r) => r.type === 'income' && (r.frequency !== 'yearly' || r.targetMonth === m))
        .reduce((s, r) => s + (r.frequency === 'yearly' ? r.amountCents : getMonthlyEquivalentCents(r)), 0);

      const recExpenseCents = activeRecs
        .filter((r) => r.type === 'expense' && (r.frequency !== 'yearly' || r.targetMonth === m))
        .reduce((s, r) => s + (r.frequency === 'yearly' ? r.amountCents : getMonthlyEquivalentCents(r)), 0);

      const provisionCents = annualProvisions
        .filter((p) => p.dueMonth === m)
        .reduce((s, p) => s + p.annualAmountCents, 0);

      const incomeCents = Math.max(realizedIncomeCents, recIncomeCents);
      const expenseCents = Math.max(realizedExpenseCents, recExpenseCents) + provisionCents;

      return {
        month: m,
        label,
        incomeCents,
        expenseCents,
        provisionCents,
        resultCents: incomeCents - expenseCents,
      };
    });

    const totalIncome = months.reduce((s, m) => s + m.incomeCents, 0);
    const totalExpense = months.reduce((s, m) => s + m.expenseCents, 0);
    const totalProvisions = months.reduce((s, m) => s + m.provisionCents, 0);
    return {
      months,
      totalIncome,
      totalExpense,
      totalProvisions,
      totalResult: totalIncome - totalExpense,
    };
  }, [year, transactions, recurringTransactions, annualProvisions]);

  const simulation = useMemo(() => {
    const cat = expenseCategories.find((c) => c.id === effectiveSimCatId);
    if (!cat) return null;

    const yearPrefix = `${year}-`;
    const categoryTxTotal = transactions
      .filter(
        (tx) =>
          tx.type === 'expense' &&
          !tx.isInvoicePayment &&
          !tx.isTransfer &&
          tx.categoryId === cat.id &&
          tx.date.startsWith(yearPrefix)
      )
      .reduce((s, tx) => s + tx.amountCents, 0);

    const activeMonths = new Set(
      transactions
        .filter((tx) => tx.type === 'expense' && !tx.isInvoicePayment && !tx.isTransfer && tx.date.startsWith(yearPrefix))
        .map((tx) => tx.date.slice(0, 7))
    ).size;

    const fallbackMonthly = cat.monthlyLimitCents || 0;
    const avgMonthlyCents =
      categoryTxTotal > 0 && activeMonths > 0
        ? Math.round(categoryTxTotal / activeMonths)
        : fallbackMonthly;

    const monthlySavingsCents = Math.round((avgMonthlyCents * simReductionPct) / 100);
    const annualSavingsCents = monthlySavingsCents * 12;

    return {
      categoryName: cat.name,
      avgMonthlyCents,
      monthlySavingsCents,
      annualSavingsCents,
    };
  }, [expenseCategories, effectiveSimCatId, transactions, year, simReductionPct]);

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Receitas previstas ({year})</p>
          <p className="mt-1.5 text-lg font-semibold font-mono-tabular text-emerald-400">
            {formatCurrencyBRL(matrix.totalIncome)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Despesas + provisões</p>
          <p className="mt-1.5 text-lg font-semibold font-mono-tabular text-rose-400">
            {formatCurrencyBRL(matrix.totalExpense)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Provisões anuais</p>
          <p className="mt-1.5 text-lg font-semibold font-mono-tabular text-amber-400">
            {formatCurrencyBRL(matrix.totalProvisions)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Saldo anual projetado</p>
          <p
            className={`mt-1.5 text-lg font-semibold font-mono-tabular ${
              matrix.totalResult >= 0 ? 'text-blue-400' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(matrix.totalResult)}
          </p>
        </div>
      </div>

      {/* 12-Month Matrix Table */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <CalendarRange className="w-4 h-4 text-blue-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Matriz Orçamentária Anual ({year})
            </h3>
            <p className="text-xs text-slate-400">
              Combina o maior valor entre realizado e recorrências ativas, somando provisões anuais (IPVA, IPTU, etc.) no mês de vencimento.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="text-left py-2.5 px-2 font-medium">Mês</th>
                <th className="text-right py-2.5 px-2 font-medium">Receitas</th>
                <th className="text-right py-2.5 px-2 font-medium">Provisões</th>
                <th className="text-right py-2.5 px-2 font-medium">Despesas Totais</th>
                <th className="text-right py-2.5 px-2 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {matrix.months.map((m) => (
                <tr key={m.month} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-2.5 px-2 font-medium text-slate-200">{m.label}/{String(year).slice(-2)}</td>
                  <td className="py-2.5 px-2 text-right font-mono-tabular text-emerald-400">
                    {formatCurrencyBRL(m.incomeCents)}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-tabular text-amber-400">
                    {m.provisionCents > 0 ? formatCurrencyBRL(m.provisionCents) : '—'}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-tabular text-rose-400">
                    {formatCurrencyBRL(m.expenseCents)}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono-tabular font-semibold ${
                      m.resultCents >= 0 ? 'text-blue-400' : 'text-rose-400'
                    }`}
                  >
                    {formatCurrencyBRL(m.resultCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* What-If Scenario Simulator */}
      {expenseCategories.length > 0 && simulation && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Simulador &ldquo;E se eu economizar?&rdquo;
              </h3>
              <p className="text-xs text-slate-400">
                Estime o impacto anual ao reduzir os gastos de uma categoria com base na sua média mensal em {year}.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs text-slate-300">Categoria</label>
              <select
                value={effectiveSimCatId}
                onChange={(e) => setSimCategoryId(e.target.value)}
                className="w-full h-10 rounded-xl bg-slate-900 border border-slate-700 px-3 text-sm text-white focus:outline-none focus:border-blue-500"
              >
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Redução desejada</span>
                <span className="font-mono-tabular font-semibold text-blue-400">
                  {simReductionPct}%
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={60}
                step={5}
                value={simReductionPct}
                onChange={(e) => setSimReductionPct(Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Média mensal atual ({simulation.categoryName})</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-slate-100">
                {formatCurrencyBRL(simulation.avgMonthlyCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Economia mensal estimada</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-emerald-400">
                +{formatCurrencyBRL(simulation.monthlySavingsCents)}/mês
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Impacto em 12 meses</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-blue-400">
                +{formatCurrencyBRL(simulation.annualSavingsCents)}/ano
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
