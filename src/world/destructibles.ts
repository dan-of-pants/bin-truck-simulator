import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeStaticChildren } from '../utils/optimize';
import {
  getGarageDoorTexture,
  getHouseWallTexture,
  getRoofTexture,
  getTreeBarkTexture,
  getTreeFoliageTexture,
  mergeTexturedChildren,
  type HouseWallStyle,
  type RoofStyle,
} from './textures';
import {
  COLLISION_GROUPS,
  DestructibleSpawn,
  GrabbableEntity,
  SuburbLayout,
} from '../types';

export interface DestructiblesCallbacks {
  onDestroyed?: (
    kind: 'tree' | 'lamp' | 'fence' | 'house' | 'fuel_pump',
    pos: THREE.Vector3,
    houseIndex?: number,
    causedByPlayer?: boolean
  ) => void;
  onExplosion?: (pos: THREE.Vector3, causedByPlayer?: boolean) => void;
  onStructureDestroyed?: (
    kind: 'tree' | 'lamp' | 'fence' | 'house' | 'fuel_pump',
    pos: THREE.Vector3,
    causedByPlayer?: boolean
  ) => void;
  onHouseDamaged?: (
    houseIndex: number,
    pos: THREE.Vector3,
    collapsed: boolean,
    causedByPlayer?: boolean
  ) => void;
  onHouseInteriorRevealed?: (houseIndex: number, interiorPos: THREE.Vector3) => void;
  onCrashImpact?: (kind: 'wood' | 'metal' | 'house', intensity: number) => void;
}

const DEBRIS_POOL_SIZE = 44;
const PARTICLE_POOL_SIZE = 120;
const MAX_ACTIVE_FALLEN_TREES = 18;

const DEBRIS_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const GRABBABLE_LAMP_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

interface FenceRecord {
  kind: 'fence';
  spawn: DestructibleSpawn;
  mesh: THREE.Group;
  body: CANNON.Body;
  playerSolidBody: CANNON.Body | null;
  destroyed: boolean;
}

interface LampRecord {
  kind: 'lamp';
  spawn: DestructibleSpawn;
  root: THREE.Group;
  stumpMesh: THREE.Mesh;
  poleGroup: THREE.Group;
  bulbMesh: THREE.Mesh;
  coneMesh: THREE.Mesh;
  staticBody: CANNON.Body;
  dynamicBody: CANNON.Body | null;
  grabbableEntity: GrabbableEntity | null;
  destroyed: boolean;
}

interface TreeRecord {
  kind: 'tree';
  spawn: DestructibleSpawn;
  scale: number;
  canopyColor: number;
  stumpMesh: THREE.Group;
  upperGroup: THREE.Group;
  staticBody: CANNON.Body;
  dynamicBody: CANNON.Body | null;
  standingProxyBody: CANNON.Body;
  standingEntity: GrabbableEntity;
  activeEntity: GrabbableEntity | null;
  uprooted: boolean;
  destroyed: boolean;
  fallenAge: number;
}

interface HouseRecord {
  kind: 'house';
  spawn: DestructibleSpawn;
  houseIndex: number;
  width: number;
  depth: number;
  height: number;
  wallColor: number;
  roofColor: number;
  hasGable: boolean;
  hasSolar: boolean;
  root: THREE.Group;
  wallsGroup: THREE.Group;
  roofGroup: THREE.Group;
  porchGroup: THREE.Group;
  interiorGroup: THREE.Group;
  interiorRevealed: boolean;
  chimneyMesh: THREE.Mesh;
  windowMesh: THREE.Mesh;
  crackMeshes: THREE.Mesh[];
  body: CANNON.Body;
  hp: number;
  hitCooldown: number;
  shakeTimer: number;
  shakeIntensity: number;
  collapsing: boolean;
  collapseProgress: number;
  destroyed: boolean;
  uprooted: boolean;
  chunkThrown: boolean;
  chunkPendingCrashFx: boolean;
  chunkCrashFxDone: boolean;
  proxyBody: CANNON.Body;
  chunkMesh: THREE.Group;
  grabbableEntity: GrabbableEntity;
  basePos: THREE.Vector3;
}

interface TowerRecord {
  kind: 'tower';
  towerStyle: 'lifeguard' | 'pergola' | 'ski_hut' | 'radar_tower';
  spawn: DestructibleSpawn;
  accentColor: number;
  root: THREE.Group;
  body: CANNON.Body;
  hp: number;
  hitCooldown: number;
  shakeTimer: number;
  shakeIntensity: number;
  destroyed: boolean;
  uprooted: boolean;
  chunkThrown: boolean;
  chunkPendingCrashFx: boolean;
  chunkCrashFxDone: boolean;
  proxyBody: CANNON.Body;
  chunkMesh: THREE.Group;
  grabbableEntity: GrabbableEntity;
  basePos: THREE.Vector3;
}

interface FuelPumpRecord {
  kind: 'fuel_pump';
  spawn: DestructibleSpawn;
  accentColor: number;
  root: THREE.Group;
  stumpMesh: THREE.Mesh;
  blastMesh: THREE.Mesh;
  blastMat: THREE.MeshBasicMaterial;
  blastAge: number;
  body: CANNON.Body;
  hp: number;
  destroyed: boolean;
  uprooted: boolean;
  chunkThrown: boolean;
  chunkPendingExplode: boolean;
  chainTimer: number;
  chainCausedByPlayer: boolean;
  proxyBody: CANNON.Body;
  chunkMesh: THREE.Group;
  grabbableEntity: GrabbableEntity;
}

type DestructibleRecord =
  | FenceRecord
  | LampRecord
  | TreeRecord
  | HouseRecord
  | TowerRecord
  | FuelPumpRecord;

interface PendingImpact {
  record: DestructibleRecord;
  impactSpeed: number;
  impactDir: THREE.Vector3;
  otherBody: CANNON.Body;
  otherGroup: number;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  body: CANNON.Body;
  active: boolean;
  age: number;
  maxAge: number;
}

interface VisualParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  gravity: number;
  baseScale: number;
}

function flatMat(
  color: number,
  roughness = 0.85,
  metalness = 0.05,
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

function buildMergedWindowPanesGeometry(
  panes: Array<{ x: number; y: number; z: number; rotY: number; w?: number; h?: number }>
): THREE.BufferGeometry {
  const baseGeo = new THREE.BoxGeometry(1, 1, 0.19);
  const srcGeo = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  const srcPos = srcGeo.getAttribute('position');
  const srcNorm = srcGeo.getAttribute('normal');
  const vertsPerPane = srcPos.count;

  const positions = new Float32Array(panes.length * vertsPerPane * 3);
  const normals = new Float32Array(panes.length * vertsPerPane * 3);

  const posTmp = new THREE.Vector3();
  const normTmp = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);

  let out = 0;
  for (let p = 0; p < panes.length; p++) {
    const def = panes[p];
    const paneW = def.w ?? 1.35;
    const paneH = def.h ?? 1.05;
    rotQuat.setFromAxisAngle(yAxis, def.rotY);

    for (let v = 0; v < vertsPerPane; v++) {
      posTmp.fromBufferAttribute(srcPos, v);
      posTmp.x *= paneW;
      posTmp.y *= paneH;
      posTmp.applyQuaternion(rotQuat);
      positions[out] = posTmp.x + def.x;
      positions[out + 1] = posTmp.y + def.y;
      positions[out + 2] = posTmp.z + def.z;

      normTmp.fromBufferAttribute(srcNorm, v).applyQuaternion(rotQuat).normalize();
      normals[out] = normTmp.x;
      normals[out + 1] = normTmp.y;
      normals[out + 2] = normTmp.z;
      out += 3;
    }
  }

  if (srcGeo !== baseGeo) {
    srcGeo.dispose();
  }
  baseGeo.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

function computeImpactSpeed(ev: CollideEventLike): number {
  const other = ev.body;
  const normalImpact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
  const isVehicle =
    (other.collisionFilterGroup & (COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE)) !== 0;
  if (isVehicle) {
    const velLen = other.velocity.length();
    return Math.max(normalImpact, velLen * 0.88);
  }
  // Allow fast heavy yeeted props to smash fences
  if (other.mass >= 8) {
    return normalImpact * 0.72;
  }
  return 0;
}

function computeImpactDir(other: CANNON.Body, targetX: number, targetZ: number): THREE.Vector3 {
  const vx = other.velocity.x;
  const vz = other.velocity.z;
  const vLenSq = vx * vx + vz * vz;
  if (vLenSq > 0.25) {
    const inv = 1 / Math.sqrt(vLenSq);
    return new THREE.Vector3(vx * inv, 0, vz * inv);
  }
  const dx = targetX - other.position.x;
  const dz = targetZ - other.position.z;
  const dLen = Math.hypot(dx, dz);
  if (dLen > 0.01) {
    return new THREE.Vector3(dx / dLen, 0, dz / dLen);
  }
  return new THREE.Vector3(0, 0, -1);
}

export class DestructiblesManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: DestructiblesCallbacks;
  private readonly isBayside: boolean;
  private readonly isAlpine: boolean;
  private readonly isArea51: boolean;
  private readonly getTerrainHeightAt: (x: number, z: number) => number;

  private readonly fences: FenceRecord[] = [];
  private readonly lamps: LampRecord[] = [];
  private readonly trees: TreeRecord[] = [];
  private readonly houses: HouseRecord[] = [];
  private readonly towers: TowerRecord[] = [];
  private readonly fuelPumps: FuelPumpRecord[] = [];

  private readonly pendingImpacts: PendingImpact[] = [];
  private readonly grabbableDebris: GrabbableEntity[] = [];
  private readonly activeFallenTrees: TreeRecord[] = [];

  private readonly debrisPool: DebrisChunk[] = [];
  private nextDebrisIndex = 0;

  private readonly particlePool: VisualParticle[] = [];
  private nextParticleIndex = 0;

  private destroyedCount = 0;
  private nextLampEntityId = 0;
  private nextTreeEntityId = 0;
  private bhPullTimer = 0;

  // Shared night-time lighting materials & geometry
  private readonly houseWindowDayColor = new THREE.Color(0x6ca8c9);
  private readonly houseWindowNightColor = new THREE.Color(0xffe19c);
  private readonly houseWindowMat = new THREE.MeshStandardMaterial({
    color: 0x6ca8c9,
    roughness: 0.18,
    metalness: 0.35,
    emissive: new THREE.Color(0xffd072),
    emissiveIntensity: 0,
    flatShading: true,
  });
  private readonly brokenWindowMat = flatMat(0x262e36, 0.65, 0.1);

  private readonly lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff5c0,
    emissive: new THREE.Color(0xffe49e),
    emissiveIntensity: 0.4,
    roughness: 0.25,
    flatShading: true,
  });
  private readonly deadLampBulbMat = flatMat(0x8a8f96, 0.6, 0.1);

  private readonly lampConeMat = new THREE.MeshBasicMaterial({
    color: 0xffe6a8,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly lampConeGeo = new THREE.ConeGeometry(3.2, 5.2, 10, 1, true);
  private readonly tvScreenMat = new THREE.MeshStandardMaterial({
    color: 0x48cae4,
    emissive: new THREE.Color(0x00e5ff),
    emissiveIntensity: 1.75,
    roughness: 0.2,
    metalness: 0.1,
    flatShading: true,
  });
  private lastNightLightFactor = 0;

  private readonly tmpVec = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks?: DestructiblesCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks ?? {};
    this.isBayside = layout.neighborhoodId === 'bayside';
    this.isAlpine = layout.neighborhoodId === 'alpine';
    this.isArea51 = layout.neighborhoodId === 'area51';
    this.getTerrainHeightAt = (x, z) => layout.getTerrainHeightAt?.(x, z) ?? 0;

    this.initDebrisPool();
    this.initParticlePool();

    for (let i = 0; i < layout.destructibleSpawns.length; i++) {
      const spawn = layout.destructibleSpawns[i];
      switch (spawn.kind) {
        case 'fence':
          this.spawnFence(spawn);
          break;
        case 'lamp':
          this.spawnLamp(spawn);
          break;
        case 'tree':
          this.spawnTree(spawn, i);
          break;
        case 'house':
          this.spawnHouse(spawn, i);
          break;
        case 'tower':
          this.spawnTower(spawn, i);
          break;
        case 'fuel_pump':
          this.spawnFuelPump(spawn, i);
          break;
      }
    }
  }

  private initDebrisPool(): void {
    const geos = [
      new THREE.BoxGeometry(0.95, 0.24, 0.16), // wooden plank / beam
      new THREE.BoxGeometry(0.55, 0.36, 0.42), // brick / wall block
      new THREE.BoxGeometry(0.85, 0.18, 0.65), // roof shingle slab
      new THREE.DodecahedronGeometry(0.32, 0), // rubble chunk
    ];
    for (let i = 0; i < DEBRIS_POOL_SIZE; i++) {
      const mat = flatMat(0xffffff, 0.85);
      const mesh = new THREE.Mesh(geos[i % geos.length], mat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.scene.add(mesh);

      const body = new CANNON.Body({
        mass: 6,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.34, 0.18, 0.24)),
        position: new CANNON.Vec3(0, -40, 0),
        linearDamping: 0.18,
        angularDamping: 0.25,
        allowSleep: true,
        sleepSpeedLimit: 0.28,
        sleepTimeLimit: 0.65,
        collisionFilterGroup: COLLISION_GROUPS.DEBRIS,
        collisionFilterMask: DEBRIS_COLLISION_MASK,
      });
      body.collisionResponse = false;
      body.sleep();

      this.debrisPool.push({
        mesh,
        mat,
        body,
        active: false,
        age: 0,
        maxAge: 14,
      });
    }
  }

  private initParticlePool(): void {
    const geos = [
      new THREE.DodecahedronGeometry(0.24, 0),
      new THREE.BoxGeometry(0.22, 0.12, 0.32),
      new THREE.OctahedronGeometry(0.18, 0),
    ];
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const mat = flatMat(0xffffff, 0.78);
      const mesh = new THREE.Mesh(geos[i % geos.length], mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);

      this.particlePool.push({
        mesh,
        mat,
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
        gravity: -14.5,
        baseScale: 1,
      });
    }
  }

  private spawnDebrisChunk(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    color: number,
    scaleX = 1,
    scaleY = 1,
    scaleZ = 1,
    maxAge = 13,
    chipperMaterial?: 'wood' | 'metal'
  ): void {
    const chunk = this.debrisPool[this.nextDebrisIndex];
    this.nextDebrisIndex = (this.nextDebrisIndex + 1) % DEBRIS_POOL_SIZE;

    if (!chunk.active) {
      this.world.addBody(chunk.body);
    }
    chunk.active = true;
    chunk.age = 0;
    chunk.maxAge = maxAge + Math.random() * 4;
    chunk.mat.color.setHex(color);
    chunk.mesh.userData.chipperMaterial = chipperMaterial;
    chunk.mesh.scale.set(scaleX, scaleY, scaleZ);
    chunk.mesh.visible = true;

    chunk.body.collisionResponse = true;
    chunk.body.wakeUp();
    const groundY = this.getTerrainHeightAt(pos.x, pos.z);
    chunk.body.position.set(pos.x, Math.max(groundY + 0.3, pos.y), pos.z);
    chunk.body.velocity.set(vel.x, vel.y, vel.z);
    chunk.body.angularVelocity.set(
      (Math.random() - 0.5) * 11,
      (Math.random() - 0.5) * 11,
      (Math.random() - 0.5) * 11
    );
    chunk.body.quaternion.setFromEuler(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );

    chunk.mesh.position.copy(pos);
  }

  private spawnParticles(
    origin: THREE.Vector3,
    count: number,
    color: number,
    speed: number,
    upBoost: number,
    baseScale: number,
    maxAge: number,
    gravity = -13.5,
    emissive = 0x000000
  ): void {
    for (let i = 0; i < count; i++) {
      const p = this.particlePool[this.nextParticleIndex];
      this.nextParticleIndex = (this.nextParticleIndex + 1) % PARTICLE_POOL_SIZE;

      p.active = true;
      p.age = 0;
      p.maxAge = maxAge * (0.7 + Math.random() * 0.6);
      p.gravity = gravity;
      p.baseScale = baseScale * (0.75 + Math.random() * 0.6);

      p.mat.color.setHex(color);
      p.mat.emissive.setHex(emissive);
      p.mat.emissiveIntensity = emissive !== 0 ? 1.4 : 0;

      const groundY = this.getTerrainHeightAt(origin.x, origin.z);
      p.pos.set(
        origin.x + (Math.random() - 0.5) * 1.1,
        Math.max(groundY + 0.2, origin.y + (Math.random() - 0.3) * 0.9),
        origin.z + (Math.random() - 0.5) * 1.1
      );
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.8);
      p.vel.set(
        Math.cos(angle) * spd,
        upBoost * (0.6 + Math.random() * 0.7),
        Math.sin(angle) * spd
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12
      );

      p.mesh.position.copy(p.pos);
      p.mesh.scale.setScalar(p.baseScale);
      p.mesh.visible = true;
    }
  }

  // --- 1. Picket Fences ---
  private spawnFence(spawn: DestructibleSpawn): void {
    const length = spawn.width ?? 6.8;
    const groundY = this.getTerrainHeightAt(spawn.x, spawn.z);
    const g = new THREE.Group();

    if (this.isBayside) {
      // Crisp whitewashed coastal beach-picket fence with pastel teal/sand post caps
      const beachWhiteMat = flatMat(0xf7f4eb, 0.82);
      const capColor = (Math.round(Math.abs(spawn.x + spawn.z)) % 2 === 0) ? 0x4ecdc4 : 0xe9c46a;
      const capMat = flatMat(capColor, 0.72);

      const rail1 = new THREE.Mesh(new THREE.BoxGeometry(length, 0.09, 0.07), beachWhiteMat);
      rail1.position.y = 0.34;
      const rail2 = new THREE.Mesh(new THREE.BoxGeometry(length, 0.09, 0.07), beachWhiteMat);
      rail2.position.y = 0.76;
      g.add(rail1, rail2);

      const count = Math.max(4, Math.floor(length / 0.46));
      const picketGeo = new THREE.BoxGeometry(0.15, 0.94, 0.07);
      for (let i = 0; i <= count; i++) {
        const t = -length / 2 + (i / count) * length;
        const picket = new THREE.Mesh(picketGeo, beachWhiteMat);
        picket.position.set(t, 0.47, 0);
        picket.castShadow = false;
        g.add(picket);
      }

      // Coastal corner & center timber posts with pastel caps
      const postPositions = length >= 5.2 ? [-length / 2, 0, length / 2] : [-length / 2, length / 2];
      for (const px of postPositions) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.06, 0.2), beachWhiteMat);
        post.position.set(px, 0.53, 0);
        g.add(post);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.26), capMat);
        cap.position.set(px, 1.09, 0);
        g.add(cap);
      }
    } else if (this.isAlpine) {
      // Rustic Alpine timber split-rail fence topped with crisp snow caps!
      const timberMat = flatMat(0x6b4423, 0.84);
      const darkTimberMat = flatMat(0x4e321a, 0.84);
      const snowCapMat = flatMat(0xf8fafc, 0.82);

      // Twin chunky split horizontal rails
      const railLow = new THREE.Mesh(new THREE.BoxGeometry(length, 0.14, 0.12), timberMat);
      railLow.position.y = 0.38;
      const railHigh = new THREE.Mesh(new THREE.BoxGeometry(length, 0.15, 0.13), timberMat);
      railHigh.position.y = 0.82;
      g.add(railLow, railHigh);

      // Snow ridge perched neatly along top rail
      const railSnow = new THREE.Mesh(new THREE.BoxGeometry(length - 0.12, 0.08, 0.15), snowCapMat);
      railSnow.position.y = 0.93;
      g.add(railSnow);

      // Sturdy split timber posts with sculpted snow caps
      const postCount = Math.max(2, Math.round(length / 2.2));
      for (let i = 0; i <= postCount; i++) {
        const px = -length / 2 + (i / postCount) * length;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.08, 0.22), darkTimberMat);
        post.position.set(px, 0.54, 0);
        g.add(post);

        const postSnow = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.28), snowCapMat);
        postSnow.position.set(px, 1.12, 0);
        g.add(postSnow);
      }
    } else if (this.isArea51) {
      // Military base steel barricade & sandbag-footed security fence with hazard bands
      const steelMat = flatMat(0x4b5358, 0.72, 0.3);
      const oliveMat = flatMat(0x5d664f, 0.84);
      const hazardYellowMat = flatMat(0xeab308, 0.6);
      const sandbagMat = flatMat(0xb59e78, 0.92);

      // Low concrete/sandbag kerb base
      const baseStrip = new THREE.Mesh(new THREE.BoxGeometry(length, 0.3, 0.28), sandbagMat);
      baseStrip.position.y = 0.15;
      g.add(baseStrip);

      // Twin steel security rails + top barbed-wire carrier bar
      for (const ry of [0.54, 0.92, 1.16]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, 0.06), steelMat);
        rail.position.y = ry;
        g.add(rail);
      }

      // Olive-drab chainlink vertical ribs & heavy steel posts with yellow hazard collars
      const ribCount = Math.max(5, Math.floor(length / 0.75));
      for (let i = 0; i <= ribCount; i++) {
        const px = -length / 2 + (i / ribCount) * length;
        const isPost = i === 0 || i === ribCount || i % 3 === 0;
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(isPost ? 0.16 : 0.06, isPost ? 1.24 : 0.88, isPost ? 0.16 : 0.05),
          isPost ? oliveMat : steelMat
        );
        post.position.set(px, isPost ? 0.62 : 0.72, 0);
        g.add(post);

        if (isPost) {
          const collar = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.14, 0.19), hazardYellowMat);
          collar.position.set(px, 1.02, 0);
          g.add(collar);
        }
      }
    } else {
      const mat = flatMat(0xfaf8f5, 0.85);

      const rail1 = new THREE.Mesh(new THREE.BoxGeometry(length, 0.08, 0.06), mat);
      rail1.position.y = 0.35;
      const rail2 = new THREE.Mesh(new THREE.BoxGeometry(length, 0.08, 0.06), mat);
      rail2.position.y = 0.78;
      g.add(rail1, rail2);

      const count = Math.max(4, Math.floor(length / 0.48));
      const picketGeo = new THREE.BoxGeometry(0.14, 0.98, 0.08);
      for (let i = 0; i <= count; i++) {
        const t = -length / 2 + (i / count) * length;
        const picket = new THREE.Mesh(picketGeo, mat);
        picket.position.set(t, 0.49, 0);
        picket.castShadow = false;
        g.add(picket);
      }
    }

    mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    g.userData.chipperMaterial = 'wood';
    g.position.set(spawn.x, groundY + 0.02, spawn.z);
    g.rotation.y = spawn.yaw;
    this.scene.add(g);

    // Sensor static collider (collisionResponse: false) so truck blasts right through smoothly!
    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(length / 2, 0.55, 0.22)),
      position: new CANNON.Vec3(spawn.x, groundY + 0.55, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE | COLLISION_GROUPS.PROP,
      collisionResponse: false,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    this.world.addBody(body);

    // Companion solid static collider ONLY for on-foot driver & locals (COLLISION_GROUPS.LOCAL)
    // so the driver cannot walk through intact fences (must jump over or punch them down!),
    // while vehicles still smash cleanly through without bouncing!
    const playerSolidBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(length / 2, 0.55, 0.22)),
      position: new CANNON.Vec3(spawn.x, groundY + 0.55, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: COLLISION_GROUPS.LOCAL,
      collisionResponse: true,
    });
    playerSolidBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    this.world.addBody(playerSolidBody);

    const record: FenceRecord = {
      kind: 'fence',
      spawn,
      mesh: g,
      body,
      playerSolidBody,
      destroyed: false,
    };

    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > 2.5) {
        this.pendingImpacts.push({
          record,
          impactSpeed,
          impactDir: computeImpactDir(ev.body, spawn.x, spawn.z),
          otherBody: ev.body,
          otherGroup: ev.body.collisionFilterGroup,
        });
      }
    });

    this.fences.push(record);
  }

  // --- 2. Street Lamp Posts ---
  private spawnLamp(spawn: DestructibleSpawn): void {
    const groundY = this.getTerrainHeightAt(spawn.x, spawn.z);
    const root = new THREE.Group();
    root.position.set(spawn.x, groundY + 0.02, spawn.z);
    root.rotation.y = spawn.yaw;

    let stumpMesh: THREE.Mesh;
    const poleGroup = new THREE.Group();
    poleGroup.position.set(0, 3.15, 0);
    let bulbMesh: THREE.Mesh;
    let coneMesh: THREE.Mesh;

    if (this.isBayside) {
      // Bayside Art-Deco Coastal White & Teal Globe Lantern Post
      const coastalWhiteMat = flatMat(0xf8fafc, 0.5, 0.2);
      const coastalTealMat = flatMat(0x14b8a6, 0.5, 0.2);

      stumpMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.62, 8), coastalTealMat);
      stumpMesh.position.y = 0.31;
      stumpMesh.castShadow = false;
      stumpMesh.receiveShadow = true;
      stumpMesh.visible = false;
      root.add(stumpMesh);

      const intactBase = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.62, 8), coastalTealMat);
      intactBase.position.y = 0.31 - 3.15;
      poleGroup.add(intactBase);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.135, 4.75, 8), coastalWhiteMat);
      pole.position.y = -0.1;
      pole.castShadow = false;
      poleGroup.add(pole);

      // Decorative Art-Deco teal bands & flared lantern gallery
      const midBand = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.22, 8), coastalTealMat);
      midBand.position.y = 0.65;
      poleGroup.add(midBand);

      const topCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.11, 0.26, 8), coastalTealMat);
      topCollar.position.y = 2.25;
      poleGroup.add(topCollar);

      const cradle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.16, 0.16, 8), coastalWhiteMat);
      cradle.position.y = 2.42;
      poleGroup.add(cradle);

      // Twin decorative art-deco side fins
      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.06), coastalTealMat);
        fin.position.set(side * 0.22, 2.32, 0);
        fin.rotation.z = side * 0.35;
        poleGroup.add(fin);
      }

      // Glowing coastal globe lantern top
      bulbMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), this.lampBulbMat);
      bulbMesh.position.set(0, 2.74, 0);
      poleGroup.add(bulbMesh);

      // Sleek art-deco cap finial on top of globe
      const capFinial = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.18, 8), coastalTealMat);
      capFinial.position.set(0, 3.08, 0);
      poleGroup.add(capFinial);

      coneMesh = new THREE.Mesh(this.lampConeGeo, this.lampConeMat);
      coneMesh.position.set(0, 2.66 - 2.6, 0);
      coneMesh.castShadow = false;
      coneMesh.receiveShadow = false;
      coneMesh.visible = false;
      poleGroup.add(coneMesh);
    } else if (this.isAlpine) {
      // Alpine Timber Streetlamp Post with Wrought-Iron Chalet Lantern Housing & Snow Cap
      const stonePlinthMat = flatMat(0x64748b, 0.82);
      const timberPostMat = flatMat(0x5c3d2e, 0.82);
      const ironMat = flatMat(0x262b33, 0.82, 0.05);
      const snowCapMat = flatMat(0xf8fafc, 0.82);

      stumpMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.64, 0.46), stonePlinthMat);
      stumpMesh.position.y = 0.32;
      stumpMesh.castShadow = false;
      stumpMesh.receiveShadow = true;
      stumpMesh.visible = false;
      root.add(stumpMesh);

      const intactBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.64, 0.46), stonePlinthMat);
      intactBase.position.y = 0.32 - 3.15;
      poleGroup.add(intactBase);

      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.9, 0.22), timberPostMat);
      post.position.y = -0.05;
      poleGroup.add(post);

      // Timber cross-arm + diagonal knee brace
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.16, 0.16), timberPostMat);
      arm.position.set(0.48, 2.32, 0);
      poleGroup.add(arm);

      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.12), timberPostMat);
      brace.position.set(0.32, 1.98, 0);
      brace.rotation.z = 0.72;
      poleGroup.add(brace);

      // Snow ridge perched on top of the wooden cross-arm
      const armSnow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.18), snowCapMat);
      armSnow.position.set(0.48, 2.43, 0);
      poleGroup.add(armSnow);

      // Wrought-iron chalet lantern cage hanging at tip (x = 0.96)
      const ironCap = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.26, 4), ironMat);
      ironCap.rotation.y = Math.PI / 4;
      ironCap.position.set(0.96, 2.12, 0);
      poleGroup.add(ironCap);

      const capSnow = new THREE.Mesh(new THREE.ConeGeometry(0.31, 0.18, 4), snowCapMat);
      capSnow.rotation.y = Math.PI / 4;
      capSnow.position.set(0.96, 2.21, 0);
      poleGroup.add(capSnow);

      const ironBase = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.34), ironMat);
      ironBase.position.set(0.96, 1.62, 0);
      poleGroup.add(ironBase);

      for (const [cx, cz] of [
        [-0.14, -0.14],
        [0.14, -0.14],
        [-0.14, 0.14],
        [0.14, 0.14],
      ]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.38, 0.04), ironMat);
        bar.position.set(0.96 + cx, 1.83, cz);
        poleGroup.add(bar);
      }

      // Warm glowing chalet lantern glass core
      bulbMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.24), this.lampBulbMat);
      bulbMesh.position.set(0.96, 1.83, 0);
      poleGroup.add(bulbMesh);

      coneMesh = new THREE.Mesh(this.lampConeGeo, this.lampConeMat);
      coneMesh.position.set(0.96, 1.82 - 2.6, 0);
      coneMesh.castShadow = false;
      coneMesh.receiveShadow = false;
      coneMesh.visible = false;
      poleGroup.add(coneMesh);
    } else if (this.isArea51) {
      // Sector 51 Military Security Floodlight Mast with yellow/black hazard pedestal
      const concreteBaseMat = flatMat(0x7c8082, 0.9);
      const gunmetalMat = flatMat(0x3a4046, 0.62, 0.38);
      const hazardMat = flatMat(0xfacc15, 0.55);

      stumpMesh = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.66, 0.48), concreteBaseMat);
      stumpMesh.position.y = 0.33;
      stumpMesh.castShadow = false;
      stumpMesh.receiveShadow = true;
      stumpMesh.visible = false;
      root.add(stumpMesh);

      const intactBase = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.66, 0.48), concreteBaseMat);
      intactBase.position.y = 0.33 - 3.15;
      poleGroup.add(intactBase);

      const hazardBand = new THREE.Mesh(new THREE.BoxGeometry(0.51, 0.18, 0.51), hazardMat);
      hazardBand.position.y = 0.52 - 3.15;
      poleGroup.add(hazardBand);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.14, 5.2, 6), gunmetalMat);
      pole.position.y = 0.05;
      poleGroup.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.12, 0.14), gunmetalMat);
      arm.position.set(0.52, 2.58, 0);
      poleGroup.add(arm);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.44), gunmetalMat);
      housing.position.set(1.02, 2.48, 0);
      poleGroup.add(housing);

      bulbMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.34), this.lampBulbMat);
      bulbMesh.position.set(1.02, 2.34, 0);
      poleGroup.add(bulbMesh);

      coneMesh = new THREE.Mesh(this.lampConeGeo, this.lampConeMat);
      coneMesh.position.set(1.02, 2.34 - 2.6, 0);
      coneMesh.castShadow = false;
      coneMesh.receiveShadow = false;
      coneMesh.visible = false;
      poleGroup.add(coneMesh);
    } else {
      const poleMat = flatMat(0x455a64, 0.6, 0.35);

      // Base stump remains anchored at the kerb after snapping (hidden until broken)
      stumpMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 0.58, 6), poleMat);
      stumpMesh.position.y = 0.29;
      stumpMesh.castShadow = false;
      stumpMesh.receiveShadow = true;
      stumpMesh.visible = false;
      root.add(stumpMesh);

      const intactBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 0.58, 6), poleMat);
      intactBase.position.y = 0.29 - 3.15;
      poleGroup.add(intactBase);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.125, 5.1, 6), poleMat);
      pole.position.y = 0;
      pole.castShadow = false;
      poleGroup.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 0.1), poleMat);
      arm.position.set(0.48, 2.5, 0);
      arm.castShadow = false;
      poleGroup.add(arm);

      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.25, 6), poleMat);
      hood.position.set(0.98, 2.45, 0);
      poleGroup.add(hood);

      bulbMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), this.lampBulbMat);
      bulbMesh.position.set(0.98, 2.26, 0);
      poleGroup.add(bulbMesh);

      // Volumetric light cone hanging beneath lantern head (hidden in daylight for zero overdraw)
      coneMesh = new THREE.Mesh(this.lampConeGeo, this.lampConeMat);
      coneMesh.position.set(0.98, 2.26 - 2.6, 0);
      coneMesh.castShadow = false;
      coneMesh.receiveShadow = false;
      coneMesh.visible = false;
      poleGroup.add(coneMesh);
    }

    mergeStaticChildren(poleGroup, {
      castShadow: false,
      receiveShadow: true,
      freezeMatrix: true,
      skip: (o) => o === bulbMesh || o === coneMesh,
    });
    root.add(poleGroup);
    this.scene.add(root);

    const staticBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(0.24, 2.6, 0.24)),
      position: new CANNON.Vec3(spawn.x, groundY + 2.6, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    this.world.addBody(staticBody);

    const record: LampRecord = {
      kind: 'lamp',
      spawn,
      root,
      stumpMesh,
      poleGroup,
      bulbMesh,
      coneMesh,
      staticBody,
      dynamicBody: null,
      grabbableEntity: null,
      destroyed: false,
    };
    poleGroup.userData.chipperMaterial = 'metal';

    staticBody.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > 3.2) {
        this.pendingImpacts.push({
          record,
          impactSpeed,
          impactDir: computeImpactDir(ev.body, spawn.x, spawn.z),
          otherBody: ev.body,
          otherGroup: ev.body.collisionFilterGroup,
        });
      }
    });

    this.lamps.push(record);
  }

  // --- 3. Trees ---
  private spawnTree(spawn: DestructibleSpawn, seedIndex: number): void {
    const variant = spawn.treeVariant ?? 'deciduous';
    const scale = 0.92 + ((seedIndex * 37) % 10) * 0.036;
    const groundY = this.getTerrainHeightAt(spawn.x, spawn.z);

    const isPalm = variant === 'palm';
    const isCactus = variant === 'cactus';
    const barkTex = getTreeBarkTexture(1.5, 2.0);
    const foliageTex = getTreeFoliageTexture(2.0, 2.0);
    const trunkMat = isCactus
      ? flatMat(0x4c8a47, 0.86, 0.02)
      : flatMat(isPalm ? 0xb08968 : 0x7c5338, 0.9, 0.02, {
          map: barkTex ?? undefined,
        });
    const palmRingMat = flatMat(0x8c6747, 0.88, 0.02);
    const cutTopMat = flatMat(isCactus ? 0x8fd674 : 0xdcb98a, 0.86, 0.02);

    // Cute little tree/cactus stump that stays behind after snapping (hidden while intact)!
    const stumpMesh = new THREE.Group();
    const stumpCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(
        (isCactus ? 0.34 : isPalm ? 0.25 : 0.29) * scale,
        (isCactus ? 0.38 : isPalm ? 0.35 : 0.39) * scale,
        0.58 * scale,
        isCactus ? 8 : isPalm ? 7 : 6
      ),
      trunkMat
    );
    stumpCyl.position.y = 0.29 * scale;
    stumpCyl.castShadow = false;
    stumpCyl.receiveShadow = true;
    stumpMesh.add(stumpCyl);

    if (isPalm) {
      const stumpRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.31 * scale, 0.33 * scale, 0.1 * scale, 7),
        palmRingMat
      );
      stumpRing.position.y = 0.22 * scale;
      stumpMesh.add(stumpRing);
    }

    const stumpTop = new THREE.Mesh(
      new THREE.CylinderGeometry(
        (isCactus ? 0.31 : isPalm ? 0.23 : 0.26) * scale,
        (isCactus ? 0.31 : isPalm ? 0.23 : 0.26) * scale,
        0.04,
        isCactus ? 8 : 6
      ),
      cutTopMat
    );
    stumpTop.position.y = 0.58 * scale;
    stumpMesh.add(stumpTop);

    mergeStaticChildren(stumpMesh, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    stumpMesh.position.set(spawn.x, groundY + 0.01, spawn.z);
    stumpMesh.rotation.y = spawn.yaw;
    stumpMesh.visible = false;
    this.scene.add(stumpMesh);

    // Upper trunk + canopy group (origin at center of mass so tumbling looks natural!)
    const upperCenterY = (isCactus ? 2.25 : isPalm ? 2.9 : 2.6) * scale;
    const upperGroup = new THREE.Group();
    upperGroup.position.set(spawn.x, groundY + upperCenterY, spawn.z);
    upperGroup.rotation.y = spawn.yaw;

    let canopyColor = 0x58a547;
    if (isCactus) {
      // Classic ribbed low-poly Nevada Saguaro Cactus with 2 bent upward-curving arms!
      canopyColor = [0x4b8f44, 0x3e7d3a, 0x559c4c][seedIndex % 3];
      const cactusMat = flatMat(canopyColor, 0.85, 0.02);
      const ribMat = flatMat(0x2f642c, 0.88, 0.02);
      const blossomMat = flatMat(seedIndex % 2 === 0 ? 0xfacc15 : 0xf472b6, 0.65);

      const mainH = 4.25 * scale;
      const mainR = 0.36 * scale;
      // Main ribbed vertical stem
      const mainStem = new THREE.Mesh(
        new THREE.CylinderGeometry(mainR * 0.92, mainR * 1.08, mainH, 8),
        cactusMat
      );
      mainStem.position.y = mainH * 0.5 - upperCenterY;
      mainStem.castShadow = true;
      mainStem.receiveShadow = true;
      upperGroup.add(mainStem);

      // 4 crisp vertical saguaro ribs running up the main column
      for (let r = 0; r < 4; r++) {
        const ribAngle = (r / 4) * Math.PI;
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(mainR * 2.12, mainH * 0.94, 0.08 * scale),
          ribMat
        );
        rib.position.y = mainH * 0.5 - upperCenterY;
        rib.rotation.y = ribAngle;
        upperGroup.add(rib);
      }

      // Rounded top crown dome + occasional desert cactus blossom
      const topCap = new THREE.Mesh(new THREE.DodecahedronGeometry(mainR * 0.94, 0), cactusMat);
      topCap.position.y = mainH - upperCenterY;
      topCap.scale.set(1, 0.78, 1);
      upperGroup.add(topCap);

      if (seedIndex % 3 === 0) {
        const flower = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16 * scale, 0), blossomMat);
        flower.position.y = mainH + 0.24 * scale - upperCenterY;
        upperGroup.add(flower);
      }

      // Two classic bent upward-curving saguaro arms (staggered heights on +X and -X)
      const armSpecs: Array<{ side: number; attachY: number; reach: number; riseH: number }> = [
        { side: 1, attachY: 2.35 * scale, reach: 0.96 * scale, riseH: 1.55 * scale },
        { side: -1, attachY: 1.75 * scale, reach: 0.88 * scale, riseH: 1.35 * scale },
      ];
      for (const arm of armSpecs) {
        const armR = 0.24 * scale;
        // Horizontal shoulder stub
        const horiz = new THREE.Mesh(
          new THREE.CylinderGeometry(armR * 0.95, armR, arm.reach, 7),
          cactusMat
        );
        horiz.rotation.z = Math.PI / 2;
        horiz.position.set(arm.side * (arm.reach * 0.5 + mainR * 0.45), arm.attachY - upperCenterY, 0);
        horiz.castShadow = true;
        upperGroup.add(horiz);

        // Rounded elbow joint
        const elbowX = arm.side * (arm.reach + mainR * 0.35);
        const elbow = new THREE.Mesh(new THREE.DodecahedronGeometry(armR * 1.05, 0), cactusMat);
        elbow.position.set(elbowX, arm.attachY - upperCenterY, 0);
        upperGroup.add(elbow);

        // Vertical upward-pointing ribbed forearm
        const riser = new THREE.Mesh(
          new THREE.CylinderGeometry(armR * 0.88, armR, arm.riseH, 7),
          cactusMat
        );
        riser.position.set(elbowX, arm.attachY + arm.riseH * 0.5 - upperCenterY, 0);
        riser.castShadow = true;
        upperGroup.add(riser);

        const armRib = new THREE.Mesh(
          new THREE.BoxGeometry(armR * 2.08, arm.riseH * 0.9, 0.06 * scale),
          ribMat
        );
        armRib.position.set(elbowX, arm.attachY + arm.riseH * 0.5 - upperCenterY, 0);
        upperGroup.add(armRib);

        // Rounded arm tip cap
        const armCap = new THREE.Mesh(new THREE.DodecahedronGeometry(armR * 0.9, 0), cactusMat);
        armCap.position.set(elbowX, arm.attachY + arm.riseH - upperCenterY, 0);
        armCap.scale.set(1, 0.8, 1);
        upperGroup.add(armCap);
      }
    } else if (isPalm) {
      // Base trunk skirt down to ground while intact
      const baseSkirt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.25 * scale, 0.35 * scale, 0.58 * scale, 7),
        trunkMat
      );
      baseSkirt.position.set(0, 0.29 * scale - upperCenterY, 0);
      upperGroup.add(baseSkirt);

      // Gently curved, tapered, ringed sandy-tan coastal palm trunk (5 angled segments)
      const segCount = 5;
      const segLen = 0.96 * scale;
      const tilts = [0.07, 0.16, 0.24, 0.28, 0.22];
      let cx = 0;
      let cy = 0.54 * scale;

      for (let s = 0; s < segCount; s++) {
        const tilt = tilts[s];
        const rBot = (0.245 - s * 0.022) * scale;
        const rTop = (0.245 - (s + 1) * 0.022) * scale;
        const midX = cx + Math.sin(tilt) * segLen * 0.5;
        const midY = cy + Math.cos(tilt) * segLen * 0.5;

        const seg = new THREE.Mesh(
          new THREE.CylinderGeometry(rTop, rBot, segLen * 1.08, 7),
          trunkMat
        );
        seg.position.set(midX, midY - upperCenterY, 0);
        seg.rotation.z = -tilt;
        seg.castShadow = true;
        seg.receiveShadow = true;
        upperGroup.add(seg);

        // Ringed bark collar at each segment joint
        const ring = new THREE.Mesh(
          new THREE.CylinderGeometry(rBot * 1.09, rBot * 1.07, 0.1 * scale, 7),
          palmRingMat
        );
        ring.position.set(cx, cy - upperCenterY + 0.04 * scale, 0);
        ring.rotation.z = -tilt;
        upperGroup.add(ring);

        cx += Math.sin(tilt) * segLen;
        cy += Math.cos(tilt) * segLen;
      }

      // Cluster of 3 brown coconuts tucked beneath the crown
      const coconutMat = flatMat(0x5c3a21, 0.84);
      for (let c = 0; c < 3; c++) {
        const cAngle = (c / 3) * Math.PI * 2 + 0.4;
        const coco = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18 * scale, 0), coconutMat);
        coco.position.set(
          cx + Math.cos(cAngle) * 0.22 * scale,
          cy - 0.18 * scale - upperCenterY,
          Math.sin(cAngle) * 0.22 * scale
        );
        coco.castShadow = true;
        upperGroup.add(coco);
      }

      // 7 radiating, slightly drooping arched bright tropical-green palm fronds
      canopyColor = [0x38b000, 0x4cc936, 0x2d9f3c][seedIndex % 3];
      const frondMat = flatMat(canopyColor, 0.88, 0.02, {
        map: foliageTex ?? undefined,
      });
      const frondTipMat = flatMat(0x65d43f, 0.88, 0.02, {
        map: foliageTex ?? undefined,
      });

      const frondCount = 7;
      for (let f = 0; f < frondCount; f++) {
        const azimuth = (f / frondCount) * Math.PI * 2 + (seedIndex % 5) * 0.23;
        const frondGroup = new THREE.Group();
        frondGroup.position.set(cx, cy - upperCenterY, 0);
        frondGroup.rotation.y = azimuth;

        // Inner rising frond segment
        const innerBlade = new THREE.Mesh(
          new THREE.BoxGeometry(0.95 * scale, 0.06 * scale, 0.46 * scale),
          frondMat
        );
        innerBlade.position.set(0.45 * scale, 0.14 * scale, 0);
        innerBlade.rotation.z = 0.28;
        innerBlade.castShadow = true;
        frondGroup.add(innerBlade);

        // Middle arching frond segment
        const midBlade = new THREE.Mesh(
          new THREE.BoxGeometry(1.05 * scale, 0.055 * scale, 0.56 * scale),
          frondMat
        );
        midBlade.position.set(1.36 * scale, 0.16 * scale, 0);
        midBlade.rotation.z = -0.22;
        midBlade.castShadow = true;
        frondGroup.add(midBlade);

        // Outer drooping tapered tip segment
        const tipBlade = new THREE.Mesh(
          new THREE.BoxGeometry(0.85 * scale, 0.045 * scale, 0.3 * scale),
          frondTipMat
        );
        tipBlade.position.set(2.14 * scale, -0.22 * scale, 0);
        tipBlade.rotation.z = -0.74;
        tipBlade.castShadow = true;
        frondGroup.add(tipBlade);

        upperGroup.add(frondGroup);
      }
    } else {
      const trunkH = (variant === 'pine' ? 2.55 : 2.85) * scale;
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.2 * scale, 0.38 * scale, trunkH, 6),
        trunkMat
      );
      trunk.position.y = trunkH / 2 - upperCenterY;
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      upperGroup.add(trunk);

      if (variant === 'pine') {
        canopyColor = this.isAlpine ? (seedIndex % 2 === 0 ? 0x1e5e3b : 0x246b42) : 0x2d7d46;
        const foliageMat = flatMat(canopyColor, 0.9, 0.02, {
          map: foliageTex ?? undefined,
        });
        const snowCapMat = this.isAlpine ? flatMat(0xf8fafc, 0.82) : null;
        const layers = [
          { y: 2.4, r: 1.8, h: 2.3 },
          { y: 3.7, r: 1.4, h: 2.0 },
          { y: 4.8, r: 0.9, h: 1.6 },
        ];
        for (const l of layers) {
          const cone = new THREE.Mesh(
            new THREE.ConeGeometry(l.r * scale, l.h * scale, 7),
            foliageMat
          );
          cone.position.y = l.y * scale - upperCenterY;
          cone.castShadow = true;
          cone.receiveShadow = true;
          upperGroup.add(cone);

          if (snowCapMat) {
            // Crisp bright-white snow cap draped onto the upper crown of each pine foliage tier!
            const snowCone = new THREE.Mesh(
              new THREE.ConeGeometry(l.r * 0.78 * scale, l.h * 0.62 * scale, 7),
              snowCapMat
            );
            snowCone.position.y = (l.y + l.h * 0.24) * scale - upperCenterY;
            snowCone.castShadow = true;
            snowCone.receiveShadow = true;
            upperGroup.add(snowCone);
          }
        }
      } else {
        canopyColor =
          variant === 'jacaranda'
            ? 0x9b72cf
            : [0x58a547, 0x4b9440, 0x6ab547][seedIndex % 3];
        const canopyMat = flatMat(canopyColor, 0.9, 0.02, {
          map: foliageTex ?? undefined,
        });

        const main = new THREE.Mesh(
          new THREE.DodecahedronGeometry(1.75 * scale, 0),
          canopyMat
        );
        main.position.set(0, 3.6 * scale - upperCenterY, 0);
        main.scale.set(1.15, 0.92, 1.1);
        main.castShadow = true;
        main.receiveShadow = true;
        upperGroup.add(main);

        const puff1 = new THREE.Mesh(
          new THREE.DodecahedronGeometry(1.15 * scale, 0),
          canopyMat
        );
        puff1.position.set(0.95 * scale, 3.2 * scale - upperCenterY, 0.6 * scale);
        puff1.castShadow = true;
        upperGroup.add(puff1);

        const puff2 = new THREE.Mesh(
          new THREE.DodecahedronGeometry(1.05 * scale, 0),
          canopyMat
        );
        puff2.position.set(-0.9 * scale, 3.3 * scale - upperCenterY, -0.5 * scale);
        puff2.castShadow = true;
        upperGroup.add(puff2);
      }
    }

    mergeStaticChildren(upperGroup, { castShadow: true, receiveShadow: true, freezeMatrix: true });
    mergeTexturedChildren(upperGroup, { castShadow: true, receiveShadow: true, freezeMatrix: true });
    upperGroup.userData.chipperMaterial = 'wood';
    upperGroup.userData.isStandingTree = true;
    this.scene.add(upperGroup);

    const treeHalfW = isPalm ? Math.max(0.48, 0.52 * scale) : Math.max(0.45, 0.45 * scale);
    const treeHalfH = isPalm ? 2.6 : 2.5;
    const staticBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(treeHalfW, treeHalfH, treeHalfW)),
      position: new CANNON.Vec3(spawn.x, groundY + treeHalfH, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask:
        COLLISION_GROUPS.TRUCK |
        COLLISION_GROUPS.VEHICLE |
        COLLISION_GROUPS.LOCAL |
        COLLISION_GROUPS.PROP |
        COLLISION_GROUPS.DEBRIS,
      collisionResponse: true,
    });
    staticBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    if (isPalm) {
      // Secondary upper-trunk collider following the coastal palm's gentle curve so high cab hits always collide!
      staticBody.addShape(
        new CANNON.Box(new CANNON.Vec3(Math.max(0.42, 0.44 * scale), 1.55, Math.max(0.42, 0.44 * scale))),
        new CANNON.Vec3(0.42 * scale, 0.95, 0)
      );
    }
    this.world.addBody(staticBody);

    // Dynamic proxy body so armTier >= 1 can uproot standing trees straight off the kerbside!
    const standingProxyBody = new CANNON.Body({
      mass: 52,
      material: this.propMaterial,
      shape: new CANNON.Box(
        new CANNON.Vec3(
          Math.max(0.48, 0.65 * scale),
          isPalm ? Math.max(2.5, 2.5 * scale) : 1.9 * scale,
          Math.max(0.48, 0.65 * scale)
        )
      ),
      position: new CANNON.Vec3(spawn.x, groundY + (isPalm ? 2.5 : 1.55), spawn.z),
      linearDamping: 0.25,
      angularDamping: 0.3,
      allowSleep: true,
      sleepSpeedLimit: 0.25,
      sleepTimeLimit: 0.75,
      collisionFilterGroup: COLLISION_GROUPS.DEBRIS,
      collisionFilterMask: DEBRIS_COLLISION_MASK,
    });
    standingProxyBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    standingProxyBody.sleep();

    const standingLabel =
      variant === 'cactus'
        ? 'Saguaro Cactus'
        : variant === 'palm'
          ? 'Palm Tree'
          : this.isAlpine && variant === 'pine'
            ? 'Snowy Pine Tree'
            : 'Street Tree';

    const standingEntity: GrabbableEntity = {
      id: `standing_tree_${seedIndex}`,
      kind: 'debris',
      label: standingLabel,
      body: standingProxyBody,
      mesh: upperGroup,
      mass: 52,
      hopperFillValue: 16,
      cashValue: 0,
      menaceValue: 14,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: spawn.houseIndex ?? -1,
      grabOffsetY: 0,
    };

    const record: TreeRecord = {
      kind: 'tree',
      spawn,
      scale,
      canopyColor,
      stumpMesh,
      upperGroup,
      staticBody,
      dynamicBody: null,
      standingProxyBody,
      standingEntity,
      activeEntity: null,
      uprooted: false,
      destroyed: false,
      fallenAge: 0,
    };

    standingEntity.onGrabStart = () => {
      standingEntity.isGrabbed = true;
      if (record.uprooted || record.destroyed) {
        standingProxyBody.wakeUp();
        return;
      }
      record.uprooted = true;
      record.destroyed = true;
      this.destroyedCount++;
      upperGroup.userData.isStandingTree = false;
      upperGroup.userData.chipperMaterial = 'wood';

      this.world.removeBody(record.staticBody);
      record.stumpMesh.visible = true;

      // Sync proxy body to trunk center & register as dynamic fallen tree
      standingProxyBody.position.set(
        upperGroup.position.x,
        upperGroup.position.y,
        upperGroup.position.z
      );
      standingProxyBody.quaternion.set(
        upperGroup.quaternion.x,
        upperGroup.quaternion.y,
        upperGroup.quaternion.z,
        upperGroup.quaternion.w
      );
      this.world.addBody(standingProxyBody);
      record.dynamicBody = standingProxyBody;
      record.activeEntity = standingEntity;
      standingEntity.isTipped = true;

      this.grabbableDebris.push(standingEntity);
      this.activeFallenTrees.push(record);
      if (this.activeFallenTrees.length > MAX_ACTIVE_FALLEN_TREES) {
        const oldest = this.activeFallenTrees.shift();
        if (oldest?.dynamicBody && !oldest.activeEntity?.isGrabbed) {
          oldest.dynamicBody.sleep();
        }
      }

      const canopyOrigin = new THREE.Vector3(spawn.x, groundY + 3.1, spawn.z);
      this.spawnParticles(canopyOrigin, 8, canopyColor, 5.8, 5.0, 1.3, 1.6, -8.5);
      const stumpPos = new THREE.Vector3(spawn.x, groundY + 0.7, spawn.z);
      this.spawnParticles(stumpPos, 5, 0x9c6644, 4.2, 3.6, 0.8, 1.0, -14);
      this.callbacks.onCrashImpact?.('wood', 0.72);
      this.callbacks.onDestroyed?.('tree', stumpPos, spawn.houseIndex, true);
    };

    standingEntity.onGrabEnd = () => {
      standingEntity.isGrabbed = false;
      standingProxyBody.wakeUp();
    };

    standingEntity.onHoppered = () => {
      standingEntity.isInHopper = true;
    };

    const treeBreakSpeed = isPalm ? 4.2 : 5.0;
    staticBody.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > treeBreakSpeed) {
        this.pendingImpacts.push({
          record,
          impactSpeed,
          impactDir: computeImpactDir(ev.body, spawn.x, spawn.z),
          otherBody: ev.body,
          otherGroup: ev.body.collisionFilterGroup,
        });
      }
    });

    this.trees.push(record);
  }

  // --- 4. Destructible Houses ---
  private spawnHouse(spawn: DestructibleSpawn, seedIndex: number): void {
    const width = spawn.width ?? 10.0;
    const depth = spawn.depth ?? 8.4;
    const height = spawn.height ?? 4.6;
    const wallColor = spawn.color ?? 0xfff3d6;
    const roofColor = spawn.roofColor ?? 0xc94a38;
    const houseIndex = spawn.houseIndex ?? seedIndex;

    const accentPalette = [0x3b8ea5, 0xf4a261, 0x2a9d8f, 0xe76f51, 0x4a7c59, 0x6a4c93];
    const accentColor = accentPalette[houseIndex % accentPalette.length];
    const hasGable = this.isAlpine ? true : houseIndex % 2 === 0;
    const hasSolar = this.isAlpine ? false : houseIndex % 3 === 0;
    const groundY = this.getTerrainHeightAt(spawn.x, spawn.z);

    const root = new THREE.Group();
    root.position.set(spawn.x, groundY, spawn.z);
    root.rotation.y = spawn.yaw;

    const sunnyWallStyles: readonly HouseWallStyle[] = ['brick', 'weatherboard', 'stucco'];
    const wallStyle: HouseWallStyle = this.isAlpine
      ? 'timber_log'
      : this.isBayside || this.isArea51
        ? 'stucco'
        : sunnyWallStyles[houseIndex % sunnyWallStyles.length];
    const wallTex = this.isArea51
      ? houseIndex % 2 === 0
        ? getRoofTexture('corrugated', 3.5, 1.5)
        : getHouseWallTexture('stucco', 3, 1.5)
      : getHouseWallTexture(wallStyle, 3, 1.5);

    const roofStyle: RoofStyle = this.isAlpine
      ? 'shingle'
      : this.isArea51 || hasGable
        ? 'corrugated'
        : 'tiles';
    const roofTex = this.isAlpine
      ? getRoofTexture('shingle', 3, 2.5)
      : this.isArea51
        ? getRoofTexture('corrugated', 3.5, 2.0)
        : hasGable
          ? getRoofTexture('corrugated', 0.4, 0.4)
          : getRoofTexture('tiles', 4, 2);
    const porchRoofTex = getRoofTexture(roofStyle, 2, 1.2);
    const garageDoorTex = getGarageDoorTexture(1, 1);

    const wallMat = flatMat(wallColor, 0.88, 0.02, { map: wallTex ?? undefined });
    const roofMat = flatMat(roofColor, roofStyle === 'corrugated' ? 0.82 : 0.88, roofStyle === 'corrugated' ? 0.08 : 0.03, {
      map: roofTex ?? undefined,
    });
    const porchRoofMat = flatMat(roofColor, 0.86, 0.04, {
      map: porchRoofTex ?? undefined,
    });
    const garageDoorMat = flatMat(0xf4f5f7, 0.82, 0.06, {
      map: garageDoorTex ?? undefined,
    });
    const accentMat = flatMat(accentColor, 0.82);
    const trimMat = flatMat(0xf8f9fa, 0.84);
    const brickMat = flatMat(0x9e5b40, 0.88);

    // Walls subgroup (crunches downward on collapse)
    const wallsGroup = new THREE.Group();

    const frontZ = -depth / 2;

    let windowMesh: THREE.Mesh;
    const crackMeshes: THREE.Mesh[] = [];
    const roofGroup = new THREE.Group();
    roofGroup.position.y = height;
    let chimneyMesh: THREE.Mesh;
    const porchGroup = new THREE.Group();

    if (this.isBayside) {
      // --- Bayside Modern Australian Coastal / Mediterranean Flat-Roof Villa ---
      const coastalBandPalette = [0x2ec4b6, 0xf4a261, 0xff7b6b, 0x38bdf8, 0xe9c46a, 0x2a9d8f];
      const coastalBandMat = flatMat(coastalBandPalette[houseIndex % coastalBandPalette.length], 0.8);
      const sandstoneMat = flatMat(0xe6d5b8, 0.82);
      const cedarMat = flatMat(0xb07d50, 0.82);
      const crispWhiteMat = flatMat(0xfdfcfb, 0.8);
      const poolWaterMat = flatMat(0x22d3ee, 0.8, 0.05);
      const planterBushMat = flatMat(0x38b000, 0.82);
      const glassRailMat = new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        roughness: 0.15,
        metalness: 0.25,
        transparent: true,
        opacity: 0.45,
        flatShading: true,
      });

      // Lower crisp stucco volume + contrasting horizontal architectural accent band
      const mainBox = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMat);
      mainBox.position.y = height / 2;
      mainBox.castShadow = true;
      mainBox.receiveShadow = true;
      wallsGroup.add(mainBox);

      // Warm sandstone coastal plinth
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.34, 0.34, depth + 0.34),
        sandstoneMat
      );
      plinth.position.y = 0.17;
      plinth.receiveShadow = true;
      wallsGroup.add(plinth);

      // Horizontal architectural accent band wrapping around upper facade
      const accentBand = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.18, 0.56, depth + 0.18),
        coastalBandMat
      );
      accentBand.position.y = height * 0.72;
      accentBand.castShadow = true;
      wallsGroup.add(accentBand);

      // Sleek cantilevered mid-slab cornice & vertical timber feature louvre fin
      const midSlab = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.55, 0.22, depth + 0.65),
        crispWhiteMat
      );
      midSlab.position.set(0, height * 0.56, -0.18);
      midSlab.castShadow = true;
      wallsGroup.add(midSlab);

      const featureWall = new THREE.Mesh(
        new THREE.BoxGeometry(1.35, height + 0.1, 0.26),
        cedarMat
      );
      featureWall.position.set(width * 0.34, height / 2, frontZ - 0.12);
      featureWall.castShadow = true;
      wallsGroup.add(featureWall);

      // Sleek coastal timber entry door
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.42, 2.52, 0.16), crispWhiteMat);
      doorFrame.position.set(width * 0.16, 1.48, frontZ - 0.04);
      wallsGroup.add(doorFrame);

      const door = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.34, 0.18), cedarMat);
      door.position.set(width * 0.16, 1.44, frontZ - 0.08);
      wallsGroup.add(door);

      // Wide modern floor-to-ceiling coastal sliding glass doors & panoramic windows
      const windowPaneDefs: Array<{ x: number; y: number; z: number; rotY: number; w?: number; h?: number }> = [];
      const addCoastalWindow = (wx: number, wy: number, wz: number, pw: number, ph: number, rotY = 0) => {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.22, ph + 0.22, 0.16), crispWhiteMat);
        frame.position.set(wx, wy, wz);
        frame.rotation.y = rotY;
        wallsGroup.add(frame);
        windowPaneDefs.push({ x: wx, y: wy, z: wz, rotY, w: pw, h: ph });
      };

      // Front floor-to-ceiling sliding glass patio door (left-front) + upper panoramic glass
      addCoastalWindow(-width * 0.22, 1.52, frontZ - 0.04, 3.0, 2.45, 0);
      addCoastalWindow(-width * 0.12, height * 0.78, frontZ - 0.05, 3.6, 1.18, 0);
      // Side coastal picture windows
      addCoastalWindow(-width / 2 - 0.04, 2.25, -0.6, 2.4, 1.85, Math.PI / 2);
      addCoastalWindow(width / 2 + 0.04, 2.25, 0.8, 2.4, 1.85, Math.PI / 2);

      windowMesh = new THREE.Mesh(
        buildMergedWindowPanesGeometry(windowPaneDefs),
        this.houseWindowMat
      );
      windowMesh.userData.isHouseWindow = true;
      windowMesh.castShadow = false;
      windowMesh.receiveShadow = false;
      wallsGroup.add(windowMesh);

      // Damage crack panels (hidden until Hit 1 / Hit 2)
      const crackMat = flatMat(0x2a2726, 0.95);
      const crackDefs: [number, number, number, number, number, number][] = [
        [-width * 0.22, height * 0.56, frontZ - 0.12, 0, 0, 0.42],
        [width * 0.14, height * 0.62, frontZ - 0.12, 0, 0, -0.55],
        [-width / 2 - 0.1, height * 0.52, 0.2, 0, Math.PI / 2, 0.35],
        [width / 2 + 0.1, height * 0.52, -0.5, 0, Math.PI / 2, -0.4],
      ];
      for (const [cx, cy, cz, rx, ry, rz] of crackDefs) {
        const crack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.1, 0.06), crackMat);
        crack.position.set(cx, cy, cz);
        crack.rotation.set(rx, ry, rz);
        crack.visible = false;
        wallsGroup.add(crack);
        crackMeshes.push(crack);
      }

      mergeStaticChildren(wallsGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible || Boolean(o.userData.isHouseWindow),
      });
      root.add(wallsGroup);

      // Flat Terraced Roof with crisp white parapet rim + cedar pergola + glass balustrade balcony!
      const terraceDeckMat = flatMat(0xe6d5b8, 0.88, 0.02, {
        map: getRoofTexture('tiles', 3, 3) ?? undefined,
      });
      const roofDeck = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.4, 0.28, depth + 0.4),
        terraceDeckMat
      );
      roofDeck.position.y = 0.14;
      roofDeck.castShadow = true;
      roofDeck.receiveShadow = true;
      roofGroup.add(roofDeck);

      // Raised crisp white parapet rim (left, right, back, and lower front lip for glass balcony)
      const parapetH = 0.62;
      const backParapet = new THREE.Mesh(new THREE.BoxGeometry(width + 0.46, parapetH, 0.3), crispWhiteMat);
      backParapet.position.set(0, 0.28 + parapetH / 2, depth / 2 + 0.08);
      backParapet.castShadow = true;
      roofGroup.add(backParapet);

      for (const side of [-1, 1]) {
        const sideParapet = new THREE.Mesh(new THREE.BoxGeometry(0.3, parapetH, depth + 0.44), crispWhiteMat);
        sideParapet.position.set(side * (width / 2 + 0.08), 0.28 + parapetH / 2, 0);
        sideParapet.castShadow = true;
        roofGroup.add(sideParapet);
      }

      const frontLip = new THREE.Mesh(new THREE.BoxGeometry(width + 0.46, 0.26, 0.34), crispWhiteMat);
      frontLip.position.set(0, 0.35, -depth / 2 - 0.08);
      frontLip.castShadow = true;
      roofGroup.add(frontLip);

      // Upper timber pergola beams shading the terrace
      const pergolaW = width * 0.56;
      const pergolaD = depth * 0.58;
      const pergolaX = -width * 0.14;
      const pergolaZ = 0.1;
      const pergolaH = 1.45;
      for (const [px, pz] of [
        [-pergolaW / 2, -pergolaD / 2],
        [pergolaW / 2, -pergolaD / 2],
        [-pergolaW / 2, pergolaD / 2],
        [pergolaW / 2, pergolaD / 2],
      ]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, pergolaH, 0.16), cedarMat);
        post.position.set(pergolaX + px, 0.28 + pergolaH / 2, pergolaZ + pz);
        post.castShadow = true;
        roofGroup.add(post);
      }
      for (const sideZ of [-pergolaD / 2, pergolaD / 2]) {
        const header = new THREE.Mesh(new THREE.BoxGeometry(pergolaW + 0.3, 0.16, 0.16), cedarMat);
        header.position.set(pergolaX, 0.28 + pergolaH, pergolaZ + sideZ);
        header.castShadow = true;
        roofGroup.add(header);
      }
      const beamCount = 6;
      for (let b = 0; b < beamCount; b++) {
        const bx = pergolaX - pergolaW / 2 + (b / (beamCount - 1)) * pergolaW;
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, pergolaD + 0.4), cedarMat);
        beam.position.set(bx, 0.28 + pergolaH + 0.12, pergolaZ);
        beam.castShadow = true;
        roofGroup.add(beam);
      }

      // Glowing glass balustrade balcony along front rooftop edge
      const balconyGlass = new THREE.Mesh(
        new THREE.BoxGeometry(width - 0.1, 0.72, 0.08),
        glassRailMat
      );
      balconyGlass.position.set(0, 0.84, -depth / 2 - 0.12);
      roofGroup.add(balconyGlass);

      const balconyTopRail = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.1, 0.07, 0.12),
        crispWhiteMat
      );
      balconyTopRail.position.set(0, 1.22, -depth / 2 - 0.12);
      roofGroup.add(balconyTopRail);

      for (let bp = -2; bp <= 2; bp++) {
        const railPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.78, 0.1), crispWhiteMat);
        railPost.position.set((bp / 2) * (width * 0.46), 0.84, -depth / 2 - 0.12);
        roofGroup.add(railPost);
      }

      if (hasSolar) {
        const solarMat = flatMat(0x1d3557, 0.8, 0.05);
        const panel = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.1, 1.4), solarMat);
        panel.position.set(width * 0.24, 0.52, depth * 0.14);
        panel.rotation.x = -0.22;
        roofGroup.add(panel);
      }

      mergeStaticChildren(roofGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(roofGroup);

      // Modern coastal architectural rooftop vent/feature flue (preserves chimneyMesh field!)
      chimneyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.45, 0.95), coastalBandMat);
      chimneyMesh.position.set(width * 0.3, height + 0.95, depth * 0.2);
      chimneyMesh.castShadow = false;
      root.add(chimneyMesh);

      // Front Coastal Deck Steps + Turquoise Mini Plunge-Pool Patio + Planter Boxes
      const deckFloor = new THREE.Mesh(new THREE.BoxGeometry(width * 0.62, 0.24, 1.85), cedarMat);
      deckFloor.position.set(width * 0.1, 0.12, frontZ - 0.95);
      deckFloor.receiveShadow = true;
      porchGroup.add(deckFloor);

      const deckStep = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 0.6), sandstoneMat);
      deckStep.position.set(width * 0.16, 0.07, frontZ - 2.08);
      deckStep.receiveShadow = true;
      porchGroup.add(deckStep);

      // Turquoise mini plunge pool with sandstone coping on the front-left patio
      const poolCoping = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.28, 1.95), sandstoneMat);
      poolCoping.position.set(-width * 0.28, 0.14, frontZ - 1.05);
      poolCoping.receiveShadow = true;
      porchGroup.add(poolCoping);

      const poolWater = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.08, 1.48), poolWaterMat);
      poolWater.position.set(-width * 0.28, 0.27, frontZ - 1.05);
      porchGroup.add(poolWater);

      // Coastal stucco planter boxes with tropical greenery flanking the steps
      for (const px of [width * 0.38, -width * 0.06]) {
        const planter = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.48, 0.56), crispWhiteMat);
        planter.position.set(px, 0.36, frontZ - 1.72);
        planter.castShadow = true;
        porchGroup.add(planter);

        const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), planterBushMat);
        bush.position.set(px, 0.72, frontZ - 1.72);
        bush.scale.set(1.25, 0.78, 0.9);
        bush.castShadow = true;
        porchGroup.add(bush);
      }

      mergeStaticChildren(porchGroup, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(porchGroup);
    } else if (this.isAlpine) {
      // --- Alpine Swiss / Australian Timber A-Frame Chalet with Snow-Capped Roof ---
      const stoneMat = flatMat(0x64748b, 0.84);
      const darkStoneMat = flatMat(0x475569, 0.84);
      const darkTimberMat = flatMat(0x452b1a, 0.84);
      const warmTimberMat = flatMat(0x8d5b34, 0.84);
      const snowMat = flatMat(0xf8fafc, 0.8);
      const shutterColors = [0x9b2226, 0x1b4332, 0x1d3557, 0xb45309];
      const shutterMat = flatMat(shutterColors[houseIndex % shutterColors.length], 0.8);

      // Rugged alpine stone foundation skirt
      const stoneBase = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.36, 0.68, depth + 0.36),
        stoneMat
      );
      stoneBase.position.y = 0.34;
      stoneBase.castShadow = true;
      stoneBase.receiveShadow = true;
      wallsGroup.add(stoneBase);

      // Main timber chalet walls
      const mainBox = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMat);
      mainBox.position.y = height / 2;
      mainBox.castShadow = true;
      mainBox.receiveShadow = true;
      wallsGroup.add(mainBox);

      // Horizontal log trim bands & corner notched timber beams
      for (const ly of [1.25, 2.35, 3.45, height - 0.16]) {
        const logBand = new THREE.Mesh(
          new THREE.BoxGeometry(width + 0.24, 0.18, depth + 0.24),
          darkTimberMat
        );
        logBand.position.y = ly;
        wallsGroup.add(logBand);
      }
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const cornerPost = new THREE.Mesh(
            new THREE.BoxGeometry(0.38, height, 0.38),
            darkTimberMat
          );
          cornerPost.position.set(sx * (width / 2 + 0.04), height / 2, sz * (depth / 2 + 0.04));
          wallsGroup.add(cornerPost);
        }
      }

      // Cozy planked chalet timber front door + arched lintel
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.48, 2.48, 0.2), darkTimberMat);
      doorFrame.position.set(-0.55, 1.56, frontZ - 0.05);
      wallsGroup.add(doorFrame);

      const door = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.24, 0.22), shutterMat);
      door.position.set(-0.55, 1.5, frontZ - 0.09);
      wallsGroup.add(door);

      // Warm glowing Alpine windows with painted chalet shutters & snowy window sills
      const windowPaneDefs: Array<{ x: number; y: number; z: number; rotY: number; w?: number; h?: number }> = [];
      const addAlpineWindow = (wx: number, wy: number, wz: number, pw: number, ph: number, rotY = 0) => {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.26, ph + 0.26, 0.18), trimMat);
        frame.position.set(wx, wy, wz);
        frame.rotation.y = rotY;
        wallsGroup.add(frame);

        // Paired timber shutters flanking the window
        for (const side of [-1, 1]) {
          const shutter = new THREE.Mesh(new THREE.BoxGeometry(0.32, ph + 0.14, 0.14), shutterMat);
          const off = side * (pw / 2 + 0.24);
          shutter.position.set(
            wx + Math.cos(rotY) * off,
            wy,
            wz - Math.sin(rotY) * off
          );
          shutter.rotation.y = rotY;
          wallsGroup.add(shutter);
        }

        // Tiny snowy window sill
        const sillSnow = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.36, 0.1, 0.28), snowMat);
        sillSnow.position.set(wx, wy - ph / 2 - 0.12, wz);
        sillSnow.rotation.y = rotY;
        wallsGroup.add(sillSnow);

        windowPaneDefs.push({ x: wx, y: wy, z: wz, rotY, w: pw, h: ph });
      };

      // Front chalet windows (left & right of front door) + cozy side windows
      addAlpineWindow(-width / 2 + 1.9, 2.35, frontZ - 0.06, 1.5, 1.25, 0);
      addAlpineWindow(width / 2 - 2.1, 2.35, frontZ - 0.06, 1.75, 1.25, 0);
      addAlpineWindow(-width / 2 - 0.06, 2.35, -1.1, 1.45, 1.15, Math.PI / 2);
      addAlpineWindow(-width / 2 - 0.06, 2.35, 1.9, 1.45, 1.15, Math.PI / 2);
      addAlpineWindow(width / 2 + 0.06, 2.35, 1.2, 1.55, 1.15, Math.PI / 2);

      windowMesh = new THREE.Mesh(
        buildMergedWindowPanesGeometry(windowPaneDefs),
        this.houseWindowMat
      );
      windowMesh.userData.isHouseWindow = true;
      windowMesh.castShadow = false;
      windowMesh.receiveShadow = false;
      wallsGroup.add(windowMesh);

      // Damage crack panels (hidden until Hit 1 / Hit 2)
      const crackMat = flatMat(0x2a2726, 0.95);
      const crackDefs: [number, number, number, number, number, number][] = [
        [-width * 0.22, height * 0.56, frontZ - 0.12, 0, 0, 0.42],
        [width * 0.14, height * 0.62, frontZ - 0.12, 0, 0, -0.55],
        [-width / 2 - 0.12, height * 0.52, 0.2, 0, Math.PI / 2, 0.35],
        [width / 2 + 0.12, height * 0.52, -0.5, 0, Math.PI / 2, -0.4],
      ];
      for (const [cx, cy, cz, rx, ry, rz] of crackDefs) {
        const crack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.1, 0.06), crackMat);
        crack.position.set(cx, cy, cz);
        crack.rotation.set(rx, ry, rz);
        crack.visible = false;
        wallsGroup.add(crack);
        crackMeshes.push(crack);
      }

      mergeStaticChildren(wallsGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible || Boolean(o.userData.isHouseWindow),
      });
      root.add(wallsGroup);

      // Steep Overhanging A-Frame Gable Roof + Thick Snow Blanket!
      const roofH = 3.55;
      const eaveOverhangX = 1.05;
      const eaveOverhangZ = 1.45;
      const halfSpanX = width / 2 + eaveOverhangX;
      const totalRoofD = depth + eaveOverhangZ * 2;

      // Timber gable infill triangles under the steep roof
      const gableShape = new THREE.Shape();
      gableShape.moveTo(-width / 2, 0);
      gableShape.lineTo(width / 2, 0);
      gableShape.lineTo(0, roofH - 0.35);
      gableShape.closePath();
      const gableGeo = new THREE.ExtrudeGeometry(gableShape, {
        depth: depth,
        bevelEnabled: false,
      });
      gableGeo.translate(0, 0, -depth / 2);
      const gableFill = new THREE.Mesh(gableGeo, warmTimberMat);
      gableFill.castShadow = true;
      gableFill.receiveShadow = true;
      roofGroup.add(gableFill);

      // Steep overhanging chalet roof panels (dark roof slab + thick bright white snow blanket!)
      const slopeLen = Math.hypot(halfSpanX, roofH);
      const slopeAngle = Math.atan2(roofH, halfSpanX);
      for (const side of [-1, 1]) {
        const slopeGroup = new THREE.Group();
        slopeGroup.position.set(side * (halfSpanX / 2), roofH / 2 - 0.12, 0);
        slopeGroup.rotation.z = -side * slopeAngle;

        const roofSlab = new THREE.Mesh(
          new THREE.BoxGeometry(slopeLen + 0.35, 0.28, totalRoofD),
          roofMat
        );
        roofSlab.castShadow = true;
        roofSlab.receiveShadow = true;
        slopeGroup.add(roofSlab);

        const darkEave = new THREE.Mesh(
          new THREE.BoxGeometry(slopeLen + 0.38, 0.16, totalRoofD + 0.08),
          darkTimberMat
        );
        darkEave.position.y = -0.14;
        slopeGroup.add(darkEave);

        // Thick bright white Alpine snow blanket perched over the steep roof eaves!
        const snowBlanket = new THREE.Mesh(
          new THREE.BoxGeometry(slopeLen + 0.42, 0.32, totalRoofD + 0.12),
          snowMat
        );
        snowBlanket.position.y = 0.25;
        snowBlanket.castShadow = true;
        snowBlanket.receiveShadow = true;
        slopeGroup.add(snowBlanket);

        roofGroup.add(slopeGroup);
      }

      // Rounded snowy ridge cap crowning the A-frame peak
      const ridgeSnow = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.36, totalRoofD + 0.18),
        snowMat
      );
      ridgeSnow.position.set(0, roofH + 0.18, 0);
      roofGroup.add(ridgeSnow);

      // Cozy timber attic gable balcony perched under the front overhanging eaves!
      const balcFloor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, 1.3), darkTimberMat);
      balcFloor.position.set(0, 0.05, -depth / 2 - 0.58);
      balcFloor.castShadow = true;
      roofGroup.add(balcFloor);

      const balcRail = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 0.12), warmTimberMat);
      balcRail.position.set(0, 0.92, -depth / 2 - 1.15);
      roofGroup.add(balcRail);

      const balcSnow = new THREE.Mesh(new THREE.BoxGeometry(4.25, 0.1, 0.18), snowMat);
      balcSnow.position.set(0, 1.01, -depth / 2 - 1.15);
      roofGroup.add(balcSnow);

      for (let bx = -1.9; bx <= 1.91; bx += 0.76) {
        const picket = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.1), warmTimberMat);
        picket.position.set(bx, 0.48, -depth / 2 - 1.15);
        roofGroup.add(picket);
      }

      // Cozy attic dormer round/diamond window on front gable
      const atticWindow = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 0.22), trimMat);
      atticWindow.position.set(0, 1.45, -depth / 2 - 0.02);
      roofGroup.add(atticWindow);

      mergeStaticChildren(roofGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      mergeTexturedChildren(roofGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(roofGroup);

      // Tall Rugged Stone Fireplace Chimney
      chimneyMesh = new THREE.Mesh(new THREE.BoxGeometry(1.18, 3.1, 1.18), darkStoneMat);
      chimneyMesh.position.set(width * 0.28, height + 2.1, depth * 0.14);
      chimneyMesh.castShadow = false;
      root.add(chimneyMesh);

      // Front Chalet Timber Porch Deck, Snow-Capped Steps & Stacked Firewood Pile!
      const porchDeck = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.34, 2.0), darkTimberMat);
      porchDeck.position.set(-0.55, 0.17, frontZ - 1.0);
      porchDeck.receiveShadow = true;
      porchGroup.add(porchDeck);

      const porchStep = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 0.65), stoneMat);
      porchStep.position.set(-0.55, 0.09, frontZ - 2.25);
      porchStep.receiveShadow = true;
      porchGroup.add(porchStep);

      // Timber porch corner posts & snowy side rails
      for (const px of [-2.75, 1.65]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.75, 0.22), darkTimberMat);
        post.position.set(px, 1.68, frontZ - 1.85);
        post.castShadow = true;
        porchGroup.add(post);
      }

      // Sloped snow-capped wooden porch overhang
      const porchAwning = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.2, 2.2), roofMat);
      porchAwning.position.set(-0.55, 3.1, frontZ - 1.05);
      porchAwning.rotation.x = -0.22;
      porchAwning.castShadow = true;
      porchGroup.add(porchAwning);

      const porchSnow = new THREE.Mesh(new THREE.BoxGeometry(5.08, 0.22, 2.26), snowMat);
      porchSnow.position.set(-0.55, 3.28, frontZ - 1.05);
      porchSnow.rotation.x = -0.22;
      porchGroup.add(porchSnow);

      // Cozy Stacked Firewood Pile tucked beside the chalet front wall!
      const logMat = flatMat(0x7c4d2b, 0.84);
      const logEndMat = flatMat(0xd4a373, 0.84);
      for (let row = 0; row < 3; row++) {
        const count = 4 - row;
        for (let col = 0; col < count; col++) {
          const lx = width * 0.28 + (col - (count - 1) / 2) * 0.28;
          const ly = 0.22 + row * 0.22;
          const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.82, 6), logMat);
          log.rotation.x = Math.PI / 2;
          log.position.set(lx, ly, frontZ - 0.52);
          porchGroup.add(log);
        }
      }
      const woodCap = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.08, 0.88), snowMat);
      woodCap.position.set(width * 0.28, 0.84, frontZ - 0.52);
      porchGroup.add(woodCap);
      const woodRack = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.1, 0.85), logEndMat);
      woodRack.position.set(width * 0.28, 0.07, frontZ - 0.52);
      porchGroup.add(woodRack);

      mergeStaticChildren(porchGroup, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(porchGroup);
    } else if (this.isArea51) {
      // --- Area 51 Military Barracks / Quonset Hut / Reinforced Concrete Bunker ---
      const isQuonset = houseIndex % 2 === 0;
      const steelDarkMat = flatMat(0x2f353b, 0.65, 0.35);
      const concreteMat = flatMat(0x7c8284, 0.9, 0.05);
      const sandbagMat = flatMat(0xb69f78, 0.94, 0.02);
      const hazardMat = flatMat(0xeab308, 0.62, 0.1);
      const metalTrimMat = flatMat(0x475056, 0.68, 0.28);

      // Reinforced concrete bunker foundation plinth
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.5, 0.44, depth + 0.5),
        concreteMat
      );
      plinth.position.y = 0.22;
      plinth.receiveShadow = true;
      wallsGroup.add(plinth);

      // Main barracks / bunker hull
      const wallBoxH = isQuonset ? height * 0.62 : height;
      const mainBox = new THREE.Mesh(new THREE.BoxGeometry(width, wallBoxH, depth), wallMat);
      mainBox.position.y = wallBoxH / 2;
      mainBox.castShadow = true;
      mainBox.receiveShadow = true;
      wallsGroup.add(mainBox);

      // Corner structural steel buttress ribs
      for (const sx of [-width / 2, width / 2]) {
        for (const sz of [-depth / 2, depth / 2]) {
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.38, wallBoxH, 0.38), metalTrimMat);
          rib.position.set(sx, wallBoxH / 2, sz);
          wallsGroup.add(rib);
        }
      }

      // Yellow-and-dark military stencil band across upper front wall
      const stencilBand = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.88, 0.28, 0.12),
        hazardMat
      );
      stencilBand.position.set(0, wallBoxH - 0.36, frontZ - 0.05);
      wallsGroup.add(stencilBand);

      // Heavy steel security blast door at x = -0.6 (matches doorway entryPos!)
      const blastFrame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 2.48, 0.22), steelDarkMat);
      blastFrame.position.set(-0.6, 1.44, frontZ - 0.06);
      wallsGroup.add(blastFrame);

      const blastDoor = new THREE.Mesh(new THREE.BoxGeometry(1.26, 2.22, 0.24), metalTrimMat);
      blastDoor.position.set(-0.6, 1.4, frontZ - 0.1);
      wallsGroup.add(blastDoor);

      const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.18, 0.26), hazardMat);
      doorStripe.position.set(-0.6, 1.75, frontZ - 0.11);
      wallsGroup.add(doorStripe);

      // Armored bunker utility shutter / vehicle bay roll-up on +X side
      const utilBay = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.25, 0.2), steelDarkMat);
      utilBay.position.set(width / 2 - 2.0, 1.34, frontZ - 0.06);
      wallsGroup.add(utilBay);

      // Recessed armored observation window slits (sharing houseWindowMat for eerie night glow!)
      const windowPaneDefs: Array<{
        x: number;
        y: number;
        z: number;
        rotY: number;
        w?: number;
        h?: number;
      }> = [];
      const addBunkerWindow = (wx: number, wy: number, wz: number, rotY = 0, w = 1.65, h = 0.72) => {
        const frame = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.26, h + 0.24, 0.22),
          steelDarkMat
        );
        frame.position.set(wx, wy, wz);
        frame.rotation.y = rotY;
        wallsGroup.add(frame);
        windowPaneDefs.push({ x: wx, y: wy, z: wz, rotY, w, h });
      };

      const winY = isQuonset ? 1.88 : 2.55;
      addBunkerWindow(-width / 2 + 1.85, winY, frontZ - 0.05, 0, 1.7, 0.7);
      addBunkerWindow(-width / 2 - 0.05, winY, -1.1, Math.PI / 2, 1.8, 0.68);
      addBunkerWindow(-width / 2 - 0.05, winY, 1.7, Math.PI / 2, 1.8, 0.68);
      addBunkerWindow(width / 2 + 0.05, winY, 0.4, Math.PI / 2, 2.2, 0.68);

      windowMesh = new THREE.Mesh(
        buildMergedWindowPanesGeometry(windowPaneDefs),
        this.houseWindowMat
      );
      windowMesh.userData.isHouseWindow = true;
      windowMesh.castShadow = false;
      windowMesh.receiveShadow = false;
      wallsGroup.add(windowMesh);

      // Damage crack panels
      const crackMat = flatMat(0x1f2224, 0.95);
      const crackDefs: [number, number, number, number, number, number][] = [
        [-width * 0.22, wallBoxH * 0.56, frontZ - 0.14, 0, 0, 0.42],
        [width * 0.14, wallBoxH * 0.6, frontZ - 0.14, 0, 0, -0.55],
        [-width / 2 - 0.14, wallBoxH * 0.52, 0.2, 0, Math.PI / 2, 0.35],
        [width / 2 + 0.14, wallBoxH * 0.52, -0.5, 0, Math.PI / 2, -0.4],
      ];
      for (const [cx, cy, cz, rx, ry, rz] of crackDefs) {
        const crack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.8, 0.06), crackMat);
        crack.position.set(cx, cy, cz);
        crack.rotation.set(rx, ry, rz);
        crack.visible = false;
        wallsGroup.add(crack);
        crackMeshes.push(crack);
      }

      mergeStaticChildren(wallsGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible || Boolean(o.userData.isHouseWindow),
      });
      mergeTexturedChildren(wallsGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible || Boolean(o.userData.isHouseWindow),
      });
      root.add(wallsGroup);

      // Military roof: Quonset corrugated barrel-vault OR Concrete Bunker sloped roof + parapet
      if (isQuonset) {
        // Sit barrel vault cleanly atop the lower wallBoxH
        roofGroup.position.y = wallBoxH;
        const archR = width * 0.52;
        const archH = height * 0.68;
        const archShape = new THREE.Shape();
        const segs = 12;
        archShape.moveTo(-archR, 0);
        for (let s = 1; s <= segs; s++) {
          const theta = Math.PI - (s / segs) * Math.PI;
          archShape.lineTo(Math.cos(theta) * archR, Math.sin(theta) * archH);
        }
        archShape.closePath();

        const archGeo = new THREE.ExtrudeGeometry(archShape, {
          depth: depth + 0.65,
          bevelEnabled: false,
        });
        archGeo.translate(0, 0, -(depth + 0.65) / 2);
        const barrelRoof = new THREE.Mesh(archGeo, roofMat);
        barrelRoof.castShadow = true;
        barrelRoof.receiveShadow = true;
        roofGroup.add(barrelRoof);

        // Exposed exterior curved steel arch ribs
        for (const rz of [-depth * 0.42, 0, depth * 0.42]) {
          const ribMesh = new THREE.Mesh(
            new THREE.BoxGeometry(width + 0.3, 0.24, 0.22),
            steelDarkMat
          );
          ribMesh.position.set(0, 0.12, rz);
          roofGroup.add(ribMesh);
        }
      } else {
        // Armored Concrete Bunker Roof: thick parapet rim + low pitched corrugated steel cap + AC unit
        const parapet = new THREE.Mesh(
          new THREE.BoxGeometry(width + 0.45, 0.58, depth + 0.45),
          concreteMat
        );
        parapet.position.y = 0.24;
        parapet.castShadow = true;
        parapet.receiveShadow = true;
        roofGroup.add(parapet);

        const bunkerCap = new THREE.Mesh(
          new THREE.BoxGeometry(width - 0.5, 0.52, depth - 0.5),
          roofMat
        );
        bunkerCap.position.y = 0.55;
        bunkerCap.castShadow = true;
        bunkerCap.receiveShadow = true;
        roofGroup.add(bunkerCap);

        const hvacUnit = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.9, 1.45), metalTrimMat);
        hvacUnit.position.set(-width * 0.22, 1.15, depth * 0.14);
        roofGroup.add(hvacUnit);
      }

      mergeStaticChildren(roofGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      mergeTexturedChildren(roofGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(roofGroup);

      // Rooftop military comms antenna mast (replaces brick chimney!)
      const mastBaseY = isQuonset ? wallBoxH + height * 0.56 : height + 0.6;
      chimneyMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 2.9, 6), steelDarkMat);
      chimneyMesh.position.set(width * 0.28, mastBaseY + 1.35, depth * 0.15);
      chimneyMesh.castShadow = false;
      root.add(chimneyMesh);

      // Concrete bunker entry stoop, steel canopy & sandbag corner fortifications (porchGroup)
      const porchStep = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.34, 1.55), concreteMat);
      porchStep.position.set(-0.6, 0.17, frontZ - 0.78);
      porchStep.receiveShadow = true;
      porchGroup.add(porchStep);

      const steelCanopy = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.2, 1.7), metalTrimMat);
      steelCanopy.position.set(-0.6, 2.75, frontZ - 0.86);
      steelCanopy.castShadow = true;
      porchGroup.add(steelCanopy);

      for (const px of [-2.0, 0.8]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.45, 0.14), steelDarkMat);
        post.position.set(px, 1.48, frontZ - 1.55);
        porchGroup.add(post);
      }

      // Sandbag defensive stacks tucked around the front corners
      for (const cornerX of [-width / 2 + 0.5, width / 2 - 0.5]) {
        for (let row = 0; row < 2; row++) {
          for (let b = 0; b < 3 - row; b++) {
            const bag = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.26, 0.38), sandbagMat);
            bag.position.set(
              cornerX + (b - (2 - row) * 0.5) * 0.58,
              0.15 + row * 0.24,
              frontZ - 0.65
            );
            porchGroup.add(bag);
          }
        }
      }

      // Military unit stencil signboard above door
      const unitCanvas = document.createElement('canvas');
      unitCanvas.width = 256;
      unitCanvas.height = 64;
      const uCtx = unitCanvas.getContext('2d');
      if (uCtx) {
        uCtx.fillStyle = '#252a2e';
        uCtx.fillRect(0, 0, 256, 64);
        uCtx.strokeStyle = '#eab308';
        uCtx.lineWidth = 4;
        uCtx.strokeRect(4, 4, 248, 56);
        uCtx.fillStyle = '#fde047';
        uCtx.font = '900 28px system-ui, -apple-system, sans-serif';
        uCtx.textAlign = 'center';
        uCtx.textBaseline = 'middle';
        const unitNum = String(houseIndex + 1).padStart(2, '0');
        uCtx.fillText(`BARRACKS B-${unitNum}`, 128, 34, 230);
      }
      const unitTex = new THREE.CanvasTexture(unitCanvas);
      unitTex.colorSpace = THREE.SRGBColorSpace;
      const unitSign = new THREE.Mesh(
        new THREE.PlaneGeometry(2.35, 0.56),
        new THREE.MeshStandardMaterial({ map: unitTex, roughness: 0.6, flatShading: true })
      );
      unitSign.position.set(-0.6, 2.86, frontZ - 1.72);
      unitSign.rotation.y = Math.PI;
      porchGroup.add(unitSign);

      mergeStaticChildren(porchGroup, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible || o === unitSign,
      });
      root.add(porchGroup);
    } else {
      // --- Classic Sunnyvale Pitched-Roof Suburban Bungalow ---
      const mainBox = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMat);
      mainBox.position.y = height / 2;
      mainBox.castShadow = true;
      mainBox.receiveShadow = true;
      wallsGroup.add(mainBox);

      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.24, 0.38, depth + 0.24),
        flatMat(0x8d99ae, 0.86)
      );
      plinth.position.y = 0.19;
      plinth.receiveShadow = true;
      wallsGroup.add(plinth);

      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.38, 0.16), trimMat);
      doorFrame.position.set(-0.6, 1.45, frontZ - 0.04);
      wallsGroup.add(doorFrame);

      const door = new THREE.Mesh(new THREE.BoxGeometry(1.12, 2.18, 0.18), accentMat);
      door.position.set(-0.6, 1.4, frontZ - 0.08);
      wallsGroup.add(door);

      const garageDoor = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.4, 0.18), garageDoorMat);
      garageDoor.position.set(width / 2 - 2.1, 1.38, frontZ - 0.06);
      wallsGroup.add(garageDoor);

      const windowPaneDefs: Array<{ x: number; y: number; z: number; rotY: number }> = [];
      const addWindow = (wx: number, wy: number, wz: number, rotY = 0) => {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.35, 0.16), trimMat);
        frame.position.set(wx, wy, wz);
        frame.rotation.y = rotY;
        wallsGroup.add(frame);
        windowPaneDefs.push({ x: wx, y: wy, z: wz, rotY });
      };

      addWindow(-width / 2 + 1.8, 2.45, frontZ - 0.04);
      addWindow(-width / 2 - 0.04, 2.45, -1.2, Math.PI / 2);
      addWindow(-width / 2 - 0.04, 2.45, 1.8, Math.PI / 2);
      addWindow(width / 2 + 0.04, 2.45, 1.4, Math.PI / 2);

      // Single merged window-pane mesh per house sharing houseWindowMat for cozy sunset/night glow
      windowMesh = new THREE.Mesh(
        buildMergedWindowPanesGeometry(windowPaneDefs),
        this.houseWindowMat
      );
      windowMesh.userData.isHouseWindow = true;
      windowMesh.castShadow = false;
      windowMesh.receiveShadow = false;
      wallsGroup.add(windowMesh);

      // Damage crack panels (hidden until Hit 1 / Hit 2)
      const crackMat = flatMat(0x2a2726, 0.95);
      const crackDefs: [number, number, number, number, number, number][] = [
        [-width * 0.22, height * 0.56, frontZ - 0.1, 0, 0, 0.42],
        [width * 0.14, height * 0.62, frontZ - 0.1, 0, 0, -0.55],
        [-width / 2 - 0.1, height * 0.52, 0.2, 0, Math.PI / 2, 0.35],
        [width / 2 + 0.1, height * 0.52, -0.5, 0, Math.PI / 2, -0.4],
      ];
      for (const [cx, cy, cz, rx, ry, rz] of crackDefs) {
        const crack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.1, 0.06), crackMat);
        crack.position.set(cx, cy, cz);
        crack.rotation.set(rx, ry, rz);
        crack.visible = false;
        wallsGroup.add(crack);
        crackMeshes.push(crack);
      }

      mergeStaticChildren(wallsGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible || Boolean(o.userData.isHouseWindow),
      });
      root.add(wallsGroup);

      if (hasGable) {
        const roofH = 2.6;
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-width / 2 - 0.55, 0);
        roofShape.lineTo(width / 2 + 0.55, 0);
        roofShape.lineTo(0, roofH);
        roofShape.closePath();

        const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
          depth: depth + 1.0,
          bevelEnabled: false,
        });
        roofGeo.translate(0, 0, -(depth + 1.0) / 2);
        const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.castShadow = true;
        roof.receiveShadow = true;
        roofGroup.add(roof);
      } else {
        const pyramidR = Math.max(width, depth) * 0.78;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(pyramidR, 2.7, 4), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(width / (pyramidR * 1.32), 1, depth / (pyramidR * 1.32));
        roof.position.y = 1.35;
        roof.castShadow = true;
        roof.receiveShadow = true;
        roofGroup.add(roof);
      }

      if (hasSolar) {
        const solarMat = flatMat(0x1d3557, 0.8, 0.05);
        const panel = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 1.5), solarMat);
        panel.position.set(-width * 0.18, 1.45, -depth * 0.18);
        panel.rotation.x = -0.35;
        roofGroup.add(panel);
      }

      mergeStaticChildren(roofGroup, {
        castShadow: true,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(roofGroup);

      // Chimney
      chimneyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.4, 0.95), brickMat);
      chimneyMesh.position.set(width * 0.28, height + 1.5, depth * 0.15);
      chimneyMesh.castShadow = false;
      root.add(chimneyMesh);

      // Front Porch subgroup
      const porchFloor = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.32, 1.6), trimMat);
      porchFloor.position.set(-0.6, 0.16, frontZ - 0.8);
      porchFloor.receiveShadow = true;
      porchGroup.add(porchFloor);

      const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, 1.8), porchRoofMat);
      porchRoof.position.set(-0.6, 2.85, frontZ - 0.85);
      porchRoof.castShadow = true;
      porchGroup.add(porchRoof);

      for (const px of [-2.05, 0.85]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.55, 0.16), trimMat);
        post.position.set(px, 1.52, frontZ - 1.5);
        post.castShadow = true;
        porchGroup.add(post);
      }
      mergeStaticChildren(porchGroup, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => !o.visible,
      });
      root.add(porchGroup);
    }

    // Compact living-room interior (hidden until Hit 2 or Collapse / Doc-Ock roof rip!)
    const interiorGroup = this.buildHouseInteriorGroup(width, depth, houseIndex);
    root.add(interiorGroup);

    this.scene.add(root);

    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(width / 2, height / 2, depth / 2)),
      position: new CANNON.Vec3(spawn.x, groundY + height / 2, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);

    // Solid roof collider shapes matching each neighborhood's roof profile so players & mechs
    // jumping onto ANY house roof land solidly ON the roof surface instead of falling inside!
    if (this.isBayside) {
      // Bayside flat coastal terrace deck cap flush with rooftop surface (height + 0.32)
      body.addShape(
        new CANNON.Box(new CANNON.Vec3((width + 0.4) / 2, 0.16, (depth + 0.4) / 2)),
        new CANNON.Vec3(0, height / 2 + 0.16, 0)
      );
    } else if (this.isArea51) {
      if (houseIndex % 2 === 0) {
        // Quonset corrugated barrel-vault roof stepped arch collider
        const wallBoxH = height * 0.62;
        const archH = height * 0.68;
        const tiers = 3;
        const tierH = archH / tiers;
        for (let t = 0; t < tiers; t++) {
          const frac = (t + 0.5) / tiers;
          const halfW = Math.max(1.2, (width * 0.52) * Math.sqrt(Math.max(0.08, 1 - frac * frac)));
          body.addShape(
            new CANNON.Box(new CANNON.Vec3(halfW, tierH / 2, (depth + 0.6) / 2)),
            new CANNON.Vec3(0, wallBoxH - height / 2 + (t + 0.5) * tierH, 0)
          );
        }
      } else {
        // Concrete bunker armored roof deck cap
        body.addShape(
          new CANNON.Box(new CANNON.Vec3((width + 0.4) / 2, 0.4, (depth + 0.4) / 2)),
          new CANNON.Vec3(0, height / 2 + 0.4, 0)
        );
      }
    } else if (this.isAlpine) {
      // Alpine steep overhanging A-frame chalet roof (2 angled slope boxes matching snow blanket)
      const roofH = 3.55;
      const halfSpanX = width / 2 + 1.05;
      const totalRoofD = depth + 1.45 * 2;
      const slopeLen = Math.hypot(halfSpanX, roofH);
      const slopeAngle = Math.atan2(roofH, halfSpanX);
      const halfThick = 0.3;
      const normalShift = 0.11;
      for (const side of [-1, 1] as const) {
        const ox = side * (halfSpanX / 2) + side * Math.sin(slopeAngle) * normalShift;
        const oy = height / 2 + roofH / 2 - 0.12 + Math.cos(slopeAngle) * normalShift;
        const slopeQuat = new CANNON.Quaternion();
        slopeQuat.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), -side * slopeAngle);
        body.addShape(
          new CANNON.Box(new CANNON.Vec3((slopeLen + 0.42) / 2, halfThick, totalRoofD / 2)),
          new CANNON.Vec3(ox, oy, 0),
          slopeQuat
        );
      }
    } else if (hasGable) {
      // Sunnyvale pitched gable roof (2 angled slope boxes flush with roof surface)
      const roofH = 2.6;
      const halfSpanX = width / 2 + 0.55;
      const roofD = depth + 1.0;
      const slopeLen = Math.hypot(halfSpanX, roofH);
      const slopeAngle = Math.atan2(roofH, halfSpanX);
      const halfThick = 0.28;
      for (const side of [-1, 1] as const) {
        const ox = side * (halfSpanX / 2) - side * Math.sin(slopeAngle) * halfThick;
        const oy = height / 2 + roofH / 2 - Math.cos(slopeAngle) * halfThick;
        const slopeQuat = new CANNON.Quaternion();
        slopeQuat.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), -side * slopeAngle);
        body.addShape(
          new CANNON.Box(new CANNON.Vec3(slopeLen / 2 + 0.12, halfThick, roofD / 2)),
          new CANNON.Vec3(ox, oy, 0),
          slopeQuat
        );
      }
    } else {
      // Sunnyvale 4-sided hip/pyramid roof (stepped concentric roof cap tiers matching the peak)
      const roofH = 2.7;
      const baseHalfW = width * 0.535;
      const baseHalfD = depth * 0.535;
      const tiers = 4;
      const tierH = roofH / tiers;
      for (let t = 0; t < tiers; t++) {
        const frac = (t + 0.5) / tiers;
        const hx = Math.max(0.65, baseHalfW * (1 - frac * 0.92));
        const hz = Math.max(0.65, baseHalfD * (1 - frac * 0.92));
        body.addShape(
          new CANNON.Box(new CANNON.Vec3(hx, tierH / 2, hz)),
          new CANNON.Vec3(0, height / 2 + (t + 0.5) * tierH, 0)
        );
      }
    }

    this.world.addBody(body);

    // Lightweight sleeping proxy body & colorful uprooted House Roof + Upper Walls Chunk for Doc-Ock grabbing!
    const chunkMesh = this.buildUprootedHouseChunkMesh(
      width,
      depth,
      height,
      wallColor,
      roofColor,
      hasGable,
      hasSolar
    );
    chunkMesh.visible = false;

    const proxyBody = new CANNON.Body({
      mass: 180,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(width * 0.28, height * 0.26, depth * 0.28)),
      position: new CANNON.Vec3(spawn.x, groundY + 1.5, spawn.z),
      linearDamping: 0.14,
      angularDamping: 0.2,
      allowSleep: true,
      sleepSpeedLimit: 0.3,
      sleepTimeLimit: 0.85,
      collisionFilterGroup: COLLISION_GROUPS.DEBRIS,
      collisionFilterMask: 0,
      collisionResponse: false,
    });
    proxyBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    proxyBody.sleep();

    const grabbableEntity: GrabbableEntity = {
      id: `house_chunk_${houseIndex}`,
      kind: 'house_chunk',
      label: this.isArea51
        ? 'Military Barracks'
        : this.isBayside
          ? 'Coastal Villa'
          : this.isAlpine
            ? 'Alpine Chalet'
            : 'Suburban House',
      body: proxyBody,
      mesh: chunkMesh,
      mass: 850,
      hopperFillValue: 0,
      cashValue: 0,
      menaceValue: 25,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: houseIndex,
      grabOffsetY: -0.35,
    };

    const record: HouseRecord = {
      kind: 'house',
      spawn,
      houseIndex,
      width,
      depth,
      height,
      wallColor,
      roofColor,
      hasGable,
      hasSolar,
      root,
      wallsGroup,
      roofGroup,
      porchGroup,
      interiorGroup,
      interiorRevealed: false,
      chimneyMesh,
      windowMesh,
      crackMeshes,
      body,
      hp: 3,
      hitCooldown: 0,
      shakeTimer: 0,
      shakeIntensity: 0,
      collapsing: false,
      collapseProgress: 0,
      destroyed: false,
      uprooted: false,
      chunkThrown: false,
      chunkPendingCrashFx: false,
      chunkCrashFxDone: false,
      proxyBody,
      chunkMesh,
      grabbableEntity,
      basePos: new THREE.Vector3(spawn.x, groundY, spawn.z),
    };

    grabbableEntity.onGrabStart = () => {
      if (record.uprooted) return;
      record.uprooted = true;
      grabbableEntity.isGrabbed = true;
      // Prevent re-targeting the collapsed house once ripped off its foundations
      grabbableEntity.isInHopper = true;

      // Activate proxy physics body & attach colorful ripped-off house chunk visual
      this.world.addBody(proxyBody);
      chunkMesh.position.set(proxyBody.position.x, proxyBody.position.y, proxyBody.position.z);
      chunkMesh.quaternion.set(
        proxyBody.quaternion.x,
        proxyBody.quaternion.y,
        proxyBody.quaternion.z,
        proxyBody.quaternion.w
      );
      chunkMesh.visible = true;
      this.scene.add(chunkMesh);

      // Immediately collapse the house foundations dramatically!
      this.collapseHouse(record, new THREE.Vector3(0, 1, 0), true, true);
    };

    grabbableEntity.onGrabEnd = () => {
      grabbableEntity.isGrabbed = false;
      grabbableEntity.isInHopper = true;
      record.chunkThrown = true;

      // Re-enable DEBRIS collision so the flung house crashes into the street!
      proxyBody.collisionFilterGroup = COLLISION_GROUPS.DEBRIS;
      proxyBody.collisionFilterMask = DEBRIS_COLLISION_MASK;
      proxyBody.collisionResponse = true;
      proxyBody.wakeUp();
    };

    proxyBody.addEventListener('collide', (ev: CollideEventLike) => {
      if (!record.chunkThrown || record.chunkCrashFxDone || record.chunkPendingCrashFx) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 3.5) {
        record.chunkPendingCrashFx = true;
      }
    });

    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed || record.hitCooldown > 0) return;
      // Prevent police & AI traffic cars from demolishing houses; they bounce cleanly off walls
      if (ev.body.collisionFilterGroup === COLLISION_GROUPS.VEHICLE) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > 6.0) {
        this.pendingImpacts.push({
          record,
          impactSpeed,
          impactDir: computeImpactDir(ev.body, spawn.x, spawn.z),
          otherBody: ev.body,
          otherGroup: ev.body.collisionFilterGroup,
        });
      }
    });

    this.houses.push(record);
  }

  // --- 5. Destructible & Doc-Ock Grabbable Coastal Towers, Shade Pergolas & Alpine Ski Huts ---
  private buildTowerVisualGroup(
    towerStyle: 'lifeguard' | 'pergola' | 'ski_hut' | 'radar_tower',
    accentColor: number,
    yOffset = 0,
    castShadow = true
  ): THREE.Group {
    const group = new THREE.Group();

    if (towerStyle === 'radar_tower') {
      // Tall Area 51 Military Lattice Watchtower with Tilted Satellite / Radar Dish!
      const steelMat = flatMat(0x475058, 0.65, 0.38);
      const darkSteelMat = flatMat(0x282e34, 0.62, 0.42);
      const oliveMat = flatMat(0x5d664f, 0.82);
      const concreteMat = flatMat(0x888d8f, 0.9);
      const dishWhiteMat = flatMat(0xdce2e6, 0.55, 0.25);
      const hazardMat = flatMat(0xeab308, 0.55);
      const beaconMat = flatMat(0x38ff8c, 0.3, 0.1, {
        emissive: new THREE.Color(0x22c55e),
        emissiveIntensity: 1.4,
      });

      // 4 concrete footing pads + tapered steel lattice corner legs rising 4.6m
      const botOff = 1.45;
      const topOff = 1.05;
      const legH = 4.6;
      const legTilt = Math.atan2(botOff - topOff, legH);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const pad = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.38, 0.62), concreteMat);
          pad.position.set(sx * botOff, 0.19 + yOffset, sz * botOff);
          pad.receiveShadow = true;
          group.add(pad);

          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, legH + 0.15, 0.18), steelMat);
          leg.position.set(sx * ((botOff + topOff) * 0.5), legH * 0.5 + 0.1 + yOffset, sz * ((botOff + topOff) * 0.5));
          leg.rotation.z = sx * legTilt;
          leg.rotation.x = -sz * legTilt;
          leg.castShadow = true;
          group.add(leg);
        }
      }

      // 2 tiers of horizontal girth rings & criss-cross diagonal steel lattice braces
      for (let tier = 0; tier < 2; tier++) {
        const yMid = 1.4 + tier * 2.0 + yOffset;
        const span = 2.65 - tier * 0.38;
        const faceOff = 1.32 - tier * 0.19;
        for (const side of [-1, 1]) {
          const hBarX = new THREE.Mesh(new THREE.BoxGeometry(span, 0.1, 0.1), darkSteelMat);
          hBarX.position.set(0, yMid + 0.9, side * faceOff);
          group.add(hBarX);

          const hBarZ = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, span), darkSteelMat);
          hBarZ.position.set(side * faceOff, yMid + 0.9, 0);
          group.add(hBarZ);

          // X-braces on N/S & E/W lattice faces
          for (const dir of [-1, 1]) {
            const braceNS = new THREE.Mesh(new THREE.BoxGeometry(span * 1.12, 0.08, 0.08), steelMat);
            braceNS.position.set(0, yMid, side * faceOff);
            braceNS.rotation.z = dir * 0.62;
            group.add(braceNS);

            const braceEW = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, span * 1.12), steelMat);
            braceEW.position.set(side * faceOff, yMid, 0);
            braceEW.rotation.x = dir * 0.62;
            group.add(braceEW);
          }
        }
      }

      // Elevated steel grating observation deck (y = 4.65) + yellow hazard rim + safety railings
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.24, 3.2), darkSteelMat);
      deck.position.y = 4.65 + yOffset;
      deck.castShadow = true;
      deck.receiveShadow = true;
      group.add(deck);

      const deckRim = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.12, 3.26), hazardMat);
      deckRim.position.y = 4.56 + yOffset;
      group.add(deckRim);

      for (const rx of [-1.52, 1.52]) {
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 3.12), steelMat);
        topRail.position.set(rx, 5.55 + yOffset, 0);
        group.add(topRail);
        for (const rz of [-1.52, 0, 1.52]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), steelMat);
          post.position.set(rx, 5.12 + yOffset, rz);
          group.add(post);
        }
      }
      for (const rz of [-1.52, 1.52]) {
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(3.12, 0.08, 0.08), steelMat);
        topRail.position.set(0, 5.55 + yOffset, rz);
        group.add(topRail);
      }

      // Armored radar comms cabinet & vertical ladder
      const cabinet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.05), oliveMat);
      cabinet.position.set(-0.65, 5.32 + yOffset, -0.55);
      cabinet.castShadow = true;
      group.add(cabinet);

      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), beaconMat);
      beacon.position.set(-0.65, 6.08 + yOffset, -0.55);
      group.add(beacon);

      // Steel ladder climbing up the -X face
      for (const lz of [-0.26, 0.26]) {
        const lRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 4.65, 0.08), darkSteelMat);
        lRail.position.set(-1.35, 2.35 + yOffset, lz);
        group.add(lRail);
      }
      for (let ry = 0.5; ry <= 4.3; ry += 0.45) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.56), steelMat);
        rung.position.set(-1.35, ry + yOffset, 0);
        group.add(rung);
      }

      // Central pedestal mast + dramatic tilted parabolic Radar / Satellite Dish!
      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 1.45, 8), darkSteelMat);
      pedestal.position.set(0.35, 5.45 + yOffset, 0.2);
      pedestal.castShadow = true;
      group.add(pedestal);

      const dishPivot = new THREE.Group();
      dishPivot.position.set(0.35, 6.35 + yOffset, 0.2);
      dishPivot.rotation.z = -0.62; // Tilted ~35 degrees toward sky!
      dishPivot.rotation.y = 0.35;

      // Parabolic dish shell (wide shallow cone + rim collar)
      const dishBack = new THREE.Mesh(new THREE.ConeGeometry(1.65, 0.55, 12), dishWhiteMat);
      dishBack.rotation.x = Math.PI;
      dishBack.position.y = 0.12;
      dishBack.castShadow = true;
      dishPivot.add(dishBack);

      const dishRim = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.08, 6, 12), steelMat);
      dishRim.rotation.x = Math.PI / 2;
      dishRim.position.y = 0.36;
      dishPivot.add(dishRim);

      // Center receiver feed horn & tripod struts
      const feedStem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.15, 6), darkSteelMat);
      feedStem.position.y = 0.72;
      dishPivot.add(feedStem);

      const feedTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), hazardMat);
      feedTip.position.y = 1.32;
      dishPivot.add(feedTip);

      group.add(dishPivot);
    } else if (towerStyle === 'lifeguard') {
      const lgWhite = flatMat(0xf8fafc, 0.82);
      const lgRed = flatMat(0xef4444, 0.82);
      const deckWoodMat = flatMat(0xc89563, 0.82);
      const railWoodMat = flatMat(0x9e6f45, 0.82);
      const glassMat = flatMat(0x38bdf8, 0.82, 0.05);

      // 4 elevated timber stilts
      for (const lx of [-1.35, 1.35]) {
        for (const lz of [-1.35, 1.35]) {
          const stilt = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.85, 0.24), railWoodMat);
          stilt.position.set(lx, 1.42 + yOffset, lz);
          stilt.castShadow = true;
          group.add(stilt);
        }
      }
      // Cross-bracing on North & South faces
      for (const lz of [-1.35, 1.35]) {
        const brace = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.14, 0.14), lgWhite);
        brace.position.set(0, 1.35 + yOffset, lz);
        brace.rotation.z = 0.62;
        group.add(brace);
      }

      // Elevated lookout deck + safety railings & corner posts
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.24, 3.6), deckWoodMat);
      deck.position.y = 2.82 + yOffset;
      deck.castShadow = true;
      deck.receiveShadow = true;
      group.add(deck);

      for (const rx of [-1.72, 1.72]) {
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.55), lgWhite);
        topRail.position.set(rx, 3.68 + yOffset, 0);
        group.add(topRail);
        for (const rz of [-1.72, 1.72]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, 0.1), lgWhite);
          post.position.set(rx, 3.28 + yOffset, rz);
          group.add(post);
        }
      }
      for (const rz of [-1.72, 1.72]) {
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.1, 0.1), lgWhite);
        topRail.position.set(0, 3.68 + yOffset, rz);
        group.add(topRail);
      }

      // Crisp red-and-white lookout hut cabin
      const cabinLower = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.15, 2.45), lgRed);
      cabinLower.position.y = 3.52 + yOffset;
      cabinLower.castShadow = true;
      group.add(cabinLower);

      const cabinUpper = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.05, 2.45), lgWhite);
      cabinUpper.position.y = 4.62 + yOffset;
      cabinUpper.castShadow = true;
      group.add(cabinUpper);

      // Wrap-around lookout windows facing the ocean (+X) and beach flanks
      const windowBand = new THREE.Mesh(new THREE.BoxGeometry(2.52, 0.72, 2.52), glassMat);
      windowBand.position.y = 4.58 + yOffset;
      group.add(windowBand);

      // Iconic slanted lifeguard roof tilted slightly seaward (+X)
      const slantedRoof = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.26, 3.45), lgRed);
      slantedRoof.position.set(0.12, 5.42 + yOffset, 0);
      slantedRoof.rotation.z = -0.22;
      slantedRoof.castShadow = true;
      group.add(slantedRoof);

      const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.1, 3.5), lgWhite);
      roofTrim.position.set(0.12, 5.26 + yOffset, 0);
      roofTrim.rotation.z = -0.22;
      group.add(roofTrim);

      // Angled wooden access ladder climbing up the landward (-X) side
      const ladder = new THREE.Group();
      ladder.position.set(-2.15, 1.42 + yOffset, 0);
      ladder.rotation.z = -0.32;
      for (const sz of [-0.32, 0.32]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 3.2, 0.1), lgWhite);
        rail.position.z = sz;
        rail.castShadow = true;
        ladder.add(rail);
      }
      for (let r = -1.25; r <= 1.25; r += 0.42) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.68), railWoodMat);
        rung.position.y = r;
        ladder.add(rung);
      }
      group.add(ladder);

      // Red rescue lifebuoy ring mounted on ocean-facing (+X) front railing
      const buoy = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.1, 6, 12), lgRed);
      buoy.rotation.y = Math.PI / 2;
      buoy.position.set(1.78, 3.32 + yOffset, 0);
      group.add(buoy);
    } else if (towerStyle === 'ski_hut') {
      // Cozy Elevated Alpine Ski Patrol / Warming Hut with Snow-Capped Roof, Patrol Stripe & Crossed Skis!
      const timberMat = flatMat(0x6b4423, 0.82);
      const darkTimberMat = flatMat(0x452b1a, 0.82);
      const stoneMat = flatMat(0x64748b, 0.82);
      const patrolRedMat = flatMat(accentColor, 0.82);
      const snowMat = flatMat(0xf8fafc, 0.82);
      const windowGlowMat = flatMat(0xffe19c, 0.25, 0.15, {
        emissive: new THREE.Color(0xfbbf24),
        emissiveIntensity: 0.55,
      });
      const skiBlueMat = flatMat(0x2563eb, 0.82, 0.05);
      const skiRedMat = flatMat(0xdc2626, 0.82, 0.05);
      const ironMat = flatMat(0x262b33, 0.82, 0.05);

      // 4 sturdy timber stilts with stone footings (deep enough to sit flush on the ski slope!)
      for (const lx of [-1.35, 1.35]) {
        for (const lz of [-1.35, 1.35]) {
          const stilt = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.2, 0.28), darkTimberMat);
          stilt.position.set(lx, 0.55 + yOffset, lz);
          stilt.castShadow = true;
          group.add(stilt);

          const footing = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.7, 0.46), stoneMat);
          footing.position.set(lx, -0.1 + yOffset, lz);
          group.add(footing);
        }
      }

      // Elevated timber deck & snow-dusted deck railings
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.26, 3.8), darkTimberMat);
      deck.position.y = 1.65 + yOffset;
      deck.castShadow = true;
      deck.receiveShadow = true;
      group.add(deck);

      for (const rx of [-1.8, 1.8]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 3.65), timberMat);
        rail.position.set(rx, 2.48 + yOffset, 0);
        group.add(rail);
        const railSnow = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.08, 3.65), snowMat);
        railSnow.position.set(rx, 2.57 + yOffset, 0);
        group.add(railSnow);
        for (const rz of [-1.8, 0, 1.8]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.12), darkTimberMat);
          post.position.set(rx, 2.1 + yOffset, rz);
          group.add(post);
        }
      }
      for (const rz of [-1.8, 1.8]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(3.65, 0.12, 0.12), timberMat);
        rail.position.set(0, 2.48 + yOffset, rz);
        group.add(rail);
      }

      // Cozy timber patrol cabin with bright red & white ski-patrol wrap stripe!
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.75, 2.25, 2.75), timberMat);
      cabin.position.y = 2.88 + yOffset;
      cabin.castShadow = true;
      cabin.receiveShadow = true;
      group.add(cabin);

      const patrolBandRed = new THREE.Mesh(new THREE.BoxGeometry(2.84, 0.52, 2.84), patrolRedMat);
      patrolBandRed.position.y = 2.38 + yOffset;
      group.add(patrolBandRed);

      const patrolBandWhite = new THREE.Mesh(new THREE.BoxGeometry(2.86, 0.18, 2.86), snowMat);
      patrolBandWhite.position.y = 2.66 + yOffset;
      group.add(patrolBandWhite);

      // Warm glowing lookout windows on all sides
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(2.82, 0.68, 1.85), windowGlowMat);
      winBand.position.y = 3.35 + yOffset;
      group.add(winBand);

      const winSide = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.68, 2.82), windowGlowMat);
      winSide.position.y = 3.35 + yOffset;
      group.add(winSide);

      // Steep snow-capped A-frame gable roof!
      const halfW = 1.95;
      const rH = 1.85;
      const slopeL = Math.hypot(halfW, rH);
      const slopeA = Math.atan2(rH, halfW);
      for (const side of [-1, 1]) {
        const rGrp = new THREE.Group();
        rGrp.position.set(side * (halfW / 2), 4.0 + rH / 2 + yOffset, 0);
        rGrp.rotation.z = -side * slopeA;

        const rPanel = new THREE.Mesh(new THREE.BoxGeometry(slopeL + 0.25, 0.2, 3.65), patrolRedMat);
        rPanel.castShadow = true;
        rGrp.add(rPanel);

        const rSnow = new THREE.Mesh(new THREE.BoxGeometry(slopeL + 0.3, 0.24, 3.72), snowMat);
        rSnow.position.y = 0.2;
        rSnow.castShadow = true;
        rGrp.add(rSnow);

        group.add(rGrp);
      }

      // Gable infill triangles + snowy ridge cap
      const gableShape = new THREE.Shape();
      gableShape.moveTo(-1.4, 0);
      gableShape.lineTo(1.4, 0);
      gableShape.lineTo(0, rH - 0.15);
      gableShape.closePath();
      const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 2.75, bevelEnabled: false });
      gableGeo.translate(0, 4.0 + yOffset, -1.375);
      group.add(new THREE.Mesh(gableGeo, darkTimberMat));

      const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 3.76), snowMat);
      ridge.position.set(0, 4.0 + rH + 0.14 + yOffset, 0);
      group.add(ridge);

      // Tiny cast-iron warming stove chimney pipe
      const stovePipe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.35, 7), ironMat);
      stovePipe.position.set(0.75, 5.25 + yOffset, 0.72);
      group.add(stovePipe);

      // Iconic Crossed Skis mounted on front facade (-Z face)!
      const skiA = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.05, 0.06), skiRedMat);
      skiA.position.set(0, 3.1 + yOffset, -1.46);
      skiA.rotation.z = 0.48;
      const skiB = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.05, 0.06), skiBlueMat);
      skiB.position.set(0, 3.1 + yOffset, -1.5);
      skiB.rotation.z = -0.48;
      const binding = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.14), ironMat);
      binding.position.set(0, 3.1 + yOffset, -1.48);
      group.add(skiA, skiB, binding);
    } else {
      // White-and-cedar open-air Coastal Shade Pergola with slatted roof beams & sandstone corner planters
      const whitePostMat = flatMat(0xfaf8f2, 0.82);
      const cedarMat = flatMat(0xc89563, 0.82);
      const sandstoneMat = flatMat(0xe6d5b8, 0.82);
      const foliageMat = flatMat(0x38b000, 0.82);
      const canopyMat = flatMat(accentColor, 0.82);

      // 4 white corner posts + sandstone corner planters with tropical bushes
      for (const sx of [-1.85, 1.85]) {
        for (const sz of [-1.85, 1.85]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.05, 0.22), whitePostMat);
          post.position.set(sx, 1.52 + yOffset, sz);
          post.castShadow = true;
          group.add(post);

          const planter = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.48, 0.72), sandstoneMat);
          planter.position.set(sx, 0.24 + yOffset, sz);
          planter.castShadow = true;
          planter.receiveShadow = true;
          group.add(planter);

          const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), foliageMat);
          bush.position.set(sx * 0.9, 0.6 + yOffset, sz * 0.9);
          bush.scale.set(1.1, 0.8, 1.1);
          group.add(bush);
        }
        // White side top beams
        const sideBeam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 4.2), whitePostMat);
        sideBeam.position.set(sx, 3.08 + yOffset, 0);
        sideBeam.castShadow = true;
        group.add(sideBeam);
      }

      // Cedar slatted roof beams / rafters
      for (let rz = -1.7; rz <= 1.71; rz += 0.68) {
        const rafter = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.14, 0.16), cedarMat);
        rafter.position.set(0, 3.22 + yOffset, rz);
        rafter.castShadow = true;
        group.add(rafter);
      }

      // Woven pastel coastal shade cloth runner atop rafters
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 3.9), canopyMat);
      cloth.position.set(0, 3.31 + yOffset, 0);
      cloth.castShadow = true;
      group.add(cloth);

      // Cute coastal bench tucked underneath the shade pergola
      const bSeat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.6), cedarMat);
      bSeat.position.set(0, 0.48 + yOffset, 0);
      bSeat.castShadow = true;
      const bLegL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.46, 0.56), whitePostMat);
      bLegL.position.set(-0.82, 0.23 + yOffset, 0);
      const bLegR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.46, 0.56), whitePostMat);
      bLegR.position.set(0.82, 0.23 + yOffset, 0);
      group.add(bSeat, bLegL, bLegR);
    }

    mergeStaticChildren(group, { castShadow, receiveShadow: true, freezeMatrix: true });
    return group;
  }

  private spawnTower(spawn: DestructibleSpawn, seedIndex: number): void {
    const towerStyle = spawn.towerStyle ?? 'lifeguard';
    const isLifeguard = towerStyle === 'lifeguard';
    const isSkiHut = towerStyle === 'ski_hut';
    const isRadarTower = towerStyle === 'radar_tower';
    const accentColor =
      spawn.color ?? (isRadarTower ? 0xeab308 : isLifeguard || isSkiHut ? 0xef4444 : 0x22d3ee);
    const groundY = this.getTerrainHeightAt(spawn.x, spawn.z);
    const baseOffsetY = towerStyle === 'pergola' ? 0.1 : 0;

    const root = this.buildTowerVisualGroup(towerStyle, accentColor, 0, true);
    root.position.set(spawn.x, groundY + baseOffsetY, spawn.z);
    root.rotation.y = spawn.yaw;
    this.scene.add(root);

    const hx = isRadarTower ? 1.55 : isSkiHut ? 1.65 : isLifeguard ? 1.5 : 1.85;
    const hy = isRadarTower ? 3.2 : isSkiHut ? 2.45 : isLifeguard ? 2.5 : 1.65;
    const hz = isRadarTower ? 1.55 : isSkiHut ? 1.65 : isLifeguard ? 1.5 : 1.85;
    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
      position: new CANNON.Vec3(spawn.x, groundY + hy, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    this.world.addBody(body);

    // Uprooted whole-structure chunk mesh & proxy physics body for Tier 3 & 4 Doc-Ock Arm grabbing!
    const centerY = isRadarTower ? 3.4 : isSkiHut ? 2.5 : isLifeguard ? 2.6 : 1.65;
    const chunkMesh = this.buildTowerVisualGroup(towerStyle, accentColor, -centerY, false);
    chunkMesh.scale.setScalar(isRadarTower ? 0.72 : 0.84);
    chunkMesh.visible = false;

    const proxyBody = new CANNON.Body({
      mass: 135,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(hx * 0.78, hy * 0.78, hz * 0.78)),
      position: new CANNON.Vec3(spawn.x, groundY + 1.85, spawn.z),
      linearDamping: 0.14,
      angularDamping: 0.2,
      allowSleep: true,
      sleepSpeedLimit: 0.28,
      sleepTimeLimit: 0.8,
      collisionFilterGroup: COLLISION_GROUPS.DEBRIS,
      collisionFilterMask: 0,
      collisionResponse: false,
    });
    proxyBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    proxyBody.sleep();

    const grabbableEntity: GrabbableEntity = {
      id: `tower_${towerStyle}_${seedIndex}`,
      kind: 'house_chunk',
      label: isRadarTower
        ? 'Radar Watchtower'
        : isSkiHut
          ? 'Alpine Ski Hut'
          : isLifeguard
            ? 'Lifeguard Tower'
            : 'Coastal Pergola',
      body: proxyBody,
      mesh: chunkMesh,
      mass: 1650,
      hopperFillValue: 0,
      cashValue: 0,
      menaceValue: 22,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: -0.35,
    };

    const record: TowerRecord = {
      kind: 'tower',
      towerStyle,
      spawn,
      accentColor,
      root,
      body,
      hp: 2,
      hitCooldown: 0,
      shakeTimer: 0,
      shakeIntensity: 0,
      destroyed: false,
      uprooted: false,
      chunkThrown: false,
      chunkPendingCrashFx: false,
      chunkCrashFxDone: false,
      proxyBody,
      chunkMesh,
      grabbableEntity,
      basePos: new THREE.Vector3(spawn.x, groundY + baseOffsetY, spawn.z),
    };

    grabbableEntity.onGrabStart = () => {
      if (record.uprooted || record.destroyed) return;
      record.uprooted = true;
      grabbableEntity.isGrabbed = true;
      grabbableEntity.isInHopper = true;

      this.world.addBody(proxyBody);
      chunkMesh.position.set(proxyBody.position.x, proxyBody.position.y, proxyBody.position.z);
      chunkMesh.quaternion.set(
        proxyBody.quaternion.x,
        proxyBody.quaternion.y,
        proxyBody.quaternion.z,
        proxyBody.quaternion.w
      );
      chunkMesh.visible = true;
      this.scene.add(chunkMesh);

      this.collapseTower(record, new THREE.Vector3(0, 1, 0), null, 8.5, true, true);
    };

    grabbableEntity.onGrabEnd = () => {
      grabbableEntity.isGrabbed = false;
      grabbableEntity.isInHopper = true;
      record.chunkThrown = true;

      proxyBody.collisionFilterGroup = COLLISION_GROUPS.DEBRIS;
      proxyBody.collisionFilterMask = DEBRIS_COLLISION_MASK;
      proxyBody.collisionResponse = true;
      proxyBody.wakeUp();
    };

    proxyBody.addEventListener('collide', (ev: CollideEventLike) => {
      if (!record.chunkThrown || record.chunkCrashFxDone || record.chunkPendingCrashFx) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 3.2) {
        record.chunkPendingCrashFx = true;
      }
    });

    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed || record.hitCooldown > 0) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > 4.5) {
        this.pendingImpacts.push({
          record,
          impactSpeed,
          impactDir: computeImpactDir(ev.body, spawn.x, spawn.z),
          otherBody: ev.body,
          otherGroup: ev.body.collisionFilterGroup,
        });
      }
    });

    this.towers.push(record);
  }

  // --- 6. Destructible & Explosive Servo Fuel Pumps ---
  private buildFuelPumpVisualGroup(
    accentColor: number,
    yOffset = 0,
    freezeMatrix = true
  ): THREE.Group {
    const g = new THREE.Group();
    const plinthMat = flatMat(0x2b2f36, 0.72, 0.25);
    const bodyMat = flatMat(accentColor, 0.52, 0.14);
    const trimWhiteMat = flatMat(0xf8fafc, 0.65, 0.08);
    const darkHousingMat = flatMat(0x1e242c, 0.58, 0.22);
    const hoseMat = flatMat(0x181a1f, 0.85, 0.08);
    const nozzleMat = flatMat(0xcbd5e1, 0.32, 0.62);
    const screenBezelMat = flatMat(0x0f172a, 0.45, 0.2);
    const screenGlowMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 1.35,
      roughness: 0.22,
      flatShading: true,
    });
    const priceGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.25,
      roughness: 0.22,
      flatShading: true,
    });
    const topperLightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffe8a3,
      emissiveIntensity: 1.15,
      roughness: 0.25,
      flatShading: true,
    });

    // Heavy dark steel base plinth (sits seamlessly flush on the concrete pump island!)
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.26, 0.74), plinthMat);
    plinth.position.y = 0.13 + yOffset;
    g.add(plinth);

    // Main colored lower fuel bowser cabinet + white accent band
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.94, 0.56), bodyMat);
    lowerBody.position.y = 0.73 + yOffset;
    g.add(lowerBody);

    const whiteBand = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.59), trimWhiteMat);
    whiteBand.position.y = 1.08 + yOffset;
    g.add(whiteBand);

    // Upper meter & backlit price display housing
    const upperHousing = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.62, 0.54), darkHousingMat);
    upperHousing.position.y = 1.51 + yOffset;
    g.add(upperHousing);

    // Backlit price/litre displays on BOTH front (+Z) and back (-Z) faces
    for (const sideZ of [-1, 1]) {
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.44, 0.06), screenBezelMat);
      bezel.position.set(0, 1.51 + yOffset, sideZ * 0.27);
      g.add(bezel);

      const priceBar = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.14, 0.04), screenGlowMat);
      priceBar.position.set(0, 1.59 + yOffset, sideZ * 0.295);
      priceBar.userData.noMerge = true;
      g.add(priceBar);

      const litreBar = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.04), priceGlowMat);
      litreBar.position.set(0, 1.41 + yOffset, sideZ * 0.295);
      litreBar.userData.noMerge = true;
      g.add(litreBar);
    }

    // Branded top canopy topper + backlit top light bar
    const topper = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.28, 0.62), bodyMat);
    topper.position.y = 1.96 + yOffset;
    g.add(topper);

    const topperBar = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.1, 0.65), topperLightMat);
    topperBar.position.y = 1.96 + yOffset;
    topperBar.userData.noMerge = true;
    g.add(topperBar);

    // Side black fuel hose loop + metallic nozzle holstered on +X flank
    const hoseTop = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.56, 6), hoseMat);
    hoseTop.position.set(0.54, 1.38 + yOffset, 0.08);
    hoseTop.rotation.z = -0.34;
    const hoseMid = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.68, 6), hoseMat);
    hoseMid.position.set(0.62, 0.86 + yOffset, 0.08);
    hoseMid.rotation.z = 0.12;
    const hoseBot = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.44, 6), hoseMat);
    hoseBot.position.set(0.5, 0.68 + yOffset, 0.08);
    hoseBot.rotation.z = 0.78;

    const nozzleHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.12), nozzleMat);
    nozzleHandle.position.set(0.47, 1.24 + yOffset, 0.1);
    const nozzleSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.03, 0.24, 6), nozzleMat);
    nozzleSpout.position.set(0.47, 1.44 + yOffset, 0.1);
    nozzleSpout.rotation.z = 0.28;
    const holster = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.2), darkHousingMat);
    holster.position.set(0.44, 1.24 + yOffset, 0.08);
    g.add(hoseTop, hoseMid, hoseBot, nozzleHandle, nozzleSpout, holster);

    mergeStaticChildren(g, {
      castShadow: true,
      receiveShadow: true,
      freezeMatrix,
      skip: (o) => Boolean(o.userData.noMerge),
    });
    g.userData.chipperMaterial = 'metal';
    return g;
  }

  private spawnFuelPump(spawn: DestructibleSpawn, seedIndex: number): void {
    const accentColor = spawn.color ?? 0xe63946;
    const groundY = this.getTerrainHeightAt(spawn.x, spawn.z);

    const root = this.buildFuelPumpVisualGroup(accentColor, 0, true);
    root.position.set(spawn.x, groundY + 0.02, spawn.z);
    root.rotation.y = spawn.yaw;
    this.scene.add(root);

    // Scorched charred metal base stump revealed after explosion
    const stumpMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.96, 0.28, 0.66),
      flatMat(0x1f1c1a, 0.96, 0.15)
    );
    stumpMesh.position.set(spawn.x, groundY + 0.15, spawn.z);
    stumpMesh.rotation.y = spawn.yaw;
    stumpMesh.visible = false;
    this.scene.add(stumpMesh);

    // Expanding fiery fireball flash sphere (hidden until detonated!)
    const blastMat = new THREE.MeshBasicMaterial({
      color: 0xff8c00,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const blastMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.0, 1), blastMat);
    blastMesh.position.set(spawn.x, groundY + 1.2, spawn.z);
    blastMesh.visible = false;
    this.scene.add(blastMesh);

    // Real solid static physics body so cars, trucks, and on-foot players collide cleanly!
    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(0.54, 1.06, 0.42)),
      position: new CANNON.Vec3(spawn.x, groundY + 1.06, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    this.world.addBody(body);

    // Grabbable by high-tier arm (Doc-Ock arm rips bowser off the island & yeets it as a bomb!)
    const chunkMesh = this.buildFuelPumpVisualGroup(accentColor, -1.06, false);
    chunkMesh.visible = false;

    const proxyBody = new CANNON.Body({
      mass: 48,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.48, 0.96, 0.36)),
      position: new CANNON.Vec3(spawn.x, groundY + 1.1, spawn.z),
      linearDamping: 0.14,
      angularDamping: 0.2,
      allowSleep: true,
      sleepSpeedLimit: 0.25,
      sleepTimeLimit: 0.8,
      collisionFilterGroup: COLLISION_GROUPS.DEBRIS,
      collisionFilterMask: 0,
      collisionResponse: false,
    });
    proxyBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    proxyBody.sleep();

    const grabbableEntity: GrabbableEntity = {
      id: `fuel_pump_${seedIndex}`,
      kind: 'house_chunk',
      label: 'Fuel Pump',
      body: proxyBody,
      mesh: chunkMesh,
      mass: 520,
      hopperFillValue: 0,
      cashValue: 0,
      menaceValue: 18,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: -0.25,
    };

    const record: FuelPumpRecord = {
      kind: 'fuel_pump',
      spawn,
      accentColor,
      root,
      stumpMesh,
      blastMesh,
      blastMat,
      blastAge: -1,
      body,
      hp: 3,
      destroyed: false,
      uprooted: false,
      chunkThrown: false,
      chunkPendingExplode: false,
      chainTimer: -1,
      chainCausedByPlayer: true,
      proxyBody,
      chunkMesh,
      grabbableEntity,
    };

    grabbableEntity.onGrabStart = () => {
      if (record.uprooted || record.destroyed) return;
      record.uprooted = true;
      grabbableEntity.isGrabbed = true;
      grabbableEntity.isInHopper = true;

      // Rip off the concrete island cleanly with fuel spray sparks!
      this.world.removeBody(record.body);
      record.root.visible = false;
      record.stumpMesh.visible = true;

      this.world.addBody(proxyBody);
      chunkMesh.position.set(proxyBody.position.x, proxyBody.position.y, proxyBody.position.z);
      chunkMesh.quaternion.set(
        proxyBody.quaternion.x,
        proxyBody.quaternion.y,
        proxyBody.quaternion.z,
        proxyBody.quaternion.w
      );
      chunkMesh.visible = true;
      this.scene.add(chunkMesh);

      const ripPos = new THREE.Vector3(spawn.x, groundY + 0.6, spawn.z);
      this.spawnParticles(ripPos, 10, 0xffea70, 6.2, 4.8, 0.7, 0.8, -14, 0xff8800);
      this.callbacks.onCrashImpact?.('metal', 0.8);
    };

    grabbableEntity.onGrabEnd = () => {
      grabbableEntity.isGrabbed = false;
      grabbableEntity.isInHopper = true;
      record.chunkThrown = true;

      proxyBody.collisionFilterGroup = COLLISION_GROUPS.DEBRIS;
      proxyBody.collisionFilterMask = DEBRIS_COLLISION_MASK;
      proxyBody.collisionResponse = true;
      proxyBody.wakeUp();
    };

    proxyBody.addEventListener('collide', (ev: CollideEventLike) => {
      if (!record.chunkThrown || record.destroyed || record.chunkPendingExplode) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 2.4) {
        record.chunkPendingExplode = true;
      }
    });

    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed || record.uprooted) return;
      // Walking or sprinting into a steel fuel pump on foot should NOT detonate it!
      if ((ev.body.collisionFilterGroup & COLLISION_GROUPS.LOCAL) !== 0) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > 4.2) {
        this.pendingImpacts.push({
          record,
          impactSpeed,
          impactDir: computeImpactDir(ev.body, spawn.x, spawn.z),
          otherBody: ev.body,
          otherGroup: ev.body.collisionFilterGroup,
        });
      }
    });

    this.fuelPumps.push(record);
  }

  private buildHouseInteriorGroup(
    width: number,
    depth: number,
    houseIndex: number
  ): THREE.Group {
    const interior = new THREE.Group();
    interior.position.y = 0.06;
    interior.visible = false;

    const floorColors = [0xc68b59, 0xd4a373, 0xb87a4b, 0xc9966b];
    const rugColors = [0xb5384a, 0x2a9d8f, 0xe09f3e, 0x355070, 0x6a4c93];
    const sofaColors = [0xe76f51, 0x3a86ff, 0x52b788, 0xd64550, 0x9b5de5];

    const floorMat = flatMat(floorColors[houseIndex % floorColors.length], 0.85, 0.05);
    const rugOuterMat = flatMat(rugColors[houseIndex % rugColors.length], 0.85, 0.05);
    const rugInnerMat = flatMat(0xf4e8c1, 0.85, 0.05);
    const sofaMat = flatMat(sofaColors[houseIndex % sofaColors.length], 0.85, 0.05);
    const pillowMat = flatMat(0xffd166, 0.85, 0.05);
    const woodMat = flatMat(0x7f4f24, 0.85, 0.05);
    const lightWoodMat = flatMat(0xa67c52, 0.85, 0.05);
    const tvBodyMat = flatMat(0x2b2d42, 0.85, 0.05);
    const lampShadeMat = flatMat(0xfff3b0, 0.85, 0.05);
    const metalMat = flatMat(0x495057, 0.85, 0.05);
    const mugMat = flatMat(0xf8f9fa, 0.85, 0.05);

    const floorW = Math.max(6.2, width * 0.86);
    const floorD = Math.max(5.4, depth * 0.84);

    if (this.isArea51) {
      // Military Barracks / Bunker Interior: concrete slab, army bunks, supply crates & tactical radar console!
      const concreteMat = flatMat(0x6e7375, 0.9, 0.05);
      const oliveCotMat = flatMat(0x55604a, 0.88, 0.05);
      const khakiBlanketMat = flatMat(0x8c8266, 0.88, 0.05);
      const crateMat = flatMat(0x5b6b4d, 0.85, 0.08);
      const steelLockerMat = flatMat(0x3f474d, 0.68, 0.28);
      const hazardMat = flatMat(0xeab308, 0.65, 0.1);

      const floorSlab = new THREE.Mesh(new THREE.BoxGeometry(floorW, 0.12, floorD), concreteMat);
      floorSlab.position.y = 0.06;
      interior.add(floorSlab);

      // Two olive military bunks / cots on the west side
      for (const bz of [-1.25, 1.15]) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.34, 0.95), steelLockerMat);
        frame.position.set(-floorW * 0.26, 0.29, bz);
        const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.2, 0.86), oliveCotMat);
        mattress.position.set(-floorW * 0.26, 0.54, bz);
        const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 0.88), khakiBlanketMat);
        blanket.position.set(-floorW * 0.26 + 0.35, 0.56, bz);
        interior.add(frame, mattress, blanket);
      }

      // Tactical briefing desk + glowing radar/intel monitor (using shared tvScreenMat!)
      const deskX = floorW * 0.2;
      const deskZ = -0.3;
      const desk = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.72, 1.15), steelLockerMat);
      desk.position.set(deskX, 0.48, deskZ);
      interior.add(desk);

      const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.72, 0.45), steelLockerMat);
      consoleBox.position.set(deskX, 1.16, deskZ - 0.22);
      interior.add(consoleBox);

      const radarScreen = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.52, 0.06), this.tvScreenMat);
      radarScreen.position.set(deskX, 1.18, deskZ + 0.03);
      radarScreen.castShadow = false;
      radarScreen.receiveShadow = false;
      interior.add(radarScreen);

      // Military supply crates & steel footlockers
      const crateA = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 0.85), crateMat);
      crateA.position.set(deskX + 0.25, 0.49, 1.45);
      const crateBand = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.88), hazardMat);
      crateBand.position.set(deskX + 0.25, 0.72, 1.45);
      const locker = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.75, 0.65), steelLockerMat);
      locker.position.set(-0.2, 0.99, -floorD * 0.36);
      interior.add(crateA, crateBand, locker);

      mergeStaticChildren(interior, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => o === radarScreen,
      });
      return interior;
    }

    // 1. Warm hardwood/tiled floor slab
    const floorSlab = new THREE.Mesh(new THREE.BoxGeometry(floorW, 0.12, floorD), floorMat);
    floorSlab.position.y = 0.06;
    interior.add(floorSlab);

    // 2. Cozy patterned living-room rug
    const rugOuter = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.04, 2.4), rugOuterMat);
    rugOuter.position.set(-0.9, 0.14, -0.15);
    interior.add(rugOuter);

    const rugInner = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.045, 1.55), rugInnerMat);
    rugInner.position.set(-0.9, 0.145, -0.15);
    interior.add(rugInner);

    // 3. Low-poly colorful sofa/couch facing the TV (-Z)
    const sofaX = -0.9;
    const sofaZ = 1.3;
    const sofaBase = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.44, 0.95), sofaMat);
    sofaBase.position.set(sofaX, 0.34, sofaZ);
    interior.add(sofaBase);

    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.62, 0.26), sofaMat);
    sofaBack.position.set(sofaX, 0.72, sofaZ + 0.35);
    interior.add(sofaBack);

    for (const armX of [-1.14, 1.14]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.58, 0.95), sofaMat);
      arm.position.set(sofaX + armX, 0.48, sofaZ);
      interior.add(arm);
    }
    const pillow1 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.18), pillowMat);
    pillow1.position.set(sofaX - 0.75, 0.68, sofaZ + 0.12);
    pillow1.rotation.z = 0.18;
    const pillow2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.18), rugInnerMat);
    pillow2.position.set(sofaX + 0.75, 0.68, sofaZ + 0.12);
    pillow2.rotation.z = -0.15;
    interior.add(pillow1, pillow2);

    // 4. Coffee table + tiny mug
    const ctX = -0.9;
    const ctZ = -0.1;
    const ctTop = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.09, 0.78), woodMat);
    ctTop.position.set(ctX, 0.48, ctZ);
    interior.add(ctTop);

    for (const [lx, lz] of [
      [-0.6, -0.28],
      [0.6, -0.28],
      [-0.6, 0.28],
      [0.6, 0.28],
    ]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.36, 0.09), woodMat);
      leg.position.set(ctX + lx, 0.3, ctZ + lz);
      interior.add(leg);
    }
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.12, 6), mugMat);
    mug.position.set(ctX + 0.28, 0.58, ctZ - 0.05);
    interior.add(mug);

    // 5. Retro TV stand + boxy TV + glowing cyan screen facing the couch
    const tvX = -0.9;
    const tvZ = -1.65;
    const tvStand = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.54, 0.56), lightWoodMat);
    tvStand.position.set(tvX, 0.39, tvZ);
    interior.add(tvStand);

    const tvBox = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.76, 0.5), tvBodyMat);
    tvBox.position.set(tvX, 1.04, tvZ);
    interior.add(tvBox);

    for (const antSign of [-1, 1]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 0.46, 5), metalMat);
      ant.position.set(tvX + antSign * 0.16, 1.6, tvZ);
      ant.rotation.z = -antSign * 0.42;
      interior.add(ant);
    }

    const tvScreen = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.56, 0.06), this.tvScreenMat);
    tvScreen.position.set(tvX, 1.05, tvZ + 0.25);
    tvScreen.castShadow = false;
    tvScreen.receiveShadow = false;
    interior.add(tvScreen);

    // 6. Dining table + 2 chairs on the right (+X) side
    const dtX = Math.min(2.4, floorW * 0.27);
    const dtZ = 0.15;
    const diningTop = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 1.25), lightWoodMat);
    diningTop.position.set(dtX, 0.82, dtZ);
    interior.add(diningTop);

    for (const [lx, lz] of [
      [-0.62, -0.5],
      [0.62, -0.5],
      [-0.62, 0.5],
      [0.62, 0.5],
    ]) {
      const dLeg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 0.1), woodMat);
      dLeg.position.set(dtX + lx, 0.47, dtZ + lz);
      interior.add(dLeg);
    }

    for (const chairDir of [-1, 1]) {
      const cz = dtZ + chairDir * 0.92;
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.48), woodMat);
      seat.position.set(dtX, 0.5, cz);
      const cBack = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.08), woodMat);
      cBack.position.set(dtX, 0.78, cz + chairDir * 0.21);
      const cBase = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 0.38), woodMat);
      cBase.position.set(dtX, 0.3, cz);
      interior.add(seat, cBack, cBase);
    }

    // 7. Standing floor lamp beside the sofa
    const lampX = Math.max(-floorW * 0.38, sofaX - 1.65);
    const lampZ = sofaZ + 0.1;
    const lampFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.08, 7), metalMat);
    lampFoot.position.set(lampX, 0.16, lampZ);
    const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.48, 6), metalMat);
    lampPole.position.set(lampX, 0.92, lampZ);
    const lampShade = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.4, 7), lampShadeMat);
    lampShade.position.set(lampX, 1.72, lampZ);
    interior.add(lampFoot, lampPole, lampShade);

    // Merge all static interior pieces into 1 draw call (+ 1 shared emissive TV screen = 2 draw calls!)
    mergeStaticChildren(interior, {
      castShadow: false,
      receiveShadow: true,
      freezeMatrix: true,
      skip: (o) => o === tvScreen,
    });

    return interior;
  }

  private revealHouseInterior(record: HouseRecord): void {
    record.interiorGroup.visible = true;
    if (!record.interiorRevealed) {
      record.interiorRevealed = true;
      const interiorWorldPos = new THREE.Vector3(record.spawn.x, 0.25, record.spawn.z);
      this.callbacks.onHouseInteriorRevealed?.(record.houseIndex, interiorWorldPos);
    }
  }

  private buildUprootedHouseChunkMesh(
    width: number,
    depth: number,
    height: number,
    wallColor: number,
    roofColor: number,
    hasGable: boolean,
    hasSolar: boolean
  ): THREE.Group {
    const chunk = new THREE.Group();
    const scale = 0.56;
    const w = width * scale;
    const d = depth * scale;
    const upperWallH = height * 0.42 * scale;

    const wallMat = flatMat(wallColor, 0.82, 0.05);
    const roofMat = flatMat(roofColor, 0.82, 0.05);
    const trimMat = flatMat(0xf8f9fa, 0.82, 0.05);
    const brickMat = flatMat(0x9e5b40, 0.82, 0.05);
    const beamMat = flatMat(0x8d6342, 0.82, 0.05);
    const darkWinMat = flatMat(0x36495c, 0.82, 0.05);

    // Colorful upper walls section torn off the foundation
    const upperWalls = new THREE.Mesh(new THREE.BoxGeometry(w, upperWallH, d), wallMat);
    upperWalls.position.y = -upperWallH * 0.25;
    chunk.add(upperWalls);

    // Splintered wooden joists jutting out underneath
    for (let i = -2; i <= 2; i++) {
      const joist = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.22, d * 0.92),
        beamMat
      );
      joist.position.set((i / 2.4) * (w * 0.42), -upperWallH * 0.78, 0);
      joist.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.12;
      chunk.add(joist);
    }

    // Front & side window cutouts on the ripped upper story
    const frontWin = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.52, upperWallH * 0.48, 0.14),
      darkWinMat
    );
    frontWin.position.set(0, -upperWallH * 0.2, -d * 0.5 - 0.02);
    chunk.add(frontWin);

    const trimBand = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.14, 0.16, d + 0.14),
      trimMat
    );
    trimBand.position.y = upperWallH * 0.28;
    chunk.add(trimBand);

    // Full colorful roof cap (coastal flat terrace, Area 51 Quonset/bunker, alpine chalet, or suburban gable/pyramid)
    const roofBaseY = upperWallH * 0.32;
    if (this.isArea51) {
      const steelDarkMat = flatMat(0x2f353b, 0.68, 0.3);
      const hazardMat = flatMat(0xeab308, 0.62);
      const archH = 2.2 * scale;
      const archShape = new THREE.Shape();
      const segs = 10;
      archShape.moveTo(-w / 2 - 0.18, 0);
      for (let s = 1; s <= segs; s++) {
        const theta = Math.PI - (s / segs) * Math.PI;
        archShape.lineTo(Math.cos(theta) * (w / 2 + 0.18), Math.sin(theta) * archH);
      }
      archShape.closePath();
      const archGeo = new THREE.ExtrudeGeometry(archShape, {
        depth: d + 0.36,
        bevelEnabled: false,
      });
      archGeo.translate(0, roofBaseY, -(d + 0.36) / 2);
      chunk.add(new THREE.Mesh(archGeo, roofMat));

      const hazardStrip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.85, 0.14, 0.14), hazardMat);
      hazardStrip.position.set(0, roofBaseY - 0.08, -d * 0.5 - 0.04);
      chunk.add(hazardStrip);

      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.09, 2.0 * scale, 6),
        steelDarkMat
      );
      mast.position.set(w * 0.25, roofBaseY + archH * 0.85, d * 0.12);
      mast.rotation.z = 0.18;
      chunk.add(mast);
    } else if (this.isBayside) {
      const cedarMat = flatMat(0xb07d50, 0.82, 0.05);
      const terraceSlab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.18, d + 0.22), trimMat);
      terraceSlab.position.y = roofBaseY + 0.09;
      chunk.add(terraceSlab);

      const parapet = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.34, d + 0.24), trimMat);
      parapet.position.y = roofBaseY + 0.32;
      chunk.add(parapet);

      for (let b = -2; b <= 2; b++) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, d * 0.72), cedarMat);
        beam.position.set(b * (w * 0.16), roofBaseY + 0.82, 0);
        chunk.add(beam);
      }

      const coastalVent = new THREE.Mesh(
        new THREE.BoxGeometry(0.8 * scale, 1.15 * scale, 0.8 * scale),
        roofMat
      );
      coastalVent.position.set(w * 0.28, roofBaseY + 0.75 * scale, d * 0.18);
      chunk.add(coastalVent);
    } else if (this.isAlpine) {
      const snowMat = flatMat(0xf8fafc, 0.82);
      const stoneMat = flatMat(0x475569, 0.82);
      const roofH = 3.2 * scale;
      const halfSpanX = w / 2 + 0.55;
      const slopeL = Math.hypot(halfSpanX, roofH);
      const slopeA = Math.atan2(roofH, halfSpanX);
      for (const side of [-1, 1]) {
        const sGrp = new THREE.Group();
        sGrp.position.set(side * (halfSpanX / 2), roofBaseY + roofH / 2, 0);
        sGrp.rotation.z = -side * slopeA;
        sGrp.add(new THREE.Mesh(new THREE.BoxGeometry(slopeL + 0.2, 0.18, d + 0.7), roofMat));
        const snowSlab = new THREE.Mesh(
          new THREE.BoxGeometry(slopeL + 0.25, 0.22, d + 0.76),
          snowMat
        );
        snowSlab.position.y = 0.18;
        sGrp.add(snowSlab);
        chunk.add(sGrp);
      }
      const chimney = new THREE.Mesh(
        new THREE.BoxGeometry(1.0 * scale, 2.3 * scale, 1.0 * scale),
        stoneMat
      );
      chimney.position.set(w * 0.28, roofBaseY + 1.45 * scale, d * 0.14);
      chimney.rotation.z = 0.14;
      chunk.add(chimney);
    } else {
      if (hasGable) {
        const roofH = 2.5 * scale;
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-w / 2 - 0.32, 0);
        roofShape.lineTo(w / 2 + 0.32, 0);
        roofShape.lineTo(0, roofH);
        roofShape.closePath();

        const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
          depth: d + 0.55,
          bevelEnabled: false,
        });
        roofGeo.translate(0, roofBaseY, -(d + 0.55) / 2);
        chunk.add(new THREE.Mesh(roofGeo, roofMat));
      } else {
        const pyramidR = Math.max(w, d) * 0.78;
        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(pyramidR, 2.6 * scale, 4),
          roofMat
        );
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(w / (pyramidR * 1.32), 1, d / (pyramidR * 1.32));
        roof.position.y = roofBaseY + 1.3 * scale;
        chunk.add(roof);
      }

      if (hasSolar) {
        const solarMat = flatMat(0x1d3557, 0.82, 0.05);
        const panel = new THREE.Mesh(
          new THREE.BoxGeometry(2.6 * scale, 0.1, 1.4 * scale),
          solarMat
        );
        panel.position.set(-w * 0.18, roofBaseY + 1.35 * scale, -d * 0.18);
        panel.rotation.x = -0.35;
        chunk.add(panel);
      }

      // Brick chimney still clinging to the torn-off roof!
      const chimney = new THREE.Mesh(
        new THREE.BoxGeometry(0.9 * scale, 2.1 * scale, 0.9 * scale),
        brickMat
      );
      chimney.position.set(w * 0.28, roofBaseY + 1.3 * scale, d * 0.15);
      chimney.rotation.z = 0.14;
      chunk.add(chimney);
    }

    mergeStaticChildren(chunk, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    return chunk;
  }

  private collapseHouse(
    record: HouseRecord,
    impactDir: THREE.Vector3,
    uprootedByArm = false,
    causedByPlayer = true
  ): void {
    if (record.destroyed) return;
    record.destroyed = true;
    record.hp = 0;
    record.collapsing = true;
    record.collapseProgress = 0;
    record.shakeTimer = 0.52;
    record.shakeIntensity = 0.44;
    record.windowMesh.material = this.brokenWindowMat;
    record.grabbableEntity.isInHopper = true;
    for (const c of record.crackMeshes) c.visible = true;
    if (uprootedByArm) {
      record.roofGroup.visible = false;
      record.chimneyMesh.visible = false;
    }
    this.revealHouseInterior(record);
    this.destroyedCount++;

    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    // Replace tall house collider with a low floor slab so revealed living room & occupants are accessible
    this.world.removeBody(record.body);
    const rubbleBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(record.width * 0.46, 0.1, record.depth * 0.46)),
      position: new CANNON.Vec3(record.spawn.x, groundY + 0.08, record.spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    rubbleBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), record.spawn.yaw);
    this.world.addBody(rubbleBody);
    record.body = rubbleBody;

    // Burst 11 colorful wall/roof/brick physics chunks + 22 billowing dust clouds!
    this.spawnHouseDebris(record, impactDir, 11, 22);

    const housePos = new THREE.Vector3(record.spawn.x, groundY + 2.2, record.spawn.z);
    this.callbacks.onCrashImpact?.('house', 1.0);
    this.callbacks.onHouseDamaged?.(record.houseIndex, housePos, true, causedByPlayer);
    this.callbacks.onDestroyed?.('house', housePos, record.houseIndex, causedByPlayer);
  }

  // --- Impact Processing (safely outside world.step()) ---
  private processImpact(impact: PendingImpact): void {
    const { record, impactSpeed, impactDir, otherBody, otherGroup } = impact;
    const causedByPlayer = otherGroup === COLLISION_GROUPS.TRUCK;

    if (record.kind === 'fence') {
      this.breakFence(record, impactSpeed, impactDir, causedByPlayer);
      return;
    }

    if (record.kind === 'lamp') {
      this.breakLamp(record, impactSpeed, impactDir, otherBody, causedByPlayer);
      return;
    }

    if (record.kind === 'tree') {
      this.breakTree(record, impactSpeed, impactDir, otherBody, causedByPlayer);
      return;
    }

    if (record.kind === 'house') {
      // Only player truck, Doc-Ock grab, or heavy prop/BBQ blast can damage houses (never police/AI cars!)
      if (otherGroup === COLLISION_GROUPS.VEHICLE) return;
      this.damageHouse(record, impactDir, causedByPlayer);
      return;
    }

    if (record.kind === 'tower') {
      this.damageTower(record, impactSpeed, impactDir, otherBody, causedByPlayer);
      return;
    }

    if (record.kind === 'fuel_pump') {
      this.explodeFuelPump(record, impactSpeed, impactDir, otherBody, causedByPlayer);
    }
  }

  private breakFence(
    record: FenceRecord,
    impactSpeed: number,
    impactDir: THREE.Vector3,
    causedByPlayer: boolean
  ): void {
    if (record.destroyed) return;
    record.destroyed = true;
    this.destroyedCount++;

    this.world.removeBody(record.body);
    if (record.playerSolidBody) {
      this.world.removeBody(record.playerSolidBody);
      record.playerSolidBody = null;
    }
    record.mesh.visible = false;

    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    const pos = new THREE.Vector3(record.spawn.x, groundY + 0.55, record.spawn.z);
    const tangentX = Math.cos(record.spawn.yaw);
    const tangentZ = -Math.sin(record.spawn.yaw);
    const length = record.spawn.width ?? 6.8;

    // Shatter into 4 flying wooden plank debris chunks
    for (let i = 0; i < 4; i++) {
      const offset = ((i + 0.5) / 4 - 0.5) * length * 0.85;
      const cPos = new THREE.Vector3(
        pos.x + tangentX * offset,
        groundY + 0.55 + Math.random() * 0.35,
        pos.z + tangentZ * offset
      );
      const speedBoost = Math.min(11, Math.max(4.5, impactSpeed * 0.72));
      const cVel = new THREE.Vector3(
        impactDir.x * speedBoost + (Math.random() - 0.5) * 4.2,
        3.4 + Math.random() * 3.2,
        impactDir.z * speedBoost + (Math.random() - 0.5) * 4.2
      );
      const plankColor = this.isArea51
        ? i === 3
          ? 0xeab308
          : i % 2 === 0
            ? 0x5d664f
            : 0x4b5358
        : this.isAlpine
          ? i === 3
            ? 0xf8fafc
            : 0x6b4423
          : this.isBayside && i === 3
            ? 0x4ecdc4
            : 0xf7f4eb;
      this.spawnDebrisChunk(
        cPos,
        cVel,
        plankColor,
        1.15,
        0.6,
        0.7,
        13,
        this.isArea51 ? 'metal' : 'wood'
      );
    }

    // Wood splinters / desert dust / crisp snow puff
    this.spawnParticles(
      pos,
      7,
      this.isArea51 ? 0xd4a373 : this.isAlpine ? 0xeef6ff : 0xf3e8d2,
      5.2,
      4.2,
      0.75,
      1.1
    );

    const intensity = THREE.MathUtils.clamp(impactSpeed / 12, 0.35, 1.0);
    this.callbacks.onCrashImpact?.('wood', intensity);
    this.callbacks.onDestroyed?.('fence', pos, record.spawn.houseIndex, causedByPlayer);
  }

  private breakLamp(
    record: LampRecord,
    impactSpeed: number,
    impactDir: THREE.Vector3,
    otherBody: CANNON.Body | null,
    causedByPlayer: boolean
  ): void {
    if (record.destroyed) return;
    record.destroyed = true;
    this.destroyedCount++;

    this.world.removeBody(record.staticBody);

    // Preserve some follow-through momentum if truck just snapped the pole
    if (otherBody) {
      this.applyBreakFollowThrough(otherBody, impactDir, impactSpeed, 0.72);
    }

    // Dim lantern, kill light cone, reveal & bend stump slightly
    record.bulbMesh.material = this.deadLampBulbMat;
    record.coneMesh.visible = false;
    record.root.visible = true;
    record.stumpMesh.visible = true;
    record.stumpMesh.rotation.z = 0.28;

    // Detach upper poleGroup into scene root so its transform syncs directly to dynamicBody
    record.root.updateMatrixWorld(true);
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    record.poleGroup.getWorldPosition(worldPos);
    record.poleGroup.getWorldQuaternion(worldQuat);
    this.scene.attach(record.poleGroup);
    record.poleGroup.position.copy(worldPos);
    record.poleGroup.quaternion.copy(worldQuat);

    const dynBody = new CANNON.Body({
      mass: 26,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.18, 2.55, 0.18)),
      position: new CANNON.Vec3(worldPos.x, worldPos.y, worldPos.z),
      linearDamping: 0.2,
      angularDamping: 0.24,
      allowSleep: true,
      sleepSpeedLimit: 0.22,
      sleepTimeLimit: 0.8,
      collisionFilterGroup: COLLISION_GROUPS.PROP,
      collisionFilterMask: GRABBABLE_LAMP_MASK,
    });
    dynBody.quaternion.set(worldQuat.x, worldQuat.y, worldQuat.z, worldQuat.w);

    const launchSpd = Math.min(13, Math.max(5.5, impactSpeed * 0.85));
    dynBody.velocity.set(
      impactDir.x * launchSpd,
      3.0 + Math.min(3.0, impactSpeed * 0.2),
      impactDir.z * launchSpd
    );
    // Realistic topple torque around perpendicular horizontal axis
    dynBody.angularVelocity.set(
      impactDir.z * 3.8 + (Math.random() - 0.5) * 1.5,
      (Math.random() - 0.5) * 2.5,
      -impactDir.x * 3.8 + (Math.random() - 0.5) * 1.5
    );
    this.world.addBody(dynBody);
    record.dynamicBody = dynBody;

    // Register snapped lamp as a grabbable chaos prop!
    record.poleGroup.userData.chipperMaterial = 'metal';
    const lampEntity: GrabbableEntity = {
      id: `snapped_lamp_${this.nextLampEntityId++}`,
      kind: 'debris',
      label: 'Snapped Streetlamp',
      body: dynBody,
      mesh: record.poleGroup,
      mass: 26,
      hopperFillValue: 12,
      cashValue: 0,
      menaceValue: 16,
      isBin: false,
      isEmptied: false,
      isTipped: true,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0,
      onGrabStart: () => {
        lampEntity.isGrabbed = true;
        dynBody.wakeUp();
      },
      onGrabEnd: () => {
        lampEntity.isGrabbed = false;
        dynBody.wakeUp();
      },
      onHoppered: () => {
        lampEntity.isInHopper = true;
      },
    };
    record.grabbableEntity = lampEntity;
    this.grabbableDebris.push(lampEntity);

    // Bright electric spark burst at the snap point!
    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    const snapPos = new THREE.Vector3(record.spawn.x, groundY + 0.75, record.spawn.z);
    this.spawnParticles(snapPos, 12, 0xffea70, 7.5, 5.2, 0.6, 0.85, -16, 0xffaa00);

    const intensity = THREE.MathUtils.clamp(impactSpeed / 12, 0.45, 1.0);
    this.callbacks.onCrashImpact?.('metal', intensity);
    this.callbacks.onDestroyed?.('lamp', snapPos, undefined, causedByPlayer);
  }

  private breakTree(
    record: TreeRecord,
    impactSpeed: number,
    impactDir: THREE.Vector3,
    otherBody: CANNON.Body | null,
    causedByPlayer: boolean
  ): void {
    if (record.destroyed) return;
    record.destroyed = true;
    this.destroyedCount++;

    this.world.removeBody(record.staticBody);
    record.stumpMesh.visible = true;
    if (otherBody) {
      this.applyBreakFollowThrough(otherBody, impactDir, impactSpeed, 0.55);
    }

    const pos = record.upperGroup.position.clone();
    const quat = record.upperGroup.quaternion.clone();

    const isPalmFallen = record.spawn.treeVariant === 'palm';
    const dynBody = new CANNON.Body({
      mass: 52,
      material: this.propMaterial,
      shape: new CANNON.Box(
        new CANNON.Vec3(
          Math.max(0.45, 0.65 * record.scale),
          isPalmFallen ? Math.max(2.3, 2.5 * record.scale) : 1.9 * record.scale,
          Math.max(0.45, 0.65 * record.scale)
        )
      ),
      position: new CANNON.Vec3(pos.x, pos.y + 0.15, pos.z),
      linearDamping: 0.25,
      angularDamping: 0.3,
      allowSleep: true,
      sleepSpeedLimit: 0.25,
      sleepTimeLimit: 0.75,
      collisionFilterGroup: COLLISION_GROUPS.DEBRIS,
      collisionFilterMask: DEBRIS_COLLISION_MASK,
    });
    dynBody.quaternion.set(quat.x, quat.y, quat.z, quat.w);

    const launchSpd = Math.min(11, Math.max(4.5, impactSpeed * 0.65));
    dynBody.velocity.set(
      impactDir.x * launchSpd,
      2.6 + Math.min(2.4, impactSpeed * 0.16),
      impactDir.z * launchSpd
    );
    dynBody.angularVelocity.set(
      impactDir.z * 2.9 + (Math.random() - 0.5) * 1.2,
      (Math.random() - 0.5) * 2.0,
      -impactDir.x * 2.9 + (Math.random() - 0.5) * 1.2
    );
    this.world.addBody(dynBody);
    record.dynamicBody = dynBody;

    // Register fallen tree as a grabbable debris entity so black holes pull & absorb it too!
    record.upperGroup.userData.chipperMaterial = 'wood';
    record.upperGroup.userData.isStandingTree = false;
    record.standingEntity.isInHopper = true;
    const treeEntity: GrabbableEntity = {
      id: `fallen_tree_${this.nextTreeEntityId++}`,
      kind: 'debris',
      label:
        record.spawn.treeVariant === 'cactus'
          ? 'Fallen Cactus'
          : record.spawn.treeVariant === 'palm'
            ? 'Fallen Palm Tree'
            : this.isAlpine && record.spawn.treeVariant === 'pine'
              ? 'Snowy Pine Tree'
              : 'Fallen Tree',
      body: dynBody,
      mesh: record.upperGroup,
      mass: 52,
      hopperFillValue: 16,
      cashValue: 0,
      menaceValue: 14,
      isBin: false,
      isEmptied: false,
      isTipped: true,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: record.spawn.houseIndex ?? -1,
      grabOffsetY: 0,
      onGrabStart: () => {
        treeEntity.isGrabbed = true;
        dynBody.wakeUp();
      },
      onGrabEnd: () => {
        treeEntity.isGrabbed = false;
        dynBody.wakeUp();
      },
      onHoppered: () => {
        treeEntity.isInHopper = true;
      },
    };
    record.activeEntity = treeEntity;
    this.grabbableDebris.push(treeEntity);

    // Enforce cap on active fallen tree bodies
    this.activeFallenTrees.push(record);
    if (this.activeFallenTrees.length > MAX_ACTIVE_FALLEN_TREES) {
      const oldest = this.activeFallenTrees.shift();
      if (oldest?.dynamicBody) {
        oldest.dynamicBody.sleep();
      }
    }

    // Burst 8 colorful foliage leaf chunks + 5 wood splinter chunks (+ snow puff in Alpine)
    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    const canopyOrigin = new THREE.Vector3(record.spawn.x, groundY + 3.1, record.spawn.z);
    this.spawnParticles(canopyOrigin, 8, record.canopyColor, 6.2, 5.4, 1.35, 1.8, -8.5);
    if (this.isAlpine) {
      this.spawnParticles(canopyOrigin, 6, 0xf8fafc, 5.8, 4.8, 1.25, 1.5, -9.5);
    } else if (record.spawn.treeVariant === 'cactus') {
      this.spawnParticles(canopyOrigin, 6, 0xd4a373, 5.5, 4.2, 1.15, 1.4, -10.5);
    }
    const stumpPos = new THREE.Vector3(record.spawn.x, groundY + 0.7, record.spawn.z);
    this.spawnParticles(
      stumpPos,
      5,
      record.spawn.treeVariant === 'cactus' ? 0x74c668 : 0x9c6644,
      4.5,
      3.8,
      0.8,
      1.0,
      -14
    );

    const intensity = THREE.MathUtils.clamp(impactSpeed / 13, 0.5, 1.0);
    this.callbacks.onCrashImpact?.('wood', intensity);
    this.callbacks.onDestroyed?.('tree', stumpPos, record.spawn.houseIndex, causedByPlayer);
  }

  private damageHouse(
    record: HouseRecord,
    impactDir: THREE.Vector3,
    causedByPlayer: boolean
  ): void {
    if (record.destroyed || record.hitCooldown > 0) return;

    record.hp = Math.max(0, record.hp - 1);
    record.hitCooldown = 0.7;
    record.shakeTimer = 0.48;
    record.shakeIntensity = record.hp === 0 ? 0.42 : 0.24;

    const housePos = new THREE.Vector3(record.spawn.x, 2.2, record.spawn.z);

    if (record.hp === 2) {
      // Hit 1: cracks appear, chimney & porch tilt slightly, brick debris + dust
      record.chimneyMesh.rotation.z = 0.24;
      record.porchGroup.rotation.z = -0.07;
      record.porchGroup.position.y = -0.08;
      record.crackMeshes[0].visible = true;
      record.crackMeshes[2].visible = true;

      this.spawnHouseDebris(record, impactDir, 4, 12);
      this.callbacks.onCrashImpact?.('house', 0.78);
      this.callbacks.onHouseDamaged?.(record.houseIndex, housePos, false, causedByPlayer);
    } else if (record.hp === 1) {
      // Hit 2: heavy damage, roof & walls crack open to reveal the living room interior!
      record.chimneyMesh.rotation.z = 0.52;
      record.chimneyMesh.rotation.x = 0.18;
      record.porchGroup.rotation.z = -0.18;
      record.porchGroup.position.y = -0.22;
      record.roofGroup.position.x = 1.85;
      record.roofGroup.position.z = 1.25;
      record.roofGroup.rotation.z = 0.22;
      record.roofGroup.rotation.x = 0.08;
      record.wallsGroup.scale.set(0.96, 0.7, 0.58);
      record.wallsGroup.position.z = record.depth * 0.22;
      record.wallsGroup.rotation.z = -0.04;
      for (const c of record.crackMeshes) c.visible = true;

      this.revealHouseInterior(record);
      this.spawnHouseDebris(record, impactDir, 6, 15);
      this.callbacks.onCrashImpact?.('house', 0.9);
      this.callbacks.onHouseDamaged?.(record.houseIndex, housePos, false, causedByPlayer);
    } else {
      // Hit 3: CARTOON STRUCTURAL COLLAPSE!
      this.collapseHouse(record, impactDir, false, causedByPlayer);
    }
  }

  private damageTower(
    record: TowerRecord,
    impactSpeed: number,
    impactDir: THREE.Vector3,
    otherBody: CANNON.Body | null,
    causedByPlayer: boolean
  ): void {
    if (record.destroyed || record.hitCooldown > 0) return;

    const dmg = impactSpeed > 13.5 ? 2 : 1;
    record.hp = Math.max(0, record.hp - dmg);
    record.hitCooldown = 0.45;
    record.shakeTimer = 0.42;
    record.shakeIntensity = 0.28;

    if (record.hp > 0) {
      // Hit 1: tower lurches dramatically, sheds timber beams & roof splinters!
      record.root.rotation.z = 0.14;
      record.root.rotation.x = -0.07;
      this.spawnTowerDebris(record, impactDir, impactSpeed, 4, 9);
      this.callbacks.onCrashImpact?.(
        record.towerStyle === 'radar_tower' ? 'metal' : 'wood',
        THREE.MathUtils.clamp(impactSpeed / 12, 0.55, 0.95)
      );
    } else {
      // Hit 2 (or turbo/mech slam): full timber & panel collapse!
      this.collapseTower(record, impactDir, otherBody, impactSpeed, false, causedByPlayer);
    }
  }

  private collapseTower(
    record: TowerRecord,
    impactDir: THREE.Vector3,
    otherBody: CANNON.Body | null,
    impactSpeed: number,
    uprootedByArm: boolean,
    causedByPlayer: boolean
  ): void {
    if (record.destroyed) return;
    record.destroyed = true;
    record.hp = 0;
    record.grabbableEntity.isInHopper = true;
    this.destroyedCount++;

    this.world.removeBody(record.body);
    record.root.visible = false;

    if (otherBody) {
      this.applyBreakFollowThrough(otherBody, impactDir, impactSpeed, 0.65);
    }

    // Burst flying timber beams, roof panels, and buoy/planter debris chunks!
    this.spawnTowerDebris(
      record,
      impactDir,
      impactSpeed,
      uprootedByArm ? 6 : 10,
      uprootedByArm ? 12 : 18
    );

    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    const pos = new THREE.Vector3(
      record.spawn.x,
      groundY +
        (record.towerStyle === 'radar_tower'
          ? 3.2
          : record.towerStyle === 'lifeguard' || record.towerStyle === 'ski_hut'
            ? 2.4
            : 1.6),
      record.spawn.z
    );
    this.callbacks.onCrashImpact?.('house', 0.9);
    this.callbacks.onDestroyed?.('house', pos, undefined, causedByPlayer);
  }

  private explodeFuelPump(
    record: FuelPumpRecord,
    impactSpeed: number,
    impactDir: THREE.Vector3,
    otherBody: CANNON.Body | null,
    causedByPlayer: boolean,
    customPos?: THREE.Vector3
  ): void {
    if (record.destroyed) return;
    record.destroyed = true;
    record.chainTimer = -1;
    record.grabbableEntity.isInHopper = true;
    this.destroyedCount++;

    if (!record.uprooted) {
      this.world.removeBody(record.body);
      record.root.visible = false;
      record.stumpMesh.visible = true;
    } else {
      record.chunkMesh.visible = false;
      this.world.removeBody(record.proxyBody);
      record.chunkThrown = false;
    }

    if (otherBody) {
      this.applyBreakFollowThrough(otherBody, impactDir, impactSpeed, 0.72);
    }

    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    const boomPos =
      customPos ?? new THREE.Vector3(record.spawn.x, groundY + 1.15, record.spawn.z);

    // Expanding fiery fireball flash sphere
    record.blastMesh.position.copy(boomPos);
    record.blastMesh.scale.setScalar(0.65);
    record.blastMat.opacity = 0.94;
    record.blastMat.color.setHex(0xffe066);
    record.blastMesh.visible = true;
    record.blastAge = 0;

    // 1. Blazing fiery orange/yellow/white explosion core particles
    this.spawnParticles(boomPos, 10, 0xfff3b0, 9.2, 7.8, 1.45, 0.72, -6.5, 0xffaa00);
    this.spawnParticles(boomPos, 12, 0xff6b1a, 10.5, 8.6, 1.75, 0.95, -5.5, 0xff3d00);

    // 2. Billowing dark smoke & crisp white fire-suppression foam clouds
    this.spawnParticles(
      new THREE.Vector3(boomPos.x, boomPos.y + 0.5, boomPos.z),
      9,
      0x2b2f36,
      5.8,
      6.4,
      2.15,
      1.65,
      -1.8
    );
    this.spawnParticles(
      new THREE.Vector3(boomPos.x, boomPos.y + 0.2, boomPos.z),
      9,
      0xf8fafc,
      6.6,
      5.2,
      1.55,
      1.4,
      -3.2
    );

    // 3. Flying metallic bowser panels, charred scraps & nozzle debris chunks
    const metalPalette = [record.accentColor, 0x1e242c, 0xf8fafc, 0xff6b1a, 0x94a3b8];
    const launchBoost = Math.min(13, Math.max(5.5, impactSpeed * 0.7));
    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2 + Math.random() * 0.5;
      const outSpd = 4.5 + Math.random() * 6.5;
      const cPos = new THREE.Vector3(
        boomPos.x + Math.cos(angle) * 0.55,
        boomPos.y + (Math.random() - 0.2) * 0.8,
        boomPos.z + Math.sin(angle) * 0.55
      );
      const cVel = new THREE.Vector3(
        Math.cos(angle) * outSpd + impactDir.x * (launchBoost * 0.45),
        5.5 + Math.random() * 6.5,
        Math.sin(angle) * outSpd + impactDir.z * (launchBoost * 0.45)
      );
      this.spawnDebrisChunk(
        cPos,
        cVel,
        metalPalette[i % metalPalette.length],
        0.95 + Math.random() * 0.4,
        0.7 + Math.random() * 0.4,
        0.8 + Math.random() * 0.35,
        14,
        'metal'
      );
    }

    // 4. Trigger dramatic staggered chain-reaction detonation on neighboring Servo fuel pumps!
    for (let i = 0; i < this.fuelPumps.length; i++) {
      const other = this.fuelPumps[i];
      if (other === record || other.destroyed || other.uprooted || other.chainTimer >= 0) continue;
      const dist = Math.hypot(other.spawn.x - boomPos.x, other.spawn.z - boomPos.z);
      if (dist <= 4.8) {
        other.chainTimer = 0.16 + Math.random() * 0.08;
        other.chainCausedByPlayer = causedByPlayer;
      }
    }

    this.callbacks.onCrashImpact?.('house', 1.0);
    this.callbacks.onExplosion?.(boomPos, causedByPlayer);
    this.callbacks.onStructureDestroyed?.('fuel_pump', boomPos, causedByPlayer);
    this.callbacks.onDestroyed?.('fuel_pump', boomPos, undefined, causedByPlayer);
  }

  private spawnTowerDebris(
    record: TowerRecord,
    impactDir: THREE.Vector3,
    impactSpeed: number,
    chunkCount: number,
    particleCount: number
  ): void {
    const isLifeguard = record.towerStyle === 'lifeguard';
    const isSkiHut = record.towerStyle === 'ski_hut';
    const isRadarTower = record.towerStyle === 'radar_tower';
    const groundY = this.getTerrainHeightAt(record.spawn.x, record.spawn.z);
    const palette = isRadarTower
      ? [0x475058, 0x282e34, 0xdce2e6, 0xeab308, 0x5d664f, 0x888d8f]
      : isSkiHut
        ? [0x6b4423, 0x452b1a, record.accentColor, 0xf8fafc, 0x2563eb, 0x64748b]
        : isLifeguard
          ? [0xc89563, 0x9e6f45, 0xef4444, 0xf8fafc, 0x38bdf8, 0xef4444] // timber stilts, red/white roof & buoy!
          : [0xfaf8f2, 0xc89563, record.accentColor, 0xe6d5b8, 0x38b000]; // white posts, cedar slats, canopy, planters

    const maxY = isRadarTower ? 6.2 : isLifeguard || isSkiHut ? 4.8 : 3.2;
    const speedBoost = Math.min(11, Math.max(4.0, impactSpeed * 0.65));

    for (let i = 0; i < chunkCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const rad = 0.6 + Math.random() * 1.8;
      const pos = new THREE.Vector3(
        record.spawn.x + Math.cos(angle) * rad,
        groundY + 0.6 + Math.random() * maxY,
        record.spawn.z + Math.sin(angle) * rad
      );
      const outSpd = 3.2 + Math.random() * 5.2;
      const vel = new THREE.Vector3(
        Math.cos(angle) * outSpd + impactDir.x * (speedBoost * 0.55),
        3.5 + Math.random() * 5.2,
        Math.sin(angle) * outSpd + impactDir.z * (speedBoost * 0.55)
      );
      const isBeam = i % 2 === 0;
      this.spawnDebrisChunk(
        pos,
        vel,
        palette[i % palette.length],
        isBeam ? 1.4 : 1.0,
        isBeam ? 0.65 : 0.9,
        isBeam ? 0.7 : 1.1,
        14,
        isRadarTower ? 'metal' : undefined
      );
    }

    const dustOrigin = new THREE.Vector3(
      record.spawn.x,
      groundY + (isRadarTower ? 3.2 : isLifeguard || isSkiHut ? 2.6 : 1.6),
      record.spawn.z
    );
    this.spawnParticles(
      dustOrigin,
      particleCount,
      isRadarTower ? 0xd4a373 : isSkiHut ? 0xeef6ff : isLifeguard ? 0xf3e4c8 : 0xe9dfd0,
      6.4,
      4.4,
      1.6,
      1.5,
      -5.5
    );
  }

  public applyBlackHolePull(
    holes: Array<{ pos: THREE.Vector3; pullRadius: number; absorbRadius: number }>,
    dt: number
  ): void {
    if (holes.length === 0) return;
    const stepDt = Math.min(dt, 0.05);

    // Continuously suck active flying fence/house debris chunks into the singularity
    for (let i = 0; i < this.debrisPool.length; i++) {
      const chunk = this.debrisPool[i];
      if (!chunk.active) continue;

      for (let h = 0; h < holes.length; h++) {
        const hole = holes[h];
        const dx = hole.pos.x - chunk.body.position.x;
        const dy = hole.pos.y - chunk.body.position.y;
        const dz = hole.pos.z - chunk.body.position.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist >= hole.pullRadius) continue;

        if (dist <= hole.absorbRadius) {
          chunk.active = false;
          chunk.mesh.visible = false;
          this.world.removeBody(chunk.body);
          chunk.body.sleep();
          break;
        }

        chunk.body.wakeUp();
        const invDist = 1 / Math.max(dist, 0.01);
        const rx = dx * invDist;
        const ry = dy * invDist;
        const rz = dz * invDist;
        const horizDist = Math.hypot(dx, dz);
        const invH = horizDist > 0.01 ? 1 / horizDist : 0;
        const tx = -dz * invH;
        const tz = dx * invH;
        const prox = THREE.MathUtils.clamp(1 - dist / hole.pullRadius, 0, 1);

        const pullVel = 14.0 + prox * 32.0;
        const swirlVel = 4.5 + prox * 11.0;
        const liftVel = chunk.body.position.y < hole.pos.y ? 8.0 + prox * 12.0 : 0;

        chunk.body.velocity.x += (rx * pullVel + tx * swirlVel) * stepDt;
        chunk.body.velocity.y += (ry * pullVel + liftVel) * stepDt;
        chunk.body.velocity.z += (rz * pullVel + tz * swirlVel) * stepDt;

        if (dist < hole.absorbRadius * 1.9) {
          const shrink = THREE.MathUtils.clamp(
            0.2 + ((dist - hole.absorbRadius) / Math.max(0.1, hole.absorbRadius * 0.9)) * 0.8,
            0.18,
            1
          );
          chunk.mesh.scale.setScalar(shrink);
        }
      }
    }

    // Periodically (~4 times/sec) rip nearby intact fences, lamps, trees, and damage houses
    this.bhPullTimer -= stepDt;
    if (this.bhPullTimer > 0) return;
    this.bhPullTimer = 0.25;

    for (let h = 0; h < holes.length; h++) {
      const hole = holes[h];
      const structRadius = hole.pullRadius * 0.62;
      const structRadiusSq = structRadius * structRadius;
      const houseRadius = hole.pullRadius * 0.42;
      const houseRadiusSq = houseRadius * houseRadius;

      // Rip intact fences toward the singularity
      for (let i = 0; i < this.fences.length; i++) {
        const f = this.fences[i];
        if (f.destroyed) continue;
        const dx = hole.pos.x - f.spawn.x;
        const dz = hole.pos.z - f.spawn.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= structRadiusSq) {
          const d = Math.max(0.01, Math.sqrt(dSq));
          this.breakFence(f, 11.5, new THREE.Vector3(dx / d, 0, dz / d), true);
        }
      }

      // Snap intact streetlamps toward the singularity
      for (let i = 0; i < this.lamps.length; i++) {
        const l = this.lamps[i];
        if (l.destroyed) continue;
        const dx = hole.pos.x - l.spawn.x;
        const dz = hole.pos.z - l.spawn.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= structRadiusSq) {
          const d = Math.max(0.01, Math.sqrt(dSq));
          this.breakLamp(l, 12.0, new THREE.Vector3(dx / d, 0, dz / d), null, true);
        }
      }

      // Uproot intact trees toward the singularity
      for (let i = 0; i < this.trees.length; i++) {
        const t = this.trees[i];
        if (t.destroyed) continue;
        const dx = hole.pos.x - t.spawn.x;
        const dz = hole.pos.z - t.spawn.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= structRadiusSq) {
          const d = Math.max(0.01, Math.sqrt(dSq));
          this.breakTree(t, 12.0, new THREE.Vector3(dx / d, 0, dz / d), null, true);
        }
      }

      // Structurally tear apart intact houses within inner destructive radius
      for (let i = 0; i < this.houses.length; i++) {
        const house = this.houses[i];
        if (house.destroyed || house.hitCooldown > 0) continue;
        const dx = hole.pos.x - house.spawn.x;
        const dz = hole.pos.z - house.spawn.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= houseRadiusSq) {
          const d = Math.max(0.01, Math.sqrt(dSq));
          this.damageHouse(house, new THREE.Vector3(dx / d, 0, dz / d), true);
        }
      }

      // Pull & collapse Lifeguard Towers & Coastal Shade Pergolas within pullRadius * 0.55!
      const towerRadius = hole.pullRadius * 0.55;
      const towerRadiusSq = towerRadius * towerRadius;
      for (let i = 0; i < this.towers.length; i++) {
        const tower = this.towers[i];
        if (tower.destroyed || tower.hitCooldown > 0) continue;
        const dx = hole.pos.x - tower.spawn.x;
        const dz = hole.pos.z - tower.spawn.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= towerRadiusSq) {
          const d = Math.max(0.01, Math.sqrt(dSq));
          this.damageTower(tower, 11.0, new THREE.Vector3(dx / d, 0, dz / d), null, true);
        }
      }

      // Detonate intact Servo Fuel Pumps sucked into the singularity!
      for (let i = 0; i < this.fuelPumps.length; i++) {
        const pump = this.fuelPumps[i];
        if (pump.destroyed || pump.uprooted) continue;
        const dx = hole.pos.x - pump.spawn.x;
        const dz = hole.pos.z - pump.spawn.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= structRadiusSq) {
          const d = Math.max(0.01, Math.sqrt(dSq));
          this.explodeFuelPump(pump, 13.0, new THREE.Vector3(dx / d, 0, dz / d), null, true);
        }
      }
    }
  }

  private applyBreakFollowThrough(
    otherBody: CANNON.Body,
    impactDir: THREE.Vector3,
    impactSpeed: number,
    retainFraction: number
  ): void {
    const isVehicle =
      (otherBody.collisionFilterGroup & (COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE)) !== 0;
    if (!isVehicle) return;
    const currentSpd = Math.hypot(otherBody.velocity.x, otherBody.velocity.z);
    const targetSpd = impactSpeed * retainFraction;
    if (currentSpd < targetSpd) {
      otherBody.velocity.x = impactDir.x * targetSpd;
      otherBody.velocity.z = impactDir.z * targetSpd;
    }
  }

  private spawnHouseDebris(
    house: HouseRecord,
    impactDir: THREE.Vector3,
    chunkCount: number,
    dustCount: number
  ): void {
    const groundY = this.getTerrainHeightAt(house.spawn.x, house.spawn.z);
    const palette = this.isArea51
      ? [house.wallColor, house.roofColor, 0x475058, 0xb69f78, 0xeab308]
      : this.isAlpine
        ? [house.wallColor, house.roofColor, 0xf8fafc, 0x64748b, 0x452b1a]
        : [house.wallColor, house.roofColor, 0x9e5b40, 0xd9d9d9, 0xf8f9fa];
    for (let i = 0; i < chunkCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const rad = 1.5 + Math.random() * (Math.max(house.width, house.depth) * 0.45);
      const pos = new THREE.Vector3(
        house.spawn.x + Math.cos(angle) * rad,
        groundY + 1.2 + Math.random() * (house.height * 0.8),
        house.spawn.z + Math.sin(angle) * rad
      );
      const outSpd = 3.5 + Math.random() * 6.5;
      const vel = new THREE.Vector3(
        Math.cos(angle) * outSpd + impactDir.x * 2.4,
        3.8 + Math.random() * 5.2,
        Math.sin(angle) * outSpd + impactDir.z * 2.4
      );
      this.spawnDebrisChunk(
        pos,
        vel,
        palette[i % palette.length],
        1.0 + Math.random() * 0.5,
        0.9 + Math.random() * 0.5,
        1.0 + Math.random() * 0.5,
        15
      );
    }

    // Billowing dust / snow cloud + splinters
    const dustOrigin = new THREE.Vector3(house.spawn.x, groundY + 2.2, house.spawn.z);
    this.spawnParticles(
      dustOrigin,
      dustCount,
      this.isArea51 ? 0xd4a373 : this.isAlpine ? 0xeef6ff : 0xe8dfd1,
      7.2,
      4.2,
      2.4,
      1.9,
      -2.5
    );
  }

  public update(dt: number, focusPos?: THREE.Vector3, cullDist = 140): void {
    const clampedDt = Math.min(dt, 0.05);

    // 1. Safely process queued collision breaks outside cannon-es world.step()
    if (this.pendingImpacts.length > 0) {
      const queue = this.pendingImpacts.splice(0, this.pendingImpacts.length);
      for (let i = 0; i < queue.length; i++) {
        this.processImpact(queue[i]);
      }
    }

    // 1b. Distance-cull far-away intact small destructibles (fences & lamps)
    if (focusPos) {
      const cullDistSq = cullDist * cullDist;
      const fx = focusPos.x;
      const fz = focusPos.z;
      for (let i = 0; i < this.fences.length; i++) {
        const f = this.fences[i];
        if (f.destroyed) continue;
        const dx = f.spawn.x - fx;
        const dz = f.spawn.z - fz;
        f.mesh.visible = dx * dx + dz * dz <= cullDistSq;
      }
      for (let i = 0; i < this.lamps.length; i++) {
        const l = this.lamps[i];
        if (l.destroyed) continue;
        const dx = l.spawn.x - fx;
        const dz = l.spawn.z - fz;
        l.root.visible = dx * dx + dz * dz <= cullDistSq;
      }
    }

    // 2. Sync dynamic snapped streetlamps
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i];
      if (!lamp.dynamicBody) continue;
      if (lamp.grabbableEntity?.isGrabbed || lamp.grabbableEntity?.isInHopper) continue;
      lamp.poleGroup.position.set(
        lamp.dynamicBody.position.x,
        lamp.dynamicBody.position.y,
        lamp.dynamicBody.position.z
      );
      lamp.poleGroup.quaternion.set(
        lamp.dynamicBody.quaternion.x,
        lamp.dynamicBody.quaternion.y,
        lamp.dynamicBody.quaternion.z,
        lamp.dynamicBody.quaternion.w
      );
    }

    // 3. Sync dynamic fallen trees
    for (let i = 0; i < this.trees.length; i++) {
      const tree = this.trees[i];
      if (!tree.dynamicBody) continue;
      if (tree.activeEntity?.isGrabbed || tree.activeEntity?.isInHopper) continue;
      tree.fallenAge += clampedDt;
      tree.upperGroup.position.set(
        tree.dynamicBody.position.x,
        tree.dynamicBody.position.y,
        tree.dynamicBody.position.z
      );
      tree.upperGroup.quaternion.set(
        tree.dynamicBody.quaternion.x,
        tree.dynamicBody.quaternion.y,
        tree.dynamicBody.quaternion.z,
        tree.dynamicBody.quaternion.w
      );
    }

    // 4. Update houses (cooldown, shudder shake, cartoon structural collapse animation)
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.hitCooldown > 0) {
        h.hitCooldown = Math.max(0, h.hitCooldown - clampedDt);
      }

      if (h.shakeTimer > 0) {
        h.shakeTimer = Math.max(0, h.shakeTimer - clampedDt);
        const decay = h.shakeTimer / 0.48;
        const amp = h.shakeIntensity * decay;
        h.root.position.set(
          h.basePos.x + (Math.random() - 0.5) * 2 * amp,
          h.basePos.y,
          h.basePos.z + (Math.random() - 0.5) * 2 * amp
        );
        if (h.shakeTimer === 0) {
          h.root.position.copy(h.basePos);
        }
      }

      if (h.collapsing && h.collapseProgress < 1) {
        h.collapseProgress = Math.min(1, h.collapseProgress + clampedDt * 1.25);
        // Smooth ease-in-out bounce squash
        const t = h.collapseProgress;
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

        // Walls squash low & slide back/aside so the revealed living room & furniture stay clearly visible!
        h.wallsGroup.scale.set(
          0.96 + ease * 0.08,
          Math.max(0.05, 0.7 - ease * 0.64),
          Math.max(0.22, 0.58 - ease * 0.34)
        );
        h.wallsGroup.position.z = h.depth * (0.22 + ease * 0.28);
        h.wallsGroup.position.x = -ease * (h.width * 0.16);
        h.wallsGroup.rotation.z = -0.04 - ease * 0.12;

        // Roof slides off to the side/back onto the lawn so the interior is wide open!
        h.roofGroup.position.y = h.height * (1 - ease * 0.86);
        h.roofGroup.position.x = 1.85 + ease * (h.width * 0.42);
        h.roofGroup.position.z = 1.25 + ease * 1.35;
        h.roofGroup.rotation.z = 0.22 + ease * 0.38;
        h.roofGroup.rotation.x = 0.08 + ease * 0.14;

        // Chimney & porch topple clear of the exposed living room
        h.chimneyMesh.position.y = (h.height + 1.5) * (1 - ease * 0.82);
        h.chimneyMesh.position.x = h.width * 0.28 + ease * 2.4;
        h.chimneyMesh.rotation.z = 0.52 + ease * 0.95;
        h.porchGroup.position.y = -0.22 - ease * 0.45;
        h.porchGroup.position.z = -ease * 1.1;
        h.porchGroup.rotation.z = -0.18 - ease * 0.35;
        h.porchGroup.rotation.x = -ease * 0.28;
      }

      if (h.chunkThrown) {
        h.chunkMesh.position.set(
          h.proxyBody.position.x,
          h.proxyBody.position.y,
          h.proxyBody.position.z
        );
        h.chunkMesh.quaternion.set(
          h.proxyBody.quaternion.x,
          h.proxyBody.quaternion.y,
          h.proxyBody.quaternion.z,
          h.proxyBody.quaternion.w
        );
        if (h.chunkPendingCrashFx && !h.chunkCrashFxDone) {
          h.chunkPendingCrashFx = false;
          h.chunkCrashFxDone = true;
          const impactPos = new THREE.Vector3(
            h.proxyBody.position.x,
            Math.max(0.6, h.proxyBody.position.y),
            h.proxyBody.position.z
          );
          this.spawnParticles(impactPos, 16, 0xe8dfd1, 7.0, 4.4, 2.2, 1.7, -3.0);
          this.callbacks.onCrashImpact?.('house', 0.88);
        }
      }
    }

    // 4b. Update Lifeguard Towers & Coastal Shade Pergolas (cooldown, shudder shake, flung chunk sync)
    for (let i = 0; i < this.towers.length; i++) {
      const tw = this.towers[i];
      if (tw.hitCooldown > 0) {
        tw.hitCooldown = Math.max(0, tw.hitCooldown - clampedDt);
      }

      if (tw.shakeTimer > 0 && !tw.destroyed) {
        tw.shakeTimer = Math.max(0, tw.shakeTimer - clampedDt);
        const decay = tw.shakeTimer / 0.42;
        const amp = tw.shakeIntensity * decay;
        tw.root.position.set(
          tw.basePos.x + (Math.random() - 0.5) * 2 * amp,
          tw.basePos.y,
          tw.basePos.z + (Math.random() - 0.5) * 2 * amp
        );
        if (tw.shakeTimer === 0) {
          tw.root.position.copy(tw.basePos);
        }
      }

      if (tw.chunkThrown) {
        tw.chunkMesh.position.set(
          tw.proxyBody.position.x,
          tw.proxyBody.position.y,
          tw.proxyBody.position.z
        );
        tw.chunkMesh.quaternion.set(
          tw.proxyBody.quaternion.x,
          tw.proxyBody.quaternion.y,
          tw.proxyBody.quaternion.z,
          tw.proxyBody.quaternion.w
        );
        if (tw.chunkPendingCrashFx && !tw.chunkCrashFxDone) {
          tw.chunkPendingCrashFx = false;
          tw.chunkCrashFxDone = true;
          const impactPos = new THREE.Vector3(
            tw.proxyBody.position.x,
            Math.max(0.6, tw.proxyBody.position.y),
            tw.proxyBody.position.z
          );
          this.spawnParticles(impactPos, 14, 0xf3e4c8, 6.8, 4.4, 1.8, 1.5, -4.5);
          this.callbacks.onCrashImpact?.('house', 0.85);
        }
      }
    }

    // 4c. Update Fuel Pumps (chain-reaction timers, thrown bomb sync, expanding fireball flash)
    for (let i = 0; i < this.fuelPumps.length; i++) {
      const pump = this.fuelPumps[i];
      if (!pump.destroyed && pump.chainTimer >= 0) {
        pump.chainTimer -= clampedDt;
        if (pump.chainTimer <= 0) {
          this.explodeFuelPump(
            pump,
            11.0,
            new THREE.Vector3(0, 1, 0),
            null,
            pump.chainCausedByPlayer
          );
        }
      }

      if (pump.chunkThrown && !pump.destroyed) {
        pump.chunkMesh.position.set(
          pump.proxyBody.position.x,
          pump.proxyBody.position.y,
          pump.proxyBody.position.z
        );
        pump.chunkMesh.quaternion.set(
          pump.proxyBody.quaternion.x,
          pump.proxyBody.quaternion.y,
          pump.proxyBody.quaternion.z,
          pump.proxyBody.quaternion.w
        );
        if (pump.chunkPendingExplode) {
          pump.chunkPendingExplode = false;
          const impactPos = new THREE.Vector3(
            pump.proxyBody.position.x,
            Math.max(0.6, pump.proxyBody.position.y),
            pump.proxyBody.position.z
          );
          this.explodeFuelPump(pump, 12.0, new THREE.Vector3(0, 1, 0), null, true, impactPos);
        }
      }

      if (pump.blastAge >= 0) {
        pump.blastAge += clampedDt;
        const duration = 0.42;
        if (pump.blastAge >= duration) {
          pump.blastAge = -1;
          pump.blastMesh.visible = false;
        } else {
          const t = pump.blastAge / duration;
          const radius = 0.65 + (1 - (1 - t) * (1 - t)) * 3.45;
          pump.blastMesh.scale.setScalar(radius);
          pump.blastMat.opacity = Math.max(0, (1 - t) * 0.92);
          if (t > 0.35) {
            pump.blastMat.color.setHex(0xff5500);
          }
        }
      }
    }

    // 5. Sync & recycle pooled physics debris chunks
    for (let i = 0; i < this.debrisPool.length; i++) {
      const chunk = this.debrisPool[i];
      if (!chunk.active) continue;

      chunk.age += clampedDt;
      if (chunk.age >= chunk.maxAge) {
        chunk.active = false;
        chunk.mesh.visible = false;
        this.world.removeBody(chunk.body);
        chunk.body.sleep();
        continue;
      }

      chunk.mesh.position.set(
        chunk.body.position.x,
        chunk.body.position.y,
        chunk.body.position.z
      );
      chunk.mesh.quaternion.set(
        chunk.body.quaternion.x,
        chunk.body.quaternion.y,
        chunk.body.quaternion.z,
        chunk.body.quaternion.w
      );

      const timeLeft = chunk.maxAge - chunk.age;
      if (timeLeft < 1.2) {
        const s = Math.max(0.02, timeLeft / 1.2);
        chunk.mesh.scale.setScalar(s);
      }
    }

    // 6. Update lightweight visual particles (leaves, sparks, splinters, dust)
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;

      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      p.vel.y += p.gravity * clampedDt;
      this.tmpVec.copy(p.vel).multiplyScalar(clampedDt);
      p.pos.add(this.tmpVec);

      const floorY = this.getTerrainHeightAt(p.pos.x, p.pos.z) + 0.08;
      if (p.pos.y < floorY) {
        p.pos.y = floorY;
        p.vel.y = -p.vel.y * 0.3;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }

      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += p.rotVel.x * clampedDt;
      p.mesh.rotation.y += p.rotVel.y * clampedDt;
      p.mesh.rotation.z += p.rotVel.z * clampedDt;

      const lifeRatio = 1 - p.age / p.maxAge;
      const scale = p.baseScale * Math.max(0.02, Math.min(1, lifeRatio * 1.6));
      p.mesh.scale.setScalar(scale);
    }
  }

  public setNightLightFactor(factor: number): void {
    const clamped = THREE.MathUtils.clamp(factor, 0, 1);
    if (
      Math.abs(clamped - this.lastNightLightFactor) < 0.01 &&
      !(clamped === 0 && this.lastNightLightFactor !== 0) &&
      !(clamped === 1 && this.lastNightLightFactor !== 1)
    ) {
      return;
    }
    this.lastNightLightFactor = clamped;

    // 1. Cozy glowing intact house windows (warm amber emissive + subtle warm base tint)
    this.houseWindowMat.emissiveIntensity = clamped * 1.45;
    this.houseWindowMat.color
      .copy(this.houseWindowDayColor)
      .lerp(this.houseWindowNightColor, clamped * 0.55);

    // 2. Blooming streetlamp bulbs + volumetric light cones
    this.lampBulbMat.emissiveIntensity = 0.4 + clamped * 2.2;
    this.lampConeMat.opacity = Math.max(0, (clamped - 0.1) * 0.22);

    const showCones = clamped > 0.12;
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i];
      lamp.coneMesh.visible = showCones && !lamp.destroyed;
    }
  }

  public getDestroyedCount(): number {
    return this.destroyedCount;
  }

  public getGrabbableDebris(): GrabbableEntity[] {
    return this.grabbableDebris;
  }

  public getGrabbableTrees(): GrabbableEntity[] {
    const list: GrabbableEntity[] = [];
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      if (!t.destroyed && !t.uprooted && !t.standingEntity.isInHopper) {
        list.push(t.standingEntity);
      }
    }
    return list;
  }

  public getGrabbableHouses(): GrabbableEntity[] {
    const list: GrabbableEntity[] = [];
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (!h.destroyed && !h.uprooted && !h.grabbableEntity.isInHopper) {
        list.push(h.grabbableEntity);
      }
    }
    for (let i = 0; i < this.towers.length; i++) {
      const tw = this.towers[i];
      if (!tw.destroyed && !tw.uprooted && !tw.grabbableEntity.isInHopper) {
        list.push(tw.grabbableEntity);
      }
    }
    for (let i = 0; i < this.fuelPumps.length; i++) {
      const pump = this.fuelPumps[i];
      if (!pump.destroyed && !pump.uprooted && !pump.grabbableEntity.isInHopper) {
        list.push(pump.grabbableEntity);
      }
    }
    return list;
  }

  public applyPlayerPunch(
    hitPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    damage: number
  ): {
    hitFuelPump: boolean;
    explodedFuelPump: boolean;
    pumpHitsLeft: number;
    smashedFence: boolean;
    hitPos: THREE.Vector3 | null;
  } {
    const horizLen = Math.hypot(forwardDir.x, forwardDir.z);
    const impactDir =
      horizLen > 0.001
        ? new THREE.Vector3(forwardDir.x / horizLen, 0, forwardDir.z / horizLen)
        : new THREE.Vector3(0, 0, -1);

    // 1. Check intact Servo fuel pumps within 2.1m (3 punches to detonate!)
    let bestPump: FuelPumpRecord | null = null;
    let bestPumpDist = 2.1;
    let bestPumpPos: THREE.Vector3 | null = null;

    for (let i = 0; i < this.fuelPumps.length; i++) {
      const pump = this.fuelPumps[i];
      if (pump.destroyed || pump.uprooted) continue;
      const groundY = this.getTerrainHeightAt(pump.spawn.x, pump.spawn.z);
      const py = groundY + 1.05;
      const dist = Math.hypot(hitPos.x - pump.spawn.x, hitPos.y - py, hitPos.z - pump.spawn.z);
      if (dist <= bestPumpDist) {
        bestPumpDist = dist;
        bestPump = pump;
        bestPumpPos = new THREE.Vector3(pump.spawn.x, py, pump.spawn.z);
      }
    }

    if (bestPump && bestPumpPos) {
      bestPump.hp = Math.max(0, bestPump.hp - 1);
      if (bestPump.hp > 0) {
        // Hits 1 & 2: orange fuel sparks + metallic clank warning!
        this.spawnParticles(bestPumpPos, 10, 0xff8c00, 5.8, 4.4, 0.55, 0.65, -14, 0xff5500);
        this.spawnParticles(bestPumpPos, 5, 0xffea70, 6.4, 4.8, 0.45, 0.5, -15, 0xffaa00);
        this.callbacks.onCrashImpact?.('metal', THREE.MathUtils.clamp(0.55 + damage / 200, 0.55, 0.9));
        return {
          hitFuelPump: true,
          explodedFuelPump: false,
          pumpHitsLeft: bestPump.hp,
          smashedFence: false,
          hitPos: bestPumpPos,
        };
      }

      // Hit 3: kaboom! Triggers onExplosion, onDestroyed('fuel_pump'), & chain reactions
      this.explodeFuelPump(bestPump, 10.5, impactDir, null, true, bestPumpPos);
      return {
        hitFuelPump: true,
        explodedFuelPump: true,
        pumpHitsLeft: 0,
        smashedFence: false,
        hitPos: bestPumpPos,
      };
    }

    // 2. Check intact picket fences within 2.0m (distance to full fence segment, not just center!)
    let bestFence: FenceRecord | null = null;
    let bestFenceDist = 2.0;
    let bestFencePos: THREE.Vector3 | null = null;

    for (let i = 0; i < this.fences.length; i++) {
      const fence = this.fences[i];
      if (fence.destroyed) continue;
      const groundY = this.getTerrainHeightAt(fence.spawn.x, fence.spawn.z);
      const dx = hitPos.x - fence.spawn.x;
      const dz = hitPos.z - fence.spawn.z;
      const cosY = Math.cos(fence.spawn.yaw);
      const sinY = Math.sin(fence.spawn.yaw);
      const localX = dx * cosY - dz * sinY;
      const localZ = dx * sinY + dz * cosY;
      const halfLen = (fence.spawn.width ?? 6.8) * 0.5;
      const clampedX = THREE.MathUtils.clamp(localX, -halfLen, halfLen);
      const dy = hitPos.y - (groundY + 0.55);
      const dist = Math.hypot(localX - clampedX, dy, localZ);
      if (dist <= bestFenceDist) {
        bestFenceDist = dist;
        bestFence = fence;
        bestFencePos = new THREE.Vector3(
          fence.spawn.x + clampedX * cosY,
          groundY + 0.55,
          fence.spawn.z - clampedX * sinY
        );
      }
    }

    if (bestFence && bestFencePos) {
      const punchImpactSpd = 7.2 + Math.min(4.0, Math.max(0, damage) * 0.04);
      this.breakFence(bestFence, punchImpactSpd, impactDir, true);
      return {
        hitFuelPump: false,
        explodedFuelPump: false,
        pumpHitsLeft: 0,
        smashedFence: true,
        hitPos: bestFencePos,
      };
    }

    return {
      hitFuelPump: false,
      explodedFuelPump: false,
      pumpHitsLeft: 0,
      smashedFence: false,
      hitPos: null,
    };
  }

  public isHouseIntact(houseIndex: number): boolean {
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.houseIndex === houseIndex) {
        return !h.destroyed && !h.uprooted && !h.collapsing;
      }
    }
    return true;
  }
}
