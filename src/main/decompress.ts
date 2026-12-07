// Author: Ethan
// Shared read-only decoding for compressed Codex rollouts (.jsonl.zst, .jsonl.gz).
// The caller's file handle is opened O_RDONLY; nothing here writes to a source.
import { spawn, type ChildProcess } from 'node:child_process';
import type { FileHandle } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import * as zlib from 'node:zlib';

export const sourcePattern = /\.jsonl(?:\.zst|\.gz)?$/;
export const isCompressed = (path: string) => /\.jsonl\.(?:zst|gz)$/.test(path);

export interface Decoded { stream: Readable; done: Promise<void>; stop(): void }

/** Decode a whole compressed source from an open handle. Await `done` after draining `stream`. */
export function decodeCompressed(file: FileHandle, path: string): Decoded {
  const input = file.createReadStream({ autoClose: false, highWaterMark: 65536 });
  let stream: Readable; let child: ChildProcess | undefined; let done = Promise.resolve();
  if (path.endsWith('.gz')) stream = input.pipe(zlib.createGunzip());
  else {
    const native = (zlib as any).createZstdDecompress;
    if (native) stream = input.pipe(native());
    else {
      // Node runtimes without native Zstandard use the local zstd program.
      input.destroy();
      const binary = process.env.LENS_ZSTD_BINARY || '/opt/homebrew/bin/zstd';
      child = spawn(binary, ['-dc', '--no-progress'], { stdio: [file.fd, 'pipe', 'ignore'] });
      done = new Promise<void>((resolve, reject) => { child!.on('error', reject); child!.on('close', code => code === 0 ? resolve() : reject(new Error('compressed source failed'))); });
      void done.catch(() => {}); // Attach now; the caller awaits the same rejection after draining.
      stream = child.stdout!;
    }
  }
  if (!child) input.on('error', (error: Error) => stream.destroy(error));
  return { stream, done, stop: () => { stream.destroy(); input.destroy(); child?.kill('SIGTERM'); } };
}
