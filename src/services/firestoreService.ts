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

export async function incrementAiDailyUsage(uid: string, profile: UserProfile | null): Promise<void> {
  const today = getTodaySaoPauloISO();
  const path = `users/${uid}`;
  const isSameDay = profile?.aiLastRequestDate === today;
  const nextCount = isSameDay ? (profile?.aiRequestsToday ?? 0) + 1 : 1;

  try {
    await updateDoc(doc(db, 'users', uid), {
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
  input: { name: string; type: TransactionType; color: string }
): Promise<string> {
  const id = generateSafeId('cat');
  const path = `users/${uid}/categories/${id}`;
  const cleanName = input.name.trim().slice(0, 40);
  if (!cleanName) throw new Error('Informe o nome da categoria.');

  try {
    await setDoc(doc(db, 'users', uid, 'categories', id), {
      uid,
      name: cleanName,
      type: input.type,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6',
      isDefault: false,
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
  input: { name: string; type: TransactionType; color: string }
): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  const cleanName = input.name.trim().slice(0, 40);
  if (!cleanName) throw new Error('Informe o nome da categoria.');

  try {
    await updateDoc(doc(db, 'users', uid, 'categories', categoryId), {
      name: cleanName,
      type: input.type,
      color: /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#3B82F6',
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
  }
): Promise<string> {
  const id = generateSafeId('tx');
  const path = `users/${uid}/transactions/${id}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';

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

  try {
    await setDoc(doc(db, 'users', uid, 'transactions', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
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
  }
): Promise<void> {
  const path = `users/${uid}/transactions/${transactionId}`;
  const cleanDesc = input.description.trim().slice(0, 120);
  const cleanNotes = input.notes ? input.notes.trim().slice(0, 300) : '';

  try {
    await updateDoc(doc(db, 'users', uid, 'transactions', transactionId), {
      description: cleanDesc,
      amountCents: Math.trunc(input.amountCents),
      type: input.type,
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim().slice(0, 40),
      date: input.date,
      notes: cleanNotes,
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
    const msgsSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'assistantConversations', conversationId, 'messages'),
        where('uid', '==', uid),
        limit(100)
      )
    );
    const batch = writeBatch(db);
    msgsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'users', uid, 'assistantConversations', conversationId));
    await batch.commit();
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
