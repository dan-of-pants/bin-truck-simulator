import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeStaticChildren } from '../utils/optimize';
import {
  COLLISION_GROUPS,
  DestructibleSpawn,
  GrabbableEntity,
  SuburbLayout,
} from '../types';

export interface DestructiblesCallbacks {
  onDestroyed?: (
    kind: 'tree' | 'lamp' | 'fence' | 'house',
    pos: THREE.Vector3,
    houseIndex?: number,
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

type DestructibleRecord = FenceRecord | LampRecord | TreeRecord | HouseRecord;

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
  panes: Array<{ x: number; y: number; z: number; rotY: number }>
): THREE.BufferGeometry {
  const baseGeo = new THREE.BoxGeometry(1.35, 1.05, 0.19);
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
    rotQuat.setFromAxisAngle(yAxis, def.rotY);

    for (let v = 0; v < vertsPerPane; v++) {
      posTmp.fromBufferAttribute(srcPos, v).applyQuaternion(rotQuat);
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

  private readonly fences: FenceRecord[] = [];
  private readonly lamps: LampRecord[] = [];
  private readonly trees: TreeRecord[] = [];
  private readonly houses: HouseRecord[] = [];

  private readonly pendingImpacts: PendingImpact[] = [];
  private readonly grabbableDebris: GrabbableEntity[] = [];
  private readonly activeFallenTrees: TreeRecord[] = [];

  private readonly debrisPool: DebrisChunk[] = [];
  private nextDebrisIndex = 0;

  private readonly particlePool: VisualParticle[] = [];
  private nextParticleIndex = 0;

  private destroyedCount = 0;
  private nextLampEntityId = 0;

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
    maxAge = 13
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
    chunk.mesh.scale.set(scaleX, scaleY, scaleZ);
    chunk.mesh.visible = true;

    chunk.body.collisionResponse = true;
    chunk.body.wakeUp();
    chunk.body.position.set(pos.x, Math.max(0.3, pos.y), pos.z);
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

      p.pos.set(
        origin.x + (Math.random() - 0.5) * 1.1,
        Math.max(0.2, origin.y + (Math.random() - 0.3) * 0.9),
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
    const g = new THREE.Group();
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

    mergeStaticChildren(g, { castShadow: false, receiveShadow: true });
    g.position.set(spawn.x, 0.02, spawn.z);
    g.rotation.y = spawn.yaw;
    this.scene.add(g);

    // Sensor static collider (collisionResponse: false) so truck blasts right through smoothly!
    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(length / 2, 0.55, 0.22)),
      position: new CANNON.Vec3(spawn.x, 0.55, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: COLLISION_GROUPS.TRUCK | COLLISION_GROUPS.VEHICLE | COLLISION_GROUPS.PROP,
      collisionResponse: false,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
    this.world.addBody(body);

    const record: FenceRecord = {
      kind: 'fence',
      spawn,
      mesh: g,
      body,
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
    const root = new THREE.Group();
    root.position.set(spawn.x, 0.02, spawn.z);
    root.rotation.y = spawn.yaw;

    const poleMat = flatMat(0x455a64, 0.6, 0.35);

    // Base stump remains anchored at the kerb after snapping
    const stumpMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 0.58, 6), poleMat);
    stumpMesh.position.y = 0.29;
    stumpMesh.castShadow = false;
    stumpMesh.receiveShadow = true;
    root.add(stumpMesh);

    // Upper pole group (centered vertically around its own origin for dynamic physics swap!)
    // Center of upper pole sits at y = 3.15 relative to ground (spanning y = 0.55..5.75)
    const poleGroup = new THREE.Group();
    poleGroup.position.set(0, 3.15, 0);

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

    const bulbMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), this.lampBulbMat);
    bulbMesh.position.set(0.98, 2.26, 0);
    poleGroup.add(bulbMesh);

    // Volumetric light cone hanging beneath lantern head (hidden in daylight for zero overdraw)
    const coneMesh = new THREE.Mesh(this.lampConeGeo, this.lampConeMat);
    coneMesh.position.set(0.98, 2.26 - 2.6, 0);
    coneMesh.castShadow = false;
    coneMesh.receiveShadow = false;
    coneMesh.visible = false;
    poleGroup.add(coneMesh);

    mergeStaticChildren(poleGroup, {
      castShadow: false,
      receiveShadow: false,
      skip: (o) => o === bulbMesh || o === coneMesh,
    });
    root.add(poleGroup);
    this.scene.add(root);

    const staticBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(0.24, 2.6, 0.24)),
      position: new CANNON.Vec3(spawn.x, 2.6, spawn.z),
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
      destroyed: false,
    };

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

    const trunkMat = flatMat(0x7c5338, 0.92);
    const cutTopMat = flatMat(0xdcb98a, 0.9);

    // Cute little tree stump that stays behind after the tree snaps!
    const stumpMesh = new THREE.Group();
    const stumpCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.29 * scale, 0.39 * scale, 0.58 * scale, 6),
      trunkMat
    );
    stumpCyl.position.y = 0.29 * scale;
    stumpCyl.castShadow = true;
    stumpCyl.receiveShadow = true;
    stumpMesh.add(stumpCyl);

    const stumpTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26 * scale, 0.26 * scale, 0.04, 6),
      cutTopMat
    );
    stumpTop.position.y = 0.58 * scale;
    stumpMesh.add(stumpTop);

    mergeStaticChildren(stumpMesh, { castShadow: false, receiveShadow: true });
    stumpMesh.position.set(spawn.x, 0.01, spawn.z);
    stumpMesh.rotation.y = spawn.yaw;
    this.scene.add(stumpMesh);

    // Upper trunk + canopy group (origin at center of mass y = 2.6 * scale so tumbling looks natural!)
    const upperCenterY = 2.6 * scale;
    const upperGroup = new THREE.Group();
    upperGroup.position.set(spawn.x, upperCenterY, spawn.z);
    upperGroup.rotation.y = spawn.yaw;

    const trunkH = (variant === 'pine' ? 2.0 : 2.3) * scale;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2 * scale, 0.3 * scale, trunkH, 6),
      trunkMat
    );
    trunk.position.y = 0.55 * scale + trunkH / 2 - upperCenterY;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    upperGroup.add(trunk);

    let canopyColor = 0x58a547;
    if (variant === 'pine') {
      canopyColor = 0x2d7d46;
      const foliageMat = flatMat(canopyColor, 0.88);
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
      }
    } else {
      canopyColor =
        variant === 'jacaranda'
          ? 0x9b72cf
          : [0x58a547, 0x4b9440, 0x6ab547][seedIndex % 3];
      const canopyMat = flatMat(canopyColor, 0.88);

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

    mergeStaticChildren(upperGroup, { castShadow: true, receiveShadow: true });
    this.scene.add(upperGroup);

    const staticBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(0.45 * scale, 1.8, 0.45 * scale)),
      position: new CANNON.Vec3(spawn.x, 1.8, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    this.world.addBody(staticBody);

    const record: TreeRecord = {
      kind: 'tree',
      spawn,
      scale,
      canopyColor,
      stumpMesh,
      upperGroup,
      staticBody,
      dynamicBody: null,
      destroyed: false,
      fallenAge: 0,
    };

    staticBody.addEventListener('collide', (ev: CollideEventLike) => {
      if (record.destroyed) return;
      const impactSpeed = computeImpactSpeed(ev);
      if (impactSpeed > 5.0) {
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
    const hasGable = houseIndex % 2 === 0;
    const hasSolar = houseIndex % 3 === 0;

    const root = new THREE.Group();
    root.position.set(spawn.x, 0, spawn.z);
    root.rotation.y = spawn.yaw;

    const wallMat = flatMat(wallColor, 0.86);
    const roofMat = flatMat(roofColor, 0.82);
    const accentMat = flatMat(accentColor, 0.7);
    const trimMat = flatMat(0xf8f9fa, 0.8);
    const brickMat = flatMat(0x9e5b40, 0.9);

    // Walls subgroup (crunches downward on collapse)
    const wallsGroup = new THREE.Group();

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

    const frontZ = -depth / 2;

    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.38, 0.16), trimMat);
    doorFrame.position.set(-0.6, 1.45, frontZ - 0.04);
    wallsGroup.add(doorFrame);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.12, 2.18, 0.18), accentMat);
    door.position.set(-0.6, 1.4, frontZ - 0.08);
    wallsGroup.add(door);

    const garageDoor = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.4, 0.18), trimMat);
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
    const windowMesh = new THREE.Mesh(
      buildMergedWindowPanesGeometry(windowPaneDefs),
      this.houseWindowMat
    );
    windowMesh.userData.isHouseWindow = true;
    windowMesh.castShadow = false;
    windowMesh.receiveShadow = false;
    wallsGroup.add(windowMesh);

    // Damage crack panels (hidden until Hit 1 / Hit 2)
    const crackMat = flatMat(0x2a2726, 0.95);
    const crackMeshes: THREE.Mesh[] = [];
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
      receiveShadow: true,
      skip: (o) => !o.visible || Boolean(o.userData.isHouseWindow),
    });
    root.add(wallsGroup);

    // Roof subgroup (pivots at y = height so tilting/sliding looks awesome!)
    const roofGroup = new THREE.Group();
    roofGroup.position.y = height;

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
      const solarMat = flatMat(0x1d3557, 0.35, 0.45);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 1.5), solarMat);
      panel.position.set(-width * 0.18, 1.45, -depth * 0.18);
      panel.rotation.x = -0.35;
      roofGroup.add(panel);
    }

    mergeStaticChildren(roofGroup, {
      receiveShadow: true,
      skip: (o) => !o.visible,
    });
    root.add(roofGroup);

    // Chimney
    const chimneyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.4, 0.95), brickMat);
    chimneyMesh.position.set(width * 0.28, height + 1.5, depth * 0.15);
    chimneyMesh.castShadow = true;
    root.add(chimneyMesh);

    // Front Porch subgroup
    const porchGroup = new THREE.Group();
    const porchFloor = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.32, 1.6), trimMat);
    porchFloor.position.set(-0.6, 0.16, frontZ - 0.8);
    porchFloor.receiveShadow = true;
    porchGroup.add(porchFloor);

    const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, 1.8), roofMat);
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
      castShadow: true,
      receiveShadow: true,
      skip: (o) => !o.visible,
    });
    root.add(porchGroup);

    // Compact living-room interior (hidden until Hit 2 or Collapse / Doc-Ock roof rip!)
    const interiorGroup = this.buildHouseInteriorGroup(width, depth, houseIndex);
    root.add(interiorGroup);

    this.scene.add(root);

    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(width / 2, height / 2 + 0.5, depth / 2)),
      position: new CANNON.Vec3(spawn.x, height / 2, spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spawn.yaw);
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
      position: new CANNON.Vec3(spawn.x, 1.5, spawn.z),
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
      label: 'Suburban House',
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
      basePos: new THREE.Vector3(spawn.x, 0, spawn.z),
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

    const wallMat = flatMat(wallColor, 0.85, 0.05);
    const roofMat = flatMat(roofColor, 0.82, 0.06);
    const trimMat = flatMat(0xf8f9fa, 0.82, 0.05);
    const brickMat = flatMat(0x9e5b40, 0.88, 0.05);
    const beamMat = flatMat(0x8d6342, 0.9, 0.04);
    const darkWinMat = flatMat(0x36495c, 0.45, 0.15);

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

    // Full colorful roof cap (gable or pyramid)
    const roofBaseY = upperWallH * 0.32;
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
      const solarMat = flatMat(0x1d3557, 0.45, 0.3);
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

    mergeStaticChildren(chunk, { castShadow: true, receiveShadow: true });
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

    // Replace tall house collider with a low floor slab so revealed living room & occupants are accessible
    this.world.removeBody(record.body);
    const rubbleBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(record.width * 0.46, 0.1, record.depth * 0.46)),
      position: new CANNON.Vec3(record.spawn.x, 0.08, record.spawn.z),
      collisionFilterGroup: COLLISION_GROUPS.STATIC,
      collisionFilterMask: -1,
    });
    rubbleBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), record.spawn.yaw);
    this.world.addBody(rubbleBody);
    record.body = rubbleBody;

    // Burst 11 colorful wall/roof/brick physics chunks + 22 billowing dust clouds!
    this.spawnHouseDebris(record, impactDir, 11, 22);

    const housePos = new THREE.Vector3(record.spawn.x, 2.2, record.spawn.z);
    this.callbacks.onCrashImpact?.('house', 1.0);
    this.callbacks.onHouseDamaged?.(record.houseIndex, housePos, true, causedByPlayer);
    this.callbacks.onDestroyed?.('house', housePos, record.houseIndex, causedByPlayer);
  }

  // --- Impact Processing (safely outside world.step()) ---
  private processImpact(impact: PendingImpact): void {
    const { record, impactSpeed, impactDir, otherBody, otherGroup } = impact;
    const causedByPlayer = otherGroup === COLLISION_GROUPS.TRUCK;

    if (record.kind === 'fence') {
      if (record.destroyed) return;
      record.destroyed = true;
      this.destroyedCount++;

      this.world.removeBody(record.body);
      record.mesh.visible = false;

      const pos = new THREE.Vector3(record.spawn.x, 0.55, record.spawn.z);
      const tangentX = Math.cos(record.spawn.yaw);
      const tangentZ = -Math.sin(record.spawn.yaw);
      const length = record.spawn.width ?? 6.8;

      // Shatter into 4 flying white wooden plank debris chunks
      for (let i = 0; i < 4; i++) {
        const offset = ((i + 0.5) / 4 - 0.5) * length * 0.85;
        const cPos = new THREE.Vector3(
          pos.x + tangentX * offset,
          0.55 + Math.random() * 0.35,
          pos.z + tangentZ * offset
        );
        const speedBoost = Math.min(11, Math.max(4.5, impactSpeed * 0.72));
        const cVel = new THREE.Vector3(
          impactDir.x * speedBoost + (Math.random() - 0.5) * 4.2,
          3.4 + Math.random() * 3.2,
          impactDir.z * speedBoost + (Math.random() - 0.5) * 4.2
        );
        this.spawnDebrisChunk(cPos, cVel, 0xfaf8f5, 1.15, 0.6, 0.7);
      }

      // Wood splinters
      this.spawnParticles(pos, 7, 0xf3e8d2, 5.2, 4.2, 0.75, 1.1);

      const intensity = THREE.MathUtils.clamp(impactSpeed / 12, 0.35, 1.0);
      this.callbacks.onCrashImpact?.('wood', intensity);
      this.callbacks.onDestroyed?.('fence', pos, record.spawn.houseIndex, causedByPlayer);
      return;
    }

    if (record.kind === 'lamp') {
      if (record.destroyed) return;
      record.destroyed = true;
      this.destroyedCount++;

      this.world.removeBody(record.staticBody);

      // Preserve some follow-through momentum if truck just snapped the pole
      this.applyBreakFollowThrough(otherBody, impactDir, impactSpeed, 0.72);

      // Dim lantern, kill light cone & bend stump slightly
      record.bulbMesh.material = this.deadLampBulbMat;
      record.coneMesh.visible = false;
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
      this.grabbableDebris.push(lampEntity);

      // Bright electric spark burst at the snap point!
      const snapPos = new THREE.Vector3(record.spawn.x, 0.75, record.spawn.z);
      this.spawnParticles(snapPos, 12, 0xffea70, 7.5, 5.2, 0.6, 0.85, -16, 0xffaa00);

      const intensity = THREE.MathUtils.clamp(impactSpeed / 12, 0.45, 1.0);
      this.callbacks.onCrashImpact?.('metal', intensity);
      this.callbacks.onDestroyed?.('lamp', snapPos, undefined, causedByPlayer);
      return;
    }

    if (record.kind === 'tree') {
      if (record.destroyed) return;
      record.destroyed = true;
      this.destroyedCount++;

      this.world.removeBody(record.staticBody);
      this.applyBreakFollowThrough(otherBody, impactDir, impactSpeed, 0.55);

      const pos = record.upperGroup.position.clone();
      const quat = record.upperGroup.quaternion.clone();

      const dynBody = new CANNON.Body({
        mass: 52,
        material: this.propMaterial,
        shape: new CANNON.Box(
          new CANNON.Vec3(0.65 * record.scale, 1.9 * record.scale, 0.65 * record.scale)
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

      // Enforce cap on active fallen tree bodies
      this.activeFallenTrees.push(record);
      if (this.activeFallenTrees.length > MAX_ACTIVE_FALLEN_TREES) {
        const oldest = this.activeFallenTrees.shift();
        if (oldest?.dynamicBody) {
          oldest.dynamicBody.sleep();
        }
      }

      // Burst 8 colorful foliage leaf chunks + 2 wood splinter chunks
      const canopyOrigin = new THREE.Vector3(record.spawn.x, 3.1, record.spawn.z);
      this.spawnParticles(canopyOrigin, 8, record.canopyColor, 6.2, 5.4, 1.35, 1.8, -8.5);
      const stumpPos = new THREE.Vector3(record.spawn.x, 0.7, record.spawn.z);
      this.spawnParticles(stumpPos, 5, 0x9c6644, 4.5, 3.8, 0.8, 1.0, -14);

      const intensity = THREE.MathUtils.clamp(impactSpeed / 13, 0.5, 1.0);
      this.callbacks.onCrashImpact?.('wood', intensity);
      this.callbacks.onDestroyed?.('tree', stumpPos, record.spawn.houseIndex, causedByPlayer);
      return;
    }

    if (record.kind === 'house') {
      if (record.destroyed || record.hitCooldown > 0) return;
      // Only player truck, Doc-Ock grab, or heavy prop/BBQ blast can damage houses (never police/AI cars!)
      if (otherGroup === COLLISION_GROUPS.VEHICLE) return;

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
    const palette = [house.wallColor, house.roofColor, 0x9e5b40, 0xd9d9d9, 0xf8f9fa];
    for (let i = 0; i < chunkCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const rad = 1.5 + Math.random() * (Math.max(house.width, house.depth) * 0.45);
      const pos = new THREE.Vector3(
        house.spawn.x + Math.cos(angle) * rad,
        1.2 + Math.random() * (house.height * 0.8),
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

    // Billowing dust cloud + brick splinters
    const dustOrigin = new THREE.Vector3(house.spawn.x, 2.2, house.spawn.z);
    this.spawnParticles(dustOrigin, dustCount, 0xe8dfd1, 7.2, 4.2, 2.4, 1.9, -2.5);
  }

  public update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);

    // 1. Safely process queued collision breaks outside cannon-es world.step()
    if (this.pendingImpacts.length > 0) {
      const queue = this.pendingImpacts.splice(0, this.pendingImpacts.length);
      for (let i = 0; i < queue.length; i++) {
        this.processImpact(queue[i]);
      }
    }

    // 2. Sync dynamic snapped streetlamps
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i];
      if (!lamp.dynamicBody) continue;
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
          0,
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

      if (p.pos.y < 0.08) {
        p.pos.y = 0.08;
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

  public getGrabbableHouses(): GrabbableEntity[] {
    const list: GrabbableEntity[] = [];
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (!h.destroyed && !h.uprooted && !h.grabbableEntity.isInHopper) {
        list.push(h.grabbableEntity);
      }
    }
    return list;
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
