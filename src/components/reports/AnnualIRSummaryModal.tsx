import React, { useMemo } from 'react';
import { Download, Printer, X, FileSpreadsheet } from 'lucide-react';
import { DebtItem, InvestmentItem, Transaction, Wallet } from '../../types/finance';
import { buildAnnualIRCsv, computeAnnualIRSummary } from '../../lib/irSummary';
import { formatCurrencyBRL } from '../../lib/formatters';
import { FxRatesMap } from '../../lib/fxRates';
import { useToast } from '../AppFeedback';

interface AnnualIRSummaryModalProps {
  open: boolean;
  onClose: () => void;
  year: number;
  transactions: Transaction[];
  investments?: InvestmentItem[];
  wallets?: Wallet[];
  debts?: DebtItem[];
  fxRates?: FxRatesMap;
}

export const AnnualIRSummaryModal: React.FC<AnnualIRSummaryModalProps> = ({
  open,
  onClose,
  year,
  transactions,
  investments = [],
  wallets = [],
  debts = [],
  fxRates,
}) => {
  const toast = useToast();

  const summary = useMemo(
    () => computeAnnualIRSummary(year, transactions, investments, wallets, debts, fxRates),
    [year, transactions, investments, wallets, debts, fxRates]
  );

  if (!open) return null;

  const handleDownloadCsv = () => {
    const csv = buildAnnualIRCsv(summary);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resumo-ir-${year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Resumo IR ${year} exportado em CSV.`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-[#111827] border border-slate-800 rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-blue-400" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Resumo Anual para Imposto de Renda ({year})
              </h2>
              <p className="text-xs text-slate-400">
                Consolidado informativo de rendimentos, despesas dedutíveis, bens e dívidas (consulte seu contador).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Rendimentos</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-emerald-400">
                {formatCurrencyBRL(summary.totalIncomeCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Bancos (BRL)</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-white">
                {formatCurrencyBRL(summary.walletsTotalBRLCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Investimentos (atual)</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-blue-400">
                {formatCurrencyBRL(summary.investmentsTotalCents)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-slate-400">Dívidas e ônus</span>
              <p className="mt-1 text-sm font-semibold font-mono-tabular text-rose-400">
                {formatCurrencyBRL(summary.debtsTotalCents)}
              </p>
            </div>
          </div>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
              Rendimentos por categoria ({summary.incomesByCategory.length})
            </h3>
            {summary.incomesByCategory.length === 0 ? (
              <p className="text-slate-500">Nenhuma receita registrada em {year}.</p>
            ) : (
              <div className="divide-y divide-slate-800 rounded-xl border border-slate-800">
                {summary.incomesByCategory.map((item) => (
                  <div key={item.categoryName} className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-slate-200">
                      {item.categoryName} <span className="text-slate-500">({item.count}x)</span>
                    </span>
                    <span className="font-mono-tabular font-semibold text-emerald-400">
                      {formatCurrencyBRL(item.totalCents)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-300">
              Despesas potencialmente dedutíveis ({summary.deductibleExpenses.length})
            </h3>
            {summary.deductibleExpenses.length === 0 ? (
              <p className="text-slate-500">
                Nenhuma categoria de saúde, educação ou previdência identificada em {year}.
              </p>
            ) : (
              <div className="divide-y divide-slate-800 rounded-xl border border-amber-500/30 bg-amber-500/5">
                {summary.deductibleExpenses.map((item) => (
                  <div key={item.categoryName} className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-slate-100">
                      {item.categoryName} <span className="text-slate-400">({item.count}x)</span>
                    </span>
                    <span className="font-mono-tabular font-semibold text-amber-300">
                      {formatCurrencyBRL(item.totalCents)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
              Custo de aquisição vs. posição atual (investimentos)
            </h3>
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 px-3.5 py-3 flex flex-wrap justify-between gap-2">
              <span className="text-slate-300">
                Custo aplicado:{' '}
                <strong className="font-mono-tabular text-white">
                  {formatCurrencyBRL(summary.investmentsInvestedCents)}
                </strong>
              </span>
              <span className="text-slate-300">
                Valor de mercado:{' '}
                <strong className="font-mono-tabular text-blue-400">
                  {formatCurrencyBRL(summary.investmentsTotalCents)}
                </strong>
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
