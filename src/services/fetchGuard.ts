import { Store } from '@reduxjs/toolkit';
import { logout } from '@store/slices/authSlice';
import { addToast } from '@store/slices/toastSlice';
import { persistAccessToken } from '@store/thunks/auth';
import type { RootState } from '@store/index';

type AppStore = Store<RootState>;

interface FailureState {
  count: number;
  lastFailedAt: number;
  cooldownUntil: number;
  statusCode: number;
}

const failureMap = new Map<string, FailureState>();

const MAX_RESPONSE_TEXT = 1500;
let unauthorizedRedirecting = false;
let guardInstalled = false;

const nowMs = (): number => Date.now();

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
      duration: 9000,
      debug: {
        page: window.location.pathname,
        action: `${payload.method} ${payload.url}`,
        request: payload.requestBody,
        response: payload.responseText,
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
  guardInstalled = true;
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = toMethod(input, init);
    const url = toUrl(input);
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

    const responseText = truncate(await response.clone().text());
    const statusCode = response.status;
    const failureState = recordFailure(key, statusCode);

    if (statusCode === 401) {
      const isLoginRequest = url.includes('/login');
      if (!isLoginRequest) {
        handleUnauthorized(store, method, url, requestBody, responseText);
      }
      return response;
    }

    dispatchRequestToast(store, {
      statusCode,
      method,
      url,
      requestBody,
      responseText,
      message: `接口调用异常：${method} ${url}`,
      expected: '接口返回 200',
      result: `接口返回 ${statusCode}，连续失败次数 ${failureState.count}`
    });
    return response;
  };
};
