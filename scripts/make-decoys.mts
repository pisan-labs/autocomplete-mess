/**
 * Writes the three wrong choices of every Pick it sentence into data/*.json
 * (`decoys`). Run after adding Pick it sentences:
 *
 *   npm run decoys          fills the rows that have none
 *   npm run decoys -- --all makes them again for every row
 *
 * How they are made, so that no count picks the answer (review of main, AM.1):
 *
 * - Two of the changed words are chosen, preferring right words that are not
 *   common in the game's own text (a common one, like "the", has few equally
 *   common words near its mess word). For each, one other real word is found
 *   (a common English word from SCOWL, wordlist-english) that is as far from
 *   the mess's word as the right word is, by the same measures: letters to
 *   change, letters in common at the start and at the end, and, where it can,
 *   length and how common the word is, by SCOWL's levels and by how often it
 *   is in the game's answers.
 * - The four choices are the four ways to fill those two places: right and
 *   right (the answer), other and right, right and other, other and other.
 *   Every other word is the answer's.
 *
 * So each choice shares the same number of words with the mess, each word
 * shown at those two places is in exactly two choices, and the two words
 * at a place stand in the same relation to the mess's word. test/data.test.ts
 * checks that shape on every row, and that rules which know nothing about
 * the sentence find the answer no more often than chance.
 *
 * Words whose everyday meaning is death, killing, hurting someone or a weapon
 * are never chosen (scripts/grim-words.ts; owner's default, 23 December 2026).
 *
 * The choice of places and words is seeded by the sentence's id, so running
 * this again gives the same choices, and a player who meets a sentence twice
 * sees the same four (in a new order).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isOffensiveName } from '../netlify/functions/lib/blocklist';
import { distance, normalize } from '../netlify/functions/lib/match';
import { isGrimWord } from './grim-words';

const require = createRequire(import.meta.url);
const FILES = ['data/sayings.json', 'data/texts.json'];
/** SCOWL's levels of common words: 10 the most common, 35 still everyday. */
const TIERS = [10, 20, 35] as const;

interface Row {
  id: string;
  style: string;
  level: number;
  answer: string;
  accept?: string[];
  mess: string;
  decoys?: string[];
}

/** Every SCOWL level, to tell how common a right word is; 0 the most common. */
const LEVELS = [10, 20, 35, 40, 50, 55, 60, 70] as const;
const levelOf = new Map<string, number>();
LEVELS.forEach((t, rank) => {
  for (const w of require(`wordlist-english/english-words-${t}.json`) as string[]) if (!levelOf.has(w)) levelOf.set(w, rank);
});
/** Words rarer than every level count as one level past the last. */
const levelRank = (w: string) => levelOf.get(w) ?? LEVELS.length;
const tierOf = new Map<string, number>();
for (const t of TIERS) {
  for (const w of require(`wordlist-english/english-words-${t}.json`) as string[]) {
    if (/^[a-z]+$/.test(w) && !tierOf.has(w) && !isOffensiveName(w)) tierOf.set(w, t);
  }
}
const byLength = new Map<number, string[]>();
for (const w of tierOf.keys()) {
  const list = byLength.get(w.length) ?? [];
  list.push(w);
  byLength.set(w.length, list);
}

/** A repeatable generator for one sentence: mulberry32, seeded by FNV-1a of the id. */
function seeded(id: string): () => number {
  let h = 0x811c9dc5;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  let s = h;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ENDINGS = ['s', 'es', 'd', 'ed', 'ing', 'er', 'ly', 'n', 't', 'y'];
const TOKEN = /^([^A-Za-z]*)([A-Za-z]+)([^A-Za-z]*)$/;
const lead = (a: string, b: string) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};
const tail = (a: string, b: string) => lead([...a].reverse().join(''), [...b].reverse().join(''));

/** The other word's case and punctuation follow the right word's. */
function dressed(token: string, word: string): string {
  const [, before, core, after] = TOKEN.exec(token)!;
  const cased = core.length > 1 && core === core.toUpperCase() ? word.toUpperCase() : /^[A-Z]/.test(core) ? word[0].toUpperCase() + word.slice(1) : word;
  return `${before}${cased}${after}`;
}

/**
 * How often each word is in the game's answers, both decks: the commonness a
 * script could count from the game's own text (review, AM.28). Filled in main().
 */
const textCount = new Map<string, number>();
/** Counts in rough bands: 0 (in no other answer), 1 (up to 2), 2 (up to 6), 3 (up to 20), 4 (more). */
const band = (n: number) => (n <= 0 ? 0 : n <= 2 ? 1 : n <= 6 ? 2 : n <= 20 ? 3 : 4);

interface Place {
  index: number;
  /** How common the right word is in the game's own text (band); a common one is hard to match, so a place with a rarer one is chosen first. */
  common: number;
  /** How far the best other word is from matching the right word's relation with the mess's word; 0 is a full match. */
  cost: number;
  /** Of the best other word: how many measures it misses in the direction most words near the mess's word do. */
  lean: number;
  /** Other words, the best first. */
  others: string[];
}

/**
 * Other words for the right word `r` where the mess has `m`. Every one is as
 * many letters from `m` as `r` is. Each of these that differs from `r`'s adds
 * to the cost: the letters in common with `m` at the start, and at the end;
 * the length; how common the word is (by SCOWL level); whether it starts and
 * ends with the same letters as `m`.
 */
function place(index: number, r: string, m: string, rng: () => number): Place | null {
  const d = distance(r, m);
  const pre = lead(r, m);
  const suf = tail(r, m);
  const rank = levelRank(r);
  // The right word's count in the other answers (this one is not shown at an unchanged place).
  const rBand = band((textCount.get(r) ?? 1) - 1);
  const pool: string[] = [];
  for (let len = m.length - d; len <= m.length + d; len++) pool.push(...(byLength.get(len) ?? []));
  const costed = pool
    .filter(
      (w) =>
        w !== r &&
        w !== m &&
        // Not the same word with an ending added or dropped ("save", "saves", "can", "cant").
        !ENDINGS.some((e) => w === r + e || r === w + e) &&
        (r.length < 2 || w.length >= 2) &&
        distance(w, m, d) === d,
    )
    .map((w) => ({
      w,
      cost:
        2 * Number(lead(w, m) !== pre) +
        2 * Number(tail(w, m) !== suf) +
        // Rarer or longer than the right word costs more than commoner or shorter: those are
        // the ways the words near a mess's word lean, and the pool must not lean with them.
        (w.length > r.length ? 2 : w.length < r.length ? 1 : 0) +
        3 * Math.max(0, levelRank(w) - rank) +
        Math.max(0, rank - levelRank(w)) +
        Number((w[0] === m[0]) !== (r[0] === m[0]) || (w.at(-1) === m.at(-1)) !== (r.at(-1) === m.at(-1))) +
        // As common in the game's own text as the right word; rarer costs more than commoner, as with levels.
        TEXT_WEIGHT * Math.max(0, rBand - band(textCount.get(w) ?? 0)) +
        Math.max(0, band(textCount.get(w) ?? 0) - rBand),
      // Where a measure cannot match, lean the way that evens out over the whole pool: the
      // words near a mess's word tend to be rarer and longer than the right word, and to
      // share less of its start, so an other word that is not is preferred.
      lean:
        Number(levelRank(w) > rank) +
        Number(w.length > r.length) +
        Number(lead(w, m) < pre) +
        Number(tail(w, m) > suf) +
        Number(w[0] !== m[0] && r[0] === m[0]),
      k: rng(),
    }))
    // Grim words go after every word has drawn its number, so leaving them out changes no other sentence's choices.
    .filter((c) => !isGrimWord(c.w))
    .sort((x, y) => x.cost - y.cost || x.lean - y.lean || x.k - y.k);
  return costed.length ? { index, common: rBand, cost: costed[0].cost, lean: costed[0].lean, others: costed.map((c) => c.w) } : null;
}

function decoysOf(row: Row): { decoys: string[]; cost: number[] } | null {
  const rng = seeded(row.id);
  const a = row.answer.trim().split(/\s+/);
  const m = row.mess.trim().split(/\s+/);
  const places: Place[] = [];
  for (let i = 0; i < a.length; i++) {
    const ta = TOKEN.exec(a[i]);
    const tm = TOKEN.exec(m[i] ?? '');
    if (!ta || !tm) continue;
    const r = ta[2].toLowerCase();
    const w = tm[2].toLowerCase();
    if (r === w) continue;
    const p = place(i, r, w, rng);
    if (p) places.push(p);
  }
  const rank = (p: Place) => p.cost + COMMON_WEIGHT * p.common;
  const order = places.map((p) => ({ p, k: rng() })).sort((x, y) => rank(x.p) - rank(y.p) || x.p.lean - y.p.lean || x.k - y.k).map((x) => x.p);
  if (order.length < 2) return null;
  const right = new Set([row.answer, ...(row.accept ?? [])].map(normalize));
  // The first two places, then each pair after, until the four choices are four different sentences.
  for (let x = 0; x < order.length; x++) {
    for (let y = x + 1; y < order.length; y++) {
      const [p, q] = [order[x], order[y]].sort((u, v) => u.index - v.index);
      for (const op of p.others.slice(0, 5)) {
        for (const oq of q.others.slice(0, 5)) {
          const fill = (useP: boolean, useQ: boolean) =>
            a.map((t, i) => (i === p.index && useP ? dressed(t, op) : i === q.index && useQ ? dressed(t, oq) : t)).join(' ');
          const decoys = [fill(true, false), fill(false, true), fill(true, true)];
          const norms = decoys.map(normalize);
          if (new Set(norms).size === 3 && norms.every((n) => !right.has(n))) {
            return { decoys, cost: [p.cost, q.cost] };
          }
        }
      }
    }
  }
  return null;
}

/**
 * How much a common right word counts against its place, and how much an
 * other word rarer in the game's text than the right word costs, per band.
 * Measured (review round 2, AM.28): heavier weights lower the commonness
 * rules a little more but push "same first letter" past test/pick-fair.test.ts's
 * limit; these keep every rule there under it.
 */
const COMMON_WEIGHT = 3;
const TEXT_WEIGHT = 4;

function main(): void {
  const all = process.argv.includes('--all');
  for (const file of FILES) {
    for (const row of JSON.parse(readFileSync(file, 'utf8')) as Row[]) {
      for (const t of row.answer.trim().split(/\s+/)) {
        const m = TOKEN.exec(t);
        if (m) textCount.set(m[2].toLowerCase(), (textCount.get(m[2].toLowerCase()) ?? 0) + 1);
      }
    }
  }
  const used = new Map<number, number>();
  const missing: string[] = [];
  for (const file of FILES) {
    const rows = JSON.parse(readFileSync(file, 'utf8')) as Row[];
    for (const row of rows) {
      if (row.style !== 'pick') {
        delete row.decoys;
        continue;
      }
      if (row.decoys && !all) continue;
      const made = decoysOf(row);
      if (!made) {
        // Hand-written ones stay (data/README.md says how to write them).
        if (!row.decoys) missing.push(row.id);
        continue;
      }
      row.decoys = made.decoys;
      for (const c of made.cost) used.set(c, (used.get(c) ?? 0) + 1);
    }
    writeFileSync(file, `[\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`);
  }
  console.log(`Places by cost (0: the other word matches on every measure): ${[...used].sort((x, y) => x[0] - y[0]).map(([s, n]) => `${s}: ${n}`).join(', ') || 'none made'}`);
  if (missing.length) {
    console.log(`No wrong choices could be made for: ${missing.join(', ')}. Change the mess, or write "decoys" by hand.`);
    process.exitCode = 1;
  }
}

main();
