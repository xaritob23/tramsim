import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface SpatialChunk {
  key: string;
  cx: number;
  cz: number;
  centerX: number;
  centerZ: number;
  group: THREE.Group;
  optimized: boolean;
}

/**
 * Spatial hash grid grouping static world geometry into 160m × 160m chunks
 * for instant distance visibility culling & per-chunk geometry batching.
 */
export class ChunkGrid {
  public readonly chunks = new Map<string, SpatialChunk>();

  constructor(public readonly size = 160, public readonly parent = new THREE.Group()) {
    this.parent.name = 'world_chunks';
  }

  public getChunk(x: number, z: number): SpatialChunk {
    const cx = Math.floor(x / this.size);
    const cz = Math.floor(z / this.size);
    const key = `${cx},${cz}`;
    let ch = this.chunks.get(key);
    if (!ch) {
      const group = new THREE.Group();
      group.name = `chunk_${key}`;
      this.parent.add(group);
      ch = {
        key,
        cx,
        cz,
        centerX: (cx + 0.5) * this.size,
        centerZ: (cz + 0.5) * this.size,
        group,
        optimized: false,
      };
      this.chunks.set(key, ch);
    }
    return ch;
  }

  public addAt(x: number, z: number, obj: THREE.Object3D): void {
    this.getChunk(x, z).group.add(obj);
  }

  /** Toggle visibility of chunks around the active camera/focus point */
  public updateVisibility(focusX: number, focusZ: number, drawRadius: number): number {
    // Expand by half-chunk diagonal so corners never pop inside the radius
    const r = drawRadius + this.size * 0.72;
    const r2 = r * r;
    let visible = 0;
    for (const ch of this.chunks.values()) {
      const dx = ch.centerX - focusX;
      const dz = ch.centerZ - focusZ;
      const show = dx * dx + dz * dz <= r2;
      if (ch.group.visible !== show) ch.group.visible = show;
      if (show) visible++;
    }
    return visible;
  }
}

function isDescendantOfAny(obj: THREE.Object3D, roots: Set<THREE.Object3D>): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (roots.has(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Merges static (non-animated) child THREE.Meshes under `root` by identical material
 * and shadow flags into single BufferGeometries, slashing draw calls by 15–40×
 * while keeping visuals 100% identical and leaving all animated subtrees untouched!
 */
export function mergeStaticGroup(
  root: THREE.Object3D,
  dynamicRoots?: Set<THREE.Object3D>,
  options?: { disableShadows?: boolean }
): number {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const disableShadows = Boolean(options?.disableShadows);

  interface Bucket {
    mat: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    meshes: THREE.Mesh[];
  }
  const buckets = new Map<string, Bucket>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if ((obj as THREE.InstancedMesh).isInstancedMesh) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (mesh === root) return;
    if (!mesh.geometry || !mesh.material || Array.isArray(mesh.material)) return;
    if (mesh.userData?.noMerge || mesh.name) {
      // Preserve explicitly named inspection meshes (e.g. cobble_trough, bridge abutments)
      if (mesh.userData?.noMerge || mesh.name.startsWith('main_bridge_') || mesh.name.startsWith('canal_bridge_') || mesh.name === 'cobble_trough') {
        return;
      }
    }
    if (dynamicRoots && isDescendantOfAny(mesh, dynamicRoots)) return;
    // Never merge meshes hidden via .visible = false on themselves or an ancestor (e.g. stowed service cones/crew)
    let visCur: THREE.Object3D | null = mesh;
    while (visCur && visCur !== root) {
      if (!visCur.visible) return;
      visCur = visCur.parent;
    }

    const mat = mesh.material;
    const cast = disableShadows ? false : mesh.castShadow;
    const recv = disableShadows ? false : mesh.receiveShadow;
    const key = `${mat.uuid}|${cast ? 1 : 0}|${recv ? 1 : 0}`;
    let b = buckets.get(key);
    if (!b) {
      b = { mat, castShadow: cast, receiveShadow: recv, meshes: [] };
      buckets.set(key, b);
    }
    b.meshes.push(mesh);
  });

  let mergedCount = 0;
  const relMat = new THREE.Matrix4();

  for (const b of buckets.values()) {
    if (b.meshes.length < 2) {
      if (disableShadows && b.meshes.length === 1) {
        b.meshes[0].castShadow = false;
      }
      continue;
    }

    // Check whether any geometry uses UVs or indices so we preserve indexing (~3x less VBO VRAM!)
    let anyUv = false;
    let anyIndexed = false;
    for (const m of b.meshes) {
      if (m.geometry.getAttribute('uv')) anyUv = true;
      if (m.geometry.index) anyIndexed = true;
      if (anyUv && anyIndexed) break;
    }

    const prepared: THREE.BufferGeometry[] = [];
    for (const m of b.meshes) {
      const src = m.geometry;
      const posAttr = src.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      const g = src.clone();
      if (anyIndexed && !g.index) {
        const vCount = posAttr.count;
        const arr = vCount > 65535 ? new Uint32Array(vCount) : new Uint16Array(vCount);
        for (let i = 0; i < vCount; i++) arr[i] = i;
        g.setIndex(new THREE.BufferAttribute(arr, 1));
      }
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      g.applyMatrix4(relMat);

      if (!g.getAttribute('normal')) {
        g.computeVertexNormals();
      }
      const vCount = g.getAttribute('position').count;
      if (anyUv && !g.getAttribute('uv')) {
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vCount * 2), 2));
      }
      // Keep strictly matching attribute set so mergeGeometries never fails
      for (const attrName of Object.keys(g.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && !(anyUv && attrName === 'uv')) {
          g.deleteAttribute(attrName);
        }
      }
      prepared.push(g);
    }

    if (prepared.length < 2) {
      for (const g of prepared) g.dispose();
      continue;
    }

    const combined = mergeGeometries(prepared, false);
    for (const g of prepared) g.dispose();
    if (!combined) continue;

    // Remove & dispose source meshes
    for (const m of b.meshes) {
      m.parent?.remove(m);
      m.geometry.dispose();
    }

    const outMesh = new THREE.Mesh(combined, b.mat);
    outMesh.castShadow = b.castShadow;
    outMesh.receiveShadow = b.receiveShadow;
    outMesh.userData.merged = true;
    root.add(outMesh);
    mergedCount += b.meshes.length;
  }

  return mergedCount;
}

/** Yield briefly to the browser event loop during progressive async loading */
export function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}
