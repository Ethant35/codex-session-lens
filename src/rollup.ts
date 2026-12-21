// Author: Ethan
// Per-model and daily usage. Every value has a status, so missing evidence is
// never shown as zero. A null model or date means the logs do not identify it.
import type { Usage } from './shared';

export type UsageStatus = 'complete' | 'lower_bound' | 'unknown';
export interface UsageValue { status: UsageStatus; observed: Usage | null }
export interface ModelUsage { model: string | null; usage: UsageValue }
export interface DayUsage { date: string | null; usage: UsageValue; models: ModelUsage[] }
export interface Rollup {
  /** False when any scanned source or included session may be missing usage. */
  complete: boolean;
  /** True when the range is longer than 92 days and days without records are left out. */
  idleDaysOmitted: boolean;
  models: ModelUsage[]; days: DayUsage[];
}
type Cell = { observed: Usage; count: number; withheld: number };
const cell = (): Cell => ({ observed: { input: 0, output: 0, cached: 0 }, count: 0, withheld: 0 });
const addUsage = (a: Usage, b: Usage) => { a.input += b.input; a.output += b.output; a.cached += b.cached; };
function value(c: Cell | undefined, uncertain: boolean): UsageValue {
  if (!c || !c.count) return uncertain || c?.withheld ? { status: 'unknown', observed: null } : { status: 'complete', observed: { input: 0, output: 0, cached: 0 } };
  return { status: uncertain || c.withheld ? 'lower_bound' : 'complete', observed: { ...c.observed } };
}
const tokens = (u: UsageValue) => u.observed ? u.observed.input + u.observed.output : -1;
// Known names by size, then the unidentified group.
const byModel = (a: ModelUsage, b: ModelUsage) => Number(a.model === null) - Number(b.model === null) || tokens(b.usage) - tokens(a.usage) || (a.model! < b.model! ? -1 : 1);

export class RollupBuilder {
  private cells = new Map<string | null, Map<string | null, Cell>>();
  /** Usage null records evidence that exists but could not be counted. */
  add(date: string | null, model: string | null, usage: Usage | null) {
    let day = this.cells.get(date); if (!day) this.cells.set(date, day = new Map());
    let c = day.get(model); if (!c) day.set(model, c = cell());
    if (usage) { addUsage(c.observed, usage); c.count++; } else c.withheld++;
  }
  build(start: string, end: string, complete: boolean): Rollup {
    const merge = (cells: Iterable<Cell>) => { const sum = cell(); for (const c of cells) { addUsage(sum.observed, c.observed); sum.count += c.count; sum.withheld += c.withheld; } return sum; };
    const names = new Set([...this.cells.values()].flatMap(day => [...day.keys()]));
    // Unidentified usage could belong to any named model or day, so those become lower bounds.
    const noModel = names.has(null), noDay = this.cells.has(null);
    const models = [...names].map(model => ({ model, usage: value(merge([...this.cells.values()].flatMap(day => day.get(model) ?? [])), !complete || (noModel && model !== null)) })).sort(byModel);
    const span = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1, idleDaysOmitted = span > 92;
    const dates: (string | null)[] = idleDaysOmitted ? [...this.cells.keys()].filter(date => date !== null).sort()
      : Array.from({ length: span }, (_, i) => new Date(Date.parse(start) + i * 86_400_000).toISOString().slice(0, 10));
    if (noDay) dates.push(null);
    const days = dates.map(date => {
      const day = this.cells.get(date), uncertain = !complete || (noDay && date !== null);
      return { date, usage: value(day && merge(day.values()), uncertain),
        models: [...(day ?? [])].map(([model, c]) => ({ model, usage: value(c, uncertain || (!!day?.has(null) && model !== null)) })).sort(byModel) };
    });
    return { complete, idleDaysOmitted, models, days };
  }
}

/** Keep one model. Days without a record for it are zero only when coverage is complete and no usage lacks a model or day. */
export function rollupForModel(rollup: Rollup, model: string | null): Rollup {
  const noDay = rollup.days.some(day => day.date === null);
  return { ...rollup, models: rollup.models.filter(m => m.model === model), days: rollup.days.map(day => {
    const own = day.models.find(m => m.model === model);
    const uncertain = !rollup.complete || (noDay && day.date !== null) || day.models.some(m => m.model === null);
    return { date: day.date, usage: own?.usage ?? value(undefined, uncertain), models: own ? [own] : [] };
  }) };
}
