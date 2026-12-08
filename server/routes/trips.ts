// Trip routes: create, demo, join, read (long poll), update, delete, rotate code.

import type { Coords } from '../../shared/geo.js';
import { geocode } from '../geo.js';
import { nanoid } from 'nanoid';
import { CURRENCIES, type Activity, type TripSnapshot } from '../../shared/types.js';
import { type Db, type Statement } from '../db.js';
import { buildDemo } from '../demo.js';
import * as v from '../validate.js';
import { HttpError } from '../validate.js';
import {
  type ApiRequest,
  type ApiResponse,
  type Actor,
  hashToken,
  newToken,
  newJoinCode,
  iso,
  LIMITS,
  bump,
  log,
  setClause,
  rateLimit,
  toTrip,
  toStop,
  toExpense,
  toPayment,
  TRIP_COLS,
  authenticate,
  requireAdmin,
  loadMembers,
  memberName,
} from '../core.js';

// ---------------------------------------------------------------- trips

export interface TripInput {
  name: string;
  origin: string;
  destination: string;
  startDate: string;
  endDate: string;
  currency: string;
  budget: number | null;
}

export function tripInput(b: Record<string, unknown>): TripInput {
  const input: TripInput = {
    name: v.text(b.name, 'Trip name', { max: 80 }),
    origin: v.text(b.origin, 'Origin', { max: 80 }),
    destination: v.text(b.destination, 'Destination', { max: 80 }),
    startDate: v.date(b.startDate, 'Start date'),
    endDate: v.date(b.endDate, 'End date'),
    currency: v.oneOf(b.currency, CURRENCIES, 'Currency'),
    budget: b.budget == null ? null : v.amount(b.budget, 'Budget'),
  };
  if (input.endDate < input.startDate) throw v.badRequest('End date must be on or after the start date');
  return input;
}

/**
 * Default join time for someone added "now": anyone who joins before the trip
 * starts is a member from the beginning (trip creation, so pre-booked costs
 * include them); a mid-trip joiner joins now. Floored to the minute because
 * expense times are entered with minute precision.
 */
export const JOINED_NOW = `(SELECT CASE WHEN now() < start_date::timestamp AT TIME ZONE 'UTC'
  THEN date_trunc('minute', created_at) ELSE date_trunc('minute', now()) END FROM trips WHERE id = $2)`;

/** Statements that create a trip, its admin and the origin/destination stops. */
export function createTripStatements(
  tripId: string,
  input: TripInput,
  admin: { id: string; name: string; tokenHash: string; joinedAt?: string },
  isDemo = false,
  coords: (Coords | null)[] = [],
): Statement[] {
  const [o, d] = coords;
  return [
    {
      text: `INSERT INTO trips (id, name, origin, destination, start_date, end_date, currency, budget, join_code, is_demo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      params: [tripId, input.name, input.origin, input.destination, input.startDate, input.endDate, input.currency, input.budget, newJoinCode(), isDemo],
    },
    {
      text: `INSERT INTO members (id, trip_id, name, role, token_hash, joined_at) VALUES ($1, $2, $3, 'admin', $4, COALESCE($5::timestamptz, ${JOINED_NOW}))`,
      params: [admin.id, tripId, admin.name, admin.tokenHash, admin.joinedAt ?? null],
    },
    {
      text: `INSERT INTO stops (id, trip_id, name, position, lat, lng) VALUES ($1, $2, $3, 1, $6, $7), ($4, $2, $5, 2, $8, $9)`,
      params: [nanoid(), tripId, input.origin, nanoid(), input.destination, o?.lat ?? null, o?.lng ?? null, d?.lat ?? null, d?.lng ?? null],
    },
    log(tripId, admin.id, `${admin.name} created the trip`),
  ];
}

export async function createTrip(db: Db, req: ApiRequest): Promise<ApiResponse> {
  rateLimit(`create:${req.ip}`, 20);
  const b = v.object(req.body);
  const input = tripInput(b);
  const adminName = v.text(b.adminName, 'Your name', { max: 40 });
  const tripId = nanoid();
  const memberId = nanoid();
  const token = newToken();
  const origin = await geocode(input.origin);
  const coords = [origin, await geocode(input.destination, origin)];
  await db.tx(createTripStatements(tripId, input, { id: memberId, name: adminName, tokenHash: hashToken(token) }, false, coords));
  return { status: 201, body: { tripId, memberId, token } };
}

export async function createDemo(db: Db, req: ApiRequest): Promise<ApiResponse> {
  rateLimit(`demo:${req.ip}`, 10);
  // Housekeeping: demo trips are disposable and expire after a day.
  await db.query(`DELETE FROM trips WHERE is_demo AND created_at < now() - interval '1 day'`);
  const token = newToken();
  const demo = buildDemo(new Date(), hashToken(token));
  await db.tx(demo.statements);
  return { status: 201, body: { tripId: demo.tripId, memberId: demo.adminId, token } };
}

export async function joinTrip(db: Db, req: ApiRequest): Promise<ApiResponse> {
  rateLimit(`join:${req.ip}`, 30);
  const b = v.object(req.body);
  const code = v.text(b.code, 'Join code', { max: 20 }).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const name = v.text(b.name, 'Your name', { max: 40 });
  const joinedAt = v.maybe(b, 'joinedAt', (x) => (x === null || x === '' ? null : v.timestamp(x, 'Joining from'))) ?? null;
  const trips = await db.query('SELECT id, status FROM trips WHERE join_code = $1', [code]);
  const trip = trips[0];
  if (!trip) throw new HttpError(404, 'No trip found for that code. Check it with your trip admin.');
  if (trip.status === 'closed') throw new HttpError(409, 'This trip is closed and no longer accepts new members');
  const tripId = String(trip.id);
  const existing = await db.query('SELECT count(*)::int AS n, bool_or(lower(name) = lower($2)) AS taken FROM members WHERE trip_id = $1', [tripId, name]);
  if (existing[0]?.taken) throw new HttpError(409, `Someone called "${name}" is already on this trip. Use a different name, or ask the admin for your personal link.`);
  if (Number(existing[0]?.n) >= LIMITS.members) throw new HttpError(409, 'This trip has reached its member limit');
  const memberId = nanoid();
  const token = newToken();
  await db.tx([
    {
      text: `INSERT INTO members (id, trip_id, name, role, token_hash, joined_at) VALUES ($1, $2, $3, 'member', $4, COALESCE($5::timestamptz, ${JOINED_NOW}))`,
      params: [memberId, tripId, name, hashToken(token), joinedAt],
    },
    bump(tripId),
    log(tripId, memberId, `${name} joined the trip`),
  ]);
  return { status: 201, body: { tripId, memberId, token } };
}

/** Long-poll tuning: how long a `wait` request may be held open, and how often it re-checks. */
export const LONG_POLL = { maxMs: 20_000, everyMs: 750 };

/**
 * Waits until the trip's version differs from `since` or the time budget runs
 * out. Each check is one primary-key lookup, so a held request is cheap.
 */
export async function waitForChange(db: Db, tripId: string, since: number, waitMs: number): Promise<number> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, Math.min(LONG_POLL.everyMs, Math.max(0, deadline - Date.now()))));
    const rows = await db.query('SELECT version FROM trips WHERE id = $1', [tripId]);
    if (!rows[0]) throw new HttpError(404, 'Trip not found');
    const v = Number(rows[0].version);
    if (v !== since) return v;
  }
  return since;
}

export async function getTrip(db: Db, req: ApiRequest, tripId: string): Promise<ApiResponse> {
  const actor = await authenticate(db, req, tripId);
  const since = Number(req.query.v);
  if (Number.isFinite(since) && since === actor.version) {
    // `wait=1` turns this into a long poll: hold the request until something changes.
    const waitMs = req.query.wait === '1' ? LONG_POLL.maxMs : 0;
    if (!waitMs || (await waitForChange(db, tripId, since, waitMs)) === since) {
      return { status: 200, body: { unchanged: true, version: actor.version } };
    }
  }
  const [trips, members, stops, expenses, payments, activity] = await Promise.all([
    db.query(`SELECT ${TRIP_COLS} FROM trips WHERE id = $1`, [tripId]),
    loadMembers(db, tripId),
    db.query('SELECT * FROM stops WHERE trip_id = $1 ORDER BY position, created_at, id', [tripId]),
    db.query('SELECT * FROM expenses WHERE trip_id = $1 ORDER BY spent_at DESC, created_at DESC', [tripId]),
    db.query('SELECT * FROM payments WHERE trip_id = $1 ORDER BY paid_at DESC', [tripId]),
    db.query('SELECT id, member_id, text, at FROM activity WHERE trip_id = $1 ORDER BY id DESC LIMIT 40', [tripId]),
  ]);
  if (!trips[0]) throw new HttpError(404, 'Trip not found');
  const snapshot: TripSnapshot = {
    trip: toTrip(trips[0]),
    me: { memberId: actor.memberId, role: actor.role },
    members,
    stops: stops.map(toStop),
    expenses: expenses.map(toExpense),
    payments: payments.map(toPayment),
    activity: activity.map(
      (r): Activity => ({ id: Number(r.id), memberId: (r.member_id as string) ?? null, text: String(r.text), at: iso(r.at) }),
    ),
  };
  return { status: 200, body: snapshot };
}

export async function updateTrip(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  const b = v.object(req.body);
  const status = v.maybe(b, 'status', (x) => v.oneOf(x, ['active', 'closed'] as const, 'Status'));
  const fields = {
    name: v.maybe(b, 'name', (x) => v.text(x, 'Trip name', { max: 80 })),
    origin: v.maybe(b, 'origin', (x) => v.text(x, 'Origin', { max: 80 })),
    destination: v.maybe(b, 'destination', (x) => v.text(x, 'Destination', { max: 80 })),
    start_date: v.maybe(b, 'startDate', (x) => v.date(x, 'Start date')),
    end_date: v.maybe(b, 'endDate', (x) => v.date(x, 'End date')),
    currency: v.maybe(b, 'currency', (x) => v.oneOf(x, CURRENCIES, 'Currency')),
    budget: v.maybe(b, 'budget', (x) => (x == null ? null : v.amount(x, 'Budget'))),
    status,
  };
  if (fields.currency !== undefined && fields.currency !== actor.currency) {
    const n = await db.query('SELECT 1 FROM expenses WHERE trip_id = $1 LIMIT 1', [actor.tripId]);
    if (n.length) throw new HttpError(409, 'Currency cannot change once expenses exist');
  }
  const set = setClause(fields, 2);
  if (!set.sql) throw v.badRequest('Nothing to update');
  const closedAt = status === 'closed' ? ', closed_at = now()' : status === 'active' ? ', closed_at = NULL' : '';
  const who = await memberName(db, actor.memberId);
  const msg = status === 'closed' ? `${who} closed the trip` : status === 'active' ? `${who} reopened the trip` : `${who} updated trip details`;
  // The trips_dates_check constraint rejects end < start atomically.
  await db.tx([
    { text: `UPDATE trips SET ${set.sql}${closedAt}, version = version + 1 WHERE id = $1`, params: [actor.tripId, ...set.params] },
    log(actor.tripId, actor.memberId, msg),
  ]);
  return { status: 200, body: { ok: true } };
}

export async function deleteTrip(db: Db, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  await db.query('DELETE FROM trips WHERE id = $1', [actor.tripId]);
  return { status: 200, body: { ok: true } };
}

export async function rotateCode(db: Db, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  const code = newJoinCode();
  await db.tx([
    { text: 'UPDATE trips SET join_code = $2 WHERE id = $1', params: [actor.tripId, code] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, 'The invite code was changed'),
  ]);
  return { status: 200, body: { joinCode: code } };
}
