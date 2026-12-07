// Author: Ethan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanWeekly } from '../../src/main/weekly';
import { csvColumns, weeklyCsv, weeklyExport } from '../../src/weekly-export';

const u = (input: number, output: number, cached = 0) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: cached });
const meta = (id: string, cwd: string, extra = {}) => ({ type: 'session_meta', ordinal: 0, timestamp: '2026-11-03T11:00:00Z', payload: { id, cwd, ...extra } });
const token = (time: string, total: unknown, latest: unknown) => ({ type: 'event_msg', timestamp: time, payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: latest } } });
const write = (dir: string, name: string, rows: unknown[]) => writeFile(join(dir, name), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
// Minimal RFC 4180 parser for round-trip checks.
function parse(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; } else cell += c;
  }
  return rows;
}

test('export keeps unknown usage unknown, splits root and child sessions, and round-trips CSV', async t => {
  const d = await mkdtemp(join(tmpdir(), 'lens-export-')); t.after(() => rm(d, { recursive: true, force: true }));
  await write(d, 'parent.jsonl', [meta('parent', '/x/=SUM(A1)'), token('2026-11-03T12:00:00Z', u(100, 10, 40), u(100, 10, 40))]);
  await write(d, 'child.jsonl', [meta('child', '/x/=SUM(A1)', { parent_thread_id: 'parent' }), token('2026-11-03T13:00:00Z', u(30, 3), u(30, 3))]);
  // Initial cumulative with no last-request evidence: usage is unknown, not zero.
  await write(d, 'mystery.jsonl', [meta('mystery', '/y/other, "project"'), token('2026-11-03T12:00:00Z', u(500, 50), null)]);
  const report = await scanWeekly([d], '2026-11-02', '2026-11-08', { timeZone: 'UTC' });
  const data = weeklyExport(report);
  assert.equal(data.startDate, '2026-11-02'); assert.equal(data.endDate, '2026-11-08');
  const sessions = data.projects.flatMap(p => p.sessions);
  const mystery = sessions.find(s => s.id === 'mystery')!;
  assert.deepEqual(mystery.own, { status: 'unknown', observed: null });
  const other = data.projects.find(p => p.sessions.some(s => s.id === 'mystery'))!;
  assert.equal(other.all.status, 'unknown'); assert.equal(other.all.observed, null);
  const main = data.projects.find(p => p.sessions.some(s => s.id === 'parent'))!;
  assert.deepEqual(main.rootSessions, { status: 'complete', observed: { input: 100, output: 10, cached: 40 } });
  assert.deepEqual(main.childSessions, { status: 'complete', observed: { input: 30, output: 3, cached: 0 } });
  assert.deepEqual(sessions.find(s => s.id === 'parent')!.descendants.observed, { input: 30, output: 3, cached: 0 });
  assert.equal(sessions.find(s => s.id === 'child')!.role, 'child');
  assert.equal(data.totals.all.status, 'lower_bound', 'one unknown session makes the grand total a lower bound');
  assert.deepEqual(data.totals.all.observed, { input: 130, output: 13, cached: 40 });
  assert.equal(data.coverage.complete, false);

  const rows = parse(weeklyCsv(data));
  assert.deepEqual(rows[0], [...csvColumns]);
  assert.ok(rows.slice(1).every(r => r.length === csvColumns.length));
  const col = (r: string[], name: typeof csvColumns[number]) => r[csvColumns.indexOf(name)];
  const mysteryRow = rows.find(r => col(r, 'session_id') === 'mystery')!;
  assert.equal(col(mysteryRow, 'usage_status'), 'unknown');
  assert.deepEqual(['input', 'output', 'cached_input'].map(c => col(mysteryRow, c as any)), ['unknown', 'unknown', 'unknown']);
  assert.equal(col(mysteryRow, 'project_label'), 'other, "project"');
  const parentRow = rows.find(r => col(r, 'session_id') === 'parent')!;
  assert.equal(col(parentRow, 'project_label'), "'=SUM(A1)", 'formula-like text is guarded');
  assert.equal(col(parentRow, 'role'), 'root'); assert.equal(col(parentRow, 'parent_id'), '');
  assert.equal(col(parentRow, 'descendants_input'), '30');
  const reportRow = rows.find(r => col(r, 'row_type') === 'report')!;
  assert.equal(col(reportRow, 'usage_status'), 'lower_bound');
  assert.equal(col(reportRow, 'child_sessions_input'), '30');
  assert.ok(!JSON.stringify(data).includes('/x/'), 'full paths are not exported');
});

test('empty complete range exports known zero; unreadable source exports unknown', async t => {
  const d = await mkdtemp(join(tmpdir(), 'lens-export-empty-')); t.after(() => rm(d, { recursive: true, force: true }));
  const empty = weeklyExport(await scanWeekly([d], '2026-11-02', '2026-11-08', { timeZone: 'UTC' }));
  assert.deepEqual(empty.totals.all, { status: 'complete', observed: { input: 0, output: 0, cached: 0 } });
  const missing = weeklyExport(await scanWeekly([join(d, 'absent')], '2026-11-02', '2026-11-08', { timeZone: 'UTC' }));
  assert.deepEqual(missing.totals.all, { status: 'unknown', observed: null });
  const row = parse(weeklyCsv(missing))[1];
  assert.equal(row[csvColumns.indexOf('input')], 'unknown');
});
