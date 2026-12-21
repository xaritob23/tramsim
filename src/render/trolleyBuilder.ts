import * as THREE from 'three';
import { buildTrolleyPole } from './tramBuilder';
import type { CollectorRig } from './tramBuilder';

/**
 * Fictional trolleybus fleet for the sim (ТрП / ТНОП families).
 * Local frame: forward = -Z, right = +X, ground = y 0, origin at the body centre.
 * Passengers board on the right side (+X), like the rest of the fleet.
 * Trolley poles are the same ТК-01 pole assembly as the tram (buildTrolleyPole).
 */

export type TrolleyModelId =
  | 'trp01'
  | 'trp01_86'
  | 'trp02'
  | 'trp02_freight'
  | 'trp03'
  | 'trp03a2'
  | 'trp03a21'
  | 'trp04'
  | 'trp03_sme'
  | 'tnop101';

export type NoseType = 'round' | 'flat' | 'wedge';
export type DoorType = 'screen' | 'swing' | 'planetary' | 'plug';

export interface DoorDef {
  /** Front-relative start / end of the doorway (m from the bumper) */
  from: number;
  to: number;
  type: DoorType;
}

export interface TrolleyModelSpec {
  id: TrolleyModelId;
  name: string;
  description: string;
  lengthM: number;
  widthM: number;
  /** Roof line height above ground, without poles (m) */
  roofM: number;
  nose: NoseType;
  /** Length of the tapered nose zone (m); unused for flat noses */
  noseLen: number;
  /** Plan-view inset of the nose at the very tip (fraction of half width) */
  noseInset: number;
  /** Roof drop at the very tip of the nose (m) */
  noseDrop: number;
  /** Superellipse exponent for cross-sections: 2 = ellipse, 4+ = boxy */
  superN: number;
  articulated: boolean;
  /** Articulation gap [from, to] (front-relative), only when articulated */
  joint?: [number, number];
  doors: DoorDef[];
  axles: number[];
  /** Front-relative position of the trolley pole base */
  poleAt: number;
  /** Side glazing band [bottom, top] above ground (m) */
  windowBand: [number, number];
  /** Passenger glazing on/off (freight versions have none) */
  glazed: boolean;
  /** Roll-up rear door (freight) */
  rollupRear?: boolean;
  /** Dark rear ventilation grilles (experimental rear-engine design) */
  rearVents?: boolean;
  colors: {
    upper: string;
    lower: string;
    belt: string;
    door: string;
    bumper: string;
    roofEquip: string;
  };
  fleetNumber: string;
}

const BASE_DOORS_3: DoorDef[] = [
  { from: 2.2, to: 3.2, type: 'screen' },
  { from: 5.6, to: 6.6, type: 'screen' },
  { from: 9.0, to: 10.0, type: 'screen' },
];

const TRP03_COLORS = { upper: '#f1f1ee', lower: '#d1581f', belt: '#2b2b2b', door: '#dadad6', bumper: '#333333', roofEquip: '#8c9296' };

export const TROLLEY_MODELS: Record<TrolleyModelId, TrolleyModelSpec> = {
  trp01: {
    id: 'trp01',
    name: 'ТрП-01',
    description: 'Ретро: округлая морда, две старые двери, вторая распашная',
    lengthM: 10.6,
    widthM: 2.4,
    roofM: 3.1,
    nose: 'round',
    noseLen: 1.1,
    noseInset: 0.22,
    noseDrop: 0.3,
    superN: 2.7,
    articulated: false,
    doors: [
      { from: 2.4, to: 3.5, type: 'screen' },
      { from: 6.0, to: 7.1, type: 'swing' },
    ],
    axles: [2.0, 8.8],
    poleAt: 4.2,
    windowBand: [1.05, 2.25],
    glazed: true,
    colors: { upper: '#e8e0c4', lower: '#7d2f25', belt: '#d9b45a', door: '#c9bfa0', bumper: '#3a2f2a', roofEquip: '#a59d86' },
    fleetNumber: '101',
  },
  trp01_86: {
    id: 'trp01_86',
    name: 'ТрП-01.86',
    description: 'КВР первой модели: капитальный ремонт, вторая дверь обычная',
    lengthM: 10.6,
    widthM: 2.4,
    roofM: 3.15,
    nose: 'round',
    noseLen: 1.1,
    noseInset: 0.22,
    noseDrop: 0.3,
    superN: 2.7,
    articulated: false,
    doors: [
      { from: 2.4, to: 3.5, type: 'screen' },
      { from: 6.0, to: 7.1, type: 'swing' },
    ],
    axles: [2.0, 8.8],
    poleAt: 4.2,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: { upper: '#e8e0c4', lower: '#2d5f8a', belt: '#f2f2f2', door: '#e0ddd0', bumper: '#2f2f2f', roofEquip: '#8e9499' },
    fleetNumber: '186',
  },
  trp02: {
    id: 'trp02',
    name: 'ТрП-02',
    description: '80-е: округлая форма, две ширмовые двери',
    lengthM: 11.0,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'round',
    noseLen: 1.0,
    noseInset: 0.2,
    noseDrop: 0.3,
    superN: 2.7,
    articulated: false,
    doors: [
      { from: 2.4, to: 3.5, type: 'screen' },
      { from: 6.4, to: 7.5, type: 'screen' },
    ],
    axles: [2.1, 9.0],
    poleAt: 4.6,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: { upper: '#dfe6e4', lower: '#3f7a63', belt: '#ffffff', door: '#cfd6d4', bumper: '#2d3335', roofEquip: '#7b8488' },
    fleetNumber: '202',
  },
  trp02_freight: {
    id: 'trp02_freight',
    name: 'ТрП-02 Грузовой',
    description: 'Грузовой вариант ТрП-02: глухой короб, роллет сзади',
    lengthM: 11.0,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'round',
    noseLen: 1.0,
    noseInset: 0.2,
    noseDrop: 0.3,
    superN: 3.4,
    articulated: false,
    doors: [{ from: 2.2, to: 3.1, type: 'swing' }],
    axles: [2.1, 9.0],
    poleAt: 4.6,
    windowBand: [1.05, 2.3],
    glazed: false,
    rollupRear: true,
    colors: { upper: '#dfe6e4', lower: '#3f7a63', belt: '#ffffff', door: '#cfd6d4', bumper: '#2d3335', roofEquip: '#7b8488' },
    fleetNumber: '2G1',
  },
  trp03: {
    id: 'trp03',
    name: 'ТрП-03',
    description: 'Плоская морда, три ширмовые двери',
    lengthM: 11.8,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'flat',
    noseLen: 0,
    noseInset: 0,
    noseDrop: 0,
    superN: 4.2,
    articulated: false,
    doors: BASE_DOORS_3,
    axles: [2.1, 9.6],
    poleAt: 4.8,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: TRP03_COLORS,
    fleetNumber: '301',
  },
  trp03a2: {
    id: 'trp03a2',
    name: 'ТрП-03А2',
    description: 'Как ТрП-03, двери планетарные',
    lengthM: 11.8,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'flat',
    noseLen: 0,
    noseInset: 0,
    noseDrop: 0,
    superN: 4.2,
    articulated: false,
    doors: BASE_DOORS_3.map((d) => ({ ...d, type: 'planetary' as const })),
    axles: [2.1, 9.6],
    poleAt: 4.8,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: TRP03_COLORS,
    fleetNumber: '3A2',
  },
  trp03a21: {
    id: 'trp03a21',
    name: 'ТрП-03А21',
    description: 'Как ТрП-03, двери прислонно-сдвижные',
    lengthM: 11.8,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'flat',
    noseLen: 0,
    noseInset: 0,
    noseDrop: 0,
    superN: 4.2,
    articulated: false,
    doors: BASE_DOORS_3.map((d) => ({ ...d, type: 'plug' as const })),
    axles: [2.1, 9.6],
    poleAt: 4.8,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: TRP03_COLORS,
    fleetNumber: '3A21',
  },
  trp04: {
    id: 'trp04',
    name: 'ТрП-04',
    description: 'Как ТрП-03, сочленённая (гармошка)',
    lengthM: 17.8,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'flat',
    noseLen: 0,
    noseInset: 0,
    noseDrop: 0,
    superN: 4.2,
    articulated: true,
    joint: [8.7, 9.5],
    doors: [
      { from: 2.2, to: 3.2, type: 'screen' },
      { from: 6.0, to: 7.0, type: 'screen' },
      { from: 12.6, to: 13.6, type: 'screen' },
    ],
    axles: [2.1, 7.0, 15.4],
    poleAt: 12.0,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: TRP03_COLORS,
    fleetNumber: '401',
  },
  trp03_sme: {
    id: 'trp03_sme',
    name: 'ТрП-03 СМЕ',
    description: 'Как ТрП-03, в бело-голубой окраске',
    lengthM: 11.8,
    widthM: 2.5,
    roofM: 3.2,
    nose: 'flat',
    noseLen: 0,
    noseInset: 0,
    noseDrop: 0,
    superN: 4.2,
    articulated: false,
    doors: BASE_DOORS_3,
    axles: [2.1, 9.6],
    poleAt: 4.8,
    windowBand: [1.05, 2.3],
    glazed: true,
    colors: { upper: '#c9dce9', lower: '#8db3d4', belt: '#ffffff', door: '#e4ebf0', bumper: '#e6ebef', roofEquip: '#6f7d88' },
    fleetNumber: '3SM',
  },
  tnop101: {
    id: 'tnop101',
    name: 'ТНОП-101',
    description: 'Опытный, 90-е — 00-е: клиновидная морда, панорамное стекло, решётки на корме',
    lengthM: 12.6,
    widthM: 2.5,
    roofM: 3.0,
    nose: 'wedge',
    noseLen: 2.4,
    noseInset: 0,
    noseDrop: 1.0,
    superN: 3.2,
    articulated: false,
    doors: [
      { from: 3.6, to: 4.8, type: 'plug' },
      { from: 8.4, to: 9.6, type: 'plug' },
    ],
    axles: [2.2, 10.2],
    poleAt: 6.0,
    windowBand: [1.05, 2.4],
    glazed: true,
    rearVents: true,
    colors: { upper: '#f5f5f5', lower: '#1d3c6b', belt: '#e8462b', door: '#dfe3e8', bumper: '#26292e', roofEquip: '#cfd3d8' },
    fleetNumber: '101X',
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
  /** Trolley pole pivots (left, right), same ТК-01 assembly as the tram */
  poles: THREE.Object3D[];
  /** Same trolley poles as full rigs (pivot, arm, shoe) for wire tracking */
  collectors: CollectorRig[];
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

interface Station {
  hw: number;
  yb: number;
  yt: number;
}

/**
 * Lofts a superellipse cross-section along Z between front-relative f0..f1.
 * sample(f) gives half width and bottom / top heights at each station.
 */
function loft(
  f0: number,
  f1: number,
  L: number,
  sample: (f: number) => Station,
  n: number,
  mat: THREE.Material
): THREE.Mesh {
  const N = 32;
  const fs: number[] = [];
  const step = 0.2;
  for (let f = f0; f < f1 - 1e-6; f += step) fs.push(f);
  fs.push(f1);
  const pos: number[] = [];
  const ring0: number[] = [];
  const pushRing = (f: number): number => {
    const s = sample(f);
    const z = f - L / 2;
    const yc = (s.yb + s.yt) / 2;
    const hh = (s.yt - s.yb) / 2;
    const base = pos.length / 3;
    for (let i = 0; i < N; i++) {
      const th = (2 * Math.PI * i) / N;
      const c = Math.cos(th);
      const sn = Math.sin(th);
      pos.push(
        s.hw * Math.sign(c) * Math.pow(Math.abs(c), 2 / n),
        yc + hh * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n),
        z
      );
    }
    return base;
  };
  for (const f of fs) ring0.push(pushRing(f));
  const idx: number[] = [];
  for (let k = 0; k < fs.length - 1; k++) {
    const a = ring0[k];
    const b = ring0[k + 1];
    for (let i = 0; i < N; i++) {
      const i2 = (i + 1) % N;
      // Winding gives outward normals (ring runs counter-clockwise seen from +Z)
      idx.push(a + i, a + i2, b + i, a + i2, b + i2, b + i);
    }
  }
  // End caps: duplicated rings with a centre vertex for crisp flat faces
  const cap = (k: number, facing: 1 | -1) => {
    const src = ring0[k];
    const ringBase = pos.length / 3;
    for (let i = 0; i < N; i++) {
      pos.push(pos[(src + i) * 3], pos[(src + i) * 3 + 1], pos[(src + i) * 3 + 2]);
    }
    const centre = pos.length / 3;
    const zc = pos[(src) * 3 + 2];
    const s = sample(fs[k]);
    pos.push(0, (s.yb + s.yt) / 2, zc);
    for (let i = 0; i < N; i++) {
      const i2 = (i + 1) % N;
      if (facing === 1) idx.push(centre, ringBase + i, ringBase + i2);
      else idx.push(centre, ringBase + i2, ringBase + i);
    }
  };
  cap(0, -1);
  cap(fs.length - 1, 1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Splits [a,b] around cut intervals and returns the free pieces. */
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
  const hw0 = spec.widthM / 2;
  const roof = spec.roofM;
  const [wy0, wy1] = spec.windowBand;
  const beltY = wy0 - 0.02;
  const c = spec.colors;
  const root = new THREE.Group();
  const wheels: THREE.Object3D[] = [];
  const poles: THREE.Object3D[] = [];
  const collectors: CollectorRig[] = [];

  const upperMat = std(c.upper, 0.45, 0.12);
  const lowerMat = std(c.lower, 0.5, 0.12);
  const beltMat = std(c.belt, 0.5);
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

  /** Body half width / heights at front-relative f (nose tapers toward the tip) */
  const bodyAt = (f: number): Station => {
    let hw = hw0;
    let yt = roof;
    if (spec.nose !== 'flat' && f < spec.noseLen) {
      const t = (spec.noseLen - f) / spec.noseLen;
      if (spec.nose === 'round') {
        hw *= 1 - spec.noseInset * t * t;
        yt -= spec.noseDrop * t * t;
      } else {
        // wedge: roof falls linearly toward the tip, plan view stays straight
        yt -= spec.noseDrop * t;
      }
    }
    return { hw, yb: BODY_Y0, yt };
  };

  const sections: [number, number][] = spec.articulated && spec.joint
    ? [
        [0, spec.joint[0]],
        [spec.joint[1], L],
      ]
    : [[0, L]];

  for (const [fA, fB] of sections) {
    const depth = fB - fA;
    const fC = (fA + fB) / 2;
    // Lower body colour below the belt, upper body colour above it
    root.add(
      loft(fA, fB, L, (f) => ({ hw: bodyAt(f).hw + 0.004, yb: BODY_Y0, yt: beltY + 0.02 }), spec.superN, lowerMat)
    );
    root.add(loft(fA, fB, L, (f) => ({ ...bodyAt(f), yb: beltY }), spec.superN, upperMat));
    // Belt stripe on both sides
    box(root, 0.02, 0.07, depth - 0.1, beltMat, hw0 + 0.012, beltY, toZ(fC, L));
    box(root, 0.02, 0.07, depth - 0.1, beltMat, -hw0 - 0.012, beltY, toZ(fC, L));

    const doorsHere = spec.doors.filter((d) => d.from >= fA - 0.01 && d.to <= fB + 0.01);
    const doorCuts = doorsHere.map((d): [number, number] => [d.from - 0.12, d.to + 0.12]);

    // Side glazing: left side is free, right side has doorways cut out
    if (spec.glazed) {
      for (const side of [-1, 1] as const) {
        const cuts = side === 1 ? doorCuts : [];
        const spanStart = spec.nose === 'flat' ? fA + 0.25 : Math.max(fA + 0.25, spec.noseLen + 0.05);
        for (const [pa, pb] of freeSpans(spanStart, fB - 0.25, cuts)) {
          const n = Math.max(1, Math.round((pb - pa) / 1.15));
          const pl = (pb - pa) / n;
          for (let i = 0; i < n; i++) {
            const a0 = pa + i * pl + 0.05;
            const a1 = pa + (i + 1) * pl - 0.05;
            const pw = a1 - a0;
            const zc = (a0 + a1) / 2 - L / 2;
            box(root, 0.012, wy1 - wy0 + 0.05, pw + 0.02, rubber, side * (hw0 + 0.004), (wy0 + wy1) / 2, zc);
            box(root, 0.008, wy1 - wy0 - 0.05, pw, glass, side * (hw0 + 0.012), (wy0 + wy1) / 2, zc);
          }
        }
      }
    }

    // Doorways on the right side, one per door type
    for (const d of doorsHere) addDoor(root, d, L, hw0, doorMat, glass, dark, chrome);

    // Front end of the first section
    if (fA === 0) {
      const tipHw = bodyAt(0).hw;
      const zTip = -L / 2;
      const wsY = spec.nose === 'wedge' ? 1.5 : 1.75;
      const wsH = spec.nose === 'wedge' ? 1.1 : 1.3;
      const wsHalf = spec.nose === 'flat' ? 0.98 : Math.min(0.62, tipHw * 0.72);
      for (const sx of [-1, 1]) {
        const pane = box(root, wsHalf, wsH, 0.02, glass, sx * wsHalf / 2, wsY, zTip + 0.04);
        pane.rotation.x = spec.nose === 'wedge' ? 0.5 : 0.26;
      }
      box(root, 0.04, wsH, 0.06, upperMat, 0, wsY, zTip + 0.04).rotation.x = spec.nose === 'wedge' ? 0.5 : 0.26;
      box(root, tipHw * 1.8, 0.2, 0.08, bumperMat, 0, 0.5, zTip + 0.02);
      for (const sx of [-1, 1]) {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 14), headMat);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(sx * (tipHw * 0.72), spec.nose === 'wedge' ? 0.95 : 1.15, zTip - 0.01);
        root.add(lamp);
        box(root, 0.1, 0.09, 0.04, turnMat, sx * (tipHw * 0.42), 0.82, zTip - 0.01);
        box(root, 0.05, 0.14, 0.2, chrome, sx * (hw0 + 0.12), 2.2, toZ(0.6, L));
        box(root, 0.05, 0.42, 0.28, dark, sx * (hw0 + 0.3), 2.4, toZ(0.35, L));
      }
      box(root, 1.0, 0.2, 0.05, signMat, 0, roof - 0.26, zTip + 0.02);
    }

    // Rear end of the last section
    if (fB === L) {
      if (spec.rollupRear) {
        const rw = hw0 * 1.6;
        box(root, rw, 2.2, 0.03, doorMat, 0, 1.45, L / 2 + 0.01);
        for (let k = 0; k < 7; k++) box(root, rw, 0.025, 0.04, dark, 0, 0.5 + k * 0.32, L / 2 + 0.03);
      } else if (spec.glazed) {
        box(root, 1.6, wy1 - wy0 - 0.2, 0.02, glass, 0, (wy0 + wy1) / 2, L / 2 + 0.01);
      }
      for (const sx of [-1, 1]) {
        box(root, 0.1, 0.22, 0.04, tailMat, sx * (hw0 - 0.2), 1.25, L / 2 + 0.03);
      }
      if (spec.rearVents) {
        for (let k = 0; k < 6; k++) box(root, 1.5, 0.05, 0.04, dark, 0, 1.9 + k * 0.1, L / 2 + 0.03);
      }
      box(root, hw0 * 2 + 0.03, 0.2, 0.08, bumperMat, 0, 0.5, L / 2 + 0.03);
    }

    // Roof equipment (traction gear box) over each section
    box(root, 1.6, 0.2, Math.min(2.6, depth * 0.4), roofEq, 0, roof + 0.1, toZ(fC, L));
  }

  // Articulation bellows for jointed bodies
  if (spec.articulated && spec.joint) {
    const jz = toZ((spec.joint[0] + spec.joint[1]) / 2, L);
    box(root, hw0 * 1.5, 2.0, spec.joint[1] - spec.joint[0], rubber, 0, 1.6, jz);
    box(root, hw0 * 1.5, 0.12, spec.joint[1] - spec.joint[0] + 0.1, dark, 0, 2.62, jz);
    box(root, 0.07, 1.8, spec.joint[1] - spec.joint[0] - 0.05, dark, hw0 * 0.75, 1.6, jz);
    box(root, 0.07, 1.8, spec.joint[1] - spec.joint[0] - 0.05, dark, -hw0 * 0.75, 1.6, jz);
  }

  // Wheels and wheel arches
  for (const axF of spec.axles) {
    const z = toZ(axF, L);
    for (const sx of [-1, 1]) {
      const wg = makeWheel(tire, rim);
      wg.position.set(sx * (hw0 - 0.2), WHEEL_R, z);
      root.add(wg);
      wheels.push(wg);
      box(root, 0.16, 0.14, 1.0, dark, sx * (hw0 + 0.02), 1.0, z);
    }
  }

  // Trolley poles: the ТК-01 pole assembly, one per side, trailing as on the tram
  const poleZ = toZ(spec.poleAt, L);
  for (const sx of [-1, 1]) {
    const rig = buildTrolleyPole(roof + 0.25, poleZ, false, [0, 1.2 - (roof + 0.25), L / 2 + 0.03 - poleZ], L / 2 - 0.55 - poleZ);
    rig.pivot.position.x = sx * 0.42;
    root.add(rig.pivot);
    poles.push(rig.pivot);
    collectors.push(rig);
  }

  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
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
    collectors,
    dispose: () => {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    },
  };
}

function toZ(f: number, L: number): number {
  return f - L / 2;
}

/** Right-side doorway in one of the four door styles (closed view). */
function addDoor(
  root: THREE.Group,
  d: DoorDef,
  L: number,
  hw: number,
  doorMat: THREE.Material,
  glass: THREE.Material,
  dark: THREE.Material,
  chrome: THREE.Material
) {
  const width = d.to - d.from;
  const zc = toZ((d.from + d.to) / 2, L);
  const yBot = BODY_Y0 + 0.02;
  const yTop = 2.95;
  const h = yTop - yBot;
  const cy = (yBot + yTop) / 2;
  const glassH = 1.1;
  const glassY = 2.0;

  if (d.type === 'screen') {
    // Folding screen (ширма): four narrow folded leaves with a glazed strip each
    const leafCount = 4;
    const leafW = width / leafCount;
    for (let i = 0; i < leafCount; i++) {
      const z = toZ(d.from + (i + 0.5) * leafW, L);
      box(root, 0.03, h, leafW - 0.03, doorMat, hw + 0.01, cy, z);
      box(root, 0.012, glassH * 0.6, leafW - 0.12, glass, hw + 0.024, glassY, z);
    }
    box(root, 0.05, 0.05, width, chrome, hw + 0.03, yTop - 0.03, zc);
    return;
  }

  // Two-leaf swing / planetary / plug doors
  const half = width / 2;
  const offset = d.type === 'plug' ? 0.1 : d.type === 'planetary' ? 0.06 : 0.0;
  for (const side of [-1, 1]) {
    const z = zc + side * (half / 2);
    box(root, 0.03, h, half - 0.03, doorMat, hw + 0.01 + offset, cy, z);
    box(root, 0.012, glassH, half - 0.12, glass, hw + 0.024 + offset, glassY, z);
  }
  // Seam between leaves
  box(root, 0.02, h - 0.1, 0.03, dark, hw + 0.03 + offset, cy, zc);
  if (d.type === 'planetary') {
    // Planetary linkage: short arms at the top and bottom of each leaf
    for (const side of [-1, 1]) {
      const z = zc + side * (half / 2);
      box(root, 0.05, 0.05, half * 0.7, dark, hw + 0.08, yTop - 0.12, z);
      box(root, 0.05, 0.05, half * 0.7, dark, hw + 0.08, yBot + 0.2, z);
    }
  }
  if (d.type === 'plug') {
    // Plug door: leaves stand off the wall, with a top guide rail and a step
    box(root, 0.06, 0.06, width, dark, hw + 0.1, yTop + 0.02, zc);
    box(root, 0.2, 0.04, width, chrome, hw + 0.1, yBot - 0.02, zc);
  }
}
