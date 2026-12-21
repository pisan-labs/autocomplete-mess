/**
 * The sentences, from data/*.json. They are imported only by the function,
 * never by the page, so no answer ships to the browser (a test checks the
 * built files). How to add one: data/README.md.
 *
 * Each row belongs to one game: its deck (the file) and its `style`, Type it
 * or Pick it. A sentence is never in both, so playing one game gives no
 * head start in the other (owner, 21 December 2026).
 */
import type { Deck, Level, Style } from '../../../src/shared/api';
import sayings from '../../../data/sayings.json';
import texts from '../../../data/texts.json';
import type { Puzzle } from './game';

interface Row {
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

export const PUZZLES: readonly Puzzle[] = [...withDeck(sayings, 'sayings'), ...withDeck(texts, 'texts')];
