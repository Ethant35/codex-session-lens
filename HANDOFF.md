# Session Lens handoff
Author: Ethan

## Current state (December 6, 2026)
The latest public release is [1.4.0](https://github.com/Ethant35/codex-session-lens/releases/tag/v1.4.0). It is installed at `~/Applications/Codex Session Lens.app`. Main also has unreleased work. Cut a release only when Ethan asks.

The workspace is `/Users/ethantarnarider/Dev/Open source`. Work goes on a branch with a PR, Ethan as author, and is pushed as it goes. Do not stage the untracked `docs/operations 2.md` or `docs/ui-readiness 2.md`.

## Unreleased on main
1. **Usage alerts** (PR #12). These are optional token-based limits for the selected session's last-request context estimate and for per-project weekly tokens. They are off by default. Unknown or incomplete telemetry shows as Unavailable and never fires an alert. See [docs/usage-alerts.md](docs/usage-alerts.md).
2. **Weekly export** (PR #13). CSV and JSON exports from the HUD, or `lens weekly --export csv|json`. Each usage value is complete, lower_bound or unknown. Unknown is never written as zero. See [docs/weekly-usage.md](docs/weekly-usage.md#export).

## Next, in order
3. Compressed archives (`.jsonl.zst`, `.jsonl.gz`) in the watched HUD cache. Real `~/.codex/sessions` has 176 `.zst` files and 20 plain files, no `.gz`. The weekly scanner already reads both formats.
4. Optional "follow latest activity" mode. It is off by default, and manual selection stays the default.

## Checks
- `npm test` runs the Node checks: 92 pass.
- Use the hidden packaged E2E only for UI changes: `npm run package:mac`, then `npm run test:e2e`. 47 pass at PR #13. Tests run with `--background`. Notifications and save dialogs are stubbed in memory, so nothing appears on screen. One launch-guard focus failure appeared once in a narrow-width test and passed on rerun.
- GitHub Actions stay disabled. No paid model calls.
