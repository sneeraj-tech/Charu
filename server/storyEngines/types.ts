import type { CharacterId, LanguageCode, RelationshipQuality } from '../../src/shared/catalog.ts';

export type FriendScenePhase = 'active' | 'wrapping' | 'gone' | 'none';

export interface StoryCharacterConfig {
  id: CharacterId;
  name: string;
  age: number;
  role: string;
  isLead: boolean;
  personality: string;
  voice: string;
  dynamics: string;
  relationshipPacing: string;
}

export interface StoryProgressionStage {
  phase: FriendScenePhase;
  label: string;
  guidance: string;
}

export interface DeltaRange {
  min: number;
  max: number;
}

export interface StoryRelationshipConfig {
  initialHate: number;
  initialLove: number;
  deltaBounds: Record<RelationshipQuality, DeltaRange>;
  policy: string;
}

export interface StoryDialogueStyle {
  maxMessagesPerTurn: number;
  maxTotalLines?: number;
  allowLeadThoughts?: boolean;
  leadThoughtSpeaker?: string;
  interleavedNarration?: boolean;
  narrationSpeaker?: string;
  singleThreadMode?: boolean;
  maxSentencesPerLine: number;
  toneSummary: string;
  englishStyle: string;
  romanHindiStyle: string;
  rules: string[];
  bannedPhrases: string[];
}

export interface StoryMemoryConfig {
  maxRecentTurns: number;
  maxEarlyHighlights: number;
  maxCharsPerTurn: number;
}

export interface StoryModelConfig {
  maxOutputTokensFlashLite: number;
  maxOutputTokensHydrogen: number;
  firstTokenTimeoutMsFlashLite: number;
  firstTokenTimeoutMsHydrogen: number;
  totalTimeoutMsFlashLite: number;
  totalTimeoutMsHydrogen: number;
}

export interface StaticPromptContext {
  language: LanguageCode;
  friendPhase: FriendScenePhase;
  effectiveFriendMax: number;
  customAdminNote: string;
}

export interface StoryEngineConfig {
  storyId: string;
  title: string;
  version: string;
  setting: string;
  defaultLocation: string;
  defaultMood: string;
  allowedMoods: readonly string[];
  leadCharacterId: CharacterId;
  leadCharacterName: string;
  castOrder: readonly CharacterId[];
  cast: Readonly<Partial<Record<CharacterId, StoryCharacterConfig>>>;
  friendMaxLinesPerScene: number;
  openingSceneSummary: string;
  dialogueStyle: StoryDialogueStyle;
  progressionStages: readonly StoryProgressionStage[];
  relationshipConfig: StoryRelationshipConfig;
  memoryConfig: StoryMemoryConfig;
  modelConfig: StoryModelConfig;
  buildStaticSystemPrompt: (ctx: StaticPromptContext) => string;
}
