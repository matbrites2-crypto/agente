import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { formatCurrencyBRL, formatDateBR } from '../lib/formatters';
import { deleteTransaction } from '../services/firestoreService';
import { Category, CreditCard, Transaction, TransactionType } from '../types/finance';

interface TransactionsViewProps {
  uid: string;
  transactions: Transaction[];
  categories: Category[];
  cards: CreditCard[];
  onOpenNew: (defaultType?: TransactionType) => void;
  onEditTransaction: (tx: Transaction) => void;
}

export function TransactionsView({
  uid,
  transactions,
  categories,
  cards,
  onOpenNew,
  onEditTransaction,
}: TransactionsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [cardFilter, setCardFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const cardNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cards) map.set(c.id, c.name);
    return map;
  }, [cards]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) return false;
      if (cardFilter === 'none' && tx.cardId) return false;
      if (cardFilter !== 'all' && cardFilter !== 'none' && tx.cardId !== cardFilter) return false;
      if (startDate && tx.date < startDate) return false;
      if (endDate && tx.date > endDate) return false;
      const resolvedCard = (tx.cardId && cardNameMap.get(tx.cardId)) || tx.cardName || '';
      if (
        q &&
        !tx.description.toLowerCase().includes(q) &&
        !(tx.notes || '').toLowerCase().includes(q) &&
        !tx.categoryName.toLowerCase().includes(q) &&
        !resolvedCard.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [transactions, search, typeFilter, categoryFilter, cardFilter, startDate, endDate, cardNameMap]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const tx of filtered) {
      if (tx.type === 'income') income += tx.amountCents;
      else expense += tx.amountCents;
    }
    return { income, expense, net: income - expense };
  }, [filtered]);

  const handleConfirmDelete = async (id: string) => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteTransaction(uid, id);
      setConfirmDeleteId(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Não foi possível excluir a movimentação.'
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Movimentações</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Consulte, filtre e gerencie todas as suas receitas e despesas
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenNew('income')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-500/40 bg-emerald-600/10 hover:bg-emerald-600/20 text-xs font-medium text-emerald-300 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova receita
          </button>
          <button
            type="button"
            onClick={() => onOpenNew('expense')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova despesa
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar descrição ou observação..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
            />
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filtrar por categoria"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              <option value="all">Todas as categorias</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} ({cat.type === 'income' ? 'Receita' : 'Despesa'})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <input
              type="date"
              aria-label="Data inicial"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-2">
            <input
              type="date"
              aria-label="Data final"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
            />
          </div>

          <div className="md:col-span-1 flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setTypeFilter('all');
                setCategoryFilter('all');
                setCardFilter('all');
                setStartDate('');
                setEndDate('');
              }}
              className="text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap"
            >
              Limpar
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-[#0B1120] border border-slate-800 rounded-lg">
              {(['all', 'income', 'expense'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setTypeFilter(opt)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    typeFilter === opt
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt === 'all' ? 'Todas' : opt === 'income' ? 'Receitas' : 'Despesas'}
                </button>
              ))}
            </div>

            {cards.length > 0 && (
              <select
                aria-label="Filtrar por cartão"
                value={cardFilter}
                onChange={(e) => setCardFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
              >
                <option value="all">Todos os cartões</option>
                <option value="none">Sem cartão (Conta / Pix)</option>
                {cards.map((card) => (
                  <option key={card.id} value={card.id}>
                    Cartão: {card.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs">
            <span className="text-slate-400">
              Receitas:{' '}
              <strong className="font-mono-tabular text-emerald-400">
                {formatCurrencyBRL(totals.income)}
              </strong>
            </span>
            <span className="text-slate-400">
              Despesas:{' '}
              <strong className="font-mono-tabular text-red-400">
                {formatCurrencyBRL(totals.expense)}
              </strong>
            </span>
            <span className="text-slate-400">
              Saldo filtrado:{' '}
              <strong
                className={`font-mono-tabular ${
                  totals.net >= 0 ? 'text-blue-400' : 'text-red-400'
                }`}
              >
                {formatCurrencyBRL(totals.net)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {deleteError && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {deleteError}
        </div>
      )}

      {/* Table */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm text-slate-300">Nenhuma movimentação encontrada.</p>
            <p className="text-xs text-slate-500">
              Ajuste os filtros acima ou cadastre um novo lançamento.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 px-5 font-medium">Data</th>
                  <th className="py-3 px-4 font-medium">Descrição</th>
                  <th className="py-3 px-4 font-medium">Categoria</th>
                  <th className="py-3 px-4 font-medium text-right">Valor</th>
                  <th className="py-3 px-5 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {filtered.map((tx) => (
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
                    <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                      {tx.type === 'income' ? 'Receita' : 'Despesa'} · {tx.categoryName}
                      {tx.cardId ? ` · ${cardNameMap.get(tx.cardId) || tx.cardName || 'Cartão'}` : ''}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono-tabular text-right font-medium whitespace-nowrap ${
                        tx.type === 'income' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : '-'} {formatCurrencyBRL(tx.amountCents)}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      {confirmDeleteId === tx.id ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => handleConfirmDelete(tx.id)}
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
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                            aria-label="Editar movimentação"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(tx.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                            aria-label="Excluir movimentação"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
