import * as THREE from 'three';
import { type NeighborhoodId, type TimeOfDayMode } from '../types';

interface AtmospherePreset {
  skyColor: THREE.Color;
  skyTopColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  skyBottomColor: THREE.Color;
  skyGlowColor: THREE.Color;
  skyGlowIntensity: number;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  sunOffset: THREE.Vector3;
  envIntensity: number;
  exposure: number;
  headlightFactor: number;
  sunDiscColor: THREE.Color;
  sunHaloColor: THREE.Color;
  sunOpacity: number;
  sunScale: number;
  sunSkyPos: THREE.Vector3;
  moonOpacity: number;
  moonSkyPos: THREE.Vector3;
  starOpacity: number;
}

interface AtmosphereKeyframe extends AtmospherePreset {
  hour: number;
}

const SKY_DOME_RADIUS = 390;
const CELESTIAL_RADIUS = 215;
const STAR_DOME_RADIUS = 240;
const STAR_COUNT = 140;
/** Exponential smoothing rate (~97% settled at 1.2s) */
const BLEND_RATE = 3.0;

// Realistic shift clock constants: 1 in-game minute = 1 real second
// 06:00 AM Dawn -> 08:00 PM Tip Closes -> 09:00 PM Hard Curfew
const SHIFT_START_HOUR = 6.0;
const TIP_CLOSE_HOUR = 20.0;
const SHIFT_HARD_END_HOUR = 21.0;
const SHIFT_HOURS_PER_SECOND = 1 / 60;

// Mode thresholds for HUD sky-pill compatibility
const SUNSET_MODE_START_HOUR = 17.2;
const NIGHT_MODE_START_HOUR = 19.7;

// Manual [T] time-of-day cycle stops: Dawn -> Afternoon -> Evening -> Night
const CYCLE_STOP_HOURS: readonly number[] = [6.2, 13.0, 18.2, 20.2];

function makeSkyPos(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z).normalize().multiplyScalar(CELESTIAL_RADIUS);
}

const ATMOSPHERE_KEYFRAMES: readonly AtmosphereKeyframe[] = [
  // 06:00 — Dawn: soft rose-peach horizon, dusty lavender-blue zenith, low eastern sun
  {
    hour: 6.0,
    skyColor: new THREE.Color(0xffb58a),
    skyTopColor: new THREE.Color(0x5c6fa8),
    skyHorizonColor: new THREE.Color(0xffb58a),
    skyBottomColor: new THREE.Color(0x7c6876),
    skyGlowColor: new THREE.Color(0xffd6b0),
    skyGlowIntensity: 0.95,
    hemiSkyColor: new THREE.Color(0xffd8c4),
    hemiGroundColor: new THREE.Color(0x5b606e),
    hemiIntensity: 0.78,
    sunColor: new THREE.Color(0xffb388),
    sunIntensity: 1.15,
    sunOffset: new THREE.Vector3(-86, 30, 36),
    envIntensity: 0.48,
    exposure: 1.04,
    headlightFactor: 0.35,
    sunDiscColor: new THREE.Color(0xffc299),
    sunHaloColor: new THREE.Color(0xffd4a3),
    sunOpacity: 0.92,
    sunScale: 1.25,
    sunSkyPos: makeSkyPos(-92, 22, 36),
    moonOpacity: 0.15,
    moonSkyPos: makeSkyPos(82, 18, -46),
    starOpacity: 0.12,
  },
  // 07:50 — Early Morning: crisp golden-blue horizon, bright blue sky top, rising sun
  {
    hour: 7.5,
    skyColor: new THREE.Color(0xcceeff),
    skyTopColor: new THREE.Color(0x3b96f2),
    skyHorizonColor: new THREE.Color(0xcceeff),
    skyBottomColor: new THREE.Color(0x8ac49e),
    skyGlowColor: new THREE.Color(0xfff4c8),
    skyGlowIntensity: 0.68,
    hemiSkyColor: new THREE.Color(0xddf2ff),
    hemiGroundColor: new THREE.Color(0x5c944c),
    hemiIntensity: 0.86,
    sunColor: new THREE.Color(0xfff0c4),
    sunIntensity: 1.42,
    sunOffset: new THREE.Vector3(-60, 56, 36),
    envIntensity: 0.55,
    exposure: 1.05,
    headlightFactor: 0.0,
    sunDiscColor: new THREE.Color(0xfff4c4),
    sunHaloColor: new THREE.Color(0xffe296),
    sunOpacity: 1.0,
    sunScale: 1.08,
    sunSkyPos: makeSkyPos(-64, 52, 36),
    moonOpacity: 0.0,
    moonSkyPos: makeSkyPos(92, -24, -50),
    starOpacity: 0.0,
  },
  // 12:30 — Midday / Afternoon: vibrant sunlit sky, high overhead sun
  {
    hour: 12.5,
    skyColor: new THREE.Color(0xc6ecff),
    skyTopColor: new THREE.Color(0x2d8ef0),
    skyHorizonColor: new THREE.Color(0xc6ecff),
    skyBottomColor: new THREE.Color(0x8bc49a),
    skyGlowColor: new THREE.Color(0xfff6cc),
    skyGlowIntensity: 0.56,
    hemiSkyColor: new THREE.Color(0xd8f0ff),
    hemiGroundColor: new THREE.Color(0x5b9448),
    hemiIntensity: 0.92,
    sunColor: new THREE.Color(0xfff5d6),
    sunIntensity: 1.58,
    sunOffset: new THREE.Vector3(8, 88, 34),
    envIntensity: 0.6,
    exposure: 1.06,
    headlightFactor: 0.0,
    sunDiscColor: new THREE.Color(0xfff8d6),
    sunHaloColor: new THREE.Color(0xffe494),
    sunOpacity: 1.0,
    sunScale: 1.0,
    sunSkyPos: makeSkyPos(8, 88, 34),
    moonOpacity: 0.0,
    moonSkyPos: makeSkyPos(20, -68, -55),
    starOpacity: 0.0,
  },
  // 16:30 — Late Afternoon: warm honey-gold light slanting westward
  {
    hour: 16.5,
    skyColor: new THREE.Color(0xffe1b0),
    skyTopColor: new THREE.Color(0x327ad6),
    skyHorizonColor: new THREE.Color(0xffe1b0),
    skyBottomColor: new THREE.Color(0x8fb082),
    skyGlowColor: new THREE.Color(0xffe49e),
    skyGlowIntensity: 0.78,
    hemiSkyColor: new THREE.Color(0xffe8cc),
    hemiGroundColor: new THREE.Color(0x5d8446),
    hemiIntensity: 0.86,
    sunColor: new THREE.Color(0xffdc9a),
    sunIntensity: 1.5,
    sunOffset: new THREE.Vector3(62, 64, 38),
    envIntensity: 0.54,
    exposure: 1.05,
    headlightFactor: 0.05,
    sunDiscColor: new THREE.Color(0xffe3a3),
    sunHaloColor: new THREE.Color(0xffd27a),
    sunOpacity: 1.0,
    sunScale: 1.12,
    sunSkyPos: makeSkyPos(64, 62, 38),
    moonOpacity: 0.0,
    moonSkyPos: makeSkyPos(-88, -28, -54),
    starOpacity: 0.0,
  },
  // 18:12 — Golden Evening / Sunset: rich orange-coral horizon, violet-indigo zenith
  {
    hour: 18.2,
    skyColor: new THREE.Color(0xff854d),
    skyTopColor: new THREE.Color(0x3b2d6e),
    skyHorizonColor: new THREE.Color(0xff854d),
    skyBottomColor: new THREE.Color(0x462a42),
    skyGlowColor: new THREE.Color(0xffd080),
    skyGlowIntensity: 1.15,
    hemiSkyColor: new THREE.Color(0xffbfa0),
    hemiGroundColor: new THREE.Color(0x43395a),
    hemiIntensity: 0.8,
    sunColor: new THREE.Color(0xff8b3d),
    sunIntensity: 1.42,
    sunOffset: new THREE.Vector3(95, 32, 42),
    envIntensity: 0.48,
    exposure: 1.04,
    headlightFactor: 0.55,
    sunDiscColor: new THREE.Color(0xff9442),
    sunHaloColor: new THREE.Color(0xffd080),
    sunOpacity: 0.95,
    sunScale: 1.36,
    sunSkyPos: makeSkyPos(95, 26, 42),
    moonOpacity: 0.28,
    moonSkyPos: makeSkyPos(-82, 26, -50),
    starOpacity: 0.25,
  },
  // 19:36 — Dusk / Twilight: deep cobalt-magenta horizon, navy top, rising moon & stars
  {
    hour: 19.6,
    skyColor: new THREE.Color(0x4b3f72),
    skyTopColor: new THREE.Color(0x111a3a),
    skyHorizonColor: new THREE.Color(0x4b3f72),
    skyBottomColor: new THREE.Color(0x1c1c36),
    skyGlowColor: new THREE.Color(0xc88296),
    skyGlowIntensity: 0.58,
    hemiSkyColor: new THREE.Color(0x6c6e9e),
    hemiGroundColor: new THREE.Color(0x242742),
    hemiIntensity: 0.7,
    sunColor: new THREE.Color(0xa592c8),
    sunIntensity: 0.85,
    sunOffset: new THREE.Vector3(10, 62, 4),
    envIntensity: 0.36,
    exposure: 1.1,
    headlightFactor: 0.88,
    sunDiscColor: new THREE.Color(0xff6338),
    sunHaloColor: new THREE.Color(0xff7a4d),
    sunOpacity: 0.22,
    sunScale: 1.05,
    sunSkyPos: makeSkyPos(112, -4, 46),
    moonOpacity: 0.75,
    moonSkyPos: makeSkyPos(-68, 56, -46),
    starOpacity: 0.7,
  },
  // 20:30+ — Night: deep starry indigo, glowing crescent moon, twinkling stars
  {
    hour: 20.5,
    skyColor: new THREE.Color(0x1d315c),
    skyTopColor: new THREE.Color(0x080f24),
    skyHorizonColor: new THREE.Color(0x1d315c),
    skyBottomColor: new THREE.Color(0x0c1426),
    skyGlowColor: new THREE.Color(0x9ec5ff),
    skyGlowIntensity: 0.42,
    hemiSkyColor: new THREE.Color(0x47699e),
    hemiGroundColor: new THREE.Color(0x1a2338),
    hemiIntensity: 0.66,
    sunColor: new THREE.Color(0x8ab8ff),
    sunIntensity: 0.72,
    sunOffset: new THREE.Vector3(-55, 78, -40),
    envIntensity: 0.3,
    exposure: 1.15,
    headlightFactor: 1.0,
    sunDiscColor: new THREE.Color(0xff5a2b),
    sunHaloColor: new THREE.Color(0xff5a2b),
    sunOpacity: 0.0,
    sunScale: 0.75,
    sunSkyPos: makeSkyPos(118, -32, 48),
    moonOpacity: 1.0,
    moonSkyPos: makeSkyPos(-55, 78, -40),
    starOpacity: 1.0,
  },
];

// Mojave Desert / Area 51 Secret Base sky palette:
// Hot pale-azure & sand-haze desert day, vibrant burnt-orange/magenta Nevada sunset,
// and deep starry desert night with a subtle eerie emerald-green alien horizon glow!
const AREA51_ATMOSPHERE_KEYFRAMES: readonly AtmosphereKeyframe[] = [
  // 06:00 — Desert Dawn: dusty rose-ochre sand haze, muted cobalt zenith
  {
    hour: 6.0,
    skyColor: new THREE.Color(0xf6b282),
    skyTopColor: new THREE.Color(0x4e5f94),
    skyHorizonColor: new THREE.Color(0xf6b282),
    skyBottomColor: new THREE.Color(0x9a6446),
    skyGlowColor: new THREE.Color(0xffd49e),
    skyGlowIntensity: 1.0,
    hemiSkyColor: new THREE.Color(0xffd9be),
    hemiGroundColor: new THREE.Color(0x8f5b3e),
    hemiIntensity: 0.8,
    sunColor: new THREE.Color(0xffb57a),
    sunIntensity: 1.22,
    sunOffset: new THREE.Vector3(-86, 30, 36),
    envIntensity: 0.5,
    exposure: 1.05,
    headlightFactor: 0.3,
    sunDiscColor: new THREE.Color(0xffc994),
    sunHaloColor: new THREE.Color(0xffd6a0),
    sunOpacity: 0.94,
    sunScale: 1.28,
    sunSkyPos: makeSkyPos(-92, 22, 36),
    moonOpacity: 0.12,
    moonSkyPos: makeSkyPos(82, 18, -46),
    starOpacity: 0.1,
  },
  // 07:50 — Early Desert Morning: pale azure sky meeting warm sand-haze horizon
  {
    hour: 7.5,
    skyColor: new THREE.Color(0xefd9bc),
    skyTopColor: new THREE.Color(0x4ba6e6),
    skyHorizonColor: new THREE.Color(0xf3dec2),
    skyBottomColor: new THREE.Color(0xc48b5c),
    skyGlowColor: new THREE.Color(0xfff0be),
    skyGlowIntensity: 0.72,
    hemiSkyColor: new THREE.Color(0xf4e8d4),
    hemiGroundColor: new THREE.Color(0xb07447),
    hemiIntensity: 0.88,
    sunColor: new THREE.Color(0xfff0c2),
    sunIntensity: 1.5,
    sunOffset: new THREE.Vector3(-60, 56, 36),
    envIntensity: 0.56,
    exposure: 1.06,
    headlightFactor: 0.0,
    sunDiscColor: new THREE.Color(0xfff5c8),
    sunHaloColor: new THREE.Color(0xffe090),
    sunOpacity: 1.0,
    sunScale: 1.1,
    sunSkyPos: makeSkyPos(-64, 52, 36),
    moonOpacity: 0.0,
    moonSkyPos: makeSkyPos(92, -24, -50),
    starOpacity: 0.0,
  },
  // 12:30 — Blazing Mojave Midday: hot pale-azure zenith & sunlit desert sand-haze
  {
    hour: 12.5,
    skyColor: new THREE.Color(0xedd9bc),
    skyTopColor: new THREE.Color(0x3f9be3),
    skyHorizonColor: new THREE.Color(0xf5e2c6),
    skyBottomColor: new THREE.Color(0xc88d5c),
    skyGlowColor: new THREE.Color(0xfff4c4),
    skyGlowIntensity: 0.64,
    hemiSkyColor: new THREE.Color(0xedf4ff),
    hemiGroundColor: new THREE.Color(0xb87a4a),
    hemiIntensity: 0.94,
    sunColor: new THREE.Color(0xfff5d4),
    sunIntensity: 1.66,
    sunOffset: new THREE.Vector3(8, 88, 34),
    envIntensity: 0.62,
    exposure: 1.07,
    headlightFactor: 0.0,
    sunDiscColor: new THREE.Color(0xfff9d8),
    sunHaloColor: new THREE.Color(0xffe494),
    sunOpacity: 1.0,
    sunScale: 1.04,
    sunSkyPos: makeSkyPos(8, 88, 34),
    moonOpacity: 0.0,
    moonSkyPos: makeSkyPos(20, -68, -55),
    starOpacity: 0.0,
  },
  // 16:30 — Hot Late Afternoon: copper-gold desert light & dusty warm horizon
  {
    hour: 16.5,
    skyColor: new THREE.Color(0xf8c68e),
    skyTopColor: new THREE.Color(0x3975c4),
    skyHorizonColor: new THREE.Color(0xffce94),
    skyBottomColor: new THREE.Color(0xb56d45),
    skyGlowColor: new THREE.Color(0xffd482),
    skyGlowIntensity: 0.88,
    hemiSkyColor: new THREE.Color(0xffe0ba),
    hemiGroundColor: new THREE.Color(0xa6623d),
    hemiIntensity: 0.86,
    sunColor: new THREE.Color(0xffcb82),
    sunIntensity: 1.54,
    sunOffset: new THREE.Vector3(62, 64, 38),
    envIntensity: 0.54,
    exposure: 1.05,
    headlightFactor: 0.08,
    sunDiscColor: new THREE.Color(0xffd48a),
    sunHaloColor: new THREE.Color(0xffbc66),
    sunOpacity: 1.0,
    sunScale: 1.16,
    sunSkyPos: makeSkyPos(64, 62, 38),
    moonOpacity: 0.0,
    moonSkyPos: makeSkyPos(-88, -28, -54),
    starOpacity: 0.0,
  },
  // 18:12 — Vibrant Nevada Desert Sunset: burnt-orange horizon & magenta-plum zenith
  {
    hour: 18.2,
    skyColor: new THREE.Color(0xff6b3d),
    skyTopColor: new THREE.Color(0x4d1d5c),
    skyHorizonColor: new THREE.Color(0xff6a38),
    skyBottomColor: new THREE.Color(0x5c243c),
    skyGlowColor: new THREE.Color(0xff66b5),
    skyGlowIntensity: 1.24,
    hemiSkyColor: new THREE.Color(0xff9e9e),
    hemiGroundColor: new THREE.Color(0x5c3448),
    hemiIntensity: 0.8,
    sunColor: new THREE.Color(0xff7433),
    sunIntensity: 1.46,
    sunOffset: new THREE.Vector3(95, 32, 42),
    envIntensity: 0.48,
    exposure: 1.05,
    headlightFactor: 0.58,
    sunDiscColor: new THREE.Color(0xff7733),
    sunHaloColor: new THREE.Color(0xff68a8),
    sunOpacity: 0.96,
    sunScale: 1.4,
    sunSkyPos: makeSkyPos(95, 26, 42),
    moonOpacity: 0.25,
    moonSkyPos: makeSkyPos(-82, 26, -50),
    starOpacity: 0.28,
  },
  // 19:36 — Desert Twilight: violet-magenta fading into eerie emerald horizon band
  {
    hour: 19.6,
    skyColor: new THREE.Color(0x283e4a),
    skyTopColor: new THREE.Color(0x0c1029),
    skyHorizonColor: new THREE.Color(0x264c4a),
    skyBottomColor: new THREE.Color(0x141d24),
    skyGlowColor: new THREE.Color(0x42e89d),
    skyGlowIntensity: 0.54,
    hemiSkyColor: new THREE.Color(0x587a82),
    hemiGroundColor: new THREE.Color(0x1d2b2b),
    hemiIntensity: 0.68,
    sunColor: new THREE.Color(0x88c9b8),
    sunIntensity: 0.84,
    sunOffset: new THREE.Vector3(10, 62, 4),
    envIntensity: 0.36,
    exposure: 1.1,
    headlightFactor: 0.9,
    sunDiscColor: new THREE.Color(0xff5238),
    sunHaloColor: new THREE.Color(0xd9468f),
    sunOpacity: 0.2,
    sunScale: 1.05,
    sunSkyPos: makeSkyPos(112, -4, 46),
    moonOpacity: 0.78,
    moonSkyPos: makeSkyPos(-68, 56, -46),
    starOpacity: 0.75,
  },
  // 20:30+ — Area 51 Alien Desert Night: deep starry indigo sky with eerie emerald-green horizon glow!
  {
    hour: 20.5,
    skyColor: new THREE.Color(0x112d2a),
    skyTopColor: new THREE.Color(0x040914),
    skyHorizonColor: new THREE.Color(0x154438),
    skyBottomColor: new THREE.Color(0x0a1716),
    skyGlowColor: new THREE.Color(0x38ff8c),
    skyGlowIntensity: 0.52,
    hemiSkyColor: new THREE.Color(0x3b786c),
    hemiGroundColor: new THREE.Color(0x162622),
    hemiIntensity: 0.68,
    sunColor: new THREE.Color(0x8ef5c8),
    sunIntensity: 0.74,
    sunOffset: new THREE.Vector3(-55, 78, -40),
    envIntensity: 0.32,
    exposure: 1.16,
    headlightFactor: 1.0,
    sunDiscColor: new THREE.Color(0xff5a2b),
    sunHaloColor: new THREE.Color(0x38ff8c),
    sunOpacity: 0.0,
    sunScale: 0.75,
    sunSkyPos: makeSkyPos(118, -32, 48),
    moonOpacity: 1.0,
    moonSkyPos: makeSkyPos(-55, 78, -40),
    starOpacity: 1.0,
  },
];

// Alien Planet Xenon-9 Twilight preset:
// Deep cosmic indigo-violet zenith, eerie bioluminescent teal-magenta horizon,
// bright lavender-cyan ambient hemisphere light (always crisp & readable!),
// cool pale-cyan alien sun, dense bright starfield, and subtle turquoise-violet fog.
const ALIEN_PLANET_PRESET: AtmospherePreset = {
  skyColor: new THREE.Color(0x284e66),
  skyTopColor: new THREE.Color(0x1b0b38),
  skyHorizonColor: new THREE.Color(0x2d6b7c),
  skyBottomColor: new THREE.Color(0x161233),
  skyGlowColor: new THREE.Color(0xd966ff),
  skyGlowIntensity: 0.88,
  hemiSkyColor: new THREE.Color(0x9eeeff),
  hemiGroundColor: new THREE.Color(0x382058),
  hemiIntensity: 1.05,
  sunColor: new THREE.Color(0xb8f6ff),
  sunIntensity: 1.35,
  sunOffset: new THREE.Vector3(-48, 72, -38),
  envIntensity: 0.58,
  exposure: 1.08,
  headlightFactor: 0.42,
  sunDiscColor: new THREE.Color(0xd2fbff),
  sunHaloColor: new THREE.Color(0x66e8ff),
  sunOpacity: 0.85,
  sunScale: 0.88,
  sunSkyPos: makeSkyPos(-58, 66, -42),
  moonOpacity: 0.0,
  moonSkyPos: makeSkyPos(80, -35, 50),
  starOpacity: 0.9,
};

function copyAtmospherePreset(src: AtmospherePreset, out: AtmospherePreset): void {
  out.skyColor.copy(src.skyColor);
  out.skyTopColor.copy(src.skyTopColor);
  out.skyHorizonColor.copy(src.skyHorizonColor);
  out.skyBottomColor.copy(src.skyBottomColor);
  out.skyGlowColor.copy(src.skyGlowColor);
  out.skyGlowIntensity = src.skyGlowIntensity;
  out.hemiSkyColor.copy(src.hemiSkyColor);
  out.hemiGroundColor.copy(src.hemiGroundColor);
  out.hemiIntensity = src.hemiIntensity;
  out.sunColor.copy(src.sunColor);
  out.sunIntensity = src.sunIntensity;
  out.sunOffset.copy(src.sunOffset);
  out.envIntensity = src.envIntensity;
  out.exposure = src.exposure;
  out.headlightFactor = src.headlightFactor;
  out.sunDiscColor.copy(src.sunDiscColor);
  out.sunHaloColor.copy(src.sunHaloColor);
  out.sunOpacity = src.sunOpacity;
  out.sunScale = src.sunScale;
  out.sunSkyPos.copy(src.sunSkyPos);
  out.moonOpacity = src.moonOpacity;
  out.moonSkyPos.copy(src.moonSkyPos);
  out.starOpacity = src.starOpacity;
}

function createPresetScratch(): AtmospherePreset {
  const base = ATMOSPHERE_KEYFRAMES[0];
  return {
    skyColor: base.skyColor.clone(),
    skyTopColor: base.skyTopColor.clone(),
    skyHorizonColor: base.skyHorizonColor.clone(),
    skyBottomColor: base.skyBottomColor.clone(),
    skyGlowColor: base.skyGlowColor.clone(),
    skyGlowIntensity: base.skyGlowIntensity,
    hemiSkyColor: base.hemiSkyColor.clone(),
    hemiGroundColor: base.hemiGroundColor.clone(),
    hemiIntensity: base.hemiIntensity,
    sunColor: base.sunColor.clone(),
    sunIntensity: base.sunIntensity,
    sunOffset: base.sunOffset.clone(),
    envIntensity: base.envIntensity,
    exposure: base.exposure,
    headlightFactor: base.headlightFactor,
    sunDiscColor: base.sunDiscColor.clone(),
    sunHaloColor: base.sunHaloColor.clone(),
    sunOpacity: base.sunOpacity,
    sunScale: base.sunScale,
    sunSkyPos: base.sunSkyPos.clone(),
    moonOpacity: base.moonOpacity,
    moonSkyPos: base.moonSkyPos.clone(),
    starOpacity: base.starOpacity,
  };
}

function sampleAtmosphereForHour(
  hour: number,
  out: AtmospherePreset,
  keyframes: readonly AtmosphereKeyframe[] = ATMOSPHERE_KEYFRAMES
): void {
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];

  let a = first;
  let b = first;
  let t = 0;

  if (hour <= first.hour) {
    a = first;
    b = first;
    t = 0;
  } else if (hour >= last.hour) {
    a = last;
    b = last;
    t = 0;
  } else {
    for (let i = 0; i < keyframes.length - 1; i++) {
      const k0 = keyframes[i];
      const k1 = keyframes[i + 1];
      if (hour >= k0.hour && hour <= k1.hour) {
        a = k0;
        b = k1;
        const span = Math.max(1e-4, k1.hour - k0.hour);
        t = (hour - k0.hour) / span;
        break;
      }
    }
  }

  out.skyColor.copy(a.skyColor).lerp(b.skyColor, t);
  out.skyTopColor.copy(a.skyTopColor).lerp(b.skyTopColor, t);
  out.skyHorizonColor.copy(a.skyHorizonColor).lerp(b.skyHorizonColor, t);
  out.skyBottomColor.copy(a.skyBottomColor).lerp(b.skyBottomColor, t);
  out.skyGlowColor.copy(a.skyGlowColor).lerp(b.skyGlowColor, t);
  out.skyGlowIntensity = a.skyGlowIntensity + (b.skyGlowIntensity - a.skyGlowIntensity) * t;

  out.hemiSkyColor.copy(a.hemiSkyColor).lerp(b.hemiSkyColor, t);
  out.hemiGroundColor.copy(a.hemiGroundColor).lerp(b.hemiGroundColor, t);
  out.hemiIntensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * t;

  out.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
  out.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
  out.sunOffset.copy(a.sunOffset).lerp(b.sunOffset, t);

  out.envIntensity = a.envIntensity + (b.envIntensity - a.envIntensity) * t;
  out.exposure = a.exposure + (b.exposure - a.exposure) * t;
  out.headlightFactor = a.headlightFactor + (b.headlightFactor - a.headlightFactor) * t;

  out.sunDiscColor.copy(a.sunDiscColor).lerp(b.sunDiscColor, t);
  out.sunHaloColor.copy(a.sunHaloColor).lerp(b.sunHaloColor, t);
  out.sunOpacity = a.sunOpacity + (b.sunOpacity - a.sunOpacity) * t;
  out.sunScale = a.sunScale + (b.sunScale - a.sunScale) * t;
  out.sunSkyPos.copy(a.sunSkyPos).lerp(b.sunSkyPos, t);
  if (out.sunSkyPos.lengthSq() > 1e-4) {
    out.sunSkyPos.normalize().multiplyScalar(CELESTIAL_RADIUS);
  }

  out.moonOpacity = a.moonOpacity + (b.moonOpacity - a.moonOpacity) * t;
  out.moonSkyPos.copy(a.moonSkyPos).lerp(b.moonSkyPos, t);
  if (out.moonSkyPos.lengthSq() > 1e-4) {
    out.moonSkyPos.normalize().multiplyScalar(CELESTIAL_RADIUS);
  }

  out.starOpacity = a.starOpacity + (b.starOpacity - a.starOpacity) * t;
}

const SKY_DOME_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_DOME_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uBottomColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunHaloColor;
  uniform float uSunGlow;

  varying vec3 vLocalDir;

  void main() {
    vec3 dir = normalize(vLocalDir);
    float y = dir.y;

    // Smooth 3-stop vertical gradient: bottom -> misty horizon band -> zenith sky
    vec3 col;
    if (y >= 0.0) {
      float t = pow(clamp(y, 0.0, 1.0), 0.58);
      col = mix(uHorizonColor, uTopColor, smoothstep(0.0, 1.0, t));
    } else {
      float t = clamp(-y * 3.5, 0.0, 1.0);
      col = mix(uHorizonColor, uBottomColor, smoothstep(0.0, 1.0, t));
    }

    // Soft stylized radial sun / lunar glow halo
    vec3 sunDir = normalize(uSunDir);
    float sunDot = max(dot(dir, sunDir), 0.0);
    float broadGlow = pow(sunDot, 5.0) * 0.42;
    float coreGlow = pow(sunDot, 28.0) * 0.72;
    float aboveHorizon = smoothstep(-0.12, 0.12, y);
    col += uSunHaloColor * (broadGlow + coreGlow) * uSunGlow * aboveHorizon;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createStarSpriteTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.85)');
  grad.addColorStop(0.7, 'rgba(220, 235, 255, 0.25)');
  grad.addColorStop(1.0, 'rgba(200, 220, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function createCrescentMoonGeometry(): THREE.BufferGeometry {
  const outerR = 11.5;
  const innerR = 9.4;
  const cx = 4.4;
  const cy = 2.0;

  const d = Math.hypot(cx, cy);
  const a = (outerR * outerR - innerR * innerR + d * d) / (2 * d);
  const theta = Math.atan2(cy, cx);
  const alpha = Math.acos(Math.max(-1, Math.min(1, a / outerR)));

  const startOuter = theta + alpha;
  const endOuter = theta - alpha + Math.PI * 2;

  const p1x = outerR * Math.cos(startOuter);
  const p1y = outerR * Math.sin(startOuter);
  const p2x = outerR * Math.cos(theta - alpha);
  const p2y = outerR * Math.sin(theta - alpha);

  const beta2 = Math.atan2(p2y - cy, p2x - cx);
  const beta1 = Math.atan2(p1y - cy, p1x - cx);

  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, startOuter, endOuter, false);
  shape.absarc(cx, cy, innerR, beta2, beta1, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 2.2,
    bevelEnabled: false,
    curveSegments: 9,
  });
  geo.translate(0, 0, -1.1);
  return geo;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class AtmosphereController {
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly renderer: THREE.WebGLRenderer;

  private mode: TimeOfDayMode = 'day';
  private isArea51 = false;
  private alienPlanetMode = false;
  private alienPlanetBlend = 0;
  private elapsed = 0;
  private shiftHour = SHIFT_START_HOUR;
  private clockPaused = false;
  private envTexture: THREE.Texture | null = null;
  private environmentEnabled = true;
  private readonly targetState: AtmospherePreset = createPresetScratch();

  // Smoothly interpolated atmosphere state
  private readonly currentSkyColor: THREE.Color;
  private readonly currentSkyTop: THREE.Color;
  private readonly currentSkyHorizon: THREE.Color;
  private readonly currentSkyBottom: THREE.Color;
  private readonly currentSkyGlowColor: THREE.Color;
  private currentSkyGlowIntensity: number;

  private readonly currentHemiSky: THREE.Color;
  private readonly currentHemiGround: THREE.Color;
  private currentHemiIntensity: number;

  private readonly currentSunColor: THREE.Color;
  private currentSunIntensity: number;
  private readonly currentSunOffset: THREE.Vector3;
  private readonly outSunOffset = new THREE.Vector3();

  private currentEnvIntensity: number;
  private currentExposure: number;
  private currentHeadlightFactor: number;

  // Smoothly interpolated celestial state
  private readonly currentSunDiscColor: THREE.Color;
  private readonly currentSunHaloColor: THREE.Color;
  private currentSunOpacity: number;
  private currentSunScale: number;
  private readonly currentSunSkyPos: THREE.Vector3;

  private currentMoonOpacity: number;
  private readonly currentMoonSkyPos: THREE.Vector3;
  private currentStarOpacity: number;

  // Procedural sky props
  private readonly skyGroup: THREE.Group;
  private readonly skyDomeUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunHaloColor: { value: THREE.Color };
    uSunGlow: { value: number };
  };
  private readonly sunGroup: THREE.Group;
  private readonly sunCoreMesh: THREE.Mesh;
  private readonly sunCoreMat: THREE.MeshBasicMaterial;
  private readonly sunInnerHaloMesh: THREE.Mesh;
  private readonly sunInnerHaloMat: THREE.MeshBasicMaterial;
  private readonly sunOuterHaloMat: THREE.MeshBasicMaterial;

  private readonly moonGroup: THREE.Group;
  private readonly moonMat: THREE.MeshBasicMaterial;
  private readonly moonHaloMat: THREE.MeshBasicMaterial;

  // Alien Planet Xenon-9 Giant Ringed Gas Giant + Twin Glowing Moons
  private readonly alienCelestialGroup: THREE.Group;
  private readonly alienRingGroup: THREE.Group;
  private readonly alienTwinMoonsPivot: THREE.Group;
  private readonly alienFadeMats: Array<{ mat: THREE.MeshBasicMaterial; baseOpacity: number }> = [];

  private readonly starPoints: THREE.Points;
  private readonly starMat: THREE.PointsMaterial;
  private readonly starColorsAttr: THREE.BufferAttribute;
  private readonly starBaseColors: Float32Array;
  private readonly starPhases: Float32Array;
  private readonly starSpeeds: Float32Array;

  constructor(
    scene: THREE.Scene,
    hemiLight: THREE.HemisphereLight,
    sunLight: THREE.DirectionalLight,
    renderer: THREE.WebGLRenderer,
    options?: { isArea51?: boolean; neighborhoodId?: NeighborhoodId }
  ) {
    this.scene = scene;
    this.hemiLight = hemiLight;
    this.sunLight = sunLight;
    this.renderer = renderer;
    this.isArea51 = Boolean(options?.isArea51 || options?.neighborhoodId === 'area51');

    sampleAtmosphereForHour(
      this.shiftHour,
      this.targetState,
      this.isArea51 ? AREA51_ATMOSPHERE_KEYFRAMES : ATMOSPHERE_KEYFRAMES
    );
    const initial = this.targetState;
    this.mode = this.getModeForHour(this.shiftHour);
    this.currentSkyColor = initial.skyColor.clone();
    this.currentSkyTop = initial.skyTopColor.clone();
    this.currentSkyHorizon = initial.skyHorizonColor.clone();
    this.currentSkyBottom = initial.skyBottomColor.clone();
    this.currentSkyGlowColor = initial.skyGlowColor.clone();
    this.currentSkyGlowIntensity = initial.skyGlowIntensity;

    this.currentHemiSky = initial.hemiSkyColor.clone();
    this.currentHemiGround = initial.hemiGroundColor.clone();
    this.currentHemiIntensity = initial.hemiIntensity;

    this.currentSunColor = initial.sunColor.clone();
    this.currentSunIntensity = initial.sunIntensity;
    this.currentSunOffset = initial.sunOffset.clone();

    this.currentEnvIntensity = initial.envIntensity;
    this.currentExposure = initial.exposure;
    this.currentHeadlightFactor = initial.headlightFactor;

    this.currentSunDiscColor = initial.sunDiscColor.clone();
    this.currentSunHaloColor = initial.sunHaloColor.clone();
    this.currentSunOpacity = initial.sunOpacity;
    this.currentSunScale = initial.sunScale;
    this.currentSunSkyPos = initial.sunSkyPos.clone();

    this.currentMoonOpacity = initial.moonOpacity;
    this.currentMoonSkyPos = initial.moonSkyPos.clone();
    this.currentStarOpacity = initial.starOpacity;

    // --- Procedural PMREM Environment Map (IBL for glossy windshields, chrome & hubs) ---
    this.initProceduralEnvironment();

    // --- Procedural Celestial Sky Group ---
    this.skyGroup = new THREE.Group();
    this.skyGroup.name = 'AtmosphereSkyGroup';

    // 0. Procedural Gradient Sky Dome with stylized Sun / Lunar Glow Halo
    this.skyDomeUniforms = {
      uTopColor: { value: this.currentSkyTop.clone() },
      uHorizonColor: { value: this.currentSkyHorizon.clone() },
      uBottomColor: { value: this.currentSkyBottom.clone() },
      uSunDir: { value: this.currentSunOffset.clone().normalize() },
      uSunHaloColor: { value: this.currentSkyGlowColor.clone() },
      uSunGlow: { value: this.currentSkyGlowIntensity },
    };
    const skyDomeMat = new THREE.ShaderMaterial({
      vertexShader: SKY_DOME_VERTEX_SHADER,
      fragmentShader: SKY_DOME_FRAGMENT_SHADER,
      uniforms: this.skyDomeUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const skyDomeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(SKY_DOME_RADIUS, 24, 16),
      skyDomeMat
    );
    skyDomeMesh.name = 'AtmosphereSkyDome';
    skyDomeMesh.renderOrder = -10;
    skyDomeMesh.frustumCulled = false;
    this.skyGroup.add(skyDomeMesh);

    // 1. Low-poly glowing Sun disc + layered halos
    this.sunGroup = new THREE.Group();
    this.sunCoreMat = new THREE.MeshBasicMaterial({
      color: this.currentSunDiscColor.clone(),
      transparent: true,
      opacity: this.currentSunOpacity,
      fog: false,
      depthWrite: false,
    });
    this.sunCoreMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(13.5, 1),
      this.sunCoreMat
    );
    this.sunGroup.add(this.sunCoreMesh);

    this.sunInnerHaloMat = new THREE.MeshBasicMaterial({
      color: this.currentSunHaloColor.clone(),
      transparent: true,
      opacity: 0.28 * this.currentSunOpacity,
      fog: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.sunInnerHaloMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(19.5, 1),
      this.sunInnerHaloMat
    );
    this.sunGroup.add(this.sunInnerHaloMesh);

    this.sunOuterHaloMat = new THREE.MeshBasicMaterial({
      color: this.currentSunHaloColor.clone(),
      transparent: true,
      opacity: 0.13 * this.currentSunOpacity,
      fog: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sunOuterHaloMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(27.5, 1),
      this.sunOuterHaloMat
    );
    this.sunGroup.add(sunOuterHaloMesh);
    this.skyGroup.add(this.sunGroup);

    // 2. Low-poly Crescent Moon + cool lunar halo
    this.moonGroup = new THREE.Group();
    this.moonMat = new THREE.MeshBasicMaterial({
      color: 0xeef5ff,
      transparent: true,
      opacity: this.currentMoonOpacity,
      fog: false,
      depthWrite: false,
    });
    const moonMesh = new THREE.Mesh(createCrescentMoonGeometry(), this.moonMat);
    this.moonGroup.add(moonMesh);

    this.moonHaloMat = new THREE.MeshBasicMaterial({
      color: 0x8cb8ff,
      transparent: true,
      opacity: 0.22 * this.currentMoonOpacity,
      fog: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const moonHaloMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(17.5, 1),
      this.moonHaloMat
    );
    this.moonGroup.add(moonHaloMesh);
    this.skyGroup.add(this.moonGroup);

    // 2b. Alien Planet Xenon-9: Giant Ringed Gas Giant + Twin Glowing Moons (hidden on Earth!)
    this.alienCelestialGroup = new THREE.Group();
    this.alienCelestialGroup.name = 'AlienPlanetCelestials';
    this.alienCelestialGroup.visible = false;

    const registerAlienMat = (
      mat: THREE.MeshBasicMaterial,
      baseOpacity: number
    ): THREE.MeshBasicMaterial => {
      mat.opacity = 0;
      this.alienFadeMats.push({ mat, baseOpacity });
      return mat;
    };

    // Giant Ringed Gas Giant looming dramatically in the eastern-northern Xenon-9 sky
    const gasGiantPivot = new THREE.Group();
    gasGiantPivot.position.copy(makeSkyPos(112, 74, -128).multiplyScalar(0.95));

    const planetBodyMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0x6b3fa0,
        transparent: true,
        fog: false,
        depthWrite: false,
      }),
      0.95
    );
    const planetBody = new THREE.Mesh(new THREE.IcosahedronGeometry(34, 2), planetBodyMat);
    gasGiantPivot.add(planetBody);

    // Stylized bioluminescent equatorial atmospheric band around the gas giant
    const bandMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0x45d9e8,
        transparent: true,
        fog: false,
        depthWrite: false,
      }),
      0.52
    );
    const planetBand = new THREE.Mesh(
      new THREE.CylinderGeometry(34.7, 34.7, 9.5, 24, 1, true),
      bandMat
    );
    planetBand.rotation.z = 0.24;
    gasGiantPivot.add(planetBand);

    const upperBandMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0xd85cff,
        transparent: true,
        fog: false,
        depthWrite: false,
      }),
      0.4
    );
    const planetUpperBand = new THREE.Mesh(
      new THREE.CylinderGeometry(31.2, 33.4, 6.2, 24, 1, true),
      upperBandMat
    );
    planetUpperBand.position.y = 12.5;
    planetUpperBand.rotation.z = 0.24;
    gasGiantPivot.add(planetUpperBand);

    // Soft violet-cyan planetary atmosphere halo
    const planetHaloMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0x8a5cff,
        transparent: true,
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      0.24
    );
    const planetHalo = new THREE.Mesh(new THREE.IcosahedronGeometry(41.5, 1), planetHaloMat);
    gasGiantPivot.add(planetHalo);

    // Tilted dual Saturn-style glowing planetary rings
    this.alienRingGroup = new THREE.Group();
    this.alienRingGroup.rotation.set(1.18, 0.28, -0.34);

    const outerRingMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0x7ef3ff,
        transparent: true,
        side: THREE.DoubleSide,
        fog: false,
        depthWrite: false,
      }),
      0.62
    );
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(45, 66, 36), outerRingMat);
    this.alienRingGroup.add(outerRing);

    const innerRingMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0xe68aff,
        transparent: true,
        side: THREE.DoubleSide,
        fog: false,
        depthWrite: false,
      }),
      0.48
    );
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(38.5, 43.2, 36), innerRingMat);
    this.alienRingGroup.add(innerRing);

    gasGiantPivot.add(this.alienRingGroup);
    this.alienCelestialGroup.add(gasGiantPivot);

    // Twin Glowing Moons orbiting high across the opposite arc of Xenon-9's sky
    this.alienTwinMoonsPivot = new THREE.Group();

    // Moon 1: Bright bioluminescent aqua-mint moon
    const moon1Pos = makeSkyPos(35, 108, -148).multiplyScalar(0.96);
    const moon1Group = new THREE.Group();
    moon1Group.position.copy(moon1Pos);
    const moon1CoreMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0xb8fff2,
        transparent: true,
        fog: false,
        depthWrite: false,
      }),
      0.96
    );
    moon1Group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(10.5, 1), moon1CoreMat));
    const moon1HaloMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0x3bf5d0,
        transparent: true,
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      0.32
    );
    moon1Group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(15.5, 1), moon1HaloMat));
    this.alienTwinMoonsPivot.add(moon1Group);

    // Moon 2: Smaller glowing rose-magenta companion moon
    const moon2Pos = makeSkyPos(-118, 92, 62).multiplyScalar(0.96);
    const moon2Group = new THREE.Group();
    moon2Group.position.copy(moon2Pos);
    const moon2CoreMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0xffb8f8,
        transparent: true,
        fog: false,
        depthWrite: false,
      }),
      0.94
    );
    moon2Group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(6.8, 1), moon2CoreMat));
    const moon2HaloMat = registerAlienMat(
      new THREE.MeshBasicMaterial({
        color: 0xd946ef,
        transparent: true,
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      0.3
    );
    moon2Group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(11.0, 1), moon2HaloMat));
    this.alienTwinMoonsPivot.add(moon2Group);

    this.alienCelestialGroup.add(this.alienTwinMoonsPivot);
    this.skyGroup.add(this.alienCelestialGroup);

    // 3. 140 Twinkling Star Points on a 240m sky dome
    const rand = createSeededRandom(202607);
    const starPositions = new Float32Array(STAR_COUNT * 3);
    const starColors = new Float32Array(STAR_COUNT * 3);
    this.starBaseColors = new Float32Array(STAR_COUNT * 3);
    this.starPhases = new Float32Array(STAR_COUNT);
    this.starSpeeds = new Float32Array(STAR_COUNT);

    const starPalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xdbeaff),
      new THREE.Color(0xfff1d0),
      new THREE.Color(0xc7dcff),
      new THREE.Color(0xffe6f2),
    ];

    for (let i = 0; i < STAR_COUNT; i++) {
      // Uniform distribution over upper sky dome cap above horizon (sinElev 0.11..0.995)
      const sinElev = 0.11 + rand() * 0.885;
      const cosElev = Math.sqrt(Math.max(0, 1 - sinElev * sinElev));
      const azimuth = rand() * Math.PI * 2;

      const idx = i * 3;
      starPositions[idx] = cosElev * Math.cos(azimuth) * STAR_DOME_RADIUS;
      starPositions[idx + 1] = sinElev * STAR_DOME_RADIUS;
      starPositions[idx + 2] = cosElev * Math.sin(azimuth) * STAR_DOME_RADIUS;

      const paletteColor = starPalette[Math.floor(rand() * starPalette.length)];
      const brightness = 0.72 + rand() * 0.28;
      this.starBaseColors[idx] = paletteColor.r * brightness;
      this.starBaseColors[idx + 1] = paletteColor.g * brightness;
      this.starBaseColors[idx + 2] = paletteColor.b * brightness;

      starColors[idx] = this.starBaseColors[idx];
      starColors[idx + 1] = this.starBaseColors[idx + 1];
      starColors[idx + 2] = this.starBaseColors[idx + 2];

      this.starPhases[i] = rand() * Math.PI * 2;
      this.starSpeeds[i] = 1.3 + rand() * 2.4;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starColorsAttr = new THREE.BufferAttribute(starColors, 3);
    starGeo.setAttribute('color', this.starColorsAttr);

    const starTexture = createStarSpriteTexture();
    this.starMat = new THREE.PointsMaterial({
      size: starTexture ? 5.6 : 3.2,
      sizeAttenuation: true,
      vertexColors: true,
      map: starTexture ?? undefined,
      transparent: true,
      opacity: this.currentStarOpacity,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });

    this.starPoints = new THREE.Points(starGeo, this.starMat);
    this.starPoints.frustumCulled = false;
    this.skyGroup.add(this.starPoints);

    this.scene.add(this.skyGroup);

    // Apply initial daytime lighting & celestial transforms immediately
    this.applySceneAndLights();
    this.applyCelestialVisuals(0, new THREE.Vector3(0, 0, 0));
  }

  public setNeighborhood(neighborhoodId: NeighborhoodId): void {
    const area51 = neighborhoodId === 'area51';
    this.setArea51(area51);
    if (!area51) {
      this.alienPlanetMode = false;
    }
  }

  public setArea51(enabled: boolean): void {
    this.isArea51 = enabled;
    if (!enabled) {
      this.alienPlanetMode = false;
    }
  }

  public setAlienPlanetMode(active: boolean): void {
    this.alienPlanetMode = active;
  }

  public isAlienPlanetMode(): boolean {
    return this.alienPlanetMode;
  }

  public getMode(): TimeOfDayMode {
    return this.mode;
  }

  public setMode(mode: TimeOfDayMode): void {
    this.mode = mode;
    if (mode === 'day' && this.shiftHour >= SUNSET_MODE_START_HOUR) {
      this.shiftHour = 13.0;
    } else if (
      mode === 'sunset' &&
      (this.shiftHour < SUNSET_MODE_START_HOUR || this.shiftHour >= NIGHT_MODE_START_HOUR)
    ) {
      this.shiftHour = 18.2;
    } else if (mode === 'night' && this.shiftHour < NIGHT_MODE_START_HOUR) {
      this.shiftHour = 20.2;
    }
  }

  public cycleMode(): TimeOfDayMode {
    let nextHour = CYCLE_STOP_HOURS[0];
    for (let i = 0; i < CYCLE_STOP_HOURS.length; i++) {
      if (CYCLE_STOP_HOURS[i] > this.shiftHour + 0.5) {
        nextHour = CYCLE_STOP_HOURS[i];
        break;
      }
    }
    this.shiftHour = nextHour;
    this.mode = this.getModeForHour(this.shiftHour);
    return this.mode;
  }

  public resetShiftClock(startHour = SHIFT_START_HOUR): void {
    this.shiftHour = Math.max(SHIFT_START_HOUR, Math.min(SHIFT_HARD_END_HOUR, startHour));
    this.mode = this.getModeForHour(this.shiftHour);
  }

  public getShiftHour(): number {
    return this.shiftHour;
  }

  public getShiftClockLabel(): string {
    const clamped = Math.max(0, Math.min(23.99, this.shiftHour));
    const totalMinutes = Math.floor(clamped * 60);
    const h24 = Math.floor(totalMinutes / 60) % 24;
    const mins = totalMinutes % 60;
    const period = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const hh = String(h12).padStart(2, '0');
    const mm = String(mins).padStart(2, '0');
    return `${hh}:${mm} ${period}`;
  }

  public isTipClosedForNight(): boolean {
    return this.shiftHour >= TIP_CLOSE_HOUR;
  }

  public isShiftTimeExpired(): boolean {
    return this.shiftHour >= SHIFT_HARD_END_HOUR;
  }

  public getShiftMinutesRemaining(): number {
    return Math.max(0, Math.round((SHIFT_HARD_END_HOUR - this.shiftHour) * 60));
  }

  public setClockPaused(paused: boolean): void {
    this.clockPaused = paused;
  }

  public setEnvironmentEnabled(enabled: boolean): void {
    this.environmentEnabled = enabled;
    if (!enabled) {
      this.scene.environment = null;
      return;
    }
    if (!this.envTexture) {
      this.initProceduralEnvironment();
    }
    this.scene.environment = this.envTexture;
    if (this.envTexture) {
      this.scene.environmentIntensity = this.currentEnvIntensity;
    }
  }

  private getModeForHour(hour: number): TimeOfDayMode {
    if (hour >= NIGHT_MODE_START_HOUR) return 'night';
    if (hour >= SUNSET_MODE_START_HOUR) return 'sunset';
    return 'day';
  }

  public update(
    dt: number,
    truckPos: THREE.Vector3
  ): { headlightFactor: number; sunOffset: THREE.Vector3 } {
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsed += clampedDt;

    if (!this.clockPaused) {
      this.shiftHour = Math.min(
        SHIFT_HARD_END_HOUR,
        this.shiftHour + clampedDt * SHIFT_HOURS_PER_SECOND
      );
      this.mode = this.getModeForHour(this.shiftHour);
    }

    if (this.alienPlanetMode) {
      copyAtmospherePreset(ALIEN_PLANET_PRESET, this.targetState);
    } else {
      sampleAtmosphereForHour(
        this.shiftHour,
        this.targetState,
        this.isArea51 ? AREA51_ATMOSPHERE_KEYFRAMES : ATMOSPHERE_KEYFRAMES
      );
    }
    const target = this.targetState;
    const blend = 1 - Math.exp(-clampedDt * BLEND_RATE);

    const alienTargetBlend = this.alienPlanetMode ? 1 : 0;
    this.alienPlanetBlend +=
      (alienTargetBlend - this.alienPlanetBlend) * (1 - Math.exp(-clampedDt * (BLEND_RATE * 1.35)));
    if (Math.abs(this.alienPlanetBlend - alienTargetBlend) < 0.002) {
      this.alienPlanetBlend = alienTargetBlend;
    }

    // Smoothly blend sky dome gradient, fog, lights, IBL & exposure
    this.currentSkyColor.lerp(target.skyColor, blend);
    this.currentSkyTop.lerp(target.skyTopColor, blend);
    this.currentSkyHorizon.lerp(target.skyHorizonColor, blend);
    this.currentSkyBottom.lerp(target.skyBottomColor, blend);
    this.currentSkyGlowColor.lerp(target.skyGlowColor, blend);
    this.currentSkyGlowIntensity +=
      (target.skyGlowIntensity - this.currentSkyGlowIntensity) * blend;

    this.currentHemiSky.lerp(target.hemiSkyColor, blend);
    this.currentHemiGround.lerp(target.hemiGroundColor, blend);
    this.currentHemiIntensity += (target.hemiIntensity - this.currentHemiIntensity) * blend;

    this.currentSunColor.lerp(target.sunColor, blend);
    this.currentSunIntensity += (target.sunIntensity - this.currentSunIntensity) * blend;
    this.currentSunOffset.lerp(target.sunOffset, blend);

    this.currentEnvIntensity += (target.envIntensity - this.currentEnvIntensity) * blend;
    this.currentExposure += (target.exposure - this.currentExposure) * blend;
    this.currentHeadlightFactor += (target.headlightFactor - this.currentHeadlightFactor) * blend;

    // Smoothly blend celestial props along the sky sphere
    this.currentSunDiscColor.lerp(target.sunDiscColor, blend);
    this.currentSunHaloColor.lerp(target.sunHaloColor, blend);
    this.currentSunOpacity += (target.sunOpacity - this.currentSunOpacity) * blend;
    this.currentSunScale += (target.sunScale - this.currentSunScale) * blend;
    this.currentSunSkyPos.lerp(target.sunSkyPos, blend);
    if (this.currentSunSkyPos.lengthSq() > 1e-4) {
      this.currentSunSkyPos.normalize().multiplyScalar(CELESTIAL_RADIUS);
    }

    this.currentMoonOpacity += (target.moonOpacity - this.currentMoonOpacity) * blend;
    this.currentMoonSkyPos.lerp(target.moonSkyPos, blend);
    if (this.currentMoonSkyPos.lengthSq() > 1e-4) {
      this.currentMoonSkyPos.normalize().multiplyScalar(CELESTIAL_RADIUS);
    }

    this.currentStarOpacity += (target.starOpacity - this.currentStarOpacity) * blend;

    this.applySceneAndLights();
    this.applyCelestialVisuals(clampedDt, truckPos);

    this.outSunOffset.copy(this.currentSunOffset);
    return {
      headlightFactor: this.currentHeadlightFactor,
      sunOffset: this.outSunOffset,
    };
  }

  private initProceduralEnvironment(): void {
    if (typeof this.renderer.getContext !== 'function') {
      return;
    }

    let pmrem: THREE.PMREMGenerator | null = null;
    const tempGeos: THREE.BufferGeometry[] = [];
    const tempMats: THREE.Material[] = [];

    try {
      const gl = this.renderer.getContext();
      if (!gl) {
        return;
      }

      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x9ad8ff);

      // Sky-blue upper hemisphere dome
      const topDomeGeo = new THREE.SphereGeometry(20, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
      const topDomeMat = new THREE.MeshBasicMaterial({
        color: 0x4ca6ff,
        side: THREE.BackSide,
      });
      envScene.add(new THREE.Mesh(topDomeGeo, topDomeMat));
      tempGeos.push(topDomeGeo);
      tempMats.push(topDomeMat);

      // Soft misty horizon band for sleek windshield & chrome reflections
      const horizonBandGeo = new THREE.CylinderGeometry(19.6, 19.6, 5.2, 20, 1, true);
      const horizonBandMat = new THREE.MeshBasicMaterial({
        color: 0xdcf4ff,
        side: THREE.BackSide,
      });
      const horizonBand = new THREE.Mesh(horizonBandGeo, horizonBandMat);
      horizonBand.position.y = 1.2;
      envScene.add(horizonBand);
      tempGeos.push(horizonBandGeo);
      tempMats.push(horizonBandMat);

      // Sunlit golden disc for warm specular glints
      const sunDiscGeo = new THREE.CircleGeometry(4.2, 16);
      const sunDiscMat = new THREE.MeshBasicMaterial({
        color: 0xfff3c4,
        side: THREE.DoubleSide,
      });
      const sunDisc = new THREE.Mesh(sunDiscGeo, sunDiscMat);
      sunDisc.position.set(10, 14, 8);
      sunDisc.lookAt(0, 0, 0);
      envScene.add(sunDisc);
      tempGeos.push(sunDiscGeo);
      tempMats.push(sunDiscMat);

      // Warm grass-green bottom floor hemisphere
      const floorDomeGeo = new THREE.SphereGeometry(
        20,
        16,
        10,
        0,
        Math.PI * 2,
        Math.PI * 0.48,
        Math.PI * 0.52
      );
      const floorDomeMat = new THREE.MeshBasicMaterial({
        color: 0x5c9649,
        side: THREE.BackSide,
      });
      envScene.add(new THREE.Mesh(floorDomeGeo, floorDomeMat));
      tempGeos.push(floorDomeGeo);
      tempMats.push(floorDomeMat);

      pmrem = new THREE.PMREMGenerator(this.renderer);
      const envRT = pmrem.fromScene(envScene, 0.04);
      this.envTexture = envRT.texture;
      if (this.environmentEnabled) {
        this.scene.environment = this.envTexture;
        this.scene.environmentIntensity = this.currentEnvIntensity;
      } else {
        this.scene.environment = null;
      }
    } catch {
      // Safe no-op in headless / non-WebGL test environments
    } finally {
      if (pmrem) {
        pmrem.dispose();
      }
      for (const geo of tempGeos) geo.dispose();
      for (const mat of tempMats) mat.dispose();
    }
  }

  private applySceneAndLights(): void {
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.currentSkyColor);
    } else {
      this.scene.background = this.currentSkyColor.clone();
    }

    if (this.scene.fog instanceof THREE.Fog || this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.currentSkyColor);
    }

    if (this.environmentEnabled) {
      this.scene.environmentIntensity = this.currentEnvIntensity;
    }

    this.hemiLight.color.copy(this.currentHemiSky);
    this.hemiLight.groundColor.copy(this.currentHemiGround);
    this.hemiLight.intensity = this.currentHemiIntensity;

    this.sunLight.color.copy(this.currentSunColor);
    this.sunLight.intensity = this.currentSunIntensity;

    this.renderer.toneMappingExposure = this.currentExposure;
  }

  private applyCelestialVisuals(dt: number, truckPos: THREE.Vector3): void {
    // Anchor sky dome to truck XZ so the horizon stays infinite across the neighborhood
    this.skyGroup.position.set(truckPos.x, 0, truckPos.z);

    // Sync procedural gradient sky dome uniforms
    this.skyDomeUniforms.uTopColor.value.copy(this.currentSkyTop);
    this.skyDomeUniforms.uHorizonColor.value.copy(this.currentSkyHorizon);
    this.skyDomeUniforms.uBottomColor.value.copy(this.currentSkyBottom);
    this.skyDomeUniforms.uSunHaloColor.value.copy(this.currentSkyGlowColor);
    this.skyDomeUniforms.uSunGlow.value = this.currentSkyGlowIntensity;
    if (this.currentSunOffset.lengthSq() > 1e-4) {
      this.skyDomeUniforms.uSunDir.value.copy(this.currentSunOffset).normalize();
    }

    // Sun disc + glowing low-poly halos
    const sunVisible = this.currentSunOpacity > 0.008;
    this.sunGroup.visible = sunVisible;
    if (sunVisible) {
      this.sunGroup.position.copy(this.currentSunSkyPos);
      this.sunGroup.scale.setScalar(this.currentSunScale);
      this.sunCoreMat.color.copy(this.currentSunDiscColor);
      this.sunCoreMat.opacity = this.currentSunOpacity;
      this.sunInnerHaloMat.color.copy(this.currentSunHaloColor);
      this.sunInnerHaloMat.opacity = 0.28 * this.currentSunOpacity;
      this.sunOuterHaloMat.color.copy(this.currentSunHaloColor);
      this.sunOuterHaloMat.opacity = 0.13 * this.currentSunOpacity;

      this.sunCoreMesh.rotation.y += dt * 0.14;
      this.sunInnerHaloMesh.rotation.y -= dt * 0.09;
      this.sunInnerHaloMesh.rotation.z += dt * 0.06;
    }

    // Crescent Moon + soft lunar glow
    const moonVisible = this.currentMoonOpacity > 0.008;
    this.moonGroup.visible = moonVisible;
    if (moonVisible) {
      this.moonGroup.position.copy(this.currentMoonSkyPos);
      this.moonGroup.lookAt(truckPos.x, 0, truckPos.z);
      this.moonMat.opacity = this.currentMoonOpacity;
      this.moonHaloMat.opacity = 0.22 * this.currentMoonOpacity;
    }

    // Alien Planet Xenon-9 Giant Ringed Gas Giant + Twin Glowing Moons
    const alienCelestialsVisible = this.alienPlanetBlend > 0.008;
    this.alienCelestialGroup.visible = alienCelestialsVisible;
    if (alienCelestialsVisible) {
      this.alienRingGroup.rotation.z += dt * 0.025;
      this.alienTwinMoonsPivot.rotation.y += dt * 0.008;
      for (let i = 0; i < this.alienFadeMats.length; i++) {
        const entry = this.alienFadeMats[i];
        entry.mat.opacity = entry.baseOpacity * this.alienPlanetBlend;
      }
    }

    // 140 Twinkling Stars
    const starsVisible = this.currentStarOpacity > 0.008;
    this.starPoints.visible = starsVisible;
    if (starsVisible) {
      // Gentle global twinkle + slow celestial drift
      const globalTwinkle = 0.92 + 0.08 * Math.sin(this.elapsed * 1.35);
      this.starMat.opacity = Math.min(1, this.currentStarOpacity * globalTwinkle);
      this.starPoints.rotation.y += dt * 0.0035;

      // Individual per-star sparkle modulation via vertex colors
      const colors = this.starColorsAttr.array as Float32Array;
      for (let i = 0; i < STAR_COUNT; i++) {
        const twinkle =
          0.62 + 0.38 * Math.sin(this.elapsed * this.starSpeeds[i] + this.starPhases[i]);
        const idx = i * 3;
        colors[idx] = this.starBaseColors[idx] * twinkle;
        colors[idx + 1] = this.starBaseColors[idx + 1] * twinkle;
        colors[idx + 2] = this.starBaseColors[idx + 2] * twinkle;
      }
      this.starColorsAttr.needsUpdate = true;
    }
  }
}
