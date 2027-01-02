import type { ArmBeamMode, AudioSynth, CrashKind, VehicleHornStyle } from '../types';

const MASTER_VOLUME = 0.85;
const REVERSE_BEEP_INTERVAL_MS = 620;
const REVERSE_BEEP_FREQ_HZ = 1050;
const REVERSE_BEEP_DURATION_S = 0.28;

interface VehicleHornProfile {
  freqA: number;
  freqB: number;
  typeA: OscillatorType;
  typeB: OscillatorType;
  filterType: BiquadFilterType;
  filterFreq: number;
  filterQ: number;
  heldGain: number;
  oneShotGain: number;
  pulses: ReadonlyArray<{ delay: number; dur: number }>;
}

const VEHICLE_HORN_PROFILES: Record<VehicleHornStyle, VehicleHornProfile> = {
  // Bright cheeky high-pitched dual-tone European hatchback "meep-meep!"
  compact: {
    freqA: 587,
    freqB: 740,
    typeA: 'triangle',
    typeB: 'sawtooth',
    filterType: 'bandpass',
    filterFreq: 1750,
    filterQ: 1.4,
    heldGain: 0.23,
    oneShotGain: 0.17,
    pulses: [
      { delay: 0.0, dur: 0.085 },
      { delay: 0.13, dur: 0.095 },
    ],
  },
  // Classic balanced dual-tone passenger sedan/wagon horn
  sedan: {
    freqA: 415,
    freqB: 523,
    typeA: 'sawtooth',
    typeB: 'sawtooth',
    filterType: 'bandpass',
    filterFreq: 1450,
    filterQ: 1.1,
    heldGain: 0.24,
    oneShotGain: 0.18,
    pulses: [
      { delay: 0.0, dur: 0.11 },
      { delay: 0.16, dur: 0.135 },
    ],
  },
  // Rugged low dual-tone Aussie ute pickup horn
  ute: {
    freqA: 311,
    freqB: 392,
    typeA: 'sawtooth',
    typeB: 'sawtooth',
    filterType: 'lowpass',
    filterFreq: 1650,
    filterQ: 1.5,
    heldGain: 0.26,
    oneShotGain: 0.19,
    pulses: [
      { delay: 0.0, dur: 0.13 },
      { delay: 0.18, dur: 0.155 },
    ],
  },
  // Deeper boxy commercial delivery van horn
  van: {
    freqA: 247,
    freqB: 311,
    typeA: 'sawtooth',
    typeB: 'square',
    filterType: 'lowpass',
    filterFreq: 1120,
    filterQ: 1.75,
    heldGain: 0.25,
    oneShotGain: 0.18,
    pulses: [
      { delay: 0.0, dur: 0.15 },
      { delay: 0.21, dur: 0.18 },
    ],
  },
  // Crisp tactical police air-yelp dual-tone
  police: {
    freqA: 466,
    freqB: 587,
    typeA: 'sawtooth',
    typeB: 'square',
    filterType: 'bandpass',
    filterFreq: 1850,
    filterQ: 1.35,
    heldGain: 0.25,
    oneShotGain: 0.19,
    pulses: [
      { delay: 0.0, dur: 0.09 },
      { delay: 0.135, dur: 0.115 },
    ],
  },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

export class ProceduralAudioSynth implements AudioSynth {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;

  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private crunchCurve: Float32Array<ArrayBuffer> | null = null;

  // Continuous Diesel Engine nodes
  private engineSaw: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineChugLfo: OscillatorNode | null = null;
  private engineChugDepth: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Continuous Air Horn nodes (Bin Truck deep diesel air horn)
  private hornFilter: BiquadFilterNode | null = null;
  private hornGain: GainNode | null = null;
  private hornActive = false;

  // Continuous Per-Vehicle Horn nodes (civilian / hijacked cars)
  private vehicleHornOscA: OscillatorNode | null = null;
  private vehicleHornOscB: OscillatorNode | null = null;
  private vehicleHornFilter: BiquadFilterNode | null = null;
  private vehicleHornGain: GainNode | null = null;
  private vehicleHornActive = false;
  private vehicleHornStyle: VehicleHornStyle = 'sedan';

  // Continuous Hydraulic Whine nodes
  private hydraulicOsc: OscillatorNode | null = null;
  private hydraulicOscFilter: BiquadFilterNode | null = null;
  private hydraulicNoiseFilter: BiquadFilterNode | null = null;
  private hydraulicGain: GainNode | null = null;

  // Continuous Police Siren nodes
  private sirenLowpass: BiquadFilterNode | null = null;
  private sirenPanner: StereoPannerNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenActive = false;
  private sirenLastDistance = 20;
  private sirenLastPan = 0;

  // Continuous Turbo Boost nodes
  private turboSpoolOsc: OscillatorNode | null = null;
  private turboRumbleOsc: OscillatorNode | null = null;
  private turboNoiseFilter: BiquadFilterNode | null = null;
  private turboGain: GainNode | null = null;
  private turboActive = false;

  // Continuous Black Hole Gravity Hum nodes
  private blackHoleWarbleFilter: BiquadFilterNode | null = null;
  private blackHoleLfo: OscillatorNode | null = null;
  private blackHoleGain: GainNode | null = null;
  private blackHoleIntensity = 0;

  // Continuous Flyable UFO Saucer Hum nodes
  private ufoOscA: OscillatorNode | null = null;
  private ufoOscB: OscillatorNode | null = null;
  private ufoWarbleLfo: OscillatorNode | null = null;
  private ufoFilter: BiquadFilterNode | null = null;
  private ufoGain: GainNode | null = null;
  private ufoIntensity = 0;

  // Continuous Wood Chipper shredder bed nodes
  private chipperOscA: OscillatorNode | null = null;
  private chipperOscB: OscillatorNode | null = null;
  private chipperBladeLfo: OscillatorNode | null = null;
  private chipperDrumFilter: BiquadFilterNode | null = null;
  private chipperAirFilter: BiquadFilterNode | null = null;
  private chipperGain: GainNode | null = null;
  private chipperGrindOscA: OscillatorNode | null = null;
  private chipperGrindOscB: OscillatorNode | null = null;
  private chipperGrindFilter: BiquadFilterNode | null = null;
  private chipperGrindGain: GainNode | null = null;
  private chipperActive = false;
  private chipperLoad = 0;

  // Continuous Servo-Tendril Beam Hum nodes (Graviton Tractor + Solar-Lance Laser)
  private beamTractorGain: GainNode | null = null;
  private beamLaserGain: GainNode | null = null;
  private beamMode: ArmBeamMode = 'none';
  private beamFiring = false;

  // Procedural Geiger-Müller counter click scheduler
  private geigerRateHz = 0;
  private geigerTimer: number | null = null;
  private geigerNextFireMs = 0;

  // Track continuous scheduled sources for clean disposal
  private continuousSources: AudioScheduledSourceNode[] = [];

  // Reverse Beep timer
  private reverseBeepActive = false;
  private reverseBeepTimer: number | null = null;

  // Catchy Title Menu Ska/Funk Groove Sequencer (lookahead Web Audio scheduler)
  private menuMusicGain: GainNode | null = null;
  private menuMusicDesired = false;
  private menuMusicPlaying = false;
  private menuMusicTimer: number | null = null;
  private menuMusicNextTime = 0;
  private menuMusicStep = 0;
  private menuMusicPhrase = 0;

  // Tavern Jukebox Surf-Rock / Aussie Pub-Rock 12-Bar Shuffle Sequencer
  private jukeboxMusicGain: GainNode | null = null;
  private jukeboxMusicDesired = false;
  private jukeboxMusicPlaying = false;
  private jukeboxMusicTimer: number | null = null;
  private jukeboxMusicNextTime = 0;
  private jukeboxMusicStep = 0;
  private jukeboxMusicChorus = 0;

  private initialized = false;
  private muted = false;

  public init(): void {
    if (this.initialized && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {
          // Ignore autoplay restriction rejections until next gesture
        });
      }
      return;
    }

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtxCtor) {
      return;
    }

    try {
      const ctx = new AudioCtxCtor();
      this.ctx = ctx;

      // Master dynamics chain: Sources -> Compressor -> MasterGain -> Destination
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, ctx.currentTime);
      compressor.knee.setValueAtTime(18, ctx.currentTime);
      compressor.ratio.setValueAtTime(6, ctx.currentTime);
      compressor.attack.setValueAtTime(0.004, ctx.currentTime);
      compressor.release.setValueAtTime(0.14, ctx.currentTime);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.muted ? 0 : MASTER_VOLUME, ctx.currentTime);

      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.compressor = compressor;
      this.masterGain = masterGain;

      // Pre-compute reusable noise buffers and distortion curve
      this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 2.0);
      this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 2.0);
      this.crunchCurve = makeDistortionCurve(36);

      // Build continuous sound beds
      this.setupDieselEngine(ctx, compressor);
      this.setupAirHorn(ctx, compressor);
      this.setupVehicleHorn(ctx, compressor);
      this.setupHydraulicWhine(ctx, compressor);
      this.setupPoliceSiren(ctx, compressor);
      this.setupTurboBoost(ctx, compressor);
      this.setupBlackHoleHum(ctx, compressor);
      this.setupUfoHum(ctx, compressor);
      this.setupWoodChipper(ctx, compressor);
      this.setupBeamHums(ctx, compressor);

      // Dedicated bus for Title Menu Music with gentle lowpass warmth -> compressor -> masterGain
      const menuMusicFilter = ctx.createBiquadFilter();
      menuMusicFilter.type = 'lowpass';
      menuMusicFilter.frequency.setValueAtTime(5600, ctx.currentTime);
      menuMusicFilter.Q.setValueAtTime(0.65, ctx.currentTime);

      const menuMusicGain = ctx.createGain();
      menuMusicGain.gain.setValueAtTime(0, ctx.currentTime);
      menuMusicGain.connect(menuMusicFilter);
      menuMusicFilter.connect(compressor);
      this.menuMusicGain = menuMusicGain;

      // Dedicated vintage warm bus for Tavern Jukebox Surf/Pub-Rock Music
      const jukeboxWarmEq = ctx.createBiquadFilter();
      jukeboxWarmEq.type = 'peaking';
      jukeboxWarmEq.frequency.setValueAtTime(1150, ctx.currentTime);
      jukeboxWarmEq.Q.setValueAtTime(0.85, ctx.currentTime);
      jukeboxWarmEq.gain.setValueAtTime(2.6, ctx.currentTime);

      const jukeboxLowpass = ctx.createBiquadFilter();
      jukeboxLowpass.type = 'lowpass';
      jukeboxLowpass.frequency.setValueAtTime(4650, ctx.currentTime);
      jukeboxLowpass.Q.setValueAtTime(0.8, ctx.currentTime);

      const jukeboxMusicGain = ctx.createGain();
      jukeboxMusicGain.gain.setValueAtTime(0, ctx.currentTime);
      jukeboxMusicGain.connect(jukeboxWarmEq);
      jukeboxWarmEq.connect(jukeboxLowpass);
      jukeboxLowpass.connect(compressor);
      this.jukeboxMusicGain = jukeboxMusicGain;

      this.initialized = true;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {
          // Will resume on next gesture
        });
      }

      // If continuous beds or music were requested before init, start cleanly now
      if (this.reverseBeepActive) {
        this.startReverseBeepLoop();
      }
      if (this.menuMusicDesired) {
        this.setMenuMusic(true);
      }
      if (this.jukeboxMusicDesired) {
        this.setJukeboxMusic(true);
      }
      if (this.sirenActive) {
        this.updatePoliceSiren(true, this.sirenLastDistance, this.sirenLastPan);
      }
      if (this.blackHoleIntensity > 0) {
        this.setBlackHoleHum(this.blackHoleIntensity);
      }
      if (this.ufoIntensity > 0) {
        this.setUfoHum(this.ufoIntensity);
      }
      if (this.chipperActive) {
        this.setWoodChipperWhir(true, this.chipperLoad);
      }
      if (this.beamFiring && this.beamMode !== 'none') {
        this.setBeamHum(this.beamMode, true);
      }
      if (this.geigerRateHz > 0.1 && !this.muted) {
        this.scheduleNextGeigerTick(true);
      }
      if (this.turboActive && this.turboGain && this.turboSpoolOsc && this.turboNoiseFilter) {
        const now = ctx.currentTime;
        this.turboGain.gain.cancelScheduledValues(now);
        this.turboGain.gain.setValueAtTime(0.0001, now);
        this.turboGain.gain.linearRampToValueAtTime(0.24, now + 0.1);
        this.turboSpoolOsc.frequency.setValueAtTime(520, now);
        this.turboSpoolOsc.frequency.exponentialRampToValueAtTime(980, now + 0.45);
        this.turboNoiseFilter.frequency.setValueAtTime(750, now);
        this.turboNoiseFilter.frequency.exponentialRampToValueAtTime(1650, now + 0.4);
      }
    } catch {
      // Gracefully no-op if Web Audio fails to initialize
      this.initialized = false;
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_VOLUME, now, 0.025);
    if (this.blackHoleGain) {
      const bhTarget = muted || this.blackHoleIntensity <= 0.005
        ? 0
        : 0.035 + Math.pow(this.blackHoleIntensity, 1.15) * 0.24;
      this.blackHoleGain.gain.setTargetAtTime(bhTarget, now, 0.04);
    }
    if (this.ufoGain) {
      const ufoTarget = muted || this.ufoIntensity <= 0.005
        ? 0
        : 0.028 + Math.pow(this.ufoIntensity, 1.1) * 0.165;
      this.ufoGain.gain.setTargetAtTime(ufoTarget, now, 0.04);
    }
    if (this.jukeboxMusicGain) {
      const jbTarget = muted || !this.jukeboxMusicDesired ? 0 : 0.56;
      this.jukeboxMusicGain.gain.setTargetAtTime(jbTarget, now, 0.04);
    }
    if (this.beamTractorGain && this.beamLaserGain) {
      const tractorTarget =
        !muted && this.beamFiring && this.beamMode === 'tractor' ? 0.17 : 0;
      const laserTarget =
        !muted && this.beamFiring && this.beamMode === 'laser' ? 0.19 : 0;
      this.beamTractorGain.gain.setTargetAtTime(tractorTarget, now, 0.04);
      this.beamLaserGain.gain.setTargetAtTime(laserTarget, now, 0.04);
    }
    if (muted) {
      this.stopGeigerLoop();
    } else if (this.geigerRateHz > 0.1 && this.initialized) {
      this.scheduleNextGeigerTick(true);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateEngine(rpmNormalized: number, speedKmh: number): void {
    if (!this.initialized || !this.ctx || !this.engineSaw || !this.engineSub) {
      return;
    }
    const now = this.ctx.currentTime;
    const rpm = clamp(rpmNormalized, 0, 1);

    // Silence the diesel bed during Title Menu or when parked with engine off so it never collides with menu music
    if (
      this.menuMusicDesired ||
      this.menuMusicPlaying ||
      (rpm <= 0.005 && Math.abs(speedKmh) < 0.05)
    ) {
      this.engineGain?.gain.setTargetAtTime(0, now, 0.045);
      return;
    }

    const speedFactor = clamp(Math.abs(speedKmh) / 60, 0, 1);

    // Chunky diesel fundamental + sub-octave triangle
    const sawFreq = 40 + rpm * 74 + speedFactor * 8;
    const subFreq = sawFreq * 0.52;
    const chugRate = 10 + rpm * 18;
    const filterCutoff = 135 + rpm * 370 + speedFactor * 95;
    const gainLevel = 0.115 + rpm * 0.095 + speedFactor * 0.025;

    this.engineSaw.frequency.setTargetAtTime(sawFreq, now, 0.055);
    this.engineSub.frequency.setTargetAtTime(subFreq, now, 0.055);
    this.engineChugLfo?.frequency.setTargetAtTime(chugRate, now, 0.06);
    this.engineChugDepth?.gain.setTargetAtTime(0.24 - rpm * 0.08, now, 0.06);
    this.engineFilter?.frequency.setTargetAtTime(filterCutoff, now, 0.06);
    this.engineGain?.gain.setTargetAtTime(gainLevel, now, 0.06);
  }

  public setReverseBeep(active: boolean): void {
    if (this.reverseBeepActive === active) {
      return;
    }
    this.reverseBeepActive = active;

    if (active) {
      if (this.initialized) {
        this.startReverseBeepLoop();
      }
    } else {
      this.stopReverseBeepLoop();
    }
  }

  public setHorn(active: boolean): void {
    if (!this.initialized || !this.ctx || !this.hornGain || !this.hornFilter) {
      this.hornActive = false;
      return;
    }
    if (this.hornActive === active) {
      return;
    }
    this.hornActive = active;

    const now = this.ctx.currentTime;
    this.hornGain.gain.cancelScheduledValues(now);
    this.hornFilter.frequency.cancelScheduledValues(now);

    if (active) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      // Crisp brassy attack with slight bright flare
      this.hornFilter.frequency.setValueAtTime(1200, now);
      this.hornFilter.frequency.exponentialRampToValueAtTime(2150, now + 0.035);
      this.hornFilter.frequency.setTargetAtTime(1750, now + 0.04, 0.06);

      this.hornGain.gain.setValueAtTime(Math.max(this.hornGain.gain.value, 0.0001), now);
      this.hornGain.gain.linearRampToValueAtTime(0.32, now + 0.022);
    } else {
      // Quick, clean release
      this.hornGain.gain.setValueAtTime(this.hornGain.gain.value, now);
      this.hornGain.gain.setTargetAtTime(0.0001, now, 0.032);
      this.hornGain.gain.setValueAtTime(0, now + 0.14);
    }
  }

  public setHydraulicWhine(intensity: number): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.hydraulicGain ||
      !this.hydraulicOsc ||
      !this.hydraulicOscFilter ||
      !this.hydraulicNoiseFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const level = clamp(intensity, 0, 1);

    if (level <= 0.01) {
      this.hydraulicGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    const whineFreq = 290 + level * 380;
    const oscCutoff = 520 + level * 950;
    const hissFreq = 950 + level * 1550;
    const targetGain = 0.03 + level * 0.105;

    this.hydraulicOsc.frequency.setTargetAtTime(whineFreq, now, 0.045);
    this.hydraulicOscFilter.frequency.setTargetAtTime(oscCutoff, now, 0.045);
    this.hydraulicNoiseFilter.frequency.setTargetAtTime(hissFreq, now, 0.045);
    this.hydraulicGain.gain.setTargetAtTime(targetGain, now, 0.04);
  }

  public setPoliceSiren(active: boolean): void {
    this.updatePoliceSiren(active, 20, 0);
  }

  public updatePoliceSiren(active: boolean, distance: number, pan: number): void {
    const safeDistance = Math.max(0, Number.isFinite(distance) ? distance : 20);
    const clampedPan = clamp(Number.isFinite(pan) ? pan : 0, -0.95, 0.95);

    this.sirenActive = active;
    this.sirenLastDistance = safeDistance;
    this.sirenLastPan = clampedPan;

    if (!this.initialized || !this.ctx || !this.sirenGain) {
      return;
    }

    if (active && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const now = this.ctx.currentTime;
    // Full comfortable volume when <= 12m, smooth inverse rolloff to 0 at >= 85m
    const proximity = clamp(1 - (safeDistance - 12) / 73, 0, 1);
    const atten = active ? Math.pow(proximity, 1.7) : 0;
    const targetGain = atten * 0.11;
    // Air-absorption lowpass shifts smoothly from ~2200 Hz up close down to ~700 Hz far away
    const targetCutoff = 700 + proximity * 1500;

    this.sirenGain.gain.setTargetAtTime(targetGain, now, active ? 0.065 : 0.085);
    if (this.sirenLowpass) {
      this.sirenLowpass.frequency.setTargetAtTime(targetCutoff, now, 0.075);
    }
    if (this.sirenPanner) {
      this.sirenPanner.pan.setTargetAtTime(clampedPan, now, 0.055);
    }
  }

  public playSirenFail(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const totalDur = 1.15;

    // 1. Dying siren wee-wooo-wuuuuhhh... pitch droop with slowing motor wobble
    const oscA = ctx.createOscillator();
    oscA.type = 'triangle';
    oscA.frequency.setValueAtTime(860, now);
    oscA.frequency.linearRampToValueAtTime(690, now + 0.12);
    oscA.frequency.linearRampToValueAtTime(790, now + 0.24);
    oscA.frequency.exponentialRampToValueAtTime(430, now + 0.56);
    oscA.frequency.exponentialRampToValueAtTime(210, now + 0.88);
    oscA.frequency.exponentialRampToValueAtTime(105, now + totalDur);

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(866, now);
    oscB.frequency.linearRampToValueAtTime(694, now + 0.12);
    oscB.frequency.linearRampToValueAtTime(794, now + 0.24);
    oscB.frequency.exponentialRampToValueAtTime(426, now + 0.56);
    oscB.frequency.exponentialRampToValueAtTime(206, now + 0.88);
    oscB.frequency.exponentialRampToValueAtTime(102, now + totalDur);

    // Slowing wobble LFO as the siren loses power
    const wobbleLfo = ctx.createOscillator();
    wobbleLfo.type = 'sine';
    wobbleLfo.frequency.setValueAtTime(3.6, now);
    wobbleLfo.frequency.exponentialRampToValueAtTime(0.75, now + totalDur);

    const wobbleDepth = ctx.createGain();
    wobbleDepth.gain.setValueAtTime(82, now);
    wobbleDepth.gain.exponentialRampToValueAtTime(14, now + totalDur);

    wobbleLfo.connect(wobbleDepth);
    wobbleDepth.connect(oscA.frequency);
    wobbleDepth.connect(oscB.frequency);

    const mixA = ctx.createGain();
    mixA.gain.setValueAtTime(0.6, now);
    const mixB = ctx.createGain();
    mixB.gain.setValueAtTime(0.4, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.5, now);
    lp.frequency.setValueAtTime(2150, now);
    lp.frequency.exponentialRampToValueAtTime(420, now + totalDur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.22, now + 0.02);
    // Brief electrical power-sputter dropouts
    env.gain.setValueAtTime(0.2, now + 0.21);
    env.gain.linearRampToValueAtTime(0.04, now + 0.24);
    env.gain.linearRampToValueAtTime(0.18, now + 0.28);
    env.gain.setValueAtTime(0.16, now + 0.43);
    env.gain.linearRampToValueAtTime(0.03, now + 0.46);
    env.gain.linearRampToValueAtTime(0.14, now + 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, now + totalDur);

    oscA.connect(mixA);
    oscB.connect(mixB);
    mixA.connect(lp);
    mixB.connect(lp);
    lp.connect(env);
    env.connect(dest);

    wobbleLfo.start(now);
    oscA.start(now);
    oscB.start(now);
    wobbleLfo.stop(now + totalDur + 0.03);
    oscA.stop(now + totalDur + 0.03);
    oscB.stop(now + totalDur + 0.03);

    // 2. Lightbar smash transient + electrical spark crackles
    const sparkOffsets = [0.0, 0.09, 0.22, 0.34, 0.47, 0.64];
    for (let i = 0; i < sparkOffsets.length; i++) {
      const t = now + sparkOffsets[i] + (i === 0 ? 0 : Math.random() * 0.025);
      const fade = 1 - i / (sparkOffsets.length + 1);

      if (this.whiteNoiseBuffer) {
        const spark = ctx.createBufferSource();
        spark.buffer = this.whiteNoiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(i === 0 ? 1800 : 3000 + Math.random() * 2400, t);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, t);
        sGain.gain.linearRampToValueAtTime((i === 0 ? 0.24 : 0.16) * fade, t + 0.003);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t + (i === 0 ? 0.08 : 0.042));

        spark.connect(hp);
        hp.connect(sGain);
        sGain.connect(dest);
        spark.start(t, Math.random() * 1.1, 0.09);
      }

      // Short buzzy electrical arc chirp
      const arc = ctx.createOscillator();
      arc.type = 'sawtooth';
      arc.frequency.setValueAtTime(1700 + Math.random() * 1500, t);
      arc.frequency.exponentialRampToValueAtTime(240, t + 0.045);

      const arcBp = ctx.createBiquadFilter();
      arcBp.type = 'bandpass';
      arcBp.frequency.setValueAtTime(2500, t);
      arcBp.Q.setValueAtTime(2.2, t);

      const arcGain = ctx.createGain();
      arcGain.gain.setValueAtTime(0.0001, t);
      arcGain.gain.linearRampToValueAtTime(0.11 * fade, t + 0.003);
      arcGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);

      arc.connect(arcBp);
      arcBp.connect(arcGain);
      arcGain.connect(dest);
      arc.start(t);
      arc.stop(t + 0.06);
    }
  }

  public playSchoolBell(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Cheerful rapid classic metallic RING-A-LING-LING! two-burst school bell
    const strikeTimes: number[] = [];
    for (let i = 0; i < 7; i++) {
      strikeTimes.push(now + i * 0.052);
    }
    for (let i = 0; i < 5; i++) {
      strikeTimes.push(now + 0.46 + i * 0.052);
    }

    // Classic brass/steel school bell partials
    const partials: Array<{ freq: number; amp: number; decay: number }> = [
      { freq: 1480, amp: 0.14, decay: 0.14 },
      { freq: 2965, amp: 0.09, decay: 0.11 },
      { freq: 4210, amp: 0.055, decay: 0.085 },
    ];

    for (let s = 0; s < strikeTimes.length; s++) {
      const t = strikeTimes[s];
      const isBurstEnd = s === 6 || s === strikeTimes.length - 1;
      const tailMult = isBurstEnd ? 2.5 : 1.0;
      const pitchWobble = 0.996 + (s % 2) * 0.008;

      for (const p of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq * pitchWobble, t);

        const dur = p.decay * tailMult;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(p.amp, t + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        osc.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + dur + 0.015);
      }

      // Crisp metallic clapper strike click
      const clickOsc = ctx.createOscillator();
      clickOsc.type = 'triangle';
      clickOsc.frequency.setValueAtTime(5200, t);
      clickOsc.frequency.exponentialRampToValueAtTime(2800, t + 0.016);

      const clickGain = ctx.createGain();
      clickGain.gain.setValueAtTime(0.0001, t);
      clickGain.gain.linearRampToValueAtTime(0.055, t + 0.002);
      clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);

      clickOsc.connect(clickGain);
      clickGain.connect(dest);
      clickOsc.start(t);
      clickOsc.stop(t + 0.025);
    }
  }

  public setTurboBoost(active: boolean): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.turboGain ||
      !this.turboSpoolOsc ||
      !this.turboRumbleOsc ||
      !this.turboNoiseFilter
    ) {
      this.turboActive = active;
      return;
    }
    if (this.turboActive === active) {
      return;
    }
    this.turboActive = active;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    this.turboGain.gain.cancelScheduledValues(now);
    this.turboSpoolOsc.frequency.cancelScheduledValues(now);
    this.turboRumbleOsc.frequency.cancelScheduledValues(now);
    this.turboNoiseFilter.frequency.cancelScheduledValues(now);

    if (active) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      // Brisk turbo spool-up: rising jet whine (520 -> 980 Hz) + roaring intake rush + exhaust punch
      const curGain = Math.max(this.turboGain.gain.value, 0.0001);
      this.turboGain.gain.setValueAtTime(curGain, now);
      this.turboGain.gain.linearRampToValueAtTime(0.24, now + 0.085);

      this.turboSpoolOsc.frequency.setValueAtTime(
        Math.max(460, this.turboSpoolOsc.frequency.value),
        now,
      );
      this.turboSpoolOsc.frequency.exponentialRampToValueAtTime(980, now + 0.42);

      this.turboRumbleOsc.frequency.setValueAtTime(64, now);
      this.turboRumbleOsc.frequency.exponentialRampToValueAtTime(92, now + 0.35);

      this.turboNoiseFilter.frequency.setValueAtTime(720, now);
      this.turboNoiseFilter.frequency.exponentialRampToValueAtTime(1680, now + 0.38);
    } else {
      // Wind down spool and trigger turbo blow-off valve PSSSHH!
      this.turboGain.gain.setValueAtTime(Math.max(this.turboGain.gain.value, 0.0001), now);
      this.turboGain.gain.setTargetAtTime(0.0001, now, 0.065);
      this.turboGain.gain.setValueAtTime(0, now + 0.28);

      this.turboSpoolOsc.frequency.setValueAtTime(
        Math.max(400, this.turboSpoolOsc.frequency.value),
        now,
      );
      this.turboSpoolOsc.frequency.exponentialRampToValueAtTime(430, now + 0.26);

      this.turboRumbleOsc.frequency.setValueAtTime(
        Math.max(48, this.turboRumbleOsc.frequency.value),
        now,
      );
      this.turboRumbleOsc.frequency.exponentialRampToValueAtTime(52, now + 0.24);

      this.turboNoiseFilter.frequency.setValueAtTime(
        Math.max(500, this.turboNoiseFilter.frequency.value),
        now,
      );
      this.turboNoiseFilter.frequency.exponentialRampToValueAtTime(540, now + 0.24);

      if (this.canPlay() && this.compressor && this.whiteNoiseBuffer) {
        this.triggerTurboBlowoff(ctx, this.compressor, now);
      }
    }
  }

  public playBinClatter(intensity = 0.7): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const power = clamp(intensity, 0.15, 1.2);

    // Primary hollow plastic/metal body knock
    this.triggerClatterHit(ctx, this.compressor, now, power, 1.0);
    // Secondary quick bounce rattle
    this.triggerClatterHit(ctx, this.compressor, now + 0.055 + Math.random() * 0.025, power * 0.55, 1.24);
  }

  public playRubbishSpill(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const count = 6;

    for (let i = 0; i < count; i++) {
      const offset = i * 0.046 + Math.random() * 0.026;
      const t = now + offset;
      const isCanClink = i % 2 === 0;

      if (isCanClink) {
        // Tiny metallic can / bottle ping
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const baseFreq = 1150 + Math.random() * 1100;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(baseFreq, t);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.76, t + 0.065);

        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.08 + Math.random() * 0.04, t + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

        osc.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + 0.085);
      } else {
        // Crinkly rubbish rustle / plastic tumble
        const src = ctx.createBufferSource();
        src.buffer = this.whiteNoiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1600 + Math.random() * 1800, t);
        filter.Q.setValueAtTime(2.6, t);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.11, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(dest);
        src.start(t, Math.random() * 1.2, 0.08);
      }
    }
  }

  public playGrabClank(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Heavy metallic clamp thud
    const thudOsc = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thudOsc.type = 'triangle';
    thudOsc.frequency.setValueAtTime(175, now);
    thudOsc.frequency.exponentialRampToValueAtTime(48, now + 0.09);

    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.32, now + 0.005);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    thudOsc.connect(thudGain);
    thudGain.connect(dest);
    thudOsc.start(now);
    thudOsc.stop(now + 0.12);

    // 2. Short mechanical latch ping
    const pingOsc = ctx.createOscillator();
    const pingGain = ctx.createGain();
    pingOsc.type = 'square';
    pingOsc.frequency.setValueAtTime(940, now + 0.012);
    pingOsc.frequency.exponentialRampToValueAtTime(640, now + 0.08);

    const pingFilter = ctx.createBiquadFilter();
    pingFilter.type = 'bandpass';
    pingFilter.frequency.setValueAtTime(1350, now + 0.012);
    pingFilter.Q.setValueAtTime(3.2, now + 0.012);

    pingGain.gain.setValueAtTime(0.0001, now + 0.012);
    pingGain.gain.linearRampToValueAtTime(0.18, now + 0.016);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    pingOsc.connect(pingFilter);
    pingFilter.connect(pingGain);
    pingGain.connect(dest);
    pingOsc.start(now + 0.012);
    pingOsc.stop(now + 0.11);

    // 3. Crisp metallic impact transient
    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoiseBuffer;
    const nFilter = ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.setValueAtTime(2200, now);
    nFilter.Q.setValueAtTime(2.0, now);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.2, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    noise.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(dest);
    noise.start(now, Math.random() * 1.2, 0.06);
  }

  public playYeetWhoosh(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Up-then-down bandpass noise sweep
    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.4, now);
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(1950, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(360, now + 0.34);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.28, now + 0.075);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(dest);
    noise.start(now, Math.random() * 0.8, 0.38);

    // 2. Cartoon whistle zip
    const zipOsc = ctx.createOscillator();
    const zipGain = ctx.createGain();
    zipOsc.type = 'sine';
    zipOsc.frequency.setValueAtTime(380, now);
    zipOsc.frequency.exponentialRampToValueAtTime(1520, now + 0.11);
    zipOsc.frequency.exponentialRampToValueAtTime(540, now + 0.28);

    zipGain.gain.setValueAtTime(0.0001, now);
    zipGain.gain.linearRampToValueAtTime(0.14, now + 0.04);
    zipGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

    zipOsc.connect(zipGain);
    zipGain.connect(dest);
    zipOsc.start(now);
    zipOsc.stop(now + 0.31);
  }

  public playCompactorCrunch(hasNonBinItem: boolean): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Heavy hydraulic distorted noise crunch
    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoiseBuffer;

    const shaper = ctx.createWaveShaper();
    if (this.crunchCurve) {
      shaper.curve = this.crunchCurve;
      shaper.oversample = '2x';
    }

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(3.0, now);
    lp.frequency.setValueAtTime(980, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 0.36);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.32, now + 0.025);
    nGain.gain.setTargetAtTime(0.18, now + 0.08, 0.08);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    noise.connect(shaper);
    shaper.connect(lp);
    lp.connect(nGain);
    nGain.connect(dest);
    noise.start(now, Math.random() * 0.6, 0.44);

    // 2. Sub-bass hydraulic thump
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(118, now);
    subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.26);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + 0.32);

    // 3. Comedic springy BOING! if a gnome, flamingo, trolley, or local got squished!
    if (hasNonBinItem) {
      const boingStart = now + 0.17;
      const boingDur = 0.52;

      const boingOsc = ctx.createOscillator();
      boingOsc.type = 'triangle';
      boingOsc.frequency.setValueAtTime(145, boingStart);
      boingOsc.frequency.exponentialRampToValueAtTime(510, boingStart + 0.1);
      boingOsc.frequency.exponentialRampToValueAtTime(240, boingStart + 0.24);
      boingOsc.frequency.exponentialRampToValueAtTime(420, boingStart + 0.36);
      boingOsc.frequency.exponentialRampToValueAtTime(295, boingStart + boingDur);

      // Fast pitch-wobble LFO for classic cartoon jaw-harp / spring boing
      const wobbleLfo = ctx.createOscillator();
      const wobbleDepth = ctx.createGain();
      wobbleLfo.type = 'sine';
      wobbleLfo.frequency.setValueAtTime(17, boingStart);
      wobbleLfo.frequency.linearRampToValueAtTime(11, boingStart + boingDur);

      wobbleDepth.gain.setValueAtTime(95, boingStart);
      wobbleDepth.gain.exponentialRampToValueAtTime(8, boingStart + boingDur);

      wobbleLfo.connect(wobbleDepth);
      wobbleDepth.connect(boingOsc.frequency);

      const boingGain = ctx.createGain();
      boingGain.gain.setValueAtTime(0.0001, boingStart);
      boingGain.gain.linearRampToValueAtTime(0.28, boingStart + 0.018);
      boingGain.gain.exponentialRampToValueAtTime(0.0001, boingStart + boingDur);

      boingOsc.connect(boingGain);
      boingGain.connect(dest);

      wobbleLfo.start(boingStart);
      boingOsc.start(boingStart);
      wobbleLfo.stop(boingStart + boingDur + 0.02);
      boingOsc.stop(boingStart + boingDur + 0.02);
    }
  }

  public playCompactorMaxed(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Strained hydraulic groan bogging down against packed rubbish
    const groanOsc = ctx.createOscillator();
    groanOsc.type = 'sawtooth';
    groanOsc.frequency.setValueAtTime(158, now);
    groanOsc.frequency.linearRampToValueAtTime(122, now + 0.14);
    groanOsc.frequency.exponentialRampToValueAtTime(84, now + 0.36);

    const groanLp = ctx.createBiquadFilter();
    groanLp.type = 'lowpass';
    groanLp.Q.setValueAtTime(3.6, now);
    groanLp.frequency.setValueAtTime(540, now);
    groanLp.frequency.exponentialRampToValueAtTime(210, now + 0.36);

    const groanGain = ctx.createGain();
    groanGain.gain.setValueAtTime(0.0001, now);
    groanGain.gain.linearRampToValueAtTime(0.24, now + 0.025);
    groanGain.gain.setTargetAtTime(0.16, now + 0.12, 0.08);
    groanGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.39);

    groanOsc.connect(groanLp);
    groanLp.connect(groanGain);
    groanGain.connect(dest);
    groanOsc.start(now);
    groanOsc.stop(now + 0.41);

    // 2. Double metallic CLUNK-CLUNK + jammed warning buzzer
    const clunkTimes = [now + 0.05, now + 0.22];
    for (let i = 0; i < clunkTimes.length; i++) {
      const t = clunkTimes[i];

      // Heavy metallic clunk thud
      const clunkOsc = ctx.createOscillator();
      clunkOsc.type = 'triangle';
      clunkOsc.frequency.setValueAtTime(i === 0 ? 195 : 165, t);
      clunkOsc.frequency.exponentialRampToValueAtTime(58, t + 0.09);

      const clunkGain = ctx.createGain();
      clunkGain.gain.setValueAtTime(0.0001, t);
      clunkGain.gain.linearRampToValueAtTime(0.32, t + 0.005);
      clunkGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

      clunkOsc.connect(clunkGain);
      clunkGain.connect(dest);
      clunkOsc.start(t);
      clunkOsc.stop(t + 0.12);

      // Short metallic impact noise
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150 + i * 220, t);
      bp.Q.setValueAtTime(3.2, t);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.18, t);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      noise.start(t, Math.random() * 1.1, 0.07);

      // Low dissonant "FULL!" buzzer pulse
      const buzzA = ctx.createOscillator();
      const buzzB = ctx.createOscillator();
      buzzA.type = 'square';
      buzzB.type = 'square';
      buzzA.frequency.setValueAtTime(168, t + 0.01);
      buzzB.frequency.setValueAtTime(222, t + 0.01);

      const buzzLp = ctx.createBiquadFilter();
      buzzLp.type = 'lowpass';
      buzzLp.frequency.setValueAtTime(760, t + 0.01);

      const buzzGain = ctx.createGain();
      buzzGain.gain.setValueAtTime(0.0001, t + 0.01);
      buzzGain.gain.linearRampToValueAtTime(0.11, t + 0.02);
      buzzGain.gain.setValueAtTime(0.1, t + 0.105);
      buzzGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);

      buzzA.connect(buzzLp);
      buzzB.connect(buzzLp);
      buzzLp.connect(buzzGain);
      buzzGain.connect(dest);

      buzzA.start(t + 0.01);
      buzzB.start(t + 0.01);
      buzzA.stop(t + 0.145);
      buzzB.stop(t + 0.145);
    }
  }

  public playAngryGibberish(panic = false): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    const syllableCount = panic ? 5 + Math.floor(Math.random() * 3) : 4 + Math.floor(Math.random() * 3);
    const baseVoicePitch = panic
      ? 360 + Math.random() * 140
      : 195 + Math.random() * 115;

    let cursor = now;

    for (let i = 0; i < syllableCount; i++) {
      const sylDur = panic
        ? 0.048 + Math.random() * 0.026
        : 0.068 + Math.random() * 0.036;
      const gap = panic
        ? 0.012 + Math.random() * 0.018
        : 0.02 + Math.random() * 0.028;

      const startPitch = baseVoicePitch * (0.82 + Math.random() * 0.36);
      const contourUp = Math.random() > 0.42;
      const endPitch = contourUp
        ? startPitch * (1.14 + Math.random() * 0.28)
        : startPitch * (0.68 + Math.random() * 0.18);

      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(startPitch, cursor);
      osc.frequency.exponentialRampToValueAtTime(Math.max(70, endPitch), cursor + sylDur);

      // Vowel-like resonant formant bandpass
      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      const formantFreq = panic
        ? 1100 + Math.random() * 1300
        : 750 + Math.random() * 1050;
      formant.frequency.setValueAtTime(formantFreq, cursor);
      formant.frequency.exponentialRampToValueAtTime(
        formantFreq * (0.78 + Math.random() * 0.48),
        cursor + sylDur,
      );
      formant.Q.setValueAtTime(3.4, cursor);

      const gain = ctx.createGain();
      const peak = panic ? 0.24 : 0.2;
      gain.gain.setValueAtTime(0.0001, cursor);
      gain.gain.linearRampToValueAtTime(peak, cursor + 0.01);
      gain.gain.setValueAtTime(peak * 0.85, cursor + sylDur * 0.65);
      gain.gain.exponentialRampToValueAtTime(0.0001, cursor + sylDur);

      osc.connect(formant);
      formant.connect(gain);
      gain.connect(dest);

      osc.start(cursor);
      osc.stop(cursor + sylDur + 0.012);

      cursor += sylDur + gap;
    }
  }

  public playProjectileHit(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const pitchJitter = 0.92 + Math.random() * 0.18;

    // 1. Hollow sheet-metal cab DONK
    const donkOsc = ctx.createOscillator();
    donkOsc.type = 'triangle';
    donkOsc.frequency.setValueAtTime(340 * pitchJitter, now);
    donkOsc.frequency.exponentialRampToValueAtTime(118 * pitchJitter, now + 0.12);

    const donkGain = ctx.createGain();
    donkGain.gain.setValueAtTime(0.0001, now);
    donkGain.gain.linearRampToValueAtTime(0.32, now + 0.004);
    donkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

    donkOsc.connect(donkGain);
    donkGain.connect(dest);
    donkOsc.start(now);
    donkOsc.stop(now + 0.16);

    // 2. Metallic inharmonic CLANG ring
    const clangFreqs = [690 * pitchJitter, 1085 * pitchJitter];
    for (let i = 0; i < clangFreqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(clangFreqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(clangFreqs[i] * 0.91, now + 0.19);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(clangFreqs[i], now);
      bp.Q.setValueAtTime(4.2, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.22 : 0.14, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.22);
    }

    // 3. Sharp impact slap transient
    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoiseBuffer;
    const nFilter = ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.setValueAtTime(2150 * pitchJitter, now);
    nFilter.Q.setValueAtTime(2.2, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.22, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    noise.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(dest);
    noise.start(now, Math.random() * 1.1, 0.06);
  }

  public setVehicleHorn(active: boolean, style: VehicleHornStyle): void {
    const profile = VEHICLE_HORN_PROFILES[style] ?? VEHICLE_HORN_PROFILES.sedan;
    if (
      !this.initialized ||
      !this.ctx ||
      !this.vehicleHornOscA ||
      !this.vehicleHornOscB ||
      !this.vehicleHornFilter ||
      !this.vehicleHornGain
    ) {
      this.vehicleHornActive = false;
      this.vehicleHornStyle = style;
      return;
    }

    if (this.vehicleHornActive === active && (!active || this.vehicleHornStyle === style)) {
      return;
    }

    const wasActive = this.vehicleHornActive;
    const styleChanged = this.vehicleHornStyle !== style;
    this.vehicleHornActive = active;
    this.vehicleHornStyle = style;

    const now = this.ctx.currentTime;
    const oscA = this.vehicleHornOscA;
    const oscB = this.vehicleHornOscB;
    const filter = this.vehicleHornFilter;
    const gain = this.vehicleHornGain;

    if (active) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }

      oscA.type = profile.typeA;
      oscB.type = profile.typeB;
      filter.type = profile.filterType;

      if (!wasActive) {
        oscA.frequency.cancelScheduledValues(now);
        oscB.frequency.cancelScheduledValues(now);
        filter.frequency.cancelScheduledValues(now);
        filter.Q.cancelScheduledValues(now);
        gain.gain.cancelScheduledValues(now);

        oscA.frequency.setValueAtTime(profile.freqA, now);
        oscB.frequency.setValueAtTime(profile.freqB, now);
        filter.frequency.setValueAtTime(profile.filterFreq * 1.18, now);
        filter.frequency.setTargetAtTime(profile.filterFreq, now + 0.025, 0.04);
        filter.Q.setValueAtTime(profile.filterQ, now);

        gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), now);
        gain.gain.linearRampToValueAtTime(profile.heldGain, now + 0.018);
      } else if (styleChanged) {
        oscA.frequency.setTargetAtTime(profile.freqA, now, 0.025);
        oscB.frequency.setTargetAtTime(profile.freqB, now, 0.025);
        filter.frequency.setTargetAtTime(profile.filterFreq, now, 0.025);
        filter.Q.setTargetAtTime(profile.filterQ, now, 0.025);
        gain.gain.setTargetAtTime(profile.heldGain, now, 0.025);
      }
    } else {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), now);
      gain.gain.setTargetAtTime(0.0001, now, 0.024);
      gain.gain.setValueAtTime(0, now + 0.11);
    }
  }

  public playCarHorn(style: VehicleHornStyle = 'sedan'): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const profile = VEHICLE_HORN_PROFILES[style] ?? VEHICLE_HORN_PROFILES.sedan;
    const pitchShift = 0.97 + Math.random() * 0.06;

    for (const pulse of profile.pulses) {
      const t = now + pulse.delay;
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.type = profile.typeA;
      oscB.type = profile.typeB;
      oscA.frequency.setValueAtTime(profile.freqA * pitchShift, t);
      oscB.frequency.setValueAtTime(profile.freqB * pitchShift, t);

      const filter = ctx.createBiquadFilter();
      filter.type = profile.filterType;
      filter.frequency.setValueAtTime(profile.filterFreq, t);
      filter.Q.setValueAtTime(profile.filterQ, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(profile.oneShotGain, t + 0.012);
      env.gain.setValueAtTime(profile.oneShotGain * 0.94, t + Math.max(0.02, pulse.dur - 0.02));
      env.gain.exponentialRampToValueAtTime(0.0001, t + pulse.dur);

      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(env);
      env.connect(dest);

      oscA.start(t);
      oscB.start(t);
      oscA.stop(t + pulse.dur + 0.015);
      oscB.stop(t + pulse.dur + 0.015);
    }
  }

  public playGoreSquish(intensity = 1): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const power = clamp(Number.isFinite(intensity) ? intensity : 1, 0.5, 2.0);
    const ampScale = 0.72 + (power - 0.5) * 0.42;
    const durScale = 0.85 + power * 0.14;

    // 1. Wet splat noise burst sweeping downward 1400 Hz -> 220 Hz
    const wetBuf = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    if (wetBuf) {
      const splatDur = 0.23 * durScale;
      const splatSrc = ctx.createBufferSource();
      splatSrc.buffer = wetBuf;

      const splatFilter = ctx.createBiquadFilter();
      splatFilter.type = 'bandpass';
      splatFilter.Q.setValueAtTime(2.3, now);
      splatFilter.frequency.setValueAtTime(1400 * (0.94 + Math.random() * 0.12), now);
      splatFilter.frequency.exponentialRampToValueAtTime(220, now + splatDur);

      const splatGain = ctx.createGain();
      splatGain.gain.setValueAtTime(0.0001, now);
      splatGain.gain.linearRampToValueAtTime(0.28 * ampScale, now + 0.012);
      splatGain.gain.exponentialRampToValueAtTime(0.0001, now + splatDur);

      splatSrc.connect(splatFilter);
      splatFilter.connect(splatGain);
      splatGain.connect(dest);
      splatSrc.start(now, Math.random() * 0.9, splatDur + 0.03);
    }

    // 2. Crunchy squelch layer (white noise bandpass + slight grit)
    if (this.whiteNoiseBuffer) {
      const crunchDur = 0.11 * durScale;
      const crunchSrc = ctx.createBufferSource();
      crunchSrc.buffer = this.whiteNoiseBuffer;

      const crunchFilter = ctx.createBiquadFilter();
      crunchFilter.type = 'bandpass';
      crunchFilter.Q.setValueAtTime(3.4, now);
      crunchFilter.frequency.setValueAtTime(1900, now);
      crunchFilter.frequency.exponentialRampToValueAtTime(340, now + crunchDur);

      const crunchGain = ctx.createGain();
      crunchGain.gain.setValueAtTime(0.0001, now);
      crunchGain.gain.linearRampToValueAtTime(0.19 * ampScale, now + 0.006);
      crunchGain.gain.exponentialRampToValueAtTime(0.0001, now + crunchDur);

      crunchSrc.connect(crunchFilter);
      if (this.crunchCurve) {
        const shaper = ctx.createWaveShaper();
        shaper.curve = this.crunchCurve;
        crunchFilter.connect(shaper);
        shaper.connect(crunchGain);
      } else {
        crunchFilter.connect(crunchGain);
      }
      crunchGain.connect(dest);
      crunchSrc.start(now, Math.random() * 1.1, crunchDur + 0.02);
    }

    // 3. Low bubbly sine pitch-drop (160 Hz -> 55 Hz) + comic squelch wobble
    const dropDur = 0.19 * durScale;
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(160 * (0.95 + Math.random() * 0.1), now);
    subOsc.frequency.exponentialRampToValueAtTime(55, now + dropDur);

    const wobbleLfo = ctx.createOscillator();
    wobbleLfo.type = 'sine';
    wobbleLfo.frequency.setValueAtTime(28, now);
    const wobbleDepth = ctx.createGain();
    wobbleDepth.gain.setValueAtTime(18 * Math.min(power, 1.5), now);
    wobbleDepth.gain.exponentialRampToValueAtTime(2, now + dropDur);
    wobbleLfo.connect(wobbleDepth);
    wobbleDepth.connect(subOsc.frequency);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.24 * ampScale, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + dropDur);

    subOsc.connect(subGain);
    subGain.connect(dest);
    wobbleLfo.start(now);
    subOsc.start(now);
    wobbleLfo.stop(now + dropDur + 0.02);
    subOsc.stop(now + dropDur + 0.02);

    // 4. Secondary tiny wet bubble pop
    const popStart = now + 0.055;
    const popOsc = ctx.createOscillator();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(240, popStart);
    popOsc.frequency.exponentialRampToValueAtTime(95, popStart + 0.065);

    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.0001, popStart);
    popGain.gain.linearRampToValueAtTime(0.11 * ampScale, popStart + 0.008);
    popGain.gain.exponentialRampToValueAtTime(0.0001, popStart + 0.075);

    popOsc.connect(popGain);
    popGain.connect(dest);
    popOsc.start(popStart);
    popOsc.stop(popStart + 0.085);
  }

  public playCrash(kind: CrashKind, intensity = 0.8): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const power = clamp(intensity, 0.2, 1.3);

    switch (kind) {
      case 'wood':
        this.triggerWoodCrash(ctx, dest, now, power);
        break;
      case 'metal':
        this.triggerMetalCrash(ctx, dest, now, power);
        break;
      case 'house':
        this.triggerHouseCrash(ctx, dest, now, power);
        break;
      case 'car':
        this.triggerCarCrash(ctx, dest, now, power);
        break;
    }
  }

  public playExplosion(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Huge cartoon sub-bass KABOOM pitch drop (110 Hz -> 26 Hz)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(110, now);
    subOsc.frequency.exponentialRampToValueAtTime(26, now + 0.56);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.52, now + 0.01);
    subGain.gain.setTargetAtTime(0.28, now + 0.06, 0.14);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.64);

    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + 0.68);

    // 2. Punchy mid-chest detonation knock
    const punchOsc = ctx.createOscillator();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(220, now);
    punchOsc.frequency.exponentialRampToValueAtTime(48, now + 0.16);

    const punchGain = ctx.createGain();
    punchGain.gain.setValueAtTime(0.0001, now);
    punchGain.gain.linearRampToValueAtTime(0.32, now + 0.005);
    punchGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    punchOsc.connect(punchGain);
    punchGain.connect(dest);
    punchOsc.start(now);
    punchOsc.stop(now + 0.21);

    // 3. Heavy waveshaped low-pass noise blast
    const blast = ctx.createBufferSource();
    blast.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

    const shaper = ctx.createWaveShaper();
    if (this.crunchCurve) {
      shaper.curve = this.crunchCurve;
      shaper.oversample = '2x';
    }

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.8, now);
    lp.frequency.setValueAtTime(1500, now);
    lp.frequency.exponentialRampToValueAtTime(115, now + 0.66);

    const blastGain = ctx.createGain();
    blastGain.gain.setValueAtTime(0.0001, now);
    blastGain.gain.linearRampToValueAtTime(0.42, now + 0.014);
    blastGain.gain.setTargetAtTime(0.22, now + 0.09, 0.15);
    blastGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);

    blast.connect(shaper);
    shaper.connect(lp);
    lp.connect(blastGain);
    blastGain.connect(dest);
    blast.start(now, Math.random() * 0.5, 0.76);

    // 4. Crackling BBQ debris & shrapnel tail
    const crackleCount = 7;
    for (let i = 0; i < crackleCount; i++) {
      const t = now + 0.12 + i * 0.072 + Math.random() * 0.04;
      const fade = 1 - i / (crackleCount + 1);

      const pop = ctx.createBufferSource();
      pop.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400 + Math.random() * 2600, t);
      bp.Q.setValueAtTime(2.6, t);

      const pGain = ctx.createGain();
      pGain.gain.setValueAtTime(0.0001, t);
      pGain.gain.linearRampToValueAtTime(0.18 * fade, t + 0.004);
      pGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055 + Math.random() * 0.035);

      pop.connect(bp);
      bp.connect(pGain);
      pGain.connect(dest);
      pop.start(t, Math.random() * 1.1, 0.11);

      if (i % 2 === 1) {
        // Tiny metallic BBQ lid clatter ping
        const clink = ctx.createOscillator();
        clink.type = 'triangle';
        const f = 920 + Math.random() * 780;
        clink.frequency.setValueAtTime(f, t);
        clink.frequency.exponentialRampToValueAtTime(f * 0.78, t + 0.07);

        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(0.0001, t);
        cGain.gain.linearRampToValueAtTime(0.08 * fade, t + 0.004);
        cGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);

        clink.connect(cGain);
        cGain.connect(dest);
        clink.start(t);
        clink.stop(t + 0.09);
      }
    }
  }

  public playHydrantGeyser(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Pressurized cast-iron hydrant valve POP!
    const popOsc = ctx.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(460, now);
    popOsc.frequency.exponentialRampToValueAtTime(105, now + 0.085);

    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(0.32, now + 0.004);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);

    popOsc.connect(popGain);
    popGain.connect(dest);
    popOsc.start(now);
    popOsc.stop(now + 0.12);

    const pingOsc = ctx.createOscillator();
    pingOsc.type = 'sine';
    pingOsc.frequency.setValueAtTime(1480, now);
    pingOsc.frequency.exponentialRampToValueAtTime(1120, now + 0.12);

    const pingGain = ctx.createGain();
    pingGain.gain.setValueAtTime(0.0001, now);
    pingGain.gain.linearRampToValueAtTime(0.14, now + 0.004);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    pingOsc.connect(pingGain);
    pingGain.connect(dest);
    pingOsc.start(now);
    pingOsc.stop(now + 0.15);

    // 2. Rushing high-bandpass water spray hiss (~1800 Hz modulated)
    const sprayDur = 1.05;
    const spray = ctx.createBufferSource();
    spray.buffer = this.whiteNoiseBuffer;
    spray.loop = true;

    const sprayBp = ctx.createBiquadFilter();
    sprayBp.type = 'bandpass';
    sprayBp.frequency.setValueAtTime(1800, now + 0.02);
    sprayBp.Q.setValueAtTime(1.5, now + 0.02);

    // Modulate spray center frequency for dynamic rushing water surge
    const surgeLfo = ctx.createOscillator();
    surgeLfo.type = 'sine';
    surgeLfo.frequency.setValueAtTime(6.8, now + 0.02);

    const surgeDepth = ctx.createGain();
    surgeDepth.gain.setValueAtTime(420, now + 0.02);

    surgeLfo.connect(surgeDepth);
    surgeDepth.connect(sprayBp.frequency);

    const sprayGain = ctx.createGain();
    sprayGain.gain.setValueAtTime(0.0001, now + 0.02);
    sprayGain.gain.linearRampToValueAtTime(0.28, now + 0.08);
    sprayGain.gain.setTargetAtTime(0.2, now + 0.25, 0.22);
    sprayGain.gain.exponentialRampToValueAtTime(0.0001, now + sprayDur);

    spray.connect(sprayBp);
    sprayBp.connect(sprayGain);
    sprayGain.connect(dest);

    surgeLfo.start(now + 0.02);
    spray.start(now + 0.02, Math.random() * 0.6);
    surgeLfo.stop(now + sprayDur + 0.03);
    spray.stop(now + sprayDur + 0.03);

    // 3. Bubbly water splashes & upward bloop chirps
    const bubbleCount = 7;
    for (let i = 0; i < bubbleCount; i++) {
      const t = now + 0.07 + i * 0.115 + Math.random() * 0.04;
      const bubble = ctx.createOscillator();
      bubble.type = 'sine';
      const startF = 340 + Math.random() * 440;
      bubble.frequency.setValueAtTime(startF, t);
      bubble.frequency.exponentialRampToValueAtTime(startF * 1.72, t + 0.055);

      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.0001, t);
      bGain.gain.linearRampToValueAtTime(0.11 * (1 - i * 0.09), t + 0.008);
      bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.068);

      bubble.connect(bGain);
      bGain.connect(dest);
      bubble.start(t);
      bubble.stop(t + 0.075);
    }
  }

  public playTrampolineBoing(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 0.65;

    // 1. Taut canvas landing thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(140, now);
    thump.frequency.exponentialRampToValueAtTime(68, now + 0.07);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(0.24, now + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    thump.connect(thumpGain);
    thumpGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.095);

    // 2. Big comical cartoon spring BOIOIOING! (130 -> 420 Hz with decaying 14 Hz pitch wobble)
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(130, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(420, now + 0.14);
    bodyOsc.frequency.exponentialRampToValueAtTime(340, now + dur);

    const shimmerOsc = ctx.createOscillator();
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.setValueAtTime(260, now);
    shimmerOsc.frequency.exponentialRampToValueAtTime(840, now + 0.14);
    shimmerOsc.frequency.exponentialRampToValueAtTime(680, now + dur);

    const wobbleLfo = ctx.createOscillator();
    wobbleLfo.type = 'sine';
    wobbleLfo.frequency.setValueAtTime(14, now);

    const wobbleDepth = ctx.createGain();
    wobbleDepth.gain.setValueAtTime(105, now);
    wobbleDepth.gain.exponentialRampToValueAtTime(5, now + dur);

    const shimmerWobbleDepth = ctx.createGain();
    shimmerWobbleDepth.gain.setValueAtTime(140, now);
    shimmerWobbleDepth.gain.exponentialRampToValueAtTime(8, now + dur);

    wobbleLfo.connect(wobbleDepth);
    wobbleDepth.connect(bodyOsc.frequency);
    wobbleLfo.connect(shimmerWobbleDepth);
    shimmerWobbleDepth.connect(shimmerOsc.frequency);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.3, now + 0.015);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.0001, now);
    shimmerGain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.72);

    bodyOsc.connect(bodyGain);
    shimmerOsc.connect(shimmerGain);
    bodyGain.connect(dest);
    shimmerGain.connect(dest);

    wobbleLfo.start(now);
    bodyOsc.start(now);
    shimmerOsc.start(now);
    wobbleLfo.stop(now + dur + 0.02);
    bodyOsc.stop(now + dur + 0.02);
    shimmerOsc.stop(now + dur + 0.02);
  }

  public playComboChime(combo: number): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Bright C-major pentatonic scale from C5 up to C7 (x2..x12 clamped nicely)
    const pentatonicSemitones = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    const stepIndex = clamp(Math.round(combo) - 2, 0, pentatonicSemitones.length - 1);
    const baseFreq = 523.25 * Math.pow(2, pentatonicSemitones[stepIndex] / 12);

    // 1. Crisp marimba / synth ping fundamental
    const mainOsc = ctx.createOscillator();
    mainOsc.type = 'triangle';
    mainOsc.frequency.setValueAtTime(baseFreq, now);

    const mainGain = ctx.createGain();
    mainGain.gain.setValueAtTime(0.0001, now);
    mainGain.gain.linearRampToValueAtTime(0.24, now + 0.005);
    mainGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    mainOsc.connect(mainGain);
    mainGain.connect(dest);
    mainOsc.start(now);
    mainOsc.stop(now + 0.3);

    // 2. Percussive mallet overtone (octave harmonic)
    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(baseFreq * 2, now);

    const overGain = ctx.createGain();
    overGain.gain.setValueAtTime(0.0001, now);
    overGain.gain.linearRampToValueAtTime(0.11, now + 0.004);
    overGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    overtone.connect(overGain);
    overGain.connect(dest);
    overtone.start(now);
    overtone.stop(now + 0.15);

    // 3. Extra joyful fifth/octave sparkle at high combos
    if (combo >= 5) {
      const sparkleTime = now + 0.055;
      const sparkleOsc = ctx.createOscillator();
      sparkleOsc.type = 'sine';
      sparkleOsc.frequency.setValueAtTime(
        Math.min(3135.96, baseFreq * (combo >= 8 ? 1.5 : 1.25)),
        sparkleTime,
      );

      const sparkleGain = ctx.createGain();
      sparkleGain.gain.setValueAtTime(0.0001, sparkleTime);
      sparkleGain.gain.linearRampToValueAtTime(0.14, sparkleTime + 0.005);
      sparkleGain.gain.exponentialRampToValueAtTime(0.0001, sparkleTime + 0.22);

      sparkleOsc.connect(sparkleGain);
      sparkleGain.connect(dest);
      sparkleOsc.start(sparkleTime);
      sparkleOsc.stop(sparkleTime + 0.24);
    }
  }

  public playIbisSquawk(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;

    // Two comical nasal Aussie Bin Chicken KAAAWK! honks
    const honks: Array<{ delay: number; dur: number; startPitch: number; endPitch: number }> = [
      { delay: 0.0, dur: 0.16, startPitch: 315 * jitter, endPitch: 240 * jitter },
      { delay: 0.2, dur: 0.22, startPitch: 340 * jitter, endPitch: 210 * jitter },
    ];

    for (const honk of honks) {
      const t = now + honk.delay;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(honk.startPitch, t);
      osc.frequency.exponentialRampToValueAtTime(honk.endPitch, t + honk.dur);

      // Fast comedic squawk vibrato
      const vib = ctx.createOscillator();
      vib.type = 'sine';
      vib.frequency.setValueAtTime(28, t);

      const vibDepth = ctx.createGain();
      vibDepth.gain.setValueAtTime(19, t);

      vib.connect(vibDepth);
      vibDepth.connect(osc.frequency);

      // Sharp nasal bandpass formant (~950 -> 680 Hz)
      const nasalBp = ctx.createBiquadFilter();
      nasalBp.type = 'bandpass';
      nasalBp.Q.setValueAtTime(5.6, t);
      nasalBp.frequency.setValueAtTime(950 * jitter, t);
      nasalBp.frequency.exponentialRampToValueAtTime(680 * jitter, t + honk.dur);

      // Secondary upper honk resonance for authentic bin-chicken squawk
      const upperBp = ctx.createBiquadFilter();
      upperBp.type = 'bandpass';
      upperBp.Q.setValueAtTime(4.2, t);
      upperBp.frequency.setValueAtTime(1950 * jitter, t);
      upperBp.frequency.exponentialRampToValueAtTime(1450 * jitter, t + honk.dur);

      const nasalMix = ctx.createGain();
      nasalMix.gain.setValueAtTime(0.85, t);
      const upperMix = ctx.createGain();
      upperMix.gain.setValueAtTime(0.4, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.3, t + 0.014);
      env.gain.setValueAtTime(0.26, t + honk.dur * 0.65);
      env.gain.exponentialRampToValueAtTime(0.0001, t + honk.dur);

      osc.connect(nasalBp);
      osc.connect(upperBp);
      nasalBp.connect(nasalMix);
      upperBp.connect(upperMix);
      nasalMix.connect(env);
      upperMix.connect(env);
      env.connect(dest);

      vib.start(t);
      osc.start(t);
      vib.stop(t + honk.dur + 0.02);
      osc.stop(t + honk.dur + 0.02);
    }
  }

  public playDuckQuack(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    // Two rapid cute nasal cartoon QUACK-QUACK! sawtooth pulses sweeping 680 -> 480 Hz
    const pulses: Array<{ delay: number; dur: number; pitchMult: number }> = [
      { delay: 0.0, dur: 0.115, pitchMult: 1.0 * jitter },
      { delay: 0.145, dur: 0.14, pitchMult: 1.04 * jitter },
    ];

    for (const pulse of pulses) {
      const t = now + pulse.delay;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(680 * pulse.pitchMult, t);
      osc.frequency.exponentialRampToValueAtTime(480 * pulse.pitchMult, t + pulse.dur);

      // Resonant nasal bandpass formant for authentic duck quack character
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(5.2, t);
      bp.frequency.setValueAtTime(1180 * pulse.pitchMult, t);
      bp.frequency.exponentialRampToValueAtTime(760 * pulse.pitchMult, t + pulse.dur);

      // Gentle secondary upper nasal warmth
      const upperBp = ctx.createBiquadFilter();
      upperBp.type = 'bandpass';
      upperBp.Q.setValueAtTime(3.6, t);
      upperBp.frequency.setValueAtTime(2150 * pulse.pitchMult, t);
      upperBp.frequency.exponentialRampToValueAtTime(1480 * pulse.pitchMult, t + pulse.dur);

      const mainMix = ctx.createGain();
      mainMix.gain.setValueAtTime(0.85, t);
      const upperMix = ctx.createGain();
      upperMix.gain.setValueAtTime(0.32, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.26, t + 0.01);
      env.gain.setValueAtTime(0.22, t + pulse.dur * 0.62);
      env.gain.exponentialRampToValueAtTime(0.0001, t + pulse.dur);

      osc.connect(bp);
      osc.connect(upperBp);
      bp.connect(mainMix);
      upperBp.connect(upperMix);
      mainMix.connect(env);
      upperMix.connect(env);
      env.connect(dest);

      osc.start(t);
      osc.stop(t + pulse.dur + 0.02);
    }
  }

  public playWaterSplash(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Juicy bandpass-filtered noise splash sweeping 1400 -> 500 Hz
    const noiseBuf = this.whiteNoiseBuffer ?? this.pinkNoiseBuffer;
    if (noiseBuf) {
      const splash = ctx.createBufferSource();
      splash.buffer = noiseBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.5, now);
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(500, now + 0.42);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.32, now + 0.018);
      env.gain.setTargetAtTime(0.14, now + 0.08, 0.09);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

      splash.connect(bp);
      bp.connect(env);
      env.connect(dest);
      splash.start(now, Math.random() * 0.8, 0.48);

      // Subtle high spray mist tail
      const spray = ctx.createBufferSource();
      spray.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2200, now + 0.02);
      const sprayGain = ctx.createGain();
      sprayGain.gain.setValueAtTime(0.0001, now + 0.02);
      sprayGain.gain.linearRampToValueAtTime(0.1, now + 0.05);
      sprayGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

      spray.connect(hp);
      hp.connect(sprayGain);
      sprayGain.connect(dest);
      spray.start(now + 0.02, Math.random() * 0.8, 0.36);
    }

    // 2. Soft low water-plop transient
    const plop = ctx.createOscillator();
    plop.type = 'sine';
    plop.frequency.setValueAtTime(145, now);
    plop.frequency.exponentialRampToValueAtTime(58, now + 0.11);

    const plopGain = ctx.createGain();
    plopGain.gain.setValueAtTime(0.0001, now);
    plopGain.gain.linearRampToValueAtTime(0.2, now + 0.008);
    plopGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    plop.connect(plopGain);
    plopGain.connect(dest);
    plop.start(now);
    plop.stop(now + 0.14);

    // 3. Bubbly resonant rising sine blips!
    const bubbles: Array<{ delay: number; startHz: number; endHz: number; dur: number; amp: number }> = [
      { delay: 0.045, startHz: 290, endHz: 660, dur: 0.065, amp: 0.13 },
      { delay: 0.115, startHz: 390, endHz: 860, dur: 0.06, amp: 0.12 },
      { delay: 0.19, startHz: 340, endHz: 780, dur: 0.068, amp: 0.11 },
      { delay: 0.265, startHz: 460, endHz: 1020, dur: 0.058, amp: 0.095 },
      { delay: 0.34, startHz: 420, endHz: 910, dur: 0.062, amp: 0.075 },
    ];

    for (const b of bubbles) {
      const t = now + b.delay + Math.random() * 0.014;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(b.startHz, t);
      osc.frequency.exponentialRampToValueAtTime(b.endHz, t + b.dur);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(3.2, t);
      bp.frequency.setValueAtTime(b.endHz * 0.9, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(b.amp, t + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + b.dur);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + b.dur + 0.015);
    }
  }

  public playMechTransform(toMech: boolean): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Classic iconic Transformers-style "chk-chk-whirrr-KA-CHUNK!"
    // 4 rapid staggered metallic pitch-stepping filtered square/sawtooth bursts
    const ascendingSteps: Array<{
      delay: number;
      dur: number;
      sqStart: number;
      sqEnd: number;
      bpStart: number;
      bpEnd: number;
    }> = [
      { delay: 0.0, dur: 0.092, sqStart: 220, sqEnd: 340, bpStart: 920, bpEnd: 1520 },
      { delay: 0.088, dur: 0.095, sqStart: 320, sqEnd: 490, bpStart: 1280, bpEnd: 2080 },
      { delay: 0.182, dur: 0.105, sqStart: 440, sqEnd: 690, bpStart: 1680, bpEnd: 2680 },
      { delay: 0.288, dur: 0.13, sqStart: 590, sqEnd: 940, bpStart: 2150, bpEnd: 3300 },
    ];

    const steps = toMech
      ? ascendingSteps
      : ascendingSteps.map((s, idx) => {
          const rev = ascendingSteps[ascendingSteps.length - 1 - idx];
          return {
            delay: s.delay,
            dur: s.dur,
            sqStart: rev.sqEnd,
            sqEnd: rev.sqStart,
            bpStart: rev.bpEnd,
            bpEnd: rev.bpStart,
          };
        });

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const t = now + step.delay;

      // Dual robotic oscillators (square + sawtooth octave/fifth harmonic)
      const sqOsc = ctx.createOscillator();
      sqOsc.type = 'square';
      sqOsc.frequency.setValueAtTime(step.sqStart, t);
      sqOsc.frequency.exponentialRampToValueAtTime(step.sqEnd, t + step.dur);

      const sawOsc = ctx.createOscillator();
      sawOsc.type = 'sawtooth';
      sawOsc.frequency.setValueAtTime(step.sqStart * 1.5, t);
      sawOsc.frequency.exponentialRampToValueAtTime(step.sqEnd * 1.5, t + step.dur);

      // Fast metallic ratchet FM wobble for crunchy robotic gear texture
      const modLfo = ctx.createOscillator();
      modLfo.type = 'square';
      modLfo.frequency.setValueAtTime(toMech ? 44 + i * 8 : 68 - i * 8, t);
      const modDepth = ctx.createGain();
      modDepth.gain.setValueAtTime(step.sqStart * 0.22, t);
      modLfo.connect(modDepth);
      modDepth.connect(sqOsc.frequency);
      modDepth.connect(sawOsc.frequency);

      const sqMix = ctx.createGain();
      sqMix.gain.setValueAtTime(0.55, t);
      const sawMix = ctx.createGain();
      sawMix.gain.setValueAtTime(0.45, t);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(4.6, t);
      bp.frequency.setValueAtTime(step.bpStart, t);
      bp.frequency.exponentialRampToValueAtTime(step.bpEnd, t + step.dur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.22, t + 0.008);
      env.gain.setValueAtTime(0.18, t + step.dur * 0.7);
      env.gain.exponentialRampToValueAtTime(0.0001, t + step.dur);

      sqOsc.connect(sqMix);
      sawOsc.connect(sawMix);
      sqMix.connect(bp);
      sawMix.connect(bp);
      bp.connect(env);
      env.connect(dest);

      modLfo.start(t);
      sqOsc.start(t);
      sawOsc.start(t);
      modLfo.stop(t + step.dur + 0.015);
      sqOsc.stop(t + step.dur + 0.015);
      sawOsc.stop(t + step.dur + 0.015);
    }

    // Final heavy mechanical KA-CHUNK! latch impact
    const lockTime = now + 0.41;
    const chunkOsc = ctx.createOscillator();
    chunkOsc.type = 'triangle';
    chunkOsc.frequency.setValueAtTime(toMech ? 165 : 130, lockTime);
    chunkOsc.frequency.exponentialRampToValueAtTime(38, lockTime + 0.16);

    const chunkGain = ctx.createGain();
    chunkGain.gain.setValueAtTime(0.0001, lockTime);
    chunkGain.gain.linearRampToValueAtTime(0.36, lockTime + 0.007);
    chunkGain.gain.exponentialRampToValueAtTime(0.0001, lockTime + 0.18);

    chunkOsc.connect(chunkGain);
    chunkGain.connect(dest);
    chunkOsc.start(lockTime);
    chunkOsc.stop(lockTime + 0.2);

    // Metallic servo latch clank + brief pneumatic click
    if (this.whiteNoiseBuffer) {
      const clank = ctx.createBufferSource();
      clank.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.6, lockTime);
      bp.frequency.setValueAtTime(toMech ? 2400 : 1600, lockTime);
      bp.frequency.exponentialRampToValueAtTime(720, lockTime + 0.11);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.0001, lockTime);
      cGain.gain.linearRampToValueAtTime(0.24, lockTime + 0.005);
      cGain.gain.exponentialRampToValueAtTime(0.0001, lockTime + 0.12);

      clank.connect(bp);
      bp.connect(cGain);
      cGain.connect(dest);
      clank.start(lockTime, Math.random() * 0.9, 0.14);
    }
  }

  public playMechStomp(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Heavy bassy mechanical THOOM! (sub-sine pitch drop 95 -> 32 Hz)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(95, now);
    subOsc.frequency.exponentialRampToValueAtTime(32, now + 0.26);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);

    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + 0.33);

    // 2. Mid-bass impact body punch so stomp hits hard on small speakers too
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(145, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(46, now + 0.14);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.22, now + 0.005);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(dest);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.18);

    // 3. Brief metallic servo click + ground thud crunch
    const servoOsc = ctx.createOscillator();
    servoOsc.type = 'square';
    servoOsc.frequency.setValueAtTime(1180, now);
    servoOsc.frequency.exponentialRampToValueAtTime(640, now + 0.045);

    const servoBp = ctx.createBiquadFilter();
    servoBp.type = 'bandpass';
    servoBp.Q.setValueAtTime(3.8, now);
    servoBp.frequency.setValueAtTime(1550, now);

    const servoGain = ctx.createGain();
    servoGain.gain.setValueAtTime(0.0001, now);
    servoGain.gain.linearRampToValueAtTime(0.14, now + 0.003);
    servoGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);

    servoOsc.connect(servoBp);
    servoBp.connect(servoGain);
    servoGain.connect(dest);
    servoOsc.start(now);
    servoOsc.stop(now + 0.06);

    if (this.whiteNoiseBuffer) {
      const thudNoise = ctx.createBufferSource();
      thudNoise.buffer = this.whiteNoiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(95, now + 0.16);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.22, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      thudNoise.connect(lp);
      lp.connect(nGain);
      nGain.connect(dest);
      thudNoise.start(now, Math.random() * 0.9, 0.2);
    }
  }

  public playHealGulp(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Two cartoon "gulp-gulp!" rising bubble tones (Aussie Servo Pie & Iced Coffee!)
    const gulps: Array<{ delay: number; startHz: number; peakHz: number; endHz: number; dur: number }> = [
      { delay: 0.0, startHz: 215, peakHz: 510, endHz: 320, dur: 0.12 },
      { delay: 0.14, startHz: 255, peakHz: 600, endHz: 375, dur: 0.125 },
    ];

    for (const g of gulps) {
      const t = now + g.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(g.startHz, t);
      osc.frequency.exponentialRampToValueAtTime(g.peakHz, t + g.dur * 0.62);
      osc.frequency.exponentialRampToValueAtTime(g.endHz, t + g.dur);

      const bodyHarm = ctx.createOscillator();
      bodyHarm.type = 'triangle';
      bodyHarm.frequency.setValueAtTime(g.startHz * 1.5, t);
      bodyHarm.frequency.exponentialRampToValueAtTime(g.peakHz * 1.5, t + g.dur * 0.62);
      bodyHarm.frequency.exponentialRampToValueAtTime(g.endHz * 1.5, t + g.dur);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.28, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.24, t + 0.016);
      env.gain.setValueAtTime(0.2, t + g.dur * 0.65);
      env.gain.exponentialRampToValueAtTime(0.0001, t + g.dur);

      osc.connect(env);
      bodyHarm.connect(harmGain);
      harmGain.connect(env);
      env.connect(dest);

      osc.start(t);
      bodyHarm.start(t);
      osc.stop(t + g.dur + 0.015);
      bodyHarm.stop(t + g.dur + 0.015);
    }

    // 2. Refreshing sparkle heal chime (G5 -> B5 -> D6 -> G6)
    const sparkles: Array<{ delay: number; freq: number; dur: number; amp: number }> = [
      { delay: 0.28, freq: 783.99, dur: 0.16, amp: 0.14 },
      { delay: 0.33, freq: 987.77, dur: 0.17, amp: 0.15 },
      { delay: 0.38, freq: 1174.66, dur: 0.19, amp: 0.16 },
      { delay: 0.43, freq: 1567.98, dur: 0.34, amp: 0.18 },
    ];

    for (const s of sparkles) {
      const t = now + s.delay;
      const chime = ctx.createOscillator();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(s.freq, t);

      const shimmer = ctx.createOscillator();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(s.freq * 2, t);

      const shimmerGain = ctx.createGain();
      shimmerGain.gain.setValueAtTime(0.22, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(s.amp, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + s.dur);

      chime.connect(gain);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(gain);
      gain.connect(dest);

      chime.start(t);
      shimmer.start(t);
      chime.stop(t + s.dur + 0.015);
      shimmer.stop(t + s.dur + 0.015);
    }
  }

  public setBlackHoleHum(intensity: number): void {
    const level = clamp(Number.isFinite(intensity) ? intensity : 0, 0, 1);
    this.blackHoleIntensity = level;

    if (!this.initialized || !this.ctx || !this.blackHoleGain) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.muted || level <= 0.005) {
      this.blackHoleGain.gain.setTargetAtTime(0, now, 0.055);
      return;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const targetGain = 0.035 + Math.pow(level, 1.15) * 0.24;
    this.blackHoleGain.gain.setTargetAtTime(targetGain, now, 0.06);

    if (this.blackHoleWarbleFilter) {
      this.blackHoleWarbleFilter.frequency.setTargetAtTime(140 + level * 140, now, 0.06);
    }
    if (this.blackHoleLfo) {
      this.blackHoleLfo.frequency.setTargetAtTime(3.2 + level * 1.1, now, 0.08);
    }
  }

  public playBlackHoleSpawn(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Inverse-whoosh gravity suction pull building into collapse point
    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      const intake = ctx.createBufferSource();
      intake.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

      const intakeBp = ctx.createBiquadFilter();
      intakeBp.type = 'bandpass';
      intakeBp.Q.setValueAtTime(3.6, now);
      intakeBp.frequency.setValueAtTime(220, now);
      intakeBp.frequency.exponentialRampToValueAtTime(2350, now + 0.39);

      const intakeGain = ctx.createGain();
      intakeGain.gain.setValueAtTime(0.0001, now);
      intakeGain.gain.exponentialRampToValueAtTime(0.24, now + 0.38);
      intakeGain.gain.linearRampToValueAtTime(0.0001, now + 0.42);

      intake.connect(intakeBp);
      intakeBp.connect(intakeGain);
      intakeGain.connect(dest);
      intake.start(now, Math.random() * 0.6, 0.44);
    }

    // 2. Dramatic downward VWOOOOOMP! gravity collapse into deep bass boom
    const dropStart = now + 0.34;
    const dropEnd = dropStart + 1.12;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(270, dropStart);
    subOsc.frequency.exponentialRampToValueAtTime(52, dropStart + 0.32);
    subOsc.frequency.exponentialRampToValueAtTime(32, dropEnd);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, dropStart);
    subGain.gain.linearRampToValueAtTime(0.42, dropStart + 0.055);
    subGain.gain.setTargetAtTime(0.22, dropStart + 0.18, 0.22);
    subGain.gain.exponentialRampToValueAtTime(0.0001, dropEnd);

    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(dropStart);
    subOsc.stop(dropEnd + 0.03);

    // Resonant gritty sci-fi warp layer sweeping down with the boom
    const warpOsc = ctx.createOscillator();
    warpOsc.type = 'sawtooth';
    warpOsc.frequency.setValueAtTime(195, dropStart);
    warpOsc.frequency.exponentialRampToValueAtTime(38, dropStart + 0.85);

    const warpLp = ctx.createBiquadFilter();
    warpLp.type = 'lowpass';
    warpLp.Q.setValueAtTime(5.2, dropStart);
    warpLp.frequency.setValueAtTime(1400, dropStart);
    warpLp.frequency.exponentialRampToValueAtTime(95, dropStart + 0.92);

    const warpGain = ctx.createGain();
    warpGain.gain.setValueAtTime(0.0001, dropStart);
    warpGain.gain.linearRampToValueAtTime(0.22, dropStart + 0.05);
    warpGain.gain.exponentialRampToValueAtTime(0.0001, dropStart + 0.95);

    warpOsc.connect(warpLp);
    warpLp.connect(warpGain);
    warpGain.connect(dest);
    warpOsc.start(dropStart);
    warpOsc.stop(dropStart + 0.98);

    // 3. Shimmering resonant sci-fi overtone halo
    const shimmerStart = now + 0.38;
    const shimmerEnd = shimmerStart + 1.15;
    const shimmerFreqs = [622.25, 628.8, 932.33];

    const shimmerLfo = ctx.createOscillator();
    shimmerLfo.type = 'sine';
    shimmerLfo.frequency.setValueAtTime(5.2, shimmerStart);

    const shimmerLfoDepth = ctx.createGain();
    shimmerLfoDepth.gain.setValueAtTime(9.5, shimmerStart);
    shimmerLfo.connect(shimmerLfoDepth);

    const shimmerBp = ctx.createBiquadFilter();
    shimmerBp.type = 'bandpass';
    shimmerBp.frequency.setValueAtTime(840, shimmerStart);
    shimmerBp.Q.setValueAtTime(2.6, shimmerStart);

    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.0001, shimmerStart);
    shimmerGain.gain.linearRampToValueAtTime(0.11, shimmerStart + 0.14);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, shimmerEnd);

    shimmerBp.connect(shimmerGain);
    shimmerGain.connect(dest);

    for (const freq of shimmerFreqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, shimmerStart);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, shimmerEnd);
      shimmerLfoDepth.connect(osc.frequency);
      osc.connect(shimmerBp);
      osc.start(shimmerStart);
      osc.stop(shimmerEnd + 0.03);
    }
    shimmerLfo.start(shimmerStart);
    shimmerLfo.stop(shimmerEnd + 0.03);
  }

  public playBlackHoleEject(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Punchy pneumatic air-cannon FWOOMP! thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(195, now);
    thump.frequency.exponentialRampToValueAtTime(46, now + 0.17);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(0.36, now + 0.008);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);

    thump.connect(thumpGain);
    thumpGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.23);

    if (this.whiteNoiseBuffer) {
      const burst = ctx.createBufferSource();
      burst.buffer = this.whiteNoiseBuffer;

      const burstBp = ctx.createBiquadFilter();
      burstBp.type = 'bandpass';
      burstBp.Q.setValueAtTime(1.8, now);
      burstBp.frequency.setValueAtTime(380, now);
      burstBp.frequency.exponentialRampToValueAtTime(1850, now + 0.09);
      burstBp.frequency.exponentialRampToValueAtTime(340, now + 0.25);

      const burstGain = ctx.createGain();
      burstGain.gain.setValueAtTime(0.0001, now);
      burstGain.gain.linearRampToValueAtTime(0.28, now + 0.014);
      burstGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.27);

      burst.connect(burstBp);
      burstBp.connect(burstGain);
      burstGain.connect(dest);
      burst.start(now, Math.random() * 0.9, 0.29);
    }

    // 2. Energetic sci-fi ZING! singularity launch sweep
    const zingStart = now + 0.03;
    const zingEnd = zingStart + 0.44;

    const zingOscA = ctx.createOscillator();
    zingOscA.type = 'triangle';
    zingOscA.frequency.setValueAtTime(260, zingStart);
    zingOscA.frequency.exponentialRampToValueAtTime(1520, zingStart + 0.14);
    zingOscA.frequency.exponentialRampToValueAtTime(840, zingEnd);

    const zingOscB = ctx.createOscillator();
    zingOscB.type = 'sine';
    zingOscB.frequency.setValueAtTime(525, zingStart);
    zingOscB.frequency.exponentialRampToValueAtTime(2280, zingStart + 0.16);
    zingOscB.frequency.exponentialRampToValueAtTime(1180, zingEnd);

    const zingBp = ctx.createBiquadFilter();
    zingBp.type = 'bandpass';
    zingBp.Q.setValueAtTime(2.8, zingStart);
    zingBp.frequency.setValueAtTime(900, zingStart);
    zingBp.frequency.exponentialRampToValueAtTime(2400, zingStart + 0.15);
    zingBp.frequency.exponentialRampToValueAtTime(1100, zingEnd);

    const zingGain = ctx.createGain();
    zingGain.gain.setValueAtTime(0.0001, zingStart);
    zingGain.gain.linearRampToValueAtTime(0.22, zingStart + 0.025);
    zingGain.gain.exponentialRampToValueAtTime(0.0001, zingEnd);

    zingOscA.connect(zingBp);
    zingOscB.connect(zingBp);
    zingBp.connect(zingGain);
    zingGain.connect(dest);

    zingOscA.start(zingStart);
    zingOscB.start(zingStart);
    zingOscA.stop(zingEnd + 0.02);
    zingOscB.stop(zingEnd + 0.02);
  }

  public playUnderwaterBubbles(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Shared muffled underwater lowpass filter
    const waterLp = ctx.createBiquadFilter();
    waterLp.type = 'lowpass';
    waterLp.frequency.setValueAtTime(920, now);
    waterLp.Q.setValueAtTime(1.5, now);
    waterLp.connect(dest);

    // 5-7 rapid upward-chirping sine bubbles ("blub-blub-blub")
    const count = 5 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const t = now + i * 0.062 + Math.random() * 0.024;
      const dur = 0.056 + Math.random() * 0.028;
      const startHz = 195 + i * 38 + Math.random() * 145;
      const endHz = startHz * (2.15 + Math.random() * 0.45);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startHz, t);
      osc.frequency.exponentialRampToValueAtTime(endHz, t + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.16 + Math.random() * 0.06, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(gain);
      gain.connect(waterLp);
      osc.start(t);
      osc.stop(t + dur + 0.015);
    }

    // Subtle muffled aquatic wash underneath the bubble cascade
    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      const wash = ctx.createBufferSource();
      wash.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

      const washLp = ctx.createBiquadFilter();
      washLp.type = 'lowpass';
      washLp.frequency.setValueAtTime(280, now);
      washLp.Q.setValueAtTime(1.2, now);

      const washGain = ctx.createGain();
      washGain.gain.setValueAtTime(0.0001, now);
      washGain.gain.linearRampToValueAtTime(0.07, now + 0.06);
      washGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

      wash.connect(washLp);
      washLp.connect(washGain);
      washGain.connect(dest);
      wash.start(now, Math.random() * 0.8, 0.52);
    }
  }

  public playTaxiBell(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Classic bright retro taxi meter / hotel desk DING-DING! double bell chime
    const strikes: Array<{ delay: number; decayMult: number; gainMult: number }> = [
      { delay: 0.0, decayMult: 0.65, gainMult: 0.92 },
      { delay: 0.165, decayMult: 1.25, gainMult: 1.0 },
    ];

    // Authentic bright brass desk-bell partials (C7 fundamental + octave + metallic 2.76x partial)
    const partials: Array<{ freq: number; amp: number; dur: number }> = [
      { freq: 2093.0, amp: 0.16, dur: 0.44 },
      { freq: 4186.0, amp: 0.085, dur: 0.3 },
      { freq: 5785.0, amp: 0.055, dur: 0.18 },
    ];

    for (const strike of strikes) {
      const t = now + strike.delay;

      for (const p of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq, t);

        const dur = p.dur * strike.decayMult;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(p.amp * strike.gainMult, t + 0.0025);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        osc.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + dur + 0.015);
      }

      // Crisp metallic clapper ping transient
      const click = ctx.createOscillator();
      click.type = 'triangle';
      click.frequency.setValueAtTime(6400, t);
      click.frequency.exponentialRampToValueAtTime(3400, t + 0.012);

      const clickGain = ctx.createGain();
      clickGain.gain.setValueAtTime(0.0001, t);
      clickGain.gain.linearRampToValueAtTime(0.06 * strike.gainMult, t + 0.0015);
      clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.016);

      click.connect(clickGain);
      clickGain.connect(dest);
      click.start(t);
      click.stop(t + 0.02);
    }
  }

  public playRepairWrench(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Three crisp pneumatic impact-wrench ratchets ("zzzt-zzzt-zzzt!")
    const burstStarts = [0.0, 0.115, 0.23];
    for (let b = 0; b < burstStarts.length; b++) {
      const burstStart = now + burstStarts[b];
      const pulseCount = 4;
      for (let p = 0; p < pulseCount; p++) {
        const t = burstStart + p * 0.019;
        const pitch = 780 + b * 95 + p * 45;

        // Metallic ratchet tooth impact
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(pitch, t);
        osc.frequency.exponentialRampToValueAtTime(pitch * 0.52, t + 0.015);

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2100 + b * 240, t);
        bp.Q.setValueAtTime(3.2, t);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.14, t + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.017);

        osc.connect(bp);
        bp.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + 0.02);
      }

      // Pneumatic air hiss puff accompanying each ratchet burst
      if (this.whiteNoiseBuffer) {
        const air = ctx.createBufferSource();
        air.buffer = this.whiteNoiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(3400 + b * 320, burstStart);
        hp.Q.setValueAtTime(1.8, burstStart);

        const airGain = ctx.createGain();
        airGain.gain.setValueAtTime(0.0001, burstStart);
        airGain.gain.linearRampToValueAtTime(0.095, burstStart + 0.01);
        airGain.gain.exponentialRampToValueAtTime(0.0001, burstStart + 0.08);

        air.connect(hp);
        hp.connect(airGain);
        airGain.connect(dest);
        air.start(burstStart, Math.random() * 1.1, 0.09);
      }
    }

    // 2. Upbeat ascending repair completion chime (G5 -> B5 -> D6 -> G6)
    const chimeNotes = [
      { freq: 783.99, delay: 0.35, dur: 0.14, amp: 0.13 },
      { freq: 987.77, delay: 0.425, dur: 0.15, amp: 0.14 },
      { freq: 1174.66, delay: 0.5, dur: 0.18, amp: 0.15 },
      { freq: 1567.98, delay: 0.58, dur: 0.36, amp: 0.18 },
    ];

    for (const note of chimeNotes) {
      const t = now + note.delay;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, t);

      const shimmer = ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(note.freq * 2, t);

      const shimmerGain = ctx.createGain();
      shimmerGain.gain.setValueAtTime(0.22, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(note.amp, t + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, t + note.dur);

      osc.connect(env);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(env);
      env.connect(dest);

      osc.start(t);
      shimmer.start(t);
      osc.stop(t + note.dur + 0.02);
      shimmer.stop(t + note.dur + 0.02);
    }
  }

  public playPunchHit(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Punchy low-end comic thud (fast sine drop 175 Hz -> 44 Hz)
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(175, now);
    thud.frequency.exponentialRampToValueAtTime(44, now + 0.11);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.36, now + 0.004);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    thud.connect(thudGain);
    thudGain.connect(dest);
    thud.start(now);
    thud.stop(now + 0.14);

    // 2. Mid-body meaty comic smack (triangle drop 420 Hz -> 135 Hz)
    const smack = ctx.createOscillator();
    smack.type = 'triangle';
    smack.frequency.setValueAtTime(420, now);
    smack.frequency.exponentialRampToValueAtTime(135, now + 0.055);

    const smackGain = ctx.createGain();
    smackGain.gain.setValueAtTime(0.0001, now);
    smackGain.gain.linearRampToValueAtTime(0.22, now + 0.003);
    smackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    smack.connect(smackGain);
    smackGain.connect(dest);
    smack.start(now);
    smack.stop(now + 0.075);

    // 3. Crisp high-frequency slap transient
    if (this.whiteNoiseBuffer) {
      const slap = ctx.createBufferSource();
      slap.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1750, now);
      bp.Q.setValueAtTime(1.4, now);

      const slapGain = ctx.createGain();
      slapGain.gain.setValueAtTime(0.0001, now);
      slapGain.gain.linearRampToValueAtTime(0.28, now + 0.002);
      slapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

      slap.connect(bp);
      bp.connect(slapGain);
      slapGain.connect(dest);
      slap.start(now, Math.random() * 1.1, 0.055);
    }
  }

  public playPhoneRing(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Recognizable dual-tone smartphone chirp / ring-ring alert (two brisk trill bursts)
    const ringOffsets = [0.0, 0.29];
    const toneA = 1318.51; // E6
    const toneB = 1760.0; // A6
    const chirpStep = 0.028;
    const chirpsPerRing = 6;

    for (const ringOffset of ringOffsets) {
      const ringStart = now + ringOffset;

      for (let i = 0; i < chirpsPerRing; i++) {
        const t = ringStart + i * chirpStep;
        const primaryFreq = i % 2 === 0 ? toneA : toneB;
        const dualFreq = i % 2 === 0 ? 1567.98 : 2093.0; // G6 / C7 crisp phone dual-tone harmony

        const osc1 = ctx.createOscillator();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(primaryFreq, t);

        const osc2 = ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(dualFreq, t);

        const mix2 = ctx.createGain();
        mix2.gain.setValueAtTime(0.32, t);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.135, t + 0.004);
        env.gain.setValueAtTime(0.125, t + chirpStep - 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, t + chirpStep + 0.004);

        osc1.connect(env);
        osc2.connect(mix2);
        mix2.connect(env);
        env.connect(dest);

        osc1.start(t);
        osc2.start(t);
        osc1.stop(t + chirpStep + 0.01);
        osc2.stop(t + chirpStep + 0.01);
      }
    }
  }

  public playSkiLiftClank(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Crisp metallic cable-clamp latch ring (820 Hz + 440 Hz steel body resonance)
    const ringHigh = ctx.createOscillator();
    ringHigh.type = 'triangle';
    ringHigh.frequency.setValueAtTime(820, now);
    ringHigh.frequency.exponentialRampToValueAtTime(808, now + 0.21);

    const ringLow = ctx.createOscillator();
    ringLow.type = 'sine';
    ringLow.frequency.setValueAtTime(440, now);
    ringLow.frequency.exponentialRampToValueAtTime(432, now + 0.23);

    const ringOvertone = ctx.createOscillator();
    ringOvertone.type = 'sine';
    ringOvertone.frequency.setValueAtTime(1640, now);

    const highGain = ctx.createGain();
    highGain.gain.setValueAtTime(0.0001, now);
    highGain.gain.linearRampToValueAtTime(0.18, now + 0.003);
    highGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);

    const lowGain = ctx.createGain();
    lowGain.gain.setValueAtTime(0.0001, now);
    lowGain.gain.linearRampToValueAtTime(0.16, now + 0.004);
    lowGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    const overGain = ctx.createGain();
    overGain.gain.setValueAtTime(0.0001, now);
    overGain.gain.linearRampToValueAtTime(0.065, now + 0.002);
    overGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    ringHigh.connect(highGain);
    ringLow.connect(lowGain);
    ringOvertone.connect(overGain);
    highGain.connect(dest);
    lowGain.connect(dest);
    overGain.connect(dest);

    ringHigh.start(now);
    ringLow.start(now);
    ringOvertone.start(now);
    ringHigh.stop(now + 0.22);
    ringLow.stop(now + 0.25);
    ringOvertone.stop(now + 0.1);

    // 2. Short crisp double ratchet click as the grip latches onto the haul cable
    const clickOffsets = [0.0, 0.036];
    for (let i = 0; i < clickOffsets.length; i++) {
      const t = now + clickOffsets[i];
      const clickOsc = ctx.createOscillator();
      clickOsc.type = 'square';
      clickOsc.frequency.setValueAtTime(i === 0 ? 1950 : 2450, t);
      clickOsc.frequency.exponentialRampToValueAtTime(860, t + 0.02);

      const clickBp = ctx.createBiquadFilter();
      clickBp.type = 'bandpass';
      clickBp.frequency.setValueAtTime(2200, t);
      clickBp.Q.setValueAtTime(2.6, t);

      const clickGain = ctx.createGain();
      clickGain.gain.setValueAtTime(0.0001, t);
      clickGain.gain.linearRampToValueAtTime(i === 0 ? 0.13 : 0.16, t + 0.002);
      clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.024);

      clickOsc.connect(clickBp);
      clickBp.connect(clickGain);
      clickGain.connect(dest);
      clickOsc.start(t);
      clickOsc.stop(t + 0.028);

      if (this.whiteNoiseBuffer) {
        const tick = ctx.createBufferSource();
        tick.buffer = this.whiteNoiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(2800, t);

        const tickGain = ctx.createGain();
        tickGain.gain.setValueAtTime(0.0001, t);
        tickGain.gain.linearRampToValueAtTime(0.11, t + 0.002);
        tickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);

        tick.connect(hp);
        hp.connect(tickGain);
        tickGain.connect(dest);
        tick.start(t, Math.random() * 1.1, 0.024);
      }
    }
  }

  public playSnowCrunch(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Crisp powdery snow crunch / poof (filtered noise sweeping gently from ~2100 Hz -> 620 Hz)
    const powder = ctx.createBufferSource();
    powder.buffer = this.whiteNoiseBuffer;

    const startCutoff = 1950 + Math.random() * 250; // ~1950..2200 Hz
    const endCutoff = 600 + Math.random() * 80; // ~600..680 Hz

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(1.15, now);
    bp.frequency.setValueAtTime(startCutoff, now);
    bp.frequency.exponentialRampToValueAtTime(endCutoff, now + 0.17);

    const pGain = ctx.createGain();
    pGain.gain.setValueAtTime(0.0001, now);
    pGain.gain.linearRampToValueAtTime(0.24, now + 0.014);
    pGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    powder.connect(bp);
    bp.connect(pGain);
    pGain.connect(dest);
    powder.start(now, Math.random() * 1.1, 0.21);

    // 2. Secondary crisp snow-crystal compression crackle
    const crystal = ctx.createBufferSource();
    crystal.buffer = this.whiteNoiseBuffer;

    const cBp = ctx.createBiquadFilter();
    cBp.type = 'bandpass';
    cBp.Q.setValueAtTime(2.4, now + 0.03);
    cBp.frequency.setValueAtTime(1600 + Math.random() * 400, now + 0.03);
    cBp.frequency.exponentialRampToValueAtTime(700, now + 0.14);

    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, now + 0.025);
    cGain.gain.linearRampToValueAtTime(0.14, now + 0.038);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

    crystal.connect(cBp);
    cBp.connect(cGain);
    cGain.connect(dest);
    crystal.start(now + 0.025, Math.random() * 1.1, 0.14);

    // 3. Soft muffled snowbank poof body
    const poof = ctx.createOscillator();
    poof.type = 'sine';
    poof.frequency.setValueAtTime(118, now);
    poof.frequency.exponentialRampToValueAtTime(54, now + 0.11);

    const poofGain = ctx.createGain();
    poofGain.gain.setValueAtTime(0.0001, now);
    poofGain.gain.linearRampToValueAtTime(0.09, now + 0.01);
    poofGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    poof.connect(poofGain);
    poofGain.connect(dest);
    poof.start(now);
    poof.stop(now + 0.13);
  }

  public playLaserZap(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const beamDur = 0.28;

    // 1. High-voltage descending laser beam sweep (sawtooth + FM buzz + resonant filter)
    const beamOsc = ctx.createOscillator();
    beamOsc.type = 'sawtooth';
    beamOsc.frequency.setValueAtTime(2850, now);
    beamOsc.frequency.exponentialRampToValueAtTime(640, now + 0.09);
    beamOsc.frequency.exponentialRampToValueAtTime(175, now + beamDur);

    const beamHarm = ctx.createOscillator();
    beamHarm.type = 'square';
    beamHarm.frequency.setValueAtTime(4120, now);
    beamHarm.frequency.exponentialRampToValueAtTime(320, now + beamDur * 0.85);

    const fmLfo = ctx.createOscillator();
    fmLfo.type = 'sine';
    fmLfo.frequency.setValueAtTime(115, now);
    fmLfo.frequency.exponentialRampToValueAtTime(48, now + beamDur);

    const fmDepth = ctx.createGain();
    fmDepth.gain.setValueAtTime(260, now);
    fmDepth.gain.exponentialRampToValueAtTime(35, now + beamDur);

    fmLfo.connect(fmDepth);
    fmDepth.connect(beamOsc.frequency);

    const harmMix = ctx.createGain();
    harmMix.gain.setValueAtTime(0.32, now);

    const beamFilter = ctx.createBiquadFilter();
    beamFilter.type = 'bandpass';
    beamFilter.Q.setValueAtTime(2.6, now);
    beamFilter.frequency.setValueAtTime(3600, now);
    beamFilter.frequency.exponentialRampToValueAtTime(480, now + beamDur);

    const beamEnv = ctx.createGain();
    beamEnv.gain.setValueAtTime(0.0001, now);
    beamEnv.gain.linearRampToValueAtTime(0.28, now + 0.006);
    beamEnv.gain.exponentialRampToValueAtTime(0.11, now + 0.11);
    beamEnv.gain.exponentialRampToValueAtTime(0.0001, now + beamDur);

    beamOsc.connect(beamFilter);
    beamHarm.connect(harmMix);
    harmMix.connect(beamFilter);
    beamFilter.connect(beamEnv);
    beamEnv.connect(dest);

    fmLfo.start(now);
    beamOsc.start(now);
    beamHarm.start(now);
    fmLfo.stop(now + beamDur + 0.02);
    beamOsc.stop(now + beamDur + 0.02);
    beamHarm.stop(now + beamDur + 0.02);

    // 2. Plasma discharge low-end zap thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(290, now);
    thump.frequency.exponentialRampToValueAtTime(62, now + 0.13);

    const thumpEnv = ctx.createGain();
    thumpEnv.gain.setValueAtTime(0.0001, now);
    thumpEnv.gain.linearRampToValueAtTime(0.22, now + 0.005);
    thumpEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    thump.connect(thumpEnv);
    thumpEnv.connect(dest);
    thump.start(now);
    thump.stop(now + 0.15);

    // 3. Crackling high-voltage electric arc bursts
    if (this.whiteNoiseBuffer) {
      const sparkOffsets = [0.0, 0.055, 0.12, 0.19];
      for (let i = 0; i < sparkOffsets.length; i++) {
        const t = now + sparkOffsets[i] + (i === 0 ? 0 : Math.random() * 0.014);
        const burstDur = i === 0 ? 0.075 : 0.048;

        const spark = ctx.createBufferSource();
        spark.buffer = this.whiteNoiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(2400 + Math.random() * 1800, t);

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(3400 + Math.random() * 2000, t);
        bp.Q.setValueAtTime(2.4, t);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, t);
        sGain.gain.linearRampToValueAtTime(i === 0 ? 0.25 : 0.17 * (1 - i * 0.16), t + 0.003);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t + burstDur);

        spark.connect(hp);
        hp.connect(bp);
        bp.connect(sGain);
        sGain.connect(dest);
        spark.start(t, Math.random() * 1.1, burstDur + 0.01);
      }
    }
  }

  public playAlienChatter(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Retro sci-fi warbly theremin / FM alien chirp sequence (4-5 quick quirky syllables)
    const syllableCount = 4 + Math.floor(Math.random() * 2);
    let cursor = now;

    for (let i = 0; i < syllableCount; i++) {
      const dur = 0.075 + Math.random() * 0.055;
      const startFreq = 520 + Math.random() * 640;
      const midFreq = startFreq * (Math.random() > 0.45 ? 1.38 + Math.random() * 0.35 : 0.68 + Math.random() * 0.18);
      const endFreq = midFreq * (Math.random() > 0.5 ? 1.18 : 0.78);

      const carrier = ctx.createOscillator();
      carrier.type = i % 2 === 0 ? 'sine' : 'triangle';
      carrier.frequency.setValueAtTime(startFreq, cursor);
      carrier.frequency.exponentialRampToValueAtTime(clamp(midFreq, 280, 2200), cursor + dur * 0.55);
      carrier.frequency.exponentialRampToValueAtTime(clamp(endFreq, 260, 2400), cursor + dur);

      // Warbly theremin vibrato / FM modulator
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(24 + Math.random() * 28, cursor);

      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(85 + Math.random() * 145, cursor);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      // Vocal formant bandpass filter for cheeky extraterrestrial tone
      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.Q.setValueAtTime(2.8, cursor);
      formant.frequency.setValueAtTime(clamp(startFreq * 1.35, 650, 2800), cursor);
      formant.frequency.exponentialRampToValueAtTime(clamp(endFreq * 1.5, 650, 3200), cursor + dur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, cursor);
      env.gain.linearRampToValueAtTime(0.17, cursor + 0.012);
      env.gain.setValueAtTime(0.15, cursor + dur * 0.72);
      env.gain.exponentialRampToValueAtTime(0.0001, cursor + dur);

      carrier.connect(formant);
      formant.connect(env);
      env.connect(dest);

      mod.start(cursor);
      carrier.start(cursor);
      mod.stop(cursor + dur + 0.015);
      carrier.stop(cursor + dur + 0.015);

      cursor += dur + 0.018 + Math.random() * 0.022;
    }
  }

  public playBarrelSplash(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Viscous radioactive ooze splash impact (low plop + wet noise burst)
    const plop = ctx.createOscillator();
    plop.type = 'sine';
    plop.frequency.setValueAtTime(195, now);
    plop.frequency.exponentialRampToValueAtTime(58, now + 0.14);

    const plopGain = ctx.createGain();
    plopGain.gain.setValueAtTime(0.0001, now);
    plopGain.gain.linearRampToValueAtTime(0.24, now + 0.008);
    plopGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    plop.connect(plopGain);
    plopGain.connect(dest);
    plop.start(now);
    plop.stop(now + 0.17);

    if (this.pinkNoiseBuffer) {
      const splash = ctx.createBufferSource();
      splash.buffer = this.pinkNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.4, now);
      bp.frequency.setValueAtTime(1150, now);
      bp.frequency.exponentialRampToValueAtTime(290, now + 0.24);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(0.28, now + 0.015);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

      splash.connect(bp);
      bp.connect(sGain);
      sGain.connect(dest);
      splash.start(now, Math.random() * 1.0, 0.28);
    }

    // 2. Bubbling radioactive ooze glugs (staggered upward-popping sine bubbles)
    const bubbleCount = 6;
    for (let i = 0; i < bubbleCount; i++) {
      const t = now + 0.03 + i * 0.058 + Math.random() * 0.025;
      const bDur = 0.05 + Math.random() * 0.032;
      const baseFreq = 185 + Math.random() * 240;

      const bubble = ctx.createOscillator();
      bubble.type = 'sine';
      bubble.frequency.setValueAtTime(baseFreq, t);
      bubble.frequency.exponentialRampToValueAtTime(baseFreq * (2.0 + Math.random() * 0.55), t + bDur);

      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.0001, t);
      bGain.gain.linearRampToValueAtTime(0.14 * (1 - i * 0.1), t + 0.008);
      bGain.gain.exponentialRampToValueAtTime(0.0001, t + bDur);

      bubble.connect(bGain);
      bGain.connect(dest);
      bubble.start(t);
      bubble.stop(t + bDur + 0.012);
    }

    // 3. Sizzling acid fizz tail (high-passed resonant white noise)
    if (this.whiteNoiseBuffer) {
      const fizzDur = 0.46;
      const fizz = ctx.createBufferSource();
      fizz.buffer = this.whiteNoiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2900, now + 0.02);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.8, now + 0.02);
      bp.frequency.setValueAtTime(4200, now + 0.02);
      bp.frequency.exponentialRampToValueAtTime(5900, now + 0.02 + fizzDur);

      const fGain = ctx.createGain();
      fGain.gain.setValueAtTime(0.0001, now + 0.02);
      fGain.gain.linearRampToValueAtTime(0.17, now + 0.07);
      fGain.gain.exponentialRampToValueAtTime(0.08, now + 0.24);
      fGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02 + fizzDur);

      fizz.connect(hp);
      hp.connect(bp);
      bp.connect(fGain);
      fGain.connect(dest);
      fizz.start(now + 0.02, Math.random() * 1.1, fizzDur + 0.02);
    }
  }

  public playPlasmaShot(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const shotDur = 0.2;

    // 1. Punchy downward FM + sawtooth energy rifle pew-pew sweep
    const carrier = ctx.createOscillator();
    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(2450, now);
    carrier.frequency.exponentialRampToValueAtTime(520, now + 0.055);
    carrier.frequency.exponentialRampToValueAtTime(165, now + shotDur);

    const fmMod = ctx.createOscillator();
    fmMod.type = 'sine';
    fmMod.frequency.setValueAtTime(420, now);
    fmMod.frequency.exponentialRampToValueAtTime(95, now + shotDur);

    const fmDepth = ctx.createGain();
    fmDepth.gain.setValueAtTime(560, now);
    fmDepth.gain.exponentialRampToValueAtTime(40, now + shotDur);

    fmMod.connect(fmDepth);
    fmDepth.connect(carrier.frequency);

    const chirp = ctx.createOscillator();
    chirp.type = 'triangle';
    chirp.frequency.setValueAtTime(3400, now);
    chirp.frequency.exponentialRampToValueAtTime(680, now + 0.085);

    const chirpMix = ctx.createGain();
    chirpMix.gain.setValueAtTime(0.45, now);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.2, now);
    bp.frequency.setValueAtTime(3600, now);
    bp.frequency.exponentialRampToValueAtTime(480, now + shotDur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.28, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.09, now + 0.075);
    env.gain.exponentialRampToValueAtTime(0.0001, now + shotDur);

    carrier.connect(bp);
    chirp.connect(chirpMix);
    chirpMix.connect(bp);
    bp.connect(env);
    env.connect(dest);

    fmMod.start(now);
    carrier.start(now);
    chirp.start(now);
    fmMod.stop(now + shotDur + 0.02);
    carrier.stop(now + shotDur + 0.02);
    chirp.stop(now + 0.1);

    // 2. Low magnetic capacitor kick
    const kick = ctx.createOscillator();
    kick.type = 'sine';
    kick.frequency.setValueAtTime(260, now);
    kick.frequency.exponentialRampToValueAtTime(58, now + 0.09);

    const kickEnv = ctx.createGain();
    kickEnv.gain.setValueAtTime(0.0001, now);
    kickEnv.gain.linearRampToValueAtTime(0.2, now + 0.004);
    kickEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    kick.connect(kickEnv);
    kickEnv.connect(dest);
    kick.start(now);
    kick.stop(now + 0.105);

    // 3. Crisp plasma sizzle tail
    if (this.whiteNoiseBuffer) {
      const tailDur = 0.18;
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2200, now);

      const tailBp = ctx.createBiquadFilter();
      tailBp.type = 'bandpass';
      tailBp.Q.setValueAtTime(2.0, now);
      tailBp.frequency.setValueAtTime(4800, now);
      tailBp.frequency.exponentialRampToValueAtTime(1450, now + tailDur);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0001, now);
      nEnv.gain.linearRampToValueAtTime(0.18, now + 0.005);
      nEnv.gain.exponentialRampToValueAtTime(0.0001, now + tailDur);

      noise.connect(hp);
      hp.connect(tailBp);
      tailBp.connect(nEnv);
      nEnv.connect(dest);
      noise.start(now, Math.random() * 1.1, tailDur + 0.02);
    }
  }

  public playPortalWhoosh(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 0.88;

    // 1. Deep wormhole sub-swell
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(88, now);
    sub.frequency.exponentialRampToValueAtTime(172, now + 0.28);
    sub.frequency.exponentialRampToValueAtTime(54, now + dur);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.0001, now);
    subEnv.gain.linearRampToValueAtTime(0.26, now + 0.14);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    sub.connect(subEnv);
    subEnv.connect(dest);
    sub.start(now);
    sub.stop(now + dur + 0.03);

    // 2. Swirling resonant wormhole vortex whoosh (LFO-modulated bandpass sweep)
    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

      const vortexBp = ctx.createBiquadFilter();
      vortexBp.type = 'bandpass';
      vortexBp.Q.setValueAtTime(3.8, now);
      vortexBp.frequency.setValueAtTime(220, now);
      vortexBp.frequency.exponentialRampToValueAtTime(1950, now + 0.3);
      vortexBp.frequency.exponentialRampToValueAtTime(310, now + dur);

      const swirlLfo = ctx.createOscillator();
      swirlLfo.type = 'sine';
      swirlLfo.frequency.setValueAtTime(7.5, now);
      swirlLfo.frequency.exponentialRampToValueAtTime(3.2, now + dur);

      const swirlDepth = ctx.createGain();
      swirlDepth.gain.setValueAtTime(260, now);
      swirlDepth.gain.exponentialRampToValueAtTime(45, now + dur);

      swirlLfo.connect(swirlDepth);
      swirlDepth.connect(vortexBp.frequency);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0001, now);
      nEnv.gain.linearRampToValueAtTime(0.28, now + 0.18);
      nEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      noise.connect(vortexBp);
      vortexBp.connect(nEnv);
      nEnv.connect(dest);

      swirlLfo.start(now);
      noise.start(now, Math.random() * 0.9, dur + 0.03);
      swirlLfo.stop(now + dur + 0.03);
    }

    // 3. Ethereal Stargate harmonic shimmer chord
    const shimmerFreqs = [392.0, 587.33, 783.99, 1174.66];
    const shimmerLfo = ctx.createOscillator();
    shimmerLfo.type = 'sine';
    shimmerLfo.frequency.setValueAtTime(6.2, now);

    const shimmerLfoDepth = ctx.createGain();
    shimmerLfoDepth.gain.setValueAtTime(16, now);
    shimmerLfo.connect(shimmerLfoDepth);

    const shimmerEnv = ctx.createGain();
    shimmerEnv.gain.setValueAtTime(0.0001, now);
    shimmerEnv.gain.linearRampToValueAtTime(0.11, now + 0.16);
    shimmerEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    shimmerEnv.connect(dest);

    for (let i = 0; i < shimmerFreqs.length; i++) {
      const f = shimmerFreqs[i];
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f * 0.92, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.12, now + 0.34);
      osc.frequency.exponentialRampToValueAtTime(f * 0.98, now + dur);

      shimmerLfoDepth.connect(osc.frequency);

      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(0.32 / (1 + i * 0.25), now);

      osc.connect(voiceGain);
      voiceGain.connect(shimmerEnv);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    shimmerLfo.start(now);
    shimmerLfo.stop(now + dur + 0.03);
  }

  public playBeamUp(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 1.6;

    // 1. Rising retro-alien tractor-beam triangle + shimmer sine oscillators
    const primary = ctx.createOscillator();
    primary.type = 'triangle';
    primary.frequency.setValueAtTime(240, now);
    primary.frequency.exponentialRampToValueAtTime(1480, now + dur);

    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(484, now);
    shimmer.frequency.exponentialRampToValueAtTime(2260, now + dur);

    // Accelerating retro sci-fi vibrato warble LFO
    const vibrato = ctx.createOscillator();
    vibrato.type = 'sine';
    vibrato.frequency.setValueAtTime(6.5, now);
    vibrato.frequency.exponentialRampToValueAtTime(13.5, now + dur);

    const vibDepthPrimary = ctx.createGain();
    vibDepthPrimary.gain.setValueAtTime(36, now);
    vibDepthPrimary.gain.exponentialRampToValueAtTime(98, now + dur);

    const vibDepthShimmer = ctx.createGain();
    vibDepthShimmer.gain.setValueAtTime(52, now);
    vibDepthShimmer.gain.exponentialRampToValueAtTime(145, now + dur);

    vibrato.connect(vibDepthPrimary);
    vibrato.connect(vibDepthShimmer);
    vibDepthPrimary.connect(primary.frequency);
    vibDepthShimmer.connect(shimmer.frequency);

    const primaryMix = ctx.createGain();
    primaryMix.gain.setValueAtTime(0.62, now);

    const shimmerMix = ctx.createGain();
    shimmerMix.gain.setValueAtTime(0.36, now);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(1.8, now);
    bp.frequency.setValueAtTime(420, now);
    bp.frequency.exponentialRampToValueAtTime(2600, now + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.22, now + 0.14);
    env.gain.setValueAtTime(0.2, now + dur * 0.72);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    primary.connect(primaryMix);
    shimmer.connect(shimmerMix);
    primaryMix.connect(bp);
    shimmerMix.connect(bp);
    bp.connect(env);
    env.connect(dest);

    vibrato.start(now);
    primary.start(now);
    shimmer.start(now);
    vibrato.stop(now + dur + 0.03);
    primary.stop(now + dur + 0.03);
    shimmer.stop(now + dur + 0.03);

    // 2. Gentle rising magnetic tractor hum bed
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.setValueAtTime(110, now);
    hum.frequency.exponentialRampToValueAtTime(295, now + dur);

    const humEnv = ctx.createGain();
    humEnv.gain.setValueAtTime(0.0001, now);
    humEnv.gain.linearRampToValueAtTime(0.11, now + 0.22);
    humEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    hum.connect(humEnv);
    humEnv.connect(dest);
    hum.start(now);
    hum.stop(now + dur + 0.03);
  }

  public setUfoHum(intensity: number): void {
    const level = clamp(Number.isFinite(intensity) ? intensity : 0, 0, 1);
    this.ufoIntensity = level;

    if (!this.initialized || !this.ctx || !this.ufoGain) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.muted || level <= 0.005) {
      this.ufoGain.gain.setTargetAtTime(0, now, 0.055);
      return;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const targetGain = 0.028 + Math.pow(level, 1.1) * 0.165;
    this.ufoGain.gain.setTargetAtTime(targetGain, now, 0.06);

    if (this.ufoOscA) {
      this.ufoOscA.frequency.setTargetAtTime(118 + level * 92, now, 0.07);
    }
    if (this.ufoOscB) {
      this.ufoOscB.frequency.setTargetAtTime(178 + level * 142, now, 0.07);
    }
    if (this.ufoWarbleLfo) {
      this.ufoWarbleLfo.frequency.setTargetAtTime(4.6 + level * 5.2, now, 0.08);
    }
    if (this.ufoFilter) {
      this.ufoFilter.frequency.setTargetAtTime(340 + level * 880, now, 0.07);
    }
  }

  public setWoodChipperWhir(active: boolean, load = 0): void {
    const clampedLoad = clamp(Number.isFinite(load) ? load : 0, 0, 1);
    this.chipperActive = active;
    this.chipperLoad = clampedLoad;

    if (
      !this.initialized ||
      !this.ctx ||
      !this.chipperGain ||
      !this.chipperOscA ||
      !this.chipperOscB ||
      !this.chipperBladeLfo ||
      !this.chipperDrumFilter ||
      !this.chipperAirFilter
    ) {
      return;
    }

    if (active && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const now = this.ctx.currentTime;
    if (active) {
      // Subtle, clear mechanical blade whir at idle (load = 0) that revs & grits up under load
      const idleWhirGain = 0.145 + clampedLoad * 0.085;
      this.chipperOscA.frequency.setTargetAtTime(210 - clampedLoad * 32, now, 0.05);
      this.chipperOscB.frequency.setTargetAtTime(318 - clampedLoad * 44, now, 0.05);
      this.chipperBladeLfo.frequency.setTargetAtTime(24 + clampedLoad * 18, now, 0.05);
      this.chipperDrumFilter.frequency.setTargetAtTime(960 + clampedLoad * 950, now, 0.05);
      this.chipperDrumFilter.Q.setTargetAtTime(1.25 + clampedLoad * 1.4, now, 0.05);
      this.chipperAirFilter.frequency.setTargetAtTime(1850 + clampedLoad * 1100, now, 0.05);
      this.chipperGain.gain.setTargetAtTime(idleWhirGain, now, 0.06);

      // Aggressive distorted grinding channel that roars in hard while material is being chewed up!
      if (this.chipperGrindGain && this.chipperGrindOscA && this.chipperGrindOscB && this.chipperGrindFilter) {
        const grindLevel = clampedLoad > 0.02 ? Math.pow(clampedLoad, 0.72) * 0.34 : 0;
        this.chipperGrindOscA.frequency.setTargetAtTime(92 + clampedLoad * 28, now, 0.04);
        this.chipperGrindOscB.frequency.setTargetAtTime(137 + clampedLoad * 42, now, 0.04);
        this.chipperGrindFilter.frequency.setTargetAtTime(880 + clampedLoad * 1150, now, 0.04);
        this.chipperGrindGain.gain.setTargetAtTime(grindLevel, now, 0.035);
      }
    } else {
      // Smoothly spin down the shredder drum, grind layer, and airflow to silence
      this.chipperOscA.frequency.setTargetAtTime(96, now, 0.14);
      this.chipperOscB.frequency.setTargetAtTime(145, now, 0.14);
      this.chipperBladeLfo.frequency.setTargetAtTime(11, now, 0.14);
      this.chipperDrumFilter.frequency.setTargetAtTime(340, now, 0.14);
      this.chipperAirFilter.frequency.setTargetAtTime(620, now, 0.14);
      this.chipperGain.gain.setTargetAtTime(0, now, 0.11);
      if (this.chipperGrindGain) {
        this.chipperGrindGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }
  }

  public playWoodChipperShred(kind: 'wood' | 'gore' | 'clean' | 'metal' | 'rubbish'): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    if (kind === 'wood') {
      // 1. Buzzsaw blade pitch dip & recovery as timber hits the drum
      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(238, now);
      saw.frequency.exponentialRampToValueAtTime(124, now + 0.09);
      saw.frequency.exponentialRampToValueAtTime(222, now + 0.28);

      const sawBp = ctx.createBiquadFilter();
      sawBp.type = 'bandpass';
      sawBp.frequency.setValueAtTime(860, now);
      sawBp.Q.setValueAtTime(1.8, now);

      const sawEnv = ctx.createGain();
      sawEnv.gain.setValueAtTime(0.0, now);
      sawEnv.gain.linearRampToValueAtTime(0.18, now + 0.012);
      sawEnv.gain.linearRampToValueAtTime(0.11, now + 0.16);
      sawEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.29);
      sawEnv.gain.linearRampToValueAtTime(0.0, now + 0.30);

      saw.connect(sawBp);
      sawBp.connect(sawEnv);
      sawEnv.connect(dest);
      saw.start(now);
      saw.stop(now + 0.315);

      // 2. Crisp splintering crackle bursts + rapid wooden chip rattle
      const chipCount = 6;
      for (let i = 0; i < chipCount; i++) {
        const t = now + i * 0.036 + Math.random() * 0.018;
        const decay = 1 - i / (chipCount + 2);

        if (this.whiteNoiseBuffer) {
          const splinter = ctx.createBufferSource();
          splinter.buffer = this.whiteNoiseBuffer;

          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(1150 + Math.random() * 1800, t);
          bp.Q.setValueAtTime(3.0, t);

          const nEnv = ctx.createGain();
          nEnv.gain.setValueAtTime(0.0, t);
          nEnv.gain.linearRampToValueAtTime(0.2 * decay, t + 0.004);
          nEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.048);
          nEnv.gain.linearRampToValueAtTime(0.0, t + 0.055);

          splinter.connect(bp);
          bp.connect(nEnv);
          nEnv.connect(dest);
          splinter.start(t, Math.random() * 1.1, 0.065);
        }

        const chip = ctx.createOscillator();
        chip.type = 'triangle';
        const f = 460 + Math.random() * 520;
        chip.frequency.setValueAtTime(f, t);
        chip.frequency.exponentialRampToValueAtTime(f * 0.48, t + 0.038);

        const cEnv = ctx.createGain();
        cEnv.gain.setValueAtTime(0.0, t);
        cEnv.gain.linearRampToValueAtTime(0.11 * decay, t + 0.004);
        cEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
        cEnv.gain.linearRampToValueAtTime(0.0, t + 0.048);

        chip.connect(cEnv);
        cEnv.connect(dest);
        chip.start(t);
        chip.stop(t + 0.058);
      }
      return;
    }

    if (kind === 'gore') {
      // 1. Heavy crunchy shredder grind with WaveShaper grit
      const grind = ctx.createOscillator();
      grind.type = 'sawtooth';
      grind.frequency.setValueAtTime(145, now);
      grind.frequency.exponentialRampToValueAtTime(74, now + 0.14);
      grind.frequency.exponentialRampToValueAtTime(118, now + 0.3);

      const shaper = ctx.createWaveShaper();
      if (this.crunchCurve) {
        shaper.curve = this.crunchCurve;
      }

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(640, now);
      lp.Q.setValueAtTime(2.6, now);

      const gEnv = ctx.createGain();
      gEnv.gain.setValueAtTime(0.0, now);
      gEnv.gain.linearRampToValueAtTime(0.22, now + 0.015);
      gEnv.gain.linearRampToValueAtTime(0.14, now + 0.18);
      gEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.31);
      gEnv.gain.linearRampToValueAtTime(0.0, now + 0.32);

      grind.connect(shaper);
      shaper.connect(lp);
      lp.connect(gEnv);
      gEnv.connect(dest);
      grind.start(now);
      grind.stop(now + 0.335);

      // 2. Wet visceral squish & squelch bursts
      const squishCount = 4;
      for (let i = 0; i < squishCount; i++) {
        const t = now + i * 0.058 + Math.random() * 0.018;
        const amp = 1 - i * 0.15;

        if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
          const wet = ctx.createBufferSource();
          wet.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.setValueAtTime(4.2, t);
          bp.frequency.setValueAtTime(1450 + Math.random() * 450, t);
          bp.frequency.exponentialRampToValueAtTime(340 + Math.random() * 140, t + 0.06);
          bp.frequency.exponentialRampToValueAtTime(860, t + 0.095);

          const wEnv = ctx.createGain();
          wEnv.gain.setValueAtTime(0.0, t);
          wEnv.gain.linearRampToValueAtTime(0.24 * amp, t + 0.012);
          wEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
          wEnv.gain.linearRampToValueAtTime(0.0, t + 0.105);

          wet.connect(bp);
          bp.connect(wEnv);
          wEnv.connect(dest);
          wet.start(t, Math.random() * 1.0, 0.12);
        }

        // Bubbly squelch resonant blip
        const squelch = ctx.createOscillator();
        squelch.type = 'sine';
        squelch.frequency.setValueAtTime(210 + Math.random() * 90, t);
        squelch.frequency.exponentialRampToValueAtTime(520 + Math.random() * 220, t + 0.032);
        squelch.frequency.exponentialRampToValueAtTime(135, t + 0.08);

        const sEnv = ctx.createGain();
        sEnv.gain.setValueAtTime(0.0, t);
        sEnv.gain.linearRampToValueAtTime(0.13 * amp, t + 0.008);
        sEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.082);
        sEnv.gain.linearRampToValueAtTime(0.0, t + 0.09);

        squelch.connect(sEnv);
        sEnv.connect(dest);
        squelch.start(t);
        squelch.stop(t + 0.1);
      }
      return;
    }

    if (kind === 'clean') {
      // 1. Comical high-speed cartoon zip-shred
      const zip = ctx.createOscillator();
      zip.type = 'triangle';
      zip.frequency.setValueAtTime(360, now);
      zip.frequency.exponentialRampToValueAtTime(1420, now + 0.07);
      zip.frequency.exponentialRampToValueAtTime(860, now + 0.11);
      zip.frequency.exponentialRampToValueAtTime(1760, now + 0.18);

      const zipEnv = ctx.createGain();
      zipEnv.gain.setValueAtTime(0.0, now);
      zipEnv.gain.linearRampToValueAtTime(0.15, now + 0.01);
      zipEnv.gain.linearRampToValueAtTime(0.12, now + 0.12);
      zipEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      zipEnv.gain.linearRampToValueAtTime(0.0, now + 0.2);

      zip.connect(zipEnv);
      zipEnv.connect(dest);
      zip.start(now);
      zip.stop(now + 0.215);

      // 2. Playful cartoon cork-pop!
      const popStart = now + 0.125;
      const pop = ctx.createOscillator();
      pop.type = 'sine';
      pop.frequency.setValueAtTime(310, popStart);
      pop.frequency.exponentialRampToValueAtTime(840, popStart + 0.045);

      const popEnv = ctx.createGain();
      popEnv.gain.setValueAtTime(0.0, popStart);
      popEnv.gain.linearRampToValueAtTime(0.19, popStart + 0.007);
      popEnv.gain.exponentialRampToValueAtTime(0.001, popStart + 0.075);
      popEnv.gain.linearRampToValueAtTime(0.0, popStart + 0.083);

      pop.connect(popEnv);
      popEnv.connect(dest);
      pop.start(popStart);
      pop.stop(popStart + 0.095);

      // 3. Fluttering confetti ribbon bursts
      for (let i = 0; i < 4; i++) {
        const t = now + 0.14 + i * 0.042;
        if (this.whiteNoiseBuffer) {
          const flutter = ctx.createBufferSource();
          flutter.buffer = this.whiteNoiseBuffer;

          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2800 + i * 480 + Math.random() * 450, t);
          bp.Q.setValueAtTime(2.6, t);

          const fEnv = ctx.createGain();
          fEnv.gain.setValueAtTime(0.0, t);
          fEnv.gain.linearRampToValueAtTime(0.095 * (1 - i * 0.14), t + 0.006);
          fEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
          fEnv.gain.linearRampToValueAtTime(0.0, t + 0.05);

          flutter.connect(bp);
          bp.connect(fEnv);
          fEnv.connect(dest);
          flutter.start(t, Math.random() * 1.1, 0.06);
        }
      }
      return;
    }

    if (kind === 'metal') {
      // 1. Harsh dissonant metallic blade screech
      const screechA = ctx.createOscillator();
      screechA.type = 'sawtooth';
      screechA.frequency.setValueAtTime(1480, now);
      screechA.frequency.exponentialRampToValueAtTime(980, now + 0.13);
      screechA.frequency.exponentialRampToValueAtTime(1760, now + 0.25);

      const screechB = ctx.createOscillator();
      screechB.type = 'square';
      screechB.frequency.setValueAtTime(2190, now);
      screechB.frequency.exponentialRampToValueAtTime(1540, now + 0.16);
      screechB.frequency.exponentialRampToValueAtTime(2420, now + 0.25);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2350, now);
      bp.Q.setValueAtTime(3.0, now);

      const mEnv = ctx.createGain();
      mEnv.gain.setValueAtTime(0.0, now);
      mEnv.gain.linearRampToValueAtTime(0.14, now + 0.008);
      mEnv.gain.linearRampToValueAtTime(0.09, now + 0.15);
      mEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      mEnv.gain.linearRampToValueAtTime(0.0, now + 0.27);

      screechA.connect(bp);
      screechB.connect(bp);
      bp.connect(mEnv);
      mEnv.connect(dest);

      screechA.start(now);
      screechB.start(now);
      screechA.stop(now + 0.285);
      screechB.stop(now + 0.285);

      // 2. Grinding spark pings & metallic clink bursts
      const sparkCount = 5;
      for (let i = 0; i < sparkCount; i++) {
        const t = now + i * 0.044 + Math.random() * 0.016;
        const fade = 1 - i / (sparkCount + 2);

        const ping = ctx.createOscillator();
        ping.type = 'triangle';
        const f = 2500 + Math.random() * 1950;
        ping.frequency.setValueAtTime(f, t);
        ping.frequency.exponentialRampToValueAtTime(f * 0.82, t + 0.05);

        const pEnv = ctx.createGain();
        pEnv.gain.setValueAtTime(0.0, t);
        pEnv.gain.linearRampToValueAtTime(0.1 * fade, t + 0.004);
        pEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
        pEnv.gain.linearRampToValueAtTime(0.0, t + 0.063);

        ping.connect(pEnv);
        pEnv.connect(dest);
        ping.start(t);
        ping.stop(t + 0.072);

        if (this.whiteNoiseBuffer) {
          const spark = ctx.createBufferSource();
          spark.buffer = this.whiteNoiseBuffer;

          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.setValueAtTime(3800 + Math.random() * 2000, t);

          const sEnv = ctx.createGain();
          sEnv.gain.setValueAtTime(0.0, t);
          sEnv.gain.linearRampToValueAtTime(0.14 * fade, t + 0.004);
          sEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.036);
          sEnv.gain.linearRampToValueAtTime(0.0, t + 0.044);

          spark.connect(hp);
          hp.connect(sEnv);
          sEnv.connect(dest);
          spark.start(t, Math.random() * 1.1, 0.055);
        }
      }
      return;
    }

    // Default: 'rubbish' — rapid plastic & cardboard munching crunch!
    const munchCount = 5;
    for (let i = 0; i < munchCount; i++) {
      const t = now + i * 0.042 + Math.random() * 0.014;
      const amp = 1 - i * 0.11;

      if (this.whiteNoiseBuffer) {
        const crinkle = ctx.createBufferSource();
        crinkle.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(820 + Math.random() * 1400, t);
        bp.Q.setValueAtTime(1.9, t);

        const cEnv = ctx.createGain();
        cEnv.gain.setValueAtTime(0.0, t);
        cEnv.gain.linearRampToValueAtTime(0.19 * amp, t + 0.006);
        cEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.052);
        cEnv.gain.linearRampToValueAtTime(0.0, t + 0.06);

        crinkle.connect(bp);
        bp.connect(cEnv);
        cEnv.connect(dest);
        crinkle.start(t, Math.random() * 1.1, 0.07);
      }

      const chomp = ctx.createOscillator();
      chomp.type = 'triangle';
      const f = 260 + Math.random() * 210;
      chomp.frequency.setValueAtTime(f, t);
      chomp.frequency.exponentialRampToValueAtTime(105, t + 0.045);

      const chEnv = ctx.createGain();
      chEnv.gain.setValueAtTime(0.0, t);
      chEnv.gain.linearRampToValueAtTime(0.12 * amp, t + 0.005);
      chEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.048);
      chEnv.gain.linearRampToValueAtTime(0.0, t + 0.056);

      chomp.connect(chEnv);
      chEnv.connect(dest);
      chomp.start(t);
      chomp.stop(t + 0.066);
    }
  }

  public setMenuMusic(active: boolean): void {
    this.menuMusicDesired = active;

    if (!active) {
      this.stopMenuMusicLoop();
      this.menuMusicPlaying = false;
      if (this.ctx && this.menuMusicGain) {
        const now = this.ctx.currentTime;
        this.menuMusicGain.gain.cancelScheduledValues(now);
        this.menuMusicGain.gain.setValueAtTime(this.menuMusicGain.gain.value, now);
        this.menuMusicGain.gain.linearRampToValueAtTime(0.0, now + 0.28);
      }
      return;
    }

    if (!this.initialized || !this.ctx || !this.menuMusicGain) {
      return;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const now = this.ctx.currentTime;

    // Immediately silence diesel engine bed smoothly so it never collides with menu music
    if (this.engineGain) {
      this.engineGain.gain.cancelScheduledValues(now);
      this.engineGain.gain.setTargetAtTime(0, now, 0.045);
    }

    this.menuMusicGain.gain.cancelScheduledValues(now);
    this.menuMusicGain.gain.setValueAtTime(this.menuMusicGain.gain.value, now);
    this.menuMusicGain.gain.linearRampToValueAtTime(0.62, now + 0.28);

    if (!this.menuMusicPlaying) {
      this.menuMusicPlaying = true;
      this.menuMusicStep = 0;
      this.menuMusicPhrase = 0;
      this.startMenuMusicLoop();
    }
  }

  public setJukeboxMusic(active: boolean): void {
    this.jukeboxMusicDesired = active;

    if (!active) {
      this.stopJukeboxMusicLoop();
      this.jukeboxMusicPlaying = false;
      if (this.ctx && this.jukeboxMusicGain) {
        const now = this.ctx.currentTime;
        this.jukeboxMusicGain.gain.cancelScheduledValues(now);
        this.jukeboxMusicGain.gain.setValueAtTime(this.jukeboxMusicGain.gain.value, now);
        this.jukeboxMusicGain.gain.linearRampToValueAtTime(0.0, now + 0.28);
      }
      return;
    }

    if (!this.initialized || !this.ctx || !this.jukeboxMusicGain) {
      return;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const now = this.ctx.currentTime;
    const targetGain = this.muted ? 0.0 : 0.56;
    this.jukeboxMusicGain.gain.cancelScheduledValues(now);
    this.jukeboxMusicGain.gain.setValueAtTime(this.jukeboxMusicGain.gain.value, now);
    this.jukeboxMusicGain.gain.linearRampToValueAtTime(targetGain, now + 0.3);

    if (!this.jukeboxMusicPlaying) {
      this.jukeboxMusicPlaying = true;
      this.jukeboxMusicStep = 0;
      this.jukeboxMusicChorus = 0;
      this.startJukeboxMusicLoop();
    }
  }

  public playDrinkGulp(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Three bubbly liquid "glug-glug-glug" swallows
    const glugs: ReadonlyArray<{ delay: number; startHz: number; peakHz: number; endHz: number; dur: number }> = [
      { delay: 0.0, startHz: 185, peakHz: 455, endHz: 245, dur: 0.12 },
      { delay: 0.145, startHz: 215, peakHz: 530, endHz: 285, dur: 0.125 },
      { delay: 0.295, startHz: 240, peakHz: 595, endHz: 315, dur: 0.12 },
    ];

    for (let i = 0; i < glugs.length; i++) {
      const g = glugs[i];
      const t = now + g.delay;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(g.startHz, t);
      osc.frequency.exponentialRampToValueAtTime(g.peakHz, t + g.dur * 0.58);
      osc.frequency.exponentialRampToValueAtTime(g.endHz, t + g.dur);

      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(g.startHz * 1.5, t);
      overtone.frequency.exponentialRampToValueAtTime(g.peakHz * 1.5, t + g.dur * 0.58);
      overtone.frequency.exponentialRampToValueAtTime(g.endHz * 1.5, t + g.dur);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.setValueAtTime(0.24, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0, t);
      env.gain.linearRampToValueAtTime(0.24, t + 0.018);
      env.gain.linearRampToValueAtTime(0.18, t + g.dur * 0.65);
      env.gain.exponentialRampToValueAtTime(0.001, t + g.dur);
      env.gain.linearRampToValueAtTime(0.0, t + g.dur + 0.008);

      osc.connect(env);
      overtone.connect(overtoneGain);
      overtoneGain.connect(env);
      env.connect(dest);

      osc.start(t);
      overtone.start(t);
      osc.stop(t + g.dur + 0.02);
      overtone.stop(t + g.dur + 0.02);

      // Tiny rising liquid bubble pop right after each swallow
      const popT = t + g.dur * 0.52;
      const popOsc = ctx.createOscillator();
      popOsc.type = 'sine';
      popOsc.frequency.setValueAtTime(620 + i * 110, popT);
      popOsc.frequency.exponentialRampToValueAtTime(1320 + i * 160, popT + 0.042);

      const popEnv = ctx.createGain();
      popEnv.gain.setValueAtTime(0.0, popT);
      popEnv.gain.linearRampToValueAtTime(0.085, popT + 0.006);
      popEnv.gain.exponentialRampToValueAtTime(0.001, popT + 0.046);
      popEnv.gain.linearRampToValueAtTime(0.0, popT + 0.054);

      popOsc.connect(popEnv);
      popEnv.connect(dest);
      popOsc.start(popT);
      popOsc.stop(popT + 0.064);
    }

    // 2. Refreshing fizzy carbonation + satisfying "ahhh!" exhale sigh
    const ahhTime = now + 0.43;
    if (this.whiteNoiseBuffer) {
      const fizz = ctx.createBufferSource();
      fizz.buffer = this.whiteNoiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(4600, ahhTime);

      const fizzEnv = ctx.createGain();
      fizzEnv.gain.setValueAtTime(0.0, ahhTime);
      fizzEnv.gain.linearRampToValueAtTime(0.085, ahhTime + 0.025);
      fizzEnv.gain.exponentialRampToValueAtTime(0.001, ahhTime + 0.28);
      fizzEnv.gain.linearRampToValueAtTime(0.0, ahhTime + 0.3);

      fizz.connect(hp);
      hp.connect(fizzEnv);
      fizzEnv.connect(dest);
      fizz.start(ahhTime, Math.random() * 1.0, 0.32);
    }

    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      // Open vowel "ahhh" dual-formant breathy sigh (730 Hz + 1150 Hz)
      const breath = ctx.createBufferSource();
      breath.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(730, ahhTime);
      f1.frequency.exponentialRampToValueAtTime(640, ahhTime + 0.34);
      f1.Q.setValueAtTime(4.2, ahhTime);

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(1180, ahhTime);
      f2.frequency.exponentialRampToValueAtTime(980, ahhTime + 0.34);
      f2.Q.setValueAtTime(4.8, ahhTime);

      const f2Mix = ctx.createGain();
      f2Mix.gain.setValueAtTime(0.65, ahhTime);

      const breathEnv = ctx.createGain();
      breathEnv.gain.setValueAtTime(0.0, ahhTime);
      breathEnv.gain.linearRampToValueAtTime(0.16, ahhTime + 0.055);
      breathEnv.gain.linearRampToValueAtTime(0.11, ahhTime + 0.19);
      breathEnv.gain.exponentialRampToValueAtTime(0.001, ahhTime + 0.36);
      breathEnv.gain.linearRampToValueAtTime(0.0, ahhTime + 0.38);

      breath.connect(f1);
      breath.connect(f2);
      f1.connect(breathEnv);
      f2.connect(f2Mix);
      f2Mix.connect(breathEnv);
      breathEnv.connect(dest);

      breath.start(ahhTime, Math.random() * 0.9, 0.4);
    }
  }

  public playVomit(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Comical cartoon retch / gagging "huuurk-BLEURGH!" vocal sweep
    const retchDur = 0.56;
    const retchOsc = ctx.createOscillator();
    retchOsc.type = 'sawtooth';
    retchOsc.frequency.setValueAtTime(215, now);
    retchOsc.frequency.exponentialRampToValueAtTime(285, now + 0.1);
    retchOsc.frequency.exponentialRampToValueAtTime(145, now + 0.3);
    retchOsc.frequency.exponentialRampToValueAtTime(84, now + retchDur);

    const gargleLfo = ctx.createOscillator();
    gargleLfo.type = 'triangle';
    gargleLfo.frequency.setValueAtTime(27, now);
    gargleLfo.frequency.linearRampToValueAtTime(16, now + retchDur);

    const gargleDepth = ctx.createGain();
    gargleDepth.gain.setValueAtTime(34, now);
    gargleLfo.connect(gargleDepth);
    gargleDepth.connect(retchOsc.frequency);

    const shaper = ctx.createWaveShaper();
    if (this.crunchCurve) {
      shaper.curve = this.crunchCurve;
    }

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.setValueAtTime(3.2, now);
    formant.frequency.setValueAtTime(790, now);
    formant.frequency.exponentialRampToValueAtTime(310, now + retchDur);

    const retchEnv = ctx.createGain();
    retchEnv.gain.setValueAtTime(0.0, now);
    retchEnv.gain.linearRampToValueAtTime(0.21, now + 0.045);
    retchEnv.gain.linearRampToValueAtTime(0.17, now + 0.28);
    retchEnv.gain.exponentialRampToValueAtTime(0.001, now + retchDur);
    retchEnv.gain.linearRampToValueAtTime(0.0, now + retchDur + 0.01);

    retchOsc.connect(shaper);
    shaper.connect(formant);
    formant.connect(retchEnv);
    retchEnv.connect(dest);

    gargleLfo.start(now);
    retchOsc.start(now);
    gargleLfo.stop(now + retchDur + 0.025);
    retchOsc.stop(now + retchDur + 0.025);

    // 2. Wet descending filtered-noise splat cascade
    const splatStart = now + 0.12;
    const splatDur = 0.56;
    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.5, splatStart);
      bp.frequency.setValueAtTime(1480, splatStart);
      bp.frequency.exponentialRampToValueAtTime(280, splatStart + splatDur);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0, splatStart);
      nEnv.gain.linearRampToValueAtTime(0.28, splatStart + 0.04);
      nEnv.gain.linearRampToValueAtTime(0.2, splatStart + 0.28);
      nEnv.gain.exponentialRampToValueAtTime(0.001, splatStart + splatDur);
      nEnv.gain.linearRampToValueAtTime(0.0, splatStart + splatDur + 0.01);

      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(dest);
      noise.start(splatStart, Math.random() * 0.8, splatDur + 0.03);
    }

    // 3. Descending comical liquid squelch bloops
    const squelches: ReadonlyArray<{ delay: number; startHz: number; endHz: number; dur: number }> = [
      { delay: 0.15, startHz: 470, endHz: 135, dur: 0.12 },
      { delay: 0.27, startHz: 390, endHz: 112, dur: 0.13 },
      { delay: 0.4, startHz: 510, endHz: 155, dur: 0.11 },
      { delay: 0.53, startHz: 305, endHz: 92, dur: 0.14 },
    ];

    for (const sq of squelches) {
      const t = now + sq.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(sq.startHz, t);
      osc.frequency.exponentialRampToValueAtTime(sq.endHz, t + sq.dur);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.setValueAtTime(4.5, t);
      lp.frequency.setValueAtTime(sq.startHz * 2.1, t);
      lp.frequency.exponentialRampToValueAtTime(sq.endHz * 1.4, t + sq.dur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0, t);
      env.gain.linearRampToValueAtTime(0.16, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.001, t + sq.dur);
      env.gain.linearRampToValueAtTime(0.0, t + sq.dur + 0.008);

      osc.connect(lp);
      lp.connect(env);
      env.connect(dest);
      osc.start(t);
      osc.stop(t + sq.dur + 0.02);
    }
  }

  public playToiletFlush(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // 1. Ceramic lever handle clunk
    const clunk = ctx.createOscillator();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(360, now);
    clunk.frequency.exponentialRampToValueAtTime(130, now + 0.055);

    const clunkEnv = ctx.createGain();
    clunkEnv.gain.setValueAtTime(0.0, now);
    clunkEnv.gain.linearRampToValueAtTime(0.17, now + 0.006);
    clunkEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    clunkEnv.gain.linearRampToValueAtTime(0.0, now + 0.068);

    clunk.connect(clunkEnv);
    clunkEnv.connect(dest);
    clunk.start(now);
    clunk.stop(now + 0.075);

    // 2. Swirling vortex rushing bandpass-noise water whoosh
    const rushStart = now + 0.045;
    const rushDur = 1.32;
    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      const water = ctx.createBufferSource();
      water.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
      water.loop = true;

      const swirlBp = ctx.createBiquadFilter();
      swirlBp.type = 'bandpass';
      swirlBp.Q.setValueAtTime(2.3, rushStart);
      swirlBp.frequency.setValueAtTime(390, rushStart);
      swirlBp.frequency.exponentialRampToValueAtTime(1180, rushStart + 0.42);
      swirlBp.frequency.exponentialRampToValueAtTime(760, rushStart + 0.88);
      swirlBp.frequency.exponentialRampToValueAtTime(250, rushStart + rushDur);

      // Vortex swirl LFO modulating bandpass center frequency
      const swirlLfo = ctx.createOscillator();
      swirlLfo.type = 'sine';
      swirlLfo.frequency.setValueAtTime(3.1, rushStart);
      swirlLfo.frequency.linearRampToValueAtTime(4.8, rushStart + 0.85);
      swirlLfo.frequency.linearRampToValueAtTime(2.2, rushStart + rushDur);

      const swirlDepth = ctx.createGain();
      swirlDepth.gain.setValueAtTime(185, rushStart);
      swirlDepth.gain.linearRampToValueAtTime(70, rushStart + rushDur);
      swirlLfo.connect(swirlDepth);
      swirlDepth.connect(swirlBp.frequency);

      const rushEnv = ctx.createGain();
      rushEnv.gain.setValueAtTime(0.0, rushStart);
      rushEnv.gain.linearRampToValueAtTime(0.32, rushStart + 0.14);
      rushEnv.gain.linearRampToValueAtTime(0.28, rushStart + 0.82);
      rushEnv.gain.exponentialRampToValueAtTime(0.001, rushStart + rushDur);
      rushEnv.gain.linearRampToValueAtTime(0.0, rushStart + rushDur + 0.015);

      water.connect(swirlBp);
      swirlBp.connect(rushEnv);
      rushEnv.connect(dest);

      swirlLfo.start(rushStart);
      water.start(rushStart, Math.random() * 0.5);
      swirlLfo.stop(rushStart + rushDur + 0.03);
      water.stop(rushStart + rushDur + 0.03);
    }

    // 3. Final bowl suction drain glugs ("glug-glug-glork!")
    const drainGlugs: ReadonlyArray<{ delay: number; startHz: number; endHz: number }> = [
      { delay: 0.92, startHz: 320, endHz: 150 },
      { delay: 1.05, startHz: 280, endHz: 125 },
      { delay: 1.18, startHz: 235, endHz: 96 },
    ];
    for (const dg of drainGlugs) {
      const t = now + dg.delay;
      const gOsc = ctx.createOscillator();
      gOsc.type = 'sine';
      gOsc.frequency.setValueAtTime(dg.startHz, t);
      gOsc.frequency.exponentialRampToValueAtTime(dg.endHz, t + 0.095);

      const gEnv = ctx.createGain();
      gEnv.gain.setValueAtTime(0.0, t);
      gEnv.gain.linearRampToValueAtTime(0.14, t + 0.012);
      gEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      gEnv.gain.linearRampToValueAtTime(0.0, t + 0.108);

      gOsc.connect(gEnv);
      gEnv.connect(dest);
      gOsc.start(t);
      gOsc.stop(t + 0.12);
    }

    // 4. Cistern tank refill hiss fading out gently
    const refillStart = now + 1.12;
    const refillDur = 1.05;
    if (this.whiteNoiseBuffer) {
      const hiss = ctx.createBufferSource();
      hiss.buffer = this.whiteNoiseBuffer;
      hiss.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.4, refillStart);
      bp.frequency.setValueAtTime(3200, refillStart);
      bp.frequency.exponentialRampToValueAtTime(4500, refillStart + refillDur);

      const hEnv = ctx.createGain();
      hEnv.gain.setValueAtTime(0.0, refillStart);
      hEnv.gain.linearRampToValueAtTime(0.072, refillStart + 0.12);
      hEnv.gain.linearRampToValueAtTime(0.058, refillStart + 0.72);
      hEnv.gain.exponentialRampToValueAtTime(0.001, refillStart + refillDur);
      hEnv.gain.linearRampToValueAtTime(0.0, refillStart + refillDur + 0.015);

      hiss.connect(bp);
      bp.connect(hEnv);
      hEnv.connect(dest);
      hiss.start(refillStart, Math.random() * 0.7);
      hiss.stop(refillStart + refillDur + 0.03);
    }
  }

  public playShowerSplash(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 0.86;

    // 1. Bright shimmering water-spray white-noise burst with droplet patter modulation
    if (this.whiteNoiseBuffer) {
      const spray = ctx.createBufferSource();
      spray.buffer = this.whiteNoiseBuffer;
      spray.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(0.95, now);
      bp.frequency.setValueAtTime(3200, now);
      bp.frequency.exponentialRampToValueAtTime(4850, now + 0.24);
      bp.frequency.exponentialRampToValueAtTime(2950, now + dur);

      const mistHp = ctx.createBiquadFilter();
      mistHp.type = 'highpass';
      mistHp.frequency.setValueAtTime(6100, now);

      const mistMix = ctx.createGain();
      mistMix.gain.setValueAtTime(0.45, now);

      // Gentle 9.5 Hz shower-head droplet patter flutter
      const flutterGain = ctx.createGain();
      flutterGain.gain.setValueAtTime(0.86, now);

      const flutterLfo = ctx.createOscillator();
      flutterLfo.type = 'sine';
      flutterLfo.frequency.setValueAtTime(9.5, now);

      const flutterDepth = ctx.createGain();
      flutterDepth.gain.setValueAtTime(0.14, now);
      flutterLfo.connect(flutterDepth);
      flutterDepth.connect(flutterGain.gain);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0, now);
      env.gain.linearRampToValueAtTime(0.22, now + 0.035);
      env.gain.linearRampToValueAtTime(0.18, now + 0.48);
      env.gain.exponentialRampToValueAtTime(0.001, now + dur);
      env.gain.linearRampToValueAtTime(0.0, now + dur + 0.015);

      spray.connect(bp);
      spray.connect(mistHp);
      bp.connect(flutterGain);
      mistHp.connect(mistMix);
      mistMix.connect(flutterGain);
      flutterGain.connect(env);
      env.connect(dest);

      flutterLfo.start(now);
      spray.start(now, Math.random() * 0.8);
      flutterLfo.stop(now + dur + 0.03);
      spray.stop(now + dur + 0.03);
    }

    // 2. Sparkling clean water droplet pings
    const droplets: ReadonlyArray<{ delay: number; freq: number }> = [
      { delay: 0.07, freq: 1420 },
      { delay: 0.19, freq: 1890 },
      { delay: 0.31, freq: 1620 },
      { delay: 0.44, freq: 2280 },
      { delay: 0.58, freq: 1960 },
    ];
    for (const drop of droplets) {
      const t = now + drop.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(drop.freq, t);
      osc.frequency.exponentialRampToValueAtTime(drop.freq * 1.32, t + 0.045);

      const dEnv = ctx.createGain();
      dEnv.gain.setValueAtTime(0.0, t);
      dEnv.gain.linearRampToValueAtTime(0.05, t + 0.006);
      dEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.052);
      dEnv.gain.linearRampToValueAtTime(0.0, t + 0.06);

      osc.connect(dEnv);
      dEnv.connect(dest);
      osc.start(t);
      osc.stop(t + 0.07);
    }
  }

  public playCashRegister(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Bright two-note "ka-ching!" (B5 -> E6)
    const notes: Array<{ freq: number; delay: number; dur: number; amp: number }> = [
      { freq: 987.77, delay: 0.0, dur: 0.14, amp: 0.18 },
      { freq: 1318.51, delay: 0.075, dur: 0.34, amp: 0.22 },
      { freq: 2637.02, delay: 0.075, dur: 0.22, amp: 0.08 }, // Shimmer overtone
    ];

    for (const note of notes) {
      const t = now + note.delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(note.amp, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + note.dur);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + note.dur + 0.015);
    }
  }

  public playTipDumpFanfare(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;

    // Celebratory 4-note cartoon brass/synth arpeggio: C5 -> E5 -> G5 -> C6
    const notes = [
      { freq: 523.25, delay: 0.0, dur: 0.13 },
      { freq: 659.25, delay: 0.105, dur: 0.13 },
      { freq: 783.99, delay: 0.21, dur: 0.14 },
      { freq: 1046.5, delay: 0.32, dur: 0.46 },
    ];

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const t = now + note.delay;
      const isFinal = i === notes.length - 1;

      const brassOsc = ctx.createOscillator();
      const shimmerOsc = ctx.createOscillator();
      brassOsc.type = 'sawtooth';
      shimmerOsc.type = 'triangle';

      brassOsc.frequency.setValueAtTime(note.freq, t);
      shimmerOsc.frequency.setValueAtTime(note.freq * 1.003, t);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(isFinal ? 3200 : 2400, t + 0.03);
      lp.frequency.exponentialRampToValueAtTime(1400, t + note.dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(isFinal ? 0.22 : 0.17, t + 0.015);
      gain.gain.setTargetAtTime(isFinal ? 0.16 : 0.11, t + 0.04, 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + note.dur);

      brassOsc.connect(lp);
      shimmerOsc.connect(lp);
      lp.connect(gain);
      gain.connect(dest);

      brassOsc.start(t);
      shimmerOsc.start(t);
      brassOsc.stop(t + note.dur + 0.02);
      shimmerOsc.stop(t + note.dur + 0.02);
    }
  }

  public setGeigerRate(rateHz: number): void {
    const clampedRate = Number.isFinite(rateHz) ? clamp(rateHz, 0, 35) : 0;
    this.geigerRateHz = clampedRate;

    if (clampedRate <= 0.1 || this.muted) {
      this.stopGeigerLoop();
      return;
    }

    if (!this.initialized || !this.ctx) {
      return;
    }

    if (this.geigerTimer === null) {
      this.scheduleNextGeigerTick(true);
      return;
    }

    // If radiation spiked sharply higher, shorten any long pending wait immediately
    const expectedMeanMs = 1000 / clampedRate;
    const nowMs = performance.now();
    if (this.geigerNextFireMs - nowMs > expectedMeanMs * 1.45) {
      this.scheduleNextGeigerTick(false);
    }
  }

  public setBeamHum(mode: ArmBeamMode, firing: boolean): void {
    this.beamMode = mode;
    this.beamFiring = firing;

    if (!this.initialized || !this.ctx || !this.beamTractorGain || !this.beamLaserGain) {
      return;
    }

    if (firing && mode !== 'none' && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const now = this.ctx.currentTime;
    const tractorActive = !this.muted && firing && mode === 'tractor';
    const laserActive = !this.muted && firing && mode === 'laser';

    this.beamTractorGain.gain.setTargetAtTime(
      tractorActive ? 0.17 : 0,
      now,
      tractorActive ? 0.045 : 0.055
    );
    this.beamLaserGain.gain.setTargetAtTime(
      laserActive ? 0.19 : 0,
      now,
      laserActive ? 0.04 : 0.055
    );
  }

  public playCthulhuRoar(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 2.15;

    // 1. Deep eldritch sub-bass abyssal groan sweeping downward
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(74, now);
    subOsc.frequency.exponentialRampToValueAtTime(48, now + 0.65);
    subOsc.frequency.exponentialRampToValueAtTime(32, now + dur);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.0001, now);
    subEnv.gain.linearRampToValueAtTime(0.32, now + 0.16);
    subEnv.gain.setTargetAtTime(0.24, now + 0.35, 0.35);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    subOsc.connect(subEnv);
    subEnv.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + dur + 0.04);

    // 2. Detuned brassy sawtooth eldritch horn groan with eerie slowing vibrato
    const sawA = ctx.createOscillator();
    sawA.type = 'sawtooth';
    sawA.frequency.setValueAtTime(118, now);
    sawA.frequency.exponentialRampToValueAtTime(72, now + 0.72);
    sawA.frequency.exponentialRampToValueAtTime(43, now + dur);

    const sawB = ctx.createOscillator();
    sawB.type = 'sawtooth';
    sawB.frequency.setValueAtTime(124.5, now);
    sawB.frequency.exponentialRampToValueAtTime(69.5, now + 0.72);
    sawB.frequency.exponentialRampToValueAtTime(40.5, now + dur);

    const vibratoLfo = ctx.createOscillator();
    vibratoLfo.type = 'sine';
    vibratoLfo.frequency.setValueAtTime(4.8, now);
    vibratoLfo.frequency.exponentialRampToValueAtTime(2.2, now + dur);

    const vibratoDepth = ctx.createGain();
    vibratoDepth.gain.setValueAtTime(11.5, now);
    vibratoDepth.gain.exponentialRampToValueAtTime(4.5, now + dur);

    vibratoLfo.connect(vibratoDepth);
    vibratoDepth.connect(sawA.frequency);
    vibratoDepth.connect(sawB.frequency);

    const shaper = ctx.createWaveShaper();
    if (this.crunchCurve) {
      shaper.curve = this.crunchCurve;
      shaper.oversample = '2x';
    }

    const brassLp = ctx.createBiquadFilter();
    brassLp.type = 'lowpass';
    brassLp.Q.setValueAtTime(3.2, now);
    brassLp.frequency.setValueAtTime(1200, now);
    brassLp.frequency.exponentialRampToValueAtTime(520, now + 0.75);
    brassLp.frequency.exponentialRampToValueAtTime(220, now + dur);

    const brassEnv = ctx.createGain();
    brassEnv.gain.setValueAtTime(0.0001, now);
    brassEnv.gain.linearRampToValueAtTime(0.18, now + 0.14);
    brassEnv.gain.setTargetAtTime(0.14, now + 0.4, 0.35);
    brassEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    sawA.connect(shaper);
    sawB.connect(shaper);
    shaper.connect(brassLp);
    brassLp.connect(brassEnv);
    brassEnv.connect(dest);

    vibratoLfo.start(now);
    sawA.start(now);
    sawB.start(now);
    vibratoLfo.stop(now + dur + 0.04);
    sawA.stop(now + dur + 0.04);
    sawB.stop(now + dur + 0.04);

    // 3. Wet abyssal breath/rasp layer
    if (this.pinkNoiseBuffer) {
      const breath = ctx.createBufferSource();
      breath.buffer = this.pinkNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.8, now);
      bp.frequency.setValueAtTime(480, now);
      bp.frequency.exponentialRampToValueAtTime(155, now + dur);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0001, now);
      nEnv.gain.linearRampToValueAtTime(0.2, now + 0.18);
      nEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      breath.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(dest);
      breath.start(now, Math.random() * 0.4, dur + 0.04);
    }
  }

  public playMetalMelt(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 0.78;

    // 1. Intense high-frequency white-noise steam/sizzle hiss with crackling low-pass modulation
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.whiteNoiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2400, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(2.4, now);
    lp.frequency.setValueAtTime(8800, now);
    lp.frequency.exponentialRampToValueAtTime(3400, now + dur);

    const crackleLfo = ctx.createOscillator();
    crackleLfo.type = 'triangle';
    crackleLfo.frequency.setValueAtTime(32, now);
    crackleLfo.frequency.linearRampToValueAtTime(19, now + dur);

    const crackleDepth = ctx.createGain();
    crackleDepth.gain.setValueAtTime(1850, now);
    crackleDepth.gain.exponentialRampToValueAtTime(520, now + dur);

    crackleLfo.connect(crackleDepth);
    crackleDepth.connect(lp.frequency);

    const hissEnv = ctx.createGain();
    hissEnv.gain.setValueAtTime(0.0001, now);
    hissEnv.gain.linearRampToValueAtTime(0.24, now + 0.02);
    hissEnv.gain.setTargetAtTime(0.16, now + 0.14, 0.16);
    hissEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    hiss.connect(hp);
    hp.connect(lp);
    lp.connect(hissEnv);
    hissEnv.connect(dest);

    crackleLfo.start(now);
    hiss.start(now, Math.random() * 0.9, dur + 0.04);
    crackleLfo.stop(now + dur + 0.04);

    // 2. Molten splatter micro-pops + brief metallic thermal zing
    const popOffsets = [0.03, 0.11, 0.21, 0.34, 0.49, 0.62];
    for (let i = 0; i < popOffsets.length; i++) {
      const t = now + popOffsets[i] + Math.random() * 0.025;
      const pop = ctx.createBufferSource();
      pop.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3800 + Math.random() * 2600, t);
      bp.Q.setValueAtTime(3.2, t);

      const pEnv = ctx.createGain();
      const amp = 0.14 * (1 - i / (popOffsets.length + 1));
      pEnv.gain.setValueAtTime(0.0001, t);
      pEnv.gain.linearRampToValueAtTime(amp, t + 0.002);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);

      pop.connect(bp);
      bp.connect(pEnv);
      pEnv.connect(dest);
      pop.start(t, Math.random() * 1.4, 0.035);
    }

    const zing = ctx.createOscillator();
    zing.type = 'triangle';
    zing.frequency.setValueAtTime(1650, now);
    zing.frequency.exponentialRampToValueAtTime(520, now + 0.26);

    const zEnv = ctx.createGain();
    zEnv.gain.setValueAtTime(0.0001, now);
    zEnv.gain.linearRampToValueAtTime(0.065, now + 0.008);
    zEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    zing.connect(zEnv);
    zEnv.connect(dest);
    zing.start(now);
    zing.stop(now + 0.3);
  }

  public dispose(): void {
    this.stopReverseBeepLoop();
    this.stopMenuMusicLoop();
    this.stopJukeboxMusicLoop();
    this.stopGeigerLoop();
    if (this.ctx && this.menuMusicGain) {
      const now = this.ctx.currentTime;
      this.menuMusicGain.gain.cancelScheduledValues(now);
      this.menuMusicGain.gain.setValueAtTime(0, now);
    }
    if (this.ctx && this.jukeboxMusicGain) {
      const now = this.ctx.currentTime;
      this.jukeboxMusicGain.gain.cancelScheduledValues(now);
      this.jukeboxMusicGain.gain.setValueAtTime(0, now);
    }
    if (this.ctx && this.blackHoleGain) {
      const now = this.ctx.currentTime;
      this.blackHoleGain.gain.cancelScheduledValues(now);
      this.blackHoleGain.gain.setValueAtTime(0, now);
    }
    if (this.ctx && this.ufoGain) {
      const now = this.ctx.currentTime;
      this.ufoGain.gain.cancelScheduledValues(now);
      this.ufoGain.gain.setValueAtTime(0, now);
    }
    if (this.ctx && this.chipperGain) {
      const now = this.ctx.currentTime;
      this.chipperGain.gain.cancelScheduledValues(now);
      this.chipperGain.gain.setValueAtTime(0, now);
    }
    if (this.ctx && this.beamTractorGain) {
      const now = this.ctx.currentTime;
      this.beamTractorGain.gain.cancelScheduledValues(now);
      this.beamTractorGain.gain.setValueAtTime(0, now);
    }
    if (this.ctx && this.beamLaserGain) {
      const now = this.ctx.currentTime;
      this.beamLaserGain.gain.cancelScheduledValues(now);
      this.beamLaserGain.gain.setValueAtTime(0, now);
    }
    for (const source of this.continuousSources) {
      try {
        source.stop();
      } catch {
        // Ignore already-stopped sources
      }
    }
    this.continuousSources = [];
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.menuMusicGain = null;
    this.menuMusicDesired = false;
    this.menuMusicPlaying = false;
    this.menuMusicNextTime = 0;
    this.menuMusicStep = 0;
    this.menuMusicPhrase = 0;
    this.jukeboxMusicGain = null;
    this.jukeboxMusicDesired = false;
    this.jukeboxMusicPlaying = false;
    this.jukeboxMusicNextTime = 0;
    this.jukeboxMusicStep = 0;
    this.jukeboxMusicChorus = 0;
    this.sirenLowpass = null;
    this.sirenPanner = null;
    this.sirenGain = null;
    this.sirenActive = false;
    this.sirenLastDistance = 20;
    this.sirenLastPan = 0;
    this.vehicleHornOscA = null;
    this.vehicleHornOscB = null;
    this.vehicleHornFilter = null;
    this.vehicleHornGain = null;
    this.vehicleHornActive = false;
    this.vehicleHornStyle = 'sedan';
    this.turboSpoolOsc = null;
    this.turboRumbleOsc = null;
    this.turboNoiseFilter = null;
    this.turboGain = null;
    this.turboActive = false;
    this.blackHoleWarbleFilter = null;
    this.blackHoleLfo = null;
    this.blackHoleGain = null;
    this.blackHoleIntensity = 0;
    this.ufoOscA = null;
    this.ufoOscB = null;
    this.ufoWarbleLfo = null;
    this.ufoFilter = null;
    this.ufoGain = null;
    this.ufoIntensity = 0;
    this.chipperOscA = null;
    this.chipperOscB = null;
    this.chipperBladeLfo = null;
    this.chipperDrumFilter = null;
    this.chipperAirFilter = null;
    this.chipperGain = null;
    this.chipperActive = false;
    this.chipperLoad = 0;
    this.beamTractorGain = null;
    this.beamLaserGain = null;
    this.beamMode = 'none';
    this.beamFiring = false;
    this.geigerRateHz = 0;
    this.geigerNextFireMs = 0;
    this.initialized = false;
  }

  // ---- Internal Setup & Helpers ----

  private canPlay(): boolean {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) {
      return false;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return true;
  }

  private setupDieselEngine(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(42, now);

    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(22, now);

    const sawMix = ctx.createGain();
    sawMix.gain.setValueAtTime(0.55, now);

    const subMix = ctx.createGain();
    subMix.gain.setValueAtTime(0.7, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(145, now);
    filter.Q.setValueAtTime(2.0, now);

    // Chuggy amplitude LFO (10-28 Hz) modulating engineChugGain around 0.78
    const chugGain = ctx.createGain();
    chugGain.gain.setValueAtTime(0.78, now);

    const chugLfo = ctx.createOscillator();
    chugLfo.type = 'triangle';
    chugLfo.frequency.setValueAtTime(11, now);

    const chugDepth = ctx.createGain();
    chugDepth.gain.setValueAtTime(0.22, now);

    chugLfo.connect(chugDepth);
    chugDepth.connect(chugGain.gain);

    const engineGain = ctx.createGain();
    engineGain.gain.setValueAtTime(this.menuMusicDesired ? 0 : 0.0001, now);

    saw.connect(sawMix);
    sub.connect(subMix);
    sawMix.connect(filter);
    subMix.connect(filter);
    filter.connect(chugGain);
    chugGain.connect(engineGain);
    engineGain.connect(dest);

    saw.start(now);
    sub.start(now);
    chugLfo.start(now);
    this.continuousSources.push(saw, sub, chugLfo);

    this.engineSaw = saw;
    this.engineSub = sub;
    this.engineChugLfo = chugLfo;
    this.engineChugDepth = chugDepth;
    this.engineFilter = filter;
    this.engineGain = engineGain;
  }

  private setupAirHorn(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // Classic brassy dual-tone truck air horn (Bb3 + D4 + slight detune)
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(233.08, now);

    const oscB = ctx.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.setValueAtTime(293.66, now);

    const oscDetune = ctx.createOscillator();
    oscDetune.type = 'sawtooth';
    oscDetune.frequency.setValueAtTime(234.4, now);

    const mixA = ctx.createGain();
    mixA.gain.setValueAtTime(0.45, now);
    const mixB = ctx.createGain();
    mixB.gain.setValueAtTime(0.45, now);
    const mixDetune = ctx.createGain();
    mixDetune.gain.setValueAtTime(0.25, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1750, now);
    filter.Q.setValueAtTime(1.6, now);

    const hornGain = ctx.createGain();
    hornGain.gain.setValueAtTime(0, now);

    oscA.connect(mixA);
    oscB.connect(mixB);
    oscDetune.connect(mixDetune);
    mixA.connect(filter);
    mixB.connect(filter);
    mixDetune.connect(filter);
    filter.connect(hornGain);
    hornGain.connect(dest);

    oscA.start(now);
    oscB.start(now);
    oscDetune.start(now);
    this.continuousSources.push(oscA, oscB, oscDetune);

    this.hornFilter = filter;
    this.hornGain = hornGain;
  }

  private setupVehicleHorn(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;
    const profile = VEHICLE_HORN_PROFILES[this.vehicleHornStyle] ?? VEHICLE_HORN_PROFILES.sedan;

    const oscA = ctx.createOscillator();
    oscA.type = profile.typeA;
    oscA.frequency.setValueAtTime(profile.freqA, now);

    const oscB = ctx.createOscillator();
    oscB.type = profile.typeB;
    oscB.frequency.setValueAtTime(profile.freqB, now);

    const mixA = ctx.createGain();
    mixA.gain.setValueAtTime(0.52, now);
    const mixB = ctx.createGain();
    mixB.gain.setValueAtTime(0.52, now);

    const filter = ctx.createBiquadFilter();
    filter.type = profile.filterType;
    filter.frequency.setValueAtTime(profile.filterFreq, now);
    filter.Q.setValueAtTime(profile.filterQ, now);

    const hornGain = ctx.createGain();
    hornGain.gain.setValueAtTime(0, now);

    oscA.connect(mixA);
    oscB.connect(mixB);
    mixA.connect(filter);
    mixB.connect(filter);
    filter.connect(hornGain);
    hornGain.connect(dest);

    oscA.start(now);
    oscB.start(now);
    this.continuousSources.push(oscA, oscB);

    this.vehicleHornOscA = oscA;
    this.vehicleHornOscB = oscB;
    this.vehicleHornFilter = filter;
    this.vehicleHornGain = hornGain;
  }

  private setupHydraulicWhine(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);

    const oscFilter = ctx.createBiquadFilter();
    oscFilter.type = 'bandpass';
    oscFilter.frequency.setValueAtTime(640, now);
    oscFilter.Q.setValueAtTime(3.2, now);

    const oscMix = ctx.createGain();
    oscMix.gain.setValueAtTime(0.55, now);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.pinkNoiseBuffer;
    noiseSrc.loop = true;

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.setValueAtTime(1200, now);
    noiseFilter.Q.setValueAtTime(2.2, now);

    const noiseMix = ctx.createGain();
    noiseMix.gain.setValueAtTime(0.6, now);

    const hydraulicGain = ctx.createGain();
    hydraulicGain.gain.setValueAtTime(0, now);

    osc.connect(oscFilter);
    oscFilter.connect(oscMix);
    oscMix.connect(hydraulicGain);

    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseMix);
    noiseMix.connect(hydraulicGain);

    hydraulicGain.connect(dest);

    osc.start(now);
    noiseSrc.start(now);
    this.continuousSources.push(osc, noiseSrc);

    this.hydraulicOsc = osc;
    this.hydraulicOscFilter = oscFilter;
    this.hydraulicNoiseFilter = noiseFilter;
    this.hydraulicGain = hydraulicGain;
  }

  private setupPoliceSiren(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // Warm cartoon sweeping suburban WEE-WOO siren (~650 Hz <-> ~930 Hz at ~2.1 Hz)
    const primaryOsc = ctx.createOscillator();
    primaryOsc.type = 'triangle';
    primaryOsc.frequency.setValueAtTime(790, now);

    const harmonicOsc = ctx.createOscillator();
    harmonicOsc.type = 'sine';
    harmonicOsc.frequency.setValueAtTime(790, now);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(2.1, now);

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(140, now);

    lfo.connect(lfoDepth);
    lfoDepth.connect(primaryOsc.frequency);
    lfoDepth.connect(harmonicOsc.frequency);

    const primaryMix = ctx.createGain();
    primaryMix.gain.setValueAtTime(0.58, now);

    const harmonicMix = ctx.createGain();
    harmonicMix.gain.setValueAtTime(0.42, now);

    // Gentle bandpass + distance-modulated air-absorption lowpass so it stays warm and never grating
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(840, now);
    bp.Q.setValueAtTime(0.95, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1850, now);
    lp.Q.setValueAtTime(0.75, now);

    const sirenGain = ctx.createGain();
    sirenGain.gain.setValueAtTime(0, now);

    const sirenPanner =
      typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (sirenPanner) {
      sirenPanner.pan.setValueAtTime(0, now);
    }

    primaryOsc.connect(primaryMix);
    harmonicOsc.connect(harmonicMix);
    primaryMix.connect(bp);
    harmonicMix.connect(bp);
    bp.connect(lp);
    lp.connect(sirenGain);
    if (sirenPanner) {
      sirenGain.connect(sirenPanner);
      sirenPanner.connect(dest);
    } else {
      sirenGain.connect(dest);
    }

    primaryOsc.start(now);
    harmonicOsc.start(now);
    lfo.start(now);
    this.continuousSources.push(primaryOsc, harmonicOsc, lfo);

    this.sirenLowpass = lp;
    this.sirenPanner = sirenPanner;
    this.sirenGain = sirenGain;
  }

  private setupTurboBoost(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // 1. Rising turbocharger sine spool whine (~520 -> ~980 Hz)
    const spoolOsc = ctx.createOscillator();
    spoolOsc.type = 'sine';
    spoolOsc.frequency.setValueAtTime(520, now);

    const spoolMix = ctx.createGain();
    spoolMix.gain.setValueAtTime(0.32, now);

    // 2. Bandpass-filtered pink/white noise jet rush
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    noiseSrc.loop = true;

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.setValueAtTime(750, now);
    noiseFilter.Q.setValueAtTime(1.4, now);

    const noiseMix = ctx.createGain();
    noiseMix.gain.setValueAtTime(0.95, now);

    // 3. Punchy low exhaust roar
    const rumbleOsc = ctx.createOscillator();
    rumbleOsc.type = 'sawtooth';
    rumbleOsc.frequency.setValueAtTime(64, now);

    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.setValueAtTime(210, now);
    rumbleLp.Q.setValueAtTime(2.2, now);

    const rumbleMix = ctx.createGain();
    rumbleMix.gain.setValueAtTime(0.65, now);

    const turboGain = ctx.createGain();
    turboGain.gain.setValueAtTime(0, now);

    spoolOsc.connect(spoolMix);
    spoolMix.connect(turboGain);

    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseMix);
    noiseMix.connect(turboGain);

    rumbleOsc.connect(rumbleLp);
    rumbleLp.connect(rumbleMix);
    rumbleMix.connect(turboGain);

    turboGain.connect(dest);

    spoolOsc.start(now);
    noiseSrc.start(now);
    rumbleOsc.start(now);
    this.continuousSources.push(spoolOsc, noiseSrc, rumbleOsc);

    this.turboSpoolOsc = spoolOsc;
    this.turboRumbleOsc = rumbleOsc;
    this.turboNoiseFilter = noiseFilter;
    this.turboGain = turboGain;
  }

  private setupBlackHoleHum(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // Two slightly detuned deep sci-fi gravity drone oscillators (52 Hz & 55.5 Hz)
    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(52, now);

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(55.5, now);

    // Clean deep sub gravity bed from 52 Hz sine
    const subMix = ctx.createGain();
    subMix.gain.setValueAtTime(0.62, now);

    // Resonant bandpass warble channel modulated by 3.2 Hz LFO
    const warbleInA = ctx.createGain();
    warbleInA.gain.setValueAtTime(0.45, now);

    const warbleInB = ctx.createGain();
    warbleInB.gain.setValueAtTime(0.75, now);

    const warbleFilter = ctx.createBiquadFilter();
    warbleFilter.type = 'bandpass';
    warbleFilter.frequency.setValueAtTime(165, now);
    warbleFilter.Q.setValueAtTime(5.0, now);

    const warbleLfo = ctx.createOscillator();
    warbleLfo.type = 'sine';
    warbleLfo.frequency.setValueAtTime(3.2, now);

    const warbleLfoDepth = ctx.createGain();
    warbleLfoDepth.gain.setValueAtTime(68, now);

    warbleLfo.connect(warbleLfoDepth);
    warbleLfoDepth.connect(warbleFilter.frequency);

    const warbleMix = ctx.createGain();
    warbleMix.gain.setValueAtTime(0.68, now);

    const blackHoleGain = ctx.createGain();
    blackHoleGain.gain.setValueAtTime(0, now);

    oscA.connect(subMix);
    subMix.connect(blackHoleGain);

    oscA.connect(warbleInA);
    oscB.connect(warbleInB);
    warbleInA.connect(warbleFilter);
    warbleInB.connect(warbleFilter);
    warbleFilter.connect(warbleMix);
    warbleMix.connect(blackHoleGain);

    blackHoleGain.connect(dest);

    oscA.start(now);
    oscB.start(now);
    warbleLfo.start(now);
    this.continuousSources.push(oscA, oscB, warbleLfo);

    this.blackHoleWarbleFilter = warbleFilter;
    this.blackHoleLfo = warbleLfo;
    this.blackHoleGain = blackHoleGain;
  }

  private setupUfoHum(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // Classic sci-fi warbly dual-oscillator flying saucer hover/warp hum
    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(118, now);

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(178, now);

    const mixA = ctx.createGain();
    mixA.gain.setValueAtTime(0.62, now);

    const mixB = ctx.createGain();
    mixB.gain.setValueAtTime(0.42, now);

    const ufoFilter = ctx.createBiquadFilter();
    ufoFilter.type = 'bandpass';
    ufoFilter.frequency.setValueAtTime(360, now);
    ufoFilter.Q.setValueAtTime(2.6, now);

    // Classic woo-woo-woo saucer warble LFO modulating both pitch and filter
    const warbleLfo = ctx.createOscillator();
    warbleLfo.type = 'sine';
    warbleLfo.frequency.setValueAtTime(4.8, now);

    const pitchDepthA = ctx.createGain();
    pitchDepthA.gain.setValueAtTime(14, now);

    const pitchDepthB = ctx.createGain();
    pitchDepthB.gain.setValueAtTime(22, now);

    const filterDepth = ctx.createGain();
    filterDepth.gain.setValueAtTime(125, now);

    warbleLfo.connect(pitchDepthA);
    warbleLfo.connect(pitchDepthB);
    warbleLfo.connect(filterDepth);
    pitchDepthA.connect(oscA.frequency);
    pitchDepthB.connect(oscB.frequency);
    filterDepth.connect(ufoFilter.frequency);

    const ufoGain = ctx.createGain();
    ufoGain.gain.setValueAtTime(0, now);

    oscA.connect(mixA);
    oscB.connect(mixB);
    mixA.connect(ufoFilter);
    mixB.connect(ufoFilter);
    ufoFilter.connect(ufoGain);
    ufoGain.connect(dest);

    oscA.start(now);
    oscB.start(now);
    warbleLfo.start(now);
    this.continuousSources.push(oscA, oscB, warbleLfo);

    this.ufoOscA = oscA;
    this.ufoOscB = oscB;
    this.ufoWarbleLfo = warbleLfo;
    this.ufoFilter = ufoFilter;
    this.ufoGain = ufoGain;
  }

  private setupBeamHums(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // 1. Ethereal oscillating cyan sine/triangle harmonic hum for Graviton Tractor Beam
    const trOscA = ctx.createOscillator();
    trOscA.type = 'sine';
    trOscA.frequency.setValueAtTime(220, now);

    const trOscB = ctx.createOscillator();
    trOscB.type = 'triangle';
    trOscB.frequency.setValueAtTime(330, now);

    const trOscShimmer = ctx.createOscillator();
    trOscShimmer.type = 'sine';
    trOscShimmer.frequency.setValueAtTime(660, now);

    const trMixA = ctx.createGain();
    trMixA.gain.setValueAtTime(0.55, now);
    const trMixB = ctx.createGain();
    trMixB.gain.setValueAtTime(0.38, now);
    const trMixShimmer = ctx.createGain();
    trMixShimmer.gain.setValueAtTime(0.16, now);

    const trFilter = ctx.createBiquadFilter();
    trFilter.type = 'bandpass';
    trFilter.frequency.setValueAtTime(560, now);
    trFilter.Q.setValueAtTime(2.3, now);

    const trLfo = ctx.createOscillator();
    trLfo.type = 'sine';
    trLfo.frequency.setValueAtTime(5.6, now);

    const trPitchDepthA = ctx.createGain();
    trPitchDepthA.gain.setValueAtTime(11, now);
    const trPitchDepthB = ctx.createGain();
    trPitchDepthB.gain.setValueAtTime(17, now);
    const trFilterDepth = ctx.createGain();
    trFilterDepth.gain.setValueAtTime(190, now);

    trLfo.connect(trPitchDepthA);
    trLfo.connect(trPitchDepthB);
    trLfo.connect(trFilterDepth);
    trPitchDepthA.connect(trOscA.frequency);
    trPitchDepthB.connect(trOscB.frequency);
    trFilterDepth.connect(trFilter.frequency);

    const trGain = ctx.createGain();
    trGain.gain.setValueAtTime(0, now);

    trOscA.connect(trMixA);
    trOscB.connect(trMixB);
    trOscShimmer.connect(trMixShimmer);
    trMixA.connect(trFilter);
    trMixB.connect(trFilter);
    trMixShimmer.connect(trFilter);
    trFilter.connect(trGain);
    trGain.connect(dest);

    trOscA.start(now);
    trOscB.start(now);
    trOscShimmer.start(now);
    trLfo.start(now);
    this.continuousSources.push(trOscA, trOscB, trOscShimmer, trLfo);
    this.beamTractorGain = trGain;

    // 2. Aggressive crackling sawtooth/bandpass plasma roar for Solar-Lance Laser Beam
    const lsOscA = ctx.createOscillator();
    lsOscA.type = 'sawtooth';
    lsOscA.frequency.setValueAtTime(108, now);

    const lsOscB = ctx.createOscillator();
    lsOscB.type = 'sawtooth';
    lsOscB.frequency.setValueAtTime(163, now);

    const lsMixA = ctx.createGain();
    lsMixA.gain.setValueAtTime(0.55, now);
    const lsMixB = ctx.createGain();
    lsMixB.gain.setValueAtTime(0.45, now);

    const lsShaper = ctx.createWaveShaper();
    if (this.crunchCurve) {
      lsShaper.curve = this.crunchCurve;
      lsShaper.oversample = '2x';
    }

    const lsFilter = ctx.createBiquadFilter();
    lsFilter.type = 'bandpass';
    lsFilter.frequency.setValueAtTime(920, now);
    lsFilter.Q.setValueAtTime(2.6, now);

    const lsCrackleLfo = ctx.createOscillator();
    lsCrackleLfo.type = 'triangle';
    lsCrackleLfo.frequency.setValueAtTime(27, now);

    const lsFilterDepth = ctx.createGain();
    lsFilterDepth.gain.setValueAtTime(360, now);
    lsCrackleLfo.connect(lsFilterDepth);
    lsFilterDepth.connect(lsFilter.frequency);

    const lsGain = ctx.createGain();
    lsGain.gain.setValueAtTime(0, now);

    lsOscA.connect(lsMixA);
    lsOscB.connect(lsMixB);
    lsMixA.connect(lsShaper);
    lsMixB.connect(lsShaper);
    lsShaper.connect(lsFilter);
    lsFilter.connect(lsGain);

    if (this.whiteNoiseBuffer) {
      const lsNoise = ctx.createBufferSource();
      lsNoise.buffer = this.whiteNoiseBuffer;
      lsNoise.loop = true;

      const lsNoiseBp = ctx.createBiquadFilter();
      lsNoiseBp.type = 'bandpass';
      lsNoiseBp.frequency.setValueAtTime(2600, now);
      lsNoiseBp.Q.setValueAtTime(1.5, now);

      const lsNoiseGain = ctx.createGain();
      lsNoiseGain.gain.setValueAtTime(0.32, now);

      lsNoise.connect(lsNoiseBp);
      lsNoiseBp.connect(lsNoiseGain);
      lsNoiseGain.connect(lsGain);
      lsNoise.start(now);
      this.continuousSources.push(lsNoise);
    }

    lsGain.connect(dest);

    lsOscA.start(now);
    lsOscB.start(now);
    lsCrackleLfo.start(now);
    this.continuousSources.push(lsOscA, lsOscB, lsCrackleLfo);
    this.beamLaserGain = lsGain;
  }

  private stopGeigerLoop(): void {
    if (this.geigerTimer !== null) {
      window.clearTimeout(this.geigerTimer);
      this.geigerTimer = null;
    }
    this.geigerNextFireMs = 0;
  }

  private scheduleNextGeigerTick(fireImmediately: boolean): void {
    this.stopGeigerLoop();
    if (!this.initialized || !this.ctx || this.muted || this.geigerRateHz <= 0.1) {
      return;
    }

    if (fireImmediately) {
      this.triggerGeigerClick();
    }

    // Authentic Poisson-like random interval around 1 / rateHz
    const rate = Math.max(0.15, this.geigerRateHz);
    const u = Math.max(0.06, Math.random());
    const poissonSec = -Math.log(u) / rate;
    const delayMs = clamp(poissonSec * 1000, 18, Math.max(120, (2400 / rate)));
    this.geigerNextFireMs = performance.now() + delayMs;

    this.geigerTimer = window.setTimeout(() => {
      this.geigerTimer = null;
      if (this.muted || this.geigerRateHz <= 0.1 || !this.initialized) {
        return;
      }
      this.triggerGeigerClick();
      this.scheduleNextGeigerTick(false);
    }, delayMs);
  }

  private triggerGeigerClick(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor || !this.whiteNoiseBuffer) {
      return;
    }
    if (this.ctx.state !== 'running') {
      return;
    }

    const ctx = this.ctx;
    const dest = this.compressor;
    const now = ctx.currentTime;
    const dur = 0.0024 + Math.random() * 0.0016; // crisp 2.4–4.0ms Geiger tube click
    const amp = 0.14 + Math.random() * 0.09;

    // 1. Ultra-short high-passed noise impulse
    const tick = ctx.createBufferSource();
    tick.buffer = this.whiteNoiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3400 + Math.random() * 2000, now);
    hp.Q.setValueAtTime(1.5, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp, now + 0.0005);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    tick.connect(hp);
    hp.connect(env);
    env.connect(dest);
    tick.start(now, Math.random() * 1.6, dur + 0.004);

    // 2. Sharp crisp piezo snap transient (~2ms)
    const snap = ctx.createOscillator();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(4800 + Math.random() * 1400, now);
    snap.frequency.exponentialRampToValueAtTime(1400, now + 0.0022);

    const sEnv = ctx.createGain();
    sEnv.gain.setValueAtTime(0.0001, now);
    sEnv.gain.linearRampToValueAtTime(amp * 0.5, now + 0.0004);
    sEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.0024);

    snap.connect(sEnv);
    sEnv.connect(dest);
    snap.start(now);
    snap.stop(now + 0.004);
  }

  private setupWoodChipper(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // 1. Subtle Idle Whir Channel: spinning steel saw-drum hum + brisk airflow whoosh
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(210, now);

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(318, now);

    const mixA = ctx.createGain();
    mixA.gain.setValueAtTime(0.45, now);

    const mixB = ctx.createGain();
    mixB.gain.setValueAtTime(0.55, now);

    // Rhythmic 24 Hz blade-tooth flutter LFO modulating amplitude and slight pitch grit
    const bladeLfo = ctx.createOscillator();
    bladeLfo.type = 'triangle';
    bladeLfo.frequency.setValueAtTime(24, now);

    const flutterGain = ctx.createGain();
    flutterGain.gain.setValueAtTime(0.82, now);

    const flutterDepth = ctx.createGain();
    flutterDepth.gain.setValueAtTime(0.18, now);

    const pitchFlutterDepth = ctx.createGain();
    pitchFlutterDepth.gain.setValueAtTime(6.0, now);

    bladeLfo.connect(flutterDepth);
    flutterDepth.connect(flutterGain.gain);
    bladeLfo.connect(pitchFlutterDepth);
    pitchFlutterDepth.connect(oscA.frequency);
    pitchFlutterDepth.connect(oscB.frequency);

    // Warm lowpass keeps the idle blade whir clearly audible & smooth (never thin or buried)
    const drumFilter = ctx.createBiquadFilter();
    drumFilter.type = 'lowpass';
    drumFilter.frequency.setValueAtTime(960, now);
    drumFilter.Q.setValueAtTime(1.25, now);

    const drumMix = ctx.createGain();
    drumMix.gain.setValueAtTime(0.72, now);

    // Brisk spinning-blade airflow whoosh
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    airSrc.loop = true;

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.setValueAtTime(1850, now);
    airFilter.Q.setValueAtTime(0.9, now);

    const airMix = ctx.createGain();
    airMix.gain.setValueAtTime(0.55, now);

    const chipperGain = ctx.createGain();
    chipperGain.gain.setValueAtTime(0, now);

    oscA.connect(mixA);
    oscB.connect(mixB);
    mixA.connect(flutterGain);
    mixB.connect(flutterGain);
    flutterGain.connect(drumFilter);
    drumFilter.connect(drumMix);
    drumMix.connect(chipperGain);

    airSrc.connect(airFilter);
    airFilter.connect(airMix);
    airMix.connect(chipperGain);

    chipperGain.connect(dest);

    // 2. Aggressive Grinding Channel (silenced at idle, roars in with distorted tooth crunch while chopping!)
    const grindOscA = ctx.createOscillator();
    grindOscA.type = 'sawtooth';
    grindOscA.frequency.setValueAtTime(92, now);

    const grindOscB = ctx.createOscillator();
    grindOscB.type = 'square';
    grindOscB.frequency.setValueAtTime(137, now);

    const grindLfo = ctx.createOscillator();
    grindLfo.type = 'sawtooth';
    grindLfo.frequency.setValueAtTime(38, now);

    const grindLfoDepth = ctx.createGain();
    grindLfoDepth.gain.setValueAtTime(34, now);
    grindLfo.connect(grindLfoDepth);
    grindLfoDepth.connect(grindOscA.frequency);
    grindLfoDepth.connect(grindOscB.frequency);

    const grindNoise = ctx.createBufferSource();
    grindNoise.buffer = this.whiteNoiseBuffer ?? this.pinkNoiseBuffer;
    grindNoise.loop = true;

    const grindNoiseMix = ctx.createGain();
    grindNoiseMix.gain.setValueAtTime(0.45, now);

    const grindOscMixA = ctx.createGain();
    grindOscMixA.gain.setValueAtTime(0.55, now);
    const grindOscMixB = ctx.createGain();
    grindOscMixB.gain.setValueAtTime(0.42, now);

    const shaper = ctx.createWaveShaper();
    if (this.crunchCurve) {
      shaper.curve = this.crunchCurve;
    }

    const grindFilter = ctx.createBiquadFilter();
    grindFilter.type = 'bandpass';
    grindFilter.frequency.setValueAtTime(1250, now);
    grindFilter.Q.setValueAtTime(1.1, now);

    const grindGain = ctx.createGain();
    grindGain.gain.setValueAtTime(0, now);

    grindOscA.connect(grindOscMixA);
    grindOscB.connect(grindOscMixB);
    grindNoise.connect(grindNoiseMix);
    grindOscMixA.connect(shaper);
    grindOscMixB.connect(shaper);
    grindNoiseMix.connect(shaper);
    shaper.connect(grindFilter);
    grindFilter.connect(grindGain);
    grindGain.connect(dest);

    oscA.start(now);
    oscB.start(now);
    bladeLfo.start(now);
    airSrc.start(now);
    grindOscA.start(now);
    grindOscB.start(now);
    grindLfo.start(now);
    grindNoise.start(now);
    this.continuousSources.push(
      oscA,
      oscB,
      bladeLfo,
      airSrc,
      grindOscA,
      grindOscB,
      grindLfo,
      grindNoise
    );

    this.chipperOscA = oscA;
    this.chipperOscB = oscB;
    this.chipperBladeLfo = bladeLfo;
    this.chipperDrumFilter = drumFilter;
    this.chipperAirFilter = airFilter;
    this.chipperGain = chipperGain;
    this.chipperGrindOscA = grindOscA;
    this.chipperGrindOscB = grindOscB;
    this.chipperGrindFilter = grindFilter;
    this.chipperGrindGain = grindGain;
  }

  private triggerTurboBlowoff(ctx: AudioContext, dest: AudioNode, now: number): void {
    if (!this.whiteNoiseBuffer) {
      return;
    }

    // Crisp turbo blow-off valve PSSSHH! hiss
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.whiteNoiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.1, now);
    bp.frequency.setValueAtTime(2600, now);
    bp.frequency.exponentialRampToValueAtTime(1150, now + 0.22);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.2, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    hiss.connect(bp);
    bp.connect(env);
    env.connect(dest);
    hiss.start(now, Math.random() * 0.9, 0.26);
  }

  private triggerWoodCrash(ctx: AudioContext, dest: AudioNode, now: number, power: number): void {
    // Low woody knock thud
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(150, now);
    thud.frequency.exponentialRampToValueAtTime(44, now + 0.14);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.32 * power, now + 0.006);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    thud.connect(thudGain);
    thudGain.connect(dest);
    thud.start(now);
    thud.stop(now + 0.17);

    // Crisp woody splinter crackle bursts
    const crackCount = 5;
    for (let i = 0; i < crackCount; i++) {
      const t = now + i * 0.032 + Math.random() * 0.022;
      const amp = power * (0.24 - i * 0.028);

      if (this.whiteNoiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(950 + Math.random() * 1950, t);
        bp.Q.setValueAtTime(3.2, t);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, t);
        nGain.gain.linearRampToValueAtTime(Math.max(0.04, amp), t + 0.003);
        nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045 + Math.random() * 0.025);

        noise.connect(bp);
        bp.connect(nGain);
        nGain.connect(dest);
        noise.start(t, Math.random() * 1.2, 0.08);
      }

      // Woody snap resonance
      const snap = ctx.createOscillator();
      snap.type = 'triangle';
      const freq = 360 + Math.random() * 480;
      snap.frequency.setValueAtTime(freq, t);
      snap.frequency.exponentialRampToValueAtTime(freq * 0.45, t + 0.04);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.0001, t);
      sGain.gain.linearRampToValueAtTime(0.11 * power, t + 0.003);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);

      snap.connect(sGain);
      sGain.connect(dest);
      snap.start(t);
      snap.stop(t + 0.055);
    }
  }

  private triggerMetalCrash(ctx: AudioContext, dest: AudioNode, now: number, power: number): void {
    // 1. Resonant hollow lamp-post pole clang
    const partials = [
      { freq: 315, amp: 0.22, dur: 0.44 },
      { freq: 748, amp: 0.17, dur: 0.36 },
      { freq: 1195, amp: 0.11, dur: 0.28 },
    ];
    const jitter = 0.94 + Math.random() * 0.12;

    for (const p of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(p.freq * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(p.freq * jitter * 0.96, now + p.dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(p.amp * power, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + p.dur + 0.02);
    }

    // 2. Brief electric zap / sparkle crackle!
    const zapStart = now + 0.055;
    const zapCount = 4;
    for (let i = 0; i < zapCount; i++) {
      const t = zapStart + i * 0.052 + Math.random() * 0.02;

      if (this.whiteNoiseBuffer) {
        const spark = ctx.createBufferSource();
        spark.buffer = this.whiteNoiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(3200 + Math.random() * 2400, t);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, t);
        sGain.gain.linearRampToValueAtTime(0.15 * power, t + 0.003);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.036);

        spark.connect(hp);
        hp.connect(sGain);
        sGain.connect(dest);
        spark.start(t, Math.random() * 1.1, 0.05);
      }

      // Short buzzy arc chirp
      const arc = ctx.createOscillator();
      arc.type = 'sawtooth';
      arc.frequency.setValueAtTime(1600 + Math.random() * 1400, t);
      arc.frequency.exponentialRampToValueAtTime(220, t + 0.04);

      const arcBp = ctx.createBiquadFilter();
      arcBp.type = 'bandpass';
      arcBp.frequency.setValueAtTime(2400, t);
      arcBp.Q.setValueAtTime(2.0, t);

      const arcGain = ctx.createGain();
      arcGain.gain.setValueAtTime(0.0001, t);
      arcGain.gain.linearRampToValueAtTime(0.1 * power, t + 0.004);
      arcGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.044);

      arc.connect(arcBp);
      arcBp.connect(arcGain);
      arcGain.connect(dest);
      arc.start(t);
      arc.stop(t + 0.05);
    }
  }

  private triggerHouseCrash(ctx: AudioContext, dest: AudioNode, now: number, power: number): void {
    // 1. Booming heavy structural rumble
    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(92, now);
    boom.frequency.exponentialRampToValueAtTime(24, now + 0.62);

    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.0001, now);
    boomGain.gain.linearRampToValueAtTime(0.45 * power, now + 0.015);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

    boom.connect(boomGain);
    boomGain.connect(dest);
    boom.start(now);
    boom.stop(now + 0.72);

    // 2. Low-pass distorted rumble bed
    if (this.pinkNoiseBuffer || this.whiteNoiseBuffer) {
      const rumble = ctx.createBufferSource();
      rumble.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;

      const shaper = ctx.createWaveShaper();
      if (this.crunchCurve) {
        shaper.curve = this.crunchCurve;
      }

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(520, now);
      lp.frequency.exponentialRampToValueAtTime(110, now + 0.75);

      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.0001, now);
      rGain.gain.linearRampToValueAtTime(0.32 * power, now + 0.03);
      rGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);

      rumble.connect(shaper);
      shaper.connect(lp);
      lp.connect(rGain);
      rGain.connect(dest);
      rumble.start(now, Math.random() * 0.6, 0.82);
    }

    // 3. Cascading brick / rubble crumble bursts
    const crumbleCount = 8;
    for (let i = 0; i < crumbleCount; i++) {
      const t = now + 0.05 + i * 0.072 + Math.random() * 0.035;
      const decayFactor = 1 - i / (crumbleCount + 1);

      if (this.whiteNoiseBuffer) {
        const rubble = ctx.createBufferSource();
        rubble.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(380 + Math.random() * 1250, t);
        bp.Q.setValueAtTime(1.8, t);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.24 * power * decayFactor, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.095 + Math.random() * 0.05);

        rubble.connect(bp);
        bp.connect(g);
        g.connect(dest);
        rubble.start(t, Math.random() * 1.1, 0.16);
      }

      // Occasional heavy brick clack
      if (i % 2 === 0) {
        const brick = ctx.createOscillator();
        brick.type = 'triangle';
        brick.frequency.setValueAtTime(190 + Math.random() * 140, t);
        brick.frequency.exponentialRampToValueAtTime(62, t + 0.075);

        const bGain = ctx.createGain();
        bGain.gain.setValueAtTime(0.0001, t);
        bGain.gain.linearRampToValueAtTime(0.16 * power * decayFactor, t + 0.005);
        bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);

        brick.connect(bGain);
        bGain.connect(dest);
        brick.start(t);
        brick.stop(t + 0.095);
      }
    }
  }

  private triggerCarCrash(ctx: AudioContext, dest: AudioNode, now: number, power: number): void {
    // 1. Crunchy sheet-metal smash
    if (this.whiteNoiseBuffer) {
      const crunch = ctx.createBufferSource();
      crunch.buffer = this.whiteNoiseBuffer;

      const shaper = ctx.createWaveShaper();
      if (this.crunchCurve) {
        shaper.curve = this.crunchCurve;
      }

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150, now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.24);
      bp.Q.setValueAtTime(1.5, now);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.0001, now);
      cGain.gain.linearRampToValueAtTime(0.32 * power, now + 0.01);
      cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

      crunch.connect(shaper);
      shaper.connect(bp);
      bp.connect(cGain);
      cGain.connect(dest);
      crunch.start(now, Math.random() * 0.9, 0.3);
    }

    // 2. Metallic fender-bend drop
    const bend = ctx.createOscillator();
    bend.type = 'sawtooth';
    bend.frequency.setValueAtTime(265, now);
    bend.frequency.exponentialRampToValueAtTime(78, now + 0.17);

    const bendLp = ctx.createBiquadFilter();
    bendLp.type = 'lowpass';
    bendLp.frequency.setValueAtTime(920, now);

    const bendGain = ctx.createGain();
    bendGain.gain.setValueAtTime(0.0001, now);
    bendGain.gain.linearRampToValueAtTime(0.24 * power, now + 0.006);
    bendGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    bend.connect(bendLp);
    bendLp.connect(bendGain);
    bendGain.connect(dest);
    bend.start(now);
    bend.stop(now + 0.21);

    // 3. Brief sparkling glass tinkle chimes
    const glassCount = 6;
    for (let i = 0; i < glassCount; i++) {
      const t = now + 0.05 + i * 0.036 + Math.random() * 0.025;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const freq = 2900 + Math.random() * 2900;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.93, t + 0.075);

      const gGain = ctx.createGain();
      gGain.gain.setValueAtTime(0.0001, t);
      gGain.gain.linearRampToValueAtTime(0.075 * power, t + 0.003);
      gGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);

      osc.connect(gGain);
      gGain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.095);
    }
  }

  private startReverseBeepLoop(): void {
    this.stopReverseBeepLoop();
    this.triggerReverseBeepPulse();
    this.reverseBeepTimer = window.setInterval(() => {
      if (this.reverseBeepActive) {
        this.triggerReverseBeepPulse();
      }
    }, REVERSE_BEEP_INTERVAL_MS);
  }

  private stopReverseBeepLoop(): void {
    if (this.reverseBeepTimer !== null) {
      window.clearInterval(this.reverseBeepTimer);
      this.reverseBeepTimer = null;
    }
  }

  private startMenuMusicLoop(): void {
    this.stopMenuMusicLoop();
    if (!this.ctx) {
      return;
    }
    // Web Audio lookahead scheduler: 25ms JS pump schedules exact 16th-note steps (0.128s) 85ms ahead
    this.menuMusicNextTime = this.ctx.currentTime + 0.04;
    this.pumpMenuMusicScheduler();
    this.menuMusicTimer = window.setInterval(() => {
      this.pumpMenuMusicScheduler();
    }, 25);
  }

  private stopMenuMusicLoop(): void {
    if (this.menuMusicTimer !== null) {
      window.clearInterval(this.menuMusicTimer);
      this.menuMusicTimer = null;
    }
  }

  private pumpMenuMusicScheduler(): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.menuMusicGain ||
      !this.menuMusicPlaying ||
      !this.menuMusicDesired
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.muted || this.ctx.state !== 'running') {
      this.menuMusicNextTime = now + 0.04;
      return;
    }

    // Clamp forward if the browser tab was backgrounded so notes never burst-replay
    if (this.menuMusicNextTime < now - 0.1) {
      this.menuMusicNextTime = now + 0.04;
    }

    const LOOKAHEAD_S = 0.085;
    const STEP_S = 0.128;

    while (this.menuMusicNextTime < now + LOOKAHEAD_S) {
      const scheduleTime = Math.max(this.menuMusicNextTime, now + 0.005);
      this.scheduleMenuMusicStep(scheduleTime, STEP_S);
      this.menuMusicNextTime += STEP_S;
    }
  }

  private scheduleMenuMusicStep(time: number, stepSec: number): void {
    if (!this.ctx || !this.menuMusicGain) {
      return;
    }

    const ctx = this.ctx;
    const bus = this.menuMusicGain;
    const step = this.menuMusicStep;
    const bar = Math.floor(step / 16); // 0: G, 1: Em, 2: C, 3: D7
    const inBar = step % 16;
    const altPhrase = this.menuMusicPhrase % 2 === 1;

    // 1. Bouncy Walking Bassline (G -> Em -> C -> D7)
    const bassByBar: ReadonlyArray<Record<number, number>> = [
      // Bar 0: G major
      { 0: 98.0, 4: 123.47, 6: 146.83, 8: 196.0, 10: 164.81, 12: 146.83, 14: 123.47 },
      // Bar 1: E minor
      { 0: 82.41, 4: 98.0, 6: 123.47, 8: 164.81, 10: 146.83, 12: 123.47, 14: 98.0 },
      // Bar 2: C major
      { 0: 130.81, 4: 164.81, 6: 196.0, 8: 130.81, 10: 98.0, 12: 110.0, 14: 123.47 },
      // Bar 3: D7 turnaround walking back to G
      { 0: 146.83, 4: 92.5, 6: 110.0, 8: 146.83, 10: 130.81, 12: 123.47, 14: 110.0 },
    ];
    const bassFreq = bassByBar[bar]?.[inBar];
    if (bassFreq !== undefined) {
      const bassDur = inBar === 0 || inBar === 8 ? stepSec * 2.2 : stepSec * 1.45;
      this.playMenuBassNote(ctx, bus, time, bassFreq, bassDur);
    }

    // 2. Offbeat Ska / Funk Rhodes Chord Stabs (on the "&" of every beat: steps 2, 6, 10, 14)
    if (inBar === 2 || inBar === 6 || inBar === 10 || inBar === 14) {
      const chords: ReadonlyArray<readonly number[]> = [
        [392.0, 493.88, 587.33], // G major (G4, B4, D5)
        [329.63, 392.0, 493.88, 587.33], // Em7 (E4, G4, B4, D5)
        [261.63, 329.63, 392.0, 523.25], // C major (C4, E4, G4, C5)
        [293.66, 369.99, 440.0, 523.25], // D7 (D4, F#4, A4, C5)
      ];
      const accent = inBar === 6 || inBar === 14 ? 1.12 : 0.92;
      this.playMenuRhodesStab(ctx, bus, time, chords[bar], stepSec * 1.15, accent);
    }

    // 3. Crisp Funk Drum Groove
    // Kick on 1, 2&, 3, and 4& (syncopated ska-funk bounce)
    if (inBar === 0 || inBar === 6 || inBar === 8 || (bar === 3 && inBar === 14)) {
      this.playMenuKick(ctx, bus, time, inBar === 0 ? 1.0 : 0.85);
    }
    // Crisp Snare on beats 2 & 4 (steps 4 & 12), plus cheeky turnaround ghost hit
    if (inBar === 4 || inBar === 12) {
      this.playMenuSnare(ctx, bus, time, 1.0);
    } else if (bar === 3 && inBar === 15) {
      this.playMenuSnare(ctx, bus, time, 0.55);
    }
    // Closed Hi-Hat ticks on 8ths (even steps), accented on offbeat skanks
    if (inBar % 2 === 0) {
      const isOffbeat = inBar % 4 === 2;
      this.playMenuHiHat(ctx, bus, time, isOffbeat ? 0.9 : 0.52);
    }

    // 4. Cheerful Whistly Synth Lead Melody (catchy 4-bar hook with playful B-phrase sparkle)
    const leadPatternA: Record<number, { freq: number; steps: number }> = {
      // Bar 0 (G)
      0: { freq: 783.99, steps: 1.8 }, // G5
      2: { freq: 987.77, steps: 1.8 }, // B5
      4: { freq: 1174.66, steps: 1.8 }, // D6
      6: { freq: 987.77, steps: 1.4 }, // B5
      8: { freq: 880.0, steps: 1.8 }, // A5
      10: { freq: 783.99, steps: 1.8 }, // G5
      12: { freq: 659.25, steps: 1.6 }, // E5
      14: { freq: 783.99, steps: 1.6 }, // G5
      // Bar 1 (Em)
      16: { freq: 987.77, steps: 2.8 }, // B5
      20: { freq: 783.99, steps: 1.7 }, // G5
      22: { freq: 659.25, steps: 1.7 }, // E5
      24: { freq: 783.99, steps: 1.7 }, // G5
      26: { freq: 880.0, steps: 1.7 }, // A5
      28: { freq: 987.77, steps: 2.6 }, // B5
      // Bar 2 (C)
      32: { freq: 1046.5, steps: 1.8 }, // C6
      34: { freq: 987.77, steps: 1.8 }, // B5
      36: { freq: 880.0, steps: 1.8 }, // A5
      38: { freq: 783.99, steps: 1.8 }, // G5
      40: { freq: 659.25, steps: 1.8 }, // E5
      42: { freq: 783.99, steps: 1.8 }, // G5
      44: { freq: 880.0, steps: 2.8 }, // A5
      // Bar 3 (D7)
      48: { freq: 880.0, steps: 1.7 }, // A5
      50: { freq: 987.77, steps: 1.3 }, // B5
      52: { freq: 880.0, steps: 1.7 }, // A5
      54: { freq: 739.99, steps: 1.7 }, // F#5
      56: { freq: 587.33, steps: 1.7 }, // D5
      58: { freq: 659.25, steps: 1.7 }, // E5
      60: { freq: 739.99, steps: 1.7 }, // F#5
      62: { freq: 880.0, steps: 1.8 }, // A5
    };

    let leadNote = leadPatternA[step];
    if (altPhrase) {
      // Sunny variation on bars 2-3 to keep the loop super fresh
      const altOverrides: Record<number, { freq: number; steps: number }> = {
        32: { freq: 1046.5, steps: 1.8 }, // C6
        34: { freq: 1174.66, steps: 1.8 }, // D6
        36: { freq: 1046.5, steps: 1.8 }, // C6
        38: { freq: 987.77, steps: 1.8 }, // B5
        40: { freq: 880.0, steps: 1.8 }, // A5
        42: { freq: 783.99, steps: 1.8 }, // G5
        44: { freq: 987.77, steps: 2.8 }, // B5
        60: { freq: 1174.66, steps: 1.6 }, // D6
        62: { freq: 987.77, steps: 1.6 }, // B5
      };
      if (altOverrides[step]) {
        leadNote = altOverrides[step];
      }
    }

    if (leadNote) {
      this.playMenuLeadNote(ctx, bus, time, leadNote.freq, leadNote.steps * stepSec);
    }

    this.menuMusicStep = (this.menuMusicStep + 1) % 64;
    if (this.menuMusicStep === 0) {
      this.menuMusicPhrase = (this.menuMusicPhrase + 1) % 4;
    }
  }

  private playMenuBassNote(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    dur: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, time);

    const subMix = ctx.createGain();
    subMix.gain.setValueAtTime(0.42, time);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.5, time);
    lp.frequency.setValueAtTime(freq * 4.5, time);
    lp.frequency.exponentialRampToValueAtTime(Math.max(140, freq * 1.9), time + dur);

    const attackEnd = time + 0.012;
    const sustainMid = Math.max(attackEnd + 0.01, time + Math.min(dur * 0.55, 0.085));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(0.135, attackEnd);
    env.gain.linearRampToValueAtTime(0.085, sustainMid);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    osc.connect(lp);
    sub.connect(subMix);
    subMix.connect(lp);
    lp.connect(env);
    env.connect(dest);

    osc.start(time);
    sub.start(time);
    osc.stop(time + dur + 0.02);
    sub.stop(time + dur + 0.02);
  }

  private playMenuRhodesStab(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freqs: readonly number[],
    dur: number,
    accent: number,
  ): void {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2100, time);
    lp.frequency.exponentialRampToValueAtTime(920, time + dur);
    lp.Q.setValueAtTime(0.85, time);

    const env = ctx.createGain();
    const peak = 0.036 * accent;
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(peak, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    lp.connect(env);
    env.connect(dest);

    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(lp);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }
  }

  private playMenuLeadNote(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    dur: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    // Tiny cheerful upward pitch scoop like a sunny whistle
    osc.frequency.setValueAtTime(freq * 0.975, time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + 0.024);

    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, time);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.13, time);

    // Gentle sunny vibrato on sustained notes
    const vib = ctx.createOscillator();
    vib.type = 'sine';
    vib.frequency.setValueAtTime(5.6, time);
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(freq * 0.008, time);
    vib.connect(vibDepth);
    vibDepth.connect(osc.frequency);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3400, time);

    const attackEnd = time + 0.015;
    const sustainMid = Math.max(attackEnd + 0.01, time + Math.min(dur * 0.55, 0.09));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(0.078, attackEnd);
    env.gain.linearRampToValueAtTime(0.056, sustainMid);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    osc.connect(lp);
    overtone.connect(overtoneGain);
    overtoneGain.connect(lp);
    lp.connect(env);
    env.connect(dest);

    vib.start(time);
    osc.start(time);
    overtone.start(time);
    vib.stop(time + dur + 0.02);
    osc.stop(time + dur + 0.02);
    overtone.stop(time + dur + 0.02);
  }

  private playMenuKick(ctx: AudioContext, dest: AudioNode, time: number, accent: number): void {
    const dur = 0.13;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(132, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.1);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(0.165 * accent, time + 0.007);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private playMenuSnare(ctx: AudioContext, dest: AudioNode, time: number, accent: number): void {
    if (this.whiteNoiseBuffer) {
      const noiseDur = 0.105;
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2150, time);
      bp.Q.setValueAtTime(1.1, time);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0, time);
      nEnv.gain.linearRampToValueAtTime(0.095 * accent, time + 0.006);
      nEnv.gain.exponentialRampToValueAtTime(0.001, time + noiseDur);
      nEnv.gain.linearRampToValueAtTime(0.0, time + noiseDur + 0.008);

      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(dest);
      noise.start(time, Math.random() * 1.1, noiseDur + 0.02);
    }

    const bodyDur = 0.065;
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(195, time);
    body.frequency.exponentialRampToValueAtTime(115, time + 0.055);

    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.0, time);
    bEnv.gain.linearRampToValueAtTime(0.062 * accent, time + 0.006);
    bEnv.gain.exponentialRampToValueAtTime(0.001, time + bodyDur);
    bEnv.gain.linearRampToValueAtTime(0.0, time + bodyDur + 0.008);

    body.connect(bEnv);
    bEnv.connect(dest);
    body.start(time);
    body.stop(time + bodyDur + 0.02);
  }

  private playMenuHiHat(ctx: AudioContext, dest: AudioNode, time: number, accent: number): void {
    if (!this.whiteNoiseBuffer) {
      return;
    }
    const dur = 0.032;
    const hat = ctx.createBufferSource();
    hat.buffer = this.whiteNoiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(7600, time);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(0.036 * accent, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    hat.connect(hp);
    hp.connect(env);
    env.connect(dest);
    hat.start(time, Math.random() * 1.2, dur + 0.02);
  }

  private startJukeboxMusicLoop(): void {
    this.stopJukeboxMusicLoop();
    if (!this.ctx) {
      return;
    }
    // Lookahead Web Audio scheduler for 124 BPM swung Aussie pub-rock / surf-rock 12-bar shuffle in E7
    this.jukeboxMusicNextTime = this.ctx.currentTime + 0.04;
    this.pumpJukeboxMusicScheduler();
    this.jukeboxMusicTimer = window.setInterval(() => {
      this.pumpJukeboxMusicScheduler();
    }, 25);
  }

  private stopJukeboxMusicLoop(): void {
    if (this.jukeboxMusicTimer !== null) {
      window.clearInterval(this.jukeboxMusicTimer);
      this.jukeboxMusicTimer = null;
    }
  }

  private pumpJukeboxMusicScheduler(): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.jukeboxMusicGain ||
      !this.jukeboxMusicPlaying ||
      !this.jukeboxMusicDesired
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.muted || this.menuMusicDesired || this.ctx.state !== 'running') {
      this.jukeboxMusicNextTime = now + 0.04;
      return;
    }

    // Clamp forward if tab was backgrounded so notes never burst-replay
    if (this.jukeboxMusicNextTime < now - 0.12) {
      this.jukeboxMusicNextTime = now + 0.04;
    }

    const LOOKAHEAD_S = 0.095;
    // 124 BPM quarter beat = 0.48387s split into authentic 62% / 38% blues-rock shuffle 8th pairs
    const QUARTER_S = 60 / 124;
    const LONG_EIGHTH_S = QUARTER_S * 0.62;
    const SHORT_EIGHTH_S = QUARTER_S * 0.38;

    while (this.jukeboxMusicNextTime < now + LOOKAHEAD_S) {
      const scheduleTime = Math.max(this.jukeboxMusicNextTime, now + 0.005);
      const isSwungOffbeat = this.jukeboxMusicStep % 2 === 1;
      const stepSec = isSwungOffbeat ? SHORT_EIGHTH_S : LONG_EIGHTH_S;
      this.scheduleJukeboxMusicStep(scheduleTime, stepSec);
      this.jukeboxMusicNextTime += stepSec;
    }
  }

  private scheduleJukeboxMusicStep(time: number, stepSec: number): void {
    if (!this.ctx || !this.jukeboxMusicGain) {
      return;
    }

    const ctx = this.ctx;
    const bus = this.jukeboxMusicGain;
    // 12-bar blues-rock form in E7: 12 bars x 8 swung 8th-notes = 96 steps
    const step = this.jukeboxMusicStep;
    const bar = Math.floor(step / 8); // 0..11
    const inBar = step % 8; // 0..7
    const altChorus = this.jukeboxMusicChorus % 2 === 1;

    // 12-bar progression: E7(4) - A7(2) - E7(2) - B7(1) - A7(1) - E7(1) - B7(1)
    type ChordKey = 'E7' | 'A7' | 'B7';
    const progression: readonly ChordKey[] = [
      'E7', 'E7', 'E7', 'E7',
      'A7', 'A7', 'E7', 'E7',
      'B7', 'A7', 'E7', 'B7',
    ];
    const chord = progression[bar] ?? 'E7';

    // 1. Chunky Muted Pub-Rock Boogie Bassline (driving 8th-note shuffle riff)
    const boogieRiffs: Record<ChordKey, readonly number[]> = {
      // E2, E2, G#2, G#2, B2, C#3, D3, C#3
      E7: [82.41, 82.41, 103.83, 103.83, 123.47, 138.59, 146.83, 138.59],
      // A2, A2, C#3, C#3, E3, F#3, G3, F#3
      A7: [110.0, 110.0, 138.59, 138.59, 164.81, 185.0, 196.0, 185.0],
      // B2, B2, D#3, D#3, F#3, G#3, A3, G#3
      B7: [123.47, 123.47, 155.56, 155.56, 185.0, 207.65, 220.0, 207.65],
    };
    // Classic ascending blues-rock turnaround walk in bar 11 (B7 -> E7)
    const turnaroundBass: readonly number[] = [
      123.47, 123.47, 110.0, 103.83, 98.0, 103.83, 110.0, 116.54,
    ];
    const bassFreq = bar === 11 ? turnaroundBass[inBar] : boogieRiffs[chord][inBar];
    if (bassFreq !== undefined) {
      const bassDur = inBar % 2 === 0 ? stepSec * 0.88 : stepSec * 0.78;
      this.playJukeboxBass(ctx, bus, time, bassFreq, bassDur, inBar === 0 || inBar === 4 ? 1.08 : 0.92);
    }

    // 2. Warm Hammond B3 Organ Stabs on syncopated pub-rock hits (beats 1, 2&, 4)
    if (inBar === 0 || inBar === 3 || inBar === 6) {
      const organVoicings: Record<ChordKey, readonly number[]> = {
        E7: [329.63, 415.3, 493.88, 587.33], // E4, G#4, B4, D5
        A7: [220.0, 277.18, 329.63, 392.0], // A3, C#4, E4, G4
        B7: [246.94, 311.13, 369.99, 440.0], // B3, D#4, F#4, A4
      };
      const stabDur = inBar === 3 ? stepSec * 1.65 : stepSec * 0.95;
      const accent = inBar === 3 ? 1.12 : 0.88;
      this.playJukeboxOrganStab(ctx, bus, time, organVoicings[chord], stabDur, accent);
    }

    // 3. Twangy Surf-Rock Guitar Melody & Arpeggios (E major / Mixolydian blues-rock licks!)
    const guitarBarA: Record<number, Record<number, { freq: number; durMult: number }>> = {
      // Bar 0 (E7): Iconic surf-rock arpeggio rise E4 -> G#4 -> B4 -> C#5 -> E5!
      0: {
        0: { freq: 329.63, durMult: 0.95 }, // E4
        1: { freq: 415.3, durMult: 0.95 }, // G#4
        2: { freq: 493.88, durMult: 0.95 }, // B4
        3: { freq: 554.37, durMult: 1.05 }, // C#5
        4: { freq: 659.25, durMult: 1.75 }, // E5
        6: { freq: 587.33, durMult: 0.95 }, // D5
        7: { freq: 493.88, durMult: 0.95 }, // B4
      },
      // Bar 1 (E7): Twangy answer hook
      1: {
        0: { freq: 554.37, durMult: 1.1 }, // C#5
        2: { freq: 493.88, durMult: 0.95 }, // B4
        3: { freq: 415.3, durMult: 0.95 }, // G#4
        4: { freq: 329.63, durMult: 1.85 }, // E4
      },
      // Bar 2 (E7): High surf double-pick climb
      2: {
        0: { freq: 659.25, durMult: 0.9 }, // E5
        1: { freq: 659.25, durMult: 0.85 }, // E5
        2: { freq: 739.99, durMult: 0.95 }, // F#5
        3: { freq: 830.61, durMult: 1.05 }, // G#5
        4: { freq: 987.77, durMult: 1.7 }, // B5
        6: { freq: 830.61, durMult: 0.95 }, // G#5
        7: { freq: 739.99, durMult: 0.95 }, // F#5
      },
      // Bar 3 (E7): Bluesy slide-down setting up IV (A7)
      3: {
        0: { freq: 659.25, durMult: 1.25 }, // E5
        2: { freq: 587.33, durMult: 1.0 }, // D5
        4: { freq: 554.37, durMult: 1.0 }, // C#5
        6: { freq: 493.88, durMult: 1.15 }, // B4
      },
      // Bar 4 (A7): Chunky A7 surf arpeggio
      4: {
        0: { freq: 440.0, durMult: 0.95 }, // A4
        1: { freq: 554.37, durMult: 0.95 }, // C#5
        2: { freq: 659.25, durMult: 0.95 }, // E5
        3: { freq: 739.99, durMult: 1.05 }, // F#5
        4: { freq: 880.0, durMult: 1.75 }, // A5
        6: { freq: 783.99, durMult: 0.95 }, // G5
        7: { freq: 659.25, durMult: 0.95 }, // E5
      },
      // Bar 5 (A7): Answer lick
      5: {
        0: { freq: 739.99, durMult: 1.1 }, // F#5
        2: { freq: 659.25, durMult: 0.95 }, // E5
        3: { freq: 554.37, durMult: 0.95 }, // C#5
        4: { freq: 440.0, durMult: 1.85 }, // A4
      },
      // Bar 6 (E7): Return to home pub-rock riff
      6: {
        0: { freq: 659.25, durMult: 0.95 }, // E5
        1: { freq: 587.33, durMult: 0.9 }, // D5
        2: { freq: 493.88, durMult: 0.95 }, // B4
        3: { freq: 587.33, durMult: 0.95 }, // D5
        4: { freq: 659.25, durMult: 1.65 }, // E5
        7: { freq: 739.99, durMult: 0.9 }, // F#5
      },
      // Bar 7 (E7): Anticipation lick into V7
      7: {
        0: { freq: 830.61, durMult: 1.2 }, // G#5
        2: { freq: 739.99, durMult: 0.95 }, // F#5
        4: { freq: 659.25, durMult: 1.15 }, // E5
        6: { freq: 587.33, durMult: 1.15 }, // D5
      },
      // Bar 8 (B7): Dramatic pub-rock V7 peak!
      8: {
        0: { freq: 987.77, durMult: 1.25 }, // B5
        2: { freq: 880.0, durMult: 0.95 }, // A5
        3: { freq: 739.99, durMult: 0.95 }, // F#5
        4: { freq: 622.25, durMult: 1.45 }, // D#5
        6: { freq: 739.99, durMult: 1.1 }, // F#5
      },
      // Bar 9 (A7): Descending blues-rock IV7 response
      9: {
        0: { freq: 880.0, durMult: 1.2 }, // A5
        2: { freq: 783.99, durMult: 0.95 }, // G5
        3: { freq: 659.25, durMult: 0.95 }, // E5
        4: { freq: 554.37, durMult: 1.4 }, // C#5
        6: { freq: 659.25, durMult: 1.1 }, // E5
      },
      // Bar 10 (E7): Classic surf turnaround shimmer
      10: {
        0: { freq: 659.25, durMult: 0.95 }, // E5
        1: { freq: 587.33, durMult: 0.9 }, // D5
        2: { freq: 554.37, durMult: 0.95 }, // C#5
        3: { freq: 493.88, durMult: 0.95 }, // B4
        4: { freq: 415.3, durMult: 1.1 }, // G#4
        6: { freq: 329.63, durMult: 1.25 }, // E4
      },
      // Bar 11 (B7 turnaround): Cheeky climb back to the top!
      11: {
        0: { freq: 493.88, durMult: 0.95 }, // B4
        2: { freq: 622.25, durMult: 0.95 }, // D#5
        4: { freq: 739.99, durMult: 1.0 }, // F#5
        6: { freq: 880.0, durMult: 0.95 }, // A5
        7: { freq: 987.77, durMult: 1.15 }, // B5
      },
    };

    let guitarHit = guitarBarA[bar]?.[inBar];
    if (altChorus && (bar === 1 || bar === 5 || bar === 10)) {
      // Extra spicy surf-tremolo octave variation on alternating choruses!
      const altLicks: Record<number, Record<number, { freq: number; durMult: number }>> = {
        1: {
          0: { freq: 830.61, durMult: 0.9 }, // G#5
          1: { freq: 739.99, durMult: 0.9 }, // F#5
          2: { freq: 659.25, durMult: 0.95 }, // E5
          3: { freq: 587.33, durMult: 0.9 }, // D5
          4: { freq: 659.25, durMult: 1.8 }, // E5
        },
        5: {
          0: { freq: 880.0, durMult: 0.9 }, // A5
          1: { freq: 783.99, durMult: 0.9 }, // G5
          2: { freq: 739.99, durMult: 0.95 }, // F#5
          3: { freq: 659.25, durMult: 0.9 }, // E5
          4: { freq: 554.37, durMult: 1.75 }, // C#5
        },
        10: {
          0: { freq: 987.77, durMult: 0.9 }, // B5
          1: { freq: 830.61, durMult: 0.9 }, // G#5
          2: { freq: 739.99, durMult: 0.95 }, // F#5
          3: { freq: 659.25, durMult: 0.95 }, // E5
          4: { freq: 493.88, durMult: 1.15 }, // B4
          6: { freq: 659.25, durMult: 1.25 }, // E5
        },
      };
      guitarHit = altLicks[bar]?.[inBar];
    }

    if (guitarHit) {
      this.playJukeboxSurfGuitar(ctx, bus, time, guitarHit.freq, stepSec * guitarHit.durMult);
    }

    // 4. Crisp Pub-Rock Shuffle Drum Kit (kick, crack-snare backbeat, swung ride/hi-hat)
    if (inBar === 0 || inBar === 4 || inBar === 5) {
      this.playJukeboxKick(ctx, bus, time, inBar === 0 ? 1.05 : inBar === 4 ? 0.92 : 0.72);
    }
    if (inBar === 2 || inBar === 6) {
      this.playJukeboxSnare(ctx, bus, time, 1.0);
    } else if (bar === 11 && (inBar === 5 || inBar === 7)) {
      // Classic turnaround snare roll pickup
      this.playJukeboxSnare(ctx, bus, time, inBar === 7 ? 0.85 : 0.6);
    }
    // Swung shuffle ride/hi-hat on beats 1, 2, 2&, 3, 4, 4& ("ting, ting-a-ting, ting-a-ting!")
    if (inBar === 0 || inBar === 2 || inBar === 3 || inBar === 4 || inBar === 6 || inBar === 7) {
      const isAccent = inBar === 2 || inBar === 6;
      const isOpenRide = inBar === 0 && (bar === 0 || bar === 4 || bar === 8);
      this.playJukeboxRideHat(ctx, bus, time, isAccent ? 0.95 : 0.62, isOpenRide);
    }

    this.jukeboxMusicStep = (this.jukeboxMusicStep + 1) % 96;
    if (this.jukeboxMusicStep === 0) {
      this.jukeboxMusicChorus = (this.jukeboxMusicChorus + 1) % 4;
    }
  }

  private playJukeboxBass(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    dur: number,
    accent: number,
  ): void {
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, time);

    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(freq, time);

    const sawMix = ctx.createGain();
    sawMix.gain.setValueAtTime(0.45, time);
    const subMix = ctx.createGain();
    subMix.gain.setValueAtTime(0.62, time);

    // Palm-muted P-bass punchy lowpass pluck
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.6, time);
    lp.frequency.setValueAtTime(freq * 5.2, time);
    lp.frequency.exponentialRampToValueAtTime(Math.max(125, freq * 1.75), time + dur);

    const attackEnd = time + 0.01;
    const sustainMid = Math.max(attackEnd + 0.01, time + Math.min(dur * 0.5, 0.075));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(0.145 * accent, attackEnd);
    env.gain.linearRampToValueAtTime(0.095 * accent, sustainMid);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    saw.connect(sawMix);
    sub.connect(subMix);
    sawMix.connect(lp);
    subMix.connect(lp);
    lp.connect(env);
    env.connect(dest);

    saw.start(time);
    sub.start(time);
    saw.stop(time + dur + 0.02);
    sub.stop(time + dur + 0.02);
  }

  private playJukeboxSurfGuitar(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    dur: number,
  ): void {
    // Primary twangy surf-guitar strike + subtle 92ms slapback spring echo
    const echoes: ReadonlyArray<{ delay: number; gainMult: number; durMult: number }> = [
      { delay: 0.0, gainMult: 1.0, durMult: 1.0 },
      { delay: 0.092, gainMult: 0.27, durMult: 0.72 },
    ];

    for (const echo of echoes) {
      const t = time + echo.delay;
      const d = Math.max(0.06, dur * echo.durMult);

      const mainOsc = ctx.createOscillator();
      mainOsc.type = 'sawtooth';
      // Slight surf twang pick-attack bend
      mainOsc.frequency.setValueAtTime(freq * 1.008, t);
      mainOsc.frequency.exponentialRampToValueAtTime(freq, t + 0.022);

      const twangOsc = ctx.createOscillator();
      twangOsc.type = 'square';
      twangOsc.frequency.setValueAtTime(freq * 1.002, t);

      const twangMix = ctx.createGain();
      twangMix.gain.setValueAtTime(0.28, t);

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(240, t);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.setValueAtTime(2.6, t);
      lp.frequency.setValueAtTime(Math.min(4400, freq * 5.8), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(950, freq * 2.1), t + d);

      const attackEnd = t + 0.008;
      const midPoint = Math.max(attackEnd + 0.01, t + Math.min(d * 0.45, 0.065));

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0, t);
      env.gain.linearRampToValueAtTime(0.088 * echo.gainMult, attackEnd);
      env.gain.linearRampToValueAtTime(0.056 * echo.gainMult, midPoint);
      env.gain.exponentialRampToValueAtTime(0.001, t + d);
      env.gain.linearRampToValueAtTime(0.0, t + d + 0.008);

      mainOsc.connect(hp);
      twangOsc.connect(twangMix);
      twangMix.connect(hp);
      hp.connect(lp);
      lp.connect(env);
      env.connect(dest);

      mainOsc.start(t);
      twangOsc.start(t);
      mainOsc.stop(t + d + 0.02);
      twangOsc.stop(t + d + 0.02);
    }
  }

  private playJukeboxOrganStab(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freqs: readonly number[],
    dur: number,
    accent: number,
  ): void {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2350, time);
    lp.Q.setValueAtTime(0.9, time);

    // Subtle Leslie rotary speaker amplitude shimmer
    const rotaryGain = ctx.createGain();
    rotaryGain.gain.setValueAtTime(0.88, time);

    const rotaryLfo = ctx.createOscillator();
    rotaryLfo.type = 'sine';
    rotaryLfo.frequency.setValueAtTime(6.2, time);

    const rotaryDepth = ctx.createGain();
    rotaryDepth.gain.setValueAtTime(0.12, time);
    rotaryLfo.connect(rotaryDepth);
    rotaryDepth.connect(rotaryGain.gain);

    const attackEnd = time + 0.012;
    const sustainEnd = Math.max(attackEnd + 0.01, time + dur * 0.72);

    const env = ctx.createGain();
    const peak = 0.03 * accent;
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(peak, attackEnd);
    env.gain.linearRampToValueAtTime(peak * 0.85, sustainEnd);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    lp.connect(rotaryGain);
    rotaryGain.connect(env);
    env.connect(dest);

    rotaryLfo.start(time);
    rotaryLfo.stop(time + dur + 0.02);

    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];
      // Hammond drawbar pair: 8' fundamental + 4' octave overtone
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(lp);
      osc.start(time);
      osc.stop(time + dur + 0.02);

      if (i < 2) {
        const drawbar = ctx.createOscillator();
        drawbar.type = 'triangle';
        drawbar.frequency.setValueAtTime(f * 2, time);
        const dbGain = ctx.createGain();
        dbGain.gain.setValueAtTime(0.32, time);
        drawbar.connect(dbGain);
        dbGain.connect(lp);
        drawbar.start(time);
        drawbar.stop(time + dur + 0.02);
      }
    }
  }

  private playJukeboxKick(ctx: AudioContext, dest: AudioNode, time: number, accent: number): void {
    const dur = 0.145;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(124, time);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.11);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime(0.17 * accent, time + 0.007);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private playJukeboxSnare(ctx: AudioContext, dest: AudioNode, time: number, accent: number): void {
    if (this.whiteNoiseBuffer) {
      const noiseDur = 0.13;
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850, time);
      bp.Q.setValueAtTime(0.95, time);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0, time);
      nEnv.gain.linearRampToValueAtTime(0.115 * accent, time + 0.006);
      nEnv.gain.exponentialRampToValueAtTime(0.001, time + noiseDur);
      nEnv.gain.linearRampToValueAtTime(0.0, time + noiseDur + 0.008);

      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(dest);
      noise.start(time, Math.random() * 1.1, noiseDur + 0.02);
    }

    const bodyDur = 0.075;
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(215, time);
    body.frequency.exponentialRampToValueAtTime(120, time + 0.06);

    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.0, time);
    bEnv.gain.linearRampToValueAtTime(0.072 * accent, time + 0.006);
    bEnv.gain.exponentialRampToValueAtTime(0.001, time + bodyDur);
    bEnv.gain.linearRampToValueAtTime(0.0, time + bodyDur + 0.008);

    body.connect(bEnv);
    bEnv.connect(dest);
    body.start(time);
    body.stop(time + bodyDur + 0.02);
  }

  private playJukeboxRideHat(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    accent: number,
    isOpen: boolean,
  ): void {
    if (!this.whiteNoiseBuffer) {
      return;
    }
    const dur = isOpen ? 0.14 : 0.042;
    const hat = ctx.createBufferSource();
    hat.buffer = this.whiteNoiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(isOpen ? 5800 : 7200, time);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0, time);
    env.gain.linearRampToValueAtTime((isOpen ? 0.042 : 0.035) * accent, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    env.gain.linearRampToValueAtTime(0.0, time + dur + 0.008);

    hat.connect(hp);
    hp.connect(env);
    env.connect(dest);
    hat.start(time, Math.random() * 1.2, dur + 0.02);
  }

  private triggerReverseBeepPulse(): void {
    if (!this.canPlay() || !this.ctx || !this.compressor) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(REVERSE_BEEP_FREQ_HZ, now);

    // Subtle 2nd harmonic for classic piezo truck backup alarm bite
    const harmonic = ctx.createOscillator();
    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(REVERSE_BEEP_FREQ_HZ * 2, now);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.18, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.15, now + 0.012);
    env.gain.setValueAtTime(0.15, now + REVERSE_BEEP_DURATION_S - 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, now + REVERSE_BEEP_DURATION_S);

    osc.connect(env);
    harmonic.connect(harmGain);
    harmGain.connect(env);
    env.connect(this.compressor);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + REVERSE_BEEP_DURATION_S + 0.015);
    harmonic.stop(now + REVERSE_BEEP_DURATION_S + 0.015);
  }

  private triggerClatterHit(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    power: number,
    pitchMult: number,
  ): void {
    // Hollow plastic/metal resonant noise hit
    if (this.whiteNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime((460 + Math.random() * 280) * pitchMult, time);
      bp.Q.setValueAtTime(4.8, time);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, time);
      nGain.gain.linearRampToValueAtTime(0.24 * power, time + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.085);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      noise.start(time, Math.random() * 1.1, 0.1);
    }

    // Hollow pitched sine drop
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const startFreq = (240 + Math.random() * 75) * pitchMult;
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.38, time + 0.095);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, time);
    oGain.gain.linearRampToValueAtTime(0.22 * power, time + 0.004);
    oGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.11);

    osc.connect(oGain);
    oGain.connect(dest);
    osc.start(time);
    osc.stop(time + 0.12);
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Paul Kellet's refined pink noise filter
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }
}
