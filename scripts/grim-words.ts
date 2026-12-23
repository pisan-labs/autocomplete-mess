/**
 * Words Pick it's wrong choices leave out: their everyday meaning is death,
 * killing, hurting someone, or a weapon (owner's default of 23 December 2026,
 * HintWise decisions: the game is offered as a class warm-up, and the
 * generator had made "Can you die grandma to her appointment"). Slurs and
 * other offensive words are left out already (blocklist.ts, isOffensiveName).
 * Words with an everyday harmless meaning stay: fire, shot, cut, sick, beat,
 * hurt ("my back hurts").
 * The answers and the hand-written messes are not filtered by this list.
 */
export const GRIM_WORDS: ReadonlySet<string> = new Set([
  ...['die', 'dies', 'died', 'dying', 'dead', 'deadly', 'death', 'deaths'],
  ...['kill', 'kills', 'killed', 'killer', 'killers', 'killing', 'murder', 'murders', 'murdered', 'murderer'],
  ...['grave', 'graves', 'bury', 'buries', 'buried', 'burial', 'coffin', 'corpse', 'funeral', 'suicide', 'hanged'],
  ...['blood', 'bloody', 'bleed', 'bleeds', 'bleeding'],
  ...['bullet', 'bullets', 'gun', 'guns', 'shoot', 'shoots', 'shooting', 'stab', 'stabs', 'stabbed', 'knife', 'knives'],
  ...['bomb', 'bombs', 'bombed', 'weapon', 'weapons', 'war', 'wars'],
  ...['rape', 'raped', 'torture', 'tortured', 'assault', 'slaughter', 'massacre', 'strangle', 'strangled', 'drown', 'drowned', 'poison', 'poisoned'],
  ...['hit', 'hits', 'punch', 'punched', 'slap', 'slapped', 'fight', 'fights'],
]);

/** Whether a word, in any case, is on the list. */
export const isGrimWord = (word: string): boolean => GRIM_WORDS.has(word.toLowerCase());
