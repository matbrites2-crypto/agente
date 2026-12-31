import React from 'react';
import { ArrowRight, Check, CheckCircle2, ClipboardCheck } from 'lucide-react';
import {
  ClosingChecklistItem,
  ClosingChecklistManualState,
} from '../lib/financialInsights';

interface MonthlyClosingChecklistProps {
  monthLabel: string;
  items: ClosingChecklistItem[];
  doneCount: number;
  totalCount: number;
  progressPct: number;
  onToggleManual: (key: keyof ClosingChecklistManualState) => void;
  onItemAction: (itemId: string) => void;
  postingRecurring?: boolean;
}

export function MonthlyClosingChecklist({
  monthLabel,
  items,
  doneCount,
  totalCount,
  progressPct,
  onToggleManual,
  onItemAction,
  postingRecurring = false,
}: MonthlyClosingChecklistProps) {
  const allDone = doneCount === totalCount && totalCount > 0;

  return (
    <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
            {allDone ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <ClipboardCheck className="w-4 h-4 text-blue-400 shrink-0" />
            )}
            Fechamento de {monthLabel}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {allDone
              ? 'Tudo conferido neste mês. Você está pronto para o próximo!'
              : 'Passo a passo rápido para deixar suas contas em dia antes do mês virar'}
          </p>
        </div>

        <span className="font-mono-tabular text-xs font-medium text-slate-300 shrink-0">
          {doneCount} de {totalCount} prontos
        </span>
      </div>

      {/* Calm progress bar */}
      <div className="h-1.5 w-full rounded-full bg-[#0B1120] overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            allDone ? 'bg-emerald-500' : 'bg-blue-500'
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <ul className="divide-y divide-slate-800/70">
        {items.map((item) => {
          const isRecurringAction = item.id === 'recurring' && !item.done;
          return (
            <li
              key={item.id}
              className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  disabled={item.autoDone || !item.manualKey}
                  onClick={() => {
                    if (item.manualKey) onToggleManual(item.manualKey);
                  }}
                  aria-label={
                    item.done
                      ? `${item.title} concluído`
                      : `Marcar ${item.title} como concluído`
                  }
                  className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                    item.done
                      ? 'bg-emerald-500 border-emerald-500 text-[#0B1120]'
                      : item.manualKey
                      ? 'border-slate-600 hover:border-blue-400 bg-[#0B1120]'
                      : 'border-slate-700 bg-[#0B1120] opacity-70 cursor-default'
                  }`}
                >
                  {item.done && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                </button>

                <div className="min-w-0 space-y-0.5">
                  <p
                    className={`text-sm font-medium ${
                      item.done ? 'text-slate-400 line-through' : 'text-slate-100'
                    }`}
                  >
                    {item.title}
                  </p>
                  <p className="text-xs text-slate-500">{item.detail}</p>
                </div>
              </div>

              {item.actionLabel && (!item.done || item.id === 'plan') && (
                <button
                  type="button"
                  disabled={isRecurringAction && postingRecurring}
                  onClick={() => onItemAction(item.id)}
                  className="self-start sm:self-auto inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 disabled:opacity-50 whitespace-nowrap shrink-0 pl-8 sm:pl-0"
                >
                  {isRecurringAction && postingRecurring ? 'Lançando...' : item.actionLabel}
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
