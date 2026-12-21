# Changes

2026-12-21 [plan] Owner asked for a new HintWise app built independently and ready for Netlify: autocorrect-mangled sentences, streak score, leaderboard.
2026-12-21 [decision] Owner's answers: two answer styles and two decks, each with separate boards; best streak all time and this week; nickname always, sign-in optional; no timer; admin via Blobs command for now.
2026-12-21 [code] Vertical slice: Vite + TypeScript page, one Netlify function on Blobs, server-held runs, four modes, boards, forget me; unit and Playwright tests.
2026-12-21 [code] Content: 120 sayings and 102 texts in data/, each checked by test/data.test.ts.
2026-12-21 [code] Optional HintWise sign-in from the platform template, switched off in src/shared/config.ts; signing in moves this device's streaks and name to the account.
2026-12-21 [code] Delete my account clears the game's Blobs data first; Download my data exports the name and best streaks (standing requirement 2).
