# Compressed archives
Author: Ethan

Codex compresses finished rollouts in `~/.codex/sessions` to `.jsonl.zst`. On this Mac, 176 of 196 session files were `.zst`, and no `.jsonl.gz` files were present. Session Lens reads `.jsonl`, `.jsonl.zst` and `.jsonl.gz` in the watched HUD cache and in Weekly usage.

## How the HUD reads them
- Sources are opened read-only and without following symlinks. Nothing writes to them.
- Each record keeps the 8 MiB limit. A longer record is skipped and reported as "Oversized record skipped." Later records in the same archive are still read.
- An archive is read whole once. Its inode, size and modification time are saved in the cache in the same transaction as its observations, so an unchanged archive is skipped after a restart. Clear telemetry removes these records, so the next scan rereads every archive.
- When Codex replaces `x.jsonl` with `x.jsonl.zst`, the archive's records match the rows already in the cache and are not counted twice.
- An archive that cannot be decoded is reported in diagnostics, and prior data is kept. It is retried only after the file changes.
- Skipped and malformed records in an archive are saved as diagnostics with its signature. A restart that skips the archive still reports them, and coverage stays incomplete.
- Archive lines that do not name a tracked event are skipped without JSON parsing. This also means a malformed line that names no tracked event is not reported.

## Decoders
The Mac app uses Electron's native Zstandard decoder. CLI runtimes without native Zstandard use `/opt/homebrew/bin/zstd`, or the program named by `LENS_ZSTD_BINARY`.

## Memory
Archives and plain files share one line reader. It splits raw bytes and reuses one buffer, which grows to at most the 8 MiB record limit. Long archive records are searched in 64 KiB windows and are decoded only when they name a tracked event. JavaScript heap use does not follow file size: the full scan below also completes with a 32 MB old-space cap.

## Measured cost on this Mac (December 21, 2026)
A frozen copy of 379 real files (188 plain, 191 `.zst`, 3.3 GB on disk, largest archive 848 MB decoded) was scanned with a temporary cache. Each cell gives the range of three runs, alternating old and new code. The Electron "after" cells also include one run of the final build. Other work was running, so read the times as approximate.

| Runtime and phase | Before: peak RSS | After: peak RSS | Before: time | After: time |
| --- | --- | --- | --- | --- |
| App runtime (Electron), first scan | 493–550 MB | 318–352 MB | 20.6–22.6 s | 9.5–13.7 s |
| App runtime (Electron), restart | 358–378 MB | 234–289 MB | 5.8–6.4 s | 1.3–1.7 s |
| Node CLI, first scan | 539–561 MB | 285–303 MB | 23.5–24.2 s | 10.2–11.8 s |
| Node CLI, restart | 361–375 MB | 189–190 MB | 11.4–14.9 s | 1.9–2.4 s |

Every session was identical before and after, and an existing cache gained no duplicate rows. The Electron runs used the app's runtime in Node mode, without a window, so the full app adds its own window and renderer memory. Repeat with `node scripts/measure-scan.mjs --source=COPY [--electron]`.
