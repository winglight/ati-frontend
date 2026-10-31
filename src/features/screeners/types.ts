export type ScreenerRuntimeState =
  | 'STOPPED'
  | 'PREPARING'
  | 'RUNNING'
  | 'PAUSED'
  | 'DEGRADED'
  | 'RECOVERING'
  | 'ADAPTER_UNAVAILABLE'
  | 'ERROR';

export interface ScreenerDefinitionSummary {
  id: string;
  name: string;
  status?: string;
  enabled?: boolean;
  revision?: number;
  updated_at?: string;
  timezone?: string;
  adapterBinding?: {
    adapterId?: string;
    provider?: string;
    environment?: string;
    bindingId?: string;
  };
}

export interface ScreenerRuntimeSummary {
  screener_id?: string;
  state?: ScreenerRuntimeState | string;
  enabled?: boolean;
  heartbeat_at?: string | null;
  updated_at?: string | null;
  summary?: Record<string, unknown>;
}

export interface ScreenerSummaryItem {
  definition: ScreenerDefinitionSummary;
  runtime: ScreenerRuntimeSummary | null;
  recentCandidates?: ScreenerPage;
  candidateDefinition?: ScreenerDefinition;
  recentCandidatesError?: string;
}

export interface ScreenerDefinition extends Record<string, unknown> {
  schemaVersion: 'screener.definition.v1';
  id: string;
  revision: number;
  name: string;
  adapterBinding: {
    bindingId: string;
    adapterId?: string;
    provider?: string;
    environment?: string;
    connectionProfileId?: string;
    createdWithCapabilityVersion?: string;
  };
  discoverySources: Array<Record<string, unknown>>;
  fields: Array<Record<string, unknown>>;
  customFields: Array<Record<string, unknown>>;
  filters: Array<Record<string, unknown>>;
  secondarySort?: { fieldKey: string; direction: 'ASC' | 'DESC' } | null;
  detector: Record<string, unknown> | null;
  runtime: Record<string, unknown>;
  actions: Record<string, unknown>;
}

export interface ScreenerCapabilityProfile {
  schemaVersion: string;
  profileId: string;
  adapter: {
    id: string;
    provider: string;
    displayName: string;
    environment: string;
    plan?: string | null;
  };
  supported: boolean;
  v1StartAllowed: boolean;
  v1StartBlockers: string[];
  steps: Record<string, Record<string, unknown>>;
  coverage: Record<string, unknown>;
  limits: Record<string, unknown>;
  semanticNotices: Array<{
    code: string;
    steps: string[];
    severity: string;
    titleKey: string;
    messageKey: string;
    values?: Record<string, unknown>;
  }>;
  catalogVersions: Record<string, string>;
  probedAt: string;
}

export interface ScreenerPage<T = Record<string, unknown>> {
  items: T[];
  offset?: number;
  limit?: number;
  total?: number;
  candidateCount?: number;
  cycleCount?: number;
  cycleId?: string | null;
  cycleAt?: string | null;
  previousCycleId?: string | null;
  previousCycleAt?: string | null;
  nextCycleId?: string | null;
  nextCycleAt?: string | null;
  hasMore?: boolean;
  displayEnrichmentQueued?: number;
  sessionDate?: string | null;
  previousTradingDate?: string | null;
  nextTradingDate?: string | null;
  timezone?: string;
}

export interface ScreenerCandidateCalendar {
  month: string;
  timezone: string;
  currentDate: string;
  latestCandidateDate: string | null;
  datesWithCandidates: string[];
  tradingDates: string[];
}

export interface ScreenerRealtimeEnvelope {
  event: 'screener.runtime.summary' | 'screener.runtime.event' | 'screener.preview.event';
  occurredAt?: string;
  sequence?: number;
  payload: Record<string, unknown>;
}
