// Author: Ethan
// Measure a cold scan and a restart over a COPY of session files, with a temporary cache.
// Usage: node scripts/measure-scan.mjs --source=COPY [--cli=dist/cli/lens.cjs] [--electron]
// --electron uses the app's runtime in Node mode, which opens no window. macOS only (/usr/bin/time -l).
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
if (!arg('source')) throw new Error('Pass --source=DIRECTORY with a copy of session files');
const source = await realpath(resolve(arg('source'))), live = await realpath(join(homedir(), '.codex')).catch(() => null);
if (live && (source + sep).startsWith(live + sep)) throw new Error('Measure a copy, not the live Codex folder');
const electron = process.argv.includes('--electron');
const runtime = electron ? resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron') : process.execPath;
const cache = await mkdtemp(join(tmpdir(), 'lens-scan-bench-'));
try {
  for (const phase of ['first scan', 'restart']) {
    const run = spawnSync('/usr/bin/time', ['-l', runtime, resolve(arg('cli') ?? 'dist/cli/lens.cjs'), 'scan', '--source', source, '--cache', cache],
      { encoding: 'utf8', maxBuffer: 1024 ** 3, env: { ...process.env, ...(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) } });
    if (![0, 2].includes(run.status)) throw new Error(`Scan failed with status ${run.status}`);
    const { sessions, diagnostics } = JSON.parse(run.stdout);
    console.log(JSON.stringify({ phase, runtime: electron ? 'electron' : 'node', seconds: Number(run.stderr.match(/([\d.]+) real/)[1]),
      peakRssMB: Math.round(Number(run.stderr.match(/(\d+)\s+maximum resident/)[1]) / 1e6), files: diagnostics.files, sessions: sessions.length, errors: diagnostics.errors }));
  }
} finally { await rm(cache, { recursive: true, force: true }); }
