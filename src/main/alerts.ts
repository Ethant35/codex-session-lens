// Author: Ethan
// Token-based usage alerts. Lens sees token counts in local session logs, not
// plan allowance, so no alert is ever expressed as a share of a plan.
// An alert fires only from observed, valid telemetry. Missing or incomplete
// telemetry yields 'unavailable', never 'over' and never 'below'.
import type { AlertItem, AlertLimits, Session } from '../shared';
import type { WeeklyReport } from '../weekly-types';

export const noAlerts: AlertLimits = { contextPercent: null, projectWeeklyTokens: null };
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

export function parseAlertLimits(value: unknown): AlertLimits {
  if (value === undefined || value === null) return { ...noAlerts };
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid alert limits');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => k !== 'contextPercent' && k !== 'projectWeeklyTokens')) throw new Error('Unknown alert limit');
  const context = v.contextPercent ?? null, project = v.projectWeeklyTokens ?? null;
  if (context !== null && (typeof context !== 'number' || !Number.isInteger(context) || context < 1 || context > 100)) throw new Error('Use a context limit of 1-100');
  if (project !== null && (!Number.isSafeInteger(project) || (project as number) < 1 || (project as number) > 1e13)) throw new Error('Use a positive weekly token limit');
  return { contextPercent: context as number | null, projectWeeklyTokens: project as number | null };
}

/** Monday through Sunday in the given IANA zone, as ISO calendar dates. */
export function currentWeek(now: Date, timeZone: string): { start: string; end: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)!.value;
  const today = new Date(`${get('year')}-${get('month')}-${get('day')}T12:00:00Z`);
  const offset = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday'));
  if (offset < 0) throw new Error('Unsupported weekday');
  const start = new Date(today); start.setUTCDate(start.getUTCDate() - offset);
  const end = new Date(start); end.setUTCDate(end.getUTCDate() + 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export interface LiveState { blocked: string | null; scanIncomplete: boolean }

export function contextAlert(limit: number | null, session: Session | null, live: LiveState): AlertItem | null {
  if (limit === null) return null;
  const title = `Context estimate · ${limit}% limit`;
  const base = { kind: 'context' as const, title };
  if (live.blocked) return { ...base, key: 'context', status: 'unavailable', detail: live.blocked };
  if (!session) return { ...base, key: 'context', status: 'unavailable', detail: 'No session selected.' };
  const c = session.context;
  if (!c) return { ...base, key: `context:${session.id}`, status: 'unavailable', detail: 'Last-request context estimate is unavailable for the selected session.' };
  const observed = `${percent.format(c.percent)}% of the model context window (${number.format(c.used)} of ${number.format(c.limit)} tokens) on the last request.`;
  if (c.percent >= limit) return { ...base, key: `context:${session.id}:${limit}`, status: 'over', detail: `Passed: ${observed}` };
  if (live.scanIncomplete) return { ...base, key: `context:${session.id}`, status: 'unavailable', detail: `Scan incomplete. Last observed ${observed}` };
  return { ...base, key: `context:${session.id}`, status: 'below', detail: `Below limit: ${observed}` };
}

export interface ProjectScan { status: 'idle' | 'running' | 'complete' | 'error'; report?: WeeklyReport }
const summaryGap = 'Some sessions have accounting or attribution gaps; inspect session details.';

export function projectAlerts(limit: number | null, scan: ProjectScan, week: { start: string; end: string }, live: Omit<LiveState, 'scanIncomplete'>): AlertItem[] {
  if (limit === null) return [];
  const title = `Project weekly tokens · ${number.format(limit)} limit`;
  const unavailable = (detail: string): AlertItem[] => [{ kind: 'project', key: 'project', title, status: 'unavailable', detail }];
  if (live.blocked) return unavailable(live.blocked);
  if (scan.status === 'error') return unavailable('This week’s history scan failed.');
  const report = scan.report;
  if (!report || report.startDate !== week.start || report.endDate !== week.end) return unavailable('Reading this week’s history…');
  const globalGaps = report.gaps.filter(g => g !== summaryGap);
  const items: AlertItem[] = [];
  let incomplete = globalGaps.length > 0, below = 0;
  for (const p of report.projects) {
    const tokens = p.totals.input + p.totals.output;
    const known = p.id !== 'unknown' && p.id !== 'ambiguous';
    if (!known) { if (tokens > 0) incomplete = true; continue; }
    if (tokens >= limit) items.push({ kind: 'project', key: `project:${p.id}:${week.start}:${limit}`, title: `${p.label} · weekly tokens`, status: 'over',
      detail: `Passed: ${number.format(tokens)} observed input + output tokens from ${week.start} through ${week.end}. Limit ${number.format(limit)}.` });
    else { below++; if (p.sessions.some(s => s.gaps.length)) incomplete = true; }
  }
  const scope = `${week.start} through ${week.end}`;
  if (incomplete) items.push({ kind: 'project', key: 'project', title, status: 'unavailable',
    detail: `Coverage incomplete for ${scope}. Observed totals for ${below} project${below === 1 ? '' : 's'} are below the limit, but some usage is unknown.` });
  else items.push({ kind: 'project', key: 'project', title, status: 'below',
    detail: below ? `${below} other project${below === 1 ? '' : 's'} below the limit for ${scope}.` : `No other project usage observed for ${scope}.` });
  return items;
}

/** Remembers which alerts already notified. Only an observed 'below' re-arms an alert. */
export class AlertNotifier {
  private fired = new Set<string>();
  update(items: AlertItem[]): AlertItem[] {
    const fresh: AlertItem[] = [];
    const over = new Set(items.filter(item => item.status === 'over').map(item => item.key));
    for (const key of over) if (!this.fired.has(key)) { this.fired.add(key); fresh.push(items.find(item => item.key === key)!); }
    for (const item of items) if (item.status === 'below')
      for (const key of [...this.fired]) if (!over.has(key) && key.startsWith(item.key + ':')) this.fired.delete(key);
    return fresh;
  }
  reset() { this.fired.clear(); }
}
