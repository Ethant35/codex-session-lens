# Session Lens handoff
Author: Ethan

## Current state (December 21, 2026)
The latest public release is [1.4.0](https://github.com/Ethant35/codex-session-lens/releases/tag/v1.4.0), installed at `~/Applications/Codex Session Lens.app`. Main holds the unreleased work below, and no other work is open. Cut a release only when Ethan asks.

Work in `/Users/ethantarnarider/Dev/Open source/codex-session-lens`, on a branch with a PR and Ethan as author. Use rebase merges. Stage explicit paths, and never the untracked " 2" duplicate files.

That checkout also has uncommitted `package.json` and `package-lock.json` edits (vite 8.3.5 to 8.4.3, December 14). Their origin is unknown. They are not on main and were not tested. Ethan decides whether to keep them.

## Unreleased on main
- **Usage alerts** (PR #12): optional token limits, off by default. [Guide](docs/usage-alerts.md)
- **Weekly export** (PR #13): CSV and JSON. [Guide](docs/weekly-usage.md#export)
- **Compressed archives in the HUD** (PRs #14, #16): bounded memory, and diagnostics survive a restart. [Guide and benchmark](docs/compressed-archives.md)
- **Follow latest activity** (PR #15): off by default. [Guide](docs/follow-latest.md)
- **Session filters and usage by model and day** (PR #17): HUD, `lens sessions` and `lens rollup`. [Guide](docs/search-and-rollup.md)

Unknown or incomplete usage is never shown as zero in any of these.

## Verified offline
From a clean clone (PR #18): `npm test` 118 pass; hidden packaged `npm run test:e2e` 54 pass. The 1.4.0 upgrade and rollback spec and the reinstall spec also pass, using unsigned builds of main.

The first scan after an update reads every archive once: about 10-14 s and 320-350 MB peak RSS in the app's runtime for 3.3 GB. It was 493-550 MB.

## Deferred: needs Ethan or a release
- See a real usage-alert notification on screen. Tests record notifications instead of showing them.
- SL-11 (`npm run test:e2e:real`) makes a paid model call. SL-12, in the same file, needs the Codex desktop app running.
- `tests/migration.spec.ts` (v1.0.0 data) shows a window.
- Peak memory of the full app window during a first scan. The benchmark ran the app's runtime without a window.
- Version bump, signing, notarization and public-download checks.

GitHub Actions stay disabled.
