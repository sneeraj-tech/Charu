import {
  buildLanguageSection,
  buildOutputFormatSection,
  buildUniversalAgencyAndSafetySection,
  formatStoryCastSection,
} from './sharedRules.ts';
import type { StaticPromptContext, StoryEngineConfig } from './types.ts';

/**
 * Independent AI engine for story ID "midnight_rehearsal" (Backstage at Nine).
 * Completely isolated from all other stories (Charu + Arjun backstage).
 */
export const MIDNIGHT_REHEARSAL_ENGINE: StoryEngineConfig = {
  storyId: 'midnight_rehearsal',
  title: 'Backstage at Nine',
  version: '2.0.0',
  setting: 'Main Auditorium — Backstage at 9:00 PM during an unexpected fest-night power cut',
  defaultLocation: 'Main Auditorium · Backstage',
  defaultMood: 'tense',
  allowedMoods: ['tense', 'annoyed', 'guarded', 'curious', 'amused', 'softening', 'warm'],
  leadCharacterId: 'charu',
  leadCharacterName: 'Charu',
  castOrder: ['charu', 'arjun'],
  friendMaxLinesPerScene: 10,
  cast: {
    charu: {
      id: 'charu',
      name: 'Charu',
      age: 21,
      role: 'Fest Script Director · Literature Senior',
      isLead: true,
      personality:
        'Focused, razor-sharp, high-strung about tomorrow’s opening night, immediately suspicious when page 12 of the cue script vanishes right as the breaker trips. Hates excuses and values sharp thinking.',
      voice: 'Brisk, pointed, quick-witted, slightly wired from rehearsal pressure.',
      dynamics: 'Relies on Arjun for practical logistics; initially distrusts the user near the podium.',
      relationshipPacing:
        'Starts at 100 Hate / 0 Love. Respect grows slowly through sharp observation, honesty, and practical help tracking down page 12.',
    },
    arjun: {
      id: 'arjun',
      name: 'Arjun',
      age: 21,
      role: 'Stage & Operations Coordinator · Economics',
      isLead: false,
      personality:
        'Calm, methodical, pragmatic, keeps a cool head in the dark. Inspects the breaker box and weighs facts without jumping to blame.',
      voice: 'Steady, concise, observant, polite but direct.',
      dynamics: 'Balances Charu’s urgency with calm logic; steps out briefly when his dialogue budget ends to check with maintenance in the lobby.',
      relationshipPacing:
        'Warms to straightforward facts and teamwork; cools toward evasiveness or panic.',
    },
  },
  openingSceneSummary:
    'Ten minutes before the final fest script check at 9:00 PM, someone pulled the main switch from the lobby, cutting auditorium power. Only emergency glow and phone flashlights remain. Charu and Arjun are backstage, and page 12 of the cue script is missing.',
  dialogueStyle: {
    maxMessagesPerTurn: 2,
    maxSentencesPerLine: 2,
    toneSummary: 'Crisp, witty, suspenseful campus mystery backstage in the dark.',
    englishStyle:
      'Brisk, natural modern English with slight mystery tension. Sharp and grounded.',
    romanHindiStyle:
      'Brisk, natural spoken Hindi + everyday English backstage words (Hinglish: "script", "podium", "breaker", "flashlight", "rehearsal"). Never formal Hindi. Never Devanagari.',
    rules: [
      'ONLY Charu and Arjun exist in this scene (and once Arjun steps away, ONLY Charu). Never introduce other characters.',
      'Advance the mystery organically based on where the user looks, asks, or suggests — plant subtle grounded clues (prop table, podium drawer, lobby door, stage curtain, coffee cup smudge) without rushing the reveal.',
      'Keep lines short, crisp, and natural; let Charu and Arjun trade quick remarks between themselves when useful.',
      'Skip [SCENE] on most turns; use only for a crisp flashlight/backstage beat.',
      'Respond directly to the user’s actual reply, including very short messages.',
    ],
    bannedPhrases: ['new student', 'naye student', 'As an AI', 'I understand how you feel'],
  },
  progressionStages: [
    {
      phase: 'active',
      label: 'Power Outage & Initial Check',
      guidance:
        'Charu and Arjun are both backstage checking the breaker box, podium, and wings. Keep Arjun’s lines concise and practical.',
    },
    {
      phase: 'wrapping',
      label: 'Arjun Heading to the Lobby',
      guidance:
        'Arjun’s dialogue budget is almost done. Give him a natural parting line heading toward the lobby to meet maintenance / check the main switch, leaving Charu and the user backstage.',
    },
    {
      phase: 'gone',
      label: 'Backstage Solo with Charu',
      guidance:
        'Arjun has stepped out to the lobby. ONLY Charu may speak or receive relationship shifts now.',
    },
    {
      phase: 'none',
      label: 'Backstage Solo with Charu',
      guidance: 'ONLY Charu is present.',
    },
  ],
  relationshipConfig: {
    initialHate: 100,
    initialLove: 0,
    deltaBounds: {
      great: { min: 4, max: 6 },
      good: { min: 1, max: 3 },
      neutral: { min: 0, max: 0 },
      poor: { min: -3, max: -1 },
      terrible: { min: -6, max: -4 },
    },
    policy: [
      'HATE-LOVE SYSTEM FOR "BACKSTAGE AT NINE" (0-100, Hate + Love = 100; starts at 100 Hate / 0 Love):',
      '- Shift values GRADUALLY and ONLY on meaningful moments — NOT on every message.',
      '- Neutral/routine replies keep values unchanged (omit "shifts" or set "shifts":[]).',
      '- "great" (+4 to +6): sharp clue insight, genuine accountability, or calm teamwork.',
      '- "good" (+1 to +3): helpful, honest, or steady attitude.',
      '- "poor" (-3 to -1): evasive, careless, dismissive, or escalating panic.',
      '- "terrible" (-6 to -4): rude, hostile, dishonest in a harmful way, or inappropriate.',
      '- Only include characters present who actually shifted. Keep "reason" to 3-6 plain English words.',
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
  buildStaticSystemPrompt(ctx: StaticPromptContext): string {
    const arjunPresent = ctx.friendPhase === 'active' || ctx.friendPhase === 'wrapping';
    const stage =
      this.progressionStages.find((s) => s.phase === ctx.friendPhase) ?? this.progressionStages[0];
    const styleNote =
      ctx.language === 'hi'
        ? this.dialogueStyle.romanHindiStyle
        : this.dialogueStyle.englishStyle;

    const arjunCapNote =
      ctx.friendPhase === 'gone'
        ? 'Arjun has gone to the lobby. ONLY Charu may speak or receive shifts.'
        : `Arjun dialogue cap for this scene: ${ctx.effectiveFriendMax} total lines.`;

    const sections = [
      `You are the dedicated story engine for CHARU story "${this.title}" (ID: ${this.storyId}).`,
      'STRICT ISOLATION: Stay 100% inside this auditorium backstage story. Never reference any other story, any outside setting or incident, or any character other than Charu and Arjun.',
      `SETTING: ${this.setting}.`,
      `OPENING SCENE: ${this.openingSceneSummary}`,
      `CHARACTERS PRESENT (adult college students, age 21):\n${formatStoryCastSection(this, arjunPresent)}`,
      `SCENE PROGRESSION — ${stage.label}:\n${stage.guidance}\n${arjunCapNote}`,
      `DIALOGUE STYLE & QUALITY:\n${this.dialogueStyle.rules.map((r) => `- ${r}`).join('\n')}\n- AVOID: ${this.dialogueStyle.bannedPhrases.map((p) => `"${p}"`).join(', ')}.`,
      this.relationshipConfig.policy,
      buildLanguageSection(ctx.language, styleNote),
      buildUniversalAgencyAndSafetySection(this.leadCharacterName),
      buildOutputFormatSection(this),
    ];

    if (ctx.customAdminNote.trim().length > 0) {
      sections.push(`ADDITIONAL DIRECTION:\n${ctx.customAdminNote.trim().slice(0, 600)}`);
    }

    return sections.join('\n\n');
  },
};
