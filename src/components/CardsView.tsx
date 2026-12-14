import React, { useMemo, useState } from 'react';
import {
  Check,
  CreditCard as CreditCardIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatDateBR,
  getCurrentMonthYearSaoPaulo,
  getFullMonthLabel,
  MONTH_NAMES_PT,
  parseBRLInputToCents,
} from '../lib/formatters';
import { createCard, deleteCard, deleteTransaction, updateCard } from '../services/firestoreService';
import { Category, CreditCard, Transaction, TransactionType } from '../types/finance';

interface CardsViewProps {
  uid: string;
  cards: CreditCard[];
  transactions: Transaction[];
  categories: Category[];
  selectedMonth: number;
  selectedYear: number;
  onChangeMonth: (month: number) => void;
  onChangeYear: (year: number) => void;
  onOpenNewTransaction: (defaultType?: TransactionType, defaultCardId?: string) => void;
  onEditTransaction: (tx: Transaction) => void;
}

const CARD_BRANDS = ['Mastercard', 'Visa', 'Elo', 'Amex', 'Hipercard', 'Outro'];

const CARD_COLOR_PRESETS = [
  '#7C3AED', // Roxo
  '#2563EB', // Azul
  '#F97316', // Laranja
  '#059669', // Verde
  '#DC2626', // Vermelho
  '#0EA5E9', // Ciano
  '#D97706', // Âmbar
  '#334155', // Grafite
];

export function CardsView({
  uid,
  cards,
  transactions,
  categories,
  selectedMonth,
  selectedYear,
  onChangeMonth,
  onChangeYear,
  onOpenNewTransaction,
  onEditTransaction,
}: CardsViewProps) {
  const [selectedCardId, setSelectedCardId] = useState<'all' | string>('all');
  const [periodScope, setPeriodScope] = useState<'all' | 'month'>('all');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Card create/edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardName, setCardName] = useState('');
  const [lastDigits, setLastDigits] = useState('');
  const [brand, setBrand] = useState(CARD_BRANDS[0]);
  const [color, setColor] = useState(CARD_COLOR_PRESETS[0]);
  const [limitInput, setLimitInput] = useState('');
  const [closingDay, setClosingDay] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [savingCard, setSavingCard] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);

  // Card & transaction deletion states
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);
  const [deletingCard, setDeletingCard] = useState(false);
  const [confirmDeleteTxId, setConfirmDeleteTxId] = useState<string | null>(null);
  const [deletingTx, setDeletingTx] = useState(false);
  const [txActionError, setTxActionError] = useState<string | null>(null);

  const monthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  const availableYears = useMemo(() => {
    const years = new Set<number>([selectedYear, getCurrentMonthYearSaoPaulo().year]);
    for (const tx of transactions) {
      const y = Number(tx.date.slice(0, 4));
      if (Number.isFinite(y) && y > 2000) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [transactions, selectedYear]);

  const cardMap = useMemo(() => {
    const map = new Map<string, CreditCard>();
    for (const c of cards) map.set(c.id, c);
    return map;
  }, [cards]);

  const categoryColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.color);
    return map;
  }, [categories]);

  // All card transactions (expenses linked to any cardId)
  const allCardExpenses = useMemo(
    () => transactions.filter((tx) => tx.type === 'expense' && Boolean(tx.cardId)),
    [transactions]
  );

  // Monthly & total spend per card for the cards strip
  const cardStats = useMemo(() => {
    const stats = new Map<
      string,
      { periodTotalCents: number; periodCount: number; monthTotalCents: number; allTimeCount: number }
    >();
    for (const c of cards) {
      stats.set(c.id, {
        periodTotalCents: 0,
        periodCount: 0,
        monthTotalCents: 0,
        allTimeCount: 0,
      });
    }
    for (const tx of allCardExpenses) {
      if (!tx.cardId) continue;
      const entry = stats.get(tx.cardId);
      if (!entry) continue;
      entry.allTimeCount += 1;
      if (tx.date.startsWith(monthKey)) {
        entry.monthTotalCents += tx.amountCents;
      }
      if (periodScope === 'all' || tx.date.startsWith(monthKey)) {
        entry.periodTotalCents += tx.amountCents;
        entry.periodCount += 1;
      }
    }
    return stats;
  }, [cards, allCardExpenses, monthKey, periodScope]);

  const effectiveSelectedCardId =
    selectedCardId !== 'all' && !cardMap.has(selectedCardId) ? 'all' : selectedCardId;

  const selectedCard =
    effectiveSelectedCardId !== 'all' ? cardMap.get(effectiveSelectedCardId) ?? null : null;

  // Expenses for selected card + period
  const scopedExpenses = useMemo(() => {
    return allCardExpenses.filter((tx) => {
      if (effectiveSelectedCardId !== 'all' && tx.cardId !== effectiveSelectedCardId) {
        return false;
      }
      if (periodScope === 'month' && !tx.date.startsWith(monthKey)) {
        return false;
      }
      return true;
    });
  }, [allCardExpenses, effectiveSelectedCardId, periodScope, monthKey]);

  // Filtered by search & category for table
  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedExpenses.filter((tx) => {
      if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) return false;
      if (q) {
        const resolvedCardName = (tx.cardId && cardMap.get(tx.cardId)?.name) || tx.cardName || '';
        const matches =
          tx.description.toLowerCase().includes(q) ||
          (tx.notes || '').toLowerCase().includes(q) ||
          tx.categoryName.toLowerCase().includes(q) ||
          resolvedCardName.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [scopedExpenses, categoryFilter, search, cardMap]);

  const summary = useMemo(() => {
    let totalCents = 0;
    const byCat = new Map<
      string,
      { categoryId: string; categoryName: string; color: string; totalCents: number; count: number }
    >();

    for (const tx of scopedExpenses) {
      totalCents += tx.amountCents;
      const existing = byCat.get(tx.categoryId);
      if (existing) {
        existing.totalCents += tx.amountCents;
        existing.count += 1;
      } else {
        byCat.set(tx.categoryId, {
          categoryId: tx.categoryId,
          categoryName: tx.categoryName,
          color: categoryColorMap.get(tx.categoryId) || '#3B82F6',
          totalCents: tx.amountCents,
          count: 1,
        });
      }
    }

    const categoriesBreakdown = Array.from(byCat.values()).sort(
      (a, b) => b.totalCents - a.totalCents
    );

    const avgCents = scopedExpenses.length > 0 ? Math.round(totalCents / scopedExpenses.length) : 0;

    // For limit calculation, always compare current selected month's spend against limit
    const monthSpendForCard = selectedCard
      ? cardStats.get(selectedCard.id)?.monthTotalCents ?? 0
      : allCardExpenses
          .filter((tx) => tx.date.startsWith(monthKey))
          .reduce((acc, tx) => acc + tx.amountCents, 0);

    const totalLimitCents = selectedCard
      ? selectedCard.limitCents
      : cards.reduce((acc, c) => acc + (c.limitCents || 0), 0);

    return {
      totalCents,
      count: scopedExpenses.length,
      avgCents,
      categoriesBreakdown,
      monthSpendForCard,
      totalLimitCents,
    };
  }, [scopedExpenses, categoryColorMap, selectedCard, cardStats, allCardExpenses, monthKey, cards]);

  const resetCardForm = () => {
    setFormOpen(false);
    setEditingCardId(null);
    setCardName('');
    setLastDigits('');
    setBrand(CARD_BRANDS[0]);
    setColor(CARD_COLOR_PRESETS[0]);
    setLimitInput('');
    setClosingDay('');
    setDueDay('');
    setCardError(null);
  };

  const openCreateForm = () => {
    resetCardForm();
    setFormOpen(true);
  };

  const openEditCardForm = (card: CreditCard) => {
    setEditingCardId(card.id);
    setCardName(card.name);
    setLastDigits(card.lastDigits || '');
    setBrand(card.brand || CARD_BRANDS[0]);
    setColor(card.color || CARD_COLOR_PRESETS[0]);
    setLimitInput(card.limitCents > 0 ? formatCentsForInput(card.limitCents) : '');
    setClosingDay(card.closingDay > 0 ? String(card.closingDay) : '');
    setDueDay(card.dueDay > 0 ? String(card.dueDay) : '');
    setCardError(null);
    setFormOpen(true);
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setCardError(null);

    const cleanName = cardName.trim();
    if (!cleanName) {
      setCardError('Informe o nome ou apelido do cartão.');
      return;
    }

    const cleanDigits = lastDigits.replace(/\D/g, '');
    if (cleanDigits && cleanDigits.length !== 4) {
      setCardError('Se informado, digite exatamente os 4 últimos dígitos.');
      return;
    }

    let limitCents = 0;
    if (limitInput.trim()) {
      const parsedLimit = parseBRLInputToCents(limitInput);
      if (!parsedLimit) {
        setCardError('Informe um limite válido em R$ ou deixe o campo em branco.');
        return;
      }
      limitCents = parsedLimit;
    }

    const parsedClosing = closingDay.trim() ? Number(closingDay) : 0;
    if (closingDay.trim() && (!Number.isInteger(parsedClosing) || parsedClosing < 1 || parsedClosing > 31)) {
      setCardError('O dia de fechamento deve estar entre 1 e 31.');
      return;
    }

    const parsedDue = dueDay.trim() ? Number(dueDay) : 0;
    if (dueDay.trim() && (!Number.isInteger(parsedDue) || parsedDue < 1 || parsedDue > 31)) {
      setCardError('O dia de vencimento deve estar entre 1 e 31.');
      return;
    }

    setSavingCard(true);
    try {
      if (editingCardId) {
        await updateCard(uid, editingCardId, {
          name: cleanName,
          lastDigits: cleanDigits,
          brand,
          color,
          limitCents,
          closingDay: parsedClosing,
          dueDay: parsedDue,
        });
      } else {
        const newId = await createCard(uid, {
          name: cleanName,
          lastDigits: cleanDigits,
          brand,
          color,
          limitCents,
          closingDay: parsedClosing,
          dueDay: parsedDue,
        });
        setSelectedCardId(newId);
      }
      resetCardForm();
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Não foi possível salvar o cartão.');
    } finally {
      setSavingCard(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    setCardError(null);
    setDeletingCard(true);
    try {
      await deleteCard(uid, cardId);
      if (selectedCardId === cardId) {
        setSelectedCardId('all');
      }
      setConfirmDeleteCardId(null);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Não foi possível excluir o cartão.');
    } finally {
      setDeletingCard(false);
    }
  };

  const handleDeleteTx = async (txId: string) => {
    setTxActionError(null);
    setDeletingTx(true);
    try {
      await deleteTransaction(uid, txId);
      setConfirmDeleteTxId(null);
    } catch (err) {
      setTxActionError(
        err instanceof Error ? err.message : 'Não foi possível excluir o gasto do cartão.'
      );
    } finally {
      setDeletingTx(false);
    }
  };

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );

  const defaultCardForNewTx =
    selectedCard?.id || (cards.length === 1 ? cards[0].id : undefined);

  const periodLabel =
    periodScope === 'all' ? 'Todos os meses' : getFullMonthLabel(selectedYear, selectedMonth);

  return (
    <div className="space-y-6">
      {/* Header & Period Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Cartões</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Gerencie seus cartões e visualize todos os gastos lançados em cada um
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setPeriodScope('all')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                periodScope === 'all'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Todos os gastos
            </button>
            <button
              type="button"
              onClick={() => setPeriodScope('month')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                periodScope === 'month'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Por mês
            </button>
          </div>

          {periodScope === 'month' && (
            <>
              <select
                aria-label="Selecionar mês"
                value={selectedMonth}
                onChange={(e) => onChangeMonth(Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {MONTH_NAMES_PT.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Selecionar ano"
                value={selectedYear}
                onChange={(e) => onChangeYear(Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-100 font-mono-tabular focus:border-blue-500 focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </>
          )}

          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo cartão
          </button>

          <button
            type="button"
            onClick={() => onOpenNewTransaction('expense', defaultCardForNewTx)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Lançar gasto no cartão
          </button>
        </div>
      </div>

      {/* Create / Edit Card Form */}
      {formOpen && (
        <form
          onSubmit={handleSaveCard}
          className="bg-[#111827] border border-blue-500/40 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              {editingCardId ? 'Editar cartão' : 'Cadastrar novo cartão'}
            </h2>
            <button
              type="button"
              onClick={resetCardForm}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
              Fechar
            </button>
          </div>

          {cardError && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {cardError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Nome do cartão *
              </label>
              <input
                type="text"
                value={cardName}
                onChange={(e) => setCardName(e.target.value)}
                maxLength={50}
                placeholder="Ex.: Nubank Roxinho"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Final (4 dígitos)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={lastDigits}
                onChange={(e) => setLastDigits(e.target.value.replace(/\D/g, '').slice(0, 4))}
                maxLength={4}
                placeholder="Ex.: 4821"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Bandeira</label>
              <select
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                {CARD_BRANDS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-3">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Limite (R$ opcional)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                placeholder="Ex.: 5.000,00"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Dia fechamento
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={closingDay}
                onChange={(e) => setClosingDay(e.target.value)}
                placeholder="Ex.: 5"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Dia vencimento
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={dueDay}
                onChange={(e) => setDueDay(e.target.value)}
                placeholder="Ex.: 12"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-5">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Cor</label>
              <div className="flex flex-wrap gap-2 py-1.5">
                {CARD_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setColor(preset)}
                    className={`w-7 h-7 rounded-md flex items-center justify-center border transition-transform ${
                      color === preset ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: preset }}
                    aria-label={`Selecionar cor ${preset}`}
                  >
                    {color === preset && <Check className="w-3.5 h-3.5 text-white" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-3 flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={resetCardForm}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingCard}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
              >
                {savingCard ? 'Salvando...' : editingCardId ? 'Atualizar cartão' : 'Salvar cartão'}
              </button>
            </div>
          </div>
        </form>
      )}

      {!formOpen && cardError && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {cardError}
        </div>
      )}

      {/* Cards Selector Strip */}
      {cards.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-8 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-blue-600/15 border border-blue-500/30 mx-auto flex items-center justify-center text-blue-400">
            <CreditCardIcon className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Nenhum cartão cadastrado ainda
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Cadastre seus cartões de crédito ou débito para acompanhar a fatura, limite utilizado e
              todos os gastos lançados em cada cartão.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Cadastrar primeiro cartão
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* "All Cards" selector tile */}
          <button
            type="button"
            onClick={() => setSelectedCardId('all')}
            className={`text-left bg-[#111827] border rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 ${
              effectiveSelectedCardId === 'all'
                ? 'border-blue-500 bg-blue-950/20'
                : 'border-slate-800/90 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                  <CreditCardIcon className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-100">Todos os cartões</p>
                  <p className="text-xs text-slate-400">
                    {cards.length} {cards.length === 1 ? 'cartão ativo' : 'cartões ativos'}
                  </p>
                </div>
              </div>
            </div>

            <div>
              <p className="text-[11px] text-slate-400">
                Total em cartões · {periodLabel}
              </p>
              <p className="font-mono-tabular text-lg font-semibold text-red-400 mt-0.5">
                {formatCurrencyBRL(
                  allCardExpenses
                    .filter((tx) => periodScope === 'all' || tx.date.startsWith(monthKey))
                    .reduce((sum, tx) => sum + tx.amountCents, 0)
                )}
              </p>
            </div>
          </button>

          {/* Individual Card Tiles */}
          {cards.map((card) => {
            const st = cardStats.get(card.id) || {
              periodTotalCents: 0,
              periodCount: 0,
              monthTotalCents: 0,
              allTimeCount: 0,
            };
            const isSelected = effectiveSelectedCardId === card.id;
            const limitPct =
              card.limitCents > 0
                ? Math.min(100, Math.round((st.monthTotalCents / card.limitCents) * 100))
                : 0;
            const limitBarColor =
              limitPct >= 95 ? 'bg-red-500' : limitPct >= 75 ? 'bg-amber-500' : 'bg-blue-500';

            return (
              <div
                key={card.id}
                onClick={() => setSelectedCardId(card.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedCardId(card.id);
                  }
                }}
                className={`bg-[#111827] border rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 cursor-pointer ${
                  isSelected
                    ? 'border-blue-500 bg-blue-950/20'
                    : 'border-slate-800/90 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-8 rounded-sm shrink-0"
                      style={{ backgroundColor: card.color }}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-100 truncate">{card.name}</p>
                      <p className="text-xs text-slate-400 truncate font-mono-tabular">
                        {card.brand}
                        {card.lastDigits ? ` · •••• ${card.lastDigits}` : ''}
                      </p>
                    </div>
                  </div>

                  {confirmDeleteCardId === card.id ? (
                    <div
                      className="flex items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={deletingCard}
                        onClick={() => handleDeleteCard(card.id)}
                        className="text-xs font-medium text-red-400 hover:text-red-300"
                      >
                        Excluir
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCardId(null)}
                        className="text-xs text-slate-400 hover:text-slate-200"
                      >
                        Não
                      </button>
                    </div>
                  ) : (
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditCardForm(card)}
                        className="p-1 rounded-md text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                        aria-label={`Editar cartão ${card.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCardId(card.id)}
                        className="p-1 rounded-md text-slate-400 hover:text-red-400 hover:bg-slate-800"
                        aria-label={`Excluir cartão ${card.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono-tabular text-lg font-semibold text-slate-100">
                      {formatCurrencyBRL(st.periodTotalCents)}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono-tabular">
                      {st.periodCount} {st.periodCount === 1 ? 'gasto' : 'gastos'}
                    </span>
                  </div>

                  {card.limitCents > 0 ? (
                    <div className="space-y-1">
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${limitBarColor}`}
                          style={{ width: `${limitPct}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-400 font-mono-tabular flex justify-between gap-2">
                        <span>Mês: {formatCurrencyBRL(st.monthTotalCents)}</span>
                        <span>Lim.: {formatCurrencyBRL(card.limitCents)}</span>
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 font-mono-tabular">
                      {card.closingDay > 0 || card.dueDay > 0
                        ? `${card.closingDay > 0 ? `Fecha dia ${card.closingDay}` : ''}${
                            card.closingDay > 0 && card.dueDay > 0 ? ' · ' : ''
                          }${card.dueDay > 0 ? `Vence dia ${card.dueDay}` : ''}`
                        : `Mês atual: ${formatCurrencyBRL(st.monthTotalCents)}`}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* KPI Strip for Selected Card / Period */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">
            Total gasto ({selectedCard ? selectedCard.name : 'todos os cartões'})
          </p>
          <p className="font-mono-tabular text-xl font-semibold text-red-400 mt-1">
            {formatCurrencyBRL(summary.totalCents)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">{periodLabel}</p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">Compras no cartão</p>
          <p className="font-mono-tabular text-xl font-semibold text-slate-100 mt-1">
            {summary.count}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {summary.count === 1 ? 'lançamento encontrado' : 'lançamentos encontrados'}
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">Ticket médio</p>
          <p className="font-mono-tabular text-xl font-semibold text-slate-100 mt-1">
            {formatCurrencyBRL(summary.avgCents)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Média por compra</p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">Limite disponível ({getFullMonthLabel(selectedYear, selectedMonth)})</p>
          {summary.totalLimitCents > 0 ? (
            <>
              <p
                className={`font-mono-tabular text-xl font-semibold mt-1 ${
                  summary.totalLimitCents - summary.monthSpendForCard >= 0
                    ? 'text-emerald-400'
                    : 'text-red-400'
                }`}
              >
                {formatCurrencyBRL(summary.totalLimitCents - summary.monthSpendForCard)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                de {formatCurrencyBRL(summary.totalLimitCents)}
              </p>
            </>
          ) : (
            <>
              <p className="font-mono-tabular text-xl font-semibold text-slate-300 mt-1">—</p>
              <p className="text-[11px] text-slate-500 mt-1">Limite não configurado</p>
            </>
          )}
        </div>
      </div>

      {/* Category Breakdown for Card Expenses */}
      {summary.categoriesBreakdown.length > 0 && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Gastos por categoria no cartão
            </h2>
            <span className="text-xs text-slate-500 font-mono-tabular">
              {summary.categoriesBreakdown.length}{' '}
              {summary.categoriesBreakdown.length === 1 ? 'categoria' : 'categorias'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
            {summary.categoriesBreakdown.map((cat) => {
              const pct =
                summary.totalCents > 0
                  ? Math.round((cat.totalCents / summary.totalCents) * 100)
                  : 0;
              return (
                <div key={cat.categoryId} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 text-slate-200 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate">{cat.categoryName}</span>
                      <span className="text-slate-500 font-mono-tabular">({cat.count})</span>
                    </span>
                    <span className="font-mono-tabular text-slate-200 shrink-0">
                      {formatCurrencyBRL(cat.totalCents)}{' '}
                      <span className="text-slate-500">({pct}%)</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, backgroundColor: cat.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Card Expenses List */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              {selectedCard
                ? `Gastos no cartão ${selectedCard.name}`
                : 'Todos os gastos nos cartões'}
            </h2>
            <p className="text-xs text-slate-400">
              {filteredExpenses.length}{' '}
              {filteredExpenses.length === 1 ? 'despesa exibida' : 'despesas exibidas'} ·{' '}
              {periodLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar gasto no cartão..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 placeholder:text-slate-600"
              />
            </div>

            <select
              aria-label="Filtrar gastos do cartão por categoria"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
            >
              <option value="all">Todas as categorias</option>
              {expenseCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {txActionError && (
          <div className="m-4 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
            {txActionError}
          </div>
        )}

        {filteredExpenses.length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <p className="text-sm text-slate-300">
              Nenhum gasto de cartão encontrado neste filtro.
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Ao lançar ou editar uma despesa, selecione o cartão desejado, ou envie o PDF/foto da
              sua fatura no Assistente IA.
            </p>
            {cards.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenNewTransaction('expense', defaultCardForNewTx)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Lançar gasto neste cartão
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 px-5 font-medium">Data</th>
                  <th className="py-3 px-4 font-medium">Descrição</th>
                  <th className="py-3 px-4 font-medium">Cartão</th>
                  <th className="py-3 px-4 font-medium">Categoria</th>
                  <th className="py-3 px-4 font-medium text-right">Valor</th>
                  <th className="py-3 px-5 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {filteredExpenses.map((tx) => {
                  const linkedCard = tx.cardId ? cardMap.get(tx.cardId) : undefined;
                  const resolvedCardName = linkedCard?.name || tx.cardName || 'Cartão';
                  const resolvedCardColor = linkedCard?.color || '#64748B';

                  return (
                    <tr key={tx.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-5 font-mono-tabular text-xs text-slate-400 whitespace-nowrap">
                        {formatDateBR(tx.date)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-200">{tx.description}</p>
                        {tx.notes && (
                          <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{tx.notes}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-sm shrink-0"
                            style={{ backgroundColor: resolvedCardColor }}
                          />
                          <span>{resolvedCardName}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                        {tx.categoryName}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-right font-medium text-red-400 whitespace-nowrap">
                        - {formatCurrencyBRL(tx.amountCents)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {confirmDeleteTxId === tx.id ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deletingTx}
                              onClick={() => handleDeleteTx(tx.id)}
                              className="text-xs font-medium text-red-400 hover:text-red-300"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTxId(null)}
                              className="text-xs text-slate-400 hover:text-slate-200"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onEditTransaction(tx)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                              aria-label="Editar gasto do cartão"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTxId(tx.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                              aria-label="Excluir gasto do cartão"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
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
