# Compressed archives
Author: Ethan

Codex compresses finished rollouts in `~/.codex/sessions` to `.jsonl.zst`. On this Mac, 176 of 196 session files were `.zst`, and no `.jsonl.gz` files were present. Session Lens reads `.jsonl`, `.jsonl.zst` and `.jsonl.gz` in the watched HUD cache and in Weekly usage.

## How the HUD reads them
- Sources are opened read-only and without following symlinks. Nothing writes to them.
- Each record keeps the 8 MiB limit. A longer record is skipped and reported as "Oversized record skipped." Later records in the same archive are still read.
- An archive is read whole once. Its inode, size and modification time are saved in the cache in the same transaction as its observations, so an unchanged archive is skipped after a restart. Clear telemetry removes these records, so the next scan rereads every archive.
- When Codex replaces `x.jsonl` with `x.jsonl.zst`, the archive's records match the rows already in the cache and are not counted twice.
- An archive that cannot be decoded is reported in diagnostics, and prior data is kept. It is retried only after the file changes.
- Archive lines that do not name a tracked event are skipped without JSON parsing. This also means a malformed line that names no tracked event is not reported.

## Decoders
The Mac app uses Electron's native Zstandard decoder. CLI runtimes without native Zstandard use `/opt/homebrew/bin/zstd`, or the program named by `LENS_ZSTD_BINARY`.

## Measured cost on this Mac (December 6, 2026)
These figures come from the CLI with a temporary cache: 197 real files, including 176 archives of up to 570 MB each (848 MB decoded). The first full scan took 18.5 s at a peak RSS of 498 MB. A later scan with the same cache took 9.9 s at 376 MB. That matches unchanged `main`, which reads plain files only (9.9 s, 360 MB). Every existing session had identical totals and context after the restart. Archive files were unchanged by Lens.
