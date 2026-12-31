import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  History,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Target,
  Trash2,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  clearBrokenFamilyReference,
  contributeFamilySharedGoal,
  createFamilyGroup,
  createFamilySharedExpense,
  createFamilySharedGoal,
  deleteFamilyGroup,
  deleteFamilySharedExpense,
  deleteFamilySharedGoal,
  joinFamilyByInviteCode,
  leaveFamilyGroup,
  regenerateFamilyInviteCode,
  removeMemberFromFamily,
  subscribeFamilyCategoryBudgets,
  subscribeFamilyGoalContributions,
  toggleFamilySharedExpenseSettled,
  toggleMemberShareSummary,
} from '../services/familyService';
import {
  AppTab,
  FamilyCategoryBudget,
  FamilyGoalContribution,
  FamilyGroup,
  FamilyMember,
  FamilyMemberSummary,
  FamilySharedExpense,
  FamilySharedGoal,
  UserProfile,
} from '../types/finance';
import { useConfirm, useToast } from './AppFeedback';
import { FamilyBudgetsAndExport } from './family/FamilyBudgetsAndExport';

interface FamilyViewProps {
  user: User;
  profile: UserProfile | null;
  family: FamilyGroup | null;
  familyInvalidOrRemoved: boolean;
  members: FamilyMember[];
  summaries: FamilyMemberSummary[];
  sharedGoals?: FamilySharedGoal[];
  sharedExpenses?: FamilySharedExpense[];
  onOpenFamilyAgent: () => void;
  onNavigateTab: (tab: AppTab) => void;
}

const GOAL_COLORS = ['#22C55E', '#3B82F6', '#6366F1', '#F59E0B', '#EC4899'];

interface SettlementTransfer {
  fromName: string;
  toName: string;
  amountCents: number;
}

function computeSettlements(
  members: FamilyMember[],
  summaries: FamilyMemberSummary[],
  expenses: FamilySharedExpense[]
): {
  totalOpenCents: number;
  sharePerPersonCents: number;
  hasProportional: boolean;
  transfers: SettlementTransfer[];
} {
  const openExpenses = expenses.filter((e) => !e.settled);
  const totalOpenCents = openExpenses.reduce((acc, e) => acc + e.amountCents, 0);
  if (totalOpenCents === 0 || members.length < 2) {
    return {
      totalOpenCents,
      sharePerPersonCents: members.length > 0 ? Math.round(totalOpenCents / members.length) : 0,
      hasProportional: false,
      transfers: [],
    };
  }

  const nameByUid = new Map<string, string>();
  const incomeByUid = new Map<string, number>();
  const netByUid = new Map<string, number>();

  for (const m of members) {
    nameByUid.set(m.uid, m.displayName.split(' ')[0] || m.displayName);
    netByUid.set(m.uid, 0);
  }
  for (const s of summaries) {
    incomeByUid.set(s.uid, Math.max(0, s.monthIncomeCents || 0));
  }

  let hasProportional = false;
  const allMemberUids = members.map((m) => m.uid);

  for (const exp of openExpenses) {
    if (!nameByUid.has(exp.paidByUid)) {
      nameByUid.set(exp.paidByUid, exp.paidByName.split(' ')[0] || exp.paidByName);
      netByUid.set(exp.paidByUid, 0);
    }
    netByUid.set(exp.paidByUid, (netByUid.get(exp.paidByUid) ?? 0) + exp.amountCents);

    const validParticipants =
      exp.participantUids && exp.participantUids.length > 0
        ? Array.from(new Set(exp.participantUids.filter((id) => nameByUid.has(id))))
        : [];
    const participants = validParticipants.length > 0 ? validParticipants : allMemberUids;

    if (exp.splitMode === 'proportional') {
      const totalIncome = participants.reduce((acc, id) => acc + (incomeByUid.get(id) ?? 0), 0);
      if (totalIncome > 0) {
        hasProportional = true;
        let distributed = 0;
        participants.forEach((id, idx) => {
          const share =
            idx === participants.length - 1
              ? exp.amountCents - distributed
              : Math.round((exp.amountCents * (incomeByUid.get(id) ?? 0)) / totalIncome);
          distributed += share;
          netByUid.set(id, (netByUid.get(id) ?? 0) - share);
        });
        continue;
      }
    }

    // Equal split fallback
    let distributed = 0;
    participants.forEach((id, idx) => {
      const share =
        idx === participants.length - 1
          ? exp.amountCents - distributed
          : Math.round(exp.amountCents / participants.length);
      distributed += share;
      netByUid.set(id, (netByUid.get(id) ?? 0) - share);
    });
  }

  const debtors: Array<{ name: string; amount: number }> = [];
  const creditors: Array<{ name: string; amount: number }> = [];

  for (const [id, rawNet] of netByUid.entries()) {
    const net = Math.round(rawNet);
    const name = nameByUid.get(id) || 'Membro';
    if (net < -1) debtors.push({ name, amount: -net });
    else if (net > 1) creditors.push({ name, amount: net });
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amount, creditors[j].amount);
    if (pay > 1) {
      transfers.push({
        fromName: debtors[i].name,
        toName: creditors[j].name,
        amountCents: pay,
      });
    }
    debtors[i].amount -= pay;
    creditors[j].amount -= pay;
    if (debtors[i].amount <= 1) i++;
    if (creditors[j].amount <= 1) j++;
  }

  return {
    totalOpenCents,
    sharePerPersonCents: Math.round(totalOpenCents / members.length),
    hasProportional,
    transfers,
  };
}

export function FamilyView({
  user,
  profile,
  family,
  familyInvalidOrRemoved,
  members,
  summaries,
  sharedGoals = [],
  sharedExpenses = [],
  onOpenFamilyAgent,
}: FamilyViewProps) {
  const [newFamilyName, setNewFamilyName] = useState('');
  const [inviteInput, setInviteInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [confirmDissolve, setConfirmDissolve] = useState(false);

  // Shared goals form state
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalDeadline, setGoalDeadline] = useState('');
  const [goalColor, setGoalColor] = useState(GOAL_COLORS[0]);
  const [customContribByGoal, setCustomContribByGoal] = useState<Record<string, string>>({});

  // Shared expenses form state
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expPaidByUid, setExpPaidByUid] = useState(user.uid);
  const [expDate, setExpDate] = useState(getTodaySaoPauloISO());
  const [expSplitMode, setExpSplitMode] = useState<'equal' | 'proportional'>('equal');
  const [categoryBudgets, setCategoryBudgets] = useState<FamilyCategoryBudget[]>([]);
  const [settlingExpenseId, setSettlingExpenseId] = useState<string | null>(null);
  const [settlementNoteInput, setSettlementNoteInput] = useState('');

  useEffect(() => {
    if (!family?.familyId) {
      setCategoryBudgets([]);
      return;
    }
    return subscribeFamilyCategoryBudgets(family.familyId, setCategoryBudgets);
  }, [family?.familyId]);
  const [expParticipants, setExpParticipants] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const myMembership = useMemo(
    () => members.find((m) => m.uid === user.uid) ?? null,
    [members, user.uid]
  );

  const isOwner = family?.ownerUid === user.uid;

  const consolidated = useMemo(() => {
    let income = 0;
    let expense = 0;
    let balance = 0;
    for (const s of summaries) {
      income += s.monthIncomeCents;
      expense += s.monthExpenseCents;
      balance += s.currentBalanceCents;
    }
    return { income, expense, result: income - expense, balance };
  }, [summaries]);

  const sharedGoalsTotals = useMemo(() => {
    const currentCents = sharedGoals.reduce((sum, g) => sum + (g.currentCents || 0), 0);
    const targetCents = sharedGoals.reduce((sum, g) => sum + (g.targetCents || 0), 0);
    const pct = targetCents > 0 ? Math.min(100, Math.round((currentCents / targetCents) * 100)) : 0;
    return { currentCents, targetCents, pct };
  }, [sharedGoals]);

  const openSharedExpenses = useMemo(
    () => sharedExpenses.filter((e) => !e.settled),
    [sharedExpenses]
  );

  const settledByMonth = useMemo(() => {
    const map = new Map<string, FamilySharedExpense[]>();
    for (const e of sharedExpenses) {
      if (!e.settled) continue;
      const mk = (e.date || '').slice(0, 7) || 'outros';
      const list = map.get(mk) || [];
      list.push(e);
      map.set(mk, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [sharedExpenses]);

  const settledTotalCount = useMemo(
    () => sharedExpenses.filter((e) => e.settled).length,
    [sharedExpenses]
  );

  const settlement = useMemo(
    () => computeSettlements(members, summaries, sharedExpenses),
    [members, summaries, sharedExpenses]
  );

  const toggleParticipant = (uidToToggle: string) => {
    const currentList = expParticipants.length > 0 ? expParticipants : members.map((m) => m.uid);
    const exists = currentList.includes(uidToToggle);
    if (exists && currentList.length <= 1) return;
    const next = exists
      ? currentList.filter((id) => id !== uidToToggle)
      : [...currentList, uidToToggle];
    setExpParticipants(next.length === members.length ? [] : next);
  };

  const handleCreateFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!newFamilyName.trim()) {
      setFeedback({ type: 'error', text: 'Informe um nome para o grupo familiar.' });
      return;
    }
    setBusy(true);
    try {
      await createFamilyGroup(user, newFamilyName);
      setNewFamilyName('');
      setFeedback({
        type: 'success',
        text: 'Grupo familiar criado! Copie o código de convite e compartilhe com sua família.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao criar grupo familiar.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleJoinFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!inviteInput.trim()) {
      setFeedback({ type: 'error', text: 'Digite o código de convite recebido.' });
      return;
    }
    setBusy(true);
    try {
      await joinFamilyByInviteCode(user, inviteInput);
      setInviteInput('');
      setFeedback({
        type: 'success',
        text: 'Você entrou no grupo familiar! Agora já pode usar o mesmo Agente Financeiro IA.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Não foi possível entrar no grupo.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!family?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(family.inviteCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFeedback({
        type: 'error',
        text: `Não foi possível copiar automaticamente. Código: ${family.inviteCode}`,
      });
    }
  };

  const handleRegenerateCode = async () => {
    if (!family) return;
    setBusy(true);
    setFeedback(null);
    try {
      const code = await regenerateFamilyInviteCode(user, family);
      setFeedback({
        type: 'success',
        text: `Novo código gerado: ${code}. O código anterior foi desativado.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao gerar novo código.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleShare = async () => {
    if (!family || !myMembership) return;
    setBusy(true);
    setFeedback(null);
    try {
      await toggleMemberShareSummary(family.familyId, user.uid, !myMembership.shareSummary);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao alterar compartilhamento.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveFamily = async () => {
    if (!family) return;
    setBusy(true);
    setFeedback(null);
    try {
      await leaveFamilyGroup(family.familyId, user.uid);
      setFeedback({ type: 'success', text: 'Você saiu do grupo familiar.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao sair do grupo.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDissolveFamily = async () => {
    if (!family) return;
    setBusy(true);
    setFeedback(null);
    try {
      await deleteFamilyGroup(family, user.uid);
      setConfirmDissolve(false);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao encerrar o grupo familiar.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (memberUid: string) => {
    if (!family) return;
    setBusy(true);
    setFeedback(null);
    try {
      await removeMemberFromFamily(family.familyId, memberUid);
      setFeedback({ type: 'success', text: 'Membro removido do grupo familiar.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Não foi possível remover o membro.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClearBrokenReference = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await clearBrokenFamilyReference(user.uid);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Não foi possível desvincular o grupo.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!family) return;
    setFeedback(null);
    const targetCents = parseBRLInputToCents(goalTarget);
    if (!goalTitle.trim() || !targetCents || targetCents <= 0) {
      setFeedback({ type: 'error', text: 'Informe o nome e o valor da meta da casa.' });
      return;
    }
    setBusy(true);
    try {
      await createFamilySharedGoal(family.familyId, user.uid, {
        title: goalTitle,
        targetCents,
        deadline: goalDeadline || undefined,
        color: goalColor,
      });
      setGoalTitle('');
      setGoalTarget('');
      setGoalDeadline('');
      setFeedback({ type: 'success', text: 'Meta da casa criada com sucesso.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao criar meta da casa.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const toast = useToast();
  const confirm = useConfirm();
  const [expandedGoalHistoryId, setExpandedGoalHistoryId] = useState<string | null>(null);
  const [goalContributions, setGoalContributions] = useState<FamilyGoalContribution[]>([]);

  useEffect(() => {
    if (!family || !expandedGoalHistoryId) {
      setGoalContributions([]);
      return;
    }
    const unsub = subscribeFamilyGoalContributions(
      family.familyId,
      expandedGoalHistoryId,
      setGoalContributions
    );
    return () => unsub();
  }, [family, expandedGoalHistoryId]);

  const handleContributeGoal = async (goal: FamilySharedGoal, deltaCents: number) => {
    if (!family || deltaCents === 0) return;
    setBusy(true);
    setFeedback(null);
    const actorName =
      myMembership?.displayName || profile?.displayName || user.displayName || user.email || 'Membro';
    try {
      await contributeFamilySharedGoal(family.familyId, goal, deltaCents, {
        uid: user.uid,
        name: actorName,
      });
      setCustomContribByGoal((prev) => ({ ...prev, [goal.id]: '' }));
      toast.success(
        `${deltaCents > 0 ? 'Aporte' : 'Ajuste'} de ${formatCurrencyBRL(Math.abs(deltaCents))} registrado em "${goal.title}".`
      );
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao atualizar meta.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGoal = async (goalId: string) => {
    if (!family) return;
    const ok = await confirm({
      title: 'Excluir meta da casa',
      message: 'Deseja remover esta meta compartilhada da família?',
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setFeedback(null);
    try {
      await deleteFamilySharedGoal(family.familyId, goalId);
      if (expandedGoalHistoryId === goalId) setExpandedGoalHistoryId(null);
      toast.success('Meta da casa excluída.');
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao excluir meta da casa.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!family) return;
    setFeedback(null);
    const amountCents = parseBRLInputToCents(expAmount);
    if (!expDesc.trim() || !amountCents || amountCents <= 0) {
      setFeedback({ type: 'error', text: 'Informe a descrição e o valor da conta da casa.' });
      return;
    }
    const payer = members.find((m) => m.uid === expPaidByUid) ?? myMembership;
    const paidByUid = payer?.uid ?? user.uid;
    const paidByName = payer?.displayName ?? (user.displayName || user.email || 'Membro');

    setBusy(true);
    try {
      await createFamilySharedExpense(family.familyId, {
        description: expDesc,
        amountCents,
        paidByUid,
        paidByName,
        date: expDate || getTodaySaoPauloISO(),
        splitMode: expSplitMode,
        participantUids: expParticipants.length > 0 ? expParticipants : undefined,
      });
      setExpDesc('');
      setExpAmount('');
      setExpParticipants([]);
      setFeedback({ type: 'success', text: 'Conta da casa registrada no acerto.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao registrar conta compartilhada.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSettled = async (exp: FamilySharedExpense, note?: string) => {
    if (!family) return;
    setBusy(true);
    setFeedback(null);
    try {
      const nextSettled = !exp.settled;
      await toggleFamilySharedExpenseSettled(
        family.familyId,
        exp.id,
        nextSettled,
        nextSettled ? note || '' : '',
        nextSettled ? getTodaySaoPauloISO() : ''
      );
      setSettlingExpenseId(null);
      setSettlementNoteInput('');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao atualizar status da conta.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (!family) return;
    const ok = await confirm({
      title: 'Excluir conta compartilhada',
      message: 'Remover este lançamento da divisão de contas da casa?',
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setFeedback(null);
    try {
      await deleteFamilySharedExpense(family.familyId, expenseId);
      toast.success('Conta compartilhada excluída.');
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao excluir conta compartilhada.'));
    } finally {
      setBusy(false);
    }
  };

  if (familyInvalidOrRemoved && profile?.familyId) {
    return (
      <div className="max-w-xl bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <h1 className="font-display text-xl font-semibold text-slate-100">
          Vínculo familiar encerrado
        </h1>
        <p className="text-sm text-slate-400 leading-relaxed">
          O grupo familiar ao qual esta conta estava vinculada foi encerrado ou seu acesso foi
          removido pelo administrador. Suas movimentações pessoais permanecem intactas.
        </p>
        {feedback && (
          <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
            {feedback.text}
          </div>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={handleClearBrokenReference}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
        >
          {busy ? 'Desvinculando...' : 'Desvincular e escolher outro grupo'}
        </button>
      </div>
    );
  }

  if (!family) {
    return (
      <div className="space-y-6 max-w-5xl">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Família e Agente Compartilhado
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Conecte pessoas da mesma família com logins diferentes para conversar, dividir contas e
            planejar metas da casa no mesmo lugar.
          </p>
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-lg border text-sm ${
              feedback.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/40 border-red-800/60 text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Create Family Card */}
          <form
            onSubmit={handleCreateFamily}
            className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 flex flex-col justify-between space-y-5"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <Users className="w-5 h-5" />
              </div>
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Criar novo grupo familiar
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Crie um espaço compartilhado e gere um código de convite para cônjuge ou familiares
                entrarem com suas próprias contas Google ou E-mail/Senha.
              </p>

              <div className="pt-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Nome do grupo familiar *
                </label>
                <input
                  type="text"
                  value={newFamilyName}
                  onChange={(e) => setNewFamilyName(e.target.value)}
                  maxLength={80}
                  placeholder="Ex.: Família Silva"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition-colors"
            >
              <Plus className="w-4 h-4" />
              {busy ? 'Criando grupo...' : 'Criar grupo e gerar convite'}
            </button>
          </form>

          {/* Join Family Card */}
          <form
            onSubmit={handleJoinFamily}
            className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 flex flex-col justify-between space-y-5"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                <UserPlus className="w-5 h-5" />
              </div>
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Entrar com código de convite
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Alguém da sua família já criou o grupo? Insira o código recebido abaixo para
                compartilhar metas, contas e o mesmo agente mantendo seu login separado.
              </p>

              <div className="pt-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Código de convite *
                </label>
                <input
                  type="text"
                  value={inviteInput}
                  onChange={(e) => setInviteInput(e.target.value.toUpperCase())}
                  maxLength={24}
                  placeholder="Ex.: NEXO-8F4K2A"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-indigo-500 focus:outline-none text-sm text-slate-100 font-mono-tabular uppercase"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium text-white transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              {busy ? 'Validando convite...' : 'Entrar no grupo familiar'}
            </button>
          </form>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-400 leading-relaxed">
            <strong className="text-slate-200">Privacidade garantida:</strong> seus lançamentos
            individuais continuam privados na sua conta. No grupo familiar, você escolhe se deseja
            compartilhar apenas o resumo mensal agregado para o agente da família fazer análises em
            conjunto.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">{family.name}</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Grupo familiar · {members.length}{' '}
            {members.length === 1 ? 'membro conectado' : 'membros conectados'}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenFamilyAgent}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Bot className="w-4 h-4" />
          Abrir Agente Compartilhado
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
              : 'bg-red-950/40 border-red-800/60 text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Consolidated Family Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Saldo consolidado (compartilhado)</p>
          <p className="font-mono-tabular text-xl font-semibold text-slate-100 mt-2">
            {formatCurrencyBRL(consolidated.balance)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Receitas do mês da família</p>
          <p className="font-mono-tabular text-xl font-semibold text-emerald-400 mt-2">
            {formatCurrencyBRL(consolidated.income)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Despesas do mês da família</p>
          <p className="font-mono-tabular text-xl font-semibold text-red-400 mt-2">
            {formatCurrencyBRL(consolidated.expense)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
          <p className="text-xs text-slate-400">Resultado mensal conjunto</p>
          <p
            className={`font-mono-tabular text-xl font-semibold mt-2 ${
              consolidated.result >= 0 ? 'text-blue-400' : 'text-red-400'
            }`}
          >
            {formatCurrencyBRL(consolidated.result)}
          </p>
        </div>
      </div>

      {/* Shared Goals (Metas da casa) */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Target className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">Metas da casa</h2>
              <p className="text-xs text-slate-400">
                Objetivos compartilhados entre todos os membros (viagem, reforma, reserva da família).
              </p>
            </div>
          </div>
          {sharedGoals.length > 0 && (
            <p className="text-xs font-mono-tabular text-emerald-300">
              Total acumulado: {formatCurrencyBRL(sharedGoalsTotals.currentCents)} de{' '}
              {formatCurrencyBRL(sharedGoalsTotals.targetCents)} ({sharedGoalsTotals.pct}%)
            </p>
          )}
        </div>

        <form
          onSubmit={handleCreateGoal}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-4 rounded-lg bg-[#0B1120] border border-slate-800/80"
        >
          <input
            type="text"
            value={goalTitle}
            onChange={(e) => setGoalTitle(e.target.value)}
            maxLength={80}
            placeholder="Ex.: Reforma da cozinha"
            className="sm:col-span-4 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
          />
          <input
            type="text"
            value={goalTarget}
            onChange={(e) => setGoalTarget(e.target.value)}
            placeholder="Meta (R$)"
            className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
          />
          <input
            type="date"
            value={goalDeadline}
            onChange={(e) => setGoalDeadline(e.target.value)}
            aria-label="Prazo da meta"
            className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
          />
          <div className="sm:col-span-1 flex items-center gap-1 justify-center">
            {GOAL_COLORS.slice(0, 3).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setGoalColor(c)}
                aria-label={`Cor ${c}`}
                className={`w-5 h-5 rounded-full border-2 ${
                  goalColor === c ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <button
            type="submit"
            disabled={busy}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Criar meta
          </button>
        </form>

        {sharedGoals.length === 0 ? (
          <p className="text-xs text-slate-500">
            Nenhuma meta da casa criada ainda. Adicione a primeira acima para acompanharem juntos.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {sharedGoals.map((goal) => {
              const pct =
                goal.targetCents > 0
                  ? Math.min(100, Math.round((goal.currentCents / goal.targetCents) * 100))
                  : 0;
              const customValue = customContribByGoal[goal.id] ?? '';
              return (
                <div
                  key={goal.id}
                  className="p-4 rounded-xl bg-[#0B1120] border border-slate-800/80 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">{goal.title}</p>
                      <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                        {formatCurrencyBRL(goal.currentCents)} de{' '}
                        {formatCurrencyBRL(goal.targetCents)} · {pct}%
                        {goal.deadline ? ` · até ${formatDateBR(goal.deadline)}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteGoal(goal.id)}
                      aria-label={`Excluir ${goal.title}`}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-slate-800/80"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full transition-all"
                      style={{ width: `${pct}%`, backgroundColor: goal.color || '#22C55E' }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleContributeGoal(goal, 10000)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-[11px] font-mono-tabular text-slate-200"
                    >
                      +R$ 100
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleContributeGoal(goal, 50000)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-[11px] font-mono-tabular text-slate-200"
                    >
                      +R$ 500
                    </button>
                    <div className="flex items-center gap-1.5 flex-1 min-w-[130px]">
                      <input
                        type="text"
                        value={customValue}
                        onChange={(e) =>
                          setCustomContribByGoal((prev) => ({
                            ...prev,
                            [goal.id]: e.target.value,
                          }))
                        }
                        placeholder="Outro valor"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-800 text-[11px] font-mono-tabular text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const cents = parseBRLInputToCents(customValue);
                          if (cents && cents > 0) handleContributeGoal(goal, cents);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-[11px] font-medium text-emerald-300 whitespace-nowrap"
                      >
                        Somar
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-800/70">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGoalHistoryId((prev) => (prev === goal.id ? null : goal.id))
                      }
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                      {expandedGoalHistoryId === goal.id ? 'Ocultar histórico' : 'Ver histórico de aportes'}
                    </button>

                    {expandedGoalHistoryId === goal.id && (
                      <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {goalContributions.length === 0 ? (
                          <p className="text-[11px] text-slate-500">
                            Nenhum aporte registrado ainda.
                          </p>
                        ) : (
                          goalContributions.map((c) => {
                            const sec =
                              typeof c.createdAt === 'object' &&
                              c.createdAt !== null &&
                              'seconds' in c.createdAt
                                ? Number((c.createdAt as { seconds: number }).seconds)
                                : 0;
                            const dateStr = sec
                              ? new Date(sec * 1000).toLocaleDateString('pt-BR')
                              : '';
                            return (
                              <div
                                key={c.id}
                                className="flex items-center justify-between gap-2 text-[11px] rounded-lg bg-[#111827] border border-slate-800/70 px-2.5 py-1.5"
                              >
                                <span className="text-slate-300 truncate">
                                  {c.memberName}
                                  {dateStr ? ` · ${dateStr}` : ''}
                                  {c.note ? ` · ${c.note}` : ''}
                                </span>
                                <span
                                  data-nexo-currency="true"
                                  className={`font-mono-tabular font-semibold whitespace-nowrap ${
                                    c.amountCents >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {c.amountCents >= 0 ? '+' : ''}
                                  {formatCurrencyBRL(c.amountCents)}
                                </span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Shared Expenses & Settlement (Divisão de contas da casa) */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-blue-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Divisão de contas da casa
              </h2>
              <p className="text-xs text-slate-400">
                Registre quem pagou cada conta e veja automaticamente o acerto entre os membros.
              </p>
            </div>
          </div>
          {settlement.totalOpenCents > 0 && (
            <p className="text-xs text-slate-300 font-mono-tabular">
              Em aberto: {formatCurrencyBRL(settlement.totalOpenCents)}
              {members.length >= 2 && !settlement.hasProportional
                ? ` (${formatCurrencyBRL(settlement.sharePerPersonCents)} / pessoa)`
                : settlement.hasProportional
                ? ' (inclui divisão proporcional à renda)'
                : ''}
            </p>
          )}
        </div>

        {/* Settlement Summary */}
        {settlement.transfers.length > 0 && (
          <div className="p-4 rounded-lg bg-blue-950/25 border border-blue-500/25 space-y-2">
            <p className="text-xs font-medium text-blue-300">Resumo de acerto</p>
            <div className="space-y-1.5">
              {settlement.transfers.map((t, idx) => (
                <div
                  key={`${t.fromName}-${t.toName}-${idx}`}
                  className="flex items-center justify-between gap-2 text-sm text-slate-200"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <strong>{t.fromName}</strong>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                    <strong>{t.toName}</strong>
                  </span>
                  <span className="font-mono-tabular font-semibold text-blue-300">
                    {formatCurrencyBRL(t.amountCents)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <form
          onSubmit={handleCreateExpense}
          className="space-y-3 p-4 rounded-lg bg-[#0B1120] border border-slate-800/80"
        >
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <input
              type="text"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              maxLength={100}
              placeholder="Ex.: Conta de luz, mercado"
              className="sm:col-span-4 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
            />
            <input
              type="text"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder="Valor (R$)"
              className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
            />
            <select
              value={expPaidByUid}
              onChange={(e) => setExpPaidByUid(e.target.value)}
              aria-label="Quem pagou"
              className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
            >
              {members.map((m) => (
                <option key={m.uid} value={m.uid}>
                  Pagou: {m.displayName.split(' ')[0]}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              aria-label="Data da conta"
              className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Lançar
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
            <div className="inline-flex items-center gap-1.5">
              <span className="text-slate-400">Divisão:</span>
              <button
                type="button"
                onClick={() => setExpSplitMode('equal')}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                  expSplitMode === 'equal'
                    ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                    : 'border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                Igualitária
              </button>
              <button
                type="button"
                onClick={() => setExpSplitMode('proportional')}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                  expSplitMode === 'proportional'
                    ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                    : 'border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                Proporcional à renda
              </button>
            </div>

            {members.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-400">Participam:</span>
                {members.map((m) => {
                  const checked =
                    expParticipants.length === 0 || expParticipants.includes(m.uid);
                  return (
                    <label
                      key={m.uid}
                      className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleParticipant(m.uid)}
                        className="rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-blue-500"
                      />
                      <span>{m.displayName.split(' ')[0]}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </form>

        {openSharedExpenses.length === 0 && settledTotalCount === 0 ? (
          <p className="text-xs text-slate-500">
            Nenhuma conta compartilhada lançada ainda. Use o formulário acima para dividir despesas.
          </p>
        ) : (
          <div className="space-y-4">
            {openSharedExpenses.length > 0 ? (
              <div className="divide-y divide-slate-800/60 border border-slate-800/80 rounded-lg overflow-hidden">
                {openSharedExpenses.map((exp) => {
                  const partLabel =
                    exp.participantUids && exp.participantUids.length > 0 && exp.participantUids.length < members.length
                      ? ` · Entre ${exp.participantUids.length} membros`
                      : '';
                  return (
                    <div
                      key={exp.id}
                      className="px-4 py-3 bg-[#0B1120] space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-start gap-3 min-w-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleSettled(exp)}
                            aria-label="Marcar conta como acertada"
                            className="mt-0.5 text-slate-400 hover:text-emerald-400 shrink-0"
                          >
                            <Circle className="w-4 h-4" />
                          </button>
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate text-slate-200">
                              {exp.description}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Pago por {exp.paidByName} · {formatDateBR(exp.date)} ·{' '}
                              {exp.splitMode === 'proportional' ? 'Proporcional' : 'Igual'}
                              {partLabel}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                          <span className="font-mono-tabular text-sm font-semibold text-slate-100">
                            {formatCurrencyBRL(exp.amountCents)}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setSettlingExpenseId(settlingExpenseId === exp.id ? null : exp.id);
                              setSettlementNoteInput('');
                            }}
                            className="text-[11px] text-slate-400 hover:text-emerald-300 whitespace-nowrap"
                          >
                            Acertar
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteExpense(exp.id)}
                            aria-label={`Excluir ${exp.description}`}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-slate-800/80"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {settlingExpenseId === exp.id && (
                        <div className="flex flex-wrap items-center gap-2 pl-7 pt-1">
                          <input
                            type="text"
                            value={settlementNoteInput}
                            onChange={(e) => setSettlementNoteInput(e.target.value)}
                            maxLength={180}
                            placeholder="Observação do acerto (ex.: Pix enviado)"
                            className="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder:text-slate-500"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleSettled(exp, settlementNoteInput)}
                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white"
                          >
                            Confirmar acerto
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSettlingExpenseId(null);
                              setSettlementNoteInput('');
                            }}
                            className="h-8 px-2.5 rounded-lg border border-slate-700 text-xs text-slate-300"
                          >
                            Cancelar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-emerald-300/90">
                Tudo acertado! Não há contas compartilhadas em aberto no momento.
              </p>
            )}

            {settledTotalCount > 0 && (
              <div className="border border-slate-800/80 rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => setHistoryOpen((v) => !v)}
                  className="w-full px-4 py-3 bg-[#0B1120] hover:bg-slate-900/60 flex items-center justify-between text-xs font-medium text-slate-300 cursor-pointer"
                >
                  <span>Histórico de acertos ({settledTotalCount})</span>
                  {historyOpen ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </button>
                {historyOpen && (
                  <div className="divide-y divide-slate-800/60 border-t border-slate-800/80">
                    {settledByMonth.map(([monthKey, items]) => {
                      const monthSum = items.reduce((s, item) => s + item.amountCents, 0);
                      return (
                        <div key={monthKey} className="bg-[#0B1120]/60">
                          <div className="px-4 py-2 bg-slate-900/50 flex items-center justify-between text-[11px] font-mono-tabular text-slate-400">
                            <span>{monthKey}</span>
                            <span>{formatCurrencyBRL(monthSum)}</span>
                          </div>
                          <div className="divide-y divide-slate-800/40">
                            {items.map((exp) => (
                              <div
                                key={exp.id}
                                className="px-4 py-2.5 flex items-center justify-between gap-2 opacity-75"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleSettled(exp)}
                                    aria-label="Reabrir conta"
                                    className="text-emerald-400 hover:text-slate-300 shrink-0"
                                  >
                                    <CheckCircle2 className="w-4 h-4" />
                                  </button>
                                  <div className="min-w-0">
                                    <p className="text-xs font-medium line-through text-slate-400 truncate">
                                      {exp.description}
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      {exp.paidByName} · {formatDateBR(exp.date)}
                                      {exp.settledAtDate ? ` · Acertado em ${formatDateBR(exp.settledAtDate)}` : ''}
                                      {exp.settlementNote ? ` · ${exp.settlementNote}` : ''}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <span className="font-mono-tabular text-xs text-slate-300">
                                    {formatCurrencyBRL(exp.amountCents)}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleSettled(exp)}
                                    className="text-[11px] text-slate-400 hover:text-blue-300"
                                  >
                                    Reabrir
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleDeleteExpense(exp.id)}
                                    aria-label={`Excluir ${exp.description}`}
                                    className="p-1 rounded-md text-slate-500 hover:text-red-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Invite Code & Privacy Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Código de convite da família
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Envie este código para outros membros da família inserirem na aba{' '}
            <strong className="text-slate-200">Família</strong> após entrarem com o próprio login.
          </p>

          <div className="flex items-center gap-2">
            <div className="flex-1 px-4 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 font-mono-tabular text-base font-semibold tracking-wider text-blue-300">
              {family.inviteCode}
            </div>
            <button
              type="button"
              onClick={handleCopyInvite}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>

          {isOwner && (
            <button
              type="button"
              onClick={handleRegenerateCode}
              disabled={busy}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Gerar novo código (invalida o anterior)
            </button>
          )}
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Seu compartilhamento no grupo
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Quando ativo, seus totais mensais (receitas, despesas por categoria e saldo) são
              somados para o Agente Compartilhado analisar as finanças da família. Seus detalhes e
              observações pessoais nunca são expostos.
            </p>
          </div>

          {myMembership && (
            <div className="flex items-center justify-between gap-4 pt-3 border-t border-slate-800/80">
              <span className="text-sm text-slate-200">
                {myMembership.shareSummary
                  ? 'Compartilhando resumo com o agente da família'
                  : 'Participando apenas das conversas (resumo oculto)'}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={handleToggleShare}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  myMembership.shareSummary
                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30'
                    : 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700'
                }`}
              >
                {myMembership.shareSummary ? 'Ativo' : 'Ativar'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Members List */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Membros com acesso ao mesmo agente
          </h2>
          <span className="font-mono-tabular text-xs text-slate-500">{members.length}</span>
        </div>

        <div className="divide-y divide-slate-800/60">
          {members.map((m) => {
            const memberSum = summaries.find((s) => s.uid === m.uid);
            return (
              <div
                key={m.uid}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-200 truncate">
                    {m.displayName} {m.uid === user.uid ? '(Você)' : ''}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5 truncate">
                    {m.role === 'owner' ? 'Administrador' : 'Membro'} · {m.email} ·{' '}
                    {m.shareSummary ? 'Resumo compartilhado' : 'Resumo oculto'}
                  </p>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  {memberSum && (
                    <span className="font-mono-tabular text-xs text-slate-300">
                      Despesas mês: {formatCurrencyBRL(memberSum.monthExpenseCents)}
                    </span>
                  )}

                  {isOwner && m.uid !== user.uid && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRemoveMember(m.uid)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 disabled:opacity-50"
                      aria-label={`Remover ${m.displayName}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Leave or Dissolve Group */}
      <div className="flex justify-end">
        {!isOwner ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleLeaveFamily}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-800/60 text-xs font-medium text-red-300 hover:bg-red-950/40 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair deste grupo familiar
          </button>
        ) : confirmDissolve ? (
          <div className="flex items-center gap-3">
            <span className="text-xs text-red-300">
              Isso encerrará o agente compartilhado para todos os membros. Confirmar?
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={handleDissolveFamily}
              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-medium text-white"
            >
              Sim, encerrar grupo
            </button>
            <button
              type="button"
              onClick={() => setConfirmDissolve(false)}
              className="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-300"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDissolve(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-800/60 text-xs font-medium text-red-300 hover:bg-red-950/40 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Encerrar grupo familiar
          </button>
        )}
      </div>

      <FamilyBudgetsAndExport
        familyId={family.familyId}
        familyName={family.name}
        currentUid={user.uid}
        members={members}
        memberSummaries={summaries}
        sharedExpenses={sharedExpenses}
        categoryBudgets={categoryBudgets}
      />
    </div>
  );
}
