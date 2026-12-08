import { formatKm, formatMinutes, hasCoords, legEstimates, type Coords } from '../../../shared/geo';
import type { Stop } from '../../../shared/types';

const W = 640;
const H = 300;
const PAD = 36;

/**
 * Schematic route map drawn from stop coordinates: no map tiles, no third-party
 * requests from the browser. Uses an equirectangular projection scaled by
 * cos(latitude), which is accurate enough at trip scale.
 */
export default function RouteMap({ stops }: { stops: Stop[] }) {
  const located = stops.filter(hasCoords);
  if (located.length < 2) return null;

  const meanLat = located.reduce((s, p) => s + p.lat, 0) / located.length;
  const k = Math.cos((meanLat * Math.PI) / 180);
  const xs = located.map((p) => p.lng * k);
  const ys = located.map((p) => -p.lat);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((W - 2 * PAD) / (maxX - minX || 1), (H - 2 * PAD) / (maxY - minY || 1));
  const offX = (W - (maxX - minX) * scale) / 2;
  const offY = (H - (maxY - minY) * scale) / 2;
  const pt = (c: Coords) => ({ x: offX + (c.lng * k - minX) * scale, y: offY + (-c.lat - minY) * scale });

  const labels = placeLabels(stops, pt);
  const legs = legEstimates(stops);
  const known = legs.filter((l) => l !== null);
  const totalKm = known.reduce((s, l) => s + l.km, 0);
  const totalMin = known.reduce((s, l) => s + l.minutes, 0);
  const missing = stops.length - located.length;

  const summary = `${stops.length} stops, about ${formatKm(totalKm)} and ${formatMinutes(totalMin)} of travel`;
  return (
    <figure className="card route-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="map-title map-desc">
        <title id="map-title">Route map</title>
        <desc id="map-desc">
          {stops.map((s) => s.name).join(' to ')}. {summary}.
        </desc>
        <defs>
          <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M32 0H0V32" className="map-grid" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="url(#grid)" />
        {stops.slice(0, -1).map((s, i) => {
          const n = stops[i + 1];
          if (!hasCoords(s) || !hasCoords(n)) return null;
          const a = pt(s);
          const b = pt(n);
          return <line key={s.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`map-leg mode-${s.modeToNext ?? 'none'}`} />;
        })}
        {labels.map(({ s, i, p, lx, ly, anchor }) => (
          <g key={s.id} className="map-stop">
            <rect x={p.x - 9} y={p.y - 9} width="18" height="18" />
            <text x={p.x} y={p.y + 4} textAnchor="middle" className="map-num">
              {i + 1}
            </text>
            <text x={lx} y={ly} textAnchor={anchor} className="map-label">
              {s.name}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>
        <span className="mono">≈ {formatKm(totalKm)}</span>
        <span className="mono">≈ {formatMinutes(totalMin)} on the move</span>
        <span className="muted">
          {known.length} leg{known.length === 1 ? '' : 's'}
          {missing > 0 && ` · ${missing} stop${missing === 1 ? '' : 's'} not found on the map`}
          {' · '}estimated from typical speeds for each travel mode
        </span>
      </figcaption>
    </figure>
  );
}

type Box = { x1: number; y1: number; x2: number; y2: number };
const overlaps = (a: Box, b: Box) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/**
 * Greedy label placement: try right, left, below and above each marker and keep
 * the first spot that collides with no marker or earlier label (stops a few km
 * apart, like Ajmer and Pushkar, would otherwise print on top of each other).
 */
function placeLabels(stops: Stop[], pt: (c: Coords) => { x: number; y: number }) {
  const pins = stops.flatMap((s, i) => (hasCoords(s) ? [{ s, i, p: pt(s) }] : []));
  const taken: Box[] = pins.map(({ p }) => ({ x1: p.x - 11, y1: p.y - 11, x2: p.x + 11, y2: p.y + 11 }));
  return pins.map(({ s, i, p }) => {
    const w = s.name.length * 7.6 + 4;
    const options = [
      { lx: p.x + 15, ly: p.y + 4, anchor: 'start' as const, box: { x1: p.x + 13, y1: p.y - 10, x2: p.x + 15 + w, y2: p.y + 8 } },
      { lx: p.x - 15, ly: p.y + 4, anchor: 'end' as const, box: { x1: p.x - 15 - w, y1: p.y - 10, x2: p.x - 13, y2: p.y + 8 } },
      { lx: p.x, ly: p.y + 27, anchor: 'middle' as const, box: { x1: p.x - w / 2, y1: p.y + 13, x2: p.x + w / 2, y2: p.y + 31 } },
      { lx: p.x, ly: p.y - 16, anchor: 'middle' as const, box: { x1: p.x - w / 2, y1: p.y - 30, x2: p.x + w / 2, y2: p.y - 12 } },
    ];
    const inside = (b: Box) => b.x1 >= 0 && b.x2 <= W && b.y1 >= 0 && b.y2 <= H;
    const mine = (b: Box) => (t: Box) => overlaps(b, t) && !(t.x1 === p.x - 11 && t.y1 === p.y - 11);
    const pick = options.find((o) => inside(o.box) && !taken.some(mine(o.box))) ?? options.find((o) => inside(o.box)) ?? options[0];
    taken.push(pick.box);
    return { s, i, p, lx: pick.lx, ly: pick.ly, anchor: pick.anchor };
  });
}
