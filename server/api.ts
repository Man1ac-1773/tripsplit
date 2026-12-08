// Framework-agnostic JSON API. `handle` is wired to Vercel in api/index.ts and
// to the Vite dev server in vite.config.ts. Route handlers live in server/routes/.

import { getDb, type Db } from './db.js';
import { HttpError } from './validate.js';
import {
  createTrip,
  createDemo,
  joinTrip,
  getTrip,
  updateTrip,
  deleteTrip,
  rotateCode,
} from './routes/trips.js';
import { addMember, updateMember, removeMember, issueLink } from './routes/members.js';
import { addStop, updateStop, deleteStop, stopNearby } from './routes/stops.js';
import { addExpense, updateExpense, deleteExpense } from './routes/expenses.js';
import { addPayment, deletePayment } from './routes/payments.js';
import { type ApiRequest, type ApiResponse, type Actor, authenticate } from './core.js';

export type { ApiRequest, ApiResponse } from './core.js';
export { createTripStatements, LONG_POLL } from './routes/trips.js';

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
