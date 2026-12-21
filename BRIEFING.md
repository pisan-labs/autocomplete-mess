# Autocomplete Mess: briefing

## What it is

A word game. Each round shows a sentence in which autocorrect has swapped most
of the words for wrong ones ("A bard on the band if worry tow in the brush").
The player works out what it really said. One wrong answer ends the streak; the
score is how many in a row. Leaderboards show who has the longest streaks.

## Decisions (owner, 21 December 2026, in the building session)

| # | Question | Owner's answer (verbatim) | What it means |
|---|---|---|---|
| 1 | How the player answers | "two versions, separate leader boards" | Type it (type the sentence) and Pick it (choose from four), each with its own boards |
| 2 | What the sentences are | "both versions, separate leaderboards" | Sayings (proverbs and idioms) and Texts (everyday messages), each with its own boards |
| 3 | What the board ranks | "c" | Best streak, with All time and This week |
| 4 | Who is a user on the board | "a user chooses nickname even when logged in" | A nickname always; HintWise sign-in is optional and keeps the nickname and streaks across devices |
| 5 | Timer | "no timer" | No timer |
| 6 | Admin panel | "yes" | For now the owner removes names with a Netlify Blobs command (DEPLOY.md); how an admin page checks admins for an app without the gateway is a question for PManager |

So there are four games, each with an all-time and a weekly board: Sayings ·
Type it, Sayings · Pick it, Texts · Type it, Texts · Pick it.

The session read answers 1 and 2 as above and asked the owner to correct it if
wrong (21 December 2026, about 10:57 UTC).

## Other decisions

- Option B (own repository), Netlify static site plus one function and Netlify
  Blobs. No new provider, no secret, no database schema.
- The server holds each game (the run), so answers never reach the browser and
  only streaks the server counted reach the board.
- Sentences are written by hand and checked by `test/data.test.ts`.

## Non-goals

- No timer, no payments, no email, no model calls.
- Not deployed by this session: PManager releases it (HANDOFF.md).
