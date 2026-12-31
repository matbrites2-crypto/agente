import React, { useState } from 'react';
import { ArrowRight, Check, Scissors, Sparkles } from 'lucide-react';
import { formatCurrencyBRL, getFullMonthLabel } from '../lib/formatters';
import { CutRecommendation, SpendingDiagnosticReport } from '../lib/spendingAgent';
import { AppTab } from '../types/finance';

interface SpendingAgentPanelProps {
  diagnostic: SpendingDiagnosticReport;
  selectedMonth: number;
  selectedYear: number;
  compact?: boolean;
  onNavigateTab: (tab: AppTab) => void;
  onAskAssistant: (prompt: string) => void;
  onOpenRecurring?: () => void;
  onShowDetails?: () => void;
  onApplyCategoryLimit?: (
    categoryId: string,
    categoryName: string,
    limitCents: number
  ) => Promise<void>;
}

function RuleBar({
  label,
  valueCents,
  pct,
  targetPct,
  targetCents,
  hasIncome,
  barColor,
  isOverTarget,
}: {
  label: string;
  valueCents: number;
  pct: number;
  targetPct: number;
  targetCents: number;
  hasIncome: boolean;
  barColor: string;
  isOverTarget: boolean;
}) {
  const clampedWidth = Math.min(100, Math.max(0, pct));

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-slate-200">{label}</span>
        <span className="font-mono-tabular text-slate-100">
          {formatCurrencyBRL(valueCents)}{' '}
          <span className={isOverTarget ? 'text-amber-300' : 'text-slate-400'}>
            ({pct.toFixed(0)}%)
          </span>
        </span>
      </div>

      <div className="relative h-2 w-full rounded-full bg-[#0B1120] overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${barColor}`}
          style={{ width: `${clampedWidth}%` }}
        />
        {hasIncome && targetPct > 0 && targetPct < 100 && (
          <div
            className="absolute top-0 bottom-0 w-px bg-slate-400/70"
            style={{ left: `${targetPct}%` }}
            title={`Ideal: ${targetPct}%`}
          />
        )}
      </div>

      <p className="text-[11px] text-slate-500 font-mono-tabular">
        {hasIncome
          ? `Ideal (${targetPct}%): ${formatCurrencyBRL(targetCents)}`
          : 'Adicione suas entradas para comparar'}
      </p>
    </div>
  );
}

export function SpendingAgentPanel({
  diagnostic,
  selectedMonth,
  selectedYear,
  compact = false,
  onNavigateTab,
  onAskAssistant,
  onOpenRecurring,
  onShowDetails,
  onApplyCategoryLimit,
}: SpendingAgentPanelProps) {
  const [applyingRecId, setApplyingRecId] = useState<string | null>(null);
  const [appliedRecIds, setAppliedRecIds] = useState<Record<string, boolean>>({});
  const monthLabel = getFullMonthLabel(selectedYear, selectedMonth);

  const handleRecommendationClick = (rec: CutRecommendation) => {
    if (rec.actionTab === 'assistant') {
      onAskAssistant(rec.aiPrompt);
      return;
    }
    if (rec.id === 'rec-subscriptions' && onOpenRecurring) {
      onOpenRecurring();
      return;
    }
    onNavigateTab(rec.actionTab);
  };

  const handleApplyLimit = async (rec: CutRecommendation) => {
    if (!rec.suggestedLimit || !onApplyCategoryLimit || applyingRecId) return;
    setApplyingRecId(rec.id);
    try {
      await onApplyCategoryLimit(
        rec.suggestedLimit.categoryId,
        rec.suggestedLimit.categoryName,
        rec.suggestedLimit.limitCents
      );
      setAppliedRecIds((prev) => ({ ...prev, [rec.id]: true }));
    } finally {
      setApplyingRecId(null);
    }
  };

  if (compact) {
    const topRecs = diagnostic.recommendations.slice(0, 3);
    const totalBase =
      diagnostic.expenseGroups.essentialsCents +
      diagnostic.expenseGroups.discretionaryCents +
      diagnostic.expenseGroups.otherCents +
      Math.max(0, diagnostic.rule503020.savingsCents);
    const essWidth = totalBase > 0 ? (diagnostic.expenseGroups.essentialsCents / totalBase) * 100 : 0;
    const discWidth =
      totalBase > 0 ? (diagnostic.expenseGroups.discretionaryCents / totalBase) * 100 : 0;
    const otherWidth = totalBase > 0 ? (diagnostic.expenseGroups.otherCents / totalBase) * 100 : 0;
    const saveWidth =
      totalBase > 0 ? (Math.max(0, diagnostic.rule503020.savingsCents) / totalBase) * 100 : 0;

    return (
      <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 flex flex-col justify-between gap-5">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Onde cortar para economizar
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {!diagnostic.hasData
                  ? 'Lance seus gastos para ver onde economizar'
                  : diagnostic.totalPotentialMonthlySavingsCents > 0
                  ? `Dá para economizar até ${formatCurrencyBRL(
                      diagnostic.totalPotentialMonthlySavingsCents
                    )} neste mês`
                  : 'Seus gastos estão sem excessos graves neste mês'}
              </p>
            </div>
            {onShowDetails && diagnostic.hasData && (
              <button
                type="button"
                onClick={onShowDetails}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
              >
                Ver análise
              </button>
            )}
          </div>

          {diagnostic.hasData && (
            <>
              {/* Calm 1-line spending pace check for current month */}
              {diagnostic.paceSummary && (
                <p
                  className={`text-xs font-mono-tabular ${
                    diagnostic.paceSummary.status === 'fast' ? 'text-amber-300' : 'text-slate-400'
                  }`}
                >
                  {diagnostic.paceSummary.message}
                </p>
              )}

              {/* Single easy-to-read visual bar */}
              <div className="space-y-2">
                <div className="flex h-3 w-full rounded-full overflow-hidden bg-[#0B1120]">
                  {essWidth > 0 && (
                    <div
                      className="bg-blue-500 h-full transition-all duration-300"
                      style={{ width: `${essWidth}%` }}
                      title={`Essenciais: ${formatCurrencyBRL(diagnostic.expenseGroups.essentialsCents)}`}
                    />
                  )}
                  {discWidth > 0 && (
                    <div
                      className="bg-amber-400 h-full transition-all duration-300"
                      style={{ width: `${discWidth}%` }}
                      title={`Gastos extras: ${formatCurrencyBRL(diagnostic.expenseGroups.discretionaryCents)}`}
                    />
                  )}
                  {otherWidth > 0 && (
                    <div
                      className="bg-slate-600 h-full transition-all duration-300"
                      style={{ width: `${otherWidth}%` }}
                      title={`Outros: ${formatCurrencyBRL(diagnostic.expenseGroups.otherCents)}`}
                    />
                  )}
                  {saveWidth > 0 && (
                    <div
                      className="bg-emerald-500 h-full transition-all duration-300"
                      style={{ width: `${saveWidth}%` }}
                      title={`Sobrou: ${formatCurrencyBRL(Math.max(0, diagnostic.rule503020.savingsCents))}`}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-500 shrink-0" />
                    Essenciais:{' '}
                    <span className="font-mono-tabular font-medium text-slate-100">
                      {formatCurrencyBRL(diagnostic.expenseGroups.essentialsCents)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 shrink-0" />
                    Extras:{' '}
                    <span className="font-mono-tabular font-medium text-slate-100">
                      {formatCurrencyBRL(diagnostic.expenseGroups.discretionaryCents)}
                    </span>
                  </span>
                  {diagnostic.rule503020.hasIncome && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 shrink-0" />
                      Sobrou:{' '}
                      <span className="font-mono-tabular font-medium text-slate-100">
                        {formatCurrencyBRL(Math.max(0, diagnostic.rule503020.savingsCents))}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Top 3 plain recommendations with 1-click limit action */}
              {topRecs.length > 0 ? (
                <ul className="divide-y divide-slate-800/70 pt-1">
                  {topRecs.map((rec) => {
                    const isApplied = Boolean(appliedRecIds[rec.id]);
                    const isApplying = applyingRecId === rec.id;

                    return (
                      <li
                        key={rec.id}
                        className="py-3 first:pt-2 last:pb-0 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium text-slate-100">{rec.title}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <button
                              type="button"
                              onClick={() => handleRecommendationClick(rec)}
                              className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                            >
                              {rec.actionLabel}
                              <ArrowRight className="w-3 h-3" />
                            </button>

                            {rec.suggestedLimit && onApplyCategoryLimit && (
                              <button
                                type="button"
                                disabled={isApplying || isApplied}
                                onClick={() => handleApplyLimit(rec)}
                                className={`inline-flex items-center gap-1 text-xs font-medium transition-colors ${
                                  isApplied
                                    ? 'text-emerald-400'
                                    : 'text-emerald-300 hover:text-emerald-200 disabled:opacity-50'
                                }`}
                              >
                                {isApplied ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    Teto salvo
                                  </>
                                ) : isApplying ? (
                                  'Salvando teto...'
                                ) : (
                                  `Criar teto ${formatCurrencyBRL(rec.suggestedLimit.limitCents)}`
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                        {rec.monthlySavingsCents > 0 && (
                          <span className="font-mono-tabular text-xs font-semibold text-emerald-400 whitespace-nowrap shrink-0 pt-0.5">
                            +{formatCurrencyBRL(rec.monthlySavingsCents)}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-slate-400 pt-2">
                  Você não tem gastos repetidos ou categorias estouradas neste mês.
                </p>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            onAskAssistant(
              `Faça um raio-X simples dos meus gastos em ${monthLabel} e diga de forma direta onde posso parar de gastar para sobrar mais dinheiro.`
            )
          }
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Pedir plano de economia à IA
        </button>
      </section>
    );
  }

  return (
    <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-6">
      {/* Header & Main Diagnostic Headline */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <Scissors className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Análise completa de gastos e cortes ({monthLabel})
            </h2>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed">{diagnostic.headlineText}</p>
          {diagnostic.paceSummary && (
            <p
              className={`text-xs font-mono-tabular pt-0.5 ${
                diagnostic.paceSummary.status === 'fast' ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              {diagnostic.paceSummary.message}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            onAskAssistant(
              `Faça um raio-X completo dos meus gastos em ${monthLabel}, compare com a regra 50/30/20 e monte um plano objetivo de onde cortar para eu ter um financeiro saudável.`
            )
          }
          className="self-start lg:self-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Pedir plano de ação à IA
        </button>
      </div>

      {!diagnostic.hasData ? (
        <div className="pt-4 border-t border-slate-800/80 text-xs text-slate-400">
          Assim que você lançar despesas e receitas deste mês, verá aqui a divisão entre gastos
          essenciais e extras, compras repetidas e oportunidades reais de economia.
        </div>
      ) : (
        <>
          {/* Summary Metrics Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-800/80">
            <div className="space-y-1">
              <span className="text-xs text-slate-400">Economia possível no mês</span>
              <p className="font-mono-tabular text-xl font-semibold text-emerald-400">
                {formatCurrencyBRL(diagnostic.totalPotentialMonthlySavingsCents)}
              </p>
              <span className="text-[11px] text-slate-500">
                Estimativa baseada nos seus lançamentos
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-xs text-slate-400">Gastos extras (cortáveis)</span>
              <p className="font-mono-tabular text-xl font-semibold text-amber-300">
                {formatCurrencyBRL(diagnostic.expenseGroups.discretionaryCents)}
              </p>
              <span className="text-[11px] text-slate-500 font-mono-tabular">
                {diagnostic.expenseGroups.discretionarySharePct.toFixed(0)}% de tudo o que você
                gastou
              </span>
            </div>

            <div className="space-y-1">
              <span className="text-xs text-slate-400">Sobra prevista após cortes</span>
              <p
                className={`font-mono-tabular text-xl font-semibold ${
                  diagnostic.projectedResultAfterCutsCents >= 0
                    ? 'text-blue-400'
                    : 'text-red-400'
                }`}
              >
                {formatCurrencyBRL(diagnostic.projectedResultAfterCutsCents)}
              </p>
              <span className="text-[11px] text-slate-500 font-mono-tabular">
                {diagnostic.rule503020.hasIncome
                  ? `${diagnostic.projectedSavingsRateAfterCutsPct.toFixed(0)}% do que entrou`
                  : 'Adicione suas receitas para calcular'}
              </span>
            </div>
          </div>

          {/* 50 / 30 / 20 Distribution */}
          <div className="pt-4 border-t border-slate-800/80 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-200">
                Divisão ideal da renda (50% essenciais · 30% extras · 20% guardar)
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <RuleBar
                label="Essenciais"
                valueCents={diagnostic.rule503020.essentialsCents}
                pct={diagnostic.rule503020.essentialsPct}
                targetPct={50}
                targetCents={diagnostic.rule503020.essentialsTargetCents}
                hasIncome={diagnostic.rule503020.hasIncome}
                barColor={
                  diagnostic.rule503020.hasIncome && diagnostic.rule503020.essentialsPct > 55
                    ? 'bg-amber-500'
                    : 'bg-blue-500'
                }
                isOverTarget={
                  diagnostic.rule503020.hasIncome && diagnostic.rule503020.essentialsPct > 50
                }
              />
              <RuleBar
                label="Gastos extras"
                valueCents={diagnostic.rule503020.discretionaryCents}
                pct={diagnostic.rule503020.discretionaryPct}
                targetPct={30}
                targetCents={diagnostic.rule503020.discretionaryTargetCents}
                hasIncome={diagnostic.rule503020.hasIncome}
                barColor={
                  diagnostic.rule503020.hasIncome && diagnostic.rule503020.discretionaryPct > 30
                    ? 'bg-red-500'
                    : 'bg-amber-500'
                }
                isOverTarget={
                  diagnostic.rule503020.hasIncome && diagnostic.rule503020.discretionaryPct > 30
                }
              />
              <RuleBar
                label="Guardado / sobrou"
                valueCents={Math.max(0, diagnostic.rule503020.savingsCents)}
                pct={Math.max(0, diagnostic.rule503020.savingsPct)}
                targetPct={20}
                targetCents={diagnostic.rule503020.savingsTargetCents}
                hasIncome={diagnostic.rule503020.hasIncome}
                barColor={
                  diagnostic.rule503020.hasIncome && diagnostic.rule503020.savingsPct >= 20
                    ? 'bg-emerald-500'
                    : diagnostic.rule503020.savingsCents < 0
                    ? 'bg-red-500'
                    : 'bg-indigo-500'
                }
                isOverTarget={false}
              />
            </div>

            {diagnostic.expenseGroups.otherCents > 0 && (
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                Outros gastos sem classificação automática:{' '}
                {formatCurrencyBRL(diagnostic.expenseGroups.otherCents)} (
                {diagnostic.expenseGroups.otherSharePct.toFixed(0)}% das despesas). Você pode
                ajustar em Categorias ou no próprio lançamento.
              </p>
            )}
          </div>

          {/* Recommendations & Merchant Leaks Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-800/80">
            <div className="lg:col-span-7 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-200">Onde cortar primeiro</h3>

              {diagnostic.recommendations.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  Nenhum excesso ou gasto repetitivo relevante encontrado neste mês.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {diagnostic.recommendations.map((rec) => {
                    const isApplied = Boolean(appliedRecIds[rec.id]);
                    const isApplying = applyingRecId === rec.id;

                    return (
                      <li
                        key={rec.id}
                        className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <p className="text-sm font-medium text-slate-100">{rec.title}</p>
                          <p className="text-xs text-slate-400 leading-relaxed">{rec.reason}</p>
                          <div className="flex flex-wrap items-center gap-3 pt-0.5">
                            <button
                              type="button"
                              onClick={() => handleRecommendationClick(rec)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                            >
                              {rec.actionLabel}
                              <ArrowRight className="w-3 h-3" />
                            </button>

                            {rec.suggestedLimit && onApplyCategoryLimit && (
                              <button
                                type="button"
                                disabled={isApplying || isApplied}
                                onClick={() => handleApplyLimit(rec)}
                                className={`inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${
                                  isApplied
                                    ? 'text-emerald-400'
                                    : 'text-emerald-300 hover:text-emerald-200 disabled:opacity-50'
                                }`}
                              >
                                {isApplied ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    Teto salvo em {rec.suggestedLimit.categoryName}
                                  </>
                                ) : isApplying ? (
                                  'Salvando...'
                                ) : (
                                  `Definir teto ${formatCurrencyBRL(
                                    rec.suggestedLimit.limitCents
                                  )} em ${rec.suggestedLimit.categoryName}`
                                )}
                              </button>
                            )}

                            {rec.actionTab !== 'assistant' && (
                              <button
                                type="button"
                                onClick={() => onAskAssistant(rec.aiPrompt)}
                                className="text-[11px] font-medium text-slate-400 hover:text-slate-200"
                              >
                                Perguntar à IA
                              </button>
                            )}
                          </div>
                        </div>

                        {rec.monthlySavingsCents > 0 && (
                          <div className="sm:text-right shrink-0">
                            <span className="block text-[11px] text-slate-500">Economia est.</span>
                            <span className="font-mono-tabular text-sm font-semibold text-emerald-400 whitespace-nowrap">
                              {formatCurrencyBRL(rec.monthlySavingsCents)}/mês
                            </span>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="lg:col-span-5 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-200">Compras repetidas no mês</h3>

              {diagnostic.merchantLeaks.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  Nenhuma compra repetida relevante encontrada neste mês.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-[11px] text-slate-500">
                        <th className="py-2 pr-2 font-medium">Local</th>
                        <th className="py-2 px-2 font-medium text-right">Vezes</th>
                        <th className="py-2 pl-2 font-medium text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {diagnostic.merchantLeaks.map((leak) => (
                        <tr key={leak.key}>
                          <td className="py-2.5 pr-2 min-w-0">
                            <p className="text-slate-200 truncate max-w-[180px]">{leak.label}</p>
                            <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                              {leak.group === 'nao_essencial'
                                ? 'Extra'
                                : leak.group === 'essencial'
                                ? 'Essencial'
                                : 'Outros'}{' '}
                              · Média {formatCurrencyBRL(leak.avgTicketCents)}
                            </p>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-300">
                            {leak.count}x
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono-tabular font-medium text-slate-100 whitespace-nowrap">
                            {formatCurrencyBRL(leak.totalCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
