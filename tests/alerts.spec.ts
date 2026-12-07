// Author: Ethan
import axe from 'axe-core';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { addSession, appendTokenCount, launchLens } from './helpers';

test('token alerts show state in the HUD, notify once and stay hidden', async () => {
  const run = await launchLens();
  try {
    const now = new Date(Date.now() - 60_000).toISOString(), later = new Date(Date.now() - 30_000).toISOString();
    const hot = await addSession(run.source, { id: 'alert-hot', timestamp: now });
    await appendTokenCount(hot, 'alert-hot', { total: { input: 9000, output: 1000 }, latest: { input: 8500, output: 500 }, contextWindow: 10000, timestamp: later });
    const cold = await addSession(run.source, { id: 'alert-cold', timestamp: now });
    await appendTokenCount(cold, 'alert-cold', { total: { input: 100, output: 10 }, latest: { input: 100, output: 10 }, timestamp: later });
    const before = await readFile(hot, 'utf8');
    await run.page.evaluate(() => window.lens.rescan());
    // Off by default: no alert strip and no notifications.
    await expect(run.page.getByRole('region', { name: 'Usage alerts' })).toHaveCount(0);
    await run.page.evaluate(() => window.lens.select('alert-cold'));
    await run.page.getByRole('button', { name: 'Settings', exact: true }).click();
    await run.page.getByLabel('Context estimate alert').check();
    await run.page.getByLabel('Context alert percent').fill('80');
    await run.page.getByLabel('Project weekly token alert').check();
    await run.page.getByLabel('Project weekly token limit').fill('5000');
    await run.page.getByRole('button', { name: 'Save alerts', exact: true }).click();
    await expect(run.page.getByText('Alerts saved')).toBeVisible();
    const strip = run.page.getByRole('region', { name: 'Usage alerts' });
    // The cold session has no context window, so its estimate is unknown: unavailable, never fired.
    await expect(strip.getByTestId('alert-context')).toHaveAttribute('data-status', 'unavailable');
    await expect(strip).toContainText('not plan allowance');
    await expect(strip.locator('[data-testid="alert-project"][data-status="over"]')).toHaveCount(1, { timeout: 15_000 });
    await run.page.evaluate(() => window.lens.select('alert-hot'));
    await expect(strip.getByTestId('alert-context')).toHaveAttribute('data-status', 'over');
    await run.page.waitForTimeout(2500);
    const sent = await run.app.evaluate(() => (globalThis as any).lensNotifications ?? []);
    expect(sent.filter((n: any) => n.body.startsWith('Context estimate'))).toHaveLength(1);
    expect(sent.filter((n: any) => n.body.includes('weekly tokens'))).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toMatch(/remaining/i);
    // Pausing makes alerts unavailable instead of hiding or firing them.
    await run.page.evaluate(() => window.lens.preferences({ paused: true }));
    await expect(strip.getByTestId('alert-context')).toHaveAttribute('data-status', 'unavailable');
    await expect(strip.getByTestId('alert-project')).toHaveAttribute('data-status', 'unavailable');
    const cdp = await run.page.context().newCDPSession(run.page);
    await cdp.send('Page.enable'); await cdp.send('Page.setBypassCSP', { enabled: true });
    expect((await cdp.send('Runtime.evaluate', { expression: axe.source, allowUnsafeEvalBlockedByCSP: true, awaitPromise: true })).exceptionDetails).toBeUndefined();
    const violations = await run.page.evaluate(async () => {
      const result = await (window as any).axe.run(document.querySelector('main'));
      return result.violations.filter((v: any) => ['serious', 'critical'].includes(v.impact)).map((v: any) => v.id);
    });
    expect(violations).toEqual([]); await cdp.detach();
    await run.page.screenshot({ path: '.local/alerts/alerts-ui.png', fullPage: true });
    expect(await readFile(hot, 'utf8')).toBe(before);
  } finally { await run.close(); }
});
