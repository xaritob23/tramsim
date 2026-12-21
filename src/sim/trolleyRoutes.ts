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
