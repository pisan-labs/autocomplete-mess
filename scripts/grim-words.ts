/**
 * Words Pick it's wrong choices leave out (owner's default of 23 December
 * 2026, HintWise decisions: the game is offered as a class warm-up, and the
 * generator had made "Can you die grandma to her appointment"): words whose
 * everyday meaning is death, killing, hurting someone or a weapon, and slurs.
 *
 * - Every form is named, not made by a suffix rule: a rule would also drop
 *   "did", "ward" and "raps", and miss "fought", "bled" and "slain" (review of
 *   #8, AM.82). test/grim-words.test.ts holds the forms and the near words
 *   that must stay.
 * - Where the line falls: a word goes when its first everyday sense is
 *   violent (hit, shoot, grave, bomb); one whose first everyday sense is
 *   harmless stays (fire, shot, cut, sick, beat, hurt, execute, wound, slew,
 *   graver, gravest, wary, rifled, terror, deadline, bloodstream, bloodshot,
 *   firefighter) (AM.84). Compounds are named as well (gunshot, graveyard,
 *   counterattack; AM.85).
 * - Slurs: blocklist.ts (isOffensiveName) leaves out most offensive words,
 *   but it is tuned for nicknames and passes some slurs; those are named here
 *   (AM.83).
 * - The answers and the hand-written messes are not filtered by this list.
 */
const DEATH = [
  ...['die', 'dies', 'died', 'dying', 'dead', 'deader', 'deadest', 'deadly', 'deadlier', 'deadliest', 'death', 'deaths', 'deathbed', 'deathbeds'],
  ...['suicide', 'suicides', 'suicidal', 'genocide', 'homicide', 'homicides', 'homicidal', 'manslaughter', 'lethal', 'fatal', 'fatally', 'fatality', 'fatalities'],
];
const KILLING = [
  ...['kill', 'kills', 'killed', 'killer', 'killers', 'killing', 'killings'],
  ...['murder', 'murders', 'murdered', 'murderer', 'murderers', 'murdering', 'murderous'],
  ...['massacre', 'massacres', 'massacred', 'massacring', 'slaughter', 'slaughters', 'slaughtered', 'slaughtering'],
  ...['slay', 'slays', 'slaying', 'slain', 'hanged', 'noose', 'nooses', 'lynch', 'lynches', 'lynched', 'lynching'],
  ...['behead', 'beheads', 'beheaded', 'beheading'],
  ...['strangle', 'strangles', 'strangled', 'strangling', 'drown', 'drowns', 'drowned', 'drowning'],
  ...['poison', 'poisons', 'poisoned', 'poisoning', 'poisonous'],
  ...['assassin', 'assassins', 'assassinate', 'assassinated', 'assassinates', 'assassinating', 'assassination', 'assassinations'],
];
const BURIAL = [
  ...['grave', 'graves', 'bury', 'buries', 'buried', 'burying', 'burial', 'burials'],
  ...['coffin', 'coffins', 'coffined', 'coffining', 'corpse', 'corpses', 'funeral', 'funerals'],
  ...['gravestone', 'gravestones', 'graveyard', 'graveyards', 'tombstone', 'tombstones', 'cemetery', 'cemeteries', 'morgue', 'morgues', 'mortuary', 'mortuaries', 'gallows'],
];
const BLOOD = [
  ...['blood', 'bloods', 'blooded', 'blooding', 'bloody', 'bloodied', 'bloodier', 'bloodies', 'bloodiest', 'bloodying', 'bloodshed'],
  ...['bloodthirsty', 'bloodthirstier', 'bloodthirstiest'],
  ...['bleed', 'bleeds', 'bleeding', 'bled', 'wounded', 'wounds', 'wounding'],
];
const WEAPONS = [
  ...['gun', 'guns', 'gunned', 'gunner', 'gunners', 'gunning', 'gunfire', 'gunman', 'gunmen', 'gunpowder', 'gunshot', 'gunshots'],
  ...['shotgun', 'shotguns', 'shotgunned', 'shotgunning', 'revolver', 'revolvers', 'sniper', 'snipers'],
  ...['bullet', 'bullets', 'firearm', 'firearms', 'rifle', 'rifles', 'pistol', 'pistols', 'cannon', 'cannons', 'artillery', 'bayonet', 'bayonets', 'bayoneted', 'bayoneting'],
  ...['shoot', 'shoots', 'shooting', 'stab', 'stabs', 'stabbed', 'stabbing', 'knife', 'knives', 'knifed', 'knifes', 'knifing'],
  ...['sword', 'swords', 'dagger', 'daggers', 'grenade', 'grenades', 'missile', 'missiles'],
  ...['bomb', 'bombs', 'bombed', 'bombing', 'bombings', 'bomber', 'bombers', 'weapon', 'weapons', 'weaponry'],
  ...['bombard', 'bombards', 'bombarded', 'bombarding', 'bombardment', 'bombardments', 'explosive', 'explosives', 'warhead', 'warheads'],
];
const VIOLENCE = [
  ...['war', 'wars', 'warred', 'warring', 'warfare', 'wartime', 'warlike', 'warpath', 'warpaths', 'violence', 'violent', 'violently'],
  ...['attack', 'attacks', 'attacked', 'attacking', 'attacker', 'assault', 'assaults', 'assaulted', 'assaulting', 'assaulter'],
  ...['counterattack', 'counterattacks', 'counterattacked', 'counterattacking', 'terrorist', 'terrorists', 'terrorism'],
  ...['rape', 'rapes', 'raped', 'raping', 'incest', 'incestuous', 'torture', 'tortures', 'tortured', 'torturing'],
  ...['kidnap', 'kidnaps', 'kidnapped', 'kidnapping', 'kidnapper', 'kidnappers', 'hostage', 'hostages'],
  ...['hit', 'hits', 'hitting', 'punch', 'punches', 'punched', 'punching', 'slap', 'slaps', 'slapped', 'slapping'],
  ...['fight', 'fights', 'fighting', 'fought', 'fighter', 'fighters'],
];
const SLURS = [
  ...['cripple', 'cripples', 'crippled', 'crippling', 'midget', 'midgets', 'imbecile', 'imbeciles', 'cretin', 'cretins', 'cretinous'],
  ...['moron', 'morons', 'moronic', 'queer', 'queers', 'queerer', 'queerest', 'queered', 'queering'],
];

export const GRIM_WORDS: ReadonlySet<string> = new Set([...DEATH, ...KILLING, ...BURIAL, ...BLOOD, ...WEAPONS, ...VIOLENCE, ...SLURS]);

/** Whether a word, in any case, is on the list. */
export const isGrimWord = (word: string): boolean => GRIM_WORDS.has(word.toLowerCase());
