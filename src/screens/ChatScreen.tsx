import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Crown,
  Globe,
  RotateCcw,
  SendHorizontal,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  CHARACTERS,
  createInitialStoryRelationships,
  getCharacterByName,
  getStoryInitialStanding,
  isScriptFormatStory,
  isSingleThreadStory,
  isThinkingSpeaker,
} from '../shared/catalog';
import type {
  CharacterId,
  LanguageCode,
  StoryDefinition,
  StoryRelationships,
} from '../shared/catalog';
import type { ChatMessageDoc, ConversationDoc, RelationshipChange } from '../types';
import { ApiError, resetStoryRelationships, streamChatTurn } from '../lib/api';
import type { ChatStreamEvent } from '../lib/api';
import {
  appendTurnMessages,
  buildLocalOpening,
  createMessageDraft,
  loadOrCreateConversation,
  restartConversation,
  updateConversationLanguage,
} from '../lib/firestoreStore';
import { isFirestoreOfflineError } from '../lib/firebase';
import {
  incrementTurnCount,
  readAndVerifyAdFreePass,
  shouldTriggerAdAfterTurn,
} from '../lib/adFreePass';
import { AdInterstitialOverlay } from '../components/AdInterstitialOverlay';
import { CharacterAvatar } from '../components/Artwork';
import { HateLoveMeter, formatDeltaText } from '../components/HateLoveMeter';

interface ChatScreenProps {
  story: StoryDefinition;
  user: User | null;
  readerName: string;
  language: LanguageCode;
  monetagZoneId: string;
  adFreeActive: boolean;
  storyRelationships?: StoryRelationships;
  maxFriendLinesGlobal: number;
  onBack: () => void;
  onSignIn: () => void;
  onOpenProPass: () => void;
  onRelationshipsChange: (next: StoryRelationships, storyId?: string) => void;
  onConversationUpdated: () => void;
  onLanguageChange: (lang: LanguageCode) => Promise<void>;
}

interface StreamingDraftItem {
  index: number;
  role: 'narration' | 'character';
  speaker: string;
  text: string;
  done: boolean;
}

interface ThreadLineItem {
  key: string;
  speaker: string;
  text: string;
  isStreaming?: boolean;
  isActiveCursor?: boolean;
}

type SingleThreadBlock =
  | { kind: 'narration'; key: string; msg: ChatMessageDoc }
  | { kind: 'user'; key: string; msg: ChatMessageDoc }
  | { kind: 'thread'; key: string; items: ChatMessageDoc[] };

interface ScriptLineItem {
  key: string;
  role: 'narration' | 'character';
  speaker: string;
  text: string;
  isStreaming?: boolean;
  isDone?: boolean;
  isActiveCursor?: boolean;
}

type ScriptThreadBlock =
  | { kind: 'user'; key: string; msg: ChatMessageDoc }
  | { kind: 'turn'; key: string; items: ChatMessageDoc[] };

const FRIEND_LABEL_COLOR_CLASS: Record<string, string> = {
  aadhya: 'text-[#F472B6]',
  reyansh: 'text-[#C4B5FD]',
  myra: 'text-[#F0ABFC]',
  arjun: 'text-[#A5B4FC]',
};

function getFriendLabelClass(speaker: string): string {
  return FRIEND_LABEL_COLOR_CLASS[speaker.trim().toLowerCase()] ?? 'text-[#D8B4FE]';
}

function renderSingleThreadLine(line: ThreadLineItem, leadName: string): React.ReactNode {
  const isThought = isThinkingSpeaker(line.speaker);
  const isLeadSpoken =
    !isThought && line.speaker.trim().toLowerCase() === leadName.trim().toLowerCase();
  const displayLabel = isThought ? `${leadName} (thinking)` : line.speaker;

  const content =
    line.text.length > 0 ? (
      <>
        {line.text}
        {line.isActiveCursor && (
          <span
            aria-hidden="true"
            className="inline-block w-[2px] h-[0.95em] ml-0.5 align-text-bottom bg-[#E9D5FF] animate-pulse"
          />
        )}
      </>
    ) : line.isStreaming ? (
      <span className="inline-flex items-center gap-1 ml-1 align-middle">
        <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-1" />
        <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-2" />
        <span className="w-1.5 h-1.5 rounded-full bg-[#F472B6] typing-dot-3" />
      </span>
    ) : null;

  if (isThought) {
    return (
      <p
        key={line.key}
        className="pl-3 border-l border-[#C084FC]/30 text-[13.5px] sm:text-[14px] italic leading-relaxed text-[#B6ABC9]/90 whitespace-pre-wrap break-words"
      >
        <span className="not-italic font-medium text-[12px] text-[#A496C4]">
          {displayLabel}:{' '}
        </span>
        {content}
      </p>
    );
  }

  if (isLeadSpoken) {
    return (
      <p
        key={line.key}
        className="glass-thread-charu rounded-xl px-3 py-2 text-[15px] leading-relaxed text-white font-medium whitespace-pre-wrap break-words"
      >
        <span className="font-bold text-[#F5D0FE]">{displayLabel}: </span>
        {content}
      </p>
    );
  }

  return (
    <p
      key={line.key}
      className="px-1 py-0.5 text-[14.5px] sm:text-[15px] leading-relaxed text-[#E2D9F3] whitespace-pre-wrap break-words"
    >
      <span className={`font-semibold ${getFriendLabelClass(line.speaker)}`}>{displayLabel}: </span>
      {content}
    </p>
  );
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatMood(mood: string): string {
  if (!mood) return 'Guarded';
  return mood.charAt(0).toUpperCase() + mood.slice(1);
}

function formatScriptQuote(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed;
  }
  return `"${text}"`;
}

function renderScriptThreadLine(line: ScriptLineItem, leadName: string): React.ReactNode {
  const isNarration =
    line.role === 'narration' || line.speaker === 'Narration' || line.speaker === 'Scene';
  const isThought = !isNarration && isThinkingSpeaker(line.speaker);
  const isLeadSpoken =
    !isNarration &&
    !isThought &&
    line.speaker.trim().toLowerCase() === leadName.trim().toLowerCase();

  const cursor = line.isActiveCursor ? (
    <span
      aria-hidden="true"
      className="inline-block w-[2px] h-[0.95em] ml-0.5 align-text-bottom bg-[#E9D5FF] animate-pulse"
    />
  ) : null;

  const typingDots = line.isStreaming ? (
    <span className="inline-flex items-center gap-1 ml-1 align-middle">
      <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-1" />
      <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-2" />
      <span className="w-1.5 h-1.5 rounded-full bg-[#F472B6] typing-dot-3" />
    </span>
  ) : null;

  const plainContent =
    line.text.length > 0 ? (
      <>
        {line.text}
        {cursor}
      </>
    ) : (
      typingDots
    );

  if (isNarration) {
    return (
      <p
        key={line.key}
        className="px-1 py-0.5 text-[13.5px] sm:text-[14px] italic leading-relaxed text-[#C8BCDF]/95 whitespace-pre-wrap break-words"
      >
        <span className="not-italic font-semibold text-[12px] text-[#C4B5FD]/90">Narration: </span>
        {plainContent}
      </p>
    );
  }

  if (isThought) {
    return (
      <p
        key={line.key}
        className="pl-3 border-l-2 border-[#C084FC]/35 text-[13.5px] sm:text-[14px] italic leading-relaxed text-[#B6ABC9]/90 whitespace-pre-wrap break-words"
      >
        <span className="not-italic font-medium text-[12px] text-[#A496C4]">
          {leadName} Thinking:{' '}
        </span>
        {plainContent}
      </p>
    );
  }

  const spokenText =
    line.isStreaming && !line.isDone
      ? `"${line.text.startsWith('"') ? line.text.slice(1) : line.text}`
      : formatScriptQuote(line.text);

  const quotedContent =
    line.text.length > 0 ? (
      <>
        {spokenText}
        {cursor}
      </>
    ) : (
      typingDots
    );

  if (isLeadSpoken) {
    return (
      <p
        key={line.key}
        className="glass-thread-charu rounded-xl px-3 py-2 text-[15px] leading-relaxed text-white font-medium whitespace-pre-wrap break-words"
      >
        <span className="font-bold text-[#F5D0FE]">{line.speaker}: </span>
        {quotedContent}
      </p>
    );
  }

  return (
    <p
      key={line.key}
      className="px-1 py-0.5 text-[14.5px] sm:text-[15px] leading-relaxed text-[#E2D9F3] whitespace-pre-wrap break-words"
    >
      <span className={`font-semibold ${getFriendLabelClass(line.speaker)}`}>{line.speaker}: </span>
      {quotedContent}
    </p>
  );
}

function renderTurnShifts(turnShifts?: RelationshipChange[]): React.ReactNode {
  if (!turnShifts || turnShifts.length === 0) return null;
  return (
    <div className="py-1 px-2 text-center space-y-0.5 animate-fade-up">
      {turnShifts.map((ch) => {
        const info = formatDeltaText(ch.loveDelta, ch.quality, ch.hate);
        if (!info) return null;
        return (
          <p key={ch.characterId} className="text-[11px] text-[#C8BCDF]">
            <span className="font-semibold text-[#F6F3FC]">{ch.name}</span>{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className={`font-semibold tabular-nums ${info.toneClass}`}>{info.text}</span>
            {ch.reason ? (
              <>
                {' '}
                <span aria-hidden="true">·</span> {ch.reason}
              </>
            ) : null}
          </p>
        );
      })}
    </div>
  );
}

export const ChatScreen: React.FC<ChatScreenProps> = ({
  story,
  user,
  readerName,
  language,
  monetagZoneId,
  adFreeActive,
  storyRelationships,
  maxFriendLinesGlobal,
  onBack,
  onSignIn,
  onOpenProPass,
  onRelationshipsChange,
  onConversationUpdated,
  onLanguageChange,
}) => {
  const [conversation, setConversation] = useState<ConversationDoc | null>(null);
  const [messages, setMessages] = useState<ChatMessageDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamingItems, setStreamingItems] = useState<StreamingDraftItem[]>([]);
  const [restarting, setRestarting] = useState(false);
  const [input, setInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadRetryKey, setLoadRetryKey] = useState(0);
  const [showAdOverlay, setShowAdOverlay] = useState(false);
  const [adToast, setAdToast] = useState('');
  const [showRestartModal, setShowRestartModal] = useState(false);
  const [restartLang, setRestartLang] = useState<LanguageCode>(language);
  const [showMetersTray, setShowMetersTray] = useState(false);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [focusedCharId, setFocusedCharId] = useState<CharacterId>('charu');
  const [recentShiftMap, setRecentShiftMap] = useState<Record<string, RelationshipChange[]>>({});
  const [latestHeaderDelta, setLatestHeaderDelta] = useState<RelationshipChange | null>(null);
  const [localRelationships, setLocalRelationships] = useState<StoryRelationships>(() =>
    createInitialStoryRelationships(story.castIds, '', story.id),
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeStreamAbortRef = useRef<AbortController | null>(null);
  const streamGenRef = useRef(0);
  const activeStoryIdRef = useRef(story.id);
  const nearBottomRef = useRef(true);
  const adToastTimerRef = useRef<number | null>(null);

  const showAdToast = (text: string) => {
    setAdToast(text);
    if (adToastTimerRef.current !== null) {
      window.clearTimeout(adToastTimerRef.current);
    }
    adToastTimerRef.current = window.setTimeout(() => {
      setAdToast('');
      adToastTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (adToastTimerRef.current !== null) {
        window.clearTimeout(adToastTimerRef.current);
      }
    };
  }, []);

  const effectiveFriendMax =
    story.friendMaxLines === 0 ? 0 : Math.min(story.friendMaxLines, maxFriendLinesGlobal);

  const cast = useMemo(
    () => CHARACTERS.filter((c) => story.castIds.includes(c.id)),
    [story.castIds],
  );

  const leadCharacter = useMemo(
    () => cast.find((c) => c.isLead) ?? cast[0],
    [cast],
  );

  const singleThread = isSingleThreadStory(story.id);
  const scriptFormat = isScriptFormatStory(story.id);
  const initialStanding = useMemo(() => getStoryInitialStanding(story.id), [story.id]);
  const leadName = leadCharacter?.name ?? 'Charu';
  const hasUserMessages = useMemo(() => messages.some((m) => m.role === 'user'), [messages]);

  const activeRelationships: StoryRelationships = useMemo(() => {
    const base = createInitialStoryRelationships(story.castIds, '', story.id);
    const source = user && storyRelationships ? storyRelationships : localRelationships;
    for (const id of story.castIds) {
      if (source[id]) {
        base[id] = source[id];
      }
    }
    return base;
  }, [story.castIds, story.id, user, storyRelationships, localRelationships]);

  const activeLang: LanguageCode = conversation?.language ?? language;

  const focusedCharacter = useMemo(
    () => cast.find((c) => c.id === focusedCharId) ?? cast[0],
    [cast, focusedCharId],
  );

  const isPassActiveNow = adFreeActive || readAndVerifyAdFreePass().active;

  const scrollToBottom = (smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  };

  const cancelActiveStream = () => {
    streamGenRef.current += 1;
    if (activeStreamAbortRef.current) {
      activeStreamAbortRef.current.abort();
      activeStreamAbortRef.current = null;
    }
    setStreamingItems([]);
    setSending(false);
  };

  useEffect(() => {
    return () => {
      if (activeStreamAbortRef.current) {
        activeStreamAbortRef.current.abort();
        activeStreamAbortRef.current = null;
      }
      streamGenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    activeStoryIdRef.current = story.id;
    cancelActiveStream();
    setConversation(null);
    setMessages([]);
    setFocusedCharId(leadCharacter?.id ?? 'charu');
    setShowMetersTray(false);
    setRecentShiftMap({});
    setLatestHeaderDelta(null);
    setCanRetry(false);
    setLocalRelationships(createInitialStoryRelationships(story.castIds, '', story.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.id, story.castIds]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | null = null;
    setLoading(true);
    setErrorMsg('');
    setCanRetry(false);
    setLoadFailed(false);

    if (!user) {
      const preview = buildLocalOpening(story, language, 'guest_preview');
      setConversation(preview.conversation);
      setMessages(preview.messages);
      setLoading(false);
      requestAnimationFrame(() => {
        if (scriptFormat) {
          scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
        } else {
          scrollToBottom(false);
        }
      });
      return;
    }

    const runLoad = (attempt: number) => {
      loadOrCreateConversation(user.uid, story, language)
        .then((res) => {
          if (cancelled) return;
          setConversation(res.conversation);
          setMessages(res.messages);
          setRestartLang(res.conversation.language);
          setLoadFailed(false);
          setErrorMsg('');
          onConversationUpdated();
          const isFreshScript = scriptFormat && !res.messages.some((m) => m.role === 'user');
          requestAnimationFrame(() => {
            if (isFreshScript) {
              scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
            } else {
              scrollToBottom(false);
            }
          });
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          if (attempt === 0 && isFirestoreOfflineError(err)) {
            retryTimer = window.setTimeout(() => {
              if (!cancelled) runLoad(1);
            }, 1800);
            return;
          }
          console.error(err);
          setLoadFailed(true);
          setErrorMsg(
            isFirestoreOfflineError(err)
              ? 'Could not reach cloud storage. Check your connection and try again.'
              : 'Could not load your saved story history. Please try again.',
          );
          setLoading(false);
        });
    };

    runLoad(0);

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
    // Intentionally depend on uid, story.id, and manual retry key; language switches are handled explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, story.id, loadRetryKey]);

  useEffect(() => {
    if (!loadFailed || !user) return;
    const handleOnline = () => setLoadRetryKey((k) => k + 1);
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [loadFailed, user]);

  // Update guest preview opening if language toggles while signed out
  useEffect(() => {
    if (!user) {
      const preview = buildLocalOpening(story, language, 'guest_preview');
      setConversation(preview.conversation);
      setMessages(preview.messages);
    }
  }, [user, story, language]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distanceFromBottom < 140;
    setShowScrollBtn(distanceFromBottom > 180);
  };

  const handleInputChange = (val: string) => {
    setInput(val.slice(0, 600));
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
    }
  };

  const handleSelectLanguage = async (next: LanguageCode) => {
    if (next === activeLang || loading || restarting || sending) return;
    setRestartLang(next);
    await onLanguageChange(next);
    if (!conversation || !user) return;
    if (scriptFormat && !hasUserMessages) {
      setRestarting(true);
      try {
        const fresh = await restartConversation(user.uid, story, next);
        if (activeStoryIdRef.current !== story.id) return;
        setConversation(fresh.conversation);
        setMessages(fresh.messages);
        onConversationUpdated();
        requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' }));
      } catch (err) {
        console.error(err);
        const preview = buildLocalOpening(story, next, user.uid);
        setConversation(preview.conversation);
        setMessages(preview.messages);
        await updateConversationLanguage(user.uid, story.id, next).catch(() => {});
      } finally {
        setRestarting(false);
      }
      return;
    }
    setConversation({ ...conversation, language: next });
    try {
      await updateConversationLanguage(user.uid, story.id, next);
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleLanguage = async () => {
    await handleSelectLanguage(activeLang === 'hi' ? 'en' : 'hi');
  };

  const persistTurnInBackground = (
    uid: string,
    storyId: string,
    appended: ChatMessageDoc[],
    meta: {
      language: LanguageCode;
      friendLinesUsed: number;
      currentMood: string;
      sceneLocation: string;
      lastMessagePreview: string;
      messageCount: number;
    },
  ) => {
    const attemptSave = async (attempt: number): Promise<void> => {
      try {
        await appendTurnMessages(uid, storyId, appended, meta);
        onConversationUpdated();
      } catch (saveErr) {
        if (attempt === 0) {
          window.setTimeout(() => {
            void attemptSave(1);
          }, 1500);
          return;
        }
        console.error('Failed to sync chat messages to Firestore:', saveErr);
        if (activeStoryIdRef.current === storyId) {
          setErrorMsg('Reply shown, but could not sync history right now.');
          setCanRetry(false);
        }
      }
    };
    void attemptSave(0);
  };

  const handleSend = async (overrideText?: string) => {
    const trimmed = (typeof overrideText === 'string' ? overrideText : input).trim();
    if (!trimmed || sending || !user || !conversation) return;
    if (conversation.storyId !== story.id) return;

    setErrorMsg('');
    setCanRetry(false);

    // Strictly isolate history to the currently open story.
    const requestStoryId = story.id;
    const requestUid = user.uid;
    const requestLang = activeLang;
    const previousMessages = messages.filter((m) => m.storyId === requestStoryId);
    const lastSeq = previousMessages.length > 0 ? previousMessages[previousMessages.length - 1].clientSeq : 0;
    const userMsg = createMessageDraft({
      uid: requestUid,
      storyId: requestStoryId,
      role: 'user',
      speaker: readerName || 'You',
      text: trimmed,
      language: requestLang,
      clientSeq: lastSeq + 1,
    });

    const optimisticMessages = [...previousMessages, userMsg];
    setMessages(optimisticMessages);
    setStreamingItems([]);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    const gen = ++streamGenRef.current;
    const abortController = new AbortController();
    activeStreamAbortRef.current = abortController;
    nearBottomRef.current = true;
    setSending(true);
    requestAnimationFrame(() => scrollToBottom(true));

    const isStale = () => streamGenRef.current !== gen || activeStoryIdRef.current !== requestStoryId;

    const handleStreamEvent = (ev: ChatStreamEvent) => {
      if (isStale()) return;
      if (ev.type === 'start') {
        if (ev.storyId && ev.storyId !== requestStoryId) {
          abortController.abort();
        }
        return;
      }
      if (ev.type === 'reset') {
        setStreamingItems([]);
        return;
      }
      if (ev.type === 'narration_delta') {
        setStreamingItems((prev) => {
          const idx = prev.findIndex((item) => item.index === ev.index);
          if (idx === -1) {
            return [...prev, { index: ev.index, role: 'narration', speaker: 'Scene', text: ev.delta, done: false }];
          }
          const copy = [...prev];
          copy[idx] = { ...copy[idx], text: copy[idx].text + ev.delta };
          return copy;
        });
      } else if (ev.type === 'narration_end') {
        setStreamingItems((prev) =>
          prev.map((item) => (item.index === ev.index ? { ...item, done: true } : item)),
        );
      } else if (ev.type === 'message_start') {
        setStreamingItems((prev) => {
          if (prev.some((item) => item.index === ev.index)) return prev;
          const role: 'narration' | 'character' =
            ev.speaker === 'Narration' || ev.speaker === 'Scene' ? 'narration' : 'character';
          return [...prev, { index: ev.index, role, speaker: ev.speaker, text: '', done: false }];
        });
      } else if (ev.type === 'message_delta') {
        setStreamingItems((prev) => {
          const idx = prev.findIndex((item) => item.index === ev.index);
          if (idx === -1) return prev;
          const copy = [...prev];
          copy[idx] = { ...copy[idx], text: copy[idx].text + ev.delta };
          return copy;
        });
      } else if (ev.type === 'message_end') {
        setStreamingItems((prev) =>
          prev.map((item) => (item.index === ev.index ? { ...item, done: true } : item)),
        );
      }
      if (nearBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom(false));
      }
    };

    try {
      const reply = await streamChatTurn(
        {
          storyId: requestStoryId,
          language: requestLang,
          message: trimmed,
          readerName: readerName || 'You',
          friendLinesUsed: conversation.friendLinesUsed,
          currentMood: conversation.currentMood,
          currentLocation: conversation.sceneLocation,
          history: previousMessages.slice(singleThread || scriptFormat ? -36 : -24).map((m) => ({
            role: m.role,
            speaker: m.speaker,
            text: m.text,
          })),
        },
        handleStreamEvent,
        abortController.signal,
      );

      if (reply.relationships) {
        onRelationshipsChange(reply.relationships, requestStoryId);
      }

      let seq = userMsg.clientSeq;
      const appended: ChatMessageDoc[] = [userMsg];

      if (reply.narration.trim().length > 0) {
        seq += 1;
        appended.push(
          createMessageDraft({
            uid: requestUid,
            storyId: requestStoryId,
            role: 'narration',
            speaker: 'Scene',
            text: reply.narration.trim(),
            language: requestLang,
            clientSeq: seq,
          }),
        );
      }

      for (const line of reply.messages) {
        seq += 1;
        appended.push(
          createMessageDraft({
            uid: requestUid,
            storyId: requestStoryId,
            role: line.speaker === 'Narration' || line.speaker === 'Scene' ? 'narration' : 'character',
            speaker: line.speaker,
            text: line.text,
            language: requestLang,
            clientSeq: seq,
          }),
        );
      }

      const nextFriendLines = Math.min(
        effectiveFriendMax,
        conversation.friendLinesUsed + reply.friendLinesAdded,
      );
      const nextAll = [...previousMessages, ...appended];
      const lastLine = appended[appended.length - 1];
      const lastSpoken = [...appended]
        .reverse()
        .find((m) => m.role === 'character' && !isThinkingSpeaker(m.speaker));
      const previewSource = lastSpoken ?? lastLine;
      const previewText = `${previewSource.speaker}: ${previewSource.text}`.slice(0, 180);

      // Persist in the background so the reply and composer unlock immediately.
      persistTurnInBackground(requestUid, requestStoryId, appended, {
        language: requestLang,
        friendLinesUsed: nextFriendLines,
        currentMood: reply.mood,
        sceneLocation: reply.sceneLocation,
        lastMessagePreview: previewText,
        messageCount: nextAll.length,
      });

      if (isStale()) return;

      setStreamingItems([]);
      setMessages(nextAll);
      setConversation({
        ...conversation,
        friendLinesUsed: nextFriendLines,
        currentMood: reply.mood,
        sceneLocation: reply.sceneLocation,
        lastMessagePreview: previewText,
        messageCount: nextAll.length,
        updatedAtMs: Date.now(),
      });

      if (reply.relationships) {
        setLocalRelationships(reply.relationships);
      }

      if (Array.isArray(reply.relationshipChanges) && reply.relationshipChanges.length > 0) {
        setRecentShiftMap((prev) => ({
          ...prev,
          [lastLine.id]: reply.relationshipChanges,
        }));
        const leadId = leadCharacter?.id ?? 'charu';
        const leadChange =
          reply.relationshipChanges.find((c) => c.characterId === leadId) ??
          reply.relationshipChanges[0];
        setFocusedCharId(leadChange.characterId);
        setLatestHeaderDelta(leadChange);
      }

      // Strictly verify charu_adfree_pass before incrementing turn counter or triggering ads
      const passCheck = readAndVerifyAdFreePass();
      if (!passCheck.active) {
        const nextTurn = incrementTurnCount();
        if (shouldTriggerAdAfterTurn(nextTurn)) {
          setShowAdOverlay(true);
        }
      }

      if (nearBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom(true));
      }
    } catch (err) {
      if (isStale() || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      // Revert optimistic user bubble so failed messages are not silently stranded
      setStreamingItems([]);
      setMessages(previousMessages);
      setInput(trimmed);
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setCanRetry(err.status !== 401 && err.status !== 403);
      } else {
        setErrorMsg('Could not get a reply right now. Please try again.');
        setCanRetry(true);
      }
    } finally {
      if (streamGenRef.current === gen) {
        activeStreamAbortRef.current = null;
        setSending(false);
      }
    }
  };

  const handleRestart = async () => {
    setShowRestartModal(false);
    cancelActiveStream();
    setRestarting(true);
    setErrorMsg('');
    setCanRetry(false);
    setRecentShiftMap({});
    setLatestHeaderDelta(null);
    setFocusedCharId(leadCharacter?.id ?? 'charu');
    try {
      await onLanguageChange(restartLang);
      const freshRels = createInitialStoryRelationships(story.castIds, '', story.id);
      if (!user) {
        const preview = buildLocalOpening(story, restartLang, 'guest_preview');
        setConversation(preview.conversation);
        setMessages(preview.messages);
        setLocalRelationships(freshRels);
        return;
      }
      const [fresh, resetRes] = await Promise.all([
        restartConversation(user.uid, story, restartLang),
        resetStoryRelationships(story.id).catch(() => ({ relationships: freshRels })),
      ]);
      setConversation(fresh.conversation);
      setMessages(fresh.messages);
      setLocalRelationships(resetRes.relationships);
      onRelationshipsChange(resetRes.relationships);
      onConversationUpdated();
      requestAnimationFrame(() => {
        if (scriptFormat) {
          scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
        } else {
          scrollToBottom(false);
        }
      });
    } catch (err) {
      console.error(err);
      setErrorMsg('Could not restart the story. Please try again.');
    } finally {
      setRestarting(false);
    }
  };

  const friendLinesUsed = conversation?.friendLinesUsed ?? 0;
  const headerDeltaInfo =
    latestHeaderDelta && latestHeaderDelta.characterId === focusedCharacter?.id
      ? formatDeltaText(
          latestHeaderDelta.loveDelta,
          latestHeaderDelta.quality,
          latestHeaderDelta.hate,
        )
      : null;

  return (
    <div className="fixed inset-0 z-40 flex flex-col glass-chat-backdrop text-[#F6F3FC]">
      {/* Top Glossy Chat Header */}
      <header className="glass-chat-bar border-b border-white/[0.12] pt-safe shrink-0 z-20 relative">
        <div className="max-w-4xl mx-auto h-14 px-3 sm:px-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Leave chat"
              className="glass-btn min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#D6CCE8] hover:text-white shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <CharacterAvatar name={leadName} sizeClass="w-9 h-9" ring />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-semibold text-[#F6F3FC] truncate font-sans leading-tight">
                {story.title}
              </h1>
              <p className="text-[11px] text-[#B6ABC9] truncate leading-tight">
                {conversation?.sceneLocation || story.initialLocation}{' '}
                <span aria-hidden="true">·</span>{' '}
                {formatMood(conversation?.currentMood || story.initialMood)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleLanguage()}
              title="Switch story language"
              className="glass-btn min-h-[38px] px-2.5 rounded-xl text-xs font-semibold text-[#E9D5FF] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5" />
              {activeLang === 'hi' ? 'HI' : 'EN'}
            </button>

            <button
              type="button"
              onClick={onOpenProPass}
              title={isPassActiveNow ? 'Ad-Free Pass active' : 'Unlock Ad-Free Pass'}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                isPassActiveNow
                  ? 'bg-emerald-500/20 border border-emerald-400/35 text-emerald-200'
                  : 'glass-btn text-[#E9D5FF]'
              }`}
            >
              <Crown className={`w-3.5 h-3.5 ${isPassActiveNow ? 'text-emerald-300' : 'text-[#FDE047]'}`} />
              <span>{isPassActiveNow ? 'Ad-Free' : 'Pass'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRestartLang(activeLang);
                setShowRestartModal(true);
              }}
              aria-label="Restart story"
              className="glass-btn min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#D6CCE8] hover:text-white"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Hate-Love Meter Strip (always visible during conversation) */}
        {focusedCharacter && (
          <div className="max-w-4xl mx-auto px-3 sm:px-5 pb-2.5 pt-0.5">
            <button
              type="button"
              onClick={() => {
                if (cast.length > 1) {
                  setShowMetersTray((prev) => !prev);
                }
              }}
              aria-expanded={cast.length > 1 ? showMetersTray : undefined}
              disabled={cast.length <= 1}
              className="w-full rounded-xl bg-white/[0.04] hover:bg-white/[0.08] disabled:hover:bg-white/[0.04] border border-white/[0.1] px-3 py-2 flex items-center gap-3 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <HateLoveMeter
                  variant="compact"
                  storyId={story.id}
                  characterName={focusedCharacter.name}
                  relationship={activeRelationships[focusedCharacter.id]}
                />
              </div>
              {cast.length > 1 && (
                <div className="flex items-center gap-1.5 text-[11px] text-[#C8BCDF] shrink-0 pl-1 border-l border-white/10">
                  <span className="hidden sm:inline tabular-nums">
                    Standing
                    {effectiveFriendMax > 0 ? ` · ${friendLinesUsed}/${effectiveFriendMax}` : ''}
                  </span>
                  {showMetersTray ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[#D8B4FE]" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[#D8B4FE]" />
                  )}
                </div>
              )}
            </button>

            {headerDeltaInfo && !showMetersTray && (
              <p className={`mt-1 px-1 text-[11px] font-medium ${headerDeltaInfo.toneClass} truncate`}>
                {focusedCharacter.name}: {headerDeltaInfo.text}
                {latestHeaderDelta?.reason ? ` — ${latestHeaderDelta.reason}` : ''}
              </p>
            )}

            {/* Expandable All-Cast Hate-Love Tray */}
            {showMetersTray && cast.length > 1 && (
              <div className="mt-2 glass-panel rounded-2xl p-3.5 space-y-3 animate-fade-up">
                <div className="flex items-center justify-between gap-3 text-[11px] text-[#B6ABC9]">
                  <span className="font-semibold text-[#F6F3FC]">Relationship Status</span>
                  {effectiveFriendMax > 0 && (
                    <span className="tabular-nums">
                      {friendLinesUsed >= effectiveFriendMax
                        ? 'Friends stepped away · Solo with Charu'
                        : `Friends: ${friendLinesUsed} / ${effectiveFriendMax} lines`}
                    </span>
                  )}
                </div>
                <div className="space-y-2.5">
                  {cast.map((c) => {
                    const rel = activeRelationships[c.id];
                    const isFocused = c.id === focusedCharacter.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setFocusedCharId(c.id);
                          setShowMetersTray(false);
                        }}
                        className={`w-full flex items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors ${
                          isFocused ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <CharacterAvatar name={c.name} sizeClass="w-7 h-7" ring={c.isLead} />
                        <div className="flex-1 min-w-0">
                          <HateLoveMeter
                            variant="compact"
                            storyId={story.id}
                            characterName={c.name}
                            relationship={rel}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Scrollable Chat History */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="relative flex-1 overflow-y-auto px-4 py-6"
      >
        <div className="max-w-3xl mx-auto space-y-4 pb-6">
          {scriptFormat && !loading && !restarting && !loadFailed && !hasUserMessages && (
            <div className="glass-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-white/[0.12] animate-fade-up">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#F6F3FC]">Choose story language</p>
                <p className="text-[11px] text-[#B6ABC9]">
                  Switch between English and Roman Hindi before you reply.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSelectLanguage('en')}
                  aria-pressed={activeLang === 'en'}
                  disabled={sending || restarting}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold tracking-wide transition-all whitespace-nowrap ${
                    activeLang === 'en'
                      ? 'glass-btn-primary text-white'
                      : 'glass-btn text-[#C8BCDF] hover:text-white'
                  }`}
                >
                  ENGLISH
                </button>
                <button
                  type="button"
                  onClick={() => void handleSelectLanguage('hi')}
                  aria-pressed={activeLang === 'hi'}
                  disabled={sending || restarting}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold tracking-wide transition-all whitespace-nowrap ${
                    activeLang === 'hi'
                      ? 'glass-btn-primary text-white'
                      : 'glass-btn text-[#C8BCDF] hover:text-white'
                  }`}
                >
                  HINDI
                </button>
              </div>
            </div>
          )}

          {loading || restarting ? (
            <div className="py-16 space-y-4 max-w-md mx-auto">
              <div className="h-4 w-3/4 mx-auto rounded bg-white/[0.08] animate-pulse" />
              <div className="h-16 w-4/5 rounded-2xl bg-white/[0.08] animate-pulse" />
              <div className="h-14 w-2/3 ml-auto rounded-2xl bg-white/[0.08] animate-pulse" />
            </div>
          ) : singleThread ? (
            (() => {
              const blocks: SingleThreadBlock[] = [];
              for (const msg of messages) {
                if (msg.role === 'narration') {
                  blocks.push({ kind: 'narration', key: msg.id, msg });
                } else if (msg.role === 'user') {
                  blocks.push({ kind: 'user', key: msg.id, msg });
                } else {
                  const prev = blocks[blocks.length - 1];
                  if (prev && prev.kind === 'thread') {
                    prev.items.push(msg);
                  } else {
                    blocks.push({ kind: 'thread', key: msg.id, items: [msg] });
                  }
                }
              }

              const leadRel = leadCharacter ? activeRelationships[leadCharacter.id] : undefined;

              return blocks.map((block) => {
                if (block.kind === 'narration') {
                  return (
                    <div key={block.key} className="py-2 px-3 text-center animate-fade-up">
                      <p className="text-[13px] sm:text-sm italic text-[#C8BCDF] leading-relaxed max-w-xl mx-auto">
                        {block.msg.text}
                      </p>
                    </div>
                  );
                }

                if (block.kind === 'user') {
                  return (
                    <div key={block.key} className="flex flex-col items-end animate-fade-up">
                      <div className="glass-bubble-user max-w-[82%] sm:max-w-[70%] rounded-2xl rounded-tr-sm px-4 py-3 text-[15px] leading-relaxed text-white whitespace-pre-wrap break-words">
                        {block.msg.text}
                      </div>
                      <span className="mt-1 text-[10px] text-[#9E92B6] tabular-nums pr-1">
                        {formatTime(block.msg.createdAtMs)}
                      </span>
                    </div>
                  );
                }

                const lastItem = block.items[block.items.length - 1];
                const blockShifts = block.items.flatMap((m) => recentShiftMap[m.id] ?? []);

                return (
                  <React.Fragment key={block.key}>
                    <div className="flex items-start gap-2.5 sm:gap-3 animate-fade-up">
                      <CharacterAvatar
                        name={leadName}
                        sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1 shrink-0"
                        ring
                      />
                      <div className="flex-1 max-w-[90%] sm:max-w-[82%] min-w-0 space-y-1">
                        <div className="flex items-baseline gap-2 pl-0.5 flex-wrap">
                          <span className="text-xs font-semibold text-[#E9D5FF]">
                            {leadName}
                          </span>
                          {leadRel && (
                            <span className="text-[10px] text-[#B6ABC9] tabular-nums">
                              {leadRel.hate}H / {leadRel.love}L
                            </span>
                          )}
                          <span className="text-[10px] text-[#8C80A4] tabular-nums">
                            {formatTime(lastItem.createdAtMs)}
                          </span>
                        </div>
                        <div className="glass-thread-card rounded-2xl rounded-tl-sm px-3.5 sm:px-4 py-3.5 space-y-2.5">
                          {block.items.map((m) =>
                            renderSingleThreadLine(
                              { key: m.id, speaker: m.speaker, text: m.text },
                              leadName,
                            ),
                          )}
                        </div>
                      </div>
                    </div>

                    {blockShifts.length > 0 && (
                      <div className="py-1 px-2 text-center space-y-0.5 animate-fade-up">
                        {blockShifts.map((ch) => {
                          const info = formatDeltaText(ch.loveDelta, ch.quality, ch.hate);
                          if (!info) return null;
                          return (
                            <p key={ch.characterId} className="text-[11px] text-[#C8BCDF]">
                              <span className="font-semibold text-[#F6F3FC]">{ch.name}</span>{' '}
                              <span aria-hidden="true">·</span>{' '}
                              <span className={`font-semibold tabular-nums ${info.toneClass}`}>
                                {info.text}
                              </span>
                              {ch.reason ? (
                                <>
                                  {' '}
                                  <span aria-hidden="true">·</span> {ch.reason}
                                </>
                              ) : null}
                            </p>
                          );
                        })}
                      </div>
                    )}
                  </React.Fragment>
                );
              });
            })()
          ) : scriptFormat ? (
            (() => {
              const blocks: ScriptThreadBlock[] = [];
              for (const msg of messages) {
                if (msg.role === 'user') {
                  blocks.push({ kind: 'user', key: msg.id, msg });
                } else {
                  const prev = blocks[blocks.length - 1];
                  if (prev && prev.kind === 'turn') {
                    prev.items.push(msg);
                  } else {
                    blocks.push({ kind: 'turn', key: msg.id, items: [msg] });
                  }
                }
              }

              const leadRel = leadCharacter ? activeRelationships[leadCharacter.id] : undefined;

              return blocks.map((block) => {
                if (block.kind === 'user') {
                  return (
                    <div key={block.key} className="flex flex-col items-end animate-fade-up">
                      <div className="glass-bubble-user max-w-[82%] sm:max-w-[70%] rounded-2xl rounded-tr-sm px-4 py-3 text-[15px] leading-relaxed text-white whitespace-pre-wrap break-words">
                        {block.msg.text}
                      </div>
                      <span className="mt-1 text-[10px] text-[#9E92B6] tabular-nums pr-1">
                        {formatTime(block.msg.createdAtMs)}
                      </span>
                    </div>
                  );
                }

                const lastItem = block.items[block.items.length - 1];
                const blockShifts = block.items.flatMap((m) => recentShiftMap[m.id] ?? []);

                return (
                  <React.Fragment key={block.key}>
                    <div className="flex items-start gap-2.5 sm:gap-3 animate-fade-up">
                      <CharacterAvatar
                        name={leadName}
                        sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1 shrink-0"
                        ring
                      />
                      <div className="flex-1 max-w-[90%] sm:max-w-[82%] min-w-0 space-y-1">
                        <div className="flex items-baseline gap-2 pl-0.5 flex-wrap">
                          <span className="text-xs font-semibold text-[#E9D5FF]">
                            {leadName}
                          </span>
                          {leadRel && (
                            <span className="text-[10px] text-[#B6ABC9] tabular-nums">
                              {leadRel.hate}H / {leadRel.love}L
                            </span>
                          )}
                          <span className="text-[10px] text-[#8C80A4] tabular-nums">
                            {formatTime(lastItem.createdAtMs)}
                          </span>
                        </div>
                        <div className="glass-thread-card rounded-2xl rounded-tl-sm px-3.5 sm:px-4 py-3.5 space-y-2.5">
                          {block.items.map((m) =>
                            renderScriptThreadLine(
                              {
                                key: m.id,
                                role: m.role === 'narration' ? 'narration' : 'character',
                                speaker: m.speaker,
                                text: m.text,
                              },
                              leadName,
                            ),
                          )}
                        </div>
                      </div>
                    </div>

                    {renderTurnShifts(blockShifts)}
                  </React.Fragment>
                );
              });
            })()
          ) : (
            messages.map((msg) => {
              const turnShifts = recentShiftMap[msg.id];

              if (msg.role === 'narration') {
                return (
                  <React.Fragment key={msg.id}>
                    <div className="py-2 px-3 text-center animate-fade-up">
                      <p className="text-[13px] sm:text-sm italic text-[#C8BCDF] leading-relaxed max-w-xl mx-auto">
                        {msg.text}
                      </p>
                    </div>
                    {renderTurnShifts(turnShifts)}
                  </React.Fragment>
                );
              }

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex flex-col items-end animate-fade-up">
                    <div className="glass-bubble-user max-w-[82%] sm:max-w-[70%] rounded-2xl rounded-tr-sm px-4 py-3 text-[15px] leading-relaxed text-white whitespace-pre-wrap break-words">
                      {msg.text}
                    </div>
                    <span className="mt-1 text-[10px] text-[#9E92B6] tabular-nums pr-1">
                      {formatTime(msg.createdAtMs)}
                    </span>
                  </div>
                );
              }

              const charProfile = getCharacterByName(msg.speaker);
              const isLead = msg.speaker === 'Charu';
              const speakerRel = charProfile ? activeRelationships[charProfile.id] : undefined;

              return (
                <React.Fragment key={msg.id}>
                  <div className="flex items-start gap-3 animate-fade-up">
                    <CharacterAvatar
                      name={msg.speaker}
                      sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1"
                      ring={isLead}
                    />
                    <div className="max-w-[82%] sm:max-w-[72%] space-y-1">
                      <div className="flex items-baseline gap-2 pl-0.5 flex-wrap">
                        <span
                          className="text-xs font-semibold"
                          style={{ color: charProfile?.accentHex || '#E9D5FF' }}
                        >
                          {msg.speaker}
                        </span>
                        {speakerRel && (
                          <span className="text-[10px] text-[#B6ABC9] tabular-nums">
                            {speakerRel.hate}H / {speakerRel.love}L
                          </span>
                        )}
                        <span className="text-[10px] text-[#8C80A4] tabular-nums">
                          {formatTime(msg.createdAtMs)}
                        </span>
                      </div>
                      <div
                        className={`rounded-2xl rounded-tl-sm px-4 py-3 text-[15px] leading-relaxed text-[#F6F3FC] whitespace-pre-wrap break-words ${
                          isLead ? 'glass-bubble-lead' : 'glass-bubble-friend'
                        }`}
                      >
                        {msg.text}
                      </div>
                    </div>
                  </div>

                  {/* Subtle inline relationship shift whisper after this reply batch */}
                  {renderTurnShifts(turnShifts)}
                </React.Fragment>
              );
            })
          )}

          {singleThread && streamingItems.length > 0 ? (
            (() => {
              const charDrafts = streamingItems.filter((d) => d.role === 'character');
              const leadRel = leadCharacter ? activeRelationships[leadCharacter.id] : undefined;
              return (
                <>
                  {streamingItems
                    .filter((d) => d.role === 'narration')
                    .map((draft, i, arr) => (
                      <div key={`stream-nar-${draft.index}`} className="py-2 px-3 text-center">
                        <p className="text-[13px] sm:text-sm italic text-[#C8BCDF] leading-relaxed max-w-xl mx-auto">
                          {draft.text}
                          {!draft.done && i === arr.length - 1 && charDrafts.length === 0 && (
                            <span
                              aria-hidden="true"
                              className="inline-block w-[2px] h-[0.95em] ml-0.5 align-text-bottom bg-[#E9D5FF] animate-pulse"
                            />
                          )}
                        </p>
                      </div>
                    ))}
                  {charDrafts.length > 0 && (
                    <div className="flex items-start gap-2.5 sm:gap-3" aria-live="polite">
                      <CharacterAvatar
                        name={leadName}
                        sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1 shrink-0"
                        ring
                      />
                      <div className="flex-1 max-w-[90%] sm:max-w-[82%] min-w-0 space-y-1">
                        <div className="flex items-baseline gap-2 pl-0.5 flex-wrap">
                          <span className="text-xs font-semibold text-[#E9D5FF]">
                            {leadName}
                          </span>
                          {leadRel && (
                            <span className="text-[10px] text-[#B6ABC9] tabular-nums">
                              {leadRel.hate}H / {leadRel.love}L
                            </span>
                          )}
                        </div>
                        <div className="glass-thread-card rounded-2xl rounded-tl-sm px-3.5 sm:px-4 py-3.5 space-y-2.5">
                          {charDrafts.map((draft, idx) =>
                            renderSingleThreadLine(
                              {
                                key: `stream-${draft.index}`,
                                speaker: draft.speaker,
                                text: draft.text,
                                isStreaming: true,
                                isActiveCursor: !draft.done && idx === charDrafts.length - 1,
                              },
                              leadName,
                            ),
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              );
            })()
          ) : scriptFormat && streamingItems.length > 0 ? (
            (() => {
              const leadRel = leadCharacter ? activeRelationships[leadCharacter.id] : undefined;
              return (
                <div className="flex items-start gap-2.5 sm:gap-3" aria-live="polite">
                  <CharacterAvatar
                    name={leadName}
                    sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1 shrink-0"
                    ring
                  />
                  <div className="flex-1 max-w-[90%] sm:max-w-[82%] min-w-0 space-y-1">
                    <div className="flex items-baseline gap-2 pl-0.5 flex-wrap">
                      <span className="text-xs font-semibold text-[#E9D5FF]">{leadName}</span>
                      {leadRel && (
                        <span className="text-[10px] text-[#B6ABC9] tabular-nums">
                          {leadRel.hate}H / {leadRel.love}L
                        </span>
                      )}
                    </div>
                    <div className="glass-thread-card rounded-2xl rounded-tl-sm px-3.5 sm:px-4 py-3.5 space-y-2.5">
                      {streamingItems.map((draft, idx) =>
                        renderScriptThreadLine(
                          {
                            key: `stream-${draft.index}`,
                            role: draft.role,
                            speaker: draft.speaker,
                            text: draft.text,
                            isStreaming: true,
                            isDone: draft.done,
                            isActiveCursor: !draft.done && idx === streamingItems.length - 1,
                          },
                          leadName,
                        ),
                      )}
                    </div>
                  </div>
                </div>
              );
            })()
          ) : (
            streamingItems.map((draft, i) => {
              const isLast = i === streamingItems.length - 1;
              if (draft.role === 'narration') {
                return (
                  <div key={`stream-${draft.index}`} className="py-2 px-3 text-center">
                    <p className="text-[13px] sm:text-sm italic text-[#C8BCDF] leading-relaxed max-w-xl mx-auto">
                      {draft.text}
                      {!draft.done && isLast && (
                        <span
                          aria-hidden="true"
                          className="inline-block w-[2px] h-[0.95em] ml-0.5 align-text-bottom bg-[#E9D5FF] animate-pulse"
                        />
                      )}
                    </p>
                  </div>
                );
              }
              const charProfile = getCharacterByName(draft.speaker);
              const isLead = Boolean(charProfile?.isLead || draft.speaker === leadCharacter?.name);
              const speakerRel = charProfile ? activeRelationships[charProfile.id] : undefined;
              return (
                <div key={`stream-${draft.index}`} className="flex items-start gap-3" aria-live="polite">
                  <CharacterAvatar
                    name={draft.speaker}
                    sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1"
                    ring={isLead}
                  />
                  <div className="max-w-[82%] sm:max-w-[72%] space-y-1">
                    <div className="flex items-baseline gap-2 pl-0.5 flex-wrap">
                      <span
                        className="text-xs font-semibold"
                        style={{ color: charProfile?.accentHex || '#E9D5FF' }}
                      >
                        {draft.speaker}
                      </span>
                      {speakerRel && (
                        <span className="text-[10px] text-[#B6ABC9] tabular-nums">
                          {speakerRel.hate}H / {speakerRel.love}L
                        </span>
                      )}
                    </div>
                    <div
                      className={`rounded-2xl rounded-tl-sm px-4 py-3 text-[15px] leading-relaxed text-[#F6F3FC] whitespace-pre-wrap break-words ${
                        isLead ? 'glass-bubble-lead' : 'glass-bubble-friend'
                      }`}
                    >
                      {draft.text.length > 0 ? (
                        <>
                          {draft.text}
                          {!draft.done && isLast && (
                            <span
                              aria-hidden="true"
                              className="inline-block w-[2px] h-[0.95em] ml-0.5 align-text-bottom bg-[#E9D5FF] animate-pulse"
                            />
                          )}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 py-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-1" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-2" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#F472B6] typing-dot-3" />
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {sending && streamingItems.length === 0 && (
            <div className="flex items-start gap-3 animate-fade-up" aria-live="polite">
              <CharacterAvatar
                name={leadCharacter?.name ?? 'Charu'}
                sizeClass="w-8 h-8 sm:w-9 sm:h-9 mt-1"
                ring
              />
              <div className="space-y-1">
                <span className="text-xs font-semibold text-[#E9D5FF] pl-0.5">
                  {leadCharacter?.name ?? 'Charu'}
                </span>
                <div className="glass-bubble-lead inline-flex items-center gap-2 rounded-2xl rounded-tl-sm px-4 py-3.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-1" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[#C084FC] typing-dot-2" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F472B6] typing-dot-3" />
                </div>
              </div>
            </div>
          )}

        </div>

        {showScrollBtn && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            aria-label="Scroll to latest message"
            className="glass-btn fixed bottom-32 right-5 min-h-[40px] min-w-[40px] rounded-full text-[#F6F3FC] flex items-center justify-center"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Bottom Glossy Composer / Countdown / Sign-In */}
      <footer className="glass-chat-bar border-t border-white/[0.12] pb-safe shrink-0 z-10">
        <div className="max-w-3xl mx-auto px-3 sm:px-4 pt-3 pb-2 space-y-2">
          {adToast && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-2xl bg-[#1E1430]/95 border border-[#C084FC]/35 px-3.5 py-2.5 text-xs text-[#E9D5FF] animate-fade-up"
            >
              <span>{adToast}</span>
              <button
                type="button"
                onClick={() => setAdToast('')}
                aria-label="Dismiss notice"
                className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg text-[#E9D5FF]/75 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl bg-[#291322]/90 border border-[#F472B6]/40 px-3.5 py-2.5 text-xs text-[#FCE7F3]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-[#F472B6] shrink-0" />
                <span className="leading-snug">{errorMsg}</span>
              </div>
              {((canRetry && input.trim().length > 0 && !sending) || (loadFailed && !loading)) && (
                <button
                  type="button"
                  onClick={() => {
                    if (loadFailed) {
                      setLoadRetryKey((k) => k + 1);
                    } else {
                      void handleSend();
                    }
                  }}
                  className="glass-btn min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold text-white whitespace-nowrap shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {!user ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-1">
              <div className="text-xs text-[#B6ABC9]">
                <p className="text-sm font-medium text-[#F6F3FC]">Sign in to continue the scene</p>
                <p className="mt-0.5 text-[#B6ABC9]">
                  Free to play · Saved privately to your account.
                </p>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="glass-btn-primary min-h-[46px] px-6 rounded-xl text-white text-sm font-semibold whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            </div>
          ) : (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSend();
                }}
                className="glass-composer flex items-end gap-2 rounded-2xl px-3 py-2"
              >
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => handleInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  disabled={sending || loading || restarting || showAdOverlay}
                  placeholder={
                    activeLang === 'hi'
                      ? 'Reply in Roman Hindi or describe what you do...'
                      : 'Write your reply or action...'
                  }
                  aria-label="Your message"
                  className="flex-1 resize-none bg-transparent text-[15px] text-[#F6F3FC] placeholder:text-[#8E81A8] focus:outline-none py-1.5 max-h-[136px] leading-snug disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={sending || loading || restarting || showAdOverlay || input.trim().length === 0}
                  aria-label="Send message"
                  className="glass-btn-primary min-h-[44px] min-w-[44px] rounded-xl disabled:opacity-40 text-white flex items-center justify-center shrink-0"
                >
                  <SendHorizontal className="w-4 h-4" />
                </button>
              </form>
              <div className="flex items-center justify-between text-[11px] text-[#9E92B6] px-1 gap-2">
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <span className="text-[#D8B4FE] font-medium">Free to play</span>
                  <span aria-hidden="true">·</span>
                  <span>{isPassActiveNow ? 'Ad-Free Pass active' : 'Quick ad every 2 replies'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeLang === 'hi' ? 'Roman Hindi' : 'English'}</span>
                </span>
                {input.length > 420 && (
                  <span className="tabular-nums shrink-0">{input.length}/600</span>
                )}
              </div>
            </>
          )}
        </div>
      </footer>

      {/* Restart Story Confirmation Modal */}
      {showRestartModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restart-modal-title"
        >
          <div className="glass-panel w-full max-w-sm rounded-3xl p-6 space-y-5 animate-fade-up">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2
                  id="restart-modal-title"
                  className="font-display text-2xl font-semibold text-[#F6F3FC]"
                >
                  Restart {story.title}?
                </h2>
                <p className="text-xs text-[#B6ABC9] leading-relaxed">
                  This clears your chat history and resets every character’s Hate-Love meter back to{' '}
                  {initialStanding.hate} Hate / {initialStanding.love} Love for this story.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRestartModal(false)}
                aria-label="Close restart dialog"
                className="glass-btn min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#D6CCE8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#B6ABC9]">Opening language</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRestartLang('hi')}
                  className={`min-h-[42px] rounded-xl text-xs font-semibold transition-all ${
                    restartLang === 'hi'
                      ? 'glass-btn-primary text-white'
                      : 'glass-btn text-[#C8BCDF]'
                  }`}
                >
                  {scriptFormat ? 'HINDI (Roman)' : 'हिंदी (Roman)'}
                </button>
                <button
                  type="button"
                  onClick={() => setRestartLang('en')}
                  className={`min-h-[42px] rounded-xl text-xs font-semibold transition-all ${
                    restartLang === 'en'
                      ? 'glass-btn-primary text-white'
                      : 'glass-btn text-[#C8BCDF]'
                  }`}
                >
                  {scriptFormat ? 'ENGLISH' : 'English'}
                </button>
              </div>
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowRestartModal(false)}
                className="glass-btn flex-1 min-h-[44px] rounded-xl text-xs font-semibold text-[#F6F3FC]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRestart()}
                className="glass-btn-primary flex-1 min-h-[44px] rounded-xl text-xs font-semibold text-white"
              >
                Restart Story
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdOverlay && (
        <AdInterstitialOverlay
          zoneId={monetagZoneId}
          onComplete={(outcome) => {
            setShowAdOverlay(false);
            if (outcome === 'unavailable') {
              showAdToast('Ad unavailable — continuing story');
            }
          }}
          onOpenProPass={() => {
            setShowAdOverlay(false);
            onOpenProPass();
          }}
        />
      )}
    </div>
  );
};
