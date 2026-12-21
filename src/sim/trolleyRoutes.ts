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
