// Author: Ethan
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ingestor } from '../../src/main/ingestion';
import { Store } from '../../src/main/store';

const record = (type: string, payload: unknown, second = 0) => JSON.stringify({ timestamp: `2026-10-22T10:00:${String(second).padStart(2, '0')}.000Z`, type, payload });
const count = (id: string, input: number, second: number) => record('event_msg', { type: 'token_count', thread_id: id, info: {
  total_token_usage: { input_tokens: input, output_tokens: 20, cached_input_tokens: 5 },
  last_token_usage: { input_tokens: 10, output_tokens: 2, cached_input_tokens: 1, total_tokens: 12 }, model_context_window: 1000 } }, second);
const rollout = (id: string, extra: string[] = []) => [record('session_meta', { id, cwd: '/synthetic/project-folder' }), record('turn_context', { model: 'gpt-test' }, 1), count(id, 100, 2), ...extra, count(id, 250, 9)].join('\n') + '\n';
const zstd = '/opt/homebrew/bin/zstd';

async function fixture(t: { after(fn: () => unknown): void }) {
  const root = await mkdtemp(join(tmpdir(), 'lens-compressed-'));
  const source = join(root, 'source'); await mkdir(source);
  // Count decoder launches through a wrapper. Node builds without native zstd use it.
  const log = join(root, 'decodes.log'), wrapper = join(root, 'zstd-wrapper.sh');
  await writeFile(wrapper, `#!/bin/sh\necho x >> "${log}"\nexec ${zstd} "$@"\n`); await chmod(wrapper, 0o755);
  const previous = process.env.LENS_ZSTD_BINARY; process.env.LENS_ZSTD_BINARY = wrapper;
  const store = new Store(join(root, 'data', 'telemetry.sqlite'));
  t.after(async () => { store.close(); if (previous === undefined) delete process.env.LENS_ZSTD_BINARY; else process.env.LENS_ZSTD_BINARY = previous; await rm(root, { recursive: true, force: true }); });
  const decodes = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).length;
  return { root, source, store, decodes };
}
const compress = (plain: string, out: string) => execFileSync(zstd, ['-q', '-f', plain, '-o', out]);

test('zst and gz archives match plain JSONL and a recompressed rollout is not counted twice', async t => {
  const f = await fixture(t);
  const text = rollout('arch-zst'), plain = join(f.source, 'rollout-a.jsonl');
  await writeFile(plain, text);
  const ingestor = new Ingestor(f.store); await ingestor.scan([f.source]);
  const before = structuredClone(ingestor.sessions.get('arch-zst'));
  assert.deepEqual(before?.total, { input: 250, output: 20, cached: 5 });
  // Codex replaces a finished rollout with its .zst copy; both may briefly coexist.
  compress(plain, plain + '.zst'); await ingestor.scan([f.source]);
  await rm(plain); await ingestor.scan([f.source]);
  const after = ingestor.sessions.get('arch-zst')!;
  assert.deepEqual(after.total, before!.total); assert.deepEqual(after.latest, before!.latest);
  assert.deepEqual(after.context, before!.context); assert.equal(after.model, 'gpt-test');
  assert.equal(ingestor.errors.size, 0, [...ingestor.errors.values()].join('; '));
  await writeFile(join(f.source, 'rollout-b.jsonl.gz'), gzipSync(rollout('arch-gz')));
  await ingestor.scan([f.source]);
  assert.deepEqual(ingestor.sessions.get('arch-gz')?.total, { input: 250, output: 20, cached: 5 });
  assert.equal(ingestor.sessions.get('arch-gz')?.provenance?.file, 'rollout-b.jsonl.gz');
  // A cold cache built only from archives reaches the same projection.
  const cold = new Store(join(f.root, 'cold.sqlite')); t.after(() => cold.close());
  const fresh = new Ingestor(cold); await fresh.scan([f.source]);
  assert.deepEqual(fresh.sessions.get('arch-zst')?.total, before!.total);
});

test('unchanged archives are not decoded again; a changed archive is reread; sources stay unchanged', async t => {
  const f = await fixture(t); const plain = join(f.root, 'c.jsonl'), archive = join(f.source, 'c.jsonl.zst');
  await writeFile(plain, rollout('arch-skip')); compress(plain, archive);
  const bytes = await readFile(archive);
  const ingestor = new Ingestor(f.store);
  for (let i = 0; i < 4; i++) await ingestor.scan([f.source]);
  const native = typeof (await import('node:zlib') as any).createZstdDecompress === 'function';
  if (!native) assert.equal(await f.decodes(), 1);
  assert.deepEqual(await readFile(archive), bytes);
  await writeFile(plain, rollout('arch-skip') + count('arch-skip', 600, 12) + '\n'); compress(plain, archive);
  await utimes(archive, new Date(), new Date(Date.now() + 5000));
  await ingestor.scan([f.source]);
  assert.equal(ingestor.sessions.get('arch-skip')?.total?.input, 600);
  if (!native) assert.equal(await f.decodes(), 2);
});

test('a broken archive is reported, keeps prior data and is retried only after it changes', async t => {
  const f = await fixture(t); const archive = join(f.source, 'bad.jsonl.zst');
  await writeFile(join(f.source, 'good.jsonl'), rollout('arch-good'));
  await writeFile(archive, 'not a zstd frame');
  const ingestor = new Ingestor(f.store);
  await ingestor.scan([f.source]); await ingestor.scan([f.source]); await ingestor.scan([f.source]);
  assert.match([...ingestor.errors.values()].join('|'), /compressed telemetry archive could not be decoded/);
  assert.deepEqual(ingestor.sessions.get('arch-good')?.total, { input: 250, output: 20, cached: 5 });
  const native = typeof (await import('node:zlib') as any).createZstdDecompress === 'function';
  if (!native) assert.equal(await f.decodes(), 1, 'failed archive is not re-decoded every scan');
  assert.equal(await readFile(archive, 'utf8'), 'not a zstd frame');
  const plain = join(f.root, 'fixed.jsonl'); await writeFile(plain, rollout('arch-fixed')); compress(plain, archive);
  await ingestor.scan([f.source]);
  assert.equal(ingestor.sessions.get('arch-fixed')?.total?.input, 250);
  assert.doesNotMatch([...ingestor.errors.values()].join('|'), /compressed telemetry archive/);
});

test('archives keep the 8 MiB record limit and still read later records', async t => {
  const f = await fixture(t);
  const huge = record('event_msg', { type: 'agent_message', message: 'x'.repeat(8 * 1024 * 1024 + 10) }, 3);
  await writeFile(join(f.source, 'big.jsonl.gz'), gzipSync(rollout('arch-big', [huge])));
  const ingestor = new Ingestor(f.store); await ingestor.scan([f.source]);
  assert.ok([...ingestor.errors.values()].includes('Oversized record skipped.'));
  assert.deepEqual(ingestor.sessions.get('arch-big')?.total, { input: 250, output: 20, cached: 5 });
});

test('a restart skips committed archives, labels still resolve, and Clear telemetry forces a reread', async t => {
  const f = await fixture(t); const plain = join(f.root, 'r.jsonl'), archive = join(f.source, 'r.jsonl.zst');
  await writeFile(plain, rollout('arch-restart')); compress(plain, archive);
  const first = new Ingestor(f.store, () => true); await first.scan([f.source]);
  const native = typeof (await import('node:zlib') as any).createZstdDecompress === 'function';
  const decodes = await f.decodes();
  // A new Ingestor models an app restart over the same cache.
  const second = new Ingestor(f.store, () => true); await second.scan([f.source]);
  assert.deepEqual(second.sessions.get('arch-restart')?.total, { input: 250, output: 20, cached: 5 });
  assert.equal(f.store.decorateSessions([...second.sessions.values()])[0].projectLabel, 'project-folder');
  if (!native) assert.equal(await f.decodes(), decodes + 1, 'restart decodes only the header for labels');
  const unlabeled = new Ingestor(f.store, () => false); await unlabeled.scan([f.source]);
  if (!native) assert.equal(await f.decodes(), decodes + 1, 'no decode at all without labels');
  f.store.clear({ theme: 'system', compact: true, alwaysOnTop: false, directories: [f.source], selectedId: null, recentIds: [], paused: true });
  assert.equal(f.store.archive(archive), null);
  const after = new Ingestor(f.store); await after.scan([f.source]);
  assert.deepEqual(after.sessions.get('arch-restart')?.total, { input: 250, output: 20, cached: 5 });
});

test('a cancelled archive read is not recorded as ingested', async t => {
  const f = await fixture(t); const plain = join(f.root, 's.jsonl'), archive = join(f.source, 's.jsonl.zst');
  await writeFile(plain, rollout('arch-stop', Array.from({ length: 3000 }, (_, i) => count('arch-stop', 100 + i, 3)))); compress(plain, archive);
  const ingestor = new Ingestor(f.store);
  // Stop inside the first saved batch. An earlier stop ends the scan before it opens the archive.
  const stage = f.store.stageScan.bind(f.store); let batches = 0;
  f.store.stageScan = rows => { batches++; ingestor.stop(); stage(rows); };
  await ingestor.scan([f.source]).catch(() => undefined);
  assert.equal(batches, 1, 'the scan was cancelled while it read the archive');
  assert.equal(f.store.archive(archive), null);
});

test('a restart that skips an archive still reports records it could not read', async t => {
  const f = await fixture(t);
  const huge = record('event_msg', { type: 'agent_message', message: 'x'.repeat(8 * 1024 * 1024 + 10) }, 3);
  await writeFile(join(f.source, 'big.jsonl.gz'), gzipSync(rollout('arch-issue', [huge, '{"type":"token_count" broken'])));
  const first = new Ingestor(f.store); await first.scan([f.source]);
  assert.deepEqual([...first.errors.values()].sort(), ['Malformed JSON record skipped.', 'Oversized record skipped.']);
  const second = new Ingestor(f.store); await second.scan([f.source]);
  assert.deepEqual([...second.errors].sort(), [...first.errors].sort());
  assert.equal(f.store.incompleteCoverage(), true, 'coverage stays incomplete after a restart');
});

test('an event name is found wherever it falls in a long archive record', async t => {
  const f = await fixture(t);
  // Sweep the name across the 64 KiB search-window edge. The large field precedes the event type.
  const rows = Array.from({ length: 60 }, (_, i) => JSON.stringify({ timestamp: `2026-10-22T11:00:${String(i).padStart(2, '0')}.000Z`, pad: 'p'.repeat(65_440 + i), type: 'compacted', payload: {} }));
  await writeFile(join(f.source, 'edge.jsonl.gz'), gzipSync(rollout('arch-edge', rows)));
  const ingestor = new Ingestor(f.store); await ingestor.scan([f.source]);
  assert.equal(ingestor.sessions.get('arch-edge')?.compactions.length, 60);
});
