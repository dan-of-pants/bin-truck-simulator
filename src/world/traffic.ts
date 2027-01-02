import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type ParkedCarSpawn,
  type RoadNode,
  type SpeechBubbleSource,
  type SuburbLayout,
  type VehicleHornStyle,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface HijackableVehicleHandle {
  id: string;
  label: string;
  isPolice: boolean;
  hornStyle: VehicleHornStyle;
  hasTurbo: boolean;
  body: CANNON.Body;
  rigRoot: THREE.Group;
  wheelMounts: Array<{ x: number; y: number; z: number; isFront: boolean }>;
  redBeaconMat?: THREE.MeshStandardMaterial;
  blueBeaconMat?: THREE.MeshStandardMaterial;
  redHaloMesh?: THREE.Mesh;
  blueHaloMesh?: THREE.Mesh;
  sirenBroken?: boolean;
  maxSpeedMs: number;
  maxHp: number;
  hp: number;
}

export interface TrafficCallbacks {
  onVehicleCrash?: (
    pos: THREE.Vector3,
    intensity: number,
    isPolice: boolean,
    causedByPlayer?: boolean
  ) => void;
  onCarHorn?: (style: VehicleHornStyle) => void;
  onDriverEject?: (
    pos: THREE.Vector3,
    driverLabel: string,
    quote: string,
    truckPos: THREE.Vector3,
    causedByPlayer?: boolean
  ) => void;
  onPoliceDispatched?: (count: number) => void;
  onPoliceSpeak?: (bubble: SpeechBubbleSource) => void;
  onOfficerDeploy?: (pos: THREE.Vector3, truckPos: THREE.Vector3, officerLabel?: string) => string | void;
  onCouncilFine?: (amount: number, reason: string) => void;
  onDriverPulledFromTruck?: (officerSpawnPos: THREE.Vector3) => void;
  onPlayerArrested?: (reason: string) => void;
  onPoliceSirenBroken?: (pos: THREE.Vector3) => void;
  onPolicePursuitEnded?: (reason: 'evaded' | 'disabled' | 'officers_binned') => void;
  onPoliceForceExhausted?: () => void;
  onSecurityFireWeapon?: (
    origin: THREE.Vector3,
    targetPos: THREE.Vector3,
    weapon: 'rifle' | 'plasma' | 'rocket'
  ) => void;
}

type CivilianCarStyle = 'sedan' | 'hatchback' | 'wagon' | 'ute' | 'van';
type ParkedCarStyle = 'sedan' | 'hatchback' | 'ute';
type TrafficAIState = 'driving' | 'wrecked';

interface CollideEventLike {
  body: CANNON.Body;
  contact?: CANNON.ContactEquation;
}

interface PendingImpact {
  otherGroup: number;
  otherBody?: CANNON.Body;
  impactSpeed: number;
}

interface WheelMount {
  x: number;
  y: number;
  z: number;
  isFront: boolean;
}

interface VehicleVisualRig {
  root: THREE.Group;
  wheelMounts: WheelMount[];
  headlightMats: THREE.MeshStandardMaterial[];
  hazardMats: THREE.MeshStandardMaterial[];
  redBeaconMat?: THREE.MeshStandardMaterial;
  blueBeaconMat?: THREE.MeshStandardMaterial;
  redHaloMesh?: THREE.Mesh;
  blueHaloMesh?: THREE.Mesh;
  turretPivot?: THREE.Group;
  isHumvee?: boolean;
  hoodLocalZ: number;
  shadowWidth: number;
  shadowLength: number;
}

interface ParkedCarEntity {
  id: string;
  style: ParkedCarStyle;
  body: CANNON.Body;
  rig: VehicleVisualRig;
  grabbable: GrabbableEntity;
  hp: number;
  maxHp: number;
  pendingImpacts: PendingImpact[];
  prevVel: THREE.Vector3;
  crashCooldown: number;
  alarmTimer: number;
  alarmChirpTimer: number;
  smokeTimer: number;
  smokeSpawnAccum: number;
  wheelSpin: number;
  currentSteer: number;
}

interface TrafficCarEntity {
  id: string;
  style: CivilianCarStyle;
  body: CANNON.Body;
  rig: VehicleVisualRig;
  grabbable: GrabbableEntity;
  hp: number;
  maxHp: number;
  state: TrafficAIState;
  prevNodeId: number;
  targetNodeId: number;
  cruiseSpeed: number;
  currentSteer: number;
  wheelSpin: number;
  pendingImpacts: PendingImpact[];
  prevVel: THREE.Vector3;
  spawnGraceTimer: number;
  crashCooldown: number;
  hornCooldown: number;
  wreckTimer: number;
  respawnTimer: number;
  flippedTimer: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseSteerDir: number;
  lastPlayerContactTimer: number;
  driverEjected: boolean;
  smokeSpawnAccum: number;
  headlightFlashTimer: number;
}

interface PoliceCruiserEntity {
  id: string;
  isHumvee: boolean;
  body: CANNON.Body;
  rig: VehicleVisualRig;
  grabbable: GrabbableEntity;
  pendingImpacts: PendingImpact[];
  prevVel: THREE.Vector3;
  spawnGraceTimer: number;
  crashCooldown: number;
  damageCooldown: number;
  weaponCooldown: number;
  hp: number;
  driveHp: number;
  driveMaxHp: number;
  sirenBroken: boolean;
  disabled: boolean;
  driverless: boolean;
  neutralizedCounted: boolean;
  deployedOfficerIds: string[];
  wreckCleanupTimer: number;
  topSpeed: number;
  currentSteer: number;
  wheelSpin: number;
  stunTimer: number;
  flippedTimer: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseSteerDir: number;
  backoffTimer: number;
  disengaging: boolean;
  disengageTimer: number;
  strobePhase: number;
  speakCooldown: number;
  officerDeployCooldown: number;
  pinTimer: number;
  activeBubble: SpeechBubbleSource | null;
  smokeSpawnAccum: number;
}

interface SparkParticle {
  matIdx: number;
  instanceIdx: number;
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: number;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface SmokePuff {
  matIdx: number;
  instanceIdx: number;
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: number;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
}

type BuildingObstacle =
  | {
      kind: 'circle';
      x: number;
      z: number;
      radius: number;
    }
  | {
      kind: 'box';
      x: number;
      z: number;
      halfW: number;
      halfD: number;
      cosY: number;
      sinY: number;
      boundR: number;
    };

const POLICE_WHISKER_LEN = 14.0;
const POLICE_WHISKER_ANGLE = (35 * Math.PI) / 180;
const POLICE_WHISKER_COS = Math.cos(POLICE_WHISKER_ANGLE);
const POLICE_WHISKER_SIN = Math.sin(POLICE_WHISKER_ANGLE);
const ARREST_PIN_DURATION = 3.5;
const PULL_OUT_COOLDOWN = 6.0;
const ON_FOOT_ARREST_DURATION = 2.6;

const CAR_CENTER_Y = 0.72;
const WHEEL_RADIUS = 0.34;
const LANE_OFFSET = 2.35;
const TRAFFIC_CAR_COUNT = 10;
const SMOKE_POOL_SIZE = 28;
const SPARK_POOL_SIZE = 20;
const HORN_HEAR_RADIUS = 28.0;
const CRASH_HEAR_RADIUS = 65.0;

const VEHICLE_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.DEBRIS;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);

const TRAFFIC_CAR_SPECS: ReadonlyArray<{ style: CivilianCarStyle; color: number }> = [
  { style: 'sedan', color: 0xe63946 }, // Cherry red
  { style: 'hatchback', color: 0x3a86ff }, // Bright sky blue
  { style: 'wagon', color: 0x2a9d8f }, // Mint teal
  { style: 'ute', color: 0xfb8500 }, // Tangerine orange
  { style: 'van', color: 0xf4f1de }, // Cream delivery van
  { style: 'sedan', color: 0xffbe0b }, // Sunny yellow
  { style: 'hatchback', color: 0x9b5de5 }, // Lavender purple
  { style: 'ute', color: 0x52b788 }, // Leafy green
];

const AREA51_TRAFFIC_CAR_SPECS: ReadonlyArray<{ style: CivilianCarStyle; color: number }> = [
  { style: 'ute', color: 0x4b5b38 }, // Military olive utility jeep
  { style: 'sedan', color: 0x1a1f28 }, // Dark government sedan
  { style: 'ute', color: 0xc2a878 }, // Desert-tan base truck
  { style: 'wagon', color: 0x556340 }, // Military olive patrol jeep
  { style: 'van', color: 0xb89f72 }, // Desert-tan base supply van
  { style: 'sedan', color: 0x242a35 }, // Dark government sedan
  { style: 'ute', color: 0x465434 }, // Olive drab utility truck
  { style: 'van', color: 0x596646 }, // Military olive comms van
];

const AREA51_PARKED_COLORS: readonly number[] = [
  0x4b5b38, // Military olive
  0xc2a878, // Desert tan
  0x1b2029, // Dark government charcoal
  0x5a6844, // Drab khaki olive
  0xb59b6d, // Sand tan
  0x11151d, // Stealth gov black
];

const PARKED_STYLES: readonly ParkedCarStyle[] = ['sedan', 'hatchback', 'ute'];

const DRIVER_LABELS: readonly string[] = [
  'Angry Commuter',
  'Furious Karen',
  'Suburban Dad',
  'Late Tradie',
  'Grumpy Boomer',
  'Sunday Driver',
  'Soccer Mum',
  'Flustered Postie',
];

const AREA51_DRIVER_LABELS: readonly string[] = [
  'Base Technician',
  'Pentagon Analyst',
  'Colonel Grump',
  'Classified Courier',
  'Radar Specialist',
  'Bunker Quartermaster',
];

const DRIVER_EJECT_QUOTES: readonly string[] = [
  'MY NO-CLAIMS BONUS!',
  'WATCH THE PAINTWORK!',
  'WHO GAVE YOU A LICENCE?!',
  'I JUST WASHED THIS!',
  'MY INSURANCE PREMIUM!',
  'ARE YOU BLIND, MATE?!',
  'MY BRAND NEW BUMPER!',
  "I'M LATE FOR BINGO!",
];

const AREA51_DRIVER_EJECT_QUOTES: readonly string[] = [
  'THAT WAS GOVERNMENT ISSUE!!',
  'I HAVE LEVEL-9 CLEARANCE!',
  'CALLING THE PENTAGON!',
  'WHO LET A BIN TRUCK ON THE TARMAC?!',
  'MY CLASSIFIED TRANSMISSION!!',
];

const POLICE_PURSUIT_QUOTES: readonly string[] = [
  'PULL OVER, BIN BANDIT!',
  'DROP THE GARDEN GNOME!',
  'COUNCIL ENFORCEMENT! HALT!',
  'STEP AWAY FROM THE CLAW!',
  'RETURN THAT WHEELIE BIN!',
  'CEASE ALL BIN MISCHIEF!',
  'HAND OVER THE HYDRAULICS!',
  'YOU ARE ON COUNCIL WATCHLIST!',
];

const AREA51_POLICE_PURSUIT_QUOTES: readonly string[] = [
  'AGENT K TO BASE: ROGUE BIN TRUCK IN SECTOR 51!',
  'NOTHING TO SEE HERE — PULL OVER!',
  'PREPARE FOR NEURALYZATION!',
  'YOU NEVER SAW THAT FLYING SAUCER!',
  'CLASSIFIED SECTOR! HALT THAT COMPACTOR!',
  'SWAMP GAS REFLECTING OFF A BIN TRUCK — PULL OVER!',
];

function flatMat(
  color: number,
  roughness = 0.65,
  metalness = 0.12,
  extra?: Partial<THREE.MeshStandardMaterialParameters>
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
    ...extra,
  });
}

// Shared static vehicle materials harmonized to one bucket (r=0.50, m=0.25) so ALL static
// body/cabin/window/bumper/trim/bullbar parts merge into 1 single shadow-casting mesh per vehicle!
const SHARED_BUMPER_MAT = flatMat(0x2d323a, 0.58, 0.18);
const SHARED_DARK_TRIM_MAT = flatMat(0x22262e, 0.6, 0.2);
const SHARED_BULLBAR_MAT = flatMat(0x1b1f26, 0.55, 0.25);
const SHARED_CIV_GLASS_MAT = flatMat(0x8ecae6, 0.4, 0.24);
const SHARED_POLICE_GLASS_MAT = flatMat(0x26384d, 0.4, 0.24);
const SHARED_MIB_BLACK_MAT = flatMat(0x0b0d12, 0.22, 0.48);
const SHARED_MIB_GLASS_MAT = flatMat(0x06080d, 0.14, 0.62);
const SHARED_MIB_CHROME_MAT = flatMat(0xcfd8e3, 0.18, 0.88);
const SHARED_HUMVEE_OLIVE_MAT = flatMat(0x323f2a, 0.62, 0.18);
const SHARED_HUMVEE_ARMOR_MAT = flatMat(0x161a20, 0.52, 0.32);
const SHARED_TURRET_PLASMA_MAT = flatMat(0x00f5ff, 0.16, 0.2, {
  emissive: 0x00e5ff,
  emissiveIntensity: 1.85,
});
const SHARED_ROCKET_TIP_MAT = flatMat(0xef4444, 0.35, 0.2, {
  emissive: 0xdc2626,
  emissiveIntensity: 0.45,
});
const SHARED_AREA51_STRIPE_MAT = flatMat(0x364128, 0.62, 0.14);
const SHARED_POLICE_WHITE_MAT = flatMat(0xf4f7fb, 0.42, 0.18);
const SHARED_CHECK_BLUE_MAT = flatMat(0x1d4ed8, 0.42, 0.18);
const SHARED_VAN_STRIPE_MAT = flatMat(0xe76f51, 0.42, 0.18);
const SHARED_TAIL_MAT = flatMat(0xe63946, 0.3, 0.1, {
  emissive: 0xc1121f,
  emissiveIntensity: 0.25,
});
const SHARED_PARKED_HEADLIGHT_MAT = flatMat(0xfff5c2, 0.2, 0.1, {
  emissive: 0xffe082,
  emissiveIntensity: 0.28,
});
const SHARED_POLICE_HEADLIGHT_MAT = flatMat(0xfff5c2, 0.2, 0.1, {
  emissive: 0xffe082,
  emissiveIntensity: 0.55,
});
const SHARED_CENTER_BEACON_MAT = flatMat(0xf8fafc, 0.25, 0.1, {
  emissive: 0xffffff,
  emissiveIntensity: 0.45,
});
const SHARED_SIREN_HALO_GEO = new THREE.SphereGeometry(0.38, 10, 8);
const SHARED_RED_HALO_MAT = new THREE.MeshBasicMaterial({
  color: 0xff2233,
  transparent: true,
  opacity: 0.48,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const SHARED_BLUE_HALO_MAT = new THREE.MeshBasicMaterial({
  color: 0x2277ff,
  transparent: true,
  opacity: 0.48,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

function getVehicleMaxHp(style: CivilianCarStyle | 'police'): number {
  switch (style) {
    case 'police':
      return 82;
    case 'ute':
    case 'van':
      return 68;
    case 'hatchback':
    case 'sedan':
    case 'wagon':
    default:
      return 55;
  }
}

function getHornStyleForVehicle(style: CivilianCarStyle | 'police'): VehicleHornStyle {
  switch (style) {
    case 'hatchback':
      return 'compact';
    case 'ute':
      return 'ute';
    case 'van':
      return 'van';
    case 'police':
      return 'police';
    case 'sedan':
    case 'wagon':
    default:
      return 'sedan';
  }
}

function createMergedWheelAsset(): {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
} {
  const tmpGroup = new THREE.Group();
  const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.24, 10);
  tireGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.26, 6);
  hubGeo.rotateZ(Math.PI / 2);

  // Align roughness/metalness to one bucket so tire + hub merge into 1 single vertex-colored mesh
  const tireMat = flatMat(0x1f2228, 0.72, 0.08);
  const hubMat = flatMat(0xdce1e5, 0.65, 0.12);
  tmpGroup.add(new THREE.Mesh(tireGeo, tireMat), new THREE.Mesh(hubGeo, hubMat));
  mergeStaticChildren(tmpGroup, { castShadow: false, receiveShadow: false });

  const merged = tmpGroup.children[0] as THREE.Mesh;
  return {
    geometry: merged.geometry,
    material: merged.material as THREE.Material,
  };
}

let cachedWheelAsset: { geometry: THREE.BufferGeometry; material: THREE.Material } | null = null;
function getSharedWheelAsset(): { geometry: THREE.BufferGeometry; material: THREE.Material } {
  if (!cachedWheelAsset) {
    cachedWheelAsset = createMergedWheelAsset();
  }
  return cachedWheelAsset;
}

let cachedVehicleShadowTex: THREE.CanvasTexture | null = null;
function getVehicleContactShadowTexture(): THREE.CanvasTexture | null {
  if (cachedVehicleShadowTex) return cachedVehicleShadowTex;
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.12, half, half, half);
    grad.addColorStop(0.0, 'rgba(6, 10, 18, 0.96)');
    grad.addColorStop(0.46, 'rgba(8, 12, 22, 0.72)');
    grad.addColorStop(0.8, 'rgba(10, 14, 24, 0.22)');
    grad.addColorStop(1.0, 'rgba(10, 14, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  cachedVehicleShadowTex = tex;
  return tex;
}

function mergeBoxSpecs(
  specs: ReadonlyArray<{ w: number; h: number; d: number; x: number; y: number; z: number }>
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const box = new THREE.BoxGeometry(s.w, s.h, s.d);
    const nonIdx = box.toNonIndexed();
    box.dispose();
    const pos = nonIdx.getAttribute('position');
    const norm = nonIdx.getAttribute('normal');
    for (let v = 0; v < pos.count; v++) {
      positions.push(pos.getX(v) + s.x, pos.getY(v) + s.y, pos.getZ(v) + s.z);
      normals.push(norm.getX(v), norm.getY(v), norm.getZ(v));
    }
    nonIdx.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  return geo;
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function getVehicleDimensions(style: CivilianCarStyle | 'police'): {
  width: number;
  length: number;
  cabinLength: number;
  cabinHeight: number;
  cabinOffsetZ: number;
  wheelBaseHalf: number;
} {
  switch (style) {
    case 'hatchback':
      return {
        width: 1.82,
        length: 3.55,
        cabinLength: 2.05,
        cabinHeight: 0.64,
        cabinOffsetZ: 0.34,
        wheelBaseHalf: 1.08,
      };
    case 'wagon':
      return {
        width: 1.88,
        length: 4.35,
        cabinLength: 2.65,
        cabinHeight: 0.66,
        cabinOffsetZ: 0.42,
        wheelBaseHalf: 1.32,
      };
    case 'ute':
      return {
        width: 1.92,
        length: 4.35,
        cabinLength: 1.45,
        cabinHeight: 0.68,
        cabinOffsetZ: -0.42,
        wheelBaseHalf: 1.34,
      };
    case 'van':
      return {
        width: 1.98,
        length: 4.45,
        cabinLength: 3.55,
        cabinHeight: 1.04,
        cabinOffsetZ: 0.24,
        wheelBaseHalf: 1.35,
      };
    case 'police':
      return {
        width: 1.92,
        length: 4.3,
        cabinLength: 2.15,
        cabinHeight: 0.64,
        cabinOffsetZ: 0.14,
        wheelBaseHalf: 1.3,
      };
    case 'sedan':
    default:
      return {
        width: 1.86,
        length: 4.1,
        cabinLength: 2.08,
        cabinHeight: 0.62,
        cabinOffsetZ: 0.14,
        wheelBaseHalf: 1.24,
      };
  }
}

/**
 * Builds a low-poly flat-shaded car mesh facing local -Z (matching truck coordinate convention).
 * Child meshes are shifted by -CAR_CENTER_Y so the visual root matches the CANNON.Body center 1:1.
 */
function createVehicleVisual(
  style: CivilianCarStyle | 'police',
  color: number,
  dynamicHeadlights = false,
  isArea51 = false,
  isArmoredHumvee = false
): VehicleVisualRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = -CAR_CENTER_Y;
  root.add(bodyGroup);

  const baseDims = getVehicleDimensions(style);
  const isPolice = style === 'police';
  const isHumvee = isPolice && isArea51 && isArmoredHumvee;
  const isMibInterceptor = isPolice && isArea51 && !isHumvee;
  const isDarkGovSedan = isArea51 && !isPolice && style === 'sedan';

  const dims = isHumvee
    ? {
        width: 2.16,
        length: 4.55,
        cabinLength: 2.7,
        cabinHeight: 0.78,
        cabinOffsetZ: 0.28,
        wheelBaseHalf: 1.42,
      }
    : baseDims;
  const halfW = dims.width * 0.5;
  const halfL = dims.length * 0.5;

  const bodyMat = isHumvee
    ? SHARED_HUMVEE_OLIVE_MAT
    : isMibInterceptor
      ? SHARED_MIB_BLACK_MAT
      : flatMat(isPolice ? 0x13203d : color, 0.42, 0.18);
  const policeWhiteMat = isHumvee
    ? SHARED_HUMVEE_ARMOR_MAT
    : isMibInterceptor
      ? SHARED_MIB_BLACK_MAT
      : isPolice
        ? SHARED_POLICE_WHITE_MAT
        : bodyMat;
  const glassMat = isMibInterceptor || isDarkGovSedan || isHumvee
    ? SHARED_MIB_GLASS_MAT
    : isPolice
      ? SHARED_POLICE_GLASS_MAT
      : SHARED_CIV_GLASS_MAT;
  const bumperMat = SHARED_BUMPER_MAT;
  const darkTrimMat = SHARED_DARK_TRIM_MAT;

  const headlightMat = dynamicHeadlights
    ? flatMat(0xfff5c2, 0.2, 0.1, {
        emissive: 0xffe082,
        emissiveIntensity: 0.28,
      })
    : isPolice
      ? SHARED_POLICE_HEADLIGHT_MAT
      : SHARED_PARKED_HEADLIGHT_MAT;
  const hazardMat = flatMat(0xff9f1c, 0.35, 0.1, {
    emissive: 0xff9f1c,
    emissiveIntensity: 0.0,
  });

  // Track animated/emissive objects that must be skipped during static body merge
  const dynamicSet = new Set<THREE.Object3D>();

  // Lower chassis hull
  const lowerH = style === 'van' ? 0.72 : 0.64;
  const lower = new THREE.Mesh(
    new THREE.BoxGeometry(dims.width, lowerH, dims.length),
    bodyMat
  );
  lower.position.y = 0.3 + lowerH * 0.5;
  lower.castShadow = true;
  lower.receiveShadow = true;
  bodyGroup.add(lower);

  // Police white side doors + battenburg checker stripe (skipped for stealth MIB black interceptors & armored Humvees!)
  if (isPolice && !isMibInterceptor && !isHumvee) {
    const whiteMid = new THREE.Mesh(
      new THREE.BoxGeometry(dims.width + 0.03, lowerH * 0.92, dims.cabinLength * 0.96),
      policeWhiteMat
    );
    whiteMid.position.set(0, 0.3 + lowerH * 0.5, dims.cabinOffsetZ);
    whiteMid.castShadow = true;
    bodyGroup.add(whiteMid);

    // Blue & white checker stripe along both sides
    const checkCount = 10;
    const segLen = (dims.length - 0.55) / checkCount;
    for (let i = 0; i < checkCount; i++) {
      const zPos = -halfL + 0.3 + (i + 0.5) * segLen;
      const mat = i % 2 === 0 ? SHARED_CHECK_BLUE_MAT : policeWhiteMat;
      for (const sx of [-1, 1]) {
        const tile = new THREE.Mesh(
          new THREE.BoxGeometry(0.05, 0.17, segLen * 0.94),
          mat
        );
        tile.position.set(sx * (halfW + 0.025), 0.64, zPos);
        bodyGroup.add(tile);
      }
    }
  } else if (isHumvee) {
    // Matte-black tactical side armor plates, heavy hood louver & rear equipment rack!
    for (const sx of [-1, 1]) {
      const sideArmor = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.36, dims.length - 0.65),
        SHARED_HUMVEE_ARMOR_MAT
      );
      sideArmor.position.set(sx * (halfW + 0.02), 0.66, 0.06);
      bodyGroup.add(sideArmor);
    }
    const hoodArmor = new THREE.Mesh(
      new THREE.BoxGeometry(dims.width - 0.36, 0.12, 1.15),
      SHARED_HUMVEE_ARMOR_MAT
    );
    hoodArmor.position.set(0, 0.99, -halfL + 0.72);
    bodyGroup.add(hoodArmor);
    const rearSpare = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.36, 0.24, 10),
      SHARED_HUMVEE_ARMOR_MAT
    );
    rearSpare.rotation.x = Math.PI * 0.5;
    rearSpare.position.set(0, 0.88, halfL + 0.1);
    bodyGroup.add(rearSpare);
  } else if (isMibInterceptor) {
    // Sleek subtle chrome side beltline trim for MIB Black Interceptor SUV/Sedan
    for (const sx of [-1, 1]) {
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, 0.06, dims.length - 0.45),
        SHARED_MIB_CHROME_MAT
      );
      trim.position.set(sx * (halfW + 0.015), 0.64, 0);
      bodyGroup.add(trim);
    }
  }

  // Delivery van accent stripe (military drab band in Area 51)
  if (style === 'van') {
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(dims.width + 0.04, 0.24, dims.length - 0.35),
      isArea51 ? SHARED_AREA51_STRIPE_MAT : SHARED_VAN_STRIPE_MAT
    );
    stripe.position.set(0, 0.88, 0.1);
    bodyGroup.add(stripe);
  }

  // Upper cabin
  const cabinW = style === 'van' ? dims.width - 0.08 : dims.width - 0.22;
  const cabinY = 0.3 + lowerH + dims.cabinHeight * 0.5 - 0.03;
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(cabinW, dims.cabinHeight, dims.cabinLength),
    isPolice ? policeWhiteMat : bodyMat
  );
  cabin.position.set(0, cabinY, dims.cabinOffsetZ);
  cabin.castShadow = true;
  cabin.receiveShadow = true;
  bodyGroup.add(cabin);

  // Windows band
  if (style === 'van') {
    // Front windshield & side cab windows only on van
    const frontGlass = new THREE.Mesh(
      new THREE.BoxGeometry(cabinW + 0.04, 0.52, 0.92),
      glassMat
    );
    frontGlass.position.set(0, cabinY + 0.08, -halfL + 0.82);
    bodyGroup.add(frontGlass);
  } else {
    const winBand = new THREE.Mesh(
      new THREE.BoxGeometry(cabinW + 0.04, dims.cabinHeight * 0.68, dims.cabinLength - 0.24),
      glassMat
    );
    winBand.position.set(0, cabinY + 0.01, dims.cabinOffsetZ);
    bodyGroup.add(winBand);

    // Front & rear sloped glass inset look
    const frontRearGlass = new THREE.Mesh(
      new THREE.BoxGeometry(cabinW - 0.18, dims.cabinHeight * 0.66, dims.cabinLength + 0.04),
      glassMat
    );
    frontRearGlass.position.set(0, cabinY + 0.01, dims.cabinOffsetZ);
    bodyGroup.add(frontRearGlass);
  }

  // Style-specific details
  if (style === 'ute') {
    // Dark bed liner recessed look in rear tray
    const bedLiner = new THREE.Mesh(
      new THREE.BoxGeometry(dims.width - 0.26, 0.14, 1.65),
      darkTrimMat
    );
    bedLiner.position.set(0, 0.95, 1.15);
    bodyGroup.add(bedLiner);

    // Rollbar hoop behind cab
    const hoopTop = new THREE.Mesh(
      new THREE.BoxGeometry(dims.width - 0.3, 0.1, 0.1),
      darkTrimMat
    );
    hoopTop.position.set(0, 1.54, 0.36);
    bodyGroup.add(hoopTop);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.58, 0.1),
        darkTrimMat
      );
      post.position.set(sx * (halfW - 0.2), 1.25, 0.36);
      bodyGroup.add(post);
    }
  } else if (style === 'wagon') {
    // Cute roof rack bars
    for (const sx of [-0.58, 0.58]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.08, dims.cabinLength - 0.4),
        darkTrimMat
      );
      rail.position.set(sx, cabinY + dims.cabinHeight * 0.5 + 0.06, dims.cabinOffsetZ);
      bodyGroup.add(rail);
    }
  }

  // Front & rear bumpers (Front is -Z, Rear is +Z)
  const frontBumper = new THREE.Mesh(
    new THREE.BoxGeometry(dims.width + 0.06, 0.22, 0.18),
    bumperMat
  );
  frontBumper.position.set(0, 0.38, -halfL - 0.04);
  bodyGroup.add(frontBumper);

  const rearBumper = new THREE.Mesh(
    new THREE.BoxGeometry(dims.width + 0.06, 0.22, 0.18),
    bumperMat
  );
  rearBumper.position.set(0, 0.38, halfL + 0.04);
  bodyGroup.add(rearBumper);

  // Grille on front (-Z) — subtle chrome grille for MIB Black Interceptors!
  const grille = new THREE.Mesh(
    new THREE.BoxGeometry(isMibInterceptor ? 0.88 : 0.76, 0.24, 0.07),
    isMibInterceptor ? SHARED_MIB_CHROME_MAT : darkTrimMat
  );
  grille.position.set(0, 0.62, -halfL - 0.01);
  bodyGroup.add(grille);

  // Combined Headlights (-Z), Taillights (+Z), and corner hazard indicators (3 meshes instead of 8!)
  const lightX = halfW - 0.3;
  const headlightsMesh = new THREE.Mesh(
    mergeBoxSpecs([
      { w: 0.32, h: 0.18, d: 0.08, x: -lightX, y: 0.68, z: -halfL - 0.01 },
      { w: 0.32, h: 0.18, d: 0.08, x: lightX, y: 0.68, z: -halfL - 0.01 },
    ]),
    headlightMat
  );
  headlightsMesh.castShadow = false;
  headlightsMesh.receiveShadow = false;
  bodyGroup.add(headlightsMesh);
  dynamicSet.add(headlightsMesh);

  const taillightsMesh = new THREE.Mesh(
    mergeBoxSpecs([
      { w: 0.34, h: 0.18, d: 0.08, x: -lightX, y: 0.68, z: halfL + 0.01 },
      { w: 0.34, h: 0.18, d: 0.08, x: lightX, y: 0.68, z: halfL + 0.01 },
    ]),
    SHARED_TAIL_MAT
  );
  taillightsMesh.castShadow = false;
  taillightsMesh.receiveShadow = false;
  bodyGroup.add(taillightsMesh);
  dynamicSet.add(taillightsMesh);

  const hazX = halfW - 0.12;
  const hazardsMesh = new THREE.Mesh(
    mergeBoxSpecs([
      { w: 0.14, h: 0.12, d: 0.09, x: -hazX, y: 0.56, z: -halfL - 0.01 },
      { w: 0.14, h: 0.12, d: 0.09, x: hazX, y: 0.56, z: -halfL - 0.01 },
      { w: 0.14, h: 0.12, d: 0.09, x: -hazX, y: 0.56, z: halfL + 0.01 },
      { w: 0.14, h: 0.12, d: 0.09, x: hazX, y: 0.56, z: halfL + 0.01 },
    ]),
    hazardMat
  );
  hazardsMesh.castShadow = false;
  hazardsMesh.receiveShadow = false;
  bodyGroup.add(hazardsMesh);
  dynamicSet.add(hazardsMesh);

  // Police bullbar, roof lightbar, additive glowing halos & radio whip antenna
  // (NOTE: ZERO dynamic PointLights here — scene-level pooledSirenLights illuminate cruisers without shader recompiles!)
  let redBeaconMat: THREE.MeshStandardMaterial | undefined;
  let blueBeaconMat: THREE.MeshStandardMaterial | undefined;
  let redHaloMesh: THREE.Mesh | undefined;
  let blueHaloMesh: THREE.Mesh | undefined;
  let turretPivot: THREE.Group | undefined;

  if (isPolice) {
    // Upright push bars
    for (const sx of isHumvee ? [-0.62, 0.62] : [-0.46, 0.46]) {
      const upright = new THREE.Mesh(
        new THREE.BoxGeometry(isHumvee ? 0.14 : 0.11, isHumvee ? 0.72 : 0.62, 0.16),
        SHARED_BULLBAR_MAT
      );
      upright.position.set(sx, 0.64, -halfL - 0.18);
      upright.castShadow = true;
      bodyGroup.add(upright);
    }
    // Crossbars
    for (const cy of [0.46, 0.78]) {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(isHumvee ? 1.54 : 1.18, 0.1, 0.11),
        SHARED_BULLBAR_MAT
      );
      bar.position.set(0, cy, -halfL - 0.22);
      bodyGroup.add(bar);
    }

    // Roof lightbar (slim strobe bar on MIB Interceptors & Armored Humvees!)
    const roofTopY = cabinY + dims.cabinHeight * 0.5;
    const barZ = isHumvee
      ? dims.cabinOffsetZ - 0.95
      : isMibInterceptor
        ? dims.cabinOffsetZ - 0.42
        : dims.cabinOffsetZ - 0.1;
    const barH = isMibInterceptor || isHumvee ? 0.05 : 0.08;
    const barBase = new THREE.Mesh(
      new THREE.BoxGeometry(
        isHumvee ? 1.32 : isMibInterceptor ? 1.04 : 1.22,
        barH,
        isMibInterceptor || isHumvee ? 0.16 : 0.28
      ),
      darkTrimMat
    );
    barBase.position.set(0, roofTopY + barH * 0.5, barZ);
    bodyGroup.add(barBase);

    redBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xff263b,
      emissive: 0xff1122,
      emissiveIntensity: 2.4,
      roughness: 0.2,
      metalness: 0.1,
      flatShading: true,
    });
    blueBeaconMat = new THREE.MeshStandardMaterial({
      color: 0x2575ff,
      emissive: 0x1155ff,
      emissiveIntensity: 2.4,
      roughness: 0.2,
      metalness: 0.1,
      flatShading: true,
    });

    const beaconH = isMibInterceptor || isHumvee ? 0.09 : 0.18;
    const beaconD = isMibInterceptor || isHumvee ? 0.14 : 0.24;
    const beaconW = isMibInterceptor || isHumvee ? 0.36 : 0.44;
    const beaconY = roofTopY + barH + beaconH * 0.5;

    const redBeacon = new THREE.Mesh(new THREE.BoxGeometry(beaconW, beaconH, beaconD), redBeaconMat);
    redBeacon.position.set(isMibInterceptor || isHumvee ? -0.32 : -0.36, beaconY, barZ);
    redBeacon.castShadow = false;
    bodyGroup.add(redBeacon);
    dynamicSet.add(redBeacon);

    if (!isMibInterceptor && !isHumvee) {
      const centerBeacon = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.16, 0.22),
        SHARED_CENTER_BEACON_MAT
      );
      centerBeacon.position.set(0, roofTopY + 0.16, barZ);
      centerBeacon.castShadow = false;
      bodyGroup.add(centerBeacon);
      dynamicSet.add(centerBeacon);
    }

    const blueBeacon = new THREE.Mesh(new THREE.BoxGeometry(beaconW, beaconH, beaconD), blueBeaconMat);
    blueBeacon.position.set(isMibInterceptor || isHumvee ? 0.32 : 0.36, beaconY, barZ);
    blueBeacon.castShadow = false;
    bodyGroup.add(blueBeacon);
    dynamicSet.add(blueBeacon);

    // Lightweight additive glowing lightbar halo spheres (vivid glow with zero extra scene lights!)
    redHaloMesh = new THREE.Mesh(SHARED_SIREN_HALO_GEO, SHARED_RED_HALO_MAT);
    redHaloMesh.position.set(isMibInterceptor || isHumvee ? -0.32 : -0.36, beaconY + 0.02, barZ);
    redHaloMesh.castShadow = false;
    redHaloMesh.receiveShadow = false;
    redHaloMesh.visible = false;
    bodyGroup.add(redHaloMesh);
    dynamicSet.add(redHaloMesh);

    blueHaloMesh = new THREE.Mesh(SHARED_SIREN_HALO_GEO, SHARED_BLUE_HALO_MAT);
    blueHaloMesh.position.set(isMibInterceptor || isHumvee ? 0.32 : 0.36, beaconY + 0.02, barZ);
    blueHaloMesh.castShadow = false;
    blueHaloMesh.receiveShadow = false;
    blueHaloMesh.visible = false;
    bodyGroup.add(blueHaloMesh);
    dynamicSet.add(blueHaloMesh);

    // Roof-mounted Plasma/Ordnance Turret on Armored Humvees & sleek plasma pod on Area 51 MIB Interceptors!
    if (isHumvee) {
      turretPivot = new THREE.Group();
      turretPivot.position.set(0, roofTopY + 0.06, dims.cabinOffsetZ + 0.25);

      const turretRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.52, 0.14, 10),
        SHARED_HUMVEE_ARMOR_MAT
      );
      turretRing.position.y = 0.07;
      const turretHousing = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.32, 0.64),
        SHARED_HUMVEE_OLIVE_MAT
      );
      turretHousing.position.y = 0.28;
      // Twin glowing cyan plasma barrels facing -Z (forward)!
      for (const bx of [-0.12, 0.12]) {
        const barrel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.045, 0.055, 0.88, 7),
          SHARED_HUMVEE_ARMOR_MAT
        );
        barrel.rotation.x = Math.PI * 0.5;
        barrel.position.set(bx, 0.3, -0.58);
        const plasmaTip = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, 0.22, 7),
          SHARED_TURRET_PLASMA_MAT
        );
        plasmaTip.rotation.x = Math.PI * 0.5;
        plasmaTip.position.set(bx, 0.3, -0.96);
        turretPivot.add(barrel, plasmaTip);
      }
      // Side mini-rocket ordnance launcher pod (right side +X) with glowing red rocket tips!
      const rocketPod = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.26, 0.48),
        SHARED_HUMVEE_ARMOR_MAT
      );
      rocketPod.position.set(0.4, 0.32, -0.05);
      turretPivot.add(turretRing, turretHousing, rocketPod);
      for (const [rx, ry] of [
        [0.34, 0.37],
        [0.46, 0.37],
        [0.4, 0.26],
      ]) {
        const warhead = new THREE.Mesh(
          new THREE.ConeGeometry(0.045, 0.14, 6),
          SHARED_ROCKET_TIP_MAT
        );
        warhead.rotation.x = -Math.PI * 0.5;
        warhead.position.set(rx, ry, -0.34);
        turretPivot.add(warhead);
      }

      bodyGroup.add(turretPivot);
      dynamicSet.add(turretPivot);
    } else if (isMibInterceptor) {
      // Sleek retractable roof plasma emitter pod + roof comms aerial for MIB Interceptors!
      turretPivot = new THREE.Group();
      turretPivot.position.set(0, roofTopY + 0.04, dims.cabinOffsetZ + 0.32);
      const podBase = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.28, 0.1, 8),
        darkTrimMat
      );
      podBase.position.y = 0.05;
      const podGun = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.16, 0.44),
        SHARED_MIB_BLACK_MAT
      );
      podGun.position.set(0, 0.16, -0.08);
      const plasmaCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.042, 0.42, 7),
        SHARED_TURRET_PLASMA_MAT
      );
      plasmaCore.rotation.x = Math.PI * 0.5;
      plasmaCore.position.set(0, 0.16, -0.38);
      turretPivot.add(podBase, podGun, plasmaCore);
      bodyGroup.add(turretPivot);
      dynamicSet.add(turretPivot);

      const roofAerial = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.022, 0.95, 5),
        SHARED_MIB_CHROME_MAT
      );
      roofAerial.position.set(halfW - 0.22, roofTopY + 0.48, dims.cabinOffsetZ + 0.72);
      bodyGroup.add(roofAerial);
    } else {
      const antenna = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.025, 0.85, 5),
        darkTrimMat
      );
      antenna.position.set(halfW - 0.2, 1.35, halfL - 0.32);
      bodyGroup.add(antenna);
    }
  }

  // Merge all static chassis/cabin/window/bumper/stripe/bullbar meshes into 1 draw call per car!
  mergeStaticChildren(bodyGroup, {
    castShadow: true,
    receiveShadow: true,
    skip: (o) => dynamicSet.has(o),
  });

  // Wheel mounts in root local space (rendered via shared InstancedMesh across all vehicles)
  const wheelY = WHEEL_RADIUS - CAR_CENTER_Y;
  const wheelMounts: WheelMount[] = [
    { x: -(halfW + 0.01), y: wheelY, z: -dims.wheelBaseHalf, isFront: true },
    { x: halfW + 0.01, y: wheelY, z: -dims.wheelBaseHalf, isFront: true },
    { x: -(halfW + 0.01), y: wheelY, z: dims.wheelBaseHalf, isFront: false },
    { x: halfW + 0.01, y: wheelY, z: dims.wheelBaseHalf, isFront: false },
  ];

  return {
    root,
    wheelMounts,
    headlightMats: dynamicHeadlights ? [headlightMat] : [],
    hazardMats: [hazardMat],
    redBeaconMat,
    blueBeaconMat,
    redHaloMesh,
    blueHaloMesh,
    turretPivot,
    isHumvee,
    hoodLocalZ: -halfL + 0.55,
    shadowWidth: dims.width * 1.28,
    shadowLength: dims.length * 1.15,
  };
}

function createVehicleBody(
  style: CivilianCarStyle | 'police',
  mass: number,
  material: CANNON.Material,
  linearDamping: number,
  angularDamping: number,
  allowSleep: boolean
): CANNON.Body {
  const dims = getVehicleDimensions(style);
  const body = new CANNON.Body({
    mass,
    material,
    linearDamping,
    angularDamping,
    allowSleep,
    sleepSpeedLimit: allowSleep ? 0.28 : 0.1,
    sleepTimeLimit: allowSleep ? 0.65 : 1.0,
    collisionFilterGroup: COLLISION_GROUPS.VEHICLE,
    collisionFilterMask: VEHICLE_COLLISION_MASK,
  });

  // Lower hull box (starts at y = 0.26 above ground so bumpers glide cleanly over low kerbs)
  const lowerHalfH = style === 'van' ? 0.36 : 0.32;
  body.addShape(
    new CANNON.Box(new CANNON.Vec3(dims.width * 0.5, lowerHalfH, dims.length * 0.5)),
    new CANNON.Vec3(0, 0.28 + lowerHalfH - CAR_CENTER_Y, 0)
  );

  // Upper cabin box
  const cabinHalfH = dims.cabinHeight * 0.5;
  body.addShape(
    new CANNON.Box(
      new CANNON.Vec3((dims.width - 0.18) * 0.5, cabinHalfH, dims.cabinLength * 0.5)
    ),
    new CANNON.Vec3(0, 0.28 + lowerHalfH * 2 + cabinHalfH - 0.04 - CAR_CENTER_Y, dims.cabinOffsetZ)
  );

  // 4 smooth wheel spheres touching y = 0 for stable, snag-free driving
  const wheelShape = new CANNON.Sphere(WHEEL_RADIUS);
  const wheelY = WHEEL_RADIUS - CAR_CENTER_Y;
  const wheelX = dims.width * 0.46;
  body.addShape(wheelShape, new CANNON.Vec3(-wheelX, wheelY, -dims.wheelBaseHalf));
  body.addShape(wheelShape, new CANNON.Vec3(wheelX, wheelY, -dims.wheelBaseHalf));
  body.addShape(wheelShape, new CANNON.Vec3(-wheelX, wheelY, dims.wheelBaseHalf));
  body.addShape(wheelShape, new CANNON.Vec3(wheelX, wheelY, dims.wheelBaseHalf));

  return body;
}

export class TrafficAndPoliceManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly isArea51: boolean;
  private readonly vehicleMaterial: CANNON.Material;
  private readonly callbacks: TrafficCallbacks;

  private readonly nodeMap = new Map<number, RoadNode>();
  private readonly buildingObstacles: BuildingObstacle[] = [];
  private readonly parkedCars: ParkedCarEntity[] = [];
  private readonly trafficCars: TrafficCarEntity[] = [];
  private readonly policeCars: PoliceCruiserEntity[] = [];
  private readonly pooledSirenLights: THREE.PointLight[] = [];
  private readonly policeRigPool: VehicleVisualRig[] = [];
  private readonly smokePool: SmokePuff[] = [];
  private readonly smokeInstancedMeshes: THREE.InstancedMesh[] = [];
  private readonly smokeActiveCounts: number[] = [0, 0];
  private readonly smokeDirty: boolean[] = [false, false];
  private readonly sparkPool: SparkParticle[] = [];
  private readonly sparkInstancedMeshes: THREE.InstancedMesh[] = [];
  private readonly sparkActiveCounts: number[] = [0, 0];
  private readonly sparkDirty: boolean[] = [false, false];
  private wheelInstancedMesh!: THREE.InstancedMesh;
  private maxWheelInstances = 0;
  private shadowInstancedMesh!: THREE.InstancedMesh;
  private maxShadowInstances = 0;

  private policeIdCounter = 0;
  private bubbleCounter = 0;
  private arrestCooldown = 0;
  private onFootArrestTimer = 0;
  private grabbingOfficerCount = 0;
  private globalHornCooldown = 0;
  private policeDispatchCooldown = 0;
  private evadeTimer = 0;
  private hadActivePursuit = false;
  private readonly totalCruiserBudget: number;
  private cruisersDispatchedTotal = 0;
  private cruisersNeutralized = 0;
  private policeForceExhaustedNotified = false;
  private readonly activeOfficerIds = new Set<string>();
  private playerControlledVehicleId: string | null = null;
  private playerControlledVehicleBody: CANNON.Body | null = null;
  private readonly lastTruckPos = new THREE.Vector3();

  // Scratch vectors & quaternions to avoid per-frame allocations
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpWheelLocalQuat = new THREE.Quaternion();
  private readonly tmpWheelWorldQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly oneScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpForwardXZ = new THREE.Vector3();
  private readonly tmpRightXZ = new THREE.Vector3();
  private readonly tmpTiltAxis = new THREE.Vector3();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    vehicleMaterial: CANNON.Material,
    callbacks: TrafficCallbacks = {}
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.isArea51 = layout.neighborhoodId === 'area51';
    this.vehicleMaterial = vehicleMaterial;
    this.callbacks = callbacks;
    this.totalCruiserBudget =
      this.isArea51
        ? 12
        : layout.neighborhoodId === 'alpine'
          ? 9
          : layout.neighborhoodId === 'bayside'
            ? 7
            : 4;

    for (const node of layout.roadNodes ?? []) {
      this.nodeMap.set(node.id, node);
    }

    this.initBuildingObstacles(layout);

    const parkedCount = (layout.parkedCarSpawns ?? []).length;
    this.initWheelInstancedMesh(parkedCount);
    this.initContactShadowInstancedMesh(parkedCount);
    this.initPooledSirenLights();
    this.initPoliceRigPool();
    this.initSmokePool();
    this.initSparkPool();
    this.spawnParkedCars(layout.parkedCarSpawns ?? []);
    this.spawnTrafficCars();
    this.syncAllVehicleWheels();
    this.syncAllVehicleContactShadows();
  }

  /**
   * Permanently allocates 2 scene-level PointLights ONCE at startup so changing police count
   * NEVER triggers synchronous WebGL shader recompilation mid-gameplay!
   */
  private initPooledSirenLights(): void {
    for (let i = 0; i < 2; i++) {
      const light = new THREE.PointLight(0xff2233, 0, 14, 1.6);
      light.position.set(0, -100, 0);
      this.scene.add(light);
      this.pooledSirenLights.push(light);
    }
  }

  /**
   * Pre-builds ready-to-use Police / Security Cruiser visual rigs ONCE at startup so
   * mergeStaticChildren, geometries, and materials never stall mid-frame when police dispatch!
   */
  private initPoliceRigPool(): void {
    const specs: Array<{ isHumvee: boolean }> = this.isArea51
      ? [
          { isHumvee: false },
          { isHumvee: true },
          { isHumvee: false },
          { isHumvee: true },
        ]
      : [{ isHumvee: false }, { isHumvee: false }];

    for (let i = 0; i < specs.length; i++) {
      const rig = createVehicleVisual(
        'police',
        this.isArea51 ? 0x0b0d12 : 0x13203d,
        false,
        this.isArea51,
        specs[i].isHumvee
      );
      rig.root.visible = false;
      rig.root.position.set(0, -100, 0);
      if (rig.redBeaconMat) rig.redBeaconMat.emissiveIntensity = 0.05;
      if (rig.blueBeaconMat) rig.blueBeaconMat.emissiveIntensity = 0.05;
      if (rig.redHaloMesh) rig.redHaloMesh.visible = false;
      if (rig.blueHaloMesh) rig.blueHaloMesh.visible = false;
      this.policeRigPool.push(rig);
    }
  }

  private acquirePoliceRig(isHumvee: boolean): VehicleVisualRig {
    const idx = this.policeRigPool.findIndex((r) => Boolean(r.isHumvee) === isHumvee);
    if (idx !== -1) {
      return this.policeRigPool.splice(idx, 1)[0];
    }
    return createVehicleVisual(
      'police',
      this.isArea51 ? 0x0b0d12 : 0x13203d,
      false,
      this.isArea51,
      isHumvee
    );
  }

  private isPointNearArea51Fence(x: number, z: number): boolean {
    if (!this.isArea51 || !this.layout.area51) return false;
    const fenceZ = this.layout.area51.securityFenceZ;
    if (Math.abs(z - fenceZ) >= 7.5) return false;
    // Avoid spawning right inside the fence line or directly inside the checkpoint boom gate
    const checkpointX = this.layout.area51.checkpointPos?.x ?? 0;
    return Math.abs(x - checkpointX) < 12 ? Math.abs(z - fenceZ) < 6.0 : true;
  }

  private isEdgeBlockedByArea51Fence(from: RoadNode, to: RoadNode): boolean {
    if (!this.isArea51 || !this.layout.area51) return false;
    const fenceZ = this.layout.area51.securityFenceZ;
    const checkpointX = this.layout.area51.checkpointPos?.x ?? 0;
    const minZ = Math.min(from.z, to.z);
    const maxZ = Math.max(from.z, to.z);
    if (minZ <= fenceZ + 3.0 && maxZ >= fenceZ - 3.0) {
      const midX = (from.x + to.x) * 0.5;
      // Only the checkpoint avenue crosses the perimeter fence cleanly!
      if (Math.abs(midX - checkpointX) > 10.0) return true;
      if (Math.abs(from.z - fenceZ) < 6.0 && Math.abs(to.z - fenceZ) < 6.0) return true;
    }
    return false;
  }

  private resetPooledPoliceRig(rig: VehicleVisualRig): void {
    rig.root.position.set(0, -100, 0);
    rig.root.quaternion.identity();
    rig.root.scale.set(1, 1, 1);
    rig.root.visible = false;
    rig.root.userData.blackHoleAbsorbed = false;
    rig.root.userData.blackHolePulled = false;
    if (rig.redBeaconMat) rig.redBeaconMat.emissiveIntensity = 0.05;
    if (rig.blueBeaconMat) rig.blueBeaconMat.emissiveIntensity = 0.05;
    if (rig.redHaloMesh) {
      rig.redHaloMesh.visible = false;
      rig.redHaloMesh.scale.setScalar(1);
    }
    if (rig.blueHaloMesh) {
      rig.blueHaloMesh.visible = false;
      rig.blueHaloMesh.scale.setScalar(1);
    }
    if (rig.turretPivot) {
      rig.turretPivot.rotation.set(0, 0, 0);
    }
    for (const m of rig.hazardMats) {
      m.emissiveIntensity = 0;
    }
  }

  private initBuildingObstacles(layout: SuburbLayout): void {
    // 1. Pre-extract oriented footprints for every residential house (with 1.6m cruiser clearance)
    for (const house of layout.houses ?? []) {
      const halfW = (house.width ?? 10.0) * 0.5 + 1.6;
      const halfD = (house.depth ?? 8.4) * 0.5 + 1.6;
      const yaw = house.yaw ?? 0;
      this.buildingObstacles.push({
        kind: 'box',
        x: house.housePos.x,
        z: house.housePos.z,
        halfW,
        halfD,
        cosY: Math.cos(yaw),
        sinY: Math.sin(yaw),
        boundR: Math.hypot(halfW, halfD),
      });
    }

    // 2. Major civic & commercial building obstacles (School, Hospital, Corner Shops)
    if (layout.hasSchool) {
      this.buildingObstacles.push({ kind: 'circle', x: -38, z: -118, radius: 24 });
    }
    if (layout.hasHospital) {
      this.buildingObstacles.push({ kind: 'circle', x: 38, z: -124, radius: 26 });
    }
    if (!this.isArea51) {
      this.buildingObstacles.push({ kind: 'circle', x: -38, z: 18, radius: 18 });
    }
  }

  /**
   * Lightweight 2D raycast against static building obstacles (houses, school, hospital, shops).
   * Returns hit distance in [0, maxLen] or Infinity if clear.
   */
  private castBuildingWhisker(
    ox: number,
    oz: number,
    dx: number,
    dz: number,
    maxLen: number
  ): number {
    let bestT = Infinity;

    for (let i = 0; i < this.buildingObstacles.length; i++) {
      const obs = this.buildingObstacles[i];
      const rx = ox - obs.x;
      const rz = oz - obs.z;
      const reach = maxLen + (obs.kind === 'circle' ? obs.radius : obs.boundR);
      if (rx * rx + rz * rz > reach * reach) continue;

      if (obs.kind === 'circle') {
        const c = rx * rx + rz * rz - obs.radius * obs.radius;
        if (c <= 0) return 0;
        const b = rx * dx + rz * dz;
        if (b >= 0) continue;
        const disc = b * b - c;
        if (disc < 0) continue;
        const t = -b - Math.sqrt(disc);
        if (t >= 0 && t <= maxLen && t < bestT) {
          bestT = t;
        }
      } else {
        // Transform ray into house OBB local 2D space (inverse Y rotation by -yaw)
        const lox = rx * obs.cosY - rz * obs.sinY;
        const loz = rx * obs.sinY + rz * obs.cosY;
        const ldx = dx * obs.cosY - dz * obs.sinY;
        const ldz = dx * obs.sinY + dz * obs.cosY;

        let tMin = 0;
        let tMax = maxLen;

        if (Math.abs(ldx) < 1e-6) {
          if (lox < -obs.halfW || lox > obs.halfW) continue;
        } else {
          const inv = 1 / ldx;
          let t1 = (-obs.halfW - lox) * inv;
          let t2 = (obs.halfW - lox) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tMin) tMin = t1;
          if (t2 < tMax) tMax = t2;
          if (tMin > tMax) continue;
        }

        if (Math.abs(ldz) < 1e-6) {
          if (loz < -obs.halfD || loz > obs.halfD) continue;
        } else {
          const inv = 1 / ldz;
          let t1 = (-obs.halfD - loz) * inv;
          let t2 = (obs.halfD - loz) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tMin) tMin = t1;
          if (t2 < tMax) tMax = t2;
          if (tMin > tMax) continue;
        }

        if (tMin <= maxLen && tMin < bestT) {
          bestT = tMin;
        }
      }
    }

    return bestT;
  }

  private findNearestRoadNode(x: number, z: number): RoadNode | null {
    const nodes = this.layout.roadNodes ?? [];
    if (nodes.length === 0) return null;
    let best: RoadNode | null = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const dx = n.x - x;
      const dz = n.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = n;
      }
    }
    return best;
  }

  private initContactShadowInstancedMesh(parkedCount: number): void {
    const tex = getVehicleContactShadowTexture();
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: tex ? 0xffffff : 0x0a0e18,
      map: tex,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.maxShadowInstances = Math.max(32, parkedCount + TRAFFIC_CAR_COUNT + 6);
    this.shadowInstancedMesh = new THREE.InstancedMesh(geo, mat, this.maxShadowInstances);
    this.shadowInstancedMesh.name = 'VehicleContactShadows';
    this.shadowInstancedMesh.castShadow = false;
    this.shadowInstancedMesh.receiveShadow = false;
    this.shadowInstancedMesh.frustumCulled = false;
    this.shadowInstancedMesh.count = 0;
    this.scene.add(this.shadowInstancedMesh);
  }

  private syncAllVehicleContactShadows(): void {
    let idx = 0;
    const writeShadow = (
      body: CANNON.Body,
      rig: VehicleVisualRig,
      grabbable: GrabbableEntity
    ): void => {
      if (idx >= this.maxShadowInstances) return;
      if (
        grabbable.mesh.userData.blackHoleAbsorbed ||
        grabbable.isInHopper ||
        !rig.root.visible ||
        body.position.y < -10
      ) {
        return;
      }
      this.tmpQuat.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );
      this.tmpUp.copy(WORLD_UP).applyQuaternion(this.tmpQuat);
      // Hide shadow when flipped or airborne
      if (this.tmpUp.y < 0.65 || body.position.y > CAR_CENTER_Y + 0.55) {
        return;
      }

      this.tmpForward.copy(LOCAL_FORWARD).applyQuaternion(this.tmpQuat);
      const yaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
      this.tmpWheelLocalQuat.setFromAxisAngle(WORLD_UP, yaw);
      this.tmpPos.set(body.position.x, 0.036, body.position.z);
      this.tmpScale.set(rig.shadowWidth, 1, rig.shadowLength);
      this.tmpMat4.compose(this.tmpPos, this.tmpWheelLocalQuat, this.tmpScale);
      this.shadowInstancedMesh.setMatrixAt(idx++, this.tmpMat4);
    };

    for (let i = 0; i < this.parkedCars.length; i++) {
      const c = this.parkedCars[i];
      writeShadow(c.body, c.rig, c.grabbable);
    }
    for (let i = 0; i < this.trafficCars.length; i++) {
      const c = this.trafficCars[i];
      writeShadow(c.body, c.rig, c.grabbable);
    }
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      writeShadow(c.body, c.rig, c.grabbable);
    }

    this.shadowInstancedMesh.count = idx;
    this.shadowInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private initWheelInstancedMesh(parkedCount: number): void {
    const asset = getSharedWheelAsset();
    this.maxWheelInstances = Math.max(128, (parkedCount + TRAFFIC_CAR_COUNT + 6) * 4);
    this.wheelInstancedMesh = new THREE.InstancedMesh(
      asset.geometry,
      asset.material,
      this.maxWheelInstances
    );
    this.wheelInstancedMesh.castShadow = false;
    this.wheelInstancedMesh.receiveShadow = false;
    this.wheelInstancedMesh.frustumCulled = false;
    this.wheelInstancedMesh.count = 0;
    this.scene.add(this.wheelInstancedMesh);
  }

  private syncAllVehicleWheels(): void {
    let idx = 0;
    const writeVehicle = (
      body: CANNON.Body,
      rig: VehicleVisualRig,
      grabbable: GrabbableEntity,
      steer: number,
      wheelSpin: number
    ): void => {
      if (
        grabbable.mesh.userData.blackHoleAbsorbed ||
        grabbable.isInHopper ||
        !rig.root.visible ||
        body.position.y < -10
      ) {
        return;
      }
      const mounts = rig.wheelMounts;
      this.tmpQuat.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );
      for (let w = 0; w < mounts.length; w++) {
        if (idx >= this.maxWheelInstances) return;
        const m = mounts[w];
        this.tmpPos.set(m.x, m.y, m.z).applyQuaternion(this.tmpQuat);
        this.tmpPos.x += body.position.x;
        this.tmpPos.y += body.position.y;
        this.tmpPos.z += body.position.z;

        this.tmpEuler.set(-wheelSpin, m.isFront ? steer : 0, 0, 'YXZ');
        this.tmpWheelLocalQuat.setFromEuler(this.tmpEuler);
        this.tmpWheelWorldQuat.copy(this.tmpQuat).multiply(this.tmpWheelLocalQuat);

        this.tmpMat4.compose(this.tmpPos, this.tmpWheelWorldQuat, this.oneScale);
        this.wheelInstancedMesh.setMatrixAt(idx++, this.tmpMat4);
      }
    };

    for (let i = 0; i < this.parkedCars.length; i++) {
      const c = this.parkedCars[i];
      writeVehicle(c.body, c.rig, c.grabbable, c.currentSteer, c.wheelSpin);
    }
    for (let i = 0; i < this.trafficCars.length; i++) {
      const c = this.trafficCars[i];
      writeVehicle(c.body, c.rig, c.grabbable, c.currentSteer, c.wheelSpin);
    }
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      writeVehicle(c.body, c.rig, c.grabbable, c.currentSteer, c.wheelSpin);
    }

    this.wheelInstancedMesh.count = idx;
    this.wheelInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private initSmokePool(): void {
    const geo = new THREE.IcosahedronGeometry(0.28, 0);
    const mats = [
      new THREE.MeshStandardMaterial({
        color: 0xdde3ea,
        roughness: 0.95,
        metalness: 0.0,
        flatShading: true,
        transparent: true,
        opacity: 0.66,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x6b7280,
        roughness: 0.95,
        metalness: 0.0,
        flatShading: true,
        transparent: true,
        opacity: 0.72,
      }),
    ];
    const perMat = Math.ceil(SMOKE_POOL_SIZE / 2);
    for (let m = 0; m < 2; m++) {
      const im = new THREE.InstancedMesh(geo, mats[m], perMat);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.visible = false;
      for (let j = 0; j < perMat; j++) {
        im.setMatrixAt(j, this.zeroMat4);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
      this.smokeInstancedMeshes.push(im);
    }

    const assigned = [0, 0];
    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const matIdx = i % 2;
      const instanceIdx = assigned[matIdx]++;
      this.smokePool.push({
        matIdx,
        instanceIdx,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: 1.0,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.0,
        baseScale: 1.0,
      });
    }
  }

  private writeSmokeMatrix(p: SmokePuff): void {
    this.tmpQuat.setFromEuler(p.rot);
    this.tmpScale.setScalar(Math.max(0.01, p.scale));
    this.tmpMat4.compose(p.pos, this.tmpQuat, this.tmpScale);
    this.smokeInstancedMeshes[p.matIdx].setMatrixAt(p.instanceIdx, this.tmpMat4);
    this.smokeDirty[p.matIdx] = true;
  }

  private flushSmokeInstances(): void {
    for (let m = 0; m < this.smokeInstancedMeshes.length; m++) {
      if (this.smokeDirty[m]) {
        this.smokeInstancedMeshes[m].instanceMatrix.needsUpdate = true;
        this.smokeDirty[m] = false;
      }
      this.smokeInstancedMeshes[m].visible = this.smokeActiveCounts[m] > 0;
    }
  }

  private emitSmokePuff(worldPos: THREE.Vector3, dark = false): void {
    const targetMatIdx = dark ? 1 : 0;
    for (let i = 0; i < this.smokePool.length; i++) {
      const p = this.smokePool[i];
      if (!p.active && p.matIdx === targetMatIdx) {
        p.active = true;
        this.smokeActiveCounts[p.matIdx]++;
        p.age = 0;
        p.maxAge = 0.85 + Math.random() * 0.55;
        p.baseScale = 0.65 + Math.random() * 0.45;
        p.scale = p.baseScale;
        p.pos.set(
          worldPos.x + (Math.random() - 0.5) * 0.35,
          worldPos.y + 0.15,
          worldPos.z + (Math.random() - 0.5) * 0.35
        );
        p.rot.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        p.vel.set(
          (Math.random() - 0.5) * 0.9,
          1.7 + Math.random() * 1.1,
          (Math.random() - 0.5) * 0.9
        );
        this.writeSmokeMatrix(p);
        this.flushSmokeInstances();
        return;
      }
    }
  }

  private emitHoodSmoke(body: CANNON.Body, hoodLocalZ: number, dark = false): void {
    this.tmpQuat.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    this.tmpPos.set(0, 0.36, hoodLocalZ).applyQuaternion(this.tmpQuat);
    this.tmpPos.x += body.position.x;
    this.tmpPos.y += body.position.y;
    this.tmpPos.z += body.position.z;
    this.emitSmokePuff(this.tmpPos, dark);
  }

  private initSparkPool(): void {
    const geo = new THREE.BoxGeometry(0.11, 0.11, 0.24);
    const mats = [
      new THREE.MeshStandardMaterial({
        color: 0xffd166,
        emissive: 0xffae00,
        emissiveIntensity: 2.2,
        roughness: 0.2,
        metalness: 0.1,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x60a5fa,
        emissiveIntensity: 2.2,
        roughness: 0.2,
        metalness: 0.1,
        flatShading: true,
      }),
    ];

    const counts = [0, 0];
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      counts[i % 3 === 0 ? 1 : 0]++;
    }

    for (let m = 0; m < 2; m++) {
      const im = new THREE.InstancedMesh(geo, mats[m], counts[m]);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.visible = false;
      for (let j = 0; j < counts[m]; j++) {
        im.setMatrixAt(j, this.zeroMat4);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
      this.sparkInstancedMeshes.push(im);
    }

    const assigned = [0, 0];
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const matIdx = i % 3 === 0 ? 1 : 0;
      const instanceIdx = assigned[matIdx]++;
      this.sparkPool.push({
        matIdx,
        instanceIdx,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: 1,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.55,
      });
    }
  }

  private writeSparkMatrix(s: SparkParticle): void {
    this.tmpQuat.setFromEuler(s.rot);
    this.tmpScale.setScalar(s.scale);
    this.tmpMat4.compose(s.pos, this.tmpQuat, this.tmpScale);
    this.sparkInstancedMeshes[s.matIdx].setMatrixAt(s.instanceIdx, this.tmpMat4);
    this.sparkDirty[s.matIdx] = true;
  }

  private flushSparkInstances(): void {
    for (let m = 0; m < this.sparkInstancedMeshes.length; m++) {
      if (this.sparkDirty[m]) {
        this.sparkInstancedMeshes[m].instanceMatrix.needsUpdate = true;
        this.sparkDirty[m] = false;
      }
      this.sparkInstancedMeshes[m].visible = this.sparkActiveCounts[m] > 0;
    }
  }

  private emitRoofSparks(body: CANNON.Body, count = 10): void {
    this.tmpQuat.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    this.tmpPos.set(0, 1.05, 0.04).applyQuaternion(this.tmpQuat);
    const originX = body.position.x + this.tmpPos.x;
    const originY = body.position.y + this.tmpPos.y;
    const originZ = body.position.z + this.tmpPos.z;

    let emitted = 0;
    for (let i = 0; i < this.sparkPool.length && emitted < count; i++) {
      const s = this.sparkPool[i];
      if (s.active) continue;
      s.active = true;
      this.sparkActiveCounts[s.matIdx]++;
      s.age = 0;
      s.maxAge = 0.42 + Math.random() * 0.35;
      s.pos.set(
        originX + (Math.random() - 0.5) * 0.65,
        originY + (Math.random() - 0.5) * 0.15,
        originZ + (Math.random() - 0.5) * 0.25
      );
      s.scale = 0.8 + Math.random() * 0.6;
      s.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.writeSparkMatrix(s);
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.6 + Math.random() * 4.4;
      s.vel.set(
        Math.cos(angle) * speed,
        2.8 + Math.random() * 3.8,
        Math.sin(angle) * speed
      );
      emitted++;
    }
    this.flushSparkInstances();
  }

  private updateSparkPool(dt: number): void {
    for (let i = 0; i < this.sparkPool.length; i++) {
      const s = this.sparkPool[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.sparkActiveCounts[s.matIdx] = Math.max(0, this.sparkActiveCounts[s.matIdx] - 1);
        this.sparkInstancedMeshes[s.matIdx].setMatrixAt(s.instanceIdx, this.zeroMat4);
        this.sparkDirty[s.matIdx] = true;
        continue;
      }
      s.vel.y -= 14.5 * dt;
      s.pos.addScaledVector(s.vel, dt);
      if (s.pos.y < 0.06) {
        s.pos.y = 0.06;
        s.vel.y = Math.abs(s.vel.y) * 0.35;
        s.vel.x *= 0.65;
        s.vel.z *= 0.65;
      }
      s.rot.x += dt * 12;
      s.rot.y += dt * 10;
      const remain = 1 - s.age / s.maxAge;
      s.scale = Math.max(0.05, remain);
      this.writeSparkMatrix(s);
    }
    this.flushSparkInstances();
  }

  private updateSmokePool(dt: number): void {
    for (let i = 0; i < this.smokePool.length; i++) {
      const p = this.smokePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.smokeActiveCounts[p.matIdx] = Math.max(0, this.smokeActiveCounts[p.matIdx] - 1);
        this.smokeInstancedMeshes[p.matIdx].setMatrixAt(p.instanceIdx, this.zeroMat4);
        this.smokeDirty[p.matIdx] = true;
        continue;
      }
      const t = p.age / p.maxAge;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.x *= Math.exp(-1.5 * dt);
      p.vel.z *= Math.exp(-1.5 * dt);
      const tailFade = t > 0.65 ? Math.max(0.02, (1 - t) / 0.35) : 1;
      p.scale = p.baseScale * (1 + t * 2.1) * tailFade;
      p.rot.y += dt * 1.1;
      this.writeSmokeMatrix(p);
    }
    this.flushSmokeInstances();
  }

  // =========================================================================
  // 1. Dynamic Knockable Parked Cars
  // =========================================================================
  private spawnParkedCars(spawns: ParkedCarSpawn[]): void {
    for (let i = 0; i < spawns.length; i++) {
      const spawn = spawns[i];
      const style = PARKED_STYLES[i % PARKED_STYLES.length];
      const paintColor = this.isArea51
        ? AREA51_PARKED_COLORS[i % AREA51_PARKED_COLORS.length]
        : spawn.color;
      const rig = createVehicleVisual(style, paintColor, false, this.isArea51);
      this.scene.add(rig.root);

      const body = createVehicleBody(style, 1150, this.vehicleMaterial, 0.32, 0.55, true);
      let spawnZ = spawn.z;
      if (this.isArea51 && this.layout.area51) {
        const fenceZ = this.layout.area51.securityFenceZ;
        if (Math.abs(spawnZ - fenceZ) < 5.0) {
          spawnZ = spawnZ >= fenceZ ? fenceZ + 6.0 : fenceZ - 6.0;
        }
      }
      body.position.set(spawn.x, CAR_CENTER_Y, spawnZ);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
      this.world.addBody(body);
      body.sleep();

      const grabbable: GrabbableEntity = {
        id: `parked_car_${i}`,
        kind: 'vehicle',
        label: 'Parked Car',
        body,
        mesh: rig.root,
        mass: body.mass,
        hopperFillValue: 0,
        cashValue: 0,
        menaceValue: 12,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.2,
      };

      const maxHp = getVehicleMaxHp(style);
      const entity: ParkedCarEntity = {
        id: `parked_car_${i}`,
        style,
        body,
        rig,
        grabbable,
        hp: maxHp,
        maxHp,
        pendingImpacts: [],
        prevVel: new THREE.Vector3(),
        crashCooldown: 0,
        alarmTimer: 0,
        alarmChirpTimer: 0,
        smokeTimer: 0,
        smokeSpawnAccum: 0,
        wheelSpin: 0,
        currentSteer: 0,
      };

      grabbable.onGrabStart = () => {
        grabbable.isGrabbed = true;
        body.wakeUp();
        entity.alarmTimer = Math.max(entity.alarmTimer, 4.5);
      };
      grabbable.onGrabEnd = () => {
        grabbable.isGrabbed = false;
        body.wakeUp();
      };
      grabbable.onHoppered = () => {
        grabbable.isInHopper = true;
        entity.alarmTimer = 0;
        entity.smokeTimer = 0;
        for (const m of rig.hazardMats) {
          m.emissiveIntensity = 0;
        }
      };

      body.addEventListener('collide', (event: CollideEventLike) => {
        const otherGroup = event.body ? event.body.collisionFilterGroup : 0;
        if (otherGroup === COLLISION_GROUPS.GROUND) return;
        const impactSpeed = event.contact
          ? Math.abs(event.contact.getImpactVelocityAlongNormal())
          : 0;
        if (impactSpeed > 1.8) {
          entity.pendingImpacts.push({ otherGroup, otherBody: event.body, impactSpeed });
        }
      });

      this.syncMeshToBody(rig.root, body);
      this.parkedCars.push(entity);
    }
  }

  private updateParkedCars(dt: number, truckPos: THREE.Vector3, cullDistSq: number): void {
    for (let i = 0; i < this.parkedCars.length; i++) {
      const car = this.parkedCars[i];
      const { body, rig } = car;

      if (car.grabbable.mesh.userData.blackHoleAbsorbed || car.grabbable.isInHopper) continue;

      if (car.id === this.playerControlledVehicleId) {
        rig.root.visible = true;
        car.pendingImpacts.length = 0;
        car.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
        this.extractBasis(body);
        const fwdSpeed =
          body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
        car.wheelSpin += (fwdSpeed / WHEEL_RADIUS) * dt;
        const targetSteer = THREE.MathUtils.clamp(
          body.angularVelocity.y * 0.22 * (fwdSpeed >= -0.2 ? 1 : -1),
          -0.46,
          0.46
        );
        car.currentSteer += (targetSteer - car.currentSteer) * (1 - Math.exp(-12 * dt));
        continue;
      }

      if (car.grabbable.mesh.userData.blackHolePulled) {
        car.grabbable.mesh.userData.blackHolePulled = false;
        rig.root.visible = true;
        body.wakeUp();
        car.pendingImpacts.length = 0;
        car.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
        this.syncMeshToBody(rig.root, body);
        continue;
      }

      const dxFocus = body.position.x - truckPos.x;
      const dzFocus = body.position.z - truckPos.z;
      const isVisible =
        car.grabbable.isGrabbed || dxFocus * dxFocus + dzFocus * dzFocus <= cullDistSq;
      rig.root.visible = isVisible;

      if (car.crashCooldown > 0) car.crashCooldown = Math.max(0, car.crashCooldown - dt);

      // Process queued collision events safely outside cannon-es step
      let maxImpact = 0;
      let hitByTruckOrVehicle = false;
      let hitByPlayer = false;
      for (let j = 0; j < car.pendingImpacts.length; j++) {
        const imp = car.pendingImpacts[j];
        if (
          imp.otherGroup === COLLISION_GROUPS.TRUCK ||
          (this.playerControlledVehicleBody !== null &&
            imp.otherBody === this.playerControlledVehicleBody)
        ) {
          hitByPlayer = true;
        }
        if (
          imp.otherGroup === COLLISION_GROUPS.TRUCK ||
          imp.otherGroup === COLLISION_GROUPS.VEHICLE
        ) {
          hitByTruckOrVehicle = true;
          if (imp.impactSpeed > maxImpact) maxImpact = imp.impactSpeed;
        }
      }
      car.pendingImpacts.length = 0;

      // Also check velocity jump in case body just woke up from a heavy shove
      const dv = Math.hypot(
        body.velocity.x - car.prevVel.x,
        body.velocity.y - car.prevVel.y,
        body.velocity.z - car.prevVel.z
      );
      car.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);

      const effectiveImpact = Math.max(maxImpact, dv);
      if ((hitByTruckOrVehicle || effectiveImpact > 3.6) && effectiveImpact > 2.4) {
        if (car.crashCooldown <= 0) {
          car.crashCooldown = 0.65;
          const intensity = THREE.MathUtils.clamp((effectiveImpact - 2.0) / 10.0, 0.25, 1.0);
          const pos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);
          const distToTruck = Math.hypot(pos.x - truckPos.x, pos.z - truckPos.z);
          if (distToTruck <= CRASH_HEAR_RADIUS) {
            this.callbacks.onVehicleCrash?.(pos, intensity, false, hitByPlayer);
          }

          // Trigger car alarm & horn chirp!
          if (effectiveImpact > 3.2) {
            car.alarmTimer = Math.max(car.alarmTimer, 4.2);
            car.alarmChirpTimer = 0;
            this.triggerCarHorn(body, truckPos, getHornStyleForVehicle(car.style));
          }
          if (effectiveImpact > 5.2) {
            car.smokeTimer = Math.max(car.smokeTimer, 5.5);
          }
        }
      }

      // Gentle skid/braking drag on zero-friction ground once awake so it slides then stops naturally
      if (body.sleepState !== CANNON.Body.SLEEPING) {
        if (body.position.y < CAR_CENTER_Y + 0.65) {
          const drag = Math.exp(-1.75 * dt);
          body.velocity.x *= drag;
          body.velocity.z *= drag;
        }

        // Spin wheels visually as it slides/rolls
        this.extractBasis(body);
        const fwdSpeed =
          body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
        car.wheelSpin += (fwdSpeed / WHEEL_RADIUS) * dt;
      }

      // Car alarm flashing hazard lights & periodic horn chirps
      if (car.alarmTimer > 0) {
        car.alarmTimer = Math.max(0, car.alarmTimer - dt);
        car.alarmChirpTimer -= dt;
        const flashOn = Math.floor(car.alarmTimer * 6) % 2 === 0;
        const emissive = car.alarmTimer > 0 && flashOn ? 1.5 : 0.0;
        for (const m of rig.hazardMats) {
          m.emissiveIntensity = emissive;
        }
        if (car.alarmChirpTimer <= 0 && car.alarmTimer > 0.6) {
          car.alarmChirpTimer = 1.65;
          this.triggerCarHorn(body, truckPos, getHornStyleForVehicle(car.style));
        }
      } else {
        for (const m of rig.hazardMats) {
          if (m.emissiveIntensity !== 0) m.emissiveIntensity = 0;
        }
      }

      // Hood steam if hit hard
      if (car.smokeTimer > 0) {
        car.smokeTimer = Math.max(0, car.smokeTimer - dt);
        car.smokeSpawnAccum += dt;
        if (car.smokeSpawnAccum >= 0.24) {
          car.smokeSpawnAccum = 0;
          if (isVisible) {
            this.emitHoodSmoke(body, rig.hoodLocalZ, false);
          }
        }
      }

      if (isVisible) {
        this.syncMeshToBody(rig.root, body);
      }
    }
  }

  // =========================================================================
  // 2. AI Traffic Cars Driving on the Road Network
  // =========================================================================
  private spawnTrafficCars(): void {
    const nodes = this.layout.roadNodes ?? [];
    if (nodes.length < 2) return;

    // Gather directed valid road edges (prevNode -> targetNode)
    const alpineSlopeMaxX = this.layout.alpine?.enabled ? this.layout.alpine.slopeStartX - 2 : null;
    const edges: Array<{ from: RoadNode; to: RoadNode }> = [];
    for (const node of nodes) {
      if (this.isArea51 && node.z < -260) continue;
      if (alpineSlopeMaxX !== null && node.x > alpineSlopeMaxX) continue;
      for (const nId of node.neighbors) {
        const neighbor = this.nodeMap.get(nId);
        if (
          neighbor &&
          neighbor.id !== node.id &&
          (!this.isArea51 || neighbor.z >= -260) &&
          (alpineSlopeMaxX === null || neighbor.x <= alpineSlopeMaxX) &&
          !this.isEdgeBlockedByArea51Fence(node, neighbor)
        ) {
          edges.push({ from: node, to: neighbor });
        }
      }
    }
    if (edges.length === 0) return;

    const truckSpawn = this.layout.truckSpawnPos;
    const spawnedPositions: THREE.Vector3[] = [];

    const trafficSpecs = this.isArea51 ? AREA51_TRAFFIC_CAR_SPECS : TRAFFIC_CAR_SPECS;

    for (let i = 0; i < TRAFFIC_CAR_COUNT; i++) {
      const spec = trafficSpecs[i % trafficSpecs.length];

      // Pick a well-spaced edge: put the first 2 cars visibly near the player's starting avenue, spread the rest across the grid
      let chosen = edges[(i * Math.max(1, Math.floor(edges.length / TRAFFIC_CAR_COUNT))) % edges.length];
      let bestScore = -Infinity;
      const attempts = Math.min(edges.length, 28);
      for (let a = 0; a < attempts; a++) {
        const candidate = edges[(i * 7 + a * 3) % edges.length];
        const midX = (candidate.from.x + candidate.to.x) * 0.5;
        const midZ = (candidate.from.z + candidate.to.z) * 0.5;
        const distTruck = Math.hypot(midX - truckSpawn.x, midZ - truckSpawn.z);
        if (distTruck < 22) continue;

        let minOther = 999;
        for (const sp of spawnedPositions) {
          const d = Math.hypot(midX - sp.x, midZ - sp.z);
          if (d < minOther) minOther = d;
        }
        const proximityBonus = i < 2 ? -Math.abs(distTruck - 38) * 1.1 : Math.min(distTruck, 55) * 0.2;
        const score = Math.min(minOther, 35) + proximityBonus;
        if (score > bestScore) {
          bestScore = score;
          chosen = candidate;
        }
      }

      const rig = createVehicleVisual(spec.style, spec.color, true, this.isArea51);
      this.scene.add(rig.root);

      const body = createVehicleBody(spec.style, 1200, this.vehicleMaterial, 0.28, 0.65, false);
      let spawnT = 0.45;
      for (const candidateT of [0.45, 0.22, 0.78]) {
        const cx = chosen.from.x + (chosen.to.x - chosen.from.x) * candidateT;
        const cz = chosen.from.z + (chosen.to.z - chosen.from.z) * candidateT;
        if (!this.isPointNearArea51Fence(cx, cz)) {
          spawnT = candidateT;
          break;
        }
      }
      this.placeCarOnEdge(body, chosen.from, chosen.to, spawnT);
      this.world.addBody(body);

      spawnedPositions.push(new THREE.Vector3(body.position.x, 0, body.position.z));

      const grabbable: GrabbableEntity = {
        id: `traffic_car_${i}`,
        kind: 'vehicle',
        label: 'Sedan',
        body,
        mesh: rig.root,
        mass: body.mass,
        hopperFillValue: 0,
        cashValue: 0,
        menaceValue: 12,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.2,
      };

      const maxHp = getVehicleMaxHp(spec.style);
      const entity: TrafficCarEntity = {
        id: `traffic_car_${i}`,
        style: spec.style,
        body,
        rig,
        grabbable,
        hp: maxHp,
        maxHp,
        state: 'driving',
        prevNodeId: chosen.from.id,
        targetNodeId: chosen.to.id,
        cruiseSpeed: 8.2 + (i % 4) * 0.85 + Math.random() * 0.5,
        currentSteer: 0,
        wheelSpin: 0,
        pendingImpacts: [],
        prevVel: new THREE.Vector3(body.velocity.x, body.velocity.y, body.velocity.z),
        spawnGraceTimer: 1.5,
        crashCooldown: 0,
        hornCooldown: 1.5 + Math.random() * 2.5,
        wreckTimer: 0,
        respawnTimer: 0,
        flippedTimer: 0,
        stuckTimer: 0,
        reverseTimer: 0,
        reverseSteerDir: 1,
        lastPlayerContactTimer: 0,
        driverEjected: false,
        smokeSpawnAccum: 0,
        headlightFlashTimer: 0,
      };

      grabbable.onGrabStart = () => {
        grabbable.isGrabbed = true;
        body.wakeUp();
        entity.state = 'wrecked';
        entity.wreckTimer = Math.max(entity.wreckTimer, 8.0);
        entity.respawnTimer = Math.max(entity.respawnTimer, 16.0);
        entity.lastPlayerContactTimer = 6.0;
      };
      grabbable.onGrabEnd = () => {
        grabbable.isGrabbed = false;
        body.wakeUp();
        entity.wreckTimer = Math.max(entity.wreckTimer, 5.0);
        entity.lastPlayerContactTimer = 6.0;
      };
      grabbable.onHoppered = () => {
        grabbable.isInHopper = true;
        entity.state = 'wrecked';
        for (const m of rig.hazardMats) {
          m.emissiveIntensity = 0;
        }
      };

      body.addEventListener('collide', (event: CollideEventLike) => {
        const otherGroup = event.body ? event.body.collisionFilterGroup : 0;
        if (otherGroup === COLLISION_GROUPS.GROUND) return;
        const impactSpeed = event.contact
          ? Math.abs(event.contact.getImpactVelocityAlongNormal())
          : 0;
        if (impactSpeed > 2.0) {
          entity.pendingImpacts.push({ otherGroup, otherBody: event.body, impactSpeed });
        }
      });

      this.syncMeshToBody(rig.root, body);
      this.trafficCars.push(entity);
    }
  }

  private placeCarOnEdge(body: CANNON.Body, from: RoadNode, to: RoadNode, t = 0.35): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    const dirX = dx / len;
    const dirZ = dz / len;
    // Left-hand lane offset: left of (dirX, dirZ) in Y-up XZ plane is (dirZ, -dirX)
    const leftX = dirZ;
    const leftZ = -dirX;

    const px = from.x + dx * t + leftX * LANE_OFFSET;
    const pz = from.z + dz * t + leftZ * LANE_OFFSET;
    // Local forward is -Z => yaw = atan2(-dirX, -dirZ)
    const yaw = Math.atan2(-dirX, -dirZ);

    body.position.set(px, CAR_CENTER_Y, pz);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    body.velocity.set(dirX * 5.0, 0, dirZ * 5.0);
    body.angularVelocity.set(0, 0, 0);
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
  }

  private chooseNextRoadNode(prevNodeId: number, currentNode: RoadNode): number {
    const validNeighbors: RoadNode[] = [];
    for (const id of currentNode.neighbors) {
      const n = this.nodeMap.get(id);
      if (n && n.id !== currentNode.id && !this.isEdgeBlockedByArea51Fence(currentNode, n)) {
        validNeighbors.push(n);
      }
    }
    if (validNeighbors.length === 0) return currentNode.id;

    const nonUTurn = validNeighbors.filter((n) => n.id !== prevNodeId);
    const candidates = nonUTurn.length > 0 ? nonUTurn : validNeighbors;
    if (candidates.length === 1) return candidates[0].id;

    const prevNode = this.nodeMap.get(prevNodeId);
    if (!prevNode) {
      return pickRandom(candidates).id;
    }

    // Weight candidates so going straight or smooth turns are favored over sharp reversals
    const inDx = currentNode.x - prevNode.x;
    const inDz = currentNode.z - prevNode.z;
    const inLen = Math.hypot(inDx, inDz) || 1;
    const inX = inDx / inLen;
    const inZ = inDz / inLen;

    let totalWeight = 0;
    const weights: number[] = [];
    for (const cand of candidates) {
      const outDx = cand.x - currentNode.x;
      const outDz = cand.z - currentNode.z;
      const outLen = Math.hypot(outDx, outDz) || 1;
      const dot = (outDx / outLen) * inX + (outDz / outLen) * inZ;
      // Straight (dot ~ 1) gets ~2.2, 90-deg turn (dot ~ 0) gets ~1.2
      const w = Math.max(0.25, dot + 1.2);
      weights.push(w);
      totalWeight += w;
    }

    let r = Math.random() * totalWeight;
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) return candidates[i].id;
    }
    return candidates[candidates.length - 1].id;
  }

  private updateTrafficCars(dt: number, truckPos: THREE.Vector3, cullDistSq: number): void {
    for (let i = 0; i < this.trafficCars.length; i++) {
      const car = this.trafficCars[i];
      const { body, rig } = car;

      if (car.grabbable.mesh.userData.blackHoleAbsorbed || car.grabbable.isInHopper) continue;

      if (car.id === this.playerControlledVehicleId) {
        rig.root.visible = true;
        car.pendingImpacts.length = 0;
        car.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
        this.extractBasis(body);
        const fwdSpeed =
          body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
        car.wheelSpin += (fwdSpeed / WHEEL_RADIUS) * dt;
        const targetSteer = THREE.MathUtils.clamp(
          body.angularVelocity.y * 0.22 * (fwdSpeed >= -0.2 ? 1 : -1),
          -0.46,
          0.46
        );
        car.currentSteer += (targetSteer - car.currentSteer) * (1 - Math.exp(-12 * dt));
        continue;
      }

      if (car.grabbable.mesh.userData.blackHolePulled) {
        car.grabbable.mesh.userData.blackHolePulled = false;
        rig.root.visible = true;
        body.wakeUp();
        car.pendingImpacts.length = 0;
        car.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
        this.syncMeshToBody(rig.root, body);
        continue;
      }

      const dxFocus = body.position.x - truckPos.x;
      const dzFocus = body.position.z - truckPos.z;
      const isVisible =
        car.grabbable.isGrabbed || dxFocus * dxFocus + dzFocus * dzFocus <= cullDistSq;
      rig.root.visible = isVisible;

      if (car.spawnGraceTimer > 0) car.spawnGraceTimer = Math.max(0, car.spawnGraceTimer - dt);
      if (car.crashCooldown > 0) car.crashCooldown = Math.max(0, car.crashCooldown - dt);
      if (car.hornCooldown > 0) car.hornCooldown = Math.max(0, car.hornCooldown - dt);
      if (car.lastPlayerContactTimer > 0) {
        car.lastPlayerContactTimer = Math.max(0, car.lastPlayerContactTimer - dt);
      }
      if (car.headlightFlashTimer > 0) {
        car.headlightFlashTimer = Math.max(0, car.headlightFlashTimer - dt);
      }

      this.extractBasis(body);
      const isUpright = this.tmpUp.y > 0.48;
      const isGrounded = body.position.y < CAR_CENTER_Y + 0.65 && isUpright;

      // Process queued collision events & delta-V check
      let maxImpact = 0;
      let hitByPlayer = false;
      for (let j = 0; j < car.pendingImpacts.length; j++) {
        const imp = car.pendingImpacts[j];
        if (
          imp.otherGroup === COLLISION_GROUPS.TRUCK ||
          (this.playerControlledVehicleBody !== null &&
            imp.otherBody === this.playerControlledVehicleBody)
        ) {
          hitByPlayer = true;
        }
        if (imp.impactSpeed > maxImpact) {
          maxImpact = imp.impactSpeed;
        }
      }
      car.pendingImpacts.length = 0;
      if (hitByPlayer) {
        car.lastPlayerContactTimer = 5.0;
      }

      const deltaV = Math.hypot(
        body.velocity.x - car.prevVel.x,
        body.velocity.y - car.prevVel.y,
        body.velocity.z - car.prevVel.z
      );
      car.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);

      const hardHit =
        car.spawnGraceTimer <= 0 &&
        ((hitByPlayer && (maxImpact > 3.2 || deltaV > 3.5)) || deltaV > 4.5 || maxImpact > 5.8);

      if (hardHit) {
        const intensity = THREE.MathUtils.clamp(
          Math.max(maxImpact, deltaV) / 11.5,
          0.3,
          1.0
        );
        if (car.crashCooldown <= 0) {
          car.crashCooldown = 0.6;
          const crashDist = Math.hypot(
            body.position.x - truckPos.x,
            body.position.z - truckPos.z
          );
          if (crashDist <= CRASH_HEAR_RADIUS) {
            this.callbacks.onVehicleCrash?.(
              new THREE.Vector3(body.position.x, body.position.y, body.position.z),
              intensity,
              false,
              hitByPlayer
            );
          }
          this.emitHoodSmoke(body, rig.hoodLocalZ, true);
          this.emitHoodSmoke(body, rig.hoodLocalZ, false);
        }

        // Enter wrecked/stunned state so physics spins/rolls it freely
        car.state = 'wrecked';
        car.wreckTimer = Math.max(car.wreckTimer, 10.0);
        car.respawnTimer = Math.max(car.respawnTimer, 14.0);

        // Eject angry driver once per wreck!
        if (!car.driverEjected) {
          car.driverEjected = true;
          const doorPos = this.computeDoorWorldPos(body, -1.45);
          const label = pickRandom(this.isArea51 ? AREA51_DRIVER_LABELS : DRIVER_LABELS);
          const quote = pickRandom(
            this.isArea51 ? AREA51_DRIVER_EJECT_QUOTES : DRIVER_EJECT_QUOTES
          );
          this.callbacks.onDriverEject?.(
            doorPos,
            label,
            quote,
            truckPos.clone(),
            hitByPlayer
          );
        }
      }

      // Check flipped state
      if (!isUpright) {
        car.flippedTimer += dt;
        if (car.flippedTimer > 1.2 && car.state === 'driving') {
          car.state = 'wrecked';
          car.wreckTimer = Math.max(car.wreckTimer, 10.0);
          car.respawnTimer = Math.max(car.respawnTimer, 14.0);
          if (!car.driverEjected) {
            car.driverEjected = true;
            const doorPos = this.computeDoorWorldPos(body, -1.45);
            this.callbacks.onDriverEject?.(
              doorPos,
              pickRandom(this.isArea51 ? AREA51_DRIVER_LABELS : DRIVER_LABELS),
              pickRandom(this.isArea51 ? AREA51_DRIVER_EJECT_QUOTES : DRIVER_EJECT_QUOTES),
              truckPos.clone(),
              car.lastPlayerContactTimer > 0
            );
          }
        }
      } else {
        car.flippedTimer = Math.max(0, car.flippedTimer - dt * 2);
      }

      if (car.state === 'wrecked') {
        this.updateWreckedTrafficCar(car, dt, truckPos, isUpright);
      } else {
        this.updateDrivingTrafficCar(car, dt, truckPos, isGrounded);
      }

      // Update headlight flash & hazard blinkers (only when visible)
      if (isVisible) {
        const hlIntensity =
          car.headlightFlashTimer > 0 && Math.floor(car.headlightFlashTimer * 10) % 2 === 0
            ? 1.4
            : 0.28;
        for (const m of rig.headlightMats) {
          m.emissiveIntensity = hlIntensity;
        }
        const hazEmissive =
          car.state === 'wrecked' && Math.floor((car.wreckTimer + car.respawnTimer) * 4) % 2 === 0
            ? 1.4
            : 0.0;
        for (const m of rig.hazardMats) {
          m.emissiveIntensity = hazEmissive;
        }

        this.syncMeshToBody(rig.root, body);
      }
    }
  }

  private updateWreckedTrafficCar(
    car: TrafficCarEntity,
    dt: number,
    truckPos: THREE.Vector3,
    isUpright: boolean
  ): void {
    const { body, rig } = car;
    if (car.grabbable.isGrabbed) {
      car.wreckTimer = Math.max(car.wreckTimer, 5.0);
      car.respawnTimer = Math.max(car.respawnTimer, 12.0);
      return;
    }
    car.wreckTimer = Math.max(0, car.wreckTimer - dt);
    car.respawnTimer = Math.max(0, car.respawnTimer - dt);

    // Gentle ground friction so wrecked cars skid realistically and settle
    if (body.position.y < CAR_CENTER_Y + 0.75) {
      const drag = Math.exp(-1.45 * dt);
      body.velocity.x *= drag;
      body.velocity.z *= drag;
    }

    // Hood smoke / steam while wrecked (skip when culled)
    car.smokeSpawnAccum += dt;
    if (car.smokeSpawnAccum >= 0.28) {
      car.smokeSpawnAccum = 0;
      if (rig.root.visible) {
        this.emitHoodSmoke(body, rig.hoodLocalZ, car.wreckTimer > 5.0);
      }
    }

    // Check respawn conditions: after ~14s or stuck upside down > 10s, once > 40m from truck
    const distToTruck = Math.hypot(
      body.position.x - truckPos.x,
      body.position.z - truckPos.z
    );
    const readyToRespawn =
      (car.respawnTimer <= 0 || car.flippedTimer > 10.0) && distToTruck > 40.0;

    if (readyToRespawn) {
      this.respawnTrafficCar(car, truckPos);
      return;
    }

    // If upright and wreck timer finished (and still near truck), gently resume driving
    if (car.wreckTimer <= 0 && car.hp > 0 && isUpright && body.position.y < CAR_CENTER_Y + 0.5) {
      car.state = 'driving';
      car.stuckTimer = 0;
      car.reverseTimer = 0;
      this.retargetNearestRoadNode(car);
    }
  }

  private respawnTrafficCar(car: TrafficCarEntity, truckPos: THREE.Vector3): void {
    const nodes = this.layout.roadNodes ?? [];
    if (nodes.length < 2) return;

    let bestFrom: RoadNode | null = null;
    let bestTo: RoadNode | null = null;
    let bestScore = -Infinity;

    const alpineSlopeMaxX = this.layout.alpine?.enabled ? this.layout.alpine.slopeStartX - 2 : null;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.neighbors.length === 0) continue;
      if (this.isArea51 && node.z < -260) continue;
      if (alpineSlopeMaxX !== null && node.x > alpineSlopeMaxX) continue;
      const distTruck = Math.hypot(node.x - truckPos.x, node.z - truckPos.z);
      if (distTruck < 42) continue;

      const neighbor = this.nodeMap.get(pickRandom(node.neighbors));
      if (!neighbor) continue;
      if (this.isArea51 && neighbor.z < -260) continue;
      if (alpineSlopeMaxX !== null && neighbor.x > alpineSlopeMaxX) continue;
      if (this.isEdgeBlockedByArea51Fence(node, neighbor)) continue;

      // Avoid spawning right on top of another vehicle or inside the Area 51 fence
      const midX = (node.x + neighbor.x) * 0.5;
      const midZ = (node.z + neighbor.z) * 0.5;
      if (this.isPointNearArea51Fence(midX, midZ)) continue;
      if (this.isPointOccupiedByVehicle(midX, midZ, 8.0, car.body)) continue;

      const score = -Math.abs(distTruck - 65) + Math.random() * 12;
      if (score > bestScore) {
        bestScore = score;
        bestFrom = node;
        bestTo = neighbor;
      }
    }

    if (!bestFrom || !bestTo) return;

    this.placeCarOnEdge(car.body, bestFrom, bestTo, 0.35);
    car.prevNodeId = bestFrom.id;
    car.targetNodeId = bestTo.id;
    car.hp = car.maxHp;
    car.state = 'driving';
    car.driverEjected = false;
    car.lastPlayerContactTimer = 0;
    car.wreckTimer = 0;
    car.respawnTimer = 0;
    car.flippedTimer = 0;
    car.stuckTimer = 0;
    car.reverseTimer = 0;
    car.spawnGraceTimer = 1.6;
    car.prevVel.set(car.body.velocity.x, car.body.velocity.y, car.body.velocity.z);
  }

  private retargetNearestRoadNode(car: TrafficCarEntity): void {
    const nodes = this.layout.roadNodes ?? [];
    if (nodes.length < 2) return;

    let nearest: RoadNode | null = null;
    let nearestDistSq = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (this.isArea51 && n.z < -260) continue;
      const dx = n.x - car.body.position.x;
      const dz = n.z - car.body.position.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = n;
      }
    }
    if (nearest && nearest.neighbors.length > 0) {
      car.prevNodeId = nearest.id;
      car.targetNodeId = pickRandom(nearest.neighbors);
    }
  }

  private updateDrivingTrafficCar(
    car: TrafficCarEntity,
    dt: number,
    truckPos: THREE.Vector3,
    isGrounded: boolean
  ): void {
    const { body } = car;
    const prevNode = this.nodeMap.get(car.prevNodeId);
    const targetNode = this.nodeMap.get(car.targetNodeId);

    if (!targetNode) {
      this.retargetNearestRoadNode(car);
      return;
    }

    // Compute road segment direction & left-hand lane offset
    let segDirX = targetNode.x - (prevNode ? prevNode.x : body.position.x);
    let segDirZ = targetNode.z - (prevNode ? prevNode.z : body.position.z);
    const segLen = Math.hypot(segDirX, segDirZ);
    if (segLen > 0.01) {
      segDirX /= segLen;
      segDirZ /= segLen;
    } else {
      segDirX = this.tmpForwardXZ.x;
      segDirZ = this.tmpForwardXZ.z;
    }
    const laneLeftX = segDirZ * LANE_OFFSET;
    const laneLeftZ = -segDirX * LANE_OFFSET;

    const targetLaneX = targetNode.x + laneLeftX;
    const targetLaneZ = targetNode.z + laneLeftZ;

    // Advance to next node when arriving within ~6m
    const distToTargetNode = Math.hypot(
      targetNode.x - body.position.x,
      targetNode.z - body.position.z
    );
    const distToTargetLane = Math.hypot(
      targetLaneX - body.position.x,
      targetLaneZ - body.position.z
    );

    if (distToTargetLane < 6.0 || distToTargetNode < 6.0) {
      const nextId = this.chooseNextRoadNode(car.prevNodeId, targetNode);
      car.prevNodeId = targetNode.id;
      car.targetNodeId = nextId;
    }

    // Compute carrot point along current lane so cars stay neatly in their lane
    let aimX = targetLaneX;
    let aimZ = targetLaneZ;
    if (prevNode && segLen > 2.0) {
      const startLaneX = prevNode.x + laneLeftX;
      const startLaneZ = prevNode.z + laneLeftZ;
      const relX = body.position.x - startLaneX;
      const relZ = body.position.z - startLaneZ;
      const along = THREE.MathUtils.clamp(relX * segDirX + relZ * segDirZ, 0, segLen);
      const lookAhead = Math.min(along + 8.5, segLen);
      aimX = startLaneX + segDirX * lookAhead;
      aimZ = startLaneZ + segDirZ * lookAhead;
    }

    // Keep Alpine traffic strictly on village roads off the mountain slope
    const alpineSlopeMaxX = this.layout.alpine?.enabled ? this.layout.alpine.slopeStartX - 2 : null;
    if (alpineSlopeMaxX !== null) {
      if (aimX > alpineSlopeMaxX) {
        aimX = alpineSlopeMaxX;
      }
      if (isGrounded && body.position.x > alpineSlopeMaxX) {
        body.position.x = alpineSlopeMaxX;
        if (body.velocity.x > 0) body.velocity.x = 0;
      }
    }

    const toAimX = aimX - body.position.x;
    const toAimZ = aimZ - body.position.z;
    const toAimLen = Math.hypot(toAimX, toAimZ) || 1;
    const dirToAimX = toAimX / toAimLen;
    const dirToAimZ = toAimZ / toAimLen;

    // Exact signed yaw error (positive = turn left, negative = turn right)
    const crossY = this.tmpForwardXZ.z * dirToAimX - this.tmpForwardXZ.x * dirToAimZ;
    const dot = this.tmpForwardXZ.x * dirToAimX + this.tmpForwardXZ.z * dirToAimZ;
    const yawError = Math.atan2(crossY, dot);

    // Obstacle awareness: check truck & vehicles directly in this lane within 10m
    const obstacle = this.detectForwardObstacle(body, truckPos, 10.0, 1.15);
    let desiredSpeed = car.cruiseSpeed;

    // Corner speed tapering
    const turnSlowdown = THREE.MathUtils.clamp(1.0 - Math.abs(yawError) * 0.45, 0.45, 1.0);
    desiredSpeed *= turnSlowdown;

    if (obstacle.blocked) {
      if (obstacle.distance < 4.5) {
        desiredSpeed = 0;
      } else {
        const factor = THREE.MathUtils.clamp((obstacle.distance - 4.5) / 5.5, 0, 1);
        desiredSpeed = Math.min(desiredSpeed, car.cruiseSpeed * factor);
      }

      // Honk ONLY when blocked by the player's bin truck (or right next to the player), never offscreen!
      if (car.hornCooldown <= 0 && obstacle.distance < 9.0 && obstacle.isTruck) {
        car.hornCooldown = 3.2 + Math.random() * 2.5;
        car.headlightFlashTimer = 0.65;
        this.triggerCarHorn(body, truckPos, getHornStyleForVehicle(car.style));
      }
    }

    // Stuck recovery if wedged against an obstacle (not just politely waiting in traffic)
    const horizSpeed = Math.hypot(body.velocity.x, body.velocity.z);
    if (!obstacle.blocked && horizSpeed < 0.7 && desiredSpeed > 2.0) {
      car.stuckTimer += dt;
      if (car.stuckTimer > 3.2) {
        car.stuckTimer = 0;
        car.reverseTimer = 1.1;
        car.reverseSteerDir = yawError >= 0 ? -1 : 1;
      }
    } else {
      car.stuckTimer = Math.max(0, car.stuckTimer - dt * 1.5);
    }

    let forwardSpeed =
      body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
    let lateralSpeed =
      body.velocity.x * this.tmpRightXZ.x + body.velocity.z * this.tmpRightXZ.z;

    if (isGrounded) {
      let targetYawRate = 0;
      if (car.reverseTimer > 0) {
        car.reverseTimer = Math.max(0, car.reverseTimer - dt);
        const revTarget = -3.8;
        forwardSpeed += THREE.MathUtils.clamp(revTarget - forwardSpeed, -9 * dt, 9 * dt);
        targetYawRate = car.reverseSteerDir * 1.3;
      } else {
        const accel = forwardSpeed < desiredSpeed ? 6.5 : 14.0;
        forwardSpeed += THREE.MathUtils.clamp(
          desiredSpeed - forwardSpeed,
          -accel * dt,
          accel * dt
        );
        const speedFactor = THREE.MathUtils.smoothstep(Math.abs(forwardSpeed), 0.15, 2.5);
        targetYawRate = THREE.MathUtils.clamp(yawError * 3.0, -2.3, 2.3) * speedFactor;
      }

      lateralSpeed *= Math.exp(-8.5 * dt);
      body.velocity.x =
        this.tmpForwardXZ.x * forwardSpeed + this.tmpRightXZ.x * lateralSpeed;
      body.velocity.z =
        this.tmpForwardXZ.z * forwardSpeed + this.tmpRightXZ.z * lateralSpeed;

      const yawBlend = 1 - Math.exp(-9.0 * dt);
      body.angularVelocity.y += (targetYawRate - body.angularVelocity.y) * yawBlend;

      // Gentle upright stabilization ONLY while upright & driving
      this.applyUprightStabilization(body, dt, 10.0, 4.0);
    }

    // Visual steering & wheel rotation (applied via shared instanced wheel renderer)
    const targetVisualSteer = THREE.MathUtils.clamp(yawError * 0.55, -0.45, 0.45);
    car.currentSteer += (targetVisualSteer - car.currentSteer) * (1 - Math.exp(-10 * dt));
    car.wheelSpin += (forwardSpeed / WHEEL_RADIUS) * dt;
  }

  private detectForwardObstacle(
    selfBody: CANNON.Body,
    truckPos: THREE.Vector3,
    maxDist: number,
    halfWidth: number
  ): { blocked: boolean; distance: number; isTruck: boolean } {
    let blocked = false;
    let closest = maxDist;
    let isTruck = false;

    const checkPoint = (px: number, pz: number, radiusPad: number, truckFlag: boolean): void => {
      const dx = px - selfBody.position.x;
      const dz = pz - selfBody.position.z;
      const fwd = dx * this.tmpForwardXZ.x + dz * this.tmpForwardXZ.z;
      if (fwd <= 1.2 || fwd >= closest + radiusPad) return;
      const lat = Math.abs(dx * this.tmpRightXZ.x + dz * this.tmpRightXZ.z);
      if (lat < halfWidth + radiusPad * 0.55) {
        const effDist = Math.max(0, fwd - radiusPad);
        if (effDist < closest) {
          closest = effDist;
          blocked = true;
          isTruck = truckFlag;
        }
      }
    };

    checkPoint(truckPos.x, truckPos.z, 1.8, true);

    for (let i = 0; i < this.trafficCars.length; i++) {
      if (this.trafficCars[i].grabbable.isInHopper) continue;
      const other = this.trafficCars[i].body;
      if (other === selfBody) continue;
      checkPoint(other.position.x, other.position.z, 1.0, false);
    }
    for (let i = 0; i < this.policeCars.length; i++) {
      if (this.policeCars[i].grabbable.isInHopper) continue;
      const other = this.policeCars[i].body;
      if (other === selfBody) continue;
      checkPoint(other.position.x, other.position.z, 1.0, false);
    }
    for (let i = 0; i < this.parkedCars.length; i++) {
      if (this.parkedCars[i].grabbable.isInHopper) continue;
      const other = this.parkedCars[i].body;
      if (other === selfBody) continue;
      // Only treat kerb-parked cars as obstacles if knocked into the active travel lane
      const dx = other.position.x - selfBody.position.x;
      const dz = other.position.z - selfBody.position.z;
      const lat = Math.abs(dx * this.tmpRightXZ.x + dz * this.tmpRightXZ.z);
      if (lat < 1.25) {
        checkPoint(other.position.x, other.position.z, 0.9, false);
      }
    }

    return { blocked, distance: closest, isTruck };
  }

  // =========================================================================
  // 3. Police Cruisers at High Menace Level
  // =========================================================================
  private isCruiserPursuing(cruiser: PoliceCruiserEntity): boolean {
    return (
      !cruiser.disabled &&
      !cruiser.driverless &&
      !cruiser.disengaging &&
      cruiser.id !== this.playerControlledVehicleId &&
      !cruiser.grabbable.isInHopper &&
      !cruiser.grabbable.mesh.userData.blackHoleAbsorbed
    );
  }

  private turnOffCruiserSirenVisuals(cruiser: PoliceCruiserEntity): void {
    const { rig } = cruiser;
    if (rig.redBeaconMat) rig.redBeaconMat.emissiveIntensity = 0.05;
    if (rig.blueBeaconMat) rig.blueBeaconMat.emissiveIntensity = 0.05;
    if (rig.redHaloMesh) rig.redHaloMesh.visible = false;
    if (rig.blueHaloMesh) rig.blueHaloMesh.visible = false;
  }

  private breakCruiserSiren(cruiser: PoliceCruiserEntity, shout = true): void {
    if (cruiser.sirenBroken) return;
    cruiser.sirenBroken = true;
    this.turnOffCruiserSirenVisuals(cruiser);

    const { body, rig } = cruiser;
    this.emitHoodSmoke(body, rig.hoodLocalZ, true);
    this.emitRoofSparks(body, 12);

    const sirenPos = new THREE.Vector3(body.position.x, body.position.y + 1.05, body.position.z);
    this.emitSmokePuff(sirenPos, true);
    this.callbacks.onPoliceSirenBroken?.(sirenPos);

    if (shout) {
      this.policeSpeak(
        cruiser,
        this.isArea51 ? 'CLASSIFIED STROBE ARRAY DAMAGED!' : "MY SIREN! IT'S BUSTED!",
        3.8,
        true
      );
    }
  }

  private hasActiveNonDisabledCruiser(): boolean {
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (
        !c.disabled &&
        !c.driverless &&
        c.id !== this.playerControlledVehicleId &&
        !c.grabbable.mesh.userData.blackHoleAbsorbed &&
        !c.grabbable.isInHopper
      ) {
        return true;
      }
    }
    return false;
  }

  private isPoliceForceExhausted(): boolean {
    return (
      this.cruisersDispatchedTotal >= this.totalCruiserBudget &&
      !this.hasActiveNonDisabledCruiser() &&
      this.activeOfficerIds.size === 0
    );
  }

  private checkPoliceForceExhausted(): void {
    if (this.policeForceExhaustedNotified) return;
    if (this.isPoliceForceExhausted()) {
      this.policeForceExhaustedNotified = true;
      this.callbacks.onPoliceForceExhausted?.();
    }
  }

  private markCruiserNeutralized(cruiser: PoliceCruiserEntity): void {
    if (cruiser.neutralizedCounted) return;
    cruiser.neutralizedCounted = true;
    this.cruisersNeutralized = Math.min(this.totalCruiserBudget, this.cruisersNeutralized + 1);
    this.checkPoliceForceExhausted();
  }

  private disableCruiser(cruiser: PoliceCruiserEntity, quote: string): void {
    if (cruiser.disabled) return;
    cruiser.hp = 0;
    cruiser.driveHp = 0;
    cruiser.disabled = true;
    cruiser.pinTimer = 0;
    cruiser.wreckCleanupTimer = Math.max(cruiser.wreckCleanupTimer, 22.0);
    if (!cruiser.sirenBroken) {
      this.breakCruiserSiren(cruiser, false);
    } else {
      this.turnOffCruiserSirenVisuals(cruiser);
    }
    this.emitHoodSmoke(cruiser.body, cruiser.rig.hoodLocalZ, true);
    this.emitRoofSparks(cruiser.body, 8);
    this.policeSpeak(cruiser, quote, 3.8, true);
    this.markCruiserNeutralized(cruiser);
    this.checkAllCruisersNeutralized('disabled');
  }

  private checkAllCruisersNeutralized(reason: 'disabled' | 'officers_binned'): void {
    if (!this.hadActivePursuit || this.policeCars.length === 0) return;
    for (let i = 0; i < this.policeCars.length; i++) {
      if (this.isCruiserPursuing(this.policeCars[i])) {
        return;
      }
    }
    this.hadActivePursuit = false;
    this.evadeTimer = 0;
    this.policeDispatchCooldown = 25.0;
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (c.disabled || c.driverless) {
        c.wreckCleanupTimer = Math.max(c.wreckCleanupTimer, 18.0);
      }
    }
    this.callbacks.onPolicePursuitEnded?.(reason);
  }

  private updatePoliceDispatch(menace: number, truckPos: THREE.Vector3): void {
    // If menace drops below 45, disengage all police cruisers
    if (menace < 45) {
      for (let i = 0; i < this.policeCars.length; i++) {
        this.policeCars[i].disengaging = true;
      }
      this.hadActivePursuit = false;
      this.evadeTimer = 0;
      return;
    }

    // Never dispatch Earth security cruisers onto the isolated Alien Planet (z < -260)!
    if (this.isArea51 && truckPos.z < -260) {
      return;
    }

    // Respect cooldown after evading or neutralizing all police cruisers
    if (this.policeDispatchCooldown > 0) {
      return;
    }

    // If menace rises back >= 65 while an intact cruiser is still disengaging, re-engage it!
    if (menace >= 65) {
      let reengagedAny = false;
      let firstReengaged: PoliceCruiserEntity | null = null;
      for (let i = 0; i < this.policeCars.length; i++) {
        const c = this.policeCars[i];
        if (c.disengaging && !c.disabled && !c.driverless) {
          c.disengaging = false;
          c.disengageTimer = 0;
          reengagedAny = true;
          if (!firstReengaged) firstReengaged = c;
        }
      }
      if (reengagedAny && firstReengaged) {
        this.hadActivePursuit = true;
        this.evadeTimer = 0;
        this.callbacks.onPoliceDispatched?.(this.getPoliceCount());
        this.policeSpeak(
          firstReengaged,
          this.isArea51
            ? 'AGENT K TO BASE: ROGUE BIN TRUCK IN SECTOR 51!'
            : 'STOP THE BIN TRUCK!',
          4.0,
          true
        );
      }
    }

    const activeCount = this.getPoliceCount();
    const desiredCount = this.isArea51
      ? menace >= 85
        ? 3
        : menace >= 65
          ? 2
          : menace >= 55
            ? 1
            : activeCount
      : menace >= 85
        ? 2
        : menace >= 65
          ? 1
          : activeCount;
    const maxCruiserBodies = this.isArea51 ? 6 : 4;
    while (
      this.getPoliceCount() < desiredCount &&
      this.cruisersDispatchedTotal < this.totalCruiserBudget
    ) {
      // Keep total cruiser/wreck bodies bounded
      if (this.policeCars.length >= maxCruiserBodies) {
        const wreckIdx = this.policeCars.findIndex(
          (c) => (c.disabled || c.driverless) && !c.grabbable.isInHopper
        );
        if (wreckIdx !== -1) {
          this.despawnPoliceCruiser(wreckIdx);
        }
      }
      const cruiser = this.spawnPoliceCruiser(truckPos);
      if (!cruiser) break;
      this.policeCars.push(cruiser);
      this.hadActivePursuit = true;
      this.evadeTimer = 0;
      const count = this.getPoliceCount();
      this.callbacks.onPoliceDispatched?.(count);
      const introQuote = this.isArea51
        ? cruiser.isHumvee
          ? 'ARMORED SECURITY HUMVEE DEPLOYED! TURRETS HOT!'
          : count === 1
            ? 'AGENT K TO BASE: ROGUE BIN TRUCK IN SECTOR 51!'
            : 'MIB BACKUP ON INTERCEPT! NOTHING TO SEE HERE!'
        : count === 1
          ? 'STOP THE BIN TRUCK!'
          : 'BACKUP HAS ARRIVED! PULL OVER!';
      this.policeSpeak(cruiser, introQuote, 4.0, true);
    }
  }

  private spawnPoliceCruiser(truckPos: THREE.Vector3): PoliceCruiserEntity | null {
    if (this.cruisersDispatchedTotal >= this.totalCruiserBudget) {
      return null;
    }
    const nodes = this.layout.roadNodes ?? [];

    let spawnX = truckPos.x + 65;
    let spawnZ = truckPos.z;
    let aimX = truckPos.x;
    let aimZ = truckPos.z;

    if (nodes.length > 0) {
      let bestNode: RoadNode | null = null;
      let bestScore = -Infinity;

      const alpineSlopeMaxX = this.layout.alpine?.enabled ? this.layout.alpine.slopeStartX - 2 : null;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (this.isArea51 && n.z < -260) continue;
        if (alpineSlopeMaxX !== null && n.x > alpineSlopeMaxX) continue;
        const distTruck = Math.hypot(n.x - truckPos.x, n.z - truckPos.z);

        // Prefer nodes 55-85m away from the truck
        let score = 0;
        if (distTruck >= 55 && distTruck <= 85) {
          score = 100 - Math.abs(distTruck - 68);
        } else {
          score = 50 - Math.abs(distTruck - 68);
        }

        // Penalize spawning close to existing police cruisers
        for (let p = 0; p < this.policeCars.length; p++) {
          const pc = this.policeCars[p].body;
          const dPolice = Math.hypot(n.x - pc.position.x, n.z - pc.position.z);
          if (dPolice < 22) score -= 45;
        }

        if (this.isPointOccupiedByVehicle(n.x, n.z, 6.0, null)) {
          score -= 60;
        }
        if (this.isPointNearArea51Fence(n.x, n.z)) {
          score -= 140;
        }
        if (this.isArea51 && this.layout.area51) {
          const fenceZ = this.layout.area51.securityFenceZ;
          const sameSide = (n.z < fenceZ) === (truckPos.z < fenceZ);
          if (sameSide) score += 25;
        }

        if (score > bestScore) {
          bestScore = score;
          bestNode = n;
        }
      }

      if (bestNode) {
        spawnX = bestNode.x;
        spawnZ = bestNode.z;
        // Face along the neighbor heading closest to the truck
        let bestDot = -2;
        const toTruckX = truckPos.x - spawnX;
        const toTruckZ = truckPos.z - spawnZ;
        const toTruckLen = Math.hypot(toTruckX, toTruckZ) || 1;
        for (const nId of bestNode.neighbors) {
          const nb = this.nodeMap.get(nId);
          if (!nb) continue;
          const dx = nb.x - spawnX;
          const dz = nb.z - spawnZ;
          const len = Math.hypot(dx, dz) || 1;
          const dot = (dx / len) * (toTruckX / toTruckLen) + (dz / len) * (toTruckZ / toTruckLen);
          if (dot > bestDot) {
            bestDot = dot;
            aimX = nb.x;
            aimZ = nb.z;
          }
        }
      }
    } else {
      const bound = Math.max(30, this.layout.worldHalfExtent - 10);
      spawnX = THREE.MathUtils.clamp(truckPos.x + (truckPos.x > 0 ? -60 : 60), -bound, bound);
      spawnZ = THREE.MathUtils.clamp(truckPos.z + (truckPos.z > 0 ? -40 : 40), -bound, bound);
    }

    const dirX = aimX - spawnX;
    const dirZ = aimZ - spawnZ;
    const len = Math.hypot(dirX, dirZ) || 1;
    const unitDirX = dirX / len;
    const unitDirZ = dirZ / len;
    const yaw = Math.atan2(-unitDirX, -unitDirZ);

    // Offset cruiser into the left-hand lane along its departure heading
    if (nodes.length > 0) {
      spawnX += unitDirZ * LANE_OFFSET;
      spawnZ += -unitDirX * LANE_OFFSET;
    }

    const nextCounter = ++this.policeIdCounter;
    const isHumvee = this.isArea51 && nextCounter % 2 === 0;
    const rig = this.acquirePoliceRig(isHumvee);
    this.resetPooledPoliceRig(rig);
    rig.root.visible = true;
    this.scene.add(rig.root);

    const body = createVehicleBody(
      'police',
      isHumvee ? 1850 : 1450,
      this.vehicleMaterial,
      0.24,
      0.65,
      false
    );
    body.position.set(spawnX, CAR_CENTER_Y, spawnZ);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    body.velocity.set(unitDirX * 8.0, 0, unitDirZ * 8.0);
    this.world.addBody(body);

    const policeId = `police_cruiser_${nextCounter}`;
    const cruiserLabel = isHumvee
      ? 'Armored Security Humvee'
      : this.isArea51
        ? 'MIB Interceptor'
        : 'Police Cruiser';
    const grabbable: GrabbableEntity = {
      id: policeId,
      kind: 'vehicle',
      label: cruiserLabel,
      body,
      mesh: rig.root,
      mass: body.mass,
      hopperFillValue: 0,
      cashValue: 0,
      menaceValue: 12,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0.2,
    };

    const cruiser: PoliceCruiserEntity = {
      id: policeId,
      isHumvee,
      body,
      rig,
      grabbable,
      pendingImpacts: [],
      prevVel: new THREE.Vector3(body.velocity.x, body.velocity.y, body.velocity.z),
      spawnGraceTimer: 1.5,
      crashCooldown: 0,
      damageCooldown: 0,
      weaponCooldown: 2.0 + Math.random() * 1.2,
      hp: isHumvee ? 4 : 3,
      driveHp: isHumvee ? 105 : getVehicleMaxHp('police'),
      driveMaxHp: isHumvee ? 105 : getVehicleMaxHp('police'),
      sirenBroken: false,
      disabled: false,
      driverless: false,
      neutralizedCounted: false,
      deployedOfficerIds: [],
      wreckCleanupTimer: 0,
      topSpeed: isHumvee ? 15.2 : 15.6 + (nextCounter % 2) * 1.1, // ~15.2-16.7 m/s (slower than truck's 18 m/s)
      currentSteer: 0,
      wheelSpin: 0,
      stunTimer: 0,
      flippedTimer: 0,
      stuckTimer: 0,
      reverseTimer: 0,
      reverseSteerDir: 1,
      backoffTimer: 0,
      disengaging: false,
      disengageTimer: 0,
      strobePhase: Math.random() * Math.PI * 2,
      speakCooldown: 4.5 + Math.random() * 3.0,
      officerDeployCooldown: 2.0,
      pinTimer: 0,
      activeBubble: null,
      smokeSpawnAccum: 0,
    };

    grabbable.onGrabStart = () => {
      grabbable.isGrabbed = true;
      body.wakeUp();
      cruiser.stunTimer = Math.max(cruiser.stunTimer, 6.0);
      cruiser.pinTimer = 0;
    };
    grabbable.onGrabEnd = () => {
      grabbable.isGrabbed = false;
      body.wakeUp();
      cruiser.stunTimer = Math.max(cruiser.stunTimer, 3.5);
    };
    grabbable.onHoppered = () => {
      grabbable.isInHopper = true;
      cruiser.disabled = true;
      cruiser.sirenBroken = true;
      cruiser.hp = 0;
      cruiser.driveHp = 0;
      cruiser.pinTimer = 0;
      this.turnOffCruiserSirenVisuals(cruiser);
      this.markCruiserNeutralized(cruiser);
      this.checkAllCruisersNeutralized('disabled');
    };

    body.addEventListener('collide', (event: CollideEventLike) => {
      const otherGroup = event.body ? event.body.collisionFilterGroup : 0;
      if (otherGroup === COLLISION_GROUPS.GROUND) return;
      const impactSpeed = event.contact
        ? Math.abs(event.contact.getImpactVelocityAlongNormal())
        : 0;
      if (impactSpeed > 2.2) {
        cruiser.pendingImpacts.push({ otherGroup, otherBody: event.body, impactSpeed });
      }
    });

    this.cruisersDispatchedTotal++;
    this.syncMeshToBody(rig.root, body);
    return cruiser;
  }

  private despawnPoliceCruiser(index: number, fromClear = false): void {
    const cruiser = this.policeCars[index];
    this.world.removeBody(cruiser.body);
    this.policeCars.splice(index, 1);

    if (!cruiser.grabbable.isInHopper) {
      if (cruiser.rig.root.parent) {
        cruiser.rig.root.parent.remove(cruiser.rig.root);
      }
      this.resetPooledPoliceRig(cruiser.rig);
      if (this.policeRigPool.length < 4) {
        this.policeRigPool.push(cruiser.rig);
      }
    }

    if (!fromClear) {
      this.checkPoliceForceExhausted();
    }
  }

  private policeSpeak(
    cruiser: PoliceCruiserEntity,
    text: string,
    duration = 3.4,
    force = false
  ): void {
    if (!force && cruiser.speakCooldown > 0) return;
    cruiser.speakCooldown = 6.5 + Math.random() * 4.0;

    const bubble: SpeechBubbleSource = {
      id: `police_bubble_${++this.bubbleCounter}`,
      text,
      worldPos: new THREE.Vector3(
        cruiser.body.position.x,
        cruiser.body.position.y + 2.2,
        cruiser.body.position.z
      ),
      mood: 'police',
      ttl: duration,
      maxTtl: duration,
    };
    cruiser.activeBubble = bubble;
    this.callbacks.onPoliceSpeak?.(bubble);
  }

  private tryDeployOfficer(
    cruiser: PoliceCruiserEntity,
    truckPos: THREE.Vector3,
    fromWreck: boolean
  ): void {
    if (
      cruiser.officerDeployCooldown > 0 ||
      cruiser.disengaging ||
      cruiser.disabled ||
      cruiser.driverless
    ) {
      return;
    }
    cruiser.officerDeployCooldown = 25.0;

    // Pick side door facing away from obstacles / slightly toward the truck
    this.extractBasis(cruiser.body);
    const toTruckX = truckPos.x - cruiser.body.position.x;
    const toTruckZ = truckPos.z - cruiser.body.position.z;
    const sideDot = toTruckX * this.tmpRightXZ.x + toTruckZ * this.tmpRightXZ.z;
    const sideSign = sideDot >= 0 ? 1 : -1;
    const doorPos = this.computeDoorWorldPos(cruiser.body, sideSign * 1.6);

    const officerId = this.callbacks.onOfficerDeploy?.(
      doorPos,
      truckPos.clone(),
      this.isArea51 ? 'Agent M.I.B.' : undefined
    );
    if (typeof officerId === 'string' && officerId.length > 0) {
      cruiser.deployedOfficerIds.push(officerId);
      this.activeOfficerIds.add(officerId);
    }
    this.policeSpeak(
      cruiser,
      this.isArea51
        ? fromWreck
          ? 'AGENT M.I.B. DEPLOYING ON FOOT!'
          : 'AGENT M.I.B. ON FOOT! PREPARE FOR NEURALYZATION!'
        : fromWreck
          ? 'BAILING OUT! FOOT PURSUIT!'
          : 'OFFICER ON FOOT! HOLD IT!',
      3.4,
      true
    );
  }

  private updatePoliceCruisers(
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckSpeedKmh: number,
    menace: number,
    isMechOrArrested: boolean,
    isPlayerOnFoot: boolean
  ): void {
    for (let i = this.policeCars.length - 1; i >= 0; i--) {
      const cruiser = this.policeCars[i];
      const { body, rig } = cruiser;

      if (cruiser.grabbable.mesh.userData.blackHoleAbsorbed || cruiser.grabbable.isInHopper) {
        cruiser.pinTimer = 0;
        if (!cruiser.disabled || !cruiser.neutralizedCounted) {
          cruiser.disabled = true;
          cruiser.sirenBroken = true;
          cruiser.hp = 0;
          cruiser.driveHp = 0;
          this.turnOffCruiserSirenVisuals(cruiser);
          this.markCruiserNeutralized(cruiser);
          this.checkAllCruisersNeutralized('disabled');
        }
        continue;
      }

      if (cruiser.id === this.playerControlledVehicleId) {
        cruiser.pendingImpacts.length = 0;
        cruiser.pinTimer = 0;
        cruiser.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
        this.extractBasis(body);
        const fwdSpeed =
          body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
        cruiser.wheelSpin += (fwdSpeed / WHEEL_RADIUS) * dt;
        const targetSteer = THREE.MathUtils.clamp(
          body.angularVelocity.y * 0.22 * (fwdSpeed >= -0.2 ? 1 : -1),
          -0.48,
          0.48
        );
        cruiser.currentSteer += (targetSteer - cruiser.currentSteer) * (1 - Math.exp(-12 * dt));
        continue;
      }

      if (cruiser.grabbable.mesh.userData.blackHolePulled) {
        cruiser.grabbable.mesh.userData.blackHolePulled = false;
        body.wakeUp();
        cruiser.pendingImpacts.length = 0;
        cruiser.pinTimer = 0;
        cruiser.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
        this.syncMeshToBody(rig.root, body);
        continue;
      }

      if (cruiser.spawnGraceTimer > 0) {
        cruiser.spawnGraceTimer = Math.max(0, cruiser.spawnGraceTimer - dt);
      }
      if (cruiser.crashCooldown > 0) {
        cruiser.crashCooldown = Math.max(0, cruiser.crashCooldown - dt);
      }
      if (cruiser.damageCooldown > 0) {
        cruiser.damageCooldown = Math.max(0, cruiser.damageCooldown - dt);
      }
      if (cruiser.weaponCooldown > 0) {
        cruiser.weaponCooldown = Math.max(0, cruiser.weaponCooldown - dt);
      }
      if (cruiser.speakCooldown > 0) {
        cruiser.speakCooldown = Math.max(0, cruiser.speakCooldown - dt);
      }
      if (cruiser.officerDeployCooldown > 0) {
        cruiser.officerDeployCooldown = Math.max(0, cruiser.officerDeployCooldown - dt);
      }
      if (cruiser.backoffTimer > 0) {
        cruiser.backoffTimer = Math.max(0, cruiser.backoffTimer - dt);
      }

      this.extractBasis(body);
      const isUpright = this.tmpUp.y > 0.45;
      const isGrounded = body.position.y < CAR_CENTER_Y + 0.7 && isUpright;
      const distToTruck = Math.hypot(
        truckPos.x - body.position.x,
        truckPos.z - body.position.z
      );

      // Deep ocean submersion check: ruin cruiser & eject officer to swim back to shore!
      const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
      const inDeepOcean = Boolean(water?.inWater && water.isOcean && water.depth > 1.35);

      if (inDeepOcean) {
        const waterDrag = Math.exp(-4.2 * dt);
        body.velocity.x *= waterDrag;
        body.velocity.z *= waterDrag;
        body.angularVelocity.x *= waterDrag;
        body.angularVelocity.y *= waterDrag;
        body.angularVelocity.z *= waterDrag;
        if (body.velocity.y < -1.8) {
          body.velocity.y = -1.8;
        }

        if (!cruiser.disabled) {
          cruiser.disabled = true;
          cruiser.sirenBroken = true;
          cruiser.hp = 0;
          cruiser.driveHp = 0;
          cruiser.pinTimer = 0;
          cruiser.wreckCleanupTimer = Math.max(cruiser.wreckCleanupTimer, 22.0);
          body.velocity.x = 0;
          body.velocity.z = 0;
          this.turnOffCruiserSirenVisuals(cruiser);

          const pos = new THREE.Vector3(
            body.position.x,
            Math.max(body.position.y + 1.0, (water?.surfaceY ?? 0.05) + 0.4),
            body.position.z
          );
          this.emitRoofSparks(body, 10);
          this.emitHoodSmoke(body, rig.hoodLocalZ, false);
          this.emitHoodSmoke(body, rig.hoodLocalZ, true);
          this.emitSmokePuff(pos, false);
          this.emitSmokePuff(pos, false);
          this.callbacks.onPoliceSirenBroken?.(pos);
          this.policeSpeak(cruiser, 'ENGINE FLOODED! ABANDON CRUISER!', 4.2, true);

          if (!cruiser.driverless) {
            cruiser.driverless = true;
            const ejectPos = this.computeDoorWorldPos(body, -1.6);
            ejectPos.y = Math.max((water?.surfaceY ?? 0.05) + 0.35, body.position.y + 0.65);
            const officerId = this.callbacks.onOfficerDeploy?.(
              ejectPos,
              truckPos.clone(),
              this.isArea51 ? 'Agent M.I.B.' : undefined
            );
            if (typeof officerId === 'string' && officerId.length > 0) {
              cruiser.deployedOfficerIds.push(officerId);
              this.activeOfficerIds.add(officerId);
            }
          }

          this.markCruiserNeutralized(cruiser);
          this.checkAllCruisersNeutralized('disabled');
        }
      }

      // Update roof lightbar strobe & additive glow halos (pooled PointLights updated separately!)
      cruiser.strobePhase += dt * 16.0;
      if (rig.redBeaconMat && rig.blueBeaconMat) {
        if (cruiser.sirenBroken || cruiser.disabled || cruiser.driverless) {
          rig.redBeaconMat.emissiveIntensity = 0.05;
          rig.blueBeaconMat.emissiveIntensity = 0.05;
          if (rig.redHaloMesh) rig.redHaloMesh.visible = false;
          if (rig.blueHaloMesh) rig.blueHaloMesh.visible = false;
        } else if (cruiser.disengaging) {
          rig.redBeaconMat.emissiveIntensity = 0.2;
          rig.blueBeaconMat.emissiveIntensity = 0.2;
          if (rig.redHaloMesh) rig.redHaloMesh.visible = false;
          if (rig.blueHaloMesh) rig.blueHaloMesh.visible = false;
        } else {
          const redActive = Math.sin(cruiser.strobePhase) >= 0;
          const pulse = 0.55 + 0.45 * Math.abs(Math.sin(cruiser.strobePhase * 2.0));
          const litEmissive = 2.4 + 1.0 * Math.abs(Math.sin(cruiser.strobePhase * 2.0));
          rig.redBeaconMat.emissiveIntensity = redActive ? litEmissive : 0.18;
          rig.blueBeaconMat.emissiveIntensity = redActive ? 0.18 : litEmissive;
          const haloScale = 0.85 + 0.35 * pulse;
          if (rig.redHaloMesh) {
            rig.redHaloMesh.visible = redActive;
            rig.redHaloMesh.scale.setScalar(haloScale);
          }
          if (rig.blueHaloMesh) {
            rig.blueHaloMesh.visible = !redActive;
            rig.blueHaloMesh.scale.setScalar(haloScale);
          }
        }
      }

      // Hazard blinkers for disabled/driverless cruisers
      const hazardIntensity =
        (cruiser.disabled || cruiser.driverless) &&
        Math.floor(cruiser.strobePhase * 0.35) % 2 === 0
          ? 1.45
          : 0.0;
      for (const m of rig.hazardMats) {
        m.emissiveIntensity = hazardIntensity;
      }

      // Process queued impacts & delta-V
      let maxImpact = 0;
      let hitByTruck = false;
      for (let j = 0; j < cruiser.pendingImpacts.length; j++) {
        const imp = cruiser.pendingImpacts[j];
        if (imp.otherGroup === COLLISION_GROUPS.TRUCK) hitByTruck = true;
        if (imp.impactSpeed > maxImpact) maxImpact = imp.impactSpeed;
      }
      cruiser.pendingImpacts.length = 0;

      const deltaV = Math.hypot(
        body.velocity.x - cruiser.prevVel.x,
        body.velocity.y - cruiser.prevVel.y,
        body.velocity.z - cruiser.prevVel.z
      );
      cruiser.prevVel.set(body.velocity.x, body.velocity.y, body.velocity.z);

      const hardHit =
        cruiser.spawnGraceTimer <= 0 &&
        ((hitByTruck && (maxImpact > 4.2 || deltaV > 4.5)) || deltaV > 6.0);

      if (hardHit) {
        const intensity = THREE.MathUtils.clamp(
          Math.max(maxImpact, deltaV) / 12.0,
          0.35,
          1.0
        );
        if (cruiser.crashCooldown <= 0) {
          cruiser.crashCooldown = 0.55;
          this.callbacks.onVehicleCrash?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z),
            intensity,
            true,
            hitByTruck
          );
          this.emitHoodSmoke(body, rig.hoodLocalZ, true);
        }

        // Cruiser ram damage (hp = 3 -> siren breaks at hp <= 1 -> disabled at hp <= 0)
        if (
          hitByTruck &&
          !cruiser.disabled &&
          cruiser.damageCooldown <= 0 &&
          (maxImpact > 4.5 || deltaV > 4.5)
        ) {
          cruiser.damageCooldown = 0.85;
          cruiser.hp = Math.max(0, cruiser.hp - 1);
          cruiser.driveHp = Math.min(
            cruiser.driveHp,
            Math.round((cruiser.hp / 3) * cruiser.driveMaxHp)
          );
          if (cruiser.hp <= 0) {
            this.disableCruiser(
              cruiser,
              this.isArea51
                ? 'INTERCEPTOR COMPROMISED! CALLING MIB HQ!'
                : 'CRUISER DISABLED! ENGINE FRIED!'
            );
          } else if (cruiser.hp <= 1 && !cruiser.sirenBroken) {
            this.breakCruiserSiren(cruiser, true);
          }
        }

        // Very heavy ram stuns cruiser so player can send cops tumbling!
        if (!cruiser.disabled && !cruiser.driverless && Math.max(maxImpact, deltaV) > 6.5) {
          cruiser.stunTimer = Math.max(cruiser.stunTimer, 4.5);
          this.tryDeployOfficer(cruiser, truckPos, true);
        }
      }

      // Track flipped cruiser (upside down > 4s disables cruiser!)
      if (!isUpright) {
        cruiser.flippedTimer += dt;
        if (cruiser.flippedTimer > 0.9 && !cruiser.disabled && !cruiser.driverless) {
          this.tryDeployOfficer(cruiser, truckPos, true);
        }
        if (cruiser.flippedTimer > 4.0 && !cruiser.disabled) {
          this.disableCruiser(
            cruiser,
            this.isArea51
              ? 'MIB INTERCEPTOR OVERTURNED! NOTHING TO SEE HERE!'
              : 'CRUISER TURTLED! WE ARE OUT!'
          );
        }
      } else {
        cruiser.flippedTimer = Math.max(0, cruiser.flippedTimer - dt * 2);
      }

      // Update active speech bubble TTL & position
      if (cruiser.activeBubble) {
        cruiser.activeBubble.ttl -= dt;
        if (cruiser.activeBubble.ttl <= 0) {
          cruiser.activeBubble = null;
        } else {
          cruiser.activeBubble.worldPos.set(
            body.position.x,
            body.position.y + 2.25,
            body.position.z
          );
        }
      }

      // While hoisted by the Doc-Ock claw, pause AI & despawn so it doesn't fight the arm!
      if (cruiser.grabbable.isGrabbed) {
        cruiser.stunTimer = Math.max(cruiser.stunTimer, 1.0);
        cruiser.pinTimer = 0;
        this.syncMeshToBody(rig.root, body);
        continue;
      }

      // Disabled or driverless wreck: stops pursuing, emits heavy smoke if disabled, then cleans up cleanly
      if (cruiser.disabled || cruiser.driverless) {
        if (body.position.y < CAR_CENTER_Y + 0.75) {
          const drag = Math.exp(-1.65 * dt);
          body.velocity.x *= drag;
          body.velocity.z *= drag;
        }
        if (cruiser.disabled) {
          cruiser.smokeSpawnAccum += dt;
          if (cruiser.smokeSpawnAccum >= 0.16) {
            cruiser.smokeSpawnAccum = 0;
            if (inDeepOcean && water) {
              this.tmpPos.set(body.position.x, water.surfaceY + 0.15, body.position.z);
              this.emitSmokePuff(this.tmpPos, false);
            } else {
              this.emitHoodSmoke(body, rig.hoodLocalZ, true);
            }
          }
        }
        cruiser.wreckCleanupTimer = Math.max(0, cruiser.wreckCleanupTimer - dt);
        if (
          (cruiser.wreckCleanupTimer <= 0 && distToTruck > 38) ||
          (cruiser.wreckCleanupTimer <= 12 && distToTruck > 85)
        ) {
          this.despawnPoliceCruiser(i);
          continue;
        }
        this.syncMeshToBody(rig.root, body);
        continue;
      }

      // Handle disengagement & clean despawn (for intact disengaging cruisers)
      if (cruiser.disengaging) {
        cruiser.disengageTimer += dt;
        if (distToTruck > 68 || cruiser.disengageTimer > 12.0) {
          this.despawnPoliceCruiser(i);
          continue;
        }
      }

      // Light damage smoke if siren is busted (hp === 1)
      if (cruiser.sirenBroken && cruiser.stunTimer <= 0) {
        cruiser.smokeSpawnAccum += dt;
        if (cruiser.smokeSpawnAccum >= 0.42) {
          cruiser.smokeSpawnAccum = 0;
          this.emitHoodSmoke(body, rig.hoodLocalZ, true);
        }
      }

      // Stunned / tumbling physics
      if (cruiser.stunTimer > 0) {
        cruiser.stunTimer = Math.max(0, cruiser.stunTimer - dt);
        if (body.position.y < CAR_CENTER_Y + 0.75) {
          const drag = Math.exp(-1.5 * dt);
          body.velocity.x *= drag;
          body.velocity.z *= drag;
        }
        cruiser.smokeSpawnAccum += dt;
        if (cruiser.smokeSpawnAccum >= 0.25) {
          cruiser.smokeSpawnAccum = 0;
          this.emitHoodSmoke(body, rig.hoodLocalZ, true);
        }
        this.syncMeshToBody(rig.root, body);
        continue;
      }

      // Pursuit / Disengage Steering Target
      let targetX: number;
      let targetZ: number;
      const shoreX = this.layout.ocean?.enabled ? this.layout.ocean.shoreX : null;
      const alpineSlopeMaxX = this.layout.alpine?.enabled ? this.layout.alpine.slopeStartX - 2 : null;
      let waitingAtShoreline = false;
      let waitingAtMountainBase = false;

      if (cruiser.disengaging) {
        // Cruise away from the truck (staying inland away from the ocean & off Alpine slopes!)
        const awayX = body.position.x - truckPos.x;
        const awayZ = body.position.z - truckPos.z;
        const awayLen = Math.hypot(awayX, awayZ) || 1;
        targetX = body.position.x + (awayX / awayLen) * 40;
        targetZ = body.position.z + (awayZ / awayLen) * 40;
        if (shoreX !== null && targetX > shoreX - 2.0) {
          targetX = shoreX - 18.0;
        }
        if (alpineSlopeMaxX !== null && targetX > alpineSlopeMaxX) {
          targetX = alpineSlopeMaxX - 16.0;
        }
      } else {
        // Intercept point slightly ahead of the truck: truckPos + truckVel * 0.6
        const leadX = THREE.MathUtils.clamp(truckVel.x * 0.6, -11, 11);
        const leadZ = THREE.MathUtils.clamp(truckVel.z * 0.6, -11, 11);
        targetX = truckPos.x + leadX;
        targetZ = truckPos.z + leadZ;

        // Deep water avoidance: if player/target is in deep ocean, stop at the waterline instead of drowning!
        const targetWater = this.layout.getWaterDepthAt?.(truckPos.x, truckPos.z);
        const leadWater = this.layout.getWaterDepthAt?.(targetX, targetZ);
        if (
          shoreX !== null &&
          ((targetWater?.isOcean && targetWater.depth > 1.15) ||
            (leadWater?.isOcean && leadWater.depth > 1.15))
        ) {
          targetX = Math.min(targetX, shoreX + 2.5);
          if (targetWater?.isOcean && targetWater.depth > 1.15) {
            waitingAtShoreline = true;
          }
        }

        // Alpine mountain slope stay-off: keep chasing cruisers on village roads (x <= slopeStartX - 2)!
        if (alpineSlopeMaxX !== null && (truckPos.x > alpineSlopeMaxX || targetX > alpineSlopeMaxX)) {
          targetX = Math.min(targetX, alpineSlopeMaxX);
          if (truckPos.x > alpineSlopeMaxX) {
            waitingAtMountainBase = true;
          }
        }

        // Slight flanking separation if 2 police cruisers are close together
        if (this.policeCars.length > 1) {
          for (let otherIdx = 0; otherIdx < this.policeCars.length; otherIdx++) {
            if (otherIdx === i) continue;
            const other = this.policeCars[otherIdx].body;
            const sepX = body.position.x - other.position.x;
            const sepZ = body.position.z - other.position.z;
            const sepDist = Math.hypot(sepX, sepZ);
            if (sepDist > 0.01 && sepDist < 7.0) {
              const push = (7.0 - sepDist) * 1.4;
              targetX += (sepX / sepDist) * push;
              targetZ += (sepZ / sepDist) * push;
            }
          }
        }

        // Re-clamp after flanking separation so cruisers never shove each other into deep water or up the mountain slope
        if (shoreX !== null) {
          const finalTargetWater = this.layout.getWaterDepthAt?.(targetX, targetZ);
          if (waitingAtShoreline || (finalTargetWater?.isOcean && finalTargetWater.depth > 1.15)) {
            targetX = Math.min(targetX, shoreX + 2.5);
          }
        }
        if (alpineSlopeMaxX !== null && targetX > alpineSlopeMaxX) {
          targetX = alpineSlopeMaxX;
        }
      }

      const toTargetX = targetX - body.position.x;
      const toTargetZ = targetZ - body.position.z;
      const toTargetLen = Math.hypot(toTargetX, toTargetZ) || 1;
      let dirX = toTargetX / toTargetLen;
      let dirZ = toTargetZ / toTargetLen;

      // Cast 3 lightweight 2D forward whiskers (center, left 35 deg, right 35 deg, length 14m)
      // against houses & civic buildings so Police Cruisers steer AROUND houses instead of plowing through them!
      const bx = body.position.x;
      const bz = body.position.z;
      const fwdX = this.tmpForwardXZ.x;
      const fwdZ = this.tmpForwardXZ.z;
      const rightX = this.tmpRightXZ.x;
      const rightZ = this.tmpRightXZ.z;

      const leftWhiskerX = fwdX * POLICE_WHISKER_COS - rightX * POLICE_WHISKER_SIN;
      const leftWhiskerZ = fwdZ * POLICE_WHISKER_COS - rightZ * POLICE_WHISKER_SIN;
      const rightWhiskerX = fwdX * POLICE_WHISKER_COS + rightX * POLICE_WHISKER_SIN;
      const rightWhiskerZ = fwdZ * POLICE_WHISKER_COS + rightZ * POLICE_WHISKER_SIN;

      const centerHit = this.castBuildingWhisker(bx, bz, fwdX, fwdZ, POLICE_WHISKER_LEN);
      const targetHit = this.castBuildingWhisker(
        bx,
        bz,
        dirX,
        dirZ,
        Math.min(POLICE_WHISKER_LEN, toTargetLen)
      );
      const buildingAhead = centerHit < POLICE_WHISKER_LEN || targetHit < Math.min(POLICE_WHISKER_LEN, toTargetLen);

      if (buildingAhead) {
        const leftHit = this.castBuildingWhisker(
          bx,
          bz,
          leftWhiskerX,
          leftWhiskerZ,
          POLICE_WHISKER_LEN
        );
        const rightHit = this.castBuildingWhisker(
          bx,
          bz,
          rightWhiskerX,
          rightWhiskerZ,
          POLICE_WHISKER_LEN
        );

        if (leftHit < 6.0 && rightHit < 6.0) {
          // Boxed in by buildings ahead — route back toward nearest road intersection!
          const roadNode = this.findNearestRoadNode(bx, bz);
          if (roadNode) {
            const nx = roadNode.x - bx;
            const nz = roadNode.z - bz;
            const nLen = Math.hypot(nx, nz) || 1;
            dirX = nx / nLen;
            dirZ = nz / nLen;
          } else {
            dirX = leftHit >= rightHit ? leftWhiskerX : rightWhiskerX;
            dirZ = leftHit >= rightHit ? leftWhiskerZ : rightWhiskerZ;
          }
        } else if (leftHit > rightHit + 0.5) {
          dirX = leftWhiskerX;
          dirZ = leftWhiskerZ;
        } else if (rightHit > leftHit + 0.5) {
          dirX = rightWhiskerX;
          dirZ = rightWhiskerZ;
        } else {
          // Both side whiskers equally clear — bias toward nearest road intersection so cruiser commits cleanly
          const roadNode = this.findNearestRoadNode(bx, bz);
          if (roadNode) {
            const nx = roadNode.x - bx;
            const nz = roadNode.z - bz;
            const leftDot = nx * leftWhiskerX + nz * leftWhiskerZ;
            const rightDot = nx * rightWhiskerX + nz * rightWhiskerZ;
            if (leftDot >= rightDot) {
              dirX = leftWhiskerX;
              dirZ = leftWhiskerZ;
            } else {
              dirX = rightWhiskerX;
              dirZ = rightWhiskerZ;
            }
          } else {
            const sidePref = dirX * rightX + dirZ * rightZ;
            dirX = sidePref >= 0 ? rightWhiskerX : leftWhiskerX;
            dirZ = sidePref >= 0 ? rightWhiskerZ : leftWhiskerZ;
          }
        }
      }

      const crossY = this.tmpForwardXZ.z * dirX - this.tmpForwardXZ.x * dirZ;
      const dot = this.tmpForwardXZ.x * dirX + this.tmpForwardXZ.z * dirZ;
      const yawError = Math.atan2(crossY, dot);

      // Stuck recovery (reverses briefly if wedged against a house/wall/tree)
      const horizSpeed = Math.hypot(body.velocity.x, body.velocity.z);
      const isClosePinning = !cruiser.disengaging && distToTruck < 9.5;
      const holdingAtShore = (waitingAtShoreline || waitingAtMountainBase) && toTargetLen < 6.5;
      if (!isClosePinning && !holdingAtShore && cruiser.backoffTimer <= 0 && horizSpeed < 1.15) {
        cruiser.stuckTimer += dt;
        if (cruiser.stuckTimer > 1.35) {
          cruiser.stuckTimer = 0;
          cruiser.reverseTimer = 1.05;
          cruiser.reverseSteerDir = yawError >= 0 ? -1 : 1;
        }
      } else {
        cruiser.stuckTimer = Math.max(0, cruiser.stuckTimer - dt * 2.0);
      }

      let forwardSpeed =
        body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
      let lateralSpeed =
        body.velocity.x * this.tmpRightXZ.x + body.velocity.z * this.tmpRightXZ.z;

      if (isGrounded) {
        let targetYawRate = 0;
        if (cruiser.backoffTimer > 0) {
          // Brief backoff after slapping a Council Fine
          const backSpeed = -5.5;
          forwardSpeed += THREE.MathUtils.clamp(backSpeed - forwardSpeed, -14 * dt, 14 * dt);
          targetYawRate = 0.6;
        } else if (cruiser.reverseTimer > 0) {
          cruiser.reverseTimer = Math.max(0, cruiser.reverseTimer - dt);
          const revSpeed = -6.0;
          forwardSpeed += THREE.MathUtils.clamp(revSpeed - forwardSpeed, -14 * dt, 14 * dt);
          targetYawRate = cruiser.reverseSteerDir * 1.9;
        } else {
          // Aggressive pursuit speed, easing slightly when right alongside the truck or steering around a building
          const turnScale = THREE.MathUtils.clamp(1.0 - Math.abs(yawError) * 0.35, 0.48, 1.0);
          let desiredSpeed = (cruiser.disengaging ? 12.5 : cruiser.topSpeed) * turnScale;
          if (centerHit < 6.0) {
            desiredSpeed = Math.min(desiredSpeed, 8.5);
          }
          if (!cruiser.disengaging && distToTruck < 6.8 && truckSpeedKmh < 12) {
            desiredSpeed = Math.min(desiredSpeed, 3.2);
          }
          // Stop cleanly at the waterline when player is out in deep ocean
          if (waitingAtShoreline) {
            if (toTargetLen < 3.5 || (shoreX !== null && body.position.x >= shoreX + 2.0 && this.tmpForwardXZ.x > 0.15)) {
              desiredSpeed = 0;
            } else if (toTargetLen < 11.0) {
              desiredSpeed = Math.min(desiredSpeed, ((toTargetLen - 3.5) / 7.5) * 9.0);
            }
          }
          // Stop cleanly at the Alpine mountain base when player rides the ski lift up the slope
          if (waitingAtMountainBase) {
            if (
              toTargetLen < 3.5 ||
              (alpineSlopeMaxX !== null && body.position.x >= alpineSlopeMaxX - 0.5 && this.tmpForwardXZ.x > 0.15)
            ) {
              desiredSpeed = 0;
            } else if (toTargetLen < 11.0) {
              desiredSpeed = Math.min(desiredSpeed, ((toTargetLen - 3.5) / 7.5) * 9.0);
            }
          }

          const accel = forwardSpeed < desiredSpeed ? 11.5 : 16.0;
          forwardSpeed += THREE.MathUtils.clamp(
            desiredSpeed - forwardSpeed,
            -accel * dt,
            accel * dt
          );

          const speedRamp = THREE.MathUtils.smoothstep(Math.abs(forwardSpeed), 0.1, 2.2);
          targetYawRate = THREE.MathUtils.clamp(yawError * 3.6, -2.8, 2.8) * speedRamp;
        }

        lateralSpeed *= Math.exp(-8.2 * dt);
        body.velocity.x =
          this.tmpForwardXZ.x * forwardSpeed + this.tmpRightXZ.x * lateralSpeed;
        body.velocity.z =
          this.tmpForwardXZ.z * forwardSpeed + this.tmpRightXZ.z * lateralSpeed;

        if (alpineSlopeMaxX !== null && body.position.x > alpineSlopeMaxX) {
          body.position.x = alpineSlopeMaxX;
          if (body.velocity.x > 0) body.velocity.x = 0;
        }

        const yawBlend = 1 - Math.exp(-11.0 * dt);
        body.angularVelocity.y += (targetYawRate - body.angularVelocity.y) * yawBlend;

        this.applyUprightStabilization(body, dt, 12.0, 4.4);
      }

      // Visual wheel steer & spin (applied via shared instanced wheel renderer)
      const targetVisualSteer = THREE.MathUtils.clamp(yawError * 0.6, -0.48, 0.48);
      cruiser.currentSteer +=
        (targetVisualSteer - cruiser.currentSteer) * (1 - Math.exp(-12 * dt));
      cruiser.wheelSpin += (forwardSpeed / WHEEL_RADIUS) * dt;

      // Area 51 roof turret tracking & high-menace plasma / mini-rocket ordnance fire!
      if (this.isArea51 && !cruiser.disengaging) {
        if (rig.turretPivot) {
          const aimDx = truckPos.x - body.position.x;
          const aimDz = truckPos.z - body.position.z;
          const aimLen = Math.hypot(aimDx, aimDz) || 1;
          const relFwd = (aimDx * this.tmpForwardXZ.x + aimDz * this.tmpForwardXZ.z) / aimLen;
          const relRight = (aimDx * this.tmpRightXZ.x + aimDz * this.tmpRightXZ.z) / aimLen;
          const desiredTurretYaw = Math.atan2(-relRight, relFwd);
          let diff = desiredTurretYaw - rig.turretPivot.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          rig.turretPivot.rotation.y += diff * Math.min(1, dt * 8);
        }

        if (
          menace >= 55 &&
          distToTruck >= 14.0 &&
          distToTruck <= 48.0 &&
          cruiser.weaponCooldown <= 0
        ) {
          this.tmpQuat.set(
            body.quaternion.x,
            body.quaternion.y,
            body.quaternion.z,
            body.quaternion.w
          );
          this.tmpPos.set(0, 1.38, 0.1).applyQuaternion(this.tmpQuat);
          const turretPos = new THREE.Vector3(
            body.position.x + this.tmpPos.x,
            body.position.y + this.tmpPos.y,
            body.position.z + this.tmpPos.z
          );
          const aimTargetPos = new THREE.Vector3(
            truckPos.x,
            truckPos.y + (isPlayerOnFoot ? 0.9 : 1.35),
            truckPos.z
          );
          const weapon: 'plasma' | 'rocket' = menace >= 80 ? 'rocket' : 'plasma';
          this.callbacks.onSecurityFireWeapon?.(turretPos, aimTargetPos, weapon);
          cruiser.weaponCooldown = 3.8;
          if (cruiser.speakCooldown <= 0) {
            this.policeSpeak(
              cruiser,
              weapon === 'rocket'
                ? 'FIRING MINI-ROCKET ORDNANCE! STAND DOWN!'
                : 'ROOF TURRET LOCKED — FIRING PLASMA BURST!',
              3.2,
              false
            );
          }
        }
      }

      // Periodic funny megaphone shout while chasing nearby (or taunting from the shoreline / mountain base!)
      if (!cruiser.disengaging && cruiser.speakCooldown <= 0) {
        if (waitingAtMountainBase && distToTruck < 95) {
          this.policeSpeak(cruiser, 'GET DOWN FROM THAT MOUNTAIN, BIN BANDIT!', 3.8, false);
        } else if (waitingAtShoreline && distToTruck < 70) {
          this.policeSpeak(cruiser, 'COME BACK TO SHORE, BIN BANDIT!', 3.8, false);
        } else if (distToTruck < 45) {
          this.policeSpeak(
            cruiser,
            pickRandom(this.isArea51 ? AREA51_POLICE_PURSUIT_QUOTES : POLICE_PURSUIT_QUOTES),
            3.4,
            false
          );
        }
      }

      // On-Foot Officer Deployment when close & truck is slow (never while hovering mid-air in UFO!)
      const altitudeDiff = Math.abs(truckPos.y - body.position.y);
      if (
        !cruiser.disengaging &&
        altitudeDiff <= 4.2 &&
        distToTruck < 11.0 &&
        truckSpeedKmh < 14.0 &&
        cruiser.officerDeployCooldown <= 0
      ) {
        this.tryDeployOfficer(cruiser, truckPos, false);
      }

      // Police Pull-Out check: pinned within 8.5m while truckSpeedKmh < 7.0 for 3.5s
      // (disabled while player is on foot, in Mech mode, already arrested, or flying > 4.2m overhead!)
      if (isMechOrArrested || isPlayerOnFoot) {
        cruiser.pinTimer = 0;
      } else if (altitudeDiff > 4.2) {
        cruiser.pinTimer = Math.max(0, cruiser.pinTimer - dt * 2.0);
      } else if (
        !cruiser.disengaging &&
        distToTruck < 8.5 &&
        truckSpeedKmh < 7.0 &&
        this.arrestCooldown <= 0
      ) {
        cruiser.pinTimer += dt;
        if (cruiser.pinTimer >= ARREST_PIN_DURATION) {
          for (let k = 0; k < this.policeCars.length; k++) {
            this.policeCars[k].pinTimer = 0;
          }
          this.arrestCooldown = PULL_OUT_COOLDOWN;
          this.policeSpeak(
            cruiser,
            this.isArea51
              ? 'OUT OF THE CAB! PREPARE FOR NEURALYZATION!'
              : 'OUT OF THE CAB! HANDS UP!',
            4.0,
            true
          );

          // Compute spawn position beside the cruiser facing the truck
          const toTruckX = truckPos.x - body.position.x;
          const toTruckZ = truckPos.z - body.position.z;
          const sideDot = toTruckX * this.tmpRightXZ.x + toTruckZ * this.tmpRightXZ.z;
          const sideSign = sideDot >= 0 ? 1 : -1;
          const doorPos = this.computeDoorWorldPos(body, sideSign * 1.6);

          // Deploy a pursuing Police Officer right beside the truck if none was recently deployed nearby
          let hasRecentOfficerNearby = false;
          for (let k = 0; k < this.policeCars.length; k++) {
            const pc = this.policeCars[k];
            if (pc.officerDeployCooldown > 10.0) {
              const d = Math.hypot(
                pc.body.position.x - truckPos.x,
                pc.body.position.z - truckPos.z
              );
              if (d < 18.0) {
                hasRecentOfficerNearby = true;
                break;
              }
            }
          }
          if (!hasRecentOfficerNearby) {
            cruiser.officerDeployCooldown = 20.0;
            const officerId = this.callbacks.onOfficerDeploy?.(
              doorPos.clone(),
              truckPos.clone(),
              this.isArea51 ? 'Agent M.I.B.' : undefined
            );
            if (typeof officerId === 'string' && officerId.length > 0) {
              cruiser.deployedOfficerIds.push(officerId);
              this.activeOfficerIds.add(officerId);
            }
          }

          if (this.callbacks.onDriverPulledFromTruck) {
            this.callbacks.onDriverPulledFromTruck(doorPos.clone());
          } else {
            this.callbacks.onPlayerArrested?.('Pulled out of cab by Police');
          }

          // Nudge cruiser back slightly so player has space to run!
          const awayX = body.position.x - truckPos.x;
          const awayZ = body.position.z - truckPos.z;
          const awayLen = Math.hypot(awayX, awayZ) || 1;
          body.velocity.x = (awayX / awayLen) * 6.0;
          body.velocity.z = (awayZ / awayLen) * 6.0;
          cruiser.backoffTimer = 1.4;
        }
      } else {
        const decayRate = truckSpeedKmh >= 7.0 ? 2.2 : 1.5;
        cruiser.pinTimer = Math.max(0, cruiser.pinTimer - dt * decayRate);
      }

      this.syncMeshToBody(rig.root, body);
    }
  }

  private updatePoliceEvade(dt: number, truckPos: THREE.Vector3): void {
    let closestActive: PoliceCruiserEntity | null = null;
    let closestDist = Infinity;
    let allFar = true;

    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (!this.isCruiserPursuing(c)) continue;
      const d = Math.hypot(
        c.body.position.x - truckPos.x,
        c.body.position.z - truckPos.z
      );
      if (d < closestDist) {
        closestDist = d;
        closestActive = c;
      }
      if (d <= 52.0) {
        allFar = false;
      }
    }

    if (!closestActive) {
      this.evadeTimer = 0;
      return;
    }

    if (allFar) {
      this.evadeTimer += dt;
      if (this.evadeTimer >= 10.0) {
        this.evadeTimer = 0;
        this.hadActivePursuit = false;
        this.policeDispatchCooldown = 20.0;
        this.policeSpeak(
          closestActive,
          this.isArea51
            ? 'TARGET LOST — INITIATING SECTOR MEMORY WIPE!'
            : 'LOST THE BIN BANDIT! RETURNING TO BASE!',
          4.2,
          true
        );
        for (let i = 0; i < this.policeCars.length; i++) {
          this.policeCars[i].disengaging = true;
        }
        this.callbacks.onPolicePursuitEnded?.('evaded');
      }
    } else {
      this.evadeTimer = Math.max(0, this.evadeTimer - dt * 2.0);
    }
  }

  /**
   * Assigns the 2 permanent scene-level PointLights to the 2 closest active flashing police cruisers
   * (including a player-hijacked cruiser with its siren toggled ON), setting intensity = 0 on unused lights.
   */
  private updatePooledSirenLights(focusPos: THREE.Vector3): void {
    let bestIdx0 = -1;
    let bestDistSq0 = Infinity;
    let bestRed0 = true;
    let bestPulse0 = 1.0;

    let bestIdx1 = -1;
    let bestDistSq1 = Infinity;
    let bestRed1 = true;
    let bestPulse1 = 1.0;

    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (
        c.sirenBroken ||
        c.grabbable.isInHopper ||
        c.grabbable.mesh.userData.blackHoleAbsorbed ||
        !c.rig.root.visible
      ) {
        continue;
      }

      let isFlashing = false;
      let redActive = true;
      let pulse = 1.0;

      if (c.id === this.playerControlledVehicleId) {
        const redE = c.rig.redBeaconMat?.emissiveIntensity ?? 0;
        const blueE = c.rig.blueBeaconMat?.emissiveIntensity ?? 0;
        if (redE > 0.5 || blueE > 0.5) {
          isFlashing = true;
          redActive = redE >= blueE;
          pulse = THREE.MathUtils.clamp(Math.max(redE, blueE) / 3.4, 0.65, 1.0);
        }
      } else if (!c.disabled && !c.driverless && !c.disengaging) {
        isFlashing = true;
        redActive = Math.sin(c.strobePhase) >= 0;
        pulse = 0.55 + 0.45 * Math.abs(Math.sin(c.strobePhase * 2.0));
      }

      if (!isFlashing) continue;

      const dx = c.body.position.x - focusPos.x;
      const dz = c.body.position.z - focusPos.z;
      const dSq = dx * dx + dz * dz;

      if (dSq < bestDistSq0) {
        bestIdx1 = bestIdx0;
        bestDistSq1 = bestDistSq0;
        bestRed1 = bestRed0;
        bestPulse1 = bestPulse0;

        bestIdx0 = i;
        bestDistSq0 = dSq;
        bestRed0 = redActive;
        bestPulse0 = pulse;
      } else if (dSq < bestDistSq1) {
        bestIdx1 = i;
        bestDistSq1 = dSq;
        bestRed1 = redActive;
        bestPulse1 = pulse;
      }
    }

    const assignLight = (
      light: THREE.PointLight | undefined,
      cruiserIdx: number,
      redActive: boolean,
      pulse: number
    ): void => {
      if (!light) return;
      if (cruiserIdx < 0) {
        light.intensity = 0;
        return;
      }
      const b = this.policeCars[cruiserIdx].body;
      this.tmpQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      this.tmpPos.set(0, 1.48, 0.04).applyQuaternion(this.tmpQuat);
      light.position.set(
        b.position.x + this.tmpPos.x,
        b.position.y + this.tmpPos.y,
        b.position.z + this.tmpPos.z
      );
      light.color.setHex(redActive ? 0xff1e2d : 0x1e6bff);
      light.intensity = 2.4 * pulse;
    };

    assignLight(this.pooledSirenLights[0], bestIdx0, bestRed0, bestPulse0);
    assignLight(this.pooledSirenLights[1], bestIdx1, bestRed1, bestPulse1);
  }

  // =========================================================================
  // Shared Helpers
  // =========================================================================
  private triggerCarHorn(
    sourceBody: CANNON.Body,
    truckPos: THREE.Vector3,
    hornStyle: VehicleHornStyle
  ): void {
    if (this.globalHornCooldown > 0) return;
    const dist = Math.hypot(
      sourceBody.position.x - truckPos.x,
      sourceBody.position.z - truckPos.z
    );
    if (dist > HORN_HEAR_RADIUS) return;
    this.globalHornCooldown = 0.85;
    this.callbacks.onCarHorn?.(hornStyle);
  }

  private extractBasis(body: CANNON.Body): void {
    this.tmpQuat.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w
    );
    this.tmpForward.copy(LOCAL_FORWARD).applyQuaternion(this.tmpQuat).normalize();
    this.tmpRight.copy(LOCAL_RIGHT).applyQuaternion(this.tmpQuat).normalize();
    this.tmpUp.copy(WORLD_UP).applyQuaternion(this.tmpQuat).normalize();

    this.tmpForwardXZ.set(this.tmpForward.x, 0, this.tmpForward.z);
    if (this.tmpForwardXZ.lengthSq() < 1e-4) {
      this.tmpForwardXZ.set(0, 0, -1);
    } else {
      this.tmpForwardXZ.normalize();
    }
    this.tmpRightXZ.set(-this.tmpForwardXZ.z, 0, this.tmpForwardXZ.x).normalize();
  }

  private applyUprightStabilization(
    body: CANNON.Body,
    dt: number,
    uprightGain: number,
    dampGain: number
  ): void {
    this.tmpTiltAxis.crossVectors(this.tmpUp, WORLD_UP);
    if (this.tmpTiltAxis.lengthSq() > 1e-6) {
      body.angularVelocity.x +=
        (this.tmpTiltAxis.x * uprightGain - body.angularVelocity.x * dampGain) * dt;
      body.angularVelocity.z +=
        (this.tmpTiltAxis.z * uprightGain - body.angularVelocity.z * dampGain) * dt;
    } else {
      const damp = Math.exp(-dampGain * dt);
      body.angularVelocity.x *= damp;
      body.angularVelocity.z *= damp;
    }
    body.angularVelocity.x = THREE.MathUtils.clamp(body.angularVelocity.x, -2.5, 2.5);
    body.angularVelocity.z = THREE.MathUtils.clamp(body.angularVelocity.z, -2.5, 2.5);
  }

  private computeDoorWorldPos(body: CANNON.Body, sideOffsetX: number): THREE.Vector3 {
    this.tmpQuat.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w
    );
    this.tmpVecA.set(sideOffsetX, 0.25, 0).applyQuaternion(this.tmpQuat);
    // Keep horizontal offset even if vehicle is rolled on its side/roof
    const horizLen = Math.hypot(this.tmpVecA.x, this.tmpVecA.z);
    if (horizLen < 0.6) {
      this.tmpVecB.set(sideOffsetX >= 0 ? 1.5 : -1.5, 0, 0);
    } else {
      const scale = Math.abs(sideOffsetX) / horizLen;
      this.tmpVecB.set(this.tmpVecA.x * scale, 0, this.tmpVecA.z * scale);
    }
    return new THREE.Vector3(
      body.position.x + this.tmpVecB.x,
      Math.max(0.95, body.position.y + 0.25),
      body.position.z + this.tmpVecB.z
    );
  }

  private isPointOccupiedByVehicle(
    x: number,
    z: number,
    minDist: number,
    ignoreBody: CANNON.Body | null
  ): boolean {
    const minDistSq = minDist * minDist;
    for (let i = 0; i < this.trafficCars.length; i++) {
      const b = this.trafficCars[i].body;
      if (b === ignoreBody) continue;
      const dx = b.position.x - x;
      const dz = b.position.z - z;
      if (dx * dx + dz * dz < minDistSq) return true;
    }
    for (let i = 0; i < this.policeCars.length; i++) {
      const b = this.policeCars[i].body;
      if (b === ignoreBody) continue;
      const dx = b.position.x - x;
      const dz = b.position.z - z;
      if (dx * dx + dz * dz < minDistSq) return true;
    }
    return false;
  }

  private syncMeshToBody(root: THREE.Group, body: CANNON.Body): void {
    root.position.set(body.position.x, body.position.y, body.position.z);
    root.quaternion.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w
    );
  }

  // =========================================================================
  // Public API
  // =========================================================================
  public update(
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckSpeedKmh: number,
    menace: number,
    isMechOrArrested = false,
    isPlayerOnFoot = false,
    cullDist = 145
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.lastTruckPos.copy(truckPos);
    const cullDistSq = cullDist * cullDist;

    if (this.arrestCooldown > 0) {
      this.arrestCooldown = Math.max(0, this.arrestCooldown - safeDt);
    }
    if (!isPlayerOnFoot) {
      this.grabbingOfficerCount = 0;
      if (this.onFootArrestTimer > 0) {
        this.onFootArrestTimer = Math.max(0, this.onFootArrestTimer - safeDt * 2.5);
      }
    }
    if (this.globalHornCooldown > 0) {
      this.globalHornCooldown = Math.max(0, this.globalHornCooldown - safeDt);
    }
    if (this.policeDispatchCooldown > 0) {
      this.policeDispatchCooldown = Math.max(0, this.policeDispatchCooldown - safeDt);
    }

    this.updateParkedCars(safeDt, truckPos, cullDistSq);
    this.updateTrafficCars(safeDt, truckPos, cullDistSq);
    this.updatePoliceDispatch(menace, truckPos);
    this.updatePoliceCruisers(
      safeDt,
      truckPos,
      truckVel,
      truckSpeedKmh,
      menace,
      isMechOrArrested,
      isPlayerOnFoot
    );
    this.updatePooledSirenLights(truckPos);
    this.updatePoliceEvade(safeDt, truckPos);
    this.syncAllVehicleWheels();
    this.syncAllVehicleContactShadows();
    this.updateSmokePool(safeDt);
    this.updateSparkPool(safeDt);
  }

  public updateOnFootArrest(
    dt: number,
    playerPos: THREE.Vector3,
    isHidden: boolean,
    officerPositions: THREE.Vector3[],
    isSprinting = false
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    if (isHidden) {
      this.grabbingOfficerCount = 0;
      this.onFootArrestTimer = Math.max(0, this.onFootArrestTimer - safeDt * 1.6);
      return;
    }

    // Count how many active pursuing Police Officers are within 2.35m of playerPos (ignoring altitude mismatch > 3.2m)
    let grabbingOfficers = 0;
    const officerRangeSq = 2.35 * 2.35;
    for (let i = 0; i < officerPositions.length; i++) {
      const op = officerPositions[i];
      if (Math.abs(op.y - playerPos.y) > 3.2) continue;
      const dx = op.x - playerPos.x;
      const dz = op.z - playerPos.z;
      if (dx * dx + dz * dz <= officerRangeSq) {
        grabbingOfficers++;
      }
    }

    // Check if any active pursuing Police Cruiser is within 4.5m while moving slowly (same altitude band)
    let closeSlowCruiser = false;
    const cruiserRangeSq = 4.5 * 4.5;
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (!this.isCruiserPursuing(c) || c.stunTimer > 0) continue;
      if (Math.abs(c.body.position.y - playerPos.y) > 3.2) continue;
      const dx = c.body.position.x - playerPos.x;
      const dz = c.body.position.z - playerPos.z;
      if (dx * dx + dz * dz <= cruiserRangeSq) {
        const speed = Math.hypot(c.body.velocity.x, c.body.velocity.z);
        if (speed < 5.5) {
          closeSlowCruiser = true;
          break;
        }
      }
    }

    this.grabbingOfficerCount = grabbingOfficers > 0 ? grabbingOfficers : closeSlowCruiser ? 1 : 0;

    if (grabbingOfficers > 0 || closeSlowCruiser) {
      const multiOfficerMult = 1 + Math.max(0, grabbingOfficers - 1) * 0.65;
      const sprintMult = isSprinting ? 0.62 : 1.0;
      const rate = multiOfficerMult * sprintMult;
      this.onFootArrestTimer += safeDt * rate;
      if (this.onFootArrestTimer >= ON_FOOT_ARREST_DURATION) {
        this.onFootArrestTimer = 0;
        this.grabbingOfficerCount = 0;
        for (let i = 0; i < this.policeCars.length; i++) {
          this.policeCars[i].pinTimer = 0;
        }
        this.callbacks.onPlayerArrested?.('Pinned & Arrested on foot!');
      }
    } else {
      this.onFootArrestTimer = Math.max(0, this.onFootArrestTimer - safeDt * 1.6);
    }
  }

  public getGrabbingOfficerCount(): number {
    if (this.grabbingOfficerCount > 0) {
      return this.grabbingOfficerCount;
    }
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (this.isCruiserPursuing(c) && c.pinTimer > 0.1) {
        return 1;
      }
    }
    return 0;
  }

  public applyPlayerShoveBreakaway(hitCount: number): void {
    if (hitCount <= 0 || this.onFootArrestTimer <= 0) return;
    const reduction =
      Math.max(0.25, 0.85 / Math.max(1, this.grabbingOfficerCount)) *
      Math.min(2, hitCount);
    this.onFootArrestTimer = Math.max(0, this.onFootArrestTimer - reduction);
  }

  public getPoliceForceStatus(): { remaining: number; total: number; exhausted: boolean } {
    const remaining = Math.max(0, this.totalCruiserBudget - this.cruisersNeutralized);
    const exhausted = this.policeForceExhaustedNotified || this.isPoliceForceExhausted();
    return {
      remaining,
      total: this.totalCruiserBudget,
      exhausted,
    };
  }

  public resetArrestTimers(): void {
    this.onFootArrestTimer = 0;
    this.grabbingOfficerCount = 0;
    for (let i = 0; i < this.policeCars.length; i++) {
      this.policeCars[i].pinTimer = 0;
    }
  }

  public getArrestProgress(): number {
    let maxPin = 0;
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (this.isCruiserPursuing(c) && c.pinTimer > maxPin) {
        maxPin = c.pinTimer;
      }
    }
    const cruiserPinRatio = maxPin / ARREST_PIN_DURATION;
    const onFootRatio = this.onFootArrestTimer / ON_FOOT_ARREST_DURATION;
    return THREE.MathUtils.clamp(Math.max(cruiserPinRatio, onFootRatio), 0, 1);
  }

  public clearPolice(): void {
    for (let i = this.policeCars.length - 1; i >= 0; i--) {
      if (this.policeCars[i].id === this.playerControlledVehicleId) {
        this.playerControlledVehicleId = null;
        this.playerControlledVehicleBody = null;
      }
      this.despawnPoliceCruiser(i, true);
    }
    for (let i = 0; i < this.pooledSirenLights.length; i++) {
      this.pooledSirenLights[i].intensity = 0;
    }
    this.hadActivePursuit = false;
    this.evadeTimer = 0;
    this.onFootArrestTimer = 0;
    this.grabbingOfficerCount = 0;
    this.activeOfficerIds.clear();
    this.arrestCooldown = 4.0;
  }

  public notifyOfficerIncapacitated(entityId: string): void {
    this.notifyOfficerBinned(entityId);
  }

  public notifyOfficerBinned(entityId: string): void {
    this.activeOfficerIds.delete(entityId);
    let targetCruiser: PoliceCruiserEntity | null = null;

    // First try matching the exact cruiser that deployed this officer
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      const idx = c.deployedOfficerIds.indexOf(entityId);
      if (idx !== -1) {
        c.deployedOfficerIds.splice(idx, 1);
        targetCruiser = c;
        break;
      }
    }

    // Fallback: closest active cruiser (or closest non-driverless cruiser)
    if (!targetCruiser) {
      let bestDistSq = Infinity;
      for (let i = 0; i < this.policeCars.length; i++) {
        const c = this.policeCars[i];
        if (!this.isCruiserPursuing(c)) continue;
        const dx = c.body.position.x - this.lastTruckPos.x;
        const dz = c.body.position.z - this.lastTruckPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          targetCruiser = c;
        }
      }
    }

    if (!targetCruiser) {
      let bestDistSq = Infinity;
      for (let i = 0; i < this.policeCars.length; i++) {
        const c = this.policeCars[i];
        if (c.driverless) continue;
        const dx = c.body.position.x - this.lastTruckPos.x;
        const dz = c.body.position.z - this.lastTruckPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          targetCruiser = c;
        }
      }
    }

    if (targetCruiser) {
      targetCruiser.driverless = true;
      targetCruiser.sirenBroken = true;
      targetCruiser.pinTimer = 0;
      targetCruiser.wreckCleanupTimer = Math.max(targetCruiser.wreckCleanupTimer, 22.0);
      this.turnOffCruiserSirenVisuals(targetCruiser);
      this.markCruiserNeutralized(targetCruiser);
    }

    this.checkAllCruisersNeutralized('officers_binned');
    this.checkPoliceForceExhausted();
  }

  public getClosestSirenState(
    truckPos: THREE.Vector3,
    truckRightDir: THREE.Vector3
  ): { active: boolean; distance: number; pan: number } {
    let closest: PoliceCruiserEntity | null = null;
    let closestDist = Infinity;

    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (!this.isCruiserPursuing(c) || c.sirenBroken) continue;
      const dx = c.body.position.x - truckPos.x;
      const dz = c.body.position.z - truckPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < closestDist) {
        closestDist = dist;
        closest = c;
      }
    }

    if (!closest) {
      return { active: false, distance: 999, pan: 0 };
    }

    const dx = closest.body.position.x - truckPos.x;
    const dz = closest.body.position.z - truckPos.z;
    const distance = Math.hypot(dx, dz);
    const pan = THREE.MathUtils.clamp(
      (dx * truckRightDir.x + dz * truckRightDir.z) / Math.max(distance, 4),
      -1,
      1
    );

    return { active: true, distance, pan };
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    const bubbles: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.policeCars.length; i++) {
      const b = this.policeCars[i].activeBubble;
      if (b && b.ttl > 0) {
        bubbles.push(b);
      }
    }
    return bubbles;
  }

  public isPoliceActive(): boolean {
    for (let i = 0; i < this.policeCars.length; i++) {
      if (this.isCruiserPursuing(this.policeCars[i])) return true;
    }
    return false;
  }

  public getPolicePositions(): Array<{ x: number; z: number }> {
    const positions: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < this.policeCars.length; i++) {
      const c = this.policeCars[i];
      if (!this.isCruiserPursuing(c)) continue;
      const pos = c.body.position;
      positions.push({ x: pos.x, z: pos.z });
    }
    return positions;
  }

  public getPoliceCount(): number {
    let count = 0;
    for (let i = 0; i < this.policeCars.length; i++) {
      if (this.isCruiserPursuing(this.policeCars[i])) count++;
    }
    return count;
  }

  public getGrabbableVehicles(): GrabbableEntity[] {
    const list: GrabbableEntity[] = [];
    for (let i = 0; i < this.parkedCars.length; i++) {
      list.push(this.parkedCars[i].grabbable);
    }
    for (let i = 0; i < this.trafficCars.length; i++) {
      list.push(this.trafficCars[i].grabbable);
    }
    for (let i = 0; i < this.policeCars.length; i++) {
      list.push(this.policeCars[i].grabbable);
    }
    return list;
  }

  // =========================================================================
  // Hijackable & Drivable Neighbourhood Vehicles API
  // =========================================================================

  private getParkedCarLabel(style: ParkedCarStyle): string {
    if (this.isArea51) {
      switch (style) {
        case 'ute':
          return 'Military Utility Jeep';
        case 'hatchback':
          return 'Base Security Car';
        case 'sedan':
        default:
          return 'Government Sedan';
      }
    }
    switch (style) {
      case 'hatchback':
        return 'Parked Hatchback';
      case 'ute':
        return 'Council Ute';
      case 'sedan':
      default:
        return 'Parked Sedan';
    }
  }

  private getTrafficCarLabel(style: CivilianCarStyle): string {
    if (this.isArea51) {
      switch (style) {
        case 'ute':
          return 'Desert Base Truck';
        case 'wagon':
          return 'Military Utility Jeep';
        case 'van':
          return 'Base Supply Van';
        case 'hatchback':
          return 'Base Recon Car';
        case 'sedan':
        default:
          return 'Government Sedan';
      }
    }
    switch (style) {
      case 'hatchback':
        return 'Suburban Hatchback';
      case 'wagon':
        return 'Family Wagon';
      case 'ute':
        return 'Council Ute';
      case 'van':
        return 'Delivery Van';
      case 'sedan':
      default:
        return 'Suburban Sedan';
    }
  }

  private makeParkedHandle(car: ParkedCarEntity): HijackableVehicleHandle {
    return {
      id: car.id,
      label: this.getParkedCarLabel(car.style),
      isPolice: false,
      hornStyle: getHornStyleForVehicle(car.style),
      hasTurbo: false,
      body: car.body,
      rigRoot: car.rig.root,
      wheelMounts: car.rig.wheelMounts,
      maxSpeedMs: 19.0,
      maxHp: car.maxHp,
      get hp(): number {
        return car.hp;
      },
      set hp(val: number) {
        car.hp = THREE.MathUtils.clamp(val, 0, car.maxHp);
      },
    };
  }

  private makeTrafficHandle(car: TrafficCarEntity): HijackableVehicleHandle {
    return {
      id: car.id,
      label: this.getTrafficCarLabel(car.style),
      isPolice: false,
      hornStyle: getHornStyleForVehicle(car.style),
      hasTurbo: false,
      body: car.body,
      rigRoot: car.rig.root,
      wheelMounts: car.rig.wheelMounts,
      maxSpeedMs: car.style === 'van' ? 18.0 : 19.5,
      maxHp: car.maxHp,
      get hp(): number {
        return car.hp;
      },
      set hp(val: number) {
        car.hp = THREE.MathUtils.clamp(val, 0, car.maxHp);
      },
    };
  }

  private makePoliceHandle(cruiser: PoliceCruiserEntity): HijackableVehicleHandle {
    return {
      id: cruiser.id,
      label: cruiser.isHumvee
        ? 'Armored Security Humvee'
        : this.isArea51
          ? 'MIB Interceptor'
          : 'Police Cruiser',
      isPolice: true,
      hornStyle: 'police',
      hasTurbo: true,
      body: cruiser.body,
      rigRoot: cruiser.rig.root,
      wheelMounts: cruiser.rig.wheelMounts,
      redBeaconMat: cruiser.rig.redBeaconMat,
      blueBeaconMat: cruiser.rig.blueBeaconMat,
      redHaloMesh: cruiser.rig.redHaloMesh,
      blueHaloMesh: cruiser.rig.blueHaloMesh,
      sirenBroken: cruiser.sirenBroken,
      maxSpeedMs: 23.0,
      maxHp: cruiser.driveMaxHp,
      get hp(): number {
        return cruiser.driveHp;
      },
      set hp(val: number) {
        cruiser.driveHp = THREE.MathUtils.clamp(val, 0, cruiser.driveMaxHp);
        if (cruiser.driveHp <= 0) {
          cruiser.disabled = true;
          cruiser.hp = 0;
        }
      },
    };
  }

  public findNearestDriveableVehicle(
    worldPos: THREE.Vector3,
    maxDist = 4.8
  ): HijackableVehicleHandle | null {
    const maxDistSq = maxDist * maxDist;
    let bestDistSq = maxDistSq;
    let bestHandle: HijackableVehicleHandle | null = null;

    const isEligible = (g: GrabbableEntity, body: CANNON.Body, id: string): boolean => {
      if (id === this.playerControlledVehicleId) return false;
      if (g.isGrabbed || g.isInHopper) return false;
      if (g.mesh.userData.blackHoleAbsorbed) return false;
      if (!g.mesh.visible || body.position.y <= -10) return false;
      return true;
    };

    for (let i = 0; i < this.parkedCars.length; i++) {
      const car = this.parkedCars[i];
      if (car.hp <= 0) continue;
      if (!isEligible(car.grabbable, car.body, car.id)) continue;
      const dx = car.body.position.x - worldPos.x;
      const dz = car.body.position.z - worldPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestHandle = this.makeParkedHandle(car);
      }
    }

    for (let i = 0; i < this.trafficCars.length; i++) {
      const car = this.trafficCars[i];
      if (car.state === 'wrecked' || car.hp <= 0) continue;
      if (!isEligible(car.grabbable, car.body, car.id)) continue;
      const dx = car.body.position.x - worldPos.x;
      const dz = car.body.position.z - worldPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestHandle = this.makeTrafficHandle(car);
      }
    }

    for (let i = 0; i < this.policeCars.length; i++) {
      const cruiser = this.policeCars[i];
      if (cruiser.disabled || cruiser.driveHp <= 0) continue;
      if (!isEligible(cruiser.grabbable, cruiser.body, cruiser.id)) continue;
      const dx = cruiser.body.position.x - worldPos.x;
      const dz = cruiser.body.position.z - worldPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestHandle = this.makePoliceHandle(cruiser);
      }
    }

    return bestHandle;
  }

  public claimVehicleForPlayer(
    vehicleId: string,
    playerPos: THREE.Vector3
  ): HijackableVehicleHandle | null {
    for (let i = 0; i < this.parkedCars.length; i++) {
      const car = this.parkedCars[i];
      if (car.id === vehicleId) {
        this.playerControlledVehicleId = vehicleId;
        this.playerControlledVehicleBody = car.body;
        car.rig.root.visible = true;
        car.body.wakeUp();
        car.alarmTimer = 0;
        for (const m of car.rig.hazardMats) {
          m.emissiveIntensity = 0;
        }
        return this.makeParkedHandle(car);
      }
    }

    for (let i = 0; i < this.trafficCars.length; i++) {
      const car = this.trafficCars[i];
      if (car.id === vehicleId) {
        this.playerControlledVehicleId = vehicleId;
        this.playerControlledVehicleBody = car.body;
        car.rig.root.visible = true;
        car.body.wakeUp();
        if (!car.driverEjected) {
          car.driverEjected = true;
          const doorPos = this.computeDoorWorldPos(car.body, -1.55);
          this.callbacks.onDriverEject?.(
            doorPos,
            pickRandom(this.isArea51 ? AREA51_DRIVER_LABELS : DRIVER_LABELS),
            this.isArea51
              ? 'HEY! THAT VEHICLE IS CLASSIFIED!!'
              : "HEY! THAT'S MY CAR!! GET BACK HERE!",
            playerPos.clone(),
            true
          );
        }
        return this.makeTrafficHandle(car);
      }
    }

    for (let i = 0; i < this.policeCars.length; i++) {
      const cruiser = this.policeCars[i];
      if (cruiser.id === vehicleId) {
        this.playerControlledVehicleId = vehicleId;
        this.playerControlledVehicleBody = cruiser.body;
        cruiser.body.wakeUp();
        cruiser.driverless = true;
        cruiser.pinTimer = 0;
        cruiser.stunTimer = 0;
        cruiser.disengaging = false;
        this.markCruiserNeutralized(cruiser);
        this.checkAllCruisersNeutralized('disabled');
        return this.makePoliceHandle(cruiser);
      }
    }

    return null;
  }

  public releasePlayerVehicle(): void {
    const vehicleId = this.playerControlledVehicleId;
    if (!vehicleId) return;

    this.playerControlledVehicleId = null;
    this.playerControlledVehicleBody = null;

    for (let i = 0; i < this.parkedCars.length; i++) {
      const car = this.parkedCars[i];
      if (car.id === vehicleId) {
        car.body.velocity.x *= 0.25;
        car.body.velocity.z *= 0.25;
        car.body.angularVelocity.set(0, 0, 0);
        car.currentSteer = 0;
        if (car.hp <= 0) {
          car.smokeTimer = Math.max(car.smokeTimer, 20.0);
        }
        return;
      }
    }

    for (let i = 0; i < this.trafficCars.length; i++) {
      const car = this.trafficCars[i];
      if (car.id === vehicleId) {
        car.body.velocity.x *= 0.25;
        car.body.velocity.z *= 0.25;
        car.body.angularVelocity.set(0, 0, 0);
        car.currentSteer = 0;
        car.state = 'wrecked';
        car.wreckTimer = 20.0;
        car.respawnTimer = 35.0;
        return;
      }
    }

    for (let i = 0; i < this.policeCars.length; i++) {
      const cruiser = this.policeCars[i];
      if (cruiser.id === vehicleId) {
        cruiser.body.velocity.x *= 0.25;
        cruiser.body.velocity.z *= 0.25;
        cruiser.body.angularVelocity.set(0, 0, 0);
        cruiser.currentSteer = 0;
        cruiser.driverless = true;
        cruiser.pinTimer = 0;
        if (cruiser.driveHp <= 0) {
          cruiser.disabled = true;
          cruiser.sirenBroken = true;
          cruiser.hp = 0;
        }
        cruiser.wreckCleanupTimer = Math.max(cruiser.wreckCleanupTimer, 30.0);
        this.turnOffCruiserSirenVisuals(cruiser);
        return;
      }
    }
  }
}
