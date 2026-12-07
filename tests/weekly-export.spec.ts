// Author: Ethan
import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launchLens } from './helpers';
const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: 0 });
const row = (timestamp: string, type: string, payload: unknown) => JSON.stringify({ timestamp, type, payload });

test('weekly export writes CSV and JSON through the save dialog without showing it', async () => {
  const run = await launchLens();
  try {
    await writeFile(join(run.source, 'known.jsonl'), [row('2026-11-03T20:00:00Z', 'session_meta', { id: 'export-known', cwd: '/synthetic/export' }),
      row('2026-11-03T20:00:01Z', 'event_msg', { type: 'token_count', thread_id: 'export-known', info: { total_token_usage: usage(70, 7), last_token_usage: usage(70, 7) } })].join('\n') + '\n');
    await writeFile(join(run.source, 'unknown.jsonl'), [row('2026-11-03T20:00:00Z', 'session_meta', { id: 'export-unknown', cwd: '/synthetic/export' }),
      row('2026-11-03T20:00:01Z', 'event_msg', { type: 'token_count', thread_id: 'export-unknown', info: { total_token_usage: usage(500, 50) } })].join('\n') + '\n');
    const targets = { csv: join(run.root, 'out.csv'), json: join(run.root, 'out.json') };
    // Replace only the native dialog in this test process; nothing is shown.
    await run.app.evaluate(({ dialog }, paths) => {
      (dialog as any).showSaveDialog = async (_w: unknown, options: any) => ({ canceled: false, filePath: options.defaultPath.endsWith('.csv') ? paths.csv : paths.json });
    }, targets);
    await run.page.getByRole('button', { name: 'Weekly usage', exact: true }).click();
    await run.page.getByLabel('Usage from date').fill('2026-11-02');
    await run.page.getByLabel('Usage through date').fill('2026-11-08');
    await run.page.getByRole('button', { name: 'Scan date range', exact: true }).click();
    await expect(run.page.getByTestId('weekly-input')).toHaveText('70');
    await run.page.getByRole('button', { name: 'Export CSV', exact: true }).click();
    await expect(run.page.getByText('Exported CSV.')).toBeVisible();
    await run.page.getByRole('button', { name: 'Export JSON', exact: true }).click();
    await expect(run.page.getByText('Exported JSON.')).toBeVisible();
    const csv = await readFile(targets.csv, 'utf8');
    expect(csv).toContain('export-unknown,,root,unknown,unknown,unknown,unknown');
    expect(csv).toContain('export-known,,root,complete,70,7,0');
    const json = JSON.parse(await readFile(targets.json, 'utf8'));
    expect(json.startDate).toBe('2026-11-02');
    expect(json.totals.all).toEqual({ status: 'lower_bound', observed: { input: 70, output: 7, cached: 0 } });
    expect(JSON.stringify(json)).not.toContain('/synthetic/');
    await run.page.screenshot({ path: '.local/export/weekly-export.png', fullPage: true });
  } finally { await run.close(); }
});
