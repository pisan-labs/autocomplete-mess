/**
 * Nickname rules, checked in the browser for instant feedback and again on
 * the server, which also checks the word filter (netlify/functions/lib/blocklist.ts).
 */

export const NAME_MIN = 2;
export const NAME_MAX = 20;
const ALLOWED = /^[\p{L}\p{M}\p{N} ._'-]+$/u;
/** Characters that show as nothing: invisible ones, and the Hangul fillers, which count as letters. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u115F\u1160\u3164\uFFA0]/u;
/**
 * A mark (an accent or a vowel sign) belongs after a letter, two at most in a
 * row, as Devanagari or Thai write them. Latin, Cyrillic and Greek letters
 * have their accented forms already (NFKC), so a mark after one of them is
 * only a way to make a name look like another.
 */
const STRAY_MARK = /(^|[^\p{L}\p{M}]|[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}])\p{M}|\p{M}{3,}/u;
/** Alphabets whose letters pass for one another (Latin a, Cyrillic а): a name uses one. */
const LOOKALIKE_ALPHABETS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u];

/** Spaces collapsed and trimmed, in Unicode normal form. */
export function cleanName(raw: string): string {
  return raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/** Why the name can't be used, in plain words, or null when it can. */
export function nameProblem(raw: string): string | null {
  const name = cleanName(raw);
  const length = [...name].length;
  if (length < NAME_MIN) return `Use at least ${NAME_MIN} characters.`;
  if (length > NAME_MAX) return `Use at most ${NAME_MAX} characters.`;
  if (INVISIBLE.test(name)) return 'Use letters that can be seen.';
  if (!ALLOWED.test(name) || STRAY_MARK.test(name)) return 'Use letters, numbers, spaces, and . _ \' - only.';
  if (LOOKALIKE_ALPHABETS.filter((a) => a.test(name)).length > 1) return 'Use one alphabet in a name, not Latin, Cyrillic or Greek letters mixed.';
  if (nameKey(name).length < NAME_MIN) return `Use at least ${NAME_MIN} letters or numbers.`;
  return null;
}

/**
 * What makes two names the same name: case, spaces and punctuation ignored,
 * so "Ada L" and "ada-l" can't both be on the board.
 */
export function nameKey(name: string): string {
  return cleanName(name).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}
