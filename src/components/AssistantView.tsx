import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  PlusCircle,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import {
  ASSISTANT_AVATARS,
  AssistantAvatar,
  AssistantAvatarId,
  AvatarMood,
  resolveAvatarId,
} from './AssistantAvatar';
import { buildFamilyContextForAI, buildFinancialContextForAI } from '../lib/analytics';
import {
  formatBytes,
  MAX_ATTACHMENTS,
  MAX_TOTAL_BYTES,
  processSelectedFile,
} from '../lib/fileAttachments';
import {
  formatCentsForInput,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  addMessageToConversation,
  createConversationWithFirstMessage,
  createTransaction,
  deleteConversation,
  incrementAiDailyUsage,
  subscribeConversations,
  subscribeMessages,
  updateUserAssistantPersona,
} from '../services/firestoreService';
import {
  addFamilyMessage,
  createFamilyConversationWithFirstMessage,
  deleteFamilyConversation,
  subscribeFamilyConversations,
  subscribeFamilyMessages,
} from '../services/familyService';
import {
  AppTab,
  AssistantAttachment,
  AssistantConversation,
  AssistantMessage,
  Category,
  CreditCard,
  FamilyConversation,
  FamilyGroup,
  FamilyMember,
  FamilyMemberSummary,
  FamilyMessage,
  SuggestedTransaction,
  Transaction,
  TransactionType,
  UserProfile,
} from '../types/finance';

interface AssistantViewProps {
  user: User;
  profile: UserProfile | null;
  transactions: Transaction[];
  categories: Category[];
  cards: CreditCard[];
  selectedMonth: number;
  selectedYear: number;
  family: FamilyGroup | null;
  familyMembers: FamilyMember[];
  familySummaries: FamilyMemberSummary[];
  assistantMode: 'personal' | 'family';
  onChangeMode: (mode: 'personal' | 'family') => void;
  onNavigateTab: (tab: AppTab) => void;
}

const DAILY_AI_LIMIT = 30;

const PERSONAL_SUGGESTIONS = [
  'Quanto gastei este mês?',
  'Quanto recebi e quanto consegui economizar?',
  'Qual categoria possui mais despesas?',
  'Quais são meus maiores gastos e onde posso economizar?',
  'Como evoluiu meu saldo nos últimos meses?',
  'Quais despesas estão aumentando em relação ao mês anterior?',
];

const FAMILY_SUGGESTIONS = [
  'Quanto nossa família gastou e recebeu este mês?',
  'Qual categoria pesa mais no orçamento da família?',
  'Como está o resultado financeiro consolidado da família?',
  'Onde nossa família pode economizar neste mês?',
];

export function AssistantView({
  user,
  profile,
  transactions,
  categories,
  cards,
  selectedMonth,
  selectedYear,
  family,
  familyMembers,
  familySummaries,
  assistantMode,
  onChangeMode,
  onNavigateTab,
}: AssistantViewProps) {
  const effectiveMode: 'personal' | 'family' =
    assistantMode === 'family' && family ? 'family' : 'personal';

  const [personalConversations, setPersonalConversations] = useState<AssistantConversation[]>([]);
  const [familyConversations, setFamilyConversations] = useState<FamilyConversation[]>([]);
  const [activePersonalId, setActivePersonalId] = useState<string | null>(null);
  const [activeFamilyId, setActiveFamilyId] = useState<string | null>(null);
  const [personalMessages, setPersonalMessages] = useState<AssistantMessage[]>([]);
  const [familyMessages, setFamilyMessages] = useState<FamilyMessage[]>([]);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [suggestedItems, setSuggestedItems] = useState<SuggestedTransaction[]>([]);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [savingBatch, setSavingBatch] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Interactive Avatar & Persona state
  const activeAssistantName = profile?.assistantName?.trim() || 'NEXO IA';
  const activeAvatarId = resolveAvatarId(profile?.assistantAvatar);
  const [personaOpen, setPersonaOpen] = useState(false);
  const [draftName, setDraftName] = useState(activeAssistantName);
  const [draftAvatar, setDraftAvatar] = useState<AssistantAvatarId>(activeAvatarId);
  const [savingPersona, setSavingPersona] = useState(false);
  const [personaError, setPersonaError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isHappyReact, setIsHappyReact] = useState(false);
  const [avatarTip, setAvatarTip] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hasPickedPersonalRef = useRef(false);
  const hasPickedFamilyRef = useRef(false);
  const tipIndexRef = useRef(0);

  const today = getTodaySaoPauloISO();
  const usedToday = profile?.aiLastRequestDate === today ? profile?.aiRequestsToday ?? 0 : 0;
  const remainingToday = Math.max(0, DAILY_AI_LIMIT - usedToday);

  const userName =
    profile?.displayName ||
    user.displayName ||
    (user.email ? user.email.split('@')[0] : 'Membro');

  useEffect(() => {
    setDraftName(activeAssistantName);
    setDraftAvatar(activeAvatarId);
  }, [activeAssistantName, activeAvatarId]);

  useEffect(() => {
    hasPickedPersonalRef.current = false;
    const unsub = subscribeConversations(user.uid, (items) => {
      setPersonalConversations(items);
      if (items.length > 0 && !hasPickedPersonalRef.current) {
        hasPickedPersonalRef.current = true;
        setActivePersonalId((prev) => prev ?? items[0].id);
      }
    });
    return unsub;
  }, [user.uid]);

  useEffect(() => {
    if (!activePersonalId) {
      setPersonalMessages([]);
      return;
    }
    const unsub = subscribeMessages(user.uid, activePersonalId, setPersonalMessages);
    return unsub;
  }, [user.uid, activePersonalId]);

  useEffect(() => {
    hasPickedFamilyRef.current = false;
    if (!family) {
      setFamilyConversations([]);
      setActiveFamilyId(null);
      setFamilyMessages([]);
      return;
    }
    const unsub = subscribeFamilyConversations(family.familyId, (items) => {
      setFamilyConversations(items);
      if (items.length > 0 && !hasPickedFamilyRef.current) {
        hasPickedFamilyRef.current = true;
        setActiveFamilyId((prev) => prev ?? items[0].id);
      }
    });
    return unsub;
  }, [family?.familyId]);

  useEffect(() => {
    if (!family || !activeFamilyId) {
      setFamilyMessages([]);
      return;
    }
    const unsub = subscribeFamilyMessages(family.familyId, activeFamilyId, setFamilyMessages);
    return unsub;
  }, [family?.familyId, activeFamilyId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [personalMessages, familyMessages, suggestedItems, sending, effectiveMode]);

  const personalContext = useMemo(
    () => buildFinancialContextForAI(transactions, categories, selectedMonth, selectedYear),
    [transactions, categories, selectedMonth, selectedYear]
  );

  const familyContext = useMemo(() => {
    if (!family) return null;
    return buildFamilyContextForAI(
      family,
      familyMembers.length,
      familySummaries,
      selectedMonth,
      selectedYear
    );
  }, [family, familyMembers.length, familySummaries, selectedMonth, selectedYear]);

  const activeConversations =
    effectiveMode === 'family' ? familyConversations : personalConversations;
  const activeConvId = effectiveMode === 'family' ? activeFamilyId : activePersonalId;
  const activeMessages = effectiveMode === 'family' ? familyMessages : personalMessages;
  const suggestions = effectiveMode === 'family' ? FAMILY_SUGGESTIONS : PERSONAL_SUGGESTIONS;

  const avatarMood: AvatarMood = sending
    ? 'thinking'
    : isSpeaking
    ? 'speaking'
    : isHappyReact
    ? 'happy'
    : input.trim().length > 0
    ? 'listening'
    : 'idle';

  const avatarStatusLabel =
    avatarMood === 'thinking'
      ? 'Analisando seus dados...'
      : avatarMood === 'speaking'
      ? 'Respondendo para você...'
      : avatarMood === 'happy'
      ? 'Feliz em ajudar!'
      : avatarMood === 'listening'
      ? 'Ouvindo sua pergunta...'
      : 'Toque no avatar para interagir';

  const handleTapAvatar = () => {
    const firstName = userName.split(' ')[0] || 'por aqui';
    const interactiveLines = [
      `Olá, ${firstName}! Eu sou ${activeAssistantName}. Como posso ajudar nas suas finanças hoje?`,
      `Saldo atual: ${personalContext.indicadoresGerais.saldoAtualAcumulado}. Quer analisar onde economizar?`,
      `Você pode anexar faturas em PDF ou fotos de comprovantes aqui embaixo para eu lançar no seu extrato ou cartão!`,
      `Neste mês você teve ${personalContext.indicadoresGerais.despesasMesSelecionado} em despesas. Quer ver o detalhamento por categoria?`,
    ];
    const line = interactiveLines[tipIndexRef.current % interactiveLines.length];
    tipIndexRef.current += 1;
    setAvatarTip(line);
    setIsHappyReact(true);
    setTimeout(() => setIsHappyReact(false), 2200);
  };

  const handleSavePersona = async (e: React.FormEvent) => {
    e.preventDefault();
    setPersonaError(null);
    const trimmed = draftName.trim();
    if (!trimmed) {
      setPersonaError('Informe um nome para o seu assistente.');
      return;
    }
    setSavingPersona(true);
    try {
      await updateUserAssistantPersona(user.uid, trimmed, draftAvatar);
      setPersonaOpen(false);
      setAvatarTip(`Pronto! Agora eu sou ${trimmed}. Vamos cuidar das suas finanças!`);
      setIsHappyReact(true);
      setTimeout(() => setIsHappyReact(false), 2400);
    } catch (err) {
      setPersonaError(
        err instanceof Error ? err.message : 'Não foi possível salvar a personalização.'
      );
    } finally {
      setSavingPersona(false);
    }
  };

  const handleFilesAdded = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Você pode anexar no máximo ${MAX_ATTACHMENTS} arquivos por mensagem.`);
      return;
    }

    const incomingFiles = Array.from(fileList).slice(0, remainingSlots);
    const processed: AssistantAttachment[] = [];
    let currentBytes = attachments.reduce((sum, a) => sum + a.sizeBytes, 0);

    for (const f of incomingFiles) {
      try {
        const item = await processSelectedFile(f);
        if (currentBytes + item.sizeBytes > MAX_TOTAL_BYTES) {
          setErrorMsg(
            `O total dos anexos ultrapassou o limite de 3 MB. Remova um arquivo ou envie separadamente.`
          );
          break;
        }
        currentBytes += item.sizeBytes;
        processed.push(item);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao processar arquivo anexado.');
      }
    }

    if (processed.length > 0) {
      setAttachments((prev) => [...prev, ...processed]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if ((!trimmed && attachments.length === 0) || sending) return;

    setErrorMsg(null);
    setSaveSuccessMsg(null);

    if (usedToday >= DAILY_AI_LIMIT) {
      setErrorMsg(
        `Você atingiu o limite diário de ${DAILY_AI_LIMIT} consultas ao Assistente IA. O limite será renovado amanhã.`
      );
      return;
    }

    const currentAttachments = [...attachments];
    const attachmentNames = currentAttachments.map((a) => a.name);
    const storedUserText =
      currentAttachments.length > 0
        ? `${trimmed || 'Analisar arquivos e extrair lançamentos'}\n[Anexos: ${attachmentNames.join(', ')}]`
        : trimmed;

    setSending(true);
    setInput('');
    setAttachments([]);

    try {
      let targetConvId = activeConvId;
      const convTitle = (trimmed || attachmentNames[0] || 'Leitura de arquivo').slice(0, 60);

      if (effectiveMode === 'family' && family) {
        if (!targetConvId) {
          targetConvId = await createFamilyConversationWithFirstMessage(
            family.familyId,
            user.uid,
            userName,
            convTitle,
            storedUserText
          );
          setActiveFamilyId(targetConvId);
        } else {
          await addFamilyMessage(
            family.familyId,
            targetConvId,
            user.uid,
            userName,
            'user',
            storedUserText
          );
        }
      } else {
        if (!targetConvId) {
          targetConvId = await createConversationWithFirstMessage(
            user.uid,
            convTitle,
            storedUserText
          );
          setActivePersonalId(targetConvId);
        } else {
          await addMessageToConversation(user.uid, targetConvId, 'user', storedUserText);
        }
      }

      const idToken = await user.getIdToken();
      const recentHistory =
        effectiveMode === 'family'
          ? familyMessages.slice(-8).map((m) => ({
              role: m.role,
              authorName: m.authorName,
              content: m.content,
            }))
          : personalMessages.slice(-8).map((m) => ({
              role: m.role,
              content: m.content,
            }));

      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          mode: effectiveMode,
          familyName: family?.name,
          assistantName: activeAssistantName,
          question: trimmed,
          history: recentHistory,
          financialContext:
            effectiveMode === 'family' && familyContext ? familyContext : personalContext,
          categories: categories.map((c) => ({ id: c.id, name: c.name, type: c.type })),
          cards: cards.map((card) => ({
            id: card.id,
            name: card.name,
            lastDigits: card.lastDigits,
          })),
          attachments: currentAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            kind: a.kind,
            data: a.data,
          })),
        }),
      });

      const rawResponseText = await res.text();
      let data: {
        reply?: string;
        suggestedTransactions?: Array<
          Omit<SuggestedTransaction, 'localId' | 'selected' | 'saved'>
        >;
        error?: string;
      } = {};

      if (rawResponseText) {
        try {
          data = JSON.parse(rawResponseText);
        } catch {
          if (res.status === 413) {
            throw new Error(
              'O arquivo enviado é muito grande para o servidor. Tente enviar uma imagem menor ou menos páginas.'
            );
          }
          if (res.status === 504) {
            throw new Error(
              'A análise demorou mais que o tempo limite do servidor. Tente enviar um arquivo menor.'
            );
          }
          if (res.status === 404 || rawResponseText.trimStart().startsWith('<')) {
            throw new Error(
              `Rota /api/assistant indisponível (HTTP ${res.status}). Verifique se a pasta api/ e o arquivo vercel.json foram enviados ao GitHub.`
            );
          }
          throw new Error(
            `O servidor retornou uma resposta inesperada (HTTP ${res.status}). Verifique se os arquivos da pasta api/ foram atualizados no GitHub e se GEMINI_API_KEY está na Vercel.`
          );
        }
      }

      if (!res.ok) {
        throw new Error(data.error || 'Erro ao consultar o assistente financeiro.');
      }

      const replyText =
        typeof data.reply === 'string' && data.reply.trim()
          ? data.reply.trim()
          : 'Solicitação processada pelo assistente.';

      try {
        await incrementAiDailyUsage(user.uid, profile);
      } catch (quotaErr) {
        console.warn('Falha não crítica ao atualizar contador diário:', quotaErr);
      }

      if (effectiveMode === 'family' && family) {
        await addFamilyMessage(
          family.familyId,
          targetConvId,
          user.uid,
          `${activeAssistantName} (Família)`,
          'assistant',
          replyText
        );
      } else {
        await addMessageToConversation(user.uid, targetConvId, 'assistant', replyText);
      }

      setIsSpeaking(true);
      setTimeout(() => setIsSpeaking(false), 2600);

      if (Array.isArray(data.suggestedTransactions) && data.suggestedTransactions.length > 0) {
        const mapped: SuggestedTransaction[] = data.suggestedTransactions.map(
          (item: Omit<SuggestedTransaction, 'localId' | 'selected' | 'saved'>, idx: number) => ({
            ...item,
            localId: `sug_${Date.now()}_${idx}`,
            selected: true,
            saved: false,
          })
        );
        const drafts: Record<string, string> = {};
        mapped.forEach((m) => {
          drafts[m.localId] = formatCentsForInput(m.amountCents);
        });
        setAmountDrafts(drafts);
        setSuggestedItems(mapped);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível processar sua solicitação. Tente novamente.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleUpdateSuggestion = (
    localId: string,
    patch: Partial<SuggestedTransaction>
  ) => {
    setSuggestedItems((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        const updated = { ...item, ...patch };
        if (patch.type && patch.type !== item.type) {
          const matchingCat = categories.find((c) => c.type === patch.type);
          if (matchingCat) {
            updated.categoryId = matchingCat.id;
            updated.categoryName = matchingCat.name;
          }
          if (patch.type === 'income') {
            updated.cardId = '';
            updated.cardName = '';
          }
        }
        return updated;
      })
    );
  };

  const handleSaveSelectedSuggestions = async () => {
    const pendingToSave = suggestedItems.filter((item) => item.selected && !item.saved);
    if (pendingToSave.length === 0 || savingBatch) return;

    setErrorMsg(null);
    setSaveSuccessMsg(null);
    setSavingBatch(true);

    let savedCount = 0;
    const savedIds = new Set<string>();

    try {
      for (const item of pendingToSave) {
        const rawAmount = amountDrafts[item.localId] ?? formatCentsForInput(item.amountCents);
        const parsedCents = parseBRLInputToCents(rawAmount);
        if (!parsedCents) {
          throw new Error(`Valor inválido para "${item.description}". Confira o campo R$.`);
        }
        if (!item.description.trim()) {
          throw new Error('Preencha a descrição de todos os lançamentos selecionados.');
        }

        const cat =
          categories.find((c) => c.id === item.categoryId && c.type === item.type) ||
          categories.find((c) => c.type === item.type);

        if (!cat) {
          throw new Error('Nenhuma categoria válida encontrada para este lançamento.');
        }

        const matchedCard =
          item.type === 'expense' && item.cardId
            ? cards.find((c) => c.id === item.cardId)
            : undefined;

        await createTransaction(user.uid, {
          description: item.description.trim(),
          amountCents: parsedCents,
          type: item.type,
          categoryId: cat.id,
          categoryName: cat.name,
          date: /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : today,
          notes: item.notes,
          cardId: matchedCard?.id || '',
          cardName: matchedCard?.name || '',
        });
        savedIds.add(item.localId);
        savedCount += 1;
      }

      setSuggestedItems((prev) =>
        prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
      );
      setSaveSuccessMsg(
        `${savedCount} ${
          savedCount === 1 ? 'movimentação adicionada' : 'movimentações adicionadas'
        } ao seu extrato com sucesso.`
      );
      setIsHappyReact(true);
      setTimeout(() => setIsHappyReact(false), 2500);
    } catch (err) {
      if (savedIds.size > 0) {
        setSuggestedItems((prev) =>
          prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
        );
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar os lançamentos selecionados.'
      );
    } finally {
      setSavingBatch(false);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    if (effectiveMode === 'family' && family) {
      await deleteFamilyConversation(family.familyId, convId);
      if (activeFamilyId === convId) {
        setActiveFamilyId(null);
        setFamilyMessages([]);
      }
    } else {
      await deleteConversation(user.uid, convId);
      if (activePersonalId === convId) {
        setActivePersonalId(null);
        setPersonalMessages([]);
      }
    }
  };

  const pendingSelectedCount = suggestedItems.filter((i) => i.selected && !i.saved).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            {effectiveMode === 'family' && family
              ? `${activeAssistantName} · Família ${family.name}`
              : activeAssistantName}
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            {effectiveMode === 'family'
              ? 'Conversa compartilhada entre logins da família · envie PDF, fotos ou planilhas'
              : 'Consulte seus dados ou envie PDF, fotos de notas fiscais, CSV e Excel para lançar'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {family ? (
            <div className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  onChangeMode('personal');
                  setErrorMsg(null);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveMode === 'personal'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Pessoal
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeMode('family');
                  setErrorMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveMode === 'family'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Família ({familyMembers.length})
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onNavigateTab('family')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-500/40 bg-indigo-600/10 hover:bg-indigo-600/20 text-xs font-medium text-indigo-300 transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              Compartilhar com família
            </button>
          )}

          <span className="font-mono-tabular text-xs text-slate-400">
            {remainingToday}/{DAILY_AI_LIMIT} hoje
          </span>

          <button
            type="button"
            onClick={() => {
              setPersonaError(null);
              setDraftName(activeAssistantName);
              setDraftAvatar(activeAvatarId);
              setPersonaOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/40 bg-blue-600/10 hover:bg-blue-600/20 text-xs font-medium text-blue-300 transition-colors whitespace-nowrap"
          >
            <Pencil className="w-3.5 h-3.5" />
            Nome e avatar
          </button>

          <button
            type="button"
            onClick={() => {
              if (effectiveMode === 'family') {
                setActiveFamilyId(null);
                setFamilyMessages([]);
              } else {
                setActivePersonalId(null);
                setPersonalMessages([]);
              }
              setSuggestedItems([]);
              setSaveSuccessMsg(null);
              setErrorMsg(null);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            Nova conversa
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[600px]">
        {/* Conversations History Sidebar */}
        <div className="lg:col-span-3 bg-[#111827] border border-slate-800/90 rounded-xl p-3 flex flex-col gap-2 max-h-[660px] overflow-y-auto">
          <p className="px-2 py-1 text-xs font-medium text-slate-400">
            {effectiveMode === 'family' ? 'Conversas da família' : 'Histórico pessoal'}
          </p>
          {activeConversations.length === 0 ? (
            <p className="px-2 py-4 text-xs text-slate-500">
              Nenhuma conversa salva ainda. Faça uma pergunta ou envie um arquivo ao lado.
            </p>
          ) : (
            activeConversations.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                  activeConvId === conv.id
                    ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                    : 'text-slate-300 hover:bg-slate-800/50 border border-transparent'
                }`}
                onClick={() => {
                  if (effectiveMode === 'family') setActiveFamilyId(conv.id);
                  else setActivePersonalId(conv.id);
                  setSuggestedItems([]);
                  setSaveSuccessMsg(null);
                  setErrorMsg(null);
                }}
              >
                <div className="min-w-0">
                  <p className="truncate">{conv.title}</p>
                  {'createdByName' in conv && (
                    <p className="text-[11px] text-slate-500 truncate">por {conv.createdByName}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteConversation(conv.id);
                  }}
                  className="opacity-60 hover:opacity-100 text-slate-400 hover:text-red-400 p-1 shrink-0"
                  aria-label="Excluir conversa"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Chat + Drag & Drop Area */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFilesAdded(e.dataTransfer.files);
          }}
          className={`lg:col-span-9 bg-[#111827] border rounded-xl flex flex-col h-[660px] transition-colors ${
            dragging ? 'border-blue-500 bg-blue-950/10' : 'border-slate-800/90'
          }`}
        >
          {/* Interactive Companion Header Bar */}
          <div className="px-4 py-3 border-b border-slate-800/80 bg-[#0B1120]/50 flex items-center justify-between gap-3 rounded-t-xl">
            <div className="flex items-center gap-3 min-w-0">
              <AssistantAvatar
                avatarId={activeAvatarId}
                mood={avatarMood}
                size="md"
                interactive
                onClick={handleTapAvatar}
                title={`Interagir com ${activeAssistantName}`}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-semibold text-slate-100 truncate">
                    {activeAssistantName}
                  </span>
                  <span className="text-[11px] text-slate-400">· {avatarStatusLabel}</span>
                </div>
                {avatarTip ? (
                  <p className="text-xs text-blue-300 mt-0.5 line-clamp-1">{avatarTip}</p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                    Clique no avatar para conversar ou personalize o nome e estilo
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setPersonaError(null);
                setDraftName(activeAssistantName);
                setDraftAvatar(activeAvatarId);
                setPersonaOpen(true);
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-800 hover:bg-slate-800 text-[11px] font-medium text-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3 h-3 text-blue-400" />
              Personalizar
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {activeMessages.length === 0 ? (
              <div className="h-full flex flex-col justify-center items-center text-center max-w-xl mx-auto space-y-5">
                <AssistantAvatar
                  avatarId={activeAvatarId}
                  mood={avatarMood}
                  size="lg"
                  interactive
                  onClick={handleTapAvatar}
                  title={`Conversar com ${activeAssistantName}`}
                />
                <div className="space-y-1.5">
                  <h2 className="font-display text-lg font-semibold text-slate-100">
                    {effectiveMode === 'family'
                      ? `${activeAssistantName} · Família ${family?.name}`
                      : `Olá! Eu sou ${activeAssistantName}`}
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Toque no avatar acima para interagir, ou clique no clipe abaixo / arraste{' '}
                    <strong className="font-medium text-slate-200">
                      PDFs de faturas/extratos, fotos de notas fiscais/comprovantes Pix ou
                      planilhas Excel/CSV
                    </strong>{' '}
                    para eu ler e preparar os lançamentos no sistema.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full pt-2">
                  {suggestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => handleSendQuestion(q)}
                      disabled={sending}
                      className="text-left px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 hover:border-blue-500/50 text-xs text-slate-300 hover:text-white transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeMessages.map((msg) => {
                const isMine =
                  effectiveMode === 'family'
                    ? msg.role === 'user' && (msg as FamilyMessage).senderUid === user.uid
                    : msg.role === 'user';
                const authorLabel =
                  effectiveMode === 'family'
                    ? (msg as FamilyMessage).authorName
                    : msg.role === 'user'
                    ? 'Você'
                    : activeAssistantName;

                return (
                  <div
                    key={msg.id}
                    className={`flex items-start gap-3 ${
                      isMine ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {!isMine &&
                      (msg.role === 'assistant' ? (
                        <div className="mt-0.5 shrink-0">
                          <AssistantAvatar
                            avatarId={activeAvatarId}
                            mood={avatarMood === 'speaking' ? 'speaking' : 'idle'}
                            size="sm"
                          />
                        </div>
                      ) : (
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 bg-slate-800 text-slate-300">
                          <UserIcon className="w-4 h-4" />
                        </div>
                      ))}

                    <div className="max-w-[82%] space-y-1">
                      {(effectiveMode === 'family' || msg.role === 'assistant') && (
                        <p
                          className={`text-[11px] text-slate-400 ${
                            isMine ? 'text-right' : 'text-left'
                          }`}
                        >
                          {isMine ? 'Você' : authorLabel}
                        </p>
                      )}
                      <div
                        className={`rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                          isMine
                            ? 'bg-blue-600 text-white'
                            : msg.role === 'user'
                            ? 'bg-slate-800 text-slate-100'
                            : 'bg-[#0B1120] border border-slate-800 text-slate-200'
                        }`}
                      >
                        {msg.content}
                      </div>
                    </div>

                    {isMine && (
                      <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center text-slate-300 shrink-0 mt-0.5">
                        <UserIcon className="w-4 h-4" />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Review & Confirm Extracted Transactions Panel */}
            {suggestedItems.length > 0 && (
              <div className="bg-[#0B1120] border border-blue-500/40 rounded-xl p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Lançamentos identificados para revisão ({suggestedItems.length})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Confira ou edite os campos antes de adicionar ao seu extrato.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {cards.length > 0 && (
                      <select
                        aria-label="Aplicar cartão a todas as despesas sugeridas"
                        defaultValue=""
                        onChange={(e) => {
                          const chosenId = e.target.value;
                          const chosen = cards.find((c) => c.id === chosenId);
                          setSuggestedItems((prev) =>
                            prev.map((item) =>
                              !item.saved && item.type === 'expense'
                                ? {
                                    ...item,
                                    cardId: chosen?.id || '',
                                    cardName: chosen?.name || '',
                                  }
                                : item
                            )
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-700 text-xs text-slate-200"
                      >
                        <option value="">Definir cartão em lote...</option>
                        {cards.map((c) => (
                          <option key={c.id} value={c.id}>
                            Todas no {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => setSuggestedItems([])}
                      className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300"
                    >
                      Fechar
                    </button>
                    {pendingSelectedCount > 0 && (
                      <button
                        type="button"
                        disabled={savingBatch}
                        onClick={handleSaveSelectedSuggestions}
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

                {saveSuccessMsg && (
                  <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center justify-between gap-2">
                    <span>{saveSuccessMsg}</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onNavigateTab('cards')}
                        className="font-medium underline text-emerald-200 whitespace-nowrap"
                      >
                        Ver em Cartões
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigateTab('transactions')}
                        className="font-medium underline text-emerald-200 whitespace-nowrap"
                      >
                        Ver em Movimentações
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {suggestedItems.map((item) => {
                    const filteredCats = categories.filter((c) => c.type === item.type);
                    return (
                      <div
                        key={item.localId}
                        className={`p-3 rounded-lg border grid grid-cols-1 md:grid-cols-12 gap-2 items-center ${
                          item.saved
                            ? 'bg-emerald-950/20 border-emerald-800/50'
                            : 'bg-[#111827] border-slate-800'
                        }`}
                      >
                        <div className="md:col-span-3 flex items-center gap-2.5">
                          {item.saved ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) =>
                                handleUpdateSuggestion(item.localId, {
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
                              handleUpdateSuggestion(item.localId, {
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
                            onChange={(e) =>
                              setAmountDrafts((prev) => ({
                                ...prev,
                                [item.localId]: e.target.value,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular disabled:opacity-60"
                          />
                        </div>

                        <div className="md:col-span-1">
                          <select
                            disabled={item.saved}
                            value={item.type}
                            onChange={(e) =>
                              handleUpdateSuggestion(item.localId, {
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
                              handleUpdateSuggestion(item.localId, {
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
                          {cards.length > 0 && item.type === 'expense' ? (
                            <select
                              disabled={item.saved}
                              value={item.cardId || ''}
                              onChange={(e) => {
                                const foundCard = cards.find((c) => c.id === e.target.value);
                                handleUpdateSuggestion(item.localId, {
                                  cardId: foundCard?.id || '',
                                  cardName: foundCard?.name || '',
                                });
                              }}
                              className="w-full px-2 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 disabled:opacity-60"
                            >
                              <option value="">Sem cartão</option>
                              {cards.map((card) => (
                                <option key={card.id} value={card.id}>
                                  {card.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="block px-2 py-1.5 text-[11px] text-slate-500">
                              Conta / Pix
                            </span>
                          )}
                        </div>

                        <div className="md:col-span-2">
                          <input
                            type="date"
                            disabled={item.saved}
                            value={item.date}
                            onChange={(e) =>
                              handleUpdateSuggestion(item.localId, { date: e.target.value })
                            }
                            className="w-full px-2 py-1.5 rounded bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular disabled:opacity-60"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {sending && (
              <div className="flex items-start gap-3">
                <AssistantAvatar avatarId={activeAvatarId} mood="thinking" size="sm" />
                <div className="bg-[#0B1120] border border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-400">
                  {activeAssistantName} está analisando sua solicitação...
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {errorMsg && (
            <div className="mx-5 mb-2 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {errorMsg}
            </div>
          )}

          {/* Pending Attachments Bar */}
          {attachments.length > 0 && (
            <div className="px-4 pt-3 pb-1 border-t border-slate-800/60 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs text-slate-200"
                >
                  {att.mimeType.startsWith('image/') ? (
                    <ImageIcon className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  ) : att.mimeType === 'application/pdf' ? (
                    <FileText className="w-3.5 h-3.5 text-red-400 shrink-0" />
                  ) : (
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span className="truncate max-w-[160px]">{att.name}</span>
                  <span className="text-[11px] text-slate-500 font-mono-tabular">
                    {formatBytes(att.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(att.id)}
                    className="text-slate-400 hover:text-red-400"
                    aria-label={`Remover ${att.name}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendQuestion(input);
            }}
            className="p-4 border-t border-slate-800/80 flex items-center gap-2.5"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,image/*,.csv,.txt,.ofx,.xlsx,.xls"
              onChange={(e) => handleFilesAdded(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              disabled={sending || attachments.length >= MAX_ATTACHMENTS}
              onClick={() => fileInputRef.current?.click()}
              title="Anexar PDF, foto, planilha Excel ou CSV"
              className="p-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-40 text-slate-300 transition-colors shrink-0"
              aria-label="Anexar arquivo"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={1000}
              disabled={sending}
              placeholder={
                attachments.length > 0
                  ? 'Opcional: dê instruções (ex.: lançar tudo como Alimentação)...'
                  : effectiveMode === 'family'
                  ? `Conversar com ${activeAssistantName} na família ${family?.name || ''}...`
                  : `Pergunte para ${activeAssistantName} ou anexe PDF, foto, CSV ou Excel...`
              }
              className="flex-1 px-4 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={sending || (!input.trim() && attachments.length === 0)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              Enviar
            </button>
          </form>
        </div>
      </div>

      {/* Customize Assistant Name & Interactive Avatar Modal */}
      {personaOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSavePersona}
            className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <AssistantAvatar avatarId={draftAvatar} mood="happy" size="md" interactive />
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-100">
                    Personalizar Assistente IA
                  </h2>
                  <p className="text-xs text-slate-400">
                    Escolha o nome e o avatar interativo que conversa com você
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPersonaOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {personaError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
                {personaError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Nome do assistente *
              </label>
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                maxLength={40}
                placeholder="Ex.: Bia, Jarvis, Sofia, NEXO IA..."
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-300">
                Avatar interativo
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {ASSISTANT_AVATARS.map((preset) => {
                  const selected = draftAvatar === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setDraftAvatar(preset.id)}
                      className={`p-3 rounded-xl border text-left transition-colors flex flex-col items-center gap-2 relative ${
                        selected
                          ? 'border-blue-500 bg-blue-950/25'
                          : 'border-slate-800 bg-[#0B1120] hover:border-slate-700'
                      }`}
                    >
                      {selected && (
                        <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-blue-600 flex items-center justify-center text-white">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      )}
                      <AssistantAvatar
                        avatarId={preset.id}
                        mood={selected ? 'happy' : 'idle'}
                        size="md"
                      />
                      <div className="text-center">
                        <p className="text-xs font-semibold text-slate-100">{preset.label}</p>
                        <p className="text-[11px] text-slate-400">{preset.subtitle}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setPersonaOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingPersona}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                {savingPersona ? 'Salvando...' : 'Salvar aparência'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
