import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  CHARACTERS,
  LEGACY_STORY_ID_MAP,
  isLeadThinkingSpeaker,
  isThinkingSpeaker,
  normalizeStoryId,
} from '../shared/catalog';
import type { LanguageCode, StoryDefinition } from '../shared/catalog';
import type { ChatMessageDoc, ConversationDoc, UserProfileDoc } from '../types';
import { OperationType, db, handleFirestoreError } from './firebase';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

function clamp(str: string, max: number): string {
  return str.trim().slice(0, max);
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export async function ensureUserProfile(
  user: User,
  defaultLanguage: LanguageCode,
): Promise<UserProfileDoc> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: String(data.uid ?? user.uid),
        displayName: String(data.displayName ?? user.displayName ?? 'Reader'),
        email: String(data.email ?? user.email ?? ''),
        photoURL: String(data.photoURL ?? ''),
        preferredLanguage: data.preferredLanguage === 'hi' ? 'hi' : 'en',
        readerName: String(data.readerName ?? data.displayName ?? 'You'),
        role: data.role === 'admin' ? 'admin' : 'user',
        createdAtMs: toMillis(data.createdAt),
        updatedAtMs: toMillis(data.updatedAt),
      };
    }

    const email = clamp(user.email || 'reader@example.com', 160);
    const displayName = clamp(user.displayName || email.split('@')[0] || 'Reader', 60);
    const firstWord = displayName.split(/\s+/)[0] || displayName;
    const readerName = clamp(firstWord, 40);
    const photoURL = clamp(user.photoURL || '', 500);

    await setDoc(ref, {
      uid: user.uid,
      displayName,
      email,
      photoURL,
      preferredLanguage: defaultLanguage,
      readerName,
      role: 'user',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const now = Date.now();
    return {
      uid: user.uid,
      displayName,
      email,
      photoURL,
      preferredLanguage: defaultLanguage,
      readerName,
      role: 'user',
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  patch: Partial<Pick<UserProfileDoc, 'displayName' | 'readerName' | 'preferredLanguage'>>,
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof patch.displayName === 'string' && patch.displayName.trim().length > 0) {
    payload.displayName = clamp(patch.displayName, 60);
  }
  if (typeof patch.readerName === 'string' && patch.readerName.trim().length > 0) {
    payload.readerName = clamp(patch.readerName, 40);
  }
  if (patch.preferredLanguage === 'hi' || patch.preferredLanguage === 'en') {
    payload.preferredLanguage = patch.preferredLanguage;
  }

  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadUserConversations(uid: string): Promise<ConversationDoc[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(collection(db, 'users', uid, 'conversations'), where('uid', '==', uid), limit(20));
    const snap = await getDocs(q);
    const byCanonical = new Map<string, ConversationDoc>();
    for (const d of snap.docs) {
      const data = d.data();
      const rawStoryId = String(data.storyId ?? d.id);
      const canonicalStoryId = normalizeStoryId(rawStoryId);
      const docObj: ConversationDoc = {
        id: d.id,
        uid: String(data.uid),
        storyId: canonicalStoryId,
        language: (data.language === 'hi' ? 'hi' : 'en') as LanguageCode,
        friendLinesUsed: Number(data.friendLinesUsed ?? 0),
        currentMood: String(data.currentMood ?? 'guarded'),
        sceneLocation: String(data.sceneLocation ?? ''),
        lastMessagePreview: String(data.lastMessagePreview ?? ''),
        messageCount: Number(data.messageCount ?? 0),
        createdAtMs: toMillis(data.createdAt),
        updatedAtMs: toMillis(data.updatedAt),
      };
      const existing = byCanonical.get(canonicalStoryId);
      if (!existing || d.id === canonicalStoryId) {
        byCanonical.set(canonicalStoryId, docObj);
      }
    }
    return Array.from(byCanonical.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function getLeadSpeakerName(story: StoryDefinition): string {
  for (const id of story.castIds) {
    const c = CHARACTERS.find((p) => p.id === id);
    if (c?.isLead) return c.name;
  }
  const first = CHARACTERS.find((p) => p.id === story.castIds[0]);
  return first?.name ?? 'Charu';
}

export function buildLocalOpening(story: StoryDefinition, language: LanguageCode, uid: string): {
  conversation: ConversationDoc;
  messages: ChatMessageDoc[];
} {
  const seeds = language === 'hi' ? story.openingHi : story.openingEn;
  const leadName = getLeadSpeakerName(story);
  const now = Date.now();
  let friendLines = 0;
  const messages: ChatMessageDoc[] = seeds.map((seed, idx) => {
    if (
      seed.role === 'character' &&
      seed.speaker !== leadName &&
      !isLeadThinkingSpeaker(seed.speaker, leadName)
    ) {
      friendLines += 1;
    }
    return {
      id: randomId(`m${idx}`),
      uid,
      conversationId: story.id,
      storyId: story.id,
      role: seed.role,
      speaker: clamp(seed.speaker, 32),
      text: clamp(seed.text, 2000),
      language,
      clientSeq: idx + 1,
      createdAtMs: now + idx * 1000,
    };
  });
  const lastSpoken = [...messages]
    .reverse()
    .find((m) => m.role === 'character' && !isThinkingSpeaker(m.speaker));
  const last = lastSpoken ?? messages[messages.length - 1];
  const conversation: ConversationDoc = {
    id: story.id,
    uid,
    storyId: story.id,
    language,
    friendLinesUsed: friendLines,
    currentMood: story.initialMood,
    sceneLocation: story.initialLocation,
    lastMessagePreview: clamp(last ? `${last.speaker}: ${last.text}` : story.subtitle, 180),
    messageCount: messages.length,
    createdAtMs: now,
    updatedAtMs: now,
  };
  return { conversation, messages };
}

async function readConversationMessages(
  uid: string,
  conversationId: string,
  canonicalStoryId: string,
): Promise<ChatMessageDoc[]> {
  const msgPath = `users/${uid}/conversations/${conversationId}/messages`;
  try {
    const msgQuery = query(
      collection(db, 'users', uid, 'conversations', conversationId, 'messages'),
      where('uid', '==', uid),
      limit(250),
    );
    const msgSnap = await getDocs(msgQuery);
    return msgSnap.docs
      .map((d) => {
        const m = d.data();
        return {
          id: d.id,
          uid: String(m.uid),
          conversationId: canonicalStoryId,
          storyId: canonicalStoryId,
          role: (m.role === 'user' || m.role === 'narration' ? m.role : 'character') as ChatMessageDoc['role'],
          speaker: String(m.speaker ?? 'Charu'),
          text: String(m.text ?? ''),
          language: (m.language === 'hi' ? 'hi' : 'en') as LanguageCode,
          clientSeq: Number(m.clientSeq ?? 0),
          createdAtMs: toMillis(m.createdAt),
        };
      })
      .sort((a, b) => a.clientSeq - b.clientSeq || a.createdAtMs - b.createdAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, msgPath);
  }
}

async function migrateLegacyConversationIfPresent(
  uid: string,
  story: StoryDefinition,
): Promise<{ conversation: ConversationDoc; messages: ChatMessageDoc[] } | null> {
  const legacyIds = Object.entries(LEGACY_STORY_ID_MAP)
    .filter(([, canonical]) => canonical === story.id)
    .map(([legacy]) => legacy);

  for (const legacyId of legacyIds) {
    const legacyRef = doc(db, 'users', uid, 'conversations', legacyId);
    const legacySnap = await getDoc(legacyRef);
    if (!legacySnap.exists()) continue;

    const data = legacySnap.data();
    const legacyMessages = await readConversationMessages(uid, legacyId, story.id);
    if (legacyMessages.length === 0) continue;

    const migratedConv: ConversationDoc = {
      id: story.id,
      uid,
      storyId: story.id,
      language: data.language === 'hi' ? 'hi' : 'en',
      friendLinesUsed: Math.min(30, Math.max(0, Math.trunc(Number(data.friendLinesUsed ?? 0)))),
      currentMood: clamp(String(data.currentMood ?? story.initialMood), 32) || story.initialMood,
      sceneLocation:
        clamp(String(data.sceneLocation ?? story.initialLocation), 80) || story.initialLocation,
      lastMessagePreview: clamp(String(data.lastMessagePreview ?? story.subtitle), 180),
      messageCount: legacyMessages.length,
      createdAtMs: toMillis(data.createdAt),
      updatedAtMs: toMillis(data.updatedAt),
    };

    try {
      const targetRef = doc(db, 'users', uid, 'conversations', story.id);
      const createBatch = writeBatch(db);
      createBatch.set(targetRef, {
        uid,
        storyId: story.id,
        language: migratedConv.language,
        friendLinesUsed: migratedConv.friendLinesUsed,
        currentMood: migratedConv.currentMood,
        sceneLocation: migratedConv.sceneLocation,
        lastMessagePreview: migratedConv.lastMessagePreview,
        messageCount: migratedConv.messageCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      for (const msg of legacyMessages) {
        const msgRef = doc(db, 'users', uid, 'conversations', story.id, 'messages', msg.id);
        createBatch.set(msgRef, {
          uid,
          conversationId: story.id,
          storyId: story.id,
          role: msg.role,
          speaker: clamp(msg.speaker, 32) || 'Charu',
          text: clamp(msg.text, 2000) || '...',
          language: msg.language,
          clientSeq: Math.max(0, Math.trunc(msg.clientSeq)),
          createdAt: serverTimestamp(),
        });
      }
      await createBatch.commit();

      // Best-effort cleanup of legacy document after verified copy
      const delBatch = writeBatch(db);
      for (const msg of legacyMessages) {
        delBatch.delete(doc(db, 'users', uid, 'conversations', legacyId, 'messages', msg.id));
      }
      delBatch.delete(legacyRef);
      await delBatch.commit().catch(() => {});

      return { conversation: migratedConv, messages: legacyMessages };
    } catch (err) {
      console.error('Legacy conversation migration failed, starting fresh:', err);
      return null;
    }
  }
  return null;
}

export async function loadOrCreateConversation(
  uid: string,
  story: StoryDefinition,
  language: LanguageCode,
): Promise<{ conversation: ConversationDoc; messages: ChatMessageDoc[] }> {
  const convPath = `users/${uid}/conversations/${story.id}`;
  const convRef = doc(db, 'users', uid, 'conversations', story.id);
  try {
    const convSnap = await getDoc(convRef);
    if (convSnap.exists()) {
      const data = convSnap.data();
      const conversation: ConversationDoc = {
        id: convSnap.id,
        uid: String(data.uid),
        storyId: story.id,
        language: data.language === 'hi' ? 'hi' : 'en',
        friendLinesUsed: Number(data.friendLinesUsed ?? 0),
        currentMood: String(data.currentMood ?? story.initialMood),
        sceneLocation: String(data.sceneLocation ?? story.initialLocation),
        lastMessagePreview: String(data.lastMessagePreview ?? ''),
        messageCount: Number(data.messageCount ?? 0),
        createdAtMs: toMillis(data.createdAt),
        updatedAtMs: toMillis(data.updatedAt),
      };

      const messages = await readConversationMessages(uid, story.id, story.id);
      if (messages.length > 0) {
        return { conversation, messages };
      }
    } else {
      const migrated = await migrateLegacyConversationIfPresent(uid, story);
      if (migrated) return migrated;
    }

    // Create or re-seed conversation + opening scene atomically
    return await seedConversationBatch(uid, story, language, convSnap.exists());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, convPath);
  }
}

async function seedConversationBatch(
  uid: string,
  story: StoryDefinition,
  language: LanguageCode,
  isExisting: boolean,
): Promise<{ conversation: ConversationDoc; messages: ChatMessageDoc[] }> {
  const convPath = `users/${uid}/conversations/${story.id}`;
  const convRef = doc(db, 'users', uid, 'conversations', story.id);
  const { conversation, messages } = buildLocalOpening(story, language, uid);
  try {
    const batch = writeBatch(db);
    if (isExisting) {
      batch.update(convRef, {
        language,
        friendLinesUsed: conversation.friendLinesUsed,
        currentMood: clamp(conversation.currentMood, 32),
        sceneLocation: clamp(conversation.sceneLocation, 80),
        lastMessagePreview: clamp(conversation.lastMessagePreview, 180),
        messageCount: messages.length,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(convRef, {
        uid,
        storyId: story.id,
        language,
        friendLinesUsed: conversation.friendLinesUsed,
        currentMood: clamp(conversation.currentMood, 32),
        sceneLocation: clamp(conversation.sceneLocation, 80),
        lastMessagePreview: clamp(conversation.lastMessagePreview, 180),
        messageCount: messages.length,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    for (const msg of messages) {
      const msgRef = doc(db, 'users', uid, 'conversations', story.id, 'messages', msg.id);
      batch.set(msgRef, {
        uid,
        conversationId: story.id,
        storyId: story.id,
        role: msg.role,
        speaker: clamp(msg.speaker, 32),
        text: clamp(msg.text, 2000),
        language: msg.language,
        clientSeq: msg.clientSeq,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return { conversation, messages };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
  }
}

export async function appendTurnMessages(
  uid: string,
  storyId: string,
  newMessages: ChatMessageDoc[],
  update: {
    language: LanguageCode;
    friendLinesUsed: number;
    currentMood: string;
    sceneLocation: string;
    lastMessagePreview: string;
    messageCount: number;
  },
): Promise<void> {
  const convPath = `users/${uid}/conversations/${storyId}`;
  const convRef = doc(db, 'users', uid, 'conversations', storyId);
  try {
    const batch = writeBatch(db);
    for (const msg of newMessages) {
      const msgRef = doc(db, 'users', uid, 'conversations', storyId, 'messages', msg.id);
      batch.set(msgRef, {
        uid,
        conversationId: storyId,
        storyId,
        role: msg.role,
        speaker: clamp(msg.speaker, 32),
        text: clamp(msg.text, 2000),
        language: msg.language,
        clientSeq: msg.clientSeq,
        createdAt: serverTimestamp(),
      });
    }
    batch.update(convRef, {
      language: update.language,
      friendLinesUsed: Math.min(30, Math.max(0, Math.trunc(update.friendLinesUsed))),
      currentMood: clamp(update.currentMood || 'guarded', 32),
      sceneLocation: clamp(update.sceneLocation || 'In Scene', 80),
      lastMessagePreview: clamp(update.lastMessagePreview, 180),
      messageCount: Math.min(10000, Math.max(0, Math.trunc(update.messageCount))),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
  }
}

export async function updateConversationLanguage(
  uid: string,
  storyId: string,
  language: LanguageCode,
): Promise<void> {
  const convPath = `users/${uid}/conversations/${storyId}`;
  const convRef = doc(db, 'users', uid, 'conversations', storyId);
  try {
    await updateDoc(convRef, {
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function restartConversation(
  uid: string,
  story: StoryDefinition,
  language: LanguageCode,
): Promise<{ conversation: ConversationDoc; messages: ChatMessageDoc[] }> {
  const convPath = `users/${uid}/conversations/${story.id}`;
  const msgCol = collection(db, 'users', uid, 'conversations', story.id, 'messages');
  try {
    const convRef = doc(db, 'users', uid, 'conversations', story.id);
    const convSnap = await getDoc(convRef);
    const existingSnap = await getDocs(query(msgCol, where('uid', '==', uid), limit(300)));
    if (!existingSnap.empty) {
      const delBatch = writeBatch(db);
      for (const d of existingSnap.docs) {
        delBatch.delete(d.ref);
      }
      await delBatch.commit();
    }
    return await seedConversationBatch(uid, story, language, convSnap.exists());
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}

export function createMessageDraft(params: {
  uid: string;
  storyId: string;
  role: ChatMessageDoc['role'];
  speaker: string;
  text: string;
  language: LanguageCode;
  clientSeq: number;
}): ChatMessageDoc {
  return {
    id: randomId('msg'),
    uid: params.uid,
    conversationId: params.storyId,
    storyId: params.storyId,
    role: params.role,
    speaker: clamp(params.speaker, 32),
    text: clamp(params.text, 2000),
    language: params.language,
    clientSeq: params.clientSeq,
    createdAtMs: Date.now(),
  };
}
