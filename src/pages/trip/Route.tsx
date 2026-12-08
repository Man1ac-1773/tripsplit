import { useState, type FormEvent } from 'react';
import { MODE_LABELS, TRAVEL_MODES, type Stop, type TravelMode } from '../../../shared/types';
import { Dialog, Empty, ErrorNote, Field } from '../../components/ui';
import { ApiError, fmtDateTime, fromLocalInput, toLocalInput } from '../../lib';
import { formatKm, formatMinutes, legEstimates } from '../../../shared/geo';
import { useTripCtx } from './context';
import Nearby from './Nearby';
import RouteMap from './RouteMap';

type Editing = { stop?: Stop; position: number } | null;

export default function Route() {
  const { snap, act, closed } = useTripCtx();
  const stops = snap.stops;
  const [editing, setEditing] = useState<Editing>(null);
  const [error, setError] = useState<string | null>(null);
  const [exploring, setExploring] = useState<Stop | null>(null);
  const legs = legEstimates(stops);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the route');
    }
  }

  /** Fractional positions let a stop be inserted or moved without renumbering others. */
  const between = (i: number) => {
    const prev = stops[i - 1]?.position ?? (stops[0]?.position ?? 1) - 1;
    const next = stops[i]?.position ?? prev + 2;
    return (prev + next) / 2;
  };

  function move(i: number, dir: -1 | 1) {
    const s = stops[i];
    // Moving up places the stop between i-2 and i-1; moving down between i+1 and i+2.
    const pos = dir === -1 ? between(i - 1) : between(i + 2);
    void run(() => act('PATCH', `/stops/${s.id}`, { version: s.version, position: pos }));
  }

  return (
    <div className="stack">
      <div className="toolbar">
        <h2>Route</h2>
        {!closed && (
          <button type="button" className="btn primary" onClick={() => setEditing({ position: between(stops.length) })}>
            Add stop
          </button>
        )}
      </div>
      <ErrorNote error={error} />
      <RouteMap stops={stops} />
      {stops.length === 0 ? (
        <Empty title="No stops yet">
          <p>Add where the trip starts and where it goes.</p>
        </Empty>
      ) : (
        <ol className="route">
          {stops.map((s, i) => (
            <li key={s.id} className="stop">
              <div className="stop-dot" aria-hidden="true" />
              <div className="stop-body">
                <div className="stop-head">
                  <h3>
                    <span className="sr-only">Stop {i + 1}: </span>
                    {s.name}
                  </h3>
                  {!closed && (
                    <div className="row-actions">
                      <button type="button" className="btn small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.name} earlier`}>
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn small ghost"
                        disabled={i === stops.length - 1}
                        onClick={() => move(i, 1)}
                        aria-label={`Move ${s.name} later`}
                      >
                        ↓
                      </button>
                      <button type="button" className="btn small ghost" onClick={() => setExploring(s)} aria-label={`Places to visit near ${s.name}`}>
                        Nearby
                      </button>
                      <button type="button" className="btn small ghost" onClick={() => setEditing({ stop: s, position: s.position })} aria-label={`Edit ${s.name}`}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn small ghost danger"
                        aria-label={`Remove ${s.name}`}
                        onClick={() => confirm(`Remove ${s.name} from the route?`) && void run(() => act('DELETE', `/stops/${s.id}`))}
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
                {(s.arriveAt || s.departAt) && (
                  <p className="muted small">
                    {s.arriveAt && <>Arrive {fmtDateTime(s.arriveAt)}</>}
                    {s.arriveAt && s.departAt && ' · '}
                    {s.departAt && <>Leave {fmtDateTime(s.departAt)}</>}
                    {s.arriveAt && s.departAt && <> · Stay {stayLength(s.arriveAt, s.departAt)}</>}
                  </p>
                )}
                {s.notes && <p className="notes">{s.notes}</p>}
              </div>
              {i < stops.length - 1 && (
                <div className="leg">
                  <label>
                    <span className="sr-only">
                      Travel from {s.name} to {stops[i + 1].name}
                    </span>
                    <select
                      value={s.modeToNext ?? ''}
                      disabled={closed}
                      onChange={(e) => void run(() => act('PATCH', `/stops/${s.id}`, { version: s.version, modeToNext: e.target.value || null }))}
                    >
                      <option value="">Travel mode…</option>
                      {TRAVEL_MODES.map((m) => (
                        <option key={m} value={m}>
                          {MODE_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {legs[i] && (
                    <span className="leg-est mono">
                      ≈ {formatKm(legs[i].km)} · {formatMinutes(legs[i].minutes)}
                      {legs[i].assumed && <span className="muted"> (by road)</span>}
                    </span>
                  )}
                  {!closed && (
                    <button type="button" className="btn small ghost" onClick={() => setEditing({ position: between(i + 1) })}>
                      + Stop here
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <Dialog title={exploring ? `Around ${exploring.name}` : 'Nearby'} open={exploring !== null} onClose={() => setExploring(null)}>
        {exploring && <Nearby stop={exploring} />}
      </Dialog>
      <Dialog title={editing?.stop ? `Edit ${editing.stop.name}` : 'Add stop'} open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <StopForm editing={editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}

function StopForm({ editing, onDone }: { editing: NonNullable<Editing>; onDone: () => void }) {
  const { act } = useTripCtx();
  const s = editing.stop;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const arriveAt = fromLocalInput(String(f.get('arrive')));
    const departAt = fromLocalInput(String(f.get('depart')));
    if (arriveAt && departAt && departAt < arriveAt) return setError('Departure must be after arrival');
    const body = {
      name: f.get('name'),
      arriveAt,
      departAt,
      notes: f.get('notes'),
      modeToNext: (f.get('mode') as TravelMode | '') || null,
      ...(s ? { version: s.version } : { position: editing.position }),
    };
    setBusy(true);
    setError(null);
    try {
      await act(s ? 'PATCH' : 'POST', s ? `/stops/${s.id}` : '/stops', body);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the stop');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <Field label="Place" id="s-name">
        <input id="s-name" name="name" required maxLength={80} defaultValue={s?.name} autoFocus placeholder="Ajmer" />
      </Field>
      <div className="grid-2 tight">
        <Field label="Arrive" id="s-arr">
          <input id="s-arr" name="arrive" type="datetime-local" defaultValue={toLocalInput(s?.arriveAt ?? null)} />
        </Field>
        <Field label="Leave" id="s-dep">
          <input id="s-dep" name="depart" type="datetime-local" defaultValue={toLocalInput(s?.departAt ?? null)} />
        </Field>
      </div>
      <Field label="Travel to the next stop by" id="s-mode">
        <select id="s-mode" name="mode" defaultValue={s?.modeToNext ?? ''}>
          <option value="">Not decided</option>
          {TRAVEL_MODES.map((m) => (
            <option key={m} value={m}>
              {MODE_LABELS[m]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Notes" id="s-notes">
        <textarea id="s-notes" name="notes" maxLength={1000} rows={3} defaultValue={s?.notes} placeholder="Hotel, bookings, things to see" />
      </Field>
      <ErrorNote error={error} />
      <div className="actions">
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : s ? 'Save stop' : 'Add stop'}
        </button>
      </div>
    </form>
  );
}

/** Human-readable length of stay, e.g. "2 days 4 h" or "45 min". */
function stayLength(arrive: string, depart: string): string {
  const mins = Math.max(0, Math.round((Date.parse(depart) - Date.parse(arrive)) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h} h` : ''}`;
  if (h) return `${h} h${m ? ` ${m} min` : ''}`;
  return `${m} min`;
}
