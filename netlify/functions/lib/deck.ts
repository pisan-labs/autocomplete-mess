/**
 * A data file's rows as the game's sentences, each with its deck. Kept apart
 * from puzzles.ts, which imports the data, so a file that reads the data its
 * own way (the sign-in Playwright file) can use it too.
 */
import type { Deck, Level, Style } from '../../../src/shared/api';
import type { Puzzle } from './game';

export interface Row {
  id: string;
  style: string;
  level: number;
  answer: string;
  mess: string;
  accept?: string[];
  decoys?: string[];
}

export function withDeck(rows: readonly Row[], deck: Deck): Puzzle[] {
  return rows.map((r) => {
    // A Pick it sentence without its three wrong choices would fail mid-game; fail at load instead.
    if (r.style === 'pick' && (r.decoys?.length ?? 0) < 3) throw new Error(`data: Pick it sentence ${r.id} has no decoys (npm run decoys)`);
    return { ...r, deck, style: r.style as Style, level: r.level as Level };
  });
}
