import type { Stop, TravelMode } from './types.js';

export interface Coords {
  lat: number;
  lng: number;
}

const EARTH_KM = 6371;

/** Great-circle distance in kilometres. */
export function haversineKm(a: Coords, b: Coords): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Rough planning figures per travel mode: roads and rails wind (detour factor),
 * typical average speed in km/h, and fixed overhead in minutes (boarding, check-in).
 */
export const MODE_PROFILE: Record<TravelMode, { detour: number; kmh: number; overheadMin: number }> = {
  car: { detour: 1.3, kmh: 55, overheadMin: 0 },
  bus: { detour: 1.3, kmh: 42, overheadMin: 15 },
  train: { detour: 1.25, kmh: 60, overheadMin: 20 },
  flight: { detour: 1.05, kmh: 650, overheadMin: 120 },
  bike: { detour: 1.3, kmh: 40, overheadMin: 0 },
  walk: { detour: 1.25, kmh: 4.5, overheadMin: 0 },
};

export interface LegEstimate {
  km: number;
  minutes: number;
}

/** Estimated travel distance and door-to-door time for one leg. */
export function estimateLeg(from: Coords, to: Coords, mode: TravelMode): LegEstimate {
  const p = MODE_PROFILE[mode];
  const km = haversineKm(from, to) * p.detour;
  return { km, minutes: Math.round((km / p.kmh) * 60 + (km > 0.05 ? p.overheadMin : 0)) };
}

/** "45 min", "5 h 10 min", "2 d 3 h". */
export function formatMinutes(total: number): string {
  const mins = Math.max(0, Math.round(total));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return `${d} d${h ? ` ${h} h` : ''}`;
  if (h) return `${h} h${m ? ` ${m} min` : ''}`;
  return `${m} min`;
}

export function formatKm(km: number): string {
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-IN')} km`;
}

export function hasCoords<T extends { lat: number | null; lng: number | null }>(s: T): s is T & Coords {
  return s.lat != null && s.lng != null;
}

/** Estimate for each leg between consecutive stops; null where a stop isn't located. Unset modes are estimated by road. */
export function legEstimates(stops: Stop[]): ((LegEstimate & { assumed: boolean }) | null)[] {
  return stops.slice(0, -1).map((s, i) => {
    const next = stops[i + 1];
    if (!hasCoords(s) || !hasCoords(next)) return null;
    return { ...estimateLeg(s, next, s.modeToNext ?? 'car'), assumed: s.modeToNext == null };
  });
}
