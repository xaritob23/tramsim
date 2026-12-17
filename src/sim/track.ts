import * as THREE from 'three';
import type { RouteId, RouteSpec, TrackSample, TrackSwitchDef } from '../types';
import { classifyRoutePoint, NO_SIGNAL_ZONES, TRACK_SWITCH_DEFS } from './routes';

export const TRACK_GAUGE = 1.435;
export const JOINT_SPACING = 12.5;
export const POLE_SPACING = 28.0;
export const WIRE_BASE_HEIGHT = 5.55;
export const DOUBLE_TRACK_OFFSET = 4.3;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** Deterministic smooth periodic pseudo-noise along a closed loop of angle theta in [0, 2pi) */
function periodicNoise(theta: number, seed: number, harmonics: number[]): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let i = 0; i < harmonics.length; i++) {
    const k = harmonics[i];
    const phase = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453;
    sum += Math.sin(theta * k + phase) * amp;
    norm += amp;
    amp *= 0.62;
  }
  return sum / norm;
}

export class TrackSpline {
  public readonly totalLength: number;
  public readonly step: number;
  public readonly samples: TrackSample[];
  public readonly count: number;
  public readonly poleSpacing: number;
  public readonly poleCount: number;
  public readonly jointCount: number;
  public readonly jointSpacing: number;
  /** True for open-ended turnout connecting tracks between two routes */
  public readonly isOpen: boolean;
  /** Parent track/arc stitched smoothly at s < 0 on open connectors */
  public bridgeFrom?: { track: TrackSpline; s: number };
  /** Destination track/arc stitched smoothly at s > totalLength on open connectors */
  public bridgeTo?: { track: TrackSpline; s: number };

  constructor(
    points: THREE.Vector3[],
    route: RouteSpec,
    options?: {
      seed?: number;
      wearMultiplier?: number;
      isReverse?: boolean;
      stepM?: number;
      bezier?: THREE.CubicBezierCurve3;
      curve?: THREE.Curve<THREE.Vector3>;
      isOpen?: boolean;
      isTurnout?: boolean;
      bridgeFrom?: { track: TrackSpline; s: number };
      bridgeTo?: { track: TrackSpline; s: number };
      forceForest?: boolean;
      classifyRouteId?: RouteId;
      precomputed?: { samples: TrackSample[]; totalLength: number; step: number; isOpen: boolean };
    }
  ) {
    if (options?.precomputed) {
      const pc = options.precomputed;
      this.isOpen = pc.isOpen;
      this.samples = pc.samples;
      this.count = pc.samples.length;
      this.totalLength = pc.totalLength;
      this.step = pc.step;
      this.poleCount = Math.max(2, Math.round(pc.totalLength / POLE_SPACING));
      this.poleSpacing = pc.totalLength / this.poleCount;
      this.jointCount = Math.max(2, Math.round(pc.totalLength / JOINT_SPACING));
      this.jointSpacing = pc.totalLength / this.jointCount;
      this.bridgeFrom = options.bridgeFrom;
      this.bridgeTo = options.bridgeTo;
      return;
    }

    const isOpen = Boolean(options?.isOpen ?? options?.bezier);
    const isTurnout = Boolean(options?.isTurnout ?? options?.bezier);
    this.isOpen = isOpen;
    this.bridgeFrom = options?.bridgeFrom;
    this.bridgeTo = options?.bridgeTo;

    const curve: THREE.Curve<THREE.Vector3> =
      options?.curve ??
      options?.bezier ??
      new THREE.CatmullRomCurve3(points, !isOpen, 'catmullrom', 0.48);
    curve.arcLengthDivisions = isOpen ? Math.max(800, Math.round(curve.getLength() * 6)) : Math.max(4000, points.length * 160);
    const totalLength = curve.getLength();
    this.totalLength = totalLength;

    const targetStep = options?.stepM ?? 0.72;
    const count = isOpen
      ? Math.max(16, Math.round(totalLength / targetStep) + 1)
      : Math.max(300, Math.round(totalLength / targetStep));
    this.count = count;
    this.step = isOpen ? totalLength / Math.max(1, count - 1) : totalLength / count;

    // Integer pole & joint counts so catenary sag & joints wrap seamlessly at lap seam
    this.poleCount = Math.max(2, Math.round(totalLength / POLE_SPACING));
    this.poleSpacing = totalLength / this.poleCount;
    this.jointCount = Math.max(2, Math.round(totalLength / JOINT_SPACING));
    this.jointSpacing = totalLength / this.jointCount;

    const seed = options?.seed ?? 1.0;
    const wearMult = (options?.wearMultiplier ?? 1.0) * route.baseWear;
    const isReverse = options?.isReverse ?? false;

    // Harmonic counts scaled to track length so wavelength stays ~14m..85m
    const hBase = Math.max(6, Math.round(totalLength / 65));
    const hY = [hBase, hBase * 2 + 3, hBase * 4 + 7, hBase * 8 + 11, hBase * 13 + 5];
    const hX = [hBase - 1, hBase * 3 + 2, hBase * 6 + 5, hBase * 11 + 3];
    const hR = [hBase + 2, hBase * 3 + 5, hBase * 7 + 1, hBase * 12 + 9];

    // First pass: base positions & smooth frames
    const rawPos: THREE.Vector3[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const u = isOpen ? i / Math.max(1, count - 1) : i / count;
      rawPos[i] = curve.getPointAt(u);
    }

    // Second pass: tangents, curvature, defects
    this.samples = new Array(count);
    for (let i = 0; i < count; i++) {
      const prev = rawPos[isOpen ? Math.max(0, i - 1) : (i - 1 + count) % count];
      const curr = rawPos[i];
      const next = rawPos[isOpen ? Math.min(count - 1, i + 1) : (i + 1) % count];

      const forward = new THREE.Vector3().subVectors(next, prev);
      if (forward.lengthSq() < 1e-8) forward.set(0, 0, -1);
      else forward.normalize();
      const right = new THREE.Vector3().crossVectors(forward, WORLD_UP);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      else right.normalize();
      const up = new THREE.Vector3().crossVectors(right, forward).normalize();

      // Signed horizontal curvature over a wider window for smoothness
      const w = 6;
      const pA = rawPos[isOpen ? Math.max(0, i - w) : (i - w + count) % count];
      const pB = rawPos[isOpen ? Math.min(count - 1, i + w) : (i + w) % count];
      const tA = new THREE.Vector3(curr.x - pA.x, 0, curr.z - pA.z);
      const tB = new THREE.Vector3(pB.x - curr.x, 0, pB.z - curr.z);
      let curvature = 0;
      if (tA.lengthSq() > 1e-6 && tB.lengthSq() > 1e-6) {
        tA.normalize();
        tB.normalize();
        // cross.y in Three.js: positive = turning left (CCW)
        const crossY = tA.x * tB.z - tA.z * tB.x;
        const dot = THREE.MathUtils.clamp(tA.dot(tB), -1, 1);
        const dAngle = Math.atan2(crossY, dot);
        curvature = dAngle / (w * this.step);
      }

      const s = i * this.step;
      const u = isOpen ? i / Math.max(1, count - 1) : i / count;
      const rawCls = classifyRoutePoint(
        options?.classifyRouteId ?? route.id,
        curr.x,
        curr.y,
        curr.z,
        u,
        isReverse ? -forward.x : forward.x,
        isReverse ? -forward.z : forward.z
      );
      const cls = isTurnout
        ? {
            surface: options?.forceForest && curr.x < -605 ? ('grass' as const) : ('cobble' as const),
            zone: options?.forceForest && curr.x < -605 ? ('forest' as const) : rawCls.zone,
            speedLimit: 24,
            wear: 0.35,
          }
        : options?.forceForest && curr.x < -630
          ? {
              surface: 'grass' as const,
              zone: 'forest' as const,
              speedLimit: 32,
              wear: 1.25,
            }
          : rawCls;

      // Speed limit drops naturally on tight loops & broken segments
      let speedLimit = cls.speedLimit;
      const absK = Math.abs(curvature);
      if (absK > 0.022) speedLimit = Math.min(speedLimit, 18);
      else if (absK > 0.014) speedLimit = Math.min(speedLimit, 24);
      else if (absK > 0.008) speedLimit = Math.min(speedLimit, 30);

      // Track wear defects (subtly reduced on the rigid steel bridge span, extreme on bazaar/docks/college)
      const localWear = cls.wear * wearMult;
      const theta = u * Math.PI * 2;
      const patchMask = 0.55 + 0.45 * periodicNoise(theta, seed + 19.3, [3, 7, 13]);
      const effWear = localWear * patchMask;

      // Subtle authentic dips at bolted rail joints
      const jointFloat = s / this.jointSpacing;
      const jointIndex = Math.floor(jointFloat) % this.jointCount;
      const jFrac = jointFloat - Math.floor(jointFloat);
      const jDist = Math.min(jFrac, 1 - jFrac) * this.jointSpacing;
      const jointDip =
        jDist < 0.75
          ? -Math.cos((jDist / 0.75) * Math.PI * 0.5) * 0.016 * effWear
          : 0;

      // Keep vertical defect strictly bounded so rails always gleam cleanly above roadbed & bridge deck
      const isRigid = cls.surface === 'bridge' || cls.surface === 'canal_bridge';
      const dyRaw =
        periodicNoise(theta, seed + 1.7, hY) * (isRigid ? 0.008 : 0.018) * effWear +
        jointDip * (isRigid ? 0.4 : 0.75);
      const dy = isRigid
        ? THREE.MathUtils.clamp(dyRaw, -0.01, 0.014)
        : THREE.MathUtils.clamp(dyRaw, -0.02, 0.028);

      // Visible lateral crookedness/kink — makes rails unmistakably aged & wonky!
      const dxRaw =
        periodicNoise(theta, seed + 5.4, hX) * (isRigid ? 0.016 : 0.042) * effWear;
      const dx = isRigid
        ? THREE.MathUtils.clamp(dxRaw, -0.022, 0.022)
        : THREE.MathUtils.clamp(dxRaw, -0.062, 0.062);

      // Cross-level tilt / rocking roll (radians, ~1.4 deg on beat-up track!)
      const rollRaw =
        periodicNoise(theta, seed + 9.8, hR) * (isRigid ? 0.008 : 0.022) * effWear;
      const endFade = isOpen ? Math.min(1, s / 8, (totalLength - s) / 8) : 1;
      const roll =
        (isRigid
          ? THREE.MathUtils.clamp(rollRaw, -0.01, 0.01)
          : THREE.MathUtils.clamp(rollRaw, -0.024, 0.024)) * endFade;
      const fdx = dx * endFade;
      const fdy = dy * endFade;

      const pos = curr
        .clone()
        .addScaledVector(right, fdx)
        .addScaledVector(up, fdy);

      const roughness = THREE.MathUtils.clamp(effWear / 2.2, 0.12, 1.0);
      const pitch = Math.asin(THREE.MathUtils.clamp(forward.y, -0.5, 0.5));

      // Overhead wire sag between traction poles (tapers smoothly to match parent tracks at switch frogs!)
      const poleFrac = (s % this.poleSpacing) / this.poleSpacing;
      const sag = Math.sin(poleFrac * Math.PI) * 0.17 * (isOpen ? endFade : 1);
      const wireJitter = periodicNoise(theta, seed + 31.1, [hBase * 2, hBase * 5]) * 0.05 * endFade;
      const wireY = curr.y + WIRE_BASE_HEIGHT - sag + wireJitter;

      this.samples[i] = {
        s,
        u,
        basePos: curr,
        pos,
        forward,
        right,
        up,
        roll,
        dx: fdx,
        dy: fdy,
        roughness,
        pitch,
        curvature,
        surface: cls.surface,
        zone: cls.zone,
        speedLimit,
        wireY,
        jointIndex,
      };
    }
  }

  public wrapS(s: number): number {
    if (this.isOpen) return s;
    const m = s % this.totalLength;
    return m < 0 ? m + this.totalLength : m;
  }

  /** Forward arc distance from sA to sB in [0, totalLength) */
  public forwardDist(sA: number, sB: number): number {
    return this.wrapS(sB - sA);
  }

  /** Signed shortest arc distance from sA to sB in [-totalLength/2, +totalLength/2) */
  public signedDist(sA: number, sB: number): number {
    let d = this.wrapS(sB - sA);
    if (d >= this.totalLength * 0.5) d -= this.totalLength;
    return d;
  }

  /**
   * Smooths worn track defects (roughness, vertical dips, lateral kinks, cross-level roll)
   * around `centerS` — used by the СВ-04 rail grinder and emergency rail-weld repairs.
   * Returns total roughness removed across affected samples.
   */
  public repairRoughness(centerS: number, halfWidthM: number, retainFactor: number): number {
    if (this.isOpen) return 0;
    const ws = this.wrapS(centerS);
    const span = Math.ceil(halfWidthM / this.step);
    const centerIdx = Math.floor(ws / this.step) % this.count;
    const minRough = 0.12;
    let removed = 0;

    for (let di = -span; di <= span; di++) {
      const idx = (centerIdx + di + this.count) % this.count;
      const dist = Math.abs(di) * this.step;
      if (dist > halfWidthM) continue;
      const falloff = 0.5 * (1 + Math.cos((dist / Math.max(0.5, halfWidthM)) * Math.PI));
      const mult = THREE.MathUtils.lerp(1, retainFactor, falloff);
      const smp = this.samples[idx];
      const prevR = smp.roughness;
      smp.roughness = Math.max(minRough, smp.roughness * mult);
      smp.dy *= mult;
      smp.dx *= mult;
      smp.roll *= mult;
      smp.pos
        .copy(smp.basePos)
        .addScaledVector(smp.right, smp.dx)
        .addScaledVector(smp.up, smp.dy);
      removed += Math.max(0, prevR - smp.roughness);
    }
    return removed;
  }

  /** Fast linearly interpolated sample at arbitrary arc length s (stitched smoothly across open turnout ends!) */
  public sample(s: number, out?: TrackSample): TrackSample {
    if (this.isOpen) {
      if (s < 0 && this.bridgeFrom) {
        return this.bridgeFrom.track.sample(this.bridgeFrom.s + s, out);
      }
      if (s > this.totalLength && this.bridgeTo) {
        return this.bridgeTo.track.sample(this.bridgeTo.s + (s - this.totalLength), out);
      }
    }
    const ws = this.isOpen
      ? THREE.MathUtils.clamp(s, 0, this.totalLength)
      : this.wrapS(s);
    const f = ws / this.step;
    const i0 = this.isOpen
      ? Math.min(this.count - 2, Math.max(0, Math.floor(f)))
      : Math.floor(f) % this.count;
    const i1 = this.isOpen ? i0 + 1 : (i0 + 1) % this.count;
    const t = this.isOpen ? THREE.MathUtils.clamp(f - i0, 0, 1) : f - Math.floor(f);

    const a = this.samples[i0];
    const b = this.samples[i1];

    const res: TrackSample = out ?? {
      s: 0,
      u: 0,
      basePos: new THREE.Vector3(),
      pos: new THREE.Vector3(),
      forward: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      roll: 0,
      dx: 0,
      dy: 0,
      roughness: 0,
      pitch: 0,
      curvature: 0,
      surface: a.surface,
      zone: a.zone,
      speedLimit: a.speedLimit,
      wireY: a.wireY,
      jointIndex: a.jointIndex,
    };

    res.s = ws;
    res.u = ws / this.totalLength;
    res.basePos.lerpVectors(a.basePos, b.basePos, t);
    res.pos.lerpVectors(a.pos, b.pos, t);
    res.forward.lerpVectors(a.forward, b.forward, t).normalize();
    res.right.crossVectors(res.forward, WORLD_UP).normalize();
    res.up.crossVectors(res.right, res.forward).normalize();
    res.roll = THREE.MathUtils.lerp(a.roll, b.roll, t);
    res.dx = THREE.MathUtils.lerp(a.dx, b.dx, t);
    res.dy = THREE.MathUtils.lerp(a.dy, b.dy, t);
    res.roughness = THREE.MathUtils.lerp(a.roughness, b.roughness, t);
    res.pitch = THREE.MathUtils.lerp(a.pitch, b.pitch, t);
    res.curvature = THREE.MathUtils.lerp(a.curvature, b.curvature, t);
    res.surface = a.surface;
    res.zone = a.zone;
    res.speedLimit = a.speedLimit;
    res.wireY = THREE.MathUtils.lerp(a.wireY, b.wireY, t);
    res.jointIndex = a.jointIndex;
    return res;
  }

  /** Returns a parallel offset closed TrackSpline (e.g. -4.3m left & reversed for oncoming track) */
  public createOffsetTrack(
    offsetRight: number,
    reverse: boolean,
    route: RouteSpec,
    seed = 7.3
  ): TrackSpline {
    const stride = Math.max(4, Math.floor(this.count / 90));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < this.count; i += stride) {
      const smp = this.samples[i];
      pts.push(smp.basePos.clone().addScaledVector(smp.right, offsetRight));
    }
    if (reverse) pts.reverse();
    return new TrackSpline(pts, route, {
      seed,
      isReverse: reverse,
      stepM: 0.75,
    });
  }
}

export function buildRouteTracks(route: RouteSpec): {
  mainTrack: TrackSpline;
  oncomingTrack: TrackSpline | null;
} {
  const pts = route.controlPoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const mainTrack = new TrackSpline(pts, route, { seed: 3.14 });

  // Populate exact arc length `s` on stops & signals, nudging off bridge/viaduct if needed
  for (const stop of route.stops) {
    let s = mainTrack.wrapS(stop.u * mainTrack.totalLength);
    let smp = mainTrack.sample(s);
    if (
      smp.surface === 'bridge' ||
      smp.surface === 'viaduct' ||
      smp.surface === 'canal_bridge'
    ) {
      // Search nearest flat/street location within ±180m
      for (let d = 5; d <= 200; d += 5) {
        const sBack = mainTrack.wrapS(s - d);
        const sb = mainTrack.sample(sBack);
        if (
          sb.surface !== 'bridge' &&
          sb.surface !== 'viaduct' &&
          sb.surface !== 'canal_bridge'
        ) {
          s = sBack;
          break;
        }
        const sFwd = mainTrack.wrapS(s + d);
        const sf = mainTrack.sample(sFwd);
        if (
          sf.surface !== 'bridge' &&
          sf.surface !== 'viaduct' &&
          sf.surface !== 'canal_bridge'
        ) {
          s = sFwd;
          break;
        }
      }
    }
    stop.s = s;
  }

  // Sort stops by ascending s
  route.stops.sort((a, b) => (a.s ?? 0) - (b.s ?? 0));

  // Hard guard: never allow traffic signals in parks, forest, promenades, bridges, canals, or viaducts!
  route.signals = route.signals.filter((sig) => {
    const s = mainTrack.wrapS(sig.u * mainTrack.totalLength);
    const smp = mainTrack.sample(s);
    if (NO_SIGNAL_ZONES.has(smp.zone)) return false;
    if (
      smp.surface === 'bridge' ||
      smp.surface === 'viaduct' ||
      smp.surface === 'canal_bridge' ||
      smp.surface === 'grass'
    ) {
      return false;
    }
    sig.s = s;
    return true;
  });

  // On wide city loops, create parallel inner oncoming track on the LEFT (-4.3m, reversed = CW)
  // On dogbone route4 and single-track forest route12, there is NO duplicate parallel inner track!
  const oncomingTrack =
    route.isDogbone || route.isSingleTrack
      ? null
      : mainTrack.createOffsetTrack(-DOUBLE_TRACK_OFFSET, true, route, 11.7);

  return { mainTrack, oncomingTrack };
}

/** Evaluates a traffic signal color at simulation time tSec */
export function getSignalAspect(
  cycleSec: number,
  phaseSec: number,
  tSec: number
): 'green' | 'yellow' | 'red' {
  const t = (tSec + phaseSec) % cycleSec;
  const greenDur = cycleSec * 0.62;
  const yellowDur = 2.6;
  if (t < greenDur) return 'green';
  if (t < greenDur + yellowDur) return 'yellow';
  return 'red';
}

export interface TrackSwitchLink {
  def: TrackSwitchDef;
  fromS: number;
  toS: number;
  /** True tangent-matched open connector TrackSpline (stitched to fromTrack & toTrack at both ends!) */
  track: TrackSpline;
  /** Exact visual side of divergence relative to continuing straight on fromTrack (+1 right, -1 left) */
  turnSide: -1 | 1;
  /** Current switch setting: false = straight on fromRoute, true = divert onto connector */
  diverging: boolean;
  /** Smoothly animated blade tongue angle fraction [0..1] */
  bladeProgress: number;
}

/** Build all interactive tangent-matched connecting tracks & switches across the 6-route network */
export function buildTrackNetwork(
  bundles: Map<RouteId, { spec: RouteSpec; mainTrack: TrackSpline; oncomingTrack: TrackSpline | null }>
): TrackSwitchLink[] {
  const links: TrackSwitchLink[] = [];
  for (let idx = 0; idx < TRACK_SWITCH_DEFS.length; idx++) {
    const def = TRACK_SWITCH_DEFS[idx];
    const bFrom = bundles.get(def.fromRoute);
    const bTo = bundles.get(def.toRoute);
    if (!bFrom || !bTo) continue;
    const fromS = bFrom.mainTrack.wrapS(def.fromU * bFrom.mainTrack.totalLength);
    const toS = bTo.mainTrack.wrapS(def.toU * bTo.mainTrack.totalLength);
    const sA = bFrom.mainTrack.sample(fromS);
    const sB = bTo.mainTrack.sample(toS);
    const p0 = sA.basePos.clone();
    const p3 = sB.basePos.clone();
    const dist = p0.distanceTo(p3);
    const f0 = sA.forward.clone().setY(0).normalize();
    const f1 = sB.forward.clone().setY(0).normalize();
    const h = dist * def.handleFrac;
    const p1 = p0.clone().addScaledVector(f0, h);
    const p2 = p3.clone().addScaledVector(f1, -h);
    const bezier = new THREE.CubicBezierCurve3(p0, p1, p2, p3);

    const track = new TrackSpline([], bFrom.spec, {
      seed: 41.3 + idx * 7.7,
      wearMultiplier: 0.45,
      stepM: 0.72,
      bezier,
      bridgeFrom: { track: bFrom.mainTrack, s: fromS },
      bridgeTo: { track: bTo.mainTrack, s: toS },
      forceForest: def.isForest,
    });

    // True lateral divergence direction at 10 m past the switch toe
    const probeMain = bFrom.mainTrack.sample(fromS + 10).basePos;
    const probeDiv = track.sample(10).basePos;
    const delta = probeDiv.clone().sub(probeMain);
    const lat = delta.x * sA.right.x + delta.z * sA.right.z;
    const turnSide: -1 | 1 = lat >= 0 ? 1 : -1;

    links.push({
      def,
      fromS,
      toS,
      track,
      turnSide,
      diverging: false,
      bladeProgress: 0,
    });
  }
  return links;
}

/** Concatenates an ordered closed cycle of open TrackSpline edges into one exact shared-coordinate closed TrackSpline */
export function concatClosedEdges(
  edges: TrackSpline[],
  route: RouteSpec,
  targetStep = 0.72
): { spline: TrackSpline; spans: { startS: number; endS: number }[] } {
  const spans: { startS: number; endS: number }[] = [];
  let totalLength = 0;
  for (const e of edges) {
    spans.push({ startS: totalLength, endS: totalLength + e.totalLength });
    totalLength += e.totalLength;
  }
  const count = Math.max(200, Math.round(totalLength / targetStep));
  const step = totalLength / count;
  const samples: TrackSample[] = new Array(count);
  let eIdx = 0;
  for (let i = 0; i < count; i++) {
    const gs = i * step;
    while (eIdx < edges.length - 1 && gs >= spans[eIdx].endS) eIdx++;
    const localS = gs - spans[eIdx].startS;
    const smp = edges[eIdx].sample(localS);
    samples[i] = {
      ...smp,
      basePos: smp.basePos.clone(),
      pos: smp.pos.clone(),
      forward: smp.forward.clone(),
      right: smp.right.clone(),
      up: smp.up.clone(),
      s: gs,
      u: gs / totalLength,
    };
  }
  const spline = new TrackSpline([], route, {
    precomputed: { samples, totalLength, step, isOpen: false },
  });
  return { spline, spans };
}
