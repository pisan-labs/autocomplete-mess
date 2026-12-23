# Handoff to PManager: Autocomplete Mess (`autocomplete-mess`)

From the owner-started working session that built the app (CHARTER.md,
Boundaries, Working sessions outside the roles), 21 December 2026.

**In one line:** the app is live at https://autocomplete-mess.hintwise.org,
merged and deployed on the owner's word before any review. The review of
main (round 1, `projects/autocomplete-mess/build/review-main-r1.md` in
hintwise-workflow) found no blocker; its live findings are fixed on a branch
(section 10). The analytics registration and sign-in come next. The Netlify
site and its domain exist (21 December); nothing was created in Supabase.

## 1. The app

- **What it does.** A word game. Each round shows a sentence in which
  autocorrect swapped most of the words for wrong ones; the player works out
  what it said. One miss ends the streak; the best streaks go on the boards.
- **Four games, each with its own sentences and boards** (all time, and this
  ISO week): Sayings · Type it (445), Sayings · Pick it (443), Texts · Type it
  (532), Texts · Pick it (529); 1,949 in all, none in two games (the owner,
  21 December: "the sentences for multiple choice and type it should be
  separate", and "Much bigger set of sentences so restarting the game does not
  give you advantage"). A sentence counts as shown the moment it is served,
  and is not shown to that player again in that game until every sentence of
  its level has been.
- **Option B:** its own repository, `pisan-labs/autocomplete-mess` (public;
  the slug, the repository and the address match). A Netlify site with one
  function (`/api/*`), a scheduled cleanup function, and Netlify Blobs (store
  `autocomplete-mess`). No Supabase schema, no migration, no Render service,
  no model calls, no secrets, no new provider.
- **Answers stay on the server.** The function holds each game, so a page
  never has an answer before its guess, and the boards only take streaks the
  server counted.
- **Sign-in is optional, built, and switched off** (`src/shared/config.ts`)
  until the platform's allow-list has the app (DEPLOY.md, "Turning on
  sign-in").
- **Address:** `https://autocomplete-mess.hintwise.org`.

## 2. Where things are

- **Code:** `main` of pisan-labs/autocomplete-mess. Merged on the owner's word
  before any review (pisan-labs/autocomplete-mess#1, merge f468506; the owner:
  "1 open pr and merge, reviewer can send fixes later / 2 deploy now"). A fresh
  Reviewer reviews `main` after the fact; fixes come as pull requests.
- **Deploy:** live. The owner created the Netlify site `autocomplete-mess`
  (10:51Z) and PManager attached the domain (10:53Z); Netlify builds `main`.
  The session's live check passed at 11:43Z to 11:47Z (hintwise-workflow inbox
  2026-12-21-autocomplete-mess-release-first). Left: `analytics-register`,
  pisanuw/claude-built-apps#114 and the sign-in function redeploys, then the
  sign-in switch.
- **Records in the repository, and where I suggest they go:**

| File | What it holds | Suggested home |
|---|---|---|
| `BRIEFING.md` | Scope, the owner's six answers verbatim, non-goals | Its decisions into the card's Directives (below) |
| `HANDOFF.md` (this file) | Where the project stands | `projects/autocomplete-mess/HANDOFF.md` |
| `DEPLOY.md` | First deploy in order, live check, rollback, credits, removing a name, turning on sign-in | Stays in the repository |
| `README.md` | For players: how to play, what is stored, how to delete it, one honest limitation | Stays |
| `data/README.md` | How to add a sentence, and the rules each is checked against | Stays |
| `CHANGES.md` | The session's journal | Stays (append-only) |

## 3. The session, and whose word counts

- **The session:** a cloud Claude Code session,
  https://claude.ai/code/session_01JyJzMYv9kjjoHyHt9xLRFZ. Its transcript is
  readable from the cloud.
- **The owner's request** (verbatim, the session's first message, about
  2026-12-21T10:43Z): "New project autocomplete-mess that will be part of the
  hintwise apps once it is built. Build the project independently and get it
  ready to deploy on netlify. User gets a sentence where most of the words have
  been corrupted due to autocomplete and has to guess teh answer. Score is how
  many times you get in a row. Leaderboard displays users who have done the
  most. Ask me questions as needed"
- **The owner's answers** to the session's six questions (verbatim, about
  2026-12-21T10:56Z): "1 two versions, separate leader boards / 2 both
  versions, separate leaderboards / 3 c / 4 a user chooses nickname even when
  logged in / 5 no timer / 6 yes". What each means is in BRIEFING.md. The
  session stated its reading of 1, 2 and 4 to the owner and asked to be
  corrected; at the time of writing there was no correction.
- **Not asked for:** a deploy, a merge, a pull request. "Ready to deploy" was
  read as built, tested and documented, with nothing created on Netlify.

## 4. What is built and checked

Checked on 21 December 2026, at the head of the branch:

- `npm run lint`, `typecheck`, `coverage` and `build` pass. 512 unit tests;
  coverage 98.5% of statements, 93.9% of branches (threshold 85%).
- Builder's gates that apply: a body cap before parsing (2,048 bytes) with
  tests at the cap and one byte over, with and without a declared length; two
  answers sent at once (one wins, the other gets 409); a change of person
  (a device's streaks join an account on sign-in; signed out, the device
  starts afresh). No test waits on the clock.
- `npm run e2e`: 8 Playwright tests against the production build with the CSP
  enforced: both answer styles, a near miss and its retry, a name on the board,
  the saved name reused, Forget me, axe with no serious issue in light and
  dark, no sideways scroll at 375 px, the theme switch remembered, and no
  answer in anything the page loads.
- CI (`.github/workflows/ci.yml`, every push: the gates above and the
  Playwright tests): first run passed at abf87d4,
  https://github.com/pisan-labs/autocomplete-mess/actions/runs/50790647663.
- Lighthouse, mobile, against `vite preview`: performance 100,
  accessibility 100, best practices 100, SEO 100; largest contentful paint
  1.3 s, layout shift 0.
- Sign-in switched on, built with the public values and checked by hand in
  Chromium: the three sign-in buttons render, no CSP violation, no serious axe
  issue in either theme, no outside request on load. Switched off again.
- Standing requirements: 1 (fast), 2 (Download my data, Forget me, and
  Delete my account clears the game's data), 4 (accessible), 5 (375 px),
  6 (plain-words states), 8 (free), 10 (only the platform's analytics),
  11 (README for players), 12 (footer byte for byte, body not a row flexbox),
  13 (theme switch) are met. 3 and 9 do not apply (no model calls, no email).
  7 applies once sign-in is on (the template's button). 14 (admin panel): see
  question 1.

## 5. Where it departs from the new-app guide

The PManager session passed on the owner's yes of 21 December ("1-3 yes"):
the address, the new-app guide, and this file. The address and this file are
done. The guide is followed apart from three points, each with its reason:

- **Data in Netlify Blobs, not a Supabase schema `app_autocomplete_mess`.**
  The guide's data rules (section 5) give every row a signed-in owner
  (`user_id not null default auth.uid()`) and grant nothing to anonymous
  visitors. Here most players never sign in: they choose a nickname (owner's
  answer 4, "a user chooses nickname even when logged in", so players who
  are not signed in choose one too). Their games and scores would need
  security-definer functions guarded by a secret, which the guide avoids.
  Blobs needs no secret and no migration. letmeclaudethat (PLAN.md, section 4)
  and PasteMD use Blobs for the same reason. What it costs: no platform
  backups, and a deletion started from another HintWise app did not reach
  it at first (question 4; since 22 December 2026 the platform asks this
  app's forget address, section 15). The store sits behind one small interface
  (`netlify/functions/lib/store.ts`), so a later move changes one file.
- **No gateway.** The app calls no model, so section 7 does not apply.
- **Sign-in built but switched off** until the platform's allow-list has the
  app (question 3). The guide's sign-in is otherwise followed: the template's
  files, the 6-digit code, Google, "Delete my account".

If PManager or the owner wants the schema instead, say so: the signed-in
players' records could move to `app_autocomplete_mess`, but the boards and
anonymous players would stay in Blobs.

## 6. How to run and test it

```bash
npm ci
npm run dev       # the game and its API at http://localhost:5173, store in memory
npm run check     # lint, typecheck, unit tests with coverage, build
npm run e2e       # Playwright against the production build
```

The app is live. DEPLOY.md has the deploy steps and the live check.

## 7. Not done, or not checked

- **Analytics not registered** (`analytics-register`), so visits are not yet
  counted.
- **Netlify Blobs** worked live for a game start and a give-up (`onlyIfNew`,
  `onlyIfMatch`); the boards' writes have not run live yet.
- **The `ignore` command** in `netlify.toml` (skip builds that change no
  input) has not run on Netlify.
- **`npm run remove-name`** has not run against a live store.
- **Listing by prefix, and simultaneous conditional writes, on real Blobs.**
  `test/blobs-server.test.ts` runs the real Blobs client against
  `@netlify/blobs`' local server, but that server returns nothing for a list
  with a prefix (its signed URL gains a second "?") and does not check etags
  atomically. So the cleanup's listing and the counters under a burst are
  tested on MemoryKV only. The hourly cleanup's log line (removed counts, and
  "left" when time runs out) is the first live sign that listing works.
- **Sign-in** has never talked to the live auth service from this app.
- **The analytics events** (`start`, `end` with a streak band, `score`) have not
  been seen in the events table.

## 8. Questions

1. **Admin page (standing requirement 14), for PManager.** letmeclaudethat's
   admin check asks the platform's `credits-grant`, which needs the app's row
   in `platform.llm_apps`; this app has no gateway row. Options: (a) launch
   with the remove-name command, as the owner agreed ("6 yes"); (b) a small
   platform function that answers whether a session belongs to an admin,
   as platform work, then an admin page here listing signed-in players and
   names; (c) a gateway row with no model use only to pass the check.
   Recommendation: (a) now, (b) when a second app without the gateway needs an
   admin page; not (c), which bends the gateway's meaning.
2. **First deploy: done.** The owner created the site and PManager attached
   the domain on 21 December; the app was deployed on the owner's word
   ("2 deploy now") before any review.
3. **Sign-in allow-list, for the owner (T3: a shared setting).** Add
   `autocomplete-mess` to `EXTERNAL_APP_LABELS` and redeploy `sign-in-link` and
   `delete-account` (pisanuw/claude-built-apps#114 is open for the first part).
   Switching sign-in on waits also for AM.10 and AM.16 (section 10).
4. **Account deletion elsewhere: closed on 22 December 2026** (section 15:
   the platform now asks this app's `/api/forget`). As first written: a
   deletion started from another HintWise app does not reach this app's Blobs (platform.md, "Data a
   HintWise app keeps outside this project ... is not covered yet"): a name and
   streak numbers, no email, would stay. This app's own Delete my account and
   Forget me do remove them. Recommendation: record it as a known gap with
   UpvoteMe and PasteMD.
5. **Licence: answered.** The owner, 21 December: "4 yes". MIT, in LICENSE
   (the same text and holder as claude-built-apps' LICENSE).

## 9. Suggestions for later

- More sentences, and perhaps a third deck (no song lyrics or film quotes:
  they are copyrighted).
- A daily challenge: the same five sentences for everyone that day.
- A share line after a game ("I fixed 12 autocorrect messes in a row").

## 10. Review of main, round 1: what the fix branch changes

The review (`projects/autocomplete-mess/build/review-main-r1.md` in
hintwise-workflow) gave CHANGES: no blocker, 7 majors, 13 minors. AM.1 to AM.7
are named here by id only until their fixes are released; the review file has
the details.

- **Fixed:** AM.1 (major), AM.2 (major), AM.3 (major), AM.4, AM.5, AM.6, AM.7
  (minor); AM.8 and AM.9 (major: the hourly counters are keyed with a random
  value made for each hour and deleted with it; the cleanup runs hourly, in
  batches, counters first, within 20 seconds; the page says what is counted);
  AM.11, AM.12, AM.14 (Forget me says when nothing was stored, ends the game on
  screen; Download my data saves everything, from a read-only `/api/mine`);
  AM.17 and AM.18 (major and minor: a sentence counts as shown when it is
  served; the level comes first, each level its own cycle); AM.19 (these
  documents); and part of AM.20 (tests for each of the above).
- **Decided here, open to change:** AM.18 as level first, one cycle per level
  (the owner was asked; this was the recommendation). Pick it's wrong choices
  are now made by `npm run decoys` and stored in `data/*.json` (data/README.md).
  Weekly boards are kept two weeks, not eight (only this week's is shown).
- **Before sign-in is switched on:** AM.10, AM.16 and AM.15's first point are
  fixed on the branch after #4 (section 11); AM.15's second point is the
  owner's decision.
- **Still open, for a decision:** AM.13, how long unused records (a name,
  streaks, sentences shown) are kept; the recommendation is twelve months, said
  on the page.
- **Known limit:** some wrong choices in Pick it make sense on their own
  ("Can you help me more on Saturday" beside "move"); the mess beside them, and
  knowing the saying, still decide it.

### Round 2 (`projects/autocomplete-mess/build/review-fixes-r2.md`)

CHANGES: one major, AM.21 (named here by id only until released), and
eleven minors, AM.22 to AM.32. All are addressed on the branch:

- **AM.21 (major), AM.23 (minor):** fixed; details after release.
- **AM.22:** a retry finishes a rename the first send did not reach (the
  name before the game is kept on the run); a rename also covers this
  week's board of a game that ended last week.
- **AM.24:** a failed write of the record of sentences shown no longer turns
  a right answer into an error; the run keeps its own copy.
- **AM.25:** a level's cycle restarts only when the pick found nothing new,
  not because another game of the mode recorded the sentence first.
- **AM.26, AM.27:** an address's counts are spread over eight keys (a flood of
  200 at a time now stops at the limit, in tests); names on the board have
  their own count at the games' limit; the hour's random value is read before
  it is made; the log names only the kind of counter.
- **AM.28:** the wrong choices weigh how common words are in the game's own
  text; "the commonest words" now finds the answer about 37 to 39 times in a
  hundred (chance 25; it was 54 to 67). Pinned in `test/pick-fair.test.ts`,
  and said in data/README.md and the README. Not at chance: the right word is
  often an everyday one, and few words as common lie near its mess word.
- **AM.29:** the cleanup deletes the hour's random value before its counters,
  starts no listing after its budget, and a test pins `@hourly`.
- **AM.30:** the page and README say what is counted, what Download my data
  leaves out (the games of the last two days), and what Forget me reaches; a
  game open in another tab no longer writes the record back; Forget me tells
  "no name on the board" apart from "nothing stored", and sends back the board
  shown, so Netlify's edge copy cannot show the name still there.
- **AM.31:** DEPLOY.md's live check sends a token, and removes its record.
- **AM.32:** SCOWL's notice in data/README.md, and its whole notice file
  (WordNet's licence among them) as `data/SCOWL-Copyright.txt`.
- **Left from round 1, as the review lists them:** AM.5's case of a name
  reserved when a score failed before the record was written and the player
  then used Forget me; AM.6's look-alikes beyond Latin, Cyrillic and Greek
  (`admın`, `ɑdmin`) and a name key that does not fold them.

## 11. Before sign-in: AM.10, AM.16, AM.15 (point 1), AM.33 to AM.37

Asked for by PManager on the owner's question about Google sign-in (22
December). Then the owner wrote in PManager's session: "Deploy asap with
login" and "Do the full fix afterwards", so this branch also switches sign-in
on (`SIGN_IN_ENABLED = true`) and says on the page that a deletion started in
another HintWise app does not reach this game (AM.15, point 2, option (ii)).
PManager merges and deploys after the Reviewer.

- **AM.10:** every signed-in call that writes and sends this device's code
  moves the device's records to the account first, so a merge that failed at
  sign-in is made up at the next start or score; Forget me signed in (and so
  Delete my account) removes the device's records with the account's; a game
  begun before signing in keeps recording, under the account (the merge leaves
  `moved/<device>`); the page tries `/api/me` again after 1 and 3 seconds, and
  at sign-out keeps the device's code unless the merge succeeded.
- **AM.16:** the page's session waits for the sign-in code to load
  (`src/lib/session.ts`); a bearer that is not three dot-separated base64url
  parts answers 401 without a call to the auth service.
- **AM.15, point 1:** Delete my account removes the game's data only when the
  sign-in is under 14 minutes old (the platform asks for 15, read from the
  token's `amr` as the platform reads it); otherwise it leaves everything and
  lets the platform ask the player to sign in again. **Point 2** (a deletion
  started in another HintWise app does not reach this app's store): the
  owner chose to say so plainly for now (the page's "What is stored" and the
  README), with the platform calling this app's forget address to follow as a
  platform change.
- **AM.33, AM.34 (minor):** fixed; details after release.
- **AM.35:** at a start the record is written before the run, and a failure is
  a plain 503.
- **AM.36:** tests for a level's restart at a right answer and for a game put
  on the board by someone else; the AM.23 test is ordered by promises and the
  sends told apart by their async context, not by the clock.
- **AM.37:** the README's "Games" line names the names a scored game keeps;
  the counted requests are named; the page says Forget me ends the game on
  screen.
- **Checked by hand:** a build with sign-in switched on renders "Sign in with
  Google" and "Email code" with no console error and no request outside the
  page.
- **`moved/<device>` notes** (corrected in the sign-in review's minors, AM.39):
  each note carries the time of the move; a game follows it only when the
  note is newer than the game; Forget me removes it signed in or out; the
  hourly cleanup removes notes on the runs' day rule (two days at most).


## 12. After sign-in: the review's minors, AM.39 to AM.44

Sign-in went live with 97af582 (PR #5, merged as 4b90817). The sign-in
review's minors follow in one branch; PManager merges and deploys after the
Reviewer.

- **AM.39:** the `moved/<device>` note carries the time of the move
  (`{ v, to, at }`); a game follows it only when the note is newer than the
  game; Forget me removes it signed in or out; the hourly cleanup removes
  notes on the runs' day rule (a note without a readable time goes at once);
  Download my data shows it (`movedAt`).
- **AM.40:** `acm:merged` (nothing stored under the browser's code that the
  account does not hold) is set by any signed-in start that counted under the
  account (`asAccount` in the start's answer) or score, cleared by a start
  that fell back to the device; `acm:signed-in` lets a page that opens signed
  out after a session ended while it was closed start afresh. A saved name
  goes with a signed-in score only once the server has said it is the
  account's (`/api/me` or a score); otherwise one more try of the move, then
  the name form. Delete my account clears the browser's name, streaks and
  code; sign-out always clears the name and streaks, and the code too when
  merged. Download my data, signed in before any merge, tries the move first.
- **AM.41:** sign-out ends the game on screen and clears the last result;
  each sign-in or sign-out counts up, and the merge's retries and late
  answers stop when it changes.
- **AM.42:** the five wordings (Forget me signed out names a sign-in; "while
  signed in"; what the sign-in service and the browser keep; counted per
  account when signed in; this file's note on `moved/`).
- **AM.43:** the wiring moved from `src/main.ts` to `src/boot.ts`, which
  `test/boot.test.ts` checks (a start made while the sign-in code loads goes
  with its session; the panel's events reach the game);
  `e2e/signin.spec.ts` builds the page with the two public values, serves it
  with the real handler and a stand-in for the auth check, answers
  auth.hintwise.org inside the test, and runs an emailed code, Google, a
  start while the sign-in code loads, Delete my account, and an old
  sign-in's refusal, each under the page's policy. `local-api.ts` (moved out
  of `vite.config.ts`) serves `/api` for both.
- **AM.44:** the browser's clock is out of it. Delete my account sends
  `deleting: true` to `/api/forget`; the function reads the sign-in time
  from the token (`src/shared/session-age.ts`, after the auth service has
  accepted the token) and answers 403 `reauth` over 14 minutes by its own
  clock, before anything is removed. If the platform still refuses after the
  game's data went (the two servers' clocks over a minute apart), or cannot
  be reached, the panel says the game's data is removed and the account is
  not.

## 13. The follow-ups' review, round 1: AM.45 to AM.49

- **AM.45 (major):** `acm:merged` is now set only by a start that counted
  under the account or a score sent with a session; any start or score sent
  without one (a session the page could not read: an expired access token
  while auth.hintwise.org cannot be reached gives no session and no sign-out
  event) clears it, and the merge takes no answer sent without a session. A
  sign-out or a page that opens in that state keeps the browser's code.
- **AM.46:** a start, an answer or a score whose reply arrives after a
  sign-out is dropped (`signOuts`); the name box is emptied at sign-out; a
  request reads the browser's code only after the session, so a page that
  starts afresh while the sign-in code loads sends the new code.
- **AM.47:** the README's list of what the browser keeps is whole (the two
  sign-in notes, the last game, the theme, when a code was asked for); the
  page names the two notes; the moved note holds the account's scrambled id
  too; Download my data, signed in, has the note of the browser it is made
  from only; Forget me's "Done", signed out, names a sign-in too.
- **AM.48:** tests for a signed-in score marking the browser merged, a
  sign-in setting `acm:signed-in` and clearing `acm:merged`, and boot.ts
  passing the opening state; the boot test and the sign-in Playwright file
  wait on a released promise, not a timer; a Playwright flow opens the page
  signed out after a session ended.
- **AM.49:** the hourly notes sweep starts reading at a random place in the
  list, so notes past what one run can read are reached within a few runs.
- **The Netlify deploy previews of e9eabc5 and 8050b6e** both failed about a
  second after they began, each just as its pull request was opened (#5 at
  09:19:06Z, #6 at 10:24:05Z), so no build ran; a clean clone of 8050b6e
  installs, type-checks, builds and bundles both functions, and CI passed.
  The deploy log (Netlify, PManager's) holds the reason.

## 14. Retention: 12 months (AM.13), and level first stays (AM.18)

The owner decided both in this session on 22 December 2026: "12 months
retention; keep level first order".

- **AM.13:** `netlify/functions/lib/records.ts` holds what the API and the
  cleanup share (`forgetOne`, `releaseName`, `boardsKept`, `KEEP_WEEKS`,
  `RETAIN_MONTHS = 12`). A record of sentences shown carries `at`, the time
  it was last written (a start, a right answer, a merge). The hourly cleanup's
  runs at 03 to 08 UTC (section 16) also delete each record of sentences shown
  not written for 12 months, and each player whose record and records of sentences shown are
  all older (name, reservation and board entries with it, as Forget me). A
  record written before it carried a time is given the time of that run, so
  nothing goes early. The page's "What is stored" and the README say so.
- **AM.18:** the order stays level first, one cycle per level; nothing to
  change.

## 15. Account deletion from another HintWise app (AM.15, point 2, option (i))

The platform's delete-account asks this app to forget the person before it
deletes anything (pisanuw/claude-built-apps#115, live since 13:50Z on 22
December 2026; `platform/src/account/outside-apps.ts`): `POST /api/forget`
with the person's session as a bearer and `{"confirm":"DELETE"}`, no browser
code, no redirect followed, 8 seconds; only 200 with a boolean `forgotten`
lets it go on.

- `test/outside-forget.test.ts` holds that call on the real handler: the
  account's data removed (200 `forgotten: true`), a repeat (200 `false`),
  a browser's records that moved to the account at sign-in removed with it,
  a browser that never signed in left alone (its own Forget me removes it),
  and no 200 for a refused session (401), an auth service that cannot answer
  or hangs (503, inside 2.5 s), a store failure part-way (503: the board
  entries are gone, the record and the name are left, and a retry finishes)
  or a limit (429). The same file, apart from the limits, passes on main's
  4b90817, the code deployed when the platform went live.
- The page, the README and DEPLOY.md now say what is true: a deletion from
  any HintWise app removes the name and streaks here, the account stays if
  this game cannot confirm in time, and a browser's signed-out play stays
  with that browser until it signs in.
- Not checked live: a real account deleted from another app. That is one
  write to production, the owner's or PManager's to make (DEPLOY.md, live
  check 4).

## 16. The follow-ups review, round 2: AM.50 to AM.57

- **AM.50 (major):** the morning runs remove a batch of players together
  (`records.ts`, `forgetMany`): one write to each all-time board, then the
  names, the records of sentences shown and the records, so a name is free
  only once its entry is gone; weekly boards are left (an entry there has
  played within three weeks). A batch that fails is counted in `failed` and
  `left` for the next run, and the run goes on.
- **AM.51:** `/api/mine` gives `shownAt`, and Download my data gives each
  game's `lastPlayedAt`.
- **AM.52:** the player record keeps `playedAt` (set by a score); a merge
  keeps the later of the two, and of the two records of sentences' times, so
  a sign-in alone does not restart the 12 months. The page and the README
  say the 12 months are counted for each browser, or for the account once
  signed in, and that a removed name stays refused.
- **AM.53:** the 12-month sweeps run at 03 to 08 UTC, players and records of
  sentences taking turns at going first; a reservation held by an id with no
  record and no record of sentences is free to claim after two days
  (section 17, AM.60); a player record with
  no readable time is dated by the run.
- **AM.54:** each record is read again just before it goes, and skipped if a
  game changed it (a few round trips remain between that read and the
  deletes, with no conditional delete: the board read and write, the name
  read and delete, the record deletes);
  Forget me takes an id's entries, and the names on them, off the boards even
  when it finds no record.
- **AM.55, AM.56:** a start counts sign-outs from after it has the session;
  a start or a score sent without a session clears `acm:merged` when it is
  sent.
- **AM.57:** tests for the eight lines no test held, two players on one board
  in one run on a store that takes time, a real game through the API to the
  run a year later, and what a merge does to the times.

## 17. The follow-ups review, round 3: AM.58 to AM.62

- **AM.58:** `/api/mine` gives `playedAt` (when the last game went on the
  board: what the 12 months of the name and streaks count from), and Download
  my data gives it as `lastGameOnBoardAt`; `/api/mine` reads every kept board,
  together, whether or not there is a record.
- **AM.59:** records with no time are dated a batch at a time, together.
- **AM.60:** a name's reservation carries the time it was made; one held by an
  id with nothing stored counts as free only when it is more than two days
  old (one without a time counts as old), so a holder between its name and
  its record keeps it.
- **AM.61:** Forget me reads the kept boards together, then frees the names,
  then removes the records of sentences together, the record last.
- **AM.62:** tests for a merge with the later game on either side, a holder
  with only a record of sentences, the cleanup's order of deletes, and the
  stale texts corrected (the runs at 03 to 08 UTC, the round trips left,
  `forgetMany`, the log line).

## 18. The follow-ups review, round 4: AM.63 to AM.67

- **AM.63:** `/api/mine` gives `nameTakenAt` (the time stored in the name's
  reservation, when the asker holds it), and Download my data gives it beside
  `recordMadeAt`; the page's hint excepts this hour's counts, as the README
  does.
- **AM.64:** the morning runs read the four all-time boards and remove an
  entry whose id has no record, once its streak was set before the 12 months
  and every record of sentences of its id is missing or older (a score that
  crossed a Forget me in another tab can leave one).
- **AM.65:** a board entry alone counts as stored in Download my data's
  message.
- **AM.66:** Forget me frees each name once, whatever its spellings on the
  boards.
- **AM.67:** Forget me and the morning runs remove the board entries, then the
  records of sentences, then the names, and the record last, so a failure
  part-way frees no name; tests for that order, a failure part-way, a
  reservation 47 and 49 hours old, and one that changed after it was read.

## 19. The follow-ups review, round 5: AM.69 (and AM.71's comment)

- **AM.69:** the stranded entries' sweep runs first in each morning run, before
  the players' and the records' sweeps, so a long sweep cannot starve it; it
  reads each old id's record first, and the records of sentences only for the
  ids with none. Tests: both sweeps run out of time at 03 and 04 UTC and the
  entry, its name and its old record of sentences still go; an old entry whose
  id has a record reads no record of sentences.
- **AM.71 (comment only):** forgetOne's comment gives the order it runs in.
- **Left for a pull request after #6:** AM.68 (the sweep deletes without
  reading again), AM.70 (one old entry takes the id's newer ones too) and
  AM.71's tests.

## 20. After #6: AM.68, AM.70, AM.71's tests

- **AM.68:** the stranded sweep reads each id again just before it goes, as
  the players' sweep does (AM.54): a record written since, or a record of
  sentences written or changed since (a start), keeps the id. Tests: a score
  and a start between the two reads. What remains is the same window the
  players' sweep has: a score that lands inside `forgetMany`'s own writes.
- **AM.70:** an id with no record goes only once the latest of its all-time
  entries, across the four boards, is older than 12 months; an entry whose
  time cannot be read counts as set now.
- **AM.71:** tests for the five reverts round 5 found passing: `forgetMany`
  frees the names before it deletes the records; an undated record of
  sentences keeps a stranded id; the stranded sweep frees the name and
  deletes the records of sentences (round 6's test); `mine` gives no time for
  a reservation someone else holds. The header of `cleanup.ts` names the
  stranded sweep (point 5).
- **Not done:** round 6's note, a cursor kept between runs so the two
  12-month sweeps make one full pass in ceil(keys / keys per run) runs instead
  of starting at a random place. Every key is reached either way.

## 21. Pick it's wrong choices leave out grim words (owner's default, 23 December 2026)

- The owner's default of 23 December (HintWise decisions, "autocomplete-mess
  Pick it decoy words: default taken"): the generator leaves out death,
  violence and slurs, and the wrong choices are made again.
- `scripts/grim-words.ts` lists words whose everyday meaning is death,
  killing, hurting someone or a weapon. Slurs were left out already
  (`isOffensiveName`). Words with a harmless everyday meaning stay (fire,
  shot, cut, sick, beat, hurt).
- `scripts/make-decoys.mts` drops them after each word has drawn its seeded
  number, so `npm run decoys -- --all` changed only the 23 Pick it rows that
  used one; the script before the change reproduces the stored data exactly.
- `test/data.test.ts` checks that no wrong word in a wrong choice is on the
  list; on the old data it fails on all 23 rows.
- Not changed: the answers, and the hand-written messes. A few messes use
  "war", "hit", "bury", "knife", "fight" or "punch" as autocorrect slips
  (s028, s049, s119, s216, s247, s337, s399, s734, s775, t118, t181, t188,
  t265, t361, t469, t473, t550).

## 22. Pull request #7, round 2: AM.72 to AM.75

- **AM.72:** the deletion sentences on the page and in the README hold for
  both ways in, this game's own Delete my account and a deletion from another
  app: the name and streaks go from every board here, with the record of
  sentences shown, first; if this game cannot confirm that, the account is
  not deleted and the person is told so. Only the README names the 8 seconds
  the sign-in service waits.
- **AM.73, fix 1:** after its board writes, a score reads its record again;
  if a Forget me or an account deletion removed it meanwhile, the score takes
  off what it wrote (entries and name, `forgetOne`) and answers 409
  `forgotten`, and the page does not offer to send it again. Left: a Forget
  me whose last step, the record's delete, comes after that read (the
  stranded sweep removes the entry 12 months on; a test holds that), and a
  score after the platform's 200 and before the sign-in is deleted (fix 2,
  a short note per deleted account, not done).
- **AM.74:** the platform's forget call (a session and `confirm: "DELETE"`)
  is counted per account, FORGETS_PER_ACCOUNT_HOUR (30) an hour, once the
  session is checked (limits.ts).
- **AM.75:** the store-failure test says what is left (board entries gone,
  record and name kept) and that a retry finishes; section 15 says the same;
  `src/signin.ts`'s comment says why the page still goes first.

## 23. Pull request #7, round 3: AM.77 and AM.78

- **AM.78:** the README and the page now list the count kept for the
  platform's forget call: per account, under a scrambled form of its id, for
  the hour, also for people who never played here; the sentence says that
  every count goes within about an hour after its hour ends.
  `test/outside-forget.test.ts` pins both.
- **AM.77:** a score whose record vanished between its writes and its second
  read now looks for the note a sign-in in another tab leaves (`moved/`). If
  the note was written after the game began and the account still has a
  record, the score's two entries go to the account (under the account's
  name, else this score's) and the answer is the account's, 200. Otherwise it
  is a Forget me or a deletion, as in round 2: 409 `forgotten`. Tests: the
  sign-in inside the board write and after it, an account with its own name,
  a note from before the game, and an account whose record is gone too.
- **Left:** AM.73's second window (a score after the platform's 200 and
  before the sign-in is deleted), as in section 22.

## 24. After #7: AM.79, AM.80, AM.81

- **AM.79:** a score that follows a sign-in reads the account's record again
  after it moves the entries; if a deletion of the account removed it
  meanwhile (boards first, record last), the score takes the account's
  entries off the game's two boards again and answers 409 `forgotten`.
- **AM.80:** the `moved/` note is followed only when it was written after this
  send began (not the game); adopt writes the note before it deletes the
  browser's record; Forget me deletes the note before the records. Tests: a
  score in the gap between adopt's delete and the end of the sign-in, a note
  from between the game's start and the send, and Forget me's order.
- **AM.81:** the count kept for the platform's forget call is described as
  "when your HintWise account is deleted, or someone tries to delete it".

## 25. After #7: AM.73's second window, the deletion note

- A forget that deletes an account (the platform's call, or this game's own
  Delete my account once the sign-in age is checked) first writes
  `deleted/<account>` (`{ v, at }`, records.ts). For DELETION_HOLD_MS (15
  minutes) a start, a score or a sign-in under that account answers 401
  `account-deleted` before anything is written (a start goes on under the
  browser's code, as for any sign-in that cannot be used). Forget me writes
  no note, and the platform's retries still go through.
- The hourly cleanup deletes a note once it no longer holds, or when it
  cannot be read (cleanup.ts point 4).
- The page and the README say so, and that Download my data leaves the note
  out; `test/outside-forget.test.ts` pins both.
- This is its own commit, so it can be dropped without touching the rest.
