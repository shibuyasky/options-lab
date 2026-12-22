# Maintainer review and release

Use PowerShell from the repository root. Review each section before running it. The branch has local changes only. No issue creation, public scoring, package publication or remote push happens during local tests.

## Review and stage the proposed files

```powershell
Set-Location C:\Users\user\projects\options-lab
if ((git branch --show-current) -ne 'feat/oss-readiness') { throw 'Check the branch' }
git status --short --untracked-files=all
git diff --check
npm.cmd run typecheck
if ($LASTEXITCODE) { throw 'Typecheck failed' }
npm.cmd test
if ($LASTEXITCODE) { throw 'Tests failed' }
npm.cmd run build
if ($LASTEXITCODE) { throw 'Build failed' }
git add -- LICENSE README.md CONTRIBUTING.md CODE_OF_CONDUCT.md SECURITY.md CHANGELOG.md .github/CODEOWNERS .github/ISSUE_TEMPLATE .github/PULL_REQUEST_TEMPLATE.md .github/dependabot.yml .github/workflows/ci.yml .github/workflows/scorecard.yml docs/GOOD-FIRST-ISSUES.md docs/OSS-RELEASE.md docs/obsidian/01-Architecture.md docs/obsidian/03-Wheel-Invariants.md docs/obsidian/04-Known-Issues-and-Changelog.md docs/obsidian/05-Handoff-Queue.md docs/obsidian/research/latest-change-report.md package.json package-lock.json packages/wheel-engine/LICENSE packages/wheel-engine/README.md packages/wheel-engine/package.json packages/wheel-engine/tsconfig.json packages/wheel-engine/src packages/wheel-engine/test scripts/test.mjs tests/wheel-engine-calendar.test.ts src/market-date.ts src/services/blackScholes.ts src/services/liveOptionEstimator.ts src/services/marketCalendar.ts src/services/marketDataEngine.ts src/services/wheelLedger.ts
if ($LASTEXITCODE) { throw 'Staging failed' }
git diff --cached --check
git diff --cached --stat
git diff --cached
```

Run `npm.cmd run audit:site`, `npm.cmd run audit:mobile`, `npm.cmd run qa:full` and `npm.cmd run agent:paper-trade -- --local` on a host that can start Chromium. Check the staged patch for sensitive content, unrelated files and generated output. Review the MIT grant and confirm a private reporting channel is accessible. Enable GitHub private vulnerability reporting in repository settings if unavailable.

## Commit and push after approval

```powershell
if ((git branch --show-current) -ne 'feat/oss-readiness') { throw 'Check the branch' }
git commit -m "Extract the wheel engine and add open source contribution and CI standards"
if ($LASTEXITCODE) { throw 'Commit failed' }
git push -u origin feat/oss-readiness
```

Review the feature branch through a pull request. The default branch at preparation time is `feat/astra-6-3-revamp`. If it changes, update the Scorecard push filter. Check the [CI runs](https://github.com/shibuyasky/options-lab/actions/workflows/ci.yml) and [Scorecard runs](https://github.com/shibuyasky/options-lab/actions/workflows/scorecard.yml) after integration. Only claim a score once the [public result](https://scorecard.dev/viewer/?uri=github.com/shibuyasky/options-lab) is visible.

## Publish the ten reviewed issue drafts

Review [all ten](GOOD-FIRST-ISSUES.md) against the current default branch and tracker before proceeding. This creates missing labels and skips exact title matches among the latest 1,000 open and closed issues. Resolve renamed or overlapping tickets manually before running the loop.

```powershell
$repo = 'shibuyasky/options-lab'
$drafts = [regex]::Matches((Get-Content docs/GOOD-FIRST-ISSUES.md -Raw -Encoding utf8), '(?ms)^## \d+\. ([^\r\n]+)\r?\n(.*?)(?=^## |\z)')
if ($drafts.Count -ne 10) { throw 'Expected 10 drafts' }
$drafts | ForEach-Object { $_.Groups[1].Value }
$labels = gh label list -R $repo --limit 1000 --json name --jq '.[].name'
if ($LASTEXITCODE) { throw 'Label lookup failed' }
foreach ($name in 'good first issue','help wanted') {
  if ($labels -notcontains $name) {
    gh label create $name -R $repo
    if ($LASTEXITCODE) { throw 'Label creation failed' }
  }
}
$existing = gh issue list -R $repo --state all --limit 1000 --json title --jq '.[].title'
if ($LASTEXITCODE) { throw 'Issue lookup failed' }
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
foreach ($draft in $drafts) {
  $title = $draft.Groups[1].Value.Trim()
  if ($existing -contains $title) { continue }
  $draft.Groups[2].Value.Trim() | gh issue create -R $repo --title $title --body-file - --label 'good first issue' --label 'help wanted'
  if ($LASTEXITCODE) { throw "Stopped at $title" }
}
```

## Prepare the package

Use a clean, reviewed checkout after the source is public. Run the root build first to create `dist`. Confirm your npm identity, rights to the package name and that 0.1.0 is unused. A registry E404 may indicate an unused name. A network error tells you nothing about availability. If a name change is needed, update the workspace, self-imports, scripts, docs and lockfile and retest before proceeding.

```powershell
npm.cmd whoami --registry=https://registry.npmjs.org/
npm.cmd view options-wheel-engine name version maintainers --registry=https://registry.npmjs.org/
npm.cmd test -w options-wheel-engine
if ($LASTEXITCODE) { throw 'Package tests failed' }
npm.cmd pack -w options-wheel-engine --dry-run
if ($LASTEXITCODE) { throw 'Manifest check failed' }
npm.cmd pack -w options-wheel-engine --pack-destination dist
if ($LASTEXITCODE) { throw 'Packing failed' }
tar -tf dist/options-wheel-engine-0.1.0.tgz
```

Inspect the archive. Only built JS and declarations under `dist/`, package metadata, README and LICENSE belong in it. Publish the same reviewed tarball once you approve the release and are ready for npm authentication.

```powershell
npm.cmd publish ./dist/options-wheel-engine-0.1.0.tgz --access public --registry=https://registry.npmjs.org/
```
