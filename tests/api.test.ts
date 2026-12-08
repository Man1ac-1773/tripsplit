// End-to-end API tests against an in-process Postgres (PGlite).
import { beforeAll, describe, expect, it } from 'vitest';
import { handle, type ApiRequest } from '../server/api.js';
import { setDb } from '../server/db.js';
import { pgliteDb } from '../server/pglite.js';
import { computeBalances, settle } from '../shared/money.js';
import type { TripSnapshot } from '../shared/types.js';

let ipCounter = 0;
async function call(method: string, path: string, body?: unknown, token?: string, query: Record<string, string> = {}) {
  const req: ApiRequest = {
    method,
    path,
    query,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body,
    ip: `10.0.0.${ipCounter++ % 250}`,
  };
  return handle(req);
}
const ok = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await call(method, path, body, token);
  if (res.status >= 300) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, unknown>;
};
const snapshot = async (tripId: string, token: string) => (await ok('GET', `/trips/${tripId}`, undefined, token)) as unknown as TripSnapshot;

const tripBody = {
  name: 'Rajasthan Trip',
  origin: 'Delhi',
  destination: 'Udaipur',
  startDate: '2026-12-01',
  endDate: '2026-12-06',
  currency: 'INR',
  adminName: 'Aman',
};

beforeAll(async () => {
  setDb(await pgliteDb());
});

describe('trip lifecycle', () => {
  let tripId: string;
  let admin: string;
  let riya: string;
  let riyaId: string;
  let adminId: string;

  it('creates a trip with origin and destination stops', async () => {
    const r = await ok('POST', '/trips', tripBody);
    tripId = String(r.tripId);
    admin = String(r.token);
    adminId = String(r.memberId);
    const s = await snapshot(tripId, admin);
    expect(s.trip.name).toBe('Rajasthan Trip');
    expect(s.stops.map((x) => x.name)).toEqual(['Delhi', 'Udaipur']);
    expect(s.me.role).toBe('admin');
    expect(s.trip.joinCode).toMatch(/^[A-Z2-9]{8}$/);
  });

  it('rejects invalid trips', async () => {
    expect((await call('POST', '/trips', { ...tripBody, endDate: '2026-11-01' })).status).toBe(400);
    expect((await call('POST', '/trips', { ...tripBody, name: '' })).status).toBe(400);
    expect((await call('POST', '/trips', { ...tripBody, currency: 'XYZ' })).status).toBe(400);
    expect((await call('POST', '/trips', 'not json')).status).toBe(400);
  });

  it('lets members join by code and blocks duplicate names', async () => {
    const s = await snapshot(tripId, admin);
    const r = await ok('POST', '/join', { code: s.trip.joinCode.toLowerCase(), name: 'Riya' });
    riya = String(r.token);
    riyaId = String(r.memberId);
    expect((await call('POST', '/join', { code: s.trip.joinCode, name: 'riya' })).status).toBe(409);
    expect((await call('POST', '/join', { code: 'NOPE1234', name: 'X' })).status).toBe(404);
  });

  it('requires a valid token and enforces trip isolation', async () => {
    expect((await call('GET', `/trips/${tripId}`)).status).toBe(401);
    expect((await call('GET', `/trips/${tripId}`, undefined, 'forged-token')).status).toBe(403);
    const other = await ok('POST', '/trips', { ...tripBody, adminName: 'Zed' });
    expect((await call('GET', `/trips/${tripId}`, undefined, String(other.token))).status).toBe(403);
  });

  it('returns unchanged when the version matches (cheap polling)', async () => {
    const s = await snapshot(tripId, admin);
    const r = await call('GET', `/trips/${tripId}`, undefined, admin, { v: String(s.trip.version) });
    expect(r.body).toEqual({ unchanged: true, version: s.trip.version });
  });

  it('only admins can change trip settings', async () => {
    expect((await call('PATCH', `/trips/${tripId}`, { name: 'Hacked' }, riya)).status).toBe(403);
    await ok('PATCH', `/trips/${tripId}`, { budget: 5_000_000 }, admin);
    expect((await call('PATCH', `/trips/${tripId}`, { endDate: '2026-11-01' }, admin)).status).toBe(400);
  });

  it('edits the route with optimistic concurrency', async () => {
    const s = await snapshot(tripId, admin);
    await ok('POST', `/trips/${tripId}/stops`, { name: 'Jaipur', position: 1.5 }, riya);
    const jaipur = (await snapshot(tripId, admin)).stops.find((x) => x.name === 'Jaipur')!;
    expect((await snapshot(tripId, admin)).stops.map((x) => x.name)).toEqual(['Delhi', 'Jaipur', 'Udaipur']);
    await ok('PATCH', `/trips/${tripId}/stops/${jaipur.id}`, { version: jaipur.version, modeToNext: 'car' }, admin);
    const stale = await call('PATCH', `/trips/${tripId}/stops/${jaipur.id}`, { version: jaipur.version, notes: 'x' }, riya);
    expect(stale.status).toBe(409);
    const bad = await call(
      'PATCH',
      `/trips/${tripId}/stops/${jaipur.id}`,
      { version: jaipur.version + 1, arriveAt: '2026-12-02T10:00:00Z', departAt: '2026-12-01T10:00:00Z' },
      admin,
    );
    expect(bad.status).toBe(400);
    void s;
  });

  it('splits expenses, enforces the late-joiner rule and settles', async () => {
    // Karan joins on day 4 (admin adds him with a join time).
    const k = await ok('POST', `/trips/${tripId}/members`, { name: 'Karan', joinedAt: '2026-12-04T04:30:00Z' }, admin);
    const karanId = String(k.memberId);
    // Backdate the other members so they were on the trip from day 1.
    for (const id of [adminId, riyaId]) await ok('PATCH', `/trips/${tripId}/members/${id}`, { joinedAt: '2026-11-30T00:00:00Z' }, admin);

    const day2 = '2026-12-02T14:00:00Z';
    // A non-admin cannot charge Karan for a day-2 expense.
    const blocked = await call(
      'POST',
      `/trips/${tripId}/expenses`,
      { title: 'Hotel', amount: 900000, category: 'stay', spentAt: day2, paidBy: riyaId, splitType: 'equal', participants: [adminId, riyaId, karanId] },
      riya,
    );
    expect(blocked.status).toBe(403);
    expect(JSON.stringify(blocked.body)).toContain('Karan');
    await ok(
      'POST',
      `/trips/${tripId}/expenses`,
      { title: 'Hotel', amount: 1000, category: 'stay', spentAt: day2, paidBy: riyaId, splitType: 'equal', participants: [adminId, riyaId], isFixed: true },
      riya,
    );
    // An admin may override and include Karan.
    await ok(
      'POST',
      `/trips/${tripId}/expenses`,
      { title: 'Shared tickets', amount: 300, category: 'transport', spentAt: day2, paidBy: adminId, splitType: 'equal', participants: [adminId, riyaId, karanId] },
      admin,
    );
    // Exact split must add up.
    const bad = await call(
      'POST',
      `/trips/${tripId}/expenses`,
      { title: 'Lunch', amount: 1000, category: 'food', spentAt: '2026-12-05T08:00:00Z', paidBy: karanId, splitType: 'exact', shares: [{ memberId: karanId, amount: 999 }] },
      admin,
    );
    expect(bad.status).toBe(400);
    await ok(
      'POST',
      `/trips/${tripId}/expenses`,
      {
        title: 'Lunch',
        amount: 1000,
        category: 'food',
        spentAt: '2026-12-05T08:00:00Z',
        paidBy: karanId,
        splitType: 'exact',
        shares: [
          { memberId: karanId, amount: 400 },
          { memberId: riyaId, amount: 600 },
        ],
      },
      admin,
    );

    const s = await snapshot(tripId, admin);
    const hotel = s.expenses.find((e) => e.title === 'Hotel')!;
    expect(hotel.shares.map((x) => x.amount)).toEqual([500, 500]);
    expect(hotel.isFixed).toBe(true);
    const balances = computeBalances(s.members.map((m) => m.id), s.expenses, s.payments);
    expect(balances.reduce((a, b) => a + b.net, 0)).toBe(0);
    const plan = settle(balances);
    for (const t of plan) await ok('POST', `/trips/${tripId}/payments`, { fromId: t.from, toId: t.to, amount: t.amount }, admin);
    const after = await snapshot(tripId, admin);
    expect(computeBalances(after.members.map((m) => m.id), after.expenses, after.payments).every((b) => b.net === 0)).toBe(true);
  });

  it('restricts who may edit or delete an expense and detects conflicts', async () => {
    const s = await snapshot(tripId, admin);
    const tickets = s.expenses.find((e) => e.title === 'Shared tickets')!;
    expect((await call('DELETE', `/trips/${tripId}/expenses/${tickets.id}`, undefined, riya)).status).toBe(403);
    const body = { title: 'Train tickets', amount: 300, category: 'transport', spentAt: tickets.spentAt, paidBy: adminId, splitType: 'equal', participants: [adminId, riyaId] };
    await ok('PATCH', `/trips/${tripId}/expenses/${tickets.id}`, { ...body, version: tickets.version }, admin);
    expect((await call('PATCH', `/trips/${tripId}/expenses/${tickets.id}`, { ...body, version: tickets.version }, admin)).status).toBe(409);
  });

  it('protects members that are referenced by expenses and the last admin', async () => {
    expect((await call('DELETE', `/trips/${tripId}/members/${riyaId}`, undefined, admin)).status).toBe(409);
    expect((await call('PATCH', `/trips/${tripId}/members/${adminId}`, { role: 'member' }, admin)).status).toBe(409);
    expect((await call('PATCH', `/trips/${tripId}/members/${adminId}`, { name: 'Boss' }, riya)).status).toBe(403);
    await ok('PATCH', `/trips/${tripId}/members/${riyaId}`, { leftAt: '2026-12-05T20:00:00Z' }, riya);
  });

  it('locks a closed trip and allows reopening', async () => {
    await ok('PATCH', `/trips/${tripId}`, { status: 'closed' }, admin);
    const r = await call('POST', `/trips/${tripId}/stops`, { name: 'Late stop', position: 9 }, admin);
    expect(r.status).toBe(409);
    await ok('PATCH', `/trips/${tripId}`, { status: 'active' }, admin);
    await ok('POST', `/trips/${tripId}/stops`, { name: 'Late stop', position: 9 }, admin);
  });

  it('rotates the join code and replaces personal links', async () => {
    const before = (await snapshot(tripId, admin)).trip.joinCode;
    await ok('POST', `/trips/${tripId}/rotate-code`, {}, admin);
    expect((await snapshot(tripId, admin)).trip.joinCode).not.toBe(before);
    const link = await ok('POST', `/trips/${tripId}/members/${riyaId}/link`, {}, admin);
    expect((await call('GET', `/trips/${tripId}`, undefined, riya)).status).toBe(403);
    expect((await call('GET', `/trips/${tripId}`, undefined, String(link.token))).status).toBe(200);
  });

  it('records activity', async () => {
    const s = await snapshot(tripId, admin);
    expect(s.activity.length).toBeGreaterThan(5);
    expect(s.activity.some((a) => a.text.includes('changed the travel mode from Jaipur'))).toBe(true);
  });
});

describe('demo trip', () => {
  it('creates a consistent pre-filled trip', async () => {
    const r = await ok('POST', '/demo', {});
    const s = await snapshot(String(r.tripId), String(r.token));
    expect(s.members.map((m) => m.name)).toEqual(['Aman', 'Riya', 'Karan', 'Neha']);
    expect(s.stops.map((x) => x.name)).toEqual(['Delhi', 'Jaipur', 'Ajmer', 'Pushkar', 'Udaipur']);
    expect(s.expenses.length).toBe(10);
    const balances = computeBalances(s.members.map((m) => m.id), s.expenses, s.payments);
    expect(balances.reduce((a, b) => a + b.net, 0)).toBe(0);
    // Neha was not charged for anything before she joined.
    const neha = s.members.find((m) => m.name === 'Neha')!;
    for (const e of s.expenses) {
      if (Date.parse(e.spentAt) < Date.parse(neha.joinedAt)) expect(e.shares.some((x) => x.memberId === neha.id)).toBe(false);
    }
  });
});

describe('robustness', () => {
  it('returns 404 for unknown routes and 415 for non-JSON bodies', async () => {
    expect((await call('GET', '/nope')).status).toBe(404);
    const r = await handle({ method: 'POST', path: '/trips', query: {}, headers: { 'content-type': 'text/plain' }, body: 'x' });
    expect(r.status).toBe(415);
  });
  it('rate-limits trip creation per IP', async () => {
    let last = 0;
    for (let i = 0; i < 25; i++) {
      last = (await handle({ method: 'POST', path: '/trips', query: {}, headers: { 'content-type': 'application/json' }, body: tripBody, ip: '9.9.9.9' })).status;
    }
    expect(last).toBe(429);
  });
});

describe('default join time', () => {
  it('lets the creator and a pre-trip joiner be charged for an expense logged right now', async () => {
    const res = await call('POST', '/trips', {
      name: 'Now trip', origin: 'A', destination: 'B', startDate: '2099-01-01', endDate: '2099-01-03', currency: 'INR', adminName: 'Asha',
    });
    const { tripId, token, memberId } = res.body as { tripId: string; token: string; memberId: string };
    const snap0 = (await call('GET', `/trips/${tripId}`, undefined, token)).body as { trip: { joinCode: string } };
    const joined = (await call('POST', '/join', { code: snap0.trip.joinCode, name: 'Bilal' })).body as { memberId: string; token: string };
    const minuteNow = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
    const exp = await call('POST', `/trips/${tripId}/expenses`, {
      title: 'Advance booking', amount: 100000, category: 'stay', spentAt: minuteNow, paidBy: memberId, splitType: 'equal', participants: [memberId, joined.memberId],
    }, joined.token);
    expect(exp.status).toBe(201);
  });
});

describe('route geo', () => {
  it('stores looked-up coordinates on stops and serves nearby places', async () => {
    const { setGeoProviders } = await import('../server/geo.js');
    setGeoProviders({
      geocoder: async (name) => (name === 'Nowhere' ? null : { lat: 26.9, lng: 75.8 }),
      placeFinder: async () => [{ title: 'Hawa Mahal', description: 'Palace in Jaipur', distanceM: 1200, url: 'https://en.wikipedia.org/?curid=1' }],
      regionFinder: async () => ({ subdivision: 'IN-RJ', country: 'IN' }),
    });
    const created = (await call('POST', '/trips', { ...tripBody, adminName: 'Geo' })).body as { tripId: string; token: string };
    const snap = await snapshot(created.tripId, created.token);
    expect(snap.stops.every((s) => s.lat === 26.9 && s.lng === 75.8)).toBe(true);
    const near = await call('GET', `/trips/${created.tripId}/stops/${snap.stops[0].id}/nearby`, undefined, created.token);
    expect(near.status).toBe(200);
    expect((near.body as { places: { title: string }[] }).places[0].title).toBe('Hawa Mahal');
    expect((near.body as { food: { region: string; dishes: string[] } }).food).toMatchObject({ region: 'Rajasthan' });
    // Renaming to an unknown place clears the pin, and suggestions say so.
    await ok('PATCH', `/trips/${created.tripId}/stops/${snap.stops[0].id}`, { version: snap.stops[0].version, name: 'Nowhere' }, created.token);
    const after = await snapshot(created.tripId, created.token);
    const renamed = after.stops.find((s) => s.id === snap.stops[0].id)!;
    expect(renamed.lat).toBeNull();
    const none = await call('GET', `/trips/${created.tripId}/stops/${renamed.id}/nearby`, undefined, created.token);
    expect((none.body as { located: boolean }).located).toBe(false);
    // Other trips can't read this trip's stops.
    const other = (await call('POST', '/trips', { ...tripBody, adminName: 'Eve' })).body as { token: string };
    expect((await call('GET', `/trips/${created.tripId}/stops/${renamed.id}/nearby`, undefined, other.token)).status).toBe(403);
  });
});

describe('long polling', () => {
  it('holds a wait request until another member changes the trip', async () => {
    const { LONG_POLL } = await import('../server/api.js');
    const saved = { ...LONG_POLL };
    Object.assign(LONG_POLL, { maxMs: 3000, everyMs: 50 });
    try {
      const created = await ok('POST', '/trips', { ...tripBody, adminName: 'Asha' });
      const { tripId, token } = created as { tripId: string; token: string };
      const v = (await snapshot(tripId, token)).trip.version;

      const idle = Date.now();
      Object.assign(LONG_POLL, { maxMs: 300 });
      const quiet = await call('GET', `/trips/${tripId}`, undefined, token, { v: String(v), wait: '1' });
      expect(quiet.body).toMatchObject({ unchanged: true });
      expect(Date.now() - idle).toBeGreaterThanOrEqual(250);

      Object.assign(LONG_POLL, { maxMs: 3000 });
      const started = Date.now();
      const pending = call('GET', `/trips/${tripId}`, undefined, token, { v: String(v), wait: '1' });
      setTimeout(() => void ok('POST', `/trips/${tripId}/stops`, { name: 'Midway', position: 1.5 }, token), 200);
      const res = await pending;
      const snap = res.body as TripSnapshot;
      expect(snap.trip.version).toBeGreaterThan(v);
      expect(snap.stops.map((s) => s.name)).toContain('Midway');
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      Object.assign(LONG_POLL, saved);
    }
  });
});

describe('audit fixes', () => {
  it('records a chosen join date, so a Day 4 joiner is not charged for Day 2', async () => {
    const created = (await call('POST', '/trips', { ...tripBody, startDate: '2099-03-01', endDate: '2099-03-06', adminName: 'Aman' })).body as { tripId: string; token: string; memberId: string };
    const code = (await snapshot(created.tripId, created.token)).trip.joinCode;
    const neha = (await call('POST', '/join', { code, name: 'Neha', joinedAt: '2099-03-04T04:30:00.000Z' })).body as { memberId: string; token: string };
    const snap = await snapshot(created.tripId, created.token);
    expect(snap.members.find((m) => m.id === neha.memberId)!.joinedAt).toBe('2099-03-04T04:30:00.000Z');
    const day2 = await call('POST', `/trips/${created.tripId}/expenses`, {
      title: 'Dinner', amount: 240000, category: 'food', spentAt: '2099-03-02T14:00:00.000Z', paidBy: neha.memberId, splitType: 'equal', participants: [created.memberId, neha.memberId],
    }, neha.token);
    expect(day2.status).toBe(403);
    expect(JSON.stringify(day2.body)).toContain('Neha');
    expect((await call('POST', '/join', { code, name: 'Zed', joinedAt: 'soon' })).status).toBe(400);
  });

  it('does not touch another trip when removing a foreign member id', async () => {
    const a = (await call('POST', '/trips', { ...tripBody, adminName: 'A1' })).body as { tripId: string; token: string };
    const b = (await call('POST', '/trips', { ...tripBody, adminName: 'B1' })).body as { tripId: string; token: string; memberId: string };
    const before = await snapshot(a.tripId, a.token);
    expect((await call('DELETE', `/trips/${a.tripId}/members/${b.memberId}`, undefined, a.token)).status).toBe(404);
    expect((await call('POST', `/trips/${a.tripId}/members/${b.memberId}/link`, {}, a.token)).status).toBe(404);
    const after = await snapshot(a.tripId, a.token);
    expect(after.trip.version).toBe(before.trip.version);
    expect(after.activity.map((x) => x.text).join(' ')).not.toContain('B1');
    expect((await snapshot(b.tripId, b.token)).members).toHaveLength(1);
  });

  it('locks member edits on a closed trip but still accepts settlement payments', async () => {
    const t = (await call('POST', '/trips', { ...tripBody, adminName: 'Cy' })).body as { tripId: string; token: string; memberId: string };
    const code = (await snapshot(t.tripId, t.token)).trip.joinCode;
    const d = (await call('POST', '/join', { code, name: 'Dee' })).body as { memberId: string };
    await ok('PATCH', `/trips/${t.tripId}`, { status: 'closed' }, t.token);
    expect((await call('PATCH', `/trips/${t.tripId}/members/${d.memberId}`, { name: 'Dee 2' }, t.token)).status).toBe(409);
    expect((await call('POST', `/trips/${t.tripId}/payments`, { fromId: d.memberId, toId: t.memberId, amount: 500 }, t.token)).status).toBe(201);
  });
});

describe('edge-case fixes', () => {
  it('rejects an empty equal split and impossible dates with 400, not 500', async () => {
    const t = (await call('POST', '/trips', { ...tripBody, adminName: 'Ed' })).body as { tripId: string; token: string; memberId: string };
    const empty = await call('POST', `/trips/${t.tripId}/expenses`, {
      title: 'x', amount: 100, category: 'food', spentAt: '2026-12-02T12:00:00Z', paidBy: t.memberId, splitType: 'equal', participants: [],
    }, t.token);
    expect(empty.status).toBe(400);
    expect((await call('POST', '/trips', { ...tripBody, startDate: '2026-02-30', endDate: '2026-03-02' })).status).toBe(400);
    expect((await call('PATCH', `/trips/${t.tripId}`, { startDate: '2026-02-31' }, t.token)).status).toBe(400);
    expect((await call('POST', `/trips/${t.tripId}/stops`, { name: 'X', position: 5, arriveAt: '2026-02-30T10:00' }, t.token)).status).toBe(400);
  });

  it('renumbers stops after a same-spot insert so the next insert lands between them', async () => {
    const t = (await call('POST', '/trips', { ...tripBody, adminName: 'Ro' })).body as { tripId: string; token: string };
    await ok('POST', `/trips/${t.tripId}/stops`, { name: 'Mathura', position: 1.5 }, t.token);
    await ok('POST', `/trips/${t.tripId}/stops`, { name: 'Agra', position: 1.5 }, t.token);
    let s = (await snapshot(t.tripId, t.token)).stops;
    expect(s.map((x) => x.name)).toEqual(['Delhi', 'Mathura', 'Agra', 'Udaipur']);
    expect(new Set(s.map((x) => x.position)).size).toBe(4);
    await ok('POST', `/trips/${t.tripId}/stops`, { name: 'Fatehpur Sikri', position: (s[1].position + s[2].position) / 2 }, t.token);
    s = (await snapshot(t.tripId, t.token)).stops;
    expect(s.map((x) => x.name)).toEqual(['Delhi', 'Mathura', 'Fatehpur Sikri', 'Agra', 'Udaipur']);
  });

  it('accepts JSON content types case-insensitively', async () => {
    const res = await handle({ method: 'POST', path: '/trips', query: {}, headers: { 'content-type': 'Application/JSON; charset=utf-8' }, body: { ...tripBody, adminName: 'Ct' }, ip: '10.9.9.9' });
    expect(res.status).toBe(201);
  });
});
