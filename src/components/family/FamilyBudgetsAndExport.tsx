import React, { useMemo, useState } from 'react';
import { Copy, Printer, Plus, Trash2, Target } from 'lucide-react';
import {
  FamilyCategoryBudget,
  FamilyMember,
  FamilyMemberSummary,
  FamilySharedExpense,
} from '../../types/finance';
import { formatCurrencyBRL, formatDateBR, parseBRLInputToCents } from '../../lib/formatters';
import {
  deleteFamilyCategoryBudget,
  upsertFamilyCategoryBudget,
} from '../../services/familyService';
import { useConfirm, useToast } from '../AppFeedback';

interface FamilyBudgetsAndExportProps {
  familyId: string;
  familyName: string;
  currentUid: string;
  members: FamilyMember[];
  memberSummaries: FamilyMemberSummary[];
  sharedExpenses: FamilySharedExpense[];
  categoryBudgets: FamilyCategoryBudget[];
}

export const FamilyBudgetsAndExport: React.FC<FamilyBudgetsAndExportProps> = ({
  familyId,
  familyName,
  currentUid,
  members,
  memberSummaries,
  sharedExpenses,
  categoryBudgets,
}) => {
  const toast = useToast();
  const confirm = useConfirm();
  const [catName, setCatName] = useState('');
  const [limitText, setLimitText] = useState('');
  const [saving, setSaving] = useState(false);

  const familySpentByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of memberSummaries) {
      if (!s.topCategoriesJson) continue;
      try {
        const parsed = JSON.parse(s.topCategoriesJson) as Array<{
          name?: string;
          totalCents?: number;
        }>;
        if (!Array.isArray(parsed)) continue;
        for (const item of parsed) {
          if (!item?.name || typeof item.totalCents !== 'number') continue;
          const key = item.name.trim().toLowerCase();
          map.set(key, (map.get(key) ?? 0) + item.totalCents);
        }
      } catch {
        // ignore invalid summary json
      }
    }
    return map;
  }, [memberSummaries]);

  const openExpenses = useMemo(
    () => sharedExpenses.filter((e) => !e.settled),
    [sharedExpenses]
  );

  const buildSettlementText = (): string => {
    const lines: string[] = [
      `*Resumo Financeiro da Casa — ${familyName}*`,
      `Membros: ${members.map((m) => m.displayName).join(', ')}`,
      '',
    ];

    if (openExpenses.length === 0) {
      lines.push('Nenhuma despesa compartilhada em aberto no momento.');
    } else {
      const totalOpen = openExpenses.reduce((s, e) => s + e.amountCents, 0);
      lines.push(`*Contas em aberto (${openExpenses.length}):* ${formatCurrencyBRL(totalOpen)}`);
      for (const exp of openExpenses.slice(0, 20)) {
        lines.push(
          `• ${exp.description} — ${formatCurrencyBRL(exp.amountCents)} (pago por ${exp.paidByName}, ${formatDateBR(exp.date)})`
        );
      }
    }

    const settledRecent = sharedExpenses.filter((e) => e.settled).slice(0, 5);
    if (settledRecent.length > 0) {
      lines.push('');
      lines.push('*Últimos acertos concluídos:*');
      for (const exp of settledRecent) {
        const note = exp.settlementNote ? ` — ${exp.settlementNote}` : '';
        lines.push(`• ${exp.description} (${formatCurrencyBRL(exp.amountCents)})${note}`);
      }
    }

    if (categoryBudgets.length > 0) {
      lines.push('');
      lines.push('*Metas mensais da casa:*');
      for (const b of categoryBudgets) {
        const spent = familySpentByCategory.get(b.categoryName.toLowerCase()) ?? 0;
        lines.push(
          `• ${b.categoryName}: ${formatCurrencyBRL(spent)} / ${formatCurrencyBRL(b.monthlyLimitCents)}`
        );
      }
    }

    return lines.join('\n');
  };

  const handleCopySummary = async () => {
    const text = buildSettlementText();
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Resumo copiado para colar no WhatsApp.');
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const handleAddBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const limitCents = parseBRLInputToCents(limitText);
    if (!catName.trim() || !limitCents || limitCents <= 0) {
      toast.error('Informe categoria e limite mensal válido.');
      return;
    }
    setSaving(true);
    try {
      const existing = categoryBudgets.find(
        (b) => b.categoryName.toLowerCase() === catName.trim().toLowerCase()
      );
      await upsertFamilyCategoryBudget(familyId, currentUid, {
        id: existing?.id,
        categoryName: catName.trim(),
        monthlyLimitCents: limitCents,
      });
      setCatName('');
      setLimitText('');
      toast.success(existing ? 'Meta da casa atualizada.' : 'Meta da casa criada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar meta.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBudget = async (budget: FamilyCategoryBudget) => {
    const ok = await confirm({
      title: 'Excluir meta da casa',
      message: `Deseja remover o limite compartilhado de "${budget.categoryName}"?`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteFamilyCategoryBudget(familyId, budget.id);
      toast.success('Meta removida.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover meta.');
    }
  };

  return (
    <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Target className="w-4 h-4 text-blue-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Orçamentos da Casa &amp; Exportação do Acerto
            </h3>
            <p className="text-xs text-slate-400">
              Defina tetos mensais compartilhados e envie o resumo de contas pelo WhatsApp ou PDF.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            onClick={handleCopySummary}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 text-xs font-medium"
          >
            <Copy className="w-3.5 h-3.5" />
            Copiar p/ WhatsApp
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir / PDF
          </button>
        </div>
      </div>

      <form onSubmit={handleAddBudget} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 no-print">
        <input
          type="text"
          value={catName}
          onChange={(e) => setCatName(e.target.value)}
          placeholder="Ex.: Supermercado, Energia..."
          maxLength={40}
          className="h-9 rounded-xl bg-slate-900 border border-slate-700 px-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
        />
        <input
          type="text"
          value={limitText}
          onChange={(e) => setLimitText(e.target.value)}
          placeholder="Limite mensal (R$)"
          className="h-9 rounded-xl bg-slate-900 border border-slate-700 px-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 font-mono-tabular"
        />
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
        >
          <Plus className="w-3.5 h-3.5" />
          {saving ? 'Salvando...' : 'Salvar meta'}
        </button>
      </form>

      {categoryBudgets.length === 0 ? (
        <p className="text-xs text-slate-400">
          Nenhuma meta de categoria compartilhada ainda. Adicione acima para acompanhar juntos.
        </p>
      ) : (
        <div className="space-y-3">
          {categoryBudgets.map((b) => {
            const spent = familySpentByCategory.get(b.categoryName.toLowerCase()) ?? 0;
            const pct = b.monthlyLimitCents > 0 ? Math.min(100, (spent / b.monthlyLimitCents) * 100) : 0;
            const exceeded = spent > b.monthlyLimitCents;
            return (
              <div
                key={b.id}
                className="rounded-xl border border-slate-800 bg-slate-900/40 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-white">{b.categoryName}</span>
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono-tabular ${
                        exceeded ? 'text-rose-400 font-semibold' : 'text-slate-300'
                      }`}
                    >
                      {formatCurrencyBRL(spent)} / {formatCurrencyBRL(b.monthlyLimitCents)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteBudget(b)}
                      className="text-slate-500 hover:text-rose-400 no-print"
                      aria-label={`Remover meta ${b.categoryName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      exceeded ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-400' : 'bg-blue-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
