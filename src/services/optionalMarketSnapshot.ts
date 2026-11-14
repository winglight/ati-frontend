// Only the chart's optional cache fallback may treat a known cache miss as
// empty. Other requests and transport/authentication failures stay visible.
export const OPTIONAL_LATEST_BAR_HEADER = 'X-ATI-Optional-Latest-Bar';

export const isOptionalLatestBarCacheMiss = (
  url: string,
  method: string,
  headers: Headers,
  status: number,
  detail: unknown
): boolean => {
  if (method !== 'GET' || status !== 404
    || headers.get(OPTIONAL_LATEST_BAR_HEADER) !== 'true'
    || detail !== 'No bar data available for symbol') return false;
  try {
    const path = new URL(url, 'http://localhost').pathname;
    return /\/(?:market)\/bar\/latest$/.test(path);
  } catch { return false; }
};

// The chart can render historical bars without a current quote. This marker
// never changes the HTTP response or permits a required price read to succeed.
export const OPTIONAL_LATEST_PRICE_HEADER = 'X-ATI-Optional-Latest-Price';

export const isOptionalLatestPriceCacheMiss = (
  url: string, method: string, headers: Headers, status: number, detail: unknown
): boolean => {
  if (method !== 'GET' || status !== 404
    || headers.get(OPTIONAL_LATEST_PRICE_HEADER) !== 'true'
    || detail !== 'No latest price data available for symbol') return false;
  try {
    return /\/market\/price\/latest$/.test(new URL(url, 'http://localhost').pathname);
  } catch { return false; }
};
