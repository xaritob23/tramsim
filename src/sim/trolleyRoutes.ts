import * as THREE from 'three';
import { ROUTE_SPECS } from './routes';
import { TrackSpline } from './track';
import type { RouteSpec } from '../types';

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
  classifyRouteId: 'route31' = 'route31'
): TrackSpline {
  const base: RouteSpec = ROUTE_SPECS[classifyRouteId];
  const spec: RouteSpec = { ...base, controlPoints: points };
  const pts = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const track = new TrackSpline(pts, spec, { seed: 2.71, classifyRouteId });
  // Route 31's classification reports grass on the М-4 deck; trolleybus roads are paved everywhere
  for (const smp of track.samples) smp.surface = 'asphalt';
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
