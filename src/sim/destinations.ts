import type { RouteId, RouteSpec } from '../types';
import { ROUTE_SPECS } from './routes';
import type { RouteTrackBundle } from './network';
import type { TrackSpline } from './track';

/**
 * Trams with an electronic LED destination board (ТК-04 «Импульс», СТК-002) show the NEXT terminus
 * and switch to the following one as soon as they reach a terminus. Older trams (ТК-01, ТС-02, АО-88…)
 * carry a paper placard listing ALL of the route's termini instead.
 */
const LED_DEST_TRAMS = new Set<string>(['tk04', 'stk002', 'stk002_dirty']);

/** Distance (m) before a terminus at which the board already flips to the next one */
const TERMINUS_REACHED_M = 6;

export interface RouteTerminus {
  id: string;
  label: string;
  /** Arc length (m) of this terminus along the route's main loop track */
  s: number;
}

const terminiCache = new Map<RouteId, RouteTerminus[]>();

/** Route termini (kind === 'terminus' start points), ordered by arc length along the route loop */
export function getRouteTermini(spec: RouteSpec): RouteTerminus[] {
  const cached = terminiCache.get(spec.id);
  if (cached) return cached;
  if (!spec.stops || spec.stops.length === 0) return [];
  const out: RouteTerminus[] = [];
  for (const sp of spec.startPoints) {
    if (sp.kind !== 'terminus' || !sp.stopId) continue;
    if (out.some((t) => t.id === sp.stopId)) continue;
    let best = Infinity;
    for (const st of spec.stops) {
      if (st.id === sp.stopId && st.s !== undefined && st.s < best) best = st.s;
    }
    if (!Number.isFinite(best)) continue;
    out.push({ id: sp.stopId, label: sp.label, s: best });
  }
  out.sort((a, b) => a.s - b.s);
  terminiCache.set(spec.id, out);
  return out;
}

/** Next terminus ahead of arc length s on a loop of length L (first one not yet reached) */
export function nextTerminus(termini: RouteTerminus[], s: number, L: number): RouteTerminus | null {
  if (termini.length === 0 || L <= 0) return null;
  let best: RouteTerminus | null = null;
  let bestD = Infinity;
  for (const t of termini) {
    const d = (((t.s - s) % L) + L) % L;
    if (d <= TERMINUS_REACHED_M) continue;
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best ?? termini[0];
}

/** Maps a physical track back to its route (main loop or the reversed oncoming track) */
function resolveRouteForTrack(
  bundles: Map<RouteId, RouteTrackBundle>,
  track: TrackSpline,
  hint?: RouteId
): { routeId: RouteId; reversed: boolean } | null {
  const check = (id: RouteId): { routeId: RouteId; reversed: boolean } | null => {
    const b = bundles.get(id);
    if (!b) return null;
    if (b.mainTrack === track) return { routeId: id, reversed: false };
    if (b.oncomingTrack === track) return { routeId: id, reversed: true };
    return null;
  };
  if (hint) {
    const r = check(hint);
    if (r) return r;
  }
  for (const id of bundles.keys()) {
    const r = check(id);
    if (r) return r;
  }
  return null;
}

/**
 * Destination text (UPPERCASE) for a tram at arc length s on `track`, or null when the track is not a
 * route loop (depot pull-out, connector turnout, …) so callers keep the previous label.
 */
export function destinationLabelForTrack(
  bundles: Map<RouteId, RouteTrackBundle>,
  track: TrackSpline,
  s: number,
  hint?: RouteId
): string | null {
  const r = resolveRouteForTrack(bundles, track, hint);
  if (!r) return null;
  const termini = getRouteTermini(ROUTE_SPECS[r.routeId]);
  if (termini.length === 0) return null;
  const L = track.totalLength;
  const onTrack = r.reversed ? termini.map((t) => ({ ...t, s: L - t.s })) : termini;
  const next = nextTerminus(onTrack, s, L);
  return next ? next.label.toUpperCase() : null;
}

export function isLedDestinationTram(tramId: string): boolean {
  return LED_DEST_TRAMS.has(tramId);
}

/** Label a tram is built with: next terminus for LED trams, all termini joined for placard trams */
export function initialDestinationLabel(tramId: string, routeId: RouteId, fallback: string): string {
  const termini = getRouteTermini(ROUTE_SPECS[routeId]);
  if (termini.length === 0) return fallback;
  if (isLedDestinationTram(tramId)) return termini[0].label.toUpperCase();
  return termini.map((t) => t.label.toUpperCase()).join(' · ');
}
