// Author: Ethan
// Bounded line splitting over raw bytes. 0x0A never occurs inside a UTF-8
// sequence, so lines can be cut before decoding. One buffer is reused for every
// line that spans chunks, so memory follows the record limit, not the file size.
import type { FileHandle } from 'node:fs/promises';

/** A complete line, or null when the line exceeded the limit and was discarded. */
export type Line = Buffer | null;

export class LineSplitter {
  private held = Buffer.allocUnsafeSlow(64 * 1024);
  private size = 0;
  constructor(private limit: number, public dropping = false) {}
  /** Bytes held for a line whose newline has not arrived. */
  get pending() { return this.size; }
  /** Yielded buffers are views. They are valid only until the next iteration. */
  *push(chunk: Buffer): Generator<Line> {
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf(10, start), end = newline < 0 ? chunk.length : newline;
      if (!this.dropping && this.size + end - start > this.limit) { this.dropping = true; this.size = 0; }
      if (newline < 0) { if (!this.dropping) this.hold(chunk, start, end); return; }
      let line: Line = null;
      if (!this.dropping) {
        if (this.size) { this.hold(chunk, start, end); line = this.held.subarray(0, this.size); }
        else line = chunk.subarray(start, end);
      }
      this.size = 0; this.dropping = false; start = newline + 1;
      yield line;
    }
  }
  /** The unterminated last line. Returns undefined when nothing is pending. */
  finish(): Line | undefined {
    if (this.dropping) { this.dropping = false; return null; }
    if (!this.size) return undefined;
    const line = this.held.subarray(0, this.size); this.size = 0; return line;
  }
  private hold(chunk: Buffer, start: number, end: number) {
    const needed = this.size + end - start;
    if (needed > this.held.length) {
      const grown = Buffer.allocUnsafeSlow(Math.min(this.limit, Math.max(needed, this.held.length * 2)));
      this.held.copy(grown, 0, 0, this.size); this.held = grown;
    }
    chunk.copy(this.held, this.size, start, end); this.size = needed;
  }
}

/** Read a byte range through one reused buffer. Each yielded view is valid until the next iteration. */
export async function* readRange(file: FileHandle, start: number, end: number): AsyncGenerator<Buffer> {
  const buffer = Buffer.allocUnsafeSlow(Math.max(1, Math.min(256 * 1024, end - start)));
  for (let offset = start; offset < end;) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, end - offset), offset);
    if (!bytesRead) return;
    offset += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

// Search small latin1 windows, so a long line never becomes one large string. The overlap covers a name split across windows.
const WINDOW = 64 * 1024, OVERLAP = 32;
/** Test raw line bytes for any of these quoted event names (at most 30 characters each), without decoding or parsing the line. */
export function eventFilter(names: string[]): (line: Buffer) => boolean {
  const pattern = new RegExp(`"(?:${names.join('|')})"`);
  return line => {
    for (let start = 0; start < line.length; start += WINDOW - OVERLAP)
      if (pattern.test(line.toString('latin1', start, Math.min(line.length, start + WINDOW)))) return true;
    return false;
  };
}
