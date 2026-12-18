import './styles.css';
import * as THREE from 'three';
import type {
  CameraMode,
  HeadlightMode,
  PlayerSimState,
  RouteId,
  TramId,
  TramLivery,
  WeatherId,
} from './types';
import { TramAudio } from './sim/audio';
import { InputController } from './sim/input';
import { TramPhysics } from './sim/physics';
import {
  CANAL_BRIDGE,
  FOREST_LAKE,
  getCanalElevation,
  getForestElevation,
  getMainBridgeElevation,
  isNearRiverBridgeZ,
  MAIN_BRIDGE,
  RIVER_BRIDGE_ZS,
  ROUTE_ORDER,
  ROUTE_SPECS,
  WORLD_LANDMARKS,
} from './sim/routes';
import {
  buildSharedTramNetwork,
  DepotExitTrack,
  NetworkEdge,
  NetworkSwitch,
  NetworkSwitchBranch,
  RouteTrackBundle,
  TramNetwork,
} from './sim/network';
import {
  getDefaultLivery,
  loadActiveLiveryMap,
  saveActiveLiveryMap,
} from './sim/livery';
import { TrackSpline } from './sim/track';
import { TRAM_SPECS } from './sim/trams';
import { SparkSystem } from './render/particles';
import { createServiceIncidentVisuals, ServiceIncidentVisuals } from './render/serviceIncidents';
import { createTextureLibrary, TextureLibrary } from './render/textures';
import { createSharedTrafficSystem, TrafficSystem } from './render/traffic';
import {
  buildTram,
  getTramCabEye,
  getTramCenterWorld,
  getTramCollectorTipWorld,
  getTramServiceSparkPoint,
  getTramTowerEye,
  ServicePoseOptions,
  TramRig,
  updateTramPose,
  updateTramPoseFree,
} from './render/tramBuilder';
import {
  createWeatherSystem,
  WEATHER_ORDER,
  WeatherSystem,
} from './render/weather';
import { buildSharedWorldAsync, WorldHandles } from './render/worldBuilder';
import { buildPreviewScene, PreviewWorld } from './render/previewScene';
import { yieldFrame } from './render/meshBatcher';
import { SimUI } from './ui/hud';

const CAMERA_MODES: CameraMode[] = ['cab', 'chase', 'orbit', 'bogie', 'tower'];
const CAMERA_LABELS: Record<CameraMode, string> = {
  cab: 'Кабина',
  chase: 'С улицы',
  orbit: 'Орбита',
  bogie: 'Салон',
  tower: 'Вышка КС',
  free: 'Свободная',
};

class KarnapurTramSim {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private tex: TextureLibrary;
  private weather: WeatherSystem;
  private sparks: SparkSystem;
  private audio: TramAudio;
  private ui: SimUI;
  private input: InputController;

  private mode: 'menu' | 'playing' | 'paused' = 'menu';
  private selectedTram: TramId = 'stk002';
  private selectedRoute: RouteId = 'route4';
  private selectedStartPoint = 'depot';
  private startCam: CameraMode = 'chase';
  private camMode: CameraMode = 'chase';
  private prevCamMode: CameraMode = 'chase';
  private isLoading = false;
  private activeLiveryMap: Partial<Record<TramId, TramLivery>> = loadActiveLiveryMap();

  // Separate ultra-lightweight depot showcase map for the main menu!
  private previewWorld!: PreviewWorld;
  private previewRig: TramRig | null = null;
  private previewDoorsOpen = false;
  private previewDoorProgress = 0;
  private previewDoorProgresses: number[] = [];
  private previewDoorDelays: number[] = [];
  private previewDoorClosing: boolean[] = [];
  private previewDoorWarning = 0;

  private network: TramNetwork | null = null;
  private routeBundles = new Map<RouteId, RouteTrackBundle>();
  private activeTurnout: {
    sw: NetworkSwitch;
    branch: NetworkSwitchBranch;
    edge: NetworkEdge;
    fromRoute: RouteId;
    fromS: number;
  } | null = null;
  private activeDepot: {
    exit: DepotExitTrack;
    bundle: RouteTrackBundle;
    mergeMainS: number;
    passedFork: boolean;
  } | null = null;
  private bufferAlertCooldown = 0;
  private mainTrack: TrackSpline | null = null;
  private world: WorldHandles | null = null;
  private traffic: TrafficSystem | null = null;
  private incidentVisuals: ServiceIncidentVisuals;
  private playerRig: TramRig | null = null;
  private physics: TramPhysics | null = null;
  private state: PlayerSimState | null = null;

  private simTime = 0;
  private lastTime = performance.now();
  private hudAccum = 0;

  // Camera interactive offsets
  private menuYaw = 2.48; // Crisp front-right 3/4 depot showcase angle showing doors & aerodynamic nose!
  private menuPitch = 0.14;
  private menuDist = 14.2;
  private cabYaw = 0;
  private cabPitch = -0.04;
  private towerYaw = 0.08;
  private towerPitch = -0.06;
  private chaseYaw = 0.18;
  private spotActive = false;
  private spotPos = new THREE.Vector3();
  private spotDir = new THREE.Vector3(1, 0, 0);
  private spotSide = 1;
  private spotZoomOffset = 0;
  private spotTrackRef: TrackSpline | null = null;
  private spotDepotId: string | null = null;
  private chasePitch = 0.22;
  private chaseDist = 17;
  private orbitYaw = 2.35;
  private orbitPitch = 0.24;
  private orbitDist = 16;
  private salonYaw = 0;
  private salonPitch = -0.02;
  private salonFov = 72;
  private salonSeatIdx = 0;
  private freeCamPos = new THREE.Vector3();
  private freeCamVel = new THREE.Vector3();
  private freeCamYaw = 0;
  private freeCamPitch = -0.15;
  private freeCamSpeed = 24;
  private freeCamFov = 62;
  private hudHidden = false;
  private freeX = 0;
  private freeY = 0;
  private freeZ = 0;
  private freeYaw = 0;
  private freePitch = 0;
  private freeRoll = 0;
  private freeSteer = 0;
  private freeSpeed = 0;
  private _freeWorldPos = new THREE.Vector3();
  private reverseMergeChoice = new Map<string, number>();
  private smoothCamPos = new THREE.Vector3();
  private smoothCamLook = new THREE.Vector3();
  private camInitialized = false;

  // Reusable scratch vectors
  private _vA = new THREE.Vector3();
  private _vB = new THREE.Vector3();
  private _vC = new THREE.Vector3();
  private _vD = new THREE.Vector3();
  private _vE = new THREE.Vector3();
  private _worldUp = new THREE.Vector3(0, 1, 0);
  private contextLost = false;
  private loopErrCount = 0;
  private liveryRebuildTimer: number | null = null;
  private cityInitPromise: Promise<void> | null = null;
  private _qA = new THREE.Quaternion();
  private _qB = new THREE.Quaternion();
  private _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private _serviceOpts: ServicePoseOptions = {
    beaconsOn: true,
    towerProgress: 0,
    floodlightOn: false,
    grinderProgress: 0,
    grindingActive: false,
    repairing: false,
    repairType: null,
    conesDeployed: false,
    simTime: 0,
  };

  constructor() {
    this.canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.15,
      3800
    );

    this.tex = createTextureLibrary(this.renderer);
    this.weather = createWeatherSystem(this.scene, ROUTE_SPECS[this.selectedRoute].defaultWeather);
    this.sparks = new SparkSystem(this.scene);
    this.incidentVisuals = createServiceIncidentVisuals();
    this.scene.add(this.incidentVisuals.root);
    this.audio = new TramAudio();

    this.ui = new SimUI({
      onSelectTram: (id) => {
        this.audio.unlock();
        if (this.selectedTram === id) return;
        this.selectedTram = id;
        this.previewDoorsOpen = false;
        this.previewDoorProgress = 0;
        this.previewDoorProgresses = [];
        this.previewDoorDelays = [];
        this.previewDoorClosing = [];
        this.previewDoorWarning = 0;
        this.ui.setPreviewDoorsOpen(false);
        this.rebuildPreviewTram();
        if (this.world && this.mainTrack) this.rebuildPlayerTram();
        this.syncMenuUI();
        this.ui.syncLiveryEditor(this.selectedTram, this.getEffectiveLivery(this.selectedTram));
      },
      onSelectRoute: (id) => {
        this.audio.unlock();
        if (this.selectedRoute === id) return;
        this.selectedRoute = id;
        this.selectedStartPoint = this.resolveStartPointId(id, this.selectedStartPoint);
        this.weather.setWeather(ROUTE_SPECS[id].defaultWeather, false);
        this.previewWorld?.setWeather(ROUTE_SPECS[id].defaultWeather);
        this.rebuildPreviewTram();
        if (this.world && this.routeBundles.has(id)) this.activateRoute();
        this.syncMenuUI();
      },
      onSelectStartPoint: (spId) => {
        this.audio.unlock();
        const resolved = this.resolveStartPointId(this.selectedRoute, spId);
        if (this.selectedStartPoint === resolved) return;
        this.selectedStartPoint = resolved;
        if (this.world && this.routeBundles.has(this.selectedRoute)) this.activateRoute();
        this.syncMenuUI();
      },
      onSelectWeather: (id) => {
        this.audio.unlock();
        this.setWeather(id);
      },
      onSelectStartCam: (cam) => {
        this.startCam = cam;
        this.setCamera(cam);
      },
      onStart: () => { void this.startGame(); },
      onResume: () => this.setPaused(false),
      onRestart: () => {
        this.activeTurnout = null;
        this.activateRoute();
        this.setPaused(false);
        this.camInitialized = false;
      },
      onToMenu: () => this.returnToMenu(),
      onTogglePause: () => this.togglePause(),
      onCycleWeather: () => this.cycleWeather(),
      onToggleMute: () => {
        const m = this.audio.toggleMute();
        this.ui.setMuted(m);
      },
      onSetCamera: (idx) => this.setCameraByIndex(idx),
      onCycleCamera: () => this.cycleCamera(),
      onToggleFreeCam: () => this.toggleFreeCam(),
      onTogglePreviewDoors: () => this.togglePreviewDoors(),
      onSetNotch: (n) => this.setNotch(n),
      onToggleDoors: () => this.toggleDoors(),
      onToggleDoor: (idx) => this.toggleDoor(idx),
      onBell: () => this.ringBell(),
      onToggleLights: () => this.toggleLights(),
      onSetSalonLight: (p) => this.setSalonLight(p),
      onToggleWipers: () => this.toggleWipers(),
      onTogglePantograph: () => this.togglePantograph(),
      onToggleReverser: () => this.toggleReverser(),
      onToggleTower: () => this.toggleTower(),
      onToggleGrinder: () => this.toggleGrinder(),
      onToggleBeacons: () => this.toggleBeacons(),
      onToggleFloodlight: () => this.toggleFloodlight(),
      onToggleFreeDrive: () => this.toggleFreeDrive(),
      onToggleHud: () => this.toggleHud(),
      onToggleSwitch: () => this.toggleNearestSwitch(),
      onLiveryChange: (livery: TramLivery | null) => {
        if (livery) {
          this.activeLiveryMap[this.selectedTram] = { ...livery };
        } else {
          delete this.activeLiveryMap[this.selectedTram];
        }
        saveActiveLiveryMap(this.activeLiveryMap);
        // Debounce full mesh/texture rebuilds while dragging color pickers to avoid GPU VRAM spikes
        if (this.liveryRebuildTimer !== null) window.clearTimeout(this.liveryRebuildTimer);
        this.liveryRebuildTimer = window.setTimeout(() => {
          this.liveryRebuildTimer = null;
          if (!this.contextLost) {
            this.rebuildPreviewTram();
            if (this.world && this.mainTrack) this.rebuildPlayerTram();
          }
        }, 120);
      },
      onToggleStkDirty: () => {
        if (this.selectedTram !== 'stk002' && this.selectedTram !== 'stk002_dirty') return;
        const nextId: TramId = this.selectedTram === 'stk002' ? 'stk002_dirty' : 'stk002';
        const curCustom = this.activeLiveryMap[this.selectedTram];
        if (curCustom) {
          this.activeLiveryMap[nextId] = { ...curCustom, fleetNumber: undefined };
          saveActiveLiveryMap(this.activeLiveryMap);
        }
        this.selectedTram = nextId;
        this.rebuildPreviewTram();
        if (this.world && this.mainTrack) this.rebuildPlayerTram();
        this.syncMenuUI();
        this.ui.syncLiveryEditor(this.selectedTram, this.getEffectiveLivery(this.selectedTram));
      },
    });

    this.input = new InputController(this.canvas, {
      onNotchStep: (d) => this.state && this.setNotch(this.state.notch + d),
      onNeutral: () => this.setNotch(0),
      onEmergency: () => this.setNotch(-4),
      onToggleReverser: () => this.toggleReverser(),
      onToggleDoors: () => this.toggleDoors(),
      onToggleDoor: (idx) => this.toggleDoor(idx),
      onBell: () => this.ringBell(),
      onToggleLights: () => this.toggleLights(),
      onToggleSalonLight: () => this.toggleSalonLight(),
      onToggleWipers: () => this.toggleWipers(),
      onTogglePantograph: () => this.togglePantograph(),
      onCycleCamera: () => this.cycleCamera(),
      onSetCamera: (i) => this.setCameraByIndex(i),
      onToggleFreeCam: () => this.toggleFreeCam(),
      onCycleWeather: () => this.cycleWeather(),
      onToggleMute: () => {
        const m = this.audio.toggleMute();
        this.ui.setMuted(m);
      },
      onTogglePause: () => this.togglePause(),
      onToggleHelp: () => this.ui.toggleHelp(),
      onToggleHud: () => this.toggleHud(),
      onToggleTower: () => this.toggleTower(),
      onToggleGrinder: () => this.toggleGrinder(),
      onToggleBeacons: () => this.toggleBeacons(),
      onToggleFloodlight: () => this.toggleFloodlight(),
      onToggleFreeDrive: () => this.toggleFreeDrive(),
      onToggleSwitch: () => this.toggleNearestSwitch(),
    });

    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this.lastTime = performance.now();
      }
    });
    this.canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.contextLost = true;
        console.warn('[tramsim] WebGL context lost — waiting for restoration');
        if (this.state) {
          this.state.alert = {
            text: 'Восстановление графики WebGL…',
            kind: 'warn',
            ttl: 6.0,
          };
          this.hudAccum = 1;
        }
      },
      false
    );
    this.canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.contextLost = false;
        this.lastTime = performance.now();
        this.handleResize();
        console.info('[tramsim] WebGL context restored');
      },
      false
    );

    // Build ONLY the ultra-lightweight separate depot showcase scene on startup (instant launch!)
    // The full 6-route city of Karnapur loads progressively when the player clicks "Выйти на линию"
    this.previewWorld = buildPreviewScene(this.tex);
    this.previewWorld.setWeather(this.weather.current);
    this.rebuildPreviewTram();
    this.syncMenuUI();
    this.ui.setMode('menu');
    this.input.setActive(false);

    // Expose lightweight handle for verification/inspection
    (window as unknown as Record<string, unknown>).__TRAMSIM__ = {
      setTram: (id: TramId) => {
        this.selectedTram = id;
        this.rebuildPreviewTram();
        if (this.world && this.mainTrack) this.rebuildPlayerTram();
        this.syncMenuUI();
      },
      setRoute: (id: RouteId) => {
        this.selectedRoute = id;
        this.selectedStartPoint = this.resolveStartPointId(id, this.selectedStartPoint);
        this.weather.setWeather(ROUTE_SPECS[id].defaultWeather, true);
        this.previewWorld.setWeather(ROUTE_SPECS[id].defaultWeather);
        this.rebuildPreviewTram();
        if (this.world && this.routeBundles.has(id)) this.activateRoute();
        this.syncMenuUI();
      },
      setStartPoint: (spId: string) => {
        this.selectedStartPoint = this.resolveStartPointId(this.selectedRoute, spId);
        if (this.world && this.routeBundles.has(this.selectedRoute)) this.activateRoute();
        this.syncMenuUI();
      },
      setWeather: (id: WeatherId) => this.setWeather(id, true),
      setCamera: (c: CameraMode, yaw?: number, dist?: number) => {
        if (c === 'free') {
          if (this.camMode !== 'free') this.toggleFreeCam();
        } else {
          this.setCamera(c);
        }
        if (yaw !== undefined) {
          this.orbitYaw = yaw;
          this.chaseYaw = yaw;
          this.menuYaw = yaw;
        }
        if (dist !== undefined) {
          this.orbitDist = dist;
          this.chaseDist = dist;
          this.menuDist = dist;
        }
        this.camInitialized = false;
      },
      toggleFreeCam: () => this.toggleFreeCam(),
      togglePreviewDoors: () => this.togglePreviewDoors(),
      setU: (u: number, speedKmh = 0) => {
        if (!this.state || !this.mainTrack) return;
        this.state.headS = this.mainTrack.wrapS(u * this.mainTrack.totalLength);
        this.state.speedMs = speedKmh / 3.6;
        this.mainTrack.sample(this.state.headS, this.state.headSample);
        this.camInitialized = false;
      },
      openDoors: (open: boolean) => {
        if (this.mode === 'menu') {
          this.previewDoorsOpen = open;
          this.previewDoorProgress = open ? 1 : 0;
          this.ui.setPreviewDoorsOpen(open);
        }
        if (!this.state) return;
        for (let i = 0; i < this.state.doorTargets.length; i++) {
          this.state.doorTargets[i] = open;
          this.state.doorProgresses[i] = open ? 1 : 0;
        }
        this.state.doorState = open ? 'open' : 'closed';
        this.state.doorProgress = open ? 1 : 0;
      },
      toggleDoor: (idx: number) => this.toggleDoor(idx),
      cycleCamera: () => this.cycleCamera(),
      start: () => this.startGame(),
      toMenu: () => this.returnToMenu(),
      toggleTower: () => this.toggleTower(),
      toggleGrinder: () => this.toggleGrinder(),
      toggleBeacons: () => this.toggleBeacons(),
      toggleFloodlight: () => this.toggleFloodlight(),
      toggleSwitch: () => this.toggleNearestSwitch(),
      toggleHud: () => this.toggleHud(),
      toggleFreeDrive: () => this.toggleFreeDrive(),
      setHeadlightMode: (m: HeadlightMode) => {
        if (!this.state) return;
        this.state.headlightMode = m;
        this.state.headlights = m > 0;
        this.hudAccum = 1;
      },
      getSwitches: () =>
        (this.network?.switches ?? []).map((s) => ({
          id: s.id,
          port: s.portId,
          label: s.label,
          selectedIndex: s.selectedIndex,
          branches: s.branches.map((b) => ({
            edgeId: b.edgeId,
            turnSide: b.turnSide,
            routes: b.routes,
          })),
        })),
      getState: () => ({
        mode: this.mode,
        worldLoaded: Boolean(this.world),
        tram: this.selectedTram,
        route: this.selectedRoute,
        activeConnector: this.activeTurnout?.edge.id ?? null,
        headlightMode: this.state?.headlightMode ?? 0,
        weather: this.weather.current,
        cam: this.camMode,
        speedKmh: this.state ? Math.round(this.state.speedMs * 3.6) : 0,
        notch: this.state?.notch ?? 0,
        u: this.state?.headSample.u ?? 0,
        pos: this.state ? this.state.headSample.pos.toArray() : [0, 0, 0],
        surface: this.state?.headSample.surface ?? 'cobble',
        zone: this.state?.headSample.zone ?? 'colonial',
        totalLength: this.mainTrack?.totalLength ?? 0,
        score: this.state?.score ?? 0,
        passengers: this.state?.passengers ?? 0,
        doorProgress: this.state?.doorProgress ?? this.previewDoorProgress,
        doorProgresses: this.state ? [...this.state.doorProgresses] : [this.previewDoorProgress],
        doorTargets: this.state ? [...this.state.doorTargets] : [this.previewDoorsOpen],
        towerProgress: this.state?.towerProgress ?? 0,
        grinderOn: this.state?.grinderOn ?? false,
        beaconsOn: this.state?.beaconsOn ?? false,
        floodlightOn: this.state?.floodlightOn ?? false,
        repairsCompleted: this.state?.repairsCompleted ?? 0,
        metersGround: this.state?.metersGround ?? 0,
        activeIncident: this.state?.activeIncident ?? null,
      }),
    };

    requestAnimationFrame(this.loop);
  }

  private disposeGroup(obj: THREE.Object3D): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    obj.traverse((child) => {
      const g = (child as THREE.Mesh).geometry;
      if (g && !g.userData?.shared) geos.add(g);
      const m = (child as THREE.Mesh).material;
      if (Array.isArray(m)) m.forEach((x) => { if (!x.userData?.shared) mats.add(x); });
      else if (m && !m.userData?.shared) mats.add(m);
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }

  private getEffectiveLivery(id: TramId): TramLivery {
    const base = getDefaultLivery(TRAM_SPECS[id]);
    const custom = this.activeLiveryMap[id];
    return custom ? { ...base, ...custom } : base;
  }

  private rebuildPreviewTram(): void {
    if (this.previewRig) {
      this.previewWorld.scene.remove(this.previewRig.root);
      this.previewRig.dispose();
      this.disposeGroup(this.previewRig.root);
      this.previewRig = null;
    }
    const spec = TRAM_SPECS[this.selectedTram];
    const route = ROUTE_SPECS[this.selectedRoute];
    const routeLabel = route.name.split('—').pop()?.trim().toUpperCase() ?? 'КОЛЬЦО';
    const custom = this.activeLiveryMap[this.selectedTram];
    this.previewRig = buildTram(spec, this.tex, route.number, routeLabel, true, custom);
    this.previewWorld.scene.add(this.previewRig.root);
    if (this.previewDoorProgresses.length !== spec.doorCount) {
      this.previewDoorProgresses = Array.from({ length: spec.doorCount }, () =>
        this.previewDoorsOpen ? 1 : 0
      );
      this.previewDoorDelays = Array.from({ length: spec.doorCount }, () => 0);
      this.previewDoorClosing = Array.from({ length: spec.doorCount }, () => false);
    }
    this.menuDist = spec.lengthM > 18 ? 19.5 : spec.lengthM > 14 ? 16.5 : 14.2;
    this.ui.syncCamera(this.camMode, Boolean(spec.isService));
    this.ui.syncLiveryEditor(this.selectedTram, this.getEffectiveLivery(this.selectedTram));
    updateTramPose(
      this.previewRig,
      this.previewWorld.track,
      this.previewWorld.spawnS,
      0,
      this.previewDoorProgress,
      true,
      0,
      0,
      0,
      0,
      0.016,
      this.weather.darkness,
      this.fillServiceOpts(),
      0.28
    );
  }

  private togglePreviewDoors(): void {
    this.audio.unlock();
    const spec = TRAM_SPECS[this.selectedTram];
    if (this.previewDoorProgresses.length !== spec.doorCount) {
      this.previewDoorProgresses = Array.from({ length: spec.doorCount }, () =>
        this.previewDoorsOpen ? 1 : 0
      );
      this.previewDoorDelays = Array.from({ length: spec.doorCount }, () => 0);
      this.previewDoorClosing = Array.from({ length: spec.doorCount }, () => false);
    }
    this.previewDoorsOpen = !this.previewDoorsOpen;
    this.ui.setPreviewDoorsOpen(this.previewDoorsOpen);
    for (let i = 0; i < spec.doorCount; i++) {
      if (this.previewDoorsOpen) {
        this.previewDoorDelays[i] = i * 0.08;
        this.previewDoorClosing[i] = false;
      } else {
        this.previewDoorDelays[i] = 0.56 + i * 0.075;
        this.previewDoorClosing[i] = true;
      }
    }
    if (this.previewDoorsOpen) {
      this.previewDoorWarning = 0;
      this.audio.playDoor(true);
    } else {
      this.previewDoorWarning = 0.62;
      this.audio.playDoorWarning();
    }
  }

  private async initSharedCityAsync(): Promise<void> {
    if (this.world) return;
    if (this.cityInitPromise) return this.cityInitPromise;
    this.cityInitPromise = (async () => {
    this.ui.setLoading(true, 0.02, 'Построение сети «Большой Карнапур»…');
    await yieldFrame();

    this.network = buildSharedTramNetwork();
    this.routeBundles = this.network.bundles;
    this.ui.setLoading(true, 0.1, 'Сформировано 7 маршрутов, 9 узлов, шоссе и 3 моста…');
    await yieldFrame();

    this.world = await buildSharedWorldAsync(
      this.routeBundles,
      this.tex,
      (p, label) => {
        this.ui.setLoading(true, 0.1 + p * 0.78, label);
      },
      [],
      this.network
    );
    this.scene.add(this.world.root);

    this.ui.setLoading(true, 0.92, 'Выпускаем ИИ-трамваи и уличный трафик…');
    await yieldFrame();
    this.traffic = createSharedTrafficSystem(
      this.routeBundles,
      this.tex,
      this.selectedRoute,
      this.selectedTram
    );
    this.scene.add(this.traffic.root);

    this.ui.bindSharedMinimap(this.routeBundles, ROUTE_SPECS[this.selectedRoute], [], this.network);
    this.ui.setLoading(true, 1.0, 'Готово к отправлению!');
    await yieldFrame();
    this.ui.setLoading(false);
    })();
    try {
      await this.cityInitPromise;
    } catch (err) {
      this.cityInitPromise = null;
      this.ui.setLoading(false);
      console.error('[tramsim] City init failed:', err);
      throw err;
    }
  }

  private computeDepotSpawnHeadS(exit: DepotExitTrack, lengthM: number): number {
    // Keep rear bumper >= 6.5 m from rear wall (4.9 m ahead of buffer stop) & nose >= 8.5 m inside the 42 m gate
    return Math.min(exit.gateS - 8.5, Math.max(lengthM + 6.5, 29.5));
  }

  private releaseActiveDepot(): void {
    if (!this.activeDepot) return;
    this.activeDepot.exit.track.bridgeTo = undefined;
    this.activeDepot = null;
  }

  private resolveStartPointId(routeId: RouteId, preferredId: string): string {
    const pts = ROUTE_SPECS[routeId].startPoints;
    if (pts.some((p) => p.id === preferredId)) return preferredId;
    return pts[0]?.id ?? 'depot';
  }

  private getSelectedStartPoint(routeId = this.selectedRoute) {
    const pts = ROUTE_SPECS[routeId].startPoints;
    return pts.find((p) => p.id === this.selectedStartPoint) ?? pts[0] ?? null;
  }

  private syncMenuUI(): void {
    this.ui.syncMenuSelection(
      this.selectedTram,
      this.selectedRoute,
      this.weather.current,
      this.selectedStartPoint
    );
  }

  /** Instantaneously switch active route inside the unified city map (depot pull-out or chosen terminus) */
  private activateRoute(): void {
    const bundle = this.routeBundles.get(this.selectedRoute);
    if (!bundle) return;
    this.activeTurnout = null;
    this.releaseActiveDepot();
    this.input.setFreeDriveMode(false);
    this.network?.alignSwitchesForRoute(this.selectedRoute, true);
    this.traffic?.setPlayerRoute(this.selectedRoute);

    this.selectedStartPoint = this.resolveStartPointId(this.selectedRoute, this.selectedStartPoint);
    const startPt = this.getSelectedStartPoint(this.selectedRoute);
    const wantsTerminus = Boolean(
      startPt && startPt.kind === 'terminus' && startPt.stopId && bundle.spec.stops.some((s) => s.id === startPt.stopId)
    );

    if (!wantsTerminus) {
      // Prepare drivable depot exit track for this route (stitched seamlessly onto bundle.mainTrack)
      const exit = this.network?.getDepotExitForRoute(this.selectedRoute) ?? null;
      if (exit) {
        const span = bundle.edgeSpans.find((es) => es.edgeId === exit.targetEdgeId);
        if (span) {
          const mergeMainS = bundle.mainTrack.wrapS(span.startS + exit.targetLocalS);
          exit.track.bridgeTo = { track: bundle.mainTrack, s: mergeMainS };
          this.activeDepot = { exit, bundle, mergeMainS, passedFork: false };
        }
      }
    }

    this.mainTrack = this.activeDepot ? this.activeDepot.exit.track : bundle.mainTrack;
    this.ui.setMinimapActiveRoute(bundle.spec);
    this.rebuildPlayerTram();
    if (this.activeDepot) {
      this.chaseYaw = 0;
      this.chasePitch = 0.14;
    }
    this.camInitialized = false;
  }

  private rebuildPlayerTram(): void {
    if (!this.mainTrack) return;
    if (this.playerRig) {
      this.scene.remove(this.playerRig.root);
      this.playerRig.dispose();
      this.disposeGroup(this.playerRig.root);
      this.playerRig = null;
    }
    const spec = TRAM_SPECS[this.selectedTram];
    this.traffic?.setPlayerTram(this.selectedTram);
    const route = ROUTE_SPECS[this.selectedRoute];
    const routeLabel = route.name.split('—').pop()?.trim().toUpperCase() ?? 'КОЛЬЦО';

    const custom = this.activeLiveryMap[this.selectedTram];
    this.playerRig = buildTram(spec, this.tex, route.number, routeLabel, true, custom);
    this.scene.add(this.playerRig.root);

    const depot = this.activeDepot;
    const baseTrack = depot ? depot.bundle.mainTrack : this.mainTrack;
    this.physics = new TramPhysics(baseTrack, spec, route);
    this.state = this.physics.createInitialState(spec, route, this.weather.current);
    if (depot) {
      const spawnHeadS = this.computeDepotSpawnHeadS(depot.exit, spec.lengthM);
      this.mainTrack = depot.exit.track;
      this.physics.setActiveTrack(depot.exit.track, spec, spawnHeadS, undefined, this.state);
      this.state.inDepot = true;
      this.state.depotName = depot.exit.depotName;
      this.state.activeConnectorId = depot.exit.id;
      this.state.distToNextStop = Math.max(0, depot.exit.track.totalLength - spawnHeadS);
      this.physics.setAlert(
        this.state,
        spec.isService
          ? `${depot.exit.depotName} · Выезд на №${route.number} (W — ход, N — свободный ход по карте)`
          : `${depot.exit.depotName} · Выведите вагон на маршрут №${route.number} (${depot.exit.directionLabel}) · W — ход`,
        'info',
        5.5,
        true
      );
    } else {
      const startPt = this.getSelectedStartPoint(this.selectedRoute);
      const termStop =
        startPt && startPt.kind === 'terminus' && startPt.stopId
          ? route.stops.find((s) => s.id === startPt.stopId)
          : undefined;
      if (termStop && startPt) {
        const spawnHeadS = baseTrack.wrapS((termStop.s ?? 0) + spec.lengthM * 0.36);
        this.physics.setActiveTrack(baseTrack, spec, spawnHeadS, route, this.state);
        this.state.inDepot = false;
        this.state.depotName = undefined;
        this.state.activeConnectorId = null;
        const spPos = baseTrack.sample(spawnHeadS).basePos;
        this.traffic?.clearNearWorldPos(spPos.x, spPos.z, Math.max(52, spec.lengthM * 2.5));
        this.physics.setAlert(
          this.state,
          spec.isService
            ? `Конечная «${startPt.label}» · Маршрут №${route.number} (W — ход, N — свободный ход)`
            : `Конечная «${startPt.label}» · Маршрут №${route.number} · W — ход`,
          'info',
          5.0,
          true
        );
      }
    }
    this.input.setFreeDriveMode(false);
    this.audio.setProfile(spec.soundProfile);

    // Default chase distance scales gracefully with consist length (11m vs 23.6m СМЕ!)
    this.chaseDist = spec.lengthM > 18 ? 22 : spec.lengthM > 14 ? 19.5 : 16;
    this.orbitDist = spec.lengthM > 18 ? 20 : 15;

    // Drop 'tower' camera if switching away from a service tram
    if (this.camMode === 'tower' && !spec.isService) {
      this.camMode = 'chase';
      this.camInitialized = false;
    }
    this.ui.syncCamera(this.camMode, Boolean(spec.isService));

    updateTramPose(
      this.playerRig,
      this.mainTrack,
      this.state.headS,
      0,
      this.state.doorProgresses,
      this.state.headlightMode,
      0,
      0,
      0,
      0,
      0.016,
      this.weather.darkness,
      this.fillServiceOpts(),
      this.state.passengers / Math.max(1, spec.capacity),
      this.weather.wetness
    );
  }

  private fillServiceOpts(): ServicePoseOptions {
    const o = this._serviceOpts;
    o.beaconsOn = this.state?.beaconsOn ?? true;
    o.towerProgress = this.state?.towerProgress ?? 0;
    o.floodlightOn = this.state?.floodlightOn ?? false;
    o.grinderProgress = this.state?.grinderProgress ?? 0;
    o.grindingActive = this.state?.grindingActive ?? false;
    o.repairing = this.state?.repairing ?? false;
    o.repairType = this.state?.repairType ?? null;
    o.conesDeployed = this.state?.conesDeployed ?? false;
    o.simTime = this.simTime;
    o.pantoPos = this.state ? (this.state.freeRoam ? 0 : this.state.pantographPos) : 1.0;
    o.pantoBounceM = this.state ? this.state.pantographBounceM : 0;
    o.pantoContact = this.state ? this.state.pantographContact : true;
    o.pantoDewired = this.state ? Boolean(this.state.pantographDewired) : false;
    o.salonLightLevel = this.state && !this.state.salonLightAuto ? this.state.salonLightLevel : undefined;
    o.salonLightWarm = this.state ? this.state.salonLightWarm : true;
    o.pantoDewireSide = this.state ? (this.state.pantographDewireSide ?? 0) : 0;
    return o;
  }

  private getAvailableCameras(): CameraMode[] {
    return TRAM_SPECS[this.selectedTram].isService
      ? CAMERA_MODES
      : CAMERA_MODES.filter((c) => c !== 'tower');
  }

  private setCameraByIndex(idx: number): void {
    const requested = CAMERA_MODES[idx];
    if (!requested) return;
    if (requested === 'tower' && !TRAM_SPECS[this.selectedTram].isService) return;
    this.setCamera(requested);
  }

  private cycleCamera(): void {
    const avail = this.getAvailableCameras();
    const cur = avail.indexOf(this.camMode);
    const next = avail[(cur + 1) % avail.length];
    this.setCamera(next);
    if (this.mode === 'playing' && this.state && this.physics) {
      this.physics.setAlert(this.state, `Камера: ${CAMERA_LABELS[next]} [C]`, 'info', 1.25, true);
    }
  }

  private async startGame(): Promise<void> {
    if (this.isLoading) return;
    this.audio.unlock();
    if (!this.world) {
      this.isLoading = true;
      try {
        await this.initSharedCityAsync();
      } finally {
        this.isLoading = false;
      }
    }
    this.activateRoute();
    this.mode = 'playing';
    this.cabYaw = 0;
    this.cabPitch = -0.05;
    this.towerYaw = 0.06;
    this.towerPitch = -0.06;
    this.chaseYaw = this.activeDepot ? 0 : 0.14;
    this.chasePitch = this.activeDepot ? 0.14 : 0.2;
    this.ui.setMode('playing');
    this.input.setFreeCamMode(false);
    this.setCamera(this.startCam === 'free' ? 'chase' : this.startCam);
    this.input.setActive(true);
    this.hudAccum = 1; // push immediate HUD update
    this.canvas.focus({ preventScroll: true });
    this.ringBell();
  }

  private returnToMenu(): void {
    this.mode = 'menu';
    this.audio.silenceAll(0.04);
    this.input.setFreeCamMode(false);
    this.input.setFreeDriveMode(false);
    if (this.state) this.state.freeRoam = false;
    this.input.setActive(false);
    this.ui.setMode('menu');
    this.startCam = this.camMode === 'cab' ? 'cab' : 'chase';
    this.camMode = this.startCam;
    this.menuYaw = 2.48;
    this.menuPitch = 0.14;
    this.rebuildPreviewTram();
    this.previewWorld.setWeather(this.weather.current);
    this.selectedStartPoint = this.resolveStartPointId(this.selectedRoute, this.selectedStartPoint);
    this.syncMenuUI();
    this.ui.syncCamera(this.camMode, Boolean(TRAM_SPECS[this.selectedTram].isService));
    this.camInitialized = false;
  }

  private setPaused(paused: boolean): void {
    if (this.mode === 'menu' || !this.state) return;
    this.mode = paused ? 'paused' : 'playing';
    this.ui.setMode(this.mode);
    this.input.setActive(!paused);
    if (paused) {
      this.audio.silenceAll(0.05);
      this.ui.updatePauseSummary(
        this.state,
        TRAM_SPECS[this.selectedTram],
        ROUTE_SPECS[this.selectedRoute]
      );
    } else {
      this.canvas.focus({ preventScroll: true });
    }
  }

  private togglePause(): void {
    if (this.mode === 'menu') return;
    this.setPaused(this.mode !== 'paused');
  }

  private toggleHud(): void {
    this.hudHidden = !this.hudHidden;
    this.ui.setHudHidden(this.hudHidden);
  }

  private sampleGroundY(x: number, z: number): number {
    if (
      isNearRiverBridgeZ(z, MAIN_BRIDGE.deckWidth * 0.5 + 2.5) &&
      Math.abs(x) <= MAIN_BRIDGE.rampStartX + 4
    ) {
      return getMainBridgeElevation(x);
    }
    if (
      Math.abs(x - CANAL_BRIDGE.centerX) <= 10.5 &&
      Math.abs(z - CANAL_BRIDGE.centerZ) <= CANAL_BRIDGE.rampStartZ + 4
    ) {
      return getCanalElevation(z);
    }
    return getForestElevation(x, z);
  }

  private toggleFreeDrive(): void {
    if (this.mode !== 'playing' || !this.state || !this.physics || !this.playerRig) return;
    const spec = TRAM_SPECS[this.selectedTram];
    if (!spec.isService) {
      this.physics.setAlert(this.state, 'Свободный ход по карте доступен на служебном СВ-04', 'info', 2.2, true);
      return;
    }
    this.audio.unlock();

    if (!this.state.freeRoam) {
      if (this.activeTurnout) {
        this.activeTurnout.edge.spline.bridgeFrom = undefined;
        this.activeTurnout.edge.spline.bridgeTo = undefined;
        const b = this.routeBundles.get(this.selectedRoute);
        if (b) this.mainTrack = b.mainTrack;
        this.activeTurnout = null;
      }
      if (this.activeDepot) {
        this.mainTrack = this.activeDepot.bundle.mainTrack;
        this.releaseActiveDepot();
        this.state.inDepot = false;
        this.state.depotName = undefined;
      }
      const center = getTramCenterWorld(this.playerRig, this._vA);
      const fwd = this.state.headSample.forward;
      this.freeX = center.x;
      this.freeZ = center.z;
      this.freeY = Math.max(center.y, this.sampleGroundY(center.x, center.z));
      this.freeYaw = Math.atan2(-fwd.x, -fwd.z);
      this.freePitch = 0;
      this.freeRoll = 0;
      this.freeSteer = 0;
      this.freeSpeed = THREE.MathUtils.clamp(this.state.speedMs, -8, 12);
      this.state.freeRoam = true;
      this.state.grinderOn = false;
      this.state.grindingActive = false;
      this.state.notch = 0;
      this.state.activeConnectorId = null;
      this.state.upcomingSwitch = null;
      this.state.redSignalDist = -1;
      this.input.setFreeDriveMode(true);
      this.audio.playNotchClick(true);
      this.physics.setAlert(
        this.state,
        'Свободный ход СВ-04 · WASD — езда по карте, Space — тормоз, N — на рельсы',
        'good',
        3.6,
        true
      );
      this.hudAccum = 1;
      return;
    }

    const myFx = -Math.sin(this.freeYaw);
    const myFz = -Math.cos(this.freeYaw);
    let bestRoute: RouteId = this.selectedRoute;
    let bestS = this.state.headS;
    let bestScore = Infinity;
    let bestDist = Infinity;
    for (const rid of ROUTE_ORDER) {
      const bundle = this.routeBundles.get(rid);
      if (!bundle) continue;
      const tr = bundle.mainTrack;
      for (let i = 0; i < tr.count; i += 2) {
        const smp = tr.samples[i];
        const dx = smp.basePos.x - this.freeX;
        const dz = smp.basePos.z - this.freeZ;
        const d2 = dx * dx + dz * dz;
        if (d2 > bestScore + 400) continue;
        const dot = smp.forward.x * myFx + smp.forward.z * myFz;
        const headingPenalty = dot < 0 ? 140 : (1 - dot) * 32;
        const score = d2 + headingPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestDist = Math.sqrt(d2);
          bestRoute = rid;
          bestS = smp.s;
        }
      }
    }
    const destBundle = this.routeBundles.get(bestRoute);
    if (!destBundle) return;
    this.selectedRoute = bestRoute;
    this.mainTrack = destBundle.mainTrack;
    this.activeTurnout = null;
    this.network?.alignSwitchesForRoute(bestRoute, false);
    this.ui.setMinimapActiveRoute(destBundle.spec);
    this.state.freeRoam = false;
    this.state.pantographTarget = true;
    this.state.pantographPos = 0.05;
    this.state.pantographVel = 0;
    this.state.pantographContact = false;
    this.state.speedMs = 0;
    this.state.notch = 0;
    this.state.reverser = 1;
    this.input.setFreeDriveMode(false);
    this.physics.setActiveTrack(destBundle.mainTrack, spec, bestS, destBundle.spec, this.state);
    this.audio.playJointClack(0.95, 2.0, true);
    this.physics.setAlert(
      this.state,
      'Возврат на рельсы · маршрут №' + destBundle.spec.number + ' (' + Math.round(bestDist) + ' м)',
      'info',
      2.6,
      true
    );
    this.hudAccum = 1;
  }

  private stepFreeDrive(dt: number): void {
    if (!this.state) return;
    const cdt = Math.min(0.05, Math.max(0.0001, dt));
    const keys = this.input.keysDown;
    const driving = this.camMode !== 'free';
    const up = driving && (keys.has('KeyW') || keys.has('ArrowUp'));
    const down = driving && (keys.has('KeyS') || keys.has('ArrowDown'));
    const left = driving && (keys.has('KeyA') || keys.has('ArrowLeft'));
    const right = driving && (keys.has('KeyD') || keys.has('ArrowRight'));
    const brake = driving && keys.has('Space');

    const maxSteer = 0.56;
    const steerTarget = left && !right ? maxSteer : right && !left ? -maxSteer : 0;
    const steerRate = steerTarget !== 0 ? 2.8 : 4.2;
    this.freeSteer = THREE.MathUtils.lerp(this.freeSteer, steerTarget, Math.min(1, cdt * steerRate * 2.2));

    const towerRaised = this.state.towerProgress > 0.08;
    const maxFwd = (towerRaised ? 14 : 52) / 3.6;
    const maxRev = (towerRaised ? 10 : 34) / 3.6;
    const doorsOpen = this.state.doorProgress > 0.05;

    if (brake) {
      const dec = 8.4 * cdt;
      this.freeSpeed = Math.abs(this.freeSpeed) <= dec ? 0 : this.freeSpeed - Math.sign(this.freeSpeed) * dec;
    } else if (up && !down && !doorsOpen) {
      this.freeSpeed += (this.freeSpeed < 0 ? 6.8 : 3.6) * cdt;
    } else if (down && !up && !doorsOpen) {
      this.freeSpeed -= (this.freeSpeed > 0 ? 6.8 : 2.9) * cdt;
    } else {
      const drag = 1.9 * cdt;
      this.freeSpeed = Math.abs(this.freeSpeed) <= drag ? 0 : this.freeSpeed - Math.sign(this.freeSpeed) * drag;
    }
    this.freeSpeed = THREE.MathUtils.clamp(this.freeSpeed, -maxRev, maxFwd);

    const prevYaw = this.freeYaw;
    const wheelbase = 6.6;
    if (Math.abs(this.freeSpeed) > 0.05) {
      this.freeYaw += (this.freeSpeed / wheelbase) * Math.tan(this.freeSteer) * cdt;
    }
    const fx = -Math.sin(this.freeYaw);
    const fz = -Math.cos(this.freeYaw);
    let nx = THREE.MathUtils.clamp(this.freeX + fx * this.freeSpeed * cdt, -2850, 3150);
    let nz = THREE.MathUtils.clamp(this.freeZ + fz * this.freeSpeed * cdt, -1850, 1950);

    const brHalf = MAIN_BRIDGE.deckWidth * 0.5 - 1.4;
    let nearestBz: number = RIVER_BRIDGE_ZS[0];
    let minBzDist = Math.abs(this.freeZ - nearestBz);
    for (let i = 1; i < RIVER_BRIDGE_ZS.length; i++) {
      const d = Math.abs(this.freeZ - RIVER_BRIDGE_ZS[i]);
      if (d < minBzDist) {
        minBzDist = d;
        nearestBz = RIVER_BRIDGE_ZS[i];
      }
    }
    const onRiverBridge = minBzDist <= brHalf + 0.2 && Math.abs(this.freeX) <= MAIN_BRIDGE.riverHalfWidth + 14;
    if (Math.abs(nx) < MAIN_BRIDGE.riverHalfWidth + 6.5 && !isNearRiverBridgeZ(nz, brHalf)) {
      if (onRiverBridge) {
        nz = nearestBz + Math.sign(nz - nearestBz || 1) * brHalf;
      } else {
        nx = Math.sign(this.freeX || 1) * (MAIN_BRIDGE.riverHalfWidth + 6.5);
        this.freeSpeed *= 0.65;
      }
    }
    const onCanalBridge = Math.abs(this.freeX - CANAL_BRIDGE.centerX) <= 7.2 && Math.abs(this.freeZ - CANAL_BRIDGE.centerZ) <= CANAL_BRIDGE.canalHalfWidth + 10;
    if (
      nx > CANAL_BRIDGE.canalStartX - 2 &&
      Math.abs(nz - CANAL_BRIDGE.centerZ) < CANAL_BRIDGE.canalHalfWidth + 3.2 &&
      Math.abs(nx - CANAL_BRIDGE.centerX) > 7.0
    ) {
      if (onCanalBridge) {
        nx = CANAL_BRIDGE.centerX + Math.sign(nx - CANAL_BRIDGE.centerX) * 7.0;
      } else {
        nz = CANAL_BRIDGE.centerZ + Math.sign(this.freeZ - CANAL_BRIDGE.centerZ || 1) * (CANAL_BRIDGE.canalHalfWidth + 3.2);
        this.freeSpeed *= 0.65;
      }
    }
    for (const [wx, wz, wr] of [
      [FOREST_LAKE.centerX, FOREST_LAKE.centerZ, FOREST_LAKE.radius + 3.5],
      [WORLD_LANDMARKS.westPondX, 0, 22.5],
    ] as const) {
      const dx = nx - wx;
      const dz = nz - wz;
      const d = Math.hypot(dx, dz);
      if (d < wr && d > 1e-4) {
        nx = wx + (dx / d) * wr;
        nz = wz + (dz / d) * wr;
        this.freeSpeed *= 0.72;
      }
    }
    const obstacles = this.world?.obstacles;
    if (obstacles) {
      const tramR = 2.6;
      for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i];
        const minR = ob.r + tramR;
        const dx = nx - ob.x;
        const dz = nz - ob.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minR * minR && d2 > 1e-4) {
          const d = Math.sqrt(d2);
          nx = ob.x + (dx / d) * minR;
          nz = ob.z + (dz / d) * minR;
          this.freeSpeed *= 0.78;
        }
      }
    }

    const stepDist = Math.hypot(nx - this.freeX, nz - this.freeZ);
    this.freeX = nx;
    this.freeZ = nz;
    this.freeY = this.sampleGroundY(nx, nz);

    const yAhead = this.sampleGroundY(nx + fx * 3.0, nz + fz * 3.0);
    const yBack = this.sampleGroundY(nx - fx * 3.0, nz - fz * 3.0);
    const targetPitch = Math.atan2(yAhead - yBack, 6.0);
    this.freePitch = THREE.MathUtils.lerp(this.freePitch, targetPitch, Math.min(1, cdt * 7));
    const yawRate = (this.freeYaw - prevYaw) / cdt;
    const targetRoll = THREE.MathUtils.clamp(-yawRate * this.freeSpeed * 0.012, -0.065, 0.065);
    this.freeRoll = THREE.MathUtils.lerp(this.freeRoll, targetRoll, Math.min(1, cdt * 6));

    const towerDelta = this.state.towerTarget - this.state.towerProgress;
    if (Math.abs(towerDelta) > 0.001) {
      this.state.towerProgress = THREE.MathUtils.clamp(
        this.state.towerProgress + Math.sign(towerDelta) * cdt * 0.48,
        0,
        1
      );
    }
    this.state.grinderProgress = Math.max(0, this.state.grinderProgress - cdt * 0.9);
    for (let i = 0; i < this.state.doorCount; i++) {
      const tgt = this.state.doorTargets[i] ? 1 : 0;
      const cur = this.state.doorProgresses[i] ?? 0;
      this.state.doorProgresses[i] = THREE.MathUtils.clamp(cur + Math.sign(tgt - cur) * cdt * 0.85, 0, 1);
    }
    this.state.doorProgress = this.state.doorProgresses[0] ?? 0;
    this.state.doorState = this.state.doorProgress > 0.96 ? 'open' : this.state.doorProgress < 0.04 ? 'closed' : this.state.doorTargets[0] ? 'opening' : 'closing';
    if (this.state.wipers) this.state.wiperPhase += cdt * 4.2;
    this.state.bellPulse = Math.max(0, this.state.bellPulse - cdt * 3.5);
    if (this.state.alert) {
      this.state.alert.ttl -= cdt;
      if (this.state.alert.ttl <= 0) this.state.alert = null;
    }

    this.state.speedMs = this.freeSpeed;
    this.state.reverser = this.freeSpeed < -0.15 ? -1 : 1;
    this.state.notch = brake ? -3 : up ? 3 : down ? -2 : 0;
    this.state.motorLoad = THREE.MathUtils.clamp((Math.abs(this.freeSpeed) / maxFwd) * (up || down ? 0.9 : 0.25), 0, 1);
    this.state.distanceM += stepDist;
    this.state.squeal = 0;
    this.state.joltIntensity = 0;
    this.state.rollBounce = 0;
    this.state.pitchBounce = 0;
    this.state.overspeedKmh = 0;
    this.state.towerSpeedCapped = towerRaised && Math.abs(this.freeSpeed) * 3.6 > 12.5 && (up || down);
    this.state.conesDeployed = Math.abs(this.freeSpeed) < 0.45 && this.state.towerProgress > 0.5;
    this.state.headSample.basePos.set(nx + fx * 5.9, this.freeY, nz + fz * 5.9);
    this.state.headSample.pos.copy(this.state.headSample.basePos);
    this.state.headSample.forward.set(fx, Math.sin(this.freePitch), fz).normalize();
    this.state.headSample.right.set(Math.cos(this.freeYaw), 0, -Math.sin(this.freeYaw));
    this.state.headSample.surface = nx < -790 ? 'grass' : Math.abs(nx) < MAIN_BRIDGE.bridgeHalfLen && Math.abs(nz) < 12 ? 'bridge' : 'asphalt';
    this.state.headSample.speedLimit = towerRaised ? 14 : 50;
    this._freeWorldPos.set(nx, this.freeY, nz);
  }

  private setWeather(id: WeatherId, instant = false): void {
    this.weather.setWeather(id, instant);
    this.previewWorld?.setWeather(id);
    this.syncMenuUI();
    if (this.state) {
      if (id === 'monsoon') {
        this.state.wipers = true;
        if (this.state.headlightMode === 0) this.state.headlightMode = 1;
        this.state.headlights = this.state.headlightMode > 0;
        if (TRAM_SPECS[this.selectedTram].isService) this.state.floodlightOn = true;
      } else if (id === 'dusk' || id === 'sunset') {
        if (this.state.headlightMode === 0) this.state.headlightMode = 1;
        this.state.headlights = this.state.headlightMode > 0;
        if (id === 'dusk' && TRAM_SPECS[this.selectedTram].isService) {
          this.state.floodlightOn = true;
        }
      }
    }
  }

  private cycleWeather(): void {
    const idx = (WEATHER_ORDER.indexOf(this.weather.current) + 1) % WEATHER_ORDER.length;
    this.setWeather(WEATHER_ORDER[idx]);
  }

  private setCamera(mode: CameraMode): void {
    const isService = Boolean(TRAM_SPECS[this.selectedTram].isService);
    const resolved: CameraMode = mode === 'tower' && !isService ? 'chase' : mode;
    const wasSame = this.camMode === resolved;
    if (resolved !== 'free') {
      this.input.setFreeCamMode(false);
    }
    this.camMode = resolved;
    if (this.mode === 'menu' && resolved !== 'free') {
      this.startCam = resolved;
    }

    if (resolved === 'cab') {
      this.cabYaw = 0;
      this.cabPitch = -0.05;
    } else if (resolved === 'tower') {
      this.towerYaw = 0.06;
      this.towerPitch = -0.06;
    } else if (resolved === 'chase') {
      this.chaseYaw = 0.14;
      this.chasePitch = 0.2;
      if (this.spotActive) this.spotSide *= -1;
      this.spotActive = false;
      this.spotZoomOffset = 0;
    } else if (resolved === 'orbit' && this.state) {
      // Position orbit at a clear front-right 3/4 angle relative to current tram heading
      const fwd = this.state.headSample.forward;
      const baseAng = Math.atan2(fwd.x, fwd.z);
      this.orbitYaw = baseAng + 0.85;
      this.orbitPitch = 0.24;
    } else if (resolved === 'bogie') {
      const spots = this.getSalonViewpoints(this.selectedTram);
      this.salonSeatIdx = wasSame ? (this.salonSeatIdx + 1) % spots.length : 0;
      const sp = spots[this.salonSeatIdx];
      this.salonYaw = sp.yaw;
      this.salonPitch = sp.pitch;
      this.salonFov = 72;
      if (wasSame && this.state && this.physics && this.mode === 'playing') {
        this.physics.setAlert(this.state, `Салон · ${sp.label} (${this.salonSeatIdx + 1}/${spots.length})`, 'info', 1.6, true);
      }
    }

    this.camInitialized = false;
    this.ui.syncCamera(resolved, isService);
    if (this.mode === 'paused' && this.playerRig) {
      this.updateCamera(0.016);
    }
  }

  private toggleFreeCam(): void {
    if (this.mode !== 'playing') return;
    const isService = Boolean(TRAM_SPECS[this.selectedTram].isService);
    if (this.camMode === 'free') {
      this.input.setFreeCamMode(false);
      const restore = this.prevCamMode === 'free' ? 'chase' : this.prevCamMode;
      this.setCamera(restore);
      if (this.state && this.physics) {
        this.physics.setAlert(this.state, `Камера: ${CAMERA_LABELS[restore]}`, 'info', 1.15, true);
      }
      return;
    }
    this.prevCamMode = this.camMode;
    this.camMode = 'free';
    // Seed free-cam smoothly from exact current camera position & orientation (zero jump!)
    this.freeCamPos.copy(this.camera.position);
    this.freeCamVel.set(0, 0, 0);
    this._euler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.freeCamYaw = this._euler.y;
    this.freeCamPitch = THREE.MathUtils.clamp(this._euler.x, -1.45, 1.45);
    this.input.setFreeCamMode(true);
    this.ui.syncCamera('free', isService);
    this.ui.setFreeCamSpeed(this.freeCamSpeed);
    this.ui.setFreeCamFov(this.freeCamFov);
    if (this.state && this.physics) {
      this.physics.setAlert(this.state, 'Свободная камера [F] · WASD / Q / E / Shift', 'info', 2.0, true);
    }
  }

  private setNotch(n: number): void {
    if (!this.state || !this.physics || this.state.freeRoam) return;
    const clamped = THREE.MathUtils.clamp(n, -4, 4);
    if (clamped === this.state.notch) return;
    if (clamped > 0 && this.state.doorProgress > 0.05) {
      this.state.notch = 0;
      this.physics.setAlert(this.state, 'Блокировка хода — закройте двери [E]', 'warn', 2.0, true);
      return;
    }
    const up = clamped > this.state.notch;
    this.state.notch = clamped;
    this.audio.unlock();
    this.audio.playNotchClick(up);
  }

  private toggleDoors(): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    const opening = this.state.doorTargets.some((t) => !t);
    const anyOpen = this.state.doorProgresses.some((p) => p > 0.02);
    if (this.physics.toggleDoors(this.state)) {
      if (!opening && anyOpen) this.audio.playDoorWarning();
      else if (opening) this.audio.playDoor(true);
    }
  }

  private toggleDoor(idx: number): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    if (idx < 0 || idx >= this.state.doorTargets.length) return;
    const opening = !this.state.doorTargets[idx];
    const wasOpen = this.state.doorProgresses[idx] > 0.02;
    if (this.physics.toggleDoor(this.state, idx)) {
      if (!opening && wasOpen) this.audio.playDoorWarning();
      else if (opening) this.audio.playDoor(true);
    }
  }

  private toggleReverser(): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    if (this.physics.toggleReverser(this.state)) {
      this.audio.playNotchClick(true);
    }
  }

  private ringBell(): void {
    if (this.state) this.state.bellPulse = 1.0;
    this.audio.playBell();
  }

  private toggleLights(): void {
    if (!this.state) return;
    const next = ((this.state.headlightMode + 1) % 3) as HeadlightMode;
    this.state.headlightMode = next;
    this.state.headlights = next > 0;
    this.audio.playNotchClick(next > 0);
    if (this.physics) {
      const label = next === 2 ? 'Дальний свет [L]' : next === 1 ? 'Ближний свет [L]' : 'Фары выключены [L]';
      this.physics.setAlert(this.state, label, 'info', 1.35, true);
    }
    this.hudAccum = 1;
  }

  private setSalonLight(patch: { auto?: boolean; level?: number; warm?: boolean }): void {
    if (!this.state) return;
    if (patch.auto !== undefined) this.state.salonLightAuto = patch.auto;
    if (patch.level !== undefined) this.state.salonLightLevel = THREE.MathUtils.clamp(patch.level, 0, 1);
    if (patch.warm !== undefined) this.state.salonLightWarm = patch.warm;
    this.hudAccum = 1;
  }

  private toggleSalonLight(): void {
    if (!this.state) return;
    let label: string;
    if (this.state.salonLightAuto) {
      this.state.salonLightAuto = false;
      this.state.salonLightLevel = 1.0;
      label = 'Свет в салоне: Яркий (100%) [J]';
    } else if (this.state.salonLightLevel > 0.65) {
      this.state.salonLightLevel = 0.45;
      label = 'Свет в салоне: Тусклый (45%) [J]';
    } else if (this.state.salonLightLevel > 0.05) {
      this.state.salonLightLevel = 0.0;
      label = 'Свет в салоне: Выключен [J]';
    } else {
      this.state.salonLightAuto = true;
      label = 'Свет в салоне: Авто [J]';
    }
    this.audio.playNotchClick(this.state.salonLightAuto || this.state.salonLightLevel > 0);
    if (this.physics) this.physics.setAlert(this.state, label, 'info', 1.4, true);
    this.hudAccum = 1;
  }

  private getSalonViewpoints(tramId: TramId): { carIdx: number; x: number; y: number; z: number; yaw: number; pitch: number; label: string }[] {
    if (tramId === 'ts02') {
      return [
        { carIdx: 0, x: 0.0, y: 2.34, z: 1.55, yaw: Math.PI, pitch: -0.05, label: 'вид через гармошку' },
        { carIdx: 1, x: 0.0, y: 2.34, z: 1.35, yaw: 0, pitch: -0.04, label: '2-я секция → гармошка' },
        { carIdx: 0, x: -0.1, y: 2.32, z: 1.4, yaw: 0, pitch: -0.03, label: '1-я секция → вперёд' },
      ];
    }
    if (tramId === 'tk01_sme') {
      return [
        { carIdx: 0, x: 0.0, y: 2.34, z: 2.4, yaw: 0, pitch: -0.03, label: '1-й вагон' },
        { carIdx: 1, x: 0.0, y: 2.34, z: 2.1, yaw: 0, pitch: -0.03, label: '2-й вагон (прицеп)' },
        { carIdx: 0, x: 0.05, y: 2.34, z: -2.0, yaw: Math.PI, pitch: -0.04, label: '1-й вагон → назад' },
      ];
    }
    if (tramId === 'tk04') {
      return [
        { carIdx: 0, x: 0.06, y: 2.34, z: 3.4, yaw: 0, pitch: -0.02, label: 'хвост салона → вперёд' },
        { carIdx: 0, x: 0.08, y: 2.34, z: -3.2, yaw: Math.PI, pitch: -0.03, label: 'начало салона → назад' },
        { carIdx: 0, x: -0.78, y: 2.02, z: 0.4, yaw: 0.30, pitch: -0.01, label: 'у окна (2+1)' },
      ];
    }
    if (tramId === 'stk002' || tramId === 'stk002_dirty') {
      return [
        { carIdx: 0, x: 0.0, y: 2.02, z: 3.6, yaw: 0, pitch: -0.02, label: 'центр салона → вперёд' },
        { carIdx: 0, x: 0.04, y: 2.02, z: -3.2, yaw: Math.PI, pitch: -0.03, label: 'начало салона → назад' },
        { carIdx: 0, x: -0.68, y: 1.72, z: 0.5, yaw: 0.28, pitch: -0.01, label: 'у окна' },
      ];
    }
    if (tramId === 'sv04') {
      return [{ carIdx: 0, x: 0.0, y: 2.32, z: -2.4, yaw: 0, pitch: -0.04, label: 'служебная кабина' }];
    }
    return [
      { carIdx: 0, x: 0.0, y: 2.34, z: 2.6, yaw: 0, pitch: -0.03, label: 'хвост салона → вперёд' },
      { carIdx: 0, x: 0.04, y: 2.34, z: -1.8, yaw: Math.PI, pitch: -0.04, label: 'перед салона → назад' },
      { carIdx: 0, x: -0.58, y: 2.02, z: 0.6, yaw: 0.35, pitch: -0.02, label: 'место у окна' },
    ];
  }

  /** Find the nearest upcoming diverging switch ahead along the current route's shared edges */
  private findUpcomingSwitch(): {
    sw: NetworkSwitch;
    distM: number;
    locked: boolean;
    defaultIdx: number;
    portS: number;
  } | null {
    if (!this.state || !this.mainTrack || !this.network || this.activeTurnout || this.mainTrack.isOpen) {
      return null;
    }
    const bundle = this.routeBundles.get(this.selectedRoute);
    if (!bundle) return null;
    const spec = TRAM_SPECS[this.selectedTram];
    const spans = bundle.edgeSpans;
    const foundSpan = this.network.findSpanAt(this.selectedRoute, this.state.headS);
    if (!foundSpan) return null;

    let best: {
      sw: NetworkSwitch;
      distM: number;
      locked: boolean;
      defaultIdx: number;
      portS: number;
    } | null = null;

    // Also inspect the port immediately behind/under us in case the tram is currently straddling its blades
    for (let step = -1; step < spans.length; step++) {
      const idx = (foundSpan.index + step + spans.length) % spans.length;
      const sp = spans[idx];
      const nextSp = spans[(idx + 1) % spans.length];
      const edge = this.network.edges.get(sp.edgeId);
      if (!edge) continue;
      const sw = this.network.switchByPort.get(edge.toPort);
      if (!sw) continue;
      const portS = sp.endS % bundle.mainTrack.totalLength;
      const signed = bundle.mainTrack.signedDist(this.state.headS, portS);
      const locked = signed <= 3.0 && signed >= -spec.lengthM - 1.5;
      if (step === -1 && !locked) continue;
      const distM = locked ? Math.max(0, signed) : bundle.mainTrack.forwardDist(this.state.headS, portS);
      if (distM > 280) continue;
      const defaultIdx = Math.max(
        0,
        sw.branches.findIndex((b) => b.edgeId === nextSp.edgeId)
      );
      if (!best || distM < best.distM) {
        best = { sw, distM, locked, defaultIdx, portS };
      }
      if (step >= 3 && best) break;
    }
    return best;
  }

  private getIncomingMergeOptions(portId: string): { edge: NetworkEdge; routeId: RouteId; endS: number }[] {
    if (!this.network) return [];
    const out: { edge: NetworkEdge; routeId: RouteId; endS: number }[] = [];
    const seen = new Set<string>();
    for (const rid of ROUTE_ORDER) {
      const b = this.routeBundles.get(rid);
      if (!b) continue;
      for (const sp of b.edgeSpans) {
        if (seen.has(sp.edgeId)) continue;
        const e = this.network.edges.get(sp.edgeId);
        if (e && e.toPort === portId) {
          seen.add(sp.edgeId);
          out.push({ edge: e, routeId: rid, endS: sp.endS % b.mainTrack.totalLength });
        }
      }
    }
    return out;
  }

  private toggleNearestSwitch(): void {
    if (!this.state || !this.physics || !this.network) return;
    this.audio.unlock();
    if (this.state.freeRoam) {
      this.physics.setAlert(this.state, 'В свободном ходе стрелки не нужны — рулите A/D', 'info', 1.6, true);
      return;
    }
    const spec = TRAM_SPECS[this.selectedTram];
    if (spec.isService && (this.state.reverser === -1 || this.state.speedMs < -0.15) && !this.activeTurnout && !this.mainTrack?.isOpen) {
      const bundle = this.routeBundles.get(this.selectedRoute);
      const foundSpan = bundle ? this.network.findSpanAt(this.selectedRoute, this.state.headS) : null;
      if (bundle && foundSpan) {
        const curEdge = this.network.edges.get(foundSpan.span.edgeId);
        if (curEdge) {
          const opts = this.getIncomingMergeOptions(curEdge.fromPort);
          if (opts.length > 1) {
            const next = ((this.reverseMergeChoice.get(curEdge.fromPort) ?? 0) + 1) % opts.length;
            this.reverseMergeChoice.set(curEdge.fromPort, next);
            const pick = opts[next];
            this.audio.playNotchClick(true);
            this.physics.setAlert(
              this.state,
              'Задняя стрелка ← ' + pick.edge.label + ' (№' + ROUTE_SPECS[pick.routeId].number + ')',
              'info',
              2.2,
              true
            );
            return;
          }
        }
      }
    }
    if (this.activeTurnout) {
      this.physics.setAlert(this.state, 'Вагон уже проходит стрелку — перевести нельзя', 'warn', 1.8, true);
      return;
    }
    const found = this.findUpcomingSwitch();
    if (!found) {
      this.physics.setAlert(this.state, 'Впереди нет ближайших стрелок', 'info', 1.4, true);
      return;
    }
    if (found.locked) {
      this.physics.setAlert(this.state, 'Стрелка заблокирована — освободите остряки', 'warn', 1.8, true);
      return;
    }
    const sw = found.sw;
    sw.selectedIndex = (sw.selectedIndex + 1) % sw.branches.length;
    sw.manualOverride = sw.selectedIndex !== found.defaultIdx;
    const br = sw.branches[sw.selectedIndex];
    const isDivert = sw.selectedIndex !== found.defaultIdx;
    this.audio.playSwitchClunk(br.turnSide !== 0);
    const arrow = br.turnSide === 0 ? '↑ прямо' : br.turnSide < 0 ? '↰ налево' : '↱ направо';
    const nums = br.routes.map((r) => ROUTE_SPECS[r].number).join(', ');
    const msg = isDivert
      ? `Стрелка: ${arrow} → ${br.label} (№${nums})`
      : `Стрелка: ${arrow} · по маршруту №${ROUTE_SPECS[this.selectedRoute].number}`;
    this.physics.setAlert(this.state, msg, isDivert ? 'good' : 'info', 2.4, true);
    this.hudAccum = 1;
  }

  /** Handles buffer-stop clamp, yard frog clack & seamless merge from the drivable depot onto the active route */
  private updateDepotNavigation(prevHeadS: number, dt: number): boolean {
    if (!this.activeDepot || !this.state || !this.physics) return false;
    const { exit, bundle, mergeMainS } = this.activeDepot;
    const spec = TRAM_SPECS[this.selectedTram];
    this.bufferAlertCooldown = Math.max(0, this.bufferAlertCooldown - dt);

    // Physical rear buffer-stop clamp so player can never back through the depot rear wall
    const minHeadS = spec.lengthM + 2.6;
    if (this.state.headS < minHeadS) {
      this.state.headS = minHeadS;
      exit.track.sample(minHeadS, this.state.headSample);
      if (this.state.speedMs < 0) {
        this.state.speedMs = 0;
        this.state.notch = Math.max(0, this.state.notch);
        if (this.bufferAlertCooldown <= 0) {
          this.physics.setAlert(this.state, 'Тупиковый упор депо!', 'warn', 2.0, true);
          this.bufferAlertCooldown = 2.5;
        }
      }
    }

    // Crisp wheel clack over the courtyard Y-turnout frog
    if (!this.activeDepot.passedFork && prevHeadS < exit.forkS && this.state.headS >= exit.forkS) {
      this.activeDepot.passedFork = true;
      this.audio.playJointClack(0.75, Math.abs(this.state.speedMs), true);
    }

    this.state.inDepot = true;
    this.state.depotName = exit.depotName;
    this.state.activeConnectorId = exit.id;
    this.state.upcomingSwitch = null;
    this.state.distToNextStop = Math.max(0, exit.track.totalLength - this.state.headS);

    // Hand off seamlessly to bundle.mainTrack once all bogies have cleared the merge frog!
    const clearMargin = spec.lengthM + 1.4;
    if (this.state.headS >= exit.track.totalLength + clearMargin) {
      const overshoot = this.state.headS - exit.track.totalLength;
      const newHeadS = bundle.mainTrack.wrapS(mergeMainS + overshoot);
      this.releaseActiveDepot();
      this.mainTrack = bundle.mainTrack;
      this.state.inDepot = false;
      this.state.depotName = undefined;
      this.state.activeConnectorId = null;
      this.physics.setActiveTrack(bundle.mainTrack, spec, newHeadS, bundle.spec, this.state);
      this.audio.playJointClack(0.9, Math.abs(this.state.speedMs), true);
      this.physics.setAlert(
        this.state,
        `Вы выехали на маршрут №${bundle.spec.number} · ${bundle.spec.shortName}!`,
        'good',
        3.6,
        true
      );
      this.hudAccum = 1;
    }
    return true;
  }

  /** Handles crossing 2/3-way physical junction switches seamlessly across shared corridors */
  private updateSwitchNavigation(prevHeadS: number): void {
    if (!this.state || !this.physics || !this.mainTrack || !this.network) return;
    const spec = TRAM_SPECS[this.selectedTram];

    if (this.activeTurnout) {
      const at = this.activeTurnout;
      const edge = at.edge;
      const destRoute = at.branch.primaryRoute;
      const destBundle = this.routeBundles.get(destRoute);
      this.state.activeConnectorId = edge.id;
      this.state.upcomingSwitch = null;
      const clearMargin = spec.lengthM + 1.4;

      // If destination route traverses this exact shared edge directly, hand off as soon as all bogies
      // clear fromPort (so long edges like 1.9 km cor_forest immediately show route12 stops & HUD!).
      const directSpan = destBundle?.edgeSpans.find((x) => x.edgeId === edge.id);
      if (destBundle && directSpan && this.state.headS >= clearMargin && this.state.headS <= edge.spline.totalLength - 0.5) {
        const newHeadS = destBundle.mainTrack.wrapS(directSpan.startS + this.state.headS);
        edge.spline.bridgeFrom = undefined;
        edge.spline.bridgeTo = undefined;
        at.sw.manualOverride = false;
        this.activeTurnout = null;
        this.selectedRoute = destRoute;
        this.selectedStartPoint = this.resolveStartPointId(destRoute, this.selectedStartPoint);
        this.network.alignSwitchesForRoute(destRoute, false);
        this.mainTrack = destBundle.mainTrack;
        this.state.activeConnectorId = null;
        this.physics.setActiveTrack(destBundle.mainTrack, spec, newHeadS, destBundle.spec, this.state);
        this.ui.setMinimapActiveRoute(destBundle.spec);
        this.syncMenuUI();
        this.physics.setAlert(
          this.state,
          `Переход на маршрут №${destBundle.spec.number} · ${destBundle.spec.shortName}`,
          'good',
          3.0,
          true
        );
        this.hudAccum = 1;
        return;
      }

      // Auxiliary cross-junction turnout (50–68 m): hold until rear bogie clears toPort into destination corridor!
      if (destBundle && this.state.headS >= edge.spline.totalLength + clearMargin) {
        const overshoot = this.state.headS - edge.spline.totalLength;
        const newHeadS = destBundle.mainTrack.wrapS(at.branch.primaryToS + overshoot);
        edge.spline.bridgeFrom = undefined;
        edge.spline.bridgeTo = undefined;
        at.sw.manualOverride = false;
        this.activeTurnout = null;
        this.selectedRoute = destRoute;
        this.selectedStartPoint = this.resolveStartPointId(destRoute, this.selectedStartPoint);
        this.network.alignSwitchesForRoute(destRoute, false);
        this.mainTrack = destBundle.mainTrack;
        this.state.activeConnectorId = null;
        this.physics.setActiveTrack(destBundle.mainTrack, spec, newHeadS, destBundle.spec, this.state);
        this.ui.setMinimapActiveRoute(destBundle.spec);
        this.syncMenuUI();
        this.physics.setAlert(
          this.state,
          `Выход на маршрут №${destBundle.spec.number} · ${destBundle.spec.shortName}`,
          'good',
          3.0,
          true
        );
        this.hudAccum = 1;
      } else if (this.state.headS < -clearMargin) {
        // Reversed cleanly back off the turnout onto the origin route
        const origBundle = this.routeBundles.get(at.fromRoute);
        if (origBundle) {
          const newHeadS = origBundle.mainTrack.wrapS(at.fromS + this.state.headS);
          edge.spline.bridgeFrom = undefined;
          edge.spline.bridgeTo = undefined;
          this.activeTurnout = null;
          this.mainTrack = origBundle.mainTrack;
          this.state.activeConnectorId = null;
          this.physics.setActiveTrack(origBundle.mainTrack, spec, newHeadS, origBundle.spec, this.state);
          this.hudAccum = 1;
        }
      }
      return;
    }

    // Check if headS just crossed a junction switch moving forward on the current route
    if (this.state.speedMs > 0 && !this.mainTrack.isOpen) {
      const bundle = this.routeBundles.get(this.selectedRoute);
      if (bundle) {
        const spans = bundle.edgeSpans;
        for (let i = 0; i < spans.length; i++) {
          const sp = spans[i];
          const nextSp = spans[(i + 1) % spans.length];
          const curEdge = this.network.edges.get(sp.edgeId);
          if (!curEdge) continue;
          const sw = this.network.switchByPort.get(curEdge.toPort);
          if (!sw) continue;
          const portS = sp.endS % bundle.mainTrack.totalLength;
          const prevRel = bundle.mainTrack.signedDist(portS, prevHeadS);
          const currRel = bundle.mainTrack.signedDist(portS, this.state.headS);
          if (prevRel <= 0 && currRel > 0 && currRel - prevRel < 24) {
            const branch = sw.branches[sw.selectedIndex] ?? sw.branches[0];
            if (branch.edgeId === nextSp.edgeId) {
              // Continuing along current route — clear manual flag & give crisp frog clack!
              sw.manualOverride = false;
              this.audio.playJointClack(0.7, this.state.speedMs, true);
              break;
            }
            // Diverging onto another branch! Stitch bridgeFrom & bridgeTo for zero-pop bogie travel
            const turnEdge = this.network.edges.get(branch.edgeId);
            const destBundle = this.routeBundles.get(branch.primaryRoute);
            if (turnEdge && destBundle) {
              turnEdge.spline.bridgeFrom = { track: bundle.mainTrack, s: portS };
              turnEdge.spline.bridgeTo = { track: destBundle.mainTrack, s: branch.primaryToS };
              this.activeTurnout = {
                sw,
                branch,
                edge: turnEdge,
                fromRoute: this.selectedRoute,
                fromS: portS,
              };
              this.mainTrack = turnEdge.spline;
              this.state.activeConnectorId = turnEdge.id;
              this.state.upcomingSwitch = null;
              this.physics.setActiveTrack(turnEdge.spline, spec, currRel, undefined, this.state);
              const arrow = branch.turnSide === 0 ? '↑' : branch.turnSide < 0 ? '↰' : '↱';
              const isLayover = turnEdge.isLoop && turnEdge.routes.length === 0;
              this.physics.setAlert(
                this.state,
                isLayover
                  ? `Кольцо ${arrow} ${branch.label} — можно остановиться и постоять`
                  : `Стрелка ${arrow} ${branch.label} · на №${destBundle.spec.number}`,
                isLayover ? 'good' : 'info',
                isLayover ? 4.2 : 2.8,
                true
              );
              this.audio.playJointClack(0.95, this.state.speedMs, true);
              this.hudAccum = 1;
              return;
            }
          }
        }
      }
    }

    if (spec.isService && this.state.speedMs < 0 && !this.mainTrack.isOpen && !this.activeTurnout) {
      const bundle = this.routeBundles.get(this.selectedRoute);
      if (bundle) {
        for (const sp of bundle.edgeSpans) {
          const curEdge = this.network.edges.get(sp.edgeId);
          if (!curEdge) continue;
          const portS = sp.startS % bundle.mainTrack.totalLength;
          const prevRel = bundle.mainTrack.signedDist(portS, prevHeadS);
          const currRel = bundle.mainTrack.signedDist(portS, this.state.headS);
          if (prevRel >= 0 && currRel < 0 && prevRel - currRel < 24) {
            const opts = this.getIncomingMergeOptions(curEdge.fromPort);
            const chosenIdx = this.reverseMergeChoice.get(curEdge.fromPort);
            if (chosenIdx !== undefined && opts.length > 1) {
              const pick = opts[chosenIdx % opts.length];
              this.reverseMergeChoice.delete(curEdge.fromPort);
              if (pick.routeId !== this.selectedRoute) {
                const destBundle = this.routeBundles.get(pick.routeId);
                if (destBundle) {
                  const newHeadS = destBundle.mainTrack.wrapS(pick.endS + currRel);
                  this.selectedRoute = pick.routeId;
                  this.mainTrack = destBundle.mainTrack;
                  this.ui.setMinimapActiveRoute(destBundle.spec);
                  this.physics.setActiveTrack(destBundle.mainTrack, spec, newHeadS, destBundle.spec, this.state);
                  this.audio.playJointClack(0.9, this.state.speedMs, true);
                  this.physics.setAlert(
                    this.state,
                    'Задний ход ← ' + pick.edge.label + ' (№' + destBundle.spec.number + ')',
                    'info',
                    2.4,
                    true
                  );
                  this.hudAccum = 1;
                  return;
                }
              }
            }
          }
        }
      }
    }

    // Publish nearest upcoming multi-branch switch summary to HUD
    const found = this.findUpcomingSwitch();
    if (found) {
      const sw = found.sw;
      const sel = sw.branches[sw.selectedIndex] ?? sw.branches[0];
      const toSpec = ROUTE_SPECS[sel.primaryRoute];
      const isDivert = sw.selectedIndex !== found.defaultIdx;
      this.state.upcomingSwitch = {
        id: sw.id,
        label: sw.label,
        toRoute: sel.primaryRoute,
        toRouteNumber: toSpec.number,
        toRouteName: sel.label,
        distM: found.distM,
        diverging: isDivert,
        turnSide: sel.turnSide,
        locked: found.locked,
        branchIndex: sw.selectedIndex,
        branchCount: sw.branches.length,
        branches: sw.branches.map((b, bi) => ({
          edgeId: b.edgeId,
          label: b.label,
          turnSide: b.turnSide,
          routes: b.routes,
          routeNumbers: b.routes.map((r) => ROUTE_SPECS[r].number),
          selected: bi === sw.selectedIndex,
        })),
      };
    } else {
      this.state.upcomingSwitch = null;
    }
  }

  private toggleWipers(): void {
    if (!this.state) return;
    this.state.wipers = !this.state.wipers;
    this.audio.playNotchClick(this.state.wipers);
  }

  private togglePantograph(): void {
    if (!this.state || this.mode !== 'playing') return;
    this.audio.unlock();
    if (this.state.freeRoam) {
      this.state.alert = {
        text: 'В свободном ходе токоприёмник сложен (N — вернуться на рельсы)',
        kind: 'info',
        ttl: 2.6,
      };
      this.hudAccum = 1;
      return;
    }
    if (this.state.pantographDewired) {
      const kmh = Math.abs(this.state.speedMs) * 3.6;
      if (kmh > 24) {
        this.state.alert = {
          text: 'Слишком быстро для постановки штанги (снизьте до 24 км/ч)',
          kind: 'warn',
          ttl: 2.4,
        };
        this.hudAccum = 1;
        return;
      }
      this.state.pantographDewired = false;
      this.state.pantographDewireSide = 0;
      this.state.pantographTarget = true;
    } else {
      this.state.pantographTarget = !this.state.pantographTarget;
    }
    const up = this.state.pantographTarget;
    this.audio.playHydraulic(up);
    this.audio.playSwitchClunk(up);
    if (!up && this.state.notch > 0 && this.state.pantographContact && this.playerRig) {
      const tip = getTramCollectorTipWorld(this.playerRig);
      this.sparks.burst(tip, true, 22);
      this.audio.playSpark();
    }
    this.state.alert = {
      text: up ? 'Токоприёмник поднимается…' : 'Токоприёмник опускается — тяга отключена',
      kind: up ? 'info' : 'warn',
      ttl: 2.4,
    };
    this.hudAccum = 1;
  }

  private toggleTower(): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    const spec = TRAM_SPECS[this.selectedTram];
    if (this.physics.toggleTower(this.state, spec)) {
      this.audio.playHydraulic(this.state.towerTarget === 1);
      this.hudAccum = 1;
    }
  }

  private toggleGrinder(): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    const spec = TRAM_SPECS[this.selectedTram];
    if (this.physics.toggleGrinder(this.state, spec)) {
      this.audio.playNotchClick(this.state.grinderOn);
      this.hudAccum = 1;
    }
  }

  private toggleBeacons(): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    const spec = TRAM_SPECS[this.selectedTram];
    if (this.physics.toggleBeacons(this.state, spec)) {
      this.audio.playNotchClick(this.state.beaconsOn);
      this.hudAccum = 1;
    }
  }

  private toggleFloodlight(): void {
    if (!this.state || !this.physics) return;
    this.audio.unlock();
    const spec = TRAM_SPECS[this.selectedTram];
    if (this.physics.toggleFloodlight(this.state, spec)) {
      this.audio.playNotchClick(this.state.floodlightOn);
      this.hudAccum = 1;
    }
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private updateCamera(dt: number): void {
    const drag = this.input.consumeDrag();
    const spec = TRAM_SPECS[this.selectedTram];
    const activeRig = this.mode === 'menu' ? this.previewRig : this.playerRig;
    if (!activeRig) return;

    // ── Dedicated Free-Fly Camera (F / 0) with smooth damping, drag mouselook, Shift ×3 boost & floor clamp!
    if (this.mode === 'playing' && this.camMode === 'free') {
      if (this.input.isDragging) {
        this.freeCamYaw -= drag.dx * 0.0052;
        this.freeCamPitch = THREE.MathUtils.clamp(this.freeCamPitch - drag.dy * 0.0048, -1.48, 1.48);
      }
      const keys = this.input.keysDown;
      const shiftHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
      if (drag.wheel !== 0) {
        if (shiftHeld) {
          // Shift + wheel adjusts free-camera FOV (scroll up zooms in / narrower FOV)
          this.freeCamFov = THREE.MathUtils.clamp(this.freeCamFov + (drag.wheel < 0 ? -3 : 3), 18, 110);
          this.ui.setFreeCamFov(this.freeCamFov);
        } else {
          this.freeCamSpeed = THREE.MathUtils.clamp(this.freeCamSpeed * (drag.wheel < 0 ? 1.16 : 0.86), 8, 120);
          this.ui.setFreeCamSpeed(this.freeCamSpeed);
        }
      }
      // Keyboard FOV adjustment: - / [ zoom in (narrower), + / = / ] widen, Backspace resets to 62°
      const fovDir =
        (keys.has('Equal') || keys.has('NumpadAdd') || keys.has('BracketRight') ? 1 : 0) -
        (keys.has('Minus') || keys.has('NumpadSubtract') || keys.has('BracketLeft') ? 1 : 0);
      if (fovDir !== 0) {
        this.freeCamFov = THREE.MathUtils.clamp(this.freeCamFov + fovDir * dt * 42, 18, 110);
        this.ui.setFreeCamFov(this.freeCamFov);
      } else if (keys.has('Backspace') && Math.abs(this.freeCamFov - 62) > 0.1) {
        this.freeCamFov = 62;
        this.ui.setFreeCamFov(this.freeCamFov);
      }

      this._euler.set(this.freeCamPitch, this.freeCamYaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(this._euler);
      const moveFwd =
        (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const moveRight =
        (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const moveUp =
        (keys.has('KeyE') || keys.has('Space') ? 1 : 0) -
        (keys.has('KeyQ') || keys.has('ControlLeft') || keys.has('ControlRight') ? 1 : 0);
      const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3.0 : 1.0;

      const fwdVec = this._vA.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const rightVec = this._vB.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const wish = this._vC
        .set(0, 0, 0)
        .addScaledVector(fwdVec, moveFwd)
        .addScaledVector(rightVec, moveRight);
      wish.y += moveUp;
      if (wish.lengthSq() > 1e-4) wish.normalize().multiplyScalar(this.freeCamSpeed * boost);

      const damp = 1 - Math.exp(-dt * 8.5);
      this.freeCamVel.lerp(wish, damp);
      this.freeCamPos.addScaledVector(this.freeCamVel, dt);

      // Keep inside expanded Grand Karnapur + forest + highway/village world bounds & safely above ground
      this.freeCamPos.x = THREE.MathUtils.clamp(this.freeCamPos.x, -3050, 3220);
      this.freeCamPos.z = THREE.MathUtils.clamp(this.freeCamPos.z, -1950, 2050);
      const minY = Math.max(0.65, getForestElevation(this.freeCamPos.x, this.freeCamPos.z) + 0.65);
      this.freeCamPos.y = THREE.MathUtils.clamp(this.freeCamPos.y, minY, 340);
      this.camera.position.copy(this.freeCamPos);

      if (Math.abs(this.camera.fov - this.freeCamFov) > 0.08) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.freeCamFov, Math.min(1, dt * 11));
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    const headCar = activeRig.cars[0];
    const center = getTramCenterWorld(activeRig, this._vA);

    if (this.mode === 'menu' && this.camMode === 'chase') {
      let sway = 0;
      if (this.input.isDragging) {
        this.menuYaw -= drag.dx * 0.0065;
        this.menuPitch = THREE.MathUtils.clamp(this.menuPitch + drag.dy * 0.005, 0.03, 0.78);
      } else {
        // Gentle breathing sway keeping both tram & red-brick depot hall framed
        sway = Math.sin(this.simTime * 0.26) * 0.14;
      }
      if (drag.wheel !== 0) {
        this.menuDist = THREE.MathUtils.clamp(this.menuDist + drag.wheel * 0.01, 7.5, 32);
      }
      const dist = this.menuDist;
      // Preview track always heads straight along -Z (baseAng = PI)
      const baseAng = Math.PI;
      const ang = baseAng + this.menuYaw + sway;
      const desiredPos = this._vB.set(
        center.x - Math.sin(ang) * dist * Math.cos(this.menuPitch),
        center.y + 0.55 + dist * Math.sin(this.menuPitch),
        center.z - Math.cos(ang) * dist * Math.cos(this.menuPitch)
      );
      // Shift look target slightly to camera-LEFT so the tram centers cleanly in the right 65% of screen!
      const toTram = this._vD.subVectors(center, desiredPos).normalize();
      const camRight = this._vE.crossVectors(toTram, this._worldUp).normalize();
      const panelFrac = window.innerWidth > 900 ? 0.2 : 0.0;
      const desiredLook = this._vC
        .copy(center)
        .addScaledVector(camRight, -dist * panelFrac);
      desiredLook.y += 0.35;

      if (!this.camInitialized) {
        this.smoothCamPos.copy(desiredPos);
        this.smoothCamLook.copy(desiredLook);
        this.camInitialized = true;
      } else {
        const k = Math.min(1, dt * 5.5);
        this.smoothCamPos.lerp(desiredPos, k);
        this.smoothCamLook.lerp(desiredLook, k);
      }
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 48, Math.min(1, dt * 4));
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamLook);
      return;
    }

    if (this.camMode === 'cab') {
      if (this.input.isDragging) {
        // Wide yaw lets you look back into the 3D salon & watch passengers!
        this.cabYaw = THREE.MathUtils.clamp(this.cabYaw - drag.dx * 0.0045, -2.85, 2.85);
        this.cabPitch = THREE.MathUtils.clamp(this.cabPitch - drag.dy * 0.004, -0.42, 0.38);
      }
      getTramCabEye(activeRig, this._vB, this._qA);
      // Authentic aged-rail cab shake
      const j = this.mode === 'playing' && this.state ? this.state.joltIntensity : 0;
      this._vB.x += Math.sin(this.simTime * 27) * 0.012 * j;
      this._vB.y += Math.cos(this.simTime * 31) * 0.016 * j;
      this.camera.position.copy(this._vB);

      this._euler.set(this.cabPitch, this.cabYaw, Math.sin(this.simTime * 19) * 0.006 * j);
      this._qB.setFromEuler(this._euler);
      this.camera.quaternion.copy(this._qA).multiply(this._qB);
      if (Math.abs(this.camera.fov - 64) > 0.2) {
        this.camera.fov = 64;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    if (this.camMode === 'tower') {
      if (this.input.isDragging) {
        this.towerYaw = THREE.MathUtils.clamp(this.towerYaw - drag.dx * 0.005, -2.6, 2.6);
        this.towerPitch = THREE.MathUtils.clamp(this.towerPitch - drag.dy * 0.0045, -0.75, 0.85);
      }
      getTramTowerEye(activeRig, this._vB, this._qA);
      this.camera.position.copy(this._vB);
      this._euler.set(this.towerPitch, this.towerYaw, 0);
      this._qB.setFromEuler(this._euler);
      this.camera.quaternion.copy(this._qA).multiply(this._qB);
      if (Math.abs(this.camera.fov - 62) > 0.2) {
        this.camera.fov = 62;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    if (this.camMode === 'chase') {
      // Stationary street-level tracking (fly-by) camera placed ahead of the tram, smoothly panning as it passes!
      if (!this.state || !this.mainTrack) return;
      if (drag.wheel !== 0) {
        this.spotZoomOffset = THREE.MathUtils.clamp(this.spotZoomOffset + drag.wheel * 0.018, -16, 22);
      }
      const curDepotId = this.activeDepot ? this.activeDepot.exit.id : null;
      const fwd = this.state.headSample.forward;
      const right = this.state.headSample.right;
      const isAlley = this.state.headSample.zone === 'alley';
      const absSpd = Math.abs(this.state.speedMs);
      const travelSign = this.state.speedMs < -0.5 ? -1 : 1;

      const needRespawn = (): boolean => {
        if (!this.spotActive || !this.camInitialized) return true;
        if (this.spotTrackRef !== this.mainTrack || this.spotDepotId !== curDepotId) return true;
        const dx = center.x - this.spotPos.x;
        const dz = center.z - this.spotPos.z;
        const dist = Math.hypot(dx, dz);
        const along = dx * this.spotDir.x + dz * this.spotDir.z;
        const retireAhead = isAlley ? 18 : THREE.MathUtils.clamp(24 + absSpd * 1.15, 24, 42);
        const maxDist = isAlley ? 44 : 88;
        if (along > retireAhead) return true;
        if (dist > maxDist) return true;
        return false;
      };

      if (needRespawn()) {
        if (this.spotActive) this.spotSide *= -1;
        this.spotTrackRef = this.mainTrack;
        this.spotDepotId = curDepotId;
        this.spotDir.copy(fwd).multiplyScalar(travelSign).setY(0).normalize();

        if (this.state.freeRoam) {
          const ahead = THREE.MathUtils.clamp(24 + absSpd * 1.25, 24, 44);
          this.spotPos.set(
            center.x + fwd.x * travelSign * ahead + right.x * this.spotSide * 6.0,
            this.state.headSample.basePos.y + 1.9,
            center.z + fwd.z * travelSign * ahead + right.z * this.spotSide * 6.0
          );
        } else if (this.activeDepot && this.state.headS < this.activeDepot.exit.gateS + 2) {
          // Framed right outside the depot apron looking back toward the opening hall doors!
          const gateS = Math.min(this.mainTrack.totalLength - 4, this.activeDepot.exit.gateS + 14);
          const gs = this.mainTrack.sample(gateS);
          this.spotPos.set(
            gs.basePos.x + gs.right.x * this.spotSide * 5.2,
            gs.basePos.y + 1.85,
            gs.basePos.z + gs.right.z * this.spotSide * 5.2
          );
          this.spotDir.copy(gs.forward).setY(0).normalize();
        } else {
          const ahead = isAlley
            ? THREE.MathUtils.clamp(14 + absSpd * 1.1, 14, 21)
            : THREE.MathUtils.clamp(26 + absSpd * 1.45, 26, 48);
          const rawS = this.state.headS + travelSign * ahead;
          const targetS = this.mainTrack.isOpen
            ? THREE.MathUtils.clamp(rawS, 4, Math.max(4, this.mainTrack.totalLength - 4))
            : rawS;
          const ts = this.mainTrack.sample(targetS);
          const zt = ts.zone;
          const sf = ts.surface;
          let lat = 6.2;
          let eyeH = 1.95;
          if (zt === 'alley') {
            lat = 2.2;
            eyeH = 1.55;
          } else if (sf === 'bridge' || sf === 'viaduct' || sf === 'canal_bridge') {
            lat = 5.3;
            eyeH = 2.05;
          } else if (zt === 'forest') {
            lat = 4.6;
            eyeH = 1.85;
          } else if (zt === 'village') {
            lat = 5.1;
            eyeH = 1.8;
          }
          this.spotPos.set(
            ts.basePos.x + ts.right.x * this.spotSide * lat,
            ts.basePos.y + eyeH,
            ts.basePos.z + ts.right.z * this.spotSide * lat
          );
          this.spotDir.copy(ts.forward).multiplyScalar(travelSign).setY(0).normalize();
        }
        this.spotActive = true;
        this.smoothCamPos.copy(this.spotPos);
        this.smoothCamLook.copy(center).setY(center.y + 1.15);
        this.camInitialized = true;
      }

      const desiredLook = this._vC.copy(center).addScaledVector(fwd, spec.lengthM * 0.14 * travelSign);
      desiredLook.y += 1.05;
      const distToTram = this.spotPos.distanceTo(desiredLook);
      // Smooth camera-operator pan: slightly crisper when tram sweeps right past the lens!
      const panRate = distToTram < 14 ? 7.2 : 4.4;
      const panK = 1 - Math.exp(-Math.max(0.001, dt) * panRate);
      this.smoothCamLook.lerp(desiredLook, panK);

      const targetFov = THREE.MathUtils.clamp(
        THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(distToTram, 7, 48), 7, 48, 56, 39) + this.spotZoomOffset,
        24,
        82
      );
      if (Math.abs(this.camera.fov - targetFov) > 0.08) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-dt * 3.6));
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.copy(this.spotPos);
      this.camera.lookAt(this.smoothCamLook);
    } else if (this.camMode === 'orbit') {
      if (Math.abs(this.camera.fov - 56) > 0.2) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 56, Math.min(1, dt * 6));
        this.camera.updateProjectionMatrix();
      }
      if (!this.state) return;
      if (this.input.isDragging) {
        this.orbitYaw -= drag.dx * 0.006;
        this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + drag.dy * 0.005, 0.04, 1.25);
      }
      if (drag.wheel !== 0) {
        this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + drag.wheel * 0.012, 6, 40);
      }
      const desiredPos = this._vB.set(
        center.x + Math.sin(this.orbitYaw) * this.orbitDist * Math.cos(this.orbitPitch),
        center.y + this.orbitDist * Math.sin(this.orbitPitch),
        center.z + Math.cos(this.orbitYaw) * this.orbitDist * Math.cos(this.orbitPitch)
      );
      if (!this.camInitialized) {
        this.smoothCamPos.copy(desiredPos);
        this.smoothCamLook.copy(center);
        this.camInitialized = true;
      } else {
        const k = Math.min(1, dt * 8);
        this.smoothCamPos.lerp(desiredPos, k);
        this.smoothCamLook.lerp(center, k);
      }
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamLook);
    } else {
      // Interior passenger salon camera (360° mouselook, scroll zoom, press 4 again to move seat/section!)
      if (this.input.isDragging) {
        this.salonYaw -= drag.dx * 0.0048;
        this.salonPitch = THREE.MathUtils.clamp(this.salonPitch - drag.dy * 0.0042, -0.62, 0.54);
      }
      if (drag.wheel !== 0) {
        this.salonFov = THREE.MathUtils.clamp(this.salonFov + (drag.wheel > 0 ? 3 : -3), 46, 90);
      }
      const spots = this.getSalonViewpoints(this.selectedTram);
      const sp = spots[this.salonSeatIdx % spots.length];
      const car = activeRig.cars[Math.min(sp.carIdx, activeRig.cars.length - 1)] ?? headCar;
      const j = this.mode === 'playing' && this.state ? this.state.joltIntensity : 0;
      const eyeWorld = this._vB
        .set(
          sp.x + Math.sin(this.simTime * 21) * 0.009 * j,
          sp.y + Math.cos(this.simTime * 25) * 0.012 * j,
          sp.z
        )
        .applyQuaternion(car.group.quaternion)
        .add(car.group.position);
      this.camera.position.copy(eyeWorld);
      this._euler.set(this.salonPitch, this.salonYaw, Math.sin(this.simTime * 17) * 0.005 * j, 'YXZ');
      this._qB.setFromEuler(this._euler);
      this.camera.quaternion.copy(car.group.quaternion).multiply(this._qB);
      if (Math.abs(this.camera.fov - this.salonFov) > 0.15) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.salonFov, Math.min(1, dt * 8));
        this.camera.updateProjectionMatrix();
      }
    }
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    if (this.contextLost) return;
    try {
      this.tickFrame(now);
    } catch (err) {
      this.loopErrCount++;
      if (this.loopErrCount <= 5) {
        console.error('[tramsim] Frame error:', err);
      }
    }
  };

  private tickFrame(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.mode === 'menu') {
      this.simTime += dt;
      // Smoothly animate the tram's doors with full cascade, warning flash & latch thud in the depot showroom!
      const spec = TRAM_SPECS[this.selectedTram];
      if (this.previewDoorProgresses.length !== spec.doorCount) {
        this.previewDoorProgresses = Array.from({ length: spec.doorCount }, () =>
          this.previewDoorsOpen ? 1 : 0
        );
        this.previewDoorDelays = Array.from({ length: spec.doorCount }, () => 0);
        this.previewDoorClosing = Array.from({ length: spec.doorCount }, () => false);
      }
      if (this.previewDoorWarning > 0) {
        this.previewDoorWarning = Math.max(0, this.previewDoorWarning - dt);
      }
      const isStk = this.selectedTram === 'stk002' || this.selectedTram === 'stk002_dirty';
      const openSpd = isStk ? 0.72 : this.selectedTram === 'tk04' ? 0.7 : 0.62;
      const closeSpd = openSpd * 0.82;
      const target = this.previewDoorsOpen ? 1 : 0;
      let maxP = 0;
      let playedClose = false;
      let playedLatch = false;
      for (let i = 0; i < this.previewDoorProgresses.length; i++) {
        const cur = this.previewDoorProgresses[i];
        if (this.previewDoorDelays[i] > 0 && Math.abs(target - cur) > 0.001) {
          this.previewDoorDelays[i] = Math.max(0, this.previewDoorDelays[i] - dt);
          if (cur > maxP) maxP = cur;
          continue;
        }
        if (cur < target) {
          this.previewDoorClosing[i] = false;
          this.previewDoorProgresses[i] = Math.min(1, cur + dt * openSpd);
        } else if (cur > target) {
          if (cur >= 0.995 && !playedClose) {
            this.audio.playDoor(false);
            playedClose = true;
          }
          this.previewDoorClosing[i] = true;
          const nextP = Math.max(0, cur - dt * closeSpd);
          this.previewDoorProgresses[i] = nextP;
          if (nextP === 0) {
            this.previewDoorClosing[i] = false;
            if (!playedLatch) {
              this.audio.playDoorLatch();
              playedLatch = true;
            }
          }
        }
        if (this.previewDoorProgresses[i] > maxP) maxP = this.previewDoorProgresses[i];
      }
      this.previewDoorProgress = maxP;
      if (this.previewRig) {
        const prevHl: HeadlightMode = this.weather.darkness > 0.35 ? 2 : 1;
        updateTramPose(
          this.previewRig,
          this.previewWorld.track,
          this.previewWorld.spawnS,
          0,
          this.previewDoorProgresses,
          prevHl,
          0,
          0,
          0,
          0,
          dt,
          this.weather.darkness,
          this.fillServiceOpts(),
          0.28,
          this.weather.wetness,
          this.previewDoorClosing,
          this.previewDoorWarning
        );
      }
      this.audio.update(null, this.weather.current, true);
      this.updateCamera(dt);
      this.renderer.render(this.previewWorld.scene, this.camera);
      return;
    }

    if (this.mode !== 'paused' && this.state && this.physics && this.mainTrack) {
      this.simTime += dt;
      this.input.update(dt);

      const spec = TRAM_SPECS[this.selectedTram];
      const route = ROUTE_SPECS[this.selectedRoute];

      if (this.mode === 'playing' && this.state.freeRoam) {
        this.stepFreeDrive(dt);
      } else if (this.mode === 'playing') {
        const prevHeadS = this.state.headS;
        const sameAi =
          this.traffic && !this.activeTurnout && !this.activeDepot
            ? this.traffic.getSameTrackAiS(this.selectedRoute)
            : [];
        const events = this.physics.step(
          this.state,
          spec,
          route,
          this.weather.current,
          dt,
          this.simTime,
          sameAi
        );
        if (!this.updateDepotNavigation(prevHeadS, dt)) {
          this.updateSwitchNavigation(prevHeadS);
        }
        for (const ev of events) {
          if (ev.type === 'joint') {
            this.audio.playJointClack(ev.intensity, this.state.speedMs, false);
          } else if (ev.type === 'expansion') {
            this.audio.playJointClack(ev.intensity * 1.15, this.state.speedMs, true);
          } else if (ev.type === 'spark_roof' && this.playerRig) {
            const tip = getTramCollectorTipWorld(this.playerRig);
            this.sparks.burst(tip, true, 16);
            this.audio.playSpark();
          } else if (ev.type === 'spark_wheel' && this.playerRig) {
            const bp = this.playerRig.bogies[0].group.position.clone();
            bp.y += 0.14;
            this.sparks.burst(bp, false, 14);
          } else if (ev.type === 'boarding_done') {
            this.audio.playBell();
          } else if (ev.type === 'grinder_spark' && this.playerRig) {
            const pL = getTramServiceSparkPoint(this.playerRig, 'grinder_l', this._vA);
            this.sparks.burst(pL, false, 9);
            const pR = getTramServiceSparkPoint(this.playerRig, 'grinder_r', this._vA);
            this.sparks.burst(pR, false, 9);
          } else if (ev.type === 'panto_latch') {
            this.audio.playDoorLatch();
          } else if (ev.type === 'grinder_autolift') {
            this.audio.playNotchClick(false);
          } else if (ev.type === 'repair_spark' && this.playerRig && ev.faultType) {
            this.audio.playRepairTick(ev.faultType);
            if (ev.faultType === 'wire') {
              const pt = getTramServiceSparkPoint(this.playerRig, 'wire', this._vA);
              this.sparks.burst(pt, true, 16);
            } else if (ev.faultType === 'rail') {
              const pt = getTramServiceSparkPoint(this.playerRig, 'rail', this._vA);
              this.sparks.burst(pt, false, 18);
            }
          } else if (ev.type === 'repair_done') {
            this.audio.playBell();
          } else if (ev.type === 'door_close_start') {
            this.audio.playDoor(false);
          } else if (ev.type === 'door_latch') {
            this.audio.playDoorLatch();
          }
        }
      }

      // Pose player tram
      if (this.playerRig && this.state.freeRoam) {
        updateTramPoseFree(
          this.playerRig,
          this.freeX,
          this.freeY,
          this.freeZ,
          this.freeYaw,
          this.freePitch,
          this.freeRoll,
          this.freeSteer,
          this.mode === 'playing' ? this.freeSpeed : 0,
          this.state.doorProgresses,
          this.state.headlightMode,
          this.state.wiperPhase,
          this.state.notch,
          dt,
          this.weather.darkness,
          this.fillServiceOpts(),
          this.state.passengers / Math.max(1, spec.capacity),
          this.weather.wetness,
          this.state.doorClosing,
          this.state.doorWarningTimer
        );
      } else if (this.playerRig) {
        updateTramPose(
          this.playerRig,
          this.mainTrack,
          this.state.headS,
          this.mode === 'playing' ? this.state.speedMs : 0,
          this.state.doorProgresses,
          this.state.headlightMode,
          this.state.wiperPhase,
          this.state.notch,
          this.state.rollBounce,
          this.state.pitchBounce,
          dt,
          this.weather.darkness,
          this.fillServiceOpts(),
          this.state.passengers / Math.max(1, spec.capacity),
          this.weather.wetness,
          this.state.doorClosing,
          this.state.doorWarningTimer
        );
      }

      // Update СВ-04 emergency dispatch 3D markers & ambient wire fault arcs
      const offMain = Boolean(this.activeTurnout || this.activeDepot);
      const ambientSpark = this.incidentVisuals.update(
        this.mainTrack,
        spec.isService && !offMain ? this.state.activeIncident : null,
        spec.isService && !offMain ? this.state.upcomingIncident : null,
        this.simTime,
        this.state.headSample.pos,
        dt
      );
      if (ambientSpark) {
        this.sparks.burst(ambientSpark, true, 12);
      }

      // Update AI traffic across all routes & river barges (culled dynamically around camera!)
      this.traffic?.update(
        dt,
        this.selectedRoute,
        this.state.headS,
        this.weather.darkness,
        this.camera.position,
        this.state.freeRoam
          ? this._freeWorldPos
          : this.activeDepot
            ? this.state.headSample.pos
            : undefined
      );

      // Update camera BEFORE world chunk culling so flying in free camera streams chunks immediately!
      this.updateCamera(dt);

      // Update weather, sky, shadow frustum & rain (follows camera in free cam, tram while driving!)
      const focus = this.camMode === 'free' ? this.camera.position : this.state.headSample.pos;
      this.weather.update(dt, this.camera.position, focus, this.renderer);

      // Update dynamic shared world (chunk visibility, water ripple, window glow, signals, stops, crows)
      const tol = spec.lengthM > 16 ? 14.5 : 11.0;
      const inZone = Math.abs(this.state.distToNextStop) <= tol;
      this.world?.update(
        this.simTime,
        dt,
        this.weather.darkness,
        this.weather.wetness,
        this.selectedRoute,
        this.mode === 'playing' ? this.state.nextStopIndex : -1,
        this.state.distToNextStop,
        inZone,
        this.state.stopServed,
        this.camera.position,
        this.state.freeRoam ? this._freeWorldPos : this.state.headSample.pos,
        this.traffic?.getAllAiTramWorldXZ()
      );

      this.sparks.update(dt);
      this.audio.update(this.state, this.weather.current, false);

      // Update HUD at ~20 Hz (smooth and lean DOM updates)
      if (this.mode === 'playing') {
        this.hudAccum += dt;
        if (this.hudAccum >= 0.05) {
          this.hudAccum = 0;
          this.ui.updateHUD(
            this.state,
            spec,
            ROUTE_SPECS[this.selectedRoute],
            this.mainTrack,
            this.camMode,
            this.traffic ? this.traffic.getAllAiTramWorldXZ() : []
          );
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

new KarnapurTramSim();
