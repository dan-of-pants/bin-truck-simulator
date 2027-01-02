import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type SuburbLayout,
  type TruckInputState,
  type TruckTelemetry,
  type TruckVisualRig,
} from '../types.ts';
import { mergeStaticChildren } from '../utils/optimize.ts';
import { getTruckDamageMaterialsInfo, type TruckDamageTier } from './model.ts';

export interface MechCallbacks {
  onStomp?: (pos: THREE.Vector3) => void;
  onSmashPunch?: (pos: THREE.Vector3, dir: THREE.Vector3) => void;
}

const BODY_CENTER_Y = 0.95;
const TRANSFORM_DURATION = 0.65;
const PUNCH_DURATION = 0.45;
const PUNCH_IMPACT_TIME = 0.16;
const PUNCH_BLAST_RANGE = 7.5;
const PUNCH_SPEED_MIN = 18.0;
const PUNCH_SPEED_MAX = 26.0;

const WALK_SPEED = 11.0;
const BOOST_WALK_SPEED = 16.0;
const REVERSE_WALK_SPEED = 6.8;
const TURN_SPEED = 2.2;

const BOOST_DRAIN_RATE = 28.0;
const BOOST_RECHARGE_RATE = 18.0;

const JETPACK_DRAIN_RATE = 30.0;
const JETPACK_RECHARGE_RATE = 20.0;
const JETPACK_RECHARGE_DELAY = 1.6;
const JETPACK_MIN_REIGNITE_FUEL = 14.0;
const JETPACK_LIFT_SPEED = 11.5;
const JETPACK_MAX_ALTITUDE = 22.0;
const JETPACK_GLIDE_SPEED = 16.0;
const JETPACK_GRAVITY = 24.0;
const SEISMIC_LANDING_HEIGHT = 4.5;

const WATER_WALK_DRAG = 0.72;
const MECH_BOUND_MIN_X = -105;
const MECH_BOUND_MAX_X_LAND = 105;
const MECH_BOUND_MAX_X_OCEAN = 193;
const MECH_BOUND_MIN_Z = -163;
const MECH_BOUND_MAX_Z = 123;

const CAM_BASE_DISTANCE = 16.0;
const CAM_BASE_HEIGHT = 7.5;
const CAM_LOOK_HEIGHT = 3.25;
const CAM_BASE_FOV = 62.0;
const CAM_BOOST_FOV = 70.0;
const CAM_PITCH_MIN = -0.22;
const CAM_PITCH_MAX = 0.68;
const RIGHT_STICK_DEADZONE = 0.16;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const CANNON_UP = new CANNON.Vec3(0, 1, 0);

let cachedMechShadowTex: THREE.CanvasTexture | null = null;

function getMechContactShadowTexture(): THREE.CanvasTexture | null {
  if (cachedMechShadowTex) return cachedMechShadowTex;
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.1, half, half, half);
    grad.addColorStop(0.0, 'rgba(6, 10, 18, 0.95)');
    grad.addColorStop(0.5, 'rgba(8, 12, 22, 0.72)');
    grad.addColorStop(0.82, 'rgba(10, 14, 24, 0.22)');
    grad.addColorStop(1.0, 'rgba(10, 14, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  cachedMechShadowTex = tex;
  return tex;
}

function makeFlatMat(
  color: number,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: options.roughness ?? 0.5,
    metalness: options.metalness ?? 0.0,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
  });
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

interface MechRigParts {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  pelvisGroup: THREE.Group;
  torsoPivot: THREE.Group;
  leftPauldronPivot: THREE.Group;
  rightPauldronPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  leftKneePivot: THREE.Group;
  rightLegPivot: THREE.Group;
  rightKneePivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  beaconPivot: THREE.Group;
  boostFlameMeshes: THREE.Mesh[];
  jetpackGroup: THREE.Group;
  jetpackFlames: THREE.Mesh[];
  shockwaveMesh: THREE.Mesh;
  shockwaveMat: THREE.MeshBasicMaterial;
  councilLimeMat: THREE.MeshStandardMaterial;
  cabWhiteMat: THREE.MeshStandardMaterial;
  safetyOrangeMat: THREE.MeshStandardMaterial;
  windshieldMat: THREE.MeshStandardMaterial;
}

function buildMechRig(): MechRigParts {
  const root = new THREE.Group();
  root.name = 'BipedalBinMechRoot';
  root.visible = false;

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'MechBodyPivot';
  root.add(bodyPivot);

  // Shared stylized palette — bucketed to 2 roughness/metalness tiers so mergeStaticChildren
  // compresses each articulated limb to 1-2 draw calls (~11-12 draw calls total!)
  const councilLimeMat = makeFlatMat(0xc4e028, { roughness: 0.5, metalness: 0.0 });
  const cabWhiteMat = makeFlatMat(0xf4f6f0, { roughness: 0.5, metalness: 0.0 });
  const safetyOrangeMat = makeFlatMat(0xff6b1a, { roughness: 0.5, metalness: 0.0 });
  const hazardYellowMat = makeFlatMat(0xffd020, { roughness: 0.5, metalness: 0.0 });
  const chassisDarkMat = makeFlatMat(0x282d35, { roughness: 0.5, metalness: 0.0 });
  const tyreMat = makeFlatMat(0x1f2328, { roughness: 0.5, metalness: 0.0 });
  const steelMat = makeFlatMat(0x636e7b, { roughness: 0.5, metalness: 0.0 });
  const trashGreenMat = makeFlatMat(0x5ea832, { roughness: 0.5, metalness: 0.0 });
  const trashBlueMat = makeFlatMat(0x4688d6, { roughness: 0.5, metalness: 0.0 });
  const trashRedMat = makeFlatMat(0xe05246, { roughness: 0.5, metalness: 0.0 });

  // Metallic / glossy accent tier (used on torso windshield, grille & stacks)
  const chromeMat = makeFlatMat(0xdde4ec, { roughness: 0.25, metalness: 0.5 });
  const windshieldMat = makeFlatMat(0x15283a, { roughness: 0.25, metalness: 0.5 });

  // Preserve council paint & windshield material instances across mergeStaticChildren so
  // live 4-tier procedural damage textures (mud, grime, scratches, rust, cracked visor) update cleanly!
  const damageableMats = new Set<THREE.Material>([
    councilLimeMat,
    cabWhiteMat,
    safetyOrangeMat,
    windshieldMat,
  ]);
  const skipDamageable = (obj: THREE.Object3D): boolean =>
    obj instanceof THREE.Mesh &&
    !Array.isArray(obj.material) &&
    damageableMats.has(obj.material);
  const mergeMechPart = (group: THREE.Object3D): void => {
    group.traverse((child) => {
      if (
        child instanceof THREE.Mesh &&
        !Array.isArray(child.material) &&
        damageableMats.has(child.material)
      ) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    mergeStaticChildren(group, {
      castShadow: true,
      receiveShadow: true,
      skip: skipDamageable,
    });
  };

  // Emissive glowing accents (preserved automatically by mergeStaticChildren)
  const amberGlowMat = makeFlatMat(0xffbe22, {
    roughness: 0.2,
    metalness: 0.1,
    emissive: 0xff9500,
    emissiveIntensity: 2.4,
  });
  const brakeGlowMat = makeFlatMat(0xee2020, {
    roughness: 0.25,
    emissive: 0xff1e1e,
    emissiveIntensity: 1.4,
  });

  // =========================================================
  // 1. PELVIS / WAIST (y ~ 2.68, hazard-bumper belt!)
  // =========================================================
  const pelvisGroup = new THREE.Group();
  pelvisGroup.name = 'MechPelvis';
  pelvisGroup.position.set(0, 2.68, 0);
  bodyPivot.add(pelvisGroup);

  const pelvisCore = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.58, 1.24), chassisDarkMat);
  pelvisGroup.add(pelvisCore);

  // Armored groin codpiece (council lime + orange trim)
  const codpiece = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.72, 0.96), councilLimeMat);
  codpiece.position.set(0, -0.18, -0.22);
  pelvisGroup.add(codpiece);

  const codTrim = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.28, 0.18), safetyOrangeMat);
  codTrim.position.set(0, -0.26, -0.68);
  pelvisGroup.add(codTrim);

  // Iconic truck hazard-striped rear bumper worn as a championship Mech belt!
  const beltBacking = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.3, 0.24), chassisDarkMat);
  beltBacking.position.set(0, 0.18, -0.6);
  pelvisGroup.add(beltBacking);

  const stripeCount = 8;
  const stripeW = 2.0 / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const stripeMat = i % 2 === 0 ? hazardYellowMat : chassisDarkMat;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(stripeW * 0.9, 0.22, 0.08), stripeMat);
    stripe.position.set(-1.0 + stripeW * (i + 0.5), 0.18, -0.72);
    pelvisGroup.add(stripe);
  }

  // Glowing red truck tail-light belt buckles on hips
  for (const side of [-1, 1] as const) {
    const hipAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.44, 8), steelMat);
    hipAxle.rotation.z = Math.PI / 2;
    hipAxle.position.set(side * 0.84, -0.02, 0);
    pelvisGroup.add(hipAxle);

    const hipSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.52, 0.96), safetyOrangeMat);
    hipSkirt.position.set(side * 1.04, 0.04, 0);
    hipSkirt.rotation.z = -side * 0.18;
    pelvisGroup.add(hipSkirt);

    const rearTailLight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.08), brakeGlowMat);
    rearTailLight.position.set(side * 0.62, 0.16, 0.64);
    pelvisGroup.add(rearTailLight);
  }

  mergeMechPart(pelvisGroup);

  // =========================================================
  // 2. ARTICULATED BIPEDAL LEGS (hip y = 2.68 -> knee y = 1.48 -> sole y = 0.0)
  // =========================================================
  const buildLeg = (side: -1 | 1): { legPivot: THREE.Group; kneePivot: THREE.Group } => {
    const sideLabel = side < 0 ? 'Left' : 'Right';
    const legPivot = new THREE.Group();
    legPivot.name = `Mech${sideLabel}LegPivot`;
    legPivot.position.set(side * 0.78, 2.68, 0);
    bodyPivot.add(legPivot);

    // --- Thigh Static Sub-Group (0 down to -1.20) ---
    const thighStatic = new THREE.Group();
    thighStatic.name = `Mech${sideLabel}ThighStatic`;
    legPivot.add(thighStatic);

    const thighCore = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.12, 0.74), chassisDarkMat);
    thighCore.position.set(0, -0.58, 0);
    thighStatic.add(thighCore);

    // Heavy council lime & hazard yellow hydraulic thigh armor
    const thighPlate = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.88, 0.52), councilLimeMat);
    thighPlate.position.set(side * 0.06, -0.56, -0.18);
    thighStatic.add(thighPlate);

    const thighStripe = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.16, 0.56), safetyOrangeMat);
    thighStripe.position.set(side * 0.06, -0.34, -0.18);
    thighStatic.add(thighStripe);

    // Twin hydraulic thigh pistons
    const pistonBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.56, 8),
      hazardYellowMat,
    );
    pistonBarrel.position.set(side * 0.32, -0.38, -0.1);
    thighStatic.add(pistonBarrel);

    const pistonRod = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.65, 8), steelMat);
    pistonRod.position.set(side * 0.32, -0.82, -0.1);
    thighStatic.add(pistonRod);

    // Knee joint barrel
    const kneeJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.78, 8), steelMat);
    kneeJoint.rotation.z = Math.PI / 2;
    kneeJoint.position.set(0, -1.2, 0);
    thighStatic.add(kneeJoint);

    mergeMechPart(thighStatic);

    // --- Knee Pivot & Lower Leg + Massive Stomping Truck-Tire Boot (0 down to -1.48) ---
    const kneePivot = new THREE.Group();
    kneePivot.name = `Mech${sideLabel}KneePivot`;
    kneePivot.position.set(0, -1.2, 0);
    legPivot.add(kneePivot);

    const shinStatic = new THREE.Group();
    shinStatic.name = `Mech${sideLabel}ShinStatic`;
    kneePivot.add(shinStatic);

    // Armored knee bumper shield
    const kneeShield = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.44, 0.24), safetyOrangeMat);
    kneeShield.position.set(0, -0.06, -0.44);
    kneeShield.rotation.x = -0.15;
    shinStatic.add(kneeShield);

    const kneeHazard = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.14, 0.08), hazardYellowMat);
    kneeHazard.position.set(0, -0.06, -0.56);
    shinStatic.add(kneeHazard);

    // Chunky lower shin structure
    const shinCore = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.02, 0.78), chassisDarkMat);
    shinCore.position.set(0, -0.56, 0.04);
    shinStatic.add(shinCore);

    const shinFrontArmor = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.84, 0.3), councilLimeMat);
    shinFrontArmor.position.set(0, -0.6, -0.32);
    shinStatic.add(shinFrontArmor);

    const shinWhiteAccent = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.68, 0.56), cabWhiteMat);
    shinWhiteAccent.position.set(side * 0.36, -0.62, 0.02);
    shinStatic.add(shinWhiteAccent);

    // Rear calf hydraulic shock absorber
    const calfPiston = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.1, 0.86, 8),
      hazardYellowMat,
    );
    calfPiston.position.set(0, -0.56, 0.46);
    calfPiston.rotation.x = 0.12;
    shinStatic.add(calfPiston);

    // MASSIVE STOMPING TRUCK-TIRE FOOT (sole cleanly sits at y = -1.48 -> world y = 0.0)
    const footBase = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.26, 1.48), chassisDarkMat);
    footBase.position.set(0, -1.35, -0.14);
    shinStatic.add(footBase);

    // Chunky truck-tire front & rear treads forming massive bulldozer stomp boots
    for (const tireZ of [-0.48, 0.18]) {
      const tireGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.94, 10);
      tireGeo.rotateZ(Math.PI / 2);
      const tire = new THREE.Mesh(tireGeo, tyreMat);
      tire.position.set(0, -1.16, tireZ);
      shinStatic.add(tire);

      // Chunky tread lugs on tire boot
      for (let t = 0; t < 6; t++) {
        const a = (t / 6) * Math.PI * 2;
        const lug = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.07, 0.12), chassisDarkMat);
        lug.position.set(0, -1.16 + Math.cos(a) * 0.31, tireZ + Math.sin(a) * 0.31);
        lug.rotation.x = a;
        shinStatic.add(lug);
      }

      // Outer hubcap on the tire boot!
      const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.08, 8);
      rimGeo.rotateZ(Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, cabWhiteMat);
      rim.position.set(side * 0.48, -1.16, tireZ);
      shinStatic.add(rim);

      const hubGeo = new THREE.CylinderGeometry(0.09, 0.1, 0.06, 6);
      hubGeo.rotateZ(Math.PI / 2);
      const hub = new THREE.Mesh(hubGeo, safetyOrangeMat);
      hub.position.set(side * 0.51, -1.16, tireZ);
      shinStatic.add(hub);
    }

    // Steel orange toe-ram guard + rear heel spur
    const toeGuard = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.34, 0.32), safetyOrangeMat);
    toeGuard.position.set(0, -1.28, -0.82);
    shinStatic.add(toeGuard);

    const toeHazard = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.12, 0.08), hazardYellowMat);
    toeHazard.position.set(0, -1.24, -0.98);
    shinStatic.add(toeHazard);

    const heelSpur = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.24, 0.34), steelMat);
    heelSpur.position.set(0, -1.34, 0.62);
    shinStatic.add(heelSpur);

    mergeMechPart(shinStatic);

    return { legPivot, kneePivot };
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // =========================================================
  // 3. TORSO / UPRIGHT BIN-TRUCK CAB CHEST + HOPPER PAULDRONS + HEAD
  // =========================================================
  const torsoPivot = new THREE.Group();
  torsoPivot.name = 'MechTorsoPivot';
  torsoPivot.position.set(0, 3.05, 0);
  bodyPivot.add(torsoPivot);

  const torsoStatic = new THREE.Group();
  torsoStatic.name = 'MechTorsoStatic';
  torsoPivot.add(torsoStatic);

  // Waist spine + front truck grille abs (y = 0.0 to 0.56)
  const waistCore = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.58, 1.18), chassisDarkMat);
  waistCore.position.set(0, 0.28, 0.02);
  torsoStatic.add(waistCore);

  const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.44, 0.14), chassisDarkMat);
  grilleFrame.position.set(0, 0.3, -0.62);
  torsoStatic.add(grilleFrame);

  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.06, 0.1), chromeMat);
    slat.position.set(0, 0.18 + i * 0.12, -0.68);
    torsoStatic.add(slat);
  }

  for (const side of [-1, 1] as const) {
    const waistPiston = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.08, 0.56, 8),
      hazardYellowMat,
    );
    waistPiston.position.set(side * 0.78, 0.32, -0.22);
    waistPiston.rotation.z = side * 0.16;
    torsoStatic.add(waistPiston);
  }

  // CHUNKY BIN-TRUCK CAB TILTED UPRIGHT AS ARMORED CHEST (y = 0.55 to 2.06)
  const cabLowerChest = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.82, 1.56), councilLimeMat);
  cabLowerChest.position.set(0, 0.94, 0.0);
  torsoStatic.add(cabLowerChest);

  // Iconic safety-orange beltline across the Mech chest
  const cabChestStripe = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 1.62), safetyOrangeMat);
  cabChestStripe.position.set(0, 1.32, 0.0);
  torsoStatic.add(cabChestStripe);

  // Upper cab white armor greenhouse
  const cabUpperChest = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.74, 1.48), cabWhiteMat);
  cabUpperChest.position.set(0, 1.72, 0.02);
  torsoStatic.add(cabUpperChest);

  // Wraparound glossy dark cab windshield repurposed as heroic armored chest visor!
  const chestVisorFront = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.62, 0.16), windshieldMat);
  chestVisorFront.position.set(0, 1.72, -0.76);
  chestVisorFront.rotation.x = -0.1;
  torsoStatic.add(chestVisorFront);

  for (const side of [-1, 1] as const) {
    const chestVisorSide = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 0.76), windshieldMat);
    chestVisorSide.position.set(side * 1.12, 1.72, -0.28);
    torsoStatic.add(chestVisorSide);

    // Glowing amber truck headlights on chest pecs!
    const chestLamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.1), amberGlowMat);
    chestLamp.position.set(side * 0.82, 0.82, -0.8);
    torsoStatic.add(chestLamp);
  }

  // Orange cab sun visor acting as dramatic armored collar brow above chest windshield
  const chestSunVisor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 0.34), safetyOrangeMat);
  chestSunVisor.position.set(0, 2.04, -0.84);
  chestSunVisor.rotation.x = 0.26;
  torsoStatic.add(chestSunVisor);

  // Hexagonal Council Emblem on chest center
  const councilBadge = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.08, 6),
    safetyOrangeMat,
  );
  councilBadge.rotation.x = Math.PI / 2;
  councilBadge.position.set(0, 0.94, -0.81);
  torsoStatic.add(councilBadge);

  // SPLIT-HOPPER SHOULDER PAULDRONS (massive open hopper halves with hazard-striped edges!)
  // Mounted directly on torsoPivot so they fold cleanly during enter/exit transforms
  let leftPauldronPivot!: THREE.Group;
  let rightPauldronPivot!: THREE.Group;
  for (const side of [-1, 1] as const) {
    const pauldronGroup = new THREE.Group();
    pauldronGroup.name = side < 0 ? 'MechLeftPauldron' : 'MechRightPauldron';
    pauldronGroup.position.set(side * 1.54, 1.82, 0.04);
    pauldronGroup.rotation.z = -side * 0.22;
    torsoPivot.add(pauldronGroup);

    // Main split hopper panel shell
    const pauldronShell = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.88, 1.72), councilLimeMat);
    pauldronGroup.add(pauldronShell);

    // White council side stripe on pauldron
    const pauldronStripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.3, 1.54), cabWhiteMat);
    pauldronStripe.position.set(side * 0.49, 0.02, 0);
    pauldronGroup.add(pauldronStripe);

    // Structural vertical hopper ribs
    for (const rz of [-0.52, 0, 0.52]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.82, 0.12), councilLimeMat);
      rib.position.set(side * 0.49, 0, rz);
      pauldronGroup.add(rib);
    }

    // Orange top rail lip of the split hopper
    const pauldronLip = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.14, 1.78), safetyOrangeMat);
    pauldronLip.position.set(0, 0.48, 0);
    pauldronGroup.add(pauldronLip);

    // Hazard-striped armored leading edge on the front of each shoulder pauldron!
    const pStripes = 4;
    const pStripeW = 0.88 / pStripes;
    for (let i = 0; i < pStripes; i++) {
      const sMat = i % 2 === 0 ? hazardYellowMat : chassisDarkMat;
      const hs = new THREE.Mesh(new THREE.BoxGeometry(pStripeW * 0.92, 0.24, 0.1), sMat);
      hs.position.set(-0.44 + pStripeW * (i + 0.5), 0.22, -0.88);
      pauldronGroup.add(hs);
    }

    mergeMechPart(pauldronGroup);
    if (side < 0) {
      leftPauldronPivot = pauldronGroup;
    } else {
      rightPauldronPivot = pauldronGroup;
    }
  }

  // OPEN SPLIT-HOPPER BACKPACK + CHROME EXHAUST SMOKESTACKS (z = +0.76 to +1.54)
  const backpackBase = new THREE.Mesh(new THREE.BoxGeometry(1.96, 1.54, 0.78), councilLimeMat);
  backpackBase.position.set(0, 1.24, 1.12);
  torsoStatic.add(backpackBase);

  const backpackRim = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.16, 0.84), safetyOrangeMat);
  backpackRim.position.set(0, 2.04, 1.12);
  torsoStatic.add(backpackRim);

  const compactorBladeBack = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.58, 0.14), safetyOrangeMat);
  compactorBladeBack.position.set(0, 0.98, 1.54);
  compactorBladeBack.rotation.x = 0.24;
  torsoStatic.add(compactorBladeBack);

  // Little comical colorful trash blocks peeking out the top of the hopper backpack!
  const trash1 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.32, 0.42), trashGreenMat);
  trash1.position.set(-0.42, 2.16, 1.1);
  trash1.rotation.set(0.2, 0.4, 0.15);
  torsoStatic.add(trash1);

  const trash2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.38), trashBlueMat);
  trash2.position.set(0.28, 2.18, 1.16);
  trash2.rotation.set(-0.18, -0.3, 0.22);
  torsoStatic.add(trash2);

  const trash3 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.34), trashRedMat);
  trash3.position.set(-0.04, 2.22, 1.02);
  trash3.rotation.set(0.3, 0.1, -0.25);
  torsoStatic.add(trash3);

  // Twin Chrome Exhaust Smokestacks rising tall behind the back!
  const boostFlameMeshes: THREE.Mesh[] = [];
  const outerFlameGeo = new THREE.ConeGeometry(0.22, 1.25, 6);
  outerFlameGeo.translate(0, 0.625, 0);
  const outerFlameMat = makeFlatMat(0xff6b00, {
    roughness: 0.2,
    emissive: 0xff5500,
    emissiveIntensity: 2.8,
    transparent: true,
    opacity: 0.88,
  });
  outerFlameMat.depthWrite = false;

  const innerFlameGeo = new THREE.ConeGeometry(0.12, 0.8, 6);
  innerFlameGeo.translate(0, 0.4, 0);
  const innerFlameMat = makeFlatMat(0x55ffff, {
    roughness: 0.15,
    emissive: 0x00eeff,
    emissiveIntensity: 3.4,
    transparent: true,
    opacity: 0.94,
  });
  innerFlameMat.depthWrite = false;

  for (const side of [-1, 1] as const) {
    const sx = side * 0.96;
    const sz = 1.04;
    const stackPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 2.15, 8), chromeMat);
    stackPipe.position.set(sx, 1.72, sz);
    torsoStatic.add(stackPipe);

    const heatShield = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.96, 8), steelMat);
    heatShield.position.set(sx, 1.56, sz);
    torsoStatic.add(heatShield);

    const stackTip = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.11, 0.26, 8), chromeMat);
    stackTip.position.set(sx, 2.82, sz + 0.06);
    stackTip.rotation.x = 0.42;
    torsoStatic.add(stackTip);

    // Exhaust jet flames (mounted on torsoPivot so they aren't merged and can animate)
    const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
    outerFlame.position.set(sx, 2.92, sz + 0.1);
    outerFlame.rotation.x = 0.35;
    outerFlame.visible = false;
    outerFlame.castShadow = false;
    torsoPivot.add(outerFlame);

    const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);
    innerFlame.position.set(sx, 2.92, sz + 0.1);
    innerFlame.rotation.x = 0.35;
    innerFlame.visible = false;
    innerFlame.castShadow = false;
    torsoPivot.add(innerFlame);

    boostFlameMeshes.push(outerFlame, innerFlame);
  }

  // TRANSFORMERS-STYLE BIN-MECH HEAD & GLOWING AMBER EYES / CREST (crown at ~5.82m world!)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.26, 8), chassisDarkMat);
  neck.position.set(0, 2.14, -0.02);
  torsoStatic.add(neck);

  const headHelmet = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.64, 0.78), cabWhiteMat);
  headHelmet.position.set(0, 2.46, -0.02);
  torsoStatic.add(headHelmet);

  const headCrown = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.18, 0.84), councilLimeMat);
  headCrown.position.set(0, 2.74, -0.02);
  torsoStatic.add(headCrown);

  // Iconic central head crest fin + glowing crest jewel (reaches y = 2.78 + 3.05 = 5.83m!)
  const headCrest = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.88), safetyOrangeMat);
  headCrest.position.set(0, 2.82, -0.04);
  torsoStatic.add(headCrest);

  const crestJewel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.12), amberGlowMat);
  crestJewel.position.set(0, 2.82, -0.48);
  torsoStatic.add(crestJewel);

  // Battle faceplate & ear antennae
  const facePlate = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.32, 0.14), steelMat);
  facePlate.position.set(0, 2.32, -0.39);
  torsoStatic.add(facePlate);

  const visorRecess = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.2, 0.12), chassisDarkMat);
  visorRecess.position.set(0, 2.52, -0.38);
  torsoStatic.add(visorRecess);

  for (const side of [-1, 1] as const) {
    // Glowing amber optic eyes!
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.08), amberGlowMat);
    eye.position.set(side * 0.18, 2.53, -0.43);
    torsoStatic.add(eye);

    // Side helmet ear pods + radio antennae
    const earPod = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.34), safetyOrangeMat);
    earPod.position.set(side * 0.45, 2.48, 0);
    torsoStatic.add(earPod);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.46, 6), chromeMat);
    antenna.position.set(side * 0.48, 2.78, 0.02);
    antenna.rotation.z = -side * 0.12;
    torsoStatic.add(antenna);
  }

  mergeMechPart(torsoStatic);

  // =========================================================
  // 3b. TWIN SLEEK METALLIC MECH JETPACK THRUSTER PODS (upgradeable)
  // =========================================================
  const jetpackGroup = new THREE.Group();
  jetpackGroup.name = 'MechJetpackGroup';
  jetpackGroup.position.set(0, 1.52, 1.66);
  jetpackGroup.rotation.x = 0.16;
  jetpackGroup.visible = false;
  torsoPivot.add(jetpackGroup);

  const jetpackStatic = new THREE.Group();
  jetpackStatic.name = 'MechJetpackStatic';
  jetpackGroup.add(jetpackStatic);

  // Central mounting harness & core manifold
  const jpBridge = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.42, 0.34), chassisDarkMat);
  jpBridge.position.set(0, 0.1, -0.14);
  jetpackStatic.add(jpBridge);

  const jpCoreTank = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.72, 10), chromeMat);
  jpCoreTank.position.set(0, 0.08, 0.04);
  jetpackStatic.add(jpCoreTank);

  const jpCoreBand = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.16, 10), safetyOrangeMat);
  jpCoreBand.position.set(0, 0.08, 0.04);
  jetpackStatic.add(jpCoreBand);

  const jetpackFlames: THREE.Mesh[] = [];
  const jpOuterFlameGeo = new THREE.ConeGeometry(0.32, 2.3, 8);
  jpOuterFlameGeo.rotateX(Math.PI);
  jpOuterFlameGeo.translate(0, -1.15, 0);
  const jpOuterFlameMat = makeFlatMat(0xff7b00, {
    roughness: 0.18,
    emissive: 0xff5a00,
    emissiveIntensity: 3.1,
    transparent: true,
    opacity: 0.88,
  });
  jpOuterFlameMat.depthWrite = false;

  const jpInnerFlameGeo = new THREE.ConeGeometry(0.18, 1.55, 8);
  jpInnerFlameGeo.rotateX(Math.PI);
  jpInnerFlameGeo.translate(0, -0.78, 0);
  const jpInnerFlameMat = makeFlatMat(0x38e8ff, {
    roughness: 0.12,
    emissive: 0x00d9ff,
    emissiveIntensity: 3.8,
    transparent: true,
    opacity: 0.95,
  });
  jpInnerFlameMat.depthWrite = false;

  for (const side of [-1, 1] as const) {
    const px = side * 0.66;
    // Sleek metallic thruster pod body
    const podBody = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.38, 10), chromeMat);
    podBody.position.set(px, 0.06, 0.08);
    jetpackStatic.add(podBody);

    // Aerodynamic top intake cone
    const podCap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.42, 10), safetyOrangeMat);
    podCap.position.set(px, 0.96, 0.08);
    jetpackStatic.add(podCap);

    // Metallic armor collar + glowing cyan vent band
    const podBand = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.18, 10), steelMat);
    podBand.position.set(px, 0.32, 0.08);
    jetpackStatic.add(podBand);

    // Swept mini aero stabilizer fin
    const podFin = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.56, 0.08), councilLimeMat);
    podFin.position.set(px + side * 0.38, 0.14, 0.12);
    podFin.rotation.z = -side * 0.36;
    jetpackStatic.add(podFin);

    // Flared dark-steel thruster bell nozzle pointing down
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 0.38, 10), chassisDarkMat);
    nozzle.position.set(px, -0.76, 0.08);
    jetpackStatic.add(nozzle);

    // Bright blue/orange thruster flame cones (unmerged so they flicker smoothly!)
    const outerJet = new THREE.Mesh(jpOuterFlameGeo, jpOuterFlameMat);
    outerJet.position.set(px, -0.92, 0.08);
    outerJet.visible = false;
    outerJet.castShadow = false;
    jetpackGroup.add(outerJet);

    const innerJet = new THREE.Mesh(jpInnerFlameGeo, jpInnerFlameMat);
    innerJet.position.set(px, -0.92, 0.08);
    innerJet.visible = false;
    innerJet.castShadow = false;
    jetpackGroup.add(innerJet);

    jetpackFlames.push(outerJet, innerJet);
  }

  mergeMechPart(jetpackStatic);

  // SPINNING AMBER WARNING BEACON MOUNTED ON THE RIGHT SHOULDER (+X)!
  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.12, 8), chassisDarkMat);
  beaconBase.position.set(1.52, 2.34, -0.06);
  beaconBase.rotation.z = -0.22;
  torsoPivot.add(beaconBase);

  const beaconPivot = new THREE.Group();
  beaconPivot.name = 'MechShoulderBeaconPivot';
  beaconPivot.position.set(1.56, 2.46, -0.06);
  beaconPivot.rotation.z = -0.22;
  torsoPivot.add(beaconPivot);

  const beaconBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.28), amberGlowMat);
  beaconPivot.add(beaconBar);

  const beaconDomeMat = makeFlatMat(0xff9900, {
    roughness: 0.18,
    metalness: 0.05,
    emissive: 0xff6600,
    emissiveIntensity: 0.8,
    transparent: true,
    opacity: 0.78,
  });
  const beaconDome = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.26, 8), beaconDomeMat);
  beaconDome.position.y = 0.03;
  beaconPivot.add(beaconDome);

  // =========================================================
  // 4. ARTICULATED HYDRAULIC CLAW ARMS (x = ±1.72, y = 1.50 in torsoPivot)
  // =========================================================
  const buildArm = (side: -1 | 1): THREE.Group => {
    const sideLabel = side < 0 ? 'Left' : 'Right';
    const armPivot = new THREE.Group();
    armPivot.name = `Mech${sideLabel}ArmPivot`;
    armPivot.position.set(side * 1.72, 1.5, 0.02);
    torsoPivot.add(armPivot);

    const armStatic = new THREE.Group();
    armStatic.name = `Mech${sideLabel}ArmStatic`;
    armPivot.add(armStatic);

    // Shoulder joint drum
    const shoulderDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.52, 8), steelMat);
    shoulderDrum.rotation.z = Math.PI / 2;
    armStatic.add(shoulderDrum);

    // Upper hydraulic arm boom (0 down to -1.06)
    const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.96, 0.6), chassisDarkMat);
    upperArm.position.set(side * 0.14, -0.52, 0);
    armStatic.add(upperArm);

    const upperArmor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.76, 0.66), councilLimeMat);
    upperArmor.position.set(side * 0.3, -0.52, 0);
    armStatic.add(upperArmor);

    const upperPiston = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.085, 0.86, 8),
      hazardYellowMat,
    );
    upperPiston.position.set(side * 0.14, -0.54, -0.34);
    armStatic.add(upperPiston);

    // Armored elbow hinge
    const elbow = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.66, 8), steelMat);
    elbow.rotation.z = Math.PI / 2;
    elbow.position.set(side * 0.16, -1.08, 0);
    armStatic.add(elbow);

    // Massive angled forearm crusher sleeve (slight heroic forward bend)
    const forearmGroup = new THREE.Group();
    forearmGroup.position.set(side * 0.16, -1.08, 0);
    forearmGroup.rotation.x = 0.26;
    armStatic.add(forearmGroup);

    const forearmBody = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.06, 0.76), councilLimeMat);
    forearmBody.position.set(0, -0.56, 0);
    forearmGroup.add(forearmBody);

    const forearmCuff = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.22, 0.84), safetyOrangeMat);
    forearmCuff.position.set(0, -0.96, 0);
    forearmGroup.add(forearmCuff);

    const forearmHazard = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 0.8), hazardYellowMat);
    forearmHazard.position.set(0, -0.24, 0);
    forearmGroup.add(forearmHazard);

    const forearmGuard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.88, 0.56), cabWhiteMat);
    forearmGuard.position.set(side * 0.4, -0.58, 0);
    forearmGroup.add(forearmGuard);

    // OVERSIZED INDUSTRIAL PINCER CLAW!
    const clawWrist = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.28, 8), chassisDarkMat);
    clawWrist.position.set(0, -1.16, 0);
    forearmGroup.add(clawWrist);

    // Inner + Outer massive curved hydraulic crusher jaws
    for (const jawSign of [-1, 1] as const) {
      const jawUpper = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.52, 0.54), safetyOrangeMat);
      jawUpper.position.set(jawSign * 0.36, -1.44, -0.04);
      jawUpper.rotation.z = jawSign * 0.34;
      forearmGroup.add(jawUpper);

      const jawTip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.48, 0.46), hazardYellowMat);
      jawTip.position.set(jawSign * 0.3, -1.84, -0.06);
      jawTip.rotation.z = -jawSign * 0.42;
      forearmGroup.add(jawTip);

      // Serrated crusher tooth inside claw
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.38), chassisDarkMat);
      tooth.position.set(jawSign * 0.2, -1.66, -0.06);
      forearmGroup.add(tooth);
    }

    // Center hydraulic crusher thumb/ram
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 0.26), steelMat);
    thumb.position.set(0, -1.5, -0.34);
    thumb.rotation.x = -0.38;
    forearmGroup.add(thumb);

    mergeMechPart(armStatic);
    return armPivot;
  };

  const leftArmPivot = buildArm(-1);
  const rightArmPivot = buildArm(1);

  // =========================================================
  // 5. GROUNDED CONTACT SHADOW + STOMP/PUNCH SHOCKWAVE RING
  // =========================================================
  const contactShadowTex = getMechContactShadowTexture();
  const contactShadowGeo = new THREE.PlaneGeometry(4.8, 4.8);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    color: contactShadowTex ? 0xffffff : 0x0a0e18,
    map: contactShadowTex,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });
  const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadowMesh.name = 'MechContactShadow';
  contactShadowMesh.position.set(0, 0.04, 0);
  contactShadowMesh.castShadow = false;
  contactShadowMesh.receiveShadow = false;
  root.add(contactShadowMesh);

  const shockwaveGeo = new THREE.RingGeometry(0.55, 1.0, 18);
  shockwaveGeo.rotateX(-Math.PI / 2);
  const shockwaveMat = new THREE.MeshBasicMaterial({
    color: 0xffd040,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shockwaveMesh = new THREE.Mesh(shockwaveGeo, shockwaveMat);
  shockwaveMesh.name = 'MechShockwaveRing';
  shockwaveMesh.visible = false;
  shockwaveMesh.castShadow = false;
  shockwaveMesh.receiveShadow = false;

  return {
    root,
    bodyPivot,
    pelvisGroup,
    torsoPivot,
    leftPauldronPivot,
    rightPauldronPivot,
    leftLegPivot: leftLeg.legPivot,
    leftKneePivot: leftLeg.kneePivot,
    rightLegPivot: rightLeg.legPivot,
    rightKneePivot: rightLeg.kneePivot,
    leftArmPivot,
    rightArmPivot,
    beaconPivot,
    boostFlameMeshes,
    jetpackGroup,
    jetpackFlames,
    shockwaveMesh,
    shockwaveMat,
    councilLimeMat,
    cabWhiteMat,
    safetyOrangeMat,
    windshieldMat,
  };
}

export class BipedalMechController {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly callbacks?: MechCallbacks;
  private readonly rig: MechRigParts;

  public readonly root: THREE.Group;

  private active = false;
  private currentDamageTier: TruckDamageTier | -1 = -1;
  private yaw = 0;
  private elapsedTime = 0;

  // Transformation state (0..TRANSFORM_DURATION)
  private transformDir: 'none' | 'entering' | 'exiting' = 'none';
  private transformTimer = TRANSFORM_DURATION;
  private onExitComplete: (() => void) | null = null;

  // Walk & stomp cycle state
  private walkPhase = 0;
  private lastStepIndex = 0;
  private stompRecoil = 0;
  private boostLevel = 100;
  private isBoosting = false;

  // Jetpack upgrade state
  private jetpackUnlocked = false;
  private jetpackFuel = 100;
  private jetpackRechargeCooldown = 0;
  private jetpackBurnedOut = false;
  private isJetpacking = false;
  private wasAirborne = false;
  private maxAirAltitude = 0;
  private airTimeSeconds = 0;
  private lastLayout?: SuburbLayout;

  // Haymaker punch / kick state
  private punchTimer = -1;
  private punchHitFired = false;
  private punchSide: -1 | 1 = 1;
  private punchIsKick = false;

  // Shockwave ring visual
  private shockwaveAge = -1;
  private shockwaveMaxAge = 0.36;
  private shockwaveMaxScale = 3.2;

  // Heroic third-person camera state
  private camInitialized = false;
  private readonly camPos = new THREE.Vector3();
  private readonly camLookTarget = new THREE.Vector3();
  private userCamYawOffset = 0;
  private userCamPitchOffset = 0;
  private shakeIntensity = 0;
  private shakeRemaining = 0;
  private shakeDuration = 0.25;

  // Reusable scratch vectors (zero per-frame allocations)
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpLocalPos = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpFootPos = new THREE.Vector3();
  private readonly tmpPunchPos = new THREE.Vector3();
  private readonly tmpBlastDelta = new THREE.Vector3();
  private readonly tmpBlastDir = new THREE.Vector3();
  private readonly tmpCamPivot = new THREE.Vector3();
  private readonly tmpCamHorizDir = new THREE.Vector3();
  private readonly tmpDesiredCamPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();

  constructor(scene: THREE.Scene, world: CANNON.World, callbacks?: MechCallbacks) {
    this.scene = scene;
    this.world = world;
    this.callbacks = callbacks;

    this.rig = buildMechRig();
    this.root = this.rig.root;
    this.setDamageRatio(1.0);
    this.scene.add(this.root);
    this.scene.add(this.rig.shockwaveMesh);
  }

  public setDamageRatio(hpRatio: number): void {
    const info = getTruckDamageMaterialsInfo(hpRatio);
    if (this.currentDamageTier === info.tier) return;
    this.currentDamageTier = info.tier;

    const fallbackTint =
      info.tier === 0 ? 1.0 : info.tier === 1 ? 0.93 : info.tier === 2 ? 0.84 : 0.72;

    const applyMat = (
      mat: THREE.MeshStandardMaterial,
      baseHex: number,
      tex: THREE.CanvasTexture | null,
      roughness: number,
    ): void => {
      const prevHadMap = mat.map !== null;
      const nextHasMap = tex !== null;
      mat.map = tex;
      if (nextHasMap) {
        mat.color.setHex(0xffffff);
      } else {
        mat.color.setHex(baseHex).multiplyScalar(fallbackTint);
      }
      mat.roughness = roughness;
      if (prevHadMap !== nextHasMap) {
        mat.needsUpdate = true;
      }
    };

    applyMat(this.rig.councilLimeMat, 0xc4e028, info.limeMap, info.paintRoughness);
    applyMat(this.rig.cabWhiteMat, 0xf4f6f0, info.whiteMap, info.paintRoughness);
    applyMat(this.rig.safetyOrangeMat, 0xff6b1a, info.orangeMap, info.paintRoughness);
    applyMat(
      this.rig.windshieldMat,
      0x1a2c3d,
      info.windshieldMap,
      THREE.MathUtils.clamp(0.12 + info.tier * 0.12, 0.08, 0.96),
    );
  }

  public isActive(): boolean {
    return this.active;
  }

  public isTransforming(): boolean {
    return this.transformDir !== 'none';
  }

  public setJetpackUnlocked(unlocked: boolean): void {
    this.jetpackUnlocked = unlocked;
    this.rig.jetpackGroup.visible = unlocked;
    if (!unlocked) {
      this.isJetpacking = false;
      this.jetpackRechargeCooldown = 0;
      this.jetpackBurnedOut = false;
    }
  }

  public getJetpackFuel(): number {
    return this.jetpackFuel;
  }

  private getPlayableBounds(layout?: SuburbLayout, currentZ = 0): {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  } {
    const ap = layout?.area51?.alienPlanet;
    if (ap && currentZ < -340) {
      const half = Math.max(12, ap.halfExtent - 6);
      return {
        minX: ap.centerX - half,
        maxX: ap.centerX + half,
        minZ: ap.centerZ - half,
        maxZ: ap.centerZ + half,
      };
    }
    if (layout?.area51?.enabled) {
      return {
        minX: -175,
        maxX: 175,
        minZ: -186,
        maxZ: 155,
      };
    }
    return {
      minX: MECH_BOUND_MIN_X,
      maxX: layout?.ocean?.enabled
        ? MECH_BOUND_MAX_X_OCEAN
        : layout?.alpine?.enabled
          ? 266
          : MECH_BOUND_MAX_X_LAND,
      minZ: MECH_BOUND_MIN_Z,
      maxZ: MECH_BOUND_MAX_Z,
    };
  }

  private getFloorYAt(x: number, z: number, layout?: SuburbLayout): number {
    const water = layout?.getWaterDepthAt?.(x, z);
    if (water && water.inWater) return water.floorY;
    return layout?.getTerrainHeightAt?.(x, z) ?? 0;
  }

  private getRoofSupportY(truckBody: CANNON.Body, terrainFloorY: number): number {
    let supportY = terrainFloorY;
    const px = truckBody.position.x;
    const pz = truckBody.position.z;
    const mechFeetY = truckBody.position.y - BODY_CENTER_Y;

    // 1. Live upward Cannon static contacts supporting truckBody (e.g. house/building roofs)
    if (!this.isJetpacking) {
      const contacts = this.world.contacts;
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        let other: CANNON.Body | null = null;
        let normalY = 0;
        let otherContactRelY = 0;
        if (c.bi === truckBody) {
          other = c.bj;
          normalY = -c.ni.y;
          otherContactRelY = c.rj.y;
        } else if (c.bj === truckBody) {
          other = c.bi;
          normalY = c.ni.y;
          otherContactRelY = c.ri.y;
        }
        if (
          !other ||
          other.type !== CANNON.Body.STATIC ||
          !other.collisionResponse ||
          other.collisionFilterGroup === COLLISION_GROUPS.GROUND ||
          normalY <= 0.55
        ) {
          continue;
        }
        const shape0 = other.shapes[0];
        const surfaceY =
          other.collisionFilterGroup === COLLISION_GROUPS.STATIC &&
          shape0 instanceof CANNON.Box &&
          Math.abs(other.quaternion.x) < 0.05 &&
          Math.abs(other.quaternion.z) < 0.05
            ? other.position.y + shape0.halfExtents.y
            : other.position.y + otherContactRelY;
        if (surfaceY > supportY && mechFeetY >= surfaceY - 0.75) {
          supportY = surfaceY;
        }
      }
    }

    // 2. Upright static building/house roof footprint directly beneath the Mech's feet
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
      if (Math.abs(b.quaternion.x) > 0.05 || Math.abs(b.quaternion.z) > 0.05) continue;
      const he = shape.halfExtents;
      if (he.x < 1.0 || he.z < 1.0 || he.x > 45 || he.z > 45) continue;

      const roofTopY = b.position.y + he.y;
      if (roofTopY <= supportY) continue;

      // Only treat the roof as support when the Mech is at/above roof height (never pull up from ground beside a wall!)
      const catchBelow = Math.min(0.85, Math.max(0.25, (roofTopY - terrainFloorY) * 0.35));
      if (mechFeetY < roofTopY - catchBelow) continue;

      const dx = px - b.position.x;
      const dz = pz - b.position.z;
      const maxR = Math.hypot(he.x, he.z) + 1.6;
      if (dx * dx + dz * dz > maxR * maxR) continue;

      this.tmpInvQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w).invert();
      this.tmpLocalPos.set(dx, 0, dz).applyQuaternion(this.tmpInvQuat);
      if (
        Math.abs(this.tmpLocalPos.x) <= he.x + 0.95 &&
        Math.abs(this.tmpLocalPos.z) <= he.z + 0.95
      ) {
        supportY = roofTopY;
      }
    }

    return supportY;
  }

  public enterMech(
    truckBody: CANNON.Body,
    truckRig: TruckVisualRig,
    layout?: SuburbLayout,
  ): void {
    if (layout) {
      this.lastLayout = layout;
    }
    const activeLayout = layout ?? this.lastLayout;

    // Extract truck yaw from quaternion (forward is local -Z)
    this.tmpQuat.set(
      truckBody.quaternion.x,
      truckBody.quaternion.y,
      truckBody.quaternion.z,
      truckBody.quaternion.w,
    );
    this.tmpForward.copy(LOCAL_FORWARD).applyQuaternion(this.tmpQuat);
    this.tmpForward.y = 0;
    if (this.tmpForward.lengthSq() > 1e-4) {
      this.tmpForward.normalize();
      this.yaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    } else {
      this.yaw = 0;
    }

    // Hide regular bin truck, reveal the Mech at the truck's XZ & yaw
    truckRig.root.visible = false;
    this.root.visible = true;
    this.rig.jetpackGroup.visible = this.jetpackUnlocked;
    this.active = true;

    // Reset animation state and kick off the punchy 0.65s rise-up transform!
    this.transformDir = 'entering';
    this.transformTimer = 0;
    this.onExitComplete = null;
    this.walkPhase = 0;
    this.lastStepIndex = 0;
    this.stompRecoil = 0;
    this.punchTimer = -1;
    this.punchHitFired = false;
    this.isBoosting = false;
    this.isJetpacking = false;
    this.jetpackFuel = 100;
    this.jetpackRechargeCooldown = 0;
    this.jetpackBurnedOut = false;
    this.wasAirborne = false;
    this.maxAirAltitude = 0;
    this.airTimeSeconds = 0;
    this.camInitialized = false;
    this.userCamYawOffset = 0;
    this.userCamPitchOffset = 0;

    // Stand truckBody cleanly upright for kinematic-style physics collision sync
    const bounds = this.getPlayableBounds(activeLayout, truckBody.position.z);
    const posX = THREE.MathUtils.clamp(truckBody.position.x, bounds.minX, bounds.maxX);
    const posZ = THREE.MathUtils.clamp(truckBody.position.z, bounds.minZ, bounds.maxZ);
    const enterFloorY = this.getFloorYAt(posX, posZ, activeLayout);
    const posY = Math.max(enterFloorY + BODY_CENTER_Y, truckBody.position.y);
    truckBody.position.set(posX, posY, posZ);
    truckBody.quaternion.setFromAxisAngle(CANNON_UP, this.yaw);
    truckBody.velocity.set(0, 0, 0);
    truckBody.angularVelocity.set(0, 0, 0);
    truckBody.wakeUp();

    this.root.position.set(posX, Math.max(enterFloorY, posY - BODY_CENTER_Y), posZ);
    this.root.rotation.set(0, this.yaw, 0);

    // Apply initial folded transform pose on frame 0 so there is zero pop
    this.applyTransformPose(0);
    this.triggerShake(0.35, 0.45);
    this.spawnShockwave(posX, posZ, 0xc4e028, 4.4, 0.45, enterFloorY);
  }

  public beginExitMech(onComplete: () => void): void {
    if (!this.active) {
      onComplete();
      return;
    }
    this.onExitComplete = onComplete;
    if (this.transformDir === 'exiting') {
      return;
    }
    // Reverse cleanly from current progress (1.0 when fully stood up) down to 0.0!
    if (this.transformDir === 'none') {
      this.transformTimer = TRANSFORM_DURATION;
    }
    this.transformDir = 'exiting';
    this.isBoosting = false;
    this.isJetpacking = false;
    this.punchTimer = -1;
    this.punchHitFired = false;
    this.triggerShake(0.28, 0.35);
    const floorY = this.getFloorYAt(this.root.position.x, this.root.position.z, this.lastLayout);
    this.spawnShockwave(this.root.position.x, this.root.position.z, 0xffd040, 3.8, 0.4, floorY);
  }

  public exitMech(
    truckBody: CANNON.Body,
    truckRig: TruckVisualRig,
    layout?: SuburbLayout,
  ): void {
    if (layout) {
      this.lastLayout = layout;
    }
    const activeLayout = layout ?? this.lastLayout;

    this.active = false;
    this.transformDir = 'none';
    this.transformTimer = TRANSFORM_DURATION;
    this.onExitComplete = null;
    this.root.visible = false;
    this.rig.shockwaveMesh.visible = false;
    this.shockwaveAge = -1;
    this.isBoosting = false;
    this.isJetpacking = false;
    this.jetpackRechargeCooldown = 0;
    this.jetpackBurnedOut = false;
    this.wasAirborne = false;
    this.maxAirAltitude = 0;
    this.airTimeSeconds = 0;
    this.punchTimer = -1;

    // Restore truck visual and set physics body cleanly back upright above floor/seabed
    truckRig.root.visible = true;

    const bounds = this.getPlayableBounds(activeLayout, truckBody.position.z);
    const clampedX = THREE.MathUtils.clamp(truckBody.position.x, bounds.minX, bounds.maxX);
    const clampedZ = THREE.MathUtils.clamp(truckBody.position.z, bounds.minZ, bounds.maxZ);
    const exitFloorY = this.getFloorYAt(clampedX, clampedZ, activeLayout);
    const exitBodyY = Math.max(
      exitFloorY + BODY_CENTER_Y + 0.18,
      this.root.position.y + BODY_CENTER_Y + 0.12,
    );

    truckBody.position.set(clampedX, exitBodyY, clampedZ);
    truckBody.quaternion.setFromAxisAngle(CANNON_UP, this.yaw);
    truckBody.velocity.set(0, 0, 0);
    truckBody.angularVelocity.set(0, 0, 0);
    truckBody.wakeUp();

    truckRig.root.position.set(clampedX, exitBodyY - BODY_CENTER_Y, clampedZ);
    truckRig.root.quaternion.set(
      truckBody.quaternion.x,
      truckBody.quaternion.y,
      truckBody.quaternion.z,
      truckBody.quaternion.w,
    );
  }

  public update(
    dt: number,
    input: TruckInputState,
    truckBody: CANNON.Body,
    camera: THREE.PerspectiveCamera,
    layout?: SuburbLayout,
  ): TruckTelemetry {
    const safeDt = Math.min(Math.max(dt, 1 / 240), 0.05);
    this.elapsedTime += safeDt;
    if (layout) {
      this.lastLayout = layout;
    }
    const activeLayout = layout ?? this.lastLayout;
    const bounds = this.getPlayableBounds(activeLayout, truckBody.position.z);

    // Clamp current XZ position strictly inside playable world boundaries
    truckBody.position.x = THREE.MathUtils.clamp(truckBody.position.x, bounds.minX, bounds.maxX);
    truckBody.position.z = THREE.MathUtils.clamp(truckBody.position.z, bounds.minZ, bounds.maxZ);

    // Query water, mountain terrain elevation, and any solid static roof directly supporting the Mech
    const water = activeLayout?.getWaterDepthAt?.(truckBody.position.x, truckBody.position.z);
    const terrainFloorY =
      water && water.inWater
        ? water.floorY
        : activeLayout?.getTerrainHeightAt?.(truckBody.position.x, truckBody.position.z) ?? 0;
    const floorY = this.getRoofSupportY(truckBody, terrainFloorY);
    const groundedBodyY = floorY + BODY_CENTER_Y;
    const maxBodyY = Math.max(BODY_CENTER_Y, groundedBodyY) + JETPACK_MAX_ALTITUDE;

    // Rotate the shoulder warning beacon continuously
    this.rig.beaconPivot.rotation.y += safeDt * 8.5;

    // Update shockwave ring visual
    this.updateShockwave(safeDt);

    // --- Steering (A/D) ---
    // Positive steer = turn right = negative yaw around +Y (since forward is -Z)
    const steerInput = Math.abs(input.steer) > 0.05 ? input.steer : 0;
    const transforming = this.transformDir !== 'none';
    if (!transforming && steerInput !== 0) {
      this.yaw = wrapAngleRad(this.yaw - steerInput * TURN_SPEED * safeDt);
    }

    // Forward (-Z rotated by yaw) and Right (+X rotated by yaw)
    this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // --- Boost vs Mech Jetpack Management (F / LB) ---
    const throttleInput = transforming ? 0 : Math.abs(input.throttle) > 0.05 ? input.throttle : 0;

    if (this.jetpackUnlocked) {
      // Hold F / LB to ignite twin back thrusters with 1.6s recharge delay & burnout lock
      const wantsJetpack = input.boost && !transforming;
      const canThrust = wantsJetpack && this.jetpackFuel > 0 && !this.jetpackBurnedOut;
      this.isJetpacking = canThrust;
      this.isBoosting = false;

      if (this.isJetpacking) {
        this.jetpackFuel = Math.max(0, this.jetpackFuel - JETPACK_DRAIN_RATE * safeDt);
        this.jetpackRechargeCooldown = JETPACK_RECHARGE_DELAY;
        if (this.jetpackFuel <= 0) {
          this.jetpackFuel = 0;
          this.jetpackBurnedOut = true;
          this.isJetpacking = false;
        }
      } else {
        this.jetpackRechargeCooldown = Math.max(0, this.jetpackRechargeCooldown - safeDt);
        if (this.jetpackRechargeCooldown <= 0) {
          this.jetpackFuel = Math.min(100, this.jetpackFuel + JETPACK_RECHARGE_RATE * safeDt);
          if (this.jetpackFuel >= JETPACK_MIN_REIGNITE_FUEL) {
            this.jetpackBurnedOut = false;
          }
        }
      }
      this.boostLevel = this.jetpackFuel;
    } else {
      this.isJetpacking = false;
      this.jetpackRechargeCooldown = 0;
      this.jetpackBurnedOut = false;
      const wantsBoost = input.boost && throttleInput > 0.1 && !transforming && this.boostLevel > 1;
      this.isBoosting = wantsBoost;
      if (this.isBoosting) {
        this.boostLevel = Math.max(0, this.boostLevel - BOOST_DRAIN_RATE * safeDt);
      } else {
        this.boostLevel = Math.min(100, this.boostLevel + BOOST_RECHARGE_RATE * safeDt);
      }
    }

    // --- Desired Walk / Flight Glide Speed & Kinematic-Style Velocity Control on truckBody ---
    const currentAltitude = Math.max(0, truckBody.position.y - groundedBodyY);
    const currentlyAirborne = this.isJetpacking || currentAltitude > 0.25;

    let targetForwardSpeed = 0;
    if (throttleInput > 0) {
      const maxSpeed =
        this.isJetpacking || (this.jetpackUnlocked && currentlyAirborne)
          ? JETPACK_GLIDE_SPEED
          : this.isBoosting
            ? BOOST_WALK_SPEED
            : WALK_SPEED;
      targetForwardSpeed = throttleInput * maxSpeed;
    } else if (throttleInput < 0) {
      targetForwardSpeed = throttleInput * REVERSE_WALK_SPEED;
    }

    if (input.brake && !currentlyAirborne) {
      targetForwardSpeed *= 0.25;
    }

    // Apply gentle underwater drag when wading in water deeper than 0.6m
    const mechFeetY = truckBody.position.y - BODY_CENTER_Y;
    if (water && water.inWater && water.depth > 0.6 && mechFeetY < water.surfaceY - 0.35) {
      targetForwardSpeed *= WATER_WALK_DRAG;
    }

    const desiredVx = this.tmpForward.x * targetForwardSpeed;
    const desiredVz = this.tmpForward.z * targetForwardSpeed;

    // Smoothly drive truckBody velocity so Cannon resolves building/car/police collisions cleanly
    const velBlend = 1 - Math.exp(-(currentlyAirborne ? 7.5 : 12.0) * safeDt);
    truckBody.velocity.x = THREE.MathUtils.lerp(truckBody.velocity.x, desiredVx, velBlend);
    truckBody.velocity.z = THREE.MathUtils.lerp(truckBody.velocity.z, desiredVz, velBlend);

    // Strictly clamp playable world bounds & zero outward velocity (walking AND flying!)
    if (truckBody.position.x <= bounds.minX && truckBody.velocity.x < 0) {
      truckBody.position.x = bounds.minX;
      truckBody.velocity.x = 0;
    } else if (truckBody.position.x >= bounds.maxX && truckBody.velocity.x > 0) {
      truckBody.position.x = bounds.maxX;
      truckBody.velocity.x = 0;
    } else {
      const nextX = truckBody.position.x + truckBody.velocity.x * safeDt;
      if (nextX < bounds.minX) {
        truckBody.velocity.x = Math.max(0, (bounds.minX - truckBody.position.x) / safeDt);
      } else if (nextX > bounds.maxX) {
        truckBody.velocity.x = Math.min(0, (bounds.maxX - truckBody.position.x) / safeDt);
      }
    }

    if (truckBody.position.z <= bounds.minZ && truckBody.velocity.z < 0) {
      truckBody.position.z = bounds.minZ;
      truckBody.velocity.z = 0;
    } else if (truckBody.position.z >= bounds.maxZ && truckBody.velocity.z > 0) {
      truckBody.position.z = bounds.maxZ;
      truckBody.velocity.z = 0;
    } else {
      const nextZ = truckBody.position.z + truckBody.velocity.z * safeDt;
      if (nextZ < bounds.minZ) {
        truckBody.velocity.z = Math.max(0, (bounds.minZ - truckBody.position.z) / safeDt);
      } else if (nextZ > bounds.maxZ) {
        truckBody.velocity.z = Math.min(0, (bounds.maxZ - truckBody.position.z) / safeDt);
      }
    }

    // Vertical physics: Jetpack lift, airborne gravity arc, or grounded floor/seabed lock
    if (this.isJetpacking) {
      if (truckBody.position.y >= maxBodyY) {
        truckBody.position.y = maxBodyY;
        truckBody.velocity.y = Math.min(0, truckBody.velocity.y);
      } else {
        truckBody.velocity.y = THREE.MathUtils.lerp(
          truckBody.velocity.y,
          JETPACK_LIFT_SPEED,
          Math.min(1, safeDt * 6.0),
        );
      }
    } else if (this.transformDir === 'exiting' && truckBody.position.y > groundedBodyY + 0.04) {
      // Gently bring the Mech down to the road/seabed while folding back into the truck
      truckBody.position.y = THREE.MathUtils.lerp(
        truckBody.position.y,
        groundedBodyY,
        1 - Math.exp(-9.0 * safeDt),
      );
      truckBody.velocity.y = 0;
    } else if (
      !this.wasAirborne &&
      truckBody.position.y > groundedBodyY &&
      truckBody.position.y <= groundedBodyY + 0.45 &&
      truckBody.velocity.y <= 0.1
    ) {
      // Smoothly follow downward-sloping seabed when walking into the ocean
      truckBody.position.y = groundedBodyY;
      truckBody.velocity.y = 0;
    } else if (truckBody.position.y > groundedBodyY + 0.04) {
      // Smooth arcade gravity arc when descending from a jetpack boost
      truckBody.velocity.y = Math.max(-28.0, truckBody.velocity.y - JETPACK_GRAVITY * safeDt);
    }

    if (truckBody.position.y <= groundedBodyY) {
      truckBody.position.y = groundedBodyY;
      if (truckBody.velocity.y < 0) truckBody.velocity.y = 0;
    } else if (truckBody.position.y > maxBodyY) {
      truckBody.position.y = maxBodyY;
      if (truckBody.velocity.y > 0) truckBody.velocity.y = 0;
    }

    truckBody.quaternion.setFromAxisAngle(CANNON_UP, this.yaw);
    truckBody.angularVelocity.set(0, 0, 0);
    truckBody.wakeUp();

    // Sync Mech visual root to the physics body's resolved world position
    const mechX = THREE.MathUtils.clamp(truckBody.position.x, bounds.minX, bounds.maxX);
    const mechY = Math.max(floorY, truckBody.position.y - BODY_CENTER_Y);
    const mechZ = THREE.MathUtils.clamp(truckBody.position.z, bounds.minZ, bounds.maxZ);
    truckBody.position.x = mechX;
    truckBody.position.z = mechZ;
    this.root.position.set(mechX, mechY, mechZ);
    this.root.rotation.set(0, this.yaw, 0);

    // Track altitude & trigger massive seismic stomp when landing from height > 4.5m!
    const altitudeAboveFloor = Math.max(0, mechY - floorY);
    const isAirborneNow = altitudeAboveFloor > 0.25;
    if (isAirborneNow) {
      this.wasAirborne = true;
      this.airTimeSeconds += safeDt;
      if (altitudeAboveFloor > this.maxAirAltitude) {
        this.maxAirAltitude = altitudeAboveFloor;
      }
    } else if (this.wasAirborne) {
      const peakHeight = this.maxAirAltitude;
      this.wasAirborne = false;
      this.maxAirAltitude = 0;
      this.airTimeSeconds = 0;
      if (peakHeight > SEISMIC_LANDING_HEIGHT && this.transformDir !== 'exiting') {
        this.executeSeismicLanding(mechX, mechZ, truckBody, floorY);
      }
    }

    // Measure actual resolved horizontal speed
    const actualVx = truckBody.velocity.x;
    const actualVz = truckBody.velocity.z;
    const horizontalSpeed = Math.hypot(actualVx, actualVz);
    const forwardSpeed = actualVx * this.tmpForward.x + actualVz * this.tmpForward.z;

    // --- Trigger MECH HAYMAKER PUNCH / KICK (Space/E/A or Q/X) ---
    if (
      !transforming &&
      this.punchTimer < 0 &&
      (input.armActionPressed || input.yeetPressed)
    ) {
      this.punchTimer = 0;
      this.punchHitFired = false;
      this.punchSide = this.punchSide === 1 ? -1 : 1;
      this.punchIsKick = input.yeetPressed && !input.armActionPressed;
    }

    // --- Advance Animation (Transform Entering/Exiting vs Walk/Flight + Haymaker) ---
    if (this.transformDir === 'entering') {
      this.transformTimer = Math.min(TRANSFORM_DURATION, this.transformTimer + safeDt);
      const t = this.transformTimer / TRANSFORM_DURATION;
      this.applyTransformPose(t);
      if (this.transformTimer >= TRANSFORM_DURATION) {
        this.transformDir = 'none';
      }
    } else if (this.transformDir === 'exiting') {
      this.transformTimer = Math.max(0, this.transformTimer - safeDt);
      const t = this.transformTimer / TRANSFORM_DURATION;
      this.applyTransformPose(t);
      if (this.transformTimer <= 0) {
        this.transformDir = 'none';
        this.active = false;
        this.root.visible = false;
        this.rig.shockwaveMesh.visible = false;
        this.shockwaveAge = -1;
        this.isBoosting = false;
        this.isJetpacking = false;
        this.jetpackRechargeCooldown = 0;
        this.jetpackBurnedOut = false;
        this.wasAirborne = false;
        this.maxAirAltitude = 0;
        this.airTimeSeconds = 0;
        this.punchTimer = -1;

        const clampedX = THREE.MathUtils.clamp(mechX, bounds.minX, bounds.maxX);
        const clampedZ = THREE.MathUtils.clamp(mechZ, bounds.minZ, bounds.maxZ);
        const exitFloorY = this.getFloorYAt(clampedX, clampedZ, activeLayout);
        const exitBodyY = Math.max(
          exitFloorY + BODY_CENTER_Y + 0.18,
          this.root.position.y + BODY_CENTER_Y + 0.12,
        );

        truckBody.position.set(clampedX, exitBodyY, clampedZ);
        truckBody.quaternion.setFromAxisAngle(CANNON_UP, this.yaw);
        truckBody.velocity.set(0, 0, 0);
        truckBody.angularVelocity.set(0, 0, 0);
        truckBody.wakeUp();

        const cb = this.onExitComplete;
        this.onExitComplete = null;
        cb?.();
      }
    } else {
      this.updateWalkAndCombatAnimation(
        safeDt,
        forwardSpeed,
        horizontalSpeed,
        steerInput,
        truckBody,
        isAirborneNow,
      );
    }

    // --- Boost Exhaust & Jetpack Flames Animation ---
    this.updateBoostFlames();

    // --- Smooth Heroic Third-Person Mech Camera ---
    this.updateCamera(safeDt, camera, input, forwardSpeed, altitudeAboveFloor);

    const isReversing = forwardSpeed < -0.4 || (throttleInput < -0.1 && forwardSpeed <= 0.25);
    const rpmNormalized = THREE.MathUtils.clamp(
      0.18 +
        (horizontalSpeed / BOOST_WALK_SPEED) * 0.72 +
        (this.punchTimer >= 0 ? 0.25 : 0) +
        (this.isJetpacking ? 0.35 : 0),
      0.18,
      1.0,
    );

    return {
      speedKmh: horizontalSpeed * 3.6,
      forwardSpeed,
      rpmNormalized,
      isReversing,
      isHonking: input.horn,
      isBoosting: this.isBoosting || this.isJetpacking,
      boostLevel: this.boostLevel,
      isAirborne: isAirborneNow,
      airTimeSeconds: this.airTimeSeconds,
      cameraMode: 'follow',
      worldPosition: this.root.position.clone(),
      worldQuaternion: this.root.quaternion.clone(),
      forwardDir: this.tmpForward.clone(),
      rightDir: this.tmpRight.clone(),
    };
  }

  private applyTransformPose(t: number): void {
    const clamped = THREE.MathUtils.clamp(t, 0, 1);
    const smooth = clamped * clamped * (3 - 2 * clamped);
    const yCurve = this.transformDir === 'exiting' ? smooth : Math.max(0.42, easeOutBack(clamped));

    // Unfold (0->1) or crouch-fold (1->0) between squat bin-truck proportions and 5.8m Mech!
    const scaleX = THREE.MathUtils.lerp(1.08, 1.0, smooth);
    const scaleY = THREE.MathUtils.lerp(0.42, 1.0, yCurve);
    const scaleZ = THREE.MathUtils.lerp(1.22, 1.0, smooth);
    this.rig.bodyPivot.scale.set(scaleX, scaleY, scaleZ);
    this.rig.bodyPivot.position.set(0, THREE.MathUtils.lerp(-0.35, 0, smooth), 0);

    // Unfold/fold torso upright from tilted truck cab orientation
    this.rig.torsoPivot.rotation.set(THREE.MathUtils.lerp(-0.92, 0, smooth), 0, 0);

    // Fold/unfold split-hopper shoulder pauldrons inward to reform rear truck hopper box!
    const pauldronX = THREE.MathUtils.lerp(0.86, 1.54, smooth);
    const pauldronY = THREE.MathUtils.lerp(1.32, 1.82, smooth);
    const pauldronZ = THREE.MathUtils.lerp(0.74, 0.04, smooth);
    const pauldronRoll = THREE.MathUtils.lerp(0.0, 0.22, smooth);
    this.rig.leftPauldronPivot.position.set(-pauldronX, pauldronY, pauldronZ);
    this.rig.leftPauldronPivot.rotation.set(0, 0, pauldronRoll);
    this.rig.rightPauldronPivot.position.set(pauldronX, pauldronY, pauldronZ);
    this.rig.rightPauldronPivot.rotation.set(0, 0, -pauldronRoll);

    // Unfold/fold legs between deep mechanical crouch and sturdy bipedal stance
    const crouchHip = THREE.MathUtils.lerp(0.95, 0, smooth);
    const crouchKnee = THREE.MathUtils.lerp(-1.45, 0, smooth);
    this.rig.leftLegPivot.rotation.set(crouchHip, 0, 0);
    this.rig.leftKneePivot.rotation.set(crouchKnee, 0, 0);
    this.rig.rightLegPivot.rotation.set(crouchHip, 0, 0);
    this.rig.rightKneePivot.rotation.set(crouchKnee, 0, 0);

    // Swing hydraulic claw arms out from tucked truck sides into heroic ready pose
    const armOut = THREE.MathUtils.lerp(0.55, 0.1, smooth);
    const armFwd = THREE.MathUtils.lerp(-0.85, 0.14, smooth);
    this.rig.leftArmPivot.rotation.set(armFwd, 0, -armOut);
    this.rig.rightArmPivot.rotation.set(armFwd, 0, armOut);
  }

  private updateWalkAndCombatAnimation(
    dt: number,
    forwardSpeed: number,
    horizontalSpeed: number,
    steerInput: number,
    truckBody: CANNON.Body,
    isAirborne: boolean,
  ): void {
    this.rig.bodyPivot.scale.set(1, 1, 1);
    // Keep pauldrons locked in heroic open Mech shoulders
    this.rig.leftPauldronPivot.position.set(-1.54, 1.82, 0.04);
    this.rig.leftPauldronPivot.rotation.set(0, 0, 0.22);
    this.rig.rightPauldronPivot.position.set(1.54, 1.82, 0.04);
    this.rig.rightPauldronPivot.rotation.set(0, 0, -0.22);

    // Decay footstep stomp recoil smoothly
    this.stompRecoil *= Math.exp(-11.0 * dt);

    // Advance walk cycle based on speed + gentle in-place stepping while turning (grounded only)
    const movingIntensity = THREE.MathUtils.clamp(horizontalSpeed / WALK_SPEED, 0, 1.45);
    const turnIntensity = Math.abs(steerInput) * 0.45;
    const strideActivity = isAirborne ? 0 : Math.max(movingIntensity, turnIntensity);

    if (strideActivity > 0.06) {
      const strideFreq = (this.isBoosting ? 8.8 : 6.4) * Math.max(0.55, strideActivity);
      const directionSign = forwardSpeed < -0.5 ? -1 : 1;
      this.walkPhase += dt * strideFreq * directionSign;

      // Detect every alternating footstep plant (half-cycle crossing)
      const stepIndex = Math.floor(Math.abs(this.walkPhase) / Math.PI);
      if (stepIndex !== this.lastStepIndex) {
        this.lastStepIndex = stepIndex;
        const footSide: -1 | 1 = stepIndex % 2 === 0 ? -1 : 1;
        this.onFootstepStomp(footSide, movingIntensity);
      }
    }

    // Idle heroic breathing + stompy vertical stride bounce
    const idleBreath = Math.sin(this.elapsedTime * 2.6) * 0.05;
    const walkBob = Math.abs(Math.sin(this.walkPhase)) * 0.22 * Math.min(1, strideActivity);
    const strideSway = Math.sin(this.walkPhase) * 0.065 * Math.min(1, strideActivity);
    const forwardLean =
      THREE.MathUtils.clamp(forwardSpeed / BOOST_WALK_SPEED, -0.4, 1.0) *
      (this.isBoosting || this.isJetpacking ? 0.22 : 0.09);

    this.rig.bodyPivot.position.set(0, walkBob - this.stompRecoil * 0.16 + idleBreath, 0);

    let leftHipX: number;
    let rightHipX: number;
    let leftKneeX: number;
    let rightKneeX: number;
    let leftArmX: number;
    let rightArmX: number;
    let leftArmZ: number;
    let rightArmZ: number;
    let torsoYaw: number;
    let torsoPitch: number;
    let torsoRoll: number;

    if (isAirborne) {
      // Heroic jetpack hover / rocket-glide pose!
      const hoverSway = Math.sin(this.elapsedTime * 5.2) * 0.06;
      leftHipX = -0.18 + hoverSway;
      rightHipX = -0.34 - hoverSway;
      leftKneeX = -0.35;
      rightKneeX = -0.58;
      leftArmX = -0.22;
      rightArmX = -0.22;
      leftArmZ = -0.36;
      rightArmZ = 0.36;
      torsoYaw = 0;
      torsoPitch = -(0.14 + forwardLean * 1.15);
      torsoRoll = -steerInput * 0.18;
    } else {
      // Alternating heavy bipedal leg stride
      // Positive rotation.x swings limb forward (-Z); negative rotation.x bends knee backward (+Z)
      const strideAmp = 0.56 * Math.min(1.15, strideActivity);
      const leftHipWave = Math.sin(this.walkPhase);
      const rightHipWave = -leftHipWave;

      leftHipX = leftHipWave * strideAmp;
      rightHipX = rightHipWave * strideAmp;

      // Bend knee as the leg lifts forward, straighten sharply on foot plant
      const leftLift = Math.max(0, Math.cos(this.walkPhase));
      const rightLift = Math.max(0, -Math.cos(this.walkPhase));
      leftKneeX = -(leftLift * 0.72 + Math.max(0, -leftHipWave) * 0.25) * Math.min(1, strideActivity);
      rightKneeX = -(rightLift * 0.72 + Math.max(0, -rightHipWave) * 0.25) * Math.min(1, strideActivity);

      // Counter-swinging hydraulic claw arms during walk
      const armSwingAmp = 0.42 * Math.min(1.15, strideActivity);
      leftArmX = 0.16 + rightHipWave * armSwingAmp;
      rightArmX = 0.16 + leftHipWave * armSwingAmp;
      leftArmZ = -0.12 - strideActivity * 0.04;
      rightArmZ = 0.12 + strideActivity * 0.04;
      torsoYaw = -leftHipWave * 0.11 * Math.min(1, strideActivity);
      torsoPitch = -forwardLean - this.stompRecoil * 0.04;
      torsoRoll = strideSway;
    }

    // --- MECH HAYMAKER PUNCH / KICK OVERRIDE (0.45s swing!) ---
    if (this.punchTimer >= 0) {
      this.punchTimer += dt;
      const pT = THREE.MathUtils.clamp(this.punchTimer / PUNCH_DURATION, 0, 1);

      // Fire blast physics & callback right at peak impact (t ~ 0.16s)
      if (!this.punchHitFired && this.punchTimer >= PUNCH_IMPACT_TIME) {
        this.punchHitFired = true;
        this.executeSmashPunch(truckBody);
      }

      // 3-phase punch curve: 0..0.28 windup -> 0.28..0.55 explosive haymaker sweep -> 0.55..1.0 recover
      let swingCurve: number;
      if (pT < 0.28) {
        const u = pT / 0.28;
        swingCurve = -0.55 * Math.sin(u * Math.PI * 0.5);
      } else if (pT < 0.58) {
        const u = (pT - 0.28) / 0.3;
        swingCurve = THREE.MathUtils.lerp(-0.55, 1.0, easeOutBack(u));
      } else {
        const u = (pT - 0.58) / 0.42;
        swingCurve = THREE.MathUtils.lerp(1.0, 0.0, u * u * (3 - 2 * u));
      }

      // Dramatic torso twist & lunge into the haymaker!
      torsoYaw += this.punchSide * swingCurve * 0.68;
      torsoPitch -= Math.max(0, swingCurve) * 0.22;
      torsoRoll -= this.punchSide * swingCurve * 0.12;

      if (this.punchIsKick) {
        // Huge stomping Mech Power Kick + opposite uppercut claw!
        if (this.punchSide > 0) {
          rightHipX = THREE.MathUtils.lerp(rightHipX, 1.38 * swingCurve, 0.95);
          rightKneeX = THREE.MathUtils.lerp(rightKneeX, swingCurve < 0 ? -0.9 : -0.08, 0.95);
          leftArmX = 0.25 + swingCurve * 1.45;
          leftArmZ = -0.35;
          rightArmX = -0.35 * swingCurve;
          rightArmZ = 0.42;
        } else {
          leftHipX = THREE.MathUtils.lerp(leftHipX, 1.38 * swingCurve, 0.95);
          leftKneeX = THREE.MathUtils.lerp(leftKneeX, swingCurve < 0 ? -0.9 : -0.08, 0.95);
          rightArmX = 0.25 + swingCurve * 1.45;
          rightArmZ = 0.35;
          leftArmX = -0.35 * swingCurve;
          leftArmZ = -0.42;
        }
      } else {
        // Massive sweeping Claw Haymaker Punch!
        if (this.punchSide > 0) {
          rightArmX = 0.25 + swingCurve * 1.65;
          rightArmZ = 0.22 + (1 - Math.abs(swingCurve)) * 0.38 - Math.max(0, swingCurve) * 0.46;
          leftArmX = -0.25 - Math.max(0, swingCurve) * 0.45;
          leftArmZ = -0.36;
        } else {
          leftArmX = 0.25 + swingCurve * 1.65;
          leftArmZ = -0.22 - (1 - Math.abs(swingCurve)) * 0.38 + Math.max(0, swingCurve) * 0.46;
          rightArmX = -0.25 - Math.max(0, swingCurve) * 0.45;
          rightArmZ = 0.36;
        }
      }

      if (this.punchTimer >= PUNCH_DURATION) {
        this.punchTimer = -1;
        this.punchHitFired = false;
      }
    }

    // Apply final joint rotations
    this.rig.leftLegPivot.rotation.set(leftHipX, 0, 0);
    this.rig.leftKneePivot.rotation.set(leftKneeX, 0, 0);
    this.rig.rightLegPivot.rotation.set(rightHipX, 0, 0);
    this.rig.rightKneePivot.rotation.set(rightKneeX, 0, 0);

    this.rig.torsoPivot.rotation.set(torsoPitch, torsoYaw, torsoRoll);
    this.rig.leftArmPivot.rotation.set(leftArmX, 0, leftArmZ);
    this.rig.rightArmPivot.rotation.set(rightArmX, 0, rightArmZ);
  }

  private executeSeismicLanding(
    mechX: number,
    mechZ: number,
    truckBody: CANNON.Body,
    floorY = 0,
  ): void {
    this.stompRecoil = 1.65;
    this.triggerShake(0.82, 0.46);
    this.spawnShockwave(mechX, mechZ, 0x38bdf8, 11.5, 0.55, floorY);
    this.callbacks?.onStomp?.(new THREE.Vector3(mechX, floorY + 0.05, mechZ));

    // Radial seismic landing shockwave blasts nearby dynamic bodies outward & skyward!
    const seismicRadius = 9.5;
    const bodies = this.world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (body === truckBody) continue;
      if (body.type !== CANNON.Body.DYNAMIC || body.mass <= 0) continue;
      if (body.collisionFilterGroup === COLLISION_GROUPS.GROUND) continue;

      const dx = body.position.x - mechX;
      const dz = body.position.z - mechZ;
      const distXZ = Math.hypot(dx, dz);
      if (distXZ > seismicRadius || Math.abs(body.position.y - floorY) > 7.5) continue;

      this.tmpBlastDelta.set(dx, 0, dz);
      if (this.tmpBlastDelta.lengthSq() > 1e-4) {
        this.tmpBlastDelta.normalize();
      } else {
        this.tmpBlastDelta.set(1, 0, 0);
      }

      const closeness = 1 - THREE.MathUtils.clamp(distXZ / seismicRadius, 0, 1);
      const speed = THREE.MathUtils.lerp(11.0, 21.0, closeness);
      body.wakeUp();
      body.velocity.set(
        this.tmpBlastDelta.x * speed,
        Math.max(8.5, speed * 0.62),
        this.tmpBlastDelta.z * speed,
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 8.0,
        (Math.random() - 0.5) * 8.0,
        (Math.random() - 0.5) * 8.0,
      );
    }
  }

  private onFootstepStomp(footSide: -1 | 1, movingIntensity: number): void {
    this.stompRecoil = 0.85 + Math.min(0.45, movingIntensity * 0.35);

    this.tmpFootPos
      .copy(this.root.position)
      .addScaledVector(this.tmpRight, footSide * 0.8)
      .addScaledVector(this.tmpForward, 0.35);
    const groundY = this.root.position.y;
    this.tmpFootPos.y = groundY + 0.05;

    // Bassy micro-thud camera shake + dust shockwave + SFX callback
    this.triggerShake(this.isBoosting ? 0.24 : 0.15, 0.16);
    this.spawnShockwave(this.tmpFootPos.x, this.tmpFootPos.z, 0xe8d59a, 2.2, 0.28, groundY);
    this.callbacks?.onStomp?.(this.tmpFootPos.clone());
  }

  private executeSmashPunch(truckBody: CANNON.Body): void {
    const impactHeight = this.punchIsKick ? 1.4 : 2.7;
    this.tmpPunchPos
      .copy(this.root.position)
      .addScaledVector(this.tmpForward, 2.75)
      .addScaledVector(this.tmpRight, this.punchSide * 0.45);
    this.tmpPunchPos.y += impactHeight;

    // Notify audio/VFX/score systems
    this.callbacks?.onSmashPunch?.(this.tmpPunchPos.clone(), this.tmpForward.clone());
    this.triggerShake(0.58, 0.32);
    this.spawnShockwave(this.tmpPunchPos.x, this.tmpPunchPos.z, 0xff981a, 6.2, 0.38, this.root.position.y);

    // Blast EVERY dynamic CANNON.Body (cars, police cruisers, bins, props, locals) within 7.5m in front!
    const mechX = this.root.position.x;
    const mechY = this.root.position.y;
    const mechZ = this.root.position.z;
    const bodies = this.world.bodies;

    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (body === truckBody) continue;
      if (body.type !== CANNON.Body.DYNAMIC || body.mass <= 0) continue;
      if (body.collisionFilterGroup === COLLISION_GROUPS.GROUND) continue;

      const dx = body.position.x - mechX;
      const dy = body.position.y - (mechY + 1.8);
      const dz = body.position.z - mechZ;
      const distXZ = Math.hypot(dx, dz);
      if (distXZ > PUNCH_BLAST_RANGE || Math.abs(dy) > 6.5) continue;

      // Check that the body is in front of the Mech (or right next to the sweeping claw/foot)
      const forwardDot = dx * this.tmpForward.x + dz * this.tmpForward.z;
      if (distXZ > 2.4 && forwardDot < -0.5) continue;

      // Outward + forward + skyward launch direction!
      this.tmpBlastDelta.set(dx, 0, dz);
      if (this.tmpBlastDelta.lengthSq() > 1e-4) {
        this.tmpBlastDelta.normalize();
      } else {
        this.tmpBlastDelta.copy(this.tmpForward);
      }

      this.tmpBlastDir
        .copy(this.tmpForward)
        .multiplyScalar(0.62)
        .addScaledVector(this.tmpBlastDelta, 0.48)
        .addScaledVector(WORLD_UP, 0.64)
        .normalize();

      // Closer targets get launched harder (18..26 m/s)
      const closeness = 1 - THREE.MathUtils.clamp(distXZ / PUNCH_BLAST_RANGE, 0, 1);
      const launchSpeed = THREE.MathUtils.lerp(PUNCH_SPEED_MIN, PUNCH_SPEED_MAX, closeness);

      body.wakeUp();
      body.velocity.set(
        this.tmpBlastDir.x * launchSpeed,
        Math.max(9.5, this.tmpBlastDir.y * launchSpeed),
        this.tmpBlastDir.z * launchSpeed,
      );

      // Hilarious cartoon spin tumble through the air
      const spinScale = body.mass > 400 ? 4.5 : 10.5;
      body.angularVelocity.set(
        (Math.random() - 0.5) * spinScale,
        this.punchSide * (spinScale * 0.8),
        (Math.random() - 0.5) * spinScale,
      );
    }
  }

  private updateBoostFlames(): void {
    const flames = this.rig.boostFlameMeshes;
    const showExhaustFlames = this.isBoosting || this.isJetpacking;
    for (let i = 0; i < flames.length; i++) {
      const flame = flames[i];
      flame.visible = showExhaustFlames;
      if (showExhaustFlames) {
        const phase = this.elapsedTime * (36.0 + i * 17.0) + i * 1.9;
        const flickerY = 0.85 + Math.sin(phase) * 0.28 + Math.cos(phase * 1.7) * 0.14;
        const flickerXZ = 0.9 + Math.cos(phase * 1.3) * 0.18;
        flame.scale.set(flickerXZ, flickerY, flickerXZ);
        flame.rotation.y = this.elapsedTime * (i % 2 === 0 ? 11.0 : -14.0);
      }
    }

    const jpFlames = this.rig.jetpackFlames;
    for (let i = 0; i < jpFlames.length; i++) {
      const flame = jpFlames[i];
      flame.visible = this.isJetpacking && this.jetpackUnlocked;
      if (flame.visible) {
        const phase = this.elapsedTime * (42.0 + i * 19.0) + i * 2.1;
        const flickerY = 0.82 + Math.sin(phase) * 0.34 + Math.cos(phase * 1.9) * 0.16;
        const flickerXZ = 0.88 + Math.cos(phase * 1.4) * 0.2;
        flame.scale.set(flickerXZ, flickerY, flickerXZ);
        flame.rotation.y = this.elapsedTime * (i % 2 === 0 ? 15.0 : -18.0);
      }
    }
  }

  private spawnShockwave(
    x: number,
    z: number,
    colorHex: number,
    maxScale: number,
    maxAge: number,
    floorY = 0,
  ): void {
    this.rig.shockwaveMesh.position.set(x, floorY + 0.08, z);
    this.rig.shockwaveMesh.scale.setScalar(0.5);
    this.rig.shockwaveMesh.visible = true;
    this.rig.shockwaveMat.color.setHex(colorHex);
    this.rig.shockwaveMat.opacity = 0.72;
    this.shockwaveAge = 0;
    this.shockwaveMaxAge = maxAge;
    this.shockwaveMaxScale = maxScale;
  }

  private updateShockwave(dt: number): void {
    if (this.shockwaveAge < 0) return;
    this.shockwaveAge += dt;
    if (this.shockwaveAge >= this.shockwaveMaxAge) {
      this.shockwaveAge = -1;
      this.rig.shockwaveMesh.visible = false;
      return;
    }
    const t = this.shockwaveAge / this.shockwaveMaxAge;
    const easeOut = 1 - (1 - t) * (1 - t);
    const scale = THREE.MathUtils.lerp(0.6, this.shockwaveMaxScale, easeOut);
    this.rig.shockwaveMesh.scale.setScalar(scale);
    this.rig.shockwaveMat.opacity = (1 - t) * 0.68;
  }

  private triggerShake(intensity: number, duration: number): void {
    if (intensity >= this.shakeIntensity || this.shakeRemaining <= 0) {
      this.shakeIntensity = intensity;
      this.shakeDuration = Math.max(0.08, duration);
      this.shakeRemaining = this.shakeDuration;
    }
  }

  private updateCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    input: TruckInputState,
    forwardSpeed: number,
    mechAltitude = 0,
  ): void {
    // Support right-stick orbit & recenter cleanly
    if (input.camRecenterPressed) {
      this.userCamYawOffset = 0;
      this.userCamPitchOffset = 0;
    } else if (
      Math.abs(input.camOrbitX) > RIGHT_STICK_DEADZONE ||
      Math.abs(input.camOrbitY) > RIGHT_STICK_DEADZONE
    ) {
      this.userCamYawOffset = wrapAngleRad(this.userCamYawOffset - input.camOrbitX * 2.1 * dt);
      this.userCamPitchOffset = THREE.MathUtils.clamp(
        this.userCamPitchOffset + input.camOrbitY * 1.45 * dt,
        CAM_PITCH_MIN,
        CAM_PITCH_MAX,
      );
    } else if (Math.abs(forwardSpeed) > 2.5 && Math.abs(this.userCamYawOffset) > 0.002) {
      this.userCamYawOffset *= Math.exp(-1.8 * dt);
    }

    // Heroic framing for the towering 5.8m Bin-Mech (~16m back, ~7.5m high) + altitude pullback when jetpacking
    const altitudePullback = THREE.MathUtils.clamp(mechAltitude * 0.18, 0, 3.2);
    const speedPullback =
      this.isBoosting || this.isJetpacking
        ? 1.8
        : Math.min(Math.abs(forwardSpeed) * 0.08, 1.0);
    const backDist = CAM_BASE_DISTANCE + speedPullback + altitudePullback;
    const heightAbovePivot =
      CAM_BASE_HEIGHT - CAM_LOOK_HEIGHT + speedPullback * 0.2 + altitudePullback * 0.25;

    this.tmpCamPivot.copy(this.root.position).addScaledVector(WORLD_UP, CAM_LOOK_HEIGHT);

    const radius = Math.hypot(backDist, heightAbovePivot);
    const basePitch = Math.atan2(heightAbovePivot, backDist);
    const pitch = THREE.MathUtils.clamp(basePitch + this.userCamPitchOffset, 0.08, 1.25);

    this.tmpCamHorizDir
      .copy(this.tmpForward)
      .negate()
      .applyAxisAngle(WORLD_UP, this.userCamYawOffset)
      .normalize();

    this.tmpDesiredCamPos
      .copy(this.tmpCamPivot)
      .addScaledVector(this.tmpCamHorizDir, Math.cos(pitch) * radius)
      .addScaledVector(WORLD_UP, Math.sin(pitch) * radius);
    this.tmpDesiredCamPos.y = Math.max(1.2, this.tmpDesiredCamPos.y);

    const forwardLead = 2.6 * Math.max(0, Math.cos(this.userCamYawOffset));
    this.tmpDesiredLook
      .copy(this.tmpCamPivot)
      .addScaledVector(this.tmpForward, forwardLead);

    if (!this.camInitialized) {
      // Seed from current camera position so transforming swoops back smoothly!
      this.camPos.copy(camera.position);
      this.camLookTarget.copy(this.tmpDesiredLook);
      this.camInitialized = true;
    }

    const posAlpha = 1 - Math.exp(-5.8 * dt);
    const lookAlpha = 1 - Math.exp(-8.5 * dt);
    this.camPos.lerp(this.tmpDesiredCamPos, posAlpha);
    this.camLookTarget.lerp(this.tmpDesiredLook, lookAlpha);

    // Dynamic FOV punch when boosting or jetpacking
    const targetFov = this.isBoosting || this.isJetpacking ? CAM_BOOST_FOV : CAM_BASE_FOV;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-7.0 * dt));
      camera.updateProjectionMatrix();
    }

    camera.position.copy(this.camPos);

    // Apply stomp / punch camera shake
    if (this.shakeRemaining > 0) {
      this.shakeRemaining = Math.max(0, this.shakeRemaining - dt);
      const decay = this.shakeRemaining / this.shakeDuration;
      const amp = this.shakeIntensity * decay * decay;
      camera.position.x += (Math.random() - 0.5) * 2 * amp;
      camera.position.y += (Math.random() - 0.5) * 2 * amp;
      camera.position.z += (Math.random() - 0.5) * 2 * amp;
    }

    camera.lookAt(this.camLookTarget);
  }
}
