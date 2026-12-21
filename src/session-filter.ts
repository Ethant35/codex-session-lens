// Author: Ethan
// Session search shared by the HUD and CLI.
import type { Session } from './shared';

export interface SessionFilter {
  /** Every space-separated term must match a name, folder label, session ID or model. */
  search?: string;
  /** Omit for any model. null selects sessions whose model is unknown. */
  model?: string | null;
  /** Inclusive calendar dates of the last observed activity, in timeZone. */
  from?: string; to?: string; timeZone?: string;
}
export const isDate = (value: string) => {
  const time = Date.parse(value + 'T12:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
export function filterSessions(sessions: Session[], filter: SessionFilter, names: (session: Session) => (string | undefined)[] = () => []): Session[] {
  const terms = (filter.search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: filter.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = (value: string) => { const parts = formatter.formatToParts(new Date(value)); return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-'); };
  return sessions.filter(session => {
    if (filter.model !== undefined && session.model !== filter.model) return false;
    if (filter.from || filter.to) {
      if (!Number.isFinite(Date.parse(session.lastActivity))) return false; // An unknown date is in no range.
      const active = day(session.lastActivity);
      if ((filter.from && active < filter.from) || (filter.to && active > filter.to)) return false;
    }
    const text = [...names(session), session.id, session.model ?? 'unknown model'].filter(Boolean).join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
}
/** Observed models in name order, with null last when some session has no known model. */
export function sessionModels(sessions: Session[]): (string | null)[] {
  const names = [...new Set(sessions.map(session => session.model))];
  return [...names.filter(name => name !== null).sort(), ...(names.includes(null) ? [null] : [])];
}
