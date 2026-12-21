/**
 * Nickname rules, checked in the browser for instant feedback and again on
 * the server, which also checks the word filter (netlify/functions/lib/blocklist.ts).
 */

export const NAME_MIN = 2;
export const NAME_MAX = 20;
const ALLOWED = /^[\p{L}\p{N} ._'-]+$/u;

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
  if (!ALLOWED.test(name)) return 'Use letters, numbers, spaces, and . _ \' - only.';
  if (nameKey(name).length < NAME_MIN) return `Use at least ${NAME_MIN} letters or numbers.`;
  return null;
}

/**
 * What makes two names the same name: case, spaces and punctuation ignored,
 * so "Ada L" and "ada-l" can't both be on the board.
 */
export function nameKey(name: string): string {
  return cleanName(name).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
