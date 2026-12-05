// M3 — poll a public GET endpoint every `intervalMs` (FR-13: live turnout, 10 seconds).
// Keeps the last good data when a refresh fails, skips refreshes while the tab is hidden and
// refreshes straight away when the tab becomes visible again. `refresh()` fetches on demand.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../app/api.js';

export function usePolling(path, intervalMs) {
  const [state, setState] = useState({ data: null, error: null, loading: true, updatedAt: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let stopped = false;
    let controller = null;

    async function load() {
      controller?.abort();
      controller = new AbortController();
      try {
        const data = await api.get(path, { signal: controller.signal });
        if (!stopped) setState({ data, error: null, loading: false, updatedAt: new Date() });
      } catch (err) {
        if (stopped || err.name === 'AbortError') return;
        setState((s) => ({ ...s, error: err, loading: false }));
      }
    }
    const onVisible = () => {
      if (!document.hidden) load();
    };

    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, intervalMs);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path, intervalMs, tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, refresh };
}

export default usePolling;
