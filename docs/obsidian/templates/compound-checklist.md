---
title: compound-checklist
updated: 2026-12-12
owner: shared
tags: [options-lab, template, sprint]
---

# Sprint-end compounding checklist
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · [[05-Handoff-Queue]]

Run this at the end of every sprint or PR. Prompt: *"Run docs/obsidian/templates/compound-checklist.md"*. It takes about 5 minutes; each step writes at most a few lines.

## 1. Detect drift
```sh
git diff --stat <last-sprint-sha>..HEAD
git diff --name-only <last-sprint-sha>..HEAD -- api src/services database public/components
```
- [ ] Did routes, services, tables, RLS or the module layout change? Update [[01-Architecture]].
- [ ] Did scoring, DTE, delta, freshness, feeds, cost basis or ticket code change? Compare it with every row of [[03-Wheel-Invariants]] and fix the note or the code. Never leave them disagreeing.
- [ ] Did auth, origin, deploy or broker OAuth change? Update [[02-Auth-and-Preview]].

## 2. Log it (3 lines) in [[04-Known-Issues-and-Changelog]]
Add this at the top of the changelog, below "Open issues":
```md
## YYYY-MM-DD · <agent> · <sprint name> `<sha>`
- Changed: <what, which commits>
- Evidence: <typecheck/test pass-fail-skip counts, audit error counts, Preview URL>
- Open: <new edge cases, postmortem one-liner, anything unverified>
```
- [ ] Add new bugs or edge cases to "Open issues". Remove fixed ones.

## 3. Rotate the queue in [[05-Handoff-Queue]]
- [ ] Move finished items to **Done** with the date and agent.
- [ ] Put code to review in **Ready for Opus Review**, and tasks to implement in **Ready for Astra**.
- [ ] Queue the next highest-value task: open findings first, then [[research/01-market-benchmark-roadmap]] in rank order.
- [ ] Update the **Code owner** line if ownership changes.
- [ ] Set `updated:` in every note you touched.

## 4. Guardrails
- [ ] Every note is under 120 lines (`wc -l docs/obsidian/*.md`). `CLAUDE.md` and `AGENTS.md` are identical and under 60 lines.
- [ ] Stage only your own files (`git add <paths>`) and never secrets.
