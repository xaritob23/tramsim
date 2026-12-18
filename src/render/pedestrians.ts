import * as THREE from 'three';
import type { TrackSpline } from '../sim/track';
import { TEMPLE_MOUNTAIN } from '../sim/routes';

export interface SidewalkWalkSpan {
  track: TrackSpline;
  sStart: number;
  sEnd: number;
  latMin: number;
  latMax: number;
  /** Surface Y offset above basePos.y (+0.14 m for raised sidewalks, -0.06 m for market alley cobble) */
  yOffset: number;
  kind: 'sidewalk' | 'alley';
}

export interface StaticPedestrianSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  kind: 'stop' | 'alley' | 'pilgrim';
}

export interface PedestrianSystem {
  root: THREE.Group;
  totalCount: number;
  counts: { sidewalk: number; alley: number; pilgrim: number; stop: number };
  update: (
    dt: number,
    tSec: number,
    cameraPos?: THREE.Vector3,
    playerPos?: THREE.Vector3,
    aiTramPts?: { x: number; z: number }[]
  ) => void;
  dispose: () => void;
}

interface PedAgent {
  kind: 'sidewalk' | 'alley' | 'pilgrim' | 'stop';
  // Walk-along-track agents (sidewalk & alley)
  track?: TrackSpline;
  s: number;
  sMin: number;
  sMax: number;
  dir: 1 | -1;
  baseLat: number;
  curLat: number;
  yOffset: number;
  speed: number;
  // Static or courtyard-orbiting agents (pilgrim & stop)
  wx: number;
  wy: number;
  wz: number;
  yaw: number;
  orbitR: number;
  orbitAng: number;
  orbitSpeed: number;
  orbitCx: number;
  orbitCz: number;
  // Appearance & animation
  heightScale: number;
  phase: number;
  isStanding: boolean;
  isSari: boolean;
  topColor: THREE.Color;
  bottomColor: THREE.Color;
  skinColor: THREE.Color;
  hairColor: THREE.Color;
  hasBag: boolean;
  // Cached world pos
  x: number;
  y: number;
  z: number;
  heading: number;
  movingSpeed: number;
}

const CITY_TOP_PALETTE = [
  '#d94f30', '#2b6b84', '#e09a2b', '#f0ead8', '#337a52', '#a83c5c',
  '#42598a', '#c96b38', '#6b4c8c', '#d4b84a', '#2f827c', '#e67e66',
  '#5d6b75', '#b84b2a', '#e8d7a8', '#3b4956',
];
const CITY_BOTTOM_PALETTE = [
  '#232b36', '#33302b', '#1f2630', '#4a3f35', '#2a3a4a', '#52493f',
  '#e5decb', '#3a2d28', '#29332d', '#44484d',
];
const PILGRIM_TOP_PALETTE = [
  '#f27d16', '#e65c00', '#f7f2e4', '#d42f24', '#f2b705', '#ff9933',
  '#c92a42', '#fff8eb', '#e86f1c', '#d9480f',
];
const PILGRIM_BOTTOM_PALETTE = [
  '#f7f1e1', '#e8751a', '#fff6e0', '#c42b23', '#f0c84b', '#d95b16',
];
const SKIN_PALETTE = ['#8c5a3c', '#7a4b30', '#9e6b4b', '#6d4128', '#a87554', '#825136'];
const HAIR_PALETTE = ['#171514', '#221c18', '#121010', '#2d241e', '#5a554f'];
const TURBAN_PALETTE = ['#f27d16', '#d62828', '#f5c542', '#f7f4eb', '#2a7b6f', '#c9386b'];

const CULL_DIST = 155;
const CULL_DIST_SQ = CULL_DIST * CULL_DIST;

const _smp = {
  s: 0,
  u: 0,
  basePos: new THREE.Vector3(),
  pos: new THREE.Vector3(),
  forward: new THREE.Vector3(0, 0, -1),
  right: new THREE.Vector3(1, 0, 0),
  up: new THREE.Vector3(0, 1, 0),
  roll: 0,
  dx: 0,
  dy: 0,
  roughness: 0,
  pitch: 0,
  curvature: 0,
  surface: 'asphalt' as const,
  zone: 'esplanade' as const,
  speedLimit: 30,
  wireY: 5.55,
  wireDx: 0,
  jointIndex: 0,
};

const _dummy = new THREE.Object3D();
const _m4 = new THREE.Matrix4();

/**
 * Lightweight instanced pedestrian system (7 draw calls total across the entire city):
 * - Walking & standing commuters on raised street sidewalks (never on tracks/roads/hubs/driveways)
 * - Bustling shoppers in the narrow market alley (cor_alley) who politely step aside for approaching trams!
 * - Saffron-clad pilgrims around the Surya Mandir mountain temple
 * - Waiting passengers on tram stops
 */
export function createPedestrianSystem(
  spans: SidewalkWalkSpan[],
  staticSpots: StaticPedestrianSpot[],
  rng: () => number
): PedestrianSystem {
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
  const agents: PedAgent[] = [];
  const counts = { sidewalk: 0, alley: 0, pilgrim: 0, stop: 0 };

  const makeColors = (kind: PedAgent['kind'], isSari: boolean) => {
    const isPilgrim = kind === 'pilgrim';
    const topHex = pick(isPilgrim ? PILGRIM_TOP_PALETTE : CITY_TOP_PALETTE);
    const botHex = isSari ? topHex : pick(isPilgrim ? PILGRIM_BOTTOM_PALETTE : CITY_BOTTOM_PALETTE);
    const hasTurban = !isSari && rng() < (isPilgrim ? 0.28 : 0.14);
    return {
      topColor: new THREE.Color(topHex),
      bottomColor: new THREE.Color(botHex),
      skinColor: new THREE.Color(pick(SKIN_PALETTE)),
      hairColor: new THREE.Color(hasTurban ? pick(TURBAN_PALETTE) : pick(HAIR_PALETTE)),
    };
  };

  // 1) Sidewalk pedestrians (~340) + market alley shoppers (~125)
  const sidewalkSpans = spans.filter((sp) => sp.kind === 'sidewalk' && sp.sEnd - sp.sStart >= 14);
  const alleySpans = spans.filter((sp) => sp.kind === 'alley' && sp.sEnd - sp.sStart >= 10);

  const totalSwLen = sidewalkSpans.reduce((acc, sp) => acc + (sp.sEnd - sp.sStart), 0);
  const targetSidewalk = Math.min(360, Math.max(180, Math.round(totalSwLen / 46)));

  for (const sp of sidewalkSpans) {
    const len = sp.sEnd - sp.sStart;
    const n = Math.max(0, Math.round((len / Math.max(1, totalSwLen)) * targetSidewalk));
    for (let i = 0; i < n; i++) {
      const s = sp.sStart + 2 + rng() * Math.max(1, len - 4);
      const lat = sp.latMin + rng() * (sp.latMax - sp.latMin);
      const isStanding = rng() < 0.22;
      const isSari = rng() < 0.44;
      const cols = makeColors('sidewalk', isSari);
      const smp = sp.track.sample(s, _smp);
      const x = smp.basePos.x + smp.right.x * lat;
      const z = smp.basePos.z + smp.right.z * lat;
      const y = smp.basePos.y + sp.yOffset;
      const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
      agents.push({
        kind: 'sidewalk',
        track: sp.track,
        s,
        sMin: sp.sStart + 1.5,
        sMax: sp.sEnd - 1.5,
        dir,
        baseLat: lat,
        curLat: lat,
        yOffset: sp.yOffset,
        speed: isStanding ? 0 : 0.85 + rng() * 0.65,
        wx: x,
        wy: y,
        wz: z,
        yaw: Math.atan2(smp.forward.x * dir, smp.forward.z * dir),
        orbitR: 0,
        orbitAng: 0,
        orbitSpeed: 0,
        orbitCx: 0,
        orbitCz: 0,
        heightScale: 0.9 + rng() * 0.2,
        phase: rng() * Math.PI * 2,
        isStanding,
        isSari,
        ...cols,
        hasBag: rng() < 0.32,
        x,
        y,
        z,
        heading: Math.atan2(smp.forward.x * dir, smp.forward.z * dir),
        movingSpeed: 0,
      });
      counts.sidewalk++;
    }
  }

  // Dense lively crowd in the narrow market alley (cor_alley)
  const totalAlleyLen = alleySpans.reduce((acc, sp) => acc + (sp.sEnd - sp.sStart), 0);
  const targetAlley = Math.min(130, Math.max(85, Math.round(totalAlleyLen / 5.2)));
  for (const sp of alleySpans) {
    const len = sp.sEnd - sp.sStart;
    const n = Math.max(2, Math.round((len / Math.max(1, totalAlleyLen)) * targetAlley));
    for (let i = 0; i < n; i++) {
      const s = sp.sStart + 3 + rng() * Math.max(1, len - 6);
      const side = rng() < 0.5 ? -1 : 1;
      const isBrowsing = rng() < 0.52;
      // Browsers stand right next to stalls (|lat| = 2.15..3.05); strollers stroll slightly closer (1.35..2.55)
      // and politely step aside to |lat| >= 2.55 when a tram approaches!
      const lat = side * (isBrowsing ? 2.15 + rng() * 0.9 : 1.35 + rng() * 1.15);
      const isSari = rng() < 0.5;
      const cols = makeColors('alley', isSari);
      const smp = sp.track.sample(s, _smp);
      const x = smp.basePos.x + smp.right.x * lat;
      const z = smp.basePos.z + smp.right.z * lat;
      const y = smp.basePos.y + sp.yOffset;
      const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
      // Browsers face outward toward the shop stall (or slightly angled toward a neighbor)
      const shopYaw = Math.atan2(smp.right.x * side, smp.right.z * side) + (rng() - 0.5) * 1.1;
      const walkYaw = Math.atan2(smp.forward.x * dir, smp.forward.z * dir);
      agents.push({
        kind: 'alley',
        track: sp.track,
        s,
        sMin: sp.sStart + 2,
        sMax: sp.sEnd - 2,
        dir,
        baseLat: lat,
        curLat: lat,
        yOffset: sp.yOffset,
        speed: isBrowsing ? 0 : 0.65 + rng() * 0.55,
        wx: x,
        wy: y,
        wz: z,
        yaw: isBrowsing ? shopYaw : walkYaw,
        orbitR: 0,
        orbitAng: 0,
        orbitSpeed: 0,
        orbitCx: 0,
        orbitCz: 0,
        heightScale: 0.88 + rng() * 0.22,
        phase: rng() * Math.PI * 2,
        isStanding: isBrowsing,
        isSari,
        ...cols,
        hasBag: rng() < 0.55,
        x,
        y,
        z,
        heading: isBrowsing ? shopYaw : walkYaw,
        movingSpeed: 0,
      });
      counts.alley++;
    }
  }

  // 2) Pilgrims around Surya Mandir temple courtyard (parikrama circumambulation + standing worshippers)
  const { summitX, summitZ, peakY } = TEMPLE_MOUNTAIN;
  for (let i = 0; i < 44; i++) {
    const isWalking = i < 24;
    const orbitR = isWalking ? 20.5 + rng() * 8.5 : 17.5 + rng() * 12.0;
    const ang = (i / 44) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const wx = summitX + Math.cos(ang) * orbitR;
    const wz = summitZ + Math.sin(ang) * orbitR;
    const wy = peakY + 0.08;
    const isSari = rng() < 0.48;
    const cols = makeColors('pilgrim', isSari);
    const yaw = isWalking ? Math.atan2(-Math.sin(ang), Math.cos(ang)) : Math.atan2(summitX - wx, summitZ - wz) + (rng() - 0.5) * 0.6;
    agents.push({
      kind: 'pilgrim',
      s: 0,
      sMin: 0,
      sMax: 0,
      dir: 1,
      baseLat: 0,
      curLat: 0,
      yOffset: 0,
      speed: isWalking ? 0.6 + rng() * 0.35 : 0,
      wx,
      wy,
      wz,
      yaw,
      orbitR,
      orbitAng: ang,
      orbitSpeed: isWalking ? (0.55 + rng() * 0.32) / orbitR : 0,
      orbitCx: summitX,
      orbitCz: summitZ,
      heightScale: 0.9 + rng() * 0.18,
      phase: rng() * Math.PI * 2,
      isStanding: !isWalking,
      isSari,
      ...cols,
      hasBag: rng() < 0.22,
      x: wx,
      y: wy,
      z: wz,
      heading: yaw,
      movingSpeed: 0,
    });
    counts.pilgrim++;
  }

  // 3) Extra static spots (waiting passengers at stops, etc.)
  for (const spot of staticSpots) {
    const isSari = rng() < 0.45;
    const cols = makeColors(spot.kind, isSari);
    agents.push({
      kind: spot.kind,
      s: 0,
      sMin: 0,
      sMax: 0,
      dir: 1,
      baseLat: 0,
      curLat: 0,
      yOffset: 0,
      speed: 0,
      wx: spot.x,
      wy: spot.y,
      wz: spot.z,
      yaw: spot.yaw,
      orbitR: 0,
      orbitAng: 0,
      orbitSpeed: 0,
      orbitCx: 0,
      orbitCz: 0,
      heightScale: 0.89 + rng() * 0.2,
      phase: rng() * Math.PI * 2,
      isStanding: true,
      isSari,
      ...cols,
      hasBag: rng() < 0.35,
      x: spot.x,
      y: spot.y,
      z: spot.z,
      heading: spot.yaw,
      movingSpeed: 0,
    });
    counts[spot.kind]++;
  }

  const totalCount = agents.length;
  const maxVisible = Math.max(1, Math.min(totalCount, 320));
  const root = new THREE.Group();
  root.name = 'pedestrian_system';

  // Compact stylized low-poly human geometries (origin at hip/shoulder pivot for clean swinging!)
  const torsoGeo = new THREE.BoxGeometry(0.38, 0.56, 0.21);
  const legGeo = new THREE.BoxGeometry(0.145, 0.72, 0.16);
  legGeo.translate(0, -0.36, 0);
  const armGeo = new THREE.BoxGeometry(0.105, 0.5, 0.11);
  armGeo.translate(0, -0.24, 0);
  const headGeo = new THREE.SphereGeometry(0.115, 7, 6);
  const hairGeo = new THREE.SphereGeometry(0.128, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const bagGeo = new THREE.BoxGeometry(0.16, 0.26, 0.22);

  const clothMat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.02 });
  const skinMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.02 });
  const bagMat = new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 0.9 });

  const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const inst = new THREE.InstancedMesh(geo, mat, maxVisible);
    inst.frustumCulled = false;
    inst.userData.noMerge = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.count = 0;
    // Allocate instanceColor buffer up front
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < maxVisible; i++) inst.setColorAt(i, white);
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    root.add(inst);
    return inst;
  };

  const torsoInst = makeInst(torsoGeo, clothMat);
  const legLInst = makeInst(legGeo, clothMat);
  const legRInst = makeInst(legGeo, clothMat);
  const armLInst = makeInst(armGeo, clothMat);
  const armRInst = makeInst(armGeo, clothMat);
  const headInst = makeInst(headGeo, skinMat);
  const hairInst = makeInst(hairGeo, clothMat);
  const bagInst = makeInst(bagGeo, bagMat);

  const tramXZ: number[] = [];

  const update = (
    dt: number,
    tSec: number,
    cameraPos?: THREE.Vector3,
    playerPos?: THREE.Vector3,
    aiTramPts?: { x: number; z: number }[]
  ) => {
    const cdt = Math.min(0.08, Math.max(0, dt));
    const hasCam = Boolean(cameraPos);
    const camX = cameraPos ? cameraPos.x : 0;
    const camZ = cameraPos ? cameraPos.z : 0;

    tramXZ.length = 0;
    if (playerPos) {
      tramXZ.push(playerPos.x, playerPos.z);
    }
    if (aiTramPts) {
      for (let i = 0; i < aiTramPts.length; i++) {
        tramXZ.push(aiTramPts[i].x, aiTramPts[i].z);
      }
    }

    let vis = 0;
    let bagVis = 0;

    for (let i = 0; i < totalCount; i++) {
      const a = agents[i];

      // Quick distance cull before full spline/limb work (still advance nearby & alley agents)
      const dxC = a.x - camX;
      const dzC = a.z - camZ;
      const d2C = dxC * dxC + dzC * dzC;
      if (hasCam && d2C > (CULL_DIST + 45) * (CULL_DIST + 45)) continue;

      if (a.track) {
        if (!a.isStanding && a.speed > 0 && cdt > 0) {
          a.s += a.dir * a.speed * cdt;
          if (a.s > a.sMax) {
            a.s = a.sMax;
            a.dir = -1;
          } else if (a.s < a.sMin) {
            a.s = a.sMin;
            a.dir = 1;
          }
        }
        const smp = a.track.sample(a.s, _smp);

        // In the narrow market alley, step politely aside to the shopfront when a tram comes close!
        let targetLat = a.baseLat;
        let dodging = false;
        if (a.kind === 'alley' && Math.abs(a.baseLat) < 2.65 && tramXZ.length > 0) {
          const cx = smp.basePos.x + smp.right.x * a.curLat;
          const cz = smp.basePos.z + smp.right.z * a.curLat;
          for (let ti = 0; ti < tramXZ.length; ti += 2) {
            const tx = tramXZ[ti] - cx;
            const tz = tramXZ[ti + 1] - cz;
            if (tx * tx + tz * tz < 16.5 * 16.5) {
              const sideSign = a.baseLat >= 0 ? 1 : -1;
              targetLat = sideSign * 2.85;
              dodging = true;
              break;
            }
          }
        }
        a.curLat = THREE.MathUtils.lerp(a.curLat, targetLat, Math.min(1, cdt * (dodging ? 5.2 : 1.6) + (cdt === 0 ? 1 : 0)));

        a.x = smp.basePos.x + smp.right.x * a.curLat;
        a.z = smp.basePos.z + smp.right.z * a.curLat;
        a.y = smp.basePos.y + a.yOffset;
        if (!a.isStanding) {
          a.heading = Math.atan2(smp.forward.x * a.dir, smp.forward.z * a.dir);
        } else {
          a.heading = a.yaw + Math.sin(tSec * 0.65 + a.phase) * 0.14;
        }
        a.movingSpeed = (!a.isStanding ? a.speed : 0) + (dodging ? 0.9 : 0);
      } else if (a.kind === 'pilgrim' && a.orbitSpeed !== 0) {
        a.orbitAng += a.orbitSpeed * cdt;
        a.x = a.orbitCx + Math.cos(a.orbitAng) * a.orbitR;
        a.z = a.orbitCz + Math.sin(a.orbitAng) * a.orbitR;
        a.y = a.wy;
        a.heading = Math.atan2(-Math.sin(a.orbitAng), Math.cos(a.orbitAng));
        a.movingSpeed = a.speed;
      } else {
        a.heading = a.yaw + Math.sin(tSec * 0.55 + a.phase) * 0.18;
        a.movingSpeed = 0;
      }

      if (hasCam && d2C > CULL_DIST_SQ) continue;
      if (vis >= maxVisible) break;

      const hs = a.heightScale;
      const stridePhase = tSec * (a.movingSpeed * 4.6) + a.phase;
      const swing = a.movingSpeed > 0.08 ? Math.sin(stridePhase) * 0.44 : 0;
      const bob = a.movingSpeed > 0.08 ? Math.abs(Math.cos(stridePhase)) * 0.032 * hs : 0;

      const sinH = Math.sin(a.heading);
      const cosH = Math.cos(a.heading);
      const placePart = (
        inst: THREE.InstancedMesh,
        slot: number,
        lx: number,
        ly: number,
        lz: number,
        rx: number,
        sx: number,
        sy: number,
        sz: number
      ) => {
        const px = a.x + (lx * cosH + lz * sinH) * hs;
        const pz = a.z + (-lx * sinH + lz * cosH) * hs;
        const py = a.y + ly * hs + bob;
        _dummy.position.set(px, py, pz);
        _dummy.rotation.set(rx, a.heading, 0, 'YXZ');
        _dummy.scale.set(sx * hs, sy * hs, sz * hs);
        _dummy.updateMatrix();
        inst.setMatrixAt(slot, _m4.copy(_dummy.matrix));
      };

      // Torso (slightly wider skirt/sari silhouette for draped garments)
      placePart(torsoInst, vis, 0, 1.0, 0, 0, a.isSari ? 1.06 : 1.0, a.isSari ? 1.08 : 1.0, 1.0);
      torsoInst.setColorAt(vis, a.topColor);

      // Legs (swinging in antiphase; fuller drape for saris)
      const legW = a.isSari ? 1.38 : 1.0;
      const legSwing = a.isSari ? swing * 0.62 : swing;
      placePart(legLInst, vis, -0.095, 0.72, 0, legSwing, legW, 1.0, a.isSari ? 1.25 : 1.0);
      placePart(legRInst, vis, 0.095, 0.72, 0, -legSwing, legW, 1.0, a.isSari ? 1.25 : 1.0);
      legLInst.setColorAt(vis, a.bottomColor);
      legRInst.setColorAt(vis, a.bottomColor);

      // Arms (swinging opposite to legs)
      placePart(armLInst, vis, -0.245, 1.24, 0, -swing * 0.85, 1.0, 1.0, 1.0);
      placePart(armRInst, vis, 0.245, 1.24, 0, swing * 0.85, 1.0, 1.0, 1.0);
      armLInst.setColorAt(vis, a.topColor);
      armRInst.setColorAt(vis, a.topColor);

      // Head & hair/turban
      placePart(headInst, vis, 0, 1.42, 0, 0, 1.0, 1.05, 1.0);
      headInst.setColorAt(vis, a.skinColor);
      placePart(hairInst, vis, 0, 1.44, 0, 0, 1.05, 1.15, 1.05);
      hairInst.setColorAt(vis, a.hairColor);

      if (a.hasBag && bagVis < maxVisible) {
        placePart(bagInst, bagVis, 0.3, 0.68, swing * 0.14, 0, 1.0, 1.0, 1.0);
        bagVis++;
      }

      vis++;
    }

    const mark = (inst: THREE.InstancedMesh, count: number, color = true) => {
      inst.count = count;
      inst.instanceMatrix.needsUpdate = true;
      if (color && inst.instanceColor) inst.instanceColor.needsUpdate = true;
    };
    mark(torsoInst, vis);
    mark(legLInst, vis);
    mark(legRInst, vis);
    mark(armLInst, vis);
    mark(armRInst, vis);
    mark(headInst, vis);
    mark(hairInst, vis);
    mark(bagInst, bagVis, false);
  };

  // Populate initial frame around origin/first batch so scene isn't empty on frame 0
  update(0, 0);

  return {
    root,
    totalCount,
    counts,
    update,
    dispose: () => {
      torsoGeo.dispose();
      legGeo.dispose();
      armGeo.dispose();
      headGeo.dispose();
      hairGeo.dispose();
      bagGeo.dispose();
      clothMat.dispose();
      skinMat.dispose();
      bagMat.dispose();
    },
  };
}
