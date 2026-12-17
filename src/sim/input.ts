export interface InputCallbacks {
  onNotchStep: (delta: number) => void;
  onNeutral: () => void;
  onEmergency: () => void;
  onToggleReverser: () => void;
  onToggleDoors: () => void;
  onToggleDoor: (doorIndex: number) => void;
  onBell: () => void;
  onToggleLights: () => void;
  onToggleSalonLight: () => void;
  onToggleWipers: () => void;
  onTogglePantograph: () => void;
  onCycleCamera: () => void;
  onSetCamera: (idx: number) => void;
  onToggleFreeCam: () => void;
  onCycleWeather: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onToggleHelp: () => void;
  onToggleHud: () => void;
  onToggleTower: () => void;
  onToggleGrinder: () => void;
  onToggleBeacons: () => void;
  onToggleFloodlight: () => void;
  onToggleFreeDrive: () => void;
  onToggleSwitch: () => void;
}

/** Fallback mapping from `e.key` (EN/RU) when `e.code` is missing or non-standard */
const KEY_FALLBACK_TO_CODE: Record<string, string> = {
  w: 'KeyW',
  ц: 'KeyW',
  s: 'KeyS',
  ы: 'KeyS',
  x: 'KeyX',
  ч: 'KeyX',
  r: 'KeyR',
  к: 'KeyR',
  e: 'KeyE',
  у: 'KeyE',
  f: 'KeyF',
  а: 'KeyF',
  g: 'KeyG',
  п: 'KeyG',
  b: 'KeyB',
  и: 'KeyB',
  l: 'KeyL',
  д: 'KeyL',
  j: 'KeyJ',
  о: 'KeyJ',
  k: 'KeyK',
  л: 'KeyK',
  p: 'KeyP',
  з: 'KeyP',
  c: 'KeyC',
  с: 'KeyC',
  v: 'KeyV',
  м: 'KeyV',
  m: 'KeyM',
  ь: 'KeyM',
  u: 'KeyU',
  г: 'KeyU',
  h: 'KeyH',
  р: 'KeyH',
  i: 'KeyI',
  ш: 'KeyI',
  n: 'KeyN',
  т: 'KeyN',
  f1: 'F1',
  t: 'KeyT',
  е: 'KeyT',
  z: 'KeyZ',
  я: 'KeyZ',
  q: 'KeyQ',
  й: 'KeyQ',
  o: 'KeyO',
  щ: 'KeyO',
  y: 'KeyY',
  н: 'KeyY',
  a: 'KeyA',
  ф: 'KeyA',
  d: 'KeyD',
  в: 'KeyD',
  '0': 'Digit0',
  '1': 'Digit1',
  '2': 'Digit2',
  '3': 'Digit3',
  '4': 'Digit4',
  '5': 'Digit5',
  '6': 'Digit6',
  '7': 'Digit7',
  '8': 'Digit8',
  '9': 'Digit9',
  ' ': 'Space',
  escape: 'Escape',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
};

function resolveCode(e: KeyboardEvent): string {
  const k = e.key?.toLowerCase() ?? '';
  // Guarantee C / Cyrillic С always switches cameras (even on remapped/non-standard codes, without hijacking KeyS brake)
  if (k === 'c' || (k === 'с' && e.code !== 'KeyS')) {
    return 'KeyC';
  }
  if (k === 'f' || k === 'а') {
    return 'KeyF';
  }
  if (e.code && e.code !== 'Unidentified') {
    if (e.code.startsWith('Numpad') && e.code.length === 7) {
      const digit = e.code[6];
      if (digit >= '0' && digit <= '9') return `Digit${digit}`;
    }
    return e.code;
  }
  return KEY_FALLBACK_TO_CODE[k] ?? '';
}

export class InputController {
  public keysDown = new Set<string>();
  public isDragging = false;
  public dragDeltaX = 0;
  public dragDeltaY = 0;
  public wheelDelta = 0;
  private lastX = 0;
  private lastY = 0;
  private repeatTimer = 0;
  private repeatDir = 0;
  private active = false;
  private freeCamMode = false;
  private freeDriveMode = false;

  constructor(private canvas: HTMLCanvasElement, private cb: InputCallbacks) {
    window.addEventListener('keydown', this.handleKeyDown, { capture: true, passive: false });
    window.addEventListener('keyup', this.handleKeyUp, { capture: true });
    window.addEventListener('blur', this.handleBlur);
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.keysDown.clear();
      this.repeatDir = 0;
    }
  }

  public setFreeCamMode(enabled: boolean): void {
    this.freeCamMode = enabled;
    this.repeatDir = 0;
    this.repeatTimer = 0;
  }

  public setFreeDriveMode(enabled: boolean): void {
    this.freeDriveMode = enabled;
    this.repeatDir = 0;
    this.repeatTimer = 0;
  }

  public update(dt: number): void {
    if (!this.active || this.freeCamMode || this.freeDriveMode) return;
    const up = this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp');
    const down = this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown');
    const dir = up && !down ? 1 : down && !up ? -1 : 0;

    if (dir === 0) {
      this.repeatDir = 0;
      this.repeatTimer = 0;
      return;
    }
    if (dir !== this.repeatDir) {
      this.repeatDir = dir;
      this.repeatTimer = 0.28; // initial hold delay after keydown press
    } else {
      this.repeatTimer -= dt;
      if (this.repeatTimer <= 0) {
        this.repeatTimer = 0.14;
        this.cb.onNotchStep(dir);
      }
    }
  }

  public consumeDrag(): { dx: number; dy: number; wheel: number } {
    const res = { dx: this.dragDeltaX, dy: this.dragDeltaY, wheel: this.wheelDelta };
    this.dragDeltaX = 0;
    this.dragDeltaY = 0;
    this.wheelDelta = 0;
    return res;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const isCtrlKey = e.code === 'ControlLeft' || e.code === 'ControlRight';
    if ((e.ctrlKey && !(this.freeCamMode && isCtrlKey)) || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    const code = resolveCode(e);
    if (!code) return;

    if (code === 'Escape') {
      if (!e.repeat) {
        e.preventDefault();
        this.cb.onTogglePause();
      }
      return;
    }

    // Toggle GUI visibility (I / F1 / RU ш) in gameplay and menu preview (never while typing in inputs)
    if (code === 'KeyI' || code === 'F1') {
      e.preventDefault();
      if (!e.repeat) {
        this.cb.onToggleHud();
      }
      return;
    }

    // Camera switching works at all times (playing, live menu preview, and pause)!
    if (!e.repeat) {
      switch (code) {
        case 'KeyC':
        case 'KeyV':
          e.preventDefault();
          this.cb.onCycleCamera();
          return;
        case 'Digit1':
          e.preventDefault();
          this.cb.onSetCamera(0);
          return;
        case 'Digit2':
          e.preventDefault();
          this.cb.onSetCamera(1);
          return;
        case 'Digit3':
          e.preventDefault();
          this.cb.onSetCamera(2);
          return;
        case 'Digit4':
          e.preventDefault();
          this.cb.onSetCamera(3);
          return;
        case 'Digit5':
          e.preventDefault();
          this.cb.onSetCamera(4);
          return;
        case 'KeyF':
        case 'Digit0':
          if (this.active) {
            e.preventDefault();
            this.cb.onToggleFreeCam();
          }
          return;
      }
    }

    if (!this.active) return;

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    this.keysDown.add(code);
    if (e.repeat) return;

    // While flying in free camera mode, intercept flight & FOV keys so tram stays untouched!
    if (this.freeCamMode) {
      if (
        code === 'Minus' ||
        code === 'Equal' ||
        code === 'NumpadSubtract' ||
        code === 'NumpadAdd' ||
        code === 'BracketLeft' ||
        code === 'BracketRight' ||
        code === 'Backspace'
      ) {
        e.preventDefault();
        return;
      }
      if (
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'KeyQ' ||
        code === 'KeyE' ||
        code === 'Space' ||
        code === 'ShiftLeft' ||
        code === 'ShiftRight' ||
        code === 'ControlLeft' ||
        code === 'ControlRight'
      ) {
        return;
      }
    }

    // While in СВ-04 road-rail free-roam mode, use smooth WASD/Arrows driving instead of discrete notch steps
    if (this.freeDriveMode) {
      if (
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'Space'
      ) {
        return;
      }
    }

    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        this.cb.onNotchStep(1);
        this.repeatDir = 1;
        this.repeatTimer = 0.3;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.cb.onNotchStep(-1);
        this.repeatDir = -1;
        this.repeatTimer = 0.3;
        break;
      case 'KeyX':
        this.cb.onNeutral();
        break;
      case 'Space':
        this.cb.onEmergency();
        break;
      case 'KeyR':
        this.cb.onToggleReverser();
        break;
      case 'KeyE':
        this.cb.onToggleDoors();
        break;
      case 'Digit6':
        this.cb.onToggleDoor(0);
        break;
      case 'Digit7':
        this.cb.onToggleDoor(1);
        break;
      case 'Digit8':
        this.cb.onToggleDoor(2);
        break;
      case 'Digit9':
        this.cb.onToggleDoor(3);
        break;
      case 'KeyG':
      case 'KeyB':
        this.cb.onBell();
        break;
      case 'KeyL':
        this.cb.onToggleLights();
        break;
      case 'KeyJ':
        this.cb.onToggleSalonLight();
        break;
      case 'KeyY':
        this.cb.onToggleSwitch();
        break;
      case 'KeyK':
        this.cb.onToggleWipers();
        break;
      case 'KeyP':
        this.cb.onTogglePantograph();
        break;
      case 'KeyM':
        this.cb.onCycleWeather();
        break;
      case 'KeyU':
        this.cb.onToggleMute();
        break;
      case 'KeyH':
        this.cb.onToggleHelp();
        break;
      case 'KeyT':
        this.cb.onToggleTower();
        break;
      case 'KeyZ':
        this.cb.onToggleGrinder();
        break;
      case 'KeyQ':
        this.cb.onToggleBeacons();
        break;
      case 'KeyO':
        this.cb.onToggleFloodlight();
        break;
      case 'KeyN':
        this.cb.onToggleFreeDrive();
        break;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const code = resolveCode(e);
    if (code) this.keysDown.delete(code);
  };

  private handleBlur = (): void => {
    this.keysDown.clear();
    this.isDragging = false;
    this.repeatDir = 0;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.isDragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    window.focus();
    this.canvas.focus({ preventScroll: true });
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    this.dragDeltaX += e.clientX - this.lastX;
    this.dragDeltaY += e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  };

  private handlePointerUp = (): void => {
    this.isDragging = false;
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.active) return;
    e.preventDefault();
    this.wheelDelta += e.deltaY;
  };
}
