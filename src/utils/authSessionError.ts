// Status takes precedence over human-readable messages. A service outage is not logout.
export const isSessionExpiredError = (payload: { status?: number | null; message?: string | null }): boolean => payload.status === 401;
