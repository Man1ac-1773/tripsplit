import { useCallback, useEffect, useRef, useState } from 'react';
import type { TripSnapshot } from '../shared/types';
import { api, ApiError } from './lib';

/** Pause between long polls, and the back-off after a failed one. */
const GAP_MS = 250;
const RETRY_MS = 4000;

type Reply = TripSnapshot | { unchanged: true; version: number };

/**
 * Loads a trip snapshot and keeps it live with long polling: each request
 * sends the last known version with `wait=1`, and the server holds it open
 * until the trip changes (or ~20 s pass). Other people's edits therefore show
 * up within about a second, with no WebSocket server. Polling pauses while the
 * tab is hidden and resumes, with an immediate refresh, when it is visible or
 * back online.
 */
export function useTrip(tripId: string, token: string | undefined) {
  const [state, setState] = useState<{ key: string; data: TripSnapshot | null; error: ApiError | null }>({
    key: tripId,
    data: null,
    error: null,
  });
  const [stale, setStale] = useState(false);
  const version = useRef<number | null>(null);

  // A different trip starts from a clean slate (derived during render, not in an effect).
  if (state.key !== tripId) {
    setState({ key: tripId, data: null, error: null });
  }

  const apply = useCallback(
    (res: Reply) => {
      if ('unchanged' in res) return;
      // Responses can arrive out of order (a long poll and a post-edit refresh); keep the newest.
      if (version.current != null && res.trip.version < version.current) return;
      version.current = res.trip.version;
      setState({ key: tripId, data: res, error: null });
    },
    [tripId],
  );

  const fail = useCallback(
    (e: unknown) => {
      const err = e instanceof ApiError ? e : new ApiError(0, 'Could not load trip');
      if (err.status === 0) setStale(true);
      else setState((s) => ({ ...s, error: err }));
    },
    [],
  );

  /** One-off full refresh, used on load and right after this device changes something. */
  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      apply(await api<Reply>('GET', `/trips/${tripId}`, undefined, token));
      setStale(false);
    } catch (e) {
      fail(e);
    }
  }, [tripId, token, apply, fail]);

  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let ctrl: AbortController | null = null;
    let timer = 0;
    version.current = null;

    const loop = async () => {
      window.clearTimeout(timer);
      if (stopped || ctrl || document.visibilityState !== 'visible') return;
      const mine = new AbortController();
      ctrl = mine;
      let delay = GAP_MS;
      try {
        const q = version.current == null ? '' : `?v=${version.current}&wait=1`;
        apply(await api<Reply>('GET', `/trips/${tripId}${q}`, undefined, token, mine.signal));
        setStale(false);
      } catch (e) {
        if (mine.signal.aborted) return;
        fail(e);
        delay = RETRY_MS;
        if (e instanceof ApiError && e.status !== 0 && e.status < 500) stopped = true; // 403/404: stop polling
      } finally {
        if (ctrl === mine) ctrl = null;
      }
      if (!stopped) timer = window.setTimeout(loop, delay);
    };

    const wake = () => {
      if (document.visibilityState !== 'visible') {
        ctrl?.abort();
        ctrl = null;
        return;
      }
      void loop();
    };

    void loop();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      ctrl?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [tripId, token, apply, fail]);

  return { data: state.data, error: state.error, stale, refresh };
}
