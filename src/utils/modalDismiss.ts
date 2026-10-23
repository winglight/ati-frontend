import { type MouseEvent, type RefObject, createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';

interface ModalLayer {
  id: symbol;
  parent: ModalLayer | null;
  depth: number;
  dialog: () => HTMLElement | null;
}
export const ModalDismissContext = createContext<ModalLayer | null>(null);
const openModalStack: ModalLayer[] = [];
const stackListeners = new Set<() => void>();
const notifyStack = () => stackListeners.forEach((listener) => listener());
const subscribeStack = (listener: () => void) => {
  stackListeners.add(listener);
  return () => { stackListeners.delete(listener); };
};
const descendsFrom = (layer: ModalLayer, parent: ModalLayer): boolean => {
  for (let ancestor = layer.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.id === parent.id) return true;
  }
  return false;
};
// React portals can bubble through another dialog. One gesture dismisses one layer.
const dismissedEvents = new WeakSet<Event>();
const focusableSelector = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

const removeModal = (id: symbol) => {
  const index = openModalStack.findIndex((layer) => layer.id === id);
  if (index >= 0) openModalStack.splice(index, 1);
};
const isTopModal = (id: symbol) => openModalStack[openModalStack.length - 1]?.id === id;

interface DismissOptions {
  dialogRef?: RefObject<HTMLElement>;
  /** Popovers without a backdrop: the panel and its trigger are inside targets. */
  outsideRefs?: RefObject<HTMLElement>[];
  returnFocusRef?: RefObject<HTMLElement>;
  autoFocus?: boolean;
  trapFocus?: boolean;
}

export function useTopModalDismiss(open: boolean, onClose: () => void, options: DismissOptions = {}) {
  const modalIdRef = useRef(Symbol('modal'));
  const latest = useRef({ onClose, options });
  const parent = useContext(ModalDismissContext);
  const layer = useMemo<ModalLayer>(() => ({
    id: modalIdRef.current, parent, depth: (parent?.depth ?? -1) + 1,
    dialog: () => latest.current.options.dialogRef?.current ?? null
  }), [parent]);
  const pointerStart = useRef<{ target: EventTarget | null; x: number; y: number; moved?: boolean } | null>(null);
  const pointerCancelled = useRef(false);
  const pendingReturnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { latest.current = { onClose, options }; });
  // Capture before commit: React autoFocus and child layout effects can move
  // focus before this layer's own layout effect runs.
  const opener = useMemo(() => open && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
    ? document.activeElement : null, [open]);
  const isTop = useCallback(() => isTopModal(modalIdRef.current), []);
  const getLayerIndex = useCallback(() => openModalStack.findIndex((entry) => entry.id === modalIdRef.current), []);
  const layerIndex = useSyncExternalStore(subscribeStack, getLayerIndex, () => -1);

  useLayoutEffect(() => {
    if (!open) return;
    const id = modalIdRef.current;
    removeModal(id);
    // Child layout effects run before their parent on an initial nested mount.
    // Logical ancestry wins over effect order; siblings retain opening order.
    const childIndex = openModalStack.findIndex((entry) => descendsFrom(entry, layer));
    openModalStack.splice(childIndex < 0 ? openModalStack.length : childIndex, 0, layer);
    notifyStack();
    pointerStart.current = null;
    pointerCancelled.current = false;
    pendingReturnFocus.current = null;
    const dialog = latest.current.options.dialogRef?.current;
    if (isTopModal(id) && dialog && latest.current.options.autoFocus !== false && !dialog.contains(document.activeElement)) {
      (dialog.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? dialog).focus();
    }
    const recordPointer = (event: Event) => {
      const point = event as globalThis.MouseEvent;
      pointerCancelled.current = false;
      pointerStart.current = { target: event.target, x: point.clientX, y: point.clientY };
    };
    const movePointer = (event: Event) => {
      const point = event as globalThis.MouseEvent;
      const start = pointerStart.current;
      if (start && Math.hypot(point.clientX - start.x, point.clientY - start.y) > 5) start.moved = true;
    };
    const cancelPointer = () => { pointerCancelled.current = true; };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isTopModal(id)) return;
      if (event.key === 'Escape') {
        // Do not dismiss additional layers while the Escape key is held down.
        if (event.repeat || event.isComposing) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        latest.current.onClose();
      } else if (event.key === 'Tab' && dialog && latest.current.options.trapFocus !== false) {
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
          .filter((element) => !element.hidden && !element.closest('[hidden], [inert], [aria-hidden="true"]'));
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); dialog.focus(); }
        else if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement as HTMLElement))) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          event.preventDefault(); first.focus();
        }
      }
    };
    const handleOutsideClick = (event: globalThis.MouseEvent) => {
      const refs = latest.current.options.outsideRefs;
      if (!refs || !isTopModal(id) || event.defaultPrevented || dismissedEvents.has(event) || event.button !== 0) return;
      const inside = (target: EventTarget | null) => target instanceof Node && refs.some((ref) => ref.current?.contains(target));
      const start = pointerStart.current;
      pointerStart.current = null;
      const cancelled = pointerCancelled.current;
      pointerCancelled.current = false;
      if (inside(event.target) || (event.detail !== 0 && (cancelled || (start && (inside(start.target) || start.moved || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5))))) return;
      dismissedEvents.add(event);
      latest.current.onClose();
    };
    document.addEventListener('pointerdown', recordPointer, true);
    document.addEventListener('mousedown', recordPointer, true);
    document.addEventListener('pointercancel', cancelPointer, true);
    document.addEventListener('pointermove', movePointer, true);
    document.addEventListener('mousemove', movePointer, true);
    document.addEventListener('click', handleOutsideClick, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', recordPointer, true);
      document.removeEventListener('mousedown', recordPointer, true);
      document.removeEventListener('pointercancel', cancelPointer, true);
      document.removeEventListener('pointermove', movePointer, true);
      document.removeEventListener('mousemove', movePointer, true);
      document.removeEventListener('click', handleOutsideClick, true);
      window.removeEventListener('keydown', handleKeyDown);
      const wasTop = isTopModal(id);
      removeModal(id);
      notifyStack();
      const parentDialog = layer.parent?.dialog();
      const returnTarget = parentDialog?.isConnected && !parentDialog.contains(opener)
        ? parentDialog
        : opener?.isConnected && opener !== document.body ? opener : latest.current.options.returnFocusRef?.current ?? parentDialog;
      if (wasTop && returnTarget?.isConnected) {
        pendingReturnFocus.current = returnTarget;
        returnTarget.focus();
      }
    };
  }, [open, layer, opener]);

  // A sheet may hide without unmounting. React restores pre-commit selection
  // after effect cleanup, so restore its opener again in the closing layout pass.
  useLayoutEffect(() => {
    if (!open) {
      if (pendingReturnFocus.current?.isConnected) pendingReturnFocus.current.focus();
      pendingReturnFocus.current = null;
    }
  });

  const handleBackdropClick = useCallback((event: MouseEvent<HTMLElement>) => {
    const start = pointerStart.current;
    pointerStart.current = null;
    const cancelled = pointerCancelled.current;
    pointerCancelled.current = false;
    if (event.defaultPrevented || dismissedEvents.has(event.nativeEvent) || event.button !== 0
      || event.target !== event.currentTarget || !isTopModal(modalIdRef.current)
      || (event.detail !== 0 && (cancelled || (start && (start.target !== event.currentTarget || start.moved || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5))))) return;
    dismissedEvents.add(event.nativeEvent);
    event.stopPropagation();
    latest.current.onClose();
  }, []);

  return { handleBackdropClick, isTopModal: isTop, layer, layerIndex };
}
