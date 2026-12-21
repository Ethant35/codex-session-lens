// Author: Ethan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanWeekly } from '../../src/main/weekly';
import { rollupForModel, RollupBuilder, type Rollup } from '../../src/rollup';

const u = (input: number, output: number, cached = 0) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: cached });
const row = (timestamp: string, type: string, payload: unknown) => JSON.stringify({ timestamp, type, payload });
const meta = (id: string) => row('2026-11-01T00:00:00Z', 'session_meta', { id, cwd: '/x/p' });
const model = (name: string | undefined, at = '2026-11-01T00:00:00Z') => row(at, 'turn_context', { model: name });
const count = (at: string, total: unknown, latest: unknown) => row(at, 'event_msg', { type: 'token_count', info: { total_token_usage: total, last_token_usage: latest } });
async function scan(t: any, files: Record<string, string[]>, end = '2026-11-08') {
  const d = await mkdtemp(join(tmpdir(), 'lens-rollup-')); t.after(() => rm(d, { recursive: true, force: true }));
  for (const [name, rows] of Object.entries(files)) await writeFile(join(d, name), rows.join('\n') + '\n');
  return scanWeekly([d], '2026-11-02', end, { timeZone: 'UTC' });
}
const day = (r: Rollup, date: string | null) => r.days.find(d => d.date === date)!;
const total = (values: { usage: { observed: { input: number; output: number; cached: number } | null } }[]) => values.reduce((a, v) => ({ input: a.input + (v.usage.observed?.input ?? 0), output: a.output + (v.usage.observed?.output ?? 0), cached: a.cached + (v.usage.observed?.cached ?? 0) }), { input: 0, output: 0, cached: 0 });

test('usage follows the model in effect for each request, by day, and reconciles with the report', async t => {
  const r = await scan(t, { 'a.jsonl': [meta('a'), model('gpt-a'), count('2026-11-03T10:00:00Z', u(100, 10, 40), u(100, 10, 40)), model('gpt-b'),
    count('2026-11-03T11:00:00Z', u(150, 15, 50), u(50, 5, 10)), count('2026-11-05T11:00:00Z', u(170, 17, 50), u(20, 2))] });
  assert.deepEqual(r.gaps, []);
  assert.deepEqual(r.rollup.models, [
    { model: 'gpt-a', usage: { status: 'complete', observed: { input: 100, output: 10, cached: 40 } } },
    { model: 'gpt-b', usage: { status: 'complete', observed: { input: 70, output: 7, cached: 10 } } }]);
  assert.equal(r.rollup.days.length, 7);
  assert.deepEqual(day(r.rollup, '2026-11-03').usage.observed, { input: 150, output: 15, cached: 50 });
  assert.deepEqual(day(r.rollup, '2026-11-04').usage, { status: 'complete', observed: { input: 0, output: 0, cached: 0 } }, 'a fully covered idle day is a known zero');
  assert.deepEqual(total(r.rollup.models), r.totals); assert.deepEqual(total(r.rollup.days), r.totals);
  const onlyA = rollupForModel(r.rollup, 'gpt-a');
  assert.deepEqual(onlyA.models.map(m => m.model), ['gpt-a']);
  assert.deepEqual(day(onlyA, '2026-11-05').usage, { status: 'complete', observed: { input: 0, output: 0, cached: 0 } });
});

test('gaps turn idle days unknown and observed days into lower bounds, never zero', async t => {
  const r = await scan(t, { 'a.jsonl': [meta('a'), model('gpt-a'), count('2026-11-03T10:00:00Z', u(10, 1), u(10, 1))],
    'b.jsonl': [meta('b'), model('gpt-b'), count('2026-11-04T10:00:00Z', u(500, 50), null)] });
  assert.equal(r.rollup.complete, false);
  assert.deepEqual(r.rollup.models.find(m => m.model === 'gpt-b')!.usage, { status: 'unknown', observed: null });
  assert.equal(day(r.rollup, '2026-11-03').usage.status, 'lower_bound');
  assert.deepEqual(day(r.rollup, '2026-11-04').usage, { status: 'unknown', observed: null });
  assert.deepEqual(day(r.rollup, '2026-11-07').usage, { status: 'unknown', observed: null });
  assert.deepEqual(day(rollupForModel(r.rollup, 'gpt-a'), '2026-11-07').usage, { status: 'unknown', observed: null });
});

test('usage without a model stays in an unknown-model group and makes named models lower bounds', async t => {
  const r = await scan(t, { 'a.jsonl': [meta('a'), count('2026-11-03T10:00:00Z', u(10, 1), u(10, 1)), model('gpt-a'), count('2026-11-03T11:00:00Z', u(30, 3), u(20, 2)), model(undefined), count('2026-11-03T12:00:00Z', u(35, 4), u(5, 1))] });
  assert.deepEqual(r.rollup.models, [{ model: 'gpt-a', usage: { status: 'lower_bound', observed: { input: 20, output: 2, cached: 0 } } },
    { model: null, usage: { status: 'complete', observed: { input: 15, output: 2, cached: 0 } } }]);
  assert.equal(day(r.rollup, '2026-11-03').usage.status, 'complete', 'the day total itself is fully known');
  assert.deepEqual(total(r.rollup.models), r.totals);
});

test('a cumulative jump across a model switch or midnight assigns only the last request', async t => {
  const r = await scan(t, { 'a.jsonl': [meta('a'), model('gpt-a'), count('2026-11-03T10:00:00Z', u(100, 10), u(100, 10)), model('gpt-b'), count('2026-11-04T10:00:00Z', u(300, 30), u(20, 2))] });
  assert.deepEqual(r.totals, { input: 300, output: 30, cached: 0 });
  assert.deepEqual(day(r.rollup, null).models, [{ model: null, usage: { status: 'complete', observed: { input: 180, output: 18, cached: 0 } } }]);
  assert.deepEqual(day(r.rollup, '2026-11-04').usage, { status: 'lower_bound', observed: { input: 20, output: 2, cached: 0 } });
  assert.deepEqual(total(r.rollup.days), r.totals); assert.deepEqual(total(r.rollup.models), r.totals);
});

test('a detailed record names its own model, and disagreeing copies become unknown', async t => {
  const detail = (name?: string) => row('2026-11-03T10:00:00Z', 'token_usage_record', { thread_id: 'a', response_id: 'r1', model: name, usage: u(10, 1), thread_token_usage: u(10, 1) });
  const own = await scan(t, { 'a.jsonl': [meta('a'), model('gpt-a'), detail('gpt-own')] });
  assert.deepEqual(own.rollup.models.map(m => m.model), ['gpt-own']);
  const split = await scan(t, { 'a.jsonl': [meta('a'), detail('gpt-one')], 'b.jsonl': [meta('a'), detail('gpt-two')] });
  assert.deepEqual(split.rollup.models.map(m => [m.model, m.usage.status]), [[null, 'lower_bound']]);
  assert.equal(split.totals.input, 10);
});

test('a change that runs past the range end is reported as a gap', async t => {
  const r = await scan(t, { 'a.jsonl': [meta('a'), model('gpt-a'), count('2026-11-08T10:00:00Z', u(10, 1), u(10, 1)), count('2026-11-09T10:00:00Z', u(100, 10), u(5, 1))] });
  assert.equal(r.totals.input, 10); assert.equal(r.rollup.complete, false);
  assert.ok(r.projects[0].sessions[0].gaps.some(gap => gap.includes('end of the date range')));
});

test('long ranges omit idle days and say so', () => {
  const b = new RollupBuilder(); b.add('2026-05-01', 'm', { input: 1, output: 1, cached: 0 });
  const r = b.build('2026-01-01', '2026-12-31', true);
  assert.equal(r.idleDaysOmitted, true); assert.deepEqual(r.days.map(d => d.date), ['2026-05-01']);
});
