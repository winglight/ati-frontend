import { useMemo } from 'react';
import { useTranslation } from '@i18n';
import type { BrokerCapabilities, BrokerProfile } from '@services/brokerRuntimeApi';
import Modal from './Modal';
import styles from './BrokerAdapterHelpModal.module.css';

interface BrokerAdapterHelpModalProps {
  open: boolean;
  profiles: BrokerProfile[];
  onClose: () => void;
}

const capabilityDefaults: Record<string, BrokerCapabilities> = {
  sim: {
    assetClasses: ['STK', 'FUT'],
    orderTypes: ['MKT', 'LMT', 'STP', 'STP LMT'],
    timeInForce: ['DAY', 'GTC'],
    marketDataStreams: ['historical_bars', 'realtime_price', 'tick_by_tick'],
    accountFeatures: ['summary', 'positions', 'pnl', 'position_updates'],
    supportsFractional: false,
    supportsShorting: true,
    supportsReplace: false,
    supportsPartialFills: false,
    supportsScreener: false,
    supportsOptions: false,
    supportsFutures: true,
    symbolExamples: {
      STK: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'META', 'GOOGL', 'TSLA', 'AMD', 'JPM', 'SPY'],
      FUT: ['ES', 'MES', 'NQ', 'MNQ', 'YM', 'MYM', 'RTY', 'M2K']
    }
  },
  ibkr_paper: {
    assetClasses: ['STK', 'FUT'],
    orderTypes: ['MKT', 'LMT', 'STP', 'STP LMT'],
    timeInForce: ['DAY', 'GTC'],
    marketDataStreams: ['historical_bars', 'realtime_price', 'tick_by_tick'],
    accountFeatures: ['summary', 'positions', 'pnl', 'position_updates'],
    supportsFractional: false,
    supportsShorting: true,
    supportsReplace: false,
    supportsPartialFills: true,
    supportsScreener: true,
    supportsOptions: false,
    supportsFutures: true,
    symbolExamples: {}
  },
  alpaca_paper: {
    assetClasses: ['STK', 'ETF'],
    orderTypes: ['MKT', 'LMT', 'STP', 'STP LMT'],
    timeInForce: ['DAY', 'GTC'],
    marketDataStreams: ['historical_bars', 'realtime_price', 'tick_by_tick'],
    accountFeatures: ['summary', 'positions', 'pnl', 'position_updates'],
    supportsFractional: false,
    supportsShorting: true,
    supportsReplace: false,
    supportsPartialFills: true,
    supportsScreener: false,
    supportsOptions: false,
    supportsFutures: false,
    symbolExamples: { STK: ['AAPL', 'TSLA', 'NVDA'], ETF: ['SPY', 'QQQ'] }
  },
  ccxt_crypto: {
    assetClasses: ['CRYPTO_SPOT', 'CRYPTO_PERPETUAL'],
    orderTypes: ['MKT', 'LMT'],
    timeInForce: ['GTC', 'IOC'],
    marketDataStreams: ['historical_bars', 'realtime_price', 'tick_by_tick', 'mark', 'index', 'funding'],
    accountFeatures: ['summary', 'positions', 'position_updates', 'multi_account', 'reconciliation_v2', 'position_risk_v1', 'funding_ledger_v1'],
    supportsFractional: true,
    supportsShorting: true,
    supportsReplace: false,
    supportsPartialFills: true,
    supportsScreener: false,
    supportsOptions: false,
    supportsFutures: true,
    symbolExamples: {
      CRYPTO_SPOT: ['BTC/USDT', 'ETH/USDT'],
      CRYPTO_PERPETUAL: ['BTC/USDT:USDT', 'ETH/USDT:USDT']
    }
  },
  projectx_topstep: {
    assetClasses: ['FUT'],
    orderTypes: ['MKT', 'LMT', 'STP', 'STP LMT'],
    timeInForce: ['DAY', 'GTC'],
    marketDataStreams: ['historical_bars', 'realtime_price', 'tick_by_tick'],
    accountFeatures: ['summary', 'positions', 'pnl', 'position_updates'],
    supportsFractional: false,
    supportsShorting: true,
    supportsReplace: false,
    supportsPartialFills: false,
    supportsScreener: false,
    supportsOptions: false,
    supportsFutures: true,
    symbolExamples: { FUT: ['MNQ'] }
  }
};

export const resolveBrokerCapabilities = (profile: BrokerProfile): BrokerCapabilities | null =>
  profile.capabilities ?? capabilityDefaults[profile.profileId] ?? null;

export const resolveBrokerTradingProducts = (
  profile: BrokerProfile,
  capabilities: BrokerCapabilities | null
): string[] =>
  capabilityDefaults[profile.profileId]?.assetClasses ?? capabilities?.assetClasses ?? [];

function BrokerAdapterHelpModal({ open, profiles, onClose }: BrokerAdapterHelpModalProps) {
  const { t } = useTranslation();
  const rows = useMemo(
    () => profiles.map((profile) => ({ profile, capabilities: resolveBrokerCapabilities(profile) })),
    [profiles]
  );

  const assetLabel = (asset: string): string =>
    t(`topbar.broker_switch.help.assets.${asset}`, { defaultValue: asset });

  const formatProducts = (
    profile: BrokerProfile,
    capabilities: BrokerCapabilities | null
  ): string => {
    const products = resolveBrokerTradingProducts(profile, capabilities);
    if (!products.length) return t('topbar.broker_switch.help.not_declared');
    return products.map(assetLabel).join('、');
  };

  const formatFeatures = (capabilities: BrokerCapabilities | null): string[] => {
    if (!capabilities) return [t('topbar.broker_switch.help.not_declared')];
    const values = [
      capabilities.accountFeatures.length
        ? t('topbar.broker_switch.help.features.account')
        : null,
      capabilities.orderTypes.length
        ? t('topbar.broker_switch.help.features.orders', {
            orders: capabilities.orderTypes.join(', '),
            tif: capabilities.timeInForce.join(', ')
          })
        : null,
      capabilities.marketDataStreams.length
        ? t('topbar.broker_switch.help.features.market_data')
        : null,
      capabilities.supportsScreener ? t('topbar.broker_switch.help.features.scanner') : null,
      capabilities.supportsShorting ? t('topbar.broker_switch.help.features.shorting') : null
    ];
    return values.filter((value): value is string => Boolean(value));
  };

  const formatLimits = (profile: BrokerProfile, capabilities: BrokerCapabilities | null): string[] => {
    const values: string[] = [];
    if (profile.environment === 'PAPER') values.push(t('topbar.broker_switch.help.limits.paper_only'));
    if ((profile.adapterType ?? profile.profileId) === 'ccxt_crypto') {
      values.push(t('topbar.broker_switch.help.limits.demo_only'));
      values.push(t('topbar.broker_switch.help.limits.no_margin_or_borrow'));
      values.push(t('topbar.broker_switch.help.limits.perpetual_fixed_policy'));
    }
    if (profile.environment === 'SIMULATED') values.push(t('topbar.broker_switch.help.limits.simulated_only'));
    if (capabilities && !capabilities.supportsOptions) values.push(t('topbar.broker_switch.help.limits.no_options'));
    if (capabilities && !capabilities.supportsFractional) values.push(t('topbar.broker_switch.help.limits.no_fractional'));
    if (capabilities && !capabilities.supportsReplace) values.push(t('topbar.broker_switch.help.limits.no_replace'));
    if (capabilities && !capabilities.supportsScreener) values.push(t('topbar.broker_switch.help.limits.no_scanner'));
    const profileLimit = t(`topbar.broker_switch.help.profile.${profile.profileId}.limit`, {
      defaultValue: ''
    });
    if (profileLimit) values.unshift(profileLimit);
    return values.length ? values : [t('topbar.broker_switch.help.not_declared')];
  };

  return (
    <Modal
      open={open}
      title={t('topbar.broker_switch.help.title')}
      subtitle={t('topbar.broker_switch.help.subtitle')}
      onClose={onClose}
      size="lg"
    >
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('topbar.broker_switch.help.adapter')}</th>
              <th>{t('topbar.broker_switch.help.purpose')}</th>
              <th>{t('topbar.broker_switch.help.products')}</th>
              <th>{t('topbar.broker_switch.help.features_title')}</th>
              <th>{t('topbar.broker_switch.help.limits_title')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ profile, capabilities }) => (
              <tr key={profile.profileId}>
                <td>
                  <strong>{profile.displayName}</strong>
                  <span className={styles.meta}>
                    {profile.environment} · {profile.active
                      ? t('topbar.broker_switch.active')
                      : profile.configured && profile.installed
                        ? t('topbar.broker_switch.available')
                        : t('topbar.broker_switch.not_configured')}
                  </span>
                </td>
                <td>
                  {t(`topbar.broker_switch.help.profile.${profile.profileId}.purpose`, {
                    defaultValue: t('topbar.broker_switch.help.profile.default.purpose')
                  })}
                </td>
                <td>{formatProducts(profile, capabilities)}</td>
                <td><ul>{formatFeatures(capabilities).map((item) => <li key={item}>{item}</li>)}</ul></td>
                <td><ul>{formatLimits(profile, capabilities).map((item) => <li key={item}>{item}</li>)}</ul></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.note}>{t('topbar.broker_switch.help.note')}</p>
    </Modal>
  );
}

export default BrokerAdapterHelpModal;
