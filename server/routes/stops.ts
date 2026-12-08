// Route routes: stops, ordering, travel modes, geocoding and nearby places.

import type { Coords } from '../../shared/geo.js';
import { geocode, nearbyPlaces, regionOf } from '../geo.js';
import { localFood } from '../food.js';
import { nanoid } from 'nanoid';
import { TRAVEL_MODES } from '../../shared/types.js';
import { type Db, type Statement } from '../db.js';
import * as v from '../validate.js';
import { HttpError } from '../validate.js';
import {
  type ApiRequest,
  type ApiResponse,
  type Actor,
  LIMITS,
  bump,
  log,
  withLog,
  setClause,
  rateLimit,
  requireOpen,
  memberName,
} from '../core.js';

// ---------------------------------------------------------------- stops

export function stopFields(b: Record<string, unknown>) {
  return {
    name: v.maybe(b, 'name', (x) => v.text(x, 'Stop name', { max: 80 })),
    position: v.maybe(b, 'position', (x) => v.finite(x, 'Position')),
    arrive_at: v.maybe(b, 'arriveAt', (x) => v.nullableTimestamp(x, 'Arrival')),
    depart_at: v.maybe(b, 'departAt', (x) => v.nullableTimestamp(x, 'Departure')),
    notes: v.maybe(b, 'notes', (x) => v.optionalText(x, 'Notes', 1000)),
    mode_to_next: v.maybe(b, 'modeToNext', (x) => (x == null || x === '' ? null : v.oneOf(x, TRAVEL_MODES, 'Travel mode'))),
  };
}

export function checkStopTimes(arrive: string | null | undefined, depart: string | null | undefined): void {
  if (arrive && depart && Date.parse(depart) < Date.parse(arrive)) throw v.badRequest('Departure must be after arrival');
}

export async function addStop(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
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

export async function updateStop(db: Db, req: ApiRequest, actor: Actor, stopId: string): Promise<ApiResponse> {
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
export function renumberStops(tripId: string): Statement {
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
export async function nearestPin(db: Db, tripId: string, position: number | undefined, exclude = ''): Promise<Coords | null> {
  const rows = await db.query(
    `SELECT lat, lng FROM stops WHERE trip_id = $1 AND id <> $2 AND lat IS NOT NULL
      ORDER BY abs(position - COALESCE($3::float8, (SELECT position FROM stops WHERE id = $2), 0)) LIMIT 1`,
    [tripId, exclude, position ?? null],
  );
  return rows.length ? { lat: Number(rows[0].lat), lng: Number(rows[0].lng) } : null;
}

/** Notable places within 10 km of a stop, for "what to see" suggestions. */
export async function stopNearby(db: Db, actor: Actor, stopId: string): Promise<ApiResponse> {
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

export async function deleteStop(db: Db, actor: Actor, stopId: string): Promise<ApiResponse> {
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
