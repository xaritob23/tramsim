import * as THREE from 'three';
import type {
  PlayerSimState,
  RouteSpec,
  ServiceFaultType,
  ServiceIncident,
  SimAlert,
  TramId,
  TramSpec,
  WeatherId,
  ZoneType,
} from '../types';
import { getSignalAspect, TrackSpline } from './track';

export interface SimEvent {
  type:
    | 'joint'
    | 'expansion'
    | 'spark_roof'
    | 'spark_wheel'
    | 'boarding_done'
    | 'stop_missed'
    | 'red_light'
    | 'derail_warn'
    | 'lap'
    | 'grinder_spark'
    | 'grinder_autolift'
    | 'repair_spark'
    | 'repair_done'
    | 'incident_new'
    | 'door_warning'
    | 'door_open'
    | 'door_close_start'
    | 'door_latch'
    | 'panto_latch';
  intensity: number;
  bogieIndex?: number;
  s?: number;
  faultType?: ServiceFaultType;
}

const ZONE_LABELS: Record<ZoneType, string> = {
  esplanade: 'Площадь Ратуши',
  bazaar: 'Базар Чоук',
  maidan: 'Парк Раджбаг',
  bridge: 'Мост Карна',
  viaduct: 'Эстакада моста Карна',
  station: 'Вокзал Карнапур',
  depot: 'Депо Южное',
  docks: 'Портовые доки',
  college: 'Университетский пр.',
  colonial: 'Старый квартал',
  canal: 'Канал Сагар',
  forest: 'Сосновый лес',
  promenade: 'Речная набережная',
  highway: 'Шоссе М-4',
  village: 'д. Луговая',
  alley: 'Торговый переулок',
  temple: 'Горный храм',
};

const FAULT_META: Record<ServiceFaultType, { title: string; duration: number }> = {
  wire: { title: 'Обрыв подвеса КС', duration: 4.4 },
  rail: { title: 'Лопнувший стык рельса', duration: 4.6 },
  debris: { title: 'Ветка / завал на путях', duration: 3.4 },
};

const GRAVITY = 9.81;

/** Bogie arc-length offsets behind headS for rhythmic multi-axle clacking */
export function getBogieOffsets(tramId: TramId): number[] {
  switch (tramId) {
    case 'tk01':
    case 'tk01a':
      return [2.2, 8.8];
    case 'ts02':
      return [2.2, 9.6, 17.0];
    case 'tk01_sme':
      return [2.2, 8.8, 14.4, 21.0];
    case 'ao88':
      return [2.4, 10.0];
    case 'tk04':
      return [3.1, 11.5];
    case 'stk002':
    case 'stk002_dirty':
      return [3.5, 12.1];
    case 'sv04':
      return [2.3, 9.5];
  }
}

export class TramPhysics {
  private lastJointIndices: number[] = [];
  private lastExpansionSide: number[] = [];
  private lastHeadS = 0;
  private lastRedSignalId = '';
  private overspeedTimer = 0;
  private sparkTimer = 0;
  private scratchSample;
  private lastRawDy = 0;
  private boardingDuration = 3.0;
  private pendingAlight = 0;
  private pendingBoard = 0;
  private appliedBoardFrac = 0;
  private incidentSeq = 0;
  private grinderSparkTimer = 0;
  private grinderScoreAccum = 0;
  private repairSparkTimer = 0;
  private pantoBounceVel = 0;
  private lastWireY = -1;
  private pantoWarnTimer = 0;

  constructor(private track: TrackSpline, spec: TramSpec, route: RouteSpec) {
    this.scratchSample = track.sample(0);
    const offsets = getBogieOffsets(spec.id);
    const startS = track.wrapS(route.spawnU * track.totalLength);
    this.lastHeadS = startS;
    this.lastJointIndices = offsets.map((o) => track.sample(startS - o).jointIndex);
    this.lastExpansionSide = offsets.map((o) =>
      Math.sign(track.sample(startS - o).basePos.x - 130)
    );
  }

  /** Switch the active TrackSpline seamlessly when traversing a turnout or arriving on a new route */
  public setActiveTrack(
    track: TrackSpline,
    spec: TramSpec,
    newHeadS: number,
    newRoute?: RouteSpec,
    state?: PlayerSimState
  ): void {
    this.track = track;
    this.lastHeadS = newHeadS;
    this.lastRedSignalId = '';
    const offsets = getBogieOffsets(spec.id);
    this.lastJointIndices = offsets.map((o) => track.sample(newHeadS - o).jointIndex);
    this.lastExpansionSide = offsets.map((o) =>
      Math.sign(track.sample(newHeadS - o).basePos.x - 130)
    );
    if (state) {
      state.headS = newHeadS;
      track.sample(newHeadS, state.headSample);
      if (newRoute && !track.isOpen) {
        state.routeId = newRoute.id;
        state.boarding = false;
        state.boardingProgress = 0;
        state.stopServed = false;
        let nextIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < newRoute.stops.length; i++) {
          const idealHead = track.wrapS((newRoute.stops[i].s ?? 0) + spec.lengthM * 0.36);
          const d = track.forwardDist(newHeadS, idealHead);
          if (d > 8 && d < bestDist) {
            bestDist = d;
            nextIdx = i;
          }
        }
        state.nextStopIndex = nextIdx;
        state.distToNextStop = bestDist;
        if (spec.isService) {
          // Do not flood the player with a brand-new incident on every route change — keep patrol calm
          state.activeIncident = null;
          state.upcomingIncident = null;
          state.distToIncident = 0;
          state.incidentCooldown = Math.max(state.incidentCooldown, 45 + Math.random() * 35);
        }
      }
    }
  }

  public createInitialState(
    spec: TramSpec,
    route: RouteSpec,
    weather: WeatherId
  ): PlayerSimState {
    const startS = this.track.wrapS(route.spawnU * this.track.totalLength);
    const headSample = this.track.sample(startS);

    // Find closest stop strictly ahead of spawn
    let nextIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < route.stops.length; i++) {
      const stopS = route.stops[i].s ?? 0;
      const idealHead = this.track.wrapS(stopS + spec.lengthM * 0.36);
      const d = this.track.forwardDist(startS, idealHead);
      if (d > 14 && d < bestDist) {
        bestDist = d;
        nextIdx = i;
      }
    }

    this.lastHeadS = startS;
    this.lastRawDy = headSample.dy;
    this.incidentSeq = 0;
    this.grinderSparkTimer = 0;
    this.grinderScoreAccum = 0;
    this.repairSparkTimer = 0;
    const offsets = getBogieOffsets(spec.id);
    this.lastJointIndices = offsets.map((o) => this.track.sample(startS - o).jointIndex);

    // Start service shift in calm patrol mode; first call arrives after 55-95 s
    const activeIncident: ServiceIncident | null = null;
    const upcomingIncident: ServiceIncident | null = null;
    const distToIncident = 0;
    const incidentCooldown = spec.isService ? 55 + Math.random() * 40 : 0;

    return {
      tramId: spec.id,
      routeId: route.id,
      headS: startS,
      speedMs: 0,
      notch: 0,
      reverser: 1,
      doorState: 'closed',
      doorProgress: 0,
      doorCount: spec.doorCount,
      doorTargets: Array.from({ length: spec.doorCount }, () => false),
      doorProgresses: Array.from({ length: spec.doorCount }, () => 0),
      doorDelays: Array.from({ length: spec.doorCount }, () => 0),
      doorClosing: Array.from({ length: spec.doorCount }, () => false),
      doorWarningTimer: 0,
      headlights: weather === 'dusk' || weather === 'monsoon' || weather === 'sunset',
      headlightMode: weather === 'dusk' || weather === 'monsoon' || weather === 'sunset' ? 1 : 0,
      salonLightAuto: true,
      salonLightLevel: 0.8,
      salonLightWarm: true,
      wipers: weather === 'monsoon',
      wiperPhase: 0,
      bellPulse: 0,
      joltIntensity: 0,
      rollBounce: 0,
      pitchBounce: 0,
      headSample,
      activeConnectorId: null,
      upcomingSwitch: null,
      passengers: spec.isService ? 4 : Math.round(spec.capacity * 0.16),
      totalCarried: spec.isService ? 4 : Math.round(spec.capacity * 0.16),
      laps: 0,
      distanceM: 0,
      comfort: 100,
      score: 0,
      nextStopIndex: nextIdx,
      distToNextStop: bestDist,
      boarding: false,
      boardingProgress: 0,
      stopServed: false,
      overspeedKmh: 0,
      squeal: 0,
      motorLoad: 0,
      alert: {
        text: spec.isService
          ? 'Смена СВ-04 · Свободный патруль · N — съезд с рельсов (WASD), T — вышка, Y — стрелка'
          : `Маршрут №${route.number} · W/S — ход, E — двери, P — пантограф, Y — стрелка`,
        kind: 'info',
        ttl: 6.0,
      },
      alertCooldown: 0,
      stopsServed: 0,
      derailCooldown: 0,
      doorInterlock: false,
      redSignalDist: -1,
      towerTarget: 0,
      towerProgress: 0,
      towerSpeedCapped: false,
      beaconsOn: Boolean(spec.isService),
      floodlightOn: Boolean(spec.isService && (weather === 'dusk' || weather === 'monsoon')),
      grinderOn: false,
      grinderProgress: 0,
      grindingActive: false,
      repairing: false,
      repairType: null,
      conesDeployed: false,
      repairsCompleted: 0,
      metersGround: 0,
      activeIncident,
      upcomingIncident,
      distToIncident,
      incidentCooldown,
      pantographTarget: true,
      pantographPos: 1.0,
      pantographVel: 0,
      pantographBounceM: 0,
      pantographContact: true,
      pantographDewired: false,
      pantographDewireSide: 0,
    };
  }

  private computeIncidentDist(headS: number, inc: ServiceIncident): number {
    // For debris stop with the nose just ahead of the branch; for wire/rail align the tower/mid-car
    const idealHead =
      inc.type === 'debris'
        ? this.track.wrapS(inc.s - 3.0)
        : this.track.wrapS(inc.s + 5.9);
    const signed = this.track.signedDist(headS, idealHead);
    return Math.abs(signed) < 48 ? signed : this.track.forwardDist(headS, idealHead);
  }

  private spawnIncident(
    route: RouteSpec,
    fromS: number,
    minAheadM: number,
    maxAheadM: number
  ): ServiceIncident {
    const seq = ++this.incidentSeq;
    const cycle: ServiceFaultType[] = ['wire', 'rail', 'debris'];
    let type = cycle[(seq - 1) % cycle.length];

    let bestS = this.track.wrapS(fromS + (minAheadM + maxAheadM) * 0.5);
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 10; attempt++) {
      const candS = this.track.wrapS(
        fromS + minAheadM + ((maxAheadM - minAheadM) * (attempt + Math.random())) / 10
      );
      // Avoid placing right inside a passenger platform stop
      let nearStop = false;
      for (const st of route.stops) {
        if (Math.abs(this.track.signedDist(candS, st.s ?? 0)) < 22) {
          nearStop = true;
          break;
        }
      }
      const smp = this.track.sample(candS);
      let score = smp.roughness * 2.0 - Math.abs(smp.curvature) * 18;
      if (nearStop) score -= 5.0;
      if (type === 'debris' && (smp.surface === 'bridge' || smp.surface === 'viaduct' || smp.surface === 'canal_bridge')) {
        score -= 4.0;
      }
      if (score > bestScore) {
        bestScore = score;
        bestS = candS;
      }
    }

    const smp = this.track.sample(bestS);
    if (type === 'debris' && (smp.surface === 'bridge' || smp.surface === 'viaduct')) {
      type = 'wire';
    }
    const meta = FAULT_META[type];
    return {
      id: `inc_${seq}`,
      type,
      title: meta.title,
      location: ZONE_LABELS[smp.zone] ?? route.shortName,
      s: bestS,
      u: smp.u,
      progress: 0,
      duration: meta.duration,
    };
  }

  public toggleTower(state: PlayerSimState, spec: TramSpec): boolean {
    if (!spec.isService) return false;
    if (Math.abs(state.speedMs) > 0.6) {
      this.setAlert(state, 'Остановитесь, чтобы поднять или опустить вышку', 'warn', 2.2, true);
      return false;
    }
    state.towerTarget = state.towerTarget === 1 ? 0 : 1;
    this.setAlert(
      state,
      state.towerTarget === 1
        ? 'Подъём монтажной вышки (макс. скорость 12 км/ч)'
        : 'Опускание монтажной вышки…',
      'info',
      2.2,
      true
    );
    return true;
  }

  public toggleBeacons(state: PlayerSimState, spec: TramSpec): boolean {
    if (!spec.isService) return false;
    state.beaconsOn = !state.beaconsOn;
    this.setAlert(
      state,
      state.beaconsOn ? 'Проблесковые маячки включены' : 'Проблесковые маячки выключены',
      'info',
      1.6,
      true
    );
    return true;
  }

  public toggleFloodlight(state: PlayerSimState, spec: TramSpec): boolean {
    if (!spec.isService) return false;
    state.floodlightOn = !state.floodlightOn;
    this.setAlert(
      state,
      state.floodlightOn ? 'Рабочий прожектор вышки включён' : 'Рабочий прожектор вышки выключен',
      'info',
      1.6,
      true
    );
    return true;
  }

  public toggleGrinder(state: PlayerSimState, spec: TramSpec): boolean {
    if (!spec.isService) return false;
    if (!state.grinderOn && Math.abs(state.speedMs) * 3.6 > 20) {
      this.setAlert(state, 'Снизьте скорость ниже 20 км/ч для шлифовки рельсов', 'warn', 2.2, true);
      return false;
    }
    state.grinderOn = !state.grinderOn;
    this.setAlert(
      state,
      state.grinderOn
        ? 'Шлифовка и песок включены — двигайтесь 2–18 км/ч'
        : 'Шлифовальные башмаки подняты',
      'info',
      2.2,
      true
    );
    return true;
  }

  public setAlert(
    state: PlayerSimState,
    text: string,
    kind: SimAlert['kind'],
    ttl = 3.0,
    force = false
  ): void {
    if (!force && state.alertCooldown > 0 && state.alert && state.alert.kind !== 'info') {
      return;
    }
    state.alert = { text, kind, ttl };
    state.alertCooldown = force ? 0.6 : 1.8;
  }

  public toggleDoors(state: PlayerSimState): boolean {
    if (Math.abs(state.speedMs) > 0.55) {
      this.setAlert(state, 'Остановите трамвай, чтобы открыть двери', 'warn', 2.0, true);
      return false;
    }
    const anyClosed = state.doorTargets.some((t) => !t);
    const next = anyClosed;
    let triggeredCloseWarn = false;
    for (let i = 0; i < state.doorTargets.length; i++) {
      const was = state.doorTargets[i];
      state.doorTargets[i] = next;
      if (next && !was) {
        // Authentic front-to-rear pneumatic cascade opening (75 ms per doorway)
        state.doorDelays[i] = i * 0.075;
        state.doorClosing[i] = false;
      } else if (!next && (was || state.doorProgresses[i] > 0.02)) {
        // Pre-close 0.56 s safety warning chime + amber flash + front-to-rear cascade!
        state.doorDelays[i] = 0.56 + i * 0.07;
        state.doorClosing[i] = true;
        triggeredCloseWarn = true;
      }
    }
    if (triggeredCloseWarn) state.doorWarningTimer = 0.62;
    else state.doorWarningTimer = 0;
    if (next && state.notch > 0) state.notch = 0;
    state.doorState = next ? 'opening' : 'closing';
    return true;
  }

  /** Toggle one individual doorway (0-based index, front to rear) */
  public toggleDoor(state: PlayerSimState, index: number): boolean {
    if (index < 0 || index >= state.doorTargets.length) return false;
    if (Math.abs(state.speedMs) > 0.55) {
      this.setAlert(state, 'Остановите трамвай, чтобы открыть дверь', 'warn', 2.0, true);
      return false;
    }
    const next = !state.doorTargets[index];
    state.doorTargets[index] = next;
    if (next) {
      state.doorDelays[index] = 0;
      state.doorClosing[index] = false;
    } else if (state.doorProgresses[index] > 0.02) {
      state.doorDelays[index] = 0.5;
      state.doorClosing[index] = true;
      state.doorWarningTimer = Math.max(state.doorWarningTimer, 0.54);
    }
    if (next && state.notch > 0) state.notch = 0;
    const anyTarget = state.doorTargets.some(Boolean);
    state.doorState = anyTarget ? 'opening' : 'closing';
    return true;
  }

  public toggleReverser(state: PlayerSimState): boolean {
    if (Math.abs(state.speedMs) > 0.35) {
      this.setAlert(state, 'Переключать реверс можно только на месте', 'warn', 1.8, true);
      return false;
    }
    state.reverser = state.reverser === 1 ? -1 : 1;
    if (state.notch > 0) state.notch = 0;
    this.setAlert(
      state,
      state.reverser === 1 ? 'Реверс: ВПЕРЁД' : 'Реверс: НАЗАД',
      'info',
      1.6,
      true
    );
    return true;
  }

  public step(
    state: PlayerSimState,
    spec: TramSpec,
    route: RouteSpec,
    weather: WeatherId,
    dt: number,
    simTime: number,
    sameTrackAiS: number[]
  ): SimEvent[] {
    const events: SimEvent[] = [];
    const cdt = Math.min(dt, 0.05);

    // Alert timer
    if (state.alert) {
      state.alert.ttl -= cdt;
      if (state.alert.ttl <= 0) state.alert = null;
    }
    if (state.alertCooldown > 0) state.alertCooldown -= cdt;
    if (state.bellPulse > 0) state.bellPulse = Math.max(0, state.bellPulse - cdt * 2.2);
    if (state.derailCooldown > 0) state.derailCooldown = Math.max(0, state.derailCooldown - cdt);

    // Per-door independent realistic animation (cascade delay, pre-close warning, slightly slower
    // closing than opening for soft-close pinch-guard feel, plus audio events on open/close/latch!)
    if (state.doorWarningTimer > 0) {
      state.doorWarningTimer = Math.max(0, state.doorWarningTimer - cdt);
    }
    const isStk = spec.id === 'stk002' || spec.id === 'stk002_dirty';
    const openSpeed = spec.isService ? 0.68 : isStk ? 0.72 : spec.id === 'tk04' ? 0.7 : spec.id === 'ao88' ? 0.66 : 0.6;
    const closeSpeed = openSpeed * 0.82;
    let maxDoor = 0;
    let anyOpening = false;
    let anyClosing = false;
    let emittedOpen = false;
    let emittedClose = false;
    let emittedLatch = false;
    for (let i = 0; i < state.doorProgresses.length; i++) {
      const target = state.doorTargets[i] ? 1 : 0;
      const cur = state.doorProgresses[i];
      if (state.doorDelays[i] > 0 && Math.abs(target - cur) > 0.001) {
        state.doorDelays[i] = Math.max(0, state.doorDelays[i] - cdt);
        if (target < cur) anyClosing = true;
        else anyOpening = true;
        if (cur > maxDoor) maxDoor = cur;
        continue;
      }
      if (cur < target) {
        if (cur <= 0.001 && !emittedOpen) {
          events.push({ type: 'door_open', intensity: 1 });
          emittedOpen = true;
        }
        state.doorClosing[i] = false;
        // Slight per-door mechanical speed variance (±4%) so doors don't look robotically cloned
        const mult = 1 + ((i % 3) - 1) * 0.035;
        state.doorProgresses[i] = Math.min(1, cur + openSpeed * mult * cdt);
        if (state.doorProgresses[i] < 1) anyOpening = true;
      } else if (cur > target) {
        if (cur >= 0.995 && !emittedClose) {
          events.push({ type: 'door_close_start', intensity: 1 });
          emittedClose = true;
        }
        state.doorClosing[i] = true;
        const mult = 1 + ((i % 3) - 1) * 0.03;
        const nextP = Math.max(0, cur - closeSpeed * mult * cdt);
        state.doorProgresses[i] = nextP;
        if (nextP > 0) {
          anyClosing = true;
        } else {
          state.doorClosing[i] = false;
          if (!emittedLatch) {
            events.push({ type: 'door_latch', intensity: 1 });
            emittedLatch = true;
          }
        }
      } else if (target === 0) {
        state.doorClosing[i] = false;
      }
      if (state.doorProgresses[i] > maxDoor) maxDoor = state.doorProgresses[i];
    }
    state.doorProgress = maxDoor;
    if (anyOpening) state.doorState = 'opening';
    else if (anyClosing) state.doorState = 'closing';
    else state.doorState = maxDoor > 0.5 ? 'open' : 'closed';

    // Wipers
    if (state.wipers) {
      const rate = weather === 'monsoon' ? 4.4 : 2.6;
      state.wiperPhase += rate * cdt;
    } else if (Math.abs(Math.sin(state.wiperPhase)) > 0.04) {
      state.wiperPhase += 3.0 * cdt;
    }

    const sample = state.headSample;
    const doorsOpen = state.doorProgress > 0.05;
    state.doorInterlock = doorsOpen && state.notch > 0;

    // --- Pantograph / current collector spring-damper & contact-wire dynamics ---
    {
      const isTrolleyPole = spec.id === 'tk01' || spec.id === 'tk01a' || spec.id === 'tk01_sme' || spec.id === 'ts02';
      const reqUp = state.pantographTarget && !state.pantographDewired;
      const prevContact = state.pantographContact;
      const prevPos = state.pantographPos;
      // Static pneumatic/spring uplift presses past 1.0 against elastic overhead wire stop
      const subSteps = 3;
      const h = cdt / subSteps;
      const maxPos = state.pantographDewired ? 1.24 : 1.06;
      for (let k = 0; k < subSteps; k++) {
        let acc = 0;
        if (state.pantographDewired) {
          // Trolley retriever catches the sprung-up pole & softly pulls it down below wire level
          acc += (0.68 - state.pantographPos) * 5.2 - state.pantographVel * 2.4;
        } else if (reqUp) {
          // Real ~70 N static uplift toward 1.12; stiff damped catenary wire resists above 1.0
          acc += (1.12 - state.pantographPos) * 5.8 - state.pantographVel * 3.1;
          if (state.pantographPos > 1.0) {
            acc -= (state.pantographPos - 1.0) * 86.0 + state.pantographVel * 14.0;
          }
        } else {
          // Controlled spring descent onto cushioned roof stops
          acc += (0.0 - state.pantographPos) * 4.4 - state.pantographVel * 3.3;
        }
        state.pantographVel += acc * h;
        state.pantographPos += state.pantographVel * h;
        if (state.pantographPos < 0) {
          state.pantographPos = 0;
          if (state.pantographVel < -0.18) {
            state.pantographVel = -state.pantographVel * 0.14;
          } else {
            state.pantographVel = 0;
          }
        } else if (state.pantographPos > maxPos) {
          state.pantographPos = maxPos;
          state.pantographVel *= -0.18;
        }
      }

      // Realistic trolley-pole dewirement only on aggressive overspeeding through tight curves / jolts
      const absCurvPole = Math.abs(sample.curvature);
      const poleSpdKmh = Math.abs(state.speedMs) * 3.6;
      if (
        isTrolleyPole &&
        !state.pantographDewired &&
        prevContact &&
        ((absCurvPole > 0.023 && poleSpdKmh > 33) ||
          (absCurvPole > 0.019 && poleSpdKmh > 30 && state.joltIntensity > 1.15))
      ) {
        state.pantographDewired = true;
        // Centrifugal pull throws pole toward outside of curve (curvature > 0 turns right -> outside is left -1)
        state.pantographDewireSide = sample.curvature >= 0 ? -1 : 1;
        state.pantographTarget = false;
        state.pantographVel = 2.4;
        events.push({ type: 'spark_roof', intensity: 1.55, s: state.headS - 8.5 });
        this.pantoWarnTimer = 3.2;
        this.setAlert(state, 'Штанга сошла с провода! Снизьте скорость и нажмите P (З)', 'warn', 3.4, true);
      }

      // High-frequency sprung contact-shoe bounce (excited by rail jolts, catenary sag & airflow)
      const wireYNow = sample.wireY;
      if (this.lastWireY < 0) this.lastWireY = wireYNow;
      const wireDyRate = THREE.MathUtils.clamp((wireYNow - this.lastWireY) / Math.max(0.008, cdt), -3.5, 3.5);
      this.lastWireY = wireYNow;

      const absSpd = Math.abs(state.speedMs);
      if (state.pantographPos > 0.85) {
        const aeroFlutter =
          Math.sin(simTime * 13.7 + state.headS * 0.19) *
          Math.min(0.95, absSpd * 0.045) *
          (0.6 + sample.roughness * 0.9);
        const spanWave = Math.sin(state.headS * ((Math.PI * 2) / 32)) * Math.min(0.55, absSpd * 0.025);
        const bounceAcc =
          -state.pantographBounceM * 118.0 -
          this.pantoBounceVel * 11.5 -
          wireDyRate * 0.42 +
          aeroFlutter +
          spanWave;
        this.pantoBounceVel += bounceAcc * cdt;
        state.pantographBounceM += this.pantoBounceVel * cdt;
        // Catenary wire caps upward elastic uplift at +0.045 m
        if (state.pantographBounceM > 0.045) {
          state.pantographBounceM = 0.045;
          if (this.pantoBounceVel > 0) this.pantoBounceVel *= -0.22;
        } else if (state.pantographBounceM < -0.16) {
          state.pantographBounceM = -0.16;
          if (this.pantoBounceVel < 0) this.pantoBounceVel *= -0.2;
        }
      } else {
        state.pantographBounceM = THREE.MathUtils.lerp(state.pantographBounceM, 0, Math.min(1, cdt * 12));
        this.pantoBounceVel *= 0.6;
      }

      state.pantographContact =
        !state.pantographDewired && state.pantographPos >= 0.95 && state.pantographBounceM > -0.052;

      // Latch sounds (first wire touch or roof stow)
      if (!prevContact && state.pantographContact) {
        events.push({ type: 'panto_latch', intensity: 0.75 });
        if (state.notch > 0 || absSpd > 1.2 || weather === 'monsoon') {
          events.push({ type: 'spark_roof', intensity: state.notch > 0 ? 1.15 : 0.75, s: state.headS - 3.5 });
        }
      } else if (prevContact && !state.pantographContact) {
        // Load-break electric arc if dropping off wire under traction or bounce!
        if (state.notch > 0 || (reqUp && absSpd > 4.0)) {
          events.push({ type: 'spark_roof', intensity: state.notch > 0 ? 1.25 : 0.85, s: state.headS - 3.5 });
        }
      }
      if (prevPos > 0.025 && state.pantographPos <= 0.025 && !reqUp) {
        events.push({ type: 'panto_latch', intensity: 0.55 });
      }
      if (this.pantoWarnTimer > 0) this.pantoWarnTimer = Math.max(0, this.pantoWarnTimer - cdt);
    }

    // Service tram (СВ-04) telescoping tower & rail-grinder animations
    if (spec.isService) {
      const towerRate = 0.52;
      if (state.towerProgress < state.towerTarget) {
        state.towerProgress = Math.min(1, state.towerProgress + towerRate * cdt);
      } else if (state.towerProgress > state.towerTarget) {
        state.towerProgress = Math.max(0, state.towerProgress - towerRate * cdt);
      }
      const grindTarget = state.grinderOn ? 1 : 0;
      const grindRate = 1.65;
      if (state.grinderProgress < grindTarget) {
        state.grinderProgress = Math.min(1, state.grinderProgress + grindRate * cdt);
      } else if (state.grinderProgress > grindTarget) {
        state.grinderProgress = Math.max(0, state.grinderProgress - grindRate * cdt);
      }
      if (state.grinderOn && Math.abs(state.speedMs) * 3.6 > 22) {
        state.grinderOn = false;
        events.push({ type: 'grinder_autolift', intensity: 1 });
        this.setAlert(state, 'Скорость > 22 км/ч — шлифовка автоматически поднята', 'warn', 2.4, true);
      }
    } else {
      state.towerProgress = 0;
      state.grinderProgress = 0;
      state.grinderOn = false;
      state.towerSpeedCapped = false;
    }

    if (!state.pantographContact && state.grinderOn) {
      state.grinderOn = false;
    }
    state.grindingActive =
      Boolean(spec.isService) && state.pantographContact && state.grinderProgress > 0.65 && Math.abs(state.speedMs) > 0.55;

    // Effective rain grip penalty on worn rusty rails (sander/grinder restores grip on СВ-04!)
    const isWet = weather === 'monsoon';
    let tractionGrip = isWet ? 0.91 : 1.0;
    let brakeGrip = isWet ? 0.78 : 1.0;
    if (state.grinderProgress > 0.5) {
      tractionGrip = Math.max(tractionGrip, 0.99);
      brakeGrip = Math.max(brakeGrip, 0.93);
    }

    // Load factor from passengers
    const loadRatio = state.passengers / spec.capacity;
    const massFactor = 1 + loadRatio * 0.22;

    // Compute longitudinal acceleration (cap raised service tower to safe 12 km/h creep speed)
    const towerRaised = Boolean(spec.isService) && state.towerProgress > 0.08;
    const baseMaxKmh = towerRaised ? Math.min(spec.maxSpeedKmh, 12) : spec.maxSpeedKmh;
    const revCap = spec.isService ? 0.85 : 0.45;
    const maxSpeedMs = (baseMaxKmh * (state.reverser === -1 ? revCap : 1.0)) / 3.6;
    const absSpeed = Math.abs(state.speedMs);
    state.towerSpeedCapped = towerRaised && absSpeed * 3.6 > 10.2 && state.notch > 0;
    if (state.towerSpeedCapped) {
      this.setAlert(state, 'Вышка поднята — ограничение 12 км/ч [T]', 'warn', 1.8);
    }
    let accel = 0;
    let targetMotorLoad = 0;

    // Slope gravity component (positive pitch = uphill in +forward direction)
    const slopeAccel = -GRAVITY * Math.sin(sample.pitch);

    // Rolling + aerodynamic + curve + aged-track + grinder resistance
    const rollRes = 0.032 + sample.roughness * 0.022 + (state.grindingActive ? 0.085 : 0);
    const curveRes = Math.abs(sample.curvature) * absSpeed * 0.14;
    const aeroRes = 0.00055 * absSpeed * absSpeed;
    const totalDrag = (rollRes + curveRes + aeroRes) / massFactor;

    let effectiveNotch = state.notch;
    if (state.derailCooldown > 0) effectiveNotch = -4;
    if (doorsOpen && effectiveNotch > 0) effectiveNotch = 0;
    if (!state.pantographContact && effectiveNotch > 0) {
      effectiveNotch = 0;
      if (!state.pantographTarget && this.pantoWarnTimer <= 0) {
        this.pantoWarnTimer = 2.6;
        this.setAlert(
          state,
          state.pantographDewired
            ? 'Штанга сошла с провода! Снизьте скорость и нажмите P (З)'
            : 'Токоприёмник опущен — нет тяги! Нажмите P (З)',
          'warn',
          2.4,
          true
        );
      }
    }

    if (effectiveNotch > 0) {
      const notchFrac = [0, 0.28, 0.54, 0.8, 1.0][effectiveNotch];
      // Taper torque gently near max speed
      const dirSpeed = state.speedMs * state.reverser;
      const speedFrac = THREE.MathUtils.clamp(dirSpeed / maxSpeedMs, -0.5, 1.08);
      const torqueCurve = speedFrac < 0.55 ? 1.0 : Math.max(0.0, (1.06 - speedFrac) / 0.51);
      const traction = (spec.accelMs2 * notchFrac * torqueCurve * tractionGrip) / massFactor;
      accel += state.reverser * traction;
      targetMotorLoad = notchFrac * (0.4 + 0.6 * torqueCurve);
    } else if (effectiveNotch < 0) {
      const isEmerg = effectiveNotch === -4;
      const brakeFrac = isEmerg ? 1.0 : [0, 0.34, 0.66, 1.0][-effectiveNotch];
      const brakeMag =
        (isEmerg ? spec.emergencyBrakeMs2 : spec.serviceBrakeMs2) * brakeFrac * brakeGrip;
      if (absSpeed > 0.06) {
        accel += -Math.sign(state.speedMs) * brakeMag;
        targetMotorLoad = isEmerg ? 0.55 : brakeFrac * 0.28;
        if (isEmerg && absSpeed > 3.5 && Math.random() < cdt * 18) {
          events.push({ type: 'spark_wheel', intensity: 0.9, s: state.headS - 2.2 });
        }
      } else {
        // Holding brake holds cleanly against slope (including on Karna Bridge!)
        state.speedMs = 0;
      }
    }

    // Apply slope & drag
    if (absSpeed > 0.02 || Math.abs(slopeAccel + accel) > 0.05) {
      if (effectiveNotch < 0 && absSpeed <= 0.06) {
        // Locked by holding brake
        state.speedMs = 0;
      } else if ((doorsOpen || (towerRaised && effectiveNotch <= 0)) && absSpeed <= 0.15) {
        // Door-open or raised-tower automatic holding/outrigger brake (holds on Karna Bridge ramp!)
        state.speedMs = 0;
      } else {
        accel += slopeAccel;
        if (absSpeed > 0.01) {
          accel += -Math.sign(state.speedMs) * totalDrag;
        }
        const prevSpeed = state.speedMs;
        state.speedMs += accel * cdt;

        // Prevent brake/drag from flipping sign across zero unless slope overcomes it
        if (effectiveNotch < 0 && prevSpeed * state.speedMs <= 0) {
          state.speedMs = 0;
        } else if (
          effectiveNotch === 0 &&
          Math.abs(slopeAccel) < rollRes * 1.1 &&
          prevSpeed * state.speedMs < 0
        ) {
          state.speedMs = 0;
        }
      }
    }

    // Soft speed governor (enforce 12 km/h when tower is raised; СВ-04 gets fast bidirectional reverse!)
    const hardMax = towerRaised ? 12.2 / 3.6 : (spec.maxSpeedKmh + 4) / 3.6;
    const hardRevFrac = spec.isService ? 0.85 : 0.5;
    state.speedMs = THREE.MathUtils.clamp(state.speedMs, -hardMax * hardRevFrac, hardMax);

    // Жёсткий лимит участка (кольцо маршрута 14): плавно сбрасываем скорость к лимиту
    if (sample.enforceSpeedKmh !== undefined) {
      const capMs = sample.enforceSpeedKmh / 3.6;
      const absV = Math.abs(state.speedMs);
      if (absV > capMs) state.speedMs = Math.sign(state.speedMs) * Math.max(capMs, absV - 2.0 * cdt);
    }

    // Same-track AI tram collision guard (disabled while diverging on open turnout connector)
    if (!this.track.isOpen && sameTrackAiS.length > 0 && state.speedMs > 0) {
      for (const aiS of sameTrackAiS) {
        const gap = this.track.forwardDist(state.headS, aiS);
        // Only check trams truly ahead within 28m (and not on the opposite side of dogbone)
        if (gap > 2 && gap < 26) {
          const safeGap = 18;
          if (gap < safeGap) {
            state.speedMs = Math.min(state.speedMs, Math.max(0, (gap - 13) * 0.5));
            this.setAlert(state, 'Впереди попутный трамвай — снизьте скорость', 'warn', 1.8);
          }
        }
      }
    }

    // Integrate arc position
    const ds = state.speedMs * cdt;
    state.headS = this.track.wrapS(state.headS + ds);
    state.distanceM += Math.abs(ds);

    // Rail-grinder shoe physically smooths worn rails & showers warm sparks
    if (state.grindingActive && Math.abs(ds) > 0.005) {
      const midS = this.track.wrapS(state.headS - spec.lengthM * 0.5);
      const removed = this.track.repairRoughness(midS, 2.2, Math.max(0.45, 1 - 1.15 * cdt));
      state.metersGround += Math.abs(ds);
      this.grinderScoreAccum += Math.abs(ds) * (removed > 0.002 ? 0.65 : 0.2);
      if (this.grinderScoreAccum >= 1) {
        const pts = Math.floor(this.grinderScoreAccum);
        state.score += pts;
        this.grinderScoreAccum -= pts;
      }
      this.grinderSparkTimer -= cdt;
      if (this.grinderSparkTimer <= 0) {
        this.grinderSparkTimer = 0.065;
        events.push({ type: 'grinder_spark', intensity: Math.min(1, Math.abs(state.speedMs) / 4) });
      }
    }

    // Lap detection (only on closed main routes, crossing spawnU going forward after at least 400m)
    const spawnS = this.track.wrapS(route.spawnU * this.track.totalLength);
    if (!this.track.isOpen && state.distanceM > 400 && ds > 0) {
      const prevRel = this.track.signedDist(spawnS, this.lastHeadS);
      const currRel = this.track.signedDist(spawnS, state.headS);
      if (prevRel < 0 && currRel >= 0 && Math.abs(currRel - prevRel) < 50) {
        state.laps += 1;
        state.score += 150;
        events.push({ type: 'lap', intensity: 1 });
        this.setAlert(state, `Круг ${state.laps} завершён! +150 очков`, 'good', 4.0, true);
      }
    }
    this.lastHeadS = state.headS;

    // Refresh head sample
    this.track.sample(state.headS, state.headSample);

    // Smooth motor load
    state.motorLoad = THREE.MathUtils.lerp(state.motorLoad, targetMotorLoad, Math.min(1, cdt * 6));

    // Pitch & roll body bounce from accel/braking and rough track
    const targetPitchBounce = THREE.MathUtils.clamp(-accel * 0.0045, -0.014, 0.014);
    state.pitchBounce = THREE.MathUtils.lerp(state.pitchBounce, targetPitchBounce, Math.min(1, cdt * 8));

    const dyDelta = Math.abs(state.headSample.dy - this.lastRawDy) / Math.max(cdt, 0.016);
    this.lastRawDy = state.headSample.dy;
    const speedKmh = Math.abs(state.speedMs) * 3.6;
    const speedFactor = THREE.MathUtils.clamp(speedKmh / 32, 0, 1.4);

    // Jolt decay + continuous aged-rail vibration
    const targetJolt =
      (state.headSample.roughness * 0.35 + dyDelta * 1.4) * speedFactor * speedFactor;
    state.joltIntensity = Math.max(
      state.joltIntensity * Math.exp(-cdt * 7.5),
      Math.min(1.3, targetJolt)
    );
    state.rollBounce = THREE.MathUtils.lerp(
      state.rollBounce,
      Math.sin(simTime * (4.5 + speedFactor * 3.2)) *
        0.007 *
        state.headSample.roughness *
        speedFactor,
      Math.min(1, cdt * 6)
    );

    // Per-bogie rail joint clacks & bridge expansion-joint clanks!
    const offsets = getBogieOffsets(spec.id);
    for (let i = 0; i < offsets.length; i++) {
      const bs = this.track.wrapS(state.headS - offsets[i]);
      const bsmp = this.track.sample(bs, this.scratchSample);
      if (bsmp.jointIndex !== this.lastJointIndices[i]) {
        this.lastJointIndices[i] = bsmp.jointIndex;
        if (speedKmh > 2.0) {
          const intensity = THREE.MathUtils.clamp(
            (speedKmh / 30) * (0.55 + bsmp.roughness * 0.7),
            0.12,
            1.2
          );
          events.push({ type: 'joint', intensity, bogieIndex: i, s: bs });
          if (i === 0) {
            state.joltIntensity = Math.min(1.4, state.joltIntensity + intensity * 0.28);
            if (state.pantographContact) {
              this.pantoBounceVel -= intensity * (0.34 + speedKmh * 0.014);
            }
          }
          // Occasional spark on rusty degraded joints (only when collector touches wire!)
          if (state.pantographContact && bsmp.roughness > 0.62 && speedKmh > 18 && Math.random() < (isWet ? 0.45 : 0.22)) {
            events.push({ type: 'spark_roof', intensity: 0.75, s: state.headS - 3.5 });
          }
        }
      }

      // River bridge heavy steel expansion joints (at x = ±130, ±66, 0 on all 3 bridges)
      if (bsmp.surface === 'bridge' && speedKmh > 2.5) {
        const expIdx = Math.round((bsmp.basePos.x + 132) / 66);
        if (this.lastExpansionSide[i] !== expIdx) {
          this.lastExpansionSide[i] = expIdx;
          events.push({
            type: 'expansion',
            intensity: THREE.MathUtils.clamp(speedKmh / 28, 0.25, 1.15),
            bogieIndex: i,
            s: bs,
          });
          if (i === 0) {
            state.joltIntensity = Math.min(1.3, state.joltIntensity + 0.32);
            if (state.pantographContact) {
              this.pantoBounceVel -= 0.48 + speedKmh * 0.012;
            }
          }
        }
      }
    }

    // Periodic overhead wire sparks in monsoon rain or curves (only when touching wire!)
    this.sparkTimer -= cdt;
    if (
      state.pantographContact &&
      this.sparkTimer <= 0 &&
      speedKmh > 10 &&
      (state.notch > 0 || isWet || Math.abs(sample.curvature) > 0.015)
    ) {
      this.sparkTimer = isWet ? 0.9 + Math.random() * 1.8 : 2.6 + Math.random() * 4.5;
      if (Math.random() < (isWet ? 0.75 : 0.45)) {
        events.push({ type: 'spark_roof', intensity: isWet ? 1.0 : 0.65, s: state.headS - 3.6 });
      }
    }

    // Curve flange squeal
    const absCurv = Math.abs(sample.curvature);
    const targetSqueal =
      absCurv > 0.011 && speedKmh > 7
        ? THREE.MathUtils.clamp(((absCurv - 0.011) / 0.018) * (speedKmh / 24), 0, 1) *
          (isWet ? 0.45 : 1.0)
        : 0;
    state.squeal = THREE.MathUtils.lerp(state.squeal, targetSqueal, Math.min(1, cdt * 5));

    // Speed limit check & severe rough-track warning
    state.overspeedKmh = Math.max(0, speedKmh - sample.speedLimit);
    if (state.overspeedKmh > 5) {
      this.overspeedTimer += cdt;
      state.comfort = Math.max(0, state.comfort - state.overspeedKmh * 0.14 * cdt);
      if (this.overspeedTimer > 2.2) {
        this.overspeedTimer = 0;
        this.setAlert(
          state,
          `Превышение скорости! Лимит ${sample.speedLimit} км/ч`,
          'warn',
          2.2
        );
      }
      // Severe overspeed on badly broken curve -> safety brake
      if (state.overspeedKmh > 18 && sample.roughness > 0.65 && absCurv > 0.012) {
        state.derailCooldown = 3.2;
        state.notch = -4;
        state.comfort = Math.max(0, state.comfort - 15);
        state.score = Math.max(0, state.score - 50);
        events.push({ type: 'derail_warn', intensity: 1 });
        this.setAlert(
          state,
          'Опасная раскачка на битых рельсах! Экстренное торможение',
          'danger',
          3.4,
          true
        );
      }
    } else {
      this.overspeedTimer = 0;
      if (speedKmh > 3) {
        state.comfort = Math.min(100, state.comfort + 0.35 * cdt);
      }
    }

    // Traffic signals check (only on closed main street routes; never on turnout connectors or in parks/forest!)
    state.redSignalDist = -1;
    if (!this.track.isOpen) for (const sig of route.signals) {
      const sigS = sig.s ?? 0;
      const d = this.track.signedDist(state.headS, sigS);
      const aspect = getSignalAspect(sig.cycleSec, sig.phaseSec, simTime);
      if (aspect === 'red') {
        if (d > 2 && d < 65) {
          state.redSignalDist = d;
        }
        if (d < 0 && d > -3.5 && state.speedMs > 1.2 && this.lastRedSignalId !== sig.id) {
          this.lastRedSignalId = sig.id;
          if (!(spec.isService && state.beaconsOn)) {
            state.score = Math.max(0, state.score - 30);
            events.push({ type: 'red_light', intensity: 1 });
            this.setAlert(state, 'Проезд на красный сигнал! −30 очков', 'danger', 2.8, true);
          }
        }
      } else if (this.lastRedSignalId === sig.id && Math.abs(d) > 20) {
        this.lastRedSignalId = '';
      }
    }

    // Stop & boarding logic (paused while traversing an inter-route connecting turnout)
    const nextStop = this.track.isOpen ? undefined : route.stops[state.nextStopIndex];
    if (this.track.isOpen) {
      state.distToNextStop = Math.max(0, this.track.totalLength - state.headS);
    }
    if (nextStop) {
      const idealHead = this.track.wrapS((nextStop.s ?? 0) + spec.lengthM * 0.36);
      const signedToStop = this.track.signedDist(state.headS, idealHead);
      const fwdToStop = this.track.forwardDist(state.headS, idealHead);
      state.distToNextStop = Math.abs(signedToStop) < 35 ? signedToStop : fwdToStop;

      const tolerance = spec.lengthM > 16 ? 14.5 : 11.0;
      const inZone = Math.abs(signedToStop) <= tolerance;

      if (inZone && state.doorProgress > 0.65 && !state.stopServed && Math.abs(state.speedMs) < 0.35) {
        if (!state.boarding) {
          state.boarding = true;
          state.boardingProgress = 0;
          this.appliedBoardFrac = 0;
          this.pendingAlight = spec.isService
            ? Math.min(Math.max(0, state.passengers - 1), Math.floor(Math.random() * 3))
            : Math.min(
                state.passengers,
                Math.floor(state.passengers * (0.2 + Math.random() * 0.38))
              );
          const room = spec.capacity - (state.passengers - this.pendingAlight);
          this.pendingBoard = spec.isService
            ? Math.min(room, 1 + Math.floor(Math.random() * 3))
            : Math.min(
                room,
                Math.max(2, Math.round(nextStop.busyness * (0.7 + Math.random() * 0.85)))
              );
          this.boardingDuration = 2.0 + Math.min(2.6, (this.pendingAlight + this.pendingBoard) * 0.12);
        } else {
          const openCount = Math.max(
            1,
            state.doorProgresses.filter((p) => p > 0.65).length
          );
          const doorRateMul =
            0.55 + 0.45 * (openCount / Math.max(1, state.doorCount));
          state.boardingProgress = Math.min(
            1,
            state.boardingProgress + (cdt * doorRateMul) / this.boardingDuration
          );
          const deltaFrac = state.boardingProgress - this.appliedBoardFrac;
          if (deltaFrac > 0.08 || state.boardingProgress >= 1) {
            const prevStep = this.appliedBoardFrac;
            const currStep = state.boardingProgress;
            const alighted =
              Math.round(this.pendingAlight * currStep) -
              Math.round(this.pendingAlight * prevStep);
            const boarded =
              Math.round(this.pendingBoard * currStep) -
              Math.round(this.pendingBoard * prevStep);
            state.passengers = THREE.MathUtils.clamp(
              state.passengers - alighted + boarded,
              0,
              spec.capacity
            );
            state.totalCarried += boarded;
            this.appliedBoardFrac = currStep;
          }
          if (state.boardingProgress >= 1) {
            state.boarding = false;
            state.stopServed = true;
            state.stopsServed += 1;
            const precision = Math.abs(signedToStop) < 3.5 ? 25 : 10;
            const pts = 50 + this.pendingBoard * 4 + precision;
            state.score += pts;
            events.push({ type: 'boarding_done', intensity: 1 });
            this.setAlert(
              state,
              spec.isService
                ? `${nextStop.name}: осмотр выполнен (бригада ${state.passengers}) · +${pts}`
                : `${nextStop.name}: −${this.pendingAlight} / +${this.pendingBoard} пасс. · +${pts}`,
              'good',
              3.4,
              true
            );
          }
        }
      } else if (state.boarding && state.doorProgress < 0.5) {
        // Player closed doors early mid-boarding
        state.boarding = false;
        this.setAlert(state, 'Посадка прервана — двери закрыты раньше', 'warn', 2.0, true);
      }

      // Advance to next stop after serving and closing doors
      if (state.stopServed && state.doorState === 'closed' && state.doorProgress <= 0.02) {
        state.nextStopIndex = (state.nextStopIndex + 1) % route.stops.length;
        state.stopServed = false;
        state.boardingProgress = 0;
      } else if (!state.stopServed && signedToStop < -(tolerance + 10) && signedToStop > -90) {
        // Service tram skips regular commuter stops without penalty
        if (!spec.isService) {
          state.score = Math.max(0, state.score - 20);
          events.push({ type: 'stop_missed', intensity: 1 });
          this.setAlert(state, `Пропущена остановка: ${nextStop.name} (−20)`, 'warn', 2.6, true);
        }
        state.nextStopIndex = (state.nextStopIndex + 1) % route.stops.length;
        state.boarding = false;
        state.boardingProgress = 0;
      }
    }

    // Active emergency dispatch repair loop for СВ-04 (Служебный)
    state.repairing = false;
    state.repairType = null;
    if (spec.isService && state.activeIncident) {
      const inc = state.activeIncident;
      state.distToIncident = this.computeIncidentDist(state.headS, inc);
      const inRepairZone = Math.abs(state.distToIncident) <= 11.5;
      const stopped = Math.abs(state.speedMs) < 0.45;
      const ready =
        inRepairZone &&
        stopped &&
        (inc.type === 'wire' ? state.towerProgress > 0.85 : state.doorProgress > 0.65);

      if (ready) {
        state.repairing = true;
        state.repairType = inc.type;
        inc.progress = Math.min(1, inc.progress + cdt / inc.duration);
        this.repairSparkTimer -= cdt;
        if (this.repairSparkTimer <= 0) {
          this.repairSparkTimer = inc.type === 'debris' ? 0.55 : 0.16;
          events.push({ type: 'repair_spark', intensity: 1, faultType: inc.type, s: inc.s });
        }

        if (inc.progress >= 1) {
          if (inc.type === 'rail') {
            this.track.repairRoughness(inc.s, 14, 0.22);
          }
          const beaconBonus = state.beaconsOn ? 30 : 0;
          const floodBonus =
            state.floodlightOn && (weather === 'dusk' || weather === 'monsoon') ? 25 : 0;
          const pts = 180 + beaconBonus + floodBonus;
          state.score += pts;
          state.repairsCompleted += 1;
          state.comfort = Math.min(100, state.comfort + 8);
          state.repairing = false;
          state.repairType = null;
          events.push({ type: 'repair_done', intensity: 1, faultType: inc.type });

          const bonusTxt =
            beaconBonus + floodBonus > 0 ? ` (бонус +${beaconBonus + floodBonus})` : '';
          this.setAlert(
            state,
            `Устранено: ${inc.title} · +${pts}${bonusTxt}`,
            'good',
            4.0,
            true
          );

          // Return to calm patrol; next single call arrives after 95–165 s
          state.activeIncident = null;
          state.upcomingIncident = null;
          state.distToIncident = 0;
          state.incidentCooldown = 95 + Math.random() * 70;
        }
      }
      state.conesDeployed =
        state.repairing || (stopped && state.towerProgress > 0.5) || (inRepairZone && stopped && state.doorProgress > 0.4);
    } else if (spec.isService) {
      const stopped = Math.abs(state.speedMs) < 0.45;
      state.conesDeployed = stopped && state.towerProgress > 0.5;
      state.distToIncident = 0;
      if (!this.track.isOpen) {
        state.incidentCooldown = Math.max(0, state.incidentCooldown - cdt);
        if (state.incidentCooldown <= 0) {
          const nextInc = this.spawnIncident(route, state.headS, 480, 950);
          state.activeIncident = nextInc;
          state.upcomingIncident = null;
          state.distToIncident = this.computeIncidentDist(state.headS, nextInc);
          events.push({ type: 'incident_new', intensity: 1, faultType: nextInc.type });
          this.setAlert(
            state,
            `Вызов: ${nextInc.title} (${nextInc.location}, ~${Math.round(state.distToIncident)} м)`,
            'warn',
            4.5,
            true
          );
        }
      }
    } else {
      state.conesDeployed = false;
      state.distToIncident = 0;
    }

    return events;
  }
}
