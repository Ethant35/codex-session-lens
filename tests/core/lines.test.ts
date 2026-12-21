// Author: Ethan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { LineSplitter } from '../../src/main/lines';

function run(data: Buffer, cuts: number[], limit: number) {
  const lines = new LineSplitter(limit), out: (string | null)[] = [];
  let start = 0;
  for (const cut of [...new Set(cuts.map(n => n % (data.length + 1)))].sort((a, b) => a - b).concat(data.length)) {
    // Overwrite each chunk after use: a retained view of a reused read buffer would corrupt later lines.
    const chunk = Buffer.from(data.subarray(start, cut)); start = cut;
    for (const line of lines.push(chunk)) out.push(line === null ? null : line.toString('utf8'));
    chunk.fill(0x21);
    assert.ok(lines.pending <= limit);
  }
  const last = lines.finish(); if (last !== undefined) out.push(last === null ? null : last.toString('utf8'));
  return out;
}

test('any chunking yields the same lines as a whole-buffer split, with oversized lines dropped', () => {
  const text = fc.array(fc.oneof(fc.constant('\n'), fc.string({ unit: 'grapheme', maxLength: 30 })), { maxLength: 40 }).map(parts => parts.join(''));
  fc.assert(fc.property(text, fc.array(fc.nat(), { maxLength: 30 }), fc.integer({ min: 1, max: 40 }), (value, cuts, limit) => {
    const expected: (string | null)[] = value.split('\n'); if (expected.at(-1) === '') expected.pop();
    assert.deepEqual(run(Buffer.from(value), cuts, limit), expected.map(line => Buffer.byteLength(line!) > limit ? null : line));
  }), { numRuns: 500, seed: 20261221 });
});

test('a line of exactly the limit is kept and one more byte is dropped without losing the next line', () => {
  assert.deepEqual(run(Buffer.from(`${'a'.repeat(100)}\n${'b'.repeat(101)}\nnext`), [7, 64, 150], 100), ['a'.repeat(100), null, 'next']);
});
