import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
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
  AssistantConversation,
  AssistantMessage,
  Category,
  CategoryRule,
  CreditCard,
  FinancialGoal,
  RecurringTransaction,
  Transaction,
  TransactionType,
  UserProfile,
} from '../types/finance';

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
  input: { name: string; type: TransactionType; color: string; monthlyLimitCents?: number }
): Promise<string> {
  const id = generateSafeId('cat');
  const path = `users/${uid}/categories/${id}`;
  const cleanName = input.name.trim().slice(0, 40);
  if (!cleanName) throw new Error('Informe o nome da categoria.');

  const safeLimit =
    input.type === 'expense'
      ? Math.max(0, Math.min(100_000_000_000, Math.trunc(input.monthlyLimitCents ?? 0)))
      : 0;

  try {
    await setDoc(doc(db, 'users', uid, 'categories', id), {
      uid,
      name: cleanName,
      type: input.type,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6',
      isDefault: false,
      monthlyLimitCents: safeLimit,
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
  input: { name: string; type: TransactionType; color: string; monthlyLimitCents?: number }
): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  const cleanName = input.name.trim().slice(0, 40);
  if (!cleanName) throw new Error('Informe o nome da categoria.');

  const safeLimit =
    input.type === 'expense'
      ? Math.max(0, Math.min(100_000_000_000, Math.trunc(input.monthlyLimitCents ?? 0)))
      : 0;

  try {
    await updateDoc(doc(db, 'users', uid, 'categories', categoryId), {
      name: cleanName,
      type: input.type,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6',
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
  }
): Promise<string> {
  const id = generateSafeId('tx');
  const path = `users/${uid}/transactions/${id}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId = input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName = cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && Boolean(input.isBoleto);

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

  try {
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
  }
): Promise<void> {
  const path = `users/${uid}/transactions/${transactionId}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId = input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName = cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
  const isBoletoFlag = input.type === 'expense' && !cleanCardId && Boolean(input.isBoleto);

  try {
    await updateDoc(doc(db, 'users', uid, 'transactions', transactionId), {
      description: cleanDesc,
      amountCents: Math.trunc(input.amountCents),
      type: input.type,
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim().slice(0, 40),
      date: input.date,
      notes: cleanNotes,
      cardId: cleanCardId,
      cardName: cleanCardName,
      isBoleto: isBoletoFlag,
      boletoPaid: isBoletoFlag ? Boolean(input.boletoPaid) : false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTransaction(uid: string, transactionId: string): Promise<void> {
  const path = `users/${uid}/transactions/${transactionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'transactions', transactionId));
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
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const txId of chunk) {
        batch.delete(doc(db, 'users', uid, 'transactions', txId));
      }
      await batch.commit();
      deletedCount += chunk.length;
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
    isBoleto?: boolean;
    dayOfMonth: number;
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
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId =
    input.type === 'expense' && input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName =
    cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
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
    isBoleto: isBoletoFlag,
    dayOfMonth: safeDay,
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
    isBoleto?: boolean;
    dayOfMonth: number;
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
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';
  const cleanCardId =
    input.type === 'expense' && input.cardId ? input.cardId.trim().slice(0, 128) : '';
  const cleanCardName =
    cleanCardId && input.cardName ? input.cardName.trim().slice(0, 50) : '';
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
      isBoleto: isBoletoFlag,
      dayOfMonth: safeDay,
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

  const matched = existingRules.find(
    (r) => r.type === input.type && r.pattern.trim().toLowerCase() === cleanPattern
  );

  if (matched) {
    const path = `users/${uid}/categoryRules/${matched.id}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'categoryRules', matched.id), {
        pattern: cleanPattern,
        type: input.type,
        categoryId: input.categoryId,
        categoryName: input.categoryName.trim().slice(0, 40),
        cardId: cleanCardId,
        cardName: cleanCardName,
        updatedAt: serverTimestamp(),
      });
      return matched.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  const id = generateSafeId('rule');
  const path = `users/${uid}/categoryRules/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'categoryRules', id), {
      uid,
      pattern: cleanPattern,
      type: input.type,
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim().slice(0, 40),
      cardId: cleanCardId,
      cardName: cleanCardName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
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
        if (cleanCardId) {
          txPayload.cardId = cleanCardId;
          if (cleanCardName) {
            txPayload.cardName = cleanCardName;
          }
        } else if (item.type === 'expense' && item.isBoleto) {
          txPayload.isBoleto = true;
          txPayload.boletoPaid = false;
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
