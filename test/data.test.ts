import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isOffensiveName } from '../netlify/functions/lib/blocklist';
import { changedPositions, decoysFor, LEVEL_2_FROM, LEVEL_3_FROM, words } from '../netlify/functions/lib/game';
import { MAX_GUESS_CHARS } from '../netlify/functions/lib/handler';
import { judge, normalize } from '../netlify/functions/lib/match';
import { PUZZLES } from '../netlify/functions/lib/puzzles';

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
    // Pick it always has three distinct wrong choices.
    expect(new Set(decoysFor(p, Math.random).map(normalize)).size).toBe(3);
    // Nothing on screen that the word filter calls offensive.
    for (const w of words(`${p.mess} ${p.answer}`)) expect(isOffensiveName(w), `${p.id}: ${w}`).toBe(false);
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
