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
  how often a word is shown, picks the answer (review of main, AM.1). The
  other words come from SCOWL's common English words (the `wordlist-english`
  package, a development dependency; only the chosen words are stored here).
  Where the script finds no two places, it says so: change the mess, or write
  the three by hand in the same shape, which the script then keeps.

`npm test` checks every row (`test/data.test.ts`):
- word for word: the mess has as many words as the answer;
- most words changed: more than half, and at least three;
- the answer passes, the mess as it stands fails;
- unique ids and answers (across both games of a deck);
- every sentence in one game, and at least 400 in each game with plenty at
  every level;
- nothing the word filter calls offensive, wrong choices included;
- Pick it's wrong choices have the shape above; and `test/pick-fair.test.ts`
  checks that rules which know nothing about the sentence (words in common
  with the mess, how many choices show a word, letters in common, length,
  how common the words are) find the answer about one time in four.
