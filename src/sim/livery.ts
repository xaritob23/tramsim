import * as THREE from 'three';
import type { LiveryPattern, TramId, TramLivery, TramSpec } from '../types';

const STORAGE_SAVED_KEY = 'tramsim_custom_liveries_v1';
const STORAGE_ACTIVE_KEY = 'tramsim_active_livery_map_v1';

export const LIVERY_PATTERNS: { id: LiveryPattern; label: string }[] = [
  { id: 'classic', label: 'Классика' },
  { id: 'twotone', label: 'Два тона' },
  { id: 'diagonal', label: 'Диагональ' },
  { id: 'wave', label: 'Волна' },
  { id: 'checkered', label: 'Шашка' },
];

export const BUILT_IN_LIVERIES: TramLivery[] = [
  {
    id: 'ktz_steel',
    name: 'КТЗ Сталь',
    primary: '#2a4d62',
    secondary: '#e1e4e6',
    stripe: '#e58822',
    roof: '#474f56',
    pattern: 'classic',
  },
  {
    id: 'ktc_heritage',
    name: 'КТК Ретро',
    primary: '#8f3024',
    secondary: '#e8dcc2',
    stripe: '#c9942e',
    roof: '#524b44',
    pattern: 'twotone',
  },
  {
    id: 'forest_pine',
    name: 'Хвойный',
    primary: '#264d3b',
    secondary: '#dce3d5',
    stripe: '#c9a63c',
    roof: '#3b423c',
    pattern: 'wave',
  },
  {
    id: 'baltica_express',
    name: 'Экспресс',
    primary: '#1f3b73',
    secondary: '#edf1f7',
    stripe: '#d93829',
    roof: '#3d4554',
    pattern: 'diagonal',
  },
  {
    id: 'amber_depot',
    name: 'Графит',
    primary: '#2b3036',
    secondary: '#454c54',
    stripe: '#f09c26',
    roof: '#22262b',
    pattern: 'diagonal',
  },
  {
    id: 'terracotta_city',
    name: 'Терракота',
    primary: '#a84a2a',
    secondary: '#f0e6d2',
    stripe: '#29575c',
    roof: '#4c4640',
    pattern: 'checkered',
  },
];

export function getDefaultLivery(spec: TramSpec): TramLivery {
  const defaultRoof =
    spec.id === 'tk04'
      ? '#9ca5ae'
      : spec.id === 'stk002' || spec.id === 'stk002_dirty'
        ? '#474f56'
        : spec.id === 'sv04'
          ? '#3f3d38'
          : '#5a544b';
  return {
    id: `factory_${spec.id}`,
    name: 'Заводской',
    primary: spec.swatchPrimary,
    secondary: spec.swatchSecondary,
    stripe: spec.swatchStripe,
    roof: defaultRoof,
    pattern: 'classic',
    fleetNumber: spec.fleetNumbers[0] ?? '001',
  };
}

export function loadSavedLiveries(): TramLivery[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_SAVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.id === 'string' && typeof x.primary === 'string')
      .map((x) => ({
        id: String(x.id),
        name: String(x.name || 'Свой окрас').slice(0, 24),
        primary: sanitizeHex(x.primary, '#2a4d62'),
        secondary: sanitizeHex(x.secondary, '#e1e4e6'),
        stripe: sanitizeHex(x.stripe, '#e58822'),
        roof: sanitizeHex(x.roof, '#474f56'),
        pattern: isPattern(x.pattern) ? x.pattern : 'classic',
        fleetNumber: x.fleetNumber ? String(x.fleetNumber).slice(0, 6) : undefined,
        isCustom: true,
      }));
  } catch {
    return [];
  }
}

export function saveCustomLivery(livery: TramLivery): TramLivery[] {
  const existing = loadSavedLiveries().filter((l) => l.id !== livery.id);
  const next: TramLivery[] = [
    ...existing,
    {
      ...livery,
      name: (livery.name || 'Свой окрас').trim().slice(0, 24),
      primary: sanitizeHex(livery.primary, '#2a4d62'),
      secondary: sanitizeHex(livery.secondary, '#e1e4e6'),
      stripe: sanitizeHex(livery.stripe, '#e58822'),
      roof: sanitizeHex(livery.roof, '#474f56'),
      isCustom: true,
    },
  ].slice(-18);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore quota / private-mode errors
  }
  return next;
}

export function deleteCustomLivery(id: string): TramLivery[] {
  const next = loadSavedLiveries().filter((l) => l.id !== id);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  return next;
}

export function loadActiveLiveryMap(): Partial<Record<TramId, TramLivery>> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_ACTIVE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveActiveLiveryMap(map: Partial<Record<TramId, TramLivery>>): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_ACTIVE_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore
  }
}

export function makeRandomLivery(): TramLivery {
  const primaries = ['#214b63', '#8c2d23', '#24523b', '#363b42', '#1d3c75', '#6b2c52', '#9c541f', '#24595e', '#4d3a2c'];
  const secondaries = ['#e8ebed', '#ece3d0', '#d8e0d8', '#dce3ec', '#3e444c', '#f2e8c9', '#cfd4d8'];
  const stripes = ['#e88a20', '#d9362b', '#e5b832', '#32a88c', '#f0f3f5', '#2a9fd6', '#c74c24', '#86c440'];
  const roofs = ['#40474e', '#4e4842', '#2d3238', '#5c5852', '#394542'];
  const pats: LiveryPattern[] = ['classic', 'twotone', 'diagonal', 'wave', 'checkered'];
  const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
  return {
    id: `custom_${Date.now().toString(36)}`,
    name: 'Новый окрас',
    primary: pick(primaries),
    secondary: pick(secondaries),
    stripe: pick(stripes),
    roof: pick(roofs),
    pattern: pick(pats),
  };
}

function isPattern(v: unknown): v is LiveryPattern {
  return v === 'classic' || v === 'twotone' || v === 'diagonal' || v === 'wave' || v === 'checkered';
}

function sanitizeHex(v: unknown, fallback: string): string {
  if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim())) return v.trim().toLowerCase();
  return fallback;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  return [c, ctx];
}

function makeFallbackTex(hex: string, srgb = true): THREE.DataTexture {
  const col = new THREE.Color(hex);
  const data = new Uint8Array([
    Math.round(col.r * 255),
    Math.round(col.g * 255),
    Math.round(col.b * 255),
    255,
  ]);
  const t = new THREE.DataTexture(data, 1, 1);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Paint realistic monsoon mud splatter, silt streaks & weathered grime onto a 2D canvas */
export function paintDirtOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  intensity = 1.0,
  bottomHeavy = true
): void {
  const rng = mulberry32(seed);
  ctx.save();

  // 1. Thick lower-body road-mud gradient rising from skirt / rail splash zone
  if (bottomHeavy) {
    const grad = ctx.createLinearGradient(0, h * 0.24, 0, h);
    grad.addColorStop(0.0, 'rgba(68, 54, 38, 0)');
    grad.addColorStop(0.45, `rgba(74, 58, 40, ${0.22 * intensity})`);
    grad.addColorStop(0.76, `rgba(60, 46, 31, ${0.62 * intensity})`);
    grad.addColorStop(1.0, `rgba(41, 31, 20, ${0.88 * intensity})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle upper drip haze along window sill / roofline
    const topGrad = ctx.createLinearGradient(0, 0, 0, h * 0.28);
    topGrad.addColorStop(0, `rgba(44, 38, 30, ${0.38 * intensity})`);
    topGrad.addColorStop(1, 'rgba(44, 38, 30, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, w, h * 0.3);
  } else {
    ctx.fillStyle = `rgba(58, 48, 36, ${0.28 * intensity})`;
    ctx.fillRect(0, 0, w, h);
  }

  // 2. Dried clay & wheel-arch silt blotches (concentrated around bogie zones u≈0.22 & 0.78)
  const blotchCount = Math.round(95 * intensity);
  for (let i = 0; i < blotchCount; i++) {
    let bx = rng() * w;
    if (bottomHeavy && rng() < 0.42) {
      bx = (rng() < 0.5 ? 0.21 : 0.79) * w + (rng() - 0.5) * w * 0.24;
    }
    const by = bottomHeavy ? h * (0.36 + Math.pow(rng(), 0.7) * 0.64) : rng() * h;
    const rx = (4 + rng() * 24) * (w / 512);
    const ry = (3 + rng() * 14) * (h / 256);
    const tone = rng();
    const color =
      tone < 0.4
        ? `rgba(56, 42, 27, ${0.18 + rng() * 0.28 * intensity})`
        : tone < 0.75
          ? `rgba(92, 74, 52, ${0.16 + rng() * 0.26 * intensity})`
          : `rgba(116, 98, 74, ${0.12 + rng() * 0.2 * intensity})`;
    const rot = (rng() - 0.5) * 0.8;
    ctx.fillStyle = color;
    const offsets = [-w, 0, w];
    const yOffsets = bottomHeavy ? [0] : [-h, 0, h];
    for (const ox of offsets) {
      if (bx + ox + rx < 0 || bx + ox - rx > w) continue;
      for (const oy of yOffsets) {
        if (by + oy + ry < 0 || by + oy - ry > h) continue;
        ctx.beginPath();
        ctx.ellipse(bx + ox, by + oy, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 3. Fine sharp mud-splash speckles
  const speckCount = Math.round(420 * intensity);
  for (let i = 0; i < speckCount; i++) {
    const sx = rng() * w;
    const sy = bottomHeavy ? h * (0.32 + Math.pow(rng(), 0.55) * 0.68) : rng() * h;
    const r = (0.6 + rng() * 2.1) * (w / 512);
    ctx.fillStyle =
      rng() < 0.6
        ? `rgba(38, 28, 18, ${0.28 + rng() * 0.42 * intensity})`
        : `rgba(104, 86, 62, ${0.22 + rng() * 0.32 * intensity})`;
    ctx.fillRect(sx, sy, r, r * (0.8 + rng() * 1.1));
  }

  // 4. Vertical rain-runoff grime streaks dripping from top & window corners
  const streakCount = Math.round(52 * intensity);
  for (let i = 0; i < streakCount; i++) {
    const sx = rng() * w;
    const sy = rng() * h * 0.35;
    const len = h * (0.22 + rng() * 0.68);
    const sw = (0.9 + rng() * 2.4) * (w / 512);
    const sg = ctx.createLinearGradient(0, sy, 0, sy + len);
    sg.addColorStop(0, `rgba(36, 30, 24, ${0.32 * intensity})`);
    sg.addColorStop(0.55, `rgba(52, 43, 33, ${0.18 * intensity})`);
    sg.addColorStop(1, 'rgba(52, 43, 33, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(sx, sy, sw, len);
  }

  ctx.restore();
}

/**
 * Generates a crisp painted body-side texture for the given livery pattern.
 * When `dirty` is true, composites authentic dried mud splatter & rain streaks on top!
 */
export function buildLiverySideTexture(
  livery: TramLivery,
  dirty: boolean,
  seed = 101,
  maxAniso = 4
): THREE.Texture {
  const pair = makeCanvas(512, 256);
  if (!pair) return makeFallbackTex(livery.primary);
  const [canvas, ctx] = pair;
  const w = canvas.width;
  const h = canvas.height;

  // Base fill
  ctx.fillStyle = livery.primary;
  ctx.fillRect(0, 0, w, h);

  switch (livery.pattern) {
    case 'classic': {
      // Lower skirt shadow tint + crisp horizontal waist stripe
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0, h * 0.8, w, h * 0.2);
      ctx.fillStyle = livery.stripe;
      ctx.fillRect(0, h * 0.14, w, h * 0.16);
      ctx.fillStyle = livery.secondary;
      ctx.fillRect(0, h * 0.31, w, h * 0.045);
      break;
    }
    case 'twotone': {
      ctx.fillStyle = livery.secondary;
      ctx.fillRect(0, 0, w, h * 0.44);
      ctx.fillStyle = livery.stripe;
      ctx.fillRect(0, h * 0.41, w, h * 0.11);
      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(0, h * 0.82, w, h * 0.18);
      break;
    }
    case 'diagonal': {
      // Bold slanted express chevron flashes at both ends
      ctx.fillStyle = livery.secondary;
      ctx.beginPath();
      ctx.moveTo(w * 0.18, 0);
      ctx.lineTo(w * 0.82, 0);
      ctx.lineTo(w * 0.72, h * 0.56);
      ctx.lineTo(w * 0.28, h * 0.56);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = livery.stripe;
      ctx.beginPath();
      ctx.moveTo(w * 0.08, h);
      ctx.lineTo(w * 0.24, 0);
      ctx.lineTo(w * 0.31, 0);
      ctx.lineTo(w * 0.15, h);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(w * 0.92, h);
      ctx.lineTo(w * 0.76, 0);
      ctx.lineTo(w * 0.69, 0);
      ctx.lineTo(w * 0.85, h);
      ctx.closePath();
      ctx.fill();

      ctx.fillRect(0, h * 0.56, w, h * 0.075);
      break;
    }
    case 'wave': {
      // Mathematically periodic sinusoid so horizontal RepeatWrapping is 100% seamless across every panel!
      const waveY = (x: number) => h * (0.4 + 0.17 * Math.sin((x / w) * Math.PI * 2));
      ctx.fillStyle = livery.secondary;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      for (let x = w; x >= 0; x -= 8) ctx.lineTo(x, waveY(x));
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = livery.stripe;
      ctx.lineWidth = h * 0.11;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 8) {
        if (x === 0) ctx.moveTo(x, waveY(x));
        else ctx.lineTo(x, waveY(x));
      }
      ctx.stroke();
      break;
    }
    case 'checkered': {
      // Tile represents 4.0 m × ~0.80 m (5:1 physical aspect) -> 16 px wide × 40 px tall = true 12.5×12.5 cm square!
      // 512 / 16 = 32 (even) -> perfectly seamless when repeating across sides, doors, pillars & ends!
      const cellW = 16;
      const cellH = 40;
      const y0 = Math.round(h * 0.24);
      ctx.fillStyle = livery.secondary;
      ctx.fillRect(0, 0, w, y0 + 2);
      for (let row = 0; row < 2; row++) {
        for (let x = 0; x < w; x += cellW) {
          ctx.fillStyle = (Math.floor(x / cellW) + row) % 2 === 0 ? livery.stripe : livery.secondary;
          ctx.fillRect(x, y0 + row * cellH, cellW, cellH);
        }
      }
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, h * 0.82, w, h * 0.18);
      break;
    }
  }

  // Subtle vertical body-panel seams for crisp metallic realism
  ctx.strokeStyle = 'rgba(12, 16, 20, 0.16)';
  ctx.lineWidth = 1.2;
  for (let i = 1; i < 8; i++) {
    const x = (i / 8) * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  // Light subtle top/bottom shading
  const sheen = ctx.createLinearGradient(0, 0, 0, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.08)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  if (dirty) {
    paintDirtOverlay(ctx, w, h, seed, 1.12, true);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = livery.pattern === 'diagonal' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

export interface BodyLiveryUVOpts {
  /** World-carbody vertical span of the lower painted belt (m) */
  yMin: number;
  yMax: number;
  /** Full carbody length along Z (m) — used by full-body non-repeating patterns like 'diagonal' */
  carLength: number;
  /** Full carbody width along X (m) — used when wrapping corners */
  carWidth: number;
  pattern: LiveryPattern;
  /** Optional constant carbody-local position offset (e.g. closed door leaf origin) */
  offsetX?: number;
  offsetY?: number;
  offsetZ?: number;
  /** Optional rotation around Y applied to local geometry before projection (rad) */
  rotY?: number;
  /** Optional rotation around X applied to local geometry before projection (rad) */
  rotX?: number;
}

/**
 * Reprojects a mesh geometry's UVs into true physical carbody coordinates (meters)
 * so checkered squares, waves, stripes and diagonal flashes have IDENTICAL scale
 * and vertical alignment on long sidewalls, short between-door panels, doors & ends!
 */
export function applyBodyLiveryUVs(mesh: THREE.Mesh, opts: BodyLiveryUVOpts): void {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  if (!pos) return;
  let norm = geo.getAttribute('normal');
  if (!norm) {
    geo.computeVertexNormals();
    norm = geo.getAttribute('normal');
  }
  const uvArr = new Float32Array(pos.count * 2);
  const ySpan = Math.max(0.05, opts.yMax - opts.yMin);
  const ox = opts.offsetX ?? mesh.position.x;
  const oy = opts.offsetY ?? mesh.position.y;
  const oz = opts.offsetZ ?? mesh.position.z;
  const rx = opts.rotX ?? mesh.rotation.x;
  const ry = opts.rotY ?? mesh.rotation.y;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const tileLen = opts.pattern === 'wave' ? 6.4 : 4.0;
  const hL = opts.carLength * 0.5;
  const hW = Math.max(0.4, opts.carWidth * 0.5);

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const ly = pos.getY(i);
    const lz = pos.getZ(i);
    // Apply XYZ rotation (X then Y, matching standard Three.js Euler 'XYZ' with rz=0)
    const y1 = ly * cx - lz * sx;
    const z1 = ly * sx + lz * cx;
    const wx = lx * cy + z1 * sy + ox;
    const wy = y1 + oy;
    const wz = -lx * sy + z1 * cy + oz;

    const nlx = norm ? norm.getX(i) : 1;
    const nly = norm ? norm.getY(i) : 0;
    const nlz = norm ? norm.getZ(i) : 0;
    const ny1 = nly * cx - nlz * sx;
    const nz1 = nly * sx + nlz * cx;
    const nx = nlx * cy + nz1 * sy;
    const ny = ny1;
    const nz = -nlx * sy + nz1 * cy;

    const v = THREE.MathUtils.clamp((wy - opts.yMin) / ySpan, 0.002, 0.998);
    let u = 0.5;
    if (Math.abs(ny) <= 0.72) {
      const isSide = Math.abs(nx) >= Math.abs(nz) * 0.85;
      if (opts.pattern === 'diagonal') {
        if (isSide) {
          u = THREE.MathUtils.clamp((wz + hL) / opts.carLength, 0.002, 0.998);
        } else {
          // Wrap end aprons smoothly into the outer corner ends of the diagonal motif
          const cornerFrac = THREE.MathUtils.clamp(1 - Math.abs(wx) / hW, 0, 1);
          u = 0.015 + cornerFrac * 0.06;
        }
      } else {
        // Continuous perimeter-like physical metric coordinate around the carbody (meters)
        const metricCoord = isSide ? (nx >= 0 ? wz : -wz) : (nz >= 0 ? hL + (hW - wx) : -hL - (hW - wx));
        u = metricCoord / tileLen;
      }
    }
    uvArr[i * 2] = u;
    uvArr[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  mesh.userData.hasMetricUV = true;
}

export interface MetricUVRule {
  mats: Set<THREE.Material>;
  /** Horizontal (or X) meters per texture repeat */
  tileU: number;
  /** Vertical (or Z on horizontal surfaces) meters per texture repeat */
  tileV?: number;
  /** Optional clamped vertical band mapping in carbody local Y (preserves bottom road-splash band!) */
  yMin?: number;
  yMax?: number;
  vMin?: number;
  vMax?: number;
}

/**
 * Re-projects UVs of every mesh matching a rule into true physical carbody-space meters
 * so grime, mud, and rust textures NEVER stretch differently across long sidewalls, narrow
 * pillars, door leaves, end masks, or roof panels. Clones shared geometries before mutating.
 */
export function applyCarMetricUVs(root: THREE.Object3D, rules: MetricUVRule[]): void {
  if (rules.length === 0) return;
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const mRel = new THREE.Matrix4();
  const nMat = new THREE.Matrix3();
  const vp = new THREE.Vector3();
  const vn = new THREE.Vector3();
  const seenGeos = new Set<THREE.BufferGeometry>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData.hasMetricUV || obj.userData.isLightEffect) return;
    if (Array.isArray(obj.material)) return;
    const mat = obj.material;
    const rule = rules.find((r) => r.mats.has(mat));
    if (!rule) return;

    let geo = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    if (seenGeos.has(geo)) {
      geo = geo.clone();
      obj.geometry = geo;
    }
    seenGeos.add(geo);
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const norm = geo.getAttribute('normal');

    mRel.multiplyMatrices(invRoot, obj.matrixWorld);
    nMat.getNormalMatrix(mRel);
    const uvArr = new Float32Array(pos.count * 2);
    const tileU = Math.max(0.1, rule.tileU);
    const tileV = Math.max(0.1, rule.tileV ?? tileU);
    const hasYBand = rule.yMin !== undefined && rule.yMax !== undefined;
    const ySpan = hasYBand ? Math.max(0.05, rule.yMax! - rule.yMin!) : 1;
    const vMin = rule.vMin ?? 0.002;
    const vMax = rule.vMax ?? 0.998;

    for (let i = 0; i < pos.count; i++) {
      vp.fromBufferAttribute(pos, i).applyMatrix4(mRel);
      vn.fromBufferAttribute(norm, i).applyMatrix3(nMat).normalize();
      let u: number;
      let v: number;
      if (Math.abs(vn.y) > 0.72) {
        u = vp.x / tileU;
        v = vp.z / tileV;
      } else {
        const isSide = Math.abs(vn.x) >= Math.abs(vn.z) * 0.85;
        u = (isSide ? (vn.x >= 0 ? vp.z : -vp.z) : vp.x) / tileU;
        if (hasYBand) {
          const t = THREE.MathUtils.clamp((vp.y - rule.yMin!) / ySpan, 0, 1);
          v = THREE.MathUtils.lerp(vMin, vMax, t);
        } else {
          v = vp.y / tileV;
        }
      }
      uvArr[i * 2] = u;
      uvArr[i * 2 + 1] = v;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    obj.userData.hasMetricUV = true;
  });
}

/** Generates a solid-tinted roof or nose texture with optional soot / grime & mud splatter */
export function buildWeatheredPanelTexture(
  baseHex: string,
  dirty: boolean,
  mode: 'roof' | 'nose' | 'upper',
  seed: number,
  maxAniso = 4
): THREE.Texture {
  const pair = makeCanvas(256, 256);
  if (!pair) return makeFallbackTex(baseHex);
  const [canvas, ctx] = pair;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  if (dirty) {
    if (mode === 'roof') {
      paintDirtOverlay(ctx, 256, 256, seed, 1.05, false);
      // Uniform subtle carbon-soot wash (no single central disc so RepeatWrapping never looks polka-dotted!)
      ctx.fillStyle = 'rgba(34, 29, 24, 0.24)';
      ctx.fillRect(0, 0, 256, 256);
    } else if (mode === 'nose') {
      paintDirtOverlay(ctx, 256, 256, seed + 17, 1.25, true);
    } else {
      paintDirtOverlay(ctx, 256, 256, seed + 31, 0.65, false);
    }
  } else {
    // Subtle clean factory metallic speckle/gradient
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(255,255,255,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0.06)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = mode === 'nose' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

/**
 * Generates a translucent dust/mud windshield overlay texture with TWO crisp wiped arcs
 * where the twin windscreen wipers sweep cleanly across the glass!
 */
export function buildDirtyWindshieldTexture(maxAniso = 4, withWipers = true): THREE.Texture {
  const pair = makeCanvas(512, 256);
  if (!pair) {
    const data = new Uint8Array([90, 76, 58, 0]);
    const t = new THREE.DataTexture(data, 1, 1);
    t.needsUpdate = true;
    return t;
  }
  const [canvas, ctx] = pair;
  const w = canvas.width;
  const h = canvas.height;
  const rng = mulberry32(4049);

  // Dusty film around perimeter & bottom of glass
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(92, 78, 58, 0.56)');
  g.addColorStop(0.28, 'rgba(102, 88, 66, 0.36)');
  g.addColorStop(0.75, 'rgba(96, 80, 58, 0.48)');
  g.addColorStop(1, 'rgba(66, 52, 36, 0.72)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Fine dried mud droplets
  for (let i = 0; i < 280; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.8 + rng() * 2.6;
    ctx.fillStyle = `rgba(72, 56, 38, ${0.22 + rng() * 0.38})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  if (withWipers) {
    // Cut out two clean wiped fan sectors from bottom-left & bottom-right wiper pivots (front windshield only!)
    ctx.globalCompositeOperation = 'destination-out';
    const wipePivot = (px: number, py: number, rIn: number, rOut: number, a0: number, a1: number) => {
      ctx.beginPath();
      ctx.arc(px, py, rOut, a0, a1);
      ctx.arc(px, py, rIn, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0,0,0,0.92)';
      ctx.fill();
    };
    wipePivot(w * 0.30, h * 0.98, 22, 205, -Math.PI * 0.88, -Math.PI * 0.22);
    wipePivot(w * 0.72, h * 0.98, 22, 205, -Math.PI * 0.78, -Math.PI * 0.12);

    // Faint muddy rim lines at the outer edge of each wiper arc
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(72, 58, 40, 0.48)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(w * 0.30, h * 0.98, 205, -Math.PI * 0.88, -Math.PI * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w * 0.72, h * 0.98, 205, -Math.PI * 0.78, -Math.PI * 0.12);
    ctx.stroke();
  } else {
    // Rear window has no wipers: subtle vertical rain-runoff streaks & slightly clearer upper center
    for (let i = 0; i < 48; i++) {
      const sx = rng() * w;
      const sy = rng() * h * 0.35;
      const sl = h * (0.28 + rng() * 0.55);
      ctx.strokeStyle = `rgba(68, 54, 38, ${0.14 + rng() * 0.22})`;
      ctx.lineWidth = 1.0 + rng() * 2.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (rng() - 0.5) * 6, Math.min(h, sy + sl));
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'destination-out';
    const rg = ctx.createRadialGradient(w * 0.5, h * 0.42, 24, w * 0.5, h * 0.42, w * 0.42);
    rg.addColorStop(0, 'rgba(0,0,0,0.42)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}
