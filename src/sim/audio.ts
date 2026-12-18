import type { PlayerSimState, ServiceFaultType, SoundProfile, WeatherId } from '../types';

export class TramAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private unlocked = false;

  private noiseBuffer: AudioBuffer | null = null;

  // Continuous nodes
  private motorOsc1: OscillatorNode | null = null;
  private motorOsc2: OscillatorNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  private motorGain: GainNode | null = null;

  private mgOsc: OscillatorNode | null = null;
  private mgGain: GainNode | null = null;

  private rollFilter: BiquadFilterNode | null = null;
  private rollGain: GainNode | null = null;

  private bridgeFilter: BiquadFilterNode | null = null;
  private bridgeGain: GainNode | null = null;

  private squealFilter: BiquadFilterNode | null = null;
  private squealGain: GainNode | null = null;

  private brakeFilter: BiquadFilterNode | null = null;
  private brakeGain: GainNode | null = null;

  private grinderFilter: BiquadFilterNode | null = null;
  private grinderGain: GainNode | null = null;

  private rainGain: GainNode | null = null;
  private cityGain: GainNode | null = null;

  private profile: SoundProfile = 'vintage';
  private hornSend: GainNode | null = null;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(mute ? 0 : 0.42, this.ctx.currentTime, 0.06);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.unlocked = true;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.master = master;

      // Shared 2.5s white noise buffer
      const len = Math.floor(ctx.sampleRate * 2.5);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Traction motor oscillators
      this.motorOsc1 = ctx.createOscillator();
      this.motorOsc2 = ctx.createOscillator();
      this.motorOsc1.type = 'sawtooth';
      this.motorOsc2.type = 'triangle';
      this.motorFilter = ctx.createBiquadFilter();
      this.motorFilter.type = 'bandpass';
      this.motorFilter.Q.value = 2.4;
      this.motorGain = ctx.createGain();
      this.motorGain.gain.value = 0;
      this.motorOsc1.connect(this.motorFilter);
      this.motorOsc2.connect(this.motorFilter);
      this.motorFilter.connect(this.motorGain);
      this.motorGain.connect(master);
      this.motorOsc1.start();
      this.motorOsc2.start();

      // Auxiliary compressor / converter idle hum
      this.mgOsc = ctx.createOscillator();
      this.mgOsc.type = 'triangle';
      this.mgOsc.frequency.value = 166;
      const mgFilt = ctx.createBiquadFilter();
      mgFilt.type = 'lowpass';
      mgFilt.frequency.value = 420;
      this.mgGain = ctx.createGain();
      this.mgGain.gain.value = 0;
      this.mgOsc.connect(mgFilt);
      mgFilt.connect(this.mgGain);
      this.mgGain.connect(master);
      this.mgOsc.start();

      // Rolling rail rumble
      const rollSrc = this.makeLoopNoise(ctx);
      this.rollFilter = ctx.createBiquadFilter();
      this.rollFilter.type = 'lowpass';
      this.rollFilter.frequency.value = 180;
      this.rollGain = ctx.createGain();
      this.rollGain.gain.value = 0;
      rollSrc.connect(this.rollFilter);
      this.rollFilter.connect(this.rollGain);
      this.rollGain.connect(master);
      rollSrc.start();

      // Hollow metallic bridge deck resonance
      const brSrc = this.makeLoopNoise(ctx);
      this.bridgeFilter = ctx.createBiquadFilter();
      this.bridgeFilter.type = 'bandpass';
      this.bridgeFilter.frequency.value = 135;
      this.bridgeFilter.Q.value = 3.6;
      this.bridgeGain = ctx.createGain();
      this.bridgeGain.gain.value = 0;
      brSrc.connect(this.bridgeFilter);
      this.bridgeFilter.connect(this.bridgeGain);
      this.bridgeGain.connect(master);
      brSrc.start();

      // Curve flange squeal
      const sqSrc = this.makeLoopNoise(ctx);
      this.squealFilter = ctx.createBiquadFilter();
      this.squealFilter.type = 'bandpass';
      this.squealFilter.frequency.value = 2650;
      this.squealFilter.Q.value = 18;
      this.squealGain = ctx.createGain();
      this.squealGain.gain.value = 0;
      sqSrc.connect(this.squealFilter);
      this.squealFilter.connect(this.squealGain);
      this.squealGain.connect(master);
      sqSrc.start();

      // Brake screech / hiss
      const bkSrc = this.makeLoopNoise(ctx);
      this.brakeFilter = ctx.createBiquadFilter();
      this.brakeFilter.type = 'bandpass';
      this.brakeFilter.frequency.value = 1150;
      this.brakeFilter.Q.value = 2.8;
      this.brakeGain = ctx.createGain();
      this.brakeGain.gain.value = 0;
      bkSrc.connect(this.brakeFilter);
      this.brakeFilter.connect(this.brakeGain);
      this.brakeGain.connect(master);
      bkSrc.start();

      // СВ-04 rail-grinder & sanding shoe raspy hiss
      const grSrc = this.makeLoopNoise(ctx);
      this.grinderFilter = ctx.createBiquadFilter();
      this.grinderFilter.type = 'bandpass';
      this.grinderFilter.frequency.value = 1850;
      this.grinderFilter.Q.value = 1.9;
      this.grinderGain = ctx.createGain();
      this.grinderGain.gain.value = 0;
      grSrc.connect(this.grinderFilter);
      this.grinderFilter.connect(this.grinderGain);
      this.grinderGain.connect(master);
      grSrc.start();

      // Monsoon rain wash
      const rainSrc = this.makeLoopNoise(ctx);
      const rainFilt = ctx.createBiquadFilter();
      rainFilt.type = 'bandpass';
      rainFilt.frequency.value = 1800;
      rainFilt.Q.value = 0.65;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSrc.connect(rainFilt);
      rainFilt.connect(this.rainGain);
      this.rainGain.connect(master);
      rainSrc.start();

      // Subtle warm Karnapur street ambience
      const citySrc = this.makeLoopNoise(ctx);
      const cityFilt = ctx.createBiquadFilter();
      cityFilt.type = 'lowpass';
      cityFilt.frequency.value = 260;
      this.cityGain = ctx.createGain();
      this.cityGain.gain.value = 0.04;
      citySrc.connect(cityFilt);
      cityFilt.connect(this.cityGain);
      this.cityGain.connect(master);
      citySrc.start();
    } catch {
      // Ignore blocked audio contexts
    }
  }

  private makeLoopNoise(ctx: AudioContext): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    return src;
  }

  public setProfile(profile: SoundProfile): void {
    this.profile = profile;
    if (!this.motorOsc1 || !this.motorOsc2) return;
    if (profile === 'service') {
      this.motorOsc1.type = 'sawtooth';
      this.motorOsc2.type = 'triangle';
    } else if (profile === 'ao88') {
      this.motorOsc1.type = 'sawtooth';
      this.motorOsc2.type = 'square';
    } else if (profile === 'tisu') {
      this.motorOsc1.type = 'triangle';
      this.motorOsc2.type = 'sawtooth';
    } else {
      this.motorOsc1.type = 'sawtooth';
      this.motorOsc2.type = 'triangle';
    }
  }

  /** Rapidly fade out every continuous driving & ambient channel (used when returning to depot menu or pausing) */
  public silenceAll(fadeSec = 0.05): void {
    if (!this.ctx || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const nodes = [
      this.motorGain,
      this.mgGain,
      this.rollGain,
      this.bridgeGain,
      this.squealGain,
      this.brakeGain,
      this.grinderGain,
      this.rainGain,
      this.cityGain,
    ];
    for (const g of nodes) {
      if (!g) continue;
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0, now, fadeSec);
    }
  }

  public update(state: PlayerSimState | null, weather: WeatherId, inMenu: boolean): void {
    if (!this.ctx || !this.unlocked || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    if (!state || inMenu) {
      this.silenceAll(0.08);
      return;
    }

    const rainTarget = weather === 'monsoon' ? 0.14 : 0;
    this.rainGain?.gain.setTargetAtTime(rainTarget, now, 0.25);
    this.cityGain?.gain.setTargetAtTime(0.045, now, 0.25);

    const speed = Math.abs(state.speedMs);
    const speedFrac = Math.min(1.4, speed / 12);

    // Traction motor whine tuned per tram
    let baseFreq = 62;
    let spanFreq = 260;
    let ratio2 = 1.5;
    let gainScale = 0.08;
    if (this.profile === 'service') {
      baseFreq = 48;
      spanFreq = 195;
      ratio2 = 1.25;
      gainScale = 0.095;
    } else if (this.profile === 'ao88') {
      baseFreq = 78;
      spanFreq = 320;
      ratio2 = 1.33;
      gainScale = 0.06;
    } else if (this.profile === 'tisu') {
      // Iconic early-2000s thyristor-pulse (ТИСУ) hum & harmonic whine (ТК-04 «Импульс»)
      baseFreq = 118;
      spanFreq = 395;
      ratio2 = 1.414;
      gainScale = 0.056;
    } else if (this.profile === 'vvvf') {
      // Smooth modern asynchronous IGBT/VVVF inverter musical sweep (СТК-002)
      baseFreq = 165;
      spanFreq = 490;
      ratio2 = 1.498;
      gainScale = 0.048;
    } else if (this.profile === 'sme') {
      baseFreq = 56;
      spanFreq = 230;
      ratio2 = 1.49;
      gainScale = 0.09;
    }

    const f1 = baseFreq + speedFrac * spanFreq;
    this.motorOsc1?.frequency.setTargetAtTime(f1, now, 0.06);
    this.motorOsc2?.frequency.setTargetAtTime(f1 * ratio2, now, 0.06);
    this.motorFilter?.frequency.setTargetAtTime(f1 * 1.35 + 140, now, 0.08);
    const motorVol =
      gainScale * (state.motorLoad * 0.85 + speedFrac * 0.18) * Math.min(1, speed * 0.9 + 0.12);
    this.motorGain?.gain.setTargetAtTime(motorVol, now, 0.08);

    // Heavy compressor hum on СВ-04 / quiet auxiliary on АО-88
    const mgVol =
      this.profile === 'service'
        ? 0.036 + Math.sin(now * 24) * 0.008
        : this.profile === 'ao88'
          ? 0.016
          : this.profile === 'tisu'
            ? 0.012
            : 0.008;
    this.mgOsc?.frequency.setTargetAtTime(
      this.profile === 'service' ? 84 + speedFrac * 10 : 112,
      now,
      0.1
    );
    this.mgGain?.gain.setTargetAtTime(mgVol, now, 0.15);

    // Rolling rumble
    const rough = state.headSample.roughness;
    const rollVol = Math.min(0.45, speedFrac * (0.14 + rough * 0.22));
    this.rollGain?.gain.setTargetAtTime(rollVol, now, 0.08);
    this.rollFilter?.frequency.setTargetAtTime(110 + speedFrac * 240 + rough * 110, now, 0.08);

    // Bridge hollow roar
    const onBridge =
      state.headSample.surface === 'bridge' || state.headSample.surface === 'canal_bridge';
    this.bridgeGain?.gain.setTargetAtTime(onBridge ? Math.min(0.4, speedFrac * 0.34) : 0, now, 0.12);
    this.bridgeFilter?.frequency.setTargetAtTime(118 + speedFrac * 55, now, 0.1);

    // Flange squeal
    this.squealGain?.gain.setTargetAtTime(state.squeal * 0.085, now, 0.08);
    this.squealFilter?.frequency.setTargetAtTime(2450 + Math.sin(now * 7.3) * 180, now, 0.06);

    // Brake hiss / screech
    const braking = state.notch < 0 && speed > 0.35;
    const isEmerg = state.notch === -4;
    const brakeVol = braking
      ? (isEmerg ? 0.22 : Math.abs(state.notch) * 0.038) * Math.min(1, speed / 3.5)
      : 0;
    this.brakeGain?.gain.setTargetAtTime(brakeVol, now, 0.06);
    this.brakeFilter?.frequency.setTargetAtTime(isEmerg ? 1950 : 950 + speed * 45, now, 0.06);

    // Rail-grinder shoe friction hiss
    const grindVol = state.grindingActive ? Math.min(0.18, 0.06 + speed * 0.025) : 0;
    this.grinderGain?.gain.setTargetAtTime(grindVol, now, 0.08);
    this.grinderFilter?.frequency.setTargetAtTime(1600 + speed * 140 + Math.sin(now * 31) * 160, now, 0.05);
  }

  /** Double-axle staggered rail joint clack ("тук-тук") */
  public playJointClack(intensity: number, speedMs: number, isExpansion = false): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const spd = Math.max(1.2, Math.abs(speedMs));
    const axleDelay = Math.min(0.26, Math.max(0.08, 1.65 / spd));

    const triggerHit = (t: number, vol: number, pitchShift: number) => {
      if (!this.ctx || !this.master || !this.noiseBuffer) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = isExpansion ? 'triangle' : 'sine';
      const f0 = (isExpansion ? 155 : 108) * pitchShift;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(38, t + (isExpansion ? 0.14 : 0.085));
      gain.gain.setValueAtTime(Math.min(0.32, vol * 0.22), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + (isExpansion ? 0.16 : 0.095));
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.18);

      // Metallic click burst
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = (isExpansion ? 760 : 520) * pitchShift;
      filt.Q.value = isExpansion ? 4.0 : 2.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(Math.min(0.24, vol * 0.15), t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      src.connect(filt);
      filt.connect(ng);
      ng.connect(this.master);
      src.start(t);
      src.stop(t + 0.08);
    };

    const jitter = 0.92 + Math.random() * 0.16;
    triggerHit(now, intensity, jitter);
    triggerHit(now + axleDelay, intensity * 0.82, jitter * 1.09);
  }

  /** Lazily builds a short synthetic room reverb shared by the tram bell and tifon. */
  private ensureHornReverb(): GainNode | null {
    if (!this.ctx || !this.master) return null;
    if (this.hornSend) return this.hornSend;
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * 1.5);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.4);
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const send = ctx.createGain();
    send.gain.value = 1;
    const wet = ctx.createGain();
    wet.gain.value = 0.2;
    send.connect(conv);
    conv.connect(wet);
    wet.connect(this.master);
    this.hornSend = send;
    return send;
  }

  /**
   * Звонок трамвая: ударный колокольчик. Спектр колокола с негармоническими модами
   * (1 : 2.32 : 4.25 : 6.63), на каждую моду пара слегка расстроенных осцилляторов
   * для живого биения, короткий механический щелчок ударника и мягкий хвост в зале.
   * Двойной удар. На СВ-04 вместо звонка включается тифон.
   */
  public playBell(): void {
    this.unlock();
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;

    if (this.profile === 'service') {
      this.playTifon(now);
      return;
    }

    const ctx = this.ctx;
    const master = this.master;
    const verb = this.ensureHornReverb();
    const f0 = 1480 * (0.995 + Math.random() * 0.01);
    // [ratio to fundamental, relative amplitude, decay seconds]
    const modes: Array<[number, number, number]> = [
      [1.0, 1.0, 1.5],
      [2.32, 0.55, 0.9],
      [4.25, 0.3, 0.45],
      [6.63, 0.16, 0.22],
    ];

    const strike = (t: number, vel: number) => {
      if (!this.noiseBuffer) return;
      // Striker: short bright mechanical click
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const nBp = ctx.createBiquadFilter();
      nBp.type = 'bandpass';
      nBp.frequency.value = 3200;
      nBp.Q.value = 2.0;
      const nG = ctx.createGain();
      nG.gain.setValueAtTime(0.05 * vel, t);
      nG.gain.exponentialRampToValueAtTime(0.0008, t + 0.015);
      nSrc.connect(nBp);
      nBp.connect(nG);
      nG.connect(master);
      nSrc.start(t);
      nSrc.stop(t + 0.03);

      for (const [ratio, amp, decay] of modes) {
        const freq = f0 * ratio;
        if (freq > 12000) continue;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.09 * amp * vel, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
        g.connect(master);
        if (verb) {
          const sendG = ctx.createGain();
          sendG.gain.value = 0.5;
          g.connect(sendG);
          sendG.connect(verb);
        }
        // Two slightly detuned voices -> slow beating shimmer of cast bronze
        for (const cents of [-4, 4]) {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t);
          osc.detune.value = cents;
          const half = ctx.createGain();
          half.gain.value = 0.5;
          osc.connect(half);
          half.connect(g);
          osc.start(t);
          osc.stop(t + decay + 0.05);
        }
      }
    };
    strike(now, 1.0);
    strike(now + 0.24, 0.72);
  }

  /**
   * СВ-04 тифон: пневматический сиреневый гудок. Давление нарастает за ~0.12 с
   * (тон поднимается снизу), шипящее начало клапана, суб-тон для объёма, два
   * звука в мажорной терции с тройной расстройкой пилообразных осцилляторов,
   * лёгкое вибрато и спад давления в конце.
   */
  private playTifon(now: number): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const dur = 1.1;

    const shaper = ctx.createWaveShaper();
    const n = 1024;
    const curve = new Float32Array(n);
    const drive = 2.0;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    shaper.curve = curve;
    shaper.oversample = '4x';

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.value = 1200;
    formant.Q.value = 0.7;
    const body = ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.frequency.value = 3800;
    body.Q.value = 0.4;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(0.22, now + 0.035);
    env.gain.setValueAtTime(0.22, now + dur * 0.75);
    env.gain.linearRampToValueAtTime(0.17, now + dur);
    env.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.25);

    shaper.connect(formant);
    formant.connect(body);
    body.connect(env);
    env.connect(this.master);
    const verb = this.ensureHornReverb();
    if (verb) {
      const sendG = ctx.createGain();
      sendG.gain.value = 0.3;
      env.connect(sendG);
      sendG.connect(verb);
    }

    // Slight vibrato (pneumatic horns barely waver), fading in
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 4.2;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(0, now);
    lfoDepth.gain.linearRampToValueAtTime(1.2, now + 0.3);
    lfo.connect(lfoDepth);
    lfo.start(now);
    lfo.stop(now + dur + 0.35);

    // Two-tone chord: D4 + F#4 (major third); pitch rises as the pressure builds
    for (const [freq, level] of [[293.7, 0.5], [370.0, 0.42]] as const) {
      const toneGain = ctx.createGain();
      toneGain.gain.value = level / 3;
      toneGain.connect(shaper);
      for (const cents of [-7, 0, 7]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq * 0.97, now);
        osc.frequency.exponentialRampToValueAtTime(freq, now + 0.12);
        osc.detune.value = cents;
        lfoDepth.connect(osc.frequency);
        osc.connect(toneGain);
        osc.start(now);
        osc.stop(now + dur + 0.35);
      }
    }

    // Sub-tone: the low body of a large horn
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(146.8 * 0.97, now);
    sub.frequency.exponentialRampToValueAtTime(146.8, now + 0.12);
    const subG = ctx.createGain();
    subG.gain.value = 0.16;
    sub.connect(subG);
    subG.connect(env);
    sub.start(now);
    sub.stop(now + dur + 0.35);

    // Valve chiff: short breath burst at the attack, then steady air rush
    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer;
    air.loop = true;
    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.frequency.value = 2800;
    airBp.Q.value = 0.9;
    const airG = ctx.createGain();
    airG.gain.setValueAtTime(0.0001, now);
    airG.gain.exponentialRampToValueAtTime(0.13, now + 0.02);
    airG.gain.exponentialRampToValueAtTime(0.05, now + 0.12);
    airG.gain.linearRampToValueAtTime(0.05, now + dur);
    airG.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.25);
    air.connect(airBp);
    airBp.connect(airG);
    airG.connect(env);
    air.start(now);
    air.stop(now + dur + 0.35);
  }

  /** Mechanical controller notch click */
  public playNotchClick(up: boolean): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(up ? 340 : 250, now);
    osc.frequency.exponentialRampToValueAtTime(90, now + 0.038);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Twin-tone passenger safety chime played just before doors start closing */
  public playDoorWarning(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const beep = (t: number, freq: number, dur: number) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.095, t + 0.015);
      g.gain.setValueAtTime(0.085, t + dur - 0.03);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + dur + 0.01);
    };
    beep(now, 1320, 0.14);
    beep(now + 0.22, 1046, 0.16);
  }

  /** Door pneumatic unlatch pop + airy exhaust hiss */
  public playDoor(opening: boolean): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    // Crisp initial solenoid / mechanical latch release click
    const click = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(opening ? 290 : 210, now);
    click.frequency.exponentialRampToValueAtTime(72, now + 0.05);
    cg.gain.setValueAtTime(opening ? 0.1 : 0.07, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    click.connect(cg);
    cg.connect(this.master);
    click.start(now);
    click.stop(now + 0.06);

    // Filtered pneumatic hiss sweeping downward
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(opening ? 1680 : 1120, now);
    filt.frequency.linearRampToValueAtTime(opening ? 760 : 540, now + 0.62);
    filt.Q.value = 1.45;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(opening ? 0.14 : 0.11, now + 0.045);
    g.gain.setValueAtTime(opening ? 0.095 : 0.075, now + 0.24);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.72);
  }

  /** Soft rubber-gasket compression thud when a tram door latches flush shut */
  public playDoorLatch(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const thud = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(102, now);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.095);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    thud.connect(g);
    g.connect(this.master);
    thud.start(now);
    thud.stop(now + 0.12);
  }

  /** Short high-voltage spark crackle */
  public playSpark(): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 2800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.06);
  }

  /** Hydraulic pump whine & hiss when raising/lowering СВ-04 catenary tower */
  public playHydraulic(up: boolean): void {
    this.unlock();
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const dur = 1.15;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(up ? 118 : 148, now);
    osc.frequency.linearRampToValueAtTime(up ? 168 : 96, now + dur);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = up ? 340 : 260;
    filt.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.12);
    g.gain.setValueAtTime(0.095, now + dur - 0.18);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = up ? 1600 : 1150;
    nf.Q.value = 2.0;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.06, now + 0.1);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(nf);
    nf.connect(ng);
    ng.connect(this.master);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  /** Periodic repair sound: arc-weld buzz for wire/rail, dull clearing thud for debris */
  public playRepairTick(type: ServiceFaultType): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (type === 'debris') {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140 + Math.random() * 40, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.12);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.15);
      return;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = (type === 'wire' ? 3200 : 2100) + Math.random() * 500;
    filt.Q.value = 2.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.1);
  }

  /** Crisp electromechanical tramway switch-point solenoid clunk + rail tongue snap */
  public playSwitchClunk(diverging: boolean): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(diverging ? 185 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.11);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 620;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.14);
    // Crisp secondary metallic latch snap
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = diverging ? 1950 : 1550;
      bp.Q.value = 2.8;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.09, now + 0.055);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      src.start(now + 0.05);
      src.stop(now + 0.13);
    }
  }
}
