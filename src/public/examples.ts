/**
 * The example placeholders, all in one place. They are one small made-up example: a letter named Ka, read /ka/,
 * meaning sun, which a grammar example then uses ("ka ta", the sun rises).
 */
export const EXAMPLES = {
  /** A letter's details (Inspector): Name, Meaning, Pronunciation and Notes. */
  letterName: 'Ka',
  letterMeaning: 'Sun',
  letterPronunciation: '/ka/',
  letterNotes: 'Written in one stroke, top to bottom.',
  /** A sample's Meaning and Notes (Canvas). */
  sampleMeaning: 'Hello, friend',
  sampleNotes: 'Used between close friends.',
  /** A grammar rule's example pair (Grammar → New rule): the text as typed with your keys, then what it means. */
  ruleExampleText: 'ka ta',
  ruleExampleGloss: 'the sun rises',
} as const
