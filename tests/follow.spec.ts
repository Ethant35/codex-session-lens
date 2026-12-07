// Author: Ethan
import { test, expect } from '@playwright/test';
import { addSession, appendEvent, launchLens } from './helpers';

test('follow latest activity is opt-in, labeled, and a manual choice turns it off', async () => {
  const run = await launchLens();
  try {
    const t0 = new Date(Date.now() - 120_000).toISOString(), t1 = new Date(Date.now() - 60_000).toISOString();
    const older = await addSession(run.source, { id: 'follow-older', timestamp: t0 });
    await addSession(run.source, { id: 'follow-newer', timestamp: t1 });
    await run.page.evaluate(() => window.lens.rescan());
    await run.page.evaluate(() => window.lens.select('follow-older'));
    await expect(run.page.getByTestId('follow-badge')).toHaveCount(0);
    await run.page.getByRole('button', { name: 'Settings', exact: true }).click();
    await run.page.getByLabel('Follow latest activity').click();
    await expect(run.page.getByLabel('Follow latest activity')).toBeChecked();
    await expect(run.page.getByTestId('follow-badge')).toContainText('may not be the Codex chat in front of you');
    await expect.poll(async () => (await run.page.evaluate(() => window.lens.snapshot())).preferences.selectedId).toBe('follow-newer');
    await appendEvent(older, 'task_started', 'follow-older', new Date().toISOString());
    await expect.poll(async () => (await run.page.evaluate(() => window.lens.snapshot())).preferences.selectedId, { timeout: 10_000 }).toBe('follow-older');
    await run.page.getByText('Switch session').click();
    await run.page.getByTestId('session-follow-newer').click();
    await expect(run.page.getByTestId('follow-badge')).toHaveCount(0);
    await expect(run.page.getByLabel('Follow latest activity')).not.toBeChecked();
    await appendEvent(older, 'task_complete', 'follow-older', new Date(Date.now() + 1000).toISOString());
    await run.page.waitForTimeout(2500);
    expect((await run.page.evaluate(() => window.lens.snapshot())).preferences.selectedId).toBe('follow-newer');
    await run.page.getByLabel('Follow latest activity').click();
    await expect(run.page.getByTestId('follow-badge')).toBeVisible();
    await run.page.screenshot({ path: '.local/follow/follow-ui.png' });
  } finally { await run.close(); }
});
