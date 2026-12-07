// Author: Ethan
// Weekly usage export. Observed numbers are lower bounds when coverage has gaps.
// Unknown values are never written as zero: JSON uses null with a status, and
// CSV uses the literal "unknown". Cells that do not apply are left empty.
import type { Usage } from './shared';
import type { WeeklyReport, WeeklySession } from './weekly-types';

export type UsageStatus = 'complete' | 'lower_bound' | 'unknown';
export interface ExportUsage { status: UsageStatus; observed: Usage | null }
export interface ExportSession {
  id: string; parentId: string | null; role: 'root' | 'child'; parentInReport: boolean | null;
  own: ExportUsage; descendants: ExportUsage;
  firstActivity: string | null; lastActivity: string | null; observations: number; gaps: string[];
}
export interface ExportGroup { all: ExportUsage; rootSessions: ExportUsage; childSessions: ExportUsage }
export interface ExportProject extends ExportGroup { id: string; label: string | null; known: boolean; sessions: ExportSession[] }
export interface WeeklyExport {
  format: 'codex-session-lens-weekly-usage'; version: 1;
  startDate: string; endDate: string; timeZone: string; scannedAt: string;
  notes: string[];
  coverage: WeeklyReport['coverage'] & { complete: boolean; gaps: string[] };
  totals: ExportGroup; projects: ExportProject[];
}

const notes = [
  'Token counts come from local Codex session logs. They are not plan allowance or plan remaining.',
  'Cached input is a subset of input and is not added again.',
  'Status lower_bound means usage was observed but some usage may be missing. Status unknown means no usage could be observed; it is not zero.',
  'root = session with no recorded parent. child = session with a recorded parent. Descendant totals are already counted under each descendant session.',
];
const sum = (values: Usage[]): Usage => values.reduce((a, b) => ({ input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached }), { input: 0, output: 0, cached: 0 });

function own(s: WeeklySession): ExportUsage {
  if (!s.gaps.length) return { status: 'complete', observed: { ...s.totals } };
  // A gap with no observed usage means the session's usage is unknown, not zero.
  return s.observations > 0 ? { status: 'lower_bound', observed: { ...s.totals } } : { status: 'unknown', observed: null };
}
function combine(parts: ExportUsage[], globalIncomplete: boolean): ExportUsage {
  const known = parts.filter(p => p.observed);
  if (!parts.length) return globalIncomplete ? { status: 'unknown', observed: null } : { status: 'complete', observed: { input: 0, output: 0, cached: 0 } };
  if (!known.length) return { status: 'unknown', observed: null };
  const complete = !globalIncomplete && parts.every(p => p.status === 'complete');
  return { status: complete ? 'complete' : 'lower_bound', observed: sum(known.map(p => p.observed!)) };
}
function group(sessions: ExportSession[], incomplete: boolean): ExportGroup {
  return { all: combine(sessions.map(s => s.own), incomplete),
    rootSessions: combine(sessions.filter(s => s.role === 'root').map(s => s.own), incomplete),
    childSessions: combine(sessions.filter(s => s.role === 'child').map(s => s.own), incomplete) };
}

export function weeklyExport(report: WeeklyReport): WeeklyExport {
  const summary = 'Some sessions have accounting or attribution gaps; inspect session details.';
  const globalGaps = report.gaps.filter(g => g !== summary);
  const incomplete = globalGaps.length > 0;
  const all = report.projects.flatMap(p => p.sessions);
  const ids = new Set(all.map(s => s.id));
  const children = new Map<string, WeeklySession[]>();
  for (const s of all) if (s.parentId) children.set(s.parentId, [...(children.get(s.parentId) ?? []), s]);
  const descendants = (s: WeeklySession): ExportUsage => {
    const list: WeeklySession[] = []; const seen = new Set([s.id]); const queue = [...(children.get(s.id) ?? [])];
    while (queue.length) { const next = queue.shift()!; if (seen.has(next.id)) continue; seen.add(next.id); list.push(next); queue.push(...(children.get(next.id) ?? [])); }
    return combine(list.map(own), incomplete);
  };
  const projects = report.projects.map(p => {
    const sessions: ExportSession[] = p.sessions.map(s => ({ id: s.id, parentId: s.parentId, role: s.parentId ? 'child' : 'root',
      parentInReport: s.parentId ? ids.has(s.parentId) : null, own: own(s), descendants: descendants(s),
      firstActivity: s.firstActivity, lastActivity: s.lastActivity, observations: s.observations, gaps: [...s.gaps] }));
    const known = p.id !== 'unknown' && p.id !== 'ambiguous';
    return { id: p.id, label: known ? p.label : null, known, sessions, ...group(sessions, incomplete) };
  });
  return { format: 'codex-session-lens-weekly-usage', version: 1, startDate: report.startDate, endDate: report.endDate,
    timeZone: report.timeZone, scannedAt: report.scannedAt, notes,
    coverage: { ...report.coverage, complete: !incomplete && all.every(s => !s.gaps.length), gaps: [...report.gaps] },
    totals: group(projects.flatMap(p => p.sessions), incomplete), projects };
}

export const csvColumns = ['row_type', 'start_date', 'end_date', 'time_zone', 'project_id', 'project_label', 'session_id', 'parent_id', 'role',
  'usage_status', 'input', 'output', 'cached_input',
  'root_sessions_status', 'root_sessions_input', 'root_sessions_output', 'root_sessions_cached_input',
  'child_sessions_status', 'child_sessions_input', 'child_sessions_output', 'child_sessions_cached_input',
  'descendants_status', 'descendants_input', 'descendants_output', 'descendants_cached_input',
  'first_activity', 'last_activity', 'observations', 'gaps'] as const;

function cell(value: string | number | null | undefined): string {
  if (value === undefined) return '';
  if (value === null) return 'unknown';
  let text = String(value);
  // Spreadsheet formula guard for text that a user or log could control.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const usageCells = (u: ExportUsage) => [u.status, u.observed?.input ?? null, u.observed?.output ?? null, u.observed?.cached ?? null];
const blank = [undefined, undefined, undefined, undefined];

export function weeklyCsv(data: WeeklyExport): string {
  const base = [data.startDate, data.endDate, data.timeZone];
  const rows: (string | number | null | undefined)[][] = [[...csvColumns]];
  const groupRow = (type: string, project: ExportProject | null, g: ExportGroup, gaps: string[]) => rows.push([type, ...base,
    project?.id, project ? project.label : undefined, undefined, undefined, undefined,
    ...usageCells(g.all), ...usageCells(g.rootSessions), ...usageCells(g.childSessions), ...blank,
    undefined, undefined, undefined, gaps.join(' | ')]);
  groupRow('report', null, data.totals, data.coverage.gaps);
  for (const p of data.projects) {
    groupRow('project', p, p, p.known ? [] : ['Project metadata is missing or conflicting.']);
    for (const s of p.sessions) rows.push(['session', ...base, p.id, p.label, s.id, s.parentId ?? undefined, s.role,
      ...usageCells(s.own), ...blank, ...blank, ...usageCells(s.descendants),
      s.firstActivity ?? undefined, s.lastActivity ?? undefined, s.observations, s.gaps.join(' | ')]);
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
