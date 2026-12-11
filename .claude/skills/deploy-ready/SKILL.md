---
name: deploy-ready
description: Runs full pre-deployment verification using subagents and prepares the Vercel deploy command. Use when the user asks to check if the app is ready to deploy or push to production.
---
# Pre-Deployment Checklist

1. Run the `test-runner` subagent for `npm run typecheck`, `npm test`, and `npm run build`.
2. Run the `code-reviewer` subagent on the current `git diff` to catch bugs, broken selectors, or regressions.
3. Check `git status -s` and report any untracked or unintended files.
4. If everything passes, output a single copy-pasteable PowerShell block to commit and run `vercel --prod`.