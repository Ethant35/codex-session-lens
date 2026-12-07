// Author: Ethan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../src/main/store';
import { LensService } from '../../src/main/service';

const row = (type: string, payload: unknown, at: string) => JSON.stringify({ type, payload, timestamp: at }) + '\n';
const meta = (id: string, at: string) => row('session_meta', { id }, at);
async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), 'lens-follow-')), source = join(root, 'source'), db = join(root, 'c.sqlite');
  await mkdir(source);
  await writeFile(join(source, 'a.jsonl'), meta('a', '2026-12-01T10:00:00Z'));
  await writeFile(join(source, 'b.jsonl'), meta('b', '2026-12-01T11:00:00Z'));
  let service = new LensService(new Store(db), [source]);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  await service.preferences({ onboardingCompleted: true });
  return { source, db, get service() { return service; }, reopen() { service = new LensService(new Store(db), [source]); return service; } };
}

test('follow mode is off by default and never moves a manual selection', async t => {
  const f = await fixture(t);
  assert.equal(f.service.snapshot().preferences.followLatest, false);
  await f.service.select('a');
  await appendFile(join(f.source, 'b.jsonl'), row('event_msg', { type: 'task_started' }, '2026-12-01T12:00:00Z'));
  await f.service.rescan(); await f.service.rescan();
  assert.equal(f.service.snapshot().preferences.selectedId, 'a');
});

test('follow mode tracks the most recently active session, and a manual choice turns it off', async t => {
  const f = await fixture(t);
  await f.service.select('a');
  await f.service.preferences({ followLatest: true });
  assert.equal(f.service.snapshot().preferences.selectedId, 'b');
  assert.deepEqual(f.service.snapshot().preferences.recentIds, ['a'], 'automatic moves stay out of the recent list');
  await appendFile(join(f.source, 'a.jsonl'), row('event_msg', { type: 'task_started' }, '2026-12-01T13:00:00Z'));
  await f.service.rescan();
  assert.equal(f.service.snapshot().preferences.selectedId, 'a');
  await f.service.select('b');
  assert.equal(f.service.snapshot().preferences.followLatest, false);
  await appendFile(join(f.source, 'a.jsonl'), row('event_msg', { type: 'task_complete' }, '2026-12-01T14:00:00Z'));
  await f.service.rescan();
  assert.equal(f.service.snapshot().preferences.selectedId, 'b');
});

test('follow mode persists across restart and rejects non-boolean values', async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.preferences({ followLatest: 'yes' }));
  await f.service.preferences({ followLatest: true });
  await f.service.close();
  const reopened = f.reopen();
  assert.equal(reopened.snapshot().preferences.followLatest, true);
});
