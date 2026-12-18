import * as THREE from 'three';
import { TEMPLE_MOUNTAIN, getTempleElevation } from '../sim/routes';
import type { TramNetwork } from '../sim/network';
import type { TextureLibrary } from './textures';
import { makeSignTexture } from './textures';
import type { ChunkGrid } from './meshBatcher';

function backgroundPeakExtra(x: number, z: number): number {
  const peaks: [number, number, number, number][] = [
    [-1240, -2340, 22, 230], // Dramatic backdrop peak behind Surya Mandir
    [-1680, -2140, 17, 250], // West ridge peak
    [-760, -2130, 15, 240],  // East ridge peak
    [-1560, -1720, 11, 210], // Flanking wooded spur west of ascent
  ];
  let best = 0;
  for (const [px, pz, h, r] of peaks) {
    const d = Math.hypot(x - px, z - pz);
    if (d < r) {
      const t = 1 - d / r;
      const v = h * t * t * (3 - 2 * t);
      if (v > best) best = v;
    }
  }
  return best;
}

/**
 * Builds the entire northern mountain temple district for Route 14:
 * - Sculpted vertex-colored mountain terrain mesh aligned seamlessly with getTempleElevation()
 * - Dense shady canopy forest (sal/teak/banyan trees with overhead tunnel crowns >= 9 m above rails)
 * - Grand Nagara-style Indian temple "Surya Mandir" inside the summit turnaround loop (y = 26.5 m)
 *   complete with stepped jagati plinth, torana gateway, marigold garlands, pillared mandapa,
 *   7-tier shikhara spire with amalaka & gilded kalasha + saffron dhwaja flag, 4 corner urushringa
 *   turrets, guardian lions, dipastambha lamp pillars, glowing diya lamps, and stone viewing plaza.
 */
export function buildTempleMountainAndShrine(
  root: THREE.Group,
  chunks: ChunkGrid,
  tex: TextureLibrary,
  rng: () => number,
  network: TramNetwork | undefined,
  lampBulbMat: THREE.MeshBasicMaterial,
  extraTextures: THREE.Texture[]
): { treeCount: number; templePeakY: number } {
  const { summitX, summitZ, peakY, plateauR } = TEMPLE_MOUNTAIN;

  // Collect exact track centerline samples along the mountain line for strict tree/boulder clearance
  const trackPts: { x: number; z: number; y: number }[] = [];
  const stemSamples: { x: number; z: number; y: number; rx: number; rz: number }[] = [];
  const stemEdge = network?.edgeList.find((e) => e.id === 'cor_temple_stem_up');
  const loopEdge = network?.edgeList.find((e) => e.id === 'loop_temple');
  const stopPts: { x: number; z: number }[] = [];
  if (stemEdge) {
    for (let i = 0; i < stemEdge.spline.count; i += 2) {
      const s = stemEdge.spline.samples[i];
      trackPts.push({ x: s.basePos.x, z: s.basePos.z, y: s.basePos.y });
      stemSamples.push({ x: s.basePos.x, z: s.basePos.z, y: s.basePos.y, rx: s.right.x, rz: s.right.z });
    }
    for (const st of stemEdge.stops) {
      const s = stemEdge.spline.sample(st.u * stemEdge.spline.totalLength);
      stopPts.push({ x: s.basePos.x, z: s.basePos.z });
    }
  }
  const stemDnEdge = network?.edgeList.find((e) => e.id === 'cor_temple_stem_dn');
  if (stemDnEdge) {
    for (const st of stemDnEdge.stops) {
      const s = stemDnEdge.spline.sample(st.u * stemDnEdge.spline.totalLength);
      stopPts.push({ x: s.basePos.x, z: s.basePos.z });
    }
  }
  if (loopEdge) {
    for (let i = 0; i < loopEdge.spline.count; i += 2) {
      const s = loopEdge.spline.samples[i];
      trackPts.push({ x: s.basePos.x, z: s.basePos.z, y: s.basePos.y });
    }
  }

  const distToTrackSq = (x: number, z: number): number => {
    let best = 1e12;
    for (let i = 0; i < trackPts.length; i++) {
      const dx = x - trackPts[i].x;
      const dz = z - trackPts[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return best;
  };
  const nearStop = (x: number, z: number, r = 13.5): boolean =>
    stopPts.some((p) => (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) < r * r);

  // 1) Sculpted mountain terrain mesh (spans x ∈ [-2060, -180], z ∈ [-2560, -1060])
  const minX = -2060;
  const maxX = -180;
  const minZ = -2560;
  const maxZ = -1060;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const segX = 104;
  const segZ = 88;
  const terrainGeo = new THREE.PlaneGeometry(spanX, spanZ, segX, segZ);
  terrainGeo.rotateX(-Math.PI * 0.5);
  const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cMoss = new THREE.Color('#24381f');
  const cForest = new THREE.Color('#2d4224');
  const cRock = new THREE.Color('#5c4f41');
  const cSand = new THREE.Color('#8c6d49');
  const cTmp = new THREE.Color();

  const sampleTerrainY = (wx: number, wz: number): number => {
    const base = getTempleElevation(wx, wz);
    const dSum = Math.hypot(wx - summitX, wz - summitZ);
    const bgMask = dSum <= plateauR + 30 ? 0 : Math.min(1, (dSum - plateauR - 30) / 90);
    const dTrk = Math.sqrt(distToTrackSq(wx, wz));
    const trkMask = Math.min(1, Math.max(0, (dTrk - 18) / 48));
    const extra = backgroundPeakExtra(wx, wz) * bgMask * trkMask;
    // Slight organic micro-undulation strictly far from the track & summit plateau
    const fz = Math.min(1, Math.max(0, (-1080 - wz) / 100));
    const fx = Math.min(1, Math.max(0, (-220 - wx) / 120));
    const noise = (Math.sin(wx * 0.023) * Math.cos(wz * 0.021) + Math.sin((wx + wz) * 0.014) * 0.6) * 1.15;
    return base + extra + noise * bgMask * trkMask * fz * fx;
  };

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + (minX + maxX) * 0.5;
    const wz = pos.getZ(i) + (minZ + maxZ) * 0.5;
    const y = sampleTerrainY(wx, wz);
    // Keep mountain mesh 16 cm below track ballast (and 19 cm below flat ground on borders) to prevent Z-fighting
    const dTrk2 = distToTrackSq(wx, wz);
    const edgeDrop = dTrk2 < 12 * 12 ? 0.165 : y < 0.05 ? 0.21 : 0.14;
    pos.setY(i, y - edgeDrop);

    const dSum = Math.hypot(wx - summitX, wz - summitZ);
    if (dSum < plateauR - 6) {
      cTmp.copy(cSand).lerp(cForest, Math.max(0, (dSum - 44) / 48) * 0.72);
    } else if (y > 28) {
      cTmp.copy(cRock).lerp(cSand, Math.min(1, (y - 28) / 18) * 0.55);
    } else if (y > 10) {
      const n = 0.5 + 0.5 * Math.sin(wx * 0.037 - wz * 0.029);
      cTmp.copy(cForest).lerp(cRock, Math.min(0.65, ((y - 10) / 18) * 0.48 + n * 0.22));
    } else {
      const n = 0.5 + 0.5 * Math.cos(wx * 0.03 + wz * 0.033);
      cTmp.copy(cMoss).lerp(cForest, n * 0.7);
    }
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.02,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.position.set((minX + maxX) * 0.5, 0, (minZ + maxZ) * 0.5);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'temple_mountain_terrain';
  root.add(terrainMesh);

  // 2) Dense shady Indian hill forest (sal/teak/banyan canopy forming a cool green tunnel over the ascent!)
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#453120', map: tex.sleeperWood, roughness: 0.95 });
  const canopyDarkMat = new THREE.MeshStandardMaterial({ color: '#1b3d1e', roughness: 0.92 });
  const canopyMidMat = new THREE.MeshStandardMaterial({ color: '#264f24', roughness: 0.9 });
  const canopyBrightMat = new THREE.MeshStandardMaterial({ color: '#336129', roughness: 0.89 });
  const rockMat = new THREE.MeshStandardMaterial({ color: '#5c554c', roughness: 0.95 });
  const fernMat = new THREE.MeshStandardMaterial({ color: '#214a22', roughness: 0.92, side: THREE.DoubleSide });

  const trunkMatrices: THREE.Matrix4[] = [];
  const crownDarkMats: THREE.Matrix4[] = [];
  const crownMidMats: THREE.Matrix4[] = [];
  const crownBrightMats: THREE.Matrix4[] = [];
  const rockMatrices: THREE.Matrix4[] = [];
  const fernMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const addShadyTree = (tx: number, tz: number, tier: 'tunnel' | 'mid' | 'low', trackY?: number, maxCrownR?: number) => {
    const ty = sampleTerrainY(tx, tz) - 0.12;
    const isTunnel = tier === 'tunnel';
    const isLow = tier === 'low';
    const h = isTunnel ? 13.0 + rng() * 5.8 : isLow ? 3.2 + rng() * 2.8 : 6.4 + rng() * 4.4;
    const rTrunk = isLow ? 0.12 + rng() * 0.1 : isTunnel ? 0.30 + rng() * 0.22 : 0.20 + rng() * 0.16;
    // Tall tunnel trees arch cleanly above the catenary wire; low/mid trees stay clear laterally so foliage sits at window height!
    const minCrownBase =
      isTunnel && trackY !== undefined
        ? Math.max(ty + h * 0.52, trackY + 8.6)
        : isLow
          ? ty + h * 0.36
          : ty + h * 0.44;
    const trunkTop = Math.max(ty + h * 0.62, minCrownBase + (isLow ? 0.35 : 0.6));
    const trunkH = Math.max(1.0, trunkTop - ty);

    dummy.position.set(tx, ty + trunkH * 0.5, tz);
    dummy.rotation.set((rng() - 0.5) * 0.09, rng() * Math.PI * 2, (rng() - 0.5) * 0.09);
    dummy.scale.set(rTrunk, trunkH, rTrunk);
    dummy.updateMatrix();
    trunkMatrices.push(dummy.matrix.clone());

    const rawCrownR = isTunnel ? 5.2 + rng() * 2.6 : isLow ? 1.55 + rng() * 1.15 : 2.6 + rng() * 1.8;
    const crownR = maxCrownR !== undefined ? Math.min(rawCrownR, maxCrownR) : rawCrownR;
    const crownH = isLow ? 1.45 + rng() * 0.95 : isTunnel ? 3.0 + rng() * 1.8 : 2.2 + rng() * 1.3;
    const crownY = minCrownBase + crownH * 0.55;
    const isTunnelTree = isTunnel;
    const buckets = [crownDarkMats, crownMidMats, crownBrightMats];
    const mainBucket = buckets[Math.floor(rng() * 3)];

    dummy.position.set(tx, crownY, tz);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(crownR, crownH, crownR * (0.85 + rng() * 0.3));
    dummy.updateMatrix();
    mainBucket.push(dummy.matrix.clone());

    // Secondary offset canopy puffs for lush broad-leaf Indian forest volume
    const puffs = isTunnelTree ? 3 : 2;
    for (let p = 0; p < puffs; p++) {
      const ang = (p / puffs) * Math.PI * 2 + rng() * 0.9;
      const rad = crownR * (0.42 + rng() * 0.25);
      dummy.position.set(tx + Math.cos(ang) * rad, crownY + (rng() - 0.25) * 1.4, tz + Math.sin(ang) * rad);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      const pr = crownR * (0.58 + rng() * 0.24);
      dummy.scale.set(pr, crownH * (0.72 + rng() * 0.25), pr);
      dummy.updateMatrix();
      buckets[(p + Math.floor(rng() * 3)) % 3].push(dummy.matrix.clone());
    }
  };

  // A) Close shady-tunnel rows flanking cor_temple_stem_up (trunks strictly >= 5.2 m from rail!)
  for (let i = 3; i < stemSamples.length - 4; i += 5) {
    const s = stemSamples[i];
    for (const side of [-1, 1]) {
      const lat = side * (5.8 + rng() * 3.8);
      const tx = s.x + s.rx * lat + (rng() - 0.5) * 2.2;
      const tz = s.z + s.rz * lat + (rng() - 0.5) * 2.2;
      if (tz > -1075 || tx > -290) continue;
      if (Math.hypot(tx - summitX, tz - summitZ) < 52) continue;
      if (distToTrackSq(tx, tz) < 5.3 * 5.3) continue;
      if (nearStop(tx, tz, 11.5)) continue;
      addShadyTree(tx, tz, 'tunnel', s.y);

      // Lush shorter understory saplings & mid-height trees flanking the track at window level (clear of tram envelope!)
      if (rng() < 0.85) {
        const lLat = side * (5.2 + rng() * 4.2);
        const lx = s.x + s.rx * lLat + (rng() - 0.5) * 2.4;
        const lz = s.z + s.rz * lLat + (rng() - 0.5) * 2.4;
        const dTrk = Math.sqrt(distToTrackSq(lx, lz));
        if (lz < -1075 && lx < -290 && dTrk >= 5.0 && !nearStop(lx, lz, 12.0) && Math.hypot(lx - summitX, lz - summitZ) >= 52) {
          addShadyTree(lx, lz, dTrk > 7.6 && rng() < 0.45 ? 'mid' : 'low', s.y, Math.max(1.2, dTrk - 2.9));
        }
      }

      // Understory fern tuft & mossy boulder along the shaded embankment
      if (rng() < 0.7) {
        const flat = side * (4.1 + rng() * 4.5);
        const fx = s.x + s.rx * flat;
        const fz = s.z + s.rz * flat;
        if (distToTrackSq(fx, fz) > 4.0 * 4.0 && !nearStop(fx, fz, 9.0)) {
          const fy = sampleTerrainY(fx, fz) - 0.08;
          dummy.position.set(fx, fy + 0.55, fz);
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          const fs = 1.2 + rng() * 1.1;
          dummy.scale.set(fs, fs * 0.7, fs);
          dummy.updateMatrix();
          fernMatrices.push(dummy.matrix.clone());
        }
      }
      if (rng() < 0.32) {
        const rlat = side * (6.2 + rng() * 8.0);
        const rx = s.x + s.rx * rlat;
        const rz = s.z + s.rz * rlat;
        if (distToTrackSq(rx, rz) > 5.8 * 5.8) {
          const ry = sampleTerrainY(rx, rz) - 0.25;
          dummy.position.set(rx, ry + 0.45, rz);
          dummy.rotation.set(rng() * 0.5, rng() * Math.PI * 2, rng() * 0.5);
          dummy.scale.set(0.9 + rng() * 1.6, 0.55 + rng() * 1.0, 0.8 + rng() * 1.4);
          dummy.updateMatrix();
          rockMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  // B) Outer ring of trees around the summit plateau rim (framing the temple & views)
  for (let i = 0; i < 48; i++) {
    const ang = (i / 48) * Math.PI * 2 + (rng() - 0.5) * 0.1;
    // Leave a panoramic viewing gap on the south side facing Karnapur city!
    if (ang > 1.15 && ang < 2.0) continue;
    const rad = 52 + rng() * 38;
    const tx = summitX + Math.cos(ang) * rad;
    const tz = summitZ + Math.sin(ang) * rad;
    if (distToTrackSq(tx, tz) < 7.0 * 7.0) continue;
    const rRoll = rng();
    addShadyTree(tx, tz, rRoll < 0.4 ? 'low' : rRoll < 0.82 ? 'mid' : 'tunnel', peakY);
  }

  // C) Broad mountain-slope woodland scatter (~420 trees)
  for (let i = 0; i < 520; i++) {
    const tx = -1880 + rng() * 1500;
    const tz = -2420 + rng() * 1290;
    if (tz > -1105 || tx > -320) continue;
    if (Math.hypot(tx - summitX, tz - summitZ) < 62) continue;
    if (Math.hypot(tx - -1360, tz - -1120) < 120) continue;
    if (distToTrackSq(tx, tz) < 8.5 * 8.5) continue;
    const y = sampleTerrainY(tx, tz);
    if (y < 0.25 && tz > -1180) continue;
    const sRoll = rng();
    addShadyTree(tx, tz, sRoll < 0.34 ? 'low' : sRoll < 0.72 ? 'mid' : 'tunnel');
  }

  const pushInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], name: string) => {
    if (mats.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, mats.length);
    inst.name = name;
    for (let i = 0; i < mats.length; i++) inst.setMatrixAt(i, mats[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    inst.castShadow = false;
    inst.userData.noMerge = true;
    root.add(inst);
  };
  pushInst(new THREE.CylinderGeometry(0.68, 1.15, 1.0, 6), trunkMat, trunkMatrices, 'temple_forest_trunks');
  pushInst(new THREE.DodecahedronGeometry(1.0, 1), canopyDarkMat, crownDarkMats, 'temple_forest_crowns_d');
  pushInst(new THREE.DodecahedronGeometry(1.0, 1), canopyMidMat, crownMidMats, 'temple_forest_crowns_m');
  pushInst(new THREE.DodecahedronGeometry(1.0, 1), canopyBrightMat, crownBrightMats, 'temple_forest_crowns_b');
  pushInst(new THREE.DodecahedronGeometry(1.0, 0), rockMat, rockMatrices, 'temple_forest_rocks');
  pushInst(new THREE.ConeGeometry(1.0, 1.1, 5), fernMat, fernMatrices, 'temple_forest_ferns');

  // 3) Grand Indian Nagara Temple "Surya Mandir" at summit center (facing +Z toward the arriving tram & city!)
  const shrine = new THREE.Group();
  shrine.name = 'surya_mandir_temple';
  shrine.position.set(summitX, peakY, summitZ);

  const stoneWarmMat = new THREE.MeshStandardMaterial({ color: '#c48352', roughness: 0.84, metalness: 0.04 });
  const stoneDeepMat = new THREE.MeshStandardMaterial({ color: '#9c5633', roughness: 0.86, metalness: 0.05 });
  const stoneLightMat = new THREE.MeshStandardMaterial({ color: '#dfb282', roughness: 0.82, metalness: 0.03 });
  const marbleMat = new THREE.MeshStandardMaterial({ color: '#efe7d8', roughness: 0.72, metalness: 0.04 });
  const plazaMat = new THREE.MeshStandardMaterial({ map: tex.cobble.map, color: '#b9936a', roughness: 0.9 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#e6b83e', roughness: 0.28, metalness: 0.82 });
  const saffronMat = new THREE.MeshStandardMaterial({ color: '#f26a1b', roughness: 0.72, side: THREE.DoubleSide });
  const crimsonMat = new THREE.MeshStandardMaterial({ color: '#b82424', roughness: 0.76, side: THREE.DoubleSide });
  const marigoldMat = new THREE.MeshStandardMaterial({ color: '#ff9d1c', roughness: 0.75 });
  const darkSanctumMat = new THREE.MeshStandardMaterial({ color: '#1f120b', roughness: 0.95 });
  const diyaGlowMat = new THREE.MeshBasicMaterial({ color: '#ffcb5c' });
  void lampBulbMat;

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    ry = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (ry !== 0) m.rotation.y = ry;
    m.castShadow = true;
    m.receiveShadow = true;
    shrine.add(m);
    return m;
  };
  const addCyl = (
    rt: number,
    rb: number,
    h: number,
    seg: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material
  ) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    shrine.add(m);
    return m;
  };

  // Circular sandstone courtyard plaza strictly inside the R = 38 m turnaround loop (R = 32 m)
  addCyl(32.0, 32.8, 0.28, 36, 0, -0.06, 0, plazaMat);
  // Decorative low carved parapet segments around courtyard rim (with wide openings at south/east/west/north)
  for (let i = 0; i < 32; i++) {
    const ang = (i / 32) * Math.PI * 2;
    if (Math.abs(Math.sin(ang) - 1) < 0.08 || Math.abs(Math.sin(ang) + 1) < 0.08) continue; // N/S gates
    const px = Math.cos(ang) * 31.2;
    const pz = Math.sin(ang) * 31.2;
    addBox(4.2, 0.68, 0.55, px, 0.42, pz, stoneLightMat, -ang + Math.PI * 0.5);
    if (i % 4 === 0) {
      addCyl(0.28, 0.34, 1.15, 8, px, 0.66, pz, stoneDeepMat);
      addCyl(0.14, 0.14, 0.14, 6, px, 1.32, pz, diyaGlowMat);
    }
  }

  // Stepped Jagati plinth (3 grand sandstone tiers)
  addBox(22.0, 0.65, 28.0, 0, 0.4, -1.0, stoneDeepMat);
  addBox(20.0, 0.65, 26.0, 0, 1.05, -1.0, stoneWarmMat);
  addBox(18.2, 0.65, 24.2, 0, 1.7, -1.0, stoneLightMat);
  // Molded crimson accent band around plinth
  addBox(18.5, 0.18, 24.5, 0, 1.92, -1.0, crimsonMat);

  // Grand southern ceremonial staircase (7 steps) facing +Z
  for (let st = 0; st < 7; st++) {
    const sy = 0.2 + st * 0.28;
    const sz = 14.8 - st * 0.48;
    addBox(7.2, 0.28, 0.56, 0, sy, sz, st % 2 === 0 ? stoneLightMat : marbleMat);
  }
  // Stair balustrades & stone guardian lions (Simha) + carved Dipastambha lamp pillars
  for (const sx of [-1, 1]) {
    addBox(0.85, 1.45, 3.8, sx * 3.95, 0.88, 13.4, stoneDeepMat);
    // Stylized guardian lion on pedestal
    addBox(1.1, 0.9, 1.5, sx * 4.9, 0.52, 15.8, stoneWarmMat);
    addBox(0.72, 0.85, 1.1, sx * 4.9, 1.35, 15.7, stoneLightMat);
    addBox(0.66, 0.62, 0.62, sx * 4.9, 2.02, 16.05, stoneLightMat);
    // Tall Dipastambha (lamp tower) flanking courtyard entrance
    addCyl(0.45, 0.72, 5.2, 8, sx * 8.6, 2.68, 17.5, stoneDeepMat);
    for (let ring = 0; ring < 3; ring++) {
      const ry = 2.0 + ring * 1.25;
      addCyl(0.95 - ring * 0.14, 0.85 - ring * 0.14, 0.18, 10, sx * 8.6, ry, 17.5, goldMat);
      for (let k = 0; k < 4; k++) {
        const ka = (k / 4) * Math.PI * 2;
        const rr = 0.88 - ring * 0.14;
        addCyl(0.09, 0.09, 0.14, 6, sx * 8.6 + Math.cos(ka) * rr, ry + 0.14, 17.5 + Math.sin(ka) * rr, diyaGlowMat);
      }
    }
    addCyl(0.05, 0.34, 0.75, 8, sx * 8.6, 5.65, 17.5, goldMat);
  }

  // Ornate Torana archway gate at foot of stairs (with marigold garland & nameplate)
  for (const sx of [-1, 1]) {
    addBox(1.1, 5.6, 1.1, sx * 4.4, 2.88, 19.6, stoneDeepMat);
    addBox(1.45, 0.45, 1.45, sx * 4.4, 0.3, 19.6, stoneLightMat);
    addBox(1.45, 0.45, 1.45, sx * 4.4, 5.45, 19.6, stoneLightMat);
  }
  addBox(11.4, 0.78, 1.35, 0, 5.95, 19.6, stoneWarmMat);
  addBox(9.8, 0.56, 1.15, 0, 6.62, 19.6, stoneDeepMat);
  addBox(7.2, 0.42, 0.95, 0, 7.1, 19.6, stoneLightMat);
  for (const kx of [-2.4, 0, 2.4]) {
    addCyl(0.04, 0.24, 0.65, 8, kx, 7.62, 19.6, goldMat);
  }
  // Marigold garland draped under Torana lintel
  for (let g = -7; g <= 7; g++) {
    const gx = g * 0.48;
    const gy = 5.45 - Math.cos((g / 7) * Math.PI * 0.5) * 0.42;
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), g % 3 === 0 ? crimsonMat : marigoldMat);
    bead.position.set(gx, gy, 19.6);
    shrine.add(bead);
  }
  // Temple sign plaque above gate
  const signTex = makeSignTexture('СУРЬЯ-МАНДИР', 'SURYA MANDIR · ХРАМ СОЛНЦА', '#4a1b0e', '#f5d996', '#c97a2b', 512, 128);
  extraTextures.push(signTex);
  const signMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(6.8, 1.45),
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6 })
  );
  signMesh.position.set(0, 6.28, 20.32);
  shrine.add(signMesh);

  // Pillared Mandapa (assembly hall) in front of the sanctum (y base = 2.02)
  const baseY = 2.02;
  addBox(12.6, 0.35, 10.2, 0, baseY + 0.18, 4.4, marbleMat);
  for (const px of [-5.2, -2.6, 2.6, 5.2]) {
    for (const pz of [0.2, 4.4, 8.6]) {
      addCyl(0.32, 0.42, 4.5, 8, px, baseY + 2.6, pz, stoneLightMat);
      addBox(0.95, 0.32, 0.95, px, baseY + 0.5, pz, stoneDeepMat);
      addBox(0.98, 0.34, 0.98, px, baseY + 4.82, pz, stoneDeepMat);
    }
  }
  // Hanging brass temple bell under Mandapa porch
  addCyl(0.03, 0.03, 1.15, 6, 0, baseY + 4.1, 7.6, goldMat);
  addCyl(0.18, 0.46, 0.62, 12, 0, baseY + 3.25, 7.6, goldMat);

  // Pyramidal stepped Phamsana roof over Mandapa (6 receding tiers)
  for (let t = 0; t < 6; t++) {
    const w = 13.4 - t * 1.85;
    const d = 10.8 - t * 1.45;
    const th = 0.85;
    addBox(w, th, d, 0, baseY + 5.25 + t * 0.78, 4.4, t % 2 === 0 ? stoneWarmMat : stoneDeepMat);
    addBox(w + 0.28, 0.16, d + 0.28, 0, baseY + 5.65 + t * 0.78, 4.4, stoneLightMat);
  }
  addCyl(0.75, 0.75, 0.38, 12, 0, baseY + 10.05, 4.4, stoneLightMat);
  addCyl(0.05, 0.38, 1.15, 10, 0, baseY + 10.8, 4.4, goldMat);

  // Garbhagriha (main sanctum cube) at z = -5.6
  addBox(12.2, 6.4, 11.4, 0, baseY + 3.2, -5.6, stoneWarmMat);
  addBox(13.0, 0.55, 12.2, 0, baseY + 0.28, -5.6, stoneDeepMat);
  addBox(13.2, 0.62, 12.4, 0, baseY + 6.4, -5.6, stoneDeepMat);
  // Central glowing shrine doorway & gilded interior deity silhouette
  addBox(3.4, 4.4, 0.6, 0, baseY + 2.2, 0.12, stoneDeepMat);
  addBox(2.4, 3.7, 0.4, 0, baseY + 1.88, 0.22, darkSanctumMat);
  addCyl(0.32, 0.55, 1.65, 10, 0, baseY + 1.1, 0.32, goldMat);
  addCyl(0.22, 0.22, 0.18, 8, 0, baseY + 2.15, 0.34, diyaGlowMat);
  // Carved pilaster niches along east/west/north sanctum walls
  for (const sx of [-1, 1]) {
    for (const nz of [-8.8, -5.6, -2.4]) {
      addBox(0.55, 4.6, 1.4, sx * 6.2, baseY + 3.2, nz, stoneLightMat);
      addBox(0.62, 1.5, 0.72, sx * 6.26, baseY + 2.8, nz, goldMat);
    }
  }
  for (const nx of [-3.2, 0, 3.2]) {
    addBox(1.4, 4.6, 0.55, nx, baseY + 3.2, -11.4, stoneLightMat);
    addBox(0.72, 1.5, 0.62, nx, baseY + 2.8, -11.46, goldMat);
  }

  // Towering 8-tier curvilinear Nagara Shikhara spire (rises to ~24.8 m above plateau -> y ≈ 51.3 m!)
  let curY = baseY + 6.7;
  for (let tier = 0; tier < 8; tier++) {
    const frac = tier / 7;
    const curve = 1 - Math.pow(frac, 1.28) * 0.74;
    const w = 11.4 * curve;
    const d = 10.6 * curve;
    const th = 1.68 - frac * 0.25;
    addBox(w, th, d, 0, curY + th * 0.5, -5.6, tier % 2 === 0 ? stoneWarmMat : stoneDeepMat);
    // Projecting central ratha rib on all 4 faces
    addBox(w * 0.42, th + 0.08, d + 0.65, 0, curY + th * 0.5, -5.6, stoneLightMat);
    addBox(w + 0.65, th + 0.08, d * 0.42, 0, curY + th * 0.5, -5.6, stoneLightMat);
    // Thin horizontal cornice molding
    addBox(w + 0.36, 0.16, d + 0.36, 0, curY + th, -5.6, stoneDeepMat);
    curY += th;
  }
  // Ribbed Amalaka stone disc + gilded Kalasha finial + flagpole + saffron Dhwaja banner!
  addCyl(2.25, 2.25, 0.95, 18, 0, curY + 0.48, -5.6, stoneLightMat);
  addCyl(1.4, 1.75, 0.48, 14, 0, curY + 1.15, -5.6, stoneDeepMat);
  addCyl(0.28, 0.85, 1.2, 12, 0, curY + 1.95, -5.6, goldMat);
  const kalashaOrb = new THREE.Mesh(new THREE.SphereGeometry(0.68, 12, 10), goldMat);
  kalashaOrb.position.set(0, curY + 2.55, -5.6);
  shrine.add(kalashaOrb);
  addCyl(0.05, 0.16, 1.65, 8, 0, curY + 3.65, -5.6, goldMat);
  // Saffron temple pennant fluttering from the spire tip
  const poleTopY = curY + 4.35;
  const flagGeo = new THREE.BufferGeometry();
  flagGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 4.8, -0.55, 0.4, 0, -1.35, 0]), 3)
  );
  flagGeo.computeVertexNormals();
  const flagMesh = new THREE.Mesh(flagGeo, saffronMat);
  flagMesh.position.set(0.06, poleTopY, -5.6);
  shrine.add(flagMesh);

  // 4 corner miniature Urushringa / Panchayatana spires framing the main Shikhara
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const ux = sx * 4.9;
      const uz = -5.6 + sz * 4.5;
      let uy = baseY + 6.7;
      for (let t = 0; t < 4; t++) {
        const uw = 2.6 - t * 0.46;
        addBox(uw, 1.05, uw, ux, uy + 0.52, uz, t % 2 === 0 ? stoneDeepMat : stoneLightMat);
        uy += 1.05;
      }
      addCyl(0.42, 0.42, 0.28, 10, ux, uy + 0.14, uz, stoneLightMat);
      addCyl(0.04, 0.2, 0.65, 8, ux, uy + 0.55, uz, goldMat);
    }
  }

  // 2 white-marble side shrine pavilions in the outer courtyard (east & west)
  for (const sx of [-1, 1]) {
    const cx = sx * 19.5;
    const cz = -1.5;
    addBox(5.2, 0.55, 5.2, cx, 0.35, cz, marbleMat);
    for (const px of [-1.8, 1.8]) {
      for (const pz of [-1.8, 1.8]) {
        addCyl(0.22, 0.26, 3.0, 8, cx + px, 2.08, cz + pz, marbleMat);
      }
    }
    addBox(5.4, 0.42, 5.4, cx, 3.72, cz, stoneWarmMat);
    addBox(3.8, 0.55, 3.8, cx, 4.2, cz, stoneDeepMat);
    addBox(2.2, 0.5, 2.2, cx, 4.72, cz, stoneLightMat);
    addCyl(0.04, 0.22, 0.72, 8, cx, 5.3, cz, goldMat);
    addCyl(0.22, 0.32, 0.75, 8, cx, 0.98, cz, goldMat);
    // Warm glowing diya
    addCyl(0.11, 0.11, 0.12, 6, cx, 1.45, cz, diyaGlowMat);
  }

  // Glowing row of brass diya lamps outlining the Jagati plinth edges
  for (let i = -4; i <= 4; i++) {
    addCyl(0.08, 0.08, 0.1, 6, i * 2.1, 2.12, 11.2, diyaGlowMat);
    addCyl(0.08, 0.08, 0.1, 6, i * 2.1, 2.12, -13.1, diyaGlowMat);
  }
  for (let i = -5; i <= 5; i++) {
    addCyl(0.08, 0.08, 0.1, 6, -9.2, 2.12, -1.0 + i * 2.2, diyaGlowMat);
    addCyl(0.08, 0.08, 0.1, 6, 9.2, 2.12, -1.0 + i * 2.2, diyaGlowMat);
  }

  // Add temple shrine directly to chunk grid (visible from afar as a landmark!)
  root.add(shrine);
  void chunks;

  return {
    treeCount: trunkMatrices.length,
    templePeakY: peakY + poleTopY,
  };
}
