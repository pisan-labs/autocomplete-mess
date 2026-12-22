# Deploying Autocomplete Mess

This app lives in its own repository (option B in claude-built-apps
`docs/new-app-guide.md`). It went live on 21 December 2026: the owner created
the Netlify site, PManager attached the domain, and the building session
merged into `main` on the owner's word, which Netlify then built. Later
releases go through a fresh Reviewer and PManager (HintWise CHARTER.md,
"Working sessions outside the roles").

## What the site needs

All of it is in the repository:

- `netlify.toml`: build `npm run build`, publish `dist`, Node 22, functions
  from `netlify/functions`, the security headers, and the public HintWise
  sign-in values (used only once sign-in is switched on).
- **No secrets and no environment variables** to set in Netlify.
- **Functions:** `api` (every `/api/*` address) and `cleanup` (scheduled
  hourly: the counters of hours gone by, weekly boards older than two weeks,
  games from before yesterday; it stops at 20 seconds and logs what is left).
- **Netlify Blobs:** one site store, `autocomplete-mess`, made on first use.
  Nothing to set up.
- **No Supabase schema, no migration, no gateway row.** The app calls no model.

## First deploy, in order (done on 21 December 2026, apart from steps 2 and 6)

| # | Step | Who |
|---|---|---|
| 1 | Check the slug, the repository name and the address match: `autocomplete-mess`, `pisan-labs/autocomplete-mess`, `autocomplete-mess.hintwise.org` | PManager |
| 2 | A fresh Reviewer reviews the pull request into `main`; Manager checks the standing requirements | PManager |
| 3 | Merge into `main` | PManager, on the owner's yes |
| 4 | Import the repository in Netlify, on the HintWise team, as site `autocomplete-mess`, production branch `main`. Turn **off** deploy previews and branch deploys (every build costs credits). Check the Netlify GitHub App on pisan-labs can see this repository | the owner (linking a repository needs the owner's Netlify login) |
| 5 | “Attach custom domain” for `autocomplete-mess.hintwise.org` (waits at the owner-approval gate) | PManager |
| 6 | Supabase admin `analytics-register autocomplete-mess https://autocomplete-mess.hintwise.org` (waits at the gate) | PManager |
| 7 | The live check below | PManager |
| 8 | A row in hintwise-workflow `registry/apps.md`, “Apps in their own repositories”, and `autocomplete-mess` in claude-built-apps `scripts/footer-audit.mjs` `OWN_REPO_APPS` | Keeper / PManager |

## Live check

```bash
curl -s https://autocomplete-mess.hintwise.org/ | grep -c data-site-footer
```
prints `1`.

```bash
curl -s -X POST https://autocomplete-mess.hintwise.org/api/runs -H 'content-type: application/json' -d '{"mode":"sayings-type","token":"LiveCheckLiveCheckLiveCheckLiveCheckLiveChe"}'
```
answers 201 with a `runId` and a `puzzle`, and no answer in it. The token is
any 43 letters, digits, `-` or `_` (a browser makes a random one); without a
token, a start answers 400 `bad-token`. The check leaves that token a record
of one sentence shown: remove it with

```bash
curl -s -X POST https://autocomplete-mess.hintwise.org/api/forget -H 'content-type: application/json' -d '{"token":"LiveCheckLiveCheckLiveCheckLiveCheckLiveChe"}'
```
which answers 200 with `"forgotten":true`.

```bash
curl -s 'https://autocomplete-mess.hintwise.org/api/board?mode=sayings-type&period=week'
```
answers 200 with `entries`.

Then, in a browser on a phone: play a game of each kind to a miss, put a name
on the board, see it on the board, use Forget me, and see it gone. Check the
light and dark switch. Run the accessibility-lens scan of the live page in both
themes.

The local equivalent of all this is `npm run e2e`, which plays the game in
Chromium against the production build (8 tests, passing on 21 December 2026).

## Rolling back

Netlify, the site, Deploys: open the previous production deploy and choose
“Publish deploy”. Stored names and boards are not touched by a rollback.

## Netlify credits

- `netlify.toml` has an `ignore` command: a push that changes none of the
  site's inputs (only CHANGES.md or a README) does not build. It has not been
  tried on Netlify yet; check the first skipped build's log.
- Each game makes about two function calls per sentence (one start, one per
  answer) and one when the name goes on the board. Function calls also use
  credits; Monitor's reports will show how much.

## Removing a name

Until an admin page exists, the owner removes a name from every board in one
command, from a clone of this repository:

```bash
npm ci
NETLIFY_SITE_ID=<the site's id> NETLIFY_AUTH_TOKEN=<a Netlify personal access token> npm run remove-name -- "The Name"
```

It takes the name off every board, clears it from its holder's record so
their next score asks for a new one, and keeps the name refused, for its
holder and for anyone else. To let a removed name be used again:

```bash
NETLIFY_SITE_ID=<the site's id> NETLIFY_AUTH_TOKEN=<a Netlify personal access token> npm run remove-name -- --allow "The Name"
```

The logic is tested (`test/moderate.test.ts`); the script itself has not yet
been run against the live store. Never paste the token into a chat or a
file.

## Turning on sign-in

Switched on (22 December 2026, the owner in PManager's session: "Deploy asap
with login") together with the fixes it waited for (review of main, AM.10 and
AM.16).

1. **Platform (PManager's):** in claude-built-apps, `autocomplete-mess` in
   `EXTERNAL_APP_LABELS` (`platform/src/signin/validate.ts`,
   pisanuw/claude-built-apps#114), then `sign-in-link` and `delete-account`
   redeployed (each waits for the owner's approval). Without it, emailed codes
   and account deletion are refused for this app; Google sign-in does not
   depend on it.
2. **Here:** `SIGN_IN_ENABLED = true` in `src/shared/config.ts`. That one line
   shows the buttons (the page loads the sign-in code), lets the function
   accept sessions (`netlify/functions/api.mts`), and gives the page the policy
   sign-in needs (`csp.ts`). The public Supabase address and anon key are
   already in `netlify.toml`.
3. **Live check:** sign in with Google and with an emailed code; see the name
   and streaks follow to a second browser; use Forget me signed in and see the
   name gone; delete the account and see the name gone from the board.
4. **Account deletion from another HintWise app** (AM.15, point 2, option
   (i); the platform's delete-account asks this app since 22 December 2026,
   claude-built-apps `platform/src/account/outside-apps.ts`): it sends
   `POST /api/forget` with the person's session as a bearer and
   `{"confirm":"DELETE"}`, and goes on only on 200 with a boolean `forgotten`.
   `test/outside-forget.test.ts` holds that contract on the real handler.
   Live: sign in on another HintWise app with an account that has a name
   here, delete the account there, and see the name gone from this game's
   board. Keep this app's entry in `OUTSIDE_APPS` while the site is live, and
   ask PManager to take it out before the site is retired.

## Keeping the platform copies current

The footer in `index.html`, `public/hw-events.js`, `src/lib/hw-theme.js` and
the sign-in files in `src/lib/` are copies of claude-built-apps files.
`test/platform-copies.test.ts` and `test/signin.test.ts` pin them. When the
owner changes the footer or the theme switch, copy the new files, and the
footer as `footerHtml('autocomplete-mess')` prints it (docs/new-app-guide.md,
section 6), then update the pins.
