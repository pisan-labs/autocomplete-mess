/**
 * The sentences, from data/*.json. They are imported only by the function,
 * never by the page, so no answer ships to the browser (a test checks the
 * built files). How to add one: data/README.md.
 *
 * Each row belongs to one game: its deck (the file) and its `style`, Type it
 * or Pick it. A sentence is never in both, so playing one game gives no
 * head start in the other (owner, 21 December 2026).
 */
import sayings from '../../../data/sayings.json';
import texts from '../../../data/texts.json';
import type { Puzzle } from './game';
import { withDeck } from './deck';

export { withDeck };

export const PUZZLES: readonly Puzzle[] = [...withDeck(sayings, 'sayings'), ...withDeck(texts, 'texts')];
