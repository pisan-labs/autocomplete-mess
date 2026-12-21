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
