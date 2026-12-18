import * as THREE from 'three';
import type { ServiceFaultType, ServiceIncident, TrackSample } from '../types';
import { TrackSpline } from '../sim/track';

interface SlotVisual {
  root: THREE.Group;
  column: THREE.Mesh;
  columnMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  wireProp: THREE.Group;
  wireHaloMat: THREE.MeshBasicMaterial;
  railProp: THREE.Group;
  railGlowMat: THREE.MeshBasicMaterial;
  debrisProp: THREE.Group;
  lastId: string | null;
  lastType: ServiceFaultType | null;
  worldPos: THREE.Vector3;
  wireY: number;
}

export interface ServiceIncidentVisuals {
  root: THREE.Group;
  update: (
    track: TrackSpline,
    active: ServiceIncident | null,
    upcoming: ServiceIncident | null,
    simTime: number,
    playerPos: THREE.Vector3,
    dt: number
  ) => THREE.Vector3 | null;
  dispose: () => void;
}

function createSlot(isPrimary: boolean): SlotVisual {
  const root = new THREE.Group();
  root.visible = false;

  // Faint vertical translucent hazard beacon beam so breakdown is visible from 120m+ in fog
  const colH = isPrimary ? 13 : 8;
  const columnMat = new THREE.MeshBasicMaterial({
    color: isPrimary ? '#ff9b1f' : '#d4a24a',
    transparent: true,
    opacity: isPrimary ? 0.085 : 0.035,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(isPrimary ? 0.18 : 0.1, isPrimary ? 0.55 : 0.3, colH, 10, 1, true),
    columnMat
  );
  column.position.y = colH * 0.5 + 0.05;
  root.add(column);

  // Pulsing ground target ring around rails
  const ringMat = new THREE.MeshBasicMaterial({
    color: isPrimary ? '#ff8811' : '#c99b3b',
    transparent: true,
    opacity: isPrimary ? 0.72 : 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, isPrimary ? 1.58 : 1.38, 24), ringMat);
  ring.rotation.x = -Math.PI * 0.5;
  ring.position.y = 0.06;
  root.add(ring);

  // 1. Overhead wire fault prop (glowing insulator halo + sagging dangling wire)
  const wireProp = new THREE.Group();
  const wireHaloMat = new THREE.MeshBasicMaterial({
    color: '#6ce2ff',
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.58, 18), wireHaloMat);
  wireProp.add(halo);
  const halo2 = halo.clone();
  halo2.rotation.y = Math.PI * 0.5;
  wireProp.add(halo2);

  const wireMat = new THREE.MeshStandardMaterial({ color: '#2b251e', roughness: 0.8, metalness: 0.55 });
  const sag = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.35, 6), wireMat);
  sag.position.set(0.16, -0.62, 0);
  sag.rotation.z = 0.24;
  wireProp.add(sag);
  const insul = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.09, 0.16, 8),
    new THREE.MeshStandardMaterial({ color: '#8f3a1e', roughness: 0.55 })
  );
  wireProp.add(insul);
  wireProp.visible = false;
  root.add(wireProp);

  // 2. Broken/buckled rail joint prop (glowing cracked rail markers + twin hazard barriers)
  const railProp = new THREE.Group();
  const railGlowMat = new THREE.MeshBasicMaterial({
    color: '#ff4b2b',
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  for (const sx of [-0.72, 0.72]) {
    const patch = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 1.9), railGlowMat);
    patch.position.set(sx, 0.05, 0);
    railProp.add(patch);
  }
  const barRed = new THREE.MeshStandardMaterial({ color: '#c92f1e', roughness: 0.7 });
  const barWhite = new THREE.MeshStandardMaterial({ color: '#efe7d2', roughness: 0.65 });
  for (const sx of [-1.25, 1.25]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.72, 0.06), barWhite);
    post.position.set(sx, 0.36, 0);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.52), barRed);
    flag.position.set(sx, 0.62, 0);
    railProp.add(post, flag);
  }
  railProp.visible = false;
  root.add(railProp);

  // 3. Fallen monsoon tree branch & debris blocking the rails
  const debrisProp = new THREE.Group();
  const barkMat = new THREE.MeshStandardMaterial({ color: '#463322', roughness: 0.94 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#354f2b', roughness: 0.9 });
  const plankMat = new THREE.MeshStandardMaterial({ color: '#6b4e31', roughness: 0.9 });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.21, 3.1, 8), barkMat);
  trunk.rotation.z = Math.PI * 0.48;
  trunk.rotation.y = 0.22;
  trunk.position.set(0.05, 0.22, 0);
  trunk.castShadow = true;
  debrisProp.add(trunk);

  const limb = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 1.7, 6), barkMat);
  limb.rotation.z = 1.08;
  limb.rotation.y = -0.55;
  limb.position.set(-0.45, 0.52, 0.28);
  debrisProp.add(limb);

  const bushOffsets: [number, number, number, number][] = [
    [-0.95, 0.48, 0.18, 0.52],
    [-0.35, 0.68, -0.22, 0.48],
    [0.52, 0.46, 0.24, 0.56],
    [1.08, 0.42, -0.1, 0.44],
    [0.12, 0.55, 0.42, 0.4],
  ];
  for (const [bx, by, bz, br] of bushOffsets) {
    const tuft = new THREE.Mesh(new THREE.DodecahedronGeometry(br, 0), leafMat);
    tuft.position.set(bx, by, bz);
    tuft.scale.set(1.2, 0.72, 1.05);
    debrisProp.add(tuft);
  }
  const plank = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.24), plankMat);
  plank.position.set(0.28, 0.1, -0.52);
  plank.rotation.y = 0.62;
  debrisProp.add(plank);

  debrisProp.visible = false;
  root.add(debrisProp);

  return {
    root,
    column,
    columnMat,
    ring,
    ringMat,
    wireProp,
    wireHaloMat,
    railProp,
    railGlowMat,
    debrisProp,
    lastId: null,
    lastType: null,
    worldPos: new THREE.Vector3(),
    wireY: 5.55,
  };
}

const _smp: TrackSample = {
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
  wireY: 5.55,
  wireDx: 0,
  jointIndex: 0,
};
const _sparkOut = new THREE.Vector3();

export function createServiceIncidentVisuals(): ServiceIncidentVisuals {
  const root = new THREE.Group();
  const primary = createSlot(true);
  const secondary = createSlot(false);
  root.add(primary.root, secondary.root);

  let ambientTimer = 0.4;

  const syncSlot = (slot: SlotVisual, track: TrackSpline, inc: ServiceIncident | null, simTime: number, isPrimary: boolean) => {
    if (!inc) {
      slot.root.visible = false;
      slot.lastId = null;
      return;
    }
    slot.root.visible = true;
    if (slot.lastId !== inc.id || slot.lastType !== inc.type) {
      slot.lastId = inc.id;
      slot.lastType = inc.type;
      const smp = track.sample(inc.s, _smp);
      slot.worldPos.copy(smp.pos);
      slot.wireY = smp.wireY;
      slot.root.position.copy(smp.pos);
      const yaw = Math.atan2(smp.forward.x, smp.forward.z);
      slot.root.rotation.set(0, yaw, 0);

      slot.wireProp.visible = inc.type === 'wire';
      slot.wireProp.position.set(0, Math.max(3.6, smp.wireY - smp.pos.y), 0);
      slot.railProp.visible = inc.type === 'rail';
      slot.debrisProp.visible = inc.type === 'debris';
      slot.debrisProp.scale.set(1, 1, 1);
    }

    const pulse = 0.5 + 0.5 * Math.sin(simTime * (isPrimary ? 5.2 : 2.8));
    const accent =
      inc.type === 'wire' ? '#5ed6ff' : inc.type === 'rail' ? '#ff5c2b' : '#f5b832';
    slot.columnMat.color.set(accent);
    slot.ringMat.color.set(accent);
    slot.columnMat.opacity = isPrimary ? 0.05 + pulse * 0.075 : 0.02 + pulse * 0.03;
    slot.ringMat.opacity = isPrimary ? 0.45 + pulse * 0.42 : 0.2 + pulse * 0.2;
    const rs = 0.94 + pulse * 0.12;
    slot.ring.scale.set(rs, rs, 1);

    if (inc.type === 'wire') {
      slot.wireHaloMat.opacity = 0.42 + pulse * 0.48;
      slot.wireProp.rotation.y = simTime * 1.4;
    } else if (inc.type === 'rail') {
      slot.railGlowMat.opacity = (0.45 + pulse * 0.45) * (1 - inc.progress * 0.7);
    } else if (inc.type === 'debris') {
      const rem = Math.max(0.05, 1 - inc.progress * 0.95);
      slot.debrisProp.scale.set(rem, rem, rem);
    }
  };

  return {
    root,
    update(track, active, upcoming, simTime, playerPos, dt) {
      syncSlot(primary, track, active, simTime, true);
      syncSlot(secondary, track, upcoming, simTime, false);

      if (active && active.type === 'wire' && primary.worldPos.distanceTo(playerPos) < 95) {
        ambientTimer -= dt;
        if (ambientTimer <= 0) {
          ambientTimer = 0.55 + Math.random() * 1.1;
          _sparkOut.set(primary.worldPos.x, primary.wireY - 0.1, primary.worldPos.z);
          return _sparkOut;
        }
      }
      return null;
    },
    dispose() {
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      root.traverse((c) => {
        if ((c as THREE.Mesh).geometry) geos.add((c as THREE.Mesh).geometry);
        const m = (c as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((x) => mats.add(x));
        else if (m) mats.add(m);
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
