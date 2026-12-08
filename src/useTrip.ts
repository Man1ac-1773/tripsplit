import { useCallback, useEffect, useRef, useState } from 'react';
import type { TripSnapshot } from '../shared/types';
import { api, ApiError } from './lib';

const POLL_MS = 4000;

/**
 * Loads a trip snapshot and keeps it fresh by polling. Each poll sends the
 * last known version; the server replies `{ unchanged: true }` when nothing
 * changed, so idle polling costs one indexed lookup and a tiny response.
 */
export function useTrip(tripId: string, token: string | undefined) {
  const [data, setData] = useState<TripSnapshot | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [stale, setStale] = useState(false);
  const version = useRef<number | null>(null);
  const inflight = useRef(false);

  const refresh = useCallback(
    async (force = false) => {
      if (!token || inflight.current) return;
      inflight.current = true;
      try {
        const q = !force && version.current != null ? `?v=${version.current}` : '';
        const res = await api<TripSnapshot | { unchanged: true; version: number }>('GET', `/trips/${tripId}${q}`, undefined, token);
        if (!('unchanged' in res)) {
          version.current = res.trip.version;
          setData(res);
        }
        setError(null);
        setStale(false);
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, 'Could not load trip');
        if (err.status === 0) setStale(true);
        else setError(err);
      } finally {
        inflight.current = false;
      }
    },
    [tripId, token],
  );

  useEffect(() => {
    version.current = null;
    setData(null);
    setError(null);
    void refresh(true);
    const tick = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [refresh]);

  return { data, error, stale, refresh: () => refresh(true) };
}
