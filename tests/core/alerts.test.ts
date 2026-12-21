// Author: Ethan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AlertNotifier, contextAlert, currentWeek, parseAlertLimits, projectAlerts } from '../../src/main/alerts';
import { Store } from '../../src/main/store';
import { LensService } from '../../src/main/service';
import type { Session } from '../../src/shared';
import type { WeeklyReport } from '../../src/weekly-types';

const live = { blocked: null, scanIncomplete: false };
const session = (context: Session['context'], id = 's1'): Session => ({ id, model: 'm', lastActivity: '2026-12-01T00:00:00.000Z', status: 'Running',
  total: null, latest: null, context, compactions: [], parentId: null, provenance: null, warnings: [] });
const ctx = (used: number, limit = 1000) => ({ used, limit, percent: 100 * used / limit, kind: 'estimate' as const });
const week = { start: '2026-11-30', end: '2026-12-06' };
const usage = (input: number, output: number) => ({ input, output, cached: 0 });
function report(projects: { id: string; tokens: number; gaps?: string[] }[], gaps: string[] = [], start = week.start): WeeklyReport {
  return { startDate: start, endDate: start === week.start ? week.end : '2026-12-13', timeZone: 'UTC', scannedAt: '2026-12-01T00:00:00Z', totals: usage(0, 0), gaps, rollup: { complete: true, idleDaysOmitted: false, models: [], days: [] },
    coverage: { files: 1, plainFiles: 1, compressedFiles: 0, duplicateObservations: 0, skippedRecords: 0, inheritedRecords: 0, sessions: projects.length },
    projects: projects.map(p => ({ id: p.id, label: `label-${p.id}`, totals: usage(p.tokens - 10, 10), sessions: [{ id: `s-${p.id}`, parentId: null, projectId: p.id, projectLabel: p.id,
      totals: usage(p.tokens - 10, 10), descendantTotals: usage(0, 0), firstActivity: null, lastActivity: null, observations: 1, gaps: p.gaps ?? [] }] })) };
}

test('limits are off by default and validated', () => {
  assert.deepEqual(parseAlertLimits(undefined), { contextPercent: null, projectWeeklyTokens: null });
  assert.deepEqual(parseAlertLimits({ contextPercent: 80 }), { contextPercent: 80, projectWeeklyTokens: null });
  for (const bad of [{ contextPercent: 0 }, { contextPercent: 101 }, { contextPercent: 80.5 }, { projectWeeklyTokens: -1 }, { projectWeeklyTokens: '5' }, { extra: 1 }, []])
    assert.throws(() => parseAlertLimits(bad));
  assert.equal(contextAlert(null, session(ctx(990)), live), null);
  assert.deepEqual(projectAlerts(null, { status: 'complete', report: report([{ id: 'p', tokens: 1e9 }]) }, week, live), []);
});

test('context alert fires only from a valid observed estimate at or above the limit', () => {
  assert.equal(contextAlert(80, session(ctx(800)), live)!.status, 'over');
  assert.equal(contextAlert(80, session(ctx(799)), live)!.status, 'below');
  assert.equal(contextAlert(80, session(null), live)!.status, 'unavailable');
  assert.equal(contextAlert(80, null, live)!.status, 'unavailable');
  // Incomplete scans never turn a below-limit reading into a pass, and never into a fire.
  assert.equal(contextAlert(80, session(ctx(500)), { blocked: null, scanIncomplete: true })!.status, 'unavailable');
  assert.equal(contextAlert(80, session(ctx(900)), { blocked: 'Ingestion is paused.', scanIncomplete: false })!.status, 'unavailable');
  const text = JSON.stringify(contextAlert(80, session(ctx(900)), live));
  assert.doesNotMatch(text, /remaining|allowance left|of plan/i);
});

test('project alert separates passed, complete-below and incomplete coverage', () => {
  const complete = projectAlerts(1000, { status: 'complete', report: report([{ id: 'big', tokens: 1500 }, { id: 'small', tokens: 10 }]) }, week, live);
  assert.deepEqual(complete.map(i => i.status), ['over', 'below']);
  assert.match(complete[0].detail, /1,500 observed input \+ output tokens/);
  const gap = projectAlerts(1000, { status: 'complete', report: report([{ id: 'small', tokens: 10, gaps: ['Missing baseline'] }]) }, week, live);
  assert.deepEqual(gap.map(i => i.status), ['unavailable']);
  const global = projectAlerts(1000, { status: 'complete', report: report([{ id: 'small', tokens: 10 }], ['A telemetry source could not be read completely.']) }, week, live);
  assert.deepEqual(global.map(i => i.status), ['unavailable']);
  const unknown = projectAlerts(1000, { status: 'complete', report: report([{ id: 'unknown', tokens: 5000 }]) }, week, live);
  assert.deepEqual(unknown.map(i => i.status), ['unavailable'], 'unattributed usage never fires a project alert');
  assert.equal(projectAlerts(1000, { status: 'running' }, week, live)[0].status, 'unavailable');
  assert.equal(projectAlerts(1000, { status: 'error' }, week, live)[0].status, 'unavailable');
  assert.equal(projectAlerts(1000, { status: 'complete', report: report([{ id: 'big', tokens: 5000 }], [], '2026-11-23') }, week, live)[0].status, 'unavailable', 'stale week is not reused');
  // Observed totals are lower bounds, so a passed limit still fires next to gaps elsewhere.
  const mixed = projectAlerts(1000, { status: 'complete', report: report([{ id: 'big', tokens: 1500, gaps: ['x'] }, { id: 'small', tokens: 10, gaps: ['y'] }]) }, week, live);
  assert.deepEqual(mixed.map(i => i.status), ['over', 'unavailable']);
});

test('notifier fires once per crossing and re-arms only after an observed below reading', () => {
  const n = new AlertNotifier();
  const over = contextAlert(80, session(ctx(900)), live)!;
  assert.equal(n.update([over]).length, 1);
  assert.equal(n.update([over]).length, 0);
  assert.equal(n.update([contextAlert(80, session(null), live)!]).length, 0);
  assert.equal(n.update([over]).length, 0, 'unavailable does not re-arm');
  n.update([contextAlert(80, session(ctx(100)), live)!]);
  assert.equal(n.update([over]).length, 1, 'below re-arms');
  const projects = projectAlerts(1000, { status: 'complete', report: report([{ id: 'big', tokens: 1500 }, { id: 'small', tokens: 10 }]) }, week, live);
  assert.equal(n.update(projects).length, 1);
  assert.equal(n.update(projects).length, 0, 'summary below for other projects does not re-arm a passed project');
});

test('current week runs Monday through Sunday in the given zone', () => {
  assert.deepEqual(currentWeek(new Date('2026-12-06T12:00:00Z'), 'UTC'), week);
  assert.deepEqual(currentWeek(new Date('2026-11-30T00:30:00Z'), 'UTC'), week);
  assert.deepEqual(currentWeek(new Date('2026-11-30T00:30:00Z'), 'America/Los_Angeles'), { start: '2026-11-23', end: '2026-11-29' });
});

test('alert limits persist locally and reject invalid input', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lens-alerts-')); const source = join(root, 's'); await mkdir(source);
  await writeFile(join(source, 'a.jsonl'), '');
  let store = new Store(join(root, 'c.sqlite')); let service = new LensService(store, [source]);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  assert.deepEqual(service.snapshot().preferences.alerts, { contextPercent: null, projectWeeklyTokens: null });
  await assert.rejects(service.preferences({ alerts: { contextPercent: 0 } }));
  await service.preferences({ alerts: { contextPercent: 85, projectWeeklyTokens: 2000000 } });
  await service.close(); store = new Store(join(root, 'c.sqlite')); service = new LensService(store, [source]);
  assert.deepEqual(service.snapshot().preferences.alerts, { contextPercent: 85, projectWeeklyTokens: 2000000 });
});
