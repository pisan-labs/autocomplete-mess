# Handoff to PManager: Autocomplete Mess (`autocomplete-mess`)

From the owner-started working session that built the app (CHARTER.md,
Boundaries, Working sessions outside the roles), 21 December 2026.

**In one line:** the app is live at https://autocomplete-mess.hintwise.org,
merged and deployed on the owner's word before any review. The review, the
analytics registration and sign-in come next. Everything a first deploy needs is in the repository; nothing
has been created on Netlify, in DNS or in Supabase.

## 1. The app

- **What it does.** A word game. Each round shows a sentence in which
  autocorrect swapped most of the words for wrong ones; the player works out
  what it said. One miss ends the streak; the best streaks go on the boards.
- **Four games, each with its own sentences and boards** (all time, and this
  ISO week): Sayings · Type it (445), Sayings · Pick it (443), Texts · Type it
  (532), Texts · Pick it (529); 1,949 in all, none in two games (the owner,
  21 December: "the sentences for multiple choice and type it should be
  separate", and "Much bigger set of sentences so restarting the game does not
  give you advantage"). A player is not shown a sentence again in a game until
  they have been shown them all.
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
  backups, and a deletion started from another HintWise app does not reach
  it (question 4). The store sits behind one small interface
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

Nothing is live yet. DEPLOY.md has the first deploy and the live check.

## 7. Not done, or not checked

- **Analytics not registered** (`analytics-register`), so visits are not yet
  counted.
- **Netlify Blobs** worked live for a game start and a give-up (`onlyIfNew`,
  `onlyIfMatch`); the boards' writes have not run live yet.
- **The `ignore` command** in `netlify.toml` (skip builds that change no
  input) has not run on Netlify.
- **`npm run remove-name`** has not run against a live store.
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
2. **First deploy, for the owner (T3).** The owner imports the repository in
   Netlify with previews off; PManager attaches the domain and registers
   analytics, each at the approval gate (DEPLOY.md). Recommendation: after a
   fresh Reviewer's APPROVE.
3. **Sign-in allow-list, for the owner (T3: a shared setting).** Add
   `autocomplete-mess` to `EXTERNAL_APP_LABELS` and redeploy `sign-in-link` and
   `delete-account`. Recommendation: with the first deploy, so the switch can
   follow in a small pull request.
4. **Account deletion elsewhere, for PManager.** A deletion started from
   another HintWise app does not reach this app's Blobs (platform.md, "Data a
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
