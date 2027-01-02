import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type TruckInputState,
  type TruckTelemetry,
  type TruckVisualRig,
} from '../types.ts';
import { updateTruckVisualDamage } from './model.ts';

const BODY_CENTER_Y = 0.95;
const WHEEL_RADIUS = 0.52;
const MAX_FORWARD_SPEED = 18.0; // ~65 km/h
const BOOST_FORWARD_SPEED = 26.5; // ~95 km/h
const BOOST_ACCEL = 19.5; // m/s^2
const BOOST_DRAIN_RATE = 32.0; // per sec
const BOOST_RECHARGE_RATE = 16.0; // per sec
const MAX_REVERSE_SPEED = 7.0; // ~25 km/h
const MAX_VISUAL_STEER = 0.48; // ~27.5 deg
const GAMEPAD_DEADZONE = 0.15;
const RIGHT_STICK_DEADZONE = 0.16;
const UI_NAV_STICK_THRESHOLD = 0.55;
const UI_NAV_REPEAT_SEC = 0.22;
const PUNCH_CLICK_MAX_DRAG_PX = 6;
const SUSPENSION_PIVOT_Y = 0.72;
const CAM_PITCH_MIN = -0.18;
const CAM_PITCH_MAX = 0.72;
const CAM_ZOOM_MIN = 0.65;
const CAM_ZOOM_MAX = 1.65;
const CAM_AUTO_RECENTER_DELAY = 3.5;
const BASE_CAMERA_FOV = 60.0;
const MAX_BOOST_FOV = 73.0;
const WHEEL_PARTICLE_POOL_SIZE = 28;
const DAMAGE_SMOKE_POOL_SIZE = 18;
const TRUCK_ARMOR_MAX_HP = [100, 145, 200, 275] as const;
const TRUCK_ARMOR_CRASH_MULT = [1.0, 0.9, 0.82, 0.78] as const;
const CRASH_IMPACT_THRESHOLD = 9.5;
const AIRTIME_STUNT_THRESHOLD = 0.65;
const SKID_POOL_SIZE = 180;
const SKID_EMIT_DISTANCE = 0.65;
const SKID_Y = 0.032;
const SKID_ROAD_COLOR = new THREE.Color(0x1b1d22);
const SKID_LAWN_COLOR = new THREE.Color(0x5a3e24);

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);

export interface TruckControllerCallbacks {
  onAirtimeLanded?: (airSeconds: number, pos: THREE.Vector3) => void;
  onTruckDamaged?: (damage: number, hp: number, maxHp: number, source: string) => void;
  onTruckTotalled?: () => void;
  onBloodyTireMark?: (worldPos: THREE.Vector3, yaw: number, opacity: number) => void;
}

export type TruckChassisCallbacks = TruckControllerCallbacks;

interface TruckCollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

interface WheelParticle {
  mesh: THREE.Mesh;
  active: boolean;
  kind: 'grass' | 'dirt' | 'smoke';
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface DamageSmokeParticle {
  mesh: THREE.Mesh;
  active: boolean;
  isSpark: boolean;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
}

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

const NEUTRAL_TRUCK_INPUT: TruckInputState = {
  throttle: 0,
  steer: 0,
  brake: false,
  horn: false,
  armActionPressed: false,
  yeetPressed: false,
  compactPressed: false,
  cameraTogglePressed: false,
  resetPressed: false,
  checklistTogglePressed: false,
  camOrbitX: 0,
  camOrbitY: 0,
  camRecenterPressed: false,
  boost: false,
  toggleOnFootPressed: false,
  toggleMechPressed: false,
  toggleChipperPressed: false,
  punchPressed: false,
  radioDropPressed: false,
  dumpHopperComboPressed: false,
  wheelBinPressed: false,
  armBeamCyclePressed: false,
  armMultiTogglePressed: false,
  armBeamAimHeld: false,
  armBeamFireHeld: false,
  quadJumpPressed: false,
  pausePressed: false,
  uiNavX: 0,
  uiNavY: 0,
  uiConfirmPressed: false,
  uiCancelPressed: false,
};

interface GamepadButtonSnapshot {
  arm: boolean;
  yeet: boolean;
  compact: boolean;
  camera: boolean;
  reset: boolean;
  pause: boolean;
  recenter: boolean;
  toggleOnFoot: boolean;
  toggleMech: boolean;
  toggleChipper: boolean;
  armBeamCycle: boolean;
  armMultiToggle: boolean;
  quadJump: boolean;
}

export class TruckController {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly rig: TruckVisualRig;
  private readonly body: CANNON.Body;
  private readonly spawnPos: THREE.Vector3;
  private readonly spawnYaw: number;
  private readonly callbacks?: TruckControllerCallbacks;

  // Input state
  private readonly keysDown = new Set<string>();
  private readonly pendingEdges = {
    arm: false,
    yeet: false,
    compact: false,
    camera: false,
    reset: false,
    checklist: false,
    recenter: false,
    toggleOnFoot: false,
    toggleMech: false,
    toggleChipper: false,
    punch: false,
    radioDrop: false,
    dumpHopperCombo: false,
    wheelBin: false,
    armBeamCycle: false,
    armMultiToggle: false,
    quadJump: false,
    pause: false,
    uiConfirm: false,
    uiCancel: false,
    uiNavX: 0,
    uiNavY: 0,
  };
  private prevUiNavX = 0;
  private prevUiNavY = 0;
  private nextUiNavXTime = 0;
  private nextUiNavYTime = 0;
  private prevGamepadButtons: GamepadButtonSnapshot = {
    arm: false,
    yeet: false,
    compact: false,
    camera: false,
    reset: false,
    pause: false,
    recenter: false,
    toggleOnFoot: false,
    toggleMech: false,
    toggleChipper: false,
    armBeamCycle: false,
    armMultiToggle: false,
    quadJump: false,
  };
  private gamepadConnected = false;
  private armBeamModeActive = false;

  // User mouse / right-stick camera orbit & beam aim/fire button state
  private userCamYawOffset = 0;
  private userCamPitchOffset = 0;
  private userCamZoom = 1.0;
  private timeSinceCamInput = 0;
  private isRecenteringCamera = false;
  private isDraggingCamera = false;
  private activePointerId: number | null = null;
  private pointerDownButton: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerTotalDrag = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private mouseLeftHeld = false;
  private mouseRightHeld = false;

  // Driving & visual animation state
  private currentSteer = 0;
  private wheelSpinAngle = 0;
  private prevForwardSpeed = 0;
  private prevVerticalSpeed = 0;
  private rpmNormalized = 0.15;
  private elapsedTime = 0;
  private cameraMode: 'follow' | 'arm' = 'follow';
  private cameraInitialized = false;

  // Turbo nitro boost state (upgradeable via applyTurboUpgrade)
  private boostLevel = 100;
  private isBoosting = false;
  private boostForwardSpeed = BOOST_FORWARD_SPEED;
  private boostDrainRate = BOOST_DRAIN_RATE;
  private boostRechargeRate = BOOST_RECHARGE_RATE;

  // Bin truck durability, visual damage stages & hood smoke/spark emitter
  private truckMaxHp = 100;
  private truckHp = 100;
  private truckArmorTier = 0;
  private damageCooldown = 0;
  private isTotalled = false;
  private readonly damageSmokeAnchorLocal = new THREE.Vector3(0, 1.45, -2.55);
  private readonly damageSmokeGroup = new THREE.Group();
  private readonly damageSmokeParticles: DamageSmokeParticle[] = [];
  private readonly damageSmokeGeo: THREE.DodecahedronGeometry;
  private readonly damageSmokeGreyMat: THREE.MeshStandardMaterial;
  private readonly damageSmokeBlackMat: THREE.MeshStandardMaterial;
  private readonly damageSparkMat: THREE.MeshStandardMaterial;
  private damageSmokeCursor = 0;
  private damageSmokeEmitAccum = 0;
  private damageSparkEmitAccum = 0;

  // Amphibious snorkel upgrade state & attached visual assembly
  private amphibiousUnlocked = false;
  private readonly snorkelGroup = new THREE.Group();
  private readonly snorkelGeometries: THREE.BufferGeometry[] = [];
  private readonly snorkelMaterials: THREE.Material[] = [];

  // Airtime stunt state
  private isAirborne = false;
  private airTimeSeconds = 0;

  // Camera shake & drunk driving state
  private shakeIntensity = 0;
  private shakeRemaining = 0;
  private shakeDuration = 0.32;
  private drunkLevel = 0;
  private drunkCamRoll = 0;

  // Surface & rear wheel dust / lawn clod / drift smoke emitter
  private surface: 'road' | 'lawn' | 'ice' = 'road';
  private readonly wheelParticleGroup = new THREE.Group();
  private readonly wheelParticles: WheelParticle[] = [];
  private readonly wheelParticleGeo: THREE.DodecahedronGeometry;
  private readonly grassMat: THREE.MeshStandardMaterial;
  private readonly dirtMat: THREE.MeshStandardMaterial;
  private readonly smokeLightMat: THREE.MeshStandardMaterial;
  private readonly smokeDarkMat: THREE.MeshStandardMaterial;
  private wheelParticleCursor = 0;
  private wheelEmitAccum = 0;
  private wheelEmitSide: -1 | 1 = -1;

  // Persistent ring-buffered tire skid marks & lawn mud ruts (1 single InstancedMesh draw call)
  private readonly skidGeo: THREE.PlaneGeometry;
  private readonly skidMat: THREE.MeshBasicMaterial;
  private readonly skidMesh: THREE.InstancedMesh;
  private skidCursor = 0;
  private skidDistAccum = 0;

  // Optional bloody tire tracks timer & distance accumulator (triggered when running over pedestrians)
  private bloodyTireTimer = 0;
  private bloodyTireAccum = 0;

  // Second-order bouncy suspension springs
  private springBounceY = 0;
  private springBounceVel = 0;
  private springRoll = 0;
  private springRollVel = 0;
  private springPitch = 0;
  private springPitchVel = 0;

  // Camera smoothing state
  private readonly camPos = new THREE.Vector3();
  private readonly camLookTarget = new THREE.Vector3();

  // Reusable scratch math objects
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpForwardXZ = new THREE.Vector3();
  private readonly tmpRightXZ = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpDesiredCamPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpCamPivot = new THREE.Vector3();
  private readonly tmpCamHorizDir = new THREE.Vector3();
  private readonly tmpTiltAxis = new THREE.Vector3();
  private readonly tmpWheelLocal = new THREE.Vector3();
  private readonly tmpWheelWorld = new THREE.Vector3();
  private readonly tmpSkidPos = new THREE.Vector3();
  private readonly tmpSkidQuat = new THREE.Quaternion();
  private readonly tmpSkidMat4 = new THREE.Matrix4();
  private readonly oneScale = new THREE.Vector3(1, 1, 1);

  // Bound event listeners
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onGamepadConnectedBound: () => void;
  private readonly onGamepadDisconnectedBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onBodyCollideBound: (ev: TruckCollideEventLike) => void;

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    rig: TruckVisualRig,
    spawnPos: THREE.Vector3,
    spawnYaw: number,
    truckMaterial: CANNON.Material,
    callbacks?: TruckControllerCallbacks,
  ) {
    this.scene = scene;
    this.world = world;
    this.rig = rig;
    this.spawnPos = spawnPos.clone();
    this.spawnYaw = spawnYaw;
    this.callbacks = callbacks;

    if (rig.root.parent !== scene) {
      scene.add(rig.root);
    }

    // Build chunky black-and-yellow Amphibious Snorkel Pipe along the cab +X A-pillar
    // (toggled visible via setAmphibiousMode(unlocked))
    this.buildAmphibiousSnorkel();
    this.snorkelGroup.visible = false;
    this.rig.bodyGroup.add(this.snorkelGroup);

    // Cache smoke anchor built in createTruckModel()
    const smokeAnchorObj = this.rig.bodyGroup.getObjectByName('TruckDamageSmokeAnchor');
    if (smokeAnchorObj) {
      this.damageSmokeAnchorLocal.copy(smokeAnchorObj.position);
    }

    // Initialize lightweight pooled hood damage smoke & sparks (castShadow = false)
    this.damageSmokeGroup.name = 'TruckDamageSmoke';
    this.damageSmokeGeo = new THREE.DodecahedronGeometry(0.22, 0);
    this.damageSmokeGreyMat = new THREE.MeshStandardMaterial({
      color: 0x6f7780,
      flatShading: true,
      roughness: 0.94,
      metalness: 0.0,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
    });
    this.damageSmokeBlackMat = new THREE.MeshStandardMaterial({
      color: 0x25282e,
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

    for (let i = 0; i < DAMAGE_SMOKE_POOL_SIZE; i++) {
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
        maxAge: 0.85,
        baseScale: 1,
      });
    }
    this.scene.add(this.damageSmokeGroup);

    // Initialize lean 28-piece pooled rear wheel particle emitter with 4 shared materials
    // (lawn clods, dirt & drift smoke; shadows disabled on all particles)
    this.wheelParticleGroup.name = 'TruckWheelParticles';
    this.wheelParticleGeo = new THREE.DodecahedronGeometry(0.18, 0);
    this.grassMat = new THREE.MeshStandardMaterial({
      color: 0x52c428,
      flatShading: true,
      roughness: 0.85,
      metalness: 0.02,
    });
    this.dirtMat = new THREE.MeshStandardMaterial({
      color: 0x7c5333,
      flatShading: true,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.smokeLightMat = new THREE.MeshStandardMaterial({
      color: 0xeef2f5,
      flatShading: true,
      roughness: 0.9,
      metalness: 0.0,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.smokeDarkMat = new THREE.MeshStandardMaterial({
      color: 0xc5cdd4,
      flatShading: true,
      roughness: 0.9,
      metalness: 0.0,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    for (let i = 0; i < WHEEL_PARTICLE_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.wheelParticleGeo, this.smokeLightMat);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.wheelParticleGroup.add(mesh);
      this.wheelParticles.push({
        mesh,
        active: false,
        kind: 'smoke',
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.5,
        baseScale: 1,
      });
    }
    this.scene.add(this.wheelParticleGroup);

    // Initialize 180-slot ring-buffered tire skid marks & lawn mud ruts
    this.skidGeo = new THREE.PlaneGeometry(0.42, 0.95);
    this.skidGeo.rotateX(-Math.PI / 2);
    this.skidMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.skidMesh = new THREE.InstancedMesh(this.skidGeo, this.skidMat, SKID_POOL_SIZE);
    this.skidMesh.name = 'TruckTireSkidMarks';
    this.skidMesh.castShadow = false;
    this.skidMesh.receiveShadow = false;
    this.skidMesh.frustumCulled = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < SKID_POOL_SIZE; i++) {
      this.skidMesh.setMatrixAt(i, zeroMat);
      this.skidMesh.setColorAt(i, SKID_ROAD_COLOR);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) {
      this.skidMesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.skidMesh);

    // Single compound CANNON.Body for stable, weighty, kerb-friendly driving
    this.body = new CANNON.Body({
      mass: 4200,
      material: truckMaterial,
      linearDamping: 0.25,
      angularDamping: 0.7,
      allowSleep: false,
      collisionFilterGroup: COLLISION_GROUPS.TRUCK,
      collisionFilterMask:
        COLLISION_GROUPS.GROUND |
        COLLISION_GROUPS.PROP |
        COLLISION_GROUPS.LOCAL |
        COLLISION_GROUPS.STATIC |
        COLLISION_GROUPS.RUBBISH |
        COLLISION_GROUPS.VEHICLE |
        COLLISION_GROUPS.DEBRIS,
    });

    // Lower hull box (starts at y = 0.28 above ground so bumpers glide cleanly over low kerbs)
    this.body.addShape(
      new CANNON.Box(new CANNON.Vec3(1.14, 0.65, 3.08)),
      new CANNON.Vec3(0, 0.93 - BODY_CENTER_Y, 0),
    );
    // Upper cab + hopper hull box
    this.body.addShape(
      new CANNON.Box(new CANNON.Vec3(1.12, 0.58, 2.98)),
      new CANNON.Vec3(0, 2.14 - BODY_CENTER_Y, 0),
    );
    // 4 smooth wheel spheres touching y = 0 for kerb-climbing & wide stable stance
    const wheelShape = new CANNON.Sphere(WHEEL_RADIUS);
    const wheelY = WHEEL_RADIUS - BODY_CENTER_Y;
    this.body.addShape(wheelShape, new CANNON.Vec3(-1.12, wheelY, -2.05));
    this.body.addShape(wheelShape, new CANNON.Vec3(1.12, wheelY, -2.05));
    this.body.addShape(wheelShape, new CANNON.Vec3(-1.12, wheelY, 1.75));
    this.body.addShape(wheelShape, new CANNON.Vec3(1.12, wheelY, 1.75));

    this.world.addBody(this.body);

    this.onBodyCollideBound = this.handleBodyCollide.bind(this);
    this.body.addEventListener('collide', this.onBodyCollideBound);

    // Initialize position & visual sync
    this.resetTruck(this.spawnPos, this.spawnYaw);

    // Bind & attach input listeners
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onWindowBlurBound = this.handleWindowBlur.bind(this);
    this.onGamepadConnectedBound = this.refreshGamepadConnection.bind(this);
    this.onGamepadDisconnectedBound = this.refreshGamepadConnection.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextMenuBound = this.handleContextMenu.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onWindowBlurBound);
    window.addEventListener('gamepadconnected', this.onGamepadConnectedBound);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    window.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    window.addEventListener('wheel', this.onWheelBound, { passive: false });
    window.addEventListener('contextmenu', this.onContextMenuBound);
    this.refreshGamepadConnection();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    const code = e.code;
    if (
      code === 'Space' ||
      code === 'Tab' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'AltLeft' ||
      code === 'AltRight'
    ) {
      e.preventDefault();
    }

    const wasDown = this.keysDown.has(code);
    this.keysDown.add(code);

    if (!wasDown && !e.repeat) {
      if (code === 'Space' || code === 'KeyE') this.pendingEdges.arm = true;
      if (code === 'KeyQ') {
        const dumpModifierHeld =
          e.shiftKey ||
          e.ctrlKey ||
          this.keysDown.has('ShiftLeft') ||
          this.keysDown.has('ShiftRight') ||
          this.keysDown.has('ControlLeft') ||
          this.keysDown.has('ControlRight') ||
          this.keysDown.has('KeyR');
        if (dumpModifierHeld) {
          this.pendingEdges.dumpHopperCombo = true;
        } else {
          this.pendingEdges.yeet = true;
        }
      }
      if (code === 'KeyR') {
        this.pendingEdges.compact = true;
        this.pendingEdges.radioDrop = true;
      }
      if (code === 'KeyF') this.pendingEdges.punch = true;
      if (code === 'KeyC') this.pendingEdges.camera = true;
      if (code === 'Backspace') this.pendingEdges.reset = true;
      if (code === 'Tab') this.pendingEdges.checklist = true;
      if (code === 'KeyV') {
        this.pendingEdges.recenter = true;
        this.pendingEdges.wheelBin = true;
      }
      if (code === 'KeyT') this.pendingEdges.armBeamCycle = true;
      if (code === 'KeyB') this.pendingEdges.armMultiToggle = true;
      if (code === 'KeyJ' || code === 'AltLeft' || code === 'AltRight') {
        this.pendingEdges.quadJump = true;
      }
      if (code === 'KeyG') this.pendingEdges.toggleOnFoot = true;
      if (code === 'KeyM') this.pendingEdges.toggleMech = true;
      if (code === 'KeyX') this.pendingEdges.toggleChipper = true;
      if (code === 'Enter' || code === 'NumpadEnter') this.pendingEdges.uiConfirm = true;
      if (code === 'Escape') {
        this.pendingEdges.uiCancel = true;
        this.pendingEdges.pause = true;
      }
      if (code === 'ArrowLeft') this.pendingEdges.uiNavX = -1;
      if (code === 'ArrowRight') this.pendingEdges.uiNavX = 1;
      if (code === 'ArrowUp') this.pendingEdges.uiNavY = -1;
      if (code === 'ArrowDown') this.pendingEdges.uiNavY = 1;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private handleWindowBlur(): void {
    this.keysDown.clear();
    this.isDraggingCamera = false;
    this.activePointerId = null;
    this.pointerDownButton = null;
    this.pointerTotalDrag = 0;
    this.mouseLeftHeld = false;
    this.mouseRightHeld = false;
    this.prevUiNavX = 0;
    this.prevUiNavY = 0;
    this.nextUiNavXTime = 0;
    this.nextUiNavYTime = 0;
  }

  private handlePointerDown(e: PointerEvent): void {
    // Allow left-click (0) or right-click (2) dragging to orbit the camera & aim/fire arm beams
    if (e.button !== 0 && e.button !== 2) {
      return;
    }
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

    if (e.pointerType !== 'touch') {
      if (e.button === 0) this.mouseLeftHeld = true;
      if (e.button === 2) this.mouseRightHeld = true;
    }

    if (this.armBeamModeActive && e.button === 0 && this.mouseRightHeld) {
      // Pressing LMB to fire beam while holding RMB to aim: never disrupt right-click camera aim!
      return;
    }

    if (!this.isDraggingCamera) {
      this.isDraggingCamera = true;
      this.activePointerId = e.pointerId;
      this.pointerDownButton = e.button;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.pointerTotalDrag = 0;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    } else if (e.button === 0 && this.pointerDownButton !== 0) {
      // Pressing LMB while already holding RMB: keep camera orbit smooth without jumping
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (e.pointerType !== 'touch') {
      if ((e.buttons & 1) === 0) this.mouseLeftHeld = false;
      if ((e.buttons & 2) === 0) this.mouseRightHeld = false;
    }

    const isRightClickBeamAim = this.armBeamModeActive && this.mouseRightHeld;
    if (!this.isDraggingCamera) {
      if (!isRightClickBeamAim) return;
      // Smoothly latch right-click beam aim movement even if pointerdown occurred earlier
      this.isDraggingCamera = true;
      this.activePointerId = e.pointerId;
      this.pointerDownButton = 2;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }
    if (!isRightClickBeamAim && this.activePointerId !== null && e.pointerId !== this.activePointerId) {
      return;
    }

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (dx !== 0 || dy !== 0) {
      this.pointerTotalDrag += Math.hypot(dx, dy);
      const yawSens = isRightClickBeamAim ? 0.0046 : 0.0055;
      const pitchSens = isRightClickBeamAim ? 0.0038 : 0.0045;
      this.userCamYawOffset = wrapAngleRad(this.userCamYawOffset - dx * yawSens);
      this.userCamPitchOffset = THREE.MathUtils.clamp(
        this.userCamPitchOffset + dy * pitchSens,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX,
      );
      this.timeSinceCamInput = 0;
      this.isRecenteringCamera = false;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.pointerType !== 'touch') {
      if (e.type === 'pointercancel') {
        this.mouseLeftHeld = false;
        this.mouseRightHeld = false;
      } else {
        if (e.button === 0 || (e.buttons & 1) === 0) this.mouseLeftHeld = false;
        if (e.button === 2 || (e.buttons & 2) === 0) this.mouseRightHeld = false;
      }
    }

    if (this.activePointerId === null || e.pointerId === this.activePointerId) {
      if (
        e.type === 'pointerup' &&
        e.button === 0 &&
        this.pointerDownButton === 0 &&
        !(this.armBeamModeActive && this.mouseRightHeld)
      ) {
        const netDrag = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
        if (this.pointerTotalDrag <= PUNCH_CLICK_MAX_DRAG_PX && netDrag <= PUNCH_CLICK_MAX_DRAG_PX) {
          this.pendingEdges.punch = true;
        }
      }
      // Keep camera drag alive if the other mouse button (e.g. RMB while releasing LMB) is still held
      if (e.type !== 'pointercancel' && (this.mouseLeftHeld || this.mouseRightHeld)) {
        this.pointerDownButton = this.mouseRightHeld ? 2 : 0;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        return;
      }
      this.isDraggingCamera = false;
      this.activePointerId = null;
      this.pointerDownButton = null;
      this.pointerTotalDrag = 0;
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (
      e.target instanceof Element &&
      e.target.closest('.bts-modal, .bts-modal-backdrop, .bts-depot-card, .bts-pause-card')
    ) {
      return;
    }
    e.preventDefault();
    const zoomDelta = THREE.MathUtils.clamp(e.deltaY * 0.0012, -0.14, 0.14);
    this.userCamZoom = THREE.MathUtils.clamp(
      this.userCamZoom + zoomDelta,
      CAM_ZOOM_MIN,
      CAM_ZOOM_MAX,
    );
    this.isRecenteringCamera = false;
  }

  private handleContextMenu(e: MouseEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && target.closest('.bts-modal') !== null) {
      return;
    }
    e.preventDefault();
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) {
      return null;
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad && pad.connected) {
        return pad;
      }
    }
    return null;
  }

  private refreshGamepadConnection(): void {
    this.gamepadConnected = this.getActiveGamepad() !== null;
  }

  public isGamepadConnected(): boolean {
    return this.gamepadConnected;
  }

  public setArmBeamModeActive(active: boolean): void {
    this.armBeamModeActive = active;
  }

  public pollInput(): TruckInputState {
    // --- Keyboard axes ---
    const kbForward = this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp') ? 1 : 0;
    const kbReverse = this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown') ? 1 : 0;
    const kbLeft = this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft') ? 1 : 0;
    const kbRight = this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight') ? 1 : 0;

    const kbThrottle = kbForward - kbReverse;
    const kbSteer = kbRight - kbLeft;
    const kbBrake = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const kbHorn = this.keysDown.has('KeyH');
    const kbBoost = this.keysDown.has('KeyF');

    // Consume latched keyboard / mouse rising edges
    let armActionPressed = this.pendingEdges.arm;
    let yeetPressed = this.pendingEdges.yeet;
    let compactPressed = this.pendingEdges.compact;
    let cameraTogglePressed = this.pendingEdges.camera;
    let resetPressed = this.pendingEdges.reset;
    let checklistTogglePressed = this.pendingEdges.checklist;
    let camRecenterPressed = this.pendingEdges.recenter;
    let toggleOnFootPressed = this.pendingEdges.toggleOnFoot;
    let toggleMechPressed = this.pendingEdges.toggleMech;
    let toggleChipperPressed = this.pendingEdges.toggleChipper;
    let punchPressed = this.pendingEdges.punch;
    let radioDropPressed = this.pendingEdges.radioDrop;
    let dumpHopperComboPressed = this.pendingEdges.dumpHopperCombo;
    let wheelBinPressed = this.pendingEdges.wheelBin;
    let armBeamCyclePressed = this.pendingEdges.armBeamCycle;
    let armMultiTogglePressed = this.pendingEdges.armMultiToggle;
    let quadJumpPressed = this.pendingEdges.quadJump;
    let pausePressed = this.pendingEdges.pause;
    let uiConfirmPressed = this.pendingEdges.uiConfirm;
    let uiCancelPressed = this.pendingEdges.uiCancel;
    const pendingArrowX = this.pendingEdges.uiNavX;
    const pendingArrowY = this.pendingEdges.uiNavY;

    this.pendingEdges.arm = false;
    this.pendingEdges.yeet = false;
    this.pendingEdges.compact = false;
    this.pendingEdges.camera = false;
    this.pendingEdges.reset = false;
    this.pendingEdges.checklist = false;
    this.pendingEdges.recenter = false;
    this.pendingEdges.toggleOnFoot = false;
    this.pendingEdges.toggleMech = false;
    this.pendingEdges.toggleChipper = false;
    this.pendingEdges.punch = false;
    this.pendingEdges.radioDrop = false;
    this.pendingEdges.dumpHopperCombo = false;
    this.pendingEdges.wheelBin = false;
    this.pendingEdges.armBeamCycle = false;
    this.pendingEdges.armMultiToggle = false;
    this.pendingEdges.quadJump = false;
    this.pendingEdges.pause = false;
    this.pendingEdges.uiConfirm = false;
    this.pendingEdges.uiCancel = false;
    this.pendingEdges.uiNavX = 0;
    this.pendingEdges.uiNavY = 0;

    // --- Gamepad polling ---
    let gpThrottle = 0;
    let gpSteer = 0;
    let gpBrake = false;
    let gpHorn = false;
    let gpBoost = false;
    let gpBeamAimHeld = false;
    let gpBeamFireHeld = false;
    let camOrbitX = 0;
    let camOrbitY = 0;
    let gpUiX = 0;
    let gpUiY = 0;

    const pad = this.getActiveGamepad();
    this.gamepadConnected = pad !== null;

    if (pad) {
      // Left Stick X steering (D-Pad Up/Down/Right map cleanly to On-Foot, Mech & Wood Chipper toggles)
      const rawStickX = pad.axes[0] ?? 0;
      const rawStickY = pad.axes[1] ?? 0;
      if (Math.abs(rawStickX) > GAMEPAD_DEADZONE) {
        const mag = (Math.abs(rawStickX) - GAMEPAD_DEADZONE) / (1 - GAMEPAD_DEADZONE);
        gpSteer = Math.sign(rawStickX) * Math.min(1, mag);
      }
      const dpadLeft = pad.buttons[14]?.pressed ? 1 : 0;
      const dpadRight = pad.buttons[15]?.pressed ? 1 : 0;
      const dpadUp = pad.buttons[12]?.pressed ? 1 : 0;
      const dpadDown = pad.buttons[13]?.pressed ? 1 : 0;

      // Gamepad UI modal navigation from D-Pad and Left Stick (> 0.55)
      const stickUiX =
        rawStickX > UI_NAV_STICK_THRESHOLD ? 1 : rawStickX < -UI_NAV_STICK_THRESHOLD ? -1 : 0;
      const stickUiY =
        rawStickY > UI_NAV_STICK_THRESHOLD ? 1 : rawStickY < -UI_NAV_STICK_THRESHOLD ? -1 : 0;
      gpUiX = Math.sign((dpadRight - dpadLeft) + stickUiX);
      gpUiY = Math.sign((dpadDown - dpadUp) + stickUiY);

      // Right Stick X/Y camera orbit (0.16 deadzone)
      const rawCamX = pad.axes[2] ?? 0;
      if (Math.abs(rawCamX) > RIGHT_STICK_DEADZONE) {
        const mag = (Math.abs(rawCamX) - RIGHT_STICK_DEADZONE) / (1 - RIGHT_STICK_DEADZONE);
        camOrbitX = Math.sign(rawCamX) * Math.min(1, mag);
      }
      const rawCamY = pad.axes[3] ?? 0;
      if (Math.abs(rawCamY) > RIGHT_STICK_DEADZONE) {
        const mag = (Math.abs(rawCamY) - RIGHT_STICK_DEADZONE) / (1 - RIGHT_STICK_DEADZONE);
        camOrbitY = Math.sign(rawCamY) * Math.min(1, mag);
      }

      // RT forward, LT reverse/brake (strictly driving only — NEVER reused for beam weapons!)
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      gpThrottle = THREE.MathUtils.clamp(rt - lt, -1, 1);

      // LB dedicated Turbo Nitro Boost; LT brakes when moving forward
      gpBoost = Boolean(pad.buttons[4]?.pressed);
      gpBrake = lt > 0.35 && this.prevForwardSpeed > 0.8;

      // RB Air Horn (RB rising edge also triggers Quad Spider Jump when driving the truck)
      gpHorn = Boolean(pad.buttons[5]?.pressed);

      const currArm = Boolean(pad.buttons[0]?.pressed);
      const currCompact = Boolean(pad.buttons[1]?.pressed);
      const currYeet = Boolean(pad.buttons[2]?.pressed);
      const currCamera = Boolean(pad.buttons[3]?.pressed);
      const currReset = Boolean(pad.buttons[8]?.pressed);
      const currPause = Boolean(pad.buttons[9]?.pressed);
      const currArmMultiToggle = Boolean(pad.buttons[10]?.pressed);
      const currRecenter = Boolean(pad.buttons[11]?.pressed);
      const currToggleOnFoot = Boolean(pad.buttons[12]?.pressed);
      const currToggleMech = Boolean(pad.buttons[13]?.pressed);
      const currArmBeamCycle = Boolean(pad.buttons[14]?.pressed);
      const currToggleChipper = Boolean(pad.buttons[15]?.pressed);
      const currQuadJump = Boolean(pad.buttons[5]?.pressed);

      // Conflict-free Gamepad Beam Controls: Hold X (button 2) to Aim + Hold A (button 0) to Fire when armBeamModeActive!
      const holdingShoulder = Boolean(pad.buttons[4]?.pressed || pad.buttons[5]?.pressed);
      gpBeamAimHeld = this.armBeamModeActive && currYeet && !holdingShoulder;
      gpBeamFireHeld = gpBeamAimHeld && currArm;

      if (currArm && !this.prevGamepadButtons.arm) {
        if (!gpBeamAimHeld) {
          armActionPressed = true;
        }
        uiConfirmPressed = true;
      }
      if (currYeet && !this.prevGamepadButtons.yeet) {
        if (holdingShoulder) {
          dumpHopperComboPressed = true;
          yeetPressed = false;
        } else if (!this.armBeamModeActive) {
          yeetPressed = true;
        }
        punchPressed = true;
      }
      if (currCompact && !this.prevGamepadButtons.compact) {
        compactPressed = true;
        radioDropPressed = true;
        uiCancelPressed = true;
      }
      if (currCamera && !this.prevGamepadButtons.camera) {
        cameraTogglePressed = true;
        wheelBinPressed = true;
      }
      if (currReset && !this.prevGamepadButtons.reset) resetPressed = true;
      if (currPause && !this.prevGamepadButtons.pause) pausePressed = true;
      if (currArmMultiToggle && !this.prevGamepadButtons.armMultiToggle) {
        armMultiTogglePressed = true;
      }
      if (currRecenter && !this.prevGamepadButtons.recenter) camRecenterPressed = true;
      if (currToggleOnFoot && !this.prevGamepadButtons.toggleOnFoot) toggleOnFootPressed = true;
      if (currToggleMech && !this.prevGamepadButtons.toggleMech) toggleMechPressed = true;
      if (currArmBeamCycle && !this.prevGamepadButtons.armBeamCycle) armBeamCyclePressed = true;
      if (currToggleChipper && !this.prevGamepadButtons.toggleChipper) toggleChipperPressed = true;
      if (currQuadJump && !this.prevGamepadButtons.quadJump) quadJumpPressed = true;

      this.prevGamepadButtons = {
        arm: currArm,
        yeet: currYeet,
        compact: currCompact,
        camera: currCamera,
        reset: currReset,
        pause: currPause,
        recenter: currRecenter,
        toggleOnFoot: currToggleOnFoot,
        toggleMech: currToggleMech,
        toggleChipper: currToggleChipper,
        armBeamCycle: currArmBeamCycle,
        armMultiToggle: currArmMultiToggle,
        quadJump: currQuadJump,
      };
    } else {
      this.prevGamepadButtons = {
        arm: false,
        yeet: false,
        compact: false,
        camera: false,
        reset: false,
        pause: false,
        recenter: false,
        toggleOnFoot: false,
        toggleMech: false,
        toggleChipper: false,
        armBeamCycle: false,
        armMultiToggle: false,
        quadJump: false,
      };
    }

    // Rising-edge + 0.22s repeat-throttled UI navigation (Arrow keys + Gamepad D-Pad + Left Stick)
    const nowSec = typeof performance !== 'undefined' ? performance.now() * 0.001 : Date.now() * 0.001;
    const kbUiX = (this.keysDown.has('ArrowRight') ? 1 : 0) - (this.keysDown.has('ArrowLeft') ? 1 : 0);
    const kbUiY = (this.keysDown.has('ArrowDown') ? 1 : 0) - (this.keysDown.has('ArrowUp') ? 1 : 0);
    const rawUiX = Math.sign(kbUiX + gpUiX);
    const rawUiY = Math.sign(kbUiY + gpUiY);

    let uiNavX = 0;
    if (rawUiX !== 0) {
      if (rawUiX !== this.prevUiNavX || nowSec >= this.nextUiNavXTime) {
        uiNavX = rawUiX;
        this.nextUiNavXTime = nowSec + UI_NAV_REPEAT_SEC;
      }
    } else {
      if (pendingArrowX !== 0) {
        uiNavX = pendingArrowX;
      }
      this.nextUiNavXTime = 0;
    }
    this.prevUiNavX = rawUiX;

    let uiNavY = 0;
    if (rawUiY !== 0) {
      if (rawUiY !== this.prevUiNavY || nowSec >= this.nextUiNavYTime) {
        uiNavY = rawUiY;
        this.nextUiNavYTime = nowSec + UI_NAV_REPEAT_SEC;
      }
    } else {
      if (pendingArrowY !== 0) {
        uiNavY = pendingArrowY;
      }
      this.nextUiNavYTime = 0;
    }
    this.prevUiNavY = rawUiY;

    if (dumpHopperComboPressed) {
      yeetPressed = false;
    }

    const throttle = THREE.MathUtils.clamp(kbThrottle + gpThrottle, -1, 1);
    const steer = THREE.MathUtils.clamp(kbSteer + gpSteer, -1, 1);

    const armBeamAimHeld =
      this.keysDown.has('KeyZ') || this.mouseRightHeld || gpBeamAimHeld;
    const armBeamFireHeld =
      armBeamAimHeld &&
      (this.mouseLeftHeld || this.keysDown.has('KeyE') || gpBeamFireHeld);

    // Suppress normal claw-grab & yeet while actively aiming a deployed beam weapon!
    if (this.armBeamModeActive && armBeamAimHeld) {
      armActionPressed = false;
      yeetPressed = false;
    }

    return {
      throttle,
      steer,
      brake: kbBrake || gpBrake,
      horn: kbHorn || gpHorn,
      armActionPressed,
      yeetPressed,
      compactPressed,
      cameraTogglePressed,
      resetPressed,
      checklistTogglePressed,
      camOrbitX,
      camOrbitY,
      camRecenterPressed,
      boost: kbBoost || gpBoost,
      toggleOnFootPressed,
      toggleMechPressed,
      toggleChipperPressed,
      punchPressed,
      radioDropPressed,
      dumpHopperComboPressed,
      wheelBinPressed,
      armBeamCyclePressed,
      armMultiTogglePressed,
      armBeamAimHeld,
      armBeamFireHeld,
      quadJumpPressed,
      pausePressed,
      uiNavX,
      uiNavY,
      uiConfirmPressed,
      uiCancelPressed,
    };
  }

  public triggerCameraShake(intensity: number, duration = 0.32): void {
    const clampedIntensity = THREE.MathUtils.clamp(intensity, 0, 1.5);
    const clampedDuration = Math.max(0.05, duration);
    const currentEffective =
      this.shakeIntensity * (this.shakeRemaining / Math.max(0.001, this.shakeDuration));
    if (clampedIntensity >= currentEffective) {
      this.shakeIntensity = clampedIntensity;
      this.shakeDuration = clampedDuration;
      this.shakeRemaining = clampedDuration;
    } else {
      this.shakeRemaining = Math.max(this.shakeRemaining, clampedDuration * 0.5);
    }
  }

  public setSurface(surface: 'road' | 'lawn' | 'ice'): void {
    this.surface = surface;
  }

  public setDrunkLevel(level: number): void {
    this.drunkLevel = Number.isFinite(level) ? THREE.MathUtils.clamp(level, 0, 10) : 0;
  }

  public getDrunkLevel(): number {
    return this.drunkLevel;
  }

  public setHeadlightIntensity(factor: number): void {
    const t = THREE.MathUtils.clamp(factor, 0, 1);
    const spotIntensity = t * 4.5;
    const spotVisible = factor > 0.02;
    const matEmissive = THREE.MathUtils.lerp(0.25, 2.2, t);
    if (this.rig.headlightSpots) {
      for (let i = 0; i < this.rig.headlightSpots.length; i++) {
        const spot = this.rig.headlightSpots[i];
        spot.intensity = spotIntensity;
        spot.visible = spotVisible;
      }
    }
    if (this.rig.headlightMats) {
      for (let i = 0; i < this.rig.headlightMats.length; i++) {
        this.rig.headlightMats[i].emissiveIntensity = matEmissive;
      }
    }
  }

  public triggerHopperBounce(strength = 1.0): void {
    const s = THREE.MathUtils.clamp(strength, 0.1, 3.0);
    this.springBounceVel -= 2.4 * s;
    this.springPitchVel -= 0.55 * s;
    // Slight playful physics nudge downward on the real body too
    this.body.velocity.y = Math.min(this.body.velocity.y, -0.35 * s);
  }

  public resetTruck(pos?: THREE.Vector3, yaw?: number): void {
    const targetPos = pos ?? this.spawnPos;
    const targetYaw = yaw ?? this.spawnYaw;

    this.body.position.set(targetPos.x, targetPos.y + BODY_CENTER_Y, targetPos.z);
    this.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), targetYaw);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);

    this.currentSteer = 0;
    this.prevForwardSpeed = 0;
    this.prevVerticalSpeed = 0;
    this.boostLevel = 100;
    this.isBoosting = false;
    this.isAirborne = false;
    this.airTimeSeconds = 0;
    this.shakeIntensity = 0;
    this.shakeRemaining = 0;
    this.drunkCamRoll = 0;
    this.springBounceY = 0;
    this.springBounceVel = 0;
    this.springRoll = 0;
    this.springRollVel = 0;
    this.springPitch = 0;
    this.springPitchVel = 0;
    this.userCamYawOffset = 0;
    this.userCamPitchOffset = 0;
    this.userCamZoom = 1.0;
    this.timeSinceCamInput = 0;
    this.isRecenteringCamera = false;
    this.cameraInitialized = false;
    this.skidDistAccum = 0;
    this.bloodyTireTimer = 0;
    this.bloodyTireAccum = 0;
    this.damageCooldown = 0.5;

    if (this.rig.boostFlameMeshes) {
      for (let i = 0; i < this.rig.boostFlameMeshes.length; i++) {
        this.rig.boostFlameMeshes[i].visible = false;
      }
    }
    for (let i = 0; i < this.wheelParticles.length; i++) {
      this.wheelParticles[i].active = false;
      this.wheelParticles[i].mesh.visible = false;
    }
    this.clearDamageSmokeParticles();

    this.syncVisualRigRoot();
    this.rig.bodyGroup.position.set(0, 0, 0);
    this.rig.bodyGroup.rotation.set(0, 0, 0);
    this.updateDamageVisuals();
  }

  public triggerBloodyTires(durationSeconds = 4.8): void {
    this.bloodyTireTimer = Math.max(this.bloodyTireTimer, durationSeconds);
  }

  public getBody(): CANNON.Body {
    return this.body;
  }

  public getRig(): TruckVisualRig {
    return this.rig;
  }

  public applyArmorUpgrade(tier: number): void {
    const clampedTier = THREE.MathUtils.clamp(Math.round(tier), 0, 3);
    const newMaxHp = TRUCK_ARMOR_MAX_HP[clampedTier];
    const prevMax = Math.max(1, this.truckMaxHp);
    const upgraded = newMaxHp > this.truckMaxHp;
    this.truckArmorTier = clampedTier;
    this.truckMaxHp = newMaxHp;
    if (upgraded) {
      this.truckHp = newMaxHp;
      this.isTotalled = false;
    } else {
      this.truckHp = Math.min(newMaxHp, Math.round((this.truckHp / prevMax) * newMaxHp));
    }
    this.updateDamageVisuals();
  }

  public takeDamage(amount: number, source = 'Crash'): void {
    if (!Number.isFinite(amount) || amount < 1) return;
    if (this.isTotalled) return;
    if (this.damageCooldown > 0 && source !== 'Explosion') return;

    this.damageCooldown = source === 'Explosion' ? 0.15 : 0.35;
    const dmg = Math.max(1, Math.round(amount));
    this.truckHp = Math.max(0, this.truckHp - dmg);
    this.updateDamageVisuals();

    this.triggerCameraShake(Math.min(0.85, 0.18 + dmg * 0.025), 0.24);
    this.triggerHopperBounce(Math.min(1.5, 0.35 + dmg * 0.035));

    this.callbacks?.onTruckDamaged?.(dmg, this.truckHp, this.truckMaxHp, source);

    if (this.truckHp <= 0 && !this.isTotalled) {
      this.isTotalled = true;
      this.isBoosting = false;
      this.callbacks?.onTruckTotalled?.();
    }
  }

  public repairToFull(): void {
    this.truckHp = this.truckMaxHp;
    this.isTotalled = false;
    this.damageCooldown = 0;
    this.updateDamageVisuals();
    this.clearDamageSmokeParticles();
  }

  public getTruckHp(): number {
    return this.truckHp;
  }

  public getTruckMaxHp(): number {
    return this.truckMaxHp;
  }

  public getRepairCost(): number {
    if (this.truckHp >= this.truckMaxHp) return 0;
    return Math.max(15, Math.round((1 - this.truckHp / Math.max(1, this.truckMaxHp)) * 140));
  }

  private handleBodyCollide(ev: TruckCollideEventLike): void {
    if (this.isTotalled || this.damageCooldown > 0) return;
    const other = ev.body;
    if (!other) return;

    const otherGroup = other.collisionFilterGroup;
    const isSolidWorld = (otherGroup & COLLISION_GROUPS.STATIC) !== 0;
    const isVehicle = (otherGroup & COLLISION_GROUPS.VEHICLE) !== 0;
    const isHeavyDebris = (otherGroup & COLLISION_GROUPS.DEBRIS) !== 0 && other.mass >= 250;

    // Ignore ground, wheelie bins, tiny props, locals, rubbish, and light debris
    if (!isSolidWorld && !isVehicle && !isHeavyDebris) return;
    if (other.mass > 0 && other.mass < 250) return;

    // Ignore predominantly vertical ramp / floor bumps against static geometry
    if (isSolidWorld && Math.abs(ev.contact.ni.y) > 0.72) return;

    const impactSpeed = Math.abs(ev.contact.getImpactVelocityAlongNormal());
    if (impactSpeed <= CRASH_IMPACT_THRESHOLD) return;

    const rawDamage = Math.min(18, (impactSpeed - 9.0) * 1.45);
    const armorMult = TRUCK_ARMOR_CRASH_MULT[this.truckArmorTier] ?? 1.0;
    const scaledDamage = rawDamage * armorMult;
    if (scaledDamage < 1) return;

    const source = isVehicle ? 'Vehicle Crash' : isHeavyDebris ? 'Falling Rubble' : 'Crash';
    this.takeDamage(scaledDamage, source);
  }

  private updateDamageVisuals(): void {
    const ratio = this.truckMaxHp > 0 ? this.truckHp / this.truckMaxHp : 1;
    updateTruckVisualDamage(this.rig, ratio);
  }

  private clearDamageSmokeParticles(): void {
    this.damageSmokeEmitAccum = 0;
    this.damageSparkEmitAccum = 0;
    for (let i = 0; i < this.damageSmokeParticles.length; i++) {
      this.damageSmokeParticles[i].active = false;
      this.damageSmokeParticles[i].mesh.visible = false;
    }
  }

  private updateDamageSmoke(dt: number): void {
    const ratio = this.truckMaxHp > 0 ? this.truckHp / this.truckMaxHp : 1;

    if (ratio < 0.45) {
      const critical = ratio < 0.22 || this.isTotalled;
      const smokeRate = critical ? 14.0 : 7.5;
      this.damageSmokeEmitAccum += smokeRate * dt;
      while (this.damageSmokeEmitAccum >= 1) {
        this.damageSmokeEmitAccum -= 1;
        this.spawnDamageSmokeParticle(false, critical);
      }

      if (critical) {
        this.damageSparkEmitAccum += 5.5 * dt;
        while (this.damageSparkEmitAccum >= 1) {
          this.damageSparkEmitAccum -= 1;
          this.spawnDamageSmokeParticle(true, true);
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
        const puffScale = p.baseScale * (0.55 + t * 1.9) * (1 - t * t * 0.55);
        p.mesh.scale.setScalar(Math.max(0.05, puffScale));
      }

      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
    }
  }

  private spawnDamageSmokeParticle(isSpark: boolean, critical: boolean): void {
    const p = this.damageSmokeParticles[this.damageSmokeCursor];
    this.damageSmokeCursor = (this.damageSmokeCursor + 1) % this.damageSmokeParticles.length;

    // Emit from cab hood / front grille seam so rising smoke plumes clear the cab roof cleanly
    this.tmpWheelLocal.set(
      this.damageSmokeAnchorLocal.x + (Math.random() - 0.5) * 0.95,
      this.damageSmokeAnchorLocal.y + 0.35 + Math.random() * 0.25,
      this.damageSmokeAnchorLocal.z - 0.52 + (Math.random() - 0.5) * 0.18,
    );
    this.tmpWheelWorld
      .copy(this.tmpWheelLocal)
      .applyQuaternion(this.rig.root.quaternion)
      .add(this.rig.root.position);

    p.active = true;
    p.isSpark = isSpark;
    p.age = 0;

    if (isSpark) {
      p.mesh.material = this.damageSparkMat;
      p.maxAge = 0.26 + Math.random() * 0.22;
      p.baseScale = 0.26 + Math.random() * 0.2;
      p.vel.set(
        this.body.velocity.x * 0.25 + (Math.random() - 0.5) * 3.8 + this.tmpForwardXZ.x * 1.4,
        2.2 + Math.random() * 2.6,
        this.body.velocity.z * 0.25 + (Math.random() - 0.5) * 3.8 + this.tmpForwardXZ.z * 1.4,
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 14.0,
        (Math.random() - 0.5) * 14.0,
        (Math.random() - 0.5) * 14.0,
      );
    } else {
      p.mesh.material = critical && Math.random() < 0.72 ? this.damageSmokeBlackMat : this.damageSmokeGreyMat;
      p.maxAge = (critical ? 0.95 : 0.75) + Math.random() * 0.45;
      p.baseScale = (critical ? 1.05 : 0.78) + Math.random() * 0.48;
      p.vel.set(
        this.body.velocity.x * 0.25 - this.tmpForwardXZ.x * 0.8 + (Math.random() - 0.5) * 1.1,
        (critical ? 2.8 : 2.1) + Math.random() * 1.1,
        this.body.velocity.z * 0.25 - this.tmpForwardXZ.z * 0.8 + (Math.random() - 0.5) * 1.1,
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 2.6,
        (Math.random() - 0.5) * 2.6,
        (Math.random() - 0.5) * 2.6,
      );
    }

    p.mesh.position.copy(this.tmpWheelWorld);
    p.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    p.mesh.scale.setScalar(p.baseScale * 0.55);
    p.mesh.visible = true;
  }

  public applyTurboUpgrade(turboTier: number): void {
    if (turboTier >= 2) {
      this.boostForwardSpeed = 34.0;
      this.boostDrainRate = 18.0;
      this.boostRechargeRate = 29.0;
    } else if (turboTier === 1) {
      this.boostForwardSpeed = 30.0;
      this.boostDrainRate = 24.0;
      this.boostRechargeRate = 22.0;
    } else {
      this.boostForwardSpeed = 26.5;
      this.boostDrainRate = 32.0;
      this.boostRechargeRate = 16.0;
    }
  }

  public setAmphibiousMode(unlocked: boolean): void {
    this.amphibiousUnlocked = unlocked;
    this.snorkelGroup.visible = unlocked;
  }

  public isAmphibiousUnlocked(): boolean {
    return this.amphibiousUnlocked;
  }

  public getSubmersionRatio(waterSurfaceY: number | null): number {
    if (waterSurfaceY === null) return 0;
    const truckBaseY = this.body.position.y - BODY_CENTER_Y;
    return THREE.MathUtils.clamp((waterSurfaceY - truckBaseY) / 3.0, 0, 1);
  }

  private buildAmphibiousSnorkel(): void {
    this.snorkelGroup.name = 'AmphibiousSnorkel';

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.snorkelGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.snorkelMaterials.push(m);
      return m;
    };

    const matteBlackMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d2229,
        roughness: 0.78,
        metalness: 0.14,
        flatShading: true,
      }),
    );
    const intakeYellowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffcf1f,
        roughness: 0.42,
        metalness: 0.08,
        flatShading: true,
      }),
    );
    const grilleDarkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0e1217,
        roughness: 0.9,
        metalness: 0.1,
        flatShading: true,
      }),
    );
    const diveLightMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x67f2ff,
        emissive: 0x22d3ee,
        emissiveIntensity: 2.1,
        roughness: 0.18,
        metalness: 0.1,
        flatShading: true,
      }),
    );

    const sx = 1.17;
    const sz = -2.93;

    // 1. Lower fender intake duct connecting cab side into the vertical snorkel riser
    const fenderElbow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.2, 0.44)), matteBlackMat);
    fenderElbow.position.set(sx - 0.06, 1.5, sz + 0.18);
    fenderElbow.castShadow = true;
    this.snorkelGroup.add(fenderElbow);

    // Lower elbow joint
    const lowerJoint = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.115, 0.115, 0.22, 8)),
      matteBlackMat,
    );
    lowerJoint.position.set(sx, 1.52, sz);
    lowerJoint.castShadow = true;
    this.snorkelGroup.add(lowerJoint);

    // 2. Chunky vertical black A-pillar snorkel pipe rising above cab roof
    const riserPipe = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.088, 0.098, 1.68, 8)),
      matteBlackMat,
    );
    riserPipe.position.set(sx, 2.36, sz + 0.02);
    riserPipe.rotation.x = -0.03;
    riserPipe.castShadow = true;
    this.snorkelGroup.add(riserPipe);

    // Twin yellow mounting clamps + A-pillar tie brackets
    const clampGeo = trackGeo(new THREE.CylinderGeometry(0.112, 0.112, 0.09, 8));
    const bracketGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.07, 0.09));
    for (const cy of [1.98, 2.66]) {
      const clamp = new THREE.Mesh(clampGeo, intakeYellowMat);
      clamp.position.set(sx, cy, sz + 0.02);
      this.snorkelGroup.add(clamp);

      const bracket = new THREE.Mesh(bracketGeo, matteBlackMat);
      bracket.position.set(sx - 0.1, cy, sz + 0.04);
      this.snorkelGroup.add(bracket);
    }

    // 3. Cute chunky yellow air-ram intake cap at top (y ~ 3.28, cleanly above cab roof)
    const neckCollar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.11, 0.095, 0.14, 8)),
      intakeYellowMat,
    );
    neckCollar.position.set(sx, 3.16, sz + 0.04);
    neckCollar.castShadow = true;
    this.snorkelGroup.add(neckCollar);

    const intakeHead = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.22, 0.3)), intakeYellowMat);
    intakeHead.position.set(sx, 3.3, sz - 0.01);
    intakeHead.castShadow = true;
    this.snorkelGroup.add(intakeHead);

    const capDome = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.1, 0.13, 0.07, 8)),
      matteBlackMat,
    );
    capDome.position.set(sx, 3.44, sz + 0.01);
    this.snorkelGroup.add(capDome);

    const intakeGrille = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 0.15, 0.05)), grilleDarkMat);
    intakeGrille.position.set(sx, 3.3, sz - 0.15);
    this.snorkelGroup.add(intakeGrille);

    // 4. Waterproof glowing dive-light ring mounted at the upper snorkel head facing forward
    const lightBezel = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.115, 0.032, 6, 12)),
      matteBlackMat,
    );
    lightBezel.position.set(sx, 2.94, sz - 0.09);
    this.snorkelGroup.add(lightBezel);

    const diveLightRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.088, 0.024, 6, 12)),
      diveLightMat,
    );
    diveLightRing.position.set(sx, 2.94, sz - 0.105);
    this.snorkelGroup.add(diveLightRing);
  }

  public updateOnSkiLift(dt: number, camera: THREE.PerspectiveCamera): TruckTelemetry {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsedTime += safeDt;

    if (this.damageCooldown > 0) {
      this.damageCooldown = Math.max(0, this.damageCooldown - safeDt);
    }

    // Read body orientation vectors driven by AlpineResortManager along the cable
    this.tmpQuat.set(
      this.body.quaternion.x,
      this.body.quaternion.y,
      this.body.quaternion.z,
      this.body.quaternion.w,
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

    const vx = this.body.velocity.x;
    const vz = this.body.velocity.z;
    const horizontalSpeed = Math.hypot(vx, vz);
    const forwardSpeed = vx * this.tmpForwardXZ.x + vz * this.tmpForwardXZ.z;

    this.isAirborne = false;
    this.airTimeSeconds = 0;
    this.isBoosting = false;
    this.boostLevel = Math.min(100, this.boostLevel + this.boostRechargeRate * safeDt);

    // Sync visual rig root to body driven along cable
    this.syncVisualRigRoot();

    // Gently settle bouncy suspension springs with subtle idle diesel rumble while dangling
    const springDamp = Math.exp(-6.0 * safeDt);
    this.springBounceY *= springDamp;
    this.springBounceVel *= springDamp;
    this.springRoll *= springDamp;
    this.springRollVel *= springDamp;
    this.springPitch *= springDamp;
    this.springPitchVel *= springDamp;

    this.rpmNormalized += (0.16 - this.rpmNormalized) * (1 - Math.exp(-5.0 * safeDt));
    const idleChug = Math.sin(this.elapsedTime * 18.0) * 0.011;
    this.rig.bodyGroup.rotation.set(this.springPitch, 0, this.springRoll);
    this.rig.bodyGroup.position.set(
      Math.sin(this.springRoll) * SUSPENSION_PIVOT_Y,
      this.springBounceY + idleChug,
      -Math.sin(this.springPitch) * SUSPENSION_PIVOT_Y,
    );

    // Hide turbo boost flames while hanging on lift
    if (this.rig.boostFlameMeshes) {
      for (let i = 0; i < this.rig.boostFlameMeshes.length; i++) {
        this.rig.boostFlameMeshes[i].visible = false;
      }
    }

    // Gently idle-spin dangling wheels & straighten front steer pivots
    this.wheelSpinAngle -= 0.45 * safeDt;
    for (let i = 0; i < this.rig.wheelMeshes.length; i++) {
      this.rig.wheelMeshes[i].rotation.x = this.wheelSpinAngle;
    }
    this.currentSteer *= Math.exp(-6.0 * safeDt);
    const visualSteerAngle = -this.currentSteer * MAX_VISUAL_STEER;
    for (let i = 0; i < this.rig.frontSteerPivots.length; i++) {
      this.rig.frontSteerPivots[i].rotation.y = visualSteerAngle;
    }

    // Keep roof warning beacon rotating & dim brake/reverse lights
    this.rig.beaconPivot.rotation.y += safeDt * 7.5;
    for (let i = 0; i < this.rig.brakeLightMats.length; i++) {
      this.rig.brakeLightMats[i].emissiveIntensity = 0.25;
    }
    for (let i = 0; i < this.rig.reverseLightMats.length; i++) {
      this.rig.reverseLightMats[i].emissiveIntensity = 0.05;
    }

    // Advance active hood smoke & existing wheel particles cleanly
    const liftFloorY = Math.max(0, this.body.position.y - 4.0);
    this.updateWheelParticles(safeDt, false, 0, 0, false, liftFloorY);
    this.updateDamageSmoke(safeDt);

    // Poll optional gamepad right-stick orbit so player can look around while dangling
    let camOrbitX = 0;
    let camOrbitY = 0;
    const pad = this.getActiveGamepad();
    if (pad) {
      const rx = pad.axes[2] ?? 0;
      const ry = pad.axes[3] ?? 0;
      if (Math.abs(rx) > RIGHT_STICK_DEADZONE) {
        camOrbitX = Math.sign(rx) * ((Math.abs(rx) - RIGHT_STICK_DEADZONE) / (1 - RIGHT_STICK_DEADZONE));
      }
      if (Math.abs(ry) > RIGHT_STICK_DEADZONE) {
        camOrbitY = Math.sign(ry) * ((Math.abs(ry) - RIGHT_STICK_DEADZONE) / (1 - RIGHT_STICK_DEADZONE));
      }
    }
    const liftCamInput: TruckInputState =
      camOrbitX !== 0 || camOrbitY !== 0
        ? { ...NEUTRAL_TRUCK_INPUT, camOrbitX, camOrbitY }
        : NEUTRAL_TRUCK_INPUT;

    this.updateCamera(safeDt, camera, forwardSpeed, liftCamInput, liftFloorY);

    return {
      speedKmh: horizontalSpeed * 3.6,
      forwardSpeed,
      rpmNormalized: this.rpmNormalized,
      isReversing: false,
      isHonking: false,
      isBoosting: false,
      boostLevel: this.boostLevel,
      isAirborne: false,
      airTimeSeconds: 0,
      cameraMode: this.cameraMode,
      worldPosition: this.rig.root.position.clone(),
      worldQuaternion: this.rig.root.quaternion.clone(),
      forwardDir: this.tmpForward.clone(),
      rightDir: this.tmpRight.clone(),
    };
  }

  public updateIdle(dt: number, groundFloorY = 0): TruckTelemetry {
    return this.update(dt, NEUTRAL_TRUCK_INPUT, undefined, true, groundFloorY);
  }

  public update(
    dt: number,
    input: TruckInputState,
    camera?: THREE.PerspectiveCamera,
    skipCameraUpdate = false,
    groundFloorY = 0,
  ): TruckTelemetry {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsedTime += safeDt;

    if (this.damageCooldown > 0) {
      this.damageCooldown = Math.max(0, this.damageCooldown - safeDt);
    }

    if (input.cameraTogglePressed) {
      this.cameraMode = this.cameraMode === 'follow' ? 'arm' : 'follow';
    }

    if (input.resetPressed) {
      this.resetTruck();
    }

    // Read body orientation vectors
    this.tmpQuat.set(
      this.body.quaternion.x,
      this.body.quaternion.y,
      this.body.quaternion.z,
      this.body.quaternion.w,
    );
    this.tmpForward.copy(LOCAL_FORWARD).applyQuaternion(this.tmpQuat).normalize();
    this.tmpRight.copy(LOCAL_RIGHT).applyQuaternion(this.tmpQuat).normalize();
    this.tmpUp.copy(WORLD_UP).applyQuaternion(this.tmpQuat).normalize();

    // Horizontal driving basis
    this.tmpForwardXZ.set(this.tmpForward.x, 0, this.tmpForward.z);
    if (this.tmpForwardXZ.lengthSq() < 1e-4) {
      this.tmpForwardXZ.set(0, 0, -1);
    } else {
      this.tmpForwardXZ.normalize();
    }
    this.tmpRightXZ.set(-this.tmpForwardXZ.z, 0, this.tmpForwardXZ.x).normalize();

    const vx = this.body.velocity.x;
    const vy = this.body.velocity.y;
    const vz = this.body.velocity.z;

    let forwardSpeed = vx * this.tmpForwardXZ.x + vz * this.tmpForwardXZ.z;
    let lateralSpeed = vx * this.tmpRightXZ.x + vz * this.tmpRightXZ.z;

    // Grounded heuristic (wheels touch groundFloorY — works on y = 0 roads AND sloped y < 0 Bayside seabed!)
    const isGrounded =
      this.body.position.y < groundFloorY + BODY_CENTER_Y + 0.65 && this.tmpUp.y > 0.45;

    // --- Damage Limp-Mode Speed Scaling ---
    const hpRatio = this.truckMaxHp > 0 ? this.truckHp / this.truckMaxHp : 1;
    const limpSpeedMult = this.isTotalled ? 0 : hpRatio < 0.22 ? 0.58 : hpRatio < 0.45 ? 0.82 : 1.0;
    let effectiveInputThrottle = this.isTotalled ? 0 : input.throttle;

    // --- Drunk Driving Physics: wandering steering drift, sloppy smoothing & chaotic 8-10 drink hiccup pulses ---
    const isDrunk = this.drunkLevel > 0.25;
    const drunkNorm = isDrunk ? THREE.MathUtils.clamp((this.drunkLevel - 0.25) / 9.75, 0, 1) : 0;
    let targetSteerInput = input.steer;
    let steerSmoothRate = 8.0;

    if (isDrunk) {
      const t = this.elapsedTime;
      // Low-frequency wandering weave: 1-3 drinks mild sway, 5-7 noticeable swerving, 8-10 heavy weave
      const driftWave =
        Math.sin(t * 1.1) * 0.58 +
        Math.sin(t * 2.3 + 0.85) * 0.32 +
        Math.cos(t * 0.68 + 1.9) * 0.2;
      const driftAmp = 0.06 + drunkNorm * 0.34 + drunkNorm * drunkNorm * 0.3;
      // Slightly scale down static drift when fully parked so stopped wheels only twitch lightly
      const motionGate = Math.abs(forwardSpeed) > 0.25 ? 1.0 : 0.28;
      targetSteerInput = THREE.MathUtils.clamp(
        input.steer + driftWave * driftAmp * motionGate,
        -1.15,
        1.15,
      );

      // Sloppier / delayed steering input response as drinks pile up (8.0 sober -> ~2.6 wasted)
      steerSmoothRate = THREE.MathUtils.lerp(7.2, 2.6, Math.pow(drunkNorm, 0.85));

      // Chaotic hiccup throttle surges & pedal slips at heavy intoxication (7-10 drinks)
      if (!this.isTotalled && !input.brake && this.drunkLevel >= 6.8) {
        const hiccupFactor = THREE.MathUtils.smoothstep(this.drunkLevel, 6.8, 10.0);
        const isMovingOrAccelerating =
          Math.abs(effectiveInputThrottle) > 0.05 || Math.abs(forwardSpeed) > 1.2;
        if (isMovingOrAccelerating) {
          const hiccupCycle = Math.sin(t * 3.1) * Math.sin(t * 1.37 + 0.5);
          const hiccupSpike = hiccupCycle > 0.46 ? (hiccupCycle - 0.46) / 0.54 : 0;
          const pedalWaver = Math.sin(t * 4.4 + 0.3) * 0.16 * hiccupFactor;
          const throttleSign =
            Math.abs(effectiveInputThrottle) > 0.05
              ? Math.sign(effectiveInputThrottle)
              : Math.sign(forwardSpeed);
          effectiveInputThrottle = THREE.MathUtils.clamp(
            effectiveInputThrottle + throttleSign * (hiccupSpike * 0.48 * hiccupFactor + pedalWaver),
            -1,
            1,
          );
        }
      }
    }

    // --- Turbo Diesel Nitro Boost ---
    const wantsBoost = !this.isTotalled && input.boost && effectiveInputThrottle >= -0.05 && !input.brake;
    const minBoostThreshold = this.isBoosting ? 0.1 : 2.0;
    if (wantsBoost && this.boostLevel > minBoostThreshold) {
      this.isBoosting = true;
      this.boostLevel = Math.max(0, this.boostLevel - this.boostDrainRate * safeDt);
    } else {
      this.isBoosting = false;
      this.boostLevel = Math.min(100, this.boostLevel + this.boostRechargeRate * safeDt);
    }

    // Smooth steering input (sloppier/delayed when drunk)
    this.currentSteer +=
      (targetSteerInput - this.currentSteer) * (1 - Math.exp(-steerSmoothRate * safeDt));

    // --- Arcade-Sim Driving Forces / Velocity Control ---
    const isIce = this.surface === 'ice';
    const brakeMult = isIce ? 0.25 : 1.0;
    let isBraking = false;
    if (isGrounded) {
      if (input.brake) {
        isBraking = true;
        const brakeDecel = 19.0 * brakeMult * safeDt;
        if (Math.abs(forwardSpeed) <= brakeDecel) {
          forwardSpeed = 0;
        } else {
          forwardSpeed -= Math.sign(forwardSpeed) * brakeDecel;
        }
      } else if (this.isBoosting || effectiveInputThrottle > 0.02) {
        if (forwardSpeed < -0.5) {
          // Braking from reverse before going forward
          isBraking = true;
          const reverseBrakeRate = (this.isBoosting ? 24.0 : 17.0) * brakeMult;
          forwardSpeed = Math.min(0, forwardSpeed + reverseBrakeRate * safeDt);
        } else {
          const maxForward =
            (this.isBoosting ? this.boostForwardSpeed : MAX_FORWARD_SPEED) * limpSpeedMult;
          const effectiveThrottle = this.isBoosting
            ? Math.max(effectiveInputThrottle, 1.0)
            : effectiveInputThrottle;
          const target = effectiveThrottle * maxForward;
          const accelRate = this.isBoosting
            ? BOOST_ACCEL
            : forwardSpeed < target
              ? isIce
                ? 7.2
                : 11.5
              : isIce
                ? 2.2
                : 5.5;
          const delta = target - forwardSpeed;
          const step = THREE.MathUtils.clamp(delta, -accelRate * safeDt, accelRate * safeDt);
          forwardSpeed += step;
        }
      } else if (effectiveInputThrottle < -0.02) {
        if (forwardSpeed > 0.5) {
          // Braking from forward before entering reverse
          isBraking = true;
          forwardSpeed = Math.max(0, forwardSpeed - 17.0 * brakeMult * safeDt);
        } else {
          const target = effectiveInputThrottle * MAX_REVERSE_SPEED * limpSpeedMult;
          const accelRate = forwardSpeed > target ? (isIce ? 5.2 : 8.5) : 5.0;
          const delta = target - forwardSpeed;
          const step = THREE.MathUtils.clamp(delta, -accelRate * safeDt, accelRate * safeDt);
          forwardSpeed += step;
        }
      } else {
        // Gentle rolling resistance / diesel engine braking (extra glide on black ice!)
        const coastDecel = (this.isTotalled ? 8.5 : isIce ? 1.35 : 3.8) * safeDt;
        if (Math.abs(forwardSpeed) <= coastDecel) {
          forwardSpeed = 0;
        } else {
          forwardSpeed -= Math.sign(forwardSpeed) * coastDecel;
        }
      }

      // Strong lateral traction on dry surfaces; dramatically slippery 0.13x grip on black ice!
      const baseLateralGrip = input.brake ? 3.2 : 8.8;
      const lateralGrip = isIce ? baseLateralGrip * 0.13 : baseLateralGrip;
      lateralSpeed *= Math.exp(-lateralGrip * safeDt);

      // Reconstruct horizontal velocity
      this.body.velocity.x =
        this.tmpForwardXZ.x * forwardSpeed + this.tmpRightXZ.x * lateralSpeed;
      this.body.velocity.z =
        this.tmpForwardXZ.z * forwardSpeed + this.tmpRightXZ.z * lateralSpeed;

      // Speed-sensitive steering (inverts naturally in reverse; reduced 0.42x turn-in bite on black ice!)
      const absSpeed = Math.abs(forwardSpeed);
      let targetYawRate = 0;
      if (absSpeed > 0.12) {
        const dirSign = Math.sign(forwardSpeed);
        const lowSpeedRamp = THREE.MathUtils.smoothstep(absSpeed, 0.12, 3.2);
        const highSpeedTaper = THREE.MathUtils.lerp(1.0, 0.62, Math.min(absSpeed / MAX_FORWARD_SPEED, 1));
        const maxTurnRate = isIce ? 2.05 * 0.42 : 2.05; // rad/s
        // Forward is -Z, Right is +X => turning right (steer > 0) requires negative yaw velocity
        targetYawRate = -this.currentSteer * maxTurnRate * lowSpeedRamp * highSpeedTaper * dirSign;

        // Tapping Turbo Boost on black ice induces hilarious fishtail spin-outs!
        if (isIce && this.isBoosting && absSpeed > 2.8) {
          const spinDir =
            Math.abs(this.currentSteer) > 0.08
              ? -Math.sign(this.currentSteer)
              : Math.sin(this.elapsedTime * 5.2) >= 0
                ? 1
                : -1;
          targetYawRate += spinDir * (1.85 + Math.abs(this.currentSteer) * 1.45) * dirSign;
        }
      }

      const yawBlend = 1 - Math.exp(-(isIce ? 4.8 : 10.5) * safeDt);
      this.body.angularVelocity.y += (targetYawRate - this.body.angularVelocity.y) * yawBlend;
    }

    // --- Soft Upright Stabilization (keeps truck bouncy without flipping over) ---
    this.tmpTiltAxis.crossVectors(this.tmpUp, WORLD_UP);
    const tiltSin = this.tmpTiltAxis.length();
    if (tiltSin > 0.001) {
      const uprightGain = this.tmpUp.y < 0.5 ? 24.0 : 12.5;
      const dampGain = 4.2;
      this.body.angularVelocity.x +=
        (this.tmpTiltAxis.x * uprightGain - this.body.angularVelocity.x * dampGain) * safeDt;
      this.body.angularVelocity.z +=
        (this.tmpTiltAxis.z * uprightGain - this.body.angularVelocity.z * dampGain) * safeDt;
    } else {
      const damp = Math.exp(-4.0 * safeDt);
      this.body.angularVelocity.x *= damp;
      this.body.angularVelocity.z *= damp;
    }

    // Clamp pitch/roll angular velocity so kerb impacts feel punchy without wild tumbling
    this.body.angularVelocity.x = THREE.MathUtils.clamp(this.body.angularVelocity.x, -2.6, 2.6);
    this.body.angularVelocity.z = THREE.MathUtils.clamp(this.body.angularVelocity.z, -2.6, 2.6);

    // --- Visual Rig Sync ---
    this.syncVisualRigRoot();

    // --- Airtime Stunt Detection ---
    if (!isGrounded && (this.isAirborne || this.body.position.y > groundFloorY + BODY_CENTER_Y + 0.65)) {
      this.isAirborne = true;
      this.airTimeSeconds += safeDt;
    } else if (isGrounded && this.isAirborne) {
      const landedAirTime = this.airTimeSeconds;
      this.isAirborne = false;
      this.airTimeSeconds = 0;
      if (landedAirTime >= AIRTIME_STUNT_THRESHOLD) {
        this.triggerHopperBounce(Math.min(2.2, 0.8 + landedAirTime * 0.8));
        this.triggerCameraShake(0.35, 0.25);
        this.callbacks?.onAirtimeLanded?.(landedAirTime, this.rig.root.position.clone());
      }
    }

    // --- Simulated Diesel RPM ---
    const speedRatio = Math.min(Math.abs(forwardSpeed) / MAX_FORWARD_SPEED, 1);
    const gearMod = (speedRatio * 3.0) % 1.0;
    const throttleBoost = Math.abs(effectiveInputThrottle) * 0.42 + (this.isBoosting ? 0.32 : 0);
    const targetRpm = this.isTotalled
      ? 0.05
      : THREE.MathUtils.clamp(
          0.15 + speedRatio * 0.35 + gearMod * 0.22 + throttleBoost,
          0.12,
          1.0,
        );
    this.rpmNormalized += (targetRpm - this.rpmNormalized) * (1 - Math.exp(-7.0 * safeDt));

    // --- Bouncy Arcade Suspension Animation on bodyGroup ---
    const longAccel = THREE.MathUtils.clamp((forwardSpeed - this.prevForwardSpeed) / safeDt, -16, 22);
    const vertAccel = THREE.MathUtils.clamp((vy - this.prevVerticalSpeed) / safeDt, -20, 20);
    this.prevForwardSpeed = forwardSpeed;
    this.prevVerticalSpeed = vy;

    // Outward lean during turns: right turn (angVel.y < 0) while forward => lean left (+roll around +Z)
    const lateralAccel = forwardSpeed * -this.body.angularVelocity.y;
    const targetRoll = THREE.MathUtils.clamp(lateralAccel * 0.014, -0.15, 0.15);
    // Squat rear on throttle (+pitch around +X), extra punchy pitch-back on Turbo Boost, dive nose on brake (-pitch)
    const boostPitchKick = this.isBoosting ? 0.055 : 0;
    const targetPitch = THREE.MathUtils.clamp(longAccel * 0.008 + boostPitchKick, -0.12, 0.16);

    // Feed kerb / vertical bumps into vertical suspension spring
    if (Math.abs(vertAccel) > 2.2) {
      this.springBounceVel -= THREE.MathUtils.clamp(vertAccel * 0.055, -1.6, 1.6);
    }

    // Spring-damper integration
    const bounceStiff = 78.0;
    const bounceDamp = 8.2;
    this.springBounceVel += (-bounceStiff * this.springBounceY - bounceDamp * this.springBounceVel) * safeDt;
    this.springBounceY = THREE.MathUtils.clamp(this.springBounceY + this.springBounceVel * safeDt, -0.24, 0.22);

    const rollStiff = 68.0;
    const rollDamp = 9.5;
    this.springRollVel += (rollStiff * (targetRoll - this.springRoll) - rollDamp * this.springRollVel) * safeDt;
    this.springRoll = THREE.MathUtils.clamp(this.springRoll + this.springRollVel * safeDt, -0.22, 0.22);

    const pitchStiff = 62.0;
    const pitchDamp = 9.0;
    this.springPitchVel +=
      (pitchStiff * (targetPitch - this.springPitch) - pitchDamp * this.springPitchVel) * safeDt;
    this.springPitch = THREE.MathUtils.clamp(this.springPitch + this.springPitchVel * safeDt, -0.18, 0.2);

    // Subtle diesel idle chug (extra rumble while turbo boosting)
    const chugFreq = (this.isBoosting ? 32.0 : 16.0) + this.rpmNormalized * 20.0;
    const chugAmp = (this.isBoosting ? 0.02 : 0.011) + this.rpmNormalized * 0.006;
    const idleChug = Math.sin(this.elapsedTime * chugFreq) * chugAmp;

    // Apply tilt around suspension pivot height while keeping resting origin at (0, 0, 0)
    this.rig.bodyGroup.rotation.set(this.springPitch, 0, this.springRoll);
    this.rig.bodyGroup.position.set(
      Math.sin(this.springRoll) * SUSPENSION_PIVOT_Y,
      this.springBounceY + idleChug,
      -Math.sin(this.springPitch) * SUSPENSION_PIVOT_Y,
    );

    // --- Twin Turbo Boost Exhaust Flame Animation ---
    if (this.rig.boostFlameMeshes) {
      for (let i = 0; i < this.rig.boostFlameMeshes.length; i++) {
        const flame = this.rig.boostFlameMeshes[i];
        flame.visible = this.isBoosting;
        if (this.isBoosting) {
          const phase = this.elapsedTime * (38.0 + i * 19.0) + i * 2.1;
          const flickerY = 0.85 + Math.sin(phase) * 0.28 + Math.cos(phase * 1.73) * 0.14;
          const flickerXZ = 0.9 + Math.cos(phase * 1.37) * 0.18;
          flame.scale.set(flickerXZ, flickerY, flickerXZ);
          flame.rotation.y = this.elapsedTime * (i === 0 ? 11.0 : -15.0);
          flame.rotation.x = Math.sin(phase * 0.7) * 0.08;
          flame.rotation.z = Math.cos(phase * 0.85) * 0.08;
        }
      }
    }

    // --- Rear Wheel Dust / Lawn Grass Clod / Drift Smoke Emitter, Hood Damage Smoke & Skid Marks ---
    const horizontalSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    this.updateWheelParticles(safeDt, isGrounded, horizontalSpeed, lateralSpeed, input.brake, groundFloorY);
    this.updateDamageSmoke(safeDt);
    this.updateSkidMarks(safeDt, isGrounded, forwardSpeed, horizontalSpeed, lateralSpeed, input.brake, groundFloorY);
    this.updateBloodyTireMarks(safeDt, !this.isAirborne && isGrounded, forwardSpeed, groundFloorY);

    // --- Wheel Spin, Front Steering, Beacon & Lights ---
    // Forward is -Z => top of wheel moves toward -Z => negative rotation.x
    this.wheelSpinAngle -= (forwardSpeed * safeDt) / WHEEL_RADIUS;
    for (let i = 0; i < this.rig.wheelMeshes.length; i++) {
      this.rig.wheelMeshes[i].rotation.x = this.wheelSpinAngle;
    }

    // Turning right (+steer) points front (-Z) toward +X => negative rotation.y
    const visualSteerAngle = -this.currentSteer * MAX_VISUAL_STEER;
    for (let i = 0; i < this.rig.frontSteerPivots.length; i++) {
      this.rig.frontSteerPivots[i].rotation.y = visualSteerAngle;
    }

    // Rotating amber warning beacon
    this.rig.beaconPivot.rotation.y += safeDt * 7.5;

    // Brake & Reverse light emissives
    const isReversing = forwardSpeed < -0.3 || (input.throttle < -0.1 && forwardSpeed <= 0.25);
    const brakeIntensity = isBraking ? 2.2 : 0.25;
    for (let i = 0; i < this.rig.brakeLightMats.length; i++) {
      this.rig.brakeLightMats[i].emissiveIntensity = brakeIntensity;
    }
    const reverseIntensity = isReversing ? 2.4 : 0.05;
    for (let i = 0; i < this.rig.reverseLightMats.length; i++) {
      this.rig.reverseLightMats[i].emissiveIntensity = reverseIntensity;
    }

    // --- Smooth Damped Follow / Arm Camera (with Mouse & Right-Stick Orbit) ---
    if (camera && !skipCameraUpdate) {
      this.updateCamera(safeDt, camera, forwardSpeed, input, groundFloorY);
    } else if (camera && skipCameraUpdate) {
      this.camPos.copy(camera.position);
    }

    return {
      speedKmh: horizontalSpeed * 3.6,
      forwardSpeed,
      rpmNormalized: this.rpmNormalized,
      isReversing,
      isHonking: input.horn,
      isBoosting: this.isBoosting,
      boostLevel: this.boostLevel,
      isAirborne: this.isAirborne,
      airTimeSeconds: this.airTimeSeconds,
      cameraMode: this.cameraMode,
      worldPosition: this.rig.root.position.clone(),
      worldQuaternion: this.rig.root.quaternion.clone(),
      forwardDir: this.tmpForward.clone(),
      rightDir: this.tmpRight.clone(),
    };
  }

  private updateWheelParticles(
    dt: number,
    isGrounded: boolean,
    horizontalSpeed: number,
    lateralSpeed: number,
    isHandbraking: boolean,
    groundFloorY = 0,
  ): void {
    // Emit from rear wheels (RL, RR) when kicking up lawn or drifting / handbraking / boosting
    if (isGrounded) {
      const kickingLawn = this.surface === 'lawn' && horizontalSpeed > 4.0;
      const kickingSmoke =
        Math.abs(lateralSpeed) > 3.2 ||
        (isHandbraking && horizontalSpeed > 3.5) ||
        (this.isBoosting && horizontalSpeed > 1.5);

      if (kickingLawn || kickingSmoke) {
        const emitRate = kickingLawn && kickingSmoke ? 44 : this.isBoosting ? 38 : 28;
        this.wheelEmitAccum += emitRate * dt;
        while (this.wheelEmitAccum >= 1) {
          this.wheelEmitAccum -= 1;
          let kind: 'grass' | 'dirt' | 'smoke';
          if (kickingLawn && kickingSmoke) {
            const r = Math.random();
            kind = r < 0.42 ? 'grass' : r < 0.65 ? 'dirt' : 'smoke';
          } else if (kickingLawn) {
            kind = Math.random() < 0.65 ? 'grass' : 'dirt';
          } else {
            kind = 'smoke';
          }
          this.spawnWheelParticle(this.wheelEmitSide, kind, horizontalSpeed);
          this.wheelEmitSide = this.wheelEmitSide === -1 ? 1 : -1;
        }
      } else {
        this.wheelEmitAccum = Math.min(this.wheelEmitAccum, 0.5);
      }
    }

    // Advance active particles
    for (let i = 0; i < this.wheelParticles.length; i++) {
      const p = this.wheelParticles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      const lifeT = p.age / p.maxAge;
      if (p.kind === 'smoke') {
        p.vel.x *= Math.exp(-2.8 * dt);
        p.vel.z *= Math.exp(-2.8 * dt);
        p.vel.y += 0.45 * dt;
        const puffScale = p.baseScale * (0.65 + lifeT * 1.55) * (1 - lifeT * lifeT * 0.55);
        p.mesh.scale.setScalar(Math.max(0.05, puffScale));
      } else {
        p.vel.y -= 11.5 * dt;
        const clodScale = p.baseScale * (1 - lifeT * 0.72);
        p.mesh.scale.setScalar(Math.max(0.05, clodScale));
      }

      p.mesh.position.addScaledVector(p.vel, dt);
      const minParticleY = groundFloorY + 0.06;
      if (p.mesh.position.y < minParticleY) {
        p.mesh.position.y = minParticleY;
        if (p.vel.y < 0) p.vel.y *= -0.25;
      }
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
    }
  }

  private spawnWheelParticle(
    side: -1 | 1,
    kind: 'grass' | 'dirt' | 'smoke',
    horizontalSpeed: number,
  ): void {
    const p = this.wheelParticles[this.wheelParticleCursor];
    this.wheelParticleCursor = (this.wheelParticleCursor + 1) % this.wheelParticles.length;

    // Rear wheel ground contact point in truck local space (RL/RR at x = +-1.18, z = +1.75)
    this.tmpWheelLocal.set(
      side * 1.18 + (Math.random() - 0.5) * 0.24,
      0.14 + Math.random() * 0.1,
      1.85 + (Math.random() - 0.5) * 0.22,
    );
    this.tmpWheelWorld
      .copy(this.tmpWheelLocal)
      .applyQuaternion(this.rig.root.quaternion)
      .add(this.rig.root.position);

    p.active = true;
    p.kind = kind;
    p.age = 0;

    // Kick rearward along -tmpForwardXZ with subtle lateral spread
    const rearKick = Math.min(horizontalSpeed * 0.28 + 1.4, 6.2);
    const sideSpray = (Math.random() - 0.5) * 2.2 + side * 0.65;

    if (kind === 'smoke') {
      p.mesh.material = Math.random() < 0.55 ? this.smokeLightMat : this.smokeDarkMat;
      p.maxAge = 0.48 + Math.random() * 0.28;
      p.baseScale = 0.85 + Math.random() * 0.55;
      p.vel.set(
        -this.tmpForwardXZ.x * (rearKick * 0.5) + this.tmpRightXZ.x * sideSpray * 0.55,
        0.65 + Math.random() * 0.85,
        -this.tmpForwardXZ.z * (rearKick * 0.5) + this.tmpRightXZ.z * sideSpray * 0.55,
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 3.5,
        (Math.random() - 0.5) * 3.5,
        (Math.random() - 0.5) * 3.5,
      );
    } else {
      p.mesh.material = kind === 'grass' ? this.grassMat : this.dirtMat;
      p.maxAge = 0.45 + Math.random() * 0.32;
      p.baseScale = kind === 'grass' ? 0.58 + Math.random() * 0.42 : 0.72 + Math.random() * 0.48;
      p.vel.set(
        -this.tmpForwardXZ.x * rearKick + this.tmpRightXZ.x * sideSpray,
        2.3 + Math.random() * 2.4,
        -this.tmpForwardXZ.z * rearKick + this.tmpRightXZ.z * sideSpray,
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 11.0,
        (Math.random() - 0.5) * 11.0,
        (Math.random() - 0.5) * 11.0,
      );
    }

    p.mesh.position.copy(this.tmpWheelWorld);
    p.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    p.mesh.scale.setScalar(p.baseScale);
    p.mesh.visible = true;
  }

  private updateSkidMarks(
    dt: number,
    isGrounded: boolean,
    forwardSpeed: number,
    horizontalSpeed: number,
    lateralSpeed: number,
    isHandbraking: boolean,
    groundFloorY = 0,
  ): void {
    if (!isGrounded) {
      this.skidDistAccum = 0;
      return;
    }

    const absSpeed = Math.abs(forwardSpeed);
    const shouldRoadSkid =
      this.surface === 'road' &&
      (Math.abs(lateralSpeed) > 2.4 ||
        (isHandbraking && absSpeed > 3.0) ||
        (this.isBoosting && absSpeed > 6.0));
    const shouldLawnRut = this.surface === 'lawn' && horizontalSpeed > 3.2;

    if (!shouldRoadSkid && !shouldLawnRut) {
      this.skidDistAccum = Math.min(this.skidDistAccum, SKID_EMIT_DISTANCE * 0.75);
      return;
    }

    this.skidDistAccum += horizontalSpeed * dt;
    if (this.skidDistAccum >= SKID_EMIT_DISTANCE) {
      this.skidDistAccum %= SKID_EMIT_DISTANCE;
      this.emitSkidPair(shouldLawnRut ? SKID_LAWN_COLOR : SKID_ROAD_COLOR, groundFloorY);
    }
  }

  private emitSkidPair(color: THREE.Color, groundFloorY = 0): void {
    const truckPos = this.rig.root.position;
    const yaw = Math.atan2(-this.tmpForwardXZ.x, -this.tmpForwardXZ.z);
    this.tmpSkidQuat.setFromAxisAngle(WORLD_UP, yaw);

    // Rear wheels RL (-1.18) and RR (+1.18) at local z = +1.75 (rearward is -tmpForwardXZ)
    for (const side of [-1, 1] as const) {
      const idx = this.skidCursor;
      this.skidCursor = (this.skidCursor + 1) % SKID_POOL_SIZE;

      this.tmpSkidPos.set(
        truckPos.x + this.tmpRightXZ.x * (side * 1.18) - this.tmpForwardXZ.x * 1.75,
        groundFloorY + SKID_Y,
        truckPos.z + this.tmpRightXZ.z * (side * 1.18) - this.tmpForwardXZ.z * 1.75,
      );
      this.tmpSkidMat4.compose(this.tmpSkidPos, this.tmpSkidQuat, this.oneScale);
      this.skidMesh.setMatrixAt(idx, this.tmpSkidMat4);
      this.skidMesh.setColorAt(idx, color);
    }

    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) {
      this.skidMesh.instanceColor.needsUpdate = true;
    }
  }

  private updateBloodyTireMarks(
    dt: number,
    isGroundedDryCapable: boolean,
    forwardSpeed: number,
    groundFloorY: number,
  ): void {
    if (this.bloodyTireTimer <= 0) {
      this.bloodyTireAccum = 0;
      return;
    }

    this.bloodyTireTimer = Math.max(0, this.bloodyTireTimer - dt);

    if (
      !isGroundedDryCapable ||
      Math.abs(forwardSpeed) <= 1.2 ||
      groundFloorY < -0.2
    ) {
      return;
    }

    this.bloodyTireAccum += Math.abs(forwardSpeed) * dt;
    if (this.bloodyTireAccum < 0.78) {
      return;
    }

    const truckPos = this.rig.root.position;
    const truckYaw = Math.atan2(-this.tmpForwardXZ.x, -this.tmpForwardXZ.z);
    const opacity = Math.min(0.92, this.bloodyTireTimer / 3.5);
    const markY = groundFloorY + 0.032;

    // 4 wheels in horizontal truck basis: FL/FR at forward +2.05 (local z = -2.05), RL/RR at forward -1.75 (local z = +1.75)
    const wheelOffsets: ReadonlyArray<readonly [number, number]> = [
      [-1.18, 2.05], // FL
      [1.18, 2.05], // FR
      [-1.18, -1.75], // RL
      [1.18, -1.75], // RR
    ];

    while (this.bloodyTireAccum >= 0.78) {
      this.bloodyTireAccum -= 0.78;
      if (!this.callbacks?.onBloodyTireMark) continue;

      for (let i = 0; i < wheelOffsets.length; i++) {
        const [sideOff, fwdOff] = wheelOffsets[i];
        const wheelPos = new THREE.Vector3(
          truckPos.x + this.tmpRightXZ.x * sideOff + this.tmpForwardXZ.x * fwdOff,
          markY,
          truckPos.z + this.tmpRightXZ.z * sideOff + this.tmpForwardXZ.z * fwdOff,
        );
        this.callbacks.onBloodyTireMark(wheelPos, truckYaw, opacity);
      }
    }
  }

  private syncVisualRigRoot(): void {
    this.tmpQuat.set(
      this.body.quaternion.x,
      this.body.quaternion.y,
      this.body.quaternion.z,
      this.body.quaternion.w,
    );
    this.rig.root.quaternion.copy(this.tmpQuat);

    this.tmpOffset.set(0, -BODY_CENTER_Y, 0).applyQuaternion(this.tmpQuat);
    this.rig.root.position.set(
      this.body.position.x + this.tmpOffset.x,
      this.body.position.y + this.tmpOffset.y,
      this.body.position.z + this.tmpOffset.z,
    );
  }

  private updateCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    forwardSpeed: number,
    input: TruckInputState,
    groundFloorY = 0,
  ): void {
    const truckPos = this.rig.root.position;

    // Handle V / R3 smooth camera recenter
    if (input.camRecenterPressed) {
      this.isRecenteringCamera = true;
    }

    // Apply right-stick camera orbit
    const isBeamCameraAiming =
      this.armBeamModeActive && (this.mouseRightHeld || Boolean(input.armBeamAimHeld));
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
    } else if (this.isDraggingCamera || isBeamCameraAiming) {
      this.timeSinceCamInput = 0;
    } else {
      this.timeSinceCamInput += dt;
    }

    // Smoothly recenter when requested, or gently drift yaw back while driving forward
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
      this.userCamYawOffset *= Math.exp(-1.5 * dt);
      if (Math.abs(this.userCamYawOffset) < 0.002) {
        this.userCamYawOffset = 0;
      }
    }

    if (this.cameraMode === 'follow') {
      const speedPullback = Math.min(Math.abs(forwardSpeed) * 0.1, 1.8);
      const backDist = 9.4 + speedPullback;
      const heightAbovePivot = 5.1 + speedPullback * 0.25 - 1.65;

      this.tmpCamPivot.copy(truckPos).addScaledVector(WORLD_UP, 1.65);

      const baseRadius = Math.hypot(backDist, heightAbovePivot);
      const basePitch = Math.atan2(heightAbovePivot, backDist);
      const radius = baseRadius * this.userCamZoom;
      const pitch = THREE.MathUtils.clamp(basePitch + this.userCamPitchOffset, 0.08, 1.32);

      // Base horizontal direction points behind the truck (-tmpForwardXZ), then orbits by userCamYawOffset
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

      // Look slightly ahead when centered behind the truck, blending to truck center while orbiting
      const forwardLead = 2.8 * Math.max(0, Math.cos(this.userCamYawOffset));
      this.tmpDesiredLook
        .copy(this.tmpCamPivot)
        .addScaledVector(this.tmpForwardXZ, forwardLead);
    } else {
      // 'arm' mode: swings smoothly to frame the -X left kerbside hydraulic claw and reach zone,
      // while still supporting full 360° mouse / right-stick orbit & scroll zoom around the claw!
      this.tmpCamPivot
        .copy(truckPos)
        .addScaledVector(this.tmpRightXZ, -2.5)
        .addScaledVector(this.tmpForwardXZ, 0.35)
        .addScaledVector(WORLD_UP, 1.25);

      this.tmpCamHorizDir
        .set(0, 0, 0)
        .addScaledVector(this.tmpRightXZ, -3.3)
        .addScaledVector(this.tmpForwardXZ, -4.35);
      const baseHoriz = this.tmpCamHorizDir.length();
      this.tmpCamHorizDir.divideScalar(baseHoriz).applyAxisAngle(WORLD_UP, this.userCamYawOffset);

      const baseUp = 3.1;
      const baseRadius = Math.hypot(baseHoriz, baseUp);
      const basePitch = Math.atan2(baseUp, baseHoriz);
      const radius = baseRadius * this.userCamZoom;
      const pitch = THREE.MathUtils.clamp(basePitch + this.userCamPitchOffset, 0.08, 1.32);

      this.tmpDesiredCamPos
        .copy(this.tmpCamPivot)
        .addScaledVector(this.tmpCamHorizDir, Math.cos(pitch) * radius)
        .addScaledVector(WORLD_UP, Math.sin(pitch) * radius);
      this.tmpDesiredCamPos.y = Math.max(groundFloorY + 0.65, this.tmpDesiredCamPos.y);

      this.tmpDesiredLook.copy(this.tmpCamPivot);
    }

    if (!this.cameraInitialized) {
      this.camPos.copy(this.tmpDesiredCamPos);
      this.camLookTarget.copy(this.tmpDesiredLook);
      this.cameraInitialized = true;
    } else {
      const userOrbiting = this.isDraggingCamera || hasStickOrbit || isBeamCameraAiming;
      const posLambda = userOrbiting ? 14.0 : this.cameraMode === 'arm' ? 7.0 : 6.2;
      const lookLambda = userOrbiting ? 12.0 : 9.0;
      const posAlpha = 1 - Math.exp(-posLambda * dt);
      const lookAlpha = 1 - Math.exp(-lookLambda * dt);
      this.camPos.lerp(this.tmpDesiredCamPos, posAlpha);
      this.camLookTarget.lerp(this.tmpDesiredLook, lookAlpha);
    }

    // Dynamic Speed & Boost FOV Warp (60 -> 73)
    const speedFovFactor = THREE.MathUtils.clamp(
      (Math.abs(forwardSpeed) - 4.0) / Math.max(1.0, this.boostForwardSpeed - 4.0),
      0,
      1,
    );
    const boostFovBonus = this.isBoosting ? 4.5 : 0.0;
    const targetFov = THREE.MathUtils.clamp(
      BASE_CAMERA_FOV + speedFovFactor * 8.5 + boostFovBonus,
      BASE_CAMERA_FOV,
      MAX_BOOST_FOV,
    );
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      const fovAlpha = 1 - Math.exp(-5.5 * dt);
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, fovAlpha);
      camera.updateProjectionMatrix();
    }

    // Damped Impact Camera Screen Shake + Drunk Camera Sway & Horizon Roll
    let finalCamX = this.camPos.x;
    let finalCamY = this.camPos.y;
    let finalCamZ = this.camPos.z;

    if (this.shakeRemaining > 0) {
      this.shakeRemaining = Math.max(0, this.shakeRemaining - dt);
      const progress = this.shakeRemaining / Math.max(0.001, this.shakeDuration);
      const amp = this.shakeIntensity * progress * progress * 0.42;
      const t = this.elapsedTime;
      finalCamX += (Math.sin(t * 53.7) * 0.65 + Math.cos(t * 89.3) * 0.35) * amp;
      finalCamY += (Math.cos(t * 61.1) * 0.65 + Math.sin(t * 97.7) * 0.35) * amp * 0.85;
      finalCamZ += (Math.sin(t * 47.9 + 1.4) * 0.5 + Math.cos(t * 73.1) * 0.5) * amp * 0.5;
    }

    if (this.drunkLevel > 0.25) {
      const drunkNorm = THREE.MathUtils.clamp((this.drunkLevel - 0.25) / 9.75, 0, 1);
      const modeScale = this.cameraMode === 'arm' ? 0.5 : 1.0;
      const t = this.elapsedTime;
      const swayStrength = Math.sqrt(drunkNorm) * modeScale;
      const swayLat =
        (Math.sin(t * 1.15) * 0.65 + Math.sin(t * 2.25 + 1.1) * 0.35) * (0.06 + drunkNorm * 0.26) * swayStrength;
      const swayVert =
        (Math.cos(t * 1.65 + 0.4) * 0.7 + Math.sin(t * 2.9) * 0.3) * (0.03 + drunkNorm * 0.12) * swayStrength;

      finalCamX += this.tmpRightXZ.x * swayLat;
      finalCamZ += this.tmpRightXZ.z * swayLat;
      finalCamY += swayVert;

      const targetRoll =
        (Math.sin(t * 1.1) * 0.62 + Math.cos(t * 2.15 + 0.7) * 0.38) *
        (0.016 + drunkNorm * 0.095) *
        swayStrength;
      this.drunkCamRoll += (targetRoll - this.drunkCamRoll) * (1 - Math.exp(-5.0 * dt));
    } else if (Math.abs(this.drunkCamRoll) > 0.0001) {
      this.drunkCamRoll *= Math.exp(-7.0 * dt);
      if (Math.abs(this.drunkCamRoll) < 0.0005) {
        this.drunkCamRoll = 0;
      }
    }

    camera.position.set(finalCamX, Math.max(groundFloorY + 0.45, finalCamY), finalCamZ);
    camera.lookAt(this.camLookTarget);

    if (Math.abs(this.drunkCamRoll) > 0.0001) {
      camera.rotateZ(this.drunkCamRoll);
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    window.removeEventListener('gamepadconnected', this.onGamepadConnectedBound);
    window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    window.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    window.removeEventListener('wheel', this.onWheelBound);
    window.removeEventListener('contextmenu', this.onContextMenuBound);
    this.keysDown.clear();
    this.isDraggingCamera = false;
    this.activePointerId = null;
    this.pointerDownButton = null;
    this.pointerTotalDrag = 0;
    this.mouseLeftHeld = false;
    this.mouseRightHeld = false;
    this.body.removeEventListener('collide', this.onBodyCollideBound);
    this.world.removeBody(this.body);
    this.scene.remove(this.rig.root);
    this.scene.remove(this.wheelParticleGroup);
    this.wheelParticleGeo.dispose();
    this.grassMat.dispose();
    this.dirtMat.dispose();
    this.smokeLightMat.dispose();
    this.smokeDarkMat.dispose();
    this.scene.remove(this.damageSmokeGroup);
    this.damageSmokeGeo.dispose();
    this.damageSmokeGreyMat.dispose();
    this.damageSmokeBlackMat.dispose();
    this.damageSparkMat.dispose();
    this.scene.remove(this.skidMesh);
    this.skidGeo.dispose();
    this.skidMat.dispose();
    this.rig.bodyGroup.remove(this.snorkelGroup);
    for (let i = 0; i < this.snorkelGeometries.length; i++) {
      this.snorkelGeometries[i].dispose();
    }
    for (let i = 0; i < this.snorkelMaterials.length; i++) {
      this.snorkelMaterials[i].dispose();
    }
  }
}

export { TruckController as TruckChassisController };
