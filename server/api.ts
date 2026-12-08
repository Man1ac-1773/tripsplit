// Framework-agnostic JSON API. `handle` is wired to Vercel in api/index.ts and
// to the Vite dev server in vite.config.ts.

import { createHash, randomBytes } from 'node:crypto';
import type { Coords } from '../shared/geo.js';
import { geocode, nearbyPlaces, regionOf } from './geo.js';
import { localFood } from './food.js';
import { customAlphabet, nanoid } from 'nanoid';
import {
  formatAmount,
  isActiveAt,
  splitEqual,
  validateExactShares,
} from '../shared/money.js';
import {
  CATEGORIES,
  CURRENCIES,
  TRAVEL_MODES,
  type Activity,
  type Expense,
  type Member,
  type Payment,
  type Role,
  type Share,
  type Stop,
  type Trip,
  type TripSnapshot,
} from '../shared/types.js';
import { getDb, type Db, type Statement } from './db.js';
import { buildDemo } from './demo.js';
import * as v from './validate.js';
import { HttpError } from './validate.js';

export interface ApiRequest {
  method: string;
  path: string; // e.g. "/trips/abc/expenses"
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: unknown;
  ip?: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

type Row = Record<string, unknown>;

interface Actor {
  memberId: string;
  role: Role;
  tripId: string;
  version: number;
  status: Trip['status'];
  currency: string;
}

// ---------------------------------------------------------------- helpers

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const newJoinCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8);

const iso = (x: unknown): string => (x instanceof Date ? x : new Date(String(x))).toISOString();
const isoOrNull = (x: unknown): string | null => (x == null ? null : iso(x));

const LIMITS = { members: 50, stops: 100, expenses: 2000, payments: 500 };

function bump(tripId: string): Statement {
  return { text: 'UPDATE trips SET version = version + 1 WHERE id = $1', params: [tripId] };
}

function log(tripId: string, memberId: string | null, text: string): Statement {
  return { text: 'INSERT INTO activity (trip_id, member_id, text) VALUES ($1, $2, $3)', params: [tripId, memberId, text] };
}

/**
 * Wraps an UPDATE/DELETE ... RETURNING <x> AS label so the activity entry is
 * written only if a row was actually changed (one atomic statement).
 */
function withLog(change: Statement, actor: Pick<Actor, 'tripId' | 'memberId'>, prefix: string): Statement {
  const n = change.params?.length ?? 0;
  return {
    text: `WITH u AS (${change.text})
           INSERT INTO activity (trip_id, member_id, text) SELECT $${n + 1}, $${n + 2}, $${n + 3} || u.label FROM u RETURNING id`,
    params: [...(change.params ?? []), actor.tripId, actor.memberId, prefix],
  };
}

/** Builds "col1 = $n, col2 = $n+1" from defined entries only. */
function setClause(fields: Record<string, unknown>, startAt: number): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  for (const [col, val] of Object.entries(fields)) {
    if (val === undefined) continue;
    params.push(val);
    parts.push(`${col} = $${startAt + params.length - 1}`);
  }
  return { sql: parts.join(', '), params };
}

// Basic per-instance rate limiting for unauthenticated, write-heavy endpoints.
const buckets = new Map<string, { count: number; reset: number }>();
function rateLimit(key: string, limit: number, windowMs = 60_000): void {
  const now = Date.now();
  if (buckets.size > 10_000) buckets.clear();
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  if (++b.count > limit) throw new HttpError(429, 'Too many requests, please slow down');
}

// ---------------------------------------------------------------- mappers

function toTrip(r: Row): Trip {
  return {
    id: String(r.id),
    name: String(r.name),
    origin: String(r.origin),
    destination: String(r.destination),
    startDate: String(r.start_date),
    endDate: String(r.end_date),
    currency: r.currency as Trip['currency'],
    status: r.status as Trip['status'],
    budget: r.budget == null ? null : Number(r.budget),
    joinCode: String(r.join_code),
    version: Number(r.version),
    createdAt: iso(r.created_at),
    closedAt: isoOrNull(r.closed_at),
  };
}

function toMember(r: Row): Member {
  return {
    id: String(r.id),
    name: String(r.name),
    role: r.role as Role,
    joinedAt: iso(r.joined_at),
    leftAt: isoOrNull(r.left_at),
    hasDevice: Boolean(r.has_device),
  };
}

function toStop(r: Row): Stop {
  return {
    id: String(r.id),
    name: String(r.name),
    position: Number(r.position),
    arriveAt: isoOrNull(r.arrive_at),
    departAt: isoOrNull(r.depart_at),
    notes: String(r.notes ?? ''),
    modeToNext: (r.mode_to_next as Stop['modeToNext']) ?? null,
    lat: r.lat == null ? null : Number(r.lat),
    lng: r.lng == null ? null : Number(r.lng),
    version: Number(r.version),
  };
}

function toExpense(r: Row): Expense {
  const shares = (typeof r.shares === 'string' ? JSON.parse(r.shares) : r.shares) as { m: string; a: number }[];
  return {
    id: String(r.id),
    title: String(r.title),
    amount: Number(r.amount),
    category: r.category as Expense['category'],
    spentAt: iso(r.spent_at),
    paidBy: String(r.paid_by),
    splitType: r.split_type as Expense['splitType'],
    shares: shares.map((s) => ({ memberId: s.m, amount: Number(s.a) })),
    isFixed: Boolean(r.is_fixed),
    createdBy: String(r.created_by),
    createdAt: iso(r.created_at),
    version: Number(r.version),
  };
}

function toPayment(r: Row): Payment {
  return {
    id: String(r.id),
    fromId: String(r.from_id),
    toId: String(r.to_id),
    amount: Number(r.amount),
    paidAt: iso(r.paid_at),
    createdBy: String(r.created_by),
  };
}

const TRIP_COLS = `id, name, origin, destination, to_char(start_date, 'YYYY-MM-DD') AS start_date,
  to_char(end_date, 'YYYY-MM-DD') AS end_date, currency, status, budget, join_code, version, created_at, closed_at`;
const MEMBER_COLS = 'id, name, role, joined_at, left_at, token_hash IS NOT NULL AS has_device';

// ---------------------------------------------------------------- auth

async function authenticate(db: Db, req: ApiRequest, tripId: string): Promise<Actor> {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || token.length > 100) throw new HttpError(401, 'Not signed in to this trip');
  const rows = await db.query(
    `SELECT m.id, m.role, t.version, t.status, t.currency
       FROM members m JOIN trips t ON t.id = m.trip_id
      WHERE m.trip_id = $1 AND m.token_hash = $2`,
    [tripId, hashToken(token)],
  );
  const r = rows[0];
  if (!r) throw new HttpError(403, 'You are not a member of this trip (or your link was replaced)');
  return {
    memberId: String(r.id),
    role: r.role as Role,
    tripId,
    version: Number(r.version),
    status: r.status as Trip['status'],
    currency: String(r.currency),
  };
}

function requireAdmin(actor: Actor): void {
  if (actor.role !== 'admin') throw new HttpError(403, 'Only a trip admin can do that');
}

function requireOpen(actor: Actor): void {
  if (actor.status === 'closed') throw new HttpError(409, 'This trip is closed. An admin can reopen it to make changes.');
}

async function loadMembers(db: Db, tripId: string): Promise<Member[]> {
  const rows = await db.query(`SELECT ${MEMBER_COLS} FROM members WHERE trip_id = $1 ORDER BY joined_at, id`, [tripId]);
  return rows.map(toMember);
}

async function memberName(db: Db, memberId: string, tripId?: string): Promise<string> {
  const rows = tripId
    ? await db.query('SELECT name FROM members WHERE id = $1 AND trip_id = $2', [memberId, tripId])
    : await db.query('SELECT name FROM members WHERE id = $1', [memberId]);
  return String(rows[0]?.name ?? 'Someone');
}

// ---------------------------------------------------------------- trips

interface TripInput {
  name: string;
  origin: string;
  destination: string;
  startDate: string;
  endDate: string;
  currency: string;
  budget: number | null;
}

function tripInput(b: Record<string, unknown>): TripInput {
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
const JOINED_NOW = `(SELECT CASE WHEN now() < start_date::timestamp AT TIME ZONE 'UTC'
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

async function createTrip(db: Db, req: ApiRequest): Promise<ApiResponse> {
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

async function createDemo(db: Db, req: ApiRequest): Promise<ApiResponse> {
  rateLimit(`demo:${req.ip}`, 10);
  // Housekeeping: demo trips are disposable and expire after a day.
  await db.query(`DELETE FROM trips WHERE is_demo AND created_at < now() - interval '1 day'`);
  const token = newToken();
  const demo = buildDemo(new Date(), hashToken(token));
  await db.tx(demo.statements);
  return { status: 201, body: { tripId: demo.tripId, memberId: demo.adminId, token } };
}

async function joinTrip(db: Db, req: ApiRequest): Promise<ApiResponse> {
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
async function waitForChange(db: Db, tripId: string, since: number, waitMs: number): Promise<number> {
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

async function getTrip(db: Db, req: ApiRequest, tripId: string): Promise<ApiResponse> {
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

async function updateTrip(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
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

async function deleteTrip(db: Db, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  await db.query('DELETE FROM trips WHERE id = $1', [actor.tripId]);
  return { status: 200, body: { ok: true } };
}

async function rotateCode(db: Db, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  const code = newJoinCode();
  await db.tx([
    { text: 'UPDATE trips SET join_code = $2 WHERE id = $1', params: [actor.tripId, code] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, 'The invite code was changed'),
  ]);
  return { status: 200, body: { joinCode: code } };
}

// ---------------------------------------------------------------- members

async function addMember(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  requireOpen(actor);
  const b = v.object(req.body);
  const name = v.text(b.name, 'Name', { max: 40 });
  const joinedAt = b.joinedAt == null || b.joinedAt === '' ? null : v.timestamp(b.joinedAt, 'Joined at');
  const members = await loadMembers(db, actor.tripId);
  if (members.length >= LIMITS.members) throw new HttpError(409, 'This trip has reached its member limit');
  if (members.some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `"${name}" is already on this trip`);
  const id = nanoid();
  await db.tx([
    {
      text: `INSERT INTO members (id, trip_id, name, role, joined_at) VALUES ($1, $2, $3, 'member', COALESCE($4::timestamptz, ${JOINED_NOW}))`,
      params: [id, actor.tripId, name, joinedAt],
    },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} added ${name}`),
  ]);
  return { status: 201, body: { memberId: id } };
}

async function updateMember(db: Db, req: ApiRequest, actor: Actor, memberId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const b = v.object(req.body);
  const isSelf = memberId === actor.memberId;
  const isAdmin = actor.role === 'admin';
  const fields = {
    name: v.maybe(b, 'name', (x) => v.text(x, 'Name', { max: 40 })),
    role: v.maybe(b, 'role', (x) => v.oneOf(x, ['admin', 'member'] as const, 'Role')),
    joined_at: v.maybe(b, 'joinedAt', (x) => v.timestamp(x, 'Joined at')),
    left_at: v.maybe(b, 'leftAt', (x) => v.nullableTimestamp(x, 'Left at')),
  };
  // Members may rename themselves or mark themselves as having left; everything else is admin-only.
  const selfAllowed = fields.role === undefined && fields.joined_at === undefined;
  if (!isAdmin && !(isSelf && selfAllowed)) throw new HttpError(403, 'Only a trip admin can change other members');
  const members = await loadMembers(db, actor.tripId);
  const target = members.find((m) => m.id === memberId);
  if (!target) throw new HttpError(404, 'Member not found');
  if (fields.name && members.some((m) => m.id !== memberId && m.name.toLowerCase() === fields.name!.toLowerCase())) {
    throw new HttpError(409, `"${fields.name}" is already on this trip`);
  }
  const joined = fields.joined_at ?? target.joinedAt;
  const left = fields.left_at === undefined ? target.leftAt : fields.left_at;
  if (left && Date.parse(left) <= Date.parse(joined)) throw v.badRequest('Leave time must be after join time');
  const admins = members.filter((m) => m.role === 'admin' && !m.leftAt);
  const losesAdmin = target.role === 'admin' && (fields.role === 'member' || (fields.left_at && !target.leftAt));
  if (losesAdmin && admins.length <= 1) throw new HttpError(409, 'A trip needs at least one active admin. Make someone else admin first.');
  const set = setClause(fields, 3);
  if (!set.sql) throw v.badRequest('Nothing to update');
  const who = await memberName(db, actor.memberId);
  const msg =
    fields.left_at !== undefined
      ? fields.left_at
        ? `${who} marked ${target.name} as left`
        : `${who} marked ${target.name} as back on the trip`
      : fields.role
        ? `${who} made ${target.name} ${fields.role === 'admin' ? 'an admin' : 'a member'}`
        : `${who} updated ${target.name}`;
  await db.tx([
    { text: `UPDATE members SET ${set.sql} WHERE id = $1 AND trip_id = $2`, params: [memberId, actor.tripId, ...set.params] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, msg),
  ]);
  return { status: 200, body: { ok: true } };
}

async function removeMember(db: Db, actor: Actor, memberId: string): Promise<ApiResponse> {
  requireAdmin(actor);
  if (memberId === actor.memberId) throw new HttpError(409, 'You cannot remove yourself');
  const target = await db.query('SELECT name FROM members WHERE id = $1 AND trip_id = $2', [memberId, actor.tripId]);
  if (!target[0]) throw new HttpError(404, 'Member not found');
  const used = await db.query(
    `SELECT 1 FROM expenses WHERE trip_id = $1 AND (paid_by = $2 OR shares @> jsonb_build_array(jsonb_build_object('m', $2::text)))
     UNION ALL SELECT 1 FROM payments WHERE trip_id = $1 AND (from_id = $2 OR to_id = $2) LIMIT 1`,
    [actor.tripId, memberId],
  );
  if (used.length) throw new HttpError(409, 'This person is part of expenses. Mark them as left instead of removing them.');
  const name = String(target[0].name);
  const [rows] = await db.tx([
    { text: 'DELETE FROM members WHERE id = $1 AND trip_id = $2 RETURNING id', params: [memberId, actor.tripId] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} removed ${name}`),
  ]);
  if (!rows.length) throw new HttpError(404, 'Member not found');
  return { status: 200, body: { ok: true } };
}

/** Issue a fresh personal login link for a member (replaces any previous one). */
async function issueLink(db: Db, actor: Actor, memberId: string): Promise<ApiResponse> {
  if (memberId !== actor.memberId) requireAdmin(actor);
  const target = await db.query('SELECT 1 FROM members WHERE id = $1 AND trip_id = $2', [memberId, actor.tripId]);
  if (!target[0]) throw new HttpError(404, 'Member not found');
  const token = newToken();
  const [rows] = await db.tx([
    { text: 'UPDATE members SET token_hash = $3 WHERE id = $1 AND trip_id = $2 RETURNING id', params: [memberId, actor.tripId, hashToken(token)] },
    bump(actor.tripId),
  ]);
  if (!rows.length) throw new HttpError(404, 'Member not found');
  return { status: 200, body: { token } };
}

// ---------------------------------------------------------------- stops

function stopFields(b: Record<string, unknown>) {
  return {
    name: v.maybe(b, 'name', (x) => v.text(x, 'Stop name', { max: 80 })),
    position: v.maybe(b, 'position', (x) => v.finite(x, 'Position')),
    arrive_at: v.maybe(b, 'arriveAt', (x) => v.nullableTimestamp(x, 'Arrival')),
    depart_at: v.maybe(b, 'departAt', (x) => v.nullableTimestamp(x, 'Departure')),
    notes: v.maybe(b, 'notes', (x) => v.optionalText(x, 'Notes', 1000)),
    mode_to_next: v.maybe(b, 'modeToNext', (x) => (x == null || x === '' ? null : v.oneOf(x, TRAVEL_MODES, 'Travel mode'))),
  };
}

function checkStopTimes(arrive: string | null | undefined, depart: string | null | undefined): void {
  if (arrive && depart && Date.parse(depart) < Date.parse(arrive)) throw v.badRequest('Departure must be after arrival');
}

async function addStop(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  requireOpen(actor);
  rateLimit(`stop:${req.ip}`, 60);
  const f = stopFields(v.object(req.body));
  if (f.name === undefined || f.position === undefined) throw v.badRequest('Stop name and position are required');
  checkStopTimes(f.arrive_at, f.depart_at);
  const count = await db.query('SELECT count(*)::int AS n FROM stops WHERE trip_id = $1', [actor.tripId]);
  if (Number(count[0]?.n) >= LIMITS.stops) throw new HttpError(409, 'This route has reached its stop limit');
  const id = nanoid();
  const at = await geocode(f.name, await nearestPin(db, actor.tripId, f.position));
  await db.tx([
    {
      text: `INSERT INTO stops (id, trip_id, name, position, arrive_at, depart_at, notes, mode_to_next, lat, lng)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      params: [id, actor.tripId, f.name, f.position, f.arrive_at ?? null, f.depart_at ?? null, f.notes ?? '', f.mode_to_next ?? null, at?.lat ?? null, at?.lng ?? null],
    },
    renumberStops(actor.tripId),
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} added stop ${f.name}`),
  ]);
  return { status: 201, body: { stopId: id } };
}

async function updateStop(db: Db, req: ApiRequest, actor: Actor, stopId: string): Promise<ApiResponse> {
  requireOpen(actor);
  rateLimit(`stop:${req.ip}`, 60);
  const b = v.object(req.body);
  const version = v.integer(b.version, 'Version', 1, 1e9);
  const f = stopFields(b);
  checkStopTimes(f.arrive_at, f.depart_at);
  // A renamed stop is looked up again; an unknown place clears the old pin.
  const at = f.name === undefined ? undefined : await geocode(f.name, await nearestPin(db, actor.tripId, f.position, stopId));
  const set = setClause({ ...f, lat: at === undefined ? undefined : (at?.lat ?? null), lng: at === undefined ? undefined : (at?.lng ?? null) }, 4);
  if (!set.sql) throw v.badRequest('Nothing to update');
  const what = f.mode_to_next !== undefined ? 'the travel mode from' : f.position !== undefined ? 'the route order for' : 'stop';
  const [rows] = await db.tx([
    withLog(
      {
        text: `UPDATE stops SET ${set.sql}, version = version + 1
                WHERE id = $1 AND trip_id = $2 AND version = $3 RETURNING name AS label`,
        params: [stopId, actor.tripId, version, ...set.params],
      },
      actor,
      `${await memberName(db, actor.memberId)} changed ${what} `,
    ),
    renumberStops(actor.tripId),
    bump(actor.tripId),
  ]);
  if (!rows.length) {
    const exists = await db.query('SELECT 1 FROM stops WHERE id = $1 AND trip_id = $2', [stopId, actor.tripId]);
    if (!exists.length) throw new HttpError(404, 'This stop was removed by someone else');
    throw new HttpError(409, 'Someone else just edited this stop. Your view has been refreshed; please try again.');
  }
  return { status: 200, body: { ok: true } };
}

/**
 * Stops use fractional positions so one can be inserted between two others
 * without touching the rest. If two people insert at the same spot at once
 * (equal positions) or the gaps get too small for floating point, renumber
 * the whole route 1..n in its current order so later inserts land correctly.
 */
function renumberStops(tripId: string): Statement {
  return {
    text: `UPDATE stops s SET position = r.rn
             FROM (SELECT id, row_number() OVER (ORDER BY position, created_at, id)::float8 AS rn FROM stops WHERE trip_id = $1) r
            WHERE s.id = r.id AND s.trip_id = $1
              AND EXISTS (SELECT 1 FROM (SELECT position - lag(position) OVER (ORDER BY position) AS gap FROM stops WHERE trip_id = $1) g
                           WHERE g.gap < 1e-6)`,
    params: [tripId],
  };
}

/** Coordinates of the located stop closest in route order, used to disambiguate place names. */
async function nearestPin(db: Db, tripId: string, position: number | undefined, exclude = ''): Promise<Coords | null> {
  const rows = await db.query(
    `SELECT lat, lng FROM stops WHERE trip_id = $1 AND id <> $2 AND lat IS NOT NULL
      ORDER BY abs(position - COALESCE($3::float8, (SELECT position FROM stops WHERE id = $2), 0)) LIMIT 1`,
    [tripId, exclude, position ?? null],
  );
  return rows.length ? { lat: Number(rows[0].lat), lng: Number(rows[0].lng) } : null;
}

/** Notable places within 10 km of a stop, for "what to see" suggestions. */
async function stopNearby(db: Db, actor: Actor, stopId: string): Promise<ApiResponse> {
  const rows = await db.query('SELECT name, lat, lng FROM stops WHERE id = $1 AND trip_id = $2', [stopId, actor.tripId]);
  if (!rows.length) throw new HttpError(404, 'Stop not found');
  const { name, lat, lng } = rows[0];
  if (lat == null || lng == null) return { status: 200, body: { places: [], food: null, located: false } };
  rateLimit(`nearby:${actor.tripId}`, 60);
  const at = { lat: Number(lat), lng: Number(lng) };
  const [places, region] = await Promise.all([nearbyPlaces(at, String(name)), regionOf(at)]);
  const food = region && localFood(region.subdivision, region.country);
  if (places === null && !food) throw new HttpError(503, 'Suggestions are unavailable right now. Please try again in a moment.');
  return { status: 200, body: { places, food: food ?? null, located: true } };
}

async function deleteStop(db: Db, actor: Actor, stopId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const [rows] = await db.tx([
    withLog(
      { text: 'DELETE FROM stops WHERE id = $1 AND trip_id = $2 RETURNING name AS label', params: [stopId, actor.tripId] },
      actor,
      `${await memberName(db, actor.memberId)} removed stop `,
    ),
    bump(actor.tripId),
  ]);
  if (!rows.length) throw new HttpError(404, 'This stop was already removed');
  return { status: 200, body: { ok: true } };
}

// ---------------------------------------------------------------- expenses

interface ExpenseInput {
  title: string;
  amount: number;
  category: string;
  spentAt: string;
  paidBy: string;
  splitType: 'equal' | 'exact';
  shares: Share[];
  isFixed: boolean;
}

/**
 * Validates an expense and computes its shares. Enforces the late-joiner /
 * early-leaver rule: only an admin may charge someone who was not on the trip
 * at the expense's date and time.
 */
export function parseExpense(body: unknown, members: Member[], actorRole: Role): ExpenseInput {
  const b = v.object(body);
  const title = v.text(b.title, 'Title', { max: 80 });
  const amount = v.amount(b.amount);
  const category = v.oneOf(b.category, CATEGORIES, 'Category');
  const spentAt = v.timestamp(b.spentAt, 'Date');
  const paidBy = v.id(b.paidBy, 'Paid by');
  const splitType = v.oneOf(b.splitType, ['equal', 'exact'] as const, 'Split type');
  const isFixed = b.isFixed === undefined ? false : v.bool(b.isFixed, 'Fixed cost');
  const byId = new Map(members.map((m) => [m.id, m]));
  if (!byId.has(paidBy)) throw v.badRequest('The payer is not on this trip');

  let shares: Share[];
  if (splitType === 'equal') {
    const chosen = new Set(v.ids(b.participants, 'Participants'));
    for (const id of chosen) if (!byId.has(id)) throw v.badRequest('A selected person is not on this trip');
    if (chosen.size === 0) throw v.badRequest('Pick at least one person to split this expense with');
    // Stable order (join order) so rounding remainders are assigned deterministically.
    shares = splitEqual(amount, members.filter((m) => chosen.has(m.id)).map((m) => m.id));
  } else {
    if (!Array.isArray(b.shares) || b.shares.length > LIMITS.members) throw v.badRequest('Shares must be a list');
    shares = b.shares
      .map((s) => {
        const o = v.object(s);
        return { memberId: v.id(o.memberId, 'Member'), amount: v.integer(o.amount, 'Share', 0, v.MAX_AMOUNT) };
      })
      .filter((s) => s.amount > 0);
    for (const s of shares) if (!byId.has(s.memberId)) throw v.badRequest('A selected person is not on this trip');
    const err = validateExactShares(amount, shares);
    if (err) throw v.badRequest(err);
  }

  if (actorRole !== 'admin') {
    const outside = shares.map((s) => byId.get(s.memberId)!).filter((m) => !isActiveAt(m, spentAt));
    if (outside.length) {
      throw new HttpError(
        403,
        `${outside.map((m) => m.name).join(', ')} ${outside.length === 1 ? 'was' : 'were'} not on the trip at that time. Only an admin can include them.`,
      );
    }
  }
  return { title, amount, category, spentAt, paidBy, splitType, shares, isFixed };
}

const sharesJson = (shares: Share[]) => JSON.stringify(shares.map((s) => ({ m: s.memberId, a: s.amount })));

async function addExpense(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  requireOpen(actor);
  const members = await loadMembers(db, actor.tripId);
  const e = parseExpense(req.body, members, actor.role);
  const count = await db.query('SELECT count(*)::int AS n FROM expenses WHERE trip_id = $1', [actor.tripId]);
  if (Number(count[0]?.n) >= LIMITS.expenses) throw new HttpError(409, 'This trip has reached its expense limit');
  const id = nanoid();
  const who = members.find((m) => m.id === actor.memberId)?.name ?? 'Someone';
  await db.tx([
    {
      text: `INSERT INTO expenses (id, trip_id, title, amount, category, spent_at, paid_by, split_type, shares, is_fixed, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
      params: [id, actor.tripId, e.title, e.amount, e.category, e.spentAt, e.paidBy, e.splitType, sharesJson(e.shares), e.isFixed, actor.memberId],
    },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${who} added "${e.title}" (${formatAmount(e.amount, actor.currency)})`),
  ]);
  return { status: 201, body: { expenseId: id } };
}

async function canEditExpense(db: Db, actor: Actor, expenseId: string): Promise<Row> {
  const rows = await db.query('SELECT title, created_by, paid_by, version FROM expenses WHERE id = $1 AND trip_id = $2', [expenseId, actor.tripId]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'This expense was deleted by someone else');
  if (actor.role !== 'admin' && r.created_by !== actor.memberId && r.paid_by !== actor.memberId) {
    throw new HttpError(403, 'Only the person who added or paid this expense, or an admin, can change it');
  }
  return r;
}

async function updateExpense(db: Db, req: ApiRequest, actor: Actor, expenseId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const version = v.integer(v.object(req.body).version, 'Version', 1, 1e9);
  await canEditExpense(db, actor, expenseId);
  const members = await loadMembers(db, actor.tripId);
  const e = parseExpense(req.body, members, actor.role);
  const who = members.find((m) => m.id === actor.memberId)?.name ?? 'Someone';
  const [rows] = await db.tx([
    withLog(
      {
        text: `UPDATE expenses SET title = $4, amount = $5, category = $6, spent_at = $7, paid_by = $8, split_type = $9,
                 shares = $10::jsonb, is_fixed = $11, version = version + 1
               WHERE id = $1 AND trip_id = $2 AND version = $3 RETURNING title AS label`,
        params: [expenseId, actor.tripId, version, e.title, e.amount, e.category, e.spentAt, e.paidBy, e.splitType, sharesJson(e.shares), e.isFixed],
      },
      actor,
      `${who} edited `,
    ),
    bump(actor.tripId),
  ]);
  if (!rows.length) throw new HttpError(409, 'Someone else just edited this expense. Your view has been refreshed; please review and try again.');
  return { status: 200, body: { ok: true } };
}

async function deleteExpense(db: Db, actor: Actor, expenseId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const r = await canEditExpense(db, actor, expenseId);
  await db.tx([
    { text: 'DELETE FROM expenses WHERE id = $1 AND trip_id = $2', params: [expenseId, actor.tripId] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} deleted "${String(r.title)}"`),
  ]);
  return { status: 200, body: { ok: true } };
}

// ---------------------------------------------------------------- payments

async function addPayment(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  const b = v.object(req.body);
  const fromId = v.id(b.fromId, 'From');
  const toId = v.id(b.toId, 'To');
  const amt = v.amount(b.amount);
  if (fromId === toId) throw v.badRequest('Choose two different people');
  if (actor.role !== 'admin' && actor.memberId !== fromId && actor.memberId !== toId) {
    throw new HttpError(403, 'You can only record payments you made or received');
  }
  const members = await loadMembers(db, actor.tripId);
  const from = members.find((m) => m.id === fromId);
  const to = members.find((m) => m.id === toId);
  if (!from || !to) throw v.badRequest('Both people must be on this trip');
  const count = await db.query('SELECT count(*)::int AS n FROM payments WHERE trip_id = $1', [actor.tripId]);
  if (Number(count[0]?.n) >= LIMITS.payments) throw new HttpError(409, 'This trip has reached its payment limit');
  const id = nanoid();
  await db.tx([
    {
      text: 'INSERT INTO payments (id, trip_id, from_id, to_id, amount, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
      params: [id, actor.tripId, fromId, toId, amt, actor.memberId],
    },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${from.name} paid ${to.name} ${formatAmount(amt, actor.currency)}`),
  ]);
  return { status: 201, body: { paymentId: id } };
}

async function deletePayment(db: Db, actor: Actor, paymentId: string): Promise<ApiResponse> {
  const rows = await db.query('SELECT from_id, to_id FROM payments WHERE id = $1 AND trip_id = $2', [paymentId, actor.tripId]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'Payment not found');
  if (actor.role !== 'admin' && actor.memberId !== r.from_id && actor.memberId !== r.to_id) {
    throw new HttpError(403, 'Only people involved in this payment, or an admin, can undo it');
  }
  await db.tx([
    { text: 'DELETE FROM payments WHERE id = $1', params: [paymentId] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} undid a recorded payment`),
  ]);
  return { status: 200, body: { ok: true } };
}

// ---------------------------------------------------------------- router

type Handler = (db: Db, req: ApiRequest, actor: Actor, id: string) => Promise<ApiResponse>;

// Routes under /trips/:tripId that require a signed-in member.
const tripRoutes: { method: string; pattern: RegExp; handler: Handler }[] = [
  { method: 'PATCH', pattern: /^$/, handler: (db, req, a) => updateTrip(db, req, a) },
  { method: 'DELETE', pattern: /^$/, handler: (db, _r, a) => deleteTrip(db, a) },
  { method: 'POST', pattern: /^\/rotate-code$/, handler: (db, _r, a) => rotateCode(db, a) },
  { method: 'POST', pattern: /^\/members$/, handler: (db, req, a) => addMember(db, req, a) },
  { method: 'PATCH', pattern: /^\/members\/([\w-]+)$/, handler: updateMember },
  { method: 'DELETE', pattern: /^\/members\/([\w-]+)$/, handler: (db, _r, a, id) => removeMember(db, a, id) },
  { method: 'POST', pattern: /^\/members\/([\w-]+)\/link$/, handler: (db, _r, a, id) => issueLink(db, a, id) },
  { method: 'POST', pattern: /^\/stops$/, handler: (db, req, a) => addStop(db, req, a) },
  { method: 'PATCH', pattern: /^\/stops\/([\w-]+)$/, handler: updateStop },
  { method: 'DELETE', pattern: /^\/stops\/([\w-]+)$/, handler: (db, _r, a, id) => deleteStop(db, a, id) },
  { method: 'GET', pattern: /^\/stops\/([\w-]+)\/nearby$/, handler: (db, _r, a, id) => stopNearby(db, a, id) },
  { method: 'POST', pattern: /^\/expenses$/, handler: (db, req, a) => addExpense(db, req, a) },
  { method: 'PATCH', pattern: /^\/expenses\/([\w-]+)$/, handler: updateExpense },
  { method: 'DELETE', pattern: /^\/expenses\/([\w-]+)$/, handler: (db, _r, a, id) => deleteExpense(db, a, id) },
  { method: 'POST', pattern: /^\/payments$/, handler: (db, req, a) => addPayment(db, req, a) },
  { method: 'DELETE', pattern: /^\/payments\/([\w-]+)$/, handler: (db, _r, a, id) => deletePayment(db, a, id) },
];

async function route(db: Db, req: ApiRequest): Promise<ApiResponse> {
  const path = req.path.replace(/\/+$/, '');
  if (req.method === 'POST' && path === '/trips') return createTrip(db, req);
  if (req.method === 'POST' && path === '/demo') return createDemo(db, req);
  if (req.method === 'POST' && path === '/join') return joinTrip(db, req);
  if (req.method === 'GET' && path === '/health') return { status: 200, body: { ok: true } };

  const m = /^\/trips\/([\w-]{1,40})(\/.*)?$/.exec(path);
  if (m) {
    const [, tripId, rest = ''] = m;
    if (req.method === 'GET' && rest === '') return getTrip(db, req, tripId);
    for (const r of tripRoutes) {
      if (r.method !== req.method) continue;
      const match = r.pattern.exec(rest);
      if (!match) continue;
      const actor = await authenticate(db, req, tripId);
      return r.handler(db, req, actor, match[1] ?? '');
    }
  }
  throw new HttpError(404, 'Not found');
}

const CONSTRAINT_MESSAGES: Record<string, string> = {
  trips_dates_check: 'End date must be on or after the start date',
  stops_times_check: 'Departure must be after arrival',
};

export async function handle(req: ApiRequest): Promise<ApiResponse> {
  try {
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' && req.body !== undefined && req.body !== null) {
      throw new HttpError(415, 'Requests must be JSON');
    }
    const db = await getDb();
    return await route(db, req);
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, body: { error: err.message } };
    const code = (err as { code?: unknown }).code;
    if (code === '23514') {
      const constraint = String((err as { constraint?: unknown }).constraint ?? '');
      const message = CONSTRAINT_MESSAGES[constraint] ?? 'Some values are invalid';
      return { status: 400, body: { error: message } };
    }
    console.error(err);
    return { status: 500, body: { error: 'Something went wrong on our side. Please try again.' } };
  }
}
