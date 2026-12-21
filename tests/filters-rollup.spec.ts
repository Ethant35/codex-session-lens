// Author: Ethan
import axe from 'axe-core';
import { test, expect, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launchLens } from './helpers';
const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: 0 });
const row = (timestamp: string, type: string, payload: unknown) => JSON.stringify({ timestamp, type, payload });
const count = (at: string, total: unknown, latest: unknown) => row(at, 'event_msg', { type: 'token_count', info: { total_token_usage: total, last_token_usage: latest } });
const rollout = (id: string, day: string, model: string | null, usageRow: string) => [row(`${day}T19:00:00Z`, 'session_meta', { id, cwd: '/synthetic/p' }),
  ...(model ? [row(`${day}T19:00:01Z`, 'turn_context', { model })] : []), usageRow].join('\n') + '\n';

async function expectAccessible(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable'); await cdp.send('Page.setBypassCSP', { enabled: true });
  expect((await cdp.send('Runtime.evaluate', { expression: axe.source, allowUnsafeEvalBlockedByCSP: true, awaitPromise: true })).exceptionDetails).toBeUndefined();
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(value => window.lens.preferences({ theme: value }), theme);
    await expect(page.locator('main')).toHaveAttribute('data-theme', theme);
    expect(await page.evaluate(async target => (await (window as any).axe.run(document.querySelector(target))).violations
      .filter((v: any) => ['serious', 'critical'].includes(v.impact)).map((v: any) => v.id), selector)).toEqual([]);
  }
  await cdp.detach();
}

test('session filters combine search, model and dates, and never change the selection', async () => {
  const run = await launchLens();
  try {
    await writeFile(join(run.source, 'a.jsonl'), rollout('filter-alpha', '2026-11-03', 'gpt-a', count('2026-11-03T20:00:00Z', usage(10, 1), usage(10, 1))));
    await writeFile(join(run.source, 'b.jsonl'), rollout('filter-beta', '2026-11-05', 'gpt-b', count('2026-11-05T20:00:00Z', usage(10, 1), usage(10, 1))));
    await writeFile(join(run.source, 'c.jsonl'), rollout('filter-gamma', '2026-11-07', null, count('2026-11-07T20:00:00Z', usage(10, 1), usage(10, 1))));
    await run.page.evaluate(() => window.lens.rescan());
    const options = run.page.locator('.session-option');
    await expect(options).toHaveCount(3);
    await run.page.locator('.session-filters > summary').click();
    const model = run.page.getByLabel('Filter by model'), from = run.page.getByLabel('Last active from'), through = run.page.getByLabel('Last active through');
    await model.selectOption({ label: 'gpt-a' });
    await expect(options).toHaveCount(1); await expect(run.page.getByTestId('session-filter-alpha')).toBeVisible();
    await expect(run.page.locator('.filter-status')).toContainText('1 of 3 sessions');
    await model.selectOption({ label: 'Unknown model' });
    await expect(options).toHaveCount(1); await expect(run.page.getByTestId('session-filter-gamma')).toBeVisible();
    await model.selectOption({ label: 'Any model' });
    await from.fill('2026-11-04'); await through.fill('2026-11-05');
    await expect(options).toHaveCount(1); await expect(run.page.getByTestId('session-filter-beta')).toBeVisible();
    await through.fill('2026-11-01');
    await expect(run.page.locator('.filter-status')).toContainText('The first date is after the last date.');
    await expect(options).toHaveCount(0);
    expect((await run.page.evaluate(() => window.lens.snapshot())).preferences.selectedId).toBeNull();
    await expectAccessible(run.page, '.session-bar');
    await run.page.setViewportSize({ width: 360, height: 680 });
    expect(await run.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await run.page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(options).toHaveCount(3);
    await run.page.getByLabel('Search sessions').fill('gpt-b beta'); await expect(options).toHaveCount(1);
  } finally { await run.close(); }
});

test('weekly report shows model and daily rollups with unknown usage kept unknown', async () => {
  const run = await launchLens();
  try {
    await mkdir('.local/filters-rollup', { recursive: true });
    await writeFile(join(run.source, 'a.jsonl'), rollout('roll-known', '2026-11-03', 'gpt-a', count('2026-11-03T20:00:00Z', usage(1000, 100), usage(1000, 100))));
    await writeFile(join(run.source, 'b.jsonl'), rollout('roll-unknown', '2026-11-04', 'gpt-b', count('2026-11-04T20:00:00Z', usage(500, 50), null)));
    await run.page.getByRole('button', { name: 'Weekly usage', exact: true }).click();
    await run.page.getByLabel('Usage from date').fill('2026-11-02'); await run.page.getByLabel('Usage through date').fill('2026-11-08');
    await run.page.getByRole('button', { name: 'Scan date range', exact: true }).click();
    const models = run.page.getByTestId('rollup-models').locator('> li'), days = run.page.getByTestId('rollup-days').locator('> li');
    await expect(models).toHaveCount(2);
    await expect(models.filter({ hasText: 'gpt-a' })).toContainText('At least 1,100 tokens');
    await expect(models.filter({ hasText: 'gpt-b' }).locator('strong')).toHaveText('Unknown');
    await run.page.getByText('By day', { exact: true }).click();
    await expect(days).toHaveCount(7);
    await expect(run.page.locator('[data-date="2026-11-03"] > strong')).toHaveText('At least 1,100 tokens');
    for (const date of ['2026-11-04', '2026-11-06']) await expect(run.page.locator(`[data-date="${date}"] > strong`)).toHaveText('Unknown');
    await run.page.getByLabel('Report model').selectOption({ label: 'gpt-b' });
    await expect(models).toHaveCount(1); await expect(run.page.locator('[data-date="2026-11-03"] > strong')).toHaveText('Unknown');
    await run.page.getByLabel('Report model').selectOption({ label: 'All models' });
    await expectAccessible(run.page, '.weekly-card');
    await run.page.setViewportSize({ width: 360, height: 680 });
    expect(await run.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await run.page.screenshot({ path: '.local/filters-rollup/rollup.png', fullPage: true });
  } finally { await run.close(); }
});
