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
- `decoys`: optional, three or more hand-written wrong choices for Pick it.
  Without them, the wrong choices are the answer with some of the mess's words
  left in.

`npm test` checks every row (`test/data.test.ts`):
- word for word: the mess has as many words as the answer;
- most words changed: more than half, and at least three;
- the answer passes, the mess as it stands fails;
- unique ids and answers (across both games of a deck);
- every sentence in one game, and at least 400 in each game with plenty at
  every level;
- nothing the word filter calls offensive.
