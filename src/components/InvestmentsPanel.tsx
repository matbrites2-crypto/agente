import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { InvestmentItem, InvestmentType } from '../types/finance';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatUserErrorMessage,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  createInvestment,
  deleteInvestment,
  updateInvestment,
} from '../services/firestoreService';
import { useConfirm, useToast } from './AppFeedback';

interface InvestmentsPanelProps {
  uid: string;
  investments: InvestmentItem[];
}

const ASSET_META: Record<InvestmentType, { label: string; color: string }> = {
  tesouro: { label: 'Tesouro Direto', color: '#10B981' },
  cdb: { label: 'CDB / Renda Fixa', color: '#3B82F6' },
  acoes: { label: 'Ações', color: '#6366F1' },
  fiis: { label: 'FIIs', color: '#F59E0B' },
  fundos: { label: 'Fundos', color: '#8B5CF6' },
  crypto: { label: 'Cripto', color: '#EC4899' },
  outros: { label: 'Outros', color: '#64748B' },
};

export const InvestmentsPanel: React.FC<InvestmentsPanelProps> = ({
  uid,
  investments,
}) => {
  const toast = useToast();
  const confirm = useConfirm();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [assetType, setAssetType] = useState<InvestmentType>('cdb');
  const [institution, setInstitution] = useState('');
  const [investedInput, setInvestedInput] = useState('');
  const [currentInput, setCurrentInput] = useState('');
  const [yieldPctInput, setYieldPctInput] = useState('10');
  const [saving, setSaving] = useState(false);

  const summary = useMemo(() => {
    const totalInvestedCents = investments.reduce((acc, i) => acc + i.investedCents, 0);
    const totalCurrentCents = investments.reduce((acc, i) => acc + i.currentCents, 0);
    const gainCents = totalCurrentCents - totalInvestedCents;
    const gainPct =
      totalInvestedCents > 0 ? (gainCents / totalInvestedCents) * 100 : 0;

    const byType = new Map<InvestmentType, number>();
    for (const inv of investments) {
      byType.set(inv.assetType, (byType.get(inv.assetType) ?? 0) + inv.currentCents);
    }
    const allocation = Array.from(byType.entries())
      .map(([type, cents]) => ({
        type,
        label: ASSET_META[type].label,
        color: ASSET_META[type].color,
        cents,
        pct: totalCurrentCents > 0 ? (cents / totalCurrentCents) * 100 : 0,
      }))
      .sort((a, b) => b.cents - a.cents);

    return { totalInvestedCents, totalCurrentCents, gainCents, gainPct, allocation };
  }, [investments]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setAssetType('cdb');
    setInstitution('');
    setInvestedInput('');
    setCurrentInput('');
    setYieldPctInput('10');
  };

  const startEdit = (inv: InvestmentItem) => {
    setEditingId(inv.id);
    setName(inv.name);
    setAssetType(inv.assetType);
    setInstitution(inv.institution ?? '');
    setInvestedInput(formatCentsForInput(inv.investedCents));
    setCurrentInput(formatCentsForInput(inv.currentCents));
    setYieldPctInput(String(inv.expectedAnnualYieldPct || 0));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const investedCents = investedInput.trim() ? parseBRLInputToCents(investedInput) : 0;
    const currentCents = currentInput.trim() ? parseBRLInputToCents(currentInput) : investedCents;
    if (!name.trim()) {
      toast.error('Informe o nome do ativo.');
      return;
    }
    if (investedCents === null || currentCents === null) {
      toast.error('Informe valores válidos em reais.');
      return;
    }
    const expectedAnnualYieldPct = Math.max(
      0,
      Math.min(500, Number(yieldPctInput.replace(',', '.')) || 0)
    );

    setSaving(true);
    try {
      if (editingId) {
        await updateInvestment(uid, editingId, {
          name,
          assetType,
          institution,
          investedCents,
          currentCents,
          expectedAnnualYieldPct,
        });
        toast.success('Investimento atualizado.');
      } else {
        await createInvestment(uid, {
          name,
          assetType,
          institution,
          investedCents,
          currentCents,
          expectedAnnualYieldPct,
        });
        toast.success('Investimento adicionado.');
      }
      resetForm();
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao salvar investimento.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (inv: InvestmentItem) => {
    const ok = await confirm({
      title: 'Excluir investimento',
      message: `Remover "${inv.name}" da sua carteira de investimentos?`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteInvestment(uid, inv.id);
      if (editingId === inv.id) resetForm();
      toast.success('Investimento removido.');
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao remover investimento.'));
    }
  };

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3.5">
          <p className="text-xs text-slate-400">Valor aplicado</p>
          <p
            data-nexo-currency="true"
            className="mt-1 text-lg font-bold font-mono-tabular text-slate-100"
          >
            {formatCurrencyBRL(summary.totalInvestedCents)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3.5">
          <p className="text-xs text-slate-400">Valor atual</p>
          <p
            data-nexo-currency="true"
            className="mt-1 text-lg font-bold font-mono-tabular text-emerald-400"
          >
            {formatCurrencyBRL(summary.totalCurrentCents)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3.5">
          <p className="text-xs text-slate-400">Rentabilidade acumulada</p>
          <div className="mt-1 flex items-center gap-2">
            {summary.gainCents >= 0 ? (
              <TrendingUp className="h-4 w-4 text-emerald-400" />
            ) : (
              <TrendingDown className="h-4 w-4 text-rose-400" />
            )}
            <p
              data-nexo-currency="true"
              className={`text-lg font-bold font-mono-tabular ${
                summary.gainCents >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {summary.gainCents >= 0 ? '+' : ''}
              {formatCurrencyBRL(summary.gainCents)}
            </p>
            <span
              className={`text-xs font-mono-tabular ${
                summary.gainCents >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              ({summary.gainPct >= 0 ? '+' : ''}
              {summary.gainPct.toFixed(1)}%)
            </span>
          </div>
        </div>
      </div>

      {/* Allocation Bar */}
      {summary.allocation.length > 0 && (
        <div className="rounded-2xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-100">Alocação por classe</h3>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
            {summary.allocation.map((item) => (
              <div
                key={item.type}
                style={{ width: `${Math.max(item.pct, 1)}%`, backgroundColor: item.color }}
                title={`${item.label}: ${item.pct.toFixed(1)}%`}
              />
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {summary.allocation.map((item) => (
              <div key={item.type} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-slate-300 truncate">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.label}
                </span>
                <span className="font-mono-tabular text-slate-400 whitespace-nowrap">
                  <span data-nexo-currency="true">{formatCurrencyBRL(item.cents)}</span> ·{' '}
                  {item.pct.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Form + List */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-slate-800/90 bg-[#111827] p-4 space-y-3 h-fit"
        >
          <h3 className="text-sm font-semibold text-slate-100">
            {editingId ? 'Editar investimento' : 'Novo investimento'}
          </h3>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Nome do ativo</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Tesouro Selic 2029"
              maxLength={60}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Classe</label>
              <select
                value={assetType}
                onChange={(e) => setAssetType(e.target.value as InvestmentType)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-2.5 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                {Object.entries(ASSET_META).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Instituição</label>
              <input
                type="text"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="Ex.: XP, Nubank"
                maxLength={40}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Valor aplicado (R$)</label>
              <input
                type="text"
                inputMode="decimal"
                value={investedInput}
                onChange={(e) => setInvestedInput(e.target.value)}
                placeholder="1.000,00"
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm font-mono-tabular text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Valor atual (R$)</label>
              <input
                type="text"
                inputMode="decimal"
                value={currentInput}
                onChange={(e) => setCurrentInput(e.target.value)}
                placeholder="1.120,00"
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm font-mono-tabular text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Rentabilidade anual esperada (% a.a.)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={yieldPctInput}
              onChange={(e) => setYieldPctInput(e.target.value)}
              placeholder="10,5"
              className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm font-mono-tabular text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {saving ? 'Salvando...' : editingId ? 'Salvar alterações' : 'Adicionar ativo'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>

        <div className="rounded-2xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Ativos cadastrados ({investments.length})
          </h3>
          {investments.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Nenhum investimento cadastrado ainda. Adicione renda fixa, ações, FIIs ou fundos ao
              lado para acompanhar seu patrimônio líquido.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {investments.map((inv) => {
                const meta = ASSET_META[inv.assetType];
                const diff = inv.currentCents - inv.investedCents;
                const pct = inv.investedCents > 0 ? (diff / inv.investedCents) * 100 : 0;
                return (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: meta.color }}
                        />
                        <p className="text-sm font-semibold text-slate-100 truncate">
                          {inv.name}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {meta.label}
                        {inv.institution ? ` · ${inv.institution}` : ''}
                        {inv.expectedAnnualYieldPct > 0
                          ? ` · Meta ${inv.expectedAnnualYieldPct.toFixed(1)}% a.a.`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <p
                          data-nexo-currency="true"
                          className="text-sm font-semibold font-mono-tabular text-slate-100"
                        >
                          {formatCurrencyBRL(inv.currentCents)}
                        </p>
                        <p
                          className={`text-[11px] font-mono-tabular ${
                            diff >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          <span data-nexo-currency="true">
                            {diff >= 0 ? '+' : ''}
                            {formatCurrencyBRL(diff)}
                          </span>{' '}
                          ({pct >= 0 ? '+' : ''}
                          {pct.toFixed(1)}%)
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(inv)}
                          aria-label={`Editar ${inv.name}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(inv)}
                          aria-label={`Excluir ${inv.name}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
