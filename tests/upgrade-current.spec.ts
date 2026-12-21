// Author: Ethan
import { test, expect } from '@playwright/test';
import { copyFile, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchLens, addSession, appendTokenCount, type LensRun } from './helpers';

test('hidden prior-version upgrade and rollback preserve real prior-version cache, preferences and removed-source history', async () => {
  test.setTimeout(90_000);
  const baseline = process.env.LENS_BASELINE_EXECUTABLE;
  const baselineVersion = process.env.LENS_BASELINE_VERSION || '1.0.1';
  expect(baseline, 'Set LENS_BASELINE_EXECUTABLE to a retained hidden-capable prior executable').toBeTruthy();
  const current = process.env.LENS_EXECUTABLE;
  const root = await mkdtemp(join(tmpdir(), 'lens-current-upgrade-'));
  const source = join(root, 'source'), data = join(root, 'data');
  await Promise.all([mkdir(source), mkdir(data)]);
  let run: LensRun | undefined;
  const launch = async (executable: string | undefined) => {
    if (executable) process.env.LENS_EXECUTABLE = executable; else delete process.env.LENS_EXECUTABLE;
    try { return await launchLens(source, data); }
    finally { if (current) process.env.LENS_EXECUTABLE = current; else delete process.env.LENS_EXECUTABLE; }
  };
  try {
    const file = await addSession(source, { id: 'prior-version', model: 'gpt-6-luna', timestamp: '2026-10-22T10:00:00Z' });
    await appendTokenCount(file, 'prior-version', { total: { input: 1234, output: 200, cached: 500 },
      latest: { input: 400, output: 50, cached: 100 }, contextWindow: 1000, timestamp: '2026-10-22T10:00:01Z' });
    // Releases through 1.4.0 ignore archives in the HUD; the current build must add this one after the upgrade.
    const archived = await addSession(root, { id: 'archived-history', timestamp: '2026-10-21T10:00:00Z' });
    await appendTokenCount(archived, 'archived-history', { total: { input: 700, output: 70 }, latest: { input: 700, output: 70 }, timestamp: '2026-10-21T10:00:01Z' });
    const archive = join(source, 'archived-history.jsonl.gz'); await writeFile(archive, gzipSync(await readFile(archived)));
    const archiveBytes = await readFile(archive);
    run = await launch(baseline);
    expect(await run.app.evaluate(({ app }) => app.getVersion())).toBe(process.env.LENS_BASELINE_VERSION || '1.0.1');
    await run.page.getByTestId('session-prior-version').click();
    await expect(run.page.getByTestId('total-input')).toHaveText('1,234');
    if (baselineVersion !== '1.0.1') {
      await run.page.evaluate(() => window.lens.alias('prior-version', 'Work Mac'));
      expect((await run.page.evaluate(() => window.lens.snapshot())).preferences.aliases).toMatchObject({ 'prior-version': 'Work Mac' });
    }
    await run.page.evaluate(() => window.lens.preferences({ theme: 'dark', compact: true }));
    await run.close(); run = undefined;
    await copyFile(join(data, 'telemetry.sqlite'), join(root, 'before-upgrade.sqlite'));

    run = await launch(current);
    expect(await run.app.evaluate(({ app }) => app.getVersion())).toBe('1.4.0');
    const state = await run.page.evaluate(() => window.lens.snapshot());
    expect(state.preferences).toMatchObject({ theme: 'dark', compact: true, selectedId: 'prior-version', onboardingCompleted: true });
    await expect(run.page.getByRole('region', { name: 'Getting started' })).toBeHidden();
    await expect(run.page.getByTestId('total-input')).toHaveText('1,234');
    await expect(run.page.getByTestId('total-cached')).toHaveText('500');
    expect(state.preferences.aliases).toMatchObject(baselineVersion !== '1.0.1' ? { 'prior-version': 'Work Mac' } : {});
    expect(state.preferences).toMatchObject({ followLatest: false, alerts: { contextPercent: null, projectWeeklyTokens: null } });
    const firstUpgrade = run.page;
    const archivedInput = async (page: typeof firstUpgrade) => (await page.evaluate(() => window.lens.snapshot())).sessions.find(s => s.id === 'archived-history')?.total?.input;
    await expect.poll(() => archivedInput(firstUpgrade)).toBe(700);
    await run.page.evaluate(() => window.lens.preferences({ alerts: { contextPercent: 90, projectWeeklyTokens: null } }));
    await run.page.evaluate(() => window.lens.preferences({ showProjectLabels: true }));
    await run.page.evaluate(() => window.lens.rescan());
    const upgradedPage=run.page;
    await expect.poll(async () => (await upgradedPage.evaluate(() => window.lens.snapshot())).sessions.find(s => s.id === 'prior-version')?.projectLabel).toBe('codex-session-lens-fixture');
    await expect.poll(async () => (await upgradedPage.evaluate(() => window.lens.snapshot())).preferences.showProjectLabels).toBe(true);
    await run.page.evaluate(() => window.lens.checkpoint('create','prior-version','Upgrade checkpoint'));
    const checkpointId=(await run.page.evaluate(() => window.lens.snapshot())).checkpoints![0].id;
    await run.close(); run = undefined;

    // Simulate the older app saving its supported preferences while the new
    // project-label table contains data. v1.1.0 has no label-setting control.
    await rename(file, join(root, 'retained-source.jsonl'));

    run = await launch(baseline);
    await expect(run.page.getByTestId('total-input')).toHaveText('1,234');
    await run.page.evaluate(() => window.lens.preferences({ theme: 'dark', compact: true }));
    const rolledBack = await run.page.evaluate(() => window.lens.snapshot());
    expect(rolledBack.recovery).toBeUndefined();
    expect(rolledBack.preferences).toMatchObject({ theme: 'dark', compact: true, selectedId: 'prior-version' });
    if (baselineVersion !== '1.0.1') expect(rolledBack.preferences.aliases).toMatchObject({ 'prior-version': 'Work Mac' });
    await run.close(); run = undefined;

    const rollbackDb = new DatabaseSync(join(data, 'telemetry.sqlite'), { readOnly: true });
    let persistedPreferences: Record<string, unknown>;
    try {
      const row = rollbackDb.prepare("SELECT value FROM settings WHERE id='preferences'").get() as { value: string };
      persistedPreferences = JSON.parse(row.value) as Record<string, unknown>;
    } finally { rollbackDb.close(); }

    run = await launch(current);
    const afterForwardUpgrade = await run.page.evaluate(() => window.lens.snapshot());
    expect(afterForwardUpgrade.recovery).toBeUndefined();
    expect(await archivedInput(run.page)).toBe(700);
    expect(await readFile(archive)).toEqual(archiveBytes);
    const persistedOptIn = persistedPreferences.showProjectLabels === true;
    expect(afterForwardUpgrade.preferences.showProjectLabels).toBe(persistedOptIn);
    expect(afterForwardUpgrade.sessions.find(s => s.id === 'prior-version')?.projectLabel)
      .toBe(persistedOptIn ? 'codex-session-lens-fixture' : undefined);
    expect(afterForwardUpgrade.preferences.aliases).toMatchObject(baselineVersion !== '1.0.1' ? { 'prior-version': 'Work Mac' } : {});
    expect(afterForwardUpgrade.checkpoints?.find(p=>p.selected)?.id).toBe(checkpointId);
    expect(afterForwardUpgrade.checkpoints?.[0].delta).toEqual({input:0,output:0,cached:0});
    await rename(join(root, 'retained-source.jsonl'), file);
    await appendTokenCount(file, 'prior-version', { total: { input: 1500, output: 300, cached: 600 },
      latest: { input: 200, output: 100, cached: 50 }, contextWindow: 1000, timestamp: '2026-10-22T10:00:02Z' });
    await run.page.evaluate(() => window.lens.rescan());
    await expect(run.page.getByTestId('total-input')).toHaveText('1,500');
    await expect(run.page.getByTestId('total-output')).toHaveText('300');
    expect((await run.page.evaluate(() => window.lens.snapshot())).checkpoints?.[0].delta).toEqual({input:266,output:100,cached:100});
  } finally { await run?.close(); await rm(root, { recursive: true, force: true }); }
});
