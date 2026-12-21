import * as THREE from 'three';

/**
 * Procedural trolleybus models (ЗиУ-682Г, ЗиУ-682Г СМЕ, ЗиУ-683Б, ЗиУ-681).
 * Local frame: forward = -Z, right = +X, ground = y 0, origin at the body centre.
 * Dimensions are approximate and taken from public spec sheets (see TROLLEY_MODELS).
 */

export type TrolleyModelId = 'ziu682g' | 'ziu682g_sme' | 'ziu683b' | 'ziu681';

export interface TrolleyModelSpec {
  id: TrolleyModelId;
  name: string;
  /** Overall length (m). For articulated buses the full length including the joint. */
  lengthM: number;
  widthM: number;
  /** Roof line height above ground, without trolley poles (m) */
  roofM: number;
  articulated: boolean;
  /** Right-side doorways as [from, to] measured from the front bumper (m) */
  doors: [number, number][];
  /** Drive/steer axle positions measured from the front bumper (m) */
  axles: number[];
  /** Front-relative position of the trolley pole base (m) */
  poleAt: number;
  /** Body colours */
  colors: {
    upper: string;
    lower: string;
    belt: string;
    door: string;
    bumper: string;
    roofEquip: string;
  };
  /** Window band lower / upper edge (m above ground) */
  windowBand: [number, number];
  /** Shell corner radius at the roof (m); older bodies are rounder */
  roofRadius: number;
  fleetNumber: string;
}

export const TROLLEY_MODELS: Record<TrolleyModelId, TrolleyModelSpec> = {
  ziu682g: {
    id: 'ziu682g',
    name: 'ЗиУ-682Г',
    lengthM: 11.0,
    widthM: 2.5,
    roofM: 3.25,
    articulated: false,
    doors: [
      [2.4, 3.4],
      [5.6, 6.6],
      [8.6, 9.6],
    ],
    axles: [2.1, 9.0],
    poleAt: 4.6,
    colors: { upper: '#eceef0', lower: '#2a64b4', belt: '#ffffff', door: '#d9dde1', bumper: '#f2f4f5', roofEquip: '#8f969c' },
    windowBand: [1.02, 2.36],
    roofRadius: 0.35,
    fleetNumber: '1207',
  },
  ziu682g_sme: {
    id: 'ziu682g_sme',
    name: 'ЗиУ-682Г СМЕ',
    lengthM: 11.0,
    widthM: 2.5,
    roofM: 3.25,
    articulated: false,
    doors: [
      [2.4, 3.4],
      [5.6, 6.6],
      [8.6, 9.6],
    ],
    axles: [2.1, 9.0],
    poleAt: 4.6,
    colors: { upper: '#c9dce9', lower: '#8db3d4', belt: '#ffffff', door: '#e4ebf0', bumper: '#e6ebef', roofEquip: '#6f7d88' },
    windowBand: [1.05, 2.42],
    roofRadius: 0.45,
    fleetNumber: '1311',
  },
  ziu683b: {
    id: 'ziu683b',
    name: 'ЗиУ-683Б',
    lengthM: 16.5,
    widthM: 2.5,
    roofM: 3.25,
    articulated: true,
    doors: [
      [2.4, 3.4],
      [5.4, 6.4],
      [13.6, 14.6],
    ],
    axles: [2.1, 6.9, 14.5],
    poleAt: 11.0,
    colors: { upper: '#eceef0', lower: '#2a64b4', belt: '#ffffff', door: '#d9dde1', bumper: '#f2f4f5', roofEquip: '#8f969c' },
    windowBand: [1.02, 2.36],
    roofRadius: 0.35,
    fleetNumber: '2014',
  },
  ziu681: {
    id: 'ziu681',
    name: 'ЗиУ-681',
    lengthM: 11.0,
    widthM: 2.5,
    roofM: 3.3,
    articulated: false,
    doors: [
      [2.4, 3.4],
      [5.6, 6.6],
      [8.6, 9.6],
    ],
    axles: [2.1, 9.0],
    poleAt: 4.6,
    colors: { upper: '#eeeeea', lower: '#2d62ab', belt: '#ffffff', door: '#e6e6e2', bumper: '#e9e9e9', roofEquip: '#a7acb0' },
    windowBand: [1.1, 2.2],
    roofRadius: 0.6,
    fleetNumber: '0724',
  },
};

export interface TrolleyRig {
  root: THREE.Group;
  spec: TrolleyModelSpec;
  /** All wheel groups; spin them by rotation.x */
  wheels: THREE.Object3D[];
  wheelRadius: number;
  headMat: THREE.MeshBasicMaterial;
  tailMat: THREE.MeshBasicMaterial;
  /** Trolley pole pivots (left, right) – tilt them (rotation.x) to follow the contact wire */
  poles: THREE.Object3D[];
  dispose: () => void;
}

const WHEEL_R = 0.5;
const WHEEL_W = 0.32;
const BODY_Y0 = 0.4;

const std = (color: string, roughness = 0.6, metalness = 0.05) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

function box(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function sectionShape(hw: number, yb: number, yt: number, rT: number, rB: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-hw + rB, yb);
  s.lineTo(hw - rB, yb);
  s.quadraticCurveTo(hw, yb, hw, yb + rB);
  s.lineTo(hw, yt - rT);
  s.quadraticCurveTo(hw, yt, hw - rT, yt);
  s.lineTo(-hw + rT, yt);
  s.quadraticCurveTo(-hw, yt, -hw, yt - rT);
  s.lineTo(-hw, yb + rB);
  s.quadraticCurveTo(-hw, yb, -hw + rB, yb);
  return s;
}

/** Extrudes a cross-section along Z from zStart over depth (shape XY, depth +Z). */
function extrudeSection(parent: THREE.Object3D, shape: THREE.Shape, depth: number, zStart: number, mat: THREE.Material) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: false, curveSegments: 6 });
  const m = new THREE.Mesh(geo, mat);
  m.position.z = zStart;
  parent.add(m);
}

/** Splits [a,b] around the given cut intervals and returns the free pieces. */
function freeSpans(a: number, b: number, cuts: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let cur = a;
  for (const [ca, cb] of [...cuts].sort((p, q) => p[0] - q[0])) {
    if (cb <= cur || ca >= b) continue;
    if (ca > cur) out.push([cur, ca]);
    cur = Math.max(cur, cb);
  }
  if (cur < b) out.push([cur, b]);
  return out.filter(([p, q]) => q - p > 0.5);
}

function makeWheel(tire: THREE.Material, rim: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const t = new THREE.Mesh(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, 18), tire);
  t.rotation.z = Math.PI / 2;
  const h = new THREE.Mesh(new THREE.CylinderGeometry(WHEEL_R * 0.56, WHEEL_R * 0.56, WHEEL_W + 0.02, 12), rim);
  h.rotation.z = Math.PI / 2;
  g.add(t, h);
  return g;
}

export function buildTrolleybus(id: TrolleyModelId): TrolleyRig {
  const spec = TROLLEY_MODELS[id];
  const L = spec.lengthM;
  const hw = spec.widthM / 2;
  const yt = spec.roofM;
  const [wy0, wy1] = spec.windowBand;
  const c = spec.colors;
  const root = new THREE.Group();
  const wheels: THREE.Object3D[] = [];
  const poles: THREE.Object3D[] = [];

  const bodyUpper = std(c.upper, 0.45, 0.12);
  const bodyLower = std(c.lower, 0.5, 0.12);
  const belt = std(c.belt, 0.5);
  const doorMat = std(c.door, 0.5, 0.1);
  const bumperMat = std(c.bumper, 0.6);
  const glass = new THREE.MeshStandardMaterial({ color: '#1d2a33', roughness: 0.08, metalness: 0.45 });
  const rubber = std('#1c1d1f', 0.9);
  const dark = std('#25272a', 0.8);
  const roofEq = std(c.roofEquip, 0.7, 0.3);
  const chrome = std('#c9ced3', 0.25, 0.85);
  const tire = std('#141414', 0.92);
  const rim = std('#8d939a', 0.5, 0.6);
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff4d0 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xc81e1e });
  const turnMat = new THREE.MeshBasicMaterial({ color: 0xff9a1a });
  const signMat = new THREE.MeshBasicMaterial({ color: 0xffb020 });

  const sections: [number, number][] = spec.articulated ? [[0, 8.0], [8.5, L]] : [[0, L]];

  // Front-relative distance f (m from the bumper) -> local Z (front is at -L/2)
  const toZ = (f: number) => f - L / 2;

  for (const [fA, fB] of sections) {
    const depth = fB - fA;
    const zA = toZ(fA);
    const zC = toZ((fA + fB) / 2);
    // Lower two-tone body (blue below the window belt) and white upper shell with rounded roof edges
    extrudeSection(root, sectionShape(hw + 0.003, BODY_Y0, wy0 + 0.02, 0.05, 0.05), depth, zA, bodyLower);
    extrudeSection(root, sectionShape(hw, wy0, yt, spec.roofRadius, 0.02), depth, zA, bodyUpper);
    // Belt line on both sides
    box(root, 0.02, 0.07, depth - 0.04, belt, hw + 0.006, wy0 - 0.02, zC);
    box(root, 0.02, 0.07, depth - 0.04, belt, -hw - 0.006, wy0 - 0.02, zC);

    const doorsHere = spec.doors.filter(([da, db]) => da >= fA - 0.01 && db <= fB + 0.01);
    const doorCuts = doorsHere.map(([da, db]): [number, number] => [da - 0.12, db + 0.12]);

    // Side glazing: left side is free, right side has doorways cut out
    for (const side of [-1, 1] as const) {
      const cuts = side === 1 ? doorCuts : [];
      for (const [pa, pb] of freeSpans(fA + 0.25, fB - 0.25, cuts)) {
        const n = Math.max(1, Math.round((pb - pa) / 1.15));
        const pl = (pb - pa) / n;
        for (let i = 0; i < n; i++) {
          const a0 = pa + i * pl + 0.05;
          const a1 = pa + (i + 1) * pl - 0.05;
          const pw = a1 - a0;
          const zc = toZ((a0 + a1) / 2);
          box(root, 0.012, wy1 - wy0 + 0.05, pw + 0.02, rubber, side * (hw + 0.004), (wy0 + wy1) / 2, zc);
          box(root, 0.008, wy1 - wy0 - 0.05, pw, glass, side * (hw + 0.012), (wy0 + wy1) / 2, zc);
        }
      }
    }

    // Doorways (right side): two folding leaves each with a glazed upper panel
    for (const [da, db] of doorsHere) {
      const mid = (da + db) / 2;
      for (const [la, lb] of [
        [da, mid - 0.01],
        [mid + 0.01, db],
      ] as [number, number][]) {
        const lw = lb - la;
        const zl = toZ((la + lb) / 2);
        box(root, 0.03, 2.5, lw - 0.02, doorMat, hw + 0.008, 1.67, zl);
        box(root, 0.012, 1.2, lw - 0.1, glass, hw + 0.022, 2.05, zl);
      }
      // Door sill / step plate
      box(root, 0.06, 0.04, db - da, chrome, hw + 0.03, 0.42, toZ((da + db) / 2));
    }

    // Front section: windscreen, headlights, destination board, mirrors, bumper
    if (fA === 0) {
      const wsZ = -L / 2 - 0.02;
      for (const sx of [-0.56, 0.56]) {
        box(root, 1.08, 1.5, 0.02, glass, sx, 1.78, wsZ + 0.02).rotation.x = 0.26;
      }
      box(root, 0.04, 1.5, 0.06, bodyUpper, 0, 1.78, wsZ + 0.02).rotation.x = 0.26;
      box(root, hw * 2 + 0.03, 0.2, 0.14, bumperMat, 0, 0.5, -L / 2 - 0.03);
      for (const sx of [-1, 1]) {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 14), headMat);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(sx * (hw - 0.34), 1.12, -L / 2 - 0.03);
        root.add(lamp);
        box(root, 0.1, 0.09, 0.04, turnMat, sx * (hw - 0.14), 0.88, -L / 2 - 0.03);
        box(root, 0.05, 0.14, 0.2, chrome, sx * (hw + 0.13), 2.35, toZ(0.6));
        box(root, 0.05, 0.42, 0.28, dark, sx * (hw + 0.32), 2.5, toZ(0.35));
      }
      box(root, 1.1, 0.22, 0.05, signMat, 0, yt - 0.28, -L / 2 - 0.03);
    }

    // Rear end of the last section: rear window, tail lamps, rear bumper
    if (fB === L) {
      box(root, 1.9, wy1 - wy0 - 0.2, 0.02, glass, 0, (wy0 + wy1) / 2, L / 2 + 0.01);
      for (const sx of [-1, 1]) {
        box(root, 0.1, 0.22, 0.04, tailMat, sx * (hw - 0.2), 1.25, L / 2 + 0.03);
      }
      box(root, hw * 2 + 0.03, 0.2, 0.14, bumperMat, 0, 0.5, L / 2 + 0.03);
    }

    // Roof equipment (resistor box & traction gear) over each section
    box(root, 1.8, 0.22, Math.min(2.8, depth * 0.45), roofEq, 0, yt + 0.11, zC);
  }

  // Articulation joint (bellows) for ZiU-683
  if (spec.articulated) {
    const jZ = toZ((8.0 + 8.5) / 2);
    box(root, hw * 1.6, 2.0, 0.5, rubber, 0, 1.6, jZ);
    box(root, hw * 1.6, 0.12, 0.6, dark, 0, 2.62, jZ);
    box(root, 0.07, 1.8, 0.56, dark, hw * 0.8, 1.6, jZ);
    box(root, 0.07, 1.8, 0.56, dark, -hw * 0.8, 1.6, jZ);
  }

  // Wheels and wheel arches
  for (const axF of spec.axles) {
    const z = toZ(axF);
    for (const sx of [-1, 1]) {
      const wg = makeWheel(tire, rim);
      wg.position.set(sx * (hw - 0.2), WHEEL_R, z);
      root.add(wg);
      wheels.push(wg);
      box(root, 0.16, 0.14, 1.0, dark, sx * (hw + 0.02), 1.0, z);
    }
  }

  // Trolley poles: pivots on the roof, poles lean forward, heads reach the contact wire
  const poleZ = toZ(spec.poleAt);
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.32, yt + 0.22, poleZ);
    pivot.rotation.x = -0.6;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 2.2, 8), dark);
    pole.position.y = 1.1;
    const shoe = box(pivot, 0.28, 0.06, 0.14, dark, 0, 2.22, 0);
    void shoe;
    pivot.add(pole);
    root.add(pivot);
    poles.push(pivot);
  }

  // Mirrors are placed above; roof-to-pole cable is omitted for clarity

  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      (o as THREE.Mesh).castShadow = true;
      (o as THREE.Mesh).receiveShadow = true;
    }
  });

  return {
    root,
    spec,
    wheels,
    wheelRadius: WHEEL_R,
    headMat,
    tailMat,
    poles,
    dispose: () => {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    },
  };
}
