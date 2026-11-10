import { JSDOM } from 'jsdom';
import { cleanup, fireEvent, render } from '@testing-library/react';
import CandlestickChart from './CandlestickChart';
import type { MarketBar, TradeMarker } from '../types';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

(async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });

  const previousWindow = (globalThis as { window?: Window }).window;
  const previousDocument = (globalThis as { document?: Document }).document;
  const previousNavigator = (globalThis as { navigator?: Navigator }).navigator;
  const previousMutationObserver = (globalThis as { MutationObserver?: typeof MutationObserver }).MutationObserver;
  const previousHTMLElement = (globalThis as { HTMLElement?: typeof HTMLElement }).HTMLElement;
  const previousSVGElement = (globalThis as { SVGElement?: typeof SVGElement }).SVGElement;
  const previousNode = (globalThis as { Node?: typeof Node }).Node;
  const previousGetComputedStyle = (globalThis as { getComputedStyle?: typeof getComputedStyle }).getComputedStyle;
  const previousRequestAnimationFrame = (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame;
  const previousCancelAnimationFrame = (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame;
  const previousResizeObserver = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;

  (globalThis as { window?: Window }).window = dom.window as unknown as Window;
  (globalThis as { document?: Document }).document = dom.window.document as unknown as Document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    writable: true,
    configurable: true
  });
  (globalThis as { MutationObserver?: typeof MutationObserver }).MutationObserver = dom.window
    .MutationObserver as unknown as typeof MutationObserver;
  (globalThis as { HTMLElement?: typeof HTMLElement }).HTMLElement = dom.window
    .HTMLElement as unknown as typeof HTMLElement;
  (globalThis as { SVGElement?: typeof SVGElement }).SVGElement = dom.window
    .SVGElement as unknown as typeof SVGElement;
  (globalThis as { Node?: typeof Node }).Node = dom.window.Node as unknown as typeof Node;
  (globalThis as { getComputedStyle?: typeof getComputedStyle }).getComputedStyle =
    dom.window.getComputedStyle.bind(dom.window);
  const requestAnimationFrameShim: typeof requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16) as unknown as number);
  const cancelAnimationFrameShim: typeof cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((handle: number) => clearTimeout(handle));
  dom.window.requestAnimationFrame = requestAnimationFrameShim;
  dom.window.cancelAnimationFrame = cancelAnimationFrameShim;
  (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame = requestAnimationFrameShim;
  (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame = cancelAnimationFrameShim;

  class ResizeObserverMock {
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  }

  (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver =
    ResizeObserverMock as unknown as typeof ResizeObserver;

  const originalClientWidth = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return 240;
    }
  });

  try {
    const baseTime = new Date('2026-04-17T14:30:00Z').getTime();
    const bars: MarketBar[] = Array.from({ length: 20 }, (_, index) => {
      const open = 100 + index;
      return {
        timestamp: new Date(baseTime + index * 5 * 60 * 1000).toISOString(),
        open,
        high: open + 2,
        low: open - 1,
        close: open + 1,
        volume: 1000 + index * 50
      };
    });
    const markers: TradeMarker[] = [
      { id: 'm0', timestamp: '2026-04-17T14:35:00Z', side: 'buy', price: 100.5, quantity: 2, positionEffect: 'open' },
      { id: 'm1', timestamp: '2026-04-17T15:59:30Z', side: 'sell', price: 118.5, quantity: 1, positionEffect: 'close' },
      { id: 'm2', timestamp: '2026-04-17T14:25:00Z', side: 'buy', price: 99.5 }
    ];

    const view = render(<CandlestickChart bars={bars} tradeMarkers={markers} height={320} intervalSeconds={300} />);

    await new Promise((resolve) => setTimeout(resolve, 0));

    const tradeMarkers = view.container.querySelectorAll('polygon');
    assert(tradeMarkers.length === 2, 'only in-range trade markers should render');
    assert(view.container.textContent?.includes('O'), 'buy marker should render open label');
    assert(view.container.textContent?.includes('C'), 'sell marker should render close label');
    assert(!view.container.textContent?.includes('@100.50'), 'buy marker should not render quantity@price text');
    assert(!view.container.textContent?.includes('@118.50'), 'sell marker should not render quantity@price text');
    const buyPoints = (tradeMarkers[0]?.getAttribute('points') ?? '').split(/\s+/).map((point) =>
      point.split(',').map((value) => Number.parseFloat(value))
    );
    const sellPoints = (tradeMarkers[1]?.getAttribute('points') ?? '').split(/\s+/).map((point) =>
      point.split(',').map((value) => Number.parseFloat(value))
    );
    assert(
      buyPoints.length === 3 && buyPoints[0]![1]! < buyPoints[1]![1]! && buyPoints[0]![1]! < buyPoints[2]![1]!,
      'buy marker triangle should point upward'
    );
    assert(
      sellPoints.length === 3 && sellPoints[0]![1]! > sellPoints[1]![1]! && sellPoints[0]![1]! > sellPoints[2]![1]!,
      'sell marker triangle should point downward'
    );

    const svgs = view.container.querySelectorAll('svg');
    assert(svgs.length === 2, 'chart should render a fixed y-axis svg and a scrollable plot svg');
    const plotSvg = svgs[1];
    if (!(plotSvg instanceof SVGElement)) {
      throw new Error('plot svg should render');
    }
    assert(plotSvg.style.width === '642px', 'plot width should include both-side scroll room for chart labels');
    const initialVolumeBars = Array.from(plotSvg.querySelectorAll('rect')).filter((node) => {
      const fill = node.getAttribute('fill') ?? '';
      return fill.includes('59, 130, 246') || fill.includes('236, 72, 153');
    });
    const initialVolumeBottom = Math.max(
      ...initialVolumeBars.map((node) => (
        Number.parseFloat(node.getAttribute('y') ?? '0') + Number.parseFloat(node.getAttribute('height') ?? '0')
      ))
    );
    const timeLabels = Array.from(plotSvg.querySelectorAll('text')).filter((node) => {
      const y = Number.parseFloat(node.getAttribute('y') ?? '0');
      return y > initialVolumeBottom;
    });
    assert(timeLabels.length > 0, 'x-axis time labels should render below the volume area');
    assert(timeLabels.length <= 3, 'time labels should be sparse enough for the visible viewport');
    assert(
      timeLabels.every((node) => Number.parseFloat(node.getAttribute('y') ?? '0') > initialVolumeBottom + 8),
      'x-axis time labels should not overlap volume bars'
    );

    const dailyBars: MarketBar[] = Array.from({ length: 24 }, (_, index) => {
      const open = 200 + index;
      return {
        timestamp: new Date(Date.UTC(2026, 5, 10 + index, 12, 0, 0)).toISOString(),
        open,
        high: open + 4,
        low: open - 3,
        close: open + (index % 2 === 0 ? 2 : -2),
        volume: 1500 + index * 25
      };
    });
    const dailyView = render(
      <CandlestickChart bars={dailyBars} height={320} intervalSeconds={24 * 60 * 60} />
    );
    const dailyPlotSvg = dailyView.container.querySelectorAll('svg')[1];
    if (!(dailyPlotSvg instanceof SVGElement)) {
      throw new Error('daily plot svg should render');
    }
    const dailyVolumeBars = Array.from(dailyPlotSvg.querySelectorAll('rect')).filter((node) => {
      const fill = node.getAttribute('fill') ?? '';
      return fill.includes('59, 130, 246') || fill.includes('236, 72, 153');
    });
    const dailyVolumeBottom = Math.max(
      ...dailyVolumeBars.map((node) => (
        Number.parseFloat(node.getAttribute('y') ?? '0') + Number.parseFloat(node.getAttribute('height') ?? '0')
      ))
    );
    const dailyTimeLabels = Array.from(dailyPlotSvg.querySelectorAll('text')).filter((node) => {
      const y = Number.parseFloat(node.getAttribute('y') ?? '0');
      return y > dailyVolumeBottom;
    });
    assert(dailyTimeLabels.length > 0, 'daily x-axis labels should render');
    assert(
      dailyTimeLabels.every((node) => !/:\d{2}/.test(node.textContent ?? '')),
      'daily x-axis labels should render dates without intraday time'
    );
    const dailyLabelX = dailyTimeLabels.map((node) => Number.parseFloat(node.getAttribute('x') ?? '0'));
    assert(
      dailyLabelX.every((x, index) => index === 0 || x - dailyLabelX[index - 1]! >= 72),
      'daily x-axis labels should keep enough horizontal spacing'
    );
    dailyView.unmount();

    view.rerender(
      <CandlestickChart
        bars={bars}
        height={320}
        intervalSeconds={300}
        overlays={[
          { id: 'tp', price: 118.2, label: 'TP 118.20', color: '#22c55e' },
          { id: 'last', price: 118.1, label: '最新 118.10', color: '#f59e0b' },
          { id: 'mid', price: 117.95, label: 'MID 117.95', color: '#a855f7' },
          { id: 'sl', price: 117.9, label: 'SL 117.90', color: '#ef4444' }
        ]}
      />
    );

    const expectedOverlayLabels = ['TP 118.20', '最新 118.10', 'MID 117.95', 'SL 117.90'];
    for (const label of expectedOverlayLabels) {
      assert(view.container.textContent?.includes(label), `${label} overlay label should render`);
    }
    const overlayLabels = Array.from(view.container.querySelectorAll('div')).filter((node) =>
      expectedOverlayLabels.includes(node.textContent ?? '') && node.style.top !== ''
    ) as HTMLDivElement[];
    assert(overlayLabels.length === 4, 'all overlay labels should render as fixed labels over the chart');
    const overlayTops = overlayLabels.map((label) => Number.parseFloat(label.style.top));
    assert(
      overlayTops.every((top, index) => index === 0 || top > overlayTops[index - 1]!),
      'overlay labels should stack from top to bottom without overlap'
    );
    assert(
      overlayLabels.every((label) => label.style.width.endsWith('px')),
      'fixed overlay labels should have stable measured widths'
    );

    const chartViewport = plotSvg.parentElement as HTMLDivElement | null;
    assert(chartViewport, 'plot svg should have a scroll viewport');
    Object.defineProperty(plotSvg, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 282,
        bottom: 320,
        width: 282,
        height: 320,
        toJSON: () => ({})
      })
    });
    fireEvent(
      plotSvg,
      new dom.window.MouseEvent('pointermove', {
        bubbles: true,
        clientX: 120,
        clientY: 60
      })
    );
    assert(view.container.textContent?.includes('Vol'), 'hover OHLC bar should render volume label');
    assert(view.container.textContent?.includes('+1.00'), 'hover OHLC bar should render close-open delta');

    const widthBeforeWheel = Number.parseFloat(plotSvg.style.width);
    const initialCandle = Array.from(plotSvg.querySelectorAll('rect')).find((node) =>
      node.getAttribute('stroke') === '#23856e' || node.getAttribute('stroke') === '#c65b66'
    );
    const initialCandleWidth = Number.parseFloat(initialCandle?.getAttribute('width') ?? '0');
    if (!chartViewport) {
      throw new Error('chart viewport should render before wheel zoom test');
    }
    fireEvent.wheel(chartViewport, { deltaY: -120, clientX: 120, clientY: 80 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const widthAfterWheel = Number.parseFloat((view.container.querySelectorAll('svg')[1] as SVGElement).style.width);
    assert(widthAfterWheel > widthBeforeWheel, 'plain mouse wheel should zoom candle width');
    for (let index = 0; index < 16; index += 1) {
      fireEvent.wheel(chartViewport, { deltaY: -120, clientX: 120, clientY: 80 });
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const widthAfterRepeatedZoom = Number.parseFloat(
      (view.container.querySelectorAll('svg')[1] as SVGElement).style.width
    );
    assert(
      widthAfterRepeatedZoom === widthBeforeWheel + bars.length * initialCandleWidth,
      'mouse wheel zoom should cap candle width at twice the default size'
    );

    const sparseBars = bars.slice(0, 4);
    view.rerender(<CandlestickChart bars={sparseBars} height={320} intervalSeconds={300} />);
    const sparsePlotSvg = view.container.querySelectorAll('svg')[1];
    if (!(sparsePlotSvg instanceof SVGElement)) {
      throw new Error('sparse plot svg should render');
    }
    const sparseViewport = sparsePlotSvg.parentElement as HTMLDivElement | null;
    assert(sparseViewport, 'sparse plot svg should retain its scroll viewport');
    Object.defineProperty(sparsePlotSvg, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 240,
        bottom: 320,
        width: 240,
        height: 320,
        toJSON: () => ({})
      })
    });
    const sparseCandles = Array.from(sparsePlotSvg.querySelectorAll('rect')).filter((node) =>
      node.getAttribute('stroke') === '#23856e' || node.getAttribute('stroke') === '#c65b66'
    );
    const sparseCandleX = sparseCandles.map((node) => Number.parseFloat(node.getAttribute('x') ?? '0'));
    assert(
      sparseCandleX.length === sparseBars.length &&
        sparseCandleX[0]! > 180 &&
        sparseCandleX.every((x, index) => index === 0 || x > sparseCandleX[index - 1]!),
      'short candle series should preserve left-side room and ordered positions in scrollable chart coordinates'
    );
    fireEvent.pointerLeave(sparseViewport!);
    assert(!view.container.querySelector('.chartHoverBar'), 'leaving the plot should clear hover data');
    const sparseChartWidth = Number.parseFloat(sparsePlotSvg.style.width);
    const lastSparseCandle = sparseCandles[sparseCandles.length - 1]!;
    const lastSparseCandleCenter =
      Number.parseFloat(lastSparseCandle.getAttribute('x') ?? '0') +
      Number.parseFloat(lastSparseCandle.getAttribute('width') ?? '0') / 2;
    const lastSparseCandleClientX = (lastSparseCandleCenter / sparseChartWidth) * 240;
    fireEvent(
      sparsePlotSvg,
      new dom.window.MouseEvent('pointermove', {
        bubbles: true,
        clientX: lastSparseCandleClientX,
        clientY: 60
      })
    );
    assert(view.container.textContent?.includes('Vol'), 'hover data should still render over right-aligned candles');

    const clusteredBars: MarketBar[] = Array.from({ length: 80 }, (_, index) => {
      const open = index < 60 ? 100 + index * 0.1 : 1000 + index;
      return {
        timestamp: new Date(baseTime + index * 5 * 60 * 1000).toISOString(),
        open,
        high: open + 1,
        low: open - 1,
        close: open + 0.5,
        volume: 1000
      };
    });
    view.rerender(<CandlestickChart bars={clusteredBars} height={320} intervalSeconds={300} />);
    const nextPlotSvg = view.container.querySelectorAll('svg')[1];
    const nextViewport = nextPlotSvg.parentElement as HTMLDivElement | null;
    assert(nextViewport, 'rerendered plot svg should have a scroll viewport');
    const initialClusteredCandles = Array.from(nextPlotSvg.querySelectorAll('rect')).filter((node) =>
      node.getAttribute('stroke') === '#23856e' || node.getAttribute('stroke') === '#c65b66'
    );
    const initialClusteredVolumes = Array.from(nextPlotSvg.querySelectorAll('rect')).filter((node) => {
      const fill = node.getAttribute('fill') ?? '';
      return fill.includes('59, 130, 246') || fill.includes('236, 72, 153');
    });
    const initialClusteredCandleX = initialClusteredCandles.map((node) =>
      Number.parseFloat(node.getAttribute('x') ?? '0')
    );
    assert(
      initialClusteredCandles.length < clusteredBars.length &&
        initialClusteredVolumes.length === initialClusteredCandles.length &&
        Math.min(...initialClusteredCandleX) > 700 &&
        Math.max(...initialClusteredCandleX) > 1000,
      'long candle series should render only the visible right-side window while preserving full scroll width'
    );
    const initialViewport = nextViewport as HTMLDivElement;
    initialViewport.scrollLeft = 0;
    fireEvent.scroll(initialViewport);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const postInitialScrollCandles = Array.from(nextPlotSvg.querySelectorAll('rect')).filter((node) =>
      node.getAttribute('stroke') === '#23856e' || node.getAttribute('stroke') === '#c65b66'
    );
    const postInitialScrollCandleX = postInitialScrollCandles.map((node) =>
      Number.parseFloat(node.getAttribute('x') ?? '0')
    );
    assert(
      postInitialScrollCandles.length > 0 &&
        postInitialScrollCandleX.every((x) => Number.isFinite(x) && x > 180),
      'scrolling left should keep rendered bars in valid chart coordinates after the left scroll padding'
    );
    const rerenderedViewport = nextViewport as HTMLDivElement;
    rerenderedViewport.scrollLeft = 900;
    fireEvent.scroll(rerenderedViewport);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const renderedClusteredCandles = Array.from(nextPlotSvg.querySelectorAll('rect')).filter((node) =>
      node.getAttribute('stroke') === '#23856e' || node.getAttribute('stroke') === '#c65b66'
    );
    assert(
      renderedClusteredCandles.every((node) => Number.parseFloat(node.getAttribute('y') ?? 'NaN') >= 0),
      'rendered candle bodies should stay inside the price clip even when visible prices differ sharply'
    );
    const renderedClusteredCandleHeights = renderedClusteredCandles.map((node) =>
      Number.parseFloat(node.getAttribute('height') ?? '0')
    );
    assert(
      renderedClusteredCandleHeights.some((height) => height > 3),
      'visible candle bodies should scale from the visible price range instead of the full historical range'
    );

    const markerCompressedBars: MarketBar[] = Array.from({ length: 30 }, (_, index) => {
      const open = 30500 + index * 1.5;
      return {
        timestamp: new Date(baseTime + index * 5 * 60 * 1000).toISOString(),
        open,
        high: open + 8,
        low: open - 8,
        close: open + (index % 2 === 0 ? 5 : -5),
        volume: 1000
      };
    });
    const markerCompressedMarkers: TradeMarker[] = [
      {
        id: 'low-marker',
        timestamp: markerCompressedBars[markerCompressedBars.length - 1]!.timestamp,
        side: 'buy',
        price: 30150,
        quantity: 1,
        positionEffect: 'open'
      }
    ];
    view.rerender(
      <CandlestickChart
        bars={markerCompressedBars}
        tradeMarkers={markerCompressedMarkers}
        height={320}
        intervalSeconds={300}
      />
    );
    const markerCompressedPlotSvg = view.container.querySelectorAll('svg')[1];
    const markerCompressedCandles = Array.from(markerCompressedPlotSvg.querySelectorAll('rect')).filter((node) =>
      node.getAttribute('stroke') === '#23856e' || node.getAttribute('stroke') === '#c65b66'
    );
    const markerCompressedHeights = markerCompressedCandles.map((node) =>
      Number.parseFloat(node.getAttribute('height') ?? '0')
    );
    assert(
      markerCompressedHeights.some((height) => height > 8),
      'distant trade marker prices should not compress visible candle bodies'
    );
    const warningMarker = Array.from(markerCompressedPlotSvg.querySelectorAll('polygon')).find((node) =>
      node.getAttribute('fill') === '#f59e0b'
    );
    assert(Boolean(warningMarker), 'out-of-range execution marker should render with amber warning color');
    assert(
      markerCompressedPlotSvg.textContent?.includes('?'),
      'out-of-range execution marker should render a question mark label'
    );
  } finally {
    cleanup();
    if (originalClientWidth) {
      Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', originalClientWidth);
    }
    if (previousWindow) {
      (globalThis as { window?: Window }).window = previousWindow;
    } else {
      delete (globalThis as { window?: Window }).window;
    }
    if (previousDocument) {
      (globalThis as { document?: Document }).document = previousDocument;
    } else {
      delete (globalThis as { document?: Document }).document;
    }
    Object.defineProperty(globalThis, 'navigator', {
      value: previousNavigator,
      writable: true,
      configurable: true
    });
    if (previousMutationObserver) {
      (globalThis as { MutationObserver?: typeof MutationObserver }).MutationObserver = previousMutationObserver;
    } else {
      delete (globalThis as { MutationObserver?: typeof MutationObserver }).MutationObserver;
    }
    if (previousHTMLElement) {
      (globalThis as { HTMLElement?: typeof HTMLElement }).HTMLElement = previousHTMLElement;
    } else {
      delete (globalThis as { HTMLElement?: typeof HTMLElement }).HTMLElement;
    }
    if (previousSVGElement) {
      (globalThis as { SVGElement?: typeof SVGElement }).SVGElement = previousSVGElement;
    } else {
      delete (globalThis as { SVGElement?: typeof SVGElement }).SVGElement;
    }
    if (previousNode) {
      (globalThis as { Node?: typeof Node }).Node = previousNode;
    } else {
      delete (globalThis as { Node?: typeof Node }).Node;
    }
    if (previousGetComputedStyle) {
      (globalThis as { getComputedStyle?: typeof getComputedStyle }).getComputedStyle = previousGetComputedStyle;
    } else {
      delete (globalThis as { getComputedStyle?: typeof getComputedStyle }).getComputedStyle;
    }
    if (previousRequestAnimationFrame) {
      (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame = previousRequestAnimationFrame;
    } else {
      delete (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame;
    }
    if (previousCancelAnimationFrame) {
      (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame = previousCancelAnimationFrame;
    } else {
      delete (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame;
    }
    if (previousResizeObserver) {
      (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = previousResizeObserver;
    } else {
      delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    }
    dom.window.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
