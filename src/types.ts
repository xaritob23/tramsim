import type * as THREE from 'three';

export type TramId =
  | 'tk01'
  | 'tk01a'
  | 'ts02'
  | 'tk01_sme'
  | 'ao88'
  | 'tk04'
  | 'stk002'
  | 'stk002_dirty'
  | 'sv04';

export type RouteId = 'route1' | 'route4' | 'route7' | 'route9' | 'route12' | 'route14' | 'route18' | 'route22' | 'route31';

export type WeatherId = 'day' | 'monsoon' | 'sunset' | 'dusk';

export type CameraMode = 'cab' | 'chase' | 'orbit' | 'bogie' | 'tower' | 'free';

export type ServiceFaultType = 'wire' | 'rail' | 'debris';

export interface ServiceIncident {
  id: string;
  type: ServiceFaultType;
  title: string;
  location: string;
  s: number;
  u: number;
  /** 0..1 repair completion */
  progress: number;
  /** Seconds needed to resolve once conditions are met */
  duration: number;
}

export type SurfaceType =
  | 'asphalt'
  | 'cobble'
  | 'grass'
  | 'bridge'
  | 'viaduct'
  | 'canal_bridge';

export type ZoneType =
  | 'esplanade'
  | 'bazaar'
  | 'maidan'
  | 'bridge'
  | 'viaduct'
  | 'station'
  | 'depot'
  | 'docks'
  | 'college'
  | 'colonial'
  | 'canal'
  | 'forest'
  | 'promenade'
  | 'highway'
  | 'village'
  | 'alley'
  | 'temple';

export type CollectorType = 'trolley_pole' | 'pantograph' | 'bow';

export type SoundProfile = 'vintage' | 'articulated' | 'sme' | 'ao88' | 'tisu' | 'vvvf' | 'service';

export interface TramSpec {
  id: TramId;
  name: string;
  shortName: string;
  subtitle: string;
  era: string;
  description: string;
  lengthM: number;
  widthM: number;
  heightM: number;
  massTons: number;
  maxSpeedKmh: number;
  accelMs2: number;
  serviceBrakeMs2: number;
  emergencyBrakeMs2: number;
  capacity: number;
  bogieCount: number;
  /** Number of independently controllable right-side doorways */
  doorCount: number;
  collector: CollectorType;
  soundProfile: SoundProfile;
  /** Primary & accent hex colors for UI swatch & livery */
  swatchPrimary: string;
  swatchSecondary: string;
  swatchStripe: string;
  fleetNumbers: string[];
  tags: string[];
  isService?: boolean;
  /** True for weathered / dirty exterior variant */
  isDirty?: boolean;
}

export interface RouteSegmentDef {
  /** Normalized start u in [0, 1) */
  uStart: number;
  /** Normalized end u in (0, 1] */
  uEnd: number;
  surface: SurfaceType;
  zone: ZoneType;
  speedLimit: number;
  /** Local wear multiplier (1 = aged city rails, 1.8 = severely busted) */
  wear: number;
}

export interface StopDef {
  id: string;
  name: string;
  subtitle: string;
  /** Normalized position u along the player loop [0, 1) */
  u: number;
  /** Waiting passenger baseline count */
  busyness: number;
  /** Computed world arc length in meters */
  s?: number;
  /** All route numbers serving this shared physical stop */
  routeNumbers?: string[];
  /** True when the stop sits on the single-track pine forest line */
  isForest?: boolean;
}

export interface SignalDef {
  id: string;
  u: number;
  cycleSec: number;
  phaseSec: number;
  s?: number;
}

export interface RouteStartPoint {
  /** 'depot' for depot pull-out, or a terminal stop id on the route */
  id: string;
  /** Short label displayed on the start-point selector button */
  label: string;
  kind: 'depot' | 'terminus';
  /** Stop id when kind === 'terminus' */
  stopId?: string;
}

export interface RouteSpec {
  id: RouteId;
  number: string;
  name: string;
  shortName: string;
  subtitle: string;
  difficulty: 'Лёгкая' | 'Средняя' | 'Высокая' | 'Хардкор';
  description: string;
  hasBridge: boolean;
  /** True for dogbone double-track trunk (route4); false for wide loop */
  isDogbone: boolean;
  /** True for single-track suburban/forest line (no oncoming parallel track, no street traffic) */
  isSingleTrack?: boolean;
  /** When player selects this route, no AI bot spawns on it */
  noAiWhenSelected?: boolean;
  /** Base wear multiplier */
  baseWear: number;
  /** Normalized spawn u along player track */
  spawnU: number;
  /** Recommended initial weather */
  defaultWeather: WeatherId;
  /** Control points [x, y, z] defining a CCW closed loop (+Y up, right side = outside) */
  controlPoints: [number, number, number][];
  segments: RouteSegmentDef[];
  stops: StopDef[];
  signals: SignalDef[];
  badges: string[];
  /** Selectable start locations (depot pull-out + route-specific termini) */
  startPoints: RouteStartPoint[];
  /** Number of AI trams to spawn */
  aiTramCount: number;
  /** Number of right-hand street traffic vehicles */
  carCount: number;
}

export interface TrackSample {
  s: number;
  u: number;
  basePos: THREE.Vector3;
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  roll: number;
  dx: number;
  dy: number;
  roughness: number;
  pitch: number;
  curvature: number;
  surface: SurfaceType;
  zone: ZoneType;
  speedLimit: number;
  /** Жёсткий лимит скорости участка (км/ч); физика плавно сбрасывает скорость к нему */
  enforceSpeedKmh?: number;
  wireY: number;
  /** Lateral contact-wire stagger/crookedness offset along `right` (m; 0 at bridges, turnouts & depots) */
  wireDx: number;
  /** True near a major degraded rail joint seam */
  jointIndex: number;
}

export type ReverserState = 1 | 0 | -1;

export type DoorState = 'closed' | 'opening' | 'open' | 'closing';

/** 0 = выкл, 1 = ближний свет, 2 = дальний свет */
export type HeadlightMode = 0 | 1 | 2;

export interface TrackSwitchDef {
  id: string;
  fromRoute: RouteId;
  fromU: number;
  toRoute: RouteId;
  toU: number;
  handleFrac: number;
  label: string;
  isForest?: boolean;
}

export type LiveryPattern = 'classic' | 'twotone' | 'diagonal' | 'wave' | 'checkered';

export interface TramLivery {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  stripe: string;
  roof: string;
  pattern: LiveryPattern;
  fleetNumber?: string;
  isCustom?: boolean;
}

export interface UpcomingSwitchBranch {
  edgeId: string;
  label: string;
  turnSide: -1 | 0 | 1;
  routes: RouteId[];
  routeNumbers: string[];
  selected: boolean;
}

export interface UpcomingSwitchInfo {
  id: string;
  label: string;
  toRoute: RouteId;
  toRouteNumber: string;
  toRouteName: string;
  distM: number;
  diverging: boolean;
  turnSide: -1 | 0 | 1;
  locked: boolean;
  branchIndex: number;
  branchCount: number;
  branches: UpcomingSwitchBranch[];
}

export interface SimAlert {
  text: string;
  kind: 'info' | 'warn' | 'danger' | 'good';
  ttl: number;
}

export interface PlayerSimState {
  tramId: TramId;
  routeId: RouteId;
  /** Front-most bogie / nose arc length along player track (meters) */
  headS: number;
  /** Signed speed along track (m/s). Positive = forward, negative = reverse */
  speedMs: number;
  /** Master controller notch: -4 (Emergency), -3..-1 (T3..T1), 0 (coast), +1..+4 (X1..X4) */
  notch: number;
  reverser: ReverserState;
  doorState: DoorState;
  /** 0 = all closed, 1 = at least one fully open */
  doorProgress: number;
  /** Total controllable doorways on active tram */
  doorCount: number;
  /** Desired open state per doorway (front to rear) */
  doorTargets: boolean[];
  /** Current open progress [0..1] per doorway (front to rear) */
  doorProgresses: number[];
  /** Remaining cascade / pre-close safety warning delay (sec) per doorway */
  doorDelays: number[];
  /** True while doorway is actively closing (or in pre-close warning) */
  doorClosing: boolean[];
  /** >0 while pre-close warning amber flash / chime is active */
  doorWarningTimer: number;
  headlights: boolean;
  /** 0 = выкл, 1 = ближний свет, 2 = дальний свет */
  headlightMode: HeadlightMode;
  /** True = automatic interior salon lighting based on weather/headlights */
  salonLightAuto: boolean;
  /** Manual interior salon brightness 0..1 (used when salonLightAuto is false) */
  salonLightLevel: number;
  /** True = warm tungsten tint, false = cool white LED tint */
  salonLightWarm: boolean;
  wipers: boolean;
  wiperPhase: number;
  /** 0..1 visual pulse when ringing bell */
  bellPulse: number;
  /** Instantaneous cab shake intensity */
  joltIntensity: number;
  /** Instantaneous roll bounce extra from bumps */
  rollBounce: number;
  /** Instantaneous pitch bounce from braking/accel */
  pitchBounce: number;
  /** Current track sample at head */
  headSample: TrackSample;
  /** Active turnout connector ID while traversing between two routes */
  activeConnectorId: string | null;
  /** Nearest approaching diverging switch ahead on current route */
  upcomingSwitch: UpcomingSwitchInfo | null;
  /** Passengers currently aboard */
  passengers: number;
  /** Total passengers carried this shift */
  totalCarried: number;
  /** Completed laps */
  laps: number;
  /** Distance traveled in meters */
  distanceM: number;
  /** Comfort/rating 0..100 */
  comfort: number;
  /** Score points */
  score: number;
  /** Current target stop index */
  nextStopIndex: number;
  /** Signed/forward distance to next stop (m) */
  distToNextStop: number;
  /** True when currently boarding at nextStopIndex */
  boarding: boolean;
  /** 0..1 boarding progress */
  boardingProgress: number;
  /** Whether current stop has already been served */
  stopServed: boolean;
  /** Overspeed amount (km/h over limit) */
  overspeedKmh: number;
  /** Curve squeal intensity 0..1 */
  squeal: number;
  /** Motor current estimate 0..1 (for audio & ammeter) */
  motorLoad: number;
  /** Active alert banner */
  alert: SimAlert | null;
  /** Cooldown to prevent alert spam */
  alertCooldown: number;
  /** Total stops served */
  stopsServed: number;
  /** True briefly during forced derailment safety brake */
  derailCooldown: number;
  /** True when door interlock blocks traction */
  doorInterlock: boolean;
  /** Upcoming red signal warning distance, or -1 */
  redSignalDist: number;
  /** Service tram (СВ-04) telescoping tower target: 0 = stowed, 1 = raised */
  towerTarget: 0 | 1;
  /** Service tram tower animation progress 0..1 */
  towerProgress: number;
  /** True when raised tower caps travel speed */
  towerSpeedCapped: boolean;
  /** Rotating amber warning beacons enabled */
  beaconsOn: boolean;
  /** Tower-mounted high-power work floodlight enabled */
  floodlightOn: boolean;
  /** Underframe rail-grinder & sanding shoes active */
  grinderOn: boolean;
  /** Rail grinder lowering progress 0..1 */
  grinderProgress: number;
  /** True while actively grinding rails (speed in working band) */
  grindingActive: boolean;
  /** True while crew is actively repairing an active incident */
  repairing: boolean;
  /** Fault type currently being repaired */
  repairType: ServiceFaultType | null;
  /** True when safety cones are deployed around the service tram */
  conesDeployed: boolean;
  /** Total resolved emergency dispatches this shift */
  repairsCompleted: number;
  /** Total meters of worn track smoothed by the grinder */
  metersGround: number;
  /** Current priority emergency dispatch for СВ-04 */
  activeIncident: ServiceIncident | null;
  /** Next queued dispatch for minimap preview */
  upcomingIncident: ServiceIncident | null;
  /** Distance to active incident (signed if within 48m, else forward) */
  distToIncident: number;
  /** Seconds remaining before the next emergency dispatch for СВ-04 */
  incidentCooldown: number;
  /** True when СВ-04 is driving freely off-rail across the map in road-rail mode */
  /** True while the player is pulling out of a drivable tram depot onto the active route */
  inDepot?: boolean;
  /** Display name of the current depot during pull-out */
  depotName?: string;
  /** True when the driver requests the pantograph / current collector raised */
  pantographTarget: boolean;
  /** Normalized collector height (0 = fully stowed on roof, 1 = touching overhead wire) */
  pantographPos: number;
  /** Normalized collector vertical velocity (1/s) for spring-damper dynamics */
  pantographVel: number;
  /** Elastic contact-shoe vertical bounce offset in meters */
  pantographBounceM: number;
  /** True when the collector is physically in contact with the energized catenary wire */
  pantographContact: boolean;
  /** True when a trolley pole (tk01 / tk01_sme / ts02) has slipped off the overhead wire (dewirement) */
  pantographDewired?: boolean;
  /** Lateral side toward which a dewired trolley pole sprang (-1 left, +1 right) */
  pantographDewireSide?: -1 | 0 | 1;
}
