# Changes

2026-12-21 [plan] Owner asked for a new HintWise app built independently and ready for Netlify: autocorrect-mangled sentences, streak score, leaderboard.
2026-12-21 [decision] Owner's answers: two answer styles and two decks, each with separate boards; best streak all time and this week; nickname always, sign-in optional; no timer; admin via Blobs command for now.
2026-12-21 [code] Vertical slice: Vite + TypeScript page, one Netlify function on Blobs, server-held runs, four modes, boards, forget me; unit and Playwright tests.
2026-12-21 [code] Content: 120 sayings and 102 texts in data/, each checked by test/data.test.ts.
2026-12-21 [code] Optional HintWise sign-in from the platform template, switched off in src/shared/config.ts; signing in moves this device's streaks and name to the account.
2026-12-21 [code] Delete my account clears the game's Blobs data first; Download my data exports the name and best streaks (standing requirement 2).
2026-12-21 [code] npm run remove-name: the owner removes a name from every board in one command (owner's answer 6); logic tested on the in-memory store.
2026-12-21 [doc] README for players, DEPLOY.md (first deploy, live check, rollback, credits, sign-in), HANDOFF.md for PManager, data/README.md; CI workflow added.
2026-12-21 [decision] Owner: "1 open pr and merge, reviewer can send fixes later / 2 deploy now / 3 yes / 4 yes"; MIT LICENSE added.
2026-12-21 [code] netlify.toml ignore command fixed: it would have skipped the first deploy (Netlify sets CACHED_COMMIT_REF to COMMIT_REF without cache).
2026-12-21 [note] Live at autocomplete-mess.hintwise.org: the owner made the Netlify site, PManager attached the domain, the merges deployed; live check passed 11:43Z to 11:47Z.
2026-12-21 [decision] Owner: Type it and Pick it get separate sentences, and a much bigger set, so neither replaying nor the other game gives an advantage.
2026-12-21 [code] Each sentence belongs to one game (style field); the server remembers which sentences a player was shown in finished games and serves unseen ones first.
2026-12-21 [code] 1,949 sentences (888 sayings, 1,061 texts), split between Type it and Pick it evenly by level: 445/443 and 532/529; written by four parallel writers, each checked by the validator.
2026-12-21 [note] Review of main, round 1 (hintwise-workflow projects/autocomplete-mess/build/review-main-r1.md): CHANGES, no blocker, 7 majors, 13 minors.
2026-12-21 [code] AM.1 fixed (details after release): Pick it's wrong choices are made by npm run decoys and stored in data/*.json; test/pick-fair.test.ts checks them.
2026-12-21 [decision] AM.18: the level the streak calls for comes first, then sentences not yet shown, one cycle per level (recommended to the owner; open to change).
2026-12-21 [code] AM.17, AM.18: a sentence counts as shown when served, so a game left open counts; retired ids drop out of the record.
2026-12-21 [code] AM.2 fixed (details after release); AM.8: hourly counters keyed with a per-hour random value; AM.9: cleanup hourly, batched, counters first, 20 s budget.
2026-12-21 [code] AM.3 to AM.7 fixed (details after release); remove-name gains --allow; a game goes on the week it ended in.
2026-12-21 [code] AM.11, AM.12, AM.14: Forget me says when nothing was stored and ends the open game; Download my data saves everything, from read-only /api/mine.
2026-12-21 [note] @netlify/blobs' local server lists nothing for a prefix and checks etags non-atomically; test/blobs-server.test.ts covers what it can.
2026-12-21 [note] Review round 2 of the fix branch (review-fixes-r2.md): CHANGES, one major (AM.21) and eleven minors; the owner: "open pr, merge and deploy after reviewer passes".
2026-12-21 [code] AM.21, AM.23 fixed (details after release); AM.22, AM.24, AM.25: retries finish renames, a failed record write keeps the answer, level cycles restart only on the pick's word.
2026-12-21 [code] AM.26, AM.27, AM.29: counters over eight keys, scores counted like games, salt read first and deleted first, no listing past the cleanup's budget, @hourly pinned.
2026-12-21 [code] AM.28: Pick it's choices weigh commonness in the game's own text; the commonest-words rule falls from 0.54-0.67 to about 0.38, pinned in the test and said in the docs.
2026-12-21 [doc] AM.30, AM.31, AM.32: privacy sentences, Forget me's answer and board, the live check's token, SCOWL's notice and its whole file in data/.
2026-12-22 [plan] Owner asked (via PManager) why there is no Google sign-in; PManager asked for AM.10 and AM.16 first, with AM.33-37; SIGN_IN_ENABLED stays false until a review and the owner's word.
2026-12-22 [code] AM.10: signed-in writes merge the device first; Forget me signed in removes the device's records too; moved/<device> keeps a pre-sign-in game recording; the page retries /api/me and keeps its code unless merged.
2026-12-22 [code] AM.16: the page's session waits for the sign-in code; a bearer not shaped like a JWT gets 401 without an auth call. AM.15 point 1: no game data removed when the sign-in is over 14 minutes old.
2026-12-22 [code] AM.33, AM.34 fixed (details after release); AM.35 record written before the run at a start; AM.36 tests; AM.37 wordings.
2026-12-22 [decision] Owner, in PManager's session: "Deploy asap with login" and "Do the full fix afterwards"; AM.15 point 2 as option (ii) for now: the page says a deletion from another HintWise app does not reach this game.
2026-12-22 [code] Sign-in switched on (SIGN_IN_ENABLED = true) with AM.10 and AM.16; DEPLOY.md's "Turning on sign-in" and the privacy text updated. PManager merges and deploys after the Reviewer.
2026-12-22 [code] AM.38: Delete my account with a sign-in over 14 minutes old, or no readable sign-in time, now answers "sign in again" on the page and asks the platform nothing; the review's table of ages is a test.
2026-12-22 [code] Sign-in review minors AM.39-AM.44: moved notes dated and swept; page state at sign-in/out; wordings; boot and sign-in Playwright tests; sign-in age judged by the function.
2026-12-22 [code] Follow-ups review r1: AM.45 merged flag cleared by any write without a session; AM.46 late replies dropped at sign-out; AM.47 wordings; AM.48 tests; AM.49 sweep from a random place.
2026-12-22 [decision] Owner: 12 months retention for names, streaks and records of sentences shown (AM.13); keep level first order (AM.18).
2026-12-22 [code] AM.13: records of sentences shown carry their last write; the 03 UTC cleanup deletes what has not been used for 12 months (records.ts shared with the API).
2026-12-22 [code] Follow-ups review r2: AM.50 batch removal (one board write a batch); AM.51 times in my data; AM.52 merge keeps the last game time; AM.53-57 sweep order, re-reads, flags, tests.
2026-12-22 [code] Follow-ups review r3: AM.58 last game on board in my data; AM.59 undated records dated together; AM.60 dated reservations; AM.61 Forget me reads boards together; AM.62 tests, texts.
2026-12-22 [code] Follow-ups review r4: AM.63 name time in my data; AM.64 stranded all-time entries swept; AM.65 entry counts as stored; AM.66 one release per name; AM.67 delete order, tests.
2026-12-22 [code] Follow-ups review r5: AM.69 stranded entries swept first, records read before records of sentences; AM.71 comment. AM.68, AM.70, AM.71 tests left for after #6.
2026-12-22 [code] After #6: AM.68 stranded sweep reads again before removing; AM.70 an id's latest entry decides; AM.71 tests for five reverts and the cleanup header.
2026-12-22 [code] AM.15 point 2 (i): the platform now asks /api/forget at any account deletion; contract tests, and the page, README and DEPLOY say what is true now.
2026-12-23 [code] PR #7 review r1: AM.72 deletion sentence for both ways in; AM.73 a score re-reads its record; AM.74 the platform's forget call counted per account; AM.75 texts.
2026-12-23 [code] PR #7 review r2: AM.77 a score that crosses a sign-in follows the records to the account; AM.78 the per-account forget count in the privacy text.
2026-12-23 [code] Pick it wrong choices leave out grim words (owner's default 23 Dec): scripts/grim-words.ts; 23 rows remade; data test checks every row.
2026-12-23 [code] PR #8 review r1: the grim list names every form, adds weapon and violence words and the slurs the name filter passes; a test of the list; 6 more rows remade.
2026-12-23 [code] PR #8 round 3 (review r2 findings): compounds and forms (gunshot, graveyard, deadliest) and assassin, terrorist, lethal, cemetery and the like named; no row changed.
2026-12-23 [code] PR #8 round 4 (review r3 findings): rapist(s) and AM.86's rest named; scripts/grim-scan.mts runs the pool scan; texts claim no completeness; no row changed.
