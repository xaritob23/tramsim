import * as THREE from 'three';
import type { HeadlightMode, ServiceFaultType, TrackSample, TramId, TramLivery, TramSpec } from '../types';
import { getBogieOffsets } from '../sim/physics';
import { TrackSpline, WIRE_BASE_HEIGHT } from '../sim/track';
import { applyBodyLiveryUVs, applyCarMetricUVs, buildLiverySideTexture, getDefaultLivery } from '../sim/livery';
import { makeHazardTexture, makeSignTexture, TextureLibrary } from './textures';
import {
  populateServiceCrew,
  populateStandardSalon,
  SalonRig,
  updateSalonRig,
} from './tramSalon';
import { buildStk002, buildStkBogie } from './stk002Builder';
import { buildTk04 } from './tk04Builder';
import { buildDriverFigure } from './pedestrians';
import { evalFoldDoor, evalPlugSlideDoor } from './doorAnim';
import {
  createDiffusedBeamMaterial,
  createTramLightRig,
  TramLightRig,
  updateTramLightRig,
} from './tramLights';
import { mergeStaticGroup } from './meshBatcher';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

export interface BogieRig {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  offsetBehindHead: number;
}

export interface DoorLeafRig {
  mesh: THREE.Object3D;
  kind: 'slide' | 'fold_l' | 'fold_r' | 'bifold_l' | 'bifold_r';
  /** 0-based doorway index across the whole consist (front to rear) */
  doorIndex: number;
  baseX: number;
  baseY?: number;
  baseZ: number;
  slideDeltaZ: number;
  /** Outward plug-pop offset along +X during initial unlatch phase (meters) */
  plugOutX?: number;
  /** Subtle mechanical stagger delay [0..0.1] so paired leaves feel realistically pneumatic */
  stagger?: number;
  /** Hinged inner accordion leaf for 4-leaf bi-fold doors */
  innerLeaf?: THREE.Object3D;
  /** Visible 3D parallelogram crank-arm pivots animated in sync with plug-slide arc */
  crankArms?: THREE.Object3D[];
  /** Illuminated step-well LED strip material beneath doorway */
  stepLightMat?: THREE.MeshStandardMaterial;
}

export interface TrolleyPoleDynState {
  yaw: number;
  yawVel: number;
  elev: number;
  elevVel: number;
  flex: number;
  flexVel: number;
  ropeSway: number;
  ropeSwayVel: number;
  initialized: boolean;
  dewired: boolean;
  lastHingeX: number;
  lastHingeY: number;
  lastHingeZ: number;
  lastYaw: number;
  lastWireErrM: number;
}

export interface CollectorRig {
  type: 'trolley_pole' | 'pantograph' | 'bow';
  /** 'single_arm' half-pantograph (СТК-002) or classic 'diamond' (СВ-04) */
  pantoVariant?: 'diamond' | 'single_arm';
  /** World-space pivot anchor attached to car roof */
  pivot: THREE.Group;
  /** Local tip mesh whose world position gives spark origin */
  tip: THREE.Object3D;
  /** Trolley pole / bow arm rotating group */
  arm?: THREE.Group;
  /** Rotating turret base for trolley poles (swivels in yaw to track overhead wire) */
  poleTurret?: THREE.Group;
  /** Upper elastic flex half of a trolley pole */
  poleUpperArm?: THREE.Group;
  /** Swiveling harp / contact wheel shoe at tip of trolley pole */
  poleShoe?: THREE.Group;
  /** Dynamic retriever rope connecting pole head to rear drum */
  poleRope?: THREE.Line;
  /** Anchor of the retriever rope reel in pivot-local coordinates */
  poleReelLocal?: THREE.Vector3;
  /** Fraction of armLen where lower pole meets upper flexing segment */
  poleSplitFrac?: number;
  /** Live per-pole 3D spring-damper tracking state */
  poleState?: TrolleyPoleDynState;
  /** Pantograph lower & upper halves */
  pantoLowerA?: THREE.Group;
  pantoLowerB?: THREE.Group;
  pantoUpperA?: THREE.Group;
  pantoUpperB?: THREE.Group;
  pantoHead?: THREE.Group;
  armLen: number;
}

export interface BeaconRig {
  domeMat: THREE.MeshStandardMaterial;
  rotor: THREE.Object3D;
  light?: THREE.PointLight;
  phaseOffset: number;
}

export interface ServicePoseOptions {
  beaconsOn: boolean;
  towerProgress: number;
  floodlightOn: boolean;
  grinderProgress: number;
  grindingActive: boolean;
  repairing: boolean;
  repairType: ServiceFaultType | null;
  conesDeployed: boolean;
  simTime: number;
  /** Normalized collector extension 0 (stowed) .. 1 (wire height); defaults to 1 for AI/preview */
  pantoPos?: number;
  /** Dynamic elastic vertical contact-shoe bounce in meters */
  pantoBounceM?: number;
  /** True when collector is touching energized overhead contact wire */
  pantoContact?: boolean;
  /** True when a trolley pole has slipped off the overhead wire */
  pantoDewired?: boolean;
  /** Lateral side toward which a dewired trolley pole sprang (-1 left, +1 right) */
  pantoDewireSide?: -1 | 0 | 1;
  /** Optional manual interior salon brightness 0..1 (undefined = automatic by weather/headlights) */
  salonLightLevel?: number;
  /** True = warm tungsten salon tint, false = cool white LED tint */
  salonLightWarm?: boolean;
}

interface ServiceTramRig {
  towerLiftGroup: THREE.Group;
  towerMaxLift: number;
  ramPiston: THREE.Mesh;
  linemanGroup: THREE.Group;
  linemanArm: THREE.Group;
  groundCrewGroup: THREE.Group;
  groundCrewArm: THREE.Group;
  stowedCones: THREE.Object3D[];
  deployedConesGroup: THREE.Group;
  grinderShoesGroup: THREE.Group;
  grinderGlowMat: THREE.MeshStandardMaterial;
  floodHead: THREE.Group;
  floodLensMat: THREE.MeshStandardMaterial;
  floodSpot?: THREE.SpotLight;
  floodCone?: THREE.Mesh;
}

export interface CarRig {
  group: THREE.Group;
  length: number;
  width: number;
  frontBogieIdx: number;
  rearBogieIdx: number;
  /** Center position of front bogie relative to car local center Z (negative = front) */
  frontBogieLocalZ: number;
  /** Center position of rear bogie relative to car local center Z (positive = rear) */
  rearBogieLocalZ: number;
  doors: DoorLeafRig[];
  wipers: THREE.Object3D[];
  controllerLever?: THREE.Object3D;
  speedNeedle?: THREE.Object3D;
  headlightMats: THREE.MeshStandardMaterial[];
  taillightMats: THREE.MeshStandardMaterial[];
  salonMats: THREE.MeshStandardMaterial[];
  /** Per-doorway indicator lamps (exterior & 3D cab switches) pulsing amber while moving, green when open */
  doorIndicatorMats?: THREE.MeshStandardMaterial[][];
  salon?: SalonRig;
  headlightSpot?: THREE.SpotLight;
  headlightCones: THREE.Mesh[];
  lightRig?: TramLightRig;
  beacons: BeaconRig[];
  serviceRig?: ServiceTramRig;
  cabEyeLocal?: THREE.Vector3;
  rearPortalLocalZ: number;
  frontPortalLocalZ: number;
  collector?: CollectorRig;
}

interface BellowsRig {
  ribs: THREE.Mesh[];
  frontCarIdx: number;
  rearCarIdx: number;
  turntable?: THREE.Group;
  lampMat?: THREE.MeshStandardMaterial;
}

interface CouplerRig {
  bar: THREE.Mesh;
  cables: THREE.Mesh[];
  frontCarIdx: number;
  rearCarIdx: number;
}

export interface TramRig {
  spec: TramSpec;
  root: THREE.Group;
  bogies: BogieRig[];
  cars: CarRig[];
  bellows?: BellowsRig;
  coupler?: CouplerRig;
  wheelAngle: number;
  beaconPhase: number;
  routeTextures: THREE.Texture[];
  /** Current destination text shown on LED boards (updated at runtime) */
  destLabel?: string;
  dispose: () => void;
}

/** Swaps the texture of every live destination board (mesh.userData.destRender) to show `label` */
export function setTramDestination(rig: TramRig, label: string): void {
  if (rig.destLabel === label) return;
  rig.destLabel = label;
  rig.root.traverse((obj) => {
    const render = obj.userData?.destRender as ((text: string) => THREE.CanvasTexture) | undefined;
    if (!render || !(obj as THREE.Mesh).isMesh) return;
    const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial;
    const tex = render(label);
    rig.routeTextures.push(tex);
    const old = mat.map;
    mat.map = tex;
    mat.needsUpdate = true;
    old?.dispose();
  });
}

const _mat4 = new THREE.Matrix4();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _negFwd = new THREE.Vector3();
const _qRoll = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _tipPos = new THREE.Vector3();
const _hingeWorld = new THREE.Vector3();
const _wireWorld = new THREE.Vector3();
const _toWireLocal = new THREE.Vector3();
const _wireFwd = new THREE.Vector3();
const _wireRight = new THREE.Vector3();
const _wireNegFwd = new THREE.Vector3();
const _qInvCar = new THREE.Quaternion();
const _qWire = new THREE.Quaternion();
const _qTurret = new THREE.Quaternion();
const _qArm = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _mWire = new THREE.Matrix4();
const _ropeA = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _xAxis = new THREE.Vector3(1, 0, 0);
const _tmpPoleSample: TrackSample = {
  s: 0, u: 0,
  basePos: new THREE.Vector3(), pos: new THREE.Vector3(),
  forward: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0),
  roll: 0, pitch: 0, dx: 0, dy: 0, roughness: 0, curvature: 0,
  surface: 'asphalt', zone: 'esplanade', speedLimit: 30, wireY: 5.55, wireDx: 0, jointIndex: 0,
};

function buildBasisQuat(
  forward: THREE.Vector3,
  rollRad: number,
  pitchBounce: number,
  out: THREE.Quaternion
): THREE.Quaternion {
  _fwd.copy(forward).normalize();
  _right.crossVectors(_fwd, WORLD_UP);
  if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
  else _right.normalize();
  _up.crossVectors(_right, _fwd).normalize();
  _negFwd.copy(_fwd).negate();
  _mat4.makeBasis(_right, _up, _negFwd);
  out.setFromRotationMatrix(_mat4);
  if (Math.abs(rollRad) > 1e-5) {
    _qRoll.setFromAxisAngle(_negFwd.set(0, 0, -1), rollRad);
    out.multiply(_qRoll);
  }
  if (Math.abs(pitchBounce) > 1e-5) {
    _qPitch.setFromAxisAngle(_negFwd.set(1, 0, 0), pitchBounce);
    out.multiply(_qPitch);
  }
  return out;
}

export function makePaintedMat(
  color: string,
  tex: TextureLibrary,
  roughness = 0.68,
  metalness = 0.14
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    map: tex.tramGrime,
    roughness,
    metalness,
  });
}

function buildBogie(tex: TextureLibrary, offsetBehindHead: number): BogieRig {
  const group = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({
    color: '#2c241e',
    map: tex.rustMetal,
    roughness: 0.88,
    metalness: 0.45,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: '#5c554e',
    roughness: 0.42,
    metalness: 0.82,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#b4b8b8',
    roughness: 0.28,
    metalness: 0.9,
  });

  // Side frames
  for (const sx of [-0.84, 0.84]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 2.2), frameMat);
    beam.position.set(sx, 0.36, 0);
    group.add(beam);
    // Suspension spring cylinders
    for (const sz of [-0.42, 0.42]) {
      const spr = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.26, 8), frameMat);
      spr.position.set(sx, 0.52, sz);
      group.add(spr);
    }
    // Magnetic track brake shoe
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.88), frameMat);
    shoe.position.set(sx * 0.85, 0.1, 0);
    group.add(shoe);
  }
  // Cross bolster & traction motor
  const bolster = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.22, 0.72), frameMat);
  bolster.position.set(0, 0.44, 0);
  group.add(bolster);
  const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.95, 10), frameMat);
  motor.rotation.z = Math.PI * 0.5;
  motor.position.set(0, 0.35, -0.35);
  group.add(motor);

  // Two flanged wheelsets (radius 0.32m -> center at y = 0.32m sits on rail top)
  const wheels: THREE.Object3D[] = [];
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.1, 16);
  wheelGeo.rotateZ(Math.PI * 0.5);
  const flangeGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.025, 16);
  flangeGeo.rotateZ(Math.PI * 0.5);
  const axleGeo = new THREE.CylinderGeometry(0.065, 0.065, 1.56, 8);
  axleGeo.rotateZ(Math.PI * 0.5);

  for (const sz of [-0.78, 0.78]) {
    const axle = new THREE.Group();
    axle.position.set(0, 0.32, sz);
    axle.add(new THREE.Mesh(axleGeo, frameMat));
    for (const sx of [-0.715, 0.715]) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.x = sx;
      axle.add(w);
      const fl = new THREE.Mesh(flangeGeo, rimMat);
      fl.position.x = sx - Math.sign(sx) * 0.055;
      axle.add(fl);
    }
    group.add(axle);
    wheels.push(axle);
  }

  return { group, wheels, offsetBehindHead };
}

function buildTrolleyPole(
  roofY: number,
  zPos: number,
  stowed = false,
  reelLocal: [number, number, number] = [0, -1.95, 5.95],
  hookZLocal?: number
): CollectorRig {
  const pivot = new THREE.Group();
  pivot.position.set(0, roofY, zPos);

  const darkMat = new THREE.MeshStandardMaterial({ color: '#2f2924', roughness: 0.72, metalness: 0.68 });
  const poleMat = new THREE.MeshStandardMaterial({ color: '#453e37', roughness: 0.55, metalness: 0.76 });
  const springMat = new THREE.MeshStandardMaterial({ color: '#1f1c19', roughness: 0.62, metalness: 0.82 });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#c49b4b', roughness: 0.34, metalness: 0.84 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: '#24272b', roughness: 0.48, metalness: 0.45 });
  const insMat = new THREE.MeshStandardMaterial({ color: '#783422', roughness: 0.58 });

  // Fixed insulated mounting plank & bolted flange ring on roof (never rotates in yaw)
  const plank = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.045, 0.86), darkMat);
  plank.position.y = 0.022;
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.07, 12), darkMat);
  ring.position.y = 0.075;
  pivot.add(plank, ring);
  for (const [ix, iz] of [[-0.32, -0.34], [0.32, -0.34], [-0.32, 0.34], [0.32, 0.34]]) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.06, 6), insMat);
    ins.position.set(ix, 0.03, iz);
    pivot.add(ins);
  }

  // Swiveling turret (rotates around +Y so pole physically follows overhead wire in curves!)
  const poleTurret = new THREE.Group();
  poleTurret.position.y = 0.11;
  pivot.add(poleTurret);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.12, 12), darkMat);
  hub.position.y = 0.06;
  poleTurret.add(hub);

  // Twin dual-coil horizontal tension springs + yoke bar on turret
  for (const sx of [-0.21, -0.14, 0.14, 0.21]) {
    const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.54, 8), springMat);
    sp.rotation.x = Math.PI * 0.5;
    sp.position.set(sx, 0.095, 0.08);
    poleTurret.add(sp);
  }
  const yokeBar = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.045, 0.055), darkMat);
  yokeBar.position.set(0, 0.095, -0.18);
  const rearYoke = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.045, 0.05), darkMat);
  rearYoke.position.set(0, 0.095, 0.34);
  poleTurret.add(yokeBar, rearYoke);

  // Clevis ears & horizontal elevation hinge pin at y = 0.13 above turret (0.24 above pivot)
  for (const sx of [-0.075, 0.075]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.14, 0.12), darkMat);
    ear.position.set(sx, 0.11, -0.02);
    poleTurret.add(ear);
  }
  const hingePin = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.22, 8), brassMat);
  hingePin.rotation.z = Math.PI * 0.5;
  hingePin.position.set(0, 0.13, -0.02);
  poleTurret.add(hingePin);

  // Two-segment tapered elastic steel pole (extends along +Z trailing; -rotation.x tilts UP to +Y!)
  const armLen = stowed ? 3.8 : 4.25;
  const splitFrac = 0.54;
  const len1 = armLen * splitFrac;
  const len2 = armLen - len1;

  const arm = new THREE.Group();
  arm.position.set(0, 0.13, -0.02);
  poleTurret.add(arm);

  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 0.34, 8), darkMat);
  socket.rotation.x = Math.PI * 0.5;
  socket.position.set(0, 0, 0.14);
  const lowerPole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.036, len1, 8), poleMat);
  lowerPole.rotation.x = Math.PI * 0.5;
  lowerPole.position.set(0, 0, len1 * 0.5);
  arm.add(socket, lowerPole);

  // Upper half flexes softly under upward spring contact pressure against the wire
  const poleUpperArm = new THREE.Group();
  poleUpperArm.position.set(0, 0, len1);
  arm.add(poleUpperArm);

  const upperPole = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.025, len2, 8), poleMat);
  upperPole.rotation.x = Math.PI * 0.5;
  upperPole.position.set(0, 0, len2 * 0.5);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.11, 8), insMat);
  collar.rotation.x = Math.PI * 0.5;
  collar.position.set(0, 0, len2 - 0.1);
  poleUpperArm.add(upperPole, collar);

  // Swiveling brass harp & grooved contact wheel / slider shoe (stays horizontal & tangent to wire!)
  const poleShoe = new THREE.Group();
  poleShoe.position.set(0, 0, len2);
  poleUpperArm.add(poleShoe);

  const swivelStem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.07, 8), darkMat);
  swivelStem.position.set(0, 0.005, 0);
  const harpBase = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.18), brassMat);
  harpBase.position.set(0, 0.03, 0);
  poleShoe.add(swivelStem, harpBase);
  for (const sx of [-0.045, 0.045]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.085, 0.22), brassMat);
    cheek.position.set(sx, 0.06, 0);
    poleShoe.add(cheek);
  }
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.036, 12), brassMat);
  wheel.rotation.z = Math.PI * 0.5;
  wheel.position.set(0, 0.055, 0);
  const slider = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.022, 0.2), carbonMat);
  slider.position.set(0, 0.075, 0);
  const ropeEye = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.007, 6, 10), brassMat);
  ropeEye.position.set(0, -0.045, 0.05);
  poleShoe.add(wheel, slider, ropeEye);

  const tip = new THREE.Object3D();
  tip.position.set(0, 0.078, 0);
  poleShoe.add(tip);

  // U-shaped roof stowage hook & spring-loaded retriever drum at reelLocal
  const [rx, ry, rz] = reelLocal;
  const hookZ = hookZLocal ?? Math.min(armLen * 0.82, Math.max(2.0, rz - 0.55));
  const hookBase = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.08), darkMat);
  hookBase.position.set(0, 0.02, hookZ);
  pivot.add(hookBase);
  for (const sx of [-0.075, 0.075]) {
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.28, 0.04), darkMat);
    prong.position.set(sx, 0.16, hookZ);
    pivot.add(prong);
  }
  // Steel backing mounting plate flush against rear end apron (eliminates floating drum gap)
  const reelBracket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.036), darkMat);
  reelBracket.position.set(rx, ry, rz - 0.052);
  pivot.add(reelBracket);
  const reelDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.09, 14), darkMat);
  reelDrum.rotation.x = Math.PI * 0.5;
  reelDrum.position.set(rx, ry, rz);
  pivot.add(reelDrum);
  const reelCap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.06, 0.024, 12), brassMat);
  reelCap.rotation.x = Math.PI * 0.5;
  reelCap.position.set(rx, ry, rz + 0.048);
  pivot.add(reelCap);

  // Dynamic 10-segment retriever rope updated in-place every frame (0 per-frame allocations!)
  const ropeSegs = 9;
  const ropeArr = new Float32Array((ropeSegs + 1) * 3);
  const ropeGeo = new THREE.BufferGeometry();
  ropeGeo.setAttribute('position', new THREE.BufferAttribute(ropeArr, 3));
  const ropeMat = new THREE.LineBasicMaterial({ color: '#c4b89d', transparent: true, opacity: 0.78 });
  const poleRope = new THREE.Line(ropeGeo, ropeMat);
  poleRope.frustumCulled = false;
  poleRope.userData.noMerge = true;
  pivot.add(poleRope);

  const initElev = stowed ? 0.028 : 0.42;
  arm.rotation.x = -initElev;
  poleShoe.rotation.x = initElev;
  // Populate initial rope curve
  const ax0 = 0;
  const ay0 = 0.24 + Math.sin(initElev) * armLen - 0.05;
  const az0 = -0.02 + Math.cos(initElev) * armLen;
  const initSag = stowed ? 0.14 : 0.3;
  const initVert = Math.abs(ry - ay0) > Math.abs(rz - az0) * 1.1;
  for (let k = 0; k <= ropeSegs; k++) {
    const t = k / ropeSegs;
    const sCurve = 4 * t * (1 - t);
    ropeArr[k * 3] = ax0 + (rx - ax0) * t;
    ropeArr[k * 3 + 1] = ay0 + (ry - ay0) * t - (initVert ? 0 : sCurve * initSag);
    ropeArr[k * 3 + 2] = az0 + (rz - az0) * t + (initVert ? sCurve * initSag * 0.62 : 0);
  }

  const poleState: TrolleyPoleDynState = {
    yaw: 0,
    yawVel: 0,
    elev: initElev,
    elevVel: 0,
    flex: stowed ? 0 : 0.026,
    flexVel: 0,
    ropeSway: 0,
    ropeSwayVel: 0,
    initialized: false,
    dewired: false,
    lastHingeX: 0,
    lastHingeY: 0,
    lastHingeZ: 0,
    lastYaw: 0,
    lastWireErrM: 0,
  };

  return {
    type: 'trolley_pole',
    pivot,
    tip,
    arm: stowed ? undefined : arm,
    poleTurret: stowed ? undefined : poleTurret,
    poleUpperArm: stowed ? undefined : poleUpperArm,
    poleShoe: stowed ? undefined : poleShoe,
    poleRope,
    poleReelLocal: new THREE.Vector3(rx, ry, rz),
    poleSplitFrac: splitFrac,
    poleState: stowed ? undefined : poleState,
    armLen,
  };
}

function buildBowCollector(roofY: number, zPos: number): CollectorRig {
  const pivot = new THREE.Group();
  pivot.position.set(0, roofY, zPos);

  const steelMat = new THREE.MeshStandardMaterial({ color: '#4c3f34', roughness: 0.72, metalness: 0.65 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: '#242424', roughness: 0.5, metalness: 0.7 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.65), steelMat);
  base.position.y = 0.06;
  pivot.add(base);

  const armLen = 2.86;
  const arm = new THREE.Group();
  arm.position.set(0, 0.12, 0);
  pivot.add(arm);

  for (const sx of [-0.42, 0.42]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, armLen, 6), steelMat);
    leg.rotation.x = Math.PI * 0.5;
    leg.position.set(sx, 0, armLen * 0.5);
    arm.add(leg);
  }
  const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.9, 6), steelMat);
  cross.rotation.z = Math.PI * 0.5;
  cross.position.set(0, 0, armLen * 0.68);
  arm.add(cross);

  // Curved bow shoe
  const shoe = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.055, 0.12), carbonMat);
  shoe.position.set(0, 0.03, armLen);
  arm.add(shoe);

  const tip = new THREE.Object3D();
  tip.position.set(0, 0.06, armLen);
  arm.add(tip);

  return { type: 'bow', pivot, tip, arm, armLen };
}

export function buildDiamondPantograph(roofY: number, zPos: number, frameColor = '#5a4332'): CollectorRig {
  const pivot = new THREE.Group();
  pivot.position.set(0, roofY, zPos);

  const redMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.78, metalness: 0.55 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.55, metalness: 0.75 });
  const insMat = new THREE.MeshStandardMaterial({ color: '#c4b89c', roughness: 0.5 });

  // Insulators & base frame
  for (const sx of [-0.52, 0.52]) {
    for (const sz of [-0.48, 0.48]) {
      const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.14, 8), insMat);
      ins.position.set(sx, 0.07, sz);
      pivot.add(ins);
    }
  }
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.07, 1.0), redMat);
  frame.position.y = 0.16;
  pivot.add(frame);
  // Twin horizontal helical pneumatic lift springs on base frame
  for (const sx of [-0.3, 0.3]) {
    const spr = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.56, 8), darkMat);
    spr.rotation.x = Math.PI * 0.5;
    spr.position.set(sx, 0.21, 0);
    pivot.add(spr);
  }

  const armLen = 1.48;
  const makePair = (width: number) => {
    const g = new THREE.Group();
    for (const sx of [-width * 0.5, width * 0.5]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, armLen, 6), redMat);
      rod.position.set(sx, armLen * 0.5, 0);
      g.add(rod);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, width, 6), redMat);
    bar.rotation.z = Math.PI * 0.5;
    bar.position.set(0, armLen, 0);
    g.add(bar);
    return g;
  };

  const pantoLowerA = makePair(0.92);
  pantoLowerA.position.set(0, 0.2, -0.32);
  pivot.add(pantoLowerA);

  const pantoLowerB = makePair(0.92);
  pantoLowerB.position.set(0, 0.2, 0.32);
  pivot.add(pantoLowerB);

  const pantoUpperA = makePair(0.84);
  pivot.add(pantoUpperA);
  const pantoUpperB = makePair(0.84);
  pivot.add(pantoUpperB);

  const pantoHead = new THREE.Group();
  const pan1 = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.04, 0.08), darkMat);
  pan1.position.z = -0.09;
  const pan2 = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.04, 0.08), darkMat);
  pan2.position.z = 0.09;
  pantoHead.add(pan1, pan2);
  for (const sx of [-0.72, 0.72]) {
    const horn = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.22), darkMat);
    horn.position.set(sx, -0.04, 0);
    horn.rotation.z = -Math.sign(sx) * 0.42;
    pantoHead.add(horn);
  }
  pivot.add(pantoHead);

  const tip = new THREE.Object3D();
  tip.position.set(0, 0.04, 0);
  pantoHead.add(tip);

  return {
    type: 'pantograph',
    pantoVariant: 'diamond',
    pivot,
    tip,
    pantoLowerA,
    pantoLowerB,
    pantoUpperA,
    pantoUpperB,
    pantoHead,
    armLen,
  };
}

interface CarStyleOptions {
  length: number;
  width: number;
  lowerColor: string;
  upperColor: string;
  stripeColor: string;
  roofColor: string;
  hasFrontCab: boolean;
  hasFrontWall: boolean;
  hasRearWall: boolean;
  style: 'vintage' | 'artic' | 'ao88';
  fleetNum: string;
  routeText: string;
  routeNum: string;
  isPlayer: boolean;
  /** Adds a real interior PointLight on trailing sections of a player consist */
  hasInteriorLight?: boolean;
  extraPatch?: boolean;
  doorPositionsZ: number[];
  /** Starting 0-based doorway index for multi-car consists */
  doorIndexStart?: number;
  /** Optional custom livery for patterned lower-body paint */
  livery?: TramLivery;
}

function buildCarBody(
  opts: CarStyleOptions,
  tex: TextureLibrary,
  routeTextures: THREE.Texture[],
  frontBogieIdx: number,
  rearBogieIdx: number,
  frontBogieLocalZ: number,
  rearBogieLocalZ: number
): CarRig {
  const group = new THREE.Group();
  const { length: L, width: W, style } = opts;
  const hL = L * 0.5;
  const hW = W * 0.5;

  const floorY = 0.78;
  const sillY = 1.62;
  const headerY = 2.72;
  const roofY = 3.04;

  const hasPatternLivery = Boolean(opts.livery && opts.livery.pattern !== 'classic');
  const liveryPattern = opts.livery?.pattern ?? 'classic';
  const mapLowerUV = (mesh: THREE.Mesh, ox?: number, oy?: number, oz?: number) => {
    if (!hasPatternLivery) return;
    applyBodyLiveryUVs(mesh, {
      yMin: floorY,
      yMax: sillY,
      carLength: L,
      carWidth: W,
      pattern: liveryPattern,
      offsetX: ox,
      offsetY: oy,
      offsetZ: oz,
    });
  };
  let lowerMat = makePaintedMat(opts.lowerColor, tex, 0.66, 0.14);
  if (hasPatternLivery && opts.livery) {
    const patTex = buildLiverySideTexture(opts.livery, false, 313, 4);
    routeTextures.push(patTex);
    lowerMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: patTex,
      roughness: 0.62,
      metalness: 0.16,
    });
  }
  const upperMat = makePaintedMat(opts.upperColor, tex, 0.72, 0.08);
  const stripeMat = makePaintedMat(opts.stripeColor, tex, 0.7, 0.12);
  const roofMat = new THREE.MeshStandardMaterial({
    color: opts.roofColor,
    map: tex.rustMetal,
    roughness: 0.9,
    metalness: 0.28,
  });
  const rustTrimMat = new THREE.MeshStandardMaterial({
    color: '#4a2a19',
    map: tex.rustMetal,
    roughness: 0.92,
    metalness: 0.4,
  });
  const darkIronMat = new THREE.MeshStandardMaterial({
    color: '#23201d',
    roughness: 0.82,
    metalness: 0.6,
  });
  const glassMat = opts.isPlayer
    ? new THREE.MeshPhysicalMaterial({
        color: '#1e363e',
        roughness: 0.08,
        metalness: 0.14,
        reflectivity: 0.78,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        color: '#1e363e',
        roughness: 0.18,
        metalness: 0.28,
        transparent: true,
        opacity: 0.66,
        depthWrite: false,
      });
  const windshieldMat = opts.isPlayer
    ? new THREE.MeshPhysicalMaterial({
        color: '#2b454c',
        roughness: 0.07,
        metalness: 0.12,
        reflectivity: 0.72,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        color: '#2b454c',
        roughness: 0.16,
        metalness: 0.25,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      });
  const clerestoryGlassMat = opts.isPlayer
    ? new THREE.MeshPhysicalMaterial({
        color: '#244048',
        emissive: '#ffcf7d',
        emissiveIntensity: 0.16,
        roughness: 0.1,
        metalness: 0.15,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        color: '#244048',
        emissive: '#ffcf7d',
        emissiveIntensity: 0.14,
        roughness: 0.22,
        metalness: 0.18,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
  const woodMat = new THREE.MeshStandardMaterial({
    color: '#6b4728',
    map: tex.sleeperWood,
    roughness: 0.82,
  });
  const salonMat = new THREE.MeshStandardMaterial({
    color: '#efe2b8',
    emissive: '#ffcf7d',
    emissiveIntensity: 0.1,
    roughness: 0.4,
  });

  // Underframe & floor slab
  const under = new THREE.Mesh(
    new THREE.BoxGeometry(W - 0.12, 0.28, L - 0.18),
    darkIronMat
  );
  under.position.y = floorY - 0.14;
  under.castShadow = true;
  group.add(under);

  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(W - 0.08, 0.08, L - 0.1),
    woodMat
  );
  floor.position.y = floorY;
  group.add(floor);

  // Build left (-X) and right (+X) walls with real cutouts for doors on +X
  const wallT = 0.08;
  const skirtH = sillY - floorY;
  const winH = headerY - sillY;
  const doorW = 1.02;
  const doors: DoorLeafRig[] = [];
  const doorIndicatorMats: THREE.MeshStandardMaterial[][] = [];

  // Helper to build a continuous lower skirt segment on side sx
  const addLowerSeg = (sx: number, z0: number, z1: number) => {
    const segL = z1 - z0;
    if (segL <= 0.08) return;
    const zc = (z0 + z1) * 0.5;
    const m = new THREE.Mesh(new THREE.BoxGeometry(wallT, skirtH, segL), lowerMat);
    m.position.set(sx * (hW - wallT * 0.5), floorY + skirtH * 0.5, zc);
    mapLowerUV(m);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);

    // Rusty rocker panel bottom edge
    const rust = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.015, 0.11, segL), rustTrimMat);
    rust.position.set(sx * (hW - wallT * 0.5), floorY + 0.055, zc);
    group.add(rust);

    // Waist stripe
    const st = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.02, 0.11, segL), stripeMat);
    st.position.set(sx * (hW - wallT * 0.5), sillY - 0.1, zc);
    group.add(st);

    // Corrugated ribs for AO-88
    if (style === 'ao88') {
      for (const ry of [floorY + 0.24, floorY + 0.42, floorY + 0.6]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.032, 0.03, segL), stripeMat);
        rib.position.set(sx * (hW - wallT * 0.5), ry, zc);
        group.add(rib);
      }
    }
  };

  const addWindowBay = (sx: number, z0: number, z1: number) => {
    const segL = z1 - z0;
    if (segL <= 0.15) return;
    const bayCount = Math.max(1, Math.round(segL / 1.42));
    const bayL = segL / bayCount;
    const pillarW = 0.14;
    for (let i = 0; i <= bayCount; i++) {
      const pz = z0 + i * bayL;
      const pil = new THREE.Mesh(new THREE.BoxGeometry(wallT, winH, pillarW), upperMat);
      pil.position.set(sx * (hW - wallT * 0.5), sillY + winH * 0.5, pz);
      pil.castShadow = true;
      group.add(pil);
    }
    const zMid = (z0 + z1) * 0.5;
    // Full-height window glass strip seated cleanly inside pillars, sill & header (zero top/bottom gap!)
    const gl = new THREE.Mesh(new THREE.PlaneGeometry(segL - 0.02, winH), glassMat);
    gl.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    gl.position.set(sx * (hW - 0.032), sillY + winH * 0.5, zMid);
    group.add(gl);

    // Crisp recessed window sill ledge, upper header frame & rubber/wood sash rails
    const sashMat = style === 'vintage' ? woodMat : darkIronMat;
    const sillBar = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.012, 0.042, segL), sashMat);
    sillBar.position.set(sx * (hW - wallT * 0.48), sillY + 0.02, zMid);
    const headBar = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.008, 0.04, segL), sashMat);
    headBar.position.set(sx * (hW - wallT * 0.48), headerY - 0.02, zMid);
    group.add(sillBar, headBar);

    // Classic horizontal upper transom bar (форточка) & safety window bars (vintage & artic)
    if (style === 'vintage' || style === 'artic') {
      const transom = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.038, segL - 0.08), sashMat);
      transom.position.set(sx * (hW - 0.028), headerY - 0.28, zMid);
      group.add(transom);
      for (const by of [sillY + 0.2, sillY + 0.34, sillY + 0.48]) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, segL - 0.1, 5), darkIronMat);
        bar.rotation.x = Math.PI * 0.5;
        bar.position.set(sx * (hW - 0.008), by, zMid);
        group.add(bar);
      }
    }
  };

  // Left wall (-X): solid continuous (right-hand traffic -> NO doors on left!)
  const wallStartZ = -hL + (opts.hasFrontWall ? (style === 'vintage' ? 0.35 : 0.2) : 0.05);
  const wallEndZ = hL - (opts.hasRearWall ? (style === 'vintage' ? 0.35 : 0.2) : 0.05);
  addLowerSeg(-1, wallStartZ, wallEndZ);
  addWindowBay(-1, wallStartZ, wallEndZ);

  // Right wall (+X): split around door openings!
  const sortedDoors = [...opts.doorPositionsZ].sort((a, b) => a - b);
  const doorBaseIdx = opts.doorIndexStart ?? 0;
  let cursor = wallStartZ;
  for (let di = 0; di < sortedDoors.length; di++) {
    const dz = sortedDoors[di];
    const doorIndex = doorBaseIdx + di;
    const d0 = dz - doorW * 0.5;
    const d1 = dz + doorW * 0.5;
    addLowerSeg(1, cursor, d0);
    addWindowBay(1, cursor, d0);

    // Door step well & vertical framing jambs sealing doorway opening tightly
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, doorW + 0.04), darkIronMat);
    step.position.set(hW - 0.14, floorY - 0.04, dz);
    const lowStep = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, doorW), darkIronMat);
    lowStep.position.set(hW - 0.12, floorY - 0.24, dz);
    group.add(step, lowStep);
    for (const jz of [d0, d1]) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.014, skirtH + winH + 0.06, 0.06), darkIronMat);
      jamb.position.set(hW - wallT * 0.5, floorY + (skirtH + winH) * 0.5, jz);
      group.add(jamb);
    }

    // Two tightly joined door leaves on +X (zero center slit & zero horizontal gap between lower/upper halves!)
    const leafW = doorW * 0.506;
    const lowH = skirtH + 0.06; // overlaps threshold below & mid-rail/upper frame above!
    const upH = winH + 0.04;
    const upMidY = sillY + winH * 0.5;
    const stileW = 0.072;
    const railH = 0.098;
    const innerGlassW = Math.max(0.12, leafW - stileW * 2);
    const innerGlassH = Math.max(0.24, upH - railH * 2);
    for (const side of [-1, 1] as const) {
      const leafGroup = new THREE.Group();
      const isSlide = style === 'vintage' || style === 'artic';
      const cz = isSlide ? side * leafW * 0.5 : -side * leafW * 0.5;

      const lowLeaf = new THREE.Mesh(
        new THREE.BoxGeometry(0.052, lowH, leafW),
        hasPatternLivery ? lowerMat : stripeMat
      );
      lowLeaf.position.set(0, floorY + skirtH * 0.5 + 0.01, cz);
      const leafOriginZ = isSlide ? dz : dz + side * (doorW * 0.5);
      mapLowerUV(lowLeaf, hW - 0.04, floorY + skirtH * 0.5 + 0.01, leafOriginZ + cz);
      leafGroup.add(lowLeaf);

      // Solid waist belt rail bridging lower & upper door halves seamlessly
      const midBelt = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.082, leafW), upperMat);
      midBelt.position.set(0, sillY, cz);
      leafGroup.add(midBelt);

      // 4-sided hollow perimeter window frame in upperMat (no solid opaque core blocking glass!)
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.052, railH, leafW), upperMat);
      topRail.position.set(0, upMidY + (upH - railH) * 0.5, cz);
      const botRail = new THREE.Mesh(new THREE.BoxGeometry(0.052, railH, leafW), upperMat);
      botRail.position.set(0, upMidY - (upH - railH) * 0.5, cz);
      const leftStile = new THREE.Mesh(new THREE.BoxGeometry(0.052, upH, stileW), upperMat);
      leftStile.position.set(0, upMidY, cz - (leafW - stileW) * 0.5);
      const rightStile = new THREE.Mesh(new THREE.BoxGeometry(0.052, upH, stileW), upperMat);
      rightStile.position.set(0, upMidY, cz + (leafW - stileW) * 0.5);

      // Full-height rubber meeting gasket firmly joining the left & right leaves at center seam
      const gasket = new THREE.Mesh(new THREE.BoxGeometry(0.062, skirtH + winH + 0.06, 0.028), darkIronMat);
      gasket.position.set(0.003, floorY + (skirtH + winH) * 0.5, cz - (isSlide ? side : -side) * (leafW * 0.5 - 0.004));
      const dGlass = new THREE.Mesh(
        new THREE.BoxGeometry(0.02, innerGlassH + 0.04, innerGlassW + 0.04),
        glassMat
      );
      dGlass.position.set(0.002, upMidY, cz);
      leafGroup.add(topRail, botRail, leftStile, rightStile, gasket, dGlass);

      const hingeZ = dz + side * (doorW * 0.5);
      const baseX = hW - 0.04;
      if (isSlide) {
        leafGroup.position.set(baseX + 0.012, 0, dz);
        doors.push({
          mesh: leafGroup,
          kind: 'slide',
          doorIndex,
          baseX: baseX + 0.012,
          baseZ: dz,
          slideDeltaZ: side * (leafW * 0.9),
          plugOutX: 0.068,
          stagger: side < 0 ? 0 : 0.055,
        });
      } else {
        leafGroup.position.set(baseX, 0, hingeZ);
        doors.push({
          mesh: leafGroup,
          kind: side < 0 ? 'fold_l' : 'fold_r',
          doorIndex,
          baseX,
          baseZ: hingeZ,
          slideDeltaZ: 0,
          stagger: side < 0 ? 0 : 0.055,
        });
      }
      group.add(leafGroup);
    }
    // Overhead exterior doorway indicator lamp (pulses amber while moving, green when open!)
    const indMat = new THREE.MeshStandardMaterial({
      color: '#4c3e24',
      emissive: '#ffaa22',
      emissiveIntensity: 0.08,
      roughness: 0.3,
    });
    const indLamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.06, 0.14), indMat);
    indLamp.position.set(hW + 0.008, headerY + 0.12, dz);
    indLamp.userData.noMerge = true;
    group.add(indLamp);
    doorIndicatorMats[doorIndex] = [indMat];
    cursor = d1;
  }
  addLowerSeg(1, cursor, wallEndZ);
  addWindowBay(1, cursor, wallEndZ);

  // Upper side fascia beams (above windows/doors)
  const fasciaH = roofY - headerY;
  for (const sx of [-1, 1]) {
    const fas = new THREE.Mesh(new THREE.BoxGeometry(wallT, fasciaH, wallEndZ - wallStartZ), upperMat);
    fas.position.set(sx * (hW - wallT * 0.5), headerY + fasciaH * 0.5, (wallStartZ + wallEndZ) * 0.5);
    fas.castShadow = true;
    group.add(fas);
  }

  // Optional subtle welded rust-repair patch on weathered СМЕ trailer or ТК-01К88 (ONLY on solid wall clear of ALL doorways!)
  if ((opts.extraPatch || style === 'ao88') && !hasPatternLivery) {
    const patchLen = 0.92;
    const patchHalf = patchLen * 0.5;
    const patchMat = new THREE.MeshStandardMaterial({ color: '#6b6d6b', roughness: 0.88 });
    // Find a solid right-side panel with generous margin from every door opening (never blocking door #2!)
    const solidSpans: [number, number][] = [];
    let sc = wallStartZ + 0.25;
    for (const dz of sortedDoors) {
      const a = dz - doorW * 0.5 - 0.22;
      if (a - sc >= patchLen) solidSpans.push([sc, a]);
      sc = dz + doorW * 0.5 + 0.22;
    }
    if (wallEndZ - 0.25 - sc >= patchLen) solidSpans.push([sc, wallEndZ - 0.25]);
    if (solidSpans.length > 0) {
      const chosen = solidSpans[solidSpans.length - 1];
      const pz = (chosen[0] + chosen[1]) * 0.5;
      if (pz - patchHalf >= chosen[0] && pz + patchHalf <= chosen[1]) {
        const patch = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.28, patchLen), patchMat);
        patch.position.set(hW + 0.006, floorY + 0.36, pz);
        group.add(patch);
      }
    }
    const patchL = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.28, patchLen), patchMat);
    patchL.position.set(-hW - 0.006, floorY + 0.42, -1.15);
    group.add(patchL);
  }

  // Roof structure (extends flush to front & rear end headers with zero overhang slit)
  const roofCore = new THREE.Mesh(
    new THREE.BoxGeometry(W - 0.04, 0.14, L - 0.12),
    roofMat
  );
  roofCore.position.y = roofY + 0.05;
  roofCore.castShadow = true;
  group.add(roofCore);

  // Arched upper roof crown (flatter profile on vintage so clerestory glass sits completely above crown!)
  const crownScaleY = style === 'ao88' ? 0.22 : style === 'vintage' ? 0.22 : 0.32;
  const crownGeo = new THREE.CylinderGeometry(
    W * 0.48,
    W * 0.48,
    L - 0.22,
    12,
    1,
    false,
    -Math.PI * 0.38,
    Math.PI * 0.76
  );
  crownGeo.rotateX(-Math.PI * 0.5);
  crownGeo.scale(1, crownScaleY, 1);
  const crown = new THREE.Mesh(crownGeo, roofMat);
  crown.position.y = roofY - 0.04;
  group.add(crown);

  let topRoofY = roofY + (style === 'ao88' ? 0.22 : style === 'vintage' ? 0.22 : 0.32);

  // Iconic framed clerestory monitor roof with real glowing/tinted transom glass on ТК-01!
  if (style === 'vintage') {
    const clW = 1.24;
    const clL = L - 2.3;
    const clBaseY = roofY + 0.17; // 3.21 m — cleanly above crown arch at x = ±0.62 (3.20 m)
    const clH = 0.3; // spans 3.21..3.51 m
    const clWinH = 0.19;
    const clWinMidY = clBaseY + clH * 0.5;
    // Flat dark monitor floor tray resting on crown peak (keeps clerestory glass 100% hollow & see-through!)
    const clFloor = new THREE.Mesh(
      new THREE.BoxGeometry(clW - 0.04, 0.03, clL - 0.04),
      darkIronMat
    );
    clFloor.position.y = clBaseY + 0.048;
    group.add(clFloor);
    // Lower sill curb & upper frieze molding
    const clSill = new THREE.Mesh(new THREE.BoxGeometry(clW + 0.02, 0.055, clL + 0.02), upperMat);
    clSill.position.y = clBaseY + 0.028;
    const clHead = new THREE.Mesh(new THREE.BoxGeometry(clW + 0.04, 0.055, clL + 0.04), upperMat);
    clHead.position.y = clBaseY + clH - 0.028;
    group.add(clSill, clHead);
    // Side clerestory glass strips + wooden mullions
    const clPanes = Math.max(6, Math.round(clL / 0.88));
    for (const sx of [-1, 1]) {
      const sGlass = new THREE.Mesh(new THREE.PlaneGeometry(clL - 0.06, clWinH), clerestoryGlassMat);
      sGlass.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      sGlass.position.set(sx * (clW * 0.5 - 0.015), clWinMidY, 0);
      group.add(sGlass);
      for (let i = 0; i <= clPanes; i++) {
        const mz = -clL * 0.5 + (i / clPanes) * clL;
        const mw = i === 0 || i === clPanes ? 0.08 : 0.048;
        const mul = new THREE.Mesh(new THREE.BoxGeometry(0.05, clWinH + 0.02, mw), upperMat);
        mul.position.set(sx * (clW * 0.5 - 0.012), clWinMidY, mz);
        group.add(mul);
      }
    }
    // Front & rear clerestory transom glass + slim center mullion
    for (const sz of [-1, 1]) {
      const eGlass = new THREE.Mesh(new THREE.PlaneGeometry(clW - 0.08, clWinH), clerestoryGlassMat);
      if (sz < 0) eGlass.rotation.y = Math.PI;
      eGlass.position.set(0, clWinMidY, sz * (clL * 0.5 - 0.015));
      group.add(eGlass);
      const eMul = new THREE.Mesh(new THREE.BoxGeometry(0.045, clWinH + 0.02, 0.05), upperMat);
      eMul.position.set(0, clWinMidY, sz * (clL * 0.5 - 0.012));
      group.add(eMul);
    }
    // Overhanging monitor roof cap
    const clTop = new THREE.Mesh(new THREE.BoxGeometry(clW + 0.2, 0.065, clL + 0.28), roofMat);
    clTop.position.y = clBaseY + clH + 0.03; // top at 3.57 m
    group.add(clTop);
    topRoofY = roofY + 0.53;
  } else if (style === 'ao88') {
    // Roof resistor banks
    for (const rz of [-2.2, 2.4]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 1.8), darkIronMat);
      box.position.set(0, roofY + 0.24, rz);
      group.add(box);
    }
  } else if (style === 'artic') {
    // Faded vintage roof advertising fascia strips on ТС-02
    const adTex = makeSignTexture('KARNAPUR TRAMWAYS', 'KTC · EST. 1889', '#d6c394', '#2c4649', '#8a4c2a', 512, 80);
    routeTextures.push(adTex);
    const adMat = new THREE.MeshStandardMaterial({ map: adTex, roughness: 0.85 });
    for (const sx of [-1, 1]) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, L * 0.58), adMat);
      board.position.set(sx * (hW - 0.16), roofY + 0.24, 0);
      group.add(board);
    }
  }

  // Detailed 3D salon interior (slatted benches/seats, stanchions, straps, partition, lamps & passengers!)
  const salon = populateStandardSalon(group, {
    length: L,
    width: W,
    floorY,
    ceilY: roofY - 0.02,
    style,
    hasFrontCab: opts.hasFrontCab,
    openFront: !opts.hasFrontWall,
    openRear: !opts.hasRearWall,
    hasInteriorLight: opts.hasInteriorLight,
    doorPositionsZ: sortedDoors,
    doorWidth: doorW,
    isPlayer: opts.isPlayer,
    seed: (parseInt(opts.fleetNum, 10) || 101) * 17 + doorBaseIdx * 113,
    tex,
  });

  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const taillightMats: THREE.MeshStandardMaterial[] = [];
  const headlightCones: THREE.Mesh[] = [];
  const wipers: THREE.Object3D[] = [];
  let headlightSpot: THREE.SpotLight | undefined;
  let controllerLever: THREE.Object3D | undefined;
  let speedNeedle: THREE.Object3D | undefined;
  let cabEyeLocal: THREE.Vector3 | undefined;

  const hlMat = new THREE.MeshStandardMaterial({
    color: '#fff2cc',
    emissive: '#ffd57a',
    emissiveIntensity: 0.2,
    roughness: 0.15,
  });
  const tlMat = new THREE.MeshStandardMaterial({
    color: '#6b1410',
    emissive: '#ff2b1c',
    emissiveIntensity: 0.6,
    roughness: 0.25,
  });
  headlightMats.push(hlMat);
  taillightMats.push(tlMat);

  // Build front end (-Z) or rear end (+Z)
  const buildEndCap = (isFront: boolean) => {
    const dir = isFront ? -1 : 1; // -1 = front (-Z), +1 = rear (+Z)
    const endZ = dir * hL;

    {
      // Vintage (TK-01), Articulated (TS-02), or Angular (AO-88) front/rear
      const apronZ = dir * (hL - 0.08);
      const apronW = style === 'ao88' ? W - 0.04 : W - 0.28;
      const apron = new THREE.Mesh(new THREE.BoxGeometry(apronW, skirtH, 0.14), lowerMat);
      apron.position.set(0, floorY + skirtH * 0.5, apronZ);
      mapLowerUV(apron);
      apron.castShadow = true;
      group.add(apron);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(apronW + 0.02, 0.11, 0.16), stripeMat);
      stripe.position.set(0, sillY - 0.1, apronZ);
      group.add(stripe);

      // Chamfered corner columns, corner quarter-glass & upper corner fascia (seals side-to-end gap!)
      const sideEndZ = isFront ? wallStartZ : wallEndZ;
      const cornerDepth = Math.abs(apronZ - sideEndZ);
      const endSashMat = style === 'vintage' ? woodMat : darkIronMat;
      for (const sx of [-1, 1]) {
        const cLow = new THREE.Mesh(new THREE.BoxGeometry(0.28, skirtH, cornerDepth + 0.12), lowerMat);
        cLow.position.set(sx * (hW - 0.14), floorY + skirtH * 0.5, dir * (hL - cornerDepth * 0.5 - 0.06));
        mapLowerUV(cLow);
        group.add(cLow);

        const cPil = new THREE.Mesh(new THREE.BoxGeometry(0.14, winH, 0.14), upperMat);
        cPil.position.set(sx * (apronW * 0.5 - 0.05), sillY + winH * 0.5, apronZ);
        group.add(cPil);

        // Angled quarter-panel bridging side pillar to front/rear corner pillar
        const ax = sx * (hW - wallT * 0.5);
        const az = sideEndZ;
        const bx = sx * (apronW * 0.5 - 0.04);
        const bz = apronZ;
        const span = Math.hypot(bx - ax, bz - az);
        if (span > 0.06) {
          const ang = Math.atan2(bx - ax, bz - az);
          const mx = (ax + bx) * 0.5;
          const mz = (az + bz) * 0.5;
          const qGlass = new THREE.Mesh(new THREE.BoxGeometry(0.022, winH, span), glassMat);
          qGlass.position.set(mx, sillY + winH * 0.5, mz);
          qGlass.rotation.y = ang;
          const qSill = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.042, span + 0.02), endSashMat);
          qSill.position.set(mx, sillY + 0.02, mz);
          qSill.rotation.y = ang;
          const qHead = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.042, span + 0.02), endSashMat);
          qHead.position.set(mx, headerY - 0.02, mz);
          qHead.rotation.y = ang;
          const qFas = new THREE.Mesh(new THREE.BoxGeometry(0.085, fasciaH + 0.04, span + 0.04), upperMat);
          qFas.position.set(mx, headerY + (fasciaH + 0.04) * 0.5, mz);
          qFas.rotation.y = ang;
          group.add(qGlass, qSill, qHead, qFas);
        }
      }

      // Slim central windshield divider mullion (only 3-pane vintage/artic; slim single on AO-88)
      if (style === 'vintage' || style === 'artic') {
        for (const sx of [-0.52, 0.52]) {
          const mul = new THREE.Mesh(new THREE.BoxGeometry(0.055, winH, 0.07), upperMat);
          mul.position.set(sx, sillY + winH * 0.5, apronZ);
          group.add(mul);
        }
      } else {
        const mul = new THREE.Mesh(new THREE.BoxGeometry(0.032, winH, 0.06), darkIronMat);
        mul.position.set(0, sillY + winH * 0.5, apronZ);
        group.add(mul);
      }

      // Front/rear windshield glass (full height with crisp sash trim)
      const ws = new THREE.Mesh(new THREE.PlaneGeometry(apronW - 0.08, winH), windshieldMat);
      ws.position.set(0, sillY + winH * 0.5, apronZ + dir * 0.02);
      if (isFront) ws.rotation.y = Math.PI;
      const wsSill = new THREE.Mesh(new THREE.BoxGeometry(apronW - 0.04, 0.042, 0.09), endSashMat);
      wsSill.position.set(0, sillY + 0.02, apronZ);
      const wsHead = new THREE.Mesh(new THREE.BoxGeometry(apronW - 0.04, 0.042, 0.09), endSashMat);
      wsHead.position.set(0, headerY - 0.02, apronZ);
      group.add(ws, wsSill, wsHead);

      // Upper header beam
      const hdr = new THREE.Mesh(new THREE.BoxGeometry(W - 0.06, fasciaH + 0.1, 0.18), upperMat);
      hdr.position.set(0, headerY + (fasciaH + 0.1) * 0.5, apronZ);
      group.add(hdr);

      // Heavy metal sun visor on front of AO-88 & vintage eyebrow
      if (isFront) {
        const visorD = style === 'ao88' ? 0.34 : 0.18;
        const visor = new THREE.Mesh(
          new THREE.BoxGeometry(apronW + 0.08, 0.05, visorD),
          style === 'ao88' ? rustTrimMat : upperMat
        );
        visor.position.set(0, headerY + 0.02, apronZ - visorD * 0.45);
        visor.rotation.x = 0.28;
        group.add(visor);
      }

      // Heavy continuous wrap-around bumper solidly joined to apron, underframe & corner panels (zero floating gap!)
      const bumpY = floorY - 0.01;
      const bumpH = 0.22;
      const bumpD = 0.32;
      const bump = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, bumpH, bumpD), darkIronMat);
      bump.position.set(0, bumpY, endZ + dir * 0.02); // spans inward past apron & underframe!
      group.add(bump);

      // Solid lower filler valance tying bumper bottom directly back into the underframe beam
      const bumpValance = new THREE.Mesh(
        new THREE.BoxGeometry(W - 0.08, 0.18, cornerDepth + 0.28),
        darkIronMat
      );
      bumpValance.position.set(0, floorY - 0.14, dir * (hL - (cornerDepth + 0.12) * 0.5));
      group.add(bumpValance);

      // Side wrap-around bumper returns connecting front/rear bumper cleanly to the side rocker panels
      for (const sx of [-1, 1]) {
        const wrapLen = cornerDepth + 0.28;
        const wrap = new THREE.Mesh(new THREE.BoxGeometry(0.14, bumpH, wrapLen), darkIronMat);
        wrap.position.set(sx * (hW - 0.04), bumpY, endZ - dir * (wrapLen * 0.5 - 0.16));
        group.add(wrap);
      }

      if (style === 'vintage' || style === 'artic') {
        // Classic cowcatcher fender firmly mounted to the bumper & underframe via 4 vertical/angled steel struts
        const fender = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.18, 0.36), rustTrimMat);
        fender.position.set(0, 0.28, endZ + dir * 0.14);
        fender.rotation.x = dir * 0.26;
        group.add(fender);

        for (const bx of [-0.74, -0.28, 0.28, 0.74]) {
          const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.44, 0.07), darkIronMat);
          strut.position.set(bx, 0.49, endZ + dir * 0.06);
          strut.rotation.x = dir * -0.18;
          group.add(strut);
        }
        const fendCross = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.06, 0.07), darkIronMat);
        fendCross.position.set(0, 0.46, endZ + dir * 0.08);
        group.add(fendCross);
      }

      if (isFront) {
        if (style === 'ao88') {
          // Twin rectangular headlamps
          for (const sx of [-0.62, 0.62]) {
            const housing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.1), darkIronMat);
            housing.position.set(sx, floorY + 0.38, endZ - 0.04);
            group.add(housing);
            const lens = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.13, 0.11), hlMat);
            lens.position.set(sx, floorY + 0.38, endZ - 0.05);
            group.add(lens);
          }
        } else if (style === 'artic') {
          // Twin vintage round headlamps
          for (const sx of [-0.54, 0.54]) {
            const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.12, 12), darkIronMat);
            housing.rotation.x = Math.PI * 0.5;
            housing.position.set(sx, floorY + 0.42, endZ - 0.04);
            group.add(housing);
            const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.13, 12), hlMat);
            lens.rotation.x = Math.PI * 0.5;
            lens.position.set(sx, floorY + 0.42, endZ - 0.05);
            group.add(lens);
          }
        } else {
          // Classic TK-01 iconic SINGLE large central brass headlamp!
          const brass = new THREE.MeshStandardMaterial({ color: '#9c7d3c', metalness: 0.78, roughness: 0.38 });
          const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.16, 14), brass);
          housing.rotation.x = Math.PI * 0.5;
          housing.position.set(0, floorY + 0.44, endZ - 0.06);
          group.add(housing);
          const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.17, 14), hlMat);
          lens.rotation.x = Math.PI * 0.5;
          lens.position.set(0, floorY + 0.44, endZ - 0.07);
          group.add(lens);
        }

        // Front destination signboard on upper fascia
        const destTex = makeSignTexture(
          opts.routeNum,
          opts.routeText,
          '#1b1a17',
          '#f2dfaa',
          '#b58d42',
          320,
          96
        );
        routeTextures.push(destTex);
        const destPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(1.18, 0.32),
          new THREE.MeshStandardMaterial({
            map: destTex,
            emissiveMap: destTex,
            emissive: '#ffcf78',
            emissiveIntensity: 0.55,
          })
        );
        destPlane.rotation.y = Math.PI;
        destPlane.position.set(0, headerY + 0.2, apronZ - 0.11);
        group.add(destPlane);
      } else {
        for (const sx of [-0.62, 0.62]) {
          const tl = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 10), tlMat);
          tl.rotation.x = Math.PI * 0.5;
          tl.position.set(sx, floorY + 0.44, endZ + 0.03);
          group.add(tl);
        }
      }
    }

    // Fleet number plate on nose & tail
    const fnTex = makeSignTexture(opts.fleetNum, '', '#1f1c18', '#efe0b8', '#a17c42', 128, 64);
    routeTextures.push(fnTex);
    const fnPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.2),
      new THREE.MeshStandardMaterial({ map: fnTex, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
    );
    if (isFront) fnPlate.rotation.y = Math.PI;
    // On single-headlamp vintage fronts (ТК-01 & СМЕ), the central headlamp sits at (0, floorY+0.44, r=0.21);
    // mount the fleet-number plate on the open starboard apron face below the belt stripe so it is never occluded.
    const fnX = isFront && style === 'vintage' ? 0.58 : 0;
    const fnY = isFront && style === 'vintage' ? floorY + 0.44 : isFront && style === 'artic' ? floorY + 0.46 : floorY + 0.56;
    fnPlate.position.set(fnX, fnY, dir * (hL - 0.004));
    group.add(fnPlate);

    // Wipers, side mirrors, headlight beam cones, and 3D Driver Cab interior on lead front!
    if (isFront && opts.hasFrontCab) {
      // Sweeping wiper blade(s)
      const wiperXs = style === 'vintage' ? [0] : [-0.36, 0.36];
      const wz = -hL + 0.04;
      for (const wx of wiperXs) {
        const wPivot = new THREE.Group();
        wPivot.position.set(wx, headerY - 0.04, wz);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.58, 0.025), darkIronMat);
        blade.position.y = -0.29;
        wPivot.add(blade);
        group.add(wPivot);
        wipers.push(wPivot);
      }

      // Side-view mirrors mounted squarely to the front side-window pillars (z = wallStartZ)
      const mirrorGlassMat = new THREE.MeshStandardMaterial({
        color: '#a8b8c2',
        metalness: 0.92,
        roughness: 0.08,
      });
      const mirFwdZ = style === 'vintage' ? 0.16 : 0.1;
      for (const sx of [-1, 1] as const) {
        addPillarSideMirror(
          group,
          sx,
          hW,
          wallStartZ,
          headerY,
          sx > 0 ? 0.29 : 0.24,
          mirFwdZ,
          darkIronMat,
          mirrorGlassMat,
          0.3
        );
      }

      // Playable 3D Driver Cab Dashboard
      const dashZ = -hL + 0.42;
      const dashMat = new THREE.MeshStandardMaterial({
        color: '#3d3328',
        roughness: 0.8,
        metalness: 0.25,
      });
      const desk = new THREE.Mesh(new THREE.BoxGeometry(W - 0.52, 0.28, 0.52), dashMat);
      desk.position.set(0, sillY - 0.12, dashZ);
      group.add(desk);

      // Sloped gauge panel
      const gaugeTex = makeSignTexture('0  20  40  60', 'КМ/Ч', '#181a18', '#e8d9a8', '#8a764c', 256, 128);
      routeTextures.push(gaugeTex);
      const gauge = new THREE.Mesh(
        new THREE.PlaneGeometry(0.38, 0.19),
        new THREE.MeshStandardMaterial({
          map: gaugeTex,
          emissiveMap: gaugeTex,
          emissive: '#f5be5b',
          emissiveIntensity: 0.45,
        })
      );
      gauge.position.set(0, sillY + 0.04, dashZ + 0.12);
      gauge.rotation.x = -0.68;
      group.add(gauge);

      const needlePivot = new THREE.Group();
      needlePivot.position.set(0, sillY + 0.02, dashZ + 0.13);
      needlePivot.rotation.x = -0.68;
      const needle = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.11, 0.008),
        new THREE.MeshBasicMaterial({ color: '#e63926' })
      );
      needle.position.y = 0.04;
      needlePivot.add(needle);
      group.add(needlePivot);
      speedNeedle = needlePivot;

      // Moving master controller lever (brass handle on left of desk)
      const leverBase = new THREE.Group();
      leverBase.position.set(-0.42, sillY + 0.03, dashZ + 0.06);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.08, 12), darkIronMat);
      leverBase.add(drum);
      const armPivot = new THREE.Group();
      armPivot.position.y = 0.05;
      const handle = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.04, 0.24),
        new THREE.MeshStandardMaterial({ color: '#c49d4b', metalness: 0.85, roughness: 0.3 })
      );
      handle.position.z = 0.1;
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.12, 8), woodMat);
      knob.position.set(0, 0.07, 0.2);
      armPivot.add(handle, knob);
      leverBase.add(armPivot);
      group.add(leverBase);
      controllerLever = armPivot;

      // Small route card tucked behind lower-right corner of windshield
      const cardTex = makeSignTexture(`№${opts.routeNum}`, 'КАРНАПУР', '#e8dcc0', '#8f2419', '#2b545c', 128, 72);
      routeTextures.push(cardTex);
      const card = new THREE.Mesh(
        new THREE.PlaneGeometry(0.28, 0.16),
        new THREE.MeshStandardMaterial({ map: cardTex, roughness: 0.8, side: THREE.DoubleSide })
      );
      card.position.set(0.56, sillY + 0.1, dashZ - 0.1);
      card.rotation.y = Math.PI - 0.12;
      group.add(card);

      // Driver eye position (clear unobstructed forward view!)
      cabEyeLocal = new THREE.Vector3(0, sillY + 0.56, dashZ + 0.54);
    }
  };

  // Framed hollow gangway portal around open articulated ends so the bellows walk-through has no daylight slits
  const buildOpenPortal = (isFront: boolean) => {
    const dir = isFront ? -1 : 1;
    const pz = dir * (hL - 0.06);
    const jambW = 0.28;
    const totalH = roofY - floorY;
    for (const sx of [-1, 1]) {
      const jambLow = new THREE.Mesh(new THREE.BoxGeometry(jambW, skirtH, 0.14), lowerMat);
      jambLow.position.set(sx * (hW - jambW * 0.5), floorY + skirtH * 0.5, pz);
      group.add(jambLow);
      const jambUp = new THREE.Mesh(new THREE.BoxGeometry(jambW, totalH - skirtH, 0.14), upperMat);
      jambUp.position.set(sx * (hW - jambW * 0.5), floorY + skirtH + (totalH - skirtH) * 0.5, pz);
      group.add(jambUp);
      // Inner rubber gangway trim lining the doorway jamb
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.05, totalH - 0.26, 0.16), darkIronMat);
      trim.position.set(sx * (hW - jambW), floorY + (totalH - 0.26) * 0.5 + 0.04, pz);
      group.add(trim);
    }
    const headerH = roofY - headerY + 0.06;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(W - jambW * 2 + 0.04, headerH, 0.14), upperMat);
    lintel.position.set(0, roofY - headerH * 0.5, pz);
    group.add(lintel);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(W - jambW * 2 + 0.04, 0.06, 0.16), darkIronMat);
    sill.position.set(0, floorY + 0.02, pz);
    group.add(sill);
  };

  if (opts.hasFrontWall) buildEndCap(true);
  else buildOpenPortal(true);
  if (opts.hasRearWall) buildEndCap(false);
  else buildOpenPortal(false);

  // Uniform metric carbody-space UVs so grime/rust never stretches on short vs long panels or doors
  applyCarMetricUVs(group, [
    ...(!hasPatternLivery
      ? [{ mats: new Set<THREE.Material>([lowerMat]), tileU: 2.6, yMin: floorY, yMax: sillY, vMin: 0.004, vMax: 0.996 }]
      : []),
    { mats: new Set<THREE.Material>([upperMat, stripeMat]), tileU: 2.6, yMin: floorY, yMax: roofY, vMin: 0.34, vMax: 0.996 },
    { mats: new Set<THREE.Material>([roofMat, rustTrimMat, woodMat]), tileU: 2.2, tileV: 2.2 },
  ]);

  // Reworked layered lighting rig (soft volumetric cones, ground pools, halos, curve-aimed SpotLights & salon spill)
  const headLampXs =
    opts.hasFrontCab && opts.hasFrontWall
      ? style === 'ao88'
        ? [-0.62, 0.62]
        : style === 'artic'
          ? [-0.54, 0.54]
          : [0]
      : [];
  const lightRig = createTramLightRig({
    headLampXs,
    headLampY: floorY + (style === 'ao88' ? 0.38 : 0.43),
    headLampZ: -hL - (style === 'vintage' ? 0.08 : 0.06),
    tailLampXs: opts.hasRearWall ? [-0.62, 0.62] : [],
    tailLampY: floorY + 0.44,
    tailLampZ: hL + 0.05,
    beamColor: style === 'ao88' ? '#ffe8bd' : style === 'artic' ? '#ffde9c' : '#ffd68a',
    haloColor: style === 'ao88' ? '#fff2d6' : '#ffe6b0',
    salonSpillColor: '#ffd48a',
    carLength: L - 0.8,
    carHalfWidth: hW,
    hasFrontCab: Boolean(opts.hasFrontCab && opts.hasFrontWall),
    hasRearEnd: Boolean(opts.hasRearWall),
    isPlayer: opts.isPlayer,
  });
  group.add(lightRig.root);

  return {
    group,
    length: L,
    width: W,
    frontBogieIdx,
    rearBogieIdx,
    frontBogieLocalZ,
    rearBogieLocalZ,
    doors,
    wipers,
    controllerLever,
    speedNeedle,
    headlightMats,
    taillightMats,
    salonMats: [salonMat],
    doorIndicatorMats,
    salon,
    headlightSpot,
    headlightCones,
    lightRig,
    beacons: [],
    cabEyeLocal,
    rearPortalLocalZ: hL - 0.04,
    frontPortalLocalZ: -hL + 0.04,
  };
}

/**
 * Helper constructing a rotating amber emergency beacon dome with spinning reflector
 * and optional PointLight (enabled for the player tram).
 */
function createAmberBeacon(
  x: number,
  y: number,
  z: number,
  phaseOffset: number,
  withLight: boolean,
  baseMat: THREE.Material
): { group: THREE.Group; rig: BeaconRig } {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.07, 12), baseMat);
  base.position.y = 0.035;
  group.add(base);

  const domeMat = new THREE.MeshStandardMaterial({
    color: '#d97a12',
    emissive: '#ff9500',
    emissiveIntensity: 0.9,
    roughness: 0.22,
    metalness: 0.08,
    transparent: true,
    opacity: 0.86,
  });
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 0.17, 12), domeMat);
  dome.position.y = 0.15;
  group.add(dome);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), domeMat);
  cap.position.y = 0.235;
  group.add(cap);

  // Protective wire cage rings around beacon dome
  const cageMat = new THREE.MeshStandardMaterial({ color: '#2b2622', roughness: 0.85, metalness: 0.6 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.21, 4), cageMat);
    wire.position.set(Math.cos(a) * 0.11, 0.17, Math.sin(a) * 0.11);
    group.add(wire);
  }

  // Spinning bright inner reflector vane
  const rotor = new THREE.Group();
  rotor.position.y = 0.155;
  const vane = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.11, 0.02),
    new THREE.MeshBasicMaterial({ color: '#ffe58a' })
  );
  vane.position.z = -0.04;
  rotor.add(vane);
  group.add(rotor);

  let light: THREE.PointLight | undefined;
  if (withLight) {
    light = new THREE.PointLight('#ff9d1c', 1.8, 12, 1.8);
    light.position.y = 0.28;
    group.add(light);
  }

  return { group, rig: { domeMat, rotor, light, phaseOffset } };
}

/**
 * Adds a diagonal steel strut connecting two local 3D points (for tower X-bracing).
 */
function addStrut(
  parent: THREE.Object3D,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  thickness: number,
  mat: THREE.Material
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.01) return;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, len, thickness), mat);
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  const dir = new THREE.Vector3(dx, dy, dz).normalize();
  mesh.quaternion.setFromUnitVectors(WORLD_UP, dir);
  parent.add(mesh);
}

/**
 * Adds a bracketed exterior side-view mirror anchored squarely into a solid
 * vertical corner/window pillar (z = mountZ) rather than floating on window glass.
 */
function addPillarSideMirror(
  parent: THREE.Group,
  sx: -1 | 1,
  wallOuterX: number,
  mountZ: number,
  headerY: number,
  outX: number,
  forwardZ: number,
  ironMat: THREE.Material,
  glassMat: THREE.Material,
  mirH = 0.3
): void {
  const yTop = headerY - 0.14;
  const yBot = headerY - 0.6;
  const xAnchor = sx * (wallOuterX - 0.02); // embedded 2 cm into the solid vertical pillar
  const xFlange = sx * (wallOuterX + 0.004);
  const xMir = sx * (wallOuterX + outX);
  const zMir = mountZ - forwardZ;
  const yMirTop = yTop - 0.04;
  const yMirBot = yMirTop - (mirH + 0.08);
  const yMirMid = (yMirTop + yMirBot) * 0.5;

  // Two compact mounting plates seated on the pillar face (0.064 m fits well inside pillarW = 0.14 m)
  for (const py of [yTop, yBot]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.068, 0.064), ironMat);
    plate.position.set(xFlange, py, mountZ);
    parent.add(plate);
  }
  // Upper arm, lower bracing strut, and vertical mirror post
  addStrut(parent, xAnchor, yTop, mountZ, xMir, yMirTop, zMir, 0.022, ironMat);
  addStrut(parent, xAnchor, yBot, mountZ, xMir, yMirBot, zMir, 0.02, ironMat);
  addStrut(parent, xMir, yMirBot - 0.02, zMir, xMir, yMirTop + 0.02, zMir, 0.02, ironMat);

  // Mirror housing oriented toward the driver (+Z, angled slightly inward) with reflective glass
  const head = new THREE.Group();
  head.position.set(xMir + sx * 0.02, yMirMid, zMir);
  head.rotation.y = -sx * 0.24;
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.14, mirH, 0.048), ironMat);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.114, mirH - 0.03), glassMat);
  face.position.z = 0.026;
  head.add(housing, face);
  parent.add(head);
}

function createWorkerFigure(helmetColor: string): { group: THREE.Group; arm: THREE.Group } {
  const fig = new THREE.Group();
  const suitMat = new THREE.MeshStandardMaterial({ color: '#2b3238', roughness: 0.9 });
  const vestMat = new THREE.MeshStandardMaterial({ color: '#e65a17', roughness: 0.72 });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: '#f0f0c8',
    emissive: '#e8e89a',
    emissiveIntensity: 0.25,
    roughness: 0.5,
  });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#9c6e4e', roughness: 0.85 });
  const hatMat = new THREE.MeshStandardMaterial({ color: helmetColor, roughness: 0.55 });

  // Legs
  for (const sx of [-0.1, 0.1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.78, 0.16), suitMat);
    leg.position.set(sx, 0.39, 0);
    leg.castShadow = true;
    fig.add(leg);
  }
  // Torso with high-vis orange vest & reflective band
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.56, 0.22), vestMat);
  torso.position.set(0, 1.06, 0);
  torso.castShadow = true;
  fig.add(torso);
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.24), stripeMat);
  band.position.set(0, 0.98, 0);
  fig.add(band);

  // Head & hard hat
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), skinMat);
  head.position.set(0, 1.48, 0);
  fig.add(head);
  const hat = new THREE.Mesh(
    new THREE.SphereGeometry(0.145, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hatMat
  );
  hat.position.set(0, 1.5, 0);
  fig.add(hat);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 10), hatMat);
  brim.position.set(0, 1.5, -0.02);
  fig.add(brim);

  // Static left arm
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.48, 0.12), suitMat);
  leftArm.position.set(-0.27, 1.08, -0.04);
  leftArm.rotation.x = 0.25;
  fig.add(leftArm);

  // Animated right working arm with insulated tool/torch wand
  const arm = new THREE.Group();
  arm.position.set(0.26, 1.28, 0);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.48, 0.12), suitMat);
  rightArm.position.set(0, -0.22, -0.06);
  rightArm.rotation.x = 0.4;
  const wand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.34, 6),
    new THREE.MeshStandardMaterial({ color: '#d8c57a', roughness: 0.4, metalness: 0.6 })
  );
  wand.position.set(0, -0.38, -0.2);
  wand.rotation.x = Math.PI * 0.35;
  arm.add(rightArm, wand);
  fig.add(arm);

  return { group: fig, arm };
}

/**
 * Builds the СВ-04 (Служебный) 1961 KTC emergency catenary-tower & flatbed rail-repair tramcar.
 * Dimensions: 11.8 × 2.38 m; bogies at offsets [2.3, 9.5] -> local Z = -3.6 / +3.6.
 */
function buildServiceCar(
  spec: TramSpec,
  routeNum: string,
  isPlayer: boolean,
  tex: TextureLibrary,
  routeTextures: THREE.Texture[],
  livery?: TramLivery
): CarRig {
  const group = new THREE.Group();
  const L = 11.8;
  const W = 2.38;
  const hL = L * 0.5;
  const hW = W * 0.5;
  const floorY = 0.8;
  const sillY = 1.62;
  const headerY = 2.72;
  const roofY = 3.04;

  const lv = livery ?? getDefaultLivery(spec);
  const yellowMat = makePaintedMat(lv.primary, tex, 0.72, 0.14);
  const charcoalMat = makePaintedMat(lv.secondary, tex, 0.8, 0.25);
  const stripeMat = makePaintedMat(lv.stripe, tex, 0.76, 0.18);
  const roofMat = new THREE.MeshStandardMaterial({
    color: lv.roof || '#464139',
    map: tex.rustMetal,
    roughness: 0.92,
    metalness: 0.34,
  });
  const rustMat = new THREE.MeshStandardMaterial({
    color: '#5a321c',
    map: tex.rustMetal,
    roughness: 0.93,
    metalness: 0.45,
  });
  const darkIronMat = new THREE.MeshStandardMaterial({
    color: '#23201c',
    roughness: 0.84,
    metalness: 0.62,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: '#6e5236',
    map: tex.sleeperWood,
    roughness: 0.88,
  });
  const sleeperMat = new THREE.MeshStandardMaterial({
    color: '#3f3023',
    map: tex.sleeperWood,
    roughness: 0.95,
  });
  const copperMat = new THREE.MeshStandardMaterial({
    color: '#6b472b',
    roughness: 0.68,
    metalness: 0.55,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#889c98',
    roughness: 0.14,
    metalness: 0.22,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const windshieldMat = new THREE.MeshStandardMaterial({
    color: '#9eb0aa',
    roughness: 0.16,
    metalness: 0.16,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const hlMat = new THREE.MeshStandardMaterial({
    color: '#fff1c9',
    emissive: '#ffcf6b',
    emissiveIntensity: 0.15,
    roughness: 0.2,
  });
  const tlMat = new THREE.MeshStandardMaterial({
    color: '#8a1814',
    emissive: '#ff2b1c',
    emissiveIntensity: 0.45,
    roughness: 0.3,
  });
  const salonMat = new THREE.MeshStandardMaterial({
    color: '#efe0b2',
    emissive: '#ffca72',
    emissiveIntensity: 0.1,
    roughness: 0.4,
  });

  const hazardTexFront = makeHazardTexture(4);
  routeTextures.push(hazardTexFront);
  const hazardMat = new THREE.MeshStandardMaterial({
    map: hazardTexFront,
    roughness: 0.78,
    metalness: 0.18,
  });

  // ── 1. Riveted steel flatbed chassis & wooden plank deck ──────────────
  const underBeam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.3, L - 0.2), darkIronMat);
  underBeam.position.y = floorY - 0.15;
  underBeam.castShadow = true;
  group.add(underBeam);

  for (const sx of [-1, 1]) {
    const channel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, L - 0.12), charcoalMat);
    channel.position.set(sx * (hW - 0.05), floorY - 0.12, 0);
    group.add(channel);
    const rustEdge = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.07, L - 0.14), rustMat);
    rustEdge.position.set(sx * (hW - 0.05), floorY - 0.22, 0);
    group.add(rustEdge);
  }

  // Underframe air compressor cylinder & battery/resistor equipment box
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.35, 10), rustMat);
  tank.rotation.x = Math.PI * 0.5;
  tank.position.set(-0.76, floorY - 0.34, 0.15);
  group.add(tank);
  const battBox = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.38, 1.65), charcoalMat);
  battBox.position.set(0.76, floorY - 0.36, 0.1);
  group.add(battBox);

  // Full-length weathered wooden deck
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W - 0.06, 0.09, L - 0.14), woodMat);
  deck.position.y = floorY;
  deck.receiveShadow = true;
  group.add(deck);

  // Hazard-striped front & rear bumpers + front rail-sweeper plow
  for (const dir of [-1, 1]) {
    const bump = new THREE.Mesh(new THREE.BoxGeometry(W + 0.02, 0.22, 0.2), hazardMat);
    bump.position.set(0, floorY - 0.02, dir * (hL - 0.02));
    bump.castShadow = true;
    group.add(bump);
  }
  // Slanted rusted rail-sweeper plow beneath front bumper
  const plow = new THREE.Mesh(new THREE.BoxGeometry(W * 0.86, 0.28, 0.14), rustMat);
  plow.position.set(0, floorY - 0.36, -hL + 0.08);
  plow.rotation.x = 0.42;
  group.add(plow);
  for (let i = -3; i <= 3; i++) {
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, 0.06), darkIronMat);
    tooth.position.set(i * 0.28, floorY - 0.44, -hL - 0.01);
    group.add(tooth);
  }

  // ── 2. Enclosed weathered ochre-yellow front cab (z ∈ [-5.8, -1.6]) ───
  const cabZ0 = -5.8;
  const cabZ1 = -1.6;
  const cabL = cabZ1 - cabZ0; // 4.2m
  const cabZc = (cabZ0 + cabZ1) * 0.5; // -3.7m
  const cabW = 2.34;
  const cabHW = cabW * 0.5;
  const wallT = 0.08;
  const skirtH = sillY - floorY;
  const winH = headerY - sillY;
  const fasciaH = roofY - headerY;

  const addCabWallSeg = (sx: number, z0: number, z1: number, withWindow: boolean) => {
    const segL = z1 - z0;
    if (segL < 0.08) return;
    const zc = (z0 + z1) * 0.5;
    const x = sx * (cabHW - wallT * 0.5);
    const low = new THREE.Mesh(new THREE.BoxGeometry(wallT, skirtH, segL), yellowMat);
    low.position.set(x, floorY + skirtH * 0.5, zc);
    low.castShadow = true;
    group.add(low);

    const band = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.02, 0.14, segL), stripeMat);
    band.position.set(x, sillY - 0.11, zc);
    group.add(band);

    const rust = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.018, 0.11, segL), rustMat);
    rust.position.set(x, floorY + 0.06, zc);
    group.add(rust);

    if (withWindow && segL > 0.45) {
      const bays = Math.max(1, Math.round(segL / 1.25));
      const bL = segL / bays;
      for (let i = 0; i <= bays; i++) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(wallT, winH, 0.14), charcoalMat);
        pil.position.set(x, sillY + winH * 0.5, z0 + i * bL);
        pil.castShadow = true;
        group.add(pil);
      }
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(segL - 0.1, winH - 0.06), glassMat);
      gl.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      gl.position.set(sx * (cabHW - 0.03), sillY + winH * 0.5, zc);
      group.add(gl);
    } else {
      const solidUp = new THREE.Mesh(new THREE.BoxGeometry(wallT, winH, segL), charcoalMat);
      solidUp.position.set(x, sillY + winH * 0.5, zc);
      solidUp.castShadow = true;
      group.add(solidUp);
    }
  };

  // Left cab wall (-X): solid continuous, NO door (right-hand traffic!)
  addCabWallSeg(-1, cabZ0 + 0.06, cabZ1 - 0.06, true);

  // Right cab wall (+X): single sliding door centered at z = -2.45, width 0.94m
  const doorZ = -2.45;
  const doorW = 0.94;
  addCabWallSeg(1, cabZ0 + 0.06, doorZ - doorW * 0.5, true);
  addCabWallSeg(1, doorZ + doorW * 0.5, cabZ1 - 0.06, false);

  // Upper fascia band over both cab sides
  for (const sx of [-1, 1]) {
    const fas = new THREE.Mesh(new THREE.BoxGeometry(wallT, fasciaH, cabL - 0.08), yellowMat);
    fas.position.set(sx * (cabHW - wallT * 0.5), headerY + fasciaH * 0.5, cabZc);
    group.add(fas);
  }

  // Right-side step well, exterior sliding track rail & single sliding steel door leaf
  const step = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, doorW), darkIronMat);
  step.position.set(cabHW - 0.14, floorY - 0.2, doorZ);
  group.add(step);
  const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 2.0), darkIronMat);
  railBar.position.set(cabHW + 0.03, headerY - 0.01, doorZ - 0.45);
  group.add(railBar);

  const doorGroup = new THREE.Group();
  const doorLow = new THREE.Mesh(new THREE.BoxGeometry(0.052, skirtH + 0.04, doorW - 0.02), yellowMat);
  doorLow.position.y = floorY + skirtH * 0.5;
  const doorBand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, doorW - 0.02), stripeMat);
  doorBand.position.y = sillY - 0.11;
  const doorSill = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.12, doorW - 0.02), charcoalMat);
  doorSill.position.y = sillY + 0.03;
  const doorUpL = new THREE.Mesh(new THREE.BoxGeometry(0.052, winH + 0.04, 0.14), charcoalMat);
  doorUpL.position.set(0, sillY + winH * 0.5, -doorW * 0.41);
  const doorUpR = doorUpL.clone();
  doorUpR.position.z = doorW * 0.41;
  const doorGlass = new THREE.Mesh(new THREE.PlaneGeometry(doorW - 0.24, winH - 0.04), glassMat);
  doorGlass.rotation.y = Math.PI * 0.5;
  doorGlass.position.set(0.01, sillY + winH * 0.5, 0);
  const doorTop = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.12, doorW - 0.02), charcoalMat);
  doorTop.position.y = headerY - 0.05;
  doorGroup.add(doorLow, doorBand, doorSill, doorUpL, doorUpR, doorGlass, doorTop);
  doorGroup.position.set(cabHW + 0.015, 0, doorZ);
  group.add(doorGroup);

  const doors: DoorLeafRig[] = [
    { mesh: doorGroup, kind: 'slide', doorIndex: 0, baseX: cabHW + 0.015, baseZ: doorZ, slideDeltaZ: -0.92, plugOutX: 0.052 },
  ];

  // Rear cab bulkhead (z = -1.6) with small barred rear observation window
  const bulkLow = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.04, skirtH, wallT), yellowMat);
  bulkLow.position.set(0, floorY + skirtH * 0.5, cabZ1);
  bulkLow.castShadow = true;
  group.add(bulkLow);
  const bulkFas = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.04, fasciaH, wallT), yellowMat);
  bulkFas.position.set(0, headerY + fasciaH * 0.5, cabZ1);
  group.add(bulkFas);
  for (const sx of [-1, 1]) {
    const bulkSide = new THREE.Mesh(new THREE.BoxGeometry(0.68, winH, wallT), charcoalMat);
    bulkSide.position.set(sx * (cabHW - 0.36), sillY + winH * 0.5, cabZ1);
    group.add(bulkSide);
  }
  const bulkGlass = new THREE.Mesh(new THREE.PlaneGeometry(cabW - 1.4, winH - 0.1), glassMat);
  bulkGlass.position.set(0, sillY + winH * 0.5, cabZ1);
  group.add(bulkGlass);
  for (let i = -2; i <= 2; i++) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, winH - 0.06, 5), darkIronMat);
    bar.position.set(i * 0.18, sillY + winH * 0.5, cabZ1 + 0.045);
    group.add(bar);
  }

  // Front cab nose wall (z = -5.8)
  const frontLow = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.04, skirtH, wallT + 0.02), yellowMat);
  frontLow.position.set(0, floorY + skirtH * 0.5, cabZ0);
  frontLow.castShadow = true;
  group.add(frontLow);
  const frontBand = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.14, wallT + 0.04), stripeMat);
  frontBand.position.set(0, sillY - 0.11, cabZ0);
  group.add(frontBand);
  const frontFas = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.04, fasciaH, wallT + 0.02), yellowMat);
  frontFas.position.set(0, headerY + fasciaH * 0.5, cabZ0);
  group.add(frontFas);

  // Corner & flanking windshield pillars (leave center x=0 unobstructed for driver view!)
  for (const sx of [-1, 1]) {
    const aPil = new THREE.Mesh(new THREE.BoxGeometry(0.14, winH, 0.14), charcoalMat);
    aPil.position.set(sx * (cabHW - 0.08), sillY + winH * 0.5, cabZ0 + 0.04);
    group.add(aPil);
    const subPil = new THREE.Mesh(new THREE.BoxGeometry(0.06, winH, 0.06), charcoalMat);
    subPil.position.set(sx * 0.66, sillY + winH * 0.5, cabZ0 + 0.02);
    group.add(subPil);
  }
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(cabW - 0.24, winH - 0.06), windshieldMat);
  ws.position.set(0, sillY + winH * 0.5, cabZ0 + 0.02);
  group.add(ws);

  // Industrial slanted sun visor over windshield
  const visor = new THREE.Mesh(new THREE.BoxGeometry(cabW + 0.04, 0.06, 0.36), charcoalMat);
  visor.position.set(0, headerY + 0.05, cabZ0 - 0.15);
  visor.rotation.x = 0.3;
  group.add(visor);

  // Front destination/service board: С-04 · СЛУЖЕБНЫЙ
  const signTex = makeSignTexture('С-04 · СЛУЖЕБНЫЙ', 'АВАРИЙНАЯ БРИГАДА KTC', '#1c1a16', '#ffd24c', '#b88826', 512, 112);
  routeTextures.push(signTex);
  const signBoard = new THREE.Mesh(
    new THREE.PlaneGeometry(1.66, 0.27),
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: '#ffbe3d',
      emissiveIntensity: 0.42,
      roughness: 0.6,
    })
  );
  signBoard.position.set(0, headerY + fasciaH * 0.55, cabZ0 - 0.06);
  signBoard.rotation.y = Math.PI;
  group.add(signBoard);

  // Fleet stencil on front apron & rear tailboard (reflects custom livery fleetNumber!)
  const srvFleet = (livery?.fleetNumber || spec.fleetNumbers[0] || 'С-04').trim();
  const fnTex = makeSignTexture(`№ ${srvFleet}`, 'КАРНАПУР', '#24211c', '#f0cf70', '#8f6b1c', 192, 84);
  routeTextures.push(fnTex);
  const fnMat = new THREE.MeshStandardMaterial({ map: fnTex, roughness: 0.8 });
  const fnPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.2), fnMat);
  fnPlate.position.set(0, floorY + 0.48, cabZ0 - 0.06);
  fnPlate.rotation.y = Math.PI;
  const fnRear = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.19), fnMat);
  fnRear.position.set(0, floorY + 0.28, hL + 0.055);
  group.add(fnPlate, fnRear);

  // Twin caged round headlamps
  for (const sx of [-0.68, 0.68]) {
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.14, 12), darkIronMat);
    housing.rotation.x = Math.PI * 0.5;
    housing.position.set(sx, floorY + 0.42, cabZ0 - 0.06);
    group.add(housing);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 12), hlMat);
    lens.rotation.x = Math.PI * 0.5;
    lens.position.set(sx, floorY + 0.42, cabZ0 - 0.12);
    group.add(lens);
    for (const ang of [0, Math.PI * 0.5]) {
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.015, 0.015), darkIronMat);
      guard.rotation.z = ang;
      guard.position.set(sx, floorY + 0.42, cabZ0 - 0.155);
      group.add(guard);
    }
  }

  // Wipers & side mirrors
  const wipers: THREE.Object3D[] = [];
  for (const wx of [-0.34, 0.34]) {
    const wPivot = new THREE.Group();
    wPivot.position.set(wx, headerY - 0.04, cabZ0 - 0.04);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.56, 0.025), darkIronMat);
    blade.position.y = -0.28;
    wPivot.add(blade);
    group.add(wPivot);
    wipers.push(wPivot);
  }
  const mirrorGlassMat = new THREE.MeshStandardMaterial({
    color: '#a8b8c2',
    metalness: 0.92,
    roughness: 0.08,
  });
  for (const sx of [-1, 1] as const) {
    addPillarSideMirror(
      group,
      sx,
      cabHW,
      cabZ0 + 0.06,
      headerY,
      sx > 0 ? 0.29 : 0.24,
      0.14,
      darkIronMat,
      mirrorGlassMat,
      0.32
    );
  }

  // Playable 3D Cab interior (dash, gauge, speed needle, controller lever, dome lamp)
  const dashZ = cabZ0 + 0.42;
  const dashMat = new THREE.MeshStandardMaterial({ color: '#38342e', roughness: 0.84, metalness: 0.35 });
  const desk = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.42, 0.3, 0.52), dashMat);
  desk.position.set(0, sillY - 0.12, dashZ);
  group.add(desk);

  const gaugeTex = makeSignTexture('0  15  30  45', 'КМ/Ч', '#151714', '#f2cf66', '#8a7236', 256, 128);
  routeTextures.push(gaugeTex);
  const gauge = new THREE.Mesh(
    new THREE.PlaneGeometry(0.38, 0.19),
    new THREE.MeshStandardMaterial({ map: gaugeTex, emissiveMap: gaugeTex, emissive: '#ffbe45', emissiveIntensity: 0.48 })
  );
  gauge.position.set(0, sillY + 0.04, dashZ + 0.12);
  gauge.rotation.x = -0.68;
  group.add(gauge);

  const speedNeedle = new THREE.Group();
  speedNeedle.position.set(0, sillY + 0.02, dashZ + 0.13);
  speedNeedle.rotation.x = -0.68;
  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.11, 0.008), new THREE.MeshBasicMaterial({ color: '#ff3b24' }));
  needle.position.y = 0.04;
  speedNeedle.add(needle);
  group.add(speedNeedle);

  const leverBase = new THREE.Group();
  leverBase.position.set(-0.44, sillY + 0.03, dashZ + 0.06);
  leverBase.add(new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.09, 12), darkIronMat));
  const controllerLever = new THREE.Group();
  controllerLever.position.y = 0.055;
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.042, 0.24),
    new THREE.MeshStandardMaterial({ color: '#c49d4b', metalness: 0.85, roughness: 0.3 })
  );
  handle.position.z = 0.1;
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.12, 8), woodMat);
  knob.position.set(0, 0.07, 0.2);
  controllerLever.add(handle, knob);
  leverBase.add(controllerLever);
  group.add(leverBase);

  const cardTitle = routeNum ? `№${routeNum}` : 'С-04';
  const cardTex = makeSignTexture(cardTitle, 'СЛУЖЕБНЫЙ', '#f0cf70', '#1c1a16', '#8f6b1c', 140, 72);
  routeTextures.push(cardTex);
  const card = new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.15),
    new THREE.MeshStandardMaterial({ map: cardTex, roughness: 0.8, side: THREE.DoubleSide })
  );
  card.position.set(0.46, sillY + 0.09, dashZ - 0.12);
  card.rotation.y = Math.PI - 0.1;
  group.add(card);

  // Crew bench against rear bulkhead inside cab + warm cab ceiling lamp
  const cabBench = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.1, 0.42), woodMat);
  cabBench.position.set(-0.1, floorY + 0.44, cabZ1 - 0.28);
  group.add(cabBench);
  const cabLamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.56), salonMat);
  cabLamp.position.set(0, roofY - 0.06, cabZc);
  group.add(cabLamp);

  const cabEyeLocal = new THREE.Vector3(0, sillY + 0.56, dashZ + 0.56);

  // Reworked layered twin industrial headlamp lighting rig for СВ-04
  const headlightSpot: THREE.SpotLight | undefined = undefined;
  const headlightCones: THREE.Mesh[] = [];
  const lightRig = createTramLightRig({
    headLampXs: [-0.62, 0.62],
    headLampY: floorY + 0.42,
    headLampZ: cabZ0 - 0.1,
    tailLampXs: [-0.72, 0.72],
    tailLampY: floorY + 0.28,
    tailLampZ: hL + 0.06,
    beamColor: '#ffe099',
    haloColor: '#ffedc2',
    salonSpillColor: '#ffd180',
    carLength: cabL + 1.0,
    carHalfWidth: cabHW,
    hasFrontCab: true,
    hasRearEnd: true,
    isPlayer,
  });
  group.add(lightRig.root);

  // Cab roof + resistor bank + weathered diamond pantograph + front amber beacon
  const roofCore = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.02, 0.14, cabL - 0.04), roofMat);
  roofCore.position.set(0, roofY + 0.06, cabZc);
  roofCore.castShadow = true;
  group.add(roofCore);
  const crownGeo = new THREE.CylinderGeometry(cabHW * 0.96, cabHW * 0.96, cabL - 0.18, 10, 1, false, -Math.PI * 0.36, Math.PI * 0.72);
  crownGeo.rotateX(-Math.PI * 0.5);
  crownGeo.scale(1, 0.22, 1);
  const crown = new THREE.Mesh(crownGeo, roofMat);
  crown.position.set(0, roofY - 0.02, cabZc);
  group.add(crown);

  const resistorBox = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.22, 1.05), darkIronMat);
  resistorBox.position.set(0, roofY + 0.26, -2.25);
  group.add(resistorBox);

  const collector = buildDiamondPantograph(3.22, -3.65, '#4b3d33');
  group.add(collector.pivot);

  const beacons: BeaconRig[] = [];
  const frontBeacon = createAmberBeacon(0, 3.24, -5.45, 0, isPlayer, darkIronMat);
  group.add(frontBeacon.group);
  beacons.push(frontBeacon.rig);

  // ── 3. Open rear flatbed cargo deck (z ∈ [-1.6, +5.8]) ────────────────
  const bedZ0 = -1.6;
  const bedZ1 = 5.8;
  const bedL = bedZ1 - bedZ0; // 7.4m
  const bedZc = (bedZ0 + bedZ1) * 0.5;
  const sideH = 0.42;

  for (const sx of [-1, 1]) {
    const dropSide = new THREE.Mesh(new THREE.BoxGeometry(0.06, sideH, bedL - 0.06), yellowMat);
    dropSide.position.set(sx * (hW - 0.04), floorY + sideH * 0.5 + 0.04, bedZc);
    dropSide.castShadow = true;
    group.add(dropSide);
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, bedL - 0.04), charcoalMat);
    topCap.position.set(sx * (hW - 0.04), floorY + sideH + 0.05, bedZc);
    group.add(topCap);
    for (let i = 0; i <= 5; i++) {
      const sz = bedZ0 + 0.15 + ((bedL - 0.3) * i) / 5;
      const stake = new THREE.Mesh(new THREE.BoxGeometry(0.09, sideH + 0.08, 0.07), darkIronMat);
      stake.position.set(sx * (hW - 0.04), floorY + sideH * 0.5 + 0.05, sz);
      group.add(stake);
    }
    // Side enamel identification board on flatbed drop-side
    const sbTex = makeSignTexture('СЛУЖЕБНЫЙ · С-04', 'KTC CENTRAL WORKS', '#1f1d19', '#f2cf66', '#b88826', 512, 92);
    routeTextures.push(sbTex);
    const sb = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.32), new THREE.MeshStandardMaterial({ map: sbTex, roughness: 0.78 }));
    sb.position.set(sx * (hW + 0.002), floorY + sideH * 0.52 + 0.03, 0.65);
    sb.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    group.add(sb);
  }
  const tailgate = new THREE.Mesh(new THREE.BoxGeometry(W - 0.06, sideH, 0.07), yellowMat);
  tailgate.position.set(0, floorY + sideH * 0.5 + 0.04, bedZ1 - 0.06);
  tailgate.castShadow = true;
  group.add(tailgate);

  // Rear twin red caged taillights
  for (const sx of [-0.74, 0.74]) {
    const tl = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.08, 10), tlMat);
    tl.rotation.x = Math.PI * 0.5;
    tl.position.set(sx, floorY + 0.24, bedZ1 + 0.02);
    group.add(tl);
    const ring = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.02), darkIronMat);
    ring.position.set(sx, floorY + 0.24, bedZ1 + 0.065);
    group.add(ring);
  }

  // ── 4. Telescoping catenary maintenance tower (z ∈ [-0.55, +1.85]) ────
  // Stowed: deck y = 3.25, top rail y = 4.08, rear beacon top ≈ 4.42.
  // Raised (+0.98m): deck y = 4.23, top rail y = 5.06, rear beacon top ≈ 5.40 (< wireY 5.55).
  const tZ0 = -0.55;
  const tZ1 = 1.85;
  const tZc = (tZ0 + tZ1) * 0.5;
  const tLen = tZ1 - tZ0; // 2.4m
  const tHW = 0.88;
  const tBaseY = floorY + 0.04;
  const tDeckY = 3.25;
  const tH = tDeckY - tBaseY;
  const tRailY = 4.08;
  const towerMaxLift = 0.65;

  // 4 outer fixed steel corner posts + horizontal girts + X-bracing (2 vertical tiers)
  for (const sx of [-1, 1]) {
    for (const sz of [tZ0, tZ1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, tH, 0.09), charcoalMat);
      post.position.set(sx * tHW, tBaseY + tH * 0.5, sz);
      post.castShadow = true;
      group.add(post);
    }
  }
  const tierYs = [tBaseY + 0.05, tBaseY + tH * 0.5, tDeckY - 0.08];
  for (const ty of tierYs) {
    for (const sx of [-1, 1]) {
      const girtZ = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, tLen), darkIronMat);
      girtZ.position.set(sx * tHW, ty, tZc);
      group.add(girtZ);
    }
    for (const sz of [tZ0, tZ1]) {
      const girtX = new THREE.Mesh(new THREE.BoxGeometry(tHW * 2, 0.06, 0.06), darkIronMat);
      girtX.position.set(0, ty, sz);
      group.add(girtX);
    }
  }
  for (let t = 0; t < 2; t++) {
    const y0 = tierYs[t];
    const y1 = tierYs[t + 1];
    for (const sx of [-1, 1]) {
      addStrut(group, sx * tHW, y0, tZ0, sx * tHW, y1, tZ1, 0.036, rustMat);
      addStrut(group, sx * tHW, y0, tZ1, sx * tHW, y1, tZ0, 0.036, rustMat);
    }
    for (const sz of [tZ0, tZ1]) {
      addStrut(group, -tHW, y0, sz, tHW, y1, sz, 0.036, rustMat);
      addStrut(group, tHW, y0, sz, -tHW, y1, sz, 0.036, rustMat);
    }
  }

  // Central hydraulic lift cylinder barrel (fixed) + chrome piston rod (scales upward with lift)
  const ramBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, tH - 0.18, 10), charcoalMat);
  ramBarrel.position.set(0, tBaseY + (tH - 0.18) * 0.5, tZc);
  group.add(ramBarrel);
  const ramPiston = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 1.0, 10),
    new THREE.MeshStandardMaterial({ color: '#b7bab6', metalness: 0.88, roughness: 0.22 })
  );
  ramPiston.position.set(0, tDeckY - 0.45, tZc);
  group.add(ramPiston);

  // Moving telescoping upper assembly (inner stanchions, deck, guardrails, floodlight, rear beacon, lineman)
  const towerLiftGroup = new THREE.Group();
  group.add(towerLiftGroup);

  for (const sx of [-1, 1]) {
    for (const sz of [tZ0, tZ1]) {
      const inner = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.35, 0.06), darkIronMat);
      inner.position.set(sx * tHW, tDeckY - 0.65, sz);
      towerLiftGroup.add(inner);
    }
  }

  // Insulated timber work platform deck + yellow perimeter toe-board
  const tDeck = new THREE.Mesh(new THREE.BoxGeometry(tHW * 2 + 0.14, 0.1, tLen + 0.14), woodMat);
  tDeck.position.set(0, tDeckY, tZc);
  tDeck.castShadow = true;
  towerLiftGroup.add(tDeck);
  const tToeL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, tLen + 0.12), yellowMat);
  tToeL.position.set(-tHW - 0.04, tDeckY + 0.1, tZc);
  const tToeR = tToeL.clone();
  tToeR.position.x = tHW + 0.04;
  towerLiftGroup.add(tToeL, tToeR);

  // Safety guardrails
  const rH = tRailY - tDeckY;
  for (const sx of [-1, 1]) {
    for (const sz of [tZ0, tZc, tZ1]) {
      const rp = new THREE.Mesh(new THREE.BoxGeometry(0.045, rH, 0.045), yellowMat);
      rp.position.set(sx * tHW, tDeckY + rH * 0.5, sz);
      towerLiftGroup.add(rp);
    }
    for (const ry of [tDeckY + rH * 0.5, tRailY]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, tLen + 0.04), yellowMat);
      bar.position.set(sx * tHW, ry, tZc);
      towerLiftGroup.add(bar);
    }
  }
  for (const ry of [tDeckY + rH * 0.5, tRailY]) {
    const fBar = new THREE.Mesh(new THREE.BoxGeometry(tHW * 2, 0.035, 0.035), yellowMat);
    fBar.position.set(0, ry, tZ0);
    const rBar = new THREE.Mesh(new THREE.BoxGeometry(tHW * 2 - 0.52, 0.035, 0.035), yellowMat);
    rBar.position.set(0.24, ry, tZ1); // leave narrow ladder-entry gap on left-rear
    towerLiftGroup.add(fBar, rBar);
  }

  // Vertical steel access ladder on rear-left face of tower (fixed lower + telescoping upper)
  const ladX = -0.58;
  const ladW = 0.38;
  for (const dx of [-ladW * 0.5, ladW * 0.5]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, tH + 0.45, 5), darkIronMat);
    rail.position.set(ladX + dx, tBaseY + (tH + 0.45) * 0.5, tZ1 + 0.09);
    group.add(rail);
  }
  for (let ry = tBaseY + 0.25; ry <= tDeckY + 0.1; ry += 0.32) {
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, ladW, 5), darkIronMat);
    rung.rotation.z = Math.PI * 0.5;
    rung.position.set(ladX, ry, tZ1 + 0.09);
    group.add(rung);
  }

  // Independent tower work floodlight on front-left rail (SpotLight + volumetric beam on player rig)
  const floodHead = new THREE.Group();
  floodHead.position.set(-0.62, tRailY + 0.13, tZ0);
  const floodHousing = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.16), darkIronMat);
  floodHead.add(floodHousing);
  const floodLensMat = new THREE.MeshStandardMaterial({
    color: '#fff6d6',
    emissive: '#ffe49e',
    emissiveIntensity: 0.12,
    roughness: 0.18,
  });
  const floodLens = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.13), floodLensMat);
  floodLens.position.set(0, 0, -0.085);
  floodLens.rotation.y = Math.PI;
  floodHead.add(floodLens);

  let floodSpot: THREE.SpotLight | undefined;
  let floodCone: THREE.Mesh | undefined;
  if (isPlayer) {
    const fConeMat = createDiffusedBeamMaterial('#fff3d4', 1.85);
    // CylinderGeometry rotated +PI/2 puts v=1 (rNear) at z=0 (lens) and v=0 (rFar) at z=-22
    const fConeGeo = new THREE.CylinderGeometry(0.18, 4.8, 22, 16, 1, true);
    fConeGeo.rotateX(Math.PI * 0.5);
    fConeGeo.translate(0, 0, -11);
    floodCone = new THREE.Mesh(fConeGeo, fConeMat);
    floodCone.position.set(0, 0, -0.1);
    floodCone.userData.noMerge = true;
    floodCone.userData.isLightEffect = true;
    floodCone.visible = false;
    floodHead.add(floodCone);

    floodSpot = new THREE.SpotLight('#fff3d4', 0, 62, Math.PI * 0.42, 0.98, 1.02);
    floodSpot.position.set(0, 0, -0.12);
    const fTarget = new THREE.Object3D();
    fTarget.position.set(0.35, -0.5, -18);
    floodHead.add(fTarget);
    floodSpot.target = fTarget;
    floodHead.add(floodSpot);
  }
  towerLiftGroup.add(floodHead);

  // Rear-right rotating amber beacon mounted atop the moving guardrail (alternating phase)
  const rearBeacon = createAmberBeacon(0.86, tRailY + 0.02, 1.85, Math.PI, isPlayer, darkIronMat);
  towerLiftGroup.add(rearBeacon.group);
  beacons.push(rearBeacon.rig);

  // 3D Lineman repair worker riding the tower platform (appears when tower rises!)
  const lineman = createWorkerFigure('#f0c419');
  lineman.group.scale.setScalar(0.84);
  lineman.group.position.set(0.28, tDeckY + 0.05, tZc - 0.15);
  lineman.group.visible = false;
  towerLiftGroup.add(lineman.group);

  // ── 5. Flatbed cargo: cable spool, spare rails, sleepers, toolbox, cones
  // Wooden cable spool drum (z = +3.25, x = -0.35)
  const spool = new THREE.Group();
  spool.position.set(-0.35, floorY + 0.62, 3.25);
  for (const dx of [-0.34, 0.34]) {
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.06, 16), woodMat);
    flange.rotation.z = Math.PI * 0.5;
    flange.position.x = dx;
    flange.castShadow = true;
    spool.add(flange);
  }
  const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.62, 14), copperMat);
  coil.rotation.z = Math.PI * 0.5;
  spool.add(coil);
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.92, 8), darkIronMat);
  axle.rotation.z = Math.PI * 0.5;
  spool.add(axle);
  group.add(spool);
  for (const dx of [-0.42, 0.42]) {
    const chock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.58, 0.24), charcoalMat);
    chock.position.set(-0.35 + dx, floorY + 0.33, 3.25);
    group.add(chock);
  }

  // 3 spare rusty rails stacked along right side (x ∈ [+0.50, +0.92], z ∈ [+2.1, +5.4])
  for (const dz of [2.5, 4.9]) {
    const dunnage = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 0.14), sleeperMat);
    dunnage.position.set(0.71, floorY + 0.08, dz);
    group.add(dunnage);
  }
  for (const rx of [0.54, 0.71, 0.88]) {
    const railWeb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 3.35), rustMat);
    railWeb.position.set(rx, floorY + 0.19, 3.75);
    railWeb.castShadow = true;
    group.add(railWeb);
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 3.35), rustMat);
    railTop.position.set(rx, floorY + 0.26, 3.75);
    group.add(railTop);
  }

  // Stacked timber sleepers at rear-left (z ∈ [+4.3, +5.5], x ∈ [-0.95, +0.25])
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 4; i++) {
      const sl = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.12, 0.2), sleeperMat);
      sl.position.set(-0.38, floorY + 0.11 + row * 0.13, 4.42 + i * 0.27);
      sl.castShadow = true;
      group.add(sl);
    }
  }

  // Toolbox & 2 safety cones right behind the cab (z = -1.15)
  const toolMat = makePaintedMat('#8f2b1f', tex, 0.76, 0.28);
  const toolbox = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.42, 0.46), toolMat);
  toolbox.position.set(-0.58, floorY + 0.25, -1.15);
  toolbox.castShadow = true;
  group.add(toolbox);

  const coneOrange = new THREE.MeshStandardMaterial({ color: '#d9531e', roughness: 0.72 });
  const coneStripe = new THREE.MeshStandardMaterial({ color: '#e6dfd1', roughness: 0.65 });
  const makeCone = (x: number, y: number, z: number): THREE.Group => {
    const cg = new THREE.Group();
    cg.position.set(x, y, z);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.03, 0.26), darkIronMat);
    base.position.y = 0.015;
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.46, 10), coneOrange);
    body.position.y = 0.255;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.072, 0.09, 10), coneStripe);
    band.position.y = 0.285;
    cg.add(base, body, band);
    return cg;
  };
  const stowedCones: THREE.Object3D[] = [];
  for (const cx of [0.24, 0.62]) {
    const c = makeCone(cx, floorY + 0.045, -1.15);
    group.add(c);
    stowedCones.push(c);
  }

  // 4 deployable perimeter safety cones placed on the street when repairing / tower raised
  const deployedConesGroup = new THREE.Group();
  for (const [cx, cz] of [
    [-0.95, -6.95],
    [1.05, -6.95],
    [-0.95, 6.85],
    [1.05, 6.85],
  ] as const) {
    deployedConesGroup.add(makeCone(cx, -0.02, cz));
  }
  deployedConesGroup.visible = false;
  group.add(deployedConesGroup);

  // Ground repair worker stepping out on right (+X) side for rail/debris dispatches
  const groundCrew = createWorkerFigure('#e8e4d5');
  groundCrew.group.position.set(1.48, -0.02, -1.8);
  groundCrew.group.rotation.y = Math.PI * 0.45;
  groundCrew.group.visible = false;
  group.add(groundCrew.group);

  // ── 6. Underframe deployable rail-grinder & sanding shoe assemblies ──
  const grinderShoesGroup = new THREE.Group();
  grinderShoesGroup.position.y = 0.28; // stowed clearance above rails; lowers to 0.04
  const grinderGlowMat = new THREE.MeshStandardMaterial({
    color: '#3f3832',
    emissive: '#ff8a24',
    emissiveIntensity: 0,
    roughness: 0.7,
    metalness: 0.55,
  });
  for (const sx of [-0.72, 0.72]) {
    const carrier = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 1.55), charcoalMat);
    carrier.position.set(sx, 0.12, 0);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.07, 1.38), grinderGlowMat);
    pad.position.set(sx, 0.02, 0);
    const strutF = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.48, 6), rustMat);
    strutF.position.set(sx, 0.36, -0.46);
    const strutR = strutF.clone();
    strutR.position.z = 0.46;
    grinderShoesGroup.add(carrier, pad, strutF, strutR);
  }
  const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.09, 0.14), darkIronMat);
  crossBar.position.set(0, 0.16, 0);
  grinderShoesGroup.add(crossBar);
  group.add(grinderShoesGroup);

  applyCarMetricUVs(group, [
    { mats: new Set<THREE.Material>([yellowMat]), tileU: 2.6, yMin: floorY, yMax: sillY, vMin: 0.004, vMax: 0.996 },
    { mats: new Set<THREE.Material>([charcoalMat, stripeMat]), tileU: 2.6, yMin: floorY, yMax: roofY, vMin: 0.34, vMax: 0.996 },
    { mats: new Set<THREE.Material>([roofMat, rustMat, woodMat]), tileU: 2.2, tileV: 2.2 },
  ]);

  const salon = populateServiceCrew(group, floorY, roofY - 0.02, isPlayer);

  return {
    group,
    length: L,
    width: W,
    frontBogieIdx: 0,
    rearBogieIdx: 1,
    frontBogieLocalZ: -3.6,
    rearBogieLocalZ: 3.6,
    doors,
    wipers,
    collector,
    controllerLever,
    speedNeedle,
    headlightMats: [hlMat],
    taillightMats: [tlMat],
    salonMats: [salonMat],
    salon,
    headlightSpot,
    headlightCones,
    lightRig,
    beacons,
    serviceRig: {
      towerLiftGroup,
      towerMaxLift,
      ramPiston,
      linemanGroup: lineman.group,
      linemanArm: lineman.arm,
      groundCrewGroup: groundCrew.group,
      groundCrewArm: groundCrew.arm,
      stowedCones,
      deployedConesGroup,
      grinderShoesGroup,
      grinderGlowMat,
      floodHead,
      floodLensMat,
      floodSpot,
      floodCone,
    },
    cabEyeLocal,
    rearPortalLocalZ: hL - 0.04,
    frontPortalLocalZ: -hL + 0.04,
  };
}

export function buildTram(
  spec: TramSpec,
  tex: TextureLibrary,
  routeNum: string,
  routeLabel: string,
  isPlayer: boolean,
  customLivery?: TramLivery
): TramRig {
  const root = new THREE.Group();
  const isStk = spec.id === 'stk002' || spec.id === 'stk002_dirty';
  const isDirty = Boolean(spec.isDirty);
  const lv: TramLivery = customLivery
    ? { ...getDefaultLivery(spec), ...customLivery }
    : getDefaultLivery(spec);
  const fleetNum = (lv.fleetNumber || spec.fleetNumbers[0] || '001').trim();
  const offsets = getBogieOffsets(spec.id);
  const bogies = offsets.map((o) => {
    const b = isStk || spec.id === 'tk04' ? buildStkBogie(tex, o, isDirty) : buildBogie(tex, o);
    root.add(b.group);
    return b;
  });

  const cars: CarRig[] = [];
  const routeTextures: THREE.Texture[] = [];
  let bellows: BellowsRig | undefined;
  let coupler: CouplerRig | undefined;

  if (spec.id === 'tk01') {
    // offsets: [2.2, 8.8] -> span = 6.6m, center = 5.5m behind headS
    const car = buildCarBody(
      {
        length: 11.0,
        width: 2.34,
        lowerColor: lv.primary,
        upperColor: lv.secondary,
        stripeColor: lv.stripe,
        roofColor: lv.roof,
        hasFrontCab: true,
        hasFrontWall: true,
        hasRearWall: true,
        style: 'vintage',
        fleetNum,
        routeText: routeLabel,
        routeNum,
        isPlayer,
        doorPositionsZ: [-3.4, 3.4],
        livery: lv,
      },
      tex,
      routeTextures,
      0,
      1,
      -3.3,
      3.3
    );
    car.collector = buildTrolleyPole(3.57, 1.65, false, [0, -2.53, 3.885], 2.5);
    car.group.add(car.collector.pivot);
    cars.push(car);
    root.add(car.group);
  } else if (spec.id === 'tk01a') {
    // Single-section modernized ТК-01А: smooth artic roof (no clerestory) & twin headlamps like ТС-02
    const car = buildCarBody(
      {
        length: 11.0,
        width: 2.34,
        lowerColor: lv.primary,
        upperColor: lv.secondary,
        stripeColor: lv.stripe,
        roofColor: lv.roof,
        hasFrontCab: true,
        hasFrontWall: true,
        hasRearWall: true,
        style: 'artic',
        fleetNum,
        routeText: routeLabel,
        routeNum,
        isPlayer,
        doorPositionsZ: [-3.4, 3.4],
        livery: lv,
      },
      tex,
      routeTextures,
      0,
      1,
      -3.3,
      3.3
    );
    car.collector = buildTrolleyPole(3.38, 1.65, false, [0, -2.34, 3.885], 2.5);
    car.group.add(car.collector.pivot);
    cars.push(car);
    root.add(car.group);
  } else if (spec.id === 'ts02') {
    // offsets: [2.2, 9.6, 17.0] -> two 7.4m spans sharing central Jacobs bogie at 9.6m!
    // Front car spans from headS (0) to 9.05m -> center at 4.525m, len = 9.05m
    const front = buildCarBody(
      {
        length: 8.9,
        width: 2.34,
        lowerColor: lv.primary,
        upperColor: lv.secondary,
        stripeColor: lv.stripe,
        roofColor: lv.roof,
        hasFrontCab: true,
        hasFrontWall: true,
        hasRearWall: false,
        style: 'artic',
        fleetNum,
        routeText: routeLabel,
        routeNum,
        isPlayer,
        doorPositionsZ: [-2.75, 2.2],
        livery: lv,
      },
      tex,
      routeTextures,
      0,
      1,
      -2.3,
      5.1
    );
    // Trolley pole on articulated ТС-02 lives on the REAR (second) section!
    cars.push(front);
    root.add(front.group);

    // Rear car spans from 10.15m to 19.05m -> center at 14.6m, len = 8.9m
    const rear = buildCarBody(
      {
        length: 8.9,
        width: 2.34,
        lowerColor: lv.primary,
        upperColor: lv.secondary,
        stripeColor: lv.stripe,
        roofColor: lv.roof,
        livery: lv,
        hasFrontCab: false,
        hasFrontWall: false,
        hasRearWall: true,
        style: 'artic',
        fleetNum,
        routeText: routeLabel,
        routeNum,
        isPlayer: false,
        hasInteriorLight: isPlayer,
        doorPositionsZ: [-2.2, 2.75],
        doorIndexStart: 2,
      },
      tex,
      routeTextures,
      1,
      2,
      -5.0,
      2.4
    );
    // Trolley pole mounted over rear section of ТС-02 (hL = 4.45 m), retriever reel on tailboard below fleet plate
    rear.collector = buildTrolleyPole(3.38, 0.55, false, [0, -2.34, 3.935], 2.45);
    rear.group.add(rear.collector.pivot);
    cars.push(rear);
    root.add(rear.group);

    // Real hollow flexing walk-through accordion bellows ("гармошка") between front & rear sections!
    const makeHollowRibGeo = (ow: number, oh: number, iw: number, ih: number, depth: number) => {
      const hw = ow * 0.5;
      const hh = oh * 0.5;
      const ihw = iw * 0.5;
      const shape = new THREE.Shape();
      shape.moveTo(-hw, -hh);
      shape.lineTo(hw, -hh);
      shape.lineTo(hw, hh);
      shape.lineTo(-hw, hh);
      shape.closePath();
      // Cut spacious passenger walk-through opening flush down to salon floor level
      const floorCutY = -hh + 0.08;
      const topCutY = Math.min(hh - 0.12, floorCutY + ih);
      const hole = new THREE.Path();
      hole.moveTo(-ihw, floorCutY);
      hole.lineTo(ihw, floorCutY);
      hole.lineTo(ihw, topCutY);
      hole.lineTo(-ihw, topCutY);
      hole.closePath();
      shape.holes.push(hole);
      const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
      geo.translate(0, 0, -depth * 0.5);
      geo.computeVertexNormals();
      return geo;
    };
    const ribMatA = new THREE.MeshStandardMaterial({ color: '#2b2824', roughness: 0.92, metalness: 0.08 });
    const ribMatB = new THREE.MeshStandardMaterial({ color: '#423b34', roughness: 0.88, metalness: 0.08 });
    const peakGeo = makeHollowRibGeo(2.28, 2.3, 1.72, 1.98, 0.2);
    const valleyGeo = makeHollowRibGeo(2.08, 2.16, 1.56, 1.88, 0.2);
    const ribCount = 9;
    const ribs: THREE.Mesh[] = [];
    for (let i = 0; i < ribCount; i++) {
      const isPeak = i % 2 === 0;
      const rib = new THREE.Mesh(isPeak ? peakGeo : valleyGeo, isPeak ? ribMatA : ribMatB);
      rib.castShadow = true;
      root.add(rib);
      ribs.push(rib);
    }

    // Rotating circular gangway turntable plate ("блин") with side guard handrails & overhead lamp
    const turntable = new THREE.Group();
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(1.06, 1.06, 0.06, 20),
      new THREE.MeshStandardMaterial({ map: tex.salonFloor, color: '#524b43', roughness: 0.82, metalness: 0.45 })
    );
    plate.receiveShadow = true;
    turntable.add(plate);
    const ringTrim = new THREE.Mesh(
      new THREE.TorusGeometry(1.04, 0.028, 6, 24),
      new THREE.MeshStandardMaterial({ color: '#1f1d1a', roughness: 0.92 })
    );
    ringTrim.rotation.x = Math.PI * 0.5;
    ringTrim.position.y = 0.028;
    turntable.add(ringTrim);
    const railMat = new THREE.MeshStandardMaterial({ color: '#c4c7ca', roughness: 0.32, metalness: 0.82 });
    const guardMat = new THREE.MeshStandardMaterial({ color: '#3b3630', roughness: 0.85, metalness: 0.35 });
    for (const sx of [-1, 1]) {
      // Side curved skirt panel + twin stanchions & horizontal handrail (keeps center x ∈ [-0.74, +0.74] 100% open!)
      const gx = sx * 0.82;
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.52, 0.72), guardMat);
      skirt.position.set(gx, 0.29, 0);
      turntable.add(skirt);
      for (const gz of [-0.34, 0.34]) {
        const st = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.96, 6), railMat);
        st.position.set(gx - sx * 0.02, 0.51, gz);
        turntable.add(st);
      }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.72, 6), railMat);
      bar.rotation.x = Math.PI * 0.5;
      bar.position.set(gx - sx * 0.02, 0.98, 0);
      turntable.add(bar);
    }
    const bellowsLampMat = new THREE.MeshStandardMaterial({
      color: '#ffe8be',
      emissive: '#ffd48a',
      emissiveIntensity: 0.5,
      roughness: 0.3,
    });
    const bLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.04, 12), bellowsLampMat);
    bLamp.position.set(0, 2.02, 0);
    turntable.add(bLamp);
    root.add(turntable);
    bellows = { ribs, frontCarIdx: 0, rearCarIdx: 1, turntable, lampMat: bellowsLampMat };
  } else if (spec.id === 'tk01_sme') {
    // Two coupled TK-01 cars: offsets [2.2, 8.8, 14.4, 21.0]
    const useCustom = Boolean(customLivery);
    const lead = buildCarBody(
      {
        length: 11.0,
        width: 2.34,
        lowerColor: useCustom ? lv.primary : '#3f6e86',
        upperColor: useCustom ? lv.secondary : '#ddd1b4',
        stripeColor: useCustom ? lv.stripe : '#9b4428',
        roofColor: useCustom ? lv.roof : '#5c5347',
        hasFrontCab: true,
        hasFrontWall: true,
        hasRearWall: true,
        style: 'vintage',
        fleetNum,
        routeText: routeLabel,
        routeNum,
        isPlayer,
        doorPositionsZ: [-3.4, 3.4],
        livery: useCustom ? lv : undefined,
      },
      tex,
      routeTextures,
      0,
      1,
      -3.3,
      3.3
    );
    lead.collector = buildTrolleyPole(3.57, 1.65, false, [0, -2.53, 3.885], 2.5);
    lead.group.add(lead.collector.pivot);
    cars.push(lead);
    root.add(lead.group);

    // Trailing car slightly more weathered & faded with welded patch!
    const trail = buildCarBody(
      {
        length: 11.0,
        width: 2.34,
        lowerColor: useCustom ? lv.primary : '#486c7d',
        upperColor: useCustom ? lv.secondary : '#cec09f',
        stripeColor: useCustom ? lv.stripe : '#863c24',
        roofColor: useCustom ? lv.roof : '#634f3d',
        livery: useCustom ? lv : undefined,
        hasFrontCab: false,
        hasFrontWall: true,
        hasRearWall: true,
        style: 'vintage',
        fleetNum: lv.fleetNumber && lv.fleetNumber.trim() && lv.fleetNumber.trim() !== spec.fleetNumbers[0] ? fleetNum : (spec.fleetNumbers[1] ?? '219'),
        routeText: routeLabel,
        routeNum,
        isPlayer: false,
        hasInteriorLight: isPlayer,
        extraPatch: true,
        doorPositionsZ: [-3.4, 3.4],
        doorIndexStart: 2,
      },
      tex,
      routeTextures,
      2,
      3,
      -3.3,
      3.3
    );
    // Stowed second trolley pole hooked flat on roof
    const stowed = buildTrolleyPole(3.57, 1.65, true, [0, -2.53, 3.885], 2.5);
    trail.group.add(stowed.pivot);
    cars.push(trail);
    root.add(trail.group);

    // Drawbar coupler + 2 sagging MU jumper cables
    const barMat = new THREE.MeshStandardMaterial({ color: '#2b241e', roughness: 0.78, metalness: 0.7 });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.0), barMat);
    root.add(bar);
    const cableMat = new THREE.MeshStandardMaterial({ color: '#171717', roughness: 0.9 });
    const cables: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i++) {
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.0, 6), cableMat);
      wrap.geometry.rotateX(Math.PI * 0.5);
      root.add(wrap);
      cables.push(wrap);
    }
    coupler = { bar, cables, frontCarIdx: 0, rearCarIdx: 1 };
  } else if (spec.id === 'ao88') {
    // offsets: [2.4, 10.0] -> span 7.6m
    const car = buildCarBody(
      {
        length: 12.6,
        width: 2.44,
        lowerColor: lv.primary,
        upperColor: lv.secondary,
        stripeColor: lv.stripe,
        roofColor: lv.roof,
        hasFrontCab: true,
        hasFrontWall: true,
        hasRearWall: true,
        style: 'ao88',
        fleetNum,
        routeText: routeLabel,
        routeNum,
        isPlayer,
        extraPatch: true,
        doorPositionsZ: [-4.1, 0.2, 4.3],
        livery: lv,
      },
      tex,
      routeTextures,
      0,
      1,
      -3.8,
      3.8
    );
    car.collector = buildBowCollector(3.24, -0.3);
    car.group.add(car.collector.pivot);
    cars.push(car);
    root.add(car.group);
  } else if (spec.id === 'tk04') {
    // ТК-04 «Импульс» (2002): offsets [3.1, 11.5] -> 8.4m wheelbase, center 7.3m behind headS
    const car = buildTk04(spec, routeNum, routeLabel, isPlayer, tex, routeTextures, lv);
    cars.push(car);
    root.add(car.group);
  } else if (isStk) {
    // СТК-002 (Чистый / С грязью): offsets [3.5, 12.1] -> 8.6m wheelbase, center 7.8m behind headS
    const car = buildStk002(spec, routeNum, routeLabel, isPlayer, tex, routeTextures, lv, isDirty);
    cars.push(car);
    root.add(car.group);
  } else {
    // СВ-04 (Служебный): offsets [2.3, 9.5] -> span 7.2m
    const car = buildServiceCar(spec, routeNum, isPlayer, tex, routeTextures, lv);
    cars.push(car);
    root.add(car.group);
  }

  // Batch static geometry per bogie & carbody (slashes draw calls from ~1000+ down to ~20-35 per tram!)
  for (const b of bogies) {
    const dynB = new Set<THREE.Object3D>(b.wheels);
    mergeStaticGroup(b.group, dynB, { disableShadows: !isPlayer });
  }
  for (const c of cars) {
    const dyn = new Set<THREE.Object3D>();
    if (c.collector) dyn.add(c.collector.pivot);
    // Keep reworked TramLightRig dynamic on BOTH player and AI trams so halos/pools/beams animate & toggle cleanly!
    if (c.lightRig) dyn.add(c.lightRig.root);
    // Keep doors dynamic on passenger AI trams too (each leaf pre-merged) so they open/close cleanly at stops!
    if (isPlayer || !spec.isService) {
      for (const d of c.doors) {
        if (d.innerLeaf) mergeStaticGroup(d.innerLeaf, undefined, { disableShadows: !isPlayer });
        mergeStaticGroup(d.mesh, d.innerLeaf ? new Set([d.innerLeaf]) : undefined, { disableShadows: !isPlayer });
        dyn.add(d.mesh);
        if (d.innerLeaf) dyn.add(d.innerLeaf);
        if (d.crankArms) {
          for (const arm of d.crankArms) dyn.add(arm);
        }
      }
    }
    if (isPlayer) {
      for (const w of c.wipers) dyn.add(w);
      if (c.controllerLever) dyn.add(c.controllerLever);
      if (c.speedNeedle) dyn.add(c.speedNeedle);
      for (const hc of c.headlightCones) dyn.add(hc);
      for (const bc of c.beacons) {
        if (bc.rotor.parent) dyn.add(bc.rotor.parent);
        dyn.add(bc.rotor);
      }
      if (c.serviceRig) {
        dyn.add(c.serviceRig.towerLiftGroup);
        dyn.add(c.serviceRig.ramPiston);
        dyn.add(c.serviceRig.linemanGroup);
        dyn.add(c.serviceRig.groundCrewGroup);
        dyn.add(c.serviceRig.deployedConesGroup);
        dyn.add(c.serviceRig.grinderShoesGroup);
        for (const sc of c.serviceRig.stowedCones) dyn.add(sc);
      }
      if (c.salon) {
        for (const p of c.salon.passengers) dyn.add(p.group);
      }
    } else {
      // On moving AI service trams, remove deployed roadside cones & repair crew completely (never slide along the rails!)
      if (c.serviceRig) {
        c.serviceRig.deployedConesGroup.parent?.remove(c.serviceRig.deployedConesGroup);
        c.serviceRig.groundCrewGroup.parent?.remove(c.serviceRig.groundCrewGroup);
        c.serviceRig.linemanGroup.parent?.remove(c.serviceRig.linemanGroup);
        c.serviceRig.floodCone?.parent?.remove(c.serviceRig.floodCone);
        c.serviceRig.floodSpot?.parent?.remove(c.serviceRig.floodSpot);
        c.serviceRig = undefined;
      }
      // Seat a visible uniformed KTC driver behind the controller in every AI tram's front cab
      if (c === cars[0] && c.cabEyeLocal) {
        const driver = buildDriverFigure();
        const eye = c.cabEyeLocal ?? new THREE.Vector3(0, 2.18, -4.45);
        driver.position.set(eye.x, eye.y - 0.56, eye.z);
        c.group.add(driver);
      }
      if (c.salon) {
        // Bake 2 visible seated passengers straight into the merged AI carbody
        for (let pi = 0; pi < c.salon.passengers.length; pi++) {
          const p = c.salon.passengers[pi];
          if (pi >= 2) p.group.parent?.remove(p.group);
          else p.group.visible = true;
        }
        c.salon = undefined;
      }
    }
    mergeStaticGroup(c.group, dyn, { disableShadows: !isPlayer });
  }

  return {
    spec,
    root,
    bogies,
    cars,
    bellows,
    coupler,
    wheelAngle: 0,
    beaconPhase: 0,
    routeTextures,
    destLabel: routeLabel,
    dispose: () => {
      for (const c of cars) c.lightRig?.dispose();
      for (const t of routeTextures) t.dispose();
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry && !mesh.userData?.shared) {
          mesh.geometry.dispose();
        }
        const mat = mesh.material;
        if (Array.isArray(mat)) {
          for (const m of mat) {
            if (m && !m.userData?.shared) m.dispose();
          }
        } else if (mat && !mat.userData?.shared) {
          mat.dispose();
        }
      });
    },
  };
}

const _tmpSample: TrackSample = {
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
  surface: 'asphalt',
  zone: 'esplanade',
  speedLimit: 30,
  wireY: WIRE_BASE_HEIGHT,
  wireDx: 0,
  jointIndex: 0,
};

const _bogieRolls: number[] = [];
const _bogieWireYs: number[] = [];

/** Smooth pneumatic S-curve with subtle mechanical cushion bounce near end-stop */
function evalDoorCurve(rawP: number, stagger = 0): number {
  const span = Math.max(0.1, 1 - stagger);
  const t = THREE.MathUtils.clamp((rawP - stagger) / span, 0, 1);
  // Quintic/cubic pneumatic S-curve: smooth unlatch acceleration & gentle air-cushion stop
  const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) * 0.5;
  if (t > 0.86 && t < 1) {
    const bt = (t - 0.86) / 0.14;
    return ease + Math.sin(bt * Math.PI) * 0.016;
  }
  return ease;
}

export type TrackPoseSource = Pick<TrackSpline, 'sample' | 'wrapS'> & { sampleWire?: TrackSpline['sampleWire'] };

const _freeState = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  steer: 0,
  headOffset: 5.9,
  wireY: 4.15,
  wireDx: 0,
};

const _freeTrackProxy: TrackPoseSource = {
  wrapS: (s: number) => s,
  sample: (s: number, out?: TrackSample): TrackSample => {
    const t = out ?? _tmpSample;
    const fx = -Math.sin(_freeState.yaw);
    const fz = -Math.cos(_freeState.yaw);
    const rx = Math.cos(_freeState.yaw);
    const rz = -Math.sin(_freeState.yaw);
    // s = 0 is the nose (headOffset ahead of vehicle center)
    const along = s + _freeState.headOffset;
    // Slight arc projection ahead of the nose so headlights & curve-aim steer smoothly with A/D!
    const aheadLat = s > 0 ? -Math.sin(_freeState.steer) * s * 0.42 : 0;
    const py = _freeState.y + Math.sin(_freeState.pitch) * along;
    t.s = s;
    t.u = 0;
    t.basePos.set(_freeState.x + fx * along + rx * aheadLat, py, _freeState.z + fz * along + rz * aheadLat);
    t.pos.copy(t.basePos);
    const sy = s >= -4.2 ? _freeState.yaw + _freeState.steer * 0.42 : _freeState.yaw;
    t.forward.set(-Math.sin(sy) * Math.cos(_freeState.pitch), Math.sin(_freeState.pitch), -Math.cos(sy) * Math.cos(_freeState.pitch));
    t.right.set(Math.cos(sy), 0, -Math.sin(sy));
    t.up.set(0, 1, 0);
    t.roll = _freeState.roll;
    t.dx = 0;
    t.dy = 0;
    t.roughness = 0.12;
    t.pitch = _freeState.pitch;
    t.curvature = _freeState.steer * 0.08;
    t.surface = 'asphalt';
    t.zone = 'esplanade';
    t.speedLimit = 50;
    t.wireY = _freeState.y + _freeState.wireY;
    t.jointIndex = 0;
    return t;
  },
};

/** Poses a tram (used for СВ-04 road-rail free roam) freely anywhere in world XZ/Y space */
export function updateTramPoseFree(
  rig: TramRig,
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number,
  roll: number,
  steerAngle: number,
  speedMs: number,
  doorProgress: number | number[],
  headlightsInput: boolean | HeadlightMode,
  wiperPhase: number,
  notch: number,
  dt: number,
  darkness = 0.0,
  service?: ServicePoseOptions,
  passengerRatio = 0.25,
  wetness = 0.0,
  doorClosing?: boolean[],
  doorWarningTimer = 0
): void {
  const car = rig.cars[0];
  _freeState.x = x;
  _freeState.y = y;
  _freeState.z = z;
  _freeState.yaw = yaw;
  _freeState.pitch = pitch;
  _freeState.roll = roll;
  _freeState.steer = steerAngle;
  _freeState.headOffset = car ? car.length * 0.5 : 5.9;
  _freeState.wireY = 4.05; // neatly stowed auxiliary diesel/battery collector height off the wire
  updateTramPose(
    rig,
    _freeTrackProxy,
    0,
    speedMs,
    doorProgress,
    headlightsInput,
    wiperPhase,
    notch,
    0,
    0,
    dt,
    darkness,
    service,
    passengerRatio,
    wetness,
    doorClosing,
    doorWarningTimer
  );
}

export function updateTramPose(
  rig: TramRig,
  track: TrackPoseSource,
  headS: number,
  speedMs: number,
  doorProgress: number | number[],
  headlightsInput: boolean | HeadlightMode,
  wiperPhase: number,
  notch: number,
  rollBounce: number,
  pitchBounce: number,
  dt: number,
  darkness = 0.0,
  service?: ServicePoseOptions,
  passengerRatio = 0.25,
  wetness = 0.0,
  doorClosing?: boolean[],
  doorWarningTimer = 0
): void {
  const hlMode: HeadlightMode =
    typeof headlightsInput === 'number' ? headlightsInput : headlightsInput ? 1 : 0;
  const headlightsOn = hlMode > 0;
  rig.wheelAngle -= (speedMs * dt) / 0.32;
  rig.beaconPhase = (rig.beaconPhase + dt * 6.8) % (Math.PI * 2);

  // 1. Place every bogie squarely on the actual worn 3D rail spline
  _bogieRolls.length = rig.bogies.length;
  _bogieWireYs.length = rig.bogies.length;
  for (let i = 0; i < rig.bogies.length; i++) {
    const b = rig.bogies[i];
    const smp = track.sample(headS - b.offsetBehindHead, _tmpSample);
    b.group.position.copy(smp.pos);
    buildBasisQuat(smp.forward, smp.roll, 0, b.group.quaternion);
    for (const w of b.wheels) {
      w.rotation.x = rig.wheelAngle;
    }
    _bogieRolls[i] = smp.roll;
    _bogieWireYs[i] = smp.wireY;
  }

  // 2. Align each carbody rigidly between its front & rear bogies
  for (let ci = 0; ci < rig.cars.length; ci++) {
    const car = rig.cars[ci];
    const fb = rig.bogies[car.frontBogieIdx].group.position;
    const rb = rig.bogies[car.rearBogieIdx].group.position;

    _fwd.subVectors(fb, rb).normalize();
    // Interpolate world center matching frontBogieLocalZ and rearBogieLocalZ
    const span = car.rearBogieLocalZ - car.frontBogieLocalZ;
    const tCenter = (0 - car.frontBogieLocalZ) / span;
    car.group.position.lerpVectors(fb, rb, tCenter);

    const avgRoll = (_bogieRolls[car.frontBogieIdx] + _bogieRolls[car.rearBogieIdx]) * 0.5 + rollBounce;
    buildBasisQuat(_fwd, avgRoll, pitchBounce, car.group.quaternion);

    // Independent multi-stage asymmetric realistic door kinematics (unlatch kick, circular-arc crank swing,
    // linear glide, damped rubber-buffer settle, soft-close pinch-guard & over-center flush latch snap!)
    const isArr = Array.isArray(doorProgress);
    const tNowDoor = service ? service.simTime : rig.beaconPhase;
    for (const d of car.doors) {
      const raw = THREE.MathUtils.clamp(isArr ? (doorProgress[d.doorIndex] ?? 0) : doorProgress, 0, 1);
      const stag = d.stagger ?? 0;
      const isClosing = Boolean(doorClosing?.[d.doorIndex]);
      if (d.kind === 'slide') {
        const leafSide: -1 | 1 = d.slideDeltaZ >= 0 ? 1 : -1;
        const pose = evalPlugSlideDoor(
          raw,
          isClosing,
          leafSide,
          d.plugOutX ?? 0.085,
          Math.abs(d.slideDeltaZ),
          stag
        );
        d.mesh.position.x = d.baseX + pose.outX;
        d.mesh.position.z = d.baseZ + pose.slideZ;
        if (d.baseY !== undefined) d.mesh.position.y = d.baseY;
        d.mesh.rotation.y = pose.yaw;
        d.mesh.rotation.z = pose.roll;
        if (d.crankArms) {
          for (const arm of d.crankArms) {
            arm.rotation.y = -pose.armAngle;
          }
        }
        if (d.stepLightMat) {
          d.stepLightMat.emissiveIntensity = 0.04 + pose.stepGlow * (1.25 + darkness * 1.15);
        }
      } else if (d.kind === 'fold_l' || d.kind === 'fold_r') {
        const side: -1 | 1 = d.kind === 'fold_l' ? 1 : -1;
        const pose = evalFoldDoor(raw, isClosing, side, 1.48, stag);
        d.mesh.rotation.y = pose.angleY;
        d.mesh.position.x = d.baseX + pose.outX;
        if (d.baseY !== undefined) d.mesh.position.y = d.baseY + pose.dropY;
        if (d.stepLightMat) {
          d.stepLightMat.emissiveIntensity = 0.04 + pose.stepGlow * (1.1 + darkness * 1.0);
        }
      } else if (d.kind === 'bifold_l' || d.kind === 'bifold_r') {
        const dp = evalDoorCurve(raw, stag);
        const theta = dp * 1.48;
        const sgn = d.kind === 'bifold_l' ? -1 : 1;
        d.mesh.rotation.y = sgn * theta;
        if (d.innerLeaf) d.innerLeaf.rotation.y = -sgn * theta * 1.98;
      }
    }

    // Animated doorway indicator lamps & 3D cab door switches (rapid amber warn, amber blink moving, green open!)
    if (car.doorIndicatorMats) {
      const blinkFast = 0.5 + 0.5 * Math.sin(tNowDoor * 19.0);
      const blink = 0.5 + 0.5 * Math.sin(tNowDoor * 11.5);
      for (let di = 0; di < car.doorIndicatorMats.length; di++) {
        const mats = car.doorIndicatorMats[di];
        if (!mats || mats.length === 0) continue;
        const raw = isArr ? (doorProgress[di] ?? 0) : doorProgress;
        const isClosing = Boolean(doorClosing?.[di]);
        const isWarning = isClosing && raw > 0.02 && doorWarningTimer > 0;
        const isMoving = raw > 0.015 && raw < 0.985;
        const isOpen = raw >= 0.985;
        for (const m of mats) {
          if (isWarning) {
            m.emissive.setHex(0xff6b1a);
            m.emissiveIntensity = 0.25 + blinkFast * 3.0;
          } else if (isMoving) {
            m.emissive.setHex(isClosing ? 0xff7e1a : 0xffaa24);
            m.emissiveIntensity = 0.45 + blink * 2.1;
          } else if (isOpen) {
            m.emissive.setHex(0x38e866);
            m.emissiveIntensity = 1.65;
          } else {
            m.emissive.setHex(0x3a2e18);
            m.emissiveIntensity = 0.08;
          }
        }
      }
    }

    // Wipers
    if (car.wipers.length > 0) {
      const sweep = Math.sin(wiperPhase) * 0.72;
      for (const w of car.wipers) {
        w.rotation.z = sweep;
      }
    }

    // Cab lever & speedometer needle
    if (car.controllerLever) {
      car.controllerLever.rotation.y = -notch * 0.24;
    }
    if (car.speedNeedle) {
      const kmh = Math.min(60, Math.abs(speedMs) * 3.6);
      car.speedNeedle.rotation.z = THREE.MathUtils.lerp(1.15, -1.15, kmh / 60);
    }

    // Headlights (off / low / high), brake lamps & warm salon glow
    const hlEmit = hlMode === 2 ? 4.2 : hlMode === 1 ? 2.6 : 0.14;
    for (let mi = 0; mi < car.headlightMats.length; mi++) {
      // Keep secondary DRL mat (if present on LED tram) gently lit even when main beams are off
      const isDrl = Boolean(car.lightRig?.config.isLed && mi === 1);
      car.headlightMats[mi].emissiveIntensity = isDrl ? (headlightsOn ? 1.85 : 1.05) : hlEmit;
    }
    const isBraking = notch < 0 && Math.abs(speedMs) > 0.18;
    const tlEmit = isBraking ? 3.2 : headlightsOn ? 1.25 : 0.45;
    for (const m of car.taillightMats) m.emissiveIntensity = tlEmit;
    const salonManual = service?.salonLightLevel;
    const salonWarm = service?.salonLightWarm ?? true;
    const salonTintHex = salonWarm ? 0xffdfa0 : 0xe4f0ff;
    const salonEmit =
      salonManual !== undefined
        ? THREE.MathUtils.clamp(salonManual, 0, 1) * (1.35 + darkness * 0.9)
        : headlightsOn
          ? 1.05 + darkness * 0.95
          : 0.12 + darkness * 0.52;
    for (const m of car.salonMats) {
      m.emissive.setHex(salonTintHex);
      m.emissiveIntensity = salonEmit;
    }
    if (car.salon) {
      const tNow = service ? service.simTime : rig.beaconPhase;
      updateSalonRig(car.salon, passengerRatio, darkness, headlightsOn, tNow, speedMs, rollBounce, salonManual, salonWarm);
    }

    if (car.lightRig) {
      let maxDoor = 0;
      if (isArr) {
        for (let di = 0; di < doorProgress.length; di++) {
          if (doorProgress[di] > maxDoor) maxDoor = doorProgress[di];
        }
      } else {
        maxDoor = doorProgress;
      }
      // Aim main beam gently into upcoming curve (player lead car only)
      let curveAimX = 0;
      if (car.lightRig.config.isPlayer && car.lightRig.config.hasFrontCab) {
        const ahead = track.sample(track.wrapS(headS + 16), _tmpSample);
        // Positive curvature = turning left (-X), negative = turning right (+X)
        curveAimX = THREE.MathUtils.clamp(-ahead.curvature * 320, -8.5, 8.5);
      }
      updateTramLightRig(car.lightRig, hlMode, darkness, isBraking, maxDoor, curveAimX, wetness, dt, salonManual, salonWarm);
    }

    if (car.headlightSpot) {
      car.headlightSpot.intensity = headlightsOn ? 12 + darkness * 34 : 0;
    }
    for (const cone of car.headlightCones) {
      const cm = cone.material as THREE.MeshBasicMaterial;
      cm.opacity = headlightsOn ? 0.04 + darkness * 0.16 : 0;
      cone.visible = headlightsOn;
    }

    // Rotating/flashing amber warning beacons (toggleable on player СВ-04; always on for AI)
    const beaconsActive = service ? service.beaconsOn : true;
    for (const beacon of car.beacons) {
      if (beaconsActive) {
        const phase = rig.beaconPhase + beacon.phaseOffset;
        beacon.rotor.rotation.y = phase;
        const pulse = 0.5 + 0.5 * Math.sin(phase);
        const sharp = pulse * pulse;
        beacon.domeMat.emissiveIntensity = 0.55 + sharp * (2.6 + darkness * 1.4);
        if (beacon.light) {
          beacon.light.intensity = sharp * (3.2 + darkness * 9.5);
        }
      } else {
        beacon.domeMat.emissiveIntensity = 0.08;
        if (beacon.light) beacon.light.intensity = 0;
      }
    }

    // Animate СВ-04 telescoping tower, workers, safety cones, rail grinder & floodlight
    if (car.serviceRig) {
      const sr = car.serviceRig;
      const tp = service ? THREE.MathUtils.clamp(service.towerProgress, 0, 1) : 0;
      const localWireClear = ((_bogieWireYs[car.frontBogieIdx] + _bogieWireYs[car.rearBogieIdx]) * 0.5) - car.group.position.y;
      const safeMaxLift = Number.isFinite(localWireClear)
        ? THREE.MathUtils.clamp(localWireClear - 4.48, 0.25, sr.towerMaxLift)
        : sr.towerMaxLift;
      const liftY = tp * safeMaxLift;
      sr.towerLiftGroup.position.y = liftY;
      sr.ramPiston.scale.y = 0.9 + liftY;
      sr.ramPiston.position.y = 3.25 - 0.45 + liftY * 0.5;

      const tNow = service ? service.simTime : rig.beaconPhase;
      const repairing = Boolean(service?.repairing);
      const rType = service?.repairType ?? null;

      // Lineman rides on the tower once raised
      sr.linemanGroup.visible = tp > 0.14;
      if (sr.linemanGroup.visible) {
        if (repairing && rType === 'wire') {
          sr.linemanArm.rotation.x = 1.82 + Math.sin(tNow * 14) * 0.15;
          sr.linemanArm.rotation.z = Math.cos(tNow * 9) * 0.14;
        } else {
          sr.linemanArm.rotation.x = 0.35 + Math.sin(tNow * 2.1) * 0.08;
          sr.linemanArm.rotation.z = 0;
        }
      }

      // Ground crew & perimeter safety cones
      const showGround = repairing && (rType === 'rail' || rType === 'debris');
      sr.groundCrewGroup.visible = showGround;
      if (showGround) {
        sr.groundCrewGroup.position.z = rType === 'debris' ? -6.35 : -1.2;
        sr.groundCrewGroup.position.x = rType === 'debris' ? 1.05 : 1.48;
        sr.groundCrewGroup.rotation.y = rType === 'debris' ? 0.95 : Math.PI * 0.45;
        sr.groundCrewArm.rotation.x = 0.6 + Math.sin(tNow * (rType === 'rail' ? 15 : 6)) * 0.38;
      }

      const deployed = Boolean(service?.conesDeployed);
      sr.deployedConesGroup.visible = deployed;
      for (const sc of sr.stowedCones) sc.visible = !deployed;

      // Rail-grinder & sanding shoe assembly
      const gp = service ? THREE.MathUtils.clamp(service.grinderProgress, 0, 1) : 0;
      sr.grinderShoesGroup.position.y = THREE.MathUtils.lerp(0.28, 0.04, gp);
      const grinding = Boolean(service?.grindingActive);
      sr.grinderGlowMat.emissiveIntensity = grinding
        ? 1.4 + Math.abs(Math.sin(tNow * 29)) * 1.4
        : 0;

      // Independent tower work floodlight
      const flOn = Boolean(service?.floodlightOn);
      sr.floodLensMat.emissiveIntensity = flOn ? 3.4 : 0.1;
      sr.floodHead.rotation.y = flOn && repairing ? Math.sin(tNow * 1.3) * 0.35 : 0;
      sr.floodHead.rotation.x = rType === 'wire' && repairing ? 0.22 : -0.06;
      if (sr.floodSpot) {
        sr.floodSpot.intensity = flOn ? 14 + darkness * 34 : 0;
      }
      if (sr.floodCone) {
        sr.floodCone.visible = flOn;
        const fcMat = sr.floodCone.material as THREE.ShaderMaterial;
        const fcOp = flOn ? 0.038 + darkness * 0.11 : 0;
        if (fcMat.uniforms?.uOpacity) fcMat.uniforms.uOpacity.value = fcOp;
      }
    }

    // Update current collector with exact IK, stowage travel & dynamic spring bounce!
    if (car.collector) {
      const col = car.collector;
      const bSpanZ = car.frontBogieLocalZ - car.rearBogieLocalZ;
      const colFrac = Math.abs(bSpanZ) > 0.2
        ? THREE.MathUtils.clamp((col.pivot.position.z - car.rearBogieLocalZ) / bSpanZ, -0.35, 1.35)
        : 0.5;
      let wireY = THREE.MathUtils.lerp(_bogieWireYs[car.rearBogieIdx], _bogieWireYs[car.frontBogieIdx], colFrac);
      if (track !== _freeTrackProxy) {
        // Sample exact 3D polygonal contact-wire chord at the collector's own arc-length s (0 resampling loss!)
        const fbOffCol = rig.bogies[car.frontBogieIdx].offsetBehindHead;
        const pivotSCol = headS - fbOffCol - (col.pivot.position.z - car.frontBogieLocalZ);
        if (track.sampleWire) {
          wireY = track.sampleWire(pivotSCol, _wireWorld).y;
        } else {
          track.sample(pivotSCol, _tmpPoleSample);
          wireY = _tmpPoleSample.wireY;
        }
      }
      const pivotWorldY = car.group.position.y + col.pivot.position.y;
      const isSingleArm = col.type === 'pantograph' && (col.pantoVariant === 'single_arm' || (!col.pantoLowerB && Boolean(col.pantoLowerA)));
      const stowedDy = isSingleArm ? 0.39 : col.type === 'pantograph' ? 0.40 : col.type === 'bow' ? 0.34 : 0.28;
      const wireDy = THREE.MathUtils.clamp(wireY - pivotWorldY, stowedDy + 0.05, 3.1);
      const pantoPos = service?.pantoPos !== undefined ? service.pantoPos : 1.0;
      const pantoBounceM = service?.pantoBounceM ?? 0.0;
      // Smooth slight ambient wire-tracking flutter for AI trams/moving cars even without player physics
      const aiFlutter = service?.pantoBounceM === undefined
        ? Math.sin(rig.beaconPhase * 2.1) * Math.min(0.025, Math.abs(speedMs) * 0.0022) * pantoPos
        : 0;
      const rawDy = THREE.MathUtils.lerp(stowedDy, wireDy, THREE.MathUtils.clamp(pantoPos, 0, 1.05)) + pantoBounceM + aiFlutter;
      const dy = THREE.MathUtils.clamp(rawDy, stowedDy - 0.02, wireDy + 0.06);

      // Subtle lateral counter-roll for pantographs/bows; trolley poles swivel on a fixed roof turret
      if (col.type !== 'trolley_pole') {
        col.pivot.rotation.z = -avgRoll * 0.55 * THREE.MathUtils.clamp(pantoPos, 0, 1);
      }

      if (isSingleArm && col.pantoLowerA && col.pantoUpperA && col.pantoHead) {
        // Exact 2-link planar IK for СТК-002 knee-forward (-Z) single-arm half-pantograph
        const baseY = 0.22;
        const hingeZ = 0.32;
        const tipOffY = 0.06;
        const maxHeadY = baseY + col.armLen * 1.88;
        const headY = THREE.MathUtils.clamp(dy - tipOffY, baseY + 0.14, maxHeadY);
        const halfH = (headY - baseY) * 0.5;
        const cosA = THREE.MathUtils.clamp(halfH / col.armLen, 0.035, 0.94);
        const a = Math.acos(cosA);
        const sinA = Math.sin(a);
        // -X rotation tilts +Y forward toward -Z
        col.pantoLowerA.position.set(0, baseY, hingeZ);
        col.pantoLowerA.rotation.x = -a;
        const elbowY = baseY + col.armLen * cosA;
        const elbowZ = hingeZ - col.armLen * sinA;
        // Upper V-frame bridges exact elbow -> (0, headY, 0)
        const dz = -elbowZ;
        const dyU = headY - elbowY;
        const upperLen = Math.max(0.25, Math.hypot(dz, dyU));
        const phi = Math.atan2(dz, dyU);
        col.pantoUpperA.position.set(0, elbowY, elbowZ);
        col.pantoUpperA.rotation.x = phi;
        col.pantoUpperA.scale.set(1, upperLen / col.armLen, 1);
        col.pantoHead.position.set(0, headY, 0);
        // Level collector head gently against grade pitch + small dynamic bounce tilt
        col.pantoHead.rotation.x = THREE.MathUtils.clamp(
          -pitchBounce * 0.65 + pantoBounceM * 0.85,
          -0.22,
          0.22
        ) * THREE.MathUtils.clamp(pantoPos, 0, 1);
      } else if (col.type === 'pantograph' && col.pantoLowerA && col.pantoLowerB && col.pantoUpperA && col.pantoUpperB && col.pantoHead) {
        const halfH = Math.min(col.armLen * 0.92, Math.max(0.08, (dy - 0.22) * 0.5));
        const cosA = THREE.MathUtils.clamp(halfH / col.armLen, 0.06, 0.94);
        const angleFromVert = Math.acos(cosA);
        col.pantoLowerA.rotation.x = -angleFromVert;
        col.pantoLowerB.rotation.x = angleFromVert;
        const elbowZ = 0.32 + Math.sin(angleFromVert) * col.armLen;
        const elbowY = 0.2 + halfH;
        const upperAngle = Math.atan2(elbowZ, halfH);
        const upperLen = Math.hypot(elbowZ, halfH);
        const scaleY = upperLen / col.armLen;
        col.pantoUpperA.position.set(0, elbowY, -elbowZ);
        col.pantoUpperA.rotation.x = upperAngle;
        col.pantoUpperA.scale.set(1, scaleY, 1);
        col.pantoUpperB.position.set(0, elbowY, elbowZ);
        col.pantoUpperB.rotation.x = -upperAngle;
        col.pantoUpperB.scale.set(1, scaleY, 1);
        col.pantoHead.position.set(0, 0.2 + halfH * 2, 0);
        col.pantoHead.rotation.x = THREE.MathUtils.clamp(-pitchBounce * 0.55 + pantoBounceM * 0.7, -0.2, 0.2);
      } else if (
        col.type === 'trolley_pole' &&
        col.poleTurret &&
        col.arm &&
        col.poleUpperArm &&
        col.poleShoe &&
        col.poleState
      ) {
        // Real 3D overhead-wire tracking + 2-axis spring-damper dynamics + elastic flex + retriever rope!
        const ps = col.poleState;
        const cdt = THREE.MathUtils.clamp(dt, 0.001, 0.05);
        const dewired = Boolean(service?.pantoDewired);
        const dewireSide = service?.pantoDewireSide || 1;
        const isFree = track === _freeTrackProxy;
        const armLen = col.armLen;
        const splitFrac = col.poleSplitFrac ?? 0.54;
        const len1 = armLen * splitFrac;
        const len2 = armLen - len1;
        const tipOffY = 0.078;

        // World position of the pole elevation hinge pin (accounts for full carbody roll & pitch!)
        _hingeWorld
          .set(col.pivot.position.x, col.pivot.position.y + 0.24, col.pivot.position.z - 0.02)
          .applyQuaternion(car.group.quaternion)
          .add(car.group.position);

        let targetYaw = 0;
        let targetElev = 0.028;
        let targetFlex = 0;
        let lockedFlex = 0;
        let wireTrackValid = false;
        _wireFwd.set(0, 0, -1);

        const evalWireTarget = (sVal: number, out: THREE.Vector3, outTan?: THREE.Vector3) => {
          if (track.sampleWire) {
            track.sampleWire(sVal, out, outTan);
            out.y -= tipOffY;
          } else {
            track.sample(sVal, _tmpPoleSample);
            out.set(
              _tmpPoleSample.basePos.x + _tmpPoleSample.right.x * _tmpPoleSample.wireDx,
              _tmpPoleSample.wireY - tipOffY,
              _tmpPoleSample.basePos.z + _tmpPoleSample.right.z * _tmpPoleSample.wireDx
            );
            if (outTan) outTan.copy(_tmpPoleSample.forward).normalize();
          }
        };

        if (!isFree && !dewired && pantoPos > 0.04) {
          const pClamped = THREE.MathUtils.clamp(pantoPos, 0, 1.04);
          const onWire = pClamped >= 0.94;
          const dynBounce = pantoBounceM + aiFlutter;
          // Channel dynamic bounce into lively elastic rod flex while keeping the groove locked on the wire!
          targetFlex = onWire
            ? THREE.MathUtils.clamp(0.028 + (ps.elev - 0.36) * 0.04 - dynBounce * 0.75, 0.004, 0.075)
            : 0.008 * pClamped;
          const effFlex = ps.initialized ? THREE.MathUtils.lerp(ps.flex, targetFlex, Math.min(1, cdt * 18)) : targetFlex;
          const effArmLen = Math.hypot(len1 + len2 * Math.cos(effFlex), len2 * Math.sin(effFlex));

          // Exact arc-length coordinate s of pivot, then fixed-point + bisection against exact 3D polygonal chord
          const fbOffset = rig.bogies[car.frontBogieIdx].offsetBehindHead;
          const pivotS = headS - fbOffset - (col.pivot.position.z - car.frontBogieLocalZ);
          const estDy = THREE.MathUtils.clamp(wireY - _hingeWorld.y - tipOffY, 0.05, effArmLen * 0.92);
          let wireS = pivotS - Math.sqrt(Math.max(0.25, effArmLen * effArmLen - estDy * estDy));
          for (let iter = 0; iter < 6; iter++) {
            evalWireTarget(wireS, _wireWorld);
            const dist = _hingeWorld.distanceTo(_wireWorld);
            if (Math.abs(dist - effArmLen) < 1e-4) break;
            wireS += (dist - effArmLen) * 0.9;
          }
          // Bracket & bisect for exact sub-millimeter intersection across sharp polygonal wire kinks & tight curves
          let sNear = Math.min(pivotS - 0.1, wireS + 0.6);
          let sFar = wireS - 0.6;
          evalWireTarget(sNear, _wireWorld);
          let dNear = _hingeWorld.distanceTo(_wireWorld) - effArmLen;
          evalWireTarget(sFar, _wireWorld);
          let dFar = _hingeWorld.distanceTo(_wireWorld) - effArmLen;
          for (let ex = 0; ex < 5 && dNear > 0; ex++) {
            sNear = Math.min(pivotS, sNear + 0.8);
            evalWireTarget(sNear, _wireWorld);
            dNear = _hingeWorld.distanceTo(_wireWorld) - effArmLen;
          }
          for (let ex = 0; ex < 5 && dFar < 0; ex++) {
            sFar -= 0.8;
            evalWireTarget(sFar, _wireWorld);
            dFar = _hingeWorld.distanceTo(_wireWorld) - effArmLen;
          }
          if (dNear <= 0 && dFar >= 0) {
            for (let bi = 0; bi < 12; bi++) {
              const sMid = 0.5 * (sNear + sFar);
              evalWireTarget(sMid, _wireWorld);
              const dMid = _hingeWorld.distanceTo(_wireWorld) - effArmLen;
              if (dMid < 0) sNear = sMid;
              else sFar = sMid;
            }
            wireS = 0.5 * (sNear + sFar);
          }
          evalWireTarget(wireS, _wireWorld, _wireFwd);
          if (!onWire) {
            _wireWorld.y += dynBounce * pClamped;
          }

          // Express hinge -> wire vector in carbody-local frame
          _qInvCar.copy(car.group.quaternion).invert();
          _toWireLocal.subVectors(_wireWorld, _hingeWorld).applyQuaternion(_qInvCar);
          const safeZ = Math.max(0.25, _toWireLocal.z);
          const wireYaw = THREE.MathUtils.clamp(Math.atan2(_toWireLocal.x, safeZ), -0.88, 0.88);
          const horiz = Math.hypot(_toWireLocal.x, safeZ);
          const wireElev = THREE.MathUtils.clamp(Math.atan2(_toWireLocal.y, horiz), 0.025, 1.12);

          targetYaw = onWire ? wireYaw : wireYaw * pClamped * pClamped;
          targetElev = onWire ? wireElev : THREE.MathUtils.lerp(0.028, wireElev, pClamped);
          wireTrackValid = onWire;
          lockedFlex = effFlex;
          ps.flex = effFlex;
        } else if (dewired) {
          // Dewired: spring throws pole up & sideways toward outside of curve, then retriever catches it
          if (!ps.dewired) {
            ps.yawVel += dewireSide * 2.4;
            ps.elevVel += 1.65;
            ps.ropeSwayVel += dewireSide * 0.95;
          }
          targetYaw = dewireSide * 0.4;
          targetElev = THREE.MathUtils.clamp(0.16 + pantoPos * 0.46, 0.24, 0.92);
          targetFlex = -0.012;
        }
        ps.dewired = dewired;

        // Snap cleanly on first frame or after teleport / route switch (no violent whip!)
        const jumpD2 =
          (_hingeWorld.x - ps.lastHingeX) ** 2 +
          (_hingeWorld.y - ps.lastHingeY) ** 2 +
          (_hingeWorld.z - ps.lastHingeZ) ** 2;
        if (!ps.initialized || jumpD2 > 25) {
          ps.yaw = targetYaw;
          ps.elev = targetElev;
          ps.flex = targetFlex;
          ps.yawVel = 0;
          ps.elevVel = 0;
          ps.flexVel = 0;
          ps.ropeSway = 0;
          ps.ropeSwayVel = 0;
          ps.initialized = true;
        } else {
          // 2-substep spring-damper integration (groove capture on wire damps relative velocity to wire, no roll lag!)
          const kYaw = wireTrackValid ? 520 : dewired ? 14 : 24;
          const cYaw = wireTrackValid ? 40 : dewired ? 2.6 : 6.4;
          const kElev = wireTrackValid ? 420 : dewired ? 28 : 34;
          const cElev = wireTrackValid ? 34 : dewired ? 5.2 : 8.2;
          const kFlex = 140;
          const cFlex = 13;
          const tYawVel = wireTrackValid ? THREE.MathUtils.clamp((targetYaw - ps.lastYaw) / cdt, -6, 6) : 0;
          const tElevVel = wireTrackValid ? THREE.MathUtils.clamp((targetElev - ps.elev) / cdt, -4, 4) * 0.5 : 0;
          const sub = 2;
          const h = cdt / sub;
          for (let k = 0; k < sub; k++) {
            ps.yawVel += ((targetYaw - ps.yaw) * kYaw - (ps.yawVel - tYawVel) * cYaw) * h;
            ps.yaw += ps.yawVel * h;
            ps.elevVel += ((targetElev - ps.elev) * kElev - (ps.elevVel - tElevVel) * cElev) * h;
            ps.elev += ps.elevVel * h;
            ps.flexVel += ((targetFlex - ps.flex) * kFlex - ps.flexVel * cFlex) * h;
            ps.flex += ps.flexVel * h;
          }
          // When captured in the wire groove, keep shoe mechanically seated within realistic flange play (±2.5 cm)
          if (wireTrackValid) {
            // Mechanically captured inside the brass harp cheeks: zero lateral/vertical drift off the wire!
            ps.yaw = targetYaw;
            ps.yawVel = tYawVel;
            ps.elev = targetElev;
            ps.elevVel = tElevVel;
            ps.flex = lockedFlex;
            ps.flexVel = 0;
          }
          ps.yaw = THREE.MathUtils.clamp(ps.yaw, -0.88, 0.88);
          ps.elev = THREE.MathUtils.clamp(ps.elev, 0.02, 1.15);
          ps.flex = THREE.MathUtils.clamp(ps.flex, -0.05, 0.09);
        }
        ps.lastHingeX = _hingeWorld.x;
        ps.lastHingeY = _hingeWorld.y;
        ps.lastHingeZ = _hingeWorld.z;

        // Apply turret yaw + exact trigonometric 2-segment bow compensation (tip lands on _wireWorld to 0.00 mm!)
        col.poleTurret.rotation.y = ps.yaw;
        const flexAlpha = Math.atan2(len2 * Math.sin(ps.flex), len1 + len2 * Math.cos(ps.flex));
        const lowerRotX = -(ps.elev + flexAlpha);
        const upperRotX = ps.flex;
        col.arm.rotation.x = lowerRotX;
        col.poleUpperArm.rotation.x = upperRotX;

        // Orient swiveling contact wheel/shoe horizontal & strictly tangent to the actual 3D wire chord!
        const netElev = -(lowerRotX + upperRotX);
        _qTurret.setFromAxisAngle(_yAxis, ps.yaw);
        _qArm.setFromAxisAngle(_xAxis, -netElev);
        _qParent.copy(car.group.quaternion).multiply(_qTurret).multiply(_qArm);
        if (wireTrackValid) {
          _wireFwd.y = 0;
          if (_wireFwd.lengthSq() < 1e-6) _wireFwd.set(0, 0, -1);
          else _wireFwd.normalize();
          _wireRight.crossVectors(_wireFwd, WORLD_UP).normalize();
          _wireNegFwd.copy(_wireFwd).negate();
          _mWire.makeBasis(_wireRight, WORLD_UP, _wireNegFwd);
          _qWire.setFromRotationMatrix(_mWire);
          col.poleShoe.quaternion.copy(_qParent).invert().multiply(_qWire);
        } else {
          // Off wire: keep shoe level horizontally & aligned with turret direction
          col.poleShoe.rotation.set(netElev, 0, 0);
        }

        // Compute pivot-local shoe rope-eye point & update sagging catenary retriever rope in-place
        const e1 = -lowerRotX;
        const e2 = netElev;
        const reachZ = Math.cos(e1) * len1 + Math.cos(e2) * len2;
        const reachY = Math.sin(e1) * len1 + Math.sin(e2) * len2;
        const sinY = Math.sin(ps.yaw);
        const cosY = Math.cos(ps.yaw);
        _ropeA.set(sinY * reachZ, 0.24 + reachY - 0.055, -0.02 + cosY * reachZ);

        // Record actual 3D tracking error for diagnostics
        if (wireTrackValid) {
          _pA.set(sinY * reachZ, reachY, cosY * reachZ).applyQuaternion(car.group.quaternion).add(_hingeWorld);
          ps.lastWireErrM = _pA.distanceTo(_wireWorld);
        } else {
          ps.lastWireErrM = 0;
        }
        ps.lastYaw = targetYaw;

        if (col.poleRope && col.poleReelLocal) {
          const absSpd = Math.abs(speedMs);
          const wind = Math.sin(rig.beaconPhase * (0.9 + absSpd * 0.06)) * (0.015 + absSpd * 0.008);
          const yawKick = -ps.yawVel * 0.42;
          ps.ropeSwayVel += ((wind - ps.ropeSway) * 26 - ps.ropeSwayVel * 4.2 + yawKick * 8) * cdt;
          ps.ropeSway = THREE.MathUtils.clamp(ps.ropeSway + ps.ropeSwayVel * cdt, -0.45, 0.45);

          const attr = col.poleRope.geometry.getAttribute('position') as THREE.BufferAttribute;
          const arr = attr.array as Float32Array;
          const segs = attr.count - 1;
          const rx = col.poleReelLocal.x;
          const ry = col.poleReelLocal.y;
          const rz = col.poleReelLocal.z;
          const sagAmt = dewired ? 0.14 : Math.max(0.12, 0.32 - Math.abs(ps.yaw) * 0.26 - (1 - THREE.MathUtils.clamp(pantoPos, 0, 1)) * 0.1);
          const isVertDrop = Math.abs(ry - _ropeA.y) > Math.abs(rz - _ropeA.z) * 1.05;
          for (let k = 0; k <= segs; k++) {
            const t = k / segs;
            const arc = 4 * t * (1 - t);
            arr[k * 3] = _ropeA.x + (rx - _ropeA.x) * t + arc * ps.ropeSway;
            arr[k * 3 + 1] = _ropeA.y + (ry - _ropeA.y) * t - (isVertDrop ? 0 : arc * sagAmt);
            arr[k * 3 + 2] = _ropeA.z + (rz - _ropeA.z) * t + (isVertDrop ? arc * sagAmt * 0.62 : 0);
          }
          attr.needsUpdate = true;
        }
      } else if (col.arm) {
        const sinElev = THREE.MathUtils.clamp((dy - 0.16) / col.armLen, 0.025, 0.94);
        // Negative X rotation lifts +Z trailing pole upward!
        col.arm.rotation.x = -Math.asin(sinElev);
      }
    }
  }

  // 3. Flex accordion bellows ("гармошка") between ТС-02 sections
  if (rig.bellows) {
    const fc = rig.cars[rig.bellows.frontCarIdx];
    const rc = rig.cars[rig.bellows.rearCarIdx];
    _pA.set(0, 1.92, fc.rearPortalLocalZ).applyQuaternion(fc.group.quaternion).add(fc.group.position);
    _pB.set(0, 1.92, rc.frontPortalLocalZ).applyQuaternion(rc.group.quaternion).add(rc.group.position);
    _qA.copy(fc.group.quaternion);
    _qB.copy(rc.group.quaternion);

    const n = rig.bellows.ribs.length;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const rib = rig.bellows.ribs[i];
      rib.position.lerpVectors(_pA, _pB, t);
      rib.quaternion.slerpQuaternions(_qA, _qB, t);
    }
    if (rig.bellows.turntable) {
      const cb = rig.bogies[1].group;
      rig.bellows.turntable.position.set(cb.position.x, cb.position.y + 0.8, cb.position.z);
      rig.bellows.turntable.quaternion.copy(cb.quaternion);
    }
    if (rig.bellows.lampMat) {
      const sm = service?.salonLightLevel;
      const sw = service?.salonLightWarm ?? true;
      const eff = sm !== undefined ? THREE.MathUtils.clamp(sm, 0, 1) : THREE.MathUtils.clamp(Math.max(headlightsOn ? 0.68 : 0.16, darkness * 0.92), 0, 1);
      rig.bellows.lampMat.emissive.setHex(sw ? 0xffdfa0 : 0xe4f0ff);
      rig.bellows.lampMat.emissiveIntensity = eff * (1.75 + darkness * 0.45);
    }
  }

  // 4. Stretch & orient drawbar coupler + sagging MU jumper cables on ТК-01 СМЕ
  if (rig.coupler) {
    const fc = rig.cars[rig.coupler.frontCarIdx];
    const rc = rig.cars[rig.coupler.rearCarIdx];
    _pA.set(0, 0.68, fc.rearPortalLocalZ + 0.08).applyQuaternion(fc.group.quaternion).add(fc.group.position);
    _pB.set(0, 0.68, rc.frontPortalLocalZ - 0.08).applyQuaternion(rc.group.quaternion).add(rc.group.position);
    _mid.lerpVectors(_pA, _pB, 0.5);
    const dist = Math.max(0.2, _pA.distanceTo(_pB));
    rig.coupler.bar.position.copy(_mid);
    rig.coupler.bar.scale.set(1, 1, dist);
    rig.coupler.bar.lookAt(_pB);

    for (let i = 0; i < rig.coupler.cables.length; i++) {
      const sx = i === 0 ? -0.44 : 0.44;
      _pA.set(sx, 1.18, fc.rearPortalLocalZ).applyQuaternion(fc.group.quaternion).add(fc.group.position);
      _pB.set(sx, 1.18, rc.frontPortalLocalZ).applyQuaternion(rc.group.quaternion).add(rc.group.position);
      _mid.lerpVectors(_pA, _pB, 0.5);
      _mid.y -= 0.14;
      const c = rig.coupler.cables[i];
      c.position.copy(_mid);
      c.scale.set(1, 1, Math.max(0.2, _pA.distanceTo(_pB) * 1.12));
      c.lookAt(_pB);
    }
  }
}

export function getTramCollectorTipWorld(rig: TramRig, out = _tipPos): THREE.Vector3 {
  rig.root.updateMatrixWorld(true);
  const col = rig.cars.find((c) => c.collector)?.collector;
  if (col) {
    return col.tip.getWorldPosition(out);
  }
  return out.copy(rig.cars[0].group.position).add(new THREE.Vector3(0, 4.6, 0));
}

/** Convenience helper returning world position & quaternion of driver cab eye */
export function getTramCabEye(
  rig: TramRig,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion
): void {
  const car = rig.cars[0];
  const local = car.cabEyeLocal ?? new THREE.Vector3(0, 2.2, -4.5);
  outPos.copy(local).applyQuaternion(car.group.quaternion).add(car.group.position);
  outQuat.copy(car.group.quaternion);
}

/** Elevated catenary-tower inspection camera eye for СВ-04 (rises with telescoping lift!) */
export function getTramTowerEye(
  rig: TramRig,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion
): void {
  const car = rig.cars[0];
  const liftY = car.serviceRig ? car.serviceRig.towerLiftGroup.position.y : 0;
  // Slightly left & aft on the work platform so the player sees the wire, pantograph, lineman & road ahead
  outPos
    .set(-0.48, 4.52 + liftY, 1.35)
    .applyQuaternion(car.group.quaternion)
    .add(car.group.position);
  outQuat.copy(car.group.quaternion);
}

/** Returns world-space spark origin for СВ-04 grinder shoes or active repair crew */
export function getTramServiceSparkPoint(
  rig: TramRig,
  kind: 'wire' | 'rail' | 'grinder_l' | 'grinder_r',
  out = _tipPos
): THREE.Vector3 {
  const car = rig.cars[0];
  const liftY = car.serviceRig ? car.serviceRig.towerLiftGroup.position.y : 0;
  if (kind === 'wire') {
    out.set(0.12, 4.78 + liftY, 0.35);
  } else if (kind === 'rail') {
    out.set(0.76, 0.12, -1.15);
  } else if (kind === 'grinder_l') {
    out.set(-0.72, 0.08, (Math.random() - 0.5) * 1.1);
  } else {
    out.set(0.72, 0.08, (Math.random() - 0.5) * 1.1);
  }
  return out.applyQuaternion(car.group.quaternion).add(car.group.position);
}

/** Exported factory helper for TramId convenience */
export function getTramCenterWorld(rig: TramRig, out: THREE.Vector3): THREE.Vector3 {
  if (rig.cars.length === 1) {
    return out.copy(rig.cars[0].group.position).add(new THREE.Vector3(0, 1.8, 0));
  }
  return out
    .lerpVectors(rig.cars[0].group.position, rig.cars[rig.cars.length - 1].group.position, 0.5)
    .add(new THREE.Vector3(0, 1.8, 0));
}

export type _UnusedTramId = TramId;
