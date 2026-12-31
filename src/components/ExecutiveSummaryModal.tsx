import React, { useMemo } from 'react';
import { Printer, X } from 'lucide-react';
import {
  Category,
  CreditCard,
  DebtItem,
  InvestmentItem,
  Transaction,
  Wallet,
} from '../types/finance';
import {
  computeDashboardAnalytics,
  computeInvoicesAndBoletosSummary,
} from '../lib/analytics';
import {
  formatCurrencyBRL,
  formatDateBR,
  getFullMonthLabel,
  getTodaySaoPauloISO,
} from '../lib/formatters';

interface ExecutiveSummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  userName: string;
  selectedMonth: number;
  selectedYear: number;
  transactions: Transaction[];
  categories: Category[];
  cards: CreditCard[];
  wallets: Wallet[];
  debts: DebtItem[];
  investments: InvestmentItem[];
}

export const ExecutiveSummaryModal: React.FC<ExecutiveSummaryModalProps> = ({
  isOpen,
  onClose,
  userName,
  selectedMonth,
  selectedYear,
  transactions,
  categories,
  cards,
  wallets,
  debts,
  investments,
}) => {
  const monthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  const data = useMemo(() => {
    const analytics = computeDashboardAnalytics(
      transactions,
      categories,
      selectedMonth,
      selectedYear
    );
    const bills = computeInvoicesAndBoletosSummary(
      transactions,
      cards,
      selectedMonth,
      selectedYear
    );
    const totalWalletsCents = wallets.reduce((acc, w) => acc + w.balanceCents, 0);
    const totalInvestmentsCents = investments.reduce((acc, i) => acc + i.currentCents, 0);
    const totalDebtsCents = debts.reduce((acc, d) => acc + d.balanceCents, 0);
    const netWorthCents = totalWalletsCents + totalInvestmentsCents - totalDebtsCents;

    const tagTotals = new Map<string, number>();
    for (const tx of transactions) {
      if (!tx.date.startsWith(monthKey)) continue;
      if (tx.type !== 'expense' || tx.isInvoicePayment || tx.isTransfer) continue;
      for (const tag of tx.tags ?? []) {
        tagTotals.set(tag, (tagTotals.get(tag) ?? 0) + tx.amountCents);
      }
    }
    const topTags = Array.from(tagTotals.entries())
      .map(([tag, cents]) => ({ tag, cents }))
      .sort((a, b) => b.cents - a.cents)
      .slice(0, 6);

    return {
      analytics,
      bills,
      totalWalletsCents,
      totalInvestmentsCents,
      totalDebtsCents,
      netWorthCents,
      topTags,
    };
  }, [transactions, categories, cards, wallets, debts, investments, selectedMonth, selectedYear, monthKey]);

  if (!isOpen) return null;

  return (
    <div
      className="nexo-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-6 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Resumo executivo mensal"
      onClick={onClose}
    >
      <div
        className="nexo-print-sheet my-auto w-full max-w-3xl rounded-2xl border border-slate-800 bg-[#111827] text-slate-100 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar (hidden on print) */}
        <div className="print:hidden flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-100">
            Resumo Executivo Mensal
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir / Salvar PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar resumo executivo"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet Content */}
        <div className="p-6 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                NEXO Finance AI
              </p>
              <h1 className="mt-1 text-2xl font-bold text-slate-100">
                {getFullMonthLabel(selectedYear, selectedMonth)}
              </h1>
              <p className="mt-0.5 text-xs text-slate-400">
                Relatório de {userName || 'Titular'} · Emitido em {formatDateBR(getTodaySaoPauloISO())}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Saúde financeira
              </p>
              <p className="mt-0.5 text-lg font-bold text-slate-100">
                {data.analytics.health.status}
              </p>
              <p className="text-xs font-mono-tabular text-slate-400">
                Poupança: {data.analytics.health.savingsRatePct.toFixed(1)}%
              </p>
            </div>
          </div>

          {/* Core KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-800 bg-slate-800/30 p-3">
              <p className="text-[11px] text-slate-400">Receitas</p>
              <p className="mt-1 text-base font-bold font-mono-tabular text-emerald-400">
                {formatCurrencyBRL(data.analytics.monthIncomeCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-800/30 p-3">
              <p className="text-[11px] text-slate-400">Despesas</p>
              <p className="mt-1 text-base font-bold font-mono-tabular text-rose-400">
                {formatCurrencyBRL(data.analytics.monthExpenseCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-800/30 p-3">
              <p className="text-[11px] text-slate-400">Resultado do mês</p>
              <p
                className={`mt-1 text-base font-bold font-mono-tabular ${
                  data.analytics.monthResultCents >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatCurrencyBRL(data.analytics.monthResultCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-800/30 p-3">
              <p className="text-[11px] text-slate-400">Patrimônio líquido</p>
              <p
                className={`mt-1 text-base font-bold font-mono-tabular ${
                  data.netWorthCents >= 0 ? 'text-sky-400' : 'text-rose-400'
                }`}
              >
                {formatCurrencyBRL(data.netWorthCents)}
              </p>
            </div>
          </div>

          {/* Net worth & Bills */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-800/20 p-4 space-y-2 text-xs">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Posição patrimonial
              </h3>
              <div className="flex justify-between">
                <span className="text-slate-300">Saldo em carteiras</span>
                <span className="font-mono-tabular font-semibold text-slate-100">
                  {formatCurrencyBRL(data.totalWalletsCents)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Investimentos</span>
                <span className="font-mono-tabular font-semibold text-emerald-400">
                  {formatCurrencyBRL(data.totalInvestmentsCents)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Dívidas em aberto</span>
                <span className="font-mono-tabular font-semibold text-rose-400">
                  -{formatCurrencyBRL(data.totalDebtsCents)}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-800/20 p-4 space-y-2 text-xs">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Faturas e boletos
              </h3>
              <div className="flex justify-between">
                <span className="text-slate-300">Cartões no mês</span>
                <span className="font-mono-tabular font-semibold text-slate-100">
                  {formatCurrencyBRL(data.bills.cardsMonthSpendCents)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Cartões em aberto</span>
                <span className="font-mono-tabular font-semibold text-amber-300">
                  {formatCurrencyBRL(data.bills.cardsMonthOpenCents)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Boletos em aberto</span>
                <span className="font-mono-tabular font-semibold text-amber-300">
                  {formatCurrencyBRL(data.bills.boletosMonthOpenCents)}
                </span>
              </div>
            </div>
          </div>

          {/* Top Categories */}
          <div>
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Principais categorias de despesa
            </h3>
            {data.analytics.expensesByCategory.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhuma despesa registrada neste mês.</p>
            ) : (
              <div className="space-y-2">
                {data.analytics.expensesByCategory.slice(0, 6).map((cat) => (
                  <div key={cat.categoryId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-200">{cat.categoryName}</span>
                      <span className="font-mono-tabular text-slate-300">
                        {formatCurrencyBRL(cat.totalCents)} ({cat.percentage.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Math.max(2, cat.percentage))}%`,
                          backgroundColor: cat.color || '#3B82F6',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Tags */}
          {data.topTags.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Centros de custo (tags)
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {data.topTags.map((t) => (
                  <div
                    key={t.tag}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-800/25 px-3 py-1.5"
                  >
                    <span className="font-mono text-sky-300">#{t.tag}</span>
                    <span className="font-mono-tabular text-slate-200">
                      {formatCurrencyBRL(t.cents)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="border-t border-slate-800 pt-3 text-[11px] text-slate-500">
            Pagamentos de fatura e transferências entre carteiras são excluídos automaticamente dos
            totais de receita e despesa para evitar dupla contagem.
          </p>
        </div>
      </div>
    </div>
  );
};
