# Session Lens handoff
Author: Ethan

## Current state (December 6, 2026)
The latest public release is [1.4.0](https://github.com/Ethant35/codex-session-lens/releases/tag/v1.4.0). It is installed at `~/Applications/Codex Session Lens.app`. Main also has unreleased work. Cut a release only when Ethan asks.

The workspace is `/Users/ethantarnarider/Dev/Open source`. Work goes on a branch with a PR, Ethan as author, and is pushed as it goes. Do not stage the untracked `docs/operations 2.md` or `docs/ui-readiness 2.md`.

## Unreleased on main
1. **Usage alerts** (PR #12). These are optional token-based limits for the selected session's last-request context estimate and for per-project weekly input + output tokens. They are off by default and stored locally. Unknown or incomplete telemetry shows as Unavailable and never fires an alert. See [docs/usage-alerts.md](docs/usage-alerts.md).

## In progress, in order
2. Weekly usage export (CSV and JSON). Unknown values stay explicitly unknown.
3. Compressed archives (`.jsonl.zst`, `.jsonl.gz`) in the watched HUD cache. Real `~/.codex/sessions` has 176 `.zst` files and 20 plain files, no `.gz`. The weekly scanner already reads both formats.
4. Optional "follow latest activity" mode. It is off by default, and manual selection stays the default.

## Checks
- `npm test` runs the Node checks: 89 pass.
- Use the hidden packaged E2E only for UI changes: `npm run package:mac`, then `npm run test:e2e`. 46 pass at PR #12. Tests run with `--background` and record notifications in memory, so nothing appears on screen.
- GitHub Actions stay disabled. No paid model calls.
