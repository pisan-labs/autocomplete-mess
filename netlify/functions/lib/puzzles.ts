/**
 * The sentences, from data/*.json. They are imported only by the function,
 * never by the page, so no answer ships to the browser (a test checks the
 * built files). How to add one: data/README.md.
 */
import type { Deck, Level } from '../../../src/shared/api';
import sayings from '../../../data/sayings.json';
import texts from '../../../data/texts.json';
import type { Puzzle } from './game';

interface Row {
  id: string;
  level: number;
  answer: string;
  mess: string;
  accept?: string[];
  decoys?: string[];
}

function withDeck(rows: readonly Row[], deck: Deck): Puzzle[] {
  return rows.map((r) => ({ ...r, deck, level: r.level as Level }));
}

export const PUZZLES: readonly Puzzle[] = [...withDeck(sayings, 'sayings'), ...withDeck(texts, 'texts')];
