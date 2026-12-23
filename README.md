# Autocomplete Mess

**https://autocomplete-mess.hintwise.org**

Autocorrect got to the message first. Each round shows a sentence in which
most of the words were swapped for wrong ones, like
“A bard on the band if worry tow in the brush”. Work out what it really said.
One wrong answer ends your streak, and the longest streaks go on the
leaderboard.

A free word game for anyone with a minute to spare: on a phone in a queue, or
as a warm-up at the start of a class or a meeting.

## How to play

1. Choose the sentences: **Sayings** (proverbs and idioms) or **Texts**
   (everyday messages).
2. Choose how to answer: **Type it** (write the real sentence) or **Pick it**
   (choose the right one of four).
3. Keep going until you miss one. The sentences get harder as your streak
   grows.

When typing, capital letters, punctuation and apostrophes don’t matter,
British and American spellings both count, and numbers can be digits or words.
A near miss (a typo or two) gets one more try at that sentence.

Each of the four games has its own sentences and its own leaderboard, for all
time and for this week (weeks start on Monday, UTC). No sentence is in two
games. A sentence counts as shown the moment it is on your screen, whether you
finish the game, give up or close the tab, and it does not come back in that
game until you have seen every sentence of its level; so starting again gives
no head start.

## What is stored, and how to delete it

- **Your leaderboard name and your best streak in each game.** Only the name
  is shown.
- **Which entry is yours:** a random code your browser keeps. If you sign in
  with your HintWise account, the account is
  used instead, so your name and streaks follow you to any device. The board
  never shows your email. Deleting your HintWise account, here or in any
  other HintWise app, first removes your name and streaks from every board
  here, and the record of sentences you have been shown. If this game cannot
  confirm that (from another app, the sign-in service waits 8 seconds for
  it), your account is not deleted, and you are told so and asked to try
  again. For 15 minutes from when a deletion is asked (also if it fails), a
  note of it, under a scrambled form of the account's id, stops this game
  from saving anything more to the account; the cleanup deletes the note
  within about an hour after that. What a browser
  played signed out stays with that browser until you sign in there, which
  moves it to your account; the sign-in service cannot reach it before
  then, so to remove it without signing in, use Forget me in that browser.
  Signed out, Forget me removes only what this browser holds.
- **Games:** which sentences you have seen and your streak, kept on the
  server so that answers never reach your browser early, and, once a game is
  on the board, the name it went under and the one before. Games, finished
  or not, are deleted after two days. What you type as guesses is not kept.
- **Sentences you have been shown** in each game, so your next game gives you
  new ones.
- **How long:** your name, best streaks, board entries and the record of
  sentences you have been shown are deleted 12 months after you last played
  (checked each morning, UTC), and the record for one game 12 months after
  you last played that game. The 12 months are counted for each browser, or
  for your account once you sign in; signing in alone does not restart them
  (the later of the browser's and the account's last game counts). A name
  the site's owner removed stays refused, so that one reservation is kept.
- **When you sign in,** what this browser held moves to your account, and a
  note of that move (this browser's code and your account's id, both
  scrambled, and when) is kept for two days at most, so a game open at that
  moment goes on counting.
- **To limit abuse,** the games your browser (or account) and your internet
  address start in an hour are counted, and so are the other requests from
  your address (names on the board, Download my data, Forget me); and when
  your HintWise account is deleted, or someone tries to delete it, the
  requests to forget it here are counted for that account (under a scrambled
  form of its id) for that hour, also if you never played here. The address is kept only as part of a
  scramble mixed with a random value made for that hour. All these counts,
  and that random value, are deleted within about an hour after the hour
  ends, and after that the scramble can't be turned back into the address.
- All of the above is kept in Netlify Blobs, the storage of the site’s host.
  Your HintWise account itself (your email address, and the profile the
  sign-in panel makes) is kept by HintWise's sign-in service. Your browser
  keeps your sign-in session, a random browser id the sign-in uses to limit
  code requests and when it last asked for a code, the light or dark theme,
  and this game's code, name, best streaks and last game chosen; with
  sign-in, two notes besides: that someone signed in here (kept until a
  sign-out is seen, so the page can start afresh when it opens after a
  session ended), and whether this browser's records have moved to the
  account (so a sign-out throws the code away only when nothing is left
  under it).
- Visits are counted without cookies by HintWise’s own analytics.

**Download my data** saves all of it except the games of the last two days,
this hour's counts and a deletion's 15-minute note: your name and when you took it, best streaks, when your record was made and
changed and when you last put a game on the board (your name and streaks
are deleted 12 months after that), the sentences you have been shown (by id)
and when you last played each game, each of your board
entries with when you set it, and when this browser's records moved to an
account, while that note is kept (signed in, the note of the browser you
download from; your other browsers' notes are not in the file). **Forget me** removes your
name and streaks from every board at once, and the record of sentences you
have been shown, and ends the game on screen (a game left open in another tab
can still be finished, but it no longer records anything). When this browser
had no name on the board, it says so: a name put on the board from another
device has to be removed there. Signed in, **Delete my
account** also removes them before deleting your HintWise account.

## One honest limitation

The board is for fun, not proof. Answers are shown when a game ends. Each game
has hundreds of sentences and does not repeat one for you until you have seen
every sentence of its level, but someone who plays a great deal will still
start to remember them, and a determined cheat could collect them. Names are
checked against a word filter and the site’s owner removes anything it misses,
but a name is not verified unless its holder signs in. In Pick it, a script
that always picks the choice with the commonest words is right a little more
than one time in three, where guessing is right one time in four.

## For developers

Vite and TypeScript, with one Netlify Function (`/api/*`) on Netlify Blobs.

```bash
npm ci
npm run dev        # the game and its API on http://localhost:5173, store in memory
npm run check      # lint, typecheck, unit tests with coverage (85% or more), build
npm run e2e        # Playwright against the production build
```

- `data/`: the sentences (data/README.md says how to add one).
- `netlify/functions/lib/`: the game rules, matching, boards and store, as pure
  functions; `handler.ts` is the API.
- `src/`: the page. It never imports the sentences.
- DEPLOY.md: the first deploy, the live check, removing a name, turning on
  sign-in. HANDOFF.md: where the project stands.

Built for [HintWise](https://hintwise.org). MIT licence (LICENSE).
