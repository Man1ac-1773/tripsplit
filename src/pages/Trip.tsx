import { useMemo, useState } from 'react';
import { currencyDigits, formatAmount } from '../../shared/money';
import { Empty, Spinner } from '../components/ui';
import { api, fmtDate, forgetSession, getSession, navigate, saveSession } from '../lib';
import { useTrip } from '../useTrip';
import { TripContext, type TripCtx } from './trip/context';
import Expenses from './trip/Expenses';
import Overview from './trip/Overview';
import People from './trip/People';
import Route from './trip/Route';
import Summary from './trip/Summary';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'route', label: 'Route' },
  { id: 'people', label: 'People' },
  { id: 'summary', label: 'Summary' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const DAY_MS = 86_400_000;

function tripDay(start: string, end: string): string | null {
  const s = new Date(`${start}T00:00:00`).getTime();
  const e = new Date(`${end}T00:00:00`).getTime();
  const now = Date.now();
  const total = Math.round((e - s) / DAY_MS) + 1;
  if (now < s) return `Starts in ${Math.ceil((s - now) / DAY_MS)} day(s)`;
  const day = Math.floor((now - s) / DAY_MS) + 1;
  return day <= total ? `Day ${day} of ${total}` : null;
}

export default function TripPage({ tripId }: { tripId: string }) {
  const session = getSession(tripId);
  const { data, error, stale, refresh } = useTrip(tripId, session?.token);
  const [tab, setTab] = useState<TabId>(() => {
    const t = new URLSearchParams(location.search).get('tab');
    return TABS.some((x) => x.id === t) ? (t as TabId) : 'overview';
  });

  const ctx = useMemo<TripCtx | null>(() => {
    if (!data || !session) return null;
    const memberById = new Map(data.members.map((m) => [m.id, m]));
    const currency = data.trip.currency;
    return {
      snap: data,
      isAdmin: data.me.role === 'admin',
      closed: data.trip.status === 'closed',
      memberById,
      name: (id) => memberById.get(id)?.name ?? 'Former member',
      money: (minor) => formatAmount(minor, currency),
      digits: currencyDigits(currency),
      act: async <T,>(method: string, path: string, body?: unknown) => {
        try {
          return await api<T>(method, `/trips/${tripId}${path}`, body, session.token);
        } finally {
          await refresh();
        }
      },
      get: <T,>(path: string) => api<T>('GET', `/trips/${tripId}${path}`, undefined, session.token),
    };
  }, [data, session, tripId, refresh]);

  if (data && session && session.tripName !== data.trip.name) saveSession({ ...session, tripName: data.trip.name });

  if (!session) {
    return (
      <Empty title="You are not signed in to this trip on this device">
        <p>Ask the trip admin for your personal link or the invite code.</p>
        <button type="button" className="btn primary" onClick={() => navigate('/')}>
          Go to home
        </button>
      </Empty>
    );
  }
  if (error) {
    const gone = error.status === 403 || error.status === 404;
    return (
      <Empty title={gone ? 'This trip is not available' : 'Could not load the trip'}>
        <p>{error.message}</p>
        <div className="actions">
          {!gone && (
            <button type="button" className="btn primary" onClick={() => void refresh()}>
              Try again
            </button>
          )}
          {gone && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                forgetSession(tripId);
                navigate('/');
              }}
            >
              Remove from this device
            </button>
          )}
        </div>
      </Empty>
    );
  }
  if (!ctx) return <Spinner label="Loading trip" />;

  const { trip } = ctx.snap;
  const day = trip.status === 'active' ? tripDay(trip.startDate, trip.endDate) : null;

  function selectTab(id: TabId) {
    setTab(id);
    const url = new URL(location.href);
    url.searchParams.set('tab', id);
    history.replaceState(null, '', url.pathname + url.search);
  }

  return (
    <TripContext.Provider value={ctx}>
      <div className="trip">
        <header className="trip-head">
          <div>
            <h1>{trip.name}</h1>
            <p className="muted">
              {trip.origin} → {trip.destination} · {fmtDate(trip.startDate)} – {fmtDate(trip.endDate)}
              {day && <> · {day}</>}
            </p>
          </div>
          <div className="badges">
            {trip.status === 'closed' && <span className="badge">Closed</span>}
            {ctx.isAdmin && <span className="badge subtle">Admin</span>}
            {stale && (
              <span className="badge warn" role="status">
                Offline. Showing last saved data.
              </span>
            )}
          </div>
        </header>

        <nav className="tabs" role="tablist" aria-label="Trip sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => selectTab(t.id)}
              onKeyDown={(e) => {
                const i = TABS.findIndex((x) => x.id === tab);
                const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
                if (next === null) return;
                const t2 = TABS[(next + TABS.length) % TABS.length];
                selectTab(t2.id);
                document.getElementById(`tab-${t2.id}`)?.focus();
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="panel">
          {tab === 'overview' && <Overview onGo={(t) => selectTab(t as TabId)} />}
          {tab === 'expenses' && <Expenses />}
          {tab === 'route' && <Route />}
          {tab === 'people' && <People />}
          {tab === 'summary' && <Summary />}
        </section>
      </div>
    </TripContext.Provider>
  );
}

