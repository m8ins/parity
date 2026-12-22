import { useEffect, type RefObject } from 'react';

/** A slow drag closes from this share of the sheet's height, a flick from this speed (px per ms). */
const CLOSE_SHARE = 0.3, FLICK_SPEED = 0.5, FLICK_MIN = 24;
/** Moved up again by this much (px), the sheet stays. Less is a finger rolling off. */
const PUSH_BACK = 24;
/** Up to here (px) it is still a tap. Below 10, where iOS starts its own scrolling. */
const SLOP = 6;
/** A finger resting this long (ms) before it lifts is no flick. */
const REST = 80;

/** True once nothing between the finger and the sheet can scroll up any further. */
function atTop(target: Element, sheet: HTMLElement) {
  for (let node: Element | null = target; node && sheet.contains(node); node = node.parentElement) if (node.scrollTop > 0) return false;
  return true;
}

/**
 * On phones, dragging a bottom sheet down presses its close button. So a swipe follows the
 * same rules as the button: unsaved input still asks, and without a button nothing closes.
 */
export function useSwipeToClose(closeButton: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    const button = closeButton.current;
    const sheet = button?.closest<HTMLElement>('[data-slot=dialog-content]');
    if (!button || !sheet) return;

    const listeners = new AbortController(), { signal } = listeners;
    let start: { x: number; y: number } | null = null;
    let dragging = false, offset = 0, deepest = 0, speed = 0, movedAt = 0;

    const settle = () => {
      sheet.style.transition = 'transform var(--sys-duration-fold) var(--sys-ease)';
      sheet.style.transform = '';
    };
    const cancel = () => {
      if (dragging) settle();
      start = null; dragging = false;
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length > 1) { cancel(); return; }
      const target = event.target as HTMLElement;
      // The stylesheet decides where a dialog is a sheet.
      if (!getComputedStyle(sheet).getPropertyValue('--dialog-sheet')) return;
      // Zoomed in, one finger moves the view.
      if ((window.visualViewport?.scale ?? 1) > 1.01) return;
      // In the focused field, dragging moves the text cursor.
      if (target === document.activeElement && target.matches('input, textarea')) return;
      if (!atTop(target, sheet)) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      offset = 0; deepest = 0; movedAt = event.timeStamp;
      // If the touched element is replaced while dragging, its events no longer reach the sheet.
      target.addEventListener('touchend', onEnd, { signal });
      target.addEventListener('touchcancel', cancel, { signal });
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const x = event.touches[0].clientX - start.x, y = event.touches[0].clientY - start.y;
      if (!dragging) {
        if (Math.hypot(x, y) < SLOP) return;
        // The first direction decides: anything but down stays a scroll.
        if (y <= Math.abs(x) || !event.cancelable) { start = null; return; }
        dragging = true;
        sheet.style.transition = 'none';
      }
      event.preventDefault();
      const next = Math.max(0, y);
      speed = (next - offset) / Math.max(1, event.timeStamp - movedAt);
      offset = next; deepest = Math.max(deepest, next); movedAt = event.timeStamp;
      sheet.style.transform = `translateY(${offset}px)`;
    };
    const onEnd = (event: TouchEvent) => {
      const flick = speed > FLICK_SPEED && offset > FLICK_MIN && event.timeStamp - movedAt < REST;
      const pushedBack = deepest - offset > PUSH_BACK;
      if (!dragging || pushedBack || !flick && offset < sheet.offsetHeight * CLOSE_SHARE) { cancel(); return; }
      start = null; dragging = false;
      button.click();
      // Still open: the dialog asks first, or it is busy.
      requestAnimationFrame(() => { if (sheet.dataset.state === 'open') settle(); });
    };

    sheet.addEventListener('touchstart', onStart, { passive: true, signal });
    sheet.addEventListener('touchmove', onMove, { passive: false, signal });
    sheet.addEventListener('touchend', onEnd, { signal });
    sheet.addEventListener('touchcancel', cancel, { signal });
    return () => { cancel(); listeners.abort(); };
  }, [closeButton]);
}
