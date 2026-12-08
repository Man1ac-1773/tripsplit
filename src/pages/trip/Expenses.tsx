import { useMemo, useState } from 'react';
import { CATEGORIES, CATEGORY_LABELS, type Category, type Expense } from '../../../shared/types';
import { Dialog, Empty, ErrorNote } from '../../components/ui';
import { ApiError, dayKey, fmtDateTime, fmtDay } from '../../lib';
import { useTripCtx } from './context';
import ExpenseForm from './ExpenseForm';

export default function Expenses() {
  const { snap, money, name, isAdmin, closed, act } = useTripCtx();
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [person, setPerson] = useState('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snap.expenses.filter(
      (e) =>
        (cat === 'all' || e.category === cat) &&
        (person === 'all' || e.paidBy === person || e.shares.some((s) => s.memberId === person)) &&
        (!q || e.title.toLowerCase().includes(q)),
    );
  }, [snap.expenses, cat, person, query]);

  const days = useMemo(() => {
    const map = new Map<string, Expense[]>();
    for (const e of filtered) {
      const k = dayKey(e.spentAt);
      map.set(k, [...(map.get(k) ?? []), e]);
    }
    return [...map.entries()];
  }, [filtered]);

  const canEdit = (e: Expense) => !closed && (isAdmin || e.createdBy === snap.me.memberId || e.paidBy === snap.me.memberId);

  async function remove(e: Expense) {
    if (!confirm(`Delete "${e.title}"? Balances will be recalculated.`)) return;
    setError(null);
    try {
      await act('DELETE', `/expenses/${e.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete');
    }
  }

  const total = filtered.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="stack">
      <div className="toolbar">
        <h2>Expenses</h2>
        {!closed && (
          <button type="button" className="btn primary" onClick={() => setEditing('new')}>
            Add expense
          </button>
        )}
      </div>

      {snap.expenses.length > 0 && (
        <div className="filters">
          <label>
            <span className="sr-only">Search expenses</span>
            <input type="search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label>
            <span className="sr-only">Category</span>
            <select value={cat} onChange={(e) => setCat(e.target.value as Category | 'all')}>
              <option value="all">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Person</span>
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="all">Everyone</option>
              {snap.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <span className="muted" aria-live="polite">
            {filtered.length} shown · {money(total)}
          </span>
        </div>
      )}

      <ErrorNote error={error} />

      {snap.expenses.length === 0 ? (
        <Empty title="No expenses yet">
          <p>Add the first one, such as a hotel booking or the first chai stop.</p>
        </Empty>
      ) : filtered.length === 0 ? (
        <Empty title="Nothing matches these filters" />
      ) : (
        days.map(([day, list]) => (
          <section key={day} aria-label={fmtDay(new Date(`${day}T00:00:00`))}>
            <h3 className="day-head">
              {fmtDay(new Date(`${day}T00:00:00`))}
              <span className="muted">{money(list.reduce((s, e) => s + e.amount, 0))}</span>
            </h3>
            <ul className="list">
              {list.map((e) => (
                <li key={e.id} className="expense">
                  <div className="expense-main">
                    <span className={`cat cat-${e.category}`}>{CATEGORY_LABELS[e.category]}</span>
                    <div>
                      <p className="expense-title">
                        {e.title}
                        {e.isFixed && <span className="badge subtle">Fixed</span>}
                      </p>
                      <p className="muted small">
                        {name(e.paidBy)} paid · {fmtDateTime(e.spentAt)} · split{' '}
                        {e.splitType === 'equal' ? 'equally' : 'by amount'} between {e.shares.map((s) => name(s.memberId)).join(', ')}
                      </p>
                    </div>
                  </div>
                  <div className="expense-side">
                    <strong>{money(e.amount)}</strong>
                    {canEdit(e) && (
                      <div className="row-actions">
                        <button type="button" className="btn small ghost" onClick={() => setEditing(e)} aria-label={`Edit ${e.title}`}>
                          Edit
                        </button>
                        <button type="button" className="btn small ghost danger" onClick={() => void remove(e)} aria-label={`Delete ${e.title}`}>
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      <Dialog title={editing === 'new' ? 'Add expense' : 'Edit expense'} open={editing !== null} onClose={() => setEditing(null)}>
        {editing !== null && <ExpenseForm expense={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}
