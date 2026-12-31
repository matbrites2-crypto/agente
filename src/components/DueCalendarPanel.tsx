import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Landmark,
  Plus,
  Receipt,
  Repeat,
} from 'lucide-react';
import {
  CreditCard,
  DebtItem,
  RecurringTransaction,
  Transaction,
} from '../types/finance';
import {
  formatCurrencyBRL,
  getFullMonthLabel,
  getTodaySaoPauloISO,
} from '../lib/formatters';
import { isBoletoTransaction } from '../lib/importIntelligence';
import { toggleBoletoPaid } from '../services/firestoreService';
import { useToast } from './AppFeedback';

interface DueCalendarPanelProps {
  uid: string;
  selectedMonth: number;
  selectedYear: number;
  transactions: Transaction[];
  cards: CreditCard[];
  debts: DebtItem[];
  recurringTransactions: RecurringTransaction[];
  onQuickLaunch?: (preset?: { date?: string; description?: string; amountCents?: number; type?: 'income' | 'expense' }) => void;
}

type CalendarEventKind = 'boleto' | 'card' | 'debt' | 'recurring_expense' | 'recurring_income';

interface CalendarEvent {
  id: string;
  day: number;
  kind: CalendarEventKind;
  title: string;
  amountCents: number;
  paid?: boolean;
  subtitle: string;
  rawTx?: Transaction;
}

const WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export const DueCalendarPanel: React.FC<DueCalendarPanelProps> = ({
  uid,
  selectedMonth,
  selectedYear,
  transactions,
  cards,
  debts,
  recurringTransactions,
  onQuickLaunch,
}) => {
  const toast = useToast();
  const todayISO = getTodaySaoPauloISO();
  const monthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const daysInMonth = new Date(selectedYear, selectedMonth, 0).getDate();
  const firstWeekday = new Date(selectedYear, selectedMonth - 1, 1).getDay();

  const defaultDay = todayISO.startsWith(monthKey) ? Number(todayISO.slice(8, 10)) : 1;
  const [selectedDay, setSelectedDay] = useState<number>(defaultDay);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const events = useMemo<CalendarEvent[]>(() => {
    const out: CalendarEvent[] = [];

    // 1. Boletos in selected month
    for (const tx of transactions) {
      if (!tx.date.startsWith(monthKey)) continue;
      if (!isBoletoTransaction(tx)) continue;
      const day = Math.max(1, Math.min(daysInMonth, Number(tx.date.slice(8, 10)) || 1));
      out.push({
        id: `boleto-${tx.id}`,
        day,
        kind: 'boleto',
        title: tx.description,
        amountCents: tx.amountCents,
        paid: Boolean(tx.boletoPaid),
        subtitle: tx.boletoPaid ? 'Boleto pago' : 'Boleto pendente',
        rawTx: tx,
      });
    }

    // 2. Credit card invoice due dates
    for (const card of cards) {
      if (!card.dueDay || card.dueDay <= 0) continue;
      const day = Math.max(1, Math.min(daysInMonth, Math.trunc(card.dueDay)));
      const monthCharges = transactions
        .filter((tx) => tx.cardId === card.id && tx.type === 'expense' && tx.date.startsWith(monthKey) && !tx.isInvoicePayment)
        .reduce((acc, tx) => acc + tx.amountCents, 0);
      const monthPayments = transactions
        .filter((tx) => tx.cardId === card.id && tx.isInvoicePayment && (tx.invoiceMonthKey === monthKey || tx.date.startsWith(monthKey)))
        .reduce((acc, tx) => acc + tx.amountCents, 0);
      const openCents = Math.max(0, monthCharges - monthPayments);
      if (monthCharges === 0 && openCents === 0) continue;
      out.push({
        id: `card-${card.id}`,
        day,
        kind: 'card',
        title: `Fatura ${card.name}`,
        amountCents: openCents > 0 ? openCents : monthCharges,
        paid: openCents === 0 && monthCharges > 0,
        subtitle: openCents === 0 ? 'Fatura quitada' : `Vence dia ${day}`,
      });
    }

    // 3. Debts with due day
    for (const debt of debts) {
      if (!debt.dueDay || debt.dueDay <= 0 || debt.balanceCents <= 0) continue;
      const day = Math.max(1, Math.min(daysInMonth, Math.trunc(debt.dueDay)));
      out.push({
        id: `debt-${debt.id}`,
        day,
        kind: 'debt',
        title: debt.name,
        amountCents: debt.minPaymentCents > 0 ? debt.minPaymentCents : debt.balanceCents,
        subtitle: `Parcela de dívida · Juros ${debt.monthlyInterestPct.toFixed(2)}% a.m.`,
      });
    }

    // 4. Active recurring items not already generated for this month
    for (const rec of recurringTransactions) {
      if (!rec.active) continue;
      if (rec.frequency === 'yearly' && rec.targetMonth && rec.targetMonth !== selectedMonth) {
        continue;
      }
      const alreadyGenerated = rec.lastGeneratedMonth === monthKey;
      const day = Math.max(1, Math.min(daysInMonth, Math.trunc(rec.dayOfMonth || 1)));
      out.push({
        id: `rec-${rec.id}`,
        day,
        kind: rec.type === 'income' ? 'recurring_income' : 'recurring_expense',
        title: rec.description,
        amountCents: rec.amountCents,
        paid: alreadyGenerated,
        subtitle: alreadyGenerated
          ? 'Recorrência já lançada'
          : rec.type === 'income'
            ? 'Entrada recorrente prevista'
            : 'Saída recorrente prevista',
      });
    }

    return out;
  }, [transactions, cards, debts, recurringTransactions, monthKey, daysInMonth, selectedMonth]);

  const eventsByDay = useMemo(() => {
    const map = new Map<number, CalendarEvent[]>();
    for (const ev of events) {
      const list = map.get(ev.day) ?? [];
      list.push(ev);
      map.set(ev.day, list);
    }
    return map;
  }, [events]);

  const activeDay = Math.min(selectedDay, daysInMonth);
  const activeDayEvents = eventsByDay.get(activeDay) ?? [];

  const totalPendingOutCents = events
    .filter((e) => e.kind !== 'recurring_income' && !e.paid)
    .reduce((acc, e) => acc + e.amountCents, 0);
  const totalExpectedInCents = events
    .filter((e) => e.kind === 'recurring_income' && !e.paid)
    .reduce((acc, e) => acc + e.amountCents, 0);

  const handleToggleBoleto = async (tx: Transaction) => {
    setTogglingId(tx.id);
    try {
      const nextPaid = !tx.boletoPaid;
      await toggleBoletoPaid(uid, tx.id, nextPaid);
      toast.success(nextPaid ? 'Boleto marcado como pago.' : 'Boleto reaberto.');
    } catch {
      toast.error('Não foi possível atualizar o status do boleto.');
    } finally {
      setTogglingId(null);
    }
  };

  const dotColorForKind = (ev: CalendarEvent) => {
    if (ev.paid) return 'bg-emerald-500';
    switch (ev.kind) {
      case 'boleto':
        return 'bg-amber-400';
      case 'card':
        return 'bg-rose-400';
      case 'debt':
        return 'bg-orange-400';
      case 'recurring_income':
        return 'bg-emerald-400';
      default:
        return 'bg-sky-400';
    }
  };

  const iconForKind = (kind: CalendarEventKind) => {
    switch (kind) {
      case 'boleto':
        return Receipt;
      case 'card':
        return CreditCardIcon;
      case 'debt':
        return Landmark;
      default:
        return Repeat;
    }
  };

  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  return (
    <div className="space-y-4">
      {/* Header Summary */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CalendarDays className="h-3.5 w-3.5 text-sky-400" />
            Competência
          </div>
          <p className="mt-1 text-base font-semibold text-slate-100">
            {getFullMonthLabel(selectedYear, selectedMonth)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <p className="text-xs text-slate-400">Compromissos pendentes no mês</p>
          <p
            data-nexo-currency="true"
            className="mt-1 text-base font-semibold font-mono-tabular text-rose-400"
          >
            {formatCurrencyBRL(totalPendingOutCents)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <p className="text-xs text-slate-400">Entradas recorrentes previstas</p>
          <p
            data-nexo-currency="true"
            className="mt-1 text-base font-semibold font-mono-tabular text-emerald-400"
          >
            {formatCurrencyBRL(totalExpectedInCents)}
          </p>
        </div>
      </div>

      {/* Calendar + Day detail */}
      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl border border-slate-800/90 bg-[#111827] p-4">
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-slate-400 mb-2">
            {WEEKDAYS_PT.map((wd) => (
              <div key={wd} className="py-1">
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {cells.map((day, idx) => {
              if (day === null) {
                return <div key={`empty-${idx}`} className="h-14 sm:h-16" />;
              }
              const dayIso = `${monthKey}-${String(day).padStart(2, '0')}`;
              const isToday = dayIso === todayISO;
              const isSelected = day === activeDay;
              const dayEvents = eventsByDay.get(day) ?? [];
              const hasPending = dayEvents.some((e) => !e.paid && e.kind !== 'recurring_income');

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelectedDay(day)}
                  className={`flex h-14 sm:h-16 flex-col items-start justify-between rounded-xl border p-1.5 sm:p-2 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-emerald-500/70 bg-emerald-950/25'
                      : isToday
                        ? 'border-sky-500/50 bg-slate-800/50'
                        : 'border-slate-800/80 bg-slate-800/20 hover:bg-slate-800/50'
                  }`}
                >
                  <span
                    className={`text-xs font-mono-tabular font-semibold ${
                      isToday ? 'text-sky-400' : hasPending ? 'text-slate-100' : 'text-slate-400'
                    }`}
                  >
                    {day}
                  </span>
                  {dayEvents.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      {dayEvents.slice(0, 4).map((ev) => (
                        <span
                          key={ev.id}
                          className={`h-1.5 w-1.5 rounded-full ${dotColorForKind(ev)}`}
                          title={ev.title}
                        />
                      ))}
                      {dayEvents.length > 4 && (
                        <span className="text-[9px] text-slate-400">+{dayEvents.length - 4}</span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-800/70 pt-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" /> Boleto
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-400" /> Fatura
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-orange-400" /> Dívida
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-400" /> Recorrência
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> Pago / Entrada
            </span>
          </div>
        </div>

        {/* Day Detail Panel */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#111827] p-4 flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-800/70 pb-3">
            <div>
              <p className="text-xs text-slate-400">Eventos do dia</p>
              <h3 className="text-base font-semibold font-mono-tabular text-slate-100">
                {String(activeDay).padStart(2, '0')}/{String(selectedMonth).padStart(2, '0')}/{selectedYear}
              </h3>
            </div>
            {onQuickLaunch && (
              <button
                type="button"
                onClick={() =>
                  onQuickLaunch({
                    date: `${monthKey}-${String(activeDay).padStart(2, '0')}`,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Lançar
              </button>
            )}
          </div>

          <div className="mt-3 flex-1 space-y-2.5">
            {activeDayEvents.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Nenhum vencimento ou recorrência neste dia.
              </p>
            ) : (
              activeDayEvents.map((ev) => {
                const Icon = iconForKind(ev.kind);
                return (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-slate-800 bg-slate-800/30 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-100 truncate">
                            {ev.title}
                          </p>
                          <p className="text-[11px] text-slate-400">{ev.subtitle}</p>
                        </div>
                      </div>
                      <p
                        data-nexo-currency="true"
                        className={`text-sm font-semibold font-mono-tabular whitespace-nowrap ${
                          ev.kind === 'recurring_income'
                            ? 'text-emerald-400'
                            : ev.paid
                              ? 'text-slate-400 line-through'
                              : 'text-rose-400'
                        }`}
                      >
                        {formatCurrencyBRL(ev.amountCents)}
                      </p>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      {ev.rawTx && (
                        <button
                          type="button"
                          disabled={togglingId === ev.rawTx.id}
                          onClick={() => handleToggleBoleto(ev.rawTx!)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-950/50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {ev.paid ? 'Reabrir' : 'Marcar pago'}
                        </button>
                      )}
                      {!ev.rawTx && !ev.paid && onQuickLaunch && (
                        <button
                          type="button"
                          onClick={() =>
                            onQuickLaunch({
                              date: `${monthKey}-${String(activeDay).padStart(2, '0')}`,
                              description: ev.title,
                              amountCents: ev.amountCents,
                              type: ev.kind === 'recurring_income' ? 'income' : 'expense',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Lançar agora
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
