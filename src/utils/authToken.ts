const JWT_PART_COUNT = 3;

const decodeBase64Url = (value: string): string | null => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padding = (4 - (normalized.length % 4)) % 4;
  try {
    return globalThis.atob(`${normalized}${'='.repeat(padding)}`);
  } catch (_error) {
    return null;
  }
};

export const getJwtPayload = (token: string): Record<string, unknown> | null => {
  const parts = token.trim().split('.');
  if (parts.length !== JWT_PART_COUNT || !parts[1]) {
    return null;
  }

  const payload = decodeBase64Url(parts[1]);
  if (!payload) {
    return null;
  }

  try {
    const parsed = JSON.parse(payload) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch (_error) {
    return null;
  }
};

export const getJwtExpirationMs = (token: string): number | null => {
  const payload = getJwtPayload(token);
  return typeof payload?.exp === 'number' && Number.isFinite(payload.exp)
    ? payload.exp * 1000
    : null;
};

export const isJwtExpired = (
  token: string | null | undefined,
  nowMs: number = Date.now(),
  clockSkewMs: number = 30000
): boolean => {
  if (!token) {
    return false;
  }
  const expiresAtMs = getJwtExpirationMs(token);
  if (expiresAtMs == null) {
    return false;
  }
  return expiresAtMs <= nowMs + clockSkewMs;
};
