import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/'
});
const { window } = dom;
window.localStorage.setItem('algotrader.language', 'zh');

const expose = (name, value) => {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value
  });
};

expose('window', window);
expose('document', window.document);
expose('navigator', window.navigator);
expose('HTMLElement', window.HTMLElement);
expose('HTMLInputElement', window.HTMLInputElement);
expose('HTMLButtonElement', window.HTMLButtonElement);
expose('HTMLSelectElement', window.HTMLSelectElement);
expose('HTMLTextAreaElement', window.HTMLTextAreaElement);
expose('HTMLAnchorElement', window.HTMLAnchorElement);
expose('SVGElement', window.SVGElement);
expose('Element', window.Element);
expose('Node', window.Node);
expose('Event', window.Event);
expose('CustomEvent', window.CustomEvent);
expose('EventTarget', window.EventTarget);
expose('MutationObserver', window.MutationObserver);
expose('DOMParser', window.DOMParser);
expose('localStorage', window.localStorage);
expose('sessionStorage', window.sessionStorage);
expose('getComputedStyle', window.getComputedStyle.bind(window));

if (typeof window.requestAnimationFrame !== 'function') {
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(Date.now()), 16);
}
if (typeof window.cancelAnimationFrame !== 'function') {
  window.cancelAnimationFrame = (handle) => window.clearTimeout(handle);
}
if (typeof window.matchMedia !== 'function') {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; }
  });
}

expose('requestAnimationFrame', window.requestAnimationFrame.bind(window));
expose('cancelAnimationFrame', window.cancelAnimationFrame.bind(window));
expose('IS_REACT_ACT_ENVIRONMENT', true);

if (typeof globalThis.ResizeObserver !== 'function') {
  expose('ResizeObserver', class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
}
