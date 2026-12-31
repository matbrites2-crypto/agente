import React, { useMemo, useState } from 'react';
import { Check, Flag, Pencil, Plus, Sparkles, Target, Trash2, X } from 'lucide-react';
import { GoalsPanel } from './GoalsPanel';
import { CATEGORY_COLOR_PRESETS } from '../lib/defaultCategories';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatUserErrorMessage,
  getCurrentMonthYearSaoPaulo,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  createCategory,
  deleteCategory,
  deleteCategoryRule,
  updateCategory,
  upsertCategoryRule,
} from '../services/firestoreService';
import {
  Category,
  CategoryRule,
  CreditCard,
  FinancialGoal,
  RecurringTransaction,
  SpendingGroupPreference,
  Transaction,
  TransactionType,
} from '../types/finance';

export type CategoriesSubView = 'categories' | 'goals' | 'rules';

interface CategoriesViewProps {
  uid: string;
  categories: Category[];
  transactions: Transaction[];
  recurringTransactions?: RecurringTransaction[];
  goals?: FinancialGoal[];
  categoryRules?: CategoryRule[];
  cards?: CreditCard[];
  requestedSubView?: CategoriesSubView;
  onChangeSubView?: (next: CategoriesSubView) => void;
}

export function CategoriesView({
  uid,
  categories,
  transactions,
  recurringTransactions = [],
  goals = [],
  categoryRules = [],
  cards = [],
  requestedSubView,
  onChangeSubView,
}: CategoriesViewProps) {
  const [internalSubView, setInternalSubView] = useState<CategoriesSubView>('categories');
  const subView = requestedSubView ?? internalSubView;
  const setSubView = (next: CategoriesSubView) => {
    setInternalSubView(next);
    onChangeSubView?.(next);
  };

  const [name, setName] = useState('');
  const [type, setType] = useState<TransactionType>('expense');
  const [color, setColor] = useState(CATEGORY_COLOR_PRESETS[0]);
  const [budgetInput, setBudgetInput] = useState('');
  const [rolloverEnabled, setRolloverEnabled] = useState(false);
  const [spendingGroup, setSpendingGroup] = useState<SpendingGroupPreference>('auto');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Rules Form state
  const [rulePattern, setRulePattern] = useState('');
  const [ruleType, setRuleType] = useState<TransactionType>('expense');
  const [ruleCategoryId, setRuleCategoryId] = useState('');
  const [ruleCardId, setRuleCardId] = useState('');
  const [ruleTagsInput, setRuleTagsInput] = useState('');
  const [savingRule, setSavingRule] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);

  const incomeCategories = categories.filter((c) => c.type === 'income');
  const expenseCategories = categories.filter((c) => c.type === 'expense');
  const ruleCategories = useMemo(
    () => categories.filter((c) => c.type === ruleType),
    [categories, ruleType]
  );

  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;

  const currentMonthSpentByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      if (tx.type === 'expense' && tx.date.startsWith(currentMonthKey)) {
        map.set(tx.categoryId, (map.get(tx.categoryId) ?? 0) + tx.amountCents);
      }
    }
    return map;
  }, [transactions, currentMonthKey]);

  const budgetSummary = useMemo(() => {
    const budgeted = expenseCategories.filter(
      (c) => typeof c.monthlyLimitCents === 'number' && c.monthlyLimitCents > 0
    );
    const totalLimitCents = budgeted.reduce((sum, c) => sum + (c.monthlyLimitCents ?? 0), 0);
    return { count: budgeted.length, totalLimitCents };
  }, [expenseCategories]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setType('expense');
    setColor(CATEGORY_COLOR_PRESETS[0]);
    setBudgetInput('');
    setRolloverEnabled(false);
    setSpendingGroup('auto');
    setErrorMsg(null);
  };

  const startEdit = (cat: Category) => {
    setEditingId(cat.id);
    setName(cat.name);
    setType(cat.type);
    setColor(cat.color);
    setBudgetInput(
      cat.type === 'expense' && cat.monthlyLimitCents && cat.monthlyLimitCents > 0
        ? formatCentsForInput(cat.monthlyLimitCents)
        : ''
    );
    setRolloverEnabled(Boolean(cat.rolloverEnabled));
    setSpendingGroup(cat.type === 'expense' ? cat.spendingGroup || 'auto' : 'auto');
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMsg('Informe um nome para a categoria.');
      return;
    }

    let monthlyLimitCents = 0;
    if (type === 'expense' && budgetInput.trim()) {
      const parsed = parseBRLInputToCents(budgetInput);
      if (!parsed) {
        setErrorMsg('Informe um orçamento mensal válido (ex.: 800,00) ou deixe em branco.');
        return;
      }
      monthlyLimitCents = parsed;
    }

    const duplicate = categories.some(
      (c) =>
        c.id !== editingId &&
        c.type === type &&
        c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setErrorMsg('Já existe uma categoria com esse nome para este tipo.');
      return;
    }

    if (editingId) {
      const original = categories.find((c) => c.id === editingId);
      if (original && original.type !== type) {
        const linkedCount = transactions.filter((t) => t.categoryId === editingId).length;
        if (linkedCount > 0) {
          setErrorMsg(
            `Não é possível alterar o tipo desta categoria porque há ${linkedCount} movimentação(ões) vinculada(s) a ela.`
          );
          return;
        }
        const linkedRecurringCount = recurringTransactions.filter(
          (r) => r.categoryId === editingId
        ).length;
        if (linkedRecurringCount > 0) {
          setErrorMsg(
            `Não é possível alterar o tipo desta categoria porque há ${linkedRecurringCount} recorrência(s) vinculada(s) a ela.`
          );
          return;
        }
        const linkedRuleCount = categoryRules.filter((r) => r.categoryId === editingId).length;
        if (linkedRuleCount > 0) {
          setErrorMsg(
            `Não é possível alterar o tipo desta categoria porque há ${linkedRuleCount} regra(s) de categorização vinculada(s) a ela.`
          );
          return;
        }
      }
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateCategory(uid, editingId, {
          name: trimmed,
          type,
          color,
          monthlyLimitCents,
          rolloverEnabled: type === 'expense' ? rolloverEnabled : false,
          spendingGroup: type === 'expense' ? spendingGroup : 'auto',
        });
      } else {
        await createCategory(uid, {
          name: trimmed,
          type,
          color,
          monthlyLimitCents,
          rolloverEnabled: type === 'expense' ? rolloverEnabled : false,
          spendingGroup: type === 'expense' ? spendingGroup : 'auto',
        });
      }
      resetForm();
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao salvar categoria.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cat: Category) => {
    setErrorMsg(null);
    const usedCount = transactions.filter((t) => t.categoryId === cat.id).length;
    if (usedCount > 0) {
      setErrorMsg(
        `A categoria "${cat.name}" possui ${usedCount} movimentação(ões) vinculada(s). Edite essas movimentações para outra categoria antes de excluí-la.`
      );
      setConfirmDeleteId(null);
      return;
    }
    const usedRecurringCount = recurringTransactions.filter((r) => r.categoryId === cat.id).length;
    if (usedRecurringCount > 0) {
      setErrorMsg(
        `A categoria "${cat.name}" possui ${usedRecurringCount} recorrência(s) vinculada(s). Edite ou exclua essas recorrências antes de removê-la.`
      );
      setConfirmDeleteId(null);
      return;
    }
    const usedRulesCount = categoryRules.filter((r) => r.categoryId === cat.id).length;
    if (usedRulesCount > 0) {
      setErrorMsg(
        `A categoria "${cat.name}" possui ${usedRulesCount} regra(s) automática(s) vinculada(s). Remova ou altere as regras na aba "Regras Automáticas" antes de excluí-la.`
      );
      setConfirmDeleteId(null);
      return;
    }
    try {
      await deleteCategory(uid, cat.id);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Não foi possível excluir a categoria.'));
      setConfirmDeleteId(null);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleError(null);

    const targetCategory =
      ruleCategories.find((c) => c.id === ruleCategoryId) || ruleCategories[0];
    if (!targetCategory) {
      setRuleError('Selecione uma categoria válida.');
      return;
    }

    const chosenCard =
      ruleType === 'expense' && ruleCardId ? cards.find((c) => c.id === ruleCardId) : undefined;

    const parsedTags = ruleTagsInput
      .split(/[,;\s]+/)
      .map((t) => t.trim().replace(/^#+/, '').toLowerCase().slice(0, 24))
      .filter(Boolean);

    setSavingRule(true);
    try {
      await upsertCategoryRule(uid, categoryRules, {
        pattern: rulePattern,
        type: ruleType,
        categoryId: targetCategory.id,
        categoryName: targetCategory.name,
        cardId: chosenCard?.id || '',
        cardName: chosenCard?.name || '',
        tags: parsedTags,
      });
      setRulePattern('');
      setRuleCardId('');
      setRuleTagsInput('');
    } catch (err) {
      setRuleError(formatUserErrorMessage(err, 'Não foi possível salvar a regra automática.'));
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    setRuleError(null);
    setDeletingRuleId(ruleId);
    try {
      await deleteCategoryRule(uid, ruleId);
    } catch (err) {
      setRuleError(formatUserErrorMessage(err, 'Não foi possível excluir a regra.'));
    } finally {
      setDeletingRuleId(null);
    }
  };

  const renderList = (title: string, items: Category[], isExpenseList: boolean) => (
    <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100">{title}</h2>
          {isExpenseList && budgetSummary.count > 0 && (
            <p className="text-xs text-slate-400 mt-0.5">
              {budgetSummary.count}{' '}
              {budgetSummary.count === 1 ? 'categoria com teto' : 'categorias com teto'} · Total{' '}
              <span className="font-mono-tabular text-slate-200">
                {formatCurrencyBRL(budgetSummary.totalLimitCents)}
              </span>
              /mês
            </p>
          )}
        </div>
        <span className="font-mono-tabular text-xs text-slate-500">{items.length}</span>
      </div>
      <div className="divide-y divide-slate-800/60">
        {items.map((cat) => {
          const limitCents = cat.type === 'expense' ? cat.monthlyLimitCents ?? 0 : 0;
          const spentCents = currentMonthSpentByCategory.get(cat.id) ?? 0;
          const pct = limitCents > 0 ? (spentCents / limitCents) * 100 : 0;
          const barWidth = Math.min(100, Math.max(0, pct));
          const budgetStatus =
            spentCents > limitCents ? 'Excedido' : pct >= 80 ? 'Próximo do limite' : 'Dentro do limite';
          const barColor =
            spentCents > limitCents
              ? 'bg-red-500'
              : pct >= 80
              ? 'bg-amber-500'
              : 'bg-emerald-500';
          const statusColor =
            spentCents > limitCents
              ? 'text-red-400'
              : pct >= 80
              ? 'text-amber-400'
              : 'text-emerald-400';

          return (
            <div
              key={cat.id}
              className="px-5 py-3.5 hover:bg-slate-800/30 transition-colors space-y-2"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm shrink-0"
                    style={{ backgroundColor: cat.color }}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-200 truncate">{cat.name}</p>
                    <p className="text-xs text-slate-500">
                      {cat.isDefault ? 'Categoria padrão' : 'Personalizada'}
                      {cat.type === 'expense' && cat.spendingGroup === 'essencial' && ' · Essencial'}
                      {cat.type === 'expense' && cat.spendingGroup === 'nao_essencial' && ' · Extra'}
                      {limitCents > 0 && (
                        <>
                          {' '}
                          · Teto mensal{' '}
                          <span className="font-mono-tabular text-slate-300">
                            {formatCurrencyBRL(limitCents)}
                          </span>
                          {cat.rolloverEnabled ? ' · Acumula sobra' : ''}
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {confirmDeleteId === cat.id ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDelete(cat)}
                      className="text-xs font-medium text-red-400 hover:text-red-300"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="text-xs text-slate-400 hover:text-slate-200"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEdit(cat)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                      aria-label={`Editar ${cat.name}`}
                      title="Editar categoria e orçamento"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(cat.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                      aria-label={`Excluir ${cat.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {limitCents > 0 && (
                <div className="pl-6 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400 font-mono-tabular">
                      {formatCurrencyBRL(spentCents)} de {formatCurrencyBRL(limitCents)} neste mês
                    </span>
                    <span className={`font-medium ${statusColor}`}>
                      {budgetStatus} ({pct.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#0B1120] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const activeRuleCategoryId =
    ruleCategories.some((c) => c.id === ruleCategoryId)
      ? ruleCategoryId
      : ruleCategories[0]?.id || '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Planejamento e Categorias
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Organize categorias com tetos mensais, acompanhe metas financeiras e automatize regras de
            importação
          </p>
        </div>
      </div>

      {/* Sub-view Switcher */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
        <button
          type="button"
          onClick={() => setSubView('categories')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            subView === 'categories'
              ? 'bg-slate-800 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Target className="w-3.5 h-3.5" />
          Categorias e Orçamentos ({categories.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('goals')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            subView === 'goals'
              ? 'bg-slate-800 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          Metas ({goals.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('rules')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            subView === 'rules'
              ? 'bg-slate-800 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Regras Automáticas ({categoryRules.length})
        </button>
      </div>

      {subView === 'goals' ? (
        <GoalsPanel uid={uid} goals={goals} transactions={transactions} />
      ) : subView === 'rules' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveRule}
            className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-400" />
                Nova regra automática de importação
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Sempre que uma fatura ou extrato importado contiver essa palavra-chave, a categoria
                (e cartão opcional) será aplicada automaticamente.
              </p>
            </div>

            {ruleError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
                {ruleError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Palavra-chave na descrição *
                </label>
                <input
                  type="text"
                  value={rulePattern}
                  onChange={(e) => setRulePattern(e.target.value)}
                  maxLength={60}
                  placeholder="Ex.: uber, ifood, netflix, carrefour"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Tipo *</label>
                <select
                  value={ruleType}
                  onChange={(e) => {
                    const nextType = e.target.value as TransactionType;
                    setRuleType(nextType);
                    setRuleCategoryId('');
                    if (nextType === 'income') setRuleCardId('');
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                >
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                </select>
              </div>

              <div className={cards.length > 0 && ruleType === 'expense' ? 'md:col-span-2' : 'md:col-span-4'}>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Categoria *
                </label>
                <select
                  value={activeRuleCategoryId}
                  onChange={(e) => setRuleCategoryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                >
                  {ruleCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              {cards.length > 0 && ruleType === 'expense' && (
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Cartão (opcional)
                  </label>
                  <select
                    value={ruleCardId}
                    onChange={(e) => setRuleCardId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                  >
                    <option value="">Sem cartão</option>
                    {cards.map((card) => (
                      <option key={card.id} value={card.id}>
                        {card.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={savingRule}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  {savingRule ? 'Salvando...' : 'Salvar regra'}
                </button>
              </div>
            </div>

            <div className="max-w-md">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Tags automáticas (opcional, separadas por vírgula)
              </label>
              <input
                type="text"
                value={ruleTagsInput}
                onChange={(e) => setRuleTagsInput(e.target.value)}
                placeholder="Ex.: trabalho, reembolso, viagem"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
              />
            </div>
          </form>

          <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-100">
                Regras memorizadas ({categoryRules.length})
              </h2>
            </div>

            {categoryRules.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="text-sm text-slate-300">Nenhuma regra automática cadastrada.</p>
                <p className="text-xs text-slate-500">
                  Cadastre acima ou clique em &quot;Memorizar&quot; durante a revisão de qualquer
                  extrato ou fatura importada.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/60">
                {categoryRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-800/30"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-sm font-medium text-slate-100 font-mono-tabular">
                        &quot;{rule.pattern}&quot;
                      </p>
                      <p className="text-xs text-slate-400">
                        {rule.type === 'income' ? 'Receita' : 'Despesa'} · Categoria:{' '}
                        <span className="text-slate-200">{rule.categoryName}</span>
                        {rule.cardName && (
                          <>
                            {' '}
                            · Cartão: <span className="text-slate-200">{rule.cardName}</span>
                          </>
                        )}
                        {Array.isArray(rule.tags) && rule.tags.length > 0 && (
                          <>
                            {' '}
                            ·{' '}
                            <span className="font-mono text-sky-300">
                              {rule.tags.map((t) => `#${t}`).join(' ')}
                            </span>
                          </>
                        )}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={deletingRuleId === rule.id}
                      onClick={() => handleDeleteRule(rule.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 disabled:opacity-40"
                      aria-label={`Excluir regra ${rule.pattern}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Create / Edit Category Form */}
          <form
            onSubmit={handleSubmit}
            className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Target className="w-4 h-4 text-blue-400" />
                {editingId ? 'Editar categoria e orçamento' : 'Nova categoria ou teto mensal'}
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

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Nome *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  placeholder="Ex.: Investimentos Cripto"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Tipo *</label>
                <select
                  value={type}
                  onChange={(e) => {
                    const nextType = e.target.value as TransactionType;
                    setType(nextType);
                    if (nextType === 'income') {
                      setBudgetInput('');
                      setSpendingGroup('auto');
                    }
                  }}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                >
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Classificação
                </label>
                <select
                  disabled={type !== 'expense'}
                  value={spendingGroup}
                  onChange={(e) => setSpendingGroup(e.target.value as SpendingGroupPreference)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 disabled:opacity-40"
                >
                  <option value="auto">Automático</option>
                  <option value="essencial">Essencial</option>
                  <option value="nao_essencial">Extra / cortável</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Orçamento mensal (opcional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={type !== 'expense'}
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  placeholder={type === 'expense' ? 'Ex.: 1.200,00 (ou vazio)' : 'Disponível para despesas'}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular disabled:opacity-40"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  {saving ? 'Salvando...' : editingId ? 'Atualizar' : 'Adicionar'}
                </button>
              </div>
            </div>

            {type === 'expense' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={rolloverEnabled}
                  onChange={(e) => setRolloverEnabled(e.target.checked)}
                  className="rounded border-slate-700 bg-[#0B1120] text-blue-600"
                />
                <span>Acumular sobra do limite para o mês seguinte (rollover)</span>
              </label>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs font-medium text-slate-400 mr-1">Cor:</span>
              {CATEGORY_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setColor(preset)}
                  className={`w-6 h-6 rounded-md flex items-center justify-center border transition-transform ${
                    color === preset ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: preset }}
                  aria-label={`Selecionar cor ${preset}`}
                >
                  {color === preset && <Check className="w-3 h-3 text-white" />}
                </button>
              ))}
            </div>
          </form>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {renderList('Categorias de Receitas', incomeCategories, false)}
            {renderList('Categorias de Despesas', expenseCategories, true)}
          </div>
        </>
      )}
    </div>
  );
}
