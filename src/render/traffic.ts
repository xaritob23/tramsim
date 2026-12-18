import { destinationLabelForTrack, initialDestinationLabel, isLedDestinationTram } from '../sim/destinations';
import { setTramDestination } from './tramBuilder';
import * as THREE from 'three';
import type { RouteId, TrackSample, TramId } from '../types';
import { MAIN_BRIDGE, ROUTE_ORDER } from '../sim/routes';
import type { RouteTrackBundle } from '../sim/network';
import { TRAM_SPECS } from '../sim/trams';
import { TrackSpline } from '../sim/track';
import { TextureLibrary } from './textures';
import { buildTram, TramRig, updateTramPose } from './tramBuilder';
import { mergeStaticGroup } from './meshBatcher';
import { buildSalonPassenger } from './tramSalon';

export type { RouteTrackBundle };

const WORLD_UP = new THREE.Vector3(0, 1, 0);

interface AiTram {
  tramId: TramId;
  routeId: RouteId;
  rig: TramRig;
  track: TrackSpline;
  isSameTrack: boolean;
  s: number;
  baseSpeed: number;
  speed: number;
  passengerRatio: number;
  /** Ideal headS positions of passenger stops along this AI tram's track (empty for service tram / oncoming-only) */
  stopSList: number[];
  lastStopIdx: number;
  dwellTimer: number;
  doorProgress: number;
  doorClosing: boolean[];
}

interface RoadVehicle {
  mesh: THREE.Group;
  track: TrackSpline;
  s: number;
  spanStart: number;
  spanEnd: number;
  laneOffset: number;
  baseSpeed: number;
  speed: number;
  length: number;
  headMat: THREE.MeshBasicMaterial;
  tailMat: THREE.MeshBasicMaterial;
  wheels: THREE.Object3D[];
  wheelRadius: number;
}

interface RiverBarge {
  mesh: THREE.Group;
  x: number;
  z: number;
  speed: number;
}

export interface TrafficSystem {
  root: THREE.Group;
  aiTrams: AiTram[];
  update: (
    dt: number,
    activeRouteId: RouteId,
    playerS: number,
    darkness: number,
    cameraPos?: THREE.Vector3,
    playerWorldPos?: THREE.Vector3
  ) => void;
  getSameTrackAiS: (routeId: RouteId) => number[];
  getAllAiTramWorldXZ: () => { x: number; z: number; routeId: RouteId }[];
  /** Syncs active AI pool when player changes tram (removes AI service tram if player drives it!) */
  setPlayerTram: (playerTramId: TramId) => void;
  /** Remove AI bots on noAiWhenSelected routes when player picks them, and restore when switching away */
  setPlayerRoute: (newPlayerRouteId: RouteId | null) => void;
  /** Shifts any AI tram away from the player's chosen terminus spawn point */
  clearNearWorldPos: (x: number, z: number, minDist?: number) => void;
  dispose: () => void;
}

interface BuiltVehicle {
  group: THREE.Group;
  headMat: THREE.MeshBasicMaterial;
  tailMat: THREE.MeshBasicMaterial;
  wheels: THREE.Object3D[];
  wheelRadius: number;
}

function makeWheel(radius: number, width: number, tireMat: THREE.Material, hubMat: THREE.Material): THREE.Group {
  const wg = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 16), tireMat);
  tire.rotation.z = Math.PI * 0.5;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.015, 12), hubMat);
  hub.rotation.z = Math.PI * 0.5;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.24, radius * 0.24, width + 0.025, 8), tireMat);
  cap.rotation.z = Math.PI * 0.5;
  wg.add(tire, hub, cap);
  return wg;
}

/** Upgraded rounded retro yellow Karnapur city taxi (local -Z forward) */
function buildCityTaxi(): BuiltVehicle {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#d8a620', roughness: 0.42, metalness: 0.2 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#e2b534', roughness: 0.45, metalness: 0.16 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.72 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#d2d6da', roughness: 0.24, metalness: 0.88 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#24343b', roughness: 0.12, metalness: 0.65 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#171717', roughness: 0.92 });
  const headMat = new THREE.MeshBasicMaterial({ color: '#fff3c4' });
  const tailMat = new THREE.MeshBasicMaterial({ color: '#d9281e' });

  // Main lower rounded body tub
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.5, 4.18), bodyMat);
  lower.position.y = 0.56;
  lower.castShadow = true;
  g.add(lower);

  // Rounded sloped front hood & rear trunk domes
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.18, 1.32), bodyMat);
  hood.position.set(0, 0.84, -1.32);
  hood.rotation.x = 0.11;
  g.add(hood);
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.16, 1.05), bodyMat);
  trunk.position.set(0, 0.82, 1.44);
  trunk.rotation.x = -0.14;
  g.add(trunk);

  // Rounded front fender shoulders
  for (const sx of [-0.66, 0.66]) {
    const fender = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 1.35, 10), bodyMat);
    fender.rotation.x = Math.PI * 0.5;
    fender.position.set(sx, 0.76, -1.34);
    g.add(fender);
  }

  // Signature black taxi belt stripe & chrome side trim
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.11, 4.2), stripeMat);
  stripe.position.y = 0.6;
  g.add(stripe);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(1.71, 0.03, 3.9), chromeMat);
  trim.position.y = 0.76;
  g.add(trim);

  // Greenhouse cabin with sloped windshield/rear glass & A/B/C pillars
  const cabinCore = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.5, 1.98), glassMat);
  cabinCore.position.set(0, 1.12, 0.12);
  g.add(cabinCore);
  for (const sx of [-0.7, 0.7]) {
    for (const pz of [-0.78, 0.12, 1.02]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, pz === 0.12 ? 0.1 : 0.14), bodyMat);
      pil.position.set(sx, 1.12, pz);
      g.add(pil);
    }
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.11, 1.88), roofMat);
  roof.position.set(0, 1.4, 0.12);
  roof.castShadow = true;
  g.add(roof);

  // Illuminated TAXI roof topper
  const topper = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.14, 0.2),
    new THREE.MeshStandardMaterial({ color: '#1b1b1b', emissive: '#ffcf48', emissiveIntensity: 0.7 })
  );
  topper.position.set(0, 1.52, -0.18);
  g.add(topper);

  // Chrome slatted grille & twin round recessed headlamps
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.26, 0.06), chromeMat);
  grille.position.set(0, 0.62, -2.09);
  g.add(grille);
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.02, 0.08), stripeMat);
    slat.position.set(0, 0.54 + i * 0.055, -2.1);
    g.add(slat);
  }
  for (const sx of [-0.58, 0.58]) {
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.02, 6, 14), chromeMat);
    bezel.position.set(sx, 0.68, -2.1);
    const hl = new THREE.Mesh(new THREE.CircleGeometry(0.1, 12), headMat);
    hl.rotation.y = Math.PI;
    hl.position.set(sx, 0.68, -2.11);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.05), tailMat);
    tl.position.set(sx, 0.68, 2.1);
    g.add(bezel, hl, tl);
    // Side mirror
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.07), chromeMat);
    mir.position.set(sx * 1.48, 0.94, -0.62);
    g.add(mir);
  }

  // Front & rear chrome bumpers with overriders
  for (const sz of [-2.16, 2.16]) {
    const bmp = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.12, 0.12), chromeMat);
    bmp.position.set(0, 0.36, sz);
    g.add(bmp);
  }

  // 4 rotating wheels with chrome hubcaps
  const wheelRadius = 0.29;
  const wheels: THREE.Object3D[] = [];
  for (const sx of [-0.79, 0.79]) {
    for (const sz of [-1.28, 1.24]) {
      const w = makeWheel(wheelRadius, 0.18, tireMat, chromeMat);
      w.position.set(sx, wheelRadius, sz);
      g.add(w);
      wheels.push(w);
    }
  }

  return { group: g, headMat, tailMat, wheels, wheelRadius };
}

/**
 * Completely reworked detailed Bajaj RE-style 3-wheel tuk-tuk (auto-rickshaw, local -Z forward).
 * Features forked single front wheel & curved mudguard, tapered metal nose cowl, headlamp & blinkers,
 * tubular crash bumper, framed sloped windshield + wiper + mirrors, open passenger cabin with driver,
 * ribbed arched canvas canopy, twin rear wheels in arches, and louvered rear engine hood!
 */
function buildAutoRickshaw(variantSeed: number): BuiltVehicle {
  const g = new THREE.Group();
  const isClassic = variantSeed % 2 === 0;
  const lowerColor = isClassic ? '#1f6a44' : '#232629';
  const canopyColor = isClassic ? '#e4b722' : '#d9a41e';

  const bodyMat = new THREE.MeshStandardMaterial({ color: lowerColor, roughness: 0.48, metalness: 0.22 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#e6b822', roughness: 0.5, metalness: 0.12 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: canopyColor, roughness: 0.86, metalness: 0.02, side: THREE.DoubleSide });
  const canopyRibMat = new THREE.MeshStandardMaterial({ color: '#9c7812', roughness: 0.9 });
  const pipeMat = new THREE.MeshStandardMaterial({ color: '#222426', roughness: 0.55, metalness: 0.72 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#cfd4d8', roughness: 0.25, metalness: 0.88 });
  const seatMat = new THREE.MeshStandardMaterial({ color: '#2a221d', roughness: 0.88 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: '#18191a', roughness: 0.92 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#7f9fa4',
    transparent: true,
    opacity: 0.34,
    roughness: 0.1,
    metalness: 0.3,
    side: THREE.DoubleSide,
  });
  const headMat = new THREE.MeshBasicMaterial({ color: '#fff6d0' });
  const amberMat = new THREE.MeshBasicMaterial({ color: '#ff9618' });
  const tailMat = new THREE.MeshBasicMaterial({ color: '#e0261b' });

  const wheelRadius = 0.2;
  const wheels: THREE.Object3D[] = [];

  // ── 1. Flat steel chassis pan & running-board footrests
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.09, 2.08), pipeMat);
  chassis.position.set(0, 0.27, 0.1);
  chassis.castShadow = true;
  g.add(chassis);
  const floorDeck = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.05, 1.92), rubberMat);
  floorDeck.position.set(0, 0.33, 0.12);
  g.add(floorDeck);

  // ── 2. Single forked front wheel + curved sheet-metal fender/mudguard!
  const frontWheel = makeWheel(wheelRadius, 0.13, rubberMat, chromeMat);
  frontWheel.position.set(0, wheelRadius, -1.02);
  g.add(frontWheel);
  wheels.push(frontWheel);

  const fenderGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.18, 12, 1, false, -Math.PI * 0.42, Math.PI * 0.84);
  fenderGeo.rotateZ(Math.PI * 0.5);
  const fender = new THREE.Mesh(fenderGeo, bodyMat);
  fender.position.set(0, 0.22, -1.02);
  g.add(fender);

  const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 0.58, 8), pipeMat);
  fork.position.set(0, 0.5, -0.96);
  fork.rotation.x = 0.28;
  g.add(fork);

  // ── 3. Tapered rounded Bajaj-style front metal nose cowl/apron!
  const noseCore = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.58, 0.66, 12, 1, false, Math.PI * 0.5, Math.PI), bodyMat);
  noseCore.scale.set(1.06, 1, 0.82);
  noseCore.position.set(0, 0.72, -0.78);
  noseCore.castShadow = true;
  g.add(noseCore);

  // Yellow wrap-around shoulder stripe on the nose cowl
  const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(0.555, 0.56, 0.11, 12, 1, false, Math.PI * 0.5, Math.PI), accentMat);
  noseBand.scale.set(1.065, 1, 0.83);
  noseBand.position.set(0, 0.96, -0.78);
  g.add(noseBand);

  // Lower flat tapered apron sides enclosing driver's feet
  const noseSide = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.66, 0.36), bodyMat);
  noseSide.position.set(0, 0.72, -0.62);
  g.add(noseSide);

  // Single iconic round central chrome headlamp + twin amber turn signals
  const hlHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.085, 0.08, 14), chromeMat);
  hlHousing.rotation.x = Math.PI * 0.5;
  hlHousing.position.set(0, 0.68, -1.24);
  const hlLens = new THREE.Mesh(new THREE.CircleGeometry(0.082, 12), headMat);
  hlLens.rotation.y = Math.PI;
  hlLens.position.set(0, 0.68, -1.285);
  g.add(hlHousing, hlLens);

  for (const sx of [-0.36, 0.36]) {
    const ind = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.065, 0.06), amberMat);
    ind.position.set(sx, 0.68, -1.16);
    ind.rotation.y = sx * -0.45;
    g.add(ind);
  }

  // Painted yellow license plate below nose
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.02), accentMat);
  plate.position.set(0, 0.51, -1.24);
  g.add(plate);

  // Curved tubular steel front bumper / crash guard
  const bumper = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.024, 6, 14, Math.PI), pipeMat);
  bumper.rotation.x = Math.PI * 0.5;
  bumper.rotation.z = Math.PI;
  bumper.scale.set(1.06, 0.85, 1);
  bumper.position.set(0, 0.42, -0.82);
  g.add(bumper);

  // ── 4. Sloped framed windshield, rubber gasket, single wiper & twin side mirrors
  const wsFrame = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.48, 0.045), accentMat);
  wsFrame.position.set(0, 1.24, -0.88);
  wsFrame.rotation.x = -0.24;
  // Build open frame border + clear glass
  const wsTop = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.055, 0.05), accentMat);
  wsTop.position.set(0, 1.46, -0.82);
  const wsBot = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.05, 0.055), accentMat);
  wsBot.position.set(0, 1.03, -0.94);
  const wsGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.39), glassMat);
  wsGlass.position.set(0, 1.245, -0.885);
  wsGlass.rotation.x = -0.24;
  g.add(wsTop, wsBot, wsGlass);
  // Corner windshield pillars
  for (const sx of [-0.52, 0.52]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.05), accentMat);
    pil.position.set(sx, 1.245, -0.88);
    pil.rotation.x = -0.24;
    g.add(pil);
    // Exterior side mirror on thin black stalk
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.2, 5), pipeMat);
    stalk.rotation.z = sx * -1.1;
    stalk.position.set(sx * 1.18, 1.14, -0.84);
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.13, 0.08), pipeMat);
    mir.position.set(sx * 1.36, 1.17, -0.84);
    g.add(stalk, mir);
  }
  // Tiny single wiper blade
  const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.28, 0.015), rubberMat);
  wiper.position.set(0.05, 1.18, -0.91);
  wiper.rotation.z = -0.45;
  wiper.rotation.x = -0.24;
  g.add(wiper);
  void wsFrame;

  // ── 5. Sculpted rear body tub (open passenger doorways on both sides!) & louvered engine hood
  for (const sx of [-0.56, 0.56]) {
    // Low doorstep sill beside passenger bay
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.22, 0.96), bodyMat);
    sill.position.set(sx, 0.46, 0.02);
    g.add(sill);
    // Tall curved rear quarter panel over rear wheel
    const qPanel = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.62, 0.72), bodyMat);
    qPanel.position.set(sx, 0.68, 0.84);
    qPanel.castShadow = true;
    g.add(qPanel);
    const qStripe = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.09, 0.72), accentMat);
    qStripe.position.set(sx, 0.93, 0.84);
    g.add(qStripe);
    // Black curved side safety bar across left/right doorway
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.86, 6), pipeMat);
    guard.rotation.x = Math.PI * 0.5;
    guard.position.set(sx * 1.01, 0.68, 0.06);
    g.add(guard);
  }

  // Rear vertical bulkhead + sloped louvered rear engine cover
  const rearWall = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.64, 0.14), bodyMat);
  rearWall.position.set(0, 0.68, 1.14);
  rearWall.castShadow = true;
  g.add(rearWall);
  const rearStripe = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.1, 0.16), accentMat);
  rearStripe.position.set(0, 0.94, 1.14);
  g.add(rearStripe);
  for (let i = 0; i < 4; i++) {
    const louvre = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.022, 0.04), pipeMat);
    louvre.position.set(0, 0.46 + i * 0.065, 1.22);
    g.add(louvre);
  }
  // Twin rear tail/brake lights + rear bumper pipe
  for (const sx of [-0.42, 0.42]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.05), tailMat);
    tl.position.set(sx, 0.66, 1.22);
    const ti = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.05), amberMat);
    ti.position.set(sx + Math.sign(sx) * 0.12, 0.66, 1.22);
    g.add(tl, ti);
  }
  const rBump = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.22, 6), pipeMat);
  rBump.rotation.z = Math.PI * 0.5;
  rBump.position.set(0, 0.36, 1.26);
  g.add(rBump);

  // Twin rear wheels
  for (const sx of [-0.58, 0.58]) {
    const rw = makeWheel(wheelRadius, 0.15, rubberMat, chromeMat);
    rw.position.set(sx, wheelRadius, 0.78);
    g.add(rw);
    wheels.push(rw);
  }

  // ── 6. Interior: handlebar, driver saddle + miniature driver figure, rear passenger bench!
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 6), pipeMat);
  stem.position.set(0, 0.88, -0.78);
  const hbar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.54, 6), chromeMat);
  hbar.rotation.z = Math.PI * 0.5;
  hbar.position.set(0, 1.02, -0.76);
  g.add(stem, hbar);

  const dSeat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.36), seatMat);
  dSeat.position.set(0, 0.62, -0.34);
  const dBack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.32, 0.08), seatMat);
  dBack.position.set(0, 0.8, -0.18);
  g.add(dSeat, dBack);

  // Reuse compact stylized seated driver inside the open tuk-tuk cab!
  const driver = buildSalonPassenger(300 + variantSeed * 41, true, 0);
  driver.scale.setScalar(0.74);
  driver.position.set(0, 0.34, -0.34);
  g.add(driver);

  // Rear padded passenger bench
  const pSeat = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.12, 0.44), seatMat);
  pSeat.position.set(0, 0.64, 0.76);
  const pBack = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.46, 0.1), seatMat);
  pBack.position.set(0, 0.9, 0.96);
  pBack.rotation.x = -0.12;
  g.add(pSeat, pBack);

  // ── 7. Tubular steel roll-cage & draped arched ribbed soft canvas canopy!
  for (const sx of [-0.52, 0.52]) {
    for (const pz of [-0.26, 0.96]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.68, 6), pipeMat);
      post.position.set(sx, 1.24, pz);
      g.add(post);
    }
    const topRail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.9, 6), pipeMat);
    topRail.rotation.x = Math.PI * 0.5;
    topRail.position.set(sx, 1.54, 0.12);
    g.add(topRail);
  }

  // Draped arched canvas roof
  const canopyLen = 1.98;
  const canopyGeo = new THREE.CylinderGeometry(0.62, 0.62, canopyLen, 14, 1, true, -Math.PI * 0.46, Math.PI * 0.92);
  canopyGeo.rotateX(-Math.PI * 0.5);
  canopyGeo.scale(1.0, 0.42, 1.0);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 1.46, 0.16);
  canopy.castShadow = true;
  g.add(canopy);

  // Front canopy peak visor & rear enclosed canvas flap with small clear rear window
  const frontLip = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.08, 0.14), canopyMat);
  frontLip.position.set(0, 1.51, -0.84);
  frontLip.rotation.x = 0.28;
  g.add(frontLip);

  const rearFlap = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.58, 0.06), canopyMat);
  rearFlap.position.set(0, 1.26, 1.12);
  g.add(rearFlap);
  const rearWin = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.24), glassMat);
  rearWin.position.set(0, 1.28, 1.155);
  g.add(rearWin);

  // Side scalloped canvas valence & 3 raised tubular roof rib ridges
  for (const rz of [-0.45, 0.22, 0.88]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.015, 5, 14, Math.PI * 0.86), canopyRibMat);
    rib.rotation.z = Math.PI * 0.07;
    rib.scale.set(1.02, 0.42, 1);
    rib.position.set(0, 1.47, rz);
    g.add(rib);
  }
  for (const sx of [-0.57, 0.57]) {
    const val = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.11, canopyLen), canopyMat);
    val.position.set(sx, 1.5, 0.16);
    g.add(val);
  }

  return { group: g, headMat, tailMat, wheels, wheelRadius };
}

/** Upgraded classic dark-blue, cream & yellow Karnapur city bus (local -Z forward) */
function buildCityBus(tex: TextureLibrary): BuiltVehicle {
  const g = new THREE.Group();
  const blueMat = new THREE.MeshStandardMaterial({ color: '#244b6b', map: tex.tramGrime, roughness: 0.62, metalness: 0.16 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#ddd2b5', map: tex.tramGrime, roughness: 0.66 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: '#d4a028', roughness: 0.6 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#b5aea0', roughness: 0.82 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#222426', roughness: 0.72, metalness: 0.6 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#c4c8cc', roughness: 0.28, metalness: 0.82 });
  const winMat = new THREE.MeshStandardMaterial({ color: '#212f35', roughness: 0.14, metalness: 0.6 });
  const headMat = new THREE.MeshBasicMaterial({ color: '#fff0bf' });
  const tailMat = new THREE.MeshBasicMaterial({ color: '#e0281d' });

  const L = 8.6;
  const W = 2.38;

  // Lower blue body + yellow belt stripe + cream upper band
  const low = new THREE.Mesh(new THREE.BoxGeometry(W, 1.05, L), blueMat);
  low.position.y = 0.92;
  low.castShadow = true;
  g.add(low);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(W + 0.03, 0.18, L + 0.02), yellowMat);
  stripe.position.y = 1.44;
  g.add(stripe);
  const up = new THREE.Mesh(new THREE.BoxGeometry(W - 0.04, 1.18, L - 0.08), creamMat);
  up.position.y = 2.08;
  up.castShadow = true;
  g.add(up);

  // Smoothly arched roof crown + tubular roof luggage rack
  const roofGeo = new THREE.CylinderGeometry(W * 0.49, W * 0.49, L - 0.16, 12, 1, false, -Math.PI * 0.42, Math.PI * 0.84);
  roofGeo.rotateX(-Math.PI * 0.5);
  roofGeo.scale(1, 0.2, 1);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.y = 2.58;
  g.add(roof);

  for (const sx of [-0.92, 0.92]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 5.2, 5), ironMat);
    rail.rotation.x = Math.PI * 0.5;
    rail.position.set(sx, 2.94, 0.6);
    g.add(rail);
  }
  for (const sz of [-2.0, 3.2]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.86, 5), ironMat);
    bar.rotation.z = Math.PI * 0.5;
    bar.position.set(0, 2.94, sz);
    g.add(bar);
  }

  // Segmented side windows with distinct pillars (much sharper than 1 solid slab!)
  for (const sx of [-1, 1]) {
    const x = sx * (W * 0.5 - 0.005);
    for (let i = 0; i < 6; i++) {
      const wz = -2.9 + i * 1.18;
      if (sx > 0 && (i === 0 || i === 5)) {
        // Recessed passenger door bay on right (+X)
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.82, 0.82), ironMat);
        door.position.set(x, 1.48, wz);
        const dWin = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.72), winMat);
        dWin.rotation.y = Math.PI * 0.5;
        dWin.position.set(x + 0.03, 1.98, wz);
        g.add(door, dWin);
      } else {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.82), winMat);
        win.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        win.position.set(x + sx * 0.005, 2.08, wz);
        g.add(win);
      }
    }
  }

  // Split front windshield, destination header box, slatted radiator grille & round headlamps
  for (const sx of [-0.48, 0.48]) {
    const fw = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.82), winMat);
    fw.rotation.y = Math.PI;
    fw.position.set(sx, 2.08, -L * 0.5 - 0.005);
    g.add(fw);
  }
  const dest = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.24, 0.08),
    new THREE.MeshStandardMaterial({ color: '#1b1b18', emissive: '#ffcf6e', emissiveIntensity: 0.45 })
  );
  dest.position.set(0, 2.6, -L * 0.5 - 0.02);
  g.add(dest);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.42, 0.06), ironMat);
  grille.position.set(0, 0.92, -L * 0.5 - 0.01);
  g.add(grille);
  for (const sx of [-0.84, 0.84]) {
    const hl = new THREE.Mesh(new THREE.CircleGeometry(0.11, 12), headMat);
    hl.rotation.y = Math.PI;
    hl.position.set(sx, 0.92, -L * 0.5 - 0.03);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.05), tailMat);
    tl.position.set(sx, 0.98, L * 0.5 + 0.02);
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.14), ironMat);
    mir.position.set(sx * 1.56, 2.05, -L * 0.5 - 0.1);
    g.add(hl, tl, mir);
  }

  // Heavy bumpers
  for (const sz of [-L * 0.5 - 0.08, L * 0.5 + 0.08]) {
    const bmp = new THREE.Mesh(new THREE.BoxGeometry(W + 0.06, 0.18, 0.14), ironMat);
    bmp.position.set(0, 0.46, sz);
    g.add(bmp);
  }

  const wheelRadius = 0.46;
  const wheels: THREE.Object3D[] = [];
  for (const sx of [-1.08, 1.08]) {
    for (const sz of [-2.55, 2.35]) {
      const w = makeWheel(wheelRadius, sz > 0 ? 0.3 : 0.24, ironMat, chromeMat);
      w.position.set(sx, wheelRadius, sz);
      g.add(w);
      wheels.push(w);
    }
  }

  return { group: g, headMat, tailMat, wheels, wheelRadius };
}

/** Upgraded rusty Karna River cargo barge */
function buildRiverBarge(tex: TextureLibrary): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: '#453227', map: tex.rustMetal, roughness: 0.9, metalness: 0.38 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#8f3022', roughness: 0.85 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(8.8, 2.2, 26), hullMat);
  hull.position.y = 0.55;
  hull.castShadow = true;
  g.add(hull);

  // Tapered angled bow & stern wedges
  for (const sz of [-1, 1]) {
    const bow = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 2.2, 2.2, 4), hullMat);
    bow.rotation.y = Math.PI * 0.25;
    bow.scale.set(1.38, 1, 1.3);
    bow.position.set(0, 0.55, sz * 13.8);
    g.add(bow);
  }
  const gunwale = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.26, 26.4), trimMat);
  gunwale.position.y = 1.65;
  g.add(gunwale);

  // Heaped sand/coal cargo hold
  const cargo = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6, 3.6, 1.9, 6),
    new THREE.MeshStandardMaterial({ color: '#786245', roughness: 0.96 })
  );
  cargo.scale.set(1.1, 1, 3.1);
  cargo.position.set(0, 2.1, -2.5);
  g.add(cargo);

  // Aft wheelhouse with windows & funnel
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(5.0, 2.9, 4.6),
    new THREE.MeshStandardMaterial({ color: '#c8bc9e', map: tex.tramGrime, roughness: 0.8 })
  );
  cabin.position.set(0, 2.95, 9.6);
  g.add(cabin);
  const win = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 0.9, 4.7),
    new THREE.MeshStandardMaterial({ color: '#1f2e34', roughness: 0.2, metalness: 0.6 })
  );
  win.position.set(0, 3.55, 9.6);
  g.add(win);
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.48, 2.1, 10), trimMat);
  funnel.position.set(0, 5.1, 10.6);
  g.add(funnel);
  return g;
}

const _tmpSmp: TrackSample = {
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
  wireY: 5.5,
  wireDx: 0,
  jointIndex: 0,
};

/** Create unified city-wide traffic across ALL routes on the shared Karnapur map */
export function createSharedTrafficSystem(
  bundles: Map<RouteId, RouteTrackBundle>,
  tex: TextureLibrary,
  initialPlayerRoute: RouteId,
  playerTramId: TramId
): TrafficSystem {
  const root = new THREE.Group();
  const aiTrams: AiTram[] = [];
  const vehicles: RoadVehicle[] = [];
  const barges: RiverBarge[] = [];

  // Diverse passenger pool; service tram (sv04) is unique — NEVER spawned as AI when the player drives it!
  const passengerPool: TramId[] = ['tk04', 'stk002', 'stk002_dirty', 'ts02', 'tk01', 'tk01a', 'ao88', 'tk01_sme'];
  const playerIsService = Boolean(TRAM_SPECS[playerTramId].isService);
  const preferredPool: TramId[] = [
    ...passengerPool.filter((id) => id !== playerTramId),
    ...(playerIsService ? [] : [playerTramId]),
  ];
  let serviceBotSpawned = playerIsService;
  let poolCursor = 0;

  const initBundle = bundles.get(initialPlayerRoute);
  const initPlayerPos = initBundle
    ? initBundle.mainTrack.sample(initBundle.spec.spawnU * initBundle.mainTrack.totalLength).basePos.clone()
    : new THREE.Vector3();
  const occupiedTramPos: THREE.Vector3[] = [initPlayerPos];

  for (const routeId of ROUTE_ORDER) {
    const bundle = bundles.get(routeId);
    if (!bundle) continue;
    const { spec: route, mainTrack, oncomingTrack } = bundle;
    const tramTrack = oncomingTrack ?? mainTrack;
    const isSameTrack = oncomingTrack === null;
    const spawnS = mainTrack.wrapS(route.spawnU * mainTrack.totalLength);

    // 1. Spawn AI trams well-separated in world space across shared corridors
    // Skip routes marked noAiWhenSelected (e.g. bidirectional mountain single-track №14) when chosen by player!
    const aiCountForRoute = route.noAiWhenSelected && routeId === initialPlayerRoute ? 0 : route.aiTramCount;
    for (let i = 0; i < aiCountForRoute; i++) {
      let id: TramId;
      if (!serviceBotSpawned && poolCursor === 5) {
        id = 'sv04';
        serviceBotSpawned = true;
        poolCursor++;
      } else {
        id = preferredPool[poolCursor++ % preferredPool.length];
      }
      const tSpec = TRAM_SPECS[id];
      const rig = buildTram(tSpec, tex, route.number, initialDestinationLabel(tSpec.id, route.id, route.shortName.slice(0, 14)), false);
      root.add(rig.root);
      const frac = route.isSingleTrack
        ? 0.28
        : (i + 0.32 + poolCursor * 0.09) / Math.max(1, route.aiTramCount);
      let startS = tramTrack.wrapS(
        (routeId === initialPlayerRoute ? spawnS : 0) + frac * tramTrack.totalLength
      );
      for (let attempt = 0; attempt < 24; attempt++) {
        const p = tramTrack.sample(startS, _tmpSmp).basePos;
        if (occupiedTramPos.every((op) => op.distanceToSquared(p) > 68 * 68)) break;
        startS = tramTrack.wrapS(startS + 95);
      }
      occupiedTramPos.push(tramTrack.sample(startS, _tmpSmp).basePos.clone());
      const stopSList =
        isSameTrack && !tSpec.isService
          ? route.stops.map((st) => tramTrack.wrapS((st.s ?? 0) + tSpec.lengthM * 0.36))
          : [];
      // If spawned right inside a stop zone, skip that stop once so it does not slam brakes on frame 1
      let initLastStop = -1;
      for (let si = 0; si < stopSList.length; si++) {
        if (Math.abs(tramTrack.signedDist(startS, stopSList[si])) < 14) {
          initLastStop = si;
          break;
        }
      }
      aiTrams.push({
        tramId: id,
        routeId,
        rig,
        track: tramTrack,
        isSameTrack,
        s: startS,
        baseSpeed: route.isSingleTrack ? 4.8 : 5.4 + (poolCursor % 3) * 1.15,
        speed: 4.5,
        passengerRatio: 0.25 + ((poolCursor * 0.19) % 0.55),
        stopSList,
        lastStopIdx: initLastStop,
        dwellTimer: 0,
        doorProgress: 0,
        doorClosing: Array.from({ length: tSpec.doorCount }, () => false),
      });
    }

    // 2. Spawn strictly RIGHT-HAND street traffic (+4.5 m outer lane) ONLY on contiguous paved road spans
    // (0 cars on road-free grass right-of-way, forest line, canal ballast spurs, or terminal balloon loops!)
    const tracksForCars = route.carCount > 0 ? [mainTrack] : [];
    let seed = 17;
    for (let ci = 0; ci < routeId.length; ci++) seed = (seed * 31 + routeId.charCodeAt(ci)) >>> 0;
    const isPavedRoadAt = (tr: TrackSpline, s: number): boolean => {
      const smp = tr.sample(s, _tmpSmp);
      if (
        smp.surface !== 'asphalt' &&
        smp.surface !== 'cobble' &&
        smp.surface !== 'bridge' &&
        smp.surface !== 'viaduct'
      ) {
        return false;
      }
      const x = smp.basePos.x;
      const z = smp.basePos.z;
      // Exclude balloon turnaround loops at outer terminals
      if (Math.abs(z) < 42 && (x < -788 || x > 768)) return false;
      // Keep shared central spine traffic strictly owned by route4 (no overlapping duplicate cars)
      if (routeId !== 'route4' && Math.abs(z) < 12 && Math.abs(x) < 770) return false;
      return true;
    };
    for (const tr of tracksForCars) {
      // Extract contiguous paved spans along the track
      const spans: [number, number][] = [];
      const step = 4;
      let runStart = -1;
      for (let s = 0; s <= tr.totalLength; s += step) {
        const ok = s < tr.totalLength && isPavedRoadAt(tr, s);
        if (ok && runStart < 0) runStart = s;
        else if (!ok && runStart >= 0) {
          if (s - runStart >= 130) spans.push([runStart + 8, s - 8]);
          runStart = -1;
        }
      }
      if (spans.length === 0) continue;
      const totalSpanLen = spans.reduce((acc, [a, b]) => acc + (b - a), 0);
      const count = Math.min(route.carCount, routeId === 'route4' ? 10 : 6);
      for (let i = 0; i < count; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const r = (seed % 1000) / 1000;
        const built =
          r < 0.44
            ? { ...buildAutoRickshaw(seed), len: 2.75, spd: 6.4 }
            : r < 0.8
              ? { ...buildCityTaxi(), len: 4.3, spd: 7.8 }
              : { ...buildCityBus(tex), len: 8.7, spd: 5.9 };
        mergeStaticGroup(built.group, new Set(built.wheels), { disableShadows: true });
        root.add(built.group);
        // Distribute evenly by length across the eligible paved spans
        let targetOff = ((i + 0.5) / count) * totalSpanLen;
        let chosen = spans[0];
        for (const sp of spans) {
          const sl = sp[1] - sp[0];
          if (targetOff <= sl) {
            chosen = sp;
            break;
          }
          targetOff -= sl;
        }
        const startS = Math.min(chosen[1] - 4, chosen[0] + Math.max(4, targetOff));
        vehicles.push({
          mesh: built.group,
          track: tr,
          s: startS,
          spanStart: chosen[0],
          spanEnd: chosen[1],
          laneOffset: 4.5 + ((seed % 5) - 2) * 0.12,
          baseSpeed: built.spd + ((seed % 7) - 3) * 0.35,
          speed: built.spd * 0.8,
          length: built.len,
          headMat: built.headMat,
          tailMat: built.tailMat,
          wheels: built.wheels,
          wheelRadius: built.wheelRadius,
        });
      }
    }
  }

  // 3. Slow drifting cargo barges along the central Karna River (visible from all 3 routes!)
  const bargeConfigs = [
    { x: -34, z: -320, speed: 2.1 },
    { x: 24, z: 260, speed: -1.7 },
    { x: -8, z: 60, speed: 1.5 },
    { x: 46, z: -120, speed: -2.0 },
    { x: -48, z: 390, speed: 1.6 },
    { x: 18, z: -860, speed: 1.9 },
    { x: -28, z: 740, speed: -1.8 },
    { x: 42, z: 1120, speed: -1.6 },
  ];
  for (const c of bargeConfigs) {
    const mesh = buildRiverBarge(tex);
    mergeStaticGroup(mesh, undefined, { disableShadows: true });
    mesh.position.set(c.x, MAIN_BRIDGE.waterY, c.z);
    if (c.speed < 0) mesh.rotation.y = Math.PI;
    root.add(mesh);
    barges.push({ mesh, ...c });
  }

  const _aiPos: THREE.Vector3[] = aiTrams.map(() => new THREE.Vector3());
  const _aiFwd: THREE.Vector3[] = aiTrams.map(() => new THREE.Vector3());
  const _pPos = new THREE.Vector3();
  const _pFwd = new THREE.Vector3();
  const _tmpSmpF: TrackSample = { ..._tmpSmp, basePos: new THREE.Vector3(), pos: new THREE.Vector3(), forward: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };
  const _tmpSmpB: TrackSample = { ..._tmpSmp, basePos: new THREE.Vector3(), pos: new THREE.Vector3(), forward: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };
  const _WORLD_UP = new THREE.Vector3(0, 1, 0);
  const _vehBack = new THREE.Vector3();
  const _vehRight = new THREE.Vector3();
  const _vehUp = new THREE.Vector3();
  const _vehMat = new THREE.Matrix4();

  const update = (
    dt: number,
    activeRouteId: RouteId,
    playerS: number,
    darkness: number,
    cameraPos?: THREE.Vector3,
    playerWorldPos?: THREE.Vector3
  ) => {
    const cdt = Math.min(0.05, Math.max(0, dt));
    const lightsOn = darkness > 0.3;
    const tramCull2 = 460 * 460;
    const carCull2 = 340 * 340;

    // Cache world-space positions & headings of all AI trams + player for shared-corridor headway
    const pBundle = bundles.get(activeRouteId);
    let hasPlayer = false;
    let playerIsFreeRoam = false;
    if (playerWorldPos) {
      _pPos.copy(playerWorldPos);
      hasPlayer = true;
      playerIsFreeRoam = true;
    } else if (pBundle && playerS >= -40) {
      const ps = pBundle.mainTrack.sample(playerS, _tmpSmp);
      _pPos.copy(ps.basePos);
      _pFwd.copy(ps.forward).setY(0).normalize();
      hasPlayer = true;
    }
    for (let i = 0; i < aiTrams.length; i++) {
      const s = aiTrams[i].track.sample(aiTrams[i].s, _tmpSmp);
      _aiPos[i].copy(s.basePos);
      _aiFwd[i].copy(s.forward).setY(0).normalize();
    }

    for (let i = 0; i < aiTrams.length; i++) {
      const ai = aiTrams[i];
      let targetSpd = ai.baseSpeed;
      const smp = ai.track.sample(ai.s, _tmpSmp);
      targetSpd = Math.min(targetSpd, (smp.speedLimit / 3.6) * 0.82);

      const posA = _aiPos[i];
      const fwdA = _aiFwd[i];

      // World-space directional headway behind the player on ANY shared corridor!
      if (hasPlayer) {
        const dx = _pPos.x - posA.x;
        const dz = _pPos.z - posA.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 1 && d2 < 78 * 78) {
          const d = Math.sqrt(d2);
          const fwdDot = fwdA.x * _pFwd.x + fwdA.z * _pFwd.z;
          const along = (dx * fwdA.x + dz * fwdA.z) / d;
          const lat = Math.abs(-dx * fwdA.z + dz * fwdA.x);
          if ((playerIsFreeRoam || fwdDot > 0.72) && along > 0.82 && lat < 3.4) {
            if (d < 34) targetSpd = 0;
            else targetSpd *= (d - 34) / 44;
          }
        }
      }
      // World-space directional headway behind ALL other AI trams sharing a trunk corridor!
      for (let j = 0; j < aiTrams.length; j++) {
        if (j === i) continue;
        const dx = _aiPos[j].x - posA.x;
        const dz = _aiPos[j].z - posA.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 0.25 || d2 >= 76 * 76) continue;
        const d = Math.sqrt(d2);
        const fwdDot = fwdA.x * _aiFwd[j].x + fwdA.z * _aiFwd[j].z;
        const along = (dx * fwdA.x + dz * fwdA.z) / d;
        const lat = Math.abs(-dx * fwdA.z + dz * fwdA.x);
        if (fwdDot > 0.72 && along > 0.82 && lat < 2.8) {
          if (d < 34) targetSpd = 0;
          else targetSpd = Math.min(targetSpd, aiTrams[j].speed * 0.92 + ((d - 34) / 42) * 1.4);
        }
      }

      // Passenger stop approach, smooth braking, dwell & door cycle (skipped for service tram)
      let wantDoorsOpen = false;
      if (ai.stopSList.length > 0) {
        // Clear lastStopIdx once the tram has moved cleanly past the served stop
        if (ai.lastStopIdx >= 0 && Math.abs(ai.track.signedDist(ai.s, ai.stopSList[ai.lastStopIdx])) > 26) {
          ai.lastStopIdx = -1;
        }
        if (ai.dwellTimer > 0) {
          ai.dwellTimer = Math.max(0, ai.dwellTimer - cdt);
          targetSpd = 0;
          wantDoorsOpen = ai.dwellTimer > 1.85;
        } else if (ai.doorProgress > 0.02) {
          // Wait until doors finish closing before pulling away
          targetSpd = 0;
        } else {
          let nearestIdx = -1;
          let nearestFwd = 40;
          for (let si = 0; si < ai.stopSList.length; si++) {
            if (si === ai.lastStopIdx) continue;
            const d = ai.track.forwardDist(ai.s, ai.stopSList[si]);
            if (d < nearestFwd) {
              nearestFwd = d;
              nearestIdx = si;
            }
          }
          if (nearestIdx >= 0) {
            if (nearestFwd <= 1.8 && ai.speed < 0.75) {
              ai.speed = 0;
              targetSpd = 0;
              ai.lastStopIdx = nearestIdx;
              ai.dwellTimer = 5.4 + ((nearestIdx + i) % 3) * 1.1;
              wantDoorsOpen = true;
            } else {
              // Comfortable ~1.05 m/s^2 deceleration curve to the stop marker
              const brakeSpd = Math.sqrt(Math.max(0, 2 * 1.05 * Math.max(0, nearestFwd - 0.9)));
              targetSpd = Math.min(targetSpd, brakeSpd);
            }
          }
        }
      }

      const accelRate = targetSpd < ai.speed ? 3.2 : 1.9;
      ai.speed = THREE.MathUtils.lerp(ai.speed, targetSpd, Math.min(1, cdt * accelRate));
      if (targetSpd === 0 && ai.speed < 0.08) ai.speed = 0;
      ai.s = ai.track.wrapS(ai.s + ai.speed * cdt);
      if (isLedDestinationTram(ai.tramId)) {
        const dest = destinationLabelForTrack(bundles, ai.track, ai.s, ai.routeId);
        if (dest) setTramDestination(ai.rig, dest);
      }

      const doorTarget = wantDoorsOpen && ai.speed < 0.15 ? 1 : 0;
      if (ai.doorProgress < doorTarget) {
        ai.doorProgress = Math.min(1, ai.doorProgress + cdt * 0.68);
        ai.doorClosing.fill(false);
      } else if (ai.doorProgress > doorTarget) {
        ai.doorProgress = Math.max(0, ai.doorProgress - cdt * 0.56);
        ai.doorClosing.fill(true);
      }

      const rough = smp.roughness;
      if (cameraPos) {
        const dx = smp.basePos.x - cameraPos.x;
        const dz = smp.basePos.z - cameraPos.z;
        const show = dx * dx + dz * dz <= tramCull2;
        if (ai.rig.root.visible !== show) ai.rig.root.visible = show;
        if (!show) continue;
      }

      updateTramPose(
        ai.rig,
        ai.track,
        ai.s,
        ai.speed,
        ai.doorProgress,
        lightsOn,
        0,
        ai.speed > 1 ? 2 : 0,
        Math.sin(ai.s * 0.4) * 0.004 * rough,
        0,
        cdt,
        darkness,
        undefined,
        ai.passengerRatio,
        0,
        ai.doorClosing
      );
    }

    for (const v of vehicles) {
      const smp = v.track.sample(v.s, _tmpSmp);
      const lat = v.laneOffset;
      const spanLen = v.spanEnd - v.spanStart;

      let targetSpd = v.baseSpeed;
      if (smp.surface === 'bridge') targetSpd *= 1.12;
      for (const other of vehicles) {
        if (other === v || other.track !== v.track || other.spanStart !== v.spanStart) continue;
        let d = other.s - v.s;
        if (d < 0) d += spanLen;
        const minGap = v.length * 0.65 + other.length * 0.65 + 4.0;
        if (d < minGap) {
          targetSpd = 0;
          break;
        } else if (d < minGap + 14) {
          targetSpd = Math.min(targetSpd, other.speed);
        }
      }

      v.speed = THREE.MathUtils.lerp(v.speed, targetSpd, Math.min(1, cdt * 2.8));
      v.s += v.speed * cdt;
      if (v.s >= v.spanEnd) v.s = v.spanStart + ((v.s - v.spanEnd) % spanLen);

      const nearEnd = v.s - v.spanStart < 3.0 || v.spanEnd - v.s < 3.0;
      if (cameraPos) {
        const dx = smp.basePos.x - cameraPos.x;
        const dz = smp.basePos.z - cameraPos.z;
        const show = !nearEnd && dx * dx + dz * dz <= carCull2;
        if (v.mesh.visible !== show) v.mesh.visible = show;
        if (!show) continue;
      } else if (v.mesh.visible === nearEnd) {
        v.mesh.visible = !nearEnd;
      }

      // Sample center plus front/rear axle positions so vehicles accurately pitch on bridge ramps & hills!
      const s2 = v.track.sample(v.s, _tmpSmp);
      const halfWB = Math.max(0.85, v.length * 0.32);
      const sF = v.track.sample(v.s + halfWB, _tmpSmpF);
      const sB = v.track.sample(v.s - halfWB, _tmpSmpB);
      const surfOff = s2.surface === 'bridge' ? 0.06 : 0.07;
      const roadY = Math.max(s2.basePos.y, (sF.basePos.y + sB.basePos.y) * 0.5) - surfOff;
      v.mesh.position.set(
        s2.basePos.x + s2.right.x * lat,
        roadY,
        s2.basePos.z + s2.right.z * lat
      );
      // All street vehicle meshes face local -Z, so local +Z points backward (sB - sF)
      _vehBack.subVectors(sB.basePos, sF.basePos);
      if (_vehBack.lengthSq() > 1e-6) {
        _vehBack.normalize();
        _vehRight.crossVectors(_WORLD_UP, _vehBack).normalize();
        _vehUp.crossVectors(_vehBack, _vehRight).normalize();
        _vehMat.makeBasis(_vehRight, _vehUp, _vehBack);
        v.mesh.quaternion.setFromRotationMatrix(_vehMat);
      }

      const dTheta = -(v.speed * cdt) / v.wheelRadius;
      for (const w of v.wheels) w.rotation.x += dTheta;

      v.headMat.color.setHex(lightsOn ? 0xfff8cf : 0xe5dfb8);
      v.tailMat.color.setHex(v.speed < 0.8 ? 0xff2818 : lightsOn ? 0xd92518 : 0x7a1a14);
    }

    for (const b of barges) {
      b.z += b.speed * cdt;
      if (b.z > 1550) b.z = -1550;
      if (b.z < -1550) b.z = 1550;
      b.mesh.position.z = b.z;
      b.mesh.rotation.z = Math.sin(b.z * 0.04) * 0.018;
      void WORLD_UP;
    }
  };

  const setPlayerTram = (newPlayerTramId: TramId) => {
    if (!TRAM_SPECS[newPlayerTramId].isService) return;
    for (let i = aiTrams.length - 1; i >= 0; i--) {
      if (TRAM_SPECS[aiTrams[i].tramId].isService) {
        root.remove(aiTrams[i].rig.root);
        aiTrams[i].rig.dispose();
        aiTrams.splice(i, 1);
      }
    }
  };

  const setPlayerRoute = (newPlayerRouteId: RouteId | null) => {
    for (let i = aiTrams.length - 1; i >= 0; i--) {
      const a = aiTrams[i];
      const b = bundles.get(a.routeId);
      if (b?.spec.noAiWhenSelected && a.routeId === newPlayerRouteId) {
        root.remove(a.rig.root);
        a.rig.dispose();
        aiTrams.splice(i, 1);
      }
    }
    for (const rid of ROUTE_ORDER) {
      if (rid === newPlayerRouteId) continue;
      const b = bundles.get(rid);
      if (!b || !b.spec.noAiWhenSelected || b.spec.aiTramCount <= 0) continue;
      if (aiTrams.some((a) => a.routeId === rid)) continue;
      const route = b.spec;
      const tramTrack = b.oncomingTrack ?? b.mainTrack;
      const isSameTrack = b.oncomingTrack === null;
      const id = preferredPool[poolCursor++ % preferredPool.length];
      const tSpec = TRAM_SPECS[id];
      const rig = buildTram(tSpec, tex, route.number, initialDestinationLabel(tSpec.id, route.id, route.shortName.slice(0, 14)), false);
      root.add(rig.root);
      let startS = tramTrack.wrapS(0.28 * tramTrack.totalLength);
      for (let attempt = 0; attempt < 24; attempt++) {
        const p = tramTrack.sample(startS, _tmpSmp).basePos;
        const px = p.x;
        const pz = p.z;
        const clear = aiTrams.every((other) => {
          const op = other.track.sample(other.s, _tmpSmp).basePos;
          const dx = op.x - px;
          const dz = op.z - pz;
          return dx * dx + dz * dz > 68 * 68;
        });
        if (clear) break;
        startS = tramTrack.wrapS(startS + 95);
      }
      const stopSList =
        isSameTrack && !tSpec.isService
          ? route.stops.map((st) => tramTrack.wrapS((st.s ?? 0) + tSpec.lengthM * 0.36))
          : [];
      let initLastStop = -1;
      for (let si = 0; si < stopSList.length; si++) {
        if (Math.abs(tramTrack.signedDist(startS, stopSList[si])) < 14) {
          initLastStop = si;
          break;
        }
      }
      aiTrams.push({
        tramId: id,
        routeId: rid,
        rig,
        track: tramTrack,
        isSameTrack,
        s: startS,
        baseSpeed: route.isSingleTrack ? 4.8 : 5.4,
        speed: 4.2,
        passengerRatio: 0.4,
        stopSList,
        lastStopIdx: initLastStop,
        dwellTimer: 0,
        doorProgress: 0,
        doorClosing: Array.from({ length: tSpec.doorCount }, () => false),
      });
    }
  };

  return {
    root,
    aiTrams,
    update,
    setPlayerTram,
    setPlayerRoute,
    clearNearWorldPos: (x: number, z: number, minDist = 52) => {
      const minD2 = minDist * minDist;
      for (const a of aiTrams) {
        const len = a.track.totalLength;
        for (let tries = 0; tries < 8; tries++) {
          const p = a.track.sample(a.s, _tmpSmp).basePos;
          const dx = p.x - x;
          const dz = p.z - z;
          if (dx * dx + dz * dz >= minD2) break;
          a.s = a.track.wrapS(a.s + Math.min(180, len * 0.14));
          a.dwellTimer = 0;
          a.doorProgress = 0;
        }
      }
    },
    getSameTrackAiS: (routeId: RouteId) =>
      aiTrams.filter((a) => a.routeId === routeId && a.isSameTrack).map((a) => a.s),
    getAllAiTramWorldXZ: () =>
      aiTrams.map((a) => {
        const p = a.track.sample(a.s, _tmpSmp).basePos;
        return { x: p.x, z: p.z, routeId: a.routeId };
      }),
    dispose: () => {
      for (const a of aiTrams) a.rig.dispose();
    },
  };
}
