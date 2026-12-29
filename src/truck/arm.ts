import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type ArmPhase,
  type ArmTelemetry,
  type GrabbableEntity,
  type TruckInputState,
  type TruckVisualRig,
  type UpgradeLevels,
} from '../types';
import type { HopperContentsManager } from './hopper';

export interface ArmCallbacks {
  onGrab?: (entity: GrabbableEntity) => void;
  onBinEmptied?: (entity: GrabbableEntity, fillAdded: number) => void;
  onEntityHoppered?: (entity: GrabbableEntity) => void;
  onYeet?: (entity: GrabbableEntity, launchSpeed: number) => void;
  onCompact?: (reducedFill: number, hadNonBinItem: boolean) => void;
  onCompactorMaxed?: () => void;
  onBlackHoleFormed?: () => void;
  onHopperFull?: () => void;
  onTruckBounce?: (strength: number) => void;
  onSpawnCompactorParticles?: (worldPos: THREE.Vector3, count: number) => void;
}

interface ArmPose {
  extX: number;
  carriageZ: number;
  yaw: number;
  boomAngle: number;
  forearmAngle: number;
  wristTilt: number;
  clawOpen: number;
}

interface SavedCollisionFilter {
  group: number;
  mask: number;
}

const BASE_RETICLE_LOCAL_OFFSET = new THREE.Vector3(3.2, 0, -0.35);
const RETICLE_VISUAL_RADIUS = 2.5;
const BASE_REACH_SCAN_RADIUS = 2.6;
const MAX_VERTICAL_REACH = 3.0;
const RETICLE_Y = 0.06;

const HOPPER_CAPACITY_MULTIPLIERS = [1.0, 1.35, 1.75, 2.25] as const;
const COMPACTED_FLOOR_FRACTIONS = [0.48, 0.34, 0.22, 0.14] as const;
const COMPACTOR_SQUISH_BY_TIER = [32, 42, 52, 64] as const;
const ARM_REACH_RADII = [2.6, 3.6, 4.7, 6.4] as const;
const RETICLE_X_OFFSETS = [3.2, 3.6, 4.1, 4.8] as const;
const ARM_CYCLE_SPEED_MULTS = [1.0, 1.18, 1.35, 1.55] as const;
const ARM_MAX_EXT_X_BY_TIER = [1.45, 2.45, 3.65, 6.6] as const;
const DOC_OCK_SEGMENTS = 6;

const BOOM_LENGTH = 1.85;
const FOREARM_LENGTH = 1.75;
const GRAB_ANCHOR_X = 0.38;
const MIN_CARRIAGE_Z = -0.85;
const MAX_CARRIAGE_Z = 1.45;
const MAX_TURRET_YAW = 0.68;

const IDLE_POSE: ArmPose = {
  extX: 0.04,
  carriageZ: 0.0,
  yaw: 0.0,
  boomAngle: 1.46, // ~84 deg: tucked upright alongside truck
  forearmAngle: -2.86, // ~-164 deg: folded neatly back down
  wristTilt: -0.22,
  clawOpen: 0.16,
};

const COLOR_CYAN = new THREE.Color(0x38bdf8);
const COLOR_LIME = new THREE.Color(0x84cc16);
const COLOR_GOLD = new THREE.Color(0xfacc15);
const COLOR_ORANGE = new THREE.Color(0xf97316);
const COLOR_RED = new THREE.Color(0xef4444);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function clonePose(p: ArmPose): ArmPose {
  return {
    extX: p.extX,
    carriageZ: p.carriageZ,
    yaw: p.yaw,
    boomAngle: p.boomAngle,
    forearmAngle: p.forearmAngle,
    wristTilt: p.wristTilt,
    clawOpen: p.clawOpen,
  };
}

function lerpPose(a: ArmPose, b: ArmPose, t: number, out: ArmPose): void {
  out.extX = lerp(a.extX, b.extX, t);
  out.carriageZ = lerp(a.carriageZ, b.carriageZ, t);
  out.yaw = lerp(a.yaw, b.yaw, t);
  out.boomAngle = lerp(a.boomAngle, b.boomAngle, t);
  out.forearmAngle = lerp(a.forearmAngle, b.forearmAngle, t);
  out.wristTilt = lerp(a.wristTilt, b.wristTilt, t);
  out.clawOpen = lerp(a.clawOpen, b.clawOpen, t);
}

export class HydraulicArmSystem {
  private readonly scene: THREE.Scene;
  private readonly truckBody: CANNON.Body;
  private readonly truckRig: TruckVisualRig;
  private readonly callbacks: ArmCallbacks;
  private readonly hopperContents?: HopperContentsManager;

  // Arm visual hierarchy (children of truckRig.armMount)
  private readonly baseGroup: THREE.Group;
  private readonly carriageGroup: THREE.Group;
  private readonly slideGroup: THREE.Group;
  private readonly turretGroup: THREE.Group;
  private readonly boomPivot: THREE.Group;
  private readonly forearmPivot: THREE.Group;
  private readonly wristPivot: THREE.Group;
  private readonly clawLeft: THREE.Group;
  private readonly clawRight: THREE.Group;
  private readonly grabAnchor: THREE.Object3D;

  // Decorative animated hydraulic cylinders
  private readonly boomCylBarrel: THREE.Group;
  private readonly boomCylRod: THREE.Group;
  private readonly forearmCylBarrel: THREE.Group;
  private readonly forearmCylRod: THREE.Group;
  private readonly outriggerBeamMesh: THREE.Mesh;

  // Standard yellow arm visual meshes (hidden in Doc-Ock tier 3)
  private readonly standardArmMeshes: THREE.Object3D[] = [];

  // Doc-Ock Tier 3 Metallic Articulated Tentacle Arm
  private readonly docOckGroup: THREE.Group;
  private readonly docOckSegments: THREE.Group[] = [];
  private readonly docOckRingMats: THREE.MeshStandardMaterial[] = [];
  private readonly docOckHead: THREE.Group;
  private readonly docOckProngs: THREE.Group[] = [];
  private readonly docOckEyeMat: THREE.MeshStandardMaterial;
  private docOckIdleBlend = 1;

  // Kerbside ground reach reticle (added to scene)
  private readonly reticleGroup: THREE.Group;
  private readonly reticleOuterMat: THREE.MeshBasicMaterial;
  private readonly reticleInnerMat: THREE.MeshBasicMaterial;
  private readonly reticleTicksGroup: THREE.Group;
  private readonly lockRingGroup: THREE.Group;
  private readonly lockRingMat: THREE.MeshBasicMaterial;

  // Upgrade levels & derived parameters
  private armTier = 0;
  private compactorTier = 0;
  private hopperCapacityMultiplier = 1.0;
  private reachScanRadius: number = BASE_REACH_SCAN_RADIUS;
  private cycleSpeedMultiplier = 1.0;
  private maxExtX: number = ARM_MAX_EXT_X_BY_TIER[0];
  private targetReticleOffsetX: number = RETICLE_X_OFFSETS[0];
  private currentReticleOffsetX: number = RETICLE_X_OFFSETS[0];
  private targetReticleScale = 1.0;
  private currentReticleScale = 1.0;
  private readonly reticleLocalOffset = BASE_RETICLE_LOCAL_OFFSET.clone();
  private isVisible = true;

  // Compactor & hopper visual rest transforms
  private readonly compactorRestPos: THREE.Vector3;
  private readonly compactorRestRot: THREE.Euler;
  private readonly hopperFillBaseScale: THREE.Vector3;

  // Arm state machine
  private phase: ArmPhase = 'idle';
  private phaseTime = 0;
  private phaseDuration = 0.01;
  private phaseSpeedBoost = 1;
  private currentPose: ArmPose = clonePose(IDLE_POSE);
  private startPose: ArmPose = clonePose(IDLE_POSE);
  private targetPose: ArmPose = clonePose(IDLE_POSE);
  private setDownPose: ArmPose = clonePose(IDLE_POSE);

  // Grabbing state
  private targetedEntity: GrabbableEntity | null = null;
  private pendingTarget: GrabbableEntity | null = null;
  private heldEntity: GrabbableEntity | null = null;
  private heldOriginalFilter: SavedCollisionFilter | null = null;
  private heldLocalYaw = 0;
  private hasDumpedThisCycle = false;
  private dumpingAsBinShake = false;
  private dumpingAsSuperHeavyFling = false;
  private hasReleasedOnReturn = false;
  private isWhiffExtend = false;
  private whiffLocalTarget = new THREE.Vector3(2.0, -0.55, 0);

  // Hopper & compactor state
  private hopperFill = 0;
  private compactedFloor = 0;
  private compactedDensity = 0;
  private visualHopperFill = 0;
  private nonBinItemsInHopper = 0;
  private isCompacting = false;
  private isCompactorStrained = false;
  private compactTime = 0;
  private compactStartFill = 0;
  private compactTargetFill = 0;
  private compactReducedAmount = 0;
  private hasFiredCompactCrunch = false;

  // Motion tracking & animation clock
  private elapsed = 0;
  private readonly reticleWorldPos = new THREE.Vector3();
  private readonly prevGrabWorldPos = new THREE.Vector3();
  private readonly grabWorldVel = new THREE.Vector3();
  private hasPrevGrabPos = false;

  // Reusable scratch math objects
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpVecE = new THREE.Vector3();
  private readonly tmpVecF = new THREE.Vector3();
  private readonly tmpVecG = new THREE.Vector3();
  private readonly tmpSegStart = new THREE.Vector3();
  private readonly tmpSegEnd = new THREE.Vector3();
  private readonly tmpSegDir = new THREE.Vector3();
  private readonly tmpZAxis = new THREE.Vector3(0, 0, 1);
  private readonly tmpQuatA = new THREE.Quaternion();
  private readonly tmpQuatB = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpColor = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    _world: CANNON.World,
    truckBody: CANNON.Body,
    truckRig: TruckVisualRig,
    callbacks: ArmCallbacks = {},
    hopperContents?: HopperContentsManager,
  ) {
    this.scene = scene;
    this.truckBody = truckBody;
    this.truckRig = truckRig;
    this.callbacks = callbacks;
    this.hopperContents = hopperContents;

    this.compactorRestPos = truckRig.compactorPaddle.position.clone();
    this.compactorRestRot = truckRig.compactorPaddle.rotation.clone();
    this.hopperFillBaseScale = new THREE.Vector3(
      truckRig.hopperFillMesh.scale.x > 0.01 ? truckRig.hopperFillMesh.scale.x : 1,
      1,
      truckRig.hopperFillMesh.scale.z > 0.01 ? truckRig.hopperFillMesh.scale.z : 1,
    );

    // Build stylized articulated hydraulic arm
    const yellowMat = new THREE.MeshStandardMaterial({
      color: 0xf4b41a,
      roughness: 0.44,
      metalness: 0.16,
      flatShading: true,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2b303a,
      roughness: 0.56,
      metalness: 0.45,
      flatShading: true,
    });
    const charcoalMat = new THREE.MeshStandardMaterial({
      color: 0x1e222a,
      roughness: 0.72,
      metalness: 0.25,
      flatShading: true,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.18,
      metalness: 0.85,
      flatShading: true,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x16181d,
      roughness: 0.88,
      metalness: 0.05,
      flatShading: true,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.4,
      metalness: 0.1,
      flatShading: true,
    });

    this.baseGroup = new THREE.Group();
    this.baseGroup.name = 'hydraulicArmBase';
    this.truckRig.armMount.add(this.baseGroup);

    // Side-mount heavy rail bolted to the +X kerbside of the truck
    const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, 2.35), darkSteelMat);
    railBar.position.set(-0.04, 0, 0.22);
    railBar.castShadow = true;
    railBar.receiveShadow = true;
    this.baseGroup.add(railBar);

    const railLipTop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 2.38), charcoalMat);
    railLipTop.position.set(-0.01, 0.19, 0.22);
    this.baseGroup.add(railLipTop);

    const railLipBot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 2.38), charcoalMat);
    railLipBot.position.set(-0.01, -0.19, 0.22);
    this.baseGroup.add(railLipBot);

    // Sliding Z carriage
    this.carriageGroup = new THREE.Group();
    this.baseGroup.add(this.carriageGroup);

    const carriageHousing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.44, 0.56), yellowMat);
    carriageHousing.position.set(0.08, 0, 0);
    carriageHousing.castShadow = true;
    this.carriageGroup.add(carriageHousing);

    const slideTubeSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.24), darkSteelMat);
    slideTubeSleeve.position.set(0.16, -0.02, 0);
    this.carriageGroup.add(slideTubeSleeve);

    // Telescopic horizontal outrigger slide (+X)
    this.slideGroup = new THREE.Group();
    this.carriageGroup.add(this.slideGroup);

    const outriggerBeam = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.15, 0.16), chromeMat);
    outriggerBeam.position.set(-0.62, -0.02, 0);
    outriggerBeam.castShadow = true;
    this.slideGroup.add(outriggerBeam);
    this.outriggerBeamMesh = outriggerBeam;

    const turretPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.34, 8), darkSteelMat);
    turretPedestal.position.set(0.08, -0.16, 0);
    turretPedestal.castShadow = true;
    this.slideGroup.add(turretPedestal);

    // Rotating yaw turret
    this.turretGroup = new THREE.Group();
    this.turretGroup.position.set(0.08, 0, 0);
    this.slideGroup.add(this.turretGroup);

    const turretCheekL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.07), yellowMat);
    turretCheekL.position.set(0.02, -0.06, -0.15);
    turretCheekL.castShadow = true;
    this.turretGroup.add(turretCheekL);

    const turretCheekR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.07), yellowMat);
    turretCheekR.position.set(0.02, -0.06, 0.15);
    turretCheekR.castShadow = true;
    this.turretGroup.add(turretCheekR);

    const shoulderPin = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.4, 8), charcoalMat);
    shoulderPin.rotation.x = Math.PI / 2;
    this.turretGroup.add(shoulderPin);

    // Lower boom pivot (extends along local +X by BOOM_LENGTH)
    this.boomPivot = new THREE.Group();
    this.turretGroup.add(this.boomPivot);

    const boomMain = new THREE.Mesh(new THREE.BoxGeometry(BOOM_LENGTH, 0.22, 0.2), yellowMat);
    boomMain.position.set(BOOM_LENGTH * 0.5, 0, 0);
    boomMain.castShadow = true;
    boomMain.receiveShadow = true;
    this.boomPivot.add(boomMain);

    // Dark reinforcement collar & hazard stripe along lower boom
    const boomCollar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.25, 0.23), darkSteelMat);
    boomCollar.position.set(BOOM_LENGTH * 0.48, 0, 0);
    this.boomPivot.add(boomCollar);

    const boomStripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.255, 0.235), hazardMat);
    boomStripe.position.set(BOOM_LENGTH * 0.48, 0, 0);
    this.boomPivot.add(boomStripe);

    const elbowKnuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 8), charcoalMat);
    elbowKnuckle.position.set(BOOM_LENGTH, 0, 0);
    elbowKnuckle.rotation.x = Math.PI / 2;
    elbowKnuckle.castShadow = true;
    this.boomPivot.add(elbowKnuckle);

    // Decorative hydraulic cylinder 1 (turret -> lower boom)
    this.boomCylBarrel = this.createCylinderSegment(0.56, 0.062, darkSteelMat);
    this.turretGroup.add(this.boomCylBarrel);
    this.boomCylRod = this.createCylinderSegment(0.58, 0.034, chromeMat);
    this.turretGroup.add(this.boomCylRod);

    // Upper forearm pivot (at tip of lower boom, extends along local +X by FOREARM_LENGTH)
    this.forearmPivot = new THREE.Group();
    this.forearmPivot.position.set(BOOM_LENGTH, 0, 0);
    this.boomPivot.add(this.forearmPivot);

    const forearmBeam = new THREE.Mesh(new THREE.BoxGeometry(FOREARM_LENGTH, 0.17, 0.16), yellowMat);
    forearmBeam.position.set(FOREARM_LENGTH * 0.5, 0, 0);
    forearmBeam.castShadow = true;
    forearmBeam.receiveShadow = true;
    this.forearmPivot.add(forearmBeam);

    const forearmSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.195, 0.185), darkSteelMat);
    forearmSleeve.position.set(FOREARM_LENGTH * 0.22, 0, 0);
    this.forearmPivot.add(forearmSleeve);

    const forearmActuatorTab = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.12), darkSteelMat);
    forearmActuatorTab.position.set(0.24, 0.11, 0.1);
    this.forearmPivot.add(forearmActuatorTab);

    const wristPin = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.28, 8), charcoalMat);
    wristPin.position.set(FOREARM_LENGTH, 0, 0);
    wristPin.rotation.x = Math.PI / 2;
    this.forearmPivot.add(wristPin);

    // Decorative hydraulic cylinder 2 (lower boom -> upper forearm, outer face)
    this.forearmCylBarrel = this.createCylinderSegment(0.78, 0.052, darkSteelMat);
    this.boomPivot.add(this.forearmCylBarrel);
    this.forearmCylRod = this.createCylinderSegment(0.8, 0.03, chromeMat);
    this.boomPivot.add(this.forearmCylRod);

    // Rotating wrist pivot
    this.wristPivot = new THREE.Group();
    this.wristPivot.position.set(FOREARM_LENGTH, 0, 0);
    this.forearmPivot.add(this.wristPivot);

    const wristHead = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.44), darkSteelMat);
    wristHead.position.set(0.06, 0, 0);
    wristHead.castShadow = true;
    this.wristPivot.add(wristHead);

    const wristCap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.36), yellowMat);
    wristCap.position.set(0.02, 0, 0);
    this.wristPivot.add(wristCap);

    // Curved pincer claws (left = -Z side, right = +Z side)
    this.clawLeft = this.buildClawJaw(-1, yellowMat, darkSteelMat, rubberMat);
    this.clawLeft.position.set(0.08, 0, -0.17);
    this.wristPivot.add(this.clawLeft);

    this.clawRight = this.buildClawJaw(1, yellowMat, darkSteelMat, rubberMat);
    this.clawRight.position.set(0.08, 0, 0.17);
    this.wristPivot.add(this.clawRight);

    // Center point inside the curved jaws where grabbed items attach
    this.grabAnchor = new THREE.Object3D();
    this.grabAnchor.position.set(GRAB_ANCHOR_X, 0, 0);
    this.wristPivot.add(this.grabAnchor);

    // Collect standard arm visual objects so Doc-Ock tier 3 can hide them without breaking IK pivots
    this.standardArmMeshes.push(
      railBar,
      railLipTop,
      railLipBot,
      carriageHousing,
      slideTubeSleeve,
      outriggerBeam,
      turretPedestal,
      turretCheekL,
      turretCheekR,
      shoulderPin,
      boomMain,
      boomCollar,
      boomStripe,
      elbowKnuckle,
      this.boomCylBarrel,
      this.boomCylRod,
      forearmBeam,
      forearmSleeve,
      forearmActuatorTab,
      wristPin,
      this.forearmCylBarrel,
      this.forearmCylRod,
      wristHead,
      wristCap,
      this.clawLeft,
      this.clawRight,
    );

    // Build Doc-Ock Tier 3 Articulated Metallic Tentacle Arm (hidden until armTier >= 3)
    const {
      group: docOckGroup,
      segments: docOckSegments,
      ringMats: docOckRingMats,
      head: docOckHead,
      prongs: docOckProngs,
      eyeMat: docOckEyeMat,
    } = this.buildDocOckTentacle();
    this.docOckGroup = docOckGroup;
    this.docOckSegments = docOckSegments;
    this.docOckRingMats = docOckRingMats;
    this.docOckHead = docOckHead;
    this.docOckProngs = docOckProngs;
    this.docOckEyeMat = docOckEyeMat;
    this.docOckGroup.visible = false;
    this.baseGroup.add(this.docOckGroup);

    // Build kerbside ground reach reticle
    this.reticleGroup = new THREE.Group();
    this.reticleGroup.name = 'kerbsideReachReticle';
    this.scene.add(this.reticleGroup);

    this.reticleOuterMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(RETICLE_VISUAL_RADIUS - 0.13, RETICLE_VISUAL_RADIUS, 40),
      this.reticleOuterMat,
    );
    outerRing.rotation.x = -Math.PI / 2;
    this.reticleGroup.add(outerRing);

    this.reticleInnerMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerDisc = new THREE.Mesh(
      new THREE.CircleGeometry(RETICLE_VISUAL_RADIUS - 0.13, 36),
      this.reticleInnerMat,
    );
    innerDisc.rotation.x = -Math.PI / 2;
    this.reticleGroup.add(innerDisc);

    // Rotating dashed ticks around outer perimeter
    this.reticleTicksGroup = new THREE.Group();
    this.reticleGroup.add(this.reticleTicksGroup);
    const tickGeo = new THREE.PlaneGeometry(0.28, 0.08);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const tick = new THREE.Mesh(tickGeo, this.reticleOuterMat);
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = -angle;
      tick.position.set(
        Math.cos(angle) * (RETICLE_VISUAL_RADIUS + 0.18),
        0.005,
        Math.sin(angle) * (RETICLE_VISUAL_RADIUS + 0.18),
      );
      this.reticleTicksGroup.add(tick);
    }

    // Target lock-on ring that snaps beneath the nearest grabbable entity
    this.lockRingGroup = new THREE.Group();
    this.lockRingGroup.visible = false;
    this.scene.add(this.lockRingGroup);

    this.lockRingMat = new THREE.MeshBasicMaterial({
      color: COLOR_GOLD.clone(),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const lockRing = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.62, 24), this.lockRingMat);
    lockRing.rotation.x = -Math.PI / 2;
    this.lockRingGroup.add(lockRing);

    const lockInner = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.31, 16),
      this.lockRingMat,
    );
    lockInner.rotation.x = -Math.PI / 2;
    lockInner.position.y = 0.005;
    this.lockRingGroup.add(lockInner);

    // Initialize arm in idle pose & hopper fill visuals
    this.applyPose(this.currentPose);
    this.updateHopperFillVisual(0);
  }

  private buildDocOckTentacle(): {
    group: THREE.Group;
    segments: THREE.Group[];
    ringMats: THREE.MeshStandardMaterial[];
    head: THREE.Group;
    prongs: THREE.Group[];
    eyeMat: THREE.MeshStandardMaterial;
  } {
    const group = new THREE.Group();
    group.name = 'docOckTentacleArm';

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xd6dee8,
      roughness: 0.16,
      metalness: 0.9,
      flatShading: true,
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x262c36,
      roughness: 0.36,
      metalness: 0.78,
      flatShading: true,
    });
    const darkJointMat = new THREE.MeshStandardMaterial({
      color: 0x15181e,
      roughness: 0.48,
      metalness: 0.65,
      flatShading: true,
    });

    // Heavy metallic tentacle shoulder socket bolted onto the kerbside mount
    const socketBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 0.24, 10),
      gunmetalMat,
    );
    socketBase.rotation.z = -Math.PI / 2;
    socketBase.position.set(0.02, 0.08, 0.15);
    socketBase.castShadow = true;
    group.add(socketBase);

    const socketGlowMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xff3b00,
      emissiveIntensity: 1.5,
      roughness: 0.25,
      metalness: 0.2,
    });
    const socketRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.27, 0.036, 8, 16),
      socketGlowMat,
    );
    socketRing.rotation.y = Math.PI / 2;
    socketRing.position.set(0.13, 0.08, 0.15);
    group.add(socketRing);

    // 6-segment articulated chrome/gunmetal spine with glowing red-orange power rings
    const segments: THREE.Group[] = [];
    const ringMats: THREE.MeshStandardMaterial[] = [socketGlowMat];

    for (let i = 0; i < DOC_OCK_SEGMENTS; i++) {
      const seg = new THREE.Group();
      const taper = 1 - (i / DOC_OCK_SEGMENTS) * 0.28;
      const r = 0.16 * taper;

      // Central gunmetal vertebra cylinder aligned along +Z (for lookAt orientation)
      const vertebra = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.92, r * 1.06, 0.84, 8),
        gunmetalMat,
      );
      vertebra.rotation.x = Math.PI / 2;
      vertebra.castShadow = true;
      seg.add(vertebra);

      // Sleek chrome outer armor plates wrapping top/bottom/sides
      const topPlate = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.25, r * 0.48, 0.66),
        chromeMat,
      );
      topPlate.position.set(0, r * 0.86, 0);
      topPlate.castShadow = true;
      seg.add(topPlate);

      const botPlate = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.1, r * 0.36, 0.62),
        chromeMat,
      );
      botPlate.position.set(0, -r * 0.84, 0);
      seg.add(botPlate);

      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.34, r * 0.62, 0.72),
          chromeMat,
        );
        rib.position.set(side * r * 0.92, 0, 0);
        seg.add(rib);
      }

      // Glowing red-orange power ring seated at the front joint of each segment
      const ringMat = new THREE.MeshStandardMaterial({
        color: 0xff5a1f,
        emissive: 0xff3b00,
        emissiveIntensity: 1.65,
        roughness: 0.22,
        metalness: 0.2,
      });
      ringMats.push(ringMat);
      const powerRing = new THREE.Mesh(
        new THREE.TorusGeometry(r * 1.02, 0.028 * taper, 8, 16),
        ringMat,
      );
      powerRing.position.set(0, 0, 0.45);
      seg.add(powerRing);

      group.add(seg);
      segments.push(seg);
    }

    // 4-prong mechanical Doc-Ock pincer head with glowing crimson central eye core
    const head = new THREE.Group();
    head.name = 'docOckPincerHead';

    // Head body aligned along +X (matching wristPivot grab direction)
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.14, 0.24, 10),
      gunmetalMat,
    );
    collar.rotation.z = -Math.PI / 2;
    collar.position.set(-0.02, 0, 0);
    collar.castShadow = true;
    head.add(collar);

    const headHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.2, 0.22, 8),
      chromeMat,
    );
    headHousing.rotation.z = -Math.PI / 2;
    headHousing.position.set(0.13, 0, 0);
    headHousing.castShadow = true;
    head.add(headHousing);

    const eyeSocket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 0.08, 10),
      darkJointMat,
    );
    eyeSocket.rotation.z = -Math.PI / 2;
    eyeSocket.position.set(0.24, 0, 0);
    head.add(eyeSocket);

    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0xff1e38,
      emissive: 0xdc2626,
      emissiveIntensity: 2.3,
      roughness: 0.15,
      metalness: 0.1,
    });
    const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), eyeMat);
    eyeCore.position.set(0.27, 0, 0);
    head.add(eyeCore);

    // 4 articulated mechanical pincer prongs arrayed at 45°, 135°, 225°, 315° around +X
    const prongs: THREE.Group[] = [];
    for (let p = 0; p < 4; p++) {
      const radialAngle = (p / 4) * Math.PI * 2 + Math.PI / 4;
      const mount = new THREE.Group();
      mount.rotation.x = radialAngle;
      head.add(mount);

      const prongPivot = new THREE.Group();
      prongPivot.position.set(0.16, 0.18, 0);
      mount.add(prongPivot);

      const knuckle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 0.09, 8),
        darkJointMat,
      );
      knuckle.rotation.x = Math.PI / 2;
      prongPivot.add(knuckle);

      // Proximal blade angled slightly outward (+Y)
      const prox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.075, 0.08), chromeMat);
      prox.position.set(0.15, 0.075, 0);
      prox.rotation.z = 0.42;
      prox.castShadow = true;
      prongPivot.add(prox);

      // Distal hooked talon curving inward (-Y) toward grabAnchor
      const dist = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.065, 0.072), gunmetalMat);
      dist.position.set(0.42, 0.06, 0);
      dist.rotation.z = -0.48;
      dist.castShadow = true;
      prongPivot.add(dist);

      // Sharp metallic claw tip
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 4), chromeMat);
      tip.position.set(0.57, -0.04, 0);
      tip.rotation.z = -Math.PI / 2 - 0.55;
      prongPivot.add(tip);

      prongs.push(prongPivot);
    }

    group.add(head);

    return { group, segments, ringMats, head, prongs, eyeMat };
  }

  public applyUpgrades(upgrades: UpgradeLevels): void {
    const capTier = clamp(Math.floor(upgrades.hopperCapacity), 0, 3);
    const armTier = clamp(Math.floor(upgrades.armTier), 0, 3);
    this.compactorTier = clamp(Math.floor(upgrades.compactorTier ?? 0), 0, 3);

    this.hopperCapacityMultiplier = HOPPER_CAPACITY_MULTIPLIERS[capTier];
    this.armTier = armTier;
    this.reachScanRadius = ARM_REACH_RADII[armTier];
    this.cycleSpeedMultiplier = ARM_CYCLE_SPEED_MULTS[armTier];
    this.maxExtX = ARM_MAX_EXT_X_BY_TIER[armTier];
    this.targetReticleOffsetX = RETICLE_X_OFFSETS[armTier];
    this.targetReticleScale = this.reachScanRadius / BASE_REACH_SCAN_RADIUS;

    const isDocOck = armTier >= 3;
    for (let i = 0; i < this.standardArmMeshes.length; i++) {
      this.standardArmMeshes[i].visible = !isDocOck;
    }
    this.docOckGroup.visible = isDocOck;
    if (isDocOck) {
      this.truckRig.root.updateMatrixWorld(true);
      this.updateDocOckTentacle(0);
    }
  }

  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    this.baseGroup.visible = visible;
    this.reticleGroup.visible = visible;
    if (!visible) {
      this.lockRingGroup.visible = false;
    }
  }

  public clearHopperFill(): void {
    this.hopperFill = 0;
    this.compactedFloor = 0;
    this.compactedDensity = 0;
    this.visualHopperFill = 0;
    this.nonBinItemsInHopper = 0;
    if (this.isCompacting) {
      this.compactStartFill = 0;
      this.compactTargetFill = 0;
      this.isCompactorStrained = false;
    }
    this.updateHopperFillVisual(0);
  }

  private createCylinderSegment(
    length: number,
    radius: number,
    material: THREE.Material,
  ): THREE.Group {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8), material);
    mesh.rotation.z = -Math.PI / 2; // Align cylinder axis with +X
    mesh.position.x = length * 0.5;
    mesh.castShadow = true;
    group.add(mesh);
    return group;
  }

  private buildClawJaw(
    sideSign: -1 | 1,
    yellowMat: THREE.Material,
    darkSteelMat: THREE.Material,
    rubberMat: THREE.Material,
  ): THREE.Group {
    const jaw = new THREE.Group();

    // Base knuckle
    const pivotCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.24, 8), darkSteelMat);
    jaw.add(pivotCyl);

    // Proximal arm segment angled slightly outward
    const seg1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.08), yellowMat);
    seg1.position.set(0.14, 0, sideSign * 0.09);
    seg1.rotation.y = -sideSign * 0.42;
    seg1.castShadow = true;
    jaw.add(seg1);

    // Distal curved finger hooking inward to cradle bins & props
    const seg2 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.17, 0.075), darkSteelMat);
    seg2.position.set(0.36, 0, sideSign * 0.13);
    seg2.rotation.y = sideSign * 0.42;
    seg2.castShadow = true;
    jaw.add(seg2);

    // Rubber grip pad on inner face
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.04), rubberMat);
    pad.position.set(0.35, 0, sideSign * 0.095);
    pad.rotation.y = sideSign * 0.42;
    jaw.add(pad);

    return jaw;
  }

  public update(
    dt: number,
    input: TruckInputState,
    grabbables: GrabbableEntity[],
  ): ArmTelemetry {
    const stepDt = Math.min(Math.max(dt, 0.0001), 0.05);
    this.elapsed += stepDt;

    // 1. Update kerbside reticle position in world space
    this.updateReticlePosition(stepDt);

    // 2. Scan for best eligible grabbable entity in reach
    this.targetedEntity = this.findBestTarget(grabbables);

    // 3. Handle compactor button (R / Gamepad B)
    if (input.compactPressed && !this.isCompacting) {
      this.startCompactor();
    }

    // 4. Handle early release / YEET (Q / Gamepad X)
    if (input.yeetPressed && this.heldEntity !== null) {
      this.yeetHeldEntity();
    }

    // 5. Handle primary arm button (Space / E / Gamepad A)
    if (input.armActionPressed) {
      if (this.phase === 'idle') {
        if (this.hopperFill >= 99.5 && !this.isSuperHeavy(this.targetedEntity)) {
          this.callbacks.onHopperFull?.();
        } else {
          this.startExtend();
        }
      } else if (
        (this.phase === 'lifting' || this.phase === 'dumping') &&
        this.heldEntity !== null
      ) {
        // Gently accelerate current phase
        this.phaseSpeedBoost = Math.min(2.1, this.phaseSpeedBoost + 0.55);
      }
    }

    // 6. Step arm state machine & apply pose to meshes
    this.stepStateMachine(stepDt);
    this.applyPose(this.currentPose);

    // 7. Refresh world matrices so claw grabAnchor is exact for this frame
    this.truckRig.root.updateMatrixWorld(true);
    if (this.docOckGroup.visible) {
      this.updateDocOckTentacle(stepDt);
    }
    this.updateGrabVelocity(stepDt);

    // 8. Sync held entity to claw grabAnchor
    if (this.heldEntity !== null) {
      this.syncHeldEntityToClaw();
    }

    // 9. Update compactor paddle & hopper fill visual heap
    this.updateCompactor(stepDt);
    this.updateHopperFillVisual(stepDt);

    // 10. Animate reticle & target lock-on ring visuals
    this.updateReticleVisuals(stepDt);

    return {
      phase: this.phase,
      isMoving: this.phase !== 'idle',
      heldEntity: this.heldEntity,
      targetedEntity: this.targetedEntity,
      hopperFill: this.hopperFill,
      compactedFloor: this.compactedFloor,
      compactedDensity: this.compactedDensity,
      isFullyCompacted: this.hopperFill > 5 && this.hopperFill - this.compactedFloor < 2,
      isCompacting: this.isCompacting,
      reticleWorldPos: this.reticleWorldPos.clone(),
    };
  }

  public getHopperFill(): number {
    return this.hopperFill;
  }

  public dumpHopperAtTip(): { dumpedFill: number; nonBinCount: number } {
    const dumpedFill = this.hopperFill;
    const nonBinCount = this.nonBinItemsInHopper;
    this.hopperFill = 0;
    this.compactedFloor = 0;
    this.compactedDensity = 0;
    this.nonBinItemsInHopper = 0;
    if (this.isCompacting) {
      this.compactStartFill = 0;
      this.compactTargetFill = 0;
      this.isCompactorStrained = false;
    }
    this.hopperContents?.clearAllAtTip();
    return { dumpedFill, nonBinCount };
  }

  public forceRelease(): void {
    if (this.heldEntity !== null) {
      const entity = this.heldEntity;
      this.restoreEntityPhysics(entity);
      entity.isGrabbed = false;
      entity.body.velocity.set(0, 0, 0);
      entity.body.angularVelocity.set(0, 0, 0);
      entity.onGrabEnd?.(false);
      this.heldEntity = null;
      this.heldOriginalFilter = null;
    }

    this.pendingTarget = null;
    this.phase = 'idle';
    this.phaseTime = 0;
    this.phaseSpeedBoost = 1;
    this.hasDumpedThisCycle = false;
    this.dumpingAsBinShake = false;
    this.dumpingAsSuperHeavyFling = false;
    this.hasReleasedOnReturn = false;
    this.currentPose = clonePose(IDLE_POSE);
    this.applyPose(this.currentPose);
  }

  private isSuperHeavy(entity: GrabbableEntity | null): boolean {
    return entity !== null && (entity.kind === 'vehicle' || entity.kind === 'house_chunk');
  }

  private updateReticlePosition(dt: number): void {
    const blend = Math.min(1, dt * 8);
    this.currentReticleOffsetX = lerp(this.currentReticleOffsetX, this.targetReticleOffsetX, blend);
    this.reticleLocalOffset.set(this.currentReticleOffsetX, 0, BASE_RETICLE_LOCAL_OFFSET.z);

    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    this.tmpVecA.copy(this.reticleLocalOffset).applyQuaternion(this.tmpQuatA);
    this.reticleWorldPos.set(
      this.truckBody.position.x + this.tmpVecA.x,
      RETICLE_Y,
      this.truckBody.position.z + this.tmpVecA.z,
    );
    this.reticleGroup.position.copy(this.reticleWorldPos);
  }

  private findBestTarget(grabbables: GrabbableEntity[]): GrabbableEntity | null {
    let best: GrabbableEntity | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < grabbables.length; i++) {
      const entity = grabbables[i];
      if (entity.isInHopper || entity.isGrabbed) continue;

      // Strength gating by arm upgrade tier
      if (entity.kind === 'vehicle' && this.armTier < 2) continue;
      if (entity.kind === 'house_chunk' && this.armTier < 3) continue;

      const dx = entity.body.position.x - this.reticleWorldPos.x;
      const dz = entity.body.position.z - this.reticleWorldPos.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > this.reachScanRadius) continue;

      const maxVert = this.isSuperHeavy(entity)
        ? 6.0
        : MAX_VERTICAL_REACH + this.armTier * 0.45;
      const vertDist = Math.abs(entity.body.position.y - this.reticleWorldPos.y);
      if (vertDist >= maxVert) continue;

      // Slight preference for non-emptied wheelie bins when distances are close
      const binBias = entity.isBin && !entity.isEmptied ? -0.55 : 0;
      const score = horizDist + binBias;

      if (score < bestScore) {
        bestScore = score;
        best = entity;
      }
    }

    return best;
  }

  private startExtend(): void {
    this.phase = 'extending';
    this.phaseTime = 0;
    this.phaseDuration = 0.32;
    this.phaseSpeedBoost = 1;
    this.hasDumpedThisCycle = false;
    this.dumpingAsBinShake = false;
    this.dumpingAsSuperHeavyFling = false;
    this.hasReleasedOnReturn = false;
    this.startPose = clonePose(this.currentPose);

    if (this.targetedEntity !== null) {
      this.pendingTarget = this.targetedEntity;
      this.isWhiffExtend = false;
      this.computePoseForEntity(this.pendingTarget, 1.0, this.targetPose);
    } else {
      this.pendingTarget = null;
      this.isWhiffExtend = true;
      // Whiff-extend out to reticle center at waist height
      this.truckRig.root.updateMatrixWorld(true);
      this.tmpVecA.set(this.reticleWorldPos.x, 0.65, this.reticleWorldPos.z);
      this.truckRig.armMount.worldToLocal(this.tmpVecA);
      this.whiffLocalTarget.copy(this.tmpVecA);
      this.solveKerbIK(this.whiffLocalTarget, 1.0, this.targetPose);
    }
  }

  private stepStateMachine(dt: number): void {
    if (this.phase === 'idle') {
      lerpPose(this.currentPose, IDLE_POSE, Math.min(1, dt * 10), this.currentPose);
      return;
    }

    this.phaseTime += dt * this.phaseSpeedBoost * this.cycleSpeedMultiplier;
    const rawT = clamp(this.phaseTime / this.phaseDuration, 0, 1);

    switch (this.phase) {
      case 'extending': {
        // Track moving target while extending
        if (!this.isWhiffExtend && this.pendingTarget !== null) {
          if (this.pendingTarget.isInHopper || this.pendingTarget.isGrabbed) {
            this.pendingTarget = null;
            this.isWhiffExtend = true;
          } else {
            const dx = this.pendingTarget.body.position.x - this.reticleWorldPos.x;
            const dz = this.pendingTarget.body.position.z - this.reticleWorldPos.z;
            if (Math.hypot(dx, dz) <= this.reachScanRadius + 1.15) {
              this.computePoseForEntity(this.pendingTarget, 1.0, this.targetPose);
            }
          }
        }

        const ease = easeOutCubic(rawT);
        lerpPose(this.startPose, this.targetPose, ease, this.currentPose);
        // Open jaws rapidly during extension
        this.currentPose.clawOpen = lerp(this.startPose.clawOpen, 1.0, clamp(rawT * 1.6, 0, 1));

        if (rawT >= 1) {
          this.enterClamping();
        }
        break;
      }

      case 'clamping': {
        const ease = smoothstep(rawT);
        this.currentPose.clawOpen = lerp(1.0, 0.08, ease);

        if (rawT >= 1) {
          if (this.heldEntity !== null) {
            this.enterLifting();
          } else {
            this.enterReturning();
          }
        }
        break;
      }

      case 'lifting': {
        const ease = smoothstep(rawT);
        lerpPose(this.startPose, this.targetPose, ease, this.currentPose);
        // Add a generous vertical lift arc early so held objects clear the truck & hopper rim cleanly
        const arcLift = Math.sin(rawT * Math.PI) * 0.24;
        this.currentPose.boomAngle += arcLift;
        this.currentPose.clawOpen = 0.08;

        if (rawT >= 1) {
          this.enterDumping();
        }
        break;
      }

      case 'dumping': {
        if (this.heldEntity === null) {
          this.enterReturning();
          break;
        }

        if (this.dumpingAsBinShake) {
          // Bin inversion & shake cycle over open hopper
          const tipIn = smoothstep(clamp(rawT / 0.3, 0, 1));
          const tipOut = rawT > 0.8 ? smoothstep((rawT - 0.8) / 0.2) : 0;
          const shakeEnv = rawT > 0.26 && rawT < 0.82 ? Math.sin(((rawT - 0.26) / 0.56) * Math.PI) : 0;
          const shake = Math.sin(rawT * Math.PI * 10) * 0.12 * shakeEnv;

          this.currentPose.extX = this.targetPose.extX;
          this.currentPose.carriageZ = this.targetPose.carriageZ;
          this.currentPose.yaw = this.targetPose.yaw;
          this.currentPose.boomAngle = this.targetPose.boomAngle + shake * 0.45;
          this.currentPose.forearmAngle = this.targetPose.forearmAngle + shake;
          // ~145 deg upside-down roll (2.53 rad), returning slightly upright before carrying back
          this.currentPose.wristTilt = lerp(2.53 * tipIn, 0.0, tipOut);
          this.currentPose.clawOpen = 0.08;

          if (!this.hasDumpedThisCycle && rawT >= 0.36) {
            this.hasDumpedThisCycle = true;
            this.performBinDump(this.heldEntity);
          }

          if (rawT >= 1) {
            this.enterReturning();
          }
        } else if (this.dumpingAsSuperHeavyFling) {
          // Heroic overhead wind-up & dramatic outward/upward Doc-Ock fling!
          const windUpT = smoothstep(clamp(rawT / 0.4, 0, 1));
          const whipT = rawT > 0.4 ? easeOutCubic((rawT - 0.4) / 0.6) : 0;

          this.currentPose.extX = lerp(this.targetPose.extX, Math.min(this.maxExtX, 1.8), whipT);
          this.currentPose.carriageZ = this.targetPose.carriageZ;
          this.currentPose.yaw = lerp(0, 0.35, whipT);
          this.currentPose.boomAngle =
            this.targetPose.boomAngle + 0.24 * windUpT - 0.65 * whipT;
          this.currentPose.forearmAngle =
            this.targetPose.forearmAngle + 0.18 * windUpT - 0.45 * whipT;
          this.currentPose.wristTilt = lerp(-0.25 * windUpT, 0.7, whipT);
          this.currentPose.clawOpen =
            rawT > 0.44 ? lerp(0.08, 1.0, smoothstep((rawT - 0.44) / 0.22)) : 0.08;

          if (!this.hasDumpedThisCycle && rawT >= 0.46) {
            this.hasDumpedThisCycle = true;
            this.performSuperHeavyFling(this.heldEntity, false);
          }

          if (rawT >= 1) {
            this.enterReturning();
          }
        } else {
          // Non-bin or already-emptied bin: tilt over hopper, open jaws, drop straight in
          const tipT = smoothstep(clamp(rawT / 0.5, 0, 1));
          this.currentPose.extX = this.targetPose.extX;
          this.currentPose.carriageZ = this.targetPose.carriageZ;
          this.currentPose.yaw = this.targetPose.yaw;
          this.currentPose.boomAngle = this.targetPose.boomAngle;
          this.currentPose.forearmAngle = this.targetPose.forearmAngle;
          this.currentPose.wristTilt = lerp(0, 1.35, tipT);
          this.currentPose.clawOpen = rawT > 0.4 ? lerp(0.08, 1.0, smoothstep((rawT - 0.4) / 0.35)) : 0.08;

          if (!this.hasDumpedThisCycle && rawT >= 0.48) {
            this.hasDumpedThisCycle = true;
            this.performHopperDrop(this.heldEntity);
          }

          if (rawT >= 1) {
            this.enterReturning();
          }
        }
        break;
      }

      case 'returning': {
        if (this.heldEntity !== null || this.hasReleasedOnReturn) {
          // Two-stage return: 0..0.64 swing emptied bin down to kerb, release gently, 0.64..1.0 tuck arm home
          const split = 0.64;
          if (rawT < split) {
            const subT = smoothstep(rawT / split);
            lerpPose(this.startPose, this.setDownPose, subT, this.currentPose);
            const arcLift = Math.sin(subT * Math.PI) * 0.22;
            this.currentPose.boomAngle += arcLift;
            this.currentPose.clawOpen = 0.08;
          } else {
            if (!this.hasReleasedOnReturn && this.heldEntity !== null) {
              this.hasReleasedOnReturn = true;
              this.releaseEmptiedBinOnKerb(this.heldEntity);
            }
            const subT = smoothstep((rawT - split) / (1 - split));
            lerpPose(this.setDownPose, IDLE_POSE, subT, this.currentPose);
            // Open jaws briefly as we pull away, then tuck to idle gap
            const jawOpenPeak = Math.sin(clamp(subT * 1.4, 0, 1) * Math.PI);
            this.currentPose.clawOpen = lerp(IDLE_POSE.clawOpen, 0.9, jawOpenPeak * (1 - subT * 0.5));
          }
        } else {
          // Empty-handed smooth tuck back to idle
          const ease = smoothstep(rawT);
          lerpPose(this.startPose, IDLE_POSE, ease, this.currentPose);
        }

        if (rawT >= 1) {
          this.phase = 'idle';
          this.phaseTime = 0;
          this.phaseSpeedBoost = 1;
          this.hasReleasedOnReturn = false;
          this.currentPose = clonePose(IDLE_POSE);
        }
        break;
      }
    }
  }

  private enterClamping(): void {
    this.phase = 'clamping';
    this.phaseTime = 0;
    this.phaseDuration = 0.18;
    this.phaseSpeedBoost = 1;

    if (!this.isWhiffExtend && this.pendingTarget !== null) {
      const entity = this.pendingTarget;
      if (!entity.isInHopper && !entity.isGrabbed) {
        // Confirm entity is still within reasonable distance of the claw anchor
        this.truckRig.root.updateMatrixWorld(true);
        this.grabAnchor.getWorldPosition(this.tmpVecA);
        const grabY = entity.body.position.y + (entity.grabOffsetY ?? 0);
        const dist = Math.hypot(
          entity.body.position.x - this.tmpVecA.x,
          grabY - this.tmpVecA.y,
          entity.body.position.z - this.tmpVecA.z,
        );
        const grabTol = this.isSuperHeavy(entity)
          ? 3.6
          : 1.45 + this.armTier * 0.55;
        if (dist <= grabTol) {
          this.grabEntity(entity);
        }
      }
    }
    this.pendingTarget = null;
  }

  private grabEntity(entity: GrabbableEntity): void {
    this.heldEntity = entity;
    this.heldOriginalFilter = {
      group: entity.body.collisionFilterGroup,
      mask: entity.body.collisionFilterMask,
    };

    // Capture entity's relative horizontal yaw so it feels natural when clamped
    this.tmpQuatA.set(
      entity.body.quaternion.x,
      entity.body.quaternion.y,
      entity.body.quaternion.z,
      entity.body.quaternion.w,
    );
    this.tmpEuler.setFromQuaternion(this.tmpQuatA, 'YXZ');
    const entityYaw = this.tmpEuler.y;

    this.grabAnchor.getWorldQuaternion(this.tmpQuatB);
    this.tmpEuler.setFromQuaternion(this.tmpQuatB, 'YXZ');
    const clawYaw = this.tmpEuler.y;
    this.heldLocalYaw = entityYaw - clawYaw;

    // Physics handoff: disable collisions and sleep body while directly driven by claw
    entity.isGrabbed = true;
    entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
    entity.body.collisionFilterMask = 0;
    entity.body.velocity.set(0, 0, 0);
    entity.body.angularVelocity.set(0, 0, 0);
    entity.body.force.set(0, 0, 0);
    entity.body.torque.set(0, 0, 0);
    entity.body.sleep();

    entity.onGrabStart?.();
    this.callbacks.onGrab?.(entity);

    // Seed grab velocity tracker so first frame doesn't spike
    this.grabAnchor.getWorldPosition(this.prevGrabWorldPos);
    this.grabWorldVel.set(0, 0, 0);
    this.hasPrevGrabPos = true;
  }

  private enterLifting(): void {
    this.phase = 'lifting';
    this.phaseTime = 0;
    this.phaseDuration = this.isSuperHeavy(this.heldEntity) ? 0.74 : 0.68;
    this.phaseSpeedBoost = 1;
    this.startPose = clonePose(this.currentPose);
    if (this.isSuperHeavy(this.heldEntity)) {
      this.computeOverheadFlingPose(this.targetPose);
    } else {
      this.computeHopperDumpPose(this.targetPose);
    }
  }

  private enterDumping(): void {
    this.phase = 'dumping';
    this.phaseTime = 0;
    this.phaseSpeedBoost = 1;
    this.hasDumpedThisCycle = false;

    this.dumpingAsSuperHeavyFling = this.isSuperHeavy(this.heldEntity);
    this.dumpingAsBinShake =
      !this.dumpingAsSuperHeavyFling &&
      this.heldEntity !== null &&
      this.heldEntity.isBin &&
      !this.heldEntity.isEmptied;

    if (this.dumpingAsSuperHeavyFling) {
      this.phaseDuration = 0.58;
    } else {
      this.phaseDuration = this.dumpingAsBinShake ? 0.78 : 0.36;
    }
  }

  private enterReturning(): void {
    this.phase = 'returning';
    this.phaseTime = 0;
    this.phaseSpeedBoost = 1;
    this.hasReleasedOnReturn = false;
    this.startPose = clonePose(this.currentPose);

    if (this.heldEntity !== null) {
      this.phaseDuration = 0.96;
      // Set emptied bin down upright neatly on the +X kerbside
      this.tmpVecA.set(2.25, -0.62, 0.0);
      this.solveKerbIK(this.tmpVecA, 0.08, this.setDownPose);
      this.setDownPose.wristTilt = 0;
    } else {
      this.phaseDuration = 0.46;
    }
  }

  private performBinDump(entity: GrabbableEntity): void {
    const hopperWorldPos = this.getHopperWorldPos(new THREE.Vector3());
    const fillAdded =
      entity.onShakeOverHopper !== undefined
        ? entity.onShakeOverHopper(hopperWorldPos)
        : entity.hopperFillValue;

    const added = Math.max(0, fillAdded) / this.hopperCapacityMultiplier;
    const wasFull = this.hopperFill >= 100;
    this.hopperFill = clamp(this.hopperFill + added, 0, 100);
    this.compactedFloor = clamp(
      this.compactedFloor + added * COMPACTED_FLOOR_FRACTIONS[this.compactorTier],
      0,
      100,
    );
    entity.isEmptied = true;

    this.hopperContents?.addRubbishVisuals(9);
    this.callbacks.onBinEmptied?.(entity, added);
    this.callbacks.onTruckBounce?.(0.6);

    if (!wasFull && this.hopperFill >= 100) {
      this.callbacks.onHopperFull?.();
    }
  }

  private performHopperDrop(entity: GrabbableEntity): void {
    entity.isInHopper = true;
    entity.isGrabbed = false;

    entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
    entity.body.collisionFilterMask = 0;
    entity.body.velocity.set(0, 0, 0);
    entity.body.angularVelocity.set(0, 0, 0);
    entity.body.position.set(0, -60, 0);
    entity.body.sleep();

    if (this.hopperContents) {
      this.hopperContents.addEntity(
        entity,
        entity.kind === 'patient' ? 'injured' : 'healthy',
      );
    } else {
      entity.mesh.visible = false;
    }

    const added = Math.max(0, entity.hopperFillValue) / this.hopperCapacityMultiplier;
    const wasFull = this.hopperFill >= 100;
    this.hopperFill = clamp(this.hopperFill + added, 0, 100);
    this.compactedFloor = clamp(
      this.compactedFloor + added * COMPACTED_FLOOR_FRACTIONS[this.compactorTier],
      0,
      100,
    );
    this.nonBinItemsInHopper += 1;

    this.heldEntity = null;
    this.heldOriginalFilter = null;

    entity.onHoppered?.();
    this.callbacks.onEntityHoppered?.(entity);
    this.callbacks.onTruckBounce?.(0.9);

    if (!wasFull && this.hopperFill >= 100) {
      this.callbacks.onHopperFull?.();
    }
  }

  private releaseEmptiedBinOnKerb(entity: GrabbableEntity): void {
    this.restoreEntityPhysics(entity);
    entity.isGrabbed = false;

    // Ensure upright placement slightly above road/kerb surface
    const safeY = Math.max(entity.body.position.y, 0.56);
    entity.body.position.set(entity.body.position.x, safeY, entity.body.position.z);

    // Keep upright yaw aligned with current world yaw
    this.tmpQuatA.set(
      entity.body.quaternion.x,
      entity.body.quaternion.y,
      entity.body.quaternion.z,
      entity.body.quaternion.w,
    );
    this.tmpEuler.setFromQuaternion(this.tmpQuatA, 'YXZ');
    this.tmpQuatB.setFromEuler(new THREE.Euler(0, this.tmpEuler.y, 0, 'YXZ'));
    entity.body.quaternion.set(this.tmpQuatB.x, this.tmpQuatB.y, this.tmpQuatB.z, this.tmpQuatB.w);
    entity.mesh.position.set(entity.body.position.x, entity.body.position.y, entity.body.position.z);
    entity.mesh.quaternion.copy(this.tmpQuatB);

    // Gentle release velocity so bin stays standing cleanly
    entity.body.velocity.set(
      this.truckBody.velocity.x * 0.25,
      -0.35,
      this.truckBody.velocity.z * 0.25,
    );
    entity.body.angularVelocity.set(0, 0, 0);

    this.heldEntity = null;
    this.heldOriginalFilter = null;
    entity.onGrabEnd?.(false);
  }

  private performSuperHeavyFling(entity: GrabbableEntity, isManualYeet: boolean): void {
    this.restoreEntityPhysics(entity);
    entity.isGrabbed = false;

    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    const rightDir = this.tmpVecA.set(1, 0, 0).applyQuaternion(this.tmpQuatA).normalize();
    const forwardDir = this.tmpVecB.set(0, 0, -1).applyQuaternion(this.tmpQuatA).normalize();

    const impulseMag = isManualYeet
      ? 28.0 + Math.random() * 6.0
      : 22.0 + Math.random() * 5.0;

    const launchDir = new THREE.Vector3()
      .addScaledVector(rightDir, isManualYeet ? 0.68 : 0.72)
      .addScaledVector(forwardDir, isManualYeet ? 0.36 : 0.24)
      .add(new THREE.Vector3(0, isManualYeet ? 0.66 : 0.64, 0))
      .normalize();

    const vx = this.truckBody.velocity.x + launchDir.x * impulseMag;
    const vy = Math.max(10.5, this.truckBody.velocity.y + launchDir.y * impulseMag);
    const vz = this.truckBody.velocity.z + launchDir.z * impulseMag;

    entity.body.velocity.set(vx, vy, vz);
    entity.body.angularVelocity.set(
      (Math.random() - 0.5) * 14 + (Math.random() > 0.5 ? 4 : -4),
      (Math.random() - 0.5) * 12,
      (Math.random() - 0.5) * 14 + (Math.random() > 0.5 ? 4 : -4),
    );

    const launchSpeed = Math.hypot(vx, vy, vz);

    this.heldEntity = null;
    this.heldOriginalFilter = null;
    this.currentPose.clawOpen = 1.0;

    entity.onGrabEnd?.(true);
    this.callbacks.onYeet?.(entity, launchSpeed);
    this.callbacks.onTruckBounce?.(1.4);
  }

  private yeetHeldEntity(): void {
    const entity = this.heldEntity;
    if (entity === null) return;

    if (this.isSuperHeavy(entity)) {
      this.performSuperHeavyFling(entity, true);
      this.enterReturning();
      return;
    }

    this.restoreEntityPhysics(entity);
    entity.isGrabbed = false;

    // Outward kerbside (+X) & slightly forward (-Z) direction in world space
    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    const rightDir = this.tmpVecA.set(1, 0, 0).applyQuaternion(this.tmpQuatA).normalize();
    const forwardDir = this.tmpVecB.set(0, 0, -1).applyQuaternion(this.tmpQuatA).normalize();

    // Combine truck velocity + damped claw swing velocity + dramatic 14-18 m/s outward/upward impulse
    const swingClamped = this.tmpVecC.copy(this.grabWorldVel);
    if (swingClamped.length() > 10) {
      swingClamped.setLength(10);
    }

    const impulseMag = 15.0 + Math.random() * 3.0; // 15..18 m/s
    const launchDir = new THREE.Vector3()
      .addScaledVector(rightDir, 0.78)
      .addScaledVector(forwardDir, 0.16)
      .add(new THREE.Vector3(0, 0.62, 0))
      .normalize();

    const vx = this.truckBody.velocity.x + swingClamped.x * 0.55 + launchDir.x * impulseMag;
    const vy = Math.max(4.5, this.truckBody.velocity.y + swingClamped.y * 0.45 + launchDir.y * impulseMag);
    const vz = this.truckBody.velocity.z + swingClamped.z * 0.55 + launchDir.z * impulseMag;

    entity.body.velocity.set(vx, vy, vz);
    entity.body.angularVelocity.set(
      (Math.random() - 0.5) * 20 + (Math.random() > 0.5 ? 5 : -5),
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 20 + (Math.random() > 0.5 ? 5 : -5),
    );

    const launchSpeed = Math.hypot(vx, vy, vz);

    this.heldEntity = null;
    this.heldOriginalFilter = null;
    this.currentPose.clawOpen = 1.0;

    entity.onGrabEnd?.(true);
    this.callbacks.onYeet?.(entity, launchSpeed);
    this.callbacks.onTruckBounce?.(0.45);

    this.enterReturning();
  }

  private restoreEntityPhysics(entity: GrabbableEntity): void {
    if (this.heldOriginalFilter !== null) {
      entity.body.collisionFilterGroup = this.heldOriginalFilter.group;
      entity.body.collisionFilterMask = this.heldOriginalFilter.mask;
    } else {
      entity.body.collisionFilterGroup =
        entity.kind === 'local' ||
        entity.kind === 'police_officer' ||
        entity.kind === 'school_child' ||
        entity.kind === 'patient' ||
        entity.kind === 'swimmer' ||
        entity.kind === 'taxi_passenger' ||
        entity.kind === 'sunbather' ||
        entity.kind === 'cyclist'
          ? COLLISION_GROUPS.LOCAL
          : COLLISION_GROUPS.PROP;
      entity.body.collisionFilterMask =
        COLLISION_GROUPS.GROUND |
        COLLISION_GROUPS.TRUCK |
        COLLISION_GROUPS.PROP |
        COLLISION_GROUPS.LOCAL |
        COLLISION_GROUPS.STATIC;
    }
    entity.body.wakeUp();
  }

  private syncHeldEntityToClaw(): void {
    const entity = this.heldEntity;
    if (entity === null) return;

    this.grabAnchor.getWorldPosition(this.tmpVecA);
    this.grabAnchor.getWorldQuaternion(this.tmpQuatA);

    // Apply entity's local yaw inside the claw frame
    this.tmpQuatB.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.heldLocalYaw);
    this.tmpQuatA.multiply(this.tmpQuatB);

    // Offset body center from grabAnchor by entity.grabOffsetY along the entity's up axis
    const offsetY = entity.grabOffsetY ?? 0;
    if (offsetY !== 0) {
      this.tmpVecB.set(0, -offsetY, 0).applyQuaternion(this.tmpQuatA);
      this.tmpVecA.add(this.tmpVecB);
    }

    entity.body.position.set(this.tmpVecA.x, this.tmpVecA.y, this.tmpVecA.z);
    entity.body.quaternion.set(this.tmpQuatA.x, this.tmpQuatA.y, this.tmpQuatA.z, this.tmpQuatA.w);
    entity.body.velocity.set(0, 0, 0);
    entity.body.angularVelocity.set(0, 0, 0);

    entity.mesh.position.copy(this.tmpVecA);
    entity.mesh.quaternion.copy(this.tmpQuatA);
  }

  private updateGrabVelocity(dt: number): void {
    this.grabAnchor.getWorldPosition(this.tmpVecA);
    if (this.hasPrevGrabPos) {
      const invDt = 1 / Math.max(dt, 0.001);
      const instVx = (this.tmpVecA.x - this.prevGrabWorldPos.x) * invDt;
      const instVy = (this.tmpVecA.y - this.prevGrabWorldPos.y) * invDt;
      const instVz = (this.tmpVecA.z - this.prevGrabWorldPos.z) * invDt;
      // Exponential smoothing to avoid sudden spikes
      const alpha = 0.45;
      this.grabWorldVel.set(
        lerp(this.grabWorldVel.x, instVx, alpha),
        lerp(this.grabWorldVel.y, instVy, alpha),
        lerp(this.grabWorldVel.z, instVz, alpha),
      );
    } else {
      this.hasPrevGrabPos = true;
    }
    this.prevGrabWorldPos.copy(this.tmpVecA);
  }

  private computePoseForEntity(entity: GrabbableEntity, clawOpen: number, out: ArmPose): void {
    this.truckRig.root.updateMatrixWorld(true);
    this.tmpVecA.set(
      entity.body.position.x,
      entity.body.position.y + (entity.grabOffsetY ?? 0),
      entity.body.position.z,
    );
    this.truckRig.armMount.worldToLocal(this.tmpVecA);
    this.solveKerbIK(this.tmpVecA, clawOpen, out);
  }

  /**
   * Solves elbow-UP 2-bone IK + rail Z-slide + telescopic X-slide + yaw turret
   * for any target point in truckRig.armMount local space on the +X kerbside.
   */
  private solveKerbIK(localTarget: THREE.Vector3, clawOpen: number, out: ArmPose): void {
    const carriageZ = clamp(localTarget.z * 0.55, MIN_CARRIAGE_Z, MAX_CARRIAGE_Z);
    const remZ = localTarget.z - carriageZ;
    const tx = Math.max(0.45, localTarget.x - 0.08); // Account for turret pedestal +0.08 X offset

    const yaw = clamp(Math.atan2(-remZ, tx), -MAX_TURRET_YAW, MAX_TURRET_YAW);
    const totalRadial = Math.hypot(tx, remZ);

    // Extend horizontal outrigger slide for farther kerb reaches
    const extX = clamp(totalRadial - 2.15, 0.04, this.maxExtX);
    const wristR = Math.max(0.28, totalRadial - extX - GRAB_ANCHOR_X);
    const wristH = clamp(localTarget.y, -1.35, 3.2);

    const minReach = Math.abs(BOOM_LENGTH - FOREARM_LENGTH) + 0.12;
    const maxReach = BOOM_LENGTH + FOREARM_LENGTH - 0.05;
    const d = clamp(Math.hypot(wristR, wristH), minReach, maxReach);

    const alpha = Math.atan2(wristH, wristR);
    const cosBeta = clamp(
      (BOOM_LENGTH * BOOM_LENGTH + d * d - FOREARM_LENGTH * FOREARM_LENGTH) /
        (2 * BOOM_LENGTH * d),
      -1,
      1,
    );
    const beta = Math.acos(cosBeta);

    const cosGamma = clamp(
      (BOOM_LENGTH * BOOM_LENGTH + FOREARM_LENGTH * FOREARM_LENGTH - d * d) /
        (2 * BOOM_LENGTH * FOREARM_LENGTH),
      -1,
      1,
    );
    const gamma = Math.acos(cosGamma);

    // Elbow-UP configuration: boom lifts above line-of-sight, forearm angles down to target
    out.extX = extX;
    out.carriageZ = carriageZ;
    out.yaw = yaw;
    out.boomAngle = alpha + beta;
    out.forearmAngle = -(Math.PI - gamma);
    out.wristTilt = 0;
    out.clawOpen = clawOpen;
  }

  /**
   * Computes exact arm pose above truckRig.hopperDropLocal with the elbow cleanly
   * outside and above the right hopper wall (boomAngle ~65..85 deg, forearmAngle > 0).
   */
  private computeHopperDumpPose(out: ArmPose): void {
    const dropInMount = this.tmpVecB
      .copy(this.truckRig.hopperDropLocal)
      .sub(this.truckRig.armMount.position);

    const carriageZ = clamp(dropInMount.z, MIN_CARRIAGE_Z, MAX_CARRIAGE_Z);
    // Offset wrist slightly +X so tipping +145 deg swings the bin mouth dead-center over hopper
    const wristR = dropInMount.x - 0.08 + 0.18;
    const wristH = Math.max(1.85, dropInMount.y + 0.52);

    const minReach = Math.abs(BOOM_LENGTH - FOREARM_LENGTH) + 0.12;
    const maxReach = BOOM_LENGTH + FOREARM_LENGTH - 0.05;
    const d = clamp(Math.hypot(wristR, wristH), minReach, maxReach);

    const alpha = Math.atan2(wristH, wristR);
    const cosBeta = clamp(
      (BOOM_LENGTH * BOOM_LENGTH + d * d - FOREARM_LENGTH * FOREARM_LENGTH) /
        (2 * BOOM_LENGTH * d),
      -1,
      1,
    );
    const beta = Math.acos(cosBeta);

    const cosGamma = clamp(
      (BOOM_LENGTH * BOOM_LENGTH + FOREARM_LENGTH * FOREARM_LENGTH - d * d) /
        (2 * BOOM_LENGTH * FOREARM_LENGTH),
      -1,
      1,
    );
    const gamma = Math.acos(cosGamma);

    // Elbow-OUT/UP over the hopper rim: boom stands high on +X side, forearm reaches across into hopper
    out.extX = 0.04;
    out.carriageZ = carriageZ;
    out.yaw = 0;
    out.boomAngle = alpha - beta;
    out.forearmAngle = Math.PI - gamma;
    out.wristTilt = 0;
    out.clawOpen = 0.08;
  }

  /**
   * Computes heroic high-overhead pose for super-heavy vehicles & house chunks
   * before slamming/flinging them across the suburb!
   */
  private computeOverheadFlingPose(out: ArmPose): void {
    out.extX = 0.35;
    out.carriageZ = -0.15;
    out.yaw = 0.08;
    out.boomAngle = 1.38;
    out.forearmAngle = 0.22;
    out.wristTilt = -0.15;
    out.clawOpen = 0.08;
  }

  private applyPose(pose: ArmPose): void {
    this.carriageGroup.position.z = pose.carriageZ;
    this.slideGroup.position.x = pose.extX;
    // Dynamically extend outrigger bar length when upgraded arm reaches past base MAX_EXT_X
    const beamScaleX = Math.max(1.0, (pose.extX + 0.55) / 1.55);
    this.outriggerBeamMesh.scale.x = beamScaleX;
    this.outriggerBeamMesh.position.x = -0.62 * beamScaleX;
    this.turretGroup.rotation.y = pose.yaw;
    this.boomPivot.rotation.z = pose.boomAngle;
    this.forearmPivot.rotation.z = pose.forearmAngle;

    // Keep wrist level relative to truck unless tilted for dumping or idle tuck
    this.wristPivot.rotation.z = -(pose.boomAngle + pose.forearmAngle) + pose.wristTilt;

    // Open/close curved pincer claws symmetrically
    const jawAngle = 0.62 * pose.clawOpen;
    this.clawLeft.rotation.y = jawAngle;
    this.clawRight.rotation.y = -jawAngle;

    this.updateHydraulicCylinders(pose.boomAngle, pose.forearmAngle);
  }

  private evalCubicBezier(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
    t: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    const uuu = uu * u;
    const ttt = tt * t;

    out.set(
      uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
      uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
      uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z,
    );
    return out;
  }

  private updateDocOckTentacle(dt: number): void {
    const targetIdle = this.phase === 'idle' ? 1 : 0;
    const blendRate = dt > 0 ? Math.min(1, dt * 8) : 1;
    this.docOckIdleBlend = lerp(this.docOckIdleBlend, targetIdle, blendRate);

    // Shoulder mount origin in baseGroup local space
    const p0 = this.tmpVecA.set(0.14, 0.08, 0.15);

    // Active wrist tip position & orientation in baseGroup local space
    this.wristPivot.getWorldPosition(this.tmpVecB);
    this.baseGroup.worldToLocal(this.tmpVecB);

    // Coiled, snaking idle hover tip beside/above the truck
    const t = this.elapsed;
    const idleTip = this.tmpVecC.set(
      1.12 + Math.sin(t * 1.9) * 0.22,
      1.68 + Math.cos(t * 2.3) * 0.24,
      0.24 + Math.sin(t * 1.35) * 0.34,
    );

    const p3 = this.tmpVecD.lerpVectors(this.tmpVecB, idleTip, this.docOckIdleBlend);

    // Cubic bezier control points creating a menacing high-arched S-curve tentacle spine
    const span = p0.distanceTo(p3);
    const archLift = Math.max(0.85, Math.min(2.6, span * 0.48));
    const swayZ = Math.sin(t * 2.4) * (0.18 + 0.22 * this.docOckIdleBlend);
    const swayY = Math.cos(t * 2.9) * (0.12 + 0.16 * this.docOckIdleBlend);

    const p1 = this.tmpVecE.set(
      lerp(p0.x, p3.x, 0.28) + 0.18,
      Math.max(p0.y, p3.y) + archLift + swayY,
      lerp(p0.z, p3.z, 0.25) - 0.35 + swayZ,
    );

    const p2 = this.tmpVecF.set(
      lerp(p0.x, p3.x, 0.72) + 0.24,
      lerp(p0.y, p3.y, 0.65) + archLift * 0.65 - swayY * 0.8,
      lerp(p0.z, p3.z, 0.75) + 0.32 - swayZ,
    );

    // Place and orient all 6 articulated spine segments seamlessly along the bezier arc
    const segStart = this.tmpSegStart;
    const segEnd = this.tmpSegEnd;
    const segMid = this.tmpVecG;
    const segDir = this.tmpSegDir;
    const zAxis = this.tmpZAxis;

    for (let i = 0; i < DOC_OCK_SEGMENTS; i++) {
      const u0 = i / DOC_OCK_SEGMENTS;
      const u1 = (i + 1) / DOC_OCK_SEGMENTS;
      this.evalCubicBezier(p0, p1, p2, p3, u0, segStart);
      this.evalCubicBezier(p0, p1, p2, p3, u1, segEnd);

      segMid.addVectors(segStart, segEnd).multiplyScalar(0.5);
      segDir.subVectors(segEnd, segStart);
      const segLen = Math.max(0.12, segDir.length());
      segDir.multiplyScalar(1 / segLen);

      const seg = this.docOckSegments[i];
      seg.position.copy(segMid);
      this.tmpQuatA.setFromUnitVectors(zAxis, segDir);
      seg.quaternion.copy(this.tmpQuatA);
      // Scale along local Z so segments bridge the entire curve smoothly at any reach!
      seg.scale.set(1, 1, segLen / 0.86);
    }

    // Position 4-prong mechanical Doc-Ock head at the tentacle tip
    this.docOckHead.position.copy(p3);

    // Match exact wristPivot orientation when active; menacingly scan outward when idling
    this.baseGroup.getWorldQuaternion(this.tmpQuatA).invert();
    this.wristPivot.getWorldQuaternion(this.tmpQuatB);
    this.tmpQuatA.multiply(this.tmpQuatB);

    const idleHeadEuler = this.tmpEuler.set(
      Math.sin(t * 1.6) * 0.18,
      Math.cos(t * 1.4) * 0.28,
      -0.42 + Math.sin(t * 2.1) * 0.14,
      'YXZ',
    );
    this.tmpQuatB.setFromEuler(idleHeadEuler);
    this.docOckHead.quaternion.copy(this.tmpQuatA).slerp(this.tmpQuatB, this.docOckIdleBlend);

    // Animate 4 radial mechanical prongs (opening/closing with clawOpen + idle predatory flex)
    const idleFlex = 0.22 + 0.16 * Math.sin(t * 3.1);
    const effectiveOpen = lerp(this.currentPose.clawOpen, idleFlex, this.docOckIdleBlend);
    const prongAngle = lerp(-0.18, 0.62, effectiveOpen);
    for (let p = 0; p < this.docOckProngs.length; p++) {
      this.docOckProngs[p].rotation.z = prongAngle;
    }

    // Pulse crimson central eye core & red-orange power rings
    const eyePulse = 0.5 + 0.5 * Math.sin(t * 6.0);
    const alertBoost = this.heldEntity !== null || this.targetedEntity !== null ? 0.75 : 0;
    this.docOckEyeMat.emissiveIntensity = 1.7 + eyePulse * 0.9 + alertBoost;

    for (let r = 0; r < this.docOckRingMats.length; r++) {
      const wave = 0.5 + 0.5 * Math.sin(t * 5.2 - r * 0.75);
      this.docOckRingMats[r].emissiveIntensity = 1.15 + wave * 0.85 + alertBoost * 0.4;
    }
  }

  private updateHydraulicCylinders(boomAngle: number, forearmAngle: number): void {
    // Cylinder 1: turret pedestal -> underside of lower boom
    const ax1 = 0.12;
    const ay1 = -0.32;
    const bx1 = 0.78 * Math.cos(boomAngle) + 0.1 * Math.sin(boomAngle);
    const by1 = 0.78 * Math.sin(boomAngle) - 0.1 * Math.cos(boomAngle);
    const dx1 = bx1 - ax1;
    const dy1 = by1 - ay1;
    const dist1 = Math.max(0.25, Math.hypot(dx1, dy1));
    const ang1 = Math.atan2(dy1, dx1);

    this.boomCylBarrel.position.set(ax1, ay1, 0);
    this.boomCylBarrel.rotation.z = ang1;
    this.boomCylBarrel.scale.x = clamp((dist1 - 0.05) / 0.56, 0.45, 1.0);

    this.boomCylRod.position.set(bx1, by1, 0);
    this.boomCylRod.rotation.z = ang1 + Math.PI;
    this.boomCylRod.scale.x = clamp((dist1 - 0.06) / 0.58, 0.4, 1.0);

    // Cylinder 2: outer side of lower boom -> upper forearm linkage tab
    const ax2 = 0.7;
    const ay2 = 0.15;
    const bx2 = BOOM_LENGTH + 0.24 * Math.cos(forearmAngle) - 0.14 * Math.sin(forearmAngle);
    const by2 = 0.24 * Math.sin(forearmAngle) + 0.14 * Math.cos(forearmAngle);
    const dx2 = bx2 - ax2;
    const dy2 = by2 - ay2;
    const dist2 = Math.max(0.35, Math.hypot(dx2, dy2));
    const ang2 = Math.atan2(dy2, dx2);

    this.forearmCylBarrel.position.set(ax2, ay2, 0.12);
    this.forearmCylBarrel.rotation.z = ang2;
    this.forearmCylBarrel.scale.x = clamp((dist2 - 0.06) / 0.78, 0.5, 1.0);

    this.forearmCylRod.position.set(bx2, by2, 0.12);
    this.forearmCylRod.rotation.z = ang2 + Math.PI;
    this.forearmCylRod.scale.x = clamp((dist2 - 0.06) / 0.8, 0.45, 1.0);
  }

  private startCompactor(): void {
    const compressible = Math.max(0, this.hopperFill - this.compactedFloor);
    const manifest = this.hopperContents?.getManifest();
    const hasPeopleInHopper =
      manifest !== undefined &&
      manifest.kids +
        manifest.patients +
        manifest.swimmers +
        manifest.taxiPassengers +
        manifest.locals +
        manifest.cops >
        0;

    if (compressible < 1.5 && this.nonBinItemsInHopper === 0 && !hasPeopleInHopper) {
      // Already compacted down to solid dense waste — brief strained shudder only!
      this.isCompacting = true;
      this.isCompactorStrained = true;
      this.compactTime = 0;
      this.hasFiredCompactCrunch = true;
      this.compactStartFill = this.hopperFill;
      this.compactTargetFill = this.hopperFill;
      this.compactReducedAmount = 0;
      this.callbacks.onTruckBounce?.(0.35);
      this.callbacks.onCompactorMaxed?.();
      return;
    }

    this.isCompacting = true;
    this.isCompactorStrained = false;
    this.compactTime = 0;
    this.hasFiredCompactCrunch = false;
    this.compactStartFill = this.hopperFill;
    this.compactReducedAmount = Math.min(
      compressible,
      COMPACTOR_SQUISH_BY_TIER[this.compactorTier],
    );
    this.compactTargetFill = Math.max(
      this.compactedFloor,
      this.hopperFill - this.compactReducedAmount,
    );
  }

  private updateCompactor(dt: number): void {
    if (!this.isCompacting) return;

    if (this.isCompactorStrained) {
      const strainDuration = 0.42;
      this.compactTime += dt;
      const t = clamp(this.compactTime / strainDuration, 0, 1);
      const envelope = Math.sin(t * Math.PI);
      const shudder = Math.sin(t * Math.PI * 10) * 0.055 * (1 - t);

      this.truckRig.compactorPaddle.position.set(
        this.compactorRestPos.x,
        this.compactorRestPos.y - 0.04 * envelope,
        this.compactorRestPos.z + 0.24 * envelope + shudder,
      );
      this.truckRig.compactorPaddle.rotation.set(
        this.compactorRestRot.x - 0.06 * envelope + shudder * 0.4,
        this.compactorRestRot.y,
        this.compactorRestRot.z,
      );

      if (t >= 1) {
        this.isCompacting = false;
        this.isCompactorStrained = false;
        this.truckRig.compactorPaddle.position.copy(this.compactorRestPos);
        this.truckRig.compactorPaddle.rotation.copy(this.compactorRestRot);
      }
      return;
    }

    const duration = 0.9;
    this.compactTime += dt;
    const t = clamp(this.compactTime / duration, 0, 1);

    // Sweep paddle back toward rear (+Z) during 0..0.46, then snap/retract smoothly 0.46..1.0
    const sweepProgress =
      t < 0.46
        ? easeOutCubic(t / 0.46)
        : 1 - smoothstep((t - 0.46) / 0.54);

    this.truckRig.compactorPaddle.position.set(
      this.compactorRestPos.x,
      this.compactorRestPos.y - 0.12 * sweepProgress,
      this.compactorRestPos.z + 1.15 * sweepProgress,
    );
    this.truckRig.compactorPaddle.rotation.set(
      this.compactorRestRot.x - 0.2 * sweepProgress,
      this.compactorRestRot.y,
      this.compactorRestRot.z,
    );

    // Smoothly reduce hopperFill during the compression stroke (never below compactedFloor)
    if (t <= 0.52) {
      const squishT = smoothstep(t / 0.52);
      this.hopperFill = Math.max(
        this.compactedFloor,
        lerp(this.compactStartFill, this.compactTargetFill, squishT),
      );
    }

    // Fire crunch event & particles at peak compression
    if (!this.hasFiredCompactCrunch && t >= 0.44) {
      this.hasFiredCompactCrunch = true;
      const compactOutcome = this.hopperContents?.onCompactorTriggered(
        this.compactedFloor,
        this.hopperFill > 5,
      );
      const hadNonBinItem =
        this.nonBinItemsInHopper > 0 ||
        (compactOutcome !== undefined && compactOutcome.totalPeople > 0);
      this.nonBinItemsInHopper = 0;

      const hopperWorldPos = this.getHopperWorldPos(new THREE.Vector3());
      this.callbacks.onCompact?.(this.compactReducedAmount, hadNonBinItem);
      this.callbacks.onTruckBounce?.(1.1);
      this.callbacks.onSpawnCompactorParticles?.(hopperWorldPos, 10);

      // Accumulate compacted waste density on real compaction steps of meaningfully filled hoppers
      if (this.compactReducedAmount > 4 || this.compactStartFill >= 35) {
        const densityGain = Math.min(
          28,
          this.compactReducedAmount * 0.65 + this.hopperFill * 0.14,
        );
        this.compactedDensity += densityGain;

        if (this.compactorTier >= 3 && this.compactedDensity >= 100) {
          this.compactedDensity = 0;
          this.callbacks.onBlackHoleFormed?.();
        }
      }
    }

    if (t >= 1) {
      this.isCompacting = false;
      this.hopperFill = Math.max(this.compactedFloor, this.compactTargetFill);
      this.truckRig.compactorPaddle.position.copy(this.compactorRestPos);
      this.truckRig.compactorPaddle.rotation.copy(this.compactorRestRot);
    }
  }

  private updateHopperFillVisual(dt: number): void {
    const blend = dt > 0 ? Math.min(1, dt * 8) : 1;
    this.visualHopperFill = lerp(this.visualHopperFill, this.hopperFill, blend);

    const mesh = this.truckRig.hopperFillMesh;
    if (this.visualHopperFill <= 0.4) {
      mesh.visible = false;
      mesh.scale.set(
        this.hopperFillBaseScale.x,
        0.001,
        this.hopperFillBaseScale.z,
      );
      return;
    }

    mesh.visible = true;
    const fillNorm = clamp(this.visualHopperFill / 100, 0.02, 1);

    // Cartoon squash-and-stretch pulse while compactor crushes the rubbish
    let squashY = 1;
    let squashXZ = 1;
    if (this.isCompacting) {
      if (this.isCompactorStrained) {
        const t = clamp(this.compactTime / 0.42, 0, 1);
        const jitter = Math.sin(t * Math.PI * 10) * (1 - t) * 0.04;
        squashY = 1 - 0.06 * Math.sin(t * Math.PI) + jitter;
        squashXZ = 1 + 0.03 * Math.sin(t * Math.PI) - jitter * 0.5;
      } else {
        const t = clamp(this.compactTime / 0.9, 0, 1);
        const crunchPulse = Math.sin(t * Math.PI);
        const bounce = Math.sin(t * Math.PI * 3) * (1 - t) * 0.1;
        squashY = Math.max(0.45, 1 - 0.34 * crunchPulse + bounce);
        squashXZ = 1 + 0.11 * crunchPulse - bounce * 0.35;
      }
    }

    mesh.scale.set(
      this.hopperFillBaseScale.x * squashXZ,
      Math.max(0.01, this.hopperFillBaseScale.y * fillNorm * squashY),
      this.hopperFillBaseScale.z * squashXZ,
    );
  }

  private updateReticleVisuals(dt: number): void {
    this.reticleGroup.visible = this.isVisible;
    if (!this.isVisible) {
      this.lockRingGroup.visible = false;
      return;
    }

    const scaleBlend = Math.min(1, dt * 8);
    this.currentReticleScale = lerp(this.currentReticleScale, this.targetReticleScale, scaleBlend);

    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2);
    const isFull = this.hopperFill >= 99.5 && !this.isSuperHeavy(this.targetedEntity);
    const hasTarget = this.targetedEntity !== null;

    if (isFull) {
      this.tmpColor.copy(COLOR_ORANGE).lerp(COLOR_RED, pulse);
      this.reticleOuterMat.opacity = 0.72 + 0.22 * pulse;
      this.reticleInnerMat.opacity = 0.16 + 0.08 * pulse;
    } else if (hasTarget) {
      this.tmpColor.copy(COLOR_LIME).lerp(COLOR_GOLD, pulse);
      this.reticleOuterMat.opacity = 0.8 + 0.18 * pulse;
      this.reticleInnerMat.opacity = 0.18 + 0.08 * pulse;
    } else {
      this.tmpColor.copy(COLOR_CYAN);
      this.reticleOuterMat.opacity = 0.55 + 0.15 * pulse;
      this.reticleInnerMat.opacity = 0.1 + 0.04 * pulse;
    }

    this.reticleOuterMat.color.copy(this.tmpColor);
    this.reticleInnerMat.color.copy(this.tmpColor);

    // Smooth upgraded reach ring scale + subtle breathing pulse
    const scalePulse = hasTarget ? 1 + 0.03 * Math.sin(this.elapsed * 7) : 1 + 0.015 * Math.sin(this.elapsed * 3);
    const finalScale = this.currentReticleScale * scalePulse;
    this.reticleGroup.scale.set(finalScale, 1, finalScale);
    this.reticleTicksGroup.rotation.y = this.elapsed * (hasTarget ? 1.15 : 0.45);

    // Snap target lock-on ring beneath nearest grabbable entity inside reach
    if (this.targetedEntity !== null && this.heldEntity === null) {
      this.lockRingGroup.visible = true;
      this.lockRingGroup.position.set(
        this.targetedEntity.body.position.x,
        RETICLE_Y + 0.02,
        this.targetedEntity.body.position.z,
      );
      const lockBase = this.isSuperHeavy(this.targetedEntity) ? 2.2 : 1.0;
      const lockPulse = lockBase * (1 + 0.1 * Math.sin(this.elapsed * 9));
      this.lockRingGroup.scale.set(lockPulse, 1, lockPulse);
      this.lockRingGroup.rotation.y = -this.elapsed * 2.2;
      this.lockRingMat.color.copy(isFull ? COLOR_RED : this.tmpColor);
    } else {
      this.lockRingGroup.visible = false;
    }
  }

  private getHopperWorldPos(out: THREE.Vector3): THREE.Vector3 {
    this.truckRig.root.updateMatrixWorld(true);
    out.copy(this.truckRig.hopperDropLocal);
    this.truckRig.bodyGroup.localToWorld(out);
    return out;
  }
}
