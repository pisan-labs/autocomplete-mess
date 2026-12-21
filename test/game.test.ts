import { describe, expect, it } from 'vitest';
import {
  poolOf,
  seenAfter,
  applyAnswer,
  changedPositions,
  choicesFor,
  decoysFor,
  deckOf,
  giveUp,
  isRun,
  levelFor,
  newRun,
  pickNext,
  shuffle,
  toView,
  words,
  type Puzzle,
  type Run,
} from '../netlify/functions/lib/game';
import { normalize } from '../netlify/functions/lib/match';

const P = (id: string, level: 1 | 2 | 3, deck: 'sayings' | 'texts' = 'sayings', style: 'type' | 'pick' = 'type'): Puzzle => ({
  id,
  deck,
  style,
  level,
  answer: 'A bird in the hand is worth two in the bush',
  mess: 'A bard on the band if worry tow in the brush',
});
const pool = [P('a1', 1), P('a2', 1), P('b1', 2), P('c1', 3), P('t1', 1, 'texts'), P('k1', 1, 'sayings', 'pick')];
const first = () => 0;
const last = () => 0.999;
const now = new Date('2026-12-21T12:00:00Z');

describe('levels', () => {
  it('rises with the streak at 5 and 12', () => {
    expect([0, 4, 5, 11, 12, 40].map(levelFor)).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe('pickNext', () => {
  const sayings = poolOf(pool, 'sayings-type');

  it('keeps to the deck asked for', () => {
    expect(deckOf(pool, 'texts').map((p) => p.id)).toEqual(['t1']);
  });

  it('keeps each game to its own sentences: Type it and Pick it never share one', () => {
    expect(poolOf(pool, 'sayings-type').map((p) => p.id)).toEqual(['a1', 'a2', 'b1', 'c1']);
    expect(poolOf(pool, 'sayings-pick').map((p) => p.id)).toEqual(['k1']);
    expect(poolOf(pool, 'texts-pick')).toEqual([]);
  });

  it('prefers sentences the player was not shown in earlier games, while any are left', () => {
    expect(pickNext(sayings, [], 0, first, ['a1'])?.id).toBe('a2');
    // Level 1 all shown before: an unshown sentence of another level beats a repeat.
    expect(pickNext(sayings, [], 0, first, ['a1', 'a2'])?.id).toBe('b1');
    // Everything shown before: repeats are allowed again, never within the run.
    expect(pickNext(sayings, ['a1'], 0, first, ['a1', 'a2', 'b1', 'c1'])?.id).toBe('a2');
  });

  it('picks from the level the streak calls for', () => {
    expect(pickNext(sayings, [], 0, first)?.id).toBe('a1');
    expect(pickNext(sayings, [], 0, last)?.id).toBe('a2');
    expect(pickNext(sayings, [], 6, first)?.id).toBe('b1');
    expect(pickNext(sayings, [], 20, first)?.id).toBe('c1');
  });

  it('never repeats a sentence in a run', () => {
    expect(pickNext(sayings, ['a1'], 0, first)?.id).toBe('a2');
  });

  it('falls back to the nearest level, the harder one on a tie', () => {
    // Streak 6 wants level 2; with b1 seen, levels 1 and 3 are equally near.
    expect(pickNext(sayings, ['b1'], 6, first)?.id).toBe('c1');
    expect(pickNext(sayings, ['b1', 'c1'], 6, first)?.id).toBe('a1');
  });

  it('answers null when every sentence has been seen', () => {
    expect(pickNext(sayings, ['a1', 'a2', 'b1', 'c1'], 3, first)).toBeNull();
  });
});

describe('the record of sentences shown', () => {
  it('adds a run’s sentences without repeats', () => {
    expect(seenAfter(['a', 'b'], ['b', 'c'], 10)).toEqual(['a', 'b', 'c']);
  });

  it('starts a new cycle from this run’s once the whole pool has been shown', () => {
    expect(seenAfter(['a', 'b', 'c'], ['d', 'd'], 4)).toEqual(['d']);
  });
});

describe('shuffle', () => {
  it('returns the same items, not the same array', () => {
    const items = [1, 2, 3, 4, 5];
    const out = shuffle(items, Math.random);
    expect(out).not.toBe(items);
    expect([...out].sort()).toEqual(items);
  });
});

describe('Pick it choices', () => {
  const changedIn = (choice: string, p: Puzzle) => {
    const a = words(p.answer);
    return words(choice).filter((w, i) => normalize(w) !== normalize(a[i])).length;
  };

  it('finds where the mess differs', () => {
    expect(changedPositions(P('x', 1))).toEqual([1, 2, 4, 5, 6, 7, 10]);
  });

  for (const level of [1, 2, 3] as const) {
    it(`level ${level}: three distinct near-misses, none of them the answer`, () => {
      const p = P('x', level);
      for (let seed = 0; seed < 25; seed++) {
        let s = seed;
        const rng = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
        const decoys = decoysFor(p, rng);
        expect(decoys).toHaveLength(3);
        expect(new Set(decoys.map(normalize)).size).toBe(3);
        expect(decoys.map(normalize)).not.toContain(normalize(p.answer));
        const counts = decoys.map((d) => changedIn(d, p)).sort();
        expect(counts).toEqual(level === 1 ? [2, 2, 2] : level === 2 ? [1, 1, 2] : [1, 1, 1]);
      }
    });
  }

  it('still finds three when a sentence has only three changed words', () => {
    const p: Puzzle = { id: 'p', deck: 'sayings', style: 'pick', level: 1, answer: 'Practice makes perfect', mess: 'Practical males prefect' };
    const decoys = decoysFor(p, first);
    expect(new Set(decoys).size).toBe(3);
    expect(decoys).not.toContain(p.answer);
  });

  it('uses hand-written decoys when there are enough', () => {
    const p = { ...P('x', 2), decoys: ['one', 'two', 'three', 'four'] };
    expect(decoysFor(p, first).every((d) => p.decoys.includes(d))).toBe(true);
  });

  it('puts the answer among four', () => {
    const c = choicesFor(P('x', 2), Math.random);
    expect(c).toHaveLength(4);
    expect(c).toContain(P('x', 2).answer);
  });

  it('shows choices in the view only for Pick it', () => {
    expect(toView(P('x', 1), null)).toEqual({ id: 'x', mess: P('x', 1).mess, words: 11, level: 1 });
    expect(toView(P('x', 1), ['a', 'b', 'c', 'd']).choices).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('a run', () => {
  const sayings = deckOf(pool, 'sayings');
  const typeRun = () => newRun('r1', 'sayings-type', now, sayings[0], first);
  const nextOf = (r: Run) => pickNext(sayings, r.seen, r.streak, first);
  const typed = (text: string) => ({ kind: 'text' as const, text });

  it('starts at streak 0 with the first sentence seen', () => {
    const r = typeRun();
    expect(r).toMatchObject({ status: 'playing', streak: 0, current: 'a1', seen: ['a1'], choices: null, submitted: false });
    expect(isRun(r)).toBe(true);
    expect(isRun({ ...r, v: 2 })).toBe(false);
    expect(isRun(null)).toBe(false);
  });

  it('a correct answer adds one and moves on', () => {
    const s = applyAnswer(typeRun(), sayings[0], typed(sayings[0].answer), now, nextOf, first);
    expect(s.response).toMatchObject({ result: 'correct', streak: 1, answer: sayings[0].answer });
    expect(s.run).toMatchObject({ streak: 1, current: 'a2', seen: ['a1', 'a2'], closeUsed: false });
  });

  it('a close guess keeps the streak and uses the retry; a second slip ends it', () => {
    const slip = typed(`${sayings[0].answer}x`);
    const s1 = applyAnswer(typeRun(), sayings[0], slip, now, nextOf, first);
    expect(s1.response).toEqual({ result: 'close', streak: 0 });
    expect(s1.run.closeUsed).toBe(true);
    const s2 = applyAnswer(s1.run, sayings[0], slip, now, nextOf, first);
    expect(s2.response.result).toBe('wrong');
    expect(s2.run).toMatchObject({ status: 'over', current: null, endedAt: now.toISOString(), perfect: false });
  });

  it('a wrong answer ends the run and reveals the sentence', () => {
    const s = applyAnswer(typeRun(), sayings[0], typed('nope'), now, nextOf, first);
    expect(s.response).toEqual({ result: 'wrong', streak: 0, answer: sayings[0].answer, mess: sayings[0].mess });
  });

  it('solving the last sentence ends the run as perfect', () => {
    const s = applyAnswer(typeRun(), sayings[0], typed(sayings[0].answer), now, () => null, first);
    expect(s.response).toMatchObject({ result: 'correct', next: null });
    expect(s.run).toMatchObject({ status: 'over', perfect: true, streak: 1 });
  });

  it('Pick it: the right index wins, any other loses, and new choices come with the next', () => {
    const r = newRun('r2', 'sayings-pick', now, sayings[0], first);
    expect(r.choices).toHaveLength(4);
    const right = r.choices!.indexOf(sayings[0].answer);
    const win = applyAnswer(r, sayings[0], { kind: 'choice', index: right }, now, nextOf, first);
    expect(win.response.result).toBe('correct');
    expect(win.run.choices).toHaveLength(4);
    if (win.response.result === 'correct') expect(win.response.next?.choices).toEqual(win.run.choices);
    const lose = applyAnswer(r, sayings[0], { kind: 'choice', index: (right + 1) % 4 }, now, nextOf, first);
    expect(lose.response.result).toBe('wrong');
  });

  it('giving up ends the run', () => {
    expect(giveUp(typeRun(), sayings[0], now).run.status).toBe('over');
  });
});
