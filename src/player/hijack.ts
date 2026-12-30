import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type TruckInputState,
  type TruckTelemetry,
  type VehicleHornStyle,
} from '../types';
import type { HijackableVehicleHandle } from '../world/traffic';

export interface BorrowedVehicleTelemetry extends TruckTelemetry {
  isPolice: boolean;
  sirenOn: boolean;
  vehicleLabel: string;
  hp: number;
  maxHp: number;
}

export interface BorrowedVehicleCallbacks {
  onBloodyTireMark?: (pos: THREE.Vector3, yaw: number) => void;
  onVehicleDamaged?: (damage: number, hp: number, maxHp: number, source: string) => void;
  onVehicleDestroyed?: (label: string, exitPos: THREE.Vector3) => void;
}

interface CarCollideEventLike {
  body: CANNON.Body;
  contact?: CANNON.ContactEquation;
}

interface CarSmokeParticle {
  mesh: THREE.Mesh;
  active: boolean;
  isSpark: boolean;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
}

const CAR_CENTER_Y = 0.72;
const CAR_SMOKE_POOL_SIZE = 12;
const CAR_CRASH_IMPACT_THRESHOLD = 7.0;
const MAX_REVERSE_SPEED = 8.5;
const BOOST_SPEED_BONUS = 7.5;
const BOOST_ACCEL = 23.5;
const BOOST_DRAIN_RATE = 30.0;
const BOOST_RECHARGE_RATE = 18.0;

const CAM_PITCH_MIN = -0.16;
const CAM_PITCH_MAX = 0.72;
const CAM_ZOOM_MIN = 0.65;
const CAM_ZOOM_MAX = 1.65;
const CAM_AUTO_RECENTER_DELAY = 3.2;
const BASE_CAMERA_FOV = 60.0;
const MAX_BOOST_FOV = 73.0;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

export class BorrowedVehicleController {
  private readonly scene: THREE.Scene;
  private readonly callbacks: BorrowedVehicleCallbacks;
  private activeHandle: HijackableVehicleHandle | null = null;
  private vehicleHasTurbo = false;
  private vehicleHornStyle: VehicleHornStyle = 'sedan';
  private sirenOn = false;
  private prevHornDown = false;
  private strobePhase = 0;

  // Durability & damage state
  private carHp = 55;
  private carMaxHp = 55;
  private damageCooldown = 0;
  private isWrecked = false;

  // Pooled rising hood smoke puffs & sparks (12 meshes, castShadow = false)
  private readonly damageSmokeGroup = new THREE.Group();
  private readonly damageSmokeParticles: CarSmokeParticle[] = [];
  private readonly damageSmokeGeo: THREE.DodecahedronGeometry;
  private readonly damageSmokeGreyMat: THREE.MeshStandardMaterial;
  private readonly damageSmokeBlackMat: THREE.MeshStandardMaterial;
  private readonly damageSparkMat: THREE.MeshStandardMaterial;
  private damageSmokeCursor = 0;
  private damageSmokeEmitAccum = 0;
  private damageSparkEmitAccum = 0;

  // Driving state
  private currentSteer = 0;
  private boostLevel = 0;
  private isBoosting = false;
  private rpmNormalized = 0.16;
  private isAirborne = false;
  private airTimeSeconds = 0;
  private bloodyTireTimer = 0;
  private bloodyTireAccum = 0;
  private onIceSurface = false;

  // Mouse / right-stick camera orbit state
  private userCamYawOffset = 0;
  private userCamPitchOffset = 0;
  private userCamZoom = 1.0;
  private timeSinceCamInput = 0;
  private isRecenteringCamera = false;
  private isDraggingCamera = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private cameraInitialized = false;

  private readonly camPos = new THREE.Vector3();
  private readonly camLookTarget = new THREE.Vector3();

  // Reusable scratch math objects
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpForwardXZ = new THREE.Vector3();
  private readonly tmpRightXZ = new THREE.Vector3();
  private readonly tmpTiltAxis = new THREE.Vector3();
  private readonly tmpCamPivot = new THREE.Vector3();
  private readonly tmpCamHorizDir = new THREE.Vector3();
  private readonly tmpDesiredCamPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpWheelPos = new THREE.Vector3();
  private readonly tmpSmokeLocal = new THREE.Vector3();
  private readonly tmpSmokeWorld = new THREE.Vector3();

  // Bound event listeners for smooth camera orbit & collision damage while driving hijacked cars
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onBodyCollideBound: (ev: CarCollideEventLike) => void;

  constructor(scene: THREE.Scene, callbacks: BorrowedVehicleCallbacks = {}) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);
    this.onBodyCollideBound = this.handleBodyCollide.bind(this);

    // Initialize pooled rising hood smoke & orange spark meshes (castShadow = false)
    this.damageSmokeGroup.name = 'HijackedCarDamageSmoke';
    this.damageSmokeGeo = new THREE.DodecahedronGeometry(0.18, 0);
    this.damageSmokeGreyMat = new THREE.MeshStandardMaterial({
      color: 0x767e88,
      flatShading: true,
      roughness: 0.94,
      metalness: 0.0,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
    });
    this.damageSmokeBlackMat = new THREE.MeshStandardMaterial({
      color: 0x22262c,
      flatShading: true,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.damageSparkMat = new THREE.MeshStandardMaterial({
      color: 0xffa020,
      emissive: 0xff5a00,
      emissiveIntensity: 2.6,
      flatShading: true,
      roughness: 0.25,
      metalness: 0.0,
    });

    for (let i = 0; i < CAR_SMOKE_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.damageSmokeGeo, this.damageSmokeGreyMat);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.damageSmokeGroup.add(mesh);
      this.damageSmokeParticles.push({
        mesh,
        active: false,
        isSpark: false,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.75,
        baseScale: 1,
      });
    }
    this.scene.add(this.damageSmokeGroup);

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.onPointerDownBound);
      window.addEventListener('pointermove', this.onPointerMoveBound);
      window.addEventListener('pointerup', this.onPointerUpBound);
      window.addEventListener('pointercancel', this.onPointerUpBound);
      window.addEventListener('wheel', this.onWheelBound, { passive: true });
      window.addEventListener('blur', this.onBlurBound);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.activeHandle) return;
    if (e.button !== 0 && e.button !== 2) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'BUTTON' ||
        target.closest('button') !== null ||
        target.closest('[role="button"]') !== null ||
        target.closest('.bts-modal') !== null ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'A')
    ) {
      return;
    }
    this.isDraggingCamera = true;
    this.activePointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.activeHandle || !this.isDraggingCamera) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (dx !== 0 || dy !== 0) {
      this.userCamYawOffset = wrapAngleRad(this.userCamYawOffset - dx * 0.0055);
      this.userCamPitchOffset = THREE.MathUtils.clamp(
        this.userCamPitchOffset + dy * 0.0045,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX,
      );
      this.timeSinceCamInput = 0;
      this.isRecenteringCamera = false;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.activePointerId === null || e.pointerId === this.activePointerId) {
      this.isDraggingCamera = false;
      this.activePointerId = null;
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.activeHandle) return;
    if (
      e.target instanceof Element &&
      e.target.closest('.bts-modal, .bts-modal-backdrop, .bts-depot-card, .bts-pause-card')
    ) {
      return;
    }
    const zoomDelta = THREE.MathUtils.clamp(e.deltaY * 0.0012, -0.14, 0.14);
    this.userCamZoom = THREE.MathUtils.clamp(
      this.userCamZoom + zoomDelta,
      CAM_ZOOM_MIN,
      CAM_ZOOM_MAX,
    );
    this.isRecenteringCamera = false;
  }

  private handleBlur(): void {
    this.isDraggingCamera = false;
    this.activePointerId = null;
  }

  public enterVehicle(handle: HijackableVehicleHandle): void {
    if (this.activeHandle) {
      this.activeHandle.body.removeEventListener('collide', this.onBodyCollideBound);
    }

    this.activeHandle = handle;
    this.vehicleHasTurbo = handle.hasTurbo;
    this.vehicleHornStyle = handle.hornStyle;
    this.sirenOn = false;
    this.prevHornDown = false;
    this.strobePhase = 0;
    this.currentSteer = 0;
    this.boostLevel = handle.hasTurbo ? 100 : 0;
    this.isBoosting = false;
    this.rpmNormalized = 0.2;
    this.isAirborne = false;
    this.airTimeSeconds = 0;
    this.bloodyTireTimer = 0;
    this.bloodyTireAccum = 0;

    this.carMaxHp = handle.maxHp > 0 ? handle.maxHp : handle.isPolice ? 82 : 55;
    this.carHp = THREE.MathUtils.clamp(handle.hp, 0, this.carMaxHp);
    this.damageCooldown = 0.25;
    this.isWrecked = this.carHp <= 0;
    this.clearDamageSmokeParticles();

    this.userCamYawOffset = 0;
    this.userCamPitchOffset = 0;
    this.userCamZoom = 1.0;
    this.timeSinceCamInput = 0;
    this.isRecenteringCamera = false;
    this.cameraInitialized = false;

    const body = handle.body;
    body.wakeUp();
    body.addEventListener('collide', this.onBodyCollideBound);
    // If vehicle was flipped or tilted on entry, right it smoothly so player can drive right away!
    this.extractBasis(body);
    if (this.tmpUp.y < 0.65) {
      const yaw = Math.atan2(-this.tmpForwardXZ.x, -this.tmpForwardXZ.z);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
      body.position.y = Math.max(body.position.y, CAR_CENTER_Y + 0.12);
      body.angularVelocity.set(0, 0, 0);
    }

    if (handle.isPolice) {
      this.setPoliceLightsOff(handle);
    }
  }

  public exitVehicle(): THREE.Vector3 | null {
    const handle = this.activeHandle;
    if (!handle) return null;

    const body = handle.body;
    body.removeEventListener('collide', this.onBodyCollideBound);
    handle.hp = this.carHp;
    this.extractBasis(body);

    // Safe driver-side exit ~2.4m to the left (-tmpRightXZ) of the car
    const exitPos = new THREE.Vector3(
      body.position.x - this.tmpRightXZ.x * 2.4,
      Math.max(0, body.position.y - CAR_CENTER_Y),
      body.position.z - this.tmpRightXZ.z * 2.4,
    );

    if (handle.isPolice) {
      this.setPoliceLightsOff(handle);
    }

    this.activeHandle = null;
    this.vehicleHasTurbo = false;
    this.vehicleHornStyle = 'sedan';
    this.sirenOn = false;
    this.prevHornDown = false;
    this.isBoosting = false;
    this.boostLevel = 0;
    this.bloodyTireTimer = 0;
    this.bloodyTireAccum = 0;
    this.isDraggingCamera = false;
    this.activePointerId = null;
    this.clearDamageSmokeParticles();

    return exitPos;
  }

  public getHp(): number {
    return this.carHp;
  }

  public getMaxHp(): number {
    return this.carMaxHp;
  }

  public takeDamage(amount: number, source = 'Crash'): void {
    const handle = this.activeHandle;
    if (!handle || !Number.isFinite(amount) || amount < 1) return;
    if (this.isWrecked) return;
    if (this.damageCooldown > 0 && source !== 'Explosion') return;

    this.damageCooldown = source === 'Explosion' ? 0.15 : 0.35;
    const dmg = Math.max(1, Math.round(amount));
    this.carHp = Math.max(0, this.carHp - dmg);
    handle.hp = this.carHp;

    this.callbacks.onVehicleDamaged?.(dmg, this.carHp, this.carMaxHp, source);

    if (this.carHp <= 0 && !this.isWrecked) {
      this.isWrecked = true;
      this.isBoosting = false;
      const label = handle.label;
      const exitPos = this.exitVehicle() ?? new THREE.Vector3(
        handle.body.position.x,
        Math.max(0, handle.body.position.y - CAR_CENTER_Y),
        handle.body.position.z,
      );
      this.callbacks.onVehicleDestroyed?.(label, exitPos);
    }
  }

  private handleBodyCollide(ev: CarCollideEventLike): void {
    if (!this.activeHandle || this.isWrecked || this.damageCooldown > 0) return;
    const other = ev.body;
    if (!other || !ev.contact) return;

    const otherGroup = other.collisionFilterGroup;
    if (otherGroup === COLLISION_GROUPS.GROUND) return;

    const validMask =
      COLLISION_GROUPS.TRUCK |
      COLLISION_GROUPS.VEHICLE |
      COLLISION_GROUPS.STATIC |
      COLLISION_GROUPS.DEBRIS;
    if ((otherGroup & validMask) === 0) return;

    // Ignore tiny props & lightweight scatter
    if (other.mass > 0 && other.mass < 25) return;

    // Ignore predominantly vertical floor/slope bumps against static geometry
    if ((otherGroup & COLLISION_GROUPS.STATIC) !== 0 && Math.abs(ev.contact.ni.y) > 0.72) {
      return;
    }

    const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
    if (impact <= CAR_CRASH_IMPACT_THRESHOLD) return;

    const rawDamage = Math.min(24, (impact - 6.5) * 2.2);
    if (rawDamage < 1) return;

    const source =
      (otherGroup & COLLISION_GROUPS.TRUCK) !== 0
        ? 'Truck Impact'
        : (otherGroup & COLLISION_GROUPS.VEHICLE) !== 0
          ? 'Vehicle Crash'
          : (otherGroup & COLLISION_GROUPS.DEBRIS) !== 0
            ? 'Debris Hit'
            : 'Crash';
    this.takeDamage(rawDamage, source);
  }

  private clearDamageSmokeParticles(): void {
    this.damageSmokeEmitAccum = 0;
    this.damageSparkEmitAccum = 0;
    for (let i = 0; i < this.damageSmokeParticles.length; i++) {
      this.damageSmokeParticles[i].active = false;
      this.damageSmokeParticles[i].mesh.visible = false;
    }
  }

  private updateDamageSmoke(dt: number, handle: HijackableVehicleHandle): void {
    const ratio = this.carMaxHp > 0 ? this.carHp / this.carMaxHp : 1;

    if (ratio < 0.5) {
      const critical = ratio < 0.25 || this.isWrecked;
      const smokeRate = critical ? 11.0 : 5.8;
      this.damageSmokeEmitAccum += smokeRate * dt;
      while (this.damageSmokeEmitAccum >= 1) {
        this.damageSmokeEmitAccum -= 1;
        this.spawnDamageSmokeParticle(handle, false, critical);
      }

      if (critical) {
        this.damageSparkEmitAccum += 5.0 * dt;
        while (this.damageSparkEmitAccum >= 1) {
          this.damageSparkEmitAccum -= 1;
          this.spawnDamageSmokeParticle(handle, true, true);
        }
      } else {
        this.damageSparkEmitAccum = 0;
      }
    } else {
      this.damageSmokeEmitAccum = 0;
      this.damageSparkEmitAccum = 0;
    }

    for (let i = 0; i < this.damageSmokeParticles.length; i++) {
      const p = this.damageSmokeParticles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      const t = p.age / p.maxAge;
      if (p.isSpark) {
        p.vel.y -= 9.5 * dt;
        const sparkScale = p.baseScale * (1 - t * 0.85);
        p.mesh.scale.setScalar(Math.max(0.04, sparkScale));
      } else {
        p.vel.x *= Math.exp(-1.8 * dt);
        p.vel.z *= Math.exp(-1.8 * dt);
        p.vel.y += 1.2 * dt;
        const puffScale = p.baseScale * (0.55 + t * 1.8) * (1 - t * t * 0.55);
        p.mesh.scale.setScalar(Math.max(0.05, puffScale));
      }

      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
    }
  }

  private spawnDamageSmokeParticle(
    handle: HijackableVehicleHandle,
    isSpark: boolean,
    critical: boolean,
  ): void {
    const p = this.damageSmokeParticles[this.damageSmokeCursor];
    this.damageSmokeCursor = (this.damageSmokeCursor + 1) % this.damageSmokeParticles.length;

    // Emit from the front hood (-Z) of the car
    this.tmpSmokeLocal.set(
      (Math.random() - 0.5) * 0.72,
      0.38 + Math.random() * 0.16,
      -1.65 + (Math.random() - 0.5) * 0.35,
    );
    this.tmpSmokeWorld
      .copy(this.tmpSmokeLocal)
      .applyQuaternion(handle.rigRoot.quaternion)
      .add(handle.rigRoot.position);

    p.active = true;
    p.isSpark = isSpark;
    p.age = 0;

    if (isSpark) {
      p.mesh.material = this.damageSparkMat;
      p.maxAge = 0.24 + Math.random() * 0.2;
      p.baseScale = 0.25 + Math.random() * 0.2;
      p.vel.set(
        handle.body.velocity.x * 0.25 + (Math.random() - 0.5) * 3.6 + this.tmpForwardXZ.x * 1.2,
        2.6 + Math.random() * 2.4,
        handle.body.velocity.z * 0.25 + (Math.random() - 0.5) * 3.6 + this.tmpForwardXZ.z * 1.2,
      );
      p.rotVel.set(8, 10, 8);
    } else {
      p.mesh.material = critical ? this.damageSmokeBlackMat : this.damageSmokeGreyMat;
      p.maxAge = critical ? 0.85 + Math.random() * 0.35 : 0.65 + Math.random() * 0.28;
      p.baseScale = critical ? 0.72 + Math.random() * 0.32 : 0.55 + Math.random() * 0.25;
      p.vel.set(
        handle.body.velocity.x * 0.18 + (Math.random() - 0.5) * 0.85,
        1.7 + Math.random() * 1.15,
        handle.body.velocity.z * 0.18 + (Math.random() - 0.5) * 0.85,
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 2.2,
      );
    }

    p.mesh.position.copy(this.tmpSmokeWorld);
    p.mesh.scale.setScalar(p.baseScale * 0.55);
    p.mesh.visible = true;
  }

  public isActive(): boolean {
    return this.activeHandle !== null;
  }

  public getHornStyle(): VehicleHornStyle {
    return this.activeHandle ? this.vehicleHornStyle : 'sedan';
  }

  public hasTurbo(): boolean {
    return this.activeHandle !== null && this.vehicleHasTurbo;
  }

  public triggerBloodyTires(durationSeconds: number): void {
    if (!this.activeHandle) return;
    this.bloodyTireTimer = Math.max(this.bloodyTireTimer, Math.max(0, durationSeconds));
  }

  public getVehicleId(): string | null {
    return this.activeHandle ? this.activeHandle.id : null;
  }

  public getVehicleLabel(): string | null {
    return this.activeHandle ? this.activeHandle.label : null;
  }

  public isPoliceCar(): boolean {
    return this.activeHandle !== null && this.activeHandle.isPolice;
  }

  public isSirenOn(): boolean {
    return (
      this.activeHandle !== null &&
      this.activeHandle.isPolice &&
      this.sirenOn &&
      !this.activeHandle.sirenBroken
    );
  }

  public getBody(): CANNON.Body | null {
    return this.activeHandle ? this.activeHandle.body : null;
  }

  public getWorldPosition(): THREE.Vector3 {
    if (!this.activeHandle) return new THREE.Vector3();
    const p = this.activeHandle.body.position;
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  public setOnIce(onIce: boolean): void {
    this.onIceSurface = onIce;
  }

  public update(
    dt: number,
    input: TruckInputState,
    camera: THREE.PerspectiveCamera,
    groundFloorY = 0,
  ): BorrowedVehicleTelemetry {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const handle = this.activeHandle;

    if (!handle) {
      return {
        speedKmh: 0,
        forwardSpeed: 0,
        rpmNormalized: 0.12,
        isReversing: false,
        isHonking: false,
        isBoosting: false,
        boostLevel: this.boostLevel,
        isAirborne: false,
        airTimeSeconds: 0,
        cameraMode: 'follow',
        worldPosition: new THREE.Vector3(),
        worldQuaternion: new THREE.Quaternion(),
        forwardDir: new THREE.Vector3(0, 0, -1),
        rightDir: new THREE.Vector3(1, 0, 0),
        isPolice: false,
        sirenOn: false,
        vehicleLabel: '',
        hp: this.carHp,
        maxHp: this.carMaxHp,
      };
    }

    if (this.damageCooldown > 0) {
      this.damageCooldown = Math.max(0, this.damageCooldown - safeDt);
    }

    const body = handle.body;
    body.wakeUp();
    this.extractBasis(body);

    const isUpright = this.tmpUp.y > 0.42;
    const isGrounded = body.position.y < groundFloorY + CAR_CENTER_Y + 0.7 && isUpright;

    let forwardSpeed =
      body.velocity.x * this.tmpForwardXZ.x + body.velocity.z * this.tmpForwardXZ.z;
    let lateralSpeed =
      body.velocity.x * this.tmpRightXZ.x + body.velocity.z * this.tmpRightXZ.z;

    // --- Turbo Boost (only on turbo-equipped vehicles; regular cars have no turbo!) ---
    if (!handle.hasTurbo) {
      this.isBoosting = false;
      this.boostLevel = 0;
    } else {
      const wantsBoost = input.boost && input.throttle >= -0.05 && !input.brake;
      const minBoostThreshold = this.isBoosting ? 0.1 : 2.0;
      if (wantsBoost && this.boostLevel > minBoostThreshold) {
        this.isBoosting = true;
        this.boostLevel = Math.max(0, this.boostLevel - BOOST_DRAIN_RATE * safeDt);
      } else {
        this.isBoosting = false;
        this.boostLevel = Math.min(100, this.boostLevel + BOOST_RECHARGE_RATE * safeDt);
      }
    }

    // Smooth steering input
    const steerSmoothRate = 10.5;
    this.currentSteer +=
      (input.steer - this.currentSteer) * (1 - Math.exp(-steerSmoothRate * safeDt));

    // Limp-mode speed scaling as hijacked vehicle takes damage
    const hpRatio = this.carMaxHp > 0 ? this.carHp / this.carMaxHp : 1;
    const limpMult = hpRatio < 0.25 ? 0.55 : hpRatio < 0.45 ? 0.8 : 1.0;
    const baseTopSpeed = handle.maxSpeedMs > 0 ? handle.maxSpeedMs : handle.isPolice ? 23.0 : 19.0;
    const maxForwardBase = baseTopSpeed * limpMult;
    const maxBoostSpeed = handle.hasTurbo
      ? maxForwardBase + BOOST_SPEED_BONUS * limpMult
      : maxForwardBase;

    // --- Punchy Arcade Car Driving Physics ---
    if (isGrounded) {
      if (input.brake) {
        // Handbrake / Drift brake: strong braking when straight, playful tail-out slide when steering!
        const brakeDecel = Math.abs(this.currentSteer) > 0.25 ? 11.5 * safeDt : 23.0 * safeDt;
        if (Math.abs(forwardSpeed) <= brakeDecel) {
          forwardSpeed = 0;
        } else {
          forwardSpeed -= Math.sign(forwardSpeed) * brakeDecel;
        }
      } else if (this.isBoosting || input.throttle > 0.02) {
        if (forwardSpeed < -0.5) {
          const reverseBrakeRate = this.isBoosting ? 26.0 : 21.0;
          forwardSpeed = Math.min(0, forwardSpeed + reverseBrakeRate * safeDt);
        } else {
          const maxForward = this.isBoosting ? maxBoostSpeed : maxForwardBase;
          const effectiveThrottle = this.isBoosting ? Math.max(input.throttle, 1.0) : input.throttle;
          const target = effectiveThrottle * maxForward;
          const accelRate = this.isBoosting
            ? BOOST_ACCEL
            : forwardSpeed < target
              ? handle.isPolice
                ? 16.5
                : 14.5
              : 6.5;
          const delta = target - forwardSpeed;
          forwardSpeed += THREE.MathUtils.clamp(delta, -accelRate * safeDt, accelRate * safeDt);
        }
      } else if (input.throttle < -0.02) {
        if (forwardSpeed > 0.5) {
          forwardSpeed = Math.max(0, forwardSpeed - 22.0 * safeDt);
        } else {
          const target = input.throttle * MAX_REVERSE_SPEED;
          const accelRate = forwardSpeed > target ? 11.0 : 6.0;
          const delta = target - forwardSpeed;
          forwardSpeed += THREE.MathUtils.clamp(delta, -accelRate * safeDt, accelRate * safeDt);
        }
      } else {
        const coastDecel = 4.2 * safeDt;
        if (Math.abs(forwardSpeed) <= coastDecel) {
          forwardSpeed = 0;
        } else {
          forwardSpeed -= Math.sign(forwardSpeed) * coastDecel;
        }
      }

      // Snappy lateral grip normally, playful tail-out drift on handbrake, super slippery on Alpine black ice!
      const lateralGrip = this.onIceSurface ? 1.15 : input.brake ? 2.4 : 9.8;
      lateralSpeed *= Math.exp(-lateralGrip * safeDt);

      body.velocity.x =
        this.tmpForwardXZ.x * forwardSpeed + this.tmpRightXZ.x * lateralSpeed;
      body.velocity.z =
        this.tmpForwardXZ.z * forwardSpeed + this.tmpRightXZ.z * lateralSpeed;

      // Speed-sensitive arcade steering (with extra drift yaw kick on handbrake, sluggish bite on ice!)
      const absSpeed = Math.abs(forwardSpeed);
      let targetYawRate = 0;
      if (absSpeed > 0.12) {
        const dirSign = Math.sign(forwardSpeed);
        const lowSpeedRamp = THREE.MathUtils.smoothstep(absSpeed, 0.12, 2.8);
        const highSpeedTaper = THREE.MathUtils.lerp(
          1.0,
          0.66,
          Math.min(absSpeed / maxForwardBase, 1),
        );
        const baseTurnRate = handle.isPolice ? 2.55 : 2.35;
        const driftMultiplier = this.onIceSurface ? 0.55 : input.brake ? 1.28 : 1.0;
        targetYawRate =
          -this.currentSteer * baseTurnRate * driftMultiplier * lowSpeedRamp * highSpeedTaper * dirSign;
      }

      const yawBlend = 1 - Math.exp(-(this.onIceSurface ? 4.2 : 12.5) * safeDt);
      body.angularVelocity.y += (targetYawRate - body.angularVelocity.y) * yawBlend;
    }

    // --- Upright Pitch / Roll Stabilization (cars never get permanently wedged upside down) ---
    this.tmpTiltAxis.crossVectors(this.tmpUp, WORLD_UP);
    const tiltSin = this.tmpTiltAxis.length();
    if (tiltSin > 0.001) {
      const uprightGain = this.tmpUp.y < 0.35 ? 28.0 : 14.5;
      const dampGain = 4.5;
      body.angularVelocity.x +=
        (this.tmpTiltAxis.x * uprightGain - body.angularVelocity.x * dampGain) * safeDt;
      body.angularVelocity.z +=
        (this.tmpTiltAxis.z * uprightGain - body.angularVelocity.z * dampGain) * safeDt;
    } else if (this.tmpUp.y < 0) {
      // Directly upside-down dead-center edge case: roll briskly back upright
      body.angularVelocity.z += 6.5 * safeDt;
    } else {
      const damp = Math.exp(-4.5 * safeDt);
      body.angularVelocity.x *= damp;
      body.angularVelocity.z *= damp;
    }
    body.angularVelocity.x = THREE.MathUtils.clamp(body.angularVelocity.x, -3.2, 3.2);
    body.angularVelocity.z = THREE.MathUtils.clamp(body.angularVelocity.z, -3.2, 3.2);

    // --- Sync Visual Rig Root to Physics Body ---
    handle.rigRoot.position.set(body.position.x, body.position.y, body.position.z);
    handle.rigRoot.quaternion.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w,
    );

    // --- Pooled Hood Damage Smoke & Sparks ---
    this.updateDamageSmoke(safeDt, handle);

    // --- Police Siren Toggle & Beacon Strobe vs Civilian Horn ---
    const hornRisingEdge = input.horn && !this.prevHornDown;
    this.prevHornDown = input.horn;

    let isHonking = false;
    if (handle.isPolice) {
      if (hornRisingEdge && !handle.sirenBroken) {
        this.sirenOn = !this.sirenOn;
      }
      if (this.sirenOn && !handle.sirenBroken) {
        this.strobePhase += safeDt * 18.0;
        const redActive = Math.sin(this.strobePhase) >= 0;
        const pulse = 0.55 + 0.45 * Math.abs(Math.sin(this.strobePhase * 2.0));
        const litEmissive = 2.5 + 1.1 * Math.abs(Math.sin(this.strobePhase * 2.0));
        if (handle.redBeaconMat) {
          handle.redBeaconMat.emissiveIntensity = redActive ? litEmissive : 0.16;
        }
        if (handle.blueBeaconMat) {
          handle.blueBeaconMat.emissiveIntensity = redActive ? 0.16 : litEmissive;
        }
        const haloScale = 0.85 + 0.35 * pulse;
        if (handle.redHaloMesh) {
          handle.redHaloMesh.visible = redActive;
          handle.redHaloMesh.scale.setScalar(haloScale);
        }
        if (handle.blueHaloMesh) {
          handle.blueHaloMesh.visible = !redActive;
          handle.blueHaloMesh.scale.setScalar(haloScale);
        }
      } else {
        this.setPoliceLightsOff(handle);
      }
    } else {
      isHonking = input.horn;
    }

    // --- Airtime Tracking ---
    if (!isGrounded && (this.isAirborne || body.position.y > groundFloorY + CAR_CENTER_Y + 0.7)) {
      this.isAirborne = true;
      this.airTimeSeconds += safeDt;
    } else if (isGrounded) {
      this.isAirborne = false;
      this.airTimeSeconds = 0;
    }

    // --- Simulated Engine RPM ---
    const horizontalSpeed = Math.hypot(body.velocity.x, body.velocity.z);
    const speedRatio = Math.min(Math.abs(forwardSpeed) / maxForwardBase, 1);
    const gearMod = (speedRatio * 4.0) % 1.0;
    const throttleBoost = Math.abs(input.throttle) * 0.42 + (this.isBoosting ? 0.34 : 0);
    const targetRpm = THREE.MathUtils.clamp(
      0.16 + speedRatio * 0.36 + gearMod * 0.22 + throttleBoost,
      0.14,
      1.0,
    );
    this.rpmNormalized += (targetRpm - this.rpmNormalized) * (1 - Math.exp(-8.0 * safeDt));

    // --- Bloody Tire Tracks (when bloodyTireTimer > 0 and moving on dry ground) ---
    if (this.bloodyTireTimer > 0) {
      this.bloodyTireTimer = Math.max(0, this.bloodyTireTimer - safeDt);
      const onDryGround = isGrounded && groundFloorY >= -0.05;
      if (onDryGround && horizontalSpeed > 0.8 && this.callbacks.onBloodyTireMark) {
        this.bloodyTireAccum += horizontalSpeed * safeDt;
        if (this.bloodyTireAccum >= 0.85) {
          this.bloodyTireAccum = 0;
          const yaw = Math.atan2(-this.tmpForwardXZ.x, -this.tmpForwardXZ.z);
          for (let i = 0; i < handle.wheelMounts.length; i++) {
            const wm = handle.wheelMounts[i];
            this.tmpWheelPos.set(wm.x, 0, wm.z).applyQuaternion(this.tmpQuat);
            const markPos = new THREE.Vector3(
              body.position.x + this.tmpWheelPos.x,
              groundFloorY + 0.02,
              body.position.z + this.tmpWheelPos.z,
            );
            const markYaw = wm.isFront ? yaw - this.currentSteer * 0.45 : yaw;
            this.callbacks.onBloodyTireMark(markPos, markYaw);
          }
        }
      }
    }

    const isReversing = forwardSpeed < -0.3 || (input.throttle < -0.1 && forwardSpeed <= 0.25);

    // --- Smooth Third-Person Chase Camera ---
    this.updateCamera(
      safeDt,
      camera,
      handle.rigRoot.position,
      forwardSpeed,
      maxBoostSpeed,
      handle.hasTurbo,
      input,
      groundFloorY,
    );

    return {
      speedKmh: horizontalSpeed * 3.6,
      forwardSpeed,
      rpmNormalized: this.rpmNormalized,
      isReversing,
      isHonking,
      isBoosting: this.isBoosting,
      boostLevel: this.boostLevel,
      isAirborne: this.isAirborne,
      airTimeSeconds: this.airTimeSeconds,
      cameraMode: 'follow',
      worldPosition: handle.rigRoot.position.clone(),
      worldQuaternion: handle.rigRoot.quaternion.clone(),
      forwardDir: this.tmpForward.clone(),
      rightDir: this.tmpRight.clone(),
      isPolice: handle.isPolice,
      sirenOn: this.isSirenOn(),
      vehicleLabel: handle.label,
      hp: this.carHp,
      maxHp: this.carMaxHp,
    };
  }

  private setPoliceLightsOff(handle: HijackableVehicleHandle): void {
    if (handle.redBeaconMat) handle.redBeaconMat.emissiveIntensity = 0.08;
    if (handle.blueBeaconMat) handle.blueBeaconMat.emissiveIntensity = 0.08;
    if (handle.redHaloMesh) handle.redHaloMesh.visible = false;
    if (handle.blueHaloMesh) handle.blueHaloMesh.visible = false;
  }

  private extractBasis(body: CANNON.Body): void {
    this.tmpQuat.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w,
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

  private updateCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    carPos: THREE.Vector3,
    forwardSpeed: number,
    maxBoostSpeed: number,
    hasTurbo: boolean,
    input: TruckInputState,
    groundFloorY: number,
  ): void {
    if (input.camRecenterPressed) {
      this.isRecenteringCamera = true;
    }

    const hasStickOrbit = Math.abs(input.camOrbitX) > 0.001 || Math.abs(input.camOrbitY) > 0.001;
    if (hasStickOrbit) {
      this.userCamYawOffset = wrapAngleRad(this.userCamYawOffset - input.camOrbitX * 2.3 * dt);
      this.userCamPitchOffset = THREE.MathUtils.clamp(
        this.userCamPitchOffset + input.camOrbitY * 1.45 * dt,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX,
      );
      this.timeSinceCamInput = 0;
      this.isRecenteringCamera = false;
    } else if (this.isDraggingCamera) {
      this.timeSinceCamInput = 0;
    } else {
      this.timeSinceCamInput += dt;
    }

    if (this.isRecenteringCamera) {
      const alpha = 1 - Math.exp(-8.5 * dt);
      this.userCamYawOffset = THREE.MathUtils.lerp(this.userCamYawOffset, 0, alpha);
      this.userCamPitchOffset = THREE.MathUtils.lerp(this.userCamPitchOffset, 0, alpha);
      this.userCamZoom = THREE.MathUtils.lerp(this.userCamZoom, 1.0, alpha);
      if (
        Math.abs(this.userCamYawOffset) < 0.002 &&
        Math.abs(this.userCamPitchOffset) < 0.002 &&
        Math.abs(this.userCamZoom - 1.0) < 0.002
      ) {
        this.userCamYawOffset = 0;
        this.userCamPitchOffset = 0;
        this.userCamZoom = 1.0;
        this.isRecenteringCamera = false;
      }
    } else if (
      this.timeSinceCamInput >= CAM_AUTO_RECENTER_DELAY &&
      Math.abs(forwardSpeed) > 3.5 &&
      Math.abs(this.userCamYawOffset) > 0.001
    ) {
      this.userCamYawOffset *= Math.exp(-1.6 * dt);
      if (Math.abs(this.userCamYawOffset) < 0.002) {
        this.userCamYawOffset = 0;
      }
    }

    const speedPullback = Math.min(Math.abs(forwardSpeed) * 0.09, 1.8);
    const backDist = 7.4 + speedPullback;
    const heightAbovePivot = 3.2 + speedPullback * 0.2;

    this.tmpCamPivot.copy(carPos).addScaledVector(WORLD_UP, 0.95);

    const baseRadius = Math.hypot(backDist, heightAbovePivot);
    const basePitch = Math.atan2(heightAbovePivot, backDist);
    const radius = baseRadius * this.userCamZoom;
    const pitch = THREE.MathUtils.clamp(basePitch + this.userCamPitchOffset, 0.08, 1.32);

    this.tmpCamHorizDir
      .copy(this.tmpForwardXZ)
      .negate()
      .applyAxisAngle(WORLD_UP, this.userCamYawOffset)
      .normalize();

    this.tmpDesiredCamPos
      .copy(this.tmpCamPivot)
      .addScaledVector(this.tmpCamHorizDir, Math.cos(pitch) * radius)
      .addScaledVector(WORLD_UP, Math.sin(pitch) * radius);
    this.tmpDesiredCamPos.y = Math.max(groundFloorY + 0.65, this.tmpDesiredCamPos.y);

    const forwardLead = 2.6 * Math.max(0, Math.cos(this.userCamYawOffset));
    this.tmpDesiredLook
      .copy(this.tmpCamPivot)
      .addScaledVector(this.tmpForwardXZ, forwardLead);

    if (!this.cameraInitialized) {
      this.camPos.copy(this.tmpDesiredCamPos);
      this.camLookTarget.copy(this.tmpDesiredLook);
      this.cameraInitialized = true;
    } else {
      const userOrbiting = this.isDraggingCamera || hasStickOrbit;
      const posLambda = userOrbiting ? 14.0 : 7.2;
      const lookLambda = userOrbiting ? 12.0 : 10.0;
      this.camPos.lerp(this.tmpDesiredCamPos, 1 - Math.exp(-posLambda * dt));
      this.camLookTarget.lerp(this.tmpDesiredLook, 1 - Math.exp(-lookLambda * dt));
    }

    let targetFov = BASE_CAMERA_FOV;
    if (hasTurbo) {
      const speedFovFactor = THREE.MathUtils.clamp(
        (Math.abs(forwardSpeed) - 4.0) / Math.max(1.0, maxBoostSpeed - 4.0),
        0,
        1,
      );
      const boostFovBonus = this.isBoosting ? 4.5 : 0.0;
      targetFov = THREE.MathUtils.clamp(
        BASE_CAMERA_FOV + speedFovFactor * 8.5 + boostFovBonus,
        BASE_CAMERA_FOV,
        MAX_BOOST_FOV,
      );
    }
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-5.5 * dt));
      camera.updateProjectionMatrix();
    }

    camera.position.copy(this.camPos);
    camera.lookAt(this.camLookTarget);
  }

  public dispose(): void {
    if (this.activeHandle) {
      this.activeHandle.body.removeEventListener('collide', this.onBodyCollideBound);
      this.activeHandle.hp = this.carHp;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onPointerDownBound);
      window.removeEventListener('pointermove', this.onPointerMoveBound);
      window.removeEventListener('pointerup', this.onPointerUpBound);
      window.removeEventListener('pointercancel', this.onPointerUpBound);
      window.removeEventListener('wheel', this.onWheelBound);
      window.removeEventListener('blur', this.onBlurBound);
    }
    this.clearDamageSmokeParticles();
    if (this.damageSmokeGroup.parent) {
      this.damageSmokeGroup.parent.remove(this.damageSmokeGroup);
    }
    this.damageSmokeGeo.dispose();
    this.damageSmokeGreyMat.dispose();
    this.damageSmokeBlackMat.dispose();
    this.damageSparkMat.dispose();
    this.activeHandle = null;
    this.isDraggingCamera = false;
    this.activePointerId = null;
  }
}
