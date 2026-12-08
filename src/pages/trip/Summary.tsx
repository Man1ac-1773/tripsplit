import { useMemo, useState } from 'react';
import { csvCell } from '../../../shared/csv';
import { toDecimalString } from '../../../shared/money';
import { CATEGORIES, CATEGORY_LABELS, type Category } from '../../../shared/types';
import { Avatar, Copy, Empty, ErrorNote } from '../../components/ui';
import { ApiError, dayKey, fmtDate, fmtDateTime } from '../../lib';
import { useBalances } from './balances';
import { useTripCtx } from './context';

function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00`);
  const last = new Date(`${end}T00:00:00`);
  while (d <= last && out.length < 366) {
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    );
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export default function Summary() {
  const { snap, money, name, digits, act, isAdmin, closed } = useTripCtx();
  const { balances, plan } = useBalances(snap);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showTables, setShowTables] = useState(false);
  const { trip, expenses } = snap;

  const stats = useMemo(() => {
    const total = expenses.reduce((s, e) => s + e.amount, 0);
    const fixed = expenses.filter((e) => e.isFixed).reduce((s, e) => s + e.amount, 0);
    const byCategory = new Map<Category, number>(CATEGORIES.map((c) => [c, 0]));
    for (const e of expenses) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount);
    const categories = [...byCategory.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);

    const byDay = new Map<string, number>();
    for (const e of expenses) {
      const k = dayKey(e.spentAt);
      byDay.set(k, (byDay.get(k) ?? 0) + e.amount);
    }
    const tripDays = eachDay(trip.startDate, trip.endDate);
    const extra = [...byDay.keys()].filter((k) => !tripDays.includes(k));
    const days = [...tripDays, ...extra].sort().map((k) => ({ day: k, amount: byDay.get(k) ?? 0 }));
    const busiest = days.reduce((m, d) => (d.amount > m.amount ? d : m), { day: '', amount: 0 });
    const spendDays = days.filter((d) => d.amount > 0).length;
    return { total, fixed, categories, days, busiest, avgPerDay: spendDays ? Math.round(total / spendDays) : 0 };
  }, [expenses, trip]);

  async function setStatus(status: 'active' | 'closed') {
    const msg =
      status === 'closed'
        ? 'Close this trip? Members will no longer be able to add or change expenses.'
        : 'Reopen this trip for changes?';
    if (!confirm(msg)) return;
    setBusy(true);
    setError(null);
    try {
      await act('PATCH', '', { status });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the trip');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const rows: (string | number)[][] = [
      ['Date', 'Title', 'Category', 'Amount', 'Currency', 'Paid by', 'Split', 'Fixed', ...snap.members.map((m) => m.name)],
    ];
    for (const e of [...expenses].sort((a, b) => a.spentAt.localeCompare(b.spentAt))) {
      const share = new Map(e.shares.map((s) => [s.memberId, s.amount]));
      rows.push([
        fmtDateTime(e.spentAt),
        e.title,
        CATEGORY_LABELS[e.category],
        toDecimalString(e.amount, digits),
        trip.currency,
        name(e.paidBy),
        e.splitType,
        e.isFixed ? 'yes' : 'no',
        ...snap.members.map((m) => toDecimalString(share.get(m.id) ?? 0, digits)),
      ]);
    }
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${trip.name.replace(/[^\w-]+/g, '_').slice(0, 60) || 'trip'}-expenses.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (expenses.length === 0) {
    return <Empty title="Nothing to analyse yet">Add a few expenses and the trip summary will appear here.</Empty>;
  }

  const maxCat = stats.categories[0]?.[1] ?? 1;
  const maxDay = Math.max(1, ...stats.days.map((d) => d.amount));
  const maxPerson = Math.max(1, ...balances.flatMap((b) => [b.paid, b.consumed]));

  return (
    <div className="stack">
      <div className="row between wrap">
        <h2 className="h2">{closed ? 'Final trip summary' : 'Trip summary so far'}</h2>
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => setShowTables((s) => !s)} aria-pressed={showTables}>
            {showTables ? 'Show charts' : 'Show as tables'}
          </button>
          <button type="button" className="btn" onClick={exportCsv}>
            Export CSV
          </button>
          {isAdmin && (
            <button
              type="button"
              className={closed ? 'btn' : 'btn primary'}
              disabled={busy}
              onClick={() => setStatus(closed ? 'active' : 'closed')}
            >
              {closed ? 'Reopen trip' : 'Close trip'}
            </button>
          )}
        </div>
      </div>
      <ErrorNote error={error} />

      <div className="stats">
        <div className="stat">
          <span className="stat-label">Total spent</span>
          <strong>{money(stats.total)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Per person (avg)</span>
          <strong>{money(Math.round(stats.total / Math.max(1, snap.members.length)))}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Fixed / variable</span>
          <strong>
            {money(stats.fixed)} / {money(stats.total - stats.fixed)}
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">Busiest day</span>
          <strong>{stats.busiest.day ? `${fmtDate(stats.busiest.day)} · ${money(stats.busiest.amount)}` : '—'}</strong>
        </div>
        {trip.budget != null && (
          <div className="stat">
            <span className="stat-label">Against budget</span>
            <strong className={stats.total > trip.budget ? 'neg' : 'pos'}>
              {stats.total > trip.budget
                ? `${money(stats.total - trip.budget)} over`
                : `${money(trip.budget - stats.total)} under`}
            </strong>
          </div>
        )}
      </div>

      <section className="card" aria-labelledby="cat-h">
        <h3 id="cat-h" className="h3">
          Spending by category
        </h3>
        {showTables ? (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col" className="num">Share</th>
              </tr>
            </thead>
            <tbody>
              {stats.categories.map(([c, v]) => (
                <tr key={c}>
                  <td>{CATEGORY_LABELS[c]}</td>
                  <td className="num">{money(v)}</td>
                  <td className="num">{Math.round((v / stats.total) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <ul className="hbars" aria-label="Spending by category">
            {stats.categories.map(([c, v]) => (
              <li key={c} title={`${CATEGORY_LABELS[c]}: ${money(v)}`}>
                <span className="hbar-label">{CATEGORY_LABELS[c]}</span>
                <span className="hbar-track">
                  <span className="hbar-fill" style={{ width: `${(v / maxCat) * 100}%` }} />
                </span>
                <span className="hbar-value">
                  {money(v)} <span className="muted">· {Math.round((v / stats.total) * 100)}%</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="day-h">
        <h3 id="day-h" className="h3">
          Day-wise spending <span className="muted small">· avg {money(stats.avgPerDay)} on days with spend</span>
        </h3>
        {showTables ? (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {stats.days.map((d) => (
                <tr key={d.day}>
                  <td>{fmtDate(d.day)}</td>
                  <td className="num">{money(d.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="vbars" role="list" aria-label="Spending per day">
            {stats.days.map((d, i) => (
              <div key={d.day} className="vbar" role="listitem" tabIndex={0} aria-label={`${fmtDate(d.day)}: ${money(d.amount)}`}>
                <span className="vbar-tip" aria-hidden="true">
                  {fmtDate(d.day)}
                  <br />
                  <strong>{money(d.amount)}</strong>
                </span>
                <span className="vbar-col">
                  <span className="vbar-fill" style={{ height: `${(d.amount / maxDay) * 100}%` }} />
                </span>
                <span className="vbar-label" aria-hidden="true">
                  {stats.days.length <= 10 || i % Math.ceil(stats.days.length / 10) === 0 ? `D${i + 1}` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="pp-h">
        <h3 id="pp-h" className="h3">
          Paid vs consumed
        </h3>
        <p className="muted small">
          <span className="key key-paid" aria-hidden="true" /> Paid out of pocket &nbsp;
          <span className="key key-used" aria-hidden="true" /> Their share of costs
        </p>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Member</th>
              <th scope="col" className="num">Paid</th>
              <th scope="col" className="num">Consumed</th>
              <th scope="col" className="num">Settled</th>
              <th scope="col" className="num">Net</th>
            </tr>
          </thead>
          <tbody>
            {balances.map((b) => (
              <tr key={b.memberId}>
                <td>
                  <div className="row">
                    <Avatar name={name(b.memberId)} />
                    <div className="grow">
                      <div>{name(b.memberId)}</div>
                      {!showTables && (
                        <div className="pairbars" aria-hidden="true">
                          <span className="pairbar paid" style={{ width: `${(b.paid / maxPerson) * 100}%` }} />
                          <span className="pairbar used" style={{ width: `${(b.consumed / maxPerson) * 100}%` }} />
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td className="num">{money(b.paid)}</td>
                <td className="num">{money(b.consumed)}</td>
                <td className="num">{b.sent || b.received ? money(b.sent - b.received) : '—'}</td>
                <td className={`num ${b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : ''}`}>
                  {b.net === 0 ? 'settled' : b.net > 0 ? `gets ${money(b.net)}` : `owes ${money(-b.net)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card" aria-labelledby="set-h">
        <h3 id="set-h" className="h3">
          Final settlement
        </h3>
        {plan.length === 0 ? (
          <p>Everyone is square. Nothing left to settle.</p>
        ) : (
          <>
            <div className="toolbar">
              <p className="muted small">
                {plan.length} transfer{plan.length === 1 ? '' : 's'} settle everything — the fewest possible for this group.
              </p>
              <Copy
                label="Copy for group chat"
                text={[`${trip.name}: settle up`, ...plan.map((t) => `• ${name(t.from)} pays ${name(t.to)} ${money(t.amount)}`)].join('\n')}
              />
            </div>
            <ol className="list">
              {plan.map((t) => (
                <li key={`${t.from}-${t.to}`} className="row">
                  <strong>{name(t.from)}</strong> pays <strong>{name(t.to)}</strong>
                  <span className="grow" />
                  <strong>{money(t.amount)}</strong>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    </div>
  );
}
