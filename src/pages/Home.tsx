import { useState, type FormEvent } from 'react';
import { CURRENCIES } from '../../shared/types';
import { parseAmount, currencyDigits } from '../../shared/money';
import { ErrorNote, Field } from '../components/ui';
import { api, forgetSession, fromLocalInput, loadSessions, navigate, saveSession } from '../lib';

interface Created {
  tripId: string;
  memberId: string;
  token: string;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function Home({ joinCode }: { joinCode?: string }) {
  const [sessions, setSessions] = useState(loadSessions);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: string, fn: () => Promise<Created>, name?: string) {
    setBusy(kind);
    setError(null);
    try {
      const r = await fn();
      saveSession({ ...r, tripName: name });
      navigate(`/t/${r.tripId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setBusy(null);
    }
  }

  function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const currency = String(f.get('currency'));
    const budgetRaw = String(f.get('budget') ?? '').trim();
    const budget = budgetRaw ? parseAmount(budgetRaw, currencyDigits(currency)) : null;
    if (budgetRaw && budget === null) {
      setError('Budget must be a valid amount');
      return;
    }
    const body = {
      name: f.get('name'),
      origin: f.get('origin'),
      destination: f.get('destination'),
      startDate: f.get('startDate'),
      endDate: f.get('endDate'),
      currency,
      budget,
      adminName: f.get('adminName'),
    };
    void run('create', () => api<Created>('POST', '/trips', body), String(body.name));
  }

  function onJoin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run('join', () => api<Created>('POST', '/join', { code: f.get('code'), name: f.get('name'), joinedAt: fromLocalInput(String(f.get('joinedAt') ?? '')) }));
  }

  return (
    <div className="home">
      <section className="hero">
        <h1>Plan the route. Split the bill.</h1>
        <p className="lead">
          One shared place for your group trip. Map every stop, log every expense and settle up in the fewest possible payments. People who
          join late or leave early only pay for their own part of the trip.
        </p>
        <button type="button" className="btn primary" disabled={busy !== null} onClick={() => void run('demo', () => api<Created>('POST', '/demo', {}), 'Rajasthan Trip')}>
          {busy === 'demo' ? 'Setting up demo…' : 'Try a demo trip'}
        </button>
      </section>

      <ErrorNote error={error} />

      {sessions.length > 0 && (
        <section className="card" aria-labelledby="your-trips">
          <h2 id="your-trips">Your trips</h2>
          <ul className="list">
            {sessions.map((s) => (
              <li key={s.tripId} className="row">
                <a
                  href={`/t/${s.tripId}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/t/${s.tripId}`);
                  }}
                >
                  {s.tripName ?? 'Trip'}
                </a>
                <button
                  type="button"
                  className="btn small ghost"
                  aria-label={`Forget ${s.tripName ?? 'trip'} on this device`}
                  onClick={() => {
                    forgetSession(s.tripId);
                    setSessions(loadSessions());
                  }}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid-2">
        <section className="card" aria-labelledby="join-h">
          <h2 id="join-h">Join a trip</h2>
          <form onSubmit={onJoin}>
            <Field label="Invite code" id="j-code">
              <input id="j-code" name="code" required maxLength={20} defaultValue={joinCode ?? ''} autoCapitalize="characters" autoComplete="off" />
            </Field>
            <Field label="Your name" id="j-name">
              <input id="j-name" name="name" required maxLength={40} autoComplete="given-name" autoFocus={!!joinCode} />
            </Field>
            <Field label="Joining from (optional)" id="j-when" hint="Leave empty if you are joining now. Set it if you join the trip later, so you are not charged for what happened before.">
              <input id="j-when" name="joinedAt" type="datetime-local" aria-describedby="j-when-hint" />
            </Field>
            <button className="btn primary" disabled={busy !== null}>
              {busy === 'join' ? 'Joining…' : 'Join trip'}
            </button>
          </form>
        </section>

        <section className="card" aria-labelledby="create-h">
          <h2 id="create-h">Start a new trip</h2>
          <form onSubmit={onCreate}>
            <Field label="Trip name" id="c-name">
              <input id="c-name" name="name" required maxLength={80} placeholder="Rajasthan Trip" />
            </Field>
            <div className="grid-2 tight">
              <Field label="From" id="c-origin">
                <input id="c-origin" name="origin" required maxLength={80} placeholder="Delhi" />
              </Field>
              <Field label="To" id="c-dest">
                <input id="c-dest" name="destination" required maxLength={80} placeholder="Udaipur" />
              </Field>
              <Field label="Start date" id="c-start">
                <input id="c-start" name="startDate" type="date" required defaultValue={today()} />
              </Field>
              <Field label="End date" id="c-end">
                <input id="c-end" name="endDate" type="date" required defaultValue={today()} />
              </Field>
              <Field label="Currency" id="c-cur">
                <select id="c-cur" name="currency" defaultValue="INR">
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Budget (optional)" id="c-budget">
                <input id="c-budget" name="budget" inputMode="decimal" placeholder="40000" />
              </Field>
            </div>
            <Field label="Your name" id="c-admin" hint="You will be the trip admin.">
              <input id="c-admin" name="adminName" required maxLength={40} autoComplete="given-name" aria-describedby="c-admin-hint" />
            </Field>
            <button className="btn primary" disabled={busy !== null}>
              {busy === 'create' ? 'Creating…' : 'Create trip'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
