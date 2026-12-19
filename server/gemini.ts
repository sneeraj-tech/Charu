import { GoogleGenAI } from '@google/genai';
import { getRelationshipLabel } from '../src/shared/catalog.ts';
import type {
  AiSettings,
  CharacterId,
  LanguageCode,
  RelationshipQuality,
  StoryDefinition,
  StoryRelationships,
} from '../src/shared/catalog.ts';
import {
  computeFriendPhase,
  getCachedCastLookup,
  getCachedStaticSystemPrompt,
  resolveStoryEngine,
} from './storyEngines/registry.ts';
import type { StoryEngineConfig } from './storyEngines/types.ts';

const DEVANAGARI_RE = /[\u0900-\u097F]/;

const VALID_QUALITIES = new Set<RelationshipQuality>([
  'great',
  'good',
  'neutral',
  'poor',
  'terrible',
]);

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

class DevanagariDetectedError extends Error {
  constructor() {
    super('Devanagari characters detected in Roman Hindi mode.');
    this.name = 'DevanagariDetectedError';
  }
}

export class StoryTimeoutError extends Error {
  constructor(message = 'Story engine timed out. Please try again.') {
    super(message);
    this.name = 'StoryTimeoutError';
  }
}

export interface ChatHistoryTurn {
  role: 'user' | 'character' | 'narration';
  speaker: string;
  text: string;
}

export interface GeneratedCharacterLine {
  speaker: string;
  text: string;
}

export interface GeneratedRelationshipUpdate {
  characterId: CharacterId;
  quality: RelationshipQuality;
  loveDelta: number;
  reason: string;
}

export interface StoryReplyResult {
  storyId: string;
  narration: string;
  messages: GeneratedCharacterLine[];
  mood: string;
  sceneLocation: string;
  friendLinesAdded: number;
  relationshipUpdates: GeneratedRelationshipUpdate[];
  modelUsed: AiSettings['model'];
  cacheHit: boolean;
  firstTokenMs: number;
  totalMs: number;
}

export type StoryStreamEvent =
  | { type: 'reset' }
  | { type: 'narration_delta'; index: number; delta: string }
  | { type: 'narration_end'; index: number }
  | { type: 'message_start'; index: number; speaker: string }
  | { type: 'message_delta'; index: number; delta: string }
  | { type: 'message_end'; index: number };

export interface GenerateStoryParams {
  story: StoryDefinition;
  language: LanguageCode;
  message: string;
  readerName: string;
  history: ChatHistoryTurn[];
  friendLinesUsed: number;
  currentMood?: string;
  currentLocation?: string;
  relationships: StoryRelationships;
  settings: AiSettings;
  signal?: AbortSignal;
  onEvent?: (event: StoryStreamEvent) => void;
}

function clampLine(text: string, maxChars: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  if (single.length <= maxChars) return single;
  return `${single.slice(0, maxChars - 1)}…`;
}

function buildDynamicTurnInput(params: {
  engine: StoryEngineConfig;
  readerName: string;
  history: ChatHistoryTurn[];
  latestUserMessage: string;
  friendLinesUsed: number;
  effectiveFriendMax: number;
  friendsPresent: boolean;
  currentMood: string;
  currentLocation: string;
  relationships: StoryRelationships;
  strictRomanRetry: boolean;
}): string {
  const {
    engine,
    readerName,
    history,
    latestUserMessage,
    friendLinesUsed,
    effectiveFriendMax,
    friendsPresent,
    currentMood,
    currentLocation,
    relationships,
    strictRomanRetry,
  } = params;

  const standingParts: string[] = [];
  for (const id of engine.castOrder) {
    const c = engine.cast[id];
    if (!c) continue;
    if (!c.isLead && !friendsPresent) continue;
    const rel = relationships[id];
    const love = rel ? Math.max(0, Math.min(100, Math.round(rel.love))) : engine.relationshipConfig.initialLove;
    const hate = 100 - love;
    standingParts.push(`${c.name} ${hate}H/${love}L (${getRelationshipLabel(love, engine.storyId)})`);
  }

  const stateLines = [
    `[STATE — ${engine.title}]`,
    `Reader: ${readerName}`,
    `Location: ${currentLocation}`,
    `Mood: ${currentMood}`,
    `Standing: ${standingParts.join(' | ')}`,
  ];

  const hasFriends = engine.castOrder.some((id) => id !== engine.leadCharacterId);
  if (hasFriends && effectiveFriendMax > 0) {
    const remaining = Math.max(0, effectiveFriendMax - friendLinesUsed);
    const thoughtLabel =
      engine.dialogueStyle.leadThoughtSpeaker?.trim() || `${engine.leadCharacterName} (thinking)`;
    const soloLabel = engine.dialogueStyle.allowLeadThoughts
      ? `${engine.leadCharacterName} and ${thoughtLabel}`
      : engine.leadCharacterName;
    stateLines.push(
      remaining === 0
        ? `Friends: left (${effectiveFriendMax}/${effectiveFriendMax} used — ONLY ${soloLabel} may appear)`
        : `Friends: ${friendLinesUsed}/${effectiveFriendMax} lines used (${remaining} left; do NOT exceed ${remaining} friend line(s) this turn)`,
    );
  }

  const { maxRecentTurns, maxEarlyHighlights, maxCharsPerTurn } = engine.memoryConfig;
  const blocks: string[] = [stateLines.join('\n')];

  if (history.length > maxRecentTurns && maxEarlyHighlights > 0) {
    const older = history.slice(0, history.length - maxRecentTurns);
    const highlights: string[] = [];
    for (const turn of older) {
      if (turn.role === 'narration') continue;
      if (turn.text.trim().length < 10) continue;
      const who = turn.role === 'user' ? readerName : turn.speaker;
      highlights.push(`- ${who}: ${clampLine(turn.text, 120)}`);
      if (highlights.length >= maxEarlyHighlights) break;
    }
    if (highlights.length > 0) {
      blocks.push(`[EARLIER IN THIS STORY]\n${highlights.join('\n')}`);
    }
  }

  const recent = history.slice(-maxRecentTurns);
  if (recent.length > 0) {
    const narrationPrefix = engine.dialogueStyle.interleavedNarration
      ? `${engine.dialogueStyle.narrationSpeaker || 'Narration'}:`
      : '[Scene]';
    const recentLines = recent.map((turn) => {
      const body = clampLine(turn.text, maxCharsPerTurn);
      if (turn.role === 'narration') return `${narrationPrefix} ${body}`;
      if (turn.role === 'user') return `${readerName}: ${body}`;
      return `${turn.speaker}: ${body}`;
    });
    blocks.push(`[RECENT TRANSCRIPT]\n${recentLines.join('\n')}`);
  }

  blocks.push(`[LATEST MESSAGE FROM ${readerName} — reply directly to this]\n${readerName}: ${latestUserMessage}`);

  if (strictRomanRetry) {
    blocks.push(
      '[CRITICAL CORRECTION] Your previous attempt contained Devanagari characters. Output ONLY English/Latin letters (A-Z, a-z), digits, and punctuation. Zero Devanagari.',
    );
  }

  return blocks.join('\n\n');
}

function normalizeDeltaForEngine(
  engine: StoryEngineConfig,
  quality: RelationshipQuality,
  rawDelta: number,
): number {
  const bounds = engine.relationshipConfig.deltaBounds[quality];
  if (quality === 'neutral' || (bounds.min === 0 && bounds.max === 0)) return 0;
  const rounded = Number.isFinite(rawDelta) ? Math.round(rawDelta) : 0;
  if (bounds.min > 0) {
    const mag = rounded === 0 ? Math.round((bounds.min + bounds.max) / 2) : Math.abs(rounded);
    return Math.max(bounds.min, Math.min(bounds.max, mag));
  }
  const absMin = Math.abs(bounds.max);
  const absMax = Math.abs(bounds.min);
  const mag = rounded === 0 ? Math.round((absMin + absMax) / 2) : Math.abs(rounded);
  return -Math.max(absMin, Math.min(absMax, mag));
}

function stripSpeakerDecorators(raw: string): string {
  return raw
    .replace(/^[\s*_`\-•>[\]"']+/, '')
    .replace(/[\s*_`\]"']+$/, '')
    .trim();
}

function stripOuterQuotesIfWrapped(text: string): string {
  let trimmed = text.trim();
  for (let i = 0; i < 2; i += 1) {
    if (trimmed.length < 2) break;
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (
      (first === '"' && last === '"') ||
      (first === '“' && last === '”') ||
      (first === '*' && last === '*') ||
      (first === '_' && last === '_')
    ) {
      const inner = trimmed.slice(1, -1).trim();
      if (inner.length > 0 && !inner.includes(first) && !inner.includes(last)) {
        trimmed = inner;
        continue;
      }
    }
    break;
  }
  return trimmed;
}

function normalizeSpeakerCandidate(raw: string): string {
  return stripSpeakerDecorators(raw)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)/g, ')')
    .trim();
}

type ActiveLine =
  | { kind: 'pending' }
  | { kind: 'narration'; index: number; text: string; holdback: string; started: boolean }
  | { kind: 'character'; index: number; speaker: string; text: string; holdback: string; hasText: boolean }
  | { kind: 'meta'; text: string }
  | { kind: 'ignore' };

export interface ParsedStreamOutput {
  narration: string;
  messages: GeneratedCharacterLine[];
  mood: string;
  sceneLocation: string;
  friendLinesAdded: number;
  relationshipUpdates: GeneratedRelationshipUpdate[];
}

/**
 * Incremental line-aware stream parser that:
 * - Emits dialogue tokens immediately as chunks arrive (zero waiting for full JSON).
 * - Enforces story-specific allowed speakers and remaining friend-line cap BEFORE emitting.
 * - Buffers partial "[META]" markers so trailing metadata never flashes into the chat UI.
 * - Blocks Devanagari characters in Roman Hindi mode before emitting.
 */
export class StoryStreamParser {
  private readonly engine: StoryEngineConfig;
  private readonly language: LanguageCode;
  private readonly castLookup: ReadonlyMap<string, { id: CharacterId; name: string }>;
  private readonly allowLeadThoughts: boolean;
  private readonly singleThreadMode: boolean;
  private readonly interleavedNarration: boolean;
  private readonly narrationSpeaker: string;
  private readonly maxLines: number;
  private readonly leadThoughtLabels: ReadonlySet<string>;
  private readonly leadThoughtSpeaker: string;
  private readonly remainingFriendLines: number;
  private readonly fallbackMood: string;
  private readonly fallbackLocation: string;
  private readonly onEvent?: (event: StoryStreamEvent) => void;

  private lineBuffer = '';
  private current: ActiveLine = { kind: 'pending' };
  private itemCounter = 0;
  private friendLinesAdded = 0;
  private charMessageCount = 0;
  private narration = '';
  private readonly messages: GeneratedCharacterLine[] = [];
  private rawMeta = '';
  private emittedAny = false;

  constructor(opts: {
    engine: StoryEngineConfig;
    language: LanguageCode;
    remainingFriendLines: number;
    fallbackMood: string;
    fallbackLocation: string;
    onEvent?: (event: StoryStreamEvent) => void;
  }) {
    this.engine = opts.engine;
    this.language = opts.language;
    this.castLookup = getCachedCastLookup(opts.engine);
    this.allowLeadThoughts = Boolean(opts.engine.dialogueStyle.allowLeadThoughts);
    this.singleThreadMode = Boolean(opts.engine.dialogueStyle.singleThreadMode);
    this.interleavedNarration = Boolean(opts.engine.dialogueStyle.interleavedNarration);
    this.narrationSpeaker = opts.engine.dialogueStyle.narrationSpeaker?.trim() || 'Narration';
    this.maxLines = Math.max(
      1,
      opts.engine.dialogueStyle.maxTotalLines ?? opts.engine.dialogueStyle.maxMessagesPerTurn,
    );
    const leadTrim = opts.engine.leadCharacterName.trim();
    const leadLower = leadTrim.toLowerCase();
    this.leadThoughtSpeaker =
      opts.engine.dialogueStyle.leadThoughtSpeaker?.trim() || `${leadTrim} (thinking)`;
    this.leadThoughtLabels = new Set([
      `${leadLower} (thinking)`,
      `${leadLower} thinking`,
      `${leadLower} (thought)`,
      `${leadLower} (thoughts)`,
      `${leadLower} (internal)`,
      `${leadLower} (private thought)`,
    ]);
    this.remainingFriendLines = Math.max(0, opts.remainingFriendLines);
    this.fallbackMood = opts.fallbackMood;
    this.fallbackLocation = opts.fallbackLocation;
    this.onEvent = opts.onEvent;
  }

  public hasEmitted(): boolean {
    return this.emittedAny;
  }

  private emit(event: StoryStreamEvent): void {
    this.emittedAny = true;
    this.onEvent?.(event);
  }

  public push(rawChunk: string): void {
    if (!rawChunk) return;
    if (this.language === 'hi' && DEVANAGARI_RE.test(rawChunk)) {
      throw new DevanagariDetectedError();
    }
    const chunk = rawChunk.replace(/\r/g, '');
    let start = 0;
    while (start <= chunk.length) {
      const nl = chunk.indexOf('\n', start);
      if (nl === -1) {
        const piece = chunk.slice(start);
        if (piece.length > 0) this.processSegment(piece, false);
        break;
      }
      const piece = chunk.slice(start, nl);
      if (piece.length > 0) this.processSegment(piece, false);
      this.finishLine();
      start = nl + 1;
    }
  }

  private processSegment(segment: string, isLineEnd: boolean): void {
    if (this.current.kind === 'pending') {
      this.lineBuffer += segment;
      this.tryClassifyPending(isLineEnd);
      return;
    }
    if (this.current.kind === 'ignore') return;
    if (this.current.kind === 'meta') {
      this.current.text += segment;
      return;
    }
    this.appendVisibleWithMetaGuard(segment);
  }

  private tryClassifyPending(isLineEnd: boolean): void {
    const trimmedStart = this.lineBuffer.trimStart();
    if (!trimmedStart) {
      if (isLineEnd) {
        this.lineBuffer = '';
        this.current = { kind: 'ignore' };
      }
      return;
    }

    // Ignore markdown code fences
    if (trimmedStart.startsWith('```')) {
      this.current = { kind: 'ignore' };
      this.lineBuffer = '';
      return;
    }

    const upper = trimmedStart.toUpperCase();

    // Check [META] marker
    if (upper.startsWith('[META]')) {
      const rest = trimmedStart.slice(6).replace(/^\s*:?\s*/, '');
      this.current = { kind: 'meta', text: rest };
      this.lineBuffer = '';
      return;
    }
    if (!isLineEnd && '[META]'.startsWith(upper)) {
      return;
    }

    // Check bare JSON line at end (fallback if model omits [META])
    if (trimmedStart.startsWith('{') && (this.charMessageCount > 0 || trimmedStart.includes('"mood"'))) {
      this.current = { kind: 'meta', text: trimmedStart };
      this.lineBuffer = '';
      return;
    }

    // Check [SCENE] marker
    if (upper.startsWith('[SCENE]')) {
      const rest = trimmedStart.slice(7).replace(/^\s*:?\s*/, '');
      if (this.singleThreadMode || this.narration.length > 0 || this.charMessageCount > 0) {
        this.current = { kind: 'ignore' };
      } else {
        this.current = {
          kind: 'narration',
          index: this.itemCounter++,
          text: '',
          holdback: '',
          started: false,
        };
        if (rest) this.appendVisibleWithMetaGuard(rest);
      }
      this.lineBuffer = '';
      return;
    }
    if (!isLineEnd && '[SCENE]'.startsWith(upper)) {
      return;
    }

    // Look for "Speaker:" within prefix window (wide enough for "Charu (thinking):" and markdown wrappers)
    const colonIdx = trimmedStart.indexOf(':');
    if (colonIdx !== -1 && colonIdx <= 34) {
      const rawPrefix = trimmedStart.slice(0, colonIdx);
      const candidate = normalizeSpeakerCandidate(rawPrefix);
      const hasMarkdownPrefix = /^[\s*_`]/.test(rawPrefix);
      const rest = trimmedStart
        .slice(colonIdx + 1)
        .replace(hasMarkdownPrefix ? /^(?:[*_]{1,2}(?=\s|$))?\s*/ : /^\s+/, '');

      if (candidate === 'scene' || candidate === 'narration') {
        if (this.interleavedNarration) {
          if (this.charMessageCount < this.maxLines) {
            const index = this.itemCounter++;
            this.charMessageCount += 1;
            this.current = {
              kind: 'character',
              index,
              speaker: this.narrationSpeaker,
              text: '',
              holdback: '',
              hasText: false,
            };
            this.emit({ type: 'message_start', index, speaker: this.narrationSpeaker });
            if (rest) this.appendVisibleWithMetaGuard(rest);
          } else {
            this.current = { kind: 'ignore' };
          }
        } else if (this.singleThreadMode || this.narration.length > 0 || this.charMessageCount > 0) {
          this.current = { kind: 'ignore' };
        } else {
          this.current = {
            kind: 'narration',
            index: this.itemCounter++,
            text: '',
            holdback: '',
            started: false,
          };
          if (rest) this.appendVisibleWithMetaGuard(rest);
        }
        this.lineBuffer = '';
        return;
      }

      if (candidate === 'meta') {
        this.current = { kind: 'meta', text: rest };
        this.lineBuffer = '';
        return;
      }

      // Lead character internal thought line (e.g. "Charu (thinking): ...") — does NOT consume friend budget.
      if (
        this.allowLeadThoughts &&
        this.leadThoughtLabels.has(candidate) &&
        this.charMessageCount < this.maxLines
      ) {
        const index = this.itemCounter++;
        this.charMessageCount += 1;
        this.current = {
          kind: 'character',
          index,
          speaker: this.leadThoughtSpeaker,
          text: '',
          holdback: '',
          hasText: false,
        };
        this.emit({ type: 'message_start', index, speaker: this.leadThoughtSpeaker });
        if (rest) this.appendVisibleWithMetaGuard(rest);
        this.lineBuffer = '';
        return;
      }

      const canonical = this.castLookup.get(candidate);
      if (canonical && this.charMessageCount < this.maxLines) {
        const isFriend = canonical.id !== this.engine.leadCharacterId;
        if (isFriend) {
          if (this.friendLinesAdded >= this.remainingFriendLines) {
            this.current = { kind: 'ignore' };
            this.lineBuffer = '';
            return;
          }
          this.friendLinesAdded += 1;
        }
        const index = this.itemCounter++;
        this.charMessageCount += 1;
        this.current = {
          kind: 'character',
          index,
          speaker: canonical.name,
          text: '',
          holdback: '',
          hasText: false,
        };
        this.emit({ type: 'message_start', index, speaker: canonical.name });
        if (rest) this.appendVisibleWithMetaGuard(rest);
        this.lineBuffer = '';
        return;
      }

      // Unknown speaker (e.g. leaked other-story character, friend thought, or user's own name) -> drop strictly.
      this.current = { kind: 'ignore' };
      this.lineBuffer = '';
      return;
    }

    // If no colon after 34 chars (or at end of line), handle graceful fallback only for lead character
    if (isLineEnd || trimmedStart.length > 34) {
      if (trimmedStart.startsWith('[') && trimmedStart.includes(']')) {
        // Ignore unknown bracket tags
        this.current = { kind: 'ignore' };
        this.lineBuffer = '';
        return;
      }
      if (trimmedStart.startsWith('{')) {
        this.current = { kind: 'meta', text: trimmedStart };
        this.lineBuffer = '';
        return;
      }
      if (this.charMessageCount === 0 && trimmedStart.length >= 2) {
        const index = this.itemCounter++;
        this.charMessageCount += 1;
        this.current = {
          kind: 'character',
          index,
          speaker: this.engine.leadCharacterName,
          text: '',
          holdback: '',
          hasText: false,
        };
        this.emit({ type: 'message_start', index, speaker: this.engine.leadCharacterName });
        this.appendVisibleWithMetaGuard(trimmedStart);
        this.lineBuffer = '';
        return;
      }
      this.current = { kind: 'ignore' };
      this.lineBuffer = '';
    }
  }

  private emitVisiblePiece(piece: string): void {
    if (!piece) return;
    if (this.current.kind === 'character') {
      const cleaned = this.current.hasText ? piece : piece.replace(/^\s+/, '');
      if (!cleaned) return;
      if (this.current.text.length >= 1200) return;
      const room = 1200 - this.current.text.length;
      const slice = cleaned.slice(0, room);
      this.current.text += slice;
      this.current.hasText = true;
      this.emit({ type: 'message_delta', index: this.current.index, delta: slice });
    } else if (this.current.kind === 'narration') {
      const cleaned = this.current.started ? piece : piece.replace(/^\s+/, '');
      if (!cleaned) return;
      if (this.current.text.length >= 480) return;
      const room = 480 - this.current.text.length;
      const slice = cleaned.slice(0, room);
      this.current.text += slice;
      this.current.started = true;
      this.emit({ type: 'narration_delta', index: this.current.index, delta: slice });
    }
  }

  private appendVisibleWithMetaGuard(segment: string): void {
    if (this.current.kind !== 'character' && this.current.kind !== 'narration') return;
    let combined = this.current.holdback + segment;
    this.current.holdback = '';

    while (combined.length > 0) {
      const bracketIdx = combined.indexOf('[');
      if (bracketIdx === -1) {
        this.emitVisiblePiece(combined);
        return;
      }
      if (bracketIdx > 0) {
        this.emitVisiblePiece(combined.slice(0, bracketIdx));
        combined = combined.slice(bracketIdx);
      }
      const upper = combined.toUpperCase();
      if (upper.startsWith('[META]')) {
        const afterMeta = combined.slice(6).replace(/^\s*:?\s*/, '');
        this.closeCurrentVisible();
        this.current = { kind: 'meta', text: afterMeta };
        return;
      }
      if ('[META]'.startsWith(upper)) {
        this.current.holdback = combined;
        return;
      }
      // Not a [META] tag; emit '[' and continue scanning
      this.emitVisiblePiece('[');
      combined = combined.slice(1);
    }
  }

  private closeCurrentVisible(): void {
    if (this.current.kind === 'character') {
      if (this.current.holdback) {
        if (this.current.holdback.toUpperCase() !== '[META]') {
          this.emitVisiblePiece(this.current.holdback);
        }
        this.current.holdback = '';
      }
      const finalText = stripOuterQuotesIfWrapped(this.current.text);
      if (finalText.length > 0) {
        this.messages.push({ speaker: this.current.speaker, text: finalText });
      }
      this.emit({ type: 'message_end', index: this.current.index });
    } else if (this.current.kind === 'narration') {
      if (this.current.holdback) {
        if (this.current.holdback.toUpperCase() !== '[META]') {
          this.emitVisiblePiece(this.current.holdback);
        }
        this.current.holdback = '';
      }
      const finalText = stripOuterQuotesIfWrapped(this.current.text);
      if (finalText.length > 0) {
        this.narration = finalText;
      }
      this.emit({ type: 'narration_end', index: this.current.index });
    }
  }

  private finishLine(): void {
    if (this.current.kind === 'pending') {
      this.tryClassifyPending(true);
    }
    if (this.current.kind === 'character' || this.current.kind === 'narration') {
      this.closeCurrentVisible();
    } else if (this.current.kind === 'meta') {
      const trimmed = this.current.text.trim();
      if (trimmed.length > 0) {
        this.rawMeta = this.rawMeta ? `${this.rawMeta}\n${trimmed}` : trimmed;
      }
    }
    this.current = { kind: 'pending' };
    this.lineBuffer = '';
  }

  public finalize(): ParsedStreamOutput {
    this.finishLine();

    if (this.messages.length === 0) {
      throw new Error('Model response did not contain any valid character dialogue.');
    }

    let mood = this.fallbackMood;
    let sceneLocation = this.fallbackLocation;
    const relationshipUpdates: GeneratedRelationshipUpdate[] = [];

    if (this.rawMeta.trim().length > 0) {
      const start = this.rawMeta.indexOf('{');
      const end = this.rawMeta.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          const parsed = JSON.parse(this.rawMeta.slice(start, end + 1)) as {
            mood?: unknown;
            location?: unknown;
            sceneLocation?: unknown;
            shifts?: unknown;
            relationshipUpdates?: unknown;
          };

          if (typeof parsed.mood === 'string') {
            const m = parsed.mood.trim().toLowerCase();
            if (this.engine.allowedMoods.includes(m)) {
              mood = m;
            }
          }

          const rawLoc = typeof parsed.location === 'string' ? parsed.location : parsed.sceneLocation;
          if (typeof rawLoc === 'string' && rawLoc.trim().length > 0) {
            sceneLocation = rawLoc.trim().slice(0, 80);
          }

          const rawShifts = Array.isArray(parsed.shifts)
            ? parsed.shifts
            : Array.isArray(parsed.relationshipUpdates)
              ? parsed.relationshipUpdates
              : [];

          const seen = new Set<CharacterId>();
          const friendsAllowed = this.remainingFriendLines > 0;
          for (const item of rawShifts) {
            if (!item || typeof item !== 'object') continue;
            const rawChar = String((item as { character?: unknown }).character ?? '').trim();
            const canonical = this.castLookup.get(rawChar.toLowerCase());
            if (!canonical || seen.has(canonical.id)) continue;
            if (canonical.id !== this.engine.leadCharacterId && !friendsAllowed) continue;

            const rawQuality = String((item as { quality?: unknown }).quality ?? 'neutral')
              .trim()
              .toLowerCase() as RelationshipQuality;
            const quality: RelationshipQuality = VALID_QUALITIES.has(rawQuality)
              ? rawQuality
              : 'neutral';
            const rawDelta = Number(
              (item as { delta?: unknown; loveDelta?: unknown }).delta ??
                (item as { loveDelta?: unknown }).loveDelta ??
                0,
            );
            const loveDelta = normalizeDeltaForEngine(this.engine, quality, rawDelta);
            if (quality === 'neutral' && loveDelta === 0) continue;

            const reason = String((item as { reason?: unknown }).reason ?? '')
              .trim()
              .slice(0, 100);
            if (this.language === 'hi' && DEVANAGARI_RE.test(reason)) {
              throw new DevanagariDetectedError();
            }

            seen.add(canonical.id);
            relationshipUpdates.push({
              characterId: canonical.id,
              quality,
              loveDelta,
              reason,
            });
          }
        } catch (err) {
          if (err instanceof DevanagariDetectedError) throw err;
          // Malformed trailing metadata never fails a valid conversational reply.
        }
      }
    }

    return {
      narration: this.narration,
      messages: this.messages,
      mood,
      sceneLocation,
      friendLinesAdded: this.friendLinesAdded,
      relationshipUpdates,
    };
  }
}

function buildGenerationConfig(
  engine: StoryEngineConfig,
  model: AiSettings['model'],
  thinkingLevel: AiSettings['thinkingLevel'],
): Record<string, unknown> {
  if (model === 'gemini-4-hydrogen') {
    const safeLevel = thinkingLevel === 'minimal' ? 'low' : thinkingLevel;
    return {
      thinking_level: safeLevel,
      max_output_tokens: engine.modelConfig.maxOutputTokensHydrogen,
    };
  }

  // gemini-3.5-flash-lite defaults to "minimal" (no thinking) for fastest latency.
  if (thinkingLevel === 'minimal') {
    return {
      max_output_tokens: engine.modelConfig.maxOutputTokensFlashLite,
    };
  }

  return {
    thinking_level: thinkingLevel,
    max_output_tokens: Math.max(1024, engine.modelConfig.maxOutputTokensFlashLite),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof StoryTimeoutError) return true;
  if (err instanceof Error && err.name === 'AbortError') return false;
  const status = (err as { status?: number })?.status;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('socket') ||
    msg.includes('network') ||
    msg.includes('empty response') ||
    msg.includes('did not contain any valid character dialogue')
  );
}

async function runSingleStreamPass(params: {
  engine: StoryEngineConfig;
  model: AiSettings['model'];
  thinkingLevel: AiSettings['thinkingLevel'];
  systemInstruction: string;
  input: string;
  language: LanguageCode;
  remainingFriendLines: number;
  fallbackMood: string;
  fallbackLocation: string;
  externalSignal?: AbortSignal;
  onEvent?: (event: StoryStreamEvent) => void;
}): Promise<{ parsed: ParsedStreamOutput; firstTokenMs: number; totalMs: number }> {
  const {
    engine,
    model,
    thinkingLevel,
    systemInstruction,
    input,
    language,
    remainingFriendLines,
    fallbackMood,
    fallbackLocation,
    externalSignal,
    onEvent,
  } = params;

  const ai = getAiClient();
  const isHydrogen = model === 'gemini-4-hydrogen';
  const firstTokenTimeoutMs = isHydrogen
    ? engine.modelConfig.firstTokenTimeoutMsHydrogen
    : engine.modelConfig.firstTokenTimeoutMsFlashLite;
  const totalTimeoutMs = isHydrogen
    ? engine.modelConfig.totalTimeoutMsHydrogen
    : engine.modelConfig.totalTimeoutMsFlashLite;

  const controller = new AbortController();
  let timeoutReason: Error | null = null;
  let rejectAbort!: (err: Error) => void;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  // Prevent unhandled rejection if abort fires after stream finishes
  abortPromise.catch(() => {});

  const onExternalAbort = () => {
    const err = new Error('Request cancelled.');
    err.name = 'AbortError';
    timeoutReason = err;
    controller.abort(err);
    rejectAbort(err);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
      throw timeoutReason!;
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let firstTokenTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    const err = new StoryTimeoutError('Response took too long to start. No coins were deducted.');
    timeoutReason = err;
    controller.abort(err);
    rejectAbort(err);
  }, firstTokenTimeoutMs);

  const totalTimer = setTimeout(() => {
    const err = new StoryTimeoutError('Response timed out before finishing. No coins were deducted.');
    timeoutReason = err;
    controller.abort(err);
    rejectAbort(err);
  }, totalTimeoutMs);

  const parser = new StoryStreamParser({
    engine,
    language,
    remainingFriendLines,
    fallbackMood,
    fallbackLocation,
    onEvent,
  });

  const startedAt = Date.now();
  let firstTokenMs = -1;
  let iterator: AsyncIterator<unknown> | null = null;

  try {
    const request = {
      model,
      input,
      system_instruction: systemInstruction,
      store: false,
      stream: true as const,
      generation_config: buildGenerationConfig(engine, model, thinkingLevel),
    };

    const stream = await Promise.race([
      ai.interactions.create(request, { signal: controller.signal }),
      abortPromise,
    ]);

    if (Symbol.asyncIterator in Object(stream)) {
      iterator = (stream as AsyncIterable<unknown>)[Symbol.asyncIterator]();
      while (true) {
        const next = await Promise.race([iterator.next(), abortPromise]);
        if (next.done) break;
        const ev = next.value as {
          event_type?: string;
          delta?: { type?: string; text?: string };
        };
        if (ev?.event_type === 'step.delta' && ev.delta?.type === 'text' && typeof ev.delta.text === 'string') {
          if (firstTokenMs === -1) {
            firstTokenMs = Date.now() - startedAt;
            if (firstTokenTimer) {
              clearTimeout(firstTokenTimer);
              firstTokenTimer = null;
            }
          }
          parser.push(ev.delta.text);
        }
      }
    } else if (
      stream &&
      typeof stream === 'object' &&
      'output_text' in stream &&
      typeof (stream as unknown as { output_text?: unknown }).output_text === 'string'
    ) {
      firstTokenMs = Date.now() - startedAt;
      parser.push((stream as unknown as { output_text: string }).output_text);
    } else {
      throw new Error('Model returned an empty response.');
    }

    const parsed = parser.finalize();
    const totalMs = Date.now() - startedAt;
    return {
      parsed,
      firstTokenMs: firstTokenMs === -1 ? totalMs : firstTokenMs,
      totalMs,
    };
  } catch (err) {
    if (timeoutReason) throw timeoutReason;
    throw err;
  } finally {
    if (firstTokenTimer) clearTimeout(firstTokenTimer);
    clearTimeout(totalTimer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    if (iterator && typeof iterator.return === 'function') {
      iterator.return().catch(() => {});
    }
  }
}

export async function generateStoryReply(params: GenerateStoryParams): Promise<StoryReplyResult> {
  const {
    story,
    language,
    message,
    readerName,
    history,
    friendLinesUsed,
    currentMood,
    currentLocation,
    relationships,
    settings,
    signal,
    onEvent,
  } = params;

  const engine = resolveStoryEngine(story);
  const hasFriends = engine.castOrder.some((id) => id !== engine.leadCharacterId);
  const effectiveFriendMax =
    !hasFriends || story.friendMaxLines === 0 || engine.friendMaxLinesPerScene === 0
      ? 0
      : Math.min(story.friendMaxLines, engine.friendMaxLinesPerScene, settings.friendMaxLines);
  const remainingFriendLines = Math.max(0, effectiveFriendMax - friendLinesUsed);
  const friendPhase = computeFriendPhase(engine, friendLinesUsed, effectiveFriendMax);
  const friendsPresent = friendPhase === 'active' || friendPhase === 'wrapping';

  const fallbackMood =
    currentMood && engine.allowedMoods.includes(currentMood.toLowerCase())
      ? currentMood.toLowerCase()
      : engine.defaultMood;
  const fallbackLocation =
    currentLocation && currentLocation.trim().length > 0
      ? currentLocation.trim().slice(0, 80)
      : engine.defaultLocation;

  const { prompt: staticSystemPrompt, cacheHit } = getCachedStaticSystemPrompt(
    engine,
    language,
    friendPhase,
    effectiveFriendMax,
    settings.customSystemNote,
  );

  let strictRomanRetry = false;
  let lastErr: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) {
      const abortErr = new Error('Request cancelled.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (attempt > 0) {
      onEvent?.({ type: 'reset' });
    }

    const input = buildDynamicTurnInput({
      engine,
      readerName,
      history,
      latestUserMessage: message,
      friendLinesUsed,
      effectiveFriendMax,
      friendsPresent,
      currentMood: fallbackMood,
      currentLocation: fallbackLocation,
      relationships,
      strictRomanRetry,
    });

    try {
      const result = await runSingleStreamPass({
        engine,
        model: settings.model,
        thinkingLevel: settings.thinkingLevel,
        systemInstruction: staticSystemPrompt,
        input,
        language,
        remainingFriendLines,
        fallbackMood,
        fallbackLocation,
        externalSignal: signal,
        onEvent,
      });

      return {
        storyId: engine.storyId,
        narration: result.parsed.narration,
        messages: result.parsed.messages,
        mood: result.parsed.mood,
        sceneLocation: result.parsed.sceneLocation,
        friendLinesAdded: result.parsed.friendLinesAdded,
        relationshipUpdates: result.parsed.relationshipUpdates,
        modelUsed: settings.model,
        cacheHit,
        firstTokenMs: result.firstTokenMs,
        totalMs: result.totalMs,
      };
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      if (err instanceof DevanagariDetectedError && attempt === 0) {
        strictRomanRetry = true;
        continue;
      }
      if (attempt === 0 && isRetryableError(err)) {
        await sleep(400);
        continue;
      }
      throw err;
    }
  }

  if (lastErr instanceof DevanagariDetectedError) {
    throw new Error('Could not generate Roman Hindi output without Devanagari. Please try again.');
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to generate story response.');
}
