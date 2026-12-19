import crypto from 'node:crypto';
import {
  CHARACTERS,
  INITIAL_HATE,
  INITIAL_LOVE,
  normalizeStoryId,
} from '../../src/shared/catalog.ts';
import type { CharacterId, LanguageCode, StoryDefinition } from '../../src/shared/catalog.ts';
import { AFTER_THE_RAIN_ENGINE } from './afterTheRain.ts';
import { MIDNIGHT_REHEARSAL_ENGINE } from './midnightRehearsal.ts';
import { MY_ROOMMATE_ENGINE } from './myRoommate.ts';
import { SHE_HATES_ME_ENGINE } from './sheHatesMe.ts';
import {
  buildLanguageSection,
  buildOutputFormatSection,
  buildUniversalAgencyAndSafetySection,
  formatStoryCastSection,
} from './sharedRules.ts';
import type { FriendScenePhase, StoryCharacterConfig, StoryEngineConfig } from './types.ts';

/**
 * Central registry mapping each canonical story ID to its own isolated AI engine.
 *
 * To add a new independent story (for example, "roommate"):
 *   1. Create ./roommate.ts exporting ROOMMATE_ENGINE implementing StoryEngineConfig.
 *   2. Register it below under its exact storyId ('roommate').
 *   3. Existing story prompts (including 'she-hates-me') never need to be touched.
 */
const REGISTERED_ENGINES = new Map<string, StoryEngineConfig>([
  [SHE_HATES_ME_ENGINE.storyId, SHE_HATES_ME_ENGINE],
  [MY_ROOMMATE_ENGINE.storyId, MY_ROOMMATE_ENGINE],
  [AFTER_THE_RAIN_ENGINE.storyId, AFTER_THE_RAIN_ENGINE],
  [MIDNIGHT_REHEARSAL_ENGINE.storyId, MIDNIGHT_REHEARSAL_ENGINE],
]);

// Bounded in-memory caches for compiled static system prompts and cast lookup maps.
const MAX_PROMPT_CACHE_ENTRIES = 64;
const staticPromptCache = new Map<string, string>();
const castLookupCache = new Map<string, ReadonlyMap<string, { id: CharacterId; name: string }>>();
const fallbackEngineCache = new Map<string, StoryEngineConfig>();

function hashNote(note: string): string {
  const trimmed = note.trim();
  if (!trimmed) return 'none';
  return crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 12);
}

export function registerStoryEngine(engine: StoryEngineConfig): void {
  const canonical = normalizeStoryId(engine.storyId);
  REGISTERED_ENGINES.set(canonical, engine);
  clearStoryEngineCache(canonical);
}

export function listRegisteredEngineIds(): string[] {
  return Array.from(REGISTERED_ENGINES.keys());
}

/**
 * Strictly returns the dedicated engine registered for a specific canonical story ID.
 * Returns null if no dedicated engine exists — never substitutes another story's engine.
 */
export function getRegisteredStoryEngine(storyId: string): StoryEngineConfig | null {
  const canonical = normalizeStoryId(storyId);
  return REGISTERED_ENGINES.get(canonical) ?? null;
}

/**
 * Builds a clean, isolated generic engine for a future catalog story that does not
 * yet have a hand-authored file in ./storyEngines/. Never reuses another story's prompt.
 */
function createIsolatedFallbackEngine(story: StoryDefinition): StoryEngineConfig {
  const cached = fallbackEngineCache.get(story.id);
  if (cached) return cached;

  const castRecord: Partial<Record<CharacterId, StoryCharacterConfig>> = {};
  const castOrder: CharacterId[] = [];
  let leadId: CharacterId = 'charu';
  let leadName = 'Charu';

  for (const id of story.castIds) {
    const profile = CHARACTERS.find((c) => c.id === id);
    if (!profile) continue;
    castOrder.push(id);
    if (profile.isLead || castOrder.length === 1) {
      leadId = profile.id;
      leadName = profile.name;
    }
    castRecord[id] = {
      id: profile.id,
      name: profile.name,
      age: profile.age,
      role: profile.role,
      isLead: profile.isLead,
      personality: `${profile.tagline} ${profile.traits.join(', ')}.`,
      voice: profile.voiceStyle,
      dynamics: `Part of "${story.title}" (${profile.relation}).`,
      relationshipPacing: 'Starts at 100 Hate / 0 Love and shifts gradually only on meaningful moments.',
    };
  }

  const engine: StoryEngineConfig = {
    storyId: story.id,
    title: story.title,
    version: '1.0.0-isolated',
    setting: story.setting,
    defaultLocation: story.initialLocation,
    defaultMood: story.initialMood || 'guarded',
    allowedMoods: ['guarded', 'annoyed', 'tense', 'curious', 'amused', 'softening', 'warm'],
    leadCharacterId: leadId,
    leadCharacterName: leadName,
    castOrder,
    cast: castRecord,
    friendMaxLinesPerScene: story.friendMaxLines,
    openingSceneSummary: story.synopsis,
    dialogueStyle: {
      maxMessagesPerTurn: castOrder.length > 1 ? 3 : 1,
      maxSentencesPerLine: 2,
      toneSummary: story.tone,
      englishStyle: 'Natural, realistic, modern spoken English.',
      romanHindiStyle: 'Natural spoken Hindi + everyday English words in Latin alphabet only.',
      rules: [
        'Keep dialogue concise, natural, and non-repetitive.',
        'Skip [SCENE] on most turns unless a brief physical beat matters.',
        'Respond directly to the user’s actual message, including very short replies.',
      ],
      bannedPhrases: ['new student', 'naye student', 'As an AI'],
    },
    progressionStages: [
      { phase: 'active', label: 'Scene Active', guidance: story.directorNotes },
      {
        phase: 'wrapping',
        label: 'Supporting Cast Stepping Away',
        guidance: `Wrap up supporting character lines naturally before leaving ${leadName} with the user.`,
      },
      {
        phase: 'gone',
        label: `Solo with ${leadName}`,
        guidance: `Supporting characters have stepped away. ONLY ${leadName} may speak.`,
      },
      { phase: 'none', label: 'Scene Active', guidance: story.directorNotes },
    ],
    relationshipConfig: {
      initialHate: INITIAL_HATE,
      initialLove: INITIAL_LOVE,
      deltaBounds: {
        great: { min: 4, max: 6 },
        good: { min: 1, max: 3 },
        neutral: { min: 0, max: 0 },
        poor: { min: -3, max: -1 },
        terrible: { min: -6, max: -4 },
      },
      policy: [
        `HATE-LOVE SYSTEM FOR "${story.title.toUpperCase()}" (0-100, Hate + Love = 100):`,
        '- Shift values gradually and ONLY on meaningful interactions — omit "shifts" on routine or neutral replies.',
        '- "great" (+4 to +6), "good" (+1 to +3), "poor" (-3 to -1), "terrible" (-6 to -4).',
      ].join('\n'),
    },
    memoryConfig: {
      maxRecentTurns: 18,
      maxEarlyHighlights: 4,
      maxCharsPerTurn: 420,
    },
    modelConfig: {
      maxOutputTokensFlashLite: 440,
      maxOutputTokensHydrogen: 2048,
      firstTokenTimeoutMsFlashLite: 12_000,
      firstTokenTimeoutMsHydrogen: 30_000,
      totalTimeoutMsFlashLite: 25_000,
      totalTimeoutMsHydrogen: 60_000,
    },
    buildStaticSystemPrompt(ctx) {
      const friendsPresent = ctx.friendPhase === 'active' || ctx.friendPhase === 'wrapping';
      const stage =
        this.progressionStages.find((s) => s.phase === ctx.friendPhase) ?? this.progressionStages[0];
      const styleNote =
        ctx.language === 'hi'
          ? this.dialogueStyle.romanHindiStyle
          : this.dialogueStyle.englishStyle;
      const parts = [
        `You are the isolated story engine for CHARU story "${this.title}" (ID: ${this.storyId}).`,
        'STRICT ISOLATION: Never reference any other story, setting, or character outside this story.',
        `SETTING: ${this.setting}.`,
        `PREMISE: ${this.openingSceneSummary}`,
        `CHARACTERS PRESENT:\n${formatStoryCastSection(this, friendsPresent)}`,
        `DIRECTION:\n${stage.guidance}`,
        this.relationshipConfig.policy,
        buildLanguageSection(ctx.language, styleNote),
        buildUniversalAgencyAndSafetySection(this.leadCharacterName),
        buildOutputFormatSection(this),
      ];
      if (ctx.customAdminNote.trim()) {
        parts.push(`ADDITIONAL DIRECTION:\n${ctx.customAdminNote.trim().slice(0, 600)}`);
      }
      return parts.join('\n\n');
    },
  };

  fallbackEngineCache.set(story.id, engine);
  return engine;
}

export function resolveStoryEngine(story: StoryDefinition): StoryEngineConfig {
  const registered = getRegisteredStoryEngine(story.id);
  if (registered) return registered;
  return createIsolatedFallbackEngine(story);
}

export function computeFriendPhase(
  engine: StoryEngineConfig,
  friendLinesUsed: number,
  effectiveFriendMax: number,
): FriendScenePhase {
  const hasFriends = engine.castOrder.some((id) => id !== engine.leadCharacterId);
  if (!hasFriends || effectiveFriendMax <= 0) return 'none';
  const remaining = Math.max(0, effectiveFriendMax - friendLinesUsed);
  if (remaining === 0) return 'gone';
  if (remaining <= 3) return 'wrapping';
  return 'active';
}

export function getCachedStaticSystemPrompt(
  engine: StoryEngineConfig,
  language: LanguageCode,
  friendPhase: FriendScenePhase,
  effectiveFriendMax: number,
  customAdminNote: string,
): { prompt: string; cacheHit: boolean } {
  const key = [
    engine.storyId,
    engine.version,
    language,
    friendPhase,
    effectiveFriendMax,
    hashNote(customAdminNote),
  ].join('::');

  const existing = staticPromptCache.get(key);
  if (existing !== undefined) {
    return { prompt: existing, cacheHit: true };
  }

  const built = engine.buildStaticSystemPrompt({
    language,
    friendPhase,
    effectiveFriendMax,
    customAdminNote,
  });

  if (staticPromptCache.size >= MAX_PROMPT_CACHE_ENTRIES) {
    const oldestKey = staticPromptCache.keys().next().value;
    if (oldestKey !== undefined) {
      staticPromptCache.delete(oldestKey);
    }
  }
  staticPromptCache.set(key, built);
  return { prompt: built, cacheHit: false };
}

export function getCachedCastLookup(
  engine: StoryEngineConfig,
): ReadonlyMap<string, { id: CharacterId; name: string }> {
  const cached = castLookupCache.get(engine.storyId);
  if (cached) return cached;

  const map = new Map<string, { id: CharacterId; name: string }>();
  for (const id of engine.castOrder) {
    const c = engine.cast[id];
    if (!c) continue;
    map.set(c.name.toLowerCase(), { id: c.id, name: c.name });
    map.set(c.id.toLowerCase(), { id: c.id, name: c.name });
  }
  castLookupCache.set(engine.storyId, map);
  return map;
}

export function clearStoryEngineCache(storyId?: string): void {
  if (!storyId) {
    staticPromptCache.clear();
    castLookupCache.clear();
    fallbackEngineCache.clear();
    return;
  }
  const canonical = normalizeStoryId(storyId);
  const prefix = `${canonical}::`;
  for (const key of staticPromptCache.keys()) {
    if (key.startsWith(prefix)) {
      staticPromptCache.delete(key);
    }
  }
  castLookupCache.delete(canonical);
  fallbackEngineCache.delete(canonical);
}

export function getPromptCacheSize(): number {
  return staticPromptCache.size;
}
