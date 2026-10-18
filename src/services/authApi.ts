import { resolveRequestUrl } from './config.js';
import { normalizeLanguage, type Language } from '../i18n';
import { getJwtPayload, isJwtExpired } from '@utils/authToken';

export interface LoginResponse {
  accessToken: string;
  expiresIn: number;
}

export interface SessionUser {
  username: string;
  roles: string[];
  expiresAt: string;
  language?: Language | null;
}

const toCamel = (value: string): string => value.replace(/_([a-z])/g, (_, char) => char.toUpperCase());

const normalizeKeys = <T extends Record<string, unknown>>(payload: Record<string, unknown>): T => {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [toCamel(key), value])) as T;
};

export class AuthApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'AuthApiError';
  }
}

const authFetch = async (url: string, init: RequestInit): Promise<Response> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const abort = () => controller.abort();
  if (init.signal?.aborted) controller.abort();
  init.signal?.addEventListener('abort', abort, { once: true });
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timeout); init.signal?.removeEventListener('abort', abort); }
};

const withJson = async <T>(response: Response): Promise<T> => {
  const text = await response.text();
  if (!text) {
    throw new AuthApiError('Empty response from authentication service');
  }
  try {
    return JSON.parse(text) as T;
  } catch (_error) {
    throw new AuthApiError('Failed to parse authentication response');
  }
};

export const login = async (username: string, password: string, signal?: AbortSignal): Promise<LoginResponse> => {
  const url = resolveRequestUrl('/api/login');
  const response = await authFetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-ATI-Client': 'browser',
      'X-ATI-CSRF': '1'
    },
    body: JSON.stringify({ username, password }),
    signal
  });

  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { detail?: unknown } | null;
    const badCredentials = response.status === 401 || (response.status === 403 && detail?.detail === 'Invalid username or password');
    // Render only known codes, never arbitrary backend/proxy response contents.
    const code = detail?.detail && typeof detail.detail === 'object' && 'code' in detail.detail
      ? detail.detail.code : undefined;
    let message = `登录请求未成功（HTTP ${response.status}），请稍后重试`;
    if (badCredentials) message = '登录失败，请检查账号密码';
    else if (response.status === 403 && code === 'secure_transport_required') message = '登录需要 HTTPS 安全连接，请使用已配置的 HTTPS 地址';
    else if (response.status === 403 && code === 'csrf_rejected') message = '登录来源校验未通过，请检查访问地址与服务器允许的来源配置';
    else if (response.status === 403) message = '登录请求被拒绝（HTTP 403），请检查服务器或反向代理的访问限制';
    else if (response.status === 404 || response.status === 405) message = '登录接口不可用，请检查前后端版本与反向代理路由';
    else if (response.status === 429 || response.status >= 500) message = `登录服务暂时不可用（HTTP ${response.status}），请稍后重试`;
    throw new AuthApiError(message, response.status);
  }

  const data = await withJson<Record<string, unknown>>(response);
  const normalized = normalizeKeys<{ accessToken: string; expiresIn: number }>(data);
  if (!normalized.accessToken) {
    throw new AuthApiError('登录响应缺少访问令牌');
  }
  sessionUserFromToken(normalized.accessToken);
  return normalized;
};


export const refreshBrowserSession = async (): Promise<LoginResponse> => {
  const response = await authFetch(resolveRequestUrl('/api/auth/refresh'), {
    method: 'POST', credentials: 'include',
    headers: { 'X-ATI-CSRF': '1', 'Content-Type': 'application/json' },
    body: '{}'
  });
  if (!response.ok) {
    // Render only known codes, never arbitrary backend/proxy response contents.
    const payload = await response.json().catch(() => null) as { detail?: { code?: string } } | null;
    const code = payload?.detail?.code;
    let message = `无法恢复登录会话（HTTP ${response.status}），请重试或重新登录`;
    if (response.status === 401) message = '登录会话已失效，请重新登录';
    else if (response.status === 403 && code === 'secure_transport_required') message = '登录会话需要 HTTPS 安全连接，请使用已配置的 HTTPS 地址';
    else if (response.status === 403 && code === 'csrf_rejected') message = '登录来源校验未通过，请检查访问地址与服务器允许的来源配置';
    else if (response.status === 404 || response.status === 405) message = '会话恢复接口不可用，请检查前后端版本与反向代理路由';
    else if (response.status === 429 || response.status >= 500) message = `登录服务暂时不可用（HTTP ${response.status}），会话未被主动注销，请稍后重试`;
    throw new AuthApiError(message, response.status);
  }
  const data = normalizeKeys<{ accessToken: string; expiresIn: number }>(await withJson<Record<string, unknown>>(response));
  if (!data.accessToken) throw new AuthApiError('认证响应缺少访问令牌');
  sessionUserFromToken(data.accessToken);
  return data;
};

export const logoutBrowserSession = async (): Promise<void> => {
  const response = await authFetch(resolveRequestUrl('/api/auth/logout'), {
    method: 'POST', credentials: 'include',
    headers: { 'X-ATI-CSRF': '1', 'Content-Type': 'application/json' }, body: '{}'
  });
  if (!response.ok) throw new AuthApiError('未能在服务器退出会话，请重试', response.status);
};

export const mapSessionUserPayload = (payload: unknown): SessionUser | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const normalized = normalizeKeys<{
    username?: string;
    roles?: string[];
    expiresAt?: string;
    language?: string | null;
  }>(payload as Record<string, unknown>);
  if (!normalized.username) {
    return null;
  }
  return {
    username: normalized.username,
    roles: Array.isArray(normalized.roles) ? normalized.roles : [],
    expiresAt: normalized.expiresAt ?? new Date().toISOString(),
    language: normalized.language === 'zh' || normalized.language === 'en'
      ? normalizeLanguage(normalized.language)
      : null
  };
};

export const sessionUserFromToken = (token: string): SessionUser => {
  if (isJwtExpired(token)) {
    throw new AuthApiError('登录状态已过期，请重新登录');
  }
  const claims = getJwtPayload(token);
  const username = typeof claims?.sub === 'string' ? claims.sub.trim() : '';
  if (!username) {
    throw new AuthApiError('登录令牌缺少用户信息');
  }
  const expiresAt = typeof claims?.exp === 'number' && Number.isFinite(claims.exp)
    ? new Date(claims.exp * 1000).toISOString()
    : new Date().toISOString();
  return {
    username,
    roles: Array.isArray(claims?.roles)
      ? claims.roles.filter((role): role is string => typeof role === 'string')
      : [],
    expiresAt,
    language: null
  };
};

export const updateUserPreferences = async (
  token: string,
  preferences: { language: Language }
): Promise<SessionUser> => {
  const url = resolveRequestUrl('/api/auth/preferences');
  const response = await fetch(url, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(preferences)
  });

  if (response.status === 401) {
    throw new AuthApiError('登录状态已过期，请重新登录');
  }
  if (!response.ok) {
    throw new AuthApiError('保存语言设置失败');
  }

  const user = mapSessionUserPayload(await withJson<Record<string, unknown>>(response));
  if (!user) {
    throw new AuthApiError('保存语言设置响应缺少用户信息');
  }
  return user;
};
