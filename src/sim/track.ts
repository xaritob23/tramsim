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
  /** Exact arc-length s coordinates of straight-chord polygonal contact-wire vertices (shared with buildCatenary) */
  public readonly wireAnchorSs: number[] = [];
  /** Exact 3D world-space positions of the straight-chord polygonal contact-wire vertices (0-resampling source of truth) */
  public readonly wireAnchorPts: THREE.Vector3[] = [];
  /** Exact snapped arc-length s coordinate for each pole index p (0..poleCount-1) */
  public readonly poleAnchorSs: number[] = [];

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
      speedCapKmh?: number;
      precomputed?: {
        samples: TrackSample[];
        totalLength: number;
        step: number;
        isOpen: boolean;
        wireAnchorSs?: number[];
        wireAnchorPts?: THREE.Vector3[];
        poleAnchorSs?: number[];
      };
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
      if (pc.wireAnchorSs && pc.wireAnchorSs.length >= 2) {
        this.wireAnchorSs.push(...pc.wireAnchorSs);
      }
      if (pc.wireAnchorPts && pc.wireAnchorPts.length >= 2) {
        for (let k = 0; k < pc.wireAnchorPts.length; k++) this.wireAnchorPts.push(pc.wireAnchorPts[k].clone());
      }
      if (pc.poleAnchorSs && pc.poleAnchorSs.length > 0) {
        this.poleAnchorSs.push(...pc.poleAnchorSs);
      }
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

    // Precompute weathered per-pole contact-wire height offsets, uneven stagger & slack span sag.
    // Heights stay strictly piecewise-linear (taut straight chords!) between consecutive poles,
    // while breaking sharply in height/stagger at each beat-up support — fading cleanly to 0 at
    // bridges, turnouts, depots & open-edge junctions so all seams & frogs align to 0.00 mm.
    const poleHash = (p: number, salt: number): number => {
      const x = Math.sin((p + 1) * 127.1 + seed * 311.7 + salt * 74.7) * 43758.5453123;
      return (x - Math.floor(x)) * 2 - 1; // [-1, 1]
    };
    const poleWireYOff = new Float32Array(this.poleCount + 1);
    const poleWireDx = new Float32Array(this.poleCount + 1);
    const spanWireSag = new Float32Array(this.poleCount);
    const poleIsRigid = new Uint8Array(this.poleCount + 1);

    for (let p = 0; p <= this.poleCount; p++) {
      if (!isOpen && p === this.poleCount) continue;
      const sP = Math.min(totalLength, p * this.poleSpacing);
      const uP = totalLength > 1e-4 ? sP / totalLength : 0;
      const idxP = Math.min(count - 1, Math.round(uP * (count - 1)));
      const currP = rawPos[idxP];
      const prevP = rawPos[isOpen ? Math.max(0, idxP - 1) : (idxP - 1 + count) % count];
      const nextP = rawPos[isOpen ? Math.min(count - 1, idxP + 1) : (idxP + 1) % count];
      const fx = nextP.x - prevP.x;
      const fz = nextP.z - prevP.z;
      const fl = Math.hypot(fx, fz) || 1;
      const rawP = classifyRoutePoint(
        options?.classifyRouteId ?? route.id,
        currP.x,
        currP.y,
        currP.z,
        uP,
        (isReverse ? -fx : fx) / fl,
        (isReverse ? -fz : fz) / fl
      );
      const isRigidCls = (c: { surface: string; zone: string }) =>
        c.surface === 'bridge' || c.surface === 'canal_bridge' || c.zone === 'bridge' || c.zone === 'depot';
      let rigid = isTurnout || isRigidCls(rawP);
      if (!rigid) {
        // Also lock poles immediately flanking a bridge/canal_bridge portal so the span entering the bridge is flat at 5.55 m
        for (const ds of [-this.poleSpacing * 0.6, this.poleSpacing * 0.6]) {
          const sN = isOpen ? THREE.MathUtils.clamp(sP + ds, 0, totalLength) : ((sP + ds) % totalLength + totalLength) % totalLength;
          const uN = totalLength > 1e-4 ? sN / totalLength : 0;
          const idxN = Math.min(count - 1, Math.round(uN * (count - 1)));
          const cN = rawPos[idxN];
          const clsN = classifyRoutePoint(options?.classifyRouteId ?? route.id, cN.x, cN.y, cN.z, uN, (isReverse ? -fx : fx) / fl, (isReverse ? -fz : fz) / fl);
          if (isRigidCls(clsN)) { rigid = true; break; }
        }
      }
      if (rigid) poleIsRigid[p] = 1;
      const pEndFade = isOpen ? Math.min(1, sP / 28, (totalLength - sP) / 28) : 1;
      if (rigid || pEndFade <= 0.001) {
        poleWireYOff[p] = 0;
        poleWireDx[p] = 0;
        continue;
      }

      // Zone wear profile: old/neglected districts hang noticeably lower & jump more sharply from pole to pole
      const z = options?.forceForest && currP.x < -630 ? 'forest' : rawP.zone;
      let bias = -0.06;
      let amp = 0.34;
      let dxAmp = 0.21;
      let dropChance = 0.16;
      if (z === 'alley') {
        bias = -0.34;
        amp = 0.24;
        dxAmp = 0.22;
        dropChance = 0.22;
      } else if (z === 'bazaar' || z === 'docks' || z === 'forest' || z === 'village' || z === 'canal') {
        bias = -0.14;
        amp = 0.42;
        dxAmp = 0.25;
        dropChance = 0.26;
      } else if (z === 'esplanade' || z === 'highway') {
        bias = 0.02;
        amp = 0.26;
        dxAmp = 0.18;
        dropChance = 0.08;
      }

      // 50% broad neighborhood drift + 50% abrupt per-pole settlement/bad-repair jump
      const wave =
        Math.sin(p * 0.46 + seed * 1.9) * 0.65 +
        Math.cos(p * 0.21 - seed * 0.7) * 0.35;
      const jitter = poleHash(p, 1.3);
      const dipRoll = poleHash(p, 4.9);
      const suddenDip = dipRoll > 1 - dropChance * 2 ? -0.18 - (poleHash(p, 7.1) * 0.5 + 0.5) * 0.14 : 0;
      const suddenLift = z !== 'alley' && dipRoll < -0.76 ? 0.14 + (poleHash(p, 8.3) * 0.5 + 0.5) * 0.14 : 0;
      const rawOff = bias + (wave * 0.5 + jitter * 0.5) * amp + suddenDip + suddenLift;
      // Keep well inside all 8 trams' roof/collector envelopes: [4.90 m .. 5.97 m] (alley capped <= 5.45 m under garlands)
      const maxOff = z === 'alley' ? -0.10 : 0.42;
      poleWireYOff[p] = THREE.MathUtils.clamp(rawOff, -0.65, maxOff) * pEndFade;

      // Uneven alternating stagger (zigzag) + crooked pole drift so wire wanders realistically under pantograph pan
      const alt = p % 2 === 0 ? 1 : -1;
      const rawDx = alt * dxAmp * (0.48 + (poleHash(p, 2.7) * 0.5 + 0.5) * 0.52) + poleHash(p, 6.2) * 0.07;
      poleWireDx[p] = THREE.MathUtils.clamp(rawDx, -0.26, 0.26) * pEndFade;
    }

    // Soften poles immediately adjacent to rigid bridges/turnouts and limit max adjacent-pole grade step to 0.48 m
    for (let p = 0; p <= this.poleCount; p++) {
      if (!isOpen && p === this.poleCount) continue;
      const pPrev = isOpen ? Math.max(0, p - 1) : (p - 1 + this.poleCount) % this.poleCount;
      const pNext = isOpen ? Math.min(this.poleCount, p + 1) : (p + 1) % this.poleCount;
      if (!poleIsRigid[p] && (poleIsRigid[pPrev] || poleIsRigid[pNext])) {
        poleWireYOff[p] *= 0.4;
        poleWireDx[p] *= 0.4;
      }
    }
    const maxStepY = 0.48;
    for (let pass = 0; pass < 3; pass++) {
      for (let p = 0; p < this.poleCount; p++) {
        const pn = !isOpen && p + 1 === this.poleCount ? 0 : p + 1;
        const diff = poleWireYOff[pn] - poleWireYOff[p];
        if (Math.abs(diff) > maxStepY) {
          const excess = (Math.abs(diff) - maxStepY) * 0.5 * Math.sign(diff);
          if (!poleIsRigid[p] && !(isOpen && p === 0)) poleWireYOff[p] += excess;
          if (!poleIsRigid[pn] && !(isOpen && pn === this.poleCount)) poleWireYOff[pn] -= excess;
        }
      }
    }
    if (!isOpen) {
      poleWireYOff[this.poleCount] = poleWireYOff[0];
      poleWireDx[this.poleCount] = poleWireDx[0];
    }
    for (let p = 0; p < this.poleCount; p++) {
      if (isTurnout || poleIsRigid[p] || poleIsRigid[p + 1]) {
        spanWireSag[p] = 0.014;
      } else {
        const r = poleHash(p, 9.4) * 0.5 + 0.5; // [0, 1]
        // Most spans remain taut (3..5.5 cm); ~22% slack/worn spans droop noticeably (7.5..11.5 cm)
        spanWireSag[p] = r > 0.78 ? 0.075 + ((r - 0.78) / 0.22) * 0.04 : 0.025 + r * 0.038;
      }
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
      if (options?.speedCapKmh) speedLimit = Math.min(speedLimit, options.speedCapKmh);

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

      // Piecewise-linear weathered contact wire between poles (uneven support heights + crooked stagger + worn slack sag)
      const pIdx = Math.min(this.poleCount - 1, Math.floor(s / this.poleSpacing));
      const poleFrac = THREE.MathUtils.clamp((s - pIdx * this.poleSpacing) / this.poleSpacing, 0, 1);
      const yOff = THREE.MathUtils.lerp(poleWireYOff[pIdx], poleWireYOff[pIdx + 1], poleFrac);
      const wireDx = THREE.MathUtils.lerp(poleWireDx[pIdx], poleWireDx[pIdx + 1], poleFrac);
      const sag = Math.sin(poleFrac * Math.PI) * spanWireSag[pIdx] * (isOpen ? endFade : 1);
      const wireY = curr.y + WIRE_BASE_HEIGHT + yOff - sag;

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
        enforceSpeedKmh: options?.speedCapKmh,
        wireY,
        wireDx,
        jointIndex,
      };
    }

    // Snap wireY & wireDx onto the exact straight polygonal chords drawn by buildCatenary
    // so pantographs, bows and trolley poles track the broken wire instead of the smooth spline.
    this.bakePolygonalWire();
  }

  public bakePolygonalWire(): void {
    if (this.count < 2 || this.totalLength < 0.25) return;
    const rawSample = (sIn: number) => {
      const s = this.isOpen
        ? THREE.MathUtils.clamp(sIn, 0, this.totalLength)
        : ((sIn % this.totalLength) + this.totalLength) % this.totalLength;
      const fi = s / this.step;
      const i0 = Math.min(this.count - 1, Math.floor(fi));
      const i1 = this.isOpen ? Math.min(this.count - 1, i0 + 1) : (i0 + 1) % this.count;
      const t = fi - i0;
      const a = this.samples[i0];
      const b = this.samples[i1];
      const bx = THREE.MathUtils.lerp(a.basePos.x, b.basePos.x, t);
      const bz = THREE.MathUtils.lerp(a.basePos.z, b.basePos.z, t);
      const rx = THREE.MathUtils.lerp(a.right.x, b.right.x, t);
      const rz = THREE.MathUtils.lerp(a.right.z, b.right.z, t);
      const rl = Math.hypot(rx, rz) || 1;
      const dx = THREE.MathUtils.lerp(a.wireDx, b.wireDx, t);
      const wy = THREE.MathUtils.lerp(a.wireY, b.wireY, t);
      return { x: bx + (rx / rl) * dx, y: wy, z: bz + (rz / rl) * dx };
    };

    const snapS = (sVal: number, isEnd = false): number => {
      if (this.isOpen && isEnd) return this.samples[this.count - 1].s;
      const idx = THREE.MathUtils.clamp(Math.round(sVal / this.step), 0, this.count - 1);
      return this.samples[idx].s;
    };

    // Snap every pole registration s once so buildCatenary poles & wire vertices share the exact same s (0.00 mm saddle gap!)
    this.poleAnchorSs.length = 0;
    for (let p = 0; p < this.poleCount; p++) {
      this.poleAnchorSs.push(snapS(p * this.poleSpacing, false));
    }

    const anchorSs: number[] = [];
    const pushAnchor = (sVal: number) => {
      if (anchorSs.length === 0 || sVal > anchorSs[anchorSs.length - 1] + 1e-4) {
        anchorSs.push(sVal);
      }
    };
    const subdivide = (s0: number, s1: number, depth: number) => {
      const len = s1 - s0;
      if (len > 8.5 && depth < 4) {
        const p0 = rawSample(s0);
        const p1 = rawSample(s1);
        const midS = snapS((s0 + s1) * 0.5, false);
        if (midS > s0 + 0.5 && midS < s1 - 0.5) {
          const pm = rawSample(midS);
          const latSag = Math.hypot(pm.x - (p0.x + p1.x) * 0.5, pm.z - (p0.z + p1.z) * 0.5);
          const vertSag = Math.abs(pm.y - (p0.y + p1.y) * 0.5);
          if (latSag > 0.26 || vertSag > 0.065) {
            subdivide(s0, midS, depth + 1);
            subdivide(midS, s1, depth + 1);
            return;
          }
        }
      }
      pushAnchor(s0);
    };

    for (let p = 0; p < this.poleCount; p++) {
      const s0 = this.poleAnchorSs[p];
      const s1 = p < this.poleCount - 1 ? this.poleAnchorSs[p + 1] : this.isOpen ? snapS(this.totalLength, true) : this.totalLength;
      if (s1 - s0 < 0.25) {
        pushAnchor(s0);
        continue;
      }
      subdivide(s0, s1, 0);
    }
    if (anchorSs.length === 0) pushAnchor(0);
    if (this.isOpen) {
      const sEnd = snapS(this.totalLength, true);
      if (sEnd - anchorSs[anchorSs.length - 1] > 0.02) {
        anchorSs.push(sEnd);
      } else {
        anchorSs[anchorSs.length - 1] = sEnd;
      }
    }
    if (anchorSs.length < 2) return;

    const anchorPts = anchorSs.map((s) => rawSample(s));
    this.wireAnchorSs.length = 0;
    this.wireAnchorPts.length = 0;
    for (let k = 0; k < anchorSs.length; k++) {
      this.wireAnchorSs.push(anchorSs[k]);
      this.wireAnchorPts.push(new THREE.Vector3(anchorPts[k].x, anchorPts[k].y, anchorPts[k].z));
    }

    const segCount = this.isOpen ? anchorSs.length - 1 : anchorSs.length;
    let segIdx = 0;
    for (let i = 0; i < this.count; i++) {
      const smp = this.samples[i];
      const s = smp.s;
      while (segIdx + 1 < segCount && s >= anchorSs[segIdx + 1]) {
        segIdx++;
      }
      const s0 = anchorSs[segIdx];
      const s1 = segIdx + 1 < anchorSs.length ? anchorSs[segIdx + 1] : this.totalLength;
      const p0 = anchorPts[segIdx];
      const p1 = segIdx + 1 < anchorPts.length ? anchorPts[segIdx + 1] : anchorPts[0];
      const cdx = p1.x - p0.x;
      const cdy = p1.y - p0.y;
      const cdz = p1.z - p0.z;
      const fx = smp.forward.x;
      const fz = smp.forward.z;
      const denom = cdx * fx + cdz * fz;
      let t: number;
      if (Math.abs(denom) > 1e-4) {
        t = ((smp.basePos.x - p0.x) * fx + (smp.basePos.z - p0.z) * fz) / denom;
      } else {
        t = (s - s0) / Math.max(1e-4, s1 - s0);
      }
      t = THREE.MathUtils.clamp(t, 0, 1);
      const wx = p0.x + cdx * t;
      const wy = p0.y + cdy * t;
      const wz = p0.z + cdz * t;
      smp.wireY = wy;
      smp.wireDx = (wx - smp.basePos.x) * smp.right.x + (wz - smp.basePos.z) * smp.right.z;
    }
  }

  public sampleAtIndex(index: number): TrackSample {
    return this.samples[index];
  }

  /**
   * Sample the exact 3D straight-chord polygonal contact wire polyline rendered by buildCatenary
   * (zero resampling loss across concatenated edges or sharp chord kinks!).
   */
  public sampleWire(sIn: number, outPos: THREE.Vector3, outTan?: THREE.Vector3): THREE.Vector3 {
    if (this.isOpen) {
      if (sIn < 0 && this.bridgeFrom) {
        return this.bridgeFrom.track.sampleWire(this.bridgeFrom.s + sIn, outPos, outTan);
      }
      if (sIn > this.totalLength && this.bridgeTo) {
        return this.bridgeTo.track.sampleWire(this.bridgeTo.s + (sIn - this.totalLength), outPos, outTan);
      }
    }
    const ss = this.wireAnchorSs;
    const pts = this.wireAnchorPts;
    const n = ss.length;
    if (n < 2 || pts.length !== n) {
      const sm = this.sample(sIn);
      outPos.set(sm.basePos.x + sm.right.x * sm.wireDx, sm.wireY, sm.basePos.z + sm.right.z * sm.wireDx);
      if (outTan) outTan.copy(sm.forward).normalize();
      return outPos;
    }
    const s = this.isOpen ? THREE.MathUtils.clamp(sIn, 0, this.totalLength) : this.wrapS(sIn);
    if (this.isOpen) {
      if (s <= ss[0]) {
        outPos.copy(pts[0]);
        if (outTan) outTan.subVectors(pts[1], pts[0]).normalize();
        return outPos;
      }
      if (s >= ss[n - 1]) {
        outPos.copy(pts[n - 1]);
        if (outTan) outTan.subVectors(pts[n - 1], pts[n - 2]).normalize();
        return outPos;
      }
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (ss[mid] <= s) lo = mid;
        else hi = mid;
      }
      const span = Math.max(1e-6, ss[lo + 1] - ss[lo]);
      const t = (s - ss[lo]) / span;
      outPos.lerpVectors(pts[lo], pts[lo + 1], t);
      if (outTan) {
        outTan.subVectors(pts[lo + 1], pts[lo]);
        const l = outTan.length();
        if (l > 1e-6) outTan.multiplyScalar(1 / l);
      }
      return outPos;
    } else {
      // Closed polyline wrapping from ss[n-1] -> totalLength (pts[0])
      let lo = 0;
      if (s >= ss[n - 1]) {
        lo = n - 1;
      } else {
        let hi = n - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (ss[mid] <= s) lo = mid;
          else hi = mid;
        }
      }
      const next = (lo + 1) % n;
      const s0 = ss[lo];
      const s1 = lo === n - 1 ? this.totalLength : ss[lo + 1];
      const t = THREE.MathUtils.clamp((s - s0) / Math.max(1e-6, s1 - s0), 0, 1);
      outPos.lerpVectors(pts[lo], pts[next], t);
      if (outTan) {
        outTan.subVectors(pts[next], pts[lo]);
        const l = outTan.length();
        if (l > 1e-6) outTan.multiplyScalar(1 / l);
      }
      return outPos;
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
      enforceSpeedKmh: a.enforceSpeedKmh,
      wireY: a.wireY,
      wireDx: a.wireDx,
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
    res.enforceSpeedKmh = a.enforceSpeedKmh;
    res.wireY = THREE.MathUtils.lerp(a.wireY, b.wireY, t);
    res.wireDx = THREE.MathUtils.lerp(a.wireDx, b.wireDx, t);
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
  // Concatenate exact 3D polygonal contact-wire chord vertices verbatim (no resampling loss at corners/seams!)
  const wireAnchorSs: number[] = [];
  const wireAnchorPts: THREE.Vector3[] = [];
  for (let ei = 0; ei < edges.length; ei++) {
    const ed = edges[ei];
    const baseS = spans[ei].startS;
    if (ed.wireAnchorSs.length >= 2 && ed.wireAnchorPts.length === ed.wireAnchorSs.length) {
      for (let k = 0; k < ed.wireAnchorSs.length; k++) {
        const gs = baseS + ed.wireAnchorSs[k];
        if (gs >= totalLength - 1e-4 && wireAnchorSs.length > 0) continue;
        if (wireAnchorSs.length === 0 || gs > wireAnchorSs[wireAnchorSs.length - 1] + 1e-4) {
          wireAnchorSs.push(gs);
          wireAnchorPts.push(ed.wireAnchorPts[k].clone());
        }
      }
    }
  }
  const spline = new TrackSpline([], route, {
    precomputed: { samples, totalLength, step, isOpen: false, wireAnchorSs, wireAnchorPts },
  });
  return { spline, spans };
}

/**
 * Build an exact reversed copy of an open TrackSpline so a bidirectional single-track
 * line shares the identical rail centerline and straight-chord overhead contact wire.
 */
export function reverseTrackSpline(src: TrackSpline, route: RouteSpec): TrackSpline {
  const n = src.count;
  const totalLength = src.totalLength;
  const samples: TrackSample[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = src.sampleAtIndex(n - 1 - i);
    const s = totalLength - a.s;
    samples[i] = {
      s,
      u: totalLength > 0 ? s / totalLength : 0,
      basePos: a.basePos.clone(),
      pos: a.pos.clone(),
      forward: a.forward.clone().negate(),
      right: a.right.clone().negate(),
      up: a.up.clone(),
      roll: -a.roll,
      dx: -a.dx,
      dy: a.dy,
      roughness: a.roughness,
      pitch: -a.pitch,
      curvature: -a.curvature,
      surface: a.surface,
      zone: a.zone,
      speedLimit: a.speedLimit,
      enforceSpeedKmh: a.enforceSpeedKmh,
      wireY: a.wireY,
      wireDx: -a.wireDx,
      jointIndex: a.jointIndex,
    };
  }
  const revAnchors = src.wireAnchorSs.length >= 2
    ? src.wireAnchorSs.slice().reverse().map((s) => totalLength - s)
    : undefined;
  const revPts = src.wireAnchorPts.length >= 2
    ? src.wireAnchorPts.slice().reverse().map((p) => p.clone())
    : undefined;
  const revPoles = src.poleAnchorSs.length > 0
    ? src.poleAnchorSs.slice().reverse().map((s) => totalLength - s)
    : undefined;
  return new TrackSpline([], route, {
    precomputed: {
      samples,
      totalLength,
      step: src.step,
      isOpen: src.isOpen,
      wireAnchorSs: revAnchors,
      wireAnchorPts: revPts,
      poleAnchorSs: revPoles,
    },
  });
}
