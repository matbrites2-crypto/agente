import React, { useMemo, useState } from 'react';
import { Repeat, Power } from 'lucide-react';
import { RecurringTransaction } from '../../types/finance';
import { computeSubscriptionSummary } from '../../lib/subscriptions';
import { formatCurrencyBRL } from '../../lib/formatters';
import { toggleRecurringTransactionActive } from '../../services/firestoreService';
import { useToast } from '../AppFeedback';

interface SubscriptionsPanelProps {
  uid: string;
  recurringTransactions: RecurringTransaction[];
}

export const SubscriptionsPanel: React.FC<SubscriptionsPanelProps> = ({
  uid,
  recurringTransactions,
}) => {
  const toast = useToast();
  const [showAllFixed, setShowAllFixed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const summary = useMemo(
    () => computeSubscriptionSummary(recurringTransactions, showAllFixed),
    [recurringTransactions, showAllFixed]
  );

  const handleToggle = async (item: RecurringTransaction) => {
    setBusyId(item.id);
    try {
      await toggleRecurringTransactionActive(uid, item.id, !item.active);
      toast.success(item.active ? 'Assinatura pausada.' : 'Assinatura reativada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao atualizar assinatura.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Repeat className="w-4 h-4 text-blue-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Painel de Assinaturas e Custo Anual
            </h3>
            <p className="text-xs text-slate-400">
              Agrupa streaming, apps, academias e clubes para enxergar o custo consolidado no ano.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowAllFixed((v) => !v)}
          className="h-8 px-3 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
        >
          {showAllFixed ? 'Somente assinaturas' : 'Ver todas despesas fixas'}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
          <span className="text-slate-400">Itens ativos</span>
          <p className="mt-1 text-base font-semibold font-mono-tabular text-white">
            {summary.activeCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
          <span className="text-slate-400">Custo mensal equivalente</span>
          <p className="mt-1 text-base font-semibold font-mono-tabular text-rose-400">
            {formatCurrencyBRL(summary.totalMonthlyCents)}/mês
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
          <span className="text-slate-400">Impacto anualizado</span>
          <p className="mt-1 text-base font-semibold font-mono-tabular text-amber-400">
            {formatCurrencyBRL(summary.totalAnnualCents)}/ano
          </p>
        </div>
      </div>

      {summary.items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700/80 px-4 py-6 text-center text-xs text-slate-400">
          Nenhuma assinatura identificada automaticamente nas recorrências. Cadastre Netflix, Spotify, academia ou use a categoria &ldquo;Assinaturas&rdquo;.
        </div>
      ) : (
        <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 overflow-hidden">
          {summary.items.map((item) => (
            <div
              key={item.id}
              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs ${
                item.active ? 'bg-slate-900/30' : 'bg-slate-900/10 opacity-60'
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-100 truncate">
                  {item.description}
                  {!item.active && <span className="ml-2 text-slate-500">(pausada)</span>}
                </p>
                <p className="text-slate-400 mt-0.5">
                  {item.categoryName}
                  {item.cardName ? ` · ${item.cardName}` : ''}
                  {item.annualAdjustmentPct && item.annualAdjustmentPct > 0
                    ? ` · Reajuste anual ${item.annualAdjustmentPct}%`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right font-mono-tabular">
                  <p className="font-semibold text-white">
                    {formatCurrencyBRL(item.monthlyEquivalentCents)}/mês
                  </p>
                  <p className="text-slate-400">
                    {formatCurrencyBRL(item.annualCostCents)}/ano
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleToggle(item)}
                  title={item.active ? 'Pausar assinatura' : 'Reativar assinatura'}
                  className="p-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                >
                  <Power className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
