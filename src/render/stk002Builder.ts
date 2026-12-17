import * as THREE from 'three';
import type { TramLivery, TramSpec } from '../types';
import {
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
function buildStkPantograph(roofBaseY: number, zPos: number, isDirty: boolean): CollectorRig {
  const pivot = new THREE.Group();
  pivot.position.set(0, roofBaseY, zPos);

  const armMat = new THREE.MeshStandardMaterial({
    color: isDirty ? '#524940' : '#404a54',
    roughness: isDirty ? 0.84 : 0.4,
    metalness: 0.72,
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

/**
 * Builds the original fictional СТК-002 (Карнапурский трамвайный завод, 2008)
 * in either gleaming clean factory finish or heavily weathered monsoon-dirty finish,
 * with full support for custom player liveries & animated 3D crank-arm plug-slide doors!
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
  const hL = BODY_L * 0.5; // 7.8 m

  // Build procedural painted livery + optional dirt textures (registered in routeTextures for clean disposal!)
  const sideTex = buildLiverySideTexture(livery, isDirty, isDirty ? 719 : 202, 4);
  const upperTex = buildWeatheredPanelTexture(livery.secondary, isDirty, 'upper', isDirty ? 821 : 303, 4);
  const roofTex = buildWeatheredPanelTexture(livery.roof, isDirty, 'roof', isDirty ? 911 : 404, 4);
  const noseTex = buildWeatheredPanelTexture(livery.primary, isDirty, 'nose', isDirty ? 613 : 505, 4);
  routeTextures.push(sideTex, upperTex, roofTex, noseTex);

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
  const nosePaintMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: noseTex,
    roughness: isDirty ? 0.88 : 0.3,
    metalness: isDirty ? 0.08 : 0.34,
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

  // === 1. UNDERFRAME CHASSIS, LOW FLOOR & FLARED WHEEL-ARCH SKIRTS ===
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.12, 0.22, BODY_L - 0.8), skirtMat);
  chassis.position.set(0, FLOOR_Y - 0.08, 0);
  chassis.castShadow = isPlayer;
  group.add(chassis);

  // Subtle heavy matte mud-splash skirt plates along both sides (extra visible on dirty variant!)
  for (const sx of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.22, BODY_L - 1.5), skirtMat);
    skirt.position.set(sx * (HALF_W - 0.015), 0.38, 0);
    group.add(skirt);

    // Signature angular trapezoidal flared wheel-arch fender shrouds around bogies (z = ±4.55)
    for (const bz of [-4.55, 4.55]) {
      const archTop = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.14, 2.55), skirtMat);
      archTop.position.set(sx * (HALF_W + 0.015), 0.68, bz);
      group.add(archTop);
      for (const ez of [-1, 1]) {
        const bevel = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.42, 0.18), skirtMat);
        bevel.position.set(sx * (HALF_W + 0.012), 0.49, bz + ez * 1.32);
        bevel.rotation.x = ez * -0.46;
        group.add(bevel);
      }
    }
  }

  // === 2. MAIN SIDEWALLS (LEFT CONTINUOUS, RIGHT WITH 3 WIDE PLUG-SLIDE DOORWAYS) ===
  const lowerH = WAIST_Y - FLOOR_Y;
  const winH = WIN_TOP_Y - WAIST_Y;
  const upperH = ROOF_Y - WIN_TOP_Y;
  const wallLen = BODY_L - 1.8; // 13.8 m main body between raked front/rear masks

  // Left solid lower sidewall (UV mapped directly to sideTex!)
  const leftLower = new THREE.Mesh(new THREE.BoxGeometry(0.09, lowerH, wallLen), lowerPaintMat);
  leftLower.position.set(-HALF_W + 0.045, FLOOR_Y + lowerH * 0.5, 0);
  leftLower.castShadow = isPlayer;
  group.add(leftLower);

  // Left crisp raised accent waist-rail moulding
  const leftStripe = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.085, wallLen + 0.04), stripeMat);
  leftStripe.position.set(-HALF_W - 0.004, WAIST_Y - 0.09, 0);
  group.add(leftStripe);

  // Left upper cantrail frieze
  const leftUpper = new THREE.Mesh(new THREE.BoxGeometry(0.095, upperH, wallLen), upperPaintMat);
  leftUpper.position.set(-HALF_W + 0.047, WIN_TOP_Y + upperH * 0.5, 0);
  group.add(leftUpper);

  // Left continuous panoramic dark-bonded glazing strip + chamfered slim pillars
  const leftGlass = new THREE.Mesh(new THREE.BoxGeometry(0.025, winH - 0.02, wallLen - 0.16), glassMat);
  leftGlass.position.set(-HALF_W + 0.035, WAIST_Y + winH * 0.5, 0);
  group.add(leftGlass);
  const pillarZs = [-6.82, -5.1, -3.35, -1.6, 0.15, 1.9, 3.65, 5.4, 6.82];
  for (let i = 0; i < pillarZs.length; i++) {
    const pw = i === 0 || i === pillarZs.length - 1 ? 0.22 : 0.095;
    const pil = new THREE.Mesh(
      new THREE.BoxGeometry(0.075, winH, pw),
      i === 0 || i === pillarZs.length - 1 ? upperPaintMat : darkTrimMat
    );
    pil.position.set(-HALF_W + 0.055, WAIST_Y + winH * 0.5, pillarZs[i]);
    // Signature forward-angled front pillar & rear-angled rear quarter pillar!
    if (i === 0) pil.rotation.x = 0.14;
    if (i === pillarZs.length - 1) pil.rotation.x = -0.14;
    group.add(pil);
  }
  // Left window sill & header dark rubber frames
  const leftSill = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, wallLen), darkTrimMat);
  leftSill.position.set(-HALF_W + 0.02, WAIST_Y + 0.015, 0);
  const leftHead = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.055, wallLen), darkTrimMat);
  leftHead.position.set(-HALF_W + 0.02, WIN_TOP_Y - 0.015, 0);
  group.add(leftSill, leftHead);

  // Right side: 3 generous double-leaf plug-slide doorways (front, center, rear)
  const doorZs = [-4.75, 0.0, 4.75];
  const doorW = 1.42;
  const doorways = doorZs.map((z) => ({ z, w: doorW }));
  const zMin = -wallLen * 0.5;
  const zMax = wallLen * 0.5;

  // Build right-side solid wall segments strictly between doorways (preserving crisp UVs across body!)
  const segments: [number, number][] = [];
  let cursorZ = zMin;
  for (const d of doorways) {
    const a = d.z - d.w * 0.5;
    if (a - cursorZ > 0.05) segments.push([cursorZ, a]);
    cursorZ = d.z + d.w * 0.5;
  }
  if (zMax - cursorZ > 0.05) segments.push([cursorZ, zMax]);

  for (const [za, zb] of segments) {
    const sl = zb - za;
    const zm = (za + zb) * 0.5;
    const segLow = new THREE.Mesh(new THREE.BoxGeometry(0.09, lowerH, sl), lowerPaintMat);
    segLow.position.set(HALF_W - 0.045, FLOOR_Y + lowerH * 0.5, zm);
    segLow.castShadow = isPlayer;
    group.add(segLow);

    const segStripe = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.085, sl), stripeMat);
    segStripe.position.set(HALF_W + 0.004, WAIST_Y - 0.09, zm);
    group.add(segStripe);

    const segGlass = new THREE.Mesh(new THREE.BoxGeometry(0.025, winH - 0.02, Math.max(0.1, sl - 0.14)), glassMat);
    segGlass.position.set(HALF_W - 0.035, WAIST_Y + winH * 0.5, zm);
    group.add(segGlass);

    const segSill = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, sl), darkTrimMat);
    segSill.position.set(HALF_W - 0.02, WAIST_Y + 0.015, zm);
    const segHead = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.055, sl), darkTrimMat);
    segHead.position.set(HALF_W - 0.02, WIN_TOP_Y - 0.015, zm);
    group.add(segSill, segHead);

    // Intermediate mullions inside longer right-side window spans
    if (sl > 2.2) {
      const midP = new THREE.Mesh(new THREE.BoxGeometry(0.075, winH, 0.09), darkTrimMat);
      midP.position.set(HALF_W - 0.055, WAIST_Y + winH * 0.5, zm);
      group.add(midP);
    }
    // End portal jambs framing each doorway
    for (const jz of [za + 0.05, zb - 0.05]) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.09, winH + lowerH, 0.09), darkTrimMat);
      jamb.position.set(HALF_W - 0.05, FLOOR_Y + (winH + lowerH) * 0.5, jz);
      group.add(jamb);
    }
  }

  // Right continuous upper cantrail frieze + recessed external overhead sliding door track bar
  const rightUpper = new THREE.Mesh(new THREE.BoxGeometry(0.095, upperH, wallLen), upperPaintMat);
  rightUpper.position.set(HALF_W - 0.047, WIN_TOP_Y + upperH * 0.5, 0);
  const trackRail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.055, wallLen - 0.4), darkTrimMat);
  trackRail.position.set(HALF_W + 0.014, WIN_TOP_Y + 0.08, 0);
  group.add(rightUpper, trackRail);

  // === 3. THREE WIDE PLUG-SLIDE DOORS WITH VISIBLE 3D CRANK-ARM LINKAGES & STEP LIGHTS ===
  const doors: DoorLeafRig[] = [];
  const doorIndicatorMats: THREE.MeshStandardMaterial[][] = [];
  const crankMat = new THREE.MeshStandardMaterial({
    color: '#2c3238',
    roughness: 0.42,
    metalness: 0.78,
  });
  const shaftMat = new THREE.MeshStandardMaterial({
    color: '#b8c0c8',
    roughness: 0.25,
    metalness: 0.88,
  });
  const doorH = WIN_TOP_Y - FLOOR_Y - 0.04;
  const doorMidY = FLOOR_Y + doorH * 0.5 + 0.02;

  for (let di = 0; di < doorZs.length; di++) {
    const dz = doorZs[di];
    const indMat = new THREE.MeshStandardMaterial({
      color: '#242a2e',
      emissive: '#3a2e18',
      emissiveIntensity: 0.1,
      roughness: 0.3,
    });
    indMat.userData.noMerge = true;

    // Exterior horizontal LED status lamp bar centered directly above each doorway
    const indBar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.065, 0.46), indMat);
    indBar.position.set(HALF_W + 0.016, WIN_TOP_Y + 0.2, dz);
    indBar.userData.noMerge = true;
    group.add(indBar);

    // Subtle glowing amber exterior door-open request button on the right jamb
    const reqBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.025, 10), indMat);
    reqBtn.rotation.z = Math.PI * 0.5;
    reqBtn.position.set(HALF_W + 0.014, 1.32, dz - doorW * 0.5 - 0.1);
    reqBtn.userData.noMerge = true;
    group.add(reqBtn);
    doorIndicatorMats.push([indMat]);

    // Warm LED illuminated step-well threshold strip
    const stepLightMat = new THREE.MeshStandardMaterial({
      color: '#f5d996',
      emissive: '#ffcf6e',
      emissiveIntensity: 0.05,
      roughness: 0.35,
    });
    stepLightMat.userData.noMerge = true;
    const stepStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.028, doorW - 0.08), stepLightMat);
    stepStrip.position.set(HALF_W - 0.09, FLOOR_Y + 0.016, dz);
    stepStrip.userData.noMerge = true;
    group.add(stepStrip);

    // Twin vertical rotary crank shafts & upper/lower parallelogram arms tucked inside doorway jambs!
    const leafW = doorW * 0.5 - 0.02;
    for (const side of [-1, 1] as const) {
      const crankArms: THREE.Object3D[] = [];
      if (isPlayer) {
        const shaftZ = dz + side * (doorW * 0.5 - 0.09);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, doorH - 0.08, 8), shaftMat);
        shaft.position.set(HALF_W - 0.17, doorMidY, shaftZ);
        group.add(shaft);

        for (const ay of [FLOOR_Y + 0.14, WIN_TOP_Y - 0.12]) {
          const armPivot = new THREE.Group();
          armPivot.position.set(HALF_W - 0.17, ay, shaftZ);
          const armBar = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.028, 0.032), crankMat);
          armBar.position.set(0.09, 0, -side * 0.04);
          armPivot.add(armBar);
          const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.045, 8), crankMat);
          knuckle.position.set(0.17, 0, -side * 0.07);
          armPivot.add(knuckle);
          armPivot.userData.noMerge = true;
          group.add(armPivot);
          crankArms.push(armPivot);
        }
      }

      const leaf = new THREE.Group();
      const baseX = HALF_W - 0.03;
      const baseZ = dz + side * (leafW * 0.5 + 0.008);
      leaf.position.set(baseX, doorMidY, baseZ);

      // Flush dark-framed perimeter & full-height panoramic glass panel with lower painted kickplate
      const kick = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.52, leafW), lowerPaintMat);
      kick.position.set(0, -doorH * 0.5 + 0.26, 0);
      leaf.add(kick);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.065, leafW - 0.02), stripeMat);
      stripe.position.set(0.004, -doorH * 0.5 + 0.54, 0);
      leaf.add(stripe);
      const dGlass = new THREE.Mesh(new THREE.BoxGeometry(0.028, doorH - 0.68, leafW - 0.1), glassMat);
      dGlass.position.set(0.002, 0.25, 0);
      leaf.add(dGlass);
      for (const fz of [-leafW * 0.5 + 0.028, leafW * 0.5 - 0.028]) {
        const stile = new THREE.Mesh(new THREE.BoxGeometry(0.062, doorH, 0.056), darkTrimMat);
        stile.position.set(0, 0, fz);
        leaf.add(stile);
      }
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.08, leafW), darkTrimMat);
      topRail.position.set(0, doorH * 0.5 - 0.04, 0);
      leaf.add(topRail);

      // Soft black pinch-guard rubber meeting gasket with subtle amber safety edge stripe
      const gasket = new THREE.Mesh(new THREE.BoxGeometry(0.072, doorH - 0.04, 0.028), rubberMat);
      gasket.position.set(0.004, 0, -side * (leafW * 0.5 - 0.002));
      leaf.add(gasket);

      // Interior stainless grab handle on each leaf
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.58, 6), shaftMat);
      handle.position.set(-0.075, -0.02, -side * (leafW * 0.3));
      leaf.add(handle);

      group.add(leaf);
      doors.push({
        mesh: leaf,
        kind: 'slide',
        doorIndex: di,
        baseX,
        baseY: doorMidY,
        baseZ,
        slideDeltaZ: side * 0.64,
        plugOutX: 0.145,
        stagger: side === -1 ? 0 : 0.045,
        crankArms,
        stepLightMat: side === -1 ? stepLightMat : undefined,
      });
    }
  }

  // === 4. SCULPTED ANGULAR FACETED HEXAGONAL-TRAPEZOID FRONT & REAR MASKS ===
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
    emissive: '#ffd28a', // signature warm amber-white СТК-002 DRL brow blade!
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

  // Build front (-Z, dir = -1) & rear (+Z, dir = +1) original faceted masks
  const buildEndMask = (isFront: boolean) => {
    const dir = isFront ? -1 : 1;
    const zBase = dir * (wallLen * 0.5); // ±6.9 m
    const zTip = dir * (hL - 0.12); // ±7.68 m
    const mg = new THREE.Group();
    group.add(mg);

    // Lower trapezoidal bumper apron (tapered & slightly chamfered for aggressive modern stance)
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.16, 0.34, 0.72), darkTrimMat);
    bumper.position.set(0, 0.52, zBase + dir * 0.44);
    mg.add(bumper);
    const chin = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.14, 0.24), bezelMat);
    chin.position.set(0, 0.42, zTip + dir * 0.08);
    mg.add(chin);

    // Sculpted lower angled nose shield (painted primary livery + mud splatter when dirty!)
    const apron = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.22, 0.58, 0.68), nosePaintMat);
    apron.position.set(0, 0.94, zBase + dir * 0.4);
    apron.rotation.x = dir * -0.14;
    apron.castShadow = isPlayer;
    mg.add(apron);

    // Recessed hexagonal dark grille slot across the center nose + signature amber stripe bar
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.26, 0.08), darkTrimMat);
    grille.position.set(0, 0.96, zTip - dir * 0.01);
    grille.rotation.x = dir * -0.14;
    mg.add(grille);
    const noseBar = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.065, 0.06), stripeMat);
    noseBar.position.set(0, 1.18, zTip - dir * 0.04);
    mg.add(noseBar);

    // Angled corner cheek fairings giving the distinct СТК-002 faceted hexagonal silhouette!
    for (const sx of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.92, 0.72), nosePaintMat);
      cheek.position.set(sx * (HALF_W - 0.15), 0.84, zBase + dir * 0.34);
      cheek.rotation.y = sx * dir * 0.24;
      mg.add(cheek);

      const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.22, winH + 0.12, 0.52), upperPaintMat);
      aPillar.position.set(sx * (HALF_W - 0.18), WAIST_Y + winH * 0.5 + 0.04, zBase + dir * 0.28);
      aPillar.rotation.x = dir * 0.19;
      aPillar.rotation.y = sx * dir * 0.2;
      mg.add(aPillar);

      // Slim dark exterior wing mirror (front only)
      if (isFront) {
        const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.032, 0.032), darkTrimMat);
        stalk.position.set(sx * (HALF_W + 0.08), 2.15, zBase - 0.28);
        const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.16), darkTrimMat);
        mirror.position.set(sx * (HALF_W + 0.2), 2.0, zBase - 0.34);
        mg.add(stalk, mirror);
      }
    }

    // Raked panoramic trapezoidal windshield / rear glass
    const ws = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.54, winH + 0.1, 0.03), glassMat);
    ws.position.set(0, WAIST_Y + winH * 0.5 + 0.04, zBase + dir * 0.52);
    ws.rotation.x = dir * 0.19;
    mg.add(ws);

    // Dirty variant: translucent mud-dusted windshield film with TWO crisp clean wiped wiper arcs!
    if (isDirty) {
      const dirtWsTex = buildDirtyWindshieldTexture(4);
      routeTextures.push(dirtWsTex);
      const dirtWsMat = new THREE.MeshBasicMaterial({
        map: dirtWsTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const dirtWs = new THREE.Mesh(new THREE.PlaneGeometry(BODY_W - 0.56, winH + 0.06), dirtWsMat);
      dirtWs.position.set(0, WAIST_Y + winH * 0.5 + 0.04, zBase + dir * 0.55);
      dirtWs.rotation.x = dir * 0.19;
      if (isFront) dirtWs.rotation.y = Math.PI;
      mg.add(dirtWs);
    }

    // Signature forward-projecting angular upper brow visor + illuminated LED route matrix header
    const brow = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.3, 0.48, 0.58), upperPaintMat);
    brow.position.set(0, WIN_TOP_Y + 0.26, zBase + dir * 0.24);
    brow.rotation.x = dir * -0.1;
    mg.add(brow);
    const visorLip = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.42, 0.08, 0.26), darkTrimMat);
    visorLip.position.set(0, WIN_TOP_Y + 0.48, zBase + dir * 0.42);
    visorLip.rotation.x = dir * 0.18;
    mg.add(visorLip);

    // Crisp LED amber destination headboard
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
    const boardMat = new THREE.MeshBasicMaterial({ map: boardTex });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(isFront ? 1.56 : 0.96, 0.28), boardMat);
    board.position.set(0, WIN_TOP_Y + 0.26, zBase + dir * 0.545);
    if (isFront) board.rotation.y = Math.PI;
    mg.add(board);

    // Front-only: hexagonal КТЗ · СТК emblem, twin stacked LED headlamp pods, fog lamps & wipers
    if (isFront) {
      const embMat = new THREE.MeshBasicMaterial({ map: tex.stkEmblem, transparent: true });
      const emb = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.28), embMat);
      emb.position.set(0, 0.97, zTip - 0.065);
      emb.rotation.y = Math.PI;
      emb.rotation.x = 0.14;
      mg.add(emb);

      // Front fleet number badge plate
      const fnTex = makeSignTexture(fleetNum, 'СТК-002', '#142028', '#eef2f4', '#e58822', 192, 84);
      routeTextures.push(fnTex);
      const fnPlate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.36, 0.15),
        new THREE.MeshBasicMaterial({ map: fnTex })
      );
      fnPlate.position.set(0, 0.63, zTip - 0.085);
      fnPlate.rotation.y = Math.PI;
      mg.add(fnPlate);

      for (const sx of [-1, 1]) {
        // Beveled dark-chrome horizontal twin headlamp pod
        const pod = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.09), bezelMat);
        pod.position.set(sx * 0.84, 0.96, zTip - 0.02);
        pod.rotation.y = sx * -0.18;
        mg.add(pod);

        // Twin round LED projector lenses per pod
        for (const ox of [-0.095, 0.095]) {
          const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.04, 12), mainHlMat);
          lens.rotation.x = Math.PI * 0.5;
          lens.position.set(sx * 0.84 + ox, 0.94, zTip - 0.065);
          mg.add(lens);
        }
        // Sharp upper warm amber-white DRL blade
        const drl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.032, 0.04), drlMat);
        drl.position.set(sx * 0.84, 1.07, zTip - 0.06);
        drl.rotation.y = sx * -0.18;
        mg.add(drl);

        // Lower trapezoidal bumper fog lamp
        const fog = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.075, 0.04), mainHlMat);
        fog.position.set(sx * 0.9, 0.52, zTip - 0.03);
        mg.add(fog);

        // Twin windscreen wipers mounted on bottom sill
        const wp = new THREE.Group();
        wp.position.set(sx * 0.42, WAIST_Y + 0.06, zBase - 0.42);
        const wArm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.62, 0.02), darkTrimMat);
        wArm.position.set(0, 0.31, -0.04);
        wArm.rotation.x = -0.19;
        wp.add(wArm);
        const wBlade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.52, 0.016), rubberMat);
        wBlade.position.set(0, 0.56, -0.085);
        wBlade.rotation.x = -0.19;
        wp.add(wBlade);
        mg.add(wp);
        wipers.push(wp);
      }

      // Tiny recessed tow coupler flap
      const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.18), bezelMat);
      coupler.position.set(0, 0.34, zTip - 0.04);
      mg.add(coupler);
    } else {
      // Rear: twin vertical-C LED tail clusters + crisp third center brake strip
      for (const sx of [-1, 1]) {
        const hous = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, 0.08), bezelMat);
        hous.position.set(sx * 0.88, 0.98, zTip + 0.01);
        mg.add(hous);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, 0.04), tailMat);
        bar.position.set(sx * 0.88, 0.98, zTip + 0.055);
        mg.add(bar);
      }
      const chmsl = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.055, 0.04), tailMat);
      chmsl.position.set(0, WIN_TOP_Y + 0.06, zBase + 0.55);
      mg.add(chmsl);
    }
  };
  buildEndMask(true);
  buildEndMask(false);

  // Side fleet number plates near front & rear on both sides
  const sideFnTex = makeSignTexture(fleetNum, 'КТЗ', livery.primary, '#f4f6f7', livery.stripe, 160, 76);
  routeTextures.push(sideFnTex);
  const sideFnMat = new THREE.MeshBasicMaterial({ map: sideFnTex });
  for (const sx of [-1, 1]) {
    for (const sz of [-6.05, 6.05]) {
      const sp = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.2), sideFnMat);
      sp.position.set(sx * (HALF_W + 0.012), 0.92, sz);
      sp.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      group.add(sp);
    }
  }

  // === 5. STEPPED V-RIBBED ROOF, HVAC CASSETTE, RESISTOR FINS & PANTOGRAPH ===
  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(BODY_W - 0.16, 0.12, wallLen + 0.45), roofMat);
  roofSlab.position.set(0, ROOF_Y + 0.02, 0);
  roofSlab.castShadow = isPlayer;
  group.add(roofSlab);

  // Full-length sculpted chamfered roof equipment shrouds flanking central HVAC & brake resistors
  for (const sx of [-1, 1]) {
    const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, wallLen - 0.8), upperPaintMat);
    shroud.position.set(sx * (HALF_W - 0.22), ROOF_Y + 0.22, 0);
    shroud.rotation.z = sx * 0.22;
    group.add(shroud);
  }
  // HVAC climate cassette (center-rear) & braking resistor louver block (rear)
  const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.3, 2.85), roofMat);
  hvac.position.set(0, ROOF_Y + 0.22, 0.9);
  const resBox = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.26, 2.15), darkTrimMat);
  resBox.position.set(0, ROOF_Y + 0.2, 4.15);
  const invBox = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.24, 1.55), roofMat);
  invBox.position.set(0, ROOF_Y + 0.19, -1.65);
  group.add(hvac, resBox, invBox);

  // Single-arm half-pantograph mounted over front-mid bay
  const collector = buildStkPantograph(ROOF_Y + 0.08, -3.55, isDirty);
  group.add(collector.pivot);

  // === 6. ORIGINAL 3D WRAP-AROUND COCKPIT & WARM OAK SALON ===
  let controllerLever: THREE.Object3D | undefined;
  let speedNeedle: THREE.Object3D | undefined;
  const salonMats: THREE.MeshStandardMaterial[] = [];

  if (isPlayer) {
    const dashMat = new THREE.MeshStandardMaterial({ color: '#1e252b', roughness: 0.62 });
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.44, 0.62), dashMat);
    dash.position.set(0, FLOOR_Y + 0.62, -6.58);
    group.add(dash);

    // Angled hybrid amber/teal telemetry display panel (stkDisplay!)
    const dispMat = new THREE.MeshStandardMaterial({
      map: tex.stkDisplay,
      emissiveMap: tex.stkDisplay,
      emissive: '#ffffff',
      emissiveIntensity: 0.72,
      roughness: 0.25,
    });
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.24), dispMat);
    disp.position.set(0, FLOOR_Y + 0.92, -6.42);
    disp.rotation.x = -0.45;
    group.add(disp);
    salonMats.push(dispMat);

    // Animated physical amber speedometer needle over the central gauge
    const needlePivot = new THREE.Group();
    needlePivot.position.set(0, FLOOR_Y + 0.89, -6.4);
    needlePivot.rotation.x = -0.45;
    const needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.075, 0.008),
      new THREE.MeshBasicMaterial({ color: '#ff5226' })
    );
    needle.position.y = 0.032;
    needlePivot.add(needle);
    group.add(needlePivot);
    speedNeedle = needlePivot;

    // Left-hand ergonomic traction/brake joystick controller
    const leverPivot = new THREE.Group();
    leverPivot.position.set(-0.56, FLOOR_Y + 0.86, -6.34);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.22, 8), bezelMat);
    stick.position.y = 0.11;
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.12, 8), stripeMat);
    knob.rotation.z = Math.PI * 0.5;
    knob.position.y = 0.22;
    leverPivot.add(stick, knob);
    group.add(leverPivot);
    controllerLever = leverPivot;

    // 3 illuminated cab door-control indicator buttons on the right console
    for (let di = 0; di < doorZs.length; di++) {
      const btnMat = new THREE.MeshStandardMaterial({
        color: '#22282d',
        emissive: '#3a2e18',
        emissiveIntensity: 0.15,
      });
      btnMat.userData.noMerge = true;
      const btn = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.06), btnMat);
      btn.position.set(0.46 + di * 0.09, FLOOR_Y + 0.86, -6.32);
      btn.userData.noMerge = true;
      group.add(btn);
      doorIndicatorMats[di].push(btnMat);
    }

    // Driver ergonomic high-back seat
    const seatMat = new THREE.MeshStandardMaterial({ color: '#2b343c', roughness: 0.78 });
    const sBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.42, 8), darkTrimMat);
    sBase.position.set(0, FLOOR_Y + 0.21, -5.85);
    const sPan = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.09, 0.46), seatMat);
    sPan.position.set(0, FLOOR_Y + 0.45, -5.86);
    const sBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.66, 0.08), seatMat);
    sBack.position.set(0, FLOOR_Y + 0.8, -5.66);
    sBack.rotation.x = -0.14;
    group.add(sBase, sPan, sBack);
  }

  // Original warm oak & copper-amber interior salon + dynamic passengers
  const salon = populateStkSalon(group, FLOOR_Y, ROOF_Y - 0.12, doorways, isPlayer, tex);
  for (const lm of salon.lampMats) salonMats.push(lm);

  // Reworked directional LED headlight cones, pools, halos & salon spill rig
  const lightRig = createTramLightRig({
    headLampXs: [-0.84, 0.84],
    headLampY: 0.96,
    headLampZ: -hL - 0.06,
    tailLampXs: [-0.88, 0.88],
    tailLampY: 0.98,
    tailLampZ: hL + 0.06,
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

  return {
    group,
    length: BODY_L,
    width: BODY_W,
    frontBogieIdx: 0,
    rearBogieIdx: 1,
    frontBogieLocalZ: -4.55,
    rearBogieLocalZ: 4.55,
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
    cabEyeLocal: new THREE.Vector3(0, 1.98, -6.12),
    rearPortalLocalZ: hL,
    frontPortalLocalZ: -hL,
    collector,
  };
}
