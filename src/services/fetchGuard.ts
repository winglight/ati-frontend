import { logout } from '@store/slices/authSlice';
import { addToast } from '@store/slices/toastSlice';
import { canRecoverStoredSession, loadStoredSession, persistAccessToken } from '@store/thunks/auth';
import type { AppStore } from '@store/index';
import { requestMembershipPurchase } from './membershipPurchase';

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
let unauthorizedRedirecting = false;
let sessionRecoveryInFlight = false;
let guardInstalled = false;
let consoleCaptureInstalled = false;

const nowMs = (): number => Date.now();

const isAuthSessionRequest = (url: string): boolean => url.includes('/api/auth/me');

const isAuthLoginRequest = (url: string): boolean => url.includes('/api/login');

const isAuthRequest = (url: string): boolean => isAuthSessionRequest(url) || isAuthLoginRequest(url);

const GOOGLE_ANALYTICS_HOST_SUFFIX = 'google-analytics.com';
const GOOGLE_ANALYTICS_PATHS = new Set(['/collect', '/g/collect', '/j/collect', '/mp/collect']);

export const shouldIgnoreRequestFailure = (url: string): boolean => {
  try {
    const baseUrl = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
    const parsedUrl = new URL(url, baseUrl);
    const hostname = parsedUrl.hostname.toLowerCase();
    const isGoogleAnalyticsHost =
      hostname === GOOGLE_ANALYTICS_HOST_SUFFIX
      || hostname.endsWith(`.${GOOGLE_ANALYTICS_HOST_SUFFIX}`)
      || hostname === 'stats.g.doubleclick.net';
    return isGoogleAnalyticsHost && GOOGLE_ANALYTICS_PATHS.has(parsedUrl.pathname);
  } catch (_error) {
    return false;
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
  const method = (init?.method ?? 'GET').toUpperCase();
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

const extractErrorMessage = (payload: Record<string, unknown> | null): string | null => {
  if (!payload) {
    return null;
  }
  const detail = payload.detail;
  if (typeof detail === 'string' && detail.trim().length > 0) {
    return detail.trim();
  }
  const detailRecord = toRecord(detail);
  if (detailRecord) {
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
  if (statusCode === 401) {
    cooldownUntil = now + 30000;
  } else if (count >= 3 && statusCode >= 400) {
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
      title: '接口调用结果',
      message: payload.message,
      variant: toVariant(payload.statusCode),
      statusCode: payload.statusCode,
      preventDuplicates: payload.preventDuplicates ?? true,
      duration: 3000,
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

const handleUnauthorized = (
  store: AppStore,
  method: string,
  url: string,
  requestBody: string,
  responseText: string
): void => {
  if (canRecoverStoredSession()) {
    if (!sessionRecoveryInFlight) {
      sessionRecoveryInFlight = true;
      const recovery = store.dispatch(loadStoredSession());
      void recovery
        .unwrap()
        .then(() => {
          sessionRecoveryInFlight = false;
          clearUnauthorizedFailures();
          dispatchRequestToast(store, {
            statusCode: 200,
            method,
            url,
            requestBody,
            responseText,
            message: '登录状态已恢复，页面将使用新会话重新请求数据',
            expected: '恢复会话且不刷新整页',
            result: '自动登录成功，已更新当前会话'
          });
        })
        .catch(() => {
          sessionRecoveryInFlight = false;
          persistAccessToken(null);
          store.dispatch(logout());
          if (!window.location.pathname.startsWith('/login')) {
            window.location.assign('/login?reason=session_expired');
          }
        });
    }
    dispatchRequestToast(store, {
      statusCode: 401,
      method,
      url,
      requestBody,
      responseText,
      message: '登录状态失效，正在使用自动登录恢复会话',
      expected: '接口返回 200 且会话有效',
      result: '接口返回 401，已触发自动登录恢复'
    });
    return;
  }

  persistAccessToken(null);
  store.dispatch(logout());
  dispatchRequestToast(store, {
    statusCode: 401,
    method,
    url,
    requestBody,
    responseText,
    message: '登录状态失效，已自动跳转到登录页',
    expected: '接口返回 200 且会话有效',
    result: '接口返回 401，当前会话已失效'
  });
  if (unauthorizedRedirecting) {
    return;
  }
  unauthorizedRedirecting = true;
  const currentPath = window.location.pathname;
  if (!currentPath.startsWith('/login')) {
    window.location.assign('/login?reason=session_expired');
    return;
  }
  unauthorizedRedirecting = false;
};

export const installGlobalFetchGuard = (store: AppStore): void => {
  if (guardInstalled || typeof window === 'undefined') {
    return;
  }
  installConsoleErrorCapture();
  guardInstalled = true;
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = toMethod(input, init);
    const url = toUrl(input);

    // Analytics is best-effort third-party telemetry. Its no-cors requests can
    // legitimately yield opaque status-0 responses and must not be treated as
    // trading-system API failures, throttled, or surfaced to the user.
    if (shouldIgnoreRequestFailure(url)) {
      return originalFetch(input, init);
    }

    const key = toRequestKey(input, init);
    const requestBody = truncate(safeStringify(init?.body ?? ''));

    if (shouldThrottleRequest(key)) {
      const previous = failureMap.get(key);
      const statusCode = previous?.statusCode ?? 429;
      dispatchRequestToast(store, {
        statusCode,
        method,
        url,
        requestBody,
        responseText: '请求被客户端节流，等待冷却窗口结束后再重试',
        message: `已拦截重复失败请求：${method} ${url}`,
        expected: '请求失败后指数退避并有限重试',
        result: '短时间内重复失败请求已被节流，避免无限循环',
        preventDuplicates: true
      });
      throw new Error(`Request throttled for repeated failure: ${method} ${url}`);
    }

    const response = await originalFetch(input, init);
    if (response.ok) {
      clearFailure(key);
      return response;
    }

    const rawResponseText = truncate(await response.clone().text());
    const responsePayload = parseJsonRecord(rawResponseText);
    const errorMessage = extractErrorMessage(responsePayload);
    const errorCode = extractErrorCode(responsePayload);
    const stacktrace = extractErrorStacktrace(responsePayload);
    const responseText = formatResponseText(rawResponseText, responsePayload, stacktrace);
    const statusCode = response.status;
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
        handleUnauthorized(store, method, url, requestBody, responseText);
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
          message: `接口拒绝了已验证会话：${method} ${url}`,
          expected: '业务接口接受已验证的当前会话',
          result: '接口返回 401，但登录 token 已验证；未触发自动登录或页面刷新'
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
      message: errorMessage
        ? `接口调用异常：${method} ${url} · ${errorMessage}`
        : `接口调用异常：${method} ${url}`,
      expected: '接口返回 200',
      result:
        statusCode >= 500 && stacktrace
          ? `接口返回 ${statusCode}，连续失败次数 ${failureState.count}，已附带 stacktrace`
          : `接口返回 ${statusCode}，连续失败次数 ${failureState.count}`
    });
    return response;
  };
};
