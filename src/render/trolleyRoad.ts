import * as THREE from 'three';
import type { TrackSpline } from '../sim/track';
import { tb7RoadCentreline, TB7_ROAD_CENTRE } from '../sim/trolleyRoutes';

/** Half width of the unpaved temple road (m): both lanes plus a metre of verge */
const TB7_ROAD_HALF_WIDTH = 4.6;

/**
 * Ribbon for the new temple road of route 7 (both lanes, centre TB7_ROAD_CENTRE from the tram axis).
 * Built from the tram edges' geometry, so it follows the mountain grade.
 */
export function buildTb7RoadRibbon(edges: { id: string; spline: TrackSpline }[]): THREE.Mesh {
  const pts = tb7RoadCentreline(edges);
  const n = pts.length;
  const pos = new Float32Array(n * 2 * 3);
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0];
    let tz = b[2] - a[2];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    // horizontal normal (right of travel)
    const nx = -tz;
    const nz = tx;
    const p = pts[i];
    const y = p[1] + 0.06;
    pos.set([p[0] + nx * TB7_ROAD_HALF_WIDTH, y, p[2] + nz * TB7_ROAD_HALF_WIDTH], i * 6);
    pos.set([p[0] - nx * TB7_ROAD_HALF_WIDTH, y, p[2] - nz * TB7_ROAD_HALF_WIDTH], i * 6 + 3);
    if (i < n - 1) {
      const a0 = i * 2, a1 = i * 2 + 1, b0 = (i + 1) * 2, b1 = (i + 1) * 2 + 1;
      idx.push(a0, b0, a1, a1, b0, b1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: '#7d6a4a', roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `tb7_road_c${TB7_ROAD_CENTRE}`;
  mesh.receiveShadow = true;
  return mesh;
}
