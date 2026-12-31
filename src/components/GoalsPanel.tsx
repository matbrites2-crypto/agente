import React, { useMemo, useState } from 'react';
import { Check, CheckCircle2, Flag, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useConfirm, useToast } from './AppFeedback';
import { CATEGORY_COLOR_PRESETS } from '../lib/defaultCategories';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  contributeToGoal,
  createGoal,
  deleteGoal,
  updateGoal,
} from '../services/firestoreService';
import { FinancialGoal, Transaction } from '../types/finance';

interface GoalsPanelProps {
  uid: string;
  goals: FinancialGoal[];
  transactions?: Transaction[];
}

export function GoalsPanel({ uid, goals, transactions = [] }: GoalsPanelProps) {
  const [title, setTitle] = useState('');
  const [targetInput, setTargetInput] = useState('');
  const [currentInput, setCurrentInput] = useState('');
  const [deadline, setDeadline] = useState('');
  const [color, setColor] = useState(CATEGORY_COLOR_PRESETS[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [contributingId, setContributingId] = useState<string | null>(null);
  const [customAporte, setCustomAporte] = useState<Record<string, string>>({});

  const summary = useMemo(() => {
    let totalTargetCents = 0;
    let totalCurrentCents = 0;
    let completedCount = 0;
    for (const g of goals) {
      totalTargetCents += g.targetCents;
      totalCurrentCents += g.currentCents;
      if (g.status === 'completed' || g.currentCents >= g.targetCents) {
        completedCount += 1;
      }
    }
    const overallPct =
      totalTargetCents > 0 ? Math.min(100, (totalCurrentCents / totalTargetCents) * 100) : 0;
    return { totalTargetCents, totalCurrentCents, completedCount, overallPct };
  }, [goals]);

  // Average monthly surplus over the last up to 3 months with data (excluding transfers/invoice payments)
  const avgMonthlySurplusCents = useMemo(() => {
    const byMonth = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      const key = tx.date?.slice(0, 7);
      if (!key || !/^\d{4}-\d{2}$/.test(key)) continue;
      const delta = tx.type === 'income' ? tx.amountCents : -tx.amountCents;
      byMonth.set(key, (byMonth.get(key) ?? 0) + delta);
    }
    const recentKeys = Array.from(byMonth.keys()).sort().slice(-3);
    if (recentKeys.length === 0) return 0;
    const total = recentKeys.reduce((acc, k) => acc + (byMonth.get(k) ?? 0), 0);
    return Math.round(total / recentKeys.length);
  }, [transactions]);

  const todayISO = getTodaySaoPauloISO();
  const todayMs = Date.UTC(
    Number(todayISO.slice(0, 4)),
    Number(todayISO.slice(5, 7)) - 1,
    Number(todayISO.slice(8, 10))
  );

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setTargetInput('');
    setCurrentInput('');
    setDeadline('');
    setColor(CATEGORY_COLOR_PRESETS[0]);
    setErrorMsg(null);
  };

  const startEdit = (goal: FinancialGoal) => {
    setEditingId(goal.id);
    setTitle(goal.title);
    setTargetInput(formatCentsForInput(goal.targetCents));
    setCurrentInput(goal.currentCents > 0 ? formatCentsForInput(goal.currentCents) : '');
    setDeadline(goal.deadline || '');
    setColor(goal.color || CATEGORY_COLOR_PRESETS[0]);
    setErrorMsg(null);
    setFeedbackMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedbackMsg(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg('Informe um nome para a meta financeira (ex.: Reserva de emergência).');
      return;
    }

    const targetCents = parseBRLInputToCents(targetInput);
    if (!targetCents || targetCents <= 0) {
      setErrorMsg('Informe um valor objetivo maior que zero (ex.: 10.000,00).');
      return;
    }

    let currentCents = 0;
    if (currentInput.trim()) {
      const parsedCurrent = parseBRLInputToCents(currentInput);
      if (parsedCurrent === null || parsedCurrent < 0) {
        setErrorMsg('Informe um valor inicial válido ou deixe em branco.');
        return;
      }
      currentCents = parsedCurrent;
    }

    if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
      setErrorMsg('Informe uma data limite válida ou deixe em branco.');
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateGoal(uid, editingId, {
          title: trimmedTitle,
          targetCents,
          currentCents,
          deadline,
          color,
        });
        setFeedbackMsg(`Meta "${trimmedTitle}" atualizada com sucesso.`);
      } else {
        await createGoal(uid, {
          title: trimmedTitle,
          targetCents,
          currentCents,
          deadline,
          color,
        });
        setFeedbackMsg(`Meta "${trimmedTitle}" criada com sucesso.`);
      }
      resetForm();
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao salvar meta financeira.'));
    } finally {
      setSaving(false);
    }
  };

  const handleQuickContribute = async (goal: FinancialGoal, deltaCents: number) => {
    if (contributingId) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    setContributingId(goal.id);
    try {
      await contributeToGoal(uid, goal, deltaCents);
      setCustomAporte((prev) => ({ ...prev, [goal.id]: '' }));
      setFeedbackMsg(
        deltaCents >= 0
          ? `Aporte de ${formatCurrencyBRL(deltaCents)} registrado em "${goal.title}".`
          : `Resgate de ${formatCurrencyBRL(Math.abs(deltaCents))} ajustado em "${goal.title}".`
      );
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Não foi possível atualizar o valor acumulado.'));
    } finally {
      setContributingId(null);
    }
  };

  const handleDelete = async (goal: FinancialGoal) => {
    const ok = await confirm({
      title: 'Excluir meta financeira',
      message: `Deseja excluir a meta "${goal.title}" (${formatCurrencyBRL(goal.targetCents)})?`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await deleteGoal(uid, goal.id);
      if (editingId === goal.id) resetForm();
      toast.show(`Meta "${goal.title}" excluída.`, 'info', {
        actionLabel: 'Desfazer',
        onAction: async () => {
          try {
            await createGoal(uid, {
              title: goal.title,
              targetCents: goal.targetCents,
              currentCents: goal.currentCents,
              deadline: goal.deadline,
              color: goal.color,
            });
            toast.success('Meta restaurada.');
          } catch (err) {
            toast.error(formatUserErrorMessage(err, 'Não foi possível restaurar a meta.'));
          }
        },
      });
    } catch (err) {
      const msg = formatUserErrorMessage(err, 'Não foi possível excluir a meta.');
      setErrorMsg(msg);
      toast.error(msg);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      {goals.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
            <p className="text-xs text-slate-400">Total acumulado em metas</p>
            <p className="font-mono-tabular text-xl font-semibold text-emerald-400 mt-1.5">
              {formatCurrencyBRL(summary.totalCurrentCents)}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
            <p className="text-xs text-slate-400">Objetivo somado</p>
            <p className="font-mono-tabular text-xl font-semibold text-slate-100 mt-1.5">
              {formatCurrencyBRL(summary.totalTargetCents)}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
            <p className="text-xs text-slate-400">Progresso geral</p>
            <p className="font-mono-tabular text-xl font-semibold text-blue-400 mt-1.5">
              {summary.overallPct.toFixed(1).replace('.', ',')}% ·{' '}
              <span className="text-xs font-normal text-slate-400">
                {summary.completedCount}/{goals.length} concluída{summary.completedCount === 1 ? '' : 's'}
              </span>
            </p>
          </div>
        </div>
      )}

      {/* Create / Edit Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Flag className="w-4 h-4 text-blue-400" />
            {editingId ? 'Editar meta financeira' : 'Nova meta ou reserva de emergência'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
              Cancelar edição
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
            {errorMsg}
          </div>
        )}

        {feedbackMsg && (
          <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Título da meta *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              placeholder="Ex.: Reserva de emergência, Viagem..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Objetivo (R$) *
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              placeholder="15.000,00"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Valor atual (R$)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={currentInput}
              onChange={(e) => setCurrentInput(e.target.value)}
              placeholder="0,00"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Prazo (opcional)
            </label>
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'Salvando...' : editingId ? 'Atualizar' : 'Criar meta'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-400">Cor de destaque:</span>
          {CATEGORY_COLOR_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setColor(preset)}
              className={`w-5 h-5 rounded-md flex items-center justify-center border transition-transform ${
                color === preset ? 'border-white scale-110' : 'border-transparent'
              }`}
              style={{ backgroundColor: preset }}
              aria-label={`Cor ${preset}`}
            >
              {color === preset && <Check className="w-3 h-3 text-white" />}
            </button>
          ))}
        </div>
      </form>

      {/* Goals Grid */}
      {goals.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm text-slate-300">Nenhuma meta financeira cadastrada.</p>
          <p className="text-xs text-slate-500">
            Crie uma meta para acompanhar sua reserva de emergência, quitação de dívidas ou planos futuros.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {goals.map((goal) => {
            const pct =
              goal.targetCents > 0
                ? Math.round((goal.currentCents / goal.targetCents) * 1000) / 10
                : 0;
            const barWidth = Math.min(100, Math.max(0, pct));
            const remainingCents = Math.max(0, goal.targetCents - goal.currentCents);
            const isCompleted = goal.status === 'completed' || goal.currentCents >= goal.targetCents;

            let deadlineLabel = 'Sem prazo definido';
            let monthlyNeededCents: number | null = null;
            if (goal.deadline && /^\d{4}-\d{2}-\d{2}$/.test(goal.deadline)) {
              const deadlineMs = Date.UTC(
                Number(goal.deadline.slice(0, 4)),
                Number(goal.deadline.slice(5, 7)) - 1,
                Number(goal.deadline.slice(8, 10))
              );
              const diffDays = Math.round((deadlineMs - todayMs) / 86_400_000);
              if (!isCompleted && diffDays > 0) {
                const monthsLeft = Math.max(1, diffDays / 30.4375);
                monthlyNeededCents = Math.ceil(remainingCents / monthsLeft);
              }
              deadlineLabel =
                diffDays > 0
                  ? `${formatDateBR(goal.deadline)} (${diffDays}d restantes)`
                  : diffDays === 0
                  ? `${formatDateBR(goal.deadline)} (vence hoje)`
                  : `${formatDateBR(goal.deadline)} (prazo expirado)`;
            }

            const etaMonths =
              !isCompleted && avgMonthlySurplusCents > 0
                ? Math.ceil(remainingCents / avgMonthlySurplusCents)
                : null;

            const draftVal = customAporte[goal.id] ?? '';

            return (
              <div
                key={goal.id}
                className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className="w-3 h-3 rounded-sm shrink-0 mt-1.5"
                      style={{ backgroundColor: goal.color || '#3B82F6' }}
                    />
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-semibold text-slate-100 truncate">
                        {goal.title}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                        {deadlineLabel}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEdit(goal)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                      aria-label={`Editar ${goal.title}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(goal)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                      aria-label={`Excluir ${goal.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-mono-tabular text-slate-200 font-semibold">
                      {formatCurrencyBRL(goal.currentCents)} de {formatCurrencyBRL(goal.targetCents)}
                    </span>
                    <span
                      className={`font-mono-tabular font-semibold ${
                        isCompleted ? 'text-emerald-400' : 'text-blue-400'
                      }`}
                    >
                      {isCompleted ? 'Meta atingida · ' : ''}
                      {pct.toFixed(1).replace('.', ',')}%
                    </span>
                  </div>

                  <div className="w-full h-2 bg-[#0B1120] rounded-full overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${barWidth}%`,
                        backgroundColor: isCompleted ? '#16A34A' : goal.color || '#3B82F6',
                      }}
                    />
                  </div>

                  {!isCompleted && (
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-400 font-mono-tabular">
                      <span>Faltam {formatCurrencyBRL(remainingCents)} para concluir</span>
                      {monthlyNeededCents !== null && (
                        <span className="text-sky-400">
                          Guardar {formatCurrencyBRL(monthlyNeededCents)}/mês
                        </span>
                      )}
                      {etaMonths !== null && (
                        <span className="text-emerald-400">
                          ETA: ~{etaMonths} {etaMonths === 1 ? 'mês' : 'meses'} pela sobra média
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Quick Contributions */}
                <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={contributingId === goal.id}
                    onClick={() => handleQuickContribute(goal, 10000)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-mono-tabular text-slate-200 whitespace-nowrap"
                  >
                    + R$ 100
                  </button>
                  <button
                    type="button"
                    disabled={contributingId === goal.id}
                    onClick={() => handleQuickContribute(goal, 50000)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-mono-tabular text-slate-200 whitespace-nowrap"
                  >
                    + R$ 500
                  </button>

                  <div className="flex items-center gap-1.5 ml-auto">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftVal}
                      onChange={(e) =>
                        setCustomAporte((prev) => ({ ...prev, [goal.id]: e.target.value }))
                      }
                      placeholder="Outro valor"
                      className="w-24 px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                    />
                    <button
                      type="button"
                      disabled={contributingId === goal.id || !draftVal.trim()}
                      onClick={() => {
                        const cents = parseBRLInputToCents(draftVal);
                        if (!cents) {
                          setErrorMsg('Informe um aporte válido (ex.: 250,00).');
                          return;
                        }
                        handleQuickContribute(goal, cents);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white whitespace-nowrap shrink-0"
                    >
                      Aportar
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
