import { buildGetRequestCoalesceKey, coalesceGetJsonRequest, resolveRequestUrl } from './config.js';
import { normalizeLanguage, type Language } from '../i18n';
import { isJwtExpired } from '@utils/authToken';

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

export const fetchCurrentUser = async (token: string): Promise<SessionUser> => {
  if (isJwtExpired(token)) {
    throw new AuthApiError('登录状态已过期，请重新登录');
  }

  const url = resolveRequestUrl('/api/auth/me');
  const send = async (): Promise<SessionUser> => {
    const response = await fetch(url, {
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (response.status === 401) {
      throw new AuthApiError('登录状态已过期，请重新登录');
    }
    if (!response.ok) {
      throw new AuthApiError('获取用户信息失败');
    }

    const data = await withJson<Record<string, unknown>>(response);
    const normalized = normalizeKeys<{ username: string; roles?: string[]; expiresAt?: string; language?: string | null }>(data);
    return {
      username: normalized.username,
      roles: Array.isArray(normalized.roles) ? normalized.roles : [],
      expiresAt: normalized.expiresAt ?? new Date().toISOString(),
      language: normalized.language === 'zh' || normalized.language === 'en' ? normalizeLanguage(normalized.language) : null
    };
  };

  return coalesceGetJsonRequest(buildGetRequestCoalesceKey(url, token), send);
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

  const data = await withJson<Record<string, unknown>>(response);
  const normalized = normalizeKeys<{ username: string; roles?: string[]; expiresAt?: string; language?: string | null }>(data);
  return {
    username: normalized.username,
    roles: Array.isArray(normalized.roles) ? normalized.roles : [],
    expiresAt: normalized.expiresAt ?? new Date().toISOString(),
    language: normalized.language === 'zh' || normalized.language === 'en' ? normalizeLanguage(normalized.language) : null
  };
};
