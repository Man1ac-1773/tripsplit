import { useMemo, useState, type FormEvent } from 'react';
import { defaultParticipants, isActiveAt, parseAmount, splitEqual, toDecimalString } from '../../../shared/money';
import { CATEGORIES, CATEGORY_LABELS, type Category, type Expense } from '../../../shared/types';
import { ErrorNote, Field } from '../../components/ui';
import { ApiError, fromLocalInput, toLocalInput } from '../../lib';
import { useTripCtx } from './context';

/** Add or edit an expense. Equal splits default to people on the trip at that moment. */
export default function ExpenseForm({ expense, onDone }: { expense?: Expense; onDone: () => void }) {
  const { snap, act, digits, money, isAdmin, name } = useTripCtx();
  const members = snap.members;
  const [title, setTitle] = useState(expense?.title ?? '');
  const [amountText, setAmountText] = useState(expense ? toDecimalString(expense.amount, digits) : '');
  const [category, setCategory] = useState<Category>(expense?.category ?? 'food');
  const [openedAt] = useState(() => new Date().toISOString());
  const [when, setWhen] = useState(() => toLocalInput(expense?.spentAt ?? openedAt));
  const [paidBy, setPaidBy] = useState(expense?.paidBy ?? snap.me.memberId);
  const [splitType, setSplitType] = useState(expense?.splitType ?? 'equal');
  const [isFixed, setIsFixed] = useState(expense?.isFixed ?? false);
  const spentAt = fromLocalInput(when) ?? openedAt;
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set(expense ? expense.shares.map((s) => s.memberId) : defaultParticipants(members, spentAt).map((m) => m.id)),
  );
  const [exact, setExact] = useState<Record<string, string>>(() =>
    Object.fromEntries((expense?.shares ?? []).map((s) => [s.memberId, toDecimalString(s.amount, digits)])),
  );
  const [touchedPeople, setTouchedPeople] = useState(!!expense);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const amount = parseAmount(amountText, digits);
  const outside = members.filter((m) => !isActiveAt(m, spentAt)).map((m) => m.id);

  function changeWhen(v: string) {
    setWhen(v);
    // Until the user picks people by hand, keep the default list in sync with the date.
    const at = fromLocalInput(v);
    if (!touchedPeople && at) setChosen(new Set(defaultParticipants(members, at).map((m) => m.id)));
  }

  const preview = useMemo(() => {
    if (!amount || splitType !== 'equal') return null;
    const ids = members.filter((m) => chosen.has(m.id)).map((m) => m.id);
    return ids.length ? new Map(splitEqual(amount, ids).map((s) => [s.memberId, s.amount])) : null;
  }, [amount, chosen, members, splitType]);

  const exactSum = Object.values(exact).reduce((s, v) => s + (parseAmount(v || '0', digits) ?? NaN), 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!amount) return setError('Enter a valid amount greater than zero');
    const body: Record<string, unknown> = { title, amount, category, spentAt, paidBy, splitType, isFixed };
    if (splitType === 'equal') {
      if (!chosen.size) return setError('Choose at least one person to split with');
      body.participants = [...chosen];
    } else {
      const shares = [];
      for (const m of members) {
        const raw = exact[m.id]?.trim();
        if (!raw) continue;
        const v = parseAmount(raw, digits);
        if (v === null) return setError(`Share for ${m.name} is not a valid amount`);
        if (v > 0) shares.push({ memberId: m.id, amount: v });
      }
      const total = shares.reduce((s, x) => s + x.amount, 0);
      if (total !== amount) return setError(`Shares add up to ${money(total)} but the expense is ${money(amount)}`);
      body.shares = shares;
    }
    if (expense) body.version = expense.version;
    setBusy(true);
    try {
      await act(expense ? 'PATCH' : 'POST', expense ? `/expenses/${expense.id}` : '/expenses', body);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the expense');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <Field label="What was it for?" id="e-title">
        <input id="e-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} placeholder="Dinner at Chokhi Dhani" autoFocus />
      </Field>
      <div className="grid-2 tight">
        <Field label={`Amount (${snap.trip.currency})`} id="e-amount">
          <input
            id="e-amount"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            required
            inputMode="decimal"
            aria-invalid={amountText !== '' && !amount}
            placeholder="0"
          />
        </Field>
        <Field label="Category" id="e-cat">
          <select id="e-cat" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="When" id="e-when">
          <input id="e-when" type="datetime-local" value={when} onChange={(e) => changeWhen(e.target.value)} required />
        </Field>
        <Field label="Paid by" id="e-paid">
          <select id="e-paid" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.id === snap.me.memberId ? ' (you)' : ''}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <label className="check">
        <input type="checkbox" checked={isFixed} onChange={(e) => setIsFixed(e.target.checked)} />
        Fixed cost (booked in advance, like hotels or tickets)
      </label>

      <fieldset>
        <legend>Split</legend>
        <div className="segmented" role="radiogroup" aria-label="Split type">
          {(['equal', 'exact'] as const).map((t) => (
            <label key={t} className={splitType === t ? 'on' : ''}>
              <input type="radio" name="split" value={t} checked={splitType === t} onChange={() => setSplitType(t)} />
              {t === 'equal' ? 'Equally' : 'Exact amounts'}
            </label>
          ))}
        </div>
        <ul className="people-pick">
          {members.map((m) => {
            const away = outside.includes(m.id);
            const locked = away && !isAdmin;
            return (
              <li key={m.id}>
                {splitType === 'equal' ? (
                  <label className={`check ${locked ? 'disabled' : ''}`}>
                    <input
                      type="checkbox"
                      checked={chosen.has(m.id)}
                      disabled={locked && !chosen.has(m.id)}
                      aria-describedby={away ? `away-${m.id}` : undefined}
                      onChange={(e) => {
                        setTouchedPeople(true);
                        const next = new Set(chosen);
                        if (e.target.checked) next.add(m.id);
                        else next.delete(m.id);
                        setChosen(next);
                      }}
                    />
                    <span>{m.name}</span>
                    {preview?.has(m.id) && <span className="muted"> {money(preview.get(m.id)!)}</span>}
                  </label>
                ) : (
                  <label className="exact-row">
                    <span>{m.name}</span>
                    <input
                      inputMode="decimal"
                      value={exact[m.id] ?? ''}
                      disabled={locked && !exact[m.id]}
                      onChange={(e) => setExact({ ...exact, [m.id]: e.target.value })}
                      placeholder="0"
                      aria-label={`Share for ${m.name}`}
                      aria-describedby={away ? `away-${m.id}` : undefined}
                    />
                  </label>
                )}
                {away && (
                  <small className="hint" id={`away-${m.id}`}>
                    {name(m.id)} was not on the trip at this time{isAdmin ? '. As admin you can still include them.' : '.'}
                  </small>
                )}
              </li>
            );
          })}
        </ul>
        {splitType === 'exact' && amount !== null && (
          <p className={Number.isNaN(exactSum) || exactSum !== amount ? 'warn-text' : 'muted'} aria-live="polite">
            {Number.isNaN(exactSum)
              ? 'One of the shares is not a valid amount'
              : exactSum === amount
                ? 'Shares add up to the total.'
                : `${money(Math.abs(amount - exactSum))} ${exactSum < amount ? 'left to assign' : 'too much'}`}
          </p>
        )}
      </fieldset>

      <ErrorNote error={error} />
      <div className="actions">
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : expense ? 'Save changes' : 'Add expense'}
        </button>
      </div>
    </form>
  );
}
