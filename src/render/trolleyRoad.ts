import * as THREE from 'three';
import type { TrackSpline } from '../sim/track';
import { tb7DownLaneLine, TB7_ROAD_CENTRE, TB7_LANE_HALF, TB7_TURN_CENTRE, TB7_PLATFORM_RADIUS } from '../sim/trolleyRoutes';
import { TEMPLE_MOUNTAIN } from '../sim/routes';

/** The temple road: a strip for each lane. Each lane is TB7_LANE_HALF wide, so the two strips meet exactly. */
type Pt = [number, number, number];

function stripGeometry(points: Pt[], halfWidth: number, pos: number[], idx: number[]): void {
  const n = points.length;
  if (n < 2) return;
  const base = pos.length / 3;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0];
    let tz = b[2] - a[2];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const nx = -tz;
    const nz = tx;
    const p = points[i];
    const y = p[1] + 0.06;
    pos.push(p[0] + nx * halfWidth, y, p[2] + nz * halfWidth);
    pos.push(p[0] - nx * halfWidth, y, p[2] - nz * halfWidth);
    if (i < n - 1) {
      const a0 = base + i * 2;
      const a1 = a0 + 1;
      const b0 = base + (i + 1) * 2;
      const b1 = b0 + 1;
      idx.push(a0, b0, a1, a1, b0, b1);
    }
  }
}

/**
 * Surface of the temple road (grass, unpaved). Two lane strips: the trolley's own path (the track samples
 * on the temple section, both up and down including the summit turn) and the downhill lane line along the
 * whole ascent (the uphill lane is the trolley path on the ascent).
 */
export function buildTb7RoadRibbon(
  edges: { id: string; spline: TrackSpline }[],
  track: TrackSpline
): THREE.Mesh {
  const pos: number[] = [];
  const idx: number[] = [];

  // Trolley path over the temple section (z < -800), as contiguous runs
  let run: Pt[] = [];
  const flush = () => {
    if (run.length > 1) stripGeometry(run, TB7_LANE_HALF, pos, idx);
    run = [];
  };
  for (const smp of track.samples) {
    if (smp.basePos.z < -800) {
      run.push([smp.basePos.x, smp.basePos.y, smp.basePos.z]);
    } else {
      flush();
    }
  }
  flush();

  // The other lane of the ascent
  stripGeometry(tb7DownLaneLine(edges), TB7_LANE_HALF, pos, idx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: '#7d6a4a', roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `tb7_road_c${TB7_ROAD_CENTRE}`;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Paved turnaround platform at the temple summit: a flat asphalt disc around the hairpin, so the trolleybus
 * turns on asphalt instead of the grass strip. The summit plateau (TEMPLE_MOUNTAIN.peakY) is flat within
 * plateauR, the platform stays inside it.
 */
export function buildTb7TurnPlatform(): THREE.Mesh {
  const geo = new THREE.CircleGeometry(TB7_PLATFORM_RADIUS, 48);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: '#4a4a4a', roughness: 0.9, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(TB7_TURN_CENTRE.x, TEMPLE_MOUNTAIN.peakY + 0.075, TB7_TURN_CENTRE.z);
  mesh.name = 'tb7_turn_platform';
  mesh.receiveShadow = true;
  return mesh;
}
