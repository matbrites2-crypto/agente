import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  formatCentsForInput,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import { createTransaction, updateTransaction } from '../services/firestoreService';
import { Category, CreditCard, Transaction, TransactionType } from '../types/finance';

interface TransactionModalProps {
  open: boolean;
  uid: string;
  categories: Category[];
  cards: CreditCard[];
  editingTransaction: Transaction | null;
  defaultType?: TransactionType;
  defaultCardId?: string;
  onClose: () => void;
}

export function TransactionModal({
  open,
  uid,
  categories,
  cards,
  editingTransaction,
  defaultType = 'expense',
  defaultCardId = '',
  onClose,
}: TransactionModalProps) {
  const [type, setType] = useState<TransactionType>(defaultType);
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [cardId, setCardId] = useState('');
  const [date, setDate] = useState(getTodaySaoPauloISO());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === type),
    [categories, type]
  );

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editingTransaction) {
      setType(editingTransaction.type);
      setDescription(editingTransaction.description);
      setAmountInput(formatCentsForInput(editingTransaction.amountCents));
      setCategoryId(editingTransaction.categoryId);
      setCardId(editingTransaction.type === 'expense' ? editingTransaction.cardId || '' : '');
      setDate(editingTransaction.date);
      setNotes(editingTransaction.notes || '');
    } else {
      setType(defaultType);
      setDescription('');
      setAmountInput('');
      setDate(getTodaySaoPauloISO());
      setNotes('');
      const firstCat = categories.find((c) => c.type === defaultType);
      setCategoryId(firstCat?.id || '');
      setCardId(defaultType === 'expense' ? defaultCardId || '' : '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingTransaction, defaultType, defaultCardId]);

  useEffect(() => {
    if (!open) return;
    const stillValid = filteredCategories.some((c) => c.id === categoryId);
    if (!stillValid) {
      setCategoryId(filteredCategories[0]?.id || '');
    }
  }, [type, filteredCategories, categoryId, open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      setErrorMsg('Informe uma descrição para a movimentação.');
      return;
    }

    const amountCents = parseBRLInputToCents(amountInput);
    if (!amountCents) {
      setErrorMsg('Informe um valor numérico maior que zero (ex.: 150,00).');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setErrorMsg('Selecione uma data válida.');
      return;
    }

    const chosenCategory = filteredCategories.find((c) => c.id === categoryId);
    if (!chosenCategory) {
      setErrorMsg('Selecione uma categoria válida para este tipo de movimentação.');
      return;
    }

    const chosenCard = type === 'expense' && cardId ? cards.find((c) => c.id === cardId) : undefined;
    const resolvedCardId = chosenCard?.id || '';
    const resolvedCardName = chosenCard?.name || '';

    setSaving(true);
    try {
      if (editingTransaction) {
        await updateTransaction(uid, editingTransaction.id, {
          description: trimmedDesc,
          amountCents,
          type,
          categoryId: chosenCategory.id,
          categoryName: chosenCategory.name,
          date,
          notes,
          cardId: resolvedCardId,
          cardName: resolvedCardName,
        });
      } else {
        await createTransaction(uid, {
          description: trimmedDesc,
          amountCents,
          type,
          categoryId: chosenCategory.id,
          categoryName: chosenCategory.name,
          date,
          notes,
          cardId: resolvedCardId,
          cardName: resolvedCardName,
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar movimentação. Tente novamente.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-100">
            {editingTransaction ? 'Editar movimentação' : 'Nova movimentação'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Type Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B1120] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setType('expense')}
              className={`py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                type === 'expense'
                  ? 'bg-red-600/20 text-red-400 border border-red-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Despesa
            </button>
            <button
              type="button"
              onClick={() => setType('income')}
              className={`py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                type === 'income'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Receita
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Descrição *</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={120}
              placeholder={type === 'income' ? 'Ex.: Salário mensal' : 'Ex.: Supermercado'}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Valor (R$) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0,00"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Data *</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Categoria *</label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              {filteredCategories.length === 0 ? (
                <option value="">Nenhuma categoria disponível</option>
              ) : (
                filteredCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))
              )}
            </select>
          </div>

          {type === 'expense' && cards.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Cartão (opcional)
              </label>
              <select
                value={cardId}
                onChange={(e) => setCardId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                <option value="">Nenhum (Conta / Pix / Dinheiro)</option>
                {cards.map((card) => (
                  <option key={card.id} value={card.id}>
                    {card.name}
                    {card.lastDigits ? ` (•••• ${card.lastDigits})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Observações (opcional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={300}
              placeholder="Detalhes adicionais sobre este lançamento..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300 transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
            >
              {saving ? 'Salvando...' : editingTransaction ? 'Salvar alterações' : 'Cadastrar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
