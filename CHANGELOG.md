# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The 6.3 work below is tracked as development history pending a tagged release.

## [Unreleased]

### Added

- A standalone MIT wheel engine, workspace tests, community guidelines and starter tickets.
- Pull request and push CI, scheduled dependency checks and a public Scorecard workflow.

## [6.3.0] - 2026-12-22 (development milestone)

### Added

- A Paper review flow for short puts and covered calls, position management and manual expiration settlement.
- Weekly research rankings with source labels and separate handling of outstanding contracts.

### Changed

- Separated integer Eastern calendar DTE for rankings from session-close time for pricing.
- Updated mobile strike ladders and payoff navigation.

### Fixed

- Replayed explicitly linked rolls without double-counting collateral and retained exposure for unrelated trades.
- Rebuilt automatic journal entries after corrected or voided fills and kept personal notes.
- Opened the reviewed expiration in the chain and tightened stale quote handling.

[6.3.0]: https://github.com/shibuyasky/options-lab/tree/c235c62c32d993a25d1e6fc767e3c0d962851507
