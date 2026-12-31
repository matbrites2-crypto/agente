import React from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, TrendingUp, X } from 'lucide-react';
import { DuplicateChargePair, FixedBillHike } from '../lib/financialInsights';
import { formatCurrencyBRL, formatDateBR } from '../lib/formatters';

interface DuplicateAndHikePanelProps {
  duplicates: DuplicateChargePair[];
  hikes: FixedBillHike[];
  onDismissDuplicate: (pairId: string) => void;
  onDismissHike: (hikeId: string) => void;
  onOpenTransactions: () => void;
  onAskAssistant: (prompt: string) => void;
  showWhenEmpty?: boolean;
}

export function DuplicateAndHikePanel({
  duplicates,
  hikes,
  onDismissDuplicate,
  onDismissHike,
  onOpenTransactions,
  onAskAssistant,
  showWhenEmpty = false,
}: DuplicateAndHikePanelProps) {
  const hasAny = duplicates.length > 0 || hikes.length > 0;

  if (!hasAny && !showWhenEmpty) {
    return null;
  }

  return (
    <section
      id="duplicidades-reajustes"
      className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100">
            Cobranças duplicadas e reajustes
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Conferência automática para evitar pagar em dobro ou perder aumentos em contas fixas
          </p>
        </div>

        {hasAny && (
          <button
            type="button"
            onClick={onOpenTransactions}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
          >
            Ver lançamentos
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {!hasAny ? (
        <div className="flex items-center gap-2 text-xs text-emerald-300/90 pt-1">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Nenhuma cobrança duplicada ou aumento em conta fixa detectado neste mês.</span>
        </div>
      ) : (
        <ul className="divide-y divide-slate-800/70">
          {duplicates.map((dup) => (
            <li
              key={dup.id}
              className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-slate-100">
                    Possível cobrança duplicada: {dup.description}
                  </p>
                  <p className="text-xs text-slate-400 font-mono-tabular">
                    {formatCurrencyBRL(dup.amountCents)} em {formatDateBR(dup.dateA)} e{' '}
                    {formatDateBR(dup.dateB)} ({dup.categoryName})
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={onOpenTransactions}
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
                >
                  Conferir
                </button>
                <button
                  type="button"
                  onClick={() => onDismissDuplicate(dup.id)}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap"
                  title="Ignorar este aviso"
                >
                  <X className="w-3.5 h-3.5" />
                  Ignorar
                </button>
              </div>
            </li>
          ))}

          {hikes.map((hike) => (
            <li
              key={hike.id}
              className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <TrendingUp className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-slate-100">
                    Aumento em {hike.description}
                  </p>
                  <p className="text-xs text-slate-400 font-mono-tabular">
                    {hike.sourceLabel}: de {formatCurrencyBRL(hike.prevCents)} para{' '}
                    <span className="text-slate-200">{formatCurrencyBRL(hike.currentCents)}</span>{' '}
                    <span className="text-red-400">
                      (+{formatCurrencyBRL(hike.deltaCents)} · +{hike.deltaPct.toFixed(0)}%)
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onAskAssistant(
                      `A conta "${hike.description}" subiu de ${formatCurrencyBRL(
                        hike.prevCents
                      )} para ${formatCurrencyBRL(hike.currentCents)} (+${hike.deltaPct.toFixed(
                        0
                      )}%). O que posso fazer para negociar, trocar de plano ou reduzir esse valor?`
                    )
                  }
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
                >
                  Como reduzir?
                </button>
                <button
                  type="button"
                  onClick={() => onDismissHike(hike.id)}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap"
                  title="Ignorar este aviso"
                >
                  <X className="w-3.5 h-3.5" />
                  Ignorar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
