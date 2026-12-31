import React, { useMemo, useState } from 'react';
import { Calculator, CalendarRange, ChevronDown, ChevronUp } from 'lucide-react';
import {
  FutureBillCalendar,
  simulateInstallmentImpact,
} from '../lib/financialInsights';
import { formatCurrencyBRL, getTodaySaoPauloISO, parseBRLInputToCents } from '../lib/formatters';
import { CreditCard } from '../types/finance';

interface FutureCommitmentsPanelProps {
  calendar: FutureBillCalendar;
  cards?: CreditCard[];
  defaultSimulatorOpen?: boolean;
  compact?: boolean;
}

export function FutureCommitmentsPanel({
  calendar,
  cards = [],
  defaultSimulatorOpen = false,
  compact = false,
}: FutureCommitmentsPanelProps) {
  const [simOpen, setSimOpen] = useState(defaultSimulatorOpen);
  const [totalInput, setTotalInput] = useState('');
  const [installments, setInstallments] = useState(6);
  const [startOffset, setStartOffset] = useState(0);
  const [selectedSimCardId, setSelectedSimCardId] = useState('');

  const todayDay = useMemo(() => {
    const iso = getTodaySaoPauloISO();
    return Number(iso.slice(8, 10)) || 1;
  }, []);

  const selectedSimCard = useMemo(
    () => cards.find((c) => c.id === selectedSimCardId) || null,
    [cards, selectedSimCardId]
  );

  const handleSelectSimCard = (cardId: string) => {
    setSelectedSimCardId(cardId);
    const card = cards.find((c) => c.id === cardId);
    if (card && card.closingDay > 0) {
      setStartOffset(todayDay >= card.closingDay ? 1 : 0);
    }
  };

  const parsedTotalCents = useMemo(() => {
    if (!totalInput.trim()) return 0;
    return parseBRLInputToCents(totalInput) ?? 0;
  }, [totalInput]);

  const simulation = useMemo(
    () =>
      parsedTotalCents > 0
        ? simulateInstallmentImpact(calendar, parsedTotalCents, installments, startOffset)
        : null,
    [calendar, parsedTotalCents, installments, startOffset]
  );

  const hasAnyCommitted = calendar.totalCommitted6MonthsCents > 0;
  const maxBarValue = useMemo(() => {
    const vals = calendar.months.map((m) =>
      Math.max(m.totalCommittedCents, m.estimatedIncomeCents)
    );
    return Math.max(10000, ...vals);
  }, [calendar.months]);

  const affectedMap = useMemo(() => {
    const map = new Map<string, { afterCommittedCents: number; afterFreeMarginCents: number }>();
    if (!simulation) return map;
    for (const item of simulation.affectedMonths) {
      map.set(item.key, {
        afterCommittedCents: item.afterCommittedCents,
        afterFreeMarginCents: item.afterFreeMarginCents,
      });
    }
    return map;
  }, [simulation]);

  return (
    <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
            <CalendarRange className="w-4 h-4 text-blue-400 shrink-0" />
            Próximos 6 meses comprometidos
          </h2>
          <p className="text-xs text-slate-400">
            {hasAnyCommitted
              ? calendar.reliefMonth
                ? `Alívio previsto a partir de ${calendar.reliefMonth.label}, quando as parcelas diminuem.`
                : calendar.peakMonth
                ? `Mês mais pesado: ${calendar.peakMonth.label} (${formatCurrencyBRL(
                    calendar.peakMonth.totalCommittedCents
                  )}).`
                : 'Soma de parcelas de cartão, boletos e contas fixas.'
              : 'Nenhuma parcela ou conta fixa prevista para os próximos 6 meses.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSimOpen((v) => !v)}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap shrink-0"
        >
          <Calculator className="w-3.5 h-3.5 text-emerald-400" />
          Cabe essa parcela?
          {simOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          )}
        </button>
      </div>

      {/* 6-month grid */}
      <div
        className={`grid gap-3 ${
          compact ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
        }`}
      >
        {calendar.months.map((m) => {
          const simMonth = affectedMap.get(m.key);
          const displayedCommitted = simMonth
            ? simMonth.afterCommittedCents
            : m.totalCommittedCents;
          const displayedMargin = simMonth
            ? simMonth.afterFreeMarginCents
            : m.freeMarginCents;
          const baseWidthPct = Math.min(
            100,
            Math.max(0, (m.totalCommittedCents / maxBarValue) * 100)
          );
          const simExtraPct =
            simMonth && simulation
              ? Math.min(
                  Math.max(0, 100 - baseWidthPct),
                  (simulation.installmentCents / maxBarValue) * 100
                )
              : 0;
          const isOverIncome =
            calendar.estimatedMonthlyIncomeCents > 0 &&
            displayedCommitted > calendar.estimatedMonthlyIncomeCents;

          return (
            <div
              key={m.key}
              className={`rounded-lg p-3 border space-y-2 transition-colors ${
                simMonth
                  ? isOverIncome
                    ? 'bg-red-950/20 border-red-800/70'
                    : 'bg-blue-950/20 border-blue-800/60'
                  : 'bg-[#0B1120] border-slate-800/80'
              }`}
            >
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-xs font-medium text-slate-300">{m.label}</span>
                {m.itemCount > 0 && (
                  <span className="text-[10px] font-mono-tabular text-slate-500">
                    {m.itemCount} {m.itemCount === 1 ? 'item' : 'itens'}
                  </span>
                )}
              </div>

              <p
                className={`font-mono-tabular text-sm font-semibold ${
                  isOverIncome ? 'text-red-400' : 'text-slate-100'
                }`}
              >
                {formatCurrencyBRL(displayedCommitted)}
              </p>

              {/* Stacked bar: existing committed + simulated installment */}
              <div className="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden flex">
                {baseWidthPct > 0 && (
                  <div
                    className={`h-full transition-all duration-300 ${
                      isOverIncome && !simMonth ? 'bg-red-500' : 'bg-blue-500'
                    }`}
                    style={{ width: `${baseWidthPct}%` }}
                  />
                )}
                {simExtraPct > 0 && (
                  <div
                    className={`h-full transition-all duration-300 ${
                      isOverIncome ? 'bg-red-500' : 'bg-amber-400'
                    }`}
                    style={{ width: `${simExtraPct}%` }}
                  />
                )}
              </div>

              <div className="space-y-0.5 text-[10px] font-mono-tabular text-slate-500">
                {m.cardInstallmentsCents > 0 && (
                  <p className="truncate">
                    Cartão: {formatCurrencyBRL(m.cardInstallmentsCents)}
                  </p>
                )}
                {m.boletosCents > 0 && (
                  <p className="truncate">Boletos: {formatCurrencyBRL(m.boletosCents)}</p>
                )}
                {m.recurringExpensesCents > 0 && (
                  <p className="truncate">Fixas: {formatCurrencyBRL(m.recurringExpensesCents)}</p>
                )}
                {m.totalCommittedCents === 0 && !simMonth && <p>Livre até agora</p>}
                {calendar.estimatedMonthlyIncomeCents > 0 && (
                  <p
                    className={`pt-0.5 font-medium ${
                      displayedMargin < 0 ? 'text-red-400' : 'text-emerald-400/90'
                    }`}
                  >
                    {displayedMargin < 0
                      ? `Falta ${formatCurrencyBRL(Math.abs(displayedMargin))}`
                      : `Livre ${formatCurrencyBRL(displayedMargin)}`}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer note */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono-tabular">
        <span>
          Total nos 6 meses: {formatCurrencyBRL(calendar.totalCommitted6MonthsCents)}
        </span>
        <span>
          {calendar.estimatedMonthlyIncomeCents > 0
            ? `${calendar.incomeSourceLabel}: ${formatCurrencyBRL(
                calendar.estimatedMonthlyIncomeCents
              )}/mês`
            : 'Cadastre receitas para estimar sua margem livre mensal'}
        </span>
      </div>

      {/* Interactive "Cabe essa parcela?" simulator */}
      {simOpen && (
        <div className="pt-4 border-t border-slate-800/80 space-y-4">
          <div className={`grid grid-cols-1 gap-3 items-end ${cards.length > 0 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Valor total da compra (R$)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={totalInput}
                onChange={(e) => setTotalInput(e.target.value)}
                placeholder="Ex.: 1.800,00"
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Número de parcelas
              </label>
              <select
                value={installments}
                onChange={(e) => setInstallments(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              >
                {[1, 2, 3, 4, 5, 6, 8, 10, 12, 18, 24].map((n) => (
                  <option key={n} value={n}>
                    {n}x
                  </option>
                ))}
              </select>
            </div>

            {cards.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Cartão (opcional)
                </label>
                <select
                  value={selectedSimCardId}
                  onChange={(e) => handleSelectSimCard(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                >
                  <option value="">Sem cartão específico</option>
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}{c.closingDay > 0 ? ` (fecha dia ${c.closingDay})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Primeira parcela em
              </label>
              <select
                value={startOffset}
                onChange={(e) => setStartOffset(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                {calendar.months.slice(0, 4).map((m, idx) => (
                  <option key={m.key} value={idx}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedSimCard && selectedSimCard.closingDay > 0 && (
            <p className="text-[11px] text-slate-400">
              {todayDay >= selectedSimCard.closingDay
                ? `Como hoje (dia ${todayDay}) já passou do fechamento dia ${selectedSimCard.closingDay} do cartão ${selectedSimCard.name}, a primeira parcela foi deslocada para o próximo mês.`
                : `O cartão ${selectedSimCard.name} fecha dia ${selectedSimCard.closingDay}. Comprando hoje (dia ${todayDay}), a primeira parcela entra nesta fatura.`}
            </p>
          )}

          {simulation && (
            <div
              className={`rounded-lg border p-4 space-y-1.5 ${
                simulation.verdict === 'fits'
                  ? 'bg-emerald-950/30 border-emerald-800/70'
                  : simulation.verdict === 'tight'
                  ? 'bg-amber-950/30 border-amber-800/70'
                  : simulation.verdict === 'over'
                  ? 'bg-red-950/30 border-red-800/70'
                  : 'bg-[#0B1120] border-slate-800'
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p
                  className={`text-sm font-semibold ${
                    simulation.verdict === 'fits'
                      ? 'text-emerald-300'
                      : simulation.verdict === 'tight'
                      ? 'text-amber-300'
                      : simulation.verdict === 'over'
                      ? 'text-red-300'
                      : 'text-slate-100'
                  }`}
                >
                  {simulation.verdictTitle}
                </p>
                <span className="font-mono-tabular text-xs font-medium text-slate-200">
                  +{formatCurrencyBRL(simulation.installmentCents)}/mês
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{simulation.verdictDetail}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
