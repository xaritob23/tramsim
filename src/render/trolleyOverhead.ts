import * as THREE from 'three';
import type { TrackSpline } from '../sim/track';
import type { CollectorRig } from './tramBuilder';

/**
 * Trolleybus overhead: one pair of contact wires (no messenger level), support poles
 * on the outer shoulder and the trolley-pole tracking that follows the pair.
 */

/** Half distance between the two contact wires, centred on the lane (m) */
export const WIRE_HALF_GAP = 0.4;
/** Spacing of support poles along the route (m) */
export const POLE_STEP = 30;
/** Lateral offset of a support pole from the lane centre (m) */
const POLE_OFFSET = 6.2;
/** Pole top above the contact wire (m) */
const POLE_TOP_ABOVE_WIRE = 0.35;
/** Height of the contact head above the wire (same as the tram pole shoe) */
const TIP_OFF_Y = 0.078;
/** Elevation hinge height above the pivot (m), and its offset from the turret axis (m) */
const HINGE_LOCAL_Y = 0.24;
const HINGE_OFF_Z = 0.02;

export interface TrolleyOverhead {
  root: THREE.Group;
  poleCount: number;
  /**
   * Contact point of wire `side` (-1 left, +1 right) at arc length s.
   * Left and right are relative to the direction of travel.
   */
  wireAt(s: number, side: -1 | 1, out?: THREE.Vector3): THREE.Vector3;
}

const WIRE_STEP = 0.5;

export function buildTrolleyOverhead(track: TrackSpline): TrolleyOverhead {
  const root = new THREE.Group();
  root.name = 'trolleyOverhead';
  const L = track.totalLength;

  const wireAt = (s: number, side: -1 | 1, out = new THREE.Vector3()): THREE.Vector3 => {
    track.sampleWire(s, out);
    const smp = track.sample(s);
    const rl = Math.hypot(smp.right.x, smp.right.z) || 1;
    out.x += (smp.right.x / rl) * side * WIRE_HALF_GAP;
    out.z += (smp.right.z / rl) * side * WIRE_HALF_GAP;
    return out;
  };

  // Wires: two polylines (one per side) sampled densely along the route
  const wireMat = new THREE.LineBasicMaterial({ color: '#1b1a18' });
  const nW = Math.ceil(L / WIRE_STEP);
  for (const side of [-1, 1] as const) {
    const arr = new Float32Array((nW + 2) * 3);
    const p = new THREE.Vector3();
    for (let k = 0; k <= nW + 1; k++) {
      const s = Math.min(L, k * WIRE_STEP);
      wireAt(s, side, p);
      arr[k * 3] = p.x;
      arr[k * 3 + 1] = p.y;
      arr[k * 3 + 2] = p.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const line = new THREE.Line(geo, wireMat);
    line.frustumCulled = false;
    root.add(line);
  }

  // Support poles on the outer shoulder, each with a cantilever to the wire pair
  const poleMat = new THREE.MeshStandardMaterial({ color: '#465047', roughness: 0.86, metalness: 0.55 });
  const armMat = new THREE.MeshStandardMaterial({ color: '#3a3f3a', roughness: 0.7, metalness: 0.5 });
  const poleCount = Math.max(1, Math.floor(L / POLE_STEP));
  const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6), mat);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.castShadow = true;
    return m;
  };

  for (let k = 0; k < poleCount; k++) {
    const s = k * POLE_STEP;
    const smp = track.sample(s);
    const rl = Math.hypot(smp.right.x, smp.right.z) || 1;
    const rx = smp.right.x / rl;
    const rz = smp.right.z / rl;
    const side = outerSide(track, s, rx, rz, L);
    const px = smp.basePos.x + rx * side * POLE_OFFSET;
    const pz = smp.basePos.z + rz * side * POLE_OFFSET;
    const centre = track.sampleWire(s, new THREE.Vector3());
    const ground = smp.basePos.y;
    const topY = centre.y + POLE_TOP_ABOVE_WIRE;

    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.15, topY - ground, 8),
      poleMat
    );
    shaft.position.set(px, (topY + ground) * 0.5, pz);
    shaft.castShadow = true;
    root.add(shaft);

    const top = new THREE.Vector3(px, topY, pz);
    root.add(bar(top, centre, 0.06, armMat));
    // Steady cross-piece: its ends carry the two wires
    const wL = wireAt(s, -1);
    const wR = wireAt(s, 1);
    root.add(bar(wL, wR, 0.045, armMat));
  }

  return { root, poleCount, wireAt };
}

/** Pole side: the one farther from other passes of the route (outer shoulder). */
function outerSide(track: TrackSpline, s: number, rx: number, rz: number, L: number): -1 | 1 {
  const base = track.sample(s).basePos;
  const score = (sg: number): number => {
    const px = base.x + rx * sg * POLE_OFFSET;
    const pz = base.z + rz * sg * POLE_OFFSET;
    let best = Infinity;
    for (let i = 0; i < track.samples.length; i += 2) {
      const smp = track.samples[i];
      let d = Math.abs(smp.s - s);
      d = Math.min(d, L - d);
      if (d < 40) continue;
      const dx = smp.basePos.x - px;
      const dz = smp.basePos.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return best;
  };
  return score(1) >= score(-1) ? 1 : -1;
}

const _hinge = new THREE.Vector3();
const _hingeLocal = new THREE.Vector3();
const _wire = new THREE.Vector3();
const _local = new THREE.Vector3();

/**
 * Elevation hinge in pivot-local frame for a given turret yaw. The hinge sits 2 cm off the
 * turret axis (ТК-01 assembly), so it moves when the turret swings.
 */
function hingeLocalFor(yaw: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(-HINGE_OFF_Z * Math.sin(yaw), HINGE_LOCAL_Y, -HINGE_OFF_Z * Math.cos(yaw));
}

/** Arc length s at which the contact head sits exactly one pole length from the hinge, or null */
function solveWireS(
  overhead: TrolleyOverhead,
  side: -1 | 1,
  hinge: THREE.Vector3,
  pivotS: number,
  L: number
): number | null {
  const f = (sv: number): number => {
    overhead.wireAt(sv, side, _wire);
    _wire.y -= TIP_OFF_Y;
    return hinge.distanceTo(_wire) - L;
  };

  overhead.wireAt(pivotS, side, _wire);
  const dy = THREE.MathUtils.clamp(_wire.y - TIP_OFF_Y - hinge.y, 0.05, L * 0.92);
  let sw = pivotS - Math.sqrt(Math.max(0.25, L * L - dy * dy));
  for (let it = 0; it < 6; it++) {
    const d = f(sw);
    if (Math.abs(d) < 1e-4) break;
    sw += d * 0.9;
  }

  // Bracket the root and bisect (the wire is polygonal, so the fixed point can be unstable)
  let sNear = Math.min(pivotS - 0.1, sw + 0.6);
  let sFar = sw - 0.6;
  let dNear = f(sNear);
  let dFar = f(sFar);
  for (let ex = 0; ex < 5 && dNear > 0; ex++) {
    sNear = Math.min(pivotS, sNear + 0.8);
    dNear = f(sNear);
  }
  for (let ex = 0; ex < 5 && dFar < 0; ex++) {
    sFar -= 0.8;
    dFar = f(sFar);
  }
  if (!(dNear <= 0 && dFar >= 0)) return null;
  for (let bi = 0; bi < 14; bi++) {
    const sMid = 0.5 * (sNear + sFar);
    if (f(sMid) < 0) sNear = sMid;
    else sFar = sMid;
  }
  return 0.5 * (sNear + sFar);
}

/**
 * Points one trolley pole at the contact wire `side` (-1 left, +1 right).
 * The pole's pivot must be up to date (call root.updateMatrixWorld first).
 * `pivotS` is the arc length under the pole's base. Returns false when no
 * wire point is reachable; the pole then keeps its previous pose.
 */
export function trackTrolleyPole(
  col: CollectorRig,
  overhead: TrolleyOverhead,
  pivotS: number,
  side: -1 | 1
): boolean {
  if (!col.poleTurret || !col.arm || !col.poleUpperArm || !col.poleShoe) return false;
  const L = col.armLen;
  let yaw = 0;
  let elev = 0;
  // The hinge depends on yaw and yaw depends on the hinge: iterate (converges in 2-3 passes)
  for (let outer = 0; outer < 3; outer++) {
    hingeLocalFor(yaw, _hingeLocal);
    const hinge = _hinge.copy(_hingeLocal);
    col.pivot.localToWorld(hinge);
    const sw = solveWireS(overhead, side, hinge, pivotS, L);
    if (sw === null) return false;

    // Contact head in pivot-local frame, direction from the hinge gives yaw and elevation
    overhead.wireAt(sw, side, _wire);
    _wire.y -= TIP_OFF_Y;
    _local.copy(_wire);
    col.pivot.worldToLocal(_local);
    const vx = _local.x - _hingeLocal.x;
    const vy = _local.y - _hingeLocal.y;
    const vz = _local.z - _hingeLocal.z;
    yaw = Math.atan2(vx, vz);
    elev = Math.atan2(vy, Math.hypot(vx, vz));
  }

  col.poleTurret.rotation.y = yaw;
  col.arm.rotation.x = -elev;
  col.poleUpperArm.rotation.x = 0;
  // Shoe stays level, tangent to the wire
  col.poleShoe.rotation.x = elev;
  return true;
}
