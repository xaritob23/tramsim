import * as THREE from 'three';
import type { RouteId, SurfaceType, TrackSample } from '../types';
import { applyCarMetricUVs } from '../sim/livery';
import {
  CANAL_BRIDGE,
  FOREST_LAKE,
  HIGHWAY_CORRIDOR,
  getCanalElevation,
  getForestElevation,
  getMainBridgeElevation,
  MAIN_BRIDGE,
  NO_SIGNAL_ZONES,
  ROUTE_ORDER,
  ROUTE_SPECS,
  VILLAGE_CENTER,
  WORLD_LANDMARKS,
} from '../sim/routes';
import {
  getSignalAspect,
  TRACK_GAUGE,
  TrackSpline,
  TrackSwitchLink,
  WIRE_BASE_HEIGHT,
} from '../sim/track';
import type { DepotDef, NetworkSwitch, TramNetwork } from '../sim/network';
import { makeSignTexture, TextureLibrary } from './textures';
import type { RouteTrackBundle } from './traffic';
import { ChunkGrid, mergeStaticGroup, yieldFrame } from './meshBatcher';
import { buildPedestrianFigure, createPedestrianSystem, SidewalkWalkSpan, StaticPedestrianSpot } from './pedestrians';
import { buildTempleMountainAndShrine } from './templeDistrict';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SignalVisual {
  id: string;
  cycleSec: number;
  phaseSec: number;
  redMat: THREE.MeshBasicMaterial;
  yellowMat: THREE.MeshBasicMaterial;
  greenMat: THREE.MeshBasicMaterial;
}

export interface StopVisual {
  id: string;
  s: number;
  markerMat: THREE.MeshBasicMaterial;
  markerMesh: THREE.Mesh;
  passengers: THREE.Object3D[];
}

export interface Crow {
  mesh: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  cx: number;
  cz: number;
  radius: number;
  height: number;
  speed: number;
  phase: number;
}

export interface SwitchVisual {
  link?: TrackSwitchLink;
  netSwitch?: NetworkSwitch;
  bladeLeft: THREE.Group;
  bladeRight: THREE.Group;
  straightMat: THREE.MeshBasicMaterial;
  divertMat: THREE.MeshBasicMaterial;
  leftMat?: THREE.MeshBasicMaterial;
  rightMat?: THREE.MeshBasicMaterial;
  /** Optional per-branch route-number strip meshes (only active branch visible) */
  branchPlates?: THREE.Object3D[];
}

export interface WorldObstacle {
  x: number;
  z: number;
  r: number;
}

export interface WorldHandles {
  root: THREE.Group;
  waterMeshes: THREE.Mesh[];
  waterTex: THREE.Texture;
  facadeMats: THREE.MeshStandardMaterial[];
  lampBulbMat: THREE.MeshBasicMaterial;
  wetRoadMats: THREE.MeshStandardMaterial[];
  puddleMat: THREE.MeshStandardMaterial;
  signals: SignalVisual[];
  switches: SwitchVisual[];
  stops: StopVisual[];
  stopsByRoute: Map<RouteId, StopVisual[]>;
  crows: Crow[];
  obstacles: WorldObstacle[];
  extraTextures: THREE.Texture[];
  chunkGrid: ChunkGrid;
  pedestrianCounts: { sidewalk: number; alley: number; pilgrim: number; stop: number };
  update: (
    tSec: number,
    dt: number,
    darkness: number,
    wetness: number,
    activeRouteId: RouteId,
    nextStopIdx: number,
    distToNextStop: number,
    inStopZone: boolean,
    stopServed: boolean,
    cameraPos?: THREE.Vector3,
    playerPos?: THREE.Vector3,
    aiTramPts?: { x: number; z: number }[]
  ) => void;
  dispose: () => void;
}

interface DepotGateVisual {
  gateWorldPos: THREE.Vector3;
  leftPivot: THREE.Group;
  rightPivot: THREE.Group;
  lampMat: THREE.MeshBasicMaterial;
  progress: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** Collects box struts into a single InstancedMesh for ultra-fast riveted steel bridges & cranes */
class StrutBatch {
  private matrices: THREE.Matrix4[] = [];
  private _mid = new THREE.Vector3();
  private _dir = new THREE.Vector3();
  private _quat = new THREE.Quaternion();
  private _scale = new THREE.Vector3();
  private _up = new THREE.Vector3(0, 1, 0);

  public add(a: THREE.Vector3, b: THREE.Vector3, w: number, d = w): void {
    this._dir.subVectors(b, a);
    const len = this._dir.length();
    if (len < 0.02) return;
    this._mid.addVectors(a, b).multiplyScalar(0.5);
    this._dir.divideScalar(len);
    if (Math.abs(this._dir.y) > 0.9999) {
      this._quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), this._dir.y > 0 ? 0 : Math.PI);
    } else {
      this._quat.setFromUnitVectors(this._up, this._dir);
    }
    this._scale.set(w, len, d);
    const m = new THREE.Matrix4().compose(this._mid, this._quat, this._scale);
    this.matrices.push(m);
  }

  public build(mat: THREE.Material, castShadow = false): THREE.InstancedMesh {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, this.matrices.length));
    for (let i = 0; i < this.matrices.length; i++) {
      inst.setMatrixAt(i, this.matrices[i]);
    }
    inst.count = this.matrices.length;
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    return inst;
  }
}

/** Builds a continuous custom ribbon BufferGeometry following a track's samples */
function buildRibbonGeometry(
  samples: TrackSample[],
  offsetA: number | ((s: TrackSample) => number),
  offsetB: number | ((s: TrackSample) => number),
  yOffset: number | ((s: TrackSample) => number),
  uvRepeatU: number,
  uvMetersPerV: number,
  stride: number,
  useWornPos: boolean,
  predicate?: (s: TrackSample) => boolean,
  requireBoth = false,
  isOpen = false
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const getA = typeof offsetA === 'function' ? offsetA : () => offsetA;
  const getB = typeof offsetB === 'function' ? offsetB : () => offsetB;
  const getY = typeof yOffset === 'function' ? yOffset : () => yOffset;

  const p0L = new THREE.Vector3();
  const p0R = new THREE.Vector3();
  const p1L = new THREE.Vector3();
  const p1R = new THREE.Vector3();

  let vertCount = 0;
  const maxI = isOpen ? n - 1 : n;
  for (let i = 0; i < maxI; i += stride) {
    const s0 = samples[i];
    const j = isOpen ? Math.min(n - 1, i + stride) : (i + stride) % n;
    if (j === i) continue;
    const s1 = samples[j];
    if (predicate && (!predicate(s0) || (requireBoth && !predicate(s1)))) continue;

    const base0 = useWornPos ? s0.pos : s0.basePos;
    const base1 = useWornPos ? s1.pos : s1.basePos;
    const a0 = getA(s0);
    const b0 = getB(s0);
    const a1 = getA(s1);
    const b1 = getB(s1);
    const y0 = getY(s0);
    const y1 = getY(s1);

    const roll0 = useWornPos ? Math.sin(s0.roll) : 0;
    const roll1 = useWornPos ? Math.sin(s1.roll) : 0;

    p0L.copy(base0).addScaledVector(s0.right, a0).addScaledVector(s0.up, y0 - a0 * roll0);
    p0R.copy(base0).addScaledVector(s0.right, b0).addScaledVector(s0.up, y0 - b0 * roll0);
    p1L.copy(base1).addScaledVector(s1.right, a1).addScaledVector(s1.up, y1 - a1 * roll1);
    p1R.copy(base1).addScaledVector(s1.right, b1).addScaledVector(s1.up, y1 - b1 * roll1);

    positions.push(
      p0L.x, p0L.y, p0L.z,
      p0R.x, p0R.y, p0R.z,
      p1L.x, p1L.y, p1L.z,
      p1R.x, p1R.y, p1R.z
    );

    const v0 = s0.s / uvMetersPerV;
    const v1 = (s1.s < s0.s ? s1.s + (n * (samples[1].s - samples[0].s)) : s1.s) / uvMetersPerV;
    uvs.push(0, v0, uvRepeatU, v0, 0, v1, uvRepeatU, v1);

    // CCW winding when viewed from +Y (normals pointing +Y!): (0L, 0R, 1L) and (1L, 0R, 1R)
    indices.push(
      vertCount + 0, vertCount + 1, vertCount + 2,
      vertCount + 2, vertCount + 1, vertCount + 3
    );
    vertCount += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a vertical retaining/curb ribbon dropping from topY to bottomY */
function buildWallRibbon(
  samples: TrackSample[],
  offsetRight: number,
  topYFn: (s: TrackSample) => number,
  botYFn: (s: TrackSample) => number,
  uvMeters: number,
  stride: number,
  faceOutward: boolean,
  predicate: (s: TrackSample) => boolean,
  useWornPos = false,
  isOpen = false
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vc = 0;

  const maxI = isOpen ? n - 1 : n;
  for (let i = 0; i < maxI; i += stride) {
    const s0 = samples[i];
    if (!predicate(s0)) continue;
    const j = isOpen ? Math.min(n - 1, i + stride) : (i + stride) % n;
    if (j === i) continue;
    const s1 = samples[j];

    const p0 = useWornPos ? s0.pos : s0.basePos;
    const p1 = useWornPos ? s1.pos : s1.basePos;
    const x0 = p0.x + s0.right.x * offsetRight;
    const z0 = p0.z + s0.right.z * offsetRight;
    const x1 = p1.x + s1.right.x * offsetRight;
    const z1 = p1.z + s1.right.z * offsetRight;

    const t0 = topYFn(s0);
    const b0 = botYFn(s0);
    const t1 = topYFn(s1);
    const b1 = botYFn(s1);

    positions.push(x0, t0, z0, x0, b0, z0, x1, t1, z1, x1, b1, z1);
    const u0 = s0.s / uvMeters;
    const u1 = u0 + stride * (samples[1].s - samples[0].s) / uvMeters;
    const h0 = Math.max(0.2, (t0 - b0) / uvMeters);
    uvs.push(u0, h0, u0, 0, u1, h0, u1, 0);

    if (faceOutward) {
      indices.push(vc, vc + 1, vc + 2, vc + 2, vc + 1, vc + 3);
    } else {
      indices.push(vc, vc + 2, vc + 1, vc + 2, vc + 3, vc + 1);
    }
    vc += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds aged 3D grooved twin rails (worn head + rusty web + dark flangeway groove) */
function buildAgedRails(
  root: THREE.Group,
  track: TrackSpline,
  tex: TextureLibrary,
  rng: () => number,
  stride = 1,
  skipTrough = false
): void {
  const isOpen = track.isOpen;
  const hg = TRACK_GAUGE * 0.5;
  const railTopMat = new THREE.MeshStandardMaterial({
    map: tex.railTop,
    roughness: 0.34,
    metalness: 0.84,
    polygonOffset: skipTrough,
    polygonOffsetFactor: -1,
  });
  const rustMat = new THREE.MeshStandardMaterial({
    map: tex.rustMetal,
    color: '#8c4b28',
    roughness: 0.88,
    metalness: 0.52,
  });
  const grooveMat = new THREE.MeshStandardMaterial({
    color: '#1b140f',
    roughness: 0.96,
    metalness: 0.1,
  });

  // Flanking weathered cobble/mortar railbed trough band — strictly on flat street asphalt (NEVER on bridges/viaducts!)
  const troughMat = new THREE.MeshStandardMaterial({
    map: tex.cobble.map,
    bumpMap: tex.cobble.bumpMap,
    bumpScale: 0.03,
    color: '#7a7062',
    roughness: 0.84,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  if (!skipTrough) {
    const troughGeo = buildRibbonGeometry(
      track.samples,
      -hg - 0.34,
      hg + 0.34,
      -0.066,
      0.75,
      3.6,
      Math.max(1, stride),
      false,
      (s) => s.surface === 'asphalt',
      true,
      isOpen
    );
    const troughMesh = new THREE.Mesh(troughGeo, troughMat);
    troughMesh.name = 'cobble_trough';
    troughMesh.receiveShadow = true;
    root.add(troughMesh);
  }

  for (const side of [-1, 1] as const) {
    const c = side * hg;
    // Worn metallic-rusty railhead top (sits cleanly at y = +0.018 above worn centerline)
    const headGeo = buildRibbonGeometry(
      track.samples,
      c - 0.048,
      c + 0.048,
      skipTrough ? 0.019 : 0.018,
      1,
      2.2,
      stride,
      true,
      undefined,
      false,
      isOpen
    );
    const headMesh = new THREE.Mesh(headGeo, railTopMat);
    headMesh.receiveShadow = true;
    root.add(headMesh);

    // Outer & inner vertical rusty rail webs (visible depth & rust!)
    const webOut = buildWallRibbon(
      track.samples,
      c + side * 0.046,
      (s) => s.pos.y + 0.016 - c * Math.sin(s.roll),
      (s) => s.pos.y - 0.095 - c * Math.sin(s.roll),
      1.6,
      Math.max(1, stride),
      side > 0,
      () => true,
      true,
      isOpen
    );
    root.add(new THREE.Mesh(webOut, rustMat));

    const webIn = buildWallRibbon(
      track.samples,
      c - side * 0.046,
      (s) => s.pos.y + 0.016 - c * Math.sin(s.roll),
      (s) => s.pos.y - 0.095 - c * Math.sin(s.roll),
      1.6,
      Math.max(1, stride),
      side < 0,
      () => true,
      true,
      isOpen
    );
    root.add(new THREE.Mesh(webIn, rustMat));

    // Rusty raised outer check lip + dark mud-filled flangeway groove inside rail on embedded tracks
    const gA = side > 0 ? c - 0.125 : c + 0.048;
    const gB = side > 0 ? c - 0.048 : c + 0.125;
    const grooveGeo = buildRibbonGeometry(
      track.samples,
      gA,
      gB,
      -0.002,
      1,
      2.0,
      Math.max(1, stride),
      true,
      (s) => s.surface !== 'grass',
      false,
      isOpen
    );
    root.add(new THREE.Mesh(grooveGeo, grooveMat));

    // Rusty check-rail outer shoulder
    const rA = side > 0 ? c - 0.158 : c + 0.125;
    const rB = side > 0 ? c - 0.125 : c + 0.158;
    const checkGeo = buildRibbonGeometry(
      track.samples,
      rA,
      rB,
      0.009,
      1,
      1.8,
      Math.max(1, stride),
      true,
      (s) => s.surface !== 'grass',
      false,
      isOpen
    );
    root.add(new THREE.Mesh(checkGeo, rustMat));
  }

  // Instanced crooked rotting timber sleepers on grass/depot/canal stretches + exposed patches
  const sleeperMats: THREE.Matrix4[] = [];
  const jointMats: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const q = new THREE.Quaternion();
  const m4 = new THREE.Matrix4();
  const negFwd = new THREE.Vector3();

  for (let s = 0; s < track.totalLength; s += 0.78) {
    const smp = track.sample(s);
    const isExposed =
      smp.surface === 'grass' ||
      (smp.surface === 'cobble' && smp.roughness > 0.78 && rng() < 0.08);
    if (!isExposed) continue;
    dummy.position.copy(smp.pos).addScaledVector(smp.up, -0.075);
    negFwd.copy(smp.forward).negate();
    m4.makeBasis(smp.right, smp.up, negFwd);
    q.setFromRotationMatrix(m4);
    dummy.quaternion.copy(q);
    // Crooked old Karnapur timber sleepers!
    dummy.rotateY((rng() - 0.5) * 0.14);
    dummy.rotateZ(-smp.roll + (rng() - 0.5) * 0.06);
    dummy.scale.set(0.92 + rng() * 0.16, 1, 0.85 + rng() * 0.3);
    dummy.updateMatrix();
    sleeperMats.push(dummy.matrix.clone());
  }

  if (sleeperMats.length > 0) {
    const slGeo = new THREE.BoxGeometry(2.22, 0.11, 0.22);
    const slMat = new THREE.MeshStandardMaterial({
      map: tex.sleeperWood,
      color: '#6b533e',
      roughness: 0.94,
    });
    const inst = new THREE.InstancedMesh(slGeo, slMat, sleeperMats.length);
    for (let i = 0; i < sleeperMats.length; i++) inst.setMatrixAt(i, sleeperMats[i]);
    inst.receiveShadow = true;
    root.add(inst);
  }

  // Instanced visible bolted rusty fishplates / joint seams every jointSpacing
  for (let j = 0; j < track.jointCount; j++) {
    const smp = track.sample(j * track.jointSpacing);
    for (const side of [-1, 1] as const) {
      dummy.position
        .copy(smp.pos)
        .addScaledVector(smp.right, side * hg)
        .addScaledVector(smp.up, 0.01 - side * hg * Math.sin(smp.roll));
      negFwd.copy(smp.forward).negate();
      m4.makeBasis(smp.right, smp.up, negFwd);
      dummy.quaternion.setFromRotationMatrix(m4);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      jointMats.push(dummy.matrix.clone());
    }
  }
  if (jointMats.length > 0) {
    const jGeo = new THREE.BoxGeometry(0.16, 0.03, 0.52);
    const jMat = new THREE.MeshStandardMaterial({
      color: '#4e2410',
      roughness: 0.92,
      metalness: 0.55,
    });
    const inst = new THREE.InstancedMesh(jGeo, jMat, jointMats.length);
    for (let i = 0; i < jointMats.length; i++) inst.setMatrixAt(i, jointMats[i]);
    root.add(inst);
  }
}

/** Builds crooked traction poles, cantilever arms, sagging contact wire & tangled city cables */
function buildCatenary(
  root: THREE.Group,
  track: TrackSpline,
  tex: TextureLibrary,
  rng: () => number,
  poleOffsetRight: number | ((s: TrackSample) => number),
  lampBulbMat: THREE.MeshBasicMaterial,
  addCityWires: boolean,
  skipPolesPredicate?: (s: TrackSample, px: number, pz: number) => boolean,
  isForestWood = false,
  noMessenger = false
): void {
  const poleMat = isForestWood
    ? new THREE.MeshStandardMaterial({
        color: '#533d29',
        map: tex.sleeperWood,
        roughness: 0.94,
        metalness: 0.05,
      })
    : new THREE.MeshStandardMaterial({
        color: '#465047',
        map: tex.rustMetal,
        roughness: 0.86,
        metalness: 0.55,
      });
  const wireMat = new THREE.LineBasicMaterial({ color: '#1b1a18' });

  // Poles, cantilever arms, steady arms, messenger posts, insulators, streetlamps & droppers
  const poleMatrices: THREE.Matrix4[] = [];
  const armMatrices: THREE.Matrix4[] = [];
  const hoodMatrices: THREE.Matrix4[] = [];
  const bulbMatrices: THREE.Matrix4[] = [];
  const tangledPts: number[] = [];

  const dummy = new THREE.Object3D();
  const m4 = new THREE.Matrix4();
  const poleM4 = new THREE.Matrix4();
  const negFwd = new THREE.Vector3();
  const poleTops: THREE.Vector3[] = [];
  const _ptA = new THREE.Vector3();
  const _ptB = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _side = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _strutM = new THREE.Matrix4();

  const pushBeam = (a: THREE.Vector3, b: THREE.Vector3, sy = 1, sz = 1) => {
    _dir.subVectors(b, a);
    const len = _dir.length();
    if (len < 0.01) return;
    _dir.multiplyScalar(1 / len);
    _side.crossVectors(_dir, WORLD_UP);
    if (_side.lengthSq() < 1e-4) _side.set(1, 0, 0);
    else _side.normalize();
    _up.crossVectors(_side, _dir).normalize();
    _strutM.makeBasis(_dir, _up, _side);
    dummy.position.addVectors(a, b).multiplyScalar(0.5);
    dummy.quaternion.setFromRotationMatrix(_strutM);
    dummy.scale.set(len, sy, sz);
    dummy.updateMatrix();
    armMatrices.push(dummy.matrix.clone());
  };

  const MSG_CLEARANCE_BASE = 0.72; // Nominal messenger wire height above contact wire
  // Deterministic helper for per-support messenger clearance & span wear (matches pole anchors & wire vertices 0.00 mm!)
  const supportHash = (sVal: number, salt: number): number => {
    const x = Math.sin(sVal * 0.371 + track.totalLength * 0.019 + salt * 91.7) * 43758.5453123;
    return (x - Math.floor(x)) * 2 - 1; // [-1, 1]
  };
  const zoneWearFactor = (sm: TrackSample): number => {
    if (sm.surface === 'bridge' || sm.surface === 'canal_bridge' || sm.zone === 'bridge' || sm.zone === 'depot') return 0.15;
    if (sm.zone === 'bazaar' || sm.zone === 'alley' || sm.zone === 'docks' || sm.zone === 'forest' || sm.zone === 'village' || sm.zone === 'canal') return 1.25;
    if (sm.zone === 'esplanade' || sm.zone === 'highway') return 0.7;
    return 1.0;
  };
  const msgClearanceAt = (sVal: number, sm: TrackSample): number => {
    const endFade = track.isOpen ? Math.min(1, sVal / 24, (track.totalLength - sVal) / 24) : 1;
    if (endFade <= 0.01 || sm.surface === 'bridge' || sm.surface === 'canal_bridge' || sm.zone === 'depot') {
      return MSG_CLEARANCE_BASE;
    }
    const wk = zoneWearFactor(sm);
    // Beat-up varying clearance: 0.48 m .. 0.94 m (clamped so pole top clears messenger wire on tall spans)
    const raw = MSG_CLEARANCE_BASE + supportHash(sVal, 2.3) * 0.22 * wk * endFade;
    const headRoom = Math.max(0.46, 6.72 - (sm.wireY - sm.basePos.y));
    return THREE.MathUtils.clamp(raw, 0.48, Math.min(0.94, headRoom));
  };

  // Build polygonal anchor list: one registration node at every pole spacing, plus curve/grade/slack subdivisions
  // so contact wire runs in crisp straight tensioned chords (~28 m on straights, ~8-14 m on curves) that break
  // visibly in height & stagger at beat-up poles — just like worn real-world tram catenary!
  interface WireAnchor {
    s: number;
    hasPole: boolean;
    wirePt: THREE.Vector3;
    msgPt: THREE.Vector3;
    wear: number;
    curvature: number;
    rightX: number;
    rightZ: number;
  }
  const makeAnchor = (s: number, hasPole: boolean): WireAnchor => {
    const sc = Math.min(s, track.totalLength);
    const sm = track.sample(sc);
    const wirePt = track.sampleWire(sc, new THREE.Vector3());
    const mc = msgClearanceAt(sc, sm);
    return {
      s,
      hasPole,
      wirePt,
      msgPt: new THREE.Vector3(wirePt.x, wirePt.y + mc, wirePt.z),
      wear: zoneWearFactor(sm),
      curvature: sm.curvature,
      rightX: sm.right.x,
      rightZ: sm.right.z,
    };
  };

  const anchors: WireAnchor[] = [];
  const subdivideSpan = (s0: number, isPole0: boolean, s1: number, depth: number) => {
    const len = s1 - s0;
    if (len > 8.5 && depth < 4) {
      const a0 = track.sample(s0);
      const a1 = track.sample(Math.min(s1, track.totalLength));
      const midS = (s0 + s1) * 0.5;
      const am = track.sample(midS);
      const x0 = a0.basePos.x + a0.right.x * a0.wireDx;
      const z0 = a0.basePos.z + a0.right.z * a0.wireDx;
      const x1 = a1.basePos.x + a1.right.x * a1.wireDx;
      const z1 = a1.basePos.z + a1.right.z * a1.wireDx;
      const xm = am.basePos.x + am.right.x * am.wireDx;
      const zm = am.basePos.z + am.right.z * am.wireDx;
      const latSag = Math.hypot(xm - (x0 + x1) * 0.5, zm - (z0 + z1) * 0.5);
      const vertSag = Math.abs(am.wireY - (a0.wireY + a1.wireY) * 0.5);
      // Normal worn sloped spans stay 1 crisp straight chord; curves & heavily slackened spans (> 6.5 cm) kink cleanly
      if (latSag > 0.26 || vertSag > 0.065) {
        subdivideSpan(s0, isPole0, midS, depth + 1);
        subdivideSpan(midS, false, s1, depth + 1);
        return;
      }
    }
    anchors.push(makeAnchor(s0, isPole0));
  };

  const placedPoles: { s: number; pullPt: THREE.Vector3; sideSign: number }[] = [];
  const poleAnchorMap = new Map<number, WireAnchor>();
  const h = 7.4;

  // 1. Place weathered leaning poles and assemble crooked-yet-sealed cantilevers, repair hardware, steady arms & messenger posts
  const effPoleCount = Math.min(track.poleCount, Math.ceil(track.totalLength / Math.max(1, track.poleSpacing)));
  const hasPoleAnchors = track.poleAnchorSs && track.poleAnchorSs.length > 0;
  const poleLoopCount = hasPoleAnchors ? track.poleAnchorSs.length : effPoleCount;
  for (let p = 0; p < poleLoopCount; p++) {
    const pS = hasPoleAnchors ? track.poleAnchorSs[p] : p * track.poleSpacing;
    if (pS > track.totalLength - 0.1) break;
    const smp = track.sample(pS);
    const isBridge = smp.surface === 'bridge' || smp.surface === 'canal_bridge';
    const rawOffset = typeof poleOffsetRight === 'function' ? poleOffsetRight(smp) : poleOffsetRight;
    const effOffset = smp.surface === 'viaduct' ? 7.35 : rawOffset;
    const px = smp.basePos.x + smp.right.x * effOffset;
    const pz = smp.basePos.z + smp.right.z * effOffset;
    if (skipPolesPredicate && skipPolesPredicate(smp, px, pz)) continue;
    const py = smp.basePos.y;

    if (!isBridge) {
      const wk = zoneWearFactor(smp);
      const towardTrack = effOffset >= 0 ? -1 : 1; // -1 when pole sits on +X (right), +1 when on -X (left)
      const outDir = -towardTrack;
      // Uneven ground settlement (pole slightly sunk into soft verge) while keeping height safe for high wire
      const poleSink = (rng() - 0.55) * 0.24 * wk;
      const effPy = py + poleSink;

      dummy.position.set(px, effPy + h * 0.5, pz);
      negFwd.copy(smp.forward).negate();
      m4.makeBasis(smp.right, WORLD_UP, negFwd);
      dummy.quaternion.setFromRotationMatrix(m4);

      // Pronounced worn leaning: allow heavier lean AWAY from track (up to ~5.5 deg, rare ~6.5 deg),
      // while capping lean TOWARD narrow tracks so no pole shaft ever intrudes on tram clearance!
      const extraLean = rng() < 0.12 * wk ? 1.55 : 1.0;
      const maxToward = Math.abs(effOffset) < 4.2 ? 0.022 : 0.052;
      const maxAway = Math.min(0.115, 0.072 * wk * extraLean);
      const rawTilt = (rng() - 0.36) * 2; // biased slightly outward (pulled by wire/ground slump)
      // In local basis (right, up, -fwd): rotateZ(+a) tilts +Y toward -right (towardTrack when effOffset > 0)
      const signedOutward = rawTilt >= 0 ? Math.min(maxAway, rawTilt * maxAway) : Math.max(-maxToward, rawTilt * maxToward);
      const rotZ = effOffset >= 0 ? -signedOutward : signedOutward;
      const rotX = (rng() - 0.5) * 0.088 * wk * (extraLean > 1 ? 1.25 : 1.0);
      dummy.rotateZ(rotZ);
      dummy.rotateX(rotX);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleM4.copy(dummy.matrix);
      poleMatrices.push(poleM4.clone());

      // Exact world point on the tilted pole axis at height yAboveBase (0..h above effPy)
      const poleAt = (yAboveBase: number, out: THREE.Vector3) =>
        out.set(0, THREE.MathUtils.clamp(yAboveBase, 0.2, h - 0.05) - h * 0.5, 0).applyMatrix4(poleM4);

      const wirePt = track.sampleWire(pS, new THREE.Vector3());
      const wx = wirePt.x;
      const wz = wirePt.z;
      const msgClear = msgClearanceAt(pS, smp);
      const msgPt = new THREE.Vector3(wx, wirePt.y + msgClear, wz);

      // Varying cantilever clearance above wire & slightly slipped/crooked collar height on the pole shaft
      const armClear = THREE.MathUtils.clamp(0.24 + rng() * 0.22, 0.22, msgClear - 0.14);
      const armY = smp.wireY + armClear;
      const collarSlip = (rng() - 0.52) * 0.44 * wk;
      const attachLocalY = THREE.MathUtils.clamp(armY - effPy + collarSlip, 4.75, 6.45);

      // Crooked/sloped cantilever tube from exact tilted pole shaft strictly through armWirePt (0 mm gap!)
      const armRoot = poleAt(attachLocalY, new THREE.Vector3());
      const armWirePt = new THREE.Vector3(wx, armY, wz);
      const armDir = _dir.subVectors(armWirePt, armRoot).normalize().clone();
      const armTip = armWirePt.clone().addScaledVector(armDir, 0.22 + rng() * 0.16);
      pushBeam(armRoot, armTip, 0.92, 0.92);

      // Insulator collar seated on the cantilever tube near the pole shaft (+ occasional double patched insulator)
      const armTotalLen = armRoot.distanceTo(armTip);
      if (armTotalLen > 2.0) {
        _ptA.copy(armRoot).lerp(armTip, 0.06);
        _ptB.copy(armRoot).lerp(armTip, 0.14);
        pushBeam(_ptA, _ptB, 1.58, 1.58);
        if (rng() < 0.30 * wk) {
          // Patched second clamp/sleeve or mismatched repair insulator along cantilever
          const rt = 0.28 + rng() * 0.36;
          _ptA.copy(armRoot).lerp(armTip, rt);
          _ptB.copy(armRoot).lerp(armTip, Math.min(0.82, rt + 0.065));
          pushBeam(_ptA, _ptB, 1.48, 1.48);
        }
      }

      // Diagonal stay brace triangulating cantilever arm up to the tilted pole shaft (slightly irregular attach point)
      if (!isForestWood) {
        const braceFrac = 0.56 + rng() * 0.22;
        const braceMid = armRoot.clone().lerp(armTip, braceFrac);
        const braceTopY = Math.min(h - 0.18, attachLocalY + 0.62 + rng() * 0.34);
        poleAt(braceTopY, _ptA);
        pushBeam(_ptA, braceMid, 0.48, 0.48);
        // Occasional makeshift lower knee strut bolted on to shore up a sagging cantilever
        if (rng() < 0.22 * wk) {
          const kneeMid = armRoot.clone().lerp(armTip, 0.24 + rng() * 0.12);
          poleAt(attachLocalY - (0.45 + rng() * 0.25), _ptA);
          pushBeam(_ptA, kneeMid, 0.44, 0.44);
        }

        if (!noMessenger) {
          // Vertical messenger-wire saddle post directly connecting cantilever tube up to the messenger wire (0 mm gap!)
          pushBeam(armWirePt, msgPt, 0.36, 0.36);
          // Compact saddle clamp hugging the messenger wire along the track
          _ptA.copy(msgPt).addScaledVector(smp.forward, -0.09);
          _ptB.copy(msgPt).addScaledVector(smp.forward, 0.09);
          pushBeam(_ptA, _ptB, 0.62, 0.62);
        }
      }

      // Angled steady arm (registration arm) of varying reach straight onto the contact wire (0 mm gap!)
      const armLenToWire = armRoot.distanceTo(armWirePt);
      const fixReach = 0.28 + rng() * 0.26;
      const fixT = armLenToWire > fixReach + 0.15 ? 1 - fixReach / armLenToWire : 0.4;
      const fixRoot = armRoot.clone().lerp(armWirePt, fixT);
      pushBeam(fixRoot, wirePt, 0.34, 0.34);
      // Contact-wire ear clamp directly at wirePt
      _ptA.copy(wirePt).addScaledVector(smp.forward, -0.07);
      _ptB.copy(wirePt).addScaledVector(smp.forward, 0.07);
      pushBeam(_ptA, _ptB, 0.52, 0.52);

      // Save this pole for registering curve pull-off wires & guaranteeing a polyline vertex right at the clamp
      poleAnchorMap.set(p, makeAnchor(pS, true));
      placedPoles.push({
        s: pS,
        pullPt: poleAt(Math.min(h - 0.16, attachLocalY + 0.32), new THREE.Vector3()),
        sideSign: effOffset >= 0 ? 1 : -1,
      });

      // All pole hardware stays cleanly attached (no floating/dangling snapped wire stubs)

      // Warm sodium streetlamp mounted via angled gooseneck bracket + slightly askew metal cobra housing right on the tilted pole!
      if (!isForestWood && smp.surface !== 'grass') {
        const reach = Math.min(2.15, Math.max(0.9, Math.abs(effOffset) * 0.3));
        const lampDy = (rng() - 0.5) * 0.24 * wk;
        poleAt(Math.min(h - 0.42, 6.62 + lampDy), _ptA);
        const topRef = poleAt(Math.min(h - 0.08, 7.22 + lampDy), new THREE.Vector3());
        _ptB.set(
          topRef.x + smp.right.x * (towardTrack * reach),
          topRef.y + (rng() - 0.5) * 0.14 * wk,
          topRef.z + smp.right.z * (towardTrack * reach)
        );
        pushBeam(_ptA, _ptB, 0.72, 0.72);
        // Short lower strut triangulating the streetlamp bracket cleanly to the pole
        const elbow = _ptA.clone().lerp(_ptB, 0.52);
        poleAt(Math.min(h - 0.72, 6.28 + lampDy), _ptA);
        pushBeam(_ptA, elbow, 0.48, 0.48);

        // Metal cobra-head luminaire hood at the exact tip of the bracket arm (slight weathered tilt)
        dummy.position.set(
          _ptB.x + smp.right.x * (towardTrack * 0.22),
          _ptB.y + 0.02,
          _ptB.z + smp.right.z * (towardTrack * 0.22)
        );
        dummy.quaternion.setFromRotationMatrix(m4);
        dummy.rotateZ((rng() - 0.5) * 0.08 * wk);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        hoodMatrices.push(dummy.matrix.clone());

        // Glowing sodium diffuser lens nestled directly flush underneath the metal hood
        dummy.position.y -= 0.085;
        dummy.updateMatrix();
        bulbMatrices.push(dummy.matrix.clone());
      }

      poleTops.push(poleAt(5.1 + (rng() - 0.5) * 0.35 * wk, new THREE.Vector3()));

      // Chaotic tangled utility cables between tilted pole shaft & nearby buildings away from the tracks
      if (
        addCityWires &&
        smp.surface !== 'grass' &&
        (smp.zone === 'bazaar' ||
          smp.zone === 'college' ||
          smp.zone === 'colonial' ||
          smp.zone === 'esplanade')
      ) {
        const wireCount = smp.zone === 'bazaar' ? 3 : 2;
        for (let k = 0; k < wireCount; k++) {
          const syLocal = 4.8 + rng() * 1.3;
          poleAt(syLocal, _ptA);
          const bx = _ptA.x + smp.right.x * outDir * (4.2 + rng() * 2.8) + smp.forward.x * (rng() - 0.5) * 9;
          const bz = _ptA.z + smp.right.z * outDir * (4.2 + rng() * 2.8) + smp.forward.z * (rng() - 0.5) * 9;
          const by = py + 5.4 + rng() * 4.4;
          const mx = (_ptA.x + bx) * 0.5;
          const mz = (_ptA.z + bz) * 0.5;
          const my = Math.max(py + 4.35, (_ptA.y + by) * 0.5 - (0.75 + rng() * 1.15));
          tangledPts.push(_ptA.x, _ptA.y, _ptA.z, mx, my, mz, mx, my, mz, bx, by, bz);
        }
      }
    }
  }

  // 2. Reuse exact canonical straight-chord polygonal vertices from TrackSpline.wireAnchorSs
  //    (guarantees rendered overhead wire and TrackSpline samples match to sub-millimeter precision!)
  // Index placed pole anchors by exact s (0.00 mm match between saddle clamp and messenger polyline vertex!)
  const poleByKey = new Map<number, WireAnchor>();
  for (const [, pa] of poleAnchorMap) {
    poleByKey.set(Math.round(pa.s * 100), pa);
  }
  const sharedAnchors = track.wireAnchorSs;
  if (sharedAnchors && sharedAnchors.length >= 2) {
    for (let k = 0; k < sharedAnchors.length; k++) {
      const sVal = sharedAnchors[k];
      if (sVal > track.totalLength - 0.02) break;
      const existingPole = poleByKey.get(Math.round(sVal * 100));
      anchors.push(existingPole ?? makeAnchor(sVal, false));
    }
    if (track.isOpen) {
      const endKey = Math.round(track.totalLength * 100);
      const endAnchor = poleByKey.get(endKey) ?? makeAnchor(track.totalLength, false);
      if (anchors.length === 0 || track.totalLength - anchors[anchors.length - 1].s > 0.02) {
        anchors.push(endAnchor);
      } else {
        anchors[anchors.length - 1] = endAnchor;
      }
    }
  } else if (effPoleCount <= 0) {
    anchors.push(makeAnchor(0, false));
    anchors.push(makeAnchor(track.totalLength, false));
  } else {
    for (let p = 0; p < effPoleCount; p++) {
      const s0 = p * track.poleSpacing;
      if (s0 >= track.totalLength - 0.1) break;
      const s1 = Math.min(track.totalLength, p < effPoleCount - 1 ? (p + 1) * track.poleSpacing : track.totalLength);
      if (s1 - s0 < 0.25) continue;
      subdivideSpan(s0, poleAnchorMap.has(p), s1, 0);
    }
    if (track.isOpen) {
      anchors.push(makeAnchor(track.totalLength, false));
    }
  }

  // 3. Emit straight polygonal contact wire, unevenly sagging messenger wire, worn/tilted/missing droppers & repair splice clamps
  const wirePts: THREE.Vector3[] = [];
  const msgPts: THREE.Vector3[] = [];
  const spanCount = track.isOpen ? anchors.length - 1 : anchors.length;
  for (let i = 0; i < anchors.length; i++) {
    wirePts.push(anchors[i].wirePt);
  }
  if (!track.isOpen && anchors.length > 1) {
    wirePts.push(anchors[0].wirePt.clone());
  }
  if (wirePts.length >= 2) {
    root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(wirePts), wireMat));
  }

  // Occasional compact splice patch clamps right along straight contact-wire spans (evidence of old wire break repairs)
  for (let i = 0; i < spanCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const spanLen = a.wirePt.distanceTo(b.wirePt);
    const wk = (a.wear + b.wear) * 0.5;
    if (spanLen > 12 && wk > 0.4) {
      const rPatch = supportHash(a.s, 11.7) * 0.5 + 0.5;
      if (rPatch < 0.34 * Math.min(1.2, wk)) {
        const u1 = 0.22 + (supportHash(a.s, 13.1) * 0.5 + 0.5) * 0.56;
        _ptA.lerpVectors(a.wirePt, b.wirePt, u1);
        _dir.subVectors(b.wirePt, a.wirePt).normalize();
        _ptB.copy(_ptA).addScaledVector(_dir, 0.13);
        _ptA.addScaledVector(_dir, -0.13);
        pushBeam(_ptA, _ptB, 0.56, 0.56);
      }
    }
  }

  if (!isForestWood && !noMessenger && spanCount > 0) {
    for (let i = 0; i < spanCount; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % anchors.length];
      const spanLen = a.wirePt.distanceTo(b.wirePt);
      const wk = (a.wear + b.wear) * 0.5;
      const sub = spanLen > 20 ? 4 : spanLen > 12 ? 2 : 1;
      // Uneven messenger tension: some spans stay taut, others droop heavily (always clamped >= 9 cm above contact wire!)
      const sagJitter = 0.65 + (supportHash(a.s, 5.9) * 0.5 + 0.5) * 1.15 * wk;
      const maxSag = Math.min(0.68, ((spanLen * spanLen) / 2000) * sagJitter);
      const evalMsgY = (u: number) => {
        const wy = THREE.MathUtils.lerp(a.wirePt.y, b.wirePt.y, u);
        const rawMy = THREE.MathUtils.lerp(a.msgPt.y, b.msgPt.y, u) - 4 * u * (1 - u) * maxSag;
        return Math.max(wy + 0.09, rawMy);
      };
      for (let k = 0; k < sub; k++) {
        const u = k / sub;
        const hx = THREE.MathUtils.lerp(a.wirePt.x, b.wirePt.x, u);
        const hz = THREE.MathUtils.lerp(a.wirePt.z, b.wirePt.z, u);
        const wy = THREE.MathUtils.lerp(a.wirePt.y, b.wirePt.y, u);
        const my = evalMsgY(u);
        msgPts.push(new THREE.Vector3(hx, my, hz));
        // Worn dropper wire: keep every dropper connected at both ends (~26% slightly tilted for aged look)
        if (k > 0 && spanLen > 12) {
          const rTilt = supportHash(a.s + k * 11.9, 19.3);
          const uTop = Math.abs(rTilt) > 0.45 && wk > 0.5 ? THREE.MathUtils.clamp(u + rTilt * 0.026, 0.06, 0.94) : u;
          const tx = THREE.MathUtils.lerp(a.wirePt.x, b.wirePt.x, uTop);
          const tz = THREE.MathUtils.lerp(a.wirePt.z, b.wirePt.z, uTop);
          const segF = uTop * sub;
          const s0k = Math.min(sub - 1, Math.floor(segF));
          const sT = segF - s0k;
          const ty = THREE.MathUtils.lerp(evalMsgY(s0k / sub), evalMsgY((s0k + 1) / sub), sT);
          tangledPts.push(tx, ty, tz, hx, wy, hz);
        }
      }
      // At intermediate curve vertices (no pole), keep a short jumper linking messenger to contact wire
      if (!a.hasPole) {
        tangledPts.push(a.msgPt.x, a.msgPt.y, a.msgPt.z, a.wirePt.x, a.wirePt.y, a.wirePt.z);
      }
    }
    if (anchors.length > 1) {
      msgPts.push((track.isOpen ? anchors[anchors.length - 1] : anchors[0]).msgPt.clone());
    }
    if (msgPts.length >= 2) {
      root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(msgPts), wireMat));
    }
  }

  // 4. Attach tensioned pull-off guy wires from the nearest outside pole to intermediate curve vertices
  if (placedPoles.length > 0 && anchors.length > 2) {
    const _vPrev = new THREE.Vector3();
    const _vNext = new THREE.Vector3();
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      if (a.hasPole) continue;
      if (track.isOpen && (i === 0 || i === anchors.length - 1)) continue;
      const prev = anchors[(i - 1 + anchors.length) % anchors.length];
      const next = anchors[(i + 1) % anchors.length];
      _vPrev.subVectors(prev.wirePt, a.wirePt).setY(0);
      _vNext.subVectors(next.wirePt, a.wirePt).setY(0);
      if (_vPrev.lengthSq() < 1 || _vNext.lengthSq() < 1) continue;
      _vPrev.normalize();
      _vNext.normalize();
      const dot = THREE.MathUtils.clamp(_vPrev.dot(_vNext), -1, 1);
      // Only install a pull-off when the contact wire actually bends (> ~3 deg)
      if (dot > -0.9986) {
        // Outward bisector opposing the inward resultant force (_vPrev + _vNext) of the two wire chords
        const outX = -(_vPrev.x + _vNext.x);
        const outZ = -(_vPrev.z + _vNext.z);
        const outLen = Math.hypot(outX, outZ);
        if (outLen < 1e-3) continue;
        const ux = outX / outLen;
        const uz = outZ / outLen;
        let bestPole: { pullPt: THREE.Vector3 } | null = null;
        let bestDist2 = 19 * 19;
        for (let pi = 0; pi < placedPoles.length; pi++) {
          const pp = placedPoles[pi];
          const dx = pp.pullPt.x - a.wirePt.x;
          const dz = pp.pullPt.z - a.wirePt.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= bestDist2 || d2 < 2.25) continue;
          // Pole must lie on the OUTSIDE of the bend so the pull-off genuinely pulls outward in tension
          const d = Math.sqrt(d2);
          if ((dx * ux + dz * uz) / d < 0.25) continue;
          bestDist2 = d2;
          bestPole = pp;
        }
        if (bestPole) {
          tangledPts.push(
            bestPole.pullPt.x,
            bestPole.pullPt.y,
            bestPole.pullPt.z,
            a.wirePt.x,
            a.wirePt.y,
            a.wirePt.z
          );
        }
      }
    }
  }

  // Drooping power cables linking consecutive poles
  if (addCityWires && poleTops.length > 2) {
    for (let i = 0; i < poleTops.length; i++) {
      if (track.isOpen && i === poleTops.length - 1) continue;
      const a = poleTops[i];
      const b = poleTops[(i + 1) % poleTops.length];
      if (a.distanceTo(b) > 40) continue;
      for (let strand = 0; strand < 2; strand++) {
        const dy = strand * 0.35;
        const sag = 0.8 + strand * 0.45 + rng() * 0.4;
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5 + dy - sag;
        const mz = (a.z + b.z) * 0.5;
        tangledPts.push(a.x, a.y + dy, a.z, mx, my, mz, mx, my, mz, b.x, b.y + dy, b.z);
      }
    }
  }

  if (poleMatrices.length > 0) {
    const pInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.09, 0.16, 7.4, 7),
      poleMat,
      poleMatrices.length
    );
    for (let i = 0; i < poleMatrices.length; i++) pInst.setMatrixAt(i, poleMatrices[i]);
    pInst.castShadow = true;
    root.add(pInst);

    const aInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 0.09, 0.09),
      poleMat,
      armMatrices.length
    );
    for (let i = 0; i < armMatrices.length; i++) aInst.setMatrixAt(i, armMatrices[i]);
    root.add(aInst);

    if (hoodMatrices.length > 0) {
      const hInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.64, 0.14, 0.28),
        poleMat,
        hoodMatrices.length
      );
      for (let i = 0; i < hoodMatrices.length; i++) hInst.setMatrixAt(i, hoodMatrices[i]);
      root.add(hInst);
    }

    if (bulbMatrices.length > 0) {
      const bInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.48, 0.075, 0.22),
        lampBulbMat,
        bulbMatrices.length
      );
      for (let i = 0; i < bulbMatrices.length; i++) bInst.setMatrixAt(i, bulbMatrices[i]);
      root.add(bInst);
    }
  }

  if (tangledPts.length > 0) {
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.Float32BufferAttribute(tangledPts, 3));
    root.add(new THREE.LineSegments(tGeo, new THREE.LineBasicMaterial({ color: '#141414' })));
  }
}

/** Iconic rusted riveted cantilever steel Karna Bridge over the Karna River */
function buildMainBridge(
  root: THREE.Group,
  tex: TextureLibrary,
  extraTextures: THREE.Texture[],
  waterMeshes: THREE.Mesh[],
  wetRoadMats: THREE.MeshStandardMaterial[],
  lampBulbMat: THREE.MeshBasicMaterial
): void {
  const {
    bridgeHalfLen,
    towerX,
    towerTopY,
    waterY,
  } = MAIN_BRIDGE;
  const deckHalfW = 9.8; // Total deck width 19.6m (2 tram tracks + 2 lanes + trusses!)

  const steelMat = new THREE.MeshStandardMaterial({
    map: tex.bridgeSteel.map,
    bumpMap: tex.bridgeSteel.bumpMap,
    bumpScale: 0.06,
    color: '#9c958b',
    roughness: 0.68,
    metalness: 0.72,
  });
  const darkRustMat = new THREE.MeshStandardMaterial({
    map: tex.rustMetal,
    color: '#634332',
    roughness: 0.85,
    metalness: 0.6,
  });
  const masonryMat = new THREE.MeshStandardMaterial({
    map: tex.masonry,
    roughness: 0.92,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    map: tex.bridgeDeck.map,
    bumpMap: tex.bridgeDeck.bumpMap,
    bumpScale: 0.04,
    roughness: 0.78,
    metalness: 0.08,
  });
  wetRoadMats.push(deckMat);

  // Curved-crown roadway deck + underside girder slab from x = -134 to +134
  const segs = 44;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = THREE.MathUtils.lerp(-bridgeHalfLen - 2, bridgeHalfLen + 2, t);
    const y = getMainBridgeElevation(Math.max(-bridgeHalfLen, Math.min(bridgeHalfLen, x))) - 0.062;
    pos.push(x, y, -deckHalfW - 2.1, x, y, deckHalfW + 2.1);
    const v = t * 28;
    uvs.push(0, v, 1, v);
    if (i < segs) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  deckGeo.setIndex(idx);
  deckGeo.computeVertexNormals();
  const deckMesh = new THREE.Mesh(deckGeo, deckMat);
  deckMesh.receiveShadow = true;
  root.add(deckMesh);

  // Raised outer pedestrian walkways & thick steel edge skirt fascia following deck crown
  for (let i = 0; i < 24; i++) {
    const x0 = THREE.MathUtils.lerp(-bridgeHalfLen - 2, bridgeHalfLen + 2, i / 24);
    const x1 = THREE.MathUtils.lerp(-bridgeHalfLen - 2, bridgeHalfLen + 2, (i + 1) / 24);
    const xm = (x0 + x1) * 0.5;
    const ym = getMainBridgeElevation(Math.max(-bridgeHalfLen, Math.min(bridgeHalfLen, xm)));
    for (const sz of [-1, 1] as const) {
      const walk = new THREE.Mesh(
        new THREE.BoxGeometry(x1 - x0 + 0.12, 1.45, 2.0),
        darkRustMat
      );
      walk.position.set(xm, ym - 0.58, sz * (deckHalfW + 1.1));
      root.add(walk);
    }
  }

  // Sweeping iconic Karna cantilever upper chord curve
  const getTopChordY = (x: number): number => {
    const ax = Math.abs(x);
    if (ax >= towerX) {
      // Anchor span sloping gracefully from abutment (y=15.5) up to tower (y=35.5)
      const t = (bridgeHalfLen - ax) / (bridgeHalfLen - towerX);
      return 15.2 + (towerTopY - 16.0) * Math.pow(t, 1.32);
    }
    if (ax >= 28) {
      // Cantilever arm sweeping gracefully down from tower (35.5) to hinge (18.8)
      const t = (ax - 28) / (towerX - 28);
      return 18.8 + (towerTopY - 19.6) * Math.pow(t, 1.45);
    }
    // Central suspended parabolic arch peaking at x = 0 (y = 21.8)
    const t = ax / 28;
    return 21.8 - 3.0 * t * t;
  };

  const struts = new StrutBatch();
  const bays = 24;
  const xStep = (bridgeHalfLen * 2) / bays;
  const nodesBotL: THREE.Vector3[] = [];
  const nodesBotR: THREE.Vector3[] = [];
  const nodesTopL: THREE.Vector3[] = [];
  const nodesTopR: THREE.Vector3[] = [];
  const nodesMidL: THREE.Vector3[] = [];
  const nodesMidR: THREE.Vector3[] = [];

  for (let i = 0; i <= bays; i++) {
    const x = -bridgeHalfLen + i * xStep;
    const by = getMainBridgeElevation(x) + 0.15;
    const ty = getTopChordY(x);
    const my = by + (ty - by) * 0.48;
    nodesBotL.push(new THREE.Vector3(x, by, -deckHalfW));
    nodesBotR.push(new THREE.Vector3(x, by, deckHalfW));
    nodesTopL.push(new THREE.Vector3(x, ty, -deckHalfW));
    nodesTopR.push(new THREE.Vector3(x, ty, deckHalfW));
    nodesMidL.push(new THREE.Vector3(x, my, -deckHalfW));
    nodesMidR.push(new THREE.Vector3(x, my, deckHalfW));
  }

  for (let i = 0; i <= bays; i++) {
    const isTower = Math.abs(Math.abs(nodesBotL[i].x) - towerX) < 1.5;
    const postW = isTower ? 1.55 : 0.62;
    // Vertical posts on both trusses
    struts.add(nodesBotL[i], nodesTopL[i], postW, postW);
    struts.add(nodesBotR[i], nodesTopR[i], postW, postW);

    // Overhead wind-bracing transverse crossbeam & knee braces
    const clearanceY = Math.max(nodesBotL[i].y + 8.6, nodesTopL[i].y - 1.2);
    const crossL = new THREE.Vector3(nodesBotL[i].x, clearanceY, -deckHalfW);
    const crossR = new THREE.Vector3(nodesBotR[i].x, clearanceY, deckHalfW);
    struts.add(crossL, crossR, isTower ? 1.25 : 0.55, isTower ? 1.1 : 0.55);
    struts.add(nodesTopL[i], nodesTopR[i], isTower ? 1.15 : 0.48, 0.48);

    // Overhead portal X-bracing between clearance beam and top chord on taller sections
    if (nodesTopL[i].y - clearanceY > 2.2) {
      struts.add(crossL, nodesTopR[i], 0.34);
      struts.add(crossR, nodesTopL[i], 0.34);
    }

    // Twin overhead contact-wire dropper struts down to tram wire height!
    const wireY = nodesBotL[i].y + 5.55;
    struts.add(
      new THREE.Vector3(nodesBotL[i].x, wireY + 0.12, -deckHalfW + 0.3),
      new THREE.Vector3(nodesBotR[i].x, wireY + 0.12, deckHalfW - 0.3),
      0.16,
      0.16
    );
    for (const tz of [-MAIN_BRIDGE.trackHalfSep, MAIN_BRIDGE.trackHalfSep]) {
      struts.add(
        new THREE.Vector3(nodesBotL[i].x, wireY + 0.12, tz),
        new THREE.Vector3(nodesBotL[i].x, nodesBotL[i].y - 0.15 + 5.45, tz),
        0.09,
        0.09
      );
    }

    // Knee braces for massive industrial cathedral look
    const kneeL = new THREE.Vector3(nodesBotL[i].x, clearanceY - 2.2, -deckHalfW);
    const kneeR = new THREE.Vector3(nodesBotR[i].x, clearanceY - 2.2, deckHalfW);
    const kInL = new THREE.Vector3(nodesBotL[i].x, clearanceY, -deckHalfW + 2.6);
    const kInR = new THREE.Vector3(nodesBotR[i].x, clearanceY, deckHalfW - 2.6);
    struts.add(kneeL, kInL, 0.34);
    struts.add(kneeR, kInR, 0.34);

    if (i < bays) {
      // Bottom & top chords
      struts.add(nodesBotL[i], nodesBotL[i + 1], 0.95, 0.95);
      struts.add(nodesBotR[i], nodesBotR[i + 1], 0.95, 0.95);
      struts.add(nodesTopL[i], nodesTopL[i + 1], 0.92, 0.92);
      struts.add(nodesTopR[i], nodesTopR[i + 1], 0.92, 0.92);

      // Middle sub-chord
      struts.add(nodesMidL[i], nodesMidL[i + 1], 0.36);
      struts.add(nodesMidR[i], nodesMidR[i + 1], 0.36);

      // Rich K / X diagonal lattice bracing on both truss faces!
      struts.add(nodesBotL[i], nodesTopL[i + 1], 0.42);
      struts.add(nodesTopL[i], nodesBotL[i + 1], 0.42);
      struts.add(nodesBotR[i], nodesTopR[i + 1], 0.42);
      struts.add(nodesTopR[i], nodesBotR[i + 1], 0.42);

      // Overhead roof lateral X-bracing
      struts.add(nodesTopL[i], nodesTopR[i + 1], 0.32);
      struts.add(nodesTopR[i], nodesTopL[i + 1], 0.32);

      // Outer handrail bars
      const railOffset = deckHalfW + 1.9;
      for (const sz of [-1, 1] as const) {
        struts.add(
          new THREE.Vector3(nodesBotL[i].x, nodesBotL[i].y + 1.25, sz * railOffset),
          new THREE.Vector3(nodesBotL[i + 1].x, nodesBotL[i + 1].y + 1.25, sz * railOffset),
          0.14
        );
      }

      // Bridge warm sodium lamps every 2 bays — mounted via steel bracket + diagonal brace directly onto truss post
      if (i % 2 === 1) {
        for (const sz of [-1, 1] as const) {
          const lx = nodesBotL[i].x;
          const ly = nodesBotL[i].y + 6.4;
          const lz = sz * (deckHalfW - 0.85);
          const postZ = sz * deckHalfW;
          struts.add(new THREE.Vector3(lx, ly + 0.1, postZ), new THREE.Vector3(lx, ly + 0.1, lz), 0.11);
          struts.add(new THREE.Vector3(lx, ly + 0.58, postZ), new THREE.Vector3(lx, ly + 0.1, sz * (deckHalfW - 0.6)), 0.075);
          const hood = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.42), steelMat);
          hood.position.set(lx, ly + 0.09, lz);
          root.add(hood);
          const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.09, 0.3), lampBulbMat);
          bulb.position.set(lx, ly - 0.01, lz);
          root.add(bulb);
        }
      }
    }
  }

  // Twin monumental H-tower caps & twin masonry river piers
  for (const tx of [-towerX, towerX]) {
    for (const sz of [-1, 1] as const) {
      // Decorative riveted tower cap pylon
      const cap = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, 2.8), steelMat);
      cap.position.set(tx, towerTopY + 1.2, sz * deckHalfW);
      root.add(cap);

      // Massive twin-column vertical tower reinforcement seated cleanly onto the lowered river pier cap
      const legBotY = Math.min(getMainBridgeElevation(tx - 5.2), getMainBridgeElevation(tx + 5.2)) - 0.85;
      const leg = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, towerTopY - legBotY, 2.1),
        steelMat
      );
      leg.position.set(tx, (towerTopY + legBotY) * 0.5, sz * deckHalfW);
      leg.castShadow = true;
      root.add(leg);
    }
    // High horizontal tower portal lintels
    for (const py of [towerTopY - 0.4, towerTopY - 6.8, towerTopY - 13.5]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.5, deckHalfW * 2 + 1.2), steelMat);
      beam.position.set(tx, py, 0);
      root.add(beam);
    }
    // Massive stained concrete masonry river pier strictly BELOW the sloping bridge deck (never protruding through tracks!)
    const pierTopY = Math.min(getMainBridgeElevation(tx - 5.2), getMainBridgeElevation(tx + 5.2)) - 0.85;
    const pierBotY = waterY - 3.0;
    const pierH = Math.max(2.0, pierTopY - pierBotY);
    const pier = new THREE.Mesh(
      new THREE.BoxGeometry(9.6, pierH, deckHalfW * 2 + 6.5),
      masonryMat
    );
    pier.name = `main_bridge_pier_${tx > 0 ? 'e' : 'w'}`;
    pier.position.set(tx, pierBotY + pierH * 0.5, 0);
    pier.receiveShadow = true;
    root.add(pier);
  }

  // Abutment stone portals & vintage riveted entrance signs at both bridge ends!
  const plaqueTex = makeSignTexture(
    'KARNA BRIDGE · МОСТ КАРНА',
    'KARNAPUR · 1941',
    '#2a2622',
    '#ebd8a4',
    '#9e5b2e',
    768,
    128
  );
  extraTextures.push(plaqueTex);
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    roughness: 0.72,
    metalness: 0.25,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: '#2e2b27',
    roughness: 0.75,
    metalness: 0.72,
  });

  for (const dir of [-1, 1] as const) {
    const ax = dir * bridgeHalfLen;
    const ay = MAIN_BRIDGE.abutmentY;
    // Keep masonry abutment top strictly BELOW the lowest sloping viaduct asphalt at its outer edge!
    const outerX = bridgeHalfLen + 9.0;
    const abutTopY = getMainBridgeElevation(outerX) - 0.38;
    const abutBotY = waterY - 3.0;
    const abutH = abutTopY - abutBotY;
    const abut = new THREE.Mesh(
      new THREE.BoxGeometry(11, abutH, deckHalfW * 2 + 6.4),
      masonryMat
    );
    abut.name = `main_bridge_abutment_${dir > 0 ? 'e' : 'w'}`;
    abut.position.set(ax + dir * 2.5, abutBotY + abutH * 0.5, 0);
    root.add(abut);

    // Side parapet masonry wing pillars strictly OUTSIDE the road deck (never inside asphalt!)
    for (const sz of [-1, 1] as const) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(11, 2.2, 2.6), masonryMat);
      wing.position.set(ax + dir * 2.5, abutTopY + 1.1, sz * (deckHalfW + 1.9));
      root.add(wing);
    }

    // Crisp riveted steel expansion joint strip bridging viaduct asphalt & steel deck
    const joint = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, deckHalfW * 2 - 0.4), jointMat);
    joint.position.set(ax, ay - 0.068, 0);
    root.add(joint);

    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.85, 12.2), plaqueMat);
    sign.position.set(ax + dir * 0.4, ay + 9.2, 0);
    root.add(sign);
  }

  // Build single batched instanced steel truss mesh!
  root.add(struts.build(steelMat, false));

  // Murky animated Karna River surface
  const waterMat = new THREE.MeshStandardMaterial({
    map: tex.water,
    color: '#5a634b',
    roughness: 0.22,
    metalness: 0.35,
  });
  const river = new THREE.Mesh(new THREE.PlaneGeometry(256, 5400), waterMat);
  river.rotation.x = -Math.PI * 0.5;
  river.position.set(0, waterY, 0);
  river.receiveShadow = true;
  root.add(river);
  waterMeshes.push(river);

  // Sloping muddy riverbanks & stepped stone ghats!
  const bankMat = new THREE.MeshStandardMaterial({ color: '#4c4637', roughness: 0.96 });
  for (const side of [-1, 1] as const) {
    const bank = new THREE.Mesh(new THREE.BoxGeometry(16, 4.8, 5400), bankMat);
    bank.position.set(side * 130, waterY * 0.5 - 0.1, 0);
    bank.rotation.z = side * 0.28;
    root.add(bank);

    // Stepped stone ghats along the riverbank flanking the bridge
    for (const gz of [-65, 58, 145, -155]) {
      for (let st = 0; st < 5; st++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.75, 28), masonryMat);
        step.position.set(side * (123 - st * 1.4), -0.4 - st * 0.75, gz);
        root.add(step);
      }
    }
  }
}

/** Distinct architectural steel arch (North) or modern cable-stayed (South) river bridge */
function buildSecondaryBridge(
  root: THREE.Group,
  zCenter: number,
  style: 'arch' | 'cable',
  tex: TextureLibrary,
  extraTextures: THREE.Texture[],
  wetRoadMats: THREE.MeshStandardMaterial[],
  lampBulbMat: THREE.MeshBasicMaterial
): void {
  const { bridgeHalfLen, towerX, waterY } = MAIN_BRIDGE;
  const deckHalfW = 9.8;
  const g = new THREE.Group();
  g.position.set(0, 0, zCenter);

  const deckMat = new THREE.MeshStandardMaterial({
    map: tex.bridgeDeck.map,
    bumpMap: tex.bridgeDeck.bumpMap,
    bumpScale: 0.04,
    roughness: 0.78,
    metalness: 0.08,
  });
  wetRoadMats.push(deckMat);
  const steelMat = new THREE.MeshStandardMaterial({
    map: tex.bridgeSteel.map,
    color: style === 'arch' ? '#36555c' : '#d6d2c8',
    roughness: style === 'arch' ? 0.56 : 0.44,
    metalness: style === 'arch' ? 0.76 : 0.35,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: style === 'arch' ? '#243a40' : '#c98836',
    roughness: 0.5,
    metalness: 0.65,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: '#e5e2da',
    roughness: 0.35,
    metalness: 0.75,
  });
  const masonryMat = new THREE.MeshStandardMaterial({ map: tex.masonry, roughness: 0.92 });
  const railMat = new THREE.MeshStandardMaterial({ color: '#2b3136', roughness: 0.65, metalness: 0.72 });

  // Curved-crown deck slab matching getMainBridgeElevation(x)
  const segs = 36;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = THREE.MathUtils.lerp(-bridgeHalfLen - 2, bridgeHalfLen + 2, t);
    const y = getMainBridgeElevation(THREE.MathUtils.clamp(x, -bridgeHalfLen, bridgeHalfLen)) - 0.062;
    pos.push(x, y, -deckHalfW - 2.0, x, y, deckHalfW + 2.0);
    uvs.push(0, t * 28, 1, t * 28);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  deckGeo.setIndex(idx);
  deckGeo.computeVertexNormals();
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.receiveShadow = true;
  g.add(deck);

  // Curve-following under-deck box girder & side parapets (strictly flush with getMainBridgeElevation!)
  const ribSegs = 20;
  for (let i = 0; i < ribSegs; i++) {
    const x0 = THREE.MathUtils.lerp(-bridgeHalfLen - 2, bridgeHalfLen + 2, i / ribSegs);
    const x1 = THREE.MathUtils.lerp(-bridgeHalfLen - 2, bridgeHalfLen + 2, (i + 1) / ribSegs);
    const xm = (x0 + x1) * 0.5;
    const ym = getMainBridgeElevation(THREE.MathUtils.clamp(xm, -bridgeHalfLen, bridgeHalfLen));
    const slope = Math.atan2(
      getMainBridgeElevation(THREE.MathUtils.clamp(x1, -bridgeHalfLen, bridgeHalfLen)) -
        getMainBridgeElevation(THREE.MathUtils.clamp(x0, -bridgeHalfLen, bridgeHalfLen)),
      x1 - x0
    );
    const segL = Math.hypot(x1 - x0, 0) + 0.25;
    const under = new THREE.Mesh(new THREE.BoxGeometry(segL, 1.15, deckHalfW * 2 + 2.2), accentMat);
    under.position.set(xm, ym - 0.72, 0);
    under.rotation.z = slope;
    g.add(under);
    for (const sz of [-1, 1] as const) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(segL, 0.95, 0.45), railMat);
      curb.position.set(xm, ym + 0.42, sz * (deckHalfW + 0.6));
      curb.rotation.z = slope;
      g.add(curb);
    }
  }

  // Masonry abutments & expansion joint plaques
  const title = style === 'arch' ? 'СЕВЕРНЫЙ МОСТ' : 'ЮЖНЫЙ ВАНТОВЫЙ МОСТ';
  const plaqueTex = makeSignTexture(title, 'KTC · р. КАРНА', style === 'arch' ? '#1c3a40' : '#2d261e', '#f2e6c9', '#c98836', 512, 84);
  extraTextures.push(plaqueTex);
  const plaqueMat = new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.65 });
  for (const dir of [-1, 1] as const) {
    const ax = dir * bridgeHalfLen;
    const ay = getMainBridgeElevation(ax);
    // Keep secondary bridge masonry abutment strictly BELOW the sloping viaduct deck at its outer edge!
    const secPierTopY = Math.min(getMainBridgeElevation(ax), getMainBridgeElevation(ax + dir * 10.0)) - 0.85;
    const secPierBotY = waterY - 3.0;
    const secPierH = Math.max(2.0, secPierTopY - secPierBotY);
    const pier = new THREE.Mesh(new THREE.BoxGeometry(10, secPierH, deckHalfW * 2 + 5), masonryMat);
    pier.name = `sec_bridge_abut_${style}_${dir > 0 ? 'e' : 'w'}`;
    pier.position.set(ax + dir * 4.5, secPierBotY + secPierH * 0.5, 0);
    g.add(pier);
    const portalBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.2, deckHalfW * 2 + 2.2), steelMat);
    portalBar.position.set(ax, ay + 8.9, 0);
    g.add(portalBar);
    for (const sz of [-1, 1] as const) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.3, 9.6, 1.3), steelMat);
      post.position.set(ax, ay + 4.4, sz * (deckHalfW + 0.8));
      g.add(post);
    }
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.65, 11.8), plaqueMat);
    sign.position.set(ax + dir * 0.62, ay + 9.0, 0);
    g.add(sign);
  }

  const struts = new StrutBatch();
  if (style === 'arch') {
    // Soaring twin steel-teal parabolic through-arches + vertical tension hangers + overhead wind bracing!
    const archSteps = 22;
    const archSpan = bridgeHalfLen - 2;
    const archRise = 27.5;
    const archY = (x: number) => {
      const u = x / archSpan;
      return getMainBridgeElevation(archSpan) + archRise * (1 - u * u);
    };
    for (const sz of [-1, 1] as const) {
      const z = sz * (deckHalfW + 0.9);
      for (let i = 0; i < archSteps; i++) {
        const x0 = THREE.MathUtils.lerp(-archSpan, archSpan, i / archSteps);
        const x1 = THREE.MathUtils.lerp(-archSpan, archSpan, (i + 1) / archSteps);
        const y0 = archY(x0);
        const y1 = archY(x1);
        struts.add(new THREE.Vector3(x0, y0, z), new THREE.Vector3(x1, y1, z), 0.78);
        struts.add(new THREE.Vector3(x0, y0 + 1.85, z), new THREE.Vector3(x1, y1 + 1.85, z), 0.42);
        if (i > 0) {
          const dy = getMainBridgeElevation(x0);
          struts.add(new THREE.Vector3(x0, dy - 0.1, z), new THREE.Vector3(x0, y0, z), 0.11);
        }
      }
    }
    // Overhead K-bracing connecting both parabolic ribs
    for (let i = 4; i <= archSteps - 4; i += 2) {
      const x = THREE.MathUtils.lerp(-archSpan, archSpan, i / archSteps);
      const y = archY(x);
      if (y > getMainBridgeElevation(x) + 8.5) {
        struts.add(new THREE.Vector3(x, y, -deckHalfW - 0.9), new THREE.Vector3(x, y, deckHalfW + 0.9), 0.46);
      }
    }
    g.add(struts.build(steelMat, false));
  } else {
    // Modern twin A-frame cable-stayed pylons at x = ±towerX with fanned diagonal stay cables!
    const pylonH = 44;
    const cableCollector = new StrutBatch();
    for (const side of [-1, 1] as const) {
      const px = side * towerX;
      const py = getMainBridgeElevation(px);
      const caisTopY = Math.min(getMainBridgeElevation(px - 4.6), getMainBridgeElevation(px + 4.6)) - 0.85;
      const caisBotY = waterY - 3.0;
      const caisH = Math.max(2.0, caisTopY - caisBotY);
      const caisson = new THREE.Mesh(new THREE.BoxGeometry(8.5, caisH, deckHalfW * 2 + 6), masonryMat);
      caisson.name = `cable_bridge_caisson_${side > 0 ? 'e' : 'w'}`;
      caisson.position.set(px, caisBotY + caisH * 0.5, 0);
      g.add(caisson);
      const apex = new THREE.Vector3(px, py + pylonH, 0);
      for (const sz of [-1, 1] as const) {
        const zLeg = sz * (deckHalfW + 1.3);
        struts.add(new THREE.Vector3(px, py - 1.0, zLeg), new THREE.Vector3(px, py + pylonH - 2, sz * 1.4), 1.35);
      }
      // Cross-beams & glowing amber architectural crown cap
      const cross = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.8, deckHalfW * 1.45), accentMat);
      cross.position.set(px, py + 11.2, 0);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(2.8, 3.2, 3.6), accentMat);
      crown.position.copy(apex);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 8), lampBulbMat);
      beacon.position.set(px, py + pylonH + 2.4, 0);
      g.add(cross, crown, beacon);

      // Fanning stay cables to both sides of each pylon (10 pairs per pylon!)
      for (const anchorDir of [-1, 1] as const) {
        for (let k = 1; k <= 5; k++) {
          const ax = px + anchorDir * (k * 11.2);
          if (Math.abs(ax) > bridgeHalfLen - 1.5) continue;
          const ay = getMainBridgeElevation(ax) + 0.3;
          const ty = py + pylonH - 2.5 - (5 - k) * 3.1;
          for (const sz of [-1, 1] as const) {
            cableCollector.add(
              new THREE.Vector3(px, ty, sz * (1.2 + (5 - k) * 0.18)),
              new THREE.Vector3(ax, ay, sz * (deckHalfW + 0.7)),
              0.085
            );
          }
        }
      }
    }
    g.add(struts.build(steelMat, false));
    g.add(cableCollector.build(cableMat, false));
  }

  // Warm deck lamps along both sides — each globe mounted atop a steel post anchored to the bridge curb
  const postGeo = new THREE.CylinderGeometry(0.08, 0.13, 6.25, 6);
  const collarGeo = new THREE.CylinderGeometry(0.18, 0.11, 0.22, 6);
  const globeGeo = new THREE.SphereGeometry(0.26, 8, 6);
  for (let x = -bridgeHalfLen + 14; x <= bridgeHalfLen - 14; x += 28) {
    const y = getMainBridgeElevation(x);
    for (const sz of [-1, 1] as const) {
      const lz = sz * (deckHalfW + 0.4);
      const post = new THREE.Mesh(postGeo, steelMat);
      post.position.set(x, y + 3.08, lz);
      g.add(post);
      const collar = new THREE.Mesh(collarGeo, steelMat);
      collar.position.set(x, y + 6.22, lz);
      g.add(collar);
      const bulb = new THREE.Mesh(globeGeo, lampBulbMat);
      bulb.position.set(x, y + 6.48, lz);
      g.add(bulb);
    }
  }
  root.add(g);
}

/** Signature landmarks for the expanded Grand Karnapur outer districts (Observatory, Lighthouse, Techpark) */
function buildOuterLandmarks(
  root: THREE.Group,
  chunks: ChunkGrid,
  tex: TextureLibrary,
  lampBulbMat: THREE.MeshBasicMaterial,
  obstacles: WorldObstacle[]
): void {
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#d8cfb8', roughness: 0.82 });
  const domeMat = new THREE.MeshStandardMaterial({ color: '#5c7c76', roughness: 0.38, metalness: 0.68 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#262d33', roughness: 0.5, metalness: 0.6 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#395a6e', roughness: 0.16, metalness: 0.82 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#b53b2a', roughness: 0.65 });

  // 1) Old Observatory Dome on the NW ridge (-780, -920)
  {
    const g = new THREE.Group();
    g.position.set(-780, 0, -920);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(16, 17.5, 13, 20), stoneMat);
    drum.position.y = 6.5;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(15.6, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), domeMat);
    dome.position.y = 13;
    const slit = new THREE.Mesh(new THREE.BoxGeometry(3.2, 16, 16.5), darkMat);
    slit.position.set(0, 20.5, 4);
    const terrace = new THREE.Mesh(new THREE.CylinderGeometry(23, 24, 1.4, 24), stoneMat);
    terrace.position.y = 0.7;
    g.add(terrace, drum, dome, slit);
    chunks.addAt(-780, -920, g);
    obstacles.push({ x: -780, z: -920, r: 22 });
  }

  // 2) Northern Cape Lighthouse near NE outer bend (1180, -940)
  {
    const g = new THREE.Group();
    g.position.set(1180, 0, -940);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 8.2, 10, 14), stoneMat);
    base.position.y = 5;
    const mid = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 6.8, 12, 14), stripeMat);
    mid.position.y = 16;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 5.2, 11, 14), stoneMat);
    top.position.y = 27.5;
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 4.6, 1.2, 14), darkMat);
    gallery.position.y = 33.4;
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.0, 4.4, 12), lampBulbMat);
    lantern.position.y = 36.2;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.8, 3.6, 12), stripeMat);
    cap.position.y = 40.2;
    g.add(base, mid, top, gallery, lantern, cap);
    chunks.addAt(1180, -940, g);
    obstacles.push({ x: 1180, z: -940, r: 9 });
  }

  // 3) Modern Glass Techpark "Восток" tower cluster in the SE corner (1120, 880)
  const towers: [number, number, number, number, number][] = [
    [1120, 880, 22, 54, 20],
    [1162, 895, 18, 40, 18],
    [1084, 912, 16, 32, 16],
  ];
  for (const [tx, tz, tw, th, td] of towers) {
    const g = new THREE.Group();
    g.position.set(tx, 0, tz);
    const body = new THREE.Mesh(new THREE.BoxGeometry(tw, th, td), glassMat);
    body.position.y = th * 0.5;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.8, 1.8, td + 0.8), darkMat);
    trim.position.y = th - 0.8;
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.4, 10, 6), darkMat);
    spire.position.y = th + 5;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.55, 6, 6), lampBulbMat);
    bulb.position.y = th + 10.2;
    g.add(body, trim, spire, bulb);
    chunks.addAt(tx, tz, g);
    obstacles.push({ x: tx, z: tz, r: Math.max(tw, td) * 0.58 });
  }
  void root;
  void tex;
}

/** Low rusted iron plate-girder canal bridge for Route 36 */
function buildCanalBridge(
  root: THREE.Group,
  tex: TextureLibrary,
  waterMeshes: THREE.Mesh[]
): void {
  const { centerX, centerZ, canalStartX, bridgeHalfLen, canalHalfWidth, waterY } = CANAL_BRIDGE;
  const cx = centerX - 2.15; // centered between outer and inner tracks
  const deckW = 20.5;

  const rustMat = new THREE.MeshStandardMaterial({
    map: tex.bridgeSteel.map,
    color: '#7a452d',
    roughness: 0.86,
    metalness: 0.62,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    map: tex.bridgeDeck.map,
    roughness: 0.84,
  });

  const segs = 12;
  for (let i = 0; i < segs; i++) {
    const z0 = THREE.MathUtils.lerp(centerZ - bridgeHalfLen, centerZ + bridgeHalfLen, i / segs);
    const z1 = THREE.MathUtils.lerp(centerZ - bridgeHalfLen, centerZ + bridgeHalfLen, (i + 1) / segs);
    const zm = (z0 + z1) * 0.5;
    const ym = getCanalElevation(zm);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.6, z1 - z0 + 0.15), deckMat);
    slab.position.set(cx, ym - 0.365, zm);
    slab.receiveShadow = true;
    root.add(slab);

    // Heavy riveted side plate girders
    for (const sx of [-1, 1] as const) {
      const girder = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.2, z1 - z0 + 0.1), rustMat);
      girder.position.set(cx + sx * (deckW * 0.5), ym + 0.65, zm);
      girder.castShadow = true;
      root.add(girder);
    }
  }

  // Masonry abutments — top strictly BELOW sloping ramp asphalt at its outer edge!
  const masMat = new THREE.MeshStandardMaterial({ map: tex.masonry, roughness: 0.92 });
  const abutTopY = getCanalElevation(centerZ + canalHalfWidth + 4.8) - 0.38;
  const abutBotY = waterY - 1.2;
  const abutH = abutTopY - abutBotY;
  for (const sz of [-1, 1] as const) {
    const ab = new THREE.Mesh(new THREE.BoxGeometry(deckW + 2, abutH, 4.5), masMat);
    ab.name = `canal_bridge_abutment_${sz > 0 ? 's' : 'n'}`;
    ab.position.set(cx, abutBotY + abutH * 0.5, centerZ + sz * (canalHalfWidth + 2.2));
    root.add(ab);
  }

  // Murky greenish canal water (extends from canalStartX eastward to x = 3400)
  const canalLen = WORLD_LANDMARKS.worldHalfW - canalStartX;
  const canalMidX = canalStartX + canalLen * 0.5;
  const cWaterMat = new THREE.MeshStandardMaterial({
    map: tex.water,
    color: '#344732',
    roughness: 0.25,
    metalness: 0.3,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(canalLen, canalHalfWidth * 2 + 2), cWaterMat);
  water.rotation.x = -Math.PI * 0.5;
  water.position.set(canalMidX, waterY, centerZ);
  root.add(water);
  waterMeshes.push(water);

  // Canal retaining walls along both banks (kept flush beneath ground level so they never poke up)
  for (const sz of [-1, 1] as const) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(canalLen, 3.0, 2.2), masMat);
    wall.position.set(canalMidX, -1.72, centerZ + sz * (canalHalfWidth + 1.0));
    root.add(wall);
  }
  // Stone headwall closing west end of canal cleanly at canalStartX
  const headwall = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, canalHalfWidth * 2 + 4), masMat);
  headwall.position.set(canalStartX, -1.8, centerZ);
  root.add(headwall);
}

/** Grand weathered terracotta Karnapur Station facade at Route 25 east apex */
function buildMainStation(
  root: THREE.Group,
  tex: TextureLibrary,
  extraTextures: THREE.Texture[],
  facadeMats: THREE.MeshStandardMaterial[]
): void {
  tex.stationFacade.map.repeat.set(4, 1);
  if (tex.stationFacade.emissiveMap) tex.stationFacade.emissiveMap.repeat.set(4, 1);
  if (tex.stationFacade.bumpMap) tex.stationFacade.bumpMap.repeat.set(4, 1);
  const mat = new THREE.MeshStandardMaterial({
    map: tex.stationFacade.map,
    emissiveMap: tex.stationFacade.emissiveMap,
    emissive: new THREE.Color('#ffbd6b'),
    emissiveIntensity: 0.08,
    bumpMap: tex.stationFacade.bumpMap,
    bumpScale: 0.06,
    roughness: 0.85,
  });
  facadeMats.push(mat);

  const trimMat = new THREE.MeshStandardMaterial({ color: '#c8b691', roughness: 0.86 });
  const g = new THREE.Group();
  // Set slightly east of the East Bank loop_east apex (x ≈ 892) facing west down the bridge
  g.position.set(WORLD_LANDMARKS.stationX, 0, 0);

  const main = new THREE.Mesh(new THREE.BoxGeometry(24, 17, 78), mat);
  main.position.y = 8.5;
  main.castShadow = true;
  main.receiveShadow = true;
  g.add(main);

  // 4 domed Mughal-colonial clock towers
  for (const tz of [-34, -14, 14, 34]) {
    const isOuter = Math.abs(tz) > 20;
    const th = isOuter ? 25 : 29;
    const tw = isOuter ? 7.5 : 8.5;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(tw, th, tw), mat);
    tower.position.set(-10.5, th * 0.5, tz);
    g.add(tower);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(tw * 0.42, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
      trimMat
    );
    dome.position.set(-10.5, th, tz);
    g.add(dome);
  }

  const signTex = makeSignTexture(
    'KARNAPUR STATION · ВОКЗАЛ КАРНАПУР',
    'KARNAPUR JUNCTION · RAILWAYS',
    '#6e2219',
    '#f4e6c4',
    '#d2ae66',
    768,
    144
  );
  extraTextures.push(signTex);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 4.2),
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7 })
  );
  sign.rotation.y = -Math.PI * 0.5;
  sign.position.set(-12.3, 18.2, 0);
  g.add(sign);

  root.add(g);
}

/** Compact static parked spare tram model for adjacent depot stalls */
function buildParkedDepotTram(
  lowerColor: string,
  upperColor: string,
  stripeColor: string,
  length: number,
  tex: TextureLibrary
): THREE.Group {
  const tg = new THREE.Group();
  const lowMat = new THREE.MeshStandardMaterial({ color: lowerColor, map: tex.tramGrime, roughness: 0.72, metalness: 0.14 });
  const upMat = new THREE.MeshStandardMaterial({ color: upperColor, map: tex.tramGrime, roughness: 0.76, metalness: 0.08 });
  const stMat = new THREE.MeshStandardMaterial({ color: stripeColor, roughness: 0.68 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#564e44', map: tex.rustMetal, roughness: 0.9, metalness: 0.25 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#201d1a', roughness: 0.85, metalness: 0.6 });
  const winMat = new THREE.MeshStandardMaterial({ color: '#1b2e35', roughness: 0.15, metalness: 0.35 });

  const W = 2.34;
  const under = new THREE.Mesh(new THREE.BoxGeometry(W - 0.16, 0.32, length - 0.4), ironMat);
  under.position.y = 0.56;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(W, 0.88, length), lowMat);
  lower.position.y = 1.16;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, 0.11, length + 0.02), stMat);
  stripe.position.y = 1.48;
  const upper = new THREE.Mesh(new THREE.BoxGeometry(W - 0.02, 1.38, length - 0.1), upMat);
  upper.position.y = 2.29;
  const sideWin = new THREE.Mesh(new THREE.BoxGeometry(W + 0.015, 0.88, length - 0.7), winMat);
  sideWin.position.y = 2.16;
  const endWin = new THREE.Mesh(new THREE.BoxGeometry(W - 0.44, 0.88, length + 0.01), winMat);
  endWin.position.y = 2.16;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W + 0.02, 0.24, length - 0.16), roofMat);
  roof.position.y = 3.08;
  const mon = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.22, length - 2.4), roofMat);
  mon.position.y = 3.28;
  tg.add(under, lower, stripe, upper, sideWin, endWin, roof, mon);

  // Side window mullions
  const bays = Math.max(4, Math.round(length / 1.55));
  for (let i = 0; i <= bays; i++) {
    const mz = -length * 0.5 + 0.35 + (i / bays) * (length - 0.7);
    const pil = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, 0.92, 0.12), upMat);
    pil.position.set(0, 2.16, mz);
    tg.add(pil);
  }
  // Twin bogie silhouettes & bumpers
  for (const bz of [-length * 0.3, length * 0.3]) {
    const bog = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.42, 2.1), ironMat);
    bog.position.set(0, 0.28, bz);
    tg.add(bog);
  }
  for (const sz of [-1, 1]) {
    const bmp = new THREE.Mesh(new THREE.BoxGeometry(W - 0.06, 0.18, 0.22), ironMat);
    bmp.position.set(0, 0.72, sz * (length * 0.5 + 0.1));
    tg.add(bmp);
  }
  return tg;
}

/**
 * Truly hollow, drivable 3-stall Karnapur brick tram depot hall (42 m long — fits 23.6 m СМЕ!)
 * with animated double-leaf steel exit gates, sunken inspection pits with warm work-lights,
 * red-white buffer stops, parked spare trams, roof trusses, skylights, paved fan apron,
 * dispatcher booth, exit rails, Y-turnout & merge frog plates.
 * Local origin is at the rear wall (s = 0); local -Z points straight out of the exit portal!
 */
/** Dedicated seamless weathered red-brick texture for tram depot halls (no house windows/shutters/signs!) */
function makeDepotBrickTexture(aniso = 4): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  // Warm weathered lime mortar base
  ctx.fillStyle = '#8b8072';
  ctx.fillRect(0, 0, S, S);
  const rows = 24;
  const cols = 10;
  const rh = S / rows;
  const cw = S / cols;
  let seed = 1889;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = 0; col < cols; col++) {
      const shade = rnd();
      const rr = Math.floor(118 + shade * 46 - (rnd() < 0.14 ? 26 : 0));
      const gg = Math.floor(52 + shade * 24 - (rnd() < 0.14 ? 14 : 0));
      const bb = Math.floor(40 + shade * 18 - (rnd() < 0.14 ? 10 : 0));
      ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
      const x = col * cw + off;
      const y = r * rh;
      // Draw wrapped across horizontal seam for seamless RepeatWrapping
      for (const ox of [-S, 0, S]) {
        if (x + ox + cw < 0 || x + ox > S) continue;
        ctx.fillRect(x + ox + 1.5, y + 1.5, cw - 3, rh - 3);
      }
    }
  }
  // Subtle uniform industrial soot & weathering patina (wrapped seamlessly)
  for (let i = 0; i < 40; i++) {
    const px = rnd() * S;
    const py = rnd() * S;
    const rx = 18 + rnd() * 54;
    const ry = 14 + rnd() * 44;
    ctx.fillStyle = rnd() < 0.65 ? 'rgba(34,26,22,0.12)' : 'rgba(176,162,140,0.08)';
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        if (px + ox + rx < 0 || px + ox - rx > S || py + oy + ry < 0 || py + oy - ry > S) continue;
        ctx.beginPath();
        ctx.ellipse(px + ox, py + oy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

function buildDrivableDepot(
  root: THREE.Group,
  depot: DepotDef,
  tex: TextureLibrary,
  rng: () => number,
  extraTextures: THREE.Texture[],
  lampBulbMat: THREE.MeshBasicMaterial,
  dynRoots: THREE.Object3D[],
  depotObstacles: WorldObstacle[],
  depotBrickTex: THREE.CanvasTexture,
  isPoleClear?: (px: number, pz: number, ownEid: string) => boolean
): DepotGateVisual {
  const g = new THREE.Group();
  g.position.set(depot.originX, 0, depot.originZ);
  g.rotation.y = depot.rotY;

  const L = depot.hallLength; // 42 m (z: -42..0)
  const W = depot.hallWidth; // 28 m (x: -14..+14)
  const H = depot.hallHeight; // 8.4 m
  const hW = W * 0.5;
  const portalW = 6.0;
  const portalH = 6.2;
  const wallT = 0.65;
  const stallXs = [-7.6, 0, 7.6];

  const brickMat = new THREE.MeshStandardMaterial({
    map: depotBrickTex,
    color: '#d8c2b6',
    roughness: 0.9,
  });
  const brickInnerMat = new THREE.MeshStandardMaterial({
    color: '#6b5548',
    roughness: 0.94,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: tex.asphalt.map,
    color: '#7a756c',
    roughness: 0.92,
  });
  const yardCobbleMat = new THREE.MeshStandardMaterial({
    map: tex.cobble.map,
    color: '#887f72',
    roughness: 0.94,
  });
  const pitMat = new THREE.MeshStandardMaterial({ color: '#1b1917', roughness: 0.98 });
  const pitLightMat = new THREE.MeshBasicMaterial({ color: '#ffe0a3' });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#2c3032',
    map: tex.rustMetal,
    roughness: 0.78,
    metalness: 0.58,
  });
  const tinMat = new THREE.MeshStandardMaterial({
    map: tex.corrugatedTin,
    color: '#7b6c5e',
    roughness: 0.86,
    metalness: 0.42,
    side: THREE.DoubleSide,
  });
  const gateMat = new THREE.MeshStandardMaterial({
    color: '#274d54',
    map: tex.corrugatedTin,
    roughness: 0.72,
    metalness: 0.38,
  });
  const hazardMat = new THREE.MeshStandardMaterial({ color: '#c94324', roughness: 0.6 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: '#e6dec8', roughness: 0.7 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: '#d4a02c', roughness: 0.78 });
  const glassWinMat = new THREE.MeshStandardMaterial({
    color: '#9db8be',
    emissive: '#f5d9a6',
    emissiveIntensity: 0.18,
    roughness: 0.25,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const railSteelMat = new THREE.MeshStandardMaterial({
    color: '#6b7073',
    roughness: 0.42,
    metalness: 0.78,
  });

  // 1. Concrete hall floor + paved courtyard apron reaching out to the main road fan
  const floor = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.12, L + 0.6), concreteMat);
  floor.position.set(0, -0.075, -L * 0.5);
  floor.receiveShadow = true;
  g.add(floor);

  const yardLen = 64;
  const yard = new THREE.Mesh(new THREE.PlaneGeometry(W + 18, yardLen), yardCobbleMat);
  yard.rotation.x = -Math.PI * 0.5;
  yard.position.set(0, -0.088, -L - yardLen * 0.5);
  yard.receiveShadow = true;
  g.add(yard);

  // Subtle flat paved crossing triangle linking yard fan to main avenue smoothly
  const apronW = depot.exits.length > 1 ? 66 : 44;
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(apronW, 24), yardCobbleMat);
  apron.rotation.x = -Math.PI * 0.5;
  apron.position.set(depot.exits.length > 1 ? 0 : 12, -0.082, -L - 48);
  apron.receiveShadow = true;
  g.add(apron);

  // 2. Three stalls: inspection pits, yellow safety walkway lines, buffer stops, & stub rails on stalls 1 & 3
  const hg = TRACK_GAUGE * 0.5;
  for (let si = 0; si < stallXs.length; si++) {
    const sx = stallXs[si];
    // Dark recessed concrete inspection pit illusion + glowing warm pit strips
    const pit = new THREE.Mesh(new THREE.BoxGeometry(TRACK_GAUGE - 0.14, 0.02, 26), pitMat);
    pit.position.set(sx, -0.012, -21);
    g.add(pit);
    for (const px of [-0.52, 0.52]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 22), pitLightMat);
      strip.position.set(sx + px, -0.008, -21);
      g.add(strip);
      // Yellow painted safety edge line outside the rails
      const safe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, L - 3), yellowMat);
      safe.position.set(sx + Math.sign(px) * 1.95, -0.01, -L * 0.5);
      g.add(safe);
    }

    // Heavy red-white striped A-frame buffer stop (тупиковый упор) at rear of each stall
    const bz = -1.6;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.34, 0.24), hazardMat);
    beam.position.set(sx, 0.92, bz);
    const midStripe = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.35, 0.26), whiteMat);
    midStripe.position.set(sx, 0.92, bz);
    const redLamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.22, 0.12),
      new THREE.MeshBasicMaterial({ color: '#ff3b24' })
    );
    redLamp.position.set(sx, 1.24, bz - 0.06);
    g.add(beam, midStripe, redLamp);
    for (const lx of [-0.72, 0.72]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.98, 0.14), steelMat);
      post.position.set(sx + lx, 0.49, bz + 0.08);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.35, 0.12), steelMat);
      brace.position.set(sx + lx, 0.48, bz + 0.56);
      brace.rotation.x = 0.68;
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.18, 10), steelMat);
      pad.rotation.x = Math.PI * 0.5;
      pad.position.set(sx + lx, 0.92, bz - 0.18);
      g.add(post, brace, pad);
    }

    // Stub tracks on the two outer neighbor bays (center bay rails come from the real drivable TrackSpline!)
    if (si !== 1) {
      const stubLen = 58;
      for (const rx of [-hg, hg]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, stubLen), railSteelMat);
        rail.position.set(sx + rx, 0.012, -1.6 - stubLen * 0.5);
        g.add(rail);
      }
    }
  }

  // Parked spare trams inside stalls 1 (left) and 3 (right)
  const spareLeft = buildParkedDepotTram('#3f6e86', '#ddd1b4', '#9b4428', 11.2, tex);
  spareLeft.position.set(-7.6, 0, -15.5);
  g.add(spareLeft);
  const spareRight = buildParkedDepotTram('#a8502c', '#d8ceb6', '#4a2a19', 12.6, tex);
  spareRight.position.set(7.6, 0, -25.0);
  g.add(spareRight);

  // 3. Exterior brick side walls (with 5 tall glazed industrial windows & pilasters each)
  for (const sx of [-1, 1]) {
    const wx = sx * (hW - wallT * 0.5);
    const lowWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, 2.2, L), brickMat);
    lowWall.position.set(wx, 1.1, -L * 0.5);
    lowWall.castShadow = true;
    const highWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, H - 6.6, L), brickMat);
    highWall.position.set(wx, 6.6 + (H - 6.6) * 0.5, -L * 0.5);
    g.add(lowWall, highWall);

    const winCount = 5;
    const bayL = L / winCount;
    for (let i = 0; i <= winCount; i++) {
      const pz = -i * bayL;
      const pil = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.35, H, i === 0 || i === winCount ? 1.4 : 1.15), brickMat);
      pil.position.set(wx, H * 0.5, pz);
      g.add(pil);
      if (i < winCount) {
        const wz = pz - bayL * 0.5;
        const gl = new THREE.Mesh(new THREE.PlaneGeometry(bayL - 1.15, 4.4), glassWinMat);
        gl.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        gl.position.set(wx, 4.4, wz);
        g.add(gl);
        for (const mz of [-bayL * 0.18, bayL * 0.18]) {
          const mul = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.4, 0.08), steelMat);
          mul.position.set(wx, 4.4, wz + mz);
          g.add(mul);
        }
      }
    }
  }

  // 4. Rear wall (z = 0): lower brick wainscoting + huge tall translucent factory window wall (bright daylight!)
  const rearLow = new THREE.Mesh(new THREE.BoxGeometry(W, 2.6, wallT), brickInnerMat);
  rearLow.position.set(0, 1.3, 0);
  const rearTop = new THREE.Mesh(new THREE.BoxGeometry(W, 1.1, wallT), brickMat);
  rearTop.position.set(0, H - 0.55, 0);
  const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.6, H - 3.7), glassWinMat);
  rearGlass.position.set(0, 2.6 + (H - 3.7) * 0.5, -0.05);
  g.add(rearLow, rearTop, rearGlass);
  for (let rx = -10.5; rx <= 10.5; rx += 3.5) {
    const rMul = new THREE.Mesh(new THREE.BoxGeometry(0.24, H - 3.7, 0.24), steelMat);
    rMul.position.set(rx, 2.6 + (H - 3.7) * 0.5, 0);
    g.add(rMul);
  }

  // 5. Front facade (z = -L) with 3 TRUE HOLLOW OPEN PORTALS (6.0 m × 6.2 m)
  const piers: [number, number][] = [
    [-hW, -10.6],
    [-4.6, -3.0],
    [3.0, 4.6],
    [10.6, hW],
  ];
  for (const [xa, xb] of piers) {
    const pw = xb - xa;
    const pier = new THREE.Mesh(new THREE.BoxGeometry(pw, portalH, wallT + 0.12), brickMat);
    pier.position.set((xa + xb) * 0.5, portalH * 0.5, -L);
    pier.castShadow = true;
    g.add(pier);
    // Yellow/red corner bumper bollards guarding the center portal
    if (Math.abs(xa) === 3.0 || Math.abs(xb) === 3.0) {
      const bx = Math.abs(xa) === 3.0 ? xa - Math.sign(xa) * 0.18 : xb - Math.sign(xb) * 0.18;
      const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.15, 8), yellowMat);
      guard.position.set(bx, 0.575, -L - 0.58);
      g.add(guard);
    }
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, H - portalH + 0.4, wallT + 0.18), brickMat);
  lintel.position.set(0, portalH + (H - portalH + 0.4) * 0.5, -L);
  g.add(lintel);

  // Iconic facade enamel signboard + bay number plaques (1, 2, 3)
  const sTex = makeSignTexture(depot.name, 'KTC · ТРАМВАЙНОЕ ДЕПО · 1889', '#1c373d', '#f0e2be', '#b5773c', 512, 96);
  extraTextures.push(sTex);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(15.5, 2.05),
    new THREE.MeshStandardMaterial({ map: sTex, roughness: 0.72 })
  );
  sign.rotation.y = Math.PI;
  sign.position.set(0, 7.62, -L - wallT * 0.5 - 0.14);
  g.add(sign);

  // 2-aspect depot exit semaphore lamp right above the center portal (visible from both inside & outside!)
  const semLampMat = new THREE.MeshBasicMaterial({ color: '#ffaa22' });
  semLampMat.userData.noMerge = true;
  for (const sz of [-L - 0.48, -L + 0.48]) {
    const semBox = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.18), steelMat);
    semBox.position.set(0, portalH + 0.26, sz);
    const semLens = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.08), semLampMat);
    semLens.position.set(0, portalH + 0.26, sz + (sz < -L ? -0.1 : 0.1));
    semLens.userData.noMerge = true;
    g.add(semBox, semLens);
  }
  for (let bi = 0; bi < 3; bi++) {
    const bTex = makeSignTexture(String(bi + 1), 'КАНАВА', '#231f1b', '#f2e1b6', '#c98836', 96, 64);
    extraTextures.push(bTex);
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 0.65),
      new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.75 })
    );
    plaque.rotation.y = Math.PI;
    plaque.position.set(stallXs[bi], portalH + 0.45, -L - wallT * 0.5 - 0.12);
    if (bi === 1) plaque.position.set(-2.35, portalH + 0.34, -L - wallT * 0.5 - 0.12);
    g.add(plaque);
  }

  // 6. Animated double-leaf steel gate on the center active pull-out bay (x ∈ [-3, +3], z = -L)
  const makeGateLeaf = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * (portalW * 0.5 - 0.04), 0, -L - 0.06);
    pivot.userData.noMerge = true;
    const lw = portalW * 0.5 - 0.08;
    const lh = portalH - 0.12;
    const cx = -side * lw * 0.5;
    const panel = new THREE.Mesh(new THREE.BoxGeometry(lw, lh, 0.12), gateMat);
    panel.position.set(cx, lh * 0.5, 0);
    const band = new THREE.Mesh(new THREE.BoxGeometry(lw - 0.1, 0.42, 0.15), hazardMat);
    band.position.set(cx, 1.15, 0);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(lw * 0.42, 0.43, 0.16), whiteMat);
    stripe.position.set(cx, 1.15, 0);
    const win = new THREE.Mesh(new THREE.BoxGeometry(lw - 0.7, 1.45, 0.15), glassWinMat);
    win.position.set(cx, 3.85, 0);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.14, lh, 0.16), steelMat);
    frame.position.set(cx - side * (lw * 0.5 - 0.07), lh * 0.5, 0);
    for (const m of [panel, band, stripe, win, frame]) m.userData.noMerge = true;
    pivot.add(panel, band, stripe, win, frame);
    g.add(pivot);
    dynRoots.push(pivot);
    return pivot;
  };
  const leftPivot = makeGateLeaf(-1);
  const rightPivot = makeGateLeaf(1);

  // 7. Interior slender cast-iron columns, overhead steel trusses (above 5.55 m wire!), skylights & pendant lamps
  const sb = new StrutBatch();
  const pendantMat = new THREE.MeshBasicMaterial({ color: '#ffdf9e' });
  for (let z = -3.5; z >= -L + 3; z -= 7.0) {
    for (const cx of [-3.8, 3.8]) {
      sb.add(new THREE.Vector3(cx, 0, z), new THREE.Vector3(cx, 7.0, z), 0.34);
    }
    // Horizontal truss chord at y = 7.0 (1.45 m cleanly above 5.55 m contact wire!)
    sb.add(new THREE.Vector3(-hW + 0.4, 7.0, z), new THREE.Vector3(hW - 0.4, 7.0, z), 0.24);
    sb.add(new THREE.Vector3(-hW + 0.4, H, z), new THREE.Vector3(hW - 0.4, H, z), 0.22);
    for (let tx = -10.5; tx <= 10.5; tx += 3.5) {
      sb.add(new THREE.Vector3(tx, 7.0, z), new THREE.Vector3(tx, H, z), 0.14);
    }
    // Contact-wire dropper hanger right on center stall truss
    sb.add(new THREE.Vector3(0, 7.0, z), new THREE.Vector3(0, WIRE_BASE_HEIGHT + 0.04, z), 0.045);

    // Warm industrial hanging pendant lamps above center & side aisles
    for (const lx of [-2.4, 2.4, -7.6, 7.6]) {
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.24, 10, 1, true), steelMat);
      shade.position.set(lx, 6.55, z);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), pendantMat);
      bulb.position.set(lx, 6.42, z);
      g.add(shade, bulb);
    }
  }
  g.add(sb.build(steelMat, false));

  // Twin sloped corrugated tin roof decks with central raised glass skylight monitor
  const roofHalfSpan = Math.hypot(hW + 0.6, 2.6);
  const roofSlope = Math.atan2(2.6, hW + 0.6);
  for (const sx of [-1, 1]) {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(roofHalfSpan, 0.22, L + 1.4), tinMat);
    slab.position.set(sx * (hW * 0.5 + 0.15), H + 1.35, -L * 0.5);
    slab.rotation.z = -sx * roofSlope;
    slab.castShadow = true;
    g.add(slab);
  }
  const skyCap = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.2, L - 2), tinMat);
  skyCap.position.set(0, H + 3.45, -L * 0.5);
  g.add(skyCap);
  for (const sx of [-2.55, 2.55]) {
    const skyGl = new THREE.Mesh(new THREE.PlaneGeometry(L - 2.4, 1.05), glassWinMat);
    skyGl.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    skyGl.position.set(sx, H + 2.88, -L * 0.5);
    g.add(skyGl);
  }

  // Soft warm interior fill light inside the center stall (no shadows, fast & cozy!)
  const hallLight = new THREE.PointLight('#ffdca0', 2.4, 38, 1.4);
  hallLight.position.set(0, 5.9, -22);
  g.add(hallLight);

  // 8. Depot yard props: toolboxes, spare wheelsets, 15 km/h exit sign, dispatcher booth & side perimeter fence
  const booth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 4.4), brickMat);
  booth.position.set(11.8, 1.6, -L - 5.2);
  const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.26, 5.1), steelMat);
  boothRoof.position.set(11.8, 3.3, -L - 5.2);
  const boothWin = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.25), new THREE.MeshBasicMaterial({ color: '#ffd996' }));
  boothWin.rotation.y = -Math.PI * 0.5;
  boothWin.position.set(9.68, 1.95, -L - 5.2);
  g.add(booth, boothRoof, boothWin);

  // 15 km/h speed limit disc right beside the exit gate
  const limTex = makeSignTexture('15', 'ДЕПО', '#efe6cf', '#181614', '#b52b1f', 128, 128);
  extraTextures.push(limTex);
  const limPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 3.0, 6), steelMat);
  limPost.position.set(4.1, 1.5, -L - 2.2);
  const limRim = new THREE.Mesh(new THREE.CylinderGeometry(0.428, 0.428, 0.036, 14), steelMat);
  limRim.rotation.x = Math.PI * 0.5;
  limRim.position.set(4.1, 3.05, -L - 2.17);
  const limDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 14),
    new THREE.MeshStandardMaterial({ map: limTex, roughness: 0.7 })
  );
  limDisc.position.set(4.1, 3.05, -L - 2.15);
  const limBack = new THREE.Mesh(new THREE.CircleGeometry(0.42, 14), steelMat);
  limBack.rotation.y = Math.PI;
  limBack.position.set(4.1, 3.05, -L - 2.19);
  g.add(limPost, limRim, limDisc, limBack);

  // Spare wheelsets & red tool cabinets tucked along the side columns
  for (const [px, pz] of [[-4.9, -8], [-4.9, -30], [4.9, -12], [4.9, -34]] as const) {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.15, 1.6), hazardMat);
    cab.position.set(px, 0.575, pz);
    g.add(cab);
  }

  // Full 4-sided brick-and-wrought-iron perimeter fence enclosing hall & front yard (strictly inside isInsideDepot!)
  // Wide 12.8 m open track gateway at z = -69.0 (x ∈ [-6.4, +6.4]) gives > 4.2 m clearance past every pull-out curve.
  const fenceX = 21.0;
  const fenceFrontZ = -69.0;
  const fenceRearZ = 6.5;
  const gateHalf = 6.4;
  const pylonX = gateHalf + 0.48;
  const fenceGroup = new THREE.Group();
  fenceGroup.name = `depot_fence_${depot.id}`;
  const capMat = new THREE.MeshStandardMaterial({ color: '#9c9588', roughness: 0.88 });
  const fenceStruts = new StrutBatch();

  // Paved service apron around the hall flanks & rear inside the fenced compound
  const sideApronGeo = new THREE.PlaneGeometry(fenceX * 2 + 0.4, fenceRearZ + L + 0.6);
  const saUv = sideApronGeo.attributes.uv;
  for (let ui = 0; ui < saUv.count; ui++) {
    saUv.setXY(ui, saUv.getX(ui) * ((fenceX * 2 + 0.4) / 6), saUv.getY(ui) * ((fenceRearZ + L + 0.6) / 6));
  }
  const sideApron = new THREE.Mesh(sideApronGeo, concreteMat);
  sideApron.rotation.x = -Math.PI * 0.5;
  sideApron.position.set(0, -0.094, (fenceRearZ - L) * 0.5);
  sideApron.receiveShadow = true;
  g.add(sideApron);

  const addFencePost = (px: number, pz: number) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.58, 2.58, 0.58), brickMat);
    post.position.set(px, 1.29, pz);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.14, 0.74), capMat);
    cap.position.set(px, 2.64, pz);
    fenceGroup.add(post, cap);
  };

  const addFenceRun = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    bays: number,
    inwardX: number,
    inwardZ: number,
    includeStartPost: boolean,
    includeEndPost: boolean
  ) => {
    const dx = bx - ax;
    const dz = bz - az;
    const totalLen = Math.hypot(dx, dz);
    const alongX = dx / totalLen;
    const alongZ = dz / totalLen;
    const isX = Math.abs(alongX) > 0.5;

    for (let bi = 0; bi <= bays; bi++) {
      if (bi === 0 && !includeStartPost) continue;
      if (bi === bays && !includeEndPost) continue;
      const t = bi / bays;
      addFencePost(ax + dx * t, az + dz * t);
    }

    const postHalf = 0.29;
    const bayLen = totalLen / bays;
    for (let bi = 0; bi < bays; bi++) {
      const s0 = bi * bayLen + postHalf;
      const s1 = (bi + 1) * bayLen - postHalf;
      const span = s1 - s0;
      if (span <= 0.2) continue;
      const sm = (s0 + s1) * 0.5;
      const mx = ax + alongX * sm;
      const mz = az + alongZ * sm;

      // Lower brick plinth + concrete coping ledge
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(isX ? span : 0.34, 1.15, isX ? 0.34 : span),
        brickMat
      );
      plinth.position.set(mx, 0.575, mz);
      const coping = new THREE.Mesh(
        new THREE.BoxGeometry(isX ? span + 0.04 : 0.44, 0.11, isX ? 0.44 : span + 0.04),
        capMat
      );
      coping.position.set(mx, 1.205, mz);
      fenceGroup.add(plinth, coping);

      // Upper iron picket grille (horizontal rails + vertical bars)
      const p0x = ax + alongX * s0;
      const p0z = az + alongZ * s0;
      const p1x = ax + alongX * s1;
      const p1z = az + alongZ * s1;
      fenceStruts.add(new THREE.Vector3(p0x, 1.42, p0z), new THREE.Vector3(p1x, 1.42, p1z), 0.055);
      fenceStruts.add(new THREE.Vector3(p0x, 2.34, p0z), new THREE.Vector3(p1x, 2.34, p1z), 0.055);
      const barCount = Math.max(3, Math.round(span / 0.42));
      for (let k = 1; k < barCount; k++) {
        const bs = s0 + (span * k) / barCount;
        const bxP = ax + alongX * bs;
        const bzP = az + alongZ * bs;
        fenceStruts.add(new THREE.Vector3(bxP, 1.25, bzP), new THREE.Vector3(bxP, 2.5, bzP), 0.038);
      }
      // Subtle angled security strand along top (inward)
      const off0x = p0x + inwardX * 0.22;
      const off0z = p0z + inwardZ * 0.22;
      const off1x = p1x + inwardX * 0.22;
      const off1z = p1z + inwardZ * 0.22;
      fenceStruts.add(new THREE.Vector3(off0x, 2.74, off0z), new THREE.Vector3(off1x, 2.74, off1z), 0.02);
      fenceStruts.add(new THREE.Vector3(p0x, 2.5, p0z), new THREE.Vector3(off0x, 2.74, off0z), 0.025);
      fenceStruts.add(new THREE.Vector3(p1x, 2.5, p1z), new THREE.Vector3(off1x, 2.74, off1z), 0.025);
    }
  };

  // Left, right & rear perimeter runs
  addFenceRun(-fenceX, fenceFrontZ, -fenceX, fenceRearZ, 16, 1, 0, true, true);
  addFenceRun(fenceX, fenceFrontZ, fenceX, fenceRearZ, 16, -1, 0, true, true);
  addFenceRun(-fenceX, fenceRearZ, fenceX, fenceRearZ, 9, 0, -1, false, false);
  // Front wings flanking the 12.8 m track entrance (with pedestrian staff wicket gate beside right pylon)
  addFenceRun(-fenceX, fenceFrontZ, -pylonX, fenceFrontZ, 3, 0, 1, false, false);
  const wicketPostX = pylonX + 1.95;
  addFencePost(wicketPostX, fenceFrontZ);
  addFenceRun(wicketPostX, fenceFrontZ, fenceX, fenceFrontZ, 3, 0, 1, false, false);

  // Staff wicket gate (x ∈ [pylonX + 0.48, wicketPostX - 0.29])
  const wicketW = wicketPostX - 0.29 - (pylonX + 0.48);
  const wicketCx = pylonX + 0.48 + wicketW * 0.5;
  const wicketLower = new THREE.Mesh(new THREE.BoxGeometry(wicketW, 1.25, 0.09), gateMat);
  wicketLower.position.set(wicketCx, 0.65, fenceFrontZ);
  fenceGroup.add(wicketLower);
  fenceStruts.add(
    new THREE.Vector3(wicketCx - wicketW * 0.5, 0.05, fenceFrontZ),
    new THREE.Vector3(wicketCx - wicketW * 0.5, 2.35, fenceFrontZ),
    0.06
  );
  fenceStruts.add(
    new THREE.Vector3(wicketCx + wicketW * 0.5, 0.05, fenceFrontZ),
    new THREE.Vector3(wicketCx + wicketW * 0.5, 2.35, fenceFrontZ),
    0.06
  );
  fenceStruts.add(
    new THREE.Vector3(wicketCx - wicketW * 0.5, 2.35, fenceFrontZ),
    new THREE.Vector3(wicketCx + wicketW * 0.5, 2.35, fenceFrontZ),
    0.06
  );
  for (let k = 1; k <= 3; k++) {
    const wx = wicketCx - wicketW * 0.5 + (wicketW * k) / 4;
    fenceStruts.add(new THREE.Vector3(wx, 1.25, fenceFrontZ), new THREE.Vector3(wx, 2.35, fenceFrontZ), 0.036);
  }

  // Heavy entrance gate pylons with globe lamps, warning plaques, guard bollards & wide-open swung gate leaves
  const warnTex = makeSignTexture('БЕРЕГИСЬ', 'ТРАМВАЯ', '#c94324', '#fff6dc', '#e6dec8', 160, 96);
  extraTextures.push(warnTex);
  const warnMat = new THREE.MeshStandardMaterial({ map: warnTex, roughness: 0.7 });
  for (const sx of [-1, 1] as const) {
    const px = sx * pylonX;
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.96, 3.3, 0.96), brickMat);
    pylon.position.set(px, 1.65, fenceFrontZ);
    const capLo = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.16, 1.18), capMat);
    capLo.position.set(px, 3.38, fenceFrontZ);
    const capHi = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.12, 0.84), capMat);
    capHi.position.set(px, 3.52, fenceFrontZ);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.24, 8), steelMat);
    stem.position.set(px, 3.68, fenceFrontZ);
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), lampBulbMat);
    globe.position.set(px, 3.92, fenceFrontZ);
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.46), warnMat);
    plaque.rotation.y = Math.PI;
    plaque.position.set(px, 2.35, fenceFrontZ - 0.5);
    const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.05, 8), yellowMat);
    bollard.position.set(sx * (gateHalf - 0.18), 0.525, fenceFrontZ);
    fenceGroup.add(pylon, capLo, capHi, stem, globe, plaque, bollard);

    // Steel yard gate leaf swung wide open inward (~16°) beside the front fence wing (100% clear of tracks!)
    const leafLen = 5.4;
    const leafPivot = new THREE.Group();
    leafPivot.position.set(sx * (gateHalf - 0.02), 0, fenceFrontZ + 0.52);
    leafPivot.rotation.y = sx > 0 ? -0.26 : 0.26;
    const lCx = sx * leafLen * 0.5;
    const lPanel = new THREE.Mesh(new THREE.BoxGeometry(leafLen, 1.18, 0.09), gateMat);
    lPanel.position.set(lCx, 0.68, 0);
    const lBand = new THREE.Mesh(new THREE.BoxGeometry(leafLen - 0.2, 0.28, 0.12), hazardMat);
    lBand.position.set(lCx, 0.92, 0);
    const lStripe = new THREE.Mesh(new THREE.BoxGeometry(leafLen * 0.36, 0.29, 0.13), whiteMat);
    lStripe.position.set(lCx, 0.92, 0);
    const lFrameTop = new THREE.Mesh(new THREE.BoxGeometry(leafLen, 0.08, 0.11), steelMat);
    lFrameTop.position.set(lCx, 2.48, 0);
    const lFrameMid = new THREE.Mesh(new THREE.BoxGeometry(leafLen, 0.07, 0.11), steelMat);
    lFrameMid.position.set(lCx, 1.3, 0);
    const lFrameOut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.42, 0.12), steelMat);
    lFrameOut.position.set(sx * (leafLen - 0.05), 1.31, 0);
    const lFrameIn = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.42, 0.12), steelMat);
    lFrameIn.position.set(sx * 0.05, 1.31, 0);
    leafPivot.add(lPanel, lBand, lStripe, lFrameTop, lFrameMid, lFrameOut, lFrameIn);
    for (let k = 1; k <= 10; k++) {
      const bxL = sx * ((leafLen * k) / 11);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.036, 1.2, 0.036), steelMat);
      bar.position.set(bxL, 1.89, 0);
      leafPivot.add(bar);
    }
    fenceGroup.add(leafPivot);
  }

  fenceGroup.add(fenceStruts.build(steelMat, false));
  g.add(fenceGroup);

  // Uniform real-world brick scale across 42 m hall walls, pilasters, lintels, booth & fences
  applyCarMetricUVs(g, [{ mats: new Set<THREE.Material>([brickMat]), tileU: 3.6, tileV: 2.6 }]);

  root.add(g);

  // 9. Actual drivable rails, overhead contact wire, yard fork frog & main-line merge frogs!
  const frogMat = new THREE.MeshStandardMaterial({ color: '#45433f', roughness: 0.72, metalness: 0.65 });
  for (let ei = 0; ei < depot.exits.length; ei++) {
    const ex = depot.exits[ei];
    let renderTrack = ex.track;
    // Slice secondary branching exit strictly after forkS so shared stem inside the hall has zero z-fighting
    if (ei > 0) {
      const startIdx = Math.max(0, ex.track.samples.findIndex((sm) => sm.s >= ex.forkS - 0.65));
      const sliced = ex.track.samples.slice(startIdx).map((sm) => ({ ...sm, s: sm.s - ex.track.samples[startIdx].s }));
      if (sliced.length >= 2) {
        const sOff = ex.track.samples[startIdx].s;
        const subLen = sliced[sliced.length - 1].s;
        const forkWirePt = depot.exits[0].track.sampleWire(sOff, new THREE.Vector3());
        const subSs: number[] = [0];
        const subPts: THREE.Vector3[] = [forkWirePt];
        for (let k = 0; k < ex.track.wireAnchorSs.length; k++) {
          const gs = ex.track.wireAnchorSs[k];
          if (gs > sOff + 0.05 && gs < sOff + subLen - 0.05) {
            subSs.push(gs - sOff);
            subPts.push(ex.track.wireAnchorPts[k].clone());
          }
        }
        subSs.push(subLen);
        subPts.push(ex.track.sampleWire(sOff + subLen, new THREE.Vector3()));
        const subPoles = ex.track.poleAnchorSs.filter((ps) => ps > sOff + 0.5 && ps < sOff + subLen - 0.5).map((ps) => ps - sOff);
        renderTrack = new TrackSpline([], ROUTE_SPECS[ex.routes[0]], {
          precomputed: {
            samples: sliced,
            totalLength: subLen,
            step: ex.track.step,
            isOpen: true,
            wireAnchorSs: subSs,
            wireAnchorPts: subPts,
            poleAnchorSs: subPoles,
          },
        });
        // Keep secondary exit's drivable wireAnchor polyline stitched verbatim to primary exit's hall wire at the fork!
        const p0 = depot.exits[0].track;
        const mergedSs: number[] = [];
        const mergedPts: THREE.Vector3[] = [];
        for (let k = 0; k < p0.wireAnchorSs.length; k++) {
          if (p0.wireAnchorSs[k] < sOff - 0.05) {
            mergedSs.push(p0.wireAnchorSs[k]);
            mergedPts.push(p0.wireAnchorPts[k].clone());
          }
        }
        for (let k = 0; k < subSs.length; k++) {
          mergedSs.push(sOff + subSs[k]);
          mergedPts.push(subPts[k].clone());
        }
        ex.track.wireAnchorSs.length = 0;
        ex.track.wireAnchorPts.length = 0;
        ex.track.wireAnchorSs.push(...mergedSs);
        ex.track.wireAnchorPts.push(...mergedPts);
      }
    }
    buildAgedRails(root, renderTrack, tex, rng, 1, true);
    // Depot yard leads use simple single-contact-wire suspension (no disconnected messenger stub at main-line merge!)
    buildCatenary(
      root,
      renderTrack,
      tex,
      rng,
      3.4,
      lampBulbMat,
      false,
      (sm, px, pz) => {
        const globalS = ei === 0 ? sm.s : sm.s + ex.forkS;
        if (globalS < depot.gateS + 8 || globalS > ex.track.totalLength - 10 || (ei > 0 && sm.s < 10)) return true;
        const cInv = Math.cos(-depot.rotY);
        const sInv = Math.sin(-depot.rotY);
        const dpx = px - depot.originX;
        const dpz = pz - depot.originZ;
        const plx = dpx * cInv + dpz * sInv;
        const plz = -dpx * sInv + dpz * cInv;
        if (Math.abs(plz - fenceFrontZ) < 1.35 && Math.abs(plx) > gateHalf - 0.9) return true;
        if (isPoleClear && !isPoleClear(px, pz, ex.id)) return true;
        return false;
      },
      false,
      true
    );
    // Cast-steel merge frog plate where the depot lead joins the main avenue track
    const mf = ex.mergeFwd.clone().normalize();
    const mr = new THREE.Vector3(-mf.z, 0, mf.x).normalize();
    const mb = new THREE.Matrix4().makeBasis(mr, WORLD_UP, mf.clone().negate());
    const mPad = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.032, 3.8), frogMat);
    mPad.position.set(ex.mergePos.x - mf.x * 1.4, 0.008, ex.mergePos.z - mf.z * 1.4);
    mPad.quaternion.setFromRotationMatrix(mb);
    root.add(mPad);
  }
  if (depot.exits.length > 1) {
    const fs = depot.exits[0].track.sample(depot.exits[0].forkS);
    const fb = new THREE.Matrix4().makeBasis(fs.right, WORLD_UP, fs.forward.clone().negate());
    const fPad = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.032, 4.2), frogMat);
    fPad.position.set(fs.basePos.x, 0.008, fs.basePos.z);
    fPad.quaternion.setFromRotationMatrix(fb);
    root.add(fPad);
  }

  // 10. Flanking collision circles for СВ-04 free-roam (leaves center pull-out stall 100% unobstructed!)
  const cosR = Math.cos(depot.rotY);
  const sinR = Math.sin(depot.rotY);
  const toWorldXZ = (lx: number, lz: number): [number, number] => [
    depot.originX + lx * cosR + lz * sinR,
    depot.originZ - lx * sinR + lz * cosR,
  ];
  for (const lz of [-8, -20, -32]) {
    for (const lx of [-10.5, 10.5]) {
      const [wx, wz] = toWorldXZ(lx, lz);
      depotObstacles.push({ x: wx, z: wz, r: 4.5 });
    }
  }
  const [rx, rz] = toWorldXZ(0, 3.6);
  depotObstacles.push({ x: rx, z: rz, r: 4.2 });
  for (let lz = fenceFrontZ; lz <= fenceRearZ; lz += 6.2) {
    for (const sx of [-1, 1]) {
      const [fx, fz] = toWorldXZ(sx * fenceX, lz);
      depotObstacles.push({ x: fx, z: fz, r: 1.25 });
    }
  }
  for (let lx = -fenceX + 5; lx <= fenceX - 5; lx += 6.0) {
    const [fx, fz] = toWorldXZ(lx, fenceRearZ);
    depotObstacles.push({ x: fx, z: fz, r: 1.25 });
  }
  for (const sx of [-1, 1]) {
    for (let lx = pylonX + 0.8; lx <= fenceX - 1; lx += 4.8) {
      const [fx, fz] = toWorldXZ(sx * lx, fenceFrontZ);
      depotObstacles.push({ x: fx, z: fz, r: 1.25 });
    }
  }

  const [gx, gz] = toWorldXZ(0, -L);
  return {
    gateWorldPos: new THREE.Vector3(gx, 0, gz),
    leftPivot,
    rightPivot,
    lampMat: semLampMat,
    progress: 0.28, // swings smoothly open as the player begins their shift!
  };
}

/** Towering rusted harbor gantry crane for Port Docks (Route 36) */
function buildDockCrane(root: THREE.Group, x: number, z: number, rotY: number, color: string, tex: TextureLibrary): void {
  const mat = new THREE.MeshStandardMaterial({
    map: tex.rustMetal,
    color,
    roughness: 0.82,
    metalness: 0.55,
  });
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;

  const sb = new StrutBatch();
  const base = [
    new THREE.Vector3(-4, 0, -4),
    new THREE.Vector3(4, 0, -4),
    new THREE.Vector3(4, 0, 4),
    new THREE.Vector3(-4, 0, 4),
  ];
  const top = [
    new THREE.Vector3(-2, 22, -2),
    new THREE.Vector3(2, 22, -2),
    new THREE.Vector3(2, 22, 2),
    new THREE.Vector3(-2, 22, 2),
  ];
  for (let i = 0; i < 4; i++) {
    sb.add(base[i], top[i], 0.55);
    const ni = (i + 1) % 4;
    sb.add(base[i], top[ni], 0.25);
    sb.add(top[i], top[ni], 0.45);
  }
  // Jib boom
  const jibTip = new THREE.Vector3(0, 34, 24);
  const counter = new THREE.Vector3(0, 23, -10);
  sb.add(new THREE.Vector3(-1.5, 22, 1.5), jibTip, 0.45);
  sb.add(new THREE.Vector3(1.5, 22, 1.5), jibTip, 0.45);
  sb.add(new THREE.Vector3(0, 22, -1.5), counter, 0.4);
  sb.add(counter, jibTip, 0.2);
  g.add(sb.build(mat, false));

  const cab = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.8, 3.8), mat);
  cab.position.set(0, 23.5, 2.2);
  g.add(cab);

  root.add(g);
}

/** Atmospheric tropical banyan tree with hanging aerial roots */
function buildBanyanTree(x: number, z: number, scale: number, rng: () => number, trunkMat: THREE.Material, leafMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, -0.1, z);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.55 * scale, 1.15 * scale, 4.8 * scale, 7), trunkMat);
  trunk.position.y = 2.4 * scale;
  trunk.castShadow = true;
  g.add(trunk);

  // Broad multi-lobe drooping canopy
  const lobes = 5;
  for (let i = 0; i < lobes; i++) {
    const ang = (i / lobes) * Math.PI * 2 + rng();
    const dist = i === 0 ? 0 : (1.8 + rng() * 1.9) * scale;
    const rad = (i === 0 ? 3.8 : 2.5 + rng() * 1.3) * scale;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 1), leafMat);
    crown.scale.set(1.25, 0.68, 1.15);
    crown.position.set(Math.cos(ang) * dist, (5.2 + rng() * 1.4) * scale, Math.sin(ang) * dist);
    crown.castShadow = true;
    g.add(crown);

    // Hanging aerial roots
    if (i > 0) {
      const rootStrand = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06 * scale, 0.04 * scale, 4.6 * scale, 5),
        trunkMat
      );
      rootStrand.position.set(Math.cos(ang) * dist * 0.9, 2.3 * scale, Math.sin(ang) * dist * 0.9);
      g.add(rootStrand);
    }
  }
  return g;
}

const PAX_OUTFIT_COLORS = ['#c93b2b', '#e09b2d', '#2b7a6b', '#d9d2c0', '#3d5a8a', '#9c3b68', '#5e7a3b', '#c76828'];
let sharedPaxSkin: THREE.MeshStandardMaterial | null = null;
let sharedPaxCloths: THREE.MeshStandardMaterial[] | null = null;

/** Stylized waiting Karnapur passenger (sari/kurta/shirt) with shared pooled materials for chunk batching */
function buildPassenger(rng: () => number, kind: 'sidewalk' | 'pilgrim' = 'sidewalk'): THREE.Group {
  void sharedPaxSkin;
  void sharedPaxCloths;
  void PAX_OUTFIT_COLORS;
  return buildPedestrianFigure(rng, kind);
}

/** Builds the scenic single-track Pine Forest district for Route 12 ("Озеро Сосновое", pines, birches, passing siding!) */

interface HighwayVehicle {
  group: THREE.Group;
  x: number;
  z: number;
  speed: number; // signed (+X or -X)
}

/**
 * Builds the suburban 4-lane М-4 highway corridor, gas station «Восточная», golden wheat fields,
 * animated highway traffic, and destination village д. Луговая (pond, wooden houses, chapel,
 * water tower, selmag, well, and instanced birch/pine groves) for route №31.
 */

/**
 * Builds the tight historic market alley ("Торговые ряды") for route №9:
 * colorful 1–2 story shopfronts tucked right beside the cobble track (~7.7 m facade-to-facade),
 * striped awnings, glowing storefronts, wooden produce crates, Russian signboards,
 * overhead cross-street catenary span wires + warm festoon garlands (above 5.55 m wire),
 * and two entry arches marking the 10 km/h zone!
 */
function buildMarketAlleyDistrict(
  chunks: ChunkGrid,
  tex: TextureLibrary,
  rng: () => number,
  network: TramNetwork | undefined,
  lampBulbMat: THREE.MeshBasicMaterial,
  facadeMats: THREE.MeshStandardMaterial[],
  extraTextures: THREE.Texture[]
): void {
  const alleyEdge = network?.edges.get('cor_alley');
  if (!alleyEdge) return;
  const tr = alleyEdge.spline;
  const stopPositions = alleyEdge.stops.map((st) => tr.sample(st.u * tr.totalLength).basePos.clone());

  const wallColors = ['#c96f4b', '#d9a441', '#5a8f7b', '#c4524a', '#e3d1b0', '#4f7696', '#b88346', '#8d5b6c'];
  const wallMats = wallColors.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, map: tex.masonry, roughness: 0.92 })
  );
  const awningColors = ['#b83227', '#1f6f5b', '#d48a1c', '#2b4c7e', '#8e2d52', '#3d7a3b'];
  const awningMats = awningColors.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, map: tex.corrugatedTin, roughness: 0.85, side: THREE.DoubleSide })
  );
  const woodMat = new THREE.MeshStandardMaterial({ color: '#6b4423', roughness: 0.92 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#5c3c2e', roughness: 0.92 });
  const winMat = new THREE.MeshStandardMaterial({
    color: '#ffe4a8',
    emissive: '#ffb84d',
    emissiveIntensity: 0.45,
    roughness: 0.25,
    metalness: 0.15,
  });
  facadeMats.push(winMat);
  const wireMat = new THREE.MeshBasicMaterial({ color: '#1b1d1f' });
  const lanternMats = ['#ffd275', '#ff9b54', '#ffe9a8', '#ff7b6b'].map(
    (c) => new THREE.MeshBasicMaterial({ color: c })
  );
  const crateColors = ['#d94e34', '#e8a825', '#5a9e3b', '#c96f91', '#d97b29'];
  const crateMats = crateColors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.88 }));

  const shopNames: [string, string, string][] = [
    ['ЧАЙ И КОФЕ', 'свежий помол', '#23473e'],
    ['СПЕЦИИ', 'лавка востока', '#73291f'],
    ['ПЕКАРНЯ', 'горячий хлеб', '#6e471b'],
    ['ТКАНИ', 'шёлк и хлопок', '#2b3e63'],
    ['КНИГИ', 'букинист', '#3f3028'],
    ['ФРУКТЫ', 'сад и огород', '#2f5c2d'],
    ['СЛАДОСТИ', 'халва · пахлава', '#692a48'],
    ['ЦВЕТЫ', 'живые букеты', '#35594c'],
    ['КОВРЫ', 'ручная работа', '#5e2323'],
    ['АНТИКВАРИАТ', 'часы · посуда', '#363b47'],
    ['ЛАВКА №9', 'бакалея', '#59421e'],
    ['КЕРАМИКА', 'гончарная', '#4d3324'],
  ];
  const signMats = shopNames.map(([title, sub, bg]) => {
    const st = makeSignTexture(title, sub, bg, '#fff1d0', '#e3b864', 256, 72);
    extraTextures.push(st);
    return new THREE.MeshStandardMaterial({ map: st, roughness: 0.55 });
  });

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const bulbGeo = new THREE.SphereGeometry(0.09, 6, 5);
  const shopDepth = 4.4;
  let wasAlley = false;
  const entryArches: number[] = [];

  for (let s = 20; s < tr.totalLength - 20; s += 7.8) {
    const smp = tr.sample(s);
    const inAlley = smp.zone === 'alley';
    if (inAlley && !wasAlley) entryArches.push(s);
    if (!inAlley && wasAlley) entryArches.push(Math.max(20, s - 7.8));
    wasAlley = inAlley;
    if (!inAlley) continue;

    const curv = Math.abs(smp.curvature);
    const tightLat = curv > 0.01 ? 4.45 : 3.85; // extra corner swing clearance on bends for 23.6 m СМЕ!
    const nearStop = stopPositions.some((p) => Math.hypot(p.x - smp.basePos.x, p.z - smp.basePos.z) < 11);

    const g = new THREE.Group();
    g.position.copy(smp.basePos);
    const m4 = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
    g.quaternion.setFromRotationMatrix(m4);

    for (const side of [-1, 1] as const) {
      // Keep right-side boarding platform & shelter fully clear of shop awnings at the 3 alley stops
      const lat = side === 1 && nearStop ? Math.max(tightLat, 4.35) : tightLat;
      const h = 4.9 + rng() * 2.5;
      const len = curv > 0.01 ? 6.2 : 7.35;
      const wallX = side * (lat + shopDepth * 0.5);
      const faceX = side * lat;

      const body = new THREE.Mesh(unitBox, wallMats[Math.floor(rng() * wallMats.length)]);
      body.scale.set(shopDepth, h, len);
      body.position.set(wallX, h * 0.5, 0);
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);

      const cornice = new THREE.Mesh(unitBox, roofMat);
      cornice.scale.set(shopDepth + 0.35, 0.28, len + 0.12);
      cornice.position.set(wallX - side * 0.1, h + 0.12, 0);
      g.add(cornice);

      // Glowing shopfront display window + wooden frame
      const win = new THREE.Mesh(unitBox, winMat);
      win.scale.set(0.1, 1.85, len * 0.62);
      win.position.set(faceX - side * 0.03, 1.55, 0);
      g.add(win);

      // Upper-story window when 2 floors tall
      if (h > 6.0) {
        const uw = new THREE.Mesh(unitBox, winMat);
        uw.scale.set(0.08, 1.1, len * 0.42);
        uw.position.set(faceX - side * 0.03, h - 1.35, 0);
        g.add(uw);
      }

      // Signboard above storefront
      const sign = new THREE.Mesh(unitBox, signMats[Math.floor(rng() * signMats.length)]);
      sign.scale.set(0.08, 0.62, 2.35);
      sign.position.set(faceX - side * 0.08, 3.55, 0);
      g.add(sign);

      // Slanted awning (edge stops >= 2.8 m from track centerline, well clear of 1.26 m tram half-width!)
      if (!(side === 1 && nearStop) && rng() < 0.85) {
        const awning = new THREE.Mesh(unitBox, awningMats[Math.floor(rng() * awningMats.length)]);
        awning.scale.set(1.05, 0.08, len * 0.86);
        awning.position.set(faceX - side * 0.5, 2.95, 0);
        awning.rotation.z = side * 0.34;
        g.add(awning);
      }

      // Compact wooden produce/goods crates hugging the wall (past 3.25 m from centerline)
      if (!(side === 1 && nearStop) && rng() < 0.72) {
        for (const cz of [-1.8, 1.6]) {
          const crate = new THREE.Mesh(unitBox, woodMat);
          crate.scale.set(0.46, 0.44, 0.78);
          crate.position.set(faceX - side * 0.28, 0.22, cz);
          g.add(crate);
          const goods = new THREE.Mesh(unitBox, crateMats[Math.floor(rng() * crateMats.length)]);
          goods.scale.set(0.38, 0.16, 0.68);
          goods.position.set(faceX - side * 0.28, 0.5, cz);
          g.add(goods);
        }
      }
    }

    // Overhead cross-street span wire + warm festoon lanterns strictly ABOVE the 5.55 m trolley wire!
    if (Math.floor(s / 7.8) % 2 === 0) {
      const spanW = tightLat * 2 + 0.4;
      const wireY = 6.38;
      const wire = new THREE.Mesh(unitBox, wireMat);
      wire.scale.set(spanW, 0.025, 0.025);
      wire.position.set(0, wireY, 0);
      g.add(wire);
      for (let i = -3; i <= 3; i++) {
        const lx = i * (spanW * 0.125);
        const sag = Math.cos((i / 3) * Math.PI * 0.5) * 0.28;
        const bulb = new THREE.Mesh(bulbGeo, lanternMats[Math.abs(i + Math.floor(s)) % lanternMats.length]);
        bulb.position.set(lx, wireY - sag, 0);
        g.add(bulb);
      }
    }

    chunks.addAt(smp.basePos.x, smp.basePos.z, g);
  }

  // Two welcoming iron entry arches at both ends of the 10 km/h alley
  const archTex = makeSignTexture('ТОРГОВЫЕ РЯДЫ', 'УЗКИЙ ПРОЕЗД · ОГРАНИЧЕНИЕ 10 КМ/Ч', '#521e24', '#fff0cc', '#e8b95a', 512, 96);
  extraTextures.push(archTex);
  const archSignMat = new THREE.MeshStandardMaterial({ map: archTex, roughness: 0.45 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2b2420', roughness: 0.6, metalness: 0.55 });
  for (const as of entryArches.slice(0, 2)) {
    const smp = tr.sample(as);
    const ag = new THREE.Group();
    ag.position.copy(smp.basePos);
    const m4 = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
    ag.quaternion.setFromRotationMatrix(m4);
    for (const sx of [-1, 1]) {
      const col = new THREE.Mesh(unitBox, ironMat);
      col.scale.set(0.32, 7.2, 0.32);
      col.position.set(sx * 3.75, 3.6, 0);
      ag.add(col);
      const lamp = new THREE.Mesh(bulbGeo, lampBulbMat);
      lamp.scale.setScalar(1.8);
      lamp.position.set(sx * 3.75, 7.38, 0);
      ag.add(lamp);
    }
    const beam = new THREE.Mesh(unitBox, archSignMat);
    beam.scale.set(7.6, 0.92, 0.22);
    beam.position.set(0, 6.78, 0); // clears 5.55 m wire by > 0.77 m!
    ag.add(beam);
    chunks.addAt(smp.basePos.x, smp.basePos.z, ag);
  }
}

/**
 * Builds green central plazas, dispatcher kiosks, benches & P-layover signs
 * inside the 4 dedicated turnaround/waiting loops (loop_nw, loop_ne, loop_sw, loop_se).
 */
function buildTurnaroundLoopTerminals(
  chunks: ChunkGrid,
  tex: TextureLibrary,
  lampBulbMat: THREE.MeshBasicMaterial,
  facadeMats: THREE.MeshStandardMaterial[],
  extraTextures: THREE.Texture[]
): void {
  const loops: { x: number; z: number; title: string }[] = [
    { x: -560, z: -780, title: 'К/СТ «СЕВЕРНАЯ»' },
    { x: 560, z: -780, title: 'К/СТ «ПОРТ И ДОКИ»' },
    { x: -560, z: 780, title: 'К/СТ «ЮЖНЫЙ МОСТ»' },
    { x: 560, z: 780, title: 'К/СТ «ЮГО-ВОСТОЧНАЯ»' },
  ];
  const grassMat = new THREE.MeshStandardMaterial({ color: '#446338', roughness: 0.96 });
  const curbMat = new THREE.MeshStandardMaterial({ color: '#8f897c', roughness: 0.92 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#d8c9a8', map: tex.sidewalk, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#2b5248', map: tex.corrugatedTin, roughness: 0.85 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#4f3824', roughness: 0.95 });
  const crownMat = new THREE.MeshStandardMaterial({ color: '#355930', roughness: 0.9 });
  const winMat = new THREE.MeshStandardMaterial({
    color: '#ffe8b5',
    emissive: '#ffbe55',
    emissiveIntensity: 0.4,
    roughness: 0.25,
  });
  facadeMats.push(winMat);
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2d3133', roughness: 0.7, metalness: 0.5 });

  for (const lp of loops) {
    const g = new THREE.Group();
    g.position.set(lp.x, 0, lp.z);

    // Circular landscaped park island (r = 25 m, comfortably inside R = 34 m loop track)
    const lawn = new THREE.Mesh(new THREE.CylinderGeometry(24.5, 25.0, 0.22, 24), grassMat);
    lawn.position.y = 0.08;
    lawn.receiveShadow = true;
    g.add(lawn);

    const curb = new THREE.Mesh(new THREE.TorusGeometry(24.8, 0.24, 6, 28), curbMat);
    curb.rotation.x = Math.PI * 0.5;
    curb.position.y = 0.16;
    g.add(curb);

    // Dispatcher kiosk facing the outer apex of the loop
    const kiosk = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 4.4), wallMat);
    kiosk.position.set(0, 1.78, 0);
    kiosk.castShadow = true;
    kiosk.receiveShadow = true;
    g.add(kiosk);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.36, 5.4), roofMat);
    roof.position.set(0, 3.55, 0);
    g.add(roof);

    for (const sz of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.25, 0.08), winMat);
      win.position.set(0, 2.05, sz * 2.22);
      g.add(win);
    }

    const sTex = makeSignTexture(lp.title, 'ДИСПЕТЧЕРСКАЯ · ОТСТОЙ ТРАМВАЕВ', '#1d453d', '#fff2d2', '#d9ad54', 384, 84);
    extraTextures.push(sTex);
    const sMat = new THREE.MeshStandardMaterial({ map: sTex, roughness: 0.5 });
    for (const sz of [-1, 1]) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.85, 0.12), sMat);
      board.position.set(0, 4.2, sz * 2.3);
      if (sz < 0) board.rotation.y = Math.PI;
      g.add(board);
    }

    // Ring of shade trees + lamp post
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const tx = Math.cos(a) * 16.5;
      const tz = Math.sin(a) * 16.5;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 3.2, 6), trunkMat);
      trunk.position.set(tx, 1.7, tz);
      g.add(trunk);
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), crownMat);
      crown.position.set(tx, 4.4, tz);
      crown.castShadow = true;
      g.add(crown);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 5.8, 6), ironMat);
    pole.position.set(5.6, 3.0, 4.2);
    g.add(pole);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), lampBulbMat);
    bulb.position.set(5.6, 6.0, 4.2);
    g.add(bulb);

    chunks.addAt(lp.x, lp.z, g);
  }
}

function buildHighwayAndVillageDistrict(
  root: THREE.Group,
  chunks: ChunkGrid,
  tex: TextureLibrary,
  rng: () => number,
  waterMeshes: THREE.Mesh[],
  lampBulbMat: THREE.MeshBasicMaterial,
  facadeMats: THREE.MeshStandardMaterial[],
  extraTextures: THREE.Texture[],
  isClear: (x: number, z: number, minDist: number) => boolean
): HighwayVehicle[] {
  const vehicles: HighwayVehicle[] = [];
  const { zCenter, halfWidth, xStart, xEnd } = HIGHWAY_CORRIDOR;
  const hwLen = xEnd - xStart;
  const hwMidX = (xStart + xEnd) * 0.5;
  const dummy = new THREE.Object3D();

  // === 1. 4-LANE М-4 HIGHWAY DECK, SHOULDERS & BARRIERS ===
  const hwAspMat = new THREE.MeshStandardMaterial({
    map: tex.asphalt.map,
    color: '#464a4e',
    roughness: 0.9,
  });
  const shoulderMat = new THREE.MeshStandardMaterial({ color: '#6b675c', roughness: 0.96 });
  const barrierMat = new THREE.MeshStandardMaterial({ color: '#a8adb0', roughness: 0.72, metalness: 0.25 });
  const markMat = new THREE.MeshBasicMaterial({ color: '#f0efe6' });
  const poleMat = new THREE.MeshStandardMaterial({ color: '#788088', roughness: 0.52, metalness: 0.65 });

  const deck = new THREE.Mesh(new THREE.BoxGeometry(hwLen, 0.08, halfWidth * 2), hwAspMat);
  deck.position.set(hwMidX, -0.14, zCenter);
  deck.receiveShadow = true;
  root.add(deck);

  for (const sz of [-1, 1]) {
    const sh = new THREE.Mesh(new THREE.BoxGeometry(hwLen, 0.06, 3.2), shoulderMat);
    sh.position.set(hwMidX, -0.155, zCenter + sz * (halfWidth + 1.6));
    const rail = new THREE.Mesh(new THREE.BoxGeometry(hwLen, 0.72, 0.26), barrierMat);
    rail.position.set(hwMidX, 0.24, zCenter + sz * (halfWidth + 0.5));
    const edgeLine = new THREE.Mesh(new THREE.PlaneGeometry(hwLen, 0.18), markMat);
    edgeLine.rotation.x = -Math.PI * 0.5;
    edgeLine.position.set(hwMidX, -0.09, zCenter + sz * (halfWidth - 0.7));
    root.add(sh, rail, edgeLine);
  }
  const median = new THREE.Mesh(new THREE.BoxGeometry(hwLen, 0.92, 0.85), barrierMat);
  median.position.set(hwMidX, 0.34, zCenter);
  root.add(median);
  for (const sz of [-0.75, 0.75]) {
    const ml = new THREE.Mesh(new THREE.PlaneGeometry(hwLen, 0.16), markMat);
    ml.rotation.x = -Math.PI * 0.5;
    ml.position.set(hwMidX, -0.09, zCenter + sz);
    root.add(ml);
  }

  // Instanced dashed lane dividers (1 draw call)
  const dashStep = 15;
  const dashCols = Math.floor(hwLen / dashStep);
  const dashInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(6.5, 0.18), markMat, dashCols * 2);
  let di = 0;
  for (let i = 0; i < dashCols; i++) {
    const dx = xStart + 10 + i * dashStep;
    for (const lz of [zCenter - 7.1, zCenter + 7.1]) {
      dummy.position.set(dx, -0.088, lz);
      dummy.rotation.set(-Math.PI * 0.5, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      dashInst.setMatrixAt(di++, dummy.matrix);
    }
  }
  dashInst.instanceMatrix.needsUpdate = true;
  root.add(dashInst);

  // Instanced twin-arm highway lamps along the median (42 lamps = 3 draw calls)
  const lampCount = 42;
  const mastInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.19, 10.5, 6), poleMat, lampCount);
  const armInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, 5.2), poleMat, lampCount);
  const bulbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.18, 0.9), lampBulbMat, lampCount * 2);
  for (let i = 0; i < lampCount; i++) {
    const lx = xStart + 35 + (i / (lampCount - 1)) * (hwLen - 70);
    dummy.position.set(lx, 5.15, zCenter);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mastInst.setMatrixAt(i, dummy.matrix);
    dummy.position.set(lx, 10.25, zCenter);
    dummy.updateMatrix();
    armInst.setMatrixAt(i, dummy.matrix);
    for (let s = 0; s < 2; s++) {
      dummy.position.set(lx, 10.08, zCenter + (s === 0 ? -2.35 : 2.35));
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i * 2 + s, dummy.matrix);
    }
  }
  mastInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  bulbInst.instanceMatrix.needsUpdate = true;
  root.add(mastInst, armInst, bulbInst);

  // 4 overhead highway portal gantries with legible blue destination signage
  const gantryDefs: { x: number; tE: string; sE: string; tW: string; sW: string }[] = [
    { x: 780, tE: 'М-4 · Д. ЛУГОВАЯ →', sE: 'АЗС 700 м · ПОВОРОТ 1.5 км', tW: '← КАРНАПУР · ЦЕНТР', sW: 'ЮЖНЫЙ МОСТ · ВОКЗАЛ' },
    { x: 1360, tE: 'АЗС «ВОСТОЧНАЯ» ↘', sE: '150 м · 24 ЧАСА', tW: '← УНИВЕРСИТЕТ', sW: 'ТЕХНОПАРК · ДЕПО' },
    { x: 1980, tE: 'Д. ЛУГОВАЯ ↗ 300 м', sE: 'ПРУД · СЕЛЬМАГ · ЧАСОВНЯ', tW: '← КАРНАПУР · М-4', sW: 'ВОСТОЧНЫЙ РАЙОН' },
    { x: 2580, tE: 'ВОСТОЧНАЯ ТРАССА М-4 →', sE: 'ОБЛАСТЬ · ОБЪЕЗДНАЯ', tW: '← Д. ЛУГОВАЯ · КАРНАПУР', sW: 'ТРАМВАЙ №31 РЯДОМ' },
  ];
  for (const gd of gantryDefs) {
    const gg = new THREE.Group();
    gg.position.set(gd.x, 0, zCenter);
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.55, 8.2, 0.55), poleMat);
      leg.position.set(0, 4.0, sz * (halfWidth + 2.4));
      gg.add(leg);
    }
    const truss = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.72, halfWidth * 2 + 5.6), poleMat);
    truss.position.set(0, 7.85, 0);
    gg.add(truss);
    const sEastTex = makeSignTexture(gd.tE, gd.sE, '#144b8f', '#ffffff', '#ffffff', 512, 160);
    const sWestTex = makeSignTexture(gd.tW, gd.sW, '#144b8f', '#ffffff', '#ffffff', 512, 160);
    extraTextures.push(sEastTex, sWestTex);
    const sEast = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 2.5), new THREE.MeshBasicMaterial({ map: sEastTex }));
    sEast.rotation.y = -Math.PI * 0.5;
    sEast.position.set(-0.34, 7.85, 7.0);
    const sWest = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 2.5), new THREE.MeshBasicMaterial({ map: sWestTex }));
    sWest.rotation.y = Math.PI * 0.5;
    sWest.position.set(0.34, 7.85, -7.0);
    gg.add(sEast, sWest);
    chunks.addAt(gd.x, zCenter, gg);
  }

  // === 2. GAS STATION «ВОСТОЧНАЯ» AT (1520, 1344) ===
  const azs = new THREE.Group();
  azs.position.set(1520, 0, 1344);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(46, 0.08, 28), hwAspMat);
  pad.position.set(0, -0.13, 0);
  const canopyMat = new THREE.MeshStandardMaterial({ color: '#e8ecee', roughness: 0.45 });
  const canopyTrim = new THREE.MeshStandardMaterial({ color: '#e06b18', roughness: 0.4 });
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(20, 0.9, 12), canopyMat);
  canopy.position.set(-4, 5.2, -3);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(20.3, 0.48, 12.3), canopyTrim);
  fascia.position.set(-4, 5.2, -3);
  azs.add(pad, canopy, fascia);
  for (const px of [-10, 2]) {
    for (const pz of [-6, 0]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, 5.2, 0.55), canopyMat);
      col.position.set(px, 2.5, pz);
      azs.add(col);
    }
  }
  const pumpMat = new THREE.MeshStandardMaterial({ color: '#d44c1a', roughness: 0.42 });
  for (const px of [-8, -4, 0]) {
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.85, 0.65), pumpMat);
    pump.position.set(px, 0.85, -3);
    azs.add(pump);
  }
  const shop = new THREE.Mesh(new THREE.BoxGeometry(14, 4.1, 8.5), canopyMat);
  shop.position.set(11, 1.95, 5);
  const shopBand = new THREE.Mesh(new THREE.BoxGeometry(14.3, 0.75, 8.8), canopyTrim);
  shopBand.position.set(11, 3.7, 5);
  const azsSignTex = makeSignTexture('АЗС «ВОСТОЧНАЯ»', 'АИ-92 · АИ-95 · ДТ · КОФЕ', '#1a2430', '#ffe082', '#e06b18', 384, 128);
  extraTextures.push(azsSignTex);
  const azsSign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.0), new THREE.MeshBasicMaterial({ map: azsSignTex }));
  azsSign.position.set(11, 3.6, 0.56);
  azsSign.rotation.y = Math.PI;
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.4, 9.5, 0.6), new THREE.MeshStandardMaterial({ color: '#1b2733', roughness: 0.4 }));
  pylon.position.set(-18, 4.65, -10.5);
  azs.add(shop, shopBand, azsSign, pylon);
  chunks.addAt(1520, 1344, azs);

  // === 3. 18 ANIMATED HIGHWAY VEHICLES (CARS & TRUCKS, SHARED GEOS/MATS!) ===
  const carMats = ['#b83227', '#265c8a', '#d4d8dc', '#2d3136', '#c99326', '#2e6b48', '#6b4373', '#9aa4ad'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.42, metalness: 0.3 })
  );
  const trailerMat = new THREE.MeshStandardMaterial({ color: '#e2e5e8', roughness: 0.6 });
  const cabGlassMat = new THREE.MeshStandardMaterial({ color: '#1c2832', roughness: 0.25, metalness: 0.4 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#161616', roughness: 0.92 });
  const hlMat = new THREE.MeshBasicMaterial({ color: '#fff3cc' });
  const tlMat = new THREE.MeshBasicMaterial({ color: '#ff3420' });
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 8);
  wheelGeo.rotateX(Math.PI * 0.5);
  const carBodyGeo = new THREE.BoxGeometry(4.4, 0.85, 1.82);
  const carCabGeo = new THREE.BoxGeometry(2.3, 0.68, 1.58);
  const carRoofGeo = new THREE.BoxGeometry(1.9, 0.08, 1.54);
  const lampStripGeo = new THREE.BoxGeometry(0.08, 0.2, 1.5);
  const trailerGeo = new THREE.BoxGeometry(8.8, 2.7, 2.4);
  const truckCabGeo = new THREE.BoxGeometry(2.4, 2.4, 2.35);
  const truckWsGeo = new THREE.BoxGeometry(0.1, 1.0, 2.0);
  const lanes = [
    { z: zCenter + 4.4, speed: 27 },
    { z: zCenter + 9.9, speed: 19 },
    { z: zCenter - 4.4, speed: -28 },
    { z: zCenter - 9.9, speed: -20 },
  ];
  for (let i = 0; i < 18; i++) {
    const lane = lanes[i % lanes.length];
    const isTruck = i % 5 === 1;
    const vg = new THREE.Group();
    vg.userData.noMerge = true;
    const bMat = carMats[i % carMats.length];
    if (isTruck) {
      const trailer = new THREE.Mesh(trailerGeo, trailerMat);
      trailer.position.set(-1.3, 2.15, 0);
      const cab = new THREE.Mesh(truckCabGeo, bMat);
      cab.position.set(4.5, 1.85, 0);
      const ws = new THREE.Mesh(truckWsGeo, cabGlassMat);
      ws.position.set(5.72, 2.25, 0);
      vg.add(trailer, cab, ws);
      for (const wx of [-4.2, -2.5, 1.5, 4.6]) {
        for (const wz of [-1.15, 1.15]) {
          const w = new THREE.Mesh(wheelGeo, tireMat);
          w.scale.setScalar(1.3);
          w.position.set(wx, 0.4, wz);
          vg.add(w);
        }
      }
    } else {
      const body = new THREE.Mesh(carBodyGeo, bMat);
      body.position.set(0, 0.72, 0);
      const cabin = new THREE.Mesh(carCabGeo, cabGlassMat);
      cabin.position.set(-0.2, 1.4, 0);
      const roof = new THREE.Mesh(carRoofGeo, bMat);
      roof.position.set(-0.2, 1.76, 0);
      const hl = new THREE.Mesh(lampStripGeo, hlMat);
      hl.position.set(2.22, 0.76, 0);
      const tl = new THREE.Mesh(lampStripGeo, tlMat);
      tl.position.set(-2.22, 0.76, 0);
      vg.add(body, cabin, roof, hl, tl);
      for (const wx of [-1.35, 1.35]) {
        for (const wz of [-0.88, 0.88]) {
          const w = new THREE.Mesh(wheelGeo, tireMat);
          w.position.set(wx, 0.28, wz);
          vg.add(w);
        }
      }
    }
    const vx = xStart + 40 + ((i * 173 + rng() * 90) % (hwLen - 80));
    vg.position.set(vx, 0, lane.z);
    if (lane.speed < 0) vg.rotation.y = Math.PI;
    root.add(vg);
    vehicles.push({ group: vg, x: vx, z: lane.z, speed: lane.speed + (rng() - 0.5) * 3 });
  }

  // === 4. GOLDEN WHEAT FIELDS & HAY BALES ===
  const fieldDefs = [
    { x: 1780, z: 1000, w: 720, d: 440, col: '#c4a64a' },
    { x: 1780, z: 1520, w: 960, d: 290, col: '#b3953e' },
    { x: 2520, z: 1510, w: 560, d: 280, col: '#8fa349' },
  ];
  for (const fd of fieldDefs) {
    const fm = new THREE.Mesh(
      new THREE.PlaneGeometry(fd.w, fd.d),
      new THREE.MeshStandardMaterial({ color: fd.col, roughness: 0.98 })
    );
    fm.rotation.x = -Math.PI * 0.5;
    fm.position.set(fd.x, -0.175, fd.z);
    fm.receiveShadow = true;
    root.add(fm);
  }
  const baleMat = new THREE.MeshStandardMaterial({ color: '#d4b354', roughness: 0.96 });
  const baleGeo = new THREE.CylinderGeometry(0.95, 0.95, 1.5, 10);
  baleGeo.rotateZ(Math.PI * 0.5);
  const baleInst = new THREE.InstancedMesh(baleGeo, baleMat, 28);
  for (let i = 0; i < 28; i++) {
    const bx = 1480 + rng() * 580;
    const bz = i < 18 ? 840 + rng() * 340 : 1400 + rng() * 220;
    dummy.position.set(bx, 0.78, bz);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.setScalar(0.9 + rng() * 0.25);
    dummy.updateMatrix();
    baleInst.setMatrixAt(i, dummy.matrix);
  }
  baleInst.instanceMatrix.needsUpdate = true;
  root.add(baleInst);

  // === 5. VILLAGE Д. ЛУГОВАЯ ===
  const { pondX, pondZ, pondR } = VILLAGE_CENTER;
  const meadow = new THREE.Mesh(
    new THREE.PlaneGeometry(760, 820),
    new THREE.MeshStandardMaterial({ color: '#5f7d41', roughness: 0.98 })
  );
  meadow.rotation.x = -Math.PI * 0.5;
  meadow.position.set(2485, -0.18, 860);
  meadow.receiveShadow = true;
  root.add(meadow);

  const dirtMat = new THREE.MeshStandardMaterial({ color: '#9c8664', roughness: 0.98 });
  const dirtNS = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 620), dirtMat);
  dirtNS.rotation.x = -Math.PI * 0.5;
  dirtNS.position.set(2485, -0.155, 920);
  const dirtEW = new THREE.Mesh(new THREE.PlaneGeometry(340, 8.5), dirtMat);
  dirtEW.rotation.x = -Math.PI * 0.5;
  dirtEW.position.set(2485, -0.155, 1020);
  root.add(dirtNS, dirtEW);

  const bank = new THREE.Mesh(
    new THREE.CircleGeometry(pondR + 7, 32),
    new THREE.MeshStandardMaterial({ color: '#c4b186', roughness: 0.96 })
  );
  bank.rotation.x = -Math.PI * 0.5;
  bank.position.set(pondX, -0.145, pondZ);
  const pondWater = new THREE.Mesh(
    new THREE.CircleGeometry(pondR, 32),
    new THREE.MeshStandardMaterial({ map: tex.water, color: '#2b6f7a', roughness: 0.22, metalness: 0.28 })
  );
  pondWater.rotation.x = -Math.PI * 0.5;
  pondWater.position.set(pondX, -0.11, pondZ);
  waterMeshes.push(pondWater);
  root.add(bank, pondWater);

  const woodMat = new THREE.MeshStandardMaterial({ color: '#7a5838', roughness: 0.92 });
  const pier = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 16), woodMat);
  pier.position.set(pondX, 0.14, pondZ + pondR - 2);
  chunks.addAt(pondX, pondZ + pondR, pier);

  const wallMats = ['#b58554', '#c9b492', '#8fa88e', '#a46c4a', '#d4c8b0', '#7e97a8'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 })
  );
  const roofMats = ['#7a3426', '#3d5441', '#4d4843', '#6b4228', '#334d5c'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.88 })
  );
  const houseWinMat = new THREE.MeshStandardMaterial({
    color: '#2e3c44',
    emissive: '#ffcf70',
    emissiveIntensity: 0.08,
    roughness: 0.3,
  });
  facadeMats.push(houseWinMat);

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitRoof = new THREE.ConeGeometry(0.78, 1, 4);
  unitRoof.rotateY(Math.PI * 0.25);
  const winGeo = new THREE.PlaneGeometry(1.15, 1.2);

  const addCottage = (hx: number, hz: number, rotY: number) => {
    if (!isClear(hx, hz, 12)) return;
    if (Math.hypot(hx - pondX, hz - pondZ) < pondR + 18) return;
    const cg = new THREE.Group();
    cg.position.set(hx, 0, hz);
    cg.rotation.y = rotY;
    const w = 7.4 + rng() * 2.6;
    const d = 6.2 + rng() * 2.2;
    const h = 3.1 + rng() * 0.9;
    const rh = 2.5 + rng() * 0.8;
    const body = new THREE.Mesh(unitBox, wallMats[Math.floor(rng() * wallMats.length)]);
    body.scale.set(w, h, d);
    body.position.y = h * 0.5 - 0.15;
    const roof = new THREE.Mesh(unitRoof, roofMats[Math.floor(rng() * roofMats.length)]);
    roof.scale.set(w, rh, d);
    roof.position.y = h + rh * 0.5 - 0.15;
    const chim = new THREE.Mesh(unitBox, roofMats[0]);
    chim.scale.set(0.65, 1.4, 0.65);
    chim.position.set(w * 0.2, h + 1.6, d * 0.15);
    cg.add(body, roof, chim);
    for (const sz of [-1, 1]) {
      for (const ox of [-w * 0.24, w * 0.24]) {
        const win = new THREE.Mesh(winGeo, houseWinMat);
        win.position.set(ox, h * 0.52, sz * (d * 0.5 + 0.03));
        if (sz < 0) win.rotation.y = Math.PI;
        cg.add(win);
      }
    }
    const fw = w + 5.5;
    const fd = d + 6.5;
    for (const sz of [-1, 1]) {
      const f = new THREE.Mesh(unitBox, woodMat);
      f.scale.set(fw, 1.1, 0.14);
      f.position.set(0, 0.4, sz * fd * 0.5);
      cg.add(f);
    }
    for (const sx of [-1, 1]) {
      const f = new THREE.Mesh(unitBox, woodMat);
      f.scale.set(0.14, 1.1, fd);
      f.position.set(sx * fw * 0.5, 0.4, 0);
      cg.add(f);
    }
    chunks.addAt(hx, hz, cg);
  };

  for (let i = 0; i < 6; i++) {
    const cz = 670 + i * 92;
    addCottage(2340, cz, Math.PI * 0.5);
    addCottage(2628, cz, -Math.PI * 0.5);
    addCottage(2236, cz + 18, -Math.PI * 0.5);
    addCottage(2734, cz - 14, Math.PI * 0.5);
  }
  for (const cx of [2355, 2440, 2530, 2615]) {
    addCottage(cx, 530, 0);
    addCottage(cx, 1185, Math.PI);
  }

  // Water tower (2405, 695)
  const wt = new THREE.Group();
  wt.position.set(2405, 0, 695);
  const wtBase = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.3, 12.5, 10), new THREE.MeshStandardMaterial({ color: '#9e533c', roughness: 0.9 }));
  wtBase.position.y = 6.1;
  const wtTank = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 3.5, 4.6, 12), new THREE.MeshStandardMaterial({ color: '#b5a892', roughness: 0.85 }));
  wtTank.position.y = 14.4;
  const wtRoof = new THREE.Mesh(new THREE.ConeGeometry(4.3, 3.4, 12), roofMats[1]);
  wtRoof.position.y = 18.4;
  wt.add(wtBase, wtTank, wtRoof);
  chunks.addAt(2405, 695, wt);

  // Wooden village chapel with golden cupola (2568, 700)
  const ch = new THREE.Group();
  ch.position.set(2568, 0, 700);
  const chBody = new THREE.Mesh(new THREE.BoxGeometry(7.2, 5.2, 7.2), wallMats[0]);
  chBody.position.y = 2.45;
  const chTent = new THREE.Mesh(new THREE.ConeGeometry(5.6, 6.2, 4), roofMats[2]);
  chTent.rotation.y = Math.PI * 0.25;
  chTent.position.y = 8.1;
  const chDome = new THREE.Mesh(new THREE.SphereGeometry(1.15, 12, 10), new THREE.MeshStandardMaterial({ color: '#e2b842', roughness: 0.26, metalness: 0.85 }));
  chDome.position.y = 11.7;
  const chCross = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.5, 0.14), new THREE.MeshStandardMaterial({ color: '#f0ca54', metalness: 0.9, roughness: 0.2 }));
  chCross.position.y = 13.3;
  ch.add(chBody, chTent, chDome, chCross);
  chunks.addAt(2568, 700, ch);

  // Selmag grocery store (2378, 1045)
  const sm = new THREE.Group();
  sm.position.set(2378, 0, 1045);
  const smBody = new THREE.Mesh(new THREE.BoxGeometry(13, 4.0, 8.2), wallMats[4]);
  smBody.position.y = 1.85;
  const smRoof = new THREE.Mesh(new THREE.BoxGeometry(13.8, 0.8, 9.0), roofMats[4]);
  smRoof.position.y = 4.2;
  const smTex = makeSignTexture('СЕЛЬМАГ', 'ПРОДУКТЫ · ХЛЕБ · МОЛОКО', '#24523a', '#fff6d6', '#e0a938', 320, 100);
  extraTextures.push(smTex);
  const smSign = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 1.45), new THREE.MeshBasicMaterial({ map: smTex }));
  smSign.position.set(0, 3.4, -4.16);
  smSign.rotation.y = Math.PI;
  sm.add(smBody, smRoof, smSign);
  chunks.addAt(2378, 1045, sm);

  // Village well near pond (2485, 972)
  const well = new THREE.Group();
  well.position.set(2485, 0, 972);
  const wBox = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 1.8), woodMat);
  wBox.position.y = 0.45;
  const wPostL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.8, 0.18), woodMat);
  wPostL.position.set(-0.85, 1.3, 0);
  const wPostR = wPostL.clone();
  wPostR.position.x = 0.85;
  const wRoof = new THREE.Mesh(new THREE.ConeGeometry(1.6, 1.1, 4), roofMats[0]);
  wRoof.rotation.y = Math.PI * 0.25;
  wRoof.position.y = 3.1;
  well.add(wBox, wPostL, wPostR, wRoof);
  chunks.addAt(2485, 972, well);

  // Village entrance sign boards «д. ЛУГОВАЯ»
  const vilSignTex = makeSignTexture('д. ЛУГОВАЯ', 'КАРНАПУРСКИЙ РАЙОН', '#f4f4f0', '#161a1d', '#161a1d', 320, 110);
  extraTextures.push(vilSignTex);
  const vilSignMat = new THREE.MeshBasicMaterial({ map: vilSignTex, side: THREE.DoubleSide });
  for (const [sx, sz, ry] of [
    [2658, 1244, 0],
    [2312, 1244, Math.PI],
  ] as const) {
    const sg = new THREE.Group();
    sg.position.set(sx, 0, sz);
    sg.rotation.y = ry;
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.0, 6), poleMat);
    p1.position.set(-1.3, 1.4, 0);
    const p2 = p1.clone();
    p2.position.x = 1.3;
    const brd = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.25), vilSignMat);
    brd.position.set(0, 2.45, 0);
    sg.add(p1, p2, brd);
    chunks.addAt(sx, sz, sg);
  }

  // Instanced birch & pine trees (2 draw calls!)
  const treeCoords: { x: number; z: number; s: number }[] = [];
  for (let i = 0; i < 42; i++) {
    const tx = xStart + 60 + rng() * (hwLen - 120);
    const tz = zCenter + 22 + rng() * 14;
    if (Math.hypot(tx - 1520, tz - 1344) > 32) treeCoords.push({ x: tx, z: tz, s: 0.85 + rng() * 0.5 });
  }
  for (let tries = 0; tries < 220 && treeCoords.length < 105; tries++) {
    const tx = 2160 + rng() * 650;
    const tz = 480 + rng() * 780;
    if (!isClear(tx, tz, 9)) continue;
    if (Math.hypot(tx - pondX, tz - pondZ) < pondR + 10) continue;
    treeCoords.push({ x: tx, z: tz, s: 0.85 + rng() * 0.55 });
  }
  const nTrees = treeCoords.length;
  const birchTrunkMat = new THREE.MeshStandardMaterial({ color: '#d8d4ca', roughness: 0.92 });
  const birchCrownMat = new THREE.MeshStandardMaterial({ color: '#4d7d3a', roughness: 0.94 });
  const tInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.28, 5.2, 6), birchTrunkMat, nTrees);
  const cInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(2.8, 0), birchCrownMat, nTrees);
  for (let i = 0; i < nTrees; i++) {
    const tc = treeCoords[i];
    dummy.position.set(tc.x, 2.5 * tc.s - 0.1, tc.z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(tc.s, tc.s, tc.s);
    dummy.updateMatrix();
    tInst.setMatrixAt(i, dummy.matrix);
    dummy.position.set(tc.x, 6.2 * tc.s, tc.z);
    dummy.scale.set(tc.s, tc.s * 1.15, tc.s);
    dummy.updateMatrix();
    cInst.setMatrixAt(i, dummy.matrix);
  }
  tInst.instanceMatrix.needsUpdate = true;
  cInst.instanceMatrix.needsUpdate = true;
  root.add(tInst, cInst);

  return vehicles;
}

function buildForestDistrict(
  root: THREE.Group,
  chunks: ChunkGrid,
  tex: TextureLibrary,
  rng: () => number,
  waterMeshes: THREE.Mesh[],
  isClear: (x: number, z: number, minDist: number) => boolean
): void {
  // 1. Wide mossy pine-needle forest floor covering x in [-3300, -1150], z in [-2400, 2400]
  const floorMat = new THREE.MeshStandardMaterial({
    map: tex.forestFloor,
    roughness: 0.96,
  });
  const forestFloor = new THREE.Mesh(new THREE.PlaneGeometry(2150, 4800), floorMat);
  forestFloor.rotation.x = -Math.PI * 0.5;
  forestFloor.position.set(-2225, -0.185, 0);
  forestFloor.receiveShadow = true;
  root.add(forestFloor);

  // Gentle soft rolling mossy hill mounds in the western forest (strictly below track surface!)
  const moundMat = new THREE.MeshStandardMaterial({
    color: '#465632',
    roughness: 0.97,
  });
  const moundCoords: [number, number, number, number][] = [
    [-2560, -480, 195, 13.5],
    [-2600, 60, 215, 16.0],
    [-2540, 560, 190, 12.2],
    [-1860, -1160, 190, 10.8],
    [-1840, 1180, 195, 11.4],
    [-1360, -1120, 155, 8.2],
    [-1360, 1120, 155, 8.4],
    [-2040, 420, 110, 5.4],
    [-2020, -440, 110, 5.4],
    [-1490, -360, 96, 4.6],
    [-1490, 380, 96, 4.6],
  ];
  for (const [mx, mz, mr, mh] of moundCoords) {
    const mound = new THREE.Mesh(
      new THREE.SphereGeometry(mr, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      moundMat
    );
    mound.scale.set(1, mh / mr, 1);
    mound.position.set(mx, -0.25, mz);
    mound.receiveShadow = true;
    root.add(mound);
  }

  // 2. Scenic "Озеро Сосновое" (sandy shoreline ring, rippled water disc, wooden fishing pier & tiny rowboat!)
  const { centerX: lx, centerZ: lz, radius: lr } = FOREST_LAKE;
  const shore = new THREE.Mesh(
    new THREE.RingGeometry(lr - 4, lr + 11, 40),
    new THREE.MeshStandardMaterial({ color: '#b8a67f', roughness: 0.95 })
  );
  shore.rotation.x = -Math.PI * 0.5;
  shore.position.set(lx, -0.14, lz);
  shore.receiveShadow = true;
  root.add(shore);

  const lakeWater = new THREE.Mesh(
    new THREE.CircleGeometry(lr, 40),
    new THREE.MeshStandardMaterial({
      map: tex.water,
      color: '#2d5c58',
      roughness: 0.16,
      metalness: 0.34,
    })
  );
  lakeWater.rotation.x = -Math.PI * 0.5;
  lakeWater.position.set(lx, -0.075, lz);
  root.add(lakeWater);
  waterMeshes.push(lakeWater);

  // Weathered wooden fishing pier on the east shore facing the passing tramway
  const woodMat = new THREE.MeshStandardMaterial({
    map: tex.sleeperWood,
    color: '#6b523b',
    roughness: 0.92,
  });
  const pierGroup = new THREE.Group();
  const pierX = lx + lr - 2;
  const pierZ = lz + 8;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(16, 0.16, 2.8), woodMat);
  deck.position.set(pierX - 5, 0.24, pierZ);
  pierGroup.add(deck);
  for (let i = 0; i < 6; i++) {
    for (const sz of [-1.1, 1.1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.1, 6), woodMat);
      post.position.set(pierX + 1.5 - i * 2.8, -0.05, pierZ + sz);
      pierGroup.add(post);
    }
  }
  // Tiny moored wooden rowboat bobbing gently beside pier
  const boat = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.42, 1.25),
    new THREE.MeshStandardMaterial({ color: '#8c3b2b', roughness: 0.78 })
  );
  boat.position.set(pierX - 11.5, 0.08, pierZ + 2.7);
  boat.rotation.y = 0.28;
  pierGroup.add(boat);
  chunks.addAt(pierX, pierZ, pierGroup);

  // 3. Cosmetic forest passing siding ("разъезд «Сосновый»") beside western straight x ≈ -2280, z in [-75, 75]
  const sidX = WORLD_LANDMARKS.forestSidingX;
  const sidGroup = new THREE.Group();
  const railMat = new THREE.MeshStandardMaterial({ color: '#8f918e', metalness: 0.8, roughness: 0.36 });
  const sidBedMat = new THREE.MeshStandardMaterial({ color: '#5b564e', roughness: 0.96 });
  const halfG = TRACK_GAUGE * 0.5;
  const sidZ0 = -75;
  const sidZ1 = 75;
  const sidSegs = 24;
  for (let i = 0; i < sidSegs; i++) {
    const z0 = THREE.MathUtils.lerp(sidZ0, sidZ1, i / sidSegs);
    const z1 = THREE.MathUtils.lerp(sidZ0, sidZ1, (i + 1) / sidSegs);
    const zm = (z0 + z1) * 0.5;
    const ym = getForestElevation(sidX, zm);
    const len = z1 - z0 + 0.08;
    const bed = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.14, len), sidBedMat);
    bed.position.set(sidX, ym - 0.09, zm);
    sidGroup.add(bed);
    for (const sx of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, len), railMat);
      r.position.set(sidX + sx * halfG, ym + 0.01, zm);
      sidGroup.add(r);
    }
  }
  for (let z = sidZ0; z <= sidZ1; z += 0.95) {
    const ym = getForestElevation(sidX, z);
    const sl = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.04, 0.22), woodMat);
    sl.position.set(sidX, ym - 0.01, z);
    sidGroup.add(sl);
  }
  // Curved turnout lead rails & classic red/white switch lantern targets at both ends
  for (const endSign of [-1, 1] as const) {
    const zEnd = endSign * sidZ1;
    const zJoin = endSign * (sidZ1 + 14);
    const ym = getForestElevation(sidX + 2.0, (zEnd + zJoin) * 0.5);
    const dx = 4.2;
    const dz = zJoin - zEnd;
    const ang = Math.atan2(dx, dz);
    const len = Math.hypot(dx, dz);
    for (const sx of [-1, 1]) {
      const lrMesh = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.048, len), railMat);
      lrMesh.position.set((sidX + -2280) * 0.5 + sx * halfG, ym + 0.008, (zEnd + zJoin) * 0.5);
      lrMesh.rotation.y = ang;
      sidGroup.add(lrMesh);
    }
    const swPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.35, 6), woodMat);
    swPost.position.set(sidX - 1.8, ym + 0.65, zEnd);
    const swFlag = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.32, 0.05),
      new THREE.MeshStandardMaterial({ color: '#c43222', roughness: 0.55 })
    );
    swFlag.position.set(sidX - 1.8, ym + 1.32, zEnd);
    sidGroup.add(swPost, swFlag);
  }
  chunks.addAt(sidX, 0, sidGroup);

  // 4. Instanced lush forest: pines/spruces, silver birches, fern bushes & mossy boulders (6 draw calls total!)
  const inLake = (x: number, z: number, pad = 12) => Math.hypot(x - lx, z - lz) < lr + pad;
  const nearSiding = (x: number, z: number) => Math.abs(x - sidX) < 5.5 && Math.abs(z) < sidZ1 + 16;

  const pineTrunkMat = new THREE.MeshStandardMaterial({ color: '#473222', roughness: 0.95 });
  const pineDarkMat = new THREE.MeshStandardMaterial({ color: '#274427', roughness: 0.92 });
  const pineMidMat = new THREE.MeshStandardMaterial({ color: '#33592f', roughness: 0.9 });
  const birchBarkMat = new THREE.MeshStandardMaterial({ color: '#e2ded5', roughness: 0.85 });
  const birchLeafMat = new THREE.MeshStandardMaterial({ color: '#5f8a42', roughness: 0.88 });
  const fernMat = new THREE.MeshStandardMaterial({ color: '#3d6329', roughness: 0.94 });
  const rockMat = new THREE.MeshStandardMaterial({ color: '#6b6f64', roughness: 0.95 });

  const pineTrunks: THREE.Matrix4[] = [];
  const pineLow: THREE.Matrix4[] = [];
  const pineTop: THREE.Matrix4[] = [];
  const birchTrunks: THREE.Matrix4[] = [];
  const birchCrowns: THREE.Matrix4[] = [];
  const fernMats: THREE.Matrix4[] = [];
  const rockMats: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const trySampleForestPt = (minTrackDist: number): [number, number] | null => {
    const x = -2680 + rng() * 1490;
    const z = -1240 + rng() * 2480;
    if (inLake(x, z, 11) || nearSiding(x, z)) return null;
    if (!isClear(x, z, minTrackDist)) return null;
    return [x, z];
  };

  // Tiered tall pines & spruces (680)
  for (let i = 0; i < 2900 && pineTrunks.length < 1050; i++) {
    const pt = trySampleForestPt(5.8);
    if (!pt) continue;
    const [x, z] = pt;
    const y = Math.max(-0.2, getForestElevation(x, z) * 0.72 - 0.15);
    const sc = 0.85 + rng() * 1.15;
    const ry = rng() * Math.PI * 2;
    const lean = (rng() - 0.5) * 0.08;
    dummy.position.set(x, y + 3.0 * sc, z);
    dummy.rotation.set(lean, ry, -lean * 0.5);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    pineTrunks.push(dummy.matrix.clone());

    dummy.position.set(x, y + 6.2 * sc, z);
    dummy.scale.set(sc * (0.9 + rng() * 0.25), sc, sc * (0.9 + rng() * 0.25));
    dummy.updateMatrix();
    pineLow.push(dummy.matrix.clone());

    dummy.position.set(x, y + 9.4 * sc, z);
    dummy.scale.set(sc * 0.72, sc * 0.9, sc * 0.72);
    dummy.updateMatrix();
    pineTop.push(dummy.matrix.clone());
  }

  // Slender white-barked silver birches (270)
  for (let i = 0; i < 1500 && birchTrunks.length < 440; i++) {
    const pt = trySampleForestPt(5.4);
    if (!pt) continue;
    const [x, z] = pt;
    const y = Math.max(-0.2, getForestElevation(x, z) * 0.72 - 0.15);
    const sc = 0.8 + rng() * 0.85;
    dummy.position.set(x, y + 3.4 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.1, rng() * Math.PI, (rng() - 0.5) * 0.1);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    birchTrunks.push(dummy.matrix.clone());

    dummy.position.set(x, y + 6.8 * sc, z);
    dummy.scale.set(sc * 1.15, sc * 1.35, sc * 1.15);
    dummy.updateMatrix();
    birchCrowns.push(dummy.matrix.clone());
  }

  // Low fern shrubs & mossy boulders scattered near tracks & lake shore
  for (let i = 0; i < 1100 && fernMats.length < 360; i++) {
    const pt = trySampleForestPt(3.8);
    if (!pt) continue;
    const [x, z] = pt;
    const y = Math.max(-0.18, getForestElevation(x, z) * 0.78 - 0.12);
    const sc = 0.65 + rng() * 0.95;
    dummy.position.set(x, y + 0.45 * sc, z);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.set(sc * 1.25, sc * 0.65, sc * 1.25);
    dummy.updateMatrix();
    fernMats.push(dummy.matrix.clone());
  }
  for (let i = 0; i < 500 && rockMats.length < 130; i++) {
    const pt = trySampleForestPt(3.9);
    if (!pt) continue;
    const [x, z] = pt;
    const y = Math.max(-0.2, getForestElevation(x, z) * 0.78 - 0.16);
    const sc = 0.55 + rng() * 1.35;
    dummy.position.set(x, y + 0.28 * sc, z);
    dummy.rotation.set(rng() * 0.4, rng() * Math.PI, rng() * 0.4);
    dummy.scale.set(sc * 1.2, sc * 0.62, sc * 0.95);
    dummy.updateMatrix();
    rockMats.push(dummy.matrix.clone());
  }

  const pushInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
    im.frustumCulled = false;
    root.add(im);
  };
  pushInst(new THREE.CylinderGeometry(0.18, 0.34, 6.2, 6), pineTrunkMat, pineTrunks);
  pushInst(new THREE.ConeGeometry(2.35, 5.4, 7), pineDarkMat, pineLow);
  pushInst(new THREE.ConeGeometry(1.75, 4.6, 7), pineMidMat, pineTop);
  pushInst(new THREE.CylinderGeometry(0.11, 0.2, 6.8, 6), birchBarkMat, birchTrunks);
  pushInst(new THREE.DodecahedronGeometry(2.0, 0), birchLeafMat, birchCrowns);
  pushInst(new THREE.DodecahedronGeometry(1.0, 0), fernMat, fernMats);
  pushInst(new THREE.DodecahedronGeometry(0.85, 0), rockMat, rockMats);
}

/** Builds one ribbon BufferGeometry along an open or closed TrackSpline */
function makeOpenTrackRibbon(
  track: TrackSpline,
  xLeft: number,
  xRight: number,
  yOff: number,
  uvVScale: number,
  useWireY = false
): THREE.BufferGeometry {
  const n = track.count;
  const pos = new Float32Array(n * 2 * 3);
  const uv = new Float32Array(n * 2 * 2);
  const idx = new Uint32Array((n - 1) * 6);
  for (let i = 0; i < n; i++) {
    const s = track.samples[i];
    const y = (useWireY ? s.wireY : s.pos.y) + yOff;
    const lx = s.pos.x + s.right.x * xLeft;
    const lz = s.pos.z + s.right.z * xLeft;
    const rx = s.pos.x + s.right.x * xRight;
    const rz = s.pos.z + s.right.z * xRight;
    const p = i * 6;
    pos[p] = lx;
    pos[p + 1] = y;
    pos[p + 2] = lz;
    pos[p + 3] = rx;
    pos[p + 4] = y;
    pos[p + 5] = rz;
    const u = i * 4;
    uv[u] = 0;
    uv[u + 1] = s.s * uvVScale;
    uv[u + 2] = 1;
    uv[u + 3] = s.s * uvVScale;
    if (i < n - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      const q = i * 6;
      idx[q] = a;
      idx[q + 1] = c;
      idx[q + 2] = b;
      idx[q + 3] = b;
      idx[q + 4] = c;
      idx[q + 5] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Builds all inter-route connecting tracks, catenary branches, moving switch blades & glowing 3D direction lanterns */
function buildSwitchConnectors(
  root: THREE.Group,
  chunks: ChunkGrid,
  links: TrackSwitchLink[],
  tex: TextureLibrary,
  extraTextures: THREE.Texture[],
  wetRoadMats: THREE.MeshStandardMaterial[],
  dynamicRoots: THREE.Object3D[]
): SwitchVisual[] {
  const visuals: SwitchVisual[] = [];
  if (links.length === 0) return visuals;

  const cobbleBedMat = new THREE.MeshStandardMaterial({
    map: tex.cobble.map,
    bumpMap: tex.cobble.bumpMap,
    bumpScale: 0.04,
    roughness: 0.86,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: 1,
  });
  wetRoadMats.push(cobbleBedMat);
  const forestBedMat = new THREE.MeshStandardMaterial({
    map: tex.grass.map,
    color: '#5a6342',
    roughness: 0.96,
    polygonOffset: true,
    polygonOffsetFactor: 1,
  });
  const railMat = new THREE.MeshStandardMaterial({
    color: '#a9b0b6',
    metalness: 0.86,
    roughness: 0.28,
  });
  const grooveMat = new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.92 });
  const plateMat = new THREE.MeshStandardMaterial({
    color: '#2c3034',
    map: tex.rustMetal,
    roughness: 0.72,
    metalness: 0.74,
  });
  const bladeMat = new THREE.MeshStandardMaterial({
    color: '#d8dfe6',
    metalness: 0.9,
    roughness: 0.22,
  });
  const sleeperMat = new THREE.MeshStandardMaterial({
    map: tex.sleeperWood,
    color: '#634f3a',
    roughness: 0.94,
  });
  const boxYellowMat = new THREE.MeshStandardMaterial({
    color: '#d99e26',
    roughness: 0.55,
    metalness: 0.25,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: '#2a2d30',
    roughness: 0.78,
    metalness: 0.65,
  });
  const swWireLineMat = new THREE.LineBasicMaterial({ color: '#1c1e20' });
  const halfG = TRACK_GAUGE * 0.5;
  const sleeperGeo = new THREE.BoxGeometry(2.15, 0.06, 0.22);
  const sleeperMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const link of links) {
    const tr = link.track;
    const midSmp = tr.sample(tr.totalLength * 0.5);
    const bedMat = link.def.isForest ? forestBedMat : cobbleBedMat;

    // 1. Roadbed, flange grooves & twin gleaming steel rails
    const bed = new THREE.Mesh(makeOpenTrackRibbon(tr, -2.35, 2.35, -0.022, 0.28), bedMat);
    bed.receiveShadow = true;
    root.add(bed);
    for (const sx of [-1, 1]) {
      const cx = sx * halfG;
      const groove = new THREE.Mesh(makeOpenTrackRibbon(tr, cx - 0.065, cx + 0.065, 0.016, 0.5), grooveMat);
      const rail = new THREE.Mesh(makeOpenTrackRibbon(tr, cx - 0.032, cx + 0.032, 0.044, 0.6), railMat);
      root.add(groove, rail);
    }

    // Wooden sleepers for forest/transitional connectors
    if (link.def.isForest) {
      for (let s = 3.0; s < tr.totalLength - 3.0; s += 0.95) {
        const smp = tr.sample(s);
        if (smp.basePos.x > -582) continue;
        dummy.position.set(smp.pos.x, smp.pos.y + 0.012, smp.pos.z);
        const m4 = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
        dummy.quaternion.setFromRotationMatrix(m4);
        dummy.updateMatrix();
        sleeperMatrices.push(dummy.matrix.clone());
      }
    }

    // 2. Polygonal straight tensioned contact wire & intermediate catenary poles (skipping 20m near parent junctions)
    const swWirePts: THREE.Vector3[] = [];
    const swKeySs: number[] = [0];
    for (let sp = 24; sp < tr.totalLength - 24; sp += 30) swKeySs.push(sp);
    swKeySs.push(tr.totalLength);
    const pushSwSpan = (a: number, b: number, depth: number) => {
      if (b - a > 8.5 && depth < 4) {
        const s0 = tr.sample(a);
        const s1 = tr.sample(b);
        const sm = tr.sample((a + b) * 0.5);
        const lat = Math.hypot(sm.pos.x - (s0.pos.x + s1.pos.x) * 0.5, sm.pos.z - (s0.pos.z + s1.pos.z) * 0.5);
        const vrt = Math.abs(sm.wireY - (s0.wireY + s1.wireY) * 0.5);
        if (lat > 0.26 || vrt > 0.08) {
          pushSwSpan(a, (a + b) * 0.5, depth + 1);
          pushSwSpan((a + b) * 0.5, b, depth + 1);
          return;
        }
      }
      const sa = tr.sample(a);
      swWirePts.push(new THREE.Vector3(sa.pos.x, sa.wireY, sa.pos.z));
    };
    for (let ki = 0; ki < swKeySs.length - 1; ki++) pushSwSpan(swKeySs[ki], swKeySs[ki + 1], 0);
    const swEnd = tr.sample(tr.totalLength);
    swWirePts.push(new THREE.Vector3(swEnd.pos.x, swEnd.wireY, swEnd.pos.z));
    root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(swWirePts), swWireLineMat));
    for (let s = 24; s < tr.totalLength - 24; s += 30) {
      const smp = tr.sample(s);
      const pg = new THREE.Group();
      pg.position.set(smp.pos.x, smp.pos.y, smp.pos.z);
      const m4 = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
      pg.quaternion.setFromRotationMatrix(m4);
      const side = link.turnSide;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 6.2, 6), postMat);
      pole.position.set(side * 3.1, 3.1, 0);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.07, 0.07), postMat);
      arm.position.set(side * 1.55, smp.wireY - smp.pos.y + 0.2, 0);
      const dropper = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 5), postMat);
      dropper.position.set(0, smp.wireY - smp.pos.y + 0.1, 0);
      pg.add(pole, arm, dropper);
      chunks.addAt(smp.pos.x, smp.pos.z, pg);
    }

    // 3. Diverging switch assembly at fromS (tie-plate, animated blade tongues, point motor & glowing 3D indicator!)
    const s0 = tr.sample(0);
    const swGroup = new THREE.Group();
    swGroup.position.set(s0.pos.x, s0.pos.y, s0.pos.z);
    const m0 = new THREE.Matrix4().makeBasis(s0.right, WORLD_UP, s0.forward.clone().negate());
    swGroup.quaternion.setFromRotationMatrix(m0);
    swGroup.userData.noMerge = true;

    // Steel turnout tie-plate pad beneath blades
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.036, 4.4), plateMat);
    pad.position.set(0, 0.02, -1.6);
    swGroup.add(pad);
    // Yellow/black threshold toe bar marking the exact point of divergence
    const toeBar = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.045, 0.18), boxYellowMat);
    toeBar.position.set(0, 0.024, 0.55);
    swGroup.add(toeBar);
    // Overhead wire frog plate
    const frog = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.68), boxYellowMat);
    frog.position.set(0, s0.wireY - s0.pos.y + 0.04, -0.4);
    swGroup.add(frog);

    // Movable steel switch blade tongues (остряки) hinged at z = -3.6, toe swinging at z = -0.2
    const makeBlade = (x: number) => {
      const piv = new THREE.Group();
      piv.position.set(x, 0.062, -3.55);
      piv.userData.noMerge = true;
      const geo = new THREE.BoxGeometry(0.052, 0.046, 3.35);
      geo.translate(0, 0, 1.675);
      const mesh = new THREE.Mesh(geo, bladeMat);
      mesh.userData.noMerge = true;
      piv.add(mesh);
      swGroup.add(piv);
      return piv;
    };
    const bladeLeft = makeBlade(-halfG + 0.06);
    const bladeRight = makeBlade(halfG - 0.06);

    // Electric switch point motor box (электропривод) & tie rod on the outside
    const boxSide = 1; // right side (driver's viewing side!)
    const motor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.72), boxYellowMat);
    motor.position.set(boxSide * 1.48, 0.14, -0.2);
    const motorLid = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.05, 0.76), postMat);
    motorLid.position.set(boxSide * 1.48, 0.29, -0.2);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.35, 6), bladeMat);
    rod.rotation.z = Math.PI * 0.5;
    rod.position.set(boxSide * 0.72, 0.065, -0.2);
    swGroup.add(motor, motorLid, rod);

    // Illuminated 3D switch-direction signal lantern (стрелочный указатель) facing approaching tram (+Z)
    const indX = 2.85;
    const indZ = 1.6;
    const indPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.65, 7), postMat);
    indPost.position.set(indX, 1.825, indZ);
    const indHousing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.34), postMat);
    indHousing.position.set(indX, 3.45, indZ);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.08, 0.26), postMat);
    hood.position.set(indX, 3.81, indZ + 0.18);
    swGroup.add(indPost, indHousing, hood);

    const straightMat = new THREE.MeshBasicMaterial({ color: '#e6fff2' });
    const divertMat = new THREE.MeshBasicMaterial({ color: '#3b2408' });
    // Vertical bar `|` = continue straight on main route
    const barS = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.48), straightMat);
    barS.position.set(indX, 3.45, indZ + 0.18);
    barS.userData.noMerge = true;
    // Angled bar `/` or `\` = diverge onto branch toward turnSide!
    const barD = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.48), divertMat);
    barD.position.set(indX + link.turnSide * 0.02, 3.45, indZ + 0.185);
    barD.rotation.z = link.turnSide * -0.58;
    barD.userData.noMerge = true;
    swGroup.add(barS, barD);

    // Crisp destination route number plate right under the lantern (e.g. "↱ №12")
    const toSpec = ROUTE_SPECS[link.def.toRoute];
    const arrow = link.turnSide > 0 ? '↱' : '↰';
    const plateTex = makeSignTexture(
      `${arrow} №${toSpec.number}`,
      'СТРЕЛКА [Y]',
      '#151a1f',
      '#ffd166',
      '#d99e26',
      192,
      84
    );
    extraTextures.push(plateTex);
    const signPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.84, 0.36),
      new THREE.MeshBasicMaterial({ map: plateTex })
    );
    signPlate.position.set(indX, 2.86, indZ + 0.12);
    swGroup.add(signPlate);

    root.add(swGroup);
    dynamicRoots.push(swGroup);
    visuals.push({ link, bladeLeft, bladeRight, straightMat, divertMat });

    // 4. Converging merge frog plate at toS
    const sEnd = tr.sample(tr.totalLength);
    const endPad = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.036, 3.4), plateMat);
    endPad.position.set(sEnd.pos.x, sEnd.pos.y + 0.02, sEnd.pos.z);
    const mEnd = new THREE.Matrix4().makeBasis(sEnd.right, WORLD_UP, sEnd.forward.clone().negate());
    endPad.quaternion.setFromRotationMatrix(mEnd);
    chunks.addAt(sEnd.pos.x, sEnd.pos.z, endPad);
    void midSmp;
  }

  if (sleeperMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperMatrices.length);
    for (let i = 0; i < sleeperMatrices.length; i++) inst.setMatrixAt(i, sleeperMatrices[i]);
    inst.receiveShadow = true;
    root.add(inst);
  }
  return visuals;
}

/**
 * Builds crisp 3D physical tramway switches (остряки, станина, скользящие подушки,
 * электропривод, воздушная стрелка КС и светящийся 2/3-путный указатель маршрутов)
 * at every diverging port of the unified TramNetwork!
 */
function buildNetworkSwitches(
  root: THREE.Group,
  chunks: ChunkGrid,
  network: TramNetwork,
  tex: TextureLibrary,
  extraTextures: THREE.Texture[],
  dynamicRoots: THREE.Object3D[]
): SwitchVisual[] {
  const visuals: SwitchVisual[] = [];
  const plateMat = new THREE.MeshStandardMaterial({
    color: '#2c3035',
    map: tex.rustMetal,
    roughness: 0.72,
    metalness: 0.74,
  });
  const chairMat = new THREE.MeshStandardMaterial({
    color: '#464d54',
    roughness: 0.62,
    metalness: 0.78,
  });
  const bladeMat = new THREE.MeshStandardMaterial({
    color: '#dde4ea',
    metalness: 0.92,
    roughness: 0.2,
  });
  const boxYellowMat = new THREE.MeshStandardMaterial({
    color: '#e0a224',
    roughness: 0.5,
    metalness: 0.28,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: '#1b1f24',
    roughness: 0.68,
    metalness: 0.62,
  });
  const hg = TRACK_GAUGE * 0.5;

  const makeArrowTex = (glyph: string) => {
    const t = makeSignTexture(glyph, '', '#0e1418', '#ffffff', '#0e1418', 128, 128);
    extraTextures.push(t);
    return t;
  };
  const texUp = makeArrowTex('↑');
  const texLeft = makeArrowTex('↰');
  const texRight = makeArrowTex('↱');
  const chevTex = makeSignTexture('▼', '', 'rgba(0,0,0,0)', '#f0be4a', 'rgba(0,0,0,0)', 128, 128);
  extraTextures.push(chevTex);

  for (const sw of network.switches) {
    const port = network.ports.get(sw.portId);
    if (!port) continue;
    const fwd = new THREE.Vector3(port.fx, 0, port.fz).normalize();
    const right = new THREE.Vector3(-port.fz, 0, port.fx).normalize();
    const basis = new THREE.Matrix4().makeBasis(right, WORLD_UP, fwd.clone().negate());

    // Static riveted steel switch-bed plate, sliding chair plates & painted approach chevron
    const staticG = new THREE.Group();
    staticG.position.set(port.x, 0, port.z);
    staticG.quaternion.setFromRotationMatrix(basis);

    const bed = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.036, 4.4), plateMat);
    bed.position.set(0, 0.008, -2.1);
    staticG.add(bed);
    for (let k = 0; k < 5; k++) {
      const chair = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.022, 0.2), chairMat);
      chair.position.set(0, 0.022, -0.45 - k * 0.88);
      staticG.add(chair);
    }
    // Electric point-motor housing (электропривод) tucked neatly on right edge of switch toe
    const motorBox = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 0.78), boxYellowMat);
    motorBox.position.set(1.48, 0.12, -0.55);
    staticG.add(motorBox);
    const motorLid = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.04, 0.82), darkMetalMat);
    motorLid.position.set(1.48, 0.25, -0.55);
    staticG.add(motorLid);
    const tieRod = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.038, 0.075), chairMat);
    tieRod.position.set(0.35, 0.028, -0.45);
    staticG.add(tieRod);

    // Overhead wire frog diamond pan at WIRE_BASE_HEIGHT
    const frogPan = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 1.35), darkMetalMat);
    frogPan.position.set(0, WIRE_BASE_HEIGHT + 0.03, -0.6);
    staticG.add(frogPan);

    // Subtle yellow painted warning bar ahead of the switch toe (+Z = approach side)
    const warnBar = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.22),
      new THREE.MeshBasicMaterial({ color: '#e6b23a', transparent: true, opacity: 0.72, depthWrite: false })
    );
    warnBar.rotation.x = -Math.PI * 0.5;
    warnBar.position.set(0, 0.008, 1.45);
    staticG.add(warnBar);
    chunks.addAt(port.x, port.z, staticG);

    // Dynamic animated group: tapered switch blades (остряки) + glowing 3D direction lantern & route strip
    const swGroup = new THREE.Group();
    swGroup.position.set(port.x, 0, port.z);
    swGroup.quaternion.setFromRotationMatrix(basis);

    const makeBlade = (xSign: -1 | 1) => {
      const piv = new THREE.Group();
      // Hinge (корень остряка) at z = -0.15; tapered blade points forward toward -Z!
      piv.position.set(xSign * (hg - 0.07), 0.036, -0.15);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.044, 3.85), bladeMat);
      blade.position.set(0, 0, -1.92);
      piv.add(blade);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.036, 0.65), bladeMat);
      tip.position.set(xSign * 0.014, 0, -3.95);
      piv.add(tip);
      return piv;
    };
    const bladeLeft = makeBlade(-1);
    const bladeRight = makeBlade(1);
    swGroup.add(bladeLeft, bladeRight);

    // Post + multi-aspect overhead/curbside direction lantern mounted cleanly to the right (x = +2.45 m)
    const indX = 2.42;
    const indZ = 0.25;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.064, 4.15, 7), darkMetalMat);
    post.position.set(indX, 2.08, indZ);
    swGroup.add(post);

    const hasLeft = sw.branches.some((b) => b.turnSide === -1);
    const hasStraight = sw.branches.some((b) => b.turnSide === 0);
    const hasRight = sw.branches.some((b) => b.turnSide === 1);
    const lampBoxW = 0.96;
    const lampBox = new THREE.Mesh(new THREE.BoxGeometry(lampBoxW, 0.44, 0.2), darkMetalMat);
    lampBox.position.set(indX, 3.65, indZ);
    swGroup.add(lampBox);

    const leftMat = new THREE.MeshBasicMaterial({ map: texLeft, color: '#262014' });
    const straightMat = new THREE.MeshBasicMaterial({ map: texUp, color: '#e6fff2' });
    const rightMat = new THREE.MeshBasicMaterial({ map: texRight, color: '#262014' });
    const lGeo = new THREE.PlaneGeometry(0.28, 0.28);
    if (hasLeft) {
      const m = new THREE.Mesh(lGeo, leftMat);
      m.position.set(indX - 0.3, 3.65, indZ + 0.11);
      swGroup.add(m);
    }
    if (hasStraight) {
      const m = new THREE.Mesh(lGeo, straightMat);
      m.position.set(indX, 3.65, indZ + 0.11);
      swGroup.add(m);
    }
    if (hasRight) {
      const m = new THREE.Mesh(lGeo, rightMat);
      m.position.set(indX + 0.3, 3.65, indZ + 0.11);
      swGroup.add(m);
    }

    // Crisp swappable route-number plate directly beneath lantern showing active branch routes!
    const branchPlates: THREE.Object3D[] = sw.branches.map((br) => {
      const nums = br.routes.map((r) => ROUTE_SPECS[r].number).join(' · ');
      const arrow = br.turnSide === 0 ? '↑' : br.turnSide < 0 ? '↰' : '↱';
      const pTex = makeSignTexture(
        `${arrow} №${nums}`,
        br.label.slice(0, 20),
        '#11181e',
        br.turnSide === 0 ? '#a8ffd0' : '#ffd066',
        br.turnSide === 0 ? '#2e8c62' : '#d99e26',
        256,
        92
      );
      extraTextures.push(pTex);
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(1.18, 0.42),
        new THREE.MeshBasicMaterial({ map: pTex })
      );
      plate.position.set(indX, 3.16, indZ + 0.11);
      swGroup.add(plate);
      return plate;
    });

    root.add(swGroup);
    dynamicRoots.push(swGroup);
    visuals.push({
      netSwitch: sw,
      bladeLeft,
      bladeRight,
      straightMat,
      divertMat: rightMat,
      leftMat,
      rightMat,
      branchPlates,
    });
  }

  // Also add sleek cast-steel merge frog plates at every converging port (incoming.length >= 2)
  for (const port of network.ports.values()) {
    if (port.incoming.length < 2) continue;
    const fwd = new THREE.Vector3(port.fx, 0, port.fz).normalize();
    const right = new THREE.Vector3(-port.fz, 0, port.fx).normalize();
    const basis = new THREE.Matrix4().makeBasis(right, WORLD_UP, fwd.clone().negate());
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.032, 3.6), plateMat);
    pad.position.set(port.x - fwd.x * 1.6, 0.006, port.z - fwd.z * 1.6);
    pad.quaternion.setFromRotationMatrix(basis);
    chunks.addAt(port.x, port.z, pad);
  }

  return visuals;
}

/** Builds the ONE unified shared 3D city of Karnapur containing ALL 6 routes progressively with spatial chunking & batching */
export async function buildSharedWorldAsync(
  bundles: Map<RouteId, RouteTrackBundle>,
  tex: TextureLibrary,
  onProgress?: (progress: number, label: string) => void,
  switchLinks: TrackSwitchLink[] = [],
  network?: TramNetwork
): Promise<WorldHandles> {
  const root = new THREE.Group();
  const chunks = new ChunkGrid(240);
  root.add(chunks.parent);
  const rng = mulberry32(412171822);
  const extraTextures: THREE.Texture[] = [];
  const waterMeshes: THREE.Mesh[] = [];
  const wetRoadMats: THREE.MeshStandardMaterial[] = [];
  const routeList = ROUTE_ORDER.map((id) => bundles.get(id)!).filter(Boolean);
  onProgress?.(0.05, 'Подготавливаем рельеф и реки Карнапура…');

  // Shared emissive facade materials (warm window glow ramps up smoothly in dusk!)
  const facadeMats = tex.facades.map(
    (f) =>
      new THREE.MeshStandardMaterial({
        map: f.map,
        emissiveMap: f.emissiveMap,
        emissive: new THREE.Color('#ffbe66'),
        emissiveIntensity: 0.05,
        bumpMap: f.bumpMap,
        bumpScale: 0.05,
        roughness: 0.88,
      })
  );
  // Keep strictly the textured building facade materials for procedural blocks (facadeMats also tracks window-glow mats)
  const cityFacadeMats = [...facadeMats];
  const warehouseMat = new THREE.MeshStandardMaterial({
    map: tex.warehouseFacade.map,
    roughness: 0.88,
    metalness: 0.35,
  });
  const lampBulbMat = new THREE.MeshBasicMaterial({ color: '#ffcf73' });

  // 1. Ground plane (carefully cut open under Karna River & Sagar Canal!)
  const groundMat = new THREE.MeshStandardMaterial({
    map: tex.ground,
    roughness: 0.96,
  });
  const addGroundPatch = (w: number, d: number, x: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), groundMat);
    m.rotation.x = -Math.PI * 0.5;
    m.position.set(x, -0.22, z);
    m.receiveShadow = true;
    root.add(m);
  };
  // 4 seamless ground patches leaving crisp cutouts under Karna River & Sagar Canal!
  const { riverHalfWidth } = MAIN_BRIDGE;
  const { canalStartX, centerZ: cZ, canalHalfWidth: cHW } = CANAL_BRIDGE;
  const cZ0 = cZ - cHW;
  const cZ1 = cZ + cHW;
  const hw = WORLD_LANDMARKS.worldHalfW;
  const hd = WORLD_LANDMARKS.worldHalfD;
  addGroundPatch(hw - riverHalfWidth, hd * 2, -(hw + riverHalfWidth) * 0.5, 0);
  addGroundPatch(canalStartX - riverHalfWidth, hd * 2, (canalStartX + riverHalfWidth) * 0.5, 0);
  addGroundPatch(hw - canalStartX, cZ0 + hd, (hw + canalStartX) * 0.5, (-hd + cZ0) * 0.5);
  addGroundPatch(hw - canalStartX, hd - cZ1, (hw + canalStartX) * 0.5, (cZ1 + hd) * 0.5);

  // 2. Roadbed ribbons (asphalt, cobble, grass/maidan, viaduct)
  const makeRoadMat = (
    surf: 'asphalt' | 'cobble' | 'grass',
    rough: number
  ): THREE.MeshStandardMaterial => {
    const set = tex[surf];
    const params: THREE.MeshStandardMaterialParameters = {
      map: set.map,
      bumpScale: surf === 'cobble' ? 0.06 : 0.035,
      roughness: rough,
      metalness: surf === 'grass' ? 0.0 : 0.08,
    };
    if (set.bumpMap) params.bumpMap = set.bumpMap;
    if (set.roughnessMap) params.roughnessMap = set.roughnessMap;
    const m = new THREE.MeshStandardMaterial(params);
    if (surf !== 'grass') wetRoadMats.push(m);
    return m;
  };
  const asphaltMat = makeRoadMat('asphalt', 0.86);
  const cobbleMat = makeRoadMat('cobble', 0.82);
  const grassBedMat = makeRoadMat('grass', 0.96);
  const ballastMat = new THREE.MeshStandardMaterial({
    map: tex.asphalt.map,
    color: '#7a7062',
    roughness: 0.97,
    metalness: 0.0,
  });
  const swMat = new THREE.MeshStandardMaterial({ map: tex.sidewalk, roughness: 0.9 });
  const curbMat = new THREE.MeshStandardMaterial({ color: '#5d5548', roughness: 0.92 });
  const masonryMat = new THREE.MeshStandardMaterial({ map: tex.masonry, roughness: 0.92 });
  const weedMat = new THREE.MeshStandardMaterial({
    map: tex.weedTuft,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.92,
  });
  const weedGeo = new THREE.PlaneGeometry(0.65, 0.42);
  weedGeo.translate(0, 0.2, 0);
  const weedMats: THREE.Matrix4[] = [];
  const puddleMats: THREE.Matrix4[] = [];
  const stopEdgeInfo = new Map<string, { isLoop: boolean; isSpine: boolean; isSingle: boolean; allowCars: boolean }>();
  if (network) {
    for (const e of network.edgeList) {
      for (const st of e.stops) {
        stopEdgeInfo.set(st.id, {
          isLoop: e.isLoop,
          isSpine: e.isSpine,
          isSingle: e.isSingleTrack,
          allowCars: e.allowCars,
        });
      }
    }
  }
  const allStopWorldPts: { x: number; z: number }[] = [];
  const seenStopIds = new Set<string>();
  for (const b of routeList) {
    for (const st of b.spec.stops) {
      if (seenStopIds.has(st.id)) continue;
      seenStopIds.add(st.id);
      const p = b.mainTrack.sample(st.s ?? 0).basePos;
      allStopWorldPts.push({ x: p.x, z: p.z });
    }
  }
  const isNearAnyStop = (x: number, z: number, r = 10.5): boolean =>
    allStopWorldPts.some((p) => Math.hypot(x - p.x, z - p.z) < r);

  const bollardMats: THREE.Matrix4[] = [];
  const binMats: THREE.Matrix4[] = [];
  const limitTexCache = new Map<number, THREE.CanvasTexture>();
  const limitMatCache = new Map<number, THREE.MeshStandardMaterial>();
  const postMat = new THREE.MeshStandardMaterial({ color: '#3b332b', roughness: 0.9, metalness: 0.55 });
  const dummy = new THREE.Object3D();

  // Build roadbeds, aged rails, sidewalks, viaduct/embankment walls, clutter & catenary ONCE per physical network edge!
  const pedestrianSpans: SidewalkWalkSpan[] = [];
  const pedStaticSpots: StaticPedestrianSpot[] = [];

  const trackItems = network
    ? network.edgeList
        .filter((e) => !e.isSharedReverseTrack)
        .map((e) => ({
          id: e.id,
          label: e.label,
          mainTrack: e.spline,
          oncomingTrack: null as TrackSpline | null,
          isSingle: e.isSingleTrack,
          isSpine: e.isSpine,
          isTurnout: e.isTurnout,
          isLoop: e.isLoop,
          isTemple: Boolean(e.isTemple),
          isTempleApproach: Boolean(e.isTempleApproach),
          isDogbone: e.isSpine,
          isOpen: true,
          isRoughLine: e.id === 'cor_ne' || e.id === 'riv_ne_s',
        }))
    : routeList.map((b) => ({
        id: b.spec.id,
        label: `маршрут №${b.spec.number}`,
        mainTrack: b.mainTrack,
        oncomingTrack: b.oncomingTrack,
        isSingle: Boolean(b.spec.isSingleTrack),
        isSpine: Boolean(b.spec.isDogbone),
        isTurnout: false,
        isLoop: false,
        isTemple: b.spec.id === 'route14',
        isTempleApproach: false,
        isDogbone: Boolean(b.spec.isDogbone),
        isOpen: false,
        isRoughLine: b.spec.id === 'route18',
      }));

  // 4 paved junction intersection plazas + forest-branch turnout apron (ZERO duplicate-ribbon z-fighting!)
  if (network) {
    const plazaHubMat = new THREE.MeshStandardMaterial({
      map: tex.cobble.map,
      bumpMap: tex.cobble.bumpMap,
      bumpScale: 0.035,
      color: '#8f887b',
      roughness: 0.88,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    wetRoadMats.push(plazaHubMat);
    // Paved cobblestone turnout apron where Route 14 (t_temple_entry/exit) splits from & crosses Route 1 (cor_nw)
    const templeJuncGeo = new THREE.PlaneGeometry(34, 136);
    const tjUv = templeJuncGeo.attributes.uv;
    for (let ui = 0; ui < tjUv.count; ui++) {
      tjUv.setXY(ui, tjUv.getX(ui) * (34 / 6), tjUv.getY(ui) * (136 / 6));
    }
    const templeJuncSlab = new THREE.Mesh(templeJuncGeo, plazaHubMat);
    templeJuncSlab.rotation.x = -Math.PI * 0.5;
    templeJuncSlab.position.set(-448, -0.078, -1024);
    templeJuncSlab.receiveShadow = true;
    root.add(templeJuncSlab);
    // Cast-steel crossing frog plates at the entry turnout, exit diamond crossing & stem Y-fork
    const jFrogMat = new THREE.MeshStandardMaterial({ color: '#45433f', roughness: 0.72, metalness: 0.65 });
    for (const [fx, fz, rot] of [[-437.85, -985.56, 0], [-442.05, -1005.02, 0.38], [-440.0, -1083.5, 0]] as [number, number, number][]) {
      const fp = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.02, 3.6), jFrogMat);
      fp.position.set(fx, -0.055, fz);
      fp.rotation.y = rot;
      root.add(fp);
    }

    const zebraMat = new THREE.MeshBasicMaterial({ color: '#d8d2c2', transparent: true, opacity: 0.42 });
    for (const h of network.hubs) {
      const sz = h.halfSize * 2 + 2;
      const slab = new THREE.Mesh(new THREE.PlaneGeometry(sz, sz), plazaHubMat);
      slab.rotation.x = -Math.PI * 0.5;
      slab.position.set(h.x, -0.074, h.z);
      slab.receiveShadow = true;
      root.add(slab);
      // Crisp crosswalk zebra dashes along the 4 hub entrance edges
      for (const side of [-1, 1]) {
        for (let k = -3; k <= 3; k++) {
          const zH = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.55), zebraMat);
          zH.rotation.x = -Math.PI * 0.5;
          zH.position.set(h.x + side * (h.halfSize - 2.4), -0.062, h.z + k * 1.45);
          root.add(zH);
          const zV = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 1.9), zebraMat);
          zV.rotation.x = -Math.PI * 0.5;
          zV.position.set(h.x + k * 1.45, -0.062, h.z + side * (h.halfSize - 2.4));
          root.add(zV);
        }
      }
    }
    // Paved Y-switch apron just west of Площадь Ратуши (W2_W_out / W2_W_in forest split)
    const fApron = new THREE.Mesh(new THREE.PlaneGeometry(50, 54), plazaHubMat);
    fApron.rotation.x = -Math.PI * 0.5;
    fApron.position.set(-1178, -0.075, 0);
    fApron.receiveShadow = true;
    root.add(fApron);
  }

  // Pre-collect coarse rail positions across all edges so poles never block adjacent tracks or turnouts
  const RAIL_CELL = 10;
  const railGrid = new Map<number, { x: number; z: number; eid: string }[]>();
  const addRailPt = (x: number, z: number, eid: string) => {
    const cx = Math.floor(x / RAIL_CELL);
    const cz = Math.floor(z / RAIL_CELL);
    const key = ((cx + 32768) << 16) | ((cz + 32768) & 0xffff);
    let bucket = railGrid.get(key);
    if (!bucket) {
      bucket = [];
      railGrid.set(key, bucket);
    }
    bucket.push({ x, z, eid });
  };
  if (network) {
    for (const e of network.edgeList) {
      if (e.isSharedReverseTrack) continue;
      const cnt = e.spline.count;
      for (let i = 0; i < cnt; i += 2) {
        const p = e.spline.samples[i].basePos;
        addRailPt(p.x, p.z, e.id);
      }
      if (cnt > 0) {
        const p = e.spline.samples[cnt - 1].basePos;
        addRailPt(p.x, p.z, e.id);
      }
    }
    for (const d of network.depots) {
      for (const ex of d.exits) {
        const cnt = ex.track.count;
        for (let i = 0; i < cnt; i += 2) {
          const p = ex.track.samples[i].basePos;
          addRailPt(p.x, p.z, ex.id);
        }
        if (cnt > 0) {
          const p = ex.track.samples[cnt - 1].basePos;
          addRailPt(p.x, p.z, ex.id);
        }
      }
    }
  }
  const isPoleClearOfOtherTracks = (px: number, pz: number, ownEid: string): boolean => {
    if (network?.isInsideHub(px, pz, 2.5)) return false;
    const isDepotOwn = ownEid.startsWith('depot_');
    if (!isDepotOwn && network?.isInsideDepot(px, pz, 2.5)) return false;
    // Keep depot-exit poles out of the main avenue / canal-corridor twin-track roadway envelope
    if (isDepotOwn && Math.abs(pz) < 11.2 && Math.abs(px) < 1100) return false;
    if (isDepotOwn && Math.abs(px - CANAL_BRIDGE.centerX) < 10.5 && pz < -80 && pz > -620) return false;
    const cx = Math.floor(px / RAIL_CELL);
    const cz = Math.floor(pz / RAIL_CELL);
    const ownMinD2 = 2.85 * 2.85;
    const otherMinD2 = 5.0 * 5.0;
    const depotPairMinD2 = 3.25 * 3.25;
    for (let dxC = -1; dxC <= 1; dxC++) {
      for (let dzC = -1; dzC <= 1; dzC++) {
        const bucket = railGrid.get(((cx + dxC + 32768) << 16) | ((cz + dzC + 32768) & 0xffff));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const rp = bucket[i];
          const dx = px - rp.x;
          const dz = pz - rp.z;
          const d2 = dx * dx + dz * dz;
          if (rp.eid === ownEid) {
            if (d2 < ownMinD2) return false;
          } else if (isDepotOwn && rp.eid.startsWith('depot_')) {
            if (d2 < depotPairMinD2) return false;
          } else if (d2 < otherMinD2) {
            return false;
          }
        }
      }
    }
    return true;
  };

  // Spatial-hashed roadway envelope across all non-turnout edges (prevents road-on-road & sidewalk-on-road overlaps
  // where two single edges share a two-way street or branch at a T-junction, e.g. cor_alley <-> cor_nw / riv_nw_n!)
  const ROAD_CELL = 16;
  interface RoadEnvSample {
    x: number;
    z: number;
    fx: number;
    fz: number;
    rx: number;
    rz: number;
    eid: string;
    halfL: number;
    halfR: number;
    isStreet: boolean;
  }
  const roadGrid = new Map<number, RoadEnvSample[]>();
  const addRoadEnv = (pt: RoadEnvSample) => {
    const cx = Math.floor(pt.x / ROAD_CELL);
    const cz = Math.floor(pt.z / ROAD_CELL);
    const key = ((cx + 32768) << 16) | ((cz + 32768) & 0xffff);
    let bucket = roadGrid.get(key);
    if (!bucket) {
      bucket = [];
      roadGrid.set(key, bucket);
    }
    bucket.push(pt);
  };
  if (network) {
    for (const e of network.edgeList) {
      if (e.isTurnout || e.isSharedReverseTrack || e.isTempleApproach) continue;
      const cnt = e.spline.count;
      const pushIdx = (i: number) => {
        const s = e.spline.samples[i];
        const isAlley = s.zone === 'alley';
        const isGrass = s.surface === 'grass';
        const isStreet = !e.isSingleTrack && !e.isLoop && !isGrass && !isAlley && s.surface !== 'bridge' && s.surface !== 'canal_bridge';
        const halfL = isAlley ? 3.85 : e.isSingleTrack ? 2.45 : e.isSpine ? MAIN_BRIDGE.trackHalfSep : e.isLoop ? 2.1 : isGrass ? 2.45 : 5.8;
        const halfR = isAlley ? 3.85 : (e.isSingleTrack || isGrass) ? 2.55 : e.isLoop ? 3.6 : e.isSpine ? 7.2 : 6.8;
        addRoadEnv({
          x: s.basePos.x,
          z: s.basePos.z,
          fx: s.forward.x,
          fz: s.forward.z,
          rx: s.right.x,
          rz: s.right.z,
          eid: e.id,
          halfL,
          halfR,
          isStreet,
        });
      };
      for (let i = 0; i < cnt; i += 2) pushIdx(i);
      if (cnt > 0) pushIdx(cnt - 1);
    }
  }

  /** Minimum Euclidean distance from (px, pz) to the centerline of any OTHER non-turnout street edge */
  const minDistToOtherStreet = (px: number, pz: number, ownEid: string, maxCheck = 16): number => {
    const cx = Math.floor(px / ROAD_CELL);
    const cz = Math.floor(pz / ROAD_CELL);
    let best2 = maxCheck * maxCheck;
    for (let dxC = -1; dxC <= 1; dxC++) {
      for (let dzC = -1; dzC <= 1; dzC++) {
        const bucket = roadGrid.get(((cx + dxC + 32768) << 16) | ((cz + dzC + 32768) & 0xffff));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const rp = bucket[i];
          if (rp.eid === ownEid || !rp.isStreet) continue;
          const dx = px - rp.x;
          const dz = pz - rp.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < best2) best2 = d2;
        }
      }
    }
    return Math.sqrt(best2);
  };

  /** True if (px, pz) lies inside the roadway/track envelope of any OTHER non-turnout edge */
  const isPointOnOtherRoad = (px: number, pz: number, ownEid: string, pad = 0.35): boolean => {
    const cx = Math.floor(px / ROAD_CELL);
    const cz = Math.floor(pz / ROAD_CELL);
    for (let dxC = -1; dxC <= 1; dxC++) {
      for (let dzC = -1; dzC <= 1; dzC++) {
        const bucket = roadGrid.get(((cx + dxC + 32768) << 16) | ((cz + dzC + 32768) & 0xffff));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const rp = bucket[i];
          if (rp.eid === ownEid) continue;
          const dx = px - rp.x;
          const dz = pz - rp.z;
          const along = dx * rp.fx + dz * rp.fz;
          if (Math.abs(along) > 2.4) continue;
          const lat = dx * rp.rx + dz * rp.rz;
          if (lat >= -rp.halfL - pad && lat <= rp.halfR + pad) return true;
        }
      }
    }
    return false;
  };

  /** True if any point across a lateral sidewalk strip [latA, latB] intrudes onto another edge's roadway */
  const isSidewalkStripBlocked = (s: TrackSample, latA: number, latB: number, ownEid: string, pad = 0.4): boolean => {
    const steps = 4;
    for (let k = 0; k <= steps; k++) {
      const lat = latA + ((latB - latA) * k) / steps;
      const px = s.basePos.x + s.right.x * lat;
      const pz = s.basePos.z + s.right.z * lat;
      if (isPointOnOtherRoad(px, pz, ownEid, pad)) return true;
    }
    return false;
  };

  for (let rIdx = 0; rIdx < trackItems.length; rIdx++) {
    const item = trackItems[rIdx];
    const { mainTrack, oncomingTrack, isSingle, isSpine, isTurnout, isLoop, isTempleApproach, isOpen, isRoughLine } = item;
    if (rIdx % 5 === 0) {
      onProgress?.(
        0.08 + (rIdx / trackItems.length) * 0.38,
        `Прокладываем общие пути: ${item.label}…`
      );
    }

    // Short hub turnout/crossing curves draw ONLY rails + overhead wire (plaza slab sits cleanly beneath!)
    if (isTurnout || isTempleApproach) {
      if (isTempleApproach) {
        // Ballast bed along the full greenbelt approach (z < -955) so t_temple_exit never exposes bare brown dirt
        const approachBed = buildRibbonGeometry(
          mainTrack.samples,
          () => -2.35,
          () => 2.35,
          -0.084,
          1.4,
          6.0,
          2,
          false,
          (s) => s.basePos.z < -955,
          false,
          isOpen
        );
        const bedMesh = new THREE.Mesh(approachBed, ballastMat);
        bedMesh.receiveShadow = true;
        root.add(bedMesh);

        // Slice away t_temple_entry's identical overlap with cor_nw (z > -982) so rails/sleepers/wires never Z-fight,
        // and stitch the wire strictly onto cor_nw's exact polygonal contact wire at the turnout!
        let appTrack = mainTrack;
        const corNwEdge = item.id === 't_temple_entry' ? network?.edgeList.find((e) => e.id === 'cor_nw') : undefined;
        if (corNwEdge) {
          const splitIdx = Math.max(0, mainTrack.samples.findIndex((sm) => sm.basePos.z <= -982));
          if (splitIdx > 2 && splitIdx < mainTrack.count - 2) {
            const sOff = mainTrack.samples[splitIdx].s;
            const sliced = mainTrack.samples.slice(splitIdx).map((sm) => ({ ...sm, s: sm.s - sOff }));
            const subLen = sliced[sliced.length - 1].s;
            const splitWirePt = corNwEdge.spline.sampleWire(sOff, new THREE.Vector3());
            const subSs: number[] = [0];
            const subPts: THREE.Vector3[] = [splitWirePt.clone()];
            for (let k = 0; k < mainTrack.wireAnchorSs.length; k++) {
              const gs = mainTrack.wireAnchorSs[k];
              if (gs > sOff + 0.05 && gs < sOff + subLen - 0.05) {
                subSs.push(gs - sOff);
                subPts.push(mainTrack.wireAnchorPts[k].clone());
              }
            }
            subSs.push(subLen);
            subPts.push(mainTrack.sampleWire(sOff + subLen, new THREE.Vector3()));
            appTrack = new TrackSpline([], ROUTE_SPECS.route14, {
              precomputed: { samples: sliced, totalLength: subLen, step: mainTrack.step, isOpen: true, wireAnchorSs: subSs, wireAnchorPts: subPts },
            });
            // t_temple_entry.wireAnchorPts is already synced with cor_nw inside buildSharedTramNetwork()
          }
        }
        buildAgedRails(root, appTrack, tex, rng, 1, true);
        buildCatenary(root, appTrack, tex, rng, 0, lampBulbMat, false, () => true, false, true);
        continue;
      }
      const turnoutNoMsg = item.id === 't_NW_N_to_NW_E';
      buildAgedRails(root, mainTrack, tex, rng, 1, true);
      buildCatenary(root, mainTrack, tex, rng, 0, lampBulbMat, false, () => true, false, turnoutNoMsg);
      continue;
    }

  const isSecondaryBranch = item.id === 'cor_alley';
  const leftEdge = (s: TrackSample): number => {
    if (s.zone === 'alley') return -3.85;
    if (isSingle) return -2.45;
    if (isSpine) return -MAIN_BRIDGE.trackHalfSep; // meets twin rail cleanly at z = 0 with ZERO overlap!
    if (isLoop) return -2.1;
    if (s.surface === 'grass') return -2.45;
    if (!network) return -11.6;
    // Where two non-spine edges run alongside each other or fork (e.g. cor_alley <-> cor_nw / riv_nw_n),
    // trim the left roadway edge cleanly to the exact Voronoi midline so the two decks never pile on top of each other!
    const dCenter = minDistToOtherStreet(s.basePos.x, s.basePos.z, item.id, 13.5);
    if (dCenter >= 13.0) return -5.8;
    let lo = MAIN_BRIDGE.trackHalfSep;
    let hi = 5.8;
    for (let it = 0; it < 6; it++) {
      const mid = (lo + hi) * 0.5;
      const px = s.basePos.x - s.right.x * mid;
      const pz = s.basePos.z - s.right.z * mid;
      const dOther = minDistToOtherStreet(px, pz, item.id, 9.0);
      if (dOther >= mid) lo = mid;
      else hi = mid;
    }
    // Secondary branch tucks 0.16 m underneath the primary street edge (3 mm lower yOff) to prevent 1-pixel seams with zero Z-fighting
    return -(isSecondaryBranch ? Math.min(5.8, lo + 0.26) : lo);
  };
  const rightEdge = (s: TrackSample): number => {
    if (s.zone === 'alley') return 3.85;
    if (isSingle || s.surface === 'grass') return 2.55;
    if (isLoop) return 3.6;
    return isSpine ? 7.2 : network ? 6.8 : 7.6;
  };

  const notInHub = (s: TrackSample): boolean => !network || !network.isInsideHub(s.basePos.x, s.basePos.z, -2.5);
  const addSurfaceRibbon = (
    mat: THREE.Material,
    yOff: number,
    uvU: number,
    uvV: number,
    pred: (s: TrackSample) => boolean,
    customLeft?: (s: TrackSample) => number,
    customRight?: (s: TrackSample) => number
  ) => {
    const geo = buildRibbonGeometry(
      mainTrack.samples,
      customLeft ?? leftEdge,
      customRight ?? rightEdge,
      yOff,
      uvU,
      uvV,
      2,
      false,
      (s) => notInHub(s) && pred(s),
      false,
      isOpen
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    root.add(mesh);
  };

  addSurfaceRibbon(
    asphaltMat,
    isSecondaryBranch ? -0.0785 : -0.075,
    2.2,
    8.5,
    (s) => s.surface === 'asphalt' || s.surface === 'viaduct'
  );
  addSurfaceRibbon(cobbleMat, -0.072, 2.8, 6.2, (s) => s.surface === 'cobble');
  // Reserved grass/sleeper bed (narrow single-track for forest & park reserved alleys!)
  addSurfaceRibbon(
    grassBedMat,
    -0.125,
    1.8,
    7.0,
    (s) => s.surface === 'grass',
    () => -3.2,
    () => 3.2
  );
  // Crushed-stone ballast bed under exposed sleepers on dedicated road-free grass right-of-way!
  addSurfaceRibbon(
    ballastMat,
    -0.105,
    1.2,
    6.5,
    (s) => s.surface === 'grass',
    () => -1.55,
    () => 1.55
  );

  // Raised cracked sidewalks along right outer curb (ONLY on street-running sections — skipped on road-free grass/park/forest!)
  const notBridge = (s: TrackSample) =>
    notInHub(s) && s.surface !== 'bridge' && s.surface !== 'canal_bridge' && s.surface !== 'viaduct';
  const hasStreetRoad = (s: TrackSample) => notBridge(s) && s.surface !== 'grass' && s.zone !== 'alley';
  const swInnerR = isSpine ? 7.2 : 6.8;
  const swOuterR = swInnerR + 3.6;
  const hasSidewalkR = (s: TrackSample) =>
    hasStreetRoad(s) &&
    !network?.isNearDepotDriveway(s.basePos.x, s.basePos.z) &&
    !isSidewalkStripBlocked(s, swInnerR, swOuterR, item.id, 0.45);
  const swInOuter = (s: TrackSample): number => {
    if (!network) return -9.4;
    const dCenter = minDistToOtherStreet(s.basePos.x, s.basePos.z, item.id, 17.5);
    if (dCenter >= 17.0) return -9.4;
    let lo = 5.8;
    let hi = 9.4;
    for (let it = 0; it < 6; it++) {
      const mid = (lo + hi) * 0.5;
      const px = s.basePos.x - s.right.x * mid;
      const pz = s.basePos.z - s.right.z * mid;
      if (!isPointOnOtherRoad(px, pz, item.id, 0.0)) lo = mid;
      else hi = mid;
    }
    return -lo;
  };
  const hasSidewalkL = (s: TrackSample) => {
    if (!hasStreetRoad(s) || network?.isNearDepotDriveway(s.basePos.x, s.basePos.z)) return false;
    // Keep the sidewalk whenever its curb line (-5.8) & inner 0.25 m lie outside any other roadway
    return !isSidewalkStripBlocked(s, -6.05, -5.8, item.id, 0.05);
  };
  if (!isSingle && !isLoop) {
    const swOut = new THREE.Mesh(
      buildRibbonGeometry(mainTrack.samples, swInnerR, swOuterR, 0.14, 1.4, 5.0, 2, false, hasSidewalkR, true, isOpen),
      swMat
    );
    swOut.receiveShadow = true;
    root.add(swOut);

    root.add(
      new THREE.Mesh(
        buildWallRibbon(
          mainTrack.samples,
          swInnerR,
          (s) => s.basePos.y + 0.14,
          (s) => s.basePos.y - 0.09,
          2.0,
          2,
          false,
          hasSidewalkR,
          true,
          isOpen
        ),
        curbMat
      )
    );

    // Collect contiguous raised-sidewalk walk spans for the instanced pedestrian system
    const collectSpans = (
      pred: (s: TrackSample) => boolean,
      latMinFn: (s: TrackSample) => number,
      latMaxFn: (s: TrackSample) => number,
      yOffset: number,
      kind: 'sidewalk' | 'alley'
    ) => {
      let runStart = -1;
      let runLatMin = 0;
      let runLatMax = 0;
      let runCnt = 0;
      const flush = (endS: number) => {
        if (runStart >= 0 && endS - runStart >= 14 && runCnt > 0) {
          const lo = runLatMin / runCnt;
          const hi = runLatMax / runCnt;
          if (hi - lo >= 0.65) {
            const midZone = mainTrack.sample((runStart + endS) * 0.5).zone;
            const density =
              midZone === 'bazaar' || midZone === 'esplanade' || midZone === 'station' || midZone === 'college'
                ? 1.65
                : midZone === 'docks' || midZone === 'colonial'
                  ? 1.15
                  : 0.9;
            pedestrianSpans.push({ track: mainTrack, sStart: runStart, sEnd: endS, latMin: lo, latMax: hi, yOffset, kind, density });
          }
        }
        runStart = -1;
        runLatMin = 0;
        runLatMax = 0;
        runCnt = 0;
      };
      for (let si = 0; si < mainTrack.count; si += 3) {
        const smp = mainTrack.samples[si];
        if (pred(smp)) {
          if (runStart < 0) runStart = smp.s;
          runLatMin += latMinFn(smp);
          runLatMax += latMaxFn(smp);
          runCnt++;
        } else {
          flush(si > 0 ? mainTrack.samples[si - 1].s : smp.s);
        }
      }
      if (mainTrack.count > 0) flush(mainTrack.samples[mainTrack.count - 1].s);
    };
    collectSpans(hasSidewalkR, () => swInnerR + 0.65, () => swOuterR - 0.65, 0.14, 'sidewalk');
    if (item.id === 'cor_alley') {
      collectSpans((s) => notBridge(s) && s.zone === 'alley', () => -2.9, () => 2.9, -0.06, 'alley');
    }

    if (!isSpine) {
      collectSpans(
        (s) => hasSidewalkL(s) && swInOuter(s) <= -7.2,
        (s) => swInOuter(s) + 0.6,
        () => -6.45,
        0.14,
        'sidewalk'
      );
      const swInY = isSecondaryBranch ? 0.138 : 0.14;
      const swIn = new THREE.Mesh(
        buildRibbonGeometry(mainTrack.samples, swInOuter, -5.8, swInY, 1.4, 5.0, 2, false, hasSidewalkL, true, isOpen),
        swMat
      );
      swIn.receiveShadow = true;
      root.add(swIn);

      root.add(
        new THREE.Mesh(
          buildWallRibbon(
            mainTrack.samples,
            -5.8,
            (s) => s.basePos.y + swInY,
            (s) => s.basePos.y - 0.09,
            2.0,
            2,
            true,
            hasSidewalkL,
            true,
            isOpen
          ),
          curbMat
        )
      );
    }
  }

  // Viaduct masonry retaining walls on bridge ramps, OR grassy earthen embankment skirts on hilly/grass tracks!
  if (isSingle) {
    const isHill = (s: TrackSample) => s.basePos.y > 0.14;
    root.add(
      new THREE.Mesh(
        buildWallRibbon(mainTrack.samples, 3.15, (s) => s.basePos.y - 0.12, () => -0.5, 4.0, 2, false, isHill, false, isOpen),
        grassBedMat
      ),
      new THREE.Mesh(
        buildWallRibbon(mainTrack.samples, -3.15, (s) => s.basePos.y - 0.12, () => -0.5, 4.0, 2, true, isHill, false, isOpen),
        grassBedMat
      )
    );
  } else {
    const isElevated = (s: TrackSample) =>
      s.basePos.y > 0.25 && s.surface !== 'bridge' && s.surface !== 'canal_bridge' && s.surface !== 'grass';
    const isGrassRamp = (s: TrackSample) =>
      s.basePos.y > 0.16 && s.surface === 'grass';
    root.add(
      new THREE.Mesh(
        buildWallRibbon(
          mainTrack.samples,
          swInnerR,
          (s) => s.basePos.y + 0.95,
          () => -0.8,
          4.5,
          2,
          true,
          isElevated,
          false,
          isOpen
        ),
        masonryMat
      )
    );
    root.add(
      new THREE.Mesh(
        buildWallRibbon(
          mainTrack.samples,
          swInnerR,
          (s) => s.basePos.y + 0.95,
          (s) => s.basePos.y - 0.05,
          4.5,
          2,
          false,
          isElevated,
          false,
          isOpen
        ),
        masonryMat
      ),
      new THREE.Mesh(
        buildWallRibbon(mainTrack.samples, 3.15, (s) => s.basePos.y - 0.12, () => -0.5, 4.0, 2, false, isGrassRamp, false, isOpen),
        grassBedMat
      ),
      new THREE.Mesh(
        buildWallRibbon(mainTrack.samples, -3.15, (s) => s.basePos.y - 0.12, () => -0.5, 4.0, 2, true, isGrassRamp, false, isOpen),
        grassBedMat
      )
    );
  }

  // 3. Truly aged 3D grooved rails + crooked sleepers + fishplates
  buildAgedRails(root, mainTrack, tex, rng, 1);
  if (oncomingTrack) {
    buildAgedRails(root, oncomingTrack, tex, rng, 2);
  }

  // 4. Instanced weed/grass tufts poking between & along aged rails + glossy mud puddles!
  for (let s = 0; s < mainTrack.totalLength; s += 2.0) {
    const smp = mainTrack.sample(s);
    if (smp.surface === 'bridge' || smp.surface === 'canal_bridge' || smp.surface === 'viaduct') continue;

    // Dense weeds on grass/depot sleepers, sparse ragged tufts poking through cracked street rails!
    const weedCount =
      smp.surface === 'grass'
        ? 3
        : smp.roughness > 0.55 && rng() < (isRoughLine ? 0.55 : 0.25)
          ? 2
          : 0;
    for (let k = 0; k < weedCount; k++) {
      const lat =
        smp.surface === 'grass'
          ? (rng() - 0.5) * 4.4
          : (rng() < 0.5 ? (rng() < 0.5 ? -0.92 : 0.92) : (rng() - 0.5) * 1.1) + (rng() - 0.5) * 0.2;
      const wx = smp.pos.x + smp.right.x * lat + smp.forward.x * (rng() - 0.5) * 1.4;
      const wz = smp.pos.z + smp.right.z * lat + smp.forward.z * (rng() - 0.5) * 1.4;
      if (wx > -466 && wx < -430 && wz > -1093 && wz < -955) continue;
      const wy = smp.surface === 'grass' ? smp.pos.y - 0.12 : smp.basePos.y - 0.068;
      const sc = smp.surface === 'grass' ? 0.75 + rng() * 0.95 : 0.35 + rng() * 0.42;
      for (const rot of [rng() * Math.PI, rng() * Math.PI + Math.PI * 0.5]) {
        dummy.position.set(wx, wy, wz);
        dummy.rotation.set(0, rot, 0);
        dummy.scale.set(sc, sc * (0.8 + rng() * 0.45), 1);
        dummy.updateMatrix();
        weedMats.push(dummy.matrix.clone());
      }
    }

    // Glossy mud puddles scattered across streets & rails (skipped on road-free grass right-of-way!)
    const puddleChance =
      isSingle || smp.surface === 'grass' ? 0 : isRoughLine ? 0.36 : 0.16;
    if (rng() < puddleChance) {
      const lat = 1.6 + rng() * 4.8;
      dummy.position.set(
        smp.basePos.x + smp.right.x * lat,
        smp.basePos.y - 0.064,
        smp.basePos.z + smp.right.z * lat
      );
      dummy.rotation.set(-Math.PI * 0.5, 0, rng() * Math.PI * 2);
      const sx = 1.1 + rng() * 2.4;
      const sy = 1.4 + rng() * 3.1;
      dummy.scale.set(sx, sy, 1);
      dummy.updateMatrix();
      puddleMats.push(dummy.matrix.clone());
    }
  }
  // Sidewalk gritty Karnapur clutter: chipped concrete bollards & rusted metal bins + speed-limit signs
  let prevLimit = -1;
  for (let s = 10; s < mainTrack.totalLength - 8; s += 16) {
    const smp = mainTrack.sample(s);
    if (
      isLoop ||
      !notInHub(smp) ||
      network?.isNearDepotDriveway(smp.basePos.x, smp.basePos.z) ||
      smp.surface === 'bridge' ||
      smp.surface === 'canal_bridge' ||
      smp.surface === 'viaduct' ||
      smp.zone === 'alley' ||
      (!isSingle && smp.surface !== 'grass' && !hasSidewalkR(smp))
    ) {
      continue;
    }
    const nearStop = isNearAnyStop(smp.basePos.x, smp.basePos.z, 10.5);
    if (!nearStop && !isSingle && smp.surface !== 'grass' && rng() < 0.55) {
      dummy.position.set(
        smp.basePos.x + smp.right.x * 8.15,
        smp.basePos.y + 0.48,
        smp.basePos.z + smp.right.z * 8.15
      );
      dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI, (rng() - 0.5) * 0.14);
      dummy.scale.set(1, 0.85 + rng() * 0.3, 1);
      dummy.updateMatrix();
      bollardMats.push(dummy.matrix.clone());
    }
    if (!nearStop && !isSingle && smp.surface !== 'grass' && rng() < 0.24 && smp.zone !== 'maidan' && smp.zone !== 'forest') {
      dummy.position.set(
        smp.basePos.x + smp.right.x * 10.35,
        smp.basePos.y + 0.52,
        smp.basePos.z + smp.right.z * 10.35
      );
      dummy.rotation.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      binMats.push(dummy.matrix.clone());
    }
    // Roadside speed-limit sign where limit changes
    if (Math.abs(smp.speedLimit - prevLimit) >= 5) {
      prevLimit = smp.speedLimit;
      let st = limitTexCache.get(smp.speedLimit);
      if (!st) {
        st = makeSignTexture(String(smp.speedLimit), 'КМ/Ч', '#efe6cf', '#181614', '#b52b1f', 128, 128);
        limitTexCache.set(smp.speedLimit, st);
        extraTextures.push(st);
      }
      const signLat = isSingle || smp.surface === 'grass' ? 3.25 : 7.9;
      const signX = smp.basePos.x + smp.right.x * signLat;
      const signZ = smp.basePos.z + smp.right.z * signLat;
      // Never plant a speed-limit sign inside a neighbouring track/junction (e.g. Route 14 <-> Route 1 turnout!)
      let signBlocked = isNearAnyStop(signX, signZ, 8.5);
      if (!signBlocked) {
        const scx = Math.floor(signX / RAIL_CELL);
        const scz = Math.floor(signZ / RAIL_CELL);
        for (let dxC = -1; dxC <= 1 && !signBlocked; dxC++) {
          for (let dzC = -1; dzC <= 1 && !signBlocked; dzC++) {
            const bucket = railGrid.get(((scx + dxC + 32768) << 16) | ((scz + dzC + 32768) & 0xffff));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const rp = bucket[bi];
              const d2 = (signX - rp.x) * (signX - rp.x) + (signZ - rp.z) * (signZ - rp.z);
              if (d2 < 2.65 * 2.65) { signBlocked = true; break; }
            }
          }
        }
      }
      if (signBlocked) continue;
      const sg = new THREE.Group();
      sg.position.set(signX, smp.basePos.y, signZ);
      const m4s = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
      sg.quaternion.setFromRotationMatrix(m4s);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 2.8, 6), postMat);
      pole.position.y = 1.4;
      sg.add(pole);
      let lMat = limitMatCache.get(smp.speedLimit);
      if (!lMat) {
        lMat = new THREE.MeshStandardMaterial({ map: st, roughness: 0.7 });
        limitMatCache.set(smp.speedLimit, lMat);
      }
      // Solid thin metal rim + front face + visible back face (printed speed on both faces for single-track lines!)
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.388, 0.388, 0.036, 14), postMat);
      rim.rotation.x = Math.PI * 0.5;
      rim.position.set(0, 2.85, 0.032);
      sg.add(rim);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.38, 14), lMat);
      disc.position.set(0, 2.85, 0.052);
      sg.add(disc);
      const backDisc = new THREE.Mesh(new THREE.CircleGeometry(0.38, 14), isSingle ? lMat : postMat);
      backDisc.rotation.y = Math.PI;
      backDisc.position.set(0, 2.85, 0.012);
      sg.add(backDisc);
      chunks.addAt(sg.position.x, sg.position.z, sg);
    }
  }

  // 5. Overhead catenary wires, crooked poles & tangled Karnapur cables (skipping hubs & other tracks!)
  // Road-free dedicated grass sections hug poles closely at 3.3 m; street-running keeps poles on curb at 7.2 m!
  const poleOff: number | ((s: TrackSample) => number) = isSingle
    ? 3.45
    : isLoop
      ? 3.45
      : isSpine
        ? 7.6
        : (s) => (s.surface === 'grass' ? 3.45 : 7.2);
  buildCatenary(
    root,
    mainTrack,
    tex,
    rng,
    poleOff,
    lampBulbMat,
    !isSingle && !isLoop,
    (s, px, pz) => {
      if (s.surface === 'bridge' || s.surface === 'canal_bridge' || s.zone === 'alley') return true;
      if (isSingle && isNearAnyStop(px, pz, 8.2)) return true;
      return !isPoleClearOfOtherTracks(px, pz, item.id);
    },
    isSingle
  );
  if (oncomingTrack) {
    buildCatenary(
      root,
      oncomingTrack,
      tex,
      rng,
      7.9,
      lampBulbMat,
      false,
      (s, px, pz) => s.surface === 'canal_bridge' || s.zone === 'alley' || !isPoleClearOfOtherTracks(px, pz, `${item.id}_onc`),
      false
    );
  }
  if (rIdx % 5 === 4) await yieldFrame();
  } // end per-edge roadbed/rail/catenary loop

  const puddleMat = new THREE.MeshStandardMaterial({
    map: tex.puddle,
    transparent: true,
    opacity: 0.72,
    roughness: 0.06,
    metalness: 0.42,
    depthWrite: false,
  });
  if (weedMats.length > 0) {
    const wInst = new THREE.InstancedMesh(weedGeo, weedMat, weedMats.length);
    for (let i = 0; i < weedMats.length; i++) wInst.setMatrixAt(i, weedMats[i]);
    root.add(wInst);
  }
  if (puddleMats.length > 0) {
    const pInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), puddleMat, puddleMats.length);
    for (let i = 0; i < puddleMats.length; i++) pInst.setMatrixAt(i, puddleMats[i]);
    root.add(pInst);
  }
  if (bollardMats.length > 0) {
    const bInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.11, 0.14, 0.78, 7),
      curbMat,
      bollardMats.length
    );
    for (let i = 0; i < bollardMats.length; i++) bInst.setMatrixAt(i, bollardMats[i]);
    root.add(bInst);
  }
  if (binMats.length > 0) {
    const binInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.34, 0.28, 0.86, 9),
      new THREE.MeshStandardMaterial({ color: '#3b5748', map: tex.rustMetal, roughness: 0.88 }),
      binMats.length
    );
    for (let i = 0; i < binMats.length; i++) binInst.setMatrixAt(i, binMats[i]);
    root.add(binInst);
  }

  // 6. All Bridges & Landmarks on the unified 6-route Karnapur city map!
  onProgress?.(0.5, 'Возводим мосты, вокзал и депо…');
  await yieldFrame();
  buildMainBridge(root, tex, extraTextures, waterMeshes, wetRoadMats, lampBulbMat);
  buildSecondaryBridge(root, -780, 'arch', tex, extraTextures, wetRoadMats, lampBulbMat);
  buildSecondaryBridge(root, 780, 'cable', tex, extraTextures, wetRoadMats, lampBulbMat);
  buildMainStation(root, tex, extraTextures, facadeMats);
  // Drivable 3-stall depots (ДЕПО ЗАПАДНОЕ & ДЕПО СЕВЕРНОЕ) with open portals, animated gates & exit rails!
  const depotDynRoots: THREE.Object3D[] = [];
  const depotObstacles: WorldObstacle[] = [];
  const depotGates: DepotGateVisual[] = [];
  if (network) {
    const depotBrickTex = makeDepotBrickTexture(tex.masonry.anisotropy || 4);
    extraTextures.push(depotBrickTex);
    for (const d of network.depots) {
      depotGates.push(
        buildDrivableDepot(root, d, tex, rng, extraTextures, lampBulbMat, depotDynRoots, depotObstacles, depotBrickTex, isPoleClearOfOtherTracks)
      );
    }
  }

  // Route 1: Rajbagh Park green lawn & Route 22: Botanical Garden lawn
  const PARK_LAWNS: readonly [number, number, number, number][] = [
    [520, 480, -760, -440],
    [520, 480, 760, 440],
    [560, 220, -780, -910],
    [560, 220, -780, 910],
    [460, 320, 780, -910],
    [460, 320, 780, 910],
  ];
  const isInsideParkLawn = (x: number, z: number, pad = 0): boolean => {
    for (let i = 0; i < PARK_LAWNS.length; i++) {
      const [lw, ld, lx, lz] = PARK_LAWNS[i];
      if (Math.abs(x - lx) <= lw * 0.5 + pad && Math.abs(z - lz) <= ld * 0.5 + pad) return true;
    }
    return false;
  };
  const parkLawnMat = new THREE.MeshStandardMaterial({ map: tex.grass.map, color: '#6b784c', roughness: 0.96 });
  for (const [lw, ld, lx, lz] of PARK_LAWNS) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(lw, ld), parkLawnMat);
    m.rotation.x = -Math.PI * 0.5;
    m.position.set(lx, -0.145, lz);
    m.receiveShadow = true;
    root.add(m);
  }
  buildOuterLandmarks(root, chunks, tex, lampBulbMat, depotObstacles);

  // Sagar Canal iron bridge & NE riverfront Port Docks cranes/containers
  buildCanalBridge(root, tex, waterMeshes);
  buildDockCrane(root, 168, -550, Math.PI * 0.5 + 0.15, '#8a3724', tex);
  buildDockCrane(root, 166, -440, Math.PI * 0.5 - 0.25, '#2d576e', tex);
  buildDockCrane(root, 170, -330, Math.PI * 0.5 + 0.35, '#9e6224', tex);
  buildDockCrane(root, 166, -220, Math.PI * 0.5 - 0.15, '#3c5c3e', tex);
  const contMats = ['#7d2e22', '#265363', '#8c6122', '#3c5c3e', '#5a4538'].map(
    (c) => new THREE.MeshStandardMaterial({ map: tex.corrugatedTin, color: c, roughness: 0.86 })
  );
  for (let i = 0; i < 24; i++) {
    const cx = 196 + (rng() - 0.5) * 12;
    const cz = -530 + i * 14.5 + (rng() - 0.5) * 4;
    const stack = 1 + Math.floor(rng() * 3);
    for (let st = 0; st < stack; st++) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(2.5, 2.6, 6.2),
        contMats[Math.floor(rng() * contMats.length)]
      );
      box.position.set(cx, 1.3 + st * 2.62, cz);
      box.rotation.y = (rng() - 0.5) * 0.22;
      chunks.addAt(cx, cz, box);
    }
  }

  // 6b. Physical junction switches (остряки), sliding chairs & glowing 3D multi-branch lanterns!
  const switchDynRoots: THREE.Object3D[] = [];
  const switches = network
    ? buildNetworkSwitches(root, chunks, network, tex, extraTextures, switchDynRoots)
    : buildSwitchConnectors(
        root,
        chunks,
        switchLinks,
        tex,
        extraTextures,
        wetRoadMats,
        switchDynRoots
      );

  // 7. Build combined track clearance guard across ALL 40 physical network edges & turnouts!
  const guardPts: { x: number; z: number }[] = [];
  if (network) {
    for (const e of network.edgeList) {
      for (let i = 0; i < e.spline.count; i += 5) {
        const p = e.spline.samples[i].basePos;
        guardPts.push({ x: p.x, z: p.z });
      }
    }
    for (const d of network.depots) {
      for (const ex of d.exits) {
        for (let i = 0; i < ex.track.count; i += 4) {
          const p = ex.track.samples[i].basePos;
          guardPts.push({ x: p.x, z: p.z });
        }
      }
    }
  } else {
    for (const bundle of routeList) {
      for (let i = 0; i < bundle.mainTrack.count; i += 6) {
        const p = bundle.mainTrack.samples[i].basePos;
        guardPts.push({ x: p.x, z: p.z });
      }
      if (bundle.oncomingTrack) {
        for (let i = 0; i < bundle.oncomingTrack.count; i += 6) {
          const p = bundle.oncomingTrack.samples[i].basePos;
          guardPts.push({ x: p.x, z: p.z });
        }
      }
    }
    for (const link of switchLinks) {
      for (let i = 0; i < link.track.count; i += 5) {
        const p = link.track.samples[i].basePos;
        guardPts.push({ x: p.x, z: p.z });
      }
    }
  }
  const GUARD_CELL = 40;
  const gCellKey = (cx: number, cz: number) => cx * 100003 + cz;
  const guardGrid = new Map<number, { x: number; z: number }[]>();
  for (let i = 0; i < guardPts.length; i++) {
    const pt = guardPts[i];
    const key = gCellKey(Math.floor(pt.x / GUARD_CELL), Math.floor(pt.z / GUARD_CELL));
    let bucket = guardGrid.get(key);
    if (!bucket) {
      bucket = [];
      guardGrid.set(key, bucket);
    }
    bucket.push(pt);
  }
  const isNearGuard = (x: number, z: number, minDist: number): boolean => {
    const d2 = minDist * minDist;
    const cx0 = Math.floor(x / GUARD_CELL);
    const cz0 = Math.floor(z / GUARD_CELL);
    const rc = Math.ceil(minDist / GUARD_CELL);
    for (let cx = cx0 - rc; cx <= cx0 + rc; cx++) {
      for (let cz = cz0 - rc; cz <= cz0 + rc; cz++) {
        const bucket = guardGrid.get(gCellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const dx = x - bucket[i].x;
          const dz = z - bucket[i].z;
          if (dx * dx + dz * dz < d2) return true;
        }
      }
    }
    return false;
  };
  const isPointBlockedByLandmark = (x: number, z: number, hubPad: number, riverPad = 18): boolean => {
    if (network?.isInsideHub(x, z, hubPad)) return true;
    // Keep clear of the western forest-split Y-switch apron & outer district landmarks
    if (x > -1210 && x < -1148 && Math.abs(z) < 38) return true;
    if (Math.hypot(x - -780, z - -920) < 34) return true;
    if (Math.hypot(x - 1180, z - -940) < 22) return true;
    if (Math.hypot(x - 1122, z - 896) < 62) return true;
    if (Math.abs(x) < MAIN_BRIDGE.riverHalfWidth + riverPad) return true;
    if (x > CANAL_BRIDGE.canalStartX - 10 && Math.abs(z - CANAL_BRIDGE.centerZ) < CANAL_BRIDGE.canalHalfWidth + 12) return true;
    // Keep procedural buildings & trees clear of Вокзал Карнапур & all drivable depot yards / exit tracks
    if (x > WORLD_LANDMARKS.stationX - 30 && x < WORLD_LANDMARKS.stationX + 36 && Math.abs(z) < 54) return true;
    if (network?.isInsideDepot(x, z, Math.max(4, hubPad))) return true;
    // Keep clear of 4-lane М-4 highway, gas station «Восточная», and д. Луговая central pond
    if (x > HIGHWAY_CORRIDOR.xStart - 30 && x < HIGHWAY_CORRIDOR.xEnd + 30 && Math.abs(z - HIGHWAY_CORRIDOR.zCenter) < HIGHWAY_CORRIDOR.halfWidth + 8) return true;
    if (Math.hypot(x - 1520, z - 1344) < 30) return true;
    if (Math.hypot(x - VILLAGE_CENTER.pondX, z - VILLAGE_CENTER.pondZ) < VILLAGE_CENTER.pondR + 10) return true;
    // Reserve narrow market alley (route №9) & 4 layover turnaround loops from random large buildings
    if (x > -1065 && x < -495 && z > -480 && z < -250) return true;
    for (const [lx, lz] of [[-560, -780], [560, -780], [-560, 780], [560, 780]]) {
      if (Math.hypot(x - lx, z - lz) < 46) return true;
    }
    return false;
  };
  const isClear = (x: number, z: number, minDist: number): boolean => {
    if (z < -1090 - minDist * 0.5 && x < -250 + minDist * 0.5) return false;
    if (isPointBlockedByLandmark(x, z, Math.max(4, minDist * 0.6), 18)) return false;
    if (isNearGuard(x, z, minDist)) return false;
    return true;
  };


  // 7b. Lush Single-Track Pine Forest District for Route 12 ("Озеро Сосновое", pines, birches, passing siding!)
  onProgress?.(0.6, 'Высаживаем Сосновый лес (маршрут №12)…');
  await yieldFrame();
  buildForestDistrict(root, chunks, tex, rng, waterMeshes, isClear);
  const highwayVehicles = buildHighwayAndVillageDistrict(root, chunks, tex, rng, waterMeshes, lampBulbMat, facadeMats, extraTextures, isClear);
  buildMarketAlleyDistrict(chunks, tex, rng, network, lampBulbMat, facadeMats, extraTextures);
  buildTurnaroundLoopTerminals(chunks, tex, lampBulbMat, facadeMats, extraTextures);
  onProgress?.(0.66, 'Возводим горный храм Сурья-Мандир и тенистый лес (маршрут №14)…');
  await yieldFrame();
  buildTempleMountainAndShrine(root, chunks, tex, rng, network, lampBulbMat, extraTextures);

  // 8. Gritty Karnapur buildings with 3D balconies, awnings, parapets, rooftop Sintex tanks & signs!
  const roofMat = new THREE.MeshStandardMaterial({ color: '#454038', roughness: 0.94 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2b221b', map: tex.rustMetal, roughness: 0.88, metalness: 0.6 });
  const tankMat = new THREE.MeshStandardMaterial({ color: '#1b1d1e', roughness: 0.6 });
  const awningMats = ['#7a2f22', '#265259', '#996a26', '#2e593d', '#4f4a40'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, map: tex.corrugatedTin, roughness: 0.9, side: THREE.DoubleSide })
  );

  interface PlacedBldg {
    x: number;
    z: number;
    hx: number;
    hz: number;
    r: number;
  }
  const placedBuildings: PlacedBldg[] = [];
  const BLDG_CELL = 40;
  const bldgGrid = new Map<number, PlacedBldg[]>();
  const registerBuilding = (x: number, z: number, w: number, d: number, rotY: number) => {
    const c = Math.abs(Math.cos(rotY));
    const s = Math.abs(Math.sin(rotY));
    const hx = w * 0.5 * c + d * 0.5 * s;
    const hz = w * 0.5 * s + d * 0.5 * c;
    const entry: PlacedBldg = { x, z, hx, hz, r: Math.hypot(w, d) * 0.44 };
    placedBuildings.push(entry);
    const key = gCellKey(Math.floor(x / BLDG_CELL), Math.floor(z / BLDG_CELL));
    let bucket = bldgGrid.get(key);
    if (!bucket) {
      bucket = [];
      bldgGrid.set(key, bucket);
    }
    bucket.push(entry);
  };
  const overlapsBuilding = (x: number, z: number, w: number, d: number, rotY: number, gap = 0.25): boolean => {
    const c = Math.abs(Math.cos(rotY));
    const s = Math.abs(Math.sin(rotY));
    const hx = w * 0.5 * c + d * 0.5 * s;
    const hz = w * 0.5 * s + d * 0.5 * c;
    const cx0 = Math.floor(x / BLDG_CELL);
    const cz0 = Math.floor(z / BLDG_CELL);
    for (let cx = cx0 - 1; cx <= cx0 + 1; cx++) {
      for (let cz = cz0 - 1; cz <= cz0 + 1; cz++) {
        const bucket = bldgGrid.get(gCellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (Math.abs(x - b.x) < hx + b.hx + gap && Math.abs(z - b.z) < hz + b.hz + gap) return true;
        }
      }
    }
    return false;
  };
  const isFootprintClear = (
    x: number,
    z: number,
    w: number,
    d: number,
    rotY: number,
    trackWallPad: number,
    hubPad: number,
    skipParks: boolean,
    gap = 0.25
  ): boolean => {
    if (overlapsBuilding(x, z, w, d, rotY, gap)) return false;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const hx = w * 0.5;
    const hz = d * 0.5;
    const offsets: readonly [number, number][] = [
      [0, 0],
      [-hx, -hz],
      [hx, -hz],
      [-hx, hz],
      [hx, hz],
      [0, -hz],
      [0, hz],
      [-hx, 0],
      [hx, 0],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const [lx, lz] = offsets[i];
      const px = x + lx * cos + lz * sin;
      const pz = z - lx * sin + lz * cos;
      if (px < -1140) return false;
      if (px > 1120 && Math.abs(pz) < 62) return false;
      if (px > 1405 && pz > 755) return false; // Route 31 wheat fields & д. Луговая
      if (px > 130 && px < 232 && pz > -635 && pz < -135) return false; // NE Port dock crane yard
      if (Math.hypot(px - WORLD_LANDMARKS.westPondX, pz) < 38) return false;
      if (skipParks && isInsideParkLawn(px, pz, 1)) return false;
      if (isPointBlockedByLandmark(px, pz, hubPad, 16)) return false;
      if (isNearGuard(px, pz, trackWallPad)) return false;
    }
    return true;
  };
  const canPlaceBldg = (x: number, z: number, w: number, d: number, trackMin: number, rotY = 0): boolean => {
    const trackWallPad = Math.max(11.8, trackMin);
    return isFootprintClear(x, z, w, d, rotY, trackWallPad, 2.5, false, 0.2);
  };

  const spawnInfillBuilding = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    facingAng: number,
    isWarehouse: boolean,
    castShadow = false
  ) => {
    const g = new THREE.Group();
    g.position.set(x, -0.15, z);
    g.rotation.y = facingAng;
    const mat = isWarehouse
      ? warehouseMat
      : cityFacadeMats[Math.floor(rng() * cityFacadeMats.length)];
    // Single-material body so mergeStaticGroup batches entire chunk facades into 1 draw call per texture (top is capped by parapet)
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    body.position.y = h * 0.5;
    body.castShadow = castShadow;
    body.receiveShadow = true;
    g.add(body);

    const para = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.62, d + 0.5), roofMat);
    para.position.y = h + 0.24;
    g.add(para);

    if (!isWarehouse) {
      if (rng() < 0.5) {
        const sw = 2.8 + rng() * 2.2;
        const sd = 2.8 + rng() * 2.4;
        const sh = 2.0 + rng() * 1.4;
        const shed = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), mat);
        shed.position.set((rng() - 0.5) * Math.max(1, w - sw - 2), h + sh * 0.5, (rng() - 0.5) * Math.max(1, d - sd - 2));
        g.add(shed);
        const sCap = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.3, 0.25, sd + 0.3), roofMat);
        sCap.position.set(shed.position.x, h + sh + 0.1, shed.position.z);
        g.add(sCap);
      }
      if (rng() < 0.4) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.35, 8), tankMat);
        tank.position.set((rng() - 0.5) * Math.max(1, w - 4), h + 1.15, (rng() - 0.5) * Math.max(1, d - 4));
        g.add(tank);
      }
    }

    chunks.addAt(x, z, g);
    registerBuilding(x, z, w, d, facingAng);
  };

  const spawnBuilding = (
    x: number,
    z: number,
    facingAng: number,
    zone: SurfaceType | string,
    w: number,
    d: number
  ) => {
    const isWarehouse = zone === 'docks';
    const h = isWarehouse
      ? 7.5 + rng() * 4.5
      : zone === 'esplanade' || zone === 'colonial'
        ? 11 + rng() * 9
        : 8.5 + rng() * 11;

    const g = new THREE.Group();
    g.position.set(x, -0.15, z);
    g.rotation.y = facingAng;

    const mat = isWarehouse
      ? warehouseMat
      : cityFacadeMats[Math.floor(rng() * cityFacadeMats.length)];
    // Single material lets mergeStaticGroup merge walls cleanly (roof parapet caps the entire top face)
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    body.position.y = h * 0.5;
    body.castShadow = h > 11;
    body.receiveShadow = true;
    g.add(body);

    // Protruding crumbling roof parapet ledge
    const para = new THREE.Mesh(new THREE.BoxGeometry(w + 0.55, 0.72, d + 0.55), roofMat);
    para.position.y = h + 0.28;
    g.add(para);

    if (!isWarehouse) {
      // Iconic Karnapur cantilevered 3D balconies with rusted wrought-iron railings on -Z (street-facing)
      const floors = Math.max(2, Math.floor(h / 3.4));
      for (let f = 1; f < floors; f++) {
        if (rng() < 0.35) continue;
        const bw = w * (0.45 + rng() * 0.44);
        const by = f * 3.4 + 0.1;
        const bx = (rng() - 0.5) * (w - bw) * 0.6;
        const slab = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.2, 1.35), roofMat);
        slab.position.set(bx, by, -d * 0.5 - 0.62);
        g.add(slab);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.92, 0.08), ironMat);
        rail.position.set(bx, by + 0.52, -d * 0.5 - 1.24);
        g.add(rail);
        // Side balcony returns & outdoor AC condenser unit
        for (const sx of [-1, 1]) {
          const sRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.92, 1.3), ironMat);
          sRail.position.set(bx + sx * (bw * 0.5 - 0.04), by + 0.52, -d * 0.5 - 0.62);
          g.add(sRail);
        }
        if (rng() < 0.45) {
          const ac = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.58, 0.36), roofMat);
          ac.position.set(bx + bw * 0.32, by + 0.52, -d * 0.5 - 0.22);
          g.add(ac);
        }
      }

      // Projecting stepped roof cornice molding for richer silhouette
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.65, 0.38, d + 0.65), roofMat);
      cornice.position.y = h + 0.14;
      g.add(cornice);

      // Slanted sagging tin/tarp shopfront awning with slender steel support poles over sidewalk
      if (rng() < 0.78) {
        const aw = w * (0.65 + rng() * 0.3);
        const awn = new THREE.Mesh(
          new THREE.PlaneGeometry(aw, 2.2),
          awningMats[Math.floor(rng() * awningMats.length)]
        );
        awn.position.set(0, 3.25 + rng() * 0.3, -d * 0.5 - 0.95);
        awn.rotation.x = -Math.PI * 0.5 + 0.42;
        g.add(awn);
        for (const sx of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 2.9, 5), ironMat);
          p.position.set(sx * (aw * 0.44), 1.45, -d * 0.5 - 1.85);
          g.add(p);
        }
      }

      // Classic black plastic Sintex rooftop water tank & tin stair headhouse!
      if (rng() < 0.72) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.35, 10), tankMat);
        tank.position.set((rng() - 0.5) * (w - 3), h + 1.2, (rng() - 0.5) * (d - 3));
        g.add(tank);
      }
      if (rng() < 0.48) {
        const shed = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.3, 3.2), mat);
        shed.position.set((rng() - 0.5) * (w - 4), h + 1.15, (rng() - 0.5) * (d - 4));
        g.add(shed);
      }
    }

    chunks.addAt(x, z, g);
    registerBuilding(x, z, w, d, facingAng);
  };

  // 8a. Close the 4 perimeter corners around every junction hub (eliminates wide empty gaps at intersections!)
  onProgress?.(0.65, 'Застраиваем кварталы Карнапура…');
  if (network) {
    for (const h of network.hubs) {
      const isDockHub = h.x > 200 && h.z < -200;
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          const faceX = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
          const faceZ = sz > 0 ? 0 : Math.PI;
          const slots: { dx: number; dz: number; w: number; d: number; rot: number; hMin: number; hSpan: number }[] = [
            { dx: sx * 50.5, dz: sz * 50.5, w: 15.2, d: 15.2, rot: faceZ, hMin: 15, hSpan: 9 },
            { dx: sx * 49.5, dz: sz * 36.2, w: 12.6, d: 13.4, rot: faceX, hMin: 12, hSpan: 8 },
            { dx: sx * 36.2, dz: sz * 49.5, w: 12.6, d: 13.4, rot: faceZ, hMin: 12, hSpan: 8 },
            { dx: sx * 49.5, dz: sz * 23.0, w: 12.6, d: 13.4, rot: faceX, hMin: 11, hSpan: 8 },
            { dx: sx * 23.0, dz: sz * 49.5, w: 12.6, d: 13.4, rot: faceZ, hMin: 11, hSpan: 8 },
          ];
          for (const sl of slots) {
            const bx = h.x + sl.dx;
            const bz = h.z + sl.dz;
            if (isFootprintClear(bx, bz, sl.w, sl.d, sl.rot, 12.4, 1.5, true, 0.1)) {
              const bh = isDockHub && rng() < 0.35 ? 9 + rng() * 4 : sl.hMin + rng() * sl.hSpan;
              spawnInfillBuilding(bx, bz, sl.w, sl.d, bh, sl.rot, isDockHub && bh < 13, true);
            }
          }
        }
      }
    }
  }

  // 8b. Populate detailed streetfront buildings along urban routes' track edges
  for (const bundle of routeList) {
    const { spec: route, mainTrack } = bundle;
    if (route.isSingleTrack) continue;
    for (let s = 0; s < mainTrack.totalLength; s += 16.0) {
      const smp = mainTrack.sample(s);
      if (
        smp.surface === 'bridge' ||
        smp.surface === 'canal_bridge' ||
        smp.surface === 'grass' ||
        smp.zone === 'forest' ||
        smp.zone === 'highway' ||
        smp.zone === 'village' ||
        smp.zone === 'alley'
      ) {
        continue;
      }

      const isWh = smp.zone === 'docks';
      if (smp.zone !== 'maidan' && smp.zone !== 'promenade' && (smp.surface !== 'viaduct' || Math.abs(smp.basePos.x) > 155)) {
        const tight = smp.zone === 'college' || smp.zone === 'bazaar';
        const bw = isWh ? 16 + rng() * 10 : (tight ? 10.5 : 12.2) + rng() * 6.4;
        const bd = isWh ? 13 + rng() * 5.5 : 10.5 + rng() * 4.5;
        const pad = tight ? 11.8 : 12.4;
        const lat = pad + bd * 0.5 + 0.4;
        const bx = smp.basePos.x + smp.right.x * lat;
        const bz = smp.basePos.z + smp.right.z * lat;
        const faceAng = Math.atan2(smp.right.x, smp.right.z);
        if (canPlaceBldg(bx, bz, bw, bd, pad, faceAng)) {
          spawnBuilding(bx, bz, faceAng, smp.zone, bw, bd);
        }
      }

      if (!route.isDogbone && smp.zone !== 'maidan' && smp.zone !== 'canal') {
        const bw = isWh ? 16 + rng() * 10 : 12.2 + rng() * 6.4;
        const bd = isWh ? 13 + rng() * 5.5 : 10.5 + rng() * 4.5;
        const pad = 12.2;
        const lat = -(pad + bd * 0.5 + 2.6);
        const bx = smp.basePos.x + smp.right.x * lat;
        const bz = smp.basePos.z + smp.right.z * lat;
        const faceAng = Math.atan2(-smp.right.x, -smp.right.z);
        if (canPlaceBldg(bx, bz, bw, bd, pad, faceAng)) {
          spawnBuilding(bx, bz, faceAng, smp.zone, bw, bd);
        }
      }
    }
  }

  // 8c. Dense interior & outer-belt urban infill blocks so no empty terrain holes show behind streetfronts or hubs!
  onProgress?.(0.7, 'Заполняем внутренние кварталы и дворы…');
  await yieldFrame();
  const groveTrees: { x: number; z: number; s: number }[] = [];
  const INFILL_STEP = 28;
  for (let gx = -1120; gx <= 1484; gx += INFILL_STEP) {
    for (let gz = -1232; gz <= 1232; gz += INFILL_STEP) {
      // Leave scenic riverbank strip green for trees instead of solid walls
      if (Math.abs(gx) < 238) continue;
      if (gx > 1405 && gz > 755) continue;
      if (isInsideParkLawn(gx, gz, 0)) continue;

      const jx = (rng() - 0.5) * 4.4;
      const jz = (rng() - 0.5) * 4.4;
      const bx = gx + jx;
      const bz = gz + jz;

      // Occasional green courtyard pocket deep inside blocks (never right beside tracks!)
      if (rng() < 0.11 && !isNearGuard(bx, bz, 56)) {
        if (isClear(bx, bz, 12) && !overlapsBuilding(bx, bz, 8, 8, 0, 0.5)) {
          groveTrees.push({ x: bx, z: bz, s: 0.95 + rng() * 0.55 });
        }
        continue;
      }

      const isWarehouse = bx > 235 && bx < 490 && bz < -70 && rng() < 0.65;
      const isTechpark = bx > 940 && bz > 720 && bx < 1300 && bz < 1030;
      const isInner = Math.abs(bx) < 1140 && Math.abs(bz) < 980;
      const rot = Math.floor(rng() * 4) * (Math.PI * 0.5);

      const w = isWarehouse ? 19 + rng() * 6 : 17.5 + rng() * 6.0;
      const d = isWarehouse ? 17 + rng() * 6 : 16.5 + rng() * 5.8;
      const h = isWarehouse
        ? 8.5 + rng() * 4.8
        : isTechpark
          ? 16 + rng() * 18
          : isInner
            ? 12 + rng() * 16
            : 9 + rng() * 11;

      if (isFootprintClear(bx, bz, w, d, rot, 13.0, 2.0, true, 0.25)) {
        spawnInfillBuilding(bx, bz, w, d, h, rot, isWarehouse, false);
      } else if (isFootprintClear(gx, gz, 14.5, 14.5, rot, 12.6, 2.0, true, 0.2)) {
        // Compact fallback plugs irregular seams between curved streetfronts and the block grid
        spawnInfillBuilding(gx, gz, 14.5, 14.5, Math.max(9.5, h * 0.85), rot, isWarehouse, false);
      }
    }
  }

  // 8d. Lush instanced tree groves filling all 6 park lawns, riverbank promenades & the western forest edge
  for (let gx = -1210; gx <= 1460; gx += 26) {
    for (let gz = -1190; gz <= 1190; gz += 26) {
      const tx = gx + (rng() - 0.5) * 14;
      const tz = gz + (rng() - 0.5) * 14;
      const inPark = isInsideParkLawn(tx, tz, -4);
      const onRiverbank = Math.abs(tx) >= 136 && Math.abs(tx) <= 232 && Math.abs(tz) < 1180 && !(tx > 128 && tx < 232 && tz > -640 && tz < -130);
      const onForestEdge = tx >= -1210 && tx <= -1132 && Math.abs(tz) >= 58;
      if (!inPark && !onRiverbank && !onForestEdge) continue;
      if (inPark && rng() < 0.26) continue; // natural sunlit clearings inside parks
      if (onRiverbank && rng() < 0.34) continue;
      if (!isClear(tx, tz, 9.8)) continue;
      if (overlapsBuilding(tx, tz, 7, 7, 0, 0.5)) continue;
      groveTrees.push({ x: tx, z: tz, s: rng() < 0.38 ? 0.44 + rng() * 0.28 : (inPark ? 0.62 : 0.54) + rng() * 0.72 });
    }
  }

  // 9. Tropical Banyan trees (Rajbagh Park, loops & scattered greenery across the city!)
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#453527', map: tex.sleeperWood, roughness: 0.94 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#39522d', roughness: 0.9 });
  if (groveTrees.length > 0) {
    const leafDarkMat = new THREE.MeshStandardMaterial({ color: '#2b4422', roughness: 0.92 });
    const gTrunkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.92, 4.8, 6), trunkMat, groveTrees.length);
    const gCrownInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(3.8, 0), leafMat, groveTrees.length);
    const gTopInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(2.7, 0), leafDarkMat, groveTrees.length);
    for (let i = 0; i < groveTrees.length; i++) {
      const t = groveTrees[i];
      const ry = rng() * Math.PI * 2;
      dummy.position.set(t.x, -0.1 + 2.4 * t.s, t.z);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(t.s, t.s, t.s);
      dummy.updateMatrix();
      gTrunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, -0.1 + 5.6 * t.s, t.z);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(1.25 * t.s, 0.72 * t.s, 1.15 * t.s);
      dummy.updateMatrix();
      gCrownInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x + Math.cos(ry) * 1.4 * t.s, -0.1 + 7.2 * t.s, t.z + Math.sin(ry) * 1.4 * t.s);
      dummy.rotation.set(0, ry + 1.1, 0);
      dummy.scale.set(1.12 * t.s, 0.78 * t.s, 1.05 * t.s);
      dummy.updateMatrix();
      gTopInst.setMatrixAt(i, dummy.matrix);
    }
    gTrunkInst.instanceMatrix.needsUpdate = true;
    gCrownInst.instanceMatrix.needsUpdate = true;
    gTopInst.instanceMatrix.needsUpdate = true;
    root.add(gTrunkInst, gCrownInst, gTopInst);
  }

  for (const bundle of routeList) {
    const { spec: route, mainTrack } = bundle;
    if (route.isSingleTrack) continue;
    for (let s = 0; s < mainTrack.totalLength; s += 26) {
      const smp = mainTrack.sample(s);
      if (smp.surface === 'bridge' || smp.surface === 'viaduct' || smp.surface === 'canal_bridge') continue;
      if (smp.surface === 'grass' || smp.zone === 'maidan' || smp.zone === 'promenade' || rng() < 0.2) {
        const isPark = smp.surface === 'grass' || smp.zone === 'maidan' || smp.zone === 'promenade';
        const lat = isPark ? (rng() < 0.5 ? 8.8 + rng() * 19 : -8.8 - rng() * 19) : 10.6;
        const tx = smp.basePos.x + smp.right.x * lat;
        const tz = smp.basePos.z + smp.right.z * lat;
        if (isClear(tx, tz, 12.2)) {
          const sc = isPark ? 0.55 + rng() * 0.98 : 0.48 + rng() * 0.48;
          chunks.addAt(tx, tz, buildBanyanTree(tx, tz, sc, rng, trunkMat, leafMat));
        }
      }
    }
  }

  // Interior scenic parks inside the western & eastern terminal turning loops!
  {
    const pondMat = new THREE.MeshStandardMaterial({ map: tex.water, color: '#3a4a38', roughness: 0.18, metalness: 0.35 });
    const pond = new THREE.Mesh(new THREE.CircleGeometry(19, 24), pondMat);
    pond.rotation.x = -Math.PI * 0.5;
    pond.position.set(WORLD_LANDMARKS.westPondX, -0.08, 0);
    root.add(pond);
    waterMeshes.push(pond);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const lx1 = WORLD_LANDMARKS.westPondX + Math.cos(a) * 24;
      const lz1 = Math.sin(a) * 24;
      const lx2 = WORLD_LANDMARKS.eastLoopCenterX + Math.cos(a) * 24;
      const lz2 = Math.sin(a) * 22;
      if (isClear(lx1, lz1, 9)) chunks.addAt(lx1, lz1, buildBanyanTree(lx1, lz1, 0.54 + rng() * 0.54, rng, trunkMat, leafMat));
      if (isClear(lx2, lz2, 9)) chunks.addAt(lx2, lz2, buildBanyanTree(lx2, lz2, 0.54 + rng() * 0.54, rng, trunkMat, leafMat));
    }
  }

  // 10. Tram Stops across ALL 6 routes (rustic wooden halt platforms on forest route12, urban boarding islands elsewhere!)
  onProgress?.(0.76, 'Расставляем остановки и светофоры…');
  await yieldFrame();
  const stops: StopVisual[] = [];
  const stopsByRoute = new Map<RouteId, StopVisual[]>();
  const platMat = new THREE.MeshStandardMaterial({ map: tex.sidewalk, color: '#8f8675', roughness: 0.9 });
  const timberPlatMat = new THREE.MeshStandardMaterial({ map: tex.sleeperWood, color: '#6b5139', roughness: 0.94 });
  const stripeYellow = new THREE.MeshStandardMaterial({ color: '#c49b39', roughness: 0.85 });
  const tinRoofMat = new THREE.MeshStandardMaterial({ map: tex.corrugatedTin, color: '#6b756c', roughness: 0.86, metalness: 0.45 });
  const mossyRoofMat = new THREE.MeshStandardMaterial({ map: tex.sleeperWood, color: '#425236', roughness: 0.94 });

  const stopsById = new Map<string, StopVisual>();
  const placedStopPos: { x: number; z: number; sv: StopVisual }[] = [];
  for (const bundle of routeList) {
    const { spec: route, mainTrack } = bundle;
    const routeStops: StopVisual[] = [];
    stopsByRoute.set(route.id, routeStops);
    for (let i = 0; i < route.stops.length; i++) {
    const stop = route.stops[i];
    const stopS = stop.s ?? 0;
    const existing = stopsById.get(stop.id);
    if (existing) {
      // Shared physical stop already built — link directly into this route's stop list!
      routeStops.push(existing);
      continue;
    }
    const isForestStop = Boolean(stop.isForest);
    const routeNumsLabel =
      stop.routeNumbers && stop.routeNumbers.length > 0
        ? `№${stop.routeNumbers.join(' · ')}`
        : `№${route.number}`;
    const smp = mainTrack.sample(stopS);
    const nearPrev = placedStopPos.find(
      (p) => Math.hypot(p.x - smp.basePos.x, p.z - smp.basePos.z) < 7.5
    );
    const g = new THREE.Group();
    // On Route 14 bidirectional single-track stops, build platforms on BOTH sides of the rail
    // (one for uphill right-hand doors, one opposite for downhill right-hand doors) joined by timber crosswalk planks!
    if (nearPrev && stop.id.startsWith('st_tmp_')) {
      const crossing = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.06, 2.2), timberPlatMat);
      crossing.position.set(0, -0.02, 0);
      crossing.receiveShadow = true;
      g.add(crossing);
    }
    g.position.copy(smp.basePos);
    const m4 = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
    g.quaternion.setFromRotationMatrix(m4);

    const eInfo = stopEdgeInfo.get(stop.id);
    const isLoopStop = Boolean(eInfo?.isLoop);
    const isSingleStop = Boolean(eInfo?.isSingle);
    const isSpineStop = Boolean(eInfo?.isSpine);
    const isStreetRoadStop =
      !isForestStop &&
      !isLoopStop &&
      !isSingleStop &&
      smp.surface !== 'grass' &&
      smp.surface !== 'bridge' &&
      smp.surface !== 'canal_bridge' &&
      smp.surface !== 'viaduct' &&
      smp.zone !== 'alley' &&
      smp.zone !== 'forest' &&
      smp.zone !== 'highway' &&
      smp.zone !== 'village' &&
      (!network || !network.isInsideHub(smp.basePos.x, smp.basePos.z, 2)) &&
      (!network || !network.isNearDepotDriveway(smp.basePos.x, smp.basePos.z));

    const swInner = isSpineStop ? 7.2 : 6.8;
    const isTightZone = smp.zone === 'college' || smp.zone === 'bazaar';
    const baseY = isStreetRoadStop ? 0.14 : isForestStop ? 0.22 : 0.24;
    const shelterX = isStreetRoadStop ? swInner + (isTightZone ? 1.82 : 2.08) : 2.58;
    const postX = shelterX + 0.26;
    const flagX = isStreetRoadStop ? swInner + 0.92 : 2.65;

    if (isStreetRoadStop) {
      // Flat painted zebra crosswalks & yellow boarding stripe connecting sidewalk to tram rails (clear roadway!)
      const zebraPaint = new THREE.MeshBasicMaterial({ color: '#e6e0cf', transparent: true, opacity: 0.72, depthWrite: false });
      const crossW = swInner - 1.85;
      const crossMidX = 1.7 + crossW * 0.5;
      for (const zCenter of [-4.8, 4.8]) {
        for (let zi = -1; zi <= 1; zi++) {
          const bar = new THREE.Mesh(new THREE.PlaneGeometry(crossW, 0.52), zebraPaint);
          bar.rotation.x = -Math.PI * 0.5;
          bar.position.set(crossMidX, -0.052, zCenter + zi * 0.98);
          g.add(bar);
        }
      }
      // Dashed yellow curb & rail-side waiting strip
      const railPaint = new THREE.MeshBasicMaterial({ color: '#e3b33d', transparent: true, opacity: 0.78, depthWrite: false });
      const rStrip = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 13.8), railPaint);
      rStrip.rotation.x = -Math.PI * 0.5;
      rStrip.position.set(1.52, -0.05, 0);
      g.add(rStrip);
      const curbStripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 14.5), stripeYellow);
      curbStripe.position.set(swInner + 0.09, 0.075, 0);
      g.add(curbStripe);
    } else {
      // Dedicated right-of-way / loop / alley / forest / village raised boarding island right beside the rail
      const plat = new THREE.Mesh(
        new THREE.BoxGeometry(1.55, isForestStop ? 0.22 : 0.24, isForestStop ? 13.5 : 15.5),
        isForestStop ? timberPlatMat : platMat
      );
      plat.position.set(2.22, isForestStop ? 0.11 : 0.12, 0);
      plat.receiveShadow = true;
      g.add(plat);

      const edge = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.25, isForestStop ? 13.5 : 15.5),
        isForestStop ? mossyRoofMat : stripeYellow
      );
      edge.position.set(1.52, 0.125, 0);
      g.add(edge);
    }

    // Corrugated-tin waiting shelter (on sidewalk for street stops; beside rail on dedicated corridors)
    for (const pz of [-2.8, 2.8]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 2.65, 6), ironMat);
      post.position.set(postX, baseY + 1.32, pz);
      g.add(post);
    }
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.1, isForestStop ? 5.2 : 6.4),
      isForestStop ? mossyRoofMat : tinRoofMat
    );
    canopy.position.set(shelterX, baseY + 2.68, 0);
    canopy.rotation.z = -0.14;
    canopy.castShadow = true;
    g.add(canopy);

    // Wooden waiting bench
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 4.2), trunkMat);
    bench.position.set(shelterX + 0.08, baseY + 0.22, 0);
    g.add(bench);

    // Enamel/painted wooden stop-name signboard showing ALL routes serving this shared stop!
    const signTex = makeSignTexture(
      stop.name,
      isForestStop ? `ЛЕСНАЯ ПЛАТФОРМА · ${routeNumsLabel}` : `ОСТАНОВКА · ${routeNumsLabel}`,
      isForestStop ? '#243c24' : '#1c424c',
      '#f2e6c9',
      isForestStop ? '#88a862' : '#c99f4d',
      448,
      128
    );
    extraTextures.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.72, side: THREE.DoubleSide });
    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.9), signMat);
    signBoard.position.set(shelterX - 0.18, baseY + 3.16, 0);
    signBoard.rotation.y = -Math.PI * 0.5;
    g.add(signBoard);

    // Vertical stop-post flag at front of stop so driver spots it from far away!
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 3.4, 6), ironMat);
    pole.position.set(flagX, baseY + 1.7, -6.9);
    g.add(pole);
    const flagTex = makeSignTexture('Т', routeNumsLabel, '#b88322', '#1a1814', '#1a1814', 128, 128);
    extraTextures.push(flagTex);
    const flag = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.62, 0.08),
      new THREE.MeshStandardMaterial({ map: flagTex, roughness: 0.7 })
    );
    flag.position.set(flagX - 0.14, baseY + 3.22, -6.9);
    g.add(flag);

    // Discreet glowing ground stop-zone bar along the right rail edge
    const markerMat = new THREE.MeshBasicMaterial({
      color: '#f2b84b',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const markerMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 16.0), markerMat);
    markerMesh.rotation.x = -Math.PI * 0.5;
    markerMesh.position.set(1.26, 0.06, 0);
    g.add(markerMesh);

    // Stylized waiting passengers
    const passengers: THREE.Object3D[] = [];
    const pCount = isForestStop ? 2 + Math.floor(rng() * 3) : 3 + Math.min(4, Math.floor(stop.busyness * 0.45));
    for (let k = 0; k < pCount; k++) {
      const pax = buildPassenger(rng, stop.id === 'st_tmp_summit' ? 'pilgrim' : 'sidewalk');
      const paxX = isStreetRoadStop ? swInner + 0.75 + rng() * 0.85 : 1.92 + rng() * 0.42;
      pax.position.set(paxX, baseY, -4.6 + rng() * 9.2);
      pax.rotation.y = -Math.PI * 0.5 + (rng() - 0.5) * 0.7;
      g.add(pax);
      // Allow static waiting passengers to batch cleanly inside their chunk (saves ~350 draw calls!)
    }
    markerMesh.userData.noMerge = true;
    chunks.addAt(smp.basePos.x, smp.basePos.z, g);

    const sv: StopVisual = { id: stop.id, s: stopS, markerMat, markerMesh, passengers };
    stops.push(sv);
    routeStops.push(sv);
    stopsById.set(stop.id, sv);
    placedStopPos.push({ x: smp.basePos.x, z: smp.basePos.z, sv });
    void pedStaticSpots;
  }
  }

  // 11. Working rusty intersection traffic signals (deduplicated & strictly street intersections — NEVER in parks, forest, promenades or bridges!)
  const signals: SignalVisual[] = [];
  const seenSignals = new Set<string>();
  for (const bundle of routeList) {
    const { spec: route, mainTrack } = bundle;
    for (const sig of route.signals) {
    if (seenSignals.has(sig.id)) continue;
    seenSignals.add(sig.id);
    const smp = mainTrack.sample(sig.s ?? 0);
    if (
      NO_SIGNAL_ZONES.has(smp.zone) ||
      smp.surface === 'grass' ||
      smp.surface === 'bridge' ||
      smp.surface === 'viaduct' ||
      smp.surface === 'canal_bridge'
    ) {
      continue;
    }
    const g = new THREE.Group();
    g.position.copy(smp.basePos);
    const m4 = new THREE.Matrix4().makeBasis(smp.right, WORLD_UP, smp.forward.clone().negate());
    g.quaternion.setFromRotationMatrix(m4);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.8, 6), ironMat);
    post.position.set(7.2, 2.4, 0);
    g.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.09, 0.09), ironMat);
    arm.position.set(4.5, 4.65, 0);
    g.add(arm);

    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.15, 0.34), ironMat);
    box.position.set(1.95, 4.35, 0);
    g.add(box);

    const redMat = new THREE.MeshBasicMaterial({ color: '#3a0d0a' });
    const yellowMat = new THREE.MeshBasicMaterial({ color: '#3b2f0b' });
    const greenMat = new THREE.MeshBasicMaterial({ color: '#0d3b1b' });
    const lGeo = new THREE.CircleGeometry(0.13, 10);
    const addLens = (y: number, mat: THREE.MeshBasicMaterial) => {
      const l = new THREE.Mesh(lGeo, mat);
      // Player approaches from +Z looking toward -Z, so lens must face +Z!
      l.position.set(1.95, y, 0.18);
      g.add(l);
    };
    addLens(4.68, redMat);
    addLens(4.35, yellowMat);
    addLens(4.02, greenMat);

    // Crisp painted white stop-line across the tram & adjacent street lane right under the intersection signal
    const stopLine = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 0.42),
      new THREE.MeshBasicMaterial({ color: '#ece9dc' })
    );
    stopLine.rotation.x = -Math.PI * 0.5;
    stopLine.position.set(2.4, -0.025, 0.2);
    g.add(stopLine);

    root.add(g);
    signals.push({ id: sig.id, cycleSec: sig.cycleSec, phaseSec: sig.phaseSec, redMat, yellowMat, greenMat });
  }
  }

  // 12. Distant hazy Karnapur skyline silhouettes ringing the expanded city perimeter
  const skyBldgMat = new THREE.MeshStandardMaterial({ color: '#6b675d', roughness: 0.96 });
  const skyCount = 220;
  const skyInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), skyBldgMat, skyCount);
  let si = 0;
  for (let i = 0; i < skyCount * 6 && si < skyCount; i++) {
    const sx = -1120 + rng() * 3240;
    const sz = -1820 + rng() * 3640;
    if (sx > -1150 && sx < 1515 && sz > -1260 && sz < 1260) continue; // strictly outside built city blocks & parks
    if (sx > 1360 && sz > 420) continue; // keep route №31 wheat fields, М-4 & д. Луговая open
    if (!isClear(sx, sz, 56)) continue;
    const w = 24 + rng() * 38;
    const d = 24 + rng() * 38;
    const h = 16 + rng() * 42;
    dummy.position.set(sx, h * 0.5 - 0.5, sz);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    skyInst.setMatrixAt(si++, dummy.matrix);
  }
  skyInst.count = si;
  root.add(skyInst);

  // 13. Circling Karnapur crows in the hazy sky
  const crows: Crow[] = [];
  const crowMat = new THREE.MeshBasicMaterial({ color: '#171717', side: THREE.DoubleSide });
  for (let i = 0; i < 14; i++) {
    const cg = new THREE.Group();
    const lw = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.16), crowMat);
    lw.geometry.translate(-0.22, 0, 0);
    lw.rotation.x = -Math.PI * 0.5;
    const rw = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.16), crowMat);
    rw.geometry.translate(0.22, 0, 0);
    rw.rotation.x = -Math.PI * 0.5;
    cg.add(lw, rw);
    root.add(cg);
    crows.push({
      mesh: cg,
      leftWing: lw,
      rightWing: rw,
      cx: (rng() - 0.5) * 1100,
      cz: (rng() - 0.5) * 620,
      radius: 22 + rng() * 44,
      height: 22 + rng() * 26,
      speed: 0.25 + rng() * 0.35,
      phase: rng() * Math.PI * 2,
    });
  }

  // 14. Batch static geometry inside every 160m spatial chunk (slashes world draw calls by ~20×!)
  const chunkList = Array.from(chunks.chunks.values());
  onProgress?.(0.84, `Оптимизируем ${chunkList.length} чанков города…`);
  for (let i = 0; i < chunkList.length; i++) {
    mergeStaticGroup(chunkList[i].group);
    chunkList[i].optimized = true;
    if (i % 6 === 5) {
      onProgress?.(0.84 + ((i + 1) / Math.max(1, chunkList.length)) * 0.14, 'Объединяем геометрию зданий…');
      await yieldFrame();
    }
  }
  // Also merge global static landmark/bridge/ground meshes on root (leaving chunks, water, crows & animated switches untouched!)
  const rootDyn = new Set<THREE.Object3D>([
    chunks.parent,
    ...waterMeshes,
    ...crows.map((c) => c.mesh),
    ...switchDynRoots,
    ...depotDynRoots,
  ]);
  const pedestrians = createPedestrianSystem(pedestrianSpans, pedStaticSpots, rng);
  root.add(pedestrians.root);
  mergeStaticGroup(root, rootDyn);
  onProgress?.(1.0, 'Готово к отправлению!');

  // Include key landmark footprints alongside procedural buildings for СВ-04 free-roam collision push
  const obstacles: WorldObstacle[] = [
    ...placedBuildings,
    { x: WORLD_LANDMARKS.stationX, z: -20, r: 16 },
    { x: WORLD_LANDMARKS.stationX, z: 0, r: 17 },
    { x: WORLD_LANDMARKS.stationX, z: 20, r: 16 },
    ...depotObstacles,
  ];

  return {
    root,
    waterMeshes,
    waterTex: tex.water,
    facadeMats,
    lampBulbMat,
    wetRoadMats,
    puddleMat,
    signals,
    switches,
    stops,
    stopsByRoute,
    crows,
    obstacles,
    extraTextures,
    chunkGrid: chunks,
    pedestrianCounts: pedestrians.counts,
    update(tSec, dt, darkness, wetness, activeRouteId, nextStopIdx, distToNextStop, inStopZone, stopServed, cameraPos, playerPos, aiTramPts) {
      pedestrians.update(dt, tSec, cameraPos, playerPos, aiTramPts);
      // Smoothly swing depot exit gates outward when the player tram approaches or sits inside the hall
      const gateRef = playerPos ?? cameraPos;
      for (const dg of depotGates) {
        const dist = gateRef
          ? Math.hypot(gateRef.x - dg.gateWorldPos.x, gateRef.z - dg.gateWorldPos.z)
          : 999;
        const target = dist < 64 ? 1 : 0;
        dg.progress = THREE.MathUtils.lerp(dg.progress, target, Math.min(1, dt * (target ? 2.4 : 1.4)));
        const openAng = dg.progress * 1.82; // ~104° outward
        dg.leftPivot.rotation.y = openAng;
        dg.rightPivot.rotation.y = -openAng;
        dg.lampMat.color.set(dg.progress > 0.82 ? '#45e078' : dg.progress > 0.08 ? '#ffaa22' : '#d43b24');
      }
      // Animate 4-lane М-4 highway traffic smoothly between xStart and xEnd
      for (const hv of highwayVehicles) {
        hv.x += hv.speed * dt;
        if (hv.speed > 0 && hv.x > HIGHWAY_CORRIDOR.xEnd - 25) hv.x = HIGHWAY_CORRIDOR.xStart + 25;
        else if (hv.speed < 0 && hv.x < HIGHWAY_CORRIDOR.xStart + 25) hv.x = HIGHWAY_CORRIDOR.xEnd - 25;
        hv.group.position.x = hv.x;
      }
      if (cameraPos) {
        chunks.updateVisibility(cameraPos.x, cameraPos.z, 640);
      }
      // Gentle Karna River / canal current
      tex.water.offset.y = (tex.water.offset.y + dt * 0.045) % 1;
      tex.water.offset.x = Math.sin(tSec * 0.25) * 0.02;

      // Building windows & sodium streetlamps glow in dusk/monsoon
      const winEmit = 0.04 + darkness * 0.95;
      for (const m of facadeMats) m.emissiveIntensity = winEmit;
      const lampOn = darkness > 0.28 || wetness > 0.65;
      lampBulbMat.color.set(lampOn ? '#ffd478' : '#787366');

      // Wet roads & gleaming puddles in monsoon rain
      const roadRough = THREE.MathUtils.lerp(0.86, 0.34, wetness);
      for (const m of wetRoadMats) {
        m.roughness = roadRough;
        m.metalness = THREE.MathUtils.lerp(0.08, 0.36, wetness);
      }
      puddleMat.opacity = THREE.MathUtils.lerp(0.62, 0.92, wetness);

      // Update traffic signals
      for (const sig of signals) {
        const asp = getSignalAspect(sig.cycleSec, sig.phaseSec, tSec);
        sig.redMat.color.set(asp === 'red' ? '#ff3324' : '#320d0a');
        sig.yellowMat.color.set(asp === 'yellow' ? '#ffcc33' : '#33280a');
        sig.greenMat.color.set(asp === 'green' ? '#36e068' : '#0b3016');
      }

      // Update stop zone highlight (only active route's target stop pulses) & gentle passenger sway
      const activeStops = stopsByRoute.get(activeRouteId) ?? [];
      for (const st of stops) {
        st.markerMat.opacity = 0;
        for (let k = 0; k < st.passengers.length; k++) {
          const p = st.passengers[k];
          p.position.y = 0.24 + Math.abs(Math.sin(tSec * 1.4 + k * 1.7 + st.s * 0.1)) * 0.03;
        }
      }
      const targetStop = activeStops[nextStopIdx];
      if (targetStop && distToNextStop < 115 && distToNextStop > -18) {
        const pulse = 0.48 + 0.25 * Math.sin(tSec * 4.5);
        targetStop.markerMat.opacity = pulse;
        targetStop.markerMat.color.set(stopServed ? '#55d67e' : inStopZone ? '#5ae37a' : '#f5b841');
      }

      // Animate physical switch blades (остряки) & glowing 2/3-aspect 3D direction lanterns
      for (const sw of switches) {
        if (sw.netSwitch) {
          const ns = sw.netSwitch;
          const active = ns.branches[ns.selectedIndex] ?? ns.branches[0];
          ns.bladeAngle = THREE.MathUtils.lerp(ns.bladeAngle, active.bladeAngleRad, Math.min(1, dt * 11));
          sw.bladeLeft.rotation.y = -ns.bladeAngle;
          sw.bladeRight.rotation.y = -ns.bladeAngle;
          if (sw.leftMat) sw.leftMat.color.set(active.turnSide === -1 ? '#ffbe30' : '#262014');
          sw.straightMat.color.set(active.turnSide === 0 ? '#b8ffd8' : '#1b2b23');
          if (sw.rightMat) sw.rightMat.color.set(active.turnSide === 1 ? '#ffbe30' : '#262014');
          if (sw.branchPlates) {
            for (let bi = 0; bi < sw.branchPlates.length; bi++) {
              sw.branchPlates[bi].visible = bi === ns.selectedIndex;
            }
          }
        } else if (sw.link) {
          const target = sw.link.diverging ? 1 : 0;
          sw.link.bladeProgress = THREE.MathUtils.lerp(sw.link.bladeProgress, target, Math.min(1, dt * 10));
          const throwAng = sw.link.bladeProgress * sw.link.turnSide * 0.048;
          sw.bladeLeft.rotation.y = -throwAng;
          sw.bladeRight.rotation.y = -throwAng;
          if (sw.link.diverging) {
            sw.straightMat.color.set('#1f2e26');
            sw.divertMat.color.set('#ffbb2e');
          } else {
            sw.straightMat.color.set('#e6fff2');
            sw.divertMat.color.set('#332008');
          }
        }
      }

      // Animate circling crows
      for (const c of crows) {
        const a = tSec * c.speed + c.phase;
        c.mesh.position.set(
          c.cx + Math.cos(a) * c.radius,
          c.height + Math.sin(tSec * 0.9 + c.phase) * 2.2,
          c.cz + Math.sin(a) * c.radius
        );
        c.mesh.rotation.y = -a;
        const flap = Math.sin(tSec * 5.8 + c.phase * 3) * 0.45;
        c.leftWing.rotation.z = flap;
        c.rightWing.rotation.z = -flap;
      }
    },
    dispose() {
      pedestrians.dispose();
      for (const t of extraTextures) t.dispose();
    },
  };
}
