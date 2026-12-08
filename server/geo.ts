import { haversineKm, type Coords } from '../shared/geo.js';

/**
 * Place lookups for the route map and suggestions. Both use free, key-less
 * public APIs, are called only from the server (so the browser CSP stays
 * 'self'), are cached in memory and fail soft: a slow or failing lookup never
 * blocks saving a stop.
 */
export type Geocoder = (name: string, near?: Coords | null) => Promise<Coords | null>;
export interface Place {
  title: string;
  description: string;
  distanceM: number;
  url: string;
}
export type PlaceFinder = (at: Coords, stopName?: string) => Promise<Place[]>;

const UA = 'tripsplit/1.0 (+https://github.com/Man1ac-1773/tripsplit)';
const TIMEOUT_MS = 2500;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function cached<K, V>(limit: number, fn: (k: K) => Promise<V>, key: (k: K) => string): (k: K) => Promise<V> {
  const cache = new Map<string, V>();
  return async (k) => {
    const id = key(k);
    if (cache.has(id)) return cache.get(id)!;
    const v = await fn(k);
    if (cache.size >= limit) cache.delete(cache.keys().next().value!);
    cache.set(id, v);
    return v;
  };
}

// Nominatim (OpenStreetMap) asks for at most one request per second per app.
let nextSlot = 0;
async function politely<T>(fn: () => Promise<T>): Promise<T> {
  const wait = Math.max(0, nextSlot - Date.now());
  // Under a burst, skip the lookup rather than hold the request: callers fail soft.
  if (wait > 4000) throw new Error('Lookup queue is full');
  nextSlot = Math.max(nextSlot, Date.now()) + 1100;
  if (wait) await new Promise((r) => setTimeout(r, wait));
  return fn();
}

type Candidate = Coords & { importance: number };

const searchPlaces = cached(
  500,
  (name: string) =>
    politely(async () => {
      const q = encodeURIComponent(name.trim());
      const data = (await getJson(`https://nominatim.openstreetmap.org/search?q=${q}&format=jsonv2&limit=5`)) as {
        lat: string;
        lon: string;
        importance?: number;
      }[];
      return data
        .map((r) => ({ lat: Number(r.lat), lng: Number(r.lon), importance: Number(r.importance) || 0 }))
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
    }),
  (n: string) => n.trim().toLowerCase(),
);

/**
 * Picks the best match for a place name. Names are ambiguous ("Goa", "Ajmer"),
 * so when we know where the rest of the trip is, nearer candidates win:
 * each 1,000 km away costs as much as half the importance scale.
 */
export function pickCandidate(candidates: Candidate[], near?: Coords | null): Coords | null {
  let best: Candidate | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    const score = c.importance - (near ? haversineKm(near, c) / 2000 : 0);
    if (score > bestScore) [best, bestScore] = [c, score];
  }
  return best && { lat: best.lat, lng: best.lng };
}

export interface Region {
  subdivision: string | null; // ISO 3166-2, e.g. "IN-RJ"
  country: string | null; // ISO 3166-1 alpha-2, e.g. "IN"
}
export type RegionFinder = (at: Coords) => Promise<Region | null>;

const reverseRegion: RegionFinder = cached(
  500,
  (at: Coords) =>
    politely(async () => {
      const data = (await getJson(
        `https://nominatim.openstreetmap.org/reverse?lat=${at.lat}&lon=${at.lng}&format=jsonv2&zoom=5&accept-language=en`,
      )) as { address?: Record<string, string> };
      const a = data.address ?? {};
      return { subdivision: a['ISO3166-2-lvl4'] ?? null, country: a.country_code?.toUpperCase() ?? null };
    }),
  (c: Coords) => `${c.lat.toFixed(2)},${c.lng.toFixed(2)}`,
);

const nominatim: Geocoder = async (name, near) => pickCandidate(await searchPlaces(name), near);

// Wikipedia geosearch returns everything with coordinates, including electoral
// constituencies and railway halts. Keep the places a traveller would visit.
const SKIP = /constituency|railway station|metro station|bus (stand|station)|neighbou?rhood|village|ward\b|tehsil|district|school|college|university|institute|hospital|company|census town|suburb|locality|^capital|city in|town in/i;
const SIGHTS = /palace|fort|temple|mosque|church|cathedral|gurudwara|dargah|museum|lake|garden|park|market|bazaar|monument|memorial|beach|gate|mahal|tomb|stepwell|observatory|zoo|waterfall|ghat|haveli|cave|sanctuary|national park|viewpoint|square|gallery|bridge/i;

interface WikiPage {
  pageid: number;
  title: string;
  description?: string;
  coordinates?: { lat: number; lon: number }[];
}

/** Ranks raw geosearch pages: sights first, then by distance; drops administrative noise and the stop itself. */
export function rankPlaces(pages: WikiPage[], at: Coords, stopName = ''): Place[] {
  const self = stopName.trim().toLowerCase();
  return pages
    .filter((p) => p.coordinates?.length && !SKIP.test(`${p.title} ${p.description ?? ''}`) && p.title.toLowerCase() !== self)
    .map((p) => {
      const c = p.coordinates![0];
      const text = `${p.title} ${p.description ?? ''}`;
      return {
        title: String(p.title).slice(0, 120),
        description: String(p.description ?? '').slice(0, 120),
        distanceM: Math.round(haversineKm(at, { lat: c.lat, lng: c.lon }) * 1000),
        url: `https://en.wikipedia.org/?curid=${Number(p.pageid)}`,
        sight: SIGHTS.test(text),
      };
    })
    .sort((a, b) => Number(b.sight) - Number(a.sight) || a.distanceM - b.distanceM)
    .slice(0, 8)
    .map(({ sight: _sight, ...place }) => place);
}

const geosearch = cached(
  500,
  async (at: Coords) => {
    const url =
      'https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&prop=coordinates%7Cdescription&format=json&formatversion=2' +
      `&ggsradius=10000&ggslimit=50&ggscoord=${at.lat.toFixed(4)}%7C${at.lng.toFixed(4)}`;
    const data = (await getJson(url)) as { query?: { pages?: WikiPage[] } };
    return data.query?.pages ?? [];
  },
  (c: Coords) => `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`,
);

const wikipedia: PlaceFinder = async (at, stopName) => rankPlaces(await geosearch(at), at, stopName);

// Tests run offline: lookups are disabled unless a test injects its own.
const offline = typeof process !== 'undefined' && !!process.env.VITEST;
let geocoder: Geocoder = offline ? async () => null : nominatim;
let placeFinder: PlaceFinder = offline ? async () => [] : wikipedia;
let regionFinder: RegionFinder = offline ? async () => null : reverseRegion;

export function setGeoProviders(p: { geocoder?: Geocoder; placeFinder?: PlaceFinder; regionFinder?: RegionFinder }): void {
  if (p.geocoder) geocoder = p.geocoder;
  if (p.regionFinder) regionFinder = p.regionFinder;
  if (p.placeFinder) placeFinder = p.placeFinder;
}

export async function geocode(name: string, near?: Coords | null): Promise<Coords | null> {
  try {
    return await geocoder(name, near);
  } catch {
    return null;
  }
}

export async function regionOf(at: Coords): Promise<Region | null> {
  try {
    return await regionFinder(at);
  } catch {
    return null;
  }
}

export async function nearbyPlaces(at: Coords, stopName?: string): Promise<Place[] | null> {
  try {
    return await placeFinder(at, stopName);
  } catch {
    return null;
  }
}
