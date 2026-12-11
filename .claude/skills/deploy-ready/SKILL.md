---
name: deploy-ready
description: Runs full pre-deployment verification using subagents, pushes verified changes to GitHub, and prepares the Vercel deploy command. Use when the user asks to check if the app is ready to deploy or push to production.
---
# Pre-Deployment Checklist

1. Run the `test-runner` subagent for `npm run typecheck`, `npm test`, and `npm run build`.
2. Run the `code-reviewer` subagent on the current `git diff` to catch bugs, broken selectors, or regressions.
3. Check `git status -s` and ensure no secrets or unintended files are staged.
4. If all checks pass and there are uncommitted changes, automatically run `git add -A`, commit with a clear summary message, and run `git push` to upload to GitHub.
5. Output the final `vercel --prod` command (or run it if asked).
