import { useState, type FormEvent } from 'react';
import type { Member } from '../../../shared/types';
import { Avatar, Copy, Dialog, ErrorNote, Field } from '../../components/ui';
import { ApiError, fmtDateTime, forgetSession, fromLocalInput, joinLink, navigate, personalLink, toLocalInput } from '../../lib';
import { useTripCtx } from './context';

export default function People() {
  const { snap, isAdmin, closed, act } = useTripCtx();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Member | 'new' | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const me = snap.me.memberId;
  const code = snap.trip.joinCode;

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    }
  }

  async function issueLink(m: Member) {
    if (m.hasDevice && !confirm(`${m.name} already has a link. A new one will sign out their old device. Continue?`)) return;
    await run(async () => {
      const r = await act<{ token: string }>('POST', `/members/${m.id}/link`);
      setLink({ name: m.name, url: personalLink(snap.trip.id, m.id, r.token) });
    });
  }

  return (
    <div className="stack">
      <section className="card" aria-labelledby="inv-h">
        <h2 id="inv-h">Invite people</h2>
        {closed ? (
          <p className="muted">This trip is closed, so new people cannot join.</p>
        ) : (
          <>
            <p>
              Share this code or link. Anyone with it can join as a member.
            </p>
            <div className="invite">
              <code className="code">{code}</code>
              <Copy text={code} label="Copy code" />
              <Copy text={joinLink(code)} label="Copy link" />
              {isAdmin && (
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => confirm('Create a new code? The old code and link will stop working.') && void run(() => act('POST', '/rotate-code'))}
                >
                  New code
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <ErrorNote error={error} />

      <section className="card" aria-labelledby="mem-h">
        <div className="toolbar">
          <h2 id="mem-h">Members ({snap.members.length})</h2>
          {isAdmin && !closed && (
            <button type="button" className="btn small" onClick={() => setEditing('new')}>
              Add person
            </button>
          )}
        </div>
        <ul className="list">
          {snap.members.map((m) => (
            <li key={m.id} className="member">
              <div className="who">
                <Avatar name={m.name} />
                <div>
                  <p>
                    <strong>{m.name}</strong>
                    {m.id === me && <span className="muted"> (you)</span>}
                    {m.role === 'admin' && <span className="badge subtle">Admin</span>}
                    {m.leftAt && <span className="badge">Left</span>}
                  </p>
                  <p className="muted small">
                    Joined {fmtDateTime(m.joinedAt)}
                    {m.leftAt && <> · left {fmtDateTime(m.leftAt)}</>}
                    {!m.hasDevice && <> · no device linked</>}
                  </p>
                </div>
              </div>
              {(isAdmin || m.id === me) && !closed && (
                <div className="row-actions">
                  <button type="button" className="btn small ghost" onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`}>
                    Edit
                  </button>
                  {isAdmin && m.id !== me && (
                    <button type="button" className="btn small ghost" onClick={() => void issueLink(m)} aria-label={`Get personal link for ${m.name}`}>
                      Link
                    </button>
                  )}
                  {isAdmin && m.id !== me && (
                    <button
                      type="button"
                      className="btn small ghost danger"
                      aria-label={`Remove ${m.name}`}
                      onClick={() => confirm(`Remove ${m.name} from the trip?`) && void run(() => act('DELETE', `/members/${m.id}`))}
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="muted small">
          A member's join and leave times decide which expenses they share by default. If someone joins on Day 4, they are not charged for Days 1 to 3.
        </p>
      </section>

      <section className="card" aria-labelledby="dev-h">
        <h2 id="dev-h">This device</h2>
        <p className="muted small">Use your personal link to open this trip on another phone or laptop. Keep it private, because it signs in as you.</p>
        <div className="actions start">
          <button type="button" className="btn small" onClick={() => void issueLink(snap.members.find((m) => m.id === me)!)}>
            Get my personal link
          </button>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              if (!confirm('Sign out of this trip on this device? You will need your personal link to get back in.')) return;
              forgetSession(snap.trip.id);
              navigate('/');
            }}
          >
            Sign out on this device
          </button>
        </div>
      </section>

      <Dialog title={link ? `Personal link for ${link.name}` : ''} open={link !== null} onClose={() => setLink(null)}>
        {link && (
          <div className="stack">
            <p>Send this privately. Opening it signs in as {link.name} and replaces any older link.</p>
            <input readOnly value={link.url} aria-label="Personal link" onFocus={(e) => e.currentTarget.select()} />
            <div className="actions">
              <Copy text={link.url} label="Copy link" />
            </div>
          </div>
        )}
      </Dialog>

      <Dialog title={editing === 'new' ? 'Add person' : `Edit ${editing?.name ?? ''}`} open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <MemberForm member={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}

function MemberForm({ member, onDone }: { member?: Member; onDone: () => void }) {
  const { act, isAdmin } = useTripCtx();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(!!member?.leftAt);
  const [openedAt] = useState(() => new Date().toISOString());

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { name: f.get('name') };
    if (isAdmin) {
      const joined = fromLocalInput(String(f.get('joined') ?? ''));
      if (joined || member) body.joinedAt = joined ?? member?.joinedAt;
      if (member) body.role = f.get('role');
    }
    if (member) body.leftAt = left ? fromLocalInput(String(f.get('left'))) ?? new Date().toISOString() : null;
    setBusy(true);
    setError(null);
    try {
      await act(member ? 'PATCH' : 'POST', member ? `/members/${member.id}` : '/members', body);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <Field label="Name" id="m-name">
        <input id="m-name" name="name" required maxLength={40} defaultValue={member?.name} autoFocus />
      </Field>
      {isAdmin && (
        <Field
          label="Joined the trip at"
          id="m-joined"
          hint={
            member
              ? 'Expenses before this time will not include them by default.'
              : 'Leave empty if they are on the trip from the start. Set it for a late joiner.'
          }
        >
          <input
            id="m-joined"
            name="joined"
            type="datetime-local"
            defaultValue={member ? toLocalInput(member.joinedAt) : ''}
            aria-describedby="m-joined-hint"
            required={!!member}
          />
        </Field>
      )}
      {member && isAdmin && (
        <Field label="Role" id="m-role">
          <select id="m-role" name="role" defaultValue={member.role}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
        </Field>
      )}
      {member && (
        <>
          <label className="check">
            <input type="checkbox" checked={left} onChange={(e) => setLeft(e.target.checked)} />
            Has left the trip
          </label>
          {left && (
            <Field label="Left at" id="m-left" hint="Expenses after this time will not include them by default.">
              <input
                id="m-left"
                name="left"
                type="datetime-local"
                defaultValue={toLocalInput(member.leftAt ?? openedAt)}
                aria-describedby="m-left-hint"
                required
              />
            </Field>
          )}
        </>
      )}
      {!member && <p className="muted small">They can open the trip later from a personal link you share with them (People → Link).</p>}
      <ErrorNote error={error} />
      <div className="actions">
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
