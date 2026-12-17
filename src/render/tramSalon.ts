import * as THREE from 'three';
import type { TextureLibrary } from './textures';
import { mergeStaticGroup } from './meshBatcher';

export interface SalonRig {
  /** Dynamic 3D passengers toggled by passenger ratio (seated first, then standing) */
  passengers: { group: THREE.Group; phase: number; baseY: number; isStanding: boolean }[];
  /** Interior ceiling lamp materials whose emissive intensity scales at dusk / headlights */
  lampMats: THREE.MeshStandardMaterial[];
  /** Optional warm interior PointLight (only placed on player lead car for performance) */
  interiorLight?: THREE.PointLight;
}

function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKIN_TONES = ['#6d462e', '#8b5a3c', '#a77451', '#c18e67', '#5a3824', '#b7825a'];
const TOP_COLORS = [
  '#b83a2d',
  '#2f5d7c',
  '#d4a12a',
  '#356e52',
  '#7c3f63',
  '#d9cfb8',
  '#c46427',
  '#414b63',
  '#8f4b32',
  '#4e7f78',
  '#e0b973',
  '#63564a',
];
const BOTTOM_COLORS = ['#222730', '#383430', '#2b3e52', '#4a4035', '#1d1f24', '#544a3c', '#3b2e36'];
const HAIR_COLORS = ['#181512', '#261f1a', '#352a21', '#5a5550', '#12100e'];
const BAG_COLORS = ['#4c3524', '#2a2e36', '#7a3f28', '#3e4d3a'];

function makeSharedPassengerMats() {
  const tag = <T extends THREE.Material>(m: T): T => {
    m.userData.shared = true;
    return m;
  };
  return {
    skin: SKIN_TONES.map((c) => tag(new THREE.MeshStandardMaterial({ color: c, roughness: 0.72 }))),
    top: TOP_COLORS.map((c) => tag(new THREE.MeshStandardMaterial({ color: c, roughness: 0.84 }))),
    bottom: BOTTOM_COLORS.map((c) => tag(new THREE.MeshStandardMaterial({ color: c, roughness: 0.88 }))),
    hair: HAIR_COLORS.map((c) => tag(new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }))),
    bag: BAG_COLORS.map((c) => tag(new THREE.MeshStandardMaterial({ color: c, roughness: 0.78 }))),
    shoe: tag(new THREE.MeshStandardMaterial({ color: '#1a1816', roughness: 0.82 })),
    vest: tag(new THREE.MeshStandardMaterial({ color: '#d87018', roughness: 0.72 })),
    stripe: tag(new THREE.MeshStandardMaterial({ color: '#e6e86a', emissive: '#6a6c18', emissiveIntensity: 0.2, roughness: 0.5 })),
    helmet: tag(new THREE.MeshStandardMaterial({ color: '#eab81e', roughness: 0.42 })),
  };
}

let cachedMats: ReturnType<typeof makeSharedPassengerMats> | null = null;
function getPassengerMats() {
  if (!cachedMats) cachedMats = makeSharedPassengerMats();
  return cachedMats;
}

/** Build a detailed stylized 3D passenger (origin at floor directly beneath feet/hips) */
export function buildSalonPassenger(
  seed: number,
  seated: boolean,
  facingYaw: number,
  isWorker = false
): THREE.Group {
  const rng = rngFrom(seed);
  const mats = getPassengerMats();
  const pick = <T,>(arr: T[]) => arr[Math.floor(rng() * arr.length)];

  const skinMat = pick(mats.skin);
  const topMat = isWorker ? mats.vest : pick(mats.top);
  const botMat = isWorker ? mats.bottom[0] : pick(mats.bottom);
  const hairMat = pick(mats.hair);
  const hasWrap = !isWorker && rng() < 0.34; // draped shawl / sari accent
  const wrapMat = pick(mats.top);
  const hasCap = !isWorker && !hasWrap && rng() < 0.22;
  const hasBag = !isWorker && rng() < 0.42;
  const heightScale = 0.92 + rng() * 0.14;
  const shoulderW = 0.34 + rng() * 0.06;

  const g = new THREE.Group();
  g.rotation.y = facingYaw;
  g.scale.setScalar(heightScale);

  const torsoY = seated ? 0.68 : 1.06;

  // Legs
  if (seated) {
    // Pelvis + horizontal thighs + vertical shins
    const hips = new THREE.Mesh(new THREE.BoxGeometry(shoulderW * 0.92, 0.14, 0.26), botMat);
    hips.position.set(0, 0.46, 0.0);
    g.add(hips);
    for (const sx of [-1, 1]) {
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.056, 0.34, 7), botMat);
      thigh.rotation.x = Math.PI * 0.5;
      thigh.position.set(sx * 0.09, 0.46, -0.17);
      g.add(thigh);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.044, 0.38, 7), botMat);
      shin.position.set(sx * 0.09, 0.24, -0.31);
      g.add(shin);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.06, 0.16), mats.shoe);
      shoe.position.set(sx * 0.09, 0.03, -0.35);
      g.add(shoe);
    }
  } else {
    for (const sx of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.048, 0.8, 7), botMat);
      leg.position.set(sx * 0.085, 0.44, sx * 0.02);
      g.add(leg);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.065, 0.17), mats.shoe);
      shoe.position.set(sx * 0.085, 0.032, -0.02 + sx * 0.02);
      g.add(shoe);
    }
    if (hasWrap) {
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.68, 9), topMat);
      skirt.position.set(0, 0.46, 0);
      g.add(skirt);
    }
  }

  // Torso (slightly tapered chest)
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(shoulderW * 0.52, shoulderW * 0.44, 0.46, 9),
    topMat
  );
  torso.scale.set(1, 1, 0.66);
  torso.position.set(0, torsoY, 0.02);
  g.add(torso);

  if (isWorker) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(shoulderW * 0.49, shoulderW * 0.47, 0.065, 9), mats.stripe);
    band.scale.set(1.02, 1, 0.68);
    band.position.set(0, torsoY - 0.04, 0.02);
    g.add(band);
  } else if (hasWrap) {
    const sash = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.46, 0.04), wrapMat);
    sash.position.set(0.02, torsoY + 0.01, -shoulderW * 0.31);
    sash.rotation.z = 0.46;
    g.add(sash);
  }

  // Neck & head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.08, 7), skinMat);
  neck.position.set(0, torsoY + 0.27, 0.01);
  g.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 10, 9), skinMat);
  head.scale.set(0.92, 1.08, 0.98);
  head.position.set(0, torsoY + 0.4, 0.0);
  head.rotation.y = (rng() - 0.5) * 0.38;
  g.add(head);

  if (isWorker) {
    const helm = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.55),
      mats.helmet
    );
    helm.position.set(0, torsoY + 0.42, 0.0);
    g.add(helm);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.132, 0.018, 10), mats.helmet);
    brim.position.set(0, torsoY + 0.415, -0.02);
    g.add(brim);
  } else if (hasCap) {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.112, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      pick(mats.bottom)
    );
    cap.position.set(0, torsoY + 0.42, 0.0);
    g.add(cap);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.018, 0.08), pick(mats.bottom));
    visor.position.set(0, torsoY + 0.42, -0.1);
    g.add(visor);
  } else {
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat
    );
    hair.position.set(0, torsoY + 0.415, 0.015);
    g.add(hair);
    if (hasWrap) {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.055, 7, 6), hairMat);
      bun.position.set(0, torsoY + 0.37, 0.11);
      g.add(bun);
    }
  }

  // Arms
  const raiseSide = !seated ? (rng() < 0.5 ? -1 : 1) : 0;
  for (const sx of [-1, 1]) {
    if (sx === raiseSide) {
      // Arm raised gripping overhead grab rail or stanchion
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.036, 0.46, 7), topMat);
      arm.position.set(sx * (shoulderW * 0.54), torsoY + 0.34, -0.09);
      arm.rotation.x = -0.36;
      arm.rotation.z = sx * 0.22;
      g.add(arm);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.038, 6, 6), skinMat);
      hand.position.set(sx * (shoulderW * 0.48), torsoY + 0.56, -0.17);
      g.add(hand);
    } else if (seated) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.036, 0.36, 7), topMat);
      arm.position.set(sx * (shoulderW * 0.52), torsoY - 0.02, -0.08);
      arm.rotation.x = 0.72;
      arm.rotation.z = -sx * 0.12;
      g.add(arm);
    } else {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.036, 0.44, 7), topMat);
      arm.position.set(sx * (shoulderW * 0.55), torsoY - 0.05, 0.01);
      arm.rotation.z = sx * 0.08;
      g.add(arm);
    }
  }

  // Optional bag (on lap if seated, backpack/satchel if standing)
  if (hasBag) {
    const bagMat = pick(mats.bag);
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.12), bagMat);
    if (seated) {
      bag.position.set(0, 0.62, -0.2);
      bag.rotation.x = -0.25;
    } else {
      bag.position.set(0, torsoY - 0.02, 0.18);
    }
    g.add(bag);
  }

  mergeStaticGroup(g, undefined, { disableShadows: true });
  return g;
}

/** Shared stanchion / grab-rail / ceiling lamp fixture helper */
function addOverheadRailsAndLamps(
  group: THREE.Group,
  zStart: number,
  zEnd: number,
  floorY: number,
  ceilY: number,
  railXs: number[],
  poleZs: number[],
  poleX: number,
  chromeMat: THREE.Material,
  lampMats: THREE.MeshStandardMaterial[],
  isModern = false
): void {
  const strapMat = new THREE.MeshStandardMaterial({ color: '#2b241e', roughness: 0.88 });
  const len = zEnd - zStart;
  const zMid = (zStart + zEnd) * 0.5;
  const railY = ceilY - 0.22;

  for (const rx of railXs) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, len, 7), chromeMat);
    rail.rotation.x = Math.PI * 0.5;
    rail.position.set(rx, railY, zMid);
    group.add(rail);

    // Ceiling hangers
    for (let z = zStart + 0.6; z <= zEnd - 0.5; z += 1.8) {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.22, 5), chromeMat);
      h.position.set(rx, railY + 0.11, z);
      group.add(h);
    }

    // Hanging hand straps
    for (let z = zStart + 0.85; z <= zEnd - 0.7; z += 0.92) {
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.01, 5, 10), strapMat);
      loop.position.set(rx, railY - 0.15, z);
      loop.rotation.y = Math.PI * 0.5;
      group.add(loop);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.11, 4), strapMat);
      cord.position.set(rx, railY - 0.055, z);
      group.add(cord);
    }
  }

  // Vertical floor-to-ceiling stanchion poles (plus modern orange card validators on low-floor trams)
  const valMat = isModern
    ? new THREE.MeshStandardMaterial({ color: '#d9532f', roughness: 0.4, metalness: 0.2 })
    : null;
  const poleH = ceilY - floorY;
  for (let i = 0; i < poleZs.length; i++) {
    const pz = poleZs[i];
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, poleH, 7), chromeMat);
    pole.position.set(poleX, floorY + poleH * 0.5, pz);
    group.add(pole);
    if (valMat && i % 2 === 0) {
      const val = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.16, 0.06), valMat);
      val.position.set(poleX - 0.05, floorY + 1.24, pz);
      group.add(val);
    }
  }

  // Interior ceiling lamp diffusers
  const lampCount = Math.max(3, Math.floor(len / 1.85));
  const lampMat = new THREE.MeshStandardMaterial({
    color: isModern ? '#f4f7fb' : '#ffe8be',
    emissive: isModern ? '#fff4e0' : '#ffd080',
    emissiveIntensity: isModern ? 0.55 : 0.35,
    roughness: 0.3,
  });
  lampMats.push(lampMat);

  for (let i = 0; i < lampCount; i++) {
    const lz = zStart + ((i + 0.5) / lampCount) * len;
    if (isModern) {
      for (const lx of [-0.52, 0.52]) {
        const fix = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.025, 1.35), lampMat);
        fix.position.set(lx, ceilY - 0.018, lz);
        group.add(fix);
      }
    } else {
      const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.06, 9), lampMat);
      dome.position.set(0, ceilY - 0.03, lz);
      group.add(dome);
    }
  }
}

export interface StandardSalonOptions {
  length: number;
  width: number;
  floorY: number;
  ceilY: number;
  style: 'vintage' | 'artic' | 'ao88';
  hasFrontCab: boolean;
  doorPositionsZ: number[];
  doorWidth: number;
  isPlayer: boolean;
  seed: number;
  tex: TextureLibrary;
}

/** Populate detailed interior & dynamic 3D passengers for ТК-01, ТС-02, СМЕ, and АО-88 */
export function populateStandardSalon(group: THREE.Group, opts: StandardSalonOptions): SalonRig {
  const { length: L, width: W, floorY, ceilY, style, hasFrontCab, doorPositionsZ, doorWidth, isPlayer, seed, tex } = opts;
  const hW = W * 0.5;
  const zStart = -L * 0.5 + (hasFrontCab ? 1.55 : 0.48);
  const zEnd = L * 0.5 - 0.52;
  const len = zEnd - zStart;
  const zMid = (zStart + zEnd) * 0.5;
  const lampMats: THREE.MeshStandardMaterial[] = [];
  const passengers: SalonRig['passengers'] = [];

  const floorMat = new THREE.MeshStandardMaterial({
    map: tex.salonFloor,
    color: style === 'vintage' ? '#6b6052' : '#585c60',
    roughness: 0.9,
  });
  const floorOverlay = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.24, len + 0.1), floorMat);
  floorOverlay.rotation.x = -Math.PI * 0.5;
  floorOverlay.position.set(0, floorY + 0.048, zMid);
  group.add(floorOverlay);

  // Cream/ivory inner ceiling liner
  const ceilMat = new THREE.MeshStandardMaterial({
    color: style === 'vintage' ? '#d4c8aa' : '#cfd2cc',
    roughness: 0.85,
  });
  const ceilPlane = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.24, len + 0.1), ceilMat);
  ceilPlane.rotation.x = Math.PI * 0.5;
  ceilPlane.position.set(0, ceilY - 0.005, zMid);
  group.add(ceilPlane);

  const chromeMat = new THREE.MeshStandardMaterial({ color: '#c4c7ca', roughness: 0.34, metalness: 0.82 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2b2824', roughness: 0.72, metalness: 0.65 });
  const woodMat = new THREE.MeshStandardMaterial({ color: '#7a4f2b', roughness: 0.62 });
  const woodDarkMat = new THREE.MeshStandardMaterial({ color: '#5c391d', roughness: 0.72 });
  const glassPartMat = new THREE.MeshStandardMaterial({
    color: '#9db8be',
    transparent: true,
    opacity: 0.24,
    roughness: 0.15,
    depthWrite: false,
  });

  // Half-glass cab partition bulkhead (only when lead cab exists)
  if (hasFrontCab) {
    const partZ = zStart - 0.08;
    const partH = ceilY - floorY;
    const lowerPart = new THREE.Mesh(new THREE.BoxGeometry(W - 0.24, 0.92, 0.06), style === 'vintage' ? woodDarkMat : ironMat);
    lowerPart.position.set(0, floorY + 0.46, partZ);
    group.add(lowerPart);
    const upperGlass = new THREE.Mesh(new THREE.BoxGeometry(W - 0.34, partH - 1.0, 0.02), glassPartMat);
    upperGlass.position.set(0, floorY + 0.96 + (partH - 1.0) * 0.5, partZ);
    group.add(upperGlass);
    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(W - 0.22, 0.07, 0.07), ironMat);
    frameTop.position.set(0, ceilY - 0.035, partZ);
    group.add(frameTop);
  }

  const inDoorway = (z: number, pad = 0.28) =>
    doorPositionsZ.some((dz) => Math.abs(z - dz) < doorWidth * 0.5 + pad);

  const seatSlots: { x: number; z: number; yaw: number }[] = [];
  const standSlots: { x: number; z: number; yaw: number }[] = [];

  if (style === 'vintage' || style === 'artic') {
    // Slatted wooden longitudinal benches on left (-X) and between doorways on right (+X)
    const addSlattedBench = (sx: -1 | 1, z0: number, z1: number) => {
      const bLen = z1 - z0;
      if (bLen < 0.72) return;
      const bMid = (z0 + z1) * 0.5;
      const bx = sx * (hW - 0.32);
      // 4 seat slats
      for (let i = 0; i < 4; i++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.028, bLen), i % 2 === 0 ? woodMat : woodDarkMat);
        slat.position.set(bx - sx * (0.14 - i * 0.095), floorY + 0.44, bMid);
        group.add(slat);
      }
      // 3 backrest slats
      for (let i = 0; i < 3; i++) {
        const bSlat = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.09, bLen), woodMat);
        bSlat.position.set(sx * (hW - 0.14), floorY + 0.58 + i * 0.115, bMid);
        group.add(bSlat);
      }
      // Cast-iron legs
      const legCount = Math.max(2, Math.floor(bLen / 1.45) + 1);
      for (let i = 0; i < legCount; i++) {
        const lz = z0 + 0.14 + (i / (legCount - 1)) * (bLen - 0.28);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.04), ironMat);
        leg.position.set(bx, floorY + 0.22, lz);
        group.add(leg);
      }
      // Curved end armrests
      for (const ez of [z0 + 0.03, z1 - 0.03]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), woodDarkMat);
        arm.position.set(bx, floorY + 0.62, ez);
        group.add(arm);
      }
      // Passenger seat slots facing inward toward aisle
      for (let sz = z0 + 0.36; sz <= z1 - 0.34; sz += 0.62) {
        seatSlots.push({ x: bx - sx * 0.06, z: sz, yaw: sx < 0 ? -Math.PI * 0.5 : Math.PI * 0.5 });
      }
    };

    // Continuous left bench
    addSlattedBench(-1, zStart + 0.18, zEnd - 0.18);
    // Right bench segments between doorways
    let cur = zStart + 0.18;
    for (const dz of [...doorPositionsZ].sort((a, b) => a - b)) {
      addSlattedBench(1, cur, dz - doorWidth * 0.5 - 0.18);
      cur = dz + doorWidth * 0.5 + 0.18;
    }
    addSlattedBench(1, cur, zEnd - 0.18);
  } else {
    // АО-88: individual forward-facing contoured laminated seats (1+1)
    const seatShellMat = new THREE.MeshStandardMaterial({ color: '#8f4726', roughness: 0.55 });
    const addSingleSeat = (x: number, z: number) => {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.4, 7), ironMat);
      ped.position.set(x, floorY + 0.21, z);
      group.add(ped);
      const pan = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.4), seatShellMat);
      pan.position.set(x, floorY + 0.43, z - 0.02);
      group.add(pan);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 0.055), seatShellMat);
      back.position.set(x, floorY + 0.68, z + 0.18);
      back.rotation.x = -0.14;
      group.add(back);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 5), chromeMat);
      handle.rotation.z = Math.PI * 0.5;
      handle.position.set(x, floorY + 0.94, z + 0.2);
      group.add(handle);
      seatSlots.push({ x, z: z + 0.02, yaw: 0 });
    };

    for (let z = zStart + 0.55; z <= zEnd - 0.5; z += 0.84) {
      addSingleSeat(-hW + 0.38, z);
      if (!inDoorway(z, 0.32)) {
        addSingleSeat(hW - 0.38, z);
      }
    }
  }

  // Vertical poles & overhead grab rails
  const poleZs: number[] = [];
  for (let z = zStart + 0.9; z <= zEnd - 0.7; z += 2.05) {
    if (!inDoorway(z, 0.1)) poleZs.push(z);
  }
  addOverheadRailsAndLamps(
    group,
    zStart + 0.25,
    zEnd - 0.25,
    floorY,
    ceilY,
    [-0.44, 0.44],
    poleZs,
    -0.52,
    chromeMat,
    lampMats,
    false
  );

  // Standing slots in aisle
  for (let z = zStart + 0.75; z <= zEnd - 0.7; z += 0.78) {
    standSlots.push({
      x: (Math.sin(z * 3.7 + seed) * 0.24),
      z,
      yaw: (Math.cos(z * 2.1 + seed) * Math.PI * 0.7),
    });
  }

  // Build deterministic mixed pool (seated first, then standing)
  const rng = rngFrom(seed + 77);
  const shuffle = <T,>(arr: T[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  };
  shuffle(seatSlots);
  shuffle(standSlots);

  const maxSeated = Math.min(seatSlots.length, isPlayer ? 12 : 3);
  const maxStand = Math.min(standSlots.length, isPlayer ? 7 : 1);
  for (let i = 0; i < maxSeated; i++) {
    const sl = seatSlots[i];
    const p = buildSalonPassenger(seed + i * 31, true, sl.yaw);
    p.position.set(sl.x, floorY + 0.04, sl.z);
    group.add(p);
    passengers.push({ group: p, phase: i * 1.37, baseY: floorY + 0.04, isStanding: false });
  }
  for (let i = 0; i < maxStand; i++) {
    const sl = standSlots[i];
    const p = buildSalonPassenger(seed + 500 + i * 43, false, sl.yaw);
    p.position.set(sl.x, floorY + 0.04, sl.z);
    group.add(p);
    passengers.push({ group: p, phase: i * 1.91 + 0.6, baseY: floorY + 0.04, isStanding: true });
  }

  let interiorLight: THREE.PointLight | undefined;
  if (isPlayer) {
    interiorLight = new THREE.PointLight('#ffe0a6', 0.9, 9.5, 1.5);
    interiorLight.position.set(0, ceilY - 0.25, zMid);
    group.add(interiorLight);
  }

  return { passengers, lampMats, interiorLight };
}

/** Populate original fictional СТК-002 (КТЗ) warm-modern salon with oak ceiling slats, copper-amber handrails & cantilevered seats */
export function populateStkSalon(
  group: THREE.Group,
  floorY: number,
  ceilY: number,
  doorways: { z: number; w: number }[],
  isPlayer: boolean,
  tex: TextureLibrary
): SalonRig {
  const zStart = -5.1; // passenger seating zone behind driver half-cab
  const zEnd = 6.95;
  const deckZ0 = -6.95; // full-length floor/ceiling reaching into front doorway vestibule & rear mask
  const deckLen = zEnd - deckZ0;
  const deckMid = (deckZ0 + zEnd) * 0.5;
  const len = zEnd - zStart;
  const zMid = (zStart + zEnd) * 0.5;
  const lampMats: THREE.MeshStandardMaterial[] = [];
  const passengers: SalonRig['passengers'] = [];

  // Anti-slip warm-charcoal vinyl flooring spanning full interior (zero daylight gap at ends!)
  const floorMat = new THREE.MeshStandardMaterial({ map: tex.salonFloor, color: '#42474b', roughness: 0.86 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2.38, deckLen + 0.16), floorMat);
  floor.rotation.x = -Math.PI * 0.5;
  floor.position.set(0, floorY + 0.025, deckMid);
  group.add(floor);

  // Warm cream-birch ceiling liner with longitudinal oak acoustic slat accents
  const ceilMat = new THREE.MeshStandardMaterial({ color: '#e4ddd0', roughness: 0.64, metalness: 0.08 });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(2.38, deckLen + 0.16), ceilMat);
  ceil.rotation.x = Math.PI * 0.5;
  ceil.position.set(0, ceilY - 0.004, deckMid);
  group.add(ceil);
  const oakMat = new THREE.MeshStandardMaterial({ color: '#9c6e44', roughness: 0.72 });
  for (const ox of [-0.36, 0, 0.36]) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.024, len - 0.4), oakMat);
    slat.position.set(ox, ceilY - 0.014, (zStart + zEnd) * 0.5);
    group.add(slat);
  }

  const railMat = new THREE.MeshStandardMaterial({ color: '#d4822a', roughness: 0.34, metalness: 0.42 });
  const aluMat = new THREE.MeshStandardMaterial({ color: '#b4bcc2', roughness: 0.36, metalness: 0.68 });
  const glassPartMat = new THREE.MeshStandardMaterial({
    color: '#9ec2cc',
    transparent: true,
    opacity: 0.2,
    roughness: 0.1,
    depthWrite: false,
  });

  // Left-side semi-open glass driver cab partition (leaves right-hand vestibule clear for front door at z = -6.30!)
  const partZ = -5.72;
  const partH = ceilY - floorY;
  const cabW = 1.48; // spans x ∈ [-1.18, +0.30]
  const cabCx = -1.18 + cabW * 0.5;
  const lowerPart = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.76, 0.05), aluMat);
  lowerPart.position.set(cabCx, floorY + 0.38, partZ);
  const upperGlass = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.06, partH - 0.82, 0.024), glassPartMat);
  upperGlass.position.set(cabCx, floorY + 0.78 + (partH - 0.82) * 0.5, partZ);
  // Longitudinal glass divider separating driver from front entry vestibule
  const sideDivLen = 1.18;
  const sideDivLow = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.76, sideDivLen), aluMat);
  sideDivLow.position.set(0.3, floorY + 0.38, partZ - sideDivLen * 0.5);
  const sideDivGlass = new THREE.Mesh(new THREE.BoxGeometry(0.024, partH - 0.82, sideDivLen - 0.04), glassPartMat);
  sideDivGlass.position.set(0.3, floorY + 0.78 + (partH - 0.82) * 0.5, partZ - sideDivLen * 0.5);
  group.add(lowerPart, upperGlass, sideDivLow, sideDivGlass);

  // Glowing overhead LCD passenger route-info screen
  const infoScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.24, 0.045),
    new THREE.MeshStandardMaterial({ color: '#102130', emissive: '#3da8e0', emissiveIntensity: 0.55 })
  );
  infoScreen.position.set(0, ceilY - 0.26, zStart + 1.8);
  group.add(infoScreen);

  // Ergonomic modern upholstered seats (deep slate-blue + coral priority seats!)
  const blueFabric = new THREE.MeshStandardMaterial({ color: '#2b4764', roughness: 0.78 });
  const coralFabric = new THREE.MeshStandardMaterial({ color: '#c94c2c', roughness: 0.72 });
  const seatSlots: { x: number; z: number; yaw: number }[] = [];

  const addModernSeat = (x: number, z: number, priority: boolean) => {
    const mat = priority ? coralFabric : blueFabric;
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.4, 7), aluMat);
    ped.position.set(x, floorY + 0.2, z + 0.02);
    const pan = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.065, 0.4), mat);
    pan.position.set(x, floorY + 0.42, z - 0.02);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.055), mat);
    back.position.set(x, floorY + 0.69, z + 0.17);
    back.rotation.x = -0.14;
    const grab = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 6), railMat);
    grab.rotation.z = Math.PI * 0.5;
    grab.position.set(x, floorY + 0.96, z + 0.21);
    group.add(ped, pan, back, grab);
    seatSlots.push({ x, z: z + 0.02, yaw: 0 });
  };

  const inDoorway = (z: number, pad = 0.42) =>
    doorways.some((d) => Math.abs(z - d.z) < d.w * 0.5 + pad);

  let rowIdx = 0;
  for (let z = -4.65; z <= 5.55; z += 0.88) {
    const prio = rowIdx < 2;
    addModernSeat(-0.88, z, prio);
    if (z < -0.5 || z > 1.2) {
      // Leave generous wheelchair/stroller accumulation bay on the left center!
      addModernSeat(-0.41, z, false);
    }
    if (!inDoorway(z)) {
      addModernSeat(0.84, z, prio);
    }
    rowIdx++;
  }
  addModernSeat(-0.56, 6.18, false);
  addModernSeat(0.0, 6.18, false);
  addModernSeat(0.56, 6.18, false);

  // Glass doorway modesty partitions beside each door
  for (const d of doorways) {
    for (const side of [-1, 1] as const) {
      const sz = d.z + side * (d.w * 0.5 + 0.07);
      if (sz < zStart + 0.05 || sz > zEnd - 0.05) continue;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 1.12, 6), railMat);
      post.position.set(0.68, floorY + 0.58, sz);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.82, 0.018), glassPartMat);
      pane.position.set(0.92, floorY + 0.64, sz);
      group.add(post, pane);
    }
  }

  addOverheadRailsAndLamps(
    group,
    zStart + 0.25,
    zEnd - 0.25,
    floorY,
    ceilY,
    [-0.22, 0.48],
    [-3.8, -0.4, 0.4, 3.8],
    0.48,
    railMat,
    lampMats,
    true
  );

  const standSlots: { x: number; z: number; yaw: number }[] = [];
  for (let z = -3.8; z <= 4.8; z += 0.72) {
    standSlots.push({ x: 0.16 + Math.sin(z * 3.7) * 0.18, z, yaw: Math.cos(z * 2.1) * 1.4 });
  }
  const rng = rngFrom(3107);
  const shuffle = <T,>(arr: T[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  };
  shuffle(seatSlots);
  shuffle(standSlots);

  const maxSeated = Math.min(seatSlots.length, isPlayer ? 18 : 3);
  const maxStand = Math.min(standSlots.length, isPlayer ? 8 : 1);
  for (let i = 0; i < maxSeated; i++) {
    const sl = seatSlots[i];
    const p = buildSalonPassenger(3107 + i * 29, true, sl.yaw);
    p.position.set(sl.x, floorY + 0.03, sl.z);
    group.add(p);
    passengers.push({ group: p, phase: i * 1.21, baseY: floorY + 0.03, isStanding: false });
  }
  for (let i = 0; i < maxStand; i++) {
    const sl = standSlots[i];
    const p = buildSalonPassenger(4107 + i * 37, false, sl.yaw);
    p.position.set(sl.x, floorY + 0.03, sl.z);
    group.add(p);
    passengers.push({ group: p, phase: i * 1.73 + 0.4, baseY: floorY + 0.03, isStanding: true });
  }

  let interiorLight: THREE.PointLight | undefined;
  if (isPlayer) {
    interiorLight = new THREE.PointLight('#fff4e2', 1.35, 13.0, 1.35);
    interiorLight.position.set(0, ceilY - 0.25, zMid);
    group.add(interiorLight);
  }

  return { passengers, lampMats, interiorLight };
}

/** Populate СВ-04 enclosed cab interior & high-vis repair crew */
export function populateServiceCrew(
  group: THREE.Group,
  floorY: number,
  ceilY: number,
  isPlayer: boolean
): SalonRig {
  const lampMats: THREE.MeshStandardMaterial[] = [];
  const passengers: SalonRig['passengers'] = [];

  const woodMat = new THREE.MeshStandardMaterial({ color: '#6b4828', roughness: 0.78 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2b2a27', roughness: 0.72, metalness: 0.65 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: '#ffe5a8',
    emissive: '#ffcf70',
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });
  lampMats.push(lampMat);

  // Crew wooden bench on left side of service cab & rear wall locker
  const bench = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 1.55), woodMat);
  bench.position.set(-0.82, floorY + 0.42, -2.55);
  group.add(bench);
  const locker = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 0.36), ironMat);
  locker.position.set(-0.5, floorY + 0.72, -1.78);
  group.add(locker);
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 8), lampMat);
  lamp.position.set(0, ceilY - 0.04, -3.1);
  group.add(lamp);

  // 3 high-vis repair crew figures (seated on bench / standing near door)
  const slots = [
    { x: -0.74, z: -2.9, yaw: -Math.PI * 0.5, seated: true },
    { x: -0.74, z: -2.25, yaw: -Math.PI * 0.5, seated: true },
    { x: 0.46, z: -2.15, yaw: 0.5, seated: false },
  ];
  for (let i = 0; i < slots.length; i++) {
    const sl = slots[i];
    const w = buildSalonPassenger(904 + i * 53, sl.seated, sl.yaw, true);
    w.position.set(sl.x, floorY + 0.04, sl.z);
    group.add(w);
    passengers.push({ group: w, phase: i * 1.4, baseY: floorY + 0.04, isStanding: !sl.seated });
  }

  let interiorLight: THREE.PointLight | undefined;
  if (isPlayer) {
    interiorLight = new THREE.PointLight('#ffdca0', 0.85, 6.0, 1.5);
    interiorLight.position.set(0, ceilY - 0.25, -3.1);
    group.add(interiorLight);
  }
  return { passengers, lampMats, interiorLight };
}

/** Update passenger visibility, gentle sway & warm dusk salon glow */
export function updateSalonRig(
  salon: SalonRig,
  passengerRatio: number,
  nightAmount: number,
  headlights: boolean,
  simTime: number,
  speedMs: number,
  rollBounce: number
): void {
  const total = salon.passengers.length;
  const clamped = Math.max(0, Math.min(1, passengerRatio));
  const showCount = clamped > 0.01 ? Math.max(1, Math.round(clamped * total)) : 0;
  const swayAmp = Math.min(0.06, Math.abs(speedMs) * 0.0045) + Math.abs(rollBounce) * 0.5;

  for (let i = 0; i < total; i++) {
    const p = salon.passengers[i];
    const vis = i < showCount;
    p.group.visible = vis;
    if (vis && p.isStanding && swayAmp > 0.002) {
      p.group.rotation.z = Math.sin(simTime * 2.8 + p.phase) * swayAmp - rollBounce * 0.8;
    } else if (vis) {
      p.group.rotation.z = -rollBounce * 0.25;
    }
  }

  const glow = Math.max(headlights ? 0.85 : 0.28, nightAmount * 1.45);
  for (const m of salon.lampMats) {
    m.emissiveIntensity = glow;
  }
  if (salon.interiorLight) {
    salon.interiorLight.intensity = headlights || nightAmount > 0.25 ? 0.65 + nightAmount * 1.35 : 0.35;
  }
}
