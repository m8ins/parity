import { useEffect } from 'react';

/** Asks before the tab closes while input is unsaved or a request is unconfirmed. */
export function useUnloadGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [active]);
}
