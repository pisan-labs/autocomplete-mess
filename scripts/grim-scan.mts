/**
 * Finds words in the decoy generator's pool (SCOWL 10, 20 and 35; lower-case
 * letters; not offensive by blocklist.ts) that look like forms of a word on
 * the grim list but are not on it, so they can be named or left as harmless
 * (scripts/grim-words.ts). Run it after adding words to the list:
 *
 *   npx tsx scripts/grim-scan.mts
 *
 * It prints each "form<-word" pair. Its rule is rough on purpose ("did<-die",
 * "ward<-war"): a person decides; the list names what goes. Compounds
 * ("gunshot", "graveyard") are not found by it; search the pool for a word's
 * stem by hand.
 */
import { createRequire } from 'node:module';
import { isOffensiveName } from '../netlify/functions/lib/blocklist';
import { GRIM_WORDS } from './grim-words';

const require = createRequire(import.meta.url);
const pool = new Set<string>();
for (const t of [10, 20, 35]) {
  for (const w of require(`wordlist-english/english-words-${t}.json`) as string[]) if (/^[a-z]+$/.test(w) && !isOffensiveName(w)) pool.add(w);
}
const ENDINGS = ['s', 'es', 'd', 'ed', 'ing', 'er', 'ers', 'ings', 'ly', 'y', 'ier', 'iest', 'est', 'ous', 'al', 'ist', 'ists', 'ry'];
const found = new Map<string, string>();
for (const word of GRIM_WORDS) {
  const stems = new Set([word, word.replace(/e$/, ''), word.replace(/y$/, 'i'), word + word.at(-1)]);
  for (const stem of stems) {
    for (const end of ENDINGS) {
      const w = stem + end;
      if (pool.has(w) && !GRIM_WORDS.has(w)) found.set(w, word);
    }
  }
}
console.log(
  [...found]
    .sort()
    .map(([w, from]) => `${w}<-${from}`)
    .join(' ') || 'nothing found',
);
