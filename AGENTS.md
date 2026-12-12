# Options Lab (`options-lab`)

## Stack & Architecture
- Frontend: Vanilla JS/HTML/CSS in `public/` (`app.js`, `index.html`, `styles.css`, `autopilot.js`, `components/wheelTerminal.js`)
- Backend: TypeScript services in `src/services/` (`autopilot.ts`, `tradeProposals.ts`, `snaptrade.ts`)
- Deployment: Vercel (`vercel --prod`), Neon Postgres (RLS via `app.session_hash`), SnapTrade brokerage sync

## Working Rules
- Delegate file searches to the `Explore` (haiku) agent, test/build runs to `test-runner` (haiku), and diff reviews to `code-reviewer` (sonnet).
- Always run `npm run typecheck`, `npm test`, and `npm run build` before finishing a task.
- Never remove SnapTrade stale-credential auto-recovery in `src/services/snaptrade.ts` or live brokerage sync UI indicators.
- After `npm run typecheck`, `npm test`, and `npm run build` all pass, automatically stage changes (`git add -A`), commit with a concise message, and push to the current GitHub branch (`git push`). Never push if any check fails.