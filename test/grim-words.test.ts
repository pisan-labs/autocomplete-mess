/**
 * The list Pick it's wrong choices leave out (scripts/grim-words.ts). The
 * data test can only agree with the list; this holds the list itself: the
 * forms a person would expect on it, and near words that must stay (review
 * of #8, AM.82, AM.83).
 */
import { describe, expect, it } from 'vitest';
import { GRIM_WORDS, isGrimWord } from '../scripts/grim-words';

describe('the grim word list', () => {
  it.each([
    // The forms round 1 of the review found missing, and the rows that showed them.
    ...['rapes', 'raping', 'burying', 'stabbing', 'fighting', 'fought', 'hitting', 'punches', 'corpses', 'firearm', 'attacker'],
    ...['murdering', 'drowning', 'poisoning', 'bombing', 'bomber', 'bled', 'slain', 'killings', 'coffins', 'funerals', 'suicides'],
    // Weapons and violence by name.
    ...['rifle', 'pistol', 'sword', 'dagger', 'grenade', 'missile', 'violence', 'violent', 'noose', 'kidnap', 'hostage', 'homicide', 'genocide', 'wounded'],
    // Slurs the nickname filter passes (AM.83).
    ...['cripple', 'crippled', 'midget', 'imbecile', 'cretin', 'moron', 'queer', 'queers'],
    // Forms and compounds round 2 found missing (AM.85), and words of the same kinds (AM.86).
    ...['deadest', 'deadliest', 'poisonous', 'queerest', 'cretinous', 'weaponry', 'gunshot', 'gunshots', 'manslaughter', 'homicidal', 'suicidal'],
    ...['deathbed', 'deathbeds', 'gravestone', 'gravestones', 'graveyard', 'graveyards', 'bloodthirsty', 'counterattack', 'counterattacks'],
    ...['assassin', 'terrorist', 'sniper', 'revolver', 'explosives', 'lethal', 'fatal', 'cemetery', 'morgue', 'mortuaries', 'gallows', 'incest'],
    // Round 3 (AM.87, and the rest of AM.86).
    ...['rapist', 'rapists', 'tomb', 'executioner', 'decapitate', 'mutilation', 'maimed', 'ammunition', 'dynamite', 'carnage', 'casualties', 'guillotine', 'suffocate', 'explosion'],
  ])('%s is on it', (w) => expect(isGrimWord(w)).toBe(true));

  it.each(['grapes', 'ward', 'did', 'raps', 'warm', 'warn', 'wary', 'hitch', 'diet', 'shot', 'fire', 'cut', 'sick', 'beat', 'hurt', 'gravy', 'graver', 'slew', 'execute', 'wound', 'rifled', 'deadline', 'bloodstream', 'bloodshot', 'firefighter', 'terror', 'snippet', 'gravest', 'warrior'])(
    '%s stays off it',
    (w) => expect(isGrimWord(w)).toBe(false),
  );

  it('matches in any case, and holds only lower-case words of letters', () => {
    expect(isGrimWord('Rapes')).toBe(true);
    expect(isGrimWord('FIREARM')).toBe(true);
    for (const w of GRIM_WORDS) expect(w, w).toMatch(/^[a-z]+$/);
  });
});
