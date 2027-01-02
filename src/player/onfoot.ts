import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type InteriorCollider,
  type OnFootActivityPose,
  type OutfitId,
  type SuburbLayout,
  type TruckInputState,
} from '../types.ts';
import { getOutfitDefinition, type OutfitDefinition } from '../game/progression.ts';

export interface OnFootCallbacks {
  onPlayerHurt?: (damage: number, newHp: number, source: string) => void;
  onPlayerHospitalized?: () => void;
  onPunch?: (hitPos: THREE.Vector3, forwardDir: THREE.Vector3, damage: number, knockback: number) => void;
}

export interface InteriorBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  ceilingY: number;
  colliders?: InteriorCollider[];
}

export interface OnFootTelemetry {
  active: boolean;
  worldPosition: THREE.Vector3;
  yaw: number;
  speedKmh: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  isSprinting: boolean;
  isHidden: boolean;
  isCrouching: boolean;
  isSwimming: boolean;
  canEnterTruck: boolean;
  inServoZone: boolean;
}

interface WorkerVisualRig {
  root: THREE.Group;
  stancePivot: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  materials: {
    vest: THREE.MeshStandardMaterial;
    reflective: THREE.MeshStandardMaterial;
    strap: THREE.MeshStandardMaterial;
    pant: THREE.MeshStandardMaterial;
    sleeve: THREE.MeshStandardMaterial;
    forearm: THREE.MeshStandardMaterial;
    glove: THREE.MeshStandardMaterial;
    boot: THREE.MeshStandardMaterial;
    steelCap: THREE.MeshStandardMaterial;
    belt: THREE.MeshStandardMaterial;
    cap: THREE.MeshStandardMaterial;
    capBadge: THREE.MeshStandardMaterial;
    skin: THREE.MeshStandardMaterial;
    beanie: THREE.MeshStandardMaterial;
  };
  parts: {
    vestZip: THREE.Mesh;
    stripeLow: THREE.Mesh;
    stripeHigh: THREE.Mesh;
    strapsGroup: THREE.Group;
    beltGroup: THREE.Group;
    capGroup: THREE.Group;
    faceDetailsGroup: THREE.Group;
    bootMeshes: THREE.Mesh[];
    steelToeMeshes: THREE.Mesh[];
    soleMeshes: THREE.Mesh[];
    // Toggleable outfit accessories
    hazmatHelmetGroup: THREE.Group;
    hazmatPackGroup: THREE.Group;
    swimGogglesGroup: THREE.Group;
    swimWaistGroup: THREE.Group;
    swimLowerLegs: THREE.Mesh[];
    swimFlippers: THREE.Group[];
    parkaGroup: THREE.Group;
    beanieGroup: THREE.Group;
    beaniePomMesh: THREE.Mesh;
    crampons: THREE.Group[];
    shadesGroup: THREE.Group;
    mibTieGroup: THREE.Group;
    alienMaskGroup: THREE.Group;
    tinfoilHatGroup: THREE.Group;
  };
  hurtMaterials: Array<{
    mat: THREE.MeshStandardMaterial;
    baseEmissive: THREE.Color;
    baseEmissiveIntensity: number;
  }>;
  hurtMaterialMap: Map<
    THREE.MeshStandardMaterial,
    { mat: THREE.MeshStandardMaterial; baseEmissive: THREE.Color; baseEmissiveIntensity: number }
  >;
  disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
  };
}

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

interface DustPuff {
  mesh: THREE.Mesh;
  active: boolean;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface VomitDroplet {
  mesh: THREE.Mesh;
  active: boolean;
  splatted: boolean;
  vel: THREE.Vector3;
  floorY: number;
  age: number;
  maxAge: number;
  baseScale: number;
}

const PLAYER_HALF_HEIGHT = 0.84;
const PLAYER_RADIUS = 0.34;
const WALK_SPEED = 4.6;
const SPRINT_SPEED = 12.6;
const CROUCH_SPEED = 3.0;
const SWIM_SPEED = 4.2;
const SWIM_SPRINT_SPEED = 7.4;
const WADE_SPEED_MULT = 0.72;
const JUMP_VELOCITY = 7.6;
const COYOTE_TIME = 0.12;
const EXIT_CAM_PULL_DURATION = 1.1;
const VOMIT_DURATION = 2.2;
const VOMIT_POOL_SIZE = 32;

const PUNCH_DURATION = 0.34;
const PUNCH_COOLDOWN = 0.42;
const PUNCH_RANGE = 2.4;
const PUNCH_HIT_FORWARD = 1.35;
const PUNCH_HIT_Y_OFFSET = 0.9;

const STAMINA_MAX_TABLE = [100, 140, 185, 240] as const;
const STAMINA_REGEN_TABLE = [22, 27, 33, 40] as const;
const STAMINA_SPRINT_DRAIN = 25;
const STAMINA_SPRINT_REGEN_DELAY = 0.75;
const STAMINA_PUNCH_REGEN_DELAY = 0.85;
const STAMINA_EXHAUSTED_UNLOCK = 15;

const PUNCH_DAMAGE_TABLE = [28, 42, 60, 88] as const;
const PUNCH_KNOCKBACK_TABLE = [8.5, 11.5, 14.5, 18.5] as const;
const PUNCH_STAMINA_COST_TABLE = [18, 14, 10, 7] as const;

const DUST_POOL_SIZE = 18;

const CAM_DISTANCE = 6.8;
const CAM_HEIGHT = 3.2;
const CAM_PIVOT_Y = 1.42;
const INDOOR_CAM_DISTANCE = 4.4;
const INDOOR_CAM_HEIGHT = 1.85;
const INDOOR_CAM_PIVOT_Y = 1.3;
const CAM_PITCH_MIN = -0.16;
const CAM_PITCH_MAX = 0.85;
const CAM_ZOOM_MIN = 0.72;
const CAM_ZOOM_MAX = 1.48;
const BASE_CAMERA_FOV = 60.0;
const SPRINT_CAMERA_FOV = 69.0;

const INVULN_DURATION = 0.75;
const HURT_FLASH_DURATION = 0.36;
const ENTER_TRUCK_RADIUS = 4.8;
const HOUSE_HIDE_RADIUS = 9.5;
const ROAD_EXPOSURE_HALF_W = 5.5;

const ROAD_X_COORDS = [-76, 0, 76] as const;
const ROAD_Z_COORDS = [-148, -76, 0, 76] as const;

const PLAYER_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function shortestAngleDiff(from: number, to: number): number {
  return wrapAngleRad(to - from);
}

function buildWorkerRig(): WorkerVisualRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const hurtMaterials: WorkerVisualRig['hurtMaterials'] = [];
  const hurtMaterialMap: WorkerVisualRig['hurtMaterialMap'] = new Map();

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const makeMat = (
    color: number,
    opts?: {
      roughness?: number;
      metalness?: number;
      emissive?: number;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      trackHurt?: boolean;
    },
  ): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: opts?.roughness ?? 0.82,
      metalness: opts?.metalness ?? 0.05,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      flatShading: true,
    });
    materials.push(mat);
    if (opts?.trackHurt !== false) {
      const entry = {
        mat,
        baseEmissive: mat.emissive.clone(),
        baseEmissiveIntensity: mat.emissiveIntensity,
      };
      hurtMaterials.push(entry);
      hurtMaterialMap.set(mat, entry);
    }
    return mat;
  };

  // Dynamic materials recolored by setOutfit() for zero GC
  const vestMat = makeMat(0xd4ff00, {
    roughness: 0.65,
    metalness: 0.04,
    emissive: 0x3b4d00,
    emissiveIntensity: 0.16,
  });
  const reflectiveMat = makeMat(0xf1f5f9, {
    roughness: 0.24,
    metalness: 0.45,
    emissive: 0x64748b,
    emissiveIntensity: 0.22,
  });
  const strapMat = makeMat(0xff6b00, { roughness: 0.62 });
  const pantMat = makeMat(0x1b2a41, { roughness: 0.84 });
  const sleeveMat = makeMat(0x1b2a41, { roughness: 0.84 });
  const forearmMat = makeMat(0xf2c19d, { roughness: 0.76 });
  const beltMat = makeMat(0x141b26, { roughness: 0.85 });
  const darkTrimMat = makeMat(0x141b26, { roughness: 0.85 });
  const skinMat = makeMat(0xf2c19d, { roughness: 0.76 });
  const noseMat = makeMat(0xe5989b, { roughness: 0.74 });
  const browMat = makeMat(0x3b281c, { roughness: 0.85 });
  const capMat = makeMat(0x0f766e, { roughness: 0.75 });
  const capBadgeMat = makeMat(0xd4ff00, {
    roughness: 0.6,
    emissive: 0x3b4d00,
    emissiveIntensity: 0.16,
  });
  const bootMat = makeMat(0x3b281c, { roughness: 0.85 });
  const steelCapMat = makeMat(0x94a3b8, { roughness: 0.32, metalness: 0.68 });
  const gloveMat = makeMat(0xff7a1a, { roughness: 0.78 });

  // Accessory-specific materials
  const hazmatYellowMat = makeMat(0xfacc15, {
    roughness: 0.46,
    metalness: 0.08,
    emissive: 0x422006,
    emissiveIntensity: 0.12,
  });
  const hazmatVisorMat = makeMat(0x38bdf8, {
    roughness: 0.12,
    metalness: 0.3,
    emissive: 0x0284c7,
    emissiveIntensity: 0.25,
    transparent: true,
    opacity: 0.62,
    trackHurt: false,
  });
  const canisterSilverMat = makeMat(0xcbd5e1, { roughness: 0.28, metalness: 0.72 });
  const canisterValveMat = makeMat(0xef4444, { roughness: 0.55 });
  const cyanFlipperMat = makeMat(0x06b6d4, {
    roughness: 0.45,
    emissive: 0x083344,
    emissiveIntensity: 0.12,
  });
  const coralTrimMat = makeMat(0xf97316, { roughness: 0.58 });
  const parkaNavyMat = makeMat(0x1e3a8a, { roughness: 0.72 });
  const parkaWhiteMat = makeMat(0xf8fafc, { roughness: 0.85 });
  const beanieMat = makeMat(0xdc2626, { roughness: 0.9 });
  const cramponSteelMat = makeMat(0xe2e8f0, { roughness: 0.22, metalness: 0.85 });
  const shadesMat = makeMat(0x090d14, { roughness: 0.14, metalness: 0.65 });
  const shirtWhiteMat = makeMat(0xf8fafc, { roughness: 0.7 });
  const tieBlackMat = makeMat(0x090d14, { roughness: 0.55 });
  const alienGreyMat = makeMat(0xb8c4d0, {
    roughness: 0.38,
    metalness: 0.22,
    emissive: 0x1e293b,
    emissiveIntensity: 0.1,
  });
  const alienEyeMat = makeMat(0x05070b, { roughness: 0.06, metalness: 0.75 });
  const tinfoilMat = makeMat(0xe2e8f0, {
    roughness: 0.18,
    metalness: 0.9,
    emissive: 0x334155,
    emissiveIntensity: 0.14,
  });

  const root = new THREE.Group();
  root.name = 'OnFootCouncilWorker';

  // Stance pivot sits at the soles of the boots so crouching keeps feet firmly grounded
  const stancePivot = new THREE.Group();
  stancePivot.position.set(0, -PLAYER_HALF_HEIGHT, 0);
  root.add(stancePivot);

  // --- Articulated Legs (hips at y = 0.60 above ground) ---
  const legGeo = trackGeo(new THREE.BoxGeometry(0.15, 0.47, 0.16));
  const bootGeo = trackGeo(new THREE.BoxGeometry(0.165, 0.115, 0.25));
  const steelToeGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.085, 0.085));
  const soleGeo = trackGeo(new THREE.BoxGeometry(0.172, 0.03, 0.265));
  const swimLowerLegGeo = trackGeo(new THREE.BoxGeometry(0.158, 0.24, 0.168));
  const flipperPocketGeo = trackGeo(new THREE.BoxGeometry(0.175, 0.08, 0.26));
  const flipperBladeGeo = trackGeo(new THREE.BoxGeometry(0.245, 0.026, 0.36));
  const flipperRibGeo = trackGeo(new THREE.BoxGeometry(0.03, 0.04, 0.32));
  const cramponPlateGeo = trackGeo(new THREE.BoxGeometry(0.184, 0.024, 0.28));
  const cramponSpikeGeo = trackGeo(new THREE.ConeGeometry(0.02, 0.06, 4));

  const bootMeshes: THREE.Mesh[] = [];
  const steelToeMeshes: THREE.Mesh[] = [];
  const soleMeshes: THREE.Mesh[] = [];
  const swimLowerLegs: THREE.Mesh[] = [];
  const swimFlippers: THREE.Group[] = [];
  const crampons: THREE.Group[] = [];

  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.135, 0.6, 0);

    const pantLeg = new THREE.Mesh(legGeo, pantMat);
    pantLeg.position.y = -0.235;
    pantLeg.castShadow = true;

    const boot = new THREE.Mesh(bootGeo, bootMat);
    boot.position.set(0, -0.525, 0.035);
    boot.castShadow = true;
    bootMeshes.push(boot);

    const steelToe = new THREE.Mesh(steelToeGeo, steelCapMat);
    steelToe.position.set(0, -0.54, 0.14);
    steelToe.castShadow = true;
    steelToeMeshes.push(steelToe);

    const sole = new THREE.Mesh(soleGeo, darkTrimMat);
    sole.position.set(0, -0.585, 0.04);
    soleMeshes.push(sole);

    // Swimwear tanned lower calf (turns knee-length pants into boardshorts!)
    const swimShin = new THREE.Mesh(swimLowerLegGeo, skinMat);
    swimShin.position.set(0, -0.39, 0);
    swimShin.castShadow = true;
    swimShin.visible = false;
    swimLowerLegs.push(swimShin);

    // Bright cyan swim flippers
    const flipperGroup = new THREE.Group();
    flipperGroup.visible = false;
    const pocket = new THREE.Mesh(flipperPocketGeo, cyanFlipperMat);
    pocket.position.set(0, -0.545, 0.045);
    pocket.castShadow = true;
    const blade = new THREE.Mesh(flipperBladeGeo, cyanFlipperMat);
    blade.position.set(0, -0.582, 0.28);
    blade.castShadow = true;
    const ribL = new THREE.Mesh(flipperRibGeo, coralTrimMat);
    ribL.position.set(-0.095, -0.576, 0.28);
    const ribR = new THREE.Mesh(flipperRibGeo, coralTrimMat);
    ribR.position.set(0.095, -0.576, 0.28);
    flipperGroup.add(pocket, blade, ribL, ribR);
    swimFlippers.push(flipperGroup);

    // Alpine silver spiked crampons
    const cramponGroup = new THREE.Group();
    cramponGroup.visible = false;
    const plate = new THREE.Mesh(cramponPlateGeo, cramponSteelMat);
    plate.position.set(0, -0.592, 0.04);
    cramponGroup.add(plate);
    const spikeCoords: Array<[number, number]> = [
      [-0.075, -0.06],
      [0.075, -0.06],
      [-0.075, 0.12],
      [0.075, 0.12],
    ];
    for (const [sx, sz] of spikeCoords) {
      const sp = new THREE.Mesh(cramponSpikeGeo, cramponSteelMat);
      sp.position.set(sx, -0.618, sz);
      sp.rotation.x = Math.PI;
      cramponGroup.add(sp);
    }
    for (const fx of [-0.055, 0.055]) {
      const frontClaw = new THREE.Mesh(cramponSpikeGeo, cramponSteelMat);
      frontClaw.position.set(fx, -0.585, 0.195);
      frontClaw.rotation.x = Math.PI * 0.5;
      cramponGroup.add(frontClaw);
    }
    crampons.push(cramponGroup);

    pivot.add(pantLeg, boot, steelToe, sole, swimShin, flipperGroup, cramponGroup);
    return pivot;
  };

  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  stancePivot.add(leftLegPivot, rightLegPivot);

  // --- Upper Body / Torso Group (pivots at waist y = 0.60) ---
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.6, 0);
  stancePivot.add(torsoGroup);

  // Navy hips / work belt
  const beltGroup = new THREE.Group();
  const belt = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.235, 0.235, 0.085, 8)),
    beltMat,
  );
  belt.position.y = 0.05;
  belt.castShadow = true;

  const buckle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.085, 0.065, 0.04)), steelCapMat);
  buckle.position.set(0, 0.05, 0.235);
  beltGroup.add(belt, buckle);

  // Main Torso / Safety Vest
  const vest = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.26, 0.232, 0.54, 8)),
    vestMat,
  );
  vest.position.y = 0.34;
  vest.castShadow = true;

  // Front vest zip strip
  const vestZip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.52, 0.03)), darkTrimMat);
  vestZip.position.set(0, 0.34, 0.242);

  // Twin Silver Reflective Horizontal Stripes
  const stripeLow = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.254, 0.248, 0.064, 8)),
    reflectiveMat,
  );
  stripeLow.position.y = 0.21;

  const stripeHigh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.264, 0.258, 0.064, 8)),
    reflectiveMat,
  );
  stripeHigh.position.y = 0.39;

  torsoGroup.add(beltGroup, vest, vestZip, stripeLow, stripeHigh);

  // Shoulder Straps (front, back, and over-the-shoulder caps)
  const strapsGroup = new THREE.Group();
  const verticalStrapGeo = trackGeo(new THREE.BoxGeometry(0.072, 0.25, 0.035));
  const topStrapGeo = trackGeo(new THREE.BoxGeometry(0.078, 0.038, 0.38));
  for (const sx of [-0.13, 0.13]) {
    const frontStrap = new THREE.Mesh(verticalStrapGeo, strapMat);
    frontStrap.position.set(sx, 0.48, 0.195);
    frontStrap.rotation.x = -0.14;

    const backStrap = new THREE.Mesh(verticalStrapGeo, strapMat);
    backStrap.position.set(sx, 0.48, -0.195);
    backStrap.rotation.x = 0.14;

    const topStrap = new THREE.Mesh(topStrapGeo, strapMat);
    topStrap.position.set(sx, 0.615, 0);

    strapsGroup.add(frontStrap, backStrap, topStrap);
  }
  torsoGroup.add(strapsGroup);

  // --- Torso Outfit Accessory: Hazmat Breathing Canister Pack ---
  const hazmatPackGroup = new THREE.Group();
  hazmatPackGroup.visible = false;
  const packPlate = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.28, 0.38, 0.08)),
    darkTrimMat,
  );
  packPlate.position.set(0, 0.35, -0.25);
  packPlate.castShadow = true;
  hazmatPackGroup.add(packPlate);

  const canisterGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.36, 8));
  const valveGeo = trackGeo(new THREE.CylinderGeometry(0.032, 0.038, 0.07, 6));
  for (const cx of [-0.082, 0.082]) {
    const tank = new THREE.Mesh(canisterGeo, canisterSilverMat);
    tank.position.set(cx, 0.35, -0.325);
    tank.castShadow = true;
    const valve = new THREE.Mesh(valveGeo, canisterValveMat);
    valve.position.set(cx, 0.56, -0.325);
    hazmatPackGroup.add(tank, valve);
  }
  const hose = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.24, 6)),
    darkTrimMat,
  );
  hose.position.set(0, 0.61, -0.25);
  hose.rotation.x = 0.45;
  hazmatPackGroup.add(hose);
  torsoGroup.add(hazmatPackGroup);

  // --- Torso Outfit Accessory: Swimwear Coral Boardshort Waistband ---
  const swimWaistGroup = new THREE.Group();
  swimWaistGroup.visible = false;
  const coralWaist = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.242, 0.242, 0.11, 8)),
    coralTrimMat,
  );
  coralWaist.position.y = 0.055;
  const drawstring = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.09, 0.04, 0.035)),
    shirtWhiteMat,
  );
  drawstring.position.set(0, 0.055, 0.242);
  swimWaistGroup.add(coralWaist, drawstring);
  torsoGroup.add(swimWaistGroup);

  // --- Torso Outfit Accessory: Puffy Alpine Winter Parka ---
  const parkaGroup = new THREE.Group();
  parkaGroup.visible = false;
  const puffSpecs: Array<{ y: number; rTop: number; rBot: number; h: number; white?: boolean }> = [
    { y: 0.14, rTop: 0.295, rBot: 0.285, h: 0.14 },
    { y: 0.29, rTop: 0.305, rBot: 0.295, h: 0.14 },
    { y: 0.44, rTop: 0.312, rBot: 0.302, h: 0.14, white: true },
    { y: 0.56, rTop: 0.295, rBot: 0.305, h: 0.11 },
  ];
  for (const ps of puffSpecs) {
    const seg = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(ps.rTop, ps.rBot, ps.h, 8)),
      ps.white ? parkaWhiteMat : parkaNavyMat,
    );
    seg.position.y = ps.y;
    seg.castShadow = true;
    parkaGroup.add(seg);
  }
  const furCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.235, 0.265, 0.12, 8)),
    parkaWhiteMat,
  );
  furCollar.position.set(0, 0.64, -0.02);
  parkaGroup.add(furCollar);
  const parkaFlap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.055, 0.54, 0.04)),
    parkaWhiteMat,
  );
  parkaFlap.position.set(0, 0.35, 0.292);
  parkaGroup.add(parkaFlap);
  torsoGroup.add(parkaGroup);

  // --- Torso Outfit Accessory: MIB Crisp White Shirt & Skinny Black Tie ---
  const mibTieGroup = new THREE.Group();
  mibTieGroup.visible = false;
  const shirtFront = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.145, 0.37, 0.036)),
    shirtWhiteMat,
  );
  shirtFront.position.set(0, 0.43, 0.244);
  const tieKnot = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.052, 0.05, 0.03)),
    tieBlackMat,
  );
  tieKnot.position.set(0, 0.56, 0.262);
  const tieBlade = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.036, 0.3, 0.024)),
    tieBlackMat,
  );
  tieBlade.position.set(0, 0.395, 0.264);
  mibTieGroup.add(shirtFront, tieKnot, tieBlade);
  torsoGroup.add(mibTieGroup);

  // --- Head & Friendly Council Cap (faces +Z in local space) ---
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.81, 0);

  const neck = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.085, 0.105, 0.12, 7)),
    skinMat,
  );
  neck.position.y = -0.15;

  const head = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(0.215, 1)), skinMat);
  head.castShadow = true;

  headGroup.add(neck, head);

  // Facial details grouped so Roswell Alien mask cleanly replaces face
  const faceDetailsGroup = new THREE.Group();
  const nose = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.065, 0.075, 0.08)), noseMat);
  nose.position.set(0, -0.01, 0.212);
  faceDetailsGroup.add(nose);

  const eyeGeo = trackGeo(new THREE.BoxGeometry(0.04, 0.042, 0.03));
  const browGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.024, 0.035));
  for (const ex of [-0.072, 0.072]) {
    const eye = new THREE.Mesh(eyeGeo, darkTrimMat);
    eye.position.set(ex, 0.04, 0.198);

    const brow = new THREE.Mesh(browGeo, browMat);
    brow.position.set(ex, 0.092, 0.202);
    brow.rotation.z = ex < 0 ? 0.1 : -0.1;

    faceDetailsGroup.add(eye, brow);
  }

  // Friendly smile
  const smileCenter = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.095, 0.022, 0.028)),
    darkTrimMat,
  );
  smileCenter.position.set(0, -0.08, 0.198);
  faceDetailsGroup.add(smileCenter);

  const smileCornerGeo = trackGeo(new THREE.BoxGeometry(0.026, 0.022, 0.028));
  for (const sx of [-0.056, 0.056]) {
    const corner = new THREE.Mesh(smileCornerGeo, darkTrimMat);
    corner.position.set(sx, -0.068, 0.192);
    faceDetailsGroup.add(corner);
  }
  headGroup.add(faceDetailsGroup);

  // Friendly Council Cap
  const capGroup = new THREE.Group();
  const capCrown = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.205, 0.224, 0.145, 8)),
    capMat,
  );
  capCrown.position.y = 0.165;
  capCrown.castShadow = true;

  const capPeak = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.032, 0.22)), capMat);
  capPeak.position.set(0, 0.125, 0.198);
  capPeak.rotation.x = 0.08;
  capPeak.castShadow = true;

  const capBadge = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.072, 0.052, 0.026)),
    capBadgeMat,
  );
  capBadge.position.set(0, 0.178, 0.218);
  capGroup.add(capCrown, capPeak, capBadge);
  headGroup.add(capGroup);

  // --- Head Outfit Accessory: Boxy Hazmat Helmet & Translucent-Blue Face Shield ---
  const hazmatHelmetGroup = new THREE.Group();
  hazmatHelmetGroup.visible = false;
  const helmetShell = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.5, 0.48, 0.46)),
    hazmatYellowMat,
  );
  helmetShell.position.set(0, 0.04, -0.03);
  helmetShell.castShadow = true;
  const visorFrame = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.45, 0.31, 0.05)),
    darkTrimMat,
  );
  visorFrame.position.set(0, 0.04, 0.2);
  const visorGlass = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.41, 0.26, 0.06)),
    hazmatVisorMat,
  );
  visorGlass.position.set(0, 0.04, 0.225);
  hazmatHelmetGroup.add(helmetShell, visorFrame, visorGlass);
  const filterGeo = trackGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.06, 8));
  for (const fx of [-0.26, 0.26]) {
    const filter = new THREE.Mesh(filterGeo, darkTrimMat);
    filter.rotation.z = Math.PI * 0.5;
    filter.position.set(fx, -0.06, 0.06);
    hazmatHelmetGroup.add(filter);
  }
  headGroup.add(hazmatHelmetGroup);

  // --- Head Outfit Accessory: Swim Goggles ---
  const swimGogglesGroup = new THREE.Group();
  swimGogglesGroup.visible = false;
  const goggleStrap = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.224, 0.224, 0.044, 10)),
    darkTrimMat,
  );
  goggleStrap.position.set(0, 0.055, 0);
  swimGogglesGroup.add(goggleStrap);
  const goggleRimGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.082, 0.06));
  const goggleLensGeo = trackGeo(new THREE.BoxGeometry(0.084, 0.058, 0.068));
  for (const gx of [-0.08, 0.08]) {
    const rim = new THREE.Mesh(goggleRimGeo, cyanFlipperMat);
    rim.position.set(gx, 0.055, 0.205);
    const lens = new THREE.Mesh(goggleLensGeo, hazmatVisorMat);
    lens.position.set(gx, 0.055, 0.21);
    swimGogglesGroup.add(rim, lens);
  }
  headGroup.add(swimGogglesGroup);

  // --- Head Outfit Accessory: Knit Beanie (Red + Pom for Cold Gear, Dark for Orange Hi-Vis) ---
  const beanieGroup = new THREE.Group();
  beanieGroup.visible = false;
  const beanieDome = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.232, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.56)),
    beanieMat,
  );
  beanieDome.position.set(0, 0.095, 0);
  beanieDome.castShadow = true;
  const beanieCuff = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.234, 0.238, 0.085, 10)),
    beanieMat,
  );
  beanieCuff.position.set(0, 0.11, 0);
  beanieCuff.castShadow = true;
  const beaniePomMesh = new THREE.Mesh(
    trackGeo(new THREE.IcosahedronGeometry(0.068, 1)),
    parkaWhiteMat,
  );
  beaniePomMesh.position.set(0, 0.345, -0.02);
  beaniePomMesh.castShadow = true;
  beanieGroup.add(beanieDome, beanieCuff, beaniePomMesh);
  headGroup.add(beanieGroup);

  // --- Head Outfit Accessory: Cool Dark Sunglasses (MIB & Hot-Pink Foreman) ---
  const shadesGroup = new THREE.Group();
  shadesGroup.visible = false;
  const shadesBridge = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.32, 0.032, 0.036)),
    shadesMat,
  );
  shadesBridge.position.set(0, 0.065, 0.215);
  shadesGroup.add(shadesBridge);
  const shadesLensGeo = trackGeo(new THREE.BoxGeometry(0.115, 0.072, 0.038));
  const shadesArmGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.026, 0.22));
  for (const sx of [-0.082, 0.082]) {
    const lens = new THREE.Mesh(shadesLensGeo, shadesMat);
    lens.position.set(sx, 0.045, 0.22);
    const arm = new THREE.Mesh(shadesArmGeo, shadesMat);
    arm.position.set(Math.sign(sx) * 0.165, 0.056, 0.115);
    shadesGroup.add(lens, arm);
  }
  headGroup.add(shadesGroup);

  // --- Head Outfit Accessory: Roswell Grey Alien Mask ---
  const alienMaskGroup = new THREE.Group();
  alienMaskGroup.visible = false;
  const alienCranium = new THREE.Mesh(
    trackGeo(new THREE.IcosahedronGeometry(0.255, 2)),
    alienGreyMat,
  );
  alienCranium.scale.set(1.06, 1.24, 1.1);
  alienCranium.position.set(0, 0.06, 0.005);
  alienCranium.castShadow = true;
  const alienChin = new THREE.Mesh(
    trackGeo(new THREE.IcosahedronGeometry(0.165, 1)),
    alienGreyMat,
  );
  alienChin.scale.set(0.95, 1.05, 0.92);
  alienChin.position.set(0, -0.1, 0.045);
  alienMaskGroup.add(alienCranium, alienChin);

  const alienEyeGeo = trackGeo(new THREE.SphereGeometry(0.092, 8, 6));
  for (const ax of [-1, 1]) {
    const aEye = new THREE.Mesh(alienEyeGeo, alienEyeMat);
    aEye.scale.set(1.25, 0.72, 0.45);
    aEye.position.set(ax * 0.1, 0.015, 0.225);
    aEye.rotation.z = -ax * 0.42;
    aEye.rotation.y = ax * 0.26;
    alienMaskGroup.add(aEye);
  }
  headGroup.add(alienMaskGroup);

  // --- Head Outfit Accessory: Metallic Conical Tinfoil Hat ---
  const tinfoilHatGroup = new THREE.Group();
  tinfoilHatGroup.visible = false;
  const foilCone = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(0.255, 0.42, 7)),
    tinfoilMat,
  );
  foilCone.position.set(0, 0.345, 0);
  foilCone.castShadow = true;
  const foilBrim = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.262, 0.286, 0.068, 8)),
    tinfoilMat,
  );
  foilBrim.position.set(0, 0.145, 0);
  foilBrim.castShadow = true;
  const foilAntenna = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 5)),
    tinfoilMat,
  );
  foilAntenna.position.set(0.025, 0.59, 0);
  foilAntenna.rotation.z = -0.24;
  const foilTip = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(0.032, 0)), tinfoilMat);
  foilTip.position.set(0.044, 0.665, 0);
  tinfoilHatGroup.add(foilCone, foilBrim, foilAntenna, foilTip);
  headGroup.add(tinfoilHatGroup);

  torsoGroup.add(headGroup);

  // --- Articulated Arms (pivoted at shoulders) ---
  const sleeveGeo = trackGeo(new THREE.BoxGeometry(0.135, 0.23, 0.135));
  const forearmGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.2, 0.11));
  const handGeo = trackGeo(new THREE.BoxGeometry(0.115, 0.115, 0.115));

  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.325, 0.54, 0);

    const sleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
    sleeve.position.y = -0.105;
    sleeve.castShadow = true;

    const forearm = new THREE.Mesh(forearmGeo, forearmMat);
    forearm.position.y = -0.3;
    forearm.castShadow = true;

    const glove = new THREE.Mesh(handGeo, gloveMat);
    glove.position.y = -0.445;
    glove.castShadow = true;

    pivot.add(sleeve, forearm, glove);
    return pivot;
  };

  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  torsoGroup.add(leftArmPivot, rightArmPivot);

  return {
    root,
    stancePivot,
    torsoGroup,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    materials: {
      vest: vestMat,
      reflective: reflectiveMat,
      strap: strapMat,
      pant: pantMat,
      sleeve: sleeveMat,
      forearm: forearmMat,
      glove: gloveMat,
      boot: bootMat,
      steelCap: steelCapMat,
      belt: beltMat,
      cap: capMat,
      capBadge: capBadgeMat,
      skin: skinMat,
      beanie: beanieMat,
    },
    parts: {
      vestZip,
      stripeLow,
      stripeHigh,
      strapsGroup,
      beltGroup,
      capGroup,
      faceDetailsGroup,
      bootMeshes,
      steelToeMeshes,
      soleMeshes,
      hazmatHelmetGroup,
      hazmatPackGroup,
      swimGogglesGroup,
      swimWaistGroup,
      swimLowerLegs,
      swimFlippers,
      parkaGroup,
      beanieGroup,
      beaniePomMesh,
      crampons,
      shadesGroup,
      mibTieGroup,
      alienMaskGroup,
      tinfoilHatGroup,
    },
    hurtMaterials,
    hurtMaterialMap,
    disposables: {
      geometries,
      materials,
    },
  };
}

export class OnFootPlayerController {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly callbacks?: OnFootCallbacks;

  private readonly rig: WorkerVisualRig;
  private readonly body: CANNON.Body;

  private active = false;
  private hp = 100;
  private baseMaxHp = 100;
  private maxHp = 100;
  private invulnTimer = 0;
  private hurtFlashTimer = 0;

  // Driver Outfits (9 functional & cosmetic outfits)
  private outfitId: OutfitId = 'default';
  private outfitDef: OutfitDefinition = getOutfitDefinition('default');

  // On-foot Wheelie Bin Righting & Wheeling state
  private wheeledBin: GrabbableEntity | null = null;
  private wheeledBinSavedMask = 0;
  private wheeledBinSavedType: CANNON.BodyType = CANNON.Body.DYNAMIC;

  // Stamina & upgraded combat state
  private maxStamina = 100;
  private stamina = 100;
  private staminaRegenRate = 22;
  private staminaRegenDelay = 0;
  private staminaExhausted = false;
  private isSprinting = false;
  private punchDamage = 28;
  private punchKnockback = 8.5;
  private punchStaminaCost = 18;

  private yaw = 0;
  private walkPhase = 0;
  private swimPhase = 0;
  private baseTorsoPitch = 0;
  private baseTorsoRoll = 0;
  private crouchBlend = 0;
  private isCrouching = false;
  private swimming = false;
  private isIndoors = false;
  private isHidden = false;
  private contactGroundTimer = 0;
  private coyoteTimer = 0;
  private jumpLockTimer = 0;
  private wasGrounded = true;
  private elapsedTime = 0;

  // On-foot punch / shove state
  private punchTimer = 0;
  private punchCooldown = 0;
  private punchSide: 1 | -1 = 1;

  // Indoor activity poses & forced crouch cover
  private activityPose: OnFootActivityPose = null;
  private activityLabel: string | null = null;
  private readonly activityAnchorPos = new THREE.Vector3();
  private activityAnchorYaw = 0;
  private activityTimer = 0;
  private forcedCrouch = false;
  private lastInteriorFloorY: number | null = null;

  // Drunk / radiation sickness sway & vomiting animation + particle pool
  private drunkLevel = 0;
  private radiationLevel = 0;
  private vomitTimer = 0;
  private vomitSpawnAccum = 0;
  private readonly vomitGeo: THREE.BufferGeometry;
  private readonly vomitLimeMat: THREE.MeshStandardMaterial;
  private readonly vomitOliveMat: THREE.MeshStandardMaterial;
  private readonly vomitDroplets: VomitDroplet[] = [];
  private vomitCursor = 0;

  // Exit camera clear-of-wall pull-in timer
  private exitCamPullTimer = 0;

  // Pooled dust / footstep puffs for sprint & jumps
  private readonly dustGeo: THREE.BufferGeometry;
  private readonly dustMat: THREE.MeshStandardMaterial;
  private readonly dustPuffs: DustPuff[] = [];
  private dustCursor = 0;
  private sprintDustTimer = 0;
  private sprintFootSide: 1 | -1 = 1;

  // Camera orbit state
  private camYaw = Math.PI;
  private camPitch = 0.28;
  private camZoom = 1.0;
  private cameraInitialized = false;
  private timeSinceCamInput = 0;
  private isRecenteringCam = false;
  private isDraggingCamera = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private readonly camPos = new THREE.Vector3();
  private readonly camLookTarget = new THREE.Vector3();

  // Direct key state for crouch & sprint while on foot
  private readonly keysDown = new Set<string>();
  private shiftHeld = false;

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpCamFwd = new THREE.Vector3();
  private readonly tmpCamRight = new THREE.Vector3();
  private readonly tmpMoveDir = new THREE.Vector3();
  private readonly tmpPivot = new THREE.Vector3();
  private readonly tmpDesiredCamPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpLocalStart = new THREE.Vector3();
  private readonly tmpLocalEnd = new THREE.Vector3();
  private readonly tmpImpulse = new CANNON.Vec3();
  private readonly tmpBinQuat = new THREE.Quaternion();
  private readonly tmpBinEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpBinUp = new THREE.Vector3();

  // Bound event listeners
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onCollideBound: (ev: CollideEventLike) => void;

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    playerMaterial: CANNON.Material,
    callbacks?: OnFootCallbacks,
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.callbacks = callbacks;

    this.rig = buildWorkerRig();
    this.rig.root.visible = false;
    this.scene.add(this.rig.root);

    // Lightweight pooled dust puffs for sprint footsteps and jumps
    this.dustGeo = new THREE.IcosahedronGeometry(0.11, 0);
    this.dustMat = new THREE.MeshStandardMaterial({
      color: 0xe6dcc8,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      flatShading: true,
    });
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.dustGeo, this.dustMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.dustPuffs.push({
        mesh,
        active: false,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.4,
        baseScale: 1,
      });
    }

    // Comical lime & olive-green low-poly vomit droplet pool
    this.vomitGeo = new THREE.IcosahedronGeometry(0.065, 0);
    this.vomitLimeMat = new THREE.MeshStandardMaterial({
      color: 0x84cc16,
      emissive: 0x365314,
      emissiveIntensity: 0.25,
      roughness: 0.35,
      metalness: 0.05,
      flatShading: true,
    });
    this.vomitOliveMat = new THREE.MeshStandardMaterial({
      color: 0x65a30d,
      emissive: 0x1a2e05,
      emissiveIntensity: 0.2,
      roughness: 0.42,
      metalness: 0.04,
      flatShading: true,
    });
    for (let i = 0; i < VOMIT_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(
        this.vomitGeo,
        i % 2 === 0 ? this.vomitLimeMat : this.vomitOliveMat,
      );
      mesh.visible = false;
      this.scene.add(mesh);
      this.vomitDroplets.push({
        mesh,
        active: false,
        splatted: false,
        vel: new THREE.Vector3(),
        floorY: 0,
        age: 0,
        maxAge: 2.0,
        baseScale: 1,
      });
    }

    // Compound capsule-like physics body: lower sphere climbs kerbs smoothly, upper box protects torso
    this.body = new CANNON.Body({
      mass: 70,
      material: playerMaterial,
      position: new CANNON.Vec3(0, -40, 0),
      linearDamping: 0.12,
      angularDamping: 0.9,
      allowSleep: true,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: 0,
    });
    this.body.addShape(
      new CANNON.Sphere(0.32),
      new CANNON.Vec3(0, -PLAYER_HALF_HEIGHT + 0.32, 0),
    );
    this.body.addShape(
      new CANNON.Box(new CANNON.Vec3(0.28, 0.52, 0.25)),
      new CANNON.Vec3(0, 0.22, 0),
    );
    this.body.angularFactor.set(0, 0, 0);
    this.body.sleep();
    this.world.addBody(this.body);

    this.onCollideBound = (ev: CollideEventLike) => {
      if (!this.active || this.jumpLockTimer > 0) return;
      const ni = ev.contact.ni;
      const normalY = ev.contact.bi === this.body ? -ni.y : ni.y;
      if (normalY > 0.42) {
        this.contactGroundTimer = 0.14;
      }
    };
    this.body.addEventListener('collide', this.onCollideBound);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onWindowBlurBound = this.handleWindowBlur.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onWindowBlurBound);
    window.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    window.addEventListener('wheel', this.onWheelBound, { passive: true });
  }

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

  private handleWindowBlur(): void {
    this.keysDown.clear();
    this.shiftHeld = false;
    this.isDraggingCamera = false;
    this.activePointerId = null;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.active) return;
    if (e.button !== 0 && e.button !== 2) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'BUTTON' ||
        target.closest('button') !== null ||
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
    if (!this.active || !this.isDraggingCamera) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (dx !== 0 || dy !== 0) {
      this.camYaw = wrapAngleRad(this.camYaw - dx * 0.0055);
      this.camPitch = THREE.MathUtils.clamp(
        this.camPitch + dy * 0.0045,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX,
      );
      this.timeSinceCamInput = 0;
      this.isRecenteringCam = false;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.activePointerId === null || e.pointerId === this.activePointerId) {
      this.isDraggingCamera = false;
      this.activePointerId = null;
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.active) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('.bts-modal, .bts-modal-backdrop, .bts-depot-card, .bts-pause-card') !== null) return;
    const delta = THREE.MathUtils.clamp(e.deltaY * 0.001, -0.12, 0.12);
    this.camZoom = THREE.MathUtils.clamp(this.camZoom + delta, CAM_ZOOM_MIN, CAM_ZOOM_MAX);
  }

  private pollGamepadLeftStickY(): number {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return 0;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      const rawY = -(pad.axes[1] ?? 0);
      if (Math.abs(rawY) > 0.16) {
        const mag = (Math.abs(rawY) - 0.16) / (1 - 0.16);
        return Math.sign(rawY) * Math.min(1, mag);
      }
      return 0;
    }
    return 0;
  }

  public enterOnFoot(truckPos: THREE.Vector3, truckRightDir: THREE.Vector3): void {
    const rightXZ = new THREE.Vector3(truckRightDir.x, 0, truckRightDir.z);
    if (rightXZ.lengthSq() < 1e-4) {
      rightXZ.set(1, 0, 0);
    } else {
      rightXZ.normalize();
    }

    // Spawn cleanly just outside driver's door (-X side of truck)
    const rawSpawnX = truckPos.x - rightXZ.x * 2.4;
    const rawSpawnZ = truckPos.z - rightXZ.z * 2.4;
    const clampedSpawn = this.clampOutdoorXZ(rawSpawnX, rawSpawnZ, 4);
    const spawnX = clampedSpawn.x;
    const spawnZ = clampedSpawn.z;
    const spawnTerrainY = this.layout.getTerrainHeightAt?.(spawnX, spawnZ) ?? 0;
    const spawnY = Math.max(
      spawnTerrainY + PLAYER_HALF_HEIGHT + 0.04,
      truckPos.y + PLAYER_HALF_HEIGHT + 0.04,
    );

    // Face forward along truck heading (forward = up x right = (right.z, 0, -right.x))
    const fwdX = rightXZ.z;
    const fwdZ = -rightXZ.x;
    this.yaw = Math.atan2(fwdX, fwdZ);
    this.camYaw = this.yaw;
    this.camPitch = 0.28;
    this.camZoom = 1.0;
    this.cameraInitialized = false;
    this.timeSinceCamInput = 0;
    this.isRecenteringCam = false;
    this.walkPhase = 0;
    this.swimPhase = 0;
    this.baseTorsoPitch = 0;
    this.baseTorsoRoll = 0;
    this.crouchBlend = 0;
    this.isCrouching = false;
    this.swimming = false;
    this.contactGroundTimer = 0.12;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpLockTimer = 0;
    this.wasGrounded = true;
    this.punchTimer = 0;
    this.punchCooldown = 0;
    this.sprintDustTimer = 0;
    this.isSprinting = false;
    this.exitCamPullTimer = 0;
    this.vomitTimer = 0;
    this.clearActivityPose();
    this.staminaRegenDelay = 0;
    if (this.stamina >= STAMINA_EXHAUSTED_UNLOCK) {
      this.staminaExhausted = false;
    }

    this.active = true;
    this.body.collisionFilterMask = PLAYER_COLLISION_MASK;
    this.body.position.set(spawnX, spawnY, spawnZ);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    this.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    this.body.wakeUp();

    this.rig.root.position.set(spawnX, spawnY, spawnZ);
    this.rig.root.rotation.set(0, this.yaw, 0);
    this.rig.root.visible = true;
  }

  public enterInJail(cellPos: THREE.Vector3): void {
    const maxCoord = Math.max(20, this.layout.worldHalfExtent - 3);
    const spawnX = THREE.MathUtils.clamp(cellPos.x, -maxCoord, maxCoord);
    const spawnZ = THREE.MathUtils.clamp(cellPos.z, -maxCoord, maxCoord);
    const spawnY =
      cellPos.y < PLAYER_HALF_HEIGHT ? cellPos.y + PLAYER_HALF_HEIGHT + 0.04 : cellPos.y;

    // Face out toward the station exit / parked truck if available
    let initialYaw = 0;
    const outside = this.layout.policeStation?.truckOutsidePos;
    if (outside) {
      const dx = outside.x - spawnX;
      const dz = outside.z - spawnZ;
      if (dx * dx + dz * dz > 0.25) {
        initialYaw = Math.atan2(dx, dz);
      }
    }

    this.yaw = initialYaw;
    this.camYaw = initialYaw;
    this.camPitch = 0.28;
    this.camZoom = 1.0;
    this.cameraInitialized = false;
    this.timeSinceCamInput = 0;
    this.isRecenteringCam = false;
    this.isDraggingCamera = false;
    this.activePointerId = null;
    this.walkPhase = 0;
    this.swimPhase = 0;
    this.baseTorsoPitch = 0;
    this.baseTorsoRoll = 0;
    this.crouchBlend = 0;
    this.isCrouching = false;
    this.swimming = false;
    this.isHidden = false;
    this.contactGroundTimer = 0.12;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpLockTimer = 0;
    this.wasGrounded = true;
    this.punchTimer = 0;
    this.punchCooldown = 0;
    this.sprintDustTimer = 0;
    this.exitCamPullTimer = 0;
    this.vomitTimer = 0;
    this.clearActivityPose();
    this.invulnTimer = 0;
    this.hurtFlashTimer = 0;
    this.isSprinting = false;
    this.stamina = this.maxStamina;
    this.staminaRegenDelay = 0;
    this.staminaExhausted = false;
    if (this.hp <= 0) {
      this.hp = this.maxHp;
    }

    this.active = true;
    this.body.collisionFilterMask = PLAYER_COLLISION_MASK;
    this.body.position.set(spawnX, spawnY, spawnZ);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    this.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    this.body.wakeUp();

    this.rig.root.position.set(spawnX, spawnY, spawnZ);
    this.rig.root.rotation.set(0, this.yaw, 0);
    this.rig.root.visible = true;
    this.resetHurtTint();
  }

  public getForwardDir(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    return target.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  public exitOnFoot(): void {
    if (this.wheeledBin) {
      this.releaseWheeledBin();
    }
    this.active = false;
    this.isCrouching = false;
    this.swimming = false;
    this.isIndoors = false;
    this.isHidden = false;
    this.isDraggingCamera = false;
    this.activePointerId = null;
    this.punchTimer = 0;
    this.punchCooldown = 0;
    this.isSprinting = false;
    this.exitCamPullTimer = 0;
    this.vomitTimer = 0;
    this.lastInteriorFloorY = null;
    this.clearActivityPose();

    this.rig.root.visible = false;
    this.resetHurtTint();
    this.hideAllDustPuffs();
    this.hideAllVomitDroplets();

    this.body.collisionFilterMask = 0;
    this.body.position.set(0, -40, 0);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    this.body.sleep();
  }

  private recomputeEffectiveMaxHp(forceRefillIfIncreased: boolean): void {
    const safeMax = Math.max(40, Math.round(this.baseMaxHp + this.outfitDef.hpOffset));
    const wasFreshOrFull = this.hp >= this.maxHp;
    const increased = safeMax > this.maxHp;
    this.maxHp = safeMax;
    if (wasFreshOrFull || (forceRefillIfIncreased && increased)) {
      this.hp = this.maxHp;
    } else {
      this.hp = Math.min(this.hp, this.maxHp);
    }
  }

  public setMaxHp(maxHp: number): void {
    this.baseMaxHp = Math.max(1, Math.round(maxHp));
    this.recomputeEffectiveMaxHp(true);
  }

  private setMatStyle(
    mat: THREE.MeshStandardMaterial,
    colorHex: number,
    opts?: {
      emissive?: number;
      emissiveIntensity?: number;
      roughness?: number;
      metalness?: number;
    },
  ): void {
    mat.color.setHex(colorHex);
    const emHex = opts?.emissive ?? 0x000000;
    const emInt = opts?.emissiveIntensity ?? 0;
    if (opts?.roughness !== undefined) mat.roughness = opts.roughness;
    if (opts?.metalness !== undefined) mat.metalness = opts.metalness;
    const entry = this.rig.hurtMaterialMap.get(mat);
    if (entry) {
      entry.baseEmissive.setHex(emHex);
      entry.baseEmissiveIntensity = emInt;
    }
    if (this.hurtFlashTimer <= 0) {
      mat.emissive.setHex(emHex);
      mat.emissiveIntensity = emInt;
    }
  }

  public setOutfit(outfitId: OutfitId): void {
    this.outfitId = outfitId;
    this.outfitDef = getOutfitDefinition(outfitId);
    this.applyOutfitVisuals(this.outfitId);
    this.recomputeEffectiveMaxHp(false);
  }

  public getOutfit(): OutfitId {
    return this.outfitId;
  }

  public isRadiationImmune(): boolean {
    return Boolean(this.outfitDef.radiationImmune);
  }

  private applyOutfitVisuals(outfitId: OutfitId): void {
    const m = this.rig.materials;
    const p = this.rig.parts;

    // 1. Hide all optional accessory groups first (zero allocations)
    p.hazmatHelmetGroup.visible = false;
    p.hazmatPackGroup.visible = false;
    p.swimGogglesGroup.visible = false;
    p.swimWaistGroup.visible = false;
    for (let i = 0; i < p.swimLowerLegs.length; i++) p.swimLowerLegs[i].visible = false;
    for (let i = 0; i < p.swimFlippers.length; i++) p.swimFlippers[i].visible = false;
    p.parkaGroup.visible = false;
    p.beanieGroup.visible = false;
    p.beaniePomMesh.visible = false;
    for (let i = 0; i < p.crampons.length; i++) p.crampons[i].visible = false;
    p.shadesGroup.visible = false;
    p.mibTieGroup.visible = false;
    p.alienMaskGroup.visible = false;
    p.tinfoilHatGroup.visible = false;

    // 2. Restore base visibility defaults
    p.capGroup.visible = true;
    p.faceDetailsGroup.visible = true;
    p.vestZip.visible = true;
    p.stripeLow.visible = true;
    p.stripeHigh.visible = true;
    p.strapsGroup.visible = true;
    p.beltGroup.visible = true;
    for (let i = 0; i < p.bootMeshes.length; i++) p.bootMeshes[i].visible = true;
    for (let i = 0; i < p.steelToeMeshes.length; i++) p.steelToeMeshes[i].visible = true;
    for (let i = 0; i < p.soleMeshes.length; i++) p.soleMeshes[i].visible = true;

    // 3. Apply outfit-specific material colors & accessories
    switch (outfitId) {
      case 'hazmat': {
        p.capGroup.visible = false;
        p.strapsGroup.visible = false;
        p.stripeLow.visible = false;
        p.stripeHigh.visible = false;
        for (let i = 0; i < p.steelToeMeshes.length; i++) p.steelToeMeshes[i].visible = false;
        p.hazmatHelmetGroup.visible = true;
        p.hazmatPackGroup.visible = true;

        this.setMatStyle(m.vest, 0xfacc15, { emissive: 0x422006, emissiveIntensity: 0.12, roughness: 0.48, metalness: 0.08 });
        this.setMatStyle(m.pant, 0xfacc15, { emissive: 0x422006, emissiveIntensity: 0.1, roughness: 0.5, metalness: 0.08 });
        this.setMatStyle(m.sleeve, 0xfacc15, { emissive: 0x422006, emissiveIntensity: 0.1, roughness: 0.5, metalness: 0.08 });
        this.setMatStyle(m.forearm, 0xfacc15, { emissive: 0x422006, emissiveIntensity: 0.1, roughness: 0.5, metalness: 0.08 });
        this.setMatStyle(m.glove, 0x1f2937, { roughness: 0.65, metalness: 0.05 });
        this.setMatStyle(m.boot, 0x1f2937, { roughness: 0.72, metalness: 0.05 });
        this.setMatStyle(m.belt, 0x1f2937, { roughness: 0.8, metalness: 0.05 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }

      case 'swimwear': {
        p.capGroup.visible = false;
        p.strapsGroup.visible = false;
        p.stripeLow.visible = false;
        p.stripeHigh.visible = false;
        p.vestZip.visible = false;
        p.beltGroup.visible = false;
        for (let i = 0; i < p.bootMeshes.length; i++) p.bootMeshes[i].visible = false;
        for (let i = 0; i < p.steelToeMeshes.length; i++) p.steelToeMeshes[i].visible = false;
        for (let i = 0; i < p.soleMeshes.length; i++) p.soleMeshes[i].visible = false;
        p.swimGogglesGroup.visible = true;
        p.swimWaistGroup.visible = true;
        for (let i = 0; i < p.swimLowerLegs.length; i++) p.swimLowerLegs[i].visible = true;
        for (let i = 0; i < p.swimFlippers.length; i++) p.swimFlippers[i].visible = true;

        this.setMatStyle(m.skin, 0xe6ab80, { roughness: 0.72, metalness: 0.02 });
        this.setMatStyle(m.vest, 0xe6ab80, { roughness: 0.72, metalness: 0.02 });
        this.setMatStyle(m.sleeve, 0xe6ab80, { roughness: 0.72, metalness: 0.02 });
        this.setMatStyle(m.forearm, 0xe6ab80, { roughness: 0.72, metalness: 0.02 });
        this.setMatStyle(m.glove, 0xe6ab80, { roughness: 0.72, metalness: 0.02 });
        this.setMatStyle(m.pant, 0x06b6d4, { emissive: 0x083344, emissiveIntensity: 0.1, roughness: 0.68, metalness: 0.04 });
        break;
      }

      case 'cold_gear': {
        p.capGroup.visible = false;
        p.strapsGroup.visible = false;
        p.stripeLow.visible = false;
        p.stripeHigh.visible = false;
        p.vestZip.visible = false;
        for (let i = 0; i < p.steelToeMeshes.length; i++) p.steelToeMeshes[i].visible = false;
        p.parkaGroup.visible = true;
        p.beanieGroup.visible = true;
        p.beaniePomMesh.visible = true;
        for (let i = 0; i < p.crampons.length; i++) p.crampons[i].visible = true;

        this.setMatStyle(m.beanie, 0xdc2626, { roughness: 0.9, metalness: 0.02 });
        this.setMatStyle(m.vest, 0x1e3a8a, { roughness: 0.74, metalness: 0.04 });
        this.setMatStyle(m.sleeve, 0x1e3a8a, { roughness: 0.74, metalness: 0.04 });
        this.setMatStyle(m.forearm, 0x1e3a8a, { roughness: 0.74, metalness: 0.04 });
        this.setMatStyle(m.glove, 0x111827, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.pant, 0x334155, { roughness: 0.8, metalness: 0.05 });
        this.setMatStyle(m.boot, 0x1f2937, { roughness: 0.82, metalness: 0.08 });
        this.setMatStyle(m.belt, 0x0f172a, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }

      case 'hivis_orange': {
        p.capGroup.visible = false;
        p.beanieGroup.visible = true;
        p.beaniePomMesh.visible = false;

        this.setMatStyle(m.beanie, 0x1e293b, { roughness: 0.9, metalness: 0.02 });
        this.setMatStyle(m.vest, 0xff5500, { emissive: 0x661f00, emissiveIntensity: 0.22, roughness: 0.62, metalness: 0.04 });
        this.setMatStyle(m.strap, 0xd4ff00, { emissive: 0x2d3b00, emissiveIntensity: 0.12, roughness: 0.62, metalness: 0.04 });
        this.setMatStyle(m.pant, 0x1e293b, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.sleeve, 0x1e293b, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.forearm, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        this.setMatStyle(m.glove, 0xff7a1a, { roughness: 0.78, metalness: 0.05 });
        this.setMatStyle(m.boot, 0x3b281c, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.belt, 0x141b26, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }

      case 'hivis_pink': {
        p.shadesGroup.visible = true;

        this.setMatStyle(m.vest, 0xff2e93, { emissive: 0x6b0b3c, emissiveIntensity: 0.22, roughness: 0.6, metalness: 0.04 });
        this.setMatStyle(m.strap, 0xf8fafc, { roughness: 0.45, metalness: 0.2 });
        this.setMatStyle(m.pant, 0x1b2a41, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.sleeve, 0x1b2a41, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.forearm, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        this.setMatStyle(m.glove, 0xff2e93, { roughness: 0.72, metalness: 0.05 });
        this.setMatStyle(m.boot, 0x2b2019, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.cap, 0x1e293b, { roughness: 0.75, metalness: 0.05 });
        this.setMatStyle(m.capBadge, 0xff2e93, { emissive: 0x6b0b3c, emissiveIntensity: 0.2, roughness: 0.55, metalness: 0.05 });
        this.setMatStyle(m.belt, 0x141b26, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }

      case 'mib_suit': {
        p.capGroup.visible = false;
        p.strapsGroup.visible = false;
        p.stripeLow.visible = false;
        p.stripeHigh.visible = false;
        p.vestZip.visible = false;
        for (let i = 0; i < p.steelToeMeshes.length; i++) p.steelToeMeshes[i].visible = false;
        p.shadesGroup.visible = true;
        p.mibTieGroup.visible = true;

        this.setMatStyle(m.vest, 0x111827, { roughness: 0.6, metalness: 0.12 });
        this.setMatStyle(m.pant, 0x111827, { roughness: 0.64, metalness: 0.1 });
        this.setMatStyle(m.sleeve, 0x111827, { roughness: 0.62, metalness: 0.12 });
        this.setMatStyle(m.forearm, 0x111827, { roughness: 0.62, metalness: 0.12 });
        this.setMatStyle(m.glove, 0xf2c19d, { roughness: 0.76, metalness: 0.04 });
        this.setMatStyle(m.boot, 0x090d14, { roughness: 0.24, metalness: 0.35 });
        this.setMatStyle(m.belt, 0x090d14, { roughness: 0.5, metalness: 0.15 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }

      case 'alien_disguise': {
        p.capGroup.visible = false;
        p.faceDetailsGroup.visible = false;
        p.strapsGroup.visible = false;
        p.stripeLow.visible = false;
        p.stripeHigh.visible = false;
        for (let i = 0; i < p.steelToeMeshes.length; i++) p.steelToeMeshes[i].visible = false;
        p.alienMaskGroup.visible = true;

        this.setMatStyle(m.vest, 0x94a3b8, { emissive: 0x1e293b, emissiveIntensity: 0.1, roughness: 0.34, metalness: 0.45 });
        this.setMatStyle(m.pant, 0x94a3b8, { emissive: 0x1e293b, emissiveIntensity: 0.08, roughness: 0.36, metalness: 0.42 });
        this.setMatStyle(m.sleeve, 0x94a3b8, { emissive: 0x1e293b, emissiveIntensity: 0.08, roughness: 0.36, metalness: 0.42 });
        this.setMatStyle(m.forearm, 0x94a3b8, { emissive: 0x1e293b, emissiveIntensity: 0.08, roughness: 0.36, metalness: 0.42 });
        this.setMatStyle(m.glove, 0xb8c4d0, { roughness: 0.38, metalness: 0.25 });
        this.setMatStyle(m.boot, 0x475569, { roughness: 0.36, metalness: 0.48 });
        this.setMatStyle(m.belt, 0x334155, { roughness: 0.45, metalness: 0.4 });
        this.setMatStyle(m.skin, 0xb8c4d0, { roughness: 0.38, metalness: 0.22 });
        break;
      }

      case 'tinfoil_hat': {
        p.capGroup.visible = false;
        p.strapsGroup.visible = false;
        p.stripeLow.visible = false;
        p.stripeHigh.visible = false;
        p.tinfoilHatGroup.visible = true;

        this.setMatStyle(m.vest, 0x4d5d33, { roughness: 0.86, metalness: 0.04 });
        this.setMatStyle(m.sleeve, 0x4d5d33, { roughness: 0.86, metalness: 0.04 });
        this.setMatStyle(m.forearm, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        this.setMatStyle(m.glove, 0x3f4a2b, { roughness: 0.84, metalness: 0.04 });
        this.setMatStyle(m.pant, 0x6b5b3e, { roughness: 0.88, metalness: 0.04 });
        this.setMatStyle(m.boot, 0x3b281c, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.belt, 0x2d2418, { roughness: 0.86, metalness: 0.05 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }

      case 'default':
      default: {
        this.setMatStyle(m.vest, 0xd4ff00, { emissive: 0x3b4d00, emissiveIntensity: 0.16, roughness: 0.65, metalness: 0.04 });
        this.setMatStyle(m.strap, 0xff6b00, { roughness: 0.62, metalness: 0.05 });
        this.setMatStyle(m.pant, 0x1b2a41, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.sleeve, 0x1b2a41, { roughness: 0.84, metalness: 0.05 });
        this.setMatStyle(m.forearm, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        this.setMatStyle(m.glove, 0xff7a1a, { roughness: 0.78, metalness: 0.05 });
        this.setMatStyle(m.boot, 0x3b281c, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.cap, 0x0f766e, { roughness: 0.75, metalness: 0.05 });
        this.setMatStyle(m.capBadge, 0xd4ff00, { emissive: 0x3b4d00, emissiveIntensity: 0.16, roughness: 0.6, metalness: 0.05 });
        this.setMatStyle(m.belt, 0x141b26, { roughness: 0.85, metalness: 0.05 });
        this.setMatStyle(m.skin, 0xf2c19d, { roughness: 0.76, metalness: 0.05 });
        break;
      }
    }
  }

  // --- On-Foot Wheelie Bin Righting & Wheeling ---

  public isWheelingBin(): boolean {
    return this.wheeledBin !== null;
  }

  public getWheeledBin(): GrabbableEntity | null {
    return this.wheeledBin;
  }

  public getNearbyBinAction(
    grabbables: GrabbableEntity[],
  ): { action: 'release' | 'right' | 'wheel'; bin: GrabbableEntity; prompt: string } | null {
    if (!this.active) return null;
    if (this.wheeledBin) {
      return {
        action: 'release',
        bin: this.wheeledBin,
        prompt: '🗑️ [V]/[Y] Release Wheelie Bin',
      };
    }

    const px = this.body.position.x;
    const py = this.body.position.y;
    const pz = this.body.position.z;
    const maxHorizSq = 2.65 * 2.65;

    let bestBin: GrabbableEntity | null = null;
    let bestDistSq = maxHorizSq;

    for (let i = 0; i < grabbables.length; i++) {
      const g = grabbables[i];
      if (!g.isBin || g.isInHopper || g.isGrabbed || !g.mesh.visible) continue;
      const dy = Math.abs(g.body.position.y - py);
      if (dy >= 2.2) continue;
      const dx = g.body.position.x - px;
      const dz = g.body.position.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestBin = g;
      }
    }

    if (!bestBin) return null;

    const q = bestBin.body.quaternion;
    this.tmpBinQuat.set(q.x, q.y, q.z, q.w);
    const uprightDot = this.tmpBinUp.set(0, 1, 0).applyQuaternion(this.tmpBinQuat).y;

    if (uprightDot < 0.72) {
      return {
        action: 'right',
        bin: bestBin,
        prompt: '🗑️ [V]/[Y] Stand Wheelie Bin Upright',
      };
    }
    return {
      action: 'wheel',
      bin: bestBin,
      prompt: '🗑️ [V]/[Y] Wheel Bin Behind You',
    };
  }

  public rightOrWheelBin(
    grabbables: GrabbableEntity[],
  ): { action: 'released' | 'righted' | 'wheeled'; bin: GrabbableEntity } | null {
    if (!this.active) return null;

    if (this.wheeledBin) {
      const released = this.releaseWheeledBin();
      return released ? { action: 'released', bin: released } : null;
    }

    const nearby = this.getNearbyBinAction(grabbables);
    if (!nearby) return null;

    if (nearby.action === 'right') {
      const bin = nearby.bin;
      const groundY =
        this.isIndoors && this.lastInteriorFloorY !== null
          ? this.lastInteriorFloorY
          : (this.layout.getTerrainHeightAt?.(bin.body.position.x, bin.body.position.z) ?? 0);
      bin.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
      bin.body.position.y = Math.max(bin.body.position.y, groundY + 0.56);
      bin.body.velocity.set(0, 0, 0);
      bin.body.angularVelocity.set(0, 0, 0);
      bin.body.force.set(0, 0, 0);
      bin.body.torque.set(0, 0, 0);
      bin.body.wakeUp();
      bin.isTipped = false;
      bin.mesh.position.set(bin.body.position.x, bin.body.position.y, bin.body.position.z);
      bin.mesh.quaternion.set(
        bin.body.quaternion.x,
        bin.body.quaternion.y,
        bin.body.quaternion.z,
        bin.body.quaternion.w,
      );
      return { action: 'righted', bin };
    }

    if (nearby.action === 'wheel') {
      this.attachWheeledBin(nearby.bin);
      return { action: 'wheeled', bin: nearby.bin };
    }

    return null;
  }

  public attachWheeledBin(bin: GrabbableEntity): void {
    if (this.wheeledBin === bin) {
      this.syncWheeledBinTransform();
      return;
    }
    if (this.wheeledBin) {
      this.releaseWheeledBin();
    }

    this.wheeledBinSavedMask = bin.body.collisionFilterMask;
    this.wheeledBinSavedType = bin.body.type;

    bin.isGrabbed = true;
    bin.isTipped = false;
    bin.body.type = CANNON.Body.KINEMATIC;
    bin.body.collisionFilterMask = 0;
    bin.body.velocity.set(0, 0, 0);
    bin.body.angularVelocity.set(0, 0, 0);
    bin.body.force.set(0, 0, 0);
    bin.body.torque.set(0, 0, 0);

    this.wheeledBin = bin;
    this.syncWheeledBinTransform();
  }

  public releaseWheeledBin(dropPos?: THREE.Vector3): GrabbableEntity | null {
    const bin = this.wheeledBin;
    if (!bin) return null;

    this.wheeledBin = null;
    bin.isGrabbed = false;
    bin.isTipped = false;

    const restoredType =
      this.wheeledBinSavedType === CANNON.Body.KINEMATIC && this.isIndoors
        ? CANNON.Body.KINEMATIC
        : CANNON.Body.DYNAMIC;
    bin.body.type = restoredType;
    if (restoredType === CANNON.Body.DYNAMIC && bin.body.mass <= 0) {
      bin.body.mass = Math.max(1, bin.mass || 14);
    }
    bin.body.updateMassProperties();
    bin.body.collisionFilterMask = this.wheeledBinSavedMask;

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const tx = dropPos ? dropPos.x : this.body.position.x - fwdX * 0.85;
    const tz = dropPos ? dropPos.z : this.body.position.z - fwdZ * 0.85;
    let ty: number;
    if (dropPos) {
      const refFloorY =
        dropPos.y < -20
          ? Math.round(dropPos.y)
          : (this.layout.getTerrainHeightAt?.(tx, tz) ?? 0);
      ty = Math.abs(dropPos.y - refFloorY) < 0.25 ? refFloorY + 0.56 : dropPos.y;
    } else {
      const floorY =
        this.isIndoors && this.lastInteriorFloorY !== null
          ? this.lastInteriorFloorY
          : (this.layout.getTerrainHeightAt?.(tx, tz) ?? 0);
      ty = floorY + 0.56;
    }

    bin.body.position.set(tx, ty, tz);
    bin.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    bin.body.velocity.set(0, 0, 0);
    bin.body.angularVelocity.set(0, 0, 0);
    bin.body.force.set(0, 0, 0);
    bin.body.torque.set(0, 0, 0);
    bin.body.wakeUp();

    bin.mesh.position.set(tx, ty, tz);
    bin.mesh.quaternion.set(
      bin.body.quaternion.x,
      bin.body.quaternion.y,
      bin.body.quaternion.z,
      bin.body.quaternion.w,
    );

    return bin;
  }

  private syncWheeledBinTransform(): void {
    const bin = this.wheeledBin;
    if (!bin) return;

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const bx = this.body.position.x - fwdX * 0.88;
    const bz = this.body.position.z - fwdZ * 0.88;
    const playerFloorY = this.body.position.y - PLAYER_HALF_HEIGHT;
    const by = playerFloorY + 0.58;

    // Match driver facing yaw & tilt back ~26 deg (+0.45 rad) toward driver on its rear wheels
    this.tmpBinEuler.set(0.45, this.yaw, 0, 'YXZ');
    this.tmpBinQuat.setFromEuler(this.tmpBinEuler);

    bin.body.position.set(bx, by, bz);
    bin.body.quaternion.set(
      this.tmpBinQuat.x,
      this.tmpBinQuat.y,
      this.tmpBinQuat.z,
      this.tmpBinQuat.w,
    );
    bin.body.velocity.set(0, 0, 0);
    bin.body.angularVelocity.set(0, 0, 0);

    bin.mesh.position.set(bx, by, bz);
    bin.mesh.quaternion.copy(this.tmpBinQuat);
  }

  public takeDamage(amount: number, source: string): void {
    if (!this.active || amount <= 0 || this.invulnTimer > 0) return;

    this.hp = Math.max(0, this.hp - amount);
    this.invulnTimer = INVULN_DURATION;
    this.hurtFlashTimer = HURT_FLASH_DURATION;

    this.callbacks?.onPlayerHurt?.(amount, this.hp, source);

    if (this.hp <= 0) {
      this.callbacks?.onPlayerHospitalized?.();
      this.hp = this.maxHp;
      this.stamina = this.maxStamina;
      this.staminaExhausted = false;
      this.staminaRegenDelay = 0;
      this.invulnTimer = 1.0;
    }
  }

  public applyStaminaUpgrade(tier: number): void {
    const idx = THREE.MathUtils.clamp(Math.round(tier), 0, 3);
    const prevMax = this.maxStamina;
    this.maxStamina = STAMINA_MAX_TABLE[idx];
    this.staminaRegenRate = STAMINA_REGEN_TABLE[idx];
    if (this.maxStamina > prevMax) {
      this.stamina = this.maxStamina;
      this.staminaExhausted = false;
    } else {
      this.stamina = Math.min(this.stamina, this.maxStamina);
    }
  }

  public applyCombatUpgrade(tier: number): void {
    const idx = THREE.MathUtils.clamp(Math.round(tier), 0, 3);
    this.punchDamage = PUNCH_DAMAGE_TABLE[idx];
    this.punchKnockback = PUNCH_KNOCKBACK_TABLE[idx];
    this.punchStaminaCost = PUNCH_STAMINA_COST_TABLE[idx];
  }

  public getStamina(): number {
    return this.stamina;
  }

  public getMaxStamina(): number {
    return this.maxStamina;
  }

  public refillStamina(amount: number): void {
    if (amount <= 0) return;
    this.stamina = Math.min(this.maxStamina, this.stamina + amount);
  }

  public heal(amount: number): number {
    if (amount <= 0 || this.hp >= this.maxHp) return 0;
    const prev = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return this.hp - prev;
  }

  public getHp(): number {
    return this.hp;
  }

  public getMaxHp(): number {
    return this.maxHp;
  }

  public isActive(): boolean {
    return this.active;
  }

  public isSwimming(): boolean {
    return this.active && this.swimming;
  }

  public getWorldPosition(): THREE.Vector3 {
    if (!this.active) {
      return this.rig.root.position.clone();
    }
    return new THREE.Vector3(this.body.position.x, this.body.position.y, this.body.position.z);
  }

  public getBody(): CANNON.Body {
    return this.body;
  }

  public setActivityPose(
    pose: OnFootActivityPose,
    anchorPos?: THREE.Vector3,
    anchorYaw?: number,
    label?: string,
  ): void {
    if (!pose) {
      this.clearActivityPose();
      return;
    }

    if (this.wheeledBin) {
      this.releaseWheeledBin();
    }

    this.activityPose = pose;
    this.activityLabel = label ?? null;
    this.activityTimer = 0;
    this.forcedCrouch = pose === 'crouch_cover';

    if (anchorPos) {
      const tx = anchorPos.x;
      const tz = anchorPos.z;
      let ty: number;
      if (this.isIndoors && this.lastInteriorFloorY !== null) {
        const relY = anchorPos.y - this.lastInteriorFloorY;
        if (pose === 'sit' || pose === 'nap') {
          ty =
            relY > PLAYER_HALF_HEIGHT + 0.15
              ? anchorPos.y
              : this.lastInteriorFloorY + PLAYER_HALF_HEIGHT;
        } else if (relY < 0.35) {
          ty = this.lastInteriorFloorY + PLAYER_HALF_HEIGHT;
        } else {
          ty = this.lastInteriorFloorY + Math.max(PLAYER_HALF_HEIGHT, relY);
        }
      } else {
        const floorRef = this.isIndoors
          ? Math.round(anchorPos.y)
          : (this.layout.getTerrainHeightAt?.(tx, tz) ?? 0);
        const relY = anchorPos.y - floorRef;
        ty =
          relY < 0.35
            ? floorRef + PLAYER_HALF_HEIGHT + 0.02
            : anchorPos.y;
      }

      this.activityAnchorPos.set(tx, ty, tz);
      this.body.position.set(tx, ty, tz);
      this.body.velocity.set(0, 0, 0);
      this.body.angularVelocity.set(0, 0, 0);
      this.body.force.set(0, 0, 0);
      this.body.torque.set(0, 0, 0);
    } else {
      this.activityAnchorPos.set(this.body.position.x, this.body.position.y, this.body.position.z);
      this.body.velocity.set(0, 0, 0);
    }

    if (anchorYaw !== undefined && Number.isFinite(anchorYaw)) {
      this.activityAnchorYaw = wrapAngleRad(anchorYaw);
      this.yaw = this.activityAnchorYaw;
    } else {
      this.activityAnchorYaw = this.yaw;
    }

    this.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    this.rig.root.position.set(this.body.position.x, this.body.position.y, this.body.position.z);
    this.rig.root.rotation.set(0, this.yaw, 0);
  }

  public getActivityLabel(): string | null {
    return this.activityPose ? this.activityLabel : null;
  }

  public clearActivityPose(): void {
    this.activityPose = null;
    this.activityLabel = null;
    this.activityTimer = 0;
    this.forcedCrouch = false;
    this.baseTorsoPitch = 0;
    this.baseTorsoRoll = 0;
    this.rig.stancePivot.position.set(0, -PLAYER_HALF_HEIGHT, 0);
    this.rig.stancePivot.rotation.set(0, 0, 0);
  }

  public setDrunkLevel(level: number): void {
    this.drunkLevel = Math.max(0, Number.isFinite(level) ? level : 0);
  }

  public setRadiationLevel(level: number): void {
    this.radiationLevel = Math.max(0, Number.isFinite(level) ? level : 0);
  }

  private getSicknessWobble(): { wobbleNorm: number; drunkNorm: number; radNorm: number } {
    const drunkNorm =
      this.drunkLevel > 0.3 ? THREE.MathUtils.clamp((this.drunkLevel - 0.3) / 7.5, 0, 1) : 0;
    const radNorm =
      !this.outfitDef.radiationImmune && this.radiationLevel >= 35
        ? THREE.MathUtils.clamp((this.radiationLevel - 35) / 65, 0, 1)
        : 0;
    const wobbleNorm = Math.min(1, Math.max(drunkNorm, radNorm * 0.92));
    return { wobbleNorm, drunkNorm, radNorm };
  }

  public triggerVomit(): void {
    this.vomitTimer = VOMIT_DURATION;
    this.vomitSpawnAccum = 0;
  }

  private getOutdoorBounds(zPos: number, margin: number): {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  } {
    const ap = this.layout.area51?.alienPlanet;
    if (ap && zPos < -400) {
      const half = Math.max(12, ap.halfExtent - margin);
      return {
        minX: ap.centerX - half,
        maxX: ap.centerX + half,
        minZ: ap.centerZ - half,
        maxZ: ap.centerZ + half,
      };
    }
    const maxCoord = Math.max(20, this.layout.worldHalfExtent - margin);
    return {
      minX: -maxCoord,
      maxX: maxCoord,
      minZ: -maxCoord,
      maxZ: maxCoord,
    };
  }

  private clampOutdoorXZ(x: number, z: number, margin: number): { x: number; z: number } {
    const b = this.getOutdoorBounds(z, margin);
    return {
      x: THREE.MathUtils.clamp(x, b.minX, b.maxX),
      z: THREE.MathUtils.clamp(z, b.minZ, b.maxZ),
    };
  }

  public teleportTo(pos: THREE.Vector3, yaw?: number, snapCameraClearOfWall?: boolean): void {
    this.clearActivityPose();

    const isSubterranean = pos.y < -20;
    const clamped = isSubterranean ? { x: pos.x, z: pos.z } : this.clampOutdoorXZ(pos.x, pos.z, 3);
    const tx = clamped.x;
    const tz = clamped.z;

    let ty: number;
    if (isSubterranean) {
      // Pocket interiors may pass exact floorY (e.g. -180 or -179.9) or body-center Y (floorY + ~0.85)
      const roundedFloor = Math.round(pos.y);
      this.lastInteriorFloorY = Math.abs(pos.y - roundedFloor) < 0.2 ? roundedFloor : Math.floor(pos.y);
      ty =
        Math.abs(pos.y - roundedFloor) < 0.2
          ? roundedFloor + PLAYER_HALF_HEIGHT + 0.04
          : pos.y;
    } else {
      this.lastInteriorFloorY = null;
      const terrainY = this.layout.getTerrainHeightAt?.(tx, tz) ?? 0;
      ty =
        pos.y < terrainY + PLAYER_HALF_HEIGHT
          ? Math.max(pos.y, terrainY) + PLAYER_HALF_HEIGHT + 0.04
          : pos.y;
    }

    if (yaw !== undefined && Number.isFinite(yaw)) {
      const wrappedYaw = wrapAngleRad(yaw);
      this.yaw = wrappedYaw;
      this.camYaw = wrappedYaw;
      this.camPitch = 0.28;
      this.isRecenteringCam = false;
      this.timeSinceCamInput = 0;
    } else if (snapCameraClearOfWall) {
      this.camYaw = this.yaw;
      this.camPitch = 0.28;
      this.isRecenteringCam = false;
      this.timeSinceCamInput = 0;
    }

    // When exiting a building doorway, snap the camera close in front/beside the player's
    // shoulders (0.85m behind, 0.45m side, 1.95m up) and ease smoothly out over 1.1s while
    // keeping camYaw aligned with exitYaw so W walks straight away from the doorway.
    this.exitCamPullTimer = snapCameraClearOfWall ? EXIT_CAM_PULL_DURATION : 0;

    // Disable outdoor physics collisions while inside a subterranean pocket interior
    // so the overworld CANNON.Plane at y=0 never pushes the player upward into the ceiling!
    this.isIndoors = isSubterranean;
    if (this.active) {
      this.body.collisionFilterMask = isSubterranean ? 0 : PLAYER_COLLISION_MASK;
    }
    this.body.position.set(tx, ty, tz);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    this.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    if (this.active) {
      this.body.wakeUp();
    }

    this.rig.root.position.set(tx, ty, tz);
    this.rig.root.rotation.set(0, this.yaw, 0);
    if (this.wheeledBin) {
      this.syncWheeledBinTransform();
    }
    if (snapCameraClearOfWall && !isSubterranean) {
      const fwdX = Math.sin(this.camYaw);
      const fwdZ = Math.cos(this.camYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const feetY = ty - PLAYER_HALF_HEIGHT;
      this.camPos.set(
        tx - fwdX * 0.85 + rightX * 0.45,
        feetY + 1.95,
        tz - fwdZ * 0.85 + rightZ * 0.45,
      );
      this.camLookTarget.set(
        tx + fwdX * 1.6 + rightX * (0.45 * 0.55),
        feetY + CAM_PIVOT_Y,
        tz + fwdZ * 1.6 + rightZ * (0.45 * 0.55),
      );
    }
    this.cameraInitialized = false;
  }

  public update(
    dt: number,
    input: TruckInputState,
    camera: THREE.PerspectiveCamera,
    truckWorldPos: THREE.Vector3,
    inPondWater = false,
    suppressJump = false,
    interiorBounds: InteriorBounds | null = null,
  ): OnFootTelemetry {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsedTime += safeDt;

    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - safeDt);
    }
    if (this.hurtFlashTimer > 0) {
      this.hurtFlashTimer = Math.max(0, this.hurtFlashTimer - safeDt);
    }
    if (this.punchTimer > 0) {
      this.punchTimer = Math.max(0, this.punchTimer - safeDt);
    }
    if (this.punchCooldown > 0) {
      this.punchCooldown = Math.max(0, this.punchCooldown - safeDt);
    }
    if (this.vomitTimer > 0) {
      this.vomitTimer = Math.max(0, this.vomitTimer - safeDt);
    }

    this.updateDustPuffs(safeDt);
    this.updateVomitDroplets(safeDt);

    if (!this.active) {
      // Passively recover stamina while riding in the truck or mech
      this.isSprinting = false;
      if (this.staminaRegenDelay > 0) {
        this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - safeDt);
      } else if (this.stamina < this.maxStamina) {
        this.stamina = Math.min(this.maxStamina, this.stamina + this.staminaRegenRate * safeDt);
        if (this.staminaExhausted && this.stamina >= STAMINA_EXHAUSTED_UNLOCK) {
          this.staminaExhausted = false;
        }
      }

      this.body.position.set(0, -40, 0);
      this.body.velocity.set(0, 0, 0);
      this.body.angularVelocity.set(0, 0, 0);
      if (this.body.sleepState !== CANNON.Body.SLEEPING) {
        this.body.sleep();
      }
      return {
        active: false,
        worldPosition: this.rig.root.position.clone(),
        yaw: this.yaw,
        speedKmh: 0,
        hp: this.hp,
        maxHp: this.maxHp,
        stamina: this.stamina,
        maxStamina: this.maxStamina,
        isSprinting: false,
        isHidden: false,
        isCrouching: false,
        isSwimming: false,
        canEnterTruck: false,
        inServoZone: false,
      };
    }

    // Wake body if cannon-es tried to put it to sleep while standing still
    if (this.body.sleepState === CANNON.Body.SLEEPING) {
      this.body.wakeUp();
    }

    // --- Camera Orbit Input (Right Stick / Mouse Drag / Recenter) ---
    if (input.camRecenterPressed) {
      this.isRecenteringCam = true;
    }

    const hasStickOrbit = Math.abs(input.camOrbitX) > 0.001 || Math.abs(input.camOrbitY) > 0.001;
    if (hasStickOrbit) {
      this.camYaw = wrapAngleRad(this.camYaw - input.camOrbitX * 2.4 * safeDt);
      this.camPitch = THREE.MathUtils.clamp(
        this.camPitch + input.camOrbitY * 1.5 * safeDt,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX,
      );
      this.timeSinceCamInput = 0;
      this.isRecenteringCam = false;
    } else if (this.isDraggingCamera) {
      this.timeSinceCamInput = 0;
    } else {
      this.timeSinceCamInput += safeDt;
    }

    if (this.isRecenteringCam) {
      const alpha = 1 - Math.exp(-8.5 * safeDt);
      this.camYaw = wrapAngleRad(this.camYaw + shortestAngleDiff(this.camYaw, this.yaw) * alpha);
      this.camPitch = THREE.MathUtils.lerp(this.camPitch, 0.28, alpha);
      this.camZoom = THREE.MathUtils.lerp(this.camZoom, 1.0, alpha);
      if (
        Math.abs(shortestAngleDiff(this.camYaw, this.yaw)) < 0.005 &&
        Math.abs(this.camPitch - 0.28) < 0.005 &&
        Math.abs(this.camZoom - 1.0) < 0.005
      ) {
        this.isRecenteringCam = false;
      }
    }

    // --- Water Depth, Shallow Wading & Surface Swimming Check (disabled indoors) ---
    this.isIndoors = interiorBounds !== null;
    if (interiorBounds) {
      this.lastInteriorFloorY = interiorBounds.floorY;
    } else {
      this.lastInteriorFloorY = null;
    }
    this.body.collisionFilterMask = interiorBounds ? 0 : PLAYER_COLLISION_MASK;
    const water = interiorBounds
      ? undefined
      : this.layout.getWaterDepthAt?.(this.body.position.x, this.body.position.z);
    const inWater = interiorBounds ? false : water ? water.inWater : inPondWater;
    const isSurfaceSwimming =
      !interiorBounds && Boolean(water && water.inWater && water.isOcean && water.depth > 0.85);
    const isShallowWading = interiorBounds
      ? false
      : water
        ? water.inWater && !isSurfaceSwimming && (!water.isOcean || water.depth > 0.25)
        : inPondWater;
    this.swimming = isSurfaceSwimming;
    if (this.swimming && this.wheeledBin) {
      this.releaseWheeledBin();
    }

    // --- Grounded & Coyote-Time Check ---
    if (this.contactGroundTimer > 0) {
      this.contactGroundTimer = Math.max(0, this.contactGroundTimer - safeDt);
    }
    if (this.jumpLockTimer > 0) {
      this.jumpLockTimer = Math.max(0, this.jumpLockTimer - safeDt);
    }
    // Check live Cannon contacts directly so standing on static house roofs stays rock-solid
    if (!interiorBounds && !this.swimming && this.jumpLockTimer <= 0) {
      const contacts = this.world.contacts;
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        if (c.bi === this.body) {
          if (-c.ni.y > 0.42) {
            this.contactGroundTimer = Math.max(this.contactGroundTimer, 0.14);
            break;
          }
        } else if (c.bj === this.body) {
          if (c.ni.y > 0.42) {
            this.contactGroundTimer = Math.max(this.contactGroundTimer, 0.14);
            break;
          }
        }
      }
    }
    const terrainY = interiorBounds
      ? interiorBounds.floorY
      : (this.layout.getTerrainHeightAt?.(this.body.position.x, this.body.position.z) ?? 0);
    // For non-ocean pond water (!water.isOcean), clamp to Math.max(terrainY, water.floorY)
    // so the player stays firmly grounded on the pond bed (y = 0) with full animated wading stride!
    const effectiveFloorY = interiorBounds
      ? interiorBounds.floorY
      : water && water.inWater
        ? water.isOcean
          ? water.floorY
          : Math.max(terrainY, water.floorY)
        : terrainY;
    const feetY = this.body.position.y - PLAYER_HALF_HEIGHT;
    const roofSupportY =
      !interiorBounds && !this.swimming
        ? this.getStaticRoofSupportY(this.body.position.x, this.body.position.z, feetY)
        : null;
    const groundSupportY =
      roofSupportY !== null ? Math.max(effectiveFloorY, roofSupportY) : effectiveFloorY;
    const nearFloor =
      !this.swimming &&
      this.body.position.y <= groundSupportY + PLAYER_HALF_HEIGHT + 0.22 &&
      this.body.velocity.y <= 3.5;
    const isGrounded =
      !this.swimming &&
      this.jumpLockTimer <= 0 &&
      this.body.velocity.y <= 3.5 &&
      (this.contactGroundTimer > 0 || nearFloor);

    if (isGrounded) {
      if (!this.wasGrounded && !inWater) {
        this.spawnBurstDust(this.body.position.x, feetY + 0.05, this.body.position.z, 4, 1.5);
      }
      this.coyoteTimer = COYOTE_TIME;
    } else if (this.swimming) {
      this.coyoteTimer = 0;
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - safeDt);
    }
    this.wasGrounded = isGrounded;

    // --- Camera-Relative Movement Input ---
    // Camera looks horizontally along (sin(camYaw), 0, cos(camYaw)); right is (-cos(camYaw), 0, sin(camYaw))
    this.tmpCamFwd.set(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
    this.tmpCamRight.set(-Math.cos(this.camYaw), 0, Math.sin(this.camYaw));

    const stickFwd = this.pollGamepadLeftStickY();
    const moveFwd = Math.abs(input.throttle) >= Math.abs(stickFwd) ? input.throttle : stickFwd;
    const moveRight = input.steer;

    this.tmpMoveDir
      .set(0, 0, 0)
      .addScaledVector(this.tmpCamFwd, moveFwd)
      .addScaledVector(this.tmpCamRight, moveRight);

    const moveMag = Math.min(1, this.tmpMoveDir.length());
    if (moveMag > 0.04) {
      this.tmpMoveDir.normalize();
    } else {
      this.tmpMoveDir.set(0, 0, 0);
    }

    // --- Active Activity Pose Handling (Sit / Nap / Treadmill / Lift / Crouch Cover) ---
    let exitedPoseByJump = false;
    if (this.activityPose) {
      this.activityTimer += safeDt;
      const isRestPose = this.activityPose === 'nap' || this.activityPose === 'sit';
      const minCancelTime = isRestPose ? 0.45 : 0.0;
      const canCancelMove = this.activityTimer >= minCancelTime && moveMag > 0.25;
      const wantsJumpExit =
        this.activityTimer >= Math.max(0.16, minCancelTime) &&
        (this.keysDown.has('Space') || (input.armActionPressed && !suppressJump));
      if (canCancelMove || wantsJumpExit) {
        const prevYaw = this.activityAnchorYaw;
        this.clearActivityPose();
        // Step slightly clear of the furniture so collider push-out doesn't snag
        const stepX = moveMag > 0.25 ? this.tmpMoveDir.x : Math.sin(prevYaw);
        const stepZ = moveMag > 0.25 ? this.tmpMoveDir.z : Math.cos(prevYaw);
        this.body.position.x += stepX * 0.52;
        this.body.position.z += stepZ * 0.52;
        if (wantsJumpExit) {
          exitedPoseByJump = true;
        }
      }
    }

    // --- Crouch (manual KeyC/Ctrl OR forcedCrouch while in crouch_cover) ---
    this.isCrouching =
      !this.swimming &&
      (this.forcedCrouch ||
        this.keysDown.has('KeyC') ||
        this.keysDown.has('ControlLeft') ||
        this.keysDown.has('ControlRight'));

    // --- Stamina-Gated Sprinting (Works Like Truck Boost!) ---
    if (this.staminaExhausted && this.stamina >= STAMINA_EXHAUSTED_UNLOCK) {
      this.staminaExhausted = false;
    }

    const wantsSprint =
      !this.isCrouching &&
      (this.keysDown.has('ShiftLeft') ||
        this.keysDown.has('ShiftRight') ||
        this.shiftHeld ||
        input.boost);
    const minSprintStamina = this.isSprinting ? 0.01 : 2.0;

    if (wantsSprint && moveMag > 0.04 && !this.staminaExhausted && this.stamina > minSprintStamina) {
      this.isSprinting = true;
      this.stamina = Math.max(
        0,
        this.stamina - STAMINA_SPRINT_DRAIN * this.outfitDef.sprintStaminaMult * safeDt,
      );
      this.staminaRegenDelay = STAMINA_SPRINT_REGEN_DELAY;
      if (this.stamina <= 0) {
        this.staminaExhausted = true;
        this.isSprinting = false;
      }
    } else {
      this.isSprinting = false;
      if (this.staminaRegenDelay > 0) {
        this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - safeDt);
      } else if (this.stamina < this.maxStamina) {
        this.stamina = Math.min(this.maxStamina, this.stamina + this.staminaRegenRate * safeDt);
        if (this.staminaExhausted && this.stamina >= STAMINA_EXHAUSTED_UNLOCK) {
          this.staminaExhausted = false;
        }
      }
    }

    let targetSpeed: number;
    if (this.activityPose) {
      targetSpeed = 0;
    } else if (this.swimming) {
      const swimBaseSpeed =
        (this.isSprinting ? SWIM_SPRINT_SPEED : SWIM_SPEED) * this.outfitDef.swimSpeedMult;
      targetSpeed = swimBaseSpeed * moveMag;
    } else {
      const baseMaxSpeed =
        (this.isCrouching ? CROUCH_SPEED : this.isSprinting ? SPRINT_SPEED : WALK_SPEED) *
        this.outfitDef.speedMult;
      const vomitSpeedMult = this.vomitTimer > 0 ? 0.28 : 1.0;
      targetSpeed =
        baseMaxSpeed * (isShallowWading ? WADE_SPEED_MULT : 1.0) * vomitSpeedMult * moveMag;
    }

    let targetVx = this.tmpMoveDir.x * targetSpeed;
    let targetVz = this.tmpMoveDir.z * targetSpeed;

    // Wandering lateral drunk & radiation-sickness sway when tipsy/irradiated
    const { wobbleNorm, radNorm } = this.getSicknessWobble();
    if (!this.activityPose && wobbleNorm > 0) {
      const swayWave =
        Math.sin(this.elapsedTime * 2.1) * 0.65 +
        Math.sin(this.elapsedTime * 3.7 + 1.3) * 0.35;
      const dirX = moveMag > 0.04 ? this.tmpMoveDir.x : Math.sin(this.yaw);
      const dirZ = moveMag > 0.04 ? this.tmpMoveDir.z : Math.cos(this.yaw);
      const swayRightX = -dirZ;
      const swayRightZ = dirX;
      const swayAmp =
        moveMag > 0.04
          ? swayWave * (1.15 + wobbleNorm * 2.55)
          : this.drunkLevel > 2.2 || radNorm > 0.35
            ? swayWave * wobbleNorm * 0.55
            : 0;
      targetVx += swayRightX * swayAmp;
      targetVz += swayRightZ * swayAmp;
    }

    // Alpine black-ice & steep ski-slope traction (Cold Gear crampons grant full grip & uphill climb!)
    const hasIceAndSlopeGrip = Boolean(this.outfitDef.iceAndSlopeGrip);
    const onIce =
      !interiorBounds &&
      !this.swimming &&
      isGrounded &&
      !hasIceAndSlopeGrip &&
      Boolean(this.layout.isOnIce?.(this.body.position.x, this.body.position.z));

    const alpine = this.layout.alpine;
    const onAlpineSlope =
      !interiorBounds &&
      !this.swimming &&
      Boolean(
        alpine &&
          alpine.enabled &&
          this.body.position.x > alpine.slopeStartX &&
          this.body.position.x < alpine.summitStartX,
      );

    if (onAlpineSlope && isGrounded && alpine && !this.activityPose) {
      const slopeBlend = THREE.MathUtils.clamp(
        (this.body.position.x - alpine.slopeStartX) / 4.0,
        0,
        1,
      );
      if (!hasIceAndSlopeGrip) {
        // Without Alpine Crampons, steep icy ski slopes push boots downhill and fight uphill steps
        if (targetVx > 0) {
          targetVx *= THREE.MathUtils.lerp(1.0, 0.28, slopeBlend);
        }
        targetVx -= 3.4 * slopeBlend;
      }
    }

    const accelLambda = this.swimming
      ? moveMag > 0.04
        ? this.isSprinting
          ? 9.2
          : 6.8
        : 4.4
      : onIce
        ? 3.2
        : onAlpineSlope && hasIceAndSlopeGrip && isGrounded
          ? moveMag > 0.04
            ? 20.0
            : 18.0
          : isGrounded
            ? moveMag > 0.04
              ? this.isSprinting
                ? 18.5
                : 14.0
              : 12.5
            : this.isSprinting
              ? 6.5
              : 4.5;
    const velBlend = 1 - Math.exp(-accelLambda * safeDt);
    this.body.velocity.x += (targetVx - this.body.velocity.x) * velBlend;
    this.body.velocity.z += (targetVz - this.body.velocity.z) * velBlend;

    // Crampons uphill slope climb assist: match slope gradient smoothly so driver walks straight up Mt. Snowy!
    if (
      onAlpineSlope &&
      hasIceAndSlopeGrip &&
      isGrounded &&
      alpine &&
      !this.activityPose &&
      this.jumpLockTimer <= 0
    ) {
      const slopeGrad =
        alpine.summitY / Math.max(1, alpine.summitStartX - alpine.slopeStartX);
      if (this.body.velocity.x > 0.05) {
        this.body.velocity.y = Math.max(
          this.body.velocity.y,
          this.body.velocity.x * slopeGrad + 0.35,
        );
      } else if (moveMag <= 0.04) {
        this.body.velocity.x = 0;
        this.body.velocity.z = 0;
        if (this.body.velocity.y < 0) {
          this.body.velocity.y = 0;
        }
      }
    }

    // Lock body cleanly onto furniture anchor while actively in an activity pose
    if (this.activityPose) {
      this.body.position.set(
        this.activityAnchorPos.x,
        this.activityAnchorPos.y,
        this.activityAnchorPos.z,
      );
      this.body.velocity.set(0, 0, 0);
      this.body.angularVelocity.set(0, 0, 0);
      this.body.force.set(0, 0, 0);
      this.body.torque.set(0, 0, 0);
    }

    // Snap very tiny drift to zero when standing still (and sober / non-irradiated)
    if (
      !this.activityPose &&
      moveMag <= 0.04 &&
      isGrounded &&
      this.drunkLevel <= 2.2 &&
      radNorm < 0.35 &&
      (!onAlpineSlope || hasIceAndSlopeGrip)
    ) {
      const horizSq =
        this.body.velocity.x * this.body.velocity.x +
        this.body.velocity.z * this.body.velocity.z;
      if (horizSq < 0.015) {
        this.body.velocity.x = 0;
        this.body.velocity.z = 0;
      }
    }

    // --- Buoyant Surface Floating (head & shoulders stay cleanly above water — cannot dive!) ---
    if (this.swimming && water) {
      const waveBob = Math.sin(this.elapsedTime * 2.8) * 0.045;
      const targetY = water.surfaceY - 0.15 + waveBob;
      const yError = targetY - this.body.position.y;
      const floatAlpha = 1 - Math.exp(-8.5 * safeDt);
      this.body.position.y += yError * floatAlpha;
      // Damp vertical velocity and apply gentle upward counter-gravity so cannon-es step doesn't pull swimmer under
      this.body.velocity.y =
        this.body.velocity.y * Math.exp(-9.5 * safeDt) + yError * 5.2 + 14.5 * safeDt * 0.55;
      const minSwimY = water.surfaceY - 0.28;
      if (this.body.position.y < minSwimY) {
        this.body.position.y = minSwimY;
        if (this.body.velocity.y < 0) this.body.velocity.y = 0;
      }
    }

    // --- Jumping (Space / armActionPressed, with 0.12s coyote-time; disabled while surface swimming or posed) ---
    const jumpAllowed =
      !this.activityPose &&
      !exitedPoseByJump &&
      !this.swimming &&
      (!suppressJump || this.keysDown.has('Space'));
    if (input.armActionPressed && jumpAllowed && this.coyoteTimer > 0) {
      this.body.velocity.y = JUMP_VELOCITY;
      this.coyoteTimer = 0;
      this.contactGroundTimer = 0;
      this.jumpLockTimer = 0.12;
      this.wasGrounded = false;
      if (!inWater) {
        this.spawnBurstDust(this.body.position.x, feetY + 0.05, this.body.position.z, 4, 1.85);
      }
    }

    // --- On-Foot Punch / Shove (F / Left-Click / Gamepad X) ---
    if (
      !this.activityPose &&
      input.punchPressed &&
      this.punchCooldown <= 0 &&
      this.stamina >= this.punchStaminaCost * 0.5
    ) {
      this.stamina = Math.max(0, this.stamina - Math.min(this.stamina, this.punchStaminaCost));
      this.staminaRegenDelay = Math.max(this.staminaRegenDelay, STAMINA_PUNCH_REGEN_DELAY);
      if (this.stamina <= 0) {
        this.staminaExhausted = true;
      }
      this.performPunch();
    }

    // Re-evaluate active interior bounds AFTER performPunch() because punching a cracked
    // jail cell wall can teleport the player outdoors mid-frame (flipping this.isIndoors -> false)!
    const activeInteriorBounds = this.isIndoors ? interiorBounds : null;
    const exitedInteriorMidFrame = interiorBounds !== null && activeInteriorBounds === null;

    // --- Playable World / Interior Bounds & Furniture Collisions ---
    if (activeInteriorBounds) {
      // 1. Resolve 2D circle-vs-AABB collisions against furniture, counters, beds, shelves & partition walls
      //    (2 iterations so corners resolve cleanly; skipped while seated/napping/exercising in an activity pose!)
      if (!this.activityPose && activeInteriorBounds.colliders && activeInteriorBounds.colliders.length > 0) {
        const rSq = PLAYER_RADIUS * PLAYER_RADIUS;
        for (let iter = 0; iter < 2; iter++) {
          for (let i = 0; i < activeInteriorBounds.colliders.length; i++) {
            const col = activeInteriorBounds.colliders[i];
            const px = this.body.position.x;
            const pz = this.body.position.z;
            const cx = THREE.MathUtils.clamp(px, col.minX, col.maxX);
            const cz = THREE.MathUtils.clamp(pz, col.minZ, col.maxZ);
            const dx = px - cx;
            const dz = pz - cz;
            const distSq = dx * dx + dz * dz;
            if (distSq < rSq) {
              if (distSq > 1e-8) {
                const dist = Math.sqrt(distSq);
                const nx = dx / dist;
                const nz = dz / dist;
                const push = PLAYER_RADIUS - dist;
                this.body.position.x += nx * push;
                this.body.position.z += nz * push;
                const vn = this.body.velocity.x * nx + this.body.velocity.z * nz;
                if (vn < 0) {
                  this.body.velocity.x -= vn * nx;
                  this.body.velocity.z -= vn * nz;
                }
              } else {
                const dLeft = px - col.minX;
                const dRight = col.maxX - px;
                const dTop = pz - col.minZ;
                const dBottom = col.maxZ - pz;
                const minD = Math.min(dLeft, dRight, dTop, dBottom);
                if (minD === dLeft) {
                  this.body.position.x = col.minX - PLAYER_RADIUS;
                  if (this.body.velocity.x > 0) this.body.velocity.x = 0;
                } else if (minD === dRight) {
                  this.body.position.x = col.maxX + PLAYER_RADIUS;
                  if (this.body.velocity.x < 0) this.body.velocity.x = 0;
                } else if (minD === dTop) {
                  this.body.position.z = col.minZ - PLAYER_RADIUS;
                  if (this.body.velocity.z > 0) this.body.velocity.z = 0;
                } else {
                  this.body.position.z = col.maxZ + PLAYER_RADIUS;
                  if (this.body.velocity.z < 0) this.body.velocity.z = 0;
                }
              }
            }
          }
        }
      }

      // 2. Clamp to outer interior walls
      if (this.body.position.x > activeInteriorBounds.maxX) {
        this.body.position.x = activeInteriorBounds.maxX;
        if (this.body.velocity.x > 0) this.body.velocity.x = 0;
      } else if (this.body.position.x < activeInteriorBounds.minX) {
        this.body.position.x = activeInteriorBounds.minX;
        if (this.body.velocity.x < 0) this.body.velocity.x = 0;
      }
      if (this.body.position.z > activeInteriorBounds.maxZ) {
        this.body.position.z = activeInteriorBounds.maxZ;
        if (this.body.velocity.z > 0) this.body.velocity.z = 0;
      } else if (this.body.position.z < activeInteriorBounds.minZ) {
        this.body.position.z = activeInteriorBounds.minZ;
        if (this.body.velocity.z < 0) this.body.velocity.z = 0;
      }

      // 3. Firm interior floor & ceiling support (works even without a cannon-es floor plane at floorY)
      const minFloorY = activeInteriorBounds.floorY + PLAYER_HALF_HEIGHT;
      if (this.body.position.y <= minFloorY) {
        this.body.position.y = minFloorY;
        this.body.velocity.y = Math.max(0, this.body.velocity.y);
      }
      const maxCeilingY = activeInteriorBounds.ceilingY - PLAYER_HALF_HEIGHT - 0.1;
      if (maxCeilingY > minFloorY && this.body.position.y > maxCeilingY) {
        this.body.position.y = maxCeilingY;
        if (this.body.velocity.y > 0) this.body.velocity.y = 0;
      }
    } else {
      const bounds = this.getOutdoorBounds(this.body.position.z, 3);
      if (this.body.position.x > bounds.maxX) {
        this.body.position.x = bounds.maxX;
        if (this.body.velocity.x > 0) this.body.velocity.x = 0;
      } else if (this.body.position.x < bounds.minX) {
        this.body.position.x = bounds.minX;
        if (this.body.velocity.x < 0) this.body.velocity.x = 0;
      }
      if (this.body.position.z > bounds.maxZ) {
        this.body.position.z = bounds.maxZ;
        if (this.body.velocity.z > 0) this.body.velocity.z = 0;
      } else if (this.body.position.z < bounds.minZ) {
        this.body.position.z = bounds.minZ;
        if (this.body.velocity.z < 0) this.body.velocity.z = 0;
      }

      // Safety floor recovery relative to effective ground/seabed height (skipped while floating on surface)
      if (!this.swimming) {
        const outdoorFloorY = exitedInteriorMidFrame
          ? (this.layout.getTerrainHeightAt?.(this.body.position.x, this.body.position.z) ?? 0)
          : effectiveFloorY;
        const minSafeY = outdoorFloorY + PLAYER_HALF_HEIGHT - 0.15;
        if (this.body.position.y < minSafeY) {
          this.body.position.y = outdoorFloorY + PLAYER_HALF_HEIGHT;
          if (this.body.velocity.y < 0) this.body.velocity.y = 0;
        }
      }
    }

    // --- Facing Yaw & Gentle Camera Trail ---
    if (this.activityPose) {
      this.yaw = this.activityAnchorYaw;
    } else if (!exitedInteriorMidFrame && moveMag > 0.08) {
      const desiredYaw = Math.atan2(this.tmpMoveDir.x, this.tmpMoveDir.z);
      const turnAlpha = 1 - Math.exp(-12.5 * safeDt);
      this.yaw = wrapAngleRad(this.yaw + shortestAngleDiff(this.yaw, desiredYaw) * turnAlpha);

      // Gently trail camera behind worker when moving forward/diagonally and not manually orbiting
      if (
        !this.isDraggingCamera &&
        !hasStickOrbit &&
        !this.isRecenteringCam &&
        this.timeSinceCamInput > 1.8 &&
        moveFwd > 0.15 &&
        Math.abs(moveRight) > 0.1
      ) {
        const trailAlpha = 1 - Math.exp(-1.4 * safeDt);
        this.camYaw = wrapAngleRad(
          this.camYaw + shortestAngleDiff(this.camYaw, this.yaw) * trailAlpha,
        );
      }
    }

    // Re-lock rest pose (nap/sit) cleanly after bounds checks so physics collisions never bounce driver off bed/chair
    if (this.activityPose === 'nap' || this.activityPose === 'sit') {
      this.body.position.set(
        this.activityAnchorPos.x,
        this.activityAnchorPos.y,
        this.activityAnchorPos.z,
      );
      this.body.velocity.set(0, 0, 0);
      this.body.angularVelocity.set(0, 0, 0);
      this.body.force.set(0, 0, 0);
      this.body.torque.set(0, 0, 0);
    }

    // Keep physics orientation upright & aligned with yaw
    this.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    this.body.angularVelocity.set(0, 0, 0);

    // --- Sync Visual Mesh, Wheeled Bin & Procedural Animation ---
    this.tmpWorldPos.set(this.body.position.x, this.body.position.y, this.body.position.z);
    this.rig.root.position.copy(this.tmpWorldPos);
    this.rig.root.rotation.set(0, this.yaw, 0);

    if (this.wheeledBin) {
      if (this.wheeledBin.isInHopper || !this.wheeledBin.mesh.visible) {
        this.releaseWheeledBin();
      } else {
        this.syncWheeledBinTransform();
      }
    }

    const actualSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    const isActivelySprinting =
      !this.swimming &&
      this.isSprinting &&
      !this.isCrouching &&
      actualSpeed > WALK_SPEED * this.outfitDef.speedMult + 0.5;

    // Sprint footstep dust puffs behind alternating boots
    if (isGrounded && !inWater && isActivelySprinting) {
      this.sprintDustTimer -= safeDt;
      if (this.sprintDustTimer <= 0) {
        this.sprintDustTimer = 0.075;
        this.sprintFootSide = this.sprintFootSide === 1 ? -1 : 1;
        const fwdX = Math.sin(this.yaw);
        const fwdZ = Math.cos(this.yaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const puffX = this.tmpWorldPos.x - fwdX * 0.28 + rightX * (this.sprintFootSide * 0.16);
        const puffZ = this.tmpWorldPos.z - fwdZ * 0.28 + rightZ * (this.sprintFootSide * 0.16);
        const puffY = this.tmpWorldPos.y - PLAYER_HALF_HEIGHT + 0.06;
        this.spawnDustPuff(
          puffX,
          puffY,
          puffZ,
          -fwdX * 1.15 + (Math.random() - 0.5) * 0.5,
          0.65 + Math.random() * 0.45,
          -fwdZ * 1.15 + (Math.random() - 0.5) * 0.5,
          0.9 + Math.random() * 0.4,
          0.34 + Math.random() * 0.12,
        );
      }
    } else {
      this.sprintDustTimer = 0;
    }

    // Spawn bright lime/olive-green vomit droplets during active retching window
    if (this.vomitTimer > 0.25) {
      this.vomitSpawnAccum += safeDt * 28;
      const fwdX = Math.sin(this.yaw);
      const fwdZ = Math.cos(this.yaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const vomitFloorY = activeInteriorBounds
        ? activeInteriorBounds.floorY
        : roofSupportY !== null
          ? Math.max(
              this.layout.getTerrainHeightAt?.(this.tmpWorldPos.x, this.tmpWorldPos.z) ?? 0,
              roofSupportY,
            )
          : (this.layout.getTerrainHeightAt?.(this.tmpWorldPos.x, this.tmpWorldPos.z) ?? 0);
      while (this.vomitSpawnAccum >= 1) {
        this.vomitSpawnAccum -= 1;
        const spread = (Math.random() - 0.5) * 0.9;
        const fwdSpeed = 1.85 + Math.random() * 1.45;
        this.spawnVomitDroplet(
          this.tmpWorldPos.x + fwdX * 0.42 + rightX * ((Math.random() - 0.5) * 0.08),
          this.tmpWorldPos.y - PLAYER_HALF_HEIGHT + 1.12,
          this.tmpWorldPos.z + fwdZ * 0.42 + rightZ * ((Math.random() - 0.5) * 0.08),
          fwdX * fwdSpeed + rightX * spread,
          0.35 + Math.random() * 0.95,
          fwdZ * fwdSpeed + rightZ * spread,
          vomitFloorY,
          0.85 + Math.random() * 0.65,
        );
      }
    }

    this.updateCharacterAnimation(
      safeDt,
      actualSpeed,
      isGrounded,
      isShallowWading,
      isActivelySprinting,
      this.swimming,
      this.isSprinting,
    );
    this.updateHurtFeedback();

    // --- Smooth Over-the-Shoulder Camera ---
    this.updateCamera(safeDt, camera, isActivelySprinting, activeInteriorBounds);

    // --- Stealth / Hiding & Zone Detection ---
    this.isHidden =
      this.activityPose === 'crouch_cover'
        ? true
        : activeInteriorBounds
          ? false
          : this.computeIsHidden(this.tmpWorldPos);
    const canEnterTruck = activeInteriorBounds
      ? false
      : Math.hypot(this.tmpWorldPos.x - truckWorldPos.x, this.tmpWorldPos.z - truckWorldPos.z) <
        ENTER_TRUCK_RADIUS;
    const inServoZone = activeInteriorBounds
      ? false
      : this.layout.isInServoZone(this.tmpWorldPos.x, this.tmpWorldPos.z);

    return {
      active: true,
      worldPosition: this.tmpWorldPos.clone(),
      yaw: this.yaw,
      speedKmh: actualSpeed * 3.6,
      hp: this.hp,
      maxHp: this.maxHp,
      stamina: this.stamina,
      maxStamina: this.maxStamina,
      isSprinting: this.isSprinting,
      isHidden: this.isHidden,
      isCrouching: this.isCrouching,
      isSwimming: this.swimming,
      canEnterTruck,
      inServoZone,
    };
  }

  private computeIsHidden(pos: THREE.Vector3): boolean {
    // Must be away from the middle of open roads (|x - rx| > 5.5 and |z - rz| > 5.5)
    for (let i = 0; i < ROAD_X_COORDS.length; i++) {
      if (Math.abs(pos.x - ROAD_X_COORDS[i]) <= ROAD_EXPOSURE_HALF_W) {
        return false;
      }
    }
    for (let i = 0; i < ROAD_Z_COORDS.length; i++) {
      if (Math.abs(pos.z - ROAD_Z_COORDS[i]) <= ROAD_EXPOSURE_HALF_W) {
        return false;
      }
    }

    if (this.isCrouching) {
      return true;
    }

    // Inside NW Park greenery
    if (pos.x >= -68 && pos.x <= -8 && pos.z >= -68 && pos.z <= -8) {
      return true;
    }

    // Tucked near a house wall / behind a building
    const houses = this.layout.houses;
    const hideDistSq = HOUSE_HIDE_RADIUS * HOUSE_HIDE_RADIUS;
    for (let i = 0; i < houses.length; i++) {
      const hp = houses[i].housePos;
      const dx = pos.x - hp.x;
      const dz = pos.z - hp.z;
      if (dx * dx + dz * dz < hideDistSq) {
        return true;
      }
    }

    return false;
  }

  private performPunch(): void {
    this.punchTimer = PUNCH_DURATION;
    this.punchCooldown = PUNCH_COOLDOWN;
    this.punchSide = this.punchSide === 1 ? -1 : 1;

    const forwardDir = this.getForwardDir(new THREE.Vector3());
    const px = this.body.position.x;
    const py = this.body.position.y;
    const pz = this.body.position.z;
    const feetY = py - PLAYER_HALF_HEIGHT;

    const punchPos = new THREE.Vector3(
      px + forwardDir.x * PUNCH_HIT_FORWARD,
      feetY + PUNCH_HIT_Y_OFFSET,
      pz + forwardDir.z * PUNCH_HIT_FORWARD,
    );

    this.callbacks?.onPunch?.(punchPos, forwardDir, this.punchDamage, this.punchKnockback);

    // Subtle punch air-puff at the fist
    this.spawnDustPuff(
      punchPos.x,
      punchPos.y,
      punchPos.z,
      forwardDir.x * 2.2,
      0.5,
      forwardDir.z * 2.2,
      0.75,
      0.22,
    );

    // Directly shove nearby dynamic bodies (locals, cops, bins, props) within 2.4m in front
    const rangeSq = PUNCH_RANGE * PUNCH_RANGE;
    const bodies = this.world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (
        b === this.body ||
        b.mass <= 0 ||
        b.mass >= 250 ||
        b.collisionFilterMask === 0 ||
        (!this.isIndoors && b.position.y < -4)
      ) {
        continue;
      }

      const dx = b.position.x - px;
      const dy = b.position.y - py;
      const dz = b.position.z - pz;
      if (Math.abs(dy) > 2.1) continue;

      const horizDistSq = dx * dx + dz * dz;
      if (horizDistSq > rangeSq) continue;

      const horizDist = Math.sqrt(horizDistSq);
      const fwdDot = dx * forwardDir.x + dz * forwardDir.z;
      if (horizDist > 0.55) {
        if (fwdDot / horizDist < 0.22) continue;
      } else if (fwdDot < -0.2) {
        continue;
      }

      let pushX = forwardDir.x;
      let pushZ = forwardDir.z;
      if (horizDist > 0.05) {
        pushX = forwardDir.x * 0.72 + (dx / horizDist) * 0.28;
        pushZ = forwardDir.z * 0.72 + (dz / horizDist) * 0.28;
        const pushLen = Math.hypot(pushX, pushZ);
        if (pushLen > 1e-4) {
          pushX /= pushLen;
          pushZ /= pushLen;
        }
      }

      const closeFactor = 1 - Math.min(1, horizDist / PUNCH_RANGE);
      const outwardSpeed = this.punchKnockback * (0.9 + closeFactor * 0.35);
      const upwardSpeed = 2.8 + (this.punchKnockback / 18.5) * 2.2;

      b.wakeUp();
      this.tmpImpulse.set(
        pushX * outwardSpeed * b.mass,
        upwardSpeed * b.mass,
        pushZ * outwardSpeed * b.mass,
      );
      b.applyImpulse(this.tmpImpulse);

      // Add a fun tumble spin to free-rotating props/bins
      if (b.angularFactor.lengthSquared() > 0.01) {
        b.angularVelocity.x += -pushZ * 4.2;
        b.angularVelocity.z += pushX * 4.2;
      }
    }
  }

  private spawnDustPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    baseScale: number,
    maxAge: number,
  ): void {
    const puff = this.dustPuffs[this.dustCursor];
    this.dustCursor = (this.dustCursor + 1) % this.dustPuffs.length;
    puff.active = true;
    puff.age = 0;
    puff.maxAge = maxAge;
    puff.baseScale = baseScale;
    puff.vel.set(vx, vy, vz);
    puff.mesh.position.set(x, y, z);
    puff.mesh.scale.setScalar(baseScale * 0.45);
    puff.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI,
    );
    puff.mesh.visible = true;
  }

  private spawnBurstDust(x: number, y: number, z: number, count: number, spreadSpeed: number): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.6;
      const spd = spreadSpeed * (0.65 + Math.random() * 0.45);
      this.spawnDustPuff(
        x + Math.cos(angle) * 0.16,
        y,
        z + Math.sin(angle) * 0.16,
        Math.cos(angle) * spd,
        0.55 + Math.random() * 0.45,
        Math.sin(angle) * spd,
        0.95 + Math.random() * 0.4,
        0.32 + Math.random() * 0.12,
      );
    }
  }

  private updateDustPuffs(dt: number): void {
    const drag = Math.exp(-4.2 * dt);
    for (let i = 0; i < this.dustPuffs.length; i++) {
      const puff = this.dustPuffs[i];
      if (!puff.active) continue;
      puff.age += dt;
      if (puff.age >= puff.maxAge) {
        puff.active = false;
        puff.mesh.visible = false;
        continue;
      }
      puff.mesh.position.addScaledVector(puff.vel, dt);
      puff.vel.multiplyScalar(drag);
      puff.vel.y += 0.35 * dt;

      const t = puff.age / puff.maxAge;
      const scaleCurve = t < 0.25 ? 0.45 + (t / 0.25) * 0.75 : (1 - (t - 0.25) / 0.75) * 1.2;
      puff.mesh.scale.setScalar(Math.max(0.01, puff.baseScale * scaleCurve));
    }
  }

  private hideAllDustPuffs(): void {
    for (let i = 0; i < this.dustPuffs.length; i++) {
      const puff = this.dustPuffs[i];
      puff.active = false;
      puff.mesh.visible = false;
    }
  }

  private spawnVomitDroplet(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    floorY: number,
    baseScale: number,
  ): void {
    const drop = this.vomitDroplets[this.vomitCursor];
    this.vomitCursor = (this.vomitCursor + 1) % this.vomitDroplets.length;
    drop.active = true;
    drop.splatted = false;
    drop.age = 0;
    drop.maxAge = 2.4 + Math.random() * 0.9;
    drop.floorY = floorY;
    drop.baseScale = baseScale;
    drop.vel.set(vx, vy, vz);
    drop.mesh.position.set(x, y, z);
    drop.mesh.scale.setScalar(baseScale);
    drop.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI,
    );
    drop.mesh.visible = true;
  }

  private updateVomitDroplets(dt: number): void {
    for (let i = 0; i < this.vomitDroplets.length; i++) {
      const drop = this.vomitDroplets[i];
      if (!drop.active) continue;
      drop.age += dt;
      if (drop.age >= drop.maxAge) {
        drop.active = false;
        drop.mesh.visible = false;
        continue;
      }

      if (!drop.splatted) {
        drop.vel.y -= 12.5 * dt;
        drop.mesh.position.addScaledVector(drop.vel, dt);
        drop.mesh.rotation.x += dt * 7.5;
        drop.mesh.rotation.z += dt * 5.2;
        if (drop.mesh.position.y <= drop.floorY + 0.035) {
          drop.mesh.position.y = drop.floorY + 0.02;
          drop.vel.set(0, 0, 0);
          drop.splatted = true;
          drop.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
          drop.mesh.scale.set(drop.baseScale * 1.65, drop.baseScale * 0.24, drop.baseScale * 1.65);
        }
      } else {
        const t = drop.age / drop.maxAge;
        if (t > 0.72) {
          const shrink = Math.max(0.01, 1 - (t - 0.72) / 0.28);
          drop.mesh.scale.set(
            drop.baseScale * 1.65 * shrink,
            drop.baseScale * 0.24 * shrink,
            drop.baseScale * 1.65 * shrink,
          );
        }
      }
    }
  }

  private hideAllVomitDroplets(): void {
    for (let i = 0; i < this.vomitDroplets.length; i++) {
      const drop = this.vomitDroplets[i];
      drop.active = false;
      drop.splatted = false;
      drop.mesh.visible = false;
    }
  }

  private updateCharacterAnimation(
    dt: number,
    actualSpeed: number,
    isGrounded: boolean,
    isWading: boolean,
    isSprinting: boolean,
    isSwimming: boolean,
    wantsSprint: boolean,
  ): void {
    // --- Indoor Activity Poses (Sit / Nap / Treadmill / Lift) ---
    if (
      this.activityPose === 'sit' ||
      this.activityPose === 'nap' ||
      this.activityPose === 'treadmill' ||
      this.activityPose === 'lift'
    ) {
      const t = this.elapsedTime;
      const poseAlpha = 1 - Math.exp(-12.0 * dt);
      this.crouchBlend = THREE.MathUtils.lerp(this.crouchBlend, 0, poseAlpha);
      this.rig.stancePivot.scale.set(1, 1, 1);
      this.rig.torsoGroup.rotation.y = THREE.MathUtils.lerp(
        this.rig.torsoGroup.rotation.y,
        0,
        poseAlpha,
      );
      this.rig.leftArmPivot.rotation.y = 0;
      this.rig.rightArmPivot.rotation.y = 0;
      this.rig.headGroup.rotation.z = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.z,
        0,
        poseAlpha,
      );

      if (this.activityPose === 'sit') {
        this.rig.stancePivot.position.set(0, -PLAYER_HALF_HEIGHT - 0.08, 0);
        this.rig.stancePivot.rotation.set(0, 0, 0);
        this.rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.leftLegPivot.rotation.x,
          -1.42,
          poseAlpha,
        );
        this.rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.rightLegPivot.rotation.x,
          -1.42,
          poseAlpha,
        );
        this.rig.torsoGroup.position.y = 0.58 + Math.sin(t * 2.0) * 0.01;
        this.rig.torsoGroup.rotation.x = THREE.MathUtils.lerp(
          this.rig.torsoGroup.rotation.x,
          -0.1,
          poseAlpha,
        );
        this.rig.torsoGroup.rotation.z = Math.sin(t * 0.9) * 0.03;
        this.rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.leftArmPivot.rotation.x,
          -0.62,
          poseAlpha,
        );
        this.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.rightArmPivot.rotation.x,
          -0.62,
          poseAlpha,
        );
        this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
          this.rig.leftArmPivot.rotation.z,
          0.18,
          poseAlpha,
        );
        this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
          this.rig.rightArmPivot.rotation.z,
          -0.18,
          poseAlpha,
        );
        this.rig.headGroup.rotation.x = Math.sin(t * 1.4) * 0.04;
        this.rig.headGroup.rotation.y = Math.sin(t * 0.85) * 0.22;
      } else if (this.activityPose === 'nap') {
        const breath = Math.sin(t * 1.8) * 0.018;
        this.rig.stancePivot.position.set(0, -PLAYER_HALF_HEIGHT + 0.66 + breath, 0);
        this.rig.stancePivot.rotation.set(-Math.PI * 0.5, 0, 0);
        this.rig.leftLegPivot.rotation.x = 0.08;
        this.rig.rightLegPivot.rotation.x = -0.05;
        this.rig.torsoGroup.position.y = 0.6 + breath * 0.8;
        this.rig.torsoGroup.rotation.set(0, 0, 0);
        this.rig.leftArmPivot.rotation.x = -0.24;
        this.rig.rightArmPivot.rotation.x = -0.24;
        this.rig.leftArmPivot.rotation.z = 0.22;
        this.rig.rightArmPivot.rotation.z = -0.22;
        this.rig.headGroup.rotation.x = 0.06;
        this.rig.headGroup.rotation.y = Math.sin(t * 0.55) * 0.12;
      } else if (this.activityPose === 'treadmill') {
        this.rig.stancePivot.position.set(0, -PLAYER_HALF_HEIGHT + 0.16, 0);
        this.rig.stancePivot.rotation.set(0, 0, 0);
        this.walkPhase += dt * 13.5;
        const swing = Math.sin(this.walkPhase) * 0.88;
        const bob = Math.abs(Math.sin(this.walkPhase)) * 0.065;
        this.rig.leftLegPivot.rotation.x = swing;
        this.rig.rightLegPivot.rotation.x = -swing;
        this.rig.leftArmPivot.rotation.x = -swing * 0.95 - 0.35;
        this.rig.rightArmPivot.rotation.x = swing * 0.95 - 0.35;
        this.rig.leftArmPivot.rotation.z = 0.14;
        this.rig.rightArmPivot.rotation.z = -0.14;
        this.rig.torsoGroup.rotation.x = 0.2;
        this.rig.torsoGroup.rotation.z = Math.sin(this.walkPhase) * 0.05;
        this.rig.torsoGroup.position.y = 0.6 + bob;
        this.rig.headGroup.rotation.x = -0.06;
        this.rig.headGroup.rotation.y = 0;
      } else if (this.activityPose === 'lift') {
        this.rig.stancePivot.position.set(0, -PLAYER_HALF_HEIGHT, 0);
        this.rig.stancePivot.rotation.set(0, 0, 0);
        const pump = (Math.sin(t * 3.8) + 1) * 0.5;
        const armAngle = THREE.MathUtils.lerp(-1.35, -2.82, pump);
        this.rig.leftArmPivot.rotation.x = armAngle;
        this.rig.rightArmPivot.rotation.x = armAngle;
        this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(0.28, 0.12, pump);
        this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(-0.28, -0.12, pump);
        this.rig.leftLegPivot.rotation.x = -0.08 * (1 - pump);
        this.rig.rightLegPivot.rotation.x = 0.08 * (1 - pump);
        this.rig.torsoGroup.position.y = 0.58 + pump * 0.045;
        this.rig.torsoGroup.rotation.x = -0.08 * pump;
        this.rig.torsoGroup.rotation.z = 0;
        this.rig.headGroup.rotation.x = -0.12 * pump;
        this.rig.headGroup.rotation.y = 0;
      }
      this.baseTorsoPitch = this.rig.torsoGroup.rotation.x;
      this.baseTorsoRoll = this.rig.torsoGroup.rotation.z;
      return;
    }

    // Standard stance pivot reset when not in a furniture pose
    this.rig.stancePivot.position.set(0, -PLAYER_HALF_HEIGHT, 0);
    this.rig.stancePivot.rotation.set(0, 0, 0);

    // Smooth crouch squat (keeps feet planted via stancePivot at y = -PLAYER_HALF_HEIGHT)
    const targetCrouch = !isSwimming && this.isCrouching ? 1 : 0;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * (1 - Math.exp(-14.0 * dt));

    const scaleY = THREE.MathUtils.lerp(1.0, 0.72, this.crouchBlend);
    const scaleXZ = THREE.MathUtils.lerp(1.0, 1.07, this.crouchBlend);
    this.rig.stancePivot.scale.set(scaleXZ, scaleY, scaleXZ);

    // Legs ONLY swing when actually moving (actualSpeed > 0.25); standing still keeps legs cleanly at 0!
    const isMoving = actualSpeed > 0.25;

    if (isSwimming) {
      const swimAlpha = 1 - Math.exp(-10.5 * dt);
      if (isMoving) {
        // Freestyle swim stroke: forward-tilted torso, alternating windmill arm strokes & flutter leg kicks
        const strokeFreq = wantsSprint || actualSpeed > SWIM_SPEED + 0.35 ? 10.5 : 7.8;
        this.swimPhase += dt * strokeFreq;

        this.baseTorsoPitch = THREE.MathUtils.lerp(this.baseTorsoPitch, 0.65, swimAlpha);
        this.baseTorsoRoll = THREE.MathUtils.lerp(
          this.baseTorsoRoll,
          Math.sin(this.swimPhase) * 0.14,
          swimAlpha,
        );
        this.rig.torsoGroup.position.y = 0.6 + Math.sin(this.swimPhase * 2.0) * 0.025;

        // Freestyle alternating overhead arm strokes (negative X rotates forward & overhead in +Z facing rig)
        this.rig.leftArmPivot.rotation.x = -this.swimPhase;
        this.rig.rightArmPivot.rotation.x = -this.swimPhase + Math.PI;
        this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
          this.rig.leftArmPivot.rotation.z,
          0.26,
          swimAlpha,
        );
        this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
          this.rig.rightArmPivot.rotation.z,
          -0.26,
          swimAlpha,
        );

        // Rapid flutter leg kicks trailing behind
        const kick = Math.sin(this.swimPhase * 2.4) * 0.42;
        this.rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.leftLegPivot.rotation.x,
          0.55 + kick,
          swimAlpha,
        );
        this.rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.rightLegPivot.rotation.x,
          0.55 - kick,
          swimAlpha,
        );

        // Keep head pitched up slightly so eyes stay clearly above the water surface
        this.rig.headGroup.rotation.x = THREE.MathUtils.lerp(
          this.rig.headGroup.rotation.x,
          -0.42,
          swimAlpha,
        );
        this.rig.headGroup.rotation.y = THREE.MathUtils.lerp(
          this.rig.headGroup.rotation.y,
          Math.sin(this.swimPhase) * 0.12,
          swimAlpha,
        );
      } else {
        // Gentle treading water while stationary
        this.swimPhase += dt * 3.8;
        this.baseTorsoPitch = THREE.MathUtils.lerp(this.baseTorsoPitch, 0.16, swimAlpha);
        this.baseTorsoRoll = THREE.MathUtils.lerp(this.baseTorsoRoll, 0, swimAlpha);
        this.rig.torsoGroup.position.y = 0.6 + Math.sin(this.elapsedTime * 2.8) * 0.03;

        // Sculling arms out to the sides
        this.rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.leftArmPivot.rotation.x,
          -0.38 + Math.sin(this.swimPhase) * 0.28,
          swimAlpha,
        );
        this.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.rightArmPivot.rotation.x,
          -0.38 - Math.sin(this.swimPhase) * 0.28,
          swimAlpha,
        );
        this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
          this.rig.leftArmPivot.rotation.z,
          0.58 + Math.cos(this.swimPhase) * 0.22,
          swimAlpha,
        );
        this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
          this.rig.rightArmPivot.rotation.z,
          -0.58 - Math.cos(this.swimPhase) * 0.22,
          swimAlpha,
        );

        // Gentle treading leg kicks
        const treadKick = Math.sin(this.swimPhase * 1.4) * 0.34;
        this.rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.leftLegPivot.rotation.x,
          treadKick,
          swimAlpha,
        );
        this.rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(
          this.rig.rightLegPivot.rotation.x,
          -treadKick,
          swimAlpha,
        );

        this.rig.headGroup.rotation.x = THREE.MathUtils.lerp(
          this.rig.headGroup.rotation.x,
          -0.08,
          swimAlpha,
        );
        this.rig.headGroup.rotation.y = Math.sin(this.elapsedTime * 1.1) * 0.14;
      }
    } else if (!isGrounded) {
      // Responsive airborne pose: hero leap while rising, landing brace while descending
      const airAlpha = 1 - Math.exp(-13.5 * dt);
      const isRising = this.body.velocity.y > 0.5;
      this.rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.leftLegPivot.rotation.x,
        isRising ? -0.52 : -0.24,
        airAlpha,
      );
      this.rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.rightLegPivot.rotation.x,
        isRising ? 0.42 : 0.26,
        airAlpha,
      );
      this.rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.x,
        isRising ? -0.84 : -0.45,
        airAlpha,
      );
      this.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.x,
        isRising ? -0.84 : -0.45,
        airAlpha,
      );
      this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.z,
        isRising ? 0.44 : 0.5,
        airAlpha,
      );
      this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.z,
        isRising ? -0.44 : -0.5,
        airAlpha,
      );
      this.baseTorsoPitch = THREE.MathUtils.lerp(
        this.baseTorsoPitch,
        isRising ? 0.14 : 0.06,
        airAlpha,
      );
      this.baseTorsoRoll = THREE.MathUtils.lerp(this.baseTorsoRoll, 0, airAlpha);
      this.rig.headGroup.rotation.x = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.x,
        0,
        airAlpha,
      );
      this.rig.torsoGroup.position.y = 0.6;
    } else if (isMoving) {
      const speedNorm = THREE.MathUtils.clamp(actualSpeed / SPRINT_SPEED, 0.15, 1.0);
      const baseFreq = isWading ? 5.8 : isSprinting ? 11.2 : 7.4;
      const strideFreq = baseFreq + speedNorm * (isSprinting ? 9.8 : 5.2);
      this.walkPhase += dt * strideFreq;

      const maxSwing = this.isCrouching
        ? 0.45
        : isSprinting
          ? 0.78 + speedNorm * 0.44
          : 0.48 + speedNorm * 0.32;
      const swing = Math.sin(this.walkPhase) * maxSwing;
      const bobAmp = this.isCrouching ? 0.025 : isSprinting ? 0.075 : 0.04;
      const bob = Math.abs(Math.sin(this.walkPhase)) * bobAmp;
      const armMult = isSprinting ? 1.12 : 0.84;

      this.rig.leftLegPivot.rotation.x = swing;
      this.rig.rightLegPivot.rotation.x = -swing;
      this.rig.leftArmPivot.rotation.x = -swing * armMult;
      this.rig.rightArmPivot.rotation.x = swing * armMult;
      this.rig.leftArmPivot.rotation.z = isSprinting ? 0.14 : 0.06;
      this.rig.rightArmPivot.rotation.z = isSprinting ? -0.14 : -0.06;

      const forwardLean = this.isCrouching
        ? 0.28
        : isSprinting
          ? 0.26 + speedNorm * 0.06
          : 0.05 + speedNorm * 0.08;
      const moveAlpha = 1 - Math.exp(-13.0 * dt);
      this.baseTorsoPitch = THREE.MathUtils.lerp(this.baseTorsoPitch, forwardLean, moveAlpha);
      this.baseTorsoRoll = THREE.MathUtils.lerp(this.baseTorsoRoll, 0, moveAlpha);
      this.rig.torsoGroup.position.y = 0.6 + bob;
      this.rig.headGroup.rotation.x = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.x,
        0,
        moveAlpha,
      );
      this.rig.headGroup.rotation.y = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.y,
        0,
        1 - Math.exp(-10.0 * dt),
      );
    } else {
      // Standing still: legs strictly at 0, relaxed breathing arms
      this.rig.leftLegPivot.rotation.x = 0;
      this.rig.rightLegPivot.rotation.x = 0;

      const idleAlpha = 1 - Math.exp(-14.0 * dt);
      const crouchArm = this.isCrouching ? -0.25 : 0;
      this.rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.x,
        crouchArm,
        idleAlpha,
      );
      this.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.x,
        crouchArm,
        idleAlpha,
      );
      this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.z,
        0.04,
        idleAlpha,
      );
      this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.z,
        -0.04,
        idleAlpha,
      );

      const idleLean = this.isCrouching ? 0.26 : 0;
      this.baseTorsoPitch = THREE.MathUtils.lerp(this.baseTorsoPitch, idleLean, idleAlpha);
      this.baseTorsoRoll = THREE.MathUtils.lerp(this.baseTorsoRoll, 0, idleAlpha);
      this.rig.torsoGroup.position.y = 0.6 + Math.sin(this.elapsedTime * 2.4) * 0.008;
      this.rig.headGroup.rotation.x = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.x,
        0,
        idleAlpha,
      );
      this.rig.headGroup.rotation.y = Math.sin(this.elapsedTime * 1.1) * 0.14;
    }

    // Compose torso pitch & roll cleanly from non-accumulating base angles + bounded overlays
    let torsoPitch = this.baseTorsoPitch;
    let torsoRoll = this.baseTorsoRoll;

    // --- Alternating Hook Punch & Torso Twist Overlay ---
    if (this.punchTimer > 0) {
      const progress = 1 - this.punchTimer / PUNCH_DURATION;
      const thrust =
        progress < 0.3
          ? Math.sin((progress / 0.3) * (Math.PI * 0.5))
          : Math.cos(((progress - 0.3) / 0.7) * (Math.PI * 0.5));
      const hookCurve = Math.sin(progress * Math.PI);

      const punchArm = this.punchSide > 0 ? this.rig.rightArmPivot : this.rig.leftArmPivot;
      const guardArm = this.punchSide > 0 ? this.rig.leftArmPivot : this.rig.rightArmPivot;

      punchArm.rotation.x = THREE.MathUtils.lerp(punchArm.rotation.x, -1.68, thrust);
      punchArm.rotation.z = THREE.MathUtils.lerp(
        punchArm.rotation.z,
        -this.punchSide * 0.45,
        hookCurve,
      );
      punchArm.rotation.y = this.punchSide * 0.38 * thrust;

      guardArm.rotation.x = THREE.MathUtils.lerp(guardArm.rotation.x, -0.52, thrust * 0.75);
      guardArm.rotation.z = THREE.MathUtils.lerp(
        guardArm.rotation.z,
        this.punchSide * 0.26,
        thrust * 0.75,
      );
      guardArm.rotation.y = 0;

      this.rig.torsoGroup.rotation.y = -this.punchSide * 0.55 * thrust;
      torsoPitch += 0.14 * thrust;
    } else {
      const resetAlpha = 1 - Math.exp(-16.0 * dt);
      this.rig.torsoGroup.rotation.y = THREE.MathUtils.lerp(
        this.rig.torsoGroup.rotation.y,
        0,
        resetAlpha,
      );
      this.rig.leftArmPivot.rotation.y = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.y,
        0,
        resetAlpha,
      );
      this.rig.rightArmPivot.rotation.y = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.y,
        0,
        resetAlpha,
      );
    }

    // --- Wheeled Bin Handle-Pull Right Arm Pose ---
    if (this.wheeledBin && !isSwimming && this.punchTimer <= 0 && this.vomitTimer <= 0) {
      const binArmAlpha = 1 - Math.exp(-15.0 * dt);
      const pullBob = isMoving ? Math.sin(this.walkPhase) * 0.06 : 0;
      // Positive X reaches cleanly back-and-down toward the tilted wheelie bin handle behind the driver
      this.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.x,
        0.62 + pullBob,
        binArmAlpha,
      );
      this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.z,
        -0.22,
        binArmAlpha,
      );
    }

    // --- Tipsy Drunk & Radiation Sickness Torso Sway & Head Wobble Overlay (strictly bounded, never accumulates!) ---
    const { wobbleNorm: animWobbleNorm } = this.getSicknessWobble();
    if (animWobbleNorm > 0) {
      const t = this.elapsedTime;
      const drunkRoll = THREE.MathUtils.clamp(
        Math.sin(t * 2.2) * (0.04 + animWobbleNorm * 0.13),
        -0.17,
        0.17,
      );
      const drunkPitch = THREE.MathUtils.clamp(
        Math.sin(t * 1.6 + 0.7) * (0.02 + animWobbleNorm * 0.08),
        -0.1,
        0.1,
      );
      const drunkHeadRoll = THREE.MathUtils.clamp(
        Math.sin(t * 2.8 + 0.9) * (0.04 + animWobbleNorm * 0.12),
        -0.16,
        0.16,
      );
      torsoRoll += drunkRoll;
      torsoPitch += drunkPitch;
      this.rig.headGroup.rotation.z = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.z,
        drunkHeadRoll,
        1 - Math.exp(-12.0 * dt),
      );
    } else {
      this.rig.headGroup.rotation.z = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.z,
        0,
        1 - Math.exp(-10.0 * dt),
      );
    }

    this.rig.torsoGroup.rotation.x = torsoPitch;
    this.rig.torsoGroup.rotation.z = torsoRoll;

    // --- Hunched-Over Vomiting / Retching Animation Overlay (2.2s) ---
    if (this.vomitTimer > 0) {
      const vProgress = 1 - this.vomitTimer / VOMIT_DURATION;
      const heave = Math.sin(vProgress * Math.PI * 6) * 0.5 + 0.5;
      const fadeIn = Math.min(1, vProgress * 5);
      const fadeOut = Math.min(1, (1 - vProgress) * 4);
      const env = Math.sin(fadeIn * Math.PI * 0.5) * Math.sin(fadeOut * Math.PI * 0.5);

      this.rig.torsoGroup.rotation.x = THREE.MathUtils.lerp(
        this.rig.torsoGroup.rotation.x,
        0.78 + heave * 0.22,
        env,
      );
      this.rig.headGroup.rotation.x = THREE.MathUtils.lerp(
        this.rig.headGroup.rotation.x,
        0.38 + heave * 0.18,
        env,
      );
      this.rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.x,
        -0.78,
        env,
      );
      this.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.x,
        -0.78,
        env,
      );
      this.rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.leftArmPivot.rotation.z,
        -0.2,
        env,
      );
      this.rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
        this.rig.rightArmPivot.rotation.z,
        0.2,
        env,
      );
    }
  }

  private updateHurtFeedback(): void {
    if (this.invulnTimer > 0) {
      // Brief invulnerability flicker
      const blinkOn = Math.floor(this.invulnTimer * 20) % 2 === 0;
      this.rig.root.visible = this.active && blinkOn;
    } else {
      this.rig.root.visible = this.active;
    }

    if (this.hurtFlashTimer > 0) {
      const t = this.hurtFlashTimer / HURT_FLASH_DURATION;
      for (let i = 0; i < this.rig.hurtMaterials.length; i++) {
        const entry = this.rig.hurtMaterials[i];
        entry.mat.emissive.setHex(0xff1e1e);
        entry.mat.emissiveIntensity = 0.25 + t * 1.45;
      }
    } else {
      this.resetHurtTint();
    }
  }

  private resetHurtTint(): void {
    for (let i = 0; i < this.rig.hurtMaterials.length; i++) {
      const entry = this.rig.hurtMaterials[i];
      entry.mat.emissive.copy(entry.baseEmissive);
      entry.mat.emissiveIntensity = entry.baseEmissiveIntensity;
    }
  }

  private getStaticRoofSupportY(x: number, z: number, feetY: number): number | null {
    let bestTopY: number | null = null;
    const bodies = this.world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (
        b.type !== CANNON.Body.STATIC ||
        !b.collisionResponse ||
        b.collisionFilterGroup !== COLLISION_GROUPS.STATIC ||
        b.shapes.length === 0
      ) {
        continue;
      }
      const shape = b.shapes[0];
      if (!(shape instanceof CANNON.Box)) continue;
      // Only upright flat-topped roofs / decks (skip tilted ramps or thin poles / outer world walls)
      if (Math.abs(b.quaternion.x) > 0.05 || Math.abs(b.quaternion.z) > 0.05) continue;
      const he = shape.halfExtents;
      if (he.x < 1.0 || he.z < 1.0 || he.x > 45 || he.z > 45) continue;

      const roofTopY = b.position.y + he.y;
      if (roofTopY > feetY + 0.22 || roofTopY < feetY - 0.45) continue;
      if (bestTopY !== null && roofTopY <= bestTopY) continue;

      const dx = x - b.position.x;
      const dz = z - b.position.z;
      const maxR = Math.hypot(he.x, he.z) + PLAYER_RADIUS + 0.2;
      if (dx * dx + dz * dz > maxR * maxR) continue;

      this.tmpInvQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w).invert();
      this.tmpLocalStart.set(dx, 0, dz).applyQuaternion(this.tmpInvQuat);
      if (
        Math.abs(this.tmpLocalStart.x) <= he.x + PLAYER_RADIUS * 0.75 &&
        Math.abs(this.tmpLocalStart.z) <= he.z + PLAYER_RADIUS * 0.75
      ) {
        bestTopY = roofTopY;
      }
    }
    return bestTopY;
  }

  private clampCameraAgainstExteriorWalls(origin: THREE.Vector3, targetPos: THREE.Vector3): void {
    const segDx = targetPos.x - origin.x;
    const segDy = targetPos.y - origin.y;
    const segDz = targetPos.z - origin.z;
    const segLen = Math.hypot(segDx, segDy, segDz);
    if (segLen < 0.1) return;

    let bestT = 1.0;
    let hitAny = false;
    const bodies = this.world.bodies;

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (
        b.type !== CANNON.Body.STATIC ||
        !b.collisionResponse ||
        b.collisionFilterGroup !== COLLISION_GROUPS.STATIC ||
        b.shapes.length === 0
      ) {
        continue;
      }
      const shape = b.shapes[0];
      if (!(shape instanceof CANNON.Box)) continue;
      const he = shape.halfExtents;
      // Large solid buildings (height >= 2.2m, horizontal half-extents >= 1.5m; exclude huge world perimeter walls)
      if (he.y < 1.1 || he.x < 1.5 || he.z < 1.5 || he.x > 45 || he.z > 45) continue;

      const bx = b.position.x;
      const by = b.position.y;
      const bz = b.position.z;
      const maxRange = Math.max(22, Math.hypot(he.x, he.z) + 12);
      const bdx = bx - origin.x;
      const bdz = bz - origin.z;
      if (bdx * bdx + bdz * bdz > maxRange * maxRange) continue;

      this.tmpInvQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w).invert();
      this.tmpLocalStart.set(origin.x - bx, origin.y - by, origin.z - bz).applyQuaternion(this.tmpInvQuat);
      this.tmpLocalEnd.set(targetPos.x - bx, targetPos.y - by, targetPos.z - bz).applyQuaternion(this.tmpInvQuat);

      const offset = b.shapeOffsets[0];
      if (offset && (offset.x !== 0 || offset.y !== 0 || offset.z !== 0)) {
        this.tmpLocalStart.x -= offset.x;
        this.tmpLocalStart.y -= offset.y;
        this.tmpLocalStart.z -= offset.z;
        this.tmpLocalEnd.x -= offset.x;
        this.tmpLocalEnd.y -= offset.y;
        this.tmpLocalEnd.z -= offset.z;
      }

      // Fast slab ray-vs-AABB intersection for segment t in [0..1]
      const ldx = this.tmpLocalEnd.x - this.tmpLocalStart.x;
      const ldy = this.tmpLocalEnd.y - this.tmpLocalStart.y;
      const ldz = this.tmpLocalEnd.z - this.tmpLocalStart.z;

      let tMin = 0.0;
      let tMax = 1.0;

      // X slab
      if (Math.abs(ldx) < 1e-6) {
        if (this.tmpLocalStart.x < -he.x || this.tmpLocalStart.x > he.x) continue;
      } else {
        const inv = 1 / ldx;
        let t1 = (-he.x - this.tmpLocalStart.x) * inv;
        let t2 = (he.x - this.tmpLocalStart.x) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }

      // Y slab
      if (Math.abs(ldy) < 1e-6) {
        if (this.tmpLocalStart.y < -he.y || this.tmpLocalStart.y > he.y) continue;
      } else {
        const inv = 1 / ldy;
        let t1 = (-he.y - this.tmpLocalStart.y) * inv;
        let t2 = (he.y - this.tmpLocalStart.y) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }

      // Z slab
      if (Math.abs(ldz) < 1e-6) {
        if (this.tmpLocalStart.z < -he.z || this.tmpLocalStart.z > he.z) continue;
      } else {
        const inv = 1 / ldz;
        let t1 = (-he.z - this.tmpLocalStart.z) * inv;
        let t2 = (he.z - this.tmpLocalStart.z) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }

      if (tMin >= 0.01 && tMin <= 1.0) {
        const hitDist = tMin * segLen;
        const clearT = Math.max(0.02, (hitDist - 0.35) / segLen);
        const safeT = Math.min(tMin * 0.88, clearT);
        if (safeT < bestT) {
          bestT = safeT;
          hitAny = true;
        }
      }
    }

    if (hitAny) {
      targetPos.set(
        origin.x + segDx * bestT,
        origin.y + segDy * bestT,
        origin.z + segDz * bestT,
      );
    }
  }

  private updateCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    isSprinting: boolean,
    interiorBounds: InteriorBounds | null = null,
  ): void {
    if (this.exitCamPullTimer > 0) {
      this.exitCamPullTimer = Math.max(0, this.exitCamPullTimer - dt);
    }
    const exitPull =
      !interiorBounds && this.exitCamPullTimer > 0
        ? Math.pow(this.exitCamPullTimer / EXIT_CAM_PULL_DURATION, 1.45)
        : 0;

    const basePivotY = interiorBounds ? INDOOR_CAM_PIVOT_Y : CAM_PIVOT_Y;
    const pivotY = this.isCrouching ? basePivotY - 0.34 : basePivotY;
    const camDistance = interiorBounds ? INDOOR_CAM_DISTANCE : CAM_DISTANCE;
    const camHeight = interiorBounds ? INDOOR_CAM_HEIGHT : CAM_HEIGHT;
    const baseHeightAbovePivot = Math.max(0.45, camHeight - basePivotY);
    const baseRadius = Math.hypot(camDistance, baseHeightAbovePivot);
    const basePitch = Math.atan2(baseHeightAbovePivot, camDistance);

    const effectiveZoom = interiorBounds
      ? THREE.MathUtils.clamp(this.camZoom, CAM_ZOOM_MIN, 1.15)
      : exitPull > 0
        ? THREE.MathUtils.lerp(this.camZoom, 1.0, exitPull)
        : this.camZoom;
    const radius = baseRadius * effectiveZoom;
    const pitch = THREE.MathUtils.clamp(
      basePitch + (this.camPitch - 0.28),
      interiorBounds ? 0.04 : 0.06,
      interiorBounds ? 0.92 : 1.22,
    );

    this.tmpPivot.set(
      this.tmpWorldPos.x,
      this.tmpWorldPos.y - PLAYER_HALF_HEIGHT + pivotY,
      this.tmpWorldPos.z,
    );

    // Subtle over-the-shoulder right offset; on building exit snap close (0.85m back, 0.45m side, 1.95m up) and ease out over 1.1s
    const shoulderOffset = interiorBounds
      ? 0.28
      : THREE.MathUtils.lerp(0.42, 0.45, exitPull);
    this.tmpCamFwd.set(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
    this.tmpCamRight.set(-Math.cos(this.camYaw), 0, Math.sin(this.camYaw));

    const horizDist = interiorBounds
      ? Math.cos(pitch) * radius
      : THREE.MathUtils.lerp(Math.cos(pitch) * radius, 0.85, exitPull);
    const vertDist = interiorBounds
      ? Math.sin(pitch) * radius
      : THREE.MathUtils.lerp(Math.sin(pitch) * radius, 1.95 - pivotY, exitPull);

    this.tmpDesiredCamPos
      .copy(this.tmpPivot)
      .addScaledVector(this.tmpCamFwd, -horizDist)
      .addScaledVector(this.tmpCamRight, shoulderOffset)
      .addScaledVector(THREE.Object3D.DEFAULT_UP, vertDist);

    const clampCameraToInterior = (v: THREE.Vector3): void => {
      if (!interiorBounds) return;
      const minX = interiorBounds.minX + 0.55;
      const maxX = interiorBounds.maxX - 0.55;
      const minZ = interiorBounds.minZ + 0.55;
      const maxZ = interiorBounds.maxZ - 0.55;
      const minY = interiorBounds.floorY + 1.15;
      const maxY = interiorBounds.ceilingY - 0.45;
      v.x = minX <= maxX
        ? THREE.MathUtils.clamp(v.x, minX, maxX)
        : (interiorBounds.minX + interiorBounds.maxX) * 0.5;
      v.z = minZ <= maxZ
        ? THREE.MathUtils.clamp(v.z, minZ, maxZ)
        : (interiorBounds.minZ + interiorBounds.maxZ) * 0.5;
      v.y = minY <= maxY
        ? THREE.MathUtils.clamp(v.y, minY, maxY)
        : (interiorBounds.floorY + interiorBounds.ceilingY) * 0.5;
    };

    if (interiorBounds) {
      clampCameraToInterior(this.tmpDesiredCamPos);
    } else {
      const camTerrainY =
        this.layout.getTerrainHeightAt?.(this.tmpDesiredCamPos.x, this.tmpDesiredCamPos.z) ?? 0;
      this.tmpDesiredCamPos.y = Math.max(camTerrainY + 0.65, this.tmpDesiredCamPos.y);
      this.clampCameraAgainstExteriorWalls(this.tmpPivot, this.tmpDesiredCamPos);
    }

    this.tmpDesiredLook
      .copy(this.tmpPivot)
      .addScaledVector(this.tmpCamFwd, interiorBounds ? 1.2 : 1.6)
      .addScaledVector(this.tmpCamRight, shoulderOffset * 0.55);

    if (!this.cameraInitialized) {
      this.camPos.copy(this.tmpDesiredCamPos);
      this.camLookTarget.copy(this.tmpDesiredLook);
      this.cameraInitialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-(this.isDraggingCamera ? 16.0 : 10.5) * dt);
      const lookAlpha = 1 - Math.exp(-13.5 * dt);
      this.camPos.lerp(this.tmpDesiredCamPos, posAlpha);
      this.camLookTarget.lerp(this.tmpDesiredLook, lookAlpha);
    }

    if (interiorBounds) {
      clampCameraToInterior(this.camPos);
    } else {
      this.clampCameraAgainstExteriorWalls(this.tmpPivot, this.camPos);
      const activeCamTerrainY =
        this.layout.getTerrainHeightAt?.(this.camPos.x, this.camPos.z) ?? 0;
      this.camPos.y = Math.max(activeCamTerrainY + 0.55, this.camPos.y);
    }

    // Smoothly widen FOV while sprinting for exhilarating speed feel, or settle back to 60 deg
    const desiredFov = isSprinting ? SPRINT_CAMERA_FOV : BASE_CAMERA_FOV;
    if (Math.abs(camera.fov - desiredFov) > 0.05) {
      const fovLambda = isSprinting ? 8.5 : 6.5;
      camera.fov = THREE.MathUtils.lerp(camera.fov, desiredFov, 1 - Math.exp(-fovLambda * dt));
      camera.updateProjectionMatrix();
    }

    camera.position.copy(this.camPos);
    const { wobbleNorm: camWobbleNorm } = this.getSicknessWobble();
    if (camWobbleNorm > 0) {
      const t = this.elapsedTime;
      const swayX = Math.sin(t * 1.65) * (0.04 + camWobbleNorm * 0.14);
      const swayY = Math.cos(t * 2.15) * (0.025 + camWobbleNorm * 0.08);
      camera.position.addScaledVector(this.tmpCamRight, swayX);
      camera.position.y += swayY;
      camera.lookAt(this.camLookTarget);
      const drunkRoll =
        Math.sin(t * 1.45) * (0.018 + camWobbleNorm * 0.068) +
        Math.sin(t * 2.6) * (0.008 + camWobbleNorm * 0.024);
      camera.rotateZ(drunkRoll);
    } else {
      camera.lookAt(this.camLookTarget);
    }
  }

  public dispose(): void {
    if (this.wheeledBin) {
      this.releaseWheeledBin();
    }
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    window.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    window.removeEventListener('wheel', this.onWheelBound);
    this.body.removeEventListener('collide', this.onCollideBound);

    this.keysDown.clear();
    this.world.removeBody(this.body);
    this.scene.remove(this.rig.root);

    for (let i = 0; i < this.dustPuffs.length; i++) {
      this.scene.remove(this.dustPuffs[i].mesh);
    }
    this.dustGeo.dispose();
    this.dustMat.dispose();

    for (let i = 0; i < this.vomitDroplets.length; i++) {
      this.scene.remove(this.vomitDroplets[i].mesh);
    }
    this.vomitGeo.dispose();
    this.vomitLimeMat.dispose();
    this.vomitOliveMat.dispose();

    for (let i = 0; i < this.rig.disposables.geometries.length; i++) {
      this.rig.disposables.geometries[i].dispose();
    }
    for (let i = 0; i < this.rig.disposables.materials.length; i++) {
      this.rig.disposables.materials[i].dispose();
    }
  }
}
