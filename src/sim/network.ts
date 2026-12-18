import * as THREE from 'three';
import type { RouteId, RouteSpec, SignalDef, StopDef } from '../types';
import {
  CANAL_BRIDGE,
  MAIN_BRIDGE,
  NO_SIGNAL_ZONES,
  ROUTE_ORDER,
  ROUTE_SPECS,
  getCanalElevation,
  getForestElevation,
  TEMPLE_MOUNTAIN,
  getMainBridgeElevation,
  getTempleElevation,
} from './routes';
import { TrackSpline, WIRE_BASE_HEIGHT, concatClosedEdges, reverseTrackSpline } from './track';

const TRACK_HALF_SEP = MAIN_BRIDGE.trackHalfSep; // 2.15 m (4.3 m double-track centerline spacing)
const HUB_SETBACK = 34; // gives R >= 31.6 m on all 90° turnout curves!
const K_CIRCLE = 0.55228475; // cubic Bezier quarter-circle handle ratio

export interface NetworkHub {
  id: string;
  name: string;
  x: number;
  z: number;
  halfSize: number;
  setback: number;
}

export interface NetworkPort {
  id: string;
  hubId: string;
  x: number;
  z: number;
  fx: number;
  fz: number;
  incoming: string[];
  outgoing: string[];
}

export interface EdgeStopDef {
  id: string;
  name: string;
  subtitle: string;
  /** Normalized arc fraction [0.05..0.95] along this physical edge */
  u: number;
  busyness: number;
  isForest?: boolean;
}

export interface EdgeSignalDef {
  id: string;
  /** Normalized 0..1 position (ignored when distBeforeEnd is specified) */
  u?: number;
  /** Fixed distance in meters before the edge's destination hub port (places signal at intersection stop-line!) */
  distBeforeEnd?: number;
  cycleSec: number;
  phaseSec: number;
}

export interface NetworkEdge {
  id: string;
  fromPort: string;
  toPort: string;
  label: string;
  spline: TrackSpline;
  /** True for short junction turnout/crossing curves inside a hub plaza */
  isTurnout: boolean;
  /** True for one of the twin rails of the central double-track spine (z = ±2.15) */
  isSpine: boolean;
  /** True for single-track pine forest line (no oncoming rail, no road traffic) */
  isSingleTrack: boolean;
  /** True for terminal balloon turnaround loop */
  isLoop: boolean;
  /** Turn direction relative to incoming port: -1 left, 0 straight, +1 right */
  turnSide: -1 | 0 | 1;
  /** All routes that traverse this physical piece of track */
  routes: RouteId[];
  stops: EdgeStopDef[];
  signals: EdgeSignalDef[];
  /** True when street vehicles may run alongside on the right lane */
  allowCars: boolean;
  /** True for the exact reverse direction of a bidirectional single-track edge (skip duplicate 3D rail/wire) */
  isSharedReverseTrack?: boolean;
  /** True for the mountain temple ascent single-track edge */
  isTemple?: boolean;
  /** True for the short NW-to-temple approach sharing the cor_nw avenue */
  isTempleApproach?: boolean;
}

export interface NetworkSwitchBranch {
  edgeId: string;
  label: string;
  turnSide: -1 | 0 | 1;
  /** Primary route reached when taking this branch */
  primaryRoute: RouteId;
  /** Exact arc length along primaryRoute.mainTrack where edge.toPort begins (after clearing edge) */
  primaryToS: number;
  /** All routes whose schedule uses this branch */
  routes: RouteId[];
  /** True divergence angle (rad) over first 4 m relative to incoming port (+ = right) */
  bladeAngleRad: number;
}

export interface NetworkSwitch {
  id: string;
  portId: string;
  hubId: string;
  label: string;
  branches: NetworkSwitchBranch[];
  /** Currently thrown branch index [0..branches.length - 1] */
  selectedIndex: number;
  /** Smoothly animated blade angle (radians) */
  bladeAngle: number;
  /** True when player explicitly threw this switch manually (cleared after crossing) */
  manualOverride: boolean;
}

export interface RouteEdgeSpan {
  edgeId: string;
  startS: number;
  endS: number;
}

export interface RouteTrackBundle {
  spec: RouteSpec;
  mainTrack: TrackSpline;
  oncomingTrack: TrackSpline | null;
  edgeSpans: RouteEdgeSpan[];
}

export interface DepotExitTrack {
  id: string;
  depotId: string;
  depotName: string;
  directionLabel: string;
  turnSide: -1 | 0 | 1;
  routes: RouteId[];
  targetEdgeId: string;
  targetLocalS: number;
  track: TrackSpline;
  /** Arc length along track where the front depot gate sits (m) */
  gateS: number;
  /** Arc length along track where the straight stem ends / branches (m) */
  forkS: number;
  mergePos: THREE.Vector3;
  mergeFwd: THREE.Vector3;
}

export interface DepotDef {
  id: string;
  name: string;
  hallCenterX: number;
  hallCenterZ: number;
  /** Rotation around +Y so local -Z points toward the exit gate */
  rotY: number;
  fwdX: number;
  fwdZ: number;
  /** Rear-wall origin (s = 0 of every exit track) */
  originX: number;
  originZ: number;
  hallLength: number;
  hallWidth: number;
  hallHeight: number;
  gateS: number;
  apronLength: number;
  exits: DepotExitTrack[];
}

export interface TramNetwork {
  hubs: NetworkHub[];
  ports: Map<string, NetworkPort>;
  edges: Map<string, NetworkEdge>;
  edgeList: NetworkEdge[];
  switches: NetworkSwitch[];
  switchByPort: Map<string, NetworkSwitch>;
  switchById: Map<string, NetworkSwitch>;
  bundles: Map<RouteId, RouteTrackBundle>;
  depots: DepotDef[];
  /** Aligns all non-manually-overridden switches along a given route so it follows its normal path */
  alignSwitchesForRoute: (routeId: RouteId, resetManual?: boolean) => void;
  /** Finds the route edge span containing arc length s on routeId */
  findSpanAt: (routeId: RouteId, s: number) => { index: number; span: RouteEdgeSpan } | null;
  /** Returns the drivable depot exit track serving a given route */
  getDepotExitForRoute: (routeId: RouteId) => DepotExitTrack | null;
  /** Returns world-space hub containment check */
  isInsideHub: (x: number, z: number, pad?: number) => boolean;
  /** Returns true when (x, z) lies inside a depot hall, courtyard, or exit-track clearance envelope */
  isInsideDepot: (x: number, z: number, pad?: number) => boolean;
  /** Returns true when (x, z) lies directly across a depot driveway crossing the main-road sidewalk */
  isNearDepotDriveway: (x: number, z: number) => boolean;
}

/** Curve wrapper applying an analytic height function y(x, z) to an XZ base curve */
class ElevatedCurve extends THREE.Curve<THREE.Vector3> {
  constructor(
    private readonly base: THREE.Curve<THREE.Vector3>,
    private readonly heightFn: (x: number, z: number) => number
  ) {
    super();
  }
  public override getPoint(t: number, optionalTarget = new THREE.Vector3()): THREE.Vector3 {
    this.base.getPoint(t, optionalTarget);
    optionalTarget.y = this.heightFn(optionalTarget.x, optionalTarget.z);
    return optionalTarget;
  }
}

/**
 * Builds a C¹-continuous CurvePath from 2D [x, z] waypoints with exact circular-arc
 * cubic Bezier fillets at every interior corner. Start & end tangents match the first
 * and last segment directions to machine precision!
 */
function buildFilletedPath(
  pts: [number, number][],
  radii: number | number[]
): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const n = pts.length;
  const v = pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
  if (n < 2) return path;

  let cursor = v[0].clone();
  for (let i = 1; i < n - 1; i++) {
    const prev = v[i - 1];
    const curr = v[i];
    const next = v[i + 1];
    const dIn = new THREE.Vector3().subVectors(curr, prev);
    const dOut = new THREE.Vector3().subVectors(next, curr);
    const lenIn = dIn.length();
    const lenOut = dOut.length();
    if (lenIn < 1e-4 || lenOut < 1e-4) continue;
    dIn.divideScalar(lenIn);
    dOut.divideScalar(lenOut);

    const dot = THREE.MathUtils.clamp(dIn.dot(dOut), -0.9999, 0.9999);
    const turnAngle = Math.acos(dot); // 0 = straight, PI/2 = 90° corner
    if (turnAngle < 0.01) continue;

    const reqR = Array.isArray(radii) ? (radii[i - 1] ?? 32) : radii;
    const maxTrim = Math.min(lenIn * 0.48, lenOut * 0.48);
    const tanHalf = Math.tan(turnAngle * 0.5);
    const trim = Math.min(reqR * tanHalf, maxTrim);
    const effR = trim / tanHalf;
    // Exact cubic Bezier handle length for circular arc of angle turnAngle
    const handle = effR * (4 / 3) * Math.tan(turnAngle * 0.25);

    const pStart = curr.clone().addScaledVector(dIn, -trim);
    const pEnd = curr.clone().addScaledVector(dOut, trim);
    if (cursor.distanceToSquared(pStart) > 1e-5) {
      path.add(new THREE.LineCurve3(cursor.clone(), pStart.clone()));
    }
    path.add(
      new THREE.CubicBezierCurve3(
        pStart,
        pStart.clone().addScaledVector(dIn, handle),
        pEnd.clone().addScaledVector(dOut, -handle),
        pEnd
      )
    );
    cursor = pEnd.clone();
  }
  if (cursor.distanceToSquared(v[n - 1]) > 1e-5) {
    path.add(new THREE.LineCurve3(cursor.clone(), v[n - 1].clone()));
  }
  return path;
}

/** Smooth single-edge CubicBezier turnout curve with exact port tangents */
function buildTurnoutCurve(a: NetworkPort, b: NetworkPort): THREE.CubicBezierCurve3 {
  const p0 = new THREE.Vector3(a.x, 0, a.z);
  const p3 = new THREE.Vector3(b.x, 0, b.z);
  const f0 = new THREE.Vector3(a.fx, 0, a.fz);
  const f1 = new THREE.Vector3(b.fx, 0, b.fz);
  const d = p0.distanceTo(p3);
  const dot = f0.dot(f1);
  // 0.39 * d closely tracks a true circular arc for 90° turns (R ≈ 31.6–35.8 m)
  const h = Math.abs(dot) < 0.15 ? d * 0.39 : d * 0.33;
  return new THREE.CubicBezierCurve3(
    p0,
    p0.clone().addScaledVector(f0, h),
    p3.clone().addScaledVector(f1, -h),
    p3
  );
}

/** Smooth teardrop terminal turnaround balloon loop from a double-track spine end */
function buildBalloonLoop(
  outPort: NetworkPort,
  inPort: NetworkPort,
  dirX: -1 | 1,
  neckLen: number,
  loopRadius: number
): THREE.CurvePath<THREE.Vector3> {
  // Starts at (outPort.x, outPort.z) heading (dirX, 0), widens smoothly around a circular
  // bulb of radius loopRadius centered at x = outPort.x + dirX * (neckLen + 38), returns to inPort.
  const path = new THREE.CurvePath<THREE.Vector3>();
  const x0 = outPort.x;
  const xNeck = x0 + dirX * neckLen;
  const xCtr = xNeck + dirX * 52;
  const zOut = outPort.z;
  const zIn = inPort.z;
  const zMid = (zOut + zIn) * 0.5;
  const sideSign = zOut >= zMid ? 1 : -1; // flare outward smoothly from exact double-track side (works at any Z!)
  const zPeak = zMid + sideSign * loopRadius;
  const zBackPeak = zMid - sideSign * loopRadius;
  const xApex = xCtr + dirX * loopRadius;

  const p0 = new THREE.Vector3(x0, 0, zOut);
  const p1 = new THREE.Vector3(xNeck, 0, zOut);
  if (neckLen > 0.5) path.add(new THREE.LineCurve3(p0, p1));

  // Smooth S-flare out to outer tangent of bulb (R >= 29 m everywhere)
  const p2 = new THREE.Vector3(xCtr, 0, zPeak);
  path.add(
    new THREE.CubicBezierCurve3(
      p1.clone(),
      new THREE.Vector3(xNeck + dirX * 26, 0, zOut),
      new THREE.Vector3(xCtr - dirX * 26, 0, zPeak),
      p2.clone()
    )
  );
  // First quarter circle to apex
  const p3 = new THREE.Vector3(xApex, 0, zMid);
  path.add(
    new THREE.CubicBezierCurve3(
      p2.clone(),
      new THREE.Vector3(xCtr + dirX * loopRadius * K_CIRCLE, 0, zPeak),
      new THREE.Vector3(xApex, 0, zMid + sideSign * loopRadius * K_CIRCLE),
      p3.clone()
    )
  );
  // Second quarter circle to opposite tangent
  const p4 = new THREE.Vector3(xCtr, 0, zBackPeak);
  path.add(
    new THREE.CubicBezierCurve3(
      p3.clone(),
      new THREE.Vector3(xApex, 0, zMid - sideSign * loopRadius * K_CIRCLE),
      new THREE.Vector3(xCtr + dirX * loopRadius * K_CIRCLE, 0, zBackPeak),
      p4.clone()
    )
  );
  // Smooth S-flare back into return rail
  const p5 = new THREE.Vector3(xNeck, 0, zIn);
  path.add(
    new THREE.CubicBezierCurve3(
      p4.clone(),
      new THREE.Vector3(xCtr - dirX * 26, 0, zBackPeak),
      new THREE.Vector3(xNeck + dirX * 26, 0, zIn),
      p5.clone()
    )
  );
  const p6 = new THREE.Vector3(x0, 0, zIn);
  if (neckLen > 0.5) path.add(new THREE.LineCurve3(p5, p6));
  return path;
}

/** Builds the single canonical shared-corridor tramway network for all 6 Karnapur routes */
export function buildSharedTramNetwork(): TramNetwork {
  const hubs: NetworkHub[] = [
    { id: 'W2', name: 'Площадь Ратуши', x: -1120, z: 0, halfSize: 40, setback: HUB_SETBACK },
    { id: 'W1', name: 'Мост Карна (Запад)', x: -440, z: 0, halfSize: 40, setback: HUB_SETBACK },
    { id: 'E1', name: 'Мост Карна (Восток)', x: 440, z: 0, halfSize: 40, setback: HUB_SETBACK },
    { id: 'E2', name: 'Привокзальная пл.', x: 1120, z: 0, halfSize: 40, setback: HUB_SETBACK },
    { id: 'NW', name: 'Северный мост (Запад)', x: -440, z: -780, halfSize: 40, setback: HUB_SETBACK },
    { id: 'NE', name: 'Северный мост (Восток)', x: 440, z: -780, halfSize: 40, setback: HUB_SETBACK },
    { id: 'SW', name: 'Южный мост (Запад)', x: -440, z: 780, halfSize: 40, setback: HUB_SETBACK },
    { id: 'SE', name: 'Южный мост (Восток)', x: 440, z: 780, halfSize: 40, setback: HUB_SETBACK },
    { id: 'S2', name: 'Развилка «Шоссе М-4»', x: 900, z: 1040, halfSize: 40, setback: HUB_SETBACK },
  ];

  const ports = new Map<string, NetworkPort>();
  const addHubPorts = (h: NetworkHub, dirs: ('E' | 'W' | 'N' | 'S')[]) => {
    const o = TRACK_HALF_SEP;
    const s = h.setback;
    const reg = (id: string, x: number, z: number, fx: number, fz: number) => {
      ports.set(id, { id, hubId: h.id, x, z, fx, fz, incoming: [], outgoing: [] });
    };
    for (const d of dirs) {
      if (d === 'E') {
        reg(`${h.id}_E_out`, h.x + s, h.z + o, 1, 0);
        reg(`${h.id}_E_in`, h.x + s, h.z - o, -1, 0);
      } else if (d === 'W') {
        reg(`${h.id}_W_out`, h.x - s, h.z - o, -1, 0);
        reg(`${h.id}_W_in`, h.x - s, h.z + o, 1, 0);
      } else if (d === 'S') {
        reg(`${h.id}_S_out`, h.x - o, h.z + s, 0, 1);
        reg(`${h.id}_S_in`, h.x + o, h.z + s, 0, -1);
      } else if (d === 'N') {
        reg(`${h.id}_N_out`, h.x + o, h.z - s, 0, -1);
        reg(`${h.id}_N_in`, h.x - o, h.z - s, 0, 1);
      }
    }
  };

  for (const h of hubs) addHubPorts(h, ['E', 'W', 'N', 'S']);

  const edges = new Map<string, NetworkEdge>();
  let seedCounter = 11.3;
  const dummyRoute = ROUTE_SPECS.route4;

  const addEdge = (opts: {
    id: string;
    from: string;
    to: string;
    label: string;
    curve: THREE.Curve<THREE.Vector3>;
    isTurnout?: boolean;
    isSpine?: boolean;
    isSingleTrack?: boolean;
    isLoop?: boolean;
    turnSide?: -1 | 0 | 1;
    classifyRouteId: RouteId;
    wearMultiplier?: number;
    stops?: EdgeStopDef[];
    signals?: EdgeSignalDef[];
    allowCars?: boolean;
    precomputedSpline?: TrackSpline;
    isSharedReverseTrack?: boolean;
    isTemple?: boolean;
    isTempleApproach?: boolean;
  }) => {
    const pA = ports.get(opts.from)!;
    const pB = ports.get(opts.to)!;
    const spline =
      opts.precomputedSpline ??
      new TrackSpline([], ROUTE_SPECS[opts.classifyRouteId] ?? dummyRoute, {
        seed: (seedCounter += 7.9),
        wearMultiplier: opts.wearMultiplier ?? (opts.isTurnout ? 0.35 : 0.92),
        stepM: 0.72,
        curve: opts.curve,
        isOpen: true,
        isTurnout: Boolean(opts.isTurnout),
        forceForest: Boolean(opts.isSingleTrack),
        classifyRouteId: opts.classifyRouteId,
      });
    const edge: NetworkEdge = {
      id: opts.id,
      fromPort: opts.from,
      toPort: opts.to,
      label: opts.label,
      spline,
      isTurnout: Boolean(opts.isTurnout),
      isSpine: Boolean(opts.isSpine),
      isSingleTrack: Boolean(opts.isSingleTrack),
      isLoop: Boolean(opts.isLoop),
      turnSide: opts.turnSide ?? 0,
      routes: [],
      stops: opts.stops ?? [],
      signals: opts.signals ?? [],
      allowCars: opts.allowCars ?? (!opts.isTurnout && !opts.isSingleTrack && !opts.isLoop),
      isSharedReverseTrack: Boolean(opts.isSharedReverseTrack),
      isTemple: Boolean(opts.isTemple),
      isTempleApproach: Boolean(opts.isTempleApproach),
    };
    edges.set(edge.id, edge);
    pA.outgoing.push(edge.id);
    pB.incoming.push(edge.id);
  };

  // === 1. THREE SHARED DOUBLE-TRACK RIVER CROSSINGS & CENTRAL SPINE ===
  const spineHeight = (x: number) => getMainBridgeElevation(x);

  // West Esplanade (W2 <-> W1, x ∈ [-1086, -474], 612 m; depot_west merges near x = -790)
  addEdge({
    id: 'sp_we_west',
    from: 'W2_E_out',
    to: 'W1_W_in',
    label: 'Западная эспланада (→ Восток)',
    curve: new THREE.LineCurve3(
      new THREE.Vector3(ports.get('W2_E_out')!.x, 0, TRACK_HALF_SEP),
      new THREE.Vector3(ports.get('W1_W_in')!.x, 0, TRACK_HALF_SEP)
    ),
    isSpine: true,
    classifyRouteId: 'route4',
    stops: [
      { id: 'st_hall_e', name: 'Сквер Ратуши', subtitle: 'К мосту Карна', u: 0.24, busyness: 10 },
      { id: 'st_esp_e', name: 'Западная эспланада', subtitle: 'Бульварная аллея', u: 0.78, busyness: 9 },
    ],
    signals: [{ id: 'sig_w1_w', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
  });
  addEdge({
    id: 'sp_ew_west',
    from: 'W1_W_out',
    to: 'W2_E_in',
    label: 'Западная эспланада (← Запад)',
    curve: new THREE.LineCurve3(
      new THREE.Vector3(ports.get('W1_W_out')!.x, 0, -TRACK_HALF_SEP),
      new THREE.Vector3(ports.get('W2_E_in')!.x, 0, -TRACK_HALF_SEP)
    ),
    isSpine: true,
    classifyRouteId: 'route4',
    stops: [
      { id: 'st_esp_w', name: 'Западная эспланада', subtitle: 'От моста Карна', u: 0.24, busyness: 9 },
      { id: 'st_hall_w', name: 'Площадь Ратуши', subtitle: 'Пересадка к лесу и рынку', u: 0.76, busyness: 11 },
    ],
    signals: [{ id: 'sig_w_esp', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
  });

  // Central Karna Bridge & Viaducts (W1 <-> E1, z = ±2.15, x ∈ [-406, +406], 812 m)
  addEdge({
    id: 'sp_we_bridge',
    from: 'W1_E_out',
    to: 'E1_W_in',
    label: 'Мост Карна (→ Восток)',
    signals: [{ id: 'sig_e1_w', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
    curve: new ElevatedCurve(
      new THREE.LineCurve3(
        new THREE.Vector3(ports.get('W1_E_out')!.x, 0, TRACK_HALF_SEP),
        new THREE.Vector3(ports.get('E1_W_in')!.x, 0, TRACK_HALF_SEP)
      ),
      spineHeight
    ),
    isSpine: true,
    classifyRouteId: 'route4',
    wearMultiplier: 0.85,
  });
  addEdge({
    id: 'sp_ew_bridge',
    from: 'E1_W_out',
    to: 'W1_E_in',
    label: 'Мост Карна (← Запад)',
    signals: [{ id: 'sig_w1_e', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
    curve: new ElevatedCurve(
      new THREE.LineCurve3(
        new THREE.Vector3(ports.get('E1_W_out')!.x, 0, -TRACK_HALF_SEP),
        new THREE.Vector3(ports.get('W1_E_in')!.x, 0, -TRACK_HALF_SEP)
      ),
      spineHeight
    ),
    isSpine: true,
    classifyRouteId: 'route4',
    wearMultiplier: 0.85,
  });

  // Station Boulevard (E1 <-> E2, x ∈ [+474, +1086], 612 m; depot_east merges near x = +746)
  addEdge({
    id: 'sp_we_east',
    from: 'E1_E_out',
    to: 'E2_W_in',
    label: 'Вокзальный пр. (→ Восток)',
    curve: new THREE.LineCurve3(
      new THREE.Vector3(ports.get('E1_E_out')!.x, 0, TRACK_HALF_SEP),
      new THREE.Vector3(ports.get('E2_W_in')!.x, 0, TRACK_HALF_SEP)
    ),
    isSpine: true,
    classifyRouteId: 'route4',
    stops: [
      { id: 'st_be_e', name: 'Вокзальный пр.', subtitle: 'Спуск с моста Карна', u: 0.24, busyness: 9 },
      { id: 'st_arc_e', name: 'Торговые аркады', subtitle: 'К вокзалу Карнапур', u: 0.78, busyness: 10 },
    ],
    signals: [{ id: 'sig_e_blvd', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
  });
  addEdge({
    id: 'sp_ew_east',
    from: 'E2_W_out',
    to: 'E1_E_in',
    label: 'Вокзальный пр. (← Запад)',
    curve: new THREE.LineCurve3(
      new THREE.Vector3(ports.get('E2_W_out')!.x, 0, -TRACK_HALF_SEP),
      new THREE.Vector3(ports.get('E1_E_in')!.x, 0, -TRACK_HALF_SEP)
    ),
    isSpine: true,
    classifyRouteId: 'route4',
    stops: [
      { id: 'st_be_w', name: 'Привокзальная пл.', subtitle: 'От вокзала и порта', u: 0.24, busyness: 10 },
      { id: 'st_arc_w', name: 'Восточная застава', subtitle: 'К мосту Карна', u: 0.78, busyness: 9 },
    ],
    signals: [{ id: 'sig_e_ret', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
  });

  // NEW North Arch Bridge (NW <-> NE, z = -780 ± 2.15, 812 m)
  addEdge({
    id: 'br_n_we',
    from: 'NW_E_out',
    to: 'NE_W_in',
    label: 'Северный арковый мост (→ Восток)',
    signals: [{ id: 'sig_ne_w', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
    curve: new ElevatedCurve(
      new THREE.LineCurve3(
        new THREE.Vector3(ports.get('NW_E_out')!.x, 0, ports.get('NW_E_out')!.z),
        new THREE.Vector3(ports.get('NE_W_in')!.x, 0, ports.get('NE_W_in')!.z)
      ),
      spineHeight
    ),
    isSpine: true,
    classifyRouteId: 'route1',
    wearMultiplier: 0.78,
  });
  addEdge({
    id: 'br_n_ew',
    from: 'NE_W_out',
    to: 'NW_E_in',
    label: 'Северный арковый мост (← Запад)',
    signals: [{ id: 'sig_nw_e', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
    curve: new ElevatedCurve(
      new THREE.LineCurve3(
        new THREE.Vector3(ports.get('NE_W_out')!.x, 0, ports.get('NE_W_out')!.z),
        new THREE.Vector3(ports.get('NW_E_in')!.x, 0, ports.get('NW_E_in')!.z)
      ),
      spineHeight
    ),
    isSpine: true,
    classifyRouteId: 'route18',
    wearMultiplier: 0.78,
  });

  // NEW South Cable-Stayed Bridge (SW <-> SE, z = +780 ± 2.15, 812 m)
  addEdge({
    id: 'br_s_we',
    from: 'SW_E_out',
    to: 'SE_W_in',
    label: 'Южный вантовый мост (→ Восток)',
    signals: [{ id: 'sig_se_w', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
    curve: new ElevatedCurve(
      new THREE.LineCurve3(
        new THREE.Vector3(ports.get('SW_E_out')!.x, 0, ports.get('SW_E_out')!.z),
        new THREE.Vector3(ports.get('SE_W_in')!.x, 0, ports.get('SE_W_in')!.z)
      ),
      spineHeight
    ),
    isSpine: true,
    classifyRouteId: 'route7',
    wearMultiplier: 0.72,
  });
  addEdge({
    id: 'br_s_ew',
    from: 'SE_W_out',
    to: 'SW_E_in',
    label: 'Южный вантовый мост (← Запад)',
    signals: [{ id: 'sig_sw_e', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 }],
    curve: new ElevatedCurve(
      new THREE.LineCurve3(
        new THREE.Vector3(ports.get('SE_W_out')!.x, 0, ports.get('SE_W_out')!.z),
        new THREE.Vector3(ports.get('SW_E_in')!.x, 0, ports.get('SW_E_in')!.z)
      ),
      spineHeight
    ),
    isSpine: true,
    classifyRouteId: 'route22',
    wearMultiplier: 0.72,
  });

  // === 2. TERMINAL BALLOON TURNAROUND LOOPS ===
  // East: Вокзал Карнапур (x ∈ [1154, 1265], station building proudly placed at x = 1330!)
  addEdge({
    id: 'loop_east',
    from: 'E2_E_out',
    to: 'E2_E_in',
    label: 'Кольцо «Вокзал Карнапур»',
    curve: buildBalloonLoop(ports.get('E2_E_out')!, ports.get('E2_E_in')!, 1, 28, 31),
    isLoop: true,
    turnSide: 0,
    classifyRouteId: 'route4',
    stops: [
      { id: 'st_station', name: 'Вокзал Карнапур', subtitle: 'Конечная · Главный узел', u: 0.5, busyness: 12 },
    ],
  });

  // West: Ратушный разворот (x ∈ [-1315, -1154], pond at x = -1284, clears cor_forest!)
  addEdge({
    id: 'loop_west',
    from: 'W2_W_out',
    to: 'W2_W_in',
    label: 'Разворот «Площадь Ратуши»',
    curve: buildBalloonLoop(ports.get('W2_W_out')!, ports.get('W2_W_in')!, -1, 78, 31),
    isLoop: true,
    turnSide: 0,
    classifyRouteId: 'route4',
    stops: [
      { id: 'st_depot_w', name: 'Ратушное кольцо', subtitle: 'Западный терминал · отстой', u: 0.5, busyness: 9 },
    ],
  });

  // Dedicated layover turnaround loops (accessible via [Y] switch from hubs; 0 AI trams so players can park & rest!)
  addEdge({
    id: 'loop_nw',
    from: 'NW_E_in',
    to: 'NW_E_out',
    label: 'Кольцо «Северная» (отстой)',
    curve: buildBalloonLoop(ports.get('NW_E_in')!, ports.get('NW_E_out')!, -1, 102, 34),
    isLoop: true,
    allowCars: false,
    turnSide: 0,
    classifyRouteId: 'route18',
    stops: [
      { id: 'st_loop_nw', name: 'К/ст «Северная»', subtitle: 'Разворотное кольцо · отстой', u: 0.5, busyness: 4 },
    ],
  });
  addEdge({
    id: 'loop_ne',
    from: 'NE_W_in',
    to: 'NE_W_out',
    label: 'Кольцо «Порт» (отстой)',
    curve: buildBalloonLoop(ports.get('NE_W_in')!, ports.get('NE_W_out')!, 1, 102, 34),
    isLoop: true,
    allowCars: false,
    turnSide: 0,
    classifyRouteId: 'route1',
    stops: [
      { id: 'st_loop_ne', name: 'К/ст «Порт и Доки»', subtitle: 'Разворотное кольцо · отстой', u: 0.5, busyness: 4 },
    ],
  });
  addEdge({
    id: 'loop_sw',
    from: 'SW_E_in',
    to: 'SW_E_out',
    label: 'Кольцо «Южная» (отстой)',
    curve: buildBalloonLoop(ports.get('SW_E_in')!, ports.get('SW_E_out')!, -1, 102, 34),
    isLoop: true,
    allowCars: false,
    turnSide: 0,
    classifyRouteId: 'route22',
    stops: [
      { id: 'st_loop_sw', name: 'К/ст «Южный мост»', subtitle: 'Разворотное кольцо · отстой', u: 0.5, busyness: 4 },
    ],
  });
  addEdge({
    id: 'loop_se',
    from: 'SE_W_in',
    to: 'SE_W_out',
    label: 'Кольцо «Восточная» (отстой)',
    curve: buildBalloonLoop(ports.get('SE_W_in')!, ports.get('SE_W_out')!, 1, 102, 34),
    isLoop: true,
    allowCars: false,
    turnSide: 0,
    classifyRouteId: 'route7',
    stops: [
      { id: 'st_loop_se', name: 'К/ст «Юго-Восточная»', subtitle: 'Разворотное кольцо · отстой', u: 0.5, busyness: 4 },
    ],
  });

  // Narrow historic market alley corridor (route №9: W2_N_out -> tight shop-lined lane 10 km/h -> W1_N_in)
  const w2nOut = ports.get('W2_N_out')!;
  const w1nIn = ports.get('W1_N_in')!;
  addEdge({
    id: 'cor_alley',
    from: 'W2_N_out',
    to: 'W1_N_in',
    label: 'Торговый переулок (10 км/ч)',
    allowCars: false,
    curve: buildFilletedPath(
      [
        [w2nOut.x, w2nOut.z],
        [w2nOut.x, -320],
        [-880, -320],
        [-880, -420],
        [-640, -420],
        [-640, -320],
        [w1nIn.x, -320],
        [w1nIn.x, w1nIn.z],
      ],
      [52, 46, 46, 46, 46, 52]
    ),
    classifyRouteId: 'route9',
    wearMultiplier: 1.25,
    stops: [
      { id: 'st_al_spice', name: 'Лавка пряностей', subtitle: 'Узкий переулок · 10 км/ч', u: 0.3, busyness: 7 },
      { id: 'st_al_rows', name: 'Торговые ряды', subtitle: 'Старый базар · центр', u: 0.5, busyness: 10 },
      { id: 'st_al_tea', name: 'Чайный переулок', subtitle: 'Выезд к Парку Раджбаг', u: 0.72, busyness: 6 },
    ],
    signals: [{ id: 'sig_alley_w1', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 }],
  });

  // === 3. GIANT SINGLE-TRACK PINE FOREST LINE (№12, ~5.3 km woodland loop!) ===
  const w2OutX = ports.get('W2_W_out')!.x; // -1154
  const fR = 34;
  const fH = fR * K_CIRCLE;
  const fX = w2OutX - fR; // -1188
  const forestPath = new THREE.CurvePath<THREE.Vector3>();
  forestPath.add(
    new THREE.CubicBezierCurve3(
      new THREE.Vector3(w2OutX, 0, -TRACK_HALF_SEP),
      new THREE.Vector3(w2OutX - fH, 0, -TRACK_HALF_SEP),
      new THREE.Vector3(fX, 0, -TRACK_HALF_SEP - fR + fH),
      new THREE.Vector3(fX, 0, -TRACK_HALF_SEP - fR)
    )
  );
  const forestBody = buildFilletedPath(
    [
      [fX, -TRACK_HALF_SEP - fR],
      [fX, -440],
      [-1490, -940],
      [-1990, -960],
      [-2280, -640],
      [-2280, 640],
      [-1990, 960],
      [-1490, 940],
      [fX, 440],
      [fX, TRACK_HALF_SEP + fR],
    ],
    [130, 145, 138, 138, 138, 138, 145, 130]
  );
  for (const c of forestBody.curves) forestPath.add(c);
  forestPath.add(
    new THREE.CubicBezierCurve3(
      new THREE.Vector3(fX, 0, TRACK_HALF_SEP + fR),
      new THREE.Vector3(fX, 0, TRACK_HALF_SEP + fR - fH),
      new THREE.Vector3(w2OutX - fH, 0, TRACK_HALF_SEP),
      new THREE.Vector3(w2OutX, 0, TRACK_HALF_SEP)
    )
  );
  addEdge({
    id: 'cor_forest',
    from: 'W2_W_out',
    to: 'W2_W_in',
    label: 'Большой Сосновый бор (однопутка)',
    curve: new ElevatedCurve(forestPath, (x, z) => getForestElevation(x, z)),
    isSingleTrack: true,
    turnSide: 1,
    classifyRouteId: 'route12',
    allowCars: false,
    stops: [
      { id: 'st_f_edge', name: 'Опушка леса', subtitle: 'Выход из города', u: 0.05, busyness: 7, isForest: true },
      { id: 'st_f_mill', name: 'Старая лесопилка', subtitle: 'Северный въезд в бор', u: 0.13, busyness: 4, isForest: true },
      { id: 'st_f_ridge', name: 'Северный гребень', subtitle: 'Хвойная просека', u: 0.21, busyness: 4, isForest: true },
      { id: 'st_f_brook', name: 'Ручей Светлый', subtitle: 'Тихий мостик', u: 0.29, busyness: 4, isForest: true },
      { id: 'st_f_pine', name: 'Сосновый бор', subtitle: 'Вековые сосны', u: 0.37, busyness: 5, isForest: true },
      { id: 'st_f_glade', name: 'Дальние мхи', subtitle: 'Заповедный холм', u: 0.44, busyness: 3, isForest: true },
      { id: 'st_f_pass', name: 'Берёзовый разъезд', subtitle: 'Лесной разъезд', u: 0.5, busyness: 6, isForest: true },
      { id: 'st_f_cape', name: 'Сосновый мыс', subtitle: 'Дальний поворот', u: 0.58, busyness: 5, isForest: true },
      { id: 'st_f_lake', name: 'Озеро Сосновое', subtitle: 'Тропа к причалу', u: 0.67, busyness: 8, isForest: true },
      { id: 'st_f_camp', name: 'Лесная станция', subtitle: 'Турбаза и тропы', u: 0.76, busyness: 6, isForest: true },
      { id: 'st_f_rng', name: 'Кордон лесника', subtitle: 'Южный холм', u: 0.85, busyness: 3, isForest: true },
      { id: 'st_f_mead', name: 'Грибная поляна', subtitle: 'Перед опушкой', u: 0.94, busyness: 5, isForest: true },
    ],
    // Strictly ZERO traffic signals in the forest!
    signals: [],
  });

  // === 3B. BIDIRECTIONAL SINGLE-TRACK MOUNTAIN TEMPLE LINE (Route 14: NW -> Surya Mandir) ===
  {
    const { summitX, summitZ, peakY, forkX, forkZ, entryZ } = TEMPLE_MOUNTAIN;
    ports.set('T_FORK_N', { id: 'T_FORK_N', hubId: 'NW', x: forkX, z: forkZ, fx: 0, fz: -1, incoming: [], outgoing: [] });
    ports.set('T_FORK_S', { id: 'T_FORK_S', hubId: 'NW', x: forkX, z: forkZ, fx: 0, fz: 1, incoming: [], outgoing: [] });
    ports.set('T_SUMMIT_in', { id: 'T_SUMMIT_in', hubId: 'NW', x: summitX, z: entryZ, fx: 0, fz: -1, incoming: [], outgoing: [] });
    ports.set('T_SUMMIT_out', { id: 'T_SUMMIT_out', hubId: 'NW', x: summitX, z: entryZ, fx: 0, fz: 1, incoming: [], outgoing: [] });

    const nwNOut = ports.get('NW_N_out')!;
    const nwNIn = ports.get('NW_N_in')!;
    const entryPath = new THREE.CurvePath<THREE.Vector3>();
    entryPath.add(new THREE.LineCurve3(new THREE.Vector3(nwNOut.x, 0, nwNOut.z), new THREE.Vector3(nwNOut.x, 0, -990)));
    entryPath.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(nwNOut.x, 0, -990),
        new THREE.Vector3(nwNOut.x, 0, -1032),
        new THREE.Vector3(forkX, 0, -1044),
        new THREE.Vector3(forkX, 0, forkZ)
      )
    );
    addEdge({
      id: 't_temple_entry',
      from: 'NW_N_out',
      to: 'T_FORK_N',
      label: 'Горная ветка · Храм Сурья-Мандир (№14)',
      curve: entryPath,
      isSingleTrack: true,
      isTempleApproach: true,
      turnSide: 0,
      classifyRouteId: 'route14',
      allowCars: false,
      stops: [],
      signals: [],
    });

    const templeStemPath = buildFilletedPath(
      [
        [forkX, forkZ],
        [forkX, -1260],
        [-640, -1440],
        [-880, -1390],
        [-1140, -1580],
        [summitX, -1790],
        [summitX, entryZ],
      ],
      [78, 82, 82, 82, 78]
    );
    addEdge({
      id: 'cor_temple_stem_up',
      from: 'T_FORK_N',
      to: 'T_SUMMIT_in',
      label: 'Подъём к храму Сурья-Мандир (однопутка)',
      curve: new ElevatedCurve(templeStemPath, (x, z) => getTempleElevation(x, z)),
      isSingleTrack: true,
      isTemple: true,
      turnSide: 0,
      classifyRouteId: 'route14',
      wearMultiplier: 1.18,
      allowCars: false,
      stops: [
        { id: 'st_tmp_gate_u', name: 'Ворота заповедника', subtitle: 'Въезд в тенистый лес', u: 0.08, busyness: 6, isForest: true },
        { id: 'st_tmp_gorge_u', name: 'Тенистое ущелье', subtitle: 'Горная просека', u: 0.42, busyness: 4, isForest: true },
        { id: 'st_tmp_bend_u', name: 'Храмовый серпантин', subtitle: 'Смотровой склон', u: 0.76, busyness: 5, isForest: true },
      ],
      signals: [],
    });

    // Teardrop single-track turnaround loop on the flat summit plateau encircling Surya Mandir temple
    const R = 38;
    const loopPath = new THREE.CurvePath<THREE.Vector3>();
    loopPath.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(summitX, peakY, entryZ),
        new THREE.Vector3(summitX, peakY, entryZ - 32),
        new THREE.Vector3(summitX + R, peakY, summitZ + 34),
        new THREE.Vector3(summitX + R, peakY, summitZ)
      )
    );
    loopPath.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(summitX + R, peakY, summitZ),
        new THREE.Vector3(summitX + R, peakY, summitZ - R * K_CIRCLE),
        new THREE.Vector3(summitX + R * K_CIRCLE, peakY, summitZ - R),
        new THREE.Vector3(summitX, peakY, summitZ - R)
      )
    );
    loopPath.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(summitX, peakY, summitZ - R),
        new THREE.Vector3(summitX - R * K_CIRCLE, peakY, summitZ - R),
        new THREE.Vector3(summitX - R, peakY, summitZ - R * K_CIRCLE),
        new THREE.Vector3(summitX - R, peakY, summitZ)
      )
    );
    loopPath.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(summitX - R, peakY, summitZ),
        new THREE.Vector3(summitX - R, peakY, summitZ + 34),
        new THREE.Vector3(summitX, peakY, entryZ - 32),
        new THREE.Vector3(summitX, peakY, entryZ)
      )
    );
    addEdge({
      id: 'loop_temple',
      from: 'T_SUMMIT_in',
      to: 'T_SUMMIT_out',
      label: 'К/ст Храм Сурья-Мандир',
      curve: loopPath,
      isSingleTrack: true,
      isLoop: true,
      isTemple: true,
      turnSide: 0,
      classifyRouteId: 'route14',
      wearMultiplier: 1.05,
      allowCars: false,
      stops: [
        { id: 'st_tmp_summit', name: 'Храм Сурья-Мандир', subtitle: 'Конечная · Вершина горы', u: 0.5, busyness: 12, isForest: true },
      ],
      signals: [],
    });

    // Exact reversed descent along the very same physical rail and overhead wire!
    const stemUpEdge = edges.get('cor_temple_stem_up')!;
    const revSpline = reverseTrackSpline(stemUpEdge.spline, ROUTE_SPECS.route14);
    addEdge({
      id: 'cor_temple_stem_dn',
      from: 'T_SUMMIT_out',
      to: 'T_FORK_S',
      label: 'Спуск от храма Сурья-Мандир (однопутка)',
      curve: templeStemPath,
      precomputedSpline: revSpline,
      isSingleTrack: true,
      isSharedReverseTrack: true,
      isTemple: true,
      turnSide: 0,
      classifyRouteId: 'route14',
      allowCars: false,
      stops: [
        { id: 'st_tmp_bend_d', name: 'Храмовый серпантин', subtitle: 'К центру города', u: 0.24, busyness: 4, isForest: true },
        { id: 'st_tmp_gorge_d', name: 'Тенистое ущелье', subtitle: 'К центру города', u: 0.58, busyness: 4, isForest: true },
        { id: 'st_tmp_gate_d', name: 'Ворота заповедника', subtitle: 'К Северному мосту', u: 0.92, busyness: 6, isForest: true },
      ],
      signals: [],
    });

    const exitPath = new THREE.CurvePath<THREE.Vector3>();
    exitPath.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(forkX, 0, forkZ),
        new THREE.Vector3(forkX, 0, -1044),
        new THREE.Vector3(nwNIn.x, 0, -1032),
        new THREE.Vector3(nwNIn.x, 0, -990)
      )
    );
    exitPath.add(new THREE.LineCurve3(new THREE.Vector3(nwNIn.x, 0, -990), new THREE.Vector3(nwNIn.x, 0, nwNIn.z)));
    addEdge({
      id: 't_temple_exit',
      from: 'T_FORK_S',
      to: 'NW_N_in',
      label: 'Спуск к Северному мосту (№14)',
      curve: exitPath,
      isSingleTrack: true,
      isTempleApproach: true,
      turnSide: 0,
      classifyRouteId: 'route14',
      allowCars: false,
      stops: [],
      signals: [],
    });
  }

  // === 4. FOUR INNER RIVERFRONT AVENUES (linking central spine to North & South river bridges) ===
  // NW riverfront: Парк Раджбаг (W1_N_out -> NW_S_in, road-free park greenway!)
  addEdge({
    id: 'riv_nw_n',
    from: 'W1_N_out',
    to: 'NW_S_in',
    label: 'Парк Раджбаг · Набережная',
    curve: buildFilletedPath(
      [
        [ports.get('W1_N_out')!.x, ports.get('W1_N_out')!.z],
        [ports.get('W1_N_out')!.x, -175],
        [-255, -175],
        [-255, -605],
        [ports.get('NW_S_in')!.x, -605],
        [ports.get('NW_S_in')!.x, ports.get('NW_S_in')!.z],
      ],
      [44, 48, 48, 44]
    ),
    classifyRouteId: 'route1',
    stops: [
      { id: 'st_nw_post', name: 'Главпочтамт', subtitle: 'Старые аркады', u: 0.14, busyness: 8 },
      { id: 'st_nw_park', name: 'Аллея Раджбаг', subtitle: 'Обособленная линия в парке', u: 0.45, busyness: 7 },
      { id: 'st_nw_north', name: 'Северная лужайка', subtitle: 'К Северному арковому мосту', u: 0.78, busyness: 7 },
    ],
    signals: [],
  });

  // NE riverfront: Портовые причалы (NE_S_out -> E1_N_in)
  addEdge({
    id: 'riv_ne_s',
    from: 'NE_S_out',
    to: 'E1_N_in',
    label: 'Портовые причалы · Доки',
    curve: buildFilletedPath(
      [
        [ports.get('NE_S_out')!.x, ports.get('NE_S_out')!.z],
        [ports.get('NE_S_out')!.x, -605],
        [255, -605],
        [255, -175],
        [ports.get('E1_N_in')!.x, -175],
        [ports.get('E1_N_in')!.x, ports.get('E1_N_in')!.z],
      ],
      [44, 48, 48, 44]
    ),
    classifyRouteId: 'route18',
    stops: [
      { id: 'st_ne_wh', name: 'Портовые склады', subtitle: 'У Северного моста', u: 0.18, busyness: 8 },
      { id: 'st_ne_pier', name: 'Грузовые причалы', subtitle: 'Краны и контейнеры', u: 0.52, busyness: 9 },
      { id: 'st_ne_ind', name: 'Промплощадка', subtitle: 'К вокзалу и мосту Карна', u: 0.84, busyness: 8 },
    ],
    signals: [{ id: 'sig_ne_dock', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 }],
  });

  // SW riverfront: Южная набережная и рынок (SW_N_out -> W1_S_in)
  addEdge({
    id: 'riv_sw_n',
    from: 'SW_N_out',
    to: 'W1_S_in',
    label: 'Южная набережная · Рынок',
    curve: buildFilletedPath(
      [
        [ports.get('SW_N_out')!.x, ports.get('SW_N_out')!.z],
        [ports.get('SW_N_out')!.x, 605],
        [-255, 605],
        [-255, 175],
        [ports.get('W1_S_in')!.x, 175],
        [ports.get('W1_S_in')!.x, ports.get('W1_S_in')!.z],
      ],
      [44, 48, 48, 44]
    ),
    classifyRouteId: 'route7',
    stops: [
      { id: 'st_sw_bay', name: 'Южный причал', subtitle: 'У вантового моста', u: 0.2, busyness: 8 },
      { id: 'st_sw_emb', name: 'Южная набережная', subtitle: 'Тихий путь вдоль Карны', u: 0.52, busyness: 7 },
      { id: 'st_sw_mkt', name: 'Южный рынок', subtitle: 'Брусчатка · базар', u: 0.84, busyness: 12 },
    ],
    signals: [{ id: 'sig_sw_mkt', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 }],
  });

  // SE riverfront: Восточная набережная (E1_S_out -> SE_N_in, road-free park promenade!)
  addEdge({
    id: 'riv_se_s',
    from: 'E1_S_out',
    to: 'SE_N_in',
    label: 'Восточная набережная · Сад',
    curve: buildFilletedPath(
      [
        [ports.get('E1_S_out')!.x, ports.get('E1_S_out')!.z],
        [ports.get('E1_S_out')!.x, 175],
        [255, 175],
        [255, 605],
        [ports.get('SE_N_in')!.x, 605],
        [ports.get('SE_N_in')!.x, ports.get('SE_N_in')!.z],
      ],
      [44, 48, 48, 44]
    ),
    classifyRouteId: 'route22',
    stops: [
      { id: 'st_se_prom', name: 'Восточная набережная', subtitle: 'Выделенка у реки', u: 0.24, busyness: 8 },
      { id: 'st_se_ghat', name: 'Южные ступени', subtitle: 'Парковый берег', u: 0.56, busyness: 7 },
      { id: 'st_se_cbl', name: 'Вантовая площадь', subtitle: 'К Южному мосту', u: 0.84, busyness: 8 },
    ],
    signals: [],
  });

  // === 5. FOUR GRAND OUTER DISTRICT BOULEVARDS (reaching z = ±1040, x = +1320!) ===
  // NW Outer: Обсерватория · Северный бульвар · Западная слобода (NW_N_out -> W2_N_in)
  addEdge({
    id: 'cor_nw',
    from: 'NW_N_out',
    to: 'W2_N_in',
    label: 'Обсерватория · Северный пр.',
    curve: buildFilletedPath(
      [
        [ports.get('NW_N_out')!.x, ports.get('NW_N_out')!.z],
        [ports.get('NW_N_out')!.x, -1040],
        [ports.get('W2_N_in')!.x, -1040],
        [ports.get('W2_N_in')!.x, ports.get('W2_N_in')!.z],
      ],
      [56, 56]
    ),
    classifyRouteId: 'route1',
    stops: [
      { id: 'st_nw_obs', name: 'Старая обсерватория', subtitle: 'Северная возвышенность', u: 0.22, busyness: 7 },
      { id: 'st_nw_thtr', name: 'Северный театр', subtitle: 'Зелёный проспект', u: 0.42, busyness: 9 },
      { id: 'st_nw_west', name: 'Западная слобода', subtitle: 'Жилые кварталы', u: 0.66, busyness: 8 },
      { id: 'st_nw_gate', name: 'Ратушные ворота', subtitle: 'К площади Ратуши', u: 0.88, busyness: 9 },
    ],
    signals: [{ id: 'sig_nw_1', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 }],
  });
  // Sync t_temple_entry's identical north-running wire segment (z >= -982) with cor_nw BEFORE concatClosedEdges
  // so Route 14 and Route 1 share the exact same polygonal wire and Route 14's pole tracks cor_nw's wire to 0.00 mm!
  {
    const tEnt = edges.get('t_temple_entry')!.spline;
    const cNw = edges.get('cor_nw')!.spline;
    const splitIdx = Math.max(0, tEnt.samples.findIndex((sm) => sm.basePos.z <= -982));
    if (splitIdx > 2 && splitIdx < tEnt.count - 2) {
      const sOff = tEnt.samples[splitIdx].s;
      const splitWirePt = cNw.sampleWire(sOff, new THREE.Vector3());
      const mergedSs: number[] = [];
      const mergedPts: THREE.Vector3[] = [];
      for (let k = 0; k < cNw.wireAnchorSs.length; k++) {
        const cs = cNw.wireAnchorSs[k];
        if (cs < sOff - 0.05) {
          mergedSs.push(cs);
          mergedPts.push(cNw.wireAnchorPts[k].clone());
        }
      }
      mergedSs.push(sOff);
      mergedPts.push(splitWirePt.clone());
      for (let k = 0; k < tEnt.wireAnchorSs.length; k++) {
        const gs = tEnt.wireAnchorSs[k];
        if (gs > sOff + 0.05) {
          mergedSs.push(gs);
          mergedPts.push(tEnt.wireAnchorPts[k].clone());
        }
      }
      tEnt.wireAnchorSs.length = 0;
      tEnt.wireAnchorPts.length = 0;
      tEnt.wireAnchorSs.push(...mergedSs);
      tEnt.wireAnchorPts.push(...mergedPts);
      for (let i = 0; i <= splitIdx; i++) {
        const sm = cNw.sample(tEnt.samples[i].s);
        tEnt.samples[i].wireY = sm.wireY;
        tEnt.samples[i].wireDx = sm.wireDx;
      }
    }
  }

  // SW Outer: Ремесленники · Южные сады · Пр. Ткачей (W2_S_out -> SW_S_in)
  addEdge({
    id: 'cor_sw',
    from: 'W2_S_out',
    to: 'SW_S_in',
    label: 'Старый город · Южные сады',
    curve: buildFilletedPath(
      [
        [ports.get('W2_S_out')!.x, ports.get('W2_S_out')!.z],
        [ports.get('W2_S_out')!.x, 1040],
        [ports.get('SW_S_in')!.x, 1040],
        [ports.get('SW_S_in')!.x, ports.get('SW_S_in')!.z],
      ],
      [56, 56]
    ),
    classifyRouteId: 'route7',
    stops: [
      { id: 'st_sw_crft', name: 'Ул. Ремесленников', subtitle: 'Южный квартал', u: 0.14, busyness: 8 },
      { id: 'st_sw_sub', name: 'Южные сады', subtitle: 'Старые усадьбы', u: 0.34, busyness: 7 },
      { id: 'st_sw_mead', name: 'Дальняя поляна', subtitle: 'Выделенный путь в парке', u: 0.58, busyness: 6 },
      { id: 'st_sw_weav', name: 'Пр. Ткачей', subtitle: 'К Южному вантовому мосту', u: 0.82, busyness: 10 },
    ],
    signals: [{ id: 'sig_sw_1', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 }],
  });

  // NE Outer: Канал Сагар · Северный маяк · Промпарк (E2_N_out -> NE_N_in)
  // Runs dead straight north along x = 1280 across CANAL_BRIDGE (1280, -420)!
  addEdge({
    id: 'cor_ne',
    from: 'E2_N_out',
    to: 'NE_N_in',
    label: 'Канал Сагар · Северный мыс',
    curve: new ElevatedCurve(
      buildFilletedPath(
        [
          [ports.get('E2_N_out')!.x, ports.get('E2_N_out')!.z],
          [ports.get('E2_N_out')!.x, -145],
          [CANAL_BRIDGE.centerX, -145],
          [CANAL_BRIDGE.centerX, -1040],
          [ports.get('NE_N_in')!.x, -1040],
          [ports.get('NE_N_in')!.x, ports.get('NE_N_in')!.z],
        ],
        [38, 40, 56, 56]
      ),
      (x, z) => (x > 1220 && z < -240 ? getCanalElevation(z) : 0)
    ),
    classifyRouteId: 'route18',
    stops: [
      { id: 'st_ne_dep', name: 'Депо Северное', subtitle: 'Перед каналом Сагар', u: 0.1, busyness: 7 },
      { id: 'st_ne_can', name: 'Канал Сагар', subtitle: 'Железный мост и насыпь', u: 0.28, busyness: 6 },
      { id: 'st_ne_step', name: 'Северный пустырь', subtitle: 'Промветка без дороги', u: 0.44, busyness: 5 },
      { id: 'st_ne_cape', name: 'Северный маяк', subtitle: 'Крайняя северная точка', u: 0.62, busyness: 7 },
      { id: 'st_ne_yard', name: 'Северный терминал', subtitle: 'К Северному мосту', u: 0.84, busyness: 8 },
    ],
    signals: [{ id: 'sig_ne_1', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 }],
  });

  // SE Outer split at hub S2(900, 1040) for suburban route №31 (Шоссе М-4 -> д. Луговая)
  addEdge({
    id: 'cor_se_w',
    from: 'SE_S_out',
    to: 'S2_W_in',
    label: 'Университетский пр.',
    curve: buildFilletedPath(
      [
        [ports.get('SE_S_out')!.x, ports.get('SE_S_out')!.z],
        [ports.get('SE_S_out')!.x, ports.get('S2_W_in')!.z],
        [ports.get('S2_W_in')!.x, ports.get('S2_W_in')!.z],
      ],
      [56]
    ),
    classifyRouteId: 'route22',
    stops: [
      { id: 'st_se_univ', name: 'Университетский пр.', subtitle: 'Учебный городок', u: 0.52, busyness: 11 },
    ],
    signals: [
      { id: 'sig_se_1', distBeforeEnd: 9, cycleSec: 28, phaseSec: 0 },
    ],
  });

  addEdge({
    id: 'cor_se_e',
    from: 'S2_E_out',
    to: 'E2_S_in',
    label: 'Технопарк · Ботанический сад',
    curve: buildFilletedPath(
      [
        [ports.get('S2_E_out')!.x, ports.get('S2_E_out')!.z],
        [1320, ports.get('S2_E_out')!.z],
        [1320, 145],
        [ports.get('E2_S_in')!.x, 145],
        [ports.get('E2_S_in')!.x, ports.get('E2_S_in')!.z],
      ],
      [56, 40, 38]
    ),
    classifyRouteId: 'route22',
    stops: [
      { id: 'st_se_lib', name: 'Библиотека', subtitle: 'Книжные аркады', u: 0.14, busyness: 8 },
      { id: 'st_se_tech', name: 'Технопарк «Восток»', subtitle: 'Деловой квартал', u: 0.38, busyness: 10 },
      { id: 'st_se_bot', name: 'Ботанический сад', subtitle: 'Зелёная линия без дороги', u: 0.64, busyness: 7 },
      { id: 'st_se_stu', name: 'Аллея студентов', subtitle: 'К вокзалу Карнапур', u: 0.86, busyness: 9 },
    ],
    signals: [
      { id: 'sig_se_2', distBeforeEnd: 9, cycleSec: 28, phaseSec: 14 },
    ],
  });

  // Suburban corridor: Шоссе М-4 -> д. Луговая (CCW village loop around pond, zero self-intersections, 0 signals!)
  const s2Out = ports.get('S2_S_out')!;
  const s2In = ports.get('S2_S_in')!;
  const trackSep = TRACK_HALF_SEP * 2;
  addEdge({
    id: 'cor_village',
    from: 'S2_S_out',
    to: 'S2_S_in',
    label: 'Шоссе М-4 · д. Луговая',
    isLoop: true,
    allowCars: false,
    curve: buildFilletedPath(
      [
        [s2Out.x, s2Out.z],
        [s2Out.x, 1278],
        [2680, 1278],
        [2680, 580],
        [2290, 580],
        [2290, 1278 - trackSep],
        [s2In.x, 1278 - trackSep],
        [s2In.x, s2In.z],
      ],
      [52, 62, 62, 62, 62 - trackSep, 52 - trackSep]
    ),
    classifyRouteId: 'route31',
    wearMultiplier: 0.88,
    stops: [
      { id: 'st_vil_m4_out', name: 'Шоссе М-4 · Выезд', subtitle: 'В сторону деревни', u: 0.08, busyness: 6 },
      { id: 'st_vil_azs', name: 'АЗС «Восточная»', subtitle: 'Вдоль трассы М-4', u: 0.19, busyness: 4 },
      { id: 'st_vil_field', name: 'Пшеничное поле', subtitle: 'Поворот к Луговой', u: 0.3, busyness: 4 },
      { id: 'st_vil_edge', name: 'д. Луговая · Околица', subtitle: 'Восточная улица', u: 0.44, busyness: 7 },
      { id: 'st_vil_pond', name: 'Сельский пруд и часовня', subtitle: 'Центр деревни Луговая', u: 0.56, busyness: 9 },
      { id: 'st_vil_shop', name: 'Сельмаг · д. Луговая', subtitle: 'Западная улица', u: 0.68, busyness: 6 },
      { id: 'st_vil_m4_in', name: 'Трасса М-4 (в город)', subtitle: 'К Университетскому пр.', u: 0.86, busyness: 5 },
    ],
    signals: [],
  });

  // === 6. JUNCTION TURNOUT & THROUGH-CURVES INSIDE ALL 8 HUB PLAZAS ===
  const addTurn = (
    from: string,
    to: string,
    label: string,
    turnSide: -1 | 0 | 1,
    classifyRouteId: RouteId = 'route4'
  ) => {
    const pA = ports.get(from)!;
    const pB = ports.get(to)!;
    const id = `t_${from.replace('_in', '')}_to_${to.replace('_out', '')}`;
    addEdge({
      id,
      from,
      to,
      label,
      curve: buildTurnoutCurve(pA, pB),
      isTurnout: true,
      turnSide,
      classifyRouteId,
      allowCars: false,
    });
  };

  // Hub W2 (Площадь Ратуши)
  addTurn('W2_E_in', 'W2_W_out', 'Ратуша / Сосновый бор', 0);
  addTurn('W2_E_in', 'W2_S_out', 'Южные сады · Рынок', -1);
  addTurn('W2_E_in', 'W2_N_out', 'Торговый переулок (№9)', 1, 'route9');
  addTurn('W2_W_in', 'W2_E_out', 'Эспланада · Мост', 0);
  addTurn('W2_W_in', 'W2_S_out', 'Южные сады · Рынок', 1);
  addTurn('W2_W_in', 'W2_N_out', 'Торговый переулок (№9)', -1, 'route9');
  addTurn('W2_N_in', 'W2_S_out', 'Южные сады · Рынок', 0);
  addTurn('W2_N_in', 'W2_E_out', 'Эспланада · Мост', -1);
  addTurn('W2_N_in', 'W2_W_out', 'Ратуша / Сосновый бор', 1);

  // Hub W1 (Мост Карна — Запад)
  addTurn('W1_W_in', 'W1_E_out', 'Мост Карна (→ Восток)', 0);
  addTurn('W1_W_in', 'W1_N_out', 'Парк Раджбаг · Сев. мост', -1);
  addTurn('W1_E_in', 'W1_W_out', 'Площадь Ратуши', 0);
  addTurn('W1_E_in', 'W1_N_out', 'Парк Раджбаг · Сев. мост', 1);
  addTurn('W1_S_in', 'W1_N_out', 'Парк Раджбаг · Сев. мост', 0);
  addTurn('W1_S_in', 'W1_E_out', 'Мост Карна (→ Восток)', 1);
  addTurn('W1_S_in', 'W1_W_out', 'Площадь Ратуши · Лес', -1);
  addTurn('W1_N_in', 'W1_W_out', 'Площадь Ратуши (№9)', 1, 'route9');
  addTurn('W1_N_in', 'W1_E_out', 'Мост Карна (→ Восток)', -1, 'route9');

  // Hub E1 (Мост Карна — Восток)
  addTurn('E1_W_in', 'E1_E_out', 'Вокзальный пр.', 0);
  addTurn('E1_W_in', 'E1_S_out', 'Вост. наб. · Южн. мост', 1);
  addTurn('E1_E_in', 'E1_W_out', 'Мост Карна (← Запад)', 0);
  addTurn('E1_E_in', 'E1_S_out', 'Вост. наб. · Южн. мост', -1);
  addTurn('E1_N_in', 'E1_S_out', 'Вост. наб. · Южн. мост', 0);
  addTurn('E1_N_in', 'E1_E_out', 'Вокзальный пр.', -1);
  addTurn('E1_N_in', 'E1_W_out', 'Мост Карна (← Запад)', 1);

  // Hub E2 (Привокзальная пл.)
  addTurn('E2_W_in', 'E2_E_out', 'Вокзал Карнапур', 0);
  addTurn('E2_W_in', 'E2_N_out', 'Канал Сагар · Сев. маяк', -1);
  addTurn('E2_E_in', 'E2_W_out', 'Вокзальный пр. · Мост', 0);
  addTurn('E2_S_in', 'E2_N_out', 'Канал Сагар · Сев. маяк', 0);
  addTurn('E2_S_in', 'E2_W_out', 'Вокзальный пр. · Мост', -1);
  addTurn('E2_S_in', 'E2_E_out', 'Вокзал Карнапур', 1);

  // Hub NW (Северный мост — Запад)
  addTurn('NW_S_in', 'NW_N_out', 'Обсерватория · Северный пр.', 0, 'route1');
  addTurn('NW_S_in', 'NW_E_out', 'Северный арковый мост', 1, 'route1');
  addTurn('NW_N_in', 'NW_E_out', 'Северный арковый мост (№14)', -1, 'route14');
  addTurn('NW_E_in', 'NW_N_out', 'Обсерватория · Северный пр.', 1, 'route18');

  // Hub NE (Северный мост — Восток)
  addTurn('NE_N_in', 'NE_S_out', 'Портовые причалы · Доки', 0, 'route22');
  addTurn('NE_N_in', 'NE_W_out', 'Северный арковый мост', 1, 'route18');
  addTurn('NE_W_in', 'NE_S_out', 'Портовые причалы · Доки', 1, 'route1');

  // Hub SW (Южный мост — Запад)
  addTurn('SW_S_in', 'SW_N_out', 'Южная набережная · Рынок', 0, 'route12');
  addTurn('SW_S_in', 'SW_E_out', 'Южный вантовый мост', 1, 'route7');
  addTurn('SW_E_in', 'SW_N_out', 'Южная набережная · Рынок', 1, 'route22');

  // Hub SE (Южный мост — Восток)
  addTurn('SE_N_in', 'SE_S_out', 'Университет · Технопарк', 0, 'route22');
  addTurn('SE_N_in', 'SE_W_out', 'Южный вантовый мост', 1, 'route22');
  addTurn('SE_W_in', 'SE_S_out', 'Университет · Технопарк', 1, 'route7');

  // Hub S2 (Развилка «Шоссе М-4»)
  addTurn('S2_W_in', 'S2_E_out', 'Технопарк · Ботсад', 0, 'route7');
  addTurn('S2_W_in', 'S2_S_out', 'Шоссе М-4 · д. Луговая', 1, 'route31');
  addTurn('S2_S_in', 'S2_E_out', 'Технопарк · Вокзал', 1, 'route31');

  // === 7. SIX INTERCONNECTED GRAND SHARED-CORRIDOR ROUTES ===
  const ROUTE_CYCLES: Record<RouteId, string[]> = {
    // №4: Central Trunk — Ратуша ⇄ Мост Карна ⇄ Вокзал Карнапур
    route4: [
      'sp_we_west',
      't_W1_W_to_W1_E',
      'sp_we_bridge',
      't_E1_W_to_E1_E',
      'sp_we_east',
      't_E2_W_to_E2_E',
      'loop_east',
      't_E2_E_to_E2_W',
      'sp_ew_east',
      't_E1_E_to_E1_W',
      'sp_ew_bridge',
      't_W1_E_to_W1_W',
      'sp_ew_west',
      't_W2_E_to_W2_W',
      'loop_west',
      't_W2_W_to_W2_E',
    ],
    // №1: Северная дуга — Раджбаг → Северный арковый мост → Доки → Вокзал → Мост Карна
    route1: [
      'riv_nw_n',
      't_NW_S_to_NW_E',
      'br_n_we',
      't_NE_W_to_NE_S',
      'riv_ne_s',
      't_E1_N_to_E1_E',
      'sp_we_east',
      't_E2_W_to_E2_E',
      'loop_east',
      't_E2_E_to_E2_W',
      'sp_ew_east',
      't_E1_E_to_E1_W',
      'sp_ew_bridge',
      't_W1_E_to_W1_N',
    ],
    // №7: Южное кольцо — Старый город → Южный вантовый мост → Университет/Технопарк → Мост Карна
    route7: [
      'cor_sw',
      't_SW_S_to_SW_E',
      'br_s_we',
      't_SE_W_to_SE_S',
      'cor_se_w',
      't_S2_W_to_S2_E',
      'cor_se_e',
      't_E2_S_to_E2_W',
      'sp_ew_east',
      't_E1_E_to_E1_W',
      'sp_ew_bridge',
      't_W1_E_to_W1_W',
      'sp_ew_west',
      't_W2_E_to_W2_S',
    ],
    // №9: Старый базар — узкий торговый переулок (10 км/ч) + Ратушное кольцо
    route9: [
      'cor_alley',
      't_W1_N_to_W1_W',
      'sp_ew_west',
      't_W2_E_to_W2_W',
      'loop_west',
      't_W2_W_to_W2_N',
    ],
    // №12: Большой Сосновый бор — Рынок (огромная однопутка в лесу + Южные сады + набережная!)
    route12: [
      'cor_forest',
      't_W2_W_to_W2_S',
      'cor_sw',
      't_SW_S_to_SW_N',
      'riv_sw_n',
      't_W1_S_to_W1_W',
      'sp_ew_west',
      't_W2_E_to_W2_W',
    ],
    // №18: Северный экспресс — Канал Сагар → Северный арковый мост → Обсерватория → Мост Карна
    route18: [
      'cor_ne',
      't_NE_N_to_NE_W',
      'br_n_ew',
      't_NW_E_to_NW_N',
      'cor_nw',
      't_W2_N_to_W2_E',
      'sp_we_west',
      't_W1_W_to_W1_E',
      'sp_we_bridge',
      't_E1_W_to_E1_E',
      'sp_we_east',
      't_E2_W_to_E2_N',
    ],
    // №31: Пригородный — Шоссе М-4 → д. Луговая → Технопарк → Вокзал → Вост. набережная
    route31: [
      'cor_village',
      't_S2_S_to_S2_E',
      'cor_se_e',
      't_E2_S_to_E2_E',
      'loop_east',
      't_E2_E_to_E2_W',
      'sp_ew_east',
      't_E1_E_to_E1_S',
      'riv_se_s',
      't_SE_N_to_SE_S',
      'cor_se_w',
      't_S2_W_to_S2_S',
    ],
    // №22: Гранд-круг (3 моста!) — Вост. наб. → Южный мост → Мост Карна → Канал Сагар → Доки
    route22: [
      'riv_se_s',
      't_SE_N_to_SE_W',
      'br_s_ew',
      't_SW_E_to_SW_N',
      'riv_sw_n',
      't_W1_S_to_W1_E',
      'sp_we_bridge',
      't_E1_W_to_E1_E',
      'sp_we_east',
      't_E2_W_to_E2_N',
      'cor_ne',
      't_NE_N_to_NE_S',
      'riv_ne_s',
      't_E1_N_to_E1_S',
    ],
    route14: [
      'sp_we_west',
      't_W1_W_to_W1_N',
      'riv_nw_n',
      't_NW_S_to_NW_N',
      't_temple_entry',
      'cor_temple_stem_up',
      'loop_temple',
      'cor_temple_stem_dn',
      't_temple_exit',
      't_NW_N_to_NW_E',
      'br_n_we',
      't_NE_W_to_NE_S',
      'riv_ne_s',
      't_E1_N_to_E1_W',
      'sp_ew_bridge',
      't_W1_E_to_W1_W',
      'sp_ew_west',
      't_W2_E_to_W2_W',
      'loop_west',
      't_W2_W_to_W2_E',
    ],
  };

  // Register route membership on each shared physical edge & verify cycle continuity
  for (const rid of ROUTE_ORDER) {
    const cycle = ROUTE_CYCLES[rid];
    for (let i = 0; i < cycle.length; i++) {
      const e = edges.get(cycle[i]);
      if (!e) throw new Error(`Unknown network edge ${cycle[i]} in ${rid}`);
      const next = edges.get(cycle[(i + 1) % cycle.length])!;
      if (e.toPort !== next.fromPort) {
        throw new Error(`Broken cycle in ${rid}: ${e.id}(->${e.toPort}) != ${next.id}(<-${next.fromPort})`);
      }
      e.routes.push(rid);
    }
  }

  // Build exact concatenated closed TrackSpline, edgeSpans, stops & guarded signals for each route
  const bundles = new Map<RouteId, RouteTrackBundle>();
  const SPAWN_EDGE_OFFSET: Record<RouteId, { edgeId: string; localS: number }> = {
    route4: { edgeId: 'sp_we_west', localS: 20 },
    route1: { edgeId: 'riv_nw_n', localS: 32 },
    route7: { edgeId: 'cor_sw', localS: 28 },
    route9: { edgeId: 'cor_alley', localS: 260 },
    route12: { edgeId: 'cor_forest', localS: 38 },
    route14: { edgeId: 'cor_temple_stem_up', localS: 20 },
    route31: { edgeId: 'cor_village', localS: 28 },
    route18: { edgeId: 'cor_ne', localS: 28 },
    route22: { edgeId: 'riv_se_s', localS: 30 },
  };

  for (const rid of ROUTE_ORDER) {
    const spec = ROUTE_SPECS[rid];
    const cycle = ROUTE_CYCLES[rid];
    const edgeObjs = cycle.map((id) => edges.get(id)!);
    const { spline, spans } = concatClosedEdges(
      edgeObjs.map((e) => e.spline),
      spec,
      0.72
    );
    const edgeSpans: RouteEdgeSpan[] = cycle.map((edgeId, i) => ({
      edgeId,
      startS: spans[i].startS,
      endS: spans[i].endS,
    }));

    // Build shared stops list with routeNumbers showing ALL routes sharing each stop!
    const stops: StopDef[] = [];
    const signals: SignalDef[] = [];
    for (let i = 0; i < edgeObjs.length; i++) {
      const e = edgeObjs[i];
      const sp = edgeSpans[i];
      const routeNums = e.routes.map((r) => ROUTE_SPECS[r].number);
      for (const st of e.stops) {
        const gs = sp.startS + st.u * e.spline.totalLength;
        stops.push({
          id: st.id,
          name: st.name,
          subtitle: st.subtitle,
          busyness: st.busyness,
          s: gs,
          u: gs / spline.totalLength,
          routeNumbers: routeNums,
          isForest: Boolean(st.isForest),
        });
      }
      for (const sig of e.signals) {
        const localS =
          sig.distBeforeEnd !== undefined
            ? Math.max(12, e.spline.totalLength - sig.distBeforeEnd)
            : (sig.u ?? 0.95) * e.spline.totalLength;
        const gs = sp.startS + localS;
        const smp = spline.sample(gs);
        if (
          NO_SIGNAL_ZONES.has(smp.zone) ||
          smp.surface === 'grass' ||
          smp.surface === 'bridge' ||
          smp.surface === 'viaduct' ||
          smp.surface === 'canal_bridge'
        ) {
          continue;
        }
        signals.push({
          id: sig.id,
          s: gs,
          u: gs / spline.totalLength,
          cycleSec: sig.cycleSec,
          phaseSec: sig.phaseSec,
        });
      }
    }
    stops.sort((a, b) => (a.s ?? 0) - (b.s ?? 0));
    spec.stops = stops;
    spec.signals = signals;

    // Set exact spawnU cleanly on the designated starting corridor
    const spawnCfg = SPAWN_EDGE_OFFSET[rid];
    const spawnSpan = edgeSpans.find((es) => es.edgeId === spawnCfg.edgeId);
    if (spawnSpan) {
      spec.spawnU = (spawnSpan.startS + spawnCfg.localS) / spline.totalLength;
    }

    // Update controlPoints for any legacy helper that inspects them
    const cpCount = 48;
    const cps: [number, number, number][] = [];
    for (let i = 0; i < cpCount; i++) {
      const p = spline.sample((i / cpCount) * spline.totalLength).basePos;
      cps.push([p.x, p.y, p.z]);
    }
    spec.controlPoints = cps;

    bundles.set(rid, {
      spec,
      mainTrack: spline,
      oncomingTrack: null, // All double-track directions are real shared NetworkEdges!
      edgeSpans,
    });
  }

  // Helper to locate a route and arc-length that enters a port (or immediately leaves it along a corridor edge)
  const findDestinationForEdge = (edge: NetworkEdge): { route: RouteId; toS: number; routes: RouteId[] } => {
    // 1. If one or more scheduled routes traverse this edge directly, pick the first!
    if (edge.routes.length > 0) {
      const r = edge.routes[0];
      const b = bundles.get(r)!;
      const sp = b.edgeSpans.find((x) => x.edgeId === edge.id)!;
      return { route: r, toS: sp.endS % b.mainTrack.totalLength, routes: [...edge.routes] };
    }
    // 2. Otherwise (auxiliary cross-junction turnout like W1_S -> W1_N!), find a route traversing an outgoing edge of edge.toPort
    const outPort = ports.get(edge.toPort)!;
    const collected: RouteId[] = [];
    let bestRoute: RouteId = 'route4';
    let bestS = 0;
    for (const nextId of outPort.outgoing) {
      const ne = edges.get(nextId)!;
      for (const r of ne.routes) {
        if (!collected.includes(r)) {
          if (collected.length === 0) {
            bestRoute = r;
            const b = bundles.get(r)!;
            const sp = b.edgeSpans.find((x) => x.edgeId === nextId)!;
            bestS = sp.startS;
          }
          collected.push(r);
        }
      }
    }
    return { route: bestRoute, toS: bestS, routes: collected.length ? collected : ['route4'] };
  };

  // === 7. BUILD REAL PHYSICAL SWITCHES AT EVERY DIVERGING PORT (outgoing.length >= 2) ===
  const switches: NetworkSwitch[] = [];
  const switchByPort = new Map<string, NetworkSwitch>();
  const switchById = new Map<string, NetworkSwitch>();
  const hubById = new Map(hubs.map((h) => [h.id, h]));

  for (const port of ports.values()) {
    if (port.outgoing.length < 2) continue;
    const hub = hubById.get(port.hubId);
    const portFwd = new THREE.Vector3(port.fx, 0, port.fz);
    const portRight = new THREE.Vector3(-port.fz, 0, port.fx);

    const branches: NetworkSwitchBranch[] = port.outgoing.map((eid) => {
      const e = edges.get(eid)!;
      const dest = findDestinationForEdge(e);
      // True tangent angle over first 4.5 m for physically accurate switch blades (остряки)
      const pStart = e.spline.sample(0).basePos;
      const pProbe = e.spline.sample(Math.min(4.5, e.spline.totalLength * 0.5)).basePos;
      const delta = pProbe.clone().sub(pStart);
      const dFwd = Math.max(0.5, delta.dot(portFwd));
      const dLat = delta.dot(portRight);
      const bladeAngleRad = THREE.MathUtils.clamp(Math.atan2(dLat, dFwd), -0.14, 0.14);

      return {
        edgeId: eid,
        label: e.label,
        turnSide: e.turnSide,
        primaryRoute: dest.route,
        primaryToS: dest.toS,
        routes: dest.routes,
        bladeAngleRad,
      };
    });

    // Order branches cleanly: straight (0) first, then left (-1), then right (+1)
    const orderKey = (t: -1 | 0 | 1) => (t === 0 ? 0 : t === -1 ? 1 : 2);
    branches.sort((a, b) => orderKey(a.turnSide) - orderKey(b.turnSide));

    const id = `sw_${port.id}`;
    const sw: NetworkSwitch = {
      id,
      portId: port.id,
      hubId: port.hubId,
      label: port.id === 'W2_W_out' ? 'Развилка «Ратуша / Бор»' : `${hub?.name ?? port.hubId}`,
      branches,
      selectedIndex: 0,
      bladeAngle: branches[0].bladeAngleRad,
      manualOverride: false,
    };
    switches.push(sw);
    switchByPort.set(port.id, sw);
    switchById.set(id, sw);
  }

  const alignSwitchesForRoute = (routeId: RouteId, resetManual = false) => {
    const cycle = new Set(ROUTE_CYCLES[routeId]);
    for (const sw of switches) {
      if (resetManual) sw.manualOverride = false;
      if (sw.manualOverride) continue;
      const idx = sw.branches.findIndex((b) => cycle.has(b.edgeId));
      if (idx >= 0) sw.selectedIndex = idx;
    }
  };

  const findSpanAt = (routeId: RouteId, s: number): { index: number; span: RouteEdgeSpan } | null => {
    const b = bundles.get(routeId);
    if (!b) return null;
    const ws = b.mainTrack.wrapS(s);
    const spans = b.edgeSpans;
    for (let i = 0; i < spans.length; i++) {
      if (ws >= spans[i].startS && ws < spans[i].endS) return { index: i, span: spans[i] };
    }
    return spans.length ? { index: 0, span: spans[0] } : null;
  };

  const isInsideHub = (x: number, z: number, pad = 0): boolean => {
    for (const h of hubs) {
      if (Math.abs(x - h.x) <= h.halfSize + pad && Math.abs(z - h.z) <= h.halfSize + pad) {
        return true;
      }
    }
    return false;
  };

  // === 8. BUILD DRIVABLE PULL-OUT DEPOTS (ДЕПО ЗАПАДНОЕ & ДЕПО СЕВЕРНОЕ) ===
  const findClosestLocalS = (edge: NetworkEdge, tx: number, tz: number): number => {
    const tr = edge.spline;
    let bestIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < tr.count; i++) {
      const p = tr.samples[i].basePos;
      const d2 = (p.x - tx) * (p.x - tx) + (p.z - tz) * (p.z - tz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    // Refine linearly with neighbors for sub-centimeter exactness on straight segments
    const s0 = tr.samples[Math.max(0, bestIdx - 1)].s;
    const s1 = tr.samples[Math.min(tr.count - 1, bestIdx + 1)].s;
    let bestS = tr.samples[bestIdx].s;
    for (let k = 0; k <= 24; k++) {
      const sc = s0 + ((s1 - s0) * k) / 24;
      const p = tr.sample(sc).basePos;
      const d2 = (p.x - tx) * (p.x - tx) + (p.z - tz) * (p.z - tz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = sc;
      }
    }
    return bestS;
  };

  const makeDepotExit = (cfg: {
    id: string;
    depotId: string;
    depotName: string;
    directionLabel: string;
    turnSide: -1 | 0 | 1;
    routes: RouteId[];
    targetEdgeId: string;
    mergeTarget: [number, number];
    origin: [number, number];
    fork: [number, number];
    cp1: [number, number];
    cp2: [number, number];
    gateS: number;
    forkS: number;
  }): DepotExitTrack => {
    const targetEdge = edges.get(cfg.targetEdgeId)!;
    const targetLocalS = findClosestLocalS(targetEdge, cfg.mergeTarget[0], cfg.mergeTarget[1]);
    const mergeSample = targetEdge.spline.sample(targetLocalS);
    const curve = new THREE.CurvePath<THREE.Vector3>();
    curve.add(
      new THREE.LineCurve3(
        new THREE.Vector3(cfg.origin[0], 0, cfg.origin[1]),
        new THREE.Vector3(cfg.fork[0], 0, cfg.fork[1])
      )
    );
    curve.add(
      new THREE.CubicBezierCurve3(
        new THREE.Vector3(cfg.fork[0], 0, cfg.fork[1]),
        new THREE.Vector3(cfg.cp1[0], 0, cfg.cp1[1]),
        new THREE.Vector3(cfg.cp2[0], 0, cfg.cp2[1]),
        new THREE.Vector3(mergeSample.basePos.x, mergeSample.basePos.y, mergeSample.basePos.z)
      )
    );
    const track = new TrackSpline([], ROUTE_SPECS[cfg.routes[0]], {
      curve,
      isOpen: true,
      isTurnout: true,
      stepM: 0.65,
      wearMultiplier: 0.1,
      seed: 91.7,
    });
    // Smooth depot hall rails (15 km/h inside hall & gate, 20 km/h on yard lead curve) & seamless seam fade
    for (let i = 0; i < track.count; i++) {
      const smp = track.samples[i];
      smp.dx = 0;
      smp.dy = 0;
      smp.roll = 0;
      smp.pos.copy(smp.basePos);
      smp.roughness = smp.s < cfg.gateS ? 0.18 : 0.28;
      smp.surface = smp.s < cfg.gateS ? 'asphalt' : 'cobble';
      smp.zone = 'colonial';
      smp.speedLimit = smp.s < cfg.gateS + 4 ? 15 : 20;
      smp.wireY = WIRE_BASE_HEIGHT;
      smp.wireDx = 0;
      const rem = track.totalLength - smp.s;
      // Blend final 14 m of catenary wire height/stagger gently into target line's worn catenary
      if (rem < 14) {
        const wy = 1 - rem / 14;
        const wwy = wy * wy * (3 - 2 * wy);
        smp.wireY = THREE.MathUtils.lerp(WIRE_BASE_HEIGHT, mergeSample.wireY, wwy);
        smp.wireDx = THREE.MathUtils.lerp(0, mergeSample.wireDx, wwy);
      }
      // Blend final 4 m smoothly into target edge's exact rail wear offset
      if (rem < 4) {
        const w = 1 - rem / 4;
        const ww = w * w * (3 - 2 * w);
        smp.pos.lerp(
          smp.basePos.clone().add(mergeSample.pos.clone().sub(mergeSample.basePos)),
          ww
        );
      }
    }
    track.bakePolygonalWire();
    if (track.wireAnchorPts.length >= 2) {
      const exactMergeWire = targetEdge.spline.sampleWire(targetLocalS, new THREE.Vector3());
      track.wireAnchorPts[track.wireAnchorPts.length - 1].copy(exactMergeWire);
    }
    return {
      id: cfg.id,
      depotId: cfg.depotId,
      depotName: cfg.depotName,
      directionLabel: cfg.directionLabel,
      turnSide: cfg.turnSide,
      routes: cfg.routes,
      targetEdgeId: cfg.targetEdgeId,
      targetLocalS,
      track,
      gateS: cfg.gateS,
      forkS: cfg.forkS,
      mergePos: mergeSample.basePos.clone(),
      mergeFwd: mergeSample.forward.clone(),
    };
  };

  // 1) West Depot: south of the West Spine (-790, 104) facing North (-Z), launches №4 & №12
  const wOriginX = -790;
  const wOriginZ = 104;
  const wForkZ = 42.15;
  const wForkS = wOriginZ - wForkZ;
  const wRadE = wForkZ - TRACK_HALF_SEP; // 40.0 m exact 90° right onto sp_we_west (z = +2.15)
  const wRadW = wForkZ - -TRACK_HALF_SEP; // 44.3 m exact 90° left onto sp_ew_west (z = -2.15)
  const depotWest: DepotDef = {
    id: 'depot_west',
    name: 'ДЕПО ЗАПАДНОЕ',
    hallCenterX: wOriginX,
    hallCenterZ: wOriginZ - 21,
    rotY: 0,
    fwdX: 0,
    fwdZ: -1,
    originX: wOriginX,
    originZ: wOriginZ,
    hallLength: 42,
    hallWidth: 28,
    hallHeight: 8.4,
    gateS: 42,
    apronLength: 20,
    exits: [
      makeDepotExit({
        id: 'depot_w_east',
        depotId: 'depot_west',
        depotName: 'Депо Западное',
        directionLabel: '→ Восток (центр / мост)',
        turnSide: 1,
        routes: ['route4', 'route14'],
        targetEdgeId: 'sp_we_west',
        mergeTarget: [wOriginX + wRadE, TRACK_HALF_SEP],
        origin: [wOriginX, wOriginZ],
        fork: [wOriginX, wForkZ],
        cp1: [wOriginX, wForkZ - wRadE * K_CIRCLE],
        cp2: [wOriginX + wRadE - wRadE * K_CIRCLE, TRACK_HALF_SEP],
        gateS: 42,
        forkS: wForkS,
      }),
      makeDepotExit({
        id: 'depot_w_west',
        depotId: 'depot_west',
        depotName: 'Депо Западное',
        directionLabel: '← Запад (Сосновый бор / Базар)',
        turnSide: -1,
        routes: ['route12', 'route9'],
        targetEdgeId: 'sp_ew_west',
        mergeTarget: [wOriginX - wRadW, -TRACK_HALF_SEP],
        origin: [wOriginX, wOriginZ],
        fork: [wOriginX, wForkZ],
        cp1: [wOriginX, wForkZ - wRadW * K_CIRCLE],
        cp2: [wOriginX - wRadW + wRadW * K_CIRCLE, -TRACK_HALF_SEP],
        gateS: 42,
        forkS: wForkS,
      }),
    ],
  };

  // 2) NEW East Depot: south of Station Boulevard (+790, 104) facing North (-Z), launches №1 & №7
  const eOriginX = 790;
  const eOriginZ = 104;
  const eForkZ = 42.15;
  const eForkS = eOriginZ - eForkZ;
  const eRadW = eForkZ - -TRACK_HALF_SEP; // 44.3 m exact 90° left onto sp_ew_east (z = -2.15)
  const depotEast: DepotDef = {
    id: 'depot_east',
    name: 'ДЕПО ВОСТОЧНОЕ',
    hallCenterX: eOriginX,
    hallCenterZ: eOriginZ - 21,
    rotY: 0,
    fwdX: 0,
    fwdZ: -1,
    originX: eOriginX,
    originZ: eOriginZ,
    hallLength: 42,
    hallWidth: 28,
    hallHeight: 8.4,
    gateS: 42,
    apronLength: 20,
    exits: [
      makeDepotExit({
        id: 'depot_e_west',
        depotId: 'depot_east',
        depotName: 'Депо Восточное',
        directionLabel: '← Запад (мост Карна)',
        turnSide: -1,
        routes: ['route1', 'route7', 'route31'],
        targetEdgeId: 'sp_ew_east',
        mergeTarget: [eOriginX - eRadW, -TRACK_HALF_SEP],
        origin: [eOriginX, eOriginZ],
        fork: [eOriginX, eForkZ],
        cp1: [eOriginX, eForkZ - eRadW * K_CIRCLE],
        cp2: [eOriginX - eRadW + eRadW * K_CIRCLE, -TRACK_HALF_SEP],
        gateS: 42,
        forkS: eForkS,
      }),
    ],
  };

  // 3) North Depot: east of the NE straight corridor (+1384, -220) facing West (-X), launches №18 & №22
  const nOriginX = CANAL_BRIDGE.centerX + 104; // 1384
  const nOriginZ = -220;
  const nForkX = CANAL_BRIDGE.centerX + 42; // 1322 (62 m straight stem: 42 m hall + 20 m courtyard)
  const nForkS = nOriginX - nForkX;
  const nRad = nForkX - CANAL_BRIDGE.centerX; // 42.0 m exact 90° right onto cor_ne (x = 1280)
  const depotNorth: DepotDef = {
    id: 'depot_north',
    name: 'ДЕПО СЕВЕРНОЕ',
    hallCenterX: nOriginX - 21,
    hallCenterZ: nOriginZ,
    rotY: Math.PI * 0.5,
    fwdX: -1,
    fwdZ: 0,
    originX: nOriginX,
    originZ: nOriginZ,
    hallLength: 42,
    hallWidth: 28,
    hallHeight: 8.4,
    gateS: 42,
    apronLength: 20,
    exits: [
      makeDepotExit({
        id: 'depot_n_ne',
        depotId: 'depot_north',
        depotName: 'Депо Северное',
        directionLabel: '↑ Север (канал / порт)',
        turnSide: 1,
        routes: ['route18', 'route22'],
        targetEdgeId: 'cor_ne',
        mergeTarget: [CANAL_BRIDGE.centerX, nOriginZ - nRad],
        origin: [nOriginX, nOriginZ],
        fork: [nForkX, nOriginZ],
        cp1: [nForkX - nRad * K_CIRCLE, nOriginZ],
        cp2: [CANAL_BRIDGE.centerX, nOriginZ - nRad + nRad * K_CIRCLE],
        gateS: 42,
        forkS: nForkS,
      }),
    ],
  };

  const depots: DepotDef[] = [depotWest, depotEast, depotNorth];

  const getDepotExitForRoute = (routeId: RouteId): DepotExitTrack | null => {
    for (const d of depots) {
      for (const ex of d.exits) {
        if (ex.routes.includes(routeId)) return ex;
      }
    }
    return null;
  };

  const isInsideDepot = (x: number, z: number, pad = 0): boolean => {
    if (x >= wOriginX - 22 - pad && x <= wOriginX + 22 + pad && z >= 34 - pad && z <= wOriginZ + 8 + pad) {
      return true;
    }
    if (x >= eOriginX - 22 - pad && x <= eOriginX + 22 + pad && z >= 34 - pad && z <= eOriginZ + 8 + pad) {
      return true;
    }
    if (x >= nForkX - 8 - pad && x <= nOriginX + 8 + pad && z >= nOriginZ - 22 - pad && z <= nOriginZ + 22 + pad) {
      return true;
    }
    const r2 = (8.5 + pad) * (8.5 + pad);
    for (const d of depots) {
      for (const ex of d.exits) {
        const tr = ex.track;
        for (let i = 0; i < tr.count; i += 4) {
          const p = tr.samples[i].basePos;
          const dx = x - p.x;
          const dz = z - p.z;
          if (dx * dx + dz * dz < r2) return true;
        }
      }
    }
    return false;
  };

  const isNearDepotDriveway = (x: number, z: number): boolean => {
    if (x >= wOriginX - 28 && x <= wOriginX + 30 && z >= 0 && z <= 18) return true;
    if (x >= eOriginX - 48 && x <= eOriginX + 16 && z >= 0 && z <= 18) return true;
    if (x >= CANAL_BRIDGE.centerX - 6 && x <= CANAL_BRIDGE.centerX + 16 && z >= nOriginZ - 38 && z <= nOriginZ - 14) {
      return true;
    }
    return false;
  };

  alignSwitchesForRoute('route4', true);

  return {
    hubs,
    ports,
    edges,
    edgeList: Array.from(edges.values()),
    switches,
    switchByPort,
    switchById,
    bundles,
    depots,
    alignSwitchesForRoute,
    findSpanAt,
    getDepotExitForRoute,
    isInsideHub,
    isInsideDepot,
    isNearDepotDriveway,
  };
}
