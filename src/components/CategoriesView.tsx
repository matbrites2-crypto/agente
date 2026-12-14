import React, { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { CATEGORY_COLOR_PRESETS } from '../lib/defaultCategories';
import { createCategory, deleteCategory, updateCategory } from '../services/firestoreService';
import { Category, Transaction, TransactionType } from '../types/finance';

interface CategoriesViewProps {
  uid: string;
  categories: Category[];
  transactions: Transaction[];
}

export function CategoriesView({ uid, categories, transactions }: CategoriesViewProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<TransactionType>('expense');
  const [color, setColor] = useState(CATEGORY_COLOR_PRESETS[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const incomeCategories = categories.filter((c) => c.type === 'income');
  const expenseCategories = categories.filter((c) => c.type === 'expense');

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setType('expense');
    setColor(CATEGORY_COLOR_PRESETS[0]);
    setErrorMsg(null);
  };

  const startEdit = (cat: Category) => {
    setEditingId(cat.id);
    setName(cat.name);
    setType(cat.type);
    setColor(cat.color);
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

    setSaving(true);
    try {
      if (editingId) {
        await updateCategory(uid, editingId, { name: trimmed, type, color });
      } else {
        await createCategory(uid, { name: trimmed, type, color });
      }
      resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar categoria.');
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
    try {
      await deleteCategory(uid, cat.id);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível excluir a categoria.');
      setConfirmDeleteId(null);
    }
  };

  const renderList = (title: string, items: Category[]) => (
    <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
        <h2 className="font-display text-base font-semibold text-slate-100">{title}</h2>
        <span className="font-mono-tabular text-xs text-slate-500">{items.length}</span>
      </div>
      <div className="divide-y divide-slate-800/60">
        {items.map((cat) => (
          <div
            key={cat.id}
            className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-800/30 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className="w-3 h-3 rounded-sm shrink-0"
                style={{ backgroundColor: cat.color }}
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-200 truncate">{cat.name}</p>
                <p className="text-xs text-slate-500">
                  {cat.isDefault ? 'Categoria padrão' : 'Personalizada'}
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
                  aria-label="Editar categoria"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(cat.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                  aria-label="Excluir categoria"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-100">Categorias</h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Organize categorias padrão e crie classificações personalizadas para sua conta
        </p>
      </div>

      {/* Create / Edit Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            {editingId ? 'Editar categoria' : 'Nova categoria personalizada'}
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
          <div className="md:col-span-4">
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

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Tipo *</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as TransactionType)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              <option value="expense">Despesa</option>
              <option value="income">Receita</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Cor</label>
            <div className="flex flex-wrap gap-1.5 py-1">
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
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {renderList('Categorias de Receitas', incomeCategories)}
        {renderList('Categorias de Despesas', expenseCategories)}
      </div>
    </div>
  );
}
