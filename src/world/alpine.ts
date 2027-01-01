import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type SpeechBubbleSource,
  type SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface AlpineCallbacks {
  onSnowmanSmashed?: (pos: THREE.Vector3) => void;
  onSkierSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onSkierHit?: (entity: GrabbableEntity, pos: THREE.Vector3, causedByPlayer: boolean) => void;
  onSnowbankSlow?: () => void;
  onSkiLiftSummitReached?: (pos: THREE.Vector3) => void;
  onSkiLiftReleased?: (pos: THREE.Vector3, midSlope: boolean) => void;
  onSlopePropSmashed?: (kind: 'fence' | 'slalom_gate' | 'log', pos: THREE.Vector3) => void;
}

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

// ============================================================================
// Ski Lift Constants & Types
// ============================================================================

const LIFT_CHAIR_COUNT = 8;
const LIFT_HALF_GAUGE = 2.6; // uphill at base.z - 2.6, downhill at base.z + 2.6
const LIFT_UPHILL_SPEED_MPS = 9.6; // ~15s scenic ride up the 136m cable to the 42m summit
const LIFT_UPHILL_END_PHASE = 0.46;
const LIFT_SUMMIT_TURN_END = 0.50;
const LIFT_DOWNHILL_END_PHASE = 0.96;
const LIFT_BASE_CLEARANCE = 5.2;
const LIFT_MID_EXTRA_CLEARANCE = 1.35; // gentle tower arch over mid-slope
const LIFT_HANGER_DROP = 2.55; // chair safety bar ~2.65m above ground at base (reachable at arm tier 0!)
const LIFT_TOWER_TS = [0.07, 0.28, 0.50, 0.72, 0.93] as const;

interface LiftChairRecord {
  index: number;
  phase: number; // 0..1 around the full closed loop
  root: THREE.Group;
  swingPivot: THREE.Group;
  grabAnchor: THREE.Object3D;
  beaconGroup: THREE.Group;
  entity: GrabbableEntity;
  swayPhase: number;
}

// ============================================================================
// Snowman Types
// ============================================================================

interface SnowmanRecord {
  entity: GrabbableEntity;
  root: THREE.Group;
  smashed: boolean;
  wasHoppered: boolean;
}

// ============================================================================
// Skier Types
// ============================================================================

type SkierBehavior = 'road_crosser' | 'mountain_carver';
type SkierState = 'skiing' | 'tumbled' | 'grabbed' | 'hoppered';

interface SkierPalette {
  name: string;
  jacketColor: number;
  stripeColor: number;
  pantsColor: number;
  beanieColor: number;
  skiColor: number;
  goggleColor: number;
  skinColor: number;
}

interface SkierRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

interface RoadCrossingSpec {
  axis: 'x' | 'z';
  fixedCoord: number;
  minCoord: number;
  maxCoord: number;
  dir: 1 | -1;
  speed: number;
}

interface SkierRecord {
  id: string;
  behavior: SkierBehavior;
  entity: GrabbableEntity;
  rig: SkierRig;
  state: SkierState;
  yaw: number;
  animTime: number;
  tumbleTimer: number;
  hitCooldown: number;
  speechCooldown: number;
  sprayAccum: number;
  activeBubble: SpeechBubbleSource | null;
  // Village road-crosser data
  crossing?: RoadCrossingSpec;
  crossingCoord: number;
  crossingDir: 1 | -1;
  crossingPause: number;
  // Mountain carver data
  carveLaneZ: number;
  carveAmpZ: number;
  carveFreq: number;
  carvePhase: number;
  carveSpeed: number;
}

// ============================================================================
// Snow Spray & Snowfall Types
// ============================================================================

interface SnowPuff {
  instanceIdx: number;
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  vel: THREE.Vector3;
  scale: number;
  startScale: number;
  endScale: number;
  age: number;
  maxAge: number;
  gravity: number;
}

interface SlopeFenceRecord {
  mesh: THREE.Group;
  body: CANNON.Body;
  midX: number;
  midY: number;
  z: number;
  halfLenX: number;
  segTheta: number;
  basePos: THREE.Vector3;
  wobbleTimer: number;
  bounceCooldown: number;
  smashed: boolean;
  flyingAge: number;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  pendingHitVel: THREE.Vector3 | null;
}

interface SlalomGateRecord {
  mesh: THREE.Group;
  body: CANNON.Body;
  x: number;
  y: number;
  z: number;
  smashed: boolean;
  flyingAge: number;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  pendingHitVel: THREE.Vector3 | null;
}

interface SlopeLogRecord {
  entity: GrabbableEntity;
  root: THREE.Group;
  hitCooldown: number;
  wasHoppered: boolean;
  pendingHitPos: THREE.Vector3 | null;
}

interface SlopeDebrisShard {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
}

const SLOPE_SHARD_POOL_SIZE = 28;
const SNOW_PUFF_POOL_SIZE = 84;
const SNOWFLAKE_COUNT = 220;
const SNOW_BOX_HALF = 28; // 56m box around focusPos
const SNOW_BOX_HEIGHT = 28;

const DYNAMIC_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const SKIER_PALETTES: readonly SkierPalette[] = [
  {
    name: 'Neon Skier',
    jacketColor: 0xff2a85,
    stripeColor: 0x00f5ff,
    pantsColor: 0x1e293b,
    beanieColor: 0xfacc15,
    skiColor: 0x00f5ff,
    goggleColor: 0xffbe0b,
    skinColor: 0xf4c29f,
  },
  {
    name: 'Powder Skier',
    jacketColor: 0x00e5ff,
    stripeColor: 0xff2a85,
    pantsColor: 0x0f172a,
    beanieColor: 0xff5a1f,
    skiColor: 0xff2a85,
    goggleColor: 0x39ff14,
    skinColor: 0xffd7ba,
  },
  {
    name: 'Turbo Skier',
    jacketColor: 0x39ff14,
    stripeColor: 0x111827,
    pantsColor: 0x1d4ed8,
    beanieColor: 0xa855f7,
    skiColor: 0xfacc15,
    goggleColor: 0xff006e,
    skinColor: 0xe8b490,
  },
  {
    name: 'Retro Skier',
    jacketColor: 0xff6b1a,
    stripeColor: 0xfef08a,
    pantsColor: 0x312e81,
    beanieColor: 0x06b6d4,
    skiColor: 0x22c55e,
    goggleColor: 0x38bdf8,
    skinColor: 0xd9a077,
  },
  {
    name: 'Alpine Carver',
    jacketColor: 0xa855f7,
    stripeColor: 0x39ff14,
    pantsColor: 0x1f2937,
    beanieColor: 0xff2a85,
    skiColor: 0xff6b1a,
    goggleColor: 0xfde047,
    skinColor: 0xf6c7a4,
  },
  {
    name: 'Slalom Skier',
    jacketColor: 0xfacc15,
    stripeColor: 0xef4444,
    pantsColor: 0x0f172a,
    beanieColor: 0x2563eb,
    skiColor: 0xef4444,
    goggleColor: 0x00f5ff,
    skinColor: 0xf1c29b,
  },
  {
    name: 'Piste Shredder',
    jacketColor: 0xef4444,
    stripeColor: 0xffffff,
    pantsColor: 0x1e3a5f,
    beanieColor: 0x22c55e,
    skiColor: 0x38bdf8,
    goggleColor: 0xfacc15,
    skinColor: 0xc98a5b,
  },
  {
    name: 'Summit Ripper',
    jacketColor: 0x14b8a6,
    stripeColor: 0xffbe0b,
    pantsColor: 0x18181b,
    beanieColor: 0xef4444,
    skiColor: 0xa855f7,
    goggleColor: 0xff5a1f,
    skinColor: 0xffd5b8,
  },
];

const SKIER_ZIP_QUOTES: readonly string[] = [
  'COMING THROUGH!!',
  'WATCH THE SKIS!!',
  'FRESH POW!!',
  'SHRED THE GNAR!!',
  'OUTTA MY LINE!!',
];

const SKIER_HIT_QUOTES: readonly string[] = [
  'YARD SALE!! MY SKIS!!',
  'WHO PARKED A BIN TRUCK ON THE PISTE?!',
  'OW! MY FRESH WAX!!',
  'MY POLES!!',
];

const SKIER_GRAB_QUOTES: readonly string[] = [
  'HEY! MY BINDINGS ARE STILL CLICKED IN!!',
  'IS THIS THE NEW CHAIRLIFT?!',
  'PUT ME BACK ON THE BLACK DIAMOND!!',
];

const SKIER_HOPPER_QUOTES: readonly string[] = [
  'WORST GONDOLA EVER!!',
  'ONE-STAR SKI LIFT!!',
  'DOES THIS DROP AT THE SUMMIT?!',
];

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

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function shortestAngleDiff(from: number, to: number): number {
  return wrapAngleRad(to - from);
}

function createLiftTerminalSignTexture(
  title: string,
  subtitle: string
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(14, 14, canvas.width - 28, 8);
  ctx.fillRect(14, canvas.height - 22, canvas.width - 28, 8);

  const drawFitted = (
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    maxPx: number,
    minPx: number,
    weight: string
  ) => {
    const family = 'system-ui, -apple-system, sans-serif';
    let px = maxPx;
    ctx.font = `${weight} ${px}px ${family}`;
    let w = ctx.measureText(text).width;
    if (w > maxWidth && w > 0) {
      px = Math.max(minPx, Math.floor((px * maxWidth) / w));
      ctx.font = `${weight} ${px}px ${family}`;
      while (ctx.measureText(text).width > maxWidth && px > minPx) {
        px -= 1;
        ctx.font = `${weight} ${px}px ${family}`;
      }
    }
    ctx.fillText(text, x, y, maxWidth);
  };

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#ffffff';
  drawFitted(title, canvas.width / 2, 66, canvas.width - 72, 44, 18, '900');

  ctx.fillStyle = '#bae6fd';
  drawFitted(subtitle, canvas.width / 2, 118, canvas.width - 72, 24, 13, '700');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSoftSnowflakeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.55, 'rgba(235,248,255,0.85)');
  grad.addColorStop(1, 'rgba(220,240,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function addCylinderBetween(
  parent: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.MeshStandardMaterial,
  radialSegments = 6,
  castShadow = true
): void {
  const delta = new THREE.Vector3().subVectors(b, a);
  const len = delta.length();
  if (len < 0.001) return;
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, len, radialSegments),
    mat
  );
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  mesh.castShadow = castShadow;
  parent.add(mesh);
}

// ============================================================================
// AlpineResortManager
// ============================================================================

export class AlpineResortManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: AlpineCallbacks;
  private readonly enabled: boolean;

  private readonly grabbables: GrabbableEntity[] = [];

  // Ski lift state
  private liftBasePos = new THREE.Vector3(95, 0, -10);
  private liftSummitPos = new THREE.Vector3(231, 42, -10);
  private liftPhaseSpeed = 0.032;
  private readonly liftChairs: LiftChairRecord[] = [];
  private readonly bullwheels: THREE.Object3D[] = [];
  private readonly towerPulleys: THREE.Object3D[] = [];
  private attachedChairIndex = -1;
  private rideElapsed = 0;

  // Snowmen, Skiers & Interactive Slope Obstacles (Safety Fences, Slalom Gates, Knockable Logs)
  private readonly snowmen: SnowmanRecord[] = [];
  private readonly skiers: SkierRecord[] = [];
  private readonly slopeFences: SlopeFenceRecord[] = [];
  private readonly slalomGates: SlalomGateRecord[] = [];
  private readonly slopeLogs: SlopeLogRecord[] = [];
  private readonly slopeShards: SlopeDebrisShard[] = [];
  private nextSlopeShardIndex = 0;

  // Pooled white snow spray puffs
  private readonly snowPuffs: SnowPuff[] = [];
  private snowPuffInstancedMesh: THREE.InstancedMesh | null = null;
  private snowPuffActiveCount = 0;
  private snowPuffDirty = false;
  private nextSnowPuffIndex = 0;

  // Snowbank bogging throttle
  private snowbankSlowCooldown = 0;
  private snowbankSprayAccum = 0;
  private skiJumpLaunchCooldown = 0;

  // Falling snowflakes (THREE.Points)
  private snowfallPoints: THREE.Points | null = null;
  private snowfallPositions: Float32Array | null = null;
  private snowfallFallSpeeds: Float32Array | null = null;
  private snowfallDriftSeeds: Float32Array | null = null;
  private snowfallInitialized = false;

  private elapsed = 0;
  private bubbleCounter = 0;

  // Scratch math objects
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpQuatB = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks: AlpineCallbacks = {}
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks;

    this.enabled = layout.neighborhoodId === 'alpine' && Boolean(layout.alpine?.enabled);
    if (!this.enabled || !layout.alpine) return;

    this.liftBasePos.copy(layout.alpine.liftBasePos);
    this.liftSummitPos.copy(layout.alpine.liftSummitPos);

    const uphillDist = Math.max(
      20,
      Math.hypot(
        this.liftSummitPos.x - this.liftBasePos.x,
        this.liftSummitPos.y - this.liftBasePos.y
      )
    );
    this.liftPhaseSpeed = LIFT_UPHILL_END_PHASE / (uphillDist / LIFT_UPHILL_SPEED_MPS);

    this.initSnowPuffPool();
    this.initSnowfall();
    this.buildSkiLift();
    this.spawnSnowmen();
    this.spawnSkiers();
    this.buildSlopeObstacles();
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    if (!this.enabled) return [];
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.skiers.length; i++) {
      const b = this.skiers[i].activeBubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    return out;
  }

  // ============================================================================
  // Terrain Helpers
  // ============================================================================

  private getTerrainY(x: number, z: number): number {
    if (this.layout.getTerrainHeightAt) {
      return this.layout.getTerrainHeightAt(x, z);
    }
    const alpine = this.layout.alpine;
    if (!alpine) return 0;
    const t = THREE.MathUtils.clamp(
      (x - alpine.slopeStartX) / Math.max(1, alpine.summitStartX - alpine.slopeStartX),
      0,
      1
    );
    return t * alpine.summitY;
  }

  /**
   * Computes overhead cable height Y at normalized horizontal parameter t in [0, 1]
   * between liftBasePos.x and liftSummitPos.x.
   */
  private getCableYAtT(t: number): number {
    const clampedT = THREE.MathUtils.clamp(t, 0, 1);
    const x = THREE.MathUtils.lerp(this.liftBasePos.x, this.liftSummitPos.x, clampedT);
    const groundY = this.getTerrainY(x, this.liftBasePos.z);
    // Lower at base & summit terminals (~5.2m) for easy boarding, arching slightly higher mid-slope
    const arch = Math.sin(clampedT * Math.PI) * LIFT_MID_EXTRA_CLEARANCE;
    return groundY + LIFT_BASE_CLEARANCE + arch;
  }

  /**
   * Evaluates chair cable attachment world position & forward travel yaw for loop phase in [0, 1).
   */
  private sampleLiftLoop(phase: number, outPos: THREE.Vector3): { yaw: number; uphillT: number; isUphill: boolean } {
    const p = ((phase % 1) + 1) % 1;
    const bx = this.liftBasePos.x;
    const sx = this.liftSummitPos.x;
    const bz = this.liftBasePos.z;

    if (p < LIFT_UPHILL_END_PHASE) {
      const u = p / LIFT_UPHILL_END_PHASE;
      const x = THREE.MathUtils.lerp(bx, sx, u);
      const y = this.getCableYAtT(u);
      outPos.set(x, y, bz - LIFT_HALF_GAUGE);
      return { yaw: Math.PI * 0.5, uphillT: u, isUphill: true };
    }

    if (p < LIFT_SUMMIT_TURN_END) {
      const u = (p - LIFT_UPHILL_END_PHASE) / (LIFT_SUMMIT_TURN_END - LIFT_UPHILL_END_PHASE);
      const angle = -Math.PI * 0.5 + u * Math.PI; // -90deg (z-R) -> 0 (x+R) -> +90deg (z+R)
      const x = sx + Math.cos(angle) * LIFT_HALF_GAUGE;
      const z = bz + Math.sin(angle) * LIFT_HALF_GAUGE;
      const y = this.getCableYAtT(1);
      outPos.set(x, y, z);
      const tangentX = -Math.sin(angle);
      const tangentZ = Math.cos(angle);
      return { yaw: Math.atan2(tangentX, tangentZ), uphillT: 1, isUphill: false };
    }

    if (p < LIFT_DOWNHILL_END_PHASE) {
      const u = (p - LIFT_SUMMIT_TURN_END) / (LIFT_DOWNHILL_END_PHASE - LIFT_SUMMIT_TURN_END);
      const t = 1 - u;
      const x = THREE.MathUtils.lerp(bx, sx, t);
      const y = this.getCableYAtT(t);
      outPos.set(x, y, bz + LIFT_HALF_GAUGE);
      return { yaw: -Math.PI * 0.5, uphillT: t, isUphill: false };
    }

    // Base bullwheel turn (p in [0.96, 1))
    const u = (p - LIFT_DOWNHILL_END_PHASE) / (1 - LIFT_DOWNHILL_END_PHASE);
    const angle = Math.PI * 0.5 + u * Math.PI; // +90deg (z+R) -> 180deg (x-R) -> 270deg (z-R)
    const x = bx + Math.cos(angle) * LIFT_HALF_GAUGE;
    const z = bz + Math.sin(angle) * LIFT_HALF_GAUGE;
    const y = this.getCableYAtT(0);
    outPos.set(x, y, z);
    const tangentX = -Math.sin(angle);
    const tangentZ = Math.cos(angle);
    return { yaw: Math.atan2(tangentX, tangentZ), uphillT: 0, isUphill: false };
  }

  // ============================================================================
  // Public Ski Lift Ride API
  // ============================================================================

  public attachTruckToChair(chairId: string, truckBody: CANNON.Body): boolean {
    if (!this.enabled || this.attachedChairIndex !== -1) return false;

    const idx = this.liftChairs.findIndex((c) => c.entity.id === chairId);
    if (idx === -1) return false;

    const chair = this.liftChairs[idx];
    // Must be on the uphill leg and before summit auto-detach
    const u = chair.phase / LIFT_UPHILL_END_PHASE;
    if (chair.phase >= LIFT_UPHILL_END_PHASE || u >= 0.93) return false;

    this.attachedChairIndex = idx;
    this.rideElapsed = 0;
    chair.entity.isGrabbed = true;
    chair.beaconGroup.visible = false;

    truckBody.wakeUp();
    truckBody.velocity.set(0, 0, 0);
    truckBody.angularVelocity.set(0, 0, 0);
    return true;
  }

  public detachTruckFromChair(truckBody: CANNON.Body, isSummitAuto = false): void {
    if (!this.enabled || this.attachedChairIndex === -1) return;

    const chair = this.liftChairs[this.attachedChairIndex];
    const uphillT =
      chair.phase < LIFT_UPHILL_END_PHASE ? chair.phase / LIFT_UPHILL_END_PHASE : 1.0;

    chair.entity.isGrabbed = false;
    this.attachedChairIndex = -1;
    this.rideElapsed = 0;

    if (isSummitAuto) {
      // Unload cleanly onto the wide-open snowy Summit Plateau apron, well clear of
      // the Summit Terminal pillar (232.5, 42, -10), Operator booth (z=-5), and Summit Lodge (x=252)
      const dropX = this.liftSummitPos.x + 6.5; // 237.5
      const dropZ = this.liftSummitPos.z - 4.0; // -14.0
      const groundY = this.getTerrainY(dropX, dropZ);
      const dropY = Math.max(groundY + 1.15, this.liftSummitPos.y + 1.15);

      truckBody.position.set(dropX, dropY, dropZ);
      truckBody.velocity.set(0, 0, 0);
      truckBody.angularVelocity.set(0, 0, 0);
      // Face South (yaw = Math.PI => local -Z points +Z toward Summit Lodge bay at (242, 42, -8))
      truckBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), Math.PI);
      truckBody.wakeUp();

      this.callbacks.onSkiLiftSummitReached?.(new THREE.Vector3(dropX, dropY, dropZ));
    } else {
      const curX = truckBody.position.x;
      const curZ = truckBody.position.z;
      const groundY = this.getTerrainY(curX, curZ);
      if (truckBody.position.y < groundY + 1.35) {
        truckBody.position.y = groundY + 1.35;
      }
      truckBody.velocity.set(0, -0.5, 0);
      truckBody.angularVelocity.set(0, 0, 0);
      truckBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), -Math.PI * 0.5);
      truckBody.wakeUp();

      this.callbacks.onSkiLiftReleased?.(
        new THREE.Vector3(truckBody.position.x, truckBody.position.y, truckBody.position.z),
        uphillT < 0.9
      );
    }
  }

  public isTruckRidingLift(): boolean {
    return this.enabled && this.attachedChairIndex !== -1;
  }

  public getActiveChairAnchorWorldPos(): THREE.Vector3 | null {
    if (!this.enabled || this.attachedChairIndex === -1) return null;
    const chair = this.liftChairs[this.attachedChairIndex];
    chair.root.updateMatrixWorld(true);
    const out = new THREE.Vector3();
    chair.grabAnchor.getWorldPosition(out);
    return out;
  }

  // ============================================================================
  // A. Build Aerial Ski Lift (Towers, Terminals, Bullwheels, Cables, 6 Chairs)
  // ============================================================================

  private buildSkiLift(): void {
    // Harmonize roughness/metalness so static lift towers + terminals merge into 2 meshes total
    // (1 metallic/painted bucket + 1 concrete/timber bucket), and each bullwheel/pulley merges into 1 mesh
    const steelMat = flatMat(0x2d3748, 0.48, 0.5);
    const darkSteelMat = flatMat(0x1a202c, 0.5, 0.5);
    const concreteMat = flatMat(0x94a3b8, 0.85, 0.05);
    const redMat = flatMat(0xdc2626, 0.42, 0.4);
    const yellowMat = flatMat(0xfacc15, 0.42, 0.4);
    const timberMat = flatMat(0x7c4a2d, 0.82, 0.05);
    const cableMat = flatMat(0x1e293b, 0.35, 0.8);
    const pulleyMat = flatMat(0x475569, 0.45, 0.5);

    const staticLiftGroup = new THREE.Group();
    staticLiftGroup.name = 'alpineSkiLiftStatic';

    // 1. Build 4 tall dark-steel lattice lift towers at t = 0.08, 0.36, 0.64, 0.92
    for (let i = 0; i < LIFT_TOWER_TS.length; i++) {
      const t = LIFT_TOWER_TS[i];
      const tx = THREE.MathUtils.lerp(this.liftBasePos.x, this.liftSummitPos.x, t);
      const tz = this.liftBasePos.z;
      const groundY = this.getTerrainY(tx, tz);
      const cableY = this.getCableYAtT(t);
      const towerHeight = Math.max(4.5, cableY - groundY + 0.35);

      const tower = new THREE.Group();
      tower.position.set(tx, groundY, tz);

      // Concrete footing sunk into the slope so it never floats
      const footing = new THREE.Mesh(new THREE.BoxGeometry(1.45, 2.2, 1.45), concreteMat);
      footing.position.y = -0.7;
      footing.castShadow = true;
      footing.receiveShadow = true;
      tower.add(footing);

      // 4 tapered dark-steel corner lattice legs
      const botHalf = 0.48;
      const topHalf = 0.26;
      const corners: ReadonlyArray<[number, number]> = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (const [cx, cz] of corners) {
        addCylinderBetween(
          tower,
          new THREE.Vector3(cx * botHalf, 0.1, cz * botHalf),
          new THREE.Vector3(cx * topHalf, towerHeight, cz * topHalf),
          0.075,
          darkSteelMat,
          6
        );
      }

      // Horizontal & diagonal lattice cross-braces up the shaft
      const tiers = 4;
      for (let tier = 0; tier < tiers; tier++) {
        const f0 = tier / tiers;
        const f1 = (tier + 1) / tiers;
        const y0 = 0.3 + f0 * (towerHeight - 0.6);
        const y1 = 0.3 + f1 * (towerHeight - 0.6);
        const h0 = THREE.MathUtils.lerp(botHalf, topHalf, f0);
        const h1 = THREE.MathUtils.lerp(botHalf, topHalf, f1);

        // Horizontal collars on front/back & left/right
        addCylinderBetween(tower, new THREE.Vector3(-h1, y1, -h1), new THREE.Vector3(h1, y1, -h1), 0.04, steelMat, 5);
        addCylinderBetween(tower, new THREE.Vector3(-h1, y1, h1), new THREE.Vector3(h1, y1, h1), 0.04, steelMat, 5);
        addCylinderBetween(tower, new THREE.Vector3(-h1, y1, -h1), new THREE.Vector3(-h1, y1, h1), 0.04, steelMat, 5);
        addCylinderBetween(tower, new THREE.Vector3(h1, y1, -h1), new THREE.Vector3(h1, y1, h1), 0.04, steelMat, 5);

        // X-brace struts on ±Z faces
        const flip = tier % 2 === 0 ? 1 : -1;
        addCylinderBetween(
          tower,
          new THREE.Vector3(-flip * h0, y0, -h0),
          new THREE.Vector3(flip * h1, y1, -h1),
          0.036,
          steelMat,
          5
        );
        addCylinderBetween(
          tower,
          new THREE.Vector3(flip * h0, y0, h0),
          new THREE.Vector3(-flip * h1, y1, h1),
          0.036,
          steelMat,
          5
        );
      }

      // Wide horizontal T-crossarm spanning both uphill (-2.6) & downhill (+2.6) cables
      const crossarmY = cableY - groundY + 0.16;
      const crossarm = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.34, LIFT_HALF_GAUGE * 2 + 1.2),
        steelMat
      );
      crossarm.position.set(0, crossarmY, 0);
      crossarm.castShadow = true;
      tower.add(crossarm);

      // Diagonal gusset braces under crossarm
      for (const sideZ of [-1, 1] as const) {
        addCylinderBetween(
          tower,
          new THREE.Vector3(0, crossarmY - 1.15, sideZ * 0.25),
          new THREE.Vector3(0, crossarmY - 0.1, sideZ * (LIFT_HALF_GAUGE - 0.4)),
          0.06,
          darkSteelMat,
          6
        );
      }

      // Yellow safety number plaque on tower face
      const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.08), yellowMat);
      plaque.position.set(-0.36, Math.min(3.2, towerHeight * 0.55), 0);
      plaque.rotation.y = Math.PI * 0.5;
      tower.add(plaque);

      staticLiftGroup.add(tower);

      // Static physics collider for tower pillar (centered at z = base.z so uphill riders clear easily!)
      const towerBody = new CANNON.Body({
        mass: 0,
        type: CANNON.Body.STATIC,
        shape: new CANNON.Box(new CANNON.Vec3(0.52, towerHeight * 0.5, 0.52)),
        position: new CANNON.Vec3(tx, groundY + towerHeight * 0.5, tz),
        collisionFilterGroup: COLLISION_GROUPS.STATIC,
      });
      this.world.addBody(towerBody);

      // Spinning pulley / sheave wheels on both uphill & downhill sides of crossarm (merged into 1 mesh each)
      for (const sideZ of [-LIFT_HALF_GAUGE, LIFT_HALF_GAUGE] as const) {
        for (const offsetX of [-0.42, 0.42]) {
          const wheel = new THREE.Group();
          wheel.position.set(tx + offsetX, cableY + 0.02, tz + sideZ);
          const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.055, 6, 12), pulleyMat);
          const spoke1 = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.05), yellowMat);
          const spoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.05), yellowMat);
          wheel.add(rim, spoke1, spoke2);
          mergeStaticChildren(wheel, { castShadow: false, receiveShadow: false });
          this.scene.add(wheel);
          this.towerPulleys.push(wheel);
        }
      }
    }

    // 2. Base & Summit Terminals with Spinning Red Bullwheels!
    const buildTerminal = (pos: THREE.Vector3, isSummit: boolean): void => {
      const groundY = this.getTerrainY(pos.x, pos.z);
      const cableY = this.getCableYAtT(isSummit ? 1 : 0);
      const termH = Math.max(5.0, cableY - groundY);

      const term = new THREE.Group();
      term.position.set(pos.x, groundY, pos.z);

      // Twin heavy portal columns centered along X so bullwheel sits cleanly above
      const colOffsetX = isSummit ? 1.5 : -1.5;
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.85, termH + 1.4, 0.95), darkSteelMat);
      col.position.set(colOffsetX, (termH + 0.4) * 0.5, 0);
      col.castShadow = true;
      term.add(col);

      // Overhead steel drive housing cantilevering over the bullwheel
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.72, 6.2), redMat);
      canopy.position.set(colOffsetX * 0.35, termH + 0.85, 0);
      canopy.castShadow = true;
      term.add(canopy);

      const trimStripe = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.16, 6.3), yellowMat);
      trimStripe.position.set(colOffsetX * 0.35, termH + 0.52, 0);
      term.add(trimStripe);

      // Cozy alpine timber lift-operator booth off to the downhill side (+Z)
      const booth = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.7, 2.4), timberMat);
      booth.position.set(colOffsetX * 0.5, 1.35, LIFT_HALF_GAUGE + 2.4);
      booth.castShadow = true;
      const boothRoof = new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.2, 4), redMat);
      boothRoof.position.set(colOffsetX * 0.5, 3.25, LIFT_HALF_GAUGE + 2.4);
      boothRoof.rotation.y = Math.PI * 0.25;
      term.add(booth, boothRoof);

      staticLiftGroup.add(term);

      // Static physics box for terminal drive pillar
      const pillarBody = new CANNON.Body({
        mass: 0,
        type: CANNON.Body.STATIC,
        shape: new CANNON.Box(new CANNON.Vec3(0.5, (termH + 1.0) * 0.5, 0.55)),
        position: new CANNON.Vec3(pos.x + colOffsetX, groundY + (termH + 0.4) * 0.5, pos.z),
        collisionFilterGroup: COLLISION_GROUPS.STATIC,
      });
      this.world.addBody(pillarBody);

      // Spinning Red Bullwheel right at cableY! (merged into 1 mesh, no shadow)
      const bullwheel = new THREE.Group();
      bullwheel.position.set(pos.x, cableY, pos.z);

      const outerRim = new THREE.Mesh(
        new THREE.TorusGeometry(LIFT_HALF_GAUGE, 0.18, 8, 22),
        redMat
      );
      outerRim.rotation.x = Math.PI * 0.5;
      bullwheel.add(outerRim);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.5, 10), yellowMat);
      bullwheel.add(hub);

      for (let s = 0; s < 4; s++) {
        const spoke = new THREE.Mesh(
          new THREE.BoxGeometry(LIFT_HALF_GAUGE * 1.94, 0.14, 0.16),
          darkSteelMat
        );
        spoke.rotation.y = (s * Math.PI) / 4;
        bullwheel.add(spoke);
      }

      mergeStaticChildren(bullwheel, { castShadow: false, receiveShadow: true });
      this.scene.add(bullwheel);
      this.bullwheels.push(bullwheel);

      // Crisp overhead terminal sign mounted on the canopy (added directly to scene to preserve CanvasTexture)
      const signTex = createLiftTerminalSignTexture(
        isSummit ? '🏔️ MT. SNOWY SUMMIT — 2200M' : '🚡 SKI LIFT — GRAB CHAIR TO SUMMIT!',
        isSummit ? 'UNLOAD FOR APRÈS-SKI LODGE' : 'DRIVE UP SLOPE OR RIDE CHAIRLIFT'
      );
      if (signTex) {
        const signFaceMat = new THREE.MeshStandardMaterial({
          map: signTex,
          roughness: 0.4,
          emissive: 0x0c4a6e,
          emissiveIntensity: 0.38,
          flatShading: true,
        });
        const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.45, 6.4), [
          signFaceMat,
          signFaceMat,
          darkSteelMat,
          darkSteelMat,
          darkSteelMat,
          darkSteelMat,
        ]);
        signBoard.position.set(pos.x + colOffsetX * 0.35, groundY + termH + 1.92, pos.z);
        this.scene.add(signBoard);
      }
    };

    buildTerminal(this.liftBasePos, false);
    buildTerminal(this.liftSummitPos, true);

    // 3. Twin Overhead Steel Cables following exact cableY(t) across all spans (lightweight, no shadows!)
    const liftCablesGroup = new THREE.Group();
    liftCablesGroup.name = 'alpineSkiLiftCables';
    const spanTs = [0, ...LIFT_TOWER_TS, 1];
    for (const sideZ of [-LIFT_HALF_GAUGE, LIFT_HALF_GAUGE] as const) {
      for (let s = 0; s < spanTs.length - 1; s++) {
        const tA = spanTs[s];
        const tB = spanTs[s + 1];
        const xA = THREE.MathUtils.lerp(this.liftBasePos.x, this.liftSummitPos.x, tA);
        const xB = THREE.MathUtils.lerp(this.liftBasePos.x, this.liftSummitPos.x, tB);
        const pA = new THREE.Vector3(xA, this.getCableYAtT(tA), this.liftBasePos.z + sideZ);
        const pB = new THREE.Vector3(xB, this.getCableYAtT(tB), this.liftBasePos.z + sideZ);
        addCylinderBetween(liftCablesGroup, pA, pB, 0.045, cableMat, 5, false);
      }
    }
    mergeStaticChildren(liftCablesGroup, {
      castShadow: false,
      receiveShadow: false,
      freezeMatrix: true,
    });
    this.scene.add(liftCablesGroup);

    mergeStaticChildren(staticLiftGroup, {
      castShadow: true,
      receiveShadow: true,
      freezeMatrix: true,
    });
    this.scene.add(staticLiftGroup);

    // 4. Build 6 Swinging 2-Seater Red/Yellow Ski Lift Chairs
    for (let i = 0; i < LIFT_CHAIR_COUNT; i++) {
      const initialPhase = i / LIFT_CHAIR_COUNT;
      const isRedSeat = i % 2 === 0;
      const chair = this.createSkiLiftChair(i, initialPhase, isRedSeat);
      this.liftChairs.push(chair);
      this.grabbables.push(chair.entity);
    }
  }

  private createSkiLiftChair(
    index: number,
    initialPhase: number,
    isRedSeat: boolean
  ): LiftChairRecord {
    const root = new THREE.Group();
    const swingPivot = new THREE.Group();
    root.add(swingPivot);

    // Harmonize roughness/metalness so each chair merges cleanly into 1 single mesh (castShadow: false)
    const steelMat = flatMat(0x2d3748, 0.45, 0.3);
    const seatColor = isRedSeat ? 0xef4444 : 0xfacc15;
    const accentColor = isRedSeat ? 0xfacc15 : 0xef4444;
    const seatMat = flatMat(seatColor, 0.55, 0.16);
    const cushionMat = flatMat(0x1f2937, 0.6, 0.14);
    const barMat = flatMat(accentColor, 0.42, 0.32);

    // Cable grip clamp at top (y = 0, centered on pivot so it merges with the chair)
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.26), steelMat);
    swingPivot.add(clamp);

    // Vertical hanger rod + curved J-arm down to bench
    const hanger = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.042, LIFT_HANGER_DROP - 0.35, 6),
      steelMat
    );
    hanger.position.set(0, -(LIFT_HANGER_DROP - 0.35) * 0.5, -0.14);
    swingPivot.add(hanger);

    const topArm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.32), steelMat);
    topArm.position.set(0, -0.18, -0.06);
    swingPivot.add(topArm);

    // 2-Seater Bench Frame (+Z is chair facing forward)
    const benchY = -LIFT_HANGER_DROP + 0.22;
    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 0.68), seatMat);
    seatBase.position.set(0, benchY, 0.08);
    swingPivot.add(seatBase);

    const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.08, 0.58), cushionMat);
    seatCushion.position.set(0, benchY + 0.09, 0.08);
    swingPivot.add(seatCushion);

    const backrest = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 0.12), seatMat);
    backrest.position.set(0, benchY + 0.38, -0.22);
    backrest.rotation.x = -0.12;
    swingPivot.add(backrest);

    const backCushion = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.52, 0.08), cushionMat);
    backCushion.position.set(0, benchY + 0.38, -0.16);
    backCushion.rotation.x = -0.12;
    swingPivot.add(backCushion);

    // Armrests on left & right
    for (const ax of [-0.84, 0.84]) {
      const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.62), steelMat);
      armrest.position.set(ax, benchY + 0.3, 0.08);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.3, 0.07), steelMat);
      post.position.set(ax, benchY + 0.15, 0.34);
      swingPivot.add(armrest, post);
    }

    // Bright Safety Bar & Bottom Grab Bar (where the bin truck claw clamps!)
    const safetyBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1.72, 8),
      barMat
    );
    safetyBar.rotation.z = Math.PI * 0.5;
    safetyBar.position.set(0, benchY + 0.28, 0.42);
    swingPivot.add(safetyBar);

    const bottomBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 1.56, 8),
      barMat
    );
    bottomBar.rotation.z = Math.PI * 0.5;
    bottomBar.position.set(0, -LIFT_HANGER_DROP - 0.12, 0.14);
    swingPivot.add(bottomBar);

    for (const fx of [-0.62, 0.62]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 6), steelMat);
      strut.position.set(fx, benchY - 0.18, 0.12);
      swingPivot.add(strut);
    }

    // Grab anchor at bottom safety/footrest bar
    const grabAnchor = new THREE.Object3D();
    grabAnchor.position.set(0, -LIFT_HANGER_DROP - 0.12, 0.14);
    swingPivot.add(grabAnchor);

    // Bright pulsing yellow-cyan grab beacon (visible on uphill chairs near base / lower slope!)
    const beaconGroup = new THREE.Group();
    beaconGroup.position.set(0, -LIFT_HANGER_DROP - 0.65, 0.14);
    const beaconDiamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      flatMat(0xfacc15, 0.2, 0.2, 0xfde047, 1.2)
    );
    beaconDiamond.scale.set(0.9, 1.25, 0.9);
    beaconDiamond.castShadow = false;
    const beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.055, 6, 16),
      flatMat(0x22d3ee, 0.2, 0.15, 0x06b6d4, 1.35)
    );
    beaconRing.rotation.x = Math.PI * 0.5;
    beaconRing.castShadow = false;
    beaconGroup.add(beaconDiamond, beaconRing);
    swingPivot.add(beaconGroup);

    // Merge all static chair parts into 1 mesh while preserving grabAnchor & animated beaconGroup
    mergeStaticChildren(swingPivot, {
      castShadow: false,
      receiveShadow: true,
      skip: (o) => o === beaconGroup || o === grabAnchor,
    });

    // Initial placement
    const initPos = new THREE.Vector3();
    const sample = this.sampleLiftLoop(initialPhase, initPos);
    root.position.copy(initPos);
    root.rotation.y = sample.yaw;
    this.scene.add(root);
    root.updateMatrixWorld(true);

    const anchorWorld = new THREE.Vector3();
    grabAnchor.getWorldPosition(anchorWorld);

    // Kinematic proxy body (mass 0, collisionFilterMask 0)
    const body = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.KINEMATIC,
      shape: new CANNON.Box(new CANNON.Vec3(0.85, 0.45, 0.5)),
      position: new CANNON.Vec3(anchorWorld.x, anchorWorld.y, anchorWorld.z),
      collisionFilterGroup: COLLISION_GROUPS.PROP,
      collisionFilterMask: 0,
    });
    this.world.addBody(body);

    const entity: GrabbableEntity = {
      id: `ski_lift_chair_${index}`,
      kind: 'ski_lift_chair',
      label: 'Ski Lift Chair',
      body,
      mesh: root,
      mass: 0,
      hopperFillValue: 0,
      cashValue: 0,
      menaceValue: 0,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: initialPhase >= LIFT_UPHILL_END_PHASE,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0,
    };

    return {
      index,
      phase: initialPhase,
      root,
      swingPivot,
      grabAnchor,
      beaconGroup,
      entity,
      swayPhase: index * 1.15,
    };
  }

  // ============================================================================
  // B. 10 Grabbable & Smashable Snowmen
  // ============================================================================

  private spawnSnowmen(): void {
    // 10 snowmen: village yards, frozen rink / ski base plaza, and 2 on Summit Plateau!
    const snowmanCoords: ReadonlyArray<[number, number, number]> = [
      // Village chalet yards (6)
      [66, -24, -Math.PI * 0.5],
      [54, 24, Math.PI],
      [-22, -26, 0.4],
      [-56, 22, 1.1],
      [-24, 52, -0.3],
      [24, -52, 2.7],
      // Ski base plaza & skating rink edge (2)
      [88, -22, -0.8],
      [88, 12, -2.2],
      // Summit Plateau (2)
      [239, -24, -1.2],
      [243, 8, -2.1],
    ];

    const scarfColors = [0xef4444, 0x2563eb, 0x10b981, 0xf59e0b, 0xec4899, 0x8b5cf6];

    for (let i = 0; i < snowmanCoords.length; i++) {
      const [sx, sz, yaw] = snowmanCoords[i];
      const groundY = this.getTerrainY(sx, sz);
      const halfH = 0.92;
      const scarfColor = scarfColors[i % scarfColors.length];
      const hasTopHat = i % 2 === 0;

      const root = this.createSnowmanMesh(scarfColor, hasTopHat);
      root.position.set(sx, groundY + halfH, sz);
      root.rotation.y = yaw;
      this.scene.add(root);

      const body = new CANNON.Body({
        mass: 18,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.42, halfH, 0.42)),
        position: new CANNON.Vec3(sx, groundY + halfH, sz),
        linearDamping: 0.25,
        angularDamping: 0.35,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: DYNAMIC_COLLISION_MASK,
      });
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `alpine_snowman_${i}`,
        kind: 'snowman',
        label: 'Snowman',
        body,
        mesh: root,
        mass: 18,
        hopperFillValue: 10,
        cashValue: 25,
        menaceValue: 5,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.08,
      };

      const record: SnowmanRecord = {
        entity,
        root,
        smashed: false,
        wasHoppered: false,
      };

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
        record.wasHoppered = true;
      };

      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (record.smashed || entity.isGrabbed || entity.isInHopper) return;
        const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
        if (!hitByTruck) return;

        const impactSpeed = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        const truckSpeed = ev.body.velocity.length();
        if (impactSpeed > 5.0 || truckSpeed > 5.0) {
          this.smashSnowman(record);
        }
      });

      this.snowmen.push(record);
      this.grabbables.push(entity);
    }
  }

  private createSnowmanMesh(scarfColor: number, hasTopHat: boolean): THREE.Group {
    const root = new THREE.Group();
    // Shift down by physics half-height (0.92) so bottom ball rests cleanly on the snow
    const g = new THREE.Group();
    g.position.y = -0.92;
    root.add(g);

    // Harmonized roughness/metalness so each intact snowman merges cleanly into 1 single mesh
    const snowMat = flatMat(0xf8fafc, 0.82, 0.02);
    const coalMat = flatMat(0x18181b, 0.82, 0.05);
    const carrotMat = flatMat(0xff6b1a, 0.68, 0.05);
    const scarfMat = flatMat(scarfColor, 0.82, 0.04);
    const twigMat = flatMat(0x5c3a21, 0.84, 0.02);

    // 3 stacked snowballs
    const bottomBall = new THREE.Mesh(new THREE.IcosahedronGeometry(0.48, 1), snowMat);
    bottomBall.position.y = 0.44;
    bottomBall.scale.set(1.04, 0.92, 1.04);
    bottomBall.castShadow = true;

    const midBall = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 1), snowMat);
    midBall.position.y = 1.04;
    midBall.castShadow = true;

    const headBall = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 1), snowMat);
    headBall.position.y = 1.52;
    headBall.castShadow = true;

    g.add(bottomBall, midBall, headBall);

    // Bright orange carrot nose (+Z forward)
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.28, 6), carrotMat);
    nose.rotation.x = Math.PI * 0.5;
    nose.position.set(0, 1.52, 0.32);
    g.add(nose);

    // Coal eyes + smile dots + 3 belly buttons
    for (const ex of [-0.085, 0.085]) {
      const eye = new THREE.Mesh(new THREE.DodecahedronGeometry(0.032, 0), coalMat);
      eye.position.set(ex, 1.59, 0.22);
      g.add(eye);
    }
    for (let b = 0; b < 3; b++) {
      const btn = new THREE.Mesh(new THREE.DodecahedronGeometry(0.036, 0), coalMat);
      btn.position.set(0, 0.9 + b * 0.14, 0.34);
      g.add(btn);
    }

    // Colorful scarf collar + hanging tail
    const scarfRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.065, 6, 12), scarfMat);
    scarfRing.rotation.x = Math.PI * 0.5;
    scarfRing.position.set(0, 1.31, 0);
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.36, 0.05), scarfMat);
    scarfTail.position.set(0.18, 1.12, 0.2);
    scarfTail.rotation.z = 0.22;
    scarfTail.rotation.x = -0.18;
    g.add(scarfRing, scarfTail);

    // Twig arms with little fork branches
    for (const side of [-1, 1] as const) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.62, 5), twigMat);
      arm.position.set(side * 0.54, 1.12, 0.02);
      arm.rotation.z = side * -1.18;
      const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.2, 5), twigMat);
      fork.position.set(side * 0.74, 1.24, 0.04);
      fork.rotation.z = side * -0.5;
      g.add(arm, fork);
    }

    // Hat: Black Top Hat OR Pom-Pom Beanie
    if (hasTopHat) {
      const hatMat = flatMat(0x18181b, 0.7, 0.1);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.04, 10), hatMat);
      brim.position.set(0, 1.74, 0);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.19, 0.34, 10), hatMat);
      crown.position.set(0, 1.91, 0);
      crown.castShadow = true;
      const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.065, 10), scarfMat);
      ribbon.position.set(0, 1.78, 0);
      g.add(brim, crown, ribbon);
    } else {
      const beanie = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
        scarfMat
      );
      beanie.position.set(0, 1.56, 0);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.055, 6, 12), snowMat);
      cuff.rotation.x = Math.PI * 0.5;
      cuff.position.set(0, 1.66, 0);
      const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.095, 0), snowMat);
      pom.position.set(0, 1.88, 0);
      g.add(beanie, cuff, pom);
    }

    mergeStaticChildren(g, { castShadow: false, receiveShadow: true });
    return root;
  }

  private smashSnowman(record: SnowmanRecord): void {
    record.smashed = true;
    const { body } = record.entity;
    const smashPos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);

    // Hide & disable physics cleanly
    record.root.visible = false;
    record.entity.isInHopper = true;
    record.entity.isGrabbed = false;
    body.collisionFilterMask = 0;
    body.type = CANNON.Body.STATIC;
    body.mass = 0;
    body.updateMassProperties();
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.position.set(smashPos.x, -80, smashPos.z);

    // Burst of tumbling white snow puffs!
    for (let k = 0; k < 16; k++) {
      const angle = (k / 16) * Math.PI * 2 + Math.random() * 0.4;
      const horiz = 2.5 + Math.random() * 5.8;
      const up = 3.2 + Math.random() * 5.5;
      this.spawnSnowPuff(
        smashPos.x + (Math.random() - 0.5) * 0.5,
        smashPos.y + (Math.random() - 0.5) * 0.8,
        smashPos.z + (Math.random() - 0.5) * 0.5,
        Math.cos(angle) * horiz,
        up,
        Math.sin(angle) * horiz,
        0.55 + Math.random() * 0.45,
        0.15,
        0.85 + Math.random() * 0.45,
        12.5
      );
    }

    this.callbacks.onSnowmanSmashed?.(smashPos);
  }

  // ============================================================================
  // C. 8 Zooming Road-Crossing & Mountain-Carving Skiers
  // ============================================================================

  private spawnSkiers(): void {
    // 4 Village Road-Crossers darting straight across village streets!
    const roadCrossings: readonly RoadCrossingSpec[] = [
      // Across East Ave (x = 76) near lift plaza & village east
      { axis: 'x', fixedCoord: 12, minCoord: 58, maxCoord: 92, dir: -1, speed: 10.6 },
      // Across East Ave (x = 76) further north
      { axis: 'x', fixedCoord: -34, minCoord: 58, maxCoord: 92, dir: 1, speed: 11.4 },
      // Across Mid St (z = 0) between central & east avenues
      { axis: 'z', fixedCoord: 34, minCoord: -18, maxCoord: 18, dir: 1, speed: 9.8 },
      // Across Central Ave (x = 0) in village heart
      { axis: 'x', fixedCoord: -24, minCoord: -18, maxCoord: 18, dir: -1, speed: 11.2 },
    ];

    for (let i = 0; i < roadCrossings.length; i++) {
      const spec = roadCrossings[i];
      const startCoord = spec.dir > 0 ? spec.minCoord + 2 : spec.maxCoord - 2;
      const sx = spec.axis === 'x' ? startCoord : spec.fixedCoord;
      const sz = spec.axis === 'z' ? startCoord : spec.fixedCoord;
      const yaw =
        spec.axis === 'x'
          ? spec.dir > 0
            ? Math.PI * 0.5
            : -Math.PI * 0.5
          : spec.dir > 0
            ? 0
            : Math.PI;

      this.createSkierAgent(i, 'road_crosser', sx, sz, yaw, spec, 0, 0, 0, 0, 0);
    }

    // 4 Mountain Carvers carving S-turns down the longer steep Alpine ski slope (x = 224 -> 92)
    const carverSpecs: ReadonlyArray<{
      startX: number;
      laneZ: number;
      ampZ: number;
      freq: number;
      speed: number;
    }> = [
      { startX: 222, laneZ: -36, ampZ: 7.5, freq: 0.11, speed: 12.2 },
      { startX: 188, laneZ: -22, ampZ: 5.2, freq: 0.13, speed: 13.4 },
      { startX: 154, laneZ: 10, ampZ: 7.0, freq: 0.11, speed: 11.6 },
      { startX: 122, laneZ: 26, ampZ: 6.5, freq: 0.12, speed: 12.8 },
    ];

    for (let k = 0; k < carverSpecs.length; k++) {
      const spec = carverSpecs[k];
      const idx = roadCrossings.length + k;
      this.createSkierAgent(
        idx,
        'mountain_carver',
        spec.startX,
        spec.laneZ,
        -Math.PI * 0.5,
        undefined,
        spec.laneZ,
        spec.ampZ,
        spec.freq,
        k * 1.4,
        spec.speed
      );
    }
  }

  private createSkierAgent(
    idx: number,
    behavior: SkierBehavior,
    sx: number,
    sz: number,
    yaw: number,
    crossing: RoadCrossingSpec | undefined,
    carveLaneZ: number,
    carveAmpZ: number,
    carveFreq: number,
    carvePhase: number,
    carveSpeed: number
  ): void {
    const palette = SKIER_PALETTES[idx % SKIER_PALETTES.length];
    const halfH = 0.85;
    const groundY = this.getTerrainY(sx, sz);

    const rig = this.createSkierRig(palette);
    rig.root.position.set(sx, groundY + halfH, sz);
    rig.root.rotation.y = yaw;
    this.scene.add(rig.root);

    const body = new CANNON.Body({
      mass: 58,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.32, halfH, 0.36)),
      position: new CANNON.Vec3(sx, groundY + halfH, sz),
      linearDamping: 0.22,
      angularDamping: 0.4,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: DYNAMIC_COLLISION_MASK,
    });
    body.angularFactor.set(0, 1, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    this.world.addBody(body);

    const id = `alpine_skier_${idx}`;
    const entity: GrabbableEntity = {
      id,
      kind: 'skier',
      label: palette.name,
      body,
      mesh: rig.root,
      mass: 58,
      hopperFillValue: 12,
      cashValue: 40,
      menaceValue: 12,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0.12,
    };

    const record: SkierRecord = {
      id,
      behavior,
      entity,
      rig,
      state: 'skiing',
      yaw,
      animTime: idx * 0.9,
      tumbleTimer: 0,
      hitCooldown: 0,
      speechCooldown: 1.5 + Math.random() * 2.5,
      sprayAccum: 0,
      activeBubble: null,
      crossing,
      crossingCoord: crossing ? (crossing.axis === 'x' ? sx : sz) : 0,
      crossingDir: crossing ? crossing.dir : 1,
      crossingPause: 0,
      carveLaneZ,
      carveAmpZ,
      carveFreq,
      carvePhase,
      carveSpeed,
    };

    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.state === 'grabbed' || record.state === 'hoppered') return;
      if (record.hitCooldown > 0) return;

      const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
      const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
      if (!hitByTruck && !hitByVehicle) return;

      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 2.6 || ev.body.velocity.length() > 4.0) {
        record.state = 'tumbled';
        record.tumbleTimer = 0;
        record.hitCooldown = 1.1;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        const hitPos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);
        this.skierSpeak(record, pickRandom(SKIER_HIT_QUOTES), 'panic', true, 2.8, true);
        this.callbacks.onSkierHit?.(entity, hitPos, hitByTruck);
      }
    });

    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      record.state = 'grabbed';
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      this.skierSpeak(record, pickRandom(SKIER_GRAB_QUOTES), 'panic', true, 2.6, true);
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      if (record.state === 'hoppered') return;
      record.state = 'tumbled';
      record.tumbleTimer = 0;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      if (wasYeeted) {
        this.skierSpeak(record, 'BIG AIR!! WOOOOO!!', 'panic', true, 2.6, true);
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      record.state = 'hoppered';
      this.skierSpeak(record, pickRandom(SKIER_HOPPER_QUOTES), 'panic', true, 3.0, true);
    };

    this.skiers.push(record);
    this.grabbables.push(entity);
  }

  private createSkierRig(palette: SkierPalette): SkierRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    // Harmonized roughness/metalness per articulated group so each skier is 6 meshes total
    // (1 shadow-casting torso + 5 non-shadow limbs/head) instead of 23!
    const jacketMat = flatMat(palette.jacketColor, 0.55, 0.08);
    const stripeMat = flatMat(palette.stripeColor, 0.45, 0.1);
    const pantsMat = flatMat(palette.pantsColor, 0.58, 0.08);
    const skiMat = flatMat(palette.skiColor, 0.42, 0.12);
    const darkMat = flatMat(0x18181b, 0.55, 0.1);
    const poleMat = flatMat(0xd1d5db, 0.45, 0.12);

    const beanieMat = flatMat(palette.beanieColor, 0.82, 0.02);
    const goggleMat = flatMat(palette.goggleColor, 0.65, 0.1);
    const skinMat = flatMat(palette.skinColor, 0.78, 0.02);
    const headDarkMat = flatMat(0x18181b, 0.72, 0.08);
    const whiteMat = flatMat(0xf8fafc, 0.8, 0.02);

    // Puffy retro neon ski jacket torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.56, 8), jacketMat);
    torso.position.y = 0.06;
    torso.castShadow = true;
    bodyPivot.add(torso);

    // Bold retro chest V/horizontal neon stripe
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.252, 0.258, 0.14, 8), stripeMat);
    stripe.position.y = 0.12;
    bodyPivot.add(stripe);

    // Head + Goggles + Pom-Pom Beanie (+Z forward) — merged into 1 mesh
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.53, 0);

    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 1), skinMat);
    headGroup.add(head);

    // Reflective ski goggles
    const goggleStrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.21, 0.06, 10),
      headDarkMat
    );
    goggleStrap.position.y = 0.04;
    const goggleLens = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.09), goggleMat);
    goggleLens.position.set(0, 0.04, 0.18);
    headGroup.add(goggleStrap, goggleLens);

    // Knit beanie + pom-pom
    const beanie = new THREE.Mesh(
      new THREE.SphereGeometry(0.215, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.56),
      beanieMat
    );
    beanie.position.y = 0.06;
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 0), whiteMat);
    pom.position.set(0, 0.3, -0.04);
    headGroup.add(beanie, pom);

    mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
    bodyPivot.add(headGroup);

    // Arms holding ski poles — merged into 1 mesh per arm
    const makeArm = (sideX: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sideX * 0.31, 0.26, 0);

      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.14), jacketMat);
      sleeve.position.y = -0.19;
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), darkMat);
      glove.position.y = -0.43;

      // Ski pole shaft + round snow basket angled slightly backward
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.08, 5), poleMat);
      pole.position.set(sideX * 0.05, -0.62, -0.24);
      pole.rotation.x = 0.46;
      const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.018, 8), stripeMat);
      basket.position.set(sideX * 0.05, -1.04, -0.44);
      basket.rotation.x = 0.46;

      pivot.add(sleeve, glove, pole, basket);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftArmPivot = makeArm(-1);
    const rightArmPivot = makeArm(1);
    bodyPivot.add(leftArmPivot, rightArmPivot);

    // Legs + Ski Boots + Twin Long Curved-Tip Skis — merged into 1 mesh per leg
    const makeLeg = (sideX: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sideX * 0.14, -0.22, 0);

      const pant = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.44, 0.16), pantsMat);
      pant.position.y = -0.22;

      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.26), darkMat);
      boot.position.set(0, -0.52, 0.04);

      // Long twin ski + upturned front tip
      const skiBlade = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.035, 1.72), skiMat);
      skiBlade.position.set(0, -0.61, 0.1);

      const skiTip = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.035, 0.24), stripeMat);
      skiTip.position.set(0, -0.56, 1.04);
      skiTip.rotation.x = -0.48;

      pivot.add(pant, boot, skiBlade, skiTip);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    // Merge torso + stripe into 1 shadow-casting mesh, skipping animated pivots
    mergeStaticChildren(bodyPivot, {
      castShadow: true,
      receiveShadow: true,
      skip: (o) =>
        o === headGroup ||
        o === leftArmPivot ||
        o === rightArmPivot ||
        o === leftLegPivot ||
        o === rightLegPivot,
    });

    return {
      root,
      bodyPivot,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
    };
  }

  private skierSpeak(
    skier: SkierRecord,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration = 2.6,
    force = false
  ): void {
    if (!force && skier.speechCooldown > 0) return;
    skier.speechCooldown = isPanic ? 2.0 : 4.2 + Math.random() * 2.5;

    const worldPos = new THREE.Vector3();
    if (skier.state === 'hoppered') {
      skier.entity.mesh.getWorldPosition(worldPos);
      worldPos.y += 1.25;
    } else {
      worldPos.set(
        skier.entity.body.position.x,
        skier.entity.body.position.y + 1.25,
        skier.entity.body.position.z
      );
    }

    const bubble: SpeechBubbleSource = {
      id: `alpine_skier_bubble_${++this.bubbleCounter}`,
      text,
      worldPos,
      mood,
      ttl: duration,
      maxTtl: duration,
    };
    skier.activeBubble = bubble;
    this.callbacks.onSkierSpeak?.(bubble, isPanic);
  }

  // ============================================================================
  // D. Pooled White Snow Spray + Cozy Falling Snowflakes
  // ============================================================================

  private initSnowPuffPool(): void {
    const geo = new THREE.DodecahedronGeometry(0.32, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf0f9ff,
      roughness: 0.85,
      metalness: 0.0,
      flatShading: true,
      transparent: true,
      opacity: 0.84,
    });

    const im = new THREE.InstancedMesh(geo, mat, SNOW_PUFF_POOL_SIZE);
    im.castShadow = false;
    im.receiveShadow = false;
    im.frustumCulled = false;
    im.visible = false;

    for (let i = 0; i < SNOW_PUFF_POOL_SIZE; i++) {
      im.setMatrixAt(i, this.zeroMat4);
      this.snowPuffs.push({
        instanceIdx: i,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        vel: new THREE.Vector3(),
        scale: 0.4,
        startScale: 0.4,
        endScale: 1.2,
        age: 0,
        maxAge: 0.7,
        gravity: 9.8,
      });
    }
    im.instanceMatrix.needsUpdate = true;
    this.scene.add(im);
    this.snowPuffInstancedMesh = im;
  }

  private spawnSnowPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale = 0.42,
    endScale = 1.25,
    maxAge = 0.65,
    gravity = 8.5
  ): void {
    if (!this.snowPuffInstancedMesh) return;
    const p = this.snowPuffs[this.nextSnowPuffIndex];
    this.nextSnowPuffIndex = (this.nextSnowPuffIndex + 1) % SNOW_PUFF_POOL_SIZE;

    if (!p.active) {
      this.snowPuffActiveCount++;
    }
    p.active = true;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    p.scale = startScale;
    p.gravity = gravity;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    this.writeSnowPuffMatrix(p);
  }

  private writeSnowPuffMatrix(p: SnowPuff): void {
    if (!this.snowPuffInstancedMesh) return;
    this.tmpQuat.setFromEuler(p.rot);
    this.tmpScale.setScalar(Math.max(0.001, p.scale));
    this.tmpMat4.compose(p.pos, this.tmpQuat, this.tmpScale);
    this.snowPuffInstancedMesh.setMatrixAt(p.instanceIdx, this.tmpMat4);
    this.snowPuffDirty = true;
  }

  private initSnowfall(): void {
    const positions = new Float32Array(SNOWFLAKE_COUNT * 3);
    const fallSpeeds = new Float32Array(SNOWFLAKE_COUNT);
    const driftSeeds = new Float32Array(SNOWFLAKE_COUNT);

    for (let i = 0; i < SNOWFLAKE_COUNT; i++) {
      positions[i * 3] = (Math.random() - 0.5) * SNOW_BOX_HALF * 2;
      positions[i * 3 + 1] = Math.random() * SNOW_BOX_HEIGHT;
      positions[i * 3 + 2] = (Math.random() - 0.5) * SNOW_BOX_HALF * 2;
      fallSpeeds[i] = 2.2 + Math.random() * 1.9;
      driftSeeds[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const softTex = createSoftSnowflakeTexture();
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.42,
      map: softTex ?? undefined,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      sizeAttenuation: true,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    this.scene.add(points);

    this.snowfallPoints = points;
    this.snowfallPositions = positions;
    this.snowfallFallSpeeds = fallSpeeds;
    this.snowfallDriftSeeds = driftSeeds;
  }

  // ============================================================================
  // Main Update Loop
  // ============================================================================

  public update(
    dt: number,
    truckBody: CANNON.Body,
    focusPos: THREE.Vector3,
    cullDist = 140
  ): void {
    if (!this.enabled) return;

    const stepDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsed += stepDt;
    const cullDistSq = cullDist * cullDist;

    this.updateSkiLift(stepDt, truckBody);
    this.updateSkiJumpKickers(stepDt, truckBody);
    this.updateSlopeObstacles(stepDt, truckBody, focusPos, cullDistSq);
    this.updateSnowmen(focusPos, cullDistSq);
    this.updateSkiers(stepDt, truckBody, focusPos, cullDistSq);
    this.updateSnowbankBogging(stepDt, truckBody);
    this.updateSnowPuffs(stepDt);
    this.updateSnowfall(stepDt, focusPos);
  }

  // ============================================================================
  // E. Interactive Ski Slope Safety Fences, Slalom Gates & Knockable Timber Logs
  // ============================================================================

  private buildSlopeObstacles(): void {
    // 1. Pooled flying orange-netting & dark-pole debris shards (zero GC!)
    const shardGeos = [
      new THREE.BoxGeometry(1.15, 0.18, 0.1),
      new THREE.CylinderGeometry(0.055, 0.065, 1.35, 5),
      new THREE.BoxGeometry(0.65, 0.45, 0.08),
    ];
    for (let i = 0; i < SLOPE_SHARD_POOL_SIZE; i++) {
      const mat = flatMat(0xff5a1f, 0.62, 0.08);
      const mesh = new THREE.Mesh(shardGeos[i % shardGeos.length], mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      this.slopeShards.push({
        mesh,
        mat,
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.8,
      });
    }

    const orangeSafetyMat = flatMat(0xff5a1f, 0.52, 0.08);
    const darkSteelMat = flatMat(0x1e293b, 0.52, 0.08);
    const redGateMat = flatMat(0xdc2626, 0.6, 0.08);
    const blueGateMat = flatMat(0x2563eb, 0.6, 0.08);
    const timberMat = flatMat(0x6b4423, 0.85, 0.05);
    const snowCapMat = flatMat(0xf8fafc, 0.82, 0.05);

    // 2. Smashable / Bouncy Orange Ski-Course Safety Net Fences along the 3 slope flanks
    const fenceLines: ReadonlyArray<{ z: number; startX: number; endX: number; step: number }> = [
      { z: -90.5, startX: 108, endX: 220, step: 14 },
      { z: -43.5, startX: 124, endX: 218, step: 15.5 },
      { z: 41.5, startX: 108, endX: 220, step: 14 },
    ];

    for (const line of fenceLines) {
      for (let fx = line.startX; fx < line.endX; fx += line.step) {
        const nextX = Math.min(line.endX, fx + line.step);
        const midX = (fx + nextX) * 0.5;
        const segDx = nextX - fx;
        const yA = this.getTerrainY(fx, line.z);
        const yB = this.getTerrainY(nextX, line.z);
        const midY = (yA + yB) * 0.5;
        const segLen = Math.hypot(segDx, yB - yA);
        const segTheta = Math.atan2(yB - yA, segDx);

        const segGroup = new THREE.Group();
        segGroup.position.set(midX, midY, line.z);

        // Left & right flex poles in local coordinates around (midX, midY)
        const poleLeft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.065, 1.65, 5),
          darkSteelMat
        );
        poleLeft.position.set(-segDx * 0.5, yA - midY + 0.78, 0);
        segGroup.add(poleLeft);

        const poleRight = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.065, 1.65, 5),
          darkSteelMat
        );
        poleRight.position.set(segDx * 0.5, yB - midY + 0.78, 0);
        segGroup.add(poleRight);

        // 3 Orange safety net horizontal bands following exact slope angle
        for (const bandY of [0.55, 0.96, 1.36]) {
          const band = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.16, 0.08), orangeSafetyMat);
          band.position.set(0, bandY, 0);
          band.rotation.z = segTheta;
          segGroup.add(band);
        }

        // 3 Vertical orange netting slats
        const slats = 3;
        for (let s = 1; s <= slats; s++) {
          const f = s / (slats + 1) - 0.5;
          const sx = f * segDx;
          const sy = f * (yB - yA);
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.95, 0.07), orangeSafetyMat);
          slat.position.set(sx, sy + 0.95, 0);
          segGroup.add(slat);
        }

        mergeStaticChildren(segGroup, { castShadow: false, receiveShadow: true });
        this.scene.add(segGroup);

        // Sensor collider aligned with slope so cars/props ALSO trigger fence smashes cleanly!
        const body = new CANNON.Body({
          mass: 0,
          shape: new CANNON.Box(new CANNON.Vec3(segLen * 0.5, 0.88, 0.28)),
          position: new CANNON.Vec3(midX, midY + 0.88, line.z),
          collisionFilterGroup: COLLISION_GROUPS.STATIC,
          collisionFilterMask:
            COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE | COLLISION_GROUPS.PROP,
          collisionResponse: false,
        });
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), segTheta);
        this.world.addBody(body);

        const rec: SlopeFenceRecord = {
          mesh: segGroup,
          body,
          midX,
          midY,
          z: line.z,
          halfLenX: segDx * 0.5,
          segTheta,
          basePos: new THREE.Vector3(midX, midY, line.z),
          wobbleTimer: 0,
          bounceCooldown: 0,
          smashed: false,
          flyingAge: 0,
          vel: new THREE.Vector3(),
          rotVel: new THREE.Vector3(),
          pendingHitVel: null,
        };

        body.addEventListener('collide', (ev: CollideEventLike) => {
          if (rec.smashed || rec.pendingHitVel) return;
          const other = ev.body;
          const spd = Math.hypot(other.velocity.x, other.velocity.z);
          if (spd > 4.4) {
            rec.pendingHitVel = new THREE.Vector3(
              other.velocity.x,
              other.velocity.y,
              other.velocity.z
            );
          }
        });

        this.slopeFences.push(rec);
      }
    }

    // 3. Smashable Red / Blue Slalom Race Gates zigzagging down the pistes
    const slalomCourses: ReadonlyArray<{ baseZ: number; swing: number }> = [
      { baseZ: 26, swing: 6.4 },
      { baseZ: -76, swing: 5.8 },
    ];
    for (const course of slalomCourses) {
      for (let g = 0; g < 9; g++) {
        const gx = 108 + g * 13.0;
        const gz = course.baseZ + (g % 2 === 0 ? -course.swing : course.swing);
        const gy = this.getTerrainY(gx, gz);
        const isRed = g % 2 === 0;
        const gateMat = isRed ? redGateMat : blueGateMat;

        const gateGroup = new THREE.Group();
        gateGroup.position.set(gx, gy, gz);
        for (const pz of [-1.4, 1.4]) {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), gateMat);
          pole.position.set(0, 1.1, pz);
          gateGroup.add(pole);
        }
        const flag = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 2.7), gateMat);
        flag.position.set(0, 1.85, 0);
        gateGroup.add(flag);

        mergeStaticChildren(gateGroup, { castShadow: false, receiveShadow: true });
        this.scene.add(gateGroup);

        const body = new CANNON.Body({
          mass: 0,
          shape: new CANNON.Box(new CANNON.Vec3(0.28, 1.1, 1.5)),
          position: new CANNON.Vec3(gx, gy + 1.1, gz),
          collisionFilterGroup: COLLISION_GROUPS.STATIC,
          collisionFilterMask:
            COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE | COLLISION_GROUPS.PROP,
          collisionResponse: false,
        });
        this.world.addBody(body);

        const gateRec: SlalomGateRecord = {
          mesh: gateGroup,
          body,
          x: gx,
          y: gy,
          z: gz,
          smashed: false,
          flyingAge: 0,
          vel: new THREE.Vector3(),
          rotVel: new THREE.Vector3(),
          pendingHitVel: null,
        };

        body.addEventListener('collide', (ev: CollideEventLike) => {
          if (gateRec.smashed || gateRec.pendingHitVel) return;
          const other = ev.body;
          const spd = Math.hypot(other.velocity.x, other.velocity.z);
          if (spd > 2.0) {
            gateRec.pendingHitVel = new THREE.Vector3(
              other.velocity.x,
              other.velocity.y,
              other.velocity.z
            );
          }
        });

        this.slalomGates.push(gateRec);
      }
    }

    // 4. Heavy Knockable & Grabbable Fallen-Log Chicane Obstacles on the Pistes
    const logSpecs: ReadonlyArray<{ x: number; z: number; yaw: number }> = [
      { x: 184, z: -78, yaw: 0.28 },
      { x: 208, z: 24, yaw: -0.32 },
      { x: 150, z: 30, yaw: 0.25 },
    ];

    for (let i = 0; i < logSpecs.length; i++) {
      const spec = logSpecs[i];
      const gy = this.getTerrainY(spec.x, spec.z);

      const logRoot = new THREE.Group();
      const logMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 5.2, 7), timberMat);
      logMesh.rotation.x = Math.PI / 2;
      logRoot.add(logMesh);

      const logSnow = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 4.7), snowCapMat);
      logSnow.position.set(0.06, 0.36, 0);
      logRoot.add(logSnow);

      mergeStaticChildren(logRoot, { castShadow: false, receiveShadow: true });
      logRoot.userData.chipperMaterial = 'wood';
      logRoot.position.set(spec.x, gy + 0.46, spec.z);
      logRoot.rotation.y = -spec.yaw;
      this.scene.add(logRoot);

      const logBody = new CANNON.Body({
        mass: 58,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.46, 0.44, 2.55)),
        position: new CANNON.Vec3(spec.x, gy + 0.46, spec.z),
        linearDamping: 0.3,
        angularDamping: 0.35,
        allowSleep: true,
        sleepSpeedLimit: 0.24,
        sleepTimeLimit: 0.85,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: DYNAMIC_COLLISION_MASK,
      });
      logBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), -spec.yaw);
      logBody.sleep();
      this.world.addBody(logBody);

      const logEntity: GrabbableEntity = {
        id: `alpine_log_${i}`,
        kind: 'debris',
        label: 'Alpine Timber Log',
        body: logBody,
        mesh: logRoot,
        mass: 58,
        hopperFillValue: 18,
        cashValue: 0,
        menaceValue: 6,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0,
        onGrabStart: () => {
          logEntity.isGrabbed = true;
          logBody.wakeUp();
        },
        onGrabEnd: () => {
          logEntity.isGrabbed = false;
          logBody.wakeUp();
        },
        onHoppered: () => {
          logEntity.isInHopper = true;
        },
      };

      const logRec: SlopeLogRecord = {
        entity: logEntity,
        root: logRoot,
        hitCooldown: 0,
        wasHoppered: false,
        pendingHitPos: null,
      };

      logBody.addEventListener('collide', (ev: CollideEventLike) => {
        if (logRec.hitCooldown > 0 || logRec.pendingHitPos) return;
        const other = ev.body;
        if ((other.collisionFilterGroup & (COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE)) === 0) {
          return;
        }
        const impactSpd = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        if (impactSpd > 2.2) {
          logRec.pendingHitPos = new THREE.Vector3(
            logBody.position.x,
            logBody.position.y + 0.4,
            logBody.position.z
          );
        }
      });

      this.grabbables.push(logEntity);
      this.slopeLogs.push(logRec);
    }
  }

  private spawnSlopeShard(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: number
  ): void {
    const s = this.slopeShards[this.nextSlopeShardIndex];
    this.nextSlopeShardIndex = (this.nextSlopeShardIndex + 1) % SLOPE_SHARD_POOL_SIZE;
    s.active = true;
    s.age = 0;
    s.maxAge = 2.4 + Math.random() * 1.1;
    s.mat.color.setHex(color);
    s.pos.set(x, y, z);
    s.vel.set(vx, vy, vz);
    s.rotVel.set(
      (Math.random() - 0.5) * 11,
      (Math.random() - 0.5) * 11,
      (Math.random() - 0.5) * 11
    );
    s.mesh.position.copy(s.pos);
    s.mesh.scale.setScalar(1);
    s.mesh.visible = true;
  }

  private smashSlopeFence(rec: SlopeFenceRecord, impactVel: THREE.Vector3): void {
    if (rec.smashed) return;
    rec.smashed = true;
    rec.pendingHitVel = null;
    rec.flyingAge = 0;
    this.world.removeBody(rec.body);

    const spd = Math.max(5.5, Math.min(18, Math.hypot(impactVel.x, impactVel.z)));
    const inv = spd > 0.01 ? 1 / Math.max(0.01, Math.hypot(impactVel.x, impactVel.z)) : 0;
    const dirX = inv > 0 ? impactVel.x * inv : -1;
    const dirZ = inv > 0 ? impactVel.z * inv : 0;

    rec.vel.set(
      dirX * spd * 0.65 + (Math.random() - 0.5) * 3.0,
      3.8 + Math.random() * 2.6,
      dirZ * spd * 0.72 + (Math.random() - 0.5) * 3.5
    );
    rec.rotVel.set(
      (Math.random() - 0.5) * 5.2,
      (Math.random() - 0.5) * 4.5,
      (Math.random() - 0.5) * 5.2
    );

    // Burst flying orange netting slats & dark steel pole splinters!
    for (let k = 0; k < 4; k++) {
      const ox = (Math.random() - 0.5) * rec.halfLenX * 1.4;
      this.spawnSlopeShard(
        rec.midX + ox,
        rec.midY + 0.8 + Math.random() * 0.6,
        rec.z + (Math.random() - 0.5) * 0.5,
        dirX * spd * 0.8 + (Math.random() - 0.5) * 5.5,
        4.2 + Math.random() * 4.2,
        dirZ * spd * 0.8 + (Math.random() - 0.5) * 5.5,
        k === 0 ? 0x1e293b : 0xff5a1f
      );
    }

    // Crisp burst of white Alpine snow puffs!
    for (let k = 0; k < 10; k++) {
      const ox = (Math.random() - 0.5) * rec.halfLenX * 1.5;
      this.spawnSnowPuff(
        rec.midX + ox,
        rec.midY + 0.6 + Math.random() * 0.8,
        rec.z + (Math.random() - 0.5) * 0.8,
        dirX * 3.5 + (Math.random() - 0.5) * 5.2,
        2.5 + Math.random() * 4.2,
        dirZ * 3.5 + (Math.random() - 0.5) * 5.2,
        0.42,
        1.15,
        0.65 + Math.random() * 0.35,
        10.5
      );
    }

    this.callbacks.onSlopePropSmashed?.('fence', new THREE.Vector3(rec.midX, rec.midY + 0.9, rec.z));
  }

  private smashSlalomGate(gate: SlalomGateRecord, impactVel: THREE.Vector3): void {
    if (gate.smashed) return;
    gate.smashed = true;
    gate.pendingHitVel = null;
    gate.flyingAge = 0;
    this.world.removeBody(gate.body);

    const spd = Math.max(6.0, Math.min(20, Math.hypot(impactVel.x, impactVel.z)));
    const inv = Math.hypot(impactVel.x, impactVel.z) > 0.01 ? 1 / Math.hypot(impactVel.x, impactVel.z) : 0;
    const dirX = inv > 0 ? impactVel.x * inv : -1;
    const dirZ = inv > 0 ? impactVel.z * inv : 0;

    gate.vel.set(
      dirX * spd * 0.78 + (Math.random() - 0.5) * 3.2,
      4.5 + Math.random() * 3.2,
      dirZ * spd * 0.78 + (Math.random() - 0.5) * 3.2
    );
    gate.rotVel.set(
      (Math.random() - 0.5) * 8.5,
      (Math.random() - 0.5) * 7.5,
      (Math.random() - 0.5) * 8.5
    );

    for (let k = 0; k < 6; k++) {
      this.spawnSnowPuff(
        gate.x + (Math.random() - 0.5) * 0.8,
        gate.y + 0.5 + Math.random() * 1.1,
        gate.z + (Math.random() - 0.5) * 2.2,
        dirX * 3.0 + (Math.random() - 0.5) * 4.5,
        2.2 + Math.random() * 3.8,
        dirZ * 3.0 + (Math.random() - 0.5) * 4.5,
        0.35,
        0.95,
        0.55 + Math.random() * 0.3,
        10.0
      );
    }

    this.callbacks.onSlopePropSmashed?.(
      'slalom_gate',
      new THREE.Vector3(gate.x, gate.y + 1.1, gate.z)
    );
  }

  private updateSlopeObstacles(
    dt: number,
    truckBody: CANNON.Body,
    focusPos: THREE.Vector3,
    cullDistSq: number
  ): void {
    const tx = truckBody.position.x;
    const ty = truckBody.position.y;
    const tz = truckBody.position.z;
    const truckSpd = Math.hypot(truckBody.velocity.x, truckBody.velocity.z);
    const truckOnSlope = this.attachedChairIndex === -1 && tx >= 98 && tx <= 232;

    // 1. Update Orange Safety Net Fences (bouncy pushback at low speed, crunchy smash at medium/high speed!)
    for (let i = 0; i < this.slopeFences.length; i++) {
      const f = this.slopeFences[i];
      if (f.bounceCooldown > 0) f.bounceCooldown = Math.max(0, f.bounceCooldown - dt);

      if (!f.smashed) {
        if (f.pendingHitVel) {
          this.smashSlopeFence(f, f.pendingHitVel);
          continue;
        }

        // Distance-cull far intact fence segments
        const dxF = f.midX - focusPos.x;
        const dzF = f.z - focusPos.z;
        f.mesh.visible = dxF * dxF + dzF * dzF <= cullDistSq;

        if (f.wobbleTimer > 0) {
          f.wobbleTimer = Math.max(0, f.wobbleTimer - dt);
          const wobble = Math.sin(f.wobbleTimer * 38) * 0.14 * (f.wobbleTimer / 0.35);
          f.mesh.rotation.x = wobble;
          if (f.wobbleTimer === 0) f.mesh.rotation.x = 0;
        }

        // Direct swept-box check against truckBody so fast downhill runs NEVER tunnel through fences!
        if (
          truckOnSlope &&
          Math.abs(tx - f.midX) <= f.halfLenX + 1.55 &&
          Math.abs(tz - f.z) <= 1.95 &&
          Math.abs(ty - (f.midY + 1.1)) <= 3.2
        ) {
          if (truckSpd >= 4.8) {
            // Crunchy smash through the orange netting!
            this.tmpVecA.set(truckBody.velocity.x, truckBody.velocity.y, truckBody.velocity.z);
            this.smashSlopeFence(f, this.tmpVecA);
            // Physical crunch resistance + slight hop so the player really feels breaking the fence
            truckBody.velocity.x *= 0.88;
            truckBody.velocity.z *= 0.82;
            truckBody.velocity.y = Math.max(truckBody.velocity.y, 0.85);
          } else if (f.bounceCooldown <= 0) {
            // Taut safety-net elastic pushback at gentle speed!
            f.bounceCooldown = 0.28;
            f.wobbleTimer = 0.35;
            const pushSign = tz >= f.z ? 1 : -1;
            truckBody.velocity.z = pushSign * Math.max(2.6, Math.abs(truckBody.velocity.z) * 0.75);
            truckBody.velocity.x *= 0.82;
            for (let k = 0; k < 4; k++) {
              this.spawnSnowPuff(
                tx,
                f.midY + 0.65,
                f.z,
                (Math.random() - 0.5) * 3.0,
                1.8 + Math.random() * 2.0,
                pushSign * (1.8 + Math.random() * 2.0),
                0.3,
                0.85,
                0.45,
                9.5
              );
            }
          }
        }
      } else if (f.mesh.visible) {
        f.flyingAge += dt;
        if (f.flyingAge < 2.2) {
          f.vel.y -= 13.5 * dt;
          f.mesh.position.addScaledVector(f.vel, dt);
          f.mesh.rotation.x += f.rotVel.x * dt;
          f.mesh.rotation.y += f.rotVel.y * dt;
          f.mesh.rotation.z += f.rotVel.z * dt;
          const floorY = this.getTerrainY(f.mesh.position.x, f.mesh.position.z) + 0.2;
          if (f.mesh.position.y < floorY) {
            f.mesh.position.y = floorY;
            f.vel.y = Math.abs(f.vel.y) * 0.28;
            f.vel.x *= 0.68;
            f.vel.z *= 0.68;
            f.rotVel.multiplyScalar(0.65);
          }
        } else if (f.flyingAge < 3.0) {
          const shrink = Math.max(0.02, 1 - (f.flyingAge - 2.2) / 0.8);
          f.mesh.scale.setScalar(shrink);
        } else {
          f.mesh.visible = false;
        }
      }
    }

    // 2. Update Smashable Red / Blue Slalom Race Gates
    for (let i = 0; i < this.slalomGates.length; i++) {
      const gate = this.slalomGates[i];
      if (!gate.smashed) {
        if (gate.pendingHitVel) {
          this.smashSlalomGate(gate, gate.pendingHitVel);
          continue;
        }

        const dxG = gate.x - focusPos.x;
        const dzG = gate.z - focusPos.z;
        gate.mesh.visible = dxG * dxG + dzG * dzG <= cullDistSq;

        if (
          truckOnSlope &&
          Math.abs(tx - gate.x) <= 2.05 &&
          Math.abs(tz - gate.z) <= 2.45 &&
          Math.abs(ty - (gate.y + 1.1)) <= 3.0
        ) {
          this.tmpVecA.set(truckBody.velocity.x, truckBody.velocity.y, truckBody.velocity.z);
          this.smashSlalomGate(gate, this.tmpVecA);
        }
      } else if (gate.mesh.visible) {
        gate.flyingAge += dt;
        if (gate.flyingAge < 2.1) {
          gate.vel.y -= 13.8 * dt;
          gate.mesh.position.addScaledVector(gate.vel, dt);
          gate.mesh.rotation.x += gate.rotVel.x * dt;
          gate.mesh.rotation.y += gate.rotVel.y * dt;
          gate.mesh.rotation.z += gate.rotVel.z * dt;
          const floorY = this.getTerrainY(gate.mesh.position.x, gate.mesh.position.z) + 0.18;
          if (gate.mesh.position.y < floorY) {
            gate.mesh.position.y = floorY;
            gate.vel.y = Math.abs(gate.vel.y) * 0.25;
            gate.vel.x *= 0.65;
            gate.vel.z *= 0.65;
            gate.rotVel.multiplyScalar(0.6);
          }
        } else if (gate.flyingAge < 2.8) {
          const shrink = Math.max(0.02, 1 - (gate.flyingAge - 2.1) / 0.7);
          gate.mesh.scale.setScalar(shrink);
        } else {
          gate.mesh.visible = false;
        }
      }
    }

    // 3. Sync & Update Dynamic Knockable Fallen-Log Chicane Obstacles
    for (let i = 0; i < this.slopeLogs.length; i++) {
      const log = this.slopeLogs[i];
      if (log.hitCooldown > 0) log.hitCooldown = Math.max(0, log.hitCooldown - dt);

      if (log.pendingHitPos) {
        const hitPos = log.pendingHitPos;
        log.pendingHitPos = null;
        log.hitCooldown = 0.55;
        for (let k = 0; k < 10; k++) {
          this.spawnSnowPuff(
            hitPos.x + (Math.random() - 0.5) * 1.6,
            hitPos.y + Math.random() * 0.4,
            hitPos.z + (Math.random() - 0.5) * 2.2,
            (Math.random() - 0.5) * 5.2,
            2.4 + Math.random() * 3.8,
            (Math.random() - 0.5) * 5.2,
            0.38,
            1.05,
            0.6 + Math.random() * 0.3,
            10.5
          );
        }
        this.callbacks.onSlopePropSmashed?.('log', hitPos);
      }

      if (log.root.userData.blackHoleAbsorbed) continue;
      if (log.wasHoppered && !log.entity.isInHopper) {
        log.wasHoppered = false;
        log.entity.body.wakeUp();
      }
      if (!log.entity.isInHopper) {
        const b = log.entity.body;
        // Keep knocked logs cleanly resting above the sloped mountain terrain
        const floorY = this.getTerrainY(b.position.x, b.position.z) + 0.42;
        if (!log.entity.isGrabbed && b.position.y < floorY) {
          b.position.y = floorY;
          if (b.velocity.y < 0) b.velocity.y = -b.velocity.y * 0.25;
        }
        const dxL = b.position.x - focusPos.x;
        const dyL = b.position.y - focusPos.y;
        const dzL = b.position.z - focusPos.z;
        const visible = log.entity.isGrabbed || dxL * dxL + dyL * dyL + dzL * dzL <= cullDistSq;
        log.root.visible = visible;
        if (visible) {
          log.root.position.set(b.position.x, b.position.y, b.position.z);
          log.root.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
        }
      } else {
        log.wasHoppered = true;
      }
    }

    // 4. Update Pooled Flying Slope Debris Shards
    for (let i = 0; i < this.slopeShards.length; i++) {
      const s = this.slopeShards[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vel.y -= 13.8 * dt;
      s.pos.addScaledVector(s.vel, dt);
      const floorY = this.getTerrainY(s.pos.x, s.pos.z) + 0.1;
      if (s.pos.y < floorY) {
        s.pos.y = floorY;
        s.vel.y = Math.abs(s.vel.y) * 0.3;
        s.vel.x *= 0.72;
        s.vel.z *= 0.72;
      }
      s.mesh.position.copy(s.pos);
      s.mesh.rotation.x += s.rotVel.x * dt;
      s.mesh.rotation.y += s.rotVel.y * dt;
      s.mesh.rotation.z += s.rotVel.z * dt;
      const lifeLeft = s.maxAge - s.age;
      if (lifeLeft < 0.7) {
        s.mesh.scale.setScalar(Math.max(0.02, lifeLeft / 0.7));
      }
    }
  }

  private updateSkiJumpKickers(dt: number, truckBody: CANNON.Body): void {
    if (this.skiJumpLaunchCooldown > 0) {
      this.skiJumpLaunchCooldown = Math.max(0, this.skiJumpLaunchCooldown - dt);
    }
    if (this.attachedChairIndex !== -1) return;

    const tx = truckBody.position.x;
    const ty = truckBody.position.y;
    const tz = truckBody.position.z;
    if (tx < 114 || tx > 206) return;

    const kickerSpecs: ReadonlyArray<readonly [number, number]> = [
      [196, -34],
      [164, 18],
      [136, -28],
      [122, 32],
    ];
    const halfW = 4.9;
    const getBaseSlopeY = (x: number): number => {
      if (x <= 96) return 0;
      if (x >= 228) return 42.0;
      return ((x - 96) / 132) * 42.0;
    };

    for (let i = 0; i < kickerSpecs.length; i++) {
      const [kx, kz] = kickerSpecs[i];
      if (Math.abs(tz - kz) > halfW) continue;
      const xIn = kx + 7.2;
      const xLip = kx - 4.0;
      const xFoot = kx - 6.2;
      if (tx < xFoot || tx > xIn) continue;

      const rampY = this.layout.getTerrainHeightAt?.(tx, tz) ?? getBaseSlopeY(tx);
      const minChassisY = rampY + 1.05;

      // Smoothly lift truck onto the snow kicker ramp with ZERO wedging or bumper snag!
      if (ty < minChassisY + 0.35) {
        if (ty < minChassisY) {
          truckBody.position.y = minChassisY;
        }
        const vx = truckBody.velocity.x;
        // Climbing the kicker deck downhill (-X) -> impart smooth upward ramp velocity
        if (vx < -2.0 && tx >= xLip - 0.2) {
          const targetVy = Math.min(8.5, Math.abs(vx) * 0.34);
          if (truckBody.velocity.y < targetVy) {
            truckBody.velocity.y = targetVy;
          }
        }
      }

      // Juicy ski-jump launch boost when crossing the checkered takeoff lip downhill!
      if (
        this.skiJumpLaunchCooldown <= 0 &&
        tx >= xLip - 1.3 &&
        tx <= xLip + 1.1 &&
        ty <= minChassisY + 1.2 &&
        truckBody.velocity.x < -4.5
      ) {
        this.skiJumpLaunchCooldown = 1.4;
        const downhillSpeed = Math.abs(truckBody.velocity.x);
        const launchVy = THREE.MathUtils.clamp(downhillSpeed * 0.62 + 4.0, 6.8, 14.5);
        truckBody.velocity.y = Math.max(truckBody.velocity.y, launchVy);
        truckBody.velocity.x -= 2.2;
        for (let s = 0; s < 10; s++) {
          this.spawnSnowPuff(
            tx + (Math.random() - 0.5) * 2.2,
            rampY + 0.25,
            tz + (Math.random() - 0.5) * 2.6,
            (Math.random() - 0.5) * 4.5,
            2.5 + Math.random() * 4.5,
            (Math.random() - 0.5) * 4.5,
            0.45,
            1.4,
            0.75
          );
        }
      }
      break;
    }
  }

  private updateSkiLift(dt: number, truckBody: CANNON.Body): void {
    // Spin bullwheels & tower pulley wheels in sync with cable motion
    const bullwheelOmega = LIFT_UPHILL_SPEED_MPS / LIFT_HALF_GAUGE;
    for (let i = 0; i < this.bullwheels.length; i++) {
      this.bullwheels[i].rotation.y -= bullwheelOmega * dt;
    }
    const pulleyOmega = LIFT_UPHILL_SPEED_MPS / 0.24;
    for (let i = 0; i < this.towerPulleys.length; i++) {
      this.towerPulleys[i].rotation.z -= pulleyOmega * dt;
    }

    // Advance all 6 ski lift chairs around the loop
    for (let i = 0; i < this.liftChairs.length; i++) {
      const chair = this.liftChairs[i];
      chair.phase = (chair.phase + this.liftPhaseSpeed * dt) % 1;

      const sample = this.sampleLiftLoop(chair.phase, this.tmpVecA);
      chair.root.position.copy(this.tmpVecA);
      chair.root.rotation.y = sample.yaw;

      const isCarryingTruck = this.attachedChairIndex === i;
      const swayAmp = isCarryingTruck ? 0.095 : 0.045;
      chair.swingPivot.rotation.x = Math.sin(this.elapsed * 2.1 + chair.swayPhase) * swayAmp;
      chair.swingPivot.rotation.z = Math.cos(this.elapsed * 1.65 + chair.swayPhase) * (swayAmp * 0.7);

      // Update pulsing yellow-cyan grab beacon (visible on uphill chairs near base / lower slope)
      const showBeacon =
        this.attachedChairIndex === -1 &&
        sample.isUphill &&
        chair.phase < 0.30;
      chair.beaconGroup.visible = showBeacon;
      if (showBeacon) {
        chair.beaconGroup.rotation.y += dt * 3.2;
        const pulse = 1 + Math.sin(this.elapsed * 6.5 + chair.swayPhase) * 0.16;
        chair.beaconGroup.scale.setScalar(pulse);
      }

      // Sync kinematic proxy body to bottom safety bar world pos
      chair.root.updateMatrixWorld(true);
      chair.grabAnchor.getWorldPosition(this.tmpVecB);
      chair.entity.body.position.set(this.tmpVecB.x, this.tmpVecB.y, this.tmpVecB.z);
      chair.entity.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), sample.yaw);

      // Grabbable ONLY while on uphill leg (phase < 0.46) and truck isn't already riding
      if (!isCarryingTruck) {
        chair.entity.isInHopper = !(sample.isUphill && this.attachedChairIndex === -1);
      }
    }

    // Update attached truck ride!
    if (this.attachedChairIndex !== -1) {
      this.rideElapsed += dt;
      const chair = this.liftChairs[this.attachedChairIndex];
      const uphillT =
        chair.phase < LIFT_UPHILL_END_PHASE ? chair.phase / LIFT_UPHILL_END_PHASE : 1.0;

      // Auto-detach cleanly onto the flat Summit Plateau at top of slope!
      if (! (chair.phase < LIFT_UPHILL_END_PHASE) || uphillT >= 0.94) {
        this.detachTruckFromChair(truckBody, true);
        return;
      }

      chair.grabAnchor.getWorldPosition(this.tmpVecB);
      const swayZ = Math.sin(this.elapsed * 2.0 + chair.swayPhase) * 0.24;
      const swayX = Math.cos(this.elapsed * 1.5 + chair.swayPhase) * 0.12;

      const targetX = this.tmpVecB.x + swayX;
      const targetZ = this.tmpVecB.z + swayZ;
      const terrainY = this.getTerrainY(targetX, targetZ);
      const targetY = Math.max(this.tmpVecB.y - 3.2, terrainY + 1.35);

      const followAlpha = 1 - Math.exp(-12 * dt);
      truckBody.position.x += (targetX - truckBody.position.x) * followAlpha;
      truckBody.position.y += (targetY - truckBody.position.y) * followAlpha;
      truckBody.position.z += (targetZ - truckBody.position.z) * followAlpha;

      // Ensure truck never dips below slope clearance
      if (truckBody.position.y < terrainY + 1.35) {
        truckBody.position.y = terrainY + 1.35;
      }

      // Cancel gravity/velocity so truck dangles smoothly like a cable car
      truckBody.velocity.set(0, 0, 0);
      truckBody.angularVelocity.set(0, 0, 0);
      truckBody.force.set(0, 0, 0);
      truckBody.torque.set(0, 0, 0);
      truckBody.wakeUp();

      // Face uphill (+X world => local -Z at yaw = -PI/2) with gentle dangling pitch & roll sway
      const swayPitch = Math.sin(this.elapsed * 1.85 + chair.swayPhase) * 0.055;
      const swayRoll = Math.cos(this.elapsed * 2.0 + chair.swayPhase) * 0.07;
      this.tmpEuler.set(swayPitch, -Math.PI * 0.5, swayRoll, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpQuatB.set(
        truckBody.quaternion.x,
        truckBody.quaternion.y,
        truckBody.quaternion.z,
        truckBody.quaternion.w
      );
      this.tmpQuatB.slerp(this.tmpQuat, Math.min(1, dt * 8));
      truckBody.quaternion.set(this.tmpQuatB.x, this.tmpQuatB.y, this.tmpQuatB.z, this.tmpQuatB.w);
    }
  }

  private updateSnowmen(focusPos: THREE.Vector3, cullDistSq: number): void {
    for (let i = 0; i < this.snowmen.length; i++) {
      const s = this.snowmen[i];
      if (s.smashed) continue;
      if (s.root.userData.blackHoleAbsorbed) continue;

      if (s.root.userData.blackHolePulled) {
        s.root.userData.blackHolePulled = false;
      }

      // Respect hopper ejection (e.g. Mech transform or illegal dump)
      if (s.wasHoppered && !s.entity.isInHopper) {
        s.wasHoppered = false;
        s.entity.body.wakeUp();
      }

      if (!s.entity.isInHopper) {
        const b = s.entity.body;
        const dx = b.position.x - focusPos.x;
        const dy = b.position.y - focusPos.y;
        const dz = b.position.z - focusPos.z;
        const visible = s.entity.isGrabbed || dx * dx + dy * dy + dz * dz <= cullDistSq;
        s.root.visible = visible;
        if (visible) {
          s.root.position.set(b.position.x, b.position.y, b.position.z);
          s.root.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
        }
      }
    }
  }

  private updateSkiers(
    dt: number,
    truckBody: CANNON.Body,
    focusPos: THREE.Vector3,
    cullDistSq: number
  ): void {
    const truckX = truckBody.position.x;
    const truckZ = truckBody.position.z;

    for (let i = 0; i < this.skiers.length; i++) {
      const skier = this.skiers[i];
      const { body } = skier.entity;
      const { rig } = skier;

      if (rig.root.userData.blackHoleAbsorbed) {
        skier.activeBubble = null;
        continue;
      }

      if (rig.root.userData.blackHolePulled) {
        rig.root.userData.blackHolePulled = false;
        rig.root.visible = true;
        skier.animTime += dt;
        const flail = Math.sin(skier.animTime * 22);
        rig.leftArmPivot.rotation.set(-2.5 + flail * 0.5, 0, -0.45);
        rig.rightArmPivot.rotation.set(-2.5 - flail * 0.5, 0, 0.45);
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
        continue;
      }

      skier.animTime += dt;
      if (skier.hitCooldown > 0) skier.hitCooldown = Math.max(0, skier.hitCooldown - dt);
      if (skier.speechCooldown > 0) skier.speechCooldown = Math.max(0, skier.speechCooldown - dt);

      // Respect hopper ejection (Mech transform / illegal dump)
      if (skier.state === 'hoppered' && !skier.entity.isInHopper) {
        skier.state = 'tumbled';
        skier.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
      }

      const dxFocus = body.position.x - focusPos.x;
      const dyFocus = body.position.y - focusPos.y;
      const dzFocus = body.position.z - focusPos.z;
      const withinCull =
        skier.state === 'grabbed' ||
        skier.state === 'hoppered' ||
        skier.entity.isGrabbed ||
        skier.entity.isInHopper ||
        dxFocus * dxFocus + dyFocus * dyFocus + dzFocus * dzFocus <= cullDistSq;

      if (skier.state !== 'hoppered' && !skier.entity.isInHopper) {
        rig.root.visible = withinCull;
      }

      if (skier.state === 'skiing') {
        if (skier.behavior === 'road_crosser') {
          this.updateRoadCrosserSkier(skier, dt, truckX, truckZ, withinCull);
        } else {
          this.updateMountainCarverSkier(skier, dt, truckX, truckZ, withinCull);
        }
      } else if (skier.state === 'grabbed') {
        const t = skier.animTime * 16;
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.leftArmPivot.rotation.set(-2.2 + Math.sin(t) * 0.8, 0, -0.5);
        rig.rightArmPivot.rotation.set(-2.2 + Math.cos(t * 1.1) * 0.8, 0, 0.5);
        rig.leftLegPivot.rotation.x = Math.sin(t) * 0.65;
        rig.rightLegPivot.rotation.x = -Math.sin(t) * 0.65;
      } else if (skier.state === 'tumbled') {
        skier.tumbleTimer += dt;
        if (withinCull) {
          const t = skier.animTime * 10;
          rig.bodyPivot.rotation.set(0, 0, 0);
          rig.leftArmPivot.rotation.set(Math.sin(t) * 0.7, 0, -0.35);
          rig.rightArmPivot.rotation.set(Math.cos(t) * 0.7, 0, 0.35);
          rig.leftLegPivot.rotation.x = Math.cos(t) * 0.5;
          rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.5;
        }

        const groundY = this.getTerrainY(body.position.x, body.position.z);
        if (
          skier.tumbleTimer > 3.2 &&
          body.velocity.lengthSquared() < 1.2 &&
          body.position.y < groundY + 1.8
        ) {
          skier.state = 'skiing';
          body.angularFactor.set(0, 1, 0);
          body.angularVelocity.set(0, 0, 0);
          body.velocity.set(0, 0.8, 0);
          body.position.y = Math.max(body.position.y, groundY + 0.87);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), skier.yaw);
        }
      } else if (skier.state === 'hoppered') {
        const health = rig.root.userData.hopperHealth as string | undefined;
        rig.bodyPivot.rotation.set(0, 0, 0);
        if (health === 'incapacitated') {
          rig.leftArmPivot.rotation.set(0.2, 0, -0.65);
          rig.rightArmPivot.rotation.set(0.2, 0, 0.65);
          rig.leftLegPivot.rotation.x = 0.1;
          rig.rightLegPivot.rotation.x = -0.1;
        } else {
          const t = skier.animTime * (health === 'injured' ? 6 : 12);
          rig.leftArmPivot.rotation.set(-2.3 + Math.sin(t) * 0.45, 0, -0.35);
          rig.rightArmPivot.rotation.set(-2.3 + Math.cos(t) * 0.45, 0, 0.35);
          rig.leftLegPivot.rotation.x = 0.2;
          rig.rightLegPivot.rotation.x = -0.2;
        }
      }

      // Sync visual rig when NOT inside hopper and visible
      if (skier.state !== 'hoppered' && !skier.entity.isInHopper && withinCull) {
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
      }

      // Update active speech bubble
      if (skier.activeBubble) {
        skier.activeBubble.ttl -= dt;
        if (skier.activeBubble.ttl <= 0) {
          skier.activeBubble = null;
        } else if (skier.state === 'hoppered') {
          rig.root.getWorldPosition(skier.activeBubble.worldPos);
          skier.activeBubble.worldPos.y += 1.25;
        } else {
          skier.activeBubble.worldPos.set(
            body.position.x,
            body.position.y + 1.25,
            body.position.z
          );
        }
      }
    }
  }

  private updateRoadCrosserSkier(
    skier: SkierRecord,
    dt: number,
    truckX: number,
    truckZ: number,
    isVisible: boolean
  ): void {
    const spec = skier.crossing;
    if (!spec) return;
    const { body } = skier.entity;
    const { rig } = skier;

    // Brief turn-around pause at snowbank edges — immediately cut short if truck is nearby!
    const distToTruck = Math.hypot(truckX - body.position.x, truckZ - body.position.z);
    if (skier.crossingPause > 0) {
      skier.crossingPause -= dt * (distToTruck < 28 ? 3.5 : 1.0);
      body.velocity.x *= 0.82;
      body.velocity.z *= 0.82;
      return;
    }

    const curAxisCoord = spec.axis === 'x' ? body.position.x : body.position.z;
    if (skier.crossingDir > 0 && curAxisCoord >= spec.maxCoord) {
      skier.crossingDir = -1;
      skier.crossingPause = 0.65;
    } else if (skier.crossingDir < 0 && curAxisCoord <= spec.minCoord) {
      skier.crossingDir = 1;
      skier.crossingPause = 0.65;
    }

    // Target velocity straight across the road with slight lateral homing back to fixedCoord
    let vx = 0;
    let vz = 0;
    if (spec.axis === 'x') {
      vx = skier.crossingDir * spec.speed;
      vz = THREE.MathUtils.clamp((spec.fixedCoord - body.position.z) * 2.2, -3.5, 3.5);
    } else {
      vz = skier.crossingDir * spec.speed;
      vx = THREE.MathUtils.clamp((spec.fixedCoord - body.position.x) * 2.2, -3.5, 3.5);
    }

    body.wakeUp();
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.velocity.x += (vx - body.velocity.x) * Math.min(1, dt * 8);
    body.velocity.z += (vz - body.velocity.z) * Math.min(1, dt * 8);

    // Keep grounded on terrain
    const groundY = this.getTerrainY(body.position.x, body.position.z);
    if (body.position.y < groundY + 0.85) {
      body.position.y = groundY + 0.85;
      if (body.velocity.y < 0) body.velocity.y = 0;
    }

    const desiredYaw = Math.atan2(vx, vz);
    skier.yaw += shortestAngleDiff(skier.yaw, desiredYaw) * Math.min(1, dt * 10);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), skier.yaw);

    if (isVisible) {
      // Aggressive tuck & pole-pushing animation
      const pump = Math.sin(skier.animTime * 11.5);
      rig.bodyPivot.rotation.set(0.28, 0, Math.sin(skier.animTime * 5.2) * 0.14);
      rig.leftArmPivot.rotation.set(-0.65 + pump * 0.55, 0, -0.2);
      rig.rightArmPivot.rotation.set(-0.65 + pump * 0.55, 0, 0.2);
      rig.leftLegPivot.rotation.x = 0.18 + Math.sin(skier.animTime * 6) * 0.12;
      rig.rightLegPivot.rotation.x = 0.18 - Math.sin(skier.animTime * 6) * 0.12;

      // White snow-spray puffs behind skis!
      skier.sprayAccum += dt * 12;
      while (skier.sprayAccum >= 1) {
        skier.sprayAccum -= 1;
        this.spawnSnowPuff(
          body.position.x - Math.sin(skier.yaw) * 0.7 + (Math.random() - 0.5) * 0.35,
          groundY + 0.18,
          body.position.z - Math.cos(skier.yaw) * 0.7 + (Math.random() - 0.5) * 0.35,
          -vx * 0.18 + (Math.random() - 0.5) * 1.4,
          1.2 + Math.random() * 1.4,
          -vz * 0.18 + (Math.random() - 0.5) * 1.4,
          0.24,
          0.72,
          0.45,
          6.5
        );
      }
    }

    // Shout when zooming right in front of the truck!
    if (distToTruck < 22 && skier.speechCooldown <= 0) {
      this.skierSpeak(skier, pickRandom(SKIER_ZIP_QUOTES), 'cheer', false, 2.4, false);
    }
  }

  private updateMountainCarverSkier(
    skier: SkierRecord,
    dt: number,
    truckX: number,
    truckZ: number,
    isVisible: boolean
  ): void {
    const { body } = skier.entity;
    const { rig } = skier;

    // Loop smoothly back up to summit once reaching the bottom of the slope!
    if (body.position.x <= 92) {
      const resetX = 224;
      const resetZ = skier.carveLaneZ;
      const resetY = this.getTerrainY(resetX, resetZ) + 0.9;
      body.position.set(resetX, resetY, resetZ);
      body.velocity.set(-skier.carveSpeed * 0.6, 0, 0);
      body.angularVelocity.set(0, 0, 0);
      skier.yaw = -Math.PI * 0.5;
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), skier.yaw);
      return;
    }

    // Sinusoidal S-turn carving target Z as a function of X down the mountain
    const angleArg = (224 - body.position.x) * skier.carveFreq + skier.carvePhase;
    const targetZ = skier.carveLaneZ + Math.sin(angleArg) * skier.carveAmpZ;
    const carveSlope = Math.cos(angleArg) * skier.carveAmpZ * skier.carveFreq;

    const vx = -skier.carveSpeed;
    const vz = THREE.MathUtils.clamp(
      carveSlope * skier.carveSpeed * 0.72 + (targetZ - body.position.z) * 2.4,
      -9.5,
      9.5
    );

    body.wakeUp();
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.velocity.x += (vx - body.velocity.x) * Math.min(1, dt * 6.5);
    body.velocity.z += (vz - body.velocity.z) * Math.min(1, dt * 6.5);

    // Follow exact Alpine slope height smoothly
    const groundY = this.getTerrainY(body.position.x, body.position.z);
    const targetY = groundY + 0.85;
    if (body.position.y < targetY) {
      body.position.y = targetY;
      if (body.velocity.y < 0) body.velocity.y = 0;
    } else if (body.position.y > targetY + 0.35 && body.velocity.y > -2) {
      body.velocity.y -= 12 * dt;
    }

    const desiredYaw = Math.atan2(vx, vz);
    skier.yaw += shortestAngleDiff(skier.yaw, desiredYaw) * Math.min(1, dt * 9);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), skier.yaw);

    if (isVisible) {
      // Dramatic carving edge lean into each S-turn!
      const carveLean = THREE.MathUtils.clamp(-vz * 0.055, -0.45, 0.45);
      rig.bodyPivot.rotation.set(0.32, 0, carveLean);
      rig.leftArmPivot.rotation.set(-0.55, 0, -0.35 + carveLean * 0.4);
      rig.rightArmPivot.rotation.set(-0.55, 0, 0.35 + carveLean * 0.4);
      rig.leftLegPivot.rotation.x = 0.24;
      rig.rightLegPivot.rotation.x = 0.24;

      // Extra snow spray roostertail when carving hard edges!
      const sprayRate = 8 + Math.abs(vz) * 1.4;
      skier.sprayAccum += dt * sprayRate;
      while (skier.sprayAccum >= 1) {
        skier.sprayAccum -= 1;
        this.spawnSnowPuff(
          body.position.x + 0.55,
          groundY + 0.2,
          body.position.z + (Math.random() - 0.5) * 0.4,
          1.5 + Math.random() * 1.8,
          1.4 + Math.random() * 1.6,
          -vz * 0.35 + (Math.random() - 0.5) * 1.6,
          0.28,
          0.85,
          0.5,
          7.0
        );
      }
    }

    const distToTruck = Math.hypot(truckX - body.position.x, truckZ - body.position.z);
    if (distToTruck < 20 && skier.speechCooldown <= 0) {
      this.skierSpeak(skier, pickRandom(SKIER_ZIP_QUOTES), 'cheer', false, 2.4, false);
    }
  }

  // ============================================================================
  // Snowbank Bogging, Snow Puffs & Snowfall Updates
  // ============================================================================

  private updateSnowbankBogging(dt: number, truckBody: CANNON.Body): void {
    if (this.snowbankSlowCooldown > 0) {
      this.snowbankSlowCooldown = Math.max(0, this.snowbankSlowCooldown - dt);
    }
    if (this.attachedChairIndex !== -1) return;

    const tx = truckBody.position.x;
    const tz = truckBody.position.z;
    if (!this.layout.isInSnowbank?.(tx, tz)) return;

    const horizSpeed = Math.hypot(truckBody.velocity.x, truckBody.velocity.z);
    if (horizSpeed <= 2.2) return;

    // Apply thick powdery snow drag
    const drag = Math.exp(-2.7 * dt);
    truckBody.velocity.x *= drag;
    truckBody.velocity.z *= drag;

    // Spray white snow puffs from both rear wheels!
    this.tmpQuat.set(
      truckBody.quaternion.x,
      truckBody.quaternion.y,
      truckBody.quaternion.z,
      truckBody.quaternion.w
    );
    const groundY = this.getTerrainY(tx, tz);

    this.snowbankSprayAccum += dt * Math.min(26, horizSpeed * 3.2);
    while (this.snowbankSprayAccum >= 1) {
      this.snowbankSprayAccum -= 1;
      for (const sideX of [-1.05, 1.05] as const) {
        this.tmpVecC.set(sideX, -0.35, 2.15).applyQuaternion(this.tmpQuat);
        const wx = tx + this.tmpVecC.x;
        const wy = Math.max(groundY + 0.18, truckBody.position.y + this.tmpVecC.y);
        const wz = tz + this.tmpVecC.z;
        this.spawnSnowPuff(
          wx + (Math.random() - 0.5) * 0.35,
          wy,
          wz + (Math.random() - 0.5) * 0.35,
          -truckBody.velocity.x * 0.28 + (Math.random() - 0.5) * 2.2,
          2.0 + Math.random() * 2.4,
          -truckBody.velocity.z * 0.28 + (Math.random() - 0.5) * 2.2,
          0.38,
          1.15,
          0.55 + Math.random() * 0.25,
          8.5
        );
      }
    }

    if (this.snowbankSlowCooldown <= 0) {
      this.snowbankSlowCooldown = 0.85;
      this.callbacks.onSnowbankSlow?.();
    }
  }

  private updateSnowPuffs(dt: number): void {
    if (!this.snowPuffInstancedMesh) return;

    for (let i = 0; i < this.snowPuffs.length; i++) {
      const p = this.snowPuffs[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.snowPuffActiveCount = Math.max(0, this.snowPuffActiveCount - 1);
        this.snowPuffInstancedMesh.setMatrixAt(p.instanceIdx, this.zeroMat4);
        this.snowPuffDirty = true;
        continue;
      }

      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rot.x += dt * 3.5;
      p.rot.y += dt * 2.8;

      const t = p.age / p.maxAge;
      // Grow quickly then fade down smoothly at the end
      const sizeCurve = t < 0.65 ? THREE.MathUtils.lerp(p.startScale, p.endScale, t / 0.65) : p.endScale * (1 - (t - 0.65) / 0.35);
      p.scale = Math.max(0.02, sizeCurve);
      this.writeSnowPuffMatrix(p);
    }

    if (this.snowPuffDirty) {
      this.snowPuffInstancedMesh.instanceMatrix.needsUpdate = true;
      this.snowPuffDirty = false;
    }
    this.snowPuffInstancedMesh.visible = this.snowPuffActiveCount > 0;
  }

  private updateSnowfall(dt: number, focusPos: THREE.Vector3): void {
    if (
      !this.snowfallPoints ||
      !this.snowfallPositions ||
      !this.snowfallFallSpeeds ||
      !this.snowfallDriftSeeds
    ) {
      return;
    }

    if (focusPos.y < -20) {
      this.snowfallPoints.visible = false;
      return;
    }
    this.snowfallPoints.visible = true;

    const pos = this.snowfallPositions;
    const speeds = this.snowfallFallSpeeds;
    const seeds = this.snowfallDriftSeeds;
    const boxSize = SNOW_BOX_HALF * 2;
    const minX = focusPos.x - SNOW_BOX_HALF;
    const maxX = focusPos.x + SNOW_BOX_HALF;
    const minZ = focusPos.z - SNOW_BOX_HALF;
    const maxZ = focusPos.z + SNOW_BOX_HALF;
    const minY = focusPos.y - 4;
    const maxY = focusPos.y + (SNOW_BOX_HEIGHT - 4);

    if (!this.snowfallInitialized) {
      this.snowfallInitialized = true;
      for (let i = 0; i < SNOWFLAKE_COUNT; i++) {
        pos[i * 3] = minX + Math.random() * boxSize;
        pos[i * 3 + 1] = minY + Math.random() * SNOW_BOX_HEIGHT;
        pos[i * 3 + 2] = minZ + Math.random() * boxSize;
      }
    }

    const windX = -1.15;
    const windZ = 0.55;

    for (let i = 0; i < SNOWFLAKE_COUNT; i++) {
      const i3 = i * 3;
      const seed = seeds[i];
      let x = pos[i3] + (windX + Math.sin(this.elapsed * 0.9 + seed) * 0.85) * dt;
      let y = pos[i3 + 1] - speeds[i] * dt;
      let z = pos[i3 + 2] + (windZ + Math.cos(this.elapsed * 0.75 + seed) * 0.75) * dt;

      // Wrap seamlessly inside the 56m box centered on focusPos
      if (x < minX) x += boxSize * Math.ceil((minX - x) / boxSize);
      else if (x > maxX) x -= boxSize * Math.ceil((x - maxX) / boxSize);

      if (z < minZ) z += boxSize * Math.ceil((minZ - z) / boxSize);
      else if (z > maxZ) z -= boxSize * Math.ceil((z - maxZ) / boxSize);

      if (y < minY) y += SNOW_BOX_HEIGHT * Math.ceil((minY - y) / SNOW_BOX_HEIGHT);
      else if (y > maxY) y -= SNOW_BOX_HEIGHT * Math.ceil((y - maxY) / SNOW_BOX_HEIGHT);

      pos[i3] = x;
      pos[i3 + 1] = y;
      pos[i3 + 2] = z;
    }

    const attr = this.snowfallPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }
}
