const currencySupportCache = new Map<string, boolean>();

function normalizeCurrencyCode(currency: string | null | undefined) {
  const trimmed = currency?.trim().toUpperCase();
  return trimmed || 'USD';
}

function isSupportedCurrencyCode(currency: string) {
  const cached = currencySupportCache.get(currency);
  if (cached !== undefined) {
    return cached;
  }
  const supported = /^[A-Z]{3}$/.test(currency) && (() => {
    try {
      new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(0);
      return true;
    } catch (_error) {
      return false;
    }
  })();
  currencySupportCache.set(currency, supported);
  return supported;
}

function formatNumberWithCurrencyLabel(
  value: number,
  currency: string,
  options: Intl.NumberFormatOptions
) {
  return `${value.toLocaleString('en-US', options)} ${currency}`;
}

export function formatDashboardCurrency(value: number | null, currency: string | null | undefined) {
  if (value === null) return '—';
  const symbol = normalizeCurrencyCode(currency);
  const options: Intl.NumberFormatOptions = {
    style: 'currency',
    currency: symbol,
    maximumFractionDigits: 2
  };
  if (!isSupportedCurrencyCode(symbol)) {
    return formatNumberWithCurrencyLabel(value, symbol, { maximumFractionDigits: 2 });
  }
  return value.toLocaleString('en-US', {
    ...options
  });
}

export function formatDashboardCurrencyTitle(value: number | null, currency: string | null | undefined) {
  if (value === null) return '—';
  const symbol = normalizeCurrencyCode(currency);
  const options: Intl.NumberFormatOptions = {
    style: 'currency',
    currency: symbol,
    minimumFractionDigits: 2,
    maximumFractionDigits: 6
  };
  if (!isSupportedCurrencyCode(symbol)) {
    return formatNumberWithCurrencyLabel(value, symbol, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6
    });
  }
  return value.toLocaleString('en-US', {
    ...options
  });
}
