import React, { useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Bookmark,
  CheckCircle2,
  CreditCard as CreditCardIcon,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Pencil,
  Plus,
  Repeat,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { useConfirm, useToast } from './AppFeedback';
import { RecurringTransactionsPanel } from './RecurringTransactionsPanel';
import { SuggestedTransactionsPanel } from './SuggestedTransactionsPanel';
import { BankImportModal } from './BankImportModal';
import {
  applyCategoryRulesToSuggestions,
  isBoletoTransaction,
} from '../lib/importIntelligence';
import {
  formatBytes,
  MAX_ATTACHMENTS,
  processSelectedFile,
  splitAttachmentsIntoBatches,
} from '../lib/fileAttachments';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
  getCurrentMonthYearSaoPaulo,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  assignBoletoToTransactions,
  assignCardToTransactions,
  createTransaction,
  deleteAllUserTransactions,
  deleteTransaction,
  deleteTransactionsBatch,
  fetchTransactionsWithLimit,
  getTransactionReceipt,
  incrementAiDailyUsage,
  updateTransaction,
  updateTransactionsCategoryBatch,
  updateTransactionsSpendingGroupBatch,
  upsertCategoryRule,
} from '../services/firestoreService';
import {
  AppTab,
  AssistantAttachment,
  Category,
  CategoryRule,
  CreditCard,
  RecurringTransaction,
  SavedFilterPreset,
  SpendingGroupPreference,
  SuggestedTransaction,
  Transaction,
  TransactionReceipt,
  TransactionType,
  UserProfile,
  Wallet,
} from '../types/finance';

interface TransactionsViewProps {
  uid: string;
  user: User;
  profile: UserProfile | null;
  transactions: Transaction[];
  categories: Category[];
  cards: CreditCard[];
  wallets?: Wallet[];
  recurringTransactions?: RecurringTransaction[];
  categoryRules?: CategoryRule[];
  requestedSubView?: 'ledger' | 'recurring';
  onChangeSubView?: (next: 'ledger' | 'recurring') => void;
  onOpenNew: (defaultType?: TransactionType) => void;
  onEditTransaction: (tx: Transaction) => void;
  onNavigateTab?: (tab: AppTab) => void;
}

export function TransactionsView({
  uid,
  user,
  profile,
  transactions,
  categories,
  cards,
  wallets = [],
  recurringTransactions = [],
  categoryRules = [],
  requestedSubView,
  onChangeSubView,
  onOpenNew,
  onEditTransaction,
  onNavigateTab,
}: TransactionsViewProps) {
  const [internalSubView, setInternalSubView] = useState<'ledger' | 'recurring'>('ledger');
  const subView = requestedSubView ?? internalSubView;
  const setSubView = (next: 'ledger' | 'recurring') => {
    setInternalSubView(next);
    onChangeSubView?.(next);
  };
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [cardFilter, setCardFilter] = useState<string>('all');
  const [walletFilter, setWalletFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const toast = useToast();
  const confirm = useConfirm();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Saved filter presets (localStorage)
  const presetsKey = `nexo_filter_presets_${uid}`;
  const [savedPresets, setSavedPresets] = useState<SavedFilterPreset[]>(() => {
    try {
      const raw = window.localStorage.getItem(`nexo_filter_presets_${uid}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [savingPresetOpen, setSavingPresetOpen] = useState(false);

  // Quick receipt preview lightbox
  const [previewTx, setPreviewTx] = useState<Transaction | null>(null);
  const [previewReceipt, setPreviewReceipt] = useState<TransactionReceipt | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Extended history beyond live 500 window
  const [extendedTransactions, setExtendedTransactions] = useState<Transaction[] | null>(null);
  const [historyLimit, setHistoryLimit] = useState(500);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);

  const activeTransactions = useMemo(() => {
    if (!extendedTransactions) return transactions;
    const map = new Map<string, Transaction>();
    for (const tx of extendedTransactions) map.set(tx.id, tx);
    for (const tx of transactions) map.set(tx.id, tx);
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, extendedTransactions]);

  // Batch File Upload & Extraction (up to 10 files)
  const [importerOpen, setImporterOpen] = useState(false);
  const [bankImportOpen, setBankImportOpen] = useState(false);
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploadHint, setUploadHint] = useState('');
  const [defaultCardId, setDefaultCardId] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSummary, setUploadSummary] = useState<string | null>(null);
  const [suggestedItems, setSuggestedItems] = useState<SuggestedTransaction[]>([]);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [savingBatch, setSavingBatch] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk selection, card assignment & bulk delete for Movimentações
  const [selectedTxIds, setSelectedTxIds] = useState<Set<string>>(new Set());
  const [bulkCardId, setBulkCardId] = useState('');
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [bulkSpendingGroup, setBulkSpendingGroup] = useState<'' | SpendingGroupPreference>('');
  const [assigningCard, setAssigningCard] = useState(false);
  const [bulkAssignMsg, setBulkAssignMsg] = useState<string | null>(null);
  const [confirmDeleteAllOpen, setConfirmDeleteAllOpen] = useState(false);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteMsg, setBulkDeleteMsg] = useState<string | null>(null);
  const [ruleSuggestion, setRuleSuggestion] = useState<{
    pattern: string;
    type: TransactionType;
    categoryId: string;
    categoryName: string;
  } | null>(null);
  const [savingRuleSuggestion, setSavingRuleSuggestion] = useState(false);
  const [undoState, setUndoState] = useState<{
    message: string;
    undo: () => Promise<void>;
  } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  const today = getTodaySaoPauloISO();
  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
  const pendingRecurringCount = useMemo(
    () =>
      recurringTransactions.filter((r) => r.active && r.lastGeneratedMonth !== currentMonthKey)
        .length,
    [recurringTransactions, currentMonthKey]
  );

  const cardNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cards) map.set(c.id, c.name);
    return map;
  }, [cards]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const tx of activeTransactions) {
      if (Array.isArray(tx.tags)) {
        for (const t of tx.tags) {
          if (t) set.add(t);
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [activeTransactions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeTransactions.filter((tx) => {
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) return false;
      if (cardFilter === 'none' && (tx.cardId || isBoletoTransaction(tx))) return false;
      if (cardFilter === 'boletos' && !isBoletoTransaction(tx)) return false;
      if (
        cardFilter !== 'all' &&
        cardFilter !== 'none' &&
        cardFilter !== 'boletos' &&
        tx.cardId !== cardFilter
      ) {
        return false;
      }
      if (walletFilter === 'none' && tx.walletId) return false;
      if (walletFilter !== 'all' && walletFilter !== 'none' && tx.walletId !== walletFilter) {
        return false;
      }
      if (tagFilter !== 'all' && (!Array.isArray(tx.tags) || !tx.tags.includes(tagFilter))) {
        return false;
      }
      if (startDate && tx.date < startDate) return false;
      if (endDate && tx.date > endDate) return false;
      const resolvedCard = (tx.cardId && cardNameMap.get(tx.cardId)) || tx.cardName || '';
      const tagMatch = Array.isArray(tx.tags) && tx.tags.some((t) => t.toLowerCase().includes(q.replace(/^#/, '')));
      if (
        q &&
        !tx.description.toLowerCase().includes(q) &&
        !(tx.notes || '').toLowerCase().includes(q) &&
        !tx.categoryName.toLowerCase().includes(q) &&
        !resolvedCard.toLowerCase().includes(q) &&
        !tagMatch
      ) {
        return false;
      }
      return true;
    });
  }, [activeTransactions, search, typeFilter, categoryFilter, cardFilter, walletFilter, tagFilter, startDate, endDate, cardNameMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage, pageSize]
  );

  const savePresetsList = (next: SavedFilterPreset[]) => {
    setSavedPresets(next);
    try {
      window.localStorage.setItem(presetsKey, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleSaveCurrentPreset = () => {
    const cleanName = presetNameDraft.trim().slice(0, 32);
    if (!cleanName) return;
    const preset: SavedFilterPreset = {
      id: `pf_${Date.now()}`,
      name: cleanName,
      type: typeFilter,
      categoryId: categoryFilter,
      cardId: cardFilter,
      walletId: walletFilter,
      tag: tagFilter,
      search,
    };
    savePresetsList([preset, ...savedPresets].slice(0, 10));
    setPresetNameDraft('');
    setSavingPresetOpen(false);
  };

  const handleApplyPreset = (preset: SavedFilterPreset) => {
    setTypeFilter(preset.type);
    setCategoryFilter(preset.categoryId);
    setCardFilter(preset.cardId);
    setWalletFilter(preset.walletId || 'all');
    setTagFilter(preset.tag || 'all');
    setSearch(preset.search || '');
  };

  const handleOpenReceiptPreview = async (tx: Transaction) => {
    setPreviewTx(tx);
    setPreviewReceipt(null);
    setPreviewLoading(true);
    try {
      const rec = await getTransactionReceipt(uid, tx.id);
      setPreviewReceipt(rec);
    } catch {
      setPreviewReceipt(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleLoadMoreHistory = async () => {
    if (loadingMoreHistory) return;
    setLoadingMoreHistory(true);
    const nextLimit = historyLimit + 500;
    try {
      const res = await fetchTransactionsWithLimit(uid, nextLimit);
      setExtendedTransactions(res.items);
      setHistoryLimit(nextLimit);
      setHasMoreHistory(res.hasMore);
    } catch (err) {
      setDeleteError(formatUserErrorMessage(err, 'Erro ao carregar histórico mais antigo.'));
    } finally {
      setLoadingMoreHistory(false);
    }
  };

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const tx of filtered) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      if (tx.type === 'income') income += tx.amountCents;
      else expense += tx.amountCents;
    }
    return { income, expense, net: income - expense };
  }, [filtered]);

  const filteredExpenses = useMemo(
    () => filtered.filter((tx) => !tx.isInvoicePayment && tx.type === 'expense'),
    [filtered]
  );

  const selectedFilteredIds = useMemo(() => {
    const validIds = new Set(filtered.map((tx) => tx.id));
    return Array.from(selectedTxIds).filter((id) => validIds.has(id));
  }, [filtered, selectedTxIds]);

  const selectedExpenseIds = useMemo(() => {
    const validExpenseIds = new Set(filteredExpenses.map((tx) => tx.id));
    return Array.from(selectedTxIds).filter((id) => validExpenseIds.has(id));
  }, [filteredExpenses, selectedTxIds]);

  const handleToggleSelectTx = (txId: string) => {
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setConfirmDeleteSelected(false);
    setSelectedTxIds((prev) => {
      const next = new Set(prev);
      if (next.has(txId)) next.delete(txId);
      else next.add(txId);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setConfirmDeleteSelected(false);
    if (selectedFilteredIds.length === filtered.length && filtered.length > 0) {
      setSelectedTxIds(new Set());
    } else {
      setSelectedTxIds(new Set(filtered.map((tx) => tx.id)));
    }
  };

  const handleBulkAssignCard = async () => {
    if (selectedExpenseIds.length === 0 || !bulkCardId || assigningCard) return;

    const isBoletoTarget = bulkCardId === '__boleto__';
    const targetCard = !isBoletoTarget ? cards.find((c) => c.id === bulkCardId) : undefined;
    if (!isBoletoTarget && !targetCard) return;

    setDeleteError(null);
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setAssigningCard(true);
    try {
      const count = selectedExpenseIds.length;
      if (isBoletoTarget) {
        await assignBoletoToTransactions(uid, selectedExpenseIds);
        setSelectedTxIds(new Set());
        setBulkAssignMsg(
          `${count} ${
            count === 1 ? 'despesa marcada como boleto' : 'despesas marcadas como boletos'
          } na aba Faturas.`
        );
      } else if (targetCard) {
        await assignCardToTransactions(uid, selectedExpenseIds, {
          id: targetCard.id,
          name: targetCard.name,
        });
        setSelectedTxIds(new Set());
        setBulkAssignMsg(
          `${count} ${count === 1 ? 'despesa vinculada' : 'despesas vinculadas'} ao cartão ${
            targetCard.name
          } na aba Faturas.`
        );
      }
    } catch (err) {
      setDeleteError(
        formatUserErrorMessage(err, 'Não foi possível enviar as despesas para a aba Faturas.')
      );
    } finally {
      setAssigningCard(false);
    }
  };

  const handleBulkAssignCategory = async () => {
    if (selectedFilteredIds.length === 0 || !bulkCategoryId || assigningCard) return;
    const targetCategory = categories.find((c) => c.id === bulkCategoryId);
    if (!targetCategory) return;

    const matchingIds = filtered
      .filter((tx) => selectedFilteredIds.includes(tx.id) && tx.type === targetCategory.type)
      .map((tx) => tx.id);

    if (matchingIds.length === 0) {
      setDeleteError(
        `Nenhum item selecionado é do tipo ${
          targetCategory.type === 'expense' ? 'despesa' : 'receita'
        } para receber "${targetCategory.name}".`
      );
      return;
    }

    setDeleteError(null);
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setAssigningCard(true);
    try {
      await updateTransactionsCategoryBatch(uid, matchingIds, {
        id: targetCategory.id,
        name: targetCategory.name,
      });
      setBulkCategoryId('');
      setSelectedTxIds(new Set());
      setBulkAssignMsg(
        `${matchingIds.length} ${
          matchingIds.length === 1 ? 'lançamento movido' : 'lançamentos movidos'
        } para a categoria "${targetCategory.name}".`
      );
    } catch (err) {
      setDeleteError(
        formatUserErrorMessage(err, 'Não foi possível atualizar a categoria em lote.')
      );
    } finally {
      setAssigningCard(false);
    }
  };

  const handleBulkAssignSpendingGroup = async () => {
    if (selectedExpenseIds.length === 0 || !bulkSpendingGroup || assigningCard) return;

    setDeleteError(null);
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setAssigningCard(true);
    try {
      await updateTransactionsSpendingGroupBatch(uid, selectedExpenseIds, bulkSpendingGroup);
      const label =
        bulkSpendingGroup === 'essencial'
          ? 'Essencial'
          : bulkSpendingGroup === 'nao_essencial'
          ? 'Extra'
          : 'Automático';
      setBulkSpendingGroup('');
      setSelectedTxIds(new Set());
      setBulkAssignMsg(
        `${selectedExpenseIds.length} ${
          selectedExpenseIds.length === 1 ? 'despesa marcada' : 'despesas marcadas'
        } como ${label}.`
      );
    } catch (err) {
      setDeleteError(
        formatUserErrorMessage(err, 'Não foi possível classificar as despesas em lote.')
      );
    } finally {
      setAssigningCard(false);
    }
  };

  const handleBulkDeleteSelected = async () => {
    if (selectedFilteredIds.length === 0 || bulkDeleting) return;
    setDeleteError(null);
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setBulkDeleting(true);
    try {
      const deletedCount = await deleteTransactionsBatch(uid, selectedFilteredIds);
      setSelectedTxIds(new Set());
      setConfirmDeleteSelected(false);
      setBulkDeleteMsg(
        `${deletedCount} ${
          deletedCount === 1 ? 'movimentação removida' : 'movimentações removidas'
        } com sucesso.`
      );
    } catch (err) {
      setDeleteError(
        formatUserErrorMessage(err, 'Não foi possível excluir os itens selecionados.')
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleDeleteFilteredTransactions = async () => {
    if (filtered.length === 0 || bulkDeleting) return;
    setDeleteError(null);
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setBulkDeleting(true);
    try {
      const deletedCount = await deleteTransactionsBatch(
        uid,
        filtered.map((tx) => tx.id)
      );
      setSelectedTxIds(new Set());
      setConfirmDeleteAllOpen(false);
      setBulkDeleteMsg(
        `${deletedCount} ${
          deletedCount === 1 ? 'movimentação filtrada removida' : 'movimentações filtradas removidas'
        } com sucesso.`
      );
    } catch (err) {
      setDeleteError(
        formatUserErrorMessage(err, 'Não foi possível remover os itens filtrados.')
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleDeleteAllTransactions = async () => {
    if (transactions.length === 0 || bulkDeleting) return;
    setDeleteError(null);
    setBulkAssignMsg(null);
    setBulkDeleteMsg(null);
    setBulkDeleting(true);
    try {
      const deletedCount = await deleteAllUserTransactions(uid);
      setSelectedTxIds(new Set());
      setConfirmDeleteAllOpen(false);
      setBulkDeleteMsg(
        deletedCount > 0
          ? `Todas as ${deletedCount} movimentações foram removidas com sucesso.`
          : 'Nenhuma movimentação restante para remover.'
      );
    } catch (err) {
      setDeleteError(
        formatUserErrorMessage(err, 'Não foi possível remover todas as movimentações.')
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const showUndo = (message: string, undo: () => Promise<void>) => {
    setUndoState({ message, undo });
  };

  const handleTriggerUndo = async () => {
    if (!undoState || undoBusy) return;
    setUndoBusy(true);
    try {
      await undoState.undo();
      setUndoState(null);
    } catch (err) {
      setDeleteError(formatUserErrorMessage(err, 'Não foi possível desfazer a ação.'));
    } finally {
      setUndoBusy(false);
    }
  };

  const handleInlineCategoryChange = async (tx: Transaction, nextCatId: string) => {
    const nextCat = categories.find((c) => c.id === nextCatId && c.type === tx.type);
    if (!nextCat || nextCat.id === tx.categoryId) return;
    setDeleteError(null);
    const prevSnapshot = { ...tx };
    try {
      await updateTransaction(uid, tx.id, {
        description: tx.description,
        amountCents: tx.amountCents,
        type: tx.type,
        categoryId: nextCat.id,
        categoryName: nextCat.name,
        date: tx.date,
        notes: tx.notes,
        cardId: tx.cardId,
        cardName: tx.cardName,
        walletId: tx.walletId,
        walletName: tx.walletName,
        isTransfer: tx.isTransfer,
        isBoleto: tx.isBoleto,
        boletoPaid: tx.boletoPaid,
        spendingGroup: tx.spendingGroup,
      });
      showUndo(`Categoria de "${tx.description}" alterada para ${nextCat.name}.`, async () => {
        await updateTransaction(uid, prevSnapshot.id, {
          description: prevSnapshot.description,
          amountCents: prevSnapshot.amountCents,
          type: prevSnapshot.type,
          categoryId: prevSnapshot.categoryId,
          categoryName: prevSnapshot.categoryName,
          date: prevSnapshot.date,
          notes: prevSnapshot.notes,
          cardId: prevSnapshot.cardId,
          cardName: prevSnapshot.cardName,
          walletId: prevSnapshot.walletId,
          walletName: prevSnapshot.walletName,
          isTransfer: prevSnapshot.isTransfer,
          isBoleto: prevSnapshot.isBoleto,
          boletoPaid: prevSnapshot.boletoPaid,
          spendingGroup: prevSnapshot.spendingGroup,
        });
      });

      const cleanPattern = tx.description
        .replace(/\(\d+\/\d+\)/g, '')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .join(' ')
        .toLowerCase()
        .slice(0, 40);
      const alreadyHasRule = categoryRules.some(
        (r) => r.type === tx.type && r.pattern.trim().toLowerCase() === cleanPattern
      );
      if (cleanPattern.length >= 3 && !alreadyHasRule) {
        setRuleSuggestion({
          pattern: cleanPattern,
          type: tx.type,
          categoryId: nextCat.id,
          categoryName: nextCat.name,
        });
      }
    } catch (err) {
      setDeleteError(formatUserErrorMessage(err, 'Não foi possível atualizar a categoria.'));
    }
  };

  const handleInlineGroupChange = async (
    tx: Transaction,
    nextGroup: SpendingGroupPreference
  ) => {
    const prevGroup: SpendingGroupPreference = tx.spendingGroup || 'auto';
    if (prevGroup === nextGroup) return;
    setDeleteError(null);
    try {
      await updateTransactionsSpendingGroupBatch(uid, [tx.id], nextGroup);
      const label =
        nextGroup === 'essencial'
          ? 'Essencial'
          : nextGroup === 'nao_essencial'
          ? 'Extra'
          : 'Automático';
      showUndo(`"${tx.description}" marcado como ${label}.`, async () => {
        await updateTransactionsSpendingGroupBatch(uid, [tx.id], prevGroup);
      });
    } catch (err) {
      setDeleteError(formatUserErrorMessage(err, 'Não foi possível atualizar o tipo de gasto.'));
    }
  };

  const handleAcceptRuleSuggestion = async () => {
    if (!ruleSuggestion || savingRuleSuggestion) return;
    setSavingRuleSuggestion(true);
    try {
      await upsertCategoryRule(uid, categoryRules, ruleSuggestion);
      setBulkAssignMsg(
        `Regra criada: "${ruleSuggestion.pattern}" agora será classificado como ${ruleSuggestion.categoryName}.`
      );
      setRuleSuggestion(null);
    } catch (err) {
      setDeleteError(formatUserErrorMessage(err, 'Não foi possível criar a regra automática.'));
    } finally {
      setSavingRuleSuggestion(false);
    }
  };

  const handleConfirmDelete = async (tx: Transaction, deleteSeries = false) => {
    setDeleting(true);
    setDeleteError(null);
    try {
      if (deleteSeries && tx.installmentGroupId) {
        const seriesItems = transactions.filter(
          (t) => t.installmentGroupId === tx.installmentGroupId
        );
        await deleteTransactionsBatch(
          uid,
          seriesItems.map((s) => s.id)
        );
        setConfirmDeleteId(null);
        showUndo(
          `${seriesItems.length} parcelas removidas.`,
          async () => {
            for (const s of seriesItems) {
              await createTransaction(uid, {
                description: s.description,
                amountCents: s.amountCents,
                type: s.type,
                categoryId: s.categoryId,
                categoryName: s.categoryName,
                date: s.date,
                notes: s.notes,
                cardId: s.cardId,
                cardName: s.cardName,
                installmentGroupId: s.installmentGroupId,
                installmentNumber: s.installmentNumber,
                installmentTotal: s.installmentTotal,
                isBoleto: s.isBoleto,
                boletoPaid: s.boletoPaid,
                spendingGroup: s.spendingGroup,
              });
            }
          }
        );
      } else {
        await deleteTransaction(uid, tx.id);
        setConfirmDeleteId(null);
        showUndo(`"${tx.description}" removido.`, async () => {
          await createTransaction(uid, {
            description: tx.description,
            amountCents: tx.amountCents,
            type: tx.type,
            categoryId: tx.categoryId,
            categoryName: tx.categoryName,
            date: tx.date,
            notes: tx.notes,
            cardId: tx.cardId,
            cardName: tx.cardName,
            walletId: tx.walletId,
            walletName: tx.walletName,
            isTransfer: tx.isTransfer,
            isBoleto: tx.isBoleto,
            boletoPaid: tx.boletoPaid,
            spendingGroup: tx.spendingGroup,
          });
        });
      }
    } catch (err) {
      const msg = formatUserErrorMessage(err, 'Não foi possível excluir a movimentação.');
      setDeleteError(msg);
      toast.error(msg);
    } finally {
      setDeleting(false);
    }
  };

  const handleRequestDelete = async (tx: Transaction) => {
    if (tx.installmentGroupId) {
      setConfirmDeleteId(tx.id);
      return;
    }
    const ok = await confirm({
      title: 'Excluir movimentação',
      message: `Deseja remover "${tx.description}" (${formatCurrencyBRL(tx.amountCents)})?`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    await handleConfirmDelete(tx, false);
  };

  const handleFilesAdded = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    setImporterOpen(true);

    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setUploadError(`Você pode enviar no máximo ${MAX_ATTACHMENTS} arquivos por vez.`);
      return;
    }

    const incomingFiles = Array.from(fileList);
    if (incomingFiles.length > remainingSlots) {
      setUploadError(
        `Limite de ${MAX_ATTACHMENTS} arquivos: apenas os ${remainingSlots} primeiros arquivos adicionais foram carregados.`
      );
    }

    const processed: AssistantAttachment[] = [];
    for (const f of incomingFiles.slice(0, remainingSlots)) {
      try {
        const item = await processSelectedFile(f);
        processed.push(item);
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Erro ao ler um dos arquivos.');
      }
    }

    if (processed.length > 0) {
      setAttachments((prev) => [...prev, ...processed]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAnalyzeFiles = async () => {
    if (attachments.length === 0 || analyzing) return;

    setUploadError(null);
    setUploadSummary(null);
    setSaveSuccessMsg(null);
    setAnalyzing(true);

    try {
      const idToken = await user.getIdToken();
      const batches = splitAttachmentsIntoBatches(attachments);
      const isBoletoDefault = defaultCardId === '__boleto__';
      const selectedDefaultCard =
        !isBoletoDefault && defaultCardId ? cards.find((c) => c.id === defaultCardId) : undefined;

      const allExtracted: SuggestedTransaction[] = [];
      const summaries: string[] = [];

      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        const batch = batches[bIdx];
        if (batches.length > 1) {
          setBatchProgress(`Analisando lote ${bIdx + 1} de ${batches.length}...`);
        } else {
          setBatchProgress(`Analisando ${attachments.length} ${attachments.length === 1 ? 'arquivo' : 'arquivos'}...`);
        }

        const promptQuestion = [
          uploadHint.trim(),
          selectedDefaultCard
            ? `Se forem compras no cartão e não houver outro cartão especificado, vincule ao cartão "${selectedDefaultCard.name}" (cardId: "${selectedDefaultCard.id}").`
            : isBoletoDefault
            ? 'Trate as despesas extraídas como boletos/guias de pagamento (isBoleto: true, cardId: "").'
            : '',
          'Extraia todas as receitas e despesas encontradas nos arquivos anexados.',
        ]
          .filter(Boolean)
          .join(' ');

        const res = await fetch('/api/assistant', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            mode: 'personal',
            question: promptQuestion,
            financialContext: {
              origem: 'aba_movimentacoes',
              totalMovimentacoes: transactions.length,
            },
            categories: categories.map((c) => ({ id: c.id, name: c.name, type: c.type })),
            cards: cards.map((card) => ({
              id: card.id,
              name: card.name,
              lastDigits: card.lastDigits,
            })),
            attachments: batch.map((a) => ({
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
                'Um dos arquivos enviados excedeu o limite do servidor. Tente comprimir ou dividir o PDF.'
              );
            }
            if (res.status === 502 || res.status === 503 || res.status === 504) {
              throw new Error(
                `O servidor demorou para responder ou reiniciou durante a análise (HTTP ${res.status}). Tente enviar menos arquivos por lote.`
              );
            }
            if (res.status === 404 || rawResponseText.trimStart().startsWith('<')) {
              throw new Error(`Rota /api/assistant indisponível (HTTP ${res.status}).`);
            }
            throw new Error(`Resposta inesperada do servidor (HTTP ${res.status}).`);
          }
        }

        if (!res.ok) {
          throw new Error(data.error || 'Erro ao analisar os arquivos enviados.');
        }

        try {
          await incrementAiDailyUsage(uid, profile);
        } catch (quotaErr) {
          console.warn('Falha não crítica ao registrar uso diário:', quotaErr);
        }

        if (data.reply) {
          summaries.push(data.reply);
        }

        if (Array.isArray(data.suggestedTransactions)) {
          data.suggestedTransactions.forEach((item, idx) => {
            const cardObj =
              item.type === 'expense'
                ? cards.find((c) => c.id === item.cardId) || selectedDefaultCard
                : undefined;

            allExtracted.push({
              ...item,
              cardId: cardObj?.id || '',
              cardName: cardObj?.name || '',
              isBoleto:
                item.type === 'expense' && !cardObj
                  ? Boolean(isBoletoDefault || item.isBoleto)
                  : false,
              localId: `tx_sug_${Date.now()}_${bIdx}_${idx}`,
              selected: true,
              saved: false,
            });
          });
        }
      }

      const ruledItems = applyCategoryRulesToSuggestions(
        allExtracted,
        categoryRules,
        cards,
        categories
      );

      if (ruledItems.length > 0) {
        const drafts: Record<string, string> = {};
        ruledItems.forEach((m) => {
          drafts[m.localId] = formatCentsForInput(m.amountCents);
        });
        setAmountDrafts(drafts);
        setSuggestedItems(ruledItems);
      } else {
        setSuggestedItems([]);
      }

      setUploadSummary(
        summaries.length > 0
          ? summaries.join('\n\n')
          : ruledItems.length > 0
          ? `${ruledItems.length} lançamento(s) identificado(s) nos arquivos.`
          : 'Nenhum lançamento financeiro foi identificado nos arquivos enviados.'
      );
      setAttachments([]);
    } catch (err) {
      setUploadError(
        formatUserErrorMessage(err, 'Não foi possível analisar os arquivos.')
      );
    } finally {
      setAnalyzing(false);
      setBatchProgress(null);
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
            updated.isBoleto = false;
          }
        }
        return updated;
      })
    );
  };

  const handleSaveSelectedSuggestions = async () => {
    const pendingToSave = suggestedItems.filter((item) => item.selected && !item.saved);
    if (pendingToSave.length === 0 || savingBatch) return;

    setUploadError(null);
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

        await createTransaction(uid, {
          description: item.description.trim(),
          amountCents: parsedCents,
          type: item.type,
          categoryId: cat.id,
          categoryName: cat.name,
          date: /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : today,
          notes: item.notes,
          cardId: matchedCard?.id || '',
          cardName: matchedCard?.name || '',
          isBoleto: item.type === 'expense' && !matchedCard && Boolean(item.isBoleto),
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
        } ao extrato com sucesso.`
      );
    } catch (err) {
      if (savedIds.size > 0) {
        setSuggestedItems((prev) =>
          prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
        );
      }
      setUploadError(
        formatUserErrorMessage(err, 'Erro ao salvar os lançamentos selecionados.')
      );
    } finally {
      setSavingBatch(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Movimentações</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Consulte, filtre ou envie até {MAX_ATTACHMENTS} arquivos (PDF, fotos, Excel/CSV) para
            lançar automaticamente
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subView === 'ledger' && transactions.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setBulkDeleteMsg(null);
                setConfirmDeleteAllOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                confirmDeleteAllOpen
                  ? 'border-red-500 bg-red-600/20 text-red-200'
                  : 'border-red-500/40 bg-red-950/20 hover:bg-red-950/40 text-red-300'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remover tudo
            </button>
          )}
          {subView === 'ledger' && (
            <>
              <button
                type="button"
                onClick={() => setBankImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-500/35 bg-[#111827] hover:bg-emerald-950/30 text-xs font-medium text-emerald-300 transition-colors whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Importar OFX/CSV
              </button>
              <button
                type="button"
                onClick={() => setImporterOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                  importerOpen || attachments.length > 0
                    ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                    : 'border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Enviar arquivos{attachments.length > 0 ? ` (${attachments.length}/${MAX_ATTACHMENTS})` : ''}
              </button>
            </>
          )}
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

      {/* Sub-navigation: Extrato vs Recorrentes */}
      <div className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
        <button
          type="button"
          onClick={() => setSubView('ledger')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            subView === 'ledger'
              ? 'bg-slate-800 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Lançamentos ({transactions.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('recurring')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            subView === 'recurring'
              ? 'bg-slate-800 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Repeat className="w-3.5 h-3.5" />
          Recorrentes ({recurringTransactions.length})
          {pendingRecurringCount > 0 && (
            <span className="text-amber-400 font-mono-tabular">
              · {pendingRecurringCount} pendente{pendingRecurringCount > 1 ? 's' : ''}
            </span>
          )}
        </button>
      </div>

      {subView === 'recurring' ? (
        <RecurringTransactionsPanel
          uid={uid}
          recurringTransactions={recurringTransactions}
          categories={categories}
          cards={cards}
          wallets={wallets}
        />
      ) : (
        <>

      {/* Multi-file Importer Panel (up to 10 files) */}
      {(importerOpen || attachments.length > 0 || suggestedItems.length > 0) && (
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
          className={`bg-[#111827] border rounded-xl p-5 space-y-4 transition-colors ${
            dragging ? 'border-blue-500 bg-blue-950/15' : 'border-slate-800/90'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Importar movimentações por arquivo ({attachments.length}/{MAX_ATTACHMENTS})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Arraste ou selecione até {MAX_ATTACHMENTS} arquivos: faturas/extratos PDF, fotos de
                comprovantes Pix/notas fiscais ou planilhas Excel e CSV.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImporterOpen(false)}
              className="self-start sm:self-auto text-xs text-slate-400 hover:text-slate-200 px-2 py-1"
            >
              Ocultar painel
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,image/*,.csv,.txt,.ofx,.xlsx,.xls"
            onChange={(e) => handleFilesAdded(e.target.files)}
            className="hidden"
          />

          <div
            onClick={() => {
              if (!analyzing && attachments.length < MAX_ATTACHMENTS) {
                fileInputRef.current?.click();
              }
            }}
            className={`border border-dashed rounded-xl p-5 text-center transition-colors ${
              attachments.length >= MAX_ATTACHMENTS
                ? 'border-slate-800 bg-[#0B1120]/40 cursor-default'
                : 'border-slate-700 hover:border-blue-500/60 bg-[#0B1120]/70 cursor-pointer'
            }`}
          >
            <div className="flex flex-col items-center gap-2">
              <div className="w-10 h-10 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <Paperclip className="w-5 h-5" />
              </div>
              <p className="text-xs font-medium text-slate-200">
                {attachments.length >= MAX_ATTACHMENTS
                  ? `Limite de ${MAX_ATTACHMENTS} arquivos atingido`
                  : `Clique para escolher arquivos ou arraste para cá (${
                      MAX_ATTACHMENTS - attachments.length
                    } disponíveis)`}
              </p>
              <p className="text-[11px] text-slate-500">
                PDF, JPG, PNG, WEBP, XLSX, XLS, CSV e OFX · envio em lote automático
              </p>
            </div>
          </div>

          {attachments.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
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
                    <span className="truncate max-w-[180px]">{att.name}</span>
                    <span className="text-[11px] text-slate-500 font-mono-tabular">
                      {formatBytes(att.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      className="text-slate-400 hover:text-red-400 disabled:opacity-40"
                      aria-label={`Remover ${att.name}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <div className="md:col-span-6">
                  <input
                    type="text"
                    value={uploadHint}
                    onChange={(e) => setUploadHint(e.target.value)}
                    disabled={analyzing}
                    maxLength={250}
                    placeholder="Opcional: instrução (ex.: tudo na categoria Mercado ou lançar na fatura)..."
                    className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
                  />
                </div>

                <div className="md:col-span-3">
                  <select
                    aria-label="Destino padrão para despesas extraídas"
                    value={defaultCardId}
                    disabled={analyzing}
                    onChange={(e) => setDefaultCardId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                  >
                    <option value="">Destino automático (Conta / IA)</option>
                    <option value="__boleto__">Boletos (aba Faturas)</option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        Cartão: {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => setAttachments([])}
                    className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-40 text-xs text-slate-300"
                  >
                    Limpar
                  </button>
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={handleAnalyzeFiles}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {analyzing ? batchProgress || 'Analisando...' : 'Extrair lançamentos'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {uploadError && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {uploadError}
            </div>
          )}

          {uploadSummary && (
            <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-300 whitespace-pre-wrap">
              {uploadSummary}
            </div>
          )}

          <SuggestedTransactionsPanel
            uid={uid}
            items={suggestedItems}
            amountDrafts={amountDrafts}
            categories={categories}
            cards={cards}
            existingTransactions={transactions}
            categoryRules={categoryRules}
            savingBatch={savingBatch}
            saveSuccessMsg={saveSuccessMsg}
            onUpdateItem={handleUpdateSuggestion}
            onChangeAmountDraft={(localId, value) =>
              setAmountDrafts((prev) => ({ ...prev, [localId]: value }))
            }
            onApplyCardBatch={(chosenId) => {
              if (!chosenId) return;
              if (chosenId === '__boleto__') {
                setSuggestedItems((prev) =>
                  prev.map((item) =>
                    !item.saved && item.type === 'expense'
                      ? { ...item, cardId: '', cardName: '', isBoleto: true }
                      : item
                  )
                );
                return;
              }
              if (chosenId === '__none__') {
                setSuggestedItems((prev) =>
                  prev.map((item) =>
                    !item.saved && item.type === 'expense'
                      ? { ...item, cardId: '', cardName: '', isBoleto: false }
                      : item
                  )
                );
                return;
              }
              const chosen = cards.find((c) => c.id === chosenId);
              setSuggestedItems((prev) =>
                prev.map((item) =>
                  !item.saved && item.type === 'expense'
                    ? {
                        ...item,
                        cardId: chosen?.id || '',
                        cardName: chosen?.name || '',
                        isBoleto: false,
                      }
                    : item
                )
              );
            }}
            onSaveSelected={handleSaveSelectedSuggestions}
            onClose={() => {
              setSuggestedItems([]);
              setSaveSuccessMsg(null);
            }}
            onNavigateTab={onNavigateTab}
          />
        </div>
      )}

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

          <div className="md:col-span-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setSavingPresetOpen((v) => !v)}
              title="Salvar filtros atuais como favorito"
              aria-label="Salvar filtro favorito"
              className="p-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setTypeFilter('all');
                setCategoryFilter('all');
                setCardFilter('all');
                setWalletFilter('all');
                setTagFilter('all');
                setStartDate('');
                setEndDate('');
              }}
              className="text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap"
            >
              Limpar
            </button>
          </div>
        </div>

        {(savingPresetOpen || savedPresets.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
            {savingPresetOpen && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={presetNameDraft}
                  onChange={(e) => setPresetNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveCurrentPreset();
                    }
                  }}
                  placeholder="Nome do filtro (ex.: Viagem)"
                  className="px-2.5 py-1 rounded-md bg-[#0B1120] border border-slate-700 text-xs text-slate-100 w-44"
                />
                <button
                  type="button"
                  onClick={handleSaveCurrentPreset}
                  className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-xs text-white cursor-pointer"
                >
                  Salvar
                </button>
              </div>
            )}
            {savedPresets.map((preset) => (
              <div
                key={preset.id}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#0B1120] px-2 py-1 text-[11px] text-slate-200"
              >
                <button
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className="hover:text-blue-300 cursor-pointer"
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  onClick={() => savePresetsList(savedPresets.filter((p) => p.id !== preset.id))}
                  className="text-slate-500 hover:text-red-300 cursor-pointer"
                  aria-label={`Excluir filtro ${preset.name}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2.5">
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

            <select
              aria-label="Filtrar por fatura, cartão ou boleto"
              value={cardFilter}
              onChange={(e) => setCardFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
            >
              <option value="all">Todas as formas</option>
              <option value="boletos">Boletos (aba Faturas)</option>
              <option value="none">Sem vínculo (Conta / Pix)</option>
              {cards.map((card) => (
                <option key={card.id} value={card.id}>
                  Cartão: {card.name}
                </option>
              ))}
            </select>

            {wallets.length > 0 && (
              <select
                aria-label="Filtrar por banco"
                value={walletFilter}
                onChange={(e) => setWalletFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
              >
                <option value="all">Todos os bancos</option>
                <option value="none">Sem banco</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    Banco: {w.name}
                  </option>
                ))}
              </select>
            )}

            {allTags.length > 0 && (
              <select
                aria-label="Filtrar por tag"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
              >
                <option value="all">Todas as tags</option>
                {allTags.map((tg) => (
                  <option key={tg} value={tg}>
                    #{tg}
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

      {confirmDeleteAllOpen && transactions.length > 0 && (
        <div className="bg-red-950/30 border border-red-500/40 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-red-200">
              Confirmar remoção em massa de movimentações
            </p>
            <p className="text-xs text-red-300/80">
              Essa ação apaga permanentemente os lançamentos escolhidos e não pode ser desfeita.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {filtered.length > 0 && filtered.length < transactions.length && (
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={handleDeleteFilteredTransactions}
                className="px-3.5 py-2 rounded-lg border border-red-500/60 hover:bg-red-900/40 disabled:opacity-50 text-xs font-medium text-red-200 whitespace-nowrap"
              >
                {bulkDeleting ? 'Removendo...' : `Excluir filtrados (${filtered.length})`}
              </button>
            )}
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={handleDeleteAllTransactions}
              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
            >
              {bulkDeleting
                ? 'Removendo tudo...'
                : `Confirmar exclusão de tudo (${transactions.length})`}
            </button>
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={() => setConfirmDeleteAllOpen(false)}
              className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {deleteError && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {deleteError}
        </div>
      )}

      {bulkDeleteMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{bulkDeleteMsg}</span>
        </div>
      )}

      {bulkAssignMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {bulkAssignMsg}
          </span>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('cards')}
              className="font-medium underline text-emerald-200 whitespace-nowrap"
            >
              Abrir aba Faturas
            </button>
          )}
        </div>
      )}

      {ruleSuggestion && (
        <div className="p-3.5 rounded-lg bg-blue-950/35 border border-blue-500/40 text-xs text-blue-100 flex flex-wrap items-center justify-between gap-3">
          <span>
            Quer criar uma regra automática? Sempre usar{' '}
            <strong>{ruleSuggestion.categoryName}</strong> quando aparecer{' '}
            <strong>"{ruleSuggestion.pattern}"</strong>?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingRuleSuggestion}
              onClick={handleAcceptRuleSuggestion}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 font-medium text-white cursor-pointer"
            >
              {savingRuleSuggestion ? 'Salvando...' : 'Sim, criar regra'}
            </button>
            <button
              type="button"
              onClick={() => setRuleSuggestion(null)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 cursor-pointer"
            >
              Agora não
            </button>
          </div>
        </div>
      )}

      {undoState && (
        <div className="p-3 rounded-lg bg-[#111827] border border-slate-700 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-3">
          <span>{undoState.message}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={undoBusy}
              onClick={handleTriggerUndo}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 font-medium cursor-pointer disabled:opacity-50"
            >
              <Undo2 className="w-3.5 h-3.5" />
              {undoBusy ? 'Desfazendo...' : 'Desfazer'}
            </button>
            <button
              type="button"
              onClick={() => setUndoState(null)}
              className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              aria-label="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Bulk Selection Bar: Delete Selected & Assign Card / Boleto */}
      {selectedFilteredIds.length > 0 && (
        <div className="bg-[#111827] border border-blue-500/40 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-200">
            <CreditCardIcon className="w-4 h-4 text-blue-400 shrink-0" />
            <span>
              <strong>{selectedFilteredIds.length}</strong>{' '}
              {selectedFilteredIds.length === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bulk Category */}
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Selecionar nova categoria em lote"
                value={bulkCategoryId}
                onChange={(e) => setBulkCategoryId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs text-slate-100"
              >
                <option value="">Alterar categoria...</option>
                <optgroup label="Despesas">
                  {categories
                    .filter((c) => c.type === 'expense')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
                <optgroup label="Receitas">
                  {categories
                    .filter((c) => c.type === 'income')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
              </select>
              <button
                type="button"
                disabled={!bulkCategoryId || assigningCard || bulkDeleting}
                onClick={handleBulkAssignCategory}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
              >
                Aplicar
              </button>
            </div>

            {selectedExpenseIds.length > 0 && (
              <>
                {/* Bulk Essencial / Extra */}
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Classificar despesas como Essencial ou Extra"
                    value={bulkSpendingGroup}
                    onChange={(e) =>
                      setBulkSpendingGroup(e.target.value as '' | SpendingGroupPreference)
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs text-slate-100"
                  >
                    <option value="">Essencial / Extra...</option>
                    <option value="essencial">Essencial</option>
                    <option value="nao_essencial">Extra (cortável)</option>
                    <option value="auto">Automático</option>
                  </select>
                  <button
                    type="button"
                    disabled={!bulkSpendingGroup || assigningCard || bulkDeleting}
                    onClick={handleBulkAssignSpendingGroup}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    Classificar
                  </button>
                </div>

                {/* Bulk Faturas destination */}
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Selecionar destino em Faturas"
                    value={bulkCardId}
                    onChange={(e) => setBulkCardId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs text-slate-100"
                  >
                    <option value="">Enviar para Faturas...</option>
                    <option value="__boleto__">Boletos (aba Faturas)</option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        Cartão: {c.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!bulkCardId || assigningCard || bulkDeleting}
                    onClick={handleBulkAssignCard}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    {assigningCard ? 'Salvando...' : `Enviar (${selectedExpenseIds.length})`}
                  </button>
                </div>
              </>
            )}

            {confirmDeleteSelected ? (
              <>
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={handleBulkDeleteSelected}
                  className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
                >
                  {bulkDeleting
                    ? 'Excluindo...'
                    : `Confirmar exclusão (${selectedFilteredIds.length})`}
                </button>
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => setConfirmDeleteSelected(false)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300"
                >
                  Voltar
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setConfirmDeleteSelected(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/40 bg-red-950/20 hover:bg-red-950/40 text-xs font-medium text-red-300 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Excluir selecionados ({selectedFilteredIds.length})
              </button>
            )}

            <button
              type="button"
              disabled={bulkDeleting}
              onClick={() => {
                setSelectedTxIds(new Set());
                setConfirmDeleteSelected(false);
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300"
            >
              Limpar seleção
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm text-slate-300">Nenhuma movimentação encontrada.</p>
            <p className="text-xs text-slate-500">
              Ajuste os filtros acima, cadastre um lançamento ou envie até {MAX_ATTACHMENTS}{' '}
              arquivos para extrair automaticamente.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 pl-5 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={
                        filtered.length > 0 && selectedFilteredIds.length === filtered.length
                      }
                      onChange={handleSelectAllFiltered}
                      disabled={filtered.length === 0}
                      aria-label="Selecionar todas as movimentações filtradas"
                      className="rounded border-slate-700 bg-[#0B1120] text-blue-600"
                    />
                  </th>
                  <th className="py-3 px-5 font-medium">Data</th>
                  <th className="py-3 px-4 font-medium">Descrição</th>
                  <th className="py-3 px-4 font-medium">Categoria</th>
                  <th className="py-3 px-4 font-medium text-right">Valor</th>
                  <th className="py-3 px-5 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {paginatedRows.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 pl-5 pr-2">
                      <input
                        type="checkbox"
                        checked={selectedTxIds.has(tx.id)}
                        onChange={() => handleToggleSelectTx(tx.id)}
                        aria-label={`Selecionar ${tx.description}`}
                        className="rounded border-slate-700 bg-[#0B1120] text-blue-600"
                      />
                    </td>
                    <td className="py-3 px-5 font-mono-tabular text-xs text-slate-400 whitespace-nowrap">
                      {formatDateBR(tx.date)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-200 flex items-center gap-1.5 flex-wrap">
                        <span>{tx.description}</span>
                        {tx.hasReceipt && (
                          <button
                            type="button"
                            onClick={() => void handleOpenReceiptPreview(tx)}
                            className="p-0.5 rounded text-blue-400 hover:text-blue-300 hover:bg-blue-950/50 cursor-pointer shrink-0"
                            title="Visualizar comprovante"
                            aria-label="Visualizar comprovante"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {tx.isInvoicePayment && (
                          <span className="text-[11px] text-emerald-400 font-normal">
                            (Conciliação de fatura)
                          </span>
                        )}
                        {tx.isTransfer && (
                          <span className="text-[11px] text-sky-400 font-normal">
                            (Transferência interna)
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                        {tx.cardId
                          ? cardNameMap.get(tx.cardId) || tx.cardName || 'Cartão'
                          : isBoletoTransaction(tx)
                          ? `Boleto (${tx.boletoPaid ? 'Pago' : 'Em aberto'})`
                          : tx.walletName
                          ? `Banco: ${tx.walletName}`
                          : 'Conta / Pix'}
                        {tx.originalCurrency && tx.originalCurrency !== 'BRL' && tx.originalAmountCents
                          ? ` · Original: ${tx.originalCurrency} ${(tx.originalAmountCents / 100).toFixed(2).replace('.', ',')}`
                          : ''}
                        {tx.notes ? ` · ${tx.notes}` : ''}
                      </p>
                      {Array.isArray(tx.tags) && tx.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {tx.tags.map((tg) => (
                            <button
                              key={tg}
                              type="button"
                              onClick={() => setTagFilter(tg)}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 hover:bg-slate-700 text-blue-300 cursor-pointer"
                            >
                              #{tg}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                      {tx.isInvoicePayment || tx.isTransfer ? (
                        <span>{tx.isInvoicePayment ? 'Conciliação' : 'Transferência'}</span>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                          <select
                            aria-label={`Categoria de ${tx.description}`}
                            value={tx.categoryId}
                            onChange={(e) => handleInlineCategoryChange(tx, e.target.value)}
                            className="px-2 py-1 rounded-md bg-[#0B1120] border border-slate-800 hover:border-slate-600 focus:border-blue-500 text-xs text-slate-200 max-w-[150px]"
                          >
                            {categories
                              .filter((c) => c.type === tx.type)
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                          </select>
                          {tx.type === 'expense' && (
                            <select
                              aria-label={`Tipo de gasto de ${tx.description}`}
                              value={tx.spendingGroup || 'auto'}
                              onChange={(e) =>
                                handleInlineGroupChange(
                                  tx,
                                  e.target.value as SpendingGroupPreference
                                )
                              }
                              className="px-2 py-1 rounded-md bg-[#0B1120] border border-slate-800 hover:border-slate-600 focus:border-blue-500 text-[11px] text-slate-300"
                            >
                              <option value="auto">Auto</option>
                              <option value="essencial">Essencial</option>
                              <option value="nao_essencial">Extra</option>
                            </select>
                          )}
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono-tabular text-right font-medium whitespace-nowrap ${
                        tx.isInvoicePayment || tx.isTransfer
                          ? 'text-slate-400'
                          : tx.type === 'income'
                          ? 'text-emerald-400'
                          : 'text-red-400'
                      }`}
                    >
                      {tx.isInvoicePayment || tx.isTransfer ? '' : tx.type === 'income' ? '+ ' : '- '}
                      {formatCurrencyBRL(tx.amountCents)}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      {confirmDeleteId === tx.id ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => handleConfirmDelete(tx, false)}
                            className="text-xs font-medium text-red-400 hover:text-red-300 cursor-pointer"
                          >
                            {tx.installmentGroupId ? 'Só esta' : 'Confirmar'}
                          </button>
                          {tx.installmentGroupId && (
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => handleConfirmDelete(tx, true)}
                              className="text-xs font-medium text-red-300 underline hover:text-red-200 cursor-pointer"
                            >
                              Série ({tx.installmentTotal || 'todas'})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 cursor-pointer"
                            aria-label="Editar movimentação"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRequestDelete(tx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 cursor-pointer"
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
        {filtered.length > 0 && (
          <div className="px-5 py-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <div className="flex items-center gap-2 font-mono-tabular">
              <span>
                Mostrando {(safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, filtered.length)} de {filtered.length}
              </span>
              <select
                aria-label="Itens por página"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="px-2 py-1 rounded-md bg-[#0B1120] border border-slate-800 text-xs text-slate-200"
              >
                <option value={50}>50 / pág</option>
                <option value={100}>100 / pág</option>
                <option value={200}>200 / pág</option>
              </select>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-md border border-slate-700 hover:bg-slate-800 disabled:opacity-40 text-slate-200 cursor-pointer"
                >
                  Anterior
                </button>
                <span className="font-mono-tabular text-slate-300">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-md border border-slate-700 hover:bg-slate-800 disabled:opacity-40 text-slate-200 cursor-pointer"
                >
                  Próxima
                </button>
              </div>
            )}
          </div>
        )}
        {transactions.length >= 500 && hasMoreHistory && (
          <div className="p-4 border-t border-slate-800/80 text-center">
            <button
              type="button"
              disabled={loadingMoreHistory}
              onClick={() => void handleLoadMoreHistory()}
              className="px-4 py-2 rounded-lg border border-slate-700 bg-[#0B1120] hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 cursor-pointer"
            >
              {loadingMoreHistory
                ? 'Carregando lançamentos antigos...'
                : `Carregar mais histórico (exibindo ${activeTransactions.length})`}
            </button>
          </div>
        )}
      </div>
        </>
      )}

      {/* Quick Receipt Lightbox */}
      {previewTx && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewTx(null)}
        >
          <div
            className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-100 truncate">
                  {previewTx.description}
                </h3>
                <p className="text-xs text-slate-400 font-mono-tabular">
                  {formatDateBR(previewTx.date)} · {formatCurrencyBRL(previewTx.amountCents)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTx(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                aria-label="Fechar comprovante"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {previewLoading ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Carregando comprovante...
              </div>
            ) : previewReceipt ? (
              <div className="space-y-2">
                <img
                  src={previewReceipt.dataUrl}
                  alt={previewReceipt.fileName}
                  className="w-full max-h-[65vh] object-contain rounded-lg border border-slate-800 bg-[#0B1120]"
                />
                <p className="text-[11px] text-slate-400 truncate">{previewReceipt.fileName}</p>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">
                Nenhum comprovante encontrado para este lançamento.
              </div>
            )}
          </div>
        </div>
      )}

      <BankImportModal
        uid={uid}
        isOpen={bankImportOpen}
        onClose={() => setBankImportOpen(false)}
        wallets={wallets}
        categories={categories}
        cards={cards}
        categoryRules={categoryRules}
        existingTransactions={activeTransactions}
      />
    </div>
  );
}
