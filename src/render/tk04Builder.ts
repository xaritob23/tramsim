import * as THREE from 'three';
import type { TramLivery, TramSpec } from '../types';
import {
  applyBodyLiveryUVs,
  applyCarMetricUVs,
  buildLiverySideTexture,
  buildWeatheredPanelTexture,
  getDefaultLivery,
} from '../sim/livery';
import { makeSignTexture, TextureLibrary } from './textures';
import { populateTk04Salon } from './tramSalon';
import { createTramLightRig } from './tramLights';
import { buildStkPantograph, makeHexPrismGeo, type V3 } from './stk002Builder';
import type { CarRig, DoorLeafRig } from './tramBuilder';

const BODY_L = 14.6;
const BODY_W = 2.48;
const HALF_W = BODY_W * 0.5; // 1.24 m
const END_Z = 6.72; // straight side walls span z ∈ [-6.72, +6.72]; sculpted fiberglass masks span |z| ∈ [6.72, 7.30]
const SKIRT_BOT_Y = 0.48;
const ARCH_TOP_Y = 0.70;
const FLOOR_Y = 0.78;
const WAIST_Y = 1.56;
const WIN_TOP_Y = 2.66;
const ROOF_Y = 3.04;
const ROOF_CROWN_Y = 3.16;

/** Connects two 3D points with a slender circular strut (used for A-pillar mirror brackets) */
function addBracketStrut(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.Material
): void {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.001) return;
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), mat);
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(mesh);
}

/** Procedural amber dot-matrix LED destination display (ЭМУ) iconic to 2000s trams */
function makeLedDisplayTexture(
  routeNum: string,
  routeLabel: string,
  w: number,
  h: number,
  numberOnly = false
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#090b0d';
  ctx.fillRect(0, 0, w, h);

  // Subtle unlit LED matrix grid
  ctx.fillStyle = 'rgba(255, 162, 30, 0.06)';
  for (let y = 4; y < h; y += 6) {
    for (let x = 4; x < w; x += 6) {
      ctx.fillRect(x, y, 3, 3);
    }
  }

  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#ff7b00';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#ffb326';

  if (numberOnly) {
    ctx.textAlign = 'center';
    ctx.font = `900 ${Math.round(h * 0.7)}px "Arial Black", sans-serif`;
    ctx.fillText(routeNum, w * 0.5, h * 0.54);
  } else {
    const numW = Math.round(h * 1.18);
    ctx.textAlign = 'center';
    ctx.font = `900 ${Math.round(h * 0.66)}px "Arial Black", sans-serif`;
    ctx.fillText(routeNum, numW * 0.54, h * 0.54);

    // Thin amber divider bar
    ctx.fillStyle = 'rgba(255, 179, 38, 0.45)';
    ctx.fillRect(numW + 4, 14, 3, h - 28);

    ctx.fillStyle = '#ffbc38';
    ctx.textAlign = 'left';
    const label = routeLabel.toUpperCase();
    const fontSize = label.length > 22 ? Math.round(h * 0.28) : Math.round(h * 0.34);
    ctx.font = `700 ${fontSize}px sans-serif`;
    ctx.fillText(label.slice(0, 30), numW + 18, h * 0.54, w - numW - 30);
  }

  // Scanline overlay to sharpen pixel-matrix illusion
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
  for (let y = 0; y < h; y += 4) {
    ctx.fillRect(0, y, w, 1.4);
  }

  // Dark outer housing border
  ctx.strokeStyle = '#1b2026';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Crisp stencil-style fleet number badge painted onto mask/sides (no harsh box borders) */
function makeFleetStencilTexture(
  fleetNum: string,
  fg: string,
  bg: string,
  w = 192,
  h = 72
): THREE.CanvasTexture {
  return makeSignTexture(fleetNum, '', bg, fg, 'rgba(0,0,0,0)', w, h);
}

/**
 * Builds the early-2000s ТК-04 «Импульс» (КТЗ, 2002) — inspired by 71-619 (КТМ-19) & ЛМ-99:
 * - High-floor 4-axle 14.6 m carbody with 4 plug-slide doors (1-2-2-1) strictly clear of bogies (z = ±4.20 m)
 * - Sculpted 4-segment rounded fiberglass front & rear masks (shared-vertex watertight prisms, zero gaps)
 * - Twin round halogen block headlights, fog lamps, amber dot-matrix LED displays (front/side/rear)
 * - Flush tinted panoramic windows with horizontal sliding hopper vents & black glued mullions
 * - Roof fairings housing resistor/TISU boxes, cab AC pod & crimson single-arm half-pantograph
 * - Two-point side mirrors firmly mounted on the front A-pillars
 * - Full 2000s 3D cab & 2+1 blue-seat / yellow-handrail salon with step-well cutouts & twin lights
 */
export function buildTk04(
  spec: TramSpec,
  routeNum: string,
  routeLabel: string,
  isPlayer: boolean,
  tex: TextureLibrary,
  routeTextures: THREE.Texture[],
  customLivery?: TramLivery
): CarRig {
  const livery: TramLivery = customLivery
    ? { ...getDefaultLivery(spec), ...customLivery }
    : getDefaultLivery(spec);
  const fleetNum = (livery.fleetNumber || spec.fleetNumbers[0] || '402').trim();

  const group = new THREE.Group();
  const hL = BODY_L * 0.5; // 7.30 m
  const bogieZ = 4.2; // matches getBogieOffsets('tk04') = [3.1, 11.5] (7.3 ± 4.2)
  const archHalfL = 1.24; // wheel-arch cutout |z| ∈ [2.96, 5.44]

  const mapLowerUV = (mesh: THREE.Mesh, ox?: number, oy?: number, oz?: number) => {
    applyBodyLiveryUVs(mesh, {
      yMin: SKIRT_BOT_Y,
      yMax: WAIST_Y,
      carLength: BODY_L,
      carWidth: BODY_W,
      pattern: livery.pattern,
      offsetX: ox,
      offsetY: oy,
      offsetZ: oz,
    });
  };

  // Procedural livery textures (disposed via routeTextures)
  const sideTex = buildLiverySideTexture(livery, false, 404, 4);
  const upperTex = buildWeatheredPanelTexture(livery.secondary, false, 'upper', 504, 4);
  const roofTex = buildWeatheredPanelTexture(livery.roof, false, 'roof', 604, 4);
  routeTextures.push(sideTex, upperTex, roofTex);

  const lowerPaintMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: sideTex,
    roughness: 0.32,
    metalness: 0.28,
  });
  const upperPaintMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: upperTex,
    roughness: 0.34,
    metalness: 0.22,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: livery.stripe,
    roughness: 0.34,
    metalness: 0.2,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: roofTex,
    roughness: 0.54,
    metalness: 0.24,
  });
  const bumperMat = new THREE.MeshStandardMaterial({
    color: '#22272d',
    roughness: 0.68,
    metalness: 0.16,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: '#171c22',
    roughness: 0.56,
    metalness: 0.32,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#111417',
    roughness: 0.9,
    metalness: 0.05,
  });
  const aluMat = new THREE.MeshStandardMaterial({
    color: '#b4bcc4',
    roughness: 0.34,
    metalness: 0.72,
  });
  const chassisMat = new THREE.MeshStandardMaterial({
    color: '#1e2226',
    roughness: 0.84,
    metalness: 0.42,
  });
  const stepMat = new THREE.MeshStandardMaterial({
    color: '#343a40',
    roughness: 0.88,
    metalness: 0.18,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#243c44',
    transparent: true,
    opacity: 0.46,
    roughness: 0.08,
    metalness: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // 4 classic 2000s 1-2-2-1 doorways — ALL strictly clear of bogies (|z| ∈ [3.08, 5.32])!
  const doorways: { z: number; w: number; single: boolean; slideDir?: -1 | 1 }[] = [
    { z: -6.10, w: 0.84, single: true, slideDir: 1 },  // [-6.52, -5.68], 0.36 m ahead of front bogie
    { z: -1.52, w: 1.24, single: false },              // [-2.14, -0.90], 0.94 m behind front bogie
    { z: 1.52, w: 1.24, single: false },               // [+0.90, +2.14], 0.94 m ahead of rear bogie
    { z: 6.10, w: 0.84, single: true, slideDir: -1 },  // [+5.68, +6.52], 0.36 m behind rear bogie
  ];

  // === 1. UNDERFRAME CHASSIS & ROOF DECK ===
  // Main floor slab stops at x = +0.76 so the 4 right-side 2-step stairwells drop cleanly down to y = 0.36
  const deckMain = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.11, END_Z * 2), chassisMat);
  deckMain.position.set(-0.23, FLOOR_Y - 0.045, 0);
  deckMain.castShadow = true;
  group.add(deckMain);

  // Underfloor TISU / battery / compressor cabinets suspended cleanly between the two bogies
  for (const [bx, bw, bz, bl] of [
    [-0.58, 0.92, -1.6, 1.8],
    [-0.58, 0.86, 1.2, 2.2],
    [0.42, 0.68, 0.0, 1.65],
    [0.0, 0.72, -0.45, 1.15],
  ] as [number, number, number, number][]) {
    const cabBox = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.28, bl), chassisMat);
    cabBox.position.set(bx, 0.56, bz);
    group.add(cabBox);
  }
  // Twin steel air brake reservoirs beneath left belly
  for (const rz of [-2.45, 2.45]) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.95, 8), darkTrimMat);
    tank.rotation.z = Math.PI * 0.5;
    tank.position.set(-0.25, 0.56, rz);
    group.add(tank);
  }

  // Right-side floor slab strips strictly between doorways (plus side-step wells inside each doorway)
  const sortedDoors = [...doorways].sort((a, b) => a.z - b.z);
  let curDeckZ = -END_Z;
  const addRightDeckSeg = (za: number, zb: number) => {
    const segL = zb - za;
    if (segL < 0.03) return;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, segL), chassisMat);
    strip.position.set(0.99, FLOOR_Y - 0.045, (za + zb) * 0.5);
    group.add(strip);
  };
  for (const dw of sortedDoors) {
    addRightDeckSeg(curDeckZ, dw.z - dw.w * 0.5);
    curDeckZ = dw.z + dw.w * 0.5;
  }
  addRightDeckSeg(curDeckZ, END_Z);

  // Subtle crowned roof slab joining seamlessly to top of side friezes & sculpted end masks
  const roofFlat = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.08, END_Z * 2), roofMat);
  roofFlat.position.set(0, ROOF_Y + 0.02, 0);
  roofFlat.castShadow = true;
  group.add(roofFlat);
  const roofCrown = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.11, END_Z * 2), roofMat);
  roofCrown.position.set(0, ROOF_CROWN_Y - 0.045, 0);
  group.add(roofCrown);
  // Sloped longitudinal roof cant-rails bridging x = ±1.18 (y = 3.04) to x = ±0.92 (y = 3.16)
  for (const sx of [-1, 1]) {
    const cantGeo = makeHexPrismGeo(
      [
        [sx * 1.12, ROOF_Y, -END_Z],
        [sx * 0.92, ROOF_CROWN_Y, -END_Z],
        [sx * 0.92, ROOF_CROWN_Y, END_Z],
        [sx * 1.12, ROOF_Y, END_Z],
      ],
      [
        [sx * 1.06, ROOF_Y - 0.02, -END_Z],
        [sx * 0.90, ROOF_CROWN_Y - 0.05, -END_Z],
        [sx * 0.90, ROOF_CROWN_Y - 0.05, END_Z],
        [sx * 1.06, ROOF_Y - 0.02, END_Z],
      ]
    );
    group.add(new THREE.Mesh(cantGeo, upperPaintMat));
  }

  // === 2. SIDE WALLS (LEFT SOLID, RIGHT WITH 4 DOORWAY CUTOUTS) ===
  const wallT = 0.078;
  const addLowerSideSpan = (side: -1 | 1, za: number, zb: number) => {
    const len = zb - za;
    if (len < 0.02) return;
    // Split around the two bogie wheel-arch cutouts |z| ∈ [2.96, 5.44]
    const cuts = [za, zb];
    for (const bz of [-bogieZ, bogieZ]) {
      const a0 = bz - archHalfL;
      const a1 = bz + archHalfL;
      if (a0 > za + 0.01 && a0 < zb - 0.01) cuts.push(a0);
      if (a1 > za + 0.01 && a1 < zb - 0.01) cuts.push(a1);
    }
    cuts.sort((a, b) => a - b);

    const xOut = side * (HALF_W - wallT * 0.5);
    for (let i = 0; i < cuts.length - 1; i++) {
      const s0 = cuts[i];
      const s1 = cuts[i + 1];
      const sl = s1 - s0;
      if (sl < 0.015) continue;
      const midZ = (s0 + s1) * 0.5;
      const overArch = Math.abs(Math.abs(midZ) - bogieZ) < archHalfL - 0.005;
      const botY = overArch ? ARCH_TOP_Y : SKIRT_BOT_Y;
      const h = WAIST_Y - botY;

      const panel = new THREE.Mesh(new THREE.BoxGeometry(wallT, h, sl), lowerPaintMat);
      panel.position.set(xOut, botY + h * 0.5, midZ);
      panel.castShadow = true;
      mapLowerUV(panel, xOut, botY + h * 0.5, midZ);
      group.add(panel);

      // Dark lower bumper-skirt trim band (y ∈ [0.48, 0.70]) between arches, or dark rubber arch lip above bogies
      if (!overArch) {
        const skirt = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.014, 0.21, sl), bumperMat);
        skirt.position.set(side * (HALF_W - wallT * 0.5 + 0.005), SKIRT_BOT_Y + 0.105, midZ);
        group.add(skirt);
        const lowTrim = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.032, sl), rubberMat);
        lowTrim.position.set(side * (HALF_W + 0.005), 0.71, midZ);
        group.add(lowTrim);
      } else {
        const archLip = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.02, 0.055, sl + 0.02), rubberMat);
        archLip.position.set(side * (HALF_W - wallT * 0.5 + 0.006), ARCH_TOP_Y + 0.025, midZ);
        group.add(archLip);
      }

      // Contrast livery accent stripe + crisp black rubber waist molding
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.068, sl), stripeMat);
      stripe.position.set(side * (HALF_W + 0.005), 1.45, midZ);
      group.add(stripe);
      const waistRub = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.044, sl), rubberMat);
      waistRub.position.set(side * (HALF_W + 0.008), WAIST_Y - 0.005, midZ);
      group.add(waistRub);
    }
  };

  /** Slightly tapered glued-glass window bay with black mullions & 2000s horizontal sliding hopper vent bar */
  const addWindowSpan = (side: -1 | 1, za: number, zb: number, includeVents = true) => {
    const len = zb - za;
    if (len < 0.05) return;
    const midZ = (za + zb) * 0.5;
    const xBot = side * HALF_W;
    const xTop = side * 1.18;
    const xMid = (xBot + xTop) * 0.5;
    const winH = WIN_TOP_Y - WAIST_Y;
    const tilt = Math.atan2(xTop - xBot, winH); // gentle inward tumblehome matching mask profile!

    // Continuous dark glued-glass band
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.026, winH + 0.04, len - 0.02), glassMat);
    pane.position.set(xMid - side * 0.018, (WAIST_Y + WIN_TOP_Y) * 0.5, midZ);
    pane.rotation.z = -tilt;
    group.add(pane);

    // Top & bottom black silkscreen window sills
    const botSill = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.052, len), darkTrimMat);
    botSill.position.set(xBot - side * 0.024, WAIST_Y + 0.022, midZ);
    const topSill = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.056, len), darkTrimMat);
    topSill.position.set(xTop - side * 0.024, WIN_TOP_Y - 0.024, midZ);
    group.add(botSill, topSill);

    // Vertical black pillars every ~1.48 m (plus end caps)
    const bays = Math.max(1, Math.round(len / 1.48));
    const step = len / bays;
    for (let i = 0; i <= bays; i++) {
      const pz = za + i * step;
      const pw = i === 0 || i === bays ? 0.085 : 0.072;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.066, winH + 0.04, pw), darkTrimMat);
      pillar.position.set(xMid - side * 0.026, (WAIST_Y + WIN_TOP_Y) * 0.5, pz);
      pillar.rotation.z = -tilt;
      group.add(pillar);
    }

    // Iconic 2000s horizontal sliding/hopper transoms at y = 2.34 (alternating small central vent latch)
    if (includeVents) {
      const vt = (2.34 - WAIST_Y) / winH;
      const vx = xBot + (xTop - xBot) * vt;
      for (let i = 0; i < bays; i++) {
        const bz0 = za + i * step;
        const bz1 = bz0 + step;
        const bl = step - 0.07;
        if (bl < 0.28) continue;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.032, bl), darkTrimMat);
        bar.position.set(vx - side * 0.014, 2.34, (bz0 + bz1) * 0.5);
        group.add(bar);
        // Subtle vertical split inside top hopper pane (characteristic of КТМ-19 sliding vents)
        if (bl > 0.72) {
          const split = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.29, 0.024), darkTrimMat);
          split.position.set(vx - side * 0.018, 2.49, (bz0 + bz1) * 0.5 + 0.02);
          split.rotation.z = -tilt;
          group.add(split);
        }
      }
    }
  };

  /** Continuous solid painted upper frieze (y ∈ [2.66, 3.04]) sloping gently inward from x = ±1.18 to ±1.12 */
  const addUpperFrieze = (side: -1 | 1) => {
    const fH = ROOF_Y - WIN_TOP_Y + 0.02;
    const xBot = side * 1.18;
    const xTop = side * 1.12;
    const geo = makeHexPrismGeo(
      [
        [xBot, WIN_TOP_Y - 0.01, -END_Z],
        [xBot, WIN_TOP_Y - 0.01, END_Z],
        [xTop, ROOF_Y + 0.01, END_Z],
        [xTop, ROOF_Y + 0.01, -END_Z],
      ],
      [
        [xBot - side * 0.07, WIN_TOP_Y - 0.01, -END_Z],
        [xBot - side * 0.07, WIN_TOP_Y - 0.01, END_Z],
        [xTop - side * 0.07, ROOF_Y + 0.01, END_Z],
        [xTop - side * 0.07, ROOF_Y + 0.01, -END_Z],
      ]
    );
    const mesh = new THREE.Mesh(geo, upperPaintMat);
    mesh.castShadow = true;
    group.add(mesh);

    // Subtle rain gutter drip-rail along the top edge of the frieze
    const gutter = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.026, END_Z * 2), darkTrimMat);
    gutter.position.set(xTop + side * 0.008, ROOF_Y - 0.015, 0);
    group.add(gutter);
    void fH;
  };

  // Left side (-X): uninterrupted lower wall + full 2000s panoramic glued glass
  addLowerSideSpan(-1, -END_Z, END_Z);
  addWindowSpan(-1, -END_Z + 0.14, END_Z - 0.14, true);
  // Solid front & rear painted corner jambs (left)
  for (const jz of [-END_Z + 0.07, END_Z - 0.07]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.08, WIN_TOP_Y - WAIST_Y + 0.04, 0.14), darkTrimMat);
    jamb.position.set(-1.19, (WAIST_Y + WIN_TOP_Y) * 0.5, jz);
    group.add(jamb);
  }
  addUpperFrieze(-1);

  // Right side (+X): split around the 4 doorways (1-2-2-1)
  let curRZ = -END_Z;
  for (const dw of sortedDoors) {
    const d0 = dw.z - dw.w * 0.5;
    const d1 = dw.z + dw.w * 0.5;
    addLowerSideSpan(1, curRZ, d0);
    if (d0 - curRZ > 0.42) {
      addWindowSpan(1, curRZ + 0.04, d0 - 0.04, true);
    } else {
      // Narrow solid dark corner pillar right ahead of door 0 / behind door 3
      const pw = Math.max(0.04, d0 - curRZ);
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.08, WIN_TOP_Y - WAIST_Y + 0.04, pw), darkTrimMat);
      jamb.position.set(1.19, (WAIST_Y + WIN_TOP_Y) * 0.5, (curRZ + d0) * 0.5);
      group.add(jamb);
    }
    curRZ = d1;
  }
  addLowerSideSpan(1, curRZ, END_Z);
  {
    const pw = Math.max(0.04, END_Z - curRZ);
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.08, WIN_TOP_Y - WAIST_Y + 0.04, pw), darkTrimMat);
    jamb.position.set(1.19, (WAIST_Y + WIN_TOP_Y) * 0.5, (curRZ + END_Z) * 0.5);
    group.add(jamb);
  }
  addUpperFrieze(1);

  // Exterior brushed-aluminium plug-door guide rail running above all 4 right-side doorways
  const guideRail = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.068, END_Z * 2 - 0.16), darkTrimMat);
  guideRail.position.set(1.22, WIN_TOP_Y + 0.055, 0);
  group.add(guideRail);

  // Small amber side LED route-number sign mounted inside the window behind door 0 (z = -3.85)
  const sideLedTex = makeLedDisplayTexture(routeNum, routeLabel, 384, 72, false);
  routeTextures.push(sideLedTex);
  const sideLedMat = new THREE.MeshBasicMaterial({ map: sideLedTex });
  const sideLed = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.18), sideLedMat);
  sideLed.rotation.y = Math.PI * 0.5;
  sideLed.position.set(1.198, 2.48, -3.90);
  sideLed.userData.noMerge = true;
  sideLed.userData.destRender = (label: string) => makeLedDisplayTexture(routeNum, label, 384, 72, false);
  group.add(sideLed);

  // Side amber repeater turn-signal lamps & dynamic fleet numbers on both flanks
  const amberLampMat = new THREE.MeshStandardMaterial({
    color: '#ff9618',
    emissive: '#ff7a00',
    emissiveIntensity: 0.35,
    roughness: 0.25,
  });
  const sideFleetTex = makeFleetStencilTexture(fleetNum, '#f5f7fa', '#16202a', 176, 68);
  routeTextures.push(sideFleetTex);
  const sideFleetMat = new THREE.MeshBasicMaterial({ map: sideFleetTex });
  for (const sx of [-1, 1]) {
    for (const lz of [-6.58, 0.0, 6.58]) {
      const rep = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.055, 0.14), amberLampMat);
      rep.position.set(sx * (HALF_W + 0.008), 1.10, lz);
      group.add(rep);
    }
    const fz = sx === -1 ? -6.05 : -4.95;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.16), sideFleetMat);
    plate.rotation.y = sx * Math.PI * 0.5;
    plate.position.set(sx * (HALF_W + 0.014), 1.24, fz);
    group.add(plate);
  }

  // === 3. FOUR FLUSH PLUG-SLIDE DOORS (1-2-2-1) WITH 2-STEP STAIRWELLS & CRANK ARMS ===
  const doors: DoorLeafRig[] = [];
  const doorIndicatorMats: THREE.MeshStandardMaterial[][] = [];
  const crankMat = new THREE.MeshStandardMaterial({ color: '#2b3138', roughness: 0.44, metalness: 0.76 });
  const shaftMat = new THREE.MeshStandardMaterial({ color: '#bec6ce', roughness: 0.26, metalness: 0.86 });
  const yellowRailMat = new THREE.MeshStandardMaterial({ color: '#e5b31a', roughness: 0.36 });

  const doorBotY = 0.34;
  const doorTopY = WIN_TOP_Y + 0.01;
  const doorH = doorTopY - doorBotY; // 2.33 m tall 2000s plug doors covering the 2-step well!
  const doorMidY = (doorBotY + doorTopY) * 0.5;
  const kickH = WAIST_Y - doorBotY; // aligns cleanly with body waist line!

  for (let di = 0; di < doorways.length; di++) {
    const dw = doorways[di];
    const dz = dw.z;
    const doorW = dw.w;

    // 2-step stairwell recess inside high-floor chassis (x ∈ [0.76, 1.20], y = 0.36 & 0.57)
    const step1 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, doorW + 0.02), stepMat);
    step1.position.set(0.99, 0.35, dz);
    const riser1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.21, doorW + 0.02), chassisMat);
    riser1.position.set(0.98, 0.465, dz);
    const step2 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, doorW + 0.02), stepMat);
    step2.position.set(0.87, 0.56, dz);
    const riser2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, doorW + 0.02), chassisMat);
    riser2.position.set(0.76, 0.67, dz);
    group.add(step1, riser1, step2, riser2);

    // Side cheeks closing stairwell box against the bogie/underfloor void
    for (const sgn of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.44, 0.04), chassisMat);
      cheek.position.set(0.99, 0.56, dz + sgn * (doorW * 0.5));
      group.add(cheek);
    }

    // Yellow high-vis step-edge nose strip (glows brightly when door opens)
    const stepLightMat = new THREE.MeshStandardMaterial({
      color: '#ffd24c',
      emissive: '#ffaa1a',
      emissiveIntensity: 0.06,
      roughness: 0.28,
    });
    stepLightMat.userData.noMerge = true;
    for (const [sx, sy] of [
      [1.20, 0.375],
      [0.98, 0.585],
    ] as [number, number][]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.02, doorW - 0.06), stepLightMat);
      strip.position.set(sx, sy, dz);
      strip.userData.noMerge = true;
      group.add(strip);
    }

    // Exterior door-open/warning indicator lamp above each doorway
    const indMat = new THREE.MeshStandardMaterial({
      color: '#2c3034',
      emissive: '#000000',
      emissiveIntensity: 0,
      roughness: 0.28,
    });
    indMat.userData.noMerge = true;
    const indLens = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.055, 0.14), indMat);
    indLens.position.set(1.19, WIN_TOP_Y + 0.135, dz);
    indLens.userData.noMerge = true;
    group.add(indLens);
    doorIndicatorMats.push([indMat]);

    // Door frame rubber surround
    for (const sgn of [-1, 1]) {
      const seal = new THREE.Mesh(new THREE.BoxGeometry(0.09, doorH, 0.035), rubberMat);
      seal.position.set(HALF_W - 0.04, doorMidY, dz + sgn * (doorW * 0.5));
      group.add(seal);
    }

    const sides: (-1 | 1)[] = dw.single ? [dw.slideDir ?? 1] : [-1, 1];
    const leafW = dw.single ? doorW + 0.01 : doorW * 0.5 + 0.008;

    for (let si = 0; si < sides.length; si++) {
      const side = sides[si];
      const crankArms: THREE.Object3D[] = [];
      if (isPlayer) {
        const shaftZ = dw.single ? dz + side * (doorW * 0.44) : dz + side * (doorW * 0.46);
        const armPivot = new THREE.Group();
        armPivot.position.set(1.06, doorTopY - 0.11, shaftZ);
        const armBar = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.036, 0.036), crankMat);
        armBar.position.set(0.09, 0, -side * 0.03);
        armPivot.add(armBar);
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.08, 6), shaftMat);
        pin.position.set(0.17, 0, -side * 0.06);
        armPivot.add(pin);
        armPivot.userData.noMerge = true;
        group.add(armPivot);
        crankArms.push(armPivot);
      }

      const leaf = new THREE.Group();
      const baseX = HALF_W - 0.036;
      const baseZ = dw.single ? dz : dz + side * (doorW * 0.25);
      leaf.position.set(baseX, doorMidY, baseZ);

      // Lower painted door skirt/kickplate mapped to exact closed carbody UV coordinates
      const kick = new THREE.Mesh(new THREE.BoxGeometry(0.058, kickH, leafW), lowerPaintMat);
      kick.position.set(0, -doorH * 0.5 + kickH * 0.5, 0);
      mapLowerUV(kick, baseX, doorMidY - doorH * 0.5 + kickH * 0.5, baseZ);
      leaf.add(kick);

      // Dark bottom skirt edge on door matching body skirt band
      const dSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.34, leafW), bumperMat);
      dSkirt.position.set(0.003, -doorH * 0.5 + 0.17, 0);
      leaf.add(dSkirt);

      // Matching livery accent stripe & waist molding across door
      const dStripe = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.068, leafW - 0.008), stripeMat);
      dStripe.position.set(0.004, 1.45 - doorMidY, 0);
      leaf.add(dStripe);
      const dWaist = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.052, leafW), darkTrimMat);
      dWaist.position.set(0.002, WAIST_Y - doorMidY, 0);
      leaf.add(dWaist);

      // Tall upper tinted panoramic door window (plus signature small lower peep-window slit on 2000s doors!)
      const gTop = doorH * 0.5 - 0.075;
      const gBot = WAIST_Y - doorMidY + 0.025;
      const dGlass = new THREE.Mesh(new THREE.BoxGeometry(0.024, gTop - gBot, leafW - 0.06), glassMat);
      dGlass.position.set(0, (gTop + gBot) * 0.5, 0);
      leaf.add(dGlass);

      // Black glued door frame stiles & top rail
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.08, leafW), darkTrimMat);
      topRail.position.set(0, doorH * 0.5 - 0.04, 0);
      leaf.add(topRail);
      for (const fz of [-leafW * 0.5 + 0.028, leafW * 0.5 - 0.028]) {
        const stile = new THREE.Mesh(new THREE.BoxGeometry(0.062, doorH, 0.056), darkTrimMat);
        stile.position.set(0, 0, fz);
        leaf.add(stile);
      }
      // Thick rubber meeting gasket
      const gasket = new THREE.Mesh(new THREE.BoxGeometry(0.072, doorH, 0.03), rubberMat);
      gasket.position.set(0.004, 0, -side * (leafW * 0.5 - 0.004));
      leaf.add(gasket);

      // Bright yellow interior door handrail (matches 2000s salon!)
      const yellowHandle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.015, 0.56, 6),
        yellowRailMat
      );
      yellowHandle.position.set(-0.07, -0.05, -side * (leafW * 0.24));
      leaf.add(yellowHandle);

      group.add(leaf);
      doors.push({
        mesh: leaf,
        kind: 'slide',
        doorIndex: di,
        baseX,
        baseY: doorMidY,
        baseZ,
        slideDeltaZ: dw.single ? side * 0.82 : side * 0.60,
        plugOutX: 0.135,
        stagger: si === 0 ? 0 : 0.04,
        crankArms,
        stepLightMat: si === 0 ? stepLightMat : undefined,
      });
    }
  }

  // === 4. SCULPTED 4-SEGMENT ROUNDED FIBERGLASS FRONT & REAR MASKS (WATERTIGHT!) ===
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const taillightMats: THREE.MeshStandardMaterial[] = [];
  const wipers: THREE.Object3D[] = [];

  // Warm 2000s halogen headlight & fog-lamp materials (distinct from СТК-002 cool white LEDs)
  const mainHlMat = new THREE.MeshStandardMaterial({
    color: '#fff6de',
    emissive: '#ffebb8',
    emissiveIntensity: 0.18,
    roughness: 0.14,
  });
  const fogHlMat = new THREE.MeshStandardMaterial({
    color: '#fff0c4',
    emissive: '#ffd878',
    emissiveIntensity: 0.1,
    roughness: 0.18,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#631410',
    emissive: '#ff2616',
    emissiveIntensity: 0.22,
    roughness: 0.24,
  });
  const revLampMat = new THREE.MeshStandardMaterial({
    color: '#dce2e6',
    roughness: 0.22,
    metalness: 0.15,
  });
  const markerWhiteMat = new THREE.MeshStandardMaterial({
    color: '#fff8e8',
    emissive: '#ffe9b0',
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  const markerRedMat = new THREE.MeshStandardMaterial({
    color: '#801510',
    emissive: '#ff2214',
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  headlightMats.push(mainHlMat, fogHlMat);
  taillightMats.push(tailMat, markerRedMat);

  // Horizontal cross-section rings from bottom bumper (k=0) to roof crown (k=5)
  const rings = [
    { y: SKIRT_BOT_Y, hw: 1.24, ze: END_Z, zc: 7.10, zm: 7.24 }, // 0: bottom skirt
    { y: 0.80, hw: 1.24, ze: END_Z, zc: 7.18, zm: 7.32 },        // 1: bumper crest
    { y: WAIST_Y, hw: 1.24, ze: END_Z, zc: 7.16, zm: 7.30 },     // 2: waist / windshield base
    { y: WIN_TOP_Y, hw: 1.18, ze: END_Z, zc: 6.96, zm: 7.06 },   // 3: windshield top (swept rake!)
    { y: ROOF_Y, hw: 1.12, ze: END_Z, zc: 6.89, zm: 6.98 },      // 4: brow / LED display header
    { y: ROOF_CROWN_Y, hw: 0.92, ze: END_Z, zc: 6.79, zm: 6.84 },// 5: roof crown blend
  ];

  // Evaluates 5-point curved contour across X: [-hw, -0.78*hw, 0, +0.78*hw, +hw]
  const ringPt = (k: number, i: number, dir: -1 | 1, outOff = 0): V3 => {
    const r = rings[k];
    const xs = [-r.hw, -r.hw * 0.78, 0, r.hw * 0.78, r.hw];
    const zs = [r.ze, r.zc, r.zm, r.zc, r.ze];
    const x = xs[i] + (i === 0 ? -outOff * 0.65 : i === 4 ? outOff * 0.65 : i === 1 ? -outOff * 0.35 : i === 3 ? outOff * 0.35 : 0);
    const z = dir * (zs[i] + (i === 0 || i === 4 ? 0 : outOff));
    return [x, r.y, z];
  };

  /** Evaluates smooth outer surface Z on the 5-point mask at given (x, y) for flush lamps/signs/badges */
  const maskSurfaceZ = (x: number, y: number, dir: -1 | 1): number => {
    let k = 0;
    for (let j = 0; j < rings.length - 1; j++) {
      if (y >= rings[j].y && y <= rings[j + 1].y) {
        k = j;
        break;
      }
      if (y > rings[j + 1].y) k = j;
    }
    const r0 = rings[k];
    const r1 = rings[Math.min(rings.length - 1, k + 1)];
    const ty = r1.y === r0.y ? 0 : THREE.MathUtils.clamp((y - r0.y) / (r1.y - r0.y), 0, 1);
    const hw = THREE.MathUtils.lerp(r0.hw, r1.hw, ty);
    const ze = THREE.MathUtils.lerp(r0.ze, r1.ze, ty);
    const zc = THREE.MathUtils.lerp(r0.zc, r1.zc, ty);
    const zm = THREE.MathUtils.lerp(r0.zm, r1.zm, ty);
    const ax = Math.abs(x);
    const xc = hw * 0.78;
    let zMag: number;
    if (ax <= xc) {
      zMag = THREE.MathUtils.lerp(zm, zc, ax / Math.max(0.01, xc));
    } else {
      zMag = THREE.MathUtils.lerp(zc, ze, THREE.MathUtils.clamp((ax - xc) / Math.max(0.01, hw - xc), 0, 1));
    }
    return dir * zMag;
  };

  const buildEndMask = (dir: -1 | 1) => {
    const isFront = dir === -1;
    const mg = new THREE.Group();

    const addBand = (k0: number, k1: number, mat: THREE.Material, thick = 0.085, outOff = 0, useLiveryUV = false) => {
      for (let i = 0; i < 4; i++) {
        const f0 = ringPt(k0, i, dir, outOff);
        const f1 = ringPt(k0, i + 1, dir, outOff);
        const f2 = ringPt(k1, i + 1, dir, outOff);
        const f3 = ringPt(k1, i, dir, outOff);
        const b0 = ringPt(k0, i, dir, outOff - thick);
        const b1 = ringPt(k0, i + 1, dir, outOff - thick);
        const b2 = ringPt(k1, i + 1, dir, outOff - thick);
        const b3 = ringPt(k1, i, dir, outOff - thick);
        const mesh = new THREE.Mesh(makeHexPrismGeo([f0, f1, f2, f3], [b0, b1, b2, b3]), mat);
        mesh.castShadow = true;
        if (useLiveryUV) mapLowerUV(mesh, 0, 0, 0);
        mg.add(mesh);
      }
    };

    // Lower bumper skirt (dark graphite plastic, jutting slightly outward like a real 2000s fiberglass bumper!)
    addBand(0, 1, bumperMat, 0.14, 0.055, false);
    // Main lower painted fiberglass mask (supports custom livery patterns cleanly!)
    addBand(1, 2, lowerPaintMat, 0.095, 0.0, true);
    // Upper brow / destination-box header (painted upper secondary color)
    addBand(3, 4, upperPaintMat, 0.095, 0.0, false);
    // Rounded roof crown cap bridging seamlessly to straight roof deck
    addBand(4, 5, roofMat, 0.14, 0.0, false);

    // Flat floor & top-crown closing caps inside the curved mask so ZERO daylight leaks from underneath/above
    for (let i = 0; i < 4; i++) {
      const p0 = ringPt(0, i, dir, 0.05);
      const p1 = ringPt(0, i + 1, dir, 0.05);
      const capBot = makeHexPrismGeo(
        [p0, p1, [p1[0] * 0.94, FLOOR_Y, p1[2] - dir * 0.08], [p0[0] * 0.94, FLOOR_Y, p0[2] - dir * 0.08]],
        [[p0[0], p0[1], dir * END_Z], [p1[0], p1[1], dir * END_Z], [p1[0] * 0.94, FLOOR_Y, dir * END_Z], [p0[0] * 0.94, FLOOR_Y, dir * END_Z]]
      );
      mg.add(new THREE.Mesh(capBot, chassisMat));

      const t0 = ringPt(5, i, dir, 0);
      const t1 = ringPt(5, i + 1, dir, 0);
      const capTop = makeHexPrismGeo(
        [t0, t1, [t1[0], ROOF_Y - 0.04, t1[2]], [t0[0], ROOF_Y - 0.04, t0[2]]],
        [[t0[0], t0[1], dir * END_Z], [t1[0], t1[1], dir * END_Z], [t1[0], ROOF_Y - 0.04, dir * END_Z], [t0[0], ROOF_Y - 0.04, dir * END_Z]]
      );
      mg.add(new THREE.Mesh(capTop, roofMat));
    }

    // Wrap-around accent stripe & rubber waist molding across mask
    for (let i = 0; i < 4; i++) {
      const a = ringPt(2, i, dir, 0.012);
      const b = ringPt(2, i + 1, dir, 0.012);
      const seg = new THREE.Vector3(b[0] - a[0], 0, b[2] - a[2]);
      const sl = seg.length();
      const ang = Math.atan2(seg.z, seg.x);
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[2] + b[2]) * 0.5;
      const st = new THREE.Mesh(new THREE.BoxGeometry(sl + 0.015, 0.068, 0.022), stripeMat);
      st.position.set(mx, 1.45, mz);
      st.rotation.y = -ang;
      mg.add(st);
      const rub = new THREE.Mesh(new THREE.BoxGeometry(sl + 0.015, 0.048, 0.028), rubberMat);
      rub.position.set(mx, WAIST_Y - 0.005, mz);
      rub.rotation.y = -ang;
      mg.add(rub);
    }

    // Swept glued panoramic windshield (front) / rear window (back) + solid dark A/D-pillars on outer cheeks
    for (let i = 0; i < 4; i++) {
      const f0 = ringPt(2, i, dir, -0.005);
      const f1 = ringPt(2, i + 1, dir, -0.005);
      const f2 = ringPt(3, i + 1, dir, -0.005);
      const f3 = ringPt(3, i, dir, -0.005);
      const isOuter = i === 0 || i === 3;
      const thick = isOuter ? 0.055 : 0.026;
      const b0 = ringPt(2, i, dir, -0.005 - thick);
      const b1 = ringPt(2, i + 1, dir, -0.005 - thick);
      const b2 = ringPt(3, i + 1, dir, -0.005 - thick);
      const b3 = ringPt(3, i, dir, -0.005 - thick);
      // Outer narrow curved pillar cheek painted dark trim on rear or half-glass/pillar on front
      const mat = isOuter ? darkTrimMat : glassMat;
      mg.add(new THREE.Mesh(makeHexPrismGeo([f0, f1, f2, f3], [b0, b1, b2, b3]), mat));
    }

    // Black silkscreen top & bottom windshield border strips
    const topBord = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.09, 0.06), darkTrimMat);
    topBord.position.set(0, WIN_TOP_Y - 0.03, maskSurfaceZ(0, WIN_TOP_Y, dir) - dir * 0.02);
    mg.add(topBord);

    // Central recessed Scharfenberg coupler pocket in bumper
    const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.14, 0.22), darkTrimMat);
    coupler.position.set(0, 0.56, dir * 7.36);
    const couplerHead = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.16, 8), aluMat);
    couplerHead.rotation.x = Math.PI * 0.5;
    couplerHead.position.set(0, 0.56, dir * 7.45);
    mg.add(coupler, couplerHead);

    // Recessed amber dot-matrix LED destination display (ЭМУ) in upper brow
    const ledW = isFront ? 1.48 : 0.62;
    const ledH = 0.25;
    const ledY = 2.84;
    const ledZ = maskSurfaceZ(0, ledY, dir) + dir * 0.022;
    const ledFrame = new THREE.Mesh(new THREE.BoxGeometry(ledW + 0.14, ledH + 0.08, 0.14), darkTrimMat);
    ledFrame.position.set(0, ledY, ledZ - dir * 0.062);
    mg.add(ledFrame);
    const ledTex = makeLedDisplayTexture(
      routeNum,
      routeLabel,
      isFront ? 512 : 256,
      112,
      !isFront
    );
    routeTextures.push(ledTex);
    const ledPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(ledW, ledH),
      new THREE.MeshBasicMaterial({ map: ledTex })
    );
    ledPlane.position.set(0, ledY, ledZ + dir * 0.012);
    if (isFront) ledPlane.rotation.y = Math.PI;
    // Front LED destination board follows the next terminus (rear keeps route number only)
    ledPlane.userData.noMerge = true;
    if (isFront) {
      ledPlane.userData.destRender = (label: string) => makeLedDisplayTexture(routeNum, label, 512, 112, false);
    }
    mg.add(ledPlane);

    // Upper corner roof marker lights (white front, red rear)
    for (const sx of [-1, 1]) {
      const mx = sx * 0.94;
      const mz = maskSurfaceZ(mx, 2.94, dir) + dir * 0.02;
      const mk = new THREE.Mesh(
        new THREE.BoxGeometry(0.085, 0.055, 0.04),
        isFront ? markerWhiteMat : markerRedMat
      );
      mk.position.set(mx, 2.94, mz);
      mg.add(mk);
    }

    if (isFront) {
      // Iconic 2000s КТМ-19 / ЛМ-99 twin round halogen block headlights in black bezels + amber turn indicators
      for (const sx of [-1, 1]) {
        const bx = sx * 0.78;
        const by = 1.06;
        const bz = maskSurfaceZ(bx, by, dir);
        const yaw = sx * 0.14;
        const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.21, 0.08), darkTrimMat);
        bezel.position.set(bx, by, bz - 0.015);
        bezel.rotation.y = yaw;
        mg.add(bezel);

        // Outer main round headlight & inner high-beam round lamp
        for (const [ox, rad] of [
          [sx * 0.12, 0.072],
          [-sx * 0.07, 0.062],
        ] as [number, number][]) {
          const lx = bx + ox;
          const lz = maskSurfaceZ(lx, by, dir) - 0.038;
          const rim = new THREE.Mesh(new THREE.CylinderGeometry(rad + 0.01, rad + 0.01, 0.03, 12), aluMat);
          rim.rotation.x = Math.PI * 0.5;
          rim.rotation.z = -yaw;
          rim.position.set(lx, by, lz);
          const lens = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 0.036, 12), mainHlMat);
          lens.rotation.x = Math.PI * 0.5;
          lens.rotation.z = -yaw;
          lens.position.set(lx, by, lz - 0.008);
          mg.add(rim, lens);
        }

        // Outer amber turn signal strip integrated in headlight pod
        const tx = bx + sx * 0.235;
        const tz = maskSurfaceZ(tx, by, dir) - 0.032;
        const turn = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.15, 0.04), amberLampMat);
        turn.position.set(tx, by, tz);
        turn.rotation.y = yaw;
        mg.add(turn);

        // Round fog lamp recessed in bumper
        const fx = sx * 0.72;
        const fz = maskSurfaceZ(fx, 0.64, dir) - 0.065;
        const fog = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 10), fogHlMat);
        fog.rotation.x = Math.PI * 0.5;
        fog.position.set(fx, 0.64, fz);
        mg.add(fog);
      }

      // Central slatted 2000s front intake grille + silver КТЗ emblem bar
      const grilleZ = maskSurfaceZ(0, 1.08, dir) - 0.02;
      const grille = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.20, 0.045), darkTrimMat);
      grille.position.set(0, 1.08, grilleZ);
      mg.add(grille);
      for (const gy of [-0.05, 0, 0.05]) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.016, 0.055), aluMat);
        slat.position.set(0, 1.08 + gy, grilleZ - 0.008);
        mg.add(slat);
      }
      const badgeTex = makeSignTexture('КТЗ', 'ТК-04', '#161b20', '#e6ecf2', '#9aa6b2', 160, 72);
      routeTextures.push(badgeTex);
      const badge = new THREE.Mesh(
        new THREE.PlaneGeometry(0.24, 0.11),
        new THREE.MeshBasicMaterial({ map: badgeTex })
      );
      badge.rotation.y = Math.PI;
      badge.position.set(0, 1.32, maskSurfaceZ(0, 1.32, dir) - 0.025);
      mg.add(badge);

      // Dynamic front fleet number stencil (right side below windshield)
      const fPlateTex = makeFleetStencilTexture(fleetNum, '#f8fafc', '#18222c', 176, 68);
      routeTextures.push(fPlateTex);
      const fPlate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.36, 0.14),
        new THREE.MeshBasicMaterial({ map: fPlateTex })
      );
      fPlate.rotation.y = Math.PI + 0.08;
      fPlate.position.set(0.56, 1.34, maskSurfaceZ(0.56, 1.34, dir) - 0.032);
      mg.add(fPlate);

      // Twin bottom-mounted parallel windshield wipers (tilted along windshield rake)
      const wsRake = Math.atan2(rings[2].zm - rings[3].zm, rings[3].y - rings[2].y); // ~0.215 rad
      for (const wx of [-0.36, 0.28]) {
        const wp = new THREE.Group();
        wp.position.set(wx, WAIST_Y + 0.04, maskSurfaceZ(wx, WAIST_Y + 0.04, dir) - 0.035);
        wp.userData.noMerge = true;
        const wArm = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.56, 0.016), darkTrimMat);
        wArm.position.set(0, 0.28, 0.28 * Math.sin(wsRake));
        wArm.rotation.x = wsRake;
        const wBlade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.54, 0.018), rubberMat);
        wBlade.position.set(0, 0.56, 0.56 * Math.sin(wsRake) + 0.008);
        wBlade.rotation.x = wsRake;
        wp.add(wArm, wBlade);
        mg.add(wp);
        wipers.push(wp);
      }

      // Two-point side mirrors firmly bolted onto the slanted front A-pillars (z = -6.72, NEVER on glass!)
      const mirrorGlassMat = new THREE.MeshStandardMaterial({
        color: '#c8d6de',
        roughness: 0.06,
        metalness: 0.94,
      });
      for (const sx of [-1, 1]) {
        const isRight = sx === 1;
        // Exact A-pillar anchor points (at y = 2.02 and y = 2.52) matching side tumblehome & front mask join
        const topMount = new THREE.Vector3(sx * 1.185, 2.52, -END_Z + 0.03);
        const botMount = new THREE.Vector3(sx * 1.215, 2.04, -END_Z + 0.03);
        const armReach = isRight ? 0.34 : 0.26;
        const armFwd = isRight ? -0.34 : -0.18;
        const headX = sx * (HALF_W + armReach);
        const headZ = -END_Z + armFwd;
        const topTip = new THREE.Vector3(headX, 2.40, headZ);
        const botTip = new THREE.Vector3(headX, 2.08, headZ);

        // Bolt flange pads anchored onto the A-pillar
        for (const mp of [topMount, botMount]) {
          const pad = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.075, 0.065), darkTrimMat);
          pad.position.copy(mp);
          mg.add(pad);
        }
        addBracketStrut(mg, topMount, topTip, 0.013, darkTrimMat);
        addBracketStrut(mg, botMount, botTip, 0.013, darkTrimMat);
        addBracketStrut(mg, topTip, botTip, 0.012, darkTrimMat);

        // Classic large rounded-rectangular 2000s bus/tram mirror shell
        const housing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.38, 0.075), bumperMat);
        housing.position.set(headX, 2.24, headZ - 0.01);
        housing.rotation.y = -sx * 0.26;
        const mGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.145, 0.34), mirrorGlassMat);
        mGlass.position.set(0, 0, 0.04);
        housing.add(mGlass);
        mg.add(housing);
      }
    } else {
      // Rear vertical 3-section 2000s tail-lamp clusters (amber turn, red stop/tail, white reverse)
      for (const sx of [-1, 1]) {
        const tx = sx * 0.90;
        const tz = maskSurfaceZ(tx, 1.18, dir);
        const yaw = -sx * 0.16;
        const pod = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.44, 0.065), darkTrimMat);
        pod.position.set(tx, 1.18, tz + 0.015);
        pod.rotation.y = yaw;
        mg.add(pod);

        const sections: [number, number, THREE.Material][] = [
          [1.32, 0.11, amberLampMat],
          [1.18, 0.13, tailMat],
          [1.04, 0.10, revLampMat],
        ];
        for (const [sy, sh, smat] of sections) {
          const lens = new THREE.Mesh(new THREE.BoxGeometry(0.115, sh, 0.04), smat);
          lens.position.set(tx, sy, maskSurfaceZ(tx, sy, dir) + 0.036);
          lens.rotation.y = yaw;
          mg.add(lens);
        }

        // Red reflector strip on rear bumper
        const refl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.055, 0.03), tailMat);
        refl.position.set(sx * 0.72, 0.64, maskSurfaceZ(sx * 0.72, 0.64, dir) + 0.068);
        mg.add(refl);
      }

      // High-mounted central 3rd brake light bar above rear glass
      const hiStop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.045, 0.035), tailMat);
      hiStop.position.set(0, WIN_TOP_Y - 0.01, maskSurfaceZ(0, WIN_TOP_Y, dir) + 0.025);
      mg.add(hiStop);

      // Dynamic rear fleet number badge centered below rear window
      const rPlateTex = makeFleetStencilTexture(fleetNum, '#f8fafc', '#18222c', 208, 78);
      routeTextures.push(rPlateTex);
      const rPlate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.48, 0.18),
        new THREE.MeshBasicMaterial({ map: rPlateTex })
      );
      rPlate.position.set(0, 1.24, maskSurfaceZ(0, 1.24, dir) + 0.032);
      mg.add(rPlate);
    }

    group.add(mg);
  };

  buildEndMask(-1);
  buildEndMask(1);

  // === 5. ROOF EQUIPMENT: 2000s FAIRING SHROUDS, CAB AC, TISU/RESISTOR BOXES & SINGLE-ARM PANTOGRAPH ===
  // Characteristic long slightly-sloped roof fairings (фальшборта) along both edges of the roof
  for (const sx of [-1, 1]) {
    const fGeo = makeHexPrismGeo(
      [
        [sx * 0.94, ROOF_Y + 0.08, -6.35],
        [sx * 0.94, ROOF_Y + 0.08, 6.25],
        [sx * 0.80, 3.38, 6.00],
        [sx * 0.80, 3.38, -6.05],
      ],
      [
        [sx * 0.88, ROOF_Y + 0.08, -6.35],
        [sx * 0.88, ROOF_Y + 0.08, 6.25],
        [sx * 0.75, 3.38, 6.00],
        [sx * 0.75, 3.38, -6.05],
      ]
    );
    group.add(new THREE.Mesh(fGeo, upperPaintMat));
    // Thin livery accent ribbon running along roof fairing
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.042, 11.9), stripeMat);
    rib.position.set(sx * 0.88, 3.24, -0.05);
    group.add(rib);
  }
  // Front & rear fairing nose caps
  for (const [fz, fl] of [
    [-6.20, 0.14],
    [6.12, 0.14],
  ] as [number, number][]) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.24, fl), upperPaintMat);
    cap.position.set(0, 3.24, fz);
    group.add(cap);
  }

  // Cab air-conditioning pod right above driver cab (z = -5.60)
  const cabAc = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.24, 0.96), upperPaintMat);
  cabAc.position.set(0, ROOF_CROWN_Y + 0.11, -5.58);
  group.add(cabAc);
  for (const vx of [-0.30, 0.30]) {
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.03, 12), darkTrimMat);
    fan.position.set(vx, ROOF_CROWN_Y + 0.235, -5.58);
    group.add(fan);
  }

  // Central-rear starting/braking resistor cabinets (with dark slatted louver tops) + TISU inverter + HV box
  for (const [rz, rl, rw, rh] of [
    [-0.95, 1.85, 1.24, 0.24],
    [1.45, 2.35, 1.28, 0.26],
    [4.15, 2.15, 1.22, 0.23],
  ] as [number, number, number, number][]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(rw, rh, rl), roofMat);
    box.position.set(0, ROOF_CROWN_Y + rh * 0.5 - 0.01, rz);
    group.add(box);
    const louver = new THREE.Mesh(new THREE.BoxGeometry(rw - 0.18, 0.025, rl - 0.22), darkTrimMat);
    louver.position.set(0, ROOF_CROWN_Y + rh - 0.002, rz);
    group.add(louver);
  }
  // 2 longitudinal roof brake-resistor cooling conduits
  for (const rx of [-0.72, 0.72]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 9.6, 6), aluMat);
    pipe.rotation.x = Math.PI * 0.5;
    pipe.position.set(rx, ROOF_CROWN_Y + 0.06, 0.6);
    group.add(pipe);
  }

  // Crimson-red single-arm half-pantograph mounted over the front bay (z = -3.45, reuses exact СТК-002 IK rig!)
  const collector = buildStkPantograph(ROOF_Y + 0.10, -3.45, false, '#c43a24');
  group.add(collector.pivot);

  // === 6. 3D DRIVER CAB & 2000s SALON ===
  let controllerLever: THREE.Object3D | undefined;
  let speedNeedle: THREE.Object3D | undefined;
  const salonMats: THREE.MeshStandardMaterial[] = [];

  if (isPlayer) {
    const dashMat = new THREE.MeshStandardMaterial({ color: '#242a30', roughness: 0.64 });
    const dashTop = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.58), dashMat);
    dashTop.position.set(-0.34, FLOOR_Y + 0.78, -6.78);
    const dashBase = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.72, 0.44), dashMat);
    dashBase.position.set(-0.34, FLOOR_Y + 0.36, -6.86);
    // Angled instrument binnacle hood
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.30), darkTrimMat);
    hood.position.set(-0.32, FLOOR_Y + 0.90, -6.82);
    hood.rotation.x = 0.22;
    group.add(dashTop, dashBase, hood);

    // Classic 2000s round analog speedometer dial with orange-red needle
    const dialTex = makeSignTexture('80', 'км/ч', '#101418', '#e6eef5', '#4b5763', 128, 128);
    routeTextures.push(dialTex);
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.085, 16),
      new THREE.MeshBasicMaterial({ map: dialTex })
    );
    dial.position.set(-0.32, FLOOR_Y + 0.91, -6.66);
    dial.rotation.x = -0.32;
    group.add(dial);

    const needlePivot = new THREE.Group();
    needlePivot.position.set(-0.32, FLOOR_Y + 0.91, -6.652);
    needlePivot.rotation.x = -0.32;
    needlePivot.userData.noMerge = true;
    const needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.009, 0.068, 0.006),
      new THREE.MeshBasicMaterial({ color: '#ff4f24' })
    );
    needle.position.y = 0.03;
    needlePivot.add(needle);
    group.add(needlePivot);
    speedNeedle = needlePivot;

    // Left-hand TISU master controller console & lever
    const kvBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.44), darkTrimMat);
    kvBox.position.set(-0.92, FLOOR_Y + 0.36, -6.40);
    group.add(kvBox);
    const leverPivot = new THREE.Group();
    leverPivot.position.set(-0.92, FLOOR_Y + 0.74, -6.40);
    leverPivot.userData.noMerge = true;
    const leverRod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.24, 6), aluMat);
    leverRod.position.y = 0.12;
    const leverKnob = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), rubberMat);
    leverKnob.position.y = 0.25;
    leverPivot.add(leverRod, leverKnob);
    group.add(leverPivot);
    controllerLever = leverPivot;

    // 4 illuminated door control toggle buttons on the right side of the console (matching doorCount = 4)
    for (let di = 0; di < doorways.length; di++) {
      const btnMat = new THREE.MeshStandardMaterial({
        color: '#2e343a',
        emissive: '#000000',
        emissiveIntensity: 0,
        roughness: 0.32,
      });
      btnMat.userData.noMerge = true;
      const btn = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.028, 0.055), btnMat);
      btn.position.set(0.02 + di * 0.08, FLOOR_Y + 0.855, -6.64);
      btn.userData.noMerge = true;
      group.add(btn);
      doorIndicatorMats[di].push(btnMat);
    }

    // Driver seat
    const seatMat = new THREE.MeshStandardMaterial({ color: '#27313c', roughness: 0.82 });
    const sBase = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 0.44, 8), darkTrimMat);
    sBase.position.set(-0.32, FLOOR_Y + 0.22, -6.08);
    const sPan = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.44), seatMat);
    sPan.position.set(-0.32, FLOOR_Y + 0.47, -6.09);
    const sBack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.64, 0.08), seatMat);
    sBack.position.set(-0.32, FLOOR_Y + 0.81, -5.90);
    sBack.rotation.x = -0.14;
    group.add(sBase, sPan, sBack);
  }

  // Full 2000s high-floor interior salon (2+1 blue seats, yellow handrails, amber interior LED display, passengers)
  const salon = populateTk04Salon(group, FLOOR_Y, ROOF_Y - 0.02, doorways, isPlayer, tex, routeNum, routeLabel);
  for (const lm of salon.lampMats) salonMats.push(lm);

  // Warm 2000s halogen exterior light rig
  const lightRig = createTramLightRig({
    headLampXs: [-0.82, 0.82],
    headLampY: 1.06,
    headLampZ: -hL - 0.04,
    tailLampXs: [-0.90, 0.90],
    tailLampY: 1.18,
    tailLampZ: hL + 0.04,
    beamColor: '#fff0cc',
    haloColor: '#ffe4a8',
    salonSpillColor: '#fff2d6',
    carLength: BODY_L - 0.7,
    carHalfWidth: BODY_W * 0.5,
    isLed: false,
    hasFrontCab: true,
    hasRearEnd: true,
    isPlayer,
  });
  group.add(lightRig.root);

  // Uniform metric carbody-space UVs for upper panels, roof, and any unmapped lower-belt surfaces
  applyCarMetricUVs(group, [
    { mats: new Set<THREE.Material>([lowerPaintMat]), tileU: livery.pattern === 'wave' ? 6.4 : 4.0, yMin: SKIRT_BOT_Y, yMax: WAIST_Y },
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
    cabEyeLocal: new THREE.Vector3(-0.30, 2.26, -6.16),
    rearPortalLocalZ: hL,
    frontPortalLocalZ: -hL,
    collector,
  };
}
