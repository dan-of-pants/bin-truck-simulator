import * as THREE from 'three';
import type {
  BuildingDoorway,
  InteriorCollider,
  InteriorKind,
  NeighborhoodId,
  OnFootActivityPose,
  SpeechBubbleSource,
  TimeOfDayMode,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export const INTERIOR_FLOOR_Y = -180;
export const ROOM_HALF_W = 7.0;
export const ROOM_HALF_D = 6.0;
export const ROOM_HEIGHT = 4.4;

const FADE_DURATION = 0.22;
const EXIT_DOOR_Z = 3.85;
const EXIT_DOOR_HALF_X = 2.1;
const STATION_INTERACT_RANGE = 2.45;
const PUNCH_HIT_RANGE = 2.6;
const MENACE_COOL_RATE = 9.0;

export interface InteriorBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  ceilingY: number;
  colliders: InteriorCollider[];
}

export interface InteriorActionContext {
  bankCash: number;
  playerHp: number;
  playerMaxHp: number;
  spendCash: (amount: number) => boolean;
  addCash?: (amount: number) => void;
  healPlayer: (amount: number) => number;
  refillStamina: (amount: number) => void;
  adjustMenace: (delta: number) => void;
  clearPoliceAndMenace: () => void;
  showToast: (text: string, variant?: 'cash' | 'menace' | 'info') => void;
  spawnPopup: (text: string, pos: THREE.Vector3, color?: 'gold' | 'red' | 'cyan' | 'green') => void;
  playSound: (
    sfx:
      | 'cash'
      | 'heal'
      | 'bell'
      | 'crash'
      | 'punch'
      | 'gibberish'
      | 'arcade'
      | 'jukebox'
      | 'drink'
      | 'toilet'
      | 'shower'
      | 'cthulhu'
  ) => void;
  triggerCameraShake?: (intensity: number, duration: number) => void;
  addDrunk?: (amount: number) => void;
  setJukeboxPlaying?: (playing: boolean) => void;
  setActivityPose?: (
    pose: OnFootActivityPose,
    anchorPos?: THREE.Vector3,
    anchorYaw?: number,
    label?: string
  ) => void;
  openDepotMenu?: () => void;
  onEscapedJail?: (method: 'keys' | 'vent' | 'wall') => void;
}

type InteriorPhase = 'outside' | 'fading_in_enter' | 'inside' | 'fading_in_exit';
type NpcActivityRole = 'standing' | 'seated' | 'treadmill' | 'lifting' | 'stretching';
type WallSide = 'north' | 'south' | 'west' | 'east';

type FloorTextureStyle =
  | 'wood_planks'
  | 'servo_lino'
  | 'cafe_terrazzo'
  | 'police_slate'
  | 'tavern_boards'
  | 'gym_rubber'
  | 'hotel_marble'
  | 'depot_concrete'
  | 'chalet_timber'
  | 'lab_concrete';

interface WindowCutout {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

interface RoomShellOptions {
  wallColor: number;
  wainscotColor: number;
  trimColor: number;
  ceilingColor: number;
  beamColor: number;
  floorStyle: FloorTextureStyle;
}

interface RegisteredCollider extends InteriorCollider {
  id?: string;
}

interface InteractiveStation {
  id: string;
  localPos: THREE.Vector3;
  prompt: string;
  getPrompt?: () => string;
  condition?: (playerPos: THREE.Vector3) => boolean;
  cooldown: number;
  cooldownTimer: number;
  onInteract: (ctx: InteriorActionContext) => void;
}

interface InteriorProp {
  id: string;
  label: string;
  kind: 'standard' | 'punching_bag';
  group: THREE.Group;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  restOffsetY: number;
  radius: number;
  settled: boolean;
  knocked: boolean;
  colliderHalfW: number;
  colliderHalfD: number;
  swingX: number;
  swingZ: number;
  swingVelX: number;
  swingVelZ: number;
  bagHitCooldown: number;
}

interface InteriorNpcRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  koHaloGroup: THREE.Group;
  hurtMaterials: THREE.MeshStandardMaterial[];
}

interface InteriorNpc {
  id: string;
  name: string;
  rig: InteriorNpcRig;
  localPos: THREE.Vector3;
  vel: THREE.Vector3;
  baseYaw: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: 'idle' | 'panicking' | 'ko';
  activityRole: NpcActivityRole;
  panicTimer: number;
  hitFlashTimer: number;
  waveTimer: number;
  animTime: number;
  greetQuotes: string[];
  panicQuotes: string[];
  koQuotes: string[];
  propAngryQuotes: string[];
  bubble: SpeechBubbleSource | null;
}

interface AnimatedGlowTarget {
  kind:
    | 'fire'
    | 'tv'
    | 'arcade'
    | 'jukebox'
    | 'bell'
    | 'treadmill_belt'
    | 'alien_tank'
    | 'alien_console';
  light?: THREE.PointLight;
  mesh?: THREE.Object3D;
  mat?: THREE.MeshStandardMaterial;
  baseIntensity: number;
  baseY: number;
  pulseBoost: number;
  stripes?: THREE.Object3D[];
  alienLeftArm?: THREE.Object3D;
  alienRightArm?: THREE.Object3D;
  alienLeftEye?: THREE.Object3D;
  alienRightEye?: THREE.Object3D;
  bubbles?: THREE.Object3D[];
  ledMats?: THREE.MeshStandardMaterial[];
}

interface ScenicWindowBinding {
  skyMat: THREE.MeshStandardMaterial;
  skyCanvas: HTMLCanvasElement | null;
  skyTex: THREE.CanvasTexture | null;
  sunMesh: THREE.Mesh;
  sunMat: THREE.MeshStandardMaterial;
  cloudMat: THREE.MeshStandardMaterial;
  horizonY: number;
  forceNeighborhood?: NeighborhoodId;
}

interface SavedPropState {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  settled: boolean;
  knocked?: boolean;
}

interface SavedNpcState {
  x: number;
  z: number;
  yaw: number;
  hp: number;
  state: 'idle' | 'panicking' | 'ko';
}

interface CthulhuTentacleChain {
  basePivot: THREE.Group;
  midPivot: THREE.Group;
  tipPivot: THREE.Group;
  phase: number;
  baseRotX: number;
  baseRotZ: number;
  isBodyTentacle: boolean;
}

interface CthulhuRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  tentacles: CthulhuTentacleChain[];
  eyeMeshes: THREE.Mesh[];
}

interface InteriorParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
}

type InteriorBinKind = 'bin_red' | 'bin_yellow' | 'bin_green';

interface DroppedInteriorBin {
  binId: string;
  kind: InteriorBinKind;
  localPos: THREE.Vector3;
  group: THREE.Group;
}

interface BuildingInteriorState {
  props: Record<string, SavedPropState>;
  npcs: Record<string, SavedNpcState>;
  consumedStations: Record<string, boolean>;
  tvOn?: boolean;
  tvChannel?: number;
  jukeboxPlaying?: boolean;
  jailCellUnlocked?: boolean;
  jailWallCracks?: number;
  jailEscaped?: boolean;
  atmRobbed?: boolean;
  tankShattered?: boolean;
  tankBinTaken?: boolean;
  droppedBin?: { binId: string; kind: InteriorBinKind; x: number; z: number } | null;
}

interface RoomResourceTracker {
  materials: THREE.Material[];
  textures: THREE.Texture[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function isHexLight(hexStr: string): boolean {
  const clean = hexStr.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62;
}

/**
 * Draws a single line of text centered at (cx, cy), shrinking font size
 * automatically via `ctx.measureText` so it NEVER clips outside `maxWidth`.
 */
function drawAutoFitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  maxFontPx: number,
  minFontPx = 12,
  fontWeight = 'bold',
  fontFamily = 'sans-serif'
): void {
  let fontSize = maxFontPx;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  while (fontSize > minFontPx) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    fontSize -= 2;
  }
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.fillText(text, cx, cy, maxWidth);
}

interface SignLineSpec {
  text: string;
  color: string;
  maxFontPx: number;
  weight?: string;
  family?: string;
}

function makeSignTexture(
  width: number,
  height: number,
  opts: {
    bgColor: string;
    borderColor: string;
    lines: SignLineSpec[];
    borderWidth?: number;
    accentBarColor?: string;
  },
  tracker: RoomResourceTracker
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    const bw = opts.borderWidth ?? 10;
    ctx.fillStyle = opts.bgColor;
    ctx.fillRect(0, 0, width, height);

    if (opts.accentBarColor) {
      ctx.fillStyle = opts.accentBarColor;
      ctx.fillRect(bw + 4, bw + 4, width - (bw + 4) * 2, 8);
      ctx.fillRect(bw + 4, height - bw - 12, width - (bw + 4) * 2, 8);
    }

    ctx.strokeStyle = opts.borderColor;
    ctx.lineWidth = bw;
    ctx.strokeRect(bw * 0.5 + 2, bw * 0.5 + 2, width - bw - 4, height - bw - 4);

    const safeMarginX = Math.max(28, bw * 2 + 16);
    const maxTextWidth = width - safeMarginX * 2;
    const activeLines = opts.lines.filter((l) => l.text.trim().length > 0);
    const count = activeLines.length;

    for (let i = 0; i < count; i++) {
      const line = activeLines[i];
      const frac = count === 1 ? 0.5 : (i + 0.72) / (count + 0.44);
      ctx.fillStyle = line.color;
      drawAutoFitText(
        ctx,
        line.text,
        width * 0.5,
        height * frac,
        maxTextWidth,
        line.maxFontPx,
        12,
        line.weight ?? 'bold',
        line.family ?? 'sans-serif'
      );
    }
  } catch {
    return null;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  tracker.textures.push(tex);
  return tex;
}

function createCanvasTexture(
  width: number,
  height: number,
  painter: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  tracker: RoomResourceTracker
): { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    painter(ctx, width, height);
  } catch {
    return null;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  tracker.textures.push(tex);
  return { canvas, tex };
}

const FLOOR_STYLE_META: Record<
  FloorTextureStyle,
  { fallbackColor: number; roughness: number; repeatX: number; repeatY: number }
> = {
  wood_planks: { fallbackColor: 0x9c6b40, roughness: 0.87, repeatX: 3.5, repeatY: 3.0 },
  servo_lino: { fallbackColor: 0x949ba3, roughness: 0.88, repeatX: 3.5, repeatY: 3.0 },
  cafe_terrazzo: { fallbackColor: 0xc69d7e, roughness: 0.87, repeatX: 3.5, repeatY: 3.0 },
  police_slate: { fallbackColor: 0x5f6e80, roughness: 0.88, repeatX: 3.5, repeatY: 3.0 },
  tavern_boards: { fallbackColor: 0x54341e, roughness: 0.88, repeatX: 3.5, repeatY: 3.0 },
  gym_rubber: { fallbackColor: 0x2a2f38, roughness: 0.92, repeatX: 1.0, repeatY: 1.0 },
  hotel_marble: { fallbackColor: 0xb6ab9a, roughness: 0.85, repeatX: 3.5, repeatY: 3.0 },
  depot_concrete: { fallbackColor: 0x6c737b, roughness: 0.91, repeatX: 1.0, repeatY: 1.0 },
  chalet_timber: { fallbackColor: 0x91633a, roughness: 0.87, repeatX: 3.0, repeatY: 2.5 },
  lab_concrete: { fallbackColor: 0x7b8894, roughness: 0.87, repeatX: 3.5, repeatY: 3.0 },
};

const cachedFloorTextures = new Map<FloorTextureStyle, THREE.CanvasTexture>();

function paintTimberPlanks(
  ctx: CanvasRenderingContext2D,
  size: number,
  rows: number,
  palette: readonly string[],
  seamColor: string,
  grainAlpha: number,
  seed: number
): void {
  const rng = mulberry32(seed);
  const rowH = size / rows;
  ctx.fillStyle = seamColor;
  ctx.fillRect(0, 0, size, size);

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const offset = Math.floor(((r * 173 + 64) % size));
    const segments = 2;
    const segW = size / segments;

    for (let s = -1; s <= segments; s++) {
      const x = s * segW + offset - size;
      const drawX = ((x % size) + size) % size;
      const tone = palette[(r * 3 + Math.abs(s) + Math.floor(rng() * palette.length)) % palette.length];
      ctx.fillStyle = tone;
      // Draw seamless wrapping plank span
      if (drawX + segW <= size) {
        ctx.fillRect(drawX, y + 1, segW - 2, rowH - 2);
      } else {
        const firstPart = size - drawX;
        ctx.fillRect(drawX, y + 1, firstPart, rowH - 2);
        ctx.fillRect(0, y + 1, segW - firstPart - 2, rowH - 2);
      }
    }

    // Subtle horizontal wood grain streaks
    for (let g = 0; g < 9; g++) {
      const gy = y + 3 + rng() * (rowH - 6);
      ctx.fillStyle = g % 2 === 0 ? `rgba(38, 22, 10, ${grainAlpha})` : `rgba(255, 236, 208, ${grainAlpha * 0.55})`;
      ctx.fillRect(0, gy, size, 1.5);
    }

    // Crisp horizontal seam between courses (no gap!)
    ctx.fillStyle = seamColor;
    ctx.fillRect(0, y, size, 2);

    // Staggered vertical butt-joint seams
    for (let s = 0; s < segments; s++) {
      const jx = (offset + s * segW) % size;
      ctx.fillRect(jx, y, 2, rowH);
    }
  }
}

function getFloorTexture(style: FloorTextureStyle): THREE.CanvasTexture | null {
  const existing = cachedFloorTextures.get(style);
  if (existing) return existing;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    const rng = mulberry32(style.length * 9137 + 4242);

    if (style === 'wood_planks') {
      paintTimberPlanks(
        ctx,
        size,
        8,
        ['#a67549', '#9b6b41', '#ae7d51', '#91623a', '#a17045'],
        '#57371d',
        0.13,
        101
      );
    } else if (style === 'tavern_boards') {
      paintTimberPlanks(
        ctx,
        size,
        8,
        ['#5c3a22', '#4f301b', '#664026', '#482b18', '#56361f'],
        '#2b180c',
        0.18,
        202
      );
    } else if (style === 'chalet_timber') {
      paintTimberPlanks(
        ctx,
        size,
        6,
        ['#996a3f', '#8d5f36', '#a47346', '#855831', '#94663c'],
        '#4c2e17',
        0.15,
        303
      );
    } else if (style === 'servo_lino') {
      // Clean matte speckled retail lino tiles (4x4 per tile, zero floating squares!)
      const grid = 4;
      const cell = size / grid;
      ctx.fillStyle = '#7b838b';
      ctx.fillRect(0, 0, size, size);
      for (let ix = 0; ix < grid; ix++) {
        for (let iz = 0; iz < grid; iz++) {
          ctx.fillStyle = (ix + iz) % 2 === 0 ? '#99a0a8' : '#8e969e';
          ctx.fillRect(ix * cell + 2, iz * cell + 2, cell - 3, cell - 3);
        }
      }
      // Fine matte terrazzo-style lino micro-flecks
      const fleckCols = ['#747c85', '#afb6be', '#66707a', '#c4cacf', '#838b94'];
      for (let i = 0; i < 650; i++) {
        ctx.fillStyle = fleckCols[i % fleckCols.length];
        const fx = Math.floor(rng() * size);
        const fy = Math.floor(rng() * size);
        const fw = 2 + Math.floor(rng() * 3);
        const fh = 2 + Math.floor(rng() * 2);
        ctx.fillRect(fx, fy, fw, fh);
      }
    } else if (style === 'cafe_terrazzo') {
      // Warm coastal terracotta & cream terrazzo tile grid
      const grid = 4;
      const cell = size / grid;
      ctx.fillStyle = '#8f7763';
      ctx.fillRect(0, 0, size, size);
      for (let ix = 0; ix < grid; ix++) {
        for (let iz = 0; iz < grid; iz++) {
          const isTerracotta = (ix + iz) % 2 === 0;
          ctx.fillStyle = isTerracotta ? '#bc7757' : '#d5c2a6';
          ctx.fillRect(ix * cell + 2, iz * cell + 2, cell - 4, cell - 4);
        }
      }
      // Delicate terrazzo stone chips
      const chipCols = ['#e6dac8', '#a05c3e', '#827164', '#cbb092', '#6e5c50'];
      for (let i = 0; i < 420; i++) {
        ctx.fillStyle = chipCols[i % chipCols.length];
        const cx = rng() * size;
        const cy = rng() * size;
        const r = 1.5 + rng() * 3.0;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (style === 'police_slate') {
      // Institutional muted slate & steel-blue vinyl tiles
      const grid = 4;
      const cell = size / grid;
      ctx.fillStyle = '#475464';
      ctx.fillRect(0, 0, size, size);
      for (let ix = 0; ix < grid; ix++) {
        for (let iz = 0; iz < grid; iz++) {
          ctx.fillStyle = (ix + iz) % 2 === 0 ? '#687788' : '#57687d';
          ctx.fillRect(ix * cell + 2, iz * cell + 2, cell - 3, cell - 3);
        }
      }
      // Subtle vinyl micro-grain
      for (let i = 0; i < 320; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)';
        ctx.fillRect(rng() * size, rng() * size, 8 + rng() * 14, 1.5);
      }
    } else if (style === 'gym_rubber') {
      // Matte dark speckled gym rubber flooring with subtle lane lines
      ctx.fillStyle = '#272c35';
      ctx.fillRect(0, 0, size, size);

      // Subtle rubber interlocking mat grid
      ctx.strokeStyle = '#1f242c';
      ctx.lineWidth = 2;
      for (let k = 0; k <= 8; k++) {
        const p = (k * size) / 8;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
        ctx.stroke();
      }

      // Fine matte EPDM rubber crumb speckles
      const crumbCols = ['#3c4350', '#4f5766', '#1c2028', '#8c7634'];
      for (let i = 0; i < 1200; i++) {
        ctx.fillStyle = crumbCols[i % crumbCols.length];
        ctx.fillRect(rng() * size, rng() * size, 2, 2);
      }

      // Subtle training lane lines (muted gold + dark center training box)
      ctx.fillStyle = '#313844';
      ctx.fillRect(size * 0.42, size * 0.34, size * 0.22, size * 0.26);
      ctx.strokeStyle = '#a88424';
      ctx.lineWidth = 5;
      ctx.strokeRect(size * 0.06, size * 0.08, size * 0.88, size * 0.84);
      // Subtle sprint track lane divider
      ctx.strokeStyle = 'rgba(168, 132, 36, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(size * 0.28, size * 0.08);
      ctx.lineTo(size * 0.28, size * 0.92);
      ctx.stroke();
    } else if (style === 'hotel_marble') {
      // Tasteful warm cream / muted slate checkerboard marble with delicate veining
      const grid = 4;
      const cell = size / grid;
      ctx.fillStyle = '#6f6b64';
      ctx.fillRect(0, 0, size, size);
      for (let ix = 0; ix < grid; ix++) {
        for (let iz = 0; iz < grid; iz++) {
          const isCream = (ix + iz) % 2 === 0;
          ctx.fillStyle = isCream ? '#cfc4b1' : '#7b7f87';
          const x0 = ix * cell + 1;
          const y0 = iz * cell + 1;
          ctx.fillRect(x0, y0, cell - 2, cell - 2);

          // Soft organic marble veins clipped inside each tile
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, y0, cell - 2, cell - 2);
          ctx.clip();
          ctx.strokeStyle = isCream ? 'rgba(128, 114, 96, 0.22)' : 'rgba(220, 214, 202, 0.16)';
          ctx.lineWidth = 1.5;
          for (let v = 0; v < 3; v++) {
            const sy = y0 + rng() * cell;
            ctx.beginPath();
            ctx.moveTo(x0, sy);
            ctx.bezierCurveTo(
              x0 + cell * 0.35,
              sy + (rng() - 0.5) * 32,
              x0 + cell * 0.68,
              sy + (rng() - 0.5) * 32,
              x0 + cell,
              sy + (rng() - 0.5) * 24
            );
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    } else if (style === 'lab_concrete') {
      // Sterile metallic concrete lab floor panels with crisp seams & corner bolts (zero bloom!)
      const grid = 4;
      const cell = size / grid;
      ctx.fillStyle = '#586470';
      ctx.fillRect(0, 0, size, size);
      for (let ix = 0; ix < grid; ix++) {
        for (let iz = 0; iz < grid; iz++) {
          ctx.fillStyle = (ix + iz) % 2 === 0 ? '#7e8b96' : '#74818c';
          ctx.fillRect(ix * cell + 2, iz * cell + 2, cell - 4, cell - 4);
          // Subtle corner panel rivets
          ctx.fillStyle = '#4e5964';
          const rx0 = ix * cell + 10;
          const rx1 = (ix + 1) * cell - 13;
          const ry0 = iz * cell + 10;
          const ry1 = (iz + 1) * cell - 13;
          ctx.fillRect(rx0, ry0, 3, 3);
          ctx.fillRect(rx1, ry0, 3, 3);
          ctx.fillRect(rx0, ry1, 3, 3);
          ctx.fillRect(rx1, ry1, 3, 3);
        }
      }
      // Subtle sterile brushed concrete micro-grain
      for (let i = 0; i < 480; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(230,245,240,0.045)' : 'rgba(20,30,38,0.06)';
        ctx.fillRect(rng() * size, rng() * size, 10 + rng() * 18, 1.5);
      }
    } else {
      // depot_concrete: brushed workshop concrete with expansion joints & yellow safety border
      ctx.fillStyle = '#6c737b';
      ctx.fillRect(0, 0, size, size);

      // Subtle brushed concrete variation
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(25,30,36,0.065)';
        ctx.fillRect(rng() * size, rng() * size, 12 + rng() * 28, 2);
      }

      // Expansion joint grid lines
      ctx.strokeStyle = '#525860';
      ctx.lineWidth = 3;
      for (let k = 1; k < 4; k++) {
        const p = (k * size) / 4;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
        ctx.stroke();
      }

      // Muted yellow safety perimeter border inset around workshop bay
      const inset = 30;
      ctx.strokeStyle = '#c49a22';
      ctx.lineWidth = 9;
      ctx.strokeRect(inset, inset, size - inset * 2, size - inset * 2);
      ctx.strokeStyle = '#3c424a';
      ctx.lineWidth = 2;
      ctx.strokeRect(inset - 5, inset - 5, size - (inset - 5) * 2, size - (inset - 5) * 2);
    }
  } catch {
    return null;
  }

  const meta = FLOOR_STYLE_META[style];
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(meta.repeatX, meta.repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedFloorTextures.set(style, tex);
  return tex;
}

function paintShadowBoxSkyCanvas(
  canvas: HTMLCanvasElement,
  tod: TimeOfDayMode,
  neighborhoodId: NeighborhoodId = 'sunnyvale'
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  if (neighborhoodId === 'area51') {
    if (tod === 'day') {
      // Baked Nevada desert cyan-to-ochre gradient
      skyGrad.addColorStop(0, '#2d82bd');
      skyGrad.addColorStop(0.52, '#7ec2d1');
      skyGrad.addColorStop(0.84, '#e3c083');
      skyGrad.addColorStop(1, '#d49e5c');
    } else if (tod === 'sunset') {
      // Vibrant magenta-orange Mojave sunset
      skyGrad.addColorStop(0, '#3a145c');
      skyGrad.addColorStop(0.38, '#b8326a');
      skyGrad.addColorStop(0.72, '#ea6c2f');
      skyGrad.addColorStop(1, '#f7bf59');
    } else {
      // Deep starry desert night with eerie green horizon glow
      skyGrad.addColorStop(0, '#040814');
      skyGrad.addColorStop(0.56, '#0b192c');
      skyGrad.addColorStop(0.84, '#113d30');
      skyGrad.addColorStop(1, '#1e7348');
    }
  } else if (tod === 'day') {
    skyGrad.addColorStop(0, '#4a8fd4');
    skyGrad.addColorStop(0.55, '#8ec6eb');
    skyGrad.addColorStop(1, '#d2ecfa');
  } else if (tod === 'sunset') {
    skyGrad.addColorStop(0, '#3e2f63');
    skyGrad.addColorStop(0.48, '#c8663d');
    skyGrad.addColorStop(1, '#f0be6a');
  } else {
    skyGrad.addColorStop(0, '#0a1226');
    skyGrad.addColorStop(0.6, '#142544');
    skyGrad.addColorStop(1, '#1e395f');
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  if (tod === 'night') {
    // Crisp pinpoint stars across upper open night sky
    ctx.fillStyle = neighborhoodId === 'area51' ? 'rgba(220, 252, 231, 0.95)' : 'rgba(241, 245, 249, 0.92)';
    const stars: readonly [number, number, number][] = [
      [0.08, 0.12, 2],
      [0.16, 0.24, 2],
      [0.24, 0.09, 3],
      [0.33, 0.21, 2],
      [0.41, 0.14, 2],
      [0.49, 0.28, 2],
      [0.57, 0.11, 3],
      [0.65, 0.25, 2],
      [0.74, 0.16, 3],
      [0.83, 0.29, 2],
      [0.91, 0.14, 2],
      [0.12, 0.38, 2],
      [0.28, 0.35, 2],
      [0.45, 0.4, 2],
      [0.62, 0.37, 2],
      [0.79, 0.41, 2],
      [0.93, 0.33, 2],
    ];
    for (const [sx, sy, sz] of stars) {
      ctx.fillRect(w * sx, h * sy, sz, sz);
    }
    if (neighborhoodId === 'area51') {
      // Subtle eerie green alien horizon haze strip
      const haze = ctx.createLinearGradient(0, h * 0.56, 0, h * 0.82);
      haze.addColorStop(0, 'rgba(34, 197, 94, 0)');
      haze.addColorStop(1, 'rgba(52, 211, 153, 0.34)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, h * 0.56, w, h * 0.26);
    }
  } else if (tod === 'sunset') {
    // Soft warm horizon glow band behind the 3D exterior silhouettes
    const glow = ctx.createLinearGradient(0, h * 0.44, 0, h * 0.72);
    glow.addColorStop(0, 'rgba(253, 186, 116, 0)');
    glow.addColorStop(0.65, 'rgba(253, 186, 116, 0.24)');
    glow.addColorStop(1, 'rgba(254, 215, 170, 0.12)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, h * 0.44, w, h * 0.28);
  }
}

function paintTvChannelCanvas(canvas: HTMLCanvasElement, channel: number, isOn: boolean): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  if (!isOn || channel === 0) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#475569';
    drawAutoFitText(ctx, 'TV OFF — [E] TURN ON', w / 2, h / 2, w - 36, 18, 11);
    return;
  }

  if (channel === 1) {
    // FOOTY LIVE
    ctx.fillStyle = '#166534';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2 + 8, w * 0.4, h * 0.34, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(8, 8, w - 16, 28);
    ctx.fillStyle = '#111827';
    drawAutoFitText(ctx, 'FOOTY LIVE • BINTOWN 84 - 72', w / 2, 22, w - 24, 15, 10);
  } else if (channel === 2) {
    // BIN NEWS 7
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, w, 34);
    ctx.fillStyle = '#ffffff';
    drawAutoFitText(ctx, 'BIN NEWS 7 • BREAKING', w / 2, 17, w - 20, 18, 11);
    ctx.fillStyle = '#f8fafc';
    drawAutoFitText(ctx, 'ROGUE BIN TRUCK ON LOOSE!', w / 2, h * 0.52, w - 24, 17, 11);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, h - 28, w, 28);
    ctx.fillStyle = '#111827';
    drawAutoFitText(ctx, 'LOCALS TOLD TO LOCK WHEELIE BINS', w / 2, h - 14, w - 18, 13, 10);
  } else if (channel === 3) {
    // COOKING SHOW
    ctx.fillStyle = '#7c2d12';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#b45309';
    drawAutoFitText(ctx, "BAZZA'S COOKING SHOW", w / 2, 46, w - 40, 20, 11);
    ctx.fillStyle = '#292524';
    drawAutoFitText(ctx, 'TODAY: 3-MIN SERVO PIE BAKE', w / 2, 92, w - 40, 16, 10);
    ctx.fillStyle = '#15803d';
    drawAutoFitText(ctx, 'STEP 1: ADD MORE TOMATO SAUCE', w / 2, 124, w - 40, 13, 10);
  } else {
    // WEATHER 24/7
    ctx.fillStyle = '#0c4a6e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 0, w, 32);
    ctx.fillStyle = '#0f172a';
    drawAutoFitText(ctx, 'SUBURB WEATHER 24/7', w / 2, 16, w - 20, 17, 11);
    ctx.fillStyle = '#fde047';
    drawAutoFitText(ctx, '28°C • CHANCE OF FLYING BINS', w / 2, h * 0.56, w - 24, 16, 10);
    ctx.fillStyle = '#bae6fd';
    drawAutoFitText(ctx, 'TIP CLOSES AT 9:00 PM SHARP', w / 2, h * 0.8, w - 24, 14, 10);
  }
}

function paintCrackedWallCanvas(canvas: HTMLCanvasElement, cracks: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#737c86';
  ctx.fillRect(0, 0, w, h);

  // Subtle cinderblock mortar lines
  ctx.strokeStyle = '#5c646d';
  ctx.lineWidth = 3;
  for (let row = 0; row < 6; row++) {
    const y = row * (h / 6);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    const offset = row % 2 === 0 ? 0 : 42;
    for (let x = offset; x < w; x += 84) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + h / 6);
      ctx.stroke();
    }
  }

  // Draw deepening crack spiderweb based on cracks (0, 1, 2, 3)
  const drawCrackLine = (pts: [number, number][], widthPx: number, col: string) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = widthPx;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  };

  // Base visible hairline crack so player spots the weak wall immediately
  drawCrackLine(
    [
      [w * 0.5, h * 0.2],
      [w * 0.44, h * 0.42],
      [w * 0.54, h * 0.6],
      [w * 0.46, h * 0.82],
    ],
    4 + cracks * 3,
    '#1e293b'
  );

  if (cracks >= 1) {
    drawCrackLine(
      [
        [w * 0.44, h * 0.42],
        [w * 0.24, h * 0.34],
        [w * 0.14, h * 0.48],
      ],
      6,
      '#0f172a'
    );
    drawCrackLine(
      [
        [w * 0.54, h * 0.6],
        [w * 0.78, h * 0.52],
        [w * 0.88, h * 0.66],
      ],
      6,
      '#0f172a'
    );
  }
  if (cracks >= 2) {
    ctx.fillStyle = '#090d16';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, 34, 0, Math.PI * 2);
    ctx.fill();
    drawCrackLine(
      [
        [w * 0.5, h * 0.5],
        [w * 0.2, h * 0.78],
      ],
      8,
      '#090d16'
    );
    drawCrackLine(
      [
        [w * 0.5, h * 0.5],
        [w * 0.82, h * 0.2],
      ],
      8,
      '#090d16'
    );
  }

  // Subtle chalk label
  ctx.fillStyle = '#fef3c7';
  drawAutoFitText(
    ctx,
    cracks >= 2 ? '1 MORE HIT TO BREAK!' : `WEAK BRICK (${cracks}/3)`,
    w / 2,
    h - 22,
    w - 24,
    18,
    12
  );
}

function paintAtmScreenCanvas(canvas: HTMLCanvasElement, robbed: boolean): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  if (!robbed) {
    ctx.fillStyle = '#042614';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    ctx.fillStyle = '#14532d';
    ctx.fillRect(10, 10, w - 20, 42);
    ctx.fillStyle = '#bbf7d0';
    drawAutoFitText(ctx, 'CASH FAST', w * 0.5, 31, w - 30, 26, 14, 'bold', 'monospace');

    ctx.fillStyle = '#4ade80';
    drawAutoFitText(ctx, '$ ATM', w * 0.5, h * 0.54, w - 30, 52, 20, 'bold', 'monospace');

    ctx.fillStyle = '#86efac';
    drawAutoFitText(ctx, '24/7 QUICK CASH', w * 0.5, h - 26, w - 30, 18, 12, 'bold', 'monospace');
    return;
  }

  // Cracked / Out-of-Order ATM Screen
  ctx.fillStyle = '#121318';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#991b1b';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  // Subtle glitch scanlines
  ctx.fillStyle = 'rgba(239, 68, 68, 0.12)';
  for (let y = 14; y < h - 14; y += 16) {
    ctx.fillRect(10, y, w - 20, 5);
  }

  // Impact center & spiderweb glass cracks
  const cx = w * 0.44;
  const cy = h * 0.48;
  const crackRays: readonly [number, number][] = [
    [16, 18],
    [w * 0.36, 12],
    [w - 22, 28],
    [w - 14, h * 0.58],
    [w * 0.72, h - 14],
    [w * 0.28, h - 16],
    [14, h * 0.72],
  ];
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2.5;
  for (const [tx, ty] of crackRays) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo((cx + tx) * 0.5 + 8, (cy + ty) * 0.5 - 6);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }
  ctx.fillStyle = '#09090b';
  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ef4444';
  drawAutoFitText(ctx, 'OUT OF ORDER', w * 0.5, h * 0.36, w - 30, 28, 14, 'bold', 'monospace');
  ctx.fillStyle = '#fca5a5';
  drawAutoFitText(ctx, 'BUSTED & EMPTY!', w * 0.5, h * 0.74, w - 30, 20, 12, 'bold', 'monospace');
}

function createFlatMat(
  tracker: RoomResourceTracker,
  color: number,
  roughness = 0.86,
  metalness = 0.04,
  emissive = 0x000000,
  emissiveIntensity = 0
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    flatShading: true,
  });
  tracker.materials.push(mat);
  return mat;
}

function createSignMat(
  tracker: RoomResourceTracker,
  tex: THREE.CanvasTexture | null,
  fallbackColor: number,
  emissiveHex = 0x000000,
  emissiveIntensity = 0
): THREE.MeshStandardMaterial {
  // Clamp large-surface emissive cleanly so bloom never blows out signs
  const clampedEmissive = Math.min(emissiveIntensity, 0.28);
  const params: THREE.MeshStandardMaterialParameters = {
    color: tex ? 0xffffff : fallbackColor,
    roughness: 0.72,
    metalness: 0.03,
    emissive: emissiveHex,
    emissiveIntensity: clampedEmissive,
  };
  if (tex) {
    params.map = tex;
    if (clampedEmissive > 0) {
      params.emissiveMap = tex;
    }
  }
  const mat = new THREE.MeshStandardMaterial(params);
  tracker.materials.push(mat);
  return mat;
}

interface NpcStyleOptions {
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hairColor: number;
  apronColor?: number;
  hatStyle?: 'none' | 'cap' | 'beanie' | 'police_cap' | 'headband' | 'bowtie' | 'hivis' | 'hazmat';
  hatColor?: number;
  holdDumbbells?: boolean;
  hasBeltKeys?: boolean;
  sunglasses?: boolean;
  tieColor?: number;
}

function buildNpcRig(style: NpcStyleOptions, tracker: RoomResourceTracker): InteriorNpcRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const hurtMaterials: THREE.MeshStandardMaterial[] = [];
  const makeTracked = (c: number, r = 0.84, m = 0.04): THREE.MeshStandardMaterial => {
    const mat = createFlatMat(tracker, c, r, m);
    hurtMaterials.push(mat);
    return mat;
  };

  const skinMat = makeTracked(style.skinColor, 0.82);
  const shirtMat = makeTracked(style.shirtColor, 0.86);
  const pantsMat = makeTracked(style.pantsColor, 0.88);
  const shoeMat = makeTracked(0x26292e, 0.88);
  const hairMat = makeTracked(style.hairColor, 0.9);
  const eyeMat = createFlatMat(tracker, 0x15171a, 0.45);

  // Legs
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.13, 0.72, 0);
  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.13, 0.72, 0);

  const legGeo = new THREE.BoxGeometry(0.18, 0.62, 0.18);
  const shoeGeo = new THREE.BoxGeometry(0.2, 0.14, 0.28);

  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.y = -0.31;
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(0, -0.65, 0.04);
  leftLegPivot.add(leftLeg, leftShoe);

  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.y = -0.31;
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0, -0.65, 0.04);
  rightLegPivot.add(rightLeg, rightShoe);

  bodyPivot.add(leftLegPivot, rightLegPivot);

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.62, 0.28), shirtMat);
  torso.position.y = 1.03;
  bodyPivot.add(torso);

  if (style.apronColor !== undefined) {
    const apronMat = makeTracked(style.apronColor, 0.85);
    const apron = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.06), apronMat);
    apron.position.set(0, 0.92, 0.14);
    bodyPivot.add(apron);
  }

  if (style.hatStyle === 'hivis') {
    const stripeMat = createFlatMat(tracker, 0xe2e8f0, 0.55, 0.15);
    const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.07, 0.3), stripeMat);
    s1.position.set(0, 0.96, 0);
    const s2 = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.07, 0.3), stripeMat);
    s2.position.set(0, 1.14, 0);
    bodyPivot.add(s1, s2);
  }

  if (style.hasBeltKeys) {
    const keyMat = createFlatMat(tracker, 0xfacc15, 0.35, 0.75, 0xf59e0b, 0.22);
    const keyRing = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.08), keyMat);
    keyRing.position.set(0.28, 0.78, 0.12);
    bodyPivot.add(keyRing);
  }

  if (style.hatStyle === 'bowtie') {
    const tieMat = createFlatMat(tracker, style.hatColor ?? 0xb91c1c, 0.55);
    const bow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.05), tieMat);
    bow.position.set(0, 1.3, 0.15);
    bodyPivot.add(bow);
  }

  if (style.tieColor !== undefined) {
    const whiteShirtMat = createFlatMat(tracker, 0xf1f5f9, 0.78);
    const tieMat = createFlatMat(tracker, style.tieColor, 0.55);
    const placket = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.34, 0.03), whiteShirtMat);
    placket.position.set(0, 1.15, 0.138);
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.32, 0.04), tieMat);
    tie.position.set(0, 1.13, 0.148);
    bodyPivot.add(placket, tie);
  }

  if (style.hatStyle === 'hazmat') {
    // Yellow hazmat air-filter pack on back
    const packMat = createFlatMat(tracker, 0x334155, 0.65, 0.25);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.16), packMat);
    pack.position.set(0, 1.08, -0.2);
    bodyPivot.add(pack);
  }

  // Arms
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.33, 1.28, 0);
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.33, 1.28, 0);

  const armGeo = new THREE.BoxGeometry(0.15, 0.52, 0.15);
  const handGeo = new THREE.BoxGeometry(0.13, 0.13, 0.13);

  const lArm = new THREE.Mesh(armGeo, shirtMat);
  lArm.position.y = -0.24;
  const lHand = new THREE.Mesh(handGeo, skinMat);
  lHand.position.y = -0.52;
  leftArmPivot.add(lArm, lHand);

  const rArm = new THREE.Mesh(armGeo, shirtMat);
  rArm.position.y = -0.24;
  const rHand = new THREE.Mesh(handGeo, skinMat);
  rHand.position.y = -0.52;
  rightArmPivot.add(rArm, rHand);

  if (style.holdDumbbells) {
    const ironMat = createFlatMat(tracker, 0x1e293b, 0.5, 0.65);
    for (const pivot of [leftArmPivot, rightArmPivot]) {
      const db = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.11), ironMat);
      db.position.set(0, -0.54, 0.08);
      pivot.add(db);
    }
  }

  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.54, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.34), skinMat);
  headGroup.add(head);

  const eyeGeo = new THREE.BoxGeometry(0.055, 0.06, 0.04);
  const lEye = new THREE.Mesh(eyeGeo, eyeMat);
  lEye.position.set(-0.08, 0.03, 0.17);
  const rEye = new THREE.Mesh(eyeGeo, eyeMat);
  rEye.position.set(0.08, 0.03, 0.17);
  headGroup.add(lEye, rEye);

  if (style.sunglasses) {
    const shadeMat = createFlatMat(tracker, 0x090b10, 0.18, 0.65);
    const lLens = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.072, 0.045), shadeMat);
    lLens.position.set(-0.085, 0.035, 0.175);
    const rLens = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.072, 0.045), shadeMat);
    rLens.position.set(0.085, 0.035, 0.175);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.024, 0.04), shadeMat);
    bridge.position.set(0, 0.045, 0.175);
    headGroup.add(lLens, rLens, bridge);
  }

  const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.36), hairMat);
  hairTop.position.set(0, 0.16, -0.01);
  headGroup.add(hairTop);

  const hatCol = style.hatColor ?? 0x2563eb;
  if (style.hatStyle === 'cap' || style.hatStyle === 'hivis') {
    const capMat = makeTracked(hatCol, 0.78);
    const dome = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.12, 0.38), capMat);
    dome.position.set(0, 0.2, 0);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.22), capMat);
    brim.position.set(0, 0.14, 0.22);
    headGroup.add(dome, brim);
  } else if (style.hatStyle === 'beanie') {
    const beanieMat = makeTracked(hatCol, 0.9);
    const dome = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.38), beanieMat);
    dome.position.set(0, 0.21, 0);
    const pom = new THREE.Mesh(new THREE.DodecahedronGeometry(0.08, 0), createFlatMat(tracker, 0xe2e8f0, 0.9));
    pom.position.set(0, 0.34, 0);
    headGroup.add(dome, pom);
  } else if (style.hatStyle === 'police_cap') {
    const navyMat = makeTracked(0x172554, 0.7);
    const badgeMat = createFlatMat(tracker, 0xfacc15, 0.35, 0.7, 0xf59e0b, 0.18);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.4), navyMat);
    crown.position.set(0, 0.22, 0);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, 0.22), createFlatMat(tracker, 0x0f172a, 0.35));
    visor.position.set(0, 0.15, 0.22);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), badgeMat);
    badge.position.set(0, 0.21, 0.2);
    headGroup.add(crown, visor, badge);
  } else if (style.hatStyle === 'headband') {
    const bandMat = createFlatMat(tracker, hatCol, 0.8);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.08, 0.37), bandMat);
    band.position.set(0, 0.1, 0);
    headGroup.add(band);
  } else if (style.hatStyle === 'hazmat') {
    const hoodMat = makeTracked(hatCol, 0.72);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.42), hoodMat);
    hood.position.set(0, 0.02, -0.02);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.2, 0.06),
      createFlatMat(tracker, 0x93c5fd, 0.22, 0.35, 0x38bdf8, 0.14)
    );
    visor.position.set(0, 0.04, 0.18);
    headGroup.add(hood, visor);
  }

  // Spinning KO Stars Halo
  const koHaloGroup = new THREE.Group();
  koHaloGroup.position.set(0, 0.34, 0);
  koHaloGroup.visible = false;
  const starMat = createFlatMat(tracker, 0xfde047, 0.35, 0.1, 0xfacc15, 0.55);
  const starGeo = new THREE.OctahedronGeometry(0.075, 0);
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI * 2) / 4;
    const star = new THREE.Mesh(starGeo, starMat);
    star.position.set(Math.cos(angle) * 0.28, 0, Math.sin(angle) * 0.28);
    koHaloGroup.add(star);
  }
  headGroup.add(koHaloGroup);
  bodyPivot.add(headGroup);

  return {
    root,
    bodyPivot,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    koHaloGroup,
    hurtMaterials,
  };
}

export class InteriorManager {
  private readonly scene: THREE.Scene;
  private readonly roomRoot = new THREE.Group();

  private neighborhoodId: NeighborhoodId;
  private timeOfDay: TimeOfDayMode = 'day';

  private phase: InteriorPhase = 'outside';
  private fadeAlpha = 0;
  private currentDoorway: BuildingDoorway | null = null;
  private pendingEnterDoorway: BuildingDoorway | null = null;

  private stations: InteractiveStation[] = [];
  private props: InteriorProp[] = [];
  private npcs: InteriorNpc[] = [];
  private animatedGlows: AnimatedGlowTarget[] = [];
  private scenicWindows: ScenicWindowBinding[] = [];
  private colliders: RegisteredCollider[] = [];
  private publicColliders: InteriorCollider[] = [];
  private resources: RoomResourceTracker = { materials: [], textures: [] };
  private currentShellOpts: RoomShellOptions | null = null;
  private wallWindowCutouts: Record<WallSide, WindowCutout[]> = {
    north: [],
    south: [],
    west: [],
    east: [],
  };

  /** Per-building shift persistence keyed by doorway.id */
  private shiftStates = new Map<string, BuildingInteriorState>();
  private currentConsumedStations: Record<string, boolean> = {};

  // House TV state
  private houseTvOn = true;
  private houseTvChannel = 1;
  private houseTvCanvas: HTMLCanvasElement | null = null;
  private houseTvTex: THREE.CanvasTexture | null = null;
  private houseTvLight: THREE.PointLight | null = null;
  private houseTvMat: THREE.MeshStandardMaterial | null = null;

  // Tavern Jukebox state
  private activeJukeboxPlaying = false;
  private jukeboxPos: THREE.Vector3 | null = null;
  private jukeboxToggleFn: ((ctx: InteriorActionContext, viaPunch: boolean) => void) | null = null;
  private jukeboxCallback: ((playing: boolean) => void) | null = null;

  // Police Holding Cell state
  private jailedInside = false;
  private jailCellUnlocked = false;
  private jailWallCracks = 0;
  private jailEscaped = false;
  private jailDoorPivot: THREE.Group | null = null;
  private jailCrackedWallPos: THREE.Vector3 | null = null;
  private jailCrackedWallCanvas: HTMLCanvasElement | null = null;
  private jailCrackedWallTex: THREE.CanvasTexture | null = null;
  private jailHitWallFn: ((ctx: InteriorActionContext) => void) | null = null;
  private lastTeleportCallback: ((pos: THREE.Vector3, yaw: number) => void) | null = null;

  // Servo ATM state
  private servoAtmRobbed = false;
  private servoAtmPos: THREE.Vector3 | null = null;
  private readonly servoAtmBasePos = new THREE.Vector3();
  private servoAtmGroup: THREE.Group | null = null;
  private servoAtmCanvas: HTMLCanvasElement | null = null;
  private servoAtmTex: THREE.CanvasTexture | null = null;
  private servoAtmScreenMat: THREE.MeshStandardMaterial | null = null;
  private servoAtmCardLedMat: THREE.MeshStandardMaterial | null = null;
  private servoAtmSparkGroup: THREE.Group | null = null;
  private servoAtmSparkLight: THREE.PointLight | null = null;
  private servoAtmSparks: { mesh: THREE.Mesh; vel: THREE.Vector3 }[] = [];
  private servoAtmShakeTimer = 0;
  private servoAtmHitFn: ((ctx: InteriorActionContext, viaPunch: boolean) => void) | null = null;

  // Alien Lab Cthulhu Stasis Tank, Klaxon & Interior Wheelie Bin state
  private alienTankShattered = false;
  private alienTankBinTaken = false;
  private alienTankBinGroup: THREE.Group | null = null;
  private readonly alienTankBinLocalPos = new THREE.Vector3(0.72, 0.38, -2.92);
  private alienTankGlassMesh: THREE.Mesh | null = null;
  private alienTankBrokenRimGroup: THREE.Group | null = null;
  private alienTankPuddleMesh: THREE.Mesh | null = null;
  private alienTankBubbles: THREE.Object3D[] = [];
  private alienTankVibrateTimer = 0;
  private cthulhuRig: CthulhuRig | null = null;
  private readonly cthulhuLocalPos = new THREE.Vector3();
  private cthulhuYaw = 0;
  private cthulhuLeapTimer = 0;
  private cthulhuSnapTimer = 0;
  private cthulhuBiteCooldown = 0;
  private cthulhuRoarTimer = 0;
  private readonly cthulhuWanderTarget = new THREE.Vector3(0, 0, 1.8);
  private cthulhuBubble: SpeechBubbleSource | null = null;
  private alienKlaxonTimer = 0;
  private alienKlaxonLights: THREE.PointLight[] = [];
  private alienKlaxonBeacons: THREE.MeshStandardMaterial[] = [];
  private interiorParticles: InteriorParticle[] = [];
  private droppedInteriorBin: DroppedInteriorBin | null = null;

  private elapsedTime = 0;
  private hotelBellRings = 0;
  private hideSpotPos: THREE.Vector3 | null = null;
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpLocalHit = new THREE.Vector3();

  constructor(scene: THREE.Scene, neighborhoodId: NeighborhoodId = 'sunnyvale') {
    this.scene = scene;
    this.neighborhoodId = neighborhoodId;
    this.roomRoot.name = 'PocketInteriorRoomRoot';
    this.roomRoot.position.set(0, INTERIOR_FLOOR_Y, 0);
    this.roomRoot.visible = false;
    this.scene.add(this.roomRoot);
  }

  public setNeighborhood(id: NeighborhoodId): void {
    if (this.neighborhoodId === id) return;
    this.neighborhoodId = id;
    this.refreshScenicWindows();
  }

  public setTimeOfDay(tod: TimeOfDayMode): void {
    if (this.timeOfDay === tod) return;
    this.timeOfDay = tod;
    this.refreshScenicWindows();
  }

  public setJukeboxCallback(cb: ((playing: boolean) => void) | null): void {
    this.jukeboxCallback = cb;
  }

  public isJukeboxPlaying(): boolean {
    return this.isInside() && this.currentDoorway?.kind === 'bar' && this.activeJukeboxPlaying;
  }

  public resetShiftState(): void {
    this.shiftStates.clear();
    this.jailedInside = false;
    this.jailCellUnlocked = false;
    this.jailWallCracks = 0;
    this.jailEscaped = false;
    this.servoAtmRobbed = false;
    this.alienTankShattered = false;
    this.alienTankBinTaken = false;
  }

  public getInteriorLooseBinPos(): THREE.Vector3 | null {
    if (!this.isInside()) return null;
    if (this.droppedInteriorBin) {
      return new THREE.Vector3(
        this.droppedInteriorBin.localPos.x,
        INTERIOR_FLOOR_Y + this.droppedInteriorBin.localPos.y,
        this.droppedInteriorBin.localPos.z
      );
    }
    if (
      this.currentDoorway?.kind === 'alien_lab' &&
      this.alienTankShattered &&
      !this.alienTankBinTaken &&
      this.alienTankBinGroup &&
      this.alienTankBinGroup.visible
    ) {
      return new THREE.Vector3(
        this.alienTankBinLocalPos.x,
        INTERIOR_FLOOR_Y + this.alienTankBinLocalPos.y,
        this.alienTankBinLocalPos.z
      );
    }
    return null;
  }

  public pickupInteriorBin(): { binId: string; kind: InteriorBinKind } | null {
    if (!this.isInside()) return null;
    if (this.droppedInteriorBin) {
      const { binId, kind, group } = this.droppedInteriorBin;
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry) {
          obj.geometry.dispose();
        }
      });
      if (group.parent) {
        group.parent.remove(group);
      }
      this.droppedInteriorBin = null;
      return { binId, kind };
    }
    if (
      this.currentDoorway?.kind === 'alien_lab' &&
      this.alienTankShattered &&
      !this.alienTankBinTaken
    ) {
      this.alienTankBinTaken = true;
      if (this.alienTankBinGroup) {
        this.alienTankBinGroup.visible = false;
      }
      return { binId: 'area51_cthulhu_tank_bin', kind: 'bin_green' };
    }
    return null;
  }

  public dropInteriorBin(binId: string, kind: InteriorBinKind, worldPos: THREE.Vector3): void {
    if (!this.isInside()) return;
    if (this.droppedInteriorBin) {
      const prev = this.droppedInteriorBin.group;
      prev.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry) {
          obj.geometry.dispose();
        }
      });
      if (prev.parent) {
        prev.parent.remove(prev);
      }
      this.droppedInteriorBin = null;
    }
    const cx = THREE.MathUtils.clamp(worldPos.x, -ROOM_HALF_W + 0.72, ROOM_HALF_W - 0.72);
    const cz = THREE.MathUtils.clamp(worldPos.z, -ROOM_HALF_D + 0.72, ROOM_HALF_D - 0.72);
    const binGroup = this.buildWheelieBinMesh(kind);
    binGroup.position.set(cx, 0, cz);
    this.roomRoot.add(binGroup);
    this.droppedInteriorBin = {
      binId,
      kind,
      localPos: new THREE.Vector3(cx, 0, cz),
      group: binGroup,
    };
  }

  public isInside(): boolean {
    return this.phase === 'inside' || this.phase === 'fading_in_exit';
  }

  public isTransitioning(): boolean {
    return this.phase === 'fading_in_enter' || this.phase === 'fading_in_exit';
  }

  public isPlayerJailedInside(): boolean {
    return this.isInside() && this.jailedInside && !this.jailCellUnlocked;
  }

  public getFadeAlpha(): number {
    return this.fadeAlpha;
  }

  public getInteriorBounds(): InteriorBounds | null {
    if (!this.isInside()) return null;
    return {
      minX: -6.5,
      maxX: 6.5,
      minZ: -5.4,
      maxZ: 5.4,
      floorY: INTERIOR_FLOOR_Y,
      ceilingY: INTERIOR_FLOOR_Y + ROOM_HEIGHT,
      colliders: this.publicColliders,
    };
  }

  public getCurrentLabel(): string | null {
    if (!this.currentDoorway) return null;
    if (this.isPlayerJailedInside()) return 'Police Holding Cell';
    return this.currentDoorway.label;
  }

  public getCurrentDoorway(): BuildingDoorway | null {
    return this.currentDoorway;
  }

  public getNearestDoorway(
    playerPos: THREE.Vector3,
    doorways: BuildingDoorway[],
    isHouseIntact: (idx: number) => boolean,
    maxDist = 2.8
  ): BuildingDoorway | null {
    if (this.isInside() || this.isTransitioning()) return null;
    let best: BuildingDoorway | null = null;
    let bestDistSq = maxDist * maxDist;

    for (let i = 0; i < doorways.length; i++) {
      const d = doorways[i];
      if (d.kind === 'house' && d.houseIndex !== undefined && !isHouseIntact(d.houseIndex)) {
        continue;
      }
      if (Math.abs(playerPos.y - d.entryPos.y) > 2.6) {
        continue;
      }
      const dx = playerPos.x - d.entryPos.x;
      const dz = playerPos.z - d.entryPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = d;
      }
    }
    return best;
  }

  public beginEnter(doorway: BuildingDoorway): boolean {
    if (this.phase !== 'outside' || this.fadeAlpha > 0.15) return false;
    this.pendingEnterDoorway = doorway;
    this.phase = 'fading_in_enter';
    return true;
  }

  public beginExit(): boolean {
    if (this.phase !== 'inside' || this.fadeAlpha > 0.15) return false;
    this.phase = 'fading_in_exit';
    return true;
  }

  /**
   * Immediately places the player inside the Police Station's indoor Holding Cell!
   * Cell bars & locked cell door colliders keep the player inside until they escape
   * via cracked wall, air vent, lock-pick/key snatch, or bribing the officer ($80).
   */
  public enterJailCell(
    policeDoorway: BuildingDoorway,
    teleportPlayer: (pos: THREE.Vector3, yaw?: number) => void
  ): void {
    this.saveCurrentBuildingState();
    this.stopJukeboxIfPlaying();
    this.lastTeleportCallback = (pos, yaw) => teleportPlayer(pos, yaw);

    // Ensure cell starts freshly locked for a new arrest
    const existing = this.shiftStates.get(policeDoorway.id);
    if (existing) {
      existing.jailCellUnlocked = false;
      existing.jailWallCracks = 0;
      existing.jailEscaped = false;
    }

    this.currentDoorway = policeDoorway;
    this.pendingEnterDoorway = null;
    this.jailedInside = true;
    this.jailCellUnlocked = false;
    this.jailWallCracks = 0;
    this.jailEscaped = false;

    this.buildRoomForDoorway(policeDoorway);
    this.roomRoot.visible = true;
    this.phase = 'inside';
    this.fadeAlpha = 1.0;

    // Teleport right inside the Holding Cell facing the barred door & officer
    teleportPlayer(new THREE.Vector3(-4.85, INTERIOR_FLOOR_Y + 0.1, -0.7), Math.PI * 0.5);

    const guard = this.npcs.find((n) => n.id === 'npc_cell_guard') ?? this.npcs[0];
    if (guard && guard.state !== 'ko') {
      this.setNpcBubble(
        guard,
        'Enjoy the slammer, bin bandit! $80 bail or stay put!',
        'police',
        4.2
      );
    }
  }

  public forceExitImmediate(): void {
    this.saveCurrentBuildingState();
    this.stopJukeboxIfPlaying();
    this.clearCurrentRoom();
    this.currentDoorway = null;
    this.pendingEnterDoorway = null;
    this.jailedInside = false;
    this.phase = 'outside';
    this.fadeAlpha = 0;
  }

  public getInteriorPrompt(playerPos: THREE.Vector3): string | null {
    if (this.phase !== 'inside') return null;

    const lx = playerPos.x;
    const lz = playerPos.z;

    if (lz > EXIT_DOOR_Z && Math.abs(lx) < EXIT_DOOR_HALF_X && !this.isPlayerJailedInside()) {
      if (this.currentDoorway?.kind === 'house') {
        return '🚪 [E] Front Door — Step Outside';
      }
      return '🚪 [E] Exit to Street';
    }

    let bestStation: InteractiveStation | null = null;
    let bestDist = STATION_INTERACT_RANGE;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      if (st.condition && !st.condition(playerPos)) continue;
      const dist = Math.hypot(lx - st.localPos.x, lz - st.localPos.z);
      if (dist <= bestDist) {
        bestDist = dist;
        bestStation = st;
      }
    }
    if (bestStation) {
      return bestStation.getPrompt ? bestStation.getPrompt() : bestStation.prompt;
    }

    // Hint near exposed Cthulhu Stasis Tank Wheelie Bin or any dropped interior bin!
    if (
      this.currentDoorway?.kind === 'alien_lab' &&
      this.alienTankShattered &&
      !this.alienTankBinTaken &&
      this.alienTankBinGroup?.visible
    ) {
      const dist = Math.hypot(
        lx - this.alienTankBinLocalPos.x,
        lz - this.alienTankBinLocalPos.z
      );
      if (dist <= 2.65) {
        return '🗑️ [V]/[Y] Grab Tank Wheelie Bin (Wheel it outside!)';
      }
    }
    if (this.droppedInteriorBin) {
      const dist = Math.hypot(
        lx - this.droppedInteriorBin.localPos.x,
        lz - this.droppedInteriorBin.localPos.z
      );
      if (dist <= 2.55) {
        return '🗑️ [V]/[Y] Grab Wheelie Bin';
      }
    }

    // Hint near Gym Heavy Punching Bag
    for (let i = 0; i < this.props.length; i++) {
      const prop = this.props[i];
      if (prop.kind === 'punching_bag') {
        const dist = Math.hypot(lx - prop.group.position.x, lz - prop.group.position.z);
        if (dist <= 2.4) {
          return '🥊 [F] Punch Heavy Bag — +15 Stamina!';
        }
      }
    }

    return null;
  }

  public tryInteractInside(
    playerPos: THREE.Vector3,
    ctx: InteriorActionContext,
    onBeginExit: () => void
  ): boolean {
    if (this.phase !== 'inside' || this.fadeAlpha > 0.15) return false;

    if (ctx.setJukeboxPlaying) {
      this.jukeboxCallback = ctx.setJukeboxPlaying;
    }

    const lx = playerPos.x;
    const lz = playerPos.z;

    // 1. Check Exit Door first (blocked if still locked inside holding cell)
    if (lz > EXIT_DOOR_Z && Math.abs(lx) < EXIT_DOOR_HALF_X && !this.isPlayerJailedInside()) {
      if (this.beginExit()) {
        onBeginExit();
        return true;
      }
      return false;
    }

    // 2. Check nearest Interactive Station
    let bestStation: InteractiveStation | null = null;
    let bestDist = STATION_INTERACT_RANGE;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      if (st.condition && !st.condition(playerPos)) continue;
      const dist = Math.hypot(lx - st.localPos.x, lz - st.localPos.z);
      if (dist <= bestDist) {
        bestDist = dist;
        bestStation = st;
      }
    }

    if (bestStation) {
      if (bestStation.cooldownTimer > 0) {
        ctx.showToast('Hold on a sec, mate!', 'info');
        return true;
      }
      bestStation.cooldownTimer = bestStation.cooldown;
      bestStation.onInteract(ctx);
      return true;
    }

    return false;
  }

  public handlePunchInside(
    hitPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    damage: number,
    knockback: number,
    ctx: InteriorActionContext
  ): { hitProp: boolean; hitNpc: boolean } {
    if (this.phase !== 'inside') {
      return { hitProp: false, hitNpc: false };
    }

    if (ctx.setJukeboxPlaying) {
      this.jukeboxCallback = ctx.setJukeboxPlaying;
    }

    this.tmpLocalHit.set(hitPos.x, hitPos.y - INTERIOR_FLOOR_Y, hitPos.z);

    let hitProp = false;
    let hitNpc = false;
    const dirX = forwardDir.x;
    const dirZ = forwardDir.z;
    const dirLen = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / dirLen;
    const fz = dirZ / dirLen;

    // 0a. Punching the Tavern Jukebox toggles it ON/OFF!
    if (this.currentDoorway?.kind === 'bar' && this.jukeboxPos && this.jukeboxToggleFn) {
      const dJuke = Math.hypot(
        this.tmpLocalHit.x - this.jukeboxPos.x,
        this.tmpLocalHit.z - this.jukeboxPos.z
      );
      if (dJuke <= PUNCH_HIT_RANGE) {
        hitProp = true;
        ctx.playSound('punch');
        this.jukeboxToggleFn(ctx, true);
      }
    }

    // 0b. Punching the Cracked Holding Cell Wall chips & breaks it open!
    if (
      this.currentDoorway?.kind === 'police_lobby' &&
      this.jailCrackedWallPos &&
      this.jailHitWallFn &&
      !this.jailEscaped
    ) {
      const dWall = Math.hypot(
        this.tmpLocalHit.x - this.jailCrackedWallPos.x,
        this.tmpLocalHit.z - this.jailCrackedWallPos.z
      );
      if (dWall <= PUNCH_HIT_RANGE + 0.35 && this.tmpLocalHit.x < -3.0) {
        hitProp = true;
        this.jailHitWallFn(ctx);
        if (!this.isInside()) {
          return { hitProp: true, hitNpc: false };
        }
      }
    }

    // 0c. Punching the Servo ATM rattles & busts it for quick cash (once per shift)!
    if (this.currentDoorway?.kind === 'servo' && this.servoAtmPos && this.servoAtmHitFn) {
      const dAtm = Math.hypot(
        this.tmpLocalHit.x - this.servoAtmPos.x,
        this.tmpLocalHit.z - this.servoAtmPos.z
      );
      if (dAtm <= 2.1) {
        hitProp = true;
        this.servoAtmHitFn(ctx, true);
      }
    }

    // 1. Check punchable props within PUNCH_HIT_RANGE
    for (let i = 0; i < this.props.length; i++) {
      const prop = this.props[i];
      const px = prop.group.position.x;
      const pz = prop.group.position.z;
      const dist = Math.hypot(this.tmpLocalHit.x - px, this.tmpLocalHit.z - pz);
      if (dist > PUNCH_HIT_RANGE) continue;

      hitProp = true;

      if (prop.kind === 'punching_bag') {
        const imp = 5.4 + knockback * 0.25;
        prop.swingVelZ += fx * imp;
        prop.swingVelX -= fz * imp;
        ctx.playSound('punch');
        if (prop.bagHitCooldown <= 0) {
          prop.bagHitCooldown = 0.65;
          ctx.refillStamina(15);
          this.tmpWorldPos.set(px, INTERIOR_FLOOR_Y + 1.85, pz);
          ctx.spawnPopup('🥊 +15 STAMINA!', this.tmpWorldPos.clone(), 'cyan');
          const gymNpc = this.npcs[0];
          if (gymNpc && gymNpc.state !== 'ko') {
            this.setNpcBubble(gymNpc, 'NICE JAB, BRO!! 💪', 'cheer', 2.6);
            gymNpc.waveTimer = 1.2;
          }
        }
      } else {
        const awayX = px - this.tmpLocalHit.x;
        const awayZ = pz - this.tmpLocalHit.z;
        const awayLen = Math.hypot(awayX, awayZ) || 1;
        const launchX = fx * 0.72 + (awayX / awayLen) * 0.28;
        const launchZ = fz * 0.72 + (awayZ / awayLen) * 0.28;
        const speed = Math.max(7.2, knockback * 0.78);

        prop.vel.set(launchX * speed, 3.8 + knockback * 0.22, launchZ * speed);
        prop.angVel.set(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 14
        );
        prop.settled = false;
        if (!prop.knocked) {
          prop.knocked = true;
          this.syncPublicColliders();
        }

        ctx.playSound('crash');
        ctx.adjustMenace(3);
        this.tmpWorldPos.set(px, INTERIOR_FLOOR_Y + 1.2, pz);
        ctx.spawnPopup(`💥 ${prop.label.toUpperCase()}!`, this.tmpWorldPos.clone(), 'gold');

        // Startle nearby awake NPCs
        for (let n = 0; n < this.npcs.length; n++) {
          const npc = this.npcs[n];
          if (npc.state !== 'ko') {
            npc.state = 'panicking';
            npc.panicTimer = Math.max(npc.panicTimer, 4.0);
            const quote = npc.propAngryQuotes[Math.floor(Math.random() * npc.propAngryQuotes.length)];
            this.setNpcBubble(npc, quote, 'furious', 3.0);
          }
        }
      }
    }

    // 2. Check indoor NPCs within PUNCH_HIT_RANGE
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.state === 'ko') continue;
      const dist = Math.hypot(this.tmpLocalHit.x - npc.localPos.x, this.tmpLocalHit.z - npc.localPos.z);
      if (dist > PUNCH_HIT_RANGE) continue;

      hitNpc = true;
      ctx.playSound('punch');
      ctx.playSound('gibberish');
      ctx.adjustMenace(8);

      npc.hitFlashTimer = 0.26;
      const kbSpeed = Math.max(5.5, knockback * 0.52);
      npc.vel.set(fx * kbSpeed, 0, fz * kbSpeed);
      npc.hp = Math.max(0, npc.hp - damage);

      this.tmpWorldPos.set(npc.localPos.x, INTERIOR_FLOOR_Y + 2.05, npc.localPos.z);

      if (npc.hp <= 0) {
        npc.state = 'ko';
        npc.rig.koHaloGroup.visible = true;
        const quote = npc.koQuotes[Math.floor(Math.random() * npc.koQuotes.length)];
        this.setNpcBubble(npc, quote, 'panic', 3.8);
        ctx.spawnPopup('💫 KNOCKED OUT!', this.tmpWorldPos.clone(), 'red');
        ctx.showToast(`💫 Knocked out ${npc.name}! (+8 Menace)`, 'menace');
      } else {
        npc.state = 'panicking';
        npc.panicTimer = 5.5;
        const quote = npc.panicQuotes[Math.floor(Math.random() * npc.panicQuotes.length)];
        this.setNpcBubble(npc, quote, 'panic', 3.0);
        ctx.spawnPopup(`-${Math.round(damage)} HP`, this.tmpWorldPos.clone(), 'red');
      }
    }

    return { hitProp, hitNpc };
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    if (!this.isInside()) return [];
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.npcs.length; i++) {
      const b = this.npcs[i].bubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    if (this.cthulhuBubble && this.cthulhuBubble.ttl > 0) {
      out.push(this.cthulhuBubble);
    }
    return out;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    isCrouching: boolean,
    onTeleport: (pos: THREE.Vector3, yaw: number) => void,
    onMenaceCool?: (delta: number) => void,
    onJukeboxPlaying?: (playing: boolean) => void
  ): void {
    const safeDt = Math.min(dt, 0.05);
    this.elapsedTime += safeDt;
    this.lastTeleportCallback = onTeleport;
    if (onJukeboxPlaying) {
      this.jukeboxCallback = onJukeboxPlaying;
    }

    // 1. Fade Transition State Machine
    if (this.phase === 'fading_in_enter') {
      this.fadeAlpha = Math.min(1, this.fadeAlpha + safeDt / FADE_DURATION);
      if (this.fadeAlpha >= 1 && this.pendingEnterDoorway) {
        const doorway = this.pendingEnterDoorway;
        this.pendingEnterDoorway = null;
        this.currentDoorway = doorway;
        this.jailedInside = false;
        this.buildRoomForDoorway(doorway);
        this.roomRoot.visible = true;
        this.phase = 'inside';
        // Spawn near South exit door facing -Z (into the room)
        onTeleport(new THREE.Vector3(0, INTERIOR_FLOOR_Y + 0.1, 4.35), Math.PI);

        // Start tavern jukebox automatically if enabled
        if (doorway.kind === 'bar') {
          this.notifyJukebox(this.activeJukeboxPlaying);
        }

        // Trigger initial greeting bubble from primary awake NPC
        const awake = this.npcs.find((n) => n.state !== 'ko');
        if (awake) {
          const greet = awake.greetQuotes[Math.floor(Math.random() * awake.greetQuotes.length)];
          const mood =
            doorway.kind === 'house'
              ? 'panic'
              : doorway.kind === 'police_lobby'
              ? 'police'
              : 'cheer';
          this.setNpcBubble(awake, greet, mood, 3.6);
          awake.waveTimer = 1.6;
        }
      }
    } else if (this.phase === 'inside') {
      if (this.fadeAlpha > 0) {
        this.fadeAlpha = Math.max(0, this.fadeAlpha - safeDt / FADE_DURATION);
      }
    } else if (this.phase === 'fading_in_exit') {
      this.fadeAlpha = Math.min(1, this.fadeAlpha + safeDt / FADE_DURATION);
      if (this.fadeAlpha >= 1) {
        const doorway = this.currentDoorway;
        this.saveCurrentBuildingState();
        this.stopJukeboxIfPlaying();
        this.clearCurrentRoom();
        this.currentDoorway = null;
        this.jailedInside = false;
        this.phase = 'outside';
        if (doorway) {
          onTeleport(this.computeExteriorExitPos(doorway), doorway.exitYaw);
        }
      }
    } else if (this.phase === 'outside') {
      if (this.fadeAlpha > 0) {
        this.fadeAlpha = Math.max(0, this.fadeAlpha - safeDt / FADE_DURATION);
      }
    }

    if (!this.isInside()) return;

    // 2. Cooldown timers on interactive stations
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      if (st.cooldownTimer > 0) {
        st.cooldownTimer = Math.max(0, st.cooldownTimer - safeDt);
      }
    }

    // 3. Cool menace fast when crouching/hiding indoors
    if (isCrouching && onMenaceCool) {
      let coolRate = MENACE_COOL_RATE;
      if (this.hideSpotPos) {
        const dHide = Math.hypot(playerPos.x - this.hideSpotPos.x, playerPos.z - this.hideSpotPos.z);
        if (dHide < 2.6) {
          coolRate = MENACE_COOL_RATE * 1.7;
        }
      }
      onMenaceCool(-coolRate * safeDt);
    }

    // 4. Animate ambient glows & moving belts
    this.updateAnimatedGlows(safeDt);

    // 4b. Animate Servo ATM rattle & electrical spark burst when smacked
    if (this.servoAtmShakeTimer > 0 && this.servoAtmGroup) {
      this.servoAtmShakeTimer = Math.max(0, this.servoAtmShakeTimer - safeDt);
      if (this.servoAtmShakeTimer > 0) {
        const amp = this.servoAtmShakeTimer * 0.16;
        this.servoAtmGroup.position.set(
          this.servoAtmBasePos.x + Math.sin(this.elapsedTime * 78) * amp * 0.5,
          this.servoAtmBasePos.y,
          this.servoAtmBasePos.z + Math.cos(this.elapsedTime * 70) * amp
        );
        this.servoAtmGroup.rotation.z = Math.sin(this.elapsedTime * 64) * amp * 0.65;
      } else {
        this.servoAtmGroup.position.copy(this.servoAtmBasePos);
        this.servoAtmGroup.rotation.z = 0;
      }

      if (this.servoAtmSparkGroup && this.servoAtmSparkGroup.visible) {
        const frac = Math.min(1, this.servoAtmShakeTimer / 0.48);
        for (let s = 0; s < this.servoAtmSparks.length; s++) {
          const sp = this.servoAtmSparks[s];
          sp.vel.y -= 9.5 * safeDt;
          sp.mesh.position.addScaledVector(sp.vel, safeDt);
          sp.mesh.rotation.x += 12 * safeDt;
          sp.mesh.rotation.y += 14 * safeDt;
          sp.mesh.scale.setScalar(Math.max(0.05, frac));
        }
        if (this.servoAtmSparkLight) {
          this.servoAtmSparkLight.intensity = frac * 2.8;
        }
        if (this.servoAtmShakeTimer <= 0) {
          this.servoAtmSparkGroup.visible = false;
          if (this.servoAtmSparkLight) {
            this.servoAtmSparkLight.intensity = 0;
          }
        }
      }
    }

    // 5. Step lightweight kinematic indoor props & swinging punching bag
    this.updateProps(safeDt);

    // 6. Animate indoor NPCs & speech bubbles
    this.updateNpcs(safeDt, playerPos);

    // 7. Animate Alien Lab Cthulhu Rampage, Emergency Klaxon Strobes & Glass/Spark Particles
    this.updateCthulhuAndLabFx(safeDt, playerPos);
    this.updateInteriorParticles(safeDt);
  }

  public dispose(): void {
    this.forceExitImmediate();
    if (this.roomRoot.parent) {
      this.roomRoot.parent.remove(this.roomRoot);
    }
  }

  private notifyJukebox(playing: boolean): void {
    this.jukeboxCallback?.(playing);
  }

  private stopJukeboxIfPlaying(): void {
    if (this.currentDoorway?.kind === 'bar' && this.activeJukeboxPlaying) {
      this.notifyJukebox(false);
    }
  }

  private computeExteriorExitPos(doorway: BuildingDoorway): THREE.Vector3 {
    return doorway.entryPos
      .clone()
      .add(new THREE.Vector3(Math.sin(doorway.exitYaw) * 1.35, 0, Math.cos(doorway.exitYaw) * 1.35));
  }

  private refreshScenicWindows(): void {
    const sunOffsetY = this.timeOfDay === 'sunset' ? 0.72 : this.timeOfDay === 'night' ? 2.15 : 2.35;

    for (let i = 0; i < this.scenicWindows.length; i++) {
      const win = this.scenicWindows[i];
      const nid = win.forceNeighborhood ?? this.neighborhoodId;
      const isArea51 = nid === 'area51';

      const skyEmissiveHex = isArea51
        ? this.timeOfDay === 'day'
          ? 0xd4b87a
          : this.timeOfDay === 'sunset'
          ? 0xe85d4a
          : 0x16a34a
        : this.timeOfDay === 'day'
        ? 0x93c5fd
        : this.timeOfDay === 'sunset'
        ? 0xf59e0b
        : 0x1e3a5f;
      const skyEmissiveInt = isArea51
        ? this.timeOfDay === 'day'
          ? 0.24
          : this.timeOfDay === 'sunset'
          ? 0.25
          : 0.2
        : this.timeOfDay === 'day'
        ? 0.28
        : this.timeOfDay === 'sunset'
        ? 0.24
        : 0.14;
      const fallbackSkyHex = isArea51
        ? this.timeOfDay === 'day'
          ? 0x9bc8c4
          : this.timeOfDay === 'sunset'
          ? 0xc94f4a
          : 0x0e2a24
        : this.timeOfDay === 'day'
        ? 0x7ec0ee
        : this.timeOfDay === 'sunset'
        ? 0xd97742
        : 0x111f3b;

      const sunCol = isArea51
        ? this.timeOfDay === 'day'
          ? 0xfff5c0
          : this.timeOfDay === 'sunset'
          ? 0xffb347
          : 0xd8f5e5
        : this.timeOfDay === 'day'
        ? 0xfef3c7
        : this.timeOfDay === 'sunset'
        ? 0xfcd34d
        : 0xe2e8f0;
      const sunEmissive = isArea51
        ? this.timeOfDay === 'day'
          ? 0xfde047
          : this.timeOfDay === 'sunset'
          ? 0xf97316
          : 0x86efac
        : this.timeOfDay === 'day'
        ? 0xfde68a
        : this.timeOfDay === 'sunset'
        ? 0xf59e0b
        : 0xcbd5e1;
      const sunEmissiveInt =
        this.timeOfDay === 'day' ? 0.55 : this.timeOfDay === 'sunset' ? 0.62 : 0.48;

      const cloudCol =
        this.timeOfDay === 'day'
          ? 0xf8fafc
          : this.timeOfDay === 'sunset'
          ? 0xfdba74
          : isArea51
          ? 0x1e3f35
          : 0x24344d;
      const cloudEmissive =
        this.timeOfDay === 'day'
          ? 0xe2e8f0
          : this.timeOfDay === 'sunset'
          ? 0xfb923c
          : isArea51
          ? 0x15803d
          : 0x1e293b;
      const cloudEmissiveInt =
        this.timeOfDay === 'day' ? 0.22 : this.timeOfDay === 'sunset' ? 0.24 : 0.1;

      if (win.skyCanvas && win.skyTex) {
        paintShadowBoxSkyCanvas(win.skyCanvas, this.timeOfDay, nid);
        win.skyTex.needsUpdate = true;
      } else {
        win.skyMat.color.setHex(fallbackSkyHex);
      }
      win.skyMat.emissive.setHex(skyEmissiveHex);
      win.skyMat.emissiveIntensity = skyEmissiveInt;

      win.sunMat.color.setHex(sunCol);
      win.sunMat.emissive.setHex(sunEmissive);
      win.sunMat.emissiveIntensity = sunEmissiveInt;
      win.sunMesh.position.y = win.horizonY + sunOffsetY;

      win.cloudMat.color.setHex(cloudCol);
      win.cloudMat.emissive.setHex(cloudEmissive);
      win.cloudMat.emissiveIntensity = cloudEmissiveInt;
    }
  }

  private saveCurrentBuildingState(): void {
    if (!this.currentDoorway) return;
    const id = this.currentDoorway.id;
    const prev = this.shiftStates.get(id);

    const propsMap: Record<string, SavedPropState> = {};
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.kind !== 'standard') continue;
      propsMap[p.id] = {
        x: p.group.position.x,
        y: p.group.position.y,
        z: p.group.position.z,
        rx: p.group.rotation.x,
        ry: p.group.rotation.y,
        rz: p.group.rotation.z,
        settled: p.settled,
        knocked: p.knocked,
      };
    }

    const npcsMap: Record<string, SavedNpcState> = {};
    for (let i = 0; i < this.npcs.length; i++) {
      const n = this.npcs[i];
      npcsMap[n.id] = {
        x: n.localPos.x,
        z: n.localPos.z,
        yaw: n.yaw,
        hp: n.hp,
        state: n.state === 'ko' ? 'ko' : 'idle',
      };
    }

    const state: BuildingInteriorState = {
      props: propsMap,
      npcs: npcsMap,
      consumedStations: { ...this.currentConsumedStations },
      tvOn: this.currentDoorway.kind === 'house' ? this.houseTvOn : prev?.tvOn,
      tvChannel: this.currentDoorway.kind === 'house' ? this.houseTvChannel : prev?.tvChannel,
      jukeboxPlaying:
        this.currentDoorway.kind === 'bar' ? this.activeJukeboxPlaying : prev?.jukeboxPlaying,
      jailCellUnlocked:
        this.currentDoorway.kind === 'police_lobby' ? this.jailCellUnlocked : prev?.jailCellUnlocked,
      jailWallCracks:
        this.currentDoorway.kind === 'police_lobby' ? this.jailWallCracks : prev?.jailWallCracks,
      jailEscaped:
        this.currentDoorway.kind === 'police_lobby' ? this.jailEscaped : prev?.jailEscaped,
      atmRobbed: this.currentDoorway.kind === 'servo' ? this.servoAtmRobbed : prev?.atmRobbed,
      tankShattered:
        this.currentDoorway.kind === 'alien_lab' ? this.alienTankShattered : prev?.tankShattered,
      tankBinTaken:
        this.currentDoorway.kind === 'alien_lab' ? this.alienTankBinTaken : prev?.tankBinTaken,
      droppedBin: this.droppedInteriorBin
        ? {
            binId: this.droppedInteriorBin.binId,
            kind: this.droppedInteriorBin.kind,
            x: this.droppedInteriorBin.localPos.x,
            z: this.droppedInteriorBin.localPos.z,
          }
        : null,
    };

    this.shiftStates.set(id, state);
  }

  private applySavedBuildingState(doorway: BuildingDoorway): void {
    const saved = this.shiftStates.get(doorway.id);
    if (!saved) return;

    this.currentConsumedStations = { ...saved.consumedStations };

    if (saved.droppedBin) {
      const db = saved.droppedBin;
      const binGroup = this.buildWheelieBinMesh(db.kind);
      binGroup.position.set(db.x, 0, db.z);
      this.roomRoot.add(binGroup);
      this.droppedInteriorBin = {
        binId: db.binId,
        kind: db.kind,
        localPos: new THREE.Vector3(db.x, 0, db.z),
        group: binGroup,
      };
    }

    // Restore dynamic props
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.kind !== 'standard') continue;
      const sp = saved.props[p.id];
      if (sp) {
        p.group.position.set(sp.x, sp.y, sp.z);
        p.group.rotation.set(sp.rx, sp.ry, sp.rz);
        p.settled = sp.settled;
        p.knocked = Boolean(sp.knocked);
        p.vel.set(0, 0, 0);
        p.angVel.set(0, 0, 0);
      }
    }
    this.syncPublicColliders();

    // Restore NPCs (KO'd NPCs stay lying flat on the floor with spinning stars!)
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const sn = saved.npcs[npc.id];
      if (!sn) continue;
      npc.localPos.set(sn.x, 0, sn.z);
      npc.yaw = sn.yaw;
      npc.hp = sn.hp;
      npc.state = sn.state;
      npc.rig.root.position.set(npc.localPos.x, 0, npc.localPos.z);
      npc.rig.root.rotation.y = npc.yaw;
      if (npc.state === 'ko') {
        npc.rig.bodyPivot.rotation.x = -Math.PI * 0.48;
        npc.rig.bodyPivot.position.y = 0.18;
        npc.rig.koHaloGroup.visible = true;
        npc.rig.leftArmPivot.rotation.x = -0.3;
        npc.rig.rightArmPivot.rotation.x = -0.4;
        npc.rig.leftLegPivot.rotation.x = 0;
        npc.rig.rightLegPivot.rotation.x = 0;
      }
    }
  }

  private addCollider(minX: number, maxX: number, minZ: number, maxZ: number, id?: string): void {
    this.colliders.push({ minX, maxX, minZ, maxZ, id });
    this.syncPublicColliders();
  }

  private addBoxCollider(cx: number, cz: number, w: number, d: number, id?: string): void {
    this.addCollider(cx - w * 0.5, cx + w * 0.5, cz - d * 0.5, cz + d * 0.5, id);
  }

  private removeColliderById(id: string): void {
    const idx = this.colliders.findIndex((c) => c.id === id);
    if (idx !== -1) {
      this.colliders.splice(idx, 1);
      this.syncPublicColliders();
    }
  }

  private syncPublicColliders(): void {
    this.publicColliders.length = 0;
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      this.publicColliders.push({ minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ });
    }
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.kind !== 'standard' || p.knocked) continue;
      if (p.colliderHalfW <= 0 || p.colliderHalfD <= 0) continue;
      const cx = p.group.position.x;
      const cz = p.group.position.z;
      this.publicColliders.push({
        minX: cx - p.colliderHalfW,
        maxX: cx + p.colliderHalfW,
        minZ: cz - p.colliderHalfD,
        maxZ: cz + p.colliderHalfD,
      });
    }
  }

  private setNpcBubble(
    npc: InteriorNpc,
    text: string,
    mood: SpeechBubbleSource['mood'],
    duration = 3.2
  ): void {
    npc.bubble = {
      id: `${npc.id}_${Math.floor(this.elapsedTime * 100)}`,
      text,
      worldPos: new THREE.Vector3(
        npc.localPos.x,
        INTERIOR_FLOOR_Y + (npc.state === 'ko' ? 0.85 : 2.15),
        npc.localPos.z
      ),
      mood,
      ttl: duration,
      maxTtl: duration,
    };
  }

  private updateAnimatedGlows(dt: number): void {
    const t = this.elapsedTime;
    for (let i = 0; i < this.animatedGlows.length; i++) {
      const g = this.animatedGlows[i];
      if (g.pulseBoost > 0) {
        g.pulseBoost = Math.max(0, g.pulseBoost - dt * 1.6);
      }

      if (g.kind === 'fire') {
        const flicker = Math.sin(t * 14.3) * 0.14 + Math.sin(t * 23.7) * 0.09 + Math.cos(t * 8.1) * 0.06;
        if (g.light) {
          g.light.intensity = Math.max(0.5, g.baseIntensity + flicker * 0.75);
        }
        if (g.mesh) {
          const s = 1.0 + flicker * 0.25;
          g.mesh.scale.set(1.0 + flicker * 0.1, s, 1.0 + flicker * 0.1);
          g.mesh.rotation.y = Math.sin(t * 5.2) * 0.22;
        }
      } else if (g.kind === 'tv') {
        if (this.houseTvOn) {
          const flick = Math.sin(t * 9.5) * 0.04 + Math.sin(t * 19.2) * 0.02;
          if (g.mat) g.mat.emissiveIntensity = Math.min(0.28, g.baseIntensity + flick);
          if (g.light) g.light.intensity = 0.45 + flick * 1.4;
        } else {
          if (g.mat) g.mat.emissiveIntensity = 0;
          if (g.light) g.light.intensity = 0;
        }
      } else if (g.kind === 'arcade') {
        const pulse = Math.sin(t * 6.0) * 0.06 + g.pulseBoost * 0.22;
        if (g.mat) {
          g.mat.emissiveIntensity = Math.min(0.35, g.baseIntensity + pulse);
        }
      } else if (g.kind === 'jukebox') {
        if (this.activeJukeboxPlaying) {
          const pulse = Math.sin(t * 5.5) * 0.08 + g.pulseBoost * 0.25;
          if (g.mat) {
            g.mat.emissiveIntensity = Math.min(0.36, g.baseIntensity + pulse);
            g.mat.emissive.setHSL((t * 0.22) % 1, 0.85, 0.52);
          }
          if (g.light) {
            g.light.intensity = 1.15 + pulse * 0.9;
          }
        } else {
          if (g.mat) g.mat.emissiveIntensity = 0.04;
          if (g.light) g.light.intensity = 0.15;
        }
      } else if (g.kind === 'bell' && g.mesh) {
        g.mesh.position.y = g.baseY + Math.sin(g.pulseBoost * Math.PI) * 0.09;
      } else if (g.kind === 'treadmill_belt' && g.stripes) {
        // Scroll belt stripes along local X from -0.78 to +0.78
        for (let s = 0; s < g.stripes.length; s++) {
          const stripe = g.stripes[s];
          stripe.position.x += dt * 1.35;
          if (stripe.position.x > 0.76) {
            stripe.position.x -= 1.52;
          }
        }
      } else if (g.kind === 'alien_tank') {
        const boost = Math.min(1, g.pulseBoost);
        if (this.alienTankShattered) {
          if (g.light) {
            g.light.intensity = 0.75 + Math.sin(t * 2.6) * 0.14;
          }
          continue;
        }
        if (g.light) {
          g.light.intensity = g.baseIntensity + Math.sin(t * 3.4) * 0.3 + boost * 1.9;
        }
        if (g.mat) {
          g.mat.emissiveIntensity = Math.min(0.68, 0.32 + Math.sin(t * 3.4) * 0.05 + boost * 0.32);
        }
        if (g.bubbles) {
          const riseSpeed = 0.58 + boost * 2.0;
          for (let b = 0; b < g.bubbles.length; b++) {
            const bub = g.bubbles[b];
            if (!bub.visible) continue;
            bub.position.y += dt * riseSpeed * (0.75 + (b % 3) * 0.22);
            if (bub.position.y > 3.45) {
              bub.position.y = 0.52;
            }
            const s = 1.0 + boost * 0.45;
            bub.scale.setScalar(s);
          }
        }
      } else if (g.kind === 'alien_console') {
        const boost = Math.min(1, g.pulseBoost);
        if (g.ledMats) {
          for (let m = 0; m < g.ledMats.length; m++) {
            const ledMat = g.ledMats[m];
            const phase = Math.sin(t * (4.5 + m * 1.7) + m * 1.3);
            const alertFlash = boost > 0.05 ? (Math.sin(t * 24 + m) > 0 ? 0.85 : 0.15) : 0;
            ledMat.emissiveIntensity = Math.min(0.85, (phase > 0 ? 0.42 : 0.08) + alertFlash * boost);
          }
        }
        if (g.light) {
          g.light.intensity =
            boost > 0.05
              ? g.baseIntensity + (Math.sin(t * 24) > 0 ? 2.1 : 0.2) * boost
              : g.baseIntensity + Math.sin(t * 4.0) * 0.12;
        }
      }
    }
  }

  private updateProps(dt: number): void {
    const minX = -ROOM_HALF_W + 0.48;
    const maxX = ROOM_HALF_W - 0.48;
    const minZ = -ROOM_HALF_D + 0.48;
    const maxZ = ROOM_HALF_D - 0.48;
    const maxY = ROOM_HEIGHT - 0.48;

    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.bagHitCooldown > 0) {
        p.bagHitCooldown = Math.max(0, p.bagHitCooldown - dt);
      }

      if (p.kind === 'punching_bag') {
        const stiffness = 17.5;
        const damping = 2.1;
        p.swingVelX += (-stiffness * p.swingX - damping * p.swingVelX) * dt;
        p.swingVelZ += (-stiffness * p.swingZ - damping * p.swingVelZ) * dt;
        p.swingX = THREE.MathUtils.clamp(p.swingX + p.swingVelX * dt, -1.05, 1.05);
        p.swingZ = THREE.MathUtils.clamp(p.swingZ + p.swingVelZ * dt, -1.05, 1.05);
        p.group.rotation.set(p.swingX, 0, p.swingZ);
        continue;
      }

      if (p.settled) continue;

      p.vel.y -= 18.0 * dt;
      p.group.position.x += p.vel.x * dt;
      p.group.position.y += p.vel.y * dt;
      p.group.position.z += p.vel.z * dt;

      p.group.rotation.x += p.angVel.x * dt;
      p.group.rotation.y += p.angVel.y * dt;
      p.group.rotation.z += p.angVel.z * dt;

      if (p.group.position.x < minX) {
        p.group.position.x = minX;
        p.vel.x = Math.abs(p.vel.x) * 0.55;
      } else if (p.group.position.x > maxX) {
        p.group.position.x = maxX;
        p.vel.x = -Math.abs(p.vel.x) * 0.55;
      }

      if (p.group.position.z < minZ) {
        p.group.position.z = minZ;
        p.vel.z = Math.abs(p.vel.z) * 0.55;
      } else if (p.group.position.z > maxZ) {
        p.group.position.z = maxZ;
        p.vel.z = -Math.abs(p.vel.z) * 0.55;
      }

      // Bounce knocked props off static furniture, consoles, tanks & partition walls!
      const propR = Math.max(0.24, Math.min(0.45, p.radius * 0.65));
      for (let c = 0; c < this.colliders.length; c++) {
        const box = this.colliders[c];
        const closestX = THREE.MathUtils.clamp(p.group.position.x, box.minX, box.maxX);
        const closestZ = THREE.MathUtils.clamp(p.group.position.z, box.minZ, box.maxZ);
        const dx = p.group.position.x - closestX;
        const dz = p.group.position.z - closestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq < propR * propR) {
          let nx = 0;
          let nz = 0;
          let overlap = 0;
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            nx = dx / dist;
            nz = dz / dist;
            overlap = propR - dist;
          } else {
            const penLeft = p.group.position.x - box.minX;
            const penRight = box.maxX - p.group.position.x;
            const penTop = p.group.position.z - box.minZ;
            const penBottom = box.maxZ - p.group.position.z;
            const minPen = Math.min(penLeft, penRight, penTop, penBottom);
            if (minPen === penLeft) {
              nx = -1;
              overlap = penLeft + propR;
            } else if (minPen === penRight) {
              nx = 1;
              overlap = penRight + propR;
            } else if (minPen === penTop) {
              nz = -1;
              overlap = penTop + propR;
            } else {
              nz = 1;
              overlap = penBottom + propR;
            }
          }
          p.group.position.x += nx * overlap;
          p.group.position.z += nz * overlap;
          const vn = p.vel.x * nx + p.vel.z * nz;
          if (vn < 0) {
            p.vel.x -= 1.55 * vn * nx;
            p.vel.z -= 1.55 * vn * nz;
          }
        }
      }

      if (p.group.position.y > maxY) {
        p.group.position.y = maxY;
        p.vel.y = -Math.abs(p.vel.y) * 0.45;
      }

      const floorRestY = p.knocked ? Math.max(p.restOffsetY, 0.14) : p.restOffsetY;
      if (p.group.position.y <= floorRestY) {
        p.group.position.y = floorRestY;
        if (Math.abs(p.vel.y) > 1.2) {
          p.vel.y = -p.vel.y * 0.42;
        } else {
          p.vel.y = 0;
        }
        p.vel.x *= 0.76;
        p.vel.z *= 0.76;
        p.angVel.multiplyScalar(0.68);

        const speedSq = p.vel.lengthSq() + p.angVel.lengthSq() * 0.08;
        if (speedSq < 0.06 && p.vel.y === 0) {
          p.vel.set(0, 0, 0);
          p.angVel.set(0, 0, 0);
          p.settled = true;
        }
      }
    }
  }

  private updateNpcs(dt: number, playerPos: THREE.Vector3): void {
    const NPC_RADIUS = 0.36;
    const minX = -ROOM_HALF_W + NPC_RADIUS + 0.16;
    const maxX = ROOM_HALF_W - NPC_RADIUS - 0.16;
    const minZ = -ROOM_HALF_D + NPC_RADIUS + 0.16;
    const maxZ = ROOM_HALF_D - NPC_RADIUS - 0.16;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      npc.animTime += dt;

      if (npc.bubble) {
        npc.bubble.ttl -= dt;
        npc.bubble.worldPos.set(
          npc.localPos.x,
          INTERIOR_FLOOR_Y + (npc.state === 'ko' ? 0.85 : 2.15),
          npc.localPos.z
        );
        if (npc.bubble.ttl <= 0) {
          npc.bubble = null;
        }
      }

      if (npc.hitFlashTimer > 0) {
        npc.hitFlashTimer = Math.max(0, npc.hitFlashTimer - dt);
        const flash = npc.hitFlashTimer > 0 ? 0.5 : 0;
        for (let m = 0; m < npc.rig.hurtMaterials.length; m++) {
          const mat = npc.rig.hurtMaterials[m];
          mat.emissive.setHex(flash > 0 ? 0xff2222 : 0x000000);
          mat.emissiveIntensity = flash;
        }
      }

      if (npc.vel.lengthSq() > 0.001) {
        // Substep movement so knocked NPCs can never tunnel through thin partition walls
        const moveDist = Math.hypot(npc.vel.x * dt, npc.vel.z * dt);
        const steps = Math.max(1, Math.min(6, Math.ceil(moveDist / 0.16)));
        const subDt = dt / steps;
        const restitution = 0.45;

        for (let s = 0; s < steps; s++) {
          npc.localPos.x += npc.vel.x * subDt;
          npc.localPos.z += npc.vel.z * subDt;

          // Resolve 2D circle-vs-AABB against interior partition walls, furniture & standing props
          for (let iter = 0; iter < 2; iter++) {
            for (let c = 0; c < this.publicColliders.length; c++) {
              const box = this.publicColliders[c];
              const closestX = THREE.MathUtils.clamp(npc.localPos.x, box.minX, box.maxX);
              const closestZ = THREE.MathUtils.clamp(npc.localPos.z, box.minZ, box.maxZ);
              const dx = npc.localPos.x - closestX;
              const dz = npc.localPos.z - closestZ;
              const distSq = dx * dx + dz * dz;

              if (distSq < NPC_RADIUS * NPC_RADIUS) {
                let nx = 0;
                let nz = 0;
                let overlap = 0;
                if (distSq > 1e-6) {
                  const dist = Math.sqrt(distSq);
                  nx = dx / dist;
                  nz = dz / dist;
                  overlap = NPC_RADIUS - dist;
                } else {
                  const penLeft = npc.localPos.x - box.minX;
                  const penRight = box.maxX - npc.localPos.x;
                  const penTop = npc.localPos.z - box.minZ;
                  const penBottom = box.maxZ - npc.localPos.z;
                  const minPen = Math.min(penLeft, penRight, penTop, penBottom);
                  if (minPen === penLeft) {
                    nx = -1;
                    overlap = penLeft + NPC_RADIUS;
                  } else if (minPen === penRight) {
                    nx = 1;
                    overlap = penRight + NPC_RADIUS;
                  } else if (minPen === penTop) {
                    nz = -1;
                    overlap = penTop + NPC_RADIUS;
                  } else {
                    nz = 1;
                    overlap = penBottom + NPC_RADIUS;
                  }
                }

                npc.localPos.x += nx * overlap;
                npc.localPos.z += nz * overlap;

                const vn = npc.vel.x * nx + npc.vel.z * nz;
                if (vn < 0) {
                  npc.vel.x -= (1 + restitution) * vn * nx;
                  npc.vel.z -= (1 + restitution) * vn * nz;
                }
              }
            }

            // Outer room wall bounds with clean bounce
            if (npc.localPos.x < minX) {
              npc.localPos.x = minX;
              if (npc.vel.x < 0) npc.vel.x = -npc.vel.x * restitution;
            } else if (npc.localPos.x > maxX) {
              npc.localPos.x = maxX;
              if (npc.vel.x > 0) npc.vel.x = -npc.vel.x * restitution;
            }
            if (npc.localPos.z < minZ) {
              npc.localPos.z = minZ;
              if (npc.vel.z < 0) npc.vel.z = -npc.vel.z * restitution;
            } else if (npc.localPos.z > maxZ) {
              npc.localPos.z = maxZ;
              if (npc.vel.z > 0) npc.vel.z = -npc.vel.z * restitution;
            }
          }
        }

        npc.vel.multiplyScalar(Math.pow(0.06, dt));
        if (npc.vel.lengthSq() < 0.01) npc.vel.set(0, 0, 0);
      }

      if (npc.state === 'ko') {
        // KO'd NPCs stay knocked out on the floor for the rest of the shift!
        npc.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(
          npc.rig.bodyPivot.rotation.x,
          -Math.PI * 0.48,
          Math.min(1, dt * 10)
        );
        npc.rig.bodyPivot.position.y = THREE.MathUtils.lerp(
          npc.rig.bodyPivot.position.y,
          0.18,
          Math.min(1, dt * 10)
        );
        npc.rig.koHaloGroup.visible = true;
        npc.rig.koHaloGroup.rotation.y += dt * 4.5;
        npc.rig.leftArmPivot.rotation.x = -0.3;
        npc.rig.rightArmPivot.rotation.x = -0.4;
        npc.rig.leftLegPivot.rotation.x = 0;
        npc.rig.rightLegPivot.rotation.x = 0;
      } else if (npc.state === 'panicking') {
        npc.panicTimer -= dt;
        npc.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(npc.rig.bodyPivot.rotation.x, 0, Math.min(1, dt * 10));
        npc.rig.bodyPivot.position.y = Math.abs(Math.sin(npc.animTime * 14)) * 0.09;
        npc.rig.leftArmPivot.rotation.x = -2.65 + Math.sin(npc.animTime * 18) * 0.42;
        npc.rig.rightArmPivot.rotation.x = -2.65 - Math.sin(npc.animTime * 18) * 0.42;
        npc.rig.leftArmPivot.rotation.z = 0.28;
        npc.rig.rightArmPivot.rotation.z = -0.28;
        npc.rig.leftLegPivot.rotation.x = Math.sin(npc.animTime * 16) * 0.35;
        npc.rig.rightLegPivot.rotation.x = -Math.sin(npc.animTime * 16) * 0.35;
        npc.rig.headGroup.rotation.y = Math.sin(npc.animTime * 15) * 0.25;

        const dx = playerPos.x - npc.localPos.x;
        const dz = playerPos.z - npc.localPos.z;
        if (dx * dx + dz * dz > 0.04) {
          npc.yaw = Math.atan2(dx, dz);
        }

        if (npc.panicTimer <= 0) {
          npc.state = 'idle';
        }
      } else {
        // Idle animations tailored by activityRole
        npc.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(npc.rig.bodyPivot.rotation.x, 0, Math.min(1, dt * 8));

        if (npc.activityRole === 'seated') {
          npc.rig.bodyPivot.position.y = -0.28;
          npc.rig.leftLegPivot.rotation.x = -1.35;
          npc.rig.rightLegPivot.rotation.x = -1.35;
          npc.rig.leftArmPivot.rotation.x = -0.55;
          npc.rig.leftArmPivot.rotation.z = 0.08;
          // Sipping coffee periodically with right hand
          const sipCycle = Math.max(0, Math.sin(npc.animTime * 1.35));
          npc.rig.rightArmPivot.rotation.x = -0.55 - sipCycle * 0.72;
          npc.rig.rightArmPivot.rotation.z = -0.15;
          npc.yaw = npc.baseYaw;
          npc.rig.headGroup.rotation.y = Math.sin(npc.animTime * 0.8) * 0.22;
        } else if (npc.activityRole === 'treadmill') {
          const runPhase = npc.animTime * 10.5;
          npc.rig.bodyPivot.position.y = 0.22 + Math.abs(Math.sin(runPhase)) * 0.1;
          npc.rig.leftLegPivot.rotation.x = Math.sin(runPhase) * 0.78;
          npc.rig.rightLegPivot.rotation.x = -Math.sin(runPhase) * 0.78;
          npc.rig.leftArmPivot.rotation.x = -Math.sin(runPhase) * 0.75 - 0.35;
          npc.rig.rightArmPivot.rotation.x = Math.sin(runPhase) * 0.75 - 0.35;
          npc.rig.leftArmPivot.rotation.z = 0.08;
          npc.rig.rightArmPivot.rotation.z = -0.08;
          npc.yaw = npc.baseYaw;
          npc.rig.headGroup.rotation.y = 0;
        } else if (npc.activityRole === 'lifting') {
          const curl = (Math.sin(npc.animTime * 3.8) + 1) * 0.5;
          npc.rig.bodyPivot.position.y = Math.sin(npc.animTime * 3.8) * 0.03;
          npc.rig.leftLegPivot.rotation.x = 0;
          npc.rig.rightLegPivot.rotation.x = 0;
          npc.rig.leftArmPivot.rotation.x = -0.25 - curl * 1.85;
          npc.rig.rightArmPivot.rotation.x = -0.25 - curl * 1.85;
          npc.rig.leftArmPivot.rotation.z = 0.12;
          npc.rig.rightArmPivot.rotation.z = -0.12;
          npc.yaw = npc.baseYaw;
          npc.rig.headGroup.rotation.y = Math.sin(npc.animTime * 1.2) * 0.15;
        } else if (npc.activityRole === 'stretching') {
          const st = Math.sin(npc.animTime * 2.6);
          npc.rig.bodyPivot.position.y = -Math.abs(st) * 0.14;
          npc.rig.leftLegPivot.rotation.x = Math.abs(st) * 0.25;
          npc.rig.rightLegPivot.rotation.x = -Math.abs(st) * 0.25;
          npc.rig.leftArmPivot.rotation.x = -2.3 + st * 0.45;
          npc.rig.rightArmPivot.rotation.x = -2.3 - st * 0.45;
          npc.rig.leftArmPivot.rotation.z = 0.25;
          npc.rig.rightArmPivot.rotation.z = -0.25;
          npc.yaw = npc.baseYaw;
          npc.rig.headGroup.rotation.y = st * 0.25;
        } else {
          // Standard standing idle / friendly wave
          npc.rig.bodyPivot.position.y = Math.sin(npc.animTime * 2.6) * 0.022;
          npc.rig.leftLegPivot.rotation.x = 0;
          npc.rig.rightLegPivot.rotation.x = 0;
          npc.rig.leftArmPivot.rotation.z = 0.06;
          npc.rig.leftArmPivot.rotation.x = Math.sin(npc.animTime * 1.8) * 0.06;

          if (npc.waveTimer > 0) {
            npc.waveTimer = Math.max(0, npc.waveTimer - dt);
            npc.rig.rightArmPivot.rotation.x = -2.45;
            npc.rig.rightArmPivot.rotation.z = -0.35 + Math.sin(npc.animTime * 12) * 0.35;
          } else {
            npc.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
              npc.rig.rightArmPivot.rotation.x,
              -Math.sin(npc.animTime * 1.8) * 0.06,
              Math.min(1, dt * 6)
            );
            npc.rig.rightArmPivot.rotation.z = -0.06;
          }

          const dx = playerPos.x - npc.localPos.x;
          const dz = playerPos.z - npc.localPos.z;
          const targetYaw = Math.atan2(dx, dz);
          const diff = Math.atan2(Math.sin(targetYaw - npc.baseYaw), Math.cos(targetYaw - npc.baseYaw));
          npc.yaw = npc.baseYaw + THREE.MathUtils.clamp(diff, -0.55, 0.55);
          npc.rig.headGroup.rotation.y = THREE.MathUtils.clamp(diff * 0.5, -0.55, 0.55);
        }
      }

      npc.rig.root.position.set(npc.localPos.x, 0, npc.localPos.z);
      npc.rig.root.rotation.y = npc.yaw;
    }
  }

  private clearCurrentRoom(): void {
    this.roomRoot.visible = false;

    this.roomRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        obj.geometry.dispose();
      }
    });

    while (this.roomRoot.children.length > 0) {
      this.roomRoot.remove(this.roomRoot.children[0]);
    }

    for (let i = 0; i < this.resources.materials.length; i++) {
      this.resources.materials[i].dispose();
    }
    for (let i = 0; i < this.resources.textures.length; i++) {
      this.resources.textures[i].dispose();
    }

    this.resources = { materials: [], textures: [] };
    this.currentShellOpts = null;
    this.wallWindowCutouts = { north: [], south: [], west: [], east: [] };
    this.stations = [];
    this.props = [];
    this.npcs = [];
    this.animatedGlows = [];
    this.scenicWindows = [];
    this.colliders = [];
    this.publicColliders = [];
    this.currentConsumedStations = {};
    this.hideSpotPos = null;
    this.hotelBellRings = 0;
    this.houseTvCanvas = null;
    this.houseTvTex = null;
    this.houseTvLight = null;
    this.houseTvMat = null;
    this.jukeboxPos = null;
    this.jukeboxToggleFn = null;
    this.jailDoorPivot = null;
    this.jailCrackedWallPos = null;
    this.jailCrackedWallCanvas = null;
    this.jailCrackedWallTex = null;
    this.jailHitWallFn = null;
    this.servoAtmRobbed = false;
    this.servoAtmPos = null;
    this.servoAtmGroup = null;
    this.servoAtmCanvas = null;
    this.servoAtmTex = null;
    this.servoAtmScreenMat = null;
    this.servoAtmCardLedMat = null;
    this.servoAtmSparkGroup = null;
    this.servoAtmSparkLight = null;
    this.servoAtmSparks = [];
    this.servoAtmShakeTimer = 0;
    this.servoAtmHitFn = null;
    this.alienTankShattered = false;
    this.alienTankBinTaken = false;
    this.alienTankBinGroup = null;
    this.alienTankGlassMesh = null;
    this.alienTankBrokenRimGroup = null;
    this.alienTankPuddleMesh = null;
    this.alienTankBubbles = [];
    this.alienTankVibrateTimer = 0;
    this.cthulhuRig = null;
    this.cthulhuLeapTimer = 0;
    this.cthulhuSnapTimer = 0;
    this.cthulhuBiteCooldown = 0;
    this.cthulhuRoarTimer = 0;
    this.cthulhuBubble = null;
    this.alienKlaxonTimer = 0;
    this.alienKlaxonLights = [];
    this.alienKlaxonBeacons = [];
    this.interiorParticles = [];
    this.droppedInteriorBin = null;
  }

  private buildRoomForDoorway(doorway: BuildingDoorway): void {
    this.clearCurrentRoom();

    const saved = this.shiftStates.get(doorway.id);
    if (saved) {
      this.currentConsumedStations = { ...saved.consumedStations };
    }

    const rng = mulberry32((doorway.seed || 1) * 7919 + 1337);
    const staticGroup = new THREE.Group();
    staticGroup.name = 'InteriorStaticShell';
    this.roomRoot.add(staticGroup);

    const dynamicGroup = new THREE.Group();
    dynamicGroup.name = 'InteriorDynamicProps';
    this.roomRoot.add(dynamicGroup);

    const npcGroup = new THREE.Group();
    npcGroup.name = 'InteriorNpcs';
    this.roomRoot.add(npcGroup);

    const kind: InteriorKind = doorway.kind;

    // Balanced, low-bloom indoor lighting
    const lightPreset = this.getLightPreset(kind);
    const hemi = new THREE.HemisphereLight(lightPreset.sky, lightPreset.ground, lightPreset.hemiIntensity);
    hemi.position.set(0, ROOM_HEIGHT, 0);
    this.roomRoot.add(hemi);

    const mainLight = new THREE.PointLight(lightPreset.mainColor, lightPreset.mainIntensity, 22, 1.35);
    mainLight.position.set(0, ROOM_HEIGHT - 0.65, -0.3);
    this.roomRoot.add(mainLight);

    switch (kind) {
      case 'servo':
        this.buildServoRoom(staticGroup, dynamicGroup, npcGroup, saved);
        break;
      case 'house':
        this.buildHouseRoom(staticGroup, dynamicGroup, npcGroup, doorway, saved, rng);
        break;
      case 'bar':
        this.buildBarRoom(staticGroup, dynamicGroup, npcGroup, saved);
        break;
      case 'cafe':
        this.buildCafeRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'gym':
        this.buildGymRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'hotel':
        this.buildHotelRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'police_lobby':
        this.buildPoliceLobbyRoom(staticGroup, dynamicGroup, npcGroup, saved);
        break;
      case 'chalet':
        this.buildChaletRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'summit_lodge':
        this.buildSummitLodgeRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'depot':
        this.buildDepotRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'alien_lab':
        this.buildAlienLabRoom(staticGroup, dynamicGroup, npcGroup, saved);
        break;
    }

    // Residential wooden front door for houses; commercial exit door elsewhere
    if (kind === 'house') {
      this.buildResidentialFrontDoor(staticGroup);
    } else {
      this.buildExitDoor(staticGroup);
    }

    // Build perimeter walls with true rectangular openings punched for every 3D shadow-box window!
    this.buildPerimeterWalls(staticGroup);

    // Restore persisted prop positions & KO'd NPCs for this building
    this.applySavedBuildingState(doorway);

    // Merge eligible static geometry into 1-3 draw calls!
    mergeStaticChildren(staticGroup, {
      castShadow: false,
      receiveShadow: true,
      freezeMatrix: true,
    });

    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.kind === 'standard') {
        mergeStaticChildren(p.group, { castShadow: false, receiveShadow: true });
      }
    }
  }

  private getLightPreset(kind: InteriorKind): {
    sky: number;
    ground: number;
    hemiIntensity: number;
    mainColor: number;
    mainIntensity: number;
  } {
    switch (kind) {
      case 'servo':
        return { sky: 0xf5efe0, ground: 0x8b959e, hemiIntensity: 0.66, mainColor: 0xfff3d6, mainIntensity: 5.4 };
      case 'bar':
        return { sky: 0xf0c299, ground: 0x452b1f, hemiIntensity: 0.52, mainColor: 0xffb370, mainIntensity: 4.8 };
      case 'cafe':
        return { sky: 0xf7ebd9, ground: 0x8f725e, hemiIntensity: 0.64, mainColor: 0xffe4bd, mainIntensity: 5.2 };
      case 'gym':
        return { sky: 0xe6edf5, ground: 0x5c6878, hemiIntensity: 0.68, mainColor: 0xf8fafc, mainIntensity: 5.5 };
      case 'hotel':
        return { sky: 0xf5e3c6, ground: 0x703434, hemiIntensity: 0.62, mainColor: 0xffdda3, mainIntensity: 5.4 };
      case 'police_lobby':
        return { sky: 0xdce6f2, ground: 0x67758a, hemiIntensity: 0.64, mainColor: 0xe8f1fc, mainIntensity: 5.2 };
      case 'chalet':
        return { sky: 0xf5dbc0, ground: 0x664028, hemiIntensity: 0.58, mainColor: 0xffcb8c, mainIntensity: 4.6 };
      case 'summit_lodge':
        return { sky: 0xf5dec5, ground: 0x633e28, hemiIntensity: 0.6, mainColor: 0xffd196, mainIntensity: 4.9 };
      case 'depot':
        return { sky: 0xebe8dc, ground: 0x6e7378, hemiIntensity: 0.66, mainColor: 0xfaf2de, mainIntensity: 5.4 };
      case 'alien_lab':
        return { sky: 0xcbe8e2, ground: 0x3b4d54, hemiIntensity: 0.64, mainColor: 0xdff5f0, mainIntensity: 5.0 };
      case 'house':
      default:
        return { sky: 0xf5ebdc, ground: 0x85715e, hemiIntensity: 0.66, mainColor: 0xffe7c2, mainIntensity: 5.2 };
    }
  }

  private buildRoomShell(staticGroup: THREE.Group, opts: RoomShellOptions): void {
    const W = ROOM_HALF_W * 2;
    const D = ROOM_HALF_D * 2;
    const H = ROOM_HEIGHT;

    // Remember shell styling so buildPerimeterWalls() can punch exact openings for 3D windows
    this.currentShellOpts = opts;

    const ceilMat = createFlatMat(this.resources, opts.ceilingColor, 0.94, 0.01);
    const beamMat = createFlatMat(this.resources, opts.beamColor, 0.84, 0.04);

    // 1. Single Seamless Textured Floor (1 quad = 2 triangles, roughness >= 0.85 so zero bloom!)
    const floorMeta = FLOOR_STYLE_META[opts.floorStyle];
    const floorTex = getFloorTexture(opts.floorStyle);
    const floorMatParams: THREE.MeshStandardMaterialParameters = {
      color: floorTex ? 0xffffff : floorMeta.fallbackColor,
      roughness: Math.max(0.85, floorMeta.roughness),
      metalness: 0.02,
    };
    if (floorTex) {
      floorMatParams.map = floorTex;
    }
    const floorMat = new THREE.MeshStandardMaterial(floorMatParams);
    this.resources.materials.push(floorMat);

    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat);
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.position.set(0, 0, 0);
    floorMesh.receiveShadow = true;
    staticGroup.add(floorMesh);

    // 2. Inward-Facing Ceiling + Beams + Gentle Fixture
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilMat);
    ceiling.position.set(0, H, 0);
    ceiling.rotation.x = Math.PI * 0.5;
    staticGroup.add(ceiling);

    for (const bz of [-3.6, 0, 3.6]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.22, 0.28), beamMat);
      beam.position.set(0, H - 0.11, bz);
      staticGroup.add(beam);
    }

    const lampShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.58, 0.2, 8),
      createFlatMat(this.resources, 0xede3cc, 0.6, 0.08, 0xffe4a0, 0.22)
    );
    lampShade.position.set(0, H - 0.34, -0.3);
    staticGroup.add(lampShade);
  }

  /**
   * Builds the four inward-facing perimeter walls with exact rectangular openings
   * punched out for every recessed 3D shadow-box window on each wall.
   */
  private buildPerimeterWalls(staticGroup: THREE.Group): void {
    const opts = this.currentShellOpts;
    if (!opts) return;

    const W = ROOM_HALF_W * 2;
    const D = ROOM_HALF_D * 2;
    const H = ROOM_HEIGHT;

    const wallMat = createFlatMat(this.resources, opts.wallColor, 0.9, 0.02);
    const wainscotMat = createFlatMat(this.resources, opts.wainscotColor, 0.86, 0.03);
    const trimMat = createFlatMat(this.resources, opts.trimColor, 0.8, 0.04);

    const addWallWithCutouts = (
      side: WallSide,
      wallW: number,
      px: number,
      pz: number,
      rotY: number
    ): void => {
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const inX = sinR * 0.015;
      const inZ = cosR * 0.015;

      const placePanel = (
        u0: number,
        u1: number,
        y0: number,
        y1: number,
        mat: THREE.MeshStandardMaterial,
        inwardOffset = 0
      ): void => {
        const pw = u1 - u0;
        const ph = y1 - y0;
        if (pw <= 0.005 || ph <= 0.005) return;
        const uc = (u0 + u1) * 0.5;
        const yc = (y0 + y1) * 0.5;
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
        mesh.position.set(
          px + uc * cosR + sinR * inwardOffset,
          yc,
          pz - uc * sinR + cosR * inwardOffset
        );
        mesh.rotation.y = rotY;
        staticGroup.add(mesh);
      };

      const cutouts = [...this.wallWindowCutouts[side]].sort((a, b) => a.u0 - b.u0);
      const halfW = wallW * 0.5;
      let cursor = -halfW;

      for (let i = 0; i < cutouts.length; i++) {
        const c = cutouts[i];
        const cu0 = Math.max(-halfW, c.u0);
        const cu1 = Math.min(halfW, c.u1);
        const cy0 = Math.max(0, c.y0);
        const cy1 = Math.min(H, c.y1);
        if (cu1 <= cu0 || cy1 <= cy0) continue;

        if (cu0 > cursor) {
          placePanel(cursor, cu0, 0, H, wallMat, 0);
        }
        // Header strip above window opening & spandrel below opening
        placePanel(cu0, cu1, cy1, H, wallMat, 0);
        placePanel(cu0, cu1, 0, cy0, wallMat, 0);
        cursor = Math.max(cursor, cu1);
      }
      if (cursor < halfW) {
        placePanel(cursor, halfW, 0, H, wallMat, 0);
      }

      // Wainscot, baseboard & dado trim (all windows sit above y = 1.25m)
      const wainscot = new THREE.Mesh(new THREE.PlaneGeometry(wallW, 1.12), wainscotMat);
      wainscot.position.set(px + inX, 0.56, pz + inZ);
      wainscot.rotation.y = rotY;
      staticGroup.add(wainscot);

      const baseStrip = new THREE.Mesh(new THREE.PlaneGeometry(wallW, 0.16), trimMat);
      baseStrip.position.set(px + inX * 1.8, 0.08, pz + inZ * 1.8);
      baseStrip.rotation.y = rotY;
      const dadoStrip = new THREE.Mesh(new THREE.PlaneGeometry(wallW, 0.09), trimMat);
      dadoStrip.position.set(px + inX * 1.8, 1.13, pz + inZ * 1.8);
      dadoStrip.rotation.y = rotY;
      staticGroup.add(baseStrip, dadoStrip);
    };

    addWallWithCutouts('north', W, 0, -ROOM_HALF_D, 0);
    addWallWithCutouts('south', W, 0, ROOM_HALF_D, Math.PI);
    addWallWithCutouts('west', D, -ROOM_HALF_W, 0, Math.PI * 0.5);
    addWallWithCutouts('east', D, ROOM_HALF_W, 0, -Math.PI * 0.5);
  }

  /**
   * Builds a crisp framed window in a real-thickness wall opening (~0.16m jambs ONLY —
   * zero boxy shadow-box walls or dark ceiling!) looking straight out onto a wide, tall
   * open exterior sky backdrop (14m × 9m at 3.8m outside) with free-floating 3D exterior
   * parallax layers (sun/moon & clouds at 3.4m, distant horizon silhouettes at 2.6m, and
   * mid/foreground 3D neighborhood props at 1.4m outside)!
   */
  private buildScenicWindow(
    staticGroup: THREE.Group,
    width: number,
    height: number,
    pos: [number, number, number],
    rotY: number,
    frameColor = 0x5c3a21,
    frosted = false,
    forceNeighborhood?: NeighborhoodId
  ): void {
    const effectiveNeighborhood = forceNeighborhood ?? this.neighborhoodId;
    const isArea51 = effectiveNeighborhood === 'area51';
    // Identify perimeter wall & register rectangular opening cutout
    let wallSide: WallSide = 'north';
    let uCenter = pos[0];
    let wx = pos[0];
    const wy = pos[1];
    let wz = pos[2];

    if (Math.abs(rotY) < 0.25) {
      wallSide = 'north';
      uCenter = pos[0];
      wz = -ROOM_HALF_D;
    } else if (Math.abs(Math.abs(rotY) - Math.PI) < 0.25) {
      wallSide = 'south';
      uCenter = -pos[0];
      wz = ROOM_HALF_D;
    } else if (rotY > 0) {
      wallSide = 'west';
      uCenter = -pos[2];
      wx = -ROOM_HALF_W;
    } else {
      wallSide = 'east';
      uCenter = pos[2];
      wx = ROOM_HALF_W;
    }

    const sameWallIdx = this.wallWindowCutouts[wallSide].length;
    this.wallWindowCutouts[wallSide].push({
      u0: uCenter - width * 0.5,
      u1: uCenter + width * 0.5,
      y0: wy - height * 0.5,
      y1: wy + height * 0.5,
    });

    const winGroup = new THREE.Group();
    winGroup.position.set(wx, wy, wz);
    winGroup.rotation.y = rotY;

    const wallDepth = 0.16;
    const barThick = 0.1;
    const frameDepth = 0.12;
    const jambColor = this.currentShellOpts ? this.currentShellOpts.wallColor : frameColor;

    // 1. Crisp Outer Frame, Raised Sill & Cross Mullions (flush in punched wall opening)
    winGroup.add(
      this.makeBox(width + barThick * 2, barThick, frameDepth, frameColor, 0, height * 0.5 + barThick * 0.35, 0.025)
    );
    winGroup.add(
      this.makeBox(
        width + barThick * 2.5,
        barThick * 1.25,
        frameDepth + 0.1,
        frameColor,
        0,
        -height * 0.5 - barThick * 0.45,
        0.055
      )
    );
    winGroup.add(
      this.makeBox(barThick, height, frameDepth, frameColor, -width * 0.5 - barThick * 0.35, 0, 0.025)
    );
    winGroup.add(
      this.makeBox(barThick, height, frameDepth, frameColor, width * 0.5 + barThick * 0.35, 0, 0.025)
    );
    // Cross mullions
    winGroup.add(this.makeBox(0.055, height, 0.05, frameColor, 0, 0, 0.02));
    winGroup.add(this.makeBox(width, 0.055, 0.05, frameColor, 0, 0.04, 0.02));

    // 2. Shallow Real-Wall-Thickness Jambs (~0.16m ONLY — ZERO 0.85m tunnel walls or ceiling!)
    const jambMat = createFlatMat(this.resources, jambColor, 0.88, 0.03);
    const leftJamb = new THREE.Mesh(new THREE.PlaneGeometry(wallDepth, height), jambMat);
    leftJamb.position.set(-width * 0.5, 0, -wallDepth * 0.5);
    leftJamb.rotation.y = Math.PI * 0.5;
    winGroup.add(leftJamb);

    const rightJamb = new THREE.Mesh(new THREE.PlaneGeometry(wallDepth, height), jambMat);
    rightJamb.position.set(width * 0.5, 0, -wallDepth * 0.5);
    rightJamb.rotation.y = -Math.PI * 0.5;
    winGroup.add(rightJamb);

    const topSoffit = new THREE.Mesh(new THREE.PlaneGeometry(width, wallDepth), jambMat);
    topSoffit.position.set(0, height * 0.5, -wallDepth * 0.5);
    topSoffit.rotation.x = Math.PI * 0.5;
    winGroup.add(topSoffit);

    const bottomReveal = new THREE.Mesh(new THREE.PlaneGeometry(width, wallDepth), jambMat);
    bottomReveal.position.set(0, -height * 0.5, -wallDepth * 0.5);
    bottomReveal.rotation.x = -Math.PI * 0.5;
    winGroup.add(bottomReveal);

    // 3. Thin Translucent Glass Pane seated inside the wall opening
    const glassMat = new THREE.MeshStandardMaterial({
      color: frosted ? 0xdbeafe : 0xe0f2fe,
      transparent: true,
      opacity: frosted ? 0.42 : 0.12,
      roughness: frosted ? 0.5 : 0.1,
      metalness: 0.08,
      depthWrite: false,
    });
    this.resources.materials.push(glassMat);
    const glassPane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), glassMat);
    glassPane.position.set(0, 0, -0.02);
    winGroup.add(glassPane);

    // 4. OPEN-SKY EXTERIOR BACKDROP & FREE-FLOATING 3D PARALLAX LAYERS (no box!)
    // Tiny per-window depth jitter on shared walls prevents any coplanar z-fighting
    const zJitter = sameWallIdx * 0.04;
    const backdropZ = -3.8 - zJitter;
    const skyPropZ = -3.4 - zJitter;
    const distantZ = -2.6 - zJitter;
    const foreZ = -1.4 - zJitter;

    const horizonY = 1.55 - wy;
    const foreGroundY = 1.32 - wy;
    const skyCenterY = 2.4 - wy;

    const windowBackdrop = new THREE.Group();
    windowBackdrop.name = 'windowBackdrop';
    winGroup.add(windowBackdrop);

    // 4a. WIDE, TALL Open Exterior Sky Backdrop (14m wide × 9m tall at 3.8m outside!)
    const skyPair = createCanvasTexture(256, 256, () => {}, this.resources);
    const skyEmissiveHex = isArea51
      ? this.timeOfDay === 'day'
        ? 0xd4b87a
        : this.timeOfDay === 'sunset'
        ? 0xe85d4a
        : 0x16a34a
      : this.timeOfDay === 'day'
      ? 0x93c5fd
      : this.timeOfDay === 'sunset'
      ? 0xf59e0b
      : 0x1e3a5f;
    const skyEmissiveInt = isArea51
      ? this.timeOfDay === 'day'
        ? 0.24
        : this.timeOfDay === 'sunset'
        ? 0.25
        : 0.2
      : this.timeOfDay === 'day'
      ? 0.28
      : this.timeOfDay === 'sunset'
      ? 0.24
      : 0.14;
    const fallbackSkyHex = isArea51
      ? this.timeOfDay === 'day'
        ? 0x9bc8c4
        : this.timeOfDay === 'sunset'
        ? 0xc94f4a
        : 0x0e2a24
      : this.timeOfDay === 'day'
      ? 0x7ec0ee
      : this.timeOfDay === 'sunset'
      ? 0xd97742
      : 0x111f3b;

    let skyMat: THREE.MeshStandardMaterial;
    if (skyPair) {
      paintShadowBoxSkyCanvas(skyPair.canvas, this.timeOfDay, effectiveNeighborhood);
      skyPair.tex.needsUpdate = true;
      skyMat = createSignMat(this.resources, skyPair.tex, fallbackSkyHex, skyEmissiveHex, skyEmissiveInt);
    } else {
      skyMat = createFlatMat(this.resources, fallbackSkyHex, 0.9, 0.0, skyEmissiveHex, skyEmissiveInt);
    }
    skyMat.roughness = 0.96;
    skyMat.metalness = 0.0;
    skyMat.fog = false;

    const skyPlane = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), skyMat);
    skyPlane.position.set(0, skyCenterY, backdropZ);
    windowBackdrop.add(skyPlane);

    // 4b. Glowing Sun / Moon & Soft 3D Clouds high in the open sky at 3.4m outside!
    const sunCol = isArea51
      ? this.timeOfDay === 'day'
        ? 0xfff5c0
        : this.timeOfDay === 'sunset'
        ? 0xffb347
        : 0xd8f5e5
      : this.timeOfDay === 'day'
      ? 0xfef3c7
      : this.timeOfDay === 'sunset'
      ? 0xfcd34d
      : 0xe2e8f0;
    const sunEmissive = isArea51
      ? this.timeOfDay === 'day'
        ? 0xfde047
        : this.timeOfDay === 'sunset'
        ? 0xf97316
        : 0x86efac
      : this.timeOfDay === 'day'
      ? 0xfde68a
      : this.timeOfDay === 'sunset'
      ? 0xf59e0b
      : 0xcbd5e1;
    const sunEmissiveInt =
      this.timeOfDay === 'day' ? 0.55 : this.timeOfDay === 'sunset' ? 0.62 : 0.48;
    const sunMat = createFlatMat(this.resources, sunCol, 0.4, 0.0, sunEmissive, sunEmissiveInt);
    sunMat.fog = false;

    const sunOffsetY =
      this.timeOfDay === 'sunset' ? 0.72 : this.timeOfDay === 'night' ? 2.15 : 2.35;
    const sunMesh = new THREE.Mesh(new THREE.CircleGeometry(0.58, 18), sunMat);
    sunMesh.position.set(1.55, horizonY + sunOffsetY, skyPropZ);
    windowBackdrop.add(sunMesh);

    const cloudCol =
      this.timeOfDay === 'day'
        ? 0xf8fafc
        : this.timeOfDay === 'sunset'
        ? 0xfdba74
        : isArea51
        ? 0x1e3f35
        : 0x24344d;
    const cloudEmissive =
      this.timeOfDay === 'day'
        ? 0xe2e8f0
        : this.timeOfDay === 'sunset'
        ? 0xfb923c
        : isArea51
        ? 0x15803d
        : 0x1e293b;
    const cloudEmissiveInt =
      this.timeOfDay === 'day' ? 0.22 : this.timeOfDay === 'sunset' ? 0.24 : 0.1;
    const cloudMat = new THREE.MeshStandardMaterial({
      color: cloudCol,
      emissive: cloudEmissive,
      emissiveIntensity: cloudEmissiveInt,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
      transparent: true,
      opacity: 0.92,
      fog: false,
    });
    this.resources.materials.push(cloudMat);

    const addSkyCloud = (cx: number, cy: number, scale: number): void => {
      const puffs: readonly [number, number, number, number][] = [
        [0, 0.06, 0, 0.42],
        [-0.44, -0.02, 0.03, 0.32],
        [0.46, -0.04, 0.02, 0.34],
        [0.18, 0.16, -0.02, 0.28],
      ];
      for (const [ox, oy, oz, r] of puffs) {
        const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(r * scale, 0), cloudMat);
        puff.scale.set(1.35, 0.72, 0.48);
        puff.position.set(cx + ox * scale, cy + oy * scale, skyPropZ + 0.06 + oz);
        windowBackdrop.add(puff);
      }
    };
    addSkyCloud(-3.3, horizonY + 2.1, 1.15);
    addSkyCloud(-0.85, horizonY + 2.55, 1.0);
    addSkyCloud(2.9, horizonY + 1.85, 1.1);
    addSkyCloud(0.55, horizonY + 1.65, 0.8);

    this.scenicWindows.push({
      skyMat,
      skyCanvas: skyPair?.canvas ?? null,
      skyTex: skyPair?.tex ?? null,
      sunMesh,
      sunMat,
      cloudMat,
      horizonY,
      forceNeighborhood,
    });

    // 4c. DISTANT HORIZON STRIP & 3D SILHOUETTES at 2.6m outside + MID/FOREGROUND 3D PROPS at 1.4m outside!
    if (effectiveNeighborhood === 'bayside') {
      // Distant Layer (2.6m outside): Wide sparkling turquoise ocean apron + headland + distant sailboats!
      windowBackdrop.add(
        this.makeBox(12.2, 3.6, 0.22, 0x1ca3b8, 0, horizonY - 1.76, distantZ, 0.72, 0.04)
      );
      // White-aqua wave crests across the open bay
      for (let wIdx = 0; wIdx < 6; wIdx++) {
        const wxWave = -4.2 + wIdx * 1.68;
        const wyWave = horizonY - 0.18 - (wIdx % 2) * 0.22;
        windowBackdrop.add(
          this.makeBox(0.85, 0.05, 0.08, 0xd8f3fc, wxWave, wyWave, distantZ + 0.14, 0.75, 0.02)
        );
      }
      // Distant coastal headland silhouette on the left
      const headland = new THREE.Mesh(
        new THREE.ConeGeometry(2.1, 1.15, 6),
        createFlatMat(this.resources, 0x3b6e56, 0.9, 0.02)
      );
      headland.scale.set(1.3, 1.0, 0.35);
      headland.position.set(-3.1, horizonY + 0.42, distantZ - 0.12);
      windowBackdrop.add(headland);

      // Distant 3D Sailboats gliding along the horizon
      const addSailboat = (bx: number, scale: number, sailHex: number): void => {
        const by = horizonY + 0.04;
        const bz = distantZ + 0.14;
        windowBackdrop.add(this.makeBox(0.54 * scale, 0.12 * scale, 0.16 * scale, 0xf1f5f9, bx, by, bz));
        windowBackdrop.add(this.makeCyl(0.015 * scale, 0.015 * scale, 0.68 * scale, 0x78350f, bx, by + 0.38 * scale, bz, 5));
        const sail = new THREE.Mesh(
          new THREE.ConeGeometry(0.24 * scale, 0.58 * scale, 3),
          createFlatMat(this.resources, sailHex, 0.85, 0.02)
        );
        sail.scale.set(1.0, 1.0, 0.22);
        sail.position.set(bx + 0.08 * scale, by + 0.39 * scale, bz + 0.02);
        windowBackdrop.add(sail);
      };
      addSailboat(-0.7, 1.05, 0xffffff);
      addSailboat(1.35, 0.85, 0xfef3c7);
      addSailboat(3.15, 0.95, 0xfecaca);

      // Mid/Foreground Layer (1.4m outside): Golden sandy beach + graceful 3D palm trees!
      windowBackdrop.add(
        this.makeBox(10.5, 3.2, 0.22, 0xdcb97a, 0, foreGroundY - 1.56, foreZ - 0.05, 0.92, 0.01)
      );

      const addExteriorPalm = (px: number, lean: number, palmH: number, pz: number): void => {
        const trunk = this.makeCyl(0.065, 0.1, palmH, 0x784b28, px, foreGroundY + palmH * 0.48, pz, 6);
        trunk.rotation.z = lean;
        windowBackdrop.add(trunk);
        const topX = px - Math.sin(lean) * palmH * 0.48;
        const topY = foreGroundY + palmH * 0.94;
        for (let f = 0; f < 5; f++) {
          const ang = -2.1 + f * 1.05;
          const frond = this.makeBox(
            0.78,
            0.07,
            0.22,
            f % 2 === 0 ? 0x2a7a42 : 0x388e4c,
            topX + Math.cos(ang) * 0.36,
            topY + Math.sin(ang) * 0.14,
            pz + 0.04
          );
          frond.rotation.z = ang * 0.42;
          frond.rotation.y = (f - 2) * 0.25;
          windowBackdrop.add(frond);
        }
      };
      addExteriorPalm(-2.8, -0.14, 1.95, foreZ);
      addExteriorPalm(-1.35, -0.1, 1.65, foreZ - 0.06);
      addExteriorPalm(1.45, 0.12, 1.72, foreZ - 0.04);
      addExteriorPalm(2.95, 0.16, 2.0, foreZ);
    } else if (effectiveNeighborhood === 'alpine') {
      // Distant Layer (2.6m outside): Snowy valley floor + towering 3D snow-capped Alpine peaks!
      windowBackdrop.add(
        this.makeBox(12.2, 3.6, 0.22, 0xd8e6f2, 0, horizonY - 1.76, distantZ, 0.9, 0.01)
      );

      const addPeak = (px: number, radius: number, peakH: number, pz: number, rockHex: number): void => {
        const rock = new THREE.Mesh(
          new THREE.ConeGeometry(radius, peakH, 5),
          createFlatMat(this.resources, rockHex, 0.88, 0.03)
        );
        rock.scale.set(1.0, 1.0, 0.42);
        rock.position.set(px, horizonY + peakH * 0.46, pz);
        windowBackdrop.add(rock);

        const capH = peakH * 0.4;
        const cap = new THREE.Mesh(
          new THREE.ConeGeometry(radius * 0.41, capH, 5),
          createFlatMat(this.resources, 0xf1f5f9, 0.85, 0.02)
        );
        cap.scale.set(1.0, 1.0, 0.43);
        cap.position.set(px, horizonY + peakH * 0.96 - capH * 0.48, pz + 0.02);
        windowBackdrop.add(cap);
      };
      addPeak(-3.9, 1.85, 2.15, distantZ - 0.1, 0x5c728a);
      addPeak(-1.7, 2.05, 2.45, distantZ, 0x4c6178);
      addPeak(0.45, 1.55, 1.8, distantZ + 0.08, 0x6b8199);
      addPeak(2.35, 2.15, 2.55, distantZ - 0.05, 0x485d73);
      addPeak(4.3, 1.7, 1.95, distantZ - 0.12, 0x5c728a);

      // Mid/Foreground Layer (1.4m outside): Snowy slope + layered 3D snowy pine trees!
      windowBackdrop.add(
        this.makeBox(10.5, 3.2, 0.22, 0xe6eff8, 0, foreGroundY - 1.56, foreZ - 0.05, 0.9, 0.01)
      );

      const addSnowyPine = (px: number, pineH: number, pz: number): void => {
        windowBackdrop.add(this.makeCyl(0.06, 0.08, pineH * 0.26, 0x5c3a21, px, foreGroundY + pineH * 0.12, pz, 6));
        const lower = new THREE.Mesh(
          new THREE.ConeGeometry(0.42, pineH * 0.56, 6),
          createFlatMat(this.resources, 0x1d523b, 0.88, 0.02)
        );
        lower.position.set(px, foreGroundY + pineH * 0.42, pz);
        windowBackdrop.add(lower);

        const upper = new THREE.Mesh(
          new THREE.ConeGeometry(0.32, pineH * 0.46, 6),
          createFlatMat(this.resources, 0x246649, 0.88, 0.02)
        );
        upper.position.set(px, foreGroundY + pineH * 0.72, pz);
        windowBackdrop.add(upper);

        const snowTip = new THREE.Mesh(
          new THREE.ConeGeometry(0.2, pineH * 0.25, 6),
          createFlatMat(this.resources, 0xf1f5f9, 0.85, 0.02)
        );
        snowTip.position.set(px, foreGroundY + pineH * 0.92, pz);
        windowBackdrop.add(snowTip);
      };
      addSnowyPine(-3.3, 1.75, foreZ);
      addSnowyPine(-1.9, 1.4, foreZ - 0.08);
      addSnowyPine(-0.85, 1.15, foreZ - 0.16);
      addSnowyPine(1.2, 1.25, foreZ - 0.12);
      addSnowyPine(2.3, 1.55, foreZ - 0.05);
      addSnowyPine(3.5, 1.85, foreZ);
    } else if (effectiveNeighborhood === 'area51') {
      // Distant Layer (2.6m outside): Nevada desert basin + 3D flat-topped red mesas / desert buttes!
      windowBackdrop.add(
        this.makeBox(12.2, 3.6, 0.22, 0xc98b4d, 0, horizonY - 1.76, distantZ, 0.92, 0.01)
      );

      const addRedMesa = (
        mx: number,
        topR: number,
        botR: number,
        mesaH: number,
        mz: number,
        rockHex: number,
        capHex: number
      ): void => {
        const slope = new THREE.Mesh(
          new THREE.CylinderGeometry(topR, botR, mesaH, 6),
          createFlatMat(this.resources, rockHex, 0.9, 0.02)
        );
        slope.scale.set(1.3, 1.0, 0.36);
        slope.position.set(mx, horizonY + mesaH * 0.46, mz);
        windowBackdrop.add(slope);

        const capH = Math.max(0.14, mesaH * 0.18);
        const cap = new THREE.Mesh(
          new THREE.CylinderGeometry(topR * 1.02, topR * 1.07, capH, 6),
          createFlatMat(this.resources, capHex, 0.88, 0.02)
        );
        cap.scale.set(1.3, 1.0, 0.37);
        cap.position.set(mx, horizonY + mesaH * 0.94 - capH * 0.35, mz + 0.02);
        windowBackdrop.add(cap);
      };

      addRedMesa(-3.6, 0.82, 1.45, 1.55, distantZ - 0.08, 0xb24a2b, 0xc9623b);
      addRedMesa(-1.25, 0.62, 1.12, 1.2, distantZ + 0.04, 0xc45c36, 0xd47148);
      addRedMesa(1.45, 0.95, 1.65, 1.75, distantZ - 0.04, 0x993a20, 0xb54e30);
      addRedMesa(3.9, 0.72, 1.32, 1.38, distantZ - 0.1, 0xb24a2b, 0xc9623b);

      // Mid/Foreground Layer (1.4m outside): Desert sand ridge + 3D saguaro cacti + hovering UFO!
      windowBackdrop.add(
        this.makeBox(10.5, 3.2, 0.22, 0xdcb06d, 0, foreGroundY - 1.56, foreZ - 0.05, 0.92, 0.01)
      );

      const addExteriorSaguaro = (cx: number, cactusH: number, cz: number): void => {
        const cCol = 0x2f7039;
        windowBackdrop.add(this.makeCyl(0.09, 0.11, cactusH, cCol, cx, foreGroundY + cactusH * 0.5, cz, 6));
        windowBackdrop.add(this.makeBox(0.28, 0.1, 0.1, cCol, cx - 0.16, foreGroundY + cactusH * 0.54, cz));
        windowBackdrop.add(
          this.makeCyl(0.065, 0.072, cactusH * 0.34, cCol, cx - 0.27, foreGroundY + cactusH * 0.68, cz, 6)
        );
        windowBackdrop.add(this.makeBox(0.26, 0.1, 0.1, cCol, cx + 0.15, foreGroundY + cactusH * 0.42, cz));
        windowBackdrop.add(
          this.makeCyl(0.065, 0.072, cactusH * 0.28, cCol, cx + 0.25, foreGroundY + cactusH * 0.54, cz, 6)
        );
      };
      addExteriorSaguaro(-2.85, 1.5, foreZ);
      addExteriorSaguaro(-1.25, 1.15, foreZ - 0.08);
      addExteriorSaguaro(1.35, 1.25, foreZ - 0.06);
      addExteriorSaguaro(2.95, 1.48, foreZ);

      // Hovering metallic 3D UFO saucer with glowing green dome & underside tractor ring!
      const ufoX = -0.55;
      const ufoY = horizonY + 1.18;
      const ufoZ = foreZ - 0.05;
      windowBackdrop.add(this.makeCyl(0.32, 0.56, 0.13, 0x94a3b8, ufoX, ufoY, ufoZ, 12, 0.3, 0.78));
      windowBackdrop.add(this.makeCyl(0.56, 0.28, 0.1, 0x64748b, ufoX, ufoY - 0.1, ufoZ, 12, 0.35, 0.72));
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
        createFlatMat(this.resources, 0x86efac, 0.25, 0.2, 0x22c55e, 0.48)
      );
      dome.position.set(ufoX, ufoY + 0.06, ufoZ);
      windowBackdrop.add(dome);
      windowBackdrop.add(
        this.makeCyl(0.26, 0.2, 0.06, 0x4ade80, ufoX, ufoY - 0.17, ufoZ, 10, 0.3, 0.05, 0x22c55e, 0.72)
      );
    } else {
      // Sunnyvale:
      // Distant Layer (2.6m outside): Rolling green hills + neighbour rooftops!
      windowBackdrop.add(
        this.makeBox(12.2, 3.6, 0.22, 0x57944b, 0, horizonY - 1.76, distantZ, 0.9, 0.01)
      );

      const addHill = (hx: number, rx: number, ry: number, hz: number, hex: number): void => {
        const hill = new THREE.Mesh(
          new THREE.ConeGeometry(rx, ry, 7),
          createFlatMat(this.resources, hex, 0.9, 0.02)
        );
        hill.scale.set(1.35, 1.0, 0.32);
        hill.position.set(hx, horizonY + ry * 0.44, hz);
        windowBackdrop.add(hill);
      };
      addHill(-3.6, 2.0, 1.3, distantZ - 0.1, 0x5b9e56);
      addHill(-1.1, 1.75, 1.1, distantZ - 0.04, 0x498746);
      addHill(1.65, 2.1, 1.4, distantZ - 0.08, 0x549650);
      addHill(4.0, 1.85, 1.18, distantZ - 0.12, 0x498746);

      // Neighbour suburban rooftops & chimneys nestled along the horizon
      const addNeighbourHouse = (hx: number, wallHex: number, roofHex: number, hz: number): void => {
        windowBackdrop.add(this.makeBox(1.15, 0.65, 0.55, wallHex, hx, horizonY + 0.32, hz));
        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(0.92, 0.52, 4),
          createFlatMat(this.resources, roofHex, 0.86, 0.02)
        );
        roof.rotation.y = Math.PI * 0.25;
        roof.position.set(hx, horizonY + 0.9, hz);
        windowBackdrop.add(roof);
        windowBackdrop.add(this.makeBox(0.14, 0.32, 0.14, 0x7c3a21, hx + 0.3, horizonY + 0.96, hz - 0.06));
        windowBackdrop.add(this.makeBox(0.2, 0.2, 0.05, 0x93c5fd, hx - 0.24, horizonY + 0.38, hz + 0.28));
        windowBackdrop.add(this.makeBox(0.2, 0.2, 0.05, 0x93c5fd, hx + 0.24, horizonY + 0.38, hz + 0.28));
      };
      addNeighbourHouse(-2.1, 0xd8c3a5, 0x9a3412, distantZ + 0.12);
      addNeighbourHouse(0.65, 0xe2d5c0, 0x475569, distantZ + 0.14);
      addNeighbourHouse(2.95, 0xd4b696, 0x9a3412, distantZ + 0.1);

      // Mid/Foreground Layer (1.4m outside): Sunlit lawn + crisp white picket fence + leafy trees!
      windowBackdrop.add(
        this.makeBox(10.5, 3.2, 0.22, 0x4f8a45, 0, foreGroundY - 1.56, foreZ - 0.05, 0.9, 0.01)
      );

      // White wooden picket fence spanning cleanly across the yard
      const fenceY = foreGroundY + 0.36;
      windowBackdrop.add(this.makeBox(8.6, 0.07, 0.05, 0xf1f5f9, 0, fenceY - 0.14, foreZ + 0.04));
      windowBackdrop.add(this.makeBox(8.6, 0.07, 0.05, 0xf1f5f9, 0, fenceY + 0.16, foreZ + 0.04));
      for (let fx = -4.0; fx <= 4.01; fx += 0.32) {
        windowBackdrop.add(this.makeBox(0.11, 0.72, 0.045, 0xf8fafc, fx, fenceY, foreZ + 0.07));
      }

      // Leafy 3D eucalyptus & garden trees framing the suburban view
      const addLeafyTree = (tx: number, treeH: number, canopyHex: number, tz: number): void => {
        windowBackdrop.add(
          this.makeCyl(0.07, 0.1, treeH * 0.62, 0x78563c, tx, foreGroundY + treeH * 0.31, tz, 6)
        );
        const canopyMain = new THREE.Mesh(
          new THREE.DodecahedronGeometry(treeH * 0.34, 0),
          createFlatMat(this.resources, canopyHex, 0.88, 0.02)
        );
        canopyMain.scale.set(1.12, 0.92, 0.78);
        canopyMain.position.set(tx, foreGroundY + treeH * 0.74, tz);
        windowBackdrop.add(canopyMain);

        const canopySub = new THREE.Mesh(
          new THREE.DodecahedronGeometry(treeH * 0.24, 0),
          createFlatMat(this.resources, 0x4b9150, 0.88, 0.02)
        );
        canopySub.position.set(tx + 0.26, foreGroundY + treeH * 0.64, tz + 0.06);
        windowBackdrop.add(canopySub);
      };
      addLeafyTree(-3.0, 1.85, 0x3b7a4b, foreZ - 0.14);
      addLeafyTree(-1.35, 1.55, 0x438748, foreZ - 0.18);
      addLeafyTree(1.6, 1.65, 0x3b7a4b, foreZ - 0.16);
      addLeafyTree(3.2, 1.9, 0x367346, foreZ - 0.14);
    }

    staticGroup.add(winGroup);
  }

  private buildExitDoor(staticGroup: THREE.Group): void {
    const zDoor = ROOM_HALF_D - 0.03;

    const frameMat = createFlatMat(this.resources, 0x1e293b, 0.72, 0.18);
    const doorMat = createFlatMat(this.resources, 0x475569, 0.78, 0.12);
    const handleMat = createFlatMat(this.resources, 0xd4a017, 0.35, 0.75);

    const doorFrame = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 2.75), frameMat);
    doorFrame.position.set(0, 1.375, zDoor);
    doorFrame.rotation.y = Math.PI;
    staticGroup.add(doorFrame);

    const doorLeaf = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 2.55), doorMat);
    doorLeaf.position.set(0, 1.275, zDoor - 0.02);
    doorLeaf.rotation.y = Math.PI;
    staticGroup.add(doorLeaf);

    const doorWindow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.95),
      createFlatMat(this.resources, 0x7dd3fc, 0.35, 0.08, 0x38bdf8, 0.18)
    );
    doorWindow.position.set(0, 1.82, zDoor - 0.035);
    doorWindow.rotation.y = Math.PI;
    staticGroup.add(doorWindow);

    const pushBar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.06), handleMat);
    pushBar.position.set(0, 1.05, zDoor - 0.05);
    staticGroup.add(pushBar);

    const exitTex = makeSignTexture(
      256,
      96,
      {
        bgColor: '#064e3b',
        borderColor: '#34d399',
        borderWidth: 8,
        lines: [{ text: 'EXIT', color: '#ecfdf5', maxFontPx: 44 }],
      },
      this.resources
    );
    const exitSign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 0.52),
      createSignMat(this.resources, exitTex, 0x10b981, 0x34d399, 0.25)
    );
    exitSign.position.set(0, 3.12, zDoor - 0.03);
    exitSign.rotation.y = Math.PI;
    staticGroup.add(exitSign);

    const matMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.25, 0.03, 1.0),
      createFlatMat(this.resources, 0x1e6b52, 0.9, 0.02)
    );
    matMesh.position.set(0, 0.015, ROOM_HALF_D - 0.72);
    staticGroup.add(matMesh);
  }

  /**
   * Warm wooden residential front door for Houses (or olive-steel military quarters door in Area 51).
   */
  private buildResidentialFrontDoor(staticGroup: THREE.Group): void {
    const zDoor = ROOM_HALF_D - 0.03;
    const isArea51 = this.neighborhoodId === 'area51';

    const trimMat = createFlatMat(this.resources, isArea51 ? 0x374151 : 0xf3ead8, 0.78, isArea51 ? 0.35 : 0.03);
    const woodMat = createFlatMat(this.resources, isArea51 ? 0x4b5740 : 0x7c4420, 0.72, isArea51 ? 0.32 : 0.04);
    const panelMat = createFlatMat(this.resources, isArea51 ? 0x394331 : 0x623417, 0.74, isArea51 ? 0.35 : 0.04);
    const brassMat = createFlatMat(this.resources, isArea51 ? 0xcbd5e1 : 0xd4a017, 0.3, 0.8);

    // Timber / steel architrave frame
    const frame = new THREE.Mesh(new THREE.PlaneGeometry(1.92, 2.62), trimMat);
    frame.position.set(0, 1.31, zDoor);
    frame.rotation.y = Math.PI;
    staticGroup.add(frame);

    // Solid wooden / steel door leaf
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 2.44), woodMat);
    leaf.position.set(0, 1.22, zDoor - 0.02);
    leaf.rotation.y = Math.PI;
    staticGroup.add(leaf);

    // 4 recessed decorative panels
    for (const px of [-0.36, 0.36]) {
      for (const py of [0.68, 1.72]) {
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.76), panelMat);
        panel.position.set(px, py, zDoor - 0.032);
        panel.rotation.y = Math.PI;
        staticGroup.add(panel);
      }
    }

    // Doorknob / heavy steel lever
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), brassMat);
    knob.position.set(-0.62, 1.12, zDoor - 0.09);
    staticGroup.add(knob);

    // Welcome mat on floor
    const matMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.03, 0.92),
      createFlatMat(this.resources, isArea51 ? 0x3b4236 : 0xa87c4f, 0.94, 0.01)
    );
    matMesh.position.set(0, 0.015, ROOM_HALF_D - 0.68);
    staticGroup.add(matMesh);
    const matBorder = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, 0.034, 0.72),
      createFlatMat(this.resources, isArea51 ? 0xd4a017 : 0x7c4a26, 0.94, 0.01)
    );
    matBorder.position.set(0, 0.017, ROOM_HALF_D - 0.68);
    staticGroup.add(matBorder);
  }

  private addWallBanner(
    staticGroup: THREE.Group,
    width: number,
    height: number,
    pos: [number, number, number],
    rotY: number,
    bgColor: string,
    borderColor: string,
    title: string,
    subtitle: string,
    emissiveHex = 0x000000,
    emissiveIntensity = 0,
    titleColor?: string,
    subtitleColor?: string
  ): THREE.Mesh {
    const lightBg = isHexLight(bgColor);
    const resolvedTitleColor = titleColor ?? (lightBg ? '#1c1917' : '#f8fafc');
    const resolvedSubColor = subtitleColor ?? (lightBg ? '#7c2d12' : borderColor);

    const lines: SignLineSpec[] = [{ text: title, color: resolvedTitleColor, maxFontPx: 42 }];
    if (subtitle) {
      lines.push({ text: subtitle, color: resolvedSubColor, maxFontPx: 24 });
    }

    const tex = makeSignTexture(
      512,
      192,
      {
        bgColor,
        borderColor,
        borderWidth: 10,
        lines,
      },
      this.resources
    );
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      createSignMat(this.resources, tex, 0x1e293b, emissiveHex, emissiveIntensity)
    );
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.y = rotY;
    staticGroup.add(mesh);
    return mesh;
  }

  private registerProp(
    dynamicGroup: THREE.Group,
    id: string,
    label: string,
    group: THREE.Group,
    x: number,
    y: number,
    z: number,
    restOffsetY = 0,
    radius = 0.55
  ): InteriorProp {
    group.position.set(x, y, z);
    group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(group);
    const sizeX = bounds.isEmpty() ? 0 : bounds.max.x - bounds.min.x;
    const sizeZ = bounds.isEmpty() ? 0 : bounds.max.z - bounds.min.z;
    const needsCollider = sizeX > 0.35 || sizeZ > 0.35;
    const colliderHalfW = needsCollider ? Math.max(0.22, sizeX * 0.5) : 0;
    const colliderHalfD = needsCollider ? Math.max(0.22, sizeZ * 0.5) : 0;

    dynamicGroup.add(group);
    const prop: InteriorProp = {
      id,
      label,
      kind: 'standard',
      group,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      restOffsetY,
      radius,
      settled: true,
      knocked: false,
      colliderHalfW,
      colliderHalfD,
      swingX: 0,
      swingZ: 0,
      swingVelX: 0,
      swingVelZ: 0,
      bagHitCooldown: 0,
    };
    this.props.push(prop);
    if (needsCollider) {
      this.syncPublicColliders();
    }
    return prop;
  }

  private registerNpc(
    npcGroup: THREE.Group,
    config: {
      id: string;
      name: string;
      x: number;
      z: number;
      yaw: number;
      style: NpcStyleOptions;
      activityRole?: NpcActivityRole;
      greetQuotes: string[];
      panicQuotes: string[];
      koQuotes: string[];
      propAngryQuotes: string[];
    }
  ): InteriorNpc {
    const rig = buildNpcRig(config.style, this.resources);
    rig.root.position.set(config.x, 0, config.z);
    rig.root.rotation.y = config.yaw;
    npcGroup.add(rig.root);

    const npc: InteriorNpc = {
      id: config.id,
      name: config.name,
      rig,
      localPos: new THREE.Vector3(config.x, 0, config.z),
      vel: new THREE.Vector3(),
      baseYaw: config.yaw,
      yaw: config.yaw,
      hp: 60,
      maxHp: 60,
      state: 'idle',
      activityRole: config.activityRole ?? 'standing',
      panicTimer: 0,
      hitFlashTimer: 0,
      waveTimer: 0,
      animTime: Math.random() * 6,
      greetQuotes: config.greetQuotes,
      panicQuotes: config.panicQuotes,
      koQuotes: config.koQuotes,
      propAngryQuotes: config.propAngryQuotes,
      bubble: null,
    };
    this.npcs.push(npc);
    return npc;
  }

  private makeBox(
    w: number,
    h: number,
    d: number,
    color: number,
    x: number,
    y: number,
    z: number,
    roughness = 0.84,
    metalness = 0.04,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      createFlatMat(this.resources, color, roughness, metalness, emissive, emissiveIntensity)
    );
    mesh.position.set(x, y, z);
    return mesh;
  }

  private makeCyl(
    rt: number,
    rb: number,
    h: number,
    color: number,
    x: number,
    y: number,
    z: number,
    segs = 8,
    roughness = 0.8,
    metalness = 0.08,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(rt, rb, h, segs),
      createFlatMat(this.resources, color, roughness, metalness, emissive, emissiveIntensity)
    );
    mesh.position.set(x, y, z);
    return mesh;
  }

  private buildPottedPlantGroup(potColor = 0xb45309): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeCyl(0.28, 0.2, 0.44, potColor, 0, 0.22, 0, 7));
    g.add(this.makeCyl(0.06, 0.08, 0.5, 0x6b4423, 0, 0.62, 0, 6));
    const leafColors = [0x15803d, 0x16a34a, 0x22c55e];
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      const leaf = this.makeBox(
        0.18,
        0.06,
        0.58,
        leafColors[i % leafColors.length],
        Math.cos(a) * 0.24,
        0.94 + (i % 2) * 0.12,
        Math.sin(a) * 0.24
      );
      leaf.rotation.y = -a + Math.PI * 0.5;
      leaf.rotation.x = 0.35;
      g.add(leaf);
    }
    return g;
  }

  private buildChairGroup(woodColor: number, seatColor: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeBox(0.54, 0.08, 0.54, seatColor, 0, 0.46, 0));
    g.add(this.makeBox(0.54, 0.52, 0.08, woodColor, 0, 0.74, -0.23));
    for (const [lx, lz] of [
      [-0.22, -0.22],
      [0.22, -0.22],
      [-0.22, 0.22],
      [0.22, 0.22],
    ]) {
      g.add(this.makeBox(0.07, 0.46, 0.07, woodColor, lx, 0.23, lz));
    }
    return g;
  }

  private buildStoolGroup(topColor: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeCyl(0.24, 0.24, 0.1, topColor, 0, 0.76, 0, 8));
    g.add(this.makeCyl(0.05, 0.07, 0.72, 0x475569, 0, 0.36, 0, 6, 0.45, 0.55));
    g.add(this.makeCyl(0.24, 0.26, 0.05, 0x334155, 0, 0.025, 0, 8, 0.45, 0.55));
    return g;
  }

  private buildLampGroup(shadeColor: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeCyl(0.24, 0.28, 0.07, 0x475569, 0, 0.035, 0, 8, 0.45, 0.45));
    g.add(this.makeCyl(0.04, 0.04, 1.45, 0x94a3b8, 0, 0.76, 0, 6, 0.45, 0.55));
    g.add(this.makeCyl(0.2, 0.34, 0.36, shadeColor, 0, 1.56, 0, 8, 0.65, 0.04));
    return g;
  }

  /**
   * Builds a detailed multi-part low-poly treadmill with sloped deck,
   * animated moving belt stripes, dual handrails, upright posts, and BPM console!
   */
  private buildDetailedTreadmill(
    staticGroup: THREE.Group,
    cx: number,
    cz: number,
    rotY = 0
  ): void {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = rotY;

    // Sloped rubber base deck + motor hood (front is -X in treadmill local coords)
    const deckGroup = new THREE.Group();
    deckGroup.position.set(0.05, 0.16, 0);
    deckGroup.rotation.z = -0.06; // subtle uphill incline toward -X console
    deckGroup.add(this.makeBox(1.86, 0.16, 0.94, 0x1e293b, 0, 0, 0, 0.85, 0.12));
    deckGroup.add(this.makeBox(1.62, 0.04, 0.68, 0x111827, 0.06, 0.09, 0, 0.92, 0.02));
    // Side foot rails
    deckGroup.add(this.makeBox(1.72, 0.05, 0.09, 0x64748b, 0.04, 0.09, -0.41, 0.6, 0.3));
    deckGroup.add(this.makeBox(1.72, 0.05, 0.09, 0x64748b, 0.04, 0.09, 0.41, 0.6, 0.3));
    g.add(deckGroup);

    // Front motor housing
    g.add(this.makeBox(0.42, 0.28, 0.86, 0x334155, -0.82, 0.16, 0, 0.6, 0.25));
    g.add(this.makeBox(0.32, 0.05, 0.72, 0xfacc15, -0.82, 0.31, 0, 0.65, 0.08));

    // Dual upright console posts + curved side handrails
    for (const side of [-0.4, 0.4]) {
      const post = this.makeBox(0.08, 1.24, 0.08, 0x475569, -0.78, 0.74, side, 0.45, 0.55);
      post.rotation.z = -0.14;
      g.add(post);
      // Handrail extending back
      const rail = this.makeBox(0.76, 0.065, 0.065, 0x94a3b8, -0.42, 1.06, side, 0.4, 0.6);
      rail.rotation.z = -0.08;
      g.add(rail);
      // Rubber grip sleeve
      g.add(this.makeBox(0.3, 0.08, 0.08, 0x0f172a, -0.22, 1.04, side, 0.9, 0.04));
    }

    // Angled BPM Console Housing + Screen
    const consoleHead = new THREE.Group();
    consoleHead.position.set(-0.7, 1.32, 0);
    consoleHead.rotation.z = -0.52;
    consoleHead.add(this.makeBox(0.38, 0.1, 0.88, 0x1e293b, 0, 0, 0, 0.55, 0.25));
    const bpmTex = makeSignTexture(
      256,
      128,
      {
        bgColor: '#091526',
        borderColor: '#38bdf8',
        borderWidth: 6,
        lines: [
          { text: '142 BPM • 11.4 KM/H', color: '#4ade80', maxFontPx: 26, family: 'monospace' },
          { text: 'CARDIO MODE', color: '#38bdf8', maxFontPx: 18, family: 'monospace' },
        ],
      },
      this.resources
    );
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.28),
      createSignMat(this.resources, bpmTex, 0x0ea5e9, 0x38bdf8, 0.22)
    );
    screen.rotation.x = -Math.PI * 0.5;
    screen.rotation.z = -Math.PI * 0.5;
    screen.position.set(0, 0.055, 0);
    consoleHead.add(screen);
    g.add(consoleHead);

    staticGroup.add(g);

    // Animated moving belt stripes (added directly to roomRoot so mergeStaticChildren won't freeze them!)
    const beltAnimGroup = new THREE.Group();
    beltAnimGroup.position.set(cx, 0.22, cz);
    beltAnimGroup.rotation.y = rotY;
    beltAnimGroup.rotation.z = -0.06;
    const stripeMat = createFlatMat(this.resources, 0x475569, 0.9, 0.02);
    const stripeGeo = new THREE.BoxGeometry(0.08, 0.015, 0.58);
    const stripes: THREE.Object3D[] = [];
    for (let s = 0; s < 5; s++) {
      const m = new THREE.Mesh(stripeGeo, stripeMat);
      m.position.set(-0.72 + s * 0.304, 0.05, 0);
      beltAnimGroup.add(m);
      stripes.push(m);
    }
    this.roomRoot.add(beltAnimGroup);
    this.animatedGlows.push({
      kind: 'treadmill_belt',
      baseIntensity: 0,
      baseY: 0.22,
      pulseBoost: 0,
      stripes,
    });
  }

  // =========================================================================
  // 1. SERVO ROOM
  // =========================================================================
  private buildServoRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group,
    saved: BuildingInteriorState | undefined
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xe6e0d2,
      wainscotColor: 0xd98a1c,
      trimColor: 0xb91c1c,
      ceilingColor: 0xd6dce3,
      beamColor: 0x7d8896,
      floorStyle: 'servo_lino',
    });

    const isArea51 = this.neighborhoodId === 'area51';
    this.addWallBanner(
      staticGroup,
      5.2,
      1.2,
      [-0.8, 3.25, -ROOM_HALF_D + 0.06],
      0,
      isArea51 ? '#1c2b1e' : '#7f1d1d',
      '#fbbf24',
      isArea51 ? 'AREA 51 PX & FUEL DEPOT' : 'SUBURB SERVO 24/7',
      isArea51 ? 'MRE PIES • JET-FUEL COFFEE • CLASSIFIED SNACKS' : 'HOT PIES • ICED COFFEE • SNACKS',
      0xf59e0b,
      0.16
    );

    // Framed Scenic Windows on East & West walls
    this.buildScenicWindow(staticGroup, 2.4, 1.45, [ROOM_HALF_W - 0.04, 2.25, 1.6], -Math.PI * 0.5, 0x334155);
    this.buildScenicWindow(staticGroup, 2.2, 1.4, [-ROOM_HALF_W + 0.04, 2.35, -3.6], Math.PI * 0.5, 0x334155);

    // Checkout Counter
    staticGroup.add(this.makeBox(4.2, 1.04, 1.05, 0x334155, -1.6, 0.52, -3.55));
    staticGroup.add(this.makeBox(4.36, 0.1, 1.18, 0xdbe0e6, -1.6, 1.08, -3.55));
    this.addBoxCollider(-1.6, -3.55, 4.38, 1.2);
    staticGroup.add(this.makeBox(0.54, 0.34, 0.42, 0x1e293b, -2.5, 1.28, -3.5));

    // Warm Pie Warmer (low emissive so no bloom blowout!)
    staticGroup.add(this.makeBox(1.1, 0.72, 0.62, 0x991b1b, -0.45, 1.48, -3.52, 0.55, 0.2));
    staticGroup.add(this.makeBox(0.96, 0.5, 0.66, 0xf3d478, -0.45, 1.48, -3.52, 0.45, 0.05, 0xd97706, 0.24));
    for (let i = 0; i < 3; i++) {
      staticGroup.add(this.makeCyl(0.11, 0.09, 0.09, 0xb45309, -0.75 + i * 0.3, 1.32, -3.45, 6));
    }

    // Iced Coffee Fridge against North wall (low emissive <= 0.22)
    staticGroup.add(this.makeBox(2.0, 2.35, 0.9, 0x1e3a8a, 2.5, 1.175, -5.35, 0.55, 0.15));
    staticGroup.add(this.makeBox(1.74, 1.85, 0.08, 0x93c5fd, 2.5, 1.25, -4.88, 0.35, 0.08, 0x38bdf8, 0.2));
    this.addBoxCollider(2.5, -5.35, 2.08, 1.0);

    // 2 Snack Shelving Aisles on West side (1.9m walkway between aisles!)
    const snackCols = [0xdc2626, 0x2563eb, 0x16a34a, 0xd97706, 0x9333ea];
    for (const sz of [-0.9, 1.9]) {
      staticGroup.add(this.makeBox(3.2, 1.75, 0.72, 0x475569, -4.8, 0.875, sz));
      this.addBoxCollider(-4.8, sz, 3.28, 0.82);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          staticGroup.add(
            this.makeBox(
              0.42,
              0.28,
              0.3,
              snackCols[(r * 2 + c) % snackCols.length],
              -5.95 + c * 0.57,
              0.48 + r * 0.45,
              sz + 0.28
            )
          );
        }
      }
    }

    // Smashable / Cash-Spitting Low-Poly ATM Machine on East wall
    this.servoAtmRobbed = Boolean(saved?.atmRobbed);
    const atmX = 5.65;
    const atmZ = -2.3;
    this.servoAtmPos = new THREE.Vector3(atmX, 0, atmZ);
    this.servoAtmBasePos.set(atmX, 0, atmZ);
    this.addBoxCollider(atmX, atmZ, 1.22, 1.08);

    const atmGroup = new THREE.Group();
    atmGroup.position.set(atmX, 0, atmZ);
    // Dark metallic/navy ATM body + heavy steel base plinth
    atmGroup.add(this.makeBox(1.04, 0.22, 1.04, 0x1e293b, 0, 0.11, 0, 0.5, 0.6));
    atmGroup.add(this.makeBox(0.96, 1.94, 0.96, 0x172554, 0, 1.18, 0, 0.42, 0.55));
    // Top illuminated "$ ATM" header box
    atmGroup.add(this.makeBox(0.98, 0.34, 0.98, 0x0f172a, 0, 2.02, 0, 0.45, 0.5));
    const atmHeaderTex = makeSignTexture(
      256,
      80,
      {
        bgColor: '#052e16',
        borderColor: '#4ade80',
        borderWidth: 6,
        lines: [{ text: '$ ATM • CASH FAST', color: '#4ade80', maxFontPx: 26, family: 'monospace' }],
      },
      this.resources
    );
    const atmHeaderPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.84, 0.24),
      createSignMat(this.resources, atmHeaderTex, 0x22c55e, 0x22c55e, 0.24)
    );
    atmHeaderPlane.position.set(-0.496, 2.02, 0);
    atmHeaderPlane.rotation.y = -Math.PI * 0.5;
    atmGroup.add(atmHeaderPlane);

    // Recessed brushed silver hood framing screen & keypad
    atmGroup.add(this.makeBox(0.32, 0.78, 0.07, 0xcbd5e1, -0.52, 1.44, -0.43, 0.32, 0.78));
    atmGroup.add(this.makeBox(0.32, 0.78, 0.07, 0xcbd5e1, -0.52, 1.44, 0.43, 0.32, 0.78));
    atmGroup.add(this.makeBox(0.34, 0.07, 0.93, 0xcbd5e1, -0.53, 1.81, 0, 0.32, 0.78));
    atmGroup.add(this.makeBox(0.08, 0.74, 0.84, 0x94a3b8, -0.46, 1.44, 0, 0.38, 0.7));

    // Glowing green "$ ATM" / "CASH FAST" screen (switches to cracked OUT OF ORDER when robbed!)
    const atmScreenPair = createCanvasTexture(256, 192, () => {}, this.resources);
    if (atmScreenPair) {
      paintAtmScreenCanvas(atmScreenPair.canvas, this.servoAtmRobbed);
      atmScreenPair.tex.needsUpdate = true;
      this.servoAtmCanvas = atmScreenPair.canvas;
      this.servoAtmTex = atmScreenPair.tex;
    }
    const atmScreenMat = createSignMat(
      this.resources,
      this.servoAtmTex,
      this.servoAtmRobbed ? 0xef4444 : 0x22c55e,
      this.servoAtmRobbed ? 0xef4444 : 0x22c55e,
      this.servoAtmRobbed ? 0.16 : 0.28
    );
    this.servoAtmScreenMat = atmScreenMat;
    const atmScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.5), atmScreenMat);
    atmScreen.position.set(-0.506, 1.47, -0.07);
    atmScreen.rotation.y = -Math.PI * 0.5;
    atmGroup.add(atmScreen);

    // Card slot + glowing status LED on right side of bezel
    atmGroup.add(this.makeBox(0.08, 0.16, 0.16, 0x1e293b, -0.5, 1.42, 0.31, 0.45, 0.5));
    atmGroup.add(this.makeBox(0.09, 0.025, 0.11, 0x090b10, -0.51, 1.4, 0.31, 0.6, 0.2));
    const cardLedMat = createFlatMat(
      this.resources,
      this.servoAtmRobbed ? 0xef4444 : 0x4ade80,
      0.3,
      0.1,
      this.servoAtmRobbed ? 0xef4444 : 0x22c55e,
      0.55
    );
    this.servoAtmCardLedMat = cardLedMat;
    const cardLed = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.09), cardLedMat);
    cardLed.position.set(-0.52, 1.47, 0.31);
    atmGroup.add(cardLed);

    // Angled metallic keypad shelf with silver keys & red/yellow/green function buttons
    const keypadShelf = this.makeBox(0.32, 0.12, 0.88, 0x64748b, -0.56, 1.04, 0, 0.38, 0.68);
    keypadShelf.rotation.z = 0.22;
    atmGroup.add(keypadShelf);
    const keypadPad = this.makeBox(0.2, 0.03, 0.38, 0x1e293b, -0.58, 1.11, -0.08, 0.5, 0.35);
    keypadPad.rotation.z = 0.22;
    atmGroup.add(keypadPad);
    // Silver key matrix + colored control keys
    for (let kr = 0; kr < 3; kr++) {
      for (let kc = 0; kc < 3; kc++) {
        atmGroup.add(
          this.makeBox(0.036, 0.024, 0.048, 0xe2e8f0, -0.54 - kr * 0.048, 1.13 - kr * 0.011, -0.19 + kc * 0.07, 0.35, 0.6)
        );
      }
    }
    atmGroup.add(this.makeBox(0.04, 0.026, 0.06, 0xef4444, -0.54, 1.13, 0.04, 0.45, 0.15));
    atmGroup.add(this.makeBox(0.04, 0.026, 0.06, 0xfacc15, -0.588, 1.118, 0.04, 0.45, 0.15));
    atmGroup.add(this.makeBox(0.04, 0.026, 0.06, 0x22c55e, -0.636, 1.106, 0.04, 0.45, 0.15));

    // Recessed Cash Dispenser Slot below keypad
    atmGroup.add(this.makeBox(0.12, 0.18, 0.54, 0x94a3b8, -0.49, 0.78, 0, 0.35, 0.72));
    atmGroup.add(this.makeBox(0.14, 0.09, 0.44, 0x090d16, -0.5, 0.78, 0, 0.75, 0.15));

    // Hidden burst-spark group + flash light for satisfying hit feedback
    const sparkGroup = new THREE.Group();
    sparkGroup.visible = false;
    const sparkMat = createFlatMat(this.resources, 0xfef08a, 0.2, 0.1, 0xf59e0b, 0.9);
    const sparkGeo = new THREE.OctahedronGeometry(0.065, 0);
    const sparks: { mesh: THREE.Mesh; vel: THREE.Vector3 }[] = [];
    for (let s = 0; s < 6; s++) {
      const m = new THREE.Mesh(sparkGeo, sparkMat);
      sparkGroup.add(m);
      sparks.push({ mesh: m, vel: new THREE.Vector3() });
    }
    const sparkLight = new THREE.PointLight(0xfbbf24, 0, 5.5, 1.5);
    sparkLight.position.set(-0.75, 1.35, 0);
    sparkGroup.add(sparkLight);
    atmGroup.add(sparkGroup);

    this.roomRoot.add(atmGroup);
    this.servoAtmGroup = atmGroup;
    this.servoAtmSparkGroup = sparkGroup;
    this.servoAtmSparkLight = sparkLight;
    this.servoAtmSparks = sparks;

    // Servo Clerk NPC
    const clerk = this.registerNpc(npcGroup, {
      id: 'npc_servo_clerk',
      name: isArea51 ? 'PX Quartermaster' : 'Servo Clerk',
      x: -1.6,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: isArea51 ? 0x4b5d3b : 0xf59e0b,
        pantsColor: 0x1e293b,
        skinColor: 0xf3c6a5,
        hairColor: 0x451a03,
        hatStyle: 'cap',
        hatColor: isArea51 ? 0x2f3b26 : 0xdc2626,
      },
      greetQuotes: isArea51
        ? [
            "G'day soldier! Fresh PX pies & jet-fuel iced coffee!",
            'Authorized personnel only — $15 gets you a tactical pie combo!',
          ]
        : [
            "G'day legend! Fresh pies just came out!",
            'Iced coffee & meat pie combo only $15, mate!',
          ],
      panicQuotes: [
        'OI! PUT THE FISTS DOWN, MATE!!',
        'DON’T MAKE ME PRESS THE SILENT ALARM!!',
        'RIGHT IN THE SMOKO!!',
      ],
      koQuotes: ['Ugh... tell the manager... pie warmer needs checking...'],
      propAngryQuotes: [
        'OI! YOU BREAK THOSE CHIPS, YOU BUY EM!!',
        'NOT THE CHIKO ROLL STANDEE!!',
      ],
    });

    const hitServoAtm = (ctx: InteriorActionContext, viaPunch: boolean) => {
      if (this.servoAtmRobbed) {
        this.servoAtmShakeTimer = 0.16;
        ctx.playSound('punch');
        ctx.showToast('🏧 ATM is already busted & empty! Try again next shift.', 'info');
        return;
      }

      this.servoAtmRobbed = true;
      this.servoAtmShakeTimer = 0.48;

      // Launch electrical spark burst from the ATM screen & cash dispenser
      if (this.servoAtmSparkGroup) {
        this.servoAtmSparkGroup.visible = true;
        for (let s = 0; s < this.servoAtmSparks.length; s++) {
          const sp = this.servoAtmSparks[s];
          sp.mesh.position.set(-0.56, 1.05 + (s % 3) * 0.2, (Math.random() - 0.5) * 0.45);
          sp.mesh.scale.setScalar(1);
          sp.vel.set(
            -(1.4 + Math.random() * 1.8),
            1.2 + Math.random() * 2.2,
            (Math.random() - 0.5) * 2.6
          );
        }
      }
      if (this.servoAtmSparkLight) {
        this.servoAtmSparkLight.intensity = 2.8;
      }

      // Swap ATM screen to cracked / OUT OF ORDER state
      if (this.servoAtmCanvas && this.servoAtmTex) {
        paintAtmScreenCanvas(this.servoAtmCanvas, true);
        this.servoAtmTex.needsUpdate = true;
      }
      if (this.servoAtmScreenMat) {
        this.servoAtmScreenMat.emissive.setHex(0xef4444);
        this.servoAtmScreenMat.emissiveIntensity = 0.16;
      }
      if (this.servoAtmCardLedMat) {
        this.servoAtmCardLedMat.color.setHex(0xef4444);
        this.servoAtmCardLedMat.emissive.setHex(0xef4444);
      }

      const amount = 55 + Math.floor(Math.random() * 31); // $55 - $85
      ctx.playSound('crash');
      ctx.playSound('cash');
      ctx.addCash?.(amount);
      ctx.adjustMenace(8);
      ctx.spawnPopup(
        `+$${amount} ATM JACKPOT!`,
        new THREE.Vector3(atmX - 0.55, INTERIOR_FLOOR_Y + 2.05, atmZ),
        'gold'
      );
      ctx.showToast(
        viaPunch
          ? `🏧 Punched the ATM wide open! +$${amount} cash! (+8 Menace)`
          : `🏧 Smacked the ATM wide open! +$${amount} cash! (+8 Menace)`,
        'cash'
      );

      if (clerk.state !== 'ko') {
        clerk.state = 'panicking';
        clerk.panicTimer = Math.max(clerk.panicTimer, 5.0);
        this.setNpcBubble(clerk, 'HEY!! HANDS OFF THE ATM!! CALLING THE COPS!!', 'furious', 3.6);
      }
    };
    this.servoAtmHitFn = hitServoAtm;

    this.stations.push(
      {
        id: 'servo_counter',
        localPos: new THREE.Vector3(-1.6, 0, -2.25),
        prompt: '🥧☕ [E] Buy Pie & Iced Coffee ($15) — +60 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(15)) {
            ctx.showToast('Need $15 for the Pie & Iced Coffee combo!', 'info');
            this.setNpcBubble(clerk, 'No tick, mate — $15 flat!', 'annoyed', 2.8);
            return;
          }
          ctx.healPlayer(60);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+60 HP • FULL STAMINA', new THREE.Vector3(-1.6, INTERIOR_FLOOR_Y + 1.9, -2.9), 'green');
          ctx.showToast('🥧☕ Piping hot servo pie & Iced Coffee! (+60 HP)', 'cash');
          if (clerk.state !== 'ko') {
            this.setNpcBubble(clerk, "Careful mate, that pie's hotter than the sun!", 'cheer', 3.0);
          }
        },
      },
      {
        id: 'servo_atm',
        localPos: new THREE.Vector3(4.35, 0, -2.3),
        prompt: '[E] 🏧 Smack ATM for Quick Cash',
        getPrompt: () =>
          this.servoAtmRobbed
            ? '🏧 ATM is Busted & Empty (Try Again Next Shift)'
            : '[E] 🏧 Smack ATM for Quick Cash',
        cooldown: 0.75,
        cooldownTimer: 0,
        onInteract: (ctx) => hitServoAtm(ctx, false),
      }
    );

    // Punchable Props
    const makeSnackRack = (col: number): THREE.Group => {
      const g = new THREE.Group();
      g.add(this.makeBox(0.82, 1.32, 0.56, 0x334155, 0, 0.66, 0));
      g.add(this.makeBox(0.7, 0.34, 0.44, col, 0, 1.05, 0.1));
      g.add(this.makeBox(0.7, 0.34, 0.44, 0xfacc15, 0, 0.56, 0.1));
      return g;
    };
    this.registerProp(dynamicGroup, 'servo_rack_1', 'Snack Rack', makeSnackRack(0xef4444), 1.6, 0, 0.6);
    this.registerProp(dynamicGroup, 'servo_rack_2', 'Chip Display', makeSnackRack(0x3b82f6), 3.2, 0, 1.9);

    const chipBox = new THREE.Group();
    chipBox.add(this.makeBox(0.68, 0.52, 0.58, 0xd97706, 0, 0.26, 0));
    chipBox.add(this.makeBox(0.58, 0.42, 0.48, 0xf59e0b, 0.04, 0.72, -0.02));
    this.registerProp(dynamicGroup, 'servo_chips', 'Chip Boxes', chipBox, -1.7, 0, 1.2);

    const standee = new THREE.Group();
    standee.add(this.makeBox(0.74, 1.55, 0.1, 0xfef08a, 0, 0.78, 0));
    standee.add(this.makeBox(0.58, 0.42, 0.14, 0xdc2626, 0, 1.15, 0));
    standee.add(this.makeBox(0.46, 0.12, 0.45, 0x475569, 0, 0.06, 0));
    this.registerProp(dynamicGroup, 'servo_standee', 'Promo Standee', standee, 4.7, 0, 1.4);
  }

  // =========================================================================
  // 2. MULTI-ROOM NEIGHBOURHOOD-THEMED HOUSE (3 Variations per Neighbourhood!)
  // =========================================================================
  private buildHouseRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group,
    doorway: BuildingDoorway,
    saved: BuildingInteriorState | undefined,
    rng: () => number
  ): void {
    const variation = Math.abs(doorway.seed || 0) % 3;

    type HouseTheme = {
      wall: number;
      wainscot: number;
      trim: number;
      ceil: number;
      couch: number;
      rug: number;
      bedSpread: number;
      bathTile: number;
    };

    const sunnyvaleThemes: HouseTheme[] = [
      {
        wall: 0xf2e6d0,
        wainscot: 0xcba987,
        trim: 0x7c3a1d,
        ceil: 0xf2ede4,
        couch: 0x1e6b48,
        rug: 0x9a3412,
        bedSpread: 0x1e40af,
        bathTile: 0xbcd4c8,
      },
      {
        wall: 0xdbe8da,
        wainscot: 0x8f735b,
        trim: 0x5c3821,
        ceil: 0xedf0ea,
        couch: 0x255399,
        rug: 0xb45309,
        bedSpread: 0x0f766e,
        bathTile: 0xc7d6df,
      },
      {
        wall: 0xf5e0cc,
        wainscot: 0x7a967e,
        trim: 0x455e49,
        ceil: 0xf2ede6,
        couch: 0x9c3626,
        rug: 0x1d4ed8,
        bedSpread: 0x9a3412,
        bathTile: 0xd4cfc0,
      },
    ];

    const baysideThemes: HouseTheme[] = [
      {
        wall: 0xedf2f5,
        wainscot: 0x2c4b6e,
        trim: 0xdce4ea,
        ceil: 0xf0f4f7,
        couch: 0x0f7688,
        rug: 0x1e40af,
        bedSpread: 0x0284c7,
        bathTile: 0xbad9e3,
      },
      {
        wall: 0xf2ebe0,
        wainscot: 0xa8947d,
        trim: 0x6b5a48,
        ceil: 0xf2efe9,
        couch: 0xc95b45,
        rug: 0x0f766e,
        bedSpread: 0xd97706,
        bathTile: 0xd8d3c3,
      },
      {
        wall: 0xe3eef2,
        wainscot: 0x7e9c91,
        trim: 0x4a635a,
        ceil: 0xedf2f4,
        couch: 0x3b5b8c,
        rug: 0xb45309,
        bedSpread: 0x1d4ed8,
        bathTile: 0xc2d8d3,
      },
    ];

    const alpineThemes: HouseTheme[] = [
      {
        wall: 0x996b42,
        wainscot: 0x6e4726,
        trim: 0x4a2e18,
        ceil: 0x785231,
        couch: 0x8f2424,
        rug: 0x14532d,
        bedSpread: 0x991b1b,
        bathTile: 0x9aa9b2,
      },
      {
        wall: 0xb08456,
        wainscot: 0x47525e,
        trim: 0x333c45,
        ceil: 0x87603b,
        couch: 0x1b5c3e,
        rug: 0x9a3412,
        bedSpread: 0x166534,
        bathTile: 0xa8b5bd,
      },
      {
        wall: 0xe6dccb,
        wainscot: 0x3d5446,
        trim: 0x2c3d33,
        ceil: 0x8a6443,
        couch: 0xb57b1b,
        rug: 0x7f1d1d,
        bedSpread: 0x3730a3,
        bathTile: 0xb8c7c2,
      },
    ];

    const area51Themes: HouseTheme[] = [
      // Variation 0: Officer Barracks (olive-drab walls, steel wainscoting, camo-green rug & bedspread, footlocker)
      {
        wall: 0x737d5c,
        wainscot: 0x4b5563,
        trim: 0x374151,
        ceil: 0xc8cfc4,
        couch: 0x4a5d3a,
        rug: 0x3b5230,
        bedSpread: 0x3c542f,
        bathTile: 0x8e9994,
      },
      // Variation 1: Classified Bunker Quarters (cool slate-concrete walls, hazard-yellow trim, dark tactical charcoal furnishings)
      {
        wall: 0x64707d,
        wainscot: 0x3b4450,
        trim: 0xd4a017,
        ceil: 0x4b5563,
        couch: 0x262d36,
        rug: 0x333c47,
        bedSpread: 0x1f262e,
        bathTile: 0x7c8792,
      },
      // Variation 2: Conspiracy Theorist Quarters (warm desert-tan walls, burgundy rug, eerie alien-green bedspread & quirky accents)
      {
        wall: 0xd6bfa0,
        wainscot: 0x7a4e38,
        trim: 0x5c3622,
        ceil: 0xe6dac8,
        couch: 0x5c3d2e,
        rug: 0x7f1d2d,
        bedSpread: 0x22c55e,
        bathTile: 0xb7cbb4,
      },
    ];

    const isArea51 = this.neighborhoodId === 'area51';
    const themeSet =
      this.neighborhoodId === 'bayside'
        ? baysideThemes
        : this.neighborhoodId === 'alpine'
        ? alpineThemes
        : isArea51
        ? area51Themes
        : sunnyvaleThemes;
    const theme = themeSet[variation];

    const houseFloorStyle: FloorTextureStyle =
      this.neighborhoodId === 'alpine'
        ? 'chalet_timber'
        : isArea51
        ? variation === 1
          ? 'lab_concrete'
          : variation === 0
          ? 'police_slate'
          : 'wood_planks'
        : 'wood_planks';

    this.buildRoomShell(staticGroup, {
      wallColor: theme.wall,
      wainscotColor: theme.wainscot,
      trimColor: theme.trim,
      ceilingColor: theme.ceil,
      beamColor: theme.trim,
      floorStyle: houseFloorStyle,
    });

    // === INTERIOR PARTITION WALLS (4 Recognizable Rooms + 1.8m Walk-Through Doorways!) ===
    const wallH = ROOM_HEIGHT;
    const pThick = 0.22;

    const addPartition = (cx: number, cz: number, w: number, d: number) => {
      staticGroup.add(this.makeBox(w, wallH, d, theme.wall, cx, wallH * 0.5, cz, 0.9));
      staticGroup.add(this.makeBox(w + 0.02, 0.16, d + 0.02, theme.trim, cx, 0.08, cz, 0.8));
      this.addBoxCollider(cx, cz, w, d);
    };

    // Horizontal partition at z = -0.4 splitting Front (Lounge/Kitchen) and Back (Bedroom/Bathroom)
    // West segment: x = -7.0 to -2.8 (w = 4.2, center = -4.9)
    addPartition(-4.9, -0.4, 4.2, pThick);
    // Bedroom doorway header at x = -2.8..-1.0 (1.8m open walk-through!)
    staticGroup.add(this.makeBox(1.82, wallH - 2.45, pThick, theme.wall, -1.9, 2.45 + (wallH - 2.45) * 0.5, -0.4, 0.9));
    // Center segment: x = -1.0 to +1.4 (w = 2.4, center = +0.2)
    addPartition(0.2, -0.4, 2.4, pThick);
    // Bathroom doorway header at x = +1.4..+3.2 (1.8m open walk-through!)
    staticGroup.add(this.makeBox(1.82, wallH - 2.45, pThick, theme.wall, 2.3, 2.45 + (wallH - 2.45) * 0.5, -0.4, 0.9));
    // East segment: x = +3.2 to +7.0 (w = 3.8, center = +5.1)
    addPartition(5.1, -0.4, 3.8, pThick);

    // Vertical back partition at x = +0.2 separating Bedroom (left) & Bathroom (right): z = -6.0 to -0.4
    addPartition(0.2, -3.2, pThick, 5.6);

    // Short front open-plan divider nib wall between Lounge & Kitchen: x = +0.2, z = -0.4 to +1.3 (leaves huge 4.7m foyer!)
    addPartition(0.2, 0.45, pThick, 1.7);

    // === FRAMED SCENIC WINDOWS (Lounge West, Kitchen East, Bedroom North, Bathroom Frosted East) ===
    this.buildScenicWindow(staticGroup, 2.1, 1.4, [-ROOM_HALF_W + 0.04, 2.25, 2.3], Math.PI * 0.5, theme.trim);
    this.buildScenicWindow(staticGroup, 2.0, 1.3, [ROOM_HALF_W - 0.04, 2.3, 2.4], -Math.PI * 0.5, theme.trim);
    this.buildScenicWindow(staticGroup, 2.2, 1.4, [-4.3, 2.25, -ROOM_HALF_D + 0.04], 0, theme.trim);
    this.buildScenicWindow(staticGroup, 1.5, 1.15, [ROOM_HALF_W - 0.04, 2.35, -1.9], -Math.PI * 0.5, theme.trim, true);

    // =========================================================================
    // ROOM A: LOUNGE / LIVING ROOM (Front-Left: x -7..0, z -0.3..+6.0)
    // =========================================================================
    staticGroup.add(this.makeBox(4.0, 0.024, 3.2, theme.rug, -4.6, 0.012, 2.1));

    // TV Stand against partition wall at (-4.7, 0.16) facing +Z
    staticGroup.add(this.makeBox(2.0, 0.66, 0.64, 0x5c3a21, -4.7, 0.33, 0.16));
    this.addBoxCollider(-4.7, 0.16, 2.08, 0.72);

    // Watchable Multi-Channel TV (state persisted per building!)
    this.houseTvOn = saved?.tvOn !== undefined ? saved.tvOn : true;
    this.houseTvChannel = saved?.tvChannel !== undefined ? saved.tvChannel : 1;

    staticGroup.add(this.makeBox(1.56, 0.96, 0.16, 0x1e293b, -4.7, 1.15, 0.16));
    const tvPair = createCanvasTexture(256, 160, () => {}, this.resources);
    if (tvPair) {
      paintTvChannelCanvas(tvPair.canvas, this.houseTvChannel, this.houseTvOn);
      tvPair.tex.needsUpdate = true;
      this.houseTvCanvas = tvPair.canvas;
      this.houseTvTex = tvPair.tex;
    }
    this.houseTvMat = createSignMat(
      this.resources,
      this.houseTvTex,
      0x16a34a,
      0x86efac,
      this.houseTvOn ? 0.24 : 0
    );
    const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.8), this.houseTvMat);
    tvScreen.position.set(-4.7, 1.15, 0.255);
    staticGroup.add(tvScreen);

    this.houseTvLight = new THREE.PointLight(0x86efac, this.houseTvOn ? 0.45 : 0, 5.5, 1.6);
    this.houseTvLight.position.set(-4.7, 1.15, 0.8);
    this.roomRoot.add(this.houseTvLight);
    this.animatedGlows.push({
      kind: 'tv',
      mat: this.houseTvMat,
      light: this.houseTvLight,
      baseIntensity: 0.24,
      baseY: 1.15,
      pulseBoost: 0,
    });

    // Static Coffee Table at (-4.7, 1.85)
    staticGroup.add(this.makeBox(1.38, 0.08, 0.68, 0x6b3e1f, -4.7, 0.44, 1.85));
    for (const [lx, lz] of [
      [-0.58, -0.26],
      [0.58, -0.26],
      [-0.58, 0.26],
      [0.58, 0.26],
    ]) {
      staticGroup.add(this.makeBox(0.08, 0.42, 0.08, 0x4f2c14, -4.7 + lx, 0.21, 1.85 + lz));
    }
    this.addBoxCollider(-4.7, 1.85, 1.44, 0.74);

    // Sittable Couch at (-4.7, 3.5) facing -Z toward TV (leaves 1.4m walkway behind at z = 4.1..5.4!)
    staticGroup.add(this.makeBox(2.6, 0.44, 0.96, theme.couch, -4.7, 0.26, 3.5));
    staticGroup.add(this.makeBox(2.6, 0.56, 0.22, theme.couch, -4.7, 0.72, 3.9));
    staticGroup.add(this.makeBox(0.24, 0.62, 0.98, theme.couch, -5.88, 0.42, 3.5));
    staticGroup.add(this.makeBox(0.24, 0.62, 0.98, theme.couch, -3.52, 0.42, 3.5));
    staticGroup.add(this.makeBox(0.4, 0.34, 0.16, 0xfef08a, -5.3, 0.64, 3.7));
    staticGroup.add(this.makeBox(0.4, 0.34, 0.16, 0xfef08a, -4.1, 0.64, 3.7));
    this.addBoxCollider(-4.7, 3.5, 2.7, 1.04);

    // Punchable Floor Lamp in Lounge corner
    this.registerProp(dynamicGroup, 'house_lamp', 'Floor Lamp', this.buildLampGroup(0xf3df9a), -6.2, 0, 4.9);

    // =========================================================================
    // ROOM B: KITCHEN / DINING (Front-Right: x +0.3..+7.0, z -0.3..+6.0)
    // =========================================================================
    // Kitchen Counter + Sink along East wall
    staticGroup.add(this.makeBox(0.95, 0.96, 3.2, 0xdbe0e5, 6.42, 0.48, 2.6));
    staticGroup.add(this.makeBox(1.02, 0.08, 3.3, 0x475569, 6.42, 1.0, 2.6));
    staticGroup.add(this.makeBox(0.55, 0.05, 0.78, 0x94a3b8, 6.38, 1.05, 2.4, 0.4, 0.5));
    this.addBoxCollider(6.42, 2.6, 1.06, 3.32);

    // Raidable Tall Fridge against partition wall
    staticGroup.add(this.makeBox(1.12, 2.24, 0.96, 0xdde3ea, 5.45, 1.12, 0.28, 0.45, 0.15));
    staticGroup.add(this.makeBox(0.08, 0.48, 0.08, 0x64748b, 5.02, 1.54, 0.78));
    staticGroup.add(this.makeBox(0.08, 0.42, 0.08, 0x64748b, 5.02, 0.72, 0.78));
    this.addBoxCollider(5.45, 0.28, 1.18, 1.04);

    // Static Dining Table (length along Z) + 2 Dining Chairs facing EACH OTHER across table
    const tableX = 3.35;
    const tableZ = 3.35;
    staticGroup.add(this.makeBox(1.14, 0.1, 1.68, 0x7c4a26, tableX, 0.82, tableZ));
    for (const [lx, lz] of [
      [-0.46, -0.72],
      [0.46, -0.72],
      [-0.46, 0.72],
      [0.46, 0.72],
    ]) {
      staticGroup.add(this.makeBox(0.09, 0.8, 0.09, 0x5c361a, tableX + lx, 0.4, tableZ + lz));
    }
    this.addBoxCollider(tableX, tableZ, 1.2, 1.74);

    // Chair 1 (Left side of table, rotated +PI/2 to face +X toward table)
    const sitChair = this.buildChairGroup(0x6b3e1f, 0xd97706);
    sitChair.position.set(tableX - 1.02, 0, tableZ);
    sitChair.rotation.y = Math.PI * 0.5;
    staticGroup.add(sitChair);
    this.addBoxCollider(tableX - 1.02, tableZ, 0.58, 0.58);

    // Chair 2 (Right side of table, rotated -PI/2 to face -X toward Chair 1 across table)
    const diningChair2 = this.buildChairGroup(0x6b3e1f, 0xd97706);
    diningChair2.rotation.y = -Math.PI * 0.5;
    this.registerProp(
      dynamicGroup,
      'house_chair_1',
      'Dining Chair',
      diningChair2,
      tableX + 1.02,
      0,
      tableZ
    );

    // =========================================================================
    // ROOM C: BEDROOM (Back-Left: x -7.0..+0.1, z -6.0..-0.5)
    // =========================================================================
    // Proper Double Bed (headboard against West wall, extends to x = -4.25)
    staticGroup.add(this.makeBox(0.18, 1.15, 2.02, 0x5c361a, -6.75, 0.58, -4.15)); // Headboard
    staticGroup.add(this.makeBox(2.35, 0.36, 1.94, 0x5c361a, -5.5, 0.18, -4.15)); // Frame
    staticGroup.add(this.makeBox(2.22, 0.24, 1.82, 0xeae5dc, -5.48, 0.48, -4.15)); // Mattress
    staticGroup.add(this.makeBox(1.58, 0.27, 1.86, theme.bedSpread, -5.12, 0.5, -4.15)); // Quilt
    staticGroup.add(this.makeBox(0.42, 0.15, 0.68, 0xf3f1ec, -6.32, 0.65, -4.58)); // Pillow 1
    staticGroup.add(this.makeBox(0.42, 0.15, 0.68, 0xf3f1ec, -6.32, 0.65, -3.72)); // Pillow 2
    this.addBoxCollider(-5.55, -4.15, 2.55, 2.04);

    // Bedside Table & Warm Lamp
    staticGroup.add(this.makeBox(0.64, 0.62, 0.64, 0x6b3e1f, -6.45, 0.31, -2.55));
    staticGroup.add(this.makeCyl(0.16, 0.22, 0.3, 0xf5df9b, -6.45, 0.85, -2.55, 8, 0.65, 0.04, 0xf59e0b, 0.16));
    this.addBoxCollider(-6.45, -2.55, 0.72, 0.72);

    // Wardrobe against North wall
    staticGroup.add(this.makeBox(1.65, 2.28, 0.82, 0x6b3e1f, -1.65, 1.14, -5.45));
    staticGroup.add(this.makeBox(0.06, 0.38, 0.06, 0xd4a017, -1.8, 1.22, -5.01));
    staticGroup.add(this.makeBox(0.06, 0.38, 0.06, 0xd4a017, -1.5, 1.22, -5.01));
    this.addBoxCollider(-1.65, -5.45, 1.72, 0.9);

    // Area 51 Military Quarters variation accents
    if (isArea51) {
      if (variation === 0) {
        // Officer Barracks: olive-drab steel Footlocker with brass latches in bedroom!
        const footlocker = new THREE.Group();
        footlocker.add(this.makeBox(1.12, 0.52, 0.58, 0x3f4f32, 0, 0.26, 0, 0.72, 0.28));
        footlocker.add(this.makeBox(1.14, 0.06, 0.6, 0x2f3b25, 0, 0.44, 0, 0.65, 0.35));
        footlocker.add(this.makeBox(0.12, 0.14, 0.06, 0xd4a017, -0.34, 0.38, 0.3, 0.35, 0.75));
        footlocker.add(this.makeBox(0.12, 0.14, 0.06, 0xd4a017, 0.34, 0.38, 0.3, 0.35, 0.75));
        this.registerProp(dynamicGroup, 'house_footlocker', 'Army Footlocker', footlocker, -4.9, 0, -1.85);
      } else if (variation === 1) {
        // Classified Bunker Quarters: red-stamped CLASSIFIED wall placard in Lounge
        this.addWallBanner(
          staticGroup,
          1.95,
          0.72,
          [-4.7, 2.55, -0.27],
          0,
          '#1e293b',
          '#facc15',
          'SECTOR 51 BUNKER',
          'CLEARANCE LEVEL 4 • NO PHOTOS',
          0x000000,
          0
        );
      } else {
        // Conspiracy Theorist Quarters: UFO corkboard poster + glowing alien lava lamp!
        this.addWallBanner(
          staticGroup,
          2.05,
          0.88,
          [-4.7, 2.58, -0.27],
          0,
          '#14291d',
          '#4ade80',
          'I WANT TO BIN-LIEVE',
          'ROSWELL • HANGAR 18 • RED STRING',
          0x22c55e,
          0.16
        );
        // Eerie alien-green lava lamp on coffee table
        staticGroup.add(this.makeCyl(0.08, 0.11, 0.1, 0x334155, -4.25, 0.53, 1.85, 8, 0.4, 0.6));
        staticGroup.add(
          this.makeCyl(0.055, 0.085, 0.28, 0x4ade80, -4.25, 0.71, 1.85, 8, 0.3, 0.05, 0x22c55e, 0.55)
        );
        staticGroup.add(this.makeCyl(0.035, 0.055, 0.08, 0x334155, -4.25, 0.89, 1.85, 8, 0.4, 0.6));
      }
    }

    // =========================================================================
    // ROOM D: BATHROOM (Back-Right: x +0.3..+7.0, z -6.0..-0.5)
    // =========================================================================
    // Ceramic Bathroom Tile Floor Overlay
    staticGroup.add(this.makeBox(6.55, 0.02, 5.42, theme.bathTile, 3.65, 0.01, -3.22, 0.88, 0.02));

    // Usable Toilet at (1.55, -5.35)
    staticGroup.add(this.makeBox(0.56, 0.78, 0.28, 0xe8edf2, 1.55, 0.56, -5.7)); // Cistern tank
    staticGroup.add(this.makeCyl(0.24, 0.2, 0.44, 0xe8edf2, 1.55, 0.22, -5.28, 10)); // Bowl
    staticGroup.add(this.makeCyl(0.26, 0.26, 0.05, 0xdbe2e8, 1.55, 0.46, -5.28, 10)); // Seat
    this.addBoxCollider(1.55, -5.42, 0.72, 0.94);

    // Vanity Sink + Wall-Mounted Medicine Cabinet at (3.55, -5.42)
    staticGroup.add(this.makeBox(1.32, 0.88, 0.72, 0x6b4b35, 3.55, 0.44, -5.52));
    staticGroup.add(this.makeBox(1.38, 0.08, 0.78, 0xe5e9ed, 3.55, 0.92, -5.52));
    staticGroup.add(this.makeBox(0.58, 0.06, 0.42, 0x94a3b8, 3.55, 0.97, -5.48));
    // Mirrored Medicine Cabinet above sink
    staticGroup.add(this.makeBox(0.92, 0.82, 0.22, 0xdbe2e8, 3.55, 1.88, -5.85));
    staticGroup.add(this.makeBox(0.76, 0.66, 0.04, 0x93c5fd, 3.55, 1.88, -5.72, 0.25, 0.5));
    this.addBoxCollider(3.55, -5.52, 1.4, 0.84);

    // Walk-In Shower Stall (North-East corner, open entrance from West!)
    staticGroup.add(this.makeBox(1.85, 0.08, 2.35, 0xdce4ea, 6.02, 0.04, -4.78)); // Shower tray
    // Partition wall on South side of shower (z = -3.55)
    staticGroup.add(this.makeBox(1.6, 2.35, 0.14, 0x9db4bf, 6.18, 1.175, -3.55, 0.65, 0.05));
    this.addBoxCollider(6.18, -3.55, 1.66, 0.24);
    // Chrome shower riser & showerhead on East wall
    staticGroup.add(this.makeCyl(0.03, 0.03, 1.5, 0xcbd5e1, 6.86, 1.5, -4.75, 6, 0.35, 0.8));
    staticGroup.add(this.makeCyl(0.14, 0.06, 0.1, 0xcbd5e1, 6.66, 2.24, -4.75, 8, 0.35, 0.8));

    // =========================================================================
    // STARTLED HOMEOWNER NPC
    // =========================================================================
    const homeowner = this.registerNpc(npcGroup, {
      id: 'npc_homeowner',
      name: isArea51
        ? pick(['Major Vance', 'Sarge Miller', 'Agent Mulder', 'Conspiracy Carl', 'Corporal Jax'], rng)
        : pick(['Sharon', 'Greg', 'Dazza', 'Kylie', 'Bruce', 'Cheryl'], rng),
      x: -1.65,
      z: 1.9,
      yaw: 0.25,
      style: {
        shirtColor: isArea51
          ? variation === 2
            ? 0x15803d
            : 0x4b5d3b
          : pick([0xe06090, 0x2b8ec4, 0x7cb342, 0xe07b39, 0x9d6cc4], rng),
        pantsColor: isArea51 ? 0x1f2937 : pick([0x334155, 0x1e3a8a, 0x713f12], rng),
        skinColor: pick([0xf3c6a5, 0xe0ac69, 0xfad4c0], rng),
        hairColor: pick([0x451a03, 0xd97706, 0x9ca3af, 0x1f2937], rng),
        hatStyle: isArea51 ? (variation === 2 ? 'beanie' : 'cap') : rng() > 0.65 ? 'beanie' : 'none',
        hatColor: isArea51 ? (variation === 2 ? 0x22c55e : 0x36452a) : 0xb91c1c,
      },
      greetQuotes: isArea51
        ? [
            'HEY!! DO YOU HAVE SECTOR 51 CLEARANCE FOR THESE QUARTERS?!',
            'BREACH IN MILITARY QUARTERS!! WHO LET THE GARBO IN?!',
            'STOP LOOKING AT MY CLASSIFIED UFO FILES!!',
          ]
        : [
            'HEY!! WHO LET THE BIN MAN INSIDE?!',
            'EXCUSE ME?! THIS IS MY LIVING ROOM!!',
            'DID YOU JUST WALK STRAIGHT THROUGH MY FRONT DOOR?!',
          ],
      panicQuotes: [
        'GET OUT OF MY HOUSE!!',
        'I’M CALLING THE COUNCIL RIGHT NOW!!',
        'MY GOOD FLOORS!!',
      ],
      koQuotes: ['Ugh... my footy match... missed the final siren...'],
      propAngryQuotes: [
        'HEY!! WATCH THE FURNITURE!!',
        'THAT WAS FROM IKEA!! DO YOU KNOW HOW LONG THAT TOOK TO BUILD?!',
      ],
    });

    this.hideSpotPos = new THREE.Vector3(-4.7, 0, 4.75);

    const tvChannelNames = ['OFF', 'Footy Live', 'Bin News 7', "Bazza's Cooking", 'Weather 24/7'];

    // === HOUSE INTERACTIVE STATIONS ===
    this.stations.push(
      {
        id: 'house_couch_sit',
        localPos: new THREE.Vector3(-3.0, 0, 3.25),
        prompt: '🛋️ [E] Sit on Couch',
        cooldown: 0.6,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'sit',
            new THREE.Vector3(-4.7, INTERIOR_FLOOR_Y + 0.05, 3.35),
            Math.PI,
            'Sitting on Couch'
          );
          ctx.refillStamina(25);
          ctx.showToast('🛋️ Kicking back on the couch! (Move to stand up)', 'info');
          if (homeowner.state !== 'ko') {
            this.setNpcBubble(homeowner, 'OI! GET YOUR MUDDY BOOTS OFF MY COUCH!!', 'furious', 3.0);
          }
        },
      },
      {
        id: 'house_tv',
        localPos: new THREE.Vector3(-3.35, 0, 0.85),
        prompt: '📺 [E] Change TV Channel',
        getPrompt: () =>
          `📺 [E] Watch TV (${this.houseTvOn ? tvChannelNames[this.houseTvChannel] : 'OFF'}) — Cycle Channel`,
        cooldown: 0.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!this.houseTvOn) {
            this.houseTvOn = true;
            this.houseTvChannel = 1;
          } else {
            this.houseTvChannel = (this.houseTvChannel + 1) % 5;
            if (this.houseTvChannel === 0) {
              this.houseTvOn = false;
            }
          }
          if (this.houseTvCanvas && this.houseTvTex) {
            paintTvChannelCanvas(this.houseTvCanvas, this.houseTvChannel, this.houseTvOn);
            this.houseTvTex.needsUpdate = true;
          }
          ctx.playSound('bell');
          const chName = this.houseTvOn ? tvChannelNames[this.houseTvChannel] : 'OFF';
          ctx.showToast(`📺 TV switched to: ${chName}`, 'info');
        },
      },
      {
        id: 'house_hide',
        localPos: this.hideSpotPos.clone(),
        prompt: '🫣 [E] Hide Behind Couch — Crouch Cover & Cool Menace Fast!',
        cooldown: 1.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'crouch_cover',
            new THREE.Vector3(-4.7, INTERIOR_FLOOR_Y + 0.05, 4.78),
            Math.PI,
            'Hiding Behind Couch'
          );
          ctx.adjustMenace(-18);
          ctx.playSound('bell');
          ctx.spawnPopup('-18 MENACE', new THREE.Vector3(-4.7, INTERIOR_FLOOR_Y + 1.5, 4.5), 'cyan');
          ctx.showToast('🫣 Crouched behind the couch! Menace cooling rapidly!', 'info');
        },
      },
      {
        id: 'house_dining_chair',
        localPos: new THREE.Vector3(2.0, 0, 3.35),
        prompt: '🪑 [E] Sit at Dining Table',
        cooldown: 0.6,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'sit',
            new THREE.Vector3(2.33, INTERIOR_FLOOR_Y + 0.05, 3.35),
            Math.PI * 0.5,
            'Sitting at Dining Table'
          );
          ctx.refillStamina(20);
          ctx.showToast('🪑 Pulled up a dining chair! Waiting for dinner...', 'info');
        },
      },
      {
        id: 'house_fridge',
        localPos: new THREE.Vector3(4.8, 0, 1.35),
        prompt: '🧊 [E] Raid the Fridge — +25 HP & +40 Stamina',
        getPrompt: () =>
          this.currentConsumedStations['house_fridge']
            ? '🧊 Fridge Already Raided (Empty)'
            : '🧊 [E] Raid the Fridge — Free +25 HP & +40 Stamina (+8 Menace)',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (this.currentConsumedStations['house_fridge']) {
            ctx.showToast('🧊 Nothing left in here except expired mustard!', 'info');
            return;
          }
          this.currentConsumedStations['house_fridge'] = true;
          ctx.healPlayer(25);
          ctx.refillStamina(40);
          ctx.adjustMenace(8);
          ctx.playSound('heal');
          ctx.playSound('gibberish');
          ctx.spawnPopup('+25 HP • +40 STAMINA', new THREE.Vector3(5.3, INTERIOR_FLOOR_Y + 2.0, 0.5), 'green');
          ctx.showToast('🧊 Raided leftover lasagna & Zooper Doopers! (+8 Menace)', 'menace');
          if (homeowner.state !== 'ko') {
            homeowner.state = 'panicking';
            homeowner.panicTimer = 4.5;
            this.setNpcBubble(homeowner, 'HEY!! THAT WAS MY SUNDAY ROAST!!', 'furious', 3.4);
          }
        },
      },
      {
        id: 'house_bed_nap',
        localPos: new THREE.Vector3(-3.55, 0, -4.15),
        prompt: '🛏️ [E] Nap on Bed — +35 HP & Full Stamina',
        getPrompt: () =>
          this.currentConsumedStations['house_bed_nap']
            ? '🛏️ [E] Lie Down on Bed (Already Napped Here)'
            : '🛏️ [E] Nap on Bed — +35 HP & Full Stamina!',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          // Bed mattress spans x = -6.59..-4.37, pillows at x = -6.32, headboard at x = -6.75.
          // Lying with yaw = +PI/2 places feet near anchorPos.x and head ~1.45m toward -X,
          // so x = -4.72 centers the torso squarely on the mattress with head resting on the pillows!
          ctx.setActivityPose?.(
            'nap',
            new THREE.Vector3(-4.72, INTERIOR_FLOOR_Y + 0.58, -4.15),
            Math.PI * 0.5,
            'Napping on Bed'
          );
          if (!this.currentConsumedStations['house_bed_nap']) {
            this.currentConsumedStations['house_bed_nap'] = true;
            ctx.healPlayer(35);
            ctx.refillStamina(999);
            ctx.playSound('heal');
            ctx.spawnPopup('💤 +35 HP • FULL STAMINA', new THREE.Vector3(-5.2, INTERIOR_FLOOR_Y + 1.5, -4.15), 'green');
            ctx.showToast('🛏️ Power nap on a stranger’s bed! (+35 HP & Full Stamina)', 'info');
          } else {
            ctx.showToast('🛏️ Resting on the bed... (Already got your nap bonus here!)', 'info');
          }
        },
      },
      {
        id: 'house_toilet',
        localPos: new THREE.Vector3(1.55, 0, -4.2),
        prompt: '🚽 [E] Use Toilet',
        cooldown: 2.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.playSound('toilet');
          ctx.refillStamina(20);
          ctx.spawnPopup('🚽 FLUSH! +20 STAMINA', new THREE.Vector3(1.55, INTERIOR_FLOOR_Y + 1.35, -5.2), 'cyan');
          ctx.showToast('🚽 Ahh, much better! Remembered to flush like a legend.', 'info');
        },
      },
      {
        id: 'house_meds',
        localPos: new THREE.Vector3(3.55, 0, -4.25),
        prompt: '💊 [E] Loot Medicine Cabinet',
        getPrompt: () =>
          this.currentConsumedStations['house_meds']
            ? '💊 Medicine Cabinet (Looted Empty)'
            : '💊 [E] Loot Medicine Cabinet — First-Aid (+30 HP or $15)',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (this.currentConsumedStations['house_meds']) {
            ctx.showToast('💊 Already cleared out the medicine cabinet!', 'info');
            return;
          }
          this.currentConsumedStations['house_meds'] = true;
          ctx.adjustMenace(5);
          if (ctx.playerHp < ctx.playerMaxHp) {
            ctx.healPlayer(30);
            ctx.playSound('heal');
            ctx.spawnPopup('💊 +30 HP', new THREE.Vector3(3.55, INTERIOR_FLOOR_Y + 1.9, -5.3), 'green');
            ctx.showToast('💊 Swiped mystery painkillers & band-aids! (+30 HP, +5 Menace)', 'menace');
          } else {
            ctx.addCash?.(15);
            ctx.playSound('cash');
            ctx.spawnPopup('💊 +$15 STASH!', new THREE.Vector3(3.55, INTERIOR_FLOOR_Y + 1.9, -5.3), 'gold');
            ctx.showToast('💊 Found a cheeky $15 emergency cash stash in the cabinet! (+5 Menace)', 'cash');
          }
        },
      },
      {
        id: 'house_shower',
        localPos: new THREE.Vector3(5.2, 0, -4.75),
        prompt: '🚿 [E] Take Quick Shower — Full Stamina & Wash Off',
        cooldown: 3.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.playSound('shower');
          ctx.refillStamina(999);
          ctx.adjustMenace(-5);
          ctx.spawnPopup('🚿 FRESH & CLEAN!', new THREE.Vector3(6.0, INTERIOR_FLOOR_Y + 1.8, -4.75), 'cyan');
          ctx.showToast('🚿 Washed off the bin juice! Full Stamina & -5 Menace!', 'info');
        },
      }
    );
  }

  // =========================================================================
  // 3. THEMED NEIGHBOURHOOD PUBS / TAVERNS (ALL 4 NEIGHBOURHOODS!)
  // =========================================================================
  private buildBarRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group,
    saved: BuildingInteriorState | undefined
  ): void {
    const labelUpper = (this.currentDoorway?.label ?? '').toUpperCase();
    const pubTheme: NeighborhoodId =
      labelUpper.includes("A'LE'INN") || labelUpper.includes('ALIEN') || this.neighborhoodId === 'area51'
        ? 'area51'
        : labelUpper.includes('SNOW') || labelUpper.includes('ALPINE') || this.neighborhoodId === 'alpine'
        ? 'alpine'
        : labelUpper.includes('RUSTY') || this.neighborhoodId === 'sunnyvale'
        ? 'sunnyvale'
        : 'bayside';

    const themeCfg =
      pubTheme === 'sunnyvale'
        ? {
            shell: {
              wallColor: 0x4b2c1d,
              wainscotColor: 0x361d11,
              trimColor: 0xb45309,
              ceilingColor: 0x2b180f,
              beamColor: 0x6b3e1f,
              floorStyle: 'tavern_boards' as FloorTextureStyle,
            },
            bannerBg: '#14261c',
            bannerFg: '#f59e0b',
            bannerTitle: 'THE RUSTY BIN PUB',
            bannerSub: 'COLD TINS & SCHOONERS $8 • PARMI & SCHNITTY $12 • LIVE JUKEBOX',
            bannerEmissive: 0xd97706,
            bannerEmissiveInt: 0.2,
            windowFrame: 0x6b3e1f,
            counterBase: 0x5c3317,
            counterTop: 0x92400e,
            feltColor: 0x15803d,
            jukeColor: 0x9a3412,
            jukeFaceColor: 0xfbbf24,
            jukeEmissive: 0xf59e0b,
            stoolColor: 0xb91c1c,
            bartenderName: 'Bartender Bazza',
            bartenderShirt: 0x166534,
            bartenderApron: 0x1c1917,
            bartenderGreets: [
              "G'day cobber! Welcome to The Rusty Bin Pub! Cold tins & schooners on tap!",
              'Pull up a stool! Best cold tins & chicken parmi in Sunnyvale!',
            ],
            patronName: 'Pub Regular Reg',
            patronShirt: 0xf59e0b,
            patronHat: 0x15803d,
            patronGreets: [
              'Carn the Bin Chickens! Crank another Aussie classic on the jukebox!',
              'Best cold tins & schooners in Sunnyvale, right here mate!',
            ],
            drinkPrompt: '🍺 [E] Buy Cold Tin / Schooner ($8) — Repeatable!',
            drinkPopup: '🍺 COLD TIN! +1 BUZZ',
            drinkToast: '🍺 Cracked an ice-cold schooner at The Rusty Bin Pub!',
            drinkReply: 'Down the hatch, legend! Ready for another cold tin?',
            foodPrompt: '🍽️ [E] Buy Chicken Parmi ($12) — +45 HP & Full Stamina',
            foodToast: '🍽️ Golden Chicken Parmi & chips at The Rusty Bin Pub! (+45 HP)',
            foodReply: 'Melted cheese & napoli sauce done proper, cobber!',
          }
        : pubTheme === 'alpine'
        ? {
            shell: {
              wallColor: 0x593722,
              wainscotColor: 0x3b2313,
              trimColor: 0xc2851e,
              ceilingColor: 0x2e1b10,
              beamColor: 0x6b3e1f,
              floorStyle: 'chalet_timber' as FloorTextureStyle,
            },
            bannerBg: '#3b111a',
            bannerFg: '#fbbf24',
            bannerTitle: 'ALPINE SNOW-BUNNY TAVERN',
            bannerSub: 'GLÜHWEIN & SCHNAPPS $8 • HOT FONDUE $12 • APRÈS-SKI JUKEBOX',
            bannerEmissive: 0xf59e0b,
            bannerEmissiveInt: 0.22,
            windowFrame: 0x6b3e1f,
            counterBase: 0x6b3e1f,
            counterTop: 0xa16207,
            feltColor: 0x991b1b,
            jukeColor: 0x7f1d1d,
            jukeFaceColor: 0xfde047,
            jukeEmissive: 0xf97316,
            stoolColor: 0x991b1b,
            bartenderName: 'Bartender Hans',
            bartenderShirt: 0xf1f5f9,
            bartenderApron: 0x7f1d1d,
            bartenderGreets: [
              'Willkommen to the Snow-Bunny Tavern! Hot Glühwein & Schnapps $8!',
              'Warm up by the hearth, bin driver! Fresh fondue & spiced Glühwein!',
            ],
            patronName: 'Ski Bum Franz',
            patronShirt: 0x2563eb,
            patronHat: 0xdc2626,
            patronGreets: [
              'Fresh powder out there! Crank the après-ski jukebox, ja?!',
              'Zwei Glühwein bitte! My ski boots are frozen solid!',
            ],
            drinkPrompt: '🍷 [E] Buy Glühwein / Schnapps ($8) — Repeatable!',
            drinkPopup: '🍷 GLÜHWEIN! +1 BUZZ',
            drinkToast: '🍷 Downed a steaming mug of Glühwein & Schnapps at Snow-Bunny Tavern!',
            drinkReply: 'Prost! That alpine schnapps puts hair on your chest!',
            foodPrompt: '🧀 [E] Buy Alpine Fondue Platter ($12) — +45 HP & Full Stamina',
            foodToast: '🧀 Piping hot Alpine Cheese Fondue & crusty bread! (+45 HP)',
            foodReply: 'Wunderbar! Nothing beats melted Swiss cheese after a blizzard!',
          }
        : pubTheme === 'area51'
        ? {
            shell: {
              wallColor: 0x1a2621,
              wainscotColor: 0x38281c,
              trimColor: 0x22c55e,
              ceilingColor: 0x111815,
              beamColor: 0x293630,
              floorStyle: 'tavern_boards' as FloorTextureStyle,
            },
            bannerBg: '#041a10',
            bannerFg: '#4ade80',
            bannerTitle: "THE LITTLE A'LE'INN",
            bannerSub: 'ROSWELLED IPA & QUANTUM RUM $8 • SAUCER BURGER $12 • UFO JUKEBOX',
            bannerEmissive: 0x22c55e,
            bannerEmissiveInt: 0.28,
            windowFrame: 0x334155,
            counterBase: 0x27332d,
            counterTop: 0x14532d,
            feltColor: 0x16a34a,
            jukeColor: 0x1e293b,
            jukeFaceColor: 0x4ade80,
            jukeEmissive: 0x22c55e,
            stoolColor: 0x15803d,
            bartenderName: 'Bartender Connie',
            bartenderShirt: 0x111827,
            bartenderApron: 0x15803d,
            bartenderGreets: [
              "Welcome to The Little A'Le'Inn! Roswelled IPA & Quantum Rum — $8!",
              'Keep your voice down, MIB agents drink here too... fancy a Quantum Rum?',
            ],
            patronName: 'Conspiracy Dale',
            patronShirt: 0x4d7c0f,
            patronHat: 0x94a3b8,
            patronGreets: [
              'I swear a saucer abducted my yellow recycling bin last Tuesday, man!',
              'Put some cosmic desert rock on that UFO jukebox!',
            ],
            drinkPrompt: '👽 [E] Buy Roswelled IPA / Quantum Rum ($8) — Repeatable!',
            drinkPopup: '👽 QUANTUM RUM! +1 BUZZ',
            drinkToast: "👽 Sunk a glowing Roswelled IPA & Quantum Rum at The Little A'Le'Inn!",
            drinkReply: 'Careful — Quantum Rum hits you in three parallel dimensions!',
            foodPrompt: '🛸 [E] Buy Alien Saucer Burger ($12) — +45 HP & Full Stamina',
            foodToast: "🛸 Devoured a sizzling Alien Saucer Burger at The Little A'Le'Inn! (+45 HP)",
            foodReply: 'Secret sauce straight from Hangar 18! (Legally not radioactive.)',
          }
        : {
            shell: {
              wallColor: 0x3b1e28,
              wainscotColor: 0x452617,
              trimColor: 0x854d0e,
              ceilingColor: 0x261712,
              beamColor: 0x5c361a,
              floorStyle: 'tavern_boards' as FloorTextureStyle,
            },
            bannerBg: '#141538',
            bannerFg: '#22d3ee',
            bannerTitle: 'SUNSET BEACH TAVERN',
            bannerSub: 'COLD ONES $8 • PUB SCHNITTY $12 • LIVE JUKEBOX',
            bannerEmissive: 0x22d3ee,
            bannerEmissiveInt: 0.24,
            windowFrame: 0x5c3317,
            counterBase: 0x5c3317,
            counterTop: 0x92400e,
            feltColor: 0x15803d,
            jukeColor: 0x7c2d12,
            jukeFaceColor: 0xf472b6,
            jukeEmissive: 0xec4899,
            stoolColor: 0xb91c1c,
            bartenderName: 'Bartender Mick',
            bartenderShirt: 0xeaeef2,
            bartenderApron: 0x18181b,
            bartenderGreets: [
              'Welcome to Sunset Beach Tavern! $8 Cold Ones & $12 Schnittys!',
              'Pull up a stool! Best cold schooners on the coast!',
            ],
            patronName: 'Pub Regular Davo',
            patronShirt: 0x0ea5e9,
            patronHat: 0x16a34a,
            patronGreets: ['Rack ’em up, mate! Jukebox is pumping tonight!'],
            drinkPrompt: '🍺 [E] Buy Cold One / Schooner ($8) — Repeatable!',
            drinkPopup: '🍺 COLD ONE! +1 BUZZ',
            drinkToast: '🍺 Sunk an ice-cold schooner at Sunset Beach Tavern!',
            drinkReply: 'Down the hatch! Ready for another cold one, legend?',
            foodPrompt: '🍽️ [E] Buy Pub Schnitty ($12) — +45 HP & Full Stamina',
            foodToast: '🍽️ Crispy golden Pub Schnitty with gravy! (+45 HP)',
            foodReply: 'Extra peppercorn gravy on the side, cobber!',
          };

    this.buildRoomShell(staticGroup, themeCfg.shell);

    // High-contrast neighbourhood pub banner!
    this.addWallBanner(
      staticGroup,
      5.4,
      1.25,
      [-1.4, 3.18, -ROOM_HALF_D + 0.06],
      0,
      themeCfg.bannerBg,
      themeCfg.bannerFg,
      themeCfg.bannerTitle,
      themeCfg.bannerSub,
      themeCfg.bannerEmissive,
      themeCfg.bannerEmissiveInt
    );

    // Scenic windows on West & East walls
    this.buildScenicWindow(
      staticGroup,
      2.2,
      1.35,
      [-ROOM_HALF_W + 0.04, 2.25, 0.8],
      Math.PI * 0.5,
      themeCfg.windowFrame,
      false,
      pubTheme
    );
    this.buildScenicWindow(
      staticGroup,
      2.2,
      1.35,
      [ROOM_HALF_W - 0.04, 2.25, 1.4],
      -Math.PI * 0.5,
      themeCfg.windowFrame,
      false,
      pubTheme
    );

    // Long Timber Bar Counter
    staticGroup.add(this.makeBox(5.2, 1.12, 1.05, themeCfg.counterBase, -1.8, 0.56, -3.65));
    staticGroup.add(this.makeBox(5.4, 0.1, 1.24, themeCfg.counterTop, -1.8, 1.16, -3.65));
    this.addBoxCollider(-1.8, -3.65, 5.42, 1.26);

    // Brass / chrome beer tap tower + food display on bar
    const tapCol = pubTheme === 'area51' ? 0x4ade80 : 0xd4a017;
    staticGroup.add(this.makeCyl(0.08, 0.11, 0.55, tapCol, -2.8, 1.48, -3.55, 8, 0.35, 0.75));
    staticGroup.add(this.makeBox(0.55, 0.12, 0.12, tapCol, -2.8, 1.72, -3.55, 0.35, 0.75));
    staticGroup.add(this.makeCyl(0.24, 0.24, 0.06, 0xe2e8f0, -0.6, 1.24, -3.52, 8));
    staticGroup.add(
      this.makeBox(0.32, 0.07, 0.24, pubTheme === 'alpine' ? 0xfacc15 : 0xd97706, -0.6, 1.29, -3.52)
    );

    // Backlit bottle shelf
    staticGroup.add(this.makeBox(4.4, 0.12, 0.38, 0x451a03, -1.8, 1.75, -5.7));
    const bottleCols =
      pubTheme === 'area51'
        ? [0x4ade80, 0x22c55e, 0xa855f7, 0x38bdf8, 0x84cc16]
        : [0x22c55e, 0xf59e0b, 0xef4444, 0x38bdf8, 0xa855f7];
    for (let i = 0; i < 8; i++) {
      const bCol = bottleCols[i % bottleCols.length];
      staticGroup.add(
        this.makeCyl(
          0.06,
          0.07,
          0.34,
          bCol,
          -3.6 + i * 0.5,
          1.98,
          -5.7,
          6,
          0.35,
          0.15,
          pubTheme === 'area51' ? bCol : 0x000000,
          pubTheme === 'area51' ? 0.35 : 0
        )
      );
    }

    // Pub-Specific Signature Decor!
    if (pubTheme === 'sunnyvale') {
      // Decorative Golden/Rusty Wheelie Bin Trophy mounted behind the bar!
      staticGroup.add(this.makeBox(0.42, 0.56, 0.38, 0xb45309, -4.75, 1.55, -5.55, 0.55, 0.45));
      staticGroup.add(this.makeBox(0.46, 0.08, 0.42, 0x92400e, -4.75, 1.86, -5.55, 0.5, 0.5));
      const warmPubLight = new THREE.PointLight(0xf59e0b, 1.15, 9, 1.5);
      warmPubLight.position.set(-1.8, 2.5, -2.5);
      this.roomRoot.add(warmPubLight);
    } else if (pubTheme === 'alpine') {
      // Cozy Glowing Stone Fireplace along West Wall!
      const fx = -6.45;
      const fz = -2.25;
      staticGroup.add(this.makeBox(1.05, 1.55, 2.15, 0x57534e, fx, 0.775, fz, 0.92, 0.04));
      staticGroup.add(this.makeBox(0.75, 2.85, 1.35, 0x44403c, fx - 0.12, 2.95, fz, 0.92, 0.04));
      staticGroup.add(this.makeBox(1.16, 0.14, 2.32, 0x78350f, fx + 0.05, 1.58, fz));
      staticGroup.add(this.makeBox(0.6, 0.85, 1.25, 0x1c1917, fx + 0.25, 0.52, fz));
      this.addBoxCollider(fx, fz, 1.15, 2.25);

      const fireGroup = new THREE.Group();
      fireGroup.position.set(fx + 0.35, 0.35, fz);
      fireGroup.add(
        this.makeBox(0.28, 0.34, 0.56, 0xf97316, 0, 0.16, 0, 0.4, 0.05, 0xf97316, 0.65)
      );
      fireGroup.add(
        this.makeBox(0.18, 0.46, 0.32, 0xfacc15, 0.05, 0.24, 0, 0.3, 0.05, 0xfde047, 0.75)
      );
      this.roomRoot.add(fireGroup);

      const fireLight = new THREE.PointLight(0xf97316, 1.85, 10, 1.4);
      fireLight.position.set(fx + 0.95, 1.05, fz);
      this.roomRoot.add(fireLight);
      this.animatedGlows.push({
        kind: 'fire',
        light: fireLight,
        mesh: fireGroup,
        baseIntensity: 1.85,
        baseY: 0.35,
        pulseBoost: 0,
      });
    } else if (pubTheme === 'area51') {
      // Retro Hanging Mini-UFO Saucer from ceiling + Neon Green Bar Under-Glow!
      staticGroup.add(
        this.makeCyl(0.18, 0.95, 0.22, 0x64748b, 0.1, 3.65, -0.35, 12, 0.35, 0.65)
      );
      staticGroup.add(
        this.makeCyl(0.38, 0.42, 0.22, 0x4ade80, 0.1, 3.82, -0.35, 10, 0.25, 0.15, 0x22c55e, 0.55)
      );
      staticGroup.add(this.makeBox(5.2, 0.07, 0.07, 0x4ade80, -1.8, 1.1, -3.02, 0.3, 0.1, 0x22c55e, 0.55));
      const neonBarLight = new THREE.PointLight(0x22c55e, 1.35, 10, 1.5);
      neonBarLight.position.set(-1.6, 2.35, -2.2);
      this.roomRoot.add(neonBarLight);
    }

    // Pool Table (themed felt + collider)
    staticGroup.add(this.makeBox(2.8, 0.28, 1.65, themeCfg.counterBase, 2.5, 0.86, 0.8));
    staticGroup.add(this.makeBox(2.5, 0.06, 1.38, themeCfg.feltColor, 2.5, 1.02, 0.8));
    for (const [lx, lz] of [
      [-1.15, -0.64],
      [1.15, -0.64],
      [-1.15, 0.64],
      [1.15, 0.64],
    ]) {
      staticGroup.add(this.makeBox(0.18, 0.82, 0.18, 0x3f2210, 2.5 + lx, 0.41, 0.8 + lz));
    }
    this.addBoxCollider(2.5, 0.8, 2.86, 1.72);

    // Interactive & Punchable Retro Jukebox (Defaults ON when entering tavern!)
    this.activeJukeboxPlaying = saved?.jukeboxPlaying !== undefined ? saved.jukeboxPlaying : true;
    const jx = 5.35;
    const jz = -4.4;
    this.jukeboxPos = new THREE.Vector3(jx, 0, jz);
    staticGroup.add(this.makeBox(1.25, 2.05, 0.95, themeCfg.jukeColor, jx, 1.025, jz, 0.5, 0.2));
    this.addBoxCollider(jx, jz, 1.34, 1.04);

    const jukeMat = createFlatMat(
      this.resources,
      themeCfg.jukeFaceColor,
      0.4,
      0.1,
      themeCfg.jukeEmissive,
      this.activeJukeboxPlaying ? 0.28 : 0.04
    );
    const jukeFace = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 0.12), jukeMat);
    jukeFace.position.set(jx, 1.15, jz + 0.46);
    staticGroup.add(jukeFace);
    const jukeLight = new THREE.PointLight(
      themeCfg.jukeFaceColor,
      this.activeJukeboxPlaying ? 1.15 : 0.15,
      7,
      1.5
    );
    jukeLight.position.set(jx, 1.5, jz + 0.9);
    this.roomRoot.add(jukeLight);
    const jukeGlow: AnimatedGlowTarget = {
      kind: 'jukebox',
      mat: jukeMat,
      light: jukeLight,
      baseIntensity: 0.28,
      baseY: 1.15,
      pulseBoost: 0,
    };
    this.animatedGlows.push(jukeGlow);

    // NPCs
    const bartender = this.registerNpc(npcGroup, {
      id: 'npc_bartender',
      name: themeCfg.bartenderName,
      x: -1.8,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: themeCfg.bartenderShirt,
        pantsColor: 0x1e293b,
        skinColor: 0xe8b490,
        hairColor: 0x3b2314,
        apronColor: themeCfg.bartenderApron,
      },
      greetQuotes: themeCfg.bartenderGreets,
      panicQuotes: ['OI!! TAKE IT OUTSIDE!!', 'BARRED FOR LIFE, MATE!!'],
      koQuotes: ['Ugh... last drinks... called early...'],
      propAngryQuotes: ['HEY!! NOT THE BAR STOOLS!!', 'WHO’S PAYING FOR THAT CRATE?!'],
    });

    const patron = this.registerNpc(npcGroup, {
      id: 'npc_bar_patron',
      name: themeCfg.patronName,
      x: 4.75,
      z: 0.85,
      yaw: -Math.PI * 0.55,
      style: {
        shirtColor: themeCfg.patronShirt,
        pantsColor: 0x475569,
        skinColor: 0xf1c27d,
        hairColor: 0x92400e,
        hatStyle: pubTheme === 'alpine' ? 'beanie' : 'cap',
        hatColor: themeCfg.patronHat,
      },
      greetQuotes: themeCfg.patronGreets,
      panicQuotes: ['WHOA! EASY TIGER!!', 'I ONLY HAD TWO SCHOONERS!!'],
      koQuotes: ['Zzz... great night out...'],
      propAngryQuotes: ['OI! WATCH MY POOL SHOT!!'],
    });

    const toggleJukebox = (ctx: InteriorActionContext, viaPunch: boolean) => {
      this.activeJukeboxPlaying = !this.activeJukeboxPlaying;
      jukeGlow.pulseBoost = 1.1;
      ctx.setJukeboxPlaying?.(this.activeJukeboxPlaying);
      this.notifyJukebox(this.activeJukeboxPlaying);
      ctx.playSound('jukebox');
      const stateLabel = this.activeJukeboxPlaying ? 'MUSIC ON!' : 'MUSIC OFF!';
      ctx.spawnPopup(`🎵 JUKEBOX ${stateLabel}`, new THREE.Vector3(jx, INTERIOR_FLOOR_Y + 2.2, jz + 0.3), 'cyan');
      ctx.showToast(
        viaPunch
          ? `👊 Fonzie-smacked the Jukebox — ${stateLabel}`
          : `🎵 Jukebox toggled — ${stateLabel}`,
        'info'
      );
      if (patron.state !== 'ko') {
        patron.waveTimer = 1.2;
        this.setNpcBubble(
          patron,
          this.activeJukeboxPlaying ? 'YEEAAAH!! CRANK THAT CLASSIC!! 🎸' : 'Aw mate, who killed the tunes?!',
          this.activeJukeboxPlaying ? 'cheer' : 'annoyed',
          3.0
        );
      }
    };
    this.jukeboxToggleFn = toggleJukebox;

    this.stations.push(
      {
        id: 'bar_cold_one',
        localPos: new THREE.Vector3(-3.0, 0, -2.3),
        prompt: themeCfg.drinkPrompt,
        cooldown: 0.65,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(8)) {
            ctx.showToast('Need $8 for a drink at the bar!', 'info');
            if (bartender.state !== 'ko') {
              this.setNpcBubble(bartender, 'No tick on drinks, mate — $8 cash!', 'annoyed', 2.8);
            }
            return;
          }
          ctx.addDrunk?.(1.0);
          ctx.refillStamina(25);
          ctx.playSound('drink');
          ctx.spawnPopup(themeCfg.drinkPopup, new THREE.Vector3(-3.0, INTERIOR_FLOOR_Y + 1.95, -3.1), 'gold');
          ctx.showToast(themeCfg.drinkToast, 'cash');
          if (bartender.state !== 'ko') {
            this.setNpcBubble(bartender, themeCfg.drinkReply, 'cheer', 3.0);
          }
        },
      },
      {
        id: 'bar_schnitty',
        localPos: new THREE.Vector3(-0.6, 0, -2.3),
        prompt: themeCfg.foodPrompt,
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(12)) {
            ctx.showToast('Need $12 for a hot pub feed!', 'info');
            if (bartender.state !== 'ko') {
              this.setNpcBubble(bartender, 'Tab’s closed, mate — $12 for food!', 'annoyed', 2.8);
            }
            return;
          }
          ctx.healPlayer(45);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('🍽️ +45 HP • FULL STAMINA', new THREE.Vector3(-0.6, INTERIOR_FLOOR_Y + 1.95, -3.1), 'green');
          ctx.showToast(themeCfg.foodToast, 'cash');
          if (bartender.state !== 'ko') {
            this.setNpcBubble(bartender, themeCfg.foodReply, 'cheer', 3.0);
          }
        },
      },
      {
        id: 'bar_jukebox',
        localPos: new THREE.Vector3(4.3, 0, -3.4),
        prompt: '🎵 [E] Toggle Jukebox Music',
        getPrompt: () =>
          `🎵 [E] or [F] Punch Jukebox — Turn Music ${this.activeJukeboxPlaying ? 'OFF' : 'ON'}`,
        cooldown: 0.7,
        cooldownTimer: 0,
        onInteract: (ctx) => toggleJukebox(ctx, false),
      }
    );

    // Punchable Props (individual separate props!)
    this.registerProp(dynamicGroup, 'bar_stool_1', 'Bar Stool', this.buildStoolGroup(themeCfg.stoolColor), -3.5, 0, -2.1);
    this.registerProp(dynamicGroup, 'bar_stool_2', 'Bar Stool', this.buildStoolGroup(themeCfg.stoolColor), -1.7, 0, -2.1);

    const crate = new THREE.Group();
    crate.add(this.makeBox(0.75, 0.56, 0.58, 0x92400e, 0, 0.28, 0));
    for (const bx of [-0.18, 0, 0.18]) {
      crate.add(this.makeCyl(0.06, 0.06, 0.34, 0x16a34a, bx, 0.62, 0, 6));
    }
    this.registerProp(dynamicGroup, 'bar_crate', 'Bottle Crate', crate, -5.0, 0, 0.15);

    const pubTbl = new THREE.Group();
    pubTbl.add(this.makeCyl(0.55, 0.55, 0.08, themeCfg.counterBase, 0, 0.96, 0, 8));
    pubTbl.add(this.makeCyl(0.09, 0.14, 0.94, 0x292524, 0, 0.47, 0, 6));
    this.registerProp(dynamicGroup, 'bar_table', 'Pub Table', pubTbl, -4.4, 0, 2.35);
  }

  // =========================================================================
  // 4. BEACHSIDE CAFE (Warmer Styling, Terracotta Floor, 3 Seated Customers!)
  // =========================================================================
  private buildCafeRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xf2e8d9,
      wainscotColor: 0xb36a4a,
      trimColor: 0x7c3a1f,
      ceilingColor: 0xede3d2,
      beamColor: 0x875030,
      floorStyle: 'cafe_terrazzo',
    });

    // Crisp auto-fit BEACHSIDE CAFE signage
    this.addWallBanner(
      staticGroup,
      4.8,
      1.25,
      [-0.6, 3.1, -ROOM_HALF_D + 0.06],
      0,
      '#1e293b',
      '#f59e0b',
      'BEACHSIDE CAFE',
      'DOUBLE FLAT WHITE $12 • COASTAL PASTRIES',
      0x000000,
      0
    );

    // Ocean-View Framed Scenic Windows on West & East Walls
    this.buildScenicWindow(staticGroup, 2.5, 1.5, [-ROOM_HALF_W + 0.04, 2.25, 0.4], Math.PI * 0.5, 0x7c4a26);
    this.buildScenicWindow(staticGroup, 2.5, 1.5, [ROOM_HALF_W - 0.04, 2.25, 0.4], -Math.PI * 0.5, 0x7c4a26);

    // Espresso Bar Counter
    staticGroup.add(this.makeBox(4.8, 1.04, 1.05, 0x874a26, -0.8, 0.52, -3.65));
    staticGroup.add(this.makeBox(4.95, 0.1, 1.18, 0xe8dbc5, -0.8, 1.08, -3.65));
    this.addBoxCollider(-0.8, -3.65, 4.98, 1.22);

    // Chrome Espresso Machine
    staticGroup.add(this.makeBox(0.95, 0.62, 0.56, 0xb8c2cc, -2.0, 1.44, -3.65, 0.35, 0.72));
    staticGroup.add(this.makeBox(0.82, 0.14, 0.4, 0x1e293b, -2.0, 1.78, -3.65, 0.45, 0.45));
    // Pastry Glass Case (subtle emissive <= 0.15 so zero bloom!)
    staticGroup.add(this.makeBox(1.35, 0.68, 0.72, 0xcbdde6, 0.4, 1.46, -3.58, 0.35, 0.08, 0xf3d88c, 0.14));
    for (let i = 0; i < 4; i++) {
      staticGroup.add(this.makeCyl(0.11, 0.13, 0.1, 0xc26d2a, -0.05 + i * 0.3, 1.24, -3.55, 6));
    }

    // Potted Palms in back corners (with colliders)
    const palmL = this.buildPottedPlantGroup(0xb45309);
    palmL.position.set(-5.7, 0, -4.8);
    const palmR = this.buildPottedPlantGroup(0xb45309);
    palmR.position.set(5.7, 0, -4.8);
    staticGroup.add(palmL, palmR);
    this.addBoxCollider(-5.7, -4.8, 0.9, 0.9);
    this.addBoxCollider(5.7, -4.8, 0.9, 0.9);

    // 3 Static Bistro Tables with Coffee Cups & Seated Customers!
    const addSeatedBistroSet = (tx: number, tz: number, chairOffsetX: number, customerYaw: number) => {
      // Round bistro table
      staticGroup.add(this.makeCyl(0.56, 0.56, 0.07, 0xe8ded0, tx, 0.78, tz, 10));
      staticGroup.add(this.makeCyl(0.06, 0.08, 0.74, 0x3b2f2a, tx, 0.37, tz, 6));
      staticGroup.add(this.makeCyl(0.28, 0.3, 0.04, 0x3b2f2a, tx, 0.02, tz, 8));
      // Coffee cup + croissant on table
      staticGroup.add(this.makeCyl(0.07, 0.06, 0.12, 0xf5f5f4, tx + chairOffsetX * 0.25, 0.87, tz, 7));
      staticGroup.add(this.makeBox(0.16, 0.07, 0.11, 0xc26d2a, tx - chairOffsetX * 0.2, 0.85, tz + 0.12));
      this.addBoxCollider(tx, tz, 1.18, 1.18);

      // Chair underneath seated customer
      const chair = this.buildChairGroup(0x78350f, 0xd97706);
      chair.position.set(tx + chairOffsetX, 0, tz);
      chair.rotation.y = customerYaw;
      staticGroup.add(chair);
      this.addBoxCollider(tx + chairOffsetX, tz, 0.62, 0.62);
    };

    addSeatedBistroSet(-4.0, 0.2, -0.78, Math.PI * 0.5);
    addSeatedBistroSet(-4.0, 2.5, -0.78, Math.PI * 0.5);
    addSeatedBistroSet(3.9, 0.4, 0.78, -Math.PI * 0.5);

    // Barista NPC
    const barista = this.registerNpc(npcGroup, {
      id: 'npc_barista',
      name: 'Barista Chloe',
      x: -0.8,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0xede0cc,
        pantsColor: 0x292524,
        skinColor: 0xf3c6a5,
        hairColor: 0x78350f,
        apronColor: 0x14532d,
        hatStyle: 'beanie',
        hatColor: 0x9a3412,
      },
      greetQuotes: [
        'Welcome to Beachside Cafe! Double Flat White ready in two ticks!',
        'Freshly roasted coastal blend today!',
      ],
      panicQuotes: ['WHOA!! NOT THE ESPRESSO MACHINE!!', 'DECAF! YOU NEED DECAF!!'],
      koQuotes: ['Ugh... spilled the oat milk...'],
      propAngryQuotes: ['HEY!! WATCH THE PATRONS!!', 'NOT MY CHALKBOARD A-FRAME!!'],
    });

    // 3 Seated Cafe Customers sipping coffee!
    this.registerNpc(npcGroup, {
      id: 'npc_cafe_cust_1',
      name: 'Surfer Kai',
      x: -4.78,
      z: 0.2,
      yaw: Math.PI * 0.5,
      activityRole: 'seated',
      style: {
        shirtColor: 0x0ea5e9,
        pantsColor: 0xd97706,
        skinColor: 0xe6ad80,
        hairColor: 0xfacc15,
      },
      greetQuotes: ['Epic swell out there today, mate... *sip*'],
      panicQuotes: ['WHOA BRO! YOU SPILLED MY OAT LATTE!!', 'NOT COOL, BIN DUDE!!'],
      koQuotes: ['Ugh... wiped out... at the cafe...'],
      propAngryQuotes: ['EASY MATE! MY AVO TOAST!!'],
    });

    this.registerNpc(npcGroup, {
      id: 'npc_cafe_cust_2',
      name: 'Blogger Maddy',
      x: -4.78,
      z: 2.5,
      yaw: Math.PI * 0.5,
      activityRole: 'seated',
      style: {
        shirtColor: 0xe879a0,
        pantsColor: 0x334155,
        skinColor: 0xf5d0b5,
        hairColor: 0x451a03,
      },
      greetQuotes: ['Hold on, photographing my latte art...'],
      panicQuotes: ['OMG!! YOU RUINED MY VLOG!!', 'WHO LET A GARBO IN HERE?!'],
      koQuotes: ['Ugh... unsubscribing...'],
      propAngryQuotes: ['EXCUSE ME?! MY MACBOOK!!'],
    });

    this.registerNpc(npcGroup, {
      id: 'npc_cafe_cust_3',
      name: 'Local Kev',
      x: 4.68,
      z: 0.4,
      yaw: -Math.PI * 0.5,
      activityRole: 'seated',
      style: {
        shirtColor: 0x16a34a,
        pantsColor: 0x475569,
        skinColor: 0xf1c29b,
        hairColor: 0x9ca3af,
        hatStyle: 'cap',
        hatColor: 0x1e3a8a,
      },
      greetQuotes: ['Best croissant in Bayside, right here!'],
      panicQuotes: ['OI!! LET A BLOKE DRINK HIS LONG BLACK IN PEACE!!', 'BLOODY HELL!!'],
      koQuotes: ['Ugh... forgot to put my yellow bin out...'],
      propAngryQuotes: ['WATCH IT, YOUNG FELLA!!'],
    });

    this.stations.push({
      id: 'cafe_counter',
      localPos: new THREE.Vector3(-0.8, 0, -2.3),
      prompt: '☕ [E] Buy Double Flat White ($12) — +40 HP & Full Stamina',
      cooldown: 1.0,
      cooldownTimer: 0,
      onInteract: (ctx) => {
        if (!ctx.spendCash(12)) {
          ctx.showToast('Need $12 for a Double Flat White!', 'info');
          if (barista.state !== 'ko') {
            this.setNpcBubble(barista, 'Sorry mate, $12 for the double shot!', 'annoyed', 2.8);
          }
          return;
        }
        ctx.healPlayer(40);
        ctx.refillStamina(999);
        ctx.playSound('cash');
        ctx.playSound('heal');
        ctx.spawnPopup('+40 HP • FULL STAMINA', new THREE.Vector3(-0.8, INTERIOR_FLOOR_Y + 1.9, -3.0), 'green');
        ctx.showToast('☕ Velvety Double Flat White! (+40 HP & Full Stamina)', 'cash');
        if (barista.state !== 'ko') {
          this.setNpcBubble(barista, 'Silky microfoam! Even drew a little wheelie bin on top!', 'cheer', 3.0);
        }
      },
    });

    // Punchable Props
    this.registerProp(dynamicGroup, 'cafe_chair_extra', 'Cafe Chair', this.buildChairGroup(0x78350f, 0xd97706), 2.5, 0, 2.3);
    const aFrame = new THREE.Group();
    const boardF = this.makeBox(0.75, 1.05, 0.06, 0x1c1917, 0, 0.54, 0.14);
    boardF.rotation.x = -0.18;
    const boardB = this.makeBox(0.75, 1.05, 0.06, 0x1c1917, 0, 0.54, -0.14);
    boardB.rotation.x = 0.18;
    aFrame.add(boardF, boardB);
    this.registerProp(dynamicGroup, 'cafe_aframe', 'Menu A-Frame', aFrame, 4.7, 0, 2.8);
  }

  // =========================================================================
  // 5. IRON BIN GYM (Detailed Treadmills, Usable Stations, 4 Animated Gym-Goers!)
  // =========================================================================
  private buildGymRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x384556,
      wainscotColor: 0x1e293b,
      trimColor: 0xd4a017,
      ceilingColor: 0x1e293b,
      beamColor: 0x475569,
      floorStyle: 'gym_rubber',
    });

    this.addWallBanner(
      staticGroup,
      5.0,
      1.2,
      [0.4, 3.25, -ROOM_HALF_D + 0.06],
      0,
      '#111827',
      '#facc15',
      'IRON BIN GYM',
      'TREADMILLS • WEIGHT RACK • HEAVY BAG',
      0xf59e0b,
      0.18
    );

    // Scenic Gym Window on East wall
    this.buildScenicWindow(staticGroup, 2.8, 1.5, [ROOM_HALF_W - 0.04, 2.35, 1.4], -Math.PI * 0.5, 0x1e293b);

    // Protein Shake Bar Counter (North-West)
    staticGroup.add(this.makeBox(3.0, 1.04, 0.95, 0x1e293b, -4.1, 0.52, -4.3));
    staticGroup.add(this.makeBox(3.15, 0.1, 1.08, 0xd4a017, -4.1, 1.08, -4.3));
    staticGroup.add(this.makeCyl(0.14, 0.14, 0.42, 0x38bdf8, -4.6, 1.34, -4.3, 8));
    staticGroup.add(this.makeCyl(0.16, 0.16, 0.36, 0xdc2626, -3.5, 1.3, -4.3, 8));
    this.addBoxCollider(-4.1, -4.3, 3.18, 1.12);

    // Squat / Weight Rack + Bench Press (North-East)
    const srX = 4.65;
    const srZ = -4.1;
    for (const dx of [-0.95, 0.95]) {
      for (const dz of [-0.65, 0.65]) {
        staticGroup.add(this.makeBox(0.12, 2.4, 0.12, 0xdc2626, srX + dx, 1.2, srZ + dz, 0.5, 0.45));
      }
      staticGroup.add(this.makeBox(0.12, 0.12, 1.4, 0xdc2626, srX + dx, 2.38, srZ, 0.5, 0.45));
    }
    const bar = this.makeCyl(0.035, 0.035, 2.6, 0xcbd5e1, srX, 1.42, srZ + 0.55, 8, 0.3, 0.8);
    bar.rotation.z = Math.PI * 0.5;
    staticGroup.add(bar);
    for (const side of [-1.05, 1.05]) {
      const plate = this.makeCyl(0.32, 0.32, 0.1, 0x111827, srX + side, 1.42, srZ + 0.55, 10, 0.6, 0.4);
      plate.rotation.z = Math.PI * 0.5;
      staticGroup.add(plate);
    }
    // Integrated flat press bench inside rack
    staticGroup.add(this.makeBox(0.54, 0.12, 1.35, 0x111827, srX, 0.52, srZ + 0.2));
    staticGroup.add(this.makeBox(0.14, 0.48, 0.14, 0x475569, srX, 0.24, srZ - 0.3));
    staticGroup.add(this.makeBox(0.14, 0.48, 0.14, 0x475569, srX, 0.24, srZ + 0.72));
    this.addBoxCollider(srX, srZ, 2.3, 1.75);

    // 3 Detailed Multi-Part Low-Poly Treadmills along West Wall!
    for (const tz of [-1.5, 0.45, 2.4]) {
      this.buildDetailedTreadmill(staticGroup, -5.35, tz, 0);
      this.addBoxCollider(-5.35, tz, 2.05, 1.02);
    }

    // Dynamic Swinging Heavy Hanging Punching Bag (center)
    const bagPivot = new THREE.Group();
    bagPivot.position.set(0.4, ROOM_HEIGHT - 0.15, -0.5);
    bagPivot.add(this.makeCyl(0.035, 0.035, 1.35, 0x94a3b8, 0, -0.68, 0, 6, 0.35, 0.75));
    bagPivot.add(this.makeCyl(0.32, 0.32, 1.55, 0xc82323, 0, -2.05, 0, 10, 0.7, 0.08));
    bagPivot.add(this.makeCyl(0.33, 0.33, 0.2, 0xeab308, 0, -1.55, 0, 10, 0.65, 0.08));
    dynamicGroup.add(bagPivot);
    this.props.push({
      id: 'gym_punching_bag',
      label: 'Heavy Bag',
      kind: 'punching_bag',
      group: bagPivot,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      restOffsetY: ROOM_HEIGHT - 0.15,
      radius: 0.45,
      settled: false,
      knocked: false,
      colliderHalfW: 0,
      colliderHalfD: 0,
      swingX: 0,
      swingZ: 0,
      swingVelX: 0,
      swingVelZ: 0,
      bagHitCooldown: 0,
    });

    // === 4 ANIMATED GYM-GOERS (All punchable & stay KO'd!) ===
    const gymBro = this.registerNpc(npcGroup, {
      id: 'npc_gym_bro',
      name: 'Gym Bro Chad',
      x: 2.2,
      z: -2.8,
      yaw: -0.35,
      style: {
        shirtColor: 0x22c55e,
        pantsColor: 0x1e293b,
        skinColor: 0xe6ad80,
        hairColor: 0xfacc15,
        hatStyle: 'headband',
        hatColor: 0xef4444,
      },
      greetQuotes: [
        'YOOO BRO!! HIT THE TREADMILL, WEIGHT RACK, OR HEAVY BAG!!',
        'LIGHTWEIGHT BABY!! GRAB A SHAKE AT THE BAR!!',
      ],
      panicQuotes: ['WHOA BRO! WRONG BAG!!', 'NOT THE ABS, BRO!!'],
      koQuotes: ['Ugh... skip... leg day... never...'],
      propAngryQuotes: ['BRO!! RE-RACK YOUR WEIGHTS!!'],
    });

    // Cardio Karl actively jogging on Treadmill #3 (z = 2.4)!
    this.registerNpc(npcGroup, {
      id: 'npc_gym_runner',
      name: 'Cardio Karl',
      x: -5.25,
      z: 2.4,
      yaw: -Math.PI * 0.5,
      activityRole: 'treadmill',
      style: {
        shirtColor: 0x0ea5e9,
        pantsColor: 0x111827,
        skinColor: 0xf3c6a5,
        hairColor: 0x451a03,
        hatStyle: 'headband',
        hatColor: 0x38bdf8,
      },
      greetQuotes: ['*huff* 10K PB INCOMING!! *puff*'],
      panicQuotes: ['WHOA! I’M STILL ON THE BELT!!', 'MY STRIDE!!'],
      koQuotes: ['Ugh... hit the emergency stop...'],
      propAngryQuotes: ['WATCH THE RUNNING LANE!!'],
    });

    // Bicep Barb actively curling dumbbells near the weight rack!
    this.registerNpc(npcGroup, {
      id: 'npc_gym_lifter',
      name: 'Bicep Barb',
      x: 5.1,
      z: -1.1,
      yaw: -Math.PI * 0.5,
      activityRole: 'lifting',
      style: {
        shirtColor: 0xec4899,
        pantsColor: 0x1e293b,
        skinColor: 0xe0ac69,
        hairColor: 0x1f2937,
        holdDumbbells: true,
      },
      greetQuotes: ['FEEL THE BURN! 47... 48... 49...'],
      panicQuotes: ['OI!! NEVER INTERRUPT A MAX SET!!', 'DO YOU EVEN LIFT?!'],
      koQuotes: ['Ugh... dropped my 40kg dumbbell...'],
      propAngryQuotes: ['HEY!! MIND MY LIFTING SPACE!!'],
    });

    // Flexing Pete stretching on the gym mat!
    this.registerNpc(npcGroup, {
      id: 'npc_gym_stretcher',
      name: 'Flexing Pete',
      x: 3.4,
      z: 2.7,
      yaw: -Math.PI * 0.7,
      activityRole: 'stretching',
      style: {
        shirtColor: 0xf59e0b,
        pantsColor: 0x334155,
        skinColor: 0xfad4c0,
        hairColor: 0x78350f,
      },
      greetQuotes: ['Gotta limber up those hamstrings, mate!'],
      panicQuotes: ['OW! PULLED A CALF!!', 'CALL A PHYSIO!!'],
      koQuotes: ['Ugh... too much stretch...'],
      propAngryQuotes: ['HEY! MY YOGA MAT!!'],
    });

    // === GYM INTERACTIVE STATIONS ===
    this.stations.push(
      {
        id: 'gym_shake_bar',
        localPos: new THREE.Vector3(-4.1, 0, -2.95),
        prompt: '🥤 [E] Buy Protein Shake ($15) — +50 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(15)) {
            ctx.showToast('Need $15 for a Mega Protein Shake!', 'info');
            if (gymBro.state !== 'ko') {
              this.setNpcBubble(gymBro, 'Need $15 for the whey gains, bro!', 'annoyed', 2.8);
            }
            return;
          }
          ctx.healPlayer(50);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+50 HP • FULL STAMINA', new THREE.Vector3(-4.1, INTERIOR_FLOOR_Y + 2.0, -3.5), 'green');
          ctx.showToast('🥤 Double-Scoop Protein Shake! (+50 HP & Full Stamina)', 'cash');
          if (gymBro.state !== 'ko') {
            gymBro.waveTimer = 1.4;
            this.setNpcBubble(gymBro, 'PURE GAINS, BROTHER!! LIGHTWEIGHT!! 💪', 'cheer', 3.0);
          }
        },
      },
      {
        id: 'gym_treadmill_1',
        localPos: new THREE.Vector3(-3.6, 0, -1.5),
        prompt: '🏃 [E] Run on Treadmill — Cardio Session (+35 Stamina)',
        cooldown: 0.8,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'treadmill',
            new THREE.Vector3(-5.25, INTERIOR_FLOOR_Y + 0.25, -1.5),
            -Math.PI * 0.5,
            'Running on Treadmill'
          );
          ctx.refillStamina(35);
          ctx.playSound('bell');
          ctx.spawnPopup('🏃 CARDIO GAINS!', new THREE.Vector3(-5.2, INTERIOR_FLOOR_Y + 1.9, -1.5), 'cyan');
          ctx.showToast('🏃 Cranking the treadmill to 12 km/h! (Move to step off)', 'info');
          if (gymBro.state !== 'ko') {
            this.setNpcBubble(gymBro, 'GET THAT HEART RATE UP, BRO!! 🔥', 'cheer', 2.8);
          }
        },
      },
      {
        id: 'gym_treadmill_2',
        localPos: new THREE.Vector3(-3.6, 0, 0.45),
        prompt: '🏃 [E] Run on Treadmill — Sprint Interval (+35 Stamina)',
        cooldown: 0.8,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'treadmill',
            new THREE.Vector3(-5.25, INTERIOR_FLOOR_Y + 0.25, 0.45),
            -Math.PI * 0.5,
            'Running on Treadmill'
          );
          ctx.refillStamina(35);
          ctx.playSound('bell');
          ctx.spawnPopup('🏃 SPRINT MODE!', new THREE.Vector3(-5.2, INTERIOR_FLOOR_Y + 1.9, 0.45), 'cyan');
          ctx.showToast('🏃 Sprint interval on Treadmill #2! (Move to step off)', 'info');
        },
      },
      {
        id: 'gym_weight_rack',
        localPos: new THREE.Vector3(4.65, 0, -2.55),
        prompt: '🏋️ [E] Pump Iron at Weight Rack — +30 Stamina',
        cooldown: 0.8,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'lift',
            new THREE.Vector3(4.65, INTERIOR_FLOOR_Y + 0.05, -2.85),
            Math.PI,
            'Pumping Iron'
          );
          ctx.refillStamina(30);
          ctx.playSound('bell');
          ctx.spawnPopup('🏋️ LIGHTWEIGHT BABY!', new THREE.Vector3(4.65, INTERIOR_FLOOR_Y + 2.0, -3.4), 'gold');
          ctx.showToast('🏋️ Pumping iron at the Iron Bin squat rack! (Move to stop)', 'info');
          if (gymBro.state !== 'ko') {
            gymBro.waveTimer = 1.4;
            this.setNpcBubble(gymBro, 'YEAH BUDDY!! PURE BIN-LIFTING POWER!! 💪', 'cheer', 3.0);
          }
        },
      }
    );

    // Punchable Props
    const dbRack = new THREE.Group();
    dbRack.add(this.makeBox(1.1, 0.72, 0.44, 0x334155, 0, 0.36, 0));
    for (const dx of [-0.34, 0, 0.34]) {
      dbRack.add(this.makeBox(0.16, 0.16, 0.34, 0x0f172a, dx, 0.8, 0));
    }
    this.registerProp(dynamicGroup, 'gym_dumbbells', 'Dumbbells', dbRack, 1.8, 0, 1.9);

    const kb = new THREE.Group();
    kb.add(this.makeCyl(0.22, 0.24, 0.34, 0x0f172a, 0, 0.17, 0, 8));
    kb.add(this.makeBox(0.28, 0.16, 0.08, 0xfacc15, 0, 0.4, 0));
    this.registerProp(dynamicGroup, 'gym_kettlebell', 'Kettlebell', kb, -2.1, 0, 2.2);
  }

  // =========================================================================
  // 6. GRAND HOTEL LOBBY
  // =========================================================================
  private buildHotelRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xf2eadb,
      wainscotColor: 0x6b2c1a,
      trimColor: 0xb88b1a,
      ceilingColor: 0xede2cb,
      beamColor: 0x78350f,
      floorStyle: 'hotel_marble',
    });

    this.addWallBanner(
      staticGroup,
      4.8,
      1.15,
      [0, 3.15, -ROOM_HALF_D + 0.06],
      0,
      '#450a0a',
      '#eab308',
      'GRAND BAYSIDE HOTEL',
      'RECEPTION • RING BELL FOR SERVICE',
      0xd97706,
      0.16
    );

    // Scenic Lobby Windows
    this.buildScenicWindow(staticGroup, 2.2, 1.5, [-ROOM_HALF_W + 0.04, 2.35, -1.6], Math.PI * 0.5, 0x6b2c1a);
    this.buildScenicWindow(staticGroup, 2.2, 1.5, [ROOM_HALF_W - 0.04, 2.35, -1.6], -Math.PI * 0.5, 0x6b2c1a);

    // Grand Reception Desk
    staticGroup.add(this.makeBox(4.8, 1.12, 1.05, 0x5c2314, 0, 0.56, -3.65));
    staticGroup.add(this.makeBox(5.0, 0.12, 1.24, 0xc2951d, 0, 1.16, -3.65, 0.4, 0.55));
    this.addBoxCollider(0, -3.65, 5.04, 1.28);

    // Golden Service Bell on Desk (added directly to roomRoot so bell bounce animates cleanly)
    const bellMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.18, 0.16, 10),
      createFlatMat(this.resources, 0xfde047, 0.3, 0.8, 0xf59e0b, 0.22)
    );
    bellMesh.position.set(0, 1.3, -3.3);
    this.roomRoot.add(bellMesh);
    const bellGlow: AnimatedGlowTarget = {
      kind: 'bell',
      mesh: bellMesh,
      baseIntensity: 0.22,
      baseY: 1.3,
      pulseBoost: 0,
    };
    this.animatedGlows.push(bellGlow);

    // Hanging Chandelier (low emissive candles)
    staticGroup.add(this.makeCyl(0.05, 0.05, 0.9, 0xb88b1a, 0, ROOM_HEIGHT - 0.45, -0.4, 6, 0.35, 0.75));
    staticGroup.add(this.makeCyl(0.95, 0.72, 0.24, 0xc2951d, 0, ROOM_HEIGHT - 0.95, -0.4, 10, 0.35, 0.7));
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      staticGroup.add(
        this.makeCyl(
          0.07,
          0.07,
          0.22,
          0xf5ecd2,
          Math.cos(a) * 0.78,
          ROOM_HEIGHT - 0.78,
          -0.4 + Math.sin(a) * 0.78,
          6,
          0.4,
          0,
          0xfde68a,
          0.28
        )
      );
    }

    // Velvet Lounge Sofas (West & East) with colliders
    for (const sx of [-5.1, 5.1]) {
      const facingSign = sx < 0 ? 1 : -1;
      staticGroup.add(this.makeBox(1.05, 0.46, 2.8, 0x7f1d1d, sx, 0.26, 0.7));
      staticGroup.add(this.makeBox(0.24, 0.58, 2.8, 0x7f1d1d, sx - facingSign * 0.42, 0.72, 0.7));
      staticGroup.add(this.makeBox(1.08, 0.64, 0.26, 0x7f1d1d, sx, 0.42, -0.68));
      staticGroup.add(this.makeBox(1.08, 0.64, 0.26, 0x7f1d1d, sx, 0.42, 2.08));
      this.addBoxCollider(sx, 0.7, 1.14, 2.9);
    }

    const receptionist = this.registerNpc(npcGroup, {
      id: 'npc_hotel_receptionist',
      name: 'Concierge Jeeves',
      x: 0,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0x7f1d1d,
        pantsColor: 0x1c1917,
        skinColor: 0xf5d0b5,
        hairColor: 0x6b7280,
        hatStyle: 'bowtie',
        hatColor: 0xeab308,
      },
      greetQuotes: [
        'Welcome to the Grand Bayside! Do mind the velvet!',
        'Good day, sir! Checking in your... bin truck?',
      ],
      panicQuotes: ['SECURITY!! RIFF-RAFF IN THE LOBBY!!', 'MY MONOCLE!!'],
      koQuotes: ['Ugh... zero stars... on TripAdvisor...'],
      propAngryQuotes: ['SIR!! THAT LUGGAGE BELONGS TO THE MAYOR!!', 'NOT THE LOBBY PALMS!!'],
    });

    this.stations.push(
      {
        id: 'hotel_bell',
        localPos: new THREE.Vector3(0, 0, -2.3),
        prompt: '🔔 [E] Ring Reception Bell',
        cooldown: 0.9,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          this.hotelBellRings++;
          bellGlow.pulseBoost = 1.0;
          ctx.playSound('bell');
          ctx.spawnPopup('🔔 DING!', new THREE.Vector3(0, INTERIOR_FLOOR_Y + 1.85, -3.2), 'gold');
          const lines = [
            'DING! How may I assist you today, sir?',
            'Sir, I am standing directly in front of you...',
            'PLEASE STOP RINGING THE SERVICE BELL!!',
            'I AM CONFISCATING THIS BELL, MR. BIN MAN!!',
          ];
          if (receptionist.state !== 'ko') {
            const line = lines[Math.min(this.hotelBellRings - 1, lines.length - 1)];
            this.setNpcBubble(receptionist, line, this.hotelBellRings >= 3 ? 'furious' : 'cheer', 2.8);
          }
        },
      },
      {
        id: 'hotel_sofa',
        localPos: new THREE.Vector3(-3.8, 0, 0.7),
        prompt: '🛋️ [E] Quick Velvet Nap — Free +35 HP',
        cooldown: 5.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.setActivityPose?.(
            'sit',
            new THREE.Vector3(-4.95, INTERIOR_FLOOR_Y + 0.05, 0.7),
            Math.PI * 0.5,
            'Lounging on Velvet Sofa'
          );
          ctx.healPlayer(35);
          ctx.refillStamina(40);
          ctx.playSound('heal');
          ctx.spawnPopup('💤 +35 HP', new THREE.Vector3(-4.6, INTERIOR_FLOOR_Y + 1.6, 0.7), 'green');
          ctx.showToast('🛋️ Luxurious velvet power nap! (+35 HP)', 'info');
          if (receptionist.state !== 'ko') {
            this.setNpcBubble(receptionist, 'Sir, please keep your muddy boots off the velvet!', 'annoyed', 3.0);
          }
        },
      }
    );

    // Punchable Props
    const trolley = new THREE.Group();
    trolley.add(this.makeBox(1.15, 0.12, 0.72, 0xc2951d, 0, 0.16, 0, 0.35, 0.7));
    trolley.add(this.makeCyl(0.035, 0.035, 1.55, 0xd4a017, -0.5, 0.92, 0, 6, 0.35, 0.7));
    trolley.add(this.makeCyl(0.035, 0.035, 1.55, 0xd4a017, 0.5, 0.92, 0, 6, 0.35, 0.7));
    trolley.add(this.makeBox(1.06, 0.08, 0.08, 0xd4a017, 0, 1.68, 0, 0.35, 0.7));
    trolley.add(this.makeBox(0.54, 0.44, 0.38, 0x7c2d12, -0.18, 0.44, 0));
    trolley.add(this.makeBox(0.42, 0.34, 0.32, 0x1d4ed8, 0.24, 0.39, 0.04));
    this.registerProp(dynamicGroup, 'hotel_trolley', 'Luggage Trolley', trolley, 3.5, 0, -1.9);
    this.registerProp(dynamicGroup, 'hotel_palm_1', 'Lobby Palm', this.buildPottedPlantGroup(0xb88b1a), -5.2, 0, -4.3);
    this.registerProp(dynamicGroup, 'hotel_palm_2', 'Lobby Palm', this.buildPottedPlantGroup(0xb88b1a), 5.2, 0, -4.3);
    this.registerProp(dynamicGroup, 'hotel_lamp', 'Velvet Lamp', this.buildLampGroup(0xeed792), -5.2, 0, 3.2);
  }

  // =========================================================================
  // 7. POLICE PRECINCT + INTEGRATED INDOOR HOLDING CELL
  // =========================================================================
  private buildPoliceLobbyRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group,
    saved: BuildingInteriorState | undefined
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xd6dee8,
      wainscotColor: 0x263f6b,
      trimColor: 0xc29a27,
      ceilingColor: 0xcfd7e0,
      beamColor: 0x5c6b7e,
      floorStyle: 'police_slate',
    });

    // Restore persisted jail cell state unless freshly arrested via enterJailCell()
    if (!this.jailedInside && saved) {
      this.jailCellUnlocked = Boolean(saved.jailCellUnlocked);
      this.jailWallCracks = saved.jailWallCracks ?? 0;
      this.jailEscaped = Boolean(saved.jailEscaped);
    }

    // High-contrast Precinct Signage (Area 51 Military Brig in Sector 51!)
    const isArea51 = this.neighborhoodId === 'area51';
    this.addWallBanner(
      staticGroup,
      4.8,
      1.15,
      [1.7, 3.2, -ROOM_HALF_D + 0.06],
      0,
      isArea51 ? '#0f172a' : '#172554',
      isArea51 ? '#4ade80' : '#facc15',
      isArea51 ? 'AREA 51 MILITARY BRIG' : 'SUBURB POLICE PRECINCT',
      isArea51 ? 'TOP SECRET • DETAIN • GUARD THE DONUTS' : 'SERVE • PROTECT • GUARD THE DONUTS',
      isArea51 ? 0x22c55e : 0x3b82f6,
      0.16
    );

    this.addWallBanner(
      staticGroup,
      2.3,
      1.55,
      [ROOM_HALF_W - 0.06, 2.25, -2.5],
      -Math.PI * 0.5,
      '#f5ebd6',
      '#b91c1c',
      isArea51 ? 'WANTED: ROGUE BIN AGENT' : 'WANTED: BIN BANDIT',
      isArea51 ? 'CLEARANCE REVOKED • REWARD $1,000' : 'EXTREMELY MENACING • REWARD $1,000',
      0x000000,
      0,
      '#1c1917',
      '#b91c1c'
    );

    // Scenic Lobby Window on East Wall ONLY (Holding Cell stays windowless!)
    this.buildScenicWindow(staticGroup, 2.2, 1.4, [ROOM_HALF_W - 0.04, 2.25, 1.6], -Math.PI * 0.5, 0x334155);

    // =========================================================================
    // LEFT WING: INTEGRATED INDOOR HOLDING CELL (x: -7.0..-2.8, z: -6.0..+1.8)
    // =========================================================================
    // Concrete holding cell floor overlay
    staticGroup.add(this.makeBox(4.2, 0.025, 7.8, 0x525860, -4.9, 0.012, -2.1, 0.92, 0.02));

    // Holding Cell Header Sign above cell bars (proud of east header face at x = -2.68)
    this.addWallBanner(
      staticGroup,
      2.6,
      0.65,
      [-2.66, 3.35, -0.6],
      Math.PI * 0.5,
      '#1e293b',
      '#facc15',
      'HOLDING CELL #1',
      '',
      0x000000,
      0
    );

    // Solid South Cell Wall along z = +1.8 from x = -7.0 to -2.8
    staticGroup.add(this.makeBox(4.25, ROOM_HEIGHT, 0.24, 0x626c78, -4.88, ROOM_HEIGHT * 0.5, 1.8));
    this.addCollider(-7.0, -2.68, 1.65, 1.98);

    // East Barred Cell Wall along x = -2.8 (Door opening from z = -1.6 to +0.4)
    // North barred section: z = -6.0 to -1.6
    staticGroup.add(this.makeBox(0.22, 0.4, 4.4, 0x475569, -2.8, 0.2, -3.8));
    staticGroup.add(this.makeBox(0.22, 1.5, 4.4, 0x475569, -2.8, 3.65, -3.8));
    for (let bz = -5.7; bz <= -1.8; bz += 0.34) {
      staticGroup.add(this.makeCyl(0.038, 0.038, 2.6, 0x334155, -2.8, 1.65, bz, 6, 0.45, 0.65));
    }
    this.addCollider(-2.98, -2.62, -6.0, -1.6);

    // South barred section: z = +0.4 to +1.8
    staticGroup.add(this.makeBox(0.22, 0.4, 1.4, 0x475569, -2.8, 0.2, 1.1));
    staticGroup.add(this.makeBox(0.22, 1.5, 1.4, 0x475569, -2.8, 3.65, 1.1));
    for (let bz = 0.65; bz <= 1.6; bz += 0.32) {
      staticGroup.add(this.makeCyl(0.038, 0.038, 2.6, 0x334155, -2.8, 1.65, bz, 6, 0.45, 0.65));
    }
    this.addCollider(-2.98, -2.62, 0.4, 1.9);

    // Header bar over the Cell Door opening (z = -1.6..+0.4)
    staticGroup.add(this.makeBox(0.24, 1.5, 2.04, 0x475569, -2.8, 3.65, -0.6));

    // Swinging Barred Cell Door (hinged at x = -2.8, z = -1.6, added to roomRoot so it rotates open!)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-2.8, 0, -1.6);
    doorPivot.add(this.makeBox(0.14, 0.14, 1.96, 0x1e293b, 0, 2.84, 0.98, 0.5, 0.6));
    doorPivot.add(this.makeBox(0.14, 0.14, 1.96, 0x1e293b, 0, 0.12, 0.98, 0.5, 0.6));
    doorPivot.add(this.makeBox(0.14, 2.8, 0.12, 0x1e293b, 0, 1.45, 0.06, 0.5, 0.6));
    doorPivot.add(this.makeBox(0.14, 2.8, 0.12, 0x1e293b, 0, 1.45, 1.9, 0.5, 0.6));
    for (let i = 1; i <= 5; i++) {
      doorPivot.add(this.makeCyl(0.036, 0.036, 2.68, 0x475569, 0, 1.48, i * 0.31, 6, 0.45, 0.65));
    }
    // Lockbox plate
    doorPivot.add(this.makeBox(0.18, 0.34, 0.24, 0xd4a017, 0.02, 1.18, 1.75, 0.4, 0.65));
    this.roomRoot.add(doorPivot);
    this.jailDoorPivot = doorPivot;

    if (this.jailCellUnlocked) {
      doorPivot.rotation.y = Math.PI * 0.58;
    } else {
      this.addCollider(-2.98, -2.62, -1.6, 0.4, 'police_cell_door');
    }

    // Steel Prison Cot inside Holding Cell (North-West)
    staticGroup.add(this.makeBox(2.0, 0.14, 0.95, 0x475569, -5.8, 0.46, -4.85, 0.55, 0.5));
    staticGroup.add(this.makeBox(1.88, 0.14, 0.85, 0x94a3b8, -5.8, 0.6, -4.85));
    staticGroup.add(this.makeBox(0.36, 0.12, 0.62, 0xdce4ea, -6.5, 0.72, -4.85));
    for (const [lx, lz] of [
      [-0.88, -0.38],
      [0.88, -0.38],
      [-0.88, 0.38],
      [0.88, 0.38],
    ]) {
      staticGroup.add(this.makeBox(0.08, 0.46, 0.08, 0x334155, -5.8 + lx, 0.23, -4.85 + lz));
    }
    this.addBoxCollider(-5.8, -4.85, 2.08, 1.04);

    // Steel Prison Toilet inside Holding Cell (North-East corner of cell)
    staticGroup.add(this.makeBox(0.54, 0.72, 0.26, 0x94a3b8, -3.75, 0.52, -5.72, 0.45, 0.65));
    staticGroup.add(this.makeCyl(0.22, 0.18, 0.42, 0x94a3b8, -3.75, 0.21, -5.32, 8, 0.45, 0.65));
    this.addBoxCollider(-3.75, -5.45, 0.68, 0.92);

    // Escape Route #1A: Cracked West Cell Wall Panel (3 Punches or [E] kicks!)
    this.jailCrackedWallPos = new THREE.Vector3(-6.85, 0, -1.55);
    const crackPair = createCanvasTexture(256, 256, () => {}, this.resources);
    if (crackPair) {
      paintCrackedWallCanvas(crackPair.canvas, this.jailWallCracks);
      crackPair.tex.needsUpdate = true;
      this.jailCrackedWallCanvas = crackPair.canvas;
      this.jailCrackedWallTex = crackPair.tex;
    }
    const crackMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.85),
      createSignMat(this.resources, this.jailCrackedWallTex, 0x64748b, 0x000000, 0)
    );
    crackMesh.position.set(-ROOM_HALF_W + 0.05, 1.45, -1.55);
    crackMesh.rotation.y = Math.PI * 0.5;
    staticGroup.add(crackMesh);

    // Escape Route #1B: Loose Air Vent Grate on West Cell Wall (z = +0.55)
    const ventGroup = new THREE.Group();
    ventGroup.position.set(-ROOM_HALF_W + 0.06, 1.25, 0.55);
    ventGroup.add(this.makeBox(0.08, 0.92, 1.02, 0x334155, 0, 0, 0, 0.5, 0.6));
    for (let vy = -0.32; vy <= 0.32; vy += 0.16) {
      ventGroup.add(this.makeBox(0.11, 0.06, 0.84, 0x94a3b8, 0.02, vy, 0, 0.45, 0.65));
    }
    staticGroup.add(ventGroup);

    // =========================================================================
    // RIGHT WING: PRECINCT FRONT LOBBY COUNTER & DONUTS
    // =========================================================================
    staticGroup.add(this.makeBox(4.8, 1.12, 1.05, 0x1e3a8a, 1.7, 0.56, -3.65));
    staticGroup.add(this.makeBox(5.0, 0.1, 1.2, 0xb8c4d1, 1.7, 1.16, -3.65));
    this.addBoxCollider(1.7, -3.65, 5.04, 1.24);
    // Computer terminal
    staticGroup.add(this.makeBox(0.68, 0.48, 0.12, 0x0f172a, 0.4, 1.5, -3.6));
    // Open Pink Glazed Donut Box on right side of counter
    staticGroup.add(this.makeBox(0.68, 0.12, 0.52, 0xf4a8c8, 3.1, 1.27, -3.45));
    if (!this.currentConsumedStations['police_donuts']) {
      for (const [dx, dz, col] of [
        [-0.16, -0.1, 0xec6b9e],
        [0.14, -0.1, 0x78350f],
        [-0.14, 0.12, 0xe8c968],
        [0.16, 0.12, 0xec6b9e],
      ] as const) {
        staticGroup.add(this.makeCyl(0.095, 0.095, 0.07, col, 3.1 + dx, 1.35, -3.45 + dz, 8));
      }
    }

    // === POLICE / MIB BRIG NPCs ===
    const sergeant = this.registerNpc(npcGroup, {
      id: 'npc_desk_sergeant',
      name: isArea51 ? 'Agent K (Brig Desk)' : 'Desk Sergeant Bruce',
      x: 1.7,
      z: -4.75,
      yaw: 0,
      style: isArea51
        ? {
            shirtColor: 0x111418,
            pantsColor: 0x0b0e12,
            skinColor: 0xf1c29b,
            hairColor: 0x334155,
            hatStyle: 'none',
            sunglasses: true,
            tieColor: 0x090b0f,
          }
        : {
            shirtColor: 0x1e3a8a,
            pantsColor: 0x0f172a,
            skinColor: 0xf1c29b,
            hairColor: 0x475569,
            hatStyle: 'police_cap',
          },
      greetQuotes: isArea51
        ? [
            'Look right into the flashy thing... or pay $80 to redact your file.',
            'Hands off the classified glazed donuts, citizen!',
          ]
        : [
            'Walked straight into the cop shop, eh? Brave move, bin boy!',
            'Hands off my glazed donuts! $80 clears your paperwork...',
          ],
      panicQuotes: isArea51
        ? ['CODE BLACK!! CONTAINMENT BREACH AT THE BRIG!!', 'GET THE NEURALYZER!!']
        : ['ASSAULTING AN OFFICER!! BACKUP!!', 'YOU’RE GOING BACK IN THE SLAMMER!!'],
      koQuotes: isArea51
        ? ['Ugh... tell Sector 51... my sunglasses broke...']
        : ['Ugh... radio... dispatch... bin man got me...'],
      propAngryQuotes: ['HEY!! THAT’S GOVERNMENT PROPERTY!!', 'NOT THE FILING CABINET!!'],
    });

    const cellGuard = this.registerNpc(npcGroup, {
      id: 'npc_cell_guard',
      name: isArea51 ? 'Agent J (MIB Guard)' : 'Constable Kev',
      x: -1.65,
      z: -1.5,
      yaw: -Math.PI * 0.5,
      style: isArea51
        ? {
            shirtColor: 0x111418,
            pantsColor: 0x0b0e12,
            skinColor: 0xd69a6c,
            hairColor: 0x18181b,
            hatStyle: 'none',
            sunglasses: true,
            tieColor: 0x090b0f,
            hasBeltKeys: true,
          }
        : {
            shirtColor: 0x1e3a8a,
            pantsColor: 0x0f172a,
            skinColor: 0xe6ad80,
            hairColor: 0x3b2314,
            hatStyle: 'police_cap',
            hasBeltKeys: true,
          },
      greetQuotes: isArea51
        ? [
            'Nothing to see here, citizen. Keep your hands off my security keys!',
            'Welcome to Area 51 Military Brig. Got $80 for an off-the-books release?',
          ]
        : [
            'Keep your hands off my key ring, troublemaker!',
            'Quiet in the holding cell! Got $80 for bail?',
          ],
      panicQuotes: isArea51
        ? ['DETAINEE ESCAPING THE BRIG!! LOCK DOWN SECTOR 51!!', 'HE TOOK MY KEYS!!']
        : ['OI!! HE’S MAKING A BREAK FOR IT!!', 'CODE RED IN THE CELL BLOCK!!'],
      koQuotes: ['Ugh... dropped the cell keys...'],
      propAngryQuotes: ['SETTLE DOWN IN THERE!!'],
    });

    const triggerImmediateJailEscape = (ctx: InteriorActionContext, method: 'wall' | 'vent') => {
      this.jailEscaped = true;
      this.jailedInside = false;
      this.saveCurrentBuildingState();
      const exitDoorway = this.currentDoorway;
      this.clearCurrentRoom();
      this.currentDoorway = null;
      this.phase = 'outside';
      this.fadeAlpha = 0.85;
      if (exitDoorway) {
        this.lastTeleportCallback?.(this.computeExteriorExitPos(exitDoorway), exitDoorway.exitYaw);
      }
      ctx.onEscapedJail?.(method);
    };

    const unlockHoldingCellDoor = () => {
      this.jailCellUnlocked = true;
      this.jailedInside = false;
      this.removeColliderById('police_cell_door');
      if (this.jailDoorPivot) {
        this.jailDoorPivot.rotation.y = Math.PI * 0.58;
      }
    };

    const hitCrackedWall = (ctx: InteriorActionContext) => {
      this.jailWallCracks = Math.min(3, this.jailWallCracks + 1);
      ctx.playSound('crash');
      if (this.jailCrackedWallCanvas && this.jailCrackedWallTex) {
        paintCrackedWallCanvas(this.jailCrackedWallCanvas, this.jailWallCracks);
        this.jailCrackedWallTex.needsUpdate = true;
      }
      if (this.jailWallCracks < 3) {
        ctx.spawnPopup(
          `🧱 CRACK ${this.jailWallCracks}/3!`,
          new THREE.Vector3(-6.3, INTERIOR_FLOOR_Y + 1.65, -1.55),
          'gold'
        );
        ctx.showToast(`🧱 Smashed the weak brickwork (${this.jailWallCracks}/3)! Hit it again!`, 'info');
        if (cellGuard.state !== 'ko') {
          this.setNpcBubble(cellGuard, 'OI!! WHAT’S ALL THAT BANGING IN THERE?!', 'police', 2.8);
        }
      } else {
        ctx.showToast('💥 SMASHED STRAIGHT THROUGH THE CELL WALL! Grab your Bin Truck!', 'cash');
        triggerImmediateJailEscape(ctx, 'wall');
      }
    };
    this.jailHitWallFn = hitCrackedWall;

    // === HOLDING CELL ESCAPE STATIONS (when inside cell!) ===
    this.stations.push(
      {
        id: 'police_cracked_wall',
        localPos: new THREE.Vector3(-5.95, 0, -1.55),
        prompt: '🧱 [E] or [F]×3 Smash Cracked Wall',
        getPrompt: () =>
          `🧱 [E] Kick or [F] Punch Cracked Wall (${this.jailWallCracks}/3) — Break Out!`,
        condition: (p) => !this.jailEscaped && p.x < -2.7,
        cooldown: 0.45,
        cooldownTimer: 0,
        onInteract: (ctx) => hitCrackedWall(ctx),
      },
      {
        id: 'police_air_vent',
        localPos: new THREE.Vector3(-5.95, 0, 0.55),
        prompt: '🕳️ [E] Pry Loose Air Vent — Crawl Straight Outside!',
        condition: (p) => !this.jailEscaped && p.x < -2.7,
        cooldown: 0.8,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.playSound('crash');
          ctx.showToast('🕳️ Pried the air vent off and crawled straight outside next to your Bin Truck!', 'cash');
          triggerImmediateJailEscape(ctx, 'vent');
        },
      },
      {
        id: 'police_cell_keys',
        localPos: new THREE.Vector3(-3.45, 0, -0.55),
        prompt: '🔑 [E] Snatch Keys / Pick Cell Lock — Unlock Barred Door!',
        condition: (p) => !this.jailCellUnlocked && p.x < -2.65,
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          unlockHoldingCellDoor();
          ctx.playSound('bell');
          ctx.spawnPopup('🔑 CELL DOOR UNLOCKED!', new THREE.Vector3(-2.8, INTERIOR_FLOOR_Y + 1.9, -0.6), 'gold');
          ctx.showToast('🔑 Snatched the keys & unlocked the cell! Sprint for the Exit Door!', 'cash');
          if (cellGuard.state !== 'ko') {
            cellGuard.state = 'panicking';
            cellGuard.panicTimer = 5.0;
            this.setNpcBubble(cellGuard, 'HEY!! HE SNATCHED MY KEYS!! STOP HIM!!', 'police', 3.6);
          }
          ctx.onEscapedJail?.('keys');
        },
      },
      {
        id: 'police_cell_bribe',
        localPos: new THREE.Vector3(-3.45, 0, -2.35),
        prompt: '💵 [E] Bribe Desk Cop Through Bars ($80) — Walk Out Free & Clear Menace!',
        condition: (p) => !this.jailCellUnlocked && p.x < -2.65,
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(80)) {
            ctx.showToast('Need $80 cash to bribe the Desk Cop!', 'info');
            if (cellGuard.state !== 'ko') {
              this.setNpcBubble(cellGuard, 'No $80, no early release, bin bandit!', 'police', 3.0);
            }
            return;
          }
          unlockHoldingCellDoor();
          ctx.clearPoliceAndMenace();
          ctx.playSound('cash');
          ctx.playSound('bell');
          ctx.spawnPopup('💵 BAIL PAID • FREE TO GO!', new THREE.Vector3(-2.8, INTERIOR_FLOOR_Y + 1.9, -1.6), 'cyan');
          ctx.showToast('💵 Paid $80 "instant bail"! Cell unlocked & Menace cleared!', 'cash');
          if (cellGuard.state !== 'ko') {
            this.setNpcBubble(cellGuard, 'Pleasure doing business! Off ya go through the lobby!', 'cheer', 3.6);
          }
        },
      },
      {
        id: 'police_cell_toilet',
        localPos: new THREE.Vector3(-3.85, 0, -4.3),
        prompt: '🚽 [E] Flush Steel Cell Toilet',
        condition: (p) => p.x < -2.7,
        cooldown: 2.2,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.playSound('toilet');
          ctx.refillStamina(15);
          ctx.showToast('🚽 Loud industrial prison flush! (+15 Stamina)', 'info');
        },
      },
      // === FRONT LOBBY COUNTER STATIONS (when outside cell!) ===
      {
        id: 'police_donuts',
        localPos: new THREE.Vector3(3.1, 0, -2.35),
        prompt: "🍩 [E] Pinch Sergeant's Donut — +30 HP & +15 Menace!",
        getPrompt: () =>
          this.currentConsumedStations['police_donuts']
            ? '🍩 Donut Box Empty (Sergeant is Fuming)'
            : "🍩 [E] Pinch Sergeant's Donut — +30 HP & +15 Menace!",
        condition: (p) => p.x > -2.7,
        cooldown: 1.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (this.currentConsumedStations['police_donuts']) {
            ctx.showToast('🍩 Already scoffed all the glazed donuts!', 'info');
            return;
          }
          this.currentConsumedStations['police_donuts'] = true;
          ctx.healPlayer(30);
          ctx.refillStamina(30);
          ctx.adjustMenace(15);
          ctx.playSound('heal');
          ctx.playSound('gibberish');
          ctx.spawnPopup('🍩 +30 HP • +15 MENACE', new THREE.Vector3(3.1, INTERIOR_FLOOR_Y + 1.9, -3.2), 'red');
          ctx.showToast("🍩 Pinched Sergeant Bruce's glazed donuts! (+15 Menace)", 'menace');
          if (sergeant.state !== 'ko') {
            sergeant.state = 'panicking';
            sergeant.panicTimer = 4.0;
            this.setNpcBubble(sergeant, 'OI!! HANDS OFF MY GLAZED RINGS, BIN BOY!!', 'police', 3.4);
          }
        },
      },
      {
        id: 'police_bribe',
        localPos: new THREE.Vector3(0.5, 0, -2.35),
        prompt: '💼 [E] Council Paperwork Bribe ($80) — Clear All Menace & Police!',
        condition: (p) => p.x > -2.7,
        cooldown: 1.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(80)) {
            ctx.showToast('Need $80 to clear your record!', 'info');
            if (sergeant.state !== 'ko') {
              this.setNpcBubble(sergeant, 'Come back with $80 for the Benevolent Fund, sunshine!', 'police', 3.0);
            }
            return;
          }
          ctx.clearPoliceAndMenace();
          ctx.playSound('cash');
          ctx.playSound('bell');
          ctx.spawnPopup('RECORD WIPED CLEAN!', new THREE.Vector3(0.5, INTERIOR_FLOOR_Y + 2.0, -3.2), 'cyan');
          ctx.showToast('💼 Desk Sergeant "misplaced" your file! All Menace & Police cleared!', 'cash');
          if (sergeant.state !== 'ko') {
            this.setNpcBubble(sergeant, 'What bin rampage? Never heard of it, mate! 😉', 'cheer', 3.4);
          }
        },
      }
    );

    // Punchable Lobby Props (kept safely in lobby area!)
    this.registerProp(dynamicGroup, 'police_chair_1', 'Waiting Chair', this.buildChairGroup(0x334155, 0x1d4ed8), 4.6, 0, 0.5);
    this.registerProp(dynamicGroup, 'police_chair_2', 'Waiting Chair', this.buildChairGroup(0x334155, 0x1d4ed8), 4.6, 0, 2.2);

    const cabinet = new THREE.Group();
    cabinet.add(this.makeBox(0.74, 1.48, 0.68, 0x64748b, 0, 0.74, 0, 0.5, 0.45));
    for (const dy of [0.3, 0.74, 1.18]) {
      cabinet.add(this.makeBox(0.58, 0.34, 0.06, 0x94a3b8, 0, dy, 0.35));
    }
    this.registerProp(dynamicGroup, 'police_cabinet', 'Filing Cabinet', cabinet, -4.5, 0, 3.6);
    this.registerProp(dynamicGroup, 'police_plant', 'Precinct Plant', this.buildPottedPlantGroup(0x334155), 5.3, 0, -4.2);
  }

  // =========================================================================
  // 8. ALPINE CHALET ROOM
  // =========================================================================
  private buildChaletRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x8b5a2b,
      wainscotColor: 0x6b4220,
      trimColor: 0x4a2c14,
      ceilingColor: 0x5c361a,
      beamColor: 0x3f2310,
      floorStyle: 'chalet_timber',
    });

    this.addWallBanner(
      staticGroup,
      4.4,
      1.1,
      [-2.1, 3.15, -ROOM_HALF_D + 0.06],
      0,
      '#451a03',
      '#fde68a',
      'ALPINE COCOA CHALET',
      'LOADED HOT CHOCOLATE • CRACKLING FIRE',
      0x000000,
      0
    );

    // Framed Scenic Alpine Window on East Wall
    this.buildScenicWindow(staticGroup, 2.3, 1.5, [ROOM_HALF_W - 0.04, 2.25, 0.4], -Math.PI * 0.5, 0x4a2c14);

    // Hot Choc Counter
    staticGroup.add(this.makeBox(3.8, 1.04, 1.0, 0x5c3317, -2.4, 0.52, -3.65));
    staticGroup.add(this.makeBox(3.96, 0.1, 1.16, 0xd6b082, -2.4, 1.08, -3.65));
    staticGroup.add(this.makeCyl(0.22, 0.26, 0.42, 0xd97706, -3.2, 1.32, -3.65, 8, 0.35, 0.65));
    this.addBoxCollider(-2.4, -3.65, 4.0, 1.2);

    // Crackling Stone Fireplace (North-East)
    const fx = 3.6;
    const fz = -5.25;
    staticGroup.add(this.makeBox(2.5, 2.2, 1.15, 0x64748b, fx, 1.1, fz));
    staticGroup.add(this.makeBox(1.5, 2.2, 0.9, 0x475569, fx, 3.3, fz - 0.1));
    staticGroup.add(this.makeBox(1.3, 1.05, 0.55, 0x111827, fx, 0.58, fz + 0.38));
    this.addBoxCollider(fx, fz, 2.6, 1.3);

    const flameGroup = new THREE.Group();
    flameGroup.position.set(fx, 0.42, fz + 0.46);
    flameGroup.add(
      new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.76, 6),
        createFlatMat(this.resources, 0xf97316, 0.4, 0, 0xff6b00, 0.75)
      )
    );
    const innerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.5, 5),
      createFlatMat(this.resources, 0xfef08a, 0.3, 0, 0xfacc15, 0.85)
    );
    innerFlame.position.y = -0.06;
    flameGroup.add(innerFlame);
    this.roomRoot.add(flameGroup);

    const fireLight = new THREE.PointLight(0xff8c32, 2.6, 10, 1.45);
    fireLight.position.set(fx, 1.1, fz + 1.1);
    this.roomRoot.add(fireLight);
    this.animatedGlows.push({
      kind: 'fire',
      light: fireLight,
      mesh: flameGroup,
      baseIntensity: 2.6,
      baseY: 0.42,
      pulseBoost: 0,
    });

    // Mounted Crossed Skis on West Wall
    const ski1 = this.makeBox(0.1, 2.1, 0.18, 0xef4444, -ROOM_HALF_W + 0.12, 2.35, -1.2);
    ski1.rotation.x = 0.45;
    const ski2 = this.makeBox(0.1, 2.1, 0.18, 0x3b82f6, -ROOM_HALF_W + 0.14, 2.35, -1.2);
    ski2.rotation.x = -0.45;
    staticGroup.add(ski1, ski2);

    // Wooden bench near hearth (with collider)
    staticGroup.add(this.makeBox(2.2, 0.12, 0.62, 0x7c4a26, 3.6, 0.48, -1.6));
    staticGroup.add(this.makeBox(0.16, 0.46, 0.54, 0x5c3317, 2.7, 0.23, -1.6));
    staticGroup.add(this.makeBox(0.16, 0.46, 0.54, 0x5c3317, 4.5, 0.23, -1.6));
    this.addBoxCollider(3.6, -1.6, 2.26, 0.7);

    const host = this.registerNpc(npcGroup, {
      id: 'npc_chalet_host',
      name: 'Chalet Host Heidi',
      x: -2.4,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0xdc2626,
        pantsColor: 0x1e293b,
        skinColor: 0xfad4c0,
        hairColor: 0xd97706,
        hatStyle: 'beanie',
        hatColor: 0xfef08a,
      },
      greetQuotes: [
        'Come in from the blizzard! Hot cocoa with extra marshmallows!',
        'Warm up by the stone fireplace, mate!',
      ],
      panicQuotes: ['WHOA!! COOL DOWN, SNOWMAN!!', 'NOT IN MY COZY CHALET!!'],
      koQuotes: ['Ugh... marshmallows... everywhere...'],
      propAngryQuotes: ['HEY!! WATCH THE SKI RACK!!', 'MY COCOA CRATES!!'],
    });

    this.stations.push(
      {
        id: 'chalet_cocoa',
        localPos: new THREE.Vector3(-2.4, 0, -2.3),
        prompt: '☕ [E] Buy Loaded Hot Chocolate ($12) — +40 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(12)) {
            ctx.showToast('Need $12 for Loaded Hot Chocolate!', 'info');
            if (host.state !== 'ko') {
              this.setNpcBubble(host, 'Just $12 for the triple marshmallow mug!', 'annoyed', 2.8);
            }
            return;
          }
          ctx.healPlayer(40);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+40 HP • FULL STAMINA', new THREE.Vector3(-2.4, INTERIOR_FLOOR_Y + 1.9, -3.0), 'green');
          ctx.showToast('☕ Loaded Alpine Hot Chocolate! (+40 HP & Full Stamina)', 'cash');
          if (host.state !== 'ko') {
            this.setNpcBubble(host, 'Extra whipped cream for the hardest-working binbie!', 'cheer', 3.0);
          }
        },
      },
      {
        id: 'chalet_fire',
        localPos: new THREE.Vector3(3.6, 0, -3.45),
        prompt: '🔥 [E] Warm Up by Fireplace — Free +30 HP',
        cooldown: 5.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(30);
          ctx.refillStamina(35);
          ctx.playSound('heal');
          ctx.spawnPopup('🔥 +30 HP', new THREE.Vector3(3.6, INTERIOR_FLOOR_Y + 1.7, -4.3), 'gold');
          ctx.showToast('🔥 Toasty warm by the stone fireplace! (+30 HP)', 'info');
          if (host.state !== 'ko') {
            this.setNpcBubble(host, 'Nothing beats a crackling alpine fire!', 'cheer', 2.8);
          }
        },
      }
    );

    this.registerProp(dynamicGroup, 'chalet_stool_1', 'Chalet Stool', this.buildStoolGroup(0x92400e), -3.5, 0, -2.1);
    this.registerProp(dynamicGroup, 'chalet_stool_2', 'Chalet Stool', this.buildStoolGroup(0x92400e), -1.3, 0, -2.1);

    const cocoaCrate = new THREE.Group();
    cocoaCrate.add(this.makeBox(0.76, 0.58, 0.62, 0x78350f, 0, 0.29, 0));
    cocoaCrate.add(this.makeCyl(0.12, 0.12, 0.24, 0xfef3c7, -0.15, 0.68, 0, 7));
    cocoaCrate.add(this.makeCyl(0.12, 0.12, 0.24, 0xfef3c7, 0.16, 0.68, 0, 7));
    this.registerProp(dynamicGroup, 'chalet_crate', 'Cocoa Crate', cocoaCrate, 4.6, 0, 1.5);

    const skiRack = new THREE.Group();
    skiRack.add(this.makeBox(0.95, 0.16, 0.45, 0x5c3317, 0, 0.08, 0));
    skiRack.add(this.makeBox(0.14, 1.7, 0.06, 0x22c55e, -0.25, 0.9, 0));
    skiRack.add(this.makeBox(0.14, 1.7, 0.06, 0xf59e0b, 0.0, 0.9, 0));
    skiRack.add(this.makeBox(0.14, 1.7, 0.06, 0xef4444, 0.25, 0.9, 0));
    this.registerProp(dynamicGroup, 'chalet_skirack', 'Ski Rack', skiRack, -4.9, 0, 1.4);
  }

  // =========================================================================
  // 9. GRAND SUMMIT APRÈS-SKI LODGE
  // =========================================================================
  private buildSummitLodgeRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x7a4b2a,
      wainscotColor: 0x4b2e1a,
      trimColor: 0xc2951d,
      ceilingColor: 0x452716,
      beamColor: 0x2e190d,
      floorStyle: 'chalet_timber',
    });

    this.addWallBanner(
      staticGroup,
      2.8,
      0.92,
      [0, 3.45, -4.72],
      0,
      '#3b0764',
      '#facc15',
      'SUMMIT APRÈS-SKI LODGE',
      'ELEVATION 2,400M • VIP FONDUE & HEARTH',
      0xd97706,
      0.16
    );

    // Panoramic Framed Scenic Snowy Peak Windows flanking Hearth on North wall
    this.buildScenicWindow(staticGroup, 2.7, 1.75, [-4.55, 2.15, -ROOM_HALF_D + 0.05], 0, 0x451a03);
    this.buildScenicWindow(staticGroup, 2.7, 1.75, [4.55, 2.15, -ROOM_HALF_D + 0.05], 0, 0x451a03);

    // Roaring Centerpiece Stone Hearth
    staticGroup.add(this.makeBox(2.9, 2.4, 1.25, 0x57534e, 0, 1.2, -5.15));
    staticGroup.add(this.makeBox(1.8, 2.0, 1.0, 0x44403c, 0, 3.4, -5.25));
    staticGroup.add(this.makeBox(1.65, 1.15, 0.6, 0x0c0a09, 0, 0.62, -4.75));
    staticGroup.add(this.makeBox(0.9, 0.12, 0.12, 0xd4a017, 0, 2.15, -4.48, 0.35, 0.7));
    staticGroup.add(this.makeBox(0.12, 0.42, 0.12, 0xd4a017, -0.42, 2.34, -4.48, 0.35, 0.7));
    staticGroup.add(this.makeBox(0.12, 0.42, 0.12, 0xd4a017, 0.42, 2.34, -4.48, 0.35, 0.7));
    this.addBoxCollider(0, -5.15, 3.0, 1.4);

    const hearthFlame = new THREE.Group();
    hearthFlame.position.set(0, 0.46, -4.65);
    hearthFlame.add(
      new THREE.Mesh(
        new THREE.ConeGeometry(0.4, 0.9, 6),
        createFlatMat(this.resources, 0xf97316, 0.4, 0, 0xff6b00, 0.8)
      )
    );
    const hearthCore = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.58, 5),
      createFlatMat(this.resources, 0xfef08a, 0.3, 0, 0xfde047, 0.9)
    );
    hearthCore.position.y = -0.06;
    hearthFlame.add(hearthCore);
    this.roomRoot.add(hearthFlame);

    const hearthLight = new THREE.PointLight(0xff9238, 3.0, 12, 1.45);
    hearthLight.position.set(0, 1.25, -3.9);
    this.roomRoot.add(hearthLight);
    this.animatedGlows.push({
      kind: 'fire',
      light: hearthLight,
      mesh: hearthFlame,
      baseIntensity: 3.0,
      baseY: 0.46,
      pulseBoost: 0,
    });

    // Fancy Fondue & Espresso Bar on West Side
    staticGroup.add(this.makeBox(1.15, 1.06, 3.6, 0x451a03, -4.6, 0.53, -1.2));
    staticGroup.add(this.makeBox(1.32, 0.1, 3.76, 0xc2951d, -4.6, 1.1, -1.2, 0.4, 0.55));
    staticGroup.add(this.makeCyl(0.26, 0.22, 0.26, 0xb91c1c, -4.55, 1.28, -1.2, 8));
    staticGroup.add(this.makeCyl(0.22, 0.22, 0.08, 0xfacc15, -4.55, 1.42, -1.2, 8, 0.4, 0.05, 0xf59e0b, 0.22));
    this.addBoxCollider(-4.6, -1.2, 1.38, 3.8);

    const concierge = this.registerNpc(npcGroup, {
      id: 'npc_lodge_concierge',
      name: 'Concierge Henri',
      x: -5.85,
      z: -1.2,
      yaw: Math.PI * 0.5,
      style: {
        shirtColor: 0x581c87,
        pantsColor: 0x1c1917,
        skinColor: 0xf5d0b5,
        hairColor: 0xe5e7eb,
        hatStyle: 'bowtie',
        hatColor: 0xfacc15,
      },
      greetQuotes: [
        'Bienvenue to the Summit Lodge! Try our VIP Cheese Fondue!',
        'Ah, the legendary Alpine Bin Driver! Warm yourself by the hearth!',
      ],
      panicQuotes: ['SACRÉ BLEU!! MY FONDUE!!', 'NOT AT 2,400 METRES!!'],
      koQuotes: ['Ugh... mon fromage...'],
      propAngryQuotes: ['MONSIEUR!! THOSE ARE SOLID GOLD SKI TROPHIES!!', 'MY VELVET ARMCHAIRS!!'],
    });

    this.stations.push(
      {
        id: 'summit_bar',
        localPos: new THREE.Vector3(-3.1, 0, -1.2),
        prompt: '🧀☕ [E] Summit Fondue & Cocoa ($18) — +70 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(18)) {
            ctx.showToast('Need $18 for Summit Fondue & Cocoa!', 'info');
            if (concierge.state !== 'ko') {
              this.setNpcBubble(concierge, 'Eighteen dollars for ze finest Gruyère, monsieur!', 'annoyed', 2.8);
            }
            return;
          }
          ctx.healPlayer(70);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+70 HP • FULL STAMINA', new THREE.Vector3(-4.2, INTERIOR_FLOOR_Y + 2.0, -1.2), 'green');
          ctx.showToast('🧀☕ VIP Summit Cheese Fondue & Spiced Cocoa! (+70 HP)', 'cash');
          if (concierge.state !== 'ko') {
            this.setNpcBubble(concierge, 'Magnifique! Finest fondue on the mountain!', 'cheer', 3.0);
          }
        },
      },
      {
        id: 'summit_hearth',
        localPos: new THREE.Vector3(0, 0, -3.2),
        prompt: '🔥 [E] Warm Up by Hearth — Free +35 HP',
        cooldown: 5.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(35);
          ctx.refillStamina(40);
          ctx.playSound('heal');
          ctx.spawnPopup('🔥 +35 HP', new THREE.Vector3(0, INTERIOR_FLOOR_Y + 1.8, -4.1), 'gold');
          ctx.showToast('🔥 Roaring summit hearth! (+35 HP & +40 Stamina)', 'info');
          if (concierge.state !== 'ko') {
            this.setNpcBubble(concierge, 'Nothing warms the bones like the Summit Hearth!', 'cheer', 2.8);
          }
        },
      }
    );

    const makeArmchair = (): THREE.Group => {
      const g = new THREE.Group();
      g.add(this.makeBox(0.95, 0.44, 0.9, 0x7f1d1d, 0, 0.24, 0));
      g.add(this.makeBox(0.95, 0.62, 0.22, 0x7f1d1d, 0, 0.72, -0.34));
      g.add(this.makeBox(0.2, 0.56, 0.9, 0x7f1d1d, -0.38, 0.42, 0));
      g.add(this.makeBox(0.2, 0.56, 0.9, 0x7f1d1d, 0.38, 0.42, 0));
      return g;
    };
    this.registerProp(dynamicGroup, 'summit_chair_1', 'Velvet Armchair', makeArmchair(), 3.2, 0, 1.6);
    this.registerProp(dynamicGroup, 'summit_chair_2', 'Velvet Armchair', makeArmchair(), 4.9, 0, -0.8);

    const trophyPedestal = new THREE.Group();
    trophyPedestal.add(this.makeBox(0.62, 0.96, 0.62, 0x451a03, 0, 0.48, 0));
    trophyPedestal.add(this.makeCyl(0.2, 0.1, 0.38, 0xd4a017, 0, 1.18, 0, 8, 0.3, 0.8));
    trophyPedestal.add(this.makeCyl(0.14, 0.18, 0.08, 0xc2951d, 0, 0.99, 0, 8, 0.3, 0.8));
    this.registerProp(dynamicGroup, 'summit_trophy', 'Ski Trophy', trophyPedestal, 4.7, 0, -3.9);

    const fondueTbl = new THREE.Group();
    fondueTbl.add(this.makeCyl(0.65, 0.65, 0.1, 0x5c3317, 0, 0.68, 0, 8));
    fondueTbl.add(this.makeCyl(0.12, 0.18, 0.64, 0x3f2210, 0, 0.32, 0, 6));
    fondueTbl.add(this.makeCyl(0.18, 0.15, 0.2, 0xfacc15, 0, 0.82, 0, 8));
    this.registerProp(dynamicGroup, 'summit_table', 'Fondue Table', fondueTbl, 3.8, 0, 0.2);
  }

  // =========================================================================
  // 10. COUNCIL DEPOT WORKSHOP & FOREMAN'S OFFICE
  // =========================================================================
  private buildDepotRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xd8d5cc,
      wainscotColor: 0x525b66,
      trimColor: 0xd49b1a,
      ceilingColor: 0x47505a,
      beamColor: 0x333a42,
      floorStyle: 'depot_concrete',
    });

    // High-contrast Industrial Depot Header Banner (Area 51 Motor Pool in Sector 51!)
    const isArea51 = this.neighborhoodId === 'area51';
    this.addWallBanner(
      staticGroup,
      5.2,
      1.15,
      [-0.5, 3.25, -ROOM_HALF_D + 0.06],
      0,
      isArea51 ? '#1a241b' : '#1e293b',
      '#facc15',
      isArea51 ? 'AREA 51 MOTOR POOL' : 'COUNCIL DEPOT WORKSHOP',
      isArea51
        ? 'BLACK-OPS FLEET MAINTENANCE • UPGRADES • SHIFT DESK'
        : 'FLEET MAINTENANCE • UPGRADES • SHIFT DESK',
      0xf59e0b,
      0.16
    );

    // Scenic Depot Window on East Wall
    this.buildScenicWindow(staticGroup, 2.5, 1.45, [ROOM_HALF_W - 0.04, 2.3, 0.9], -Math.PI * 0.5, 0x334155);

    // Corkboard Shift Roster on West Wall (procedural canvas texture!)
    const rosterPair = createCanvasTexture(
      384,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#9e7246';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#5c3a21';
        ctx.lineWidth = 14;
        ctx.strokeRect(7, 7, w - 14, h - 14);
        // Header sheet
        ctx.fillStyle = '#f8f5ec';
        ctx.fillRect(28, 26, w - 56, 46);
        ctx.fillStyle = '#1e293b';
        drawAutoFitText(ctx, 'COUNCIL SHIFT ROSTER', w / 2, 49, w - 76, 24, 14);
        // Sticky memos
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(32, 88, 145, 128);
        ctx.fillStyle = '#1c1917';
        drawAutoFitText(ctx, 'TRUCK #4', 104, 114, 128, 18, 11);
        drawAutoFitText(ctx, 'TIP CLOSES 9PM!', 104, 146, 128, 15, 10);
        drawAutoFitText(ctx, 'NO LAWN DRIVING', 104, 178, 128, 14, 10);

        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(198, 88, 152, 128);
        ctx.fillStyle = '#1e3a8a';
        drawAutoFitText(ctx, 'EMPLOYEE OF MO:', 274, 116, 134, 15, 10);
        ctx.fillStyle = '#b91c1c';
        drawAutoFitText(ctx, 'YOU (ON PROBATION)', 274, 152, 138, 15, 10);
        ctx.fillStyle = '#166534';
        drawAutoFitText(ctx, 'FREE COFFEE ->', 274, 186, 134, 14, 10);
      },
      this.resources
    );
    const rosterMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 1.55),
      createSignMat(this.resources, rosterPair?.tex ?? null, 0x9e7246, 0x000000, 0)
    );
    rosterMesh.position.set(-ROOM_HALF_W + 0.06, 2.2, 0.9);
    rosterMesh.rotation.y = Math.PI * 0.5;
    staticGroup.add(rosterMesh);

    // Tool Pegboard on North-East Wall (above Workbench)
    staticGroup.add(this.makeBox(2.9, 1.35, 0.08, 0x7c5432, 3.7, 2.1, -ROOM_HALF_D + 0.07));
    // Hanging tools (wrench, hammer, handsaw, screwdrivers)
    staticGroup.add(this.makeBox(0.12, 0.62, 0.06, 0x94a3b8, 2.75, 2.15, -ROOM_HALF_D + 0.14, 0.4, 0.7));
    staticGroup.add(this.makeBox(0.28, 0.12, 0.06, 0x94a3b8, 2.75, 2.44, -ROOM_HALF_D + 0.14, 0.4, 0.7));
    staticGroup.add(this.makeBox(0.08, 0.52, 0.06, 0x92400e, 3.3, 2.05, -ROOM_HALF_D + 0.14));
    staticGroup.add(this.makeBox(0.32, 0.14, 0.1, 0x334155, 3.3, 2.34, -ROOM_HALF_D + 0.14, 0.45, 0.7));
    staticGroup.add(this.makeBox(0.68, 0.22, 0.04, 0xcbd5e1, 4.05, 2.18, -ROOM_HALF_D + 0.14, 0.35, 0.75));
    staticGroup.add(this.makeBox(0.18, 0.28, 0.08, 0xdc2626, 4.46, 2.18, -ROOM_HALF_D + 0.15));
    for (let s = 0; s < 3; s++) {
      staticGroup.add(this.makeBox(0.05, 0.38, 0.05, 0xcbd5e1, 4.75 + s * 0.15, 1.98, -ROOM_HALF_D + 0.14, 0.35, 0.75));
      staticGroup.add(this.makeBox(0.09, 0.22, 0.09, s === 1 ? 0x2563eb : 0xeab308, 4.75 + s * 0.15, 2.26, -ROOM_HALF_D + 0.14));
    }

    // Steel Workshop Workbench + Free Coffee Thermos (North-East)
    staticGroup.add(this.makeBox(3.1, 0.96, 1.0, 0x475569, 3.7, 0.48, -5.2));
    staticGroup.add(this.makeBox(3.22, 0.1, 1.1, 0x92623a, 3.7, 1.0, -5.2));
    this.addBoxCollider(3.7, -5.2, 3.24, 1.14);
    // Silver/Green Coffee Thermos + Mug on workbench
    staticGroup.add(this.makeCyl(0.12, 0.13, 0.44, 0x15803d, 2.9, 1.27, -5.05, 8, 0.45, 0.4));
    staticGroup.add(this.makeCyl(0.11, 0.11, 0.1, 0x1e293b, 2.9, 1.52, -5.05, 8));
    staticGroup.add(this.makeCyl(0.075, 0.07, 0.14, 0xfef08a, 3.28, 1.12, -5.0, 7));

    // Foreman's Upgrade & Shift Desk (North-West)
    staticGroup.add(this.makeBox(3.6, 1.02, 1.15, 0x334155, -2.5, 0.51, -3.65));
    staticGroup.add(this.makeBox(3.76, 0.1, 1.26, 0xd49b1a, -2.5, 1.06, -3.65));
    this.addBoxCollider(-2.5, -3.65, 3.8, 1.3);
    // Dispatch Monitor & Clipboard on desk
    staticGroup.add(this.makeBox(0.76, 0.52, 0.12, 0x0f172a, -1.9, 1.44, -3.65));
    staticGroup.add(this.makeBox(0.66, 0.42, 0.04, 0x38bdf8, -1.9, 1.44, -3.57, 0.3, 0.1, 0x0ea5e9, 0.2));
    staticGroup.add(this.makeBox(0.42, 0.05, 0.54, 0xd6b082, -3.2, 1.14, -3.45));

    // Spare Truck Tyres Stack (South-West corner)
    for (let t = 0; t < 3; t++) {
      staticGroup.add(this.makeCyl(0.56, 0.56, 0.34, 0x1f2429, -5.6, 0.17 + t * 0.35, 3.5, 12, 0.92, 0.05));
      staticGroup.add(this.makeCyl(0.26, 0.26, 0.36, 0x64748b, -5.6, 0.17 + t * 0.35, 3.5, 10, 0.5, 0.5));
    }
    this.addBoxCollider(-5.6, 3.5, 1.24, 1.24);

    // Industrial Oil Drums (East side)
    staticGroup.add(this.makeCyl(0.42, 0.42, 1.12, 0x1d4ed8, 5.7, 0.56, -1.7, 10, 0.55, 0.4));
    staticGroup.add(this.makeCyl(0.42, 0.42, 1.12, 0xb91c1c, 5.7, 0.56, -0.65, 10, 0.55, 0.4));
    this.addBoxCollider(5.7, -1.18, 1.0, 2.05);

    // Friendly Depot Foreman NPC
    const foreman = this.registerNpc(npcGroup, {
      id: 'npc_depot_foreman',
      name: isArea51 ? 'Motor Pool Chief Gazza' : 'Foreman Gazza',
      x: -2.5,
      z: -4.8,
      yaw: 0,
      style: {
        shirtColor: isArea51 ? 0x4b5d3b : 0xd97706,
        pantsColor: 0x1e293b,
        skinColor: 0xe6ad80,
        hairColor: 0x6b7280,
        hatStyle: 'hivis',
        hatColor: 0xeab308,
      },
      greetQuotes: isArea51
        ? [
            "G'day agent! Alien-tech upgrades or repairs? Step right up to the Motor Pool desk!",
            'Help yourself to the free Sector 51 coffee thermos on the workbench!',
          ]
        : [
            "G'day mate! Truck needs repairs or upgrades? Step right up to the desk!",
            'Help yourself to the free coffee thermos on the workbench, legend!',
          ],
      panicQuotes: ['OI!! THAT’S AN OH&S VIOLATION!!', 'PUT DOWN THE FISTS, YOU’RE ON THE CLOCK!!'],
      koQuotes: ['Ugh... writing up... incident report...'],
      propAngryQuotes: ['HEY!! WATCH MY SOCKET SETS!!', 'DON’T KICK THE SAFETY CONES!!'],
    });

    // === DEPOT INTERACTIVE STATIONS ===
    this.stations.push(
      {
        id: 'depot_upgrade_desk',
        localPos: new THREE.Vector3(-2.5, 0, -2.35),
        prompt: '🖥️ [E] Depot Upgrade & Shift Desk — Repairs, Upgrades & End Shift',
        cooldown: 0.6,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.playSound('bell');
          if (ctx.openDepotMenu) {
            ctx.openDepotMenu();
          } else {
            ctx.showToast('🖥️ Depot Upgrade & Shift Desk opened!', 'info');
          }
          if (foreman.state !== 'ko') {
            foreman.waveTimer = 1.2;
            this.setNpcBubble(foreman, 'Let’s get that bin truck kitted out, cobber!', 'cheer', 2.8);
          }
        },
      },
      {
        id: 'depot_coffee_thermos',
        localPos: new THREE.Vector3(3.1, 0, -4.05),
        prompt: '☕ [E] Pour Free Depot Coffee — Full Stamina & +15 HP!',
        cooldown: 2.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.refillStamina(999);
          ctx.healPlayer(15);
          ctx.playSound('drink');
          ctx.spawnPopup('☕ FULL STAMINA • +15 HP', new THREE.Vector3(3.1, INTERIOR_FLOOR_Y + 1.85, -5.0), 'cyan');
          ctx.showToast('☕ Strong instant Depot coffee! Full Stamina & +15 HP!', 'info');
          if (foreman.state !== 'ko') {
            this.setNpcBubble(foreman, 'That thermos has been brewing since 5 AM — wakes the dead!', 'cheer', 3.0);
          }
        },
      }
    );

    // Punchable Workshop Props
    const toolbox = new THREE.Group();
    toolbox.add(this.makeBox(0.68, 0.36, 0.36, 0xb91c1c, 0, 0.18, 0, 0.45, 0.5));
    toolbox.add(this.makeBox(0.28, 0.06, 0.06, 0x1e293b, 0, 0.4, 0));
    this.registerProp(dynamicGroup, 'depot_toolbox', 'Red Toolbox', toolbox, 1.4, 0, -1.6);

    const makeCone = (): THREE.Group => {
      const g = new THREE.Group();
      g.add(this.makeBox(0.46, 0.06, 0.46, 0xea580c, 0, 0.03, 0));
      g.add(this.makeCyl(0.06, 0.2, 0.68, 0xf97316, 0, 0.38, 0, 8));
      g.add(this.makeCyl(0.11, 0.14, 0.14, 0xe2e8f0, 0, 0.46, 0, 8));
      return g;
    };
    this.registerProp(dynamicGroup, 'depot_cone_1', 'Safety Cone', makeCone(), -3.6, 0, 1.9);
    this.registerProp(dynamicGroup, 'depot_cone_2', 'Safety Cone', makeCone(), 4.2, 0, 2.2);
  }

  // =========================================================================
  // 11. HANGAR 18 — ALIEN CONTAINMENT LAB (SECTOR 51)
  // =========================================================================
  private buildWheelieBinMesh(kind: InteriorBinKind): THREE.Group {
    const bodyHex =
      kind === 'bin_red' ? 0xdc2626 : kind === 'bin_yellow' ? 0xeab308 : 0x16a34a;
    const lidHex =
      kind === 'bin_red' ? 0xef4444 : kind === 'bin_yellow' ? 0xfacc15 : 0x22c55e;
    const g = new THREE.Group();
    // Main tapered wheelie bin body
    g.add(this.makeBox(0.54, 0.84, 0.56, bodyHex, 0, 0.49, 0, 0.58, 0.08));
    // Upper rim collar
    g.add(this.makeBox(0.6, 0.08, 0.62, bodyHex, 0, 0.92, 0, 0.55, 0.08));
    // Hinged lid
    g.add(this.makeBox(0.58, 0.07, 0.6, lidHex, 0, 0.99, 0, 0.5, 0.08));
    // Rear grab handle bar
    g.add(this.makeBox(0.46, 0.06, 0.08, 0x1e293b, 0, 0.97, -0.34, 0.65, 0.25));
    // Two chunky black rear wheels + steel axle
    const wheelL = this.makeCyl(0.11, 0.11, 0.07, 0x111827, -0.31, 0.11, -0.22, 10, 0.8, 0.1);
    wheelL.rotation.z = Math.PI * 0.5;
    const wheelR = this.makeCyl(0.11, 0.11, 0.07, 0x111827, 0.31, 0.11, -0.22, 10, 0.8, 0.1);
    wheelR.rotation.z = Math.PI * 0.5;
    const axle = this.makeCyl(0.025, 0.025, 0.64, 0x64748b, 0, 0.11, -0.22, 6, 0.4, 0.6);
    axle.rotation.z = Math.PI * 0.5;
    g.add(wheelL, wheelR, axle);
    // Cute bio-hazard / council stripe on front
    g.add(this.makeBox(0.32, 0.16, 0.02, 0xf8fafc, 0, 0.58, 0.29, 0.6, 0.05));
    return g;
  }

  private buildCthulhuRig(): CthulhuRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const skinGreenMat = createFlatMat(this.resources, 0x1b634b, 0.68, 0.08, 0x0b3324, 0.16);
    const bellyPurpleMat = createFlatMat(this.resources, 0x3b1f54, 0.72, 0.06, 0x1e0e30, 0.14);
    const tentacleTipMat = createFlatMat(this.resources, 0x2d8a68, 0.6, 0.05, 0x14532d, 0.2);
    const wingMembraneMat = createFlatMat(this.resources, 0x2b1942, 0.78, 0.04);
    const wingBoneMat = createFlatMat(this.resources, 0x174a38, 0.72, 0.08);
    const eyeMat = createFlatMat(this.resources, 0xfde047, 0.18, 0.1, 0xfacc15, 0.78);
    const clawMat = createFlatMat(this.resources, 0xd4d4c8, 0.5, 0.12);

    // Muscular hunched sea-green & dark-purple eldritch torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.34, 0.92, 9), skinGreenMat);
    torso.position.set(0, 1.08, 0);
    bodyPivot.add(torso);

    const chestPlate = new THREE.Mesh(new THREE.SphereGeometry(0.39, 9, 8), bellyPurpleMat);
    chestPlate.scale.set(0.95, 1.08, 0.76);
    chestPlate.position.set(0, 1.02, 0.16);
    bodyPivot.add(chestPlate);

    const shoulders = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.28, 0.48), skinGreenMat);
    shoulders.position.set(0, 1.46, -0.02);
    bodyPivot.add(shoulders);

    // Sturdy muscular legs
    const makeLeg = (sx: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.24, 0.66, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.42, 7), skinGreenMat);
      thigh.position.set(0, -0.18, 0.04);
      thigh.rotation.x = -0.18;
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.38, 7), bellyPurpleMat);
      shin.position.set(0, -0.48, -0.02);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.34), skinGreenMat);
      foot.position.set(0, -0.62, 0.08);
      pivot.add(thigh, shin, foot);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);

    // Muscular clawed arms
    const makeArm = (sx: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.56, 1.42, 0.02);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.48, 7), skinGreenMat);
      upper.position.set(0, -0.22, 0.04);
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.46, 7), bellyPurpleMat);
      forearm.position.set(0, -0.58, 0.16);
      forearm.rotation.x = -0.45;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.11, 7, 7), skinGreenMat);
      hand.position.set(0, -0.78, 0.28);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.16, 5), clawMat);
        claw.position.set(c * 0.055, -0.88, 0.36);
        claw.rotation.x = Math.PI * 0.72;
        pivot.add(claw);
      }
      pivot.add(upper, forearm, hand);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftArmPivot = makeArm(-1);
    const rightArmPivot = makeArm(1);

    // Small Folded Bat-Like Wings on Back!
    const makeWing = (sx: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.28, 1.46, -0.26);
      const spar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.92, 6), wingBoneMat);
      spar.position.set(sx * 0.32, 0.24, -0.14);
      spar.rotation.z = -sx * 0.88;
      spar.rotation.x = -0.25;
      const memUpper = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.04), wingMembraneMat);
      memUpper.position.set(sx * 0.44, 0.16, -0.2);
      memUpper.rotation.z = -sx * 0.32;
      memUpper.rotation.y = sx * 0.35;
      const memTip = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.62, 4), wingMembraneMat);
      memTip.position.set(sx * 0.78, -0.04, -0.28);
      memTip.rotation.z = -sx * 1.15;
      pivot.add(spar, memUpper, memTip);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftWingPivot = makeWing(-1);
    const rightWingPivot = makeWing(1);

    // Oversized Bulbous Octopus Head + Brow Ridges + 4 Glowing Yellow Eldritch Eyes
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.78, 0.08);
    bodyPivot.add(headGroup);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.44, 12, 10), skinGreenMat);
    skull.scale.set(1.04, 1.24, 1.1);
    skull.position.set(0, 0.16, -0.02);
    headGroup.add(skull);

    const crownRidge = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), bellyPurpleMat);
    crownRidge.scale.set(1.15, 0.75, 1.35);
    crownRidge.position.set(0, 0.48, -0.1);
    headGroup.add(crownRidge);

    // 4 Glowing Yellow Eldritch Eyes (2 big lower + 2 upper)
    const eyeMeshes: THREE.Mesh[] = [];
    const eyeSpecs: readonly [number, number, number, number][] = [
      [-0.17, 0.14, 0.4, 0.088],
      [0.17, 0.14, 0.4, 0.088],
      [-0.12, 0.31, 0.38, 0.062],
      [0.12, 0.31, 0.38, 0.062],
    ];
    for (const [ex, ey, ez, er] of eyeSpecs) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(er, 8, 8), eyeMat);
      eye.scale.set(1.05, 0.72, 0.6);
      eye.position.set(ex, ey, ez);
      headGroup.add(eye);
      eyeMeshes.push(eye);
    }

    // 6 Articulated 3-Segment Writhing Tentacles (4 facial beard tentacles + 2 sweeping body tentacles!)
    const tentacles: CthulhuTentacleChain[] = [];
    const addTentacle = (
      parent: THREE.Object3D,
      px: number,
      py: number,
      pz: number,
      baseRotX: number,
      baseRotZ: number,
      segLen: number,
      r0: number,
      phase: number,
      isBodyTentacle: boolean
    ): void => {
      const basePivot = new THREE.Group();
      basePivot.position.set(px, py, pz);
      basePivot.rotation.set(baseRotX, 0, baseRotZ);
      const seg1 = new THREE.Mesh(
        new THREE.CylinderGeometry(r0 * 0.78, r0, segLen, 7),
        skinGreenMat
      );
      seg1.position.y = -segLen * 0.5;
      basePivot.add(seg1);

      const midPivot = new THREE.Group();
      midPivot.position.set(0, -segLen, 0);
      const seg2 = new THREE.Mesh(
        new THREE.CylinderGeometry(r0 * 0.52, r0 * 0.76, segLen * 0.92, 7),
        bellyPurpleMat
      );
      seg2.position.y = -segLen * 0.46;
      midPivot.add(seg2);
      basePivot.add(midPivot);

      const tipPivot = new THREE.Group();
      tipPivot.position.set(0, -segLen * 0.92, 0);
      const seg3 = new THREE.Mesh(
        new THREE.ConeGeometry(r0 * 0.5, segLen * 0.88, 6),
        tentacleTipMat
      );
      seg3.rotation.x = Math.PI;
      seg3.position.y = -segLen * 0.44;
      tipPivot.add(seg3);
      midPivot.add(tipPivot);

      parent.add(basePivot);
      tentacles.push({
        basePivot,
        midPivot,
        tipPivot,
        phase,
        baseRotX,
        baseRotZ,
        isBodyTentacle,
      });
    };

    // 4 Facial Writhing Tentacles sprouting from Cthulhu's jaw
    addTentacle(headGroup, -0.22, -0.1, 0.34, -0.22, -0.35, 0.3, 0.068, 0.0, false);
    addTentacle(headGroup, -0.08, -0.14, 0.4, -0.32, -0.1, 0.34, 0.072, 1.3, false);
    addTentacle(headGroup, 0.08, -0.14, 0.4, -0.32, 0.1, 0.34, 0.072, 2.5, false);
    addTentacle(headGroup, 0.22, -0.1, 0.34, -0.22, 0.35, 0.3, 0.068, 3.8, false);

    // 2 Large Grasping Body Tentacles sweeping from flanks!
    addTentacle(bodyPivot, -0.38, 0.98, 0.08, -0.55, -0.95, 0.44, 0.085, 0.7, true);
    addTentacle(bodyPivot, 0.38, 0.98, 0.08, -0.55, 0.95, 0.44, 0.085, 2.1, true);

    return {
      root,
      bodyPivot,
      headGroup,
      leftWingPivot,
      rightWingPivot,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      tentacles,
      eyeMeshes,
    };
  }

  private spawnInteriorBurst(
    origin: THREE.Vector3,
    count: number,
    colors: readonly number[],
    speed: number,
    size: number,
    gravity = 16.5,
    emissiveHex = 0x000000,
    emissiveInt = 0
  ): void {
    for (let i = 0; i < count; i++) {
      const col = colors[i % colors.length];
      const mat = createFlatMat(this.resources, col, 0.25, 0.1, emissiveHex, emissiveInt);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(
          size * (0.65 + Math.random() * 0.9),
          size * (0.55 + Math.random() * 0.8),
          size * 0.35
        ),
        mat
      );
      mesh.position.copy(origin);
      this.roomRoot.add(mesh);
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.45 + Math.random() * 0.85);
      this.interiorParticles.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * spd,
          2.2 + Math.random() * speed * 0.85,
          Math.sin(angle) * spd
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 16,
          (Math.random() - 0.5) * 16,
          (Math.random() - 0.5) * 16
        ),
        life: 0,
        maxLife: 0.75 + Math.random() * 0.55,
        gravity,
      });
    }
  }

  private updateInteriorParticles(dt: number): void {
    for (let i = this.interiorParticles.length - 1; i >= 0; i--) {
      const p = this.interiorParticles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
        p.mesh.geometry.dispose();
        this.interiorParticles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.mesh.position.y < 0.04) {
        p.mesh.position.y = 0.04;
        p.vel.y = Math.abs(p.vel.y) * 0.35;
        p.vel.x *= 0.75;
        p.vel.z *= 0.75;
      }
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
      const fade = 1 - p.life / p.maxLife;
      p.mesh.scale.setScalar(Math.max(0.05, fade));
    }
  }

  private setCthulhuBubble(text: string, duration = 2.8): void {
    this.cthulhuBubble = {
      id: `cthulhu_${Math.floor(this.elapsedTime * 100)}`,
      text,
      worldPos: new THREE.Vector3(
        this.cthulhuLocalPos.x,
        INTERIOR_FLOOR_Y + this.cthulhuLocalPos.y + 2.65,
        this.cthulhuLocalPos.z
      ),
      mood: 'furious',
      ttl: duration,
      maxTtl: duration,
    };
  }

  private updateCthulhuAndLabFx(dt: number, _playerPos: THREE.Vector3): void {
    if (this.currentDoorway?.kind !== 'alien_lab') return;

    const t = this.elapsedTime;

    // 1. Emergency Klaxon Strobes (from Big Red Button!)
    if (this.alienKlaxonTimer > 0) {
      this.alienKlaxonTimer = Math.max(0, this.alienKlaxonTimer - dt);
      const pulse = Math.sin(t * 22) > 0 ? 1 : 0;
      const altPulse = 1 - pulse;
      for (let i = 0; i < this.alienKlaxonLights.length; i++) {
        this.alienKlaxonLights[i].intensity = (i % 2 === 0 ? pulse : altPulse) * 3.8;
      }
      for (let i = 0; i < this.alienKlaxonBeacons.length; i++) {
        this.alienKlaxonBeacons[i].emissiveIntensity = (i % 2 === 0 ? pulse : altPulse) * 0.95;
      }
    } else if (this.alienKlaxonLights.length > 0) {
      for (let i = 0; i < this.alienKlaxonLights.length; i++) {
        this.alienKlaxonLights[i].intensity = 0;
      }
      for (let i = 0; i < this.alienKlaxonBeacons.length; i++) {
        this.alienKlaxonBeacons[i].emissiveIntensity = 0.08;
      }
    }

    if (this.cthulhuBubble) {
      this.cthulhuBubble.ttl -= dt;
      this.cthulhuBubble.worldPos.set(
        this.cthulhuLocalPos.x,
        INTERIOR_FLOOR_Y + this.cthulhuLocalPos.y + 2.65,
        this.cthulhuLocalPos.z
      );
      if (this.cthulhuBubble.ttl <= 0) {
        this.cthulhuBubble = null;
      }
    }

    const rig = this.cthulhuRig;
    if (!rig) return;

    // 2. Intact Stasis Tank Mode (Floating + Eerie Tentacle Writhing + Vibrate on Red Button!)
    if (!this.alienTankShattered) {
      if (this.alienTankVibrateTimer > 0) {
        this.alienTankVibrateTimer = Math.max(0, this.alienTankVibrateTimer - dt);
      }
      const vib = this.alienTankVibrateTimer > 0 ? Math.sin(t * 52) * 0.08 : 0;
      this.cthulhuLocalPos.set(-0.42 + vib, 0.72 + Math.sin(t * 1.7) * 0.14, -3.55);
      rig.root.position.copy(this.cthulhuLocalPos);
      rig.root.rotation.y = Math.sin(t * 0.7) * 0.28 + vib * 2.5;
      rig.bodyPivot.position.y = 0;
      rig.bodyPivot.rotation.set(0, 0, 0);
      rig.leftWingPivot.rotation.y = -0.35 + Math.sin(t * 1.8) * 0.1;
      rig.rightWingPivot.rotation.y = 0.35 - Math.sin(t * 1.8) * 0.1;
      rig.leftArmPivot.rotation.x = -0.45 + Math.sin(t * 1.9) * 0.12;
      rig.rightArmPivot.rotation.x = -0.45 - Math.sin(t * 1.9) * 0.12;
      rig.leftLegPivot.rotation.x = 0.14 + Math.sin(t * 1.5) * 0.08;
      rig.rightLegPivot.rotation.x = 0.14 - Math.sin(t * 1.5) * 0.08;

      const waveSpeed = this.alienTankVibrateTimer > 0 ? 11.5 : 3.2;
      for (let i = 0; i < rig.tentacles.length; i++) {
        const tc = rig.tentacles[i];
        const amp = this.alienTankVibrateTimer > 0 ? 0.55 : 0.26;
        tc.basePivot.rotation.x = tc.baseRotX + Math.sin(t * waveSpeed + tc.phase) * amp;
        tc.basePivot.rotation.z = tc.baseRotZ + Math.cos(t * waveSpeed * 0.85 + tc.phase) * amp;
        tc.midPivot.rotation.x = Math.sin(t * waveSpeed + tc.phase + 0.9) * amp * 1.25;
        tc.midPivot.rotation.z = Math.cos(t * waveSpeed * 0.9 + tc.phase + 0.9) * amp;
        tc.tipPivot.rotation.x = Math.sin(t * waveSpeed * 1.15 + tc.phase + 1.8) * amp * 1.4;
      }
      return;
    }

    // 3. SHATTERED -> CTHULHU RAMPAGE AI!
    if (this.cthulhuBiteCooldown > 0) this.cthulhuBiteCooldown = Math.max(0, this.cthulhuBiteCooldown - dt);
    if (this.cthulhuSnapTimer > 0) this.cthulhuSnapTimer = Math.max(0, this.cthulhuSnapTimer - dt);
    if (this.cthulhuRoarTimer > 0) this.cthulhuRoarTimer = Math.max(0, this.cthulhuRoarTimer - dt);

    if (this.cthulhuLeapTimer > 0) {
      // Dramatic leap out of the shattered stasis tank onto the lab floor!
      this.cthulhuLeapTimer = Math.max(0, this.cthulhuLeapTimer - dt);
      const frac = 1 - this.cthulhuLeapTimer / 0.65;
      const startX = -0.42;
      const startZ = -3.55;
      const endX = 0.0;
      const endZ = 0.25;
      this.cthulhuLocalPos.set(
        THREE.MathUtils.lerp(startX, endX, frac),
        Math.sin(frac * Math.PI) * 1.85 + THREE.MathUtils.lerp(0.72, 0.0, frac),
        THREE.MathUtils.lerp(startZ, endZ, frac)
      );
      this.cthulhuYaw = 0;
    } else {
      // Pick closest awake NPC (scientist or MIB agent) to hunt!
      let targetNpc: InteriorNpc | null = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < this.npcs.length; i++) {
        const npc = this.npcs[i];
        if (npc.state === 'ko') continue;
        const dx = npc.localPos.x - this.cthulhuLocalPos.x;
        const dz = npc.localPos.z - this.cthulhuLocalPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          targetNpc = npc;
        }
      }

      // Scientists flee wildly away from Cthulhu!
      const panicLines = [
        "IT'S OUT!! RUN FOR YOUR LIVES!!",
        'MY LAB COAT!!',
        'CONTAINMENT LEVEL 5 BREACH!!',
        'WHO TAPPED THE GLASS?!',
        'SOMEBODY CALL THE PENTAGON!!',
      ];
      for (let i = 0; i < this.npcs.length; i++) {
        const npc = this.npcs[i];
        if (npc.state === 'ko') continue;
        npc.state = 'panicking';
        npc.panicTimer = Math.max(npc.panicTimer, 2.5);

        const awayX = npc.localPos.x - this.cthulhuLocalPos.x;
        const awayZ = npc.localPos.z - this.cthulhuLocalPos.z;
        const dist = Math.hypot(awayX, awayZ) || 0.01;
        if (dist < 6.5) {
          // Flee away from Cthulhu with a slight tangential swerve so they orbit the lab instead of pinning into corners
          const inv = 1 / dist;
          const swerve = i % 2 === 0 ? 0.52 : -0.52;
          const fx = awayX * inv - awayZ * inv * swerve;
          const fz = awayZ * inv + awayX * inv * swerve;
          const flen = Math.hypot(fx, fz) || 1;
          npc.vel.x = THREE.MathUtils.lerp(npc.vel.x, (fx / flen) * 3.1, Math.min(1, dt * 6));
          npc.vel.z = THREE.MathUtils.lerp(npc.vel.z, (fz / flen) * 3.1, Math.min(1, dt * 6));
        }
        if (!npc.bubble && Math.random() < dt * 0.55) {
          this.setNpcBubble(
            npc,
            panicLines[Math.floor(Math.random() * panicLines.length)],
            'panic',
            2.6
          );
        }
      }

      const goalX = targetNpc ? targetNpc.localPos.x : this.cthulhuWanderTarget.x;
      const goalZ = targetNpc ? targetNpc.localPos.z : this.cthulhuWanderTarget.z;
      const dx = goalX - this.cthulhuLocalPos.x;
      const dz = goalZ - this.cthulhuLocalPos.z;
      const dist = Math.hypot(dx, dz);

      if (!targetNpc && dist < 1.0) {
        this.cthulhuWanderTarget.set(
          (Math.random() - 0.5) * 8.4,
          0,
          -0.4 + Math.random() * 4.4
        );
      }

      if (dist > 0.15) {
        const moveSpeed = targetNpc ? 4.45 : 3.2;
        const step = Math.min(dist, moveSpeed * dt);
        this.cthulhuLocalPos.x += (dx / dist) * step;
        this.cthulhuLocalPos.z += (dz / dist) * step;
        const desiredYaw = Math.atan2(dx, dz);
        const diff = Math.atan2(Math.sin(desiredYaw - this.cthulhuYaw), Math.cos(desiredYaw - this.cthulhuYaw));
        this.cthulhuYaw += diff * Math.min(1, dt * 9);
      }

      // Clamp Cthulhu cleanly inside room bounds & bounce off static lab furniture
      this.cthulhuLocalPos.x = THREE.MathUtils.clamp(this.cthulhuLocalPos.x, -5.6, 5.6);
      this.cthulhuLocalPos.z = THREE.MathUtils.clamp(this.cthulhuLocalPos.z, -1.65, 4.55);
      this.cthulhuLocalPos.y = 0;

      // Tentacle Snap / Eat NPC on contact!
      if (targetNpc && dist < 1.28 && this.cthulhuBiteCooldown <= 0) {
        this.cthulhuBiteCooldown = 1.45;
        this.cthulhuSnapTimer = 0.72;
        const snapQuotes = [
          "PH'NGLUI NOM NOM!!",
          'CRUNCHY HAZMAT SUIT!!',
          '*ELDRITCH SLURP!*',
          'MY WHEELIE BIN!!',
        ];
        this.setCthulhuBubble(snapQuotes[Math.floor(Math.random() * snapQuotes.length)], 2.6);

        // Knock scientist flying across the lab & bite them!
        const pushLen = dist || 1;
        targetNpc.vel.set((dx / pushLen) * 9.5, 0, (dz / pushLen) * 9.5);
        targetNpc.hitFlashTimer = 0.35;
        targetNpc.hp = Math.max(0, targetNpc.hp - 34);
        if (targetNpc.hp <= 0) {
          targetNpc.state = 'ko';
          targetNpc.rig.koHaloGroup.visible = true;
          this.setNpcBubble(targetNpc, 'MY LAB COAT!! IT ATE MY CLIPBOARD!!', 'panic', 3.6);
        } else {
          this.setNpcBubble(targetNpc, "IT'S GOT MY LEG!! RUN FOR YOUR LIVES!!", 'panic', 2.8);
        }
      } else if (this.cthulhuRoarTimer <= 0 && !this.cthulhuBubble) {
        this.cthulhuRoarTimer = 4.2 + Math.random() * 2.5;
        const roars = [
          "PH'NGLUI NOM NOM!!",
          "R'LYEH DEMANDS SNACKS!!",
          'WHO TAPPED MY GLASS?!',
          '*WET TENTACLE SLAPPING*',
        ];
        this.setCthulhuBubble(roars[Math.floor(Math.random() * roars.length)], 2.6);
      }
    }

    // Animate Cthulhu stomping gait, flapping bat wings, lunging claws, and 6 frantically writhing tentacles!
    const stomp = t * 11.5;
    const snapBoost = this.cthulhuSnapTimer > 0 ? 1 : 0;
    rig.root.position.copy(this.cthulhuLocalPos);
    rig.root.rotation.y = this.cthulhuYaw;
    rig.bodyPivot.position.y = Math.abs(Math.sin(stomp)) * 0.14;
    rig.bodyPivot.rotation.x = 0.16 + snapBoost * 0.24;
    rig.bodyPivot.rotation.z = Math.sin(stomp) * 0.08;

    rig.leftLegPivot.rotation.x = Math.sin(stomp) * 0.65;
    rig.rightLegPivot.rotation.x = -Math.sin(stomp) * 0.65;
    rig.leftArmPivot.rotation.x = -1.35 + Math.sin(stomp * 1.2) * 0.45 - snapBoost * 0.7;
    rig.rightArmPivot.rotation.x = -1.35 - Math.sin(stomp * 1.2) * 0.45 - snapBoost * 0.7;
    rig.leftWingPivot.rotation.y = -0.2 + Math.sin(t * 14) * 0.52;
    rig.rightWingPivot.rotation.y = 0.2 - Math.sin(t * 14) * 0.52;
    rig.headGroup.rotation.y = Math.sin(t * 7.5) * 0.22;

    const tentacleFreq = 11.0 + snapBoost * 7.0;
    for (let i = 0; i < rig.tentacles.length; i++) {
      const tc = rig.tentacles[i];
      const amp = tc.isBodyTentacle ? 0.68 : 0.54;
      tc.basePivot.rotation.x =
        tc.baseRotX - snapBoost * 0.55 + Math.sin(t * tentacleFreq + tc.phase) * amp;
      tc.basePivot.rotation.z =
        tc.baseRotZ + Math.cos(t * tentacleFreq * 0.9 + tc.phase) * amp;
      tc.midPivot.rotation.x = Math.sin(t * tentacleFreq + tc.phase + 0.8) * amp * 1.25;
      tc.midPivot.rotation.z = Math.cos(t * tentacleFreq * 0.95 + tc.phase + 0.8) * amp;
      tc.tipPivot.rotation.x = Math.sin(t * tentacleFreq * 1.2 + tc.phase + 1.6) * amp * 1.45;
    }
  }

  private buildAlienLabRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group,
    saved: BuildingInteriorState | undefined
  ): void {
    this.alienTankShattered = Boolean(saved?.tankShattered);
    this.alienTankBinTaken = Boolean(saved?.tankBinTaken);

    this.buildRoomShell(staticGroup, {
      wallColor: 0xc9d3db,
      wainscotColor: 0x34424d,
      trimColor: 0xc2951d,
      ceilingColor: 0x384552,
      beamColor: 0x242e38,
      floorStyle: 'lab_concrete',
    });

    // Auto-fit Top Secret Hangar 18 Signage
    this.addWallBanner(
      staticGroup,
      5.4,
      1.0,
      [0, 3.62, -ROOM_HALF_D + 0.06],
      0,
      '#061c14',
      '#4ade80',
      'HANGAR 18 — ALIEN CONTAINMENT LAB',
      'SECTOR 51 • BIO-CONTAINMENT LEVEL 5 • EYES ONLY',
      0x22c55e,
      0.22
    );

    this.addWallBanner(
      staticGroup,
      2.3,
      1.15,
      [-ROOM_HALF_W + 0.06, 2.35, -1.75],
      Math.PI * 0.5,
      '#1c1608',
      '#facc15',
      'CLASSIFIED PROTOCOL',
      'DO NOT TAP GLASS • DO NOT PRESS RED BUTTON',
      0x000000,
      0
    );

    // Recessed 3D Area 51 Nevada Desert Shadow-Box Windows on East & West Walls
    this.buildScenicWindow(
      staticGroup,
      2.6,
      1.45,
      [ROOM_HALF_W - 0.04, 2.3, 1.85],
      -Math.PI * 0.5,
      0x26323d,
      false,
      'area51'
    );
    this.buildScenicWindow(
      staticGroup,
      2.4,
      1.45,
      [-ROOM_HALF_W + 0.04, 2.3, 1.85],
      Math.PI * 0.5,
      0x26323d,
      false,
      'area51'
    );

    // Dual Ceiling Emergency Klaxon Beacons (flash crimson when Big Red Button is pressed!)
    for (const kx of [-3.4, 3.4]) {
      staticGroup.add(this.makeCyl(0.22, 0.26, 0.14, 0x1e293b, kx, ROOM_HEIGHT - 0.08, -0.6, 8));
      const beaconMat = createFlatMat(this.resources, 0xdc2626, 0.25, 0.1, 0xef4444, 0.08);
      this.alienKlaxonBeacons.push(beaconMat);
      const beaconMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.22, 10), beaconMat);
      beaconMesh.position.set(kx, ROOM_HEIGHT - 0.24, -0.6);
      this.roomRoot.add(beaconMesh);
      const kLight = new THREE.PointLight(0xff1e1e, 0, 14, 1.35);
      kLight.position.set(kx, ROOM_HEIGHT - 0.55, -0.6);
      this.roomRoot.add(kLight);
      this.alienKlaxonLights.push(kLight);
    }

    // =========================================================================
    // LANDMARK 1: GIANT STASIS TANK (radius = 1.85m, height = 3.2m) + CTHULHU + TANK WHEELIE BIN!
    // =========================================================================
    const tankX = 0;
    const tankZ = -3.5;
    const tankRadius = 1.85;
    const tankHeight = 3.2;

    // Heavy octagonal steel pedestal & yellow hazard trim ring
    staticGroup.add(this.makeCyl(1.98, 2.08, 0.34, 0x2a343f, tankX, 0.17, tankZ, 14, 0.5, 0.55));
    staticGroup.add(this.makeCyl(2.02, 2.02, 0.06, 0xd4a017, tankX, 0.36, tankZ, 14, 0.6, 0.25));
    // Glowing emerald liquid floor glow plate
    staticGroup.add(
      this.makeCyl(1.78, 1.78, 0.04, 0x4ade80, tankX, 0.39, tankZ, 14, 0.35, 0.05, 0x10b981, 0.55)
    );
    // Upper steel containment cap + ceiling conduit pipes
    staticGroup.add(this.makeCyl(2.02, 1.98, 0.36, 0x2a343f, tankX, 3.78, tankZ, 14, 0.5, 0.55));
    staticGroup.add(this.makeCyl(2.04, 2.04, 0.07, 0xd4a017, tankX, 3.59, tankZ, 14, 0.6, 0.25));
    staticGroup.add(this.makeCyl(0.42, 0.48, 0.48, 0x3f4c59, tankX, 4.18, tankZ, 10, 0.45, 0.6));

    // 4 Vertical Steel Reinforcement Struts framing the 1.85m glass cylinder (wide front walk-in gap!)
    for (let s = 0; s < 4; s++) {
      const a = Math.PI * 0.25 + (s * Math.PI) / 2;
      staticGroup.add(
        this.makeCyl(
          0.07,
          0.07,
          tankHeight + 0.06,
          0x475569,
          tankX + Math.cos(a) * (tankRadius + 0.09),
          0.38 + tankHeight * 0.5,
          tankZ + Math.sin(a) * (tankRadius + 0.09),
          6,
          0.45,
          0.65
        )
      );
    }
    // Coolant hoses connecting tank to North wall
    for (const hx of [-0.95, 0.95]) {
      staticGroup.add(this.makeBox(0.16, 0.16, 1.15, 0x16a34a, tankX + hx, 3.82, tankZ - 2.05, 0.4, 0.3));
    }

    // Back coolant collider stays permanent; front glass collider is removed on shatter so player can walk inside!
    this.addBoxCollider(tankX, tankZ - 1.65, 3.4, 0.95, 'alien_tank_back');
    if (!this.alienTankShattered) {
      this.addBoxCollider(tankX, tankZ, tankRadius * 2.05, tankRadius * 2.05, 'alien_tank_glass');
    }

    // Translucent Glowing Emerald Stasis Cylinder (1.85m radius, 3.2m height!)
    const tankGlassMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.32,
      roughness: 0.15,
      metalness: 0.08,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    this.resources.materials.push(tankGlassMat);
    const tankGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(tankRadius, tankRadius, tankHeight, 24),
      tankGlassMat
    );
    tankGlass.position.set(tankX, 0.38 + tankHeight * 0.5, tankZ);
    tankGlass.visible = !this.alienTankShattered;
    this.roomRoot.add(tankGlass);
    this.alienTankGlassMesh = tankGlass;

    // Broken Glass Shard Rim & Spilled Emerald Puddle (shown after tank shatters!)
    const brokenRim = new THREE.Group();
    const shardMat = createFlatMat(this.resources, 0x6ee7b7, 0.18, 0.12, 0x10b981, 0.25);
    for (let s = 0; s < 14; s++) {
      const a = (s / 14) * Math.PI * 2;
      // Leave clean front walk-in gap toward +Z
      if (Math.sin(a) > 0.45) continue;
      const shH = 0.28 + (s % 4) * 0.16;
      const shard = new THREE.Mesh(new THREE.ConeGeometry(0.14, shH, 3), shardMat);
      shard.position.set(
        tankX + Math.cos(a) * tankRadius,
        0.38 + shH * 0.45,
        tankZ + Math.sin(a) * tankRadius
      );
      shard.rotation.y = -a;
      brokenRim.add(shard);
    }
    brokenRim.visible = this.alienTankShattered;
    this.roomRoot.add(brokenRim);
    this.alienTankBrokenRimGroup = brokenRim;

    const puddleMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.38,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.58,
    });
    this.resources.materials.push(puddleMat);
    const puddle = new THREE.Mesh(new THREE.CylinderGeometry(2.45, 2.55, 0.025, 18), puddleMat);
    puddle.position.set(tankX, 0.015, tankZ + 1.05);
    puddle.visible = this.alienTankShattered;
    this.roomRoot.add(puddle);
    this.alienTankPuddleMesh = puddle;

    // COLLECTIBLE GREEN WHEELIE BIN standing RIGHT INSIDE the Stasis Tank next to Cthulhu!
    this.alienTankBinLocalPos.set(tankX + 0.72, 0.38, tankZ + 0.58);
    const tankBin = this.buildWheelieBinMesh('bin_green');
    tankBin.position.copy(this.alienTankBinLocalPos);
    tankBin.rotation.y = -0.35;
    tankBin.visible = !this.alienTankBinTaken;
    this.roomRoot.add(tankBin);
    this.alienTankBinGroup = tankBin;

    // TERRIFYINGLY FUNNY TENTACLED CTHULHU ELDRITCH CREATURE!
    const cthulhuRig = this.buildCthulhuRig();
    this.cthulhuRig = cthulhuRig;
    if (this.alienTankShattered) {
      this.cthulhuLocalPos.set(0.0, 0, 0.65);
      this.cthulhuYaw = 0;
    } else {
      this.cthulhuLocalPos.set(tankX - 0.42, 0.72, tankZ - 0.05);
      this.cthulhuYaw = 0.15;
    }
    cthulhuRig.root.position.copy(this.cthulhuLocalPos);
    this.roomRoot.add(cthulhuRig.root);

    // Rising glowing emerald stasis bubbles inside tank
    const bubbleMat = createFlatMat(this.resources, 0x86efac, 0.25, 0.05, 0x4ade80, 0.65);
    const bubbles: THREE.Object3D[] = [];
    const bubbleOffsets: readonly [number, number, number, number][] = [
      [-1.12, 0.9, 0.55, 0.08],
      [1.05, 1.45, 0.62, 0.09],
      [-0.78, 2.25, -0.85, 0.075],
      [1.15, 2.65, -0.45, 0.085],
      [0.24, 1.15, 1.25, 0.07],
      [-1.25, 1.9, -0.18, 0.09],
      [0.65, 2.95, 0.95, 0.075],
    ];
    for (const [bx, by, bz, br] of bubbleOffsets) {
      const bMesh = new THREE.Mesh(new THREE.SphereGeometry(br, 6, 6), bubbleMat);
      bMesh.position.set(tankX + bx, by, tankZ + bz);
      bMesh.visible = !this.alienTankShattered;
      this.roomRoot.add(bMesh);
      bubbles.push(bMesh);
    }
    this.alienTankBubbles = bubbles;

    const tankLight = new THREE.PointLight(0x34d399, this.alienTankShattered ? 0.75 : 2.3, 11, 1.4);
    tankLight.position.set(tankX, 2.15, tankZ + 0.85);
    this.roomRoot.add(tankLight);

    const tankAnim: AnimatedGlowTarget = {
      kind: 'alien_tank',
      light: tankLight,
      mat: tankGlassMat,
      baseIntensity: 2.3,
      baseY: 1.85,
      pulseBoost: 0,
      bubbles,
    };
    this.animatedGlows.push(tankAnim);

    // =========================================================================
    // LANDMARK 2: UFO REVERSE-ENGINEERING CONSOLE + BIG RED BUTTON (STATIC!)
    // =========================================================================
    const conX = -4.95;
    const conZ = -3.65;
    staticGroup.add(this.makeBox(2.45, 1.02, 1.18, 0x2f3b47, conX, 0.51, conZ, 0.5, 0.45));
    const deck = this.makeBox(2.48, 0.14, 0.82, 0x475569, conX, 1.08, conZ + 0.24, 0.45, 0.5);
    deck.rotation.x = 0.22;
    staticGroup.add(deck);
    staticGroup.add(this.makeBox(2.45, 1.08, 0.46, 0x1e293b, conX, 1.56, conZ - 0.34, 0.5, 0.45));
    this.addBoxCollider(conX, conZ, 2.58, 1.32);

    const ufoScreenPair = createCanvasTexture(
      384,
      192,
      (ctx, w, h) => {
        ctx.fillStyle = '#041210';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 4;
        ctx.strokeRect(6, 6, w - 12, h - 12);
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.22)';
        ctx.lineWidth = 1;
        for (let gx = 32; gx < w; gx += 32) {
          ctx.beginPath();
          ctx.moveTo(gx, 10);
          ctx.lineTo(gx, h - 10);
          ctx.stroke();
        }
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(w * 0.5, h * 0.52, 86, 22, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.44, 34, Math.PI, 0);
        ctx.stroke();
        ctx.fillStyle = '#86efac';
        drawAutoFitText(ctx, 'UFO REVERSE-ENG TELEMETRY', w * 0.5, 26, w - 30, 20, 12, 'bold', 'monospace');
        ctx.fillStyle = '#facc15';
        drawAutoFitText(ctx, 'DO NOT PRESS BIG RED BUTTON', w * 0.5, h - 22, w - 30, 16, 11, 'bold', 'monospace');
      },
      this.resources
    );
    const ufoScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(2.12, 0.88),
      createSignMat(this.resources, ufoScreenPair?.tex ?? null, 0x10b981, 0x22c55e, 0.26)
    );
    ufoScreen.position.set(conX, 1.58, conZ - 0.1);
    staticGroup.add(ufoScreen);

    // GIANT RED CLASSIFIED BUTTON in yellow-black hazard housing
    staticGroup.add(this.makeBox(0.56, 0.14, 0.46, 0xeab308, conX, 1.16, conZ + 0.32, 0.55, 0.2));
    staticGroup.add(
      this.makeCyl(0.18, 0.2, 0.16, 0xdc2626, conX, 1.29, conZ + 0.32, 12, 0.3, 0.15, 0xef4444, 0.55)
    );

    const ledColors = [0xef4444, 0x22c55e, 0x38bdf8, 0xfacc15, 0x4ade80, 0xf97316];
    const ledMats: THREE.MeshStandardMaterial[] = [];
    for (let i = 0; i < ledColors.length; i++) {
      const col = ledColors[i];
      const mat = createFlatMat(this.resources, col, 0.3, 0.1, col, 0.35);
      ledMats.push(mat);
      const lx = i < 3 ? conX - 0.94 + i * 0.24 : conX + 0.46 + (i - 3) * 0.24;
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.12), mat);
      led.position.set(lx, 1.16, conZ + 0.26);
      this.roomRoot.add(led);
    }

    const consoleLight = new THREE.PointLight(0xef4444, 0.45, 7, 1.5);
    consoleLight.position.set(conX, 1.75, conZ + 0.55);
    this.roomRoot.add(consoleLight);
    const consoleAnim: AnimatedGlowTarget = {
      kind: 'alien_console',
      light: consoleLight,
      baseIntensity: 0.45,
      baseY: 1.5,
      pulseBoost: 0,
      ledMats,
    };
    this.animatedGlows.push(consoleAnim);

    // =========================================================================
    // LANDMARK 3: SPECIMEN MINI-FRIDGE (North-East, STATIC!)
    // =========================================================================
    const frX = 5.35;
    const frZ = -4.65;
    staticGroup.add(this.makeBox(1.22, 1.75, 0.96, 0x334155, frX, 0.875, frZ, 0.42, 0.55));
    staticGroup.add(this.makeBox(1.24, 0.16, 0.98, 0xeab308, frX, 1.78, frZ, 0.55, 0.15));
    staticGroup.add(
      this.makeBox(0.92, 1.18, 0.08, 0x86efac, frX, 0.98, frZ + 0.46, 0.25, 0.1, 0x22c55e, 0.28)
    );
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        staticGroup.add(
          this.makeCyl(
            0.075,
            0.075,
            0.22,
            0x4ade80,
            frX - 0.26 + col * 0.26,
            0.68 + row * 0.48,
            frZ + 0.32,
            7,
            0.35,
            0.3,
            0x22c55e,
            0.42
          )
        );
      }
    }
    this.addBoxCollider(frX, frZ, 1.32, 1.06);

    // =========================================================================
    // LANDMARK 4: CLASSIFIED FILING DESK & HEAVY OSCILLOSCOPE TABLE (STATIC!)
    // =========================================================================
    const deskX = 5.45;
    const deskZ = -0.35;
    staticGroup.add(this.makeBox(1.32, 0.92, 2.05, 0x374151, deskX, 0.46, deskZ, 0.55, 0.45));
    staticGroup.add(this.makeBox(1.42, 0.08, 2.15, 0x94a3b8, deskX, 0.96, deskZ, 0.45, 0.5));
    staticGroup.add(this.makeBox(0.42, 0.05, 0.32, 0xe8d094, deskX - 0.2, 1.03, deskZ - 0.45));
    staticGroup.add(this.makeBox(0.22, 0.055, 0.08, 0xdc2626, deskX - 0.2, 1.035, deskZ - 0.45));
    staticGroup.add(this.makeBox(0.38, 0.05, 0.3, 0xe2c785, deskX - 0.14, 1.03, deskZ + 0.45));
    staticGroup.add(this.makeBox(0.14, 0.48, 0.64, 0x0f172a, deskX + 0.32, 1.24, deskZ));
    staticGroup.add(
      this.makeBox(0.04, 0.38, 0.54, 0x4ade80, deskX + 0.24, 1.24, deskZ, 0.3, 0.08, 0x22c55e, 0.25)
    );
    this.addBoxCollider(deskX, deskZ, 1.48, 2.18);

    // Static Oscilloscope Monitor Workstation (West side, solidly bolted down with collider!)
    const monX = -5.75;
    const monZ = 0.25;
    staticGroup.add(this.makeBox(1.05, 0.88, 1.35, 0x475569, monX, 0.44, monZ, 0.5, 0.45));
    staticGroup.add(this.makeBox(0.55, 0.52, 0.68, 0x1e293b, monX - 0.1, 1.14, monZ, 0.45, 0.4));
    staticGroup.add(
      this.makeBox(0.05, 0.38, 0.54, 0x4ade80, monX + 0.19, 1.15, monZ, 0.25, 0.08, 0x22c55e, 0.32)
    );
    this.addBoxCollider(monX, monZ, 1.15, 1.45);

    // Static Heavy Steel Specimen Crates (bolted in corners with individual colliders!)
    const addStaticCrate = (cx: number, cz: number, accentHex: number): void => {
      staticGroup.add(this.makeBox(0.86, 0.68, 0.72, 0x3b4754, cx, 0.34, cz, 0.55, 0.4));
      staticGroup.add(this.makeBox(0.9, 0.1, 0.76, 0x1e293b, cx, 0.64, cz, 0.5, 0.45));
      staticGroup.add(
        this.makeBox(0.54, 0.14, 0.06, accentHex, cx, 0.35, cz + 0.36, 0.35, 0.1, accentHex, 0.32)
      );
      this.addBoxCollider(cx, cz, 0.96, 0.82);
    };
    addStaticCrate(-5.9, -1.65, 0x22c55e);
    addStaticCrate(3.45, -5.05, 0xeab308);

    // =========================================================================
    // 3 INDOOR NPCs: 2 HAZMAT LAB SCIENTISTS + 1 MEN IN BLACK GUARD!
    // =========================================================================
    const scientist1 = this.registerNpc(npcGroup, {
      id: 'npc_lab_scientist',
      name: 'Dr. Zoid (Hazmat Lab)',
      x: -2.85,
      z: -1.65,
      yaw: 0.35,
      style: {
        shirtColor: 0xeab308,
        pantsColor: 0xca8a04,
        skinColor: 0xf3c6a5,
        hairColor: 0x9ca3af,
        apronColor: 0xf1f5f9,
        hatStyle: 'hazmat',
        hatColor: 0xeab308,
      },
      greetQuotes: [
        'WHOA! Clearance check! Whatever you do, DO NOT tap the stasis glass or press the big red button!',
        'We have no idea how that wheelie bin got inside the tank with Specimen Cthulhu!',
      ],
      panicQuotes: [
        "IT'S OUT!! RUN FOR YOUR LIVES!!",
        'MY LAB COAT!!',
        'HAZMAT SUIT BREACH!! CALL BIO-CONTAINMENT!!',
      ],
      koQuotes: ['Ugh... peer review... rejected...'],
      propAngryQuotes: [
        'HEY!! STOP THROWING LAB FURNITURE!!',
        'THAT CHAIR COST $800 IN PENTAGON FUNDING!!',
      ],
    });

    const scientist2 = this.registerNpc(npcGroup, {
      id: 'npc_lab_scientist_2',
      name: 'Dr. Beaker (Containment)',
      x: 2.95,
      z: -2.35,
      yaw: -0.45,
      style: {
        shirtColor: 0xfacc15,
        pantsColor: 0xb45309,
        skinColor: 0xfad4c0,
        hairColor: 0x451a03,
        apronColor: 0xf8fafc,
        hatStyle: 'hazmat',
        hatColor: 0xfacc15,
      },
      greetQuotes: [
        'Shhh! Specimen 51 has 6 tentacles and a terrible temper — do NOT wake it!',
        'Keep back from the emerald glass, bin driver!',
      ],
      panicQuotes: [
        "IT'S OUT!! RUN FOR YOUR LIVES!!",
        'MY LAB COAT!! MY GLASSES!!',
      ],
      koQuotes: ['Ugh... swallowed... by eldritch horror...'],
      propAngryQuotes: ['HEY!! MY CLIPBOARD!!', 'STOP SMASHING THE LAB!!'],
    });

    const mibAgent = this.registerNpc(npcGroup, {
      id: 'npc_mib_agent',
      name: 'Agent X (MIB Guard)',
      x: 3.15,
      z: 0.45,
      yaw: -0.5,
      style: {
        shirtColor: 0x111418,
        pantsColor: 0x0b0e12,
        skinColor: 0xe6ad80,
        hairColor: 0x18181b,
        hatStyle: 'none',
        sunglasses: true,
        tieColor: 0x090b0f,
      },
      greetQuotes: [
        'You are NOT authorized in Hangar 18, citizen. That is definitely just a swamp-gas weather balloon.',
        'Nothing to see here — move along before I grab the neuralyzer.',
      ],
      panicQuotes: [
        'CONTAINMENT BREACH!! MY BESPOKE BLACK SUIT!!',
        'THE NEURALYZER DOES NOT WORK ON OCTOPUS GODS!!',
      ],
      koQuotes: ['Ugh... flash me... when I wake up...'],
      propAngryQuotes: [
        'CITIZEN!! STEP AWAY FROM GOVERNMENT PROPERTY!!',
        'THAT’S COMING OUT OF THE BLACK BUDGET!!',
      ],
    });

    // =========================================================================
    // INTERACTIVE STATIONS
    // =========================================================================
    const redButtonEvents = [
      {
        popup: '🚨 SELF-DESTRUCT CANCELLED!',
        toast: '🚨 SELF-DESTRUCT SEQUENCE... CANCELLED (INSUFFICIENT BUDGET)! (+12 Menace)',
        sciQuote: 'NOOO!! YOU PRESSED THE BIG RED BUTTON!!',
        mibQuote: 'GREAT. NOW I HAVE TO FILL OUT 400 PAGES OF INTERGALACTIC PAPERWORK.',
      },
      {
        popup: '📡 ALPHA CENTAURI PINGED!',
        toast: '⚠️ ACCIDENTALLY PINGED ALPHA CENTAURI! (Read receipt received! +12 Menace)',
        sciQuote: 'YOU JUST BROADCASTED OUR LOCATION TO THE ENTIRE GALAXY!!',
        mibQuote: 'STEP AWAY FROM THE CLASSIFIED CONSOLE, BIN MAN!',
      },
      {
        popup: '☢️ GRAVITY REVERSAL ABORTED!',
        toast: '⚠️ GRAVITY REVERSAL ABORTED AT 99%! Everybody’s hair is standing up! (+12 Menace)',
        sciQuote: 'MY CLIPBOARD WAS FLOATING!! STOP PRESSING THAT!!',
        mibQuote: 'LOOK RIGHT HERE INTO THE NEURALYZER, PLEASE...',
      },
      {
        popup: '🛸 MICROWAVE TELEPORTED!',
        toast: '🛸 WARP CORE OVERLOAD! The break-room microwave just teleported to Mars! (+12 Menace)',
        sciQuote: 'MY LEFTOVER LASAGNA WAS IN THERE!!',
        mibQuote: 'THAT WAS NOT A WEATHER BALLOON BUTTON!!',
      },
    ];
    let redButtonCount = 0;

    this.stations.push(
      {
        id: 'alien_stasis_tank',
        localPos: new THREE.Vector3(tankX, 0, -1.15),
        prompt: '🐙 [E] Tap Stasis Tank Glass (DO NOT TAP!)',
        condition: () => !this.alienTankShattered,
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (this.alienTankShattered) return;
          this.alienTankShattered = true;
          tankAnim.pulseBoost = 3.2;

          // Hide glass cylinder & bubbles, show broken shard rim + emerald floor puddle!
          if (this.alienTankGlassMesh) this.alienTankGlassMesh.visible = false;
          if (this.alienTankBrokenRimGroup) this.alienTankBrokenRimGroup.visible = true;
          if (this.alienTankPuddleMesh) this.alienTankPuddleMesh.visible = true;
          for (let b = 0; b < this.alienTankBubbles.length; b++) {
            this.alienTankBubbles[b].visible = false;
          }

          // Remove front glass collider so player can walk right up to the Wheelie Bin inside!
          this.removeColliderById('alien_tank_glass');

          // Dramatic burst of flying emerald glass shards + stasis fluid splash!
          this.spawnInteriorBurst(
            new THREE.Vector3(tankX, 1.9, tankZ + 1.25),
            28,
            [0x6ee7b7, 0x34d399, 0xa7f3d0, 0x10b981],
            7.2,
            0.16,
            16.5,
            0x10b981,
            0.45
          );

          // Wake Cthulhu up -> dramatic leap onto the lab floor & RAMPAGE!
          this.cthulhuLeapTimer = 0.65;
          this.cthulhuBiteCooldown = 0.85;
          this.setCthulhuBubble("PH'NGLUI NOM NOM!! I'M FREE!!", 3.4);

          ctx.playSound('crash');
          ctx.playSound('cthulhu');
          ctx.playSound('gibberish');
          ctx.triggerCameraShake?.(0.75, 0.85);
          ctx.adjustMenace(18);
          ctx.spawnPopup('🐙 CONTAINMENT BREACH!!', new THREE.Vector3(tankX, INTERIOR_FLOOR_Y + 2.8, tankZ + 0.9), 'green');
          ctx.showToast(
            '🐙 STASIS GLASS SHATTERED! Cthulhu is rampaging — grab the Wheelie Bin inside the tank!',
            'menace'
          );

          // Panic every scientist & MIB guard immediately!
          for (let i = 0; i < this.npcs.length; i++) {
            const npc = this.npcs[i];
            if (npc.state === 'ko') continue;
            npc.state = 'panicking';
            npc.panicTimer = 8.0;
          }
          if (scientist1.state !== 'ko') {
            this.setNpcBubble(scientist1, "IT'S OUT!! RUN FOR YOUR LIVES!!", 'panic', 3.6);
          }
          if (scientist2.state !== 'ko') {
            this.setNpcBubble(scientist2, 'MY LAB COAT!!', 'panic', 3.6);
          }
          if (mibAgent.state !== 'ko') {
            this.setNpcBubble(mibAgent, 'CODE OMEGA!! THAT IS NOT A WEATHER BALLOON!!', 'police', 3.6);
          }
        },
      },
      {
        id: 'alien_red_button',
        localPos: new THREE.Vector3(conX + 0.45, 0, -2.25),
        prompt: '🔴 [E] Press BIG RED BUTTON (DO NOT PRESS!)',
        cooldown: 1.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          consoleAnim.pulseBoost = 3.0;
          this.alienKlaxonTimer = 6.5;

          // Zap bright sparks off the telemetry console!
          this.spawnInteriorBurst(
            new THREE.Vector3(conX, 1.38, conZ + 0.35),
            20,
            [0xfde047, 0x38bdf8, 0xf97316, 0xffffff],
            6.2,
            0.09,
            18.0,
            0xfacc15,
            0.85
          );

          // Vibrate the stasis tank furiously if Cthulhu is still inside!
          if (!this.alienTankShattered) {
            tankAnim.pulseBoost = 3.0;
            this.alienTankVibrateTimer = 2.4;
            this.setCthulhuBubble('*ANGRY TENTACLE THUMPING ON GLASS*', 2.6);
          }

          const ev = redButtonEvents[redButtonCount % redButtonEvents.length];
          redButtonCount++;
          ctx.playSound('arcade');
          ctx.playSound('bell');
          ctx.playSound('crash');
          ctx.triggerCameraShake?.(0.55, 0.72);
          ctx.adjustMenace(12);
          ctx.spawnPopup(ev.popup, new THREE.Vector3(conX, INTERIOR_FLOOR_Y + 2.15, conZ + 0.45), 'red');
          ctx.showToast(ev.toast, 'menace');

          for (let i = 0; i < this.npcs.length; i++) {
            const npc = this.npcs[i];
            if (npc.state === 'ko') continue;
            npc.state = 'panicking';
            npc.panicTimer = Math.max(npc.panicTimer, 5.5);
          }
          if (scientist1.state !== 'ko') {
            this.setNpcBubble(scientist1, ev.sciQuote, 'panic', 3.4);
          }
          if (scientist2.state !== 'ko') {
            this.setNpcBubble(scientist2, 'RED ALERT!! WHO HIT THE KLAXON?!', 'panic', 3.2);
          }
          if (mibAgent.state !== 'ko') {
            this.setNpcBubble(mibAgent, ev.mibQuote, 'police', 3.4);
          }
        },
      },
      {
        id: 'alien_energy_fridge',
        localPos: new THREE.Vector3(4.85, 0, -3.35),
        prompt: '🧪 [E] Drink Glowing Alien Energy ($12) — +45 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(12)) {
            ctx.showToast('Need $12 for Glowing Alien Energy!', 'info');
            if (scientist1.state !== 'ko') {
              this.setNpcBubble(scientist1, 'Funding is tight — $12 per radioactive energy can!', 'annoyed', 2.8);
            }
            return;
          }
          ctx.healPlayer(45);
          ctx.refillStamina(999);
          ctx.playSound('drink');
          ctx.playSound('heal');
          ctx.spawnPopup('🧪 +45 HP • FULL STAMINA', new THREE.Vector3(frX, INTERIOR_FLOOR_Y + 2.05, frZ + 0.4), 'green');
          ctx.showToast(
            '🧪 Chugged Glowing Alien Energy! Your teeth are glowing neon green! (+45 HP & Full Stamina)',
            'cash'
          );
          if (scientist1.state !== 'ko') {
            this.setNpcBubble(scientist1, 'Side effects include mild levitation and glowing molars!', 'cheer', 3.2);
          }
        },
      }
    );

    // =========================================================================
    // LIGHTWEIGHT INDIVIDUAL KNOCKABLE LAB PROPS (NEVER GROUPED TOGETHER!)
    // =========================================================================
    this.registerProp(
      dynamicGroup,
      'lab_chair_1',
      'Lab Chair',
      this.buildChairGroup(0x334155, 0x0f766e),
      4.05,
      0,
      -0.35
    );
    this.registerProp(
      dynamicGroup,
      'lab_chair_2',
      'Lab Chair',
      this.buildChairGroup(0x334155, 0x1e293b),
      3.45,
      0,
      2.45
    );
    this.registerProp(
      dynamicGroup,
      'lab_stool_1',
      'Lab Stool',
      this.buildStoolGroup(0x0f766e),
      -3.45,
      0,
      1.65
    );

    // Individual Knockable Classified Clipboard
    const clipboard = new THREE.Group();
    clipboard.add(this.makeBox(0.32, 0.04, 0.42, 0x92400e, 0, 0.02, 0));
    clipboard.add(this.makeBox(0.26, 0.02, 0.34, 0xf8fafc, 0, 0.045, 0.02));
    clipboard.add(this.makeBox(0.14, 0.04, 0.06, 0x94a3b8, 0, 0.05, -0.17, 0.4, 0.6));
    this.registerProp(dynamicGroup, 'lab_clipboard', 'Classified Clipboard', clipboard, -2.55, 0, 2.85, 0, 0.28);

    // Individual Knockable Radioactive Coffee Mug
    const mug = new THREE.Group();
    mug.add(this.makeCyl(0.08, 0.075, 0.16, 0xf8fafc, 0, 0.08, 0, 8));
    mug.add(this.makeCyl(0.065, 0.065, 0.03, 0x4ade80, 0, 0.155, 0, 8, 0.3, 0.05, 0x22c55e, 0.45));
    this.registerProp(dynamicGroup, 'lab_mug', 'Radioactive Mug', mug, 1.85, 0, 2.95, 0, 0.22);
  }
}
