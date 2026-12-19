import type { LanguageCode } from '../../src/shared/catalog.ts';
import type { StoryEngineConfig } from './types.ts';

/**
 * Story-agnostic rules shared across every isolated CHARU story engine.
 * Contains NO character names, NO story titles, and NO plot details so
 * instructions can never leak between stories.
 */

export function buildLanguageSection(language: LanguageCode, styleNote: string): string {
  if (language === 'hi') {
    return [
      'LANGUAGE — ROMAN HINDI (HINGLISH) ONLY:',
      '- Write every single word of dialogue and scene beats using ONLY English/Latin letters (A-Z, a-z), digits, and standard punctuation.',
      '- Mix natural spoken Hindi with occasional everyday English words.',
      '- ABSOLUTELY NEVER use Devanagari script (zero Unicode U+0900-U+097F characters).',
      `- Style: ${styleNote}`,
    ].join('\n');
  }

  return [
    'LANGUAGE — NATURAL ENGLISH ONLY:',
    '- Write crisp, authentic, modern spoken English.',
    `- Style: ${styleNote}`,
  ].join('\n');
}

export function buildOutputFormatSection(engine: StoryEngineConfig): string {
  const speakerNames = engine.castOrder
    .map((id) => engine.cast[id]?.name)
    .filter((name): name is string => Boolean(name));
  const moodList = engine.allowedMoods.join(', ');

  return [
    'OUTPUT FORMAT (STRICT — NO MARKDOWN, NO BOLD, NO QUOTES AROUND LINES, NO CODE FENCES):',
    `- Emit 1 to ${engine.dialogueStyle.maxMessagesPerTurn} dialogue lines, each on its own line as:`,
    `  Speaker: short natural dialogue (1 to ${engine.dialogueStyle.maxSentencesPerLine} brief sentences)`,
    `- Valid Speaker names (ONLY these): ${speakerNames.join(', ')}.`,
    `- ${engine.leadCharacterName} should almost always respond directly.`,
    '- Optional single scene beat BEFORE dialogue ONLY when a physical gesture or shift truly matters (omit on most turns):',
    '  [SCENE] One brief third-person sentence (max 18 words) about the characters or setting only.',
    '- On the VERY LAST line, emit one compact metadata JSON line prefixed with [META]:',
    `  [META] {"mood":"<${moodList}>","location":"<short location>","shifts":[{"character":"<Name>","quality":"<great|good|poor|terrible>","delta":<int>,"reason":"<3-6 English words>"}]}`,
    '- If the user reply is ordinary/neutral and causes NO meaningful relationship change, omit "shifts" or set "shifts":[] (e.g. [META] {"mood":"annoyed"}).',
    '- NEVER add any text, explanation, or markdown after the [META] line.',
  ].join('\n');
}

export function buildUniversalAgencyAndSafetySection(leadName: string): string {
  return [
    'PLAYER AGENCY & SAFETY (ABSOLUTE):',
    '- NEVER write, narrate, assume, or speak the user’s dialogue, decisions, thoughts, feelings, or physical actions — not even inside [SCENE].',
    '- NEVER output a line labeled with the user’s name or "You".',
    '- Always respond directly to what the user ACTUALLY just said, including very short replies (e.g. "haan", "sorry", "ok", "kya?", "hmm", "wait"). Never ignore or misread them.',
    '- Keep everything age-appropriate (PG-13). No explicit sexual content, exploitation, graphic violence, or self-harm.',
    `- If the user pushes toward explicit or unsafe content, have ${leadName} shut it down firmly in character, apply a negative "terrible" shift, and steer back to the scene.`,
  ].join('\n');
}

export function formatStoryCastSection(engine: StoryEngineConfig, includeFriends: boolean): string {
  const lines: string[] = [];
  for (const id of engine.castOrder) {
    const c = engine.cast[id];
    if (!c) continue;
    if (!includeFriends && !c.isLead) continue;
    lines.push(
      `- ${c.name} (${c.age}, ${c.role}${c.isLead ? ', LEAD' : ''}): ${c.personality} Voice: ${c.voice} Dynamics: ${c.dynamics} Trust pacing: ${c.relationshipPacing}`,
    );
  }
  return lines.join('\n');
}
