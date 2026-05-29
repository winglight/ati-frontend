import { JSDOM } from 'jsdom';
import { cleanup, render } from '@testing-library/react';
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
      { id: 'm0', timestamp: '2026-04-17T14:35:00Z', side: 'buy', price: 100.5 },
      { id: 'm1', timestamp: '2026-04-17T15:59:30Z', side: 'sell', price: 118.5 },
      { id: 'm2', timestamp: '2026-04-17T14:25:00Z', side: 'buy', price: 99.5 }
    ];

    const view = render(<CandlestickChart bars={bars} tradeMarkers={markers} height={320} intervalSeconds={300} />);

    await new Promise((resolve) => setTimeout(resolve, 0));

    const tradeMarkers = view.container.querySelectorAll('polygon');
    assert(tradeMarkers.length === 2, 'only in-range trade markers should render');
    assert(view.container.textContent?.includes('100.50'), 'buy marker price label should render');
    assert(view.container.textContent?.includes('118.50'), 'sell marker price label should render');

    const svgs = view.container.querySelectorAll('svg');
    assert(svgs.length === 2, 'chart should render a fixed y-axis svg and a scrollable plot svg');
    const plotSvg = svgs[1];
    if (!(plotSvg instanceof SVGElement)) {
      throw new Error('plot svg should render');
    }
    assert(plotSvg.style.width === '282px', 'plot width should follow the full bar series width');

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

    const overlayLabels = Array.from(view.container.querySelectorAll('div')).filter((node) =>
      ['TP 118.20', '最新 118.10', 'MID 117.95', 'SL 117.90'].includes(node.textContent ?? '')
    ) as HTMLDivElement[];
    assert(overlayLabels.length === 4, 'all overlay labels should render');
    assert(
      overlayLabels.every((label) => label.style.left === '2px'),
      'overlay labels should sit 2px away from the chart edge'
    );
    const overlayLabelsColumn = overlayLabels[0]?.parentElement as HTMLDivElement | null;
    assert(
      Number.parseFloat(overlayLabelsColumn?.style.width ?? '0') >= 120,
      'overlay label column width should expand to fit label content'
    );

    const overlayTops = overlayLabels.map((label) => Number.parseFloat(label.style.top));
    assert(
      overlayTops.every((top, index) => index === 0 || top > overlayTops[index - 1]!),
      'overlay labels should stack from top to bottom without overlap'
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
