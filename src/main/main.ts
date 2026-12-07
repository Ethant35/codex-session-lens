import { app, BrowserWindow, ipcMain, session, screen, Menu, dialog, Notification } from 'electron';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { AlertItem, WeeklyState } from '../shared';
import { AlertNotifier, contextAlert, currentWeek, projectAlerts, type ProjectScan } from './alerts';
import { CacheHost } from './cache';
import { writeFile } from 'node:fs/promises';
import { weeklyCsv, weeklyExport } from '../weekly-export';
import { LocalDiagnostics } from './diagnostics';
import type { Snapshot } from '../shared';

const background = process.argv.includes('--background') || process.env.LENS_BACKGROUND === '1';
let diagnostics: LocalDiagnostics | undefined;
let fatal = false;
const fail = (error: unknown) => {
  if (fatal) return;
  fatal = true;
  diagnostics?.record('fatal', error);
  console.error('Session Lens stopped after an unexpected local error. See diagnostics.json in its application data folder.');
  app.exit(1);
};
// Handle both modes without Electron's modal JavaScript-error dialog or raw stacks.
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
if (background && process.platform === 'darwin') app.setActivationPolicy('accessory');
if (background) {
  for(const signal of ['SIGINT','SIGTERM'] as const)process.on(signal,()=>app.isReady()?app.quit():app.exit(0));
}

// No remote content, updater, analytics, or API client. Chromium background networking is disabled.
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
if (process.env.LENS_DATA_DIR) app.setPath('userData', resolve(process.env.LENS_DATA_DIR));
if (!app.requestSingleInstanceLock()) app.exit(0);
let win: BrowserWindow | null = null;
let lens: CacheHost;
let blockedRequests = 0;
let timer: NodeJS.Timeout;
let closing = false;
let shutdownComplete = false;
let saveBounds: NodeJS.Timeout;
const renderer = join(__dirname, '../renderer/index.html');
const snapshot = (): Snapshot => {
  const value = lens.snapshot(); value.diagnostics.blockedRequests = blockedRequests;
  value.alerts = alerts(value); return value;
};
// Token-based alerts. The weekly project check reuses the read-only weekly worker.
const PROJECT_SCAN_INTERVAL_MS = 10 * 60 * 1000;
const notifier = new AlertNotifier();
let projectScan: ProjectScan & { finishedAt?: number } = { status: 'idle' };
let projectWorker: Worker | null = null;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
function blockedReason(value: Snapshot): string | null {
  if (value.recovery) return 'Cache unavailable. Alerts need live telemetry.';
  if (value.preferences.sampleMode) return 'Synthetic sample mode is on. Alerts use live telemetry only.';
  if (value.preferences.onboardingCompleted === false) return 'Setup is not complete.';
  if (value.preferences.paused) return 'Ingestion is paused.';
  if (value.preferences.directories.length === 0) return 'No session folders are configured.';
  return null;
}
function alerts(value: Snapshot): AlertItem[] {
  const limits = value.preferences.alerts;
  if (!limits) return [];
  const blocked = blockedReason(value);
  const selected = value.sessions.find(s => s.id === value.preferences.selectedId) ?? null;
  const context = contextAlert(limits.contextPercent, selected, { blocked, scanIncomplete: value.diagnostics.errors > 0 });
  return [...(context ? [context] : []), ...projectAlerts(limits.projectWeeklyTokens, projectScan, currentWeek(new Date(), zone()), { blocked })];
}
const stopProjectScan = () => {
  const worker = projectWorker; projectWorker = null;
  if (worker) { worker.postMessage('cancel'); const deadline = setTimeout(() => void worker.terminate(), 2000); deadline.unref(); worker.once('exit', () => clearTimeout(deadline)); }
  projectScan = { status: 'idle' };
};
function refreshProjectScan(value: Snapshot) {
  const limit = value.preferences.alerts?.projectWeeklyTokens ?? null;
  if (limit === null || blockedReason(value) || closing) { if (projectWorker || projectScan.status !== 'idle') stopProjectScan(); return; }
  if (projectWorker) return;
  const week = currentWeek(new Date(), zone());
  const fresh = projectScan.report?.startDate === week.start && Date.now() - (projectScan.finishedAt ?? 0) < PROJECT_SCAN_INTERVAL_MS;
  if (fresh || (projectScan.status === 'error' && Date.now() - (projectScan.finishedAt ?? 0) < PROJECT_SCAN_INTERVAL_MS)) return;
  const worker = new Worker(join(__dirname, 'weekly-runner.cjs'), { workerData: { roots: value.preferences.directories, startDate: week.start, endDate: week.end, timeZone: zone() } });
  projectWorker = worker;
  // Keep the previous report visible while a refresh runs; a week change hides it.
  if (projectScan.status !== 'complete') projectScan = { status: 'running' };
  const done = (next: ProjectScan) => { if (projectWorker !== worker) return; projectWorker = null; projectScan = { ...next, finishedAt: Date.now() }; };
  worker.once('message', result => done(result.ok ? { status: 'complete', report: result.report } : { status: 'error' }));
  worker.once('error', error => { diagnostics?.record('operation_failed', error); done({ status: 'error' }); });
  worker.once('exit', () => done({ status: 'error' }));
}
function notify(items: AlertItem[]) {
  for (const item of items) {
    const payload = { title: 'Session Lens · token alert', body: `${item.title}. ${item.detail}` };
    if (process.env.LENS_SUPPRESS_NOTIFICATIONS === '1') { ((globalThis as any).lensNotifications ??= []).push(payload); continue; }
    if (Notification.isSupported()) new Notification({ ...payload, silent: false }).show();
  }
}
function checkAlerts() {
  const value = snapshot();
  refreshProjectScan(value);
  notify(notifier.update(value.alerts ?? []));
}
const scan = () => lens.rescan();
let weekly: WeeklyState = { status: 'idle' };
let weeklyWorker: Worker | null = null;
const stopWeekly = () => {
  const worker = weeklyWorker; weeklyWorker = null;
  if (worker) {
    worker.postMessage('cancel');
    const deadline = setTimeout(() => void worker.terminate(), 2000); deadline.unref();
    worker.once('exit', () => clearTimeout(deadline));
  }
  if (weekly.status === 'running') weekly = { status: 'cancelled', message: 'Scan cancelled. No report was saved.' };
};

function createWindow() {
  const prefs = snapshot().preferences;
  const saved = lens.bounds() as Electron.Rectangle | null;
  const valid = saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isSafeInteger) && saved.width >= 360 && saved.width <= 16384 && saved.height >= 320 && saved.height <= 16384 && screen.getAllDisplays().some(d => saved.x + saved.width > d.workArea.x && saved.x < d.workArea.x + d.workArea.width && saved.y >= d.workArea.y && saved.y < d.workArea.y + d.workArea.height - 40);
  const bounds = valid ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : {};
  win = new BrowserWindow({width:460,height:650,minWidth:360,minHeight:320,...bounds,show:!background,focusable:!background,skipTaskbar:background,title:'Codex Session Lens',alwaysOnTop:prefs.alwaysOnTop,backgroundColor:'#101719',webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,backgroundThrottling:!background,devTools:!app.isPackaged}});
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  const remember = () => { clearTimeout(saveBounds); saveBounds = setTimeout(() => { if (!closing && win && !win.isDestroyed()) void lens.saveBounds(win.getBounds()).catch(error => diagnostics?.record('bounds_failed', error)); },200); };
  win.on('move',remember); win.on('resize',remember);
  win.on('close',() => { if (!closing && win) void lens.saveBounds(win.getBounds()).catch(error => diagnostics?.record('bounds_failed', error)); });
  win.on('closed',() => {stopWeekly(); win = null;});
  void win.loadFile(renderer);
}

app.whenReady().then(async () => {
  const codexHome = process.env.CODEX_HOME || join(homedir(),'.codex');
  lens = new CacheHost(join(app.getPath('userData'),'telemetry.sqlite'), process.env.LENS_SESSION_DIR ? [resolve(process.env.LENS_SESSION_DIR)] : [join(codexHome,'sessions'),join(codexHome,'archived_sessions')]);
  diagnostics = new LocalDiagnostics(join(app.getPath('userData'), 'diagnostics.json'), background ? 'background' : 'desktop', app.getVersion());
  diagnostics.record('started');
  if (lens.snapshot().recovery) diagnostics.record('cache_unavailable');
  session.defaultSession.setPermissionRequestHandler((_wc,_perm,callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith(pathToFileURL(join(__dirname,'../renderer/')).href);
    if (!allowed) blockedRequests++;
    callback({cancel:!allowed});
  });
  const handle = (channel: string, action: (...args: any[]) => unknown) => ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== win?.webContents || event.senderFrame?.url !== pathToFileURL(renderer).href) throw new Error('Untrusted caller');
    try { return await action(...args); } catch (error) { diagnostics?.record('operation_failed', error); throw new Error('Local operation failed. Check settings and directory access.'); }
  });
  handle('lens:snapshot',snapshot);
  handle('lens:weekly-status', () => weekly);
  handle('lens:weekly-cancel', () => { stopWeekly(); return weekly; });
  let exporting = false;
  handle('lens:weekly-export', async (format: unknown) => {
    if (format !== 'csv' && format !== 'json') throw new Error('Invalid export format');
    const report = weekly.status === 'complete' ? weekly.report : undefined;
    if (!report || !win || exporting || closing) return { saved: false };
    const data = weeklyExport(report);
    const content = format === 'csv' ? weeklyCsv(data) : JSON.stringify(data, null, 2) + '\n';
    exporting = true;
    try {
      const result = await dialog.showSaveDialog(win, { title: 'Export weekly usage', buttonLabel: 'Export',
        defaultPath: join(app.getPath('documents'), `session-lens-weekly-${report.startDate}-to-${report.endDate}.${format}`),
        filters: [format === 'csv' ? { name: 'CSV', extensions: ['csv'] } : { name: 'JSON', extensions: ['json'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'] });
      if (result.canceled || !result.filePath) return { saved: false };
      await writeFile(result.filePath, content, { mode: 0o600 });
      return { saved: true };
    } finally { exporting = false; }
  });
  handle('lens:weekly-scan', (start: unknown, end: unknown) => {
    const state = snapshot();
    if (closing || weeklyWorker) return weekly;
    if (state.recovery || state.preferences.sampleMode || state.preferences.onboardingCompleted === false || state.preferences.directories.length === 0)
      throw new Error('Use live session folders before scanning.');
    if (typeof start !== 'string' || typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end)
      throw new Error('Invalid date range');
    weekly = { status: 'running', message: 'Reading session history…' };
    const worker = new Worker(join(__dirname, 'weekly-runner.cjs'), { workerData: {
      roots: state.preferences.directories, startDate: start, endDate: end,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    } });
    weeklyWorker = worker;
    worker.once('message', result => {
      if (weeklyWorker !== worker) return;
      weekly = result.ok ? { status: 'complete', report: result.report } : { status: 'error', message: 'History scan failed. Check folders and try again.' };
      weeklyWorker = null;
    });
    worker.once('error', error => {
      if (weeklyWorker !== worker) return;
      diagnostics?.record('operation_failed', error);
      weekly = { status: 'error', message: 'History scan failed. Check folders and try again.' }; weeklyWorker = null;
    });
    worker.once('exit', () => {
      if (weeklyWorker !== worker) return;
      weeklyWorker = null; weekly = { status: 'error', message: 'History scan stopped before completion.' };
    });
    return weekly;
  });
  let choosingDirectories = false;
  handle('lens:choose-directories', async () => {
    if (!win || choosingDirectories || closing) return null;
    choosingDirectories = true;
    try {
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose Codex session folders', buttonLabel: 'Use folders',
        defaultPath: codexHome, properties: ['openDirectory', 'multiSelections', 'showHiddenFiles'],
        message: 'Choose folders containing Codex JSONL sessions. Source files stay read-only.',
      });
      return result.canceled ? null : result.filePaths;
    } finally { choosingDirectories = false; }
  });
  handle('lens:alias', async (id: unknown, label: unknown) => { await lens.alias(id, label); return snapshot(); });
  handle('lens:checkpoint', async (action: unknown, id: unknown, value: unknown) => { await lens.checkpoint(action, id, value); return snapshot(); });
  handle('lens:recover',async (action: unknown) => { stopWeekly(); weekly = { status: 'idle' }; stopProjectScan(); await lens.recover(action); diagnostics?.record(lens.snapshot().recovery ? 'cache_unavailable' : 'cache_recovered'); return snapshot(); });
  handle('lens:select',async (id: unknown) => { await lens.select(id); return snapshot(); });
  handle('lens:preferences',async (value: unknown) => {
    const oldPrefs = snapshot().preferences;
    await lens.preferences(value);
    const newPrefs = snapshot().preferences;
    if (JSON.stringify(oldPrefs.directories) !== JSON.stringify(newPrefs.directories) || oldPrefs.paused !== newPrefs.paused || oldPrefs.sampleMode !== newPrefs.sampleMode || oldPrefs.onboardingCompleted !== newPrefs.onboardingCompleted) {
      stopWeekly(); weekly = { status: 'idle' }; stopProjectScan();
    }
    if (JSON.stringify(oldPrefs.alerts) !== JSON.stringify(newPrefs.alerts)) checkAlerts();
    win?.setAlwaysOnTop(snapshot().preferences.alwaysOnTop); return snapshot();
  });
  handle('lens:rescan',async () => {await scan(); return snapshot();});
  handle('lens:clear',async () => { stopWeekly(); weekly = { status: 'idle' }; stopProjectScan(); notifier.reset(); await lens.clear(); return snapshot(); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Codex Session Lens',submenu:[{role:'about'},{type:'separator'},{role:'hide'},{role:'quit'}]},{role:'editMenu'},{role:'windowMenu'}]));
  createWindow();
  const scanSafely = () => { void scan().then(() => { if (!closing) checkAlerts(); }).catch(error => { if (!closing) diagnostics?.record('operation_failed', error); }); };
  scanSafely(); timer=setInterval(() => { if (!closing) scanSafely(); },1000);
  app.on('activate',() => {if (!win) createWindow();});
});
app.on('window-all-closed',() => app.quit());
app.on('second-instance', () => { if (!background && win) { win.show(); win.focus(); } });
app.on('before-quit', event => {
  if (shutdownComplete || !lens) return;
  event.preventDefault();
  if (closing) return;
  closing=true; stopWeekly(); stopProjectScan();
  clearInterval(timer); clearTimeout(saveBounds);
  const bounds = win && !win.isDestroyed() ? win.getBounds() : undefined;
  void lens.close(bounds).then(() => { shutdownComplete = true; app.quit(); }, error => { diagnostics?.record('shutdown_failed', error); app.exit(1); });
});
