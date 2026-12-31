import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Mic,
  MicOff,
  Paperclip,
  RefreshCw,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatUserErrorMessage,
  getFullMonthLabel,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import { parseQuickEntry } from '../lib/quickParser';
import { normalizeMatchText } from '../lib/importIntelligence';
import {
  createInstallmentTransactionsBatch,
  createTransaction,
  deleteTransactionReceipt,
  getTransactionReceipt,
  saveTransactionReceipt,
  updateInstallmentSeriesBatch,
  updateTransaction,
} from '../services/firestoreService';
import {
  Category,
  CategoryRule,
  CreditCard,
  SpendingGroupPreference,
  SupportedCurrency,
  Transaction,
  TransactionType,
  Wallet,
} from '../types/finance';

export interface TransactionModalPrefill {
  date?: string;
  description?: string;
  amountCents?: number;
  type?: TransactionType;
}

interface TransactionModalProps {
  open: boolean;
  uid: string;
  categories: Category[];
  cards: CreditCard[];
  wallets?: Wallet[];
  transactions?: Transaction[];
  categoryRules?: CategoryRule[];
  prefill?: TransactionModalPrefill | null;
  editingTransaction: Transaction | null;
  defaultType?: TransactionType;
  defaultCardId?: string;
  startInVoiceMode?: boolean;
  onClose: () => void;
}

const DEFAULT_RATES: Record<Exclude<SupportedCurrency, 'BRL'>, string> = {
  USD: '5,80',
  EUR: '6,30',
};

function addOneMonthISO(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  const maxDay = new Date(nextYear, nextMonth, 0).getDate();
  const clamped = Math.min(d, maxDay);
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

async function compressImageToDataUrl(file: File): Promise<{
  dataUrl: string;
  mimeType: 'image/jpeg';
  fileName: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      el.src = objectUrl;
    });

    const maxSide = 1100;
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Falha ao preparar compressão da imagem.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let quality = 0.72;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > 420000 && quality > 0.35) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > 440000) {
      throw new Error('A imagem ficou grande demais. Tente uma foto menor ou recortada.');
    }
    return {
      dataUrl,
      mimeType: 'image/jpeg',
      fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg',
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function TransactionModal({
  open,
  uid,
  categories,
  cards,
  wallets = [],
  transactions = [],
  categoryRules = [],
  prefill = null,
  editingTransaction,
  defaultType = 'expense',
  defaultCardId = '',
  startInVoiceMode = false,
  onClose,
}: TransactionModalProps) {
  const [type, setType] = useState<TransactionType>(defaultType);
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [currency, setCurrency] = useState<SupportedCurrency>('BRL');
  const [fxRateInput, setFxRateInput] = useState('5,80');
  const [fxLoading, setFxLoading] = useState(false);
  const [fxSource, setFxSource] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [cardId, setCardId] = useState('');
  const [walletId, setWalletId] = useState('');
  const [isTransfer, setIsTransfer] = useState(false);
  const [spendingGroup, setSpendingGroup] = useState<SpendingGroupPreference>('auto');
  const [date, setDate] = useState(getTodaySaoPauloISO());
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [installmentsCount, setInstallmentsCount] = useState<number>(1);
  const [amountMode, setAmountMode] = useState<'total' | 'installment'>('total');
  const [seriesScope, setSeriesScope] = useState<'single' | 'future' | 'all'>('single');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick phrase / voice entry
  const [quickText, setQuickText] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // Receipt image attachment
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [receiptFileName, setReceiptFileName] = useState<string>('');
  const [receiptDirty, setReceiptDirty] = useState<'unchanged' | 'new' | 'delete'>('unchanged');
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const userTouchedCategoryRef = useRef(false);
  const autoAppliedRuleIdRef = useRef<string | null>(null);

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === type),
    [categories, type]
  );

  const seriesSiblings = useMemo(() => {
    if (!editingTransaction?.installmentGroupId) return [];
    return transactions
      .filter((t) => t.installmentGroupId === editingTransaction.installmentGroupId)
      .sort((a, b) => (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0));
  }, [editingTransaction, transactions]);

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    setErrorMsg(null);
    setQuickText('');
    setVoiceFeedback(null);
    setSeriesScope('single');
    setReceiptDirty('unchanged');
    setReceiptPreview(null);
    setReceiptFileName('');
    setFxSource(null);
    setTagDraft('');

    if (editingTransaction) {
      setType(editingTransaction.type);
      setDescription(editingTransaction.description);
      setTags(Array.isArray(editingTransaction.tags) ? editingTransaction.tags : []);
      if (
        editingTransaction.originalCurrency &&
        editingTransaction.originalCurrency !== 'BRL' &&
        editingTransaction.originalAmountCents
      ) {
        setCurrency(editingTransaction.originalCurrency);
        setAmountInput(formatCentsForInput(editingTransaction.originalAmountCents));
        const impliedRate =
          editingTransaction.amountCents / editingTransaction.originalAmountCents;
        setFxRateInput(impliedRate.toFixed(2).replace('.', ','));
      } else {
        setCurrency('BRL');
        setAmountInput(formatCentsForInput(editingTransaction.amountCents));
        setFxRateInput('5,80');
      }
      setCategoryId(editingTransaction.categoryId);
      setCardId(
        editingTransaction.type === 'expense'
          ? editingTransaction.cardId || (editingTransaction.isBoleto ? '__boleto__' : '')
          : ''
      );
      setWalletId(editingTransaction.walletId || '');
      setIsTransfer(Boolean(editingTransaction.isTransfer));
      setSpendingGroup(
        editingTransaction.type === 'expense' ? editingTransaction.spendingGroup || 'auto' : 'auto'
      );
      setDate(editingTransaction.date);
      setNotes(editingTransaction.notes || '');
      setInstallmentsCount(1);
      setAmountMode('total');

      if (editingTransaction.hasReceipt) {
        setLoadingReceipt(true);
        getTransactionReceipt(uid, editingTransaction.id)
          .then((rec) => {
            if (rec) {
              setReceiptPreview(rec.dataUrl);
              setReceiptFileName(rec.fileName);
            }
          })
          .catch(() => {})
          .finally(() => setLoadingReceipt(false));
      }
    } else {
      const nextType = prefill?.type ?? defaultType;
      userTouchedCategoryRef.current = false;
      autoAppliedRuleIdRef.current = null;
      setType(nextType);
      setDescription(prefill?.description ?? '');
      setAmountInput(
        prefill?.amountCents && prefill.amountCents > 0
          ? formatCentsForInput(prefill.amountCents)
          : ''
      );
      setCurrency('BRL');
      setFxRateInput('5,80');
      setDate(prefill?.date && /^\d{4}-\d{2}-\d{2}$/.test(prefill.date) ? prefill.date : getTodaySaoPauloISO());
      setNotes('');
      setTags([]);
      const firstCat = categories.find((c) => c.type === nextType);
      setCategoryId(firstCat?.id || '');
      setCardId(nextType === 'expense' ? defaultCardId || '' : '');
      setWalletId('');
      setIsTransfer(false);
      setSpendingGroup('auto');
      setInstallmentsCount(1);
      setAmountMode('total');
      if (startInVoiceMode) {
        setTimeout(() => handleToggleVoice(), 200);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingTransaction, defaultType, defaultCardId, startInVoiceMode, uid, prefill]);

  // Auto-apply category rule (category + tags) when typing description on a new transaction
  useEffect(() => {
    if (!open || editingTransaction || categoryRules.length === 0) return;
    const normDesc = normalizeMatchText(description);
    if (normDesc.length < 3) return;
    const sorted = [...categoryRules].sort(
      (a, b) => normalizeMatchText(b.pattern).length - normalizeMatchText(a.pattern).length
    );
    const matched = sorted.find((r) => {
      if (r.type !== type) return false;
      const p = normalizeMatchText(r.pattern);
      return p.length >= 2 && normDesc.includes(p);
    });
    if (!matched || autoAppliedRuleIdRef.current === matched.id) return;
    autoAppliedRuleIdRef.current = matched.id;

    if (!userTouchedCategoryRef.current) {
      const validCat = filteredCategories.find((c) => c.id === matched.categoryId);
      if (validCat) setCategoryId(validCat.id);
    }
    if (type === 'expense' && !cardId && matched.cardId) {
      const validCard = cards.find((c) => c.id === matched.cardId);
      if (validCard) setCardId(validCard.id);
    }
    if (Array.isArray(matched.tags) && matched.tags.length > 0) {
      setTags((prev) => Array.from(new Set([...prev, ...matched.tags!])).slice(0, 10));
    }
  }, [description, type, open, editingTransaction, categoryRules, filteredCategories, cards, cardId]);

  useEffect(() => {
    if (!open) return;
    const stillValid = filteredCategories.some((c) => c.id === categoryId);
    if (!stillValid) {
      setCategoryId(filteredCategories[0]?.id || '');
    }
  }, [type, filteredCategories, categoryId, open]);

  const parsedInputCents = useMemo(() => parseBRLInputToCents(amountInput), [amountInput]);

  const parsedRate = useMemo(() => {
    const clean = fxRateInput.replace(/\s+/g, '').replace(',', '.');
    const n = Number.parseFloat(clean);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }, [fxRateInput]);

  const effectiveAmountBRLCents = useMemo(() => {
    if (!parsedInputCents) return null;
    if (currency === 'BRL') return parsedInputCents;
    return Math.max(1, Math.round(parsedInputCents * parsedRate));
  }, [parsedInputCents, currency, parsedRate]);

  const isInstallmentFlow = !editingTransaction && type === 'expense' && installmentsCount > 1;

  // Automatic next-month suggestion when card closing day <= purchase day
  const selectedCardObj = useMemo(
    () =>
      type === 'expense' && cardId && cardId !== '__boleto__'
        ? cards.find((c) => c.id === cardId)
        : undefined,
    [type, cardId, cards]
  );

  const closingShiftHint = useMemo(() => {
    if (editingTransaction || !selectedCardObj || !selectedCardObj.closingDay) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const purchaseDay = Number(date.slice(8, 10));
    if (purchaseDay >= selectedCardObj.closingDay) {
      const nextDate = addOneMonthISO(date);
      const nextYear = Number(nextDate.slice(0, 4));
      const nextMonth = Number(nextDate.slice(5, 7));
      return {
        closingDay: selectedCardObj.closingDay,
        cardName: selectedCardObj.name,
        nextDate,
        nextLabel: getFullMonthLabel(nextYear, nextMonth),
      };
    }
    return null;
  }, [editingTransaction, selectedCardObj, date]);

  const impactPreview = useMemo(() => {
    if (
      !open ||
      type !== 'expense' ||
      isTransfer ||
      !effectiveAmountBRLCents ||
      effectiveAmountBRLCents <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      return null;
    }

    const targetMonthKey = date.slice(0, 7);
    const targetYear = Number(date.slice(0, 4));
    const targetMonth = Number(date.slice(5, 7));
    const monthLabel = getFullMonthLabel(targetYear, targetMonth);

    const monthHitCents =
      isInstallmentFlow && amountMode === 'total'
        ? Math.round(effectiveAmountBRLCents / installmentsCount)
        : effectiveAmountBRLCents;

    let monthIncomeCents = 0;
    let monthExpenseCents = 0;
    let catSpentCents = 0;

    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.id === editingTransaction?.id) continue;
      if (!tx.date.startsWith(targetMonthKey)) continue;
      if (tx.type === 'income') {
        monthIncomeCents += tx.amountCents;
      } else {
        monthExpenseCents += tx.amountCents;
        if (tx.categoryId === categoryId) {
          catSpentCents += tx.amountCents;
        }
      }
    }

    const selectedCat = filteredCategories.find((c) => c.id === categoryId);
    const limitCents = selectedCat?.monthlyLimitCents ?? 0;
    let budgetPreview: {
      categoryName: string;
      afterCents: number;
      limitCents: number;
      pct: number;
      status: 'ok' | 'warning' | 'exceeded';
    } | null = null;

    if (selectedCat && limitCents > 0) {
      const afterCents = catSpentCents + monthHitCents;
      const pct = Math.round((afterCents / limitCents) * 100);
      budgetPreview = {
        categoryName: selectedCat.name,
        afterCents,
        limitCents,
        pct,
        status: afterCents > limitCents ? 'exceeded' : pct >= 80 ? 'warning' : 'ok',
      };
    }

    const afterResultCents = monthIncomeCents - (monthExpenseCents + monthHitCents);
    const pushesNegative = monthIncomeCents > 0 && afterResultCents < 0;

    if (!budgetPreview && !pushesNegative) return null;

    return {
      monthLabel,
      budgetPreview,
      pushesNegative,
      afterResultCents,
    };
  }, [
    open,
    type,
    isTransfer,
    effectiveAmountBRLCents,
    date,
    isInstallmentFlow,
    amountMode,
    installmentsCount,
    transactions,
    editingTransaction,
    categoryId,
    filteredCategories,
  ]);

  if (!open) return null;

  const applyQuickPhrase = (text: string) => {
    const parsed = parseQuickEntry(text, categories, cards);
    setType(parsed.type);
    if (parsed.description) setDescription(parsed.description);
    if (parsed.amountCents) {
      setCurrency('BRL');
      setAmountInput(formatCentsForInput(parsed.amountCents));
    }
    if (parsed.date) setDate(parsed.date);
    if (parsed.categoryId) setCategoryId(parsed.categoryId);
    if (parsed.cardId) setCardId(parsed.cardId);
    if (parsed.installments && parsed.installments >= 2) {
      setInstallmentsCount(parsed.installments);
      setAmountMode('total');
    }
    setVoiceFeedback('Campos preenchidos automaticamente. Confira e clique em Cadastrar.');
  };

  const fetchLiveFxRate = async (targetCurrency: Exclude<SupportedCurrency, 'BRL'>) => {
    setFxLoading(true);
    setFxSource(null);
    try {
      const res = await fetch('/api/fx-rate');
      if (!res.ok) throw new Error('Falha ao consultar cotação');
      const data = (await res.json()) as { USD?: number; EUR?: number; source?: string };
      const val = targetCurrency === 'USD' ? data.USD : data.EUR;
      if (typeof val === 'number' && val > 0) {
        setFxRateInput(val.toFixed(2).replace('.', ','));
        setFxSource(data.source === 'awesomeapi' ? 'Cotação atualizada agora' : 'Cotação de referência');
      }
    } catch {
      setFxSource('Não foi possível atualizar agora — edite manualmente');
    } finally {
      setFxLoading(false);
    }
  };

  const addTagFromDraft = (raw: string) => {
    const pieces = raw
      .split(',')
      .map((s) =>
        s
          .trim()
          .replace(/^#+/, '')
          .toLowerCase()
          .replace(/\s+/g, '-')
          .slice(0, 24)
      )
      .filter(Boolean);
    if (pieces.length === 0) return;
    setTags((prev) => {
      const set = new Set(prev);
      for (const p of pieces) {
        if (set.size >= 10) break;
        set.add(p);
      }
      return Array.from(set);
    });
    setTagDraft('');
  };

  const handleToggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SpeechCtor =
      (window as unknown as Record<string, new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      }>).SpeechRecognition ||
      (window as unknown as Record<string, new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      }>).webkitSpeechRecognition;

    if (!SpeechCtor) {
      setVoiceFeedback('Seu navegador não suporta ditado por voz. Digite a frase acima.');
      return;
    }

    const rec = new SpeechCtor();
    rec.lang = 'pt-BR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript || '';
      if (spoken) {
        setQuickText(spoken);
        applyQuickPhrase(spoken);
      }
    };
    rec.onerror = () => {
      setVoiceFeedback('Não foi possível capturar o áudio. Tente digitar a frase.');
      setListening(false);
    };
    rec.onend = () => {
      setListening(false);
    };
    recognitionRef.current = rec;
    setListening(true);
    setVoiceFeedback('Ouvindo... diga ex.: "gastei 45,90 no ifood hoje no nubank".');
    rec.start();
  };

  const handleReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Envie uma foto ou imagem (JPG, PNG ou WEBP) como comprovante.');
      return;
    }
    try {
      const compressed = await compressImageToDataUrl(file);
      setReceiptPreview(compressed.dataUrl);
      setReceiptFileName(compressed.fileName);
      setReceiptDirty('new');
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao comprimir comprovante.'));
    } finally {
      if (receiptInputRef.current) receiptInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      setErrorMsg('Informe uma descrição para a movimentação.');
      return;
    }

    if (!parsedInputCents || !effectiveAmountBRLCents) {
      setErrorMsg('Informe um valor numérico maior que zero (ex.: 150,00).');
      return;
    }

    if (currency !== 'BRL' && parsedRate <= 0) {
      setErrorMsg('Informe uma cotação válida maior que zero.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setErrorMsg('Selecione uma data válida.');
      return;
    }

    const chosenCategory = filteredCategories.find((c) => c.id === categoryId);
    if (!chosenCategory) {
      setErrorMsg('Selecione uma categoria válida para este tipo de movimentação.');
      return;
    }

    const isBoletoSelected = type === 'expense' && !isTransfer && cardId === '__boleto__';
    const chosenCard =
      type === 'expense' && !isTransfer && cardId && cardId !== '__boleto__'
        ? cards.find((c) => c.id === cardId)
        : undefined;
    const chosenWallet = walletId ? wallets.find((w) => w.id === walletId) : undefined;
    const resolvedCardId = chosenCard?.id || '';
    const resolvedCardName = chosenCard?.name || '';

    setSaving(true);
    try {
      let savedTxId = editingTransaction?.id || '';
      if (editingTransaction) {
        await updateTransaction(uid, editingTransaction.id, {
          description: trimmedDesc,
          amountCents: effectiveAmountBRLCents,
          type,
          categoryId: chosenCategory.id,
          categoryName: chosenCategory.name,
          date,
          notes,
          cardId: resolvedCardId,
          cardName: resolvedCardName,
          walletId: chosenWallet?.id || '',
          walletName: chosenWallet?.name || '',
          isTransfer,
          isBoleto: isBoletoSelected,
          boletoPaid: isBoletoSelected ? Boolean(editingTransaction.boletoPaid) : false,
          spendingGroup: type === 'expense' ? spendingGroup : 'auto',
          originalCurrency: currency,
          originalAmountCents: currency !== 'BRL' ? parsedInputCents : 0,
          tags,
        });

        if (editingTransaction.installmentGroupId && seriesScope !== 'single') {
          const targetIds = seriesSiblings
            .filter((s) =>
              seriesScope === 'all'
                ? s.id !== editingTransaction.id
                : (s.installmentNumber ?? 0) > (editingTransaction.installmentNumber ?? 0)
            )
            .map((s) => s.id);
          if (targetIds.length > 0) {
            await updateInstallmentSeriesBatch(uid, targetIds, {
              amountCents: effectiveAmountBRLCents,
              categoryId: chosenCategory.id,
              categoryName: chosenCategory.name,
              cardId: resolvedCardId,
              cardName: resolvedCardName,
              spendingGroup: type === 'expense' ? spendingGroup : 'auto',
              notes,
            });
          }
        }
      } else if (isInstallmentFlow) {
        await createInstallmentTransactionsBatch(
          uid,
          {
            description: trimmedDesc,
            amountCents: effectiveAmountBRLCents,
            type,
            categoryId: chosenCategory.id,
            categoryName: chosenCategory.name,
            date,
            notes,
            cardId: resolvedCardId,
            cardName: resolvedCardName,
            isBoleto: isBoletoSelected,
            spendingGroup: type === 'expense' ? spendingGroup : 'auto',
          },
          installmentsCount,
          amountMode === 'total'
        );
      } else {
        savedTxId =
          (await createTransaction(uid, {
            description: trimmedDesc,
            amountCents: effectiveAmountBRLCents,
            type,
            categoryId: chosenCategory.id,
            categoryName: chosenCategory.name,
            date,
            notes,
            cardId: resolvedCardId,
            cardName: resolvedCardName,
            walletId: chosenWallet?.id || '',
            walletName: chosenWallet?.name || '',
            isTransfer,
            isBoleto: isBoletoSelected,
            spendingGroup: type === 'expense' ? spendingGroup : 'auto',
            originalCurrency: currency,
            originalAmountCents: currency !== 'BRL' ? parsedInputCents : 0,
            hasReceipt: receiptDirty === 'new' && Boolean(receiptPreview),
            tags,
          })) || '';
      }

      if (savedTxId && receiptDirty === 'new' && receiptPreview) {
        await saveTransactionReceipt(uid, savedTxId, {
          fileName: receiptFileName || 'comprovante.jpg',
          mimeType: 'image/jpeg',
          dataUrl: receiptPreview,
        });
      } else if (savedTxId && receiptDirty === 'delete') {
        await deleteTransactionReceipt(uid, savedTxId);
      }

      onClose();
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao salvar movimentação. Tente novamente.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-100">
            {editingTransaction ? 'Editar movimentação' : 'Nova movimentação'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick phrase / voice entry bar */}
        {!editingTransaction && (
          <div className="rounded-xl border border-slate-800 bg-[#0B1120] p-3 space-y-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <input
                type="text"
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (quickText.trim()) applyQuickPhrase(quickText);
                  }
                }}
                placeholder='Fale ou digite: "gastei 45,90 no ifood ontem"'
                className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none"
              />
              <button
                type="button"
                onClick={handleToggleVoice}
                className={`p-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  listening
                    ? 'border-red-500/60 bg-red-600/20 text-red-300'
                    : 'border-slate-700 hover:bg-slate-800 text-slate-300'
                }`}
                aria-label="Ditar lançamento por voz"
                title="Ditar por voz"
              >
                {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                disabled={!quickText.trim()}
                onClick={() => applyQuickPhrase(quickText)}
                className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[11px] font-medium text-white cursor-pointer"
              >
                Preencher
              </button>
            </div>
            {voiceFeedback && <p className="text-[11px] text-slate-400">{voiceFeedback}</p>}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Type Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B1120] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setType('expense')}
              className={`py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                type === 'expense'
                  ? 'bg-red-600/20 text-red-400 border border-red-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Despesa
            </button>
            <button
              type="button"
              onClick={() => {
                setType('income');
                setInstallmentsCount(1);
                setIsTransfer(false);
              }}
              className={`py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                type === 'income'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Receita
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Descrição *</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={120}
              placeholder={type === 'income' ? 'Ex.: Salário mensal' : 'Ex.: Supermercado ou Notebook'}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          {/* Amount + Currency + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Moeda</label>
              <select
                value={currency}
                onChange={(e) => {
                  const next = e.target.value as SupportedCurrency;
                  setCurrency(next);
                  if (next !== 'BRL') {
                    setFxRateInput(DEFAULT_RATES[next]);
                    void fetchLiveFxRate(next);
                  } else {
                    setFxSource(null);
                  }
                }}
                className="w-full px-2.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
              >
                <option value="BRL">R$ BRL</option>
                <option value="USD">$ USD</option>
                <option value="EUR">€ EUR</option>
              </select>
            </div>
            <div className="sm:col-span-5">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {isInstallmentFlow && amountMode === 'installment'
                  ? `Parcela (${currency}) *`
                  : isInstallmentFlow
                  ? `Total (${currency}) *`
                  : `Valor (${currency}) *`}
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0,00"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {isInstallmentFlow ? '1ª parcela *' : 'Data *'}
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
              />
            </div>
          </div>

          {currency !== 'BRL' && (
            <div className="rounded-lg border border-blue-500/30 bg-blue-950/20 px-3.5 py-2.5 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-slate-300">Cotação (1 {currency} = R$):</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={fxRateInput}
                    onChange={(e) => setFxRateInput(e.target.value)}
                    className="w-20 px-2 py-1 rounded bg-[#0B1120] border border-slate-700 text-slate-100 font-mono-tabular"
                  />
                  <button
                    type="button"
                    disabled={fxLoading}
                    onClick={() => void fetchLiveFxRate(currency)}
                    className="p-1.5 rounded bg-[#0B1120] border border-slate-700 hover:bg-slate-800 text-slate-300 disabled:opacity-50 cursor-pointer"
                    title="Atualizar cotação"
                    aria-label="Atualizar cotação"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${fxLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
                {effectiveAmountBRLCents && (
                  <span className="font-mono-tabular text-blue-300 font-medium">
                    Convertido: {formatCurrencyBRL(effectiveAmountBRLCents)}
                  </span>
                )}
              </div>
              {fxSource && <p className="text-[11px] text-slate-400">{fxSource}</p>}
            </div>
          )}

          {/* Card closing day shift hint */}
          {closingShiftHint && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <p className="leading-relaxed">
                O cartão <strong>{closingShiftHint.cardName}</strong> fecha dia{' '}
                {closingShiftHint.closingDay}. Essa compra costuma cair em{' '}
                <strong>{closingShiftHint.nextLabel}</strong>.
              </p>
              <button
                type="button"
                onClick={() => setDate(closingShiftHint.nextDate)}
                className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-medium cursor-pointer shrink-0"
              >
                Jogar p/ próxima fatura
              </button>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Categoria *</label>
            <select
              value={categoryId}
              onChange={(e) => {
                userTouchedCategoryRef.current = true;
                setCategoryId(e.target.value);
              }}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            >
              {filteredCategories.length === 0 ? (
                <option value="">Nenhuma categoria disponível</option>
              ) : (
                filteredCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Instant budget ceiling & negative month warning */}
          {impactPreview && (
            <div className="space-y-2">
              {impactPreview.budgetPreview && (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 space-y-1.5 text-xs ${
                    impactPreview.budgetPreview.status === 'exceeded'
                      ? 'bg-red-950/35 border-red-800/70 text-red-200'
                      : impactPreview.budgetPreview.status === 'warning'
                      ? 'bg-amber-950/35 border-amber-800/70 text-amber-200'
                      : 'bg-emerald-950/25 border-emerald-800/60 text-emerald-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {impactPreview.budgetPreview.status === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          impactPreview.budgetPreview.status === 'exceeded'
                            ? 'text-red-400'
                            : 'text-amber-400'
                        }`}
                      />
                    )}
                    <p className="leading-relaxed">
                      {impactPreview.budgetPreview.status === 'exceeded' ? (
                        <>
                          Esse lançamento passa o teto de{' '}
                          <strong>{impactPreview.budgetPreview.categoryName}</strong> em{' '}
                          <span className="font-mono-tabular font-semibold">
                            {formatCurrencyBRL(
                              impactPreview.budgetPreview.afterCents -
                                impactPreview.budgetPreview.limitCents
                            )}
                          </span>{' '}
                          ({impactPreview.budgetPreview.pct}%).
                        </>
                      ) : impactPreview.budgetPreview.status === 'warning' ? (
                        <>
                          Atenção: com esse gasto,{' '}
                          <strong>{impactPreview.budgetPreview.categoryName}</strong> chega a{' '}
                          <span className="font-mono-tabular font-semibold">
                            {impactPreview.budgetPreview.pct}%
                          </span>{' '}
                          do teto ({formatCurrencyBRL(impactPreview.budgetPreview.afterCents)} de{' '}
                          {formatCurrencyBRL(impactPreview.budgetPreview.limitCents)}).
                        </>
                      ) : (
                        <>
                          Dentro do limite de{' '}
                          <strong>{impactPreview.budgetPreview.categoryName}</strong>:{' '}
                          <span className="font-mono-tabular">
                            {formatCurrencyBRL(impactPreview.budgetPreview.afterCents)} de{' '}
                            {formatCurrencyBRL(impactPreview.budgetPreview.limitCents)} (
                            {impactPreview.budgetPreview.pct}%)
                          </span>
                          .
                        </>
                      )}
                    </p>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#0B1120] overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        impactPreview.budgetPreview.status === 'exceeded'
                          ? 'bg-red-500'
                          : impactPreview.budgetPreview.status === 'warning'
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(0, impactPreview.budgetPreview.pct))}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {impactPreview.pushesNegative && (
                <div className="rounded-lg border border-red-800/60 bg-red-950/30 px-3.5 py-2 text-xs text-red-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Com essa despesa, o saldo de {impactPreview.monthLabel} fica negativo em{' '}
                    <span className="font-mono-tabular font-semibold">
                      {formatCurrencyBRL(Math.abs(impactPreview.afterResultCents))}
                    </span>
                    .
                  </p>
                </div>
              )}
            </div>
          )}

          {type === 'expense' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Cartão ou Boleto (aba Faturas)
                </label>
                <select
                  value={cardId}
                  onChange={(e) => setCardId(e.target.value)}
                  disabled={isTransfer}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 disabled:opacity-50"
                >
                  <option value="">Conta / Pix / Dinheiro (sem fatura)</option>
                  <option value="__boleto__">Boleto (entra na aba Faturas)</option>
                  {cards.map((card) => (
                    <option key={card.id} value={card.id}>
                      Cartão: {card.name}
                      {card.lastDigits ? ` (•••• ${card.lastDigits})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tipo de gasto (análise de cortes)
                </label>
                <select
                  value={spendingGroup}
                  onChange={(e) => setSpendingGroup(e.target.value as SpendingGroupPreference)}
                  disabled={isTransfer}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 disabled:opacity-50"
                >
                  <option value="auto">Automático (pela categoria/nome)</option>
                  <option value="essencial">Essencial (necessário)</option>
                  <option value="nao_essencial">Extra (dá para cortar)</option>
                </select>
              </div>
            </div>
          )}

          {/* Wallet / Transfer option */}
          {(wallets.length > 0 || type === 'expense') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Banco (opcional)
                </label>
                {wallets.length > 0 ? (
                  <select
                    value={walletId}
                    onChange={(e) => setWalletId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                  >
                    <option value="">Sem vínculo de banco</option>
                    {wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-[11px] text-slate-500 px-3 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800/80">
                    Nenhum banco cadastrado ainda (adicione em Planejamento → Bancos).
                  </p>
                )}
              </div>

              {type === 'expense' && (
                <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={isTransfer}
                    onChange={(e) => {
                      setIsTransfer(e.target.checked);
                      if (e.target.checked) setCardId('');
                    }}
                    className="mt-0.5 rounded border-slate-700 bg-[#0B1120] text-blue-600"
                  />
                  <span>
                    <span className="font-medium text-slate-200 block">
                      Transferência interna
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Não conta como despesa nos gráficos.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Installment series edit scope */}
          {editingTransaction && editingTransaction.installmentGroupId && seriesSiblings.length > 1 && (
            <div className="rounded-lg border border-blue-500/30 bg-blue-950/20 p-3 space-y-2">
              <p className="text-xs font-medium text-blue-200">
                Esta parcela faz parte de uma série ({editingTransaction.installmentNumber}/
                {editingTransaction.installmentTotal}). Onde aplicar a edição?
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                {[
                  { id: 'single' as const, label: 'Só esta parcela' },
                  { id: 'future' as const, label: 'Esta e as próximas' },
                  { id: 'all' as const, label: 'Todas as parcelas' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSeriesScope(opt.id)}
                    className={`px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                      seriesScope === opt.id
                        ? 'border-blue-400 bg-blue-600/30 text-white'
                        : 'border-slate-700 bg-[#0B1120] text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Installments Option (New Expenses Only) */}
          {!editingTransaction && type === 'expense' && !isTransfer && (
            <div className="p-3.5 rounded-lg bg-[#0B1120] border border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Parcelamento
                  </label>
                  <select
                    value={installmentsCount}
                    onChange={(e) => setInstallmentsCount(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100 font-mono-tabular"
                  >
                    <option value={1}>À vista (1x)</option>
                    {Array.from({ length: 47 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n}>
                        Parcelado em {n}x mensais
                      </option>
                    ))}
                  </select>
                </div>

                {installmentsCount > 1 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      O valor informado é
                    </label>
                    <select
                      value={amountMode}
                      onChange={(e) => setAmountMode(e.target.value as 'total' | 'installment')}
                      className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                    >
                      <option value="total">Valor total da compra</option>
                      <option value="installment">Valor de cada parcela</option>
                    </select>
                  </div>
                )}
              </div>

              {installmentsCount > 1 && effectiveAmountBRLCents && (
                <p className="text-[11px] text-blue-300 font-mono-tabular">
                  {amountMode === 'total'
                    ? `Serão lançadas ${installmentsCount} parcelas mensais de aprox. ${formatCurrencyBRL(
                        Math.round(effectiveAmountBRLCents / installmentsCount)
                      )} (total ${formatCurrencyBRL(effectiveAmountBRLCents)}).`
                    : `Serão lançadas ${installmentsCount} parcelas mensais de ${formatCurrencyBRL(
                        effectiveAmountBRLCents
                      )} (total ${formatCurrencyBRL(effectiveAmountBRLCents * installmentsCount)}).`}
                </p>
              )}
            </div>
          )}

          {/* Receipt / Comprovante attachment */}
          {!isInstallmentFlow && (
            <div className="rounded-lg border border-slate-800 bg-[#0B1120] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                  Comprovante / foto da nota (opcional)
                </span>
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleReceiptChange}
                  className="hidden"
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleReceiptChange}
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 hover:bg-slate-800 text-[11px] text-slate-200 cursor-pointer"
                    title="Abrir câmera para fotografar nota fiscal"
                  >
                    <Camera className="w-3 h-3" />
                    Câmera
                  </button>
                  <button
                    type="button"
                    onClick={() => receiptInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-md border border-slate-700 hover:bg-slate-800 text-[11px] text-slate-200 cursor-pointer"
                  >
                    {receiptPreview ? 'Trocar foto' : 'Anexar foto'}
                  </button>
                  {receiptPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setReceiptPreview(null);
                        setReceiptFileName('');
                        setReceiptDirty('delete');
                      }}
                      className="p-1 rounded-md text-red-400 hover:bg-red-950/40 cursor-pointer"
                      aria-label="Remover comprovante"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {loadingReceipt && (
                <p className="text-[11px] text-slate-500">Carregando comprovante...</p>
              )}
              {receiptPreview && (
                <div className="flex items-center gap-3">
                  <img
                    src={receiptPreview}
                    alt="Prévia do comprovante"
                    className="w-16 h-16 rounded-lg object-cover border border-slate-700"
                  />
                  <p className="text-[11px] text-slate-400 truncate flex-1">
                    {receiptFileName || 'Comprovante anexado'}
                  </p>
                </div>
              )}
            </div>
          )}

          {!isInstallmentFlow && (
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Tag className="w-3.5 h-3.5 text-slate-400" />
                Etiquetas / Tags (opcional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addTagFromDraft(tagDraft);
                    }
                  }}
                  onBlur={() => {
                    if (tagDraft.trim()) addTagFromDraft(tagDraft);
                  }}
                  placeholder="Ex.: viagem, reforma, trabalho (Enter ou vírgula)"
                  className="flex-1 px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => addTagFromDraft(tagDraft)}
                  className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 cursor-pointer"
                >
                  Adicionar
                </button>
              </div>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tags.map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-slate-800 text-blue-300"
                    >
                      #{tg}
                      <button
                        type="button"
                        onClick={() => setTags((prev) => prev.filter((item) => item !== tg))}
                        className="text-slate-400 hover:text-red-300 cursor-pointer"
                        aria-label={`Remover tag ${tg}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Observações (opcional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={300}
              placeholder="Detalhes adicionais sobre este lançamento..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300 transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
            >
              {saving
                ? 'Salvando...'
                : editingTransaction
                ? 'Salvar alterações'
                : isInstallmentFlow
                ? `Lançar ${installmentsCount}x`
                : 'Cadastrar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
