import type { TrackSpline } from './track';

/**
 * Road-going trolleybus driving core (separate mode, no UI yet).
 * Middle physics level: acceleration / braking limits, speed limit from the road,
 * stops with a dwell time. Drives along a closed road loop built by trolleyRoutes.ts.
 */

export interface TrolleyDriveStop {
  /** Arc length of the stop on the track (m) */
  s: number;
  dwellSec: number;
}

export interface TrolleyDriveState {
  s: number;
  speedMs: number;
  dwellLeft: number;
  /** Index of the stop being served, or -1 */
  servingStop: number;
  nextStop: number;
}

const ACCEL = 1.0;
const SERVICE_DECEL = 1.2;
/** Fraction of the road speed limit actually driven (drivers keep a margin) */
const SPEED_MARGIN = 0.9;
/** Limit used where the road gives no speed limit (km/h) */
const DEFAULT_LIMIT_KMH = 50;

export function createTrolleyDrive(track: TrackSpline, stops: TrolleyDriveStop[], startS = 0): TrolleyDriveState & {
  step: (dt: number) => void;
  track: TrackSpline;
  stops: TrolleyDriveStop[];
} {
  const state = {
    s: track.wrapS(startS),
    speedMs: 0,
    dwellLeft: 0,
    servingStop: -1,
    nextStop: 0,
    track,
    stops,
    step: (dt: number) => {
      const cdt = Math.min(0.1, Math.max(0, dt));
      if (state.dwellLeft > 0) {
        state.dwellLeft = Math.max(0, state.dwellLeft - cdt);
        state.speedMs = 0;
        if (state.dwellLeft === 0) state.servingStop = -1;
        return;
      }
      const smp = track.sample(state.s);
      const limit = (smp.speedLimit > 0 ? smp.speedLimit : DEFAULT_LIMIT_KMH) / 3.6;
      let target = limit * SPEED_MARGIN;

      // Brake for the next stop so that the bus halts on the marker
      if (stops.length > 0) {
        const st = stops[state.nextStop % stops.length];
        const dist = track.forwardDist(state.s, st.s);
        if (dist < 0.5 && state.speedMs < 0.6) {
          state.speedMs = 0;
          state.servingStop = state.nextStop % stops.length;
          state.dwellLeft = st.dwellSec;
          state.nextStop = (state.nextStop + 1) % stops.length;
          return;
        }
        const brake = Math.sqrt(Math.max(0, 2 * SERVICE_DECEL * (dist - 0.5)));
        target = Math.min(target, brake);
      }

      if (state.speedMs < target) {
        state.speedMs = Math.min(target, state.speedMs + ACCEL * cdt);
      } else {
        state.speedMs = Math.max(target, state.speedMs - SERVICE_DECEL * cdt);
      }
      state.s = track.wrapS(state.s + state.speedMs * cdt);
    },
  };
  return state;
}
