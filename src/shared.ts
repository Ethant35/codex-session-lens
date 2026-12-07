import type { WeeklyReport } from './weekly-types';
export interface Usage { input: number; output: number; cached: number; }
export interface Provenance { file: string; line: number; event: string; timestamp: string; }
export interface Session {
  id: string; model: string | null; lastActivity: string; status: string; projectLabel?: string;
  total: Usage | null; latest: Usage | null;
  context: { used: number; limit: number; percent: number; kind: 'estimate' } | null;
  compactions: { timestamp: string; provenance: Provenance }[];
  parentId: string | null; provenance: Provenance | null;
  sources?: { model?: Provenance; latest?: Provenance; status?: Provenance; parent?: Provenance };
  warnings: string[];
}
export interface Preferences {
  theme: 'system' | 'light' | 'dark'; compact: boolean; alwaysOnTop: boolean;
  directories: string[]; selectedId: string | null; recentIds: string[]; paused: boolean;
  onboardingCompleted?: boolean; sampleMode?: boolean; aliases?: Record<string, string>; showProjectLabels?: boolean;
  alerts?: AlertLimits;
  /** Off by default. Follows the most recently active session in the logs, not the foreground conversation. */
  followLatest?: boolean;
}
/** Token-count limits. null turns a limit off. Neither is a share of plan allowance. */
export interface AlertLimits { contextPercent: number | null; projectWeeklyTokens: number | null; }
export interface AlertItem {
  kind: 'context' | 'project'; key: string; title: string; detail: string;
  status: 'over' | 'below' | 'unavailable';
}
export interface Checkpoint {
  id: string; sessionId: string; name: string; createdAt: string;
  total: Usage | null; totalTimestamp: string | null; compactions: number;
  incomplete: boolean; selected: boolean;
}
export interface CheckpointView extends Checkpoint {
  delta: Usage | null; observedCompactions: number | null; notes: string[];
}
export interface Snapshot {
  recovery?: { message: string; canRebuild: boolean };
  sessions: Session[]; preferences: Preferences;
  checkpoints?: CheckpointView[];
  alerts?: AlertItem[];
  diagnostics: { errors: number; files: number; lastScan: string | null; messages: string[]; blockedRequests: number };
}
export interface WeeklyState {
  status: 'idle' | 'running' | 'complete' | 'cancelled' | 'error';
  report?: WeeklyReport; message?: string;
}
export interface LensAPI {
  weeklyStatus(): Promise<WeeklyState>;
  weeklyScan(startDate: string, endDate: string): Promise<WeeklyState>;
  weeklyCancel(): Promise<WeeklyState>;
  weeklyExport(format: 'csv' | 'json'): Promise<{ saved: boolean }>;
  checkpoint(action: 'create' | 'select' | 'delete', sessionId: string, value: string): Promise<Snapshot>;
  chooseDirectories(): Promise<string[] | null>;
  alias(id: string, label: string): Promise<Snapshot>;
  recover(action: 'retry' | 'rebuild'): Promise<Snapshot>;
  snapshot(): Promise<Snapshot>;
  preferences(value: Partial<Preferences>): Promise<Snapshot>;
  select(id: string): Promise<Snapshot>;
  clear(): Promise<Snapshot>;
  rescan(): Promise<Snapshot>;
}
declare global { interface Window { lens: LensAPI; } }
