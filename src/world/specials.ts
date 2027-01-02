import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface SpecialsCallbacks {
  onHydrantErupt?: (pos: THREE.Vector3, causedByPlayer: boolean) => void;
  onHydrantLaunch?: (pos: THREE.Vector3) => void;
  onTrampolineBoing?: (pos: THREE.Vector3, isTruck: boolean) => void;
  onBbqExplode?: (pos: THREE.Vector3, causedByPlayer: boolean) => void;
  onIbisSquawk?: (pos: THREE.Vector3) => void;
  onIbisHoppered?: (entity: GrabbableEntity) => void;
  onDuckQuack?: (pos: THREE.Vector3) => void;
  onDuckHoppered?: (entity: GrabbableEntity) => void;
  onWaterSplash?: (pos: THREE.Vector3) => void;
  onShallowLimitHit?: () => void;
  onSandTrapSlow?: () => void;
}

const PROP_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const WORLD_BOUND = 116;

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

// --- 1. Hydrants ---
interface HydrantRecord {
  pos: THREE.Vector3;
  root: THREE.Group;
  capGroup: THREE.Group;
  geyserGroup: THREE.Group;
  outerJet: THREE.Mesh;
  innerJet: THREE.Mesh;
  crownSplash: THREE.Mesh;
  puddleRing: THREE.Mesh;
  erupted: boolean;
  geyserTimer: number;
  launchCooldown: number;
  dropletAccum: number;
  capFlying: boolean;
  capPos: THREE.Vector3;
  capVel: THREE.Vector3;
  capRotVel: THREE.Vector3;
  capAge: number;
}

interface WaterDroplet {
  matIdx: number;
  instanceIdx: number;
  active: boolean;
  isBubble: boolean;
  bubbleSurfaceY: number;
  pos: THREE.Vector3;
  scale: number;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface SandPuff {
  instanceIdx: number;
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: number;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
}

// --- 7. Bayside Beach Sunbathers & Surfboards ---
type SunbatherState = 'lounging' | 'grabbed' | 'tumbled' | 'hoppered';

interface SunbatherRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

interface SunbatherRecord {
  entity: GrabbableEntity;
  rig: SunbatherRig;
  state: SunbatherState;
  animTime: number;
}

interface SurfboardRecord {
  entity: GrabbableEntity;
}

// --- 2. Trampolines ---
interface TrampolineRecord {
  pos: THREE.Vector3;
  radius: number;
  matGroup: THREE.Group;
  boingTime: number;
  boingDuration: number;
}

// --- 4. Explosive Gas BBQs ---
interface BbqRecord {
  entity: GrabbableEntity;
  hoodGroup: THREE.Group;
  bottleMesh: THREE.Object3D;
  scorchTargets: THREE.Mesh[];
  exploded: boolean;
  pendingExplode: boolean;
  chainDelay: number;
  armedFromYeet: boolean;
  causedByPlayer: boolean;
  hitByVehicle: boolean;
  smokeTimer: number;
  smokeAccum: number;
}

interface ExplosionVisual {
  root: THREE.Group;
  coreMesh: THREE.Mesh;
  midMesh: THREE.Mesh;
  outerMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  midMat: THREE.MeshStandardMaterial;
  outerMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  duration: number;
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
  startScale: number;
  endScale: number;
}

// --- 5. Bin Chickens (Australian White Ibises) ---
type IbisState = 'strut' | 'peck' | 'flee' | 'grabbed' | 'tumbled' | 'hoppered';

interface IbisRig {
  root: THREE.Group;
  neckPivot: THREE.Group;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

interface IbisRecord {
  entity: GrabbableEntity;
  rig: IbisRig;
  homePos: THREE.Vector3;
  targetPos: THREE.Vector3;
  state: IbisState;
  stateTimer: number;
  tumbleTimer: number;
  squawkCooldown: number;
  hopCooldown: number;
  animTime: number;
  yaw: number;
}

// --- 6. Fleeing Grabbable Pond Ducks ---
type DuckState = 'paddle' | 'flee' | 'grabbed' | 'tumbled' | 'hoppered';

interface DuckRig {
  root: THREE.Group;
  headPivot: THREE.Group;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  leftFootPivot: THREE.Group;
  rightFootPivot: THREE.Group;
}

interface DuckRecord {
  entity: GrabbableEntity;
  rig: DuckRig;
  targetPos: THREE.Vector3;
  state: DuckState;
  stateTimer: number;
  tumbleTimer: number;
  quackCooldown: number;
  hopCooldown: number;
  splashAccum: number;
  animTime: number;
  yaw: number;
}

function flatMat(
  color: number,
  roughness = 0.78,
  metalness = 0.08
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function lerpAngle(current: number, target: number, t: number): number {
  const diff = wrapAngleRad(target - current);
  return current + diff * t;
}

export class SuburbanSpecialsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: SpecialsCallbacks;

  private readonly grabbables: GrabbableEntity[] = [];
  private readonly hydrants: HydrantRecord[] = [];
  private readonly waterDroplets: WaterDroplet[] = [];
  private readonly dropletInstancedMeshes: THREE.InstancedMesh[] = [];
  private readonly dropletActiveCounts: number[] = [0, 0];
  private readonly dropletDirty: boolean[] = [false, false];
  private nextDropletIndex = 0;
  private nextWhiteDropletIndex = 1;
  private pondSplashCooldown = 0;
  private pondDropletAccum = 0;
  private shallowLimitCooldown = 0;
  private bubbleAccum = 0;
  private sandTrapCooldown = 0;
  private sandPuffAccum = 0;

  private readonly sandPuffs: SandPuff[] = [];
  private sandPuffInstancedMesh!: THREE.InstancedMesh;
  private sandPuffActiveCount = 0;
  private sandPuffDirty = false;
  private nextSandPuffIndex = 0;

  private readonly trampolines: TrampolineRecord[] = [];
  private readonly trampolineBodyCooldowns = new Map<number, number>();

  private readonly bbqs: BbqRecord[] = [];
  private readonly pendingBbqExplosions: BbqRecord[] = [];
  private readonly explosionPool: ExplosionVisual[] = [];
  private nextExplosionIndex = 0;
  private readonly smokePool: SmokePuff[] = [];
  private readonly smokeInstancedMeshes: THREE.InstancedMesh[] = [];
  private readonly smokeActiveCounts: number[] = [0, 0, 0, 0];
  private readonly smokeDirty: boolean[] = [false, false, false, false];
  private nextSmokeIndex = 0;
  private readonly scorchedMat: THREE.MeshStandardMaterial;

  private readonly ibises: IbisRecord[] = [];
  private readonly ducks: DuckRecord[] = [];
  private readonly sunbathers: SunbatherRecord[] = [];
  private readonly surfboards: SurfboardRecord[] = [];

  private elapsed = 0;

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly identityQuat = new THREE.Quaternion();
  private readonly zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks: SpecialsCallbacks = {}
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks;

    this.scorchedMat = flatMat(0x1f2226, 0.95, 0.05);

    this.initParticlePools();
    this.spawnFireHydrants();
    this.spawnTrampolines();
    this.spawnGasBbqs(layout);
    this.spawnBinChickens();
    this.spawnPondDucks();
    if (layout.neighborhoodId === 'bayside') {
      this.spawnBeachSunbathers();
      this.spawnBeachSurfboards();
    }
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  // =========================================================================
  // Particle & Explosion Pools
  // =========================================================================

  private initParticlePools(): void {
    // Water droplet pool for erupting fire hydrants (2 InstancedMeshes sharing 2 blue/white materials)
    const dropletGeo = new THREE.IcosahedronGeometry(0.16, 0);
    const dropletMats = [
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        roughness: 0.2,
        metalness: 0.05,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        roughness: 0.25,
        metalness: 0.02,
        flatShading: true,
      }),
    ];
    const perDropletMat = 42;
    for (let m = 0; m < 2; m++) {
      const im = new THREE.InstancedMesh(dropletGeo, dropletMats[m], perDropletMat);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.visible = false;
      for (let j = 0; j < perDropletMat; j++) {
        im.setMatrixAt(j, this.zeroMat4);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
      this.dropletInstancedMeshes.push(im);
    }
    const dropletAssigned = [0, 0];
    for (let i = 0; i < 84; i++) {
      const matIdx = i % 2;
      const instanceIdx = dropletAssigned[matIdx]++;
      this.waterDroplets.push({
        matIdx,
        instanceIdx,
        active: false,
        isBubble: false,
        bubbleSurfaceY: 0.1,
        pos: new THREE.Vector3(),
        scale: 1,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
      });
    }

    // Golden beach sand spray pool (for Bayside soft sand traps!)
    const sandGeo = new THREE.DodecahedronGeometry(0.32, 0);
    const sandMat = new THREE.MeshStandardMaterial({
      color: 0xeac97a,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
      transparent: true,
      opacity: 0.76,
    });
    const sandCount = 28;
    this.sandPuffInstancedMesh = new THREE.InstancedMesh(sandGeo, sandMat, sandCount);
    this.sandPuffInstancedMesh.castShadow = false;
    this.sandPuffInstancedMesh.receiveShadow = false;
    this.sandPuffInstancedMesh.frustumCulled = false;
    this.sandPuffInstancedMesh.visible = false;
    for (let j = 0; j < sandCount; j++) {
      this.sandPuffInstancedMesh.setMatrixAt(j, this.zeroMat4);
      this.sandPuffs.push({
        instanceIdx: j,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: 0.4,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.7,
        startScale: 0.4,
        endScale: 1.4,
      });
    }
    this.sandPuffInstancedMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.sandPuffInstancedMesh);

    // Cartoon fireball pool (4 simultaneous explosions)
    const coreGeo = new THREE.IcosahedronGeometry(0.95, 0);
    const midGeo = new THREE.IcosahedronGeometry(1.35, 1);
    const outerGeo = new THREE.IcosahedronGeometry(1.7, 1);
    const ringGeo = new THREE.RingGeometry(0.8, 1.35, 18);
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i++) {
      const root = new THREE.Group();
      root.visible = false;

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xfffbeb,
        transparent: true,
        opacity: 0.95,
      });
      const midMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.85,
        roughness: 0.4,
        flatShading: true,
        transparent: true,
        opacity: 0.92,
      });
      const outerMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0xea580c,
        emissiveIntensity: 0.7,
        roughness: 0.55,
        flatShading: true,
        transparent: true,
        opacity: 0.85,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfde047,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });

      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      const midMesh = new THREE.Mesh(midGeo, midMat);
      const outerMesh = new THREE.Mesh(outerGeo, outerMat);
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      coreMesh.castShadow = false;
      coreMesh.receiveShadow = false;
      midMesh.castShadow = false;
      midMesh.receiveShadow = false;
      outerMesh.castShadow = false;
      outerMesh.receiveShadow = false;
      ringMesh.castShadow = false;
      ringMesh.receiveShadow = false;
      ringMesh.position.y = 0.08;

      root.add(outerMesh, midMesh, coreMesh, ringMesh);
      this.scene.add(root);

      this.explosionPool.push({
        root,
        coreMesh,
        midMesh,
        outerMesh,
        ringMesh,
        coreMat,
        midMat,
        outerMat,
        ringMat,
        active: false,
        age: 0,
        duration: 0.95,
      });
    }

    // Billowing smoke puff pool (4 InstancedMeshes sharing 4 smoke shade materials, 48 puffs total)
    const smokeGeo = new THREE.DodecahedronGeometry(0.55, 0);
    const smokeColors = [0x374151, 0x4b5563, 0x6b7280, 0x1f2937];
    const perSmokeColor = 12;
    for (let c = 0; c < smokeColors.length; c++) {
      const mat = new THREE.MeshStandardMaterial({
        color: smokeColors[c],
        roughness: 0.95,
        metalness: 0.0,
        flatShading: true,
        transparent: true,
        opacity: 0.7,
      });
      const im = new THREE.InstancedMesh(smokeGeo, mat, perSmokeColor);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.visible = false;
      for (let j = 0; j < perSmokeColor; j++) {
        im.setMatrixAt(j, this.zeroMat4);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
      this.smokeInstancedMeshes.push(im);
    }

    const smokeAssigned = [0, 0, 0, 0];
    for (let i = 0; i < 48; i++) {
      const matIdx = i % smokeColors.length;
      const instanceIdx = smokeAssigned[matIdx]++;
      this.smokePool.push({
        matIdx,
        instanceIdx,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: 0.6,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
        startScale: 0.6,
        endScale: 2.2,
      });
    }
  }

  private writeDropletMatrix(d: WaterDroplet): void {
    this.tmpScale.setScalar(d.scale);
    this.tmpMat4.compose(d.pos, this.identityQuat, this.tmpScale);
    this.dropletInstancedMeshes[d.matIdx].setMatrixAt(d.instanceIdx, this.tmpMat4);
    this.dropletDirty[d.matIdx] = true;
  }

  private flushDropletInstances(): void {
    for (let m = 0; m < this.dropletInstancedMeshes.length; m++) {
      if (this.dropletDirty[m]) {
        this.dropletInstancedMeshes[m].instanceMatrix.needsUpdate = true;
        this.dropletDirty[m] = false;
      }
      this.dropletInstancedMeshes[m].visible = this.dropletActiveCounts[m] > 0;
    }
  }

  private writeSmokeMatrix(p: SmokePuff): void {
    this.tmpQuat.setFromEuler(p.rot);
    this.tmpScale.setScalar(p.scale);
    this.tmpMat4.compose(p.pos, this.tmpQuat, this.tmpScale);
    this.smokeInstancedMeshes[p.matIdx].setMatrixAt(p.instanceIdx, this.tmpMat4);
    this.smokeDirty[p.matIdx] = true;
  }

  private flushSmokeInstances(): void {
    for (let c = 0; c < this.smokeInstancedMeshes.length; c++) {
      if (this.smokeDirty[c]) {
        this.smokeInstancedMeshes[c].instanceMatrix.needsUpdate = true;
        this.smokeDirty[c] = false;
      }
      this.smokeInstancedMeshes[c].visible = this.smokeActiveCounts[c] > 0;
    }
  }

  private spawnWaterDroplet(origin: THREE.Vector3, isBurst: boolean): void {
    const d = this.waterDroplets[this.nextDropletIndex];
    this.nextDropletIndex = (this.nextDropletIndex + 1) % this.waterDroplets.length;

    if (!d.active) {
      this.dropletActiveCounts[d.matIdx]++;
    }
    d.active = true;
    d.isBubble = false;
    d.age = 0;
    d.maxAge = 0.9 + Math.random() * 0.65;

    const angle = Math.random() * Math.PI * 2;
    const horizSpeed = (isBurst ? 2.6 : 1.4) + Math.random() * (isBurst ? 3.2 : 2.1);
    const upSpeed = (isBurst ? 9.5 : 8.5) + Math.random() * 4.5;

    d.pos.set(
      origin.x + Math.cos(angle) * 0.18,
      origin.y + (isBurst ? 0.9 : 1.2 + Math.random() * 4.2),
      origin.z + Math.sin(angle) * 0.18
    );
    d.vel.set(Math.cos(angle) * horizSpeed, upSpeed, Math.sin(angle) * horizSpeed);
    d.scale = 0.8 + Math.random() * 0.7;
    this.writeDropletMatrix(d);
  }

  private spawnPondSplashDroplet(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale = 0.85
  ): void {
    const d = this.waterDroplets[this.nextDropletIndex];
    this.nextDropletIndex = (this.nextDropletIndex + 1) % this.waterDroplets.length;

    if (!d.active) {
      this.dropletActiveCounts[d.matIdx]++;
    }
    d.active = true;
    d.isBubble = false;
    d.age = 0;
    d.maxAge = 0.55 + Math.random() * 0.4;
    d.pos.set(x, y, z);
    d.vel.set(vx, vy, vz);
    d.scale = scale * (0.75 + Math.random() * 0.55);
    this.writeDropletMatrix(d);
  }

  private spawnUnderwaterBubble(
    x: number,
    y: number,
    z: number,
    surfaceY: number
  ): void {
    // Pick odd indices so bubbles always use the bright white droplet material (matIdx === 1)!
    const idx = this.nextWhiteDropletIndex;
    this.nextWhiteDropletIndex = (this.nextWhiteDropletIndex + 2) % this.waterDroplets.length;
    const d = this.waterDroplets[idx];

    if (!d.active) {
      this.dropletActiveCounts[d.matIdx]++;
    }
    d.active = true;
    d.isBubble = true;
    d.bubbleSurfaceY = surfaceY;
    d.age = 0;
    d.maxAge = 1.2 + Math.random() * 0.9;
    d.pos.set(
      x + (Math.random() - 0.5) * 0.45,
      y + (Math.random() - 0.5) * 0.25,
      z + (Math.random() - 0.5) * 0.45
    );
    d.vel.set(
      (Math.random() - 0.5) * 0.65,
      1.8 + Math.random() * 1.4,
      (Math.random() - 0.5) * 0.65
    );
    d.scale = 0.36 + Math.random() * 0.34;
    this.writeDropletMatrix(d);
  }

  private writeSandPuffMatrix(p: SandPuff): void {
    this.tmpQuat.setFromEuler(p.rot);
    this.tmpScale.setScalar(p.scale);
    this.tmpMat4.compose(p.pos, this.tmpQuat, this.tmpScale);
    this.sandPuffInstancedMesh.setMatrixAt(p.instanceIdx, this.tmpMat4);
    this.sandPuffDirty = true;
  }

  private flushSandPuffInstances(): void {
    if (this.sandPuffDirty) {
      this.sandPuffInstancedMesh.instanceMatrix.needsUpdate = true;
      this.sandPuffDirty = false;
    }
    this.sandPuffInstancedMesh.visible = this.sandPuffActiveCount > 0;
  }

  private spawnSandPuff(x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const p = this.sandPuffs[this.nextSandPuffIndex];
    this.nextSandPuffIndex = (this.nextSandPuffIndex + 1) % this.sandPuffs.length;
    if (!p.active) {
      this.sandPuffActiveCount++;
    }
    p.active = true;
    p.age = 0;
    p.maxAge = 0.55 + Math.random() * 0.35;
    p.startScale = 0.45 + Math.random() * 0.25;
    p.endScale = 1.35 + Math.random() * 0.55;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    p.scale = p.startScale;
    this.writeSandPuffMatrix(p);
  }

  private spawnSmokePuff(
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    maxAge: number,
    startScale: number,
    endScale: number
  ): void {
    const p = this.smokePool[this.nextSmokeIndex];
    this.nextSmokeIndex = (this.nextSmokeIndex + 1) % this.smokePool.length;

    if (!p.active) {
      this.smokeActiveCounts[p.matIdx]++;
    }
    p.active = true;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    p.pos.copy(origin);
    p.vel.copy(vel);
    p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    p.scale = startScale;
    this.writeSmokeMatrix(p);
  }

  // =========================================================================
  // 1. Pressurized Fire Hydrants (~8 at street corners/kerbs, strictly clear of roads)
  // =========================================================================

  private isTooCloseToAnyRoad(x: number, z: number, extraMargin = 1.4): boolean {
    const segments = this.layout.roadSegments;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const lenSq = dx * dx + dz * dz;
      let t = 0;
      if (lenSq > 1e-6) {
        t = Math.max(0, Math.min(1, ((x - seg.x1) * dx + (z - seg.z1) * dz) / lenSq));
      }
      const closestX = seg.x1 + dx * t;
      const closestZ = seg.z1 + dz * t;
      const dist = Math.hypot(x - closestX, z - closestZ);
      if (dist < seg.width * 0.5 + extraMargin) {
        return true;
      }
    }
    return false;
  }

  private spawnFireHydrants(): void {
    // Harmonized roughness/metalness so each hydrant base & cap merges into 1 draw call
    const redMat = flatMat(0xdc2626, 0.5, 0.2);
    const darkRedMat = flatMat(0x991b1b, 0.55, 0.22);
    const nozzleMat = flatMat(0xd1d5db, 0.45, 0.28);
    const baseMat = flatMat(0x6b7280, 0.6, 0.18);

    const outerWaterMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.25,
      roughness: 0.18,
      metalness: 0.05,
      flatShading: true,
      transparent: true,
      opacity: 0.78,
    });
    const innerWaterMat = new THREE.MeshStandardMaterial({
      color: 0xf0f9ff,
      emissive: 0xbae6fd,
      emissiveIntensity: 0.35,
      roughness: 0.2,
      flatShading: true,
      transparent: true,
      opacity: 0.9,
    });

    // 8 intersection kerb-verge footpath corners, strictly clear of every road centerline & asphalt edge
    const hydrantCoords: [number, number][] =
      this.layout.neighborhoodId === 'area51'
        ? [
            // Outer Desert Military Town footpaths only (roads at x=-80,0,80 and z=26,70,114)
            [-72.0, 34.0],
            [-8.0, 34.0],
            [8.0, 34.0],
            [72.0, 34.0],
            [-72.0, 78.0],
            [-8.0, 78.0],
            [8.0, 106.0],
            [72.0, 106.0],
          ]
        : [
            [83.6, 8.2],
            [68.4, 68.4],
            [68.4, -8.2],
            [-68.4, -68.4],
            [-68.4, 8.2],
            [8.2, 68.4],
            [-8.2, -68.4],
            [8.2, 8.2],
          ];

    const outerJetGeo = new THREE.CylinderGeometry(0.55, 0.22, 7.2, 8, 1, true);
    const innerJetGeo = new THREE.CylinderGeometry(0.24, 0.14, 7.4, 6);
    const crownGeo = new THREE.IcosahedronGeometry(0.95, 0);
    const puddleGeo = new THREE.CylinderGeometry(1.55, 1.65, 0.04, 12);

    for (let i = 0; i < hydrantCoords.length; i++) {
      const [hx, hz] = hydrantCoords[i];
      if (this.isTooCloseToAnyRoad(hx, hz, 1.4)) {
        continue;
      }
      const pos = new THREE.Vector3(hx, 0, hz);

      const root = new THREE.Group();
      root.position.copy(pos);

      const nozzleGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.48, 6);
      nozzleGeo.rotateZ(Math.PI / 2);
      const frontNozzleGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.22, 6);
      frontNozzleGeo.rotateX(Math.PI / 2);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.12, 8), baseMat);
      base.position.y = 0.06;
      root.add(base);

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.72, 8), redMat);
      barrel.position.y = 0.46;
      root.add(barrel);

      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 8), darkRedMat);
      collar.position.y = 0.8;
      root.add(collar);

      const sideNozzles = new THREE.Mesh(nozzleGeo, nozzleMat);
      sideNozzles.position.y = 0.6;
      root.add(sideNozzles);

      const frontNozzle = new THREE.Mesh(frontNozzleGeo, nozzleMat);
      frontNozzle.position.set(0, 0.56, 0.16);
      root.add(frontNozzle);

      // Detachable cap (flies off when rammed!) - merged into 1 single draw call
      const capGroup = new THREE.Group();
      capGroup.position.set(hx, 0.91, hz);
      const capDome = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 0.18, 8), redMat);
      const capNut = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 5), nozzleMat);
      capNut.position.y = 0.12;
      capGroup.add(capDome, capNut);
      mergeStaticChildren(capGroup, { castShadow: false, receiveShadow: true });
      this.scene.add(capGroup);

      // Water geyser visual hierarchy (hidden until erupted)
      const geyserGroup = new THREE.Group();
      geyserGroup.position.set(0, 0.78, 0);
      geyserGroup.visible = false;

      const outerJet = new THREE.Mesh(outerJetGeo, outerWaterMat);
      outerJet.position.y = 3.6;
      outerJet.castShadow = false;
      outerJet.receiveShadow = false;
      geyserGroup.add(outerJet);

      const innerJet = new THREE.Mesh(innerJetGeo, innerWaterMat);
      innerJet.position.y = 3.7;
      innerJet.castShadow = false;
      innerJet.receiveShadow = false;
      geyserGroup.add(innerJet);

      const crownSplash = new THREE.Mesh(crownGeo, innerWaterMat);
      crownSplash.position.y = 7.25;
      crownSplash.scale.set(1.25, 0.65, 1.25);
      crownSplash.castShadow = false;
      crownSplash.receiveShadow = false;
      geyserGroup.add(crownSplash);

      const puddleRing = new THREE.Mesh(puddleGeo, outerWaterMat);
      puddleRing.position.y = -0.74;
      puddleRing.castShadow = false;
      puddleRing.receiveShadow = false;
      geyserGroup.add(puddleRing);

      root.add(geyserGroup);
      mergeStaticChildren(root, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => o === geyserGroup,
      });
      this.scene.add(root);

      this.hydrants.push({
        pos,
        root,
        capGroup,
        geyserGroup,
        outerJet,
        innerJet,
        crownSplash,
        puddleRing,
        erupted: false,
        geyserTimer: 0,
        launchCooldown: 0,
        dropletAccum: 0,
        capFlying: false,
        capPos: new THREE.Vector3(hx, 0.91, hz),
        capVel: new THREE.Vector3(),
        capRotVel: new THREE.Vector3(),
        capAge: 0,
      });
    }
  }

  private triggerHydrantEruption(
    hydrant: HydrantRecord,
    ramVelX: number,
    ramVelZ: number,
    causedByPlayer: boolean
  ): void {
    hydrant.erupted = true;
    hydrant.geyserTimer = 18.0;
    hydrant.geyserGroup.visible = true;

    // Snap the red cap flying away dramatically
    hydrant.capFlying = true;
    hydrant.capAge = 0;
    hydrant.capPos.set(hydrant.pos.x, 0.95, hydrant.pos.z);
    hydrant.capVel.set(
      ramVelX * 0.55 + (Math.random() - 0.5) * 3.5,
      10.5 + Math.random() * 3.0,
      ramVelZ * 0.55 + (Math.random() - 0.5) * 3.5
    );
    hydrant.capRotVel.set(
      (Math.random() - 0.5) * 16,
      (Math.random() - 0.5) * 16,
      (Math.random() - 0.5) * 16
    );

    // Initial dramatic spray burst
    for (let i = 0; i < 16; i++) {
      this.spawnWaterDroplet(hydrant.pos, true);
    }

    this.callbacks.onHydrantErupt?.(hydrant.pos.clone(), causedByPlayer);
  }

  private updateHydrants(
    dt: number,
    truckBody: CANNON.Body,
    truckPos: THREE.Vector3
  ): void {
    const truckSpeedSq =
      truckBody.velocity.x * truckBody.velocity.x +
      truckBody.velocity.z * truckBody.velocity.z;

    for (let i = 0; i < this.hydrants.length; i++) {
      const h = this.hydrants[i];
      if (h.launchCooldown > 0) {
        h.launchCooldown = Math.max(0, h.launchCooldown - dt);
      }

      // Check ramming trigger while intact
      if (!h.erupted) {
        // Fast check against truck first
        const tdx = truckPos.x - h.pos.x;
        const tdz = truckPos.z - h.pos.z;
        if (tdx * tdx + tdz * tdz < 2.2 * 2.2 && truckPos.y < 2.6 && truckSpeedSq > 9.0) {
          this.triggerHydrantEruption(h, truckBody.velocity.x, truckBody.velocity.z, true);
        } else {
          // Also allow AI cars, police, or fast yeeted heavy props to bust hydrants!
          const bodies = this.world.bodies;
          for (let b = 0; b < bodies.length; b++) {
            const body = bodies[b];
            if (body === truckBody || body.mass <= 0 || body.position.y < -5 || body.position.y > 2.5) {
              continue;
            }
            const dx = body.position.x - h.pos.x;
            const dz = body.position.z - h.pos.z;
            if (dx * dx + dz * dz < 2.1 * 2.1) {
              const spdSq =
                body.velocity.x * body.velocity.x +
                body.velocity.y * body.velocity.y +
                body.velocity.z * body.velocity.z;
              if (spdSq > 9.0) {
                const isTruckBody = (body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
                const isAiVehicle = (body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
                const nearTruck = tdx * tdx + tdz * tdz < 9.0 * 9.0;
                const causedByPlayer = isTruckBody || (!isAiVehicle && nearTruck);
                this.triggerHydrantEruption(h, body.velocity.x, body.velocity.z, causedByPlayer);
                break;
              }
            }
          }
        }
      }

      // Animate flying hydrant cap
      if (h.capFlying) {
        h.capAge += dt;
        h.capVel.y -= 18.0 * dt;
        h.capPos.addScaledVector(h.capVel, dt);
        if (h.capPos.y <= 0.12) {
          h.capPos.y = 0.12;
          if (Math.abs(h.capVel.y) < 1.2) {
            h.capVel.set(0, 0, 0);
            h.capRotVel.set(0, 0, 0);
            h.capFlying = false;
          } else {
            h.capVel.y = -h.capVel.y * 0.42;
            h.capVel.x *= 0.72;
            h.capVel.z *= 0.72;
            h.capRotVel.multiplyScalar(0.65);
          }
        }
        h.capGroup.position.copy(h.capPos);
        h.capGroup.rotation.x += h.capRotVel.x * dt;
        h.capGroup.rotation.y += h.capRotVel.y * dt;
        h.capGroup.rotation.z += h.capRotVel.z * dt;
      }

      // Animate active water geyser & apply upward physics launch!
      if (h.erupted && h.geyserTimer > 0) {
        h.geyserTimer = Math.max(0, h.geyserTimer - dt);
        const fadeOut = h.geyserTimer < 1.5 ? h.geyserTimer / 1.5 : 1.0;
        const pulse = 0.92 + Math.sin(this.elapsed * 22 + i * 1.7) * 0.1;

        h.geyserGroup.scale.set(
          pulse * (0.45 + 0.55 * fadeOut),
          Math.max(0.05, fadeOut * (0.96 + Math.cos(this.elapsed * 18 + i) * 0.06)),
          pulse * (0.45 + 0.55 * fadeOut)
        );
        h.outerJet.rotation.y += dt * 7.5;
        h.innerJet.rotation.y -= dt * 11.0;
        h.crownSplash.rotation.y += dt * 5.2;
        h.crownSplash.rotation.x = Math.sin(this.elapsed * 14 + i) * 0.25;

        const puddlePulse = 0.92 + Math.sin(this.elapsed * 9 + i) * 0.1;
        h.puddleRing.scale.set(puddlePulse, 1, puddlePulse);

        // Emit fountain droplets
        h.dropletAccum += dt * (22 * fadeOut);
        while (h.dropletAccum >= 1) {
          h.dropletAccum -= 1;
          this.spawnWaterDroplet(h.pos, false);
        }

        // Physics launch for any dynamic body inside the water column!
        if (fadeOut > 0.25) {
          let launchedAny = false;
          const bodies = this.world.bodies;
          for (let b = 0; b < bodies.length; b++) {
            const body = bodies[b];
            if (body.mass <= 0 || body.position.y < -5 || body.position.y > 8.0) continue;
            const dx = body.position.x - h.pos.x;
            const dz = body.position.z - h.pos.z;
            if (dx * dx + dz * dz < 2.1 * 2.1) {
              body.wakeUp();
              const isTruck = body === truckBody;
              const targetLift = isTruck ? 11.5 : 13.5;
              if (body.velocity.y < targetLift) {
                body.velocity.y = targetLift;
              }
              // Playful wobble while riding the geyser
              if (isTruck) {
                body.angularVelocity.x += (Math.random() - 0.5) * 2.2 * dt;
                body.angularVelocity.z += (Math.random() - 0.5) * 2.2 * dt;
              } else {
                body.angularVelocity.x += (Math.random() - 0.5) * 6.0 * dt;
                body.angularVelocity.z += (Math.random() - 0.5) * 6.0 * dt;
              }
              launchedAny = true;
            }
          }

          if (launchedAny && h.launchCooldown <= 0) {
            h.launchCooldown = 0.9;
            this.callbacks.onHydrantLaunch?.(h.pos.clone());
          }
        }

        if (h.geyserTimer <= 0) {
          h.geyserGroup.visible = false;
        }
      }
    }

    // Update pooled water droplets & underwater bubbles (instanced)
    for (let i = 0; i < this.waterDroplets.length; i++) {
      const d = this.waterDroplets[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge || (d.isBubble && d.pos.y >= d.bubbleSurfaceY)) {
        d.active = false;
        this.dropletActiveCounts[d.matIdx] = Math.max(0, this.dropletActiveCounts[d.matIdx] - 1);
        this.dropletInstancedMeshes[d.matIdx].setMatrixAt(d.instanceIdx, this.zeroMat4);
        this.dropletDirty[d.matIdx] = true;
        continue;
      }
      if (d.isBubble) {
        d.vel.y = Math.min(3.4, d.vel.y + 1.4 * dt);
        d.pos.x += (d.vel.x + Math.sin(this.elapsed * 8 + i) * 0.35) * dt;
        d.pos.y += d.vel.y * dt;
        d.pos.z += (d.vel.z + Math.cos(this.elapsed * 7 + i) * 0.35) * dt;
        const lifeRatio = d.age / d.maxAge;
        d.scale = Math.max(0.14, (0.45 + lifeRatio * 0.25) * (1 - lifeRatio * 0.35));
      } else {
        d.vel.y -= 15.5 * dt;
        d.pos.addScaledVector(d.vel, dt);
        if (d.pos.y <= 0.08) {
          d.pos.y = 0.08;
          d.vel.y = Math.abs(d.vel.y) * 0.25;
          d.vel.x *= 0.6;
          d.vel.z *= 0.6;
        }
        const shrink = 1 - d.age / d.maxAge;
        d.scale = Math.max(0.05, shrink * 1.1);
      }
      this.writeDropletMatrix(d);
    }
    this.flushDropletInstances();
  }

  // =========================================================================
  // 2. Backyard Trampolines (~4 in lawns/park)
  // =========================================================================

  private spawnTrampolines(): void {
    // Sector 51 Secret Base has zero backyard trampolines
    if (this.layout.neighborhoodId === 'area51') {
      return;
    }

    const radius = 2.3;
    const deckY = 0.62;

    // Harmonized roughness/metalness so frame merges into 1 mesh & bouncing mat merges into 1 mesh
    const bluePadMat = flatMat(0x2563eb, 0.52, 0.16);
    const matBlackMat = flatMat(0x181a1f, 0.6, 0.15);
    const bullseyeMat = flatMat(0xfacc15, 0.55, 0.15);
    const steelMat = flatMat(0x9ca3af, 0.45, 0.26);
    const darkSteelMat = flatMat(0x4b5563, 0.5, 0.26);

    const locations: [number, number][] = [
      [-38, -24], // NW Park
      [36, -34], // NE residential lawn
      [36, 34], // SE residential lawn
      [-52, 54], // SW Plaza
    ];

    for (let i = 0; i < locations.length; i++) {
      const [tx, tz] = locations[i];
      const root = new THREE.Group();
      root.position.set(tx, 0, tz);

      // 4 U-shaped galvanized legs
      for (let l = 0; l < 4; l++) {
        const a = (l / 4) * Math.PI * 2 + Math.PI / 4;
        const legGroup = new THREE.Group();
        legGroup.rotation.y = a;

        for (const side of [-0.42, 0.42]) {
          const post = new THREE.Mesh(
            new THREE.CylinderGeometry(0.055, 0.055, deckY, 6),
            darkSteelMat
          );
          post.position.set(side, deckY * 0.5, radius - 0.26);
          legGroup.add(post);
        }
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.1), darkSteelMat);
        foot.position.set(0, 0.04, radius - 0.26);
        legGroup.add(foot);
        root.add(legGroup);
      }

      // Blue safety pad rim
      const frameTorusGeo = new THREE.TorusGeometry(radius - 0.16, 0.24, 7, 16);
      frameTorusGeo.rotateX(Math.PI / 2);
      const pad = new THREE.Mesh(frameTorusGeo, bluePadMat);
      pad.position.y = deckY;
      pad.scale.set(1, 0.58, 1);
      root.add(pad);

      // Bouncing mat + springs group (animated squash & stretch!)
      const matGroup = new THREE.Group();
      matGroup.position.y = deckY;

      const matMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(radius - 0.42, radius - 0.42, 0.08, 16),
        matBlackMat
      );
      matGroup.add(matMesh);

      const bullseyeOuterGeo = new THREE.RingGeometry(0.45, 0.62, 14);
      bullseyeOuterGeo.rotateX(-Math.PI / 2);
      const bullRing = new THREE.Mesh(bullseyeOuterGeo, bullseyeMat);
      bullRing.position.y = 0.05;
      matGroup.add(bullRing);

      const bullDot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 0.02, 10),
        bullseyeMat
      );
      bullDot.position.y = 0.045;
      matGroup.add(bullDot);

      // 12 metallic safety springs around the edge
      for (let s = 0; s < 12; s++) {
        const sa = (s / 12) * Math.PI * 2;
        const spring = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.36), steelMat);
        spring.position.set(Math.sin(sa) * (radius - 0.36), 0.01, Math.cos(sa) * (radius - 0.36));
        spring.rotation.y = sa;
        matGroup.add(spring);
      }

      // Merge static frame/legs (1 draw call, frozen) and bouncing mat+springs (1 draw call)
      mergeStaticChildren(matGroup, { castShadow: false, receiveShadow: true });
      root.add(matGroup);
      mergeStaticChildren(root, {
        castShadow: false,
        receiveShadow: true,
        freezeMatrix: true,
        skip: (o) => o === matGroup,
      });
      this.scene.add(root);

      this.trampolines.push({
        pos: new THREE.Vector3(tx, 0, tz),
        radius,
        matGroup,
        boingTime: 0,
        boingDuration: 0.65,
      });
    }
  }

  private updateTrampolines(
    dt: number,
    truckBody: CANNON.Body,
    truckPos: THREE.Vector3
  ): void {
    // Decrement per-body bounce cooldowns
    for (const [bodyId, remaining] of this.trampolineBodyCooldowns) {
      const next = remaining - dt;
      if (next <= 0) {
        this.trampolineBodyCooldowns.delete(bodyId);
      } else {
        this.trampolineBodyCooldowns.set(bodyId, next);
      }
    }

    const bodies = this.world.bodies;

    for (let i = 0; i < this.trampolines.length; i++) {
      const tramp = this.trampolines[i];

      // Animate spring bounce on mat
      if (tramp.boingTime > 0) {
        tramp.boingTime = Math.max(0, tramp.boingTime - dt);
        const progress = 1 - tramp.boingTime / tramp.boingDuration;
        const wave = Math.sin(progress * Math.PI * 4.5) * Math.exp(-progress * 3.8);
        tramp.matGroup.position.y = 0.62 - wave * 0.28;
        tramp.matGroup.scale.set(1 + wave * 0.08, 1 - wave * 0.35, 1 + wave * 0.08);
      } else {
        tramp.matGroup.position.y = 0.62;
        tramp.matGroup.scale.set(1, 1, 1);
      }

      // 1. Check truck
      const tdx = truckPos.x - tramp.pos.x;
      const tdz = truckPos.z - tramp.pos.z;
      if (
        tdx * tdx + tdz * tdz < 2.5 * 2.5 &&
        truckPos.y < 2.2 &&
        !this.trampolineBodyCooldowns.has(truckBody.id)
      ) {
        truckBody.wakeUp();
        truckBody.velocity.y = 13.5;
        truckBody.angularVelocity.x += (Math.random() - 0.5) * 0.7;
        truckBody.angularVelocity.z += (Math.random() - 0.5) * 0.7;
        this.trampolineBodyCooldowns.set(truckBody.id, 0.65);
        tramp.boingTime = tramp.boingDuration;
        this.callbacks.onTrampolineBoing?.(tramp.pos.clone(), true);
      }

      // 2. Check all other dynamic bodies (props, bins, locals, ibises, cars, police!)
      for (let b = 0; b < bodies.length; b++) {
        const body = bodies[b];
        if (body === truckBody || body.mass <= 0 || body.position.y < -5 || body.position.y > 2.2) {
          continue;
        }
        if (this.trampolineBodyCooldowns.has(body.id)) continue;

        const dx = body.position.x - tramp.pos.x;
        const dz = body.position.z - tramp.pos.z;
        if (dx * dx + dz * dz < 2.4 * 2.4) {
          body.wakeUp();
          body.velocity.y = 15.5;
          body.angularVelocity.x += (Math.random() - 0.5) * 3.0;
          body.angularVelocity.z += (Math.random() - 0.5) * 3.0;
          this.trampolineBodyCooldowns.set(body.id, 0.65);
          tramp.boingTime = tramp.boingDuration;
          this.callbacks.onTrampolineBoing?.(tramp.pos.clone(), false);
        }
      }
    }
  }

  // =========================================================================
  // 4. Explosive Backyard Gas BBQs (~6 on house lawns & park!)
  // =========================================================================

  private createBbqMesh(): {
    root: THREE.Group;
    hoodGroup: THREE.Group;
    bottleMesh: THREE.Object3D;
    scorchTargets: THREE.Mesh[];
  } {
    const root = new THREE.Group();
    const scorchGroup = new THREE.Group();

    // Harmonize roughness/metalness per sub-group so each merges cleanly into 1 draw call
    const frameMat = flatMat(0x272a30, 0.6, 0.2);
    const hoodMat = flatMat(0x181a1f, 0.45, 0.25);
    const silverMat = flatMat(0xd1d5db, 0.45, 0.28);
    const woodMat = flatMat(0xb07d50, 0.62, 0.14);
    const grateMat = flatMat(0x374151, 0.58, 0.22);
    const gasRedMat = flatMat(0xef4444, 0.48, 0.24);
    const brassMat = flatMat(0xf59e0b, 0.45, 0.28);
    const warnOrangeMat = flatMat(0xf97316, 0.5, 0.2);
    const wheelMat = flatMat(0x111317, 0.6, 0.16);

    // Body center is y = 0 (total height ~1.08 => bottom at -0.54)
    // 4 trolley legs (part of scorchGroup)
    for (const lx of [-0.38, 0.38]) {
      for (const lz of [-0.22, 0.22]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.64, 0.06), frameMat);
        leg.position.set(lx, -0.22, lz);
        scorchGroup.add(leg);
      }
    }

    // Bottom trolley shelf (part of scorchGroup)
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.05, 0.48), frameMat);
    shelf.position.y = -0.38;
    scorchGroup.add(shelf);

    // Firebox & control fascia (part of scorchGroup)
    const firebox = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.22, 0.52), frameMat);
    firebox.position.y = 0.14;
    scorchGroup.add(firebox);

    // Side wooden prep shelves (part of scorchGroup)
    for (const side of [-1, 1]) {
      const sideTray = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.045, 0.46), woodMat);
      sideTray.position.set(side * 0.56, 0.18, 0);
      scorchGroup.add(sideTray);
    }

    // Merge all scorchable parts into 1 single mesh so detonation swaps 1 material cleanly!
    mergeStaticChildren(scorchGroup, { castShadow: false, receiveShadow: true });
    root.add(scorchGroup);
    const scorchTargets: THREE.Mesh[] = [];
    for (let i = 0; i < scorchGroup.children.length; i++) {
      const ch = scorchGroup.children[i];
      if (ch instanceof THREE.Mesh) scorchTargets.push(ch);
    }

    // Two trolley wheels on left side (-X)
    for (const wz of [-0.26, 0.26]) {
      const wheelGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.06, 8);
      wheelGeo.rotateX(Math.PI / 2);
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.position.set(-0.38, -0.43, wz);
      root.add(wheel);
    }

    // Bright red/orange propane cylinder underneath (hidden on explosion -> 1 merged draw call)
    const bottleGroup = new THREE.Group();
    bottleGroup.position.set(0.14, -0.17, 0);
    const bottleBody = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.36, 9), gasRedMat);
    bottleGroup.add(bottleBody);
    const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.08, 6), brassMat);
    valve.position.y = 0.21;
    bottleGroup.add(valve);
    const warningBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.155, 0.155, 0.06, 9),
      warnOrangeMat
    );
    warningBand.position.y = 0.04;
    bottleGroup.add(warningBand);
    mergeStaticChildren(bottleGroup, { castShadow: false, receiveShadow: true });
    root.add(bottleGroup);

    // Grill grate (visible after explosion!)
    const grate = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.04, 0.44), grateMat);
    grate.position.y = 0.26;
    root.add(grate);

    // 3 chrome control knobs on front face (-Z)
    for (const kx of [-0.2, 0, 0.2]) {
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 6), silverMat);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(kx, 0.14, -0.28);
      root.add(knob);
    }

    // Glossy black BBQ hood (hidden when blown off! -> 1 merged draw call)
    const hoodGroup = new THREE.Group();
    hoodGroup.position.set(0, 0.25, 0);

    const hoodBase = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.22, 0.5), hoodMat);
    hoodBase.position.y = 0.11;
    hoodGroup.add(hoodBase);

    const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.1, 0.36), hoodMat);
    hoodTop.position.set(0, 0.26, 0.04);
    hoodGroup.add(hoodTop);

    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.04, 0.05), silverMat);
    handle.position.set(0, 0.12, -0.29);
    hoodGroup.add(handle);

    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 8), silverMat);
    gauge.rotation.x = Math.PI / 2;
    gauge.position.set(0, 0.21, -0.25);
    hoodGroup.add(gauge);

    mergeStaticChildren(hoodGroup, { castShadow: false, receiveShadow: true });
    root.add(hoodGroup);

    // Merge remaining static BBQ parts (wheels + grate + knobs) into 1 draw call
    mergeStaticChildren(root, {
      castShadow: false,
      receiveShadow: true,
      skip: (o) => o === scorchGroup || o === bottleGroup || o === hoodGroup,
    });

    return { root, hoodGroup, bottleMesh: bottleGroup, scorchTargets };
  }

  private spawnGasBbqs(layout: SuburbLayout): void {
    const houses = layout.houses;
    const placements: Array<{ pos: THREE.Vector3; yaw: number; houseIndex: number }> = [];

    // 5 BBQs on suburban house lawns (well clear of gnomes/flamingos/lawnmowers)
    const bbqHouses = [1, 5, 9, 14, 19];
    for (let i = 0; i < bbqHouses.length; i++) {
      const h = houses[bbqHouses[i] % houses.length];
      const pos = h.lawnCenter
        .clone()
        .addScaledVector(h.lotNormal, 1.35)
        .addScaledVector(h.streetTangent, i % 2 === 0 ? 2.1 : -2.1);
      pos.y = 0.55;
      const yaw = Math.atan2(-h.lotNormal.x, -h.lotNormal.z);
      placements.push({ pos, yaw, houseIndex: h.index });
    }

    // 6th BBQ in the NW Park picnic area near the duck pond!
    placements.push({
      pos: new THREE.Vector3(-29, 0.55, -28),
      yaw: 0.7,
      houseIndex: -1,
    });

    for (let i = 0; i < placements.length; i++) {
      const spec = placements[i];
      const { root, hoodGroup, bottleMesh, scorchTargets } = this.createBbqMesh();
      root.position.copy(spec.pos);
      root.rotation.y = spec.yaw;
      this.scene.add(root);

      const body = new CANNON.Body({
        mass: 42,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.56, 0.54, 0.34)),
        position: new CANNON.Vec3(spec.pos.x, spec.pos.y, spec.pos.z),
        linearDamping: 0.16,
        angularDamping: 0.28,
        allowSleep: true,
        sleepSpeedLimit: 0.15,
        sleepTimeLimit: 0.7,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: PROP_COLLISION_MASK,
      });
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spec.yaw);
      body.sleep();
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `bbq_${i}`,
        kind: 'bbq',
        label: 'Gas BBQ',
        body,
        mesh: root,
        mass: 42,
        hopperFillValue: 15,
        cashValue: 30,
        menaceValue: 18,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: spec.houseIndex,
        grabOffsetY: 0.08,
      };

      const record: BbqRecord = {
        entity,
        hoodGroup,
        bottleMesh,
        scorchTargets,
        exploded: false,
        pendingExplode: false,
        chainDelay: 0,
        armedFromYeet: false,
        causedByPlayer: false,
        hitByVehicle: false,
        smokeTimer: 0,
        smokeAccum: 0,
      };

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.armedFromYeet = false;
        body.wakeUp();
      };

      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        body.wakeUp();
        if (wasYeeted && !record.exploded) {
          record.armedFromYeet = true;
        }
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.armedFromYeet = false;
      };

      // Safe collision tracking: only enqueue; never mutate physics/scene inside callback!
      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (
          record.exploded ||
          record.pendingExplode ||
          entity.isGrabbed ||
          entity.isInHopper
        ) {
          return;
        }
        const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        if (impact > 4.5 || (record.armedFromYeet && impact > 1.6)) {
          const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
          const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
          record.causedByPlayer = hitByTruck || record.armedFromYeet;
          record.hitByVehicle = hitByVehicle;
          record.pendingExplode = true;
          record.chainDelay = 0;
          this.pendingBbqExplosions.push(record);
        }
      });

      this.bbqs.push(record);
      this.grabbables.push(entity);
    }
  }

  private detonateBbq(bbq: BbqRecord, truckBody: CANNON.Body): void {
    if (bbq.exploded || bbq.entity.isInHopper) return;
    bbq.exploded = true;
    bbq.pendingExplode = false;
    bbq.armedFromYeet = false;
    bbq.smokeTimer = 9.0;

    // Char visual BBQ & blow away lid + propane cylinder
    bbq.hoodGroup.visible = false;
    bbq.bottleMesh.visible = false;
    for (let i = 0; i < bbq.scorchTargets.length; i++) {
      bbq.scorchTargets[i].material = this.scorchedMat;
    }
    bbq.entity.label = 'Charred BBQ';

    const blastPos = new THREE.Vector3(
      bbq.entity.body.position.x,
      Math.max(0.35, bbq.entity.body.position.y),
      bbq.entity.body.position.z
    );

    // Kick the charred BBQ frame into a dramatic tumble
    bbq.entity.body.wakeUp();
    bbq.entity.body.velocity.set(
      (Math.random() - 0.5) * 6,
      9.5,
      (Math.random() - 0.5) * 6
    );
    bbq.entity.body.angularVelocity.set(
      (Math.random() - 0.5) * 10,
      (Math.random() - 0.5) * 10,
      (Math.random() - 0.5) * 10
    );

    // Trigger pooled cartoon fireball!
    const exp = this.explosionPool[this.nextExplosionIndex];
    this.nextExplosionIndex = (this.nextExplosionIndex + 1) % this.explosionPool.length;
    exp.active = true;
    exp.age = 0;
    exp.root.position.copy(blastPos);
    exp.root.scale.setScalar(0.35);
    exp.root.visible = true;
    exp.coreMat.opacity = 1;
    exp.midMat.opacity = 0.95;
    exp.outerMat.opacity = 0.9;
    exp.ringMat.opacity = 0.9;

    // Billowing smoke puff ring!
    for (let s = 0; s < 14; s++) {
      const a = (s / 14) * Math.PI * 2 + Math.random() * 0.25;
      const spd = 3.2 + Math.random() * 4.5;
      this.tmpVecA.set(
        blastPos.x + Math.cos(a) * 0.6,
        blastPos.y + 0.3 + Math.random() * 0.8,
        blastPos.z + Math.sin(a) * 0.6
      );
      this.tmpVecB.set(
        Math.cos(a) * spd,
        2.6 + Math.random() * 3.8,
        Math.sin(a) * spd
      );
      this.spawnSmokePuff(
        this.tmpVecA,
        this.tmpVecB,
        1.4 + Math.random() * 0.9,
        0.75,
        2.6 + Math.random() * 0.9
      );
    }

    // Radial physics shockwave (radius 13m)
    const blastRadius = 13.0;
    const bodies = this.world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (body === bbq.entity.body || body.mass <= 0 || body.position.y < -5) continue;

      const dx = body.position.x - blastPos.x;
      const dy = body.position.y - blastPos.y;
      const dz = body.position.z - blastPos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= blastRadius) continue;

      const falloff = 1 - dist / blastRadius;
      const strength = 0.25 + 0.75 * falloff;
      const invDist = dist > 0.15 ? 1 / dist : 0;
      const nx = dist > 0.15 ? dx * invDist : Math.random() - 0.5;
      const nz = dist > 0.15 ? dz * invDist : Math.random() - 0.5;

      body.wakeUp();
      if (body === truckBody) {
        // Punchy jolt on the bin truck!
        body.velocity.x += nx * 8.5 * strength;
        body.velocity.z += nz * 8.5 * strength;
        body.velocity.y = Math.max(body.velocity.y, 4.8 * strength);
        body.angularVelocity.x += (Math.random() - 0.5) * 1.8 * strength;
        body.angularVelocity.z += (Math.random() - 0.5) * 1.8 * strength;
      } else {
        const massScale = Math.max(0.55, Math.sqrt(body.mass / 25));
        const launch = Math.min(22, (16.5 * strength) / massScale);
        body.velocity.x += nx * launch;
        body.velocity.z += nz * launch;
        body.velocity.y = Math.max(body.velocity.y, launch * 0.68 + 3.2 * strength);
        body.angularVelocity.x += (Math.random() - 0.5) * 8.0 * strength;
        body.angularVelocity.z += (Math.random() - 0.5) * 8.0 * strength;
      }
    }

    const distToTruck = Math.hypot(
      truckBody.position.x - blastPos.x,
      truckBody.position.z - blastPos.z
    );
    const causedByPlayer = bbq.causedByPlayer || (!bbq.hitByVehicle && distToTruck < 9.0);

    // Chain-react any nearby intact gas BBQs!
    for (let i = 0; i < this.bbqs.length; i++) {
      const other = this.bbqs[i];
      if (other === bbq || other.exploded || other.pendingExplode || other.entity.isInHopper) {
        continue;
      }
      const dx = other.entity.body.position.x - blastPos.x;
      const dz = other.entity.body.position.z - blastPos.z;
      if (dx * dx + dz * dz < 8.5 * 8.5) {
        other.causedByPlayer = causedByPlayer;
        other.hitByVehicle = !causedByPlayer;
        other.pendingExplode = true;
        other.chainDelay = 0.16;
        this.pendingBbqExplosions.push(other);
      }
    }

    this.callbacks.onBbqExplode?.(blastPos, causedByPlayer);
  }

  private updateBbqs(dt: number, truckBody: CANNON.Body): void {
    // Process pending explosions safely outside Cannon collide callbacks
    for (let i = this.pendingBbqExplosions.length - 1; i >= 0; i--) {
      const bbq = this.pendingBbqExplosions[i];
      if (bbq.chainDelay > 0) {
        bbq.chainDelay -= dt;
        continue;
      }
      this.pendingBbqExplosions.splice(i, 1);
      this.detonateBbq(bbq, truckBody);
    }

    // Sync BBQ meshes + trailing smoke from recently exploded grills
    for (let i = 0; i < this.bbqs.length; i++) {
      const bbq = this.bbqs[i];
      const entity = bbq.entity;
      if (!entity.isInHopper) {
        entity.mesh.position.set(
          entity.body.position.x,
          entity.body.position.y,
          entity.body.position.z
        );
        entity.mesh.quaternion.set(
          entity.body.quaternion.x,
          entity.body.quaternion.y,
          entity.body.quaternion.z,
          entity.body.quaternion.w
        );

        if (bbq.exploded && bbq.smokeTimer > 0) {
          bbq.smokeTimer = Math.max(0, bbq.smokeTimer - dt);
          bbq.smokeAccum += dt * 3.5;
          if (bbq.smokeAccum >= 1) {
            bbq.smokeAccum -= 1;
            this.tmpVecA.set(
              entity.body.position.x + (Math.random() - 0.5) * 0.35,
              entity.body.position.y + 0.35,
              entity.body.position.z + (Math.random() - 0.5) * 0.35
            );
            this.tmpVecB.set(
              (Math.random() - 0.5) * 0.6,
              1.6 + Math.random() * 0.8,
              (Math.random() - 0.5) * 0.6
            );
            this.spawnSmokePuff(this.tmpVecA, this.tmpVecB, 1.5, 0.35, 1.25);
          }
        }
      }
    }

    // Animate pooled cartoon fireballs
    for (let i = 0; i < this.explosionPool.length; i++) {
      const exp = this.explosionPool[i];
      if (!exp.active) continue;
      exp.age += dt;
      const t = exp.age / exp.duration;
      if (t >= 1) {
        exp.active = false;
        exp.root.visible = false;
        continue;
      }

      const easeOut = 1 - Math.pow(1 - t, 3);
      const scale = 0.4 + easeOut * 3.2;
      exp.root.scale.setScalar(scale);
      exp.outerMesh.rotation.y += dt * 2.4;
      exp.midMesh.rotation.x += dt * 3.6;

      // Ground shockwave ring expands faster
      const ringScale = 0.7 + easeOut * 4.2;
      exp.ringMesh.scale.set(ringScale, ringScale, 1);

      const fade = Math.max(0, 1 - Math.pow(t, 1.5));
      exp.coreMat.opacity = Math.max(0, 1 - t * 2.2);
      exp.midMat.opacity = fade * 0.95;
      exp.outerMat.opacity = fade * 0.85;
      exp.ringMat.opacity = Math.max(0, 1 - t * 1.45);
    }

    // Animate pooled smoke puffs (instanced)
    for (let i = 0; i < this.smokePool.length; i++) {
      const p = this.smokePool[i];
      if (!p.active) continue;
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        p.active = false;
        this.smokeActiveCounts[p.matIdx] = Math.max(0, this.smokeActiveCounts[p.matIdx] - 1);
        this.smokeInstancedMeshes[p.matIdx].setMatrixAt(p.instanceIdx, this.zeroMat4);
        this.smokeDirty[p.matIdx] = true;
        continue;
      }
      p.vel.multiplyScalar(Math.exp(-1.8 * dt));
      p.vel.y += 0.9 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rot.y += dt * 0.8;
      // Billow outward, then smoothly shrink away at tail end of lifetime
      const baseScale = p.startScale + (p.endScale - p.startScale) * t;
      const tailFade = t > 0.72 ? Math.max(0.02, (1 - t) / 0.28) : 1;
      p.scale = baseScale * tailFade;
      this.writeSmokeMatrix(p);
    }
    this.flushSmokeInstances();
  }

  // =========================================================================
  // 5. Strutting "Bin Chickens" (Australian White Ibises! ~8 across suburb)
  // =========================================================================

  private createIbisRig(): IbisRig {
    const root = new THREE.Group();

    // Harmonized roughness/metalness so each animated ibis part merges into 1 draw call
    const whiteMat = flatMat(0xf8fafc, 0.78, 0.04);
    const blackMat = flatMat(0x181a1f, 0.76, 0.08);
    const legMat = flatMat(0x3f3a3a, 0.82, 0.05);
    const eyeMat = flatMat(0xfef08a, 0.68, 0.08);

    // Body center at y = 0 (feet touch y = -0.36; total height ~0.78m)
    // White oval torso facing local +Z
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), whiteMat);
    body.scale.set(0.86, 0.76, 1.32);
    body.position.set(0, 0.02, -0.02);
    root.add(body);

    // Iconic messy black tail feather tuft at -Z
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.32, 6), blackMat);
    tail.rotation.x = -Math.PI * 0.62;
    tail.position.set(0, 0.01, -0.32);
    root.add(tail);

    // Neck + bald black head + long curved black beak (pivots at chest to peck!)
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.08, 0.18);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 0.24, 6), whiteMat);
    neck.position.set(0, 0.12, 0.05);
    neck.rotation.x = 0.22;
    neckPivot.add(neck);

    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 0), blackMat);
    head.scale.set(0.88, 0.92, 1.15);
    head.position.set(0, 0.25, 0.11);
    neckPivot.add(head);

    // Tiny mischievous eyes
    for (const ex of [-0.06, 0.06]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.022), eyeMat);
      eye.position.set(ex, 0.27, 0.15);
      neckPivot.add(eye);
    }

    // Long curved black beak (two angled segments!)
    const beakUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.032, 0.22, 5), blackMat);
    beakUpper.rotation.x = Math.PI * 0.56;
    beakUpper.position.set(0, 0.22, 0.27);
    neckPivot.add(beakUpper);

    const beakTip = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.16, 5), blackMat);
    beakTip.rotation.x = Math.PI * 0.72;
    beakTip.position.set(0, 0.14, 0.4);
    neckPivot.add(beakTip);

    mergeStaticChildren(neckPivot, { castShadow: false, receiveShadow: true });
    root.add(neckPivot);

    // Flapping white wings with black tips
    const leftWingPivot = new THREE.Group();
    leftWingPivot.position.set(-0.17, 0.07, 0);
    const lWing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.28), whiteMat);
    lWing.position.set(-0.15, 0, -0.02);
    const lTip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.24), blackMat);
    lTip.position.set(-0.34, 0, -0.04);
    leftWingPivot.add(lWing, lTip);
    mergeStaticChildren(leftWingPivot, { castShadow: false, receiveShadow: true });
    leftWingPivot.rotation.z = 1.2; // folded down at rest
    root.add(leftWingPivot);

    const rightWingPivot = new THREE.Group();
    rightWingPivot.position.set(0.17, 0.07, 0);
    const rWing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.28), whiteMat);
    rWing.position.set(0.15, 0, -0.02);
    const rTip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.24), blackMat);
    rTip.position.set(0.34, 0, -0.04);
    rightWingPivot.add(rWing, rTip);
    mergeStaticChildren(rightWingPivot, { castShadow: false, receiveShadow: true });
    rightWingPivot.rotation.z = -1.2;
    root.add(rightWingPivot);

    // Skinny legs + splayed feet
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.08, -0.08, -0.02);
    const lLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.28, 5), legMat);
    lLeg.position.y = -0.14;
    const lFoot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.13), legMat);
    lFoot.position.set(0, -0.27, 0.04);
    leftLegPivot.add(lLeg, lFoot);
    mergeStaticChildren(leftLegPivot, { castShadow: false, receiveShadow: true });
    root.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.08, -0.08, -0.02);
    const rLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.28, 5), legMat);
    rLeg.position.y = -0.14;
    const rFoot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.13), legMat);
    rFoot.position.set(0, -0.27, 0.04);
    rightLegPivot.add(rLeg, rFoot);
    mergeStaticChildren(rightLegPivot, { castShadow: false, receiveShadow: true });
    root.add(rightLegPivot);

    // Merge torso + tail into 1 draw call (no shadow on tiny birds) while keeping all 5 articulated pivots intact
    mergeStaticChildren(root, {
      castShadow: false,
      receiveShadow: true,
      skip: (o) =>
        o === neckPivot ||
        o === leftWingPivot ||
        o === rightWingPivot ||
        o === leftLegPivot ||
        o === rightLegPivot,
    });

    return {
      root,
      neckPivot,
      leftWingPivot,
      rightWingPivot,
      leftLegPivot,
      rightLegPivot,
    };
  }

  private pickIbisWanderTarget(home: THREE.Vector3, out: THREE.Vector3): void {
    const a = Math.random() * Math.PI * 2;
    const r = 2.0 + Math.random() * 5.8;
    out.set(
      THREE.MathUtils.clamp(home.x + Math.cos(a) * r, -WORLD_BOUND, WORLD_BOUND),
      0.38,
      THREE.MathUtils.clamp(home.z + Math.sin(a) * r, -WORLD_BOUND, WORLD_BOUND)
    );
  }

  private spawnBinChickens(): void {
    // 8 Aussie Bin Chickens scavenging across Tip Depot, NW Park, Shops & Streets!
    const spots: [number, number][] = [
      [35.5, 90.0], // Tip Depot
      [41.5, 93.5], // Tip Depot
      [33.0, 86.2], // Tip Depot apron
      [-26.5, -24.5], // NW Park duck pond
      [-32.0, -33.0], // NW Park lawn
      [-36.0, 28.0], // SW Corner Shops sidewalk
      [84.5, 36.0], // East outer verge near spawn!
      [67.5, -20.0], // NE residential verge
    ];

    for (let i = 0; i < spots.length; i++) {
      const [ix, iz] = spots[i];
      const homePos = new THREE.Vector3(ix, 0.38, iz);
      const rig = this.createIbisRig();
      rig.root.position.copy(homePos);
      this.scene.add(rig.root);

      const body = new CANNON.Body({
        mass: 12,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.25, 0.36, 0.32)),
        position: new CANNON.Vec3(ix, 0.38, iz),
        linearDamping: 0.22,
        angularDamping: 0.45,
        allowSleep: false,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: PROP_COLLISION_MASK,
      });
      const initialYaw = (i * 1.45) % (Math.PI * 2);
      body.angularFactor.set(0, 1, 0);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), initialYaw);
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `ibis_${i}`,
        kind: 'ibis',
        label: 'Bin Chicken (Ibis)',
        body,
        mesh: rig.root,
        mass: 12,
        hopperFillValue: 6,
        cashValue: 40,
        menaceValue: 12,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.05,
      };

      const targetPos = new THREE.Vector3();
      this.pickIbisWanderTarget(homePos, targetPos);

      const record: IbisRecord = {
        entity,
        rig,
        homePos,
        targetPos,
        state: i % 2 === 0 ? 'strut' : 'peck',
        stateTimer: 1.2 + Math.random() * 2.2,
        tumbleTimer: 0,
        squawkCooldown: 0,
        hopCooldown: 0,
        animTime: i * 1.1,
        yaw: initialYaw,
      };

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.state = 'grabbed';
        body.wakeUp();
        body.angularFactor.set(1, 1, 1);
        record.squawkCooldown = 1.6;
        this.callbacks.onIbisSquawk?.(
          new THREE.Vector3(body.position.x, body.position.y, body.position.z)
        );
      };

      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        if (record.state === 'hoppered') return;
        record.state = 'tumbled';
        record.tumbleTimer = 0;
        body.wakeUp();
        body.angularFactor.set(1, 1, 1);
        if (wasYeeted) {
          this.callbacks.onIbisSquawk?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z)
          );
        }
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.state = 'hoppered';
        this.callbacks.onIbisHoppered?.(entity);
      };

      this.ibises.push(record);
      this.grabbables.push(entity);
    }
  }

  private updateBinChickens(
    dt: number,
    truckBody: CANNON.Body,
    truckPos: THREE.Vector3,
    cullDistSq: number
  ): void {
    const truckSpeed = Math.hypot(truckBody.velocity.x, truckBody.velocity.z);

    for (let i = 0; i < this.ibises.length; i++) {
      const ibis = this.ibises[i];
      const { entity, rig } = ibis;
      if (rig.root.userData.blackHoleAbsorbed) continue;
      if (ibis.state === 'hoppered' && !entity.isInHopper) {
        ibis.state = 'tumbled';
        ibis.tumbleTimer = 0;
        entity.body.angularFactor.set(1, 1, 1);
        entity.body.wakeUp();
      }
      if (ibis.state === 'hoppered' || entity.isInHopper) continue;

      const body = entity.body;
      const dxTruck = body.position.x - truckPos.x;
      const dzTruck = body.position.z - truckPos.z;
      const distSqTruck = dxTruck * dxTruck + dzTruck * dzTruck;

      if (ibis.state !== 'grabbed' && !entity.isGrabbed && distSqTruck > cullDistSq) {
        rig.root.visible = false;
        continue;
      }
      rig.root.visible = true;

      ibis.animTime += dt;
      if (ibis.squawkCooldown > 0) ibis.squawkCooldown = Math.max(0, ibis.squawkCooldown - dt);
      if (ibis.hopCooldown > 0) ibis.hopCooldown = Math.max(0, ibis.hopCooldown - dt);

      // Startle into frantic flee if truck approaches within 7m quickly (or gets very close)
      if (
        (ibis.state === 'strut' || ibis.state === 'peck') &&
        distSqTruck < 7.0 * 7.0 &&
        (truckSpeed > 2.2 || distSqTruck < 4.2 * 4.2)
      ) {
        ibis.state = 'flee';
        ibis.stateTimer = 2.6 + Math.random() * 1.0;
        if (ibis.squawkCooldown <= 0) {
          ibis.squawkCooldown = 2.4;
          this.callbacks.onIbisSquawk?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z)
          );
        }
      }

      // If launched high into the air (e.g. trampoline, hydrant, or BBQ blast), tumble & flap!
      if (
        (ibis.state === 'strut' || ibis.state === 'peck' || ibis.state === 'flee') &&
        body.position.y > 1.85
      ) {
        ibis.state = 'tumbled';
        ibis.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
      }

      if (ibis.state === 'grabbed') {
        // Flail wings & kick legs wildly while held by the hydraulic claw!
        const flap = Math.sin(ibis.animTime * 28.0) * 0.95;
        rig.leftWingPivot.rotation.z = 0.2 + flap;
        rig.rightWingPivot.rotation.z = -0.2 - flap;
        rig.neckPivot.rotation.x = -0.25 + Math.sin(ibis.animTime * 18.0) * 0.25;
        rig.leftLegPivot.rotation.x = Math.sin(ibis.animTime * 24.0) * 0.65;
        rig.rightLegPivot.rotation.x = -Math.sin(ibis.animTime * 24.0) * 0.65;
      } else if (ibis.state === 'tumbled') {
        ibis.tumbleTimer += dt;
        const flap = Math.sin(ibis.animTime * 24.0) * 0.85;
        rig.leftWingPivot.rotation.z = 0.15 + flap;
        rig.rightWingPivot.rotation.z = -0.15 - flap;
        rig.neckPivot.rotation.x = -0.15;

        const speed = Math.hypot(body.velocity.x, body.velocity.y, body.velocity.z);
        if (ibis.tumbleTimer > 1.3 && body.position.y < 0.7 && speed < 1.2) {
          // Right itself back onto its feet and scurry!
          this.tmpQuat.set(
            body.quaternion.x,
            body.quaternion.y,
            body.quaternion.z,
            body.quaternion.w
          );
          this.tmpEuler.setFromQuaternion(this.tmpQuat, 'YXZ');
          ibis.yaw = this.tmpEuler.y;
          body.angularFactor.set(0, 1, 0);
          body.angularVelocity.set(0, 0, 0);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), ibis.yaw);
          ibis.state = 'flee';
          ibis.stateTimer = 1.8;
        }
      } else if (ibis.state === 'flee') {
        ibis.stateTimer -= dt;
        const dist = Math.max(0.1, Math.sqrt(distSqTruck));
        const awayX = dxTruck / dist;
        const awayZ = dzTruck / dist;
        const desiredYaw = Math.atan2(awayX, awayZ);
        ibis.yaw = lerpAngle(ibis.yaw, desiredYaw, Math.min(1, dt * 10));

        const fleeSpeed = 5.8;
        body.velocity.x += (awayX * fleeSpeed - body.velocity.x) * Math.min(1, dt * 6.5);
        body.velocity.z += (awayZ * fleeSpeed - body.velocity.z) * Math.min(1, dt * 6.5);
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), ibis.yaw);

        // Frantic hop & wing flapping
        if (ibis.hopCooldown <= 0 && body.position.y < 0.55) {
          body.velocity.y = 3.4 + Math.random() * 0.9;
          ibis.hopCooldown = 0.42 + Math.random() * 0.25;
        }

        const flap = Math.sin(ibis.animTime * 24.0) * 0.85;
        rig.leftWingPivot.rotation.z = 0.2 + flap;
        rig.rightWingPivot.rotation.z = -0.2 - flap;
        rig.neckPivot.rotation.x = 0.18 + Math.sin(ibis.animTime * 16.0) * 0.15;
        rig.leftLegPivot.rotation.x = Math.sin(ibis.animTime * 20.0) * 0.7;
        rig.rightLegPivot.rotation.x = -Math.sin(ibis.animTime * 20.0) * 0.7;

        if (ibis.stateTimer <= 0 && distSqTruck > 8.5 * 8.5) {
          ibis.state = 'strut';
          ibis.stateTimer = 2.5;
          this.pickIbisWanderTarget(ibis.homePos, ibis.targetPos);
        }
      } else if (ibis.state === 'peck') {
        ibis.stateTimer -= dt;
        body.velocity.x *= Math.exp(-8 * dt);
        body.velocity.z *= Math.exp(-8 * dt);
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), ibis.yaw);

        // Bob head down to peck the ground!
        const peckWave = Math.max(0, Math.sin(ibis.animTime * 7.5));
        rig.neckPivot.rotation.x = 0.38 + peckWave * 0.82;
        rig.leftWingPivot.rotation.z = 1.22;
        rig.rightWingPivot.rotation.z = -1.22;
        rig.leftLegPivot.rotation.x = 0;
        rig.rightLegPivot.rotation.x = 0;

        if (ibis.stateTimer <= 0) {
          ibis.state = 'strut';
          ibis.stateTimer = 3.0 + Math.random() * 3.0;
          this.pickIbisWanderTarget(ibis.homePos, ibis.targetPos);
        }
      } else {
        // 'strut'
        ibis.stateTimer -= dt;
        const toX = ibis.targetPos.x - body.position.x;
        const toZ = ibis.targetPos.z - body.position.z;
        const dist = Math.hypot(toX, toZ);

        if (dist < 0.7 || ibis.stateTimer <= 0) {
          ibis.state = 'peck';
          ibis.stateTimer = 1.4 + Math.random() * 2.0;
        } else {
          const dirX = toX / dist;
          const dirZ = toZ / dist;
          const desiredYaw = Math.atan2(dirX, dirZ);
          ibis.yaw = lerpAngle(ibis.yaw, desiredYaw, Math.min(1, dt * 6));

          const strutSpeed = 1.85;
          body.velocity.x += (dirX * strutSpeed - body.velocity.x) * Math.min(1, dt * 5);
          body.velocity.z += (dirZ * strutSpeed - body.velocity.z) * Math.min(1, dt * 5);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), ibis.yaw);

          // Proud bin-chicken head-bobbing strut!
          const stride = Math.sin(ibis.animTime * 9.5);
          rig.leftLegPivot.rotation.x = stride * 0.55;
          rig.rightLegPivot.rotation.x = -stride * 0.55;
          rig.neckPivot.rotation.x = 0.08 + Math.abs(stride) * 0.22;
          rig.leftWingPivot.rotation.z = 1.2 + Math.sin(ibis.animTime * 4.5) * 0.04;
          rig.rightWingPivot.rotation.z = -1.2 - Math.sin(ibis.animTime * 4.5) * 0.04;
        }
      }

      // Sync physics body -> Three.js mesh
      rig.root.position.set(body.position.x, body.position.y, body.position.z);
      rig.root.quaternion.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );
    }
  }

  // =========================================================================
  // 6. Real Ocean & Pond Water Physics, Sand Traps & 4 Fleeing Pond Ducks
  // =========================================================================

  private computeOceanShoreLimitX(z: number, currentX: number): number {
    const getDepth = this.layout.getWaterDepthAt;
    const shoreStart = this.layout.ocean?.shoreX ?? 114;
    if (!getDepth) return shoreStart + 9;
    let lo = shoreStart;
    let hi = Math.max(shoreStart + 1, currentX);
    for (let iter = 0; iter < 7; iter++) {
      const mid = (lo + hi) * 0.5;
      const sample = getDepth(mid, z);
      if (sample.isOcean && sample.depth > 1.52) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return lo;
  }

  private updatePondWater(
    dt: number,
    truckBody: CANNON.Body,
    truckPos: THREE.Vector3,
    amphibiousUnlocked: boolean
  ): void {
    if (this.pondSplashCooldown > 0) {
      this.pondSplashCooldown = Math.max(0, this.pondSplashCooldown - dt);
    }
    if (this.shallowLimitCooldown > 0) {
      this.shallowLimitCooldown = Math.max(0, this.shallowLimitCooldown - dt);
    }

    // 1. Truck wading / driving through Ocean or NW Park Duck Pond
    const w = this.layout.getWaterDepthAt
      ? this.layout.getWaterDepthAt(truckPos.x, truckPos.z)
      : this.layout.isInPond(truckPos.x, truckPos.z)
        ? {
            inWater: true,
            depth: 0.7,
            surfaceY: this.layout.pondZone.waterLevel,
            floorY: -0.5,
            isOcean: false,
          }
        : undefined;

    if (w?.inWater && truckPos.y < w.surfaceY + 2.2) {
      const dragRate = w.isOcean ? 2.1 : 1.1;
      const drag = Math.exp(-dragRate * dt);
      truckBody.velocity.x *= drag;
      truckBody.velocity.z *= drag;

      // Subtle pond buoyancy / wade lift feel
      if (!w.isOcean && truckBody.position.y < 0.92) {
        truckBody.velocity.y += (0.92 - truckBody.position.y) * 5.0 * dt;
      }

      // Shallow Depth Cap when NOT amphibious (can wade halfway in to rescue swimmers, but blocked deeper!)
      if (!amphibiousUnlocked && w.isOcean && w.depth > 1.52) {
        const shoreLimitX = this.computeOceanShoreLimitX(truckPos.z, truckPos.x);
        truckBody.wakeUp();
        truckBody.velocity.x = Math.min(truckBody.velocity.x, -4.5);
        if (truckBody.position.x > shoreLimitX) {
          truckBody.position.x = shoreLimitX;
        }
        if (this.shallowLimitCooldown <= 0) {
          this.shallowLimitCooldown = 4.0;
          this.callbacks.onShallowLimitHit?.();
        }
      }

      // Full Submersible Ocean Driving when amphibiousUnlocked: continuous rising white bubbles!
      if (amphibiousUnlocked && w.isOcean && w.depth > 1.8) {
        this.tmpQuat.set(
          truckBody.quaternion.x,
          truckBody.quaternion.y,
          truckBody.quaternion.z,
          truckBody.quaternion.w
        );
        this.bubbleAccum += dt * 20;
        while (this.bubbleAccum >= 1) {
          this.bubbleAccum -= 1;
          const fromExhaust = Math.random() < 0.55;
          this.tmpVecA
            .set(fromExhaust ? -1.05 : 0, fromExhaust ? 2.3 : 2.1, fromExhaust ? -0.45 : -1.55)
            .applyQuaternion(this.tmpQuat);
          this.spawnUnderwaterBubble(
            truckBody.position.x + this.tmpVecA.x,
            truckBody.position.y + this.tmpVecA.y,
            truckBody.position.z + this.tmpVecA.z,
            w.surfaceY
          );
        }
      }

      // Wheel splash droplets & splash SFX when moving through surface water
      const speed = Math.hypot(truckBody.velocity.x, truckBody.velocity.z);
      if (speed > 1.8 && (!w.isOcean || w.depth < 2.2)) {
        this.tmpQuat.set(
          truckBody.quaternion.x,
          truckBody.quaternion.y,
          truckBody.quaternion.z,
          truckBody.quaternion.w
        );
        const wheelOffsets: ReadonlyArray<[number, number]> = [
          [-1.25, -2.0],
          [1.25, -2.0],
          [-1.25, 2.0],
          [1.25, 2.0],
        ];
        this.pondDropletAccum += dt * Math.min(34, 10 + speed * 2.2);
        while (this.pondDropletAccum >= 1) {
          this.pondDropletAccum -= 1;
          const [wx, wz] = wheelOffsets[(Math.random() * wheelOffsets.length) | 0];
          this.tmpVecA.set(wx, 0.22, wz).applyQuaternion(this.tmpQuat);
          const sx = truckBody.position.x + this.tmpVecA.x;
          const sy = Math.max(w.surfaceY + 0.08, 0.24);
          const sz = truckBody.position.z + this.tmpVecA.z;

          const outAngle = Math.random() * Math.PI * 2;
          const spray = 1.6 + Math.random() * Math.min(4.2, speed * 0.45);
          this.spawnPondSplashDroplet(
            sx + (Math.random() - 0.5) * 0.35,
            sy,
            sz + (Math.random() - 0.5) * 0.35,
            Math.cos(outAngle) * spray + truckBody.velocity.x * 0.2,
            2.6 + Math.random() * Math.min(3.5, speed * 0.32),
            Math.sin(outAngle) * spray + truckBody.velocity.z * 0.2,
            0.95
          );
        }

        if (this.pondSplashCooldown <= 0) {
          this.pondSplashCooldown = 0.45;
          this.callbacks.onWaterSplash?.(truckPos.clone());
        }
      }
    }

    // 2. Buoyancy & water damping for light dynamic bodies in BOTH the pond AND Bayside ocean
    const bodies = this.world.bodies;
    const horizDamp = Math.exp(-2.6 * dt);
    const vertDamp = Math.exp(-3.4 * dt);
    const angDamp = Math.exp(-2.4 * dt);

    for (let b = 0; b < bodies.length; b++) {
      const body = bodies[b];
      if (
        body === truckBody ||
        body.mass <= 0 ||
        body.mass >= 1500 ||
        body.position.y < -12 ||
        body.position.y > 2.2
      ) {
        continue;
      }

      const bw = this.layout.getWaterDepthAt
        ? this.layout.getWaterDepthAt(body.position.x, body.position.z)
        : this.layout.isInPond(body.position.x, body.position.z)
          ? {
              inWater: true,
              depth: 0.7,
              surfaceY: this.layout.pondZone.waterLevel,
              floorY: -0.5,
              isOcean: false,
            }
          : undefined;

      if (!bw?.inWater) continue;

      const waveBob = bw.isOcean ? Math.sin(this.elapsed * 2.8 + body.id * 0.7) * 0.08 : 0;
      const floatY = bw.isOcean ? bw.surfaceY + 0.18 + waveBob : 0.75;

      if (body.position.y < floatY) {
        body.wakeUp();
        body.velocity.y += (floatY - body.position.y) * 24 * dt;
        body.velocity.x *= horizDamp;
        body.velocity.z *= horizDamp;
        body.velocity.y *= vertDamp;
        body.angularVelocity.x *= angDamp;
        body.angularVelocity.y *= angDamp;
        body.angularVelocity.z *= angDamp;
      }
    }
  }

  private updateSandTraps(
    dt: number,
    truckBody: CANNON.Body,
    truckPos: THREE.Vector3
  ): void {
    if (this.sandTrapCooldown > 0) {
      this.sandTrapCooldown = Math.max(0, this.sandTrapCooldown - dt);
    }

    if (this.layout.isInSandTrap?.(truckPos.x, truckPos.z) && truckPos.y < 1.8) {
      const speed = Math.hypot(truckBody.velocity.x, truckBody.velocity.z);
      if (speed > 2.5) {
        const sandDrag = Math.exp(-2.6 * dt);
        truckBody.velocity.x *= sandDrag;
        truckBody.velocity.z *= sandDrag;

        // Golden sand spray puffs kicking up behind rear tyres!
        this.tmpQuat.set(
          truckBody.quaternion.x,
          truckBody.quaternion.y,
          truckBody.quaternion.z,
          truckBody.quaternion.w
        );
        this.sandPuffAccum += dt * Math.min(26, 8 + speed * 1.8);
        while (this.sandPuffAccum >= 1) {
          this.sandPuffAccum -= 1;
          const sideX = Math.random() < 0.5 ? -1.2 : 1.2;
          this.tmpVecA.set(sideX, 0.25, 2.0).applyQuaternion(this.tmpQuat);
          this.spawnSandPuff(
            truckBody.position.x + this.tmpVecA.x + (Math.random() - 0.5) * 0.4,
            0.22,
            truckBody.position.z + this.tmpVecA.z + (Math.random() - 0.5) * 0.4,
            -truckBody.velocity.x * 0.25 + (Math.random() - 0.5) * 2.2,
            1.6 + Math.random() * 1.9,
            -truckBody.velocity.z * 0.25 + (Math.random() - 0.5) * 2.2
          );
        }

        if (this.sandTrapCooldown <= 0) {
          this.sandTrapCooldown = 2.5;
          this.callbacks.onSandTrapSlow?.();
        }
      }
    }

    // Update golden sand puffs (instanced)
    for (let i = 0; i < this.sandPuffs.length; i++) {
      const p = this.sandPuffs[i];
      if (!p.active) continue;
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        p.active = false;
        this.sandPuffActiveCount = Math.max(0, this.sandPuffActiveCount - 1);
        this.sandPuffInstancedMesh.setMatrixAt(p.instanceIdx, this.zeroMat4);
        this.sandPuffDirty = true;
        continue;
      }
      p.vel.y -= 5.2 * dt;
      p.vel.x *= Math.exp(-2.2 * dt);
      p.vel.z *= Math.exp(-2.2 * dt);
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.12) p.pos.y = 0.12;
      p.rot.y += dt * 1.6;
      const baseScale = p.startScale + (p.endScale - p.startScale) * t;
      const fade = t > 0.65 ? Math.max(0.02, (1 - t) / 0.35) : 1;
      p.scale = baseScale * fade;
      this.writeSandPuffMatrix(p);
    }
    this.flushSandPuffInstances();
  }

  private createDuckRig(): DuckRig {
    const root = new THREE.Group();

    // Harmonized roughness/metalness so each articulated duck piece merges into 1 draw call
    const yellowMat = flatMat(0xffd166, 0.58, 0.04);
    const brightYellowMat = flatMat(0xfde047, 0.56, 0.04);
    const billMat = flatMat(0xf77f00, 0.55, 0.06);
    const eyeMat = flatMat(0x14171f, 0.45, 0.1);

    // Cute rounded yellow duck body facing local +Z
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), yellowMat);
    body.scale.set(0.95, 0.76, 1.28);
    body.position.set(0, 0.0, -0.02);
    root.add(body);

    // Upturned tail tuft at -Z
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 5), brightYellowMat);
    tail.rotation.x = -Math.PI * 0.32;
    tail.position.set(0, 0.09, -0.26);
    root.add(tail);

    // Rounded yellow head + flat orange bill + dark eyes
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.12, 0.16);

    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.14, 1), brightYellowMat);
    head.position.set(0, 0.12, 0.04);
    headPivot.add(head);

    const bill = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.055, 0.16), billMat);
    bill.position.set(0, 0.09, 0.19);
    headPivot.add(bill);

    for (const ex of [-0.085, 0.085]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.03), eyeMat);
      eye.position.set(ex, 0.15, 0.12);
      headPivot.add(eye);
    }

    mergeStaticChildren(headPivot, { castShadow: false, receiveShadow: true });
    root.add(headPivot);

    // Tiny flapping yellow wings
    const leftWingPivot = new THREE.Group();
    leftWingPivot.position.set(-0.19, 0.04, -0.02);
    const lWing = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.055, 0.24), brightYellowMat);
    lWing.position.set(-0.1, 0, -0.02);
    lWing.castShadow = false;
    lWing.receiveShadow = true;
    leftWingPivot.add(lWing);
    mergeStaticChildren(leftWingPivot, { castShadow: false, receiveShadow: true });
    leftWingPivot.rotation.z = 1.15;
    root.add(leftWingPivot);

    const rightWingPivot = new THREE.Group();
    rightWingPivot.position.set(0.19, 0.04, -0.02);
    const rWing = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.055, 0.24), brightYellowMat);
    rWing.position.set(0.1, 0, -0.02);
    rWing.castShadow = false;
    rWing.receiveShadow = true;
    rightWingPivot.add(rWing);
    mergeStaticChildren(rightWingPivot, { castShadow: false, receiveShadow: true });
    rightWingPivot.rotation.z = -1.15;
    root.add(rightWingPivot);

    // Orange webbed feet
    const leftFootPivot = new THREE.Group();
    leftFootPivot.position.set(-0.09, -0.11, -0.02);
    const lLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 5), billMat);
    lLeg.position.y = -0.06;
    const lWeb = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.13), billMat);
    lWeb.position.set(0, -0.12, 0.03);
    leftFootPivot.add(lLeg, lWeb);
    mergeStaticChildren(leftFootPivot, { castShadow: false, receiveShadow: true });
    root.add(leftFootPivot);

    const rightFootPivot = new THREE.Group();
    rightFootPivot.position.set(0.09, -0.11, -0.02);
    const rLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 5), billMat);
    rLeg.position.y = -0.06;
    const rWeb = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.13), billMat);
    rWeb.position.set(0, -0.12, 0.03);
    rightFootPivot.add(rLeg, rWeb);
    mergeStaticChildren(rightFootPivot, { castShadow: false, receiveShadow: true });
    root.add(rightFootPivot);

    mergeStaticChildren(root, {
      castShadow: false,
      receiveShadow: true,
      skip: (o) =>
        o === headPivot ||
        o === leftWingPivot ||
        o === rightWingPivot ||
        o === leftFootPivot ||
        o === rightFootPivot,
    });

    return {
      root,
      headPivot,
      leftWingPivot,
      rightWingPivot,
      leftFootPivot,
      rightFootPivot,
    };
  }

  private pickDuckPondTarget(out: THREE.Vector3): void {
    const pond = this.layout.pondZone;
    const angle = Math.random() * Math.PI * 2;
    const r = 0.2 + Math.random() * 0.56;
    out.set(
      pond.center.x + Math.cos(angle) * pond.radiusX * r,
      0.35,
      pond.center.z + Math.sin(angle) * pond.radiusZ * r
    );
  }

  private spawnPondDucks(): void {
    const pondCenter = this.layout.pondZone.center;
    const offsets: ReadonlyArray<[number, number]> = [
      [-3.1, -1.6],
      [2.8, -1.8],
      [-1.7, 2.3],
      [2.4, 1.9],
    ];

    for (let i = 0; i < offsets.length; i++) {
      const [ox, oz] = offsets[i];
      const spawnX = pondCenter.x + ox;
      const spawnZ = pondCenter.z + oz;
      const rig = this.createDuckRig();
      rig.root.position.set(spawnX, 0.35, spawnZ);
      this.scene.add(rig.root);

      const body = new CANNON.Body({
        mass: 8,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.24, 0.24, 0.3)),
        position: new CANNON.Vec3(spawnX, 0.35, spawnZ),
        linearDamping: 0.24,
        angularDamping: 0.45,
        allowSleep: false,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: PROP_COLLISION_MASK,
      });
      const initialYaw = (i * 1.57) % (Math.PI * 2);
      body.angularFactor.set(0, 1, 0);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), initialYaw);
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `duck_${i}`,
        kind: 'duck',
        label: 'Pond Duck',
        body,
        mesh: rig.root,
        mass: 8,
        hopperFillValue: 4,
        cashValue: 0,
        menaceValue: 8,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.04,
      };

      const targetPos = new THREE.Vector3();
      this.pickDuckPondTarget(targetPos);

      const record: DuckRecord = {
        entity,
        rig,
        targetPos,
        state: 'paddle',
        stateTimer: 2.0 + Math.random() * 2.5,
        tumbleTimer: 0,
        quackCooldown: 0,
        hopCooldown: 0,
        splashAccum: 0,
        animTime: i * 1.3,
        yaw: initialYaw,
      };

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.state = 'grabbed';
        body.wakeUp();
        body.angularFactor.set(1, 1, 1);
        record.quackCooldown = 1.4;
        this.callbacks.onDuckQuack?.(
          new THREE.Vector3(body.position.x, body.position.y, body.position.z)
        );
      };

      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        if (record.state === 'hoppered') return;
        record.state = 'tumbled';
        record.tumbleTimer = 0;
        body.wakeUp();
        body.angularFactor.set(1, 1, 1);
        if (wasYeeted) {
          this.callbacks.onDuckQuack?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z)
          );
        }
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.state = 'hoppered';
        this.callbacks.onDuckHoppered?.(entity);
      };

      this.ducks.push(record);
      this.grabbables.push(entity);
    }
  }

  private updatePondDucks(
    dt: number,
    _truckBody: CANNON.Body,
    truckPos: THREE.Vector3,
    cullDistSq: number
  ): void {
    for (let i = 0; i < this.ducks.length; i++) {
      const duck = this.ducks[i];
      const { entity, rig } = duck;
      if (rig.root.userData.blackHoleAbsorbed) continue;
      if (duck.state === 'hoppered' && !entity.isInHopper) {
        duck.state = 'tumbled';
        duck.tumbleTimer = 0;
        entity.body.angularFactor.set(1, 1, 1);
        entity.body.wakeUp();
      }
      if (duck.state === 'hoppered' || entity.isInHopper) continue;

      const body = entity.body;
      const dxTruck = body.position.x - truckPos.x;
      const dzTruck = body.position.z - truckPos.z;
      const distSqTruck = dxTruck * dxTruck + dzTruck * dzTruck;

      if (duck.state !== 'grabbed' && !entity.isGrabbed && distSqTruck > cullDistSq) {
        rig.root.visible = false;
        continue;
      }
      rig.root.visible = true;

      duck.animTime += dt;
      if (duck.quackCooldown > 0) duck.quackCooldown = Math.max(0, duck.quackCooldown - dt);
      if (duck.hopCooldown > 0) duck.hopCooldown = Math.max(0, duck.hopCooldown - dt);

      const inPond = this.layout.isInPond(body.position.x, body.position.z);

      // Retreat frantically when truck approaches within 13m!
      if (duck.state === 'paddle' && distSqTruck < 13.0 * 13.0) {
        duck.state = 'flee';
        duck.stateTimer = 2.8 + Math.random() * 1.2;
        if (duck.quackCooldown <= 0) {
          duck.quackCooldown = 2.0 + Math.random() * 0.6;
          this.callbacks.onDuckQuack?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z)
          );
        }
      }

      // If launched high into the air, tumble & flap!
      if ((duck.state === 'paddle' || duck.state === 'flee') && body.position.y > 1.75) {
        duck.state = 'tumbled';
        duck.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
      }

      if (duck.state === 'grabbed') {
        const flap = Math.sin(duck.animTime * 30.0) * 1.05;
        rig.leftWingPivot.rotation.z = 0.15 + flap;
        rig.rightWingPivot.rotation.z = -0.15 - flap;
        rig.headPivot.rotation.x = -0.2 + Math.sin(duck.animTime * 20.0) * 0.22;
        rig.leftFootPivot.rotation.x = Math.sin(duck.animTime * 26.0) * 0.75;
        rig.rightFootPivot.rotation.x = -Math.sin(duck.animTime * 26.0) * 0.75;

        if (duck.quackCooldown <= 0) {
          duck.quackCooldown = 1.7 + Math.random() * 0.5;
          this.callbacks.onDuckQuack?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z)
          );
        }
      } else if (duck.state === 'tumbled') {
        duck.tumbleTimer += dt;
        const flap = Math.sin(duck.animTime * 26.0) * 0.9;
        rig.leftWingPivot.rotation.z = 0.15 + flap;
        rig.rightWingPivot.rotation.z = -0.15 - flap;
        rig.headPivot.rotation.x = -0.12;

        const speed = Math.hypot(body.velocity.x, body.velocity.y, body.velocity.z);
        if (duck.tumbleTimer > 1.15 && body.position.y < 0.85 && speed < 1.5) {
          this.tmpQuat.set(
            body.quaternion.x,
            body.quaternion.y,
            body.quaternion.z,
            body.quaternion.w
          );
          this.tmpEuler.setFromQuaternion(this.tmpQuat, 'YXZ');
          duck.yaw = this.tmpEuler.y;
          body.angularFactor.set(0, 1, 0);
          body.angularVelocity.set(0, 0, 0);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), duck.yaw);
          duck.state = distSqTruck < 14.0 * 14.0 ? 'flee' : 'paddle';
          duck.stateTimer = 2.0;
          this.pickDuckPondTarget(duck.targetPos);
        }
      } else if (duck.state === 'flee') {
        duck.stateTimer -= dt;
        const dist = Math.max(0.1, Math.sqrt(distSqTruck));
        const awayX = dxTruck / dist;
        const awayZ = dzTruck / dist;
        const desiredYaw = Math.atan2(awayX, awayZ);
        duck.yaw = lerpAngle(duck.yaw, desiredYaw, Math.min(1, dt * 11));

        // Fast frantic paddling across pond or waddling/flapping onto far bank
        const fleeSpeed = inPond ? 6.4 : 5.4;
        body.velocity.x += (awayX * fleeSpeed - body.velocity.x) * Math.min(1, dt * 7.5);
        body.velocity.z += (awayZ * fleeSpeed - body.velocity.z) * Math.min(1, dt * 7.5);
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), duck.yaw);

        // Frantic hops & splashes while fleeing!
        if (duck.hopCooldown <= 0 && body.position.y < 0.65) {
          body.velocity.y = 3.1 + Math.random() * 0.9;
          duck.hopCooldown = 0.38 + Math.random() * 0.25;
        }
        if (inPond) {
          duck.splashAccum += dt * 9.0;
          if (duck.splashAccum >= 1) {
            duck.splashAccum -= 1;
            this.spawnPondSplashDroplet(
              body.position.x + (Math.random() - 0.5) * 0.3,
              this.layout.pondZone.waterLevel + 0.06,
              body.position.z + (Math.random() - 0.5) * 0.3,
              (Math.random() - 0.5) * 1.8,
              1.9 + Math.random() * 1.2,
              (Math.random() - 0.5) * 1.8,
              0.58
            );
          }
        }
        if (duck.quackCooldown <= 0 && distSqTruck < 14.5 * 14.5) {
          duck.quackCooldown = 2.1 + Math.random() * 0.8;
          this.callbacks.onDuckQuack?.(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z)
          );
        }

        const flap = Math.sin(duck.animTime * 28.0) * 0.98;
        rig.leftWingPivot.rotation.z = 0.15 + flap;
        rig.rightWingPivot.rotation.z = -0.15 - flap;
        rig.headPivot.rotation.x = 0.16 + Math.sin(duck.animTime * 18.0) * 0.14;
        rig.leftFootPivot.rotation.x = Math.sin(duck.animTime * 24.0) * 0.72;
        rig.rightFootPivot.rotation.x = -Math.sin(duck.animTime * 24.0) * 0.72;

        if (duck.stateTimer <= 0 && distSqTruck > 14.5 * 14.5) {
          duck.state = 'paddle';
          duck.stateTimer = 3.0 + Math.random() * 2.5;
          this.pickDuckPondTarget(duck.targetPos);
        }
      } else {
        // Calm 'paddle' state: gently bob & cruise around the pond (or waddle back in if on bank)
        duck.stateTimer -= dt;
        const toX = duck.targetPos.x - body.position.x;
        const toZ = duck.targetPos.z - body.position.z;
        const dist = Math.hypot(toX, toZ);

        if (dist < 0.75 || duck.stateTimer <= 0) {
          duck.stateTimer = 2.5 + Math.random() * 3.0;
          this.pickDuckPondTarget(duck.targetPos);
        } else {
          const dirX = toX / dist;
          const dirZ = toZ / dist;
          const desiredYaw = Math.atan2(dirX, dirZ);
          duck.yaw = lerpAngle(duck.yaw, desiredYaw, Math.min(1, dt * 4.5));

          const cruiseSpeed = inPond ? 1.55 : 2.1;
          body.velocity.x += (dirX * cruiseSpeed - body.velocity.x) * Math.min(1, dt * 4.2);
          body.velocity.z += (dirZ * cruiseSpeed - body.velocity.z) * Math.min(1, dt * 4.2);
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), duck.yaw);
        }

        // Relaxed paddling feet, folded wings & gentle head bob
        const paddle = Math.sin(duck.animTime * 6.5);
        rig.leftFootPivot.rotation.x = paddle * 0.45;
        rig.rightFootPivot.rotation.x = -paddle * 0.45;
        rig.headPivot.rotation.x = 0.06 + Math.sin(duck.animTime * 3.6) * 0.1;
        rig.leftWingPivot.rotation.z = 1.15 + Math.sin(duck.animTime * 3.2) * 0.04;
        rig.rightWingPivot.rotation.z = -1.15 - Math.sin(duck.animTime * 3.2) * 0.04;
      }

      // Sync physics body -> Three.js mesh (with subtle water bob when calmly floating in pond)
      const calmBob =
        inPond && duck.state === 'paddle' ? Math.sin(duck.animTime * 4.2 + i) * 0.035 : 0;
      rig.root.position.set(body.position.x, body.position.y + calmBob, body.position.z);
      rig.root.quaternion.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );
    }
  }

  // =========================================================================
  // 7. Bayside Beach Sunbathers (6) & Surfboards (6)
  // =========================================================================

  private isNearLifeguardZone(x: number, z: number): boolean {
    const lg = this.layout.lifeguardZone;
    if (!lg) return false;
    const dx = x - lg.center.x;
    const dz = z - lg.center.z;
    const minDist = lg.radius + 3.5;
    return dx * dx + dz * dz < minDist * minDist;
  }

  private createBeachTowelMesh(primaryColor: number, stripeColor: number): THREE.Group {
    const g = new THREE.Group();
    const baseMat = flatMat(primaryColor, 0.9, 0.02);
    const stripeMat = flatMat(stripeColor, 0.9, 0.02);

    const towel = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.03, 2.2), baseMat);
    towel.position.y = 0.02;
    g.add(towel);

    for (const sz of [-0.72, 0, 0.72]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.034, 0.24), stripeMat);
      stripe.position.set(0, 0.022, sz);
      g.add(stripe);
    }

    mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    return g;
  }

  private createSunbatherRig(
    swimColor: number,
    skinColor: number,
    hairColor: number
  ): SunbatherRig {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    // Lounging horizontally on their back along local Z (head at -Z, feet at +Z)
    bodyGroup.rotation.x = -Math.PI / 2;
    root.add(bodyGroup);

    // Harmonized roughness/metalness so each articulated sub-group merges into 1 draw call (castShadow: false)
    const swimMat = flatMat(swimColor, 0.72, 0.05);
    const skinMat = flatMat(skinColor, 0.74, 0.04);
    const hairMat = flatMat(hairColor, 0.82, 0.04);
    const shadesMat = flatMat(0x0f172a, 0.68, 0.1);

    // Swimwear torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.54, 0.22), swimMat);
    torso.position.y = 0.08;
    bodyGroup.add(torso);

    const midSkin = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.16, 0.225), skinMat);
    midSkin.position.y = 0.04;
    bodyGroup.add(midSkin);

    // Head + dark sunglasses (merged into 1 mesh)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.52, 0.02);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 1), skinMat);
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hairMat
    );
    hair.position.set(0, 0.03, -0.02);
    const shades = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.065, 0.06), shadesMat);
    shades.position.set(0, 0.03, 0.18);
    headGroup.add(head, hair, shades);
    mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
    bodyGroup.add(headGroup);

    // Arms (1 mesh each, no shadow)
    const makeArm = (sideX: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sideX * 0.26, 0.28, 0);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.48, 0.11), skinMat);
      arm.position.y = -0.22;
      arm.castShadow = false;
      arm.receiveShadow = true;
      pivot.add(arm);
      return pivot;
    };
    const leftArmPivot = makeArm(-1);
    const rightArmPivot = makeArm(1);
    bodyGroup.add(leftArmPivot, rightArmPivot);

    // Legs (swim shorts + sun-tanned legs merged into 1 mesh per leg)
    const makeLeg = (sideX: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(sideX * 0.12, -0.2, 0);
      const shortSeg = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.18, 0.15), swimMat);
      shortSeg.position.y = -0.08;
      const lower = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.42, 0.115), skinMat);
      lower.position.y = -0.36;
      pivot.add(shortSeg, lower);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
      return pivot;
    };
    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);
    bodyGroup.add(leftLegPivot, rightLegPivot);

    // Merge torso + midSkin into 1 mesh while preserving articulated pivots
    mergeStaticChildren(bodyGroup, {
      castShadow: false,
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
      bodyGroup,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
    };
  }

  private spawnBeachSunbathers(): void {
    const spots: ReadonlyArray<{
      x: number;
      z: number;
      yaw: number;
      towelA: number;
      towelB: number;
      swim: number;
      skin: number;
      hair: number;
    }> = [
      { x: 99.5, z: -52, yaw: 0.15, towelA: 0xff595e, towelB: 0xffffff, swim: 0x06b6d4, skin: 0xf4c29f, hair: 0x5c3a21 },
      { x: 103.5, z: -30, yaw: -0.2, towelA: 0x06b6d4, towelB: 0xfef08a, swim: 0xec4899, skin: 0xffd7ba, hair: 0xb45309 },
      { x: 98.0, z: -12, yaw: 0.08, towelA: 0xfacc15, towelB: 0xf97316, swim: 0x2563eb, skin: 0xe2a882, hair: 0x1f2937 },
      { x: 104.0, z: 14, yaw: -0.14, towelA: 0xa855f7, towelB: 0xf8fafc, swim: 0x22c55e, skin: 0xd49a6a, hair: 0x2b2118 },
      { x: 100.5, z: 34, yaw: 0.22, towelA: 0x10b981, towelB: 0xfde047, swim: 0xf43f5e, skin: 0xf5cba7, hair: 0x8d5524 },
      { x: 97.5, z: 54, yaw: -0.12, towelA: 0x3b8ea5, towelB: 0xff924c, swim: 0xfacc15, skin: 0xffd8be, hair: 0x3b2314 },
    ];

    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      let sx = s.x;
      let sz = s.z;
      if (this.isNearLifeguardZone(sx, sz)) {
        sz += sz >= 0 ? 11 : -11;
      }

      // Lay colorful beach towel on the golden sand underneath
      const towel = this.createBeachTowelMesh(s.towelA, s.towelB);
      towel.position.set(sx, 0, sz);
      towel.rotation.y = s.yaw;
      this.scene.add(towel);

      const rig = this.createSunbatherRig(s.swim, s.skin, s.hair);
      rig.root.position.set(sx, 0.22, sz);
      rig.root.rotation.y = s.yaw;
      this.scene.add(rig.root);

      const body = new CANNON.Body({
        mass: 56,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.32, 0.2, 0.78)),
        position: new CANNON.Vec3(sx, 0.22, sz),
        linearDamping: 0.35,
        angularDamping: 0.45,
        allowSleep: true,
        sleepSpeedLimit: 0.15,
        sleepTimeLimit: 0.6,
        collisionFilterGroup: COLLISION_GROUPS.LOCAL,
        collisionFilterMask: PROP_COLLISION_MASK,
      });
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), s.yaw);
      body.sleep();
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `sunbather_${i}`,
        kind: 'sunbather',
        label: 'Beach Sunbather',
        body,
        mesh: rig.root,
        mass: 56,
        hopperFillValue: 12,
        cashValue: 45,
        menaceValue: 18,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.08,
      };

      const record: SunbatherRecord = {
        entity,
        rig,
        state: 'lounging',
        animTime: i * 1.15,
      };

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.state = 'grabbed';
        body.wakeUp();
      };

      entity.onGrabEnd = () => {
        entity.isGrabbed = false;
        if (record.state === 'hoppered') return;
        record.state = 'tumbled';
        body.wakeUp();
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        record.state = 'hoppered';
      };

      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (record.state !== 'lounging') return;
        const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
        if (!hitByTruck) return;
        const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        if (impact > 2.2) {
          record.state = 'tumbled';
        }
      });

      this.sunbathers.push(record);
      this.grabbables.push(entity);
    }
  }

  private createSurfboardMesh(
    baseColor: number,
    stripeColor: number,
    finColor: number
  ): THREE.Group {
    const root = new THREE.Group();
    const baseMat = flatMat(baseColor, 0.35, 0.14);
    const stripeMat = flatMat(stripeColor, 0.35, 0.14);
    const finMat = flatMat(finColor, 0.4, 0.16);

    // Tall sleek low-poly surfboard stuck upright (bottom at y ≈ -1.0, nose at y ≈ +1.05)
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.52, 1.5, 0.09), baseMat);
    deck.position.y = -0.1;
    root.add(deck);

    // Pointed tapered surfboard nose at top
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.62, 4), baseMat);
    nose.rotation.y = Math.PI / 4;
    nose.scale.set(1.25, 1, 0.24);
    nose.position.y = 0.94;
    root.add(nose);

    // Tapered tail block at bottom
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.085), baseMat);
    tail.position.y = -0.94;
    root.add(tail);

    // Racing center stripe + dual cross bands
    const centerStripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.72, 0.102), stripeMat);
    centerStripe.position.y = 0.02;
    root.add(centerStripe);

    const bandTop = new THREE.Mesh(new THREE.BoxGeometry(0.53, 0.14, 0.104), stripeMat);
    bandTop.position.y = 0.36;
    root.add(bandTop);

    const bandBot = new THREE.Mesh(new THREE.BoxGeometry(0.51, 0.12, 0.104), stripeMat);
    bandBot.position.y = -0.42;
    root.add(bandBot);

    // Shark fin protruding from rear face near tail (-Z)
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.28, 3), finMat);
    fin.rotation.x = -Math.PI * 0.42;
    fin.scale.set(0.25, 1, 1);
    fin.position.set(0, -0.68, -0.14);
    root.add(fin);

    mergeStaticChildren(root, { castShadow: false, receiveShadow: true });
    return root;
  }

  private spawnBeachSurfboards(): void {
    const specs: ReadonlyArray<{
      x: number;
      z: number;
      yaw: number;
      tiltZ: number;
      base: number;
      stripe: number;
      fin: number;
    }> = [
      { x: 105.5, z: -44, yaw: 0.4, tiltZ: 0.12, base: 0x06b6d4, stripe: 0xfacc15, fin: 0x0f172a },
      { x: 98.5, z: -22, yaw: -0.5, tiltZ: -0.1, base: 0xff595e, stripe: 0xffffff, fin: 0x1d4ed8 },
      { x: 106.0, z: 2, yaw: 0.25, tiltZ: 0.14, base: 0xf97316, stripe: 0xfef08a, fin: 0x111827 },
      { x: 99.0, z: 24, yaw: -0.35, tiltZ: -0.12, base: 0x84cc16, stripe: 0x1e3a8a, fin: 0xf43f5e },
      { x: 105.0, z: 44, yaw: 0.6, tiltZ: 0.1, base: 0x38bdf8, stripe: 0xff6b6b, fin: 0x0f172a },
      { x: 102.0, z: -60, yaw: -0.25, tiltZ: 0.11, base: 0xec4899, stripe: 0xfde047, fin: 0x1f2937 },
    ];

    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      let sx = s.x;
      let sz = s.z;
      if (this.isNearLifeguardZone(sx, sz)) {
        sz += sz >= 0 ? 11 : -11;
      }

      const mesh = this.createSurfboardMesh(s.base, s.stripe, s.fin);
      const euler = new THREE.Euler(0, s.yaw, s.tiltZ, 'YXZ');
      const quat = new THREE.Quaternion().setFromEuler(euler);
      mesh.position.set(sx, 0.96, sz);
      mesh.quaternion.copy(quat);
      this.scene.add(mesh);

      const body = new CANNON.Body({
        mass: 16,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.28, 0.98, 0.08)),
        position: new CANNON.Vec3(sx, 0.96, sz),
        linearDamping: 0.18,
        angularDamping: 0.3,
        allowSleep: true,
        sleepSpeedLimit: 0.15,
        sleepTimeLimit: 0.6,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: PROP_COLLISION_MASK,
      });
      body.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      body.sleep();
      this.world.addBody(body);

      const entity: GrabbableEntity = {
        id: `surfboard_${i}`,
        kind: 'surfboard',
        label: 'Surfboard',
        body,
        mesh,
        mass: 16,
        hopperFillValue: 9,
        cashValue: 35,
        menaceValue: 10,
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.1,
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
      };

      this.surfboards.push({ entity });
      this.grabbables.push(entity);
    }
  }

  private updateBeachExtras(
    dt: number,
    truckPos: THREE.Vector3,
    cullDistSq: number
  ): void {
    for (let i = 0; i < this.sunbathers.length; i++) {
      const sb = this.sunbathers[i];
      const { entity, rig } = sb;
      if (rig.root.userData.blackHoleAbsorbed) continue;
      if (sb.state === 'hoppered' && !entity.isInHopper) {
        sb.state = 'tumbled';
        entity.body.angularFactor.set(1, 1, 1);
        entity.body.wakeUp();
      }
      if (sb.state === 'hoppered' || entity.isInHopper) continue;

      const dx = entity.body.position.x - truckPos.x;
      const dz = entity.body.position.z - truckPos.z;
      if (sb.state !== 'grabbed' && !entity.isGrabbed && dx * dx + dz * dz > cullDistSq) {
        rig.root.visible = false;
        continue;
      }
      rig.root.visible = true;

      sb.animTime += dt;

      if (sb.state === 'grabbed') {
        // Flail arms & legs frantically while hoisted by the hydraulic claw!
        const t = sb.animTime * 22;
        rig.bodyGroup.rotation.x = 0;
        rig.leftArmPivot.rotation.x = -2.3 + Math.sin(t) * 0.95;
        rig.rightArmPivot.rotation.x = -2.3 + Math.cos(t * 1.08) * 0.95;
        rig.leftArmPivot.rotation.z = -0.6;
        rig.rightArmPivot.rotation.z = 0.6;
        rig.leftLegPivot.rotation.x = Math.sin(t * 1.1) * 0.9;
        rig.rightLegPivot.rotation.x = -Math.sin(t * 1.1) * 0.9;
        rig.headGroup.rotation.y = Math.sin(t * 0.7) * 0.35;
      } else if (sb.state === 'tumbled') {
        const t = sb.animTime * 11;
        rig.bodyGroup.rotation.x = -Math.PI / 2;
        rig.leftArmPivot.rotation.x = -0.8 + Math.sin(t) * 0.55;
        rig.rightArmPivot.rotation.x = -0.8 + Math.cos(t) * 0.55;
        rig.leftArmPivot.rotation.z = -0.4;
        rig.rightArmPivot.rotation.z = 0.4;
        rig.leftLegPivot.rotation.x = Math.sin(t) * 0.45;
        rig.rightLegPivot.rotation.x = -Math.sin(t) * 0.45;
      } else {
        // Calm lounging pose on the sunny beach towel
        rig.bodyGroup.rotation.x = -Math.PI / 2;
        rig.leftArmPivot.rotation.x = -2.7;
        rig.rightArmPivot.rotation.x = -2.7;
        rig.leftArmPivot.rotation.z = -0.35;
        rig.rightArmPivot.rotation.z = 0.35;
        rig.leftLegPivot.rotation.x = Math.sin(sb.animTime * 1.4) * 0.08;
        rig.rightLegPivot.rotation.x = -Math.sin(sb.animTime * 1.4) * 0.08;
        rig.headGroup.rotation.y = Math.sin(sb.animTime * 0.9) * 0.14;
      }

      rig.root.position.set(
        entity.body.position.x,
        entity.body.position.y,
        entity.body.position.z
      );
      rig.root.quaternion.set(
        entity.body.quaternion.x,
        entity.body.quaternion.y,
        entity.body.quaternion.z,
        entity.body.quaternion.w
      );
    }

    for (let i = 0; i < this.surfboards.length; i++) {
      const entity = this.surfboards[i].entity;
      if (entity.isInHopper) continue;
      entity.mesh.position.set(
        entity.body.position.x,
        entity.body.position.y,
        entity.body.position.z
      );
      entity.mesh.quaternion.set(
        entity.body.quaternion.x,
        entity.body.quaternion.y,
        entity.body.quaternion.z,
        entity.body.quaternion.w
      );
    }
  }

  // =========================================================================
  // Master Update Loop
  // =========================================================================

  public update(
    dt: number,
    truckBody: CANNON.Body,
    truckPos: THREE.Vector3,
    amphibiousUnlocked = false,
    cullDist = 125
  ): void {
    const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsed += clampedDt;
    const cullDistSq = cullDist * cullDist;

    this.updatePondWater(clampedDt, truckBody, truckPos, amphibiousUnlocked);
    this.updateSandTraps(clampedDt, truckBody, truckPos);
    this.updatePondDucks(clampedDt, truckBody, truckPos, cullDistSq);
    this.updateHydrants(clampedDt, truckBody, truckPos);
    this.updateTrampolines(clampedDt, truckBody, truckPos);
    this.updateBbqs(clampedDt, truckBody);
    this.updateBinChickens(clampedDt, truckBody, truckPos, cullDistSq);
    if (this.sunbathers.length > 0 || this.surfboards.length > 0) {
      this.updateBeachExtras(clampedDt, truckPos, cullDistSq);
    }
  }
}
