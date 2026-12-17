import * as THREE from 'three';
import type { WeatherId } from '../types';
import { TextureLibrary, makeSignTexture } from './textures';
import { TRACK_GAUGE, TrackSpline, WIRE_BASE_HEIGHT } from '../sim/track';
import { ROUTE_SPECS } from '../sim/routes';
import { WEATHER_PRESETS } from './weather';
import { mergeStaticGroup } from './meshBatcher';

export interface PreviewWorld {
  scene: THREE.Scene;
  track: TrackSpline;
  /** Straight center distance along `track` where tram head sits cleanly framed */
  spawnS: number;
  setWeather: (weather: WeatherId) => void;
  dispose: () => void;
}

/**
 * Builds a dedicated, ultra-lightweight separate showroom map ("Депо Карнапур · Парк №1")
 * for the main menu tram preview (~45 draw calls, zero city geometry!).
 */
export function buildPreviewScene(tex: TextureLibrary): PreviewWorld {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#c8dce8');
  scene.fog = new THREE.FogExp2('#c8dce8', 0.0085);

  // Soft diffused lighting synced with selected weather preset
  const hemi = new THREE.HemisphereLight('#e4f0fa', '#766756', 1.55);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fff4de', 1.48);
  keyLight.position.set(22, 28, -18);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 4;
  keyLight.shadow.camera.far = 95;
  keyLight.shadow.camera.left = -22;
  keyLight.shadow.camera.right = 22;
  keyLight.shadow.camera.top = 22;
  keyLight.shadow.camera.bottom = -22;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.radius = 4.5;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight('#b5d4ee', 0.96);
  rimLight.position.set(-20, 14, 18);
  scene.add(rimLight);

  const depotWarmLight = new THREE.PointLight('#ffc880', 0, 44, 1.12);
  depotWarmLight.position.set(-6.5, 4.8, 4.0);
  scene.add(depotWarmLight);

  const staticRoot = new THREE.Group();
  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];
  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  // ── 1. Ground courtyard (grass apron + cobblestone depot yard + concrete track apron)
  const grassFloor = new THREE.Mesh(
    new THREE.CircleGeometry(180, 36),
    regMat(new THREE.MeshStandardMaterial({ map: tex.grass.map, color: '#8a9872', roughness: 0.96 }))
  );
  grassFloor.rotation.x = -Math.PI * 0.5;
  grassFloor.position.y = -0.06;
  grassFloor.receiveShadow = true;
  staticRoot.add(grassFloor);

  const cobbleYard = new THREE.Mesh(
    new THREE.PlaneGeometry(76, 86),
    regMat(new THREE.MeshStandardMaterial({ map: tex.cobble.map, color: '#a89f92', roughness: 0.88 }))
  );
  cobbleYard.rotation.x = -Math.PI * 0.5;
  cobbleYard.position.y = -0.02;
  cobbleYard.receiveShadow = true;
  staticRoot.add(cobbleYard);

  // Subtle wet inspection apron right under the display track
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(6.8, 52),
    regMat(new THREE.MeshStandardMaterial({ map: tex.asphalt.map, color: '#6b6f72', roughness: 0.62, metalness: 0.08 }))
  );
  apron.rotation.x = -Math.PI * 0.5;
  apron.position.set(0, -0.008, 2);
  apron.receiveShadow = true;
  staticRoot.add(apron);

  // Decorative low yellow/grey platform curb on the passenger side (+X) for crisp door-open framing!
  const curbMat = regMat(new THREE.MeshStandardMaterial({ color: '#b4aca0', roughness: 0.86 }));
  const safetyMat = regMat(new THREE.MeshStandardMaterial({ color: '#d8a62a', roughness: 0.72 }));
  const platform = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 34), curbMat);
  platform.position.set(3.45, 0.09, 2);
  platform.receiveShadow = true;
  staticRoot.add(platform);
  const safetyStripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.206, 34), safetyMat);
  safetyStripe.position.set(1.86, 0.09, 2);
  staticRoot.add(safetyStripe);

  // ── 2. Straight display tramway track (64 m long, zero wobble!) + wooden sleepers + steel rails
  const sleeperMat = regMat(new THREE.MeshStandardMaterial({ color: '#4d3a2c', roughness: 0.94 }));
  const railMat = regMat(new THREE.MeshStandardMaterial({ color: '#c4cbd0', metalness: 0.88, roughness: 0.24 }));
  const ballastMat = regMat(new THREE.MeshStandardMaterial({ color: '#6c665f', roughness: 0.95 }));
  const ballast = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.014, 68), ballastMat);
  ballast.position.set(0, 0.002, 2);
  ballast.receiveShadow = true;
  staticRoot.add(ballast);

  const sleeperGeo = new THREE.BoxGeometry(2.15, 0.032, 0.22);
  for (let z = -30; z <= 34; z += 0.68) {
    const sl = new THREE.Mesh(sleeperGeo, sleeperMat);
    sl.position.set(0, 0.012, z);
    sl.receiveShadow = true;
    staticRoot.add(sl);
  }
  const halfG = TRACK_GAUGE * 0.5;
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.052, 68), railMat);
    rail.position.set(sx * halfG, 0.026, 2);
    staticRoot.add(rail);
  }

  // Secondary display siding track to the left (-X) for realistic multi-track depot yard look
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.044, 52), railMat);
    rail.position.set(-5.4 + sx * halfG, 0.018, 4);
    staticRoot.add(rail);
  }

  // Painted steel & timber buffer stop behind the tram (z = +26 m)
  const darkIron = regMat(new THREE.MeshStandardMaterial({ color: '#2b3033', metalness: 0.72, roughness: 0.45 }));
  const redPaint = regMat(new THREE.MeshStandardMaterial({ color: '#b42b22', roughness: 0.52 }));
  const bufBeam = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.28, 0.22), redPaint);
  bufBeam.position.set(0, 0.85, 25.5);
  const bufStripe = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.24), safetyMat);
  bufStripe.position.set(0, 0.85, 25.5);
  staticRoot.add(bufBeam, bufStripe);
  for (const sx of [-0.72, 0.72]) {
    const legA = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.05, 0.14), darkIron);
    legA.position.set(sx, 0.45, 25.7);
    legA.rotation.x = 0.28;
    const legB = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.28, 0.14), darkIron);
    legB.position.set(sx, 0.45, 26.25);
    legB.rotation.x = -0.52;
    staticRoot.add(legA, legB);
  }

  // ── 3. Overhead catenary wire & ornate depot traction poles with warm glowing globe lamps
  const poleMat = regMat(new THREE.MeshStandardMaterial({ color: '#2c463c', metalness: 0.55, roughness: 0.5 }));
  const wireMat = regMat(new THREE.MeshStandardMaterial({ color: '#222628', metalness: 0.8, roughness: 0.35 }));
  const lampGlowMat = regMat(
    new THREE.MeshStandardMaterial({ color: '#fff3d2', emissive: '#ffbe62', emissiveIntensity: 0.45, roughness: 0.2 })
  );
  const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 66, 6), wireMat);
  wire.rotation.x = Math.PI * 0.5;
  wire.position.set(0, WIRE_BASE_HEIGHT, 2);
  staticRoot.add(wire);

  for (const pz of [-13, 14]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 7.2, 10), poleMat);
    pole.position.set(-2.95, 3.6, pz);
    pole.castShadow = true;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.72, 10), poleMat);
    base.position.set(-2.95, 0.36, pz);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.09, 0.09), poleMat);
    arm.position.set(-1.35, 6.25, pz);
    const brace = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.06, 0.06), poleMat);
    brace.position.set(-2.15, 5.75, pz);
    brace.rotation.z = 0.54;
    const dropper = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6), darkIron);
    dropper.position.set(0, 5.9, pz);
    const lampShade = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.16, 10), poleMat);
    lampShade.position.set(-2.05, 5.35, pz);
    const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), lampGlowMat);
    lampBulb.position.set(-2.05, 5.2, pz);
    staticRoot.add(pole, base, arm, brace, dropper, lampShade, lampBulb);
  }

  // ── 4. Iconic historic red-brick tram depot hall backdrop ("ДЕПО КАРНАПУР · KTC · 1889")
  const brickMat = regMat(
    new THREE.MeshStandardMaterial({ map: tex.masonry, color: '#9c4b39', roughness: 0.88 })
  );
  const creamTrim = regMat(new THREE.MeshStandardMaterial({ color: '#dfd3bc', roughness: 0.78 }));
  const tinRoofMat = regMat(
    new THREE.MeshStandardMaterial({ map: tex.corrugatedTin, color: '#586168', roughness: 0.62, metalness: 0.45 })
  );
  const darkBayMat = regMat(new THREE.MeshStandardMaterial({ color: '#1b1816', roughness: 0.95 }));
  const winGlowMat = regMat(
    new THREE.MeshStandardMaterial({ color: '#f8dca4', emissive: '#ffae48', emissiveIntensity: 0.3, roughness: 0.25 })
  );

  // Main depot hall flanking on the left (-X) so 3/4 view frames tram cleanly in front of brick facade!
  const hall = new THREE.Mesh(new THREE.BoxGeometry(14, 8.8, 38), brickMat);
  hall.position.set(-15.8, 4.4, 2);
  hall.castShadow = true;
  hall.receiveShadow = true;
  staticRoot.add(hall);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.65, 39.2), tinRoofMat);
  roof.position.set(-15.8, 9.0, 2);
  roof.rotation.z = -0.05;
  staticRoot.add(roof);

  // Cream cornice & 4 vertical pilasters + 3 arched warm-lit depot bays
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.48, 38.4), creamTrim);
  cornice.position.set(-8.7, 8.35, 2);
  staticRoot.add(cornice);
  for (let i = 0; i <= 4; i++) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.42, 8.4, 0.9), creamTrim);
    pil.position.set(-8.75, 4.2, -14 + i * 8);
    staticRoot.add(pil);
  }
  for (let i = 0; i < 4; i++) {
    const bz = -10 + i * 8;
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 5.4), darkBayMat);
    bay.rotation.y = Math.PI * 0.5;
    bay.position.set(-8.76, 2.7, bz);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.7, 5.2), creamTrim);
    frame.position.set(-8.86, 2.85, bz);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.35), winGlowMat);
    win.rotation.y = Math.PI * 0.5;
    win.position.set(-8.76, 6.75, bz);
    staticRoot.add(frame, bay, win);
  }

  // Painted depot signboard plaque
  const signTex = makeSignTexture('ДЕПО КАРНАПУР', 'KTC · ОСН. 1889 · ПАРК №1', '#222b26', '#f4e3b8', '#c89b42', 768, 176);
  ownedTex.push(signTex);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(11.5, 2.4),
    regMat(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 }))
  );
  sign.rotation.y = Math.PI * 0.5;
  sign.position.set(-8.52, 9.95, 2);
  const signBack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.65, 11.9), darkIron);
  signBack.position.set(-8.68, 9.95, 2);
  staticRoot.add(signBack, sign);

  // Rear end brick gatehouse shed at z = +34 m
  const rearWall = new THREE.Mesh(new THREE.BoxGeometry(44, 6.2, 1.2), brickMat);
  rearWall.position.set(-2, 3.1, 34);
  staticRoot.add(rearWall);
  const rearCoping = new THREE.Mesh(new THREE.BoxGeometry(44.4, 0.35, 1.45), creamTrim);
  rearCoping.position.set(-2, 6.3, 34);
  staticRoot.add(rearCoping);

  // Low courtyard perimeter wall on far right & front horizon + lush pine/banyan silhouettes
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.1, 68), brickMat);
  rightWall.position.set(22, 1.05, 2);
  staticRoot.add(rightWall);

  // Stacked spare wooden sleepers & wheelset props near buffer stop
  for (let i = 0; i < 4; i++) {
    const sl = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 0.24), sleeperMat);
    sl.position.set(4.1, 0.27 + Math.floor(i / 2) * 0.16, 17.5 + (i % 2) * 0.3);
    staticRoot.add(sl);
  }

  // Stylized courtyard trees framing the 360° orbit backdrop (zero lag!)
  const trunkMat = regMat(new THREE.MeshStandardMaterial({ color: '#4d392b', roughness: 0.95 }));
  const leafDark = regMat(new THREE.MeshStandardMaterial({ color: '#355432', roughness: 0.92 }));
  const leafLight = regMat(new THREE.MeshStandardMaterial({ color: '#496e3c', roughness: 0.9 }));
  const treeCoords: [number, number, number, boolean][] = [
    [-22, -22, 1.2, false],
    [-12, -29, 1.35, true],
    [12, -28, 1.15, true],
    [25, -18, 1.25, false],
    [26, -2, 1.4, false],
    [25, 14, 1.15, true],
    [16, 29, 1.3, false],
    [-18, 30, 1.2, true],
  ];
  for (const [tx, tz, sc, isPine] of treeCoords) {
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * sc, 0.42 * sc, 4.2 * sc, 7), trunkMat);
    tr.position.set(tx, 2.1 * sc, tz);
    staticRoot.add(tr);
    if (isPine) {
      for (let k = 0; k < 3; k++) {
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry((2.4 - k * 0.52) * sc, (3.2 - k * 0.2) * sc, 8),
          k % 2 === 0 ? leafDark : leafLight
        );
        cone.position.set(tx, (4.4 + k * 1.95) * sc, tz);
        staticRoot.add(cone);
      }
    } else {
      const cr1 = new THREE.Mesh(new THREE.IcosahedronGeometry(3.1 * sc, 1), leafDark);
      cr1.position.set(tx, 5.4 * sc, tz);
      const cr2 = new THREE.Mesh(new THREE.IcosahedronGeometry(2.3 * sc, 1), leafLight);
      cr2.position.set(tx + 1.4 * sc, 6.2 * sc, tz - 0.8 * sc);
      staticRoot.add(cr1, cr2);
    }
  }

  // Merge all static depot showcase geometry into ~14 draw calls!
  mergeStaticGroup(staticRoot);
  scene.add(staticRoot);

  // ── 5. Mathematically straight zero-wobble TrackSpline along x = 0, heading -Z!
  const pts: THREE.Vector3[] = [];
  for (let z = 50; z >= -50; z -= 8) pts.push(new THREE.Vector3(0, 0, z));
  // Smooth distant return loop behind the depot (never visited by preview tram)
  pts.push(new THREE.Vector3(-12, 0, -64));
  pts.push(new THREE.Vector3(-48, 0, -64));
  pts.push(new THREE.Vector3(-64, 0, -40));
  pts.push(new THREE.Vector3(-64, 0, 40));
  pts.push(new THREE.Vector3(-48, 0, 64));
  pts.push(new THREE.Vector3(-12, 0, 64));

  const flatRoute = {
    ...ROUTE_SPECS.route4,
    baseWear: 0,
    classifyPoint: () => ({
      surface: 'cobble' as const,
      zone: 'colonial' as const,
      speedLimit: 20,
      wear: 0,
    }),
  };
  const track = new TrackSpline(pts, flatRoute, { wearMultiplier: 0, stepM: 0.85 });

  // Find exact arc-length where x ≈ 0, z ≈ -7.5 (so a 14m tram sits centered around z ≈ -0.5, SME around z ≈ +4!)
  let bestS = 50;
  let bestD = Infinity;
  for (let s = 20; s < 95; s += 0.25) {
    const smp = track.sample(s);
    const d = Math.hypot(smp.pos.x, smp.pos.z + 7.5);
    if (d < bestD) {
      bestD = d;
      bestS = s;
    }
  }

  const setWeather = (weather: WeatherId) => {
    const p = WEATHER_PRESETS[weather];
    (scene.background as THREE.Color).set(p.skyHorizon);
    (scene.fog as THREE.FogExp2).color.set(p.fogColor);
    (scene.fog as THREE.FogExp2).density = Math.max(0.0045, p.fogDensity * 1.9);
    keyLight.color.set(p.sunColor);
    keyLight.intensity = Math.max(0.7, p.sunIntensity * 0.96);
    keyLight.position.copy(p.sunDir).multiplyScalar(38);
    if (keyLight.position.y < 10) keyLight.position.y = 14;
    hemi.color.set(p.hemiSky);
    hemi.groundColor.set(p.hemiGround);
    hemi.intensity = Math.max(0.95, p.hemiIntensity * 1.02);
    const dark = p.darkness;
    lampGlowMat.emissiveIntensity = 0.25 + dark * 2.1;
    winGlowMat.emissiveIntensity = 0.18 + dark * 1.6;
    depotWarmLight.intensity = dark * 18;
  };
  setWeather('day');

  return {
    scene,
    track,
    spawnS: bestS,
    setWeather,
    dispose: () => {
      staticRoot.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !m.userData?.shared) {
          m.geometry?.dispose();
        }
      });
      for (const m of ownedMats) m.dispose();
      for (const t of ownedTex) t.dispose();
    },
  };
}
