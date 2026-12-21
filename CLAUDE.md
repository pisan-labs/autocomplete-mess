# autocomplete-mess: instructions for sessions working here

A HintWise app: https://autocomplete-mess.hintwise.org (option B, its own
repository; claude-built-apps `docs/new-app-guide.md`). It joins the HintWise
workflow (pisan-labs/hintwise-workflow) through PManager: read HANDOFF.md first.

- **Before every commit:** `npm run lint && npm run typecheck && npm run coverage && npm run build`, and `npm run e2e` when the page or the API changed. Coverage stays at 85% or more.
- **Never deploy, merge to main, or touch Netlify, DNS or Supabase.** PManager releases this app (HintWise CHARTER.md, "Working sessions outside the roles"). Work on a branch; open a pull request only when the owner asks.
- **Answers never reach the browser.** Sentences live in `data/*.json` and are imported only by the function (`netlify/functions/lib/puzzles.ts`). `test/data.test.ts` checks every sentence and that `src/` never imports them.
- **Platform copies are byte for byte:** the footer in `index.html`, `public/hw-events.js`, `src/lib/hw-theme.js`. Never edit, lint-fix or format them; `test/platform-copies.test.ts` pins their sha256.
- **No model names** in any file, commit or pull request.
- **Commits:** Conventional Commits, e.g. `feat(game): ...`, `fix(api): ...`, `docs: ...`; end with `Co-Authored-By: Claude <noreply@anthropic.com>`.
- **CHANGES.md** is append-only: `YYYY-MM-DD [type] description`, one line each.
