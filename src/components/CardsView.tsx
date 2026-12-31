import React, { useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Link2,
  Paperclip,
  Pencil,
  Plus,
  Receipt,
  Repeat,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useConfirm, useToast } from './AppFeedback';
import { SuggestedTransactionsPanel } from './SuggestedTransactionsPanel';
import { CardReceiptLightbox } from './cards/CardReceiptLightbox';
import { InvoiceReconciliationModal } from './cards/InvoiceReconciliationModal';
import { SubscriptionsPanel } from './cards/SubscriptionsPanel';
import { FutureCommitmentsPanel } from './FutureCommitmentsPanel';
import { computeFutureBillCalendar } from '../lib/financialInsights';
import {
  applyCategoryRulesToSuggestions,
  isBoletoTransaction,
} from '../lib/importIntelligence';
import { diffDaysISO, getBoletoDueStatus } from '../lib/analytics';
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
  getFullMonthLabel,
  getMonthLabel,
  getTodaySaoPauloISO,
  MONTH_NAMES_PT,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  assignBoletoToTransactions,
  assignCardToTransactions,
  createCard,
  createInvoicePaymentsBatch,
  createTransaction,
  deleteCard,
  deleteTransaction,
  deleteTransactionsBatch,
  incrementAiDailyUsage,
  setTransactionsBoletoPaidBatch,
  updateCard,
} from '../services/firestoreService';
import {
  AssistantAttachment,
  Category,
  CategoryRule,
  CreditCard,
  RecurringTransaction,
  SuggestedCard,
  SuggestedTransaction,
  Transaction,
  TransactionType,
  UserProfile,
} from '../types/finance';

interface CardsViewProps {
  uid: string;
  user: User;
  profile: UserProfile | null;
  cards: CreditCard[];
  transactions: Transaction[];
  categories: Category[];
  categoryRules?: CategoryRule[];
  recurringTransactions?: RecurringTransaction[];
  selectedMonth: number;
  selectedYear: number;
  onChangeMonth: (month: number) => void;
  onChangeYear: (year: number) => void;
  onOpenNewTransaction: (defaultType?: TransactionType, defaultCardId?: string) => void;
  onEditTransaction: (tx: Transaction) => void;
}

const CARD_BRANDS = ['Mastercard', 'Visa', 'Elo', 'Amex', 'Hipercard', 'Outro'];

const CARD_COLOR_PRESETS = [
  '#7C3AED', // Roxo
  '#2563EB', // Azul
  '#F97316', // Laranja
  '#059669', // Verde
  '#DC2626', // Vermelho
  '#0EA5E9', // Ciano
  '#D97706', // Âmbar
  '#334155', // Grafite
];

function inferCardColorFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes('nubank') || lower.includes('roxo')) return '#7C3AED';
  if (lower.includes('inter') || lower.includes('itaú') || lower.includes('itau')) return '#F97316';
  if (lower.includes('santander') || lower.includes('bradesco')) return '#DC2626';
  if (lower.includes('caixa') || lower.includes('banco do brasil') || /\bbb\b/.test(lower))
    return '#2563EB';
  if (lower.includes('sicredi') || lower.includes('sicoob') || lower.includes('picpay'))
    return '#059669';
  if (lower.includes('mercado') || lower.includes('azul')) return '#0EA5E9';
  if (lower.includes('c6') || lower.includes('xp') || lower.includes('btg') || lower.includes('black'))
    return '#334155';
  return '#2563EB';
}

const BOLETOS_TAB_ID = 'boletos';
const BOLETO_OPTION = '__boleto__';
const NEW_CARD_OPTION = '__new__';

export function CardsView({
  uid,
  user,
  profile,
  cards,
  transactions,
  categories,
  categoryRules = [],
  recurringTransactions = [],
  selectedMonth,
  selectedYear,
  onChangeMonth,
  onChangeYear,
  onOpenNewTransaction,
  onEditTransaction,
}: CardsViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [selectedCardId, setSelectedCardId] = useState<'all' | string>('all');
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [showSubscriptions, setShowSubscriptions] = useState(false);
  const [periodScope, setPeriodScope] = useState<'all' | 'month'>('all');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'overdue' | 'due_soon' | 'paid'>('all');

  // Card create/edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardName, setCardName] = useState('');
  const [lastDigits, setLastDigits] = useState('');
  const [brand, setBrand] = useState(CARD_BRANDS[0]);
  const [color, setColor] = useState(CARD_COLOR_PRESETS[0]);
  const [limitInput, setLimitInput] = useState('');
  const [closingDay, setClosingDay] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [savingCard, setSavingCard] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);

  // Card & transaction deletion states
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);
  const [deletingCard, setDeletingCard] = useState(false);
  const [confirmDeleteTxId, setConfirmDeleteTxId] = useState<string | null>(null);
  const [receiptPreviewTx, setReceiptPreviewTx] = useState<Transaction | null>(null);
  const [deletingTx, setDeletingTx] = useState(false);
  const [txActionError, setTxActionError] = useState<string | null>(null);
  const [reconcilingInvoice, setReconcilingInvoice] = useState(false);
  const [reconcilingCardId, setReconcilingCardId] = useState<string | null>(null);
  const [togglingBoletoId, setTogglingBoletoId] = useState<string | null>(null);
  const [invoicePaidMsg, setInvoicePaidMsg] = useState<string | null>(null);
  const [customPayOpen, setCustomPayOpen] = useState(false);
  const [customPayAmountInput, setCustomPayAmountInput] = useState('');

  // Import from Movimentações (e.g. expenses already extracted from PDFs)
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');
  const [linkSelectedIds, setLinkSelectedIds] = useState<Set<string>>(new Set());
  const [linkTargetCardId, setLinkTargetCardId] = useState('');
  const [linkingTx, setLinkingTx] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<string | null>(null);

  // Direct PDF/File Invoice Importer (up to 10 files) + Create Card from PDF
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [invoiceCardId, setInvoiceCardId] = useState('');
  const [analyzingInvoice, setAnalyzingInvoice] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceSummary, setInvoiceSummary] = useState<string | null>(null);
  const [suggestedItems, setSuggestedItems] = useState<SuggestedTransaction[]>([]);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [savingBatch, setSavingBatch] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [detectedCardName, setDetectedCardName] = useState('');
  const [detectedLastDigits, setDetectedLastDigits] = useState('');
  const [detectedBrand, setDetectedBrand] = useState(CARD_BRANDS[0]);
  const [detectedColor, setDetectedColor] = useState(CARD_COLOR_PRESETS[0]);
  const [detectedLimitInput, setDetectedLimitInput] = useState('');
  const [detectedClosingDay, setDetectedClosingDay] = useState('');
  const [detectedDueDay, setDetectedDueDay] = useState('');
  const [showDetectedCardBox, setShowDetectedCardBox] = useState(false);
  const [lastDetectedCardCandidate, setLastDetectedCardCandidate] = useState<SuggestedCard | null>(null);
  const [savingDetectedCard, setSavingDetectedCard] = useState(false);
  const [detectedCardSuccess, setDetectedCardSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const today = getTodaySaoPauloISO();
  const monthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  const availableYears = useMemo(() => {
    const years = new Set<number>([selectedYear, getCurrentMonthYearSaoPaulo().year]);
    for (const tx of transactions) {
      const y = Number(tx.date.slice(0, 4));
      if (Number.isFinite(y) && y > 2000) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [transactions, selectedYear]);

  const cardMap = useMemo(() => {
    const map = new Map<string, CreditCard>();
    for (const c of cards) map.set(c.id, c);
    return map;
  }, [cards]);

  const categoryColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.color);
    return map;
  }, [categories]);

  // All card transactions (expenses linked to existing cards, excluding invoice payments)
  const allCardExpenses = useMemo(
    () =>
      transactions.filter(
        (tx) =>
          !tx.isInvoicePayment &&
          tx.type === 'expense' &&
          Boolean(tx.cardId && cardMap.has(tx.cardId))
      ),
    [transactions, cardMap]
  );

  // All boleto expenses (explicitly flagged or matched by description/notes)
  const allBoletoExpenses = useMemo(
    () => transactions.filter((tx) => isBoletoTransaction(tx)),
    [transactions]
  );

  // Combined invoice items (cards + boletos) sorted most recent first
  const allInvoiceExpenses = useMemo(
    () =>
      [...allCardExpenses, ...allBoletoExpenses].sort((a, b) =>
        b.date.localeCompare(a.date)
      ),
    [allCardExpenses, allBoletoExpenses]
  );

  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
  const referenceMonthKey =
    periodScope === 'month'
      ? monthKey
      : currentMonthKey > monthKey
      ? currentMonthKey
      : monthKey;

  // Invoice payment reconciliations indexed by month and card
  const invoicePaymentsStats = useMemo(() => {
    const byCardAndMonth = new Map<string, number>();
    const upToRefByCard = new Map<string, number>();
    const allTimeByCard = new Map<string, number>();

    for (const tx of transactions) {
      if (!tx.isInvoicePayment || !tx.cardId) continue;
      const effMonth =
        tx.invoiceMonthKey && /^\d{4}-\d{2}$/.test(tx.invoiceMonthKey)
          ? tx.invoiceMonthKey
          : tx.date.slice(0, 7);

      const mKey = `${tx.cardId}|${effMonth}`;
      byCardAndMonth.set(mKey, (byCardAndMonth.get(mKey) ?? 0) + tx.amountCents);
      allTimeByCard.set(tx.cardId, (allTimeByCard.get(tx.cardId) ?? 0) + tx.amountCents);

      if (effMonth <= referenceMonthKey) {
        upToRefByCard.set(tx.cardId, (upToRefByCard.get(tx.cardId) ?? 0) + tx.amountCents);
      }
    }

    return { byCardAndMonth, upToRefByCard, allTimeByCard };
  }, [transactions, referenceMonthKey]);

  // Expenses currently in Movimentações without a card and not already classified as boletos
  const unlinkedExpenses = useMemo(
    () =>
      transactions.filter(
        (tx) =>
          !tx.isInvoicePayment &&
          tx.type === 'expense' &&
          !tx.cardId &&
          !isBoletoTransaction(tx)
      ),
    [transactions]
  );

  const filteredUnlinkedExpenses = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    if (!q) return unlinkedExpenses;
    return unlinkedExpenses.filter(
      (tx) =>
        tx.description.toLowerCase().includes(q) ||
        tx.categoryName.toLowerCase().includes(q) ||
        (tx.notes || '').toLowerCase().includes(q)
    );
  }, [unlinkedExpenses, linkSearch]);

  // Monthly, cumulative current open, future commitment & total spend per card
  const cardStats = useMemo(() => {
    const stats = new Map<
      string,
      {
        periodTotalCents: number;
        periodCount: number;
        monthTotalCents: number;
        monthPaidCents: number;
        upToRefTotalCents: number;
        upToRefPaidCents: number;
        futureTotalCents: number;
        allTimeTotalCents: number;
        allTimePaidCents: number;
        unpaidMonthCents: number;
        currentOpenCents: number;
        allTimeOpenCents: number;
        payableCents: number;
        allTimeCount: number;
      }
    >();

    for (const c of cards) {
      const monthPaidCents = invoicePaymentsStats.byCardAndMonth.get(`${c.id}|${monthKey}`) ?? 0;
      const upToRefPaidCents = invoicePaymentsStats.upToRefByCard.get(c.id) ?? 0;
      const allTimePaidCents = invoicePaymentsStats.allTimeByCard.get(c.id) ?? 0;

      stats.set(c.id, {
        periodTotalCents: 0,
        periodCount: 0,
        monthTotalCents: 0,
        monthPaidCents,
        upToRefTotalCents: 0,
        upToRefPaidCents,
        futureTotalCents: 0,
        allTimeTotalCents: 0,
        allTimePaidCents,
        unpaidMonthCents: 0,
        currentOpenCents: 0,
        allTimeOpenCents: 0,
        payableCents: 0,
        allTimeCount: 0,
      });
    }

    for (const tx of allCardExpenses) {
      if (!tx.cardId) continue;
      const entry = stats.get(tx.cardId);
      if (!entry) continue;
      const txMonthKey = tx.date.slice(0, 7);

      entry.allTimeCount += 1;
      entry.allTimeTotalCents += tx.amountCents;

      if (txMonthKey === monthKey) {
        entry.monthTotalCents += tx.amountCents;
      }
      if (txMonthKey <= referenceMonthKey) {
        entry.upToRefTotalCents += tx.amountCents;
      } else {
        entry.futureTotalCents += tx.amountCents;
      }
      if (periodScope === 'all' || txMonthKey === monthKey) {
        entry.periodTotalCents += tx.amountCents;
        entry.periodCount += 1;
      }
    }

    for (const entry of stats.values()) {
      entry.unpaidMonthCents = Math.max(0, entry.monthTotalCents - entry.monthPaidCents);
      entry.currentOpenCents = Math.max(0, entry.upToRefTotalCents - entry.upToRefPaidCents);
      entry.allTimeOpenCents = Math.max(0, entry.allTimeTotalCents - entry.allTimePaidCents);
      entry.payableCents =
        periodScope === 'month'
          ? entry.unpaidMonthCents
          : entry.currentOpenCents > 0
          ? entry.currentOpenCents
          : entry.allTimeOpenCents;
    }

    return stats;
  }, [cards, allCardExpenses, invoicePaymentsStats, monthKey, referenceMonthKey, periodScope]);

  // Monthly, cumulative current open & future stats for all Boletos
  const boletoStats = useMemo(() => {
    let periodTotalCents = 0;
    let periodCount = 0;
    let monthTotalCents = 0;
    let monthPaidCents = 0;
    let upToRefTotalCents = 0;
    let upToRefPaidCents = 0;
    let futureTotalCents = 0;
    let allTimeTotalCents = 0;
    let allTimePaidCents = 0;
    let allTimeCount = 0;
    let overdueCount = 0;
    let overdueCents = 0;
    let dueSoonCount = 0;
    let dueSoonCents = 0;

    const monthUnpaidIds: string[] = [];
    const currentOpenUnpaidIds: string[] = [];
    const allTimeUnpaidIds: string[] = [];

    for (const tx of allBoletoExpenses) {
      const txMonthKey = tx.date.slice(0, 7);
      const isPaid = Boolean(tx.boletoPaid);
      const dueStatus = getBoletoDueStatus(tx, today);

      allTimeCount += 1;
      allTimeTotalCents += tx.amountCents;
      if (isPaid) {
        allTimePaidCents += tx.amountCents;
      } else {
        allTimeUnpaidIds.push(tx.id);
        if (dueStatus === 'overdue') {
          overdueCount += 1;
          overdueCents += tx.amountCents;
        } else if (dueStatus === 'due_soon') {
          dueSoonCount += 1;
          dueSoonCents += tx.amountCents;
        }
      }

      if (txMonthKey === monthKey) {
        monthTotalCents += tx.amountCents;
        if (isPaid) monthPaidCents += tx.amountCents;
        else monthUnpaidIds.push(tx.id);
      }

      if (txMonthKey <= referenceMonthKey) {
        upToRefTotalCents += tx.amountCents;
        if (isPaid) upToRefPaidCents += tx.amountCents;
        else currentOpenUnpaidIds.push(tx.id);
      } else {
        futureTotalCents += tx.amountCents;
      }

      if (periodScope === 'all' || txMonthKey === monthKey) {
        periodTotalCents += tx.amountCents;
        periodCount += 1;
      }
    }

    const unpaidMonthCents = Math.max(0, monthTotalCents - monthPaidCents);
    const currentOpenCents = Math.max(0, upToRefTotalCents - upToRefPaidCents);
    const allTimeOpenCents = Math.max(0, allTimeTotalCents - allTimePaidCents);

    let payableCents = 0;
    let payableIds: string[] = [];
    if (periodScope === 'month') {
      payableCents = unpaidMonthCents;
      payableIds = monthUnpaidIds;
    } else if (currentOpenCents > 0) {
      payableCents = currentOpenCents;
      payableIds = currentOpenUnpaidIds;
    } else {
      payableCents = allTimeOpenCents;
      payableIds = allTimeUnpaidIds;
    }

    return {
      periodTotalCents,
      periodCount,
      monthTotalCents,
      monthPaidCents,
      upToRefTotalCents,
      upToRefPaidCents,
      futureTotalCents,
      allTimeTotalCents,
      allTimePaidCents,
      unpaidMonthCents,
      currentOpenCents,
      allTimeOpenCents,
      payableCents,
      payableIds,
      allTimeCount,
      overdueCount,
      overdueCents,
      dueSoonCount,
      dueSoonCents,
    };
  }, [allBoletoExpenses, monthKey, referenceMonthKey, periodScope, today]);

  const effectiveSelectedCardId =
    selectedCardId === BOLETOS_TAB_ID
      ? BOLETOS_TAB_ID
      : selectedCardId !== 'all' && !cardMap.has(selectedCardId)
      ? 'all'
      : selectedCardId;

  const isBoletosSelected = effectiveSelectedCardId === BOLETOS_TAB_ID;

  const selectedCard =
    effectiveSelectedCardId !== 'all' && !isBoletosSelected
      ? cardMap.get(effectiveSelectedCardId) ?? null
      : null;

  // Expenses for selected scope + period
  const scopedExpenses = useMemo(() => {
    const source = isBoletosSelected
      ? allBoletoExpenses
      : selectedCard
      ? allCardExpenses.filter((tx) => tx.cardId === selectedCard.id)
      : allInvoiceExpenses;

    return source.filter((tx) => {
      if (periodScope === 'month' && !tx.date.startsWith(monthKey)) {
        return false;
      }
      return true;
    });
  }, [isBoletosSelected, selectedCard, allBoletoExpenses, allCardExpenses, allInvoiceExpenses, periodScope, monthKey]);

  // 6-month future commitments calendar + simulator data
  const futureCalendar = useMemo(
    () =>
      computeFutureBillCalendar(
        transactions,
        cards,
        recurringTransactions,
        selectedMonth,
        selectedYear,
        6
      ),
    [transactions, cards, recurringTransactions, selectedMonth, selectedYear]
  );

  // Upcoming 4 months future installments/boletos projection (scoped to selected card or boletos)
  const upcomingMonths = useMemo(() => {
    const months: Array<{ key: string; label: string; totalCents: number; count: number }> = [];
    for (let offset = 1; offset <= 4; offset++) {
      const zeroBased = selectedMonth - 1 + offset;
      const y = selectedYear + Math.floor(zeroBased / 12);
      const m = (zeroBased % 12) + 1;
      const key = `${y}-${String(m).padStart(2, '0')}`;
      months.push({
        key,
        label: getMonthLabel(y, m),
        totalCents: 0,
        count: 0,
      });
    }
    const bucketMap = new Map(months.map((b) => [b.key, b]));
    const source = isBoletosSelected
      ? allBoletoExpenses
      : selectedCard
      ? allCardExpenses.filter((tx) => tx.cardId === selectedCard.id)
      : allInvoiceExpenses;
    for (const tx of source) {
      const bucket = bucketMap.get(tx.date.slice(0, 7));
      if (bucket) {
        bucket.totalCents += tx.amountCents;
        bucket.count += 1;
      }
    }
    return months;
  }, [isBoletosSelected, selectedCard, allBoletoExpenses, allCardExpenses, allInvoiceExpenses, selectedMonth, selectedYear]);

  // Status counts for current scope (used by segmented filter bar)
  const statusCounts = useMemo(() => {
    const counts = { all: scopedExpenses.length, open: 0, overdue: 0, due_soon: 0, paid: 0 };
    for (const tx of scopedExpenses) {
      if (isBoletoTransaction(tx)) {
        const st = getBoletoDueStatus(tx, today);
        if (st === 'paid') counts.paid += 1;
        else {
          counts.open += 1;
          if (st === 'overdue') counts.overdue += 1;
          else if (st === 'due_soon') counts.due_soon += 1;
        }
      } else if (tx.cardId) {
        const cardPayable = cardStats.get(tx.cardId)?.payableCents ?? 0;
        if (cardPayable > 0) counts.open += 1;
        else counts.paid += 1;
      }
    }
    return counts;
  }, [scopedExpenses, today, cardStats]);

  // Filtered by search, category & payment/due status for table
  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedExpenses.filter((tx) => {
      if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) return false;
      if (statusFilter !== 'all') {
        if (isBoletoTransaction(tx)) {
          const st = getBoletoDueStatus(tx, today);
          if (statusFilter === 'paid' && st !== 'paid') return false;
          if (statusFilter === 'open' && st === 'paid') return false;
          if (statusFilter === 'overdue' && st !== 'overdue') return false;
          if (statusFilter === 'due_soon' && st !== 'due_soon') return false;
        } else if (tx.cardId) {
          const cardPayable = cardStats.get(tx.cardId)?.payableCents ?? 0;
          if (statusFilter === 'overdue' || statusFilter === 'due_soon') return false;
          if (statusFilter === 'paid' && cardPayable > 0) return false;
          if (statusFilter === 'open' && cardPayable <= 0) return false;
        }
      }
      if (q) {
        const isBol = isBoletoTransaction(tx);
        const resolvedSource = isBol
          ? 'boleto'
          : (tx.cardId && cardMap.get(tx.cardId)?.name) || tx.cardName || '';
        const matches =
          tx.description.toLowerCase().includes(q) ||
          (tx.notes || '').toLowerCase().includes(q) ||
          tx.categoryName.toLowerCase().includes(q) ||
          resolvedSource.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [scopedExpenses, categoryFilter, statusFilter, search, cardMap, today, cardStats]);

  const summary = useMemo(() => {
    let totalCents = 0;
    const byCat = new Map<
      string,
      { categoryId: string; categoryName: string; color: string; totalCents: number; count: number }
    >();

    for (const tx of scopedExpenses) {
      totalCents += tx.amountCents;
      const existing = byCat.get(tx.categoryId);
      if (existing) {
        existing.totalCents += tx.amountCents;
        existing.count += 1;
      } else {
        byCat.set(tx.categoryId, {
          categoryId: tx.categoryId,
          categoryName: tx.categoryName,
          color: categoryColorMap.get(tx.categoryId) || '#3B82F6',
          totalCents: tx.amountCents,
          count: 1,
        });
      }
    }

    const categoriesBreakdown = Array.from(byCat.values()).sort(
      (a, b) => b.totalCents - a.totalCents
    );

    const avgCents = scopedExpenses.length > 0 ? Math.round(totalCents / scopedExpenses.length) : 0;

    let monthSpendForCard = 0;
    let monthPaidForCard = 0;
    let futureSpendForCard = 0;
    let unpaidMonthSpendCents = 0;
    let currentOpenSpendCents = 0;
    let allTimeTotalForScope = 0;
    let allTimePaidForScope = 0;
    let allTimeOpenForScope = 0;
    let payableTotalForScope = 0;
    let openCardsCount = 0;
    let committedCardLimitCents = 0;

    if (isBoletosSelected) {
      monthSpendForCard = boletoStats.monthTotalCents;
      monthPaidForCard = boletoStats.monthPaidCents;
      futureSpendForCard = boletoStats.futureTotalCents;
      unpaidMonthSpendCents = boletoStats.unpaidMonthCents;
      currentOpenSpendCents = boletoStats.currentOpenCents;
      allTimeTotalForScope = boletoStats.allTimeTotalCents;
      allTimePaidForScope = boletoStats.allTimePaidCents;
      allTimeOpenForScope = boletoStats.allTimeOpenCents;
      payableTotalForScope = boletoStats.payableCents;
    } else {
      const targetCards = selectedCard ? [selectedCard] : cards;
      for (const c of targetCards) {
        const st = cardStats.get(c.id);
        if (!st) continue;
        monthSpendForCard += st.monthTotalCents;
        monthPaidForCard += st.monthPaidCents;
        futureSpendForCard += st.futureTotalCents;
        unpaidMonthSpendCents += st.unpaidMonthCents;
        currentOpenSpendCents += st.currentOpenCents;
        allTimeTotalForScope += st.allTimeTotalCents;
        allTimePaidForScope += st.allTimePaidCents;
        allTimeOpenForScope += st.allTimeOpenCents;
        payableTotalForScope += st.payableCents;
        committedCardLimitCents += st.allTimeOpenCents;
        if (st.payableCents > 0) openCardsCount += 1;
      }

      if (!selectedCard) {
        monthSpendForCard += boletoStats.monthTotalCents;
        monthPaidForCard += boletoStats.monthPaidCents;
        futureSpendForCard += boletoStats.futureTotalCents;
        unpaidMonthSpendCents += boletoStats.unpaidMonthCents;
        currentOpenSpendCents += boletoStats.currentOpenCents;
        allTimeTotalForScope += boletoStats.allTimeTotalCents;
        allTimePaidForScope += boletoStats.allTimePaidCents;
        allTimeOpenForScope += boletoStats.allTimeOpenCents;
        payableTotalForScope += boletoStats.payableCents;
      }
    }

    const totalSpendForScope =
      periodScope === 'month' ? monthSpendForCard : allTimeTotalForScope;
    const totalPaidForScope =
      periodScope === 'month' ? monthPaidForCard : allTimePaidForScope;

    const totalLimitCents = isBoletosSelected
      ? 0
      : selectedCard
      ? selectedCard.limitCents
      : cards.reduce((acc, c) => acc + (c.limitCents || 0), 0);

    const openBoletosCount = !selectedCard ? boletoStats.payableIds.length : 0;

    return {
      totalCents,
      count: scopedExpenses.length,
      avgCents,
      categoriesBreakdown,
      monthSpendForCard,
      monthPaidForCard,
      unpaidMonthSpendCents,
      currentOpenSpendCents,
      futureSpendForCard,
      allTimeTotalForScope,
      allTimePaidForScope,
      allTimeOpenForScope,
      payableTotalForScope,
      openCardsCount,
      openBoletosCount,
      totalSpendForScope,
      totalPaidForScope,
      committedLimitCents: committedCardLimitCents,
      totalLimitCents,
    };
  }, [
    scopedExpenses,
    categoryColorMap,
    isBoletosSelected,
    selectedCard,
    cardStats,
    boletoStats,
    cards,
    periodScope,
  ]);

  const resetCardForm = () => {
    setFormOpen(false);
    setEditingCardId(null);
    setCardName('');
    setLastDigits('');
    setBrand(CARD_BRANDS[0]);
    setColor(CARD_COLOR_PRESETS[0]);
    setLimitInput('');
    setClosingDay('');
    setDueDay('');
    setCardError(null);
  };

  const openCreateForm = () => {
    resetCardForm();
    setFormOpen(true);
  };

  const openEditCardForm = (card: CreditCard) => {
    setEditingCardId(card.id);
    setCardName(card.name);
    setLastDigits(card.lastDigits || '');
    setBrand(card.brand || CARD_BRANDS[0]);
    setColor(card.color || CARD_COLOR_PRESETS[0]);
    setLimitInput(card.limitCents > 0 ? formatCentsForInput(card.limitCents) : '');
    setClosingDay(card.closingDay > 0 ? String(card.closingDay) : '');
    setDueDay(card.dueDay > 0 ? String(card.dueDay) : '');
    setCardError(null);
    setFormOpen(true);
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setCardError(null);

    const cleanName = cardName.trim();
    if (!cleanName) {
      setCardError('Informe o nome ou apelido do cartão.');
      return;
    }

    const cleanDigits = lastDigits.replace(/\D/g, '');
    if (cleanDigits && cleanDigits.length !== 4) {
      setCardError('Se informado, digite exatamente os 4 últimos dígitos.');
      return;
    }

    let limitCents = 0;
    if (limitInput.trim()) {
      const parsedLimit = parseBRLInputToCents(limitInput);
      if (!parsedLimit) {
        setCardError('Informe um limite válido em R$ ou deixe o campo em branco.');
        return;
      }
      limitCents = parsedLimit;
    }

    const parsedClosing = closingDay.trim() ? Number(closingDay) : 0;
    if (closingDay.trim() && (!Number.isInteger(parsedClosing) || parsedClosing < 1 || parsedClosing > 31)) {
      setCardError('O dia de fechamento deve estar entre 1 e 31.');
      return;
    }

    const parsedDue = dueDay.trim() ? Number(dueDay) : 0;
    if (dueDay.trim() && (!Number.isInteger(parsedDue) || parsedDue < 1 || parsedDue > 31)) {
      setCardError('O dia de vencimento deve estar entre 1 e 31.');
      return;
    }

    setSavingCard(true);
    try {
      if (editingCardId) {
        await updateCard(uid, editingCardId, {
          name: cleanName,
          lastDigits: cleanDigits,
          brand,
          color,
          limitCents,
          closingDay: parsedClosing,
          dueDay: parsedDue,
        });
      } else {
        const newId = await createCard(uid, {
          name: cleanName,
          lastDigits: cleanDigits,
          brand,
          color,
          limitCents,
          closingDay: parsedClosing,
          dueDay: parsedDue,
        });
        setSelectedCardId(newId);
      }
      resetCardForm();
    } catch (err) {
      setCardError(formatUserErrorMessage(err, 'Não foi possível salvar o cartão.'));
    } finally {
      setSavingCard(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    setCardError(null);
    setDeletingCard(true);
    try {
      await deleteCard(uid, cardId);
      if (selectedCardId === cardId) {
        setSelectedCardId('all');
      }
      setConfirmDeleteCardId(null);
    } catch (err) {
      setCardError(formatUserErrorMessage(err, 'Não foi possível excluir o cartão.'));
    } finally {
      setDeletingCard(false);
    }
  };

  const handleDeleteTx = async (txId: string) => {
    const target = transactions.find((item) => item.id === txId);
    setTxActionError(null);
    setDeletingTx(true);
    try {
      await deleteTransaction(uid, txId);
      setConfirmDeleteTxId(null);
      if (target) {
        toast.show(`"${target.description}" excluído.`, 'info', {
          actionLabel: 'Desfazer',
          onAction: async () => {
            try {
              await createTransaction(uid, {
                description: target.description,
                amountCents: target.amountCents,
                type: target.type,
                categoryId: target.categoryId,
                categoryName: target.categoryName,
                date: target.date,
                notes: target.notes,
                cardId: target.cardId,
                cardName: target.cardName,
                installmentGroupId: target.installmentGroupId,
                installmentNumber: target.installmentNumber,
                installmentTotal: target.installmentTotal,
                isBoleto: target.isBoleto,
                boletoPaid: target.boletoPaid,
                spendingGroup: target.spendingGroup,
              });
              toast.success('Lançamento restaurado.');
            } catch (err) {
              toast.error(formatUserErrorMessage(err, 'Não foi possível restaurar o lançamento.'));
            }
          },
        });
      }
    } catch (err) {
      const msg = formatUserErrorMessage(err, 'Não foi possível excluir o gasto do cartão.');
      setTxActionError(msg);
      toast.error(msg);
    } finally {
      setDeletingTx(false);
    }
  };

  const handleRequestDeleteTx = async (tx: Transaction) => {
    if (tx.installmentGroupId) {
      setConfirmDeleteTxId(tx.id);
      return;
    }
    const ok = await confirm({
      title: 'Excluir lançamento',
      message: `Deseja remover "${tx.description}" (${formatCurrencyBRL(tx.amountCents)})?`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!ok) return;
    await handleDeleteTx(tx.id);
  };

  const handleDeleteInstallmentSeries = async (groupId: string) => {
    const siblingIds = transactions
      .filter((item) => item.installmentGroupId === groupId)
      .map((item) => item.id);
    if (siblingIds.length === 0) return;
    setTxActionError(null);
    setDeletingTx(true);
    try {
      await deleteTransactionsBatch(uid, siblingIds);
      setConfirmDeleteTxId(null);
    } catch (err) {
      setTxActionError(
        formatUserErrorMessage(err, 'Não foi possível excluir a série de parcelas.')
      );
    } finally {
      setDeletingTx(false);
    }
  };

  const resolveReconciliationCategory = () =>
    expenseCategories.find((c) => /outros|servi|banco|cart/i.test(c.name)) || expenseCategories[0];

  const handlePayCardInvoice = async (
    card: CreditCard,
    amountCents: number,
    targetInvoiceMonthKey: string = referenceMonthKey
  ) => {
    if (amountCents <= 0 || reconcilingInvoice) return;
    const fallbackCategory = resolveReconciliationCategory();
    if (!fallbackCategory) {
      setTxActionError('Cadastre pelo menos uma categoria de despesa para conciliar a fatura.');
      return;
    }

    setTxActionError(null);
    setInvoicePaidMsg(null);
    setReconcilingInvoice(true);
    setReconcilingCardId(card.id);

    const [yStr, mStr] = targetInvoiceMonthKey.split('-');
    const labelRef = `${mStr}/${yStr}`;

    try {
      await createTransaction(uid, {
        description: `Pagamento fatura ${card.name} (${labelRef})`,
        amountCents: Math.trunc(amountCents),
        type: 'expense',
        categoryId: fallbackCategory.id,
        categoryName: fallbackCategory.name,
        date: today,
        notes: 'Conciliação de pagamento de fatura (sem duplicar despesas)',
        cardId: card.id,
        cardName: card.name,
        isInvoicePayment: true,
        invoiceMonthKey: targetInvoiceMonthKey,
      });
      setCustomPayOpen(false);
      setCustomPayAmountInput('');
      setInvoicePaidMsg(
        `Fatura de ${card.name} conciliada com ${formatCurrencyBRL(
          amountCents
        )} — o limite foi liberado sem duplicar despesas.`
      );
    } catch (err) {
      setTxActionError(
        formatUserErrorMessage(err, 'Não foi possível registrar a conciliação da fatura.')
      );
    } finally {
      setReconcilingInvoice(false);
      setReconcilingCardId(null);
    }
  };

  const handlePayAllOpenBoletos = async () => {
    if (reconcilingInvoice || boletoStats.payableIds.length === 0) return;

    setTxActionError(null);
    setInvoicePaidMsg(null);
    setReconcilingInvoice(true);
    setReconcilingCardId(BOLETOS_TAB_ID);

    try {
      const count = await setTransactionsBoletoPaidBatch(uid, boletoStats.payableIds, true);
      setInvoicePaidMsg(
        `${count} ${count === 1 ? 'boleto marcado' : 'boletos marcados'} como pago (${formatCurrencyBRL(
          boletoStats.payableCents
        )}) sem duplicar despesas.`
      );
    } catch (err) {
      setTxActionError(
        formatUserErrorMessage(err, 'Não foi possível atualizar o status dos boletos.')
      );
    } finally {
      setReconcilingInvoice(false);
      setReconcilingCardId(null);
    }
  };

  const handleToggleBoletoPaid = async (tx: Transaction) => {
    if (togglingBoletoId) return;
    setTxActionError(null);
    setTogglingBoletoId(tx.id);
    try {
      await setTransactionsBoletoPaidBatch(uid, [tx.id], !tx.boletoPaid);
    } catch (err) {
      setTxActionError(
        formatUserErrorMessage(err, 'Não foi possível alterar o status deste boleto.')
      );
    } finally {
      setTogglingBoletoId(null);
    }
  };

  const handlePayAllOpenInvoices = async () => {
    if (reconcilingInvoice) return;

    const [yStr, mStr] = referenceMonthKey.split('-');
    const labelRef = `${mStr}/${yStr}`;

    const payments = cards
      .map((c) => {
        const payable = cardStats.get(c.id)?.payableCents ?? 0;
        return {
          cardId: c.id,
          cardName: c.name,
          amountCents: payable,
          categoryId: '',
          categoryName: '',
          date: today,
          invoiceMonthKey: referenceMonthKey,
          description: `Pagamento fatura ${c.name} (${labelRef})`,
        };
      })
      .filter((p) => p.amountCents > 0);

    const openBoletoIds = boletoStats.payableIds;
    if (payments.length === 0 && openBoletoIds.length === 0) return;

    if (payments.length > 0) {
      const fallbackCategory = resolveReconciliationCategory();
      if (!fallbackCategory) {
        setTxActionError(
          'Cadastre pelo menos uma categoria de despesa para conciliar as faturas dos cartões.'
        );
        return;
      }
      for (const p of payments) {
        p.categoryId = fallbackCategory.id;
        p.categoryName = fallbackCategory.name;
      }
    }

    setTxActionError(null);
    setInvoicePaidMsg(null);
    setReconcilingInvoice(true);
    setReconcilingCardId('all');

    const totalCardsPaid = payments.reduce((sum, p) => sum + p.amountCents, 0);
    const totalBoletosPaid = openBoletoIds.length > 0 ? boletoStats.payableCents : 0;

    try {
      let paidCardsCount = 0;
      let paidBoletosCount = 0;
      if (payments.length > 0) {
        paidCardsCount = await createInvoicePaymentsBatch(uid, payments);
      }
      if (openBoletoIds.length > 0) {
        paidBoletosCount = await setTransactionsBoletoPaidBatch(uid, openBoletoIds, true);
      }

      const parts: string[] = [];
      if (paidCardsCount > 0) {
        parts.push(
          `${paidCardsCount} ${
            paidCardsCount === 1 ? 'fatura de cartão conciliada' : 'faturas de cartões conciliadas'
          }`
        );
      }
      if (paidBoletosCount > 0) {
        parts.push(
          `${paidBoletosCount} ${paidBoletosCount === 1 ? 'boleto pago' : 'boletos pagos'}`
        );
      }

      setInvoicePaidMsg(
        `${parts.join(' e ')} no total de ${formatCurrencyBRL(
          totalCardsPaid + totalBoletosPaid
        )} — sem duplicar despesas.`
      );
    } catch (err) {
      setTxActionError(
        formatUserErrorMessage(err, 'Não foi possível conciliar as faturas e boletos.')
      );
    } finally {
      setReconcilingInvoice(false);
      setReconcilingCardId(null);
    }
  };

  const handlePayCustomInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCard) return;
    const cents = parseBRLInputToCents(customPayAmountInput);
    if (!cents || cents <= 0) {
      setTxActionError('Informe um valor válido em R$ para o pagamento da fatura.');
      return;
    }
    await handlePayCardInvoice(selectedCard, cents, referenceMonthKey);
  };

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );

  const defaultCardForNewTx =
    isBoletosSelected
      ? BOLETO_OPTION
      : selectedCard?.id || (cards.length === 1 ? cards[0].id : undefined);

  const resolvedInvoiceCardId =
    invoiceCardId === BOLETO_OPTION
      ? BOLETO_OPTION
      : invoiceCardId && cardMap.has(invoiceCardId)
      ? invoiceCardId
      : NEW_CARD_OPTION;

  const resolvedLinkCardId =
    linkTargetCardId === BOLETO_OPTION
      ? BOLETO_OPTION
      : linkTargetCardId && cardMap.has(linkTargetCardId)
      ? linkTargetCardId
      : isBoletosSelected
      ? BOLETO_OPTION
      : selectedCard?.id || cards[0]?.id || BOLETO_OPTION;

  const handleLinkExpensesFromMovimentacoes = async () => {
    const idsToLink = Array.from(linkSelectedIds).filter((id) =>
      unlinkedExpenses.some((tx) => tx.id === id)
    );
    if (idsToLink.length === 0 || !resolvedLinkCardId || linkingTx) return;

    const isToBoleto = resolvedLinkCardId === BOLETO_OPTION;
    const targetCard = !isToBoleto ? cardMap.get(resolvedLinkCardId) : undefined;
    if (!isToBoleto && !targetCard) return;

    setTxActionError(null);
    setLinkFeedback(null);
    setLinkingTx(true);
    try {
      if (isToBoleto) {
        await assignBoletoToTransactions(uid, idsToLink);
        setSelectedCardId(BOLETOS_TAB_ID);
        setLinkFeedback(
          `${idsToLink.length} ${
            idsToLink.length === 1 ? 'despesa incluída' : 'despesas incluídas'
          } em Boletos (Faturas).`
        );
      } else if (targetCard) {
        await assignCardToTransactions(uid, idsToLink, {
          id: targetCard.id,
          name: targetCard.name,
        });
        setSelectedCardId(targetCard.id);
        setLinkFeedback(
          `${idsToLink.length} ${
            idsToLink.length === 1 ? 'gasto vinculado' : 'gastos vinculados'
          } ao cartão ${targetCard.name}.`
        );
      }
      setLinkSelectedIds(new Set());
      setLinkModalOpen(false);
    } catch (err) {
      setTxActionError(
        formatUserErrorMessage(err, 'Não foi possível enviar os gastos para Faturas.')
      );
    } finally {
      setLinkingTx(false);
    }
  };

  const handleInvoiceFilesAdded = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setInvoiceError(null);
    setDetectedCardSuccess(null);
    setSaveSuccessMsg(null);
    if (suggestedItems.length > 0 && suggestedItems.every((item) => item.saved)) {
      setSuggestedItems([]);
      setInvoiceSummary(null);
      setShowDetectedCardBox(false);
    }
    setInvoiceOpen(true);

    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setInvoiceError(`Você pode enviar no máximo ${MAX_ATTACHMENTS} arquivos por vez.`);
      return;
    }

    const incomingFiles = Array.from(fileList);
    if (incomingFiles.length > remainingSlots) {
      setInvoiceError(
        `Limite de ${MAX_ATTACHMENTS} arquivos: apenas os ${remainingSlots} primeiros arquivos adicionais foram carregados.`
      );
    }

    const processed: AssistantAttachment[] = [];
    for (const f of incomingFiles.slice(0, remainingSlots)) {
      try {
        const item = await processSelectedFile(f);
        processed.push(item);
      } catch (err) {
        setInvoiceError(err instanceof Error ? err.message : 'Erro ao processar arquivo.');
      }
    }

    if (processed.length > 0) {
      setAttachments((prev) => [...prev, ...processed]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const openCreateFromPdf = () => {
    setFormOpen(false);
    setInvoiceCardId(NEW_CARD_OPTION);
    setInvoiceError(null);
    setDetectedCardSuccess(null);
    setInvoiceOpen(true);
  };

  const applyDetectedCardToBox = (cardInfo: SuggestedCard | null, fallbackFileName?: string) => {
    const cleanFallback = (fallbackFileName || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 40);
    const resolvedName = cardInfo?.name?.trim() || cleanFallback || 'Cartão da fatura';
    setDetectedCardName(resolvedName);
    setDetectedLastDigits(cardInfo?.lastDigits || '');
    setDetectedBrand(
      cardInfo?.brand && CARD_BRANDS.includes(cardInfo.brand) ? cardInfo.brand : CARD_BRANDS[0]
    );
    setDetectedColor(inferCardColorFromName(resolvedName));
    setDetectedLimitInput(cardInfo && cardInfo.limitCents > 0 ? formatCentsForInput(cardInfo.limitCents) : '');
    setDetectedClosingDay(cardInfo && cardInfo.closingDay > 0 ? String(cardInfo.closingDay) : '');
    setDetectedDueDay(cardInfo && cardInfo.dueDay > 0 ? String(cardInfo.dueDay) : '');
    setDetectedCardSuccess(null);
    setShowDetectedCardBox(true);
  };

  const findMatchingExistingCard = (
    suggested: SuggestedCard | null | undefined
  ): CreditCard | undefined => {
    if (!suggested) return undefined;
    const digits = suggested.lastDigits?.replace(/\D/g, '') || '';
    if (digits.length === 4) {
      const byDigits = cards.find((c) => c.lastDigits === digits);
      if (byDigits) return byDigits;
    }
    const cleanName = suggested.name.trim().toLowerCase();
    if (cleanName) {
      return cards.find((c) => {
        if (c.name.trim().toLowerCase() !== cleanName) return false;
        if (digits.length === 4 && c.lastDigits && c.lastDigits !== digits) return false;
        return true;
      });
    }
    return undefined;
  };

  const handleAnalyzeInvoiceFiles = async () => {
    if (attachments.length === 0 || analyzingInvoice) return;

    setInvoiceError(null);
    setInvoiceSummary(null);
    setSaveSuccessMsg(null);
    setDetectedCardSuccess(null);
    setShowDetectedCardBox(false);
    setLastDetectedCardCandidate(null);
    setAnalyzingInvoice(true);

    const processedAttachmentIds = new Set<string>();
    const allExtracted: SuggestedTransaction[] = [];
    const summaries: string[] = [];
    const firstFileName = attachments[0]?.name || '';
    const isBoletoFlow = resolvedInvoiceCardId === BOLETO_OPTION;
    const isNewCardFlow = resolvedInvoiceCardId === NEW_CARD_OPTION;
    const targetCard =
      !isNewCardFlow && !isBoletoFlow ? cardMap.get(resolvedInvoiceCardId) : undefined;
    let firstDetectedCard: SuggestedCard | null = null;
    let lastUnmatchedCard: SuggestedCard | null = null;
    let lastUnmatchedFileName = '';
    let anyMatchedExisting = false;

    try {
      const idToken = await user.getIdToken();
      const batches = splitAttachmentsIntoBatches(attachments);

      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        const batch = batches[bIdx];
        setBatchProgress(
          batches.length > 1
            ? `Analisando arquivo ${bIdx + 1} de ${batches.length}...`
            : `Analisando ${attachments.length} ${attachments.length === 1 ? 'arquivo' : 'arquivos'}...`
        );

        const promptQuestion = isBoletoFlow
          ? 'Extraia todos os boletos, contas de consumo ou tributos deste documento em "suggestedTransactions" marcando isBoleto = true e cardId = "" em todas as despesas.'
          : targetCard
          ? `Extraia todos os lançamentos desta fatura/comprovante e vincule as despesas ao cartão "${targetCard.name}" (cardId: "${targetCard.id}"). Preencha também "suggestedCard" se houver dados do cartão.`
          : 'Analise esta fatura de cartão ou boleto: se for fatura de cartão, preencha "suggestedCard" com os dados do cartão e extraia os gastos em "suggestedTransactions"; se for boleto, marque isBoleto = true e não crie cartão.';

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
              origem: 'aba_faturas',
              acao: isBoletoFlow
                ? 'importar_boletos'
                : isNewCardFlow
                ? 'cadastrar_cartao_ou_boleto'
                : 'importar_fatura',
              cartaoSelecionado: targetCard?.name || '',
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
          suggestedCard?: SuggestedCard | null;
          error?: string;
        } = {};

        if (rawResponseText) {
          try {
            data = JSON.parse(rawResponseText);
          } catch {
            if (res.status === 502 || res.status === 503 || res.status === 504) {
              throw new Error(
                `O servidor demorou para responder (HTTP ${res.status}). Tente enviar novamente ou um arquivo menor.`
              );
            }
            throw new Error(`Resposta inesperada do servidor (HTTP ${res.status}).`);
          }
        }

        if (!res.ok) {
          throw new Error(data.error || 'Erro ao analisar os arquivos enviados.');
        }

        for (const att of batch) {
          processedAttachmentIds.add(att.id);
        }

        try {
          await incrementAiDailyUsage(uid, profile);
        } catch (quotaErr) {
          console.warn('Falha não crítica ao registrar uso diário:', quotaErr);
        }

        if (data.reply) summaries.push(data.reply);

        const batchCard =
          !isBoletoFlow && data.suggestedCard && data.suggestedCard.name
            ? data.suggestedCard
            : null;
        if (!firstDetectedCard && batchCard) {
          firstDetectedCard = batchCard;
        }

        const matchedFromBatch = isBoletoFlow
          ? undefined
          : isNewCardFlow
          ? findMatchingExistingCard(batchCard)
          : targetCard;

        if (isNewCardFlow) {
          if (matchedFromBatch) {
            anyMatchedExisting = true;
          } else if (batchCard) {
            lastUnmatchedCard = batchCard;
            lastUnmatchedFileName = batch[0]?.name || lastUnmatchedFileName;
          }
        }

        if (Array.isArray(data.suggestedTransactions)) {
          data.suggestedTransactions.forEach((item, idx) => {
            const matchedCard =
              !isBoletoFlow && item.type === 'expense'
                ? matchedFromBatch || (!isNewCardFlow ? cardMap.get(item.cardId || '') : undefined)
                : undefined;
            const markAsBoleto =
              item.type === 'expense' &&
              !matchedCard &&
              (isBoletoFlow || Boolean(item.isBoleto));

            allExtracted.push({
              ...item,
              cardId: matchedCard?.id || '',
              cardName: matchedCard?.name || '',
              isBoleto: markAsBoleto,
              localId: `card_sug_${Date.now()}_${bIdx}_${idx}`,
              selected: true,
              saved: false,
            });
          });
        }
      }

      setLastDetectedCardCandidate(firstDetectedCard);

      const extractedOnlyBoletos =
        allExtracted.length > 0 &&
        allExtracted.every((it) => it.type !== 'expense' || it.isBoleto);

      if (isNewCardFlow && !isBoletoFlow) {
        if (lastUnmatchedCard || (!anyMatchedExisting && !extractedOnlyBoletos && cards.length === 0)) {
          applyDetectedCardToBox(
            lastUnmatchedCard || firstDetectedCard,
            lastUnmatchedFileName || firstFileName
          );
        }
      } else if (!isBoletoFlow && firstDetectedCard) {
        const matchesExisting =
          targetCard &&
          ((firstDetectedCard.lastDigits &&
            targetCard.lastDigits === firstDetectedCard.lastDigits) ||
            targetCard.name.toLowerCase() === firstDetectedCard.name.toLowerCase());
        if (!matchesExisting) {
          applyDetectedCardToBox(firstDetectedCard, firstFileName);
        }
      }

      const ruledItems = applyCategoryRulesToSuggestions(allExtracted, categoryRules, cards, categories);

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

      setInvoiceSummary(
        summaries.length > 0
          ? summaries.join('\n\n')
          : firstDetectedCard || ruledItems.length > 0
          ? 'Dados da fatura extraídos abaixo para revisão e cadastro.'
          : 'Nenhum gasto ou cartão identificado nos arquivos enviados.'
      );
      setAttachments([]);
    } catch (err) {
      const ruledItems = applyCategoryRulesToSuggestions(allExtracted, categoryRules, cards, categories);
      if (ruledItems.length > 0) {
        const drafts: Record<string, string> = {};
        ruledItems.forEach((m) => {
          drafts[m.localId] = formatCentsForInput(m.amountCents);
        });
        setAmountDrafts(drafts);
        setSuggestedItems(ruledItems);
      }
      if (processedAttachmentIds.size > 0) {
        setAttachments((prev) => prev.filter((att) => !processedAttachmentIds.has(att.id)));
      }
      setInvoiceError(
        formatUserErrorMessage(err, 'Não foi possível analisar os arquivos.')
      );
    } finally {
      setAnalyzingInvoice(false);
      setBatchProgress(null);
    }
  };

  const handleSaveDetectedCard = async (alsoSaveExpenses: boolean) => {
    const cleanName = detectedCardName.trim();
    if (!cleanName) {
      setInvoiceError('Informe o nome do cartão identificado antes de cadastrar.');
      return;
    }

    const cleanDigits = detectedLastDigits.replace(/\D/g, '');
    if (cleanDigits && cleanDigits.length !== 4) {
      setInvoiceError('Se informado, digite exatamente os 4 últimos dígitos do cartão.');
      return;
    }

    let limitCents = 0;
    if (detectedLimitInput.trim()) {
      const parsedLimit = parseBRLInputToCents(detectedLimitInput);
      if (!parsedLimit) {
        setInvoiceError('Informe um limite válido em R$ ou deixe o campo em branco.');
        return;
      }
      limitCents = parsedLimit;
    }

    const parsedClosing = detectedClosingDay.trim() ? Number(detectedClosingDay) : 0;
    if (
      detectedClosingDay.trim() &&
      (!Number.isInteger(parsedClosing) || parsedClosing < 1 || parsedClosing > 31)
    ) {
      setInvoiceError('O dia de fechamento deve estar entre 1 e 31.');
      return;
    }

    const parsedDue = detectedDueDay.trim() ? Number(detectedDueDay) : 0;
    if (
      detectedDueDay.trim() &&
      (!Number.isInteger(parsedDue) || parsedDue < 1 || parsedDue > 31)
    ) {
      setInvoiceError('O dia de vencimento deve estar entre 1 e 31.');
      return;
    }

    setInvoiceError(null);
    setSaveSuccessMsg(null);
    setSavingDetectedCard(true);

    const savedIds = new Set<string>();

    try {
      const newCardId = await createCard(uid, {
        name: cleanName,
        lastDigits: cleanDigits,
        brand: detectedBrand,
        color: detectedColor,
        limitCents,
        closingDay: parsedClosing,
        dueDay: parsedDue,
      });

      setSelectedCardId(newCardId);
      setInvoiceCardId(NEW_CARD_OPTION);
      setShowDetectedCardBox(false);

      const hasUnassigned = suggestedItems.some(
        (item) => !item.saved && item.type === 'expense' && !item.cardId
      );
      const updatedSuggestions = suggestedItems.map((item) =>
        !item.saved && item.type === 'expense' && (!hasUnassigned || !item.cardId)
          ? { ...item, cardId: newCardId, cardName: cleanName, isBoleto: false }
          : item
      );
      setSuggestedItems(updatedSuggestions);

      if (alsoSaveExpenses) {
        const pendingToSave = updatedSuggestions.filter((item) => item.selected && !item.saved);
        let savedCount = 0;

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

          const finalCardId = item.type === 'expense' ? item.cardId || newCardId : '';
          await createTransaction(uid, {
            description: item.description.trim(),
            amountCents: parsedCents,
            type: item.type,
            categoryId: cat.id,
            categoryName: cat.name,
            date: /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : today,
            notes: item.notes,
            cardId: finalCardId,
            cardName: item.type === 'expense' ? item.cardName || cleanName : '',
            isBoleto: item.type === 'expense' && !finalCardId && Boolean(item.isBoleto),
          });
          savedIds.add(item.localId);
          savedCount += 1;
        }

        setSuggestedItems((prev) =>
          prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
        );
        setDetectedCardSuccess(
          `Cartão "${cleanName}" cadastrado e ${savedCount} ${
            savedCount === 1 ? 'gasto vinculado' : 'gastos vinculados'
          } com sucesso.`
        );
      } else {
        setDetectedCardSuccess(
          `Cartão "${cleanName}" cadastrado e selecionado para os lançamentos abaixo.`
        );
      }
    } catch (err) {
      if (savedIds.size > 0) {
        setSuggestedItems((prev) =>
          prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
        );
      }
      setInvoiceError(
        formatUserErrorMessage(err, 'Não foi possível cadastrar o cartão da fatura.')
      );
    } finally {
      setSavingDetectedCard(false);
    }
  };

  const handleUpdateSuggestion = (localId: string, patch: Partial<SuggestedTransaction>) => {
    setSuggestedItems((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        const updated = { ...item, ...patch };
        if (patch.cardId) {
          updated.isBoleto = false;
        }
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

    setInvoiceError(null);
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
          item.type === 'expense' && item.cardId ? cardMap.get(item.cardId) : undefined;
        const saveAsBoleto = item.type === 'expense' && !matchedCard && Boolean(item.isBoleto);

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
          isBoleto: saveAsBoleto,
          boletoPaid: false,
        });
        savedIds.add(item.localId);
        savedCount += 1;
      }

      setSuggestedItems((prev) =>
        prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
      );
      setSaveSuccessMsg(
        `${savedCount} ${
          savedCount === 1 ? 'lançamento adicionado' : 'lançamentos adicionados'
        } em Faturas com sucesso.`
      );
    } catch (err) {
      if (savedIds.size > 0) {
        setSuggestedItems((prev) =>
          prev.map((item) => (savedIds.has(item.localId) ? { ...item, saved: true } : item))
        );
      }
      setInvoiceError(
        formatUserErrorMessage(err, 'Erro ao salvar os lançamentos selecionados.')
      );
    } finally {
      setSavingBatch(false);
    }
  };

  const periodLabel =
    periodScope === 'all' ? 'Todos os meses' : getFullMonthLabel(selectedYear, selectedMonth);

  return (
    <div className="space-y-6">
      {/* Header & Period Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Faturas</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Gerencie faturas de cartões e todos os boletos incluídos em um só lugar
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setPeriodScope('all')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                periodScope === 'all'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Todos os gastos
            </button>
            <button
              type="button"
              onClick={() => setPeriodScope('month')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                periodScope === 'month'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Por mês
            </button>
          </div>

          {periodScope === 'month' && (
            <>
              <select
                aria-label="Selecionar mês"
                value={selectedMonth}
                onChange={(e) => onChangeMonth(Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {MONTH_NAMES_PT.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Selecionar ano"
                value={selectedYear}
                onChange={(e) => onChangeYear(Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-100 font-mono-tabular focus:border-blue-500 focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </>
          )}

          {unlinkedExpenses.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setLinkFeedback(null);
                setLinkModalOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                linkModalOpen
                  ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                  : 'border-slate-700 hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Puxar de Movimentações ({unlinkedExpenses.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSubscriptions((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              showSubscriptions
                ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                : 'border-slate-700 hover:bg-slate-800 text-slate-200'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            Assinaturas
          </button>

          {selectedCard && (
            <button
              type="button"
              onClick={() => setReconcileOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <Scale className="w-3.5 h-3.5" />
              Conciliar fatura
            </button>
          )}

          <button
            type="button"
            onClick={() => setInvoiceOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              invoiceOpen || attachments.length > 0 || showDetectedCardBox
                ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                : 'border-slate-700 hover:bg-slate-800 text-slate-200'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            Enviar faturas / boletos
          </button>

          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo cartão
          </button>

          <button
            type="button"
            onClick={() => onOpenNewTransaction('expense', BOLETO_OPTION)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-600/10 hover:bg-amber-600/20 text-xs font-medium text-amber-300 transition-colors whitespace-nowrap"
          >
            <Receipt className="w-3.5 h-3.5" />
            Lançar boleto
          </button>

          {cards.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onOpenNewTransaction(
                  'expense',
                  selectedCard?.id || cards[0]?.id
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Lançar no cartão
            </button>
          )}
        </div>
      </div>

      {linkFeedback && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{linkFeedback}</span>
        </div>
      )}

      {showSubscriptions && (
        <SubscriptionsPanel
          uid={uid}
          recurringTransactions={recurringTransactions}
        />
      )}

      {/* Pull Existing Expenses from Movimentações (e.g. PDFs already imported) */}
      {linkModalOpen && (
        <div className="bg-[#111827] border border-blue-500/40 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Puxar despesas de Movimentações para Faturas
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Selecione despesas já salvas em Movimentações para classificar como boleto ou
                vincular a um cartão nesta aba Faturas.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLinkModalOpen(false)}
              className="self-start sm:self-auto text-xs text-slate-400 hover:text-slate-200 px-2 py-1"
            >
              Fechar
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="md:col-span-5 relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
                placeholder="Buscar gasto em Movimentações..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
              />
            </div>

            <div className="md:col-span-4">
              <select
                aria-label="Destino das despesas em Faturas"
                value={resolvedLinkCardId}
                onChange={(e) => setLinkTargetCardId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
              >
                <option value={BOLETO_OPTION}>Incluir como Boletos (aba Faturas)</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    Vincular ao cartão: {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const visibleIds = filteredUnlinkedExpenses.map((t) => t.id);
                  const allSelected =
                    visibleIds.length > 0 && visibleIds.every((id) => linkSelectedIds.has(id));
                  if (allSelected) {
                    setLinkSelectedIds(new Set());
                  } else {
                    setLinkSelectedIds(new Set(visibleIds));
                  }
                }}
                className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap"
              >
                {filteredUnlinkedExpenses.length > 0 &&
                filteredUnlinkedExpenses.every((t) => linkSelectedIds.has(t.id))
                  ? 'Desmarcar tudo'
                  : 'Selecionar tudo'}
              </button>
              <button
                type="button"
                disabled={linkSelectedIds.size === 0 || !resolvedLinkCardId || linkingTx}
                onClick={handleLinkExpensesFromMovimentacoes}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
              >
                {linkingTx
                  ? 'Vinculando...'
                  : `Vincular (${linkSelectedIds.size})`}
              </button>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-800/70 rounded-lg border border-slate-800 bg-[#0B1120]">
            {filteredUnlinkedExpenses.length === 0 ? (
              <p className="p-4 text-xs text-slate-500 text-center">
                Nenhuma despesa sem cartão encontrada com esse filtro.
              </p>
            ) : (
              filteredUnlinkedExpenses.map((tx) => {
                const checked = linkSelectedIds.has(tx.id);
                return (
                  <label
                    key={tx.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-800/40 cursor-pointer text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setLinkSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(tx.id)) next.delete(tx.id);
                            else next.add(tx.id);
                            return next;
                          })
                        }
                        className="rounded border-slate-700 bg-[#111827] text-blue-600"
                      />
                      <span className="font-mono-tabular text-slate-500 shrink-0">
                        {formatDateBR(tx.date)}
                      </span>
                      <span className="text-slate-200 font-medium truncate">{tx.description}</span>
                      <span className="text-slate-500 truncate hidden sm:inline">
                        · {tx.categoryName}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-red-400 font-medium shrink-0">
                      - {formatCurrencyBRL(tx.amountCents)}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Direct PDF/Photo Invoice Uploader (also supports registering a new card from PDF) */}
      {(invoiceOpen ||
        attachments.length > 0 ||
        suggestedItems.length > 0 ||
        showDetectedCardBox) && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleInvoiceFilesAdded(e.dataTransfer.files);
          }}
          className={`bg-[#111827] border rounded-xl p-5 space-y-4 transition-colors ${
            dragging ? 'border-blue-500 bg-blue-950/15' : 'border-slate-800/90'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Cadastrar cartão ou importar gastos via fatura PDF ({attachments.length}/
                {MAX_ATTACHMENTS})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Envie até {MAX_ATTACHMENTS} PDFs, fotos ou planilhas para cadastrar um cartão novo
                automaticamente pela fatura ou lançar gastos em um cartão existente.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInvoiceOpen(false)}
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
            onChange={(e) => handleInvoiceFilesAdded(e.target.files)}
            className="hidden"
          />

          <div
            onClick={() => {
              if (!analyzingInvoice && attachments.length < MAX_ATTACHMENTS) {
                fileInputRef.current?.click();
              }
            }}
            className={`border border-dashed rounded-xl p-4 text-center transition-colors ${
              attachments.length >= MAX_ATTACHMENTS
                ? 'border-slate-800 bg-[#0B1120]/40 cursor-default'
                : 'border-slate-700 hover:border-blue-500/60 bg-[#0B1120]/70 cursor-pointer'
            }`}
          >
            <div className="flex flex-col items-center gap-1.5">
              <Paperclip className="w-5 h-5 text-blue-400" />
              <p className="text-xs font-medium text-slate-200">
                {attachments.length >= MAX_ATTACHMENTS
                  ? `Limite de ${MAX_ATTACHMENTS} arquivos atingido`
                  : `Clique para escolher faturas PDF/fotos ou arraste aqui (${
                      MAX_ATTACHMENTS - attachments.length
                    } disponíveis)`}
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
                      disabled={analyzingInvoice}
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

              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  aria-label="Destino da fatura ou boleto PDF"
                  value={resolvedInvoiceCardId}
                  disabled={analyzingInvoice}
                  onChange={(e) => setInvoiceCardId(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                >
                  <option value={NEW_CARD_OPTION}>
                    Identificar pela fatura / boleto (automático)
                  </option>
                  <option value={BOLETO_OPTION}>
                    Importar como Boletos (entra na aba Faturas)
                  </option>
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      Lançar no cartão: {c.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={analyzingInvoice}
                    onClick={() => setAttachments([])}
                    className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-40 text-xs text-slate-300"
                  >
                    Limpar
                  </button>
                  <button
                    type="button"
                    disabled={analyzingInvoice}
                    onClick={handleAnalyzeInvoiceFiles}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {analyzingInvoice
                      ? batchProgress || 'Analisando...'
                      : resolvedInvoiceCardId === BOLETO_OPTION
                      ? 'Extrair boletos'
                      : resolvedInvoiceCardId === NEW_CARD_OPTION
                      ? 'Ler fatura ou boleto'
                      : 'Extrair para o cartão'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {invoiceError && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {invoiceError}
            </div>
          )}

          {detectedCardSuccess && (
            <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{detectedCardSuccess}</span>
            </div>
          )}

          {invoiceSummary && (
            <div className="p-3 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
              <span className="whitespace-pre-wrap">{invoiceSummary}</span>
              {!showDetectedCardBox && lastDetectedCardCandidate && (
                <button
                  type="button"
                  onClick={() => applyDetectedCardToBox(lastDetectedCardCandidate)}
                  className="text-blue-400 hover:text-blue-300 underline font-medium whitespace-nowrap"
                >
                  Cadastrar como novo cartão
                </button>
              )}
            </div>
          )}

          {showDetectedCardBox && (
            <div className="bg-[#0B1120] border border-emerald-500/40 rounded-xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    Cartão identificado na fatura
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Confira ou ajuste os dados extraídos do PDF antes de cadastrar o cartão.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDetectedCardBox(false)}
                  className="self-start sm:self-auto text-xs text-slate-400 hover:text-slate-200 px-2 py-1"
                >
                  Dispensar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-4">
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Nome do cartão *
                  </label>
                  <input
                    type="text"
                    value={detectedCardName}
                    onChange={(e) => setDetectedCardName(e.target.value)}
                    maxLength={50}
                    placeholder="Ex.: Nubank"
                    className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Final (4 dígitos)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={detectedLastDigits}
                    onChange={(e) =>
                      setDetectedLastDigits(e.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    maxLength={4}
                    placeholder="4821"
                    className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Bandeira</label>
                  <select
                    value={detectedBrand}
                    onChange={(e) => setDetectedBrand(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                  >
                    {CARD_BRANDS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Limite (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={detectedLimitInput}
                    onChange={(e) => setDetectedLimitInput(e.target.value)}
                    placeholder="5.000,00"
                    className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  />
                </div>

                <div className="lg:col-span-1">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Fecha</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={detectedClosingDay}
                    onChange={(e) => setDetectedClosingDay(e.target.value)}
                    placeholder="5"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  />
                </div>

                <div className="lg:col-span-1">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Vence</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={detectedDueDay}
                    onChange={(e) => setDetectedDueDay(e.target.value)}
                    placeholder="12"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-slate-400 mr-1">Cor:</span>
                  {CARD_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDetectedColor(preset)}
                      className={`w-6 h-6 rounded-md flex items-center justify-center border transition-transform ${
                        detectedColor === preset ? 'border-white scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: preset }}
                      aria-label={`Selecionar cor ${preset}`}
                    >
                      {detectedColor === preset && <Check className="w-3 h-3 text-white" />}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingDetectedCard}
                    onClick={() => handleSaveDetectedCard(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 whitespace-nowrap"
                  >
                    {savingDetectedCard ? 'Salvando...' : 'Cadastrar só o cartão'}
                  </button>
                  {suggestedItems.some((item) => item.selected && !item.saved) && (
                    <button
                      type="button"
                      disabled={savingDetectedCard}
                      onClick={() => handleSaveDetectedCard(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {savingDetectedCard
                        ? 'Cadastrando...'
                        : `Cadastrar cartão e salvar gastos (${
                            suggestedItems.filter((item) => item.selected && !item.saved).length
                          })`}
                    </button>
                  )}
                </div>
              </div>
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
              if (chosenId === BOLETO_OPTION) {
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
          />
        </div>
      )}

      {/* Create / Edit Card Form */}
      {formOpen && (
        <form
          onSubmit={handleSaveCard}
          className="bg-[#111827] border border-blue-500/40 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              {editingCardId ? 'Editar cartão' : 'Cadastrar novo cartão'}
            </h2>
            <div className="flex items-center gap-3">
              {!editingCardId && (
                <button
                  type="button"
                  onClick={openCreateFromPdf}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Preencher enviando fatura PDF
                </button>
              )}
              <button
                type="button"
                onClick={resetCardForm}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
                Fechar
              </button>
            </div>
          </div>

          {cardError && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {cardError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Nome do cartão *
              </label>
              <input
                type="text"
                value={cardName}
                onChange={(e) => setCardName(e.target.value)}
                maxLength={50}
                placeholder="Ex.: Nubank Roxinho"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Final (4 dígitos)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={lastDigits}
                onChange={(e) => setLastDigits(e.target.value.replace(/\D/g, '').slice(0, 4))}
                maxLength={4}
                placeholder="Ex.: 4821"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Bandeira</label>
              <select
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                {CARD_BRANDS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-3">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Limite (R$ opcional)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                placeholder="Ex.: 5.000,00"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Dia fechamento
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={closingDay}
                onChange={(e) => setClosingDay(e.target.value)}
                placeholder="Ex.: 5"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Dia vencimento
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={dueDay}
                onChange={(e) => setDueDay(e.target.value)}
                placeholder="Ex.: 12"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="lg:col-span-5">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Cor</label>
              <div className="flex flex-wrap gap-2 py-1.5">
                {CARD_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setColor(preset)}
                    className={`w-7 h-7 rounded-md flex items-center justify-center border transition-transform ${
                      color === preset ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: preset }}
                    aria-label={`Selecionar cor ${preset}`}
                  >
                    {color === preset && <Check className="w-3.5 h-3.5 text-white" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-3 flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={resetCardForm}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingCard}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
              >
                {savingCard ? 'Salvando...' : editingCardId ? 'Atualizar cartão' : 'Salvar cartão'}
              </button>
            </div>
          </div>
        </form>
      )}

      {!formOpen && cardError && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {cardError}
        </div>
      )}

      {/* Faturas & Boletos Selector Strip */}
      {cards.length === 0 && allBoletoExpenses.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-blue-600/15 border border-blue-500/30 mx-auto flex items-center justify-center text-blue-400">
            <Receipt className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Nenhuma fatura ou boleto cadastrado ainda
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Envie PDFs de faturas ou boletos, lance um boleto diretamente ou cadastre um cartão de
              crédito para acompanhar tudo aqui em Faturas.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={openCreateFromPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              Enviar fatura ou boleto PDF
            </button>
            <button
              type="button"
              onClick={() => onOpenNewTransaction('expense', BOLETO_OPTION)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-amber-500/40 bg-amber-600/10 hover:bg-amber-600/20 text-xs font-medium text-amber-300 transition-colors"
            >
              <Receipt className="w-3.5 h-3.5" />
              Lançar boleto
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Cadastrar cartão
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* "All Faturas" selector tile (Cartões + Boletos) */}
          <div
            onClick={() => {
              setSelectedCardId('all');
              setCustomPayOpen(false);
              setCustomPayAmountInput('');
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSelectedCardId('all');
                setCustomPayOpen(false);
                setCustomPayAmountInput('');
              }
            }}
            className={`text-left bg-[#111827] border rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 cursor-pointer ${
              effectiveSelectedCardId === 'all'
                ? 'border-blue-500 bg-blue-950/20'
                : 'border-slate-800/90 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-100">Todas as faturas</p>
                  <p className="text-xs text-slate-400">
                    {cards.length} {cards.length === 1 ? 'cartão' : 'cartões'} ·{' '}
                    {allBoletoExpenses.length}{' '}
                    {allBoletoExpenses.length === 1 ? 'boleto' : 'boletos'}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div>
                <p className="text-[11px] text-slate-400">
                  Total em faturas · {periodLabel}
                </p>
                <p className="font-mono-tabular text-lg font-semibold text-red-400 mt-0.5">
                  {formatCurrencyBRL(
                    allInvoiceExpenses
                      .filter((tx) => periodScope === 'all' || tx.date.startsWith(monthKey))
                      .reduce((sum, tx) => sum + tx.amountCents, 0)
                  )}
                </p>
              </div>

              {(() => {
                const allCardsPayable = cards.reduce(
                  (sum, c) => sum + (cardStats.get(c.id)?.payableCents ?? 0),
                  0
                );
                const allPayable = allCardsPayable + boletoStats.payableCents;
                const allCardsPaid = cards.reduce(
                  (sum, c) =>
                    sum +
                    (periodScope === 'month'
                      ? cardStats.get(c.id)?.monthPaidCents ?? 0
                      : cardStats.get(c.id)?.allTimePaidCents ?? 0),
                  0
                );
                const allBoletosPaid =
                  periodScope === 'month'
                    ? boletoStats.monthPaidCents
                    : boletoStats.allTimePaidCents;
                const allPaid = allCardsPaid + allBoletosPaid;
                if (allPayable > 0) {
                  return (
                    <button
                      type="button"
                      disabled={reconcilingInvoice}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePayAllOpenInvoices();
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 disabled:opacity-50 text-xs font-medium text-emerald-300 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {reconcilingCardId === 'all'
                        ? 'Pagando...'
                        : `Pagar todas (${formatCurrencyBRL(allPayable)})`}
                    </button>
                  );
                }
                if (allPaid > 0) {
                  return (
                    <p className="text-[11px] font-medium text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      Todas as faturas pagas
                    </p>
                  );
                }
                return null;
              })()}
            </div>
          </div>

          {/* Dedicated "Boletos" Tile */}
          <div
            onClick={() => {
              setSelectedCardId(BOLETOS_TAB_ID);
              setCustomPayOpen(false);
              setCustomPayAmountInput('');
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSelectedCardId(BOLETOS_TAB_ID);
                setCustomPayOpen(false);
                setCustomPayAmountInput('');
              }
            }}
            className={`text-left bg-[#111827] border rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 cursor-pointer ${
              isBoletosSelected
                ? 'border-amber-500 bg-amber-950/20'
                : 'border-slate-800/90 hover:border-slate-700'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-amber-600/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-100 truncate">Boletos</p>
                  <p className="text-xs text-slate-400 truncate font-mono-tabular">
                    {boletoStats.periodCount}{' '}
                    {boletoStats.periodCount === 1 ? 'boleto' : 'boletos'} · {periodLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenNewTransaction('expense', BOLETO_OPTION);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-amber-300 hover:bg-slate-800 shrink-0"
                aria-label="Incluir novo boleto"
                title="Incluir novo boleto"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2">
              <div>
                <p className="font-mono-tabular text-lg font-semibold text-slate-100">
                  {formatCurrencyBRL(boletoStats.periodTotalCents)}
                </p>
                <p className="text-[11px] text-slate-400 font-mono-tabular">
                  Em aberto: {formatCurrencyBRL(boletoStats.payableCents)}
                  {boletoStats.futureTotalCents > 0
                    ? ` · Futuros: ${formatCurrencyBRL(boletoStats.futureTotalCents)}`
                    : ''}
                </p>
                {(boletoStats.overdueCount > 0 || boletoStats.dueSoonCount > 0) && (
                  <p className="text-[11px] font-mono-tabular mt-0.5 flex flex-wrap items-center gap-x-2">
                    {boletoStats.overdueCount > 0 && (
                      <span className="text-red-400 font-medium">
                        {boletoStats.overdueCount}{' '}
                        {boletoStats.overdueCount === 1 ? 'vencido' : 'vencidos'} (
                        {formatCurrencyBRL(boletoStats.overdueCents)})
                      </span>
                    )}
                    {boletoStats.dueSoonCount > 0 && (
                      <span className="text-amber-300 font-medium">
                        {boletoStats.dueSoonCount}{' '}
                        {boletoStats.dueSoonCount === 1 ? 'vence logo' : 'vencem logo'}
                      </span>
                    )}
                  </p>
                )}
              </div>

              {boletoStats.payableCents > 0 ? (
                <button
                  type="button"
                  disabled={reconcilingInvoice}
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePayAllOpenBoletos();
                  }}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 disabled:opacity-50 text-xs font-medium text-emerald-300 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  {reconcilingCardId === BOLETOS_TAB_ID
                    ? 'Pagando...'
                    : `Pagar boletos (${formatCurrencyBRL(boletoStats.payableCents)})`}
                </button>
              ) : (periodScope === 'month'
                  ? boletoStats.monthPaidCents
                  : boletoStats.allTimePaidCents) > 0 ? (
                <p className="text-[11px] font-medium text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Boletos pagos
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Todos os boletos incluídos entram aqui
                </p>
              )}
            </div>
          </div>

          {/* Individual Card Tiles */}
          {cards.map((card) => {
            const st = cardStats.get(card.id) || {
              periodTotalCents: 0,
              periodCount: 0,
              monthTotalCents: 0,
              monthPaidCents: 0,
              upToRefTotalCents: 0,
              upToRefPaidCents: 0,
              futureTotalCents: 0,
              allTimeTotalCents: 0,
              allTimePaidCents: 0,
              unpaidMonthCents: 0,
              currentOpenCents: 0,
              allTimeOpenCents: 0,
              payableCents: 0,
              allTimeCount: 0,
            };
            const isSelected = effectiveSelectedCardId === card.id;
            const committed = st.allTimeOpenCents;
            const limitPct =
              card.limitCents > 0
                ? Math.min(100, Math.round((committed / card.limitCents) * 100))
                : 0;
            const limitBarColor =
              limitPct >= 95 ? 'bg-red-500' : limitPct >= 75 ? 'bg-amber-500' : 'bg-blue-500';

            return (
              <div
                key={card.id}
                onClick={() => {
                  setSelectedCardId(card.id);
                  setCustomPayOpen(false);
                  setCustomPayAmountInput('');
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedCardId(card.id);
                    setCustomPayOpen(false);
                    setCustomPayAmountInput('');
                  }
                }}
                className={`bg-[#111827] border rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 cursor-pointer ${
                  isSelected
                    ? 'border-blue-500 bg-blue-950/20'
                    : 'border-slate-800/90 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-8 rounded-sm shrink-0"
                      style={{ backgroundColor: card.color }}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-100 truncate">{card.name}</p>
                      <p className="text-xs text-slate-400 truncate font-mono-tabular">
                        {card.brand}
                        {card.lastDigits ? ` · •••• ${card.lastDigits}` : ''}
                      </p>
                    </div>
                  </div>

                  {confirmDeleteCardId === card.id ? (
                    <div
                      className="flex items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={deletingCard}
                        onClick={() => handleDeleteCard(card.id)}
                        className="text-xs font-medium text-red-400 hover:text-red-300"
                      >
                        Excluir
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCardId(null)}
                        className="text-xs text-slate-400 hover:text-slate-200"
                      >
                        Não
                      </button>
                    </div>
                  ) : (
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditCardForm(card)}
                        className="p-1 rounded-md text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                        aria-label={`Editar cartão ${card.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCardId(card.id)}
                        className="p-1 rounded-md text-slate-400 hover:text-red-400 hover:bg-slate-800"
                        aria-label={`Excluir cartão ${card.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono-tabular text-lg font-semibold text-slate-100">
                      {formatCurrencyBRL(st.periodTotalCents)}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono-tabular">
                      {st.periodCount} {st.periodCount === 1 ? 'gasto' : 'gastos'}
                    </span>
                  </div>

                  {card.limitCents > 0 ? (
                    <div className="space-y-1">
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${limitBarColor}`}
                          style={{ width: `${limitPct}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-400 font-mono-tabular flex justify-between gap-2">
                        <span>Em aberto: {formatCurrencyBRL(st.payableCents)}</span>
                        <span>Lim.: {formatCurrencyBRL(card.limitCents)}</span>
                      </p>
                      {limitPct >= 80 && (
                        <p className="text-[11px] text-amber-300 flex items-center gap-1 font-medium">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>Limite em {limitPct}%</span>
                        </p>
                      )}
                      {st.futureTotalCents > 0 && (
                        <p className="text-[11px] text-blue-300 font-mono-tabular">
                          Futuras: {formatCurrencyBRL(st.futureTotalCents)}
                        </p>
                      )}
                      {card.closingDay > 0 && (
                        <p className="text-[10px] text-slate-400 font-mono-tabular">
                          Fecha dia {card.closingDay} · Melhor compra: dia{' '}
                          {card.closingDay >= 31 ? 1 : card.closingDay + 1}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 font-mono-tabular">
                      {card.closingDay > 0 || card.dueDay > 0
                        ? `${card.closingDay > 0 ? `Fecha dia ${card.closingDay} (melhor dia: ${card.closingDay >= 31 ? 1 : card.closingDay + 1})` : ''}${
                            card.closingDay > 0 && card.dueDay > 0 ? ' · ' : ''
                          }${card.dueDay > 0 ? `Vence dia ${card.dueDay}` : ''}`
                        : `Em aberto: ${formatCurrencyBRL(st.payableCents)}`}
                    </p>
                  )}

                  {st.payableCents > 0 ? (
                    <button
                      type="button"
                      disabled={reconcilingInvoice}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePayCardInvoice(card, st.payableCents, referenceMonthKey);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 disabled:opacity-50 text-xs font-medium text-emerald-300 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {reconcilingCardId === card.id
                        ? 'Pagando...'
                        : `Pagar fatura (${formatCurrencyBRL(st.payableCents)})`}
                    </button>
                  ) : (periodScope === 'month' ? st.monthPaidCents : st.allTimePaidCents) > 0 ? (
                    <p className="text-[11px] font-medium text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      Fatura paga
                    </p>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* KPI Strip for Selected Scope / Period */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">
            Total gasto (
            {selectedCard
              ? selectedCard.name
              : isBoletosSelected
              ? 'Boletos'
              : 'todas as faturas'}
            )
          </p>
          <p className="font-mono-tabular text-xl font-semibold text-red-400 mt-1">
            {formatCurrencyBRL(summary.totalCents)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">{periodLabel}</p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">
            {isBoletosSelected
              ? 'Boletos lançados'
              : selectedCard
              ? 'Compras no cartão'
              : 'Lançamentos em faturas'}
          </p>
          <p className="font-mono-tabular text-xl font-semibold text-slate-100 mt-1">
            {summary.count}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {summary.count === 1 ? 'lançamento encontrado' : 'lançamentos encontrados'}
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
          <p className="text-xs text-slate-400">Futuros comprometidos</p>
          <p className="font-mono-tabular text-xl font-semibold text-blue-400 mt-1">
            {formatCurrencyBRL(summary.futureSpendForCard)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            A vencer após {getFullMonthLabel(selectedYear, selectedMonth)}
          </p>
        </div>

        {isBoletosSelected ? (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
            <p className="text-xs text-slate-400">Boletos em aberto ({periodLabel})</p>
            <p
              className={`font-mono-tabular text-xl font-semibold mt-1 ${
                summary.payableTotalForScope > 0 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {formatCurrencyBRL(summary.payableTotalForScope)}
            </p>
            <p className="text-[11px] text-slate-500 font-mono-tabular mt-1">
              Pagos: {formatCurrencyBRL(summary.totalPaidForScope)}
            </p>
          </div>
        ) : (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4">
            <p className="text-xs text-slate-400">
              Limite disponível real ({getFullMonthLabel(selectedYear, selectedMonth)})
            </p>
            {summary.totalLimitCents > 0 ? (
              <>
                <p
                  className={`font-mono-tabular text-xl font-semibold mt-1 ${
                    summary.totalLimitCents - summary.committedLimitCents >= 0
                      ? 'text-emerald-400'
                      : 'text-red-400'
                  }`}
                >
                  {formatCurrencyBRL(summary.totalLimitCents - summary.committedLimitCents)}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                  de {formatCurrencyBRL(summary.totalLimitCents)} · em aberto (cartões):{' '}
                  {formatCurrencyBRL(summary.committedLimitCents)}
                </p>
              </>
            ) : (
              <>
                <p className="font-mono-tabular text-xl font-semibold text-slate-300 mt-1">—</p>
                <p className="text-[11px] text-slate-500 mt-1">Limite não configurado</p>
              </>
            )}
          </div>
        )}
      </div>

      {/* Conciliação de Pagamento de Fatura / Boletos */}
      {(cards.length > 0 || allBoletoExpenses.length > 0) &&
        (summary.totalSpendForScope > 0 ||
          summary.totalPaidForScope > 0 ||
          summary.allTimeOpenForScope > 0 ||
          invoicePaidMsg) && (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-100">
                  {selectedCard
                    ? `Conciliação da fatura · ${selectedCard.name}`
                    : isBoletosSelected
                    ? 'Pagamento de Boletos'
                    : 'Conciliação de faturas · Cartões e Boletos'}
                  {periodScope === 'month'
                    ? ` (${getFullMonthLabel(selectedYear, selectedMonth)})`
                    : ' (Valor total atual)'}
                </p>
                <p className="text-xs text-slate-400 font-mono-tabular">
                  Total lançado: {formatCurrencyBRL(summary.totalSpendForScope)} · Pago/conciliado:{' '}
                  <span className="text-emerald-400">
                    {formatCurrencyBRL(summary.totalPaidForScope)}
                  </span>{' '}
                  · Em aberto:{' '}
                  <span
                    className={
                      summary.payableTotalForScope > 0 ? 'text-amber-400' : 'text-emerald-400'
                    }
                  >
                    {formatCurrencyBRL(summary.payableTotalForScope)}
                  </span>
                  {!selectedCard &&
                    !isBoletosSelected &&
                    (summary.openCardsCount > 0 || summary.openBoletosCount > 0) && (
                      <span className="text-slate-500">
                        {' '}
                        (
                        {[
                          summary.openCardsCount > 0
                            ? `${summary.openCardsCount} ${
                                summary.openCardsCount === 1
                                  ? 'cartão em aberto'
                                  : 'cartões em aberto'
                              }`
                            : null,
                          summary.openBoletosCount > 0
                            ? `${summary.openBoletosCount} ${
                                summary.openBoletosCount === 1
                                  ? 'boleto em aberto'
                                  : 'boletos em aberto'
                              }`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        )
                      </span>
                    )}
                </p>
                {invoicePaidMsg && (
                  <p className="text-xs text-emerald-300 flex items-center gap-1.5 pt-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    {invoicePaidMsg}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {selectedCard ? (
                  <>
                    {summary.payableTotalForScope > 0 ? (
                      <button
                        type="button"
                        disabled={reconcilingInvoice}
                        onClick={() =>
                          handlePayCardInvoice(
                            selectedCard,
                            summary.payableTotalForScope,
                            referenceMonthKey
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {reconcilingCardId === selectedCard.id
                          ? 'Conciliando...'
                          : periodScope === 'month'
                          ? `Pagar fatura do mês (${formatCurrencyBRL(summary.payableTotalForScope)})`
                          : `Pagar valor total atual (${formatCurrencyBRL(summary.payableTotalForScope)})`}
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        Fatura conciliada
                      </span>
                    )}

                    {periodScope === 'month' &&
                      summary.currentOpenSpendCents > summary.payableTotalForScope && (
                        <button
                          type="button"
                          disabled={reconcilingInvoice}
                          onClick={() =>
                            handlePayCardInvoice(
                              selectedCard,
                              summary.currentOpenSpendCents,
                              referenceMonthKey
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-600/10 hover:bg-emerald-600/20 disabled:opacity-50 text-xs font-medium text-emerald-300 transition-colors whitespace-nowrap shrink-0"
                        >
                          Pagar valor total atual ({formatCurrencyBRL(summary.currentOpenSpendCents)})
                        </button>
                      )}

                    {summary.allTimeOpenForScope > summary.payableTotalForScope && (
                      <button
                        type="button"
                        disabled={reconcilingInvoice}
                        onClick={() =>
                          handlePayCardInvoice(
                            selectedCard,
                            summary.allTimeOpenForScope,
                            referenceMonthKey
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
                      >
                        Quitar total com futuras ({formatCurrencyBRL(summary.allTimeOpenForScope)})
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const nextOpen = !customPayOpen;
                        setCustomPayOpen(nextOpen);
                        if (nextOpen && summary.payableTotalForScope > 0) {
                          setCustomPayAmountInput(
                            formatCentsForInput(summary.payableTotalForScope)
                          );
                        }
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300 whitespace-nowrap shrink-0"
                    >
                      {customPayOpen ? 'Cancelar valor' : 'Outro valor'}
                    </button>
                  </>
                ) : isBoletosSelected ? (
                  boletoStats.payableIds.length > 0 ? (
                    <button
                      type="button"
                      disabled={reconcilingInvoice}
                      onClick={handlePayAllOpenBoletos}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {reconcilingCardId === BOLETOS_TAB_ID
                        ? 'Marcando como pagos...'
                        : `Marcar boletos como pagos (${formatCurrencyBRL(boletoStats.payableCents)})`}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Boletos pagos
                    </span>
                  )
                ) : summary.payableTotalForScope > 0 ? (
                  <button
                    type="button"
                    disabled={reconcilingInvoice}
                    onClick={handlePayAllOpenInvoices}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {reconcilingCardId === 'all'
                      ? 'Conciliando...'
                      : `Pagar todas as faturas (${formatCurrencyBRL(summary.payableTotalForScope)})`}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Todas as faturas conciliadas
                  </span>
                )}
              </div>
            </div>

            {selectedCard && customPayOpen && (
              <form
                onSubmit={handlePayCustomInvoice}
                className="pt-3 border-t border-slate-800/80 flex flex-wrap items-end gap-2.5"
              >
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Valor pago na fatura de {selectedCard.name} (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={customPayAmountInput}
                    onChange={(e) => setCustomPayAmountInput(e.target.value)}
                    placeholder="0,00"
                    className="w-44 px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  />
                </div>
                <button
                  type="submit"
                  disabled={reconcilingInvoice}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
                >
                  {reconcilingInvoice ? 'Registrando...' : 'Confirmar pagamento'}
                </button>
              </form>
            )}
          </div>
        )}

      {/* Calendário de 6 meses + Simulador "Cabe essa parcela?" */}
      {!selectedCard && !isBoletosSelected ? (
        <FutureCommitmentsPanel calendar={futureCalendar} cards={cards} />
      ) : (
        upcomingMonths.some((m) => m.totalCents > 0) && (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Projeção das próximas faturas (
                  {selectedCard ? selectedCard.name : 'Boletos'})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Parcelas e boletos já lançados para os próximos 4 meses
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {upcomingMonths.map((m) => (
                <div
                  key={m.key}
                  className="p-3 rounded-lg bg-[#0B1120] border border-slate-800/80 space-y-1"
                >
                  <p className="text-xs text-slate-400">{m.label}</p>
                  <p className="font-mono-tabular text-base font-semibold text-slate-100">
                    {formatCurrencyBRL(m.totalCents)}
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono-tabular">
                    {m.count} {m.count === 1 ? 'lançamento' : 'lançamentos'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )
      )}

      {/* Category Breakdown */}
      {summary.categoriesBreakdown.length > 0 && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              {isBoletosSelected
                ? 'Boletos por categoria'
                : 'Gastos por categoria em faturas'}
            </h2>
            <span className="text-xs text-slate-500 font-mono-tabular">
              {summary.categoriesBreakdown.length}{' '}
              {summary.categoriesBreakdown.length === 1 ? 'categoria' : 'categorias'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
            {summary.categoriesBreakdown.map((cat) => {
              const pct =
                summary.totalCents > 0
                  ? Math.round((cat.totalCents / summary.totalCents) * 100)
                  : 0;
              return (
                <div key={cat.categoryId} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 text-slate-200 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate">{cat.categoryName}</span>
                      <span className="text-slate-500 font-mono-tabular">({cat.count})</span>
                    </span>
                    <span className="font-mono-tabular text-slate-200 shrink-0">
                      {formatCurrencyBRL(cat.totalCents)}{' '}
                      <span className="text-slate-500">({pct}%)</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, backgroundColor: cat.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Invoice & Boleto Expenses List */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              {selectedCard
                ? `Fatura do cartão ${selectedCard.name}`
                : isBoletosSelected
                ? 'Boletos incluídos'
                : 'Todas as faturas e boletos'}
            </h2>
            <p className="text-xs text-slate-400">
              {filteredExpenses.length}{' '}
              {filteredExpenses.length === 1 ? 'lançamento exibido' : 'lançamentos exibidos'} ·{' '}
              {periodLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar em faturas e boletos..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 placeholder:text-slate-600"
              />
            </div>

            <select
              aria-label="Filtrar faturas por categoria"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
            >
              <option value="all">Todas as categorias</option>
              {expenseCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Status Filter Segmented Bar */}
        <div className="px-4 py-2.5 border-b border-slate-800/70 flex flex-wrap items-center gap-1.5 bg-[#0B1120]/40">
          {(
            [
              { id: 'all', label: 'Todos', count: statusCounts.all },
              { id: 'open', label: 'Em aberto', count: statusCounts.open },
              { id: 'overdue', label: 'Vencidos', count: statusCounts.overdue },
              { id: 'due_soon', label: 'Vencem em breve', count: statusCounts.due_soon },
              { id: 'paid', label: 'Pagos', count: statusCounts.paid },
            ] as const
          ).map((item) => {
            const active = statusFilter === item.id;
            const alertTone =
              item.id === 'overdue' && item.count > 0
                ? 'text-red-400'
                : item.id === 'due_soon' && item.count > 0
                ? 'text-amber-300'
                : '';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 font-mono-tabular ${
                  active
                    ? 'bg-slate-800 text-white'
                    : `text-slate-400 hover:text-slate-200 ${alertTone}`
                }`}
              >
                {item.label} ({item.count})
              </button>
            );
          })}
        </div>

        {txActionError && (
          <div className="m-4 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
            {txActionError}
          </div>
        )}

        {filteredExpenses.length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <p className="text-sm text-slate-300">
              {isBoletosSelected
                ? 'Nenhum boleto encontrado neste filtro.'
                : 'Nenhum lançamento de fatura ou boleto encontrado neste filtro.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Ao lançar uma despesa como boleto, selecionar um cartão ou importar PDFs/boletos no
              Assistente IA, eles aparecerão automaticamente aqui em Faturas.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onOpenNewTransaction('expense', BOLETO_OPTION)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-600/10 hover:bg-amber-600/20 text-xs font-medium text-amber-300 transition-colors"
              >
                <Receipt className="w-3.5 h-3.5" />
                Lançar boleto
              </button>
              {cards.length > 0 && !isBoletosSelected && (
                <button
                  type="button"
                  onClick={() => onOpenNewTransaction('expense', defaultCardForNewTx)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Lançar gasto no cartão
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 px-5 font-medium">Data</th>
                  <th className="py-3 px-4 font-medium">Descrição</th>
                  <th className="py-3 px-4 font-medium">Origem</th>
                  <th className="py-3 px-4 font-medium">Categoria</th>
                  <th className="py-3 px-4 font-medium text-right">Valor</th>
                  <th className="py-3 px-5 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {filteredExpenses.map((tx) => {
                  const isBoleto = isBoletoTransaction(tx);
                  const linkedCard = tx.cardId ? cardMap.get(tx.cardId) : undefined;
                  const resolvedCardName = linkedCard?.name || tx.cardName || 'Cartão';
                  const resolvedCardColor = linkedCard?.color || '#64748B';

                  return (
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
                      <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                        {isBoleto ? (
                          (() => {
                            const dueSt = getBoletoDueStatus(tx, today);
                            const days = diffDaysISO(tx.date, today);
                            const label =
                              dueSt === 'paid'
                                ? 'Pago'
                                : dueSt === 'overdue'
                                ? `Vencido há ${Math.abs(days)}d`
                                : dueSt === 'due_soon'
                                ? days === 0
                                  ? 'Vence hoje'
                                  : `Vence em ${days}d`
                                : 'Em aberto';
                            const tone =
                              dueSt === 'paid'
                                ? 'text-emerald-400'
                                : dueSt === 'overdue'
                                ? 'text-red-400 font-medium'
                                : dueSt === 'due_soon'
                                ? 'text-amber-300 font-medium'
                                : 'text-slate-400';
                            return (
                              <span className="inline-flex items-center gap-1.5">
                                <Receipt
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    dueSt === 'overdue'
                                      ? 'text-red-400'
                                      : dueSt === 'paid'
                                      ? 'text-emerald-400'
                                      : 'text-amber-400'
                                  }`}
                                />
                                <span>Boleto</span>
                                <span aria-hidden="true" className="text-slate-600">
                                  ·
                                </span>
                                <span className={tone}>{label}</span>
                              </span>
                            );
                          })()
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-sm shrink-0"
                              style={{ backgroundColor: resolvedCardColor }}
                            />
                            <span>{resolvedCardName}</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                        {tx.categoryName}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-right font-medium text-red-400 whitespace-nowrap">
                        - {formatCurrencyBRL(tx.amountCents)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {confirmDeleteTxId === tx.id ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={deletingTx}
                              onClick={() => handleDeleteTx(tx.id)}
                              className="text-xs font-medium text-red-400 hover:text-red-300"
                            >
                              {tx.installmentGroupId ? 'Só esta' : 'Confirmar'}
                            </button>
                            {tx.installmentGroupId && (
                              <button
                                type="button"
                                disabled={deletingTx}
                                onClick={() => handleDeleteInstallmentSeries(tx.installmentGroupId!)}
                                className="text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap"
                              >
                                Toda série ({transactions.filter((item) => item.installmentGroupId === tx.installmentGroupId).length})
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTxId(null)}
                              className="text-xs text-slate-400 hover:text-slate-200"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {isBoleto && (
                              <button
                                type="button"
                                disabled={togglingBoletoId === tx.id}
                                onClick={() => handleToggleBoletoPaid(tx)}
                                className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                                  tx.boletoPaid
                                    ? 'border-emerald-500/40 bg-emerald-600/15 text-emerald-300 hover:bg-emerald-600/25'
                                    : 'border-amber-500/40 bg-amber-600/10 text-amber-300 hover:bg-amber-600/20'
                                }`}
                                title={
                                  tx.boletoPaid
                                    ? 'Marcar boleto como em aberto'
                                    : 'Marcar boleto como pago'
                                }
                              >
                                {togglingBoletoId === tx.id
                                  ? '...'
                                  : tx.boletoPaid
                                  ? 'Pago'
                                  : 'Pagar'}
                              </button>
                            )}
                            {tx.hasReceipt && (
                              <button
                                type="button"
                                onClick={() => setReceiptPreviewTx(tx)}
                                className="p-1.5 rounded-lg text-sky-400 hover:text-sky-300 hover:bg-slate-800 cursor-pointer"
                                aria-label="Ver comprovante"
                                title="Ver comprovante anexado"
                              >
                                <Paperclip className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEditTransaction(tx)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800"
                              aria-label="Editar lançamento"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRequestDeleteTx(tx)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800"
                              aria-label="Excluir lançamento"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <CardReceiptLightbox
        uid={uid}
        transaction={receiptPreviewTx}
        onClose={() => setReceiptPreviewTx(null)}
      />

      {selectedCard && (
        <InvoiceReconciliationModal
          open={reconcileOpen}
          onClose={() => setReconcileOpen(false)}
          uid={uid}
          card={selectedCard}
          monthKey={referenceMonthKey}
          cardTransactions={allCardExpenses}
          categories={categories}
        />
      )}
    </div>
  );
}
