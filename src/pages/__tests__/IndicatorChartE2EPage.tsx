import { useCallback, useMemo, useState } from 'react';
import type { MarketBar } from '@features/dashboard/types';
import PineEnabledMarketChart, { type ResinIndicatorLayer } from '@features/dashboard/components/PineEnabledMarketChart';
import IndicatorControls from '@features/indicators/components/IndicatorControls';

export default function IndicatorChartE2EPage() {
  const [layers, setLayers] = useState<ResinIndicatorLayer[]>([]);
  const bars = useMemo<MarketBar[]>(() => Array.from({ length: 360 }, (_, index) => {
    const open = 5100 + Math.sin(index / 12) * 24 + index * 0.08;
    const close = open + Math.sin(index / 3) * 3;
    return {
      timestamp: new Date(Date.UTC(2026, 7, 18, 0, index * 5)).toISOString(),
      open, close, high: Math.max(open, close) + 2, low: Math.min(open, close) - 2, volume: 800 + index * 3
    };
  }), []);
  const handleLayers = useCallback((next: ResinIndicatorLayer[]) => setLayers(next), []);
  return <main style={{ padding: 24, background: '#f8fafc', minHeight: '100vh' }}>
    <section style={{ maxWidth: 1100, margin: '0 auto', background: '#fff', padding: 16, borderRadius: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <strong>Indicator chart integration test</strong>
        <IndicatorControls bars={bars} symbol="TEST" timeframe="5m" onLayersChange={handleLayers} />
      </div>
      <PineEnabledMarketChart bars={bars} intervalSeconds={300} indicatorLayers={layers} />
    </section>
  </main>;
}
