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
}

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

// ============================================================================
// Constants & Quotes
// ============================================================================

const PARTICLE_POOL_SIZE = 28;
const AMBIENT_ALIEN_COUNT = 6;
const LASER_BEAM_HEIGHTS = [0.75, 1.55, 2.35] as const;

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

  // Shared pulsing materials (O(1) animation across all instances)
  private barrelOozeMat: THREE.MeshStandardMaterial | null = null;
  private ufoRimMat: THREE.MeshStandardMaterial | null = null;

  // 28 pooled ooze / electric spark / plasma sphere particles (1 draw call!)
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
    this.buildLaserGates(layout.area51.laserGates);
    this.spawnRadioactiveBarrels(layout.area51.barrelSpawns);
    this.spawnMiniUfos(layout.area51.miniUfoSpawns);
    this.spawnAmbientRoswellAliens(layout.area51.hangars, layout.area51.miniUfoSpawns);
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
    return out;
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
    cullDist = 115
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

    this.updateLaserGates(safeDt, truckBody, onFootPos ?? null);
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
}
