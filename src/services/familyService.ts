import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  FamilyConversation,
  FamilyGroup,
  FamilyMember,
  FamilyMemberSummary,
  FamilyMessage,
} from '../types/finance';

function generateSafeId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `NEXO-${suffix}`;
}

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    return Number((ts as { seconds: number }).seconds) * 1000;
  }
  return 0;
}

export async function createFamilyGroup(user: User, familyName: string): Promise<string> {
  const cleanName = familyName.trim().slice(0, 80);
  if (!cleanName) throw new Error('Informe o nome do grupo familiar.');

  const familyId = generateSafeId('fam');
  const inviteCode = generateInviteCode();
  const displayName =
    (user.displayName && user.displayName.trim().slice(0, 100)) ||
    (user.email ? user.email.split('@')[0].slice(0, 100) : 'Administrador');
  const email = (user.email || 'usuario@nexofinance.local').slice(0, 254);

  const path = `families/${familyId}`;
  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'families', familyId), {
      familyId,
      name: cleanName,
      ownerUid: user.uid,
      inviteCode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'familyInvites', inviteCode), {
      inviteCode,
      familyId,
      familyName: cleanName,
      ownerUid: user.uid,
      active: true,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'families', familyId, 'members', user.uid), {
      uid: user.uid,
      familyId,
      displayName,
      email,
      role: 'owner',
      shareSummary: true,
      inviteCodeUsed: inviteCode,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'users', user.uid), {
      familyId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return familyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function joinFamilyByInviteCode(user: User, rawCode: string): Promise<string> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9\-]{6,24}$/.test(code)) {
    throw new Error('Código de convite inválido. Confira o formato (ex.: NEXO-ABC123).');
  }

  const invitePath = `familyInvites/${code}`;
  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'familyInvites', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, invitePath);
  }

  if (!inviteSnap.exists()) {
    throw new Error('Código de convite não encontrado. Peça um código atualizado ao administrador.');
  }

  const inviteData = inviteSnap.data() as {
    familyId: string;
    familyName: string;
    active: boolean;
  };

  if (!inviteData.active) {
    throw new Error('Este código de convite foi desativado. Solicite o novo código da família.');
  }

  const familyId = inviteData.familyId;
  const displayName =
    (user.displayName && user.displayName.trim().slice(0, 100)) ||
    (user.email ? user.email.split('@')[0].slice(0, 100) : 'Membro');
  const email = (user.email || 'usuario@nexofinance.local').slice(0, 254);

  const memberPath = `families/${familyId}/members/${user.uid}`;
  try {
    const existingMember = await getDoc(doc(db, 'families', familyId, 'members', user.uid));
    const batch = writeBatch(db);

    if (!existingMember.exists()) {
      batch.set(doc(db, 'families', familyId, 'members', user.uid), {
        uid: user.uid,
        familyId,
        displayName,
        email,
        role: 'member',
        shareSummary: true,
        inviteCodeUsed: code,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'users', user.uid), {
      familyId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return familyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, memberPath);
  }
}

export async function regenerateFamilyInviteCode(
  user: User,
  family: FamilyGroup
): Promise<string> {
  const newCode = generateInviteCode();
  const path = `families/${family.familyId}`;

  try {
    const batch = writeBatch(db);

    if (family.inviteCode) {
      batch.update(doc(db, 'familyInvites', family.inviteCode), {
        active: false,
      });
    }

    batch.set(doc(db, 'familyInvites', newCode), {
      inviteCode: newCode,
      familyId: family.familyId,
      familyName: family.name,
      ownerUid: user.uid,
      active: true,
      createdAt: serverTimestamp(),
    });

    batch.update(doc(db, 'families', family.familyId), {
      inviteCode: newCode,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return newCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleMemberShareSummary(
  familyId: string,
  uid: string,
  shareSummary: boolean
): Promise<void> {
  const path = `families/${familyId}/members/${uid}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'members', uid), {
      shareSummary,
      updatedAt: serverTimestamp(),
    });

    if (!shareSummary) {
      await deleteDoc(doc(db, 'families', familyId, 'memberSummaries', uid)).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncMemberSummary(
  familyId: string,
  summary: Omit<FamilyMemberSummary, 'updatedAt'>
): Promise<void> {
  const path = `families/${familyId}/memberSummaries/${summary.uid}`;
  try {
    await setDoc(doc(db, 'families', familyId, 'memberSummaries', summary.uid), {
      uid: summary.uid,
      familyId: summary.familyId,
      displayName: summary.displayName.trim().slice(0, 100) || 'Membro',
      monthKey: summary.monthKey,
      monthIncomeCents: Math.trunc(summary.monthIncomeCents),
      monthExpenseCents: Math.trunc(summary.monthExpenseCents),
      currentBalanceCents: Math.trunc(summary.currentBalanceCents),
      topCategoriesJson: (summary.topCategoriesJson || '[]').slice(0, 2000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function leaveFamilyGroup(familyId: string, uid: string): Promise<void> {
  const path = `families/${familyId}/members/${uid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'families', familyId, 'members', uid));
    batch.delete(doc(db, 'families', familyId, 'memberSummaries', uid));
    batch.update(doc(db, 'users', uid), {
      familyId: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearBrokenFamilyReference(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      familyId: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeMemberFromFamily(
  familyId: string,
  targetUid: string
): Promise<void> {
  const path = `families/${familyId}/members/${targetUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'families', familyId, 'members', targetUid));
    batch.delete(doc(db, 'families', familyId, 'memberSummaries', targetUid));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteFamilyGroup(
  family: FamilyGroup,
  ownerUid: string
): Promise<void> {
  const path = `families/${family.familyId}`;
  try {
    // Delete conversations and messages first
    const convSnap = await getDocs(
      query(
        collection(db, 'families', family.familyId, 'assistantConversations'),
        where('familyId', '==', family.familyId),
        limit(50)
      )
    );
    for (const cDoc of convSnap.docs) {
      while (true) {
        const msgSnap = await getDocs(
          query(
            collection(db, 'families', family.familyId, 'assistantConversations', cDoc.id, 'messages'),
            where('familyId', '==', family.familyId),
            limit(400)
          )
        );
        if (msgSnap.empty) break;

        const msgBatch = writeBatch(db);
        msgSnap.docs.forEach((m) => msgBatch.delete(m.ref));
        await msgBatch.commit();

        if (msgSnap.size < 400) break;
      }
      await deleteDoc(cDoc.ref);
    }

    const summariesSnap = await getDocs(
      query(
        collection(db, 'families', family.familyId, 'memberSummaries'),
        where('familyId', '==', family.familyId),
        limit(50)
      )
    );
    const membersSnap = await getDocs(
      query(
        collection(db, 'families', family.familyId, 'members'),
        where('familyId', '==', family.familyId),
        limit(50)
      )
    );

    const batch = writeBatch(db);
    summariesSnap.docs.forEach((d) => batch.delete(d.ref));
    membersSnap.docs.forEach((d) => batch.delete(d.ref));
    if (family.inviteCode) {
      batch.delete(doc(db, 'familyInvites', family.inviteCode));
    }
    batch.update(doc(db, 'users', ownerUid), {
      familyId: '',
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'families', family.familyId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeFamilyGroup(
  familyId: string,
  onData: (family: FamilyGroup | null, notFoundOrRemoved?: boolean) => void
): () => void {
  const path = `families/${familyId}`;
  return onSnapshot(
    doc(db, 'families', familyId),
    (snap) => {
      if (!snap.exists()) {
        onData(null, true);
        return;
      }
      onData(snap.data() as FamilyGroup, false);
    },
    (error) => {
      // If user was removed from family by owner, permission-denied indicates membership ended
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        onData(null, true);
        return;
      }
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeFamilyMembers(
  familyId: string,
  onData: (members: FamilyMember[]) => void
): () => void {
  const path = `families/${familyId}/members`;
  const q = query(
    collection(db, 'families', familyId, 'members'),
    where('familyId', '==', familyId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as FamilyMember);
      items.sort((a, b) => {
        if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
        return a.displayName.localeCompare(b.displayName, 'pt-BR');
      });
      onData(items);
    },
    (error) => {
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        onData([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeFamilyMemberSummaries(
  familyId: string,
  onData: (summaries: FamilyMemberSummary[]) => void
): () => void {
  const path = `families/${familyId}/memberSummaries`;
  const q = query(
    collection(db, 'families', familyId, 'memberSummaries'),
    where('familyId', '==', familyId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as FamilyMemberSummary);
      onData(items);
    },
    (error) => {
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        onData([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeFamilyConversations(
  familyId: string,
  onData: (convs: FamilyConversation[]) => void
): () => void {
  const path = `families/${familyId}/assistantConversations`;
  const q = query(
    collection(db, 'families', familyId, 'assistantConversations'),
    where('familyId', '==', familyId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: FamilyConversation[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<FamilyConversation, 'id'>),
      }));
      items.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
      onData(items);
    },
    (error) => {
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        onData([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeFamilyMessages(
  familyId: string,
  conversationId: string,
  onData: (msgs: FamilyMessage[]) => void
): () => void {
  const path = `families/${familyId}/assistantConversations/${conversationId}/messages`;
  const q = query(
    collection(db, 'families', familyId, 'assistantConversations', conversationId, 'messages'),
    where('familyId', '==', familyId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: FamilyMessage[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<FamilyMessage, 'id'>),
      }));
      items.sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
      onData(items);
    },
    (error) => {
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        onData([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createFamilyConversationWithFirstMessage(
  familyId: string,
  userUid: string,
  authorName: string,
  title: string,
  firstContent: string
): Promise<string> {
  const convId = generateSafeId('fconv');
  const msgId = generateSafeId('fmsg');
  const path = `families/${familyId}/assistantConversations/${convId}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'families', familyId, 'assistantConversations', convId), {
      familyId,
      createdByUid: userUid,
      createdByName: authorName.trim().slice(0, 100) || 'Membro',
      title: title.trim().slice(0, 100) || 'Análise da família',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'families', familyId, 'assistantConversations', convId, 'messages', msgId),
      {
        familyId,
        senderUid: userUid,
        authorName: authorName.trim().slice(0, 100) || 'Membro',
        role: 'user',
        content: firstContent.trim().slice(0, 8000),
        createdAt: serverTimestamp(),
      }
    );
    await batch.commit();
    return convId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function addFamilyMessage(
  familyId: string,
  conversationId: string,
  userUid: string,
  authorName: string,
  role: 'user' | 'assistant',
  content: string
): Promise<string> {
  const msgId = generateSafeId('fmsg');
  const path = `families/${familyId}/assistantConversations/${conversationId}/messages/${msgId}`;

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'families', familyId, 'assistantConversations', conversationId, 'messages', msgId),
      {
        familyId,
        senderUid: userUid,
        authorName: role === 'assistant' ? 'NEXO IA (Família)' : authorName.trim().slice(0, 100) || 'Membro',
        role,
        content: content.trim().slice(0, 8000),
        createdAt: serverTimestamp(),
      }
    );
    batch.update(doc(db, 'families', familyId, 'assistantConversations', conversationId), {
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return msgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFamilyConversation(
  familyId: string,
  conversationId: string
): Promise<void> {
  const path = `families/${familyId}/assistantConversations/${conversationId}`;
  try {
    while (true) {
      const msgSnap = await getDocs(
        query(
          collection(db, 'families', familyId, 'assistantConversations', conversationId, 'messages'),
          where('familyId', '==', familyId),
          limit(400)
        )
      );
      if (msgSnap.empty) break;

      const batch = writeBatch(db);
      msgSnap.docs.forEach((m) => batch.delete(m.ref));
      await batch.commit();

      if (msgSnap.size < 400) break;
    }

    await deleteDoc(doc(db, 'families', familyId, 'assistantConversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
