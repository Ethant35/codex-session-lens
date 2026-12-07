# Session Lens handoff
Author: Ethan

## Current state (December 6, 2026)
The latest public release is [1.4.0](https://github.com/Ethant35/codex-session-lens/releases/tag/v1.4.0). It is installed at `~/Applications/Codex Session Lens.app`. Main also has unreleased work. Cut a release only when Ethan asks.

The workspace is `/Users/ethantarnarider/Dev/Open source`. Work goes on a branch with a PR, Ethan as author, and is pushed as it goes. Do not stage the untracked `docs/operations 2.md` or `docs/ui-readiness 2.md`.

## Unreleased on main
1. **Usage alerts** (PR #12). These are optional token-based limits for the selected session's context estimate and for per-project weekly tokens. They are off by default. Unknown or incomplete telemetry shows as Unavailable and never fires an alert. See [docs/usage-alerts.md](docs/usage-alerts.md).
2. **Weekly export** (PR #13). CSV and JSON exports, or `lens weekly --export csv|json`. Unknown values stay unknown, never zero.
3. **Compressed archives in the HUD** (PR #14). The watched cache reads `.jsonl.zst` and `.jsonl.gz` with the 8 MiB record limit and read-only sources. Archive signatures are saved, so a restart skips unchanged archives. On real data the first scan took 18.5 s and later scans match `main`. See [docs/compressed-archives.md](docs/compressed-archives.md).

## Next
4. Optional "follow latest activity" mode. It is off by default, and manual selection stays the default.

## Notes and checks
- Upgrading users get a one-time archive read on the first scan after update. Their existing cache is kept.
- `npm test`: 98 pass. Hidden packaged E2E: `npm run package:mac`, then `npm run test:e2e`, 48 pass at PR #14. Tests run with `--background`. Notifications and save dialogs are stubbed in memory.
- GitHub Actions stay disabled. No paid model calls.
