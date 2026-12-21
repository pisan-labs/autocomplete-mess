/**
 * A small word filter for nicknames on the public leaderboard. It runs on the
 * server only, so the list is not shipped to every visitor's browser.
 *
 * It is a first line, not moderation: the owner removes anything it misses
 * (DEPLOY.md, "Removing a name"). Two lists, to keep false alarms down:
 * - FRAGMENTS are refused anywhere in a name: they have no innocent use
 *   inside other words;
 * - WORDS are refused only as a whole word, because they hide inside
 *   innocent ones (Dickens, peacock, Hancock, spicy, Scunthorpe-style).
 * Letters are folded first: digits and symbols used as letters
 * (0→o, 1→i, 3→e, 4→a, 5→s, 7→t, @→a, $→s), repeated letters squeezed.
 */

const FRAGMENTS = [
  'fuck', 'shit', 'cunt', 'nigg', 'faggot', 'bitch', 'whore', 'slut', 'pussy', 'porn',
  'retard', 'hitler', 'nazi', 'molest', 'paedo', 'pedophil', 'wanker', 'twat',
  'dildo', 'cumshot', 'blowjob', 'handjob', 'penis', 'vagina', 'boob', 'tranny', 'kkk',
  'jizz', 'bastard', 'asshole', 'arsehole', 'motherf',
];

const WORDS = [
  'ass', 'arse', 'dick', 'cock', 'cum', 'tit', 'tits', 'fag', 'fags', 'rape', 'spic', 'chink',
  'kike', 'gook', 'coon', 'sex', 'sexy', 'nude', 'hoe', 'hoes', 'damn', 'crap', 'piss',
  // Whole words only: 'anal' is in analyst and canal, 'pedo' in torpedo,
  // 'fuk' in Fukuoka, 'wank' in swank, 'niga' and 'heil' in names.
  'anal', 'pedo', 'fuk', 'wank', 'niga', 'heil',
  // 'rapist' is in therapist.
  'rapist',
];

/**
 * Names that would pass for the people running the game. Whole words
 * ("Mod", "Site Owner", "SiteOwner"); some also inside a name
 * ("HintWiseOfficial"), or at its start or end ("TheAdmin", "Admin1"),
 * where they cannot be part of an innocent word ("Badminton", "Modest").
 */
const RESERVED = ['admin', 'administrator', 'moderator', 'mod', 'hintwise', 'owner', 'support', 'staff', 'official'];
const RESERVED_ANYWHERE = ['hintwise', 'administrator', 'moderator', 'official'];
const RESERVED_AT_EDGES = ['admin'];

/** Cyrillic and Greek letters that look like Latin ones, so an all-Cyrillic "Аdміn" is read as "admin". */
const LOOKALIKE: Readonly<Record<string, string>> = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x',
  і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ӏ: 'l', һ: 'h', ԛ: 'q', ԝ: 'w',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', μ: 'm', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w',
};

const LEET: Readonly<Record<string, string>> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'i' };

function fold(text: string): string {
  return [...text.normalize('NFKD').toLowerCase()]
    .map((c) => LEET[c] ?? c)
    .join('')
    .replace(/\p{M}/gu, '');
}

/** Squeezes runs of a letter ("fuuuck" → "fuck"). */
function squeeze(text: string): string {
  return text.replace(/(\p{L})\1+/gu, '$1');
}

function check(name: string, lists: { fragments: readonly string[]; words: readonly string[] }): boolean {
  const folded = fold(name);
  const joined = folded.replace(/[^\p{L}]/gu, '');
  const words = folded.split(/[^\p{L}]+/u).filter(Boolean);
  if ([joined, squeeze(joined)].some((c) => lists.fragments.some((f) => c.includes(f)) || lists.words.includes(c))) return true;
  return words.some((w) => lists.words.includes(w) || lists.words.includes(squeeze(w)));
}

/** Offensive: swearing and slurs, however spelled. */
export function isOffensiveName(name: string): boolean {
  return check(name, { fragments: FRAGMENTS, words: WORDS });
}

/** A name that passes for the people running the game (RESERVED), however spelled. */
function passesForStaff(name: string): boolean {
  // Digits once as letters ("M0d"), once dropped ("Mod1").
  for (const form of [name, name.replace(/\p{N}+/gu, ' ')]) {
    const parts = form.split(/[^\p{L}\p{N}]+|(?<=\p{Ll})(?=\p{Lu})/u).filter(Boolean);
    const look = (t: string) => [...fold(t)].map((c) => LOOKALIKE[c] ?? c).join('');
    const joined = look(form).replace(/[^\p{L}]/gu, '');
    const words = parts.map((p) => look(p).replace(/[^\p{L}]/gu, '')).filter(Boolean);
    if ([joined, ...words].some((w) => RESERVED.includes(w) || RESERVED.includes(squeeze(w)))) return true;
    if (RESERVED_ANYWHERE.some((r) => joined.includes(r) || squeeze(joined).includes(r))) return true;
    if (RESERVED_AT_EDGES.some((r) => joined.startsWith(r) || joined.endsWith(r))) return true;
  }
  return false;
}

/** What the board refuses: anything offensive, or a name that passes for the people running it. */
export function isBlockedName(name: string): boolean {
  return isOffensiveName(name) || passesForStaff(name);
}
