import type {
  CameraMode,
  LiveryPattern,
  PlayerSimState,
  RouteId,
  RouteSpec,
  ServiceFaultType,
  SurfaceType,
  TramId,
  TramLivery,
  TramSpec,
  WeatherId,
} from '../types';
import { CANAL_BRIDGE, FOREST_LAKE, HIGHWAY_CORRIDOR, MAIN_BRIDGE, ROUTE_ORDER, ROUTE_SPECS, VILLAGE_CENTER } from '../sim/routes';
import { TRAM_ORDER, TRAM_SPECS } from '../sim/trams';
import {
  BUILT_IN_LIVERIES,
  deleteCustomLivery,
  LIVERY_PATTERNS,
  loadSavedLiveries,
  makeRandomLivery,
  saveCustomLivery,
} from '../sim/livery';
import type { RouteTrackBundle, TramNetwork } from '../sim/network';
import { TrackSpline, TrackSwitchLink } from '../sim/track';
import { WEATHER_ORDER, WEATHER_PRESETS } from '../render/weather';

const ALL_CAMERAS: CameraMode[] = ['cab', 'chase', 'orbit', 'bogie', 'tower'];

const FAULT_BADGES: Record<ServiceFaultType, string> = {
  wire: 'КС⚡',
  rail: 'ПУТЬ',
  debris: 'ЗАВАЛ',
};

const SURFACE_LABELS: Record<SurfaceType, string> = {
  asphalt: 'Разбитый асфальт',
  cobble: 'Старая брусчатка',
  grass: 'Шпалы в траве',
  bridge: 'Мост Карна (сталь)',
  viaduct: 'Эстакада',
  canal_bridge: 'Мост через канал',
};

export interface UiCallbacks {
  onSelectTram: (id: TramId) => void;
  onSelectRoute: (id: RouteId) => void;
  onSelectStartPoint: (id: string) => void;
  onSelectWeather: (id: WeatherId) => void;
  onSelectStartCam: (cam: CameraMode) => void;
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onToMenu: () => void;
  onTogglePause: () => void;
  onCycleWeather: () => void;
  onToggleMute: () => void;
  onSetCamera: (idx: number) => void;
  onCycleCamera: () => void;
  onToggleFreeCam: () => void;
  onTogglePreviewDoors: () => void;
  onSetNotch: (n: number) => void;
  onToggleDoors: () => void;
  onToggleDoor: (doorIndex: number) => void;
  onBell: () => void;
  onToggleLights: () => void;
  onSetSalonLight: (patch: { auto?: boolean; level?: number; warm?: boolean }) => void;
  onToggleWipers: () => void;
  onTogglePantograph: () => void;
  onToggleReverser: () => void;
  onToggleTower: () => void;
  onToggleGrinder: () => void;
  onToggleBeacons: () => void;
  onToggleFloodlight: () => void;
  onToggleFreeDrive: () => void;
  onToggleHud: () => void;
  onToggleSwitch: () => void;
  onLiveryChange: (livery: TramLivery | null) => void;
  onToggleStkDirty: () => void;
}

export class SimUI {
  private menuOverlay = document.getElementById('menu-overlay')!;
  private tramListEl = document.getElementById('tram-list')!;
  private routeListEl = document.getElementById('route-list')!;
  private menuStartPointEl = document.getElementById('menu-start-point')!;
  private menuWeatherEl = document.getElementById('menu-weather')!;
  private menuDetailEl = document.getElementById('menu-detail')!;
  private menuCamPick = document.getElementById('menu-cam-pick')!;

  private hudEl = document.getElementById('hud')!;
  private canvasEl = document.getElementById('sim-canvas')!;
  private stopCard = document.getElementById('hud-stop-card')!;
  private serviceCard = document.getElementById('hud-service-card')!;
  private srvBadge = document.getElementById('hud-srv-badge')!;
  private srvTitle = document.getElementById('hud-srv-title')!;
  private srvLoc = document.getElementById('hud-srv-loc')!;
  private srvDist = document.getElementById('hud-srv-dist')!;
  private srvPrompt = document.getElementById('hud-srv-prompt')!;
  private srvBar = document.getElementById('hud-srv-bar')!;
  private srvFill = document.getElementById('hud-srv-fill')!;
  private srvNext = document.getElementById('hud-srv-next')!;
  private srvWear = document.getElementById('hud-srv-wear')!;

  private routeBadge = document.getElementById('hud-route-badge')!;
  private stopName = document.getElementById('hud-stop-name')!;
  private stopSub = document.getElementById('hud-stop-sub')!;
  private stopDist = document.getElementById('hud-stop-dist')!;
  private stopPrompt = document.getElementById('hud-stop-prompt')!;
  private boardBar = document.getElementById('hud-board-bar')!;
  private boardFill = document.getElementById('hud-board-fill')!;
  private surfaceEl = document.getElementById('hud-surface')!;
  private gradeEl = document.getElementById('hud-grade')!;
  private wearEl = document.getElementById('hud-wear')!;
  private signalWarn = document.getElementById('hud-signal-warn')!;
  private signalDist = document.getElementById('hud-signal-dist')!;
  private alertEl = document.getElementById('hud-alert')!;

  private btnWeather = document.getElementById('btn-weather')!;
  private btnMute = document.getElementById('btn-mute')!;
  private btnHideHud = document.getElementById('btn-hide-hud')!;
  private btnShowHud = document.getElementById('btn-show-hud')!;
  private hudHiddenToast = document.getElementById('hud-hidden-toast')!;
  private hudToastTimer: number | null = null;
  private btnHelp = document.getElementById('btn-help')!;
  private helpBox = document.getElementById('hud-help-box')!;
  private paxLabelEl = document.getElementById('hud-pax-label')!;
  private paxEl = document.getElementById('hud-pax')!;
  private repairsCell = document.getElementById('hud-repairs-cell')!;
  private repairsEl = document.getElementById('hud-repairs')!;
  private scoreEl = document.getElementById('hud-score')!;
  private comfortEl = document.getElementById('hud-comfort')!;

  private camStrip = document.getElementById('hud-cams')!;
  private camBtnTower = document.getElementById('cam-btn-tower')!;
  private camBtnFree = document.getElementById('cam-btn-free')!;
  private camBtnCycle = document.getElementById('cam-btn-cycle')!;
  private freeCamHint = document.getElementById('free-cam-hint')!;
  private freeCamSpeedEl = document.getElementById('free-cam-speed')!;
  private freeCamFovEl = document.getElementById('free-cam-fov')!;
  private btnPreviewDoors = document.getElementById('btn-preview-doors')!;
  private btnPreviewLivery = document.getElementById('btn-preview-livery')!;
  private btnPreviewDirty = document.getElementById('btn-preview-dirty')!;
  private liveryDrawer = document.getElementById('livery-drawer')!;
  private liveryTramSub = document.getElementById('livery-tram-sub')!;
  private livPrimary = document.getElementById('liv-primary') as HTMLInputElement;
  private livSecondary = document.getElementById('liv-secondary') as HTMLInputElement;
  private livStripe = document.getElementById('liv-stripe') as HTMLInputElement;
  private livRoof = document.getElementById('liv-roof') as HTMLInputElement;
  private livFleet = document.getElementById('liv-fleet') as HTMLInputElement;
  private livName = document.getElementById('liv-name') as HTMLInputElement;
  private liveryPatternsEl = document.getElementById('livery-patterns')!;
  private liveryPresetsEl = document.getElementById('livery-presets')!;
  private liverySavedWrap = document.getElementById('livery-saved-wrap')!;
  private liverySavedEl = document.getElementById('livery-saved')!;
  private liveryOpen = false;
  private draftLivery: TramLivery | null = null;
  private loadingOverlay = document.getElementById('loading-overlay')!;
  private loadingFill = document.getElementById('loading-fill')!;
  private loadingLabel = document.getElementById('loading-label')!;
  private loadingPct = document.getElementById('loading-pct')!;
  private doorPillsEl = document.getElementById('hud-door-pills')!;
  private renderedDoorCount = -1;
  private serviceStrip = document.getElementById('service-strip')!;
  private srvFreeBtn = document.getElementById('srv-free')!;
  private srvTowerBtn = document.getElementById('srv-tower')!;
  private srvGrinderBtn = document.getElementById('srv-grinder')!;
  private srvBeaconsBtn = document.getElementById('srv-beacons')!;
  private srvFloodBtn = document.getElementById('srv-flood')!;
  private sysDoors = document.getElementById('sys-doors')!;
  private sysBell = document.getElementById('sys-bell')!;
  private sysLights = document.getElementById('sys-lights')!;
  private sysSalon = document.getElementById('sys-salon')!;
  private salonPop = document.getElementById('salon-light-pop')!;
  private salonPopVal = document.getElementById('salon-pop-val')!;
  private salonSlider = document.getElementById('salon-brightness') as HTMLInputElement;
  private salonAutoBtn = document.getElementById('salon-auto')!;
  private salonOffBtn = document.getElementById('salon-off')!;
  private salonWarmBtn = document.getElementById('salon-tone-warm')!;
  private salonCoolBtn = document.getElementById('salon-tone-cool')!;
  private sysSwitch = document.getElementById('sys-switch')!;
  private switchCard = document.getElementById('hud-switch-card')!;
  private swArrow = document.getElementById('hud-sw-arrow')!;
  private swTitle = document.getElementById('hud-sw-title')!;
  private swSub = document.getElementById('hud-sw-sub')!;
  private swBranches = document.getElementById('hud-sw-branches')!;
  private swDist = document.getElementById('hud-sw-dist')!;
  private sysPanto = document.getElementById('sys-panto')!;
  private sysWipers = document.getElementById('sys-wipers')!;
  private sysRev = document.getElementById('sys-rev')!;

  private limitEl = document.getElementById('hud-limit')!;
  private speedEl = document.getElementById('hud-speed')!;
  private tramNameEl = document.getElementById('hud-tram-name')!;
  private lapsEl = document.getElementById('hud-laps')!;
  private notchBar = document.getElementById('hud-notches')!;

  private pauseOverlay = document.getElementById('pause-overlay')!;
  private pauseSummary = document.getElementById('pause-summary')!;
  private pauseWeatherRow = document.getElementById('pause-weather-row')!;

  private minimap = document.getElementById('minimap') as HTMLCanvasElement;
  private mapCtx = this.minimap.getContext('2d')!;
  private mapBounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, scale: 1, ox: 0, oz: 0 };
  private mapRoute: RouteSpec | null = null;
  private mapRoutesData: { id: RouteId; number: string; isSingle: boolean; pts: { x: number; z: number; bridge: boolean }[]; stops: { x: number; z: number }[]; labelX: number; labelZ: number }[] = [];
  private mapSwitches: TrackSwitchLink[] = [];
  private mapNetwork: TramNetwork | null = null;

  private selectedTram: TramId = 'stk002';
  private selectedRoute: RouteId = 'route4';
  private selectedWeather: WeatherId = 'day';
  private renderedStartPointRoute: RouteId | null = null;
  private helpVisible = false;

  constructor(private cb: UiCallbacks) {
    this.buildMenuLists();
    this.buildLiveryUI();
    this.wireButtons();
  }

  private buildMenuLists(): void {
    // Tram cards
    this.tramListEl.innerHTML = '';
    for (const id of TRAM_ORDER) {
      const t = TRAM_SPECS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'select-card';
      btn.dataset.tram = id;
      btn.innerHTML = `
        <div class="tram-swatch">
          <i style="flex:1;background:${t.swatchSecondary}"></i>
          <i style="height:5px;background:${t.swatchStripe}"></i>
          <i style="flex:1.4;background:${t.swatchPrimary}"></i>
        </div>
        <div class="card-body">
          <div class="card-top">
            <span class="card-title">${t.name}</span>
            <span class="card-meta">${t.maxSpeedKmh} км/ч</span>
          </div>
          <div class="card-sub">${t.subtitle}</div>
        </div>
      `;
      btn.addEventListener('click', () => this.cb.onSelectTram(id));
      this.tramListEl.appendChild(btn);
    }

    // Route cards
    this.routeListEl.innerHTML = '';
    for (const id of ROUTE_ORDER) {
      const r = ROUTE_SPECS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'select-card';
      btn.dataset.route = id;
      const isForest = Boolean(r.isSingleTrack);
      const isHighway = r.id === 'route31';
      const isAlley = r.id === 'route9';
      const tagsHtml = r.badges
        .map(
          (b, i) =>
            `<span class="tag ${i === 0 && isForest ? 'forest' : i === 0 && isHighway ? 'highway' : i === 0 && isAlley ? 'alley' : i === 0 && r.hasBridge ? 'accent' : ''}">${b}</span>`
        )
        .join('');
      btn.innerHTML = `
        <div class="route-num-pill ${isForest ? 'forest' : isHighway ? 'highway' : isAlley ? 'alley' : r.hasBridge ? 'bridge' : ''}">№${r.number}</div>
        <div class="card-body">
          <div class="card-top">
            <span class="card-title">${r.name}</span>
            <span class="card-meta">${r.difficulty}</span>
          </div>
          <div class="card-tags">${tagsHtml}</div>
        </div>
      `;
      btn.addEventListener('click', () => this.cb.onSelectRoute(id));
      this.routeListEl.appendChild(btn);
    }

    // Weather pills (menu & pause)
    for (const container of [this.menuWeatherEl, this.pauseWeatherRow]) {
      container.innerHTML = '';
      for (const wid of WEATHER_ORDER) {
        const w = WEATHER_PRESETS[wid];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-btn';
        btn.dataset.weather = wid;
        btn.textContent = w.shortLabel;
        btn.addEventListener('click', () => this.cb.onSelectWeather(wid));
        container.appendChild(btn);
      }
    }
  }

  private buildLiveryUI(): void {
    this.liveryPatternsEl.innerHTML = '';
    for (const p of LIVERY_PATTERNS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.dataset.pattern = p.id;
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        if (!this.draftLivery) return;
        this.draftLivery = { ...this.draftLivery, pattern: p.id as LiveryPattern, isCustom: true };
        this.syncLiveryControls();
        this.cb.onLiveryChange(this.draftLivery);
      });
      this.liveryPatternsEl.appendChild(btn);
    }

    this.liveryPresetsEl.innerHTML = '';
    for (const preset of BUILT_IN_LIVERIES) {
      const btn = this.makeLiveryPresetBtn(preset, () => {
        const fleet = this.draftLivery?.fleetNumber;
        this.draftLivery = { ...preset, fleetNumber: fleet };
        this.livName.value = preset.name;
        this.syncLiveryControls();
        this.cb.onLiveryChange(this.draftLivery);
      });
      this.liveryPresetsEl.appendChild(btn);
    }

    this.renderSavedLiveries();
  }

  private makeLiveryPresetBtn(liv: TramLivery, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'livery-preset-btn';
    btn.innerHTML = `
      <span class="liv-swatch">
        <i style="flex:1;background:${liv.secondary}"></i>
        <i style="height:4px;background:${liv.stripe}"></i>
        <i style="flex:1.2;background:${liv.primary}"></i>
      </span>
      <span></span>
    `;
    btn.querySelector('span:last-child')!.textContent = liv.name;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private renderSavedLiveries(): void {
    const list = loadSavedLiveries();
    this.liverySavedWrap.classList.toggle('hidden', list.length === 0);
    this.liverySavedEl.innerHTML = '';
    for (const liv of list) {
      const row = document.createElement('div');
      row.className = 'livery-saved-row';
      const applyBtn = this.makeLiveryPresetBtn(liv, () => {
        this.draftLivery = { ...liv };
        this.livName.value = liv.name;
        this.syncLiveryControls();
        this.cb.onLiveryChange(this.draftLivery);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'liv-del-btn';
      delBtn.title = 'Удалить окрас';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        deleteCustomLivery(liv.id);
        this.renderSavedLiveries();
      });
      row.appendChild(applyBtn);
      row.appendChild(delBtn);
      this.liverySavedEl.appendChild(row);
    }
  }

  private syncLiveryControls(): void {
    if (!this.draftLivery) return;
    this.livPrimary.value = this.draftLivery.primary;
    this.livSecondary.value = this.draftLivery.secondary;
    this.livStripe.value = this.draftLivery.stripe;
    this.livRoof.value = this.draftLivery.roof;
    if (document.activeElement !== this.livFleet) {
      this.livFleet.value = this.draftLivery.fleetNumber ?? '';
    }
    this.liveryPatternsEl.querySelectorAll<HTMLButtonElement>('button[data-pattern]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pattern === this.draftLivery!.pattern);
    });
  }

  public syncLiveryEditor(tramId: TramId, livery: TramLivery): void {
    const spec = TRAM_SPECS[tramId];
    this.draftLivery = { ...livery };
    this.liveryTramSub.textContent = spec.isDirty
      ? `${spec.shortName} · дорожная грязь поверх окраса`
      : spec.name;
    this.syncLiveryControls();
    const isStk = tramId === 'stk002' || tramId === 'stk002_dirty';
    this.btnPreviewDirty.classList.toggle('hidden', !isStk);
    if (isStk) {
      const dirty = tramId === 'stk002_dirty';
      this.btnPreviewDirty.textContent = dirty ? 'С грязью' : 'Чистый';
      this.btnPreviewDirty.classList.toggle('active', dirty);
    }
  }

  private setLiveryDrawerOpen(open: boolean): void {
    this.liveryOpen = open;
    this.liveryDrawer.classList.toggle('hidden', !open);
    this.btnPreviewLivery.classList.toggle('active', open);
  }

  private refocusCanvas(btn?: HTMLElement | null): void {
    btn?.blur();
    window.focus();
    this.canvasEl.focus({ preventScroll: true });
  }

  private wireButtons(): void {
    document.getElementById('btn-start')!.addEventListener('click', (e) => {
      this.cb.onStart();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    document.getElementById('btn-resume')!.addEventListener('click', (e) => {
      this.cb.onResume();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    document.getElementById('btn-restart')!.addEventListener('click', (e) => {
      this.cb.onRestart();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    document.getElementById('btn-to-menu')!.addEventListener('click', () => this.cb.onToMenu());
    document.getElementById('btn-pause')!.addEventListener('click', () => this.cb.onTogglePause());
    this.btnWeather.addEventListener('click', (e) => {
      this.cb.onCycleWeather();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.btnMute.addEventListener('click', (e) => {
      this.cb.onToggleMute();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.btnHideHud.addEventListener('click', (e) => {
      this.cb.onToggleHud();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.btnShowHud.addEventListener('click', (e) => {
      this.cb.onToggleHud();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.btnHelp.addEventListener('click', (e) => {
      this.toggleHelp();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });

    this.menuCamPick.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-cam]');
      if (!b) return;
      const cam = b.dataset.cam as CameraMode;
      this.menuCamPick.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      this.cb.onSelectStartCam(cam);
      b.blur();
    });

    // Delegated click handler so clicking <kbd>, text, or padding always switches camera immediately
    this.camStrip.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-cam]');
      if (!b) return;
      this.cb.onSetCamera(Number(b.dataset.cam));
      this.refocusCanvas(b);
    });

    this.notchBar.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-notch]');
      if (!b) return;
      this.cb.onSetNotch(Number(b.dataset.notch));
      this.refocusCanvas(b);
    });

    this.camBtnCycle.addEventListener('click', (e) => {
      this.cb.onCycleCamera();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });

    this.doorPillsEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-door]');
      if (!b) return;
      this.cb.onToggleDoor(Number(b.dataset.door));
      this.refocusCanvas(b);
    });

    this.sysDoors.addEventListener('click', (e) => {
      this.cb.onToggleDoors();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.sysBell.addEventListener('click', (e) => {
      this.cb.onBell();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.sysLights.addEventListener('click', (e) => {
      this.cb.onToggleLights();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.sysSalon.addEventListener('click', (e) => {
      e.stopPropagation();
      this.salonPop.classList.toggle('hidden');
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.salonPop.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => this.salonPop.classList.add('hidden'));
    this.salonSlider.addEventListener('input', () => {
      const pct = Number(this.salonSlider.value);
      this.cb.onSetSalonLight({ auto: false, level: Math.max(0, Math.min(1, pct / 100)) });
    });
    this.salonAutoBtn.addEventListener('click', () => this.cb.onSetSalonLight({ auto: true }));
    this.salonOffBtn.addEventListener('click', () => this.cb.onSetSalonLight({ auto: false, level: 0 }));
    this.salonWarmBtn.addEventListener('click', () => this.cb.onSetSalonLight({ warm: true }));
    this.salonCoolBtn.addEventListener('click', () => this.cb.onSetSalonLight({ warm: false }));
    const onSwClick = (e: Event) => {
      this.cb.onToggleSwitch();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    };
    this.sysSwitch.addEventListener('click', onSwClick);
    this.switchCard.addEventListener('click', onSwClick);
    this.sysPanto.addEventListener('click', (e) => {
      this.cb.onTogglePantograph();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.sysWipers.addEventListener('click', (e) => {
      this.cb.onToggleWipers();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.sysRev.addEventListener('click', (e) => {
      this.cb.onToggleReverser();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });

    // СВ-04 service equipment controls
    this.srvFreeBtn.addEventListener('click', (e) => {
      this.cb.onToggleFreeDrive();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.srvTowerBtn.addEventListener('click', (e) => {
      this.cb.onToggleTower();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.srvGrinderBtn.addEventListener('click', (e) => {
      this.cb.onToggleGrinder();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.srvBeaconsBtn.addEventListener('click', (e) => {
      this.cb.onToggleBeacons();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });
    this.srvFloodBtn.addEventListener('click', (e) => {
      this.cb.onToggleFloodlight();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });

    this.camBtnFree.addEventListener('click', (e) => {
      this.cb.onToggleFreeCam();
      this.refocusCanvas(e.currentTarget as HTMLElement);
    });

    this.btnPreviewDoors.addEventListener('click', () => {
      this.cb.onTogglePreviewDoors();
    });

    this.btnPreviewLivery.addEventListener('click', () => {
      this.setLiveryDrawerOpen(!this.liveryOpen);
    });

    this.btnPreviewDirty.addEventListener('click', () => {
      this.cb.onToggleStkDirty();
    });

    document.getElementById('btn-livery-close')!.addEventListener('click', () => {
      this.setLiveryDrawerOpen(false);
    });

    const onColorInput = () => {
      if (!this.draftLivery) return;
      this.draftLivery = {
        ...this.draftLivery,
        id: this.draftLivery.isCustom ? this.draftLivery.id : `custom_${Date.now()}`,
        primary: this.livPrimary.value,
        secondary: this.livSecondary.value,
        stripe: this.livStripe.value,
        roof: this.livRoof.value,
        isCustom: true,
      };
      this.cb.onLiveryChange(this.draftLivery);
    };
    this.livPrimary.addEventListener('input', onColorInput);
    this.livSecondary.addEventListener('input', onColorInput);
    this.livStripe.addEventListener('input', onColorInput);
    this.livRoof.addEventListener('input', onColorInput);

    this.livFleet.addEventListener('input', () => {
      if (!this.draftLivery) return;
      const val = this.livFleet.value.toUpperCase().replace(/[^0-9A-ZА-ЯЁ-]/g, '').slice(0, 6);
      if (val !== this.livFleet.value) this.livFleet.value = val;
      this.draftLivery = {
        ...this.draftLivery,
        fleetNumber: val || undefined,
        isCustom: true,
      };
      this.cb.onLiveryChange(this.draftLivery);
    });

    document.getElementById('btn-liv-save')!.addEventListener('click', () => {
      if (!this.draftLivery) return;
      const name = this.livName.value.trim() || `Окрас #${loadSavedLiveries().length + 1}`;
      const saved: TramLivery = {
        ...this.draftLivery,
        id: `saved_${Date.now().toString(36)}`,
        name,
        isCustom: true,
      };
      saveCustomLivery(saved);
      this.draftLivery = saved;
      this.livName.value = '';
      this.renderSavedLiveries();
    });

    document.getElementById('btn-liv-random')!.addEventListener('click', () => {
      const rnd = makeRandomLivery();
      this.draftLivery = { ...rnd, fleetNumber: this.draftLivery?.fleetNumber };
      this.livName.value = rnd.name;
      this.syncLiveryControls();
      this.cb.onLiveryChange(this.draftLivery);
    });

    document.getElementById('btn-liv-reset')!.addEventListener('click', () => {
      this.livName.value = '';
      this.cb.onLiveryChange(null);
    });
  }

  public setLoading(visible: boolean, progress = 0, label = ''): void {
    this.loadingOverlay.classList.toggle('hidden', !visible);
    const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
    this.loadingFill.style.width = `${pct}%`;
    this.loadingPct.textContent = `${pct}%`;
    if (label) this.loadingLabel.textContent = label;
  }

  public setPreviewDoorsOpen(open: boolean): void {
    this.btnPreviewDoors.classList.toggle('active', open);
    this.btnPreviewDoors.textContent = open ? 'Закрыть двери' : 'Открыть двери';
  }

  public setFreeCamSpeed(speedMs: number): void {
    this.freeCamSpeedEl.textContent = String(Math.round(speedMs));
  }

  public setFreeCamFov(fovDeg: number): void {
    this.freeCamFovEl.textContent = `${Math.round(fovDeg)}°`;
  }

  /** Immediately reflects active camera button in both HUD strip and menu toggle */
  public syncCamera(camMode: CameraMode, isService: boolean): void {
    this.camBtnTower.classList.toggle('hidden', !isService);
    const isFree = camMode === 'free';
    const camIdx = ALL_CAMERAS.indexOf(camMode);
    this.camStrip.querySelectorAll<HTMLButtonElement>('button[data-cam]').forEach((b) => {
      b.classList.toggle('active', !isFree && Number(b.dataset.cam) === camIdx);
    });
    this.camBtnFree.classList.toggle('active', isFree);
    this.freeCamHint.classList.toggle('hidden', !isFree);
    const menuPickVal = camMode === 'cab' ? 'cab' : 'chase';
    this.menuCamPick.querySelectorAll<HTMLButtonElement>('button[data-cam]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cam === menuPickVal);
    });
  }

  public syncMenuSelection(
    tramId: TramId,
    routeId: RouteId,
    weatherId: WeatherId,
    startPointId = 'depot'
  ): void {
    this.selectedTram = tramId;
    this.selectedRoute = routeId;
    this.selectedWeather = weatherId;

    this.tramListEl.querySelectorAll<HTMLButtonElement>('.select-card').forEach((el) => {
      el.classList.toggle('active', el.dataset.tram === tramId);
    });
    this.routeListEl.querySelectorAll<HTMLButtonElement>('.select-card').forEach((el) => {
      el.classList.toggle('active', el.dataset.route === routeId);
    });

    const t = TRAM_SPECS[tramId];
    const r = ROUTE_SPECS[routeId];
    const points = r.startPoints ?? [];
    if (this.renderedStartPointRoute !== routeId) {
      this.renderedStartPointRoute = routeId;
      this.menuStartPointEl.innerHTML = '';
      for (const sp of points) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pill-btn start-point-btn ${sp.kind === 'depot' ? 'is-depot' : 'is-terminus'}`;
        btn.dataset.startPoint = sp.id;
        btn.title = sp.kind === 'depot' ? `Выезд из депо: ${sp.label}` : `Начать с конечной: ${sp.label}`;
        const badge = document.createElement('span');
        badge.className = 'sp-badge';
        badge.textContent = sp.kind === 'depot' ? 'Депо' : 'Кон';
        const lbl = document.createElement('span');
        lbl.className = 'sp-label';
        lbl.textContent = sp.label;
        btn.append(badge, lbl);
        btn.addEventListener('click', () => this.cb.onSelectStartPoint(sp.id));
        this.menuStartPointEl.appendChild(btn);
      }
    }
    const activeSpId = points.some((p) => p.id === startPointId) ? startPointId : (points[0]?.id ?? 'depot');
    this.menuStartPointEl.querySelectorAll<HTMLButtonElement>('[data-start-point]').forEach((el) => {
      el.classList.toggle('active', el.dataset.startPoint === activeSpId);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((el) => {
      el.classList.toggle('active', el.dataset.weather === weatherId);
    });
    this.menuDetailEl.innerHTML = `
      <div><strong>${t.name}</strong> (${t.era}) — ${t.description}</div>
      <div class="spec-row">
        <span>Длина ${t.lengthM} м</span>
        <span>${t.massTons} т</span>
        <span>${t.isService ? `Бригада до ${t.capacity} чел.` : `До ${t.capacity} пасс.`}</span>
        <span>${r.stops.length > 0 ? `${r.stops.length} ост.` : r.isSingleTrack ? '1-путная · лес' : 'Общая сеть'}</span>
      </div>
    `;
    this.btnWeather.textContent = WEATHER_PRESETS[weatherId].shortLabel;
  }

  public setMode(mode: 'menu' | 'playing' | 'paused'): void {
    if (mode !== 'menu') this.setLiveryDrawerOpen(false);
    this.menuOverlay.classList.toggle('hidden', mode !== 'menu');
    this.hudEl.classList.toggle('hidden', mode === 'menu');
    this.pauseOverlay.classList.toggle('hidden', mode !== 'paused');
  }

  public setMuted(muted: boolean): void {
    this.btnMute.textContent = muted ? 'Тихо' : 'Звук';
    this.btnMute.classList.toggle('muted', muted);
  }

  public setHudHidden(hidden: boolean): void {
    document.body.classList.toggle('gui-hidden', hidden);
    if (this.hudToastTimer !== null) {
      window.clearTimeout(this.hudToastTimer);
      this.hudToastTimer = null;
    }
    if (hidden) {
      this.hudHiddenToast.classList.remove('hidden');
      void this.hudHiddenToast.offsetWidth;
      this.hudToastTimer = window.setTimeout(() => {
        this.hudHiddenToast.classList.add('hidden');
        this.hudToastTimer = null;
      }, 2700);
    } else {
      this.hudHiddenToast.classList.add('hidden');
    }
  }

  public toggleHelp(): void {
    this.helpVisible = !this.helpVisible;
    this.helpBox.classList.toggle('hidden', !this.helpVisible);
  }

  /** Bind ALL 6 routes and connecting switch links of the unified Karnapur map to the minimap once */
  public bindSharedMinimap(
    bundles: Map<RouteId, RouteTrackBundle>,
    activeRoute: RouteSpec,
    switches: TrackSwitchLink[] = [],
    network?: TramNetwork
  ): void {
    this.mapRoute = activeRoute;
    this.mapSwitches = switches;
    this.mapNetwork = network ?? null;
    this.mapRoutesData = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const id of ROUTE_ORDER) {
      const b = bundles.get(id);
      if (!b) continue;
      const track = b.mainTrack;
      const pts: { x: number; z: number; bridge: boolean }[] = [];
      const stride = Math.max(4, Math.floor(track.count / 160));
      let sumX = 0;
      let sumZ = 0;
      for (let i = 0; i < track.count; i += stride) {
        const s = track.samples[i];
        const { x, z } = s.basePos;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        sumX += x;
        sumZ += z;
        pts.push({
          x,
          z,
          bridge: s.surface === 'bridge' || s.surface === 'canal_bridge',
        });
      }
      const stops = b.spec.stops.map((st) => {
        const sp = track.sample(st.s ?? 0).basePos;
        return { x: sp.x, z: sp.z };
      });
      this.mapRoutesData.push({
        id,
        number: b.spec.number,
        isSingle: Boolean(b.spec.isSingleTrack),
        pts,
        stops,
        labelX: sumX / Math.max(1, pts.length),
        labelZ:
          id === 'route4'
            ? -22
            : id === 'route12'
              ? sumZ / Math.max(1, pts.length) - 10
              : sumZ / Math.max(1, pts.length),
      });
    }
    if (network) {
      for (const d of network.depots) {
        minX = Math.min(minX, d.originX - 24, d.hallCenterX - 24);
        maxX = Math.max(maxX, d.originX + 24, d.hallCenterX + 24);
        minZ = Math.min(minZ, d.originZ - 24, d.hallCenterZ - 24);
        maxZ = Math.max(maxZ, d.originZ + 24, d.hallCenterZ + 24);
      }
    }
    const pad = 12;
    const w = this.minimap.width - pad * 2;
    const h = this.minimap.height - pad * 2;
    const spanX = Math.max(10, maxX - minX);
    const spanZ = Math.max(10, maxZ - minZ);
    const scale = Math.min(w / spanX, h / spanZ);
    const ox = (this.minimap.width - spanX * scale) * 0.5;
    const oz = (this.minimap.height - spanZ * scale) * 0.5;
    this.mapBounds = { minX, maxX, minZ, maxZ, scale, ox, oz };
  }

  public setMinimapActiveRoute(route: RouteSpec): void {
    this.mapRoute = route;
  }

  private toMap(x: number, z: number): [number, number] {
    const b = this.mapBounds;
    return [b.ox + (x - b.minX) * b.scale, b.oz + (z - b.minZ) * b.scale];
  }

  public updateHUD(
    state: PlayerSimState,
    spec: TramSpec,
    route: RouteSpec,
    track: TrackSpline,
    camMode: CameraMode,
    aiXZ: { x: number; z: number }[]
  ): void {
    this.routeBadge.textContent = route.number;
    this.tramNameEl.textContent = spec.shortName;
    this.lapsEl.textContent = `Круг ${state.laps + 1}`;

    const kmh = Math.round(Math.abs(state.speedMs) * 3.6);
    this.speedEl.textContent = String(kmh);
    this.limitEl.textContent = String(state.headSample.speedLimit);
    this.limitEl.classList.toggle('over', state.overspeedKmh > 4);

    // Notch highlight
    this.notchBar.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.notch) === state.notch);
    });

    // Camera strip & СВ-04 equipment toolbar
    const isService = Boolean(spec.isService);
    this.syncCamera(camMode, isService);
    this.serviceStrip.classList.toggle('hidden', !isService);
    this.repairsCell.classList.toggle('hidden', !isService);
    this.sysBell.querySelector('span')!.textContent = isService ? 'Тифон' : 'Звонок';
    this.sysDoors.querySelector('span')!.textContent = isService ? 'Дверь' : 'Двери';

    if (isService) {
      const towerMoving = Math.abs(state.towerProgress - state.towerTarget) > 0.02;
      const towerUp = state.towerProgress > 0.05 || state.towerTarget === 1;
      this.srvTowerBtn.classList.toggle('active', towerUp);
      this.srvTowerBtn.classList.toggle('warn', state.towerSpeedCapped);
      this.srvTowerBtn.querySelector('span')!.textContent = towerMoving
        ? state.towerTarget === 1
          ? 'Вышка ↑'
          : 'Вышка ↓'
        : state.towerProgress > 0.85
          ? 'Вышка ▴'
          : 'Вышка';

      this.srvGrinderBtn.classList.toggle('active', state.grinderOn && !state.grindingActive);
      this.srvGrinderBtn.classList.toggle('grinding', state.grindingActive);
      this.srvGrinderBtn.querySelector('span')!.textContent = state.grindingActive
        ? `Шлиф. ${Math.round(state.metersGround)}м`
        : 'Шлифовка';

      this.srvFreeBtn.classList.toggle('active', state.freeRoam);
      this.srvFreeBtn.classList.toggle('free-on', state.freeRoam);
      this.srvFreeBtn.querySelector('span')!.textContent = state.freeRoam ? 'На рельсы' : 'Своб. ход';
      this.srvBeaconsBtn.classList.toggle('active', state.beaconsOn);
      this.srvFloodBtn.classList.toggle('active', state.floodlightOn);
      this.repairsEl.textContent = String(state.repairsCompleted);
    }

    // Individual door pills (Д1..Д4 with keys 6..9) — hidden on 1-door СВ-04
    const dCount = state.doorCount;
    if (dCount !== this.renderedDoorCount) {
      this.renderedDoorCount = dCount;
      this.doorPillsEl.innerHTML = '';
      if (dCount > 1) {
        for (let i = 0; i < dCount; i++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'door-pill';
          btn.dataset.door = String(i);
          btn.title = `Дверь ${i + 1} (клавиша ${6 + i})`;
          btn.innerHTML = `<kbd>${6 + i}</kbd><span>Д${i + 1}</span>`;
          this.doorPillsEl.appendChild(btn);
        }
      }
    }
    this.doorPillsEl.classList.toggle('hidden', dCount <= 1);
    if (dCount > 1) {
      const btns = this.doorPillsEl.querySelectorAll<HTMLButtonElement>('button[data-door]');
      btns.forEach((btn, idx) => {
        const p = state.doorProgresses[idx] ?? 0;
        const tgt = state.doorTargets[idx] ?? false;
        const moving = Math.abs(p - (tgt ? 1 : 0)) > 0.03;
        const warning = state.doorWarningTimer > 0 && Boolean(state.doorClosing[idx]);
        btn.classList.toggle('open', p > 0.72 && !moving && !warning);
        btn.classList.toggle('moving', moving && !warning);
        btn.classList.toggle('warning', warning);
      });
    }

    // System pills
    const doorsOpen = state.doorProgress > 0.05;
    this.sysDoors.classList.toggle('active', doorsOpen);
    this.sysDoors.classList.toggle('warn', state.doorInterlock);
    this.sysLights.classList.toggle('active', state.headlightMode === 1);
    this.sysLights.classList.toggle('high-beam', state.headlightMode === 2);
    this.sysLights.querySelector('span')!.textContent =
      state.headlightMode === 2 ? 'Дальний' : state.headlightMode === 1 ? 'Ближний' : 'Фары';
    const pct = Math.round(state.salonLightLevel * 100);
    const salonOn = state.salonLightAuto || state.salonLightLevel > 0.02;
    this.sysSalon.classList.toggle('salon-warm', salonOn && state.salonLightWarm && !state.salonLightAuto);
    this.sysSalon.classList.toggle('salon-cool', salonOn && !state.salonLightWarm && !state.salonLightAuto);
    this.sysSalon.classList.toggle('active', state.salonLightAuto);
    this.sysSalon.querySelector('span')!.textContent = state.salonLightAuto
      ? 'Салон:А'
      : pct === 0
        ? 'Салон:0'
        : `Салон ${pct}%`;
    this.salonPopVal.textContent = state.salonLightAuto ? 'Авто' : pct === 0 ? 'Выкл' : `${pct}%`;
    if (document.activeElement !== this.salonSlider) {
      this.salonSlider.value = String(pct);
    }
    this.salonAutoBtn.classList.toggle('active', state.salonLightAuto);
    this.salonOffBtn.classList.toggle('active', !state.salonLightAuto && pct === 0);
    this.salonWarmBtn.classList.toggle('active', state.salonLightWarm);
    this.salonCoolBtn.classList.toggle('active', !state.salonLightWarm);
    const sw = state.upcomingSwitch;
    this.sysSwitch.classList.toggle('switch-div', Boolean(sw?.diverging));
    this.sysSwitch.querySelector('span')!.textContent = sw
      ? sw.diverging
        ? `На №${sw.toRouteNumber}`
        : `Стрелка · ${Math.round(sw.distM)}м`
      : 'Стрелка';
    if (sw && !state.activeConnectorId && sw.distM < 200) {
      this.switchCard.classList.remove('hidden');
      this.switchCard.classList.toggle('diverging', sw.diverging);
      this.switchCard.classList.toggle('locked', sw.locked);
      this.swArrow.textContent = sw.turnSide === 0 ? '↑' : sw.turnSide > 0 ? '↱' : '↰';
      this.swTitle.textContent = sw.diverging
        ? `Стрелка (${sw.branchIndex + 1}/${sw.branchCount}) → №${sw.toRouteNumber}`
        : `Стрелка (${sw.branchIndex + 1}/${sw.branchCount}) · №${route.number}`;
      this.swSub.textContent = sw.locked
        ? 'Заблокирована (вагон на остряках)'
        : `${sw.label} · ${sw.toRouteName}`;
      if (sw.branches && sw.branches.length > 0) {
        this.swBranches.classList.remove('hidden');
        this.swBranches.innerHTML = sw.branches
          .map((b) => {
            const a = b.turnSide === 0 ? '↑' : b.turnSide < 0 ? '↰' : '↱';
            const nums = b.routeNumbers.length > 0 ? `№${b.routeNumbers.slice(0, 2).join('/')}` : b.label;
            return `<span class="sw-branch-chip${b.selected ? ' active' : ''}">${a} ${nums}</span>`;
          })
          .join('');
      } else {
        this.swBranches.classList.add('hidden');
      }
      this.swDist.textContent = `${Math.max(0, Math.round(sw.distM))} м`;
    } else if (state.inDepot) {
      const lim = Math.round(state.headSample.speedLimit);
      this.switchCard.classList.remove('hidden', 'locked');
      this.switchCard.classList.add('diverging');
      this.swArrow.textContent = '⇥';
      this.swTitle.textContent = `${state.depotName ?? 'Депо'} → маршрут №${route.number}`;
      this.swSub.textContent = `Выезд на линию · лимит ${lim} км/ч`;
      this.swBranches.classList.add('hidden');
      this.swDist.textContent = `${Math.max(0, Math.round(state.distToNextStop))} м`;
    } else if (state.activeConnectorId) {
      const info = this.describeActiveConnector(state.activeConnectorId, route);
      this.switchCard.classList.remove('hidden', 'locked');
      this.switchCard.classList.add('diverging');
      this.swArrow.textContent = info.arrow;
      this.swTitle.textContent = `Переход → маршрут №${info.toSpec.number}`;
      this.swSub.textContent = `${info.label} · лимит 24 км/ч`;
      this.swBranches.classList.add('hidden');
      this.swDist.textContent = `${Math.max(0, Math.round(state.distToNextStop))} м`;
    } else {
      this.switchCard.classList.add('hidden');
      this.swBranches.classList.add('hidden');
    }
    this.sysPanto.classList.toggle('active', state.pantographTarget && state.pantographContact && !state.freeRoam);
    this.sysPanto.classList.toggle('warn', !state.freeRoam && (!state.pantographTarget || !state.pantographContact));
    const isPoleTram = spec.id === 'tk01' || spec.id === 'tk01a' || spec.id === 'tk01_sme' || spec.id === 'ts02';
    const pantoLabel = state.freeRoam
      ? 'Сложен'
      : state.pantographDewired
        ? 'Сход!'
        : !state.pantographTarget
          ? (isPoleTram ? 'Штанг. ↓' : 'Пант. ↓')
          : state.pantographContact
            ? (isPoleTram ? 'Штанг. ↑' : 'Пант. ↑')
            : (isPoleTram ? 'Штанг. …' : 'Пант. …');
    this.sysPanto.querySelector('span')!.textContent = pantoLabel;
    this.sysWipers.classList.toggle('active', state.wipers);
    this.sysBell.classList.toggle('active', state.bellPulse > 0.15);
    this.sysRev.classList.toggle('warn', state.reverser === -1);
    this.sysRev.querySelector('span')!.textContent = state.reverser === 1 ? 'ВП' : 'НЗ';

    const r = state.headSample.roughness;
    const wearText =
      r > 0.72 ? 'Путь: убитый' : r > 0.45 ? 'Путь: изношен' : r < 0.2 ? 'Путь: гладкий' : 'Путь: терпимый';

    // Top-left card: emergency dispatch on СВ-04 vs commuter next stop on passenger trams
    this.stopCard.classList.toggle('hidden', isService);
    this.serviceCard.classList.toggle('hidden', !isService);

    if (isService) {
      const inc = state.activeIncident;
      if (inc) {
        this.srvBadge.textContent = FAULT_BADGES[inc.type];
        this.srvTitle.textContent = inc.title;
        this.srvLoc.textContent = `Диспетчер · ${inc.location}`;
        const di = Math.round(state.distToIncident);
        this.srvDist.textContent = di >= 0 ? `${di} м` : `${Math.abs(di)} м ←`;
        const inZone = Math.abs(state.distToIncident) <= 11.5;
        const stopped = Math.abs(state.speedMs) < 0.45;
        const needTower = inc.type === 'wire';

        if (state.repairing) {
          const pct = Math.round(inc.progress * 100);
          this.srvPrompt.textContent =
            inc.type === 'wire'
              ? `Монтёр чинит контактную сеть… ${pct}%`
              : inc.type === 'rail'
                ? `Бригада заваривает стык рельса… ${pct}%`
                : `Бригада расчищает путь… ${pct}%`;
          this.srvPrompt.className = 'stop-prompt ready';
          this.srvBar.classList.remove('hidden');
          this.srvFill.style.width = `${pct}%`;
        } else if (inZone && stopped) {
          if (needTower && state.towerTarget === 1 && state.towerProgress <= 0.85) {
            this.srvPrompt.textContent = 'Поднимаем вышку…';
          } else if (needTower) {
            this.srvPrompt.textContent = 'На месте — нажмите T (поднять вышку КС)';
          } else if (!needTower && state.doorState === 'opening') {
            this.srvPrompt.textContent = 'Открываем дверь, бригада выходит…';
          } else {
            this.srvPrompt.textContent = 'На месте — нажмите E (высадить бригаду)';
          }
          this.srvPrompt.className = 'stop-prompt ready';
          this.srvBar.classList.toggle('hidden', inc.progress <= 0.01);
          this.srvFill.style.width = `${Math.round(inc.progress * 100)}%`;
        } else if (inZone) {
          this.srvPrompt.textContent = 'Остановитесь в зоне аварии';
          this.srvPrompt.className = 'stop-prompt';
          this.srvBar.classList.add('hidden');
        } else {
          const bonusHint = !state.beaconsOn ? ' · вкл. маячки [Q] (+30)' : '';
          this.srvPrompt.textContent =
            (needTower ? 'Вышка [T] на месте' : 'Бригада [E] на месте') + bonusHint;
          this.srvPrompt.className = 'stop-prompt';
          this.srvBar.classList.add('hidden');
        }
      } else if (state.inDepot) {
        this.srvBadge.textContent = 'ДЕПО';
        this.srvTitle.textContent = 'Выезд из депо';
        this.srvLoc.textContent = `${state.depotName ?? 'Депо'} → №${route.number}`;
        this.srvDist.textContent = `${Math.max(0, Math.round(state.distToNextStop))} м`;
        this.srvPrompt.textContent = 'W — выезд на линию · N — свободный ход по карте';
        this.srvPrompt.className = 'stop-prompt ready';
        this.srvBar.classList.add('hidden');
      } else {
        this.srvBadge.textContent = state.freeRoam ? 'АВТО' : 'С-04';
        this.srvTitle.textContent = state.freeRoam ? 'Свободный ход по карте' : 'Линия в норме · Патруль';
        this.srvLoc.textContent = state.freeRoam
          ? 'WASD — руль и газ · Space — тормоз'
          : `Спокойное дежурство · №${route.number}`;
        this.srvDist.textContent = state.freeRoam ? 'OFF' : 'OK';
        this.srvPrompt.textContent = state.freeRoam
          ? 'Нажмите N рядом с путями, чтобы вернуться на рельсы'
          : 'N — свободный ход · Y — стрелка · Z — шлифовка';
        this.srvPrompt.className = 'stop-prompt';
        this.srvBar.classList.add('hidden');
      }
      this.srvNext.textContent = state.upcomingIncident
        ? `Далее: ${state.upcomingIncident.location}`
        : `№${route.number} · ${SURFACE_LABELS[state.headSample.surface]}`;
      this.srvWear.textContent = wearText;
    } else {
      const stop = route.stops[state.nextStopIndex];
      if (state.inDepot) {
        this.stopName.textContent = 'Выезд из депо';
        this.stopSub.textContent = `${state.depotName ?? 'Депо'} → маршрут №${route.number}`;
        this.stopDist.textContent = `${Math.max(0, Math.round(state.distToNextStop))} м`;
        this.stopPrompt.textContent =
          state.headSample.speedLimit <= 15
            ? 'Плавно трогайтесь (W) — выезжайте через ворота (до 15 км/ч)'
            : 'Выезжайте по стрелке депо на главную линию (до 20 км/ч)';
        this.stopPrompt.className = 'stop-prompt ready';
        this.boardBar.classList.add('hidden');
      } else if (state.activeConnectorId) {
        const info = this.describeActiveConnector(state.activeConnectorId, route);
        this.stopName.textContent = `Переход → маршрут №${info.toSpec.number}`;
        this.stopSub.textContent = `${info.label} · ${info.toSpec.name}`;
        this.stopDist.textContent = `${Math.max(0, Math.round(state.distToNextStop))} м`;
        this.stopPrompt.textContent = 'Соблюдайте ограничение скорости на стрелочной развязке';
        this.stopPrompt.className = 'stop-prompt';
        this.boardBar.classList.add('hidden');
      } else if (stop) {
        this.stopName.textContent = stop.name;
        const sharedTag =
          stop.routeNumbers && stop.routeNumbers.length > 1
            ? `№${stop.routeNumbers.join(', ')} · `
            : '';
        this.stopSub.textContent = `${sharedTag}${stop.subtitle}`;
        const d = Math.round(state.distToNextStop);
        this.stopDist.textContent = d >= 0 ? `${d} м` : `${Math.abs(d)} м ←`;
        const tol = spec.lengthM > 16 ? 14.5 : 11.0;
        const inZone = Math.abs(state.distToNextStop) <= tol;
        if (state.boarding) {
          this.stopPrompt.textContent = 'Идёт посадка и высадка пассажиров…';
          this.stopPrompt.className = 'stop-prompt ready';
          this.boardBar.classList.remove('hidden');
          this.boardFill.style.width = `${Math.round(state.boardingProgress * 100)}%`;
        } else if (state.stopServed && doorsOpen) {
          this.stopPrompt.textContent = 'Посадка окончена — нажмите E (закрыть двери)';
          this.stopPrompt.className = 'stop-prompt ready';
          this.boardBar.classList.add('hidden');
        } else if (inZone && Math.abs(state.speedMs) < 0.45 && !doorsOpen && !state.stopServed) {
          this.stopPrompt.textContent = 'В зоне остановки — нажмите E (двери справа)';
          this.stopPrompt.className = 'stop-prompt ready';
          this.boardBar.classList.add('hidden');
        } else if (inZone && !state.stopServed) {
          this.stopPrompt.textContent = 'Остановитесь у платформы';
          this.stopPrompt.className = 'stop-prompt';
          this.boardBar.classList.add('hidden');
        } else {
          this.stopPrompt.classList.add('hidden');
          this.boardBar.classList.add('hidden');
        }
      }

      // Track surface, slope % & rail wear
      this.surfaceEl.textContent = SURFACE_LABELS[state.headSample.surface];
      const gradePct = Math.tan(state.headSample.pitch) * 100;
      const sign = gradePct > 0.15 ? '+' : '';
      this.gradeEl.textContent = `Уклон ${sign}${gradePct.toFixed(1)}%`;
      this.wearEl.textContent = wearText;
    }

    // Red signal warning
    if (state.redSignalDist > 0) {
      this.signalWarn.classList.remove('hidden');
      this.signalDist.textContent = `${Math.round(state.redSignalDist)} м`;
    } else {
      this.signalWarn.classList.add('hidden');
    }

    // Transient alert banner
    if (state.alert) {
      this.alertEl.textContent = state.alert.text;
      this.alertEl.className = `hud-alert ${state.alert.kind}`;
    } else {
      this.alertEl.className = 'hud-alert hidden';
    }

    // Shift stats
    this.paxLabelEl.textContent = spec.isService ? 'Бриг.' : 'Пасс.';
    this.paxEl.textContent = `${state.passengers}/${spec.capacity}`;
    this.scoreEl.textContent = String(Math.round(state.score));
    this.comfortEl.textContent = `${Math.round(state.comfort)}%`;

    // Minimap
    this.drawMinimap(state, track, aiXZ);
  }

  public updatePauseSummary(state: PlayerSimState, spec: TramSpec, route: RouteSpec): void {
    this.pauseSummary.innerHTML = spec.isService
      ? `
        <div>Вагон: <strong>${spec.shortName}</strong></div>
        <div>Маршрут: <strong>№${route.number}</strong></div>
        <div>Очки: <strong>${Math.round(state.score)}</strong></div>
        <div>Аварий: <strong>${state.repairsCompleted}</strong></div>
        <div>Шлифовка: <strong>${Math.round(state.metersGround)} м</strong></div>
        <div>Пробег: <strong>${(state.distanceM / 1000).toFixed(2)} км</strong></div>
      `
      : `
        <div>Вагон: <strong>${spec.shortName}</strong></div>
        <div>Маршрут: <strong>№${route.number}</strong></div>
        <div>Очки: <strong>${Math.round(state.score)}</strong></div>
        <div>Остановок: <strong>${state.stopsServed}</strong></div>
        <div>Перевезено: <strong>${state.totalCarried}</strong></div>
        <div>Пробег: <strong>${(state.distanceM / 1000).toFixed(2)} км</strong></div>
      `;
  }

  private describeActiveConnector(
    edgeId: string,
    fallback: RouteSpec
  ): { toSpec: RouteSpec; arrow: string; label: string } {
    if (this.mapNetwork) {
      for (const sw of this.mapNetwork.switches) {
        const br = sw.branches.find((b) => b.edgeId === edgeId);
        if (br) {
          return {
            toSpec: ROUTE_SPECS[br.primaryRoute],
            arrow: br.turnSide === 0 ? '↑' : br.turnSide < 0 ? '↰' : '↱',
            label: br.label || sw.label,
          };
        }
      }
      const edge = this.mapNetwork.edges.get(edgeId);
      if (edge && edge.routes.length > 0) {
        return { toSpec: ROUTE_SPECS[edge.routes[0]], arrow: '↑', label: edge.label ?? 'Развязка' };
      }
    }
    const link = this.mapSwitches.find((l) => l.def.id === edgeId);
    if (link) {
      return {
        toSpec: ROUTE_SPECS[link.def.toRoute],
        arrow: link.turnSide < 0 ? '↰' : '↱',
        label: link.def.label,
      };
    }
    return { toSpec: fallback, arrow: '↱', label: 'Стрелочный съезд' };
  }

  private drawMinimap(
    state: PlayerSimState,
    track: TrackSpline,
    aiXZ: { x: number; z: number }[]
  ): void {
    const ctx = this.mapCtx;
    const W = this.minimap.width;
    const H = this.minimap.height;
    ctx.clearRect(0, 0, W, H);

    // Unified Karna River band (north-south across center) & Sagar Canal (east-south)
    const [rx0] = this.toMap(-MAIN_BRIDGE.riverHalfWidth, 0);
    const [rx1] = this.toMap(MAIN_BRIDGE.riverHalfWidth, 0);
    ctx.fillStyle = 'rgba(48, 76, 74, 0.5)';
    ctx.fillRect(rx0, 0, rx1 - rx0, H);

    // Pine forest western zone tint & Озеро Сосновое
    const [fxEdge] = this.toMap(-790, 0);
    if (fxEdge > 0) {
      ctx.fillStyle = 'rgba(42, 78, 44, 0.34)';
      ctx.fillRect(0, 0, Math.min(W, fxEdge), H);
    }
    const [lakeX, lakeY] = this.toMap(FOREST_LAKE.centerX, FOREST_LAKE.centerZ);
    const lakeR = Math.max(3, FOREST_LAKE.radius * this.mapBounds.scale);
    ctx.fillStyle = 'rgba(46, 118, 114, 0.62)';
    ctx.beginPath();
    ctx.arc(lakeX, lakeY, lakeR, 0, Math.PI * 2);
    ctx.fill();

    // Suburban М-4 4-lane highway band & д. Луговая meadow + pond
    const [vx0, vy0] = this.toMap(2140, 480);
    const [vx1, vy1] = this.toMap(2820, 1295);
    ctx.fillStyle = 'rgba(132, 138, 66, 0.28)';
    ctx.fillRect(Math.min(vx0, vx1), Math.min(vy0, vy1), Math.abs(vx1 - vx0), Math.abs(vy1 - vy0));
    const [vpX, vpY] = this.toMap(VILLAGE_CENTER.pondX, VILLAGE_CENTER.pondZ);
    ctx.fillStyle = 'rgba(54, 130, 146, 0.68)';
    ctx.beginPath();
    ctx.arc(vpX, vpY, Math.max(2.5, VILLAGE_CENTER.pondR * this.mapBounds.scale), 0, Math.PI * 2);
    ctx.fill();
    const [hx0, hy0] = this.toMap(HIGHWAY_CORRIDOR.xStart, HIGHWAY_CORRIDOR.zCenter);
    const [hx1, hy1] = this.toMap(HIGHWAY_CORRIDOR.xEnd, HIGHWAY_CORRIDOR.zCenter);
    ctx.strokeStyle = 'rgba(110, 114, 118, 0.85)';
    ctx.lineWidth = Math.max(3, HIGHWAY_CORRIDOR.halfWidth * 2 * this.mapBounds.scale);
    ctx.beginPath();
    ctx.moveTo(hx0, hy0);
    ctx.lineTo(hx1, hy1);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(244, 198, 92, 0.75)';
    ctx.lineWidth = 0.9;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(hx0, hy0);
    ctx.lineTo(hx1, hy1);
    ctx.stroke();
    ctx.setLineDash([]);

    const [cx0, cy0] = this.toMap(CANAL_BRIDGE.canalStartX, CANAL_BRIDGE.centerZ - CANAL_BRIDGE.canalHalfWidth);
    const [, cy1] = this.toMap(CANAL_BRIDGE.canalStartX, CANAL_BRIDGE.centerZ + CANAL_BRIDGE.canalHalfWidth);
    ctx.fillStyle = 'rgba(46, 74, 62, 0.5)';
    ctx.fillRect(cx0, cy0, W - cx0, Math.max(2, cy1 - cy0));

    // Draw shared-network hub plazas, deduplicated corridors/turnouts, and active route on top!
    const activeId = this.mapRoute?.id;
    if (this.mapNetwork) {
      // Subtle hub plaza plates (W2, W1, E1, E2)
      ctx.fillStyle = 'rgba(210, 194, 158, 0.16)';
      ctx.strokeStyle = 'rgba(210, 194, 158, 0.36)';
      ctx.lineWidth = 0.8;
      for (const hub of this.mapNetwork.hubs) {
        const [hx0, hy0] = this.toMap(hub.x - hub.halfSize, hub.z - hub.halfSize);
        const [hx1, hy1] = this.toMap(hub.x + hub.halfSize, hub.z + hub.halfSize);
        ctx.fillRect(hx0, hy0, Math.max(4, hx1 - hx0), Math.max(4, hy1 - hy0));
        ctx.strokeRect(hx0, hy0, Math.max(4, hx1 - hx0), Math.max(4, hy1 - hy0));
      }

      // Deduplicated background network edges (turnouts subtle; main corridors clear)
      for (const edge of this.mapNetwork.edgeList) {
        const tr = edge.spline;
        const isActiveTurn = state.activeConnectorId === edge.id;
        const isTurnout = edge.isTurnout;
        const isForest = edge.id === 'cor_forest';
        const isAlley = edge.id === 'cor_alley';
        const isLayoverLoop = edge.isLoop && edge.routes.length === 0;
        if (isActiveTurn) continue;
        ctx.lineWidth = isLayoverLoop ? 1.5 : isTurnout ? 0.85 : 1.3;
        ctx.setLineDash(isForest ? [3, 2] : isLayoverLoop ? [2.5, 2] : []);
        ctx.strokeStyle = isForest
          ? 'rgba(122, 196, 128, 0.42)'
          : isAlley
            ? 'rgba(242, 142, 122, 0.56)'
            : isLayoverLoop
              ? 'rgba(244, 200, 96, 0.62)'
              : isTurnout
                ? 'rgba(212, 192, 148, 0.24)'
                : 'rgba(186, 182, 166, 0.36)';
        ctx.beginPath();
        const stride = Math.max(2, Math.floor(tr.count / (isTurnout ? 14 : 60)));
        for (let i = 0; i < tr.count; i += stride) {
          const p = tr.samples[i].basePos;
          const [mx, my] = this.toMap(p.x, p.z);
          if (i === 0) ctx.moveTo(mx, my);
          else ctx.lineTo(mx, my);
        }
        const pe = tr.samples[tr.count - 1].basePos;
        const [ex, ey] = this.toMap(pe.x, pe.z);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Active route highlighted brightly on top
      const actRd = this.mapRoutesData.find((r) => r.id === activeId);
      if (actRd && actRd.pts.length > 2) {
        ctx.lineWidth = 2.4;
        ctx.setLineDash(actRd.isSingle ? [3, 2] : []);
        for (let i = 0; i < actRd.pts.length; i++) {
          const a = actRd.pts[i];
          const b = actRd.pts[(i + 1) % actRd.pts.length];
          const [x0, y0] = this.toMap(a.x, a.z);
          const [x1, y1] = this.toMap(b.x, b.z);
          ctx.strokeStyle = actRd.isSingle
            ? '#7fe88a'
            : a.bridge
              ? '#f0b84e'
              : 'rgba(248, 236, 202, 0.94)';
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // Drivable depot lead tracks & hall markers ("Д")
      for (const depot of this.mapNetwork.depots) {
        for (const ex of depot.exits) {
          const isAct = state.activeConnectorId === ex.id;
          ctx.lineWidth = isAct ? 2.5 : 1.15;
          ctx.strokeStyle = isAct ? '#ffb84d' : 'rgba(218, 152, 76, 0.55)';
          ctx.beginPath();
          const stride = Math.max(2, Math.floor(ex.track.count / 24));
          for (let i = 0; i < ex.track.count; i += stride) {
            const p = ex.track.samples[i].basePos;
            const [mx, my] = this.toMap(p.x, p.z);
            if (i === 0) ctx.moveTo(mx, my);
            else ctx.lineTo(mx, my);
          }
          const pe = ex.track.samples[ex.track.count - 1].basePos;
          const [exX, exY] = this.toMap(pe.x, pe.z);
          ctx.lineTo(exX, exY);
          ctx.stroke();
        }
        const [dx, dy] = this.toMap(depot.hallCenterX, depot.hallCenterZ);
        ctx.fillStyle = state.inDepot && state.depotName?.toUpperCase() === depot.name ? '#ffb84d' : '#c97a34';
        ctx.strokeStyle = '#141a1c';
        ctx.lineWidth = 1.2;
        ctx.fillRect(dx - 4.5, dy - 4.5, 9, 9);
        ctx.strokeRect(dx - 4.5, dy - 4.5, 9, 9);
        ctx.fillStyle = '#141a1c';
        ctx.font = 'bold 7px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Д', dx, dy + 0.4);
      }

      // Active diverging turnout highlight
      if (state.activeConnectorId) {
        const ae = this.mapNetwork.edges.get(state.activeConnectorId);
        if (ae) {
          ctx.lineWidth = 2.6;
          ctx.strokeStyle = '#ffd052';
          ctx.beginPath();
          const stride = Math.max(2, Math.floor(ae.spline.count / 24));
          for (let i = 0; i < ae.spline.count; i += stride) {
            const p = ae.spline.samples[i].basePos;
            const [mx, my] = this.toMap(p.x, p.z);
            if (i === 0) ctx.moveTo(mx, my);
            else ctx.lineTo(mx, my);
          }
          const pe = ae.spline.samples[ae.spline.count - 1].basePos;
          const [ex, ey] = this.toMap(pe.x, pe.z);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
      }

      // 12 physical switch toe markers (amber when manually diverted, green otherwise)
      for (const sw of this.mapNetwork.switches) {
        const port = this.mapNetwork.ports.get(sw.portId);
        if (!port) continue;
        const [sx, sy] = this.toMap(port.x, port.z);
        const isUpcoming = state.upcomingSwitch?.id === sw.id;
        ctx.fillStyle = sw.manualOverride
          ? '#ffbe3b'
          : isUpcoming
            ? '#8cf5b2'
            : 'rgba(130, 224, 166, 0.65)';
        ctx.beginPath();
        ctx.arc(sx, sy, isUpcoming ? 2.9 : sw.manualOverride ? 2.4 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Fallback per-route drawing
      const ordered = [...this.mapRoutesData].sort((a, b) => (a.id === activeId ? 1 : b.id === activeId ? -1 : 0));
      for (const rd of ordered) {
        const isAct = rd.id === activeId;
        const pts = rd.pts;
        if (pts.length <= 2) continue;
        ctx.lineWidth = isAct ? 2.4 : 1.25;
        ctx.setLineDash(rd.isSingle ? [3, 2] : []);
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          const [x0, y0] = this.toMap(a.x, a.z);
          const [x1, y1] = this.toMap(b.x, b.z);
          ctx.strokeStyle = isAct
            ? rd.isSingle
              ? '#7fe88a'
              : a.bridge
                ? '#f0b84e'
                : 'rgba(244, 232, 200, 0.9)'
            : rd.isSingle
              ? 'rgba(120, 192, 124, 0.36)'
              : 'rgba(182, 178, 160, 0.28)';
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }

    // Stops (dimmed on СВ-04 so emergency dispatch markers pop)
    const isService = Boolean(state.activeIncident);
    const activeRd = this.mapRoutesData.find((r) => r.id === activeId);
    if (this.mapRoute && activeRd && !state.activeConnectorId) {
      for (let i = 0; i < activeRd.stops.length; i++) {
        const st = activeRd.stops[i];
        const [sx, sy] = this.toMap(st.x, st.z);
        const isNext = !isService && i === state.nextStopIndex;
        ctx.fillStyle = isNext ? '#57c778' : isService ? 'rgba(239,229,204,0.32)' : '#efe5cc';
        ctx.beginPath();
        ctx.arc(sx, sy, isNext ? 4.2 : 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // СВ-04 emergency dispatch diamond markers
    const drawDiamond = (s: number, color: string, r: number) => {
      const smp = track.sample(s);
      const [ix, iy] = this.toMap(smp.basePos.x, smp.basePos.z);
      ctx.save();
      ctx.translate(ix, iy);
      ctx.rotate(Math.PI * 0.25);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#141a1c';
      ctx.lineWidth = 1.4;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    };
    if (!track.isOpen && state.upcomingIncident) {
      drawDiamond(state.upcomingIncident.s, 'rgba(245, 184, 65, 0.55)', 3.2);
    }
    if (!track.isOpen && state.activeIncident) {
      const inc = state.activeIncident;
      const col = inc.type === 'wire' ? '#6ce2ff' : inc.type === 'rail' ? '#ff5436' : '#ffbe30';
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);
      drawDiamond(inc.s, col, 4.2 + pulse * 1.4);
    }

    // AI trams
    ctx.fillStyle = '#d96b43';
    for (const p of aiXZ) {
      const [ax, ay] = this.toMap(p.x, p.z);
      ctx.beginPath();
      ctx.arc(ax, ay, 3.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player tram directional arrow
    const hp = state.headSample.basePos;
    const hf = state.headSample.forward;
    const [px, py] = this.toMap(hp.x, hp.z);
    const ang = Math.atan2(hf.z, hf.x);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.fillStyle = '#ffd670';
    ctx.strokeStyle = '#141a1c';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(6.5, 0);
    ctx.lineTo(-4.5, -4);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-4.5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
