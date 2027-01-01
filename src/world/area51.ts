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
  onPortalTeleport?: (destPos: THREE.Vector3, destYaw: number) => void;
  onEnergyBeamHit?: (pos: THREE.Vector3, isOnFoot: boolean) => void;
  onActivateBlackHoleGenerator?: (pos: THREE.Vector3) => void;
  onStealBlueprints?: (pos: THREE.Vector3) => void;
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

interface MiniUfoRecord {
  entity: GrabbableEntity;
  root: THREE.Group;
  hoverGroup: THREE.Group;
  bobPhase: number;
  bumpCooldown: number;
  wasHoppered: boolean;
  pendingBumpPos: THREE.Vector3 | null;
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
}

interface RoswellAlienRecord {
  id: string;
  entity: GrabbableEntity;
  rig: RoswellAlienRig;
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
  activeBubble: SpeechBubbleSource | null;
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
  bubble: SpeechBubbleSource | null;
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

interface EnergyBeamRigRecord {
  turretPos: THREE.Vector3;
  consolePos: THREE.Vector3;
  groundY: number;
  baseYaw: number;
  turretHeadPivot: THREE.Group;
  beamGroup: THREE.Group;
  beamCoreMesh: THREE.Mesh;
  beamAuraMesh: THREE.Mesh;
  impactOrb: THREE.Mesh;
  consoleLightMat: THREE.MeshBasicMaterial;
  activeTimer: number;
  sweepPhase: number;
  hitCooldown: number;
  sparkAccum: number;
}

interface AntiGravPadRecord {
  pos: THREE.Vector3;
  groundY: number;
  radius: number;
  coreMat: THREE.MeshBasicMaterial;
  rings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }>;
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

const PARTICLE_POOL_SIZE = 48;
const SECURITY_PROJECTILE_POOL_SIZE = 24;
const AMBIENT_ALIEN_COUNT = 6;
const LASER_BEAM_HEIGHTS = [0.75, 1.55, 2.35] as const;
const STARGATE_TRIGGER_RADIUS = 3.6;
const STARGATE_EXIT_OFFSET = 7.5;
const STARGATE_COOLDOWN_SEC = 3.8;
const ENERGY_BEAM_LENGTH = 26.0;
const ENERGY_BEAM_DURATION = 14.0;
const ANTI_GRAV_RADIUS = 6.5;
const ANTI_GRAV_CEILING = 11.0;
const INTERACT_RADIUS = 4.6;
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
  private readonly miniUfos: MiniUfoRecord[] = [];
  private readonly aliens: RoswellAlienRecord[] = [];

  // New Sector 51 experimental installations & VFX systems
  private checkpoint: SecurityCheckpointRecord | null = null;
  private stargateA: StargateRecord | null = null;
  private stargateB: StargateRecord | null = null;
  private stargateCooldown = 0;
  private energyBeamRig: EnergyBeamRigRecord | null = null;
  private antiGravPad: AntiGravPadRecord | null = null;
  private blackHoleGen: BlackHoleGeneratorRecord | null = null;
  private readonly activeBeamUps: AlienBeamUpRecord[] = [];
  private readonly securityProjectiles: SecurityProjectileRecord[] = [];
  private nextProjectileIndex = 0;

  // Shared pulsing materials (O(1) animation across all instances)
  private barrelOozeMat: THREE.MeshStandardMaterial | null = null;
  private ufoRimMat: THREE.MeshStandardMaterial | null = null;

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
    this.initSecurityProjectilePool();
    this.buildLaserGates(layout.area51.laserGates);
    this.spawnRadioactiveBarrels(layout.area51.barrelSpawns);
    this.spawnMiniUfos(layout.area51.miniUfoSpawns);
    this.spawnAmbientRoswellAliens(layout.area51.hangars, layout.area51.miniUfoSpawns);

    if (layout.area51.checkpointPos) {
      this.buildSecurityCheckpoint(layout.area51.checkpointPos);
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
    }
    if (layout.area51.energyBeamPos) {
      this.buildEnergyBeamRig(layout.area51.energyBeamPos);
    }
    if (layout.area51.antiGravPadPos) {
      this.buildAntiGravPad(layout.area51.antiGravPadPos);
    }
    if (layout.area51.blackHoleGenPos) {
      this.buildBlackHoleGenerator(layout.area51.blackHoleGenPos);
    }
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
    if (this.checkpoint?.bubble && this.checkpoint.bubble.ttl > 0) {
      out.push(this.checkpoint.bubble);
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
   * Returns context-sensitive [E] prompt when player is near Sector 51 experimental controls.
   */
  public getInteractPrompt(
    playerPos: THREE.Vector3,
    blueprintsAlreadyStolen: boolean
  ): string | null {
    if (!this.enabled) return null;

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
        if (distConsole <= INTERACT_RADIUS || distReactor <= INTERACT_RADIUS + 0.8) {
          return '🕳️ [E] Activate Experimental Black Hole Generator (DANGER!)';
        }
      }
    }

    if (this.energyBeamRig) {
      const distBeamConsole = Math.hypot(
        playerPos.x - this.energyBeamRig.consolePos.x,
        playerPos.z - this.energyBeamRig.consolePos.z
      );
      if (distBeamConsole <= INTERACT_RADIUS) {
        return this.energyBeamRig.activeTimer > 0
          ? '⚡ [E] Shut Down Destructive Energy Beam Rig'
          : '⚡ [E] Fire Destructive Energy Beam Rig';
      }
    }

    return null;
  }

  /**
   * Attempts to interact with nearby Sector 51 controls (Blueprints Desk, Black Hole Generator, Energy Beam Rig).
   */
  public tryInteract(
    playerPos: THREE.Vector3,
    blueprintsAlreadyStolen: boolean
  ): boolean {
    if (!this.enabled) return false;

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
        if (distConsole <= INTERACT_RADIUS || distReactor <= INTERACT_RADIUS + 0.8) {
          this.blackHoleGen.activated = true;
          this.blackHoleGen.consoleLightMat.color.setHex(0xff2255);
          const spawnPos = this.blackHoleGen.reactorPos.clone().add(new THREE.Vector3(0, 2.4, 0));
          this.emitSparkBurst(spawnPos, 20, COLOR_VIOLET_GLOW, COLOR_PLASMA_CYAN, 4.0, 10.5, 1.15, 4.0);
          this.callbacks.onActivateBlackHoleGenerator?.(spawnPos);
          return true;
        }
      }
    }

    if (this.energyBeamRig) {
      const distBeamConsole = Math.hypot(
        playerPos.x - this.energyBeamRig.consolePos.x,
        playerPos.z - this.energyBeamRig.consolePos.z
      );
      if (distBeamConsole <= INTERACT_RADIUS) {
        if (this.energyBeamRig.activeTimer > 0) {
          this.energyBeamRig.activeTimer = 0;
          this.energyBeamRig.beamGroup.visible = false;
          this.energyBeamRig.consoleLightMat.color.setHex(0x22ff66);
        } else {
          this.energyBeamRig.activeTimer = ENERGY_BEAM_DURATION;
          this.energyBeamRig.beamGroup.visible = true;
          this.energyBeamRig.consoleLightMat.color.setHex(0xff2a44);
          const sparkPos = this.energyBeamRig.turretPos.clone().add(new THREE.Vector3(0, 3.2, 0));
          this.emitSparkBurst(sparkPos, 12, COLOR_OOZE_A, COLOR_PLASMA_CYAN, 3.2, 8.2, 0.95, 8.0);
        }
        return true;
      }
    }

    return false;
  }

  /**
   * Checks whether a dynamic physics body (Bin Truck, car, Mech) or kinematic position (UFO, on-foot)
   * has entered either Stargate Portal A or Portal B (3.6m radius, 3.8s shared cooldown).
   * Teleports 7.5m out in front of the paired portal along its exit yaw & rotates velocity smoothly!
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
      const distXZ = Math.hypot(posX - candidate.pos.x, posZ - candidate.pos.z);
      if (
        distXZ <= STARGATE_TRIGGER_RADIUS &&
        posY >= candidate.groundY - 1.5 &&
        posY <= candidate.groundY + 9.6
      ) {
        srcGate = candidate;
        dstGate = paired;
        break;
      }
    }

    if (!srcGate || !dstGate) return false;

    this.stargateCooldown = STARGATE_COOLDOWN_SEC;

    const exitDirX = Math.sin(dstGate.yaw);
    const exitDirZ = Math.cos(dstGate.yaw);
    const relY = Math.max(0.25, posY - srcGate.groundY);
    const destX = dstGate.pos.x + exitDirX * STARGATE_EXIT_OFFSET;
    const destZ = dstGate.pos.z + exitDirZ * STARGATE_EXIT_OFFSET;
    const destGroundY = this.getGroundY(destX, destZ);
    const destY = destGroundY + Math.min(relY, 8.2);
    const destPos = new THREE.Vector3(destX, destY, destZ);

    // Rotate incoming velocity cleanly along the paired portal's exit yaw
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

    const horizSpeed = Math.hypot(vx, vz);
    const exitSpeed = Math.max(horizSpeed, isBody ? 7.5 : 4.5);
    const rotatedVel = new THREE.Vector3(
      exitDirX * exitSpeed,
      THREE.MathUtils.clamp(vy, -4, 6),
      exitDirZ * exitSpeed
    );

    if (teleportFn) {
      teleportFn(destPos, dstGate.yaw, rotatedVel);
    } else if (isBody) {
      const body = bodyOrPos as CANNON.Body;
      body.position.set(destPos.x, Math.max(destGroundY + 0.95, destPos.y), destPos.z);
      body.velocity.set(rotatedVel.x, rotatedVel.y, rotatedVel.z);
      body.angularVelocity.set(0, 0, 0);
      // Vehicles face -Z locally, so yaw + PI aligns vehicle forward with (sin(yaw), 0, cos(yaw))
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), dstGate.yaw + Math.PI);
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

    this.callbacks.onPortalTeleport?.(destPos.clone(), dstGate.yaw);
    return true;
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
    if (dist <= this.antiGravPad.radius && pos.y <= ceilingY + 2.0) {
      const strength = THREE.MathUtils.clamp(1.0 - (dist / this.antiGravPad.radius) * 0.35, 0.35, 1.0);
      return { active: true, strength, ceilingY };
    }
    return { active: false, strength: 0, ceilingY };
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

    // Pulse shared radioactive ooze & UFO plasma rim materials in O(1)
    if (this.barrelOozeMat) {
      this.barrelOozeMat.emissiveIntensity = 0.75 + Math.sin(this.elapsed * 4.2) * 0.16;
    }
    if (this.ufoRimMat) {
      this.ufoRimMat.emissiveIntensity = 0.8 + Math.sin(this.elapsed * 5.0) * 0.28;
    }

    const ufoPos = extras?.ufoPos ?? null;
    const extraGrabbables = extras?.grabbables;

    this.updateLaserGates(safeDt, truckBody, onFootPos ?? null);
    this.updateSecurityCheckpoint(safeDt, truckBody, onFootPos ?? null, ufoPos);
    this.updateStargates(safeDt);
    this.updateEnergyBeamRig(safeDt, truckBody, onFootPos ?? null, extraGrabbables);
    this.updateAntiGravPad(
      safeDt,
      truckBody,
      extraGrabbables,
      extras?.onFootBody ?? null,
      extras?.extraDynamicBodies
    );
    this.updateBlackHoleGenerator(safeDt);
    this.updateAlienBeamUps(safeDt);
    this.updateSecurityProjectiles(safeDt, truckBody, onFootPos ?? null, ufoPos);
    this.updateBarrels(safeDt, focusPos, cullDistSq);
    this.updateMiniUfos(safeDt, focusPos, cullDistSq);
    this.updateAliens(safeDt, truckBody, focusPos, onFootPos ?? null, cullDistSq);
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

      this.scene.add(beamsGroup);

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

    this.scene.add(root);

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
  // 3. Grabbable / Yeetable Mini Scout UFOs (4 sleek hovering saucers)
  // ============================================================================

  private spawnMiniUfos(spawns: Array<{ x: number; z: number }>): void {
    if (spawns.length === 0) return;

    const rimMat = flatMat(0x00ffd5, 0.2, 0.2, 0x00ffaa, 0.85);
    this.ufoRimMat = rimMat;

    const domeMat = new THREE.MeshStandardMaterial({
      color: 0x0c1a2a,
      roughness: 0.12,
      metalness: 0.72,
      emissive: 0x083344,
      emissiveIntensity: 0.28,
      flatShading: false,
    });

    const halfH = 0.48;

    for (let i = 0; i < spawns.length; i++) {
      const { x, z } = spawns[i];
      const groundY = this.getGroundY(x, z);

      const root = new THREE.Group();
      const hoverGroup = new THREE.Group();
      root.add(hoverGroup);

      // Gleaming silver metallic saucer hull (radius ~1.45m)
      const hullGroup = new THREE.Group();
      const silverTop = flatMat(0xdce6f0, 0.25, 0.75);
      const silverDark = flatMat(0x94a3b8, 0.25, 0.75);

      const upperSaucer = new THREE.Mesh(
        new THREE.CylinderGeometry(0.68, 1.45, 0.34, 16),
        silverTop
      );
      upperSaucer.position.y = 0.12;
      upperSaucer.castShadow = true;
      upperSaucer.receiveShadow = true;

      const lowerSaucer = new THREE.Mesh(
        new THREE.CylinderGeometry(1.45, 0.56, 0.24, 16),
        silverDark
      );
      lowerSaucer.position.y = -0.17;
      lowerSaucer.castShadow = true;

      // 3 compact underside emitter pods
      for (let p = 0; p < 3; p++) {
        const a = (p / 3) * Math.PI * 2;
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.12, 6), silverDark);
        pod.position.set(Math.cos(a) * 0.72, -0.26, Math.sin(a) * 0.72);
        hullGroup.add(pod);
      }

      hullGroup.add(upperSaucer, lowerSaucer);
      mergeStaticChildren(hullGroup, { castShadow: true, receiveShadow: true });
      hoverGroup.add(hullGroup);

      // Glossy dark cockpit dome
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.64, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
        domeMat
      );
      dome.position.y = 0.24;
      dome.castShadow = true;
      hoverGroup.add(dome);

      // Glowing pulsing cyan/green rim ring around saucer equator
      const rimRing = new THREE.Mesh(new THREE.TorusGeometry(1.43, 0.075, 6, 18), rimMat);
      rimRing.rotation.x = Math.PI * 0.5;
      rimRing.position.y = -0.04;
      hoverGroup.add(rimRing);

      // Underside glowing antigrav core disc
      const coreDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.05, 10), rimMat);
      coreDisc.position.y = -0.3;
      hoverGroup.add(coreDisc);

      root.position.set(x, groundY + halfH, z);
      this.scene.add(root);

      const body = new CANNON.Body({
        mass: 65,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(1.18, halfH, 1.18)),
        position: new CANNON.Vec3(x, groundY + halfH, z),
        linearDamping: 0.24,
        angularDamping: 0.36,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: DYNAMIC_COLLISION_MASK,
      });
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `area51_mini_ufo_${i}`,
        kind: 'mini_ufo',
        label: 'Scout UFO',
        body,
        mesh: root,
        mass: 65,
        hopperFillValue: 35,
        cashValue: 120,
        menaceValue: 14,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.14,
      };

      const record: MiniUfoRecord = {
        entity,
        root,
        hoverGroup,
        bobPhase: i * 1.65,
        bumpCooldown: 0,
        wasHoppered: false,
        pendingBumpPos: null,
      };

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        body.wakeUp();
      };

      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        body.wakeUp();
        if (wasYeeted && record.bumpCooldown <= 0) {
          record.pendingBumpPos = new THREE.Vector3(
            body.position.x,
            body.position.y + 0.2,
            body.position.z
          );
        }
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.wasHoppered = true;
      };

      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (
          entity.isGrabbed ||
          entity.isInHopper ||
          record.bumpCooldown > 0 ||
          record.pendingBumpPos
        ) {
          return;
        }
        const hitByGround = (ev.body.collisionFilterGroup & COLLISION_GROUPS.GROUND) !== 0;
        const impactSpeed = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
        const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;

        if (
          ((hitByTruck || hitByVehicle) && (impactSpeed > 2.2 || ev.body.velocity.length() > 3.2)) ||
          (!hitByGround && impactSpeed > 3.4) ||
          (hitByGround && impactSpeed > 5.8)
        ) {
          record.pendingBumpPos = new THREE.Vector3(
            body.position.x,
            body.position.y + 0.25,
            body.position.z
          );
        }
      });

      this.miniUfos.push(record);
      this.grabbables.push(entity);
    }
  }

  private updateMiniUfos(dt: number, focusPos: THREE.Vector3, cullDistSq: number): void {
    for (let i = 0; i < this.miniUfos.length; i++) {
      const ufo = this.miniUfos[i];
      if (ufo.bumpCooldown > 0) {
        ufo.bumpCooldown = Math.max(0, ufo.bumpCooldown - dt);
      }

      if (ufo.pendingBumpPos) {
        const pos = ufo.pendingBumpPos;
        ufo.pendingBumpPos = null;
        ufo.bumpCooldown = 1.4;
        this.emitSparkBurst(pos, 9, COLOR_PLASMA_CYAN, COLOR_PLASMA_MINT, 3.2, 8.8, 0.95, 9.5);
        this.callbacks.onUfoBumped?.(pos);
      }

      if (ufo.root.userData.blackHoleAbsorbed) continue;
      if (ufo.root.userData.blackHolePulled) {
        ufo.root.userData.blackHolePulled = false;
      }

      if (ufo.wasHoppered && !ufo.entity.isInHopper) {
        ufo.wasHoppered = false;
        ufo.entity.body.wakeUp();
      }

      const body = ufo.entity.body;
      const isCalmHover =
        !ufo.entity.isGrabbed &&
        !ufo.entity.isInHopper &&
        body.velocity.lengthSquared() < 2.2;

      if (isCalmHover) {
        // Gentle ±0.15m levitation bob & slow sci-fi spin inside/beside hangar bays
        const targetBob = 0.26 + Math.sin(this.elapsed * 2.4 + ufo.bobPhase) * 0.15;
        ufo.hoverGroup.position.y += (targetBob - ufo.hoverGroup.position.y) * Math.min(1, dt * 6);
        ufo.hoverGroup.rotation.y += dt * 0.72;
      } else {
        ufo.hoverGroup.position.y += (0 - ufo.hoverGroup.position.y) * Math.min(1, dt * 10);
      }

      if (!ufo.entity.isInHopper) {
        const dx = body.position.x - focusPos.x;
        const dy = body.position.y - focusPos.y;
        const dz = body.position.z - focusPos.z;
        const visible = ufo.entity.isGrabbed || dx * dx + dy * dy + dz * dz <= cullDistSq;
        ufo.root.visible = visible;
        if (visible) {
          ufo.root.position.set(body.position.x, body.position.y, body.position.z);
          ufo.root.quaternion.set(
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
  // 4. Ambient Wandering Roswell Grey Aliens (6 classic greys around hangars)
  // ============================================================================

  private spawnAmbientRoswellAliens(
    hangars: Area51HangarInfo[],
    miniUfoSpawns: Array<{ x: number; z: number }>
  ): void {
    const spots: Array<{ x: number; z: number }> = [];

    if (hangars.length > 0) {
      for (let i = 0; i < AMBIENT_ALIEN_COUNT; i++) {
        const h = hangars[i % hangars.length];
        const copyIdx = Math.floor(i / hangars.length);
        const endSign = copyIdx % 2 === 0 ? 1 : -1;
        const sideSign = i % 2 === 0 ? 1 : -1;
        const apronDist = Math.max(h.length, h.width) * 0.5 + 3.6;
        const lateralOff = 3.8 + (copyIdx % 2) * 1.4;

        if (h.roadAxis === 'x') {
          spots.push({
            x: h.centerX + endSign * apronDist,
            z: h.centerZ + sideSign * lateralOff,
          });
        } else {
          spots.push({
            x: h.centerX + sideSign * lateralOff,
            z: h.centerZ + endSign * apronDist,
          });
        }
      }
    } else if (miniUfoSpawns.length > 0) {
      for (let i = 0; i < AMBIENT_ALIEN_COUNT; i++) {
        const u = miniUfoSpawns[i % miniUfoSpawns.length];
        const angle = i * 1.25;
        spots.push({
          x: u.x + Math.cos(angle) * 4.5,
          z: u.z + Math.sin(angle) * 4.5,
        });
      }
    } else {
      for (let i = 0; i < AMBIENT_ALIEN_COUNT; i++) {
        const angle = (i / AMBIENT_ALIEN_COUNT) * Math.PI * 2;
        spots.push({
          x: Math.cos(angle) * 16,
          z: Math.sin(angle) * 16,
        });
      }
    }

    const halfH = 0.78;

    for (let i = 0; i < spots.length; i++) {
      const { x, z } = spots[i];
      const groundY = this.getGroundY(x, z);
      const yaw = (i * 1.37) % (Math.PI * 2);

      const rig = this.createRoswellAlienRig();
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

      const id = `area51_roswell_alien_${i}`;
      const entity: GrabbableEntity = {
        id,
        kind: 'local',
        label: 'Roswell Grey',
        body,
        mesh: rig.root,
        mass: 42,
        hopperFillValue: 18,
        cashValue: 40,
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
          this.alienSpeak(record, pickRandom(ALIEN_PANIC_QUOTES), 'panic', true, 2.8, true);
        }
      });

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.state = 'grabbed';
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        this.alienSpeak(record, pickRandom(ALIEN_PANIC_QUOTES), 'panic', true, 2.8, true);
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

  private createRoswellAlienRig(): RoswellAlienRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    // Physics box center is at halfH = 0.78, so shift visual origin down so feet sit on ground
    bodyPivot.position.y = -0.78;
    root.add(bodyPivot);

    const greySkin = flatMat(0xc3d0c8, 0.72, 0.08);
    const silverBody = flatMat(0x9ca9a4, 0.55, 0.22);
    const darkSlitMat = flatMat(0x283230, 0.75, 0.05);
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x05070c,
      roughness: 0.08,
      metalness: 0.75,
      flatShading: false,
    });
    const badgeMat = flatMat(0x39ff14, 0.3, 0.1, 0x39ff14, 0.75);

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

    return {
      root,
      bodyPivot,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      koHaloGroup,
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
          this.alienSpeak(alien, pickRandom(ALIEN_PANIC_QUOTES), 'panic', true, 2.6, false);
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
          if (distPlayer < 16 && alien.speechCooldown <= 0) {
            this.alienSpeak(alien, pickRandom(ALIEN_IDLE_QUOTES), 'cheer', false, 3.0, false);
          }
        }
      } else if (alien.state === 'panicking') {
        alien.panicTimer -= dt;
        const fleeSpeed = 4.5;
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

  private buildSecurityCheckpoint(pos: THREE.Vector3): void {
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

    this.scene.add(root);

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

    this.checkpoint = {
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
      bubble: null,
    };
  }

  private updateSecurityCheckpoint(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos: THREE.Vector3 | null,
    ufoPos: THREE.Vector3 | null
  ): void {
    const cp = this.checkpoint;
    if (!cp) return;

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
          text: '✓ BIN TRUCK OMEGA CLEARANCE VERIFIED — WAVE HIM THROUGH!',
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
      cp.guardArmPivot.rotation.z = 2.4 + Math.sin(this.elapsed * 9.5) * 0.45;
      cp.guardArmPivot.rotation.x = 0.25;
    } else {
      cp.guardArmPivot.rotation.z += (0.08 - cp.guardArmPivot.rotation.z) * Math.min(1, dt * 6);
      cp.guardArmPivot.rotation.x += (0 - cp.guardArmPivot.rotation.x) * Math.min(1, dt * 6);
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

    this.scene.add(root);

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
  // C. Destructive Sweeping Energy Beam Test Rig
  // ============================================================================

  private buildEnergyBeamRig(pos: THREE.Vector3): void {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'Area51EnergyBeamRig';
    root.position.set(pos.x, groundY, pos.z);

    // Pedestal + Tall Metallic Plasma Emitter Turret
    const baseStatic = new THREE.Group();
    const steelDark = flatMat(0x252d38, 0.45, 0.65);
    const steelMid = flatMat(0x4b5868, 0.4, 0.65);
    const hazardMat = flatMat(0xfacc15, 0.5, 0.25);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 2.05, 0.65, 8), steelDark);
    plinth.position.y = 0.325;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.18, 2.45, 10), steelMid);
    column.position.y = 1.85;
    const hazardCollar = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.06, 0.26, 10), hazardMat);
    hazardCollar.position.y = 2.85;
    baseStatic.add(plinth, column, hazardCollar);
    mergeStaticChildren(baseStatic, { castShadow: true, receiveShadow: true });
    root.add(baseStatic);

    // Rotating Turret Head Pivot (at y = 3.2m, beam tilts slightly down toward test lane!)
    const turretHeadPivot = new THREE.Group();
    turretHeadPivot.position.set(0, 3.2, 0);
    const headStatic = new THREE.Group();
    const headHousing = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.15, 2.1), steelDark);
    const barrelOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 1.75, 10), steelMid);
    barrelOuter.rotation.x = Math.PI * 0.5;
    barrelOuter.position.set(0, 0, 1.35);
    headStatic.add(headHousing, barrelOuter);
    mergeStaticChildren(headStatic, { castShadow: true, receiveShadow: true });
    turretHeadPivot.add(headStatic);

    const coilMat = new THREE.MeshBasicMaterial({ color: 0x00ffb7, toneMapped: false });
    for (let c = 0; c < 3; c++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.06, 6, 14), coilMat);
      coil.position.set(0, 0, 0.72 + c * 0.45);
      turretHeadPivot.add(coil);
    }

    // Massive 26m-long Destructive Emerald/Cyan Sweeping Beam (extends along +Z of turretHeadPivot)
    const beamGroup = new THREE.Group();
    beamGroup.position.set(0, 0, 2.15);
    beamGroup.rotation.x = 0.082; // Slightly angled down so beam sweeps cleanly across ground test lane!
    beamGroup.visible = false;

    const coreGeo = new THREE.CylinderGeometry(0.2, 0.24, ENERGY_BEAM_LENGTH, 10, 1, true);
    coreGeo.rotateX(Math.PI * 0.5);
    coreGeo.translate(0, 0, ENERGY_BEAM_LENGTH * 0.5);
    const beamCoreMesh = new THREE.Mesh(
      coreGeo,
      new THREE.MeshBasicMaterial({
        color: 0xd8fff5,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
        toneMapped: false,
      })
    );
    beamGroup.add(beamCoreMesh);

    const auraGeo = new THREE.CylinderGeometry(0.56, 0.82, ENERGY_BEAM_LENGTH, 12, 1, true);
    auraGeo.rotateX(Math.PI * 0.5);
    auraGeo.translate(0, 0, ENERGY_BEAM_LENGTH * 0.5);
    const beamAuraMesh = new THREE.Mesh(
      auraGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00ff88,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    beamGroup.add(beamAuraMesh);

    const impactOrb = new THREE.Mesh(
      new THREE.SphereGeometry(1.1, 10, 8),
      new THREE.MeshBasicMaterial({
        color: 0x39ff14,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    impactOrb.position.set(0, 0, ENERGY_BEAM_LENGTH);
    beamGroup.add(impactOrb);

    turretHeadPivot.add(beamGroup);
    root.add(turretHeadPivot);

    // Control Podium safely offset beside turret (+3.8m, -2.4m)
    const consoleOffset = new THREE.Vector3(3.8, 0, -2.4);
    const consolePos = new THREE.Vector3(pos.x + consoleOffset.x, groundY, pos.z + consoleOffset.z);

    const podiumStatic = new THREE.Group();
    const podiumBase = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.15, 0.85), steelDark);
    podiumBase.position.set(consoleOffset.x, 0.575, consoleOffset.z);
    const podiumTop = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.16, 0.92), hazardMat);
    podiumTop.position.set(consoleOffset.x, 1.18, consoleOffset.z);
    podiumTop.rotation.x = 0.25;
    podiumStatic.add(podiumBase, podiumTop);
    mergeStaticChildren(podiumStatic, { castShadow: true, receiveShadow: true });
    root.add(podiumStatic);

    const consoleLightMat = new THREE.MeshBasicMaterial({ color: 0x22ff66, toneMapped: false });
    const consoleButton = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.14, 0.42), consoleLightMat);
    consoleButton.position.set(consoleOffset.x, 1.32, consoleOffset.z);
    consoleButton.rotation.x = 0.25;
    root.add(consoleButton);

    this.scene.add(root);

    // Static collider for turret base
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

    this.energyBeamRig = {
      turretPos: pos.clone(),
      consolePos,
      groundY,
      baseYaw: 0, // Sweeps along +Z across the test lane
      turretHeadPivot,
      beamGroup,
      beamCoreMesh,
      beamAuraMesh,
      impactOrb,
      consoleLightMat,
      activeTimer: 0,
      sweepPhase: 0,
      hitCooldown: 0,
      sparkAccum: 0,
    };
  }

  private updateEnergyBeamRig(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos: THREE.Vector3 | null,
    extraGrabbables?: GrabbableEntity[]
  ): void {
    const rig = this.energyBeamRig;
    if (!rig) return;

    if (rig.hitCooldown > 0) {
      rig.hitCooldown = Math.max(0, rig.hitCooldown - dt);
    }

    if (rig.activeTimer <= 0) {
      rig.beamGroup.visible = false;
      rig.consoleLightMat.color.setHex(0x22ff66);
      return;
    }

    rig.activeTimer = Math.max(0, rig.activeTimer - dt);
    if (rig.activeTimer <= 0) {
      rig.beamGroup.visible = false;
      rig.consoleLightMat.color.setHex(0x22ff66);
      return;
    }

    rig.beamGroup.visible = true;
    rig.sweepPhase += dt * 1.45;
    const sweepYaw = rig.baseYaw + Math.sin(rig.sweepPhase) * 0.78;
    rig.turretHeadPivot.rotation.y = sweepYaw;

    const pulse = 1.0 + Math.sin(this.elapsed * 28) * 0.14;
    rig.beamAuraMesh.scale.set(pulse, pulse, 1);
    rig.impactOrb.scale.setScalar(0.85 + Math.sin(this.elapsed * 22) * 0.25);

    const dirX = Math.sin(sweepYaw);
    const dirZ = Math.cos(sweepYaw);
    const startX = rig.turretPos.x + dirX * 2.15;
    const startZ = rig.turretPos.z + dirZ * 2.15;

    // Periodic sizzling sparks along beam impact end
    rig.sparkAccum += dt * 10;
    if (rig.sparkAccum >= 1) {
      rig.sparkAccum -= 1;
      const frac = 0.4 + Math.random() * 0.6;
      this.spawnParticle(
        startX + dirX * ENERGY_BEAM_LENGTH * frac,
        rig.groundY + 0.6 + Math.random() * 1.2,
        startZ + dirZ * ENERGY_BEAM_LENGTH * frac,
        (Math.random() - 0.5) * 6,
        3.5 + Math.random() * 4.5,
        (Math.random() - 0.5) * 6,
        Math.random() < 0.5 ? COLOR_OOZE_A : COLOR_PLASMA_CYAN,
        0.9,
        0.45,
        12
      );
    }

    // Helper: XZ distance from point to 26m beam segment
    const distToBeamSegment = (px: number, pz: number): { dist: number; t: number } => {
      const rx = px - startX;
      const rz = pz - startZ;
      const t = THREE.MathUtils.clamp(rx * dirX + rz * dirZ, 0, ENERGY_BEAM_LENGTH);
      const cx = startX + dirX * t;
      const cz = startZ + dirZ * t;
      return { dist: Math.hypot(px - cx, pz - cz), t };
    };

    // Launch any dynamic grabbables caught in the destructive sweeping beam!
    const launchList = (list: GrabbableEntity[] | undefined): void => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        if (g.isInHopper || g.isGrabbed) continue;
        const b = g.body;
        if (!b || b.type === CANNON.Body.STATIC || b.mass <= 0) continue;
        if (b.position.y < rig.groundY - 1 || b.position.y > rig.groundY + 5.2) continue;

        const { dist } = distToBeamSegment(b.position.x, b.position.z);
        if (dist <= 1.55) {
          b.wakeUp();
          if (b.angularFactor.x === 0 && b.angularFactor.z === 0) {
            b.angularFactor.set(1, 1, 1);
          }
          const sideSign = Math.cos(rig.sweepPhase) >= 0 ? 1 : -1;
          const sweepX = dirZ * sideSign;
          const sweepZ = -dirX * sideSign;
          b.velocity.set(
            dirX * 11 + sweepX * 13 + (Math.random() - 0.5) * 4,
            9.5 + Math.random() * 5.5,
            dirZ * 11 + sweepZ * 13 + (Math.random() - 0.5) * 4
          );
          b.angularVelocity.set(
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18
          );
          this.emitSparkBurst(
            new THREE.Vector3(b.position.x, b.position.y + 0.5, b.position.z),
            6,
            COLOR_OOZE_A,
            COLOR_SPARK_YELLOW,
            3.0,
            8.0,
            0.85,
            12.0
          );
        }
      }
    };

    launchList(this.grabbables);
    if (extraGrabbables && extraGrabbables !== this.grabbables) {
      launchList(extraGrabbables);
    }

    // Damage truck or on-foot player if caught in the sweeping beam!
    if (rig.hitCooldown <= 0) {
      let hitPos: THREE.Vector3 | null = null;
      let hitOnFoot = false;

      if (onFootPos && onFootPos.y >= rig.groundY - 0.8 && onFootPos.y <= rig.groundY + 4.0) {
        const { dist } = distToBeamSegment(onFootPos.x, onFootPos.z);
        if (dist <= 1.35) {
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
        if (dist <= 2.05) {
          hitPos = new THREE.Vector3(
            truckBody.position.x,
            truckBody.position.y + 1.0,
            truckBody.position.z
          );
          hitOnFoot = false;
          truckBody.wakeUp();
          truckBody.velocity.y = Math.max(truckBody.velocity.y, 4.2);
          truckBody.velocity.x += dirX * 5.5;
          truckBody.velocity.z += dirZ * 5.5;
        }
      }

      if (hitPos) {
        rig.hitCooldown = 1.1;
        this.emitSparkBurst(hitPos, 12, COLOR_OOZE_A, COLOR_PLASMA_CYAN, 3.8, 9.5, 1.0, 11.0);
        this.callbacks.onEnergyBeamHit?.(hitPos, hitOnFoot);
      }
    }
  }

  // ============================================================================
  // D. Anti-Gravity Levitation Pad (Glowing Violet Octagonal Pad, r = 6.5m)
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

    // 4 rising animated purple energy rings floating upward to 11m!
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

    this.scene.add(root);

    this.antiGravPad = {
      pos: pos.clone(),
      groundY,
      radius: ANTI_GRAV_RADIUS,
      coreMat,
      rings,
    };
  }

  private applyAntiGravToBody(body: CANNON.Body, dt: number, isHeavyTruck: boolean): void {
    const pad = this.antiGravPad;
    if (!pad || body.type === CANNON.Body.STATIC || body.mass <= 0) return;

    const dx = body.position.x - pad.pos.x;
    const dz = body.position.z - pad.pos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq > pad.radius * pad.radius) return;

    const ceilingY = pad.groundY + ANTI_GRAV_CEILING;
    if (body.position.y > ceilingY + 1.8) return;

    body.wakeUp();
    const heightAbovePad = Math.max(0, body.position.y - pad.groundY);
    const targetHeight = ANTI_GRAV_CEILING - (isHeavyTruck ? 1.0 : 0.4);
    const heightRatio = THREE.MathUtils.clamp(heightAbovePad / Math.max(1, targetHeight), 0, 1.25);

    // Smooth upward anti-gravity buoyancy counteracting world gravity (-14.5) and hovering near ceiling!
    const bob = Math.sin(this.elapsed * 2.2 + body.id * 0.7) * 0.9;
    const desiredVy = heightRatio < 0.92 ? (1.0 - heightRatio) * 5.8 + 1.6 : bob;
    const counterGravity = 14.5;
    const liftAccel = counterGravity + (desiredVy - body.velocity.y) * 4.2;

    body.velocity.y += liftAccel * dt;
    body.velocity.y = THREE.MathUtils.clamp(body.velocity.y, -4.5, 7.2);

    // Dreamy floating slow-mo damping
    const slowMoDamp = Math.exp(-1.15 * dt);
    body.velocity.x *= slowMoDamp;
    body.velocity.z *= slowMoDamp;
    body.angularVelocity.scale(Math.exp(-1.6 * dt), body.angularVelocity);
  }

  private updateAntiGravPad(
    dt: number,
    truckBody: CANNON.Body,
    extraGrabbables?: GrabbableEntity[],
    onFootBody?: CANNON.Body | null,
    extraDynamicBodies?: CANNON.Body[]
  ): void {
    const pad = this.antiGravPad;
    if (!pad) return;

    pad.coreMat.opacity = 0.65 + Math.sin(this.elapsed * 3.8) * 0.16;

    for (let i = 0; i < pad.rings.length; i++) {
      const r = pad.rings[i];
      r.phase = (r.phase + dt * 0.34) % 1.0;
      const y = 0.35 + r.phase * (ANTI_GRAV_CEILING - 0.5);
      const scale = 1.0 - r.phase * 0.24;
      r.mesh.position.y = y;
      r.mesh.scale.set(scale, scale, 1);
      r.mesh.rotation.z = Math.PI / 8 + this.elapsed * 0.45;
      r.mat.opacity = Math.sin(r.phase * Math.PI) * 0.78;
    }

    // Lift Truck, On-Foot Player, Extra Dynamic Vehicles, and all Grabbables over the pad!
    this.applyAntiGravToBody(truckBody, dt, true);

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
        this.applyAntiGravToBody(g.body, dt, false);
      }
    };

    liftGrabbables(this.grabbables);
    if (extraGrabbables && extraGrabbables !== this.grabbables) {
      liftGrabbables(extraGrabbables);
    }
  }

  // ============================================================================
  // E. Experimental Black Hole Generator & Stealable Singularity Blueprints
  // ============================================================================

  private buildBlackHoleGenerator(pos: THREE.Vector3): void {
    const groundY = this.getGroundY(pos.x, pos.z);
    const root = new THREE.Group();
    root.name = 'Area51BlackHoleGenerator';
    root.position.set(pos.x, groundY, pos.z);

    // 1. Containment Reactor Pedestal
    const reactorStatic = new THREE.Group();
    const obsidianMat = flatMat(0x161420, 0.38, 0.72);
    const titaniumMat = flatMat(0x3a4052, 0.42, 0.65);
    const purpleAccent = flatMat(0x9333ea, 0.35, 0.3, 0x9333ea, 0.6);

    const baseHex = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.75, 0.55, 6), obsidianMat);
    baseHex.position.y = 0.275;
    const pedCore = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.35, 1.05, 6), titaniumMat);
    pedCore.position.y = 0.95;
    reactorStatic.add(baseHex, pedCore);

    // 3 tall curved containment pylons framing the singularity core
    for (let p = 0; p < 3; p++) {
      const a = (p / 3) * Math.PI * 2;
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.4, 0.56), titaniumMat);
      pylon.position.set(Math.cos(a) * 1.95, 1.95, Math.sin(a) * 1.95);
      pylon.rotation.y = -a;
      const emitterCap = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.28, 0.68), purpleAccent);
      emitterCap.position.set(Math.cos(a) * 1.72, 3.55, Math.sin(a) * 1.72);
      emitterCap.rotation.y = -a;
      reactorStatic.add(pylon, emitterCap);
    }
    mergeStaticChildren(reactorStatic, { castShadow: true, receiveShadow: true });
    root.add(reactorStatic);

    // Miniature pitch-black singularity orb + glowing purple halo + 2 counter-rotating magnetic rings
    const coreOrb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.68, 2),
      new THREE.MeshBasicMaterial({ color: 0x05020a })
    );
    coreOrb.position.y = 2.65;
    root.add(coreOrb);

    const haloMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.1, 8, 22),
      new THREE.MeshBasicMaterial({
        color: 0xc026d3,
        transparent: true,
        opacity: 0.85,
        toneMapped: false,
      })
    );
    haloMesh.position.y = 2.65;
    root.add(haloMesh);

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.52, 0.085, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xa855f7, toneMapped: false })
    );
    outerRing.position.y = 2.65;
    root.add(outerRing);

    const innerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.22, 0.07, 8, 20),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false })
    );
    innerRing.position.y = 2.65;
    root.add(innerRing);

    // 2. Reactor Control Console (+3.3m, +1.2m)
    const consoleOffset = new THREE.Vector3(3.3, 0, 1.2);
    const consolePos = new THREE.Vector3(pos.x + consoleOffset.x, groundY, pos.z + consoleOffset.z);

    const consoleStand = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.15, 0.78), obsidianMat);
    consoleStand.position.set(consoleOffset.x, 0.575, consoleOffset.z);
    consoleStand.castShadow = true;
    root.add(consoleStand);

    const consoleLightMat = new THREE.MeshBasicMaterial({ color: 0xc026d3, toneMapped: false });
    const consolePanel = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 0.52), consoleLightMat);
    consolePanel.position.set(consoleOffset.x, 1.22, consoleOffset.z);
    consolePanel.rotation.x = 0.28;
    root.add(consolePanel);

    // 3. Classified Blueprints Desk (-4.2m, +2.4m) holding glowing Golden-Cyan Singularity Blueprints Folder!
    const deskOffset = new THREE.Vector3(-4.2, 0, 2.4);
    const deskPos = new THREE.Vector3(pos.x + deskOffset.x, groundY, pos.z + deskOffset.z);

    const deskStatic = new THREE.Group();
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 1.1), titaniumMat);
    deskTop.position.set(deskOffset.x, 0.96, deskOffset.z);
    deskStatic.add(deskTop);
    for (const lx of [-0.9, 0.9]) {
      for (const lz of [-0.42, 0.42]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.94, 0.12), obsidianMat);
        leg.position.set(deskOffset.x + lx, 0.47, deskOffset.z + lz);
        deskStatic.add(leg);
      }
    }
    mergeStaticChildren(deskStatic, { castShadow: true, receiveShadow: true });
    root.add(deskStatic);

    // Glowing Golden-Cyan Singularity Blueprints Folder (bobbing cleanly above desk!)
    const folderGroup = new THREE.Group();
    folderGroup.position.set(deskOffset.x, 1.22, deskOffset.z);
    const folderBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.08, 0.48),
      new THREE.MeshBasicMaterial({ color: 0xffd700, toneMapped: false })
    );
    const blueprintSheet = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.04, 0.42),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false })
    );
    blueprintSheet.position.set(0.05, 0.05, 0.03);
    const folderHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.56, 16),
      new THREE.MeshBasicMaterial({
        color: 0x00f5ff,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    folderHalo.rotation.x = -Math.PI * 0.5;
    folderHalo.position.y = -0.05;
    folderGroup.add(folderBody, blueprintSheet, folderHalo);
    root.add(folderGroup);

    this.scene.add(root);

    // Static collider for reactor core pedestal
    const reactorBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(1.9, 1.9, 1.9)),
      position: new CANNON.Vec3(pos.x, groundY + 1.9, pos.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: CHECKPOINT_BARRIER_MASK,
    });
    this.world.addBody(reactorBody);

    this.blackHoleGen = {
      reactorPos: pos.clone(),
      consolePos,
      deskPos,
      groundY,
      outerRing,
      innerRing,
      coreOrb,
      haloMesh,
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
    gen.outerRing.rotation.x += dt * 1.45 * spinMult;
    gen.outerRing.rotation.y += dt * 1.15 * spinMult;
    gen.innerRing.rotation.y -= dt * 2.1 * spinMult;
    gen.innerRing.rotation.z += dt * 1.65 * spinMult;
    gen.haloMesh.rotation.x = Math.sin(this.elapsed * 2.2) * 0.6;
    gen.haloMesh.rotation.y += dt * 2.8 * spinMult;

    const orbScale = (gen.activated ? 1.28 : 1.0) + Math.sin(this.elapsed * 5.2) * 0.08;
    gen.coreOrb.scale.setScalar(orbScale);

    if (gen.folderGroup.visible) {
      gen.folderGroup.position.y = 1.24 + Math.sin(this.elapsed * 3.4) * 0.1;
      gen.folderGroup.rotation.y += dt * 1.2;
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
}
