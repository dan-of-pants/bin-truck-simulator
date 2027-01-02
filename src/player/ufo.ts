import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type SuburbLayout,
  type TruckInputState,
  type TruckTelemetry,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface FlyableUfoCallbacks {
  onBeamBlast?: (groundPos: THREE.Vector3, radius: number) => void;
  onBeamUpEntity?: (entity: GrabbableEntity) => void;
  onCargoAbducted?: (entity: GrabbableEntity, cargoFill: number, cargoCount: number) => void;
  onCargoEjected?: (ejectPos: THREE.Vector3, count: number) => void;
  onCargoFull?: () => void;
  onBoarded?: () => void;
  onExited?: () => void;
  onLandingComplete?: (landPos: THREE.Vector3) => void;
  onHonk?: () => void;
}

interface WarpTrailOrb {
  mesh: THREE.Mesh;
  active: boolean;
  age: number;
  maxAge: number;
  vel: THREE.Vector3;
  startScale: number;
}

const SAUCER_RADIUS = 2.5;
const UFO_COLLISION_RADIUS = 2.65;
const UFO_COLLISION_HALF_HEIGHT = 0.85;
const UFO_COLLISION_RESTITUTION = 0.25;
const UFO_COLLISION_SKIP_DIST = 70.0;

const PARK_ALTITUDE = 1.8;
const MIN_ALTITUDE = 1.8;
const MAX_ALTITUDE = 34.0;
const BOARD_DISTANCE = 5.5;
const BOARD_MAX_ALTITUDE = 6.2;

const LANDING_INSTANT_MAX_ALT = 2.8;
const LANDING_MAX_DESCENT_SPEED = 13.5;
const LANDING_MIN_DESCENT_SPEED = 2.4;
const LANDING_TOUCHDOWN_EPS = 0.08;
const LANDING_SAFETY_TIMEOUT = 6.5;

const CRUISE_MAX_SPEED = 24.5; // ~88 km/h
const WARP_MAX_SPEED = 42.5; // ~153 km/h (blazing 140+ km/h!)
const HORIZ_ACCEL = 42.0;
const WARP_ACCEL = 78.0;
const HORIZ_DRAG = 3.2;

const CLIMB_SPEED = 14.5;
const WARP_CLIMB_SPEED = 21.0;
const VERT_ACCEL = 36.0;
const VERT_DRAG = 4.6;

const BOOST_DRAIN_RATE = 20.0;
const BOOST_RECHARGE_RATE = 28.0;

const BEAM_TAP_PULSE_DURATION = 0.48;
const BEAM_HOLD_KEEPALIVE = 0.06;
const BEAM_RADIUS = 7.5;
const BEAM_BLAST_CALLBACK_INTERVAL = 0.6;
const BEAM_RING_COUNT = 5;
const BEAM_HOLD_TARGET_OFFSET_Y = 2.45;
const BEAM_ABDUCT_PROXIMITY = 2.3;
const BEAM_ABDUCT_NOTIFY_TIME = 0.35;
const EARTH_MIN_Z = -186;
const EARTH_MAX_Z = 155;
const ALIEN_PLANET_Z_THRESHOLD = -400;

const CAM_DISTANCE = 11.8;
const CAM_HEIGHT = 4.8;
const CAM_PITCH_MIN = -0.32;
const CAM_PITCH_MAX = 0.78;
const CAM_ZOOM_MIN = 0.68;
const CAM_ZOOM_MAX = 1.65;
const CAM_BASE_FOV = 62.0;
const CAM_WARP_FOV = 77.0;

const TRAIL_POOL_SIZE = 24;
const RIM_LIGHT_COUNT = 10;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function flatMat(
  color: number,
  roughness = 0.4,
  metalness = 0.5,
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

export class FlyableUfoController {
  private readonly scene: THREE.Scene;
  private readonly layout: SuburbLayout;
  private readonly callbacks: FlyableUfoCallbacks;
  private readonly enabled: boolean;
  private world: CANNON.World | null = null;

  private active = false;
  private landing = false;
  private landingElapsed = 0;
  private elapsed = 0;

  // World kinematic state
  private readonly position = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private yaw = 0;
  private bankPitch = 0;
  private bankRoll = 0;
  private rimSpinAngle = 0;

  // Boost & airborne telemetry
  private boostLevel = 100;
  private isBoosting = false;
  private isAirborne = false;
  private airTimeSeconds = 0;
  private prevHornDown = false;
  private tapAscendTimer = 0;

  // Classic Abduction Tractor Beam state
  private beamTimer = 0;
  private beamCallbackCooldown = 0;
  private beamAnimPhase = 0;
  private wasBeamHeld = false;
  private beamHeldDuration = 0;
  private mouseLeftHoldTime = 0;
  private readonly beamHoldTimes = new Map<string, number>();
  private readonly beamedNotifiedIds = new Set<string>();
  private readonly beamActiveIdsScratch = new Set<string>();

  // Abduction Bay cargo storage (0..100% capacity)
  private readonly storedCargo: Array<{
    entity: GrabbableEntity;
    savedMask: number;
    fillCost: number;
  }> = [];
  private cargoFill = 0;
  private fullToastCooldown = 0;

  // Camera orbit state
  private camYaw = 0;
  private camPitch = 0.24;
  private camZoom = 1.0;
  private isDraggingCamera = false;
  private activePointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private mouseLeftDown = false;
  private cameraInitialized = false;
  private readonly camPos = new THREE.Vector3();
  private readonly camLookTarget = new THREE.Vector3();

  // Direct keyboard state for smooth held flight controls
  private readonly keysDown = new Set<string>();
  private shiftHeld = false;

  // Visual Rig
  private readonly root = new THREE.Group();
  private readonly bodyTiltGroup = new THREE.Group();
  private readonly rimSpinGroup = new THREE.Group();
  private readonly pilotGroup = new THREE.Group();
  private readonly rimLightMats: THREE.MeshBasicMaterial[] = [];
  private emitterLensMat!: THREE.MeshBasicMaterial;
  private warpRingMesh!: THREE.Mesh;
  private warpRingMat!: THREE.MeshBasicMaterial;

  // Soft ground landing glow ring (world-space, tracks ground directly underneath UFO)
  private readonly groundGlowGroup = new THREE.Group();
  private groundGlowOuterMat!: THREE.MeshBasicMaterial;
  private groundGlowInnerMat!: THREE.MeshBasicMaterial;

  // Classic Emerald-Cyan Abduction Tractor Beam meshes
  private readonly beamGroup = new THREE.Group();
  private beamOuterCone!: THREE.Mesh;
  private beamInnerCone!: THREE.Mesh;
  private beamOuterMat!: THREE.MeshBasicMaterial;
  private beamInnerMat!: THREE.MeshBasicMaterial;
  private readonly beamPulseRings: THREE.Mesh[] = [];
  private readonly beamPulseRingMats: THREE.MeshBasicMaterial[] = [];

  // Pooled cyan warp exhaust trail orbs
  private readonly trailGroup = new THREE.Group();
  private readonly trailOrbs: WarpTrailOrb[] = [];
  private trailCursor = 0;
  private trailEmitAccum = 0;

  // Reusable scratch math objects
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpThrust = new THREE.Vector3();
  private readonly tmpDesiredCamPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpGroundPos = new THREE.Vector3();
  private readonly tmpColorA = new THREE.Color(0x00f5ff);
  private readonly tmpColorB = new THREE.Color(0x39ff14);
  private readonly tmpColorMix = new THREE.Color();
  private readonly tmpColorWhite = new THREE.Color(0xffffff);
  private readonly tmpBoxCenter = new THREE.Vector3();
  private readonly tmpShapeOffset = new THREE.Vector3();
  private readonly tmpBodyQuat = new THREE.Quaternion();
  private readonly tmpShapeQuat = new THREE.Quaternion();
  private readonly tmpBoxQuat = new THREE.Quaternion();
  private readonly tmpInvBoxQuat = new THREE.Quaternion();
  private readonly tmpRelPos = new THREE.Vector3();
  private readonly tmpLocalPos = new THREE.Vector3();
  private readonly tmpClosestLocal = new THREE.Vector3();
  private readonly tmpDiffLocal = new THREE.Vector3();
  private readonly tmpDiffWorld = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();

  // Bound event listeners
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(
    scene: THREE.Scene,
    layout: SuburbLayout,
    callbacks: FlyableUfoCallbacks = {},
    world?: CANNON.World
  ) {
    this.scene = scene;
    this.layout = layout;
    this.callbacks = callbacks;
    this.world = world ?? null;
    this.enabled = Boolean(layout.area51?.enabled);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);

    if (!this.enabled || !layout.area51) {
      this.root.visible = false;
      this.groundGlowGroup.visible = false;
      this.beamGroup.visible = false;
      this.trailGroup.visible = false;
      return;
    }

    const spawn = layout.area51.flyableUfoSpawn ?? new THREE.Vector3(-42, 0, -110);
    const groundY = this.getGroundY(spawn.x, spawn.z);
    this.position.set(spawn.x, groundY + PARK_ALTITUDE, spawn.z);
    this.yaw = 0;
    this.camYaw = 0;

    this.buildSaucerVisuals();
    this.buildGroundGlowRing();
    this.buildTractorBeam();
    this.buildWarpTrailPool();

    this.root.position.copy(this.position);
    this.scene.add(this.root);
    this.scene.add(this.groundGlowGroup);
    this.scene.add(this.beamGroup);
    this.scene.add(this.trailGroup);

    this.syncGroundGlow(0);

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('pointerdown', this.onPointerDownBound);
      window.addEventListener('pointermove', this.onPointerMoveBound);
      window.addEventListener('pointerup', this.onPointerUpBound);
      window.addEventListener('pointercancel', this.onPointerUpBound);
      window.addEventListener('wheel', this.onWheelBound, { passive: true });
      window.addEventListener('blur', this.onBlurBound);
    }
  }

  // ============================================================================
  // Visual Construction
  // ============================================================================

  private buildSaucerVisuals(): void {
    this.root.name = 'FlyableAlienUfo';
    this.root.add(this.bodyTiltGroup);

    // 1. Gleaming silver-chrome saucer hull (radius ~2.5m)
    const hullStatic = new THREE.Group();
    const chromeLight = flatMat(0xe6eef6, 0.2, 0.85);
    const chromeMid = flatMat(0xb7c6d8, 0.22, 0.82);
    const chromeDark = flatMat(0x526072, 0.3, 0.72);
    const titaniumTrim = flatMat(0x283242, 0.35, 0.65);

    // Main wide upper saucer cone
    const upperDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.12, SAUCER_RADIUS, 0.56, 20),
      chromeLight
    );
    upperDisc.position.y = 0.24;
    upperDisc.castShadow = true;
    upperDisc.receiveShadow = true;
    hullStatic.add(upperDisc);

    // Outer razor rim bevel collar
    const outerCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(SAUCER_RADIUS + 0.06, SAUCER_RADIUS + 0.02, 0.16, 20),
      chromeDark
    );
    outerCollar.position.y = -0.04;
    outerCollar.castShadow = true;
    hullStatic.add(outerCollar);

    // Sleek lower saucer dish
    const lowerDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(SAUCER_RADIUS - 0.05, 0.96, 0.44, 20),
      chromeMid
    );
    lowerDisc.position.y = -0.32;
    lowerDisc.castShadow = true;
    lowerDisc.receiveShadow = true;
    hullStatic.add(lowerDisc);

    // Cockpit deck collar & dorsal cooling fins
    const cockpitCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.22, 1.36, 0.16, 16),
      titaniumTrim
    );
    cockpitCollar.position.y = 0.52;
    hullStatic.add(cockpitCollar);

    for (let f = 0; f < 5; f++) {
      const a = (f / 5) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.76), chromeDark);
      fin.position.set(Math.sin(a) * 1.66, 0.34, Math.cos(a) * 1.66);
      fin.rotation.y = a;
      fin.rotation.x = 0.22;
      hullStatic.add(fin);
    }

    // 4 Underside landing stabilizer pods
    for (let p = 0; p < 4; p++) {
      const a = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.22, 8), titaniumTrim);
      pod.position.set(Math.cos(a) * 1.38, -0.48, Math.sin(a) * 1.38);
      hullStatic.add(pod);
    }

    // Underside plasma emitter housing ring
    const emitterHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.62, 0.16, 14),
      titaniumTrim
    );
    emitterHousing.position.y = -0.56;
    hullStatic.add(emitterHousing);

    mergeStaticChildren(hullStatic, { castShadow: true, receiveShadow: true });
    this.bodyTiltGroup.add(hullStatic);

    // 2. Underside glowing green tractor / plasma emitter lens
    this.emitterLensMat = new THREE.MeshBasicMaterial({
      color: 0x39ff14,
      toneMapped: false,
    });
    const emitterLens = new THREE.Mesh(
      new THREE.SphereGeometry(0.54, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
      this.emitterLensMat
    );
    emitterLens.position.y = -0.58;
    emitterLens.scale.set(1, 0.45, 1);
    this.bodyTiltGroup.add(emitterLens);

    // 3. Rotating outer rim with 10 pulsing cyan/neon-green plasma rim lights
    this.rimSpinGroup.name = 'UfoSpinningRim';
    this.bodyTiltGroup.add(this.rimSpinGroup);

    const lightPodGeo = new THREE.SphereGeometry(0.15, 8, 6);
    for (let i = 0; i < RIM_LIGHT_COUNT; i++) {
      const angle = (i / RIM_LIGHT_COUNT) * Math.PI * 2;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x00f5ff : 0x39ff14,
        toneMapped: false,
      });
      this.rimLightMats.push(mat);

      const lightBulb = new THREE.Mesh(lightPodGeo, mat);
      lightBulb.position.set(
        Math.cos(angle) * (SAUCER_RADIUS + 0.04),
        -0.02,
        Math.sin(angle) * (SAUCER_RADIUS + 0.04)
      );
      lightBulb.scale.set(1.0, 0.72, 1.0);
      this.rimSpinGroup.add(lightBulb);
    }

    // Glowing turbo warp ring around rim equator (intensifies during Shift Turbo Warp!)
    this.warpRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.28,
      toneMapped: false,
    });
    this.warpRingMesh = new THREE.Mesh(
      new THREE.TorusGeometry(SAUCER_RADIUS + 0.08, 0.055, 6, 24),
      this.warpRingMat
    );
    this.warpRingMesh.rotation.x = Math.PI * 0.5;
    this.warpRingMesh.position.y = -0.02;
    this.bodyTiltGroup.add(this.warpRingMesh);

    // 4. Tiny hi-vis council driver silhouette seated inside cockpit (shown when boarded!)
    this.pilotGroup.name = 'UfoHiVisPilot';
    this.pilotGroup.position.set(0, 0.56, 0);
    this.pilotGroup.visible = false;

    const hiVisMat = flatMat(0xd4ff00, 0.55, 0.05, 0x709900, 0.35);
    const orangeMat = flatMat(0xff6b00, 0.6, 0.05);
    const skinMat = flatMat(0xf2c19d, 0.75, 0.05);
    const capMat = flatMat(0x0f766e, 0.7, 0.05);
    const darkMat = flatMat(0x18202c, 0.8, 0.1);

    // Pilot torso in hi-vis vest
    const pilotTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.21, 0.44, 8), hiVisMat);
    pilotTorso.position.y = 0.22;
    this.pilotGroup.add(pilotTorso);

    // Hi-vis orange shoulder straps
    for (const sx of [-0.12, 0.12]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.26), orangeMat);
      strap.position.set(sx, 0.3, 0);
      this.pilotGroup.add(strap);
    }

    // Pilot head + council cap facing -Z (forward)
    const pilotHead = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 1), skinMat);
    pilotHead.position.y = 0.56;
    this.pilotGroup.add(pilotHead);

    const capDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.195, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      capMat
    );
    capDome.position.y = 0.6;
    this.pilotGroup.add(capDome);

    const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.18), capMat);
    capBrim.position.set(0, 0.62, -0.17);
    this.pilotGroup.add(capBrim);

    // Mini glowing alien control console inside dome
    const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.22), darkMat);
    consoleBox.position.set(0, 0.24, -0.44);
    this.pilotGroup.add(consoleBox);

    const consoleScreen = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.09, 0.04),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, toneMapped: false })
    );
    consoleScreen.position.set(0, 0.29, -0.34);
    consoleScreen.rotation.x = -0.35;
    this.pilotGroup.add(consoleScreen);

    this.bodyTiltGroup.add(this.pilotGroup);

    // 5. Glowing translucent glass cockpit dome (added after pilot so transparency sorts cleanly)
    const glassDomeMat = new THREE.MeshStandardMaterial({
      color: 0x7ef9ff,
      emissive: 0x0891b2,
      emissiveIntensity: 0.38,
      roughness: 0.08,
      metalness: 0.18,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glassDome = new THREE.Mesh(
      new THREE.SphereGeometry(1.16, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      glassDomeMat
    );
    glassDome.position.y = 0.54;
    glassDome.renderOrder = 2;
    this.bodyTiltGroup.add(glassDome);
  }

  private buildGroundGlowRing(): void {
    this.groundGlowGroup.name = 'UfoGroundGlowRing';

    this.groundGlowOuterMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.65, 2.55, 24),
      this.groundGlowOuterMat
    );
    outerRing.rotation.x = -Math.PI * 0.5;
    outerRing.position.y = 0.08;
    this.groundGlowGroup.add(outerRing);

    this.groundGlowInnerMat = new THREE.MeshBasicMaterial({
      color: 0x39ff14,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const innerDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.62, 20),
      this.groundGlowInnerMat
    );
    innerDisc.rotation.x = -Math.PI * 0.5;
    innerDisc.position.y = 0.06;
    this.groundGlowGroup.add(innerDisc);
  }

  private buildTractorBeam(): void {
    this.beamGroup.name = 'UfoAbductionTractorBeam';
    this.beamGroup.visible = false;

    // Classic luminous emerald-cyan outer abduction cone
    this.beamOuterMat = new THREE.MeshBasicMaterial({
      color: 0x00ffaa,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    // Unit-height open cone (scaled in Y to match exact altitude down to ground)
    const outerGeo = new THREE.CylinderGeometry(0.58, 4.9, 1.0, 22, 1, true);
    outerGeo.translate(0, -0.5, 0);
    this.beamOuterCone = new THREE.Mesh(outerGeo, this.beamOuterMat);
    this.beamGroup.add(this.beamOuterCone);

    // Bright cyan-mint inner abduction core
    this.beamInnerMat = new THREE.MeshBasicMaterial({
      color: 0x88fff0,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const innerGeo = new THREE.CylinderGeometry(0.28, 2.25, 1.0, 16, 1, true);
    innerGeo.translate(0, -0.5, 0);
    this.beamInnerCone = new THREE.Mesh(innerGeo, this.beamInnerMat);
    this.beamGroup.add(this.beamInnerCone);

    // 5 luminous rising upward tractor energy rings sweeping from ground into saucer underside
    const ringGeo = new THREE.TorusGeometry(1.0, 0.06, 6, 22);
    for (let i = 0; i < BEAM_RING_COUNT; i++) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x39ff9c : 0x52fff8,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI * 0.5;
      this.beamGroup.add(ring);
      this.beamPulseRings.push(ring);
      this.beamPulseRingMats.push(ringMat);
    }
  }

  private buildWarpTrailPool(): void {
    this.trailGroup.name = 'UfoWarpTrail';
    const orbGeo = new THREE.IcosahedronGeometry(0.32, 0);
    for (let i = 0; i < TRAIL_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0x39ff14 : 0x00f5ff,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(orbGeo, mat);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.trailGroup.add(mesh);
      this.trailOrbs.push({
        mesh,
        active: false,
        age: 0,
        maxAge: 0.42,
        vel: new THREE.Vector3(),
        startScale: 1,
      });
    }
  }

  // ============================================================================
  // Input & Camera Event Handlers
  // ============================================================================

  private handleKeyDown(e: KeyboardEvent): void {
    this.shiftHeld = e.shiftKey;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }
    this.keysDown.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.shiftHeld = e.shiftKey;
    this.keysDown.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.active) return;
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
    if (e.button === 0) {
      this.mouseLeftDown = true;
      this.mouseLeftHoldTime = 0;
    }
    if (e.button === 0 || e.button === 2) {
      this.isDraggingCamera = true;
      this.activePointerId = e.pointerId;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.active || !this.isDraggingCamera) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const totalMove = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
    if (totalMove > 3 && (dx !== 0 || dy !== 0)) {
      this.camYaw = wrapAngleRad(this.camYaw - dx * 0.0058);
      this.camPitch = THREE.MathUtils.clamp(
        this.camPitch + dy * 0.0046,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX
      );
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.button === 0) {
      this.mouseLeftDown = false;
      this.mouseLeftHoldTime = 0;
    }
    if (this.activePointerId === null || e.pointerId === this.activePointerId) {
      this.isDraggingCamera = false;
      this.activePointerId = null;
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.active) return;
    if (
      e.target instanceof Element &&
      e.target.closest('.bts-modal, .bts-modal-backdrop, .bts-depot-card, .bts-pause-card')
    ) {
      return;
    }
    const delta = THREE.MathUtils.clamp(e.deltaY * 0.0012, -0.14, 0.14);
    this.camZoom = THREE.MathUtils.clamp(this.camZoom + delta, CAM_ZOOM_MIN, CAM_ZOOM_MAX);
  }

  private handleBlur(): void {
    this.keysDown.clear();
    this.shiftHeld = false;
    this.mouseLeftDown = false;
    this.mouseLeftHoldTime = 0;
    this.isDraggingCamera = false;
    this.activePointerId = null;
  }

  // ============================================================================
  // Public API
  // ============================================================================

  public setPhysicsWorld(world: CANNON.World): void {
    this.world = world;
  }

  public isActive(): boolean {
    return this.enabled && this.active;
  }

  public isLanding(): boolean {
    return this.enabled && this.active && this.landing;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public canBoard(playerPos: THREE.Vector3): boolean {
    if (!this.enabled || this.active) return false;
    const distXZ = Math.hypot(playerPos.x - this.position.x, playerPos.z - this.position.z);
    if (distXZ > BOARD_DISTANCE) return false;
    const groundY = this.getGroundY(this.position.x, this.position.z);
    const altitude = this.position.y - groundY;
    const nearGroundBoard = altitude <= BOARD_MAX_ALTITUDE && Math.abs(playerPos.y - groundY) <= 4.2;
    const nearSaucerHeight = Math.abs(this.position.y - PARK_ALTITUDE - playerPos.y) <= 4.5;
    return nearGroundBoard || nearSaucerHeight;
  }

  public enterUfo(): void {
    if (!this.enabled || this.active) return;
    this.active = true;
    this.landing = false;
    this.landingElapsed = 0;
    this.pilotGroup.visible = true;
    this.cameraInitialized = false;
    this.camPitch = 0.24;
    this.camZoom = 1.0;
    this.tapAscendTimer = 0;
    this.stopTractorBeam();
    this.beamCallbackCooldown = 0;
    this.prevHornDown = false;
    this.airTimeSeconds = 0;
    this.velocity.multiplyScalar(0.35);
    this.callbacks.onBoarded?.();
  }

  /**
   * Begins a smooth animated descent-to-land sequence when pressing [G].
   * - If the saucer is already low (<= 2.8m above ground), exits immediately and returns the safe disembark position.
   * - If higher in the air, engages smooth auto-descent (~11-14 m/s) and returns null;
   *   when touchdown completes, calls callbacks.onLandingComplete(safeExitPos).
   */
  public beginLanding(): THREE.Vector3 | null {
    if (!this.enabled || !this.active) return null;
    if (this.landing) return null;

    const groundY = this.getGroundY(this.position.x, this.position.z);
    if (this.position.y <= groundY + LANDING_INSTANT_MAX_ALT) {
      return this.finishLandingImmediate(groundY, false);
    }

    // Engage smooth animated auto-landing descent
    this.landing = true;
    this.landingElapsed = 0;
    this.isBoosting = false;
    this.tapAscendTimer = 0;
    this.stopTractorBeam();
    return null;
  }

  /**
   * Immediate fallback exit (kept for backward compatibility).
   */
  public exitUfo(): THREE.Vector3 {
    const groundY = this.getGroundY(this.position.x, this.position.z);
    const landedOnElevatedSurface = this.position.y > groundY + LANDING_INSTANT_MAX_ALT + 1.0;
    const exitPos = this.computeSafeExitPosition(groundY, false);

    if (this.active) {
      this.active = false;
      this.landing = false;
      this.landingElapsed = 0;
      this.pilotGroup.visible = false;
      this.isBoosting = false;
      this.stopTractorBeam();
      this.velocity.set(this.velocity.x * 0.2, 0, this.velocity.z * 0.2);
      if (landedOnElevatedSurface && this.position.y > groundY + 14) {
        this.position.y = groundY + 14;
      }
      this.callbacks.onExited?.();
    }

    return exitPos;
  }

  public getWorldPosition(): THREE.Vector3 {
    return this.position.clone();
  }

  public getVelocity(): THREE.Vector3 {
    return this.velocity.clone();
  }

  public getAltitude(): number {
    if (!this.enabled) return 0;
    return Math.max(0, this.position.y - this.getGroundY(this.position.x, this.position.z));
  }

  public getCargoFill(): number {
    return this.cargoFill;
  }

  public getCargoCount(): number {
    return this.storedCargo.length;
  }

  public ejectAllCargo(): number {
    const count = this.storedCargo.length;
    if (count === 0) return 0;

    for (let i = 0; i < count; i++) {
      const item = this.storedCargo[i];
      const entity = item.entity;

      entity.isInHopper = false;
      entity.isGrabbed = false;
      entity.mesh.visible = true;

      entity.body.type = CANNON.Body.DYNAMIC;
      if (entity.body.mass <= 0) {
        entity.body.mass = Math.max(1, entity.mass || 25);
      }
      entity.body.updateMassProperties();
      entity.body.collisionFilterMask = item.savedMask;
      entity.body.angularFactor.set(1, 1, 1);

      const angle = (i / count) * Math.PI * 2;
      const radialOffset = 0.8 + Math.random() * 1.4;
      const spawnX = this.position.x + Math.cos(angle) * radialOffset;
      const spawnZ = this.position.z + Math.sin(angle) * radialOffset;
      const groundY = this.getGroundY(spawnX, spawnZ);
      const spawnY = Math.max(groundY + 0.8, this.position.y - 2.4);

      entity.body.position.set(spawnX, spawnY, spawnZ);
      const outwardSpeed = 2.5 + Math.random() * 2.5;
      entity.body.velocity.set(
        Math.cos(angle) * outwardSpeed,
        -3.0,
        Math.sin(angle) * outwardSpeed
      );
      entity.body.angularVelocity.set(
        (Math.random() - 0.5) * 5.0,
        (Math.random() - 0.5) * 5.0,
        (Math.random() - 0.5) * 5.0
      );
      entity.body.wakeUp();
      entity.mesh.position.set(spawnX, spawnY, spawnZ);

      this.beamHoldTimes.delete(entity.id);
      this.beamedNotifiedIds.delete(entity.id);
    }

    this.storedCargo.length = 0;
    this.cargoFill = 0;
    this.callbacks.onCargoEjected?.(this.position.clone(), count);
    return count;
  }

  public teleportTo(pos: THREE.Vector3, yaw?: number, newVel?: THREE.Vector3): void {
    if (!this.enabled) return;
    const groundY = this.getGroundY(pos.x, pos.z);
    const bounds = this.getActiveZoneBounds(pos.z);
    this.position.set(
      THREE.MathUtils.clamp(pos.x, bounds.minX, bounds.maxX),
      THREE.MathUtils.clamp(pos.y, groundY + MIN_ALTITUDE, groundY + MAX_ALTITUDE),
      THREE.MathUtils.clamp(pos.z, bounds.minZ, bounds.maxZ)
    );
    if (typeof yaw === 'number' && Number.isFinite(yaw)) {
      // Align UFO forward (-Z local) and chase camera with exit yaw (sin(yaw), 0, cos(yaw))
      const ufoFacingYaw = wrapAngleRad(yaw + Math.PI);
      this.yaw = ufoFacingYaw;
      this.camYaw = ufoFacingYaw;
      if (newVel) {
        this.velocity.copy(newVel);
      } else {
        const speedXZ = Math.hypot(this.velocity.x, this.velocity.z);
        if (speedXZ > 0.5) {
          this.velocity.x = Math.sin(yaw) * speedXZ;
          this.velocity.z = Math.cos(yaw) * speedXZ;
        }
      }
    } else if (newVel) {
      this.velocity.copy(newVel);
    }
    this.landing = false;
    this.landingElapsed = 0;
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);
    this.cameraInitialized = false;
    this.syncGroundGlow(0, false);
  }

  /**
   * Call every frame when parked (not actively piloted) so the saucer smoothly
   * descends to hover-park height (1.8m), bobs gently, and pulses its rim lights!
   */
  public updateParked(dt: number): void {
    if (!this.enabled || this.active) return;
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsed += safeDt;

    const groundY = this.getGroundY(this.position.x, this.position.z);
    const targetY = groundY + PARK_ALTITUDE;

    // Smoothly bleed leftover horizontal drift & gently drop to hover-park height 1.8m
    this.velocity.x *= Math.exp(-3.5 * safeDt);
    this.velocity.z *= Math.exp(-3.5 * safeDt);
    this.position.x += this.velocity.x * safeDt;
    this.position.z += this.velocity.z * safeDt;

    if (Math.abs(this.position.y - targetY) > 0.02) {
      const diff = targetY - this.position.y;
      const maxDropStep = Math.max(4.5, Math.abs(diff) * 2.4) * safeDt;
      this.position.y += THREE.MathUtils.clamp(diff, -maxDropStep, maxDropStep);
    } else {
      this.position.y = targetY;
    }

    // Keep parked saucer clear of solid roofs/walls and strictly inside active zone bounds
    this.resolveStaticCollisions(true);
    this.clampToActiveZoneBounds();

    this.bankPitch += (0 - this.bankPitch) * Math.min(1, safeDt * 6);
    this.bankRoll += (0 - this.bankRoll) * Math.min(1, safeDt * 6);
    this.rimSpinAngle += safeDt * 1.35;

    const hoverBob = Math.sin(this.elapsed * 2.4) * 0.18;
    this.root.position.set(this.position.x, this.position.y + hoverBob, this.position.z);
    this.root.rotation.set(0, this.yaw, 0);
    this.bodyTiltGroup.rotation.set(this.bankPitch, 0, this.bankRoll);
    this.rimSpinGroup.rotation.y = this.rimSpinAngle;

    this.beamGroup.visible = false;
    this.updateRimLights(false, false, false);
    this.syncGroundGlow(0, false);
    this.updateWarpTrail(safeDt);
  }

  public update(
    dt: number,
    input: TruckInputState,
    camera: THREE.PerspectiveCamera,
    grabbables?: GrabbableEntity[]
  ): TruckTelemetry {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);

    if (!this.enabled) {
      return this.buildTelemetry(false);
    }

    if (!this.active) {
      this.updateParked(safeDt);
      return this.buildTelemetry(false);
    }

    this.elapsed += safeDt;

    // 1. Camera Orbit (Right-stick + recenter + mouse drag handled in events)
    if (Math.abs(input.camOrbitX) > 0.02) {
      this.camYaw = wrapAngleRad(this.camYaw - input.camOrbitX * 2.35 * safeDt);
    }
    if (Math.abs(input.camOrbitY) > 0.02) {
      this.camPitch = THREE.MathUtils.clamp(
        this.camPitch + input.camOrbitY * 1.75 * safeDt,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX
      );
    }
    if (input.camRecenterPressed) {
      this.camPitch = 0.24;
      this.camZoom = 1.0;
    }

    // 2. Smooth Animated Descent-to-Land Sequence (ignores thrust/beam input until touchdown!)
    if (this.landing) {
      return this.updateAutoLanding(safeDt, camera);
    }

    if (this.fullToastCooldown > 0) {
      this.fullToastCooldown = Math.max(0, this.fullToastCooldown - safeDt);
    }

    // Eject all abducted cargo on SHIFT+Q / LB+X
    if (this.active && !this.landing && input.dumpHopperComboPressed) {
      this.ejectAllCargo();
    }

    // 3. Poll held gamepad auxiliary buttons (if connected) alongside keyboard + TruckInputState
    let gpAscend = false;
    let gpDescend = false;
    let gpBoost = false;
    let gpBeam = false;
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i++) {
        const pad = pads[i];
        if (!pad || !pad.connected) continue;
        gpAscend = Boolean(pad.buttons[0]?.pressed) || (pad.buttons[7]?.value ?? 0) > 0.45;
        gpDescend = Boolean(pad.buttons[1]?.pressed) || (pad.buttons[6]?.value ?? 0) > 0.45;
        gpBoost = Boolean(pad.buttons[4]?.pressed);
        gpBeam = Boolean(pad.buttons[2]?.pressed);
        break;
      }
    }

    // 4. Determine Flight Actions
    if (input.armActionPressed) {
      this.tapAscendTimer = 0.28;
    }
    if (this.tapAscendTimer > 0) {
      this.tapAscendTimer = Math.max(0, this.tapAscendTimer - safeDt);
    }

    if (this.mouseLeftDown) {
      this.mouseLeftHoldTime += safeDt;
    } else {
      this.mouseLeftHoldTime = 0;
    }

    const kbShift =
      this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight') || this.shiftHeld;
    const kbSpace = this.keysDown.has('Space');
    const kbDescend =
      this.keysDown.has('KeyC') ||
      this.keysDown.has('ControlLeft') ||
      this.keysDown.has('ControlRight');
    const kbF = this.keysDown.has('KeyF');

    // Turbo Warp boost: Shift OR Gamepad LB (avoid triggering warp just from pressing F for Tractor Beam)
    const wantsBoost = kbShift || gpBoost || (input.boost && !kbF);
    if (wantsBoost && this.boostLevel > 2.5) {
      this.isBoosting = true;
      this.boostLevel = Math.max(0, this.boostLevel - BOOST_DRAIN_RATE * safeDt);
    } else {
      this.isBoosting = false;
      this.boostLevel = Math.min(100, this.boostLevel + BOOST_RECHARGE_RATE * safeDt);
    }

    const ascendInput = kbSpace || this.tapAscendTimer > 0 || gpAscend;
    const descendInput = kbDescend || gpDescend || (input.brake && !kbShift);

    // Honk callback on rising edge
    if (input.horn && !this.prevHornDown) {
      this.callbacks.onHonk?.();
    }
    this.prevHornDown = input.horn;

    // 5. Camera-Relative Omnidirectional Horizontal Thrust (W/S/A/D)
    // Camera sits behind at +sin(camYaw), +cos(camYaw), so camera forward is (-sin(camYaw), 0, -cos(camYaw))
    this.tmpForward.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    this.tmpRight.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));

    this.tmpThrust.set(0, 0, 0);
    if (Math.abs(input.throttle) > 0.02) {
      this.tmpThrust.addScaledVector(this.tmpForward, input.throttle);
    }
    if (Math.abs(input.steer) > 0.02) {
      this.tmpThrust.addScaledVector(this.tmpRight, input.steer);
    }
    const thrustLen = this.tmpThrust.length();
    if (thrustLen > 1.0) {
      this.tmpThrust.divideScalar(thrustLen);
    }

    const maxHorizSpeed = this.isBoosting ? WARP_MAX_SPEED : CRUISE_MAX_SPEED;
    const horizAccel = this.isBoosting ? WARP_ACCEL : HORIZ_ACCEL;

    if (thrustLen > 0.02) {
      this.velocity.x += this.tmpThrust.x * horizAccel * safeDt;
      this.velocity.z += this.tmpThrust.z * horizAccel * safeDt;
    } else {
      // Smooth arcade saucer hover damping
      const damping = Math.exp(-HORIZ_DRAG * safeDt);
      this.velocity.x *= damping;
      this.velocity.z *= damping;
    }

    const curHorizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (curHorizSpeed > maxHorizSpeed) {
      const scale = maxHorizSpeed / curHorizSpeed;
      this.velocity.x *= scale;
      this.velocity.z *= scale;
    }

    // 6. Vertical Altitude Physics (Space / C / Ctrl)
    let vertDir = 0;
    if (ascendInput) vertDir += 1;
    if (descendInput) vertDir -= 1;

    const maxVertSpeed = this.isBoosting ? WARP_CLIMB_SPEED : CLIMB_SPEED;
    if (vertDir !== 0) {
      this.velocity.y += vertDir * VERT_ACCEL * safeDt;
      this.velocity.y = THREE.MathUtils.clamp(this.velocity.y, -maxVertSpeed, maxVertSpeed);
    } else {
      this.velocity.y *= Math.exp(-VERT_DRAG * safeDt);
      if (Math.abs(this.velocity.y) < 0.05) this.velocity.y = 0;
    }

    // 7. Integrate Position, Solid Static Collisions & Strict Active Zone Bounds
    this.position.addScaledVector(this.velocity, safeDt);
    this.resolveStaticCollisions(false);
    this.clampToActiveZoneBounds();

    const groundY = this.getGroundY(this.position.x, this.position.z);
    const minY = groundY + MIN_ALTITUDE;
    const maxY = groundY + MAX_ALTITUDE;
    if (this.position.y < minY) {
      this.position.y = minY;
      if (this.velocity.y < 0) this.velocity.y = 0;
    } else if (this.position.y > maxY) {
      this.position.y = maxY;
      if (this.velocity.y > 0) this.velocity.y = 0;
    }

    const altitude = this.position.y - groundY;
    this.isAirborne = altitude > 2.4;
    if (this.isAirborne) {
      this.airTimeSeconds += safeDt;
    } else {
      this.airTimeSeconds = 0;
    }

    // 8. Visual Yaw, Banking Tilt & Smooth Rim Spin
    // Pilot dome faces camera forward smoothly so steering feels super intuitive
    const yawDiff = wrapAngleRad(this.camYaw - this.yaw);
    this.yaw = wrapAngleRad(this.yaw + yawDiff * Math.min(1, safeDt * 7.5));

    // Project velocity onto saucer local forward/right to compute juicy banking angles
    const fwdDot = this.velocity.x * this.tmpForward.x + this.velocity.z * this.tmpForward.z;
    const rightDot = this.velocity.x * this.tmpRight.x + this.velocity.z * this.tmpRight.z;
    const speedNorm = Math.max(12, maxHorizSpeed);
    const targetPitch = THREE.MathUtils.clamp((-fwdDot / speedNorm) * 0.34, -0.36, 0.36);
    const targetRoll = THREE.MathUtils.clamp((-rightDot / speedNorm) * 0.38, -0.4, 0.4);

    this.bankPitch += (targetPitch - this.bankPitch) * Math.min(1, safeDt * 8.5);
    this.bankRoll += (targetRoll - this.bankRoll) * Math.min(1, safeDt * 8.5);

    const spinRate = this.isBoosting ? 8.5 : 2.6 + (curHorizSpeed / CRUISE_MAX_SPEED) * 3.2;
    this.rimSpinAngle += safeDt * spinRate;

    const hoverBob = Math.sin(this.elapsed * 3.1) * 0.14;
    this.root.position.set(this.position.x, this.position.y + hoverBob, this.position.z);
    this.root.rotation.set(0, this.yaw, 0);
    this.bodyTiltGroup.rotation.set(this.bankPitch, 0, this.bankRoll);
    this.rimSpinGroup.rotation.y = this.rimSpinAngle;

    // 9. Classic Abduction Tractor Beam ([F] / Left-Click / Gamepad X)
    const mouseBeamHold =
      this.mouseLeftDown && !this.isActivelyDraggingCamera() && this.mouseLeftHoldTime > 0.14;
    const beamHeld = kbF || gpBeam || mouseBeamHold;

    if (beamHeld) {
      this.beamHeldDuration += safeDt;
      this.beamTimer = Math.max(this.beamTimer, BEAM_HOLD_KEEPALIVE);
      this.wasBeamHeld = true;
    } else if (this.wasBeamHeld) {
      if (this.beamHeldDuration >= 0.18) {
        // Released after holding to carry: drop/release caught entities immediately!
        this.beamTimer = 0;
      } else {
        // Short tap: emit a brief visible pulse
        this.beamTimer = Math.max(this.beamTimer, BEAM_TAP_PULSE_DURATION);
      }
      this.wasBeamHeld = false;
      this.beamHeldDuration = 0;
    } else if ((input.punchPressed || input.yeetPressed) && !input.dumpHopperComboPressed) {
      // Quick click / rising-edge tap
      this.beamTimer = Math.max(this.beamTimer, BEAM_TAP_PULSE_DURATION);
    }

    if (this.beamCallbackCooldown > 0) {
      this.beamCallbackCooldown = Math.max(0, this.beamCallbackCooldown - safeDt);
    }

    const beamActive = this.beamTimer > 0;
    if (beamActive) {
      this.beamTimer = Math.max(0, this.beamTimer - safeDt);
      this.updateTractorBeam(safeDt, groundY, grabbables);
    } else {
      this.stopTractorBeam();
    }

    // 10. Rim Lights, Ground Glow Ring & Cyan Turbo Warp Trail
    this.updateRimLights(this.isBoosting, beamActive, false);
    this.syncGroundGlow(beamActive ? 1 : 0, false);

    if (this.isBoosting || curHorizSpeed > 26) {
      this.trailEmitAccum += safeDt * (this.isBoosting ? 42 : 16);
      while (this.trailEmitAccum >= 1) {
        this.trailEmitAccum -= 1;
        this.spawnWarpTrailOrb();
      }
    }
    this.updateWarpTrail(safeDt);

    // 11. Smooth Third-Person UFO Follow Camera + Dynamic Warp FOV
    this.updateCamera(safeDt, camera);

    return this.buildTelemetry(input.horn);
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('pointerdown', this.onPointerDownBound);
      window.removeEventListener('pointermove', this.onPointerMoveBound);
      window.removeEventListener('pointerup', this.onPointerUpBound);
      window.removeEventListener('pointercancel', this.onPointerUpBound);
      window.removeEventListener('wheel', this.onWheelBound);
      window.removeEventListener('blur', this.onBlurBound);
    }
  }

  // ============================================================================
  // Internal Visual, Landing, Collision & Tractor Beam Helpers
  // ============================================================================

  private stopTractorBeam(): void {
    this.beamTimer = 0;
    this.wasBeamHeld = false;
    this.beamHeldDuration = 0;
    this.beamGroup.visible = false;
    if (this.beamHoldTimes.size > 0) this.beamHoldTimes.clear();
    if (this.beamedNotifiedIds.size > 0) this.beamedNotifiedIds.clear();
  }

  private getActiveZoneBounds(zPos: number): {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  } {
    const alienPlanet = this.layout.area51?.alienPlanet;
    if (alienPlanet && zPos < ALIEN_PLANET_Z_THRESHOLD) {
      const margin = Math.max(4, alienPlanet.halfExtent - 6);
      return {
        minX: alienPlanet.centerX - margin,
        maxX: alienPlanet.centerX + margin,
        minZ: alienPlanet.centerZ - margin,
        maxZ: alienPlanet.centerZ + margin,
      };
    }

    const xHalf = Math.max(20, this.layout.worldHalfExtent - 10);
    return {
      minX: -xHalf,
      maxX: xHalf,
      minZ: EARTH_MIN_Z,
      maxZ: EARTH_MAX_Z,
    };
  }

  private clampToActiveZoneBounds(): void {
    const bounds = this.getActiveZoneBounds(this.position.z);
    if (this.position.x < bounds.minX) {
      this.position.x = bounds.minX;
      if (this.velocity.x < 0) this.velocity.x = 0;
    } else if (this.position.x > bounds.maxX) {
      this.position.x = bounds.maxX;
      if (this.velocity.x > 0) this.velocity.x = 0;
    }
    if (this.position.z < bounds.minZ) {
      this.position.z = bounds.minZ;
      if (this.velocity.z < 0) this.velocity.z = 0;
    } else if (this.position.z > bounds.maxZ) {
      this.position.z = bounds.maxZ;
      if (this.velocity.z > 0) this.velocity.z = 0;
    }
  }

  private computeSafeExitPosition(groundY: number, landedOnRoof: boolean): THREE.Vector3 {
    const bounds = this.getActiveZoneBounds(this.position.z);
    const sideAngle = this.yaw + Math.PI * 0.5;
    const padX = Math.min(2.0, (bounds.maxX - bounds.minX) * 0.15);
    const padZ = Math.min(2.0, (bounds.maxZ - bounds.minZ) * 0.15);
    const exitX = THREE.MathUtils.clamp(
      this.position.x + Math.sin(sideAngle) * 3.4,
      bounds.minX + padX,
      bounds.maxX - padX
    );
    const exitZ = THREE.MathUtils.clamp(
      this.position.z + Math.cos(sideAngle) * 3.4,
      bounds.minZ + padZ,
      bounds.maxZ - padZ
    );
    const exitGroundY = this.getGroundY(exitX, exitZ);
    const exitY = landedOnRoof
      ? Math.max(exitGroundY, this.position.y - UFO_COLLISION_HALF_HEIGHT)
      : Math.max(exitGroundY, groundY);
    return new THREE.Vector3(exitX, exitY, exitZ);
  }

  private finishLandingImmediate(groundY: number, landedOnRoof: boolean): THREE.Vector3 {
    if (!landedOnRoof) {
      this.position.y = Math.max(groundY + PARK_ALTITUDE, Math.min(this.position.y, groundY + LANDING_INSTANT_MAX_ALT));
    }
    this.landing = false;
    this.landingElapsed = 0;
    this.active = false;
    this.pilotGroup.visible = false;
    this.isBoosting = false;
    this.isAirborne = false;
    this.airTimeSeconds = 0;
    this.stopTractorBeam();
    this.velocity.set(0, 0, 0);
    this.bankPitch = 0;
    this.bankRoll = 0;
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);
    this.bodyTiltGroup.rotation.set(0, 0, 0);
    this.syncGroundGlow(0, false);

    const safeExitPos = this.computeSafeExitPosition(groundY, landedOnRoof);
    this.callbacks.onExited?.();
    return safeExitPos;
  }

  private updateAutoLanding(
    safeDt: number,
    camera: THREE.PerspectiveCamera
  ): TruckTelemetry {
    this.landingElapsed += safeDt;
    this.isBoosting = false;
    this.boostLevel = Math.min(100, this.boostLevel + BOOST_RECHARGE_RATE * safeDt);
    this.stopTractorBeam();

    // Smoothly bleed horizontal momentum to zero
    const horizDamp = Math.exp(-5.5 * safeDt);
    this.velocity.x *= horizDamp;
    this.velocity.z *= horizDamp;

    // Smooth eased downward descent (~11-14 m/s high up, feathering softly near touchdown)
    const groundY = this.getGroundY(this.position.x, this.position.z);
    const targetParkY = groundY + PARK_ALTITUDE;
    const heightAbovePark = Math.max(0, this.position.y - targetParkY);
    const targetDescentSpeed = THREE.MathUtils.clamp(
      heightAbovePark * 2.5 + LANDING_MIN_DESCENT_SPEED,
      LANDING_MIN_DESCENT_SPEED,
      LANDING_MAX_DESCENT_SPEED
    );
    this.velocity.y += (-targetDescentSpeed - this.velocity.y) * Math.min(1, safeDt * 8.5);

    this.position.addScaledVector(this.velocity, safeDt);
    const col = this.resolveStaticCollisions(true);
    this.clampToActiveZoneBounds();

    const postGroundY = this.getGroundY(this.position.x, this.position.z);
    const postParkY = postGroundY + PARK_ALTITUDE;
    if (this.position.y < postParkY) {
      this.position.y = postParkY;
      this.velocity.y = 0;
    }

    // Smoothly level saucer pitch/roll & spin rim calmly during landing
    const yawDiff = wrapAngleRad(this.camYaw - this.yaw);
    this.yaw = wrapAngleRad(this.yaw + yawDiff * Math.min(1, safeDt * 5.0));
    this.bankPitch += (0 - this.bankPitch) * Math.min(1, safeDt * 7.5);
    this.bankRoll += (0 - this.bankRoll) * Math.min(1, safeDt * 7.5);
    this.rimSpinAngle += safeDt * 3.4;

    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);
    this.bodyTiltGroup.rotation.set(this.bankPitch, 0, this.bankRoll);
    this.rimSpinGroup.rotation.y = this.rimSpinAngle;

    this.updateRimLights(false, false, true);
    this.syncGroundGlow(0, true);
    this.updateWarpTrail(safeDt);
    this.updateCamera(safeDt, camera);

    const touchedGround = this.position.y <= postParkY + LANDING_TOUCHDOWN_EPS;
    const touchedRoof =
      col.landedOnTop && Math.abs(this.velocity.y) < 0.45 && this.landingElapsed > 0.15;
    const timedOut = this.landingElapsed >= LANDING_SAFETY_TIMEOUT;

    if (touchedGround || touchedRoof || timedOut) {
      const landedOnRoof = touchedRoof && !touchedGround;
      if (!landedOnRoof) {
        this.position.y = postParkY;
      }
      const safeExitPos = this.finishLandingImmediate(postGroundY, landedOnRoof);
      this.callbacks.onLandingComplete?.(safeExitPos);
    }

    return this.buildTelemetry(false);
  }

  /**
   * Fast saucer-ellipsoid (radius 2.65m, halfHeight 0.85m) vs OBB collision
   * against all static physics boxes (fences, perimeter walls, hangars, roofs, buildings, mesas).
   */
  private resolveStaticCollisions(noBounce: boolean): { hitStatic: boolean; landedOnTop: boolean } {
    if (!this.world) return { hitStatic: false, landedOnTop: false };

    const bodies = this.world.bodies;
    const R = UFO_COLLISION_RADIUS;
    const H = UFO_COLLISION_HALF_HEIGHT;
    const restitution = noBounce ? 0.0 : UFO_COLLISION_RESTITUTION;

    let anyHit = false;
    let landedOnTop = false;

    for (let pass = 0; pass < 2; pass++) {
      let hitThisPass = false;

      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if ((body.collisionFilterGroup & COLLISION_GROUPS.STATIC) === 0) continue;
        if (body.collisionFilterMask === 0 || !body.collisionResponse) continue;

        const shapes = body.shapes;
        if (!shapes || shapes.length === 0) continue;
        if (shapes.length === 1 && shapes[0] instanceof CANNON.Plane) continue;

        this.tmpBodyQuat.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );

        for (let s = 0; s < shapes.length; s++) {
          const shape = shapes[s];
          if (!(shape instanceof CANNON.Box)) continue;

          const hx = shape.halfExtents.x;
          const hy = shape.halfExtents.y;
          const hz = shape.halfExtents.z;

          const offset = body.shapeOffsets[s];
          if (offset && (offset.x !== 0 || offset.y !== 0 || offset.z !== 0)) {
            this.tmpShapeOffset.set(offset.x, offset.y, offset.z).applyQuaternion(this.tmpBodyQuat);
            this.tmpBoxCenter.set(
              body.position.x + this.tmpShapeOffset.x,
              body.position.y + this.tmpShapeOffset.y,
              body.position.z + this.tmpShapeOffset.z
            );
          } else {
            this.tmpBoxCenter.set(body.position.x, body.position.y, body.position.z);
          }

          // Fast broadphase skip (>70m away, safely accounting for long fences/mesa walls)
          const dx = this.position.x - this.tmpBoxCenter.x;
          const dy = this.position.y - this.tmpBoxCenter.y;
          const dz = this.position.z - this.tmpBoxCenter.z;
          const skipDist = Math.max(UFO_COLLISION_SKIP_DIST, Math.max(hx, hy, hz) + R + 4.0);
          if (dx * dx + dy * dy + dz * dz > skipDist * skipDist) continue;

          const shapeOri = body.shapeOrientations[s];
          if (
            shapeOri &&
            (shapeOri.x !== 0 || shapeOri.y !== 0 || shapeOri.z !== 0 || shapeOri.w !== 1)
          ) {
            this.tmpShapeQuat.set(shapeOri.x, shapeOri.y, shapeOri.z, shapeOri.w);
            this.tmpBoxQuat.copy(this.tmpBodyQuat).multiply(this.tmpShapeQuat);
          } else {
            this.tmpBoxQuat.copy(this.tmpBodyQuat);
          }

          this.tmpInvBoxQuat.copy(this.tmpBoxQuat).invert();

          // Transform UFO position into OBB local space
          this.tmpRelPos.set(dx, dy, dz);
          this.tmpLocalPos.copy(this.tmpRelPos).applyQuaternion(this.tmpInvBoxQuat);

          // Closest point on OBB in local space
          this.tmpClosestLocal.set(
            THREE.MathUtils.clamp(this.tmpLocalPos.x, -hx, hx),
            THREE.MathUtils.clamp(this.tmpLocalPos.y, -hy, hy),
            THREE.MathUtils.clamp(this.tmpLocalPos.z, -hz, hz)
          );

          this.tmpDiffLocal.subVectors(this.tmpLocalPos, this.tmpClosestLocal);
          const diffLocalLenSq = this.tmpDiffLocal.lengthSq();

          let penetration = 0;

          if (diffLocalLenSq > 1e-8) {
            this.tmpDiffWorld.copy(this.tmpDiffLocal).applyQuaternion(this.tmpBoxQuat);
            const ex = this.tmpDiffWorld.x / R;
            const ey = this.tmpDiffWorld.y / H;
            const ez = this.tmpDiffWorld.z / R;
            const ellipDistSq = ex * ex + ey * ey + ez * ez;
            if (ellipDistSq >= 1.0) continue;

            const ellipDist = Math.sqrt(ellipDistSq);
            const worldDist = Math.sqrt(diffLocalLenSq);
            this.tmpNormal.copy(this.tmpDiffWorld).divideScalar(worldDist);
            penetration = (1.0 - ellipDist) * (worldDist / Math.max(1e-5, ellipDist));
          } else {
            // Center inside box: eject along shallowest face
            const penX = hx - Math.abs(this.tmpLocalPos.x) + R;
            const penY = hy - Math.abs(this.tmpLocalPos.y) + H;
            const penZ = hz - Math.abs(this.tmpLocalPos.z) + R;

            if (penY <= penX && penY <= penZ) {
              this.tmpNormal.set(0, this.tmpLocalPos.y >= 0 ? 1 : -1, 0);
              penetration = penY;
            } else if (penX <= penZ) {
              this.tmpNormal.set(this.tmpLocalPos.x >= 0 ? 1 : -1, 0, 0);
              penetration = penX;
            } else {
              this.tmpNormal.set(0, 0, this.tmpLocalPos.z >= 0 ? 1 : -1);
              penetration = penZ;
            }
            this.tmpNormal.applyQuaternion(this.tmpBoxQuat).normalize();
          }

          if (penetration <= 1e-5) continue;

          // Push saucer cleanly out & bounce/cancel inward velocity
          this.position.addScaledVector(this.tmpNormal, penetration);
          const vn = this.velocity.dot(this.tmpNormal);
          if (vn < 0) {
            this.velocity.addScaledVector(this.tmpNormal, -(1.0 + restitution) * vn);
          }

          if (this.tmpNormal.y > 0.65) {
            landedOnTop = true;
          }
          anyHit = true;
          hitThisPass = true;
        }
      }

      if (!hitThisPass) break;
    }

    return { hitStatic: anyHit, landedOnTop };
  }

  private isActivelyDraggingCamera(): boolean {
    if (!this.isDraggingCamera) return false;
    return Math.hypot(this.lastPointerX - this.pointerDownX, this.lastPointerY - this.pointerDownY) > 10;
  }

  private getGroundY(x: number, z: number): number {
    return this.layout.getTerrainHeightAt ? this.layout.getTerrainHeightAt(x, z) : 0;
  }

  private updateRimLights(boosting: boolean, beaming: boolean, landing = false): void {
    const chaseSpeed = boosting ? 14.0 : beaming ? 10.0 : landing ? 8.5 : 4.2;
    for (let i = 0; i < this.rimLightMats.length; i++) {
      const wave = 0.5 + 0.5 * Math.sin(this.elapsed * chaseSpeed - i * 0.65);
      this.tmpColorMix.copy(this.tmpColorA).lerp(this.tmpColorB, wave);
      if (boosting || landing) {
        this.tmpColorMix.lerp(this.tmpColorWhite, boosting ? 0.35 : 0.25);
      }
      this.rimLightMats[i].color.copy(this.tmpColorMix);
    }

    if (beaming) {
      this.emitterLensMat.color.setHex(0x88fff0);
    } else if (landing) {
      this.emitterLensMat.color.setHex(0x00f5ff);
    } else if (boosting) {
      this.emitterLensMat.color.setHex(0x00f5ff);
    } else {
      const p = 0.5 + 0.5 * Math.sin(this.elapsed * 3.8);
      this.emitterLensMat.color.copy(this.tmpColorB).lerp(this.tmpColorA, p * 0.45);
    }

    this.warpRingMat.opacity = boosting
      ? 0.88
      : landing
        ? 0.58 + 0.22 * Math.sin(this.elapsed * 12.0)
        : beaming
          ? 0.68
          : 0.24 + 0.1 * Math.sin(this.elapsed * 4.0);
    this.warpRingMesh.scale.setScalar(boosting ? 1.06 + Math.sin(this.elapsed * 22) * 0.03 : 1.0);
  }

  private syncGroundGlow(beamIntensity: number, landing = false): void {
    const groundY = this.getGroundY(this.position.x, this.position.z);
    const altitude = Math.max(0, this.position.y - groundY);
    this.groundGlowGroup.position.set(this.position.x, groundY, this.position.z);

    const altFade = THREE.MathUtils.clamp(1 - altitude / 36, 0.2, 1.0);
    const landingPulse = landing ? 1.0 + Math.sin(this.elapsed * 11.0) * 0.16 : 1.0;
    const idlePulse = 1.0 + Math.sin(this.elapsed * 4.4) * 0.06;
    const beamBoostScale = 1.0 + beamIntensity * 1.65;
    const scale =
      (0.9 + Math.min(altitude, 24) * 0.035) * (landing ? landingPulse * 1.18 : idlePulse) * beamBoostScale;

    this.groundGlowGroup.scale.set(scale, 1, scale);
    if (beamIntensity > 0) {
      this.groundGlowOuterMat.opacity = 0.82;
      this.groundGlowOuterMat.color.setHex(0x00ffaa);
      this.groundGlowInnerMat.opacity = 0.52;
      this.groundGlowInnerMat.color.setHex(0x88fff0);
    } else if (landing) {
      const flash = 0.55 + 0.35 * Math.sin(this.elapsed * 11.0);
      this.groundGlowOuterMat.opacity = flash;
      this.groundGlowOuterMat.color.setHex(0x00f5ff);
      this.groundGlowInnerMat.opacity = flash * 0.65;
      this.groundGlowInnerMat.color.setHex(0x39ff14);
    } else {
      this.groundGlowOuterMat.opacity = 0.4 * altFade;
      this.groundGlowOuterMat.color.setHex(0x00f5ff);
      this.groundGlowInnerMat.opacity = 0.22 * altFade;
      this.groundGlowInnerMat.color.setHex(0x39ff14);
    }
  }

  /**
   * Classic emerald-cyan Abduction Tractor Beam:
   * - Projects luminous translucent downward cone + rising energy rings straight to ground.
   * - Smoothly lifts, centers, spins in zero-G, and suspends ALL caught grabbables
   *   (bins, props, people, aliens, security officers, barrels, cars) beneath the saucer
   *   so you can carry them through the sky and drop/fling them on release!
   * - Never destroys collectible bins! Fires optional onBeamUpEntity callback once an
   *   entity has been beamed up close to the underside for > 0.35s.
   */
  private updateTractorBeam(
    dt: number,
    groundY: number,
    grabbables?: GrabbableEntity[]
  ): void {
    this.beamAnimPhase += dt;
    const emitterY = this.position.y - 0.55;
    const beamHeight = Math.max(1.2, emitterY - groundY);

    this.beamGroup.visible = true;
    this.beamGroup.position.set(this.position.x, emitterY, this.position.z);

    const pulseScale = 1.0 + Math.sin(this.elapsed * 14) * 0.05;
    this.beamOuterCone.scale.set(pulseScale, beamHeight, pulseScale);
    this.beamInnerCone.scale.set(pulseScale, beamHeight, pulseScale);
    this.beamOuterMat.opacity = 0.28 + Math.sin(this.elapsed * 10) * 0.06;
    this.beamInnerMat.opacity = 0.45 + Math.cos(this.elapsed * 12) * 0.08;

    // Animate rising upward energy rings travelling from ground straight into the saucer underside
    for (let i = 0; i < this.beamPulseRings.length; i++) {
      const ring = this.beamPulseRings[i];
      const frac = (this.beamAnimPhase * 1.15 + i / this.beamPulseRings.length) % 1.0;
      const yOff = -(1.0 - frac) * beamHeight;
      const rScale = THREE.MathUtils.lerp(4.6, 0.62, frac);
      ring.position.set(0, yOff, 0);
      ring.scale.set(rScale, rScale, 1);
      // Smooth fade-in at ground and fade-out into emitter lens
      const fade = Math.sin(frac * Math.PI);
      this.beamPulseRingMats[i].opacity = 0.25 + fade * 0.65;
    }

    // Fire gentle ground-beam callback on cooldown (sound / menace / feedback)
    this.tmpGroundPos.set(this.position.x, groundY + 0.3, this.position.z);
    if (this.beamCallbackCooldown <= 0) {
      this.beamCallbackCooldown = BEAM_BLAST_CALLBACK_INTERVAL;
      this.callbacks.onBeamBlast?.(this.tmpGroundPos.clone(), BEAM_RADIUS);
    }

    // Real Tractor Beam-Up Physics: pull, center, levitate & carry entities smoothly beneath saucer!
    this.beamActiveIdsScratch.clear();

    if (grabbables && grabbables.length > 0) {
      const radiusSq = BEAM_RADIUS * BEAM_RADIUS;
      const holdTargetY = Math.max(groundY + 0.85, this.position.y - BEAM_HOLD_TARGET_OFFSET_Y);

      for (let i = 0; i < grabbables.length; i++) {
        const g = grabbables[i];
        if (g.isInHopper || g.isGrabbed) continue;
        const body = g.body;
        if (!body || body.type === CANNON.Body.STATIC || body.mass <= 0) continue;

        const dx = body.position.x - this.position.x;
        const dz = body.position.z - this.position.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > radiusSq) continue;
        if (body.position.y > this.position.y + 0.6) continue;

        this.beamActiveIdsScratch.add(g.id);

        body.wakeUp();
        if (body.angularFactor.x === 0 && body.angularFactor.z === 0) {
          body.angularFactor.set(1, 1, 1);
        }

        const isHeavy = body.mass > 180;
        const responseRate = isHeavy ? 6.2 : 9.2;
        const blend = 1.0 - Math.exp(-responseRate * dt);

        // Give each caught entity a subtle unique offset in the column so multiple carried items orbit cleanly
        const slotAngle = this.elapsed * 1.45 + (body.id % 12) * 0.52;
        const orbitRadius = isHeavy ? 0.25 : 0.65;
        const targetX = this.position.x + Math.cos(slotAngle) * orbitRadius;
        const targetZ = this.position.z + Math.sin(slotAngle) * orbitRadius;
        const targetY = isHeavy ? Math.max(groundY + 1.15, holdTargetY - 0.55) : holdTargetY;

        const errX = targetX - body.position.x;
        const errZ = targetZ - body.position.z;
        const errY = targetY - body.position.y;

        const dist = Math.sqrt(distSq);
        const swirlMag = dist > 0.25 ? Math.min(2.2, dist * 0.45) : 0;
        const tangX = dist > 0.25 ? -dz / dist : 0;
        const tangZ = dist > 0.25 ? dx / dist : 0;

        // Match UFO flight velocity + centering spring + upward tractor lift (with gravity compensation!)
        const desiredVx =
          this.velocity.x * 0.94 +
          THREE.MathUtils.clamp(errX * 4.6, -15.0, 15.0) +
          tangX * swirlMag;
        const desiredVz =
          this.velocity.z * 0.94 +
          THREE.MathUtils.clamp(errZ * 4.6, -15.0, 15.0) +
          tangZ * swirlMag;
        // Feedforward +1.55 m/s offsets Cannon world gravity (-14.5 m/s^2) so held objects hover rock-solid!
        const desiredVy =
          this.velocity.y * 0.88 +
          THREE.MathUtils.clamp(errY * 5.2, -9.0, isHeavy ? 12.5 : 16.0) +
          1.55;

        body.velocity.x = THREE.MathUtils.lerp(body.velocity.x, desiredVx, blend);
        body.velocity.z = THREE.MathUtils.lerp(body.velocity.z, desiredVz, blend);
        body.velocity.y = THREE.MathUtils.clamp(
          THREE.MathUtils.lerp(body.velocity.y, desiredVy, blend),
          -12.0,
          18.5
        );

        // Gentle zero-G floating tumble/spin inside the tractor column
        const spinBlend = Math.min(1, dt * 4.2);
        const spinScale = isHeavy ? 0.45 : 1.0;
        body.angularVelocity.set(
          THREE.MathUtils.lerp(
            body.angularVelocity.x,
            Math.sin(this.elapsed * 2.1 + body.id) * 1.35 * spinScale,
            spinBlend
          ),
          THREE.MathUtils.lerp(body.angularVelocity.y, 2.4 * spinScale, spinBlend),
          THREE.MathUtils.lerp(
            body.angularVelocity.z,
            Math.cos(this.elapsed * 1.7 + body.id) * 1.35 * spinScale,
            spinBlend
          )
        );

        // Track entities held right up beneath the saucer underside (within 2.3m) for >=0.35s
        const distToUnderside = Math.hypot(
          body.position.x - this.position.x,
          body.position.y - holdTargetY,
          body.position.z - this.position.z
        );
        if (distToUnderside <= BEAM_ABDUCT_PROXIMITY) {
          const nextHold = (this.beamHoldTimes.get(g.id) ?? 0) + dt;
          this.beamHoldTimes.set(g.id, nextHold);
          if (nextHold >= BEAM_ABDUCT_NOTIFY_TIME) {
            if (this.cargoFill < 100 && !g.isInHopper && g.kind !== 'ski_lift_chair') {
              if (!this.callbacks.onCargoAbducted && !this.beamedNotifiedIds.has(g.id)) {
                this.beamedNotifiedIds.add(g.id);
                this.callbacks.onBeamUpEntity?.(g);
              }
              this.abductEntityIntoBay(g);
              this.beamHoldTimes.delete(g.id);
              continue;
            } else if (this.cargoFill >= 100) {
              if (this.fullToastCooldown <= 0) {
                this.fullToastCooldown = 2.5;
                this.callbacks.onCargoFull?.();
              }
            } else if (!this.beamedNotifiedIds.has(g.id)) {
              this.beamedNotifiedIds.add(g.id);
              this.callbacks.onBeamUpEntity?.(g);
            }
          }
        } else {
          this.beamHoldTimes.delete(g.id);
        }
      }
    }

    // Prune hold timers for entities that left the beam column
    if (this.beamHoldTimes.size > 0) {
      for (const id of this.beamHoldTimes.keys()) {
        if (!this.beamActiveIdsScratch.has(id)) {
          this.beamHoldTimes.delete(id);
        }
      }
    }
  }

  private getCargoFillCost(entity: GrabbableEntity): number {
    if (entity.isBin) return 14;
    if (entity.kind === 'vehicle') return 34;
    if (entity.kind === 'radioactive_barrel') return 16;
    return 12;
  }

  private abductEntityIntoBay(entity: GrabbableEntity): void {
    const savedMask = entity.body.collisionFilterMask;
    const fillCost = this.getCargoFillCost(entity);

    entity.isInHopper = true;
    entity.isGrabbed = false;
    entity.mesh.visible = false;
    entity.body.type = CANNON.Body.KINEMATIC;
    entity.body.collisionFilterMask = 0;
    entity.body.position.set(0, -180, 0);
    entity.body.velocity.set(0, 0, 0);
    entity.body.angularVelocity.set(0, 0, 0);
    entity.body.updateMassProperties();

    this.storedCargo.push({ entity, savedMask, fillCost });
    this.cargoFill = Math.min(100, this.cargoFill + fillCost);
    this.callbacks.onCargoAbducted?.(entity, this.cargoFill, this.storedCargo.length);
  }

  private spawnWarpTrailOrb(): void {
    const orb = this.trailOrbs[this.trailCursor];
    this.trailCursor = (this.trailCursor + 1) % TRAIL_POOL_SIZE;

    const speed = this.velocity.length();
    const backX = speed > 1 ? -this.velocity.x / speed : Math.sin(this.yaw);
    const backZ = speed > 1 ? -this.velocity.z / speed : Math.cos(this.yaw);
    const sideAngle = Math.random() * Math.PI * 2;
    const ringR = SAUCER_RADIUS * (0.45 + Math.random() * 0.5);

    orb.active = true;
    orb.age = 0;
    orb.maxAge = this.isBoosting ? 0.44 : 0.3;
    orb.startScale = this.isBoosting ? 1.1 + Math.random() * 0.55 : 0.65 + Math.random() * 0.3;
    orb.mesh.position.set(
      this.position.x + backX * 1.4 + Math.cos(sideAngle) * ringR * 0.55,
      this.position.y - 0.08 + (Math.random() - 0.5) * 0.32,
      this.position.z + backZ * 1.4 + Math.sin(sideAngle) * ringR * 0.55
    );
    orb.vel.set(
      backX * (4 + Math.random() * 4) + (Math.random() - 0.5) * 2.2,
      (Math.random() - 0.5) * 1.5,
      backZ * (4 + Math.random() * 4) + (Math.random() - 0.5) * 2.2
    );
    orb.mesh.scale.setScalar(orb.startScale);
    orb.mesh.visible = true;
  }

  private updateWarpTrail(dt: number): void {
    for (let i = 0; i < this.trailOrbs.length; i++) {
      const orb = this.trailOrbs[i];
      if (!orb.active) continue;

      orb.age += dt;
      if (orb.age >= orb.maxAge) {
        orb.active = false;
        orb.mesh.visible = false;
        continue;
      }

      orb.mesh.position.addScaledVector(orb.vel, dt);
      const life = 1.0 - orb.age / orb.maxAge;
      orb.mesh.scale.setScalar(Math.max(0.03, orb.startScale * life));
      (orb.mesh.material as THREE.MeshBasicMaterial).opacity = life * 0.85;
    }
  }

  private updateCamera(dt: number, camera: THREE.PerspectiveCamera): void {
    const dist = CAM_DISTANCE * this.camZoom;
    const horizDist = Math.cos(this.camPitch) * dist;
    const vertOff = Math.sin(this.camPitch) * dist + CAM_HEIGHT * 0.55;

    this.tmpDesiredCamPos.set(
      this.position.x + Math.sin(this.camYaw) * horizDist,
      this.position.y + vertOff,
      this.position.z + Math.cos(this.camYaw) * horizDist
    );

    const camGroundY = this.getGroundY(this.tmpDesiredCamPos.x, this.tmpDesiredCamPos.z);
    if (this.tmpDesiredCamPos.y < camGroundY + 1.35) {
      this.tmpDesiredCamPos.y = camGroundY + 1.35;
    }

    this.tmpDesiredLook.set(
      this.position.x + this.velocity.x * 0.08,
      this.position.y + 0.55,
      this.position.z + this.velocity.z * 0.08
    );

    if (!this.cameraInitialized) {
      this.camPos.copy(this.tmpDesiredCamPos);
      this.camLookTarget.copy(this.tmpDesiredLook);
      this.cameraInitialized = true;
    } else {
      const posLerp = 1 - Math.exp(-8.5 * dt);
      const lookLerp = 1 - Math.exp(-12.0 * dt);
      this.camPos.lerp(this.tmpDesiredCamPos, posLerp);
      this.camLookTarget.lerp(this.tmpDesiredLook, lookLerp);
    }

    camera.position.copy(this.camPos);
    camera.up.copy(WORLD_UP);
    camera.lookAt(this.camLookTarget);

    const speedRatio = THREE.MathUtils.clamp(
      Math.hypot(this.velocity.x, this.velocity.z) / WARP_MAX_SPEED,
      0,
      1
    );
    const targetFov = this.isBoosting
      ? CAM_WARP_FOV
      : THREE.MathUtils.lerp(CAM_BASE_FOV, CAM_BASE_FOV + 6.5, speedRatio);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6.5);
      camera.updateProjectionMatrix();
    }
  }

  private buildTelemetry(isHonking: boolean): TruckTelemetry {
    const speedMs = this.velocity.length();
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const forwardSpeed = this.velocity.x * fwdX + this.velocity.z * fwdZ;

    return {
      speedKmh: speedMs * 3.6,
      forwardSpeed,
      rpmNormalized: THREE.MathUtils.clamp(0.18 + (speedMs / WARP_MAX_SPEED) * 0.82, 0.18, 1.0),
      isReversing: forwardSpeed < -2.5,
      isHonking,
      isBoosting: this.isBoosting,
      boostLevel: this.boostLevel,
      isAirborne: this.isAirborne,
      airTimeSeconds: this.airTimeSeconds,
      cameraMode: 'follow',
      worldPosition: this.position.clone(),
      worldQuaternion: this.root.quaternion.clone(),
      forwardDir: new THREE.Vector3(fwdX, 0, fwdZ),
      rightDir: new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)),
    };
  }
}
