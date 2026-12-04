import i18n from '@i18n';
import { isOptionalLatestBarCacheMiss, isOptionalLatestPriceCacheMiss, OPTIONAL_LATEST_BAR_HEADER, OPTIONAL_LATEST_PRICE_HEADER } from './optionalMarketSnapshot';
import { requireEulaConsent } from '@store/slices/authSlice';
import { checkCurrentEula } from '@store/thunks/auth';
import { addToast } from '@store/slices/toastSlice';
import { browserSession, SessionSupersededError } from './browserSession';
import type { AppStore } from '@store/index';
import { requestMembershipPurchase } from './membershipPurchase';
import { getApiBaseUrl } from './config';
import { OPTIONAL_INDICATOR_RESTORE_HEADER } from '@features/indicators/services/indicatorApi';

interface FailureState {
  count: number;
  lastFailedAt: number;
  cooldownUntil: number;
  statusCode: number;
}

interface ConsoleErrorEntry {
  timestamp: number;
  text: string;
}

const failureMap = new Map<string, FailureState>();
const recentConsoleErrors: ConsoleErrorEntry[] = [];

const MAX_RESPONSE_TEXT = 1500;
const MAX_CONSOLE_ERROR_ENTRIES = 80;
const CONSOLE_ERROR_WINDOW_MS = 15000;
let guardInstalled = false;
let consoleCaptureInstalled = false;

const nowMs = (): number => Date.now();

const isAuthRequest = (url: string): boolean => /\/(?:api\/)?(?:login|auth\/(?:refresh|logout)|license\/eula\/accept)(?:[?/#]|$)/.test(url);

// Match the backend's API namespaces, not arbitrary same-origin assets or
// unrelated services hosted alongside an explicitly configured backend.
export const isBrowserSessionApiRequest = (url: string): boolean => {
  try {
    const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
    const request = new URL(url, origin);
    const backend = new URL(getApiBaseUrl() || origin, origin);
    if (!['http:', 'https:'].includes(request.protocol) || request.origin !== backend.origin || request.username || request.password) return false;
    const basePath = backend.pathname.replace(/\/$/, '');
    if (basePath && !request.pathname.startsWith(`${basePath}/`)) return false;
    const path = request.pathname.slice(basePath.length).replace(/^(?:\/api)+(?=\/|$)/, '');
    return (/^\/(?:account|orders|risk|specs?|system|notifications|market|data|trade_logs|config|audit|services|runtime|screeners|indicators|license|admin|app|copilot|agent)(?:\/|$)/.test(path)
      || /^\/(?:auth\/(?:me|preferences)|cloud\/issues)(?:\/|$)/.test(path))
      && !isAuthRequest(request.pathname);
  } catch { return false; }
};

// Only the application and its configured backend belong to the global guard.
// External requests retain their response/rejection without app toasts or auth handling.
export const shouldIgnoreRequestFailure = (url: string): boolean => {
  try {
    const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
    const request = new URL(url, origin);
    if (!['http:', 'https:'].includes(request.protocol)) return true;
    if (request.origin === origin) return false;
    const backend = new URL(getApiBaseUrl() || origin, origin);
    const basePath = backend.pathname.replace(/\/$/, '');
    return !(request.origin === backend.origin
      && (!basePath || request.pathname === basePath || request.pathname.startsWith(`${basePath}/`)));
  } catch (_error) {
    return true;
  }
};

export const isCloudBindingRequiredFailure = (
  errorCode: string | null,
  onboardingReason?: string | null
): boolean => (
  errorCode === 'cloud_binding_required'
  || (errorCode === 'cloud_membership_required' && onboardingReason === 'cloud_membership_unbound')
);

const toRequestKey = (input: RequestInfo | URL, init?: RequestInit): string => {
  const method = toMethod(input, init);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return `${method} ${url}`;
};

const toMethod = (input: RequestInfo | URL, init?: RequestInit): string => {
  if (init?.method) {
    return init.method.toUpperCase();
  }
  if (typeof input === 'object' && !(input instanceof URL) && 'method' in input && typeof input.method === 'string') {
    return input.method.toUpperCase();
  }
  return 'GET';
};

const toUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
};

const safeStringify = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch (_error) {
    return String(value);
  }
};

const truncate = (value: string, limit = MAX_RESPONSE_TEXT): string => {
  if (value.length <= limit) {
    return value;
  }
  return `${value.slice(0, limit - 3)}...`;
};

const pushConsoleErrorEntry = (text: string): void => {
  const normalized = text.trim();
  if (!normalized) {
    return;
  }
  recentConsoleErrors.push({ timestamp: nowMs(), text: truncate(normalized, 1000) });
  if (recentConsoleErrors.length > MAX_CONSOLE_ERROR_ENTRIES) {
    recentConsoleErrors.splice(0, recentConsoleErrors.length - MAX_CONSOLE_ERROR_ENTRIES);
  }
};

const installConsoleErrorCapture = (): void => {
  if (consoleCaptureInstalled || typeof window === 'undefined') {
    return;
  }
  consoleCaptureInstalled = true;
  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const text = args.map((arg) => safeStringify(arg)).join(' ');
    pushConsoleErrorEntry(text);
    originalConsoleError(...args);
  };
};

const collectRelatedConsoleErrors = (payload: {
  method: string;
  url: string;
  statusCode: number;
  statusText: string;
}): string | undefined => {
  const currentTimestamp = nowMs();
  const normalizedUrl = payload.url.toLowerCase();
  const normalizedMethod = payload.method.toLowerCase();
  const autoSummary = `fetchGuard: ${payload.method} ${payload.url} ${payload.statusCode}${
    payload.statusText ? ` (${payload.statusText})` : ''
  }`;
  const lines = [autoSummary];
  for (const item of recentConsoleErrors) {
    if (currentTimestamp - item.timestamp > CONSOLE_ERROR_WINDOW_MS) {
      continue;
    }
    const text = item.text;
    const lowered = text.toLowerCase();
    if (
      lowered.includes(normalizedUrl)
      || (lowered.includes(normalizedMethod) && lowered.includes(String(payload.statusCode)))
      || lowered.includes(` ${payload.statusCode} `)
    ) {
      lines.push(text);
    }
  }
  if (!lines.length) {
    return undefined;
  }
  const uniqueLines = Array.from(new Set(lines));
  return truncate(uniqueLines.join('\n'));
};

const toRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }
  return value as Record<string, unknown>;
};

const parseJsonRecord = (value: string): Record<string, unknown> | null => {
  try {
    return toRecord(JSON.parse(value));
  } catch (_error) {
    return null;
  }
};

export const extractErrorMessage = (payload: Record<string, unknown> | null): string | null => {
  if (!payload) {
    return null;
  }
  const detail = payload.detail;
  if (typeof detail === 'string' && detail.trim().length > 0) {
    return detail.trim();
  }
  const detailRecord = toRecord(detail);
  if (detailRecord) {
    if (detailRecord.code === 'spec_upgrade_required') {
      const zh = !(i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
      const localized = (item: Record<string, unknown>, key: string): string =>
        String((zh && item[`${key}Zh`]) || item[key] || '');
      const steps = Array.isArray(detailRecord.steps) ? detailRecord.steps.map(toRecord)
        .filter((step): step is Record<string, unknown> => step !== null)
        .map((step, index) => `${index + 1}. ${localized(step, 'title')}: ${localized(step, 'description')}`) : [];
      return [localized(detailRecord, 'message'), ...steps].filter(Boolean).join('\n');
    }
    const detailMessage = detailRecord.message ?? detailRecord.detail ?? detailRecord.error;
    if (typeof detailMessage === 'string' && detailMessage.trim().length > 0) {
      return detailMessage.trim();
    }
  }
  const message = payload.message ?? payload.error;
  if (typeof message === 'string' && message.trim().length > 0) {
    return message.trim();
  }
  return null;
};

const extractErrorCode = (payload: Record<string, unknown> | null): string | null => {
  if (!payload) return null;
  const detail = toRecord(payload.detail);
  const code = detail?.code ?? payload.code;
  return typeof code === 'string' && code.trim() ? code.trim() : null;
};

const extractErrorStacktrace = (payload: Record<string, unknown> | null): string | null => {
  if (!payload) {
    return null;
  }
  const stacktrace = payload.stacktrace ?? payload.traceback;
  if (typeof stacktrace === 'string' && stacktrace.trim().length > 0) {
    return stacktrace.trim();
  }
  const detailRecord = toRecord(payload.detail);
  if (!detailRecord) {
    return null;
  }
  const detailStacktrace = detailRecord.stacktrace ?? detailRecord.traceback;
  if (typeof detailStacktrace === 'string' && detailStacktrace.trim().length > 0) {
    return detailStacktrace.trim();
  }
  return null;
};

const formatResponseText = (
  rawResponseText: string,
  payload: Record<string, unknown> | null,
  stacktrace: string | null
): string => {
  if (payload) {
    const nextPayload = { ...payload };
    if (stacktrace && typeof nextPayload.stacktrace !== 'string') {
      nextPayload.stacktrace = stacktrace;
    }
    return truncate(JSON.stringify(nextPayload, null, 2));
  }
  if (!stacktrace) {
    return rawResponseText;
  }
  return truncate(`${rawResponseText}\n\nstacktrace:\n${stacktrace}`);
};

const shouldThrottleRequest = (key: string): boolean => {
  const state = failureMap.get(key);
  if (!state) {
    return false;
  }
  return state.cooldownUntil > nowMs();
};

const recordFailure = (key: string, statusCode: number): FailureState => {
  const previous = failureMap.get(key);
  const now = nowMs();
  let count = 1;
  if (previous && now - previous.lastFailedAt <= 5000 && previous.statusCode === statusCode) {
    count = previous.count + 1;
  }
  let cooldownUntil = 0;
  if (count >= 3 && statusCode >= 400 && statusCode !== 401) {
    cooldownUntil = now + 10000;
  }
  const current: FailureState = { count, lastFailedAt: now, cooldownUntil, statusCode };
  failureMap.set(key, current);
  return current;
};

const clearFailure = (key: string): void => {
  failureMap.delete(key);
};

const clearUnauthorizedFailures = (): void => {
  for (const [key, state] of failureMap.entries()) {
    if (state.statusCode === 401) {
      failureMap.delete(key);
    }
  }
};

export const shouldRecoverSessionFromUnauthorized = (
  response: Pick<Response, 'status' | 'headers'>,
  url: string
): boolean => {
  if (response.status !== 401 || isAuthRequest(url)) {
    return false;
  }
  const tokenVerified = response.headers.get('X-Auth-Token-Verified')?.toLowerCase() === 'true';
  const userPresent = response.headers.get('X-Auth-User-Present')?.toLowerCase() === 'true';
  const authError = response.headers.get('X-Auth-Error')?.trim().toLowerCase();
  return !(tokenVerified && userPresent && (!authError || authError === 'none'));
};

const toVariant = (statusCode: number): 'error' | 'warning' | 'info' => {
  if (statusCode >= 500) {
    return 'error';
  }
  if (statusCode >= 400) {
    return 'warning';
  }
  return 'info';
};

const dispatchRequestToast = (
  store: AppStore,
  payload: {
    statusCode: number;
    method: string;
    url: string;
    requestBody: string;
    responseText: string;
    message: string;
    expected: string;
    result: string;
    consoleText?: string;
    preventDuplicates?: boolean;
  }
): void => {
  store.dispatch(
    addToast({
      title: i18n.t('fetch_guard.title'),
      message: payload.message,
      variant: toVariant(payload.statusCode),
      statusCode: payload.statusCode,
      preventDuplicates: payload.preventDuplicates ?? true,
      debug: {
        page: window.location.pathname,
        action: `${payload.method} ${payload.url}`,
        request: payload.requestBody,
        response: payload.responseText,
        console: payload.consoleText,
        expected: payload.expected,
        result: payload.result
      }
    })
  );
};

export const installGlobalFetchGuard = (store: AppStore): void => {
  if (guardInstalled || typeof window === 'undefined') {
    return;
  }
  installConsoleErrorCapture();
  guardInstalled = true;
  const originalFetch = window.fetch.bind(window);
  let tokenGeneration = browserSession.getGeneration();
  const sessionTokens = new Set<string>();
  const initialToken = browserSession.getToken();
  if (initialToken) sessionTokens.add(initialToken);
  browserSession.subscribe((event) => {
    if (event.type === 'ended') {
      failureMap.clear(); recentConsoleErrors.length = 0; sessionTokens.clear();
    } else if (event.type === 'session') {
      if (tokenGeneration !== browserSession.getGeneration()) sessionTokens.clear();
      tokenGeneration = browserSession.getGeneration();
      sessionTokens.add(event.token);
      // Retain only a bounded in-memory history for legacy tokens without sid.
      if (sessionTokens.size > 8) sessionTokens.delete(sessionTokens.values().next().value as string);
    }
  });

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = toMethod(input, init);
    const url = toUrl(input);

    // Third-party failures are handled by their caller, outside the system guard.
    if (shouldIgnoreRequestFailure(url)) {
      return originalFetch(input, init);
    }

    const requestBody = isAuthRequest(url) ? '[authentication request redacted]' : truncate(safeStringify(init?.body ?? ''));
    const generation = browserSession.getGeneration();
    const originalHeaders = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const optionalIndicatorRestore = method === 'GET'
      && originalHeaders.get(OPTIONAL_INDICATOR_RESTORE_HEADER) === 'true'
      && /\/api\/indicators\/[^/?#]+(?:[?#]|$)/.test(url);
    const key = `${toRequestKey(input, init)}|optional-latest:${originalHeaders.get(OPTIONAL_LATEST_BAR_HEADER) === 'true'}|optional-price:${originalHeaders.get(OPTIONAL_LATEST_PRICE_HEADER) === 'true'}|optional-indicator:${optionalIndicatorRestore}`;
    const authorization = originalHeaders.get('Authorization');
    const suppliedToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const usesBrowserSession = isBrowserSessionApiRequest(url) && (!authorization
      || Boolean(tokenGeneration === generation && suppliedToken && sessionTokens.has(suppliedToken)));

    if (shouldThrottleRequest(key)) {
      const previous = failureMap.get(key);
      const statusCode = previous?.statusCode ?? 429;
      dispatchRequestToast(store, {
        statusCode,
        method,
        url,
        requestBody,
        responseText: i18n.t('fetch_guard.throttled_response'),
        message: i18n.t('fetch_guard.throttled_message', { method, url }),
        expected: i18n.t('fetch_guard.throttled_expected'),
        result: i18n.t('fetch_guard.throttled_result'),
        preventDuplicates: true
      });
      throw new Error(`Request throttled for repeated failure: ${method} ${url}`);
    }

    let requestInit = init;
    const requestHeaders = new Headers(originalHeaders);
    // This is client-only presentation metadata, not a backend API header.
    // Strip it before transport (including auth retries) so cross-origin
    // deployments do not require a new CORS allow-header or receive UI flags.
    if (requestHeaders.has(OPTIONAL_LATEST_BAR_HEADER) || requestHeaders.has(OPTIONAL_LATEST_PRICE_HEADER)
      || requestHeaders.has(OPTIONAL_INDICATOR_RESTORE_HEADER)) {
      requestHeaders.delete(OPTIONAL_LATEST_BAR_HEADER);
      requestHeaders.delete(OPTIONAL_LATEST_PRICE_HEADER);
      requestHeaders.delete(OPTIONAL_INDICATOR_RESTORE_HEADER);
      requestInit = { ...init, headers: requestHeaders };
    }
    if (usesBrowserSession) {
      // Every protected first send needs access Bearer auth: the HttpOnly cookie
      // is refresh-only. Cold bootstrap also has no in-memory token yet.
      // Join recovery before the first send, including writes; never probe unauthenticated.
      const token = await browserSession.recover();
      if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
      requestHeaders.set('Authorization', `Bearer ${token}`);
      requestInit = { ...init, headers: requestHeaders };
    }
    const failedToken = requestHeaders.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
    let response = await originalFetch(input, requestInit);
    if (!isAuthRequest(url) && generation !== browserSession.getGeneration()) throw new SessionSupersededError();
    if (usesBrowserSession && shouldRecoverSessionFromUnauthorized(response, url)) {
      try {
        const token = await browserSession.recover(failedToken);
        if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
        clearUnauthorizedFailures();
        // Trading writes can have ambiguous outcomes. Never replay them automatically.
        if (method === 'GET' || method === 'HEAD') {
          const headers = new Headers(requestHeaders);
          headers.set('Authorization', `Bearer ${token}`);
          response = await originalFetch(input, { ...init, headers });
          if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
        }
      } catch (error) {
        // Preserve network/503 state; the central coordinator classifies only refresh 401 as terminal.
        if (error instanceof SessionSupersededError) throw error;
        throw error;
      }
    }
    if (response.ok) {
      clearFailure(key);
      return response;
    }

    // Copilot owns its reconnect state and keeps a visible failure/retry action.
    // An interrupted push connection must not be globally throttled or open an
    // HTML error-page popup on every reconnect. Auth and ordinary reads retain
    // their existing handling.
    if (method === 'GET' && response.status >= 500
      && new Headers(originalHeaders).get('Accept')?.includes('text/event-stream')
      && /\/copilot\/sessions\/[^/?]+\/events(?:\?|$)/.test(url)) {
      clearFailure(key);
      return response;
    }

    if (isAuthRequest(url)) return response;
    const responseBody = await response.clone().text();
    const rawResponseText = truncate(responseBody);
    if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
    // Parse the actual contract before shortening diagnostics. Truncating JSON
    // first loses business codes and multi-step guidance (BUG-611).
    const responsePayload = parseJsonRecord(responseBody);
    const errorMessage = extractErrorMessage(responsePayload);
    const errorCode = extractErrorCode(responsePayload);
    if (isOptionalLatestBarCacheMiss(url, method, originalHeaders, response.status, responsePayload?.detail)
      || isOptionalLatestPriceCacheMiss(url, method, originalHeaders, response.status, responsePayload?.detail)
      || (optionalIndicatorRestore && response.status === 404 && errorCode === 'indicator_not_found')) {
      clearFailure(key);
      return response;
    }
    if (response.status === 403 && errorCode === 'eula_acceptance_required') {
      store.dispatch(requireEulaConsent());
      void store.dispatch(checkCurrentEula());
      return response;
    }
    const stacktrace = extractErrorStacktrace(responsePayload);
    const responseText = formatResponseText(rawResponseText, responsePayload, stacktrace);
    const statusCode = response.status;
    // The SPEC panel displays these reporting states with local guidance.
    // Keep the response available without counting it toward failure throttling.
    if (method === 'GET' && /\/orders\/spec-daily-metrics(?:\?|$)/.test(url)
      && ((statusCode === 409 && ['ACCOUNT_SCOPE_CHANGED', 'DAILY_METRICS_NOT_READY'].includes(errorCode ?? ''))
        || (statusCode === 503 && errorCode === 'ACCOUNT_SCOPE_UNAVAILABLE'))) {
      failureMap.delete(key);
      return response;
    }
    const membershipDetail = toRecord(responsePayload?.detail);
    const onboardingReason = String(membershipDetail?.onboardingReason || '');
    if (isCloudBindingRequiredFailure(errorCode, onboardingReason)) {
      // The license route guard opens the local binding flow. An unbound
      // environment must not be mistaken for an expired membership purchase.
      return response;
    }
    if (
      errorCode === 'cloud_membership_expired'
      || errorCode === 'cloud_membership_required'
    ) {
      requestMembershipPurchase({
        reason: errorCode === 'cloud_membership_expired'
          ? 'membership_expired'
          : 'membership_required',
        feature: String(membershipDetail?.feature || 'Local trading system'),
        message: errorMessage || undefined
      });
      return response;
    }
    if (
      errorCode === 'cloud_subscription_upgrade_required'
      || errorCode === 'subscription_required'
      || errorCode === 'entitlement_required'
      || errorCode === 'history_window_upgrade_required'
      || errorCode === 'insufficient_credits'
      || statusCode === 402
    ) {
      const detail = toRecord(responsePayload?.detail);
      const creditsRequired = errorCode === 'insufficient_credits' || statusCode === 402;
      requestMembershipPurchase({
        reason: creditsRequired ? 'credits_required' : 'capability_required',
        feature: String(detail?.feature || 'this capability'),
        message: errorMessage || undefined,
        requiredPlan: creditsRequired
          ? undefined
          : detail?.requiredPlan === 'pro' ? 'pro' : 'research'
      });
      return response;
    }
    const failureState = isAuthRequest(url)
      ? { count: 1, lastFailedAt: nowMs(), cooldownUntil: 0, statusCode }
      : recordFailure(key, statusCode);

    if (statusCode === 401) {
      if (shouldRecoverSessionFromUnauthorized(response, url)) {
        // Recovery already ran once above. A second 401 is surfaced without a loop.
        return response;
      } else if (!isAuthRequest(url)) {
        dispatchRequestToast(store, {
          statusCode,
          method,
          url,
          requestBody,
          responseText,
          consoleText: collectRelatedConsoleErrors({
            method,
            url,
            statusCode,
            statusText: response.statusText
          }),
          message: i18n.t('fetch_guard.verified_rejected', { method, url }),
          expected: i18n.t('fetch_guard.verified_expected'),
          result: i18n.t('fetch_guard.verified_result')
        });
      }
      return response;
    }

    dispatchRequestToast(store, {
      statusCode,
      method,
      url,
      requestBody,
      responseText,
      consoleText: collectRelatedConsoleErrors({
        method,
        url,
        statusCode,
        statusText: response.statusText
      }),
      message: errorCode === 'spec_upgrade_required' && errorMessage ? errorMessage
        : i18n.t(errorMessage ? 'fetch_guard.error_with_detail' : 'fetch_guard.error', { method, url, errorMessage }),
      expected: i18n.t('fetch_guard.expected'),
      result:
        i18n.t(statusCode >= 500 && stacktrace ? 'fetch_guard.result_with_stack' : 'fetch_guard.result', { statusCode, count: failureState.count })
    });
    return response;
  };
};


