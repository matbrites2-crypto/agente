import { deleteUser, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_CATEGORIES } from '../lib/defaultCategories';
import { getTodaySaoPauloISO } from '../lib/formatters';
import {
  AnnualProvision,
  AssistantConversation,
  AssistantMessage,
  Category,
  CategoryRule,
  ClosingChecklistDoc,
  CreditCard,
  DebtItem,
  FinancialGoal,
  InvestmentItem,
  InvestmentType,
  NetWorthSnapshot,
  RecurringFrequency,
  RecurringTransaction,
  SpendingGroupPreference,
  SupportedCurrency,
  Transaction,
  TransactionReceipt,
  TransactionType,
  UserProfile,
  Wallet,
  WalletKind,
} from '../types/finance';

function normalizeTags(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item || '')
      .trim()
      .replace(/^#+/, '')
      .toLowerCase()
      .replace(/\s+/g, '-')
      .slice(0, 24);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

function computeWalletImpact(tx: {
  amountCents: number;
  type: TransactionType;
  walletId?: string;
  cardId?: string;
  isTransfer?: boolean;
  isInvoicePayment?: boolean;
}): { walletId: string; delta: number } | null {
  const walletId = (tx.walletId || '').trim();
  if (!walletId || tx.cardId || tx.isTransfer || tx.isInvoicePayment) return null;
  const amt = Math.trunc(tx.amountCents || 0);
  if (amt <= 0) return null;
  return {
    walletId,
    delta: tx.type === 'income' ? amt : -amt,
  };
}

function generateSafeId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    return Number((ts as { seconds: number }).seconds) * 1000;
  }
  return 0;
}

export async function ensureUserProfileAndDefaultCategories(user: User): Promise<void> {
  if (!user.uid || !user.emailVerified) return;

  const uid = user.uid;
  const userDocRef = doc(db, 'users', uid);
  const userPath = `users/${uid}`;
  const seguroSyncKey = `nexo_default_cat_seguro_synced_${uid}`;

  try {
    const userSnap = await getDoc(userDocRef);
    const categoriesCol = collection(db, 'users', uid, 'categories');
    const existingCatsSnap = await getDocs(query(categoriesCol, where('uid', '==', uid), limit(100)));

    const needsProfile = !userSnap.exists();
    const needsCategories = existingCatsSnap.empty;

    const seguroSeed = DEFAULT_CATEGORIES.find((c) => c.id === 'cat-exp-seguro');
    let alreadySyncedSeguro = false;
    try {
      alreadySyncedSeguro =
        typeof window !== 'undefined' && window.localStorage.getItem(seguroSyncKey) === '1';
    } catch {
      alreadySyncedSeguro = false;
    }

    const hasSeguro = existingCatsSnap.docs.some(
      (d) =>
        d.id === 'cat-exp-seguro' ||
        String(d.data()?.name || '').trim().toLowerCase() === 'seguro'
    );
    const needsSeguroSeed = !needsCategories && Boolean(seguroSeed) && !hasSeguro && !alreadySyncedSeguro;

    if (!needsProfile && !needsCategories && !needsSeguroSeed) {
      if (hasSeguro && !alreadySyncedSeguro) {
        try {
          window.localStorage.setItem(seguroSyncKey, '1');
        } catch {
          // ignore storage errors
        }
      }
      return;
    }

    const batch = writeBatch(db);
    const displayName =
      (user.displayName && user.displayName.trim().slice(0, 100)) ||
      (user.email ? user.email.split('@')[0].slice(0, 100) : 'Usuário Nexo');
    const email = (user.email || 'usuario@nexofinance.local').slice(0, 254);

    if (needsProfile) {
      batch.set(userDocRef, {
        uid,
        displayName,
        email,
        aiRequestsToday: 0,
        aiLastRequestDate: getTodaySaoPauloISO(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (needsCategories) {
      for (const seed of DEFAULT_CATEGORIES) {
        const catRef = doc(db, 'users', uid, 'categories', seed.id);
        batch.set(catRef, {
          uid,
          name: seed.name,
          type: seed.type,
          color: seed.color,
          isDefault: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else if (needsSeguroSeed && seguroSeed) {
      const catRef = doc(db, 'users', uid, 'categories', seguroSeed.id);
      batch.set(catRef, {
        uid,
        name: seguroSeed.name,
        type: seguroSeed.type,
        color: seguroSeed.color,
        isDefault: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(seguroSyncKey, '1');
      }
    } catch {
      // ignore storage errors
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void
): () => void {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData(snapshot.data() as UserProfile);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function updateUserDisplayName(uid: string, displayName: string): Promise<void> {
  const trimmed = displayName.trim().slice(0, 100);
  if (!trimmed) throw new Error('O nome de exibição não pode estar vazio.');
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: trimmed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserAssistantPersona(
  uid: string,
  assistantName: string,
  assistantAvatar: string
): Promise<void> {
  const cleanName = assistantName.trim().slice(0, 40) || 'NEXO IA';
  const cleanAvatar = assistantAvatar.trim().slice(0, 40) || 'nexo-bot';
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      assistantName: cleanName,
      assistantAvatar: cleanAvatar,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function incrementAiDailyUsage(uid: string, profile: UserProfile | null): Promise<void> {
  const today = getTodaySaoPauloISO();
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    const snap = await getDoc(userRef);
    const serverProfile = snap.exists() ? (snap.data() as UserProfile) : profile;
    const isSameDay = serverProfile?.aiLastRequestDate === today;
    const nextCount = isSameDay ? (serverProfile?.aiRequestsToday ?? 0) + 1 : 1;

    await updateDoc(userRef, {
      aiRequestsToday: nextCount,
      aiLastRequestDate: today,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeCategories(
  uid: string,
  onData: (categories: Category[]) => void
): () => void {
  const path = `users/${uid}/categories`;
  const q = query(collection(db, 'users', uid, 'categories'), where('uid', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Category[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Category, 'id'>),
      }));
      items.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'income' ? -1 : 1;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createCategory(
  uid: string,
  input: {
    name: string;
    type: TransactionType;
    color: string;
    monthlyLimitCents?: number;
    rolloverEnabled?: boolean;
    spendingGroup?: SpendingGroupPreference;
  }
): Promise<string> {
  const id = generateSafeId('cat');
  const path = `users/${uid}/categories/${id}`;
  const cleanName = input.name.trim().slice(0, 40);
  if (!cleanName) throw new Error('Informe o nome da categoria.');

  const safeLimit =
    input.type === 'expense'
      ? Math.max(0, Math.min(100_000_000_000, Math.trunc(input.monthlyLimitCents ?? 0)))
      : 0;
  const safeGroup: SpendingGroupPreference =
    input.type === 'expense' &&
    (input.spendingGroup === 'essencial' || input.spendingGroup === 'nao_essencial')
      ? input.spendingGroup
      : 'auto';

  try {
    await setDoc(doc(db, 'users', uid, 'categories', id), {
      uid,
      name: cleanName,
      type: input.type,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6',
      isDefault: false,
      monthlyLimitCents: safeLimit,
      rolloverEnabled: input.type === 'expense' ? Boolean(input.rolloverEnabled) : false,
      spendingGroup: safeGroup,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCategory(
  uid: string,
  categoryId: string,
  input: {
    name: string;
    type: TransactionType;
    color: string;
    monthlyLimitCents?: number;
    rolloverEnabled?: boolean;
    spendingGroup?: SpendingGroupPreference;
  }
): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  const cleanName = input.name.trim().slice(0, 40);
  if (!cleanName) throw new Error('Informe o nome da categoria.');

  const safeLimit =
    input.type === 'expense'
      ? Math.max(0, Math.min(100_000_000_000, Math.trunc(input.monthlyLimitCents ?? 0)))
      : 0;
  const safeGroup: SpendingGroupPreference =
    input.type === 'expense' &&
    (input.spendingGroup === 'essencial' || input.spendingGroup === 'nao_essencial')
      ? input.spendingGroup
      : 'auto';

  try {
    await updateDoc(doc(db, 'users', uid, 'categories', categoryId), {
      name: cleanName,
      type: input.type,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6',
      monthlyLimitCents: safeLimit,
      rolloverEnabled: input.type === 'expense' ? Boolean(input.rolloverEnabled) : false,
      spendingGroup: safeGroup,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCategoryMonthlyLimit(
  uid: string,
  categoryId: string,
  monthlyLimitCents: number
): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  const safeLimit = Math.max(0, Math.min(100_000_000_000, Math.trunc(monthlyLimitCents)));
  try {
    await updateDoc(doc(db, 'users', uid, 'categories', categoryId), {
      monthlyLimitCents: safeLimit,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCategory(uid: string, categoryId: string): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeTransactions(
  uid: string,
  onData: (transactions: Transaction[]) => void
): () => void {
  const path = `users/${uid}/transactions`;
  const q = query(collection(db, 'users', uid, 'transactions'), where('uid', '==', uid), limit(500));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Transaction[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Transaction, 'id'>),
      }));
      items.sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return toMillis(b.createdAt) - toMillis(a.createdAt);
      });
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function fetchTransactionsWithLimit(
  uid: string,
  maxItems: number
): Promise<{ items: Transaction[]; hasMore: boolean }> {
  const safeLimit = Math.max(500, Math.min(3000, Math.trunc(maxItems)));
  const path = `users/${uid}/transactions`;
  try {
    const q = query(
      collection(db, 'users', uid, 'transactions'),
      where('uid', '==', uid),
      limit(safeLimit)
    );
    const snapshot = await getDocs(q);
    const items: Transaction[] = snapshot.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Transaction, 'id'>),
    }));
    items.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return toMillis(b.createdAt) - toMillis(a.createdAt);
    });
    return {
      items,
      hasMore: snapshot.size >= safeLimit && safeLimit < 3000,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCards(
  uid: string,
  onData: (cards: CreditCard[]) => void
): () => void {
  const path = `users/${uid}/cards`;
  const q = query(collection(db, 'users', uid, 'cards'), where('uid', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CreditCard[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CreditCard, 'id'>),
      }));
      items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createCard(
  uid: string,
  input: {
    name: string;
    lastDigits: string;
    brand: string;
    color: string;
    limitCents: number;
    closingDay: number;
    dueDay: number;
  }
): Promise<string> {
  const id = generateSafeId('card');
  const path = `users/${uid}/cards/${id}`;
  const cleanName = input.name.trim().slice(0, 50);
  if (!cleanName) throw new Error('Informe o nome do cartão.');

  const digitsOnly = input.lastDigits.replace(/\D/g, '').slice(0, 4);
  if (digitsOnly && digitsOnly.length !== 4) {
    throw new Error('Informe os 4 últimos dígitos do cartão ou deixe em branco.');
  }

  const cleanBrand = input.brand.trim().slice(0, 30) || 'Mastercard';
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#2563EB';
  const safeLimit = Math.max(0, Math.min(100_000_000_000, Math.trunc(input.limitCents || 0)));
  const safeClosing = Math.max(0, Math.min(31, Math.trunc(input.closingDay || 0)));
  const safeDue = Math.max(0, Math.min(31, Math.trunc(input.dueDay || 0)));

  try {
    await setDoc(doc(db, 'users', uid, 'cards', id), {
      uid,
      name: cleanName,
      lastDigits: digitsOnly,
      brand: cleanBrand,
      color: cleanColor,
      limitCents: safeLimit,
      closingDay: safeClosing,
      dueDay: safeDue,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCard(
  uid: string,
  cardId: string,
  input: {
    name: string;
    lastDigits: string;
    brand: string;
    color: string;
    limitCents: number;
    closingDay: number;
    dueDay: number;
  }
): Promise<void> {
  const path = `users/${uid}/cards/${cardId}`;
  const cleanName = input.name.trim().slice(0, 50);
  if (!cleanName) throw new Error('Informe o nome do cartão.');

  const digitsOnly = input.lastDigits.replace(/\D/g, '').slice(0, 4);
  if (digitsOnly && digitsOnly.length !== 4) {
    throw new Error('Informe os 4 últimos dígitos do cartão ou deixe em branco.');
  }

  const cleanBrand = input.brand.trim().slice(0, 30) || 'Mastercard';
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#2563EB';
  const safeLimit = Math.max(0, Math.min(100_000_000_000, Math.trunc(input.limitCents || 0)));
  const safeClosing = Math.max(0, Math.min(31, Math.trunc(input.closingDay || 0)));
  const safeDue = Math.max(0, Math.min(31, Math.trunc(input.dueDay || 0)));

  try {
    await updateDoc(doc(db, 'users', uid, 'cards', cardId), {
      name: cleanName,
      lastDigits: digitsOnly,
      brand: cleanBrand,
      color: cleanColor,
      limitCents: safeLimit,
      closingDay: safeClosing,
      dueDay: safeDue,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCard(uid: string, cardId: string): Promise<void> {
  const path = `users/${uid}/cards/${cardId}`;
  try {
    const txSnap = await getDocs(
      query(collection(db, 'users', uid, 'transactions'), where('uid', '==', uid), limit(500))
    );
    const linkedDocs = txSnap.docs.filter((d) => d.data()?.cardId === cardId);

    for (let i = 0; i < linkedDocs.length; i += 400) {
      const chunk = linkedDocs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txDoc of chunk) {
        batch.update(txDoc.ref, {
          cardId: '',
          cardName: '',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'users', uid, 'cards', cardId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createTransaction(
  uid: string,
  input: {
    description: string;
    amountCents: number;
    type: TransactionType;
    categoryId: string;
    categoryName: string;
    date: string;
    notes?: string;
    cardId?: string;
    cardName?: string;
    installmentGroupId?: string;
    installmentNumber?: number;
    installmentTotal?: number;
    isInvoicePayment?: boolean;
    invoiceMonthKey?: string;
    isBoleto?: boolean;
    boletoPaid?: boolean;
    spendingGroup?: SpendingGroupPreference;
    walletId?: string;
    walletName?: string;
    isTransfer?: boolean;
    originalCurrency?: SupportedCurrency;
    originalAmountCents?: number;
    hasReceipt?: boolean;
    tags?: string[];
  }
): Promise<string> {
  const id = generateSafeId('tx');
  const path = `users/${uid}/transactions/${id}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId = input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName = cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const cleanWalletId = input.walletId ? input.walletId.trim().slice(0, 128) : '';
  const cleanWalletName =
    cleanWalletId && input.walletName ? input.walletName.trim().slice(0, 50) : '';
  const cleanTags = normalizeTags(input.tags);
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && !input.isTransfer && Boolean(input.isBoleto);

  const payload: Record<string, unknown> = {
    uid,
    description: cleanDesc,
    amountCents: Math.trunc(input.amountCents),
    type: input.type,
    categoryId: input.categoryId,
    categoryName: input.categoryName.trim().slice(0, 40),
    date: input.date,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (cleanNotes) {
    payload.notes = cleanNotes;
  }
  if (cleanCardId) {
    payload.cardId = cleanCardId;
    if (cleanCardName) {
      payload.cardName = cleanCardName;
    }
  }
  if (cleanWalletId) {
    payload.walletId = cleanWalletId;
    if (cleanWalletName) {
      payload.walletName = cleanWalletName;
    }
  }
  if (input.isTransfer) {
    payload.isTransfer = true;
  }
  if (input.originalCurrency && input.originalCurrency !== 'BRL') {
    payload.originalCurrency = input.originalCurrency;
    if (typeof input.originalAmountCents === 'number' && input.originalAmountCents > 0) {
      payload.originalAmountCents = Math.trunc(input.originalAmountCents);
    }
  }
  if (input.hasReceipt) {
    payload.hasReceipt = true;
  }
  if (cleanTags.length > 0) {
    payload.tags = cleanTags;
  }
  if (input.installmentGroupId) {
    payload.installmentGroupId = input.installmentGroupId.trim().slice(0, 128);
  }
  if (typeof input.installmentNumber === 'number' && input.installmentNumber > 0) {
    payload.installmentNumber = Math.trunc(input.installmentNumber);
  }
  if (typeof input.installmentTotal === 'number' && input.installmentTotal > 0) {
    payload.installmentTotal = Math.trunc(input.installmentTotal);
  }
  if (input.isInvoicePayment) {
    payload.isInvoicePayment = true;
  }
  if (input.invoiceMonthKey && /^\d{4}-\d{2}$/.test(input.invoiceMonthKey)) {
    payload.invoiceMonthKey = input.invoiceMonthKey;
  }
  if (isBoletoFlag) {
    payload.isBoleto = true;
    payload.boletoPaid = Boolean(input.boletoPaid);
  }
  if (
    input.type === 'expense' &&
    (input.spendingGroup === 'essencial' || input.spendingGroup === 'nao_essencial')
  ) {
    payload.spendingGroup = input.spendingGroup;
  }

  try {
    const impact = computeWalletImpact({
      amountCents: input.amountCents,
      type: input.type,
      walletId: cleanWalletId,
      cardId: cleanCardId,
      isTransfer: input.isTransfer,
      isInvoicePayment: input.isInvoicePayment,
    });
    if (impact) {
      const walletRef = doc(db, 'users', uid, 'wallets', impact.walletId);
      const walletSnap = await getDoc(walletRef);
      if (walletSnap.exists()) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'users', uid, 'transactions', id), payload);
        batch.update(walletRef, {
          balanceCents: increment(impact.delta),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        return id;
      }
    }
    await setDoc(doc(db, 'users', uid, 'transactions', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createInvoicePaymentsBatch(
  uid: string,
  payments: Array<{
    cardId: string;
    cardName: string;
    amountCents: number;
    categoryId: string;
    categoryName: string;
    date: string;
    invoiceMonthKey: string;
    description: string;
    notes?: string;
  }>
): Promise<number> {
  const validPayments = payments.filter((p) => p.cardId && p.amountCents > 0);
  if (validPayments.length === 0) return 0;

  const path = `users/${uid}/transactions`;
  let createdCount = 0;

  try {
    for (let i = 0; i < validPayments.length; i += 400) {
      const chunk = validPayments.slice(i, i + 400);
      const batch = writeBatch(db);

      for (const item of chunk) {
        const txId = generateSafeId('tx');
        const payload: Record<string, unknown> = {
          uid,
          description: item.description.trim().slice(0, 120),
          amountCents: Math.trunc(item.amountCents),
          type: 'expense',
          categoryId: item.categoryId,
          categoryName: item.categoryName.trim().slice(0, 40),
          date: item.date,
          cardId: item.cardId.trim().slice(0, 128),
          cardName: item.cardName.trim().slice(0, 50),
          isInvoicePayment: true,
          invoiceMonthKey: /^\d{4}-\d{2}$/.test(item.invoiceMonthKey)
            ? item.invoiceMonthKey
            : item.date.slice(0, 7),
          notes: (item.notes || 'Conciliação de pagamento de fatura (sem duplicar despesas)')
            .trim()
            .slice(0, 300),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(doc(db, 'users', uid, 'transactions', txId), payload);
      }

      await batch.commit();
      createdCount += chunk.length;
    }
    return createdCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createInstallmentTransactionsBatch(
  uid: string,
  input: {
    description: string;
    amountCents: number; // total purchase amount if splitTotal=true, or per-installment if splitTotal=false
    type: TransactionType;
    categoryId: string;
    categoryName: string;
    date: string; // YYYY-MM-DD of 1st installment
    notes?: string;
    cardId?: string;
    cardName?: string;
    isBoleto?: boolean;
    spendingGroup?: SpendingGroupPreference;
  },
  totalInstallments: number,
  splitTotalAmount: boolean
): Promise<number> {
  const safeCount = Math.max(2, Math.min(120, Math.trunc(totalInstallments)));
  const totalInput = Math.trunc(input.amountCents);
  if (!Number.isFinite(totalInput) || totalInput <= 0) {
    throw new Error('Informe um valor válido maior que zero.');
  }

  const perInstallment = splitTotalAmount ? Math.floor(totalInput / safeCount) : totalInput;
  const remainder = splitTotalAmount ? totalInput - perInstallment * safeCount : 0;
  if (perInstallment <= 0) {
    throw new Error('O valor por parcela deve ser de pelo menos R$ 0,01.');
  }

  const [startYearStr, startMonthStr, startDayStr] = input.date.split('-');
  const startYear = Number(startYearStr);
  const startMonth = Number(startMonthStr);
  const startDay = Number(startDayStr);
  if (!startYear || !startMonth || !startDay) {
    throw new Error('Selecione uma data válida para a primeira parcela.');
  }

  const groupId = generateSafeId('inst');
  const cleanBaseDesc = input.description.trim().slice(0, 105);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId = input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName = cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && Boolean(input.isBoleto);
  const path = `users/${uid}/transactions`;

  const docsData: Array<{ id: string; payload: Record<string, unknown> }> = [];
  for (let i = 0; i < safeCount; i++) {
    const zeroBasedMonth = (startMonth - 1) + i;
    const year = startYear + Math.floor(zeroBasedMonth / 12);
    const month = (zeroBasedMonth % 12) + 1;
    const maxDayInMonth = new Date(year, month, 0).getDate();
    const clampedDay = Math.min(startDay, maxDayInMonth);
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    const amountCents = i === 0 ? perInstallment + remainder : perInstallment;
    const installmentNumber = i + 1;

    const payload: Record<string, unknown> = {
      uid,
      description: `${cleanBaseDesc} (${installmentNumber}/${safeCount})`.slice(0, 120),
      amountCents,
      type: input.type,
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim().slice(0, 40),
      date: dateStr,
      installmentGroupId: groupId,
      installmentNumber,
      installmentTotal: safeCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (cleanNotes) payload.notes = cleanNotes;
    if (cleanCardId) {
      payload.cardId = cleanCardId;
      if (cleanCardName) payload.cardName = cleanCardName;
    }
    if (isBoletoFlag) {
      payload.isBoleto = true;
      payload.boletoPaid = false;
    }
    if (
      input.type === 'expense' &&
      (input.spendingGroup === 'essencial' || input.spendingGroup === 'nao_essencial')
    ) {
      payload.spendingGroup = input.spendingGroup;
    }

    docsData.push({ id: generateSafeId('tx'), payload });
  }

  try {
    for (let i = 0; i < docsData.length; i += 400) {
      const chunk = docsData.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.set(doc(db, 'users', uid, 'transactions', item.id), item.payload);
      }
      await batch.commit();
    }
    return docsData.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateTransaction(
  uid: string,
  transactionId: string,
  input: {
    description: string;
    amountCents: number;
    type: TransactionType;
    categoryId: string;
    categoryName: string;
    date: string;
    notes?: string;
    cardId?: string;
    cardName?: string;
    isBoleto?: boolean;
    boletoPaid?: boolean;
    spendingGroup?: SpendingGroupPreference;
    walletId?: string;
    walletName?: string;
    isTransfer?: boolean;
    originalCurrency?: SupportedCurrency;
    originalAmountCents?: number;
    hasReceipt?: boolean;
    tags?: string[];
  }
): Promise<void> {
  const path = `users/${uid}/transactions/${transactionId}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId = input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName = cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const cleanWalletId = input.walletId ? input.walletId.trim().slice(0, 128) : '';
  const cleanWalletName =
    cleanWalletId && input.walletName ? input.walletName.trim().slice(0, 50) : '';
  const cleanTags = normalizeTags(input.tags);
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && !input.isTransfer && Boolean(input.isBoleto);
  const safeGroup: SpendingGroupPreference =
    input.type === 'expense' &&
    (input.spendingGroup === 'essencial' || input.spendingGroup === 'nao_essencial')
      ? input.spendingGroup
      : 'auto';

  const updates: Record<string, unknown> = {
    description: cleanDesc,
    amountCents: Math.trunc(input.amountCents),
    type: input.type,
    categoryId: input.categoryId,
    categoryName: input.categoryName.trim().slice(0, 40),
    date: input.date,
    notes: cleanNotes,
    cardId: cleanCardId,
    cardName: cleanCardName,
    walletId: cleanWalletId,
    walletName: cleanWalletName,
    isTransfer: Boolean(input.isTransfer),
    isBoleto: isBoletoFlag,
    boletoPaid: isBoletoFlag ? Boolean(input.boletoPaid) : false,
    spendingGroup: safeGroup,
    updatedAt: serverTimestamp(),
  };

  if (input.originalCurrency) {
    updates.originalCurrency = input.originalCurrency;
    updates.originalAmountCents =
      input.originalCurrency !== 'BRL' && typeof input.originalAmountCents === 'number'
        ? Math.max(0, Math.trunc(input.originalAmountCents))
        : 0;
  }
  if (typeof input.hasReceipt === 'boolean') {
    updates.hasReceipt = input.hasReceipt;
  }
  if (input.tags !== undefined) {
    updates.tags = cleanTags;
  }

  try {
    const txRef = doc(db, 'users', uid, 'transactions', transactionId);
    const prevSnap = await getDoc(txRef);
    const prevData = prevSnap.exists() ? (prevSnap.data() as Transaction) : null;
    const prevImpact = prevData ? computeWalletImpact(prevData) : null;
    const nextImpact = computeWalletImpact({
      amountCents: input.amountCents,
      type: input.type,
      walletId: cleanWalletId,
      cardId: cleanCardId,
      isTransfer: input.isTransfer,
      isInvoicePayment: prevData?.isInvoicePayment,
    });

    const walletDeltas = new Map<string, number>();
    if (prevImpact) {
      walletDeltas.set(prevImpact.walletId, (walletDeltas.get(prevImpact.walletId) || 0) - prevImpact.delta);
    }
    if (nextImpact) {
      walletDeltas.set(nextImpact.walletId, (walletDeltas.get(nextImpact.walletId) || 0) + nextImpact.delta);
    }

    const activeDeltas: Array<{ walletId: string; delta: number }> = [];
    for (const [wId, delta] of walletDeltas.entries()) {
      if (delta === 0) continue;
      const wSnap = await getDoc(doc(db, 'users', uid, 'wallets', wId));
      if (wSnap.exists()) {
        activeDeltas.push({ walletId: wId, delta });
      }
    }

    if (activeDeltas.length > 0) {
      const batch = writeBatch(db);
      batch.update(txRef, updates);
      for (const adj of activeDeltas) {
        batch.update(doc(db, 'users', uid, 'wallets', adj.walletId), {
          balanceCents: increment(adj.delta),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } else {
      await updateDoc(txRef, updates);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTransaction(uid: string, transactionId: string): Promise<void> {
  const path = `users/${uid}/transactions/${transactionId}`;
  try {
    const txRef = doc(db, 'users', uid, 'transactions', transactionId);
    const snap = await getDoc(txRef);
    const data = snap.exists() ? (snap.data() as Transaction) : null;
    const impact = data ? computeWalletImpact(data) : null;

    if (impact) {
      const wRef = doc(db, 'users', uid, 'wallets', impact.walletId);
      const wSnap = await getDoc(wRef);
      if (wSnap.exists()) {
        const batch = writeBatch(db);
        batch.delete(txRef);
        batch.update(wRef, {
          balanceCents: increment(-impact.delta),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        return;
      }
    }
    await deleteDoc(txRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteTransactionsBatch(
  uid: string,
  transactionIds: string[]
): Promise<number> {
  const uniqueIds = Array.from(new Set(transactionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const path = `users/${uid}/transactions`;
  let deletedCount = 0;

  try {
    const walletDeltas = new Map<string, number>();
    for (const txId of uniqueIds) {
      const snap = await getDoc(doc(db, 'users', uid, 'transactions', txId));
      if (!snap.exists()) continue;
      const impact = computeWalletImpact(snap.data() as Transaction);
      if (impact) {
        walletDeltas.set(impact.walletId, (walletDeltas.get(impact.walletId) || 0) - impact.delta);
      }
    }

    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.delete(doc(db, 'users', uid, 'transactions', txId));
      }
      await batch.commit();
      deletedCount += chunk.length;
    }

    const validAdj: Array<{ walletId: string; delta: number }> = [];
    for (const [wId, delta] of walletDeltas.entries()) {
      if (delta === 0) continue;
      const wSnap = await getDoc(doc(db, 'users', uid, 'wallets', wId));
      if (wSnap.exists()) validAdj.push({ walletId: wId, delta });
    }
    if (validAdj.length > 0) {
      const wBatch = writeBatch(db);
      for (const adj of validAdj) {
        wBatch.update(doc(db, 'users', uid, 'wallets', adj.walletId), {
          balanceCents: increment(adj.delta),
          updatedAt: serverTimestamp(),
        });
      }
      await wBatch.commit();
    }

    return deletedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAllUserTransactions(uid: string): Promise<number> {
  const path = `users/${uid}/transactions`;
  let deletedCount = 0;

  try {
    while (true) {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'transactions'), where('uid', '==', uid), limit(400))
      );
      if (snap.empty) break;

      const batch = writeBatch(db);
      snap.docs.forEach((d) => {
        batch.delete(d.ref);
      });
      await batch.commit();
      deletedCount += snap.size;

      if (snap.size < 400) break;
    }
    return deletedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function assignCardToTransactions(
  uid: string,
  transactionIds: string[],
  card: { id: string; name: string } | null
): Promise<void> {
  const uniqueIds = Array.from(new Set(transactionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const cleanCardId = card ? card.id.trim().slice(0, 128) : '';
  const cleanCardName = card && cleanCardId ? card.name.trim().slice(0, 50) : '';
  const path = `users/${uid}/transactions`;

  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.update(doc(db, 'users', uid, 'transactions', txId), {
          cardId: cleanCardId,
          cardName: cleanCardName,
          ...(cleanCardId ? { isBoleto: false, boletoPaid: false } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function assignBoletoToTransactions(
  uid: string,
  transactionIds: string[]
): Promise<void> {
  const uniqueIds = Array.from(new Set(transactionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const path = `users/${uid}/transactions`;
  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.update(doc(db, 'users', uid, 'transactions', txId), {
          cardId: '',
          cardName: '',
          isBoleto: true,
          boletoPaid: false,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTransactionsCategoryBatch(
  uid: string,
  transactionIds: string[],
  category: { id: string; name: string }
): Promise<void> {
  const uniqueIds = Array.from(new Set(transactionIds.filter(Boolean)));
  if (uniqueIds.length === 0 || !category.id) return;

  const cleanCatId = category.id.trim().slice(0, 128);
  const cleanCatName = category.name.trim().slice(0, 40) || 'Outros';
  const path = `users/${uid}/transactions`;

  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.update(doc(db, 'users', uid, 'transactions', txId), {
          categoryId: cleanCatId,
          categoryName: cleanCatName,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTransactionsSpendingGroupBatch(
  uid: string,
  transactionIds: string[],
  spendingGroup: SpendingGroupPreference
): Promise<void> {
  const uniqueIds = Array.from(new Set(transactionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const normalizedGroup: SpendingGroupPreference =
    spendingGroup === 'essencial' || spendingGroup === 'nao_essencial' ? spendingGroup : 'auto';
  const path = `users/${uid}/transactions`;

  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.update(doc(db, 'users', uid, 'transactions', txId), {
          spendingGroup: normalizedGroup,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setTransactionsBoletoPaidBatch(
  uid: string,
  transactionIds: string[],
  paid: boolean
): Promise<number> {
  const uniqueIds = Array.from(new Set(transactionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const path = `users/${uid}/transactions`;
  let updatedCount = 0;
  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.update(doc(db, 'users', uid, 'transactions', txId), {
          isBoleto: true,
          boletoPaid: paid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      updatedCount += chunk.length;
    }
    return updatedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeRecurringTransactions(
  uid: string,
  onData: (items: RecurringTransaction[]) => void
): () => void {
  const path = `users/${uid}/recurringTransactions`;
  const q = query(
    collection(db, 'users', uid, 'recurringTransactions'),
    where('uid', '==', uid),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: RecurringTransaction[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<RecurringTransaction, 'id'>),
      }));
      items.sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        if (a.dayOfMonth !== b.dayOfMonth) return a.dayOfMonth - b.dayOfMonth;
        return a.description.localeCompare(b.description, 'pt-BR');
      });
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createRecurringTransaction(
  uid: string,
  input: {
    description: string;
    amountCents: number;
    type: TransactionType;
    categoryId: string;
    categoryName: string;
    cardId?: string;
    cardName?: string;
    walletId?: string;
    walletName?: string;
    isBoleto?: boolean;
    dayOfMonth: number;
    frequency?: RecurringFrequency;
    targetMonth?: number;
    endDate?: string;
    annualAdjustmentPct?: number;
    active?: boolean;
    notes?: string;
  }
): Promise<string> {
  const id = generateSafeId('rec');
  const path = `users/${uid}/recurringTransactions/${id}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  if (!cleanDesc) throw new Error('Informe a descrição da recorrência.');

  const safeAmount = Math.trunc(input.amountCents);
  if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > 100_000_000_000) {
    throw new Error('Informe um valor válido maior que zero.');
  }

  const safeDay = Math.max(1, Math.min(31, Math.trunc(input.dayOfMonth || 1)));
  const safeFreq: RecurringFrequency =
    input.frequency === 'weekly' ||
    input.frequency === 'biweekly' ||
    input.frequency === 'yearly'
      ? input.frequency
      : 'monthly';
  const safeTargetMonth =
    safeFreq === 'yearly'
      ? Math.max(1, Math.min(12, Math.trunc(input.targetMonth || 1)))
      : 0;
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId =
    input.type === 'expense' && input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName =
    cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const cleanWalletId =
    !cleanCardId && input.walletId ? input.walletId.trim().slice(0, 128) : '';
  const cleanWalletName =
    cleanWalletId && input.walletName ? input.walletName.trim().slice(0, 50) : '';
  const cleanEndDate =
    input.endDate && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate) ? input.endDate : '';
  const safeAdjustment =
    typeof input.annualAdjustmentPct === 'number' && Number.isFinite(input.annualAdjustmentPct)
      ? Math.max(0, Math.min(100, Math.round(input.annualAdjustmentPct * 100) / 100))
      : 0;
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && Boolean(input.isBoleto);

  const payload: Record<string, unknown> = {
    uid,
    description: cleanDesc,
    amountCents: safeAmount,
    type: input.type,
    categoryId: input.categoryId,
    categoryName: input.categoryName.trim().slice(0, 40),
    cardId: cleanCardId,
    cardName: cleanCardName,
    walletId: cleanWalletId,
    walletName: cleanWalletName,
    isBoleto: isBoletoFlag,
    dayOfMonth: safeDay,
    frequency: safeFreq,
    targetMonth: safeTargetMonth,
    endDate: cleanEndDate,
    annualAdjustmentPct: safeAdjustment,
    active: input.active ?? true,
    lastGeneratedMonth: '',
    notes: cleanNotes,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'recurringTransactions', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRecurringTransaction(
  uid: string,
  recurringId: string,
  input: {
    description: string;
    amountCents: number;
    type: TransactionType;
    categoryId: string;
    categoryName: string;
    cardId?: string;
    cardName?: string;
    walletId?: string;
    walletName?: string;
    isBoleto?: boolean;
    dayOfMonth: number;
    frequency?: RecurringFrequency;
    targetMonth?: number;
    endDate?: string;
    annualAdjustmentPct?: number;
    active: boolean;
    notes?: string;
  }
): Promise<void> {
  const path = `users/${uid}/recurringTransactions/${recurringId}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  if (!cleanDesc) throw new Error('Informe a descrição da recorrência.');

  const safeAmount = Math.trunc(input.amountCents);
  if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > 100_000_000_000) {
    throw new Error('Informe um valor válido maior que zero.');
  }

  const safeDay = Math.max(1, Math.min(31, Math.trunc(input.dayOfMonth || 1)));
  const safeFreq: RecurringFrequency =
    input.frequency === 'weekly' ||
    input.frequency === 'biweekly' ||
    input.frequency === 'yearly'
      ? input.frequency
      : 'monthly';
  const safeTargetMonth =
    safeFreq === 'yearly'
      ? Math.max(1, Math.min(12, Math.trunc(input.targetMonth || 1)))
      : 0;
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId =
    input.type === 'expense' && input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName =
    cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const cleanWalletId =
    !cleanCardId && input.walletId ? input.walletId.trim().slice(0, 128) : '';
  const cleanWalletName =
    cleanWalletId && input.walletName ? input.walletName.trim().slice(0, 50) : '';
  const cleanEndDate =
    input.endDate && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate) ? input.endDate : '';
  const safeAdjustment =
    typeof input.annualAdjustmentPct === 'number' && Number.isFinite(input.annualAdjustmentPct)
      ? Math.max(0, Math.min(100, Math.round(input.annualAdjustmentPct * 100) / 100))
      : 0;
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && Boolean(input.isBoleto);

  try {
    await updateDoc(doc(db, 'users', uid, 'recurringTransactions', recurringId), {
      description: cleanDesc,
      amountCents: safeAmount,
      type: input.type,
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim().slice(0, 40),
      cardId: cleanCardId,
      cardName: cleanCardName,
      walletId: cleanWalletId,
      walletName: cleanWalletName,
      isBoleto: isBoletoFlag,
      dayOfMonth: safeDay,
      frequency: safeFreq,
      targetMonth: safeTargetMonth,
      endDate: cleanEndDate,
      annualAdjustmentPct: safeAdjustment,
      active: Boolean(input.active),
      notes: cleanNotes,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleRecurringTransactionActive(
  uid: string,
  recurringId: string,
  active: boolean
): Promise<void> {
  const path = `users/${uid}/recurringTransactions/${recurringId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'recurringTransactions', recurringId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteRecurringTransaction(
  uid: string,
  recurringId: string
): Promise<void> {
  const path = `users/${uid}/recurringTransactions/${recurringId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'recurringTransactions', recurringId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeGoals(
  uid: string,
  onData: (goals: FinancialGoal[]) => void
): () => void {
  const path = `users/${uid}/goals`;
  const q = query(collection(db, 'users', uid, 'goals'), where('uid', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: FinancialGoal[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<FinancialGoal, 'id'>),
      }));
      items.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        const pctA = a.targetCents > 0 ? a.currentCents / a.targetCents : 0;
        const pctB = b.targetCents > 0 ? b.currentCents / b.targetCents : 0;
        return pctB - pctA;
      });
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createGoal(
  uid: string,
  input: {
    title: string;
    targetCents: number;
    currentCents?: number;
    deadline?: string;
    color: string;
  }
): Promise<string> {
  const id = generateSafeId('goal');
  const path = `users/${uid}/goals/${id}`;
  const cleanTitle = input.title.trim().slice(0, 80);
  if (!cleanTitle) throw new Error('Informe o nome da meta.');

  const safeTarget = Math.max(1, Math.min(100_000_000_000, Math.trunc(input.targetCents)));
  const safeCurrent = Math.max(0, Math.min(100_000_000_000, Math.trunc(input.currentCents ?? 0)));
  const cleanDeadline =
    input.deadline && /^\d{4}-\d{2}-\d{2}$/.test(input.deadline) ? input.deadline : '';
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6';
  const status = safeCurrent >= safeTarget ? 'completed' : 'active';

  try {
    await setDoc(doc(db, 'users', uid, 'goals', id), {
      uid,
      title: cleanTitle,
      targetCents: safeTarget,
      currentCents: safeCurrent,
      deadline: cleanDeadline,
      color: cleanColor,
      status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGoal(
  uid: string,
  goalId: string,
  input: {
    title: string;
    targetCents: number;
    currentCents: number;
    deadline?: string;
    color: string;
  }
): Promise<void> {
  const path = `users/${uid}/goals/${goalId}`;
  const cleanTitle = input.title.trim().slice(0, 80);
  if (!cleanTitle) throw new Error('Informe o nome da meta.');

  const safeTarget = Math.max(1, Math.min(100_000_000_000, Math.trunc(input.targetCents)));
  const safeCurrent = Math.max(0, Math.min(100_000_000_000, Math.trunc(input.currentCents)));
  const cleanDeadline =
    input.deadline && /^\d{4}-\d{2}-\d{2}$/.test(input.deadline) ? input.deadline : '';
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6';
  const status = safeCurrent >= safeTarget ? 'completed' : 'active';

  try {
    await updateDoc(doc(db, 'users', uid, 'goals', goalId), {
      title: cleanTitle,
      targetCents: safeTarget,
      currentCents: safeCurrent,
      deadline: cleanDeadline,
      color: cleanColor,
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function contributeToGoal(
  uid: string,
  goal: FinancialGoal,
  deltaCents: number
): Promise<void> {
  const path = `users/${uid}/goals/${goal.id}`;
  const nextCurrent = Math.max(
    0,
    Math.min(100_000_000_000, Math.trunc(goal.currentCents + deltaCents))
  );
  const nextStatus = nextCurrent >= goal.targetCents ? 'completed' : 'active';
  try {
    await updateDoc(doc(db, 'users', uid, 'goals', goal.id), {
      currentCents: nextCurrent,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGoal(uid: string, goalId: string): Promise<void> {
  const path = `users/${uid}/goals/${goalId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'goals', goalId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeCategoryRules(
  uid: string,
  onData: (rules: CategoryRule[]) => void
): () => void {
  const path = `users/${uid}/categoryRules`;
  const q = query(
    collection(db, 'users', uid, 'categoryRules'),
    where('uid', '==', uid),
    limit(150)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CategoryRule[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CategoryRule, 'id'>),
      }));
      items.sort((a, b) => a.pattern.localeCompare(b.pattern, 'pt-BR'));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upsertCategoryRule(
  uid: string,
  existingRules: CategoryRule[],
  input: {
    pattern: string;
    type: TransactionType;
    categoryId: string;
    categoryName: string;
    cardId?: string;
    cardName?: string;
    tags?: string[];
  }
): Promise<string> {
  const cleanPattern = input.pattern.trim().toLowerCase().slice(0, 60);
  if (cleanPattern.length < 2) {
    throw new Error('Informe pelo menos 2 caracteres para o termo da regra.');
  }

  const cleanCardId =
    input.type === 'expense' && input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName =
    cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const cleanTags = normalizeTags(input.tags);

  const matched = existingRules.find(
    (r) => r.type === input.type && r.pattern.trim().toLowerCase() === cleanPattern
  );

  if (matched) {
    const path = `users/${uid}/categoryRules/${matched.id}`;
    try {
      const updatePayload: Record<string, unknown> = {
        pattern: cleanPattern,
        type: input.type,
        categoryId: input.categoryId,
        categoryName: input.categoryName.trim().slice(0, 40),
        cardId: cleanCardId,
        cardName: cleanCardName,
        updatedAt: serverTimestamp(),
      };
      if (input.tags !== undefined) {
        updatePayload.tags = cleanTags;
      }
      await updateDoc(doc(db, 'users', uid, 'categoryRules', matched.id), updatePayload);
      return matched.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  const id = generateSafeId('rule');
  const path = `users/${uid}/categoryRules/${id}`;
  try {
    const createPayload: Record<string, unknown> = {
      uid,
      pattern: cleanPattern,
      type: input.type,
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim().slice(0, 40),
      cardId: cleanCardId,
      cardName: cleanCardName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanTags.length > 0) {
      createPayload.tags = cleanTags;
    }
    await setDoc(doc(db, 'users', uid, 'categoryRules', id), createPayload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCategoryRule(uid: string, ruleId: string): Promise<void> {
  const path = `users/${uid}/categoryRules/${ruleId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'categoryRules', ruleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function postRecurringTransactionsBatch(
  uid: string,
  items: RecurringTransaction[],
  year: number,
  month: number
): Promise<number> {
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const pending = items.filter((item) => item.lastGeneratedMonth !== monthKey);
  if (pending.length === 0) return 0;

  const maxDayInMonth = new Date(year, month, 0).getDate();
  const path = `users/${uid}/recurringTransactions`;
  let postedCount = 0;

  try {
    for (let i = 0; i < pending.length; i += 200) {
      const chunk = pending.slice(i, i + 200);
      const batch = writeBatch(db);

      for (const item of chunk) {
        const clampedDay = Math.max(1, Math.min(maxDayInMonth, Math.trunc(item.dayOfMonth || 1)));
        const dateStr = `${monthKey}-${String(clampedDay).padStart(2, '0')}`;
        const txId = generateSafeId('tx');
        const txRef = doc(db, 'users', uid, 'transactions', txId);
        const recRef = doc(db, 'users', uid, 'recurringTransactions', item.id);

        const cleanNotes = item.notes ? item.notes.trim().slice(0, 300) : '';
        const cleanCardId =
          item.type === 'expense' && item.cardId ? item.cardId.trim().slice(0, 128) : '';
        const cleanCardName =
          cleanCardId && item.cardName ? item.cardName.trim().slice(0, 50) : '';

        const txPayload: Record<string, unknown> = {
          uid,
          description: item.description.trim().slice(0, 120),
          amountCents: Math.trunc(item.amountCents),
          type: item.type,
          categoryId: item.categoryId,
          categoryName: item.categoryName.trim().slice(0, 40),
          date: dateStr,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        if (cleanNotes) {
          txPayload.notes = cleanNotes;
        }
        if (item.endDate && /^\d{4}-\d{2}-\d{2}$/.test(item.endDate) && dateStr > item.endDate) {
          continue;
        }
        if (cleanCardId) {
          txPayload.cardId = cleanCardId;
          if (cleanCardName) {
            txPayload.cardName = cleanCardName;
          }
        } else {
          if (item.type === 'expense' && item.isBoleto) {
            txPayload.isBoleto = true;
            txPayload.boletoPaid = false;
          }
          if (item.walletId) {
            txPayload.walletId = item.walletId.trim().slice(0, 128);
            if (item.walletName) {
              txPayload.walletName = item.walletName.trim().slice(0, 50);
            }
            const delta = item.type === 'income' ? Math.trunc(item.amountCents) : -Math.trunc(item.amountCents);
            batch.update(doc(db, 'users', uid, 'wallets', item.walletId), {
              balanceCents: increment(delta),
              updatedAt: serverTimestamp(),
            });
          }
        }

        batch.set(txRef, txPayload);
        batch.update(recRef, {
          lastGeneratedMonth: monthKey,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      postedCount += chunk.length;
    }

    return postedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeConversations(
  uid: string,
  onData: (conversations: AssistantConversation[]) => void
): () => void {
  const path = `users/${uid}/assistantConversations`;
  const q = query(
    collection(db, 'users', uid, 'assistantConversations'),
    where('uid', '==', uid),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: AssistantConversation[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AssistantConversation, 'id'>),
      }));
      items.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createConversationWithFirstMessage(
  uid: string,
  title: string,
  firstUserContent: string
): Promise<string> {
  const convId = generateSafeId('conv');
  const msgId = generateSafeId('msg');
  const convPath = `users/${uid}/assistantConversations/${convId}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'assistantConversations', convId), {
      uid,
      title: title.trim().slice(0, 100) || 'Nova análise financeira',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', uid, 'assistantConversations', convId, 'messages', msgId), {
      uid,
      role: 'user',
      content: firstUserContent.trim().slice(0, 8000),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return convId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, convPath);
  }
}

export async function addMessageToConversation(
  uid: string,
  conversationId: string,
  role: 'user' | 'assistant',
  content: string
): Promise<string> {
  const msgId = generateSafeId('msg');
  const path = `users/${uid}/assistantConversations/${conversationId}/messages/${msgId}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'assistantConversations', conversationId, 'messages', msgId), {
      uid,
      role,
      content: content.trim().slice(0, 8000),
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'assistantConversations', conversationId), {
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return msgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteConversation(uid: string, conversationId: string): Promise<void> {
  const path = `users/${uid}/assistantConversations/${conversationId}`;
  try {
    while (true) {
      const msgsSnap = await getDocs(
        query(
          collection(db, 'users', uid, 'assistantConversations', conversationId, 'messages'),
          where('uid', '==', uid),
          limit(400)
        )
      );
      if (msgsSnap.empty) break;

      const batch = writeBatch(db);
      msgsSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();

      if (msgsSnap.size < 400) break;
    }

    await deleteDoc(doc(db, 'users', uid, 'assistantConversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeMessages(
  uid: string,
  conversationId: string,
  onData: (messages: AssistantMessage[]) => void
): () => void {
  const path = `users/${uid}/assistantConversations/${conversationId}/messages`;
  const q = query(
    collection(db, 'users', uid, 'assistantConversations', conversationId, 'messages'),
    where('uid', '==', uid),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: AssistantMessage[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AssistantMessage, 'id'>),
      }));
      items.sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

// =========================================================================
// Installment series batch operations
// =========================================================================
export async function updateInstallmentSeriesBatch(
  uid: string,
  targetIds: string[],
  patch: {
    amountCents?: number;
    categoryId?: string;
    categoryName?: string;
    cardId?: string;
    cardName?: string;
    spendingGroup?: SpendingGroupPreference;
    notes?: string;
  }
): Promise<number> {
  const uniqueIds = Array.from(new Set(targetIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const updateData: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof patch.amountCents === 'number' && patch.amountCents > 0) {
    updateData.amountCents = Math.trunc(patch.amountCents);
  }
  if (patch.categoryId && patch.categoryName) {
    updateData.categoryId = patch.categoryId.trim().slice(0, 128);
    updateData.categoryName = patch.categoryName.trim().slice(0, 40);
  }
  if (patch.cardId !== undefined) {
    const cleanCardId = patch.cardId.trim().slice(0, 128);
    updateData.cardId = cleanCardId;
    updateData.cardName = cleanCardId && patch.cardName ? patch.cardName.trim().slice(0, 50) : '';
  }
  if (patch.spendingGroup) {
    updateData.spendingGroup =
      patch.spendingGroup === 'essencial' || patch.spendingGroup === 'nao_essencial'
        ? patch.spendingGroup
        : 'auto';
  }
  if (patch.notes !== undefined) {
    updateData.notes = patch.notes.trim().slice(0, 300);
  }

  const path = `users/${uid}/transactions`;
  let count = 0;
  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.update(doc(db, 'users', uid, 'transactions', txId), updateData);
      }
      await batch.commit();
      count += chunk.length;
    }
    return count;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =========================================================================
// Wallets (Carteiras & Contas)
// =========================================================================
export function subscribeWallets(
  uid: string,
  onData: (wallets: Wallet[]) => void
): () => void {
  const path = `users/${uid}/wallets`;
  const q = query(collection(db, 'users', uid, 'wallets'), where('uid', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Wallet[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Wallet, 'id'>),
      }));
      items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createWallet(
  uid: string,
  input: {
    name: string;
    kind: WalletKind;
    balanceCents: number;
    currency?: SupportedCurrency;
    color: string;
  }
): Promise<string> {
  const id = generateSafeId('wal');
  const path = `users/${uid}/wallets/${id}`;
  const cleanName = input.name.trim().slice(0, 50);
  if (!cleanName) throw new Error('Informe o nome do banco.');
  const safeCurrency: SupportedCurrency =
    input.currency === 'USD' || input.currency === 'EUR' ? input.currency : 'BRL';
  try {
    await setDoc(doc(db, 'users', uid, 'wallets', id), {
      uid,
      name: cleanName,
      kind: input.kind,
      balanceCents: Math.max(-100_000_000_000, Math.min(100_000_000_000, Math.trunc(input.balanceCents || 0))),
      currency: safeCurrency,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#2563EB',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWallet(
  uid: string,
  walletId: string,
  input: {
    name: string;
    kind: WalletKind;
    balanceCents: number;
    currency?: SupportedCurrency;
    color: string;
  }
): Promise<void> {
  const path = `users/${uid}/wallets/${walletId}`;
  const cleanName = input.name.trim().slice(0, 50);
  if (!cleanName) throw new Error('Informe o nome do banco.');
  const safeCurrency: SupportedCurrency =
    input.currency === 'USD' || input.currency === 'EUR' ? input.currency : 'BRL';
  try {
    await updateDoc(doc(db, 'users', uid, 'wallets', walletId), {
      name: cleanName,
      kind: input.kind,
      balanceCents: Math.max(-100_000_000_000, Math.min(100_000_000_000, Math.trunc(input.balanceCents || 0))),
      currency: safeCurrency,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#2563EB',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function transferBetweenWallets(
  uid: string,
  fromWallet: Wallet,
  toWallet: Wallet,
  amountCents: number,
  category: { id: string; name: string },
  date: string
): Promise<void> {
  const safeAmount = Math.trunc(amountCents);
  if (safeAmount <= 0) throw new Error('Informe um valor maior que zero.');
  if (fromWallet.id === toWallet.id) throw new Error('Escolha dois bancos diferentes.');
  const path = `users/${uid}/wallets`;
  const txId = generateSafeId('tx');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'wallets', fromWallet.id), {
      balanceCents: Math.trunc(fromWallet.balanceCents - safeAmount),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'wallets', toWallet.id), {
      balanceCents: Math.trunc(toWallet.balanceCents + safeAmount),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', uid, 'transactions', txId), {
      uid,
      description: `Transferência: ${fromWallet.name} → ${toWallet.name}`.slice(0, 120),
      amountCents: safeAmount,
      type: 'expense',
      categoryId: category.id,
      categoryName: category.name.trim().slice(0, 40),
      date,
      walletId: fromWallet.id,
      walletName: fromWallet.name.slice(0, 50),
      isTransfer: true,
      notes: 'Movimentação interna entre bancos (não afeta receitas nem despesas)',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteWallet(uid: string, walletId: string): Promise<void> {
  const path = `users/${uid}/wallets/${walletId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'wallets', walletId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// Debts (Dívidas & Financiamentos)
// =========================================================================
export function subscribeDebts(
  uid: string,
  onData: (debts: DebtItem[]) => void
): () => void {
  const path = `users/${uid}/debts`;
  const q = query(collection(db, 'users', uid, 'debts'), where('uid', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: DebtItem[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<DebtItem, 'id'>),
      }));
      items.sort((a, b) => b.monthlyInterestPct - a.monthlyInterestPct);
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createDebt(
  uid: string,
  input: {
    name: string;
    balanceCents: number;
    monthlyInterestPct: number;
    minPaymentCents: number;
    dueDay: number;
  }
): Promise<string> {
  const id = generateSafeId('debt');
  const path = `users/${uid}/debts/${id}`;
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) throw new Error('Informe o nome da dívida.');
  try {
    await setDoc(doc(db, 'users', uid, 'debts', id), {
      uid,
      name: cleanName,
      balanceCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(input.balanceCents || 0))),
      monthlyInterestPct: Math.max(0, Math.min(100, Number(input.monthlyInterestPct) || 0)),
      minPaymentCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(input.minPaymentCents || 0))),
      dueDay: Math.max(0, Math.min(31, Math.trunc(input.dueDay || 0))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateDebt(
  uid: string,
  debtId: string,
  input: {
    name: string;
    balanceCents: number;
    monthlyInterestPct: number;
    minPaymentCents: number;
    dueDay: number;
  }
): Promise<void> {
  const path = `users/${uid}/debts/${debtId}`;
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) throw new Error('Informe o nome da dívida.');
  try {
    await updateDoc(doc(db, 'users', uid, 'debts', debtId), {
      name: cleanName,
      balanceCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(input.balanceCents || 0))),
      monthlyInterestPct: Math.max(0, Math.min(100, Number(input.monthlyInterestPct) || 0)),
      minPaymentCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(input.minPaymentCents || 0))),
      dueDay: Math.max(0, Math.min(31, Math.trunc(input.dueDay || 0))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDebt(uid: string, debtId: string): Promise<void> {
  const path = `users/${uid}/debts/${debtId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'debts', debtId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// Transaction Receipts (Comprovantes comprimidos carregados sob demanda)
// =========================================================================
export async function saveTransactionReceipt(
  uid: string,
  transactionId: string,
  input: {
    fileName: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    dataUrl: string;
  }
): Promise<void> {
  const path = `users/${uid}/receipts/${transactionId}`;
  if (input.dataUrl.length > 445000) {
    throw new Error('O comprovante ficou grande demais mesmo após compressão.');
  }
  const ref = doc(db, 'users', uid, 'receipts', transactionId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        fileName: input.fileName.trim().slice(0, 120) || 'comprovante.jpg',
        mimeType: input.mimeType,
        dataUrl: input.dataUrl,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid,
        fileName: input.fileName.trim().slice(0, 120) || 'comprovante.jpg',
        mimeType: input.mimeType,
        dataUrl: input.dataUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await updateDoc(doc(db, 'users', uid, 'transactions', transactionId), {
      hasReceipt: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getTransactionReceipt(
  uid: string,
  transactionId: string
): Promise<TransactionReceipt | null> {
  const path = `users/${uid}/receipts/${transactionId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'receipts', transactionId));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<TransactionReceipt, 'id'>),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function deleteTransactionReceipt(
  uid: string,
  transactionId: string
): Promise<void> {
  const path = `users/${uid}/receipts/${transactionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'receipts', transactionId));
    await updateDoc(doc(db, 'users', uid, 'transactions', transactionId), {
      hasReceipt: false,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// JSON Backup Restore (safe merge — skips existing IDs to honor rules)
// =========================================================================
export interface BackupRestorePayload {
  categories?: Partial<Category>[];
  cards?: Partial<CreditCard>[];
  transactions?: Partial<Transaction>[];
  recurringTransactions?: Partial<RecurringTransaction>[];
  goals?: Partial<FinancialGoal>[];
  categoryRules?: Partial<CategoryRule>[];
  wallets?: Partial<Wallet>[];
  debts?: Partial<DebtItem>[];
  annualProvisions?: Partial<AnnualProvision>[];
  closingChecklists?: Partial<ClosingChecklistDoc>[];
  investments?: Partial<InvestmentItem>[];
  netWorthSnapshots?: Partial<NetWorthSnapshot>[];
}

export async function restoreBackupBatch(
  uid: string,
  payload: BackupRestorePayload
): Promise<{
  categoriesAdded: number;
  cardsAdded: number;
  transactionsAdded: number;
  recurringAdded: number;
  goalsAdded: number;
  rulesAdded: number;
  walletsAdded: number;
  debtsAdded: number;
  provisionsAdded: number;
  checklistsAdded: number;
  investmentsAdded: number;
  snapshotsAdded: number;
}> {
  const sanitizeId = (raw: unknown, prefix: string): string => {
    const s = String(raw || '').trim();
    return /^[a-zA-Z0-9_\-]{1,128}$/.test(s) ? s : generateSafeId(prefix);
  };

  const getExistingIds = async (colName: string): Promise<Set<string>> => {
    const snap = await getDocs(
      query(collection(db, 'users', uid, colName), where('uid', '==', uid), limit(500))
    );
    return new Set(snap.docs.map((d) => d.id));
  };

  const commitCreates = async (
    colName: string,
    docs: Array<{ id: string; data: Record<string, unknown> }>
  ): Promise<number> => {
    let added = 0;
    for (let i = 0; i < docs.length; i += 350) {
      const chunk = docs.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.set(doc(db, 'users', uid, colName, item.id), item.data);
      }
      await batch.commit();
      added += chunk.length;
    }
    return added;
  };

  const existingCats = await getExistingIds('categories');
  const validCatIds = new Set(existingCats);
  const catsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const c of payload.categories || []) {
    const id = sanitizeId(c.id, 'cat');
    if (existingCats.has(id) || !c.name) continue;
    const type: TransactionType = c.type === 'income' ? 'income' : 'expense';
    validCatIds.add(id);
    catsToCreate.push({
      id,
      data: {
        uid,
        name: String(c.name).trim().slice(0, 40),
        type,
        color: /^#[0-9a-fA-F]{6}$/.test(String(c.color || '')) ? String(c.color) : '#3B82F6',
        isDefault: Boolean(c.isDefault),
        monthlyLimitCents:
          type === 'expense' ? Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(c.monthlyLimitCents) || 0))) : 0,
        rolloverEnabled: Boolean(c.rolloverEnabled),
        spendingGroup:
          c.spendingGroup === 'essencial' || c.spendingGroup === 'nao_essencial'
            ? c.spendingGroup
            : 'auto',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const categoriesAdded = await commitCreates('categories', catsToCreate);

  const fallbackCatId = Array.from(validCatIds)[0] || '';

  const existingCards = await getExistingIds('cards');
  const cardsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const c of payload.cards || []) {
    const id = sanitizeId(c.id, 'card');
    if (existingCards.has(id) || !c.name) continue;
    const digits = String(c.lastDigits || '').replace(/\D/g, '').slice(0, 4);
    cardsToCreate.push({
      id,
      data: {
        uid,
        name: String(c.name).trim().slice(0, 50),
        lastDigits: digits.length === 4 ? digits : '',
        brand: String(c.brand || 'Mastercard').trim().slice(0, 30),
        color: /^#[0-9a-fA-F]{6}$/.test(String(c.color || '')) ? String(c.color) : '#2563EB',
        limitCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(c.limitCents) || 0))),
        closingDay: Math.max(0, Math.min(31, Math.trunc(Number(c.closingDay) || 0))),
        dueDay: Math.max(0, Math.min(31, Math.trunc(Number(c.dueDay) || 0))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const cardsAdded = await commitCreates('cards', cardsToCreate);

  const existingWallets = await getExistingIds('wallets');
  const walletsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const w of payload.wallets || []) {
    const id = sanitizeId(w.id, 'wal');
    if (existingWallets.has(id) || !w.name) continue;
    const validKinds: WalletKind[] = ['checking', 'savings', 'cash', 'voucher', 'investment'];
    const kind: WalletKind = validKinds.includes(w.kind as WalletKind) ? (w.kind as WalletKind) : 'checking';
    walletsToCreate.push({
      id,
      data: {
        uid,
        name: String(w.name).trim().slice(0, 50),
        kind,
        balanceCents: Math.max(-100_000_000_000, Math.min(100_000_000_000, Math.trunc(Number(w.balanceCents) || 0))),
        currency: w.currency === 'USD' || w.currency === 'EUR' ? w.currency : 'BRL',
        color: /^#[0-9a-fA-F]{6}$/.test(String(w.color || '')) ? String(w.color) : '#2563EB',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const walletsAdded = await commitCreates('wallets', walletsToCreate);

  const existingDebts = await getExistingIds('debts');
  const debtsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const d of payload.debts || []) {
    const id = sanitizeId(d.id, 'debt');
    if (existingDebts.has(id) || !d.name) continue;
    debtsToCreate.push({
      id,
      data: {
        uid,
        name: String(d.name).trim().slice(0, 60),
        balanceCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(d.balanceCents) || 0))),
        monthlyInterestPct: Math.max(0, Math.min(100, Number(d.monthlyInterestPct) || 0)),
        minPaymentCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(d.minPaymentCents) || 0))),
        dueDay: Math.max(0, Math.min(31, Math.trunc(Number(d.dueDay) || 0))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const debtsAdded = await commitCreates('debts', debtsToCreate);

  const existingGoals = await getExistingIds('goals');
  const goalsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const g of payload.goals || []) {
    const id = sanitizeId(g.id, 'goal');
    if (existingGoals.has(id) || !g.title) continue;
    const targetCents = Math.max(1, Math.min(100_000_000_000, Math.trunc(Number(g.targetCents) || 0)));
    const currentCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(g.currentCents) || 0)));
    goalsToCreate.push({
      id,
      data: {
        uid,
        title: String(g.title).trim().slice(0, 80),
        targetCents,
        currentCents,
        deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(g.deadline || '')) ? String(g.deadline) : '',
        color: /^#[0-9a-fA-F]{6}$/.test(String(g.color || '')) ? String(g.color) : '#3B82F6',
        status: currentCents >= targetCents ? 'completed' : 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const goalsAdded = await commitCreates('goals', goalsToCreate);

  const existingRec = await getExistingIds('recurringTransactions');
  const recToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const r of payload.recurringTransactions || []) {
    const id = sanitizeId(r.id, 'rec');
    if (existingRec.has(id) || !r.description) continue;
    const amountCents = Math.trunc(Number(r.amountCents) || 0);
    const catId = validCatIds.has(String(r.categoryId || '')) ? String(r.categoryId) : fallbackCatId;
    if (amountCents <= 0 || !catId) continue;
    const freq: RecurringFrequency =
      r.frequency === 'weekly' || r.frequency === 'biweekly' || r.frequency === 'yearly'
        ? r.frequency
        : 'monthly';
    recToCreate.push({
      id,
      data: {
        uid,
        description: String(r.description).trim().slice(0, 120),
        amountCents,
        type: r.type === 'income' ? 'income' : 'expense',
        categoryId: catId,
        categoryName: String(r.categoryName || 'Outros').trim().slice(0, 40),
        cardId: r.cardId ? String(r.cardId).trim().slice(0, 128) : '',
        cardName: r.cardName ? String(r.cardName).trim().slice(0, 50) : '',
        walletId: r.walletId ? String(r.walletId).trim().slice(0, 128) : '',
        walletName: r.walletName ? String(r.walletName).trim().slice(0, 50) : '',
        isBoleto: Boolean(r.isBoleto),
        dayOfMonth: Math.max(1, Math.min(31, Math.trunc(Number(r.dayOfMonth) || 1))),
        frequency: freq,
        targetMonth: freq === 'yearly' ? Math.max(1, Math.min(12, Math.trunc(Number(r.targetMonth) || 1))) : 0,
        endDate: r.endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(r.endDate)) ? String(r.endDate) : '',
        annualAdjustmentPct: Math.max(0, Math.min(100, Number(r.annualAdjustmentPct) || 0)),
        active: r.active !== false,
        lastGeneratedMonth: /^\d{4}-\d{2}$/.test(String(r.lastGeneratedMonth || ''))
          ? String(r.lastGeneratedMonth)
          : '',
        notes: String(r.notes || '').trim().slice(0, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const recurringAdded = await commitCreates('recurringTransactions', recToCreate);

  const existingRules = await getExistingIds('categoryRules');
  const rulesToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const r of payload.categoryRules || []) {
    const id = sanitizeId(r.id, 'rule');
    const pattern = String(r.pattern || '').trim().toLowerCase().slice(0, 60);
    const catId = validCatIds.has(String(r.categoryId || '')) ? String(r.categoryId) : fallbackCatId;
    if (existingRules.has(id) || pattern.length < 2 || !catId) continue;
    const ruleTags = normalizeTags(r.tags);
    const ruleData: Record<string, unknown> = {
      uid,
      pattern,
      type: r.type === 'income' ? 'income' : 'expense',
      categoryId: catId,
      categoryName: String(r.categoryName || 'Outros').trim().slice(0, 40),
      cardId: r.cardId ? String(r.cardId).trim().slice(0, 128) : '',
      cardName: r.cardName ? String(r.cardName).trim().slice(0, 50) : '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (ruleTags.length > 0) ruleData.tags = ruleTags;
    rulesToCreate.push({ id, data: ruleData });
  }
  const rulesAdded = await commitCreates('categoryRules', rulesToCreate);

  const existingTx = await getExistingIds('transactions');
  const txToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const t of payload.transactions || []) {
    const id = sanitizeId(t.id, 'tx');
    const amountCents = Math.trunc(Number(t.amountCents) || 0);
    const date = String(t.date || '');
    const catId = validCatIds.has(String(t.categoryId || '')) ? String(t.categoryId) : fallbackCatId;
    if (existingTx.has(id) || !t.description || amountCents <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !catId) {
      continue;
    }
    const item: Record<string, unknown> = {
      uid,
      description: String(t.description).trim().slice(0, 120),
      amountCents,
      type: t.type === 'income' ? 'income' : 'expense',
      categoryId: catId,
      categoryName: String(t.categoryName || 'Outros').trim().slice(0, 40),
      date,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (t.notes) item.notes = String(t.notes).trim().slice(0, 300);
    if (t.cardId) item.cardId = String(t.cardId).trim().slice(0, 128);
    if (t.cardName) item.cardName = String(t.cardName).trim().slice(0, 50);
    if (t.walletId) item.walletId = String(t.walletId).trim().slice(0, 128);
    if (t.walletName) item.walletName = String(t.walletName).trim().slice(0, 50);
    if (t.isTransfer) item.isTransfer = true;
    if (Array.isArray(t.tags)) {
      const cleanTags = normalizeTags(t.tags);
      if (cleanTags.length > 0) item.tags = cleanTags;
    }
    if (t.isInvoicePayment) item.isInvoicePayment = true;
    if (t.invoiceMonthKey && /^\d{4}-\d{2}$/.test(String(t.invoiceMonthKey))) {
      item.invoiceMonthKey = String(t.invoiceMonthKey);
    }
    if (t.isBoleto) {
      item.isBoleto = true;
      item.boletoPaid = Boolean(t.boletoPaid);
    }
    if (t.spendingGroup === 'essencial' || t.spendingGroup === 'nao_essencial') {
      item.spendingGroup = t.spendingGroup;
    }
    if (t.installmentGroupId) item.installmentGroupId = String(t.installmentGroupId).trim().slice(0, 128);
    if (typeof t.installmentNumber === 'number' && t.installmentNumber > 0) {
      item.installmentNumber = Math.trunc(t.installmentNumber);
    }
    if (typeof t.installmentTotal === 'number' && t.installmentTotal > 0) {
      item.installmentTotal = Math.trunc(t.installmentTotal);
    }
    txToCreate.push({ id, data: item });
  }
  const transactionsAdded = await commitCreates('transactions', txToCreate);

  const existingProvisions = await getExistingIds('annualProvisions');
  const provisionsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const p of payload.annualProvisions || []) {
    const id = sanitizeId(p.id, 'prov');
    const title = String(p.title || '').trim().slice(0, 60);
    const amountCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(p.annualAmountCents) || 0)));
    if (existingProvisions.has(id) || !title || amountCents <= 0) continue;
    const data: Record<string, unknown> = {
      uid,
      title,
      annualAmountCents: amountCents,
      dueMonth: Math.max(1, Math.min(12, Math.trunc(Number(p.dueMonth) || 1))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (p.notes && String(p.notes).trim()) {
      data.notes = String(p.notes).trim().slice(0, 200);
    }
    provisionsToCreate.push({ id, data });
  }
  const provisionsAdded = await commitCreates('annualProvisions', provisionsToCreate);

  const existingChecklists = await getExistingIds('closingChecklists');
  const checklistsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const ch of payload.closingChecklists || []) {
    const monthKey = String(ch.monthKey || '').trim();
    if (!/^\d{4}-\d{2}$/.test(monthKey) || existingChecklists.has(monthKey)) continue;
    checklistsToCreate.push({
      id: monthKey,
      data: {
        uid,
        monthKey,
        reviewedIssues: Boolean(ch.reviewedIssues),
        reviewedBudgets: Boolean(ch.reviewedBudgets),
        savedSurplus: Boolean(ch.savedSurplus),
        plannedNextMonth: Boolean(ch.plannedNextMonth),
        updatedAt: serverTimestamp(),
      },
    });
  }
  const checklistsAdded = await commitCreates('closingChecklists', checklistsToCreate);

  const validAssetTypes: InvestmentType[] = [
    'tesouro',
    'cdb',
    'acoes',
    'fiis',
    'fundos',
    'crypto',
    'outros',
  ];
  const existingInvestments = await getExistingIds('investments');
  const investmentsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const inv of payload.investments || []) {
    const id = sanitizeId(inv.id, 'inv');
    const name = String(inv.name || '').trim().slice(0, 60);
    if (existingInvestments.has(id) || !name) continue;
    const assetType: InvestmentType = validAssetTypes.includes(inv.assetType as InvestmentType)
      ? (inv.assetType as InvestmentType)
      : 'outros';
    const data: Record<string, unknown> = {
      uid,
      name,
      assetType,
      investedCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(inv.investedCents) || 0))),
      currentCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(inv.currentCents) || 0))),
      expectedAnnualYieldPct: Math.max(0, Math.min(500, Number(inv.expectedAnnualYieldPct) || 0)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (inv.institution && String(inv.institution).trim()) {
      data.institution = String(inv.institution).trim().slice(0, 40);
    }
    investmentsToCreate.push({ id, data });
  }
  const investmentsAdded = await commitCreates('investments', investmentsToCreate);

  const existingSnapshots = await getExistingIds('netWorthSnapshots');
  const snapshotsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const s of payload.netWorthSnapshots || []) {
    const monthKey = String(s.monthKey || '').trim();
    if (!/^\d{4}-\d{2}$/.test(monthKey) || existingSnapshots.has(monthKey)) continue;
    const walletsCents = Math.max(-100_000_000_000, Math.min(100_000_000_000, Math.trunc(Number(s.walletsCents) || 0)));
    const investmentsCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(s.investmentsCents) || 0)));
    const debtsCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(Number(s.debtsCents) || 0)));
    const netWorthCents = Math.max(-100_000_000_000, Math.min(100_000_000_000, walletsCents + investmentsCents - debtsCents));
    snapshotsToCreate.push({
      id: monthKey,
      data: {
        uid,
        monthKey,
        walletsCents,
        investmentsCents,
        debtsCents,
        netWorthCents,
        updatedAt: serverTimestamp(),
      },
    });
  }
  const snapshotsAdded = await commitCreates('netWorthSnapshots', snapshotsToCreate);

  return {
    categoriesAdded,
    cardsAdded,
    transactionsAdded,
    recurringAdded,
    goalsAdded,
    rulesAdded,
    walletsAdded,
    debtsAdded,
    provisionsAdded,
    checklistsAdded,
    investmentsAdded,
    snapshotsAdded,
  };
}

// =========================================================================
// Debt Installment Payment (atomic debt reduction + expense tx + wallet debit)
// =========================================================================
export async function payDebtInstallment(
  uid: string,
  debt: DebtItem,
  amountCents: number,
  category: { id: string; name: string },
  date: string,
  wallet?: Wallet | null
): Promise<void> {
  const safeAmount = Math.trunc(amountCents);
  if (safeAmount <= 0) throw new Error('Informe um valor maior que zero.');
  const path = `users/${uid}/debts/${debt.id}`;
  const txId = generateSafeId('tx');
  const nextBalance = Math.max(0, Math.trunc(debt.balanceCents - safeAmount));

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'debts', debt.id), {
      balanceCents: nextBalance,
      updatedAt: serverTimestamp(),
    });

    const txPayload: Record<string, unknown> = {
      uid,
      description: `Pagamento dívida: ${debt.name}`.slice(0, 120),
      amountCents: safeAmount,
      type: 'expense',
      categoryId: category.id,
      categoryName: category.name.trim().slice(0, 40),
      date,
      notes: `Saldo anterior: ${(debt.balanceCents / 100).toFixed(2)} | Restante: ${(nextBalance / 100).toFixed(2)}`.slice(0, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (wallet) {
      txPayload.walletId = wallet.id;
      txPayload.walletName = wallet.name.slice(0, 50);
      batch.update(doc(db, 'users', uid, 'wallets', wallet.id), {
        balanceCents: increment(-safeAmount),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'users', uid, 'transactions', txId), txPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// =========================================================================
// Annual Provisions (cloud-synced)
// =========================================================================
export function subscribeAnnualProvisions(
  uid: string,
  onData: (items: AnnualProvision[]) => void
): () => void {
  const path = `users/${uid}/annualProvisions`;
  const q = query(
    collection(db, 'users', uid, 'annualProvisions'),
    where('uid', '==', uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: AnnualProvision[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AnnualProvision, 'id'>),
      }));
      items.sort((a, b) => a.dueMonth - b.dueMonth || a.title.localeCompare(b.title, 'pt-BR'));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createAnnualProvision(
  uid: string,
  input: { title: string; annualAmountCents: number; dueMonth: number; notes?: string }
): Promise<string> {
  const id = generateSafeId('prov');
  const path = `users/${uid}/annualProvisions/${id}`;
  const cleanTitle = input.title.trim().slice(0, 60);
  if (!cleanTitle) throw new Error('Informe o título da provisão.');
  const payload: Record<string, unknown> = {
    uid,
    title: cleanTitle,
    annualAmountCents: Math.max(1, Math.min(100_000_000_000, Math.trunc(input.annualAmountCents))),
    dueMonth: Math.max(1, Math.min(12, Math.trunc(input.dueMonth || 1))),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.notes && input.notes.trim()) {
    payload.notes = input.notes.trim().slice(0, 200);
  }
  try {
    await setDoc(doc(db, 'users', uid, 'annualProvisions', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAnnualProvision(uid: string, provisionId: string): Promise<void> {
  const path = `users/${uid}/annualProvisions/${provisionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'annualProvisions', provisionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// Monthly Closing Checklist (cloud-synced)
// =========================================================================
export function subscribeClosingChecklist(
  uid: string,
  monthKey: string,
  onData: (docData: ClosingChecklistDoc | null) => void
): () => void {
  const path = `users/${uid}/closingChecklists/${monthKey}`;
  return onSnapshot(
    doc(db, 'users', uid, 'closingChecklists', monthKey),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as ClosingChecklistDoc);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function saveClosingChecklist(
  uid: string,
  monthKey: string,
  state: {
    reviewedIssues: boolean;
    reviewedBudgets: boolean;
    savedSurplus: boolean;
    plannedNextMonth: boolean;
  }
): Promise<void> {
  const path = `users/${uid}/closingChecklists/${monthKey}`;
  try {
    await setDoc(doc(db, 'users', uid, 'closingChecklists', monthKey), {
      uid,
      monthKey,
      reviewedIssues: Boolean(state.reviewedIssues),
      reviewedBudgets: Boolean(state.reviewedBudgets),
      savedSurplus: Boolean(state.savedSurplus),
      plannedNextMonth: Boolean(state.plannedNextMonth),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchAllClosingChecklists(uid: string): Promise<ClosingChecklistDoc[]> {
  const path = `users/${uid}/closingChecklists`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'closingChecklists'), where('uid', '==', uid), limit(120))
    );
    return snap.docs.map((d) => d.data() as ClosingChecklistDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// =========================================================================
// Simple Investments Tracker (cloud-synced)
// =========================================================================
export function subscribeInvestments(
  uid: string,
  onData: (items: InvestmentItem[]) => void
): () => void {
  const path = `users/${uid}/investments`;
  const q = query(
    collection(db, 'users', uid, 'investments'),
    where('uid', '==', uid),
    limit(150)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: InvestmentItem[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<InvestmentItem, 'id'>),
      }));
      items.sort((a, b) => b.currentCents - a.currentCents || a.name.localeCompare(b.name, 'pt-BR'));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createInvestment(
  uid: string,
  input: {
    name: string;
    assetType: InvestmentType;
    institution?: string;
    investedCents: number;
    currentCents: number;
    expectedAnnualYieldPct?: number;
  }
): Promise<string> {
  const id = generateSafeId('inv');
  const path = `users/${uid}/investments/${id}`;
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) throw new Error('Informe o nome do investimento.');
  const payload: Record<string, unknown> = {
    uid,
    name: cleanName,
    assetType: input.assetType,
    investedCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(input.investedCents))),
    currentCents: Math.max(0, Math.min(100_000_000_000, Math.trunc(input.currentCents))),
    expectedAnnualYieldPct: Math.max(0, Math.min(500, Number(input.expectedAnnualYieldPct || 0))),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.institution && input.institution.trim()) {
    payload.institution = input.institution.trim().slice(0, 40);
  }
  try {
    await setDoc(doc(db, 'users', uid, 'investments', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInvestment(
  uid: string,
  investmentId: string,
  input: {
    name?: string;
    assetType?: InvestmentType;
    institution?: string;
    investedCents?: number;
    currentCents?: number;
    expectedAnnualYieldPct?: number;
  }
): Promise<void> {
  const path = `users/${uid}/investments/${investmentId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (input.name !== undefined) payload.name = input.name.trim().slice(0, 60);
  if (input.assetType !== undefined) payload.assetType = input.assetType;
  if (input.institution !== undefined) payload.institution = input.institution.trim().slice(0, 40);
  if (input.investedCents !== undefined) {
    payload.investedCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(input.investedCents)));
  }
  if (input.currentCents !== undefined) {
    payload.currentCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(input.currentCents)));
  }
  if (input.expectedAnnualYieldPct !== undefined) {
    payload.expectedAnnualYieldPct = Math.max(0, Math.min(500, Number(input.expectedAnnualYieldPct || 0)));
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'investments', investmentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInvestment(uid: string, investmentId: string): Promise<void> {
  const path = `users/${uid}/investments/${investmentId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'investments', investmentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function contributeInvestmentWithWallet(
  uid: string,
  investment: InvestmentItem,
  amountCents: number,
  mode: 'aporte' | 'resgate',
  wallet: Wallet | null,
  fallbackCategory: { id: string; name: string },
  date: string
): Promise<void> {
  const safeAmount = Math.trunc(Math.abs(amountCents));
  if (safeAmount <= 0) throw new Error('Informe um valor maior que zero.');
  const path = `users/${uid}/investments/${investment.id}`;
  const isDeposit = mode === 'aporte';

  const nextInvested = isDeposit
    ? Math.min(100_000_000_000, investment.investedCents + safeAmount)
    : Math.max(0, investment.investedCents - safeAmount);
  const nextCurrent = isDeposit
    ? Math.min(100_000_000_000, investment.currentCents + safeAmount)
    : Math.max(0, investment.currentCents - safeAmount);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'investments', investment.id), {
      investedCents: nextInvested,
      currentCents: nextCurrent,
      updatedAt: serverTimestamp(),
    });

    if (wallet) {
      const walletDelta = isDeposit ? -safeAmount : safeAmount;
      batch.update(doc(db, 'users', uid, 'wallets', wallet.id), {
        balanceCents: increment(walletDelta),
        updatedAt: serverTimestamp(),
      });

      const txId = generateSafeId('tx');
      batch.set(doc(db, 'users', uid, 'transactions', txId), {
        uid,
        description: `${isDeposit ? 'Aporte' : 'Resgate'}: ${investment.name}`.slice(0, 120),
        amountCents: safeAmount,
        type: isDeposit ? 'expense' : 'income',
        categoryId: fallbackCategory.id,
        categoryName: fallbackCategory.name.slice(0, 40),
        date,
        walletId: wallet.id,
        walletName: wallet.name.slice(0, 50),
        isTransfer: true,
        notes: `Movimentação vinculada ao banco ${wallet.name}`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// =========================================================================
// Monthly Net Worth Snapshots
// =========================================================================
export function subscribeNetWorthSnapshots(
  uid: string,
  onData: (snapshots: NetWorthSnapshot[]) => void
): () => void {
  const path = `users/${uid}/netWorthSnapshots`;
  const q = query(
    collection(db, 'users', uid, 'netWorthSnapshots'),
    where('uid', '==', uid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: NetWorthSnapshot[] = snapshot.docs.map(
        (d) => d.data() as NetWorthSnapshot
      );
      items.sort((a, b) => a.monthKey.localeCompare(b.monthKey));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveNetWorthSnapshot(
  uid: string,
  snapshot: Omit<NetWorthSnapshot, 'uid' | 'updatedAt'>
): Promise<void> {
  if (!/^\d{4}-\d{2}$/.test(snapshot.monthKey)) return;
  const path = `users/${uid}/netWorthSnapshots/${snapshot.monthKey}`;
  const walletsCents = Math.max(-100_000_000_000, Math.min(100_000_000_000, Math.trunc(snapshot.walletsCents)));
  const investmentsCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(snapshot.investmentsCents)));
  const debtsCents = Math.max(0, Math.min(100_000_000_000, Math.trunc(snapshot.debtsCents)));
  const netWorthCents = Math.max(-100_000_000_000, Math.min(100_000_000_000, walletsCents + investmentsCents - debtsCents));
  try {
    await setDoc(doc(db, 'users', uid, 'netWorthSnapshots', snapshot.monthKey), {
      uid,
      monthKey: snapshot.monthKey,
      walletsCents,
      investmentsCents,
      debtsCents,
      netWorthCents,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// =========================================================================
// Atomic OFX/CSV Bank Statement Batch Import (updates target wallet)
// =========================================================================
export interface BankImportTransactionInput {
  description: string;
  amountCents: number;
  type: TransactionType;
  categoryId: string;
  categoryName: string;
  date: string;
  tags?: string[];
  notes?: string;
}

export async function importBankTransactionsBatch(
  uid: string,
  wallet: Wallet | null,
  items: BankImportTransactionInput[]
): Promise<number> {
  if (items.length === 0) return 0;
  const path = `users/${uid}/transactions`;
  let imported = 0;

  try {
    for (let i = 0; i < items.length; i += 250) {
      const chunk = items.slice(i, i + 250);
      const batch = writeBatch(db);
      let netWalletDelta = 0;

      for (const item of chunk) {
        const amt = Math.trunc(item.amountCents);
        if (amt <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
        const txId = generateSafeId('tx');
        const payload: Record<string, unknown> = {
          uid,
          description: item.description.trim().slice(0, 120),
          amountCents: amt,
          type: item.type,
          categoryId: item.categoryId,
          categoryName: item.categoryName.trim().slice(0, 40),
          date: item.date,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (wallet) {
          payload.walletId = wallet.id;
          payload.walletName = wallet.name.slice(0, 50);
          netWalletDelta += item.type === 'income' ? amt : -amt;
        }
        const cleanTags = normalizeTags(item.tags);
        if (cleanTags.length > 0) {
          payload.tags = cleanTags;
        }
        if (item.notes && item.notes.trim()) {
          payload.notes = item.notes.trim().slice(0, 300);
        }
        batch.set(doc(db, 'users', uid, 'transactions', txId), payload);
        imported += 1;
      }

      if (wallet && netWalletDelta !== 0) {
        batch.update(doc(db, 'users', uid, 'wallets', wallet.id), {
          balanceCents: increment(netWalletDelta),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }
    return imported;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleBoletoPaid(
  uid: string,
  transactionId: string,
  boletoPaid: boolean
): Promise<void> {
  const path = `users/${uid}/transactions/${transactionId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'transactions', transactionId), {
      boletoPaid: Boolean(boletoPaid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =========================================================================
// LGPD Complete Account & Data Deletion
// =========================================================================
export async function deleteAllUserDataAndAccount(user: User): Promise<void> {
  const uid = user.uid;
  const deleteCol = async (colName: string, onEach?: (id: string, data: Record<string, unknown>) => void) => {
    while (true) {
      const snap = await getDocs(
        query(collection(db, 'users', uid, colName), where('uid', '==', uid), limit(300))
      );
      if (snap.empty) break;
      if (onEach) {
        for (const d of snap.docs) onEach(d.id, d.data() as Record<string, unknown>);
      }
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 300) break;
    }
  };

  try {
    const receiptTxIds: string[] = [];
    await deleteCol('transactions', (id, data) => {
      if (data.hasReceipt) receiptTxIds.push(id);
    });

    for (let i = 0; i < receiptTxIds.length; i += 300) {
      const chunk = receiptTxIds.slice(i, i + 300);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.delete(doc(db, 'users', uid, 'receipts', txId));
      }
      await batch.commit().catch(() => {});
    }

    const convSnap = await getDocs(
      query(collection(db, 'users', uid, 'assistantConversations'), where('uid', '==', uid), limit(100))
    );
    for (const cDoc of convSnap.docs) {
      while (true) {
        const msgSnap = await getDocs(
          query(
            collection(db, 'users', uid, 'assistantConversations', cDoc.id, 'messages'),
            where('uid', '==', uid),
            limit(300)
          )
        );
        if (msgSnap.empty) break;
        const msgBatch = writeBatch(db);
        msgSnap.docs.forEach((m) => msgBatch.delete(m.ref));
        await msgBatch.commit();
        if (msgSnap.size < 300) break;
      }
      await deleteDoc(cDoc.ref);
    }

    await deleteCol('cards');
    await deleteCol('recurringTransactions');
    await deleteCol('goals');
    await deleteCol('categoryRules');
    await deleteCol('wallets');
    await deleteCol('debts');
    await deleteCol('annualProvisions');
    await deleteCol('closingChecklists');
    await deleteCol('netWorthSnapshots');
    await deleteCol('investments');
    await deleteCol('categories');

    await deleteDoc(doc(db, 'users', uid));
    await deleteUser(user);
  } catch (error) {
    throw error;
  }
}


