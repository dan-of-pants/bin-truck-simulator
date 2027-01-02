import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type ArmBeamMode,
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
  onSkiLiftGrabbed?: (chairEntity: GrabbableEntity) => void;
  onBinEmptied?: (entity: GrabbableEntity, fillAdded: number) => void;
  onEntityHoppered?: (entity: GrabbableEntity) => void;
  onYeet?: (entity: GrabbableEntity, launchSpeed: number) => void;
  onCompact?: (reducedFill: number, hadNonBinItem: boolean) => void;
  onCompactorMaxed?: () => void;
  onCompactorBlockedByChipper?: () => void;
  onBlackHoleFormed?: () => void;
  onHopperFull?: () => void;
  onTruckBounce?: (strength: number) => void;
  onSpawnCompactorParticles?: (worldPos: THREE.Vector3, count: number) => void;
  onQuadJump?: () => void;
  onSolarLanceHit?: (worldPos: THREE.Vector3, entity: GrabbableEntity | null) => void;
  onSolarLanceScorch?: (worldPos: THREE.Vector3) => void;
  onSolarLanceScorchEnd?: () => void;
}

interface RearDocOckArm {
  side: -1 | 1;
  baseGroup: THREE.Group;
  limbGroup: THREE.Group;
  segments: THREE.Group[];
  ringMats: THREE.MeshStandardMaterial[];
  head: THREE.Group;
  prongs: THREE.Group[];
  eyeMat: THREE.MeshStandardMaterial;
  tipPos: THREE.Vector3;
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

const BASE_RETICLE_LOCAL_OFFSET = new THREE.Vector3(-3.2, 0, -0.35);
const RETICLE_VISUAL_RADIUS = 2.5;
const BASE_REACH_SCAN_RADIUS = 2.6;
const MAX_VERTICAL_REACH = 3.0;
const RETICLE_Y = 0.06;

const HOPPER_CAPACITY_MULTIPLIERS = [1.0, 1.35, 1.75, 2.25] as const;
const COMPACTED_FLOOR_FRACTIONS = [0.48, 0.34, 0.22, 0.14] as const;
const COMPACTOR_SQUISH_BY_TIER = [32, 42, 52, 64] as const;
// Tier 3/4/5 all share identical grab reach — Dual/Quad arms expand flank coverage, not reach length!
const ARM_REACH_RADII = [2.6, 3.6, 4.7, 6.4, 6.4, 6.4] as const;
const RETICLE_X_OFFSETS = [3.2, 3.6, 4.1, 4.8, 4.8, 4.8] as const;
const ARM_CYCLE_SPEED_MULTS = [1.0, 1.18, 1.35, 1.55, 1.72, 1.92] as const;
const ARM_MAX_EXT_X_BY_TIER = [1.45, 2.45, 3.65, 6.6, 6.6, 6.6] as const;
const DOC_OCK_SEGMENTS = 6;
const TRUCK_BODY_CENTER_Y = 0.95;

const BOOM_LENGTH = 1.85;
const FOREARM_LENGTH = 1.75;
const GRAB_ANCHOR_X = 0.38;
const MIN_CARRIAGE_Z = -1.45;
const MAX_CARRIAGE_Z = 0.85;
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
const LED_IDLE_CYAN = new THREE.Color(0x38d9c0);
const LED_IDLE_AMBER = new THREE.Color(0xf59e0b);
const LED_TRACTOR_COLOR = new THREE.Color(0x00ffbb);
const LED_LASER_COLOR = new THREE.Color(0xff3b00);
const LOCAL_X_AXIS = new THREE.Vector3(1, 0, 0);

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
  private physicsWorld?: CANNON.World;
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

  // Doc-Ock Tier 3 Metallic Articulated Tentacle Arm (Left -X Kerbside)
  private readonly docOckGroup: THREE.Group;
  private readonly docOckSegments: THREE.Group[] = [];
  private readonly docOckRingMats: THREE.MeshStandardMaterial[] = [];
  private readonly docOckLedMats: THREE.MeshStandardMaterial[] = [];
  private readonly docOckHead: THREE.Group;
  private readonly docOckEmitterAnchor: THREE.Object3D;
  private readonly docOckProngs: THREE.Group[] = [];
  private readonly docOckEyeMat: THREE.MeshStandardMaterial;
  private docOckIdleBlend = 1;

  // Dual Doc-Ock Tier 4 Secondary Right-Side (+X) Tentacle Arm & Independent State Machine
  private readonly leftBaseGroup: THREE.Group;
  private readonly leftLimbGroup: THREE.Group;
  private readonly leftDocOckSegments: THREE.Group[] = [];
  private readonly leftDocOckRingMats: THREE.MeshStandardMaterial[] = [];
  private readonly leftClawPivot: THREE.Group;
  private readonly leftClawLeft: THREE.Group;
  private readonly leftClawRight: THREE.Group;
  private readonly leftGrabAnchor: THREE.Object3D;
  private readonly leftEyeMat: THREE.MeshStandardMaterial;
  private leftDocOckIdleBlend = 1;

  // Quad Doc-Ock Tier 5 Rear Left (-X, +Z) & Rear Right (+X, +Z) Servo-Tendrils
  private readonly rearLeftArm: RearDocOckArm;
  private readonly rearRightArm: RearDocOckArm;

  // Multi-Arm Toggle ([B] / L3) & Quad Spider Mobility state
  private multiArmDeployed = true;
  private multiArmDeployBlend = 1.0;
  private quadJumpCooldown = 0;
  private quadJumpAnimTimer = 0;
  private quadSprintActive = false;
  private quadSprintPhase = 0;
  private quadClimbing = false;
  private quadClimbPhase = 0;
  private quadClimbWallNormalX = 0;
  private quadClimbWallNormalZ = 1;
  private quadClimbWallTopY = 0;
  private quadCrestTimer = 0;

  // Primary Servo-Tendril Beam Upgrades (Graviton Tractor & Solar-Lance Melter)
  private tractorUnlocked = false;
  private laserUnlocked = false;
  private beamMode: ArmBeamMode = 'none';
  private beamAiming = false;
  private beamFiring = false;
  private wasSolarLanceFiring = false;
  private readonly beamTargetPos = new THREE.Vector3();
  private readonly beamEmitterWorldPos = new THREE.Vector3();
  private solarLanceHitCooldown = 0;
  private solarLanceScorchCooldown = 0;

  // 3D Beam Targeting Reticle + Active Beam Meshes (in scene)
  private readonly beamReticleGroup: THREE.Group;
  private readonly beamReticleSpinGroup: THREE.Group;
  private readonly beamReticleHalo: THREE.Mesh;
  private readonly beamReticleRingMat: THREE.MeshBasicMaterial;
  private readonly beamReticleCrossMat: THREE.MeshBasicMaterial;

  private readonly tractorBeamGroup: THREE.Group;
  private readonly tractorOuterMat: THREE.MeshBasicMaterial;
  private readonly tractorInnerMat: THREE.MeshBasicMaterial;
  private readonly tractorRings: THREE.Mesh[] = [];

  private readonly laserBeamGroup: THREE.Group;
  private readonly laserCoreMesh: THREE.Mesh;
  private readonly laserOuterMesh: THREE.Mesh;
  private readonly laserImpactGroup: THREE.Group;
  private readonly laserImpactCore: THREE.Mesh;
  private readonly laserImpactHalo: THREE.Mesh;

  // Right-side (+X) secondary kerb ground reach reticle (visible only when armTier >= 4)
  private readonly leftReticleGroup: THREE.Group;
  private readonly leftReticleOuterMat: THREE.MeshBasicMaterial;
  private readonly leftReticleInnerMat: THREE.MeshBasicMaterial;
  private readonly leftReticleAccentMat: THREE.MeshBasicMaterial;
  private readonly leftLockRingGroup: THREE.Group;
  private readonly leftLockRingMat: THREE.MeshBasicMaterial;
  private readonly leftReticleWorldPos = new THREE.Vector3();

  // Secondary (right-side) arm independent grab cycle state
  private leftPhase: ArmPhase = 'idle';
  private leftPhaseTime = 0;
  private leftPhaseDuration = 0.01;
  private leftPhaseSpeedBoost = 1;
  private readonly leftTipPos = new THREE.Vector3(1.12, 1.68, 0.24);
  private readonly leftStartTipPos = new THREE.Vector3(1.12, 1.68, 0.24);
  private readonly leftTargetTipPos = new THREE.Vector3(1.12, 1.68, 0.24);
  private readonly leftSetDownTipPos = new THREE.Vector3(2.25, -0.62, 0.0);
  private leftClawOpen = 0.16;
  private leftStartClawOpen = 0.16;
  private leftWristTilt = 0;
  private leftStartWristTilt = 0;
  private leftTipYaw = 0;
  private leftStartTipYaw = 0;
  private leftTargetTipYaw = 0;
  private leftTargetedEntity: GrabbableEntity | null = null;
  private leftPendingTarget: GrabbableEntity | null = null;
  private leftHeldEntity: GrabbableEntity | null = null;
  private leftOriginalFilter: SavedCollisionFilter | null = null;
  private leftHeldLocalYaw = 0;
  private leftHasDumpedThisCycle = false;
  private leftDumpingAsBinShake = false;
  private leftDumpingAsSuperHeavyFling = false;
  private leftHasReleasedOnReturn = false;
  private leftIsWhiffExtend = false;
  private readonly leftPrevGrabWorldPos = new THREE.Vector3();
  private readonly leftGrabWorldVel = new THREE.Vector3();
  private leftHasPrevGrabPos = false;

  // Kerbside ground reach reticle (added to scene)
  private readonly reticleGroup: THREE.Group;
  private readonly reticleFullGroup: THREE.Group;
  private readonly reticleDualArcGroup: THREE.Group;
  private readonly reticleOuterMat: THREE.MeshBasicMaterial;
  private readonly reticleInnerMat: THREE.MeshBasicMaterial;
  private readonly reticleAccentMat: THREE.MeshBasicMaterial;
  private readonly reticleTicksGroup: THREE.Group;
  private readonly lockRingGroup: THREE.Group;
  private readonly lockRingMat: THREE.MeshBasicMaterial;

  // Upgrade levels & derived parameters
  private armTier = 0;
  private compactorTier = 0;
  private hopperCapacityTier = 0;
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
  private showRangeCircles = true;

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
  private skiLiftRideAnchor: THREE.Vector3 | null = null;

  // Hopper & compactor state
  private hopperFill = 0;
  private compactedFloor = 0;
  private compactedDensity = 0;
  private visualHopperFill = 0;
  private hasCompactedSinceEmpty = false;
  private nonBinItemsInHopper = 0;
  private woodChipperActive = false;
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
  private readonly tmpBeamOrigin = new THREE.Vector3();
  private readonly tmpBeamDir = new THREE.Vector3();
  private readonly tmpWallPos = new THREE.Vector3();
  private readonly tmpWallLocal = new THREE.Vector3();
  private readonly tmpWallQuat = new THREE.Quaternion();
  private readonly tmpWallQuatInv = new THREE.Quaternion();
  private readonly tmpWallShapeOffset = new THREE.Vector3();
  private readonly tmpWallShapeQuat = new THREE.Quaternion();
  private readonly tmpWallNormal = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: CANNON.World | undefined,
    truckBody: CANNON.Body,
    truckRig: TruckVisualRig,
    callbacks: ArmCallbacks = {},
    hopperContents?: HopperContentsManager,
  ) {
    this.scene = scene;
    this.physicsWorld = world;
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
    // Mounted on LEFT (-X) kerbside: rotate 180 deg around Y so local +X points outward (-X truck)
    // and local -X points inward toward the hopper center (x = 0)
    this.baseGroup.rotation.y = Math.PI;
    this.truckRig.armMount.add(this.baseGroup);

    // Side-mount heavy rail bolted to the -X left kerbside of the truck
    // (local -0.22 Z in rotated baseGroup maps to +0.22 Z in armMount along the hopper flank)
    const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, 2.35), darkSteelMat);
    railBar.position.set(-0.04, 0, -0.22);
    railBar.castShadow = true;
    railBar.receiveShadow = true;
    this.baseGroup.add(railBar);

    const railLipTop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 2.38), charcoalMat);
    railLipTop.position.set(-0.01, 0.19, -0.22);
    this.baseGroup.add(railLipTop);

    const railLipBot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 2.38), charcoalMat);
    railLipBot.position.set(-0.01, -0.19, -0.22);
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
      ledMats: docOckLedMats,
      head: docOckHead,
      emitterAnchor: docOckEmitterAnchor,
      prongs: docOckProngs,
      eyeMat: docOckEyeMat,
    } = this.buildDocOckTentacle();
    this.docOckGroup = docOckGroup;
    this.docOckSegments = docOckSegments;
    this.docOckRingMats = docOckRingMats;
    this.docOckLedMats = docOckLedMats;
    this.docOckHead = docOckHead;
    this.docOckEmitterAnchor = docOckEmitterAnchor;
    this.docOckProngs = docOckProngs;
    this.docOckEyeMat = docOckEyeMat;
    this.docOckGroup.visible = false;
    this.baseGroup.add(this.docOckGroup);

    // Build Tier 4 Secondary Right-Side (+X) Doc-Ock Tentacle Arm (hidden until armTier >= 4)
    this.leftBaseGroup = new THREE.Group();
    this.leftBaseGroup.name = 'rightDocOckArmBase';
    this.leftBaseGroup.position.set(
      -this.truckRig.armMount.position.x,
      this.truckRig.armMount.position.y,
      this.truckRig.armMount.position.z,
    );
    this.leftBaseGroup.rotation.y = 0;
    this.leftBaseGroup.visible = false;
    this.truckRig.bodyGroup.add(this.leftBaseGroup);

    const leftBuilt = this.buildLeftDocOckTentacle();
    this.leftLimbGroup = leftBuilt.limbGroup;
    this.leftDocOckSegments = leftBuilt.segments;
    this.leftDocOckRingMats = leftBuilt.ringMats;
    this.leftClawPivot = leftBuilt.clawPivot;
    this.leftClawLeft = leftBuilt.clawLeft;
    this.leftClawRight = leftBuilt.clawRight;
    this.leftGrabAnchor = leftBuilt.grabAnchor;
    this.leftEyeMat = leftBuilt.eyeMat;
    this.leftBaseGroup.add(leftBuilt.group);

    // Build Tier 5 Rear Left (-X, +Z) & Rear Right (+X, +Z) Doc-Ock Servo-Tendrils (hidden until armTier >= 5)
    this.rearLeftArm = this.buildRearDocOckArm(-1, new THREE.Vector3(-1.15, 1.35, 1.65));
    this.rearRightArm = this.buildRearDocOckArm(1, new THREE.Vector3(1.15, 1.35, 1.65));
    this.truckRig.bodyGroup.add(this.rearLeftArm.baseGroup);
    this.truckRig.bodyGroup.add(this.rearRightArm.baseGroup);

    // Build 3D Beam Targeting Reticle + Active Graviton Tractor & Solar-Lance Melter Beam Visuals
    const beamVisuals = this.buildBeamVisuals();
    this.beamReticleGroup = beamVisuals.beamReticleGroup;
    this.beamReticleSpinGroup = beamVisuals.beamReticleSpinGroup;
    this.beamReticleHalo = beamVisuals.beamReticleHalo;
    this.beamReticleRingMat = beamVisuals.beamReticleRingMat;
    this.beamReticleCrossMat = beamVisuals.beamReticleCrossMat;
    this.tractorBeamGroup = beamVisuals.tractorBeamGroup;
    this.tractorOuterMat = beamVisuals.tractorOuterMat;
    this.tractorInnerMat = beamVisuals.tractorInnerMat;
    this.tractorRings = beamVisuals.tractorRings;
    this.laserBeamGroup = beamVisuals.laserBeamGroup;
    this.laserCoreMesh = beamVisuals.laserCoreMesh;
    this.laserOuterMesh = beamVisuals.laserOuterMesh;
    this.laserImpactGroup = beamVisuals.laserImpactGroup;
    this.laserImpactCore = beamVisuals.laserImpactCore;
    this.laserImpactHalo = beamVisuals.laserImpactHalo;
    this.scene.add(this.beamReticleGroup);
    this.scene.add(this.tractorBeamGroup);
    this.scene.add(this.laserBeamGroup);
    this.scene.add(this.laserImpactGroup);

    // Build kerbside ground reach reticle (single-arm full ring OR dual-arm sleek outward 195° arc bracket!)
    const DUAL_ARC_SPAN = THREE.MathUtils.degToRad(195);
    const LEFT_ARC_START = Math.PI - DUAL_ARC_SPAN * 0.5; // Centered at -X (outward left of truck)
    const RIGHT_ARC_START = -DUAL_ARC_SPAN * 0.5; // Centered at +X (outward right of truck)

    const buildOutwardArcBracket = (
      arcStart: number,
      outerMat: THREE.MeshBasicMaterial,
      accentMat: THREE.MeshBasicMaterial,
      innerMat: THREE.MeshBasicMaterial,
    ): THREE.Group => {
      const grp = new THREE.Group();

      // Sleek crisp outer curved arc edge
      const outerArc = new THREE.Mesh(
        new THREE.RingGeometry(
          RETICLE_VISUAL_RADIUS - 0.095,
          RETICLE_VISUAL_RADIUS,
          36,
          1,
          arcStart,
          DUAL_ARC_SPAN,
        ),
        outerMat,
      );
      outerArc.rotation.x = -Math.PI / 2;
      grp.add(outerArc);

      // Subtle glowing secondary inner edge rail
      const accentArc = new THREE.Mesh(
        new THREE.RingGeometry(
          RETICLE_VISUAL_RADIUS - 0.21,
          RETICLE_VISUAL_RADIUS - 0.175,
          32,
          1,
          arcStart + 0.08,
          DUAL_ARC_SPAN - 0.16,
        ),
        accentMat,
      );
      accentArc.rotation.x = -Math.PI / 2;
      accentArc.position.y = 0.002;
      grp.add(accentArc);

      // Whisper-faint arc sector fill (practically invisible ~0.025 opacity, zero center overlap!)
      const faintFill = new THREE.Mesh(
        new THREE.RingGeometry(
          RETICLE_VISUAL_RADIUS * 0.42,
          RETICLE_VISUAL_RADIUS - 0.1,
          32,
          1,
          arcStart,
          DUAL_ARC_SPAN,
        ),
        innerMat,
      );
      faintFill.rotation.x = -Math.PI / 2;
      grp.add(faintFill);

      // Crisp radial bracket end-caps at both tips of the 195° arc
      const endCapGeo = new THREE.PlaneGeometry(0.32, 0.065);
      for (const endPhi of [arcStart, arcStart + DUAL_ARC_SPAN]) {
        const cap = new THREE.Mesh(endCapGeo, outerMat);
        cap.rotation.x = -Math.PI / 2;
        cap.rotation.z = endPhi;
        const rMid = RETICLE_VISUAL_RADIUS - 0.12;
        cap.position.set(Math.cos(endPhi) * rMid, 0.005, -Math.sin(endPhi) * rMid);
        grp.add(cap);
      }

      // Clean outer radar ticks spaced along the outward arc only (never crossing center!)
      const arcTickGeo = new THREE.PlaneGeometry(0.18, 0.05);
      const tickCount = 5;
      for (let i = 0; i < tickCount; i++) {
        const frac = (i + 0.5) / tickCount;
        const phi = arcStart + frac * DUAL_ARC_SPAN;
        const tick = new THREE.Mesh(arcTickGeo, accentMat);
        tick.rotation.x = -Math.PI / 2;
        tick.rotation.z = phi;
        const rTick = RETICLE_VISUAL_RADIUS + 0.13;
        tick.position.set(Math.cos(phi) * rTick, 0.004, -Math.sin(phi) * rTick);
        grp.add(tick);
      }

      return grp;
    };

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
    this.reticleAccentMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.4,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.reticleInnerMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Single-arm (armTier < 4) full 360° ring + subtle 0.04 fill disc
    this.reticleFullGroup = new THREE.Group();
    this.reticleGroup.add(this.reticleFullGroup);

    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(RETICLE_VISUAL_RADIUS - 0.12, RETICLE_VISUAL_RADIUS, 40),
      this.reticleOuterMat,
    );
    outerRing.rotation.x = -Math.PI / 2;
    this.reticleFullGroup.add(outerRing);

    const innerDisc = new THREE.Mesh(
      new THREE.CircleGeometry(RETICLE_VISUAL_RADIUS - 0.12, 36),
      this.reticleInnerMat,
    );
    innerDisc.rotation.x = -Math.PI / 2;
    this.reticleFullGroup.add(innerDisc);

    // Rotating dashed ticks around outer perimeter (single-arm mode)
    this.reticleTicksGroup = new THREE.Group();
    this.reticleFullGroup.add(this.reticleTicksGroup);
    const tickGeo = new THREE.PlaneGeometry(0.28, 0.075);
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

    // Dual-arm (armTier >= 4) sleek outward-facing left (-X) 195° curved arc bracket
    this.reticleDualArcGroup = buildOutwardArcBracket(
      LEFT_ARC_START,
      this.reticleOuterMat,
      this.reticleAccentMat,
      this.reticleInnerMat,
    );
    this.reticleDualArcGroup.visible = false;
    this.reticleGroup.add(this.reticleDualArcGroup);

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

    // Build Right-Side (+X) Sleek Outward 195° Arc Bracket & Lock-On Ring (visible when armTier >= 4)
    this.leftReticleGroup = new THREE.Group();
    this.leftReticleGroup.name = 'leftKerbsideReachReticle';
    this.leftReticleGroup.visible = false;
    this.scene.add(this.leftReticleGroup);

    this.leftReticleOuterMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.leftReticleAccentMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.4,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.leftReticleInnerMat = new THREE.MeshBasicMaterial({
      color: COLOR_CYAN.clone(),
      transparent: true,
      opacity: 0.025,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const rightDualArcBracket = buildOutwardArcBracket(
      RIGHT_ARC_START,
      this.leftReticleOuterMat,
      this.leftReticleAccentMat,
      this.leftReticleInnerMat,
    );
    this.leftReticleGroup.add(rightDualArcBracket);

    this.leftLockRingGroup = new THREE.Group();
    this.leftLockRingGroup.visible = false;
    this.scene.add(this.leftLockRingGroup);

    this.leftLockRingMat = new THREE.MeshBasicMaterial({
      color: COLOR_GOLD.clone(),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const leftLockRing = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.62, 24), this.leftLockRingMat);
    leftLockRing.rotation.x = -Math.PI / 2;
    this.leftLockRingGroup.add(leftLockRing);

    const leftLockInner = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.31, 16),
      this.leftLockRingMat,
    );
    leftLockInner.rotation.x = -Math.PI / 2;
    leftLockInner.position.y = 0.005;
    this.leftLockRingGroup.add(leftLockInner);

    // Initialize arm in idle pose, LED mode color & hopper fill visuals
    this.applyPose(this.currentPose);
    this.applyBeamLedColors();
    this.updateHopperFillVisual(0);
  }

  private buildDocOckTentacle(): {
    group: THREE.Group;
    segments: THREE.Group[];
    ringMats: THREE.MeshStandardMaterial[];
    ledMats: THREE.MeshStandardMaterial[];
    head: THREE.Group;
    emitterAnchor: THREE.Object3D;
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

    // Heavy metallic tentacle shoulder socket bolted onto the -X left kerbside mount
    const socketBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 0.24, 10),
      gunmetalMat,
    );
    socketBase.rotation.z = -Math.PI / 2;
    socketBase.position.set(0.02, 0.08, -0.15);
    socketBase.castShadow = true;
    group.add(socketBase);

    const socketGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 1.5,
      roughness: 0.25,
      metalness: 0.2,
    });
    const socketRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.27, 0.036, 8, 16),
      socketGlowMat,
    );
    socketRing.rotation.y = Math.PI / 2;
    socketRing.position.set(0.13, 0.08, -0.15);
    group.add(socketRing);

    // 6-segment articulated chrome/gunmetal spine with glowing power rings + Beam-mode LED accent strips
    const segments: THREE.Group[] = [];
    const ringMats: THREE.MeshStandardMaterial[] = [socketGlowMat];
    const ledMats: THREE.MeshStandardMaterial[] = [];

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

      // Emissive LED accent strips running along both flanks & spine crest (changes color with beamMode!)
      const ledStripMat = new THREE.MeshStandardMaterial({
        color: LED_IDLE_CYAN.clone(),
        emissive: LED_IDLE_CYAN.clone(),
        emissiveIntensity: 1.5,
        roughness: 0.2,
        metalness: 0.1,
      });
      ledMats.push(ledStripMat);

      const topLedStrip = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.34, r * 0.16, 0.68),
        ledStripMat,
      );
      topLedStrip.position.set(0, r * 1.14, 0);
      seg.add(topLedStrip);

      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.34, r * 0.62, 0.72),
          chromeMat,
        );
        rib.position.set(side * r * 0.92, 0, 0);
        seg.add(rib);

        const sideLed = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.12, r * 0.24, 0.66),
          ledStripMat,
        );
        sideLed.position.set(side * r * 1.12, 0, 0);
        seg.add(sideLed);
      }

      // Glowing power ring seated at the front joint of each segment
      const ringMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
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

    // 4-prong mechanical Doc-Ock pincer head with glowing central emitter eye & mode LED collar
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

    // Beam emitter LED halo ring around front of claw head
    const emitterRingMat = new THREE.MeshStandardMaterial({
      color: LED_IDLE_CYAN.clone(),
      emissive: LED_IDLE_CYAN.clone(),
      emissiveIntensity: 2.0,
      roughness: 0.18,
      metalness: 0.15,
    });
    ledMats.push(emitterRingMat);
    const emitterRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.21, 0.032, 8, 18),
      emitterRingMat,
    );
    emitterRing.rotation.y = Math.PI / 2;
    emitterRing.position.set(0.22, 0, 0);
    head.add(emitterRing);

    const eyeSocket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 0.08, 10),
      darkJointMat,
    );
    eyeSocket.rotation.z = -Math.PI / 2;
    eyeSocket.position.set(0.24, 0, 0);
    head.add(eyeSocket);

    const eyeMat = new THREE.MeshStandardMaterial({
      color: LED_IDLE_CYAN.clone(),
      emissive: LED_IDLE_CYAN.clone(),
      emissiveIntensity: 2.2,
      roughness: 0.15,
      metalness: 0.1,
    });
    const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), eyeMat);
    eyeCore.position.set(0.27, 0, 0);
    head.add(eyeCore);

    const emitterAnchor = new THREE.Object3D();
    emitterAnchor.position.set(0.35, 0, 0);
    head.add(emitterAnchor);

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

    return { group, segments, ringMats, ledMats, head, emitterAnchor, prongs, eyeMat };
  }

  private buildRearDocOckArm(side: -1 | 1, mountLocalPos: THREE.Vector3): RearDocOckArm {
    const baseGroup = new THREE.Group();
    baseGroup.name = side < 0 ? 'rearLeftDocOckArmBase' : 'rearRightDocOckArmBase';
    baseGroup.position.copy(mountLocalPos);
    // Rear-left (-X) rotated PI around Y so local +X points outward left (-X truck) & +Z points forward (-Z truck)
    // Rear-right (+X) rotation 0 so local +X points outward right (+X truck) & -Z points forward (-Z truck)
    baseGroup.rotation.y = side < 0 ? Math.PI : 0;
    baseGroup.visible = false;

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.18,
      metalness: 0.9,
      flatShading: true,
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x222936,
      roughness: 0.34,
      metalness: 0.82,
      flatShading: true,
    });
    const darkJointMat = new THREE.MeshStandardMaterial({
      color: 0x13171f,
      roughness: 0.46,
      metalness: 0.68,
      flatShading: true,
    });

    const socketBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.32, 0.22, 10),
      gunmetalMat,
    );
    socketBase.rotation.z = -Math.PI / 2;
    socketBase.position.set(0.02, 0.04, 0);
    socketBase.castShadow = true;
    baseGroup.add(socketBase);

    const accentHex = side < 0 ? 0xf59e0b : 0x38bdf8;
    const accentEmissive = side < 0 ? 0xd97706 : 0x06b6d4;
    const socketGlowMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentEmissive,
      emissiveIntensity: 1.55,
      roughness: 0.22,
      metalness: 0.2,
    });
    const socketRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.25, 0.032, 8, 16),
      socketGlowMat,
    );
    socketRing.rotation.y = Math.PI / 2;
    socketRing.position.set(0.12, 0.04, 0);
    baseGroup.add(socketRing);

    const socketIrisCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, 0.04, 12),
      darkJointMat,
    );
    socketIrisCap.rotation.z = -Math.PI / 2;
    socketIrisCap.position.set(0.115, 0.04, 0);
    baseGroup.add(socketIrisCap);

    // Moving rear tendril limb group (telescopes cleanly into the circular mounting plate when retracted!)
    const limbGroup = new THREE.Group();
    limbGroup.name = side < 0 ? 'rearLeftDocOckLimb' : 'rearRightDocOckLimb';
    baseGroup.add(limbGroup);

    const segments: THREE.Group[] = [];
    const ringMats: THREE.MeshStandardMaterial[] = [socketGlowMat];

    for (let i = 0; i < DOC_OCK_SEGMENTS; i++) {
      const seg = new THREE.Group();
      const taper = 1 - (i / DOC_OCK_SEGMENTS) * 0.28;
      const r = 0.145 * taper;

      const vertebra = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.92, r * 1.06, 0.82, 8),
        gunmetalMat,
      );
      vertebra.rotation.x = Math.PI / 2;
      vertebra.castShadow = true;
      seg.add(vertebra);

      const topPlate = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.22, r * 0.45, 0.64),
        chromeMat,
      );
      topPlate.position.set(0, r * 0.84, 0);
      topPlate.castShadow = true;
      seg.add(topPlate);

      const botPlate = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.08, r * 0.35, 0.6),
        chromeMat,
      );
      botPlate.position.set(0, -r * 0.82, 0);
      seg.add(botPlate);

      const ringMat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? accentHex : 0x22d3ee,
        emissive: i % 2 === 0 ? accentEmissive : 0x0891b2,
        emissiveIntensity: 1.6,
        roughness: 0.2,
        metalness: 0.2,
      });
      ringMats.push(ringMat);
      const powerRing = new THREE.Mesh(
        new THREE.TorusGeometry(r * 1.02, 0.025 * taper, 8, 16),
        ringMat,
      );
      powerRing.position.set(0, 0, 0.44);
      seg.add(powerRing);

      limbGroup.add(seg);
      segments.push(seg);
    }

    const head = new THREE.Group();
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.13, 0.22, 10),
      gunmetalMat,
    );
    collar.rotation.z = -Math.PI / 2;
    collar.position.set(-0.02, 0, 0);
    collar.castShadow = true;
    head.add(collar);

    const headHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.18, 0.2, 8),
      chromeMat,
    );
    headHousing.rotation.z = -Math.PI / 2;
    headHousing.position.set(0.12, 0, 0);
    headHousing.castShadow = true;
    head.add(headHousing);

    const eyeMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentEmissive,
      emissiveIntensity: 2.2,
      roughness: 0.15,
      metalness: 0.1,
    });
    const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), eyeMat);
    eyeCore.position.set(0.24, 0, 0);
    head.add(eyeCore);

    const prongs: THREE.Group[] = [];
    for (let p = 0; p < 4; p++) {
      const radialAngle = (p / 4) * Math.PI * 2 + Math.PI / 4;
      const mount = new THREE.Group();
      mount.rotation.x = radialAngle;
      head.add(mount);

      const prongPivot = new THREE.Group();
      prongPivot.position.set(0.14, 0.16, 0);
      mount.add(prongPivot);

      const knuckle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8),
        darkJointMat,
      );
      knuckle.rotation.x = Math.PI / 2;
      prongPivot.add(knuckle);

      const prox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.068, 0.072), chromeMat);
      prox.position.set(0.13, 0.065, 0);
      prox.rotation.z = 0.42;
      prox.castShadow = true;
      prongPivot.add(prox);

      const dist = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.064), gunmetalMat);
      dist.position.set(0.37, 0.05, 0);
      dist.rotation.z = -0.48;
      dist.castShadow = true;
      prongPivot.add(dist);

      prongs.push(prongPivot);
    }

    limbGroup.add(head);

    return {
      side,
      baseGroup,
      limbGroup,
      segments,
      ringMats,
      head,
      prongs,
      eyeMat,
      tipPos: new THREE.Vector3(1.18, 1.52, side < 0 ? -0.25 : 0.25),
    };
  }

  private buildBeamVisuals(): {
    beamReticleGroup: THREE.Group;
    beamReticleSpinGroup: THREE.Group;
    beamReticleHalo: THREE.Mesh;
    beamReticleRingMat: THREE.MeshBasicMaterial;
    beamReticleCrossMat: THREE.MeshBasicMaterial;
    tractorBeamGroup: THREE.Group;
    tractorOuterMat: THREE.MeshBasicMaterial;
    tractorInnerMat: THREE.MeshBasicMaterial;
    tractorRings: THREE.Mesh[];
    laserBeamGroup: THREE.Group;
    laserCoreMesh: THREE.Mesh;
    laserOuterMesh: THREE.Mesh;
    laserImpactGroup: THREE.Group;
    laserImpactCore: THREE.Mesh;
    laserImpactHalo: THREE.Mesh;
  } {
    // 1. 3D Beam Targeting Reticle
    const beamReticleGroup = new THREE.Group();
    beamReticleGroup.name = 'armBeamTargetReticle';
    beamReticleGroup.visible = false;

    const beamReticleRingMat = new THREE.MeshBasicMaterial({
      color: LED_TRACTOR_COLOR.clone(),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beamReticleCrossMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const beamReticleSpinGroup = new THREE.Group();
    beamReticleGroup.add(beamReticleSpinGroup);

    const outerRetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.16, 32),
      beamReticleRingMat,
    );
    outerRetRing.rotation.x = -Math.PI / 2;
    beamReticleSpinGroup.add(outerRetRing);

    const innerRetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.44, 20),
      beamReticleCrossMat,
    );
    innerRetRing.rotation.x = -Math.PI / 2;
    innerRetRing.position.y = 0.01;
    beamReticleSpinGroup.add(innerRetRing);

    const tickGeo = new THREE.PlaneGeometry(0.52, 0.09);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const tick = new THREE.Mesh(tickGeo, beamReticleCrossMat);
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = -a;
      tick.position.set(Math.cos(a) * 1.18, 0.015, Math.sin(a) * 1.18);
      beamReticleSpinGroup.add(tick);
    }

    const beamReticleHalo = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 12, 10),
      beamReticleRingMat,
    );
    beamReticleHalo.position.y = 0.25;
    beamReticleGroup.add(beamReticleHalo);

    // 2. Graviton Tractor Beam luminous cone (extends from z=0 to z=1 along local +Z)
    const tractorBeamGroup = new THREE.Group();
    tractorBeamGroup.name = 'gravitonTractorBeam';
    tractorBeamGroup.visible = false;

    const tractorOuterMat = new THREE.MeshBasicMaterial({
      color: 0x00ffbb,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const tractorInnerMat = new THREE.MeshBasicMaterial({
      color: 0xa7ffeb,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const outerConeGeo = new THREE.CylinderGeometry(2.15, 0.16, 1.0, 18, 1, true);
    outerConeGeo.rotateX(Math.PI / 2);
    outerConeGeo.translate(0, 0, 0.5);
    const outerCone = new THREE.Mesh(outerConeGeo, tractorOuterMat);
    tractorBeamGroup.add(outerCone);

    const innerConeGeo = new THREE.CylinderGeometry(0.82, 0.07, 1.0, 12, 1, true);
    innerConeGeo.rotateX(Math.PI / 2);
    innerConeGeo.translate(0, 0, 0.5);
    const innerCone = new THREE.Mesh(innerConeGeo, tractorInnerMat);
    tractorBeamGroup.add(innerCone);

    const tractorRings: THREE.Mesh[] = [];
    const tRingGeo = new THREE.TorusGeometry(1.0, 0.045, 6, 20);
    for (let i = 0; i < 3; i++) {
      const rMesh = new THREE.Mesh(tRingGeo, tractorInnerMat);
      tractorBeamGroup.add(rMesh);
      tractorRings.push(rMesh);
    }

    // 3. Solar-Lance Melter Beam (blazing orange-gold core + fiery outer beam + impact orb)
    const laserBeamGroup = new THREE.Group();
    laserBeamGroup.name = 'solarLanceMelterBeam';
    laserBeamGroup.visible = false;

    const laserCoreGeo = new THREE.CylinderGeometry(0.11, 0.09, 1.0, 10, 1, true);
    laserCoreGeo.rotateX(Math.PI / 2);
    laserCoreGeo.translate(0, 0, 0.5);
    const laserCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff5c0,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const laserCoreMesh = new THREE.Mesh(laserCoreGeo, laserCoreMat);
    laserBeamGroup.add(laserCoreMesh);

    const laserOuterGeo = new THREE.CylinderGeometry(0.32, 0.22, 1.0, 14, 1, true);
    laserOuterGeo.rotateX(Math.PI / 2);
    laserOuterGeo.translate(0, 0, 0.5);
    const laserOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff3b00,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const laserOuterMesh = new THREE.Mesh(laserOuterGeo, laserOuterMat);
    laserBeamGroup.add(laserOuterMesh);

    const laserImpactGroup = new THREE.Group();
    laserImpactGroup.name = 'solarLanceImpactOrb';
    laserImpactGroup.visible = false;

    const laserImpactCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 12, 10),
      new THREE.MeshBasicMaterial({
        color: 0xfff8cc,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    laserImpactGroup.add(laserImpactCore);

    const laserImpactHalo = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 14, 12),
      new THREE.MeshBasicMaterial({
        color: 0xff4500,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    laserImpactGroup.add(laserImpactHalo);

    return {
      beamReticleGroup,
      beamReticleSpinGroup,
      beamReticleHalo,
      beamReticleRingMat,
      beamReticleCrossMat,
      tractorBeamGroup,
      tractorOuterMat,
      tractorInnerMat,
      tractorRings,
      laserBeamGroup,
      laserCoreMesh,
      laserOuterMesh,
      laserImpactGroup,
      laserImpactCore,
      laserImpactHalo,
    };
  }

  private buildLeftDocOckTentacle(): {
    group: THREE.Group;
    limbGroup: THREE.Group;
    segments: THREE.Group[];
    ringMats: THREE.MeshStandardMaterial[];
    clawPivot: THREE.Group;
    clawLeft: THREE.Group;
    clawRight: THREE.Group;
    grabAnchor: THREE.Object3D;
    eyeMat: THREE.MeshStandardMaterial;
  } {
    const group = new THREE.Group();
    group.name = 'leftDocOckTentacleArm';

    const titaniumMat = new THREE.MeshStandardMaterial({
      color: 0x202733,
      roughness: 0.32,
      metalness: 0.84,
      flatShading: true,
    });
    const silverPlateMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.2,
      metalness: 0.9,
      flatShading: true,
    });
    const darkJointMat = new THREE.MeshStandardMaterial({
      color: 0x11151c,
      roughness: 0.45,
      metalness: 0.68,
      flatShading: true,
    });

    // Heavy right-side (+X) metallic shoulder socket bolted to the driver side of the truck
    const socketBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 0.24, 10),
      titaniumMat,
    );
    socketBase.rotation.z = -Math.PI / 2;
    socketBase.position.set(0.02, 0.08, 0.15);
    socketBase.castShadow = true;
    group.add(socketBase);

    const socketGlowMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.65,
      roughness: 0.2,
      metalness: 0.2,
    });
    const socketRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.27, 0.036, 8, 16),
      socketGlowMat,
    );
    socketRing.rotation.y = Math.PI / 2;
    socketRing.position.set(0.13, 0.08, 0.15);
    group.add(socketRing);

    const socketIrisCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.04, 12),
      darkJointMat,
    );
    socketIrisCap.rotation.z = -Math.PI / 2;
    socketIrisCap.position.set(0.125, 0.08, 0.15);
    group.add(socketIrisCap);

    // Moving secondary limb group (telescopes cleanly into the circular mounting plate when retracted!)
    const limbGroup = new THREE.Group();
    limbGroup.name = 'leftDocOckLimb';
    group.add(limbGroup);

    // 6-segment articulated dark-titanium spine with alternating neon-cyan & amber power rings
    const segments: THREE.Group[] = [];
    const ringMats: THREE.MeshStandardMaterial[] = [socketGlowMat];

    for (let i = 0; i < DOC_OCK_SEGMENTS; i++) {
      const seg = new THREE.Group();
      const taper = 1 - (i / DOC_OCK_SEGMENTS) * 0.28;
      const r = 0.16 * taper;

      const vertebra = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.92, r * 1.06, 0.84, 8),
        titaniumMat,
      );
      vertebra.rotation.x = Math.PI / 2;
      vertebra.castShadow = true;
      seg.add(vertebra);

      const topPlate = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.25, r * 0.48, 0.66),
        silverPlateMat,
      );
      topPlate.position.set(0, r * 0.86, 0);
      topPlate.castShadow = true;
      seg.add(topPlate);

      const botPlate = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.1, r * 0.36, 0.62),
        silverPlateMat,
      );
      botPlate.position.set(0, -r * 0.84, 0);
      seg.add(botPlate);

      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.34, r * 0.62, 0.72),
          titaniumMat,
        );
        rib.position.set(side * r * 0.92, 0, 0);
        seg.add(rib);
      }

      // Alternating glowing neon-cyan and amber power rings
      const isCyan = i % 2 === 0;
      const ringMat = new THREE.MeshStandardMaterial({
        color: isCyan ? 0x38bdf8 : 0xfbbf24,
        emissive: isCyan ? 0x06b6d4 : 0xf59e0b,
        emissiveIntensity: 1.7,
        roughness: 0.2,
        metalness: 0.2,
      });
      ringMats.push(ringMat);
      const powerRing = new THREE.Mesh(
        new THREE.TorusGeometry(r * 1.02, 0.028 * taper, 8, 16),
        ringMat,
      );
      powerRing.position.set(0, 0, 0.45);
      seg.add(powerRing);

      limbGroup.add(seg);
      segments.push(seg);
    }

    // Right-side (+X) twin glowing pincer claw head (extends outward along local +X)
    const clawPivot = new THREE.Group();
    clawPivot.name = 'rightDocOckClawPivot';

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.14, 0.24, 10),
      titaniumMat,
    );
    collar.rotation.z = -Math.PI / 2;
    collar.position.set(-0.02, 0, 0);
    collar.castShadow = true;
    clawPivot.add(collar);

    const headHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.2, 0.22, 8),
      silverPlateMat,
    );
    headHousing.rotation.z = -Math.PI / 2;
    headHousing.position.set(0.13, 0, 0);
    headHousing.castShadow = true;
    clawPivot.add(headHousing);

    const eyeSocket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 0.08, 10),
      darkJointMat,
    );
    eyeSocket.rotation.z = -Math.PI / 2;
    eyeSocket.position.set(0.24, 0, 0);
    clawPivot.add(eyeSocket);

    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x06b6d4,
      emissiveIntensity: 2.35,
      roughness: 0.15,
      metalness: 0.1,
    });
    const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), eyeMat);
    eyeCore.position.set(0.27, 0, 0);
    clawPivot.add(eyeCore);

    const buildRightPincerJaw = (sideSign: -1 | 1): THREE.Group => {
      const jaw = new THREE.Group();
      const knuckle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.24, 8),
        darkJointMat,
      );
      jaw.add(knuckle);

      // Proximal jaw arm angled outward (+X, sideSign * Z)
      const seg1 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.08), silverPlateMat);
      seg1.position.set(0.15, 0, sideSign * 0.1);
      seg1.rotation.y = -sideSign * 0.42;
      seg1.castShadow = true;
      jaw.add(seg1);

      // Distal curved talon hooking inward toward grabAnchor
      const seg2 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.13, 0.075), titaniumMat);
      seg2.position.set(0.4, 0, sideSign * 0.13);
      seg2.rotation.y = sideSign * 0.42;
      seg2.castShadow = true;
      jaw.add(seg2);

      // Glowing neon-cyan/amber energy edge strip along inner jaw face
      const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.03), eyeMat);
      glowStrip.position.set(0.39, 0, sideSign * 0.09);
      glowStrip.rotation.y = sideSign * 0.42;
      jaw.add(glowStrip);

      // Sharp tip
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.18, 4), silverPlateMat);
      tip.position.set(0.56, 0, sideSign * 0.03);
      tip.rotation.z = -Math.PI / 2;
      tip.rotation.y = sideSign * 0.52;
      jaw.add(tip);

      return jaw;
    };

    const clawLeft = buildRightPincerJaw(-1);
    clawLeft.position.set(0.14, 0, -0.17);
    clawPivot.add(clawLeft);

    const clawRight = buildRightPincerJaw(1);
    clawRight.position.set(0.14, 0, 0.17);
    clawPivot.add(clawRight);

    const grabAnchor = new THREE.Object3D();
    grabAnchor.position.set(GRAB_ANCHOR_X, 0, 0);
    clawPivot.add(grabAnchor);

    limbGroup.add(clawPivot);

    return {
      group,
      limbGroup,
      segments,
      ringMats,
      clawPivot,
      clawLeft,
      clawRight,
      grabAnchor,
      eyeMat,
    };
  }

  private isDualArmActive(): boolean {
    return this.armTier >= 4 && this.multiArmDeployed && this.multiArmDeployBlend >= 0.75;
  }

  private isQuadArmActive(): boolean {
    return this.armTier >= 5 && this.multiArmDeployed && this.multiArmDeployBlend >= 0.75;
  }

  private endSolarLanceScorchIfNeeded(): void {
    if (this.wasSolarLanceFiring) {
      this.wasSolarLanceFiring = false;
      this.callbacks.onSolarLanceScorchEnd?.();
    }
  }

  public setPhysicsWorld(world: CANNON.World): void {
    this.physicsWorld = world;
  }

  public toggleMultiArm(): boolean {
    this.multiArmDeployed = !this.multiArmDeployed;
    if (!this.isDualArmActive()) {
      this.leftLockRingGroup.visible = false;
      this.leftTargetedEntity = null;
      if (this.leftHeldEntity !== null || this.leftPhase !== 'idle') {
        this.forceReleaseLeftArm();
      }
    }
    if (!this.isQuadArmActive()) {
      this.quadClimbing = false;
      this.quadSprintActive = false;
      this.quadCrestTimer = 0;
    }
    this.refreshMultiArmVisibility();
    return this.multiArmDeployed;
  }

  public isMultiArmDeployed(): boolean {
    return this.multiArmDeployed;
  }

  public isQuadClimbing(): boolean {
    return this.quadClimbing;
  }

  public cycleBeamMode(): ArmBeamMode {
    if (this.armTier < 3) {
      this.beamMode = 'none';
      this.endSolarLanceScorchIfNeeded();
      this.applyBeamLedColors();
      this.hideBeamVisuals();
      return this.beamMode;
    }
    const order: ArmBeamMode[] = ['none'];
    if (this.tractorUnlocked) order.push('tractor');
    if (this.laserUnlocked) order.push('laser');
    const idx = order.indexOf(this.beamMode);
    this.beamMode = order[(idx + 1) % order.length];
    this.applyBeamLedColors();
    if (this.beamMode !== 'laser') {
      this.endSolarLanceScorchIfNeeded();
    }
    if (this.beamMode === 'none') {
      this.beamAiming = false;
      this.beamFiring = false;
      this.hideBeamVisuals();
    }
    return this.beamMode;
  }

  public getBeamMode(): ArmBeamMode {
    return this.beamMode;
  }

  public isBeamAiming(): boolean {
    return this.beamAiming;
  }

  public isBeamFiring(): boolean {
    return this.beamFiring;
  }

  private hideBeamVisuals(): void {
    this.beamReticleGroup.visible = false;
    this.tractorBeamGroup.visible = false;
    this.laserBeamGroup.visible = false;
    this.laserImpactGroup.visible = false;
  }

  private applyBeamLedColors(): void {
    if (this.beamMode === 'tractor') {
      for (let i = 0; i < this.docOckLedMats.length; i++) {
        this.docOckLedMats[i].color.copy(LED_TRACTOR_COLOR);
        this.docOckLedMats[i].emissive.copy(LED_TRACTOR_COLOR);
      }
      for (let i = 0; i < this.docOckRingMats.length; i++) {
        this.docOckRingMats[i].color.copy(LED_TRACTOR_COLOR);
        this.docOckRingMats[i].emissive.copy(LED_TRACTOR_COLOR);
      }
      this.docOckEyeMat.color.copy(LED_TRACTOR_COLOR);
      this.docOckEyeMat.emissive.copy(LED_TRACTOR_COLOR);
    } else if (this.beamMode === 'laser') {
      for (let i = 0; i < this.docOckLedMats.length; i++) {
        this.docOckLedMats[i].color.copy(LED_LASER_COLOR);
        this.docOckLedMats[i].emissive.copy(LED_LASER_COLOR);
      }
      for (let i = 0; i < this.docOckRingMats.length; i++) {
        this.docOckRingMats[i].color.copy(LED_LASER_COLOR);
        this.docOckRingMats[i].emissive.copy(LED_LASER_COLOR);
      }
      this.docOckEyeMat.color.copy(LED_LASER_COLOR);
      this.docOckEyeMat.emissive.copy(LED_LASER_COLOR);
    } else {
      // Classic soft cyan-amber idle glow
      for (let i = 0; i < this.docOckLedMats.length; i++) {
        this.docOckLedMats[i].color.copy(LED_IDLE_CYAN);
        this.docOckLedMats[i].emissive.copy(LED_IDLE_CYAN);
      }
      for (let i = 0; i < this.docOckRingMats.length; i++) {
        const useCyan = i % 2 === 1;
        const c = useCyan ? LED_IDLE_CYAN : LED_IDLE_AMBER;
        this.docOckRingMats[i].color.copy(c);
        this.docOckRingMats[i].emissive.copy(c);
      }
      this.docOckEyeMat.color.copy(LED_IDLE_CYAN);
      this.docOckEyeMat.emissive.copy(LED_IDLE_AMBER);
    }
  }

  private refreshMultiArmVisibility(): void {
    const isDocOck = this.armTier >= 3;
    const isDualActive = this.isDualArmActive();
    const showRetractableLimbs = this.multiArmDeployBlend > 0.04;

    for (let i = 0; i < this.standardArmMeshes.length; i++) {
      this.standardArmMeshes[i].visible = !isDocOck;
    }
    this.docOckGroup.visible = isDocOck;
    this.reticleFullGroup.visible = !isDualActive;
    this.reticleDualArcGroup.visible = isDualActive;

    // Circular mounting plates stay ALWAYS visible on the truck body once unlocked;
    // only the telescoping arm limbs hide cleanly inside the sockets when retracted!
    this.leftBaseGroup.visible = this.isVisible && this.armTier >= 4;
    this.leftLimbGroup.visible = this.isVisible && this.armTier >= 4 && showRetractableLimbs;
    this.leftReticleGroup.visible = this.isVisible && isDualActive && this.showRangeCircles;

    this.rearLeftArm.baseGroup.visible = this.isVisible && this.armTier >= 5;
    this.rearRightArm.baseGroup.visible = this.isVisible && this.armTier >= 5;
    this.rearLeftArm.limbGroup.visible =
      this.isVisible && this.armTier >= 5 && showRetractableLimbs;
    this.rearRightArm.limbGroup.visible =
      this.isVisible && this.armTier >= 5 && showRetractableLimbs;

    if (!this.isVisible) {
      this.lockRingGroup.visible = false;
      this.leftLockRingGroup.visible = false;
      this.hideBeamVisuals();
    } else if (!isDualActive) {
      this.leftLockRingGroup.visible = false;
    }
  }

  public applyUpgrades(upgrades: UpgradeLevels): void {
    const capTier = clamp(Math.floor(upgrades.hopperCapacity), 0, 3);
    const armTier = clamp(Math.floor(upgrades.armTier), 0, 5);
    this.hopperCapacityTier = capTier;
    this.compactorTier = clamp(Math.floor(upgrades.compactorTier ?? 0), 0, 3);
    if (this.compactorTier < 3) {
      this.compactedDensity = 0;
    }

    this.tractorUnlocked = (upgrades.armTractorUnlocked ?? 0) >= 1;
    this.laserUnlocked = (upgrades.armLaserUnlocked ?? 0) >= 1;

    this.hopperCapacityMultiplier = HOPPER_CAPACITY_MULTIPLIERS[capTier];
    this.armTier = armTier;
    this.reachScanRadius = ARM_REACH_RADII[armTier];
    this.cycleSpeedMultiplier = ARM_CYCLE_SPEED_MULTS[armTier];
    this.maxExtX = ARM_MAX_EXT_X_BY_TIER[armTier];
    this.targetReticleOffsetX = RETICLE_X_OFFSETS[armTier];
    this.targetReticleScale = this.reachScanRadius / BASE_REACH_SCAN_RADIUS;

    if (
      armTier < 3 ||
      (this.beamMode === 'tractor' && !this.tractorUnlocked) ||
      (this.beamMode === 'laser' && !this.laserUnlocked)
    ) {
      this.beamMode = 'none';
      this.beamAiming = false;
      this.beamFiring = false;
      this.endSolarLanceScorchIfNeeded();
      this.hideBeamVisuals();
    }
    this.applyBeamLedColors();

    const isDocOck = armTier >= 3;
    const isDualActive = this.isDualArmActive();
    const isQuadActive = this.isQuadArmActive();

    if (!isDualActive) {
      this.leftTargetedEntity = null;
      if (this.leftHeldEntity !== null || this.leftPhase !== 'idle') {
        this.forceReleaseLeftArm();
      }
    }
    if (!isQuadActive) {
      this.quadClimbing = false;
      this.quadSprintActive = false;
      this.quadCrestTimer = 0;
    }

    this.refreshMultiArmVisibility();

    if (isDocOck) {
      this.truckRig.root.updateMatrixWorld(true);
      this.updateDocOckTentacle(0);
    }
    if (armTier >= 4) {
      this.truckRig.root.updateMatrixWorld(true);
      this.updateLeftDocOckTentacle(0);
    }
    if (armTier >= 5) {
      this.truckRig.root.updateMatrixWorld(true);
      this.updateRearDocOckArm(this.rearLeftArm, 0);
      this.updateRearDocOckArm(this.rearRightArm, 0);
    }
  }

  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    this.baseGroup.visible = visible;
    this.reticleGroup.visible = visible && this.showRangeCircles;
    if (!visible) {
      this.beamAiming = false;
      this.beamFiring = false;
      this.endSolarLanceScorchIfNeeded();
      this.quadClimbing = false;
      this.quadSprintActive = false;
      this.quadCrestTimer = 0;
    }
    this.refreshMultiArmVisibility();
  }

  public setShowRangeCircles(show: boolean): void {
    this.showRangeCircles = show;
    this.reticleGroup.visible = this.isVisible && this.showRangeCircles;
    this.leftReticleGroup.visible =
      this.isVisible && this.isDualArmActive() && this.showRangeCircles;
  }

  public setWoodChipperActive(active: boolean): void {
    this.woodChipperActive = active;
  }

  public clearHopperFill(): void {
    this.hopperFill = 0;
    this.compactedFloor = 0;
    this.compactedDensity = 0;
    this.visualHopperFill = 0;
    this.hasCompactedSinceEmpty = false;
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
    camera?: THREE.Camera,
    isDrivingTruck = true,
  ): ArmTelemetry {
    const stepDt = Math.min(Math.max(dt, 0.0001), 0.05);
    this.elapsed += stepDt;

    if (this.quadJumpCooldown > 0) {
      this.quadJumpCooldown = Math.max(0, this.quadJumpCooldown - stepDt);
    }
    if (this.quadJumpAnimTimer > 0) {
      this.quadJumpAnimTimer = Math.max(0, this.quadJumpAnimTimer - stepDt);
    }
    if (this.solarLanceHitCooldown > 0) {
      this.solarLanceHitCooldown = Math.max(0, this.solarLanceHitCooldown - stepDt);
    }
    if (this.solarLanceScorchCooldown > 0) {
      this.solarLanceScorchCooldown = Math.max(0, this.solarLanceScorchCooldown - stepDt);
    }

    // Smoothly animate multi-arm hydraulic retract/extend blend (~0.3s) even while on foot!
    const deployTarget = this.multiArmDeployed ? 1.0 : 0.0;
    if (this.multiArmDeployBlend !== deployTarget) {
      const blendStep = 3.4 * stepDt;
      if (this.multiArmDeployBlend < deployTarget) {
        this.multiArmDeployBlend = Math.min(deployTarget, this.multiArmDeployBlend + blendStep);
      } else {
        this.multiArmDeployBlend = Math.max(deployTarget, this.multiArmDeployBlend - blendStep);
      }
      this.refreshMultiArmVisibility();
    }

    // When driver is on foot / in mech / in another vehicle, NEVER move the truck, climb walls,
    // fire beams, or grab items — only finish arm retract/extend & passive animations cleanly!
    if (!isDrivingTruck) {
      this.quadClimbing = false;
      this.quadSprintActive = false;
      this.quadCrestTimer = 0;
      this.quadJumpAnimTimer = 0;
      this.beamAiming = false;
      this.beamFiring = false;
      this.endSolarLanceScorchIfNeeded();
      this.hideBeamVisuals();
      this.reticleGroup.visible = false;
      this.lockRingGroup.visible = false;
      this.leftReticleGroup.visible = false;
      this.leftLockRingGroup.visible = false;
      this.targetedEntity = null;
      this.leftTargetedEntity = null;

      this.stepStateMachine(stepDt);
      this.applyPose(this.currentPose);
      if (this.armTier >= 4) {
        this.stepLeftStateMachine(stepDt);
      }
      this.truckRig.root.updateMatrixWorld(true);
      if (this.docOckGroup.visible) {
        this.updateDocOckTentacle(stepDt);
      }
      if (this.armTier >= 4 && this.isVisible) {
        this.updateLeftDocOckTentacle(stepDt);
      }
      if (this.armTier >= 5 && this.isVisible) {
        this.updateRearDocOckArm(this.rearLeftArm, stepDt);
        this.updateRearDocOckArm(this.rearRightArm, stepDt);
      }
      if (this.heldEntity !== null) {
        this.syncHeldEntityToClaw();
      }
      if (this.leftHeldEntity !== null) {
        this.syncLeftHeldEntityToClaw();
      }
      this.updateCompactor(stepDt);
      this.updateHopperFillVisual(stepDt);

      return {
        phase: this.phase !== 'idle' ? this.phase : this.leftPhase,
        isMoving: this.phase !== 'idle' || this.leftPhase !== 'idle',
        heldEntity: this.heldEntity,
        targetedEntity: null,
        leftHeldEntity: this.leftHeldEntity,
        leftTargetedEntity: null,
        hopperFill: this.hopperFill,
        compactedFloor: this.compactedFloor,
        compactedDensity: this.compactorTier >= 3 ? Math.min(100, this.compactedDensity) : 0,
        isFullyCompacted: this.hopperFill > 5 && this.hopperFill - this.compactedFloor < 2,
        isCompacting: this.isCompacting,
        reticleWorldPos: this.reticleWorldPos.clone(),
      };
    }

    const dualEnabled = this.isDualArmActive();
    const quadEnabled = this.isQuadArmActive();

    // 0a. Quad-Tendril Spider Mobility (Jump, All-Fours Sprint, Vertical Wall Climbing)
    if (this.isVisible && quadEnabled && this.skiLiftRideAnchor === null) {
      this.updateQuadSpiderMobility(stepDt, input);
    } else {
      this.quadSprintActive = false;
      this.quadClimbing = false;
      this.quadCrestTimer = 0;
    }

    // 0b. Pre-compute Primary Servo-Tendril Beam Aim Target & state
    this.computeBeamAimTarget(input, grabbables, camera);

    // 1. Update kerbside reticle position(s) in world space
    this.updateReticlePosition(stepDt);

    // 2. Scan for best eligible grabbable entity in reach (both sides when multi-arm >= 4)
    this.targetedEntity = this.findBestTarget(
      grabbables,
      this.reticleWorldPos,
      this.leftHeldEntity,
    );
    if (dualEnabled) {
      this.leftTargetedEntity = this.findBestTarget(
        grabbables,
        this.leftReticleWorldPos,
        this.targetedEntity ?? this.heldEntity,
      );
      if (this.leftTargetedEntity !== null && this.leftTargetedEntity === this.targetedEntity) {
        this.leftTargetedEntity = null;
      }
    } else {
      this.leftTargetedEntity = null;
    }

    // 3. Handle compactor button (R / Gamepad B) — wood chipper must be disabled first!
    if (input.compactPressed && !this.isCompacting) {
      if (this.woodChipperActive) {
        this.callbacks.onCompactorBlockedByChipper?.();
      } else {
        this.startCompactor();
      }
    }

    // 4. Handle early release / YEET (Q / Gamepad X) for right AND/OR left arms!
    if (input.yeetPressed) {
      if (this.heldEntity !== null) {
        this.yeetHeldEntity();
      }
      if (this.leftHeldEntity !== null) {
        this.yeetLeftHeldEntity();
      }
    }

    // 5. Handle primary arm button (Space / E / Gamepad A) — skip claw grab when aiming/firing arm beam
    const beamOverride = this.beamAiming || this.beamFiring;
    if (input.armActionPressed && this.skiLiftRideAnchor === null && !beamOverride) {
      let triggeredHopperFull = false;
      const rightHasTarget = this.targetedEntity !== null;
      const leftHasTarget = dualEnabled && this.leftTargetedEntity !== null;

      const unshreddableFull =
        (this.hopperContents?.getUnshreddableFillFloor(this.hopperCapacityMultiplier) ?? 0) >= 99.5;
      // Right arm action
      if (this.phase === 'idle') {
        const shouldUseRight = !dualEnabled || rightHasTarget || !leftHasTarget;
        if (shouldUseRight) {
          if (
            (!this.woodChipperActive || unshreddableFull) &&
            this.hopperFill >= 99.5 &&
            !this.isSuperHeavy(this.targetedEntity) &&
            this.targetedEntity?.kind !== 'ski_lift_chair'
          ) {
            this.callbacks.onHopperFull?.();
            triggeredHopperFull = true;
          } else {
            this.startExtend();
          }
        }
      } else if (
        (this.phase === 'lifting' || this.phase === 'dumping') &&
        this.heldEntity !== null
      ) {
        // Gently accelerate current phase
        this.phaseSpeedBoost = Math.min(2.1, this.phaseSpeedBoost + 0.55);
      }

      // Left arm simultaneous action (Tier 4/5 Dual/Quad Doc-Ock!)
      if (dualEnabled) {
        if (this.leftPhase === 'idle' && leftHasTarget) {
          if (
            (!this.woodChipperActive || unshreddableFull) &&
            this.hopperFill >= 99.5 &&
            !this.isSuperHeavy(this.leftTargetedEntity) &&
            this.leftTargetedEntity?.kind !== 'ski_lift_chair'
          ) {
            if (!triggeredHopperFull) {
              this.callbacks.onHopperFull?.();
            }
          } else {
            this.startLeftExtend();
          }
        } else if (
          (this.leftPhase === 'lifting' || this.leftPhase === 'dumping') &&
          this.leftHeldEntity !== null
        ) {
          this.leftPhaseSpeedBoost = Math.min(2.1, this.leftPhaseSpeedBoost + 0.55);
        }
      }
    }

    // 6. Step right & left arm state machines & apply poses to meshes
    this.stepStateMachine(stepDt);
    this.applyPose(this.currentPose);
    if (dualEnabled) {
      this.stepLeftStateMachine(stepDt);
    }

    // 7. Refresh world matrices so claw grabAnchors & beam emitter anchor are exact for this frame
    this.truckRig.root.updateMatrixWorld(true);
    if (this.docOckGroup.visible) {
      this.updateDocOckTentacle(stepDt);
    }
    if (this.armTier >= 4 && this.isVisible) {
      this.updateLeftDocOckTentacle(stepDt);
      if (dualEnabled) {
        this.leftBaseGroup.updateMatrixWorld(true);
        this.updateLeftGrabVelocity(stepDt);
      }
    }
    if (this.armTier >= 5 && this.isVisible) {
      this.updateRearDocOckArm(this.rearLeftArm, stepDt);
      this.updateRearDocOckArm(this.rearRightArm, stepDt);
    }
    if (this.beamAiming || this.beamFiring) {
      this.truckRig.root.updateMatrixWorld(true);
      this.updateBeamEffectsAndVisuals(stepDt, grabbables);
    } else {
      this.endSolarLanceScorchIfNeeded();
      this.hideBeamVisuals();
    }
    this.updateGrabVelocity(stepDt);

    // 8. Sync held entities to right & left claw grabAnchors
    if (this.heldEntity !== null) {
      this.syncHeldEntityToClaw();
    }
    if (this.leftHeldEntity !== null) {
      this.syncLeftHeldEntityToClaw();
    }

    // 9. Wood Chipper continuous hopper drain & compactor paddle + compacted bale visual heap
    // Respect unshreddable items (e.g. cars when Wood Chipper is only Level 1!) so they keep
    // occupying hopper capacity and can always be dumped!
    if (this.woodChipperActive) {
      const unshreddableMin =
        this.hopperContents?.getUnshreddableFillFloor(this.hopperCapacityMultiplier) ?? 0;
      if (this.hopperFill > unshreddableMin || this.compactedFloor > unshreddableMin) {
        this.hopperFill = Math.max(unshreddableMin, this.hopperFill - 28 * stepDt);
        this.compactedFloor = Math.max(unshreddableMin, this.compactedFloor - 28 * stepDt);
        if (this.hopperFill <= 0.1) {
          this.nonBinItemsInHopper = 0;
          this.hasCompactedSinceEmpty = false;
          this.compactedDensity = Math.max(0, this.compactedDensity - 28 * stepDt);
        }
      } else if (unshreddableMin > this.hopperFill) {
        this.hopperFill = unshreddableMin;
      }
    }
    this.updateCompactor(stepDt);
    this.updateHopperFillVisual(stepDt);

    // 10. Animate right & left reticle + target lock-on ring visuals
    this.updateReticleVisuals(stepDt);
    this.updateLeftReticleVisuals(stepDt);

    return {
      phase: this.phase !== 'idle' ? this.phase : this.leftPhase,
      isMoving: this.phase !== 'idle' || this.leftPhase !== 'idle',
      heldEntity: this.heldEntity,
      targetedEntity: this.targetedEntity,
      leftHeldEntity: this.leftHeldEntity,
      leftTargetedEntity: this.leftTargetedEntity,
      hopperFill: this.hopperFill,
      compactedFloor: this.compactedFloor,
      compactedDensity: this.compactorTier >= 3 ? Math.min(100, this.compactedDensity) : 0,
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

  public dumpHopperAnywhere(): { dumpedFill: number } {
    const dumpedFill = this.hopperFill;
    this.hopperFill = 0;
    this.compactedFloor = 0;
    this.compactedDensity = 0;
    this.nonBinItemsInHopper = 0;
    this.visualHopperFill = 0;
    this.hasCompactedSinceEmpty = false;
    if (this.isCompacting) {
      this.compactStartFill = 0;
      this.compactTargetFill = 0;
      this.isCompactorStrained = false;
    }
    this.updateHopperFillVisual(0);
    return { dumpedFill };
  }

  public setSkiLiftRideAnchor(worldPos: THREE.Vector3 | null): void {
    if (worldPos !== null) {
      if (this.skiLiftRideAnchor === null) {
        this.skiLiftRideAnchor = worldPos.clone();
      } else {
        this.skiLiftRideAnchor.copy(worldPos);
      }
      this.pendingTarget = null;
      this.phase = 'clamping';
      this.phaseTime = 0;
    } else if (this.skiLiftRideAnchor !== null) {
      this.skiLiftRideAnchor = null;
      if (this.heldEntity === null) {
        this.enterReturning();
      }
    }
  }

  public forceRelease(): void {
    this.skiLiftRideAnchor = null;
    this.beamAiming = false;
    this.beamFiring = false;
    this.endSolarLanceScorchIfNeeded();
    this.quadClimbing = false;
    this.quadSprintActive = false;
    this.quadCrestTimer = 0;
    this.hideBeamVisuals();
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

    this.forceReleaseLeftArm();
  }

  private forceReleaseLeftArm(): void {
    if (this.leftHeldEntity !== null) {
      const entity = this.leftHeldEntity;
      this.restoreEntityPhysics(entity, this.leftOriginalFilter);
      entity.isGrabbed = false;
      entity.body.velocity.set(0, 0, 0);
      entity.body.angularVelocity.set(0, 0, 0);
      entity.onGrabEnd?.(false);
      this.leftHeldEntity = null;
      this.leftOriginalFilter = null;
    }

    this.leftPendingTarget = null;
    this.leftPhase = 'idle';
    this.leftPhaseTime = 0;
    this.leftPhaseSpeedBoost = 1;
    this.leftHasDumpedThisCycle = false;
    this.leftDumpingAsBinShake = false;
    this.leftDumpingAsSuperHeavyFling = false;
    this.leftHasReleasedOnReturn = false;
    this.leftTipPos.set(1.12, 1.68, 0.24);
    this.leftClawOpen = 0.16;
    this.leftWristTilt = 0;
    this.leftTipYaw = 0;
    this.leftDocOckIdleBlend = 1;
    this.leftHasPrevGrabPos = false;
  }

  private isLargeHeavy(entity: GrabbableEntity | null): boolean {
    return entity !== null && (entity.kind === 'vehicle' || entity.kind === 'house_chunk');
  }

  private isSuperHeavy(entity: GrabbableEntity | null): boolean {
    if (entity === null) return false;
    if (entity.kind === 'house_chunk') return true;
    if (entity.kind === 'vehicle') {
      // Max-tier hopper + car-lifting arm can load cars right into the hopper instead of auto-flinging!
      return !(this.hopperCapacityTier >= 3 && this.armTier >= 2);
    }
    return false;
  }

  private updateReticlePosition(dt: number): void {
    const blend = Math.min(1, dt * 8);
    this.currentReticleOffsetX = lerp(this.currentReticleOffsetX, this.targetReticleOffsetX, blend);
    // Primary kerbside reach reticle sits on the LEFT (-X) side of the truck
    this.reticleLocalOffset.set(-this.currentReticleOffsetX, 0, BASE_RETICLE_LOCAL_OFFSET.z);

    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    // Align dual-arm outward curved arc brackets cleanly with the truck's horizontal yaw!
    this.tmpVecC.set(0, 0, -1).applyQuaternion(this.tmpQuatA);
    const truckYaw =
      this.tmpVecC.x * this.tmpVecC.x + this.tmpVecC.z * this.tmpVecC.z > 1e-4
        ? Math.atan2(-this.tmpVecC.x, -this.tmpVecC.z)
        : 0;

    this.tmpVecA.copy(this.reticleLocalOffset).applyQuaternion(this.tmpQuatA);
    const groundReticleY =
      this.truckBody.position.y >= 1.8
        ? Math.max(RETICLE_Y, this.truckBody.position.y - 0.95 + RETICLE_Y)
        : RETICLE_Y;
    this.reticleWorldPos.set(
      this.truckBody.position.x + this.tmpVecA.x,
      groundReticleY,
      this.truckBody.position.z + this.tmpVecA.z,
    );
    this.reticleGroup.position.copy(this.reticleWorldPos);
    this.reticleGroup.rotation.y = truckYaw;

    // Tier 4 secondary kerb reticle sits on the RIGHT (+X) side of the truck
    this.tmpVecB
      .set(this.currentReticleOffsetX, 0, BASE_RETICLE_LOCAL_OFFSET.z)
      .applyQuaternion(this.tmpQuatA);
    this.leftReticleWorldPos.set(
      this.truckBody.position.x + this.tmpVecB.x,
      groundReticleY,
      this.truckBody.position.z + this.tmpVecB.z,
    );
    this.leftReticleGroup.position.copy(this.leftReticleWorldPos);
    this.leftReticleGroup.rotation.y = truckYaw;
  }

  private findBestTarget(
    grabbables: GrabbableEntity[],
    reticlePos: THREE.Vector3 = this.reticleWorldPos,
    excludeEntity: GrabbableEntity | null = null,
  ): GrabbableEntity | null {
    let best: GrabbableEntity | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < grabbables.length; i++) {
      const entity = grabbables[i];
      if (entity.isInHopper || entity.isGrabbed || entity === excludeEntity) continue;

      // Strength gating by arm upgrade tier
      if (entity.kind === 'vehicle' && this.armTier < 2) continue;
      if (entity.kind === 'house_chunk' && this.armTier < 3) continue;
      if (entity.mesh.userData?.isStandingTree && this.armTier < 1) continue;

      const isSkiLiftChair = entity.kind === 'ski_lift_chair';
      const isWoodTree = entity.mesh.userData?.chipperMaterial === 'wood';
      const dx = entity.body.position.x - reticlePos.x;
      const dz = entity.body.position.z - reticlePos.z;
      const horizDist = Math.hypot(dx, dz);
      const effectiveReach = isSkiLiftChair
        ? this.reachScanRadius + 1.5
        : isWoodTree
          ? this.reachScanRadius + 0.65
          : this.reachScanRadius;
      if (horizDist > effectiveReach) continue;

      const reachTier = Math.min(this.armTier, 3);
      const maxVert = isSkiLiftChair
        ? 5.5 + reachTier * 0.45
        : this.isLargeHeavy(entity)
          ? 6.0
          : isWoodTree
            ? 5.2 + reachTier * 0.45
            : MAX_VERTICAL_REACH + reachTier * 0.45;
      const refY = Math.max(reticlePos.y, this.truckBody.position.y - 0.95);
      const vertDist = Math.abs(entity.body.position.y - refY);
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
      // Whiff-extend out to reticle center at waist height (in baseGroup local space)
      this.truckRig.root.updateMatrixWorld(true);
      this.tmpVecA.set(this.reticleWorldPos.x, 0.65, this.reticleWorldPos.z);
      this.baseGroup.worldToLocal(this.tmpVecA);
      this.whiffLocalTarget.copy(this.tmpVecA);
      this.solveKerbIK(this.whiffLocalTarget, 1.0, this.targetPose);
    }
  }

  private stepStateMachine(dt: number): void {
    if (this.skiLiftRideAnchor !== null) {
      this.updateSkiLiftRidePose(dt);
      return;
    }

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
            const trackReach =
              this.pendingTarget.kind === 'ski_lift_chair'
                ? this.reachScanRadius + 2.65
                : this.reachScanRadius + 1.15;
            if (Math.hypot(dx, dz) <= trackReach) {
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
          this.currentPose.yaw = lerp(0, -0.35, whipT);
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
        const grabTier = Math.min(this.armTier, 3);
        const grabTol =
          entity.kind === 'ski_lift_chair'
            ? 4.8
            : this.isLargeHeavy(entity)
              ? 3.6
              : entity.mesh.userData?.chipperMaterial === 'wood'
                ? 2.8 + grabTier * 0.55
                : 1.45 + grabTier * 0.55;
        if (dist <= grabTol) {
          if (entity.kind === 'ski_lift_chair') {
            // Clamp onto the moving overhead ski lift chair without moving its body or dumping it!
            entity.isGrabbed = false;
            this.heldEntity = null;
            this.heldOriginalFilter = null;
            this.callbacks.onSkiLiftGrabbed?.(entity);
          } else {
            this.grabEntity(entity);
          }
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
    this.phaseDuration = this.isLargeHeavy(this.heldEntity) ? 0.74 : 0.68;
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

    const isRadioactiveBin =
      Boolean(entity.mesh.userData?.isRadioactive) || /radioactive/i.test(entity.label);
    this.hopperContents?.addRubbishVisuals(14, isRadioactiveBin);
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
        entity.kind === 'patient' || entity.kind === 'stranded_skier'
          ? 'injured'
          : 'healthy',
      );
    } else {
      entity.mesh.visible = false;
    }

    const added =
      entity.kind === 'vehicle'
        ? Math.max(26, entity.hopperFillValue / this.hopperCapacityMultiplier)
        : Math.max(0, entity.hopperFillValue) / this.hopperCapacityMultiplier;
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
    this.callbacks.onTruckBounce?.(entity.kind === 'vehicle' ? 1.35 : 0.9);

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
    // Outward LEFT kerbside (-X) & slightly forward (-Z) direction in world space
    const leftDir = this.tmpVecA.set(-1, 0, 0).applyQuaternion(this.tmpQuatA).normalize();
    const forwardDir = this.tmpVecB.set(0, 0, -1).applyQuaternion(this.tmpQuatA).normalize();

    const impulseMag = isManualYeet
      ? 28.0 + Math.random() * 6.0
      : 22.0 + Math.random() * 5.0;

    const launchDir = new THREE.Vector3()
      .addScaledVector(leftDir, isManualYeet ? 0.68 : 0.72)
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

    if (this.isLargeHeavy(entity)) {
      this.performSuperHeavyFling(entity, true);
      this.enterReturning();
      return;
    }

    this.restoreEntityPhysics(entity);
    entity.isGrabbed = false;

    // Outward LEFT kerbside (-X) & slightly forward (-Z) direction in world space
    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    const leftDir = this.tmpVecA.set(-1, 0, 0).applyQuaternion(this.tmpQuatA).normalize();
    const forwardDir = this.tmpVecB.set(0, 0, -1).applyQuaternion(this.tmpQuatA).normalize();

    // Combine truck velocity + damped claw swing velocity + dramatic 14-18 m/s outward/upward impulse
    const swingClamped = this.tmpVecC.copy(this.grabWorldVel);
    if (swingClamped.length() > 10) {
      swingClamped.setLength(10);
    }

    const impulseMag = 15.0 + Math.random() * 3.0; // 15..18 m/s
    const launchDir = new THREE.Vector3()
      .addScaledVector(leftDir, 0.78)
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

  private restoreEntityPhysics(
    entity: GrabbableEntity,
    savedFilter: SavedCollisionFilter | null = this.heldOriginalFilter,
  ): void {
    if (savedFilter !== null) {
      entity.body.collisionFilterGroup = savedFilter.group;
      entity.body.collisionFilterMask = savedFilter.mask;
    } else {
      entity.body.collisionFilterGroup =
        entity.kind === 'local' ||
        entity.kind === 'police_officer' ||
        entity.kind === 'school_child' ||
        entity.kind === 'patient' ||
        entity.kind === 'swimmer' ||
        entity.kind === 'taxi_passenger' ||
        entity.kind === 'sunbather' ||
        entity.kind === 'cyclist' ||
        entity.kind === 'skier' ||
        entity.kind === 'stranded_skier' ||
        entity.kind === 'vip_skier' ||
        entity.kind === 'roswell_alien' ||
        entity.kind === 'hazmat_scientist' ||
        entity.kind === 'conspiracy_nutter' ||
        entity.kind === 'tip_worker'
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
    this.baseGroup.worldToLocal(this.tmpVecA);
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
   * outside and above the left hopper wall (boomAngle ~65..85 deg, forearmAngle > 0).
   */
  private computeHopperDumpPose(out: ArmPose): void {
    // baseGroup is rotated 180 deg around Y inside armMount, so local (x, y, z) = (-dx, dy, -dz)
    const dropInMount = this.tmpVecB
      .copy(this.truckRig.hopperDropLocal)
      .sub(this.truckRig.armMount.position);
    dropInMount.x = -dropInMount.x;
    dropInMount.z = -dropInMount.z;

    const carriageZ = clamp(dropInMount.z, MIN_CARRIAGE_Z, MAX_CARRIAGE_Z);
    // Offset wrist slightly +X (in baseGroup = outward left) so tipping +145 deg swings bin mouth dead-center over hopper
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
    out.carriageZ = 0.15;
    out.yaw = -0.08;
    out.boomAngle = 1.38;
    out.forearmAngle = 0.22;
    out.wristTilt = -0.15;
    out.clawOpen = 0.08;
  }

  /**
   * Smoothly poses the hydraulic arm reaching UPWARD toward the moving ski lift chair anchor
   * with clamped pincers so the truck visibly hangs from the overhead lift cable!
   */
  private updateSkiLiftRidePose(dt: number): void {
    if (this.skiLiftRideAnchor === null) return;

    this.truckRig.root.updateMatrixWorld(true);
    this.tmpVecA.copy(this.skiLiftRideAnchor);
    this.baseGroup.worldToLocal(this.tmpVecA);

    const carriageZ = clamp(this.tmpVecA.z, MIN_CARRIAGE_Z, MAX_CARRIAGE_Z);
    const remZ = this.tmpVecA.z - carriageZ;
    const extX = 0.08;
    const wristR = this.tmpVecA.x - 0.08 - extX;
    const wristH = Math.max(1.4, this.tmpVecA.y - GRAB_ANCHOR_X * 0.5);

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

    this.targetPose.extX = extX;
    this.targetPose.carriageZ = carriageZ;
    this.targetPose.yaw = clamp(
      Math.atan2(-remZ, Math.max(0.8, Math.abs(wristR) + 0.8)),
      -MAX_TURRET_YAW,
      MAX_TURRET_YAW,
    );
    this.targetPose.boomAngle = alpha - beta;
    this.targetPose.forearmAngle = Math.PI - gamma;
    // Point clamped jaws straight UP toward the chair bar
    this.targetPose.wristTilt = Math.PI * 0.5;
    this.targetPose.clawOpen = 0.06;

    lerpPose(this.currentPose, this.targetPose, Math.min(1, dt * 12), this.currentPose);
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
    const ridingSkiLift = this.skiLiftRideAnchor !== null;
    const isBeamAim = this.beamAiming && this.phase === 'idle' && !ridingSkiLift;
    const isSpiderOverride =
      !isBeamAim &&
      this.phase === 'idle' &&
      !ridingSkiLift &&
      this.isQuadArmActive() &&
      (this.quadClimbing || this.quadSprintActive || this.quadJumpAnimTimer > 0);
    const targetIdle = this.phase === 'idle' && !ridingSkiLift && !isBeamAim && !isSpiderOverride ? 1 : 0;
    const blendRate = dt > 0 ? Math.min(1, dt * 8) : 1;
    this.docOckIdleBlend = lerp(this.docOckIdleBlend, targetIdle, blendRate);

    // Shoulder mount origin in baseGroup local space (z = -0.15 aligns with hopper front flank)
    const p0 = this.tmpVecA.set(0.14, 0.08, -0.15);

    const t = this.elapsed;
    // Active wrist tip position in baseGroup local space
    if (ridingSkiLift && this.skiLiftRideAnchor !== null) {
      this.tmpVecB.copy(this.skiLiftRideAnchor);
      this.baseGroup.worldToLocal(this.tmpVecB);
    } else if (isBeamAim) {
      // Elevated aiming perch beside left shoulder leaning slightly toward the 3D beam target
      this.tmpVecG.copy(this.beamTargetPos);
      this.baseGroup.worldToLocal(this.tmpVecG);
      this.tmpVecB.set(
        1.45 + clamp(this.tmpVecG.x * 0.08, -0.35, 0.7),
        2.05 + clamp((this.tmpVecG.y - 1.2) * 0.12, -0.45, 0.8),
        clamp(this.tmpVecG.z * 0.08, -0.55, 1.15),
      );
    } else if (isSpiderOverride) {
      this.computeSpiderLegLocalTip(-1, false, this.tmpVecB);
    } else {
      this.wristPivot.getWorldPosition(this.tmpVecB);
      this.baseGroup.worldToLocal(this.tmpVecB);
    }

    // Coiled, snaking idle hover tip beside/above the left side of the truck
    const idleTip = this.tmpVecC.set(
      1.12 + Math.sin(t * 1.9) * 0.22,
      1.68 + Math.cos(t * 2.3) * 0.24,
      -0.24 + Math.sin(t * 1.35) * 0.34,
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
      lerp(p0.z, p3.z, 0.25) + 0.35 + swayZ,
    );

    const p2 = this.tmpVecF.set(
      lerp(p0.x, p3.x, 0.72) + 0.24,
      lerp(p0.y, p3.y, 0.65) + archLift * 0.65 - swayY * 0.8,
      lerp(p0.z, p3.z, 0.75) - 0.32 - swayZ,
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

    if (isBeamAim) {
      // Aim emitter (+X local axis of docOckHead) smoothly right at beamTargetPos!
      this.tmpSegStart.copy(this.beamTargetPos);
      this.baseGroup.worldToLocal(this.tmpSegStart);
      this.tmpSegDir.subVectors(this.tmpSegStart, p3);
      if (this.tmpSegDir.lengthSq() > 1e-4) {
        this.tmpSegDir.normalize();
        if (this.tmpSegDir.x < -0.999) {
          this.tmpQuatA.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
        } else {
          this.tmpQuatA.setFromUnitVectors(LOCAL_X_AXIS, this.tmpSegDir);
        }
        const aimAlpha = dt > 0 ? Math.min(1, dt * 18) : 1;
        this.docOckHead.quaternion.slerp(this.tmpQuatA, aimAlpha);
      }
    } else if (isSpiderOverride) {
      // Point claw downward toward road when sprinting/jumping, or inward onto wall face when climbing
      const spiderEuler = this.quadClimbing
        ? this.tmpEuler.set(0, -Math.PI * 0.25, -Math.PI * 0.42, 'YXZ')
        : this.tmpEuler.set(0, 0, -Math.PI * 0.46, 'YXZ');
      this.tmpQuatA.setFromEuler(spiderEuler);
      const spAlpha = dt > 0 ? Math.min(1, dt * 16) : 1;
      this.docOckHead.quaternion.slerp(this.tmpQuatA, spAlpha);
    } else {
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
    }

    // Animate 4 radial mechanical prongs
    const idleFlex = 0.22 + 0.16 * Math.sin(t * 3.1);
    const effectiveOpen = isBeamAim
      ? this.beamFiring
        ? 0.72 + 0.12 * Math.sin(t * 22)
        : 0.56 + 0.08 * Math.sin(t * 8)
      : isSpiderOverride
        ? this.quadClimbing
          ? 0.25 + 0.35 * Math.max(0, Math.sin(this.quadClimbPhase))
          : 0.45
        : lerp(this.currentPose.clawOpen, idleFlex, this.docOckIdleBlend);
    const prongAngle = lerp(-0.18, 0.62, effectiveOpen);
    for (let p = 0; p < this.docOckProngs.length; p++) {
      this.docOckProngs[p].rotation.z = prongAngle;
    }

    // Pulse central emitter eye core, mode LED strips & power rings
    const eyePulse = 0.5 + 0.5 * Math.sin(t * (this.beamFiring ? 18.0 : 6.0));
    const beamIntensityBoost = this.beamFiring ? 1.6 : this.beamAiming ? 0.9 : 0;
    const alertBoost =
      this.heldEntity !== null || this.targetedEntity !== null || ridingSkiLift ? 0.75 : 0;
    this.docOckEyeMat.emissiveIntensity = 1.7 + eyePulse * 0.9 + alertBoost + beamIntensityBoost;

    for (let r = 0; r < this.docOckRingMats.length; r++) {
      const wave = 0.5 + 0.5 * Math.sin(t * 5.2 - r * 0.75);
      this.docOckRingMats[r].emissiveIntensity =
        1.15 + wave * 0.85 + alertBoost * 0.4 + beamIntensityBoost * 0.65;
    }
    for (let l = 0; l < this.docOckLedMats.length; l++) {
      const wave = 0.5 + 0.5 * Math.sin(t * (this.beamFiring ? 14.0 : 4.5) - l * 0.6);
      const baseGlow = this.beamMode === 'none' ? 1.05 : 1.75;
      this.docOckLedMats[l].emissiveIntensity =
        baseGlow + wave * 0.75 + beamIntensityBoost * 0.85;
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
        (manifest.strandedSkiers ?? 0) +
        (manifest.vipSkiers ?? 0) +
        (manifest.roswellAliens ?? 0) +
        (manifest.hazmatScientists ?? 0) +
        (manifest.conspiracyNutters ?? 0) +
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
      this.hasCompactedSinceEmpty = true;
      const compactOutcome = this.hopperContents?.onCompactorTriggered(
        this.compactedFloor,
        this.hopperFill > 5,
        this.compactorTier,
      );
      const hadNonBinItem =
        this.nonBinItemsInHopper > 0 ||
        (compactOutcome !== undefined && compactOutcome.totalPeople > 0);
      this.nonBinItemsInHopper = 0;

      const hopperWorldPos = this.getHopperWorldPos(new THREE.Vector3());
      this.callbacks.onCompact?.(this.compactReducedAmount, hadNonBinItem);
      this.callbacks.onTruckBounce?.(1.1);
      this.callbacks.onSpawnCompactorParticles?.(hopperWorldPos, 10);

      // Accumulate compacted waste density ONLY at Compactor Lv 3, clamped to 100%
      if (this.compactorTier >= 3) {
        if (this.compactReducedAmount > 4 || this.compactStartFill >= 35) {
          const densityGain = Math.min(
            28,
            this.compactReducedAmount * 0.65 + this.hopperFill * 0.14,
          );
          this.compactedDensity = Math.min(100, this.compactedDensity + densityGain);

          if (this.compactedDensity >= 100) {
            this.compactedDensity = 0;
            this.callbacks.onBlackHoleFormed?.();
          }
        }
      } else {
        this.compactedDensity = 0;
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
    // Show the lumpy dark compacted bale ONLY after the player actually compacts waste;
    // loose uncompacted rubbish is rendered purely by genuine 3D physics objects in the hopper!
    const targetBaleFill =
      this.hasCompactedSinceEmpty && this.compactedFloor > 2.0 ? this.compactedFloor : 0;
    this.visualHopperFill = lerp(this.visualHopperFill, targetBaleFill, blend);

    const mesh = this.truckRig.hopperFillMesh;
    if (this.visualHopperFill <= 1.2) {
      mesh.visible = false;
      mesh.scale.set(
        this.hopperFillBaseScale.x,
        0.001,
        this.hopperFillBaseScale.z,
      );
      return;
    }

    mesh.visible = true;
    const fillNorm = clamp(this.visualHopperFill / 100, 0.1, 1);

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
    this.reticleGroup.visible = this.isVisible && this.showRangeCircles;
    if (!this.isVisible) {
      this.lockRingGroup.visible = false;
      return;
    }

    const isDualMode = this.isDualArmActive();
    this.reticleFullGroup.visible = !isDualMode;
    this.reticleDualArcGroup.visible = isDualMode;

    const scaleBlend = Math.min(1, dt * 8);
    this.currentReticleScale = lerp(this.currentReticleScale, this.targetReticleScale, scaleBlend);

    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2);
    const isFull =
      !this.woodChipperActive &&
      this.hopperFill >= 99.5 &&
      !this.isSuperHeavy(this.targetedEntity) &&
      this.targetedEntity?.kind !== 'ski_lift_chair';
    const hasTarget = this.targetedEntity !== null;

    if (isFull) {
      this.tmpColor.copy(COLOR_ORANGE).lerp(COLOR_RED, pulse);
      this.reticleOuterMat.opacity = 0.74 + 0.2 * pulse;
      this.reticleAccentMat.opacity = 0.36 + 0.14 * pulse;
      this.reticleInnerMat.opacity = isDualMode ? 0.025 : 0.04;
    } else if (hasTarget) {
      this.tmpColor.copy(COLOR_LIME).lerp(COLOR_GOLD, pulse);
      this.reticleOuterMat.opacity = 0.8 + 0.16 * pulse;
      this.reticleAccentMat.opacity = 0.4 + 0.16 * pulse;
      this.reticleInnerMat.opacity = isDualMode ? 0.025 : 0.04;
    } else {
      this.tmpColor.copy(COLOR_CYAN);
      this.reticleOuterMat.opacity = 0.58 + 0.16 * pulse;
      this.reticleAccentMat.opacity = 0.28 + 0.1 * pulse;
      this.reticleInnerMat.opacity = isDualMode ? 0.02 : 0.035;
    }

    this.reticleOuterMat.color.copy(this.tmpColor);
    this.reticleAccentMat.color.copy(this.tmpColor);
    this.reticleInnerMat.color.copy(this.tmpColor);

    // Smooth upgraded reach ring scale + subtle breathing pulse
    const scalePulse = hasTarget ? 1 + 0.03 * Math.sin(this.elapsed * 7) : 1 + 0.015 * Math.sin(this.elapsed * 3);
    const finalScale = this.currentReticleScale * scalePulse;
    this.reticleGroup.scale.set(finalScale, 1, finalScale);
    if (!isDualMode) {
      this.reticleTicksGroup.rotation.y = this.elapsed * (hasTarget ? 1.15 : 0.45);
    }

    // Snap target lock-on ring beneath nearest grabbable entity inside reach
    if (this.targetedEntity !== null && this.heldEntity === null) {
      this.lockRingGroup.visible = true;
      const lockY =
        this.targetedEntity.kind === 'ski_lift_chair'
          ? Math.max(this.reticleWorldPos.y + 0.02, this.targetedEntity.body.position.y - 1.1)
          : this.reticleWorldPos.y + 0.02;
      this.lockRingGroup.position.set(
        this.targetedEntity.body.position.x,
        lockY,
        this.targetedEntity.body.position.z,
      );
      const lockBase = this.isLargeHeavy(this.targetedEntity) ? 2.2 : 1.0;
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

  // =========================================================================
  // Tier 4 Dual Doc-Ock: Independent Secondary Right-Side (+X) Arm State Machine & Kinematics
  // =========================================================================

  private computeLeftLocalTargetForEntity(entity: GrabbableEntity, outPos: THREE.Vector3): number {
    this.truckRig.root.updateMatrixWorld(true);
    outPos.set(
      entity.body.position.x,
      entity.body.position.y + (entity.grabOffsetY ?? 0),
      entity.body.position.z,
    );
    this.leftBaseGroup.worldToLocal(outPos);
    // Offset slightly inward (-X) so leftGrabAnchor (+GRAB_ANCHOR_X) lands dead-center on entity
    outPos.x = Math.max(0.55, outPos.x - GRAB_ANCHOR_X * 0.85);
    outPos.y = clamp(outPos.y, -1.35, 3.2);
    const tx = Math.max(0.45, outPos.x);
    return clamp(Math.atan2(-outPos.z, tx), -MAX_TURRET_YAW, MAX_TURRET_YAW);
  }

  private getLeftHopperDumpTarget(outPos: THREE.Vector3): void {
    outPos.copy(this.truckRig.hopperDropLocal).sub(this.leftBaseGroup.position);
    outPos.x += 0.18; // Slightly right (+X) so inward tilt (+2.53 rad) swings bin mouth dead-center over hopper
    outPos.y = Math.max(2.05, outPos.y + 0.56);
  }

  private getLeftIdleTipPos(outPos: THREE.Vector3): void {
    const t = this.elapsed;
    outPos.set(
      1.12 + Math.sin(t * 1.9 + 1.1) * 0.22,
      1.68 + Math.cos(t * 2.3 + 0.7) * 0.24,
      0.24 + Math.sin(t * 1.35 + 1.4) * 0.34,
    );
  }

  private startLeftExtend(): void {
    this.leftPhase = 'extending';
    this.leftPhaseTime = 0;
    this.leftPhaseDuration = 0.32;
    this.leftPhaseSpeedBoost = 1;
    this.leftHasDumpedThisCycle = false;
    this.leftDumpingAsBinShake = false;
    this.leftDumpingAsSuperHeavyFling = false;
    this.leftHasReleasedOnReturn = false;

    this.leftStartTipPos.copy(this.leftTipPos);
    this.leftStartClawOpen = this.leftClawOpen;
    this.leftStartWristTilt = this.leftWristTilt;
    this.leftStartTipYaw = this.leftTipYaw;

    if (this.leftTargetedEntity !== null) {
      this.leftPendingTarget = this.leftTargetedEntity;
      this.leftIsWhiffExtend = false;
      this.leftTargetTipYaw = this.computeLeftLocalTargetForEntity(
        this.leftPendingTarget,
        this.leftTargetTipPos,
      );
    } else {
      this.leftPendingTarget = null;
      this.leftIsWhiffExtend = true;
      this.truckRig.root.updateMatrixWorld(true);
      this.leftTargetTipPos.set(this.leftReticleWorldPos.x, 0.65, this.leftReticleWorldPos.z);
      this.leftBaseGroup.worldToLocal(this.leftTargetTipPos);
      this.leftTargetTipYaw = 0;
    }
  }

  private stepLeftStateMachine(dt: number): void {
    if (this.leftPhase === 'idle') {
      this.getLeftIdleTipPos(this.tmpVecA);
      this.leftTipPos.lerp(this.tmpVecA, Math.min(1, dt * 10));
      this.leftClawOpen = lerp(this.leftClawOpen, 0.16, Math.min(1, dt * 10));
      this.leftWristTilt = lerp(this.leftWristTilt, 0, Math.min(1, dt * 10));
      this.leftTipYaw = lerp(this.leftTipYaw, 0, Math.min(1, dt * 10));
      return;
    }

    this.leftPhaseTime += dt * this.leftPhaseSpeedBoost * this.cycleSpeedMultiplier;
    const rawT = clamp(this.leftPhaseTime / this.leftPhaseDuration, 0, 1);

    switch (this.leftPhase) {
      case 'extending': {
        if (!this.leftIsWhiffExtend && this.leftPendingTarget !== null) {
          if (this.leftPendingTarget.isInHopper || this.leftPendingTarget.isGrabbed) {
            this.leftPendingTarget = null;
            this.leftIsWhiffExtend = true;
          } else {
            const dx = this.leftPendingTarget.body.position.x - this.leftReticleWorldPos.x;
            const dz = this.leftPendingTarget.body.position.z - this.leftReticleWorldPos.z;
            const leftTrackReach =
              this.leftPendingTarget.kind === 'ski_lift_chair'
                ? this.reachScanRadius + 2.65
                : this.reachScanRadius + 1.15;
            if (Math.hypot(dx, dz) <= leftTrackReach) {
              this.leftTargetTipYaw = this.computeLeftLocalTargetForEntity(
                this.leftPendingTarget,
                this.leftTargetTipPos,
              );
            }
          }
        }

        const ease = easeOutCubic(rawT);
        this.leftTipPos.lerpVectors(this.leftStartTipPos, this.leftTargetTipPos, ease);
        this.leftTipYaw = lerp(this.leftStartTipYaw, this.leftTargetTipYaw, ease);
        this.leftWristTilt = lerp(this.leftStartWristTilt, 0, ease);
        this.leftClawOpen = lerp(this.leftStartClawOpen, 1.0, clamp(rawT * 1.6, 0, 1));

        if (rawT >= 1) {
          this.enterLeftClamping();
        }
        break;
      }

      case 'clamping': {
        const ease = smoothstep(rawT);
        this.leftClawOpen = lerp(1.0, 0.08, ease);

        if (rawT >= 1) {
          if (this.leftHeldEntity !== null) {
            this.enterLeftLifting();
          } else {
            this.enterLeftReturning();
          }
        }
        break;
      }

      case 'lifting': {
        const ease = smoothstep(rawT);
        this.leftTipPos.lerpVectors(this.leftStartTipPos, this.leftTargetTipPos, ease);
        // Generous lift arc so held objects clear the left hopper wall cleanly
        this.leftTipPos.y += Math.sin(rawT * Math.PI) * 0.72;
        this.leftTipYaw = lerp(this.leftStartTipYaw, this.leftTargetTipYaw, ease);
        this.leftWristTilt = lerp(this.leftStartWristTilt, 0, ease);
        this.leftClawOpen = 0.08;

        if (rawT >= 1) {
          this.enterLeftDumping();
        }
        break;
      }

      case 'dumping': {
        if (this.leftHeldEntity === null) {
          this.enterLeftReturning();
          break;
        }

        if (this.leftDumpingAsBinShake) {
          const tipIn = smoothstep(clamp(rawT / 0.3, 0, 1));
          const tipOut = rawT > 0.8 ? smoothstep((rawT - 0.8) / 0.2) : 0;
          const shakeEnv =
            rawT > 0.26 && rawT < 0.82 ? Math.sin(((rawT - 0.26) / 0.56) * Math.PI) : 0;
          const shake = Math.sin(rawT * Math.PI * 10) * 0.14 * shakeEnv;

          this.leftTipPos.copy(this.leftTargetTipPos);
          this.leftTipPos.y += shake;
          this.leftTipYaw = 0;
          // +2.53 rad tips right-side claw inward (-X) over hopper!
          this.leftWristTilt = lerp(2.53 * tipIn, 0.0, tipOut);
          this.leftClawOpen = 0.08;

          if (!this.leftHasDumpedThisCycle && rawT >= 0.36) {
            this.leftHasDumpedThisCycle = true;
            this.performBinDump(this.leftHeldEntity);
          }

          if (rawT >= 1) {
            this.enterLeftReturning();
          }
        } else if (this.leftDumpingAsSuperHeavyFling) {
          const windUpT = smoothstep(clamp(rawT / 0.4, 0, 1));
          const whipT = rawT > 0.4 ? easeOutCubic((rawT - 0.4) / 0.6) : 0;

          this.leftTipPos.set(
            lerp(this.leftTargetTipPos.x, 2.5, whipT),
            this.leftTargetTipPos.y + 0.55 * windUpT - 0.45 * whipT,
            this.leftTargetTipPos.z - 0.65 * whipT,
          );
          this.leftTipYaw = lerp(0, 0.35, whipT);
          this.leftWristTilt = lerp(-0.25 * windUpT, 0.7, whipT);
          this.leftClawOpen =
            rawT > 0.44 ? lerp(0.08, 1.0, smoothstep((rawT - 0.44) / 0.22)) : 0.08;

          if (!this.leftHasDumpedThisCycle && rawT >= 0.46) {
            this.leftHasDumpedThisCycle = true;
            this.performLeftSuperHeavyFling(this.leftHeldEntity, false);
          }

          if (rawT >= 1) {
            this.enterLeftReturning();
          }
        } else {
          // Non-bin or already-emptied bin: tilt inward over hopper, open claws, drop straight in
          const tipT = smoothstep(clamp(rawT / 0.5, 0, 1));
          this.leftTipPos.copy(this.leftTargetTipPos);
          this.leftTipYaw = 0;
          this.leftWristTilt = lerp(0, 1.35, tipT);
          this.leftClawOpen =
            rawT > 0.4 ? lerp(0.08, 1.0, smoothstep((rawT - 0.4) / 0.35)) : 0.08;

          if (!this.leftHasDumpedThisCycle && rawT >= 0.48) {
            this.leftHasDumpedThisCycle = true;
            this.performLeftHopperDrop(this.leftHeldEntity);
          }

          if (rawT >= 1) {
            this.enterLeftReturning();
          }
        }
        break;
      }

      case 'returning': {
        this.getLeftIdleTipPos(this.tmpVecA);
        if (this.leftHeldEntity !== null || this.leftHasReleasedOnReturn) {
          const split = 0.64;
          if (rawT < split) {
            const subT = smoothstep(rawT / split);
            this.leftTipPos.lerpVectors(this.leftStartTipPos, this.leftSetDownTipPos, subT);
            this.leftTipPos.y += Math.sin(subT * Math.PI) * 0.65;
            this.leftWristTilt = lerp(this.leftStartWristTilt, 0, subT);
            this.leftTipYaw = lerp(this.leftStartTipYaw, 0, subT);
            this.leftClawOpen = 0.08;
          } else {
            if (!this.leftHasReleasedOnReturn && this.leftHeldEntity !== null) {
              this.leftHasReleasedOnReturn = true;
              this.releaseEmptiedBinOnLeftKerb(this.leftHeldEntity);
            }
            const subT = smoothstep((rawT - split) / (1 - split));
            this.leftTipPos.lerpVectors(this.leftSetDownTipPos, this.tmpVecA, subT);
            this.leftWristTilt = 0;
            this.leftTipYaw = 0;
            const jawOpenPeak = Math.sin(clamp(subT * 1.4, 0, 1) * Math.PI);
            this.leftClawOpen = lerp(0.16, 0.9, jawOpenPeak * (1 - subT * 0.5));
          }
        } else {
          const ease = smoothstep(rawT);
          this.leftTipPos.lerpVectors(this.leftStartTipPos, this.tmpVecA, ease);
          this.leftWristTilt = lerp(this.leftStartWristTilt, 0, ease);
          this.leftTipYaw = lerp(this.leftStartTipYaw, 0, ease);
          this.leftClawOpen = lerp(this.leftStartClawOpen, 0.16, ease);
        }

        if (rawT >= 1) {
          this.leftPhase = 'idle';
          this.leftPhaseTime = 0;
          this.leftPhaseSpeedBoost = 1;
          this.leftHasReleasedOnReturn = false;
          this.leftWristTilt = 0;
          this.leftTipYaw = 0;
          this.leftClawOpen = 0.16;
        }
        break;
      }
    }
  }

  private enterLeftClamping(): void {
    this.leftPhase = 'clamping';
    this.leftPhaseTime = 0;
    this.leftPhaseDuration = 0.18;
    this.leftPhaseSpeedBoost = 1;

    if (!this.leftIsWhiffExtend && this.leftPendingTarget !== null) {
      const entity = this.leftPendingTarget;
      if (!entity.isInHopper && !entity.isGrabbed) {
        // Ensure leftClawPivot is synced before checking grabAnchor distance
        this.updateLeftDocOckTentacle(0);
        this.truckRig.root.updateMatrixWorld(true);
        this.leftGrabAnchor.getWorldPosition(this.tmpVecA);
        const grabY = entity.body.position.y + (entity.grabOffsetY ?? 0);
        const dist = Math.hypot(
          entity.body.position.x - this.tmpVecA.x,
          grabY - this.tmpVecA.y,
          entity.body.position.z - this.tmpVecA.z,
        );
        const grabTier = Math.min(this.armTier, 3);
        const grabTol =
          entity.kind === 'ski_lift_chair'
            ? 4.8
            : this.isLargeHeavy(entity)
              ? 3.8
              : entity.mesh.userData?.chipperMaterial === 'wood'
                ? 2.9 + grabTier * 0.55
                : 1.55 + grabTier * 0.55;
        if (dist <= grabTol) {
          if (entity.kind === 'ski_lift_chair') {
            entity.isGrabbed = false;
            this.leftHeldEntity = null;
            this.leftOriginalFilter = null;
            this.callbacks.onSkiLiftGrabbed?.(entity);
          } else {
            this.grabLeftEntity(entity);
          }
        }
      }
    }
    this.leftPendingTarget = null;
  }

  private grabLeftEntity(entity: GrabbableEntity): void {
    this.leftHeldEntity = entity;
    this.leftOriginalFilter = {
      group: entity.body.collisionFilterGroup,
      mask: entity.body.collisionFilterMask,
    };

    this.tmpQuatA.set(
      entity.body.quaternion.x,
      entity.body.quaternion.y,
      entity.body.quaternion.z,
      entity.body.quaternion.w,
    );
    this.tmpEuler.setFromQuaternion(this.tmpQuatA, 'YXZ');
    const entityYaw = this.tmpEuler.y;

    this.leftGrabAnchor.getWorldQuaternion(this.tmpQuatB);
    this.tmpEuler.setFromQuaternion(this.tmpQuatB, 'YXZ');
    const clawYaw = this.tmpEuler.y;
    this.leftHeldLocalYaw = entityYaw - clawYaw;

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

    this.leftGrabAnchor.getWorldPosition(this.leftPrevGrabWorldPos);
    this.leftGrabWorldVel.set(0, 0, 0);
    this.leftHasPrevGrabPos = true;
  }

  private enterLeftLifting(): void {
    this.leftPhase = 'lifting';
    this.leftPhaseTime = 0;
    this.leftPhaseDuration = this.isLargeHeavy(this.leftHeldEntity) ? 0.74 : 0.68;
    this.leftPhaseSpeedBoost = 1;
    this.leftStartTipPos.copy(this.leftTipPos);
    this.leftStartTipYaw = this.leftTipYaw;
    this.leftStartWristTilt = this.leftWristTilt;
    this.leftTargetTipYaw = 0;

    if (this.isSuperHeavy(this.leftHeldEntity)) {
      this.leftTargetTipPos.set(0.55, 3.05, -0.15);
    } else {
      this.getLeftHopperDumpTarget(this.leftTargetTipPos);
    }
  }

  private enterLeftDumping(): void {
    this.leftPhase = 'dumping';
    this.leftPhaseTime = 0;
    this.leftPhaseSpeedBoost = 1;
    this.leftHasDumpedThisCycle = false;

    this.leftDumpingAsSuperHeavyFling = this.isSuperHeavy(this.leftHeldEntity);
    this.leftDumpingAsBinShake =
      !this.leftDumpingAsSuperHeavyFling &&
      this.leftHeldEntity !== null &&
      this.leftHeldEntity.isBin &&
      !this.leftHeldEntity.isEmptied;

    if (this.leftDumpingAsSuperHeavyFling) {
      this.leftPhaseDuration = 0.58;
    } else {
      this.leftPhaseDuration = this.leftDumpingAsBinShake ? 0.78 : 0.36;
    }
  }

  private enterLeftReturning(): void {
    this.leftPhase = 'returning';
    this.leftPhaseTime = 0;
    this.leftPhaseSpeedBoost = 1;
    this.leftHasReleasedOnReturn = false;
    this.leftStartTipPos.copy(this.leftTipPos);
    this.leftStartTipYaw = this.leftTipYaw;
    this.leftStartWristTilt = this.leftWristTilt;
    this.leftStartClawOpen = this.leftClawOpen;

    if (this.leftHeldEntity !== null) {
      this.leftPhaseDuration = 0.96;
      this.leftSetDownTipPos.set(2.25, -0.62, 0.0);
    } else {
      this.leftPhaseDuration = 0.46;
    }
  }

  private performLeftHopperDrop(entity: GrabbableEntity): void {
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
        entity.kind === 'patient' || entity.kind === 'stranded_skier'
          ? 'injured'
          : 'healthy',
      );
    } else {
      entity.mesh.visible = false;
    }

    const added =
      entity.kind === 'vehicle'
        ? Math.max(26, entity.hopperFillValue / this.hopperCapacityMultiplier)
        : Math.max(0, entity.hopperFillValue) / this.hopperCapacityMultiplier;
    const wasFull = this.hopperFill >= 100;
    this.hopperFill = clamp(this.hopperFill + added, 0, 100);
    this.compactedFloor = clamp(
      this.compactedFloor + added * COMPACTED_FLOOR_FRACTIONS[this.compactorTier],
      0,
      100,
    );
    this.nonBinItemsInHopper += 1;

    this.leftHeldEntity = null;
    this.leftOriginalFilter = null;

    entity.onHoppered?.();
    this.callbacks.onEntityHoppered?.(entity);
    this.callbacks.onTruckBounce?.(entity.kind === 'vehicle' ? 1.35 : 0.9);

    if (!wasFull && this.hopperFill >= 100) {
      this.callbacks.onHopperFull?.();
    }
  }

  private releaseEmptiedBinOnLeftKerb(entity: GrabbableEntity): void {
    this.restoreEntityPhysics(entity, this.leftOriginalFilter);
    entity.isGrabbed = false;

    const safeY = Math.max(entity.body.position.y, 0.56);
    entity.body.position.set(entity.body.position.x, safeY, entity.body.position.z);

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

    entity.body.velocity.set(
      this.truckBody.velocity.x * 0.25,
      -0.35,
      this.truckBody.velocity.z * 0.25,
    );
    entity.body.angularVelocity.set(0, 0, 0);

    this.leftHeldEntity = null;
    this.leftOriginalFilter = null;
    entity.onGrabEnd?.(false);
  }

  private performLeftSuperHeavyFling(entity: GrabbableEntity, isManualYeet: boolean): void {
    this.restoreEntityPhysics(entity, this.leftOriginalFilter);
    entity.isGrabbed = false;

    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    // Outward right side (+X) & forward (-Z)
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

    this.leftHeldEntity = null;
    this.leftOriginalFilter = null;
    this.leftClawOpen = 1.0;

    entity.onGrabEnd?.(true);
    this.callbacks.onYeet?.(entity, launchSpeed);
    this.callbacks.onTruckBounce?.(1.4);
  }

  private yeetLeftHeldEntity(): void {
    const entity = this.leftHeldEntity;
    if (entity === null) return;

    if (this.isLargeHeavy(entity)) {
      this.performLeftSuperHeavyFling(entity, true);
      this.enterLeftReturning();
      return;
    }

    this.restoreEntityPhysics(entity, this.leftOriginalFilter);
    entity.isGrabbed = false;

    // Outward right-kerb (+X) & slightly forward (-Z) direction in world space
    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    const rightDir = this.tmpVecA.set(1, 0, 0).applyQuaternion(this.tmpQuatA).normalize();
    const forwardDir = this.tmpVecB.set(0, 0, -1).applyQuaternion(this.tmpQuatA).normalize();

    const swingClamped = this.tmpVecC.copy(this.leftGrabWorldVel);
    if (swingClamped.length() > 10) {
      swingClamped.setLength(10);
    }

    const impulseMag = 15.0 + Math.random() * 3.0;
    const launchDir = new THREE.Vector3()
      .addScaledVector(rightDir, 0.78)
      .addScaledVector(forwardDir, 0.16)
      .add(new THREE.Vector3(0, 0.62, 0))
      .normalize();

    const vx = this.truckBody.velocity.x + swingClamped.x * 0.55 + launchDir.x * impulseMag;
    const vy = Math.max(
      4.5,
      this.truckBody.velocity.y + swingClamped.y * 0.45 + launchDir.y * impulseMag,
    );
    const vz = this.truckBody.velocity.z + swingClamped.z * 0.55 + launchDir.z * impulseMag;

    entity.body.velocity.set(vx, vy, vz);
    entity.body.angularVelocity.set(
      (Math.random() - 0.5) * 20 + (Math.random() > 0.5 ? 5 : -5),
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 20 + (Math.random() > 0.5 ? 5 : -5),
    );

    const launchSpeed = Math.hypot(vx, vy, vz);

    this.leftHeldEntity = null;
    this.leftOriginalFilter = null;
    this.leftClawOpen = 1.0;

    entity.onGrabEnd?.(true);
    this.callbacks.onYeet?.(entity, launchSpeed);
    this.callbacks.onTruckBounce?.(0.45);

    this.enterLeftReturning();
  }

  private syncLeftHeldEntityToClaw(): void {
    const entity = this.leftHeldEntity;
    if (entity === null) return;

    this.leftGrabAnchor.getWorldPosition(this.tmpVecA);
    this.leftGrabAnchor.getWorldQuaternion(this.tmpQuatA);

    this.tmpQuatB.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.leftHeldLocalYaw);
    this.tmpQuatA.multiply(this.tmpQuatB);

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

  private updateLeftGrabVelocity(dt: number): void {
    this.leftGrabAnchor.getWorldPosition(this.tmpVecA);
    if (this.leftHasPrevGrabPos) {
      const invDt = 1 / Math.max(dt, 0.001);
      const instVx = (this.tmpVecA.x - this.leftPrevGrabWorldPos.x) * invDt;
      const instVy = (this.tmpVecA.y - this.leftPrevGrabWorldPos.y) * invDt;
      const instVz = (this.tmpVecA.z - this.leftPrevGrabWorldPos.z) * invDt;
      const alpha = 0.45;
      this.leftGrabWorldVel.set(
        lerp(this.leftGrabWorldVel.x, instVx, alpha),
        lerp(this.leftGrabWorldVel.y, instVy, alpha),
        lerp(this.leftGrabWorldVel.z, instVz, alpha),
      );
    } else {
      this.leftHasPrevGrabPos = true;
    }
    this.leftPrevGrabWorldPos.copy(this.tmpVecA);
  }

  private updateLeftDocOckTentacle(dt: number): void {
    const rawBlend = this.multiArmDeployBlend;
    const deployBlend = smoothstep(rawBlend);
    const limbsVisible = this.isVisible && this.armTier >= 4 && rawBlend > 0.04;
    this.leftLimbGroup.visible = limbsVisible;

    const t = this.elapsed;
    // Circular mounting socket ring stays gently lit even when retracted into the hull!
    if (this.leftDocOckRingMats.length > 0) {
      const socketWave = 0.5 + 0.5 * Math.sin(t * 4.2 + 1.2);
      this.leftDocOckRingMats[0].emissiveIntensity =
        lerp(0.55, 1.35, deployBlend) + socketWave * lerp(0.2, 0.75, deployBlend);
    }
    if (!limbsVisible) {
      return;
    }

    const isSpiderOverride =
      this.leftPhase === 'idle' &&
      this.isQuadArmActive() &&
      (this.quadClimbing || this.quadSprintActive || this.quadJumpAnimTimer > 0);
    const targetIdle = this.leftPhase === 'idle' && !isSpiderOverride ? 1 : 0;
    const blendRate = dt > 0 ? Math.min(1, dt * 8) : 1;
    this.leftDocOckIdleBlend = lerp(this.leftDocOckIdleBlend, targetIdle, blendRate);

    // Shoulder mount origin in leftBaseGroup (right-side +X) local space
    const p0 = this.tmpVecA.set(0.1, 0.08, 0.15);

    const idleTip = this.tmpVecC;
    this.getLeftIdleTipPos(idleTip);

    if (isSpiderOverride) {
      this.computeSpiderLegLocalTip(1, false, this.tmpVecB);
    } else {
      this.tmpVecB.copy(this.leftTipPos);
    }

    // Pull tip smoothly inward into the circular mounting socket as deployBlend -> 0
    const p3 = this.tmpVecD.lerpVectors(this.tmpVecB, idleTip, this.leftDocOckIdleBlend);
    p3.lerpVectors(p0, p3, deployBlend);

    // Cubic Bezier S-curve arching high on the +X right side of the truck (scaled by deployBlend)
    const span = p0.distanceTo(p3);
    const archLift = Math.max(0.85, Math.min(2.6, span * 0.48)) * deployBlend;
    const swayZ = Math.sin(t * 2.4 + 1.3) * (0.18 + 0.22 * this.leftDocOckIdleBlend) * deployBlend;
    const swayY = Math.cos(t * 2.9 + 0.9) * (0.12 + 0.16 * this.leftDocOckIdleBlend) * deployBlend;

    const p1 = this.tmpVecE.set(
      lerp(p0.x, p3.x, 0.28) + 0.18 * deployBlend,
      Math.max(p0.y, p3.y) + archLift + swayY,
      lerp(p0.z, p3.z, 0.25) - 0.35 * deployBlend + swayZ,
    );

    const p2 = this.tmpVecF.set(
      lerp(p0.x, p3.x, 0.72) + 0.24 * deployBlend,
      lerp(p0.y, p3.y, 0.65) + archLift * 0.65 - swayY * 0.8,
      lerp(p0.z, p3.z, 0.75) + 0.32 * deployBlend - swayZ,
    );

    const segStart = this.tmpSegStart;
    const segEnd = this.tmpSegEnd;
    const segMid = this.tmpVecG;
    const segDir = this.tmpSegDir;
    const zAxis = this.tmpZAxis;
    const radialScale = Math.max(0.001, deployBlend);

    for (let i = 0; i < DOC_OCK_SEGMENTS; i++) {
      const u0 = i / DOC_OCK_SEGMENTS;
      const u1 = (i + 1) / DOC_OCK_SEGMENTS;
      this.evalCubicBezier(p0, p1, p2, p3, u0, segStart);
      this.evalCubicBezier(p0, p1, p2, p3, u1, segEnd);

      segMid.addVectors(segStart, segEnd).multiplyScalar(0.5);
      segDir.subVectors(segEnd, segStart);
      const rawLen = segDir.length();
      const segLen = Math.max(0.001, rawLen);
      if (rawLen > 1e-5) {
        segDir.multiplyScalar(1 / rawLen);
      } else {
        segDir.set(1, 0, 0);
      }

      const seg = this.leftDocOckSegments[i];
      seg.position.copy(segMid);
      this.tmpQuatA.setFromUnitVectors(zAxis, segDir);
      seg.quaternion.copy(this.tmpQuatA);
      seg.scale.set(radialScale, radialScale, Math.max(0.001, segLen / 0.86));
    }

    // Position, orient & telescope-scale right twin glowing pincer claw pivot
    this.leftClawPivot.position.copy(p3);
    this.leftClawPivot.scale.setScalar(radialScale);

    if (isSpiderOverride) {
      const spiderEuler = this.quadClimbing
        ? this.tmpEuler.set(0, Math.PI * 0.25, -Math.PI * 0.42, 'YXZ')
        : this.tmpEuler.set(0, 0, -Math.PI * 0.46, 'YXZ');
      this.tmpQuatA.setFromEuler(spiderEuler);
      const spAlpha = dt > 0 ? Math.min(1, dt * 16) : 1;
      this.leftClawPivot.quaternion.slerp(this.tmpQuatA, spAlpha);
    } else {
      const activeEuler = this.tmpEuler.set(0, this.leftTipYaw, this.leftWristTilt, 'YXZ');
      this.tmpQuatA.setFromEuler(activeEuler);

      const idleEuler = this.tmpEuler.set(
        Math.sin(t * 1.6 + 0.9) * 0.18,
        Math.cos(t * 1.4 + 0.5) * 0.28,
        -0.42 + Math.sin(t * 2.1 + 1.1) * 0.14,
        'YXZ',
      );
      this.tmpQuatB.setFromEuler(idleEuler);
      this.leftClawPivot.quaternion
        .copy(this.tmpQuatA)
        .slerp(this.tmpQuatB, this.leftDocOckIdleBlend);
    }

    // Animate twin pincer jaws symmetrically
    const idleFlex = 0.24 + 0.16 * Math.sin(t * 3.1 + 1.2);
    const effectiveOpen = isSpiderOverride
      ? 0.42
      : lerp(this.leftClawOpen, idleFlex, this.leftDocOckIdleBlend);
    const jawAngle = 0.62 * effectiveOpen;
    this.leftClawLeft.rotation.y = jawAngle;
    this.leftClawRight.rotation.y = -jawAngle;

    // Pulse neon-cyan central eye core & cyan/amber power rings
    const eyePulse = 0.5 + 0.5 * Math.sin(t * 6.0 + 1.4);
    const alertBoost = this.leftHeldEntity !== null || this.leftTargetedEntity !== null ? 0.8 : 0;
    this.leftEyeMat.emissiveIntensity = 1.75 + eyePulse * 0.95 + alertBoost;

    for (let r = 1; r < this.leftDocOckRingMats.length; r++) {
      const wave = 0.5 + 0.5 * Math.sin(t * 5.2 - r * 0.75 + 1.2);
      this.leftDocOckRingMats[r].emissiveIntensity = 1.2 + wave * 0.85 + alertBoost * 0.45;
    }
  }

  private updateLeftReticleVisuals(_dt: number): void {
    const showArm = this.isVisible && this.isDualArmActive();
    this.leftReticleGroup.visible = showArm && this.showRangeCircles;
    if (!showArm) {
      this.leftLockRingGroup.visible = false;
      return;
    }

    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2 + 0.8);
    const isFull =
      !this.woodChipperActive &&
      this.hopperFill >= 99.5 &&
      !this.isSuperHeavy(this.leftTargetedEntity) &&
      this.leftTargetedEntity?.kind !== 'ski_lift_chair';
    const hasTarget = this.leftTargetedEntity !== null;

    if (isFull) {
      this.tmpColor.copy(COLOR_ORANGE).lerp(COLOR_RED, pulse);
      this.leftReticleOuterMat.opacity = 0.74 + 0.2 * pulse;
      this.leftReticleAccentMat.opacity = 0.36 + 0.14 * pulse;
      this.leftReticleInnerMat.opacity = 0.025;
    } else if (hasTarget) {
      this.tmpColor.copy(COLOR_LIME).lerp(COLOR_GOLD, pulse);
      this.leftReticleOuterMat.opacity = 0.8 + 0.16 * pulse;
      this.leftReticleAccentMat.opacity = 0.4 + 0.16 * pulse;
      this.leftReticleInnerMat.opacity = 0.025;
    } else {
      this.tmpColor.copy(COLOR_CYAN);
      this.leftReticleOuterMat.opacity = 0.58 + 0.16 * pulse;
      this.leftReticleAccentMat.opacity = 0.28 + 0.1 * pulse;
      this.leftReticleInnerMat.opacity = 0.02;
    }

    this.leftReticleOuterMat.color.copy(this.tmpColor);
    this.leftReticleAccentMat.color.copy(this.tmpColor);
    this.leftReticleInnerMat.color.copy(this.tmpColor);

    const scalePulse = hasTarget
      ? 1 + 0.03 * Math.sin(this.elapsed * 7 + 0.6)
      : 1 + 0.015 * Math.sin(this.elapsed * 3 + 0.6);
    const finalScale = this.currentReticleScale * scalePulse;
    this.leftReticleGroup.scale.set(finalScale, 1, finalScale);

    if (this.leftTargetedEntity !== null && this.leftHeldEntity === null) {
      this.leftLockRingGroup.visible = true;
      const lockY =
        this.leftTargetedEntity.kind === 'ski_lift_chair'
          ? Math.max(this.leftReticleWorldPos.y + 0.02, this.leftTargetedEntity.body.position.y - 1.1)
          : this.leftReticleWorldPos.y + 0.02;
      this.leftLockRingGroup.position.set(
        this.leftTargetedEntity.body.position.x,
        lockY,
        this.leftTargetedEntity.body.position.z,
      );
      const lockBase = this.isLargeHeavy(this.leftTargetedEntity) ? 2.2 : 1.0;
      const lockPulse = lockBase * (1 + 0.1 * Math.sin(this.elapsed * 9 + 0.5));
      this.leftLockRingGroup.scale.set(lockPulse, 1, lockPulse);
      this.leftLockRingGroup.rotation.y = this.elapsed * 2.2;
      this.leftLockRingMat.color.copy(isFull ? COLOR_RED : this.tmpColor);
    } else {
      this.leftLockRingGroup.visible = false;
    }
  }

  // =========================================================================
  // Tier 5 Quad Servo-Tendrils: Spider Mobility (Jump, Sprint, Wall Climbing)
  // =========================================================================

  private computeSpiderLegLocalTip(
    side: -1 | 1,
    isRear: boolean,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    // side === -1 (left arms) have baseGroup.rotation.y = Math.PI -> local +Z is truck forward (-Z world)
    // side === +1 (right arms) have baseGroup.rotation.y = 0      -> local -Z is truck forward (-Z world)
    const fwdZSign = side < 0 ? 1 : -1;

    if (this.quadJumpAnimTimer > 0) {
      // Snappy downward tentacle spring-push impulse off the asphalt!
      const p = clamp(this.quadJumpAnimTimer / 0.42, 0, 1);
      const push = Math.sin(p * Math.PI);
      out.set(
        1.75 + push * 0.55,
        lerp(0.85, -1.35, push),
        fwdZSign * (isRear ? -0.35 : 0.35),
      );
      return out;
    }

    if (this.quadClimbing) {
      // Truck is pitched ~72 deg nose-UP so underside (-Y local) faces the wall & forward (-Z truck) points UP the wall!
      // Alternating 4-arm hand-over-hand spider climb gripping the wall surface beside the wheels
      const phaseOffset = isRear
        ? side < 0
          ? Math.PI * 0.5
          : Math.PI * 1.5
        : side < 0
          ? 0
          : Math.PI;
      const c = this.quadClimbPhase + phaseOffset;
      const climbStride = Math.sin(c);
      const liftOffWall = Math.max(0, Math.cos(c));
      out.set(
        1.45 + liftOffWall * 0.35,
        -1.15 + liftOffWall * 0.72,
        fwdZSign * ((isRear ? -0.15 : 0.48) + climbStride * 1.35),
      );
      return out;
    }

    if (this.quadSprintActive) {
      // Diagonal-pair 4-legged spider-gallop scuttle touching the road alongside the truck
      const phaseOffset =
        (side < 0 && !isRear) || (side > 0 && isRear) ? 0 : Math.PI;
      const cycle = this.quadSprintPhase + phaseOffset;
      const stride = Math.sin(cycle);
      const lift = Math.max(0, Math.cos(cycle));
      out.set(
        1.85 + lift * 0.38,
        -1.22 + lift * 0.92,
        fwdZSign * ((isRear ? -0.25 : 0.35) + stride * 1.15),
      );
      return out;
    }

    // Coiled rear guard idle pose
    const t = this.elapsed;
    const phase = side < 0 ? 2.1 : 3.4;
    out.set(
      1.18 + Math.sin(t * 1.8 + phase) * 0.24,
      1.55 + Math.cos(t * 2.1 + phase) * 0.22,
      fwdZSign * (-0.28 + Math.sin(t * 1.4 + phase) * 0.32),
    );
    return out;
  }

  private updateRearDocOckArm(arm: RearDocOckArm, dt: number): void {
    const rawBlend = this.multiArmDeployBlend;
    const deployBlend = smoothstep(rawBlend);
    const limbsVisible = this.isVisible && this.armTier >= 5 && rawBlend > 0.04;
    arm.limbGroup.visible = limbsVisible;

    const t = this.elapsed;
    const swayPhase = arm.side < 0 ? 1.8 : 4.2;
    if (arm.ringMats.length > 0) {
      const socketWave = 0.5 + 0.5 * Math.sin(t * 4.0 + swayPhase);
      arm.ringMats[0].emissiveIntensity =
        lerp(0.55, 1.35, deployBlend) + socketWave * lerp(0.2, 0.7, deployBlend);
    }
    if (!limbsVisible) {
      return;
    }

    const p0 = this.tmpVecA.set(0.1, 0.04, 0);

    this.computeSpiderLegLocalTip(arm.side, true, this.tmpVecB);
    const blend = dt > 0 ? Math.min(1, dt * 14) : 1;
    arm.tipPos.lerp(this.tmpVecB, blend);
    const p3 = this.tmpVecD.lerpVectors(p0, arm.tipPos, deployBlend);

    const isAction = this.quadClimbing || this.quadSprintActive || this.quadJumpAnimTimer > 0;
    const span = p0.distanceTo(p3);
    const archLift =
      (isAction
        ? Math.max(0.7, Math.min(2.1, span * 0.42))
        : Math.max(0.95, Math.min(2.3, span * 0.5))) * deployBlend;
    const swayZ = Math.sin(t * 2.3 + swayPhase) * (isAction ? 0.08 : 0.24) * deployBlend;
    const swayY = Math.cos(t * 2.7 + swayPhase) * (isAction ? 0.06 : 0.16) * deployBlend;

    const p1 = this.tmpVecE.set(
      lerp(p0.x, p3.x, 0.3) + 0.22 * deployBlend,
      Math.max(p0.y, p3.y) + archLift + swayY,
      lerp(p0.z, p3.z, 0.28) + swayZ,
    );
    const p2 = this.tmpVecF.set(
      lerp(p0.x, p3.x, 0.72) + 0.25 * deployBlend,
      lerp(p0.y, p3.y, 0.65) + archLift * 0.62 - swayY * 0.7,
      lerp(p0.z, p3.z, 0.74) - swayZ,
    );

    const segStart = this.tmpSegStart;
    const segEnd = this.tmpSegEnd;
    const segMid = this.tmpVecG;
    const segDir = this.tmpSegDir;
    const zAxis = this.tmpZAxis;
    const radialScale = Math.max(0.001, deployBlend);

    for (let i = 0; i < DOC_OCK_SEGMENTS; i++) {
      const u0 = i / DOC_OCK_SEGMENTS;
      const u1 = (i + 1) / DOC_OCK_SEGMENTS;
      this.evalCubicBezier(p0, p1, p2, p3, u0, segStart);
      this.evalCubicBezier(p0, p1, p2, p3, u1, segEnd);

      segMid.addVectors(segStart, segEnd).multiplyScalar(0.5);
      segDir.subVectors(segEnd, segStart);
      const rawLen = segDir.length();
      const segLen = Math.max(0.001, rawLen);
      if (rawLen > 1e-5) {
        segDir.multiplyScalar(1 / rawLen);
      } else {
        segDir.set(1, 0, 0);
      }

      const seg = arm.segments[i];
      seg.position.copy(segMid);
      this.tmpQuatA.setFromUnitVectors(zAxis, segDir);
      seg.quaternion.copy(this.tmpQuatA);
      seg.scale.set(radialScale, radialScale, Math.max(0.001, segLen / 0.84));
    }

    arm.head.position.copy(p3);
    arm.head.scale.setScalar(radialScale);
    if (this.quadClimbing) {
      this.tmpEuler.set(0, arm.side < 0 ? -Math.PI * 0.25 : Math.PI * 0.25, -Math.PI * 0.42, 'YXZ');
    } else if (this.quadSprintActive || this.quadJumpAnimTimer > 0) {
      this.tmpEuler.set(0, 0, -Math.PI * 0.46, 'YXZ');
    } else {
      this.tmpEuler.set(
        Math.sin(t * 1.5 + swayPhase) * 0.16,
        Math.cos(t * 1.3 + swayPhase) * 0.28,
        -0.38 + Math.sin(t * 2.0 + swayPhase) * 0.14,
        'YXZ',
      );
    }
    this.tmpQuatA.setFromEuler(this.tmpEuler);
    arm.head.quaternion.slerp(this.tmpQuatA, dt > 0 ? Math.min(1, dt * 14) : 1);

    const openAmt = isAction
      ? 0.44 + 0.16 * Math.sin(t * 12 + swayPhase)
      : 0.24 + 0.15 * Math.sin(t * 2.8 + swayPhase);
    const prongAngle = lerp(-0.18, 0.6, openAmt);
    for (let p = 0; p < arm.prongs.length; p++) {
      arm.prongs[p].rotation.z = prongAngle;
    }

    const pulse = 0.5 + 0.5 * Math.sin(t * (isAction ? 11.0 : 5.2) + swayPhase);
    arm.eyeMat.emissiveIntensity = 1.65 + pulse * 0.9 + (isAction ? 0.7 : 0);
    for (let r = 1; r < arm.ringMats.length; r++) {
      const wave = 0.5 + 0.5 * Math.sin(t * 5.0 - r * 0.75 + swayPhase);
      arm.ringMats[r].emissiveIntensity = 1.15 + wave * 0.8 + (isAction ? 0.5 : 0);
    }
  }

  private isTruckGrounded(): boolean {
    if (this.physicsWorld) {
      const contacts = this.physicsWorld.contacts;
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        if (c.bi === this.truckBody && c.ni.y < -0.35) return true;
        if (c.bj === this.truckBody && c.ni.y > 0.35) return true;
      }
    }
    return this.truckBody.position.y <= 1.55 && Math.abs(this.truckBody.velocity.y) < 2.2;
  }

  /**
   * Probes COLLISION_GROUPS.STATIC CANNON.Box walls/buildings/hangars/mesas ahead of the truck
   * using TWO probes along -wallNormal (3.4m ahead):
   * - lower-bumper probe (y = truckPos.y - 0.4)
   * - upper-cab probe (y = truckPos.y + 1.8)
   * Returns exact horizontal outward wall normal (pointing from wall -> truck) and wallTopY.
   */
  private detectTallWallAhead(
    probeDirX: number,
    probeDirZ: number,
  ): {
    hit: boolean;
    lowerHit: boolean;
    upperHit: boolean;
    wallNx: number;
    wallNz: number;
    wallTopY: number;
  } {
    const empty = {
      hit: false,
      lowerHit: false,
      upperHit: false,
      wallNx: 0,
      wallNz: 1,
      wallTopY: 0,
    };
    if (!this.physicsWorld) return empty;

    const truckX = this.truckBody.position.x;
    const truckY = this.truckBody.position.y;
    const truckZ = this.truckBody.position.z;
    const bodies = this.physicsWorld.bodies;

    const probeInsideBox = (
      wx: number,
      wy: number,
      wz: number,
      he: CANNON.Vec3,
      padXZ: number,
      padTopY: number,
    ): boolean => {
      this.tmpWallLocal
        .set(wx - this.tmpWallPos.x, wy - this.tmpWallPos.y, wz - this.tmpWallPos.z)
        .applyQuaternion(this.tmpWallQuatInv);
      return (
        Math.abs(this.tmpWallLocal.x) <= he.x + padXZ &&
        Math.abs(this.tmpWallLocal.z) <= he.z + padXZ &&
        this.tmpWallLocal.y >= -he.y - 0.6 &&
        this.tmpWallLocal.y <= he.y + padTopY
      );
    };

    for (let b = 0; b < bodies.length; b++) {
      const body = bodies[b];
      if (body === this.truckBody) continue;
      if ((body.collisionFilterGroup & COLLISION_GROUPS.STATIC) === 0) continue;

      for (let s = 0; s < body.shapes.length; s++) {
        const shape = body.shapes[s];
        if (!(shape instanceof CANNON.Box)) continue;

        const he = shape.halfExtents;
        const fullHeight = he.y * 2;
        // Exclude ground planes & low kerbs (< 1.4m tall)
        if (fullHeight < 1.4) continue;
        if (he.x > 40 && he.z > 40 && he.y < 1.5) continue;

        // Compute world transform of this box shape
        this.tmpWallQuat.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w,
        );
        const offset = body.shapeOffsets[s];
        if (offset) {
          this.tmpWallShapeOffset
            .set(offset.x, offset.y, offset.z)
            .applyQuaternion(this.tmpWallQuat);
        } else {
          this.tmpWallShapeOffset.set(0, 0, 0);
        }
        this.tmpWallPos.set(
          body.position.x + this.tmpWallShapeOffset.x,
          body.position.y + this.tmpWallShapeOffset.y,
          body.position.z + this.tmpWallShapeOffset.z,
        );

        const shapeOrient = body.shapeOrientations[s];
        if (shapeOrient) {
          this.tmpWallShapeQuat.set(
            shapeOrient.x,
            shapeOrient.y,
            shapeOrient.z,
            shapeOrient.w,
          );
          this.tmpWallQuat.multiply(this.tmpWallShapeQuat);
        }

        // Skip roofs / floors we are already sitting on top of
        const wallTopY = this.tmpWallPos.y + he.y;
        if (wallTopY <= truckY - 0.55) continue;

        // Quick horizontal bounding-radius rejection
        const maxRad = Math.hypot(he.x, he.z) + 4.8;
        const dxCenter = truckX + probeDirX * 2.8 - this.tmpWallPos.x;
        const dzCenter = truckZ + probeDirZ * 2.8 - this.tmpWallPos.z;
        if (dxCenter * dxCenter + dzCenter * dzCenter > maxRad * maxRad) continue;

        this.tmpWallQuatInv.copy(this.tmpWallQuat).invert();

        // Compute outward horizontal wall normal (wall -> truck) from closest vertical face
        this.tmpWallLocal
          .set(
            truckX - this.tmpWallPos.x,
            truckY - this.tmpWallPos.y,
            truckZ - this.tmpWallPos.z,
          )
          .applyQuaternion(this.tmpWallQuatInv);
        const penX = Math.abs(this.tmpWallLocal.x) - he.x;
        const penZ = Math.abs(this.tmpWallLocal.z) - he.z;
        if (penX >= penZ) {
          this.tmpWallNormal.set(this.tmpWallLocal.x >= 0 ? 1 : -1, 0, 0);
        } else {
          this.tmpWallNormal.set(0, 0, this.tmpWallLocal.z >= 0 ? 1 : -1);
        }
        this.tmpWallNormal.applyQuaternion(this.tmpWallQuat);
        this.tmpWallNormal.y = 0;
        const nLen = Math.hypot(this.tmpWallNormal.x, this.tmpWallNormal.z);
        if (nLen < 1e-4) continue;
        const wallNx = this.tmpWallNormal.x / nLen;
        const wallNz = this.tmpWallNormal.z / nLen;

        // Must be driving toward this vertical face
        if (wallNx * probeDirX + wallNz * probeDirZ > -0.2) continue;

        const intoX = -wallNx;
        const intoZ = -wallNz;

        // Lower-bumper probe (y = truckPos.y - 0.4) at 2.4m & 3.4m ahead along -wallNormal
        const lowerHit =
          probeInsideBox(
            truckX + intoX * 3.4,
            truckY - 0.4,
            truckZ + intoZ * 3.4,
            he,
            0.7,
            0.2,
          ) ||
          probeInsideBox(
            truckX + intoX * 2.4,
            truckY - 0.4,
            truckZ + intoZ * 2.4,
            he,
            0.7,
            0.2,
          ) ||
          probeInsideBox(
            truckX + intoX * 3.4,
            truckY + 0.15,
            truckZ + intoZ * 3.4,
            he,
            0.7,
            0.2,
          );

        // Upper-cab probe (y = truckPos.y + 1.8) at 3.4m ahead along -wallNormal
        const upperHit =
          probeInsideBox(
            truckX + intoX * 3.4,
            truckY + 1.8,
            truckZ + intoZ * 3.4,
            he,
            0.7,
            0.0,
          ) ||
          probeInsideBox(
            truckX + intoX * 2.4,
            truckY + 1.8,
            truckZ + intoZ * 2.4,
            he,
            0.7,
            0.0,
          );

        if (lowerHit || (this.quadClimbing && upperHit)) {
          return {
            hit: true,
            lowerHit,
            upperHit,
            wallNx,
            wallNz,
            wallTopY,
          };
        }
      }
    }

    return empty;
  }

  private applyWallClimbOrientation(targetPitchRad: number, slerpRate: number, dt: number): void {
    // Truck local -Z faces -wallNormal = (-wallNx, 0, -wallNz) => yaw = atan2(wallNx, wallNz)
    // Positive local X pitch (+1.22 rad ~ 70-72 deg) lifts the nose UP so underside & wheels face the wall!
    const faceYaw = Math.atan2(this.quadClimbWallNormalX, this.quadClimbWallNormalZ);
    this.tmpEuler.set(targetPitchRad, faceYaw, 0, 'YXZ');
    this.tmpQuatB.setFromEuler(this.tmpEuler);

    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    this.tmpQuatA.slerp(this.tmpQuatB, Math.min(1, dt * slerpRate));

    this.truckBody.quaternion.set(
      this.tmpQuatA.x,
      this.tmpQuatA.y,
      this.tmpQuatA.z,
      this.tmpQuatA.w,
    );
    this.truckBody.angularVelocity.set(0, 0, 0);

    // Immediately sync visual rig root so chassis & tentacles stay rock-solid with zero wobble
    this.truckRig.root.quaternion.copy(this.tmpQuatA);
    this.tmpVecC.set(0, -TRUCK_BODY_CENTER_Y, 0).applyQuaternion(this.tmpQuatA);
    this.truckRig.root.position.set(
      this.truckBody.position.x + this.tmpVecC.x,
      this.truckBody.position.y + this.tmpVecC.y,
      this.truckBody.position.z + this.tmpVecC.z,
    );
  }

  private updateQuadSpiderMobility(dt: number, input: TruckInputState): void {
    this.tmpQuatA.set(
      this.truckBody.quaternion.x,
      this.truckBody.quaternion.y,
      this.truckBody.quaternion.z,
      this.truckBody.quaternion.w,
    );
    this.tmpVecA.set(0, 0, -1).applyQuaternion(this.tmpQuatA);
    const horizLen = Math.hypot(this.tmpVecA.x, this.tmpVecA.z);
    const fwdX = horizLen > 1e-4 ? this.tmpVecA.x / horizLen : 0;
    const fwdZ = horizLen > 1e-4 ? this.tmpVecA.z / horizLen : -1;

    const grounded = this.isTruckGrounded();

    // 1. Quad Spider Jump (J / Alt / Gamepad RB)
    if (input.quadJumpPressed && this.quadJumpCooldown <= 0 && (grounded || this.quadClimbing)) {
      this.truckBody.velocity.y = Math.max(this.truckBody.velocity.y, 13.8);
      this.quadJumpAnimTimer = 0.42;
      this.quadJumpCooldown = 1.35;
      this.quadClimbing = false;
      this.quadSprintActive = false;
      this.quadCrestTimer = 0;
      this.callbacks.onQuadJump?.();
      this.callbacks.onTruckBounce?.(1.1);
      return;
    }

    // 2a. Rooftop Cresting Maneuver (0.65s): smoothly level pitch 72 deg -> 0 deg & roll right onto the roof!
    if (this.quadCrestTimer > 0) {
      if (input.throttle < -0.25) {
        this.quadCrestTimer = 0;
        this.quadClimbing = false;
      } else {
        this.quadCrestTimer = Math.max(0, this.quadCrestTimer - dt);
        this.quadClimbing = this.quadCrestTimer > 0;
        this.quadSprintActive = false;
        this.quadClimbPhase += dt * 10.0;

        this.applyWallClimbOrientation(0, 9.0, dt);

        const intoX = -this.quadClimbWallNormalX;
        const intoZ = -this.quadClimbWallNormalZ;
        const roofCenterY = this.quadClimbWallTopY + TRUCK_BODY_CENTER_Y;
        const riseNeeded = roofCenterY - this.truckBody.position.y;
        const crestVy =
          riseNeeded > 0.08
            ? Math.min(9.5, Math.max(2.5, riseNeeded * 5.0 + 2.5))
            : 2.5;
        this.truckBody.velocity.set(intoX * 8.5, crestVy, intoZ * 8.5);
        return;
      }
    }

    // 2b. Vertical Wall Climbing (drive nose into tall wall with throttle > 0.25)
    if (input.throttle > 0.25 && this.physicsWorld) {
      const probeDirX = this.quadClimbing ? -this.quadClimbWallNormalX : fwdX;
      const probeDirZ = this.quadClimbing ? -this.quadClimbWallNormalZ : fwdZ;
      const wall = this.detectTallWallAhead(probeDirX, probeDirZ);

      if (wall.hit) {
        this.quadClimbWallNormalX = wall.wallNx;
        this.quadClimbWallNormalZ = wall.wallNz;
        this.quadClimbWallTopY = wall.wallTopY;

        // Moment upper-cab probe clears wall top (or truck reaches wallTopY - 0.35), crest onto rooftop!
        if (
          this.quadClimbing &&
          (!wall.upperHit || this.truckBody.position.y >= wall.wallTopY - 0.35)
        ) {
          this.quadCrestTimer = 0.65;
          this.quadSprintActive = false;
          this.applyWallClimbOrientation(0, 9.0, dt);
          const intoX = -wall.wallNx;
          const intoZ = -wall.wallNz;
          const riseNeeded = wall.wallTopY + TRUCK_BODY_CENTER_Y - this.truckBody.position.y;
          const crestVy =
            riseNeeded > 0.08
              ? Math.min(9.5, Math.max(2.5, riseNeeded * 5.0 + 2.5))
              : 2.5;
          this.truckBody.velocity.set(intoX * 8.5, crestVy, intoZ * 8.5);
          return;
        }

        this.quadClimbing = true;
        this.quadSprintActive = false;
        this.quadClimbPhase += dt * 9.0;

        // Angle truck nose-UP (+1.22 rad ~ 70-72 deg) facing -wallNormal so wheels press against the wall!
        this.applyWallClimbOrientation(1.22, 9.5, dt);

        // Cancel downward gravity & climb smoothly upward while clinging lightly into the wall face
        this.truckBody.velocity.set(-wall.wallNx * 2.4, 9.4, -wall.wallNz * 2.4);
        return;
      } else if (
        this.quadClimbing &&
        this.truckBody.position.y >= this.quadClimbWallTopY - 2.0
      ) {
        // Just cleared the top lip between frames: kick into Rooftop Cresting instead of stalling!
        this.quadCrestTimer = 0.65;
        this.quadSprintActive = false;
        this.applyWallClimbOrientation(0, 9.0, dt);
        const intoX = -this.quadClimbWallNormalX;
        const intoZ = -this.quadClimbWallNormalZ;
        this.truckBody.velocity.set(intoX * 8.5, 2.5, intoZ * 8.5);
        return;
      }
    }
    this.quadClimbing = false;

    // 3. All-Fours Spider Sprint (Boost while grounded)
    if (input.boost && grounded) {
      this.quadSprintActive = true;
      this.quadSprintPhase += dt * 14.0;

      const curFwd = this.truckBody.velocity.x * fwdX + this.truckBody.velocity.z * fwdZ;
      const maxSpiderSpeed = 38.0;
      if (curFwd < maxSpiderSpeed) {
        const addSpeed = Math.min(12.0 * dt, maxSpiderSpeed - curFwd);
        this.truckBody.velocity.x += fwdX * addSpeed;
        this.truckBody.velocity.z += fwdZ * addSpeed;
      }
    } else {
      this.quadSprintActive = false;
    }
  }

  // =========================================================================
  // Primary Servo-Tendril Beam Upgrades (Graviton Tractor & Solar-Lance Melter)
  // =========================================================================

  private computeBeamAimTarget(
    input: TruckInputState,
    grabbables: GrabbableEntity[],
    camera?: THREE.Camera,
  ): void {
    const canUseBeam =
      this.isVisible &&
      this.armTier >= 3 &&
      this.beamMode !== 'none' &&
      this.skiLiftRideAnchor === null &&
      Boolean(input.armBeamAimHeld || input.armBeamFireHeld);

    if (!canUseBeam) {
      this.beamAiming = false;
      this.beamFiring = false;
      return;
    }

    this.beamAiming = true;
    this.beamFiring = Boolean(input.armBeamFireHeld);

    const truckX = this.truckBody.position.x;
    const truckY = this.truckBody.position.y;
    const truckZ = this.truckBody.position.z;

    if (camera) {
      camera.getWorldPosition(this.tmpBeamOrigin);
      camera.getWorldDirection(this.tmpBeamDir).normalize();
    } else {
      this.tmpQuatA.set(
        this.truckBody.quaternion.x,
        this.truckBody.quaternion.y,
        this.truckBody.quaternion.z,
        this.truckBody.quaternion.w,
      );
      this.tmpBeamOrigin.set(truckX, truckY + 1.8, truckZ);
      this.tmpBeamDir.set(0, -0.08, -1).applyQuaternion(this.tmpQuatA).normalize();
    }

    // Project truck center along camera forward ray so reticle ALWAYS lands 6..32m ahead of truck (never behind!)
    const truckRayProj =
      (truckX - this.tmpBeamOrigin.x) * this.tmpBeamDir.x +
      (truckY - this.tmpBeamOrigin.y) * this.tmpBeamDir.y +
      (truckZ - this.tmpBeamOrigin.z) * this.tmpBeamDir.z;
    const minT = Math.max(4.0, truckRayProj + 6.0);
    const maxT = Math.max(minT + 1.0, truckRayProj + 32.0);
    const defaultT = clamp(truckRayProj + 22.0, minT, maxT);
    const groundY = 0.35;

    // Intersect camera forward ray with ground plane y = 0.35, clamped 6..32m ahead of truck
    let targetT = defaultT;
    if (this.tmpBeamDir.y < -0.015) {
      const hitT = (groundY - this.tmpBeamOrigin.y) / this.tmpBeamDir.y;
      targetT = clamp(hitT, minT, maxT);
    }
    this.beamTargetPos
      .copy(this.tmpBeamOrigin)
      .addScaledVector(this.tmpBeamDir, targetT);
    this.beamTargetPos.y = Math.max(groundY, this.beamTargetPos.y);

    // Intersect nearest grabbable along camera forward ray within 34m of the truck (never behind!)
    let bestEntity: GrabbableEntity | null = null;
    let bestProj = Infinity;
    for (let i = 0; i < grabbables.length; i++) {
      const entity = grabbables[i];
      if (entity.isInHopper || entity.isGrabbed) continue;

      const ex = entity.body.position.x;
      const ey = Math.max(groundY, entity.body.position.y + (entity.grabOffsetY ?? 0));
      const ez = entity.body.position.z;

      const distFromTruck = Math.hypot(ex - truckX, ey - truckY, ez - truckZ);
      if (distFromTruck > 34.0) continue;

      const rx = ex - this.tmpBeamOrigin.x;
      const ry = ey - this.tmpBeamOrigin.y;
      const rz = ez - this.tmpBeamOrigin.z;
      const proj = rx * this.tmpBeamDir.x + ry * this.tmpBeamDir.y + rz * this.tmpBeamDir.z;
      if (proj < Math.max(2.0, truckRayProj + 1.5) || proj > maxT + 2.0) continue;

      const px = rx - this.tmpBeamDir.x * proj;
      const py = ry - this.tmpBeamDir.y * proj;
      const pz = rz - this.tmpBeamDir.z * proj;
      const perpDist = Math.hypot(px, py, pz);
      const snapRadius =
        entity.kind === 'vehicle' || entity.kind === 'house_chunk' ? 3.2 : 2.55;
      if (perpDist <= snapRadius && proj < bestProj) {
        bestProj = proj;
        bestEntity = entity;
      }
    }

    if (bestEntity !== null) {
      this.beamTargetPos.set(
        bestEntity.body.position.x,
        Math.max(groundY, bestEntity.body.position.y + (bestEntity.grabOffsetY ?? 0)),
        bestEntity.body.position.z,
      );
    }
  }

  private distancePointToSegment(
    px: number,
    py: number,
    pz: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): number {
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const lenSq = abx * abx + aby * aby + abz * abz;
    if (lenSq < 1e-6) {
      return Math.hypot(px - ax, py - ay, pz - az);
    }
    const t = clamp(
      ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq,
      0,
      1,
    );
    return Math.hypot(px - (ax + abx * t), py - (ay + aby * t), pz - (az + abz * t));
  }

  private autoLoadEntityIntoHopper(entity: GrabbableEntity): void {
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
        entity.kind === 'patient' || entity.kind === 'stranded_skier'
          ? 'injured'
          : 'healthy',
      );
    } else {
      entity.mesh.visible = false;
    }

    const added =
      entity.kind === 'vehicle'
        ? Math.max(26, entity.hopperFillValue / this.hopperCapacityMultiplier)
        : Math.max(0, entity.hopperFillValue) / this.hopperCapacityMultiplier;
    const wasFull = this.hopperFill >= 100;
    this.hopperFill = clamp(this.hopperFill + added, 0, 100);
    this.compactedFloor = clamp(
      this.compactedFloor + added * COMPACTED_FLOOR_FRACTIONS[this.compactorTier],
      0,
      100,
    );
    this.nonBinItemsInHopper += 1;

    entity.onHoppered?.();
    this.callbacks.onEntityHoppered?.(entity);
    this.callbacks.onTruckBounce?.(entity.kind === 'vehicle' ? 1.25 : 0.75);

    if (!wasFull && this.hopperFill >= 100) {
      this.callbacks.onHopperFull?.();
    }
  }

  private updateBeamEffectsAndVisuals(dt: number, grabbables: GrabbableEntity[]): void {
    const isTractor = this.beamMode === 'tractor';
    const isLaser = this.beamMode === 'laser';

    // Update 3D Beam Targeting Reticle
    this.beamReticleGroup.visible = true;
    this.beamReticleGroup.position.set(
      this.beamTargetPos.x,
      Math.max(0.08, this.beamTargetPos.y),
      this.beamTargetPos.z,
    );
    this.beamReticleRingMat.color.copy(isTractor ? LED_TRACTOR_COLOR : LED_LASER_COLOR);
    this.beamReticleCrossMat.color.setHex(isTractor ? 0xa7ffeb : 0xffe066);
    this.beamReticleSpinGroup.rotation.y = this.elapsed * (isLaser ? 4.8 : 2.2);
    const retPulse = 1.0 + Math.sin(this.elapsed * (this.beamFiring ? 16 : 6)) * 0.1;
    const retScale = (this.beamFiring ? 1.15 : 0.95) * retPulse;
    this.beamReticleGroup.scale.set(retScale, 1, retScale);
    this.beamReticleHalo.scale.setScalar(0.85 + 0.25 * Math.sin(this.elapsed * 10));

    if (!this.beamFiring) {
      this.endSolarLanceScorchIfNeeded();
      this.tractorBeamGroup.visible = false;
      this.laserBeamGroup.visible = false;
      this.laserImpactGroup.visible = false;
      return;
    }

    // Emitter world position right at the primary Doc-Ock claw tip
    this.docOckEmitterAnchor.getWorldPosition(this.beamEmitterWorldPos);
    const beamDist = Math.max(0.5, this.beamEmitterWorldPos.distanceTo(this.beamTargetPos));

    if (isTractor) {
      this.endSolarLanceScorchIfNeeded();
      this.laserBeamGroup.visible = false;
      this.laserImpactGroup.visible = false;

      // Render luminous cyan-emerald Graviton Tractor Beam cone
      this.tractorBeamGroup.visible = true;
      this.tractorBeamGroup.position.copy(this.beamEmitterWorldPos);
      this.tractorBeamGroup.lookAt(this.beamTargetPos);
      this.tractorBeamGroup.scale.set(1, 1, beamDist);
      this.tractorOuterMat.opacity = 0.28 + 0.1 * Math.sin(this.elapsed * 14);
      this.tractorInnerMat.opacity = 0.48 + 0.14 * Math.cos(this.elapsed * 18);

      // Animate suction rings streaming back from target -> claw
      for (let i = 0; i < this.tractorRings.length; i++) {
        const ring = this.tractorRings[i];
        const phase = 1.0 - ((this.elapsed * 1.35 + i / this.tractorRings.length) % 1.0);
        ring.position.set(0, 0, phase);
        const radius = lerp(0.18, 1.85, phase);
        ring.scale.set(radius, radius, 1 / beamDist);
      }

      // Pull grabbables near beamTargetPos (<= 3.8m) or along the beam (<= 2.2m) into hopper!
      const hopperWorldPos = this.getHopperWorldPos(this.tmpVecC);
      const unshreddableFull =
        (this.hopperContents?.getUnshreddableFillFloor(this.hopperCapacityMultiplier) ?? 0) >= 99.5;
      const hopperFull = (!this.woodChipperActive || unshreddableFull) && this.hopperFill >= 99.5;

      for (let i = 0; i < grabbables.length; i++) {
        const entity = grabbables[i];
        if (entity.isInHopper || entity.isGrabbed || entity.kind === 'ski_lift_chair') continue;

        const ex = entity.body.position.x;
        const ey = entity.body.position.y;
        const ez = entity.body.position.z;

        const distToTarget = Math.hypot(
          ex - this.beamTargetPos.x,
          ey - this.beamTargetPos.y,
          ez - this.beamTargetPos.z,
        );
        const distToBeam =
          distToTarget <= 3.8
            ? 0
            : this.distancePointToSegment(
                ex,
                ey,
                ez,
                this.beamEmitterWorldPos.x,
                this.beamEmitterWorldPos.y,
                this.beamEmitterWorldPos.z,
                this.beamTargetPos.x,
                this.beamTargetPos.y,
                this.beamTargetPos.z,
              );

        if (distToTarget > 3.8 && distToBeam > 2.2) continue;

        const dxH = hopperWorldPos.x - ex;
        const dyH = hopperWorldPos.y + 0.75 - ey;
        const dzH = hopperWorldPos.z - ez;
        const distToHopper = Math.hypot(dxH, dyH, dzH);

        // Auto-load or auto-empty once pulled within 2.2m of the hopper!
        if (distToHopper <= 2.2) {
          if (entity.isBin && !entity.isEmptied) {
            if (hopperFull) {
              this.callbacks.onHopperFull?.();
            } else {
              this.performBinDump(entity);
              // Gently push emptied bin clear of the hopper so it drops back to the kerb
              entity.body.wakeUp();
              entity.body.velocity.set(
                (ex - hopperWorldPos.x) * 2.2,
                3.2,
                (ez - hopperWorldPos.z) * 2.2,
              );
            }
          } else if (!hopperFull) {
            this.autoLoadEntityIntoHopper(entity);
          } else {
            this.callbacks.onHopperFull?.();
          }
          continue;
        }

        // Strongly levitate & pull entity toward hopper
        entity.body.wakeUp();
        const invDist = 1 / Math.max(0.05, distToHopper);
        const pullSpeed = entity.kind === 'vehicle' ? 12.5 : 16.5;
        const steerAlpha = Math.min(1, dt * 8.5);
        const targetVx = dxH * invDist * pullSpeed + this.truckBody.velocity.x * 0.55;
        const targetVy = dyH * invDist * pullSpeed + 2.4;
        const targetVz = dzH * invDist * pullSpeed + this.truckBody.velocity.z * 0.55;
        entity.body.velocity.set(
          lerp(entity.body.velocity.x, targetVx, steerAlpha),
          lerp(entity.body.velocity.y, targetVy, steerAlpha),
          lerp(entity.body.velocity.z, targetVz, steerAlpha),
        );
        entity.body.angularVelocity.set(
          lerp(entity.body.angularVelocity.x, 2.5, dt * 4),
          lerp(entity.body.angularVelocity.y, 3.8, dt * 4),
          lerp(entity.body.angularVelocity.z, -2.0, dt * 4),
        );
      }
    } else if (isLaser) {
      this.tractorBeamGroup.visible = false;

      // Render blazing Solar-Lance Melter Beam + bright impact glow orb
      this.laserBeamGroup.visible = true;
      this.laserBeamGroup.position.copy(this.beamEmitterWorldPos);
      this.laserBeamGroup.lookAt(this.beamTargetPos);
      this.laserBeamGroup.scale.set(1, 1, beamDist);

      const flicker = 0.85 + 0.3 * Math.sin(this.elapsed * 48);
      this.laserCoreMesh.scale.set(flicker, flicker, 1);
      const outerFlicker = 0.9 + 0.25 * Math.cos(this.elapsed * 37);
      this.laserOuterMesh.scale.set(outerFlicker, outerFlicker, 1);

      this.laserImpactGroup.visible = true;
      this.laserImpactGroup.position.copy(this.beamTargetPos);
      this.laserImpactCore.scale.setScalar(0.85 + 0.3 * Math.sin(this.elapsed * 42));
      this.laserImpactHalo.scale.setScalar(0.9 + 0.35 * Math.cos(this.elapsed * 31));

      // Apply thermal impulse & find closest target within 2.6m of beamTargetPos
      let closestHit: GrabbableEntity | null = null;
      let closestDist = 2.6;
      for (let i = 0; i < grabbables.length; i++) {
        const entity = grabbables[i];
        if (entity.isInHopper || entity.isGrabbed) continue;
        const dist = Math.hypot(
          entity.body.position.x - this.beamTargetPos.x,
          entity.body.position.y - this.beamTargetPos.y,
          entity.body.position.z - this.beamTargetPos.z,
        );
        if (dist <= 2.6) {
          entity.body.wakeUp();
          const dirX = entity.body.position.x - this.beamEmitterWorldPos.x;
          const dirZ = entity.body.position.z - this.beamEmitterWorldPos.z;
          const hLen = Math.max(0.1, Math.hypot(dirX, dirZ));
          const push = (entity.kind === 'vehicle' ? 3.5 : 8.5) * dt;
          entity.body.velocity.x += (dirX / hLen) * push;
          entity.body.velocity.y += 2.2 * dt;
          entity.body.velocity.z += (dirZ / hLen) * push;
          if (dist < closestDist) {
            closestDist = dist;
            closestHit = entity;
          }
        }
      }

      this.wasSolarLanceFiring = true;

      if (this.solarLanceHitCooldown <= 0) {
        this.solarLanceHitCooldown = 0.06;
        this.callbacks.onSolarLanceHit?.(this.beamTargetPos.clone(), closestHit);
      }
      if (this.solarLanceScorchCooldown <= 0) {
        this.solarLanceScorchCooldown = 0.06;
        this.callbacks.onSolarLanceScorch?.(this.beamTargetPos.clone());
      }
    }
  }
}
