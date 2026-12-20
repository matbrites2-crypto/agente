import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatUserErrorMessage,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  createInstallmentTransactionsBatch,
  createTransaction,
  updateTransaction,
} from '../services/firestoreService';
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
  const [installmentsCount, setInstallmentsCount] = useState<number>(1);
  const [amountMode, setAmountMode] = useState<'total' | 'installment'>('total');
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
      setCardId(
        editingTransaction.type === 'expense'
          ? editingTransaction.cardId || (editingTransaction.isBoleto ? '__boleto__' : '')
          : ''
      );
      setDate(editingTransaction.date);
      setNotes(editingTransaction.notes || '');
      setInstallmentsCount(1);
      setAmountMode('total');
    } else {
      setType(defaultType);
      setDescription('');
      setAmountInput('');
      setDate(getTodaySaoPauloISO());
      setNotes('');
      const firstCat = categories.find((c) => c.type === defaultType);
      setCategoryId(firstCat?.id || '');
      setCardId(defaultType === 'expense' ? defaultCardId || '' : '');
      setInstallmentsCount(1);
      setAmountMode('total');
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

  const parsedAmountPreviewCents = useMemo(() => parseBRLInputToCents(amountInput), [amountInput]);

  if (!open) return null;

  const isInstallmentFlow = !editingTransaction && type === 'expense' && installmentsCount > 1;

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

    const isBoletoSelected = type === 'expense' && cardId === '__boleto__';
    const chosenCard =
      type === 'expense' && cardId && cardId !== '__boleto__'
        ? cards.find((c) => c.id === cardId)
        : undefined;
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
          isBoleto: isBoletoSelected,
          boletoPaid: isBoletoSelected ? Boolean(editingTransaction.boletoPaid) : false,
        });
      } else if (isInstallmentFlow) {
        await createInstallmentTransactionsBatch(
          uid,
          {
            description: trimmedDesc,
            amountCents,
            type,
            categoryId: chosenCategory.id,
            categoryName: chosenCategory.name,
            date,
            notes,
            cardId: resolvedCardId,
            cardName: resolvedCardName,
            isBoleto: isBoletoSelected,
          },
          installmentsCount,
          amountMode === 'total'
        );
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
          isBoleto: isBoletoSelected,
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        formatUserErrorMessage(err, 'Erro ao salvar movimentação. Tente novamente.')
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
      <div className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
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
              onClick={() => {
                setType('income');
                setInstallmentsCount(1);
              }}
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
              placeholder={type === 'income' ? 'Ex.: Salário mensal' : 'Ex.: Supermercado ou Notebook'}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {isInstallmentFlow && amountMode === 'installment'
                  ? 'Valor da parcela (R$) *'
                  : isInstallmentFlow
                  ? 'Valor total da compra (R$) *'
                  : 'Valor (R$) *'}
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
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {isInstallmentFlow ? 'Data da 1ª parcela *' : 'Data *'}
              </label>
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

          {type === 'expense' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Cartão ou Boleto (aba Faturas)
              </label>
              <select
                value={cardId}
                onChange={(e) => setCardId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                <option value="">Conta / Pix / Dinheiro (sem fatura)</option>
                <option value="__boleto__">Boleto (entra na aba Faturas)</option>
                {cards.map((card) => (
                  <option key={card.id} value={card.id}>
                    Cartão: {card.name}
                    {card.lastDigits ? ` (•••• ${card.lastDigits})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Installments Option (New Expenses Only) */}
          {!editingTransaction && type === 'expense' && (
            <div className="p-3.5 rounded-lg bg-[#0B1120] border border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Parcelamento
                  </label>
                  <select
                    value={installmentsCount}
                    onChange={(e) => setInstallmentsCount(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  >
                    <option value={1}>À vista (1x)</option>
                    {Array.from({ length: 47 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n}>
                        Parcelado em {n}x mensais
                      </option>
                    ))}
                  </select>
                </div>

                {installmentsCount > 1 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      O valor informado é
                    </label>
                    <select
                      value={amountMode}
                      onChange={(e) => setAmountMode(e.target.value as 'total' | 'installment')}
                      className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                    >
                      <option value="total">Valor total da compra</option>
                      <option value="installment">Valor de cada parcela</option>
                    </select>
                  </div>
                )}
              </div>

              {installmentsCount > 1 && parsedAmountPreviewCents && (
                <p className="text-[11px] text-blue-300 font-mono-tabular">
                  {amountMode === 'total'
                    ? `Serão lançadas ${installmentsCount} parcelas mensais de aprox. ${formatCurrencyBRL(
                        Math.round(parsedAmountPreviewCents / installmentsCount)
                      )} (total ${formatCurrencyBRL(parsedAmountPreviewCents)}).`
                    : `Serão lançadas ${installmentsCount} parcelas mensais de ${formatCurrencyBRL(
                        parsedAmountPreviewCents
                      )} (total ${formatCurrencyBRL(parsedAmountPreviewCents * installmentsCount)}).`}
                </p>
              )}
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
              {saving
                ? 'Salvando...'
                : editingTransaction
                ? 'Salvar alterações'
                : isInstallmentFlow
                ? `Lançar ${installmentsCount}x`
                : 'Cadastrar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
