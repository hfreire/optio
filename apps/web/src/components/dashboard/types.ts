export interface TaskStats {
  total: number;
  queued: number;
  running: number;
  ci: number;
  review: number;
  needsAttention: number;
  failed: number;
  completed: number;
}

export interface StandaloneStats {
  total: number;
  queued: number;
  running: number;
  failed: number;
  completed: number;
}

export interface PersistentAgentStats {
  total: number;
  idle: number;
  queued: number;
  running: number;
  paused: number;
  failed: number;
  archived: number;
}

export interface SessionStats {
  total: number;
  active: number;
  ended: number;
}

export interface UsageData {
  available: boolean;
  error?: string;
  /**
   * True when the API detected an authentication error in any recent task log
   * (last 15 minutes). Used by the dashboard to show the token-refresh banner
   * even when the usage endpoint itself returns a non-401 (e.g. 429 rate
   * limited) — the messages endpoint can be 401ing while usage is 429ing, so
   * the usage response alone isn't a reliable signal.
   */
  hasRecentAuthFailure?: boolean;
  /** Per-token-type auth failure status. */
  authFailures?: {
    claude: boolean;
    github: boolean;
  };
  fiveHour?: { utilization: number | null; resetsAt: string | null };
  sevenDay?: { utilization: number | null; resetsAt: string | null };
  sevenDaySonnet?: { utilization: number | null; resetsAt: string | null };
  sevenDayOpus?: { utilization: number | null; resetsAt: string | null };
  /** Per-model 7-day limits (e.g. Fable) — a model can be capped while the account-wide 7-day is fine. */
  sevenDayModels?: Array<{
    model: string;
    utilization: number | null;
    resetsAt: string | null;
    severity: string | null;
  }>;
  extraUsage?: {
    isEnabled: boolean;
    monthlyLimit: number | null;
    usedCredits: number | null;
    utilization: number | null;
  };
}
