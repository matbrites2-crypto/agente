import React, { useMemo, useState } from 'react';
import { AlertTriangle, BookmarkPlus, CheckCircle2, PlusCircle } from 'lucide-react';
import { formatDateBR, formatUserErrorMessage, parseBRLInputToCents } from '../lib/formatters';
import {
  DuplicateMatch,
  extractMerchantPattern,
  findDuplicateTransaction,
} from '../lib/importIntelligence';
import { upsertCategoryRule } from '../services/firestoreService';
import {
  AppTab,
  Category,
  CategoryRule,
  CreditCard,
  SuggestedTransaction,
  Transaction,
  TransactionType,
} from '../types/finance';

interface SuggestedTransactionsPanelProps {
  uid?: string;
  items: SuggestedTransaction[];
  amountDrafts: Record<string, string>;
  categories: Category[];
  cards: CreditCard[];
  existingTransactions?: Transaction[];
  categoryRules?: CategoryRule[];
  savingBatch: boolean;
  saveSuccessMsg: string | null;
  onUpdateItem: (localId: string, patch: Partial<SuggestedTransaction>) => void;
  onChangeAmountDraft: (localId: string, value: string) => void;
  onApplyCardBatch: (cardId: string) => void;
  onSaveSelected: () => void;
  onClose: () => void;
  onNavigateTab?: (tab: AppTab) => void;
}

export function SuggestedTransactionsPanel({
  uid,
  items,
  amountDrafts,
  categories,
  cards,
  existingTransactions = [],
  categoryRules = [],
  savingBatch,
  saveSuccessMsg,
  onUpdateItem,
  onChangeAmountDraft,
  onApplyCardBatch,
  onSaveSelected,
  onClose,
  onNavigateTab,
}: SuggestedTransactionsPanelProps) {
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null);
  const [savedRulesMap, setSavedRulesMap] = useState<Record<string, string>>({});
  const [ruleFeedbackError, setRuleFeedbackError] = useState<string | null>(null);

  const duplicateMap = useMemo(() => {
    const map = new Map<string, DuplicateMatch>();
    if (existingTransactions.length === 0) return map;

    for (const item of items) {
      if (item.saved) continue;
      const draftStr = amountDrafts[item.localId];
      const parsedCents = draftStr ? parseBRLInputToCents(draftStr) : item.amountCents;
      const match = findDuplicateTransaction(
        {
          description: item.description,
          date: item.date,
          amountCents: parsedCents || item.amountCents,
          type: item.type,
        },
        existingTransactions
      );
      if (match) {
        map.set(item.localId, match);
      }
    }
    return map;
  }, [items, amountDrafts, existingTransactions]);

  if (items.length === 0) return null;

  const pendingSelectedCount = items.filter((i) => i.selected && !i.saved).length;
  const selectedDuplicatesCount = items.filter(
    (i) => i.selected && !i.saved && duplicateMap.has(i.localId)
  ).length;
  const totalDuplicatesCount = items.filter((i) => !i.saved && duplicateMap.has(i.localId)).length;

  const handleUncheckDuplicates = () => {
    for (const item of items) {
      if (item.selected && !item.saved && duplicateMap.has(item.localId)) {
        onUpdateItem(item.localId, { selected: false });
      }
    }
  };

  const handleMemorizeRule = async (item: SuggestedTransaction) => {
    if (!uid || savingRuleId) return;
    const pattern = extractMerchantPattern(item.description);
    const cat =
      categories.find((c) => c.id === item.categoryId && c.type === item.type) ||
      categories.find((c) => c.type === item.type);
    if (!cat) return;

    const card =
      item.type === 'expense' && item.cardId ? cards.find((c) => c.id === item.cardId) : undefined;

    setRuleFeedbackError(null);
    setSavingRuleId(item.localId);
    try {
      await upsertCategoryRule(uid, categoryRules, {
        pattern,
        type: item.type,
        categoryId: cat.id,
        categoryName: cat.name,
        cardId: card?.id || '',
        cardName: card?.name || '',
      });
      setSavedRulesMap((prev) => ({ ...prev, [item.localId]: pattern }));
    } catch (err) {
      setRuleFeedbackError(formatUserErrorMessage(err, 'Não foi possível memorizar a regra.'));
    } finally {
      setSavingRuleId(null);
    }
  };

  return (
    <div className="bg-[#0B1120] border border-blue-500/40 rounded-xl p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Lançamentos identificados para revisão ({items.length})
          </h3>
          <p className="text-xs text-slate-400">
            Confira ou edite os campos antes de adicionar ao seu extrato.
            {totalDuplicatesCount > 0 && (
              <span className="text-amber-400 font-medium">
                {' '}
                · {totalDuplicatesCount}{' '}
                {totalDuplicatesCount === 1
                  ? 'item parecido com lançamento existente'
                  : 'itens parecidos com lançamentos existentes'}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedDuplicatesCount > 0 && (
            <button
              type="button"
              onClick={handleUncheckDuplicates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/50 bg-amber-950/30 hover:bg-amber-950/50 text-xs font-medium text-amber-300 transition-colors whitespace-nowrap"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Desmarcar duplicados ({selectedDuplicatesCount})
            </button>
          )}
          <select
            aria-label="Aplicar destino a todas as despesas sugeridas"
            defaultValue=""
            onChange={(e) => onApplyCardBatch(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-700 text-xs text-slate-200"
          >
            <option value="">Definir destino em lote...</option>
            <option value="__boleto__">Todos como Boleto (Faturas)</option>
            <option value="__none__">Todos sem fatura (Conta / Pix)</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                Todas no {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300"
          >
            Fechar
          </button>
          {pendingSelectedCount > 0 && (
            <button
              type="button"
              disabled={savingBatch}
              onClick={onSaveSelected}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              {savingBatch
                ? 'Salvando...'
                : `Adicionar selecionados (${pendingSelectedCount})`}
            </button>
          )}
        </div>
      </div>

      {ruleFeedbackError && (
        <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {ruleFeedbackError}
        </div>
      )}

      {saveSuccessMsg && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
          <span>{saveSuccessMsg}</span>
          {onNavigateTab && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateTab('cards')}
                className="font-medium underline text-emerald-200 whitespace-nowrap"
              >
                Ver em Faturas
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('transactions')}
                className="font-medium underline text-emerald-200 whitespace-nowrap"
              >
                Ver em Movimentações
              </button>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
        {items.map((item) => {
          const filteredCats = categories.filter((c) => c.type === item.type);
          const dupMatch = duplicateMap.get(item.localId);
          const memorizedPattern = savedRulesMap[item.localId];

          return (
            <div
              key={item.localId}
              className={`p-3 rounded-lg border space-y-2 ${
                item.saved
                  ? 'bg-emerald-950/20 border-emerald-800/50'
                  : dupMatch
                  ? 'bg-amber-950/15 border-amber-500/40'
                  : 'bg-[#111827] border-slate-800'
              }`}
            >
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                <div className="md:col-span-3 flex items-center gap-2.5">
                  {item.saved ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) =>
                        onUpdateItem(item.localId, {
                          selected: e.target.checked,
                        })
                      }
                      className="rounded border-slate-700 bg-[#0B1120] text-blue-600"
                      aria-label="Selecionar lançamento"
                    />
                  )}
                  <input
                    type="text"
                    disabled={item.saved}
                    value={item.description}
                    maxLength={120}
                    onChange={(e) =>
                      onUpdateItem(item.localId, {
                        description: e.target.value,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 disabled:opacity-60"
                  />
                </div>

                <div className="md:col-span-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={item.saved}
                    value={amountDrafts[item.localId] ?? ''}
                    onChange={(e) => onChangeAmountDraft(item.localId, e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular disabled:opacity-60"
                  />
                </div>

                <div className="md:col-span-1">
                  <select
                    disabled={item.saved}
                    value={item.type}
                    onChange={(e) =>
                      onUpdateItem(item.localId, {
                        type: e.target.value as TransactionType,
                      })
                    }
                    className="w-full px-1.5 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 disabled:opacity-60"
                  >
                    <option value="expense">Desp.</option>
                    <option value="income">Rec.</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <select
                    disabled={item.saved}
                    value={item.categoryId}
                    onChange={(e) => {
                      const found = filteredCats.find((c) => c.id === e.target.value);
                      onUpdateItem(item.localId, {
                        categoryId: e.target.value,
                        categoryName: found?.name || item.categoryName,
                      });
                    }}
                    className="w-full px-2 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 disabled:opacity-60"
                  >
                    {filteredCats.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  {item.type === 'expense' ? (
                    <select
                      disabled={item.saved}
                      value={item.cardId ? item.cardId : item.isBoleto ? '__boleto__' : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__boleto__') {
                          onUpdateItem(item.localId, {
                            cardId: '',
                            cardName: '',
                            isBoleto: true,
                          });
                          return;
                        }
                        const foundCard = cards.find((c) => c.id === val);
                        onUpdateItem(item.localId, {
                          cardId: foundCard?.id || '',
                          cardName: foundCard?.name || '',
                          isBoleto: false,
                        });
                      }}
                      className="w-full px-2 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 disabled:opacity-60"
                    >
                      <option value="">Conta / Pix</option>
                      <option value="__boleto__">Boleto (Faturas)</option>
                      {cards.map((card) => (
                        <option key={card.id} value={card.id}>
                          {card.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="block px-2 py-1.5 text-[11px] text-slate-500">
                      Receita
                    </span>
                  )}
                </div>

                <div className="md:col-span-2 flex items-center gap-1.5">
                  <input
                    type="date"
                    disabled={item.saved}
                    value={item.date}
                    onChange={(e) => onUpdateItem(item.localId, { date: e.target.value })}
                    className="w-full px-2 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular disabled:opacity-60"
                  />
                  {uid && (
                    <button
                      type="button"
                      disabled={savingRuleId === item.localId}
                      onClick={() => handleMemorizeRule(item)}
                      title="Memorizar categoria para compras parecidas nas próximas importações"
                      className="p-1.5 rounded bg-[#0B1120] border border-slate-800 hover:border-blue-500/50 text-slate-400 hover:text-blue-300 shrink-0 disabled:opacity-40"
                      aria-label={`Memorizar regra para ${item.description}`}
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {(dupMatch || memorizedPattern) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pl-6">
                  {dupMatch ? (
                    <span className="inline-flex items-center gap-1.5 text-amber-300">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      Possível duplicidade em {formatDateBR(dupMatch.date)}: &quot;
                      {dupMatch.description}&quot;
                    </span>
                  ) : (
                    <span />
                  )}
                  {memorizedPattern && (
                    <span className="text-blue-300">
                      Regra salva para &quot;{memorizedPattern}&quot;
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
