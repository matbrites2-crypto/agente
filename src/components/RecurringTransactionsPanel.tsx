import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
  getCurrentMonthYearSaoPaulo,
  getFullMonthLabel,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import { isRecurringEnded } from '../lib/subscriptions';
import {
  createRecurringTransaction,
  deleteRecurringTransaction,
  postRecurringTransactionsBatch,
  toggleRecurringTransactionActive,
  updateRecurringTransaction,
} from '../services/firestoreService';
import {
  Category,
  CreditCard,
  RecurringFrequency,
  RecurringTransaction,
  TransactionType,
  Wallet,
} from '../types/finance';
import { useConfirm, useToast } from './AppFeedback';

const MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const FREQ_LABELS: Record<RecurringFrequency, string> = {
  monthly: 'Mensal',
  weekly: 'Semanal',
  biweekly: 'Quinzenal',
  yearly: 'Anual',
};

interface RecurringTransactionsPanelProps {
  uid: string;
  recurringTransactions: RecurringTransaction[];
  categories: Category[];
  cards: CreditCard[];
  wallets?: Wallet[];
}

export function RecurringTransactionsPanel({
  uid,
  recurringTransactions,
  categories,
  cards,
  wallets = [],
}: RecurringTransactionsPanelProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const todayISO = getTodaySaoPauloISO();
  const currentMonthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
  const currentMonthLabel = getFullMonthLabel(currentPeriod.year, currentPeriod.month);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [type, setType] = useState<TransactionType>('expense');
  const [categoryId, setCategoryId] = useState('');
  const [cardId, setCardId] = useState('');
  const [walletId, setWalletId] = useState('');
  const [dayOfMonth, setDayOfMonth] = useState('5');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [targetMonth, setTargetMonth] = useState('1');
  const [endDate, setEndDate] = useState('');
  const [annualAdjustmentPct, setAnnualAdjustmentPct] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [postingId, setPostingId] = useState<string | null>(null);
  const [postingAll, setPostingAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const categoriesForType = useMemo(
    () => categories.filter((c) => c.type === type),
    [categories, type]
  );

  const resolvedCategoryId = useMemo(() => {
    if (categoriesForType.some((c) => c.id === categoryId)) return categoryId;
    return categoriesForType[0]?.id || '';
  }, [categoriesForType, categoryId]);

  const cardNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cards) map.set(c.id, c.name);
    return map;
  }, [cards]);

  const summary = useMemo(() => {
    let monthlyIncomeCents = 0;
    let monthlyExpenseCents = 0;
    const pendingItems: RecurringTransaction[] = [];

    for (const item of recurringTransactions) {
      if (!item.active) continue;
      if (item.type === 'income') monthlyIncomeCents += item.amountCents;
      else monthlyExpenseCents += item.amountCents;
      if (item.lastGeneratedMonth !== currentMonthKey) {
        pendingItems.push(item);
      }
    }

    return {
      monthlyIncomeCents,
      monthlyExpenseCents,
      pendingItems,
    };
  }, [recurringTransactions, currentMonthKey]);

  const resetForm = () => {
    setEditingId(null);
    setDescription('');
    setAmountInput('');
    setType('expense');
    setCategoryId('');
    setCardId('');
    setWalletId('');
    setDayOfMonth('5');
    setFrequency('monthly');
    setTargetMonth('1');
    setEndDate('');
    setAnnualAdjustmentPct('');
    setNotes('');
    setActive(true);
    setErrorMsg(null);
  };

  const startEdit = (item: RecurringTransaction) => {
    setEditingId(item.id);
    setDescription(item.description);
    setAmountInput(formatCentsForInput(item.amountCents));
    setType(item.type);
    setCategoryId(item.categoryId);
    setCardId(
      item.type === 'expense' ? item.cardId || (item.isBoleto ? '__boleto__' : '') : ''
    );
    setWalletId(item.walletId || '');
    setDayOfMonth(String(item.dayOfMonth));
    setFrequency(item.frequency || 'monthly');
    setTargetMonth(String(item.targetMonth && item.targetMonth >= 1 ? item.targetMonth : 1));
    setEndDate(item.endDate || '');
    setAnnualAdjustmentPct(
      item.annualAdjustmentPct && item.annualAdjustmentPct > 0
        ? String(item.annualAdjustmentPct)
        : ''
    );
    setNotes(item.notes || '');
    setActive(item.active);
    setErrorMsg(null);
    setFeedbackMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedbackMsg(null);

    const cleanDesc = description.trim();
    if (!cleanDesc) {
      setErrorMsg('Informe uma descrição (ex.: Aluguel, Internet, Salário).');
      return;
    }

    const amountCents = parseBRLInputToCents(amountInput);
    if (!amountCents) {
      setErrorMsg('Informe um valor válido maior que zero (ex.: 150,00).');
      return;
    }

    const parsedDay = Number(dayOfMonth);
    if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      setErrorMsg('Informe um dia do mês entre 1 e 31.');
      return;
    }

    const cat = categories.find((c) => c.id === resolvedCategoryId && c.type === type);
    if (!cat) {
      setErrorMsg('Selecione uma categoria válida.');
      return;
    }

    const isBoletoSelected = type === 'expense' && cardId === '__boleto__';
    const matchedCard =
      type === 'expense' && cardId && cardId !== '__boleto__'
        ? cards.find((c) => c.id === cardId)
        : undefined;
    const matchedWallet =
      !matchedCard && walletId ? wallets.find((w) => w.id === walletId) : undefined;
    const parsedAdjustment = annualAdjustmentPct.trim()
      ? Math.max(0, Math.min(100, Number(annualAdjustmentPct.replace(',', '.')) || 0))
      : 0;

    setSaving(true);
    try {
      if (editingId) {
        await updateRecurringTransaction(uid, editingId, {
          description: cleanDesc,
          amountCents,
          type,
          categoryId: cat.id,
          categoryName: cat.name,
          cardId: matchedCard?.id || '',
          cardName: matchedCard?.name || '',
          walletId: matchedWallet?.id || '',
          walletName: matchedWallet?.name || '',
          isBoleto: isBoletoSelected,
          dayOfMonth: parsedDay,
          frequency,
          targetMonth: frequency === 'yearly' ? Number(targetMonth) || 1 : 0,
          endDate: endDate.trim(),
          annualAdjustmentPct: parsedAdjustment,
          active,
          notes: notes.trim(),
        });
        toast.success(`Recorrência "${cleanDesc}" atualizada.`);
      } else {
        await createRecurringTransaction(uid, {
          description: cleanDesc,
          amountCents,
          type,
          categoryId: cat.id,
          categoryName: cat.name,
          cardId: matchedCard?.id || '',
          cardName: matchedCard?.name || '',
          walletId: matchedWallet?.id || '',
          walletName: matchedWallet?.name || '',
          isBoleto: isBoletoSelected,
          dayOfMonth: parsedDay,
          frequency,
          targetMonth: frequency === 'yearly' ? Number(targetMonth) || 1 : 0,
          endDate: endDate.trim(),
          annualAdjustmentPct: parsedAdjustment,
          active: true,
          notes: notes.trim(),
        });
        toast.success(`Recorrência "${cleanDesc}" cadastrada.`);
      }
      resetForm();
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao salvar recorrência.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePostAllPending = async () => {
    if (summary.pendingItems.length === 0 || postingAll) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    setPostingAll(true);
    try {
      const count = await postRecurringTransactionsBatch(
        uid,
        summary.pendingItems,
        currentPeriod.year,
        currentPeriod.month
      );
      setFeedbackMsg(
        `${count} ${
          count === 1 ? 'lançamento recorrente registrado' : 'lançamentos recorrentes registrados'
        } em ${currentMonthLabel}.`
      );
    } catch (err) {
      setErrorMsg(
        formatUserErrorMessage(err, 'Não foi possível lançar as pendências recorrentes.')
      );
    } finally {
      setPostingAll(false);
    }
  };

  const handlePostSingle = async (item: RecurringTransaction) => {
    if (postingId || item.lastGeneratedMonth === currentMonthKey) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    setPostingId(item.id);
    try {
      await postRecurringTransactionsBatch(
        uid,
        [item],
        currentPeriod.year,
        currentPeriod.month
      );
      setFeedbackMsg(`"${item.description}" lançado no extrato de ${currentMonthLabel}.`);
    } catch (err) {
      setErrorMsg(
        formatUserErrorMessage(err, `Erro ao lançar "${item.description}" neste mês.`)
      );
    } finally {
      setPostingId(null);
    }
  };

  const handleToggleActive = async (item: RecurringTransaction) => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await toggleRecurringTransactionActive(uid, item.id, !item.active);
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao atualizar status da recorrência.'));
    }
  };

  const handleDelete = async (item: RecurringTransaction) => {
    const ok = await confirm({
      title: 'Excluir recorrência',
      message: `Deseja excluir permanentemente "${item.description}"?`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteRecurringTransaction(uid, item.id);
      toast.success('Recorrência excluída.');
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao excluir recorrência.'));
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary & Monthly Quick Action */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Receitas fixas ativas / mês</p>
          <p className="font-mono-tabular text-xl font-semibold text-emerald-400">
            {formatCurrencyBRL(summary.monthlyIncomeCents)}
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Despesas fixas ativas / mês</p>
          <p className="font-mono-tabular text-xl font-semibold text-red-400">
            {formatCurrencyBRL(summary.monthlyExpenseCents)}
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs text-slate-400">Pendentes em {currentMonthLabel}</p>
            <p className="font-mono-tabular text-xl font-semibold text-slate-100">
              {summary.pendingItems.length}
            </p>
          </div>
          {summary.pendingItems.length > 0 && (
            <button
              type="button"
              disabled={postingAll}
              onClick={handlePostAllPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              {postingAll
                ? 'Lançando...'
                : `Lançar pendências (${summary.pendingItems.length})`}
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {errorMsg}
        </div>
      )}

      {feedbackMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {/* Create / Edit Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Repeat className="w-4 h-4 text-blue-400" />
            {editingId ? 'Editar movimentação recorrente' : 'Nova receita ou despesa recorrente'}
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

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Descrição *</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={120}
              placeholder="Ex.: Aluguel, Salário, Internet Fibra"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Valor (R$) *</label>
            <input
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="0,00"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Tipo *</label>
            <select
              value={type}
              onChange={(e) => {
                const next = e.target.value as TransactionType;
                setType(next);
                setCategoryId('');
                if (next === 'income') setCardId('');
              }}
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              <option value="expense">Despesa</option>
              <option value="income">Receita</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Categoria *</label>
            <select
              value={resolvedCategoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              {categoriesForType.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-1">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Dia *</label>
            <input
              type="number"
              min={1}
              max={31}
              value={dayOfMonth}
              onChange={(e) => setDayOfMonth(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>

          {type === 'expense' && (
            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Cartão ou Boleto (aba Faturas)
              </label>
              <select
                value={cardId}
                onChange={(e) => setCardId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                <option value="">Sem vínculo (Conta / Pix)</option>
                <option value="__boleto__">Boleto (entra na aba Faturas)</option>
                {cards.map((card) => (
                  <option key={card.id} value={card.id}>
                    Cartão: {card.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Frequência</label>
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              <option value="monthly">Mensal</option>
              <option value="weekly">Semanal</option>
              <option value="biweekly">Quinzenal</option>
              <option value="yearly">Anual</option>
            </select>
          </div>

          {frequency === 'yearly' && (
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Mês alvo</label>
              <select
                value={targetMonth}
                onChange={(e) => setTargetMonth(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                {MONTH_NAMES.map((mName, idx) => (
                  <option key={mName} value={idx + 1}>
                    {mName}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div
            className={
              type === 'expense'
                ? frequency === 'yearly'
                  ? 'md:col-span-2'
                  : 'md:col-span-4'
                : frequency === 'yearly'
                ? 'md:col-span-6'
                : 'md:col-span-8'
            }
          >
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Observação (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={300}
              placeholder="Ex.: Débito automático ou assinatura"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          {wallets.length > 0 && (!cardId || cardId === '__boleto__' || type === 'income') && (
            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Banco vinculado (opcional)
              </label>
              <select
                value={walletId}
                onChange={(e) => setWalletId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                <option value="">Nenhum banco</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Data fim (opcional)
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Reajuste anual % (opcional)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={annualAdjustmentPct}
              onChange={(e) => setAnnualAdjustmentPct(e.target.value)}
              placeholder="Ex.: 5,5"
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'Salvando...' : editingId ? 'Atualizar' : 'Cadastrar'}
            </button>
          </div>
        </div>
      </form>

      {/* Recurring Rules Table */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Contas e Receitas Recorrentes
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Cadastre compromissos mensais e lance-os no extrato com um clique sem duplicidade
            </p>
          </div>
          <span className="font-mono-tabular text-xs text-slate-500">
            {recurringTransactions.length}
          </span>
        </div>

        {recurringTransactions.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm text-slate-300">Nenhuma recorrência cadastrada ainda.</p>
            <p className="text-xs text-slate-500">
              Cadastre salário, aluguel, condomínio, internet ou assinaturas acima para controlar
              seus gastos fixos todo mês.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 px-5 font-medium">Dia</th>
                  <th className="py-3 px-4 font-medium">Descrição</th>
                  <th className="py-3 px-4 font-medium">Categoria</th>
                  <th className="py-3 px-4 font-medium">Status no mês</th>
                  <th className="py-3 px-4 font-medium text-right">Valor</th>
                  <th className="py-3 px-5 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {recurringTransactions.map((item) => {
                  const alreadyPosted = item.lastGeneratedMonth === currentMonthKey;
                  const ended = isRecurringEnded(item, todayISO);
                  const resolvedCard =
                    (item.cardId && cardNameMap.get(item.cardId)) || item.cardName || '';

                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-800/30 transition-colors ${
                        !item.active || ended ? 'opacity-60' : ''
                      }`}
                    >
                      <td className="py-3 px-5 font-mono-tabular text-xs text-slate-300 whitespace-nowrap">
                        <div>Dia {String(item.dayOfMonth).padStart(2, '0')}</div>
                        <div className="text-[11px] text-slate-500">
                          {FREQ_LABELS[item.frequency || 'monthly']}
                          {item.frequency === 'yearly' && item.targetMonth
                            ? ` · ${MONTH_NAMES[(item.targetMonth - 1) % 12].slice(0, 3)}`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-200">{item.description}</p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                          {item.notes && <span className="line-clamp-1">{item.notes}</span>}
                          {item.endDate && (
                            <span className={ended ? 'text-rose-400' : 'text-slate-400'}>
                              {ended ? 'Encerrada em' : 'Até'} {formatDateBR(item.endDate)}
                            </span>
                          )}
                          {item.annualAdjustmentPct && item.annualAdjustmentPct > 0 ? (
                            <span className="text-amber-400">
                              Reajuste {item.annualAdjustmentPct}% a.a.
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                        {item.type === 'income' ? 'Receita' : 'Despesa'} · {item.categoryName}
                        {resolvedCard
                          ? ` · ${resolvedCard}`
                          : item.type === 'expense' && item.isBoleto
                          ? ' · Boleto (Faturas)'
                          : item.walletName
                          ? ` · ${item.walletName}`
                          : ''}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {ended ? (
                          <span className="text-rose-400 font-medium">Encerrada</span>
                        ) : !item.active ? (
                          <span className="text-slate-500">Pausada</span>
                        ) : alreadyPosted ? (
                          <span className="text-emerald-400 font-medium">Lançada no mês</span>
                        ) : (
                          <span className="text-amber-400 font-medium">Pendente no mês</span>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 font-mono-tabular text-right font-medium whitespace-nowrap ${
                          item.type === 'income' ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {item.type === 'income' ? '+' : '-'} {formatCurrencyBRL(item.amountCents)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {item.active && !alreadyPosted && (
                            <button
                              type="button"
                              disabled={postingId === item.id || postingAll}
                              onClick={() => handlePostSingle(item)}
                              className="px-2.5 py-1 rounded-md border border-blue-500/40 bg-blue-600/10 hover:bg-blue-600/20 disabled:opacity-50 text-xs font-medium text-blue-300 whitespace-nowrap"
                            >
                              {postingId === item.id ? 'Lançando...' : 'Lançar mês'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleToggleActive(item)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800"
                            aria-label={item.active ? 'Pausar recorrência' : 'Ativar recorrência'}
                            title={item.active ? 'Pausar recorrência' : 'Ativar recorrência'}
                          >
                            {item.active ? (
                              <PauseCircle className="w-3.5 h-3.5" />
                            ) : (
                              <PlayCircle className="w-3.5 h-3.5 text-emerald-400" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(item)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                            aria-label="Editar recorrência"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                            aria-label="Excluir recorrência"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
