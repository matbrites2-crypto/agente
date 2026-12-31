import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Calculator, Pencil, Plus, Trash2, TrendingDown, TrendingUp, X } from 'lucide-react';
import { Category, InvestmentItem, InvestmentType, Wallet } from '../types/finance';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatUserErrorMessage,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  contributeInvestmentWithWallet,
  createInvestment,
  deleteInvestment,
  updateInvestment,
} from '../services/firestoreService';
import { useConfirm, useToast } from './AppFeedback';

interface InvestmentsPanelProps {
  uid: string;
  investments: InvestmentItem[];
  wallets?: Wallet[];
  categories?: Category[];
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
  wallets = [],
  categories = [],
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

  // Linked aporte / resgate state
  const [movingItem, setMovingItem] = useState<InvestmentItem | null>(null);
  const [moveMode, setMoveMode] = useState<'aporte' | 'resgate'>('aporte');
  const [moveAmountInput, setMoveAmountInput] = useState('');
  const [moveWalletId, setMoveWalletId] = useState('');
  const [movingSaving, setMovingSaving] = useState(false);

  // Compound interest / FIRE simulator
  const [simMonthlyInput, setSimMonthlyInput] = useState('1000');
  const [simAnnualRateInput, setSimAnnualRateInput] = useState('10');
  const [simYears, setSimYears] = useState(10);
  const [simTargetMonthlyIncomeInput, setSimTargetMonthlyIncomeInput] = useState('5000');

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

  const openMovement = (inv: InvestmentItem, mode: 'aporte' | 'resgate') => {
    setMovingItem(inv);
    setMoveMode(mode);
    setMoveAmountInput('');
    setMoveWalletId(wallets[0]?.id || '');
  };

  const handleMovementSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingItem) return;
    const cents = parseBRLInputToCents(moveAmountInput);
    if (!cents || cents <= 0) {
      toast.error('Informe um valor válido maior que zero.');
      return;
    }
    const wallet = moveWalletId ? wallets.find((w) => w.id === moveWalletId) || null : null;
    const fallbackCat =
      categories.find((c) => c.type === (moveMode === 'aporte' ? 'expense' : 'income')) ||
      categories[0];
    if (!fallbackCat) {
      toast.error('Cadastre ao menos uma categoria antes de movimentar.');
      return;
    }
    setMovingSaving(true);
    try {
      await contributeInvestmentWithWallet(
        uid,
        movingItem,
        cents,
        moveMode,
        wallet,
        { id: fallbackCat.id, name: fallbackCat.name },
        getTodaySaoPauloISO()
      );
      toast.success(
        moveMode === 'aporte'
          ? wallet
            ? `Aporte registrado e debitado de ${wallet.name}.`
            : 'Aporte registrado no ativo.'
          : wallet
          ? `Resgate registrado e creditado em ${wallet.name}.`
          : 'Resgate registrado no ativo.'
      );
      setMovingItem(null);
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao registrar movimentação.'));
    } finally {
      setMovingSaving(false);
    }
  };

  const fireProjection = useMemo(() => {
    const initialBRL = summary.totalCurrentCents / 100;
    const monthlyBRL = Math.max(0, (parseBRLInputToCents(simMonthlyInput) || 0) / 100);
    const annualRatePct = Math.max(0, Math.min(100, Number(simAnnualRateInput.replace(',', '.')) || 0));
    const monthlyRate = Math.pow(1 + annualRatePct / 100, 1 / 12) - 1;
    const months = Math.max(1, Math.min(600, simYears * 12));

    let futureBRL = initialBRL;
    for (let i = 0; i < months; i++) {
      futureBRL = futureBRL * (1 + monthlyRate) + monthlyBRL;
    }
    const contributedBRL = initialBRL + monthlyBRL * months;
    const interestBRL = Math.max(0, futureBRL - contributedBRL);

    const targetMonthlyIncomeBRL = Math.max(
      0,
      (parseBRLInputToCents(simTargetMonthlyIncomeInput) || 0) / 100
    );
    // 4% safe withdrawal rule equivalent (annual income * 25)
    const fireTargetBRL = targetMonthlyIncomeBRL * 12 * 25;
    let yearsToFire: number | null = null;
    if (fireTargetBRL > 0 && (monthlyBRL > 0 || (initialBRL > 0 && monthlyRate > 0))) {
      let acc = initialBRL;
      for (let m = 1; m <= 600; m++) {
        acc = acc * (1 + monthlyRate) + monthlyBRL;
        if (acc >= fireTargetBRL) {
          yearsToFire = Math.round((m / 12) * 10) / 10;
          break;
        }
      }
    }

    return {
      futureCents: Math.round(futureBRL * 100),
      contributedCents: Math.round(contributedBRL * 100),
      interestCents: Math.round(interestBRL * 100),
      fireTargetCents: Math.round(fireTargetBRL * 100),
      yearsToFire,
    };
  }, [summary.totalCurrentCents, simMonthlyInput, simAnnualRateInput, simYears, simTargetMonthlyIncomeInput]);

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
                          onClick={() => openMovement(inv, 'aporte')}
                          title="Registrar aporte"
                          aria-label={`Aportar em ${inv.name}`}
                          className="rounded-lg p-1.5 text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openMovement(inv, 'resgate')}
                          title="Registrar resgate"
                          aria-label={`Resgatar de ${inv.name}`}
                          className="rounded-lg p-1.5 text-amber-400 hover:bg-amber-500/15 cursor-pointer"
                        >
                          <ArrowDownLeft className="h-3.5 w-3.5" />
                        </button>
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

      {/* Inline Movement Modal (Aporte / Resgate vinculado a carteira) */}
      {movingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleMovementSubmit}
            className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-white">
                {moveMode === 'aporte' ? 'Novo aporte' : 'Novo resgate'} · {movingItem.name}
              </h4>
              <button
                type="button"
                onClick={() => setMovingItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMoveMode('aporte')}
                className={`h-9 rounded-xl text-xs font-medium border ${
                  moveMode === 'aporte'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 text-slate-400'
                }`}
              >
                Aporte
              </button>
              <button
                type="button"
                onClick={() => setMoveMode('resgate')}
                className={`h-9 rounded-xl text-xs font-medium border ${
                  moveMode === 'resgate'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-slate-700 text-slate-400'
                }`}
              >
                Resgate
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Valor (R$)</label>
              <input
                type="text"
                inputMode="decimal"
                value={moveAmountInput}
                onChange={(e) => setMoveAmountInput(e.target.value)}
                placeholder="500,00"
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm font-mono-tabular text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                {moveMode === 'aporte' ? 'Debitar do banco (opcional)' : 'Creditar no banco (opcional)'}
              </label>
              <select
                value={moveWalletId}
                onChange={(e) => setMoveWalletId(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="">Sem vínculo com banco</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({formatCurrencyBRL(w.balanceCents)})
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] text-slate-400">
              Ao vincular um banco, o saldo é atualizado atomicamente e registrado como transferência (sem dupla contagem nas despesas/receitas).
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMovingItem(null)}
                className="h-9 px-3 rounded-xl border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={movingSaving}
                className="h-9 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
              >
                {movingSaving ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Compound Interest / FIRE Simulator */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-blue-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Simulador de Juros Compostos &amp; Independência Financeira (FIRE)
            </h3>
            <p className="text-xs text-slate-400">
              Parte do seu saldo investido atual ({formatCurrencyBRL(summary.totalCurrentCents)}) e estima a evolução com regra dos 4% ao ano.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Aporte mensal (R$)</label>
            <input
              type="text"
              inputMode="decimal"
              value={simMonthlyInput}
              onChange={(e) => setSimMonthlyInput(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-mono-tabular text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Rentab. anual (% a.a.)</label>
            <input
              type="text"
              inputMode="decimal"
              value={simAnnualRateInput}
              onChange={(e) => setSimAnnualRateInput(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-mono-tabular text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Prazo ({simYears} anos)</label>
            <input
              type="range"
              min={1}
              max={40}
              value={simYears}
              onChange={(e) => setSimYears(Number(e.target.value))}
              className="w-full mt-2 accent-blue-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Renda passiva alvo (R$/mês)</label>
            <input
              type="text"
              inputMode="decimal"
              value={simTargetMonthlyIncomeInput}
              onChange={(e) => setSimTargetMonthlyIncomeInput(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-mono-tabular text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <span className="text-slate-400">Patrimônio em {simYears} anos</span>
            <p className="mt-1 text-sm font-semibold font-mono-tabular text-blue-400">
              {formatCurrencyBRL(fireProjection.futureCents)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <span className="text-slate-400">Total investido</span>
            <p className="mt-1 text-sm font-semibold font-mono-tabular text-slate-100">
              {formatCurrencyBRL(fireProjection.contributedCents)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <span className="text-slate-400">Juros acumulados</span>
            <p className="mt-1 text-sm font-semibold font-mono-tabular text-emerald-400">
              +{formatCurrencyBRL(fireProjection.interestCents)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <span className="text-slate-400">Meta FIRE (regra 4%)</span>
            <p className="mt-1 text-sm font-semibold font-mono-tabular text-amber-400">
              {fireProjection.yearsToFire !== null
                ? `${fireProjection.yearsToFire} anos`
                : 'Acima de 50 anos'}
            </p>
            <p className="text-[11px] text-slate-500 font-mono-tabular">
              Alvo: {formatCurrencyBRL(fireProjection.fireTargetCents)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
