import { useEffect, type RefObject } from 'react';

/** A slow drag closes from this share of the sheet's height, a flick from this speed (px per ms). */
const CLOSE_SHARE = 0.3, FLICK_SPEED = 0.5, FLICK_MIN = 24;
/** A finger resting this long (ms) before it lifts is no flick. */
const REST = 80;

/** True once nothing between the finger and the sheet can scroll up any further. */
function atTop(target: EventTarget | null, sheet: HTMLElement) {
  for (let node = target as Element | null; node && sheet.contains(node); node = node.parentElement) if (node.scrollTop > 0) return false;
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
    const phone = window.matchMedia?.('(max-width: 639px)');
    if (!phone) return;

    let start: { x: number; y: number } | null = null;
    let dragging = false, offset = 0, speed = 0, movedAt = 0;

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
      // In the focused field, dragging moves the text cursor.
      if (!phone.matches || event.target === document.activeElement && (event.target as Element).matches('input, textarea') || !atTop(event.target, sheet)) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      offset = 0; speed = 0; movedAt = event.timeStamp;
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const x = event.touches[0].clientX - start.x, y = event.touches[0].clientY - start.y;
      if (!dragging) {
        if (!x && !y) return;
        // The first direction decides: anything but down stays a scroll.
        if (y <= Math.abs(x)) { start = null; return; }
        dragging = true;
        sheet.style.transition = 'none';
      }
      event.preventDefault();
      const next = Math.max(0, y);
      speed = (next - offset) / Math.max(1, event.timeStamp - movedAt);
      offset = next; movedAt = event.timeStamp;
      sheet.style.transform = `translateY(${offset}px)`;
    };
    const onEnd = (event: TouchEvent) => {
      if (!dragging) { start = null; return; }
      const flick = speed > FLICK_SPEED && offset > FLICK_MIN && event.timeStamp - movedAt < REST;
      if (!flick && offset < sheet.offsetHeight * CLOSE_SHARE) { cancel(); return; }
      start = null; dragging = false;
      button.click();
      // Still open: the dialog asks first, or it is busy.
      requestAnimationFrame(() => { if (sheet.dataset.state === 'open') settle(); });
    };

    sheet.addEventListener('touchstart', onStart, { passive: true });
    sheet.addEventListener('touchmove', onMove, { passive: false });
    sheet.addEventListener('touchend', onEnd);
    sheet.addEventListener('touchcancel', cancel);
    return () => {
      cancel();
      sheet.removeEventListener('touchstart', onStart);
      sheet.removeEventListener('touchmove', onMove);
      sheet.removeEventListener('touchend', onEnd);
      sheet.removeEventListener('touchcancel', cancel);
    };
  }, [closeButton]);
}
