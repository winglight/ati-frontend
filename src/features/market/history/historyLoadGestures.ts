/** Only physical navigation may request another page. Data/resize callbacks
 * never arm this gate, and resolving a request never queues another one. */
export const bindHistoryLoadGestures = (
  element: HTMLElement,
  tryLoad: () => boolean
): (() => void) => {
  let dragging = false;
  let consumed = false;
  let lastWheel = -Infinity;
  let frame: number | null = null;
  const schedule = () => {
    if (consumed || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (!consumed && tryLoad()) consumed = true;
    });
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    dragging = true;
    consumed = false;
  };
  const move = () => { if (dragging) schedule(); };
  const up = () => { dragging = false; };
  const wheel = () => {
    const now = Date.now();
    // Trackpad momentum belongs to the same gesture, not a new page request.
    if (now - lastWheel > 250) consumed = false;
    lastWheel = now;
    schedule();
  };
  element.addEventListener('pointerdown', down);
  element.addEventListener('wheel', wheel, { passive: true });
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  return () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('wheel', wheel);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
};
