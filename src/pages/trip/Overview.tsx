import { useState } from 'react';
import { Avatar, Empty, ErrorNote } from '../../components/ui';
import { ApiError, relativeTime } from '../../lib';
import { useBalances } from './balances';
import { useTripCtx } from './context';

export default function Overview({ onGo }: { onGo: (tab: string) => void }) {
  const { snap, money, name, act, isAdmin } = useTripCtx();
  const { balances, plan } = useBalances(snap);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const me = snap.me.memberId;
  const mine = balances.find((b) => b.memberId === me);
  const spent = snap.expenses.reduce((s, e) => s + e.amount, 0);
  const budget = snap.trip.budget;
  const pct = budget ? Math.min(100, Math.round((spent / budget) * 100)) : 0;

  async function markPaid(from: string, to: string, amount: number) {
    const key = `${from}-${to}`;
    if (!confirm(`Record that ${name(from)} paid ${name(to)} ${money(amount)}?`)) return;
    setBusy(key);
    setError(null);
    try {
      await act('POST', '/payments', { fromId: from, toId: to, amount });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not record the payment');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <div className="stats">
        <div className="stat">
          <span className="stat-label">Your balance</span>
          <strong className={mine && mine.net < 0 ? 'neg' : mine && mine.net > 0 ? 'pos' : ''}>
            {!mine || mine.net === 0 ? 'Settled' : mine.net > 0 ? `You get ${money(mine.net)}` : `You owe ${money(-mine.net)}`}
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">Group spend</span>
          <strong>{money(spent)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Your share so far</span>
          <strong>{money(mine?.consumed ?? 0)}</strong>
        </div>
        {budget != null && (
          <div className="stat">
            <span className="stat-label">Budget used</span>
            <strong>
              {pct}% of {money(budget)}
            </strong>
            <progress max={100} value={pct} aria-label="Budget used" className={spent > budget ? 'over' : ''} />
          </div>
        )}
      </div>

      {snap.expenses.length === 0 ? (
        <Empty title="Nothing to settle yet">
          <p>Add the first expense and balances will show up here.</p>
          <button type="button" className="btn primary" onClick={() => onGo('expenses')}>
            Go to expenses
          </button>
        </Empty>
      ) : (
        <div className="grid-2">
          <section className="card" aria-labelledby="bal-h">
            <h2 id="bal-h">Balances</h2>
            <ul className="list">
              {balances.map((b) => (
                <li key={b.memberId} className="row">
                  <span className="who">
                    <Avatar name={name(b.memberId)} />
                    {name(b.memberId)}
                    {b.memberId === me && <span className="muted"> (you)</span>}
                  </span>
                  <span className={b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : 'muted'}>
                    {b.net === 0 ? 'settled' : b.net > 0 ? `gets ${money(b.net)}` : `owes ${money(-b.net)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card" aria-labelledby="settle-h">
            <h2 id="settle-h">Settle up</h2>
            {plan.length === 0 ? (
              <p className="muted">Everyone is settled. Nice.</p>
            ) : (
              <>
                <p className="muted small">
                  {plan.length} payment{plan.length > 1 ? 's' : ''} settle everything. That is the fewest possible.
                </p>
                <ul className="list">
                  {plan.map((t) => {
                    const canMark = isAdmin || t.from === me || t.to === me;
                    return (
                      <li key={`${t.from}-${t.to}`} className="row">
                        <span>
                          <strong>{name(t.from)}</strong> pays <strong>{name(t.to)}</strong>
                        </span>
                        <span className="row-actions">
                          <strong>{money(t.amount)}</strong>
                          {canMark && (
                            <button type="button" className="btn small" disabled={busy !== null} onClick={() => void markPaid(t.from, t.to, t.amount)}>
                              {busy === `${t.from}-${t.to}` ? 'Saving…' : 'Mark paid'}
                            </button>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <ErrorNote error={error} />
          </section>
        </div>
      )}

      <section className="card" aria-labelledby="act-h">
        <h2 id="act-h">Recent activity</h2>
        {snap.activity.length === 0 ? (
          <p className="muted">No activity yet.</p>
        ) : (
          <ul className="activity">
            {snap.activity.slice(0, 12).map((a) => (
              <li key={a.id}>
                <span>{a.text}</span>
                <time className="muted small" dateTime={a.at}>
                  {relativeTime(a.at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
