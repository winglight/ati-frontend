import { useMemo, useState } from 'react';
import MarketMonitorPanel from '@features/dashboard/components/MarketMonitorPanel';
import type { MarketBar } from '@features/dashboard/types';

const noop = () => undefined;

export default function MarketMonitorLayoutE2EPage() {
  const [timeframe, setTimeframe] = useState('5m');
  const bars = useMemo<MarketBar[]>(() => Array.from({ length: 120 }, (_, index) => {
    const open = 72_400 + Math.sin(index / 9) * 260 + index * 4;
    const close = open + Math.sin(index / 3) * 55;
    return {
      timestamp: new Date(Date.UTC(2026, 7, 20, 0, index * 5)).toISOString(),
      open,
      close,
      high: Math.max(open, close) + 70,
      low: Math.min(open, close) - 70,
      volume: 600 + index * 8
    };
  }), []);

  return <main style={{ minHeight: '100vh', padding: 20, background: '#f3f6fb' }}>
    <MarketMonitorPanel
      symbols={[{ symbol: 'BTC/USDT', description: 'Bitcoin / Tether', exchange: 'CRYPTO' }]}
      selectedSymbol="BTC/USDT"
      timeframes={[
        { value: '1m', label: '1m' },
        { value: '5m', label: '5m' },
        { value: '15m', label: '15m' },
        { value: '1h', label: '1h' },
        { value: '1d', label: '1d' }
      ]}
      selectedTimeframe={timeframe}
      bars={bars}
      intervalSeconds={300}
      ticker={{ symbol: 'BTC/USDT', last: 73_080, close: 72_560, change: 520, changePercent: 0.72 }}
      availability={null}
      subscription={{ status: 'ready', metadata: { id: 'preview', symbol: 'BTC/USDT', timeframe: '5m', topics: [] }, error: null, connectionStatus: 'connected' }}
      connectionStatus="connected"
      monitorActive
      position={null}
      riskRule={null}
      riskRuleSaving={false}
      onSymbolChange={noop}
      onTimeframeChange={setTimeframe}
      onToggleMonitor={noop}
      onRefresh={noop}
      onSaveRiskRule={noop}
      onToggleRiskRule={noop}
      onRetryConnection={noop}
    />
  </main>;
}
