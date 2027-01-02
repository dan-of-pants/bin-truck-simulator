import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type Area51HangarInfo,
  type Area51LaserGateSpawn,
  type GrabbableEntity,
  type SpeechBubbleSource,
  type SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface Area51Callbacks {
  onLaserZap?: (pos: THREE.Vector3, isOnFoot: boolean) => void;
  onGateDisabled?: (pos: THREE.Vector3) => void;
  onBarrelRupture?: (pos: THREE.Vector3, causedByPlayer: boolean) => void;
  onAlienSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onUfoBumped?: (pos: THREE.Vector3) => void;
  onCheckpointOpened?: () => void;
  onPortalTeleport?: (destPos: THREE.Vector3, destYaw: number, destGateId?: 'A' | 'B') => void;
  onEnergyBeamHit?: (pos: THREE.Vector3, isOnFoot: boolean) => void;
  onEnergyWeaponOvercharge?: (pos: THREE.Vector3) => void;
  onEnergyTargetShattered?: (pos: THREE.Vector3) => void;
  onStealEnergyWeaponTech?: (pos: THREE.Vector3) => void;
  onGarbageBinConsumed?: (bin: GrabbableEntity) => void;
  onSafeMelted?: (pos: THREE.Vector3) => void;
  onFuelBayEmpty?: (message: string, pos: THREE.Vector3) => void;
  onStealUfoBlueprints?: (pos: THREE.Vector3) => void;
  onFireIgnite?: (pos: THREE.Vector3, radius: number) => void;
  onActivateBlackHoleGenerator?: (pos: THREE.Vector3) => void;
  onStealBlueprints?: (pos: THREE.Vector3) => void;
  onCthulhuEscaped?: (binSpawnPos: THREE.Vector3) => void;
  onCthulhuRoar?: () => void;
  onSecurityProjectileHit?: (
    pos: THREE.Vector3,
    damage: number,
    isOnFoot: boolean,
    weaponLabel: string
  ) => void;
}

export interface Area51UpdateExtras {
  grabbables?: GrabbableEntity[];
  ufoPos?: THREE.Vector3 | null;
  onFootBody?: CANNON.Body | null;
  extraDynamicBodies?: CANNON.Body[];
  truckInput?: { throttle: number; steer: number; boost: boolean };
}

export type SecurityWeaponKind = 'rifle' | 'plasma' | 'rocket';

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

// ============================================================================
// Internal Record Types
// ============================================================================

type LaserGatePhase = 'safe_off' | 'warning_blink' | 'active_on';

interface LaserPylonRecord {
  root: THREE.Group;
  body: CANNON.Body;
  x: number;
  z: number;
  baseY: number;
  knocked: boolean;
  pendingSmash: boolean;
  pendingImpactDirX: number;
  pendingImpactDirZ: number;
}

interface LaserGateRecord {
  spawn: Area51LaserGateSpawn;
  groundY: number;
  pylons: [LaserPylonRecord, LaserPylonRecord];
  beamsGroup: THREE.Group;
  beamMeshes: THREE.Mesh[];
  beamMat: THREE.MeshBasicMaterial;
  beaconMat: THREE.MeshBasicMaterial;
  disabled: boolean;
  phase: LaserGatePhase;
  zapCooldown: number;
}

interface RadioactiveBarrelRecord {
  entity: GrabbableEntity;
  root: THREE.Group;
  ruptureCooldown: number;
  yeetedTimer: number;
  wasHoppered: boolean;
  pendingRupture: { pos: THREE.Vector3; causedByPlayer: boolean } | null;
}

type AlienAIState = 'wandering' | 'panicking' | 'grabbed' | 'tumbled' | 'hoppered' | 'ko';

interface RoswellAlienRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  koHaloGroup: THREE.Group;
  burnGroup: THREE.Group;
}

interface RoswellAlienRecord {
  id: string;
  entity: GrabbableEntity;
  rig: RoswellAlienRig;
  isAlienPlanetResident: boolean;
  state: AlienAIState;
  homePos: THREE.Vector3;
  targetPos: THREE.Vector3;
  pauseTimer: number;
  panicTimer: number;
  panicAwayX: number;
  panicAwayZ: number;
  tumbleTimer: number;
  hitCooldown: number;
  speechCooldown: number;
  animTime: number;
  yaw: number;
  hp: number;
  maxHp: number;
  knockedOut: boolean;
  wasHoppered: boolean;
  burnTimer: number;
  burnDamageAccum: number;
  burnEmberAccum: number;
  activeBubble: SpeechBubbleSource | null;
}

interface FireSpotRecord {
  root: THREE.Group;
  outerFlame: THREE.Mesh;
  innerFlame: THREE.Mesh;
  sideFlame: THREE.Mesh;
  scorchDisc: THREE.Mesh;
  active: boolean;
  pos: THREE.Vector3;
  attachedBody: CANNON.Body | null;
  attachedOffsetY: number;
  age: number;
  maxAge: number;
  phase: number;
  emberAccum: number;
  spreadCooldown: number;
}

interface HeatedMaterialRecord {
  mat: THREE.MeshStandardMaterial;
  origEmissiveHex: number;
  origEmissiveIntensity: number;
  timer: number;
  maxTimer: number;
}

interface PooledParticle {
  index: number;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  startScale: number;
  age: number;
  maxAge: number;
  gravity: number;
}

interface SecurityCheckpointRecord {
  pos: THREE.Vector3;
  groundY: number;
  boomPivot: THREE.Group;
  lampMat: THREE.MeshBasicMaterial;
  guardArmPivot: THREE.Group;
  guardHeadPos: THREE.Vector3;
  barrierBody: CANNON.Body;
  armAngle: number;
  isOpen: boolean;
  holdOpenTimer: number;
  announceCooldown: number;
  openMessage: string;
  bubble: SpeechBubbleSource | null;
}

type LabStyle = 'blackhole' | 'antigrav' | 'helio' | 'stargate' | 'cthulhu';
type ScientistRole = 'typing' | 'whiteboard' | 'clipboard';

interface WorkingScientistRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  koHaloGroup: THREE.Group;
  burnGroup: THREE.Group;
}

interface WorkingScientistRecord {
  id: string;
  labStyle: LabStyle;
  role: ScientistRole;
  entity: GrabbableEntity;
  rig: WorkingScientistRig;
  state: 'working' | 'panicking' | 'grabbed' | 'tumbled' | 'hoppered' | 'ko';
  homePos: THREE.Vector3;
  homeYaw: number;
  yaw: number;
  panicTimer: number;
  panicAwayX: number;
  panicAwayZ: number;
  tumbleTimer: number;
  hitCooldown: number;
  speechCooldown: number;
  animTime: number;
  hp: number;
  maxHp: number;
  knockedOut: boolean;
  wasHoppered: boolean;
  burnTimer: number;
  burnDamageAccum: number;
  burnEmberAccum: number;
  activeBubble: SpeechBubbleSource | null;
}

interface LabPropRecord {
  entity: GrabbableEntity;
  root: THREE.Group;
  wasHoppered: boolean;
}

interface ScorchDecalRecord {
  mesh: THREE.Mesh;
  active: boolean;
}

interface UfoBlueprintsPedestalRecord {
  pos: THREE.Vector3;
  groundY: number;
  hologramGroup: THREE.Group;
  beamCone: THREE.Mesh;
  stolenLocal: boolean;
}

interface StargateRecord {
  id: 'A' | 'B';
  pos: THREE.Vector3;
  groundY: number;
  yaw: number;
  root: THREE.Group;
  vortexDiscA: THREE.Mesh;
  vortexDiscB: THREE.Mesh;
  vortexMatA: THREE.MeshBasicMaterial;
  vortexMatB: THREE.MeshBasicMaterial;
  flashRingMat: THREE.MeshBasicMaterial;
  chevronMats: THREE.MeshBasicMaterial[];
  flashTimer: number;
}

type EnergyBeamMode = 'idle' | 'test_fire' | 'overcharge';
type SafeMeltState = 'locked' | 'melting' | 'melted';
type FuelDisplayKey = 'empty' | 'ready' | 'overload_a' | 'overload_b';

interface EnergyBeamRigRecord {
  turretPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  fireConsolePos: THREE.Vector3;
  fuelBayPos: THREE.Vector3;
  safePos: THREE.Vector3;
  groundY: number;
  targetGroundY: number;
  baseYaw: number;
  safeYaw: number;
  safeDist: number;
  targetDist: number;
  testBeamLength: number;
  turretHeadPivot: THREE.Group;
  beamGroup: THREE.Group;
  beamCoreMesh: THREE.Mesh;
  beamCoreMat: THREE.MeshBasicMaterial;
  beamAuraMesh: THREE.Mesh;
  beamAuraMat: THREE.MeshBasicMaterial;
  impactOrb: THREE.Mesh;
  impactOrbMat: THREE.MeshBasicMaterial;
  fireConsoleLightMat: THREE.MeshBasicMaterial;
  fuelBayRingMat: THREE.MeshBasicMaterial;
  statusScreenMat: THREE.MeshBasicMaterial;
  statusTextures: Record<FuelDisplayKey, THREE.CanvasTexture | null>;
  currentDisplayKey: FuelDisplayKey;
  statusBubble: SpeechBubbleSource | null;
  loadedFullBins: GrabbableEntity[];
  loadedBinCount: number;
  // Meltable Steel Safe & Solar-Lance Blueprints
  safeMeshGroup: THREE.Group;
  safeFloatingLabel: THREE.Group;
  safeMaterials: THREE.MeshStandardMaterial[];
  safeBaseColors: number[];
  safeBody: CANNON.Body;
  safeState: SafeMeltState;
  safeMeltProgress: number;
  safeMeltSparkAccum: number;
  solarLanceBlueprintsGroup: THREE.Group;
  blueprintCoreGroup: THREE.Group;
  blueprintBeaconPillar: THREE.Mesh;
  // Shielded Target Bunker
  shieldIntactGroup: THREE.Group;
  shieldHexMat: THREE.MeshBasicMaterial;
  shatteredDebrisGroup: THREE.Group;
  targetShattered: boolean;
  // Active Beam State
  mode: EnergyBeamMode;
  activeTimer: number;
  overchargeElapsed: number;
  hitCooldown: number;
  sparkAccum: number;
  scorchCooldown: number;
  fireSpawnCooldown: number;
  fireCallbackCooldown: number;
  energyWeaponTechStolenLocal: boolean;
}

interface AntiGravPadRecord {
  pos: THREE.Vector3;
  groundY: number;
  radius: number;
  coreMat: THREE.MeshBasicMaterial;
  rings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }>;
  jetSparkAccum: number;
}

interface BlackHoleGeneratorRecord {
  reactorPos: THREE.Vector3;
  consolePos: THREE.Vector3;
  deskPos: THREE.Vector3;
  groundY: number;
  outerRing: THREE.Mesh;
  innerRing: THREE.Mesh;
  coreOrb: THREE.Mesh;
  haloMesh: THREE.Mesh;
  floorBeaconMat: THREE.MeshBasicMaterial;
  folderGroup: THREE.Group;
  consoleLightMat: THREE.MeshBasicMaterial;
  activated: boolean;
  blueprintsStolenLocal: boolean;
}

interface AlienBeamUpRecord {
  root: THREE.Group;
  mothership: THREE.Group;
  mothershipRim: THREE.Group;
  beamOuter: THREE.Mesh;
  beamInner: THREE.Mesh;
  beamOuterMat: THREE.MeshBasicMaterial;
  beamInnerMat: THREE.MeshBasicMaterial;
  rings: THREE.Mesh[];
  alienRig: RoswellAlienRig;
  flashSphere: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  groundPos: THREE.Vector3;
  age: number;
  sparkAccum: number;
  flashTriggered: boolean;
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

interface OutdoorCthulhuRig {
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

interface RoofDebrisChunk {
  mesh: THREE.Mesh;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  settled: boolean;
}

interface CthulhuBubbleOrb {
  mesh: THREE.Mesh;
  angle: number;
  radius: number;
  y: number;
  speed: number;
  phase: number;
}

interface CthulhuHangarRecord {
  centerX: number;
  centerZ: number;
  groundY: number;
  tapPos: THREE.Vector3;
  buttonPos: THREE.Vector3;
  tankRoot: THREE.Group;
  glassCylinder: THREE.Mesh;
  fluidCylinder: THREE.Mesh;
  shatteredTankGroup: THREE.Group;
  tankGlassBody: CANNON.Body;
  bubbles: CthulhuBubbleOrb[];
  previewBinGroup: THREE.Group;
  cthulhuRig: OutdoorCthulhuRig;
  cthulhuPos: THREE.Vector3;
  cthulhuVelY: number;
  cthulhuYaw: number;
  intactRoofPanel: THREE.Group;
  roofHoleEdgesGroup: THREE.Group;
  roofDebris: RoofDebrisChunk[];
  klaxonPivots: THREE.Group[];
  klaxonLightMats: THREE.MeshBasicMaterial[];
  klaxonCones: THREE.Mesh[];
  buttonDomeMat: THREE.MeshBasicMaterial;
  hazmatScientists: WorkingScientistRecord[];
  glassShattered: boolean;
  roofSmashed: boolean;
  escapePhase: 'contained' | 'roar_rise' | 'flying' | 'escaped';
  escapeTimer: number;
  klaxonTimer: number;
  tankShakeTimer: number;
  cthulhuBubble: SpeechBubbleSource | null;
}

interface SecurityProjectileRecord {
  root: THREE.Group;
  rifleMesh: THREE.Mesh;
  plasmaMesh: THREE.Mesh;
  rocketGroup: THREE.Group;
  active: boolean;
  weapon: SecurityWeaponKind;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  damage: number;
  weaponLabel: string;
  smokeAccum: number;
}

// ============================================================================
// Constants & Quotes
// ============================================================================

const PARTICLE_POOL_SIZE = 72;
const FIRE_POOL_SIZE = 24;
const SCORCH_POOL_SIZE = 96;
const SECURITY_PROJECTILE_POOL_SIZE = 24;
const AMBIENT_ALIEN_COUNT = 6;
const ALIEN_PLANET_RESIDENT_COUNT = 8;
const LASER_BEAM_HEIGHTS = [0.75, 1.55, 2.35] as const;
const STARGATE_EXIT_OFFSET = 7.8;
const STARGATE_COOLDOWN_SEC = 2.6;
const ENERGY_TEST_FIRE_DURATION = 6.5;
const ENERGY_OVERCHARGE_DURATION = 12.5;
const ENERGY_OVERCHARGE_BEAM_LENGTH = 36.0;
const FUEL_BAY_RADIUS = 3.4;
const SAFE_MELT_DURATION = 1.6;
const ANTI_GRAV_RADIUS = 6.5;
const ANTI_GRAV_CEILING = 4.6;
const ANTI_GRAV_VISUAL_CEILING = 5.6;
const INTERACT_RADIUS = 4.2;
const ALIEN_BEAM_UP_DURATION = 2.6;
const ALIEN_BEAM_UP_TOTAL_DURATION = 3.15;
const ALIEN_MOTHERSHIP_ALTITUDE = 24.0;

const CHECKPOINT_BARRIER_MASK =
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const DYNAMIC_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const ALIEN_IDLE_QUOTES: readonly string[] = [
  'TAKE ME TO YOUR BIN LEADER',
  '*BEEP BOOP* NICE CLAW',
  'I LEFT MY KEYS IN HANGAR 18',
  'THIS SECTOR SMELLS LIKE WHEELIE BINS',
  'MY MOTHERSHIP IS DOUBLE-PARKED',
  'GREETINGS, EARTH SANITATION UNIT',
];

const ALIEN_PANIC_QUOTES: readonly string[] = [
  'DO NOT COMPACT MY CRANIUM',
  '*BEEP BOOP* NICE CLAW',
  'WARNING: ABDUCTION REVERSED!!',
  'UNHAND ME, PRIMITIVE BIPED!',
  'MY ANTIGRAVITY SPLEEN!!',
  'REPORTING THIS TO THE GALACTIC COUNCIL!',
];

const ALIEN_HOPPER_QUOTES: readonly string[] = [
  'DO NOT COMPACT MY CRANIUM',
  'TAKE ME TO YOUR BIN LEADER — NOT THE TIP!',
  'WORST SAUCER INTERIOR EVER',
  'I LEFT MY KEYS IN HANGAR 18',
];

const ALIEN_PUNCH_QUOTES: readonly string[] = [
  'OW! MY TELEPATHIC FOREHEAD!',
  'DO NOT COMPACT MY CRANIUM',
  '*BEEP* EARTHLINGS HAVE ZERO CHILL!',
];

const ALIEN_FIRE_QUOTES: readonly string[] = [
  'MY EXOSKELETON IS ON FIRE!!',
  'AAAH!! TOO HOT!!',
  'MY EXOSKELETON IS ON FIRE!!',
  'ABORT! THERMAL OVERLOAD!!',
];

const ALIEN_PLANET_IDLE_QUOTES: readonly string[] = [
  'WAIT — IS THAT AN EARTH GARBAGE TRUCK?!',
  'WHO LEFT THE STARGATE UNLOCKED?!',
  'WE DO NOT EVEN PAY COUNCIL RATES ON XENON-9!',
  'HONEY, THE EARTH BIN MAN CAME THROUGH THE WORMHOLE!',
  'THIS IS PLANET XENON-9 — WRONG SUBURB, MATE!',
  'DID EARTH REALLY OUTSOURCE BIN DAY TO DEEP SPACE?!',
];

const ALIEN_PLANET_PANIC_QUOTES: readonly string[] = [
  'EARTHLINGS ARE INVADING XENON-9 IN A BIN TRUCK!!',
  'CALL THE GALACTIC COUNCIL — A GARBO IS LOOSE!!',
  'MY XENON-9 LAWN! NOT THE CLAW!!',
  'CLOSE THE STARGATE!! CLOSE THE STARGATE!!',
];

const SCIENTIST_LAB_QUOTES: Record<LabStyle, readonly string[]> = {
  blackhole: [
    'CALIBRATING GRAVITON FLUX...',
    'EVENT HORIZON CONTAINMENT AT 99.4%!',
    'DO NOT TOUCH THE SINGULARITY SWITCH!',
    'ANY LOOSE CRATES WILL GET SPAGHETTIFIED!',
  ],
  antigrav: [
    'WHO PUT A BIN IN THE ANTI-GRAV?!',
    'CALIBRATING GRAVITON FLUX...',
    'ZERO-G BUOYANCY NOMINAL!',
    'MY COFFEE MUG FLOATED AWAY AGAIN...',
  ],
  helio: [
    'DO NOT OVERLOAD THE FUEL BAY!',
    'MAX ONE FULL BIN — TWO BINS = MELTDOWN!',
    'SOLAR-LANCE SAFE MELTS AT 3,200 DEGREES!',
    'MONITORING HELIO-VORTEX PLASMA CORE...',
  ],
  stargate: [
    'CHEVRON SEVEN LOCKED — XENON-9 LINK LIVE!',
    'WAIT — WHY IS A BIN TRUCK IN HANGAR 51?!',
    'CALIBRATING WORMHOLE TELEMETRY...',
    'KEEP ALIENS OUT OF EARTH SUBURBS!',
  ],
  cthulhu: [
    'SPECIMEN CTHULHU VITALS NOMINAL — DO NOT TAP GLASS!',
    'HOW DID A COUNCIL WHEELIE BIN GET INSIDE THE STASIS TANK?!',
    'DO NOT PRESS THE BIG RED BUTTON!',
    'STASIS FLUID AT 98% — TENTACLE ACTIVITY ELEVATED!',
  ],
};

const SCIENTIST_PANIC_QUOTES: readonly string[] = [
  'HEY! THAT LAB COAT IS GOVERNMENT ISSUE!',
  'MY SAFETY GOGGLES DO NOTHING!!',
  'STOP! MY PEER-REVIEWED DATA!!',
  'SECURITY!! THE GARBO IS IN THE LAB!!',
];

const SCIENTIST_BH_QUOTES: readonly string[] = [
  'AAAH!! SPAGHETTIFICATION!!',
  'WHO FLIPPED THE SINGULARITY SWITCH?!',
  'MY CLIPBOARD!! MY GRAVITONS!!',
];

const SCIENTIST_FIRE_QUOTES: readonly string[] = [
  'MY LAB COAT IS ON FIRE!!',
  'THERMAL CONTAINMENT BREACH!! AAAH!!',
  'I TOLD YOU NOT TO LOAD TWO BINS!!',
];

const COLOR_LASER_ACTIVE = new THREE.Color(0xff1a3c);
const COLOR_LASER_WARN = new THREE.Color(0xffaa00);
const COLOR_BEACON_SAFE = new THREE.Color(0x22ff66);
const COLOR_BEACON_WARN = new THREE.Color(0xffaa00);
const COLOR_BEACON_ACTIVE = new THREE.Color(0xff1a3c);
const COLOR_BEACON_OFF = new THREE.Color(0x272b36);

const COLOR_OOZE_A = new THREE.Color(0x39ff14);
const COLOR_OOZE_B = new THREE.Color(0x9dff00);
const COLOR_SPARK_YELLOW = new THREE.Color(0xffee55);
const COLOR_SPARK_RED = new THREE.Color(0xff3355);
const COLOR_PLASMA_CYAN = new THREE.Color(0x00f5ff);
const COLOR_PLASMA_MINT = new THREE.Color(0x67ffd9);
const COLOR_VIOLET_GLOW = new THREE.Color(0xb84dff);
const COLOR_GOLD_GLOW = new THREE.Color(0xffd700);
const COLOR_ORANGE_FIRE = new THREE.Color(0xff7b1c);
const COLOR_SMOKE_GREY = new THREE.Color(0xa1a8b8);

function flatMat(
  color: number,
  roughness = 0.78,
  metalness = 0.08,
  emissive = 0x000000,
  emissiveIntensity = 0
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    flatShading: true,
  });
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shortestAngleDiff(current: number, target: number): number {
  let diff = (target - current + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

/**
 * Merges a list of positioned geometries into a single non-indexed BufferGeometry
 * (used for shared uniform-material meshes like glowing barrel ooze).
 */
function mergeSimpleGeometries(parts: Array<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }>): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  for (let i = 0; i < parts.length; i++) {
    const src = parts[i].geo;
    const mat = parts[i].matrix;
    normalMat.getNormalMatrix(mat);
    const geo = src.index ? src.toNonIndexed() : src;
    const gPos = geo.getAttribute('position');
    let gNorm = geo.getAttribute('normal');
    if (!gNorm) {
      geo.computeVertexNormals();
      gNorm = geo.getAttribute('normal');
    }
    for (let v = 0; v < gPos.count; v++) {
      vPos.fromBufferAttribute(gPos, v).applyMatrix4(mat);
      positions.push(vPos.x, vPos.y, vPos.z);
      vNorm.fromBufferAttribute(gNorm, v).applyMatrix3(normalMat).normalize();
      normals.push(vNorm.x, vNorm.y, vNorm.z);
    }
    if (geo !== src) geo.dispose();
    src.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.computeBoundingSphere();
  return out;
}

// ============================================================================
// Area51Manager
// ============================================================================

export class Area51Manager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: Area51Callbacks;
  private readonly enabled: boolean;

  private readonly grabbables: GrabbableEntity[] = [];
  private readonly laserGates: LaserGateRecord[] = [];
  private readonly barrels: RadioactiveBarrelRecord[] = [];
  private readonly aliens: RoswellAlienRecord[] = [];
  private readonly workingScientists: WorkingScientistRecord[] = [];
  private readonly labProps: LabPropRecord[] = [];

  // Sector 51 experimental installations & VFX systems
  private readonly checkpoints: SecurityCheckpointRecord[] = [];
  private stargateA: StargateRecord | null = null;
  private stargateB: StargateRecord | null = null;
  private stargateCooldown = 0;
  private energyBeamRig: EnergyBeamRigRecord | null = null;
  private antiGravPad: AntiGravPadRecord | null = null;
  private blackHoleGen: BlackHoleGeneratorRecord | null = null;
  private ufoBlueprintsPedestal: UfoBlueprintsPedestalRecord | null = null;
  private cthulhuHangar: CthulhuHangarRecord | null = null;
  private readonly activeBeamUps: AlienBeamUpRecord[] = [];
  private readonly securityProjectiles: SecurityProjectileRecord[] = [];
  private nextProjectileIndex = 0;

  // Pooled Super-Heated Fire & Ember System (up to 24 active flames)
  private readonly fireSpots: FireSpotRecord[] = [];
  private nextFireSpotIndex = 0;
  private readonly heatedMaterials: HeatedMaterialRecord[] = [];

  // Pooled Persistent Scorch Burn Ribbon Decals (96 flat ground-aligned charred streaks)
  private readonly scorchDecals: ScorchDecalRecord[] = [];
  private nextScorchIndex = 0;
  private lastScorchPos: THREE.Vector3 | null = null;
  private lastScorchTime = -999;

  // Cached procedural lab textures per style
  private readonly labScreenTextures = new Map<LabStyle, THREE.CanvasTexture | null>();
  private readonly labWhiteboardTextures = new Map<LabStyle, THREE.CanvasTexture | null>();
  private workingScientistCounter = 0;
  private labPropCounter = 0;

  // Shared pulsing material (O(1) animation across all barrels)
  private barrelOozeMat: THREE.MeshStandardMaterial | null = null;

  // 48 pooled ooze / electric spark / plasma sphere particles (1 draw call!)
  private readonly particles: PooledParticle[] = [];
  private particleMesh: THREE.InstancedMesh | null = null;
  private particleActiveCount = 0;
  private particleMatrixDirty = false;
  private particleColorDirty = false;
  private nextParticleIndex = 0;

  private elapsed = 0;
  private bubbleCounter = 0;

  // Scratch math objects
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks: Area51Callbacks = {}
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks;

    this.enabled = Boolean(layout.area51?.enabled);
    if (!this.enabled || !layout.area51) return;

    this.initParticlePool();
    this.initFirePool();
    this.initScorchPool();
    this.initSecurityProjectilePool();
    this.buildLaserGates(layout.area51.laserGates);
    this.spawnRadioactiveBarrels(layout.area51.barrelSpawns);
    // Single UFO model policy: mini_ufo grabbables are intentionally removed!
    this.spawnAmbientRoswellAliens(layout.area51.hangars, layout.area51.alienPlanet?.alienSpawns);

    if (layout.area51.checkpointPos) {
      this.checkpoints.push(
        this.buildSecurityCheckpoint(
          layout.area51.checkpointPos,
          '✓ BIN TRUCK OMEGA CLEARANCE VERIFIED — WAVE HIM THROUGH!'
        )
      );
    }
    if (layout.area51.hangar51CheckpointPos) {
      this.checkpoints.push(
        this.buildSecurityCheckpoint(
          layout.area51.hangar51CheckpointPos,
          'STARGATE CLEARANCE — DRIVE RIGHT IN!'
        )
      );
    }
    if (layout.area51.stargateA && layout.area51.stargateB) {
      this.stargateA = this.buildStargate(
        'A',
        layout.area51.stargateA,
        layout.area51.stargateAYaw ?? 0
      );
      this.stargateB = this.buildStargate(
        'B',
        layout.area51.stargateB,
        layout.area51.stargateBYaw ?? Math.PI
      );
      this.buildResearchLabEquipment(
        layout.area51.stargateA,
        'stargate',
        layout.area51.stargateAYaw ?? 0
      );
    }
    if (layout.area51.energyBeamPos) {
      this.buildEnergyBeamRig(layout.area51.energyBeamPos, layout.area51.energyBeamTargetPos);
      this.buildResearchLabEquipment(layout.area51.energyBeamPos, 'helio');
    }
    if (layout.area51.antiGravPadPos) {
      this.buildAntiGravPad(layout.area51.antiGravPadPos);
      this.buildResearchLabEquipment(layout.area51.antiGravPadPos, 'antigrav');
    }
    if (layout.area51.blackHoleGenPos) {
      this.buildBlackHoleGenerator(layout.area51.blackHoleGenPos);
      this.buildResearchLabEquipment(layout.area51.blackHoleGenPos, 'blackhole');
    }
    if (layout.area51.alienPlanet?.ufoBlueprintsPos) {
      this.buildUfoBlueprintsPedestal(layout.area51.alienPlanet.ufoBlueprintsPos);
    }
    const cthulhuHangarInfo = layout.area51.hangars.find((h) => h.id === 'hangar_09_cthulhu');
    if (cthulhuHangarInfo) {
      this.buildCthulhuHangar(cthulhuHangarInfo);
    }
  }

  private getEarthParent(): THREE.Object3D {
    return this.layout.area51?.earthWorldGroup ?? this.scene;
  }

  private getAlienParent(): THREE.Object3D {
    return this.layout.area51?.alienPlanetGroup ?? this.scene;
  }

  /**
   * Returns true if a world position is located on Planet Xenon-9 (supports z = -1800 or any dynamic centerZ).
   */
  public isOnAlienPlanet(pos: THREE.Vector3): boolean {
    const planet = this.layout.area51?.alienPlanet;
    if (!planet) return false;
    const thresholdZ = Math.min(-400, planet.centerZ + planet.halfExtent + 140);
    return pos.z < thresholdZ;
  }

  // ============================================================================
  // Public API
  // ============================================================================

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    if (!this.enabled) return [];
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.aliens.length; i++) {
      const b = this.aliens[i].activeBubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    for (let i = 0; i < this.workingScientists.length; i++) {
      const b = this.workingScientists[i].activeBubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    for (let i = 0; i < this.checkpoints.length; i++) {
      const b = this.checkpoints[i].bubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    if (this.energyBeamRig?.statusBubble && this.energyBeamRig.statusBubble.ttl > 0) {
      out.push(this.energyBeamRig.statusBubble);
    }
    if (this.cthulhuHangar?.cthulhuBubble && this.cthulhuHangar.cthulhuBubble.ttl > 0) {
      out.push(this.cthulhuHangar.cthulhuBubble);
    }
    return out;
  }

  /**
   * Sync stolen blueprints visual state on shift start (e.g. if already stolen in save data).
   */
  public setBlueprintsStolen(stolen: boolean): void {
    if (!this.blackHoleGen) return;
    this.blackHoleGen.blueprintsStolenLocal = stolen;
    this.blackHoleGen.folderGroup.visible = !stolen;
  }

  /**
   * Sync stolen Hangar 23 Solar-Lance Blueprints visual state on shift start.
   * If already stolen on load, cleanly show the melted puddle with blueprints & beacon hidden.
   * If NOT stolen, ensure the safe starts intact, locked, clearly labeled & ready to melt!
   */
  public setEnergyWeaponTechStolen(stolen: boolean): void {
    if (!this.energyBeamRig) return;
    const rig = this.energyBeamRig;
    rig.energyWeaponTechStolenLocal = stolen;
    if (stolen) {
      rig.safeState = 'melted';
      rig.safeMeltProgress = 1;
      rig.safeMeshGroup.scale.set(1.38, 0.12, 1.38);
      for (let i = 0; i < rig.safeMaterials.length; i++) {
        rig.safeMaterials[i].color.setHex(0x2a1814);
        rig.safeMaterials[i].emissive.setHex(0xff3300);
        rig.safeMaterials[i].emissiveIntensity = 0.35;
      }
      rig.safeBody.collisionFilterMask = 0;
      rig.safeBody.position.set(rig.safePos.x, -60, rig.safePos.z);
      rig.safeFloatingLabel.visible = false;
      rig.solarLanceBlueprintsGroup.visible = false;
    } else {
      rig.safeState = 'locked';
      rig.safeMeltProgress = 0;
      rig.safeMeshGroup.scale.set(1, 1, 1);
      for (let i = 0; i < rig.safeMaterials.length; i++) {
        rig.safeMaterials[i].color.setHex(rig.safeBaseColors[i] ?? 0x2c3543);
        rig.safeMaterials[i].emissive.setHex(0x000000);
        rig.safeMaterials[i].emissiveIntensity = 0;
      }
      rig.safeBody.collisionFilterMask = CHECKPOINT_BARRIER_MASK;
      rig.safeBody.position.set(rig.safePos.x, rig.groundY + 1.0, rig.safePos.z);
      rig.safeFloatingLabel.visible = true;
      rig.solarLanceBlueprintsGroup.visible = false;
    }
  }

  /**
   * Sync stolen Planet Xenon-9 UFO Tractor-Beam Blueprints visual state on shift start.
   */
  public setUfoBlueprintsStolen(stolen: boolean): void {
    if (!this.ufoBlueprintsPedestal) return;
    this.ufoBlueprintsPedestal.stolenLocal = stolen;
    this.ufoBlueprintsPedestal.hologramGroup.visible = !stolen;
    this.ufoBlueprintsPedestal.beamCone.visible = !stolen;
  }

  /**
   * Breaks the active scorch ribbon chain so the next laser contact starts a fresh trail.
   */
  public resetScorchTrail(): void {
    this.lastScorchPos = null;
    this.lastScorchTime = -999;
  }

  /**
   * Stamps a continuous ground-aligned charred burn ribbon segment slightly above ground (y = groundY + 0.035).
   * Geometry is pre-rotated into the XZ plane (`geo.rotateX(-PI/2)`), so rotating strictly around Y keeps
   * EVERY ribbon segment 100% flat on the ground and smoothly linked head-to-tail along prevPos -> currPos!
   * Used both by Hangar 23's Overcharged Helio-Vortex beam AND the truck's Solar-Lance Melter Beam!
   */
  public spawnScorchMark(pos: THREE.Vector3, width = 0.85): void {
    if (this.scorchDecals.length === 0) return;

    const w = Math.max(0.45, Math.min(width, 3.6));
    const canChain =
      this.lastScorchPos !== null && this.elapsed - this.lastScorchTime <= 0.45;

    if (canChain && this.lastScorchPos) {
      const dx = pos.x - this.lastScorchPos.x;
      const dz = pos.z - this.lastScorchPos.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.14) {
        this.lastScorchTime = this.elapsed;
        return;
      }

      if (dist <= 6.0) {
        const slot = this.scorchDecals[this.nextScorchIndex];
        this.nextScorchIndex = (this.nextScorchIndex + 1) % this.scorchDecals.length;

        const mx = (this.lastScorchPos.x + pos.x) * 0.5;
        const mz = (this.lastScorchPos.z + pos.z) * 0.5;
        const groundY = this.getGroundY(mx, mz);
        const yaw = Math.atan2(dx, dz);

        slot.active = true;
        slot.mesh.position.set(mx, groundY + 0.035, mz);
        slot.mesh.rotation.set(0, yaw, 0);
        slot.mesh.scale.set(w, 1, dist + w * 0.45);
        slot.mesh.visible = true;

        this.lastScorchPos.copy(pos);
        this.lastScorchTime = this.elapsed;
        return;
      }
    }

    // Start a fresh burn ribbon trail with a flat feathered anchor char patch
    const slot = this.scorchDecals[this.nextScorchIndex];
    this.nextScorchIndex = (this.nextScorchIndex + 1) % this.scorchDecals.length;

    const groundY = this.getGroundY(pos.x, pos.z);
    slot.active = true;
    slot.mesh.position.set(pos.x, groundY + 0.035, pos.z);
    slot.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    slot.mesh.scale.set(w, 1, w * 1.15);
    slot.mesh.visible = true;

    if (!this.lastScorchPos) {
      this.lastScorchPos = pos.clone();
    } else {
      this.lastScorchPos.copy(pos);
    }
    this.lastScorchTime = this.elapsed;
  }

  /**
   * Returns context-sensitive [E] prompt when player is near Sector 51 experimental controls
   * or Planet Xenon-9's UFO Tractor-Beam Blueprints pedestal.
   */
  public getInteractPrompt(
    playerPos: THREE.Vector3,
    blueprintsAlreadyStolen: boolean,
    energyWeaponTechAlreadyStolen = false,
    ufoBlueprintsAlreadyStolen = false
  ): string | null {
    if (!this.enabled) return null;

    if (this.ufoBlueprintsPedestal) {
      const ufoStolen = ufoBlueprintsAlreadyStolen || this.ufoBlueprintsPedestal.stolenLocal;
      if (!ufoStolen) {
        const distUfoBp = Math.hypot(
          playerPos.x - this.ufoBlueprintsPedestal.pos.x,
          playerPos.z - this.ufoBlueprintsPedestal.pos.z
        );
        if (distUfoBp <= INTERACT_RADIUS) {
          return '🛸 [E] Steal UFO Tractor-Beam Blueprints';
        }
      }
    }

    if (this.blackHoleGen) {
      const alreadyStolen = blueprintsAlreadyStolen || this.blackHoleGen.blueprintsStolenLocal;
      if (!alreadyStolen) {
        const distDesk = Math.hypot(
          playerPos.x - this.blackHoleGen.deskPos.x,
          playerPos.z - this.blackHoleGen.deskPos.z
        );
        if (distDesk <= INTERACT_RADIUS) {
          return '📄 [E] Steal Singularity Compactor Blueprints';
        }
      }

      if (!this.blackHoleGen.activated) {
        const distConsole = Math.hypot(
          playerPos.x - this.blackHoleGen.consolePos.x,
          playerPos.z - this.blackHoleGen.consolePos.z
        );
        const distReactor = Math.hypot(
          playerPos.x - this.blackHoleGen.reactorPos.x,
          playerPos.z - this.blackHoleGen.reactorPos.z
        );
        if (distConsole <= INTERACT_RADIUS || distReactor <= INTERACT_RADIUS + 1.4) {
          return '🕳️ [E] Activate Experimental Black Hole Generator (DANGER!)';
        }
      }
    }

    if (this.energyBeamRig) {
      const rig = this.energyBeamRig;
      const techStolen = energyWeaponTechAlreadyStolen || rig.energyWeaponTechStolenLocal;

      // Locked / Melted Steel Safe & Solar-Lance Blueprints
      const distSafe = Math.hypot(playerPos.x - rig.safePos.x, playerPos.z - rig.safePos.z);
      if (distSafe <= INTERACT_RADIUS) {
        if (rig.safeState === 'locked') {
          return '🔒 Locked Blueprint Safe — melt it with the Overcharged Helio-Vortex!';
        }
        if (rig.safeState === 'melting') {
          return '🔥 Safe is melting red-hot... stand back!';
        }
        if (!techStolen) {
          return '⚡ [E] Steal Solar-Lance Blueprints';
        }
      }

      // Helio-Vortex Fire Button Console
      if (rig.mode !== 'overcharge') {
        const distFireConsole = Math.hypot(
          playerPos.x - rig.fireConsolePos.x,
          playerPos.z - rig.fireConsolePos.z
        );
        if (distFireConsole <= INTERACT_RADIUS) {
          if (rig.mode === 'test_fire') {
            return '⚡ [E] Stop Helio-Vortex Incinerator';
          }
          if (rig.loadedBinCount === 0) {
            return '🔥 [E] Fire Helio-Vortex (Load 1 Full Bin in Fuel Bay first!)';
          }
          if (rig.loadedBinCount === 1) {
            return '⚡ [E] Fire Helio-Vortex Incinerator (1 Full Bin Ready!)';
          }
          return `🔥 [E] FIRE HELIO-VORTEX (⚠ OVERLOAD: ${rig.loadedBinCount} BINS!)`;
        }
      }
    }

    if (this.cthulhuHangar) {
      const ch = this.cthulhuHangar;
      const distBtn = Math.hypot(playerPos.x - ch.buttonPos.x, playerPos.z - ch.buttonPos.z);
      if (distBtn <= INTERACT_RADIUS) {
        return '🔴 [E] Press BIG RED BUTTON';
      }
      if (!ch.glassShattered) {
        const distTap = Math.hypot(playerPos.x - ch.tapPos.x, playerPos.z - ch.tapPos.z);
        const distCenter = Math.hypot(playerPos.x - ch.centerX, playerPos.z - ch.centerZ);
        if (distTap <= INTERACT_RADIUS || distCenter <= 4.4) {
          return '🐙 [E] Tap Cthulhu Stasis Tank Glass';
        }
      }
    }

    return null;
  }

  /**
   * Attempts to interact with nearby Sector 51 controls (Blueprints Desk, Black Hole Generator,
   * Hangar 23 Helio-Vortex Incinerator / Meltable Safe, and Planet Xenon-9 UFO Blueprints).
   */
  public tryInteract(
    playerPos: THREE.Vector3,
    blueprintsAlreadyStolen: boolean,
    energyWeaponTechAlreadyStolen = false,
    ufoBlueprintsAlreadyStolen = false
  ): boolean {
    if (!this.enabled) return false;

    if (this.ufoBlueprintsPedestal) {
      const ufoStolen = ufoBlueprintsAlreadyStolen || this.ufoBlueprintsPedestal.stolenLocal;
      if (!ufoStolen) {
        const distUfoBp = Math.hypot(
          playerPos.x - this.ufoBlueprintsPedestal.pos.x,
          playerPos.z - this.ufoBlueprintsPedestal.pos.z
        );
        if (distUfoBp <= INTERACT_RADIUS) {
          this.ufoBlueprintsPedestal.stolenLocal = true;
          this.ufoBlueprintsPedestal.hologramGroup.visible = false;
          this.ufoBlueprintsPedestal.beamCone.visible = false;
          const sparkPos = this.ufoBlueprintsPedestal.pos.clone().add(new THREE.Vector3(0, 1.5, 0));
          this.emitSparkBurst(sparkPos, 18, COLOR_PLASMA_CYAN, COLOR_PLASMA_MINT, 3.0, 8.2, 1.0, 5.5);
          this.callbacks.onStealUfoBlueprints?.(this.ufoBlueprintsPedestal.pos.clone());
          return true;
        }
      }
    }

    if (this.blackHoleGen) {
      const alreadyStolen = blueprintsAlreadyStolen || this.blackHoleGen.blueprintsStolenLocal;
      if (!alreadyStolen) {
        const distDesk = Math.hypot(
          playerPos.x - this.blackHoleGen.deskPos.x,
          playerPos.z - this.blackHoleGen.deskPos.z
        );
        if (distDesk <= INTERACT_RADIUS) {
          this.blackHoleGen.blueprintsStolenLocal = true;
          this.blackHoleGen.folderGroup.visible = false;
          const sparkPos = this.blackHoleGen.deskPos.clone().add(new THREE.Vector3(0, 1.1, 0));
          this.emitSparkBurst(sparkPos, 14, COLOR_GOLD_GLOW, COLOR_PLASMA_CYAN, 2.5, 6.8, 0.9, 6.5);
          this.callbacks.onStealBlueprints?.(this.blackHoleGen.deskPos.clone());
          return true;
        }
      }

      if (!this.blackHoleGen.activated) {
        const distConsole = Math.hypot(
          playerPos.x - this.blackHoleGen.consolePos.x,
          playerPos.z - this.blackHoleGen.consolePos.z
        );
        const distReactor = Math.hypot(
          playerPos.x - this.blackHoleGen.reactorPos.x,
          playerPos.z - this.blackHoleGen.reactorPos.z
        );
        if (distConsole <= INTERACT_RADIUS || distReactor <= INTERACT_RADIUS + 1.4) {
          this.blackHoleGen.activated = true;
          this.blackHoleGen.consoleLightMat.color.setHex(0xff2255);
          const spawnPos = this.blackHoleGen.reactorPos.clone().add(new THREE.Vector3(0, 3.6, 0));
          this.emitSparkBurst(spawnPos, 20, COLOR_VIOLET_GLOW, COLOR_PLASMA_CYAN, 4.0, 10.5, 1.15, 4.0);
          this.callbacks.onActivateBlackHoleGenerator?.(spawnPos);
          return true;
        }
      }
    }

    if (this.energyBeamRig) {
      const rig = this.energyBeamRig;
      const techStolen = energyWeaponTechAlreadyStolen || rig.energyWeaponTechStolenLocal;

      // Locked / Melted Safe interaction
      const distSafe = Math.hypot(playerPos.x - rig.safePos.x, playerPos.z - rig.safePos.z);
      if (distSafe <= INTERACT_RADIUS) {
        if (rig.safeState === 'melted' && !techStolen) {
          rig.energyWeaponTechStolenLocal = true;
          rig.solarLanceBlueprintsGroup.visible = false;
          const sparkPos = rig.safePos.clone().add(new THREE.Vector3(0, 1.0, 0));
          this.emitSparkBurst(sparkPos, 18, COLOR_PLASMA_CYAN, COLOR_GOLD_GLOW, 2.8, 7.8, 1.0, 6.0);
          this.callbacks.onStealEnergyWeaponTech?.(rig.safePos.clone());
          return true;
        }
        if (rig.safeState === 'locked') {
          rig.statusBubble = {
            id: `area51_safe_locked_${++this.bubbleCounter}`,
            text: '🔒 LOCKED SAFE! OVERCHARGE HELIO-VORTEX WITH 2+ FULL BINS TO MELT IT!',
            worldPos: new THREE.Vector3(rig.safePos.x, rig.groundY + 2.4, rig.safePos.z),
            mood: 'annoyed',
            ttl: 3.6,
            maxTtl: 3.6,
          };
          this.callbacks.onFuelBayEmpty?.(
            'Locked Blueprint Safe — overload the Helio-Vortex with 2+ full bins to melt it!',
            rig.safePos.clone()
          );
          return true;
        }
      }

      // Helio-Vortex Fire Console interaction
      if (rig.mode !== 'overcharge') {
        const distFireConsole = Math.hypot(
          playerPos.x - rig.fireConsolePos.x,
          playerPos.z - rig.fireConsolePos.z
        );
        if (distFireConsole <= INTERACT_RADIUS) {
          if (rig.mode === 'test_fire') {
            rig.mode = 'idle';
            rig.activeTimer = 0;
            rig.beamGroup.visible = false;
            return true;
          }

          const binsToConsume = rig.loadedFullBins.filter(
            (b) => b.isBin && !b.isEmptied && !b.isInHopper
          );

          if (binsToConsume.length === 0) {
            const msg = 'Wheel a full wheelie bin into the Fuel Bay first!';
            rig.statusBubble = {
              id: `area51_fuel_empty_${++this.bubbleCounter}`,
              text: `⚠ ${msg.toUpperCase()}`,
              worldPos: new THREE.Vector3(
                rig.fireConsolePos.x,
                rig.groundY + 3.2,
                rig.fireConsolePos.z
              ),
              mood: 'annoyed',
              ttl: 3.6,
              maxTtl: 3.6,
            };
            this.callbacks.onFuelBayEmpty?.(msg, rig.fireConsolePos.clone());
            return true;
          }

          // Consume rubbish in every full bin inside the Fuel Bay!
          for (let bIdx = 0; bIdx < binsToConsume.length; bIdx++) {
            const bin = binsToConsume[bIdx];
            const binPos = new THREE.Vector3(
              bin.body.position.x,
              bin.body.position.y + 0.65,
              bin.body.position.z
            );
            this.emitSparkBurst(
              binPos,
              12,
              binsToConsume.length >= 2 ? COLOR_ORANGE_FIRE : COLOR_OOZE_A,
              COLOR_SPARK_YELLOW,
              2.6,
              7.2,
              0.92,
              8.0
            );
            this.callbacks.onGarbageBinConsumed?.(bin);
            if (!bin.isEmptied) {
              bin.isEmptied = true;
            }
          }

          if (binsToConsume.length === 1) {
            // 1 FULL BIN: Controlled 6.5s cyan incineration beam straight into shielded target!
            rig.mode = 'test_fire';
            rig.activeTimer = ENERGY_TEST_FIRE_DURATION;
            rig.beamGroup.visible = true;
            rig.beamCoreMat.color.setHex(0xd8fff5);
            rig.beamAuraMat.color.setHex(0x00f5ff);
            rig.beamAuraMat.opacity = 0.44;
            rig.impactOrbMat.color.setHex(0x00f5ff);
            rig.fireConsoleLightMat.color.setHex(0x00f5ff);
            const sparkPos = rig.turretPos.clone().add(new THREE.Vector3(0, 3.2, 0));
            this.emitSparkBurst(sparkPos, 14, COLOR_PLASMA_CYAN, COLOR_OOZE_A, 3.2, 8.2, 0.95, 8.0);
          } else {
            // 2+ FULL BINS: THERMAL OVERCHARGE (12.5s wildly flailing red-orange superheated beam)!
            rig.mode = 'overcharge';
            rig.activeTimer = ENERGY_OVERCHARGE_DURATION;
            rig.overchargeElapsed = 0;
            rig.fireSpawnCooldown = 0;
            rig.fireCallbackCooldown = 0;
            rig.scorchCooldown = 0;
            rig.beamGroup.visible = true;
            rig.beamCoreMat.color.setHex(0xfff5d6);
            rig.beamAuraMat.color.setHex(0xff3300);
            rig.beamAuraMat.opacity = 0.65;
            rig.impactOrbMat.color.setHex(0xff5500);
            rig.fireConsoleLightMat.color.setHex(0xff2233);
            const sparkPos = rig.turretPos.clone().add(new THREE.Vector3(0, 3.2, 0));
            this.emitSparkBurst(
              sparkPos,
              20,
              COLOR_ORANGE_FIRE,
              COLOR_SPARK_RED,
              4.0,
              11.5,
              1.18,
              9.0
            );
            this.callbacks.onEnergyWeaponOvercharge?.(sparkPos);
          }
          return true;
        }
      }
    }

    if (this.cthulhuHangar) {
      const ch = this.cthulhuHangar;
      const distBtn = Math.hypot(playerPos.x - ch.buttonPos.x, playerPos.z - ch.buttonPos.z);
      if (distBtn <= INTERACT_RADIUS) {
        this.triggerCthulhuBigRedButton();
        return true;
      }
      if (!ch.glassShattered) {
        const distTap = Math.hypot(playerPos.x - ch.tapPos.x, playerPos.z - ch.tapPos.z);
        const distCenter = Math.hypot(playerPos.x - ch.centerX, playerPos.z - ch.centerZ);
        if (distTap <= INTERACT_RADIUS || distCenter <= 4.4) {
          this.triggerCthulhuEscape();
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Precise Event-Horizon Stargate Teleportation (Hangar 51 Gate A <-> Alien Planet Gate B).
   * Triggers strictly when crossing the glowing event horizon plane in local gate coordinates,
   * and ALWAYS exits cleanly out the FRONT (+7.8m along destFrontNormal) facing forward!
   */
  public checkStargateTeleport(
    bodyOrPos: CANNON.Body | THREE.Vector3,
    isBody: boolean,
    currentVel?: THREE.Vector3 | null,
    teleportFn?: (destPos: THREE.Vector3, destYaw: number, rotatedVel: THREE.Vector3) => void
  ): boolean {
    if (!this.enabled || !this.stargateA || !this.stargateB || this.stargateCooldown > 0) {
      return false;
    }

    const posX = isBody
      ? (bodyOrPos as CANNON.Body).position.x
      : (bodyOrPos as THREE.Vector3).x;
    const posY = isBody
      ? (bodyOrPos as CANNON.Body).position.y
      : (bodyOrPos as THREE.Vector3).y;
    const posZ = isBody
      ? (bodyOrPos as CANNON.Body).position.z
      : (bodyOrPos as THREE.Vector3).z;

    let srcGate: StargateRecord | null = null;
    let dstGate: StargateRecord | null = null;

    const portals: Array<[StargateRecord, StargateRecord]> = [
      [this.stargateA, this.stargateB],
      [this.stargateB, this.stargateA],
    ];

    for (let i = 0; i < portals.length; i++) {
      const [candidate, paired] = portals[i];
      const dx = posX - candidate.pos.x;
      const dz = posZ - candidate.pos.z;
      const frontX = Math.sin(candidate.yaw);
      const frontZ = Math.cos(candidate.yaw);
      const rightX = Math.cos(candidate.yaw);
      const rightZ = -Math.sin(candidate.yaw);

      const localZ = dx * frontX + dz * frontZ;
      const localX = dx * rightX + dz * rightZ;
      const localY = posY - (candidate.groundY + 3.2);

      if (Math.abs(localZ) < 1.45 && Math.abs(localX) < 3.7 && Math.abs(localY) < 3.8) {
        srcGate = candidate;
        dstGate = paired;
        break;
      }
    }

    if (!srcGate || !dstGate) return false;

    this.stargateCooldown = STARGATE_COOLDOWN_SEC;

    // Guaranteed Front-Facing Exit strictly ALONG destFrontNormal = (sin(yaw), 0, cos(yaw))
    const exitDirX = Math.sin(dstGate.yaw);
    const exitDirZ = Math.cos(dstGate.yaw);
    const relY = Math.max(0, posY - srcGate.groundY);
    const isFlyingUfo = !isBody && relY >= 1.5;

    const destX = dstGate.pos.x + exitDirX * STARGATE_EXIT_OFFSET;
    const destZ = dstGate.pos.z + exitDirZ * STARGATE_EXIT_OFFSET;
    const destGroundY = this.getGroundY(destX, destZ);
    const destY = isBody
      ? destGroundY + Math.max(0.6, Math.min(relY, 6.0))
      : isFlyingUfo
        ? destGroundY + Math.max(2.6, Math.min(relY, 8.0))
        : destGroundY + Math.max(0.95, Math.min(relY, 2.4));
    const destPos = new THREE.Vector3(destX, destY, destZ);

    // Exit velocity strictly ALONG destFrontNormal so vehicle never gets pushed into back wall/mesa!
    let vx = 0;
    let vy = 0;
    let vz = 0;
    if (currentVel) {
      vx = currentVel.x;
      vy = currentVel.y;
      vz = currentVel.z;
    } else if (isBody) {
      const b = bodyOrPos as CANNON.Body;
      vx = b.velocity.x;
      vy = b.velocity.y;
      vz = b.velocity.z;
    }

    const currentSpeed = Math.hypot(vx, vz);
    const exitSpeed =
      isBody || isFlyingUfo
        ? Math.max(currentSpeed, 11.5)
        : Math.max(currentSpeed, 4.5);
    const rotatedVel = new THREE.Vector3(
      exitDirX * exitSpeed,
      THREE.MathUtils.clamp(vy, -3.5, 4.5),
      exitDirZ * exitSpeed
    );

    if (teleportFn) {
      // OnFootPlayer & FlyableUfoController both interpret passed yaw as outward normal (sin(yaw), 0, cos(yaw))
      teleportFn(destPos, dstGate.yaw, rotatedVel);
    } else if (isBody) {
      const body = bodyOrPos as CANNON.Body;
      body.position.set(destPos.x, Math.max(destGroundY + 0.95, destPos.y), destPos.z);
      body.velocity.set(rotatedVel.x, rotatedVel.y, rotatedVel.z);
      body.angularVelocity.set(0, 0, 0);
      // Truck local forward is -Z: yaw = atan2(-frontX, -frontZ) aligns -Z strictly with destFrontNormal!
      const vehicleYaw = Math.atan2(-exitDirX, -exitDirZ);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), vehicleYaw);
      body.wakeUp();
    }

    srcGate.flashTimer = 0.75;
    dstGate.flashTimer = 0.95;

    this.emitSparkBurst(
      new THREE.Vector3(srcGate.pos.x, srcGate.groundY + 3.6, srcGate.pos.z),
      14,
      COLOR_PLASMA_CYAN,
      COLOR_PLASMA_MINT,
      3.5,
      10.5,
      1.1,
      5.0
    );
    this.emitSparkBurst(
      new THREE.Vector3(destPos.x, destPos.y + 1.4, destPos.z),
      16,
      COLOR_PLASMA_CYAN,
      COLOR_PLASMA_MINT,
      4.0,
      11.5,
      1.15,
      5.5
    );

    this.callbacks.onPortalTeleport?.(destPos.clone(), dstGate.yaw, dstGate.id);
    return true;
  }

  /**
   * Returns true if a world position is currently hovering inside the Anti-Gravity Test Pad.
   */
  public isPositionOnAntiGravPad(pos: THREE.Vector3): boolean {
    if (!this.enabled || !this.antiGravPad) return false;
    const dx = pos.x - this.antiGravPad.pos.x;
    const dz = pos.z - this.antiGravPad.pos.z;
    return (
      dx * dx + dz * dz <= this.antiGravPad.radius * this.antiGravPad.radius &&
      pos.y >= this.antiGravPad.groundY - 1.2 &&
      pos.y <= this.antiGravPad.groundY + ANTI_GRAV_CEILING + 2.8
    );
  }

  /**
   * Returns anti-gravity pad buoyancy info for any world position (handy for kinematic/on-foot queries).
   */
  public isInAntiGravPad(pos: THREE.Vector3): {
    active: boolean;
    strength: number;
    ceilingY: number;
  } {
    if (!this.enabled || !this.antiGravPad) {
      return { active: false, strength: 0, ceilingY: 0 };
    }
    const dx = pos.x - this.antiGravPad.pos.x;
    const dz = pos.z - this.antiGravPad.pos.z;
    const dist = Math.hypot(dx, dz);
    const ceilingY = this.antiGravPad.groundY + ANTI_GRAV_CEILING;
    if (dist <= this.antiGravPad.radius && pos.y <= ceilingY + 2.5) {
      const strength = THREE.MathUtils.clamp(1.0 - (dist / this.antiGravPad.radius) * 0.35, 0.35, 1.0);
      return { active: true, strength, ceilingY };
    }
    return { active: false, strength: 0, ceilingY };
  }

  /**
   * Ignites any Roswell Grey Aliens near `pos` within `radius` (e.g. from Overcharged Energy Weapon or fires).
   */
  public igniteAliensNear(pos: THREE.Vector3, radius = 3.6): number {
    if (!this.enabled) return 0;
    const rSq = radius * radius;
    let count = 0;

    for (let i = 0; i < this.aliens.length; i++) {
      const alien = this.aliens[i];
      if (
        alien.state === 'hoppered' ||
        alien.entity.isInHopper ||
        alien.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }
      const b = alien.entity.body;
      const dx = b.position.x - pos.x;
      const dz = b.position.z - pos.z;
      const dy = Math.abs(b.position.y - pos.y);
      if (dy > 3.2 || dx * dx + dz * dz > rSq) continue;

      const wasBurning = alien.burnTimer > 0;
      alien.burnTimer = 5.5 + Math.random() * 2.5;
      alien.rig.burnGroup.visible = true;
      count++;

      if (!alien.knockedOut && alien.state !== 'grabbed') {
        const dist = Math.max(0.01, Math.hypot(dx, dz));
        alien.state = 'panicking';
        alien.panicTimer = Math.max(alien.panicTimer, alien.burnTimer);
        alien.panicAwayX = dx / dist;
        alien.panicAwayZ = dz / dist;
        if (!wasBurning) {
          this.alienSpeak(alien, pickRandom(ALIEN_FIRE_QUOTES), 'panic', true, 3.2, true);
        }
      }
    }

    // Also ignite nearby working lab scientists!
    for (let i = 0; i < this.workingScientists.length; i++) {
      const sci = this.workingScientists[i];
      if (
        sci.state === 'hoppered' ||
        sci.entity.isInHopper ||
        sci.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }
      const b = sci.entity.body;
      const dx = b.position.x - pos.x;
      const dz = b.position.z - pos.z;
      const dy = Math.abs(b.position.y - pos.y);
      if (dy > 3.2 || dx * dx + dz * dz > rSq) continue;

      const wasBurning = sci.burnTimer > 0;
      sci.burnTimer = 5.5 + Math.random() * 2.5;
      sci.rig.burnGroup.visible = true;
      count++;

      if (!sci.knockedOut && sci.state !== 'grabbed') {
        const dist = Math.max(0.01, Math.hypot(dx, dz));
        sci.state = 'panicking';
        sci.panicTimer = Math.max(sci.panicTimer, sci.burnTimer);
        sci.panicAwayX = dx / dist;
        sci.panicAwayZ = dz / dist;
        if (!wasBurning) {
          this.scientistSpeak(sci, pickRandom(SCIENTIST_FIRE_QUOTES), 'panic', 3.2, true);
        }
      }
    }

    return count;
  }

  /**
   * Spawns a hovering overhead Mothership saucer (y=24m), glowing cyan/green tractor beam cone,
   * rising glowing sparkles, and a levitating Roswell Grey Alien rising to the saucer over 2.6s!
   */
  public triggerAlienBeamUp(pos: THREE.Vector3): void {
    if (!this.enabled) return;
    // Cap simultaneous beam-ups to 4 for crisp performance
    if (this.activeBeamUps.length >= 4) {
      const oldest = this.activeBeamUps.shift();
      if (oldest) this.scene.remove(oldest.root);
    }

    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'AlienBeamUpEvent';
    root.position.set(pos.x, groundY, pos.z);

    // 1. Overhead Mothership Saucer hovering at y = 24m
    const mothership = new THREE.Group();
    mothership.position.set(0, ALIEN_MOTHERSHIP_ALTITUDE, 0);

    const hullGroup = new THREE.Group();
    const chromeLight = flatMat(0xdce8f4, 0.22, 0.84);
    const chromeDark = flatMat(0x475569, 0.32, 0.72);
    const topDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 5.4, 1.15, 20), chromeLight);
    topDisc.position.y = 0.45;
    const botDisc = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 2.0, 0.9, 20), chromeDark);
    botDisc.position.y = -0.55;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(2.05, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      flatMat(0x0ea5e9, 0.15, 0.4, 0x00f5ff, 0.55)
    );
    dome.position.y = 0.95;
    hullGroup.add(topDisc, botDisc);
    mergeStaticChildren(hullGroup, { castShadow: false, receiveShadow: false });
    mothership.add(hullGroup, dome);

    // Rotating mothership rim with 12 bright cyan/green plasma ports
    const mothershipRim = new THREE.Group();
    const portGeo = new THREE.SphereGeometry(0.28, 6, 6);
    const cyanPortMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false });
    const greenPortMat = new THREE.MeshBasicMaterial({ color: 0x39ff14, toneMapped: false });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const port = new THREE.Mesh(portGeo, i % 2 === 0 ? cyanPortMat : greenPortMat);
      port.position.set(Math.cos(a) * 5.25, -0.05, Math.sin(a) * 5.25);
      mothershipRim.add(port);
    }
    mothership.add(mothershipRim);

    const bayGlow = new THREE.Mesh(
      new THREE.CircleGeometry(1.85, 18),
      new THREE.MeshBasicMaterial({ color: 0x7effd4, side: THREE.DoubleSide, toneMapped: false })
    );
    bayGlow.rotation.x = Math.PI * 0.5;
    bayGlow.position.y = -1.02;
    mothership.add(bayGlow);
    root.add(mothership);

    // 2. Translucent cyan/green tractor beam cone (y = 0 to y = 24m)
    const beamOuterMat = new THREE.MeshBasicMaterial({
      color: 0x00ffb7,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const beamOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 3.35, ALIEN_MOTHERSHIP_ALTITUDE, 18, 1, true),
      beamOuterMat
    );
    beamOuter.position.y = ALIEN_MOTHERSHIP_ALTITUDE * 0.5;
    root.add(beamOuter);

    const beamInnerMat = new THREE.MeshBasicMaterial({
      color: 0x8efcff,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const beamInner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 1.35, ALIEN_MOTHERSHIP_ALTITUDE, 12, 1, true),
      beamInnerMat
    );
    beamInner.position.y = ALIEN_MOTHERSHIP_ALTITUDE * 0.5;
    root.add(beamInner);

    // 4 rising tractor rings inside beam
    const rings: THREE.Mesh[] = [];
    const ringGeo = new THREE.TorusGeometry(1.0, 0.06, 6, 18);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x39ff14,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    for (let r = 0; r < 4; r++) {
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI * 0.5;
      root.add(ring);
      rings.push(ring);
    }

    // 3. Levitating Roswell Grey Alien rising smoothly from ground to saucer
    const alienRig = this.createRoswellAlienRig();
    alienRig.root.position.set(0, 0.85, 0);
    alienRig.leftArmPivot.rotation.set(-2.5, 0, -0.35);
    alienRig.rightArmPivot.rotation.set(-2.5, 0, 0.35);
    root.add(alienRig.root);

    // 4. Bright cyan absorption flash sphere at y = 22.8m
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0x9effff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const flashSphere = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8), flashMat);
    flashSphere.position.set(0, ALIEN_MOTHERSHIP_ALTITUDE - 1.2, 0);
    flashSphere.visible = false;
    root.add(flashSphere);

    this.scene.add(root);

    this.activeBeamUps.push({
      root,
      mothership,
      mothershipRim,
      beamOuter,
      beamInner,
      beamOuterMat,
      beamInnerMat,
      rings,
      alienRig,
      flashSphere,
      flashMat,
      groundPos: new THREE.Vector3(pos.x, groundY, pos.z),
      age: 0,
      sparkAccum: 0,
      flashTriggered: false,
    });
  }

  /**
   * Fires a pooled glowing security projectile (rifle tracer, cyan plasma bolt, or smoking mini-rocket)
   * from origin toward targetPos.
   */
  public spawnSecurityProjectile(
    origin: THREE.Vector3,
    targetPos: THREE.Vector3,
    weapon: SecurityWeaponKind
  ): void {
    if (!this.enabled || this.securityProjectiles.length === 0) return;

    let slot: SecurityProjectileRecord | null = null;
    for (let tries = 0; tries < this.securityProjectiles.length; tries++) {
      const idx = (this.nextProjectileIndex + tries) % this.securityProjectiles.length;
      if (!this.securityProjectiles[idx].active) {
        slot = this.securityProjectiles[idx];
        this.nextProjectileIndex = (idx + 1) % this.securityProjectiles.length;
        break;
      }
    }
    if (!slot) {
      slot = this.securityProjectiles[this.nextProjectileIndex];
      this.nextProjectileIndex = (this.nextProjectileIndex + 1) % this.securityProjectiles.length;
    }

    const dir = this.tmpVecA.subVectors(targetPos, origin);
    if (dir.lengthSq() < 0.0001) {
      dir.set(0, 0, 1);
    } else {
      dir.normalize();
    }

    const speed = weapon === 'rifle' ? 56.0 : weapon === 'plasma' ? 42.0 : 30.0;
    const damage = weapon === 'rifle' ? 8 : weapon === 'plasma' ? 14 : 24;
    const weaponLabel =
      weapon === 'rifle'
        ? 'Security Rifle'
        : weapon === 'plasma'
          ? 'Alien Plasma Rifle'
          : 'Security Rocket';

    slot.active = true;
    slot.weapon = weapon;
    slot.pos.copy(origin);
    slot.vel.copy(dir).multiplyScalar(speed);
    slot.age = 0;
    slot.maxAge = weapon === 'rocket' ? 4.2 : 2.8;
    slot.damage = damage;
    slot.weaponLabel = weaponLabel;
    slot.smokeAccum = 0;

    slot.rifleMesh.visible = weapon === 'rifle';
    slot.plasmaMesh.visible = weapon === 'plasma';
    slot.rocketGroup.visible = weapon === 'rocket';

    slot.root.position.copy(origin);
    slot.root.lookAt(origin.x + dir.x * 10, origin.y + dir.y * 10, origin.z + dir.z * 10);
    slot.root.visible = true;
  }

  /**
   * Optional horn trigger so nearby ambient Roswell Greys panic & flail when honked at.
   */
  public notifyHorn(originPos: THREE.Vector3, radius = 26): void {
    if (!this.enabled) return;
    const radiusSq = radius * radius;
    for (let i = 0; i < this.aliens.length; i++) {
      const alien = this.aliens[i];
      if (
        alien.state === 'grabbed' ||
        alien.state === 'hoppered' ||
        alien.state === 'ko' ||
        alien.knockedOut
      ) {
        continue;
      }
      const b = alien.entity.body;
      const dx = b.position.x - originPos.x;
      const dz = b.position.z - originPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > radiusSq) continue;

      const dist = Math.max(0.01, Math.sqrt(distSq));
      alien.state = 'panicking';
      alien.panicTimer = 3.2 + Math.random() * 1.4;
      alien.panicAwayX = dx / dist;
      alien.panicAwayZ = dz / dist;
      this.alienSpeak(alien, pickRandom(ALIEN_PANIC_QUOTES), 'panic', true, 2.8, false);
    }

    for (let i = 0; i < this.workingScientists.length; i++) {
      const sci = this.workingScientists[i];
      if (
        sci.state === 'grabbed' ||
        sci.state === 'hoppered' ||
        sci.state === 'ko' ||
        sci.knockedOut
      ) {
        continue;
      }
      const b = sci.entity.body;
      const dx = b.position.x - originPos.x;
      const dz = b.position.z - originPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > radiusSq) continue;

      const dist = Math.max(0.01, Math.sqrt(distSq));
      sci.state = 'panicking';
      sci.panicTimer = 2.6 + Math.random() * 1.2;
      sci.panicAwayX = dx / dist;
      sci.panicAwayZ = dz / dist;
      this.scientistSpeak(sci, pickRandom(SCIENTIST_PANIC_QUOTES), 'panic', 2.6, false);
    }
  }

  public applyPlayerPunch(
    hitPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    damage: number,
    knockback: number
  ): { hitCount: number; koCount: number } {
    if (!this.enabled) return { hitCount: 0, koCount: 0 };

    const rawFwdLen = Math.hypot(forwardDir.x, forwardDir.z);
    const fwdX = rawFwdLen > 0.001 ? forwardDir.x / rawFwdLen : 0;
    const fwdZ = rawFwdLen > 0.001 ? forwardDir.z / rawFwdLen : 1;

    let hitCount = 0;
    let koCount = 0;

    for (let i = 0; i < this.aliens.length; i++) {
      const alien = this.aliens[i];
      if (
        alien.knockedOut ||
        alien.state === 'ko' ||
        alien.state === 'hoppered' ||
        alien.state === 'grabbed' ||
        alien.entity.isInHopper ||
        alien.entity.isGrabbed ||
        alien.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      const { body } = alien.entity;
      const dx = body.position.x - hitPos.x;
      const dz = body.position.z - hitPos.z;
      const dy = Math.abs(body.position.y - hitPos.y);
      if (dy > 2.4) continue;

      const distXZ = Math.hypot(dx, dz);
      const along = dx * fwdX + dz * fwdZ;
      const perp = Math.abs(-dx * fwdZ + dz * fwdX);
      const withinHitZone =
        distXZ <= 2.75 || (along >= -0.35 && along <= 2.9 && perp <= 1.35);
      if (!withinHitZone) continue;

      hitCount++;
      alien.hp = Math.max(0, alien.hp - damage);

      body.linearDamping = 0.25;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      body.velocity.set(
        fwdX * knockback,
        4.6 + knockback * 0.22,
        fwdZ * knockback
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 11
      );

      alien.tumbleTimer = 0;
      if (alien.hp <= 0) {
        alien.knockedOut = true;
        alien.state = 'ko';
        alien.rig.koHaloGroup.visible = true;
        koCount++;
        this.alienSpeak(alien, '*BEEP... BOOP... SHUTTING DOWN*', 'panic', true, 4.0, true);
      } else {
        alien.state = 'tumbled';
        this.alienSpeak(alien, pickRandom(ALIEN_PUNCH_QUOTES), 'panic', true, 2.8, true);
      }
    }

    // Also allow punching working lab scientists!
    for (let i = 0; i < this.workingScientists.length; i++) {
      const sci = this.workingScientists[i];
      if (
        sci.knockedOut ||
        sci.state === 'ko' ||
        sci.state === 'hoppered' ||
        sci.state === 'grabbed' ||
        sci.entity.isInHopper ||
        sci.entity.isGrabbed ||
        sci.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      const { body } = sci.entity;
      const dx = body.position.x - hitPos.x;
      const dz = body.position.z - hitPos.z;
      const dy = Math.abs(body.position.y - hitPos.y);
      if (dy > 2.4) continue;

      const distXZ = Math.hypot(dx, dz);
      const along = dx * fwdX + dz * fwdZ;
      const perp = Math.abs(-dx * fwdZ + dz * fwdX);
      const withinHitZone =
        distXZ <= 2.75 || (along >= -0.35 && along <= 2.9 && perp <= 1.35);
      if (!withinHitZone) continue;

      hitCount++;
      sci.hp = Math.max(0, sci.hp - damage);

      body.linearDamping = 0.25;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      body.velocity.set(
        fwdX * knockback,
        4.6 + knockback * 0.22,
        fwdZ * knockback
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 11
      );

      sci.tumbleTimer = 0;
      if (sci.hp <= 0) {
        sci.knockedOut = true;
        sci.state = 'ko';
        sci.rig.koHaloGroup.visible = true;
        koCount++;
        this.scientistSpeak(sci, 'OW... MY PHD...', 'panic', 4.0, true);
      } else {
        sci.state = 'tumbled';
        this.scientistSpeak(sci, pickRandom(SCIENTIST_PANIC_QUOTES), 'panic', 2.8, true);
      }
    }

    return { hitCount, koCount };
  }

  public update(
    dt: number,
    truckBody: CANNON.Body,
    focusPos: THREE.Vector3,
    onFootPos?: THREE.Vector3 | null,
    cullDist = 115,
    extras?: Area51UpdateExtras
  ): void {
    if (!this.enabled) return;

    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsed += safeDt;
    const cullDistSq = cullDist * cullDist;

    // Pulse shared radioactive ooze material in O(1)
    if (this.barrelOozeMat) {
      this.barrelOozeMat.emissiveIntensity = 0.75 + Math.sin(this.elapsed * 4.2) * 0.16;
    }

    const ufoPos = extras?.ufoPos ?? null;
    const extraGrabbables = extras?.grabbables;

    this.updateLaserGates(safeDt, truckBody, onFootPos ?? null);
    this.updateSecurityCheckpoints(safeDt, truckBody, onFootPos ?? null, ufoPos);
    this.updateStargates(safeDt);
    this.updateEnergyBeamRig(
      safeDt,
      truckBody,
      onFootPos ?? null,
      extraGrabbables,
      extras?.extraDynamicBodies
    );
    this.updateAntiGravPad(
      safeDt,
      truckBody,
      extraGrabbables,
      extras?.onFootBody ?? null,
      extras?.extraDynamicBodies,
      extras?.truckInput
    );
    this.updateBlackHoleGenerator(safeDt);
    this.updateUfoBlueprintsPedestal(safeDt);
    this.updateCthulhuHangar(safeDt);
    this.updateAlienBeamUps(safeDt);
    this.updateSecurityProjectiles(safeDt, truckBody, onFootPos ?? null, ufoPos);
    this.updateBarrels(safeDt, focusPos, cullDistSq);
    this.updateLabProps(focusPos, cullDistSq);
    this.updateAliens(safeDt, truckBody, focusPos, onFootPos ?? null, cullDistSq);
    this.updateWorkingScientists(safeDt, truckBody, focusPos, onFootPos ?? null, cullDistSq);
    this.updateFireSpots(safeDt);
    this.updateHeatedMaterials(safeDt);
    this.updateParticles(safeDt);
  }

  // ============================================================================
  // Terrain Helper
  // ============================================================================

  private getGroundY(x: number, z: number): number {
    return this.layout.getTerrainHeightAt ? this.layout.getTerrainHeightAt(x, z) : 0;
  }

  // ============================================================================
  // Pooled Ooze / Electric Spark / Plasma Sphere Particles (28 instances, 1 draw call)
  // ============================================================================

  private initParticlePool(): void {
    const geo = new THREE.IcosahedronGeometry(0.16, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    const inst = new THREE.InstancedMesh(geo, mat, PARTICLE_POOL_SIZE);
    inst.frustumCulled = false;
    inst.castShadow = false;
    inst.receiveShadow = false;
    inst.visible = false;

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      inst.setMatrixAt(i, this.zeroMat4);
      inst.setColorAt(i, COLOR_OOZE_A);
      this.particles.push({
        index: i,
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 1,
        startScale: 1,
        age: 0,
        maxAge: 0.6,
        gravity: 12,
      });
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

    this.particleMesh = inst;
    this.scene.add(inst);
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: THREE.Color,
    startScale: number,
    maxAge: number,
    gravity = 12.5
  ): void {
    if (!this.particleMesh) return;

    let slot: PooledParticle | null = null;
    for (let tries = 0; tries < PARTICLE_POOL_SIZE; tries++) {
      const idx = (this.nextParticleIndex + tries) % PARTICLE_POOL_SIZE;
      if (!this.particles[idx].active) {
        slot = this.particles[idx];
        this.nextParticleIndex = (idx + 1) % PARTICLE_POOL_SIZE;
        break;
      }
    }
    if (!slot) {
      slot = this.particles[this.nextParticleIndex];
      this.nextParticleIndex = (this.nextParticleIndex + 1) % PARTICLE_POOL_SIZE;
    }

    if (!slot.active) {
      slot.active = true;
      this.particleActiveCount++;
    }
    slot.pos.set(x, y, z);
    slot.vel.set(vx, vy, vz);
    slot.startScale = startScale;
    slot.scale = startScale;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.gravity = gravity;

    this.particleMesh.setColorAt(slot.index, color);
    this.particleColorDirty = true;
    this.writeParticleMatrix(slot);
  }

  private writeParticleMatrix(p: PooledParticle): void {
    if (!this.particleMesh) return;
    this.tmpScale.setScalar(p.scale);
    this.tmpMat4.compose(p.pos, this.tmpQuat.identity(), this.tmpScale);
    this.particleMesh.setMatrixAt(p.index, this.tmpMat4);
    this.particleMatrixDirty = true;
  }

  private emitSparkBurst(
    pos: THREE.Vector3,
    count: number,
    primaryColor: THREE.Color,
    secondaryColor: THREE.Color,
    speedMin = 3.2,
    speedMax = 8.4,
    scaleBase = 0.85,
    gravity = 13.0
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.55;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      const up = 2.4 + Math.random() * 5.2;
      this.spawnParticle(
        pos.x + (Math.random() - 0.5) * 0.45,
        pos.y + (Math.random() - 0.5) * 0.45,
        pos.z + (Math.random() - 0.5) * 0.45,
        Math.cos(angle) * spd,
        up,
        Math.sin(angle) * spd,
        i % 2 === 0 ? primaryColor : secondaryColor,
        scaleBase * (0.75 + Math.random() * 0.55),
        0.45 + Math.random() * 0.4,
        gravity
      );
    }
  }

  private updateParticles(dt: number): void {
    if (!this.particleMesh) return;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.particleActiveCount = Math.max(0, this.particleActiveCount - 1);
        this.particleMesh.setMatrixAt(p.index, this.zeroMat4);
        this.particleMatrixDirty = true;
        continue;
      }

      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      const floorY = this.getGroundY(p.pos.x, p.pos.z) + 0.08;
      if (p.pos.y < floorY) {
        p.pos.y = floorY;
        p.vel.y = Math.abs(p.vel.y) * 0.35;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }

      const lifeRatio = 1 - p.age / p.maxAge;
      p.scale = Math.max(0.02, p.startScale * lifeRatio);
      this.writeParticleMatrix(p);
    }

    if (this.particleMatrixDirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      this.particleMatrixDirty = false;
    }
    if (this.particleColorDirty && this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
      this.particleColorDirty = false;
    }
    this.particleMesh.visible = this.particleActiveCount > 0;
  }

  // ============================================================================
  // 1. Timed Security Laser Gates (Destructible Pylons + 3 Horizontal Beams)
  // ============================================================================

  private buildLaserGates(spawns: Area51LaserGateSpawn[]): void {
    for (let i = 0; i < spawns.length; i++) {
      const spawn = spawns[i];
      const groundY = this.getGroundY(spawn.x, spawn.z);
      const halfSpan = spawn.spanWidth * 0.5;

      const beaconMat = new THREE.MeshBasicMaterial({
        color: COLOR_BEACON_SAFE.clone(),
        toneMapped: false,
      });

      const beamMat = new THREE.MeshBasicMaterial({
        color: COLOR_LASER_ACTIVE.clone(),
        transparent: true,
        opacity: 0.92,
        toneMapped: false,
      });

      const pAx = spawn.spanAxis === 'x' ? spawn.x - halfSpan : spawn.x;
      const pAz = spawn.spanAxis === 'z' ? spawn.z - halfSpan : spawn.z;
      const pBx = spawn.spanAxis === 'x' ? spawn.x + halfSpan : spawn.x;
      const pBz = spawn.spanAxis === 'z' ? spawn.z + halfSpan : spawn.z;

      // Inward facing yaw for each pylon's laser emitters
      const yawA = spawn.spanAxis === 'x' ? Math.PI * 0.5 : 0;
      const yawB = spawn.spanAxis === 'x' ? -Math.PI * 0.5 : Math.PI;

      const pylonA = this.createLaserPylon(pAx, pAz, yawA, beaconMat);
      const pylonB = this.createLaserPylon(pBx, pBz, yawB, beaconMat);

      const beamsGroup = new THREE.Group();
      beamsGroup.position.set(spawn.x, groundY, spawn.z);
      const beamLen = Math.max(1.2, spawn.spanWidth - 0.55);
      const beamGeo = new THREE.CylinderGeometry(0.055, 0.055, beamLen, 6, 1, true);
      const beamMeshes: THREE.Mesh[] = [];

      for (let b = 0; b < LASER_BEAM_HEIGHTS.length; b++) {
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.y = LASER_BEAM_HEIGHTS[b];
        if (spawn.spanAxis === 'x') {
          beam.rotation.z = Math.PI * 0.5;
        } else {
          beam.rotation.x = Math.PI * 0.5;
        }
        beam.castShadow = false;
        beam.receiveShadow = false;
        beamsGroup.add(beam);
        beamMeshes.push(beam);
      }

      this.getEarthParent().add(beamsGroup);

      const gateRecord: LaserGateRecord = {
        spawn,
        groundY,
        pylons: [pylonA, pylonB],
        beamsGroup,
        beamMeshes,
        beamMat,
        beaconMat,
        disabled: false,
        phase: 'safe_off',
        zapCooldown: 0,
      };

      // Allow high-speed truck bumper collision with either pylon to knock it askew
      const attachPylonSmashListener = (pylon: LaserPylonRecord): void => {
        pylon.body.addEventListener('collide', (ev: CollideEventLike) => {
          if (gateRecord.disabled || pylon.knocked || pylon.pendingSmash) return;
          const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
          if (!hitByTruck) return;

          const truckSpeed = ev.body.velocity.length();
          const impactSpeed = Math.abs(ev.contact.getImpactVelocityAlongNormal());
          if (truckSpeed >= 7.5 || impactSpeed >= 7.5) {
            pylon.pendingSmash = true;
            pylon.pendingImpactDirX = ev.body.velocity.x;
            pylon.pendingImpactDirZ = ev.body.velocity.z;
          }
        });
      };

      attachPylonSmashListener(pylonA);
      attachPylonSmashListener(pylonB);

      this.laserGates.push(gateRecord);
    }
  }

  private createLaserPylon(
    x: number,
    z: number,
    inwardYaw: number,
    beaconMat: THREE.MeshBasicMaterial
  ): LaserPylonRecord {
    const groundY = this.getGroundY(x, z);
    const root = new THREE.Group();
    root.position.set(x, groundY, z);
    root.rotation.y = inwardYaw;

    // Harmonized roughness/metalness so the static pylon structure merges into 1 draw call!
    const darkSteel = flatMat(0x1f242d, 0.5, 0.5);
    const blackSteel = flatMat(0x14171f, 0.5, 0.5);
    const hazardYellow = flatMat(0xfacc15, 0.5, 0.25);
    const emitterMetal = flatMat(0x374151, 0.45, 0.55);

    // Chunky armored concrete/steel base footing
    const basePlinth = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.36, 0.96), darkSteel);
    basePlinth.position.y = 0.18;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    root.add(basePlinth);

    // Alternating black-and-yellow striped steel column segments up to y = 2.86
    const stripeCount = 6;
    const stripeHeight = 0.4;
    for (let s = 0; s < stripeCount; s++) {
      const mat = s % 2 === 0 ? hazardYellow : blackSteel;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.66, stripeHeight, 0.66), mat);
      seg.position.y = 0.36 + (s + 0.5) * stripeHeight;
      seg.castShadow = true;
      seg.receiveShadow = true;
      root.add(seg);
    }

    // Steel top cap housing
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.24, 0.82), darkSteel);
    topCap.position.y = 2.88;
    topCap.castShadow = true;
    root.add(topCap);

    // 3 inward-facing emitter nozzles (+Z in pylon local space)
    for (let b = 0; b < LASER_BEAM_HEIGHTS.length; b++) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.22, 8), emitterMetal);
      nozzle.rotation.x = Math.PI * 0.5;
      nozzle.position.set(0, LASER_BEAM_HEIGHTS[b], 0.38);
      root.add(nozzle);
    }

    // Beacon guard pedestal
    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.14, 8), blackSteel);
    beaconBase.position.y = 3.07;
    root.add(beaconBase);

    // Flashing status beacon dome (kept separate so beaconMat can switch colors!)
    const beaconDome = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), beaconMat);
    beaconDome.name = 'laserBeaconDome';
    beaconDome.position.y = 3.24;
    root.add(beaconDome);

    mergeStaticChildren(root, {
      castShadow: true,
      receiveShadow: true,
      skip: (obj) => obj.name === 'laserBeaconDome',
    });

    this.getEarthParent().add(root);

    const body = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.42, 1.55, 0.42)),
      position: new CANNON.Vec3(x, groundY + 1.55, z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask:
        COLLISION_GROUPS.TRUCK |
        COLLISION_GROUPS.PROP |
        COLLISION_GROUPS.LOCAL |
        COLLISION_GROUPS.VEHICLE |
        COLLISION_GROUPS.DEBRIS,
    });
    this.world.addBody(body);

    return {
      root,
      body,
      x,
      z,
      baseY: groundY,
      knocked: false,
      pendingSmash: false,
      pendingImpactDirX: 0,
      pendingImpactDirZ: 0,
    };
  }

  private disableGateByPylon(
    gate: LaserGateRecord,
    pylon: LaserPylonRecord,
    impactDirX: number,
    impactDirZ: number
  ): void {
    if (gate.disabled) return;
    gate.disabled = true;
    pylon.knocked = true;
    pylon.pendingSmash = false;

    // Permanently shut off laser beams & dim beacons
    gate.beamsGroup.visible = false;
    gate.beaconMat.color.copy(COLOR_BEACON_OFF);

    // Tilt the struck pylon sharply askew away from impact direction
    const len = Math.hypot(impactDirX, impactDirZ);
    const dirX = len > 0.01 ? impactDirX / len : 1;
    const dirZ = len > 0.01 ? impactDirZ / len : 0;
    const tiltAxis = this.tmpVecA.set(dirZ, 0, -dirX).normalize();
    const tiltQuat = new THREE.Quaternion().setFromAxisAngle(tiltAxis, 0.88);
    pylon.root.quaternion.premultiply(tiltQuat);
    pylon.root.position.y = pylon.baseY - 0.14;

    // Disable struck pylon collider so the truck plows cleanly through without wedging
    pylon.body.collisionFilterMask = 0;
    pylon.body.position.set(pylon.x, -60, pylon.z);

    const sparkPos = new THREE.Vector3(pylon.x, pylon.baseY + 2.2, pylon.z);
    this.emitSparkBurst(sparkPos, 12, COLOR_SPARK_YELLOW, COLOR_PLASMA_CYAN, 3.5, 9.5, 0.95, 13.5);

    this.callbacks.onGateDisabled?.(new THREE.Vector3(pylon.x, pylon.baseY + 1.4, pylon.z));
  }

  private updateLaserGates(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos: THREE.Vector3 | null
  ): void {
    const truckX = truckBody.position.x;
    const truckY = truckBody.position.y;
    const truckZ = truckBody.position.z;
    const truckSpeed = truckBody.velocity.length();

    for (let i = 0; i < this.laserGates.length; i++) {
      const gate = this.laserGates[i];
      if (gate.zapCooldown > 0) {
        gate.zapCooldown = Math.max(0, gate.zapCooldown - dt);
      }
      if (gate.disabled) continue;

      // 1. Check destructible pylon slams (from Cannon collide OR high-speed proximity <= 1.85m)
      let smashedThisTick = false;
      for (let p = 0; p < 2; p++) {
        const pylon = gate.pylons[p];
        if (pylon.pendingSmash) {
          this.disableGateByPylon(gate, pylon, pylon.pendingImpactDirX, pylon.pendingImpactDirZ);
          smashedThisTick = true;
          break;
        }
        if (truckSpeed >= 7.5 && Math.abs(truckY - (gate.groundY + 1.5)) < 3.6) {
          const distXZ = Math.hypot(truckX - pylon.x, truckZ - pylon.z);
          if (distXZ <= 1.85) {
            this.disableGateByPylon(gate, pylon, truckBody.velocity.x, truckBody.velocity.z);
            smashedThisTick = true;
            break;
          }
        }
      }
      if (smashedThisTick) continue;

      // 2. Cycle cleanly: 45% SAFE_OFF -> 18% WARNING_BLINK -> 37% ACTIVE_ON
      const period = Math.max(2.0, gate.spawn.cyclePeriod);
      const rawT = (((this.elapsed + gate.spawn.phaseOffset) % period) + period) % period;
      const ratio = rawT / period;

      if (ratio < 0.45) {
        gate.phase = 'safe_off';
        gate.beamsGroup.visible = false;
        const slowPulse = Math.sin(this.elapsed * 3.5 + i) > -0.35;
        gate.beaconMat.color.copy(slowPulse ? COLOR_BEACON_SAFE : COLOR_BEACON_OFF);
      } else if (ratio < 0.63) {
        gate.phase = 'warning_blink';
        const flickerOn = Math.sin(this.elapsed * 28.0 + i * 1.7) > -0.2;
        gate.beamsGroup.visible = flickerOn;
        gate.beamMat.color.copy(COLOR_LASER_WARN);
        gate.beamMat.opacity = 0.72;
        gate.beaconMat.color.copy(flickerOn ? COLOR_BEACON_WARN : COLOR_BEACON_OFF);
        for (let b = 0; b < gate.beamMeshes.length; b++) {
          gate.beamMeshes[b].scale.set(0.72, 1, 0.72);
        }
      } else {
        gate.phase = 'active_on';
        gate.beamsGroup.visible = true;
        gate.beamMat.color.copy(COLOR_LASER_ACTIVE);
        gate.beamMat.opacity = 0.94;
        const rapidStrobe = Math.sin(this.elapsed * 16.0 + i) > -0.5;
        gate.beaconMat.color.copy(rapidStrobe ? COLOR_BEACON_ACTIVE : COLOR_BEACON_OFF);
        const beamPulse = 1.0 + Math.sin(this.elapsed * 24.0 + i) * 0.14;
        for (let b = 0; b < gate.beamMeshes.length; b++) {
          gate.beamMeshes[b].scale.set(beamPulse, 1, beamPulse);
        }
      }

      // 3. Active Laser Zap detection
      if (gate.phase !== 'active_on' || gate.zapCooldown > 0) continue;

      const maxLateral = gate.spawn.spanWidth * 0.48;
      let triggered = false;
      let isOnFoot = false;
      let zapX = gate.spawn.x;
      let zapZ = gate.spawn.z;

      if (onFootPos) {
        const lat = gate.spawn.spanAxis === 'x' ? onFootPos.x - gate.spawn.x : onFootPos.z - gate.spawn.z;
        const lon = gate.spawn.spanAxis === 'x' ? onFootPos.z - gate.spawn.z : onFootPos.x - gate.spawn.x;
        if (
          Math.abs(lat) <= maxLateral &&
          Math.abs(lon) <= 0.95 &&
          onFootPos.y >= gate.groundY - 0.8 &&
          onFootPos.y <= gate.groundY + 3.4
        ) {
          triggered = true;
          isOnFoot = true;
          zapX = onFootPos.x;
          zapZ = onFootPos.z;
        }
      }

      if (!triggered && (!onFootPos || truckSpeed > 0.8)) {
        const lat = gate.spawn.spanAxis === 'x' ? truckX - gate.spawn.x : truckZ - gate.spawn.z;
        const lon = gate.spawn.spanAxis === 'x' ? truckZ - gate.spawn.z : truckX - gate.spawn.x;
        if (
          Math.abs(lat) <= maxLateral &&
          Math.abs(lon) <= 1.3 &&
          truckY >= gate.groundY - 0.8 &&
          truckY <= gate.groundY + 4.4
        ) {
          triggered = true;
          isOnFoot = false;
          zapX = truckX;
          zapZ = truckZ;
        }
      }

      if (triggered) {
        gate.zapCooldown = 1.4;
        const zapPos = new THREE.Vector3(zapX, gate.groundY + 1.55, zapZ);
        this.emitSparkBurst(zapPos, 10, COLOR_SPARK_RED, COLOR_SPARK_YELLOW, 3.8, 9.2, 0.9, 11.5);
        this.callbacks.onLaserZap?.(zapPos, isOnFoot);
      }
    }
  }

  // ============================================================================
  // 2. Glowing Green Radioactive Waste Barrels (~26 dynamic barrels)
  // ============================================================================

  private spawnRadioactiveBarrels(spawns: Array<{ x: number; z: number }>): void {
    if (spawns.length === 0) return;

    // Shared radioactive ooze material (pulsed in O(1) inside update())
    const oozeMat = flatMat(0x39ff14, 0.28, 0.08, 0x39ff14, 0.75);
    this.barrelOozeMat = oozeMat;

    // Build prototype drum mesh ONCE and clone its merged BufferGeometry across all barrels!
    const drumProto = new THREE.Group();
    const yellowMat = flatMat(0xeab308, 0.55, 0.25);
    const blackBandMat = flatMat(0x18181b, 0.55, 0.25);
    const steelRimMat = flatMat(0x27272a, 0.55, 0.25);

    const bodyCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 1.0, 10), yellowMat);
    drumProto.add(bodyCyl);

    // Bold black hazard band around the middle + upper/lower steel rolling ribs & rims
    const midBand = new THREE.Mesh(new THREE.CylinderGeometry(0.382, 0.382, 0.24, 10), blackBandMat);
    const topRib = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.06, 10), steelRimMat);
    topRib.position.y = 0.26;
    const botRib = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.06, 10), steelRimMat);
    botRib.position.y = -0.26;
    const topRim = new THREE.Mesh(new THREE.CylinderGeometry(0.395, 0.395, 0.07, 10), blackBandMat);
    topRim.position.y = 0.48;
    const botRim = new THREE.Mesh(new THREE.CylinderGeometry(0.395, 0.395, 0.07, 10), blackBandMat);
    botRim.position.y = -0.48;
    drumProto.add(midBand, topRib, botRib, topRim, botRim);

    mergeStaticChildren(drumProto, { castShadow: true, receiveShadow: true });
    const sharedDrumMesh = drumProto.children[0] as THREE.Mesh;
    const sharedDrumGeo = sharedDrumMesh.geometry;
    const sharedDrumMat = sharedDrumMesh.material;

    // Build shared glowing neon-green ooze top (puddle + 3 bubbling globules) in 1 BufferGeometry
    const mPuddle = new THREE.Matrix4().makeTranslation(0, 0.525, 0);
    const mBub1 = new THREE.Matrix4().makeTranslation(-0.11, 0.58, 0.09);
    const mBub2 = new THREE.Matrix4().makeTranslation(0.14, 0.565, -0.07);
    const mBub3 = new THREE.Matrix4().makeTranslation(0.02, 0.57, 0.16);
    const sharedOozeGeo = mergeSimpleGeometries([
      { geo: new THREE.CylinderGeometry(0.32, 0.34, 0.06, 10), matrix: mPuddle },
      { geo: new THREE.IcosahedronGeometry(0.095, 0), matrix: mBub1 },
      { geo: new THREE.IcosahedronGeometry(0.072, 0), matrix: mBub2 },
      { geo: new THREE.IcosahedronGeometry(0.06, 0), matrix: mBub3 },
    ]);

    const halfH = 0.52;

    for (let i = 0; i < spawns.length; i++) {
      const { x, z } = spawns[i];
      const groundY = this.getGroundY(x, z);

      const root = new THREE.Group();
      const drumMesh = new THREE.Mesh(sharedDrumGeo, sharedDrumMat);
      drumMesh.castShadow = true;
      drumMesh.receiveShadow = true;
      const oozeMesh = new THREE.Mesh(sharedOozeGeo, oozeMat);
      oozeMesh.castShadow = false;
      root.add(drumMesh, oozeMesh);
      root.position.set(x, groundY + halfH, z);
      root.rotation.y = (i * 1.17) % (Math.PI * 2);
      this.scene.add(root);

      const body = new CANNON.Body({
        mass: 18,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.38, halfH, 0.38)),
        position: new CANNON.Vec3(x, groundY + halfH, z),
        linearDamping: 0.24,
        angularDamping: 0.34,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: DYNAMIC_COLLISION_MASK,
      });
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), root.rotation.y);
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `area51_barrel_${i}`,
        kind: 'radioactive_barrel',
        label: 'Radioactive Barrel',
        body,
        mesh: root,
        mass: 18,
        hopperFillValue: 22,
        cashValue: 45,
        menaceValue: 6,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.06,
      };

      const record: RadioactiveBarrelRecord = {
        entity,
        root,
        ruptureCooldown: 0,
        yeetedTimer: 0,
        wasHoppered: false,
        pendingRupture: null,
      };

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.yeetedTimer = 0;
        body.wakeUp();
      };
      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        if (wasYeeted) {
          record.yeetedTimer = 4.0;
        }
        body.wakeUp();
      };
      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.wasHoppered = true;
        record.yeetedTimer = 0;
      };

      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (
          entity.isGrabbed ||
          entity.isInHopper ||
          record.ruptureCooldown > 0 ||
          record.pendingRupture
        ) {
          return;
        }

        const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
        const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
        const impactSpeed = Math.abs(ev.contact.getImpactVelocityAlongNormal());

        const vehicleSlam = (hitByTruck || hitByVehicle) && (impactSpeed > 6.5 || ev.body.velocity.length() > 7.5);
        const yeetSlam = record.yeetedTimer > 0 && impactSpeed > 6.5;

        if (vehicleSlam || yeetSlam) {
          record.pendingRupture = {
            pos: new THREE.Vector3(body.position.x, body.position.y + 0.3, body.position.z),
            causedByPlayer: hitByTruck || record.yeetedTimer > 0,
          };
        }
      });

      this.barrels.push(record);
      this.grabbables.push(entity);
    }
  }

  private updateBarrels(dt: number, focusPos: THREE.Vector3, cullDistSq: number): void {
    for (let i = 0; i < this.barrels.length; i++) {
      const bRec = this.barrels[i];
      if (bRec.ruptureCooldown > 0) {
        bRec.ruptureCooldown = Math.max(0, bRec.ruptureCooldown - dt);
      }
      if (bRec.yeetedTimer > 0) {
        bRec.yeetedTimer = Math.max(0, bRec.yeetedTimer - dt);
      }

      if (bRec.pendingRupture) {
        const { pos, causedByPlayer } = bRec.pendingRupture;
        bRec.pendingRupture = null;
        bRec.ruptureCooldown = 2.4;
        bRec.yeetedTimer = 0;
        this.emitSparkBurst(pos, 10, COLOR_OOZE_A, COLOR_OOZE_B, 2.8, 7.6, 1.05, 11.8);
        this.callbacks.onBarrelRupture?.(pos, causedByPlayer);
      }

      if (bRec.root.userData.blackHoleAbsorbed) continue;
      if (bRec.root.userData.blackHolePulled) {
        bRec.root.userData.blackHolePulled = false;
      }

      if (bRec.wasHoppered && !bRec.entity.isInHopper) {
        bRec.wasHoppered = false;
        bRec.entity.body.wakeUp();
      }

      if (!bRec.entity.isInHopper) {
        const body = bRec.entity.body;
        const dx = body.position.x - focusPos.x;
        const dy = body.position.y - focusPos.y;
        const dz = body.position.z - focusPos.z;
        const visible = bRec.entity.isGrabbed || dx * dx + dy * dy + dz * dz <= cullDistSq;
        bRec.root.visible = visible;
        if (visible) {
          bRec.root.position.set(body.position.x, body.position.y, body.position.z);
          bRec.root.quaternion.set(
            body.quaternion.x,
            body.quaternion.y,
            body.quaternion.z,
            body.quaternion.w
          );
        }
      }
    }
  }

  // ============================================================================
  // 3. Ambient Wandering Roswell Grey Aliens (6 Base + 8 Planet Xenon-9!)
  // ============================================================================

  private spawnAmbientRoswellAliens(
    hangars: Area51HangarInfo[],
    alienPlanetSpawns?: Array<{ x: number; z: number }>
  ): void {
    const spots: Array<{ x: number; z: number; isAlienPlanetResident: boolean }> = [];

    // 1) 6 Roswell Grey Aliens wandering inside the Classified North Base (z = -35..-155)
    if (hangars.length > 0) {
      for (let i = 0; i < AMBIENT_ALIEN_COUNT; i++) {
        const h = hangars[i % hangars.length];
        const copyIdx = Math.floor(i / hangars.length);
        const endSign = copyIdx % 2 === 0 ? 1 : -1;
        const sideSign = i % 2 === 0 ? 1 : -1;
        const apronDist = Math.max(h.length, h.width) * 0.5 + 3.6;
        const lateralOff = 3.8 + (copyIdx % 2) * 1.4;

        let sx: number;
        let sz: number;
        if (h.roadAxis === 'x') {
          sx = h.centerX + endSign * apronDist;
          sz = h.centerZ + sideSign * lateralOff;
        } else {
          sx = h.centerX + sideSign * lateralOff;
          sz = h.centerZ + endSign * apronDist;
        }
        // Keep base aliens neatly inside the Classified North Base band (z = -44..-155)
        sz = THREE.MathUtils.clamp(sz, -155, -44);
        spots.push({ x: sx, z: sz, isAlienPlanetResident: false });
      }
    } else {
      for (let i = 0; i < AMBIENT_ALIEN_COUNT; i++) {
        const angle = (i / AMBIENT_ALIEN_COUNT) * Math.PI * 2;
        spots.push({
          x: Math.cos(angle) * 18,
          z: -95 + Math.sin(angle) * 28,
          isAlienPlanetResident: false,
        });
      }
    }

    // 2) 8 Roswell Grey Aliens strictly on the Alien Planet (Planet Xenon-9!)
    if (alienPlanetSpawns && alienPlanetSpawns.length > 0) {
      const targetCount = Math.max(ALIEN_PLANET_RESIDENT_COUNT, alienPlanetSpawns.length);
      for (let i = 0; i < targetCount; i++) {
        const base = alienPlanetSpawns[i % alienPlanetSpawns.length];
        const extraLoop = Math.floor(i / alienPlanetSpawns.length);
        const jitterAngle = i * 2.1;
        const jitterDist = extraLoop > 0 ? 3.5 * extraLoop : 0;
        spots.push({
          x: base.x + Math.cos(jitterAngle) * jitterDist,
          z: base.z + Math.sin(jitterAngle) * jitterDist,
          isAlienPlanetResident: true,
        });
      }
    }

    const halfH = 0.78;
    let planetAlienCounter = 0;
    let baseAlienCounter = 0;

    for (let i = 0; i < spots.length; i++) {
      const { x, z, isAlienPlanetResident } = spots[i];
      const groundY = this.getGroundY(x, z);
      const yaw = (i * 1.37) % (Math.PI * 2);

      const rig = this.createRoswellAlienRig(isAlienPlanetResident);
      rig.root.position.set(x, groundY + halfH, z);
      rig.root.rotation.y = yaw;
      this.scene.add(rig.root);

      const body = new CANNON.Body({
        mass: 42,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.28, halfH, 0.28)),
        position: new CANNON.Vec3(x, groundY + halfH, z),
        linearDamping: 0.24,
        angularDamping: 0.42,
        collisionFilterGroup: COLLISION_GROUPS.LOCAL,
        collisionFilterMask: DYNAMIC_COLLISION_MASK,
      });
      body.angularFactor.set(0, 1, 0);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
      this.world.addBody(body);

      const id = isAlienPlanetResident
        ? `area51_xenon_alien_${planetAlienCounter++}`
        : `area51_roswell_alien_${baseAlienCounter++}`;
      const entity: GrabbableEntity = {
        id,
        kind: 'local',
        label: isAlienPlanetResident ? 'Xenon-9 Alien' : 'Roswell Grey',
        body,
        mesh: rig.root,
        mass: 42,
        hopperFillValue: 18,
        cashValue: isAlienPlanetResident ? 55 : 40,
        menaceValue: 10,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.14,
      };

      const homePos = new THREE.Vector3(x, groundY, z);
      const record: RoswellAlienRecord = {
        id,
        entity,
        rig,
        isAlienPlanetResident,
        state: 'wandering',
        homePos,
        targetPos: this.pickAlienWanderTarget(homePos),
        pauseTimer: Math.random() * 1.4,
        panicTimer: 0,
        panicAwayX: 1,
        panicAwayZ: 0,
        tumbleTimer: 0,
        hitCooldown: 0,
        speechCooldown: 1.5 + Math.random() * 3.0,
        animTime: i * 1.1,
        yaw,
        hp: 55,
        maxHp: 55,
        knockedOut: false,
        wasHoppered: false,
        burnTimer: 0,
        burnDamageAccum: 0,
        burnEmberAccum: 0,
        activeBubble: null,
      };

      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (
          record.state === 'grabbed' ||
          record.state === 'hoppered' ||
          record.state === 'ko' ||
          record.hitCooldown > 0
        ) {
          return;
        }
        const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
        const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
        if (!hitByTruck && !hitByVehicle) return;

        const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        if (impact > 2.4 || ev.body.velocity.length() > 3.6) {
          record.state = 'tumbled';
          record.tumbleTimer = 0;
          record.hitCooldown = 1.2;
          body.angularFactor.set(1, 1, 1);
          body.wakeUp();
          const panicPool = record.isAlienPlanetResident
            ? ALIEN_PLANET_PANIC_QUOTES
            : ALIEN_PANIC_QUOTES;
          this.alienSpeak(record, pickRandom(panicPool), 'panic', true, 2.8, true);
        }
      });

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.state = 'grabbed';
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        const panicPool = record.isAlienPlanetResident
          ? ALIEN_PLANET_PANIC_QUOTES
          : ALIEN_PANIC_QUOTES;
        this.alienSpeak(record, pickRandom(panicPool), 'panic', true, 2.8, true);
      };

      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        if (record.state === 'hoppered') return;
        if (record.knockedOut) {
          record.state = 'ko';
        } else {
          record.state = 'tumbled';
          record.tumbleTimer = 0;
        }
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        if (wasYeeted && !record.knockedOut) {
          this.alienSpeak(record, 'WARNING: ABDUCTION REVERSED!!', 'panic', true, 2.8, true);
        }
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.state = 'hoppered';
        record.wasHoppered = true;
        this.alienSpeak(record, pickRandom(ALIEN_HOPPER_QUOTES), 'panic', true, 3.0, true);
      };

      this.aliens.push(record);
      this.grabbables.push(entity);
    }
  }

  private createRoswellAlienRig(isXenonResident = false): RoswellAlienRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    // Physics box center is at halfH = 0.78, so shift visual origin down so feet sit on ground
    bodyPivot.position.y = -0.78;
    root.add(bodyPivot);

    const greySkin = flatMat(isXenonResident ? 0xb8d4d8 : 0xc3d0c8, 0.72, 0.08);
    const silverBody = flatMat(isXenonResident ? 0x8698b0 : 0x9ca9a4, 0.55, 0.22);
    const darkSlitMat = flatMat(0x283230, 0.75, 0.05);
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x05070c,
      roughness: 0.08,
      metalness: 0.75,
      flatShading: false,
    });
    const badgeColor = isXenonResident ? 0x00f5ff : 0x39ff14;
    const badgeMat = flatMat(badgeColor, 0.3, 0.1, badgeColor, 0.75);

    // Skinny silver-grey torso + neck + pelvis
    const torsoGroup = new THREE.Group();
    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.16, 7), silverBody);
    pelvis.position.y = 0.58;
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.11, 0.38, 7), silverBody);
    chest.position.y = 0.84;
    chest.castShadow = true;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.14, 6), greySkin);
    neck.position.y = 1.08;
    torsoGroup.add(pelvis, chest, neck);
    mergeStaticChildren(torsoGroup, { castShadow: true, receiveShadow: true });
    bodyPivot.add(torsoGroup);

    // Glowing green sci-fi chest emblem dot
    const badge = new THREE.Mesh(new THREE.IcosahedronGeometry(0.045, 0), badgeMat);
    badge.position.set(0, 0.89, 0.155);
    bodyPivot.add(badge);

    // Bulbous iconic Roswell Grey head (+Z forward)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.16, 0);
    bodyPivot.add(headGroup);

    const craniumGroup = new THREE.Group();
    const cranium = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), greySkin);
    cranium.position.set(0, 0.22, -0.01);
    cranium.scale.set(1.04, 1.12, 1.12);
    cranium.castShadow = true;

    // Tapered alien chin
    const jaw = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.24, 8), greySkin);
    jaw.rotation.x = Math.PI;
    jaw.position.set(0, 0.04, 0.04);

    // Tiny deadpan slit mouth
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.014, 0.02), darkSlitMat);
    mouth.position.set(0, 0.045, 0.17);

    craniumGroup.add(cranium, jaw, mouth);
    mergeStaticChildren(craniumGroup, { castShadow: true, receiveShadow: true });
    headGroup.add(craniumGroup);

    // Huge glossy black angled almond eyes!
    const eyeGeo = new THREE.SphereGeometry(0.088, 10, 8);
    for (const side of [-1, 1] as const) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.105, 0.18, 0.2);
      eye.scale.set(0.86, 1.32, 0.45);
      eye.rotation.z = side * -0.42;
      eye.rotation.y = side * 0.24;
      headGroup.add(eye);
    }

    // Skinny arms with paddle hands
    const buildArm = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.2, 0.99, 0);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.46, 6), silverBody);
      upper.position.y = -0.22;
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.11, 0.045), greySkin);
      hand.position.y = -0.48;
      pivot.add(upper, hand);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftArmPivot = buildArm(-1);
    const rightArmPivot = buildArm(1);
    bodyPivot.add(leftArmPivot, rightArmPivot);

    // Skinny legs with little alien feet
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.085, 0.54, 0);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.038, 0.48, 6), silverBody);
      leg.position.y = -0.24;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.06, 0.16), greySkin);
      foot.position.set(0, -0.5, 0.04);
      pivot.add(leg, foot);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftLegPivot = buildLeg(-1);
    const rightLegPivot = buildLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    // Spinning green-cyan stars KO halo above bulbous head
    const koHaloGroup = new THREE.Group();
    koHaloGroup.position.set(0, 0.56, 0);
    koHaloGroup.visible = false;
    const starGeo = new THREE.OctahedronGeometry(0.06, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0x39ff14, toneMapped: false });
    for (let s = 0; s < 4; s++) {
      const a = (s / 4) * Math.PI * 2;
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28);
      koHaloGroup.add(star);
    }
    headGroup.add(koHaloGroup);

    // Attached flickering fire rig (hidden until alien catches fire!)
    const burnGroup = new THREE.Group();
    burnGroup.position.set(0, 0.85, 0);
    burnGroup.visible = false;
    const outerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.26, 0.78, 6),
      new THREE.MeshBasicMaterial({
        color: 0xff4500,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
        toneMapped: false,
      })
    );
    outerFlame.position.y = 0.32;
    const innerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.55, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffd000,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        toneMapped: false,
      })
    );
    innerFlame.position.set(0.04, 0.25, 0.03);
    burnGroup.add(outerFlame, innerFlame);
    bodyPivot.add(burnGroup);

    return {
      root,
      bodyPivot,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      koHaloGroup,
      burnGroup,
    };
  }

  private pickAlienWanderTarget(homePos: THREE.Vector3): THREE.Vector3 {
    const angle = Math.random() * Math.PI * 2;
    const radius = 2.5 + Math.random() * 6.5;
    return new THREE.Vector3(
      homePos.x + Math.cos(angle) * radius,
      homePos.y,
      homePos.z + Math.sin(angle) * radius
    );
  }

  private alienSpeak(
    alien: RoswellAlienRecord,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    ttl: number,
    force: boolean
  ): void {
    if (!force && alien.speechCooldown > 0) return;
    alien.speechCooldown = force ? 1.8 : 4.2 + Math.random() * 3.0;
    const b = alien.entity.body;
    const bubble: SpeechBubbleSource = {
      id: `area51_alien_bubble_${++this.bubbleCounter}`,
      text,
      worldPos: new THREE.Vector3(b.position.x, b.position.y + 1.25, b.position.z),
      mood,
      ttl,
      maxTtl: ttl,
    };
    alien.activeBubble = bubble;
    this.callbacks.onAlienSpeak?.(bubble, isPanic);
  }

  private updateAliens(
    dt: number,
    truckBody: CANNON.Body,
    focusPos: THREE.Vector3,
    onFootPos: THREE.Vector3 | null,
    cullDistSq: number
  ): void {
    const truckX = truckBody.position.x;
    const truckZ = truckBody.position.z;
    const truckSpeed = truckBody.velocity.length();

    for (let i = 0; i < this.aliens.length; i++) {
      const alien = this.aliens[i];
      const { body } = alien.entity;
      const { rig } = alien;

      if (rig.root.userData.blackHoleAbsorbed) {
        alien.activeBubble = null;
        continue;
      }

      if (rig.root.userData.blackHolePulled) {
        rig.root.userData.blackHolePulled = false;
        rig.root.visible = true;
        alien.animTime += dt;
        const flail = Math.sin(alien.animTime * 22);
        rig.leftArmPivot.rotation.set(-2.5 + flail * 0.5, 0, -0.45);
        rig.rightArmPivot.rotation.set(-2.5 - flail * 0.5, 0, 0.45);
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      alien.animTime += dt;
      if (alien.hitCooldown > 0) alien.hitCooldown = Math.max(0, alien.hitCooldown - dt);
      if (alien.speechCooldown > 0) alien.speechCooldown = Math.max(0, alien.speechCooldown - dt);

      // Burning on-fire state: flicker flames, chip damage, frantic screaming & ember trail!
      if (alien.burnTimer > 0) {
        alien.burnTimer = Math.max(0, alien.burnTimer - dt);
        rig.burnGroup.visible = alien.burnTimer > 0;
        if (alien.burnTimer > 0) {
          const fl = 0.85 + Math.sin(this.elapsed * 26 + i * 2.1) * 0.28;
          rig.burnGroup.scale.set(0.9 + Math.cos(this.elapsed * 19 + i) * 0.14, fl, 0.9);
          rig.burnGroup.rotation.y += dt * 7.5;

          alien.burnEmberAccum += dt * 6;
          if (alien.burnEmberAccum >= 1) {
            alien.burnEmberAccum -= 1;
            this.spawnParticle(
              body.position.x + (Math.random() - 0.5) * 0.3,
              body.position.y + 0.35 + Math.random() * 0.4,
              body.position.z + (Math.random() - 0.5) * 0.3,
              (Math.random() - 0.5) * 1.4,
              2.2 + Math.random() * 2.0,
              (Math.random() - 0.5) * 1.4,
              Math.random() < 0.65 ? COLOR_ORANGE_FIRE : COLOR_SPARK_YELLOW,
              0.68,
              0.42,
              -1.8
            );
          }

          if (!alien.knockedOut && alien.state !== 'hoppered') {
            alien.burnDamageAccum += dt * 7.5;
            if (alien.burnDamageAccum >= 1) {
              const dmg = Math.floor(alien.burnDamageAccum);
              alien.burnDamageAccum -= dmg;
              alien.hp = Math.max(0, alien.hp - dmg);
              if (alien.hp <= 0) {
                alien.knockedOut = true;
                alien.state = 'ko';
                alien.burnTimer = Math.min(alien.burnTimer, 1.4);
                rig.koHaloGroup.visible = true;
                body.angularFactor.set(1, 1, 1);
                this.alienSpeak(alien, '*BEEP... CRISPY... SHUTTING DOWN*', 'panic', true, 3.8, true);
              }
            }
            if (alien.state === 'wandering') {
              alien.state = 'panicking';
              alien.panicTimer = Math.max(alien.panicTimer, 1.5);
              const randAngle = Math.random() * Math.PI * 2;
              alien.panicAwayX = Math.cos(randAngle);
              alien.panicAwayZ = Math.sin(randAngle);
            }
            if (alien.speechCooldown <= 0 && !alien.knockedOut) {
              this.alienSpeak(alien, pickRandom(ALIEN_FIRE_QUOTES), 'panic', true, 2.8, false);
            }
          }
        }
      } else if (rig.burnGroup.visible) {
        rig.burnGroup.visible = false;
      }

      // Respect hopper ejection (Mech transform / illegal dump)
      if (alien.wasHoppered && !alien.entity.isInHopper) {
        alien.wasHoppered = false;
        alien.state = alien.knockedOut ? 'ko' : 'tumbled';
        alien.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
      }

      const dxFocus = body.position.x - focusPos.x;
      const dyFocus = body.position.y - focusPos.y;
      const dzFocus = body.position.z - focusPos.z;
      const withinCull =
        alien.state === 'grabbed' ||
        alien.state === 'hoppered' ||
        alien.entity.isGrabbed ||
        alien.entity.isInHopper ||
        dxFocus * dxFocus + dyFocus * dyFocus + dzFocus * dzFocus <= cullDistSq;

      if (alien.state !== 'hoppered' && !alien.entity.isInHopper) {
        rig.root.visible = withinCull;
      }

      if (alien.state === 'wandering') {
        // Trigger panic if speeding truck rushes right past them
        const dxTruck = body.position.x - truckX;
        const dzTruck = body.position.z - truckZ;
        const distTruck = Math.hypot(dxTruck, dzTruck);
        if (distTruck < 8.5 && truckSpeed > 6.5) {
          alien.state = 'panicking';
          alien.panicTimer = 2.8;
          const d = Math.max(0.01, distTruck);
          alien.panicAwayX = dxTruck / d;
          alien.panicAwayZ = dzTruck / d;
          const panicPool = alien.isAlienPlanetResident
            ? ALIEN_PLANET_PANIC_QUOTES
            : ALIEN_PANIC_QUOTES;
          this.alienSpeak(alien, pickRandom(panicPool), 'panic', true, 2.6, false);
        } else {
          // Cute waddling patrol around hangar apron
          if (alien.pauseTimer > 0) {
            alien.pauseTimer -= dt;
            body.velocity.x *= 0.8;
            body.velocity.z *= 0.8;
            if (withinCull) {
              rig.bodyPivot.rotation.set(0, 0, 0);
              rig.headGroup.rotation.y = Math.sin(alien.animTime * 1.8) * 0.35;
              rig.headGroup.rotation.z = Math.sin(alien.animTime * 1.1) * 0.08;
              rig.leftArmPivot.rotation.set(0, 0, -0.14);
              rig.rightArmPivot.rotation.set(0, 0, 0.14);
              rig.leftLegPivot.rotation.x = 0;
              rig.rightLegPivot.rotation.x = 0;
            }
          } else {
            const toX = alien.targetPos.x - body.position.x;
            const toZ = alien.targetPos.z - body.position.z;
            const distToTarget = Math.hypot(toX, toZ);
            if (distToTarget < 1.1) {
              alien.targetPos.copy(this.pickAlienWanderTarget(alien.homePos));
              alien.pauseTimer = 1.0 + Math.random() * 2.0;
            } else {
              const walkSpeed = 2.15;
              const vx = (toX / distToTarget) * walkSpeed;
              const vz = (toZ / distToTarget) * walkSpeed;
              body.wakeUp();
              body.angularFactor.set(0, 1, 0);
              body.angularVelocity.set(0, 0, 0);
              body.velocity.x += (vx - body.velocity.x) * Math.min(1, dt * 6);
              body.velocity.z += (vz - body.velocity.z) * Math.min(1, dt * 6);

              const desiredYaw = Math.atan2(vx, vz);
              alien.yaw += shortestAngleDiff(alien.yaw, desiredYaw) * Math.min(1, dt * 7);
              body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), alien.yaw);

              if (withinCull) {
                const stride = Math.sin(alien.animTime * 7.8);
                // Expressive alien waddle + big bulbous head sway
                rig.bodyPivot.rotation.set(0.06, 0, stride * 0.11);
                rig.headGroup.rotation.set(0, 0, -stride * 0.09);
                rig.leftArmPivot.rotation.set(stride * 0.45, 0, -0.18);
                rig.rightArmPivot.rotation.set(-stride * 0.45, 0, 0.18);
                rig.leftLegPivot.rotation.x = -stride * 0.52;
                rig.rightLegPivot.rotation.x = stride * 0.52;
              }
            }
          }

          // Deadpan sci-fi chatter when player (truck or on foot) comes close
          const playerX = onFootPos ? onFootPos.x : truckX;
          const playerZ = onFootPos ? onFootPos.z : truckZ;
          const distPlayer = Math.hypot(playerX - body.position.x, playerZ - body.position.z);
          if (distPlayer < 18 && alien.speechCooldown <= 0) {
            const idlePool = alien.isAlienPlanetResident
              ? ALIEN_PLANET_IDLE_QUOTES
              : ALIEN_IDLE_QUOTES;
            this.alienSpeak(alien, pickRandom(idlePool), 'cheer', false, 3.2, false);
          }
        }
      } else if (alien.state === 'panicking') {
        alien.panicTimer -= dt;
        // Burning aliens dart erratically in panic!
        if (alien.burnTimer > 0 && Math.sin(this.elapsed * 3.1 + i * 1.7) > 0.88) {
          const turn = (Math.random() - 0.5) * 1.9;
          const c = Math.cos(turn);
          const s = Math.sin(turn);
          const nx = alien.panicAwayX * c - alien.panicAwayZ * s;
          const nz = alien.panicAwayX * s + alien.panicAwayZ * c;
          alien.panicAwayX = nx;
          alien.panicAwayZ = nz;
        }
        const fleeSpeed = alien.burnTimer > 0 ? 5.8 : 4.5;
        const vx = alien.panicAwayX * fleeSpeed;
        const vz = alien.panicAwayZ * fleeSpeed;
        body.wakeUp();
        body.angularFactor.set(0, 1, 0);
        body.angularVelocity.set(0, 0, 0);
        body.velocity.x += (vx - body.velocity.x) * Math.min(1, dt * 7);
        body.velocity.z += (vz - body.velocity.z) * Math.min(1, dt * 7);

        const desiredYaw = Math.atan2(vx, vz);
        alien.yaw += shortestAngleDiff(alien.yaw, desiredYaw) * Math.min(1, dt * 10);
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), alien.yaw);

        if (withinCull) {
          const t = alien.animTime * 16;
          rig.bodyPivot.rotation.set(0.14, 0, Math.sin(t * 0.5) * 0.15);
          rig.headGroup.rotation.set(0, Math.sin(t * 0.4) * 0.25, 0);
          rig.leftArmPivot.rotation.set(-2.3 + Math.sin(t) * 0.55, 0, -0.4);
          rig.rightArmPivot.rotation.set(-2.3 - Math.sin(t) * 0.55, 0, 0.4);
          rig.leftLegPivot.rotation.x = Math.sin(t) * 0.72;
          rig.rightLegPivot.rotation.x = -Math.sin(t) * 0.72;
        }

        if (alien.panicTimer <= 0) {
          alien.state = 'wandering';
          alien.targetPos.copy(this.pickAlienWanderTarget(alien.homePos));
        }
      } else if (alien.state === 'grabbed') {
        const t = alien.animTime * 18;
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.headGroup.rotation.set(0, Math.sin(t * 0.35) * 0.35, 0);
        rig.leftArmPivot.rotation.set(-2.3 + Math.sin(t) * 0.75, 0, -0.48);
        rig.rightArmPivot.rotation.set(-2.3 + Math.cos(t * 1.1) * 0.75, 0, 0.48);
        rig.leftLegPivot.rotation.x = Math.sin(t) * 0.65;
        rig.rightLegPivot.rotation.x = -Math.sin(t) * 0.65;
      } else if (alien.state === 'tumbled') {
        alien.tumbleTimer += dt;
        if (withinCull) {
          const t = alien.animTime * 11;
          rig.bodyPivot.rotation.set(0, 0, 0);
          rig.leftArmPivot.rotation.set(Math.sin(t) * 0.7, 0, -0.35);
          rig.rightArmPivot.rotation.set(Math.cos(t) * 0.7, 0, 0.35);
          rig.leftLegPivot.rotation.x = Math.cos(t) * 0.5;
          rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.5;
        }

        const groundY = this.getGroundY(body.position.x, body.position.z);
        if (
          alien.tumbleTimer > 3.2 &&
          body.velocity.lengthSquared() < 1.2 &&
          body.position.y < groundY + 1.8
        ) {
          alien.state = 'wandering';
          body.angularFactor.set(0, 1, 0);
          body.angularVelocity.set(0, 0, 0);
          body.velocity.set(0, 0.7, 0);
          body.position.y = Math.max(body.position.y, groundY + 0.8);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), alien.yaw);
        }
      } else if (alien.state === 'ko') {
        if (withinCull) {
          rig.bodyPivot.rotation.set(0, 0, 0);
          rig.leftArmPivot.rotation.set(0.2, 0, -0.6);
          rig.rightArmPivot.rotation.set(0.2, 0, 0.6);
          rig.leftLegPivot.rotation.x = 0.1;
          rig.rightLegPivot.rotation.x = -0.1;
          rig.koHaloGroup.rotation.y += dt * 3.8;
        }
      } else if (alien.state === 'hoppered') {
        const health = rig.root.userData.hopperHealth as string | undefined;
        rig.bodyPivot.rotation.set(0, 0, 0);
        if (health === 'incapacitated' || alien.knockedOut) {
          rig.leftArmPivot.rotation.set(0.2, 0, -0.6);
          rig.rightArmPivot.rotation.set(0.2, 0, 0.6);
          rig.leftLegPivot.rotation.x = 0.1;
          rig.rightLegPivot.rotation.x = -0.1;
          if (alien.knockedOut) rig.koHaloGroup.rotation.y += dt * 3.8;
        } else {
          const t = alien.animTime * (health === 'injured' ? 6 : 13);
          rig.leftArmPivot.rotation.set(-2.35 + Math.sin(t) * 0.45, 0, -0.35);
          rig.rightArmPivot.rotation.set(-2.35 + Math.cos(t) * 0.45, 0, 0.35);
          rig.leftLegPivot.rotation.x = 0.18;
          rig.rightLegPivot.rotation.x = -0.18;
        }
      }

      // Sync visual transform when NOT inside hopper and visible
      if (alien.state !== 'hoppered' && !alien.entity.isInHopper && withinCull) {
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
      }

      // Update active speech bubble
      if (alien.activeBubble) {
        alien.activeBubble.ttl -= dt;
        if (alien.activeBubble.ttl <= 0) {
          alien.activeBubble = null;
        } else if (alien.state === 'hoppered') {
          rig.root.getWorldPosition(this.tmpVecB);
          alien.activeBubble.worldPos.set(this.tmpVecB.x, this.tmpVecB.y + 1.25, this.tmpVecB.z);
        } else {
          alien.activeBubble.worldPos.set(
            body.position.x,
            body.position.y + 1.25,
            body.position.z
          );
        }
      }
    }
  }

  // ============================================================================
  // A. Auto-Raising Security Checkpoint Boom Barrier
  // ============================================================================

  private buildSecurityCheckpoint(
    pos: THREE.Vector3,
    openMessage: string
  ): SecurityCheckpointRecord {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'Area51SecurityCheckpoint';
    root.position.set(pos.x, groundY, pos.z);

    const staticGroup = new THREE.Group();
    const darkSteel = flatMat(0x1f242c, 0.55, 0.45);
    const oliveBooth = flatMat(0x4b5548, 0.72, 0.12);
    const roofMetal = flatMat(0x333c44, 0.55, 0.42);
    const hazardYellow = flatMat(0xfacc15, 0.55, 0.2);
    const concreteMat = flatMat(0x707780, 0.86, 0.05);

    // Left hinge pedestal (-5.6m) & right catch rest (+5.6m) flanking the 12m road
    const leftPed = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.45, 0.92), hazardYellow);
    leftPed.position.set(-5.6, 0.725, 0);
    const leftBase = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.28, 1.18), concreteMat);
    leftBase.position.set(-5.6, 0.14, 0);
    const leftCap = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.16, 0.98), darkSteel);
    leftCap.position.set(-5.6, 1.52, 0);
    staticGroup.add(leftPed, leftBase, leftCap);

    const rightCatch = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.2, 0.56), darkSteel);
    rightCatch.position.set(5.6, 0.6, 0);
    const rightFork = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.64), hazardYellow);
    rightFork.position.set(5.6, 1.22, 0);
    staticGroup.add(rightCatch, rightFork);

    // Armored Gatehouse Security Booth beside the left pedestal (-8.2m)
    const boothBody = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.7, 2.8), oliveBooth);
    boothBody.position.set(-8.2, 1.35, 0);
    const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.28, 3.35), roofMetal);
    boothRoof.position.set(-8.2, 2.82, 0);
    const boothWindow = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.95, 1.85),
      flatMat(0x0f2536, 0.2, 0.6)
    );
    boothWindow.position.set(-6.88, 1.78, 0);
    const boothFrontWin = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.95, 0.14),
      flatMat(0x0f2536, 0.2, 0.6)
    );
    boothFrontWin.position.set(-8.2, 1.78, 1.41);
    staticGroup.add(boothBody, boothRoof, boothWindow, boothFrontWin);

    mergeStaticChildren(staticGroup, { castShadow: true, receiveShadow: true });
    root.add(staticGroup);

    // Glowing Red/Green Checkpoint Status Lamps (pedestal + gatehouse roof)
    const lampMat = new THREE.MeshBasicMaterial({
      color: 0xff2233,
      toneMapped: false,
    });
    const pedLamp = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), lampMat);
    pedLamp.position.set(-5.6, 1.84, 0);
    const roofLamp = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), lampMat);
    roofLamp.position.set(-8.2, 3.16, 0);
    root.add(pedLamp, roofLamp);

    // Striped Red & White Steel Boom Barrier Arm (pivots from 0 horizontal -> +PI*0.48 vertical!)
    const boomPivot = new THREE.Group();
    boomPivot.position.set(-5.6, 1.18, 0);
    const boomStatic = new THREE.Group();
    const redStripeMat = flatMat(0xef233c, 0.45, 0.25);
    const whiteStripeMat = flatMat(0xf8fafc, 0.45, 0.25);
    const boomLen = 11.2;
    const segCount = 12;
    const segLen = boomLen / segCount;
    for (let s = 0; s < segCount; s++) {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(segLen * 0.98, 0.18, 0.14),
        s % 2 === 0 ? redStripeMat : whiteStripeMat
      );
      seg.position.set((s + 0.5) * segLen, 0, 0);
      seg.castShadow = true;
      boomStatic.add(seg);
    }
    // Counterweight block behind hinge
    const counterweight = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.34, 0.34), darkSteel);
    counterweight.position.set(-0.65, 0, 0);
    boomStatic.add(counterweight);
    mergeStaticChildren(boomStatic, { castShadow: true, receiveShadow: true });
    boomPivot.add(boomStatic);
    root.add(boomPivot);

    // Gatehouse Guard standing next to the booth waving the Bin Truck through!
    const guardGroup = new THREE.Group();
    guardGroup.position.set(-6.5, 0, 1.65);
    const uniformMat = flatMat(0x28362a, 0.78, 0.08);
    const skinMat = flatMat(0xf0c19d, 0.75, 0.05);
    const capMat = flatMat(0x1b241d, 0.75, 0.08);
    const visorMat = flatMat(0x111827, 0.2, 0.6);

    const guardLegs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.76, 0.24), uniformMat);
    guardLegs.position.y = 0.38;
    const guardTorso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.28), uniformMat);
    guardTorso.position.y = 1.05;
    const guardHead = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 1), skinMat);
    guardHead.position.y = 1.54;
    const guardShades = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.14), visorMat);
    guardShades.position.set(0, 1.56, 0.15);
    const guardCap = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.22, 0.12, 8), capMat);
    guardCap.position.y = 1.72;
    const guardLeftArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.14), uniformMat);
    guardLeftArm.position.set(-0.31, 1.02, 0);
    guardGroup.add(guardLegs, guardTorso, guardHead, guardShades, guardCap, guardLeftArm);

    const guardArmPivot = new THREE.Group();
    guardArmPivot.position.set(0.31, 1.24, 0);
    const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.14), uniformMat);
    rightArm.position.y = -0.22;
    const baton = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.36, 6),
      new THREE.MeshBasicMaterial({ color: 0x39ff14, toneMapped: false })
    );
    baton.position.set(0, -0.54, 0.08);
    baton.rotation.x = 0.45;
    guardArmPivot.add(rightArm, baton);
    guardGroup.add(guardArmPivot);
    root.add(guardGroup);

    this.getEarthParent().add(root);

    // Solid static physics barrier across the road when closed (mask = 0 when raised!)
    const barrierBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(5.6, 1.15, 0.34)),
      position: new CANNON.Vec3(pos.x, groundY + 1.15, pos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(barrierBody);

    // Static gatehouse booth collider
    const boothBodyPhys = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(1.4, 1.5, 1.5)),
      position: new CANNON.Vec3(pos.x - 8.2, groundY + 1.5, pos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(boothBodyPhys);

    return {
      pos: pos.clone(),
      groundY,
      boomPivot,
      lampMat,
      guardArmPivot,
      guardHeadPos: new THREE.Vector3(pos.x - 6.5, groundY + 2.35, pos.z + 1.65),
      barrierBody,
      armAngle: 0,
      isOpen: false,
      holdOpenTimer: 0,
      announceCooldown: 0,
      openMessage,
      bubble: null,
    };
  }

  private updateSecurityCheckpoints(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos: THREE.Vector3 | null,
    ufoPos: THREE.Vector3 | null
  ): void {
    for (let i = 0; i < this.checkpoints.length; i++) {
      const cp = this.checkpoints[i];
      if (cp.announceCooldown > 0) {
        cp.announceCooldown = Math.max(0, cp.announceCooldown - dt);
      }
      if (cp.bubble) {
        cp.bubble.ttl -= dt;
        if (cp.bubble.ttl <= 0) cp.bubble = null;
      }

      const truckDist = Math.hypot(truckBody.position.x - cp.pos.x, truckBody.position.z - cp.pos.z);
      const footDist = onFootPos
        ? Math.hypot(onFootPos.x - cp.pos.x, onFootPos.z - cp.pos.z)
        : Infinity;
      const ufoDist = ufoPos ? Math.hypot(ufoPos.x - cp.pos.x, ufoPos.z - cp.pos.z) : Infinity;

      const minDist = Math.min(truckDist, footDist, ufoDist);
      if (minDist <= 18.0) {
        cp.holdOpenTimer = 3.5;
      } else if (cp.holdOpenTimer > 0) {
        cp.holdOpenTimer = Math.max(0, cp.holdOpenTimer - dt);
      }

      const shouldBeOpen = minDist <= 18.0 || cp.holdOpenTimer > 0;
      if (shouldBeOpen && !cp.isOpen) {
        cp.isOpen = true;
        cp.lampMat.color.setHex(0x22ff66);
        if (cp.announceCooldown <= 0) {
          cp.announceCooldown = 8.5;
          cp.bubble = {
            id: `area51_checkpoint_guard_${++this.bubbleCounter}`,
            text: cp.openMessage,
            worldPos: cp.guardHeadPos.clone(),
            mood: 'cheer',
            ttl: 4.5,
            maxTtl: 4.5,
          };
          this.callbacks.onCheckpointOpened?.();
        }
      } else if (!shouldBeOpen && cp.isOpen && minDist > 21.0) {
        cp.isOpen = false;
        cp.lampMat.color.setHex(0xff2233);
      }

      const targetAngle = cp.isOpen ? Math.PI * 0.48 : 0;
      cp.armAngle += (targetAngle - cp.armAngle) * Math.min(1, dt * 4.8);
      cp.boomPivot.rotation.z = cp.armAngle;

      // Disable solid static barrier collision cleanly when arm is raised!
      cp.barrierBody.collisionFilterMask = cp.armAngle > 0.45 ? 0 : CHECKPOINT_BARRIER_MASK;

      // Guard enthusiastically waves green baton overhead while gate is raised
      if (cp.isOpen) {
        cp.guardArmPivot.rotation.z = 2.4 + Math.sin(this.elapsed * 9.5 + i) * 0.45;
        cp.guardArmPivot.rotation.x = 0.25;
      } else {
        cp.guardArmPivot.rotation.z += (0.08 - cp.guardArmPivot.rotation.z) * Math.min(1, dt * 6);
        cp.guardArmPivot.rotation.x += (0 - cp.guardArmPivot.rotation.x) * Math.min(1, dt * 6);
      }
    }
  }

  // ============================================================================
  // B. Paired Drive-Through Stargate Teleportation Portals (9.5m x 8.5m)
  // ============================================================================

  private createStargateVortexTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 6, half, half, half);
      grad.addColorStop(0.0, 'rgba(210, 255, 255, 0.96)');
      grad.addColorStop(0.28, 'rgba(0, 225, 255, 0.85)');
      grad.addColorStop(0.62, 'rgba(14, 116, 240, 0.78)');
      grad.addColorStop(0.88, 'rgba(12, 42, 140, 0.65)');
      grad.addColorStop(1.0, 'rgba(0, 245, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Swirling wormhole ripple arcs
      ctx.strokeStyle = 'rgba(180, 252, 255, 0.45)';
      ctx.lineWidth = 4;
      for (let r = 22; r < half - 10; r += 20) {
        ctx.beginPath();
        ctx.arc(half, half, r, r * 0.15, r * 0.15 + Math.PI * 1.35);
        ctx.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private buildStargate(id: 'A' | 'B', pos: THREE.Vector3, yaw: number): StargateRecord {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = `Area51Stargate_${id}`;
    root.position.set(pos.x, groundY, pos.z);
    root.rotation.y = yaw;

    // 9.5m-wide x 8.5m-tall stone/metallic Stargate ring centered at y = 4.25m (major radius 4.2m + tube 0.55m => 9.5m diameter!)
    const ringCenterY = 4.25;
    const majorR = 4.18;
    const tubeR = 0.56;

    const ringStatic = new THREE.Group();
    const stoneMetalMat = flatMat(0x4b5563, 0.52, 0.55);
    const innerRingMat = flatMat(0x2d3748, 0.48, 0.62);
    const plinthMat = flatMat(0x374151, 0.72, 0.25);

    const outerTorus = new THREE.Mesh(
      new THREE.TorusGeometry(majorR, tubeR, 10, 27),
      stoneMetalMat
    );
    outerTorus.position.y = ringCenterY;
    outerTorus.castShadow = true;
    outerTorus.receiveShadow = true;
    ringStatic.add(outerTorus);

    // Carved inner glyph track ring
    const glyphTrack = new THREE.Mesh(
      new THREE.TorusGeometry(majorR - 0.34, 0.18, 6, 27),
      innerRingMat
    );
    glyphTrack.position.y = ringCenterY;
    ringStatic.add(glyphTrack);

    // Armored plinth footing pillars flanking the road opening (leave wide 7.2m drive-through gap!)
    for (const side of [-1, 1] as const) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.35, 2.2), plinthMat);
      foot.position.set(side * 4.25, 0.68, 0);
      foot.castShadow = true;
      foot.receiveShadow = true;
      ringStatic.add(foot);
    }

    // 9 chevron metallic housings evenly spaced around the ring
    const chevronCount = 9;
    const chevronMats: THREE.MeshBasicMaterial[] = [];
    const chevronGlowGeo = new THREE.ConeGeometry(0.28, 0.52, 4);
    for (let c = 0; c < chevronCount; c++) {
      const angle = (c / chevronCount) * Math.PI * 2 + Math.PI * 0.5;
      const cx = Math.cos(angle) * (majorR + 0.18);
      const cy = ringCenterY + Math.sin(angle) * (majorR + 0.18);

      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.86, 1.24), innerRingMat);
      bracket.position.set(cx, cy, 0);
      bracket.rotation.z = angle - Math.PI * 0.5;
      ringStatic.add(bracket);

      const chevMat = new THREE.MeshBasicMaterial({
        color: 0x00f5ff,
        toneMapped: false,
      });
      chevronMats.push(chevMat);

      const glowTip = new THREE.Mesh(chevronGlowGeo, chevMat);
      glowTip.position.set(
        Math.cos(angle) * (majorR - 0.08),
        ringCenterY + Math.sin(angle) * (majorR - 0.08),
        0
      );
      glowTip.rotation.z = angle + Math.PI * 0.5;
      glowTip.scale.set(1, 1, 2.2);
      root.add(glowTip);
    }

    mergeStaticChildren(ringStatic, { castShadow: true, receiveShadow: true });
    root.add(ringStatic);

    // Shimmering rotating blue wormhole event horizon discs
    const vortexTex = this.createStargateVortexTexture();
    const vortexMatA = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      map: vortexTex,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const vortexDiscA = new THREE.Mesh(new THREE.CircleGeometry(majorR - 0.25, 24), vortexMatA);
    vortexDiscA.position.set(0, ringCenterY, 0.04);
    root.add(vortexDiscA);

    const vortexMatB = new THREE.MeshBasicMaterial({
      color: 0x99f6ff,
      map: vortexTex,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const vortexDiscB = new THREE.Mesh(new THREE.CircleGeometry(majorR - 0.45, 24), vortexMatB);
    vortexDiscB.position.set(0, ringCenterY, -0.04);
    root.add(vortexDiscB);

    // Bright cyan teleport flash halo ring
    const flashRingMat = new THREE.MeshBasicMaterial({
      color: 0xb8ffff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const flashRing = new THREE.Mesh(new THREE.RingGeometry(majorR - 0.5, majorR + 0.85, 24), flashRingMat);
    flashRing.position.set(0, ringCenterY, 0.14);
    root.add(flashRing);

    // Subtle front-exit threshold chevron strip on +Z side so players immediately spot the front exit face
    const exitChevronMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const exitStrip = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.55), exitChevronMat);
    exitStrip.rotation.x = -Math.PI * 0.5;
    exitStrip.position.set(0, 0.08, 2.2);
    root.add(exitStrip);

    const parentGroup = id === 'B' ? this.getAlienParent() : this.getEarthParent();
    parentGroup.add(root);

    // Side pillar static colliders only (center stays wide open to drive/fly through!)
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (const side of [-1, 1] as const) {
      const localX = side * 4.45;
      const wx = pos.x + localX * cosY;
      const wz = pos.z - localX * sinY;
      const pillarBody = new CANNON.Body({
        mass: 0,
        type: CANNON.Body.STATIC,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.75, 4.2, 0.85)),
        position: new CANNON.Vec3(wx, groundY + 4.2, wz),
        collisionFilterGroup: COLLISION_GROUPS.STATIC,
        collisionFilterMask: CHECKPOINT_BARRIER_MASK,
      });
      pillarBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
      this.world.addBody(pillarBody);
    }

    return {
      id,
      pos: pos.clone(),
      groundY,
      yaw,
      root,
      vortexDiscA,
      vortexDiscB,
      vortexMatA,
      vortexMatB,
      flashRingMat,
      chevronMats,
      flashTimer: 0,
    };
  }

  private updateStargates(dt: number): void {
    if (this.stargateCooldown > 0) {
      this.stargateCooldown = Math.max(0, this.stargateCooldown - dt);
    }

    const gates = [this.stargateA, this.stargateB];
    for (let g = 0; g < gates.length; g++) {
      const gate = gates[g];
      if (!gate) continue;

      gate.vortexDiscA.rotation.z += dt * 1.15;
      gate.vortexDiscB.rotation.z -= dt * 1.65;

      const shimmer = 0.72 + Math.sin(this.elapsed * 4.8 + g * 2.0) * 0.12;
      gate.vortexMatA.opacity = shimmer;
      gate.vortexMatB.opacity = 0.36 + Math.cos(this.elapsed * 6.2 + g) * 0.14;

      // Chase pulse across all 9 cyan chevrons
      for (let c = 0; c < gate.chevronMats.length; c++) {
        const wave = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2 - c * 0.7);
        gate.chevronMats[c].color.setRGB(
          0.15 + wave * 0.55,
          0.82 + wave * 0.18,
          1.0
        );
      }

      if (gate.flashTimer > 0) {
        gate.flashTimer = Math.max(0, gate.flashTimer - dt);
        const f = Math.min(1, gate.flashTimer / 0.75);
        gate.flashRingMat.opacity = f * 0.92;
        gate.vortexMatA.opacity = Math.min(1, shimmer + f * 0.35);
      } else {
        gate.flashRingMat.opacity = 0;
      }
    }
  }

  // ============================================================================
  // C. Hangar 23 Experimental Energy Weapon Test Rig + Shielded Target + Fire System
  // ============================================================================

  private initFirePool(): void {
    const outerGeo = new THREE.ConeGeometry(0.55, 1.45, 6);
    outerGeo.translate(0, 0.72, 0);
    const innerGeo = new THREE.ConeGeometry(0.32, 0.98, 6);
    innerGeo.translate(0, 0.49, 0);
    const sideGeo = new THREE.ConeGeometry(0.28, 0.9, 5);
    sideGeo.translate(0, 0.45, 0);
    const scorchGeo = new THREE.CircleGeometry(1.15, 10);
    scorchGeo.rotateX(-Math.PI * 0.5);

    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff4500,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      toneMapped: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffd000,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
    });
    const sideMat = new THREE.MeshBasicMaterial({
      color: 0xff7b1c,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      toneMapped: false,
    });
    const scorchMat = new THREE.MeshBasicMaterial({
      color: 0x1a0e0a,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });

    for (let i = 0; i < FIRE_POOL_SIZE; i++) {
      const root = new THREE.Group();
      root.visible = false;

      const outerFlame = new THREE.Mesh(outerGeo, outerMat);
      const innerFlame = new THREE.Mesh(innerGeo, innerMat);
      innerFlame.position.set(0.05, 0.04, 0.04);
      const sideFlame = new THREE.Mesh(sideGeo, sideMat);
      sideFlame.position.set(-0.22, 0.02, -0.14);
      sideFlame.rotation.z = 0.22;
      const scorchDisc = new THREE.Mesh(scorchGeo, scorchMat);
      scorchDisc.position.y = 0.05;

      root.add(scorchDisc, outerFlame, innerFlame, sideFlame);
      this.scene.add(root);

      this.fireSpots.push({
        root,
        outerFlame,
        innerFlame,
        sideFlame,
        scorchDisc,
        active: false,
        pos: new THREE.Vector3(),
        attachedBody: null,
        attachedOffsetY: 0,
        age: 0,
        maxAge: 6.5,
        phase: i * 1.37,
        emberAccum: 0,
        spreadCooldown: 0,
      });
    }
  }

  private spawnFireSpot(
    pos: THREE.Vector3,
    attachedBody: CANNON.Body | null = null,
    attachedOffsetY = 0.4,
    duration = 5.2 + Math.random() * 2.8
  ): void {
    if (this.fireSpots.length === 0) return;

    // Avoid stacking fires on top of the exact same body or within 1.4m on ground
    for (let i = 0; i < this.fireSpots.length; i++) {
      const existing = this.fireSpots[i];
      if (!existing.active) continue;
      if (attachedBody && existing.attachedBody === attachedBody) {
        existing.age = 0;
        existing.maxAge = Math.max(existing.maxAge, duration);
        return;
      }
      if (!attachedBody && !existing.attachedBody) {
        const dx = existing.pos.x - pos.x;
        const dz = existing.pos.z - pos.z;
        if (dx * dx + dz * dz < 1.96) {
          existing.age = 0;
          existing.maxAge = Math.max(existing.maxAge, duration);
          return;
        }
      }
    }

    let slot: FireSpotRecord | null = null;
    for (let tries = 0; tries < this.fireSpots.length; tries++) {
      const idx = (this.nextFireSpotIndex + tries) % this.fireSpots.length;
      if (!this.fireSpots[idx].active) {
        slot = this.fireSpots[idx];
        this.nextFireSpotIndex = (idx + 1) % this.fireSpots.length;
        break;
      }
    }
    if (!slot) {
      slot = this.fireSpots[this.nextFireSpotIndex];
      this.nextFireSpotIndex = (this.nextFireSpotIndex + 1) % this.fireSpots.length;
    }

    slot.active = true;
    slot.attachedBody = attachedBody;
    slot.attachedOffsetY = attachedOffsetY;
    slot.age = 0;
    slot.maxAge = duration;
    slot.emberAccum = 0;
    slot.spreadCooldown = 0;

    if (attachedBody) {
      slot.pos.set(
        attachedBody.position.x,
        attachedBody.position.y + attachedOffsetY,
        attachedBody.position.z
      );
      slot.scorchDisc.visible = false;
    } else {
      const groundY = this.getGroundY(pos.x, pos.z);
      slot.pos.set(pos.x, groundY + 0.03, pos.z);
      slot.scorchDisc.visible = true;
    }

    slot.root.position.copy(slot.pos);
    slot.root.scale.setScalar(1);
    slot.root.visible = true;
  }

  private updateFireSpots(dt: number): void {
    for (let i = 0; i < this.fireSpots.length; i++) {
      const f = this.fireSpots[i];
      if (!f.active) continue;

      f.age += dt;
      if (f.age >= f.maxAge) {
        f.active = false;
        f.attachedBody = null;
        f.root.visible = false;
        continue;
      }

      if (f.attachedBody) {
        f.pos.set(
          f.attachedBody.position.x,
          f.attachedBody.position.y + f.attachedOffsetY,
          f.attachedBody.position.z
        );
        f.root.position.copy(f.pos);
      }

      const remaining = Math.max(0, 1 - f.age / f.maxAge);
      const fadeScale = remaining < 0.22 ? remaining / 0.22 : 1.0;
      const flickA = 0.86 + Math.sin(this.elapsed * 23 + f.phase) * 0.26;
      const flickB = 0.82 + Math.cos(this.elapsed * 19 + f.phase * 1.4) * 0.22;

      f.outerFlame.scale.set(
        (0.9 + Math.sin(this.elapsed * 15 + f.phase) * 0.14) * fadeScale,
        flickA * fadeScale,
        (0.9 + Math.cos(this.elapsed * 17 + f.phase) * 0.14) * fadeScale
      );
      f.outerFlame.rotation.y += dt * 4.5;

      f.innerFlame.scale.set(fadeScale, flickB * 1.15 * fadeScale, fadeScale);
      f.innerFlame.rotation.y -= dt * 6.2;

      f.sideFlame.scale.set(fadeScale * 0.9, flickA * 0.85 * fadeScale, fadeScale * 0.9);
      f.sideFlame.rotation.y += dt * 5.4;

      // Rising glowing embers & dark smoke puffs
      f.emberAccum += dt * 5.5;
      if (f.emberAccum >= 1) {
        f.emberAccum -= 1;
        const isSmoke = Math.random() < 0.28;
        this.spawnParticle(
          f.pos.x + (Math.random() - 0.5) * 0.65,
          f.pos.y + 0.55 + Math.random() * 0.55,
          f.pos.z + (Math.random() - 0.5) * 0.65,
          (Math.random() - 0.5) * 1.6,
          2.4 + Math.random() * 2.8,
          (Math.random() - 0.5) * 1.6,
          isSmoke
            ? COLOR_SMOKE_GREY
            : Math.random() < 0.55
              ? COLOR_ORANGE_FIRE
              : COLOR_SPARK_YELLOW,
          isSmoke ? 0.95 : 0.62,
          isSmoke ? 0.72 : 0.5,
          -2.2
        );
      }

      // Ignite aliens wandering right into active burning patches
      if (f.spreadCooldown > 0) {
        f.spreadCooldown = Math.max(0, f.spreadCooldown - dt);
      } else {
        f.spreadCooldown = 0.45;
        this.igniteAliensNear(f.pos, 2.2);
      }
    }
  }

  private applySuperHeatedGlow(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (let m = 0; m < mats.length; m++) {
        const mat = mats[m];
        if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
        // Skip shared barrel ooze material so only struck entities glow super-heated!
        if (mat === this.barrelOozeMat) continue;

        let entry: HeatedMaterialRecord | undefined;
        for (let h = 0; h < this.heatedMaterials.length; h++) {
          if (this.heatedMaterials[h].mat === mat) {
            entry = this.heatedMaterials[h];
            break;
          }
        }
        if (entry) {
          entry.timer = entry.maxTimer;
          mat.emissive.setHex(0xff3b00);
          mat.emissiveIntensity = 1.35;
        } else if (this.heatedMaterials.length < 32) {
          this.heatedMaterials.push({
            mat,
            origEmissiveHex: mat.emissive.getHex(),
            origEmissiveIntensity: mat.emissiveIntensity,
            timer: 4.5,
            maxTimer: 4.5,
          });
          mat.emissive.setHex(0xff3b00);
          mat.emissiveIntensity = 1.35;
        }
      }
    });
  }

  private updateHeatedMaterials(dt: number): void {
    for (let i = this.heatedMaterials.length - 1; i >= 0; i--) {
      const h = this.heatedMaterials[i];
      h.timer -= dt;
      if (h.timer <= 0) {
        h.mat.emissive.setHex(h.origEmissiveHex);
        h.mat.emissiveIntensity = h.origEmissiveIntensity;
        this.heatedMaterials.splice(i, 1);
      } else {
        const frac = h.timer / h.maxTimer;
        h.mat.emissive.setHex(0xff3b00);
        h.mat.emissiveIntensity = h.origEmissiveIntensity + (1.35 - h.origEmissiveIntensity) * frac;
      }
    }
  }

  private createScorchDecalTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const width = 128;
    const height = 256;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Soft feathered continuous burn-streak ribbon: pitch-black charred core tapering smoothly
      // to warm glowing orange-char edges across width (X)
      const gradX = ctx.createLinearGradient(0, 0, width, 0);
      gradX.addColorStop(0.0, 'rgba(20, 10, 4, 0.0)');
      gradX.addColorStop(0.14, 'rgba(245, 102, 22, 0.44)');
      gradX.addColorStop(0.25, 'rgba(92, 32, 10, 0.82)');
      gradX.addColorStop(0.38, 'rgba(14, 9, 6, 0.95)');
      gradX.addColorStop(0.5, 'rgba(6, 4, 4, 0.98)');
      gradX.addColorStop(0.62, 'rgba(14, 9, 6, 0.95)');
      gradX.addColorStop(0.75, 'rgba(92, 32, 10, 0.82)');
      gradX.addColorStop(0.86, 'rgba(245, 102, 22, 0.44)');
      gradX.addColorStop(1.0, 'rgba(20, 10, 4, 0.0)');
      ctx.fillStyle = gradX;
      ctx.fillRect(0, 0, width, height);

      // Longitudinal charred streaks & faint glowing ember flecks along the core
      ctx.fillStyle = 'rgba(255, 136, 36, 0.42)';
      for (let e = 0; e < 18; e++) {
        const ex = width * 0.32 + ((e * 37) % Math.floor(width * 0.36));
        const ey = 28 + ((e * 53) % (height - 56));
        ctx.fillRect(ex, ey, 3, 12 + (e % 3) * 6);
      }
      ctx.fillStyle = 'rgba(4, 3, 3, 0.72)';
      for (let s = 0; s < 10; s++) {
        const sx = width * 0.36 + ((s * 19) % Math.floor(width * 0.28));
        ctx.fillRect(sx, 16, 4, height - 32);
      }

      // Smooth rounded capsule feather along length (Y) so chained ribbon segments fuse seamlessly
      ctx.globalCompositeOperation = 'destination-in';
      const gradY = ctx.createLinearGradient(0, 0, 0, height);
      gradY.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
      gradY.addColorStop(0.16, 'rgba(255, 255, 255, 0.92)');
      gradY.addColorStop(0.28, 'rgba(255, 255, 255, 1.0)');
      gradY.addColorStop(0.72, 'rgba(255, 255, 255, 1.0)');
      gradY.addColorStop(0.84, 'rgba(255, 255, 255, 0.92)');
      gradY.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = gradY;
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private initScorchPool(): void {
    const tex = this.createScorchDecalTexture();
    // Pre-rotate unit PlaneGeometry(1, 1) by -PI/2 around X so all vertices lie strictly in XZ (y === 0)
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI * 0.5);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: tex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    for (let i = 0; i < SCORCH_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.scene.add(mesh);
      this.scorchDecals.push({ mesh, active: false });
    }
  }

  private createFuelDisplayTexture(
    bgHex: string,
    borderHex: string,
    title: string,
    subtitle: string,
    textHex: string
  ): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, 512, 256);

      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 14;
      ctx.strokeRect(10, 10, 492, 236);

      // Scanline bars
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let y = 20; y < 236; y += 14) {
        ctx.fillRect(18, y, 476, 4);
      }

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 24px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('HELIO-VORTEX GARBAGE INCINERATOR', 256, 54);

      ctx.fillStyle = textHex;
      ctx.font = 'bold 46px monospace';
      ctx.fillText(title, 256, 134);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 26px monospace';
      ctx.fillText(subtitle, 256, 198);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private createWarningSignTexture(
    headline: string,
    subline: string,
    bgHex = '#facc15',
    textHex = '#111827'
  ): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, 768, 192);

      // Bold black hazard stripes along top & bottom border
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, 768, 22);
      ctx.fillRect(0, 170, 768, 22);
      ctx.fillStyle = bgHex;
      for (let x = -24; x < 792; x += 44) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 22, 0);
        ctx.lineTo(x + 10, 22);
        ctx.lineTo(x - 12, 22);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(x, 170);
        ctx.lineTo(x + 22, 170);
        ctx.lineTo(x + 10, 192);
        ctx.lineTo(x - 12, 192);
        ctx.closePath();
        ctx.fill();
      }

      ctx.fillStyle = textHex;
      ctx.textAlign = 'center';
      ctx.font = 'bold 34px monospace';
      ctx.fillText(headline, 384, 86);
      ctx.font = 'bold 28px monospace';
      ctx.fillText(subline, 384, 138);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private createHazardBayTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, size, size);

      // Diagonal yellow & black industrial hazard stripes
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 22;
      for (let i = -size; i < size * 2; i += 48) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i - size, size);
        ctx.stroke();
      }

      // Inner dark pad circle with FUEL BAY stencil
      ctx.fillStyle = '#1f242d';
      ctx.beginPath();
      ctx.arc(size * 0.5, size * 0.5, size * 0.36, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 8;
      ctx.stroke();

      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 30px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('FUEL', size * 0.5, size * 0.47);
      ctx.fillText('BAY', size * 0.5, size * 0.62);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private buildEnergyBeamRig(pos: THREE.Vector3, targetPosOpt?: THREE.Vector3): void {
    const groundY = this.getGroundY(pos.x, pos.z);
    const targetPos = targetPosOpt
      ? targetPosOpt.clone()
      : new THREE.Vector3(pos.x, pos.y, pos.z - 25);
    const targetGroundY = this.getGroundY(targetPos.x, targetPos.z);

    const toTargetX = targetPos.x - pos.x;
    const toTargetZ = targetPos.z - pos.z;
    const targetDist = Math.max(8, Math.hypot(toTargetX, toTargetZ));
    const baseYaw = Math.atan2(toTargetX, toTargetZ);
    const testBeamLength = Math.max(4.5, targetDist - 3.65);

    const fuelBayOff = new THREE.Vector3(6.2, 0, 2.5);
    const fuelBayPos = new THREE.Vector3(pos.x + fuelBayOff.x, groundY, pos.z + fuelBayOff.z);

    const fireConsoleOff = new THREE.Vector3(5.0, 0, -1.8);
    const fireConsolePos = new THREE.Vector3(
      pos.x + fireConsoleOff.x,
      groundY,
      pos.z + fireConsoleOff.z
    );

    const safeOff = new THREE.Vector3(-6.0, 0, -4.5);
    const safePos = new THREE.Vector3(pos.x + safeOff.x, groundY, pos.z + safeOff.z);
    const safeYaw = Math.atan2(safeOff.x, safeOff.z);
    const safeDist = Math.hypot(safeOff.x, safeOff.z);

    const root = new THREE.Group();
    root.name = 'Area51HelioVortexRig';
    root.position.set(pos.x, groundY, pos.z);

    // 1. Pedestal + Tall Metallic Helio-Vortex Plasma Emitter Turret
    const baseStatic = new THREE.Group();
    const steelDark = flatMat(0x252d38, 0.45, 0.65);
    const steelMid = flatMat(0x4b5868, 0.4, 0.65);
    const hazardMat = flatMat(0xfacc15, 0.5, 0.25);
    const hazardRedMat = flatMat(0xdc2626, 0.48, 0.25);
    const scorchSteelMat = flatMat(0x1b191d, 0.85, 0.3);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.2, 0.65, 8), steelDark);
    plinth.position.y = 0.325;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.22, 2.45, 10), steelMid);
    column.position.y = 1.85;
    const hazardCollar = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.28, 10), hazardMat);
    hazardCollar.position.y = 2.85;
    baseStatic.add(plinth, column, hazardCollar);
    mergeStaticChildren(baseStatic, { castShadow: true, receiveShadow: true });
    root.add(baseStatic);

    // Rotating Turret Head Pivot (aimed at shielded target by default)
    const turretHeadPivot = new THREE.Group();
    turretHeadPivot.position.set(0, 3.2, 0);
    turretHeadPivot.rotation.y = baseYaw;

    const headStatic = new THREE.Group();
    const headHousing = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.18, 2.15), steelDark);
    const barrelOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.54, 1.85, 10), steelMid);
    barrelOuter.rotation.x = Math.PI * 0.5;
    barrelOuter.position.set(0, 0, 1.38);
    headStatic.add(headHousing, barrelOuter);
    mergeStaticChildren(headStatic, { castShadow: true, receiveShadow: true });
    turretHeadPivot.add(headStatic);

    const coilMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false });
    for (let c = 0; c < 3; c++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.065, 6, 14), coilMat);
      coil.position.set(0, 0, 0.72 + c * 0.46);
      turretHeadPivot.add(coil);
    }

    // Scalable Unit-Length Beam
    const beamGroup = new THREE.Group();
    beamGroup.position.set(0, 0, 2.15);
    beamGroup.visible = false;

    const coreGeo = new THREE.CylinderGeometry(0.2, 0.24, 1.0, 10, 1, true);
    coreGeo.rotateX(Math.PI * 0.5);
    coreGeo.translate(0, 0, 0.5);
    const beamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xd8fff5,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    });
    const beamCoreMesh = new THREE.Mesh(coreGeo, beamCoreMat);
    beamCoreMesh.scale.set(1, 1, testBeamLength);
    beamGroup.add(beamCoreMesh);

    const auraGeo = new THREE.CylinderGeometry(0.56, 0.82, 1.0, 12, 1, true);
    auraGeo.rotateX(Math.PI * 0.5);
    auraGeo.translate(0, 0, 0.5);
    const beamAuraMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const beamAuraMesh = new THREE.Mesh(auraGeo, beamAuraMat);
    beamAuraMesh.scale.set(1, 1, testBeamLength);
    beamGroup.add(beamAuraMesh);

    const impactOrbMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const impactOrb = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), impactOrbMat);
    impactOrb.position.set(0, 0, testBeamLength);
    beamGroup.add(impactOrb);

    turretHeadPivot.add(beamGroup);
    root.add(turretHeadPivot);

    // 2. Glowing Yellow-and-Black Striped FUEL LOADING BAY at turretPos + (+6.2, 0, +2.5) (radius 3.4m)
    const fuelBayPadTex = this.createHazardBayTexture();
    const fuelBayFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(FUEL_BAY_RADIUS, FUEL_BAY_RADIUS + 0.18, 0.08, 24),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: fuelBayPadTex,
        roughness: 0.65,
        metalness: 0.25,
      })
    );
    fuelBayFloor.position.set(fuelBayOff.x, 0.04, fuelBayOff.z);
    fuelBayFloor.receiveShadow = true;
    root.add(fuelBayFloor);

    // Pulsing status ring around Fuel Bay perimeter (shifts color with bin count!)
    const fuelBayRingMat = new THREE.MeshBasicMaterial({
      color: 0x64748b,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const fuelBayRing = new THREE.Mesh(
      new THREE.RingGeometry(FUEL_BAY_RADIUS - 0.18, FUEL_BAY_RADIUS + 0.24, 28),
      fuelBayRingMat
    );
    fuelBayRing.rotation.x = -Math.PI * 0.5;
    fuelBayRing.position.set(fuelBayOff.x, 0.1, fuelBayOff.z);
    root.add(fuelBayRing);

    // Bold Overhead Warning Gantry Sign above the Fuel Bay
    const gantryGroup = new THREE.Group();
    for (const side of [-1, 1] as const) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.1, 0.24), steelDark);
      post.position.set(fuelBayOff.x + side * 3.2, 2.05, fuelBayOff.z - 2.1);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.24, 0.54), hazardMat);
      foot.position.set(fuelBayOff.x + side * 3.2, 0.12, fuelBayOff.z - 2.1);
      gantryGroup.add(post, foot);
    }
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(6.9, 0.22, 0.28), steelDark);
    crossBeam.position.set(fuelBayOff.x, 4.05, fuelBayOff.z - 2.1);
    gantryGroup.add(crossBeam);
    mergeStaticChildren(gantryGroup, { castShadow: true, receiveShadow: true });
    root.add(gantryGroup);

    const fuelSignTex = this.createWarningSignTexture(
      '⚠ FUEL BAY: LOAD MAX 1 FULL BIN ONLY!',
      '>1 BIN = THERMAL OVERCHARGE!!'
    );
    const fuelSignMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: fuelSignTex,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const fuelSignBoard = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.45), fuelSignMat);
    fuelSignBoard.position.set(fuelBayOff.x, 3.85, fuelBayOff.z - 1.92);
    root.add(fuelSignBoard);

    // 3. Fire Button Console + Tall Live Status Display Panel at turretPos + (+5.0, 0, -1.8)
    const fireStatic = new THREE.Group();
    const firePedestal = new THREE.Mesh(new THREE.BoxGeometry(1.24, 1.22, 0.96), steelDark);
    firePedestal.position.set(fireConsoleOff.x, 0.61, fireConsoleOff.z);
    const fireTrim = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.16, 1.02), hazardMat);
    fireTrim.position.set(fireConsoleOff.x, 1.24, fireConsoleOff.z);
    fireTrim.rotation.x = 0.24;

    // Tall Live Status Display Pylon right beside the Fire Button!
    const pylonPole = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.15, 0.28), steelDark);
    pylonPole.position.set(fireConsoleOff.x + 1.18, 1.575, fireConsoleOff.z - 0.12);
    const screenFrame = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.38, 0.22), steelMid);
    screenFrame.position.set(fireConsoleOff.x + 1.18, 2.75, fireConsoleOff.z - 0.12);
    fireStatic.add(firePedestal, fireTrim, pylonPole, screenFrame);
    mergeStaticChildren(fireStatic, { castShadow: true, receiveShadow: true });
    root.add(fireStatic);

    const fireConsoleLightMat = new THREE.MeshBasicMaterial({ color: 0x64748b, toneMapped: false });
    const fireBtnMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.32, 0.18, 12),
      fireConsoleLightMat
    );
    fireBtnMesh.position.set(fireConsoleOff.x, 1.38, fireConsoleOff.z + 0.05);
    fireBtnMesh.rotation.x = 0.24;
    root.add(fireBtnMesh);

    const statusTextures: Record<FuelDisplayKey, THREE.CanvasTexture | null> = {
      empty: this.createFuelDisplayTexture(
        '#1e293b',
        '#475569',
        'LOAD FULL BIN',
        'WHEEL 1 FULL BIN INTO FUEL BAY',
        '#cbd5e1'
      ),
      ready: this.createFuelDisplayTexture(
        '#064e3b',
        '#22c55e',
        'READY (1 BIN)',
        'PRESS [E] TO INCINERATE!',
        '#4ade80'
      ),
      overload_a: this.createFuelDisplayTexture(
        '#78350f',
        '#f59e0b',
        '⚠ WARNING: OVERLOAD!',
        '2+ FULL BINS — MELTDOWN RISK!',
        '#fde047'
      ),
      overload_b: this.createFuelDisplayTexture(
        '#7f1d1d',
        '#fb923c',
        '⚠ WARNING: OVERLOAD!',
        'PRESS [E] FOR THERMAL OVERCHARGE!',
        '#fed7aa'
      ),
    };

    const statusScreenMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: statusTextures.empty,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const statusScreenFront = new THREE.Mesh(new THREE.PlaneGeometry(2.22, 1.16), statusScreenMat);
    statusScreenFront.position.set(fireConsoleOff.x + 1.18, 2.75, fireConsoleOff.z + 0.02);
    const statusScreenBack = new THREE.Mesh(new THREE.PlaneGeometry(2.22, 1.16), statusScreenMat);
    statusScreenBack.position.set(fireConsoleOff.x + 1.18, 2.75, fireConsoleOff.z - 0.26);
    statusScreenBack.rotation.y = Math.PI;
    root.add(statusScreenFront, statusScreenBack);

    // 4. Heavy Armored LOCKED STEEL SAFE ("SOLAR-LANCE BLUEPRINTS") at turretPos + (-6.0, 0, -4.5)
    const safeAnchor = new THREE.Group();
    safeAnchor.position.set(safeOff.x, 0, safeOff.z);
    // Face slightly toward the Hangar 23 center aisle
    safeAnchor.rotation.y = Math.PI * 0.22;

    const safeMeshGroup = new THREE.Group();
    const safeOuterMat = flatMat(0x2c3543, 0.42, 0.72);
    const safeDoorMat = flatMat(0x3f4c5e, 0.36, 0.76);
    const safeTrimMat = flatMat(0x64748b, 0.32, 0.82);
    const safeBrassMat = flatMat(0xd97706, 0.34, 0.78);
    const safeMaterials: THREE.MeshStandardMaterial[] = [
      safeOuterMat,
      safeDoorMat,
      safeTrimMat,
      safeBrassMat,
    ];
    const safeBaseColors: number[] = [0x2c3543, 0x3f4c5e, 0x64748b, 0xd97706];

    const safeBodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.92, 1.42), safeOuterMat);
    safeBodyMesh.position.y = 0.96;
    safeBodyMesh.castShadow = true;
    safeBodyMesh.receiveShadow = true;
    safeMeshGroup.add(safeBodyMesh);

    const safeDoor = new THREE.Mesh(new THREE.BoxGeometry(1.38, 1.62, 0.16), safeDoorMat);
    safeDoor.position.set(0, 0.96, 0.72);
    safeDoor.castShadow = true;
    safeMeshGroup.add(safeDoor);

    // Heavy hinges on left side
    for (const hy of [0.48, 1.44]) {
      const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.26, 8), safeTrimMat);
      hinge.position.set(-0.74, hy, 0.74);
      safeMeshGroup.add(hinge);
    }

    // Combination dial wheel + 3-spoke armored vault handle
    const dialRim = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.1, 14), safeTrimMat);
    dialRim.rotation.x = Math.PI * 0.5;
    dialRim.position.set(0.0, 1.24, 0.83);
    safeMeshGroup.add(dialRim);

    const handleHub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 10), safeBrassMat);
    handleHub.rotation.x = Math.PI * 0.5;
    handleHub.position.set(0.34, 0.92, 0.84);
    safeMeshGroup.add(handleHub);

    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.48, 0.06), safeBrassMat);
      spoke.position.set(0.34, 0.92, 0.9);
      spoke.rotation.z = (s / 3) * Math.PI;
      safeMeshGroup.add(spoke);
    }

    // Bold front & top plaque: "SOLAR-LANCE BLUEPRINTS"
    const safePlaqueTex = this.createWarningSignTexture(
      '🔒 SOLAR-LANCE BLUEPRINTS',
      'ARMORED VAULT — HEAT RESISTANT',
      '#1e293b',
      '#fbbf24'
    );
    const safePlaque = new THREE.Mesh(
      new THREE.PlaneGeometry(1.36, 0.36),
      new THREE.MeshBasicMaterial({ color: 0xffffff, map: safePlaqueTex, toneMapped: false })
    );
    safePlaque.position.set(0, 1.62, 0.815);
    safeMeshGroup.add(safePlaque);

    safeAnchor.add(safeMeshGroup);

    // Crisp Floating Yellow/Gold Warning Label hovering right over the Locked Safe!
    const safeFloatingLabel = new THREE.Group();
    safeFloatingLabel.position.set(0, 2.48, 0);
    const safeLabelTex = this.createWarningSignTexture(
      '🔒 LOCKED SAFE • SOLAR-LANCE BLUEPRINTS',
      'MELT WITH OVERCHARGED HELIO-VORTEX (2+ BINS)!',
      '#facc15',
      '#111827'
    );
    const safeLabelFrame = new THREE.Mesh(
      new THREE.BoxGeometry(3.26, 0.92, 0.1),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, toneMapped: false })
    );
    const safeLabelMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: safeLabelTex,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const safeLabelFront = new THREE.Mesh(new THREE.PlaneGeometry(3.14, 0.8), safeLabelMat);
    safeLabelFront.position.z = 0.06;
    const safeLabelBack = new THREE.Mesh(new THREE.PlaneGeometry(3.14, 0.8), safeLabelMat);
    safeLabelBack.position.z = -0.06;
    safeLabelBack.rotation.y = Math.PI;
    safeFloatingLabel.add(safeLabelFrame, safeLabelFront, safeLabelBack);
    safeAnchor.add(safeFloatingLabel);

    // Unmistakable Melted Solar-Lance Blueprints Core + Tall 6.5m Vertical Gold Beacon Pillar (hidden until Safe melts!)
    const solarLanceBlueprintsGroup = new THREE.Group();
    solarLanceBlueprintsGroup.position.set(0, 0, 0);
    solarLanceBlueprintsGroup.visible = false;

    // Tall translucent vertical gold beacon pillar (height = 6.5m) rising right above the molten puddle!
    const blueprintBeaconPillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.72, 6.5, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffb800,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    blueprintBeaconPillar.position.y = 3.4;
    solarLanceBlueprintsGroup.add(blueprintBeaconPillar);

    const beaconInnerCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.26, 6.5, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffe97d,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    beaconInnerCore.position.y = 3.4;
    solarLanceBlueprintsGroup.add(beaconInnerCore);

    const bpFloorGlow = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.55, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffb800,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    bpFloorGlow.rotation.x = -Math.PI * 0.5;
    bpFloorGlow.position.y = 0.24;
    solarLanceBlueprintsGroup.add(bpFloorGlow);

    // Bright glowing golden-orange spinning Blueprint Core!
    const blueprintCoreGroup = new THREE.Group();
    blueprintCoreGroup.position.set(0, 1.15, 0);

    const bpCase = new THREE.Mesh(
      new THREE.BoxGeometry(0.96, 0.16, 0.68),
      new THREE.MeshBasicMaterial({ color: 0xffd700, toneMapped: false })
    );
    const bpSchematic = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.08, 0.56),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false })
    );
    bpSchematic.position.y = 0.11;
    const bpOrb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.42, 0),
      new THREE.MeshBasicMaterial({ color: 0xff9500, toneMapped: false })
    );
    bpOrb.position.y = 0.68;
    const bpOrbInner = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0, toneMapped: false })
    );
    bpOrbInner.position.y = 0.68;
    const bpHaloA = new THREE.Mesh(
      new THREE.TorusGeometry(0.76, 0.065, 6, 22),
      new THREE.MeshBasicMaterial({ color: 0xffd700, toneMapped: false })
    );
    bpHaloA.rotation.x = Math.PI * 0.5;
    bpHaloA.position.y = 0.68;
    const bpHaloB = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.05, 6, 22),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false })
    );
    bpHaloB.rotation.x = Math.PI * 0.25;
    bpHaloB.rotation.y = Math.PI * 0.25;
    bpHaloB.position.y = 0.68;
    blueprintCoreGroup.add(bpCase, bpSchematic, bpOrb, bpOrbInner, bpHaloA, bpHaloB);
    solarLanceBlueprintsGroup.add(blueprintCoreGroup);

    // Floating Pickup Banner hovering on the gold beacon pillar!
    const bpBannerTex = this.createWarningSignTexture(
      '⚡ SOLAR-LANCE BLUEPRINTS',
      'PRESS [E] TO STEAL WEAPON TECH!',
      '#f59e0b',
      '#111827'
    );
    const bpBannerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: bpBannerTex,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const bpBannerFront = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 0.72), bpBannerMat);
    bpBannerFront.position.set(0, 2.75, 0.04);
    const bpBannerBack = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 0.72), bpBannerMat);
    bpBannerBack.position.set(0, 2.75, -0.04);
    bpBannerBack.rotation.y = Math.PI;
    solarLanceBlueprintsGroup.add(bpBannerFront, bpBannerBack);

    safeAnchor.add(solarLanceBlueprintsGroup);

    root.add(safeAnchor);
    this.getEarthParent().add(root);

    // 5. Reinforced Energy-Shielded Target Bunker at targetPos (facing turret!)
    const targetRoot = new THREE.Group();
    targetRoot.name = 'Area51ShieldedTargetBunker';
    targetRoot.position.set(targetPos.x, targetGroundY, targetPos.z);
    targetRoot.rotation.y = baseYaw + Math.PI;

    const shieldIntactGroup = new THREE.Group();
    const bunkerStatic = new THREE.Group();
    const bunkerBack = new THREE.Mesh(new THREE.BoxGeometry(6.8, 4.6, 2.2), steelDark);
    bunkerBack.position.set(0, 2.3, -0.9);
    const bunkerBase = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.65, 4.0), steelMid);
    bunkerBase.position.set(0, 0.325, 0.1);
    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(0.7, 4.4, 2.6), steelMid);
    leftWing.position.set(-3.45, 2.2, 0.45);
    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(0.7, 4.4, 2.6), steelMid);
    rightWing.position.set(3.45, 2.2, 0.45);
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.55, 2.9), hazardMat);
    topCap.position.set(0, 4.65, -0.15);
    bunkerStatic.add(bunkerBack, bunkerBase, leftWing, rightWing, topCap);
    mergeStaticChildren(bunkerStatic, { castShadow: true, receiveShadow: true });
    shieldIntactGroup.add(bunkerStatic);

    const bullseyeOuter = new THREE.Mesh(
      new THREE.TorusGeometry(1.55, 0.14, 6, 18),
      new THREE.MeshBasicMaterial({ color: 0xff9500, toneMapped: false })
    );
    bullseyeOuter.position.set(0, 2.45, 0.28);
    const bullseyeInner = new THREE.Mesh(
      new THREE.TorusGeometry(0.85, 0.12, 6, 14),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false })
    );
    bullseyeInner.position.set(0, 2.45, 0.32);
    const bullseyeCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.46, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd700, toneMapped: false })
    );
    bullseyeCore.position.set(0, 2.45, 0.36);
    shieldIntactGroup.add(bullseyeOuter, bullseyeInner, bullseyeCore);

    const shieldHexMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const shieldFace = new THREE.Mesh(new THREE.CircleGeometry(2.85, 6), shieldHexMat);
    shieldFace.position.set(0, 2.45, 1.45);
    const shieldFrame = new THREE.Mesh(
      new THREE.TorusGeometry(2.88, 0.11, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0x67f5ff, toneMapped: false })
    );
    shieldFrame.position.set(0, 2.45, 1.46);
    const shieldInnerHex = new THREE.Mesh(
      new THREE.TorusGeometry(1.72, 0.06, 6, 6),
      new THREE.MeshBasicMaterial({
        color: 0x9effff,
        transparent: true,
        opacity: 0.72,
        toneMapped: false,
      })
    );
    shieldInnerHex.position.set(0, 2.45, 1.48);
    shieldIntactGroup.add(shieldFace, shieldFrame, shieldInnerHex);
    targetRoot.add(shieldIntactGroup);

    const shatteredDebrisGroup = new THREE.Group();
    shatteredDebrisGroup.visible = false;
    const ruinStatic = new THREE.Group();
    const ruinedBase = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.58, 3.8), scorchSteelMat);
    ruinedBase.position.set(0, 0.29, 0.1);
    const tornLeft = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.1, 1.6), scorchSteelMat);
    tornLeft.position.set(-2.5, 1.15, -0.4);
    tornLeft.rotation.set(0.18, 0.2, 0.34);
    const tornRight = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.8, 1.7), scorchSteelMat);
    tornRight.position.set(2.4, 0.98, -0.5);
    tornRight.rotation.set(-0.22, -0.3, -0.42);
    const fallenRoof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.45, 2.1), scorchSteelMat);
    fallenRoof.position.set(0.2, 0.65, -1.6);
    fallenRoof.rotation.set(0.55, 0.14, -0.18);
    const moltenChunk = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 0), hazardRedMat);
    moltenChunk.position.set(0, 0.72, 0.15);
    ruinStatic.add(ruinedBase, tornLeft, tornRight, fallenRoof, moltenChunk);
    mergeStaticChildren(ruinStatic, { castShadow: true, receiveShadow: true });
    shatteredDebrisGroup.add(ruinStatic);
    targetRoot.add(shatteredDebrisGroup);

    this.getEarthParent().add(targetRoot);

    // Static colliders for turret pedestal, target bunker, Fire Console + Display Pylon, and Locked Steel Safe!
    const turretBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(1.5, 2.0, 1.5)),
      position: new CANNON.Vec3(pos.x, groundY + 2.0, pos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(turretBody);

    const fireConsoleBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(1.3, 1.4, 0.62)),
      position: new CANNON.Vec3(fireConsolePos.x + 0.55, groundY + 1.4, fireConsolePos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(fireConsoleBody);

    const safeBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.9, 1.0, 0.8)),
      position: new CANNON.Vec3(safePos.x, groundY + 1.0, safePos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    safeBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), Math.PI * 0.22);
    this.world.addBody(safeBody);

    const bunkerBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(3.8, 2.4, 1.8)),
      position: new CANNON.Vec3(targetPos.x, targetGroundY + 2.4, targetPos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    bunkerBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), baseYaw + Math.PI);
    this.world.addBody(bunkerBody);

    this.energyBeamRig = {
      turretPos: pos.clone(),
      targetPos,
      fireConsolePos,
      fuelBayPos,
      safePos,
      groundY,
      targetGroundY,
      baseYaw,
      safeYaw,
      safeDist,
      targetDist,
      testBeamLength,
      turretHeadPivot,
      beamGroup,
      beamCoreMesh,
      beamCoreMat,
      beamAuraMesh,
      beamAuraMat,
      impactOrb,
      impactOrbMat,
      fireConsoleLightMat,
      fuelBayRingMat,
      statusScreenMat,
      statusTextures,
      currentDisplayKey: 'empty',
      statusBubble: null,
      loadedFullBins: [],
      loadedBinCount: 0,
      safeMeshGroup,
      safeFloatingLabel,
      safeMaterials,
      safeBaseColors,
      safeBody,
      safeState: 'locked',
      safeMeltProgress: 0,
      safeMeltSparkAccum: 0,
      solarLanceBlueprintsGroup,
      blueprintCoreGroup,
      blueprintBeaconPillar,
      shieldIntactGroup,
      shieldHexMat,
      shatteredDebrisGroup,
      targetShattered: false,
      mode: 'idle',
      activeTimer: 0,
      overchargeElapsed: 0,
      hitCooldown: 0,
      sparkAccum: 0,
      scorchCooldown: 0,
      fireSpawnCooldown: 0,
      fireCallbackCooldown: 0,
      energyWeaponTechStolenLocal: false,
    };
  }

  private updateEnergyBeamRig(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos: THREE.Vector3 | null,
    extraGrabbables?: GrabbableEntity[],
    extraDynamicBodies?: CANNON.Body[]
  ): void {
    const rig = this.energyBeamRig;
    if (!rig) return;

    if (rig.statusBubble) {
      rig.statusBubble.ttl -= dt;
      if (rig.statusBubble.ttl <= 0) rig.statusBubble = null;
    }

    // 1. Scan unemptied wheelie bins currently inside the Fuel Loading Bay (distXZ < 3.4m)
    rig.loadedFullBins.length = 0;
    const seenBinIds = new Set<string>();
    const scanBins = (list: GrabbableEntity[] | undefined): void => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        if (!g.isBin || g.isEmptied || g.isInHopper) continue;
        if (seenBinIds.has(g.id)) continue;
        const dx = g.body.position.x - rig.fuelBayPos.x;
        const dz = g.body.position.z - rig.fuelBayPos.z;
        if (dx * dx + dz * dz < FUEL_BAY_RADIUS * FUEL_BAY_RADIUS) {
          seenBinIds.add(g.id);
          rig.loadedFullBins.push(g);
        }
      }
    };
    scanBins(this.grabbables);
    if (extraGrabbables && extraGrabbables !== this.grabbables) {
      scanBins(extraGrabbables);
    }
    rig.loadedBinCount = rig.loadedFullBins.length;

    // 2. Update Tall Live Status Display Panel + Fuel Bay Ring + Fire Button Color
    let desiredKey: FuelDisplayKey = 'empty';
    if (rig.loadedBinCount === 0) {
      desiredKey = 'empty';
      rig.fuelBayRingMat.color.setHex(0x64748b);
      rig.fuelBayRingMat.opacity = 0.55 + Math.sin(this.elapsed * 2.5) * 0.1;
      if (rig.mode === 'idle') rig.fireConsoleLightMat.color.setHex(0x64748b);
    } else if (rig.loadedBinCount === 1) {
      desiredKey = 'ready';
      rig.fuelBayRingMat.color.setHex(0x22ff66);
      rig.fuelBayRingMat.opacity = 0.78 + Math.sin(this.elapsed * 5.0) * 0.15;
      if (rig.mode === 'idle') rig.fireConsoleLightMat.color.setHex(0x22ff66);
    } else {
      const flashA = Math.sin(this.elapsed * 12.0) > 0;
      desiredKey = flashA ? 'overload_a' : 'overload_b';
      rig.fuelBayRingMat.color.setHex(flashA ? 0xf59e0b : 0xff3300);
      rig.fuelBayRingMat.opacity = 0.92;
      if (rig.mode === 'idle') rig.fireConsoleLightMat.color.setHex(flashA ? 0xf59e0b : 0xff2200);
    }

    if (desiredKey !== rig.currentDisplayKey) {
      rig.currentDisplayKey = desiredKey;
      rig.statusScreenMat.map = rig.statusTextures[desiredKey];
      rig.statusScreenMat.needsUpdate = true;
    }

    // 3. Animate Safe Warning Label, Melting Transition & Revealed Golden Blueprint Beacon!
    if (rig.safeState === 'locked') {
      rig.safeFloatingLabel.visible = true;
      rig.safeFloatingLabel.position.y = 2.48 + Math.sin(this.elapsed * 2.8) * 0.08;
    } else if (rig.safeState === 'melting') {
      rig.safeFloatingLabel.visible = false;
      rig.safeMeltProgress = Math.min(1, rig.safeMeltProgress + dt / SAFE_MELT_DURATION);
      const p = rig.safeMeltProgress;
      const eased = p * p * (3 - 2 * p);

      // Shrink Y to 0.12 flat molten puddle while widening XZ to 1.38
      rig.safeMeshGroup.scale.set(
        THREE.MathUtils.lerp(1.0, 1.38, eased),
        THREE.MathUtils.lerp(1.0, 0.12, eased),
        THREE.MathUtils.lerp(1.0, 1.38, eased)
      );

      // Incandescent red-orange glow!
      for (let m = 0; m < rig.safeMaterials.length; m++) {
        rig.safeMaterials[m].color.setRGB(
          THREE.MathUtils.lerp(0.24, 0.98, Math.min(1, p * 1.4)),
          THREE.MathUtils.lerp(0.28, 0.28, p),
          THREE.MathUtils.lerp(0.35, 0.04, p)
        );
        rig.safeMaterials[m].emissive.setHex(0xff3b00);
        rig.safeMaterials[m].emissiveIntensity = 0.8 + Math.sin(p * Math.PI) * 1.8;
      }

      // Continuous molten sizzle sparks!
      rig.safeMeltSparkAccum += dt * 26;
      while (rig.safeMeltSparkAccum >= 1) {
        rig.safeMeltSparkAccum -= 1;
        this.spawnParticle(
          rig.safePos.x + (Math.random() - 0.5) * 1.4,
          rig.groundY + 0.35 + (1 - eased) * 1.2,
          rig.safePos.z + (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.5) * 6.5,
          3.2 + Math.random() * 5.2,
          (Math.random() - 0.5) * 6.5,
          Math.random() < 0.55 ? COLOR_ORANGE_FIRE : COLOR_SPARK_YELLOW,
          0.95,
          0.48,
          11.0
        );
      }

      if (rig.safeMeltProgress >= 1) {
        rig.safeState = 'melted';
        // Remove tall collider so player can walk right up and grab the blueprints!
        rig.safeBody.collisionFilterMask = 0;
        rig.safeBody.position.set(rig.safePos.x, -60, rig.safePos.z);
        for (let m = 0; m < rig.safeMaterials.length; m++) {
          rig.safeMaterials[m].color.setHex(0x3a1a12);
          rig.safeMaterials[m].emissive.setHex(0xff3300);
          rig.safeMaterials[m].emissiveIntensity = 0.65;
        }
        rig.safeFloatingLabel.visible = false;
        rig.solarLanceBlueprintsGroup.visible = !rig.energyWeaponTechStolenLocal;
        this.resetScorchTrail();
        this.spawnScorchMark(rig.safePos, 2.2);
        this.resetScorchTrail();
        this.emitSparkBurst(
          new THREE.Vector3(rig.safePos.x, rig.groundY + 0.7, rig.safePos.z),
          22,
          COLOR_GOLD_GLOW,
          COLOR_ORANGE_FIRE,
          3.5,
          10.5,
          1.15,
          9.0
        );
        this.callbacks.onSafeMelted?.(rig.safePos.clone());
      }
    } else if (rig.safeState === 'melted') {
      // Gently pulse residual slag ember glow & float revealed Solar-Lance Blueprints + Gold Beacon Pillar!
      const slagGlow = 0.38 + Math.sin(this.elapsed * 3.2) * 0.14;
      for (let m = 0; m < rig.safeMaterials.length; m++) {
        rig.safeMaterials[m].emissiveIntensity = slagGlow;
      }
      if (rig.solarLanceBlueprintsGroup.visible) {
        rig.blueprintCoreGroup.position.y = 1.15 + Math.sin(this.elapsed * 3.4) * 0.14;
        rig.blueprintCoreGroup.rotation.y += dt * 1.95;
        const pillarPulse = 0.92 + Math.sin(this.elapsed * 4.5) * 0.14;
        rig.blueprintBeaconPillar.scale.set(pillarPulse, 1, pillarPulse);
        rig.blueprintBeaconPillar.rotation.y -= dt * 0.85;
      }
    }

    if (rig.hitCooldown > 0) rig.hitCooldown = Math.max(0, rig.hitCooldown - dt);
    if (rig.scorchCooldown > 0) rig.scorchCooldown = Math.max(0, rig.scorchCooldown - dt);
    if (rig.fireSpawnCooldown > 0) rig.fireSpawnCooldown = Math.max(0, rig.fireSpawnCooldown - dt);
    if (rig.fireCallbackCooldown > 0) {
      rig.fireCallbackCooldown = Math.max(0, rig.fireCallbackCooldown - dt);
    }

    // Idle state: park turret steadily aimed at shielded target
    if (rig.mode === 'idle' || rig.activeTimer <= 0) {
      rig.mode = 'idle';
      rig.activeTimer = 0;
      rig.beamGroup.visible = false;
      rig.turretHeadPivot.rotation.y +=
        shortestAngleDiff(rig.turretHeadPivot.rotation.y, rig.baseYaw) * Math.min(1, dt * 4);
      rig.beamGroup.rotation.x += (0.04 - rig.beamGroup.rotation.x) * Math.min(1, dt * 6);
      if (!rig.targetShattered) {
        rig.shieldHexMat.opacity = 0.36 + Math.sin(this.elapsed * 3.2) * 0.06;
      }
      return;
    }

    rig.activeTimer = Math.max(0, rig.activeTimer - dt);
    if (rig.activeTimer <= 0) {
      if (rig.mode === 'overcharge') {
        this.resetScorchTrail();
      }
      rig.mode = 'idle';
      rig.beamGroup.visible = false;
      return;
    }

    rig.beamGroup.visible = true;
    const isOvercharge = rig.mode === 'overcharge';

    let currentYaw = rig.baseYaw;
    let currentPitch = Math.atan2(3.2 - 2.45, Math.max(4, rig.testBeamLength));
    let beamLength = rig.targetShattered ? rig.testBeamLength + 1.6 : rig.testBeamLength;

    if (!isOvercharge) {
      // CONTROLLED 1-BIN INCINERATION: steady predictable cyan beam into shielded target bunker!
      rig.turretHeadPivot.rotation.y +=
        shortestAngleDiff(rig.turretHeadPivot.rotation.y, rig.baseYaw) * Math.min(1, dt * 10);
      currentYaw = rig.turretHeadPivot.rotation.y;
      rig.beamGroup.rotation.x = currentPitch;

      const pulse = 1.0 + Math.sin(this.elapsed * 26) * 0.12;
      rig.beamCoreMesh.scale.set(1.0, 1.0, beamLength);
      rig.beamAuraMesh.scale.set(pulse, pulse, beamLength);
      rig.impactOrb.position.set(0, 0, beamLength);
      rig.impactOrb.scale.setScalar(0.9 + Math.sin(this.elapsed * 22) * 0.22);

      if (!rig.targetShattered) {
        rig.shieldHexMat.opacity = 0.58 + Math.sin(this.elapsed * 32) * 0.18;
      }
      rig.sparkAccum += dt * 16;
      if (rig.sparkAccum >= 1) {
        rig.sparkAccum -= 1;
        const dirX = Math.sin(currentYaw);
        const dirZ = Math.cos(currentYaw);
        const hitX = rig.turretPos.x + dirX * (2.15 + beamLength);
        const hitZ = rig.turretPos.z + dirZ * (2.15 + beamLength);
        this.spawnParticle(
          hitX + (Math.random() - 0.5) * 0.8,
          rig.targetGroundY + 2.35 + (Math.random() - 0.5) * 0.9,
          hitZ + (Math.random() - 0.5) * 0.8,
          -dirX * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 5.0,
          2.0 + Math.random() * 4.5,
          -dirZ * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 5.0,
          Math.random() < 0.65 ? COLOR_PLASMA_CYAN : COLOR_SPARK_YELLOW,
          0.85,
          0.42,
          10.5
        );
      }
    } else {
      // THERMAL OVERCHARGE (12.5s):
      // 0.0-0.55s: Blasts & shatters the shielded target bunker!
      // 1.85-3.55s: Deliberately sweeps directly across the Locked Steel Safe to melt it red-hot!
      // Remaining duration: Wildly flails across Hangar 23, igniting fires & stamping persistent scorch trails!
      rig.overchargeElapsed += dt;
      const strobe = Math.sin(this.elapsed * 24) > 0;
      rig.fireConsoleLightMat.color.setHex(strobe ? 0xff1e00 : 0xffaa00);

      if (rig.overchargeElapsed < 0.55) {
        currentYaw = rig.baseYaw + Math.sin(rig.overchargeElapsed * 42) * 0.04;
        currentPitch = Math.atan2(3.2 - 2.35, Math.max(4, rig.testBeamLength));
        beamLength = rig.targetShattered ? ENERGY_OVERCHARGE_BEAM_LENGTH : rig.testBeamLength;
      } else {
        if (!rig.targetShattered) {
          rig.targetShattered = true;
          rig.shieldIntactGroup.visible = false;
          rig.shatteredDebrisGroup.visible = true;

          const boomPos = new THREE.Vector3(
            rig.targetPos.x,
            rig.targetGroundY + 2.2,
            rig.targetPos.z
          );
          this.emitSparkBurst(boomPos, 24, COLOR_PLASMA_CYAN, COLOR_ORANGE_FIRE, 5.0, 14.0, 1.3, 10.0);
          this.emitSparkBurst(boomPos, 16, COLOR_SPARK_YELLOW, COLOR_SPARK_RED, 4.0, 11.0, 1.1, 11.5);
          this.resetScorchTrail();
          this.spawnScorchMark(rig.targetPos, 2.8);
          this.resetScorchTrail();
          this.spawnFireSpot(new THREE.Vector3(rig.targetPos.x, rig.targetGroundY, rig.targetPos.z), null, 0, 8.0);
          this.spawnFireSpot(new THREE.Vector3(rig.targetPos.x - 1.9, rig.targetGroundY, rig.targetPos.z + 0.8), null, 0, 7.2);
          this.spawnFireSpot(new THREE.Vector3(rig.targetPos.x + 1.8, rig.targetGroundY, rig.targetPos.z - 0.5), null, 0, 7.5);
          this.callbacks.onEnergyTargetShattered?.(boomPos);
          this.callbacks.onFireIgnite?.(boomPos, 4.5);
        }

        if (rig.overchargeElapsed >= 1.85 && rig.overchargeElapsed <= 3.55) {
          // Deliberate dramatic sweep right across the Locked Steel Safe (t = 2.0s-3.5s)!
          const sweepT = THREE.MathUtils.clamp((rig.overchargeElapsed - 1.85) / 1.7, 0, 1);
          const sweepOffset = THREE.MathUtils.lerp(-0.26, 0.24, sweepT) + Math.sin(sweepT * 24) * 0.03;
          currentYaw = rig.safeYaw + sweepOffset;
          const horizToSafe = Math.max(3.0, rig.safeDist - 2.15);
          currentPitch = Math.atan2(3.2 - 1.1, horizToSafe);
          beamLength = Math.max(4.0, horizToSafe / Math.max(0.4, Math.cos(currentPitch)));
        } else {
          // Wild erratic whipping across Hangar 23's floor & concrete apron!
          const t = rig.overchargeElapsed - 0.55;
          currentYaw =
            rig.baseYaw +
            Math.sin(t * 2.85) * 1.52 +
            Math.sin(t * 6.9) * 0.44;
          currentPitch =
            0.13 +
            Math.sin(t * 4.4) * 0.085 +
            Math.cos(t * 8.9) * 0.038;
          const groundHitDist =
            currentPitch > 0.035
              ? Math.min(ENERGY_OVERCHARGE_BEAM_LENGTH, 3.1 / Math.tan(currentPitch))
              : ENERGY_OVERCHARGE_BEAM_LENGTH;
          beamLength = Math.max(6.0, groundHitDist);
        }
      }

      rig.turretHeadPivot.rotation.y = currentYaw;
      rig.beamGroup.rotation.x = currentPitch;

      const thickPulse = 1.65 + Math.sin(this.elapsed * 36) * 0.35;
      rig.beamCoreMesh.scale.set(1.55, 1.55, beamLength);
      rig.beamAuraMesh.scale.set(thickPulse, thickPulse, beamLength);
      rig.impactOrb.position.set(0, 0, beamLength);
      rig.impactOrb.scale.setScalar(1.45 + Math.sin(this.elapsed * 30) * 0.4);
    }

    const dirX = Math.sin(currentYaw);
    const dirZ = Math.cos(currentYaw);
    const startX = rig.turretPos.x + dirX * 2.15;
    const startZ = rig.turretPos.z + dirZ * 2.15;
    const tipX = startX + dirX * beamLength;
    const tipZ = startZ + dirZ * beamLength;
    const tipGroundY = this.getGroundY(tipX, tipZ);

    // Helper: XZ distance from point to active beam segment
    const distToBeamSegment = (px: number, pz: number): { dist: number; t: number } => {
      const rx = px - startX;
      const rz = pz - startZ;
      const t = THREE.MathUtils.clamp(rx * dirX + rz * dirZ, 0, beamLength);
      const cx = startX + dirX * t;
      const cz = startZ + dirZ * t;
      return { dist: Math.hypot(px - cx, pz - cz), t };
    };

    // Overcharge ground impact ignition, persistent scorch trail stamping & safe melting!
    if (isOvercharge) {
      const tipPos = new THREE.Vector3(tipX, tipGroundY + 0.35, tipZ);

      // Check if beam hits the Locked Steel Safe -> begin melting red-hot!
      if (rig.safeState === 'locked') {
        const { dist: safeBeamDist } = distToBeamSegment(rig.safePos.x, rig.safePos.z);
        if (safeBeamDist <= 2.0 || rig.overchargeElapsed >= 2.25) {
          rig.safeState = 'melting';
          rig.safeMeltProgress = 0;
          rig.safeMeltSparkAccum = 0;
          this.spawnFireSpot(
            new THREE.Vector3(rig.safePos.x, rig.groundY + 0.4, rig.safePos.z),
            null,
            0,
            4.5
          );
          this.emitSparkBurst(
            new THREE.Vector3(rig.safePos.x, rig.groundY + 1.2, rig.safePos.z),
            20,
            COLOR_ORANGE_FIRE,
            COLOR_SPARK_YELLOW,
            3.8,
            10.5,
            1.1,
            10.0
          );
        }
      }

      // Paint continuous charred burn ribbons every 0.06s along the beam's impact path!
      if (rig.scorchCooldown <= 0) {
        rig.scorchCooldown = 0.06;
        this.spawnScorchMark(tipPos, 0.95);
      }

      rig.sparkAccum += dt * 22;
      if (rig.sparkAccum >= 1) {
        rig.sparkAccum -= 1;
        this.spawnParticle(
          tipX + (Math.random() - 0.5) * 0.9,
          tipGroundY + 0.4 + Math.random() * 0.8,
          tipZ + (Math.random() - 0.5) * 0.9,
          (Math.random() - 0.5) * 7.5,
          3.8 + Math.random() * 5.2,
          (Math.random() - 0.5) * 7.5,
          Math.random() < 0.55 ? COLOR_ORANGE_FIRE : COLOR_SPARK_YELLOW,
          1.05,
          0.48,
          11.5
        );
      }

      if (rig.fireSpawnCooldown <= 0) {
        rig.fireSpawnCooldown = 0.28;
        this.spawnFireSpot(tipPos, null, 0, 5.2 + Math.random() * 2.8);
      }

      if (rig.fireCallbackCooldown <= 0) {
        rig.fireCallbackCooldown = 0.18;
        this.igniteAliensNear(tipPos, 3.8);
        this.callbacks.onFireIgnite?.(tipPos.clone(), 3.6);
      }
    }

    // Hit & launch (and ignite when overcharged!) any dynamic grabbables/barrels/aliens/props in the beam
    const hitRadius = isOvercharge ? 1.95 : 1.35;
    const processGrabbables = (list: GrabbableEntity[] | undefined): void => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        if (g.isInHopper || g.isGrabbed) continue;
        const b = g.body;
        if (!b || b.type === CANNON.Body.STATIC || b.mass <= 0) continue;
        if (b.position.y < rig.groundY - 1.2 || b.position.y > rig.groundY + 5.8) continue;

        const { dist } = distToBeamSegment(b.position.x, b.position.z);
        if (dist <= hitRadius) {
          b.wakeUp();
          if (b.angularFactor.x === 0 && b.angularFactor.z === 0) {
            b.angularFactor.set(1, 1, 1);
          }
          const launchForce = isOvercharge ? 14.5 : 8.5;
          b.velocity.set(
            dirX * launchForce + (Math.random() - 0.5) * 6,
            (isOvercharge ? 10.5 : 6.5) + Math.random() * 4.5,
            dirZ * launchForce + (Math.random() - 0.5) * 6
          );
          b.angularVelocity.set(
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18
          );
          const hitP = new THREE.Vector3(b.position.x, b.position.y + 0.5, b.position.z);
          this.emitSparkBurst(
            hitP,
            isOvercharge ? 8 : 5,
            isOvercharge ? COLOR_ORANGE_FIRE : COLOR_PLASMA_CYAN,
            COLOR_SPARK_YELLOW,
            3.0,
            8.5,
            0.9,
            12.0
          );

          if (isOvercharge) {
            this.spawnFireSpot(hitP, b, 0.35, 5.5 + Math.random() * 2.5);
            this.applySuperHeatedGlow(g.mesh);
            if (g.kind === 'radioactive_barrel') {
              this.callbacks.onBarrelRupture?.(hitP, true);
            }
            if (rig.fireCallbackCooldown <= 0) {
              rig.fireCallbackCooldown = 0.18;
              this.igniteAliensNear(hitP, 3.6);
              this.callbacks.onFireIgnite?.(hitP.clone(), 3.6);
            }
          }
        }
      }
    };

    processGrabbables(this.grabbables);
    if (extraGrabbables && extraGrabbables !== this.grabbables) {
      processGrabbables(extraGrabbables);
    }

    // Also blast & ignite extra dynamic vehicles caught in Overcharge!
    if (isOvercharge && extraDynamicBodies) {
      for (let i = 0; i < extraDynamicBodies.length; i++) {
        const vb = extraDynamicBodies[i];
        if (!vb || vb.type === CANNON.Body.STATIC || vb.mass <= 0) continue;
        const { dist } = distToBeamSegment(vb.position.x, vb.position.z);
        if (dist <= 2.35 && vb.position.y <= rig.groundY + 5.2) {
          vb.wakeUp();
          vb.velocity.y = Math.max(vb.velocity.y, 4.5);
          vb.velocity.x += dirX * 6.5;
          vb.velocity.z += dirZ * 6.5;
          const vPos = new THREE.Vector3(vb.position.x, vb.position.y + 0.8, vb.position.z);
          this.spawnFireSpot(vPos, vb, 0.75, 6.0);
        }
      }
    }

    // Damage truck or on-foot player if caught in the beam!
    if (rig.hitCooldown <= 0) {
      let hitPos: THREE.Vector3 | null = null;
      let hitOnFoot = false;

      if (onFootPos && onFootPos.y >= rig.groundY - 0.8 && onFootPos.y <= rig.groundY + 4.2) {
        const { dist } = distToBeamSegment(onFootPos.x, onFootPos.z);
        if (dist <= (isOvercharge ? 1.6 : 1.2)) {
          hitPos = new THREE.Vector3(onFootPos.x, onFootPos.y + 0.9, onFootPos.z);
          hitOnFoot = true;
        }
      }

      if (
        !hitPos &&
        truckBody.position.y >= rig.groundY - 0.8 &&
        truckBody.position.y <= rig.groundY + 4.8
      ) {
        const { dist } = distToBeamSegment(truckBody.position.x, truckBody.position.z);
        if (dist <= (isOvercharge ? 2.3 : 1.85)) {
          hitPos = new THREE.Vector3(
            truckBody.position.x,
            truckBody.position.y + 1.0,
            truckBody.position.z
          );
          hitOnFoot = false;
          truckBody.wakeUp();
          truckBody.velocity.y = Math.max(truckBody.velocity.y, isOvercharge ? 5.2 : 3.4);
          truckBody.velocity.x += dirX * (isOvercharge ? 7.5 : 4.2);
          truckBody.velocity.z += dirZ * (isOvercharge ? 7.5 : 4.2);
          if (isOvercharge) {
            this.spawnFireSpot(hitPos, truckBody, 1.35, 5.5);
          }
        }
      }

      if (hitPos) {
        rig.hitCooldown = isOvercharge ? 0.85 : 1.1;
        this.emitSparkBurst(
          hitPos,
          12,
          isOvercharge ? COLOR_ORANGE_FIRE : COLOR_PLASMA_CYAN,
          COLOR_SPARK_YELLOW,
          3.8,
          9.5,
          1.0,
          11.0
        );
        if (isOvercharge) {
          this.callbacks.onFireIgnite?.(hitPos.clone(), 3.6);
        }
        this.callbacks.onEnergyBeamHit?.(hitPos, hitOnFoot);
      }
    }
  }

  // ============================================================================
  // D. Anti-Gravity Levitation Pad (Playful Hover + Responsive Drift Thrust!)
  // ============================================================================

  private buildAntiGravPad(pos: THREE.Vector3): void {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'Area51AntiGravPad';
    root.position.set(pos.x, groundY, pos.z);

    // Octagonal titanium base platform + hazard bevel ring
    const padStatic = new THREE.Group();
    const baseRim = new THREE.Mesh(
      new THREE.CylinderGeometry(ANTI_GRAV_RADIUS + 0.25, ANTI_GRAV_RADIUS + 0.75, 0.26, 8),
      flatMat(0x272c3a, 0.48, 0.65)
    );
    baseRim.position.y = 0.13;
    baseRim.receiveShadow = true;
    padStatic.add(baseRim);

    // 8 corner emitter pylons around octagon vertices
    for (let c = 0; c < 8; c++) {
      const a = (c / 8) * Math.PI * 2 + Math.PI / 8;
      const node = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.36, 0.56, 6),
        flatMat(0x3b3556, 0.42, 0.6)
      );
      node.position.set(
        Math.cos(a) * (ANTI_GRAV_RADIUS - 0.1),
        0.28,
        Math.sin(a) * (ANTI_GRAV_RADIUS - 0.1)
      );
      padStatic.add(node);
    }
    mergeStaticChildren(padStatic, { castShadow: false, receiveShadow: true });
    root.add(padStatic);

    // Glowing violet octagonal core plate
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.78,
      toneMapped: false,
    });
    const corePlate = new THREE.Mesh(
      new THREE.CylinderGeometry(ANTI_GRAV_RADIUS - 0.55, ANTI_GRAV_RADIUS - 0.45, 0.08, 8),
      coreMat
    );
    corePlate.position.y = 0.26;
    root.add(corePlate);

    // 4 rising animated purple energy rings matching the playful low-gravity hover zone!
    const ringGeo = new THREE.TorusGeometry(ANTI_GRAV_RADIUS * 0.78, 0.09, 6, 8);
    const rings: AntiGravPadRecord['rings'] = [];
    for (let r = 0; r < 4; r++) {
      const mat = new THREE.MeshBasicMaterial({
        color: r % 2 === 0 ? 0xc084fc : 0x8b5cf6,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = Math.PI * 0.5;
      mesh.rotation.z = Math.PI / 8;
      root.add(mesh);
      rings.push({ mesh, mat, phase: r / 4 });
    }

    this.getEarthParent().add(root);

    this.antiGravPad = {
      pos: pos.clone(),
      groundY,
      radius: ANTI_GRAV_RADIUS,
      coreMat,
      rings,
      jetSparkAccum: 0,
    };
  }

  private applyAntiGravToBody(
    body: CANNON.Body,
    dt: number,
    isHeavyTruck: boolean,
    truckInput?: { throttle: number; steer: number; boost: boolean }
  ): void {
    const pad = this.antiGravPad;
    if (!pad || body.type === CANNON.Body.STATIC || body.mass <= 0) return;

    const dx = body.position.x - pad.pos.x;
    const dz = body.position.z - pad.pos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq > pad.radius * pad.radius) return;

    const ceilingY = pad.groundY + ANTI_GRAV_CEILING;
    if (body.position.y > ceilingY + 2.6) return;

    body.wakeUp();

    // Playful low-gravity hover around groundY + 3.8 +/- 0.7m, softly capped around 4.6m!
    const bobOffset = Math.sin(this.elapsed * 2.4 + (isHeavyTruck ? 0 : body.id * 0.7)) * 0.7;
    const targetHoverY = Math.min(ceilingY, pad.groundY + 3.8 + bobOffset);
    const heightErr = targetHoverY - body.position.y;

    // Smooth vertical spring-damper counteracting gravity (-14.5) without ever pinning high up
    const desiredVy = THREE.MathUtils.clamp(heightErr * 3.1, -3.5, 4.8);
    const counterGravity = 14.5;
    const liftAccel = counterGravity + (desiredVy - body.velocity.y) * 5.2;

    body.velocity.y += liftAccel * dt;
    if (body.position.y > ceilingY) {
      body.velocity.y = Math.min(body.velocity.y, -0.6);
    }
    body.velocity.y = THREE.MathUtils.clamp(body.velocity.y, -4.5, 5.4);

    if (isHeavyTruck) {
      // Smooth responsive horizontal hover-drift thrust so the truck NEVER gets trapped!
      this.tmpQuat.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );
      this.tmpVecA.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      this.tmpVecA.y = 0;
      if (this.tmpVecA.lengthSq() > 1e-4) {
        this.tmpVecA.normalize();
      } else {
        this.tmpVecA.set(0, 0, -1);
      }

      const hasInput = Boolean(
        truckInput &&
          (Math.abs(truckInput.throttle) > 0.05 ||
            Math.abs(truckInput.steer) > 0.05 ||
            truckInput.boost)
      );

      if (truckInput) {
        // Responsive yaw steering while floating
        const targetYawVel = -truckInput.steer * 2.6;
        body.angularVelocity.y += (targetYawVel - body.angularVelocity.y) * Math.min(1, dt * 6.5);
        // Gently stabilize pitch & roll while hovering
        body.angularVelocity.x *= Math.exp(-5.0 * dt);
        body.angularVelocity.z *= Math.exp(-5.0 * dt);

        // Forward / reverse hover-drift thrust along truck forward
        if (Math.abs(truckInput.throttle) > 0.05) {
          const thrust = truckInput.throttle * 22.0 * dt;
          body.velocity.x += this.tmpVecA.x * thrust;
          body.velocity.z += this.tmpVecA.z * thrust;
        }

        // Boost gives a crisp forward jet impulse right off the pad!
        if (truckInput.boost) {
          const jetImpulse = 38.0 * dt;
          body.velocity.x += this.tmpVecA.x * jetImpulse;
          body.velocity.z += this.tmpVecA.z * jetImpulse;

          pad.jetSparkAccum += dt * 18;
          if (pad.jetSparkAccum >= 1) {
            pad.jetSparkAccum -= 1;
            this.spawnParticle(
              body.position.x - this.tmpVecA.x * 3.1,
              body.position.y - 0.1,
              body.position.z - this.tmpVecA.z * 3.1,
              -this.tmpVecA.x * 8.0 + (Math.random() - 0.5) * 2.0,
              (Math.random() - 0.5) * 1.5,
              -this.tmpVecA.z * 8.0 + (Math.random() - 0.5) * 2.0,
              Math.random() < 0.5 ? COLOR_PLASMA_CYAN : COLOR_ORANGE_FIRE,
              0.9,
              0.32,
              1.0
            );
          }
        }
      } else {
        body.angularVelocity.scale(Math.exp(-1.8 * dt), body.angularVelocity);
      }

      // Light horizontal glide damping + comfortable hover speed cap
      const horizDamp = Math.exp((hasInput ? -0.42 : -0.9) * dt);
      body.velocity.x *= horizDamp;
      body.velocity.z *= horizDamp;

      const maxHoverSpd = truckInput?.boost ? 24.0 : 17.0;
      const curSpd = Math.hypot(body.velocity.x, body.velocity.z);
      if (curSpd > maxHoverSpd) {
        const scale = maxHoverSpd / curSpd;
        body.velocity.x *= scale;
        body.velocity.z *= scale;
      }
    } else {
      // Dreamy floating slow-mo damping for props, barrels & on-foot
      const slowMoDamp = Math.exp(-0.95 * dt);
      body.velocity.x *= slowMoDamp;
      body.velocity.z *= slowMoDamp;
      body.angularVelocity.scale(Math.exp(-1.5 * dt), body.angularVelocity);
    }
  }

  private updateAntiGravPad(
    dt: number,
    truckBody: CANNON.Body,
    extraGrabbables?: GrabbableEntity[],
    onFootBody?: CANNON.Body | null,
    extraDynamicBodies?: CANNON.Body[],
    truckInput?: { throttle: number; steer: number; boost: boolean }
  ): void {
    const pad = this.antiGravPad;
    if (!pad) return;

    pad.coreMat.opacity = 0.65 + Math.sin(this.elapsed * 3.8) * 0.16;

    for (let i = 0; i < pad.rings.length; i++) {
      const r = pad.rings[i];
      r.phase = (r.phase + dt * 0.38) % 1.0;
      const y = 0.35 + r.phase * (ANTI_GRAV_VISUAL_CEILING - 0.45);
      const scale = 1.0 - r.phase * 0.2;
      r.mesh.position.y = y;
      r.mesh.scale.set(scale, scale, 1);
      r.mesh.rotation.z = Math.PI / 8 + this.elapsed * 0.45;
      r.mat.opacity = Math.sin(r.phase * Math.PI) * 0.78;
    }

    // Lift Truck (with hover-drift input!), On-Foot Player, Extra Dynamic Vehicles, and all Grabbables!
    this.applyAntiGravToBody(truckBody, dt, true, truckInput);

    if (onFootBody) {
      this.applyAntiGravToBody(onFootBody, dt, false);
    }
    if (extraDynamicBodies) {
      for (let i = 0; i < extraDynamicBodies.length; i++) {
        this.applyAntiGravToBody(extraDynamicBodies[i], dt, false);
      }
    }

    const liftGrabbables = (list: GrabbableEntity[] | undefined): void => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        if (g.isInHopper || g.isGrabbed) continue;
        if (g.isBin) {
          // Floating Anti-Grav Wheelie Bin: gently bobs mid-air inside the glowing rings with a slow spin!
          const b = g.body;
          if (!b || b.type === CANNON.Body.STATIC || b.mass <= 0) continue;
          const dx = b.position.x - pad.pos.x;
          const dz = b.position.z - pad.pos.z;
          if (dx * dx + dz * dz > pad.radius * pad.radius) continue;

          b.wakeUp();
          const targetY = pad.groundY + 2.4 + Math.sin(this.elapsed * 2.2 + b.id * 0.7) * 0.45;
          const errY = targetY - b.position.y;
          const desiredVy = THREE.MathUtils.clamp(errY * 3.8, -2.5, 3.2);
          b.velocity.y += (14.5 + (desiredVy - b.velocity.y) * 6.0) * dt;
          b.velocity.y = THREE.MathUtils.clamp(b.velocity.y, -3.2, 3.6);

          // Softly damp gentle drift while allowing player pushes/pulls to move it out!
          const horizSpd = Math.hypot(b.velocity.x, b.velocity.z);
          if (horizSpd < 2.8) {
            const damp = Math.exp(-2.4 * dt);
            b.velocity.x *= damp;
            b.velocity.z *= damp;
          }

          // Gentle slow spin & subtle upright stabilization
          b.angularVelocity.y += (0.65 - b.angularVelocity.y) * Math.min(1, dt * 3.0);
          b.angularVelocity.x *= Math.exp(-3.5 * dt);
          b.angularVelocity.z *= Math.exp(-3.5 * dt);
          continue;
        }
        this.applyAntiGravToBody(g.body, dt, false);
      }
    };

    liftGrabbables(this.grabbables);
    if (extraGrabbables && extraGrabbables !== this.grabbables) {
      liftGrabbables(extraGrabbables);
    }
  }

  // ============================================================================
  // E. Unmistakable Grand Singularity / Black Hole Generator Lab
  // ============================================================================

  private buildBlackHoleGenerator(pos: THREE.Vector3): void {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'Area51BlackHoleGenerator';
    root.position.set(pos.x, groundY, pos.z);

    // 1. Grand Containment Reactor Structure + 4 Towering Pylons
    const reactorStatic = new THREE.Group();
    const obsidianMat = flatMat(0x14111f, 0.36, 0.74);
    const titaniumMat = flatMat(0x3a4052, 0.42, 0.65);
    const purpleAccent = flatMat(0x9333ea, 0.3, 0.3, 0x9333ea, 0.72);
    const cyanAccent = flatMat(0x06b6d4, 0.3, 0.3, 0x00f5ff, 0.68);

    const baseOct = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.25, 0.65, 8), obsidianMat);
    baseOct.position.y = 0.325;
    const pedCore = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 2.05, 1.35, 8), titaniumMat);
    pedCore.position.y = 1.25;
    const coreRingBase = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.24, 8), purpleAccent);
    coreRingBase.position.y = 1.92;
    reactorStatic.add(baseOct, pedCore, coreRingBase);

    // 4 tall armored containment pylons arching up to y = 7.4m framing the twin 3.2m rings!
    for (let p = 0; p < 4; p++) {
      const a = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.62, 6.4, 0.78), titaniumMat);
      pylon.position.set(Math.cos(a) * 3.55, 3.45, Math.sin(a) * 3.55);
      pylon.rotation.y = -a;
      const inwardArm = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.46, 0.68), obsidianMat);
      inwardArm.position.set(Math.cos(a) * 3.05, 6.65, Math.sin(a) * 3.05);
      inwardArm.rotation.y = -a;
      const emitterCap = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.42, 0.78),
        p % 2 === 0 ? purpleAccent : cyanAccent
      );
      emitterCap.position.set(Math.cos(a) * 2.48, 6.9, Math.sin(a) * 2.48);
      emitterCap.rotation.y = -a;
      reactorStatic.add(pylon, inwardArm, emitterCap);
    }
    mergeStaticChildren(reactorStatic, { castShadow: true, receiveShadow: true });
    root.add(reactorStatic);

    // Wide pulsing violet-magenta floor beacon ring so the lab is unmistakable from afar!
    const floorBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xc026d3,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const floorBeaconRing = new THREE.Mesh(new THREE.RingGeometry(4.8, 5.75, 32), floorBeaconMat);
    floorBeaconRing.rotation.x = -Math.PI * 0.5;
    floorBeaconRing.position.y = 0.08;
    root.add(floorBeaconRing);

    const floorInnerRing = new THREE.Mesh(
      new THREE.RingGeometry(4.25, 4.48, 32),
      new THREE.MeshBasicMaterial({
        color: 0x00f5ff,
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    floorInnerRing.rotation.x = -Math.PI * 0.5;
    floorInnerRing.position.y = 0.09;
    root.add(floorInnerRing);

    // Grand Pulsing Dark-Violet Event Core + Bright Accretion Halo + Tall Twin 3.2m Rotating Rings!
    const coreCenterY = 4.45;
    const coreOrb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.15, 2),
      new THREE.MeshBasicMaterial({ color: 0x0a0214 })
    );
    coreOrb.position.y = coreCenterY;
    root.add(coreOrb);

    const haloMesh = new THREE.Mesh(
      new THREE.TorusGeometry(1.62, 0.16, 8, 26),
      new THREE.MeshBasicMaterial({
        color: 0xe879f9,
        transparent: true,
        opacity: 0.88,
        toneMapped: false,
      })
    );
    haloMesh.position.y = coreCenterY;
    root.add(haloMesh);

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 0.16, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0xc026d3, toneMapped: false })
    );
    outerRing.position.y = coreCenterY;
    root.add(outerRing);

    const innerRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.55, 0.13, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0x8b5cf6, toneMapped: false })
    );
    innerRing.position.y = coreCenterY;
    root.add(innerRing);

    // 2. Bright Cyan/Violet Activation Console (+4.8m, +1.8m)
    const consoleOffset = new THREE.Vector3(4.8, 0, 1.8);
    const consolePos = new THREE.Vector3(pos.x + consoleOffset.x, groundY, pos.z + consoleOffset.z);

    const consoleStatic = new THREE.Group();
    const consoleStand = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.25, 0.92), obsidianMat);
    consoleStand.position.set(consoleOffset.x, 0.625, consoleOffset.z);
    const consolePole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.15, 6), titaniumMat);
    consolePole.position.set(consoleOffset.x + 0.45, 1.8, consoleOffset.z - 0.3);
    consoleStatic.add(consoleStand, consolePole);
    mergeStaticChildren(consoleStatic, { castShadow: true, receiveShadow: true });
    root.add(consoleStatic);

    const consoleLightMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false });
    const consolePanel = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.18, 0.62), consoleLightMat);
    consolePanel.position.set(consoleOffset.x, 1.32, consoleOffset.z);
    consolePanel.rotation.x = 0.28;
    const consoleBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xd946ef, toneMapped: false })
    );
    consoleBeacon.position.set(consoleOffset.x + 0.45, 2.45, consoleOffset.z - 0.3);
    root.add(consolePanel, consoleBeacon);

    // 3. Lit Lab Table (-4.8m, +2.4m) holding Glowing Gold/Purple Singularity Blueprints Dossier!
    const deskOffset = new THREE.Vector3(-4.8, 0, 2.4);
    const deskPos = new THREE.Vector3(pos.x + deskOffset.x, groundY, pos.z + deskOffset.z);

    const deskStatic = new THREE.Group();
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 1.2), titaniumMat);
    deskTop.position.set(deskOffset.x, 0.98, deskOffset.z);
    deskStatic.add(deskTop);
    for (const lx of [-1.0, 1.0]) {
      for (const lz of [-0.46, 0.46]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.96, 0.14), obsidianMat);
        leg.position.set(deskOffset.x + lx, 0.48, deskOffset.z + lz);
        deskStatic.add(leg);
      }
    }
    mergeStaticChildren(deskStatic, { castShadow: true, receiveShadow: true });
    root.add(deskStatic);

    // Glowing Gold & Purple Singularity Blueprints Dossier (impossible to miss!)
    const folderGroup = new THREE.Group();
    folderGroup.position.set(deskOffset.x, 1.32, deskOffset.z);
    const folderBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 0.1, 0.58),
      new THREE.MeshBasicMaterial({ color: 0xffd700, toneMapped: false })
    );
    const blueprintSheet = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, 0.05, 0.5),
      new THREE.MeshBasicMaterial({ color: 0xd946ef, toneMapped: false })
    );
    blueprintSheet.position.set(0.05, 0.06, 0.03);
    const folderHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.54, 0.72, 18),
      new THREE.MeshBasicMaterial({
        color: 0xffd700,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    folderHalo.rotation.x = -Math.PI * 0.5;
    folderHalo.position.y = -0.08;
    const overheadBeacon = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.05, 6, 16),
      new THREE.MeshBasicMaterial({ color: 0xc026d3, toneMapped: false })
    );
    overheadBeacon.position.y = 0.65;
    folderGroup.add(folderBody, blueprintSheet, folderHalo, overheadBeacon);
    root.add(folderGroup);

    this.getEarthParent().add(root);

    // Static collider for reactor core pedestal, activation console & blueprints desk!
    const reactorBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(3.1, 3.2, 3.1)),
      position: new CANNON.Vec3(pos.x, groundY + 3.2, pos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(reactorBody);

    const bhConsoleBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.68, 0.9, 0.56)),
      position: new CANNON.Vec3(consolePos.x, groundY + 0.9, consolePos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(bhConsoleBody);

    const bhDeskBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(1.2, 0.7, 0.65)),
      position: new CANNON.Vec3(deskPos.x, groundY + 0.7, deskPos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(bhDeskBody);

    this.blackHoleGen = {
      reactorPos: pos.clone(),
      consolePos,
      deskPos,
      groundY,
      outerRing,
      innerRing,
      coreOrb,
      haloMesh,
      floorBeaconMat,
      folderGroup,
      consoleLightMat,
      activated: false,
      blueprintsStolenLocal: false,
    };
  }

  private updateBlackHoleGenerator(dt: number): void {
    const gen = this.blackHoleGen;
    if (!gen) return;

    const spinMult = gen.activated ? 4.2 : 1.0;
    gen.outerRing.rotation.x += dt * 1.15 * spinMult;
    gen.outerRing.rotation.y += dt * 0.95 * spinMult;
    gen.innerRing.rotation.y -= dt * 1.85 * spinMult;
    gen.innerRing.rotation.z += dt * 1.45 * spinMult;
    gen.haloMesh.rotation.x = Math.sin(this.elapsed * 2.2) * 0.6;
    gen.haloMesh.rotation.y += dt * 2.8 * spinMult;

    const orbScale = (gen.activated ? 1.28 : 1.0) + Math.sin(this.elapsed * 5.2) * 0.08;
    gen.coreOrb.scale.setScalar(orbScale);
    gen.floorBeaconMat.opacity = 0.56 + Math.sin(this.elapsed * 3.6) * 0.22;

    if (gen.folderGroup.visible) {
      gen.folderGroup.position.y = 1.32 + Math.sin(this.elapsed * 3.4) * 0.12;
      gen.folderGroup.rotation.y += dt * 1.25;
    }
  }

  // ============================================================================
  // F. Real Alien Beam-Up Tractor Beam Update
  // ============================================================================

  private updateAlienBeamUps(dt: number): void {
    for (let i = this.activeBeamUps.length - 1; i >= 0; i--) {
      const ev = this.activeBeamUps[i];
      ev.age += dt;

      if (ev.age >= ALIEN_BEAM_UP_TOTAL_DURATION) {
        this.scene.remove(ev.root);
        this.activeBeamUps.splice(i, 1);
        continue;
      }

      ev.mothershipRim.rotation.y += dt * 2.6;

      if (ev.age <= ALIEN_BEAM_UP_DURATION) {
        const t = ev.age / ALIEN_BEAM_UP_DURATION;
        // Smooth entry scale-in for mothership during first 0.25s
        const shipIn = Math.min(1, ev.age / 0.25);
        ev.mothership.scale.setScalar(0.35 + shipIn * 0.65);

        // Levitating Roswell Grey rises steadily from y=0.85 to y=23.2 while spinning gently!
        const easedT = t * t * (3 - 2 * t);
        const alienY = THREE.MathUtils.lerp(0.85, ALIEN_MOTHERSHIP_ALTITUDE - 0.85, easedT);
        ev.alienRig.root.position.y = alienY;
        ev.alienRig.root.rotation.y += dt * 3.4;
        const flail = Math.sin(ev.age * 11.0) * 0.3;
        ev.alienRig.leftArmPivot.rotation.set(-2.5 + flail, 0, -0.35);
        ev.alienRig.rightArmPivot.rotation.set(-2.5 - flail, 0, 0.35);
        ev.alienRig.leftLegPivot.rotation.x = Math.sin(ev.age * 8) * 0.25;
        ev.alienRig.rightLegPivot.rotation.x = -Math.sin(ev.age * 8) * 0.25;

        // Animate rising tractor rings & pulsing cone
        ev.beamOuterMat.opacity = 0.26 + Math.sin(this.elapsed * 16) * 0.08;
        ev.beamInnerMat.opacity = 0.44 + Math.cos(this.elapsed * 18) * 0.1;
        for (let r = 0; r < ev.rings.length; r++) {
          const frac = ((ev.age * 0.95 + r / ev.rings.length) % 1.0);
          ev.rings[r].position.y = frac * ALIEN_MOTHERSHIP_ALTITUDE;
          const rad = THREE.MathUtils.lerp(3.1, 1.05, frac);
          ev.rings[r].scale.set(rad, rad, 1);
        }

        // Emit rising glowing cyan/green sparkles around the ascending alien!
        ev.sparkAccum += dt * 16;
        while (ev.sparkAccum >= 1) {
          ev.sparkAccum -= 1;
          const a = Math.random() * Math.PI * 2;
          const rad = 0.4 + Math.random() * 1.9;
          this.spawnParticle(
            ev.groundPos.x + Math.cos(a) * rad,
            ev.groundPos.y + Math.max(0.2, alienY - 1.2 + Math.random() * 2.4),
            ev.groundPos.z + Math.sin(a) * rad,
            Math.cos(a + 1.4) * 1.4,
            6.5 + Math.random() * 4.5,
            Math.sin(a + 1.4) * 1.4,
            Math.random() < 0.5 ? COLOR_PLASMA_CYAN : COLOR_OOZE_A,
            0.85,
            0.55,
            -2.5 // Negative gravity so sparkles float UPWARD into the saucer!
          );
        }
      } else {
        // Post-2.6s: Bright cyan flash, alien vanishes inside saucer, beam retracts & mothership zips upward!
        if (!ev.flashTriggered) {
          ev.flashTriggered = true;
          ev.alienRig.root.visible = false;
          ev.flashSphere.visible = true;
          this.emitSparkBurst(
            new THREE.Vector3(
              ev.groundPos.x,
              ev.groundPos.y + ALIEN_MOTHERSHIP_ALTITUDE - 1.0,
              ev.groundPos.z
            ),
            16,
            COLOR_PLASMA_CYAN,
            COLOR_PLASMA_MINT,
            4.5,
            12.0,
            1.2,
            2.5
          );
        }
        const postT = (ev.age - ALIEN_BEAM_UP_DURATION) / (ALIEN_BEAM_UP_TOTAL_DURATION - ALIEN_BEAM_UP_DURATION);
        ev.beamOuterMat.opacity = Math.max(0, 0.3 * (1 - postT * 2.2));
        ev.beamInnerMat.opacity = Math.max(0, 0.45 * (1 - postT * 2.2));
        for (let r = 0; r < ev.rings.length; r++) {
          ev.rings[r].visible = false;
        }
        ev.flashSphere.scale.setScalar(1.0 + postT * 3.8);
        ev.flashMat.opacity = Math.max(0, 1.0 - postT * 1.4);
        ev.mothership.position.y = ALIEN_MOTHERSHIP_ALTITUDE + postT * postT * 42.0;
        ev.mothership.scale.setScalar(Math.max(0.05, 1.0 - postT * 0.75));
      }
    }
  }

  // ============================================================================
  // G. Armed Security Projectile System (24 Pooled Glowing Projectiles)
  // ============================================================================

  private initSecurityProjectilePool(): void {
    const rifleGeo = new THREE.BoxGeometry(0.09, 0.09, 1.15);
    const rifleMat = new THREE.MeshBasicMaterial({ color: 0xffe44d, toneMapped: false });

    const plasmaGeo = new THREE.SphereGeometry(0.22, 8, 6);
    plasmaGeo.scale(0.85, 0.85, 2.4);
    const plasmaMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false });

    const rocketBodyGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.72, 8);
    rocketBodyGeo.rotateX(Math.PI * 0.5);
    const rocketTipGeo = new THREE.ConeGeometry(0.12, 0.28, 8);
    rocketTipGeo.rotateX(Math.PI * 0.5);
    const rocketFlameGeo = new THREE.ConeGeometry(0.12, 0.42, 6);
    rocketFlameGeo.rotateX(-Math.PI * 0.5);

    const rocketBodyMat = flatMat(0x475569, 0.45, 0.55);
    const rocketTipMat = new THREE.MeshBasicMaterial({ color: 0xff2233, toneMapped: false });
    const rocketFlameMat = new THREE.MeshBasicMaterial({ color: 0xff9500, toneMapped: false });

    for (let i = 0; i < SECURITY_PROJECTILE_POOL_SIZE; i++) {
      const root = new THREE.Group();
      root.visible = false;

      const rifleMesh = new THREE.Mesh(rifleGeo, rifleMat);
      rifleMesh.visible = false;
      root.add(rifleMesh);

      const plasmaMesh = new THREE.Mesh(plasmaGeo, plasmaMat);
      plasmaMesh.visible = false;
      root.add(plasmaMesh);

      const rocketGroup = new THREE.Group();
      const rBody = new THREE.Mesh(rocketBodyGeo, rocketBodyMat);
      const rTip = new THREE.Mesh(rocketTipGeo, rocketTipMat);
      rTip.position.z = 0.48;
      const rFlame = new THREE.Mesh(rocketFlameGeo, rocketFlameMat);
      rFlame.position.z = -0.52;
      rocketGroup.add(rBody, rTip, rFlame);
      rocketGroup.visible = false;
      root.add(rocketGroup);

      this.scene.add(root);

      this.securityProjectiles.push({
        root,
        rifleMesh,
        plasmaMesh,
        rocketGroup,
        active: false,
        weapon: 'rifle',
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.8,
        damage: 8,
        weaponLabel: 'Security Rifle',
        smokeAccum: 0,
      });
    }
  }

  private updateSecurityProjectiles(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos: THREE.Vector3 | null,
    ufoPos: THREE.Vector3 | null
  ): void {
    const truckX = truckBody.position.x;
    const truckY = truckBody.position.y + 0.35;
    const truckZ = truckBody.position.z;

    for (let i = 0; i < this.securityProjectiles.length; i++) {
      const p = this.securityProjectiles[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.root.visible = false;
        continue;
      }

      // Advance position
      this.tmpVecC.copy(p.pos);
      p.pos.addScaledVector(p.vel, dt);
      p.root.position.copy(p.pos);

      // Smoking mini-rocket exhaust puff trail!
      if (p.weapon === 'rocket') {
        p.smokeAccum += dt * 22;
        while (p.smokeAccum >= 1) {
          p.smokeAccum -= 1;
          this.spawnParticle(
            p.pos.x + (Math.random() - 0.5) * 0.16,
            p.pos.y + (Math.random() - 0.5) * 0.16,
            p.pos.z + (Math.random() - 0.5) * 0.16,
            (Math.random() - 0.5) * 1.4,
            0.8 + Math.random() * 1.2,
            (Math.random() - 0.5) * 1.4,
            Math.random() < 0.35 ? COLOR_ORANGE_FIRE : COLOR_SMOKE_GREY,
            0.85,
            0.42,
            -0.8
          );
        }
      }

      // Check ground impact
      const groundY = this.getGroundY(p.pos.x, p.pos.z);
      if (p.pos.y <= groundY + 0.14) {
        p.active = false;
        p.root.visible = false;
        this.emitProjectileImpactSparks(p.pos, p.weapon);
        continue;
      }

      // Check hit against On-Foot Player, Flyable UFO, or Bin Truck (swept midpoint + endpoint check)
      let hit = false;
      let isOnFoot = false;

      const checkTarget = (tx: number, ty: number, tz: number, radius: number): boolean => {
        const rSq = radius * radius;
        const d1 =
          (p.pos.x - tx) * (p.pos.x - tx) +
          (p.pos.y - ty) * (p.pos.y - ty) +
          (p.pos.z - tz) * (p.pos.z - tz);
        if (d1 <= rSq) return true;
        const mx = (this.tmpVecC.x + p.pos.x) * 0.5;
        const my = (this.tmpVecC.y + p.pos.y) * 0.5;
        const mz = (this.tmpVecC.z + p.pos.z) * 0.5;
        const d2 = (mx - tx) * (mx - tx) + (my - ty) * (my - ty) + (mz - tz) * (mz - tz);
        return d2 <= rSq;
      };

      if (onFootPos && checkTarget(onFootPos.x, onFootPos.y + 0.95, onFootPos.z, 1.2)) {
        hit = true;
        isOnFoot = true;
      } else if (ufoPos && checkTarget(ufoPos.x, ufoPos.y, ufoPos.z, 2.7)) {
        hit = true;
        isOnFoot = false;
      } else if (checkTarget(truckX, truckY, truckZ, 2.55)) {
        hit = true;
        isOnFoot = false;
      }

      if (hit) {
        p.active = false;
        p.root.visible = false;
        const hitPos = p.pos.clone();
        this.emitProjectileImpactSparks(hitPos, p.weapon);
        this.callbacks.onSecurityProjectileHit?.(hitPos, p.damage, isOnFoot, p.weaponLabel);
      }
    }
  }

  private emitProjectileImpactSparks(pos: THREE.Vector3, weapon: SecurityWeaponKind): void {
    if (weapon === 'rocket') {
      this.emitSparkBurst(pos, 16, COLOR_ORANGE_FIRE, COLOR_SPARK_YELLOW, 4.0, 11.5, 1.25, 10.0);
    } else if (weapon === 'plasma') {
      this.emitSparkBurst(pos, 10, COLOR_PLASMA_CYAN, COLOR_PLASMA_MINT, 3.2, 8.8, 0.95, 9.0);
    } else {
      this.emitSparkBurst(pos, 7, COLOR_SPARK_YELLOW, COLOR_ORANGE_FIRE, 2.6, 7.2, 0.72, 12.0);
    }
  }

  // ============================================================================
  // H. Living, Bustling High-Tech Research Labs (All 4 Experimental Tech Stations!)
  // ============================================================================

  private createLabScreenTexture(style: LabStyle): THREE.CanvasTexture | null {
    if (this.labScreenTextures.has(style)) {
      return this.labScreenTextures.get(style) ?? null;
    }
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const palette: Record<LabStyle, { bg: string; accent: string; secondary: string; title: string }> = {
        blackhole: { bg: '#0c081a', accent: '#d946ef', secondary: '#22d3ee', title: 'SINGULARITY FLUX TELEMETRY' },
        antigrav: { bg: '#0d0920', accent: '#a855f7', secondary: '#38bdf8', title: 'ANTI-GRAV FIELD OSCILLOSCOPE' },
        helio: { bg: '#1a0c06', accent: '#f97316', secondary: '#facc15', title: 'HELIO-VORTEX THERMAL ARRAY' },
        stargate: { bg: '#04141c', accent: '#06b6d4', secondary: '#34d399', title: 'XENON-9 WORMHOLE DIALER' },
        cthulhu: { bg: '#041a14', accent: '#10b981', secondary: '#fde047', title: 'SPECIMEN CTHULHU STASIS' },
      };
      const pal = palette[style];

      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, 512, 256);

      // Subtle telemetry grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      for (let x = 0; x < 512; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 256);
        ctx.stroke();
      }
      for (let y = 0; y < 256; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(512, y);
        ctx.stroke();
      }

      // Header bar
      ctx.fillStyle = pal.accent;
      ctx.fillRect(10, 10, 492, 32);
      ctx.fillStyle = '#090d16';
      ctx.font = 'bold 20px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`● ${pal.title}`, 22, 33);

      // Left oscilloscope sine waveform
      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let x = 22; x < 280; x += 4) {
        const t = (x - 22) * 0.055;
        const y = 128 + Math.sin(t) * 44 + Math.cos(t * 2.7) * 14;
        if (x === 22) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Secondary harmonic wave
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let x = 22; x < 280; x += 4) {
        const t = (x - 22) * 0.04;
        const y = 128 + Math.cos(t * 1.6) * 28;
        if (x === 22) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Right bar metrics & circular schematic
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(395, 114, 42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = pal.secondary;
      ctx.beginPath();
      ctx.arc(395, 114, 24, 0, Math.PI * 1.5);
      ctx.stroke();

      const bars = [0.78, 0.92, 0.64, 0.85, 0.52, 0.96];
      for (let b = 0; b < bars.length; b++) {
        const bh = Math.round(bars[b] * 56);
        ctx.fillStyle = b % 2 === 0 ? pal.accent : pal.secondary;
        ctx.fillRect(320 + b * 26, 232 - bh, 18, bh);
      }

      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 16px monospace';
      ctx.fillText('FLUX: 99.4%   CONTAINMENT: NOMINAL', 22, 230);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this.labScreenTextures.set(style, tex);
    return tex;
  }

  private createLabWhiteboardTexture(style: LabStyle): THREE.CanvasTexture | null {
    if (this.labWhiteboardTextures.has(style)) {
      return this.labWhiteboardTextures.get(style) ?? null;
    }
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, 512, 320);

      // Subtle grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = 1;
      for (let y = 32; y < 320; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(512, y);
        ctx.stroke();
      }

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, 504, 312);

      if (style === 'blackhole') {
        ctx.fillStyle = '#581c87';
        ctx.font = 'bold 26px monospace';
        ctx.fillText('SINGULARITY CONTAINMENT', 24, 44);
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 22px monospace';
        ctx.fillText('Rs = 2GM / c^2  (DO NOT EXCEED!)', 24, 86);
        // Black hole sketch
        ctx.fillStyle = '#09090b';
        ctx.beginPath();
        ctx.arc(135, 195, 42, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#c026d3';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.ellipse(135, 195, 86, 24, -0.25, 0, Math.PI * 2);
        ctx.stroke();
        // Sticky note
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(300, 120, 185, 130);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 3;
        ctx.strokeRect(300, 120, 185, 130);
        ctx.fillStyle = '#b91c1c';
        ctx.font = 'bold 20px monospace';
        ctx.fillText('DO NOT PRESS', 316, 162);
        ctx.fillText('SWITCH WITH', 316, 192);
        ctx.fillText('CRATES NEAR!', 316, 222);
      } else if (style === 'antigrav') {
        ctx.fillStyle = '#4c1d95';
        ctx.font = 'bold 26px monospace';
        ctx.fillText('ANTI-GRAVITY FIELD NOTES', 24, 44);
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 21px monospace';
        ctx.fillText('g_eff = -9.81 m/s^2 -> HOVER!', 24, 86);
        // Floating wheelie bin sketch
        ctx.strokeStyle = '#16a34a';
        ctx.lineWidth = 4;
        ctx.strokeRect(105, 135, 58, 78);
        ctx.beginPath();
        ctx.moveTo(98, 135);
        ctx.lineTo(170, 135);
        ctx.stroke();
        ctx.strokeStyle = '#9333ea';
        ctx.beginPath();
        ctx.ellipse(134, 245, 72, 16, 0, 0, Math.PI * 2);
        ctx.stroke();
        // Sticky note
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(280, 118, 204, 136);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 3;
        ctx.strokeRect(280, 118, 204, 136);
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 19px monospace';
        ctx.fillText('WHO PUT A BIN', 298, 160);
        ctx.fillText('IN THE ANTI-', 298, 190);
        ctx.fillText('GRAV BAY?!', 298, 220);
      } else if (style === 'helio') {
        ctx.fillStyle = '#9a3412';
        ctx.font = 'bold 25px monospace';
        ctx.fillText('HELIO-VORTEX FUEL RATIO', 24, 44);
        ctx.fillStyle = '#15803d';
        ctx.font = 'bold 22px monospace';
        ctx.fillText('1 FULL BIN = SAFE BEAM ✓', 24, 92);
        ctx.fillStyle = '#dc2626';
        ctx.fillText('2+ BINS = MELTDOWN!! ⚠', 24, 132);
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 18px monospace';
        ctx.fillText('SAFE MELTS AT 3,200 C', 24, 185);
        ctx.fillText('SOLAR-LANCE INSIDE ->', 24, 218);
        // Giant DON'T LOAD 2 BINS! sticky note
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(298, 128, 190, 146);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 4;
        ctx.strokeRect(298, 128, 190, 146);
        ctx.fillStyle = '#dc2626';
        ctx.font = 'bold 23px monospace';
        ctx.fillText("DON'T LOAD", 316, 174);
        ctx.fillText('2 BINS!!', 324, 212);
        ctx.font = 'bold 16px monospace';
        ctx.fillStyle = '#1e293b';
        ctx.fillText('- MGMT', 346, 250);
      } else if (style === 'cthulhu') {
        ctx.fillStyle = '#065f46';
        ctx.font = 'bold 25px monospace';
        ctx.fillText('SPECIMEN CTHULHU CONTAINMENT', 24, 44);
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 20px monospace';
        ctx.fillText('TENTACLE COUNT: 6 (AGITATED)', 24, 86);
        ctx.fillStyle = '#dc2626';
        ctx.fillText('DO NOT TAP STASIS GLASS!!', 24, 124);
        ctx.fillStyle = '#0f766e';
        ctx.fillText('MYSTERY BIN INSIDE TANK?!', 24, 162);
        // Sticky note
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(300, 175, 188, 118);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 4;
        ctx.strokeRect(300, 175, 188, 118);
        ctx.fillStyle = '#dc2626';
        ctx.font = 'bold 20px monospace';
        ctx.fillText('DO NOT PRESS', 314, 218);
        ctx.fillText('BIG RED BTN!', 314, 252);
      } else {
        ctx.fillStyle = '#0e7490';
        ctx.font = 'bold 25px monospace';
        ctx.fillText('STARGATE -> PLANET XENON-9', 24, 44);
        // UFO & wormhole sketch
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(118, 188, 56, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#10b981';
        ctx.beginPath();
        ctx.ellipse(275, 165, 58, 18, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(275, 152, 22, Math.PI, 0);
        ctx.stroke();
        // Sticky note
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(344, 118, 148, 134);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 3;
        ctx.strokeRect(344, 118, 148, 134);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 18px monospace';
        ctx.fillText('UFO TRACTOR', 356, 156);
        ctx.fillText('BLUEPRINTS', 356, 184);
        ctx.fillText('ON XENON-9!', 356, 212);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this.labWhiteboardTextures.set(style, tex);
    return tex;
  }

  private addLabStaticCollider(
    wx: number,
    wz: number,
    halfX: number,
    halfY: number,
    halfZ: number,
    yaw: number
  ): void {
    const gy = this.getGroundY(wx, wz);
    const body = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(halfX, halfY, halfZ)),
      position: new CANNON.Vec3(wx, gy + halfY, wz),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    this.world.addBody(body);
  }

  private buildCableSnake(
    parent: THREE.Group,
    fromLocal: THREE.Vector3,
    toLocal: THREE.Vector3,
    accentHex: number
  ): void {
    const rubberMat = flatMat(0x161920, 0.85, 0.15);
    const clampMat = flatMat(0x475569, 0.45, 0.65);
    const accentMat = new THREE.MeshBasicMaterial({ color: accentHex, toneMapped: false });

    const segments = 5;
    const dx = toLocal.x - fromLocal.x;
    const dz = toLocal.z - fromLocal.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.6) return;
    const perpX = -dz / len;
    const perpZ = dx / len;

    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const sway = Math.sin(t * Math.PI * 2) * Math.min(0.55, len * 0.08);
      pts.push(
        new THREE.Vector3(
          fromLocal.x + dx * t + perpX * sway,
          0.075,
          fromLocal.z + dz * t + perpZ * sway
        )
      );
    }

    for (let i = 0; i < segments; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const segVec = this.tmpVecA.subVectors(b, a);
      const segLen = segVec.length();
      const midX = (a.x + b.x) * 0.5;
      const midZ = (a.z + b.z) * 0.5;
      const segYaw = Math.atan2(segVec.x, segVec.z);

      // Thick dark-rubber main power conduit
      const mainCable = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, segLen + 0.08, 7),
        rubberMat
      );
      mainCable.rotation.set(Math.PI * 0.5, 0, 0);
      const holder = new THREE.Group();
      holder.position.set(midX, 0.075, midZ);
      holder.rotation.y = segYaw;
      holder.add(mainCable);

      // Glowing braided telemetry power cable running parallel beside it!
      const glowCable = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.042, segLen + 0.06, 6),
        accentMat
      );
      glowCable.rotation.set(Math.PI * 0.5, 0, 0);
      glowCable.position.set(0.13, 0.02, 0);
      holder.add(glowCable);

      // Ribbed metal floor cable clamp at segment midpoint
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.18), clampMat);
      clamp.position.set(0.05, 0.01, 0);
      holder.add(clamp);

      parent.add(holder);
    }
  }

  private buildComputerBank(
    parent: THREE.Group,
    originWorld: THREE.Vector3,
    localPos: THREE.Vector3,
    localYaw: number,
    parentYaw: number,
    style: LabStyle,
    includePowerRack = false
  ): void {
    const bank = new THREE.Group();
    bank.position.copy(localPos);
    bank.rotation.y = localYaw;

    const steelDark = flatMat(0x1f2633, 0.45, 0.62);
    const steelMid = flatMat(0x3b4759, 0.42, 0.58);
    const deskTopMat = flatMat(0x64748b, 0.55, 0.32);
    const accentHex =
      style === 'blackhole'
        ? 0xd946ef
        : style === 'antigrav'
          ? 0xa855f7
          : style === 'helio'
            ? 0xf97316
            : 0x00f5ff;
    const ledMat = new THREE.MeshBasicMaterial({ color: accentHex, toneMapped: false });

    const staticParts = new THREE.Group();
    // Chunky industrial lab desk (2.8m W x 1.0m D)
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 1.05), deskTopMat);
    deskTop.position.set(0, 0.96, 0);
    const leftCab = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.92, 0.92), steelDark);
    leftCab.position.set(-1.02, 0.46, 0);
    const rightCab = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.92, 0.92), steelDark);
    rightCab.position.set(1.02, 0.46, 0);
    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.84, 0.1), steelMid);
    backPanel.position.set(0, 0.48, -0.44);

    // Dual telemetry monitor housings + chunky oscilloscope chassis
    const monLeft = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.66, 0.12), steelDark);
    monLeft.position.set(-0.68, 1.46, -0.24);
    monLeft.rotation.y = 0.14;
    const monRight = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.66, 0.12), steelDark);
    monRight.position.set(0.38, 1.46, -0.24);
    monRight.rotation.y = -0.1;
    const oscBox = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.48, 0.42), steelMid);
    oscBox.position.set(1.12, 1.28, -0.14);
    const keyboard = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.06, 0.3), steelDark);
    keyboard.position.set(-0.18, 1.05, 0.2);

    staticParts.add(deskTop, leftCab, rightCab, backPanel, monLeft, monRight, oscBox, keyboard);

    if (includePowerRack) {
      const rack = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.35, 0.96), steelDark);
      rack.position.set(-1.95, 1.175, -0.05);
      staticParts.add(rack);
    }

    mergeStaticChildren(staticParts, { castShadow: true, receiveShadow: true });
    bank.add(staticParts);

    // Bright procedural canvas telemetry screens!
    const screenTex = this.createLabScreenTexture(style);
    const screenMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: screenTex,
      toneMapped: false,
    });
    const screenL = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.54), screenMat);
    screenL.position.set(-0.68, 1.46, -0.17);
    screenL.rotation.y = 0.14;
    const screenR = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.54), screenMat);
    screenR.position.set(0.38, 1.46, -0.17);
    screenR.rotation.y = -0.1;
    const oscScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3), screenMat);
    oscScreen.position.set(1.12, 1.32, 0.08);
    bank.add(screenL, screenR, oscScreen);

    // Glowing server LED strip on power rack / cabinets
    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.06), ledMat);
    ledStrip.position.set(-1.02, 0.78, 0.47);
    bank.add(ledStrip);
    if (includePowerRack) {
      for (let l = 0; l < 4; l++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.07, 0.05), ledMat);
        bar.position.set(-1.95, 0.65 + l * 0.44, 0.44);
        bank.add(bar);
      }
    }

    parent.add(bank);

    // Solid COLLISION_GROUPS.STATIC box collider so the driver CANNOT walk through desks/consoles!
    const cosP = Math.cos(parentYaw);
    const sinP = Math.sin(parentYaw);
    const wx = originWorld.x + localPos.x * cosP + localPos.z * sinP;
    const wz = originWorld.z - localPos.x * sinP + localPos.z * cosP;
    const totalYaw = parentYaw + localYaw;
    this.addLabStaticCollider(wx, wz, 1.45, 0.95, 0.62, totalYaw);
    if (includePowerRack) {
      const cosT = Math.cos(totalYaw);
      const sinT = Math.sin(totalYaw);
      const rx = wx + -1.95 * cosT;
      const rz = wz - -1.95 * sinT;
      this.addLabStaticCollider(rx, rz, 0.52, 1.2, 0.54, totalYaw);
    }
  }

  private buildWhiteboardStand(
    parent: THREE.Group,
    originWorld: THREE.Vector3,
    localPos: THREE.Vector3,
    localYaw: number,
    parentYaw: number,
    style: LabStyle
  ): void {
    const wb = new THREE.Group();
    wb.position.copy(localPos);
    wb.rotation.y = localYaw;

    const frameMat = flatMat(0x475569, 0.45, 0.6);
    const wheelMat = flatMat(0x111827, 0.85, 0.1);
    const staticParts = new THREE.Group();

    // Rolling A-frame steel legs + 4 casters
    for (const side of [-1, 1] as const) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.05, 0.08), frameMat);
      post.position.set(side * 1.08, 1.08, 0);
      const footBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.78), frameMat);
      footBar.position.set(side * 1.08, 0.12, 0);
      for (const zSide of [-1, 1] as const) {
        const caster = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8), wheelMat);
        caster.rotation.z = Math.PI * 0.5;
        caster.position.set(side * 1.08, 0.06, zSide * 0.32);
        staticParts.add(caster);
      }
      staticParts.add(post, footBar);
    }

    // Board frame & marker tray
    const boardBacking = new THREE.Mesh(new THREE.BoxGeometry(2.12, 1.32, 0.08), frameMat);
    boardBacking.position.set(0, 1.48, 0);
    const markerTray = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.06, 0.18), frameMat);
    markerTray.position.set(0, 0.82, 0.09);
    staticParts.add(boardBacking, markerTray);

    mergeStaticChildren(staticParts, { castShadow: true, receiveShadow: true });
    wb.add(staticParts);

    // Double-sided crisp procedural sketch canvas!
    const wbTex = this.createLabWhiteboardTexture(style);
    const wbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: wbTex });
    const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.2), wbMat);
    frontFace.position.set(0, 1.48, 0.048);
    const backFace = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.2), wbMat);
    backFace.position.set(0, 1.48, -0.048);
    backFace.rotation.y = Math.PI;
    wb.add(frontFace, backFace);

    parent.add(wb);

    // Solid static collider so player cannot walk through the whiteboard!
    const cosP = Math.cos(parentYaw);
    const sinP = Math.sin(parentYaw);
    const wx = originWorld.x + localPos.x * cosP + localPos.z * sinP;
    const wz = originWorld.z - localPos.x * sinP + localPos.z * cosP;
    this.addLabStaticCollider(wx, wz, 1.12, 1.05, 0.38, parentYaw + localYaw);
  }

  private buildOverheadSignPost(
    parent: THREE.Group,
    localPos: THREE.Vector3,
    localYaw: number,
    headline: string,
    subline: string
  ): void {
    const signGroup = new THREE.Group();
    signGroup.position.copy(localPos);
    signGroup.rotation.y = localYaw;

    const steelDark = flatMat(0x1f2633, 0.48, 0.6);
    const staticParts = new THREE.Group();
    for (const side of [-1, 1] as const) {
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.25, 0.14), steelDark);
      pole.position.set(side * 1.42, 1.625, 0);
      staticParts.add(pole);
    }
    const backing = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.88, 0.1), steelDark);
    backing.position.set(0, 2.95, 0);
    staticParts.add(backing);
    mergeStaticChildren(staticParts, { castShadow: true, receiveShadow: true });
    signGroup.add(staticParts);

    const signTex = this.createWarningSignTexture(headline, subline);
    const signMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: signTex,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(2.92, 0.78), signMat);
    front.position.set(0, 2.95, 0.06);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(2.92, 0.78), signMat);
    back.position.set(0, 2.95, -0.06);
    back.rotation.y = Math.PI;
    signGroup.add(front, back);

    parent.add(signGroup);
  }

  private createWorkingScientistRig(role: ScientistRole, variantIdx: number): WorkingScientistRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = -0.84;
    root.add(bodyPivot);

    const coatWhite = flatMat(0xf1f5f9, 0.78, 0.04);
    const shirtMat = flatMat(variantIdx % 2 === 0 ? 0x2563eb : 0x0d9488, 0.75, 0.05);
    const pantsMat = flatMat(0x1e293b, 0.82, 0.05);
    const shoeMat = flatMat(0x111827, 0.8, 0.1);
    const skinMat = flatMat(variantIdx % 3 === 0 ? 0xf1c29b : variantIdx % 3 === 1 ? 0xd99b6c : 0x8d5524, 0.74, 0.05);
    const hairMat = flatMat(variantIdx % 2 === 0 ? 0x3b2f2f : 0x9ca3af, 0.85, 0.04);
    const goggleLensMat = flatMat(0x38bdf8, 0.18, 0.45, 0x00f5ff, 0.45);
    const goggleStrapMat = flatMat(0x1e293b, 0.75, 0.1);

    // Lab coat torso + inner shirt collar
    const torsoGroup = new THREE.Group();
    const coatLower = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.3), coatWhite);
    coatLower.position.y = 0.68;
    const coatUpper = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.28), coatWhite);
    coatUpper.position.y = 1.06;
    const innerV = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.06), shirtMat);
    innerV.position.set(0, 1.12, 0.13);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, 0.03), flatMat(0xfacc15, 0.5, 0.1));
    badge.position.set(0.14, 1.12, 0.15);
    torsoGroup.add(coatLower, coatUpper, innerV, badge);
    mergeStaticChildren(torsoGroup, { castShadow: true, receiveShadow: true });
    bodyPivot.add(torsoGroup);

    // Head + safety goggles!
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.36, 0);
    const headStatic = new THREE.Group();
    const headMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 1), skinMat);
    headMesh.position.y = 0.18;
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.195, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      hairMat
    );
    hairCap.position.y = 0.2;
    const goggleBand = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.32), goggleStrapMat);
    goggleBand.position.set(0, 0.2, 0.02);
    headStatic.add(headMesh, hairCap, goggleBand);
    mergeStaticChildren(headStatic, { castShadow: true, receiveShadow: true });
    headGroup.add(headStatic);

    const goggleVisor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.11, 0.1), goggleLensMat);
    goggleVisor.position.set(0, 0.2, 0.16);
    headGroup.add(goggleVisor);
    bodyPivot.add(headGroup);

    // Lab coat arms (+ clipboard on left hand for clipboard/whiteboard roles!)
    const buildArm = (side: -1 | 1, hasClipboard: boolean): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.3, 1.24, 0);
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.48, 0.14), coatWhite);
      sleeve.position.y = -0.22;
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), skinMat);
      hand.position.y = -0.49;
      pivot.add(sleeve, hand);
      if (hasClipboard) {
        const board = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.03), flatMat(0x92400e, 0.7, 0.1));
        board.position.set(0.02, -0.5, 0.14);
        board.rotation.x = -0.7;
        const paper = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.02), flatMat(0xffffff, 0.85, 0.0));
        paper.position.set(0.02, -0.49, 0.155);
        paper.rotation.x = -0.7;
        pivot.add(board, paper);
      }
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftArmPivot = buildArm(-1, role === 'clipboard' || role === 'whiteboard');
    const rightArmPivot = buildArm(1, false);
    bodyPivot.add(leftArmPivot, rightArmPivot);

    // Trousers & shoes
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.11, 0.56, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.48, 0.16), pantsMat);
      leg.position.y = -0.24;
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.24), shoeMat);
      shoe.position.set(0, -0.51, 0.04);
      pivot.add(leg, shoe);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftLegPivot = buildLeg(-1);
    const rightLegPivot = buildLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    // KO halo stars
    const koHaloGroup = new THREE.Group();
    koHaloGroup.position.set(0, 0.48, 0);
    koHaloGroup.visible = false;
    const starGeo = new THREE.OctahedronGeometry(0.055, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, toneMapped: false });
    for (let s = 0; s < 4; s++) {
      const a = (s / 4) * Math.PI * 2;
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26);
      koHaloGroup.add(star);
    }
    headGroup.add(koHaloGroup);

    // Flickering burn flames when ignited!
    const burnGroup = new THREE.Group();
    burnGroup.position.set(0, 0.9, 0);
    burnGroup.visible = false;
    const outerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.26, 0.78, 6),
      new THREE.MeshBasicMaterial({
        color: 0xff4500,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
        toneMapped: false,
      })
    );
    outerFlame.position.y = 0.32;
    const innerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.55, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffd000,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        toneMapped: false,
      })
    );
    innerFlame.position.set(0.04, 0.25, 0.03);
    burnGroup.add(outerFlame, innerFlame);
    bodyPivot.add(burnGroup);

    return {
      root,
      bodyPivot,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      koHaloGroup,
      burnGroup,
    };
  }

  /**
   * Outdoor-consistent Hazmat Scientist rig (matches jobs.ts createHazmatScientistRig silhouette:
   * rounded bright yellow hazmat suit, dark reflective visor face-shield, black boots, oxygen pack,
   * and articulated limbs!).
   */
  private createHazmatWorkingScientistRig(role: ScientistRole, variantIdx: number): WorkingScientistRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = -0.84;
    root.add(bodyPivot);

    const suitPalette = [0xfacc15, 0xfde047, 0xfbbf24];
    const suitMat = flatMat(suitPalette[variantIdx % suitPalette.length], 0.66, 0.06);
    const trimMat = flatMat(0x18181b, 0.72, 0.14);
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: 0x064e3b,
      emissiveIntensity: 0.34,
      roughness: 0.1,
      metalness: 0.82,
      flatShading: true,
    });
    const gaugeGlowMat = flatMat(0x34d399, 0.18, 0.1, 0x22c55e, 1.45);

    // Rounded bright yellow hazmat torso + black zipper + belt + oxygen/air-scrubber pack on back
    const torsoGroup = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.6, 8), suitMat);
    torso.position.y = 0.89;
    const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.58, 0.04), trimMat);
    zipper.position.set(0, 0.89, 0.26);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.278, 0.278, 0.075, 8), trimMat);
    belt.position.y = 0.7;
    const airPack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.14), trimMat);
    airPack.position.set(0, 0.92, -0.25);
    const tankLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.34, 8), suitMat);
    tankLeft.position.set(-0.08, 0.92, -0.32);
    const tankRight = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.34, 8), suitMat);
    tankRight.position.set(0.08, 0.92, -0.32);
    const packGauge = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.04), gaugeGlowMat);
    packGauge.position.set(0, 0.96, -0.38);
    torsoGroup.add(torso, zipper, belt, airPack, tankLeft, tankRight, packGauge);
    mergeStaticChildren(torsoGroup, { castShadow: true, receiveShadow: true });
    bodyPivot.add(torsoGroup);

    // Rounded bright yellow hazmat hood + dark reflective visor face-shield!
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.39, 0);
    const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 1), suitMat);
    hood.scale.set(1.02, 1.08, 1.04);
    const hoodCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.26, 0.12, 8), suitMat);
    hoodCollar.position.y = -0.16;
    const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.05), trimMat);
    visorFrame.position.set(0, 0.03, 0.19);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.19, 0.08), visorMat);
    visor.position.set(0, 0.03, 0.205);
    headGroup.add(hood, hoodCollar, visorFrame, visor);
    mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
    bodyPivot.add(headGroup);

    // Articulated hazmat arms (yellow sleeves + black rubber gloves + clipboard on left hand for clipboard/whiteboard roles)
    const buildArm = (side: -1 | 1, hasClipboard: boolean): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.32, 1.1, 0);
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.42, 0.145), suitMat);
      sleeve.position.y = -0.19;
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.125, 0.125), trimMat);
      glove.position.y = -0.45;
      pivot.add(sleeve, glove);
      if (hasClipboard) {
        const board = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.03), flatMat(0x334155, 0.6, 0.2));
        board.position.set(0.02, -0.48, 0.15);
        board.rotation.x = -0.7;
        const paper = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.02), flatMat(0xf8fafc, 0.85, 0.0));
        paper.position.set(0.02, -0.47, 0.165);
        paper.rotation.x = -0.7;
        pivot.add(board, paper);
      }
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftArmPivot = buildArm(-1, role === 'clipboard' || role === 'whiteboard');
    const rightArmPivot = buildArm(1, false);
    bodyPivot.add(leftArmPivot, rightArmPivot);

    // Articulated hazmat trousers + heavy black rubber boots
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.135, 0.6, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.46, 0.155), suitMat);
      leg.position.y = -0.23;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.14, 0.25), trimMat);
      boot.position.set(0, -0.53, 0.045);
      pivot.add(leg, boot);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftLegPivot = buildLeg(-1);
    const rightLegPivot = buildLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    // KO halo stars
    const koHaloGroup = new THREE.Group();
    koHaloGroup.position.set(0, 0.36, 0);
    koHaloGroup.visible = false;
    const starGeo = new THREE.OctahedronGeometry(0.055, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, toneMapped: false });
    for (let s = 0; s < 4; s++) {
      const a = (s / 4) * Math.PI * 2;
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26);
      koHaloGroup.add(star);
    }
    headGroup.add(koHaloGroup);

    // Flickering burn flames when ignited
    const burnGroup = new THREE.Group();
    burnGroup.position.set(0, 0.9, 0);
    burnGroup.visible = false;
    const outerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.26, 0.78, 6),
      new THREE.MeshBasicMaterial({
        color: 0xff4500,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
        toneMapped: false,
      })
    );
    outerFlame.position.y = 0.32;
    const innerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.55, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffd000,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        toneMapped: false,
      })
    );
    innerFlame.position.set(0.04, 0.25, 0.03);
    burnGroup.add(outerFlame, innerFlame);
    bodyPivot.add(burnGroup);

    return {
      root,
      bodyPivot,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      koHaloGroup,
      burnGroup,
    };
  }

  private spawnWorkingScientist(
    worldPos: THREE.Vector3,
    yaw: number,
    labStyle: LabStyle,
    role: ScientistRole,
    useHazmatRig = false
  ): WorkingScientistRecord {
    const idx = this.workingScientistCounter++;
    const groundY = this.getGroundY(worldPos.x, worldPos.z);
    const halfH = 0.84;

    const rig = useHazmatRig
      ? this.createHazmatWorkingScientistRig(role, idx)
      : this.createWorkingScientistRig(role, idx);
    rig.root.position.set(worldPos.x, groundY + halfH, worldPos.z);
    rig.root.rotation.y = yaw;
    this.scene.add(rig.root);

    const body = new CANNON.Body({
      mass: 46,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.3, halfH, 0.3)),
      position: new CANNON.Vec3(worldPos.x, groundY + halfH, worldPos.z),
      linearDamping: 0.26,
      angularDamping: 0.42,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: DYNAMIC_COLLISION_MASK,
    });
    body.angularFactor.set(0, 1, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    this.world.addBody(body);

    const id = `working_scientist_${idx}`;
    const entity: GrabbableEntity = {
      id,
      kind: useHazmatRig ? 'hazmat_scientist' : 'local',
      label: useHazmatRig ? 'Hazmat Scientist' : 'Lab Scientist',
      body,
      mesh: rig.root,
      mass: 46,
      hopperFillValue: 18,
      cashValue: 35,
      menaceValue: 12,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0.14,
    };

    const record: WorkingScientistRecord = {
      id,
      labStyle,
      role,
      entity,
      rig,
      state: 'working',
      homePos: new THREE.Vector3(worldPos.x, groundY, worldPos.z),
      homeYaw: yaw,
      yaw,
      panicTimer: 0,
      panicAwayX: 1,
      panicAwayZ: 0,
      tumbleTimer: 0,
      hitCooldown: 0,
      speechCooldown: 1.5 + Math.random() * 4.0,
      animTime: idx * 1.3,
      hp: 55,
      maxHp: 55,
      knockedOut: false,
      wasHoppered: false,
      burnTimer: 0,
      burnDamageAccum: 0,
      burnEmberAccum: 0,
      activeBubble: null,
    };

    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (
        record.state === 'grabbed' ||
        record.state === 'hoppered' ||
        record.state === 'ko' ||
        record.hitCooldown > 0
      ) {
        return;
      }
      const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
      const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
      if (!hitByTruck && !hitByVehicle) return;

      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 2.4 || ev.body.velocity.length() > 3.6) {
        record.state = 'tumbled';
        record.tumbleTimer = 0;
        record.hitCooldown = 1.2;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        this.scientistSpeak(record, pickRandom(SCIENTIST_PANIC_QUOTES), 'panic', 2.8, true);
      }
    });

    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      record.state = 'grabbed';
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      this.scientistSpeak(record, pickRandom(SCIENTIST_PANIC_QUOTES), 'panic', 2.8, true);
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      if (record.state === 'hoppered') return;
      record.state = record.knockedOut ? 'ko' : 'tumbled';
      record.tumbleTimer = 0;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      if (wasYeeted && !record.knockedOut) {
        this.scientistSpeak(record, 'MY RESEARCH GRANT!! AAAH!!', 'panic', 2.8, true);
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      record.state = 'hoppered';
      record.wasHoppered = true;
      this.scientistSpeak(record, 'I AM NOT RECYCLABLE!!', 'panic', 3.2, true);
    };

    this.workingScientists.push(record);
    this.grabbables.push(entity);
    return record;
  }

  private scientistSpeak(
    sci: WorkingScientistRecord,
    text: string,
    mood: SpeechBubbleSource['mood'],
    ttl: number,
    force: boolean
  ): void {
    if (!force && sci.speechCooldown > 0) return;
    sci.speechCooldown = force ? 1.8 : 5.0 + Math.random() * 4.0;
    const b = sci.entity.body;
    sci.activeBubble = {
      id: `area51_sci_bubble_${++this.bubbleCounter}`,
      text,
      worldPos: new THREE.Vector3(b.position.x, b.position.y + 1.32, b.position.z),
      mood,
      ttl,
      maxTtl: ttl,
    };
  }

  private spawnDynamicLabProp(
    worldPos: THREE.Vector3,
    variant: 'crate' | 'canister' | 'monitor_box'
  ): void {
    const idx = this.labPropCounter++;
    const groundY = this.getGroundY(worldPos.x, worldPos.z);

    const root = new THREE.Group();
    let halfX = 0.42;
    let halfY = 0.42;
    let halfZ = 0.42;
    let mass = 12;
    let label = 'Research Crate';

    if (variant === 'crate') {
      const crateBody = new THREE.Mesh(
        new THREE.BoxGeometry(0.84, 0.78, 0.84),
        flatMat(0x334155, 0.55, 0.35)
      );
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(0.88, 0.16, 0.88),
        flatMat(0xfacc15, 0.5, 0.2)
      );
      const lid = new THREE.Mesh(
        new THREE.BoxGeometry(0.86, 0.1, 0.86),
        flatMat(0x1e293b, 0.5, 0.45)
      );
      lid.position.y = 0.39;
      root.add(crateBody, stripe, lid);
      mergeStaticChildren(root, { castShadow: true, receiveShadow: true });
      halfX = 0.42;
      halfY = 0.4;
      halfZ = 0.42;
      mass = 14;
      label = 'Research Crate';
    } else if (variant === 'canister') {
      const baseCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.3, 0.18, 10),
        flatMat(0x334155, 0.45, 0.65)
      );
      baseCap.position.y = -0.38;
      const topCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.3, 0.18, 10),
        flatMat(0x334155, 0.45, 0.65)
      );
      topCap.position.y = 0.38;
      const glowCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 0.62, 10),
        new THREE.MeshBasicMaterial({
          color: idx % 2 === 0 ? 0x00f5ff : 0x39ff14,
          toneMapped: false,
        })
      );
      root.add(baseCap, topCap, glowCore);
      halfX = 0.28;
      halfY = 0.47;
      halfZ = 0.28;
      mass = 10;
      label = 'Specimen Canister';
    } else {
      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(0.68, 0.56, 0.56),
        flatMat(0x475569, 0.48, 0.52)
      );
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(0.52, 0.38),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, toneMapped: false })
      );
      face.position.z = 0.29;
      root.add(chassis, face);
      halfX = 0.35;
      halfY = 0.29;
      halfZ = 0.29;
      mass = 9;
      label = 'Lab Monitor';
    }

    const yaw = (idx * 1.13) % (Math.PI * 2);
    root.position.set(worldPos.x, groundY + halfY, worldPos.z);
    root.rotation.y = yaw;
    this.scene.add(root);

    const body = new CANNON.Body({
      mass,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(halfX, halfY, halfZ)),
      position: new CANNON.Vec3(worldPos.x, groundY + halfY, worldPos.z),
      linearDamping: 0.22,
      angularDamping: 0.32,
      collisionFilterGroup: COLLISION_GROUPS.PROP,
      collisionFilterMask: DYNAMIC_COLLISION_MASK,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    this.world.addBody(body);

    const entity: GrabbableEntity = {
      id: `area51_lab_prop_${idx}`,
      kind: 'debris',
      label,
      body,
      mesh: root,
      mass,
      hopperFillValue: 10,
      cashValue: 20,
      menaceValue: 4,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0.05,
    };

    const rec: LabPropRecord = { entity, root, wasHoppered: false };
    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      body.wakeUp();
    };
    entity.onGrabEnd = () => {
      entity.isGrabbed = false;
      body.wakeUp();
    };
    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      rec.wasHoppered = true;
    };

    this.labProps.push(rec);
    this.grabbables.push(entity);
  }

  /**
   * Reusable builder deploying living high-tech lab equipment (floor cable snakes, computer banks,
   * oscilloscopes, whiteboards, overhead warning signage, animated working scientists & loose props!)
   * around every experimental station.
   */
  private buildResearchLabEquipment(
    centerPos: THREE.Vector3,
    style: LabStyle,
    baseYaw = 0
  ): void {
    const groundY = this.getGroundY(centerPos.x, centerPos.z);
    const labRoot = new THREE.Group();
    labRoot.name = `Area51ResearchLab_${style}`;
    labRoot.position.set(centerPos.x, groundY, centerPos.z);
    labRoot.rotation.y = baseYaw;

    const cosY = Math.cos(baseYaw);
    const sinY = Math.sin(baseYaw);
    const toWorld = (lx: number, lz: number): THREE.Vector3 =>
      new THREE.Vector3(
        centerPos.x + lx * cosY + lz * sinY,
        groundY,
        centerPos.z - lx * sinY + lz * cosY
      );

    if (style === 'blackhole') {
      // Computer Banks + Power Rack + Whiteboard + Warning Signage
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(-8.4, 0, -4.4), 0.55, baseYaw, style, true);
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(8.4, 0, -4.4), -0.55, baseYaw, style, false);
      this.buildWhiteboardStand(labRoot, centerPos, new THREE.Vector3(-8.6, 0, 2.8), 1.15, baseYaw, style);
      this.buildOverheadSignPost(
        labRoot,
        new THREE.Vector3(4.8, 0, 0.5),
        0,
        '⚠ SINGULARITY GENERATOR',
        'CLEAR ALL PERSONNEL BEFORE ACTIVATION!'
      );

      // Floor Cable Snakes from Reactor Core out to Computer Banks & Activation Console
      this.buildCableSnake(labRoot, new THREE.Vector3(-2.6, 0, -1.6), new THREE.Vector3(-7.6, 0, -4.0), 0xd946ef);
      this.buildCableSnake(labRoot, new THREE.Vector3(2.6, 0, -1.6), new THREE.Vector3(7.6, 0, -4.0), 0x00f5ff);
      this.buildCableSnake(labRoot, new THREE.Vector3(2.4, 0, 1.2), new THREE.Vector3(4.6, 0, 1.8), 0xd946ef);
      this.buildCableSnake(labRoot, new THREE.Vector3(-2.4, 0, 1.6), new THREE.Vector3(-4.6, 0, 2.4), 0x00f5ff);

      // 3 Busy Working Scientists right around the Black Hole Lab!
      this.spawnWorkingScientist(toWorld(-7.8, -3.1), baseYaw + Math.PI + 0.55, style, 'typing');
      this.spawnWorkingScientist(toWorld(7.8, -3.1), baseYaw + Math.PI - 0.55, style, 'typing');
      this.spawnWorkingScientist(toWorld(-7.3, 3.1), baseYaw - 1.75, style, 'whiteboard');

      // 6 Dynamic Loose Lab Props right around the Black Hole Generator for instant suction chaos!
      this.spawnDynamicLabProp(toWorld(-5.6, -5.8), 'crate');
      this.spawnDynamicLabProp(toWorld(-4.5, -6.2), 'canister');
      this.spawnDynamicLabProp(toWorld(5.6, -5.8), 'crate');
      this.spawnDynamicLabProp(toWorld(4.4, -6.2), 'canister');
      this.spawnDynamicLabProp(toWorld(-2.4, 5.4), 'monitor_box');
      this.spawnDynamicLabProp(toWorld(2.8, 5.2), 'canister');
    } else if (style === 'antigrav') {
      // Flank the Anti-Grav Pad cleanly at X = +/-9.6 so central N-S road stays wide open!
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(-9.6, 0, -2.2), Math.PI * 0.5, baseYaw, style, true);
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(9.6, 0, -2.2), -Math.PI * 0.5, baseYaw, style, false);
      this.buildWhiteboardStand(labRoot, centerPos, new THREE.Vector3(-9.6, 0, 3.4), Math.PI * 0.42, baseYaw, style);
      this.buildOverheadSignPost(
        labRoot,
        new THREE.Vector3(9.6, 0, 3.2),
        -Math.PI * 0.5,
        '⚠ ANTI-GRAV TEST BAY',
        'CAUTION: ZERO-G FIELD — SECURE BINS!'
      );

      this.buildCableSnake(labRoot, new THREE.Vector3(-6.2, 0, -2.0), new THREE.Vector3(-8.9, 0, -2.2), 0xa855f7);
      this.buildCableSnake(labRoot, new THREE.Vector3(6.2, 0, -2.0), new THREE.Vector3(8.9, 0, -2.2), 0x00f5ff);

      // 2 Busy Working Scientists monitoring the floating wheelie bin!
      this.spawnWorkingScientist(toWorld(-8.3, -2.2), baseYaw - Math.PI * 0.5, style, 'typing');
      this.spawnWorkingScientist(toWorld(8.3, -1.6), baseYaw - Math.PI * 0.5, style, 'clipboard');

      // 3 Loose Lab Props on the flanks
      this.spawnDynamicLabProp(toWorld(-8.4, 1.2), 'canister');
      this.spawnDynamicLabProp(toWorld(8.4, 1.0), 'crate');
      this.spawnDynamicLabProp(toWorld(8.2, -4.4), 'monitor_box');
    } else if (style === 'helio') {
      // Keep beam corridor, Fuel Bay (+6.2, +2.5), Fire Console (+5.0, -1.8), and Locked Safe (-6.0, -4.5) clear!
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(9.8, 0, -4.8), -0.85, baseYaw, style, true);
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(-9.8, 0, 2.6), 0.72, baseYaw, style, false);
      this.buildWhiteboardStand(labRoot, centerPos, new THREE.Vector3(9.8, 0, 4.6), -1.25, baseYaw, style);
      this.buildOverheadSignPost(
        labRoot,
        new THREE.Vector3(-9.2, 0, -1.6),
        Math.PI * 0.5,
        '⚠ HELIO-VORTEX LAB',
        'HIGH THERMAL HAZARD — GOGGLES REQUIRED!'
      );

      // Cable snakes linking Helio-Vortex turret to Fire Console, Fuel Bay & Computer Banks
      this.buildCableSnake(labRoot, new THREE.Vector3(1.5, 0, -0.8), new THREE.Vector3(4.6, 0, -1.8), 0xfacc15);
      this.buildCableSnake(labRoot, new THREE.Vector3(1.6, 0, 1.2), new THREE.Vector3(4.2, 0, 2.4), 0xf97316);
      this.buildCableSnake(labRoot, new THREE.Vector3(5.6, 0, -2.2), new THREE.Vector3(9.0, 0, -4.4), 0x00f5ff);
      this.buildCableSnake(labRoot, new THREE.Vector3(-1.8, 0, 1.0), new THREE.Vector3(-9.0, 0, 2.4), 0xf97316);

      // 2 Busy Working Scientists watching the Fuel Bay & telemetry!
      this.spawnWorkingScientist(toWorld(8.6, -3.9), baseYaw + Math.PI - 0.85, style, 'typing');
      this.spawnWorkingScientist(toWorld(8.5, 4.2), baseYaw + 1.85, style, 'whiteboard');

      // 3 Dynamic Loose Lab Props on the flanks
      this.spawnDynamicLabProp(toWorld(-8.8, 5.0), 'crate');
      this.spawnDynamicLabProp(toWorld(-8.0, 5.6), 'canister');
      this.spawnDynamicLabProp(toWorld(9.4, -0.8), 'monitor_box');
    } else {
      // Stargate Bay (Hangar 51): keep central drive-through lane |localX| < 6.0 100% OPEN!
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(-9.2, 0, 4.4), 0.72, baseYaw, style, true);
      this.buildComputerBank(labRoot, centerPos, new THREE.Vector3(9.2, 0, 4.4), -0.72, baseYaw, style, false);
      this.buildWhiteboardStand(labRoot, centerPos, new THREE.Vector3(-9.4, 0, -2.2), 1.32, baseYaw, style);

      this.buildCableSnake(labRoot, new THREE.Vector3(-4.4, 0, 0.4), new THREE.Vector3(-8.4, 0, 3.8), 0x00f5ff);
      this.buildCableSnake(labRoot, new THREE.Vector3(4.4, 0, 0.4), new THREE.Vector3(8.4, 0, 3.8), 0x34d399);

      // 2 Busy Working Scientists dialing the Stargate!
      this.spawnWorkingScientist(toWorld(-8.3, 5.4), baseYaw + Math.PI + 0.72, style, 'typing');
      this.spawnWorkingScientist(toWorld(8.2, 5.3), baseYaw + Math.PI - 0.72, style, 'clipboard');

      // 2 Dynamic Loose Lab Props
      this.spawnDynamicLabProp(toWorld(-8.6, 1.2), 'canister');
      this.spawnDynamicLabProp(toWorld(8.6, 1.2), 'crate');
    }

    this.getEarthParent().add(labRoot);
  }

  private updateLabProps(focusPos: THREE.Vector3, cullDistSq: number): void {
    for (let i = 0; i < this.labProps.length; i++) {
      const pRec = this.labProps[i];
      if (pRec.root.userData.blackHoleAbsorbed) continue;
      if (pRec.root.userData.blackHolePulled) {
        pRec.root.userData.blackHolePulled = false;
      }
      if (pRec.wasHoppered && !pRec.entity.isInHopper) {
        pRec.wasHoppered = false;
        pRec.entity.body.wakeUp();
      }
      if (!pRec.entity.isInHopper) {
        const b = pRec.entity.body;
        const dx = b.position.x - focusPos.x;
        const dy = b.position.y - focusPos.y;
        const dz = b.position.z - focusPos.z;
        const visible = pRec.entity.isGrabbed || dx * dx + dy * dy + dz * dz <= cullDistSq;
        pRec.root.visible = visible;
        if (visible) {
          pRec.root.position.set(b.position.x, b.position.y, b.position.z);
          pRec.root.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
        }
      }
    }
  }

  private updateWorkingScientists(
    dt: number,
    truckBody: CANNON.Body,
    focusPos: THREE.Vector3,
    onFootPos: THREE.Vector3 | null,
    cullDistSq: number
  ): void {
    const truckX = truckBody.position.x;
    const truckZ = truckBody.position.z;
    const truckSpeed = truckBody.velocity.length();

    for (let i = 0; i < this.workingScientists.length; i++) {
      const sci = this.workingScientists[i];
      const { body } = sci.entity;
      const { rig } = sci;

      if (rig.root.userData.blackHoleAbsorbed) {
        sci.activeBubble = null;
        continue;
      }

      if (rig.root.userData.blackHolePulled) {
        rig.root.userData.blackHolePulled = false;
        rig.root.visible = true;
        sci.animTime += dt;
        const flail = Math.sin(sci.animTime * 24);
        rig.leftArmPivot.rotation.set(-2.6 + flail * 0.6, 0, -0.5);
        rig.rightArmPivot.rotation.set(-2.6 - flail * 0.6, 0, 0.5);
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
        if (sci.speechCooldown <= 0) {
          this.scientistSpeak(sci, pickRandom(SCIENTIST_BH_QUOTES), 'panic', 2.4, true);
        }
        if (sci.activeBubble) {
          sci.activeBubble.ttl -= dt;
          sci.activeBubble.worldPos.set(body.position.x, body.position.y + 1.32, body.position.z);
          if (sci.activeBubble.ttl <= 0) sci.activeBubble = null;
        }
        continue;
      }

      sci.animTime += dt;
      if (sci.hitCooldown > 0) sci.hitCooldown = Math.max(0, sci.hitCooldown - dt);
      if (sci.speechCooldown > 0) sci.speechCooldown = Math.max(0, sci.speechCooldown - dt);

      // Burning on-fire state
      if (sci.burnTimer > 0) {
        sci.burnTimer = Math.max(0, sci.burnTimer - dt);
        rig.burnGroup.visible = sci.burnTimer > 0;
        if (sci.burnTimer > 0) {
          const fl = 0.85 + Math.sin(this.elapsed * 26 + i * 2.1) * 0.28;
          rig.burnGroup.scale.set(0.9, fl, 0.9);
          rig.burnGroup.rotation.y += dt * 7.5;
          sci.burnEmberAccum += dt * 6;
          if (sci.burnEmberAccum >= 1) {
            sci.burnEmberAccum -= 1;
            this.spawnParticle(
              body.position.x + (Math.random() - 0.5) * 0.3,
              body.position.y + 0.4,
              body.position.z + (Math.random() - 0.5) * 0.3,
              (Math.random() - 0.5) * 1.4,
              2.3 + Math.random() * 1.8,
              (Math.random() - 0.5) * 1.4,
              Math.random() < 0.65 ? COLOR_ORANGE_FIRE : COLOR_SPARK_YELLOW,
              0.68,
              0.42,
              -1.8
            );
          }
          if (!sci.knockedOut && sci.state !== 'hoppered') {
            sci.burnDamageAccum += dt * 7.5;
            if (sci.burnDamageAccum >= 1) {
              const dmg = Math.floor(sci.burnDamageAccum);
              sci.burnDamageAccum -= dmg;
              sci.hp = Math.max(0, sci.hp - dmg);
              if (sci.hp <= 0) {
                sci.knockedOut = true;
                sci.state = 'ko';
                rig.koHaloGroup.visible = true;
                body.angularFactor.set(1, 1, 1);
                this.scientistSpeak(sci, 'NEED... FIRE EXTINGUISHER...', 'panic', 3.6, true);
              }
            }
          }
        }
      } else if (rig.burnGroup.visible) {
        rig.burnGroup.visible = false;
      }

      if (sci.wasHoppered && !sci.entity.isInHopper) {
        sci.wasHoppered = false;
        sci.state = sci.knockedOut ? 'ko' : 'tumbled';
        sci.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
      }

      const dxFocus = body.position.x - focusPos.x;
      const dyFocus = body.position.y - focusPos.y;
      const dzFocus = body.position.z - focusPos.z;
      const withinCull =
        sci.state === 'grabbed' ||
        sci.state === 'hoppered' ||
        sci.entity.isGrabbed ||
        sci.entity.isInHopper ||
        dxFocus * dxFocus + dyFocus * dyFocus + dzFocus * dzFocus <= cullDistSq;

      if (sci.state !== 'hoppered' && !sci.entity.isInHopper) {
        rig.root.visible = withinCull;
      }

      if (sci.state === 'working') {
        const dxTruck = body.position.x - truckX;
        const dzTruck = body.position.z - truckZ;
        const distTruck = Math.hypot(dxTruck, dzTruck);
        if (distTruck < 6.5 && truckSpeed > 6.5) {
          sci.state = 'panicking';
          sci.panicTimer = 2.6;
          const d = Math.max(0.01, distTruck);
          sci.panicAwayX = dxTruck / d;
          sci.panicAwayZ = dzTruck / d;
          this.scientistSpeak(sci, pickRandom(SCIENTIST_PANIC_QUOTES), 'panic', 2.6, false);
        } else {
          // Stay near station, subtly return if nudged slightly
          const toHomeX = sci.homePos.x - body.position.x;
          const toHomeZ = sci.homePos.z - body.position.z;
          const distHome = Math.hypot(toHomeX, toHomeZ);
          if (distHome > 0.85) {
            const walkSpd = 2.2;
            body.wakeUp();
            body.angularFactor.set(0, 1, 0);
            body.angularVelocity.set(0, 0, 0);
            body.velocity.x += ((toHomeX / distHome) * walkSpd - body.velocity.x) * Math.min(1, dt * 6);
            body.velocity.z += ((toHomeZ / distHome) * walkSpd - body.velocity.z) * Math.min(1, dt * 6);
            const desiredYaw = Math.atan2(toHomeX, toHomeZ);
            sci.yaw += shortestAngleDiff(sci.yaw, desiredYaw) * Math.min(1, dt * 7);
            body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), sci.yaw);
            if (withinCull) {
              const stride = Math.sin(sci.animTime * 8.0);
              rig.leftLegPivot.rotation.x = -stride * 0.48;
              rig.rightLegPivot.rotation.x = stride * 0.48;
            }
          } else {
            body.velocity.x *= 0.72;
            body.velocity.z *= 0.72;
            sci.yaw += shortestAngleDiff(sci.yaw, sci.homeYaw) * Math.min(1, dt * 5);
            body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), sci.yaw);

            if (withinCull) {
              rig.leftLegPivot.rotation.x = 0;
              rig.rightLegPivot.rotation.x = 0;
              const t = sci.animTime;
              if (sci.role === 'typing') {
                // Rapid keyboard typing + checking telemetry screens!
                rig.bodyPivot.rotation.set(0.08, 0, 0);
                rig.headGroup.rotation.set(-0.06 + Math.sin(t * 2.1) * 0.08, Math.sin(t * 1.4) * 0.25, 0);
                rig.leftArmPivot.rotation.set(-1.15 + Math.sin(t * 16.0) * 0.16, 0, 0.08);
                rig.rightArmPivot.rotation.set(-1.15 + Math.cos(t * 18.0) * 0.16, 0, -0.08);
              } else if (sci.role === 'whiteboard') {
                // Gesturing & pointing excitedly at whiteboard diagrams!
                rig.bodyPivot.rotation.set(0.04, 0, 0);
                rig.headGroup.rotation.set(-0.1, Math.sin(t * 1.7) * 0.22, 0);
                rig.leftArmPivot.rotation.set(-0.85, 0, 0.15);
                rig.rightArmPivot.rotation.set(-1.85 + Math.sin(t * 5.2) * 0.35, 0, Math.cos(t * 3.4) * 0.24);
              } else {
                // Scribbling notes on clipboard while nodding thoughtfully!
                rig.bodyPivot.rotation.set(0.05, 0, 0);
                rig.headGroup.rotation.set(0.12 + Math.sin(t * 2.6) * 0.09, Math.sin(t * 1.1) * 0.16, 0);
                rig.leftArmPivot.rotation.set(-0.95, 0.2, 0.12);
                rig.rightArmPivot.rotation.set(-1.05 + Math.sin(t * 11.0) * 0.14, -0.25, -0.1);
              }
            }
          }

          // Lab chatter speech bubbles when player is nearby!
          const px = onFootPos ? onFootPos.x : truckX;
          const pz = onFootPos ? onFootPos.z : truckZ;
          const distP = Math.hypot(px - body.position.x, pz - body.position.z);
          if (distP < 16.5 && sci.speechCooldown <= 0) {
            this.scientistSpeak(sci, pickRandom(SCIENTIST_LAB_QUOTES[sci.labStyle]), 'cheer', 3.4, false);
          }
        }
      } else if (sci.state === 'panicking') {
        sci.panicTimer -= dt;
        const fleeSpeed = sci.burnTimer > 0 ? 5.6 : 4.2;
        const vx = sci.panicAwayX * fleeSpeed;
        const vz = sci.panicAwayZ * fleeSpeed;
        body.wakeUp();
        body.angularFactor.set(0, 1, 0);
        body.angularVelocity.set(0, 0, 0);
        body.velocity.x += (vx - body.velocity.x) * Math.min(1, dt * 7);
        body.velocity.z += (vz - body.velocity.z) * Math.min(1, dt * 7);
        const desiredYaw = Math.atan2(vx, vz);
        sci.yaw += shortestAngleDiff(sci.yaw, desiredYaw) * Math.min(1, dt * 10);
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), sci.yaw);
        if (withinCull) {
          const t = sci.animTime * 15;
          rig.bodyPivot.rotation.set(0.12, 0, Math.sin(t * 0.5) * 0.12);
          rig.leftArmPivot.rotation.set(-2.2 + Math.sin(t) * 0.5, 0, -0.35);
          rig.rightArmPivot.rotation.set(-2.2 - Math.sin(t) * 0.5, 0, 0.35);
          rig.leftLegPivot.rotation.x = Math.sin(t) * 0.68;
          rig.rightLegPivot.rotation.x = -Math.sin(t) * 0.68;
        }
        if (sci.panicTimer <= 0 && sci.burnTimer <= 0) {
          sci.state = 'working';
        }
      } else if (sci.state === 'grabbed') {
        const t = sci.animTime * 18;
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.leftArmPivot.rotation.set(-2.3 + Math.sin(t) * 0.7, 0, -0.45);
        rig.rightArmPivot.rotation.set(-2.3 + Math.cos(t * 1.1) * 0.7, 0, 0.45);
        rig.leftLegPivot.rotation.x = Math.sin(t) * 0.6;
        rig.rightLegPivot.rotation.x = -Math.sin(t) * 0.6;
      } else if (sci.state === 'tumbled') {
        sci.tumbleTimer += dt;
        const groundY = this.getGroundY(body.position.x, body.position.z);
        if (
          sci.tumbleTimer > 3.2 &&
          body.velocity.lengthSquared() < 1.2 &&
          body.position.y < groundY + 1.8
        ) {
          sci.state = 'working';
          body.angularFactor.set(0, 1, 0);
          body.angularVelocity.set(0, 0, 0);
          body.velocity.set(0, 0.6, 0);
          body.position.y = Math.max(body.position.y, groundY + 0.85);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), sci.yaw);
        }
      } else if (sci.state === 'ko') {
        if (withinCull) {
          rig.bodyPivot.rotation.set(0, 0, 0);
          rig.leftArmPivot.rotation.set(0.2, 0, -0.6);
          rig.rightArmPivot.rotation.set(0.2, 0, 0.6);
          rig.koHaloGroup.rotation.y += dt * 3.8;
        }
      } else if (sci.state === 'hoppered') {
        const t = sci.animTime * 13;
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.leftArmPivot.rotation.set(-2.35 + Math.sin(t) * 0.45, 0, -0.35);
        rig.rightArmPivot.rotation.set(-2.35 + Math.cos(t) * 0.45, 0, 0.35);
      }

      if (sci.state !== 'hoppered' && !sci.entity.isInHopper && withinCull) {
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
      }

      if (sci.activeBubble) {
        sci.activeBubble.ttl -= dt;
        if (sci.activeBubble.ttl <= 0) {
          sci.activeBubble = null;
        } else if (sci.state === 'hoppered') {
          rig.root.getWorldPosition(this.tmpVecB);
          sci.activeBubble.worldPos.set(this.tmpVecB.x, this.tmpVecB.y + 1.32, this.tmpVecB.z);
        } else {
          sci.activeBubble.worldPos.set(body.position.x, body.position.y + 1.32, body.position.z);
        }
      }
    }
  }

  // ============================================================================
  // I. Planet Xenon-9 Hidden UFO Tractor-Beam Blueprints Pedestal
  // ============================================================================

  private buildUfoBlueprintsPedestal(pos: THREE.Vector3): void {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'Xenon9UfoBlueprintsPedestal';
    root.position.set(pos.x, groundY, pos.z);

    // Alien crystalline obsidian hexagonal pedestal
    const pedStatic = new THREE.Group();
    const alienStone = flatMat(0x132233, 0.35, 0.65);
    const alienTrim = flatMat(0x065f46, 0.3, 0.55, 0x10b981, 0.45);
    const baseHex = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.45, 0.42, 6), alienStone);
    baseHex.position.y = 0.21;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.92, 0.95, 6), alienStone);
    pillar.position.y = 0.86;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.72, 0.16, 6), alienTrim);
    crown.position.y = 1.4;
    pedStatic.add(baseHex, pillar, crown);
    mergeStaticChildren(pedStatic, { castShadow: true, receiveShadow: true });
    root.add(pedStatic);

    // Glowing cyan-emerald floor beacon rings
    const floorRing = new THREE.Mesh(
      new THREE.RingGeometry(1.5, 1.95, 24),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    floorRing.rotation.x = -Math.PI * 0.5;
    floorRing.position.y = 0.06;
    root.add(floorRing);

    // Translucent upward emerald-cyan hologram emitter cone
    const beamCone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.35, 1.55, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x00f5ff,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    beamCone.position.y = 2.22;
    root.add(beamCone);

    // Floating Rotating Cyan-Emerald Alien UFO Schematic Hologram!
    const hologramGroup = new THREE.Group();
    hologramGroup.position.set(0, 2.35, 0);

    const holoCyanMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.9,
      toneMapped: false,
    });
    const holoEmeraldMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.85,
      toneMapped: false,
    });

    const saucerDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.68, 0.16, 14), holoCyanMat);
    const saucerUnder = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.28, 0.12, 14), holoEmeraldMat);
    saucerUnder.position.y = -0.14;
    const saucerDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      holoEmeraldMat
    );
    saucerDome.position.y = 0.08;
    const tractorPreview = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.42, 0.58, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    tractorPreview.position.y = -0.45;
    const orbitRing = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.04, 6, 20), holoEmeraldMat);
    orbitRing.rotation.x = Math.PI * 0.38;

    hologramGroup.add(saucerDisc, saucerUnder, saucerDome, tractorPreview, orbitRing);
    root.add(hologramGroup);

    this.getAlienParent().add(root);

    // Solid static collider on the pedestal base
    this.addLabStaticCollider(pos.x, pos.z, 0.95, 0.85, 0.95, 0);

    this.ufoBlueprintsPedestal = {
      pos: pos.clone(),
      groundY,
      hologramGroup,
      beamCone,
      stolenLocal: false,
    };
  }

  private updateUfoBlueprintsPedestal(dt: number): void {
    const ped = this.ufoBlueprintsPedestal;
    if (!ped || !ped.hologramGroup.visible) return;

    ped.hologramGroup.position.y = 2.35 + Math.sin(this.elapsed * 3.1) * 0.14;
    ped.hologramGroup.rotation.y += dt * 1.4;
    ped.beamCone.rotation.y -= dt * 0.8;
  }

  // ============================================================================
  // J. Outdoor Cthulhu Stasis Tank Hangar (Hangar 09 — hangar_09_cthulhu)
  // ============================================================================

  private createOutdoorCthulhuRig(): OutdoorCthulhuRig {
    const root = new THREE.Group();
    root.name = 'OutdoorCthulhuRig';
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const skinGreenMat = flatMat(0x1b634b, 0.66, 0.08, 0x0b3324, 0.22);
    const bellyPurpleMat = flatMat(0x3b1f54, 0.72, 0.06, 0x1e0e30, 0.18);
    const tentacleTipMat = flatMat(0x2d8a68, 0.58, 0.05, 0x14532d, 0.26);
    const wingMembraneMat = flatMat(0x2b1942, 0.76, 0.05, 0x1b0f2c, 0.15);
    const wingBoneMat = flatMat(0x174a38, 0.7, 0.08);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfde047, toneMapped: false });
    const clawMat = flatMat(0xd4d4c8, 0.48, 0.14);

    // Muscular hunched deep sea-green & dark-purple torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.38, 1.04, 9), skinGreenMat);
    torso.position.set(0, 1.2, 0);
    torso.castShadow = true;
    bodyPivot.add(torso);

    const chestPlate = new THREE.Mesh(new THREE.SphereGeometry(0.44, 9, 8), bellyPurpleMat);
    chestPlate.scale.set(0.96, 1.08, 0.78);
    chestPlate.position.set(0, 1.14, 0.18);
    bodyPivot.add(chestPlate);

    const shoulders = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.32, 0.54), skinGreenMat);
    shoulders.position.set(0, 1.62, -0.02);
    shoulders.castShadow = true;
    bodyPivot.add(shoulders);

    // Sturdy muscular legs
    const makeLeg = (sx: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.27, 0.74, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.46, 7), skinGreenMat);
      thigh.position.set(0, -0.2, 0.04);
      thigh.rotation.x = -0.18;
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.42, 7), bellyPurpleMat);
      shin.position.set(0, -0.54, -0.02);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.11, 0.38), skinGreenMat);
      foot.position.set(0, -0.7, 0.08);
      pivot.add(thigh, shin, foot);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);

    // Muscular clawed arms
    const makeArm = (sx: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.64, 1.58, 0.03);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.12, 0.54, 7), skinGreenMat);
      upper.position.set(0, -0.25, 0.04);
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.52, 7), bellyPurpleMat);
      forearm.position.set(0, -0.64, 0.18);
      forearm.rotation.x = -0.45;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.125, 7, 7), skinGreenMat);
      hand.position.set(0, -0.86, 0.32);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.19, 5), clawMat);
        claw.position.set(c * 0.06, -0.98, 0.4);
        claw.rotation.x = Math.PI * 0.72;
        pivot.add(claw);
      }
      pivot.add(upper, forearm, hand);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftArmPivot = makeArm(-1);
    const rightArmPivot = makeArm(1);

    // Large articulated bat-like wings on back (fold neatly in tank, spread & flap fiercely when escaping!)
    const makeWing = (sx: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.32, 1.62, -0.28);
      const spar = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.055, 1.25, 6), wingBoneMat);
      spar.position.set(sx * 0.44, 0.32, -0.14);
      spar.rotation.z = -sx * 0.88;
      spar.rotation.x = -0.22;
      const memUpper = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.64, 0.05), wingMembraneMat);
      memUpper.position.set(sx * 0.58, 0.22, -0.2);
      memUpper.rotation.z = -sx * 0.28;
      memUpper.rotation.y = sx * 0.25;
      const memTip = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.86, 4), wingMembraneMat);
      memTip.position.set(sx * 1.06, -0.04, -0.28);
      memTip.rotation.z = -sx * 1.15;
      pivot.add(spar, memUpper, memTip);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftWingPivot = makeWing(-1);
    const rightWingPivot = makeWing(1);

    // Bulbous octopus head + crown ridge + 4 glowing yellow eyes
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.98, 0.08);
    bodyPivot.add(headGroup);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), skinGreenMat);
    skull.scale.set(1.05, 1.25, 1.1);
    skull.position.set(0, 0.18, -0.02);
    headGroup.add(skull);

    const crownRidge = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), bellyPurpleMat);
    crownRidge.scale.set(1.15, 0.78, 1.36);
    crownRidge.position.set(0, 0.54, -0.1);
    headGroup.add(crownRidge);

    const eyeMeshes: THREE.Mesh[] = [];
    const eyeSpecs: readonly [number, number, number, number][] = [
      [-0.19, 0.16, 0.45, 0.098],
      [0.19, 0.16, 0.45, 0.098],
      [-0.14, 0.35, 0.42, 0.07],
      [0.14, 0.35, 0.42, 0.07],
    ];
    for (const [ex, ey, ez, er] of eyeSpecs) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(er, 8, 8), eyeMat);
      eye.scale.set(1.08, 0.74, 0.62);
      eye.position.set(ex, ey, ez);
      headGroup.add(eye);
      eyeMeshes.push(eye);
    }

    // 6 Articulated 3-segment writhing tentacles (4 facial beard tentacles + 2 sweeping body tentacles)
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

    // 4 Facial writhing tentacles
    addTentacle(headGroup, -0.24, -0.1, 0.38, -0.22, -0.36, 0.35, 0.075, 0.0, false);
    addTentacle(headGroup, -0.09, -0.15, 0.44, -0.32, -0.1, 0.4, 0.08, 1.3, false);
    addTentacle(headGroup, 0.09, -0.15, 0.44, -0.32, 0.1, 0.4, 0.08, 2.5, false);
    addTentacle(headGroup, 0.24, -0.1, 0.38, -0.22, 0.36, 0.35, 0.075, 3.8, false);

    // 2 Large sweeping body tentacles
    addTentacle(bodyPivot, -0.44, 1.08, 0.08, -0.55, -0.95, 0.52, 0.095, 0.7, true);
    addTentacle(bodyPivot, 0.44, 1.08, 0.08, -0.55, 0.95, 0.52, 0.095, 2.1, true);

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

  private createPreviewWheelieBinMesh(): THREE.Group {
    const bin = new THREE.Group();
    const binGreenMat = flatMat(0x16a34a, 0.62, 0.08);
    const binLidMat = flatMat(0x15803d, 0.56, 0.1);
    const darkMat = flatMat(0x18181b, 0.75, 0.15);
    const badgeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.88, 0.68), binGreenMat);
    body.position.y = 0.5;
    body.castShadow = true;
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.11, 0.74), binLidMat);
    lid.position.set(0, 0.97, 0);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.07), darkMat);
    handle.position.set(0, 0.94, -0.4);
    const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.28), badgeMat);
    badge.position.set(0, 0.56, 0.345);
    for (const side of [-1, 1] as const) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 10), darkMat);
      wheel.rotation.z = Math.PI * 0.5;
      wheel.position.set(side * 0.34, 0.11, -0.24);
      bin.add(wheel);
    }
    bin.add(body, lid, handle, badge);
    return bin;
  }

  private buildCthulhuHangar(hangar: Area51HangarInfo): void {
    const cx = hangar.centerX;
    const cz = hangar.centerZ;
    const groundY = this.getGroundY(cx, cz);

    const root = new THREE.Group();
    root.name = 'Area51CthulhuHangar09';
    root.position.set(cx, groundY, cz);

    const steelDark = flatMat(0x1f2937, 0.48, 0.62);
    const steelMid = flatMat(0x475569, 0.42, 0.58);
    const hazardYellow = flatMat(0xfacc15, 0.48, 0.22);
    const emeraldGlowMat = new THREE.MeshBasicMaterial({ color: 0x10b981, toneMapped: false });

    // 1. Giant Glowing Emerald Stasis Tank (radius = 2.0m, height = 3.5m)
    const tankRoot = new THREE.Group();
    tankRoot.position.set(0, 0, 0);

    const tankStatic = new THREE.Group();
    // Heavy octagonal pedestal base (low step-able height = 0.38m so player can grab the bin cleanly after shatter)
    const octBase = new THREE.Mesh(new THREE.CylinderGeometry(2.26, 2.52, 0.38, 8), steelDark);
    octBase.position.y = 0.19;
    const octRim = new THREE.Mesh(new THREE.CylinderGeometry(2.12, 2.24, 0.12, 8), steelMid);
    octRim.position.y = 0.42;
    // Heavy octagonal upper containment crown at y = 3.96m (0.38 + 3.5 = 3.88m)
    const octCrown = new THREE.Mesh(new THREE.CylinderGeometry(2.34, 2.2, 0.42, 8), steelDark);
    octCrown.position.y = 4.08;
    const crownCapRing = new THREE.Mesh(new THREE.TorusGeometry(2.18, 0.12, 6, 8), hazardYellow);
    crownCapRing.rotation.x = Math.PI * 0.5;
    crownCapRing.position.y = 3.88;
    // 4 external steel support ribs around the cylinder (open front/back for clear visibility!)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.65, 0.22), steelMid);
      strut.position.set(Math.cos(a) * 2.15, 2.16, Math.sin(a) * 2.15);
      strut.rotation.y = -a;
      tankStatic.add(strut);
    }
    tankStatic.add(octBase, octRim, octCrown, crownCapRing);
    mergeStaticChildren(tankStatic, { castShadow: true, receiveShadow: true });
    tankRoot.add(tankStatic);

    // Bold Yellow Hazard Ring encircling the octagonal base
    const baseHazardRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.44, 0.11, 6, 16),
      hazardYellow
    );
    baseHazardRing.rotation.x = Math.PI * 0.5;
    baseHazardRing.position.y = 0.12;
    tankRoot.add(baseHazardRing);

    const floorEmeraldRing = new THREE.Mesh(
      new THREE.RingGeometry(2.58, 2.92, 24),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    floorEmeraldRing.rotation.x = -Math.PI * 0.5;
    floorEmeraldRing.position.y = 0.05;
    tankRoot.add(floorEmeraldRing);

    // Glowing emerald underside glow disc inside tank floor
    const tankFloorGlow = new THREE.Mesh(
      new THREE.CircleGeometry(1.94, 20),
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    tankFloorGlow.rotation.x = -Math.PI * 0.5;
    tankFloorGlow.position.y = 0.49;
    tankRoot.add(tankFloorGlow);

    // Translucent emerald stasis fluid fill inside tank (radius = 1.92, height = 3.4)
    const fluidCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(1.92, 1.92, 3.4, 20, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    fluidCylinder.position.y = 2.18;
    tankRoot.add(fluidCylinder);

    // Outer translucent emerald glass cylinder (radius = 2.0m, height = 3.5m)
    const glassCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(2.0, 2.0, 3.5, 24, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x6ee7b7,
        emissive: 0x059669,
        emissiveIntensity: 0.52,
        transparent: true,
        opacity: 0.34,
        roughness: 0.08,
        metalness: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    glassCylinder.position.y = 2.18;
    tankRoot.add(glassCylinder);

    // Tank Crown Sign: "SPECIMEN CTHULHU • DO NOT TAP GLASS"
    const tankSignTex = this.createWarningSignTexture(
      '🐙 SPECIMEN CTHULHU STASIS TANK',
      'WARNING: DO NOT TAP GLASS — CONTAINS WHEELIE BIN!',
      '#064e3b',
      '#6ee7b7'
    );
    const tankSign = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 0.72),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: tankSignTex,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    tankSign.position.set(0, 4.12, 2.26);
    tankRoot.add(tankSign);

    // 16 Rising glowing emerald stasis bubbles inside the tank
    const bubbles: CthulhuBubbleOrb[] = [];
    const bubbleGeo = new THREE.SphereGeometry(0.08, 6, 6);
    const bubbleMat = new THREE.MeshBasicMaterial({
      color: 0xa7f3d0,
      transparent: true,
      opacity: 0.76,
      toneMapped: false,
    });
    for (let b = 0; b < 16; b++) {
      const mesh = new THREE.Mesh(bubbleGeo, bubbleMat);
      const scale = 0.65 + (b % 4) * 0.32;
      mesh.scale.setScalar(scale);
      const angle = (b / 16) * Math.PI * 2 + b * 0.4;
      const radius = 0.45 + (b % 5) * 0.28;
      const y = 0.65 + (b / 16) * 3.1;
      mesh.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      tankRoot.add(mesh);
      bubbles.push({
        mesh,
        angle,
        radius,
        y,
        speed: 0.65 + (b % 4) * 0.24,
        phase: b * 1.1,
      });
    }

    // Shattered tank glass rim & glowing emerald fluid spill puddle (hidden until glass shatters!)
    const shatteredTankGroup = new THREE.Group();
    shatteredTankGroup.visible = false;
    const spillPuddle = new THREE.Mesh(
      new THREE.CircleGeometry(3.6, 20),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    spillPuddle.rotation.x = -Math.PI * 0.5;
    spillPuddle.position.y = 0.04;
    shatteredTankGroup.add(spillPuddle);
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0xa7f3d0,
      emissive: 0x10b981,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.72,
      roughness: 0.1,
    });
    for (let s = 0; s < 14; s++) {
      const a = (s / 14) * Math.PI * 2;
      const shard = new THREE.Mesh(
        new THREE.ConeGeometry(0.18 + (s % 3) * 0.06, 0.36 + (s % 4) * 0.16, 4),
        shardMat
      );
      shard.position.set(Math.cos(a) * 1.98, 0.54, Math.sin(a) * 1.98);
      shard.rotation.z = (s % 2 === 0 ? 1 : -1) * 0.22;
      shatteredTankGroup.add(shard);
    }
    tankRoot.add(shatteredTankGroup);

    // Visual Preview Wheelie Bin standing right inside the tank until glass shatters!
    const previewBinGroup = this.createPreviewWheelieBinMesh();
    previewBinGroup.position.set(0.6, 0.46, 0.4);
    previewBinGroup.rotation.y = -0.45;
    tankRoot.add(previewBinGroup);

    root.add(tankRoot);

    // Solid glass cylinder collider while intact (removed cleanly when glass shatters!)
    const tankGlassBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Cylinder(2.18, 2.18, 4.2, 10),
      position: new CANNON.Vec3(cx, groundY + 2.1, cz),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(tankGlassBody);

    // 2. Tentacled Cthulhu Creature inside the tank!
    const cthulhuRig = this.createOutdoorCthulhuRig();
    const cthulhuPos = new THREE.Vector3(cx - 0.38, groundY + 0.72, cz - 0.14);
    cthulhuRig.root.position.copy(cthulhuPos);
    cthulhuRig.root.rotation.y = 0.16;
    this.getEarthParent().add(cthulhuRig.root);

    // 3. Breakable Center Roof Panel (10m x 0.45m x 10m corrugated steel slab at y = 8.8m!)
    const intactRoofPanel = new THREE.Group();
    intactRoofPanel.position.set(0, 8.8, 0);
    const roofSlab = new THREE.Mesh(
      new THREE.BoxGeometry(10.0, 0.45, 10.0),
      flatMat(0x4b5563, 0.68, 0.45)
    );
    roofSlab.castShadow = true;
    roofSlab.receiveShadow = true;
    intactRoofPanel.add(roofSlab);
    // Corrugated steel roof ribs on top & underside so it looks unmistakably like a steel roof panel
    const ribMat = flatMat(0x334155, 0.58, 0.55);
    for (let r = -4.2; r <= 4.2; r += 1.4) {
      const ribTop = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.14, 0.24), ribMat);
      ribTop.position.set(0, 0.26, r);
      const ribBot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 9.8), ribMat);
      ribBot.position.set(r, -0.26, 0);
      intactRoofPanel.add(ribTop, ribBot);
    }
    // Yellow caution hatch border on underside directly over the Cthulhu tank
    const hatchRim = new THREE.Mesh(
      new THREE.RingGeometry(4.3, 4.85, 4),
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    hatchRim.rotation.x = Math.PI * 0.5;
    hatchRim.rotation.z = Math.PI * 0.25;
    hatchRim.position.y = -0.25;
    intactRoofPanel.add(hatchRim);
    root.add(intactRoofPanel);

    // Jagged Bent-Steel Hole Edges framing the 10m x 10m opening (hidden until Cthulhu smashes through!)
    const roofHoleEdgesGroup = new THREE.Group();
    roofHoleEdgesGroup.position.set(0, 8.8, 0);
    roofHoleEdgesGroup.visible = false;
    const bentSteelMat = flatMat(0x374151, 0.55, 0.65);
    const scorchEdgeMat = flatMat(0x1f2937, 0.72, 0.45);
    for (let side = 0; side < 4; side++) {
      const sideAngle = side * Math.PI * 0.5;
      for (let k = -2; k <= 2; k++) {
        const w = 1.65 + (Math.abs(k) % 2) * 0.45;
        const shard = new THREE.Mesh(
          new THREE.BoxGeometry(w, 0.26, 1.35 + (Math.abs(k) % 3) * 0.35),
          (k + side) % 2 === 0 ? bentSteelMat : scorchEdgeMat
        );
        const along = k * 1.9;
        const edgeDist = 4.65;
        const lx = side % 2 === 0 ? along : (side === 1 ? edgeDist : -edgeDist);
        const lz = side % 2 === 0 ? (side === 0 ? edgeDist : -edgeDist) : along;
        shard.position.set(lx, 0.42 + (Math.abs(k) % 2) * 0.28, lz);
        shard.rotation.y = sideAngle + ((k * 0.17) % 0.4);
        // Bend torn steel upward as if blasted from below by Cthulhu!
        shard.rotation.x = side === 0 ? -0.68 : side === 2 ? 0.68 : 0.15 * k;
        shard.rotation.z = side === 1 ? 0.68 : side === 3 ? -0.68 : 0.15 * k;
        roofHoleEdgesGroup.add(shard);
      }
    }
    root.add(roofHoleEdgesGroup);

    // Pre-allocate 16 flying tumbling steel roof debris chunks (launched when Cthulhu hits y >= 8.2m!)
    const roofDebris: RoofDebrisChunk[] = [];
    const debrisGeoA = new THREE.BoxGeometry(1.65, 0.24, 1.25);
    const debrisGeoB = new THREE.BoxGeometry(1.15, 0.2, 1.75);
    for (let d = 0; d < 16; d++) {
      const mesh = new THREE.Mesh(
        d % 2 === 0 ? debrisGeoA : debrisGeoB,
        d % 3 === 0 ? hazardYellow : d % 2 === 0 ? bentSteelMat : steelMid
      );
      mesh.castShadow = true;
      mesh.visible = false;
      this.getEarthParent().add(mesh);
      roofDebris.push({
        mesh,
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        settled: false,
      });
    }

    // 4. Working Big Red Button Console at (cx - 5.2, 0, cz + 3.2)
    const btnLocalX = -5.2;
    const btnLocalZ = 3.2;
    const buttonPos = new THREE.Vector3(cx + btnLocalX, groundY, cz + btnLocalZ);
    const btnStatic = new THREE.Group();
    const btnPedestal = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.18, 0.96), steelDark);
    btnPedestal.position.set(btnLocalX, 0.59, btnLocalZ);
    const btnCollar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.16, 1.04), hazardYellow);
    btnCollar.position.set(btnLocalX, 1.22, btnLocalZ);
    btnCollar.rotation.x = 0.22;
    btnStatic.add(btnPedestal, btnCollar);
    mergeStaticChildren(btnStatic, { castShadow: true, receiveShadow: true });
    root.add(btnStatic);

    const buttonDomeMat = new THREE.MeshBasicMaterial({ color: 0xff1e2d, toneMapped: false });
    const buttonDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
      buttonDomeMat
    );
    buttonDome.position.set(btnLocalX, 1.28, btnLocalZ + 0.04);
    buttonDome.rotation.x = 0.22;
    root.add(buttonDome);

    const btnSignTex = this.createWarningSignTexture(
      '🔴 BIG RED BUTTON',
      'EMERGENCY KLAXON — DO NOT PRESS!',
      '#dc2626',
      '#fef08a'
    );
    const btnSign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.44),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: btnSignTex,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    btnSign.position.set(btnLocalX, 0.72, btnLocalZ + 0.5);
    root.add(btnSign);

    this.addLabStaticCollider(buttonPos.x, buttonPos.z, 0.7, 0.8, 0.6, 0);

    // 5. Four Hangar Crimson Klaxon Strobe Beacons (flash & spin when Big Red Button pressed or Cthulhu escapes!)
    const klaxonPivots: THREE.Group[] = [];
    const klaxonLightMats: THREE.MeshBasicMaterial[] = [];
    const klaxonCones: THREE.Mesh[] = [];
    const klaxonOffsets: readonly [number, number][] = [
      [-8.6, 5.2],
      [8.6, 5.2],
      [-8.6, -5.2],
      [8.6, -5.2],
    ];
    for (const [kx, kz] of klaxonOffsets) {
      const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.34, 8), steelDark);
      mount.position.set(kx, 5.8, kz);
      root.add(mount);

      const pivot = new THREE.Group();
      pivot.position.set(kx, 5.55, kz);
      const klaxonMat = new THREE.MeshBasicMaterial({ color: 0x551118, toneMapped: false });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), klaxonMat);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(1.65, 5.2, 10, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xff1e2d,
          transparent: true,
          opacity: 0.28,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        })
      );
      cone.rotation.z = Math.PI * 0.5;
      cone.position.x = 2.6;
      cone.visible = false;
      pivot.add(dome, cone);
      root.add(pivot);

      klaxonPivots.push(pivot);
      klaxonLightMats.push(klaxonMat);
      klaxonCones.push(cone);
    }

    // 6. Lab Telemetry Consoles, Whiteboard & Emerald Cable Snakes around the Stasis Tank!
    const centerWorld = new THREE.Vector3(cx, groundY, cz);
    this.buildComputerBank(root, centerWorld, new THREE.Vector3(7.4, 0, -2.6), -0.95, 0, 'cthulhu', true);
    this.buildComputerBank(root, centerWorld, new THREE.Vector3(-7.6, 0, -2.8), 0.95, 0, 'cthulhu', false);
    this.buildWhiteboardStand(root, centerWorld, new THREE.Vector3(7.4, 0, 3.6), -1.15, 0, 'cthulhu');
    this.buildCableSnake(root, new THREE.Vector3(-2.3, 0, 1.4), new THREE.Vector3(btnLocalX + 0.5, 0, btnLocalZ - 0.3), 0xef4444);
    this.buildCableSnake(root, new THREE.Vector3(2.3, 0, -1.0), new THREE.Vector3(6.6, 0, -2.3), 0x10b981);
    this.buildCableSnake(root, new THREE.Vector3(-2.3, 0, -1.0), new THREE.Vector3(-6.8, 0, -2.5), 0x10b981);

    // Subtle glowing emerald indicator strip at Tap Glass position (cx, 0, cz + 2.8)
    const tapIndicator = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.65, 16), emeraldGlowMat);
    tapIndicator.rotation.x = -Math.PI * 0.5;
    tapIndicator.position.set(0, 0.055, 2.8);
    root.add(tapIndicator);

    this.getEarthParent().add(root);

    // 7. Three Outdoor-Style Hazmat Scientists inspecting consoles & clipboards around the Stasis Tank!
    const hazmatScientists: WorkingScientistRecord[] = [
      this.spawnWorkingScientist(
        new THREE.Vector3(cx - 4.0, groundY, cz + 1.8),
        Math.atan2(4.0, -1.8),
        'cthulhu',
        'clipboard',
        true
      ),
      this.spawnWorkingScientist(
        new THREE.Vector3(cx + 4.4, groundY, cz + 1.6),
        Math.atan2(-4.4, -1.6),
        'cthulhu',
        'clipboard',
        true
      ),
      this.spawnWorkingScientist(
        new THREE.Vector3(cx + 6.2, groundY, cz - 1.9),
        Math.PI - 0.95,
        'cthulhu',
        'typing',
        true
      ),
    ];

    this.cthulhuHangar = {
      centerX: cx,
      centerZ: cz,
      groundY,
      tapPos: new THREE.Vector3(cx, groundY, cz + 2.8),
      buttonPos,
      tankRoot,
      glassCylinder,
      fluidCylinder,
      shatteredTankGroup,
      tankGlassBody,
      bubbles,
      previewBinGroup,
      cthulhuRig,
      cthulhuPos,
      cthulhuVelY: 0,
      cthulhuYaw: 0.16,
      intactRoofPanel,
      roofHoleEdgesGroup,
      roofDebris,
      klaxonPivots,
      klaxonLightMats,
      klaxonCones,
      buttonDomeMat,
      hazmatScientists,
      glassShattered: false,
      roofSmashed: false,
      escapePhase: 'contained',
      escapeTimer: 0,
      klaxonTimer: 0,
      tankShakeTimer: 0,
      cthulhuBubble: null,
    };
  }

  private panicCthulhuScientists(quote: string, duration = 6.5): void {
    const ch = this.cthulhuHangar;
    if (!ch) return;
    for (let i = 0; i < ch.hazmatScientists.length; i++) {
      const sci = ch.hazmatScientists[i];
      if (sci.knockedOut || sci.state === 'hoppered' || sci.state === 'grabbed') continue;
      const b = sci.entity.body;
      const dx = b.position.x - ch.centerX;
      const dz = b.position.z - ch.centerZ;
      const d = Math.max(0.01, Math.hypot(dx, dz));
      sci.state = 'panicking';
      sci.panicTimer = Math.max(sci.panicTimer, duration);
      sci.panicAwayX = dx / d;
      sci.panicAwayZ = dz / d;
      this.scientistSpeak(sci, quote, 'panic', 3.4, true);
    }
  }

  private triggerCthulhuBigRedButton(): void {
    const ch = this.cthulhuHangar;
    if (!ch) return;
    ch.klaxonTimer = 9.0;
    ch.tankShakeTimer = 5.5;
    this.emitSparkBurst(
      new THREE.Vector3(ch.buttonPos.x, ch.groundY + 1.35, ch.buttonPos.z),
      14,
      COLOR_SPARK_RED,
      COLOR_SPARK_YELLOW,
      2.6,
      7.2,
      0.85,
      9.0
    );
    this.panicCthulhuScientists('WHO PRESSED THE BIG RED BUTTON?! EVACUATE HANGAR 09!!', 6.0);
    if (!ch.glassShattered) {
      ch.cthulhuBubble = {
        id: `cthulhu_alarm_${++this.bubbleCounter}`,
        text: '*ANGRY TENTACLE THUMPING ON GLASS!*',
        worldPos: new THREE.Vector3(ch.cthulhuPos.x, ch.cthulhuPos.y + 3.0, ch.cthulhuPos.z),
        mood: 'panic',
        ttl: 3.4,
        maxTtl: 3.4,
      };
    }
  }

  private triggerCthulhuEscape(): void {
    const ch = this.cthulhuHangar;
    if (!ch || ch.glassShattered) return;

    ch.glassShattered = true;
    ch.escapePhase = 'roar_rise';
    ch.escapeTimer = 0;
    ch.cthulhuVelY = 0;
    ch.klaxonTimer = 14.0;
    ch.tankShakeTimer = 0;
    ch.tankRoot.position.set(0, 0, 0);

    // 1. Shatter glass cylinder, hide bubbles, show shattered rim & emerald fluid spill, remove collider!
    ch.glassCylinder.visible = false;
    ch.fluidCylinder.visible = false;
    for (let i = 0; i < ch.bubbles.length; i++) {
      ch.bubbles[i].mesh.visible = false;
    }
    ch.shatteredTankGroup.visible = true;
    ch.tankGlassBody.collisionFilterMask = 0;
    ch.tankGlassBody.position.set(ch.centerX, -80, ch.centerZ);

    // 2. Hide visual preview bin & spawn the REAL collectible wheelie bin right inside the shattered tank!
    ch.previewBinGroup.visible = false;
    const binSpawnPos = new THREE.Vector3(ch.centerX + 0.6, ch.groundY + 0.56, ch.centerZ + 0.4);
    this.callbacks.onCthulhuEscaped?.(binSpawnPos);

    // 3. Massive emerald stasis fluid & shattered glass burst!
    const burstOrigin = new THREE.Vector3(ch.centerX, ch.groundY + 2.1, ch.centerZ);
    this.emitSparkBurst(burstOrigin, 28, COLOR_PLASMA_MINT, COLOR_OOZE_A, 4.5, 12.5, 1.25, 11.5);
    this.emitSparkBurst(burstOrigin, 18, COLOR_PLASMA_CYAN, COLOR_SPARK_YELLOW, 3.8, 10.5, 1.0, 12.5);

    // 4. Roar, panic scientists & launch Cthulhu escape!
    this.callbacks.onCthulhuRoar?.();
    this.panicCthulhuScientists('STASIS BREACH!! CTHULHU IS GOING THROUGH THE ROOF!!', 8.5);
    ch.cthulhuBubble = {
      id: `cthulhu_escape_${++this.bubbleCounter}`,
      text: "PH'NGLUI!! FREE AT LAST!! *ROOOAAAR!!*",
      worldPos: new THREE.Vector3(ch.cthulhuPos.x, ch.cthulhuPos.y + 3.0, ch.cthulhuPos.z),
      mood: 'panic',
      ttl: 4.5,
      maxTtl: 4.5,
    };
  }

  private updateCthulhuHangar(dt: number): void {
    const ch = this.cthulhuHangar;
    if (!ch) return;

    const t = this.elapsed;

    // 1. Update Crimson Klaxon Strobe Beacons & Big Red Button pulse
    if (ch.klaxonTimer > 0) {
      ch.klaxonTimer = Math.max(0, ch.klaxonTimer - dt);
      const strobe = Math.sin(t * 18.0) > 0;
      ch.buttonDomeMat.color.setHex(strobe ? 0xff4455 : 0xaa0e1a);
      for (let i = 0; i < ch.klaxonPivots.length; i++) {
        ch.klaxonPivots[i].rotation.y += dt * 7.5;
        ch.klaxonLightMats[i].color.setHex(strobe ? 0xff1e2d : 0x7f1d1d);
        ch.klaxonCones[i].visible = true;
      }
    } else {
      ch.buttonDomeMat.color.setHex(0xff1e2d);
      for (let i = 0; i < ch.klaxonPivots.length; i++) {
        ch.klaxonLightMats[i].color.setHex(0x551118);
        ch.klaxonCones[i].visible = false;
      }
    }

    // 2. Update Stasis Tank Bubbles & Alarm Shake while intact
    if (!ch.glassShattered) {
      if (ch.tankShakeTimer > 0) {
        ch.tankShakeTimer = Math.max(0, ch.tankShakeTimer - dt);
        const amp = Math.min(1, ch.tankShakeTimer * 0.4) * 0.14;
        ch.tankRoot.position.set(
          Math.sin(t * 58) * amp,
          0,
          Math.cos(t * 64) * amp
        );
      } else {
        ch.tankRoot.position.set(0, 0, 0);
      }

      for (let i = 0; i < ch.bubbles.length; i++) {
        const b = ch.bubbles[i];
        b.y += b.speed * dt * (ch.tankShakeTimer > 0 ? 2.4 : 1.0);
        if (b.y > 3.78) b.y = 0.62;
        const wobble = Math.sin(t * 3.0 + b.phase) * 0.08;
        b.mesh.position.set(
          Math.cos(b.angle) * b.radius + wobble,
          b.y,
          Math.sin(b.angle) * b.radius - wobble
        );
      }

      // Gently bob preview wheelie bin inside the stasis fluid
      ch.previewBinGroup.position.y = 0.46 + Math.sin(t * 2.1 + 1.0) * 0.06;
    }

    // 3. Animate Cthulhu (Contained Stasis -> Roar & Rise -> Rocket Straight UP through Roof -> Sky Vanish!)
    const rig = ch.cthulhuRig;
    if (ch.escapePhase === 'contained') {
      const shakeBoost = ch.tankShakeTimer > 0 ? 1 : 0;
      const vibX = shakeBoost ? Math.sin(t * 48) * 0.12 : 0;
      ch.cthulhuPos.set(
        ch.centerX - 0.38 + vibX,
        ch.groundY + 0.72 + Math.sin(t * 1.7) * 0.14,
        ch.centerZ - 0.14
      );
      rig.root.position.copy(ch.cthulhuPos);
      rig.root.rotation.y = ch.cthulhuYaw + Math.sin(t * 0.9) * 0.08;

      const rate = shakeBoost ? 10.5 : 2.6;
      const amp = shakeBoost ? 0.48 : 0.18;
      rig.leftWingPivot.rotation.set(0.1, 0.55, 0.15 + Math.sin(t * rate) * amp * 0.5);
      rig.rightWingPivot.rotation.set(0.1, -0.55, -0.15 - Math.sin(t * rate) * amp * 0.5);
      rig.leftArmPivot.rotation.set(-0.35 + Math.sin(t * rate) * amp, 0, -0.2);
      rig.rightArmPivot.rotation.set(-0.35 - Math.sin(t * rate) * amp, 0, 0.2);
      rig.leftLegPivot.rotation.x = Math.sin(t * 1.8) * 0.12;
      rig.rightLegPivot.rotation.x = -Math.sin(t * 1.8) * 0.12;
      for (let i = 0; i < rig.tentacles.length; i++) {
        const tc = rig.tentacles[i];
        const w = Math.sin(t * rate + tc.phase) * amp;
        tc.basePivot.rotation.x = tc.baseRotX + w * 0.8;
        tc.basePivot.rotation.z = tc.baseRotZ + Math.cos(t * rate * 0.85 + tc.phase) * amp * 0.7;
        tc.midPivot.rotation.x = w * 1.25;
        tc.tipPivot.rotation.x = -w * 1.45;
      }
    } else if (ch.escapePhase === 'roar_rise' || ch.escapePhase === 'flying') {
      ch.escapeTimer += dt;

      if (ch.escapePhase === 'roar_rise') {
        // 0.0 -> 0.55s: Spread bat wings wide, rear back roaring & lift off tank floor (y = 0.72 -> 2.1m)
        const p = Math.min(1, ch.escapeTimer / 0.55);
        ch.cthulhuPos.x = THREE.MathUtils.lerp(ch.cthulhuPos.x, ch.centerX, dt * 6);
        ch.cthulhuPos.z = THREE.MathUtils.lerp(ch.cthulhuPos.z, ch.centerZ, dt * 6);
        ch.cthulhuPos.y = ch.groundY + THREE.MathUtils.lerp(0.72, 2.2, p * p);
        rig.bodyPivot.rotation.x = -0.22 * p;
        if (ch.escapeTimer >= 0.55) {
          ch.escapePhase = 'flying';
          ch.cthulhuVelY = 9.5;
        }
      } else {
        // Rocket STRAIGHT UP (y = 2.2m -> 9m -> 85m) accelerating fiercely!
        ch.cthulhuVelY = Math.min(34.0, ch.cthulhuVelY + dt * 16.5);
        ch.cthulhuPos.y += ch.cthulhuVelY * dt;
        const aboveRoof = Math.max(0, ch.cthulhuPos.y - (ch.groundY + 10));
        if (aboveRoof > 0) {
          // Slight theatrical swoop & spin once clear of the shattered roof hole
          ch.cthulhuYaw += dt * 1.35;
          ch.cthulhuPos.x = ch.centerX + Math.sin(ch.escapeTimer * 1.6) * Math.min(6.0, aboveRoof * 0.14);
          ch.cthulhuPos.z = ch.centerZ + Math.cos(ch.escapeTimer * 1.4) * Math.min(6.0, aboveRoof * 0.14);
        } else {
          ch.cthulhuPos.x = ch.centerX;
          ch.cthulhuPos.z = ch.centerZ;
        }
        rig.bodyPivot.rotation.x = -0.18;

        // THE INSTANT Cthulhu hits y >= groundY + 8.2m -> SMASH GIANT JAGGED HOLE THROUGH THE ROOF!
        if (!ch.roofSmashed && ch.cthulhuPos.y >= ch.groundY + 8.2) {
          ch.roofSmashed = true;
          ch.intactRoofPanel.visible = false;
          ch.roofHoleEdgesGroup.visible = true;

          const smashPos = new THREE.Vector3(ch.centerX, ch.groundY + 8.8, ch.centerZ);
          this.emitSparkBurst(smashPos, 30, COLOR_ORANGE_FIRE, COLOR_SPARK_YELLOW, 5.5, 16.0, 1.35, 11.0);
          this.emitSparkBurst(smashPos, 20, COLOR_SMOKE_GREY, COLOR_PLASMA_MINT, 4.0, 12.0, 1.5, 4.5);

          // Launch 16 flying tumbling steel roof debris chunks across Hangar 09 & the yard!
          for (let d = 0; d < ch.roofDebris.length; d++) {
            const chunk = ch.roofDebris[d];
            const angle = (d / ch.roofDebris.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
            const horizSpeed = 5.5 + Math.random() * 11.5;
            chunk.active = true;
            chunk.settled = false;
            chunk.pos.set(
              ch.centerX + Math.cos(angle) * (1.2 + Math.random() * 3.0),
              ch.groundY + 8.8 + Math.random() * 0.8,
              ch.centerZ + Math.sin(angle) * (1.2 + Math.random() * 3.0)
            );
            chunk.vel.set(
              Math.cos(angle) * horizSpeed,
              7.5 + Math.random() * 10.5,
              Math.sin(angle) * horizSpeed
            );
            chunk.rotVel.set(
              (Math.random() - 0.5) * 9.0,
              (Math.random() - 0.5) * 9.0,
              (Math.random() - 0.5) * 9.0
            );
            chunk.mesh.position.copy(chunk.pos);
            chunk.mesh.visible = true;
          }

          ch.cthulhuBubble = {
            id: `cthulhu_roof_smash_${++this.bubbleCounter}`,
            text: '*CRASH!!* SEE YA, EARTHLINGS!!',
            worldPos: new THREE.Vector3(ch.cthulhuPos.x, ch.cthulhuPos.y + 3.1, ch.cthulhuPos.z),
            mood: 'panic',
            ttl: 3.2,
            maxTtl: 3.2,
          };
        }

        // Vanish high overhead once y >= groundY + 85m!
        if (ch.cthulhuPos.y >= ch.groundY + 85.0) {
          ch.escapePhase = 'escaped';
          rig.root.visible = false;
          ch.cthulhuBubble = null;
        }
      }

      if (rig.root.visible) {
        rig.root.position.copy(ch.cthulhuPos);
        rig.root.rotation.y = ch.cthulhuYaw;

        // Fierce wing flapping & frantic tentacle waving while soaring skyward!
        const flap = Math.sin(t * 17.5);
        rig.leftWingPivot.rotation.set(-0.2, -0.15 + flap * 0.55, -0.35 + flap * 0.72);
        rig.rightWingPivot.rotation.set(-0.2, 0.15 - flap * 0.55, 0.35 - flap * 0.72);
        rig.leftArmPivot.rotation.set(-2.2 + Math.sin(t * 14) * 0.45, 0, -0.55);
        rig.rightArmPivot.rotation.set(-2.2 - Math.sin(t * 14) * 0.45, 0, 0.55);
        rig.leftLegPivot.rotation.x = 0.35 + Math.sin(t * 12) * 0.25;
        rig.rightLegPivot.rotation.x = 0.35 - Math.sin(t * 12) * 0.25;

        for (let i = 0; i < rig.tentacles.length; i++) {
          const tc = rig.tentacles[i];
          const w = Math.sin(t * 15.0 + tc.phase) * 0.65;
          tc.basePivot.rotation.x = tc.baseRotX + w;
          tc.basePivot.rotation.z = tc.baseRotZ + Math.cos(t * 13.0 + tc.phase) * 0.55;
          tc.midPivot.rotation.x = w * 1.3;
          tc.tipPivot.rotation.x = -w * 1.5;
        }
      }
    }

    // 4. Update Flying Tumbling Steel Roof Debris Chunks
    if (ch.roofSmashed) {
      for (let d = 0; d < ch.roofDebris.length; d++) {
        const chunk = ch.roofDebris[d];
        if (!chunk.active || chunk.settled) continue;
        chunk.vel.y -= 24.0 * dt;
        chunk.pos.addScaledVector(chunk.vel, dt);
        chunk.mesh.rotation.x += chunk.rotVel.x * dt;
        chunk.mesh.rotation.y += chunk.rotVel.y * dt;
        chunk.mesh.rotation.z += chunk.rotVel.z * dt;

        const floorY = this.getGroundY(chunk.pos.x, chunk.pos.z) + 0.14;
        if (chunk.pos.y <= floorY) {
          chunk.pos.y = floorY;
          if (Math.abs(chunk.vel.y) > 2.6) {
            chunk.vel.y = -chunk.vel.y * 0.34;
            chunk.vel.x *= 0.62;
            chunk.vel.z *= 0.62;
            chunk.rotVel.multiplyScalar(0.55);
          } else {
            chunk.vel.set(0, 0, 0);
            chunk.rotVel.set(0, 0, 0);
            chunk.settled = true;
          }
        }
        chunk.mesh.position.copy(chunk.pos);
      }
    }

    // 5. Update Cthulhu Speech Bubble
    if (ch.cthulhuBubble) {
      ch.cthulhuBubble.ttl -= dt;
      ch.cthulhuBubble.worldPos.set(
        ch.cthulhuPos.x,
        ch.cthulhuPos.y + 3.0,
        ch.cthulhuPos.z
      );
      if (ch.cthulhuBubble.ttl <= 0) {
        ch.cthulhuBubble = null;
      }
    }
  }
}
