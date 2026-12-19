import * as THREE from 'three';
import type { TramLivery, TramSpec } from '../types';
import {
  applyBodyLiveryUVs,
  applyCarMetricUVs,
  buildDirtyWindshieldTexture,
  buildLiverySideTexture,
  buildWeatheredPanelTexture,
  getDefaultLivery,
} from '../sim/livery';
import { makeSignTexture, TextureLibrary } from './textures';
import { populateStkSalon } from './tramSalon';
import { createTramLightRig } from './tramLights';
import type { BogieRig, CarRig, CollectorRig, DoorLeafRig } from './tramBuilder';

const BODY_L = 15.6;
const BODY_W = 2.52;
const HALF_W = BODY_W * 0.5;
const FLOOR_Y = 0.44;
const WAIST_Y = 1.18;
const WIN_TOP_Y = 2.38;
const ROOF_Y = 2.88;

/** Builds a compact resilient modern bogie for the СТК-002 (dusted matte brown when `isDirty`) */
export function buildStkBogie(
  tex: TextureLibrary,
  offsetBehindHead: number,
  isDirty = false
): BogieRig {
  const group = new THREE.Group();
  const wheels: THREE.Object3D[] = [];

  const frameMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#3a3026' : '#24292e',
    ...(isDirty ? { map: tex.tramGrime } : {}),
    roughness: isDirty ? 0.94 : 0.72,
    metalness: isDirty ? 0.25 : 0.58,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#4a3d30' : '#4a5056',
    roughness: isDirty ? 0.88 : 0.42,
    metalness: isDirty ? 0.35 : 0.82,
  });
  const treadMat = new THREE.MeshStandardMaterial({
    color: '#9ea4aa',
    roughness: 0.24,
    metalness: 0.92,
  });
  const springMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#4d4132' : '#d68224',
    roughness: isDirty ? 0.92 : 0.46,
    metalness: 0.35,
  });

  for (const sx of [-0.79, 0.79]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 2.24), frameMat);
    beam.position.set(sx, 0.38, 0);
    group.add(beam);

    // Dual secondary chevron coil springs
    for (const sz of [-0.26, 0.26]) {
      const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.24, 8), springMat);
      sp.position.set(sx * 1.04, 0.52, sz);
      group.add(sp);
    }

    // Track magnetic brake shoe between axles
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.82), frameMat);
    mag.position.set(sx * 0.9, 0.14, 0);
    group.add(mag);
  }

  for (const sz of [-0.42, 0.42]) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.15, 0.18), frameMat);
    cross.position.set(0, 0.35, sz);
    group.add(cross);
  }
  if (isDirty) {
    applyCarMetricUVs(group, [{ mats: new Set<THREE.Material>([frameMat]), tileU: 1.6, tileV: 1.6 }]);
  }

  for (const az of [-0.9, 0.9]) {
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.56, 8), frameMat);
    axle.rotation.z = Math.PI * 0.5;
    axle.position.set(0, 0.32, az);
    group.add(axle);

    for (const sx of [-0.72, 0.72]) {
      const wg = new THREE.Group();
      wg.position.set(sx, 0.32, az);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 16), wheelMat);
      disc.rotation.z = Math.PI * 0.5;
      wg.add(disc);
      const tread = new THREE.Mesh(new THREE.CylinderGeometry(0.315, 0.315, 0.075, 16), treadMat);
      tread.rotation.z = Math.PI * 0.5;
      wg.add(tread);
      group.add(wg);
      wheels.push(wg);
    }
  }

  return { group, wheels, offsetBehindHead };
}

/** Builds a sleek, accurately articulated single-arm half-pantograph for СТК-002 */
export function buildStkPantograph(roofBaseY: number, zPos: number, isDirty: boolean, armColor?: string): CollectorRig {
  const pivot = new THREE.Group();
  pivot.position.set(0, roofBaseY, zPos);

  const armMat = new THREE.MeshStandardMaterial({
    color: armColor ?? (isDirty ? '#524940' : '#404a54'),
    roughness: isDirty ? 0.84 : 0.4,
    metalness: armColor ? 0.42 : 0.72,
  });
  const rodMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#61594f' : '#737d87',
    roughness: isDirty ? 0.75 : 0.34,
    metalness: 0.82,
  });
  const baseMat = new THREE.MeshStandardMaterial({
    color: '#22262b',
    roughness: 0.74,
    metalness: 0.58,
  });
  const insMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#524135' : '#853624',
    roughness: 0.58,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#17191c',
    roughness: 0.92,
  });
  const stripMat = new THREE.MeshStandardMaterial({
    color: '#a9b1b8',
    roughness: 0.24,
    metalness: 0.9,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: '#25282c',
    roughness: 0.45,
    metalness: 0.55,
  });
  const hornMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#8f472c' : '#d65127',
    roughness: 0.42,
    metalness: 0.28,
  });

  // 4 ribbed porcelain roof insulators + steel mounting frame bed
  for (const [ix, iz] of [
    [-0.44, -0.34],
    [0.44, -0.34],
    [-0.44, 0.34],
    [0.44, 0.34],
  ]) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.066, 0.14, 10), insMat);
    ins.position.set(ix, 0.07, iz);
    const shed = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.076, 0.022, 10), insMat);
    shed.position.set(ix, 0.075, iz);
    pivot.add(ins, shed);
  }
  const bed = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.065, 0.82), baseMat);
  bed.position.set(0, 0.16, 0);
  pivot.add(bed);

  // Twin pneumatic lift-bellows / helper springs & rubber stowage buffer stops
  for (const sx of [-0.26, 0.26]) {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.26, 10), rubberMat);
    cyl.rotation.x = Math.PI * 0.5;
    cyl.position.set(sx, 0.22, -0.02);
    pivot.add(cyl);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.05, 8), rubberMat);
    pad.position.set(sx * 1.45, 0.215, -0.28);
    pivot.add(pad);
  }

  // Rear transverse hinge shaft & bearing knuckles at (0, 0.22, +0.32)
  const hingeShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.68, 10), baseMat);
  hingeShaft.rotation.z = Math.PI * 0.5;
  hingeShaft.position.set(0, 0.22, 0.32);
  pivot.add(hingeShaft);
  for (const sx of [-0.32, 0.32]) {
    const brk = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.14), baseMat);
    brk.position.set(sx, 0.21, 0.32);
    pivot.add(brk);
  }

  // Single-arm IK uses armLen = 1.54 m; elbow folds forward (-Z), staying inside z ∈ [-4.95, -3.15] when stowed!
  const armLen = 1.54;
  const pantoLowerA = new THREE.Group();
  pantoLowerA.position.set(0, 0.22, 0.32);
  // Stout tapered main lower boom
  const lowerTube = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.046, armLen, 10), armMat);
  lowerTube.position.set(0, armLen * 0.5, 0);
  pantoLowerA.add(lowerTube);
  // Lower fork gusset cheeks at axle
  for (const sx of [-0.14, 0.14]) {
    const gusset = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.42, 6), armMat);
    gusset.position.set(sx * 0.55, 0.19, 0);
    gusset.rotation.z = sx > 0 ? 0.34 : -0.34;
    pantoLowerA.add(gusset);
  }
  // Parallel slender stabilizing push-rod (keeps head parallel to wire!)
  const lowerRod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, armLen - 0.02, 6), rodMat);
  lowerRod.position.set(0.16, armLen * 0.5, -0.02);
  pantoLowerA.add(lowerRod);
  pivot.add(pantoLowerA);

  // Upper twin-tube V-frame with articulated elbow knuckle at local origin (0, 0, 0)
  const pantoUpperA = new THREE.Group();
  const elbowAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.46, 10), baseMat);
  elbowAxle.rotation.z = Math.PI * 0.5;
  pantoUpperA.add(elbowAxle);
  for (const sx of [-1, 1]) {
    const xBot = sx * 0.11;
    const xTop = sx * 0.34;
    const dx = xTop - xBot;
    const segLen = Math.hypot(dx, armLen);
    const upperTube = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.024, segLen, 8), armMat);
    upperTube.position.set((xBot + xTop) * 0.5, armLen * 0.5, 0);
    upperTube.rotation.z = -Math.atan2(dx, armLen);
    pantoUpperA.add(upperTube);
  }
  // Mid & top transverse cross-braces + slender leveling tie-rod
  const midBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.46, 6), armMat);
  midBrace.rotation.z = Math.PI * 0.5;
  midBrace.position.set(0, armLen * 0.52, 0);
  const topBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.68, 8), baseMat);
  topBrace.rotation.z = Math.PI * 0.5;
  topBrace.position.set(0, armLen, 0);
  const upperRod = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, armLen, 6), rodMat);
  upperRod.position.set(0, armLen * 0.5, 0.035);
  pantoUpperA.add(midBrace, topBrace, upperRod);
  pivot.add(pantoUpperA);

  // Sprung twin-strip collector head ("полоз") centered over (0, headY, 0)
  const pantoHead = new THREE.Group();
  const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.032, 0.2), baseMat);
  yoke.position.set(0, -0.01, 0);
  pantoHead.add(yoke);
  for (const sx of [-0.32, 0.32]) {
    const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.065, 6), rodMat);
    spring.position.set(sx, 0.02, 0);
    pantoHead.add(spring);
  }
  for (const sz of [-0.075, 0.075]) {
    const carrier = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.026, 0.052), stripMat);
    carrier.position.set(0, 0.038, sz);
    const carbon = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.014, 0.042), carbonMat);
    carbon.position.set(0, 0.056, sz);
    pantoHead.add(carrier, carbon);
  }
  // High-visibility flared drop-down end horns
  for (const sx of [-1, 1]) {
    const horn = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.024, 0.16), hornMat);
    horn.position.set(sx * 0.79, -0.022, 0);
    horn.rotation.z = sx > 0 ? -0.58 : 0.58;
    pantoHead.add(horn);
  }
  pivot.add(pantoHead);

  // Reasonable initial raised pose before the first updateTramPose() call
  pantoLowerA.rotation.x = -0.72;
  pantoUpperA.position.set(0, 0.22 + Math.cos(0.72) * armLen, 0.32 - Math.sin(0.72) * armLen);
  pantoUpperA.rotation.x = 0.54;
  pantoHead.position.set(0, 2.52, 0);

  const tip = new THREE.Object3D();
  tip.position.set(0, 0.06, 0);
  pantoHead.add(tip);

  return {
    type: 'pantograph',
    pantoVariant: 'single_arm',
    pivot,
    tip,
    pantoLowerA,
    pantoUpperA,
    pantoHead,
    armLen,
  };
}

export type V3 = [number, number, number];

/**
 * Builds a watertight 8-vertex hexahedral prism (12 triangles, outward-facing normals,
 * non-shared per-face vertices for crisp flat shading & clean UV projection).
 * `f` = 4 corners in CCW order when viewed from outside the front face: [BL, BR, TR, TL].
 * `b` = matching 4 corners of the opposite (back/inner) face: [BL, BR, TR, TL].
 */
export function makeHexPrismGeo(f: [V3, V3, V3, V3], b: [V3, V3, V3, V3]): THREE.BufferGeometry {
  const positions: number[] = [];
  const pushQuad = (p0: V3, p1: V3, p2: V3, p3: V3) => {
    positions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  };
  // 6 outward faces
  pushQuad(f[0], f[1], f[2], f[3]); // front
  pushQuad(b[1], b[0], b[3], b[2]); // back
  pushQuad(b[0], f[0], f[3], b[3]); // left
  pushQuad(f[1], b[1], b[2], f[2]); // right
  pushQuad(f[3], f[2], b[2], b[3]); // top
  pushQuad(b[0], b[1], f[1], f[0]); // bottom

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  // Ensure winding is strictly outward via signed volume check (flips cleanly for mirrored dir = ±1!)
  const pos = geo.getAttribute('position');
  let vol6 = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
    const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
    const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  if (vol6 < 0) {
    for (let i = 0; i < pos.count; i += 3) {
      const tx = pos.getX(i + 1), ty = pos.getY(i + 1), tz = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, tx, ty, tz);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 6) {
    uvs.set([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], i * 2);
  }
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Builds the reworked watertight fictional СТК-002 (Карнапурский трамвайный завод, 2008)
 * with zero shell/mask/roof/door gaps, 3 plug-slide doors (1+2+2) strictly clear of both
 * bogies (z = ±4.30 m), metric body-space livery UVs, and front + rear fleet number plates!
 */
export function buildStk002(
  spec: TramSpec,
  routeNum: string,
  routeLabel: string,
  isPlayer: boolean,
  tex: TextureLibrary,
  routeTextures: THREE.Texture[],
  customLivery?: TramLivery,
  isDirty = false
): CarRig {
  const livery: TramLivery = customLivery
    ? { ...getDefaultLivery(spec), ...customLivery }
    : getDefaultLivery(spec);
  const fleetNum = (livery.fleetNumber || spec.fleetNumbers[0] || (isDirty ? '014' : '002')).trim();

  const group = new THREE.Group();
  const hL = BODY_L * 0.5; // 7.80 m
  const wallLen = 14.1; // main flat body spans z ∈ [-7.05, +7.05]
  const zMin = -wallLen * 0.5; // -7.05 m
  const zMax = wallLen * 0.5; // +7.05 m
  const bogieZ = 4.3; // matches getBogieOffsets = [3.5, 12.1] (7.8 ± 4.3)
  const archHalfL = 1.24; // bogie wheel-arch envelope z ∈ [±4.30 - 1.24, ±4.30 + 1.24]

  const mapLowerUV = (mesh: THREE.Mesh, ox?: number, oy?: number, oz?: number) => {
    applyBodyLiveryUVs(mesh, {
      yMin: FLOOR_Y,
      yMax: WAIST_Y,
      carLength: BODY_L,
      carWidth: BODY_W,
      pattern: livery.pattern,
      offsetX: ox,
      offsetY: oy,
      offsetZ: oz,
    });
  };

  // Procedural painted livery + optional dirt textures (registered in routeTextures for clean disposal)
  const sideTex = buildLiverySideTexture(livery, isDirty, isDirty ? 719 : 202, 4);
  const upperTex = buildWeatheredPanelTexture(livery.secondary, isDirty, 'upper', isDirty ? 821 : 303, 4);
  const roofTex = buildWeatheredPanelTexture(livery.roof, isDirty, 'roof', isDirty ? 911 : 404, 4);
  routeTextures.push(sideTex, upperTex, roofTex);

  const lowerPaintMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: sideTex,
    roughness: isDirty ? 0.86 : 0.34,
    metalness: isDirty ? 0.08 : 0.32,
  });
  const upperPaintMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: upperTex,
    roughness: isDirty ? 0.78 : 0.32,
    metalness: isDirty ? 0.1 : 0.28,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: isDirty ? new THREE.Color(livery.stripe).lerp(new THREE.Color('#5a4630'), 0.42) : livery.stripe,
    roughness: isDirty ? 0.84 : 0.32,
    metalness: 0.22,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: roofTex,
    roughness: isDirty ? 0.92 : 0.56,
    metalness: isDirty ? 0.12 : 0.25,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#2b241d' : '#181e24',
    roughness: isDirty ? 0.88 : 0.48,
    metalness: isDirty ? 0.18 : 0.42,
  });
  const bezelMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#42382e' : '#2e3740',
    roughness: isDirty ? 0.72 : 0.28,
    metalness: isDirty ? 0.4 : 0.82,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#141618',
    roughness: 0.92,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#3c2e20' : '#1f262c',
    roughness: isDirty ? 0.96 : 0.62,
    metalness: isDirty ? 0.06 : 0.28,
  });
  const glassMat = isPlayer
    ? new THREE.MeshPhysicalMaterial({
        color: isDirty ? '#2c3430' : '#1b2b33',
        transparent: true,
        opacity: 0.34,
        roughness: isDirty ? 0.36 : 0.08,
        metalness: 0.12,
        depthWrite: false,
      })
    : new THREE.MeshStandardMaterial({
        color: isDirty ? '#2c3430' : '#1b2b33',
        transparent: true,
        opacity: 0.64,
        roughness: isDirty ? 0.42 : 0.16,
        metalness: 0.24,
        depthWrite: false,
      });

  // === 1. FULL-WIDTH UNDERFRAME CHASSIS & BOGIE WHEEL-ARCH SHROUDS ===
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.02, 0.14, wallLen + 0.06), skirtMat);
  chassis.position.set(0, FLOOR_Y - 0.04, 0);
  chassis.castShadow = isPlayer;
  group.add(chassis);

  // Dark inner backing inside wheel arches so bogies sit in clean enclosed wells (never see-through)
  for (const sx of [-1, 1]) {
    for (const bz of [-bogieZ, bogieZ]) {
      const archTop = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.1, archHalfL * 2), skirtMat);
      archTop.position.set(sx * (HALF_W + 0.008), 0.66, bz);
      group.add(archTop);
      for (const ez of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.1), skirtMat);
        leg.position.set(sx * (HALF_W + 0.008), 0.5, bz + ez * (archHalfL - 0.02));
        leg.rotation.x = ez * -0.22;
        group.add(leg);
      }
    }
  }

  // === 2. MAIN SIDEWALLS (LEFT CONTINUOUS, RIGHT WITH 3 DOORS 1+2+2 CLEAR OF BOGIES) ===
  const lowerH = WAIST_Y - FLOOR_Y; // 0.74 m
  const winH = WIN_TOP_Y - WAIST_Y; // 1.20 m
  const upperH = ROOF_Y - WIN_TOP_Y; // 0.50 m
  const wallT = 0.095;

  // Left continuous lower sidewall + skirt + waist stripe + upper cantrail (overlaps ±0.02 m vertically!)
  const leftSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, wallLen + 0.04), skirtMat);
  leftSkirt.position.set(-HALF_W + 0.025, 0.39, 0);
  group.add(leftSkirt);

  const leftLower = new THREE.Mesh(new THREE.BoxGeometry(wallT, lowerH + 0.02, wallLen + 0.04), lowerPaintMat);
  leftLower.position.set(-HALF_W + wallT * 0.5, FLOOR_Y + lowerH * 0.5, 0);
  mapLowerUV(leftLower);
  leftLower.castShadow = isPlayer;
  group.add(leftLower);

  const leftStripe = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.075, wallLen + 0.04), stripeMat);
  leftStripe.position.set(-HALF_W - 0.003, WAIST_Y - 0.08, 0);
  group.add(leftStripe);

  const leftUpper = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.01, upperH + 0.04, wallLen + 0.04), upperPaintMat);
  leftUpper.position.set(-HALF_W + (wallT + 0.01) * 0.5, WIN_TOP_Y + upperH * 0.5 + 0.01, 0);
  group.add(leftUpper);

  // Left full-height flush glazing (overlaps top & bottom frames by 0.04 m -> zero gap!)
  const leftGlass = new THREE.Mesh(new THREE.BoxGeometry(0.024, winH + 0.06, wallLen + 0.02), glassMat);
  leftGlass.position.set(-HALF_W + 0.032, WAIST_Y + winH * 0.5, 0);
  group.add(leftGlass);

  // Strictly vertical bonded pillars (end pillars at ±6.96 seal tightly into front/rear mask A-pillars!)
  const pillarZs = [-6.96, -5.25, -3.45, -1.7, 0.0, 1.7, 3.45, 5.25, 6.96];
  for (let i = 0; i < pillarZs.length; i++) {
    const isEnd = i === 0 || i === pillarZs.length - 1;
    const pil = new THREE.Mesh(
      new THREE.BoxGeometry(wallT, winH + 0.06, isEnd ? 0.2 : 0.095),
      darkTrimMat
    );
    pil.position.set(-HALF_W + wallT * 0.5, WAIST_Y + winH * 0.5, pillarZs[i]);
    group.add(pil);
  }
  const leftSill = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.01, 0.055, wallLen + 0.04), darkTrimMat);
  leftSill.position.set(-HALF_W + wallT * 0.5, WAIST_Y + 0.015, 0);
  const leftHead = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.01, 0.06, wallLen + 0.04), darkTrimMat);
  leftHead.position.set(-HALF_W + wallT * 0.5, WIN_TOP_Y - 0.015, 0);
  group.add(leftSill, leftHead);

  // Right side: 3 plug-slide doorways (1 front single-leaf + 2 wide center double-leaf), ALL strictly clear of bogies (z = ±4.30 ± 1.24)!
  const doorways: { z: number; w: number; single: boolean }[] = [
    { z: -6.3, w: 0.9, single: true },   // [-6.75, -5.85] -> 0.29 m clear of front bogie arch (-5.56)!
    { z: -1.62, w: 1.32, single: false }, // [-2.28, -0.96] -> 0.76 m clear of front bogie arch (-3.04)!
    { z: 1.62, w: 1.32, single: false },  // [+0.96, +2.28] -> 0.76 m clear of rear bogie arch (+3.04)!
  ];

  // Solid right-side wall segments strictly between doorways
  const segments: [number, number][] = [];
  let cursorZ = zMin;
  for (const d of doorways) {
    const a = d.z - d.w * 0.5;
    if (a - cursorZ > 0.04) segments.push([cursorZ, a]);
    cursorZ = d.z + d.w * 0.5;
  }
  if (zMax - cursorZ > 0.04) segments.push([cursorZ, zMax]);

  for (const [za, zb] of segments) {
    const sl = zb - za;
    const zm = (za + zb) * 0.5;
    const padL = za <= zMin + 0.01 ? 0.02 : 0;
    const padR = zb >= zMax - 0.01 ? 0.02 : 0;
    const extLen = sl + padL + padR;
    const extZm = zm + (padR - padL) * 0.5;

    const segSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, extLen), skirtMat);
    segSkirt.position.set(HALF_W - 0.025, 0.39, extZm);
    group.add(segSkirt);

    const segLow = new THREE.Mesh(new THREE.BoxGeometry(wallT, lowerH + 0.02, extLen), lowerPaintMat);
    segLow.position.set(HALF_W - wallT * 0.5, FLOOR_Y + lowerH * 0.5, extZm);
    mapLowerUV(segLow);
    segLow.castShadow = isPlayer;
    group.add(segLow);

    const segStripe = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.075, extLen), stripeMat);
    segStripe.position.set(HALF_W + 0.003, WAIST_Y - 0.08, extZm);
    group.add(segStripe);

    const segGlass = new THREE.Mesh(new THREE.BoxGeometry(0.024, winH + 0.06, Math.max(0.08, sl + 0.02)), glassMat);
    segGlass.position.set(HALF_W - 0.032, WAIST_Y + winH * 0.5, zm);
    group.add(segGlass);

    const segSill = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.01, 0.055, extLen), darkTrimMat);
    segSill.position.set(HALF_W - wallT * 0.5, WAIST_Y + 0.015, extZm);
    const segHead = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.01, 0.06, extLen), darkTrimMat);
    segHead.position.set(HALF_W - wallT * 0.5, WIN_TOP_Y - 0.015, extZm);
    group.add(segSill, segHead);

    // Intermediate vertical mullions inside longer right-side window spans
    const subCount = Math.floor(sl / 1.85);
    for (let k = 1; k < subCount + (sl > 2.2 && subCount === 1 ? 1 : 0); k++) {
      const mz = za + (k / (subCount + (sl > 2.2 && subCount === 1 ? 1 : 0))) * sl;
      if (mz - za > 0.35 && zb - mz > 0.35) {
        const midP = new THREE.Mesh(new THREE.BoxGeometry(wallT, winH + 0.06, 0.095), darkTrimMat);
        midP.position.set(HALF_W - wallT * 0.5, WAIST_Y + winH * 0.5, mz);
        group.add(midP);
      }
    }
    // End jambs framing every doorway & sealing the outer ends at ±7.05
    const jambL = za <= zMin + 0.01 ? 0.16 : 0.085;
    const jambR = zb >= zMax - 0.01 ? 0.16 : 0.085;
    const jA = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.006, winH + lowerH + 0.06, jambL), darkTrimMat);
    jA.position.set(HALF_W - wallT * 0.5, FLOOR_Y + (winH + lowerH) * 0.5, za + jambL * 0.5 - padL);
    const jB = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.006, winH + lowerH + 0.06, jambR), darkTrimMat);
    jB.position.set(HALF_W - wallT * 0.5, FLOOR_Y + (winH + lowerH) * 0.5, zb - jambR * 0.5 + padR);
    group.add(jA, jB);
  }

  // Right continuous upper cantrail frieze + external overhead sliding door track rail
  const rightUpper = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.01, upperH + 0.04, wallLen + 0.04), upperPaintMat);
  rightUpper.position.set(HALF_W - (wallT + 0.01) * 0.5, WIN_TOP_Y + upperH * 0.5 + 0.01, 0);
  const trackRail = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.05, wallLen - 0.2), darkTrimMat);
  trackRail.position.set(HALF_W + 0.012, WIN_TOP_Y + 0.075, 0);
  group.add(rightUpper, trackRail);

  // === 3. THREE FLUSH GAP-FREE PLUG-SLIDE DOORS WITH 3D CRANK-ARM LINKAGES & STEP LIGHTS ===
  const doors: DoorLeafRig[] = [];
  const doorIndicatorMats: THREE.MeshStandardMaterial[][] = [];
  const crankMat = new THREE.MeshStandardMaterial({ color: '#2c3238', roughness: 0.42, metalness: 0.78 });
  const shaftMat = new THREE.MeshStandardMaterial({ color: '#b8c0c8', roughness: 0.25, metalness: 0.88 });
  // Slight overlap (+0.02 m) against threshold & header so closed doors have ZERO daylight slits!
  const doorH = WIN_TOP_Y - FLOOR_Y + 0.02; // 1.96 m
  const doorMidY = FLOOR_Y + doorH * 0.5 - 0.01;
  const kickH = WAIST_Y - FLOOR_Y - 0.14; // 0.60 m lower painted belt aligned with waist

  for (let di = 0; di < doorways.length; di++) {
    const dw = doorways[di];
    const dz = dw.z;
    const doorW = dw.w;
    const indMat = new THREE.MeshStandardMaterial({
      color: '#242a2e',
      emissive: '#3a2e18',
      emissiveIntensity: 0.1,
      roughness: 0.3,
    });
    indMat.userData.noMerge = true;

    const indBar = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.06, dw.single ? 0.32 : 0.46), indMat);
    indBar.position.set(HALF_W + 0.016, WIN_TOP_Y + 0.2, dz);
    indBar.userData.noMerge = true;
    group.add(indBar);

    const reqBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.024, 10), indMat);
    reqBtn.rotation.z = Math.PI * 0.5;
    reqBtn.position.set(HALF_W + 0.014, 1.32, dz + doorW * 0.5 + 0.1);
    reqBtn.userData.noMerge = true;
    group.add(reqBtn);
    doorIndicatorMats.push([indMat]);

    // Solid threshold sill plate + warm LED step-well strip
    const thresh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, doorW + 0.04), darkTrimMat);
    thresh.position.set(HALF_W - 0.08, FLOOR_Y - 0.015, dz);
    group.add(thresh);

    const stepLightMat = new THREE.MeshStandardMaterial({
      color: '#f5d996',
      emissive: '#ffcf6e',
      emissiveIntensity: 0.05,
      roughness: 0.35,
    });
    stepLightMat.userData.noMerge = true;
    const stepStrip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.022, doorW - 0.04), stepLightMat);
    stepStrip.position.set(HALF_W - 0.09, FLOOR_Y + 0.018, dz);
    stepStrip.userData.noMerge = true;
    group.add(stepStrip);

    // Header lintel strip sealing the top edge of the doorway
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.055, doorW + 0.06), darkTrimMat);
    lintel.position.set(HALF_W - 0.055, WIN_TOP_Y - 0.01, dz);
    group.add(lintel);

    const sides: (-1 | 1)[] = dw.single ? [1] : [-1, 1];
    const leafW = dw.single ? doorW + 0.02 : doorW * 0.5 + 0.005;

    for (let si = 0; si < sides.length; si++) {
      const side = sides[si];
      const crankArms: THREE.Object3D[] = [];
      if (isPlayer) {
        const shaftZ = dz + side * (doorW * 0.5 - 0.08);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, doorH - 0.08, 8), shaftMat);
        shaft.position.set(HALF_W - 0.16, doorMidY, shaftZ);
        group.add(shaft);

        for (const ay of [FLOOR_Y + 0.14, WIN_TOP_Y - 0.12]) {
          const armPivot = new THREE.Group();
          armPivot.position.set(HALF_W - 0.16, ay, shaftZ);
          const armBar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.026, 0.03), crankMat);
          armBar.position.set(0.085, 0, -side * 0.04);
          armPivot.add(armBar);
          const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.042, 8), crankMat);
          knuckle.position.set(0.16, 0, -side * 0.065);
          armPivot.add(knuckle);
          armPivot.userData.noMerge = true;
          group.add(armPivot);
          crankArms.push(armPivot);
        }
      }

      const leaf = new THREE.Group();
      const baseX = HALF_W - 0.038;
      const baseZ = dw.single ? dz : dz + side * (doorW * 0.25);
      leaf.position.set(baseX, doorMidY, baseZ);

      // Lower painted kickplate (metric carbody UV mapped at closed door coordinates!)
      const kick = new THREE.Mesh(new THREE.BoxGeometry(0.064, kickH, leafW), lowerPaintMat);
      kick.position.set(0, -doorH * 0.5 + kickH * 0.5, 0);
      mapLowerUV(kick, baseX, doorMidY - doorH * 0.5 + kickH * 0.5, baseZ);
      leaf.add(kick);

      // Mid rail cleanly overlapping kickplate & glass (zero horizontal slit!)
      const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.065, leafW), darkTrimMat);
      midRail.position.set(0.002, -doorH * 0.5 + kickH + 0.02, 0);
      leaf.add(midRail);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.052, leafW - 0.01), stripeMat);
      stripe.position.set(0.004, -doorH * 0.5 + kickH - 0.05, 0);
      leaf.add(stripe);

      // Top rail & side stiles tightly framing overlapping panoramic door glass
      const topRailH = 0.08;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.066, topRailH, leafW), darkTrimMat);
      topRail.position.set(0, doorH * 0.5 - topRailH * 0.5, 0);
      leaf.add(topRail);

      const glassBot = -doorH * 0.5 + kickH + 0.03;
      const glassTop = doorH * 0.5 - topRailH + 0.02;
      const dGlass = new THREE.Mesh(
        new THREE.BoxGeometry(0.026, glassTop - glassBot, leafW - 0.04),
        glassMat
      );
      dGlass.position.set(0.002, (glassBot + glassTop) * 0.5, 0);
      leaf.add(dGlass);

      for (const fz of [-leafW * 0.5 + 0.028, leafW * 0.5 - 0.028]) {
        const stile = new THREE.Mesh(new THREE.BoxGeometry(0.066, doorH, 0.056), darkTrimMat);
        stile.position.set(0, 0, fz);
        leaf.add(stile);
      }

      // Soft rubber meeting gasket completely sealing the center / latch seam
      const gasket = new THREE.Mesh(new THREE.BoxGeometry(0.074, doorH, 0.032), rubberMat);
      gasket.position.set(0.004, 0, -side * (leafW * 0.5 - 0.004));
      leaf.add(gasket);

      // Interior stainless grab handle
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.58, 6), shaftMat);
      handle.position.set(-0.075, -0.02, -side * (leafW * 0.28));
      leaf.add(handle);

      group.add(leaf);
      doors.push({
        mesh: leaf,
        kind: 'slide',
        doorIndex: di,
        baseX,
        baseY: doorMidY,
        baseZ,
        slideDeltaZ: dw.single ? 0.82 : side * 0.6,
        plugOutX: 0.145,
        stagger: si === 0 ? 0 : 0.045,
        crankArms,
        stepLightMat: si === 0 ? stepLightMat : undefined,
      });
    }
  }

  // === 4. WATERTIGHT FACETED FRONT & REAR MASKS (SHARED-VERTEX HEXAHEDRAL SHELLS!) ===
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const taillightMats: THREE.MeshStandardMaterial[] = [];
  const wipers: THREE.Object3D[] = [];

  const mainHlMat = new THREE.MeshStandardMaterial({
    color: '#fff9ed',
    emissive: '#fff4d8',
    emissiveIntensity: 0.14,
    roughness: 0.12,
  });
  const drlMat = new THREE.MeshStandardMaterial({
    color: '#e8f6ff',
    emissive: '#ffd28a',
    emissiveIntensity: 1.05,
    roughness: 0.18,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#5c1410',
    emissive: '#ff2818',
    emissiveIntensity: 0.45,
    roughness: 0.2,
  });
  headlightMats.push(mainHlMat, drlMat);
  taillightMats.push(tailMat);

  // Exact shared contour rings (front & rear are mirror images along Z with ZERO gaps!)
  // Each level: { y, xb (sidewall half-width at zBase), xf (nose half-width), zb (zBase), zf (nose z magnitude) }
  const MASK_LEVELS = [
    { y: 0.31, xb: HALF_W, xf: 1.04, zf: 7.72 }, // L0: bottom of bumper/skirt
    { y: 0.48, xb: HALF_W, xf: 1.08, zf: 7.76 }, // L1: floor deck line
    { y: 0.72, xb: HALF_W, xf: 1.12, zf: 7.78 }, // L2: top of dark bumper
    { y: 1.18, xb: HALF_W, xf: 1.16, zf: 7.68 }, // L3: waist / windshield sill
    { y: 2.38, xb: HALF_W, xf: 1.1, zf: 7.42 },  // L4: top of windshield
    { y: 2.88, xb: HALF_W, xf: 1.04, zf: 7.18 }, // L5: roof eave
    { y: 3.0, xb: HALF_W, xf: 1.0, zf: 7.09 },   // L6: roof cap top
  ] as const;

  const buildEndMask = (isFront: boolean) => {
    const dir = isFront ? -1 : 1;
    const zB = dir * (wallLen * 0.5 - 0.03); // 3 cm inward overlap into sidewalls/roof/chassis!
    const mg = new THREE.Group();
    group.add(mg);
    const pt = (x: number, y: number, z: number): V3 => [x, y, z];

    const addPrism = (f: [V3, V3, V3, V3], b: [V3, V3, V3, V3], mat: THREE.Material, useLiveryUV = false) => {
      const mesh = new THREE.Mesh(makeHexPrismGeo(f, b), mat);
      if (useLiveryUV) mapLowerUV(mesh, 0, 0, 0);
      mesh.castShadow = isPlayer;
      mg.add(mesh);
      return mesh;
    };

    // Helper: solid tapered trapezoidal band spanning full width between MASK_LEVELS[a] and [b]
    const addFullBand = (aIdx: number, bIdx: number, mat: THREE.Material, useLiveryUV = false) => {
      const a = MASK_LEVELS[aIdx];
      const b = MASK_LEVELS[bIdx];
      const zfa = dir * a.zf;
      const zfb = dir * b.zf;
      // Front/center prism
      addPrism(
        [pt(-a.xf, a.y, zfa), pt(a.xf, a.y, zfa), pt(b.xf, b.y, zfb), pt(-b.xf, b.y, zfb)],
        [pt(-a.xb, a.y, zB), pt(a.xb, a.y, zB), pt(b.xb, b.y, zB), pt(-b.xb, b.y, zB)],
        mat,
        useLiveryUV
      );
    };

    // 1. Solid tapered lower bumper (L0..L2) & lower painted apron with unified livery UVs (L2..L3)
    addFullBand(0, 2, darkTrimMat, false);
    addFullBand(2, 3, lowerPaintMat, true);

    // Subtle crisp accent waist-rail wrapping front & cheek
    const L2 = MASK_LEVELS[2];
    const L3 = MASK_LEVELS[3];
    const L4 = MASK_LEVELS[4];
    const L5 = MASK_LEVELS[5];
    const noseBar = new THREE.Mesh(new THREE.BoxGeometry(L3.xf * 1.88, 0.068, 0.05), stripeMat);
    noseBar.position.set(0, L3.y - 0.075, dir * (L3.zf + 0.012));
    mg.add(noseBar);

    // Lower bumper chin skid trim
    const chin = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.13, 0.14), bezelMat);
    chin.position.set(0, 0.43, dir * (7.77));
    mg.add(chin);

    // Recessed dark front grille badge panel
    const apronRake = Math.atan2(L2.zf - L3.zf, L3.y - L2.y); // positive slope leaning back
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.24, 0.05), darkTrimMat);
    const midY23 = (L2.y + L3.y) * 0.5 + 0.02;
    const midZ23 = THREE.MathUtils.lerp(L2.zf, L3.zf, (midY23 - L2.y) / (L3.y - L2.y));
    grille.position.set(0, midY23, dir * (midZ23 + 0.008));
    grille.rotation.x = dir * apronRake;
    mg.add(grille);

    // 2. Watertight corner A-pillars (L3..L4) bridging sidewalls (x = ±xb) to glass edge (x = ±xWin)
    const xWinBot = 0.94;
    const xWinTop = 0.9;
    const pilDepth = 0.14;
    for (const sx of [-1, 1]) {
      addPrism(
        [
          pt(sx * xWinBot, L3.y - 0.01, dir * L3.zf),
          pt(sx * L3.xf, L3.y - 0.01, dir * L3.zf),
          pt(sx * L4.xf, L4.y + 0.01, dir * L4.zf),
          pt(sx * xWinTop, L4.y + 0.01, dir * L4.zf),
        ],
        [
          pt(sx * (xWinBot - 0.02), L3.y - 0.01, dir * (L3.zf - pilDepth)),
          pt(sx * L3.xb, L3.y - 0.01, zB),
          pt(sx * L4.xb, L4.y + 0.01, zB),
          pt(sx * (xWinTop - 0.02), L4.y + 0.01, dir * (L4.zf - pilDepth)),
        ],
        darkTrimMat
      );
      // Inner cheek filler closing side window-to-A-pillar corner cleanly
      addPrism(
        [
          pt(sx * L3.xb, L3.y - 0.01, zB),
          pt(sx * L3.xf, L3.y - 0.01, dir * L3.zf),
          pt(sx * L4.xf, L4.y + 0.01, dir * L4.zf),
          pt(sx * L4.xb, L4.y + 0.01, zB),
        ],
        [
          pt(sx * (L3.xb - wallT), L3.y - 0.01, zB),
          pt(sx * (L3.xf - wallT), L3.y - 0.01, dir * (L3.zf - wallT)),
          pt(sx * (L4.xf - wallT), L4.y + 0.01, dir * (L4.zf - wallT)),
          pt(sx * (L4.xb - wallT), L4.y + 0.01, zB),
        ],
        darkTrimMat
      );

      // Slim dark exterior wing mirrors (front only)
      if (isFront) {
        const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.032, 0.032), darkTrimMat);
        stalk.position.set(sx * (HALF_W + 0.08), 2.15, zB - 0.24);
        const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.16), darkTrimMat);
        mirror.position.set(sx * (HALF_W + 0.2), 2.0, zB - 0.3);
        mg.add(stalk, mirror);
      }
    }

    // 3. Flush raked windshield / rear glass embedded +0.06 m into pillars, apron & brow (ZERO gap!)
    const wsT = 0.028;
    addPrism(
      [
        pt(-(xWinBot + 0.06), L3.y - 0.04, dir * (L3.zf - 0.02)),
        pt(xWinBot + 0.06, L3.y - 0.04, dir * (L3.zf - 0.02)),
        pt(xWinTop + 0.06, L4.y + 0.04, dir * (L4.zf - 0.02)),
        pt(-(xWinTop + 0.06), L4.y + 0.04, dir * (L4.zf - 0.02)),
      ],
      [
        pt(-(xWinBot + 0.06), L3.y - 0.04, dir * (L3.zf - 0.02 - wsT)),
        pt(xWinBot + 0.06, L3.y - 0.04, dir * (L3.zf - 0.02 - wsT)),
        pt(xWinTop + 0.06, L4.y + 0.04, dir * (L4.zf - 0.02 - wsT)),
        pt(-(xWinTop + 0.06), L4.y + 0.04, dir * (L4.zf - 0.02 - wsT)),
      ],
      glassMat
    );

    const wsRake = Math.atan2(L3.zf - L4.zf, L4.y - L3.y);
    if (isDirty) {
      const dirtWsTex = buildDirtyWindshieldTexture(4, isFront);
      routeTextures.push(dirtWsTex);
      const dirtWsMat = new THREE.MeshBasicMaterial({
        map: dirtWsTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      // Build an exact trapezoidal quad flush +0.007 m outside the glass outer face (dir * (zf - 0.02)),
      // matching both the raked slope AND the tapered A-pillars (xWinBot -> xWinTop) with upright UVs!
      const zBot = dir * (L3.zf - 0.013);
      const zTop = dir * (L4.zf - 0.013);
      const xb = xWinBot + 0.01;
      const xt = xWinTop + 0.01;
      // Left-to-right when viewed from outside the glass
      const lx = isFront ? 1 : -1;
      const rx = -lx;
      const bl: V3 = [lx * xb, L3.y, zBot];
      const br: V3 = [rx * xb, L3.y, zBot];
      const tr: V3 = [rx * xt, L4.y, zTop];
      const tl: V3 = [lx * xt, L4.y, zTop];
      const dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([...bl, ...br, ...tr, ...bl, ...tr, ...tl], 3)
      );
      dGeo.setAttribute(
        'uv',
        new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2)
      );
      dGeo.computeVertexNormals();
      const dirtWs = new THREE.Mesh(dGeo, dirtWsMat);
      dirtWs.name = isFront ? 'stk_dirty_ws_front' : 'stk_dirty_ws_rear';
      mg.add(dirtWs);
    }

    // 4. Solid tapered upper brow visor (L4..L5) & watertight roof cap end fairing (L5..L6)
    addFullBand(4, 5, upperPaintMat, false);
    addFullBand(5, 6, roofMat, false);

    // Subtle dark rubber windshield visor lip
    const browRake = Math.atan2(L4.zf - L5.zf, L5.y - L4.y);
    const visorLip = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.065, 0.16), darkTrimMat);
    visorLip.position.set(0, L4.y + 0.04, dir * (L4.zf + 0.03));
    mg.add(visorLip);

    // Crisp LED amber destination headboard mounted flush on the brow face
    const boardTex = makeSignTexture(
      `№${routeNum}`,
      isFront ? routeLabel.slice(0, 22) : `СТК-002 · ${fleetNum}`,
      '#0b1014',
      '#ffb830',
      '#283842',
      isFront ? 512 : 256,
      112
    );
    routeTextures.push(boardTex);
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(isFront ? 1.56 : 0.96, 0.28),
      new THREE.MeshBasicMaterial({ map: boardTex })
    );
    const bY = (L4.y + L5.y) * 0.5;
    const bZ = (L4.zf + L5.zf) * 0.5;
    board.position.set(0, bY, dir * (bZ + 0.015));
    board.userData.noMerge = true;
    if (isFront) {
      board.userData.destRender = (label: string) =>
        makeSignTexture(`№${routeNum}`, label.slice(0, 22), '#0b1014', '#ffb830', '#283842', 512, 112);
    }
    if (isFront) {
      // Flipped to face outward (-z); the tilt must follow the flip, otherwise the board leans down
      board.rotation.y = Math.PI;
      board.rotation.x = browRake;
    } else {
      board.rotation.x = -browRake;
    }
    mg.add(board);

    // Front & rear fleet number badge plate (both update live with custom fleetNumber!)
    const fnTex = makeSignTexture(fleetNum, 'СТК-002', '#142028', '#eef2f4', '#e58822', 192, 84);
    routeTextures.push(fnTex);
    const fnPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.16),
      new THREE.MeshBasicMaterial({ map: fnTex })
    );
    fnPlate.position.set(0, 0.61, dir * 7.795);
    if (isFront) fnPlate.rotation.y = Math.PI;
    mg.add(fnPlate);

    if (isFront) {
      const emb = new THREE.Mesh(
        new THREE.PlaneGeometry(0.24, 0.24),
        new THREE.MeshBasicMaterial({ map: tex.stkEmblem, transparent: true })
      );
      emb.position.set(0, midY23, -(midZ23 + 0.04));
      emb.rotation.y = Math.PI;
      emb.rotation.x = -apronRake;
      mg.add(emb);

      for (const sx of [-1, 1]) {
        const pod = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.08), bezelMat);
        pod.position.set(sx * 0.84, midY23, -(midZ23 + 0.01));
        pod.rotation.x = -apronRake;
        mg.add(pod);

        for (const ox of [-0.095, 0.095]) {
          const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.04, 12), mainHlMat);
          lens.rotation.x = Math.PI * 0.5;
          lens.position.set(sx * 0.84 + ox, midY23 - 0.015, -(midZ23 + 0.052));
          mg.add(lens);
        }
        const drl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.032, 0.04), drlMat);
        drl.position.set(sx * 0.84, midY23 + 0.1, -(midZ23 + 0.03));
        mg.add(drl);

        const fog = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.072, 0.04), mainHlMat);
        fog.position.set(sx * 0.86, 0.54, -7.78);
        mg.add(fog);

        // Twin windscreen wipers mounted on bottom sill following exact wsRake
        const wp = new THREE.Group();
        wp.position.set(sx * 0.42, L3.y + 0.04, -(L3.zf + 0.01));
        const wArm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.62, 0.02), darkTrimMat);
        wArm.position.set(0, 0.31, 0.055);
        wArm.rotation.x = wsRake;
        wp.add(wArm);
        const wBlade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.52, 0.016), rubberMat);
        wBlade.position.set(0, 0.56, 0.105);
        wBlade.rotation.x = wsRake;
        wp.add(wBlade);
        mg.add(wp);
        wipers.push(wp);
      }

      const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.14), bezelMat);
      coupler.position.set(0, 0.37, -7.74);
      mg.add(coupler);
    } else {
      // Rear: twin vertical-C LED tail clusters + center brake light
      for (const sx of [-1, 1]) {
        const hous = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.07), bezelMat);
        hous.position.set(sx * 0.86, midY23, midZ23 + 0.01);
        hous.rotation.x = apronRake;
        mg.add(hous);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.04), tailMat);
        bar.position.set(sx * 0.86, midY23, midZ23 + 0.048);
        bar.rotation.x = apronRake;
        mg.add(bar);
      }
      const chmsl = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.055, 0.04), tailMat);
      chmsl.position.set(0, L4.y + 0.08, L4.zf + 0.035);
      mg.add(chmsl);
    }
  };
  buildEndMask(true);
  buildEndMask(false);

  // Side fleet number plates placed strictly on solid panels (never over front door!)
  const sideFnTex = makeSignTexture(fleetNum, 'КТЗ', livery.primary, '#f4f6f7', livery.stripe, 160, 76);
  routeTextures.push(sideFnTex);
  const sideFnMat = new THREE.MeshBasicMaterial({ map: sideFnTex });
  for (const [sx, sz] of [
    [-1, -6.1],
    [-1, 6.1],
    [1, -4.3],
    [1, 6.1],
  ] as const) {
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.2), sideFnMat);
    sp.position.set(sx * (HALF_W + 0.012), 0.92, sz);
    sp.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    group.add(sp);
  }

  // === 5. FULL-WIDTH WATERTIGHT ROOF, ENCLOSED SHROUDS, HVAC & PANTOGRAPH ===
  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(BODY_W, 0.14, wallLen + 0.06), roofMat);
  roofSlab.position.set(0, ROOF_Y + 0.06, 0); // spans 2.87..3.01 m, sealing sidewalls & end caps!
  roofSlab.castShadow = isPlayer;
  group.add(roofSlab);

  // Closed-end lateral equipment shrouds seated flush on the roof slab
  const shroudLen = wallLen - 0.5;
  for (const sx of [-1, 1]) {
    const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.28, shroudLen), upperPaintMat);
    shroud.position.set(sx * (HALF_W - 0.14), ROOF_Y + 0.24, 0);
    group.add(shroud);
  }
  for (const sz of [-shroudLen * 0.5 + 0.06, shroudLen * 0.5 - 0.06]) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.16, 0.26, 0.14), roofMat);
    cap.position.set(0, ROOF_Y + 0.23, sz);
    group.add(cap);
  }

  // HVAC climate cassette, inverter & braking resistor louver block
  const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.28, 2.85), roofMat);
  hvac.position.set(0, ROOF_Y + 0.25, 0.95);
  const resBox = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.25, 2.15), darkTrimMat);
  resBox.position.set(0, ROOF_Y + 0.23, 4.15);
  const invBox = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.23, 1.55), roofMat);
  invBox.position.set(0, ROOF_Y + 0.22, -1.65);
  group.add(hvac, resBox, invBox);

  // Single-arm half-pantograph mounted over front-mid bay
  const collector = buildStkPantograph(ROOF_Y + 0.12, -3.55, isDirty);
  group.add(collector.pivot);

  // === 6. ORIGINAL 3D WRAP-AROUND COCKPIT & WARM OAK SALON ===
  let controllerLever: THREE.Object3D | undefined;
  let speedNeedle: THREE.Object3D | undefined;
  const salonMats: THREE.MeshStandardMaterial[] = [];

  if (isPlayer) {
    const dashMat = new THREE.MeshStandardMaterial({ color: '#1e252b', roughness: 0.62 });
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.44, 0.62), dashMat);
    dash.position.set(-0.08, FLOOR_Y + 0.56, -7.08);
    group.add(dash);

    const dispMat = new THREE.MeshStandardMaterial({
      map: tex.stkDisplay,
      emissiveMap: tex.stkDisplay,
      emissive: '#ffffff',
      emissiveIntensity: 0.72,
      roughness: 0.25,
    });
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.24), dispMat);
    disp.position.set(-0.08, FLOOR_Y + 0.86, -6.9);
    disp.rotation.x = -0.45;
    group.add(disp);
    salonMats.push(dispMat);

    const needlePivot = new THREE.Group();
    needlePivot.position.set(-0.08, FLOOR_Y + 0.83, -6.88);
    needlePivot.rotation.x = -0.45;
    const needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.075, 0.008),
      new THREE.MeshBasicMaterial({ color: '#ff5226' })
    );
    needle.position.y = 0.032;
    needlePivot.add(needle);
    group.add(needlePivot);
    speedNeedle = needlePivot;

    const leverPivot = new THREE.Group();
    leverPivot.position.set(-0.64, FLOOR_Y + 0.8, -6.8);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.22, 8), bezelMat);
    stick.position.y = 0.11;
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.12, 8), stripeMat);
    knob.rotation.z = Math.PI * 0.5;
    knob.position.y = 0.22;
    leverPivot.add(stick, knob);
    group.add(leverPivot);
    controllerLever = leverPivot;

    for (let di = 0; di < doorways.length; di++) {
      const btnMat = new THREE.MeshStandardMaterial({
        color: '#22282d',
        emissive: '#3a2e18',
        emissiveIntensity: 0.15,
      });
      btnMat.userData.noMerge = true;
      const btn = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.06), btnMat);
      btn.position.set(0.38 + di * 0.09, FLOOR_Y + 0.8, -6.8);
      btn.userData.noMerge = true;
      group.add(btn);
      doorIndicatorMats[di].push(btnMat);
    }

    const seatMat = new THREE.MeshStandardMaterial({ color: '#2b343c', roughness: 0.78 });
    const sBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.42, 8), darkTrimMat);
    sBase.position.set(-0.36, FLOOR_Y + 0.21, -6.32);
    const sPan = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.44), seatMat);
    sPan.position.set(-0.36, FLOOR_Y + 0.45, -6.33);
    const sBack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.64, 0.08), seatMat);
    sBack.position.set(-0.36, FLOOR_Y + 0.79, -6.14);
    sBack.rotation.x = -0.14;
    group.add(sBase, sPan, sBack);
  }

  // Original warm oak & copper-amber interior salon + dynamic passengers
  const salon = populateStkSalon(group, FLOOR_Y, ROOF_Y - 0.02, doorways, isPlayer, tex);
  for (const lm of salon.lampMats) salonMats.push(lm);

  const lightRig = createTramLightRig({
    headLampXs: [-0.84, 0.84],
    headLampY: 0.96,
    headLampZ: -hL - 0.04,
    tailLampXs: [-0.86, 0.86],
    tailLampY: 0.96,
    tailLampZ: hL + 0.04,
    beamColor: '#f4f8ff',
    haloColor: '#ffffff',
    salonSpillColor: '#ffda9c',
    carLength: BODY_L - 0.7,
    carHalfWidth: BODY_W * 0.5,
    isLed: true,
    hasFrontCab: true,
    hasRearEnd: true,
    isPlayer,
  });
  group.add(lightRig.root);

  // Uniform metric carbody-space UVs for upper panels, roof, and any lower-belt piece not yet mapped by applyBodyLiveryUVs
  applyCarMetricUVs(group, [
    { mats: new Set<THREE.Material>([lowerPaintMat]), tileU: livery.pattern === 'wave' ? 6.4 : 4.0, yMin: FLOOR_Y, yMax: WAIST_Y },
    { mats: new Set<THREE.Material>([upperPaintMat]), tileU: 2.6, tileV: 1.6 },
    { mats: new Set<THREE.Material>([roofMat]), tileU: 2.8, tileV: 2.8 },
  ]);

  return {
    group,
    length: BODY_L,
    width: BODY_W,
    frontBogieIdx: 0,
    rearBogieIdx: 1,
    frontBogieLocalZ: -bogieZ,
    rearBogieLocalZ: bogieZ,
    doors,
    wipers,
    controllerLever,
    speedNeedle,
    headlightMats,
    taillightMats,
    salonMats,
    doorIndicatorMats,
    salon,
    headlightCones: [],
    lightRig,
    beacons: [],
    cabEyeLocal: new THREE.Vector3(-0.32, 1.98, -6.58),
    rearPortalLocalZ: hL,
    frontPortalLocalZ: -hL,
    collector,
  };
}
