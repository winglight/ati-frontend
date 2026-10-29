import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from '@i18n';
import clsx from 'clsx';
import PanelCard from './PanelCard';
import styles from './AccountSummaryCard.module.css';
import type { AccountSummary, AccountValuationCurrency } from '../types';
import { formatDashboardCurrency, formatDashboardCurrencyTitle } from '../utils/currencyFormatting';
import { assetClassLabel, resolveAccountSummaryAssetClass } from '@utils/instruments';

interface AccountSummaryCardProps {
  account: AccountSummary;
  children?: ReactNode;
  activeAdapterId?: string | null;
  accounts?: AccountSummary[];
  selectedAccountId?: string | null;
  onSelectAccount?: (accountId: string) => void;
}

export const accountValuationCurrencies = (
  activeAdapterId: string | null | undefined
): AccountValuationCurrency[] => (
  activeAdapterId === 'ccxt_crypto'
      ? ['USD', 'USDT', 'USDC']
      : ['USD']
);

function AccountSummaryCard({
  account,
  children,
  activeAdapterId,
  accounts = [],
  selectedAccountId,
  onSelectAccount
}: AccountSummaryCardProps) {
  const { t, i18n } = useTranslation();
  const [showAccountId, setShowAccountId] = useState(false);
  const [valuationCurrency, setValuationCurrency] = useState<AccountValuationCurrency>('USD');
  const allowedValuationCurrencies = accountValuationCurrencies(activeAdapterId);

  useEffect(() => {
    if (!allowedValuationCurrencies.includes(valuationCurrency)) {
      setValuationCurrency('USD');
    }
  }, [allowedValuationCurrencies, valuationCurrency]);

  const valuation = account.valuations?.[valuationCurrency] ?? {
    currency: valuationCurrency,
    balance: account.balance,
    equity: account.equity,
    available: account.available,
    marginUsed: account.marginUsed,
    pnlRealized: account.pnlRealized,
    pnlUnrealized: account.pnlUnrealized
  };

  const maskedAccountId = useMemo(() => {
    const id = account.accountId ?? '';
    const visible = 2;
    if (id.length <= visible) return id;
    return `${id.slice(0, visible)}${'*'.repeat(id.length - visible)}`;
  }, [account.accountId]);

  const showAccountTabs = accounts.length > 1 && Boolean(onSelectAccount);
  const accountTabs = showAccountTabs ? (
    <div className={styles.accountTabs} role="tablist" aria-label={t('dashboard.account.title')}>
      {accounts.map((item) => {
        const active = (selectedAccountId ?? account.accountId) === item.accountId;
        return (
          <button
            key={item.accountId}
            type="button"
            role="tab"
            aria-selected={active}
            className={clsx(styles.accountTab, active && styles.accountTabActive)}
            onClick={() => onSelectAccount?.(item.accountId)}
            title={item.accountId}
          >
            {assetClassLabel(
              resolveAccountSummaryAssetClass(item.accountId, item.assetClass),
              i18n.language
            )}
          </button>
        );
      })}
    </div>
  ) : undefined;

  const metricItems: Array<{
    key: string;
    label: string;
    value: string;
    title?: string;
    variant?: 'default' | 'strong' | 'pnl' | 'accent';
    positive?: boolean;
  }> = [
    {
      key: 'equity',
      label: t('dashboard.account.metrics.equity'),
      value: formatDashboardCurrency(valuation.equity, valuation.currency),
      title: formatDashboardCurrencyTitle(valuation.equity, valuation.currency),
      variant: 'strong'
    },
    {
      key: 'balance',
      label: t('dashboard.account.metrics.balance'),
      value: formatDashboardCurrency(valuation.balance, valuation.currency),
      title: formatDashboardCurrencyTitle(valuation.balance, valuation.currency)
    },
    {
      key: 'available',
      label: t('dashboard.account.metrics.available'),
      value: formatDashboardCurrency(valuation.available, valuation.currency),
      title: formatDashboardCurrencyTitle(valuation.available, valuation.currency)
    },
    {
      key: 'marginUsed',
      label: t('dashboard.account.metrics.margin_used'),
      value: formatDashboardCurrency(valuation.marginUsed, valuation.currency),
      title: formatDashboardCurrencyTitle(valuation.marginUsed, valuation.currency)
    },
    {
      key: 'pnlRealized',
      label: t('dashboard.account.metrics.realized_pnl'),
      value: formatDashboardCurrency(valuation.pnlRealized, valuation.currency),
      title: formatDashboardCurrencyTitle(valuation.pnlRealized, valuation.currency),
      variant: 'pnl',
      positive: valuation.pnlRealized === null ? undefined : valuation.pnlRealized >= 0
    },
    {
      key: 'pnlUnrealized',
      label: t('dashboard.account.metrics.unrealized_pnl'),
      value: formatDashboardCurrency(valuation.pnlUnrealized, valuation.currency),
      title: formatDashboardCurrencyTitle(valuation.pnlUnrealized, valuation.currency),
      variant: 'pnl',
      positive: valuation.pnlUnrealized === null ? undefined : valuation.pnlUnrealized >= 0
    }
  ];

  return (
    <PanelCard
      className={styles.card}
      dense
    >
      {accountTabs}
      <div className={styles.metaRow}>
        <div className={styles.accountGroup}>
          <div className={styles.accountId}>{t('dashboard.account.labels.account')}：{showAccountId ? account.accountId : maskedAccountId}</div>
          <button
            type="button"
            className={styles.visibilityToggle}
            onClick={() => setShowAccountId((v) => !v)}
            aria-pressed={showAccountId}
            aria-label={showAccountId ? t('dashboard.account.visibility.hide') : t('dashboard.account.visibility.show')}
            title={showAccountId ? t('dashboard.account.visibility.hide') : t('dashboard.account.visibility.show')}
          >
            {/* eye / eye-off icon */}
            {showAccountId ? (
              <svg viewBox="0 0 24 24" className={styles.eyeIcon} aria-hidden="true">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z" fill="none" stroke="currentColor" strokeWidth="1.5"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className={styles.eyeIcon} aria-hidden="true">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M3 3l18 18" fill="none" stroke="currentColor" strokeWidth="1.5"/>
              </svg>
            )}
          </button>
        </div>
        {allowedValuationCurrencies.length > 1 ? (
          <select
            className={styles.valuationSelect}
            value={valuationCurrency}
            onChange={(event) => setValuationCurrency(event.target.value as AccountValuationCurrency)}
            aria-label={t('dashboard.account.labels.valuation_currency')}
          >
            {allowedValuationCurrencies.map((currency) => (
              <option key={currency} value={currency}>{currency}</option>
            ))}
          </select>
        ) : (
          <span className={styles.valuationCurrency}>{valuationCurrency}</span>
        )}
      </div>
      <div className={styles.metricsGrid}>
        {metricItems.map((item) => (
          <div key={item.key} className={styles.metricTile}>
            <div className={styles.metricCell}>
              <span className={styles.label}>{item.label}</span>
              <span
                className={clsx({
                  [styles.metricValue]: !item.variant || item.variant === 'default',
                  [styles.metricValueStrong]: item.variant === 'strong',
                  [styles.metricValuePnl]: item.variant === 'pnl',
                  [styles.metricValueAccent]: item.variant === 'accent'
                })}
                data-positive={item.variant === 'pnl' ? item.positive : undefined}
                title={item.title}
              >
                {item.value}
              </span>
            </div>
          </div>
        ))}
      </div>
      {children ? <div className={styles.accountDetails}>{children}</div> : null}
    </PanelCard>
  );
}

export default AccountSummaryCard;
