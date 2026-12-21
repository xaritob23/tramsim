import * as THREE from 'three';

/**
 * Airport at the eastern end of the М-4 highway (north side of the deck).
 * Route 24 turns around at x ≈ 2978 on z = 1310; the terminal sits north of the
 * highway shoulder, with the bus shelter on the north shoulder and a car park behind.
 * Ground level is y = 0 (the М-4 deck top is at y ≈ -0.10).
 */

export const AIRPORT = {
  /** Terminal footprint (x0..x1, z0..z1) */
  terminal: { x0: 2790, x1: 2955, z0: 1346, z1: 1392, height: 9.5 },
  /** Control tower centre */
  tower: { x: 2938, z: 1368, height: 26 },
  /** Bus shelter over the route 24 stop on the north shoulder */
  shelter: { x: 2880, z: 1329, width: 9, depth: 3.2 },
  /** Car park between the terminal and the tower */
  parking: { x0: 2790, x1: 2955, z0: 1396, z1: 1450 },
} as const;

export function buildAirport(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'airport';

  const wall = new THREE.MeshStandardMaterial({ color: '#dfe3e6', roughness: 0.7, metalness: 0.05 });
  const glass = new THREE.MeshStandardMaterial({ color: '#2a3d4a', roughness: 0.1, metalness: 0.5 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#8a9196', roughness: 0.6, metalness: 0.2 });
  const steel = new THREE.MeshStandardMaterial({ color: '#b9c0c6', roughness: 0.35, metalness: 0.7 });
  const asphalt = new THREE.MeshStandardMaterial({ color: '#3d4145', roughness: 0.92 });
  const stripe = new THREE.MeshBasicMaterial({ color: '#f0efe6' });
  const signBlue = new THREE.MeshStandardMaterial({ color: '#1d4f8f', roughness: 0.5 });
  const shelterRoof = new THREE.MeshStandardMaterial({ color: '#4d6b7c', roughness: 0.5, metalness: 0.2 });

  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Terminal hall with a long glazed front facing the highway (-Z side)
  const T = AIRPORT.terminal;
  const tw = T.x1 - T.x0;
  const td = T.z1 - T.z0;
  const tcx = (T.x0 + T.x1) / 2;
  const tcz = (T.z0 + T.z1) / 2;
  box(tw, T.height, td, wall, tcx, T.height / 2, tcz);
  box(tw + 3, 0.6, td + 3, roofMat, tcx, T.height + 0.3, tcz);
  // Glazed front (faces the highway) and a glazed band along the north side
  box(tw - 6, T.height - 2.4, 0.2, glass, tcx, (T.height + 1.2) / 2, T.z0 - 0.02);
  // Mullions on the front glazing
  for (let i = 0; i <= 8; i++) {
    const x = T.x0 + 3 + ((tw - 6) * i) / 8;
    box(0.12, T.height - 2.2, 0.26, steel, x, (T.height + 1.1) / 2, T.z0 - 0.04);
  }
  // Canopy over the arrival kerb, above the front glazing
  box(tw - 2, 0.35, 4.5, roofMat, tcx, 4.4, T.z0 - 2.2);
  for (const x of [T.x0 + 4, tcx, T.x1 - 4]) {
    box(0.22, 4.4, 0.22, steel, x, 2.2, T.z0 - 4.2);
  }

  // Control tower: shaft plus cab with glazing and a mast
  const A = AIRPORT.tower;
  box(3.2, A.height, 3.2, wall, A.x, A.height / 2, A.z);
  box(6.0, 1.8, 6.0, glass, A.x, A.height + 0.9, A.z);
  box(6.6, 0.4, 6.6, roofMat, A.x, A.height + 2.1, A.z);
  box(0.12, 6, 0.12, steel, A.x, A.height + 5.1, A.z);

  // Terminal name board on the front wall
  box(9.0, 1.2, 0.2, signBlue, tcx, T.height - 1.4, T.z0 - 0.12);

  // Bus shelter on the north shoulder of the highway (route 24 stop)
  const S = AIRPORT.shelter;
  for (const sx of [-1, 1]) {
    box(0.12, 2.8, 0.12, steel, S.x + sx * (S.width / 2 - 0.2), 1.4, S.z);
  }
  box(S.width, 0.2, S.depth, shelterRoof, S.x, 2.9, S.z);
  box(S.width - 0.6, 1.1, 0.06, glass, S.x, 1.6, S.z + S.depth / 2 - 0.2);

  // Car park: asphalt slab with white bay lines
  const P = AIRPORT.parking;
  const pw = P.x1 - P.x0;
  const pd = P.z1 - P.z0;
  const pcx = (P.x0 + P.x1) / 2;
  const pcz = (P.z0 + P.z1) / 2;
  const slab = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), asphalt);
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(pcx, 0.02, pcz);
  slab.receiveShadow = true;
  root.add(slab);
  for (let i = 0; i <= 10; i++) {
    const x = P.x0 + (pw * i) / 10;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, pd - 4), stripe);
    line.rotation.x = -Math.PI / 2;
    line.position.set(x, 0.03, pcz);
    root.add(line);
  }

  return root;
}
