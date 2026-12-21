/**
 * Judging a guess. The rules a player sees ("How it's judged" on the page):
 * - capital letters, punctuation and apostrophes don't matter
 *   ("dont" = "Don't"), and a hyphen counts as a space;
 * - British and American spellings both count ("colour" = "color"), and
 *   so do numbers as digits or words up to twelve ("3" = "three");
 * - a guess that is a small slip away from the answer (a typo or two) is
 *   "close": the player gets one more try at that sentence, once;
 * - anything else ends the streak.
 *
 * A close guess never counts as correct: only the exact words (after the
 * rules above) pass. That keeps the corrupted words, which are themselves a
 * letter or two from the answer, from slipping through on typo tolerance.
 */

/** British to American, digits to words: applied to both sides, so either form matches. */
const SPELLING: Readonly<Record<string, string>> = {
  colour: 'color',
  colours: 'colors',
  favour: 'favor',
  favours: 'favors',
  honour: 'honor',
  honours: 'honors',
  neighbour: 'neighbor',
  neighbours: 'neighbors',
  grey: 'gray',
  behaviour: 'behavior',
  labour: 'labor',
  harbour: 'harbor',
  humour: 'humor',
  centre: 'center',
  theatre: 'theater',
  practise: 'practice',
  travelled: 'traveled',
  travelling: 'traveling',
  jewellery: 'jewelry',
  plough: 'plow',
  mould: 'mold',
  cancelled: 'canceled',
  mum: 'mom',
  mums: 'moms',
  ok: 'okay',
  // Numbers as digits or words.
  '0': 'zero',
  '1': 'one',
  '2': 'two',
  '3': 'three',
  '4': 'four',
  '5': 'five',
  '6': 'six',
  '7': 'seven',
  '8': 'eight',
  '9': 'nine',
  '10': 'ten',
  '11': 'eleven',
  '12': 'twelve',
};

/** Lowercase words separated by single spaces; see the rules above. */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC\u0060\u00B4']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => SPELLING[w] ?? w)
    .join(' ');
}

/** Edit distance (insert, delete, substitute), stopping early above `max`. */
export function distance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** How many slips still count as "close": about one per dozen letters, at most 3. */
export function closeLimit(answerLength: number): number {
  return Math.min(3, Math.max(1, Math.floor(answerLength / 12)));
}

export type Verdict = 'correct' | 'close' | 'wrong';

export interface Judgeable {
  answer: string;
  accept?: readonly string[];
  mess: string;
}

/**
 * `allowClose` is false once the player has had their second try at this
 * sentence: then a slip is simply wrong.
 */
export function judge(guess: string, puzzle: Judgeable, allowClose: boolean): Verdict {
  const g = normalize(guess);
  if (!g) return 'wrong';
  const answers = [puzzle.answer, ...(puzzle.accept ?? [])].map(normalize);
  if (answers.includes(g)) return 'correct';
  if (!allowClose) return 'wrong';
  // Retyping the mess as it stands is not a near miss, however short the slips.
  if (g === normalize(puzzle.mess)) return 'wrong';
  return answers.some((a) => distance(g, a, closeLimit(a.length)) <= closeLimit(a.length)) ? 'close' : 'wrong';
}
