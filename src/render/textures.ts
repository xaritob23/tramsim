import * as THREE from 'three';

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

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function configRepeat(
  canvas: HTMLCanvasElement,
  rx: number,
  ry: number,
  isColor: boolean,
  maxAniso: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export interface PBRSet {
  map: THREE.CanvasTexture;
  bumpMap?: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

export interface TextureLibrary {
  asphalt: PBRSet;
  cobble: PBRSet;
  grass: PBRSet;
  bridgeDeck: PBRSet;
  sidewalk: THREE.CanvasTexture;
  ground: THREE.CanvasTexture;
  masonry: THREE.CanvasTexture;
  bridgeSteel: PBRSet;
  rustMetal: THREE.CanvasTexture;
  railTop: THREE.CanvasTexture;
  sleeperWood: THREE.CanvasTexture;
  corrugatedTin: THREE.CanvasTexture;
  facades: PBRSet[];
  stationFacade: PBRSet;
  warehouseFacade: PBRSet;
  weedTuft: THREE.CanvasTexture;
  puddle: THREE.CanvasTexture;
  water: THREE.CanvasTexture;
  tramGrime: THREE.CanvasTexture;
  salonFloor: THREE.CanvasTexture;
  stkEmblem: THREE.CanvasTexture;
  stkDisplay: THREE.CanvasTexture;
  forestFloor: THREE.CanvasTexture;
  dispose: () => void;
}

function drawNoiseDots(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  count: number,
  rng: () => number,
  minSize: number,
  maxSize: number,
  colorFn: () => string
): void {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colorFn();
    const s = minSize + rng() * (maxSize - minSize);
    ctx.fillRect(rng() * w, rng() * h, s, s * (0.6 + rng() * 0.9));
  }
}

function drawCrack(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  steps: number,
  stepLen: number,
  rng: () => number,
  width: number,
  color: string
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  let x = x0;
  let y = y0;
  let ang = rng() * Math.PI * 2;
  ctx.moveTo(x, y);
  for (let i = 0; i < steps; i++) {
    ang += (rng() - 0.5) * 1.15;
    x += Math.cos(ang) * stepLen;
    y += Math.sin(ang) * stepLen;
    ctx.lineTo(x, y);
    if (rng() < 0.14 && steps > 6) {
      ctx.stroke();
      drawCrack(ctx, x, y, Math.floor(steps * 0.4), stepLen * 0.75, rng, width * 0.65, color);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
    }
  }
  ctx.stroke();
}

function buildAsphalt(aniso: number): PBRSet {
  const S = 512;
  const rng = mulberry32(101);
  const [c, ctx] = makeCanvas(S, S);
  const [bc, bctx] = makeCanvas(S, S);
  const [rc, rctx] = makeCanvas(S, S);

  ctx.fillStyle = '#3d3b37';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, S, S);

  // Uneven dusty patches & older darker tar repairs
  for (let i = 0; i < 18; i++) {
    const px = rng() * S;
    const py = rng() * S;
    const pw = 40 + rng() * 140;
    const ph = 35 + rng() * 130;
    const isPatch = rng() < 0.45;
    ctx.fillStyle = isPatch
      ? `rgba(${34 + rng() * 18}, ${33 + rng() * 16}, ${30 + rng() * 14}, ${0.4 + rng() * 0.35})`
      : `rgba(${96 + rng() * 35}, ${88 + rng() * 28}, ${70 + rng() * 22}, ${0.14 + rng() * 0.18})`;
    ctx.fillRect(px, py, pw, ph);
    if (isPatch) {
      rctx.fillStyle = 'rgba(130,130,130,0.45)';
      rctx.fillRect(px, py, pw, ph);
      bctx.fillStyle = 'rgba(160,160,160,0.35)';
      bctx.fillRect(px, py, pw, ph);
    }
  }

  // Coarse aggregate grit
  drawNoiseDots(ctx, S, S, 9000, rng, 1, 2.8, () => {
    const v = 36 + Math.floor(rng() * 68);
    return `rgba(${v + 4},${v + 1},${v - 4},${0.25 + rng() * 0.45})`;
  });
  drawNoiseDots(bctx, S, S, 6500, rng, 1, 2.6, () => {
    const v = 60 + Math.floor(rng() * 140);
    return `rgba(${v},${v},${v},0.45)`;
  });

  // Heavy branching cracks
  for (let i = 0; i < 28; i++) {
    const x = rng() * S;
    const y = rng() * S;
    drawCrack(ctx, x, y, 10 + Math.floor(rng() * 16), 9 + rng() * 10, rng, 1.3 + rng() * 1.4, 'rgba(18,16,13,0.78)');
    drawCrack(bctx, x, y, 10 + Math.floor(rng() * 16), 9 + rng() * 10, rng, 1.8, 'rgba(15,15,15,0.85)');
  }

  // Dusty gutter strips near left/right edges
  const gradL = ctx.createLinearGradient(0, 0, 95, 0);
  gradL.addColorStop(0, 'rgba(118,104,78,0.52)');
  gradL.addColorStop(1, 'rgba(118,104,78,0)');
  ctx.fillStyle = gradL;
  ctx.fillRect(0, 0, 95, S);

  const gradR = ctx.createLinearGradient(S, 0, S - 95, 0);
  gradR.addColorStop(0, 'rgba(118,104,78,0.52)');
  gradR.addColorStop(1, 'rgba(118,104,78,0)');
  ctx.fillStyle = gradR;
  ctx.fillRect(S - 95, 0, 95, S);

  // Muddy damp potholes (low roughness -> reflections!)
  for (let i = 0; i < 7; i++) {
    const cx = 60 + rng() * (S - 120);
    const cy = rng() * S;
    const rx = 18 + rng() * 44;
    const ry = 22 + rng() * 58;
    const g = ctx.createRadialGradient(cx, cy, rx * 0.15, cx, cy, Math.max(rx, ry));
    g.addColorStop(0, 'rgba(26,24,20,0.72)');
    g.addColorStop(0.75, 'rgba(42,36,28,0.42)');
    g.addColorStop(1, 'rgba(42,36,28,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();

    const rg = rctx.createRadialGradient(cx, cy, rx * 0.1, cx, cy, Math.max(rx, ry));
    rg.addColorStop(0, 'rgba(18,18,18,0.95)');
    rg.addColorStop(0.7, 'rgba(48,48,48,0.7)');
    rg.addColorStop(1, 'rgba(200,200,200,0)');
    rctx.fillStyle = rg;
    rctx.beginPath();
    rctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    rctx.fill();

    bctx.fillStyle = 'rgba(30,30,30,0.5)';
    bctx.beginPath();
    bctx.ellipse(cx, cy, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2);
    bctx.fill();
  }

  return {
    map: configRepeat(c, 1, 1, true, aniso),
    bumpMap: configRepeat(bc, 1, 1, false, aniso),
    roughnessMap: configRepeat(rc, 1, 1, false, aniso),
  };
}

function buildCobble(aniso: number): PBRSet {
  const S = 512;
  const rng = mulberry32(202);
  const [c, ctx] = makeCanvas(S, S);
  const [bc, bctx] = makeCanvas(S, S);
  const [rc, rctx] = makeCanvas(S, S);

  // Dark muddy mortar base
  ctx.fillStyle = '#2d271e';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#181818';
  bctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#e0e0e0';
  rctx.fillRect(0, 0, S, S);

  const rows = 20;
  const cols = 10;
  const rh = S / rows;
  const cw = S / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + offset + (rng() - 0.5) * 3;
      const y = r * rh + (rng() - 0.5) * 2;
      const w = cw - 4.5 + (rng() - 0.5) * 2;
      const h = rh - 4 + (rng() - 0.5) * 2;
      const missing = rng() < 0.04;
      if (missing) {
        ctx.fillStyle = '#3b3022';
        ctx.fillRect(x, y, w, h);
        continue;
      }
      const shade = 68 + Math.floor(rng() * 52);
      const warm = Math.floor((rng() - 0.4) * 18);
      ctx.fillStyle = `rgb(${shade + warm},${shade + Math.floor(warm * 0.4)},${shade - Math.floor(warm * 0.4)})`;
      ctx.fillRect(x, y, w, h);
      // Slight worn highlight top edge
      ctx.fillStyle = `rgba(210,200,180,${0.08 + rng() * 0.14})`;
      ctx.fillRect(x + 2, y + 2, w - 4, h * 0.35);

      const bv = 135 + Math.floor(rng() * 105);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(x + 1, y + 1, w - 2, h - 2);

      const rv = 85 + Math.floor(rng() * 115);
      rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rctx.fillRect(x, y, w, h);
    }
  }

  // Moss & mud streaks
  drawNoiseDots(ctx, S, S, 1800, rng, 2, 7, () =>
    rng() < 0.5 ? 'rgba(62,74,38,0.28)' : 'rgba(54,40,24,0.34)'
  );

  // Glossy wet patches
  for (let i = 0; i < 6; i++) {
    const cx = rng() * S;
    const cy = rng() * S;
    const rad = 35 + rng() * 65;
    rctx.fillStyle = 'rgba(22,22,22,0.72)';
    rctx.beginPath();
    rctx.arc(cx, cy, rad, 0, Math.PI * 2);
    rctx.fill();
    ctx.fillStyle = 'rgba(22,20,16,0.28)';
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return {
    map: configRepeat(c, 1, 1, true, aniso),
    bumpMap: configRepeat(bc, 1, 1, false, aniso),
    roughnessMap: configRepeat(rc, 1, 1, false, aniso),
  };
}

function buildGrassBed(aniso: number): PBRSet {
  const S = 512;
  const rng = mulberry32(303);
  const [c, ctx] = makeCanvas(S, S);
  const [bc, bctx] = makeCanvas(S, S);

  ctx.fillStyle = '#4e5531';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#787878';
  bctx.fillRect(0, 0, S, S);

  // Patchy muddy earth & crushed ballast
  for (let i = 0; i < 38; i++) {
    ctx.fillStyle =
      rng() < 0.55
        ? `rgba(${78 + rng() * 34},${62 + rng() * 24},${38 + rng() * 18},${0.35 + rng() * 0.45})`
        : `rgba(${64 + rng() * 30},${82 + rng() * 34},${34 + rng() * 18},${0.35 + rng() * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(rng() * S, rng() * S, 18 + rng() * 64, 18 + rng() * 64, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Ballast pebbles & dry grass strokes
  drawNoiseDots(ctx, S, S, 7000, rng, 1.5, 4.5, () => {
    const r = rng();
    if (r < 0.35) return 'rgba(112,108,82,0.55)';
    if (r < 0.7) return 'rgba(60,78,32,0.6)';
    return 'rgba(92,72,46,0.55)';
  });
  drawNoiseDots(bctx, S, S, 6000, rng, 1.5, 4.5, () => {
    const v = 50 + Math.floor(rng() * 165);
    return `rgba(${v},${v},${v},0.55)`;
  });

  return {
    map: configRepeat(c, 1, 1, true, aniso),
    bumpMap: configRepeat(bc, 1, 1, false, aniso),
  };
}

function buildBridgeDeck(aniso: number): PBRSet {
  const S = 512;
  const rng = mulberry32(404);
  const [c, ctx] = makeCanvas(S, S);
  const [bc, bctx] = makeCanvas(S, S);

  ctx.fillStyle = '#393836';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);

  // Subtle longitudinal tire/oil streaks
  for (let i = 0; i < 40; i++) {
    const x = rng() * S;
    ctx.fillStyle = `rgba(20,20,18,${0.08 + rng() * 0.16})`;
    ctx.fillRect(x, 0, 6 + rng() * 20, S);
  }
  // Grit
  drawNoiseDots(ctx, S, S, 5500, rng, 1, 2.5, () => {
    const v = 42 + Math.floor(rng() * 52);
    return `rgba(${v},${v},${v},0.35)`;
  });

  // Transverse expansion steel plates with heavy rust
  for (const y of [4, S / 2]) {
    ctx.fillStyle = '#5c3c28';
    ctx.fillRect(0, y, S, 10);
    ctx.fillStyle = '#252220';
    ctx.fillRect(0, y + 3, S, 4);
    bctx.fillStyle = '#222';
    bctx.fillRect(0, y + 2, S, 6);
    bctx.fillStyle = '#ddd';
    bctx.fillRect(0, y, S, 2);
    bctx.fillRect(0, y + 8, S, 2);
  }

  // Faded broken double yellow center line
  ctx.fillStyle = 'rgba(195,160,72,0.42)';
  ctx.fillRect(S / 2 - 5, 0, 3, S);
  ctx.fillRect(S / 2 + 2, 0, 3, S);

  // Wear scuffs
  for (let i = 0; i < 14; i++) {
    drawCrack(ctx, rng() * S, rng() * S, 8, 12, rng, 1.2, 'rgba(16,15,13,0.6)');
  }

  return {
    map: configRepeat(c, 1, 1, true, aniso),
    bumpMap: configRepeat(bc, 1, 1, false, aniso),
  };
}

function buildSidewalk(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(505);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#7e7667';
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 64) {
    for (let x = 0; x < S; x += 64) {
      const v = 108 + Math.floor(rng() * 34);
      ctx.fillStyle = `rgb(${v},${v - 7},${v - 18})`;
      ctx.fillRect(x + 2, y + 2, 60, 60);
      if (rng() < 0.35) {
        drawCrack(ctx, x + rng() * 50, y + rng() * 50, 5, 9, rng, 1, 'rgba(35,30,24,0.6)');
      }
    }
  }
  drawNoiseDots(ctx, S, S, 1800, rng, 1, 3, () => 'rgba(42,38,30,0.28)');
  return configRepeat(c, 1, 1, true, aniso);
}

function buildMasonry(aniso: number): THREE.CanvasTexture {
  const S = 512;
  const rng = mulberry32(606);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#5a5248';
  ctx.fillRect(0, 0, S, S);

  const rows = 16;
  const cols = 8;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const v = 74 + Math.floor(rng() * 44);
      ctx.fillStyle = `rgb(${v + 8},${v + 2},${v - 6})`;
      ctx.fillRect(col * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
    }
  }
  // Vertical monsoon streaks
  for (let i = 0; i < 65; i++) {
    const x = rng() * S;
    const h = 80 + rng() * 340;
    const g = ctx.createLinearGradient(x, 0, x, h);
    g.addColorStop(0, 'rgba(22,26,18,0.58)');
    g.addColorStop(1, 'rgba(22,26,18,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 3 + rng() * 11, h);
  }
  // Dark damp mossy waterline band at bottom
  const wg = ctx.createLinearGradient(0, S, 0, S - 150);
  wg.addColorStop(0, 'rgba(26,38,24,0.85)');
  wg.addColorStop(1, 'rgba(26,38,24,0)');
  ctx.fillStyle = wg;
  ctx.fillRect(0, S - 150, S, 150);

  return configRepeat(c, 1, 1, true, aniso);
}

function buildBridgeSteel(aniso: number): PBRSet {
  const S = 256;
  const rng = mulberry32(707);
  const [c, ctx] = makeCanvas(S, S);
  const [bc, bctx] = makeCanvas(S, S);

  // Classic faded silver-grey Karna bridge steel with heavy rust
  ctx.fillStyle = '#686b6a';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);

  // Rust patches
  for (let i = 0; i < 28; i++) {
    ctx.fillStyle =
      rng() < 0.65
        ? `rgba(${112 + rng() * 44},${56 + rng() * 28},${28 + rng() * 16},${0.28 + rng() * 0.45})`
        : `rgba(52,48,44,${0.25 + rng() * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(rng() * S, rng() * S, 10 + rng() * 42, 14 + rng() * 58, rng() * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  // Rivet rows
  for (const x of [16, 42, S - 42, S - 16]) {
    for (let y = 12; y < S; y += 22) {
      ctx.fillStyle = 'rgba(30,24,20,0.65)';
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(175,168,160,0.45)';
      ctx.beginPath();
      ctx.arc(x - 1, y - 1, 1.5, 0, Math.PI * 2);
      ctx.fill();
      bctx.fillStyle = '#f0f0f0';
      bctx.beginPath();
      bctx.arc(x, y, 3, 0, Math.PI * 2);
      bctx.fill();
    }
  }
  // Panel seam
  ctx.fillStyle = 'rgba(28,22,18,0.55)';
  ctx.fillRect(0, S / 2 - 1, S, 3);
  return {
    map: configRepeat(c, 1, 1, true, aniso),
    bumpMap: configRepeat(bc, 1, 1, false, aniso),
  };
}

function buildRustMetal(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(808);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#5e321b';
  ctx.fillRect(0, 0, S, S);
  drawNoiseDots(ctx, S, S, 3400, rng, 1.5, 9, () => {
    const r = rng();
    if (r < 0.35) return 'rgba(142,66,28,0.55)';
    if (r < 0.65) return 'rgba(68,36,20,0.55)';
    return 'rgba(105,54,28,0.5)';
  });
  return configRepeat(c, 1, 1, true, aniso);
}

function buildRailTop(aniso: number): THREE.CanvasTexture {
  const W = 128;
  const H = 256;
  const rng = mulberry32(909);
  const [c, ctx] = makeCanvas(W, H);
  // Heavy rusty oxidized flanks
  ctx.fillStyle = '#623118';
  ctx.fillRect(0, 0, W, H);
  // Worn mottled metallic running band in center
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0.0, '#5a2d16');
  g.addColorStop(0.22, '#7c4322');
  g.addColorStop(0.34, '#a6a8a7');
  g.addColorStop(0.5, '#c8cac8');
  g.addColorStop(0.66, '#9c9e9c');
  g.addColorStop(0.78, '#743b1e');
  g.addColorStop(1.0, '#4d2612');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Scratches & rust pitting specks across railhead
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle =
      rng() < 0.48 ? 'rgba(98,48,22,0.42)' : 'rgba(235,235,230,0.28)';
    ctx.fillRect(rng() * W, rng() * H, 1.5 + rng() * 5, 4 + rng() * 24);
  }
  return configRepeat(c, 1, 1, true, aniso);
}

function buildSleeperWood(aniso: number): THREE.CanvasTexture {
  const S = 128;
  const rng = mulberry32(1010);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#3d2c1e';
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 3) {
    ctx.fillStyle = `rgba(${34 + rng() * 44},${24 + rng() * 30},${16 + rng() * 18},0.65)`;
    ctx.fillRect(0, y, S, 2 + rng() * 2);
  }
  drawNoiseDots(ctx, S, S, 280, rng, 1, 4, () => 'rgba(62,76,34,0.35)');
  return configRepeat(c, 1, 1, true, aniso);
}

function buildCorrugatedTin(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(1111);
  const [c, ctx] = makeCanvas(S, S);
  for (let x = 0; x < S; x += 8) {
    const shade = 92 + (x % 16 === 0 ? 22 : -18);
    ctx.fillStyle = `rgb(${shade},${shade - 2},${shade - 5})`;
    ctx.fillRect(x, 0, 8, S);
  }
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = `rgba(${132 + rng() * 36},${62 + rng() * 24},${26 + rng() * 14},${0.25 + rng() * 0.45})`;
    ctx.beginPath();
    ctx.ellipse(rng() * S, rng() * S, 12 + rng() * 38, 18 + rng() * 58, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return configRepeat(c, 1, 1, true, aniso);
}

const SHOP_LABELS = [
  { text: 'CHAI & SWEETS', bg: '#7d2a1f', fg: '#f0dfad' },
  { text: 'BOOK HOUSE', bg: '#204558', fg: '#efe4c5' },
  { text: 'ELECTRIC WORKS', bg: '#b88322', fg: '#1e1913' },
  { text: 'KARNAPUR TEA', bg: '#2b593c', fg: '#f3e7c4' },
  { text: 'MEDICAL STORE', bg: '#dcd4c0', fg: '#96221b' },
  { text: 'XEROX · PRINT', bg: '#2f3d68', fg: '#f2c94c' },
  { text: 'TAILORS · 1962', bg: '#5d3247', fg: '#eee0c2' },
  { text: 'AUTO & TYRE', bg: '#a8471c', fg: '#f5e9c8' },
  { text: 'HARDWARE', bg: '#3e423d', fg: '#e5b84b' },
  { text: 'PRESS & PAPER', bg: '#6e522d', fg: '#f4ebd0' },
  { text: 'NEW HOTEL', bg: '#22595b', fg: '#f2d98b' },
  { text: 'RADIO REPAIR', bg: '#8a3426', fg: '#efe2c0' },
];

function buildCityFacade(
  seed: number,
  baseHex: string,
  trimHex: string,
  shutterHex: string,
  aniso: number,
  options?: { isBrick?: boolean; isStation?: boolean; isWarehouse?: boolean }
): PBRSet {
  const W = 512;
  const H = 512;
  const rng = mulberry32(seed);
  const [c, ctx] = makeCanvas(W, H);
  const [ec, ectx] = makeCanvas(W, H);
  const [bc, bctx] = makeCanvas(W, H);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, W, H);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, W, H);
  bctx.fillStyle = '#909090';
  bctx.fillRect(0, 0, W, H);

  // Broad damp plaster blotches
  for (let i = 0; i < 32; i++) {
    ctx.fillStyle =
      rng() < 0.6
        ? `rgba(38,34,26,${0.08 + rng() * 0.22})`
        : `rgba(218,205,176,${0.08 + rng() * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(rng() * W, rng() * H, 28 + rng() * 90, 24 + rng() * 84, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Optional raw brick courses
  if (options?.isBrick || options?.isStation) {
    ctx.fillStyle = 'rgba(34,18,12,0.22)';
    for (let y = 0; y < H; y += 10) {
      ctx.fillRect(0, y, W, 1.5);
    }
    for (let y = 0; y < H; y += 10) {
      const off = ((y / 10) % 2) * 12;
      for (let x = off; x < W; x += 24) {
        ctx.fillRect(x, y, 1.5, 10);
      }
    }
  } else if (options?.isWarehouse) {
    for (let x = 0; x < W; x += 10) {
      ctx.fillStyle = x % 20 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.16)';
      ctx.fillRect(x, 0, 10, H);
    }
  } else {
    // Peeling plaster patches revealing crumbling terracotta brick underneath!
    for (let i = 0; i < 11; i++) {
      const px = rng() * W;
      const py = rng() * (H * 0.85);
      const pw = 18 + rng() * 58;
      const ph = 14 + rng() * 48;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(px, py, pw * 0.5, ph * 0.5, rng() * 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#7e3d2b';
      ctx.fillRect(px - pw, py - ph, pw * 2, ph * 2);
      ctx.fillStyle = 'rgba(42,20,14,0.45)';
      for (let by = py - ph; by < py + ph; by += 7) {
        ctx.fillRect(px - pw, by, pw * 2, 1.5);
      }
      ctx.restore();
      bctx.fillStyle = 'rgba(45,45,45,0.65)';
      bctx.beginPath();
      bctx.ellipse(px, py, pw * 0.48, ph * 0.48, 0, 0, Math.PI * 2);
      bctx.fill();
    }
  }

  // Horizontal cornice / belt courses between floors
  const floors = options?.isWarehouse ? 2 : 4;
  const floorH = H / floors;
  const cols = options?.isStation ? 6 : options?.isWarehouse ? 3 : 4;
  const colW = W / cols;

  for (let f = 0; f < floors; f++) {
    const fy = f * floorH;
    ctx.fillStyle = trimHex;
    ctx.fillRect(0, fy, W, 10);
    ctx.fillStyle = 'rgba(20,18,14,0.45)';
    ctx.fillRect(0, fy + 10, W, 5);
    bctx.fillStyle = '#e0e0e0';
    bctx.fillRect(0, fy, W, 10);
  }

  // Upper floor windows with green colonial louvered shutters
  for (let f = 0; f < floors - 1; f++) {
    const fy = f * floorH;
    for (let col = 0; col < cols; col++) {
      const cx = col * colW + colW * 0.5;
      const winW = colW * (options?.isWarehouse ? 0.52 : 0.44);
      const winH = floorH * (options?.isWarehouse ? 0.34 : 0.6);
      const wx = cx - winW * 0.5;
      const wy = fy + floorH * 0.24;

      // Moulded trim surround
      ctx.fillStyle = trimHex;
      ctx.fillRect(wx - 6, wy - 6, winW + 12, winH + 14);
      bctx.fillStyle = '#222222';
      bctx.fillRect(wx, wy, winW, winH);

      // Dark interior glass
      const lit = rng() < (options?.isStation ? 0.55 : 0.3);
      ctx.fillStyle = lit ? '#463b2a' : '#1b1d1c';
      ctx.fillRect(wx, wy, winW, winH);
      if (lit) {
        const warm = rng() < 0.72;
        ectx.fillStyle = warm
          ? `rgba(255,${178 + Math.floor(rng() * 38)},${86 + Math.floor(rng() * 36)},0.95)`
          : 'rgba(175,215,198,0.8)';
        ectx.fillRect(wx + 4, wy + 4, winW - 8, winH - 8);
      }

      if (!options?.isWarehouse) {
        // Louvered colonial wooden shutters
        const leftOpen = rng() < 0.65;
        const rightOpen = rng() < 0.65;
        const sw = winW * 0.42;
        const drawShutter = (sx: number, sy: number, w: number, h: number) => {
          ctx.fillStyle = shutterHex;
          ctx.fillRect(sx, sy, w, h);
          ctx.fillStyle = 'rgba(14,22,16,0.45)';
          for (let ly = sy + 4; ly < sy + h - 3; ly += 6) {
            ctx.fillRect(sx + 2, ly, w - 4, 2);
          }
          // Subtle shutter grime/rot
          ctx.fillStyle = 'rgba(56,36,20,0.22)';
          ctx.fillRect(sx, sy + h * 0.7, w, h * 0.3);
        };
        if (leftOpen) drawShutter(wx - sw - 2, wy, sw, winH);
        else drawShutter(wx, wy, winW * 0.5, winH);
        if (rightOpen) drawShutter(wx + winW + 2, wy, sw, winH);
        else drawShutter(wx + winW * 0.5, wy, winW * 0.5, winH);

        // Rusted iron vertical grille bars
        ctx.fillStyle = 'rgba(32,26,22,0.72)';
        for (let bx = wx + 8; bx < wx + winW - 4; bx += 10) {
          ctx.fillRect(bx, wy, 2, winH);
        }
        // Optional AC unit box
        if (rng() < 0.14) {
          ctx.fillStyle = '#aba69a';
          ctx.fillRect(wx + winW * 0.15, wy + winH - 22, winW * 0.7, 22);
          ctx.fillStyle = '#333';
          ctx.fillRect(wx + winW * 0.25, wy + winH - 18, winW * 0.35, 14);
        }
      }

      // Dark mildew drip directly beneath window sill
      const dg = ctx.createLinearGradient(0, wy + winH + 6, 0, wy + winH + 46);
      dg.addColorStop(0, 'rgba(20,25,18,0.62)');
      dg.addColorStop(1, 'rgba(20,25,18,0)');
      ctx.fillStyle = dg;
      ctx.fillRect(wx - 4, wy + winH + 6, winW + 8, 40);
    }
  }

  // Ground floor: gritty shops, rolling shutters & painted boards
  const gy = (floors - 1) * floorH;
  if (options?.isStation) {
    // Tall grand arched entrances
    for (let col = 0; col < cols; col++) {
      const ax = col * colW + 10;
      const aw = colW - 20;
      const ah = floorH - 14;
      ctx.fillStyle = '#241e18';
      ctx.fillRect(ax, gy + 14, aw, ah);
      ctx.fillStyle = '#d8c8a2';
      ctx.fillRect(ax - 4, gy + 12, aw + 8, 7);
      ectx.fillStyle = 'rgba(255,198,118,0.85)';
      ectx.fillRect(ax + 6, gy + 24, aw - 12, ah - 24);
    }
  } else {
    for (let col = 0; col < 2; col++) {
      const sx = col * (W / 2) + 12;
      const sw = W / 2 - 24;
      const sh = floorH - 12;
      // Signboard
      const label = SHOP_LABELS[Math.floor(rng() * SHOP_LABELS.length)];
      if (!options?.isWarehouse) {
        ctx.fillStyle = label.bg;
        ctx.fillRect(sx - 2, gy + 6, sw + 4, 28);
        ctx.strokeStyle = 'rgba(255,245,215,0.45)';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx, gy + 8, sw, 24);
        ctx.fillStyle = label.fg;
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label.text, sx + sw / 2, gy + 20, sw - 12);
        // Age the signboard
        ctx.fillStyle = 'rgba(44,32,20,0.22)';
        ctx.fillRect(sx - 2, gy + 6, sw + 4, 28);
      }
      // Open shop vs rusted shutter
      const openShop = !options?.isWarehouse && rng() < 0.62;
      const oy = gy + (options?.isWarehouse ? 24 : 38);
      const oh = sh - (options?.isWarehouse ? 24 : 38);
      if (openShop) {
        ctx.fillStyle = '#251e16';
        ctx.fillRect(sx + 6, oy, sw - 12, oh);
        ectx.fillStyle = rng() < 0.7 ? 'rgba(255,196,112,0.9)' : 'rgba(180,226,216,0.8)';
        ectx.fillRect(sx + 10, oy + 6, sw - 20, oh - 10);
        // Cluttered shelves silhouette
        ctx.fillStyle = 'rgba(95,72,46,0.55)';
        ctx.fillRect(sx + 14, oy + oh * 0.45, sw - 28, oh * 0.55);
      } else {
        ctx.fillStyle = rng() < 0.5 ? '#4c5752' : '#5b4b3d';
        ctx.fillRect(sx + 6, oy, sw - 12, oh);
        ctx.fillStyle = 'rgba(18,16,14,0.42)';
        for (let ry = oy; ry < oy + oh; ry += 6) {
          ctx.fillRect(sx + 6, ry, sw - 12, 2);
        }
        // Rust along bottom of shutter
        ctx.fillStyle = 'rgba(122,52,22,0.45)';
        ctx.fillRect(sx + 6, oy + oh - 18, sw - 12, 18);
      }
    }
  }

  // Heavy monsoon mildew & soot streaking from top parapet down
  for (let i = 0; i < 85; i++) {
    const x = rng() * W;
    const h = 45 + rng() * 260;
    const g = ctx.createLinearGradient(x, 0, x, h);
    g.addColorStop(0, `rgba(20,24,18,${0.32 + rng() * 0.42})`);
    g.addColorStop(1, 'rgba(20,24,18,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 2 + rng() * 14, h);
  }
  // Fine plaster grime & grit
  drawNoiseDots(ctx, S_VAL(W), H, 2600, rng, 1, 3.5, () =>
    rng() < 0.6 ? 'rgba(30,26,20,0.18)' : 'rgba(220,210,185,0.12)'
  );
  // Bottom splash grime
  const bg = ctx.createLinearGradient(0, H, 0, H - 56);
  bg.addColorStop(0, 'rgba(24,20,16,0.72)');
  bg.addColorStop(1, 'rgba(24,20,16,0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, H - 56, W, 56);

  return {
    map: configRepeat(c, 1, 1, true, aniso),
    emissiveMap: configRepeat(ec, 1, 1, true, aniso),
    bumpMap: configRepeat(bc, 1, 1, false, aniso),
  };
}

function S_VAL(n: number): number {
  return n;
}

function buildWeedTuft(aniso: number): THREE.CanvasTexture {
  const S = 128;
  const rng = mulberry32(1212);
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);
  for (let i = 0; i < 34; i++) {
    const bx = 24 + rng() * 80;
    const bh = 38 + rng() * 82;
    const lean = (rng() - 0.5) * 58;
    const dry = rng() < 0.35;
    ctx.strokeStyle = dry
      ? `rgb(${112 + Math.floor(rng() * 34)},${98 + Math.floor(rng() * 26)},${46 + Math.floor(rng() * 16)})`
      : `rgb(${54 + Math.floor(rng() * 32)},${78 + Math.floor(rng() * 34)},${30 + Math.floor(rng() * 16)})`;
    ctx.lineWidth = 2 + rng() * 3.2;
    ctx.beginPath();
    ctx.moveTo(bx, S);
    ctx.quadraticCurveTo(bx + lean * 0.4, S - bh * 0.6, bx + lean, S - bh);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return tex;
}

function buildPuddle(aniso: number): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);
  const g = ctx.createRadialGradient(S * 0.5, S * 0.5, 10, S * 0.5, S * 0.5, S * 0.48);
  g.addColorStop(0, 'rgba(32,36,30,0.82)');
  g.addColorStop(0.65, 'rgba(38,38,30,0.58)');
  g.addColorStop(0.88, 'rgba(42,38,28,0.18)');
  g.addColorStop(1, 'rgba(42,38,28,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(S * 0.5, S * 0.5, S * 0.46, S * 0.36, 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(S * 0.36, S * 0.56, S * 0.28, S * 0.22, -0.4, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return tex;
}

function buildWater(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(1313);
  const [c, ctx] = makeCanvas(S, S);
  // Murky muddy olive-brown Karna River
  ctx.fillStyle = '#3b4232';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 420; i++) {
    const y = rng() * S;
    const x = rng() * S;
    ctx.fillStyle =
      rng() < 0.5 ? 'rgba(84,88,62,0.28)' : 'rgba(28,34,24,0.34)';
    ctx.fillRect(x, y, 16 + rng() * 58, 2 + rng() * 3.5);
  }
  return configRepeat(c, 18, 42, true, aniso);
}

function buildTramGrime(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(1414);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#d8d4ca';
  ctx.fillRect(0, 0, S, S);
  // Subtle peeling / mottled weathering (wrapped horizontally for invisible metric tiling!)
  for (let i = 0; i < 45; i++) {
    ctx.fillStyle =
      rng() < 0.5 ? 'rgba(130,115,92,0.16)' : 'rgba(92,52,32,0.12)';
    const ex = rng() * S;
    const ey = rng() * S;
    const rx = 8 + rng() * 34;
    const ry = 6 + rng() * 24;
    const rot = rng() * 3;
    for (const ox of [-S, 0, S]) {
      ctx.beginPath();
      ctx.ellipse(ex + ox, ey, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Vertical rain-rust streaks
  for (let i = 0; i < 55; i++) {
    const x = rng() * S;
    const h = 30 + rng() * 140;
    const g = ctx.createLinearGradient(x, 0, x, h);
    g.addColorStop(0, 'rgba(68,46,28,0.28)');
    g.addColorStop(1, 'rgba(68,46,28,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, rng() * 40, 1.5 + rng() * 4, h);
  }
  // Lower dusty road-splash band
  const bg = ctx.createLinearGradient(0, S, 0, S - 64);
  bg.addColorStop(0, 'rgba(74,56,36,0.58)');
  bg.addColorStop(1, 'rgba(74,56,36,0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, S - 64, S, 64);
  return configRepeat(c, 1, 1, true, aniso);
}

function buildGround(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(1515);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#4f4c3d';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 36; i++) {
    ctx.fillStyle =
      rng() < 0.5 ? 'rgba(66,72,44,0.35)' : 'rgba(94,84,64,0.3)';
    ctx.beginPath();
    ctx.arc(rng() * S, rng() * S, 18 + rng() * 54, 0, Math.PI * 2);
    ctx.fill();
  }
  drawNoiseDots(ctx, S, S, 2400, rng, 1, 3.5, () => 'rgba(38,34,26,0.25)');
  return configRepeat(c, 60, 60, true, aniso);
}

/** Weathered enamel signboard texture for tram stops, route plates, and fleet badges */
export function makeSignTexture(
  line1: string,
  line2 = '',
  bg = '#204b56',
  fg = '#f0e4c8',
  border = '#c9a65d',
  width = 384,
  height = 144
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(width, height);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = border;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, width - 16, height - 16);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (line2) {
    ctx.font = `bold ${Math.round(height * 0.27)}px sans-serif`;
    ctx.fillText(line1, width / 2, height * 0.38, width - 36);
    ctx.fillStyle = border;
    ctx.font = `600 ${Math.round(height * 0.17)}px sans-serif`;
    ctx.fillText(line2, width / 2, height * 0.72, width - 40);
  } else {
    ctx.font = `bold ${Math.round(height * 0.44)}px sans-serif`;
    ctx.fillText(line1, width / 2, height * 0.52, width - 32);
  }

  // Enamel rust chips & dust patina
  const rng = mulberry32(line1.length * 97 + height);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(92,42,18,${0.18 + rng() * 0.28})`;
    const edge = rng() < 0.75;
    const x = edge ? (rng() < 0.5 ? rng() * 24 : width - rng() * 24) : rng() * width;
    const y = edge ? rng() * height : rng() * height;
    ctx.beginPath();
    ctx.arc(x, y, 3 + rng() * 10, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(34,26,18,0.12)';
  ctx.fillRect(0, 0, width, height);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Weathered diagonal black-and-yellow hazard stripe texture for service tram bumpers */
export function makeHazardTexture(repeatX = 3): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#c99324';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#1b1916';
  for (let i = -S; i < S * 2; i += 44) {
    ctx.beginPath();
    ctx.moveTo(i, S);
    ctx.lineTo(i + 22, S);
    ctx.lineTo(i + 22 + S * 0.65, 0);
    ctx.lineTo(i + S * 0.65, 0);
    ctx.closePath();
    ctx.fill();
  }
  const rng = mulberry32(4404);
  drawNoiseDots(ctx, S, S, 420, rng, 1.5, 5, () =>
    rng() < 0.55 ? 'rgba(84,42,18,0.34)' : 'rgba(28,24,20,0.28)'
  );
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildSalonFloor(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(4242);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#343638';
  ctx.fillRect(0, 0, S, S);
  // Ribbed transit rubber flooring
  for (let x = 0; x < S; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? '#404347' : '#26282a';
    ctx.fillRect(x, 0, 3, S);
  }
  // Subtle speckled dust & scuffing
  drawNoiseDots(ctx, S, S, 420, rng, 1, 3, () => `rgba(148,136,118,${0.08 + rng() * 0.14})`);
  return configRepeat(c, 2, 6, true, aniso);
}

function buildStkEmblem(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);
  // Original faceted hexagonal diamond-wing emblem for fictional "КТЗ · СТК-002"
  ctx.save();
  ctx.translate(128, 128);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
    const r = 108;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = '#14242f';
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#d8dee2';
  ctx.stroke();

  // Inner angled steel-teal diamond & amber lightning-wing bar
  ctx.fillStyle = '#2a4d62';
  ctx.beginPath();
  ctx.moveTo(0, -78);
  ctx.lineTo(74, 0);
  ctx.lineTo(0, 78);
  ctx.lineTo(-74, 0);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#e58822';
  ctx.beginPath();
  ctx.moveTo(-66, -16);
  ctx.lineTo(26, -16);
  ctx.lineTo(66, 0);
  ctx.lineTo(26, 16);
  ctx.lineTo(-66, 16);
  ctx.lineTo(-42, 0);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f2f5f7';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('КТЗ', 0, -40);
  ctx.font = 'bold 24px monospace';
  ctx.fillText('СТК', 0, 44);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildStkDisplay(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 160);
  ctx.fillStyle = '#0c1317';
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = '#385866';
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 12, 148, 136);
  ctx.strokeRect(172, 12, 168, 136);
  ctx.strokeRect(354, 12, 148, 136);
  // Left: amber/teal hybrid traction diagnostics
  ctx.fillStyle = '#f0a63a';
  ctx.font = 'bold 16px monospace';
  ctx.fillText('КС: 600 В', 22, 42);
  ctx.fillStyle = '#5ee098';
  ctx.fillText('ТЯГА: ОК', 22, 72);
  ctx.fillStyle = '#1b2c36';
  ctx.fillRect(22, 92, 120, 16);
  ctx.fillStyle = '#e58822';
  ctx.fillRect(22, 92, 86, 16);
  ctx.fillStyle = '#9ac0cc';
  ctx.font = '13px monospace';
  ctx.fillText('ПНЕВМ: 0.76 МПа', 22, 132);
  // Center: warm amber-and-teal radial dial
  ctx.beginPath();
  ctx.arc(256, 94, 52, Math.PI * 0.82, Math.PI * 2.18);
  ctx.strokeStyle = '#213a45';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 94, 52, Math.PI * 0.82, Math.PI * 1.48);
  ctx.strokeStyle = '#f0a030';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.fillStyle = '#f2ede4';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('КМ/Ч', 256, 132);
  // Right: 3 wide plug-slide doors telemetry
  ctx.textAlign = 'left';
  ctx.fillStyle = '#7ad0d8';
  ctx.font = 'bold 15px monospace';
  ctx.fillText('ДВЕРИ 1-3', 370, 42);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = '#3ed67e';
    ctx.fillRect(370 + i * 38, 56, 28, 22);
  }
  ctx.fillStyle = '#f2b84b';
  ctx.fillText('ПЕЧЬ: АВТО', 370, 110);
  ctx.fillStyle = '#9ac0cc';
  ctx.font = '13px monospace';
  ctx.fillText('СТК-002 · КТЗ', 370, 134);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildForestFloor(aniso: number): THREE.CanvasTexture {
  const S = 256;
  const rng = mulberry32(1212);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#3c4a2b';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = rng() < 0.55 ? `rgba(74,88,42,${0.25 + rng() * 0.3})` : `rgba(88,68,38,${0.22 + rng() * 0.3})`;
    ctx.beginPath();
    ctx.ellipse(rng() * S, rng() * S, 10 + rng() * 34, 8 + rng() * 28, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // Scattered pine needles & fallen leaves
  drawNoiseDots(ctx, S, S, 700, rng, 1, 3, () =>
    rng() < 0.6 ? 'rgba(42,54,24,0.55)' : 'rgba(122,92,48,0.45)'
  );
  return configRepeat(c, 36, 44, true, aniso);
}

export function createTextureLibrary(renderer: THREE.WebGLRenderer): TextureLibrary {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const all: THREE.Texture[] = [];
  const reg = <T extends THREE.Texture | undefined>(t: T): T => {
    if (t) all.push(t);
    return t;
  };
  const regSet = (s: PBRSet): PBRSet => {
    reg(s.map);
    reg(s.bumpMap);
    reg(s.roughnessMap);
    reg(s.emissiveMap);
    return s;
  };

  const asphalt = regSet(buildAsphalt(aniso));
  const cobble = regSet(buildCobble(aniso));
  const grass = regSet(buildGrassBed(aniso));
  const bridgeDeck = regSet(buildBridgeDeck(aniso));
  const sidewalk = reg(buildSidewalk(aniso))!;
  const ground = reg(buildGround(aniso))!;
  const masonry = reg(buildMasonry(aniso))!;
  const bridgeSteel = regSet(buildBridgeSteel(aniso));
  const rustMetal = reg(buildRustMetal(aniso))!;
  const railTop = reg(buildRailTop(aniso))!;
  const sleeperWood = reg(buildSleeperWood(aniso))!;
  const corrugatedTin = reg(buildCorrugatedTin(aniso))!;

  const facades = [
    regSet(buildCityFacade(2001, '#bfa062', '#8f7543', '#274c39', aniso)), // Faded ochre
    regSet(buildCityFacade(2002, '#9e5942', '#75402e', '#264438', aniso)), // Weathered terracotta
    regSet(buildCityFacade(2003, '#6d9187', '#4e6961', '#223e33', aniso)), // Oxidized turquoise
    regSet(buildCityFacade(2004, '#c7b897', '#94866b', '#2b4f3a', aniso)), // Stained cream
    regSet(buildCityFacade(2005, '#7c4335', '#9e8c6e', '#243f32', aniso, { isBrick: true })), // Old brick
    regSet(buildCityFacade(2006, '#878377', '#635f55', '#2a4136', aniso)), // Gritty concrete
  ];
  const stationFacade = regSet(
    buildCityFacade(2099, '#933e2f', '#d5c198', '#2c3d32', aniso, { isStation: true })
  );
  const warehouseFacade = regSet(
    buildCityFacade(2088, '#66625a', '#4b4036', '#333', aniso, { isWarehouse: true })
  );

  const weedTuft = reg(buildWeedTuft(aniso))!;
  const puddle = reg(buildPuddle(aniso))!;
  const water = reg(buildWater(aniso))!;
  const tramGrime = reg(buildTramGrime(aniso))!;
  const salonFloor = reg(buildSalonFloor(aniso))!;
  const stkEmblem = reg(buildStkEmblem())!;
  const stkDisplay = reg(buildStkDisplay())!;
  const forestFloor = reg(buildForestFloor(aniso))!;

  return {
    asphalt,
    cobble,
    grass,
    bridgeDeck,
    sidewalk,
    ground,
    masonry,
    bridgeSteel,
    rustMetal,
    railTop,
    sleeperWood,
    corrugatedTin,
    facades,
    stationFacade,
    warehouseFacade,
    weedTuft,
    puddle,
    water,
    tramGrime,
    salonFloor,
    stkEmblem,
    stkDisplay,
    forestFloor,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}
