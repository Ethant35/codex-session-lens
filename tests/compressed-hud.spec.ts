// Author: Ethan
import { test, expect } from '@playwright/test';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { launchLens } from './helpers';
const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: 0, total_tokens: input + output });
const row = (timestamp: string, type: string, payload: unknown) => JSON.stringify({ timestamp, type, payload });
const rollout = (id: string, input: number) => [row('2026-12-01T10:00:00Z', 'session_meta', { id, cwd: '/synthetic/archive' }),
  row('2026-12-01T10:00:01Z', 'turn_context', { model: 'gpt-archive' }),
  row('2026-12-01T10:00:02Z', 'event_msg', { type: 'token_count', thread_id: id, info: { total_token_usage: usage(input, 10), last_token_usage: usage(input, 10), model_context_window: 10000 } })].join('\n') + '\n';

test('the packaged HUD reads zst and gz archives with the native decoder and leaves them unchanged', async () => {
  const run = await launchLens();
  try {
    const plain = join(run.root, 'zst.jsonl'); await writeFile(plain, rollout('hud-zst', 300));
    execFileSync('/opt/homebrew/bin/zstd', ['-q', '-f', plain, '-o', join(run.source, 'zst.jsonl.zst')]); await rm(plain);
    await writeFile(join(run.source, 'gz.jsonl.gz'), gzipSync(rollout('hud-gz', 400)));
    const before = [await readFile(join(run.source, 'zst.jsonl.zst')), await readFile(join(run.source, 'gz.jsonl.gz'))];
    // The decoder must be native here: a missing PATH zstd cannot be the reason this passes.
    expect(await run.app.evaluate(() => typeof (process as any).getBuiltinModule('node:zlib').createZstdDecompress)).toBe('function');
    await expect.poll(async () => (await run.page.evaluate(() => window.lens.snapshot())).sessions.map(s => [s.id, s.total?.input]).sort(), { timeout: 10_000 })
      .toEqual([['hud-gz', 400], ['hud-zst', 300]]);
    await run.page.evaluate(() => window.lens.select('hud-zst'));
    await expect(run.page.getByTestId('total-input')).toHaveText('300');
    await expect(run.page.getByTestId('context-value')).toContainText('3');
    const state = await run.page.evaluate(() => window.lens.snapshot());
    expect(state.diagnostics.errors).toBe(0);
    expect([await readFile(join(run.source, 'zst.jsonl.zst')), await readFile(join(run.source, 'gz.jsonl.gz'))]).toEqual(before);
  } finally { await run.close(); }
});
