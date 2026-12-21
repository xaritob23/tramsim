import * as THREE from 'three';
import { ROUTE_SPECS } from './routes';
import { TrackSpline } from './track';
import type { RouteSpec, SurfaceType } from '../types';

/**
 * Trolleybus route geometry (road only: no rails, no switches).
 * Routes are closed loops like the tram routes, built from the same TrackSpline.
 */

export type TrolleyRouteId = 'tb1' | 'tb7' | 'tb24';

/** Right-hand lane centres on the М-4 deck (highway centre z = 1310, lanes ±7.1 m) */
const M4_EAST_LANE_Z = 1302.9;
const M4_WEST_LANE_Z = 1317.1;

/**
 * Route 24: S2 hub → М-4 eastbound → airport (end of М-4) hairpin → westbound → back to S2.
 * Airport hairpin at x ≈ 2962–2978, z 1302.9…1317.1 (terminal is built separately).
 */
export const TB24_POINTS: [number, number, number][] = [
  [900, 0, 1040],
  [900, 0, M4_EAST_LANE_Z],
  [1500, 0, M4_EAST_LANE_Z],
  [2880, 0, M4_EAST_LANE_Z],
  [2962, 0, M4_EAST_LANE_Z],
  [2978, 0, 1310],
  [2962, 0, M4_WEST_LANE_Z],
  [2880, 0, M4_WEST_LANE_Z],
  [1500, 0, M4_WEST_LANE_Z],
  [893, 0, M4_WEST_LANE_Z],
  [893, 0, 1040],
];

/**
 * Builds a road-only track from control points. Surface and zone come from the
 * geometry via the classification of `classifyRouteId` (the М-4 corridor is route 31's).
 */
export function buildTrolleyTrack(
  points: [number, number, number][],
  classifyRouteId: 'route31' = 'route31',
  surfaceOf: (x: number, z: number) => SurfaceType = () => 'asphalt'
): TrackSpline {
  const base: RouteSpec = ROUTE_SPECS[classifyRouteId];
  const spec: RouteSpec = { ...base, controlPoints: points };
  const pts = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const track = new TrackSpline(pts, spec, { seed: 2.71, classifyRouteId });
  // Route 31's classification reports grass on the М-4 deck; trolleybus roads are paved unless told otherwise
  for (const smp of track.samples) smp.surface = surfaceOf(smp.basePos.x, smp.basePos.z);
  return track;
}

/** Lazily built geometry for every trolley route that exists so far */
export const TROLLEY_TRACKS: Record<'tb24', () => TrackSpline> = {
  tb24: () => buildTrolleyTrack(TB24_POINTS),
};

export interface TrolleyStopDef {
  id: string;
  name: string;
  /** World position of the stop on the road (x, z) */
  x: number;
  z: number;
  busyness: number;
}

/** Route 24 stops, in driving order from the S2 hub along the eastbound lane */
export const TB24_STOPS: TrolleyStopDef[] = [
  { id: 'tb24_s2', name: 'Развилка «Шоссе М-4»', x: 900, z: 1302.9, busyness: 5 },
  { id: 'tb24_m4_mid', name: 'Трасса М-4 · Восток', x: 1620, z: 1302.9, busyness: 4 },
  { id: 'tb24_m4_east', name: 'Трасса М-4 · Луговое', x: 2420, z: 1302.9, busyness: 6 },
  { id: 'tb24_airport', name: 'Аэропорт', x: 2880, z: 1302.9, busyness: 9 },
  { id: 'tb24_airport_back', name: 'Аэропорт · обратно', x: 2880, z: 1317.1, busyness: 7 },
  { id: 'tb24_m4_back', name: 'Трасса М-4 · Запад', x: 1620, z: 1317.1, busyness: 4 },
];

/** Arc length (m) of the track sample nearest to (x, z) */
export function nearestS(track: TrackSpline, x: number, z: number): { s: number; dist: number } {
  let best = 0;
  let bestD2 = Infinity;
  for (const smp of track.samples) {
    const dx = smp.basePos.x - x;
    const dz = smp.basePos.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = smp.s;
    }
  }
  return { s: best, dist: Math.sqrt(bestD2) };
}

/**
 * Route 1 (city ring): Ратуша → Западная эспланада → Мост Карна → Вокзальный пр. → кольцо «Северное»
 * → Северный арочный мост → Северный мост (Запад) → Ратуша. Uses the street edges of the tram network
 * (they carry cars), driven in the right lane.
 */
export const TB1_EDGE_IDS = ['sp_we_west', 'sp_we_bridge', 'sp_we_east', 'cor_ne', 'br_n_ew', 'cor_nw'] as const;

/** Lateral offset of the trolleybus lane from the street centre line (m, to the right of travel) */
export const TROLLEY_LANE_OFFSET = 3.5;

/**
 * Control points of route 1, taken from the street edges' own geometry (elevation kept on the bridges).
 * `edges` are the tram network edges (id + spline).
 */
export function buildTb1Points(
  edges: { id: string; spline: TrackSpline }[]
): [number, number, number][] {
  const byId = new Map(edges.map((e) => [e.id, e]));
  const pts: [number, number, number][] = [];
  for (const id of TB1_EDGE_IDS) {
    const e = byId.get(id);
    if (!e) throw new Error(`tb1: street edge ${id} not found`);
    const L = e.spline.totalLength;
    const n = Math.max(2, Math.ceil(L / 20));
    for (let k = 0; k <= n; k++) {
      const smp = e.spline.sample((L * k) / n);
      const rl = Math.hypot(smp.right.x, smp.right.z) || 1;
      const p: [number, number, number] = [
        smp.basePos.x + (smp.right.x / rl) * TROLLEY_LANE_OFFSET,
        smp.basePos.y,
        smp.basePos.z + (smp.right.z / rl) * TROLLEY_LANE_OFFSET,
      ];
      const last = pts[pts.length - 1];
      if (last && Math.hypot(p[0] - last[0], p[2] - last[2]) < 0.5) continue;
      pts.push(p);
    }
  }
  return pts;
}

/** Route 1 stops at the square and bridge hubs, in driving order from Ратуша */
export const TB1_STOPS: TrolleyStopDef[] = [
  { id: 'tb1_hall', name: 'Площадь Ратуши', x: -1100, z: 5.5, busyness: 8 },
  { id: 'tb1_w1', name: 'Мост Карна (Запад)', x: -420, z: 5.5, busyness: 6 },
  { id: 'tb1_e1', name: 'Мост Карна (Восток)', x: 430, z: 5.5, busyness: 6 },
  { id: 'tb1_station', name: 'Привокзальная пл.', x: 1100, z: 5.5, busyness: 9 },
  { id: 'tb1_ne', name: 'Северный мост (Восток)', x: 380, z: -785.5, busyness: 5 },
  { id: 'tb1_nw', name: 'Северный мост (Запад)', x: -380, z: -785.5, busyness: 5 },
];

/**
 * Route 7 (to the temple): Мост Карна (Запад) → Северный мост (Запад) → Храм Сурья-Мандир → Северный мост (Восток)
 * → Мост Карна (Восток) → Мост Карна (Запад). The temple road runs beside the single-track tram line, on its
 * right side: uphill lane at +15.5 m and downhill lane at +8.5 m from the tram axis. Only U-turn is at the summit.
 */
export const TB7_EDGE_IDS = ['riv_nw_n', 't_temple_entry', 'cor_temple_stem_up', 'br_n_we', 'riv_ne_s', 'sp_ew_bridge'] as const;
/** Road centre distance from the tram axis, to the right of uphill travel (m) */
export const TB7_ROAD_CENTRE = 12;
/** Half distance between the two lanes of the temple road (m) */
export const TB7_LANE_HALF = 3.5;

type Pt = [number, number, number];

/** Points along a spline at a lateral offset (along its right vector), in travel order */
function lanePts(spline: TrackSpline, lateral: number, reversed: boolean, out: Pt[]): void {
  const L = spline.totalLength;
  const n = Math.max(2, Math.ceil(L / 20));
  for (let k = 0; k <= n; k++) {
    const s = reversed ? L - (L * k) / n : (L * k) / n;
    const smp = spline.sample(s);
    const rl = Math.hypot(smp.right.x, smp.right.z) || 1;
    const p: Pt = [
      smp.basePos.x + (smp.right.x / rl) * lateral,
      smp.basePos.y,
      smp.basePos.z + (smp.right.z / rl) * lateral,
    ];
    const last = out[out.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[2] - last[2]) < 0.5) continue;
    out.push(p);
  }
}

/** Unit forward direction (x, z) of a spline at its end (reversed: at its start) */
function endForward(spline: TrackSpline, atEnd: boolean): { x: number; z: number } {
  const s = atEnd ? spline.totalLength : 0;
  const f = spline.sample(s).forward;
  const l = Math.hypot(f.x, f.z) || 1;
  return { x: f.x / l, z: f.z / l };
}

/** Summit turnaround: radius of the wide U (m) and the length over which the uphill lane spreads out (m) */
export const TB7_TURN_RADIUS = 12;
/** Centre of the summit turnaround (the hairpin arc is TB7_TURN_RADIUS around it) */
export const TB7_TURN_CENTRE = { x: -1219.5, z: -1968 } as const;
/** Paved turnaround platform radius around TB7_TURN_CENTRE (m); keeps 3.5 m from the tram rails of loop_temple */
export const TB7_PLATFORM_RADIUS = 17;
const TB7_SPREAD_LEN = 60;

/**
 * Lane points at a lateral offset that varies with arc length (the uphill lane spreads out before the turn).
 * Sampled every 5 m near the spread so the turn is smooth.
 */
function lanePtsVar(spline: TrackSpline, lateralAt: (s: number) => number, out: Pt[]): void {
  const L = spline.totalLength;
  const n = Math.max(2, Math.ceil(L / 5));
  for (let k = 0; k <= n; k++) {
    const s = (L * k) / n;
    const smp = spline.sample(s);
    const lat = lateralAt(s);
    const rl = Math.hypot(smp.right.x, smp.right.z) || 1;
    const p: Pt = [
      smp.basePos.x + (smp.right.x / rl) * lat,
      smp.basePos.y,
      smp.basePos.z + (smp.right.z / rl) * lat,
    ];
    const last = out[out.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[2] - last[2]) < 0.3) continue;
    out.push(p);
  }
}

export function buildTb7Points(edges: { id: string; spline: TrackSpline }[]): Pt[] {
  const byId = new Map(edges.map((e) => [e.id, e.spline]));
  const get = (id: string): TrackSpline => {
    const sp = byId.get(id);
    if (!sp) throw new Error(`tb7: street edge ${id} not found`);
    return sp;
  };
  const UP = TB7_ROAD_CENTRE + TB7_LANE_HALF; // uphill lane, right of travel (15.5 m)
  const DOWN = TB7_ROAD_CENTRE - TB7_LANE_HALF; // downhill lane (8.5 m)
  const R = TB7_TURN_RADIUS;
  const pts: Pt[] = [];

  // 1. Мост Карна (Запад) → Северный мост (Запад) along the park embankment, right lane
  lanePts(get('riv_nw_n'), TB7_LANE_HALF, false, pts);
  // 2. Up the temple road: entry, then the ascent with the uphill lane spreading out before the summit
  lanePts(get('t_temple_entry'), UP, false, pts);
  const stem = get('cor_temple_stem_up');
  const L = stem.totalLength;
  const spreadTo = DOWN + 2 * R; // the turn is a semicircle of diameter 2R between the two lanes
  lanePtsVar(
    stem,
    (s) => {
      const t = THREE_clamp((s - (L - TB7_SPREAD_LEN)) / TB7_SPREAD_LEN, 0, 1);
      return UP + (spreadTo - UP) * (t * t * (3 - 2 * t));
    },
    pts
  );
  // 3. Summit U-turn: semicircle of radius R centred at the summit, between lateral spreadTo (up) and DOWN (down)
  const endSmp = stem.sample(L);
  const rl = Math.hypot(endSmp.right.x, endSmp.right.z) || 1;
  const rx = endSmp.right.x / rl;
  const rz = endSmp.right.z / rl;
  const fwd = endForward(stem, true);
  const cLat = (spreadTo + DOWN) / 2;
  const cx = endSmp.basePos.x + rx * cLat;
  const cz = endSmp.basePos.z + rz * cLat;
  const cy = endSmp.basePos.y;
  for (let k = 1; k < 18; k++) {
    const phi = (Math.PI * k) / 18;
    // from lateral spreadTo (phi = 0) through the forward direction (phi = pi/2) to lateral DOWN (phi = pi)
    const ca = Math.cos(phi);
    const sa = Math.sin(phi);
    pts.push([cx + R * (ca * rx) + R * sa * fwd.x, cy, cz + R * (ca * rz) + R * sa * fwd.z]);
  }
  // 4. Downhill: ascent reversed on the downhill lane, then the entry reversed
  lanePts(stem, DOWN, true, pts);
  lanePts(get('t_temple_entry'), DOWN, true, pts);
  // 5. Северный мост (Запад) → Северный мост (Восток) → Мост Карна (Восток) → Мост Карна (Запад)
  lanePts(get('br_n_we'), TB7_LANE_HALF, false, pts);
  lanePts(get('riv_ne_s'), TB7_LANE_HALF, false, pts);
  lanePts(get('sp_ew_bridge'), TB7_LANE_HALF, false, pts);
  return pts;
}

function THREE_clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Temple road is unpaved (grass); city streets are asphalt */
export function tb7SurfaceOf(_x: number, z: number): SurfaceType {
  return z < -800 ? 'grass' : 'asphalt';
}

/** Route 7 stops in driving order from Мост Карна (Запад) */
export const TB7_STOPS: TrolleyStopDef[] = [
  { id: 'tb7_w1', name: 'Мост Карна (Запад)', x: -434, z: -134, busyness: 6 },
  { id: 'tb7_nw', name: 'Северный мост (Запад)', x: -422.5, z: -900, busyness: 5 },
  { id: 'tb7_temple', name: 'Храм Сурья-Мандир', x: -1218.9, z: -1980, busyness: 7 },
  { id: 'tb7_ne', name: 'Северный мост (Восток)', x: 380, z: -774.5, busyness: 5 },
  { id: 'tb7_port', name: 'Портовые причалы', x: 251.5, z: -400.7, busyness: 6 },
];

/**
 * Downhill lane centreline of the temple road (NW hub → summit): the lane at TB7_ROAD_CENTRE - TB7_LANE_HALF
 * from the tram axis. Used for the road surface together with the trolley's own track (uphill lane).
 */
export function tb7DownLaneLine(edges: { id: string; spline: TrackSpline }[]): Pt[] {
  const byId = new Map(edges.map((e) => [e.id, e.spline]));
  const entry = byId.get('t_temple_entry');
  const stem = byId.get('cor_temple_stem_up');
  if (!entry || !stem) throw new Error('tb7: temple edges not found');
  const pts: Pt[] = [];
  lanePts(entry, TB7_ROAD_CENTRE - TB7_LANE_HALF, false, pts);
  lanePts(stem, TB7_ROAD_CENTRE - TB7_LANE_HALF, false, pts);
  return pts;
}
