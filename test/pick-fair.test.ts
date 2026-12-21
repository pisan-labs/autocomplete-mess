/**
 * Pick it gives the answer away to no rule that knows nothing about the
 * sentence (review of main, AM.1). Each rule here scores the four choices from the
 * strings alone, with the mess beside them; a tie is shared, as a coin toss
 * would share it. Over a whole pool, each rule, and its opposite, must find
 * the answer about one time in four.
 *
 * The limits: the first two rules (the review's) and edit distance are
 * level by construction, so exactly chance. The others depend on which real
 * words lie near each mess word, and scripts/make-decoys.mts evens them out
 * as far as the words allow; 0.31 leaves room for that.
 *
 * How common the words are is the exception (review round 2, AM.28): the
 * right word is often an everyday one ("the", "to") and few words as common
 * lie near its mess word. Counted from the game's own text, as a script
 * could count it from the choices shown, it finds the answer about 0.37 to
 * 0.39 of the time (an everyday frequency list, measured outside the
 * repository, about 0.38); the limits below pin that, so it cannot grow
 * unnoticed. data/README.md and the README say so.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { poolOf, words } from '../netlify/functions/lib/game';
import { distance, normalize } from '../netlify/functions/lib/match';
import { PUZZLES } from '../netlify/functions/lib/puzzles';

const require = createRequire(import.meta.url);
const commonness = new Map<string, number>();
[10, 20, 35, 40, 50, 55, 60, 70].forEach((level, rank) => {
  for (const w of require(`wordlist-english/english-words-${level}.json`) as string[]) if (!commonness.has(w)) commonness.set(w, rank);
});

const core = (token: string) => token.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
const lead = (a: string, b: string) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};
const tail = (a: string, b: string) => lead([...a].reverse().join(''), [...b].reverse().join(''));
const lettersShared = (a: string, b: string) => {
  const left = [...b];
  let n = 0;
  for (const c of a) {
    const i = left.indexOf(c);
    if (i >= 0) {
      n++;
      left.splice(i, 1);
    }
  }
  return n;
};

type Rule = (choice: string[], mess: string[], all: string[][]) => number;
const wordByWord = (f: (c: string, m: string) => number): Rule => (c, m) => c.reduce((sum, w, i) => sum + f(core(w), core(m[i] ?? '')), 0);

const RULES: Record<string, { rule: Rule; limit: number }> = {
  'words in common with the mess': { rule: wordByWord((c, m) => Number(normalize(c) === normalize(m))), limit: 0.25 },
  'how many choices show each word': { rule: (c, _m, all) => c.reduce((sum, w, i) => sum + all.filter((o) => o[i] === w).length, 0), limit: 0.25 },
  'letters to change into the mess': { rule: wordByWord(distance), limit: 0.25 },
  'letters in common at the start': { rule: wordByWord(lead), limit: 0.31 },
  'letters in common at the end': { rule: wordByWord(tail), limit: 0.31 },
  'letters in common anywhere': { rule: wordByWord(lettersShared), limit: 0.31 },
  'same first letter': { rule: wordByWord((c, m) => Number(c[0] === m[0])), limit: 0.31 },
  'same last letter': { rule: wordByWord((c, m) => Number(c.at(-1) === m.at(-1))), limit: 0.31 },
  'length gap to the mess word': { rule: wordByWord((c, m) => Math.abs(c.length - m.length)), limit: 0.31 },
  'length of the choice': { rule: (c) => c.join(' ').length, limit: 0.31 },
  'how common its words are': { rule: wordByWord((c) => commonness.get(c) ?? 99), limit: 0.31 },
  'words in a dictionary': { rule: wordByWord((c) => Number(commonness.has(c))), limit: 0.31 },
};

/**
 * How often each word is shown at a place where all four choices agree, over
 * a whole pool: a word list a script can build from the game alone.
 */
function shownCounts(mode: 'sayings-pick' | 'texts-pick'): Map<string, number> {
  const count = new Map<string, number>();
  for (const p of poolOf(PUZZLES, mode)) {
    const cs = [p.answer, ...(p.decoys ?? [])].map(words);
    cs[0].forEach((w, i) => {
      if (cs.every((c) => c[i] === w)) count.set(core(w), (count.get(core(w)) ?? 0) + 1);
    });
  }
  return count;
}

const FROM_THE_GAME: Record<string, { rule: (count: Map<string, number>) => Rule; limit: number }> = {
  'how often its words are shown in the game': { rule: (count) => wordByWord((c) => count.get(c) ?? 0), limit: 0.42 },
  'its words among the 100 the game shows most': {
    rule: (count) => {
      const top = new Set([...count].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([w]) => w));
      return wordByWord((c) => Number(top.has(c)));
    },
    limit: 0.34,
  },
};

/** How often the rule's best choice is the answer, ties shared. */
function hitRate(mode: 'sayings-pick' | 'texts-pick', rule: Rule, direction: 1 | -1): number {
  const pool = poolOf(PUZZLES, mode);
  let hits = 0;
  for (const p of pool) {
    const choices = [p.answer, ...(p.decoys ?? [])].map(words);
    const mess = words(p.mess);
    const scores = choices.map((c) => direction * rule(c, mess, choices));
    const best = Math.max(...scores);
    if (scores[0] === best) hits += 1 / scores.filter((s) => s === best).length;
  }
  return hits / pool.length;
}

describe.each(['sayings-pick', 'texts-pick'] as const)('%s: no rule blind to the sentence beats chance', (mode) => {
  it.each(Object.entries(RULES))('%s', (_name, { rule, limit }) => {
    for (const direction of [1, -1] as const) {
      expect(hitRate(mode, rule, direction)).toBeLessThanOrEqual(limit + 1e-9);
    }
  });

  it.each(Object.entries(FROM_THE_GAME))('%s (counted from the game itself; above chance, pinned)', (_name, { rule, limit }) => {
    const count = shownCounts(mode);
    for (const direction of [1, -1] as const) {
      expect(hitRate(mode, rule(count), direction)).toBeLessThanOrEqual(limit + 1e-9);
    }
  });
});
