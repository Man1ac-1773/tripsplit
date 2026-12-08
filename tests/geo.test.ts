import { describe, expect, it } from 'vitest';
import { estimateLeg, formatKm, formatMinutes, haversineKm, legEstimates } from '../shared/geo.js';
import type { Stop } from '../shared/types.js';

const delhi = { lat: 28.6139, lng: 77.209 };
const jaipur = { lat: 26.9124, lng: 75.7873 };

describe('geo', () => {
  it('computes great-circle distance', () => {
    expect(haversineKm(delhi, jaipur)).toBeGreaterThan(230);
    expect(haversineKm(delhi, jaipur)).toBeLessThan(240);
    expect(haversineKm(delhi, delhi)).toBe(0);
  });
  it('estimates legs per mode: flights are faster but carry overhead', () => {
    const car = estimateLeg(delhi, jaipur, 'car');
    const flight = estimateLeg(delhi, jaipur, 'flight');
    const walk = estimateLeg(delhi, jaipur, 'walk');
    expect(car.km).toBeGreaterThan(haversineKm(delhi, jaipur));
    expect(car.minutes).toBeGreaterThan(240);
    expect(flight.minutes).toBeLessThan(car.minutes);
    expect(flight.minutes).toBeGreaterThanOrEqual(120);
    expect(walk.minutes).toBeGreaterThan(car.minutes * 10);
  });
  it('formats durations and distances', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(310)).toBe('5 h 10 min');
    expect(formatMinutes(60 * 27)).toBe('1 d 3 h');
    expect(formatKm(3.21)).toBe('3.2 km');
    expect(formatKm(1234.4)).toBe('1,234 km');
  });
  it('skips legs with unlocated stops and flags assumed modes', () => {
    const stop = (id: string, c: { lat: number; lng: number } | null, mode: Stop['modeToNext']): Stop => ({
      id, name: id, position: 0, arriveAt: null, departAt: null, notes: '', modeToNext: mode, lat: c?.lat ?? null, lng: c?.lng ?? null, version: 1,
    });
    const legs = legEstimates([stop('a', delhi, null), stop('b', jaipur, 'train'), stop('c', null, null)]);
    expect(legs).toHaveLength(2);
    expect(legs[0]?.assumed).toBe(true);
    expect(legs[1]).toBeNull();
  });
});

describe('place disambiguation', () => {
  it('prefers the candidate near the rest of the trip', async () => {
    const { pickCandidate } = await import('../server/geo.js');
    const genoa = { lat: 44.4, lng: 8.94, importance: 0.7 };
    const goaIndia = { lat: 15.3, lng: 74.08, importance: 0.6 };
    expect(pickCandidate([genoa, goaIndia])).toEqual({ lat: 44.4, lng: 8.94 });
    expect(pickCandidate([genoa, goaIndia], { lat: 19.07, lng: 72.88 })).toEqual({ lat: 15.3, lng: 74.08 });
    expect(pickCandidate([])).toBeNull();
  });
});

describe('nearby place ranking', () => {
  it('drops administrative noise and the stop itself, and puts sights first', async () => {
    const { rankPlaces } = await import('../server/geo.js');
    const at = { lat: 26.9124, lng: 75.7873 };
    const page = (pageid: number, title: string, description: string, lat: number) => ({ pageid, title, description, coordinates: [{ lat, lon: 75.7873 }] });
    const places = rankPlaces(
      [
        page(1, 'Jaipur', 'Capital of Rajasthan, India', 26.9124),
        page(2, 'Adarsh Nagar', 'Legislative Assembly constituency in Rajasthan', 26.913),
        page(3, 'Bais Godam railway station', 'Railway station in Rajasthan, India', 26.914),
        page(4, 'Central Cafe', 'Restaurant', 26.915),
        page(5, 'Hawa Mahal', 'Palace in Jaipur, Rajasthan, India', 26.95),
      ],
      at,
      'Jaipur',
    );
    expect(places.map((p) => p.title)).toEqual(['Hawa Mahal', 'Central Cafe']);
    expect(places[0].distanceM).toBeGreaterThan(4000);
  });
});

describe('local food', () => {
  it('knows Indian states, falls back to the country, and returns null when unknown', async () => {
    const { localFood } = await import('../server/food.js');
    expect(localFood('IN-RJ', 'in')?.dishes).toContain('Dal baati churma');
    expect(localFood('FR-IDF', 'fr')?.region).toBeTruthy();
    expect(localFood(null, 'zz')).toBeNull();
  });
});
