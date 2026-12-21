# Session Lens handoff
Author: Ethan

## Current state (December 21, 2026)
The latest public release is [1.4.0](https://github.com/Ethant35/codex-session-lens/releases/tag/v1.4.0). It is installed at `~/Applications/Codex Session Lens.app`. Main holds five unreleased features and no other open work. Cut a release only when Ethan asks.

The workspace is `/Users/ethantarnarider/Dev/Open source`. Work goes on a branch with a PR, Ethan as author, and is pushed as it goes. Do not stage the untracked `docs/operations 2.md` or `docs/ui-readiness 2.md`.

## Unreleased on main
1. **Usage alerts** (PR #12). These are optional token-based limits for the selected session's context estimate and for per-project weekly tokens. They are off by default. Unknown or incomplete telemetry shows as Unavailable and never fires an alert. See [docs/usage-alerts.md](docs/usage-alerts.md).
2. **Weekly export** (PR #13). CSV and JSON exports, or `lens weekly --export csv|json`. Unknown values stay unknown, never zero.
3. **Compressed archives in the HUD** (PR #14). The watched cache reads `.jsonl.zst` and `.jsonl.gz` with the 8 MiB limit and read-only sources. Restarts skip unchanged archives but keep their diagnostics. Scans use bounded memory (PR #16). See [docs/compressed-archives.md](docs/compressed-archives.md).
4. **Follow latest activity** (PR #15). The mode is off by default and labeled as the most recently active session, not the foreground chat. A manual choice turns it off. See [docs/follow-latest.md](docs/follow-latest.md).
5. **Session filters and rollups** (PR #17). Search, model and date filters, plus usage by model and day, in the HUD and in `lens sessions` and `lens rollup`. Amounts are complete, lower_bound or unknown. See [docs/search-and-rollup.md](docs/search-and-rollup.md).

## Before a release
- The first scan after an update reads every archive once: about 10–14 s and 320–350 MB peak RSS in the app's runtime on this Mac's 3.3 GB. It was 493–550 MB before PR #16.
- The alert notifications have not been seen on screen. Tests stub them. A signed build should confirm that macOS shows one.
- A release still needs its own signing, notarization and public-download checks.

## Checks
- `npm test`: 117 pass. Hidden packaged E2E: `npm run package:mac`, then `npm run test:e2e`, 51 pass at PR #17. Tests run with `--background`. Notifications and save dialogs are stubbed in memory.
- GitHub Actions stay disabled. No paid model calls.
