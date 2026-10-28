type Translate = (key: string) => string;

const USER_FACING_ERROR_CODES = new Set([
  'screener_catalog_item_stale',
  'screener_catalog_stale',
  'screener_catalog_unavailable',
  'screener_catalog_item_unavailable',
  'screener_catalog_override_unverified',
  'screener_capability_not_verified',
  'screener_native_filter_operator_not_supported',
  'screener_runtime_active_limit_exceeded',
  'screener_runtime_state_conflict',
  'screeners_broker_runner_unavailable',
  'screeners_database_unavailable',
  'screener_preview_failed',
  'screener_preview_stage_timeout',
  'screener_preview_status_unavailable',
  'screener_deployment_symbol_already_active',
  'screeners_trade_parameters_invalid',
  'screeners_invalid_response',
  'screeners_service_unavailable',
  'screeners_request_failed'
]);

const errorCode = (value: unknown): string => {
  if (value && typeof value === 'object' && 'code' in value) {
    const code = (value as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  if (value instanceof Error) return value.message;
  return typeof value === 'string' ? value : 'screeners_request_failed';
};

export const formatScreenerError = (value: unknown, t: Translate): string => {
  const code = errorCode(value).trim();
  return USER_FACING_ERROR_CODES.has(code)
    ? t(`screeners.errors.${code}`)
    : t('screeners.errors.default');
};

