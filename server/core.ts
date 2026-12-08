// Shared request types, helpers, row mappers and auth used by every route module.

import { createHash, randomBytes } from 'node:crypto';
import { customAlphabet } from 'nanoid';
import {
  type Expense,
  type Member,
  type Payment,
  type Role,
  type Stop,
  type Trip,
} from '../shared/types.js';
import { type Db, type Statement } from './db.js';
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

export type Row = Record<string, unknown>;

export interface Actor {
  memberId: string;
  role: Role;
  tripId: string;
  version: number;
  status: Trip['status'];
  currency: string;
}

// ---------------------------------------------------------------- helpers

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const newJoinCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8);

export const iso = (x: unknown): string => (x instanceof Date ? x : new Date(String(x))).toISOString();
export const isoOrNull = (x: unknown): string | null => (x == null ? null : iso(x));

export const LIMITS = { members: 50, stops: 100, expenses: 2000, payments: 500 };

export function bump(tripId: string): Statement {
  return { text: 'UPDATE trips SET version = version + 1 WHERE id = $1', params: [tripId] };
}

export function log(tripId: string, memberId: string | null, text: string): Statement {
  return { text: 'INSERT INTO activity (trip_id, member_id, text) VALUES ($1, $2, $3)', params: [tripId, memberId, text] };
}

/**
 * Wraps an UPDATE/DELETE ... RETURNING <x> AS label so the activity entry is
 * written only if a row was actually changed (one atomic statement).
 */
export function withLog(change: Statement, actor: Pick<Actor, 'tripId' | 'memberId'>, prefix: string): Statement {
  const n = change.params?.length ?? 0;
  return {
    text: `WITH u AS (${change.text})
           INSERT INTO activity (trip_id, member_id, text) SELECT $${n + 1}, $${n + 2}, $${n + 3} || u.label FROM u RETURNING id`,
    params: [...(change.params ?? []), actor.tripId, actor.memberId, prefix],
  };
}

/** Builds "col1 = $n, col2 = $n+1" from defined entries only. */
export function setClause(fields: Record<string, unknown>, startAt: number): { sql: string; params: unknown[] } {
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
export const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, limit: number, windowMs = 60_000): void {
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

export function toTrip(r: Row): Trip {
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

export function toMember(r: Row): Member {
  return {
    id: String(r.id),
    name: String(r.name),
    role: r.role as Role,
    joinedAt: iso(r.joined_at),
    leftAt: isoOrNull(r.left_at),
    hasDevice: Boolean(r.has_device),
  };
}

export function toStop(r: Row): Stop {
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

export function toExpense(r: Row): Expense {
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

export function toPayment(r: Row): Payment {
  return {
    id: String(r.id),
    fromId: String(r.from_id),
    toId: String(r.to_id),
    amount: Number(r.amount),
    paidAt: iso(r.paid_at),
    createdBy: String(r.created_by),
  };
}

export const TRIP_COLS = `id, name, origin, destination, to_char(start_date, 'YYYY-MM-DD') AS start_date,
  to_char(end_date, 'YYYY-MM-DD') AS end_date, currency, status, budget, join_code, version, created_at, closed_at`;
export const MEMBER_COLS = 'id, name, role, joined_at, left_at, token_hash IS NOT NULL AS has_device';

// ---------------------------------------------------------------- auth

export async function authenticate(db: Db, req: ApiRequest, tripId: string): Promise<Actor> {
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

export function requireAdmin(actor: Actor): void {
  if (actor.role !== 'admin') throw new HttpError(403, 'Only a trip admin can do that');
}

export function requireOpen(actor: Actor): void {
  if (actor.status === 'closed') throw new HttpError(409, 'This trip is closed. An admin can reopen it to make changes.');
}

export async function loadMembers(db: Db, tripId: string): Promise<Member[]> {
  const rows = await db.query(`SELECT ${MEMBER_COLS} FROM members WHERE trip_id = $1 ORDER BY joined_at, id`, [tripId]);
  return rows.map(toMember);
}

export async function memberName(db: Db, memberId: string, tripId?: string): Promise<string> {
  const rows = tripId
    ? await db.query('SELECT name FROM members WHERE id = $1 AND trip_id = $2', [memberId, tripId])
    : await db.query('SELECT name FROM members WHERE id = $1', [memberId]);
  return String(rows[0]?.name ?? 'Someone');
}
