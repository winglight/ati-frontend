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
  constructor(message: string) {
    super(message);
    this.name = 'AuthApiError';
  }
}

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

export const login = async (username: string, password: string): Promise<LoginResponse> => {
  const url = resolveRequestUrl('/api/login');
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ username, password })
  });

  if (!response.ok) {
    throw new AuthApiError('登录失败，请检查账号密码');
  }

  const data = await withJson<Record<string, unknown>>(response);
  const normalized = normalizeKeys<{ accessToken: string; expiresIn: number }>(data);
  if (!normalized.accessToken) {
    throw new AuthApiError('登录响应缺少访问令牌');
  }
  return normalized;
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
