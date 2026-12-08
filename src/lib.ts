// Client helpers: API calls, local session storage and date formatting.

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(method: string, path: string, body?: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError(0, 'You appear to be offline. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

// ---------------------------------------------------------------- sessions
// A session is the member token for one trip. Tokens live in localStorage only;
// share links carry them in the URL fragment, which is never sent to servers.

export interface Session {
  tripId: string;
  memberId: string;
  token: string;
  tripName?: string;
}

const KEY = 'tripsplit.sessions';

export function loadSessions(): Session[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as Session[]).filter((s) => s && typeof s.token === 'string') : [];
  } catch {
    return [];
  }
}

export function saveSession(s: Session): void {
  const rest = loadSessions().filter((x) => x.tripId !== s.tripId);
  localStorage.setItem(KEY, JSON.stringify([s, ...rest].slice(0, 30)));
}

export function forgetSession(tripId: string): void {
  localStorage.setItem(KEY, JSON.stringify(loadSessions().filter((x) => x.tripId !== tripId)));
}

export function getSession(tripId: string): Session | undefined {
  return loadSessions().find((s) => s.tripId === tripId);
}

export const personalLink = (tripId: string, memberId: string, token: string) =>
  `${location.origin}/t/${tripId}#m=${memberId}&key=${token}`;

export const joinLink = (code: string) => `${location.origin}/join/${code}`;

// ---------------------------------------------------------------- navigation

export function navigate(path: string, replace = false): void {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

// ---------------------------------------------------------------- dates

const dtf = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const df = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const dayf = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export const fmtDateTime = (iso: string) => dtf.format(new Date(iso));
export const fmtDate = (ymd: string) => df.format(new Date(`${ymd}T00:00:00`));
export const fmtDay = (d: Date) => dayf.format(d);

/** ISO timestamp → value for <input type="datetime-local"> in the user's zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> value → ISO timestamp (or null when empty). */
export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Local calendar day key "YYYY-MM-DD" for grouping. */
export function dayKey(iso: string): string {
  return toLocalInput(iso).slice(0, 10);
}

export function relativeTime(iso: string, now = Date.now()): string {
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDateTime(iso);
}
