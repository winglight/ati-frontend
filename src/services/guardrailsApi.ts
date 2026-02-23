import { resolveRequestUrl } from './config.js';

export interface DomGuardrailsConfig {
  dom_guardrails_dom_enabled: boolean;
  dom_guardrails_candle_enabled: boolean;
  dom_guardrails_entry_enabled: boolean;
  dom_guardrails_entry_timezone: string;
  dom_guardrails_entry_windows: string[];
  dom_guardrails_min_entry_vol_ticks: number;
  dom_guardrails_max_spread_ticks: number;
  dom_guardrails_min_total_depth: number;
  dom_guardrails_manual_enabled: boolean;
  dom_guardrails_manual_cooldown_seconds: number;
  dom_guardrails_post_exit_cooldown_seconds: number;
  dom_guardrails_data_quality_enabled: boolean;
  dom_guardrails_block_on_dq_red: boolean;
  dom_guardrails_adaptive_sltp_enabled: boolean;
  dom_guardrails_adaptive_sltp_k_sl: number;
  dom_guardrails_adaptive_sltp_min_sl_ticks: number;
  dom_guardrails_adaptive_sltp_max_sl_ticks: number;
  dom_guardrails_adaptive_rr: number;
  dom_guardrails_progress_enabled: boolean;
  dom_guardrails_progress_min_hold_seconds: number;
  dom_guardrails_progress_grace_seconds: number;
  dom_guardrails_progress_min_ticks: number;
  dom_guardrails_progress_max_hold_seconds: number;
  dom_guardrails_partial_tp_enabled: boolean;
  dom_guardrails_partial_tp_levels_r: number[];
  dom_guardrails_partial_tp_fractions: number[];
  dom_guardrails_intent_enabled: boolean;
}

export interface DomGuardrailsConfigResponse {
  config: DomGuardrailsConfig;
  updated_at?: string | null;
}

class GuardrailsApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'GuardrailsApiError';
  }
}

const requestJson = async <T>(
  path: string,
  token: string,
  init: RequestInit = {}
): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {})
    }
  });
  if (response.status === 401) {
    throw new GuardrailsApiError('认证已过期，请重新登录', response.status);
  }
  if (!response.ok) {
    const text = await response.text();
    throw new GuardrailsApiError(text || '请求 Guardrails 配置失败', response.status);
  }
  return (await response.json()) as T;
};

export const fetchDomGuardrailsConfig = async (
  token: string
): Promise<DomGuardrailsConfigResponse> =>
  requestJson<DomGuardrailsConfigResponse>('/strategies/guardrails/config', token);

export const saveDomGuardrailsConfig = async (
  token: string,
  config: DomGuardrailsConfig
): Promise<DomGuardrailsConfigResponse> =>
  requestJson<DomGuardrailsConfigResponse>('/strategies/guardrails/config', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config })
  });
