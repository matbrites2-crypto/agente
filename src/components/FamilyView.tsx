import React, { useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { formatCurrencyBRL } from '../lib/formatters';
import {
  clearBrokenFamilyReference,
  createFamilyGroup,
  deleteFamilyGroup,
  joinFamilyByInviteCode,
  leaveFamilyGroup,
  regenerateFamilyInviteCode,
  removeMemberFromFamily,
  toggleMemberShareSummary,
} from '../services/familyService';
import {
  AppTab,
  FamilyGroup,
  FamilyMember,
  FamilyMemberSummary,
  UserProfile,
} from '../types/finance';

interface FamilyViewProps {
  user: User;
  profile: UserProfile | null;
  family: FamilyGroup | null;
  familyInvalidOrRemoved: boolean;
  members: FamilyMember[];
  summaries: FamilyMemberSummary[];
  onOpenFamilyAgent: () => void;
  onNavigateTab: (tab: AppTab) => void;
}

export function FamilyView({
  user,
  profile,
  family,
  familyInvalidOrRemoved,
  members,
  summaries,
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
        text: err instanceof Error ? err.message : 'Erro ao criar grupo familiar.',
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
        text: err instanceof Error ? err.message : 'Não foi possível entrar no grupo.',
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
        text: err instanceof Error ? err.message : 'Erro ao gerar novo código.',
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
        text: err instanceof Error ? err.message : 'Erro ao alterar compartilhamento.',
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
        text: err instanceof Error ? err.message : 'Erro ao sair do grupo.',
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
        text: err instanceof Error ? err.message : 'Erro ao encerrar o grupo familiar.',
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
        text: err instanceof Error ? err.message : 'Não foi possível remover o membro.',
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
        text: err instanceof Error ? err.message : 'Não foi possível desvincular o grupo.',
      });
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
            Conecte pessoas da mesma família com logins diferentes para conversar e analisar
            finanças no mesmo Assistente IA.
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
                compartilhar o mesmo agente financeiro mantendo seu login separado.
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
    </div>
  );
}
