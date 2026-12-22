# Security policy

## Supported versions

| Line | Security fixes |
| --- | --- |
| Current default branch (6.3 development) | Supported |
| Older snapshots, forks and preview branches | Reproduce on the current branch |
| Wheel engine | Current workspace source until first release, then the latest published minor line |

## Private disclosure

Use GitHub's [Report a vulnerability](https://github.com/shibuyasky/options-lab/security/advisories/new) on this repository.
If that form is unavailable, request a private contact channel from [@shibuyasky](https://github.com/shibuyasky). A public contact request should contain no details of the finding.
Wait for a private channel before sharing the report. Do not put sensitive findings in issues, PRs, screenshots or public logs.

Include the affected commit or package version, component, impact, expected behavior and a minimal reproduction using synthetic data. Remove credentials, tokens, account IDs and balances. If a key was exposed, revoke it through its provider first.
The maintainer will confirm scope privately, coordinate a fix and discuss disclosure timing with the reporter.

Live broker order execution is disabled by design. Broker access is for read-only review. A Paper fill is a simulation. Treat any path that submits live orders, exposes another user's data or bypasses the paper boundary as a security issue.
