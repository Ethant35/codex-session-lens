#!/usr/bin/env node
// Author: Ethan
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Store } from '../main/store';
import { Ingestor } from '../main/ingestion';
import { LensService } from '../main/service';
import { scanWeekly } from '../main/weekly';
import { weeklyCsv, weeklyExport } from '../weekly-export';
import { rollupForModel } from '../rollup';
import { filterSessions, isDate, sessionModels } from '../session-filter';

const help = `Session Lens CLI — no Electron, windows, Dock icon, or app dialogs.

Usage: lens scan --source DIRECTORY [--source DIRECTORY ...] [--cache DIRECTORY]
       lens checkpoint --cache DIRECTORY --session ID [--name NAME | --select ID | --delete ID]
       lens weekly --source DIRECTORY [--source DIRECTORY ...] --start YYYY-MM-DD --end YYYY-MM-DD [--timezone IANA_ZONE] [--export csv|json]
       lens sessions (--source DIRECTORY ... | --cache DIRECTORY) [--search TEXT] [--model NAME|unknown] [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--timezone IANA_ZONE]
       lens rollup --source DIRECTORY [--source DIRECTORY ...] --start YYYY-MM-DD --end YYYY-MM-DD [--timezone IANA_ZONE] [--model NAME|unknown]
       lens --help

Reads local JSONL sources once and prints normalized sessions and diagnostics as JSON.
Sources are read-only. No source directory is selected automatically.
The default cache is temporary and removed on exit. --cache retains a separate
lens-cli.sqlite database for replay/restart checks; it never opens the HUD cache.
Checkpoints use that separate CLI cache. Run scan with --cache first. With no
action flag, checkpoint lists saved points and observed changes for the session.
--name saves the latest scanned totals; it does not scan or call a model.
weekly --export prints the export format to stdout. Unknown values stay unknown, never zero.
sessions filters by last activity date and latest observed model. Every search term
must match a session ID or model. With --cache alone it reads that saved cache.
rollup reports usage per model and per day. Each value is complete, lower_bound or
unknown. Unknown is null, never zero. A null model or date is not identified in the logs.
Exit codes: 0 clean scan, 1 operation failed, 2 invalid arguments or scan diagnostics,
130 interrupted, 143 terminated. No network access or model calls.
`;

async function main() {
  let options;
  try {
    options = parseArgs({ allowPositionals: true, options: {
      help: { type: 'boolean', short: 'h' },
      source: { type: 'string', multiple: true },
      cache: { type: 'string' }, export: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, timezone: { type: 'string' },
      session: { type: 'string' }, name: { type: 'string' },
      search: { type: 'string' }, model: { type: 'string' },
      select: { type: 'string' }, delete: { type: 'string' },
    } });
    if (options.values.help) { process.stdout.write(help); return; }
    const command = options.positionals[0], v = options.values;
    if (options.positionals.length !== 1 || !['scan','checkpoint','weekly','sessions','rollup'].includes(command) ||
        (v.cache !== undefined && !v.cache.trim())) throw new Error('Invalid arguments');
    if (command !== 'sessions' && v.search !== undefined) throw new Error('Invalid arguments');
    if (!['sessions','rollup'].includes(command) && v.model !== undefined) throw new Error('Invalid arguments');
    if (v.model !== undefined && !v.model.trim()) throw new Error('Invalid model');
    if (command === 'sessions' && ((!v.source?.length && !v.cache) || v.source?.some(s => !s.trim()) || [v.session,v.name,v.select,v.delete,v.export].some(x => x !== undefined) ||
        [v.start,v.end].some(x => x !== undefined && !isDate(x)) || (v.start && v.end && v.start > v.end))) throw new Error('Invalid sessions arguments');
    if (command === 'rollup' && v.export !== undefined) throw new Error('Invalid rollup arguments');
    if (v.timezone !== undefined) new Intl.DateTimeFormat('en', { timeZone: v.timezone });
    if (['weekly','rollup'].includes(command) && (!v.source?.length || !v.start || !v.end || [v.cache,v.session,v.name,v.select,v.delete].some(x=>x!==undefined))) throw new Error('Invalid weekly arguments');
    if (!['weekly','rollup','sessions'].includes(command) && [v.start,v.end,v.timezone,v.export].some(x=>x!==undefined)) throw new Error('Invalid arguments');
    if (v.export !== undefined && v.export !== 'csv' && v.export !== 'json') throw new Error('Invalid export format');
    if (command === 'scan' && (!v.source?.length || v.source.some(s => !s.trim()) ||
        [v.session,v.name,v.select,v.delete].some(x => x !== undefined))) throw new Error('Invalid scan arguments');
    if (command === 'checkpoint' && (!v.cache || !v.session || v.source !== undefined ||
        [v.name,v.select,v.delete].filter(x => x !== undefined).length > 1)) throw new Error('Invalid checkpoint arguments');
  } catch {
    process.stderr.write('Invalid command or arguments. See lens --help.\n');
    process.exitCode = 2;
    return;
  }

  const model = options.values.model === undefined ? undefined : options.values.model === 'unknown' ? null : options.values.model;
  if(options.positionals[0]==='weekly'||options.positionals[0]==='rollup'){
    const controller=new AbortController();let exit=130;const stop=()=>controller.abort();const terminate=()=>{exit=143;controller.abort();};process.once('SIGINT',stop);process.once('SIGTERM',terminate);
    try{const v=options.values;const report=await scanWeekly(v.source!.map(s=>resolve(s)),v.start!,v.end!,{timeZone:v.timezone,signal:controller.signal,onProgress:n=>{if(n%100===0)process.stderr.write(`Scanned ${n} source files.\n`);}});const out=options.positionals[0]==='rollup'?JSON.stringify({startDate:report.startDate,endDate:report.endDate,timeZone:report.timeZone,scannedAt:report.scannedAt,model:v.model??null,...(model===undefined?report.rollup:rollupForModel(report.rollup,model)),gaps:report.gaps,coverage:report.coverage},null,2)+'\n':v.export===undefined?JSON.stringify(report,null,2)+'\n':v.export==='csv'?weeklyCsv(weeklyExport(report)):JSON.stringify(weeklyExport(report),null,2)+'\n';process.stdout.write(out);process.exitCode=report.gaps.length?2:0;}catch(error){if(controller.signal.aborted)process.exitCode=exit;else throw error;}finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',terminate);}
    return;
  }
  let temporary: string | undefined;
  let store: Store | undefined;
  let ingestor: Ingestor | undefined;
  let service: LensService | undefined;
  let interrupted = 0;
  const interrupt = () => { interrupted = 130; ingestor?.stop(); };
  const terminate = () => { interrupted = 143; ingestor?.stop(); };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const directory = options.values.cache ? resolve(options.values.cache) :
      (temporary = await mkdtemp(join(tmpdir(), 'session-lens-cli-')));
    store = new Store(join(directory, 'lens-cli.sqlite'));
    if (options.positionals[0] === 'checkpoint') {
      if (interrupted) return;
      service = new LensService(store, []);
      await service.select(options.values.session!);
      const v = options.values;
      if (v.name !== undefined) await service.checkpoint('create',v.session,v.name);
      if (v.select !== undefined) await service.checkpoint('select',v.session,v.select);
      if (v.delete !== undefined) await service.checkpoint('delete',v.session,v.delete);
      if (!interrupted) process.stdout.write(JSON.stringify({ checkpoints: service.snapshot().checkpoints },null,2)+'\n');
      return;
    }
    ingestor = new Ingestor(store);
    if (interrupted) ingestor.stop();
    if (options.values.source) await ingestor.scan(options.values.source.map(s => resolve(s)));
    if (!interrupted && options.positionals[0] === 'sessions') {
      const v = options.values, all = [...ingestor.sessions.values()];
      const timeZone = v.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      const sessions = filterSessions(all, { search: v.search, model, from: v.start, to: v.end, timeZone })
        .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity) || a.id.localeCompare(b.id));
      const coverageComplete = !store.incompleteCoverage();
      process.stdout.write(JSON.stringify({ filter: { search: v.search ?? null, model: v.model ?? null, start: v.start ?? null, end: v.end ?? null, timeZone },
        matched: sessions.length, total: all.length, models: sessionModels(all), coverageComplete, sessions,
        diagnostics: { errors: ingestor.errors.size, messages: [...new Set(ingestor.errors.values())] } }, null, 2) + '\n');
      process.exitCode = coverageComplete ? 0 : 2;
      return;
    }
    if (!interrupted) {
      process.stdout.write(JSON.stringify({
        sessions: [...ingestor.sessions.values()].sort((a, b) => a.id.localeCompare(b.id)),
        diagnostics: { errors: ingestor.errors.size, files: ingestor.files,
          lastScan: ingestor.lastScan, messages: [...new Set(ingestor.errors.values())] },
      }, null, 2) + '\n');
      process.exitCode = ingestor.errors.size ? 2 : 0;
    }
  } finally {
    ingestor?.stop();
    try { if (service) await service.close(); else store?.close(); }
    finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', terminate);
      if (interrupted) process.exitCode = interrupted;
    }
  }
}

main().catch(() => {
  // Keep paths and source contents out of failure logs. Node never opens a dialog.
  process.stderr.write('Session Lens CLI: local operation failed. Check source/cache access and available disk space.\n');
  process.exitCode = 1;
});
