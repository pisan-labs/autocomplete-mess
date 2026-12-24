# The sentences

`sayings.json` (proverbs and idioms) and `texts.json` (everyday text
messages). The function imports them; the page never does, so no answer
reaches a browser before its guess.

Each row:

```json
{ "id": "s121", "style": "type", "level": 2, "answer": "Spill the beans", "accept": ["Optional other wordings"], "mess": "Spell thy bears" }
```

- `id`: `s` or `t` and three or more digits. Never reuse or change an id: a game in
  progress refers to it. To retire a sentence, delete its row; a player on it
  is told to start a new game.
- `style`: the one game the sentence belongs to, `type` (Type it) or `pick`
  (Pick it). A sentence is never in both, so playing one game gives no head
  start in the other (owner, 21 December 2026). Keep the two even within each
  level when adding.
- `level`: 1 easy, 2 medium, 3 hard. Streaks of 0 to 4 get level 1, 5 to 11
  level 2, 12 and up level 3.
- `answer`: the real sentence, as it should be shown.
- `accept`: other wordings that also count, only where the matching rules
  don't already cover them (case, punctuation, apostrophes, British and
  American spelling, and numbers up to twelve are covered).
- `mess`: what autocorrect made of it. Swap words for real words a slip
  away (keyboard neighbours, a letter added or dropped): “bird” to “bard”,
  “worth” to “worry”.
- `decoys`: Pick it rows only, exactly three wrong choices. Made by
  `npm run decoys` (scripts/make-decoys.mts) after adding Pick it rows;
  `npm run decoys -- --all` makes every row's again. Each differs from the
  answer at two places, with a real word at each that is as many letters from
  the mess's word as the right word is, and as close to it in the other ways
  a script could compare (letters in common at the start and the end, length,
  how common the word is); the three are other+right, right+other and
  other+other. So no count of words in common with the mess, and no count of
  how often a word is shown among the choices, picks the answer (review of
  main, AM.1). How common the words are in English still helps a script: the
  right word is often an everyday one, and few words as common lie near its
  mess word. The script weighs that (it prefers places whose right word is
  not common in the game's own text, and other words as common there as the
  right one), and "pick the choice with the commonest words" still finds the
  answer about 37 to 39 times in a hundred, where chance is 25 (review round
  2, AM.28). The
  other words come from SCOWL's common English words (the `wordlist-english`
  package, a development dependency; only the chosen words are stored here;
  SCOWL's notice is at the end of this file).
  Where the script finds no two places, it says so: change the mess, or write
  the three by hand in the same shape, which the script then keeps.
  The script does not pick the words on `scripts/grim-words.ts`, a list of
  words whose everyday meaning is death, killing, hurting someone or a
  weapon, and of slurs (owner's default, 23 December 2026: the game is
  offered as a class warm-up). Forms
  are named in the list, not made by a rule ("rapes", "burying", "fought",
  "gunshot"): the forms and compounds found by a scan of the generator's word
  pool are named; run the scan again when adding words
  (`npx tsx scripts/grim-scan.mts`). And
  `test/grim-words.test.ts` holds the forms and the near words that stay
  ("grapes", "did", "ward"). Words with a harmless everyday meaning (fire,
  shot, cut, sick) stay. Those words are left out after each has drawn its
  seeded number, so the list changes the choices of only the sentences that
  used one (23 when it was added, and 6 more when it was widened).

`npm test` checks every row (`test/data.test.ts`):
- word for word: the mess has as many words as the answer;
- most words changed: more than half, and at least three;
- the answer passes, the mess as it stands fails;
- unique ids and answers (across both games of a deck);
- every sentence in one game, and at least 400 in each game with plenty at
  every level;
- nothing the word filter calls offensive, wrong choices included;
- no wrong word in a wrong choice is on the grim list;
- Pick it's wrong choices have the shape above; and `test/pick-fair.test.ts`
  checks that rules which know nothing about the sentence (words in common
  with the mess, how many choices show a word, letters in common, length,
  SCOWL's levels) find the answer about one time in four, and pins the two
  that count how common the words are in the game's own text at what they
  find now (0.42 and 0.34 at most).

## SCOWL's notice

The other words in Pick it's wrong choices were chosen from SCOWL (Spell
Checker Oriented Word Lists, http://wordlist.aspell.net/), through the
`wordlist-english` package. Its notice, from that package's `Copyright` file:

> The collective work is Copyright 2000-2016 by Kevin Atkinson as well
> as any of the copyrights mentioned below:
>
>   Copyright 2000-2016 by Kevin Atkinson
>
>   Permission to use, copy, modify, distribute and sell these word
>   lists, the associated scripts, the output created from the scripts,
>   and its documentation for any purpose is hereby granted without fee,
>   provided that the above copyright notice appears in all copies and
>   that both that copyright notice and this permission notice appear in
>   supporting documentation. Kevin Atkinson makes no representations
>   about the suitability of this array for any purpose. It is provided
>   "as is" without express or implied warranty.

The whole file, with the notices of the lists SCOWL is built from (WordNet's
among them), is kept as it is in `data/SCOWL-Copyright.txt`.
