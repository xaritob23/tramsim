import type { RouteId, RouteSpec, SurfaceType, TrackSwitchDef, ZoneType } from '../types';

/** Non-street zones where intersection traffic signals are never permitted (parks, forest, promenades, bridges, viaducts) */
/** 4-lane suburban highway М-4 corridor running south of the route 31 tramway. */
export const HIGHWAY_CORRIDOR = {
  zCenter: 1310,
  halfWidth: 14,
  xStart: 420,
  xEnd: 2920,
} as const;

/** Rural destination village д. Луговая & central village pond inside the route 31 loop. */
export const VILLAGE_CENTER = {
  x: 2485,
  z: 920,
  pondX: 2485,
  pondZ: 880,
  pondR: 58,
} as const;

export const NO_SIGNAL_ZONES: ReadonlySet<ZoneType> = new Set<ZoneType>([
  'maidan',
  'forest',
  'promenade',
  'bridge',
  'canal',
  'viaduct',
  'highway',
  'village',
  'alley',
  'temple',
]);

/** Shared Karna Bridge geometry constants (central east-west river spine, Route 4) */
export const MAIN_BRIDGE = {
  riverHalfWidth: 115,
  bridgeHalfLen: 125,
  rampStartX: 318,
  trackHalfSep: 2.15,
  deckWidth: 17.6,
  waterY: -4.2,
  abutmentY: 6.2,
  crownExtraY: 1.4,
  towerX: 62,
  towerTopY: 35.5,
};

/** Z-centers of all three cross-river bridges over Karna River (Central, North Arch, South Cable-Stayed) */
export const RIVER_BRIDGE_ZS = [0, -780, 780] as const;

/** World landmark coordinates derived from the expanded 8-hub Grand Karnapur layout */
export const WORLD_LANDMARKS = {
  stationX: 1330,
  westPondX: -1284,
  eastLoopCenterX: 1234,
  forestSidingX: -2284.2,
  worldHalfW: 3400,
  worldHalfD: 2600,
} as const;

/** Shared Sagar Canal Bridge geometry constants (east-bank north industrial branch) */
export const CANAL_BRIDGE = {
  centerX: 1280,
  centerZ: -420,
  canalStartX: 960, // starts well east of the inner dock leg (x ≈ 255) & east of E2 hub spine approaches
  bridgeHalfLen: 22,
  rampStartZ: 60,
  canalHalfWidth: 17,
  waterY: -2.4,
  peakY: 2.25,
};

/** Sacred Surya Mandir mountain summit (Route 14 bidirectional single-track forest line) */
export const TEMPLE_MOUNTAIN = {
  summitX: -1240,
  summitZ: -2042,
  peakY: 26.5,
  plateauR: 96,
  slopeLen: 1020,
  forkX: -440,
  forkZ: -1085,
  entryZ: -1968,
} as const;

/**
 * Temple overpass: the Route 14 return line (t_temple_exit, x ≈ -442) climbs over the western bend of cor_nw
 * (Route 1) at z ≈ -1005 instead of crossing it at ground level. Deck top at ~7.3 m, grade ramps at both ends.
 */
export const TEMPLE_OVERPASS = {
  x: -442.15,
  zFork: -1085,
  zDeckStart: -1012,
  zDeckEnd: -984,
  zHub: -814,
  deckY: 7.3,
} as const;

/** Rail height above ground along the temple return line (t_temple_exit); 0 at the fork and at the NW hub */
export function getTempleOverpassHeight(z: number): number {
  const T = TEMPLE_OVERPASS;
  if (z <= T.zFork || z >= T.zHub) return 0;
  if (z < T.zDeckStart) return (T.deckY * (z - T.zFork)) / (T.zDeckStart - T.zFork);
  if (z <= T.zDeckEnd) return T.deckY;
  return (T.deckY * (T.zHub - z)) / (T.zHub - T.zDeckEnd);
}

/** True for samples of the temple return line that sit on the elevated overpass (heading south-bound toward the hub) */
export function isTempleOverpassPoint(x: number, z: number, fz: number): boolean {
  return Math.abs(x - TEMPLE_OVERPASS.x) <= 3 && fz > 0.5 && getTempleOverpassHeight(z) > 0.25;
}

/** Smooth mountain elevation for Route 14 ascent & summit plateau (0 across city/NW/cor_nw/river) */
export function getTempleElevation(x: number, z: number): number {
  if (z >= -1080 || x >= -240) return 0;
  const dx = x - TEMPLE_MOUNTAIN.summitX;
  const dz = z - TEMPLE_MOUNTAIN.summitZ;
  const d = Math.hypot(dx, dz);
  let h = 0;
  if (d <= TEMPLE_MOUNTAIN.plateauR) {
    h = TEMPLE_MOUNTAIN.peakY;
  } else {
    const t = Math.max(0, Math.min(1, 1 - (d - TEMPLE_MOUNTAIN.plateauR) / TEMPLE_MOUNTAIN.slopeLen));
    const smooth = t * t * (3 - 2 * t);
    h = smooth * TEMPLE_MOUNTAIN.peakY;
  }
  const fz = Math.max(0, Math.min(1, (-1080 - z) / 110));
  const fx = Math.max(0, Math.min(1, (-240 - x) / 140));
  const fade = fz * fz * (3 - 2 * fz) * (fx * fx * (3 - 2 * fx));
  return h * fade;
}

/** Grand woodland lake encircled by the expanded single-track forest line (Route 12) */
export const FOREST_LAKE = {
  centerX: -1760,
  centerZ: -20,
  radius: 155,
  waterY: -0.28,
};

/** Smooth Hermite bridge elevation along X for Karna Bridge (Route 4) */
export function getMainBridgeElevation(x: number): number {
  const ax = Math.abs(x);
  const { bridgeHalfLen, rampStartX, abutmentY, crownExtraY } = MAIN_BRIDGE;
  if (ax >= rampStartX) return 0;
  if (ax <= bridgeHalfLen) {
    return abutmentY + crownExtraY * Math.cos((ax / bridgeHalfLen) * (Math.PI * 0.5));
  }
  const span = rampStartX - bridgeHalfLen;
  const t = (rampStartX - ax) / span;
  const m1 = (crownExtraY * (Math.PI * 0.5) * span) / bridgeHalfLen;
  const t2 = t * t;
  const t3 = t2 * t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h01 * abutmentY + h11 * m1;
}

/** Smooth canal hump elevation along Z for Route 18 east stretch */
export function getCanalElevation(z: number): number {
  const az = Math.abs(z - CANAL_BRIDGE.centerZ);
  if (az >= CANAL_BRIDGE.rampStartZ) return 0;
  const t = 1 - az / CANAL_BRIDGE.rampStartZ;
  return CANAL_BRIDGE.peakY * (3 * t * t - 2 * t * t * t);
}

/** Gentle rolling hill elevation on the expanded single-track forest branch (Route 12) */
export function getForestElevation(x: number, z: number): number {
  if (x >= -1340) return 0; // flat across W2 hub & western terminal loop (x >= -1315)
  const fade = Math.min(1, (-1340 - x) / 210);
  const smooth = fade * fade * (3 - 2 * fade);
  const wave = 0.5 + 0.5 * Math.sin(z * 0.0068 + 0.6) * Math.cos(x * 0.0052);
  return smooth * wave * 3.4;
}

/** True when (x, z) lies inside the horizontal corridor of one of the 3 Karna River bridges */
export function isNearRiverBridgeZ(z: number, pad = 42): boolean {
  for (let i = 0; i < RIVER_BRIDGE_ZS.length; i++) {
    if (Math.abs(z - RIVER_BRIDGE_ZS[i]) <= pad) return true;
  }
  return false;
}

/** Helper to generate a clean rounded organic CCW loop with optional S-curve character */
function buildOrganicLoop(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  wobble = 8,
  phase = 0
): [number, number, number][] {
  const pts: [number, number, number][] = [];
  const count = 24;
  for (let i = 0; i < count; i++) {
    // CCW in (+X right, +Z down -> looking from +Y, increasing angle from 0 goes +X -> +Z -> -X -> -Z = CW;
    // so decreasing angle from +PI/2 goes +Z -> +X -> -Z -> -X = CCW with right side = outside!)
    const a = Math.PI * 0.5 - (i / count) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const exp = 0.72; // crisp rounded-rectangle city avenues
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), exp) * rx;
    const sz = Math.sign(sa) * Math.pow(Math.abs(sa), exp) * rz;
    const w = Math.sin(a * 3 + phase) * wobble;
    pts.push([cx + sx + ca * w, 0, cz + sz + sa * w]);
  }
  return pts;
}

/** Route 4: East-West dogbone trunk across Karna Bridge */
function buildRoute4Points(): [number, number, number][] {
  const pts: [number, number, number][] = [];
  const zSep = MAIN_BRIDGE.trackHalfSep;

  for (let x = -324; x <= 324; x += 27) {
    pts.push([x, getMainBridgeElevation(x), zSep]);
  }
  // East (Karnapur Station) CCW turning loop
  pts.push([356, 0, 5.5]);
  pts.push([388, 0, 18]);
  pts.push([418, 0, 40]);
  pts.push([448, 0, 55]);
  pts.push([478, 0, 46]);
  pts.push([496, 0, 18]);
  pts.push([496, 0, -18]);
  pts.push([478, 0, -46]);
  pts.push([448, 0, -55]);
  pts.push([418, 0, -40]);
  pts.push([388, 0, -18]);
  pts.push([356, 0, -5.5]);

  for (let x = 324; x >= -324; x -= 27) {
    pts.push([x, getMainBridgeElevation(x), -zSep]);
  }
  // West (Town Hall Square) CCW turning loop
  pts.push([-356, 0, -5.5]);
  pts.push([-388, 0, -18]);
  pts.push([-418, 0, -40]);
  pts.push([-448, 0, -55]);
  pts.push([-478, 0, -46]);
  pts.push([-496, 0, -18]);
  pts.push([-496, 0, 18]);
  pts.push([-478, 0, 46]);
  pts.push([-448, 0, 55]);
  pts.push([-418, 0, 40]);
  pts.push([-388, 0, 18]);
  pts.push([-356, 0, 5.5]);

  return pts;
}

/** Route 1: Central City Loop (West Bank North) */
function buildRoute1Points(): [number, number, number][] {
  return buildOrganicLoop(-368, -248, 178, 132, 6, 0.4);
}

/** Route 7: Weavers' Avenue & South Bazaar (West Bank South) */
function buildRoute7Points(): [number, number, number][] {
  return buildOrganicLoop(-370, 252, 180, 134, 9, 1.8);
}

/** Route 18: Industrial Zone & Sagar Canal (East Bank North) — straight elevated east canal crossing */
function buildRoute18Points(): [number, number, number][] {
  const cx = CANAL_BRIDGE.centerX;
  const cz = CANAL_BRIDGE.centerZ;
  // Start along south side (z = -114, heading +X) -> climb north over canal bridge -> return west at z = -390 -> south at x = 190
  return [
    [255, 0, cz + 136],
    [340, 0, cz + 138],
    [435, 0, cz + 134],
    [525, 0, cz + 136],
    [588, 0, cz + 114],
    [cx, getCanalElevation(cz + 72), cz + 72],
    [cx, getCanalElevation(cz + 45), cz + 45],
    [cx, getCanalElevation(cz + 22), cz + 22],
    [cx, getCanalElevation(cz), cz],
    [cx, getCanalElevation(cz - 22), cz - 22],
    [cx, getCanalElevation(cz - 45), cz - 45],
    [cx, getCanalElevation(cz - 72), cz - 72],
    [592, 0, cz - 114],
    [530, 0, cz - 136],
    [435, 0, cz - 138],
    [340, 0, cz - 132],
    [255, 0, cz - 136],
    [202, 0, cz - 104],
    [190, 0, cz - 44],
    [204, 0, cz + 16],
    [190, 0, cz + 78],
    [208, 0, cz + 118],
  ];
}

/** Route 22: University & Evening Riverfront (East Bank South) */
function buildRoute22Points(): [number, number, number][] {
  return buildOrganicLoop(396, 248, 202, 132, 7, 2.9);
}

/** Route 12: Scenic SINGLE-TRACK suburban line winding through pine & birch forest */
function buildRoute12Points(): [number, number, number][] {
  // Generous organic CCW woodland loop encircling Lake Sosnovoye (-852, -18, r=74)
  // East leg stays near x = -650 (flat transfer edge facing town routes 1, 4 & 7)
  // West leg passes straight through Birch Passing Loop near x = -1048, z ∈ [-90, +90]
  const raw: [number, number][] = [
    [-705, 344],
    [-660, 304],
    [-646, 210],
    [-656, 105],
    [-646, 0],
    [-656, -110],
    [-646, -215],
    [-664, -306],
    [-718, -346],
    [-815, -356],
    [-925, -344],
    [-1012, -318],
    [-1048, -245],
    [-1042, -145],
    [-1052, -55],
    [-1052, 55],
    [-1038, 155],
    [-1052, 248],
    [-1008, 322],
    [-912, 354],
    [-802, 348],
  ];
  return raw.map(([x, z]) => [x, getForestElevation(x, z), z]);
}

export interface PointClassification {
  surface: SurfaceType;
  zone: ZoneType;
  speedLimit: number;
  wear: number;
}

export function classifyRoutePoint(
  routeId: RouteId,
  x: number,
  _y: number,
  z: number,
  _u: number,
  fx: number,
  fz: number
): PointClassification {
  // Narrow historic market alley for route №9 (Торговые ряды): tight shopfronts, 10 km/h speed limit, 0 signals!
  if (routeId === 'route9') {
    if (x > -1045 && x < -515 && z < -265) {
      return { surface: 'cobble', zone: 'alley', speedLimit: 10, wear: 1.35 };
    }
    return { surface: 'asphalt', zone: 'colonial', speedLimit: 26, wear: 1.15 };
  }
  // Mountain temple single-track line (Route 14): shady forest ascent & summit temple plateau, 0 signals!
  if (routeId === 'route14') {
    // Elevated temple overpass across the cor_nw bend: bridge rules (rigid 5.55 m wire, no street poles, no signals)
    if (isTempleOverpassPoint(x, z, fz)) {
      return { surface: 'bridge', zone: 'bridge', speedLimit: 22, wear: 0.9 };
    }
    if (z > -1072) {
      return { surface: 'cobble', zone: 'colonial', speedLimit: 24, wear: 1.1 };
    }
    const dSum = Math.hypot(x - TEMPLE_MOUNTAIN.summitX, z - TEMPLE_MOUNTAIN.summitZ);
    if (dSum <= 108) {
      return { surface: 'grass', zone: 'temple', speedLimit: 14, wear: 1.15 };
    }
    return { surface: 'grass', zone: 'forest', speedLimit: 28, wear: 1.28 };
  }

  // Suburban route №31 (Шоссе М-4 -> д. Луговая): dedicated grass/ballast right-of-way, zero signals
  if (routeId === 'route31') {
    if (x > 2180 && z < 1300) {
      return { surface: 'grass', zone: 'village', speedLimit: 36, wear: 1.05 };
    }
    return { surface: 'grass', zone: 'highway', speedLimit: 54, wear: 0.92 };
  }

  // All three cross-river bridges (Central Karna z=0, North Arch z=-780, South Cable z=+780)
  const ax = Math.abs(x);
  if (isNearRiverBridgeZ(z, 36)) {
    if (ax <= MAIN_BRIDGE.bridgeHalfLen) {
      return { surface: 'bridge', zone: 'bridge', speedLimit: 38, wear: 0.88 };
    }
    if (ax <= MAIN_BRIDGE.rampStartX) {
      return { surface: 'viaduct', zone: 'viaduct', speedLimit: 32, wear: 1.05 };
    }
  }

  if (routeId === 'route4') {
    if (x > 960) return { surface: 'cobble', zone: 'station', speedLimit: 24, wear: 1.18 };
    if (x > 318) return { surface: 'asphalt', zone: 'bazaar', speedLimit: 34, wear: 1.18 };
    if (x < -960) return { surface: 'asphalt', zone: 'depot', speedLimit: 24, wear: 1.14 };
    return { surface: 'asphalt', zone: 'esplanade', speedLimit: 34, wear: 1.08 };
  }

  if (routeId === 'route12') {
    if (x > -1260 && Math.abs(z) < 120) {
      return { surface: 'grass', zone: 'forest', speedLimit: 30, wear: 1.18 };
    }
    if (x < -2230 && Math.abs(z) < 120) {
      return { surface: 'grass', zone: 'forest', speedLimit: 34, wear: 1.14 };
    }
    return { surface: 'grass', zone: 'forest', speedLimit: 44, wear: 1.25 };
  }

  if (routeId === 'route1') {
    // Dedicated road-free park greenway along NW riverbank & outer Observatory ridge!
    if (x > -310 && z < -190 && z > -700) {
      return { surface: 'grass', zone: 'maidan', speedLimit: 40, wear: 0.98 };
    }
    if (z < -960 && x > -1060) {
      return { surface: 'grass', zone: 'promenade', speedLimit: 40, wear: 1.04 };
    }
    if (z < -960) {
      return { surface: 'cobble', zone: 'colonial', speedLimit: 30, wear: 1.18 };
    }
    if (z > -200 && fx > 0.25) {
      return { surface: 'asphalt', zone: 'esplanade', speedLimit: 34, wear: 1.04 };
    }
    return { surface: 'asphalt', zone: 'colonial', speedLimit: 32, wear: 1.1 };
  }

  if (routeId === 'route7') {
    // Road-free SW riverbank promenade & outer southern meadow greenbelt!
    if (x > -310 && z > 190 && z < 700) {
      return { surface: 'grass', zone: 'promenade', speedLimit: 40, wear: 1.1 };
    }
    if (z > 960 && x < -480) {
      return { surface: 'grass', zone: 'maidan', speedLimit: 38, wear: 1.15 };
    }
    if (z < 200 && fx < -0.2) {
      return { surface: 'cobble', zone: 'bazaar', speedLimit: 24, wear: 1.46 };
    }
    if (z > 960) {
      return { surface: 'asphalt', zone: 'bazaar', speedLimit: 30, wear: 1.38 };
    }
    return { surface: 'cobble', zone: 'colonial', speedLimit: 28, wear: 1.34 };
  }

  if (routeId === 'route18') {
    const lz = z - CANAL_BRIDGE.centerZ;
    if (x > 1220 && Math.abs(lz) <= CANAL_BRIDGE.bridgeHalfLen) {
      return { surface: 'canal_bridge', zone: 'canal', speedLimit: 24, wear: 1.32 };
    }
    // Dedicated ballasted/grassy industrial rail spur along canal & northern cape (NO road!)
    if (x > 1220 && z < -200) {
      return { surface: 'grass', zone: 'depot', speedLimit: 36, wear: 1.54 };
    }
    if (z < -960 && x > 470) {
      return { surface: 'grass', zone: 'maidan', speedLimit: 40, wear: 1.42 };
    }
    if (x < 310 && fz > 0.15) {
      return { surface: 'cobble', zone: 'docks', speedLimit: 28, wear: 1.7 };
    }
    return { surface: 'asphalt', zone: 'docks', speedLimit: 30, wear: 1.56 };
  }

  // route22: SE riverbank, Botanical Garden & Techpark greenways
  if (x < 310 && z > 190 && z < 700) {
    return { surface: 'grass', zone: 'promenade', speedLimit: 40, wear: 1.06 };
  }
  if (x > 1220 && z > 200 && z < 960) {
    return { surface: 'grass', zone: 'maidan', speedLimit: 40, wear: 1.04 };
  }
  if (z > 960) {
    return { surface: 'asphalt', zone: 'college', speedLimit: 32, wear: 1.2 };
  }
  return { surface: 'asphalt', zone: 'colonial', speedLimit: 32, wear: 1.16 };
}

export const ROUTE_SPECS: Record<RouteId, RouteSpec> = {
  route4: {
    id: 'route4',
    number: '4',
    name: 'Ратуша — Мост Карна — Вокзал',
    shortName: '№4 · Главная ось',
    subtitle: 'Депо Западное · Мост Карна',
    difficulty: 'Высокая',
    description:
      'Главная двухпутная магистраль Большого Карнапура через клёпаный мост Карна от Площади Ратуши до Вокзала Карнапур. Связывает все 9 узловых площадей сети; на любой развилке можно уйти стрелкой [Y] на северный или южный береговой мост.',
    hasBridge: true,
    isDogbone: true,
    baseWear: 1.02,
    spawnU: 0.01,
    defaultWeather: 'day',
    controlPoints: buildRoute4Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Мост Карна', 'Депо Западное', '~5.3 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Западное', kind: 'depot' },
      { id: 'st_depot_w', label: 'Ратушное кольцо', kind: 'terminus', stopId: 'st_depot_w' },
      { id: 'st_station', label: 'Вокзал Карнапур', kind: 'terminus', stopId: 'st_station' },
    ],
    aiTramCount: 2,
    carCount: 10,
  },
  route9: {
    id: 'route9',
    number: '9',
    name: 'Ратуша — Торговый переулок',
    shortName: '№9 · Старый базар',
    subtitle: 'Ратуша · Торговый переулок',
    difficulty: 'Средняя',
    description:
      'Маршрут от Площади Ратуши через Торговые ряды Старого базара и Парк Раджбаг с разворотом на Ратушном кольце.',
    hasBridge: false,
    isDogbone: false,
    baseWear: 1.28,
    spawnU: 0.02,
    defaultWeather: 'sunset',
    controlPoints: buildRoute22Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Торговый переулок', 'Ратушное кольцо', '~2.5 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Западное', kind: 'depot' },
      { id: 'st_depot_w', label: 'Ратушное кольцо', kind: 'terminus', stopId: 'st_depot_w' },
      { id: 'st_al_spice', label: 'Лавка пряностей', kind: 'terminus', stopId: 'st_al_spice' },
    ],
    aiTramCount: 1,
    carCount: 0,
  },
  route12: {
    id: 'route12',
    number: '12',
    name: 'Большой Сосновый бор — Рынок',
    shortName: '№12 · Лесная',
    subtitle: 'Сосновый бор · Озеро Сосновое · Старый город',
    difficulty: 'Средняя',
    description:
      'Огромная пригородная однопутная петля вокруг озера Сосновое (более 5 км чистого леса: деревянные опоры, холмы, сосны, берёзовый разъезд, без машин и светофоров), выходящая в Старый город и на Южную набережную.',
    hasBridge: false,
    isDogbone: false,
    isSingleTrack: true,
    baseWear: 1.22,
    spawnU: 0.02,
    defaultWeather: 'sunset',
    controlPoints: buildRoute12Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Однопутка', 'Сосновый бор', '~8.9 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Западное', kind: 'depot' },
      { id: 'st_hall_w', label: 'Площадь Ратуши', kind: 'terminus', stopId: 'st_hall_w' },
      { id: 'st_f_lake', label: 'Озеро Сосновое', kind: 'terminus', stopId: 'st_f_lake' },
      { id: 'st_sw_mkt', label: 'Южный рынок', kind: 'terminus', stopId: 'st_sw_mkt' },
    ],
    aiTramCount: 1,
    carCount: 0,
  },
  route14: {
    id: 'route14',
    number: '14',
    name: 'Парк Раджбаг — Храм Сурья-Мандир',
    shortName: '№14 · Храм на горе',
    subtitle: 'Парк Раджбаг · Сурья-Мандир',
    difficulty: 'Средняя',
    description:
      'Живописный горный маршрут через густой тенистый лес по одной общей колее в обе стороны к вершине горы с индийским храмом Сурья-Мандир и панорамным видом на Карнапур. При выборе маршрута ИИ-трамваи на линию не выходят.',
    hasBridge: true,
    isDogbone: false,
    isSingleTrack: true,
    noAiWhenSelected: true,
    baseWear: 1.24,
    spawnU: 0.02,
    defaultWeather: 'sunset',
    controlPoints: [],
    segments: [],
    stops: [],
    signals: [],
    badges: ['Однопутка ↔', 'Сурья-Мандир', '~9.0 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Западное', kind: 'depot' },
      { id: 'st_depot_w', label: 'Ратушное кольцо', kind: 'terminus', stopId: 'st_depot_w' },
      { id: 'st_tmp_summit', label: 'Храм Сурья-Мандир', kind: 'terminus', stopId: 'st_tmp_summit' },
    ],
    aiTramCount: 1,
    carCount: 0,
  },
  route1: {
    id: 'route1',
    number: '1',
    name: 'Раджбаг — Северный мост — Вокзал',
    shortName: '№1 · Северная дуга',
    subtitle: 'Парк Раджбаг · Северный мост · Доки',
    difficulty: 'Лёгкая',
    description:
      'Живописный маршрут по обособленной парковой аллее Раджбаг через новый Северный арковый мост к портовым кранам, Вокзалу Карнапур и обратно по центральному мосту Карна.',
    hasBridge: true,
    isDogbone: false,
    baseWear: 1.04,
    spawnU: 0.02,
    defaultWeather: 'day',
    controlPoints: buildRoute1Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Северный мост', 'Парк Раджбаг', '~5.5 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Восточное', kind: 'depot' },
      { id: 'st_station', label: 'Вокзал Карнапур', kind: 'terminus', stopId: 'st_station' },
      { id: 'st_nw_park', label: 'Аллея Раджбаг', kind: 'terminus', stopId: 'st_nw_park' },
      { id: 'st_ne_pier', label: 'Грузовые причалы', kind: 'terminus', stopId: 'st_ne_pier' },
    ],
    aiTramCount: 2,
    carCount: 8,
  },
  route7: {
    id: 'route7',
    number: '7',
    name: 'Рынок — Южный мост — Технопарк',
    shortName: '№7 · Южное кольцо',
    subtitle: 'Южные сады · Вантовый мост · Университет',
    difficulty: 'Средняя',
    description:
      'Большой южный сквозной маршрут: проходит через Южный рынок и сады, пересекает новый Южный вантовый мост к Университету, Технопарку и Ботаническому саду, возвращаясь через центр.',
    hasBridge: true,
    isDogbone: false,
    baseWear: 1.24,
    spawnU: 0.02,
    defaultWeather: 'sunset',
    controlPoints: buildRoute7Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Вантовый мост', 'Технопарк', '~7.3 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Восточное', kind: 'depot' },
      { id: 'st_hall_w', label: 'Площадь Ратуши', kind: 'terminus', stopId: 'st_hall_w' },
      { id: 'st_se_tech', label: 'Технопарк «Восток»', kind: 'terminus', stopId: 'st_se_tech' },
      { id: 'st_sw_sub', label: 'Южные сады', kind: 'terminus', stopId: 'st_sw_sub' },
    ],
    aiTramCount: 2,
    carCount: 8,
  },
  route18: {
    id: 'route18',
    number: '18',
    name: 'Канал Сагар — Два моста — Обсерватория',
    shortName: '№18 · Северный экспресс',
    subtitle: 'Депо Северное · Канал · Арковый мост · Обсерватория',
    difficulty: 'Хардкор',
    description:
      'Длинный индустриально-панорамный маршрут: стартует из Депо Северное, преодолевает мост через канал Сагар, уходит на Северный арковый мост, огибает Обсерваторию и возвращается через центр.',
    hasBridge: true,
    isDogbone: false,
    baseWear: 1.54,
    spawnU: 0.02,
    defaultWeather: 'monsoon',
    controlPoints: buildRoute18Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Канал Сагар', '2 моста', '~7.2 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Северное', kind: 'depot' },
      { id: 'st_ne_yard', label: 'Северный терминал', kind: 'terminus', stopId: 'st_ne_yard' },
      { id: 'st_nw_obs', label: 'Старая обсерватория', kind: 'terminus', stopId: 'st_nw_obs' },
      { id: 'st_hall_e', label: 'Сквер Ратуши', kind: 'terminus', stopId: 'st_hall_e' },
    ],
    aiTramCount: 1,
    carCount: 6,
  },
  route31: {
    id: 'route31',
    number: '31',
    name: 'Вокзал — Шоссе М-4 — д. Луговая',
    shortName: '№31 · Пригородный',
    subtitle: 'Шоссе М-4 · д. Луговая',
    difficulty: 'Средняя',
    description:
      'Живописный пригородный маршрут из Восточного Карнапура: съезд с Университетского проспекта к 4-полосной магистрали М-4, скоростной перегон вдоль шоссе и пшеничных полей до уютной деревни Луговая с прудом, часовней и разворотным кольцом.',
    hasBridge: false,
    isDogbone: false,
    baseWear: 0.94,
    spawnU: 0.02,
    defaultWeather: 'day',
    controlPoints: buildRoute22Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['Шоссе М-4', 'Деревня', '~9.6 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Восточное', kind: 'depot' },
      { id: 'st_station', label: 'Вокзал Карнапур', kind: 'terminus', stopId: 'st_station' },
      { id: 'st_vil_shop', label: 'д. Луговая', kind: 'terminus', stopId: 'st_vil_shop' },
    ],
    aiTramCount: 1,
    carCount: 4,
  },
  route22: {
    id: 'route22',
    number: '22',
    name: 'Большой круг',
    shortName: '№22 · Гранд-круг',
    subtitle: 'Южный мост · Мост Карна · Канал Сагар · Доки',
    difficulty: 'Средняя',
    description:
      'Самый разнообразный городской маршрут: объединяет Восточную набережную, Южный вантовый мост, центральный мост Карна, канал Сагар, маяк Северного мыса и портовые причалы в одном большом рейсе.',
    hasBridge: true,
    isDogbone: false,
    baseWear: 1.18,
    spawnU: 0.02,
    defaultWeather: 'dusk',
    controlPoints: buildRoute22Points(),
    segments: [],
    stops: [],
    signals: [],
    badges: ['3 моста', 'Порт и канал', '~7.8 км'],
    startPoints: [
      { id: 'depot', label: 'Депо Северное', kind: 'depot' },
      { id: 'st_ne_yard', label: 'Северный терминал', kind: 'terminus', stopId: 'st_ne_yard' },
      { id: 'st_sw_mkt', label: 'Южный рынок', kind: 'terminus', stopId: 'st_sw_mkt' },
      { id: 'st_se_prom', label: 'Восточная набережная', kind: 'terminus', stopId: 'st_se_prom' },
    ],
    aiTramCount: 1,
    carCount: 6,
  },
};

export const ROUTE_ORDER: RouteId[] = [
  'route4',
  'route12',
  'route14',
  'route31',
  'route9',
  'route1',
  'route7',
  'route18',
  'route22',
];

/**
 * Tangent-matched connecting tracks with interactive switches (стрелочные переводы)
 * linking all 6 routes into one strongly-connected Karnapur tramway network.
 * Both West Bank (№4↔№1, №4↔№7, №4↔№12) and East Bank (№4↔№18, №4↔№22) hubs
 * allow driving from ANY route to ANY other route via switch throws [Y].
 */
export const TRACK_SWITCH_DEFS: TrackSwitchDef[] = [
  // West Bank Hub — Площадь Ратуши / Западное депо
  {
    id: 'sw_4_1',
    fromRoute: 'route4',
    fromU: 0.835,
    toRoute: 'route1',
    toU: 0.985,
    handleFrac: 0.56,
    label: 'Стрелка Ратуши (на Центр)',
  },
  {
    id: 'sw_1_4',
    fromRoute: 'route1',
    fromU: 0.81,
    toRoute: 'route4',
    toU: 0.892,
    handleFrac: 0.42,
    label: 'Стрелка Эспланады (на Мост)',
  },
  {
    id: 'sw_4_12',
    fromRoute: 'route4',
    fromU: 0.876,
    toRoute: 'route12',
    toU: 0.215,
    handleFrac: 0.44,
    label: 'Лесная стрелка (в Бор)',
    isForest: true,
  },
  {
    id: 'sw_12_4',
    fromRoute: 'route12',
    fromU: 0.14,
    toRoute: 'route4',
    toU: 0.935,
    handleFrac: 0.44,
    label: 'Выезд из Бора (на Мост)',
    isForest: true,
  },
  {
    id: 'sw_4_7',
    fromRoute: 'route4',
    fromU: 0.903,
    toRoute: 'route7',
    toU: 0.695,
    handleFrac: 0.42,
    label: 'Стрелка Депо (на Старый город)',
  },
  {
    id: 'sw_7_4',
    fromRoute: 'route7',
    fromU: 0.495,
    toRoute: 'route4',
    toU: 0.96,
    handleFrac: 0.56,
    label: 'Стрелка Базара (на Мост)',
  },
  // East Bank Hub — Вокзал Карнапур
  {
    id: 'sw_4_22',
    fromRoute: 'route4',
    fromU: 0.335,
    toRoute: 'route22',
    toU: 0.52,
    handleFrac: 0.56,
    label: 'Привокзальная юж. (в Кампус)',
  },
  {
    id: 'sw_22_4',
    fromRoute: 'route22',
    fromU: 0.365,
    toRoute: 'route4',
    toU: 0.408,
    handleFrac: 0.48,
    label: 'Стрелка Колледжа (на Вокзал)',
  },
  {
    id: 'sw_4_18',
    fromRoute: 'route4',
    fromU: 0.39,
    toRoute: 'route18',
    toU: 0.225,
    handleFrac: 0.48,
    label: 'Привокзальная сев. (в Порт)',
  },
  {
    id: 'sw_18_4',
    fromRoute: 'route18',
    fromU: 0.085,
    toRoute: 'route4',
    toU: 0.455,
    handleFrac: 0.58,
    label: 'Портовая стрелка (на Вокзал)',
  },
];
