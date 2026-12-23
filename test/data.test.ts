import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isOffensiveName } from '../netlify/functions/lib/blocklist';
import { changedPositions, LEVEL_2_FROM, LEVEL_3_FROM, words, type Puzzle } from '../netlify/functions/lib/game';
import { MAX_GUESS_CHARS } from '../netlify/functions/lib/handler';
import { distance, judge, normalize } from '../netlify/functions/lib/match';
import { PUZZLES, withDeck } from '../netlify/functions/lib/puzzles';
import { isGrimWord } from '../scripts/grim-words';

const core = (token: string) => token.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');

/**
 * The shape scripts/make-decoys.mts gives Pick it's wrong choices (review of
 * main, AM.1), or what is wrong with it: three different sentences, none
 * that counts as right, that differ from the answer at exactly two places;
 * at each, one other word, as many letters from the mess's word as the right
 * word is; and the three are other+right, right+other and other+other.
 */
function pickShapeProblem(p: Puzzle): string | null {
  const decoys = p.decoys ?? [];
  if (decoys.length !== 3) return 'needs exactly three decoys';
  const right = [p.answer, ...(p.accept ?? [])].map(normalize);
  if (new Set(decoys.map(normalize)).size !== 3 || decoys.some((d) => right.includes(normalize(d)))) return 'decoys must differ from each other and from every right wording';
  const a = words(p.answer);
  const m = words(p.mess);
  const ds = decoys.map(words);
  if (ds.some((d) => d.length !== a.length)) return 'a decoy has a different number of words';
  const places = a.map((_, i) => i).filter((i) => ds.some((d) => d[i] !== a[i]));
  if (places.length !== 2) return `decoys differ from the answer at ${places.length} places, not 2`;
  const [x, y] = places;
  const other = (i: number) => ds.find((d) => d[i] !== a[i])![i];
  const pattern = ds.map((d) => `${d[x] === a[x] ? 'R' : 'O'}${d[y] === a[y] ? 'R' : 'O'}`).sort().join(',');
  if (pattern !== 'OO,OR,RO') return `decoys are ${pattern}, not OR, RO and OO`;
  for (const i of places) {
    if (ds.some((d) => d[i] !== a[i] && d[i] !== other(i))) return `more than one other word at place ${i + 1}`;
    const [r, o, w] = [core(a[i]), core(other(i)), core(m[i])];
    if (r === w) return `place ${i + 1} is a word the mess did not change`;
    if (o === w) return `the other word at place ${i + 1} is the mess's own word`;
    if (distance(o, w) !== distance(r, w)) return `the other word at place ${i + 1} is ${distance(o, w)} letters from the mess's word; the right one is ${distance(r, w)}`;
  }
  return null;
}

// The rules every sentence follows (data/README.md). A new sentence that
// breaks one fails here, with its id in the message.
describe.each(['sayings', 'texts'] as const)('the %s deck', (deck) => {
  const rows = PUZZLES.filter((p) => p.deck === deck);
  const prefix = deck === 'sayings' ? 's' : 't';

  it('has unique ids with the deck’s letter', () => {
    const ids = rows.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toMatch(new RegExp(`^${prefix}\\d{3,}$`));
  });

  it('has unique answers, and no mess that is another sentence’s answer', () => {
    const answers = rows.map((p) => normalize(p.answer));
    expect(new Set(answers).size).toBe(answers.length);
    for (const p of rows) expect(answers, p.id).not.toContain(normalize(p.mess));
  });

  it('gives every sentence to one game: Type it or Pick it', () => {
    for (const p of rows) expect(['type', 'pick'], p.id).toContain(p.style);
  });

  // The owner, 21 December 2026: "Much bigger set of sentences so restarting
  // the game does not give you advantage". At least 400 in each game, and
  // plenty at every level, so long streaks and many restarts stay fresh.
  it.each(['type', 'pick'] as const)('has at least 400 sentences for %s, with plenty at each level', (style) => {
    const pool = rows.filter((p) => p.style === style);
    const count = (level: number) => pool.filter((p) => p.level === level).length;
    expect(pool.length).toBeGreaterThanOrEqual(400);
    expect(count(1)).toBeGreaterThanOrEqual(Math.max(LEVEL_2_FROM, 100));
    expect(count(2)).toBeGreaterThanOrEqual(Math.max(LEVEL_3_FROM - LEVEL_2_FROM, 100));
    expect(count(3)).toBeGreaterThanOrEqual(60);
  });

  it.each(rows.map((p) => [p.id, p] as const))('%s follows the rules', (_id, p) => {
    expect([1, 2, 3]).toContain(p.level);
    // Word for word: autocorrect swaps words, so the counts match and "N words" is honest.
    expect(words(p.mess).length).toBe(words(p.answer).length);
    // "Most of the words": more than half, and at least three.
    const changed = changedPositions(p).length;
    expect(changed).toBeGreaterThanOrEqual(3);
    expect(changed / words(p.answer).length).toBeGreaterThan(0.5);
    expect([...p.answer].length).toBeLessThanOrEqual(MAX_GUESS_CHARS);
    // The answer passes and the mess, as it stands, fails.
    expect(judge(p.answer, p, true)).toBe('correct');
    expect(judge(p.mess, p, true)).toBe('wrong');
    for (const alt of p.accept ?? []) {
      expect(normalize(alt)).not.toBe(normalize(p.answer));
      expect(judge(alt, p, true)).toBe('correct');
    }
    // Nothing on screen that the word filter calls offensive.
    for (const w of words(`${p.mess} ${p.answer} ${(p.decoys ?? []).join(' ')}`)) expect(isOffensiveName(w), `${p.id}: ${w}`).toBe(false);
    // No wrong word in a wrong choice means death, killing, hurting someone or a weapon (owner's default, 23 December 2026).
    const bare = (w: string) => w.replace(/[^A-Za-z]/g, '').toLowerCase();
    const right = words(p.answer).map(bare);
    for (const d of p.decoys ?? []) {
      words(d).forEach((w, i) => {
        if (bare(w) !== right[i]) expect(isGrimWord(bare(w)), `${p.id}: ${d}`).toBe(false);
      });
    }
    if (p.style === 'pick') expect(pickShapeProblem(p), p.id).toBeNull();
    else expect(p.decoys, `${p.id}: only Pick it has wrong choices`).toBeUndefined();
  });
});

describe('answers stay on the server', () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const path = join(dir, f);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  }

  it('no browser code imports the sentences', () => {
    for (const file of files('src')) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/data\/(sayings|texts)|lib\/puzzles/);
    }
  });
});

describe('loading the sentences', () => {
  it('refuses a Pick it row without its three wrong choices, so no game starts with fewer than four', () => {
    const row = { id: 's999', style: 'pick', level: 1, answer: 'Spill the beans', mess: 'Spell thy bears' };
    expect(() => withDeck([row], 'sayings')).toThrow(/s999 has no decoys/);
    expect(withDeck([{ ...row, style: 'type' }], 'sayings')[0]).toMatchObject({ id: 's999', deck: 'sayings' });
  });
});
