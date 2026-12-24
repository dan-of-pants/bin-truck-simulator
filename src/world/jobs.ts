import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type SpeechBubbleSource,
  type SuburbLayout,
} from '../types';

export interface SideJobsCallbacks {
  onPassengerSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onPassengerPickedUp?: (entity: GrabbableEntity) => void;
}

type PassengerState = 'waiting' | 'grabbed' | 'tumbled' | 'hoppered';
type PatientVariant = 'bandaged' | 'queasy';

interface KidStyle {
  name: string;
  jumperColor: number;
  shortsColor: number;
  skinColor: number;
  backpackColor: number;
  hatColor: number;
  hairColor: number;
  hasPigtails: boolean;
}

interface PatientStyle {
  name: string;
  variant: PatientVariant;
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hairColor: number;
}

interface PassengerRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  beaconGroup: THREE.Group;
}

interface SpawnSpot {
  pos: THREE.Vector3;
  roadNormal: THREE.Vector3; // points out toward the road (direction passenger faces)
  yaw: number;
  houseIndex: number;
  busStopPole?: THREE.Group;
}

interface PassengerAgent {
  id: string;
  kind: 'school_child' | 'patient';
  variant?: PatientVariant;
  entity: GrabbableEntity;
  rig: PassengerRig;
  spot: SpawnSpot;
  state: PassengerState;
  yaw: number;
  animTime: number;
  speechCooldown: number;
  tumbleTimer: number;
  activeBubble: SpeechBubbleSource | null;
}

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

const PASSENGER_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const TARGET_WAITING_KIDS = 3;
const TARGET_WAITING_PATIENTS = 2;
const RESPAWN_DELAY_SEC = 10.0;

const KID_STYLES: KidStyle[] = [
  {
    name: 'Timmy (School Kid)',
    jumperColor: 0x1d4ed8,
    shortsColor: 0x334155,
    skinColor: 0xf7caa8,
    backpackColor: 0xff6b1a,
    hatColor: 0xef4444,
    hairColor: 0x5c3a21,
    hasPigtails: false,
  },
  {
    name: 'Chloe (School Kid)',
    jumperColor: 0xb91c1c,
    shortsColor: 0x1e293b,
    skinColor: 0xffd7ba,
    backpackColor: 0xa855f7,
    hatColor: 0xfacc15,
    hairColor: 0x8d5524,
    hasPigtails: true,
  },
  {
    name: 'Max (School Kid)',
    jumperColor: 0x047857,
    shortsColor: 0x334155,
    skinColor: 0xe8b490,
    backpackColor: 0xfacc15,
    hatColor: 0x2563eb,
    hairColor: 0x2b2118,
    hasPigtails: false,
  },
  {
    name: 'Ruby (School Kid)',
    jumperColor: 0x1e40af,
    shortsColor: 0x475569,
    skinColor: 0xc98a5b,
    backpackColor: 0xec4899,
    hatColor: 0x10b981,
    hairColor: 0x1c1917,
    hasPigtails: true,
  },
  {
    name: 'Ollie (School Kid)',
    jumperColor: 0xd97706,
    shortsColor: 0x1e3a5f,
    skinColor: 0xf5cba7,
    backpackColor: 0x06b6d4,
    hatColor: 0x22c55e,
    hairColor: 0xb45309,
    hasPigtails: false,
  },
];

const PATIENT_STYLES: PatientStyle[] = [
  {
    name: 'Bandaged Dave (Patient)',
    variant: 'bandaged',
    shirtColor: 0x0d9488,
    pantsColor: 0x334155,
    skinColor: 0xf4c29f,
    hairColor: 0x4a3728,
  },
  {
    name: 'Queasy Penny (Patient)',
    variant: 'queasy',
    shirtColor: 0x6366f1,
    pantsColor: 0x1e293b,
    skinColor: 0xa7e8a0, // unmistakable pale-green queasy face!
    hairColor: 0x7c2d12,
  },
  {
    name: 'Hobbling Harry (Patient)',
    variant: 'bandaged',
    shirtColor: 0xea580c,
    pantsColor: 0x374151,
    skinColor: 0xebba95,
    hairColor: 0x9ca3af,
  },
  {
    name: 'Dizzy Dot (Patient)',
    variant: 'queasy',
    shirtColor: 0xec4899,
    pantsColor: 0x312e81,
    skinColor: 0x9de396,
    hairColor: 0x581c87,
  },
];

const KID_APPROACH_QUOTES = [
  'IS THIS THE SCHOOL BUS?!',
  "I'M LATE FOR SCHOOL!",
  'COOL BUS!',
  'PICK ME UP! FIRST BELL!',
  'WHOA! GIANT LIME BUS!',
];

const KID_GRAB_QUOTES = [
  'WHOA! BIG CLAW!',
  'WEEE! BEST BUS EVER!',
  "DON'T DROP MY LUNCHBOX!",
];

const KID_HOPPER_QUOTES = [
  'TO THE SCHOOL PLEASE!',
  'MY FRIENDS WILL BE SO JEALOUS!',
  'THIS BUS IS AWESOME!',
];

const PATIENT_WAIT_QUOTES = [
  'SOMEONE CALL AN AMBULANCE!',
  'MY APPENDIX!!',
  'I NEED THE HOSPITAL!',
  'OW! MY ANKLE!',
  'PLEASE! TAKE ME TO ER!',
];

const PATIENT_GRAB_QUOTES = [
  'OW! CAREFUL WITH MY ARM!',
  'IS THIS AN AMBULANCE?!',
  'EASY! MY RIBS!',
];

const PATIENT_HOPPER_QUOTES = [
  'HURRY! TO THE HOSPITAL!',
  'TURN ON THE SIRENS!!',
  'THIS AMBULANCE IS VERY BUMPY!',
];

function flatMat(
  color: number,
  roughness = 0.82,
  metalness = 0.05,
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

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shortestAngleDiff(current: number, target: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function createBusStopPoleMesh(): THREE.Group {
  const g = new THREE.Group();

  const poleMat = flatMat(0xfacc15, 0.45, 0.25);
  const darkMat = flatMat(0x1f2937, 0.72, 0.2);
  const blueMat = flatMat(0x2563eb, 0.55, 0.1);
  const whiteMat = flatMat(0xf8fafc, 0.7);
  const redMat = flatMat(0xef4444, 0.55, 0.1);

  // Base plinth
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.14, 8), darkMat);
  base.position.y = 0.07;
  g.add(base);

  // Tall yellow steel pole
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 2.65, 7), poleMat);
  pole.position.y = 1.38;
  pole.castShadow = true;
  g.add(pole);

  // Bright yellow bus stop signboard at top
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.74, 0.09), poleMat);
  signBoard.position.y = 2.55;
  signBoard.castShadow = true;
  g.add(signBoard);

  // Blue header band + stylized mini bus icon on both sides
  const header = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.2, 0.105), blueMat);
  header.position.y = 2.78;
  g.add(header);

  const busIcon = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.11), whiteMat);
  busIcon.position.y = 2.48;
  g.add(busIcon);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.108), redMat);
  stripe.position.y = 2.26;
  g.add(stripe);

  // Yellow painted kerb wait pad at foot of pole
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.03, 1.1),
    flatMat(0xfde047, 0.88)
  );
  pad.position.set(0, 0.025, 0.75);
  pad.receiveShadow = true;
  g.add(pad);

  return g;
}

function createSchoolChildRig(style: KidStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const jumperMat = flatMat(style.jumperColor, 0.85);
  const shortsMat = flatMat(style.shortsColor, 0.88);
  const skinMat = flatMat(style.skinColor, 0.78);
  const packMat = flatMat(style.backpackColor, 0.74);
  const hatMat = flatMat(style.hatColor, 0.76);
  const hairMat = flatMat(style.hairColor, 0.86);
  const darkMat = flatMat(0x1f2228, 0.8);
  const whiteMat = flatMat(0xf8fafc, 0.82);

  // Shorter ~0.72x child proportions (physics half-height = 0.62, feet at y = -0.62)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 0.42, 8), jumperMat);
  torso.position.y = 0.02;
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Crisp white school collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.07, 8), whiteMat);
  collar.position.y = 0.22;
  bodyPivot.add(collar);

  // Chunky colorful school backpack on back (-Z local)
  const backpack = new THREE.Group();
  backpack.position.set(0, 0.05, -0.22);
  const packMain = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.18), packMat);
  packMain.castShadow = true;
  const packPocket = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.16, 0.07),
    flatMat(0xf8fafc, 0.8)
  );
  packPocket.position.set(0, -0.06, -0.1);
  const packHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.05), darkMat);
  packHandle.position.set(0, 0.2, 0);
  backpack.add(packMain, packPocket, packHandle);
  bodyPivot.add(backpack);

  // Head (+Z is forward)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.4, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 1), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  // Friendly kid face (eyes, rosy cheeks, cheerful smile)
  for (const ex of [-0.065, 0.065]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.04, 0.03), darkMat);
    eye.position.set(ex, 0.035, 0.175);
    headGroup.add(eye);

    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.024, 0.02), flatMat(0xff9eb5, 0.8));
    cheek.position.set(ex * 1.45, -0.015, 0.168);
    headGroup.add(cheek);
  }
  const smile = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.022, 0.025), darkMat);
  smile.position.set(0, -0.06, 0.178);
  headGroup.add(smile);

  if (style.hasPigtails) {
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hairMat
    );
    hairCap.position.y = 0.04;
    headGroup.add(hairCap);

    for (const side of [-1, 1] as const) {
      const tie = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 5), hatMat);
      tie.position.set(side * 0.2, 0.09, -0.02);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 6), hairMat);
      tail.position.set(side * 0.26, 0.02, -0.03);
      tail.rotation.z = side * 0.55;
      headGroup.add(tie, tail);
    }
  } else {
    // Bright school baseball cap
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.195, 0.12, 8), hatMat);
    crown.position.y = 0.15;
    crown.castShadow = true;
    const peak = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.18), hatMat);
    peak.position.set(0, 0.11, 0.17);
    headGroup.add(crown, peak);
  }

  bodyPivot.add(headGroup);

  // Arms
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.23, 0.17, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.31, 0.1), jumperMat);
    sleeve.position.y = -0.14;
    sleeve.castShadow = true;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.085), skinMat);
    hand.position.y = -0.32;
    pivot.add(sleeve, hand);
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs (shorts + socks + shoes)
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.095, -0.19, 0);
    const shortLeg = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.18, 0.12), shortsMat);
    shortLeg.position.y = -0.09;
    const lowerLeg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.18, 0.09), whiteMat);
    lowerLeg.position.y = -0.26;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.085, 0.19), darkMat);
    shoe.position.set(0, -0.39, 0.04);
    shoe.castShadow = true;
    pivot.add(shortLeg, lowerLeg, shoe);
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  // Floating golden bus/backpack beacon diamond overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.32, 0);
  const goldMat = flatMat(0xfacc15, 0.25, 0.3, 0xf59e0b, 0.95);
  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), goldMat);
  diamond.scale.set(0.85, 1.25, 0.85);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.34, 16), ringMat);
  ring.rotation.x = Math.PI / 2;
  beaconGroup.add(diamond, ring);
  root.add(beaconGroup);

  return {
    root,
    bodyPivot,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    beaconGroup,
  };
}

function createPatientRig(style: PatientStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const shirtMat = flatMat(style.shirtColor, 0.86);
  const pantsMat = flatMat(style.pantsColor, 0.88);
  const skinMat = flatMat(style.skinColor, 0.76);
  const hairMat = flatMat(style.hairColor, 0.88);
  const bandageMat = flatMat(0xf8fafc, 0.85);
  const slingMat = flatMat(0x1d4ed8, 0.78);
  const redSpotMat = flatMat(0xef4444, 0.7);
  const darkMat = flatMat(0x1f2228, 0.8);

  // Adult proportions (physics half-height = 0.85, feet at y = -0.85)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.24, 0.56, 8), shirtMat);
  torso.position.y = 0.06;
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  // Wincing / queasy face
  for (const ex of [-0.075, 0.075]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.025, 0.03), darkMat);
    eye.position.set(ex, 0.04, 0.2);
    eye.rotation.z = style.variant === 'bandaged' ? (ex < 0 ? 0.35 : -0.35) : 0;
    headGroup.add(eye);
  }
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.032, 0.03), darkMat);
  mouth.position.set(0, -0.075, 0.205);
  headGroup.add(mouth);

  if (style.variant === 'bandaged') {
    // Prominent white head bandage wrapping + small cartoon red cross/dot
    const wrap1 = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.14, 10), bandageMat);
    wrap1.position.y = 0.1;
    wrap1.rotation.z = 0.16;
    const wrapTop = new THREE.Mesh(
      new THREE.SphereGeometry(0.225, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.45),
      bandageMat
    );
    wrapTop.position.y = 0.05;
    const spot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), redSpotMat);
    spot.position.set(0.08, 0.11, 0.225);
    headGroup.add(wrap1, wrapTop, spot);
  } else {
    // Messy hair + green dizzy sweat drops
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.225, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      hairMat
    );
    hair.position.y = 0.05;
    const cheekGreen = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.06, 0.04),
      flatMat(0x74c69d, 0.7)
    );
    cheekGreen.position.set(0, -0.03, 0.195);
    headGroup.add(hair, cheekGreen);
  }

  bodyPivot.add(headGroup);

  // Arms
  const makeArm = (sideX: number, withCast: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.3, 0.27, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.42, 0.13), shirtMat);
    sleeve.position.y = -0.19;
    sleeve.castShadow = true;
    pivot.add(sleeve);

    if (withCast) {
      // Bulky white plaster arm cast held in a blue sling across chest!
      const castForearm = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.38), bandageMat);
      castForearm.position.set(-0.08, -0.35, 0.16);
      castForearm.rotation.y = -0.5;
      castForearm.castShadow = true;
      const slingStrap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.12), slingMat);
      slingStrap.position.set(-0.08, -0.22, 0.15);
      slingStrap.rotation.z = 0.45;
      pivot.add(castForearm, slingStrap);
    } else {
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), skinMat);
      hand.position.y = -0.44;
      pivot.add(hand);
    }

    return pivot;
  };

  const leftArmPivot = makeArm(-1, false);
  const rightArmPivot = makeArm(1, style.variant === 'bandaged');
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, -0.24, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.14), pantsMat);
    leg.position.y = -0.26;
    leg.castShadow = true;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.24), darkMat);
    foot.position.set(0, -0.55, 0.05);
    pivot.add(leg, foot);
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  // Bright pulsing RED MEDICAL CROSS (+) halo floating overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.48, 0);
  const crossMat = flatMat(0xff2a2a, 0.25, 0.05, 0xff1111, 1.35);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.5, 0.12), crossMat);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.12), crossMat);
  const backingRing = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.39, 18),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    })
  );
  beaconGroup.add(crossV, crossH, backingRing);
  root.add(beaconGroup);

  return {
    root,
    bodyPivot,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    beaconGroup,
  };
}

export class SideJobsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: SideJobsCallbacks;

  private readonly busStopSpots: SpawnSpot[] = [];
  private readonly patientSpots: SpawnSpot[] = [];
  private readonly agents: PassengerAgent[] = [];
  private readonly grabbables: GrabbableEntity[] = [];

  private nextBusStopCursor = 0;
  private nextPatientSpotCursor = 0;
  private passengerCounter = 0;
  private bubbleCounter = 0;
  private elapsed = 0;

  private schoolRespawnTimer = -1;
  private hospitalRespawnTimer = -1;

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks: SideJobsCallbacks = {}
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks;

    this.buildCandidateSpots();
    this.spawnInitialPassengers();
  }

  private isClearOfZones(x: number, z: number): boolean {
    const checkZone = (zone: { center: THREE.Vector3; radius: number } | undefined): boolean => {
      if (!zone) return true;
      const dx = x - zone.center.x;
      const dz = z - zone.center.z;
      const minClear = zone.radius + 7;
      return dx * dx + dz * dz > minClear * minClear;
    };
    return (
      checkZone(this.layout.tipZone) &&
      checkZone(this.layout.schoolZone) &&
      checkZone(this.layout.hospitalZone)
    );
  }

  private buildCandidateSpots(): void {
    // 1. Kerbside Bus Stop spots derived from well-spaced suburban houses
    // Order carefully so initial 3 bus stops are spread around the main streets & easy to spot early!
    const preferredHouseIndices = [1, 5, 17, 9, 20, 3, 12, 15, 7, 19];
    const usedIndices = new Set<number>();

    for (const hIdx of preferredHouseIndices) {
      if (hIdx >= this.layout.houses.length || usedIndices.has(hIdx)) continue;
      usedIndices.add(hIdx);
      const house = this.layout.houses[hIdx];

      // Place bus stop slightly behind the house's bins along -streetTangent so claw grabs cleanly
      const spotPos = house.kerbPos
        .clone()
        .addScaledVector(house.streetTangent, -4.4)
        .addScaledVector(house.lotNormal, 0.2);

      if (!this.isClearOfZones(spotPos.x, spotPos.z)) continue;

      const roadNormal = house.lotNormal.clone().negate().normalize();
      const yaw = Math.atan2(roadNormal.x, roadNormal.z);

      // Build colorful yellow Bus Stop pole positioned slightly behind waiting kid (+lotNormal)
      const pole = createBusStopPoleMesh();
      const polePos = spotPos.clone().addScaledVector(house.lotNormal, 1.05);
      pole.position.set(polePos.x, 0, polePos.z);
      pole.rotation.y = yaw;
      pole.visible = false;
      this.scene.add(pole);

      this.busStopSpots.push({
        pos: spotPos,
        roadNormal,
        yaw,
        houseIndex: house.index,
        busStopPole: pole,
      });
    }

    // Fallback in case layout has fewer houses
    if (this.busStopSpots.length === 0 && this.layout.houses.length > 0) {
      const h = this.layout.houses[0];
      const spotPos = h.kerbPos.clone().addScaledVector(h.streetTangent, -4.2);
      const roadNormal = h.lotNormal.clone().negate().normalize();
      const yaw = Math.atan2(roadNormal.x, roadNormal.z);
      const pole = createBusStopPoleMesh();
      pole.position.set(spotPos.x + h.lotNormal.x, 0, spotPos.z + h.lotNormal.z);
      pole.rotation.y = yaw;
      this.scene.add(pole);
      this.busStopSpots.push({
        pos: spotPos,
        roadNormal,
        yaw,
        houseIndex: h.index,
        busStopPole: pole,
      });
    }

    // 2. Injured / Ill Patient kerbside verge spots along Sunny Park, Corner Shops & main avenues
    const rawPatientSpots: Array<{ x: number; z: number; nx: number; nz: number }> = [
      // Sunny Park South verge along Mid St (drive +X -> park verge on left or drive -X -> verge on +X!)
      { x: -28, z: -6.75, nx: 0, nz: 1 },
      // Corner Shops Plaza East verge along Central Ave (drive +Z -> shops verge on +X!)
      { x: -6.75, z: 26, nx: 1, nz: 0 },
      // Sunny Park East verge along Central Ave (drive +Z -> park verge on +X!)
      { x: -6.75, z: -24, nx: 1, nz: 0 },
      // Corner Shops North verge along Mid St (drive +X -> shops verge on +X!)
      { x: -46, z: 6.75, nx: 0, nz: -1 },
      // Mid St South verge near SE residential block (drive +X -> verge on +X!)
      { x: 26, z: 6.75, nx: 0, nz: -1 },
      // Central Ave East verge near NE residential block (drive -Z -> verge on +X!)
      { x: 6.75, z: -38, nx: -1, nz: 0 },
      // Sunny Park West verge along West Ave (drive -Z -> verge on +X!)
      { x: -69.25, z: -28, nx: -1, nz: 0 },
      // Corner Shops West verge along West Ave
      { x: -69.25, z: 24, nx: -1, nz: 0 },
    ];

    for (const spec of rawPatientSpots) {
      if (!this.isClearOfZones(spec.x, spec.z)) continue;
      const roadNormal = new THREE.Vector3(spec.nx, 0, spec.nz).normalize();
      this.patientSpots.push({
        pos: new THREE.Vector3(spec.x, 0, spec.z),
        roadNormal,
        yaw: Math.atan2(roadNormal.x, roadNormal.z),
        houseIndex: -1,
      });
    }
  }

  private spawnInitialPassengers(): void {
    this.ensureWaitingCount('school_child', TARGET_WAITING_KIDS);
    this.ensureWaitingCount('patient', TARGET_WAITING_PATIENTS);
  }

  private pickUnusedSpot(kind: 'school_child' | 'patient'): SpawnSpot {
    const list = kind === 'school_child' ? this.busStopSpots : this.patientSpots;
    const occupiedSpots = new Set<SpawnSpot>();
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.state === 'waiting' || a.state === 'tumbled') {
        occupiedSpots.add(a.spot);
      }
    }

    const startCursor =
      kind === 'school_child' ? this.nextBusStopCursor : this.nextPatientSpotCursor;
    for (let offset = 0; offset < list.length; offset++) {
      const idx = (startCursor + offset) % list.length;
      if (!occupiedSpots.has(list[idx])) {
        if (kind === 'school_child') {
          this.nextBusStopCursor = (idx + 1) % list.length;
        } else {
          this.nextPatientSpotCursor = (idx + 1) % list.length;
        }
        return list[idx];
      }
    }

    const fallback = list[startCursor % list.length];
    if (kind === 'school_child') {
      this.nextBusStopCursor = (startCursor + 1) % list.length;
    } else {
      this.nextPatientSpotCursor = (startCursor + 1) % list.length;
    }
    return fallback;
  }

  private ensureWaitingCount(kind: 'school_child' | 'patient', targetCount: number): void {
    let activeWaiting = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.kind === kind && (a.state === 'waiting' || a.state === 'tumbled')) {
        activeWaiting++;
      }
    }

    const toSpawn = Math.max(0, targetCount - activeWaiting);
    for (let k = 0; k < toSpawn; k++) {
      this.spawnPassenger(kind);
    }
    this.syncBusStopPoleVisibility();
  }

  private syncBusStopPoleVisibility(): void {
    const activeBusStops = new Set<SpawnSpot>();
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.kind === 'school_child' && a.state !== 'hoppered') {
        activeBusStops.add(a.spot);
      }
    }
    for (let i = 0; i < this.busStopSpots.length; i++) {
      const spot = this.busStopSpots[i];
      if (spot.busStopPole) {
        spot.busStopPole.visible = activeBusStops.has(spot);
      }
    }
  }

  private spawnPassenger(kind: 'school_child' | 'patient'): PassengerAgent {
    const idx = this.passengerCounter++;
    const spot = this.pickUnusedSpot(kind);

    const isChild = kind === 'school_child';
    const halfH = isChild ? 0.62 : 0.85;
    const spawnY = halfH + 0.02;

    let label: string;
    let rig: PassengerRig;
    let variant: PatientVariant | undefined;

    if (isChild) {
      const style = KID_STYLES[idx % KID_STYLES.length];
      label = style.name;
      rig = createSchoolChildRig(style);
    } else {
      const style = PATIENT_STYLES[idx % PATIENT_STYLES.length];
      label = style.name;
      variant = style.variant;
      rig = createPatientRig(style);
    }

    rig.root.position.set(spot.pos.x, spawnY, spot.pos.z);
    rig.root.rotation.y = spot.yaw;
    this.scene.add(rig.root);

    const body = new CANNON.Body({
      mass: isChild ? 36 : 60,
      material: this.propMaterial,
      shape: new CANNON.Box(
        isChild ? new CANNON.Vec3(0.24, halfH, 0.22) : new CANNON.Vec3(0.3, halfH, 0.24)
      ),
      position: new CANNON.Vec3(spot.pos.x, spawnY, spot.pos.z),
      linearDamping: 0.32,
      angularDamping: 0.45,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: PASSENGER_COLLISION_MASK,
    });
    body.angularFactor.set(0, 1, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), spot.yaw);
    this.world.addBody(body);

    const id = `${kind}_${idx}`;
    const entity: GrabbableEntity = {
      id,
      kind,
      label,
      body,
      mesh: rig.root,
      mass: isChild ? 36 : 60,
      hopperFillValue: isChild ? 10 : 14,
      cashValue: isChild ? 45 : 65,
      menaceValue: isChild ? 6 : 4,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: spot.houseIndex,
      grabOffsetY: isChild ? 0.08 : 0.1,
    };

    const agent: PassengerAgent = {
      id,
      kind,
      variant,
      entity,
      rig,
      spot,
      state: 'waiting',
      yaw: spot.yaw,
      animTime: idx * 1.1,
      speechCooldown: 1.5 + Math.random() * 2.5,
      tumbleTimer: 0,
      activeBubble: null,
    };

    // Ragdoll tumble if bumped by the truck, then recover upright so they stay scoopable!
    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (agent.state === 'grabbed' || agent.state === 'hoppered') return;
      const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
      if (!hitByTruck) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 3.0) {
        agent.state = 'tumbled';
        agent.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
        this.speak(
          agent,
          isChild ? 'WHOA! WATCH OUT BUS!' : 'OW!! MY OTHER LEG!!',
          'panic',
          true,
          2.6,
          true
        );
      }
    });

    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      agent.state = 'grabbed';
      rig.beaconGroup.visible = false;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      this.speak(
        agent,
        isChild ? pickRandom(KID_GRAB_QUOTES) : pickRandom(PATIENT_GRAB_QUOTES),
        isChild ? 'cheer' : 'panic',
        true,
        2.5,
        true
      );
      this.callbacks.onPassengerPickedUp?.(entity);
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      if (agent.state === 'hoppered') return;
      agent.state = 'tumbled';
      agent.tumbleTimer = 0;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      if (wasYeeted) {
        this.speak(
          agent,
          isChild ? 'WEEEEEEE!!' : 'NOT THIS WAY TO THE HOSPITAL!!',
          'panic',
          true,
          2.6,
          true
        );
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      agent.state = 'hoppered';
      rig.beaconGroup.visible = false;
      this.syncBusStopPoleVisibility();
      this.speak(
        agent,
        isChild ? pickRandom(KID_HOPPER_QUOTES) : pickRandom(PATIENT_HOPPER_QUOTES),
        isChild ? 'cheer' : 'panic',
        !isChild,
        3.2,
        true
      );
    };

    this.agents.push(agent);
    this.grabbables.push(entity);
    return agent;
  }

  private speak(
    agent: PassengerAgent,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration = 3.0,
    force = false
  ): void {
    if (!force && agent.speechCooldown > 0) return;

    agent.speechCooldown = isPanic ? 2.2 : 5.2 + Math.random() * 2.5;
    const headOffsetY = agent.kind === 'school_child' ? 0.98 : 1.28;
    const worldPos = new THREE.Vector3();
    if (agent.state === 'hoppered') {
      agent.entity.mesh.getWorldPosition(worldPos);
      worldPos.y += headOffsetY;
    } else {
      worldPos.set(
        agent.entity.body.position.x,
        agent.entity.body.position.y + headOffsetY,
        agent.entity.body.position.z
      );
    }

    const bubble: SpeechBubbleSource = {
      id: `job_bubble_${++this.bubbleCounter}`,
      text,
      worldPos,
      mood,
      ttl: duration,
      maxTtl: duration,
    };
    agent.activeBubble = bubble;
    this.callbacks.onPassengerSpeak?.(bubble, isPanic);
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public getWaitingMinimapMarkers(): Array<{
    x: number;
    z: number;
    kind: 'school_child' | 'patient';
  }> {
    const markers: Array<{ x: number; z: number; kind: 'school_child' | 'patient' }> = [];
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.state === 'waiting' || a.state === 'tumbled') {
        markers.push({
          x: a.entity.body.position.x,
          z: a.entity.body.position.z,
          kind: a.kind,
        });
      }
    }
    return markers;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.agents.length; i++) {
      const b = this.agents[i].activeBubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    return out;
  }

  public scheduleRespawn(jobKind: 'school' | 'hospital'): void {
    if (jobKind === 'school') {
      this.schoolRespawnTimer = RESPAWN_DELAY_SEC;
    } else {
      this.hospitalRespawnTimer = RESPAWN_DELAY_SEC;
    }
  }

  private pruneFinishedAgents(): void {
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      if (
        a.state === 'hoppered' &&
        !a.entity.mesh.visible &&
        a.entity.mesh.parent === null &&
        a.activeBubble === null
      ) {
        this.world.removeBody(a.entity.body);
        const gIdx = this.grabbables.indexOf(a.entity);
        if (gIdx !== -1) {
          this.grabbables.splice(gIdx, 1);
        }
        this.agents.splice(i, 1);
      }
    }
  }

  public update(dt: number, truckPos: THREE.Vector3): void {
    const stepDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsed += stepDt;

    // 1. Step respawn timers for fresh endless moonlighting runs
    if (this.schoolRespawnTimer > 0) {
      this.schoolRespawnTimer -= stepDt;
      if (this.schoolRespawnTimer <= 0) {
        this.schoolRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('school_child', TARGET_WAITING_KIDS);
      }
    }
    if (this.hospitalRespawnTimer > 0) {
      this.hospitalRespawnTimer -= stepDt;
      if (this.hospitalRespawnTimer <= 0) {
        this.hospitalRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('patient', TARGET_WAITING_PATIENTS);
      }
    }

    // 2. Animate all side-job passengers
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      const { body } = agent.entity;
      const { rig } = agent;

      agent.animTime += stepDt;
      if (agent.speechCooldown > 0) {
        agent.speechCooldown = Math.max(0, agent.speechCooldown - stepDt);
      }

      if (agent.state === 'waiting') {
        this.updateWaiting(agent, stepDt, truckPos);
      } else if (agent.state === 'grabbed') {
        this.updateGrabbed(agent);
      } else if (agent.state === 'tumbled') {
        this.updateTumbled(agent, stepDt);
      } else if (agent.state === 'hoppered') {
        this.updateHoppered(agent);
      }

      // Sync physics -> visual mesh ONLY when NOT riding inside the hopper
      // (HopperContentsManager directly owns mesh transform while hoppered!)
      if (agent.state !== 'hoppered' && !agent.entity.isInHopper) {
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
      }

      // Update active speech bubble TTL & tracking position
      if (agent.activeBubble) {
        agent.activeBubble.ttl -= stepDt;
        if (agent.activeBubble.ttl <= 0) {
          agent.activeBubble = null;
        } else {
          const headOffsetY = agent.kind === 'school_child' ? 0.98 : 1.28;
          if (agent.state === 'hoppered') {
            rig.root.getWorldPosition(agent.activeBubble.worldPos);
            agent.activeBubble.worldPos.y += headOffsetY;
          } else {
            agent.activeBubble.worldPos.set(
              body.position.x,
              body.position.y + headOffsetY,
              body.position.z
            );
          }
        }
      }
    }
  }

  private updateWaiting(agent: PassengerAgent, dt: number, truckPos: THREE.Vector3): void {
    const { body } = agent.entity;
    const { rig } = agent;
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.velocity.x *= 0.8;
    body.velocity.z *= 0.8;

    const dx = truckPos.x - body.position.x;
    const dz = truckPos.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    // Face the approaching truck when within 24m, else face the road
    const desiredYaw = dist < 24 ? Math.atan2(dx, dz) : agent.spot.yaw;
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Bob & rotate floating overhead beacon
    rig.beaconGroup.visible = true;
    const baseBeaconY = agent.kind === 'school_child' ? 1.32 : 1.48;
    rig.beaconGroup.position.y = baseBeaconY + Math.sin(this.elapsed * 3.8 + agent.animTime) * 0.14;
    rig.beaconGroup.rotation.y += dt * (agent.kind === 'school_child' ? 2.4 : 2.0);
    if (agent.kind === 'patient') {
      const pulse = 1 + Math.sin(this.elapsed * 6.5) * 0.14;
      rig.beaconGroup.scale.setScalar(pulse);
    }

    if (agent.kind === 'school_child') {
      const excited = dist < 22;
      const bounce = excited ? Math.abs(Math.sin(agent.animTime * 9.5)) * 0.1 : 0;
      rig.bodyPivot.position.y = bounce;
      rig.bodyPivot.rotation.set(0, 0, 0);

      // Animated excited waving arm!
      const waveRate = excited ? 12 : 4.5;
      rig.rightArmPivot.rotation.x = excited ? -2.75 : -1.9;
      rig.rightArmPivot.rotation.z = 0.35 + Math.sin(agent.animTime * waveRate) * (excited ? 0.55 : 0.25);
      rig.leftArmPivot.rotation.x = excited ? -0.5 + Math.cos(agent.animTime * waveRate) * 0.35 : 0;
      rig.leftArmPivot.rotation.z = -0.15;
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.5) * 0.2;

      if (dist < 18 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(KID_APPROACH_QUOTES), 'cheer', false, 3.0, false);
      }
    } else {
      // Patient waiting animations (Bandaged hunched wince vs Queasy clutching stomach sway)
      rig.bodyPivot.position.y = 0;
      if (agent.variant === 'bandaged') {
        rig.bodyPivot.rotation.x = 0.24 + Math.sin(agent.animTime * 2.8) * 0.05;
        rig.bodyPivot.rotation.z = Math.sin(agent.animTime * 2.1) * 0.09;
        // Healthy left arm waves weakly for help; cast right arm stays cradled in sling
        rig.leftArmPivot.rotation.x = dist < 22 ? -2.2 + Math.sin(agent.animTime * 5.5) * 0.35 : -0.4;
        rig.leftArmPivot.rotation.z = -0.35;
        rig.rightArmPivot.rotation.x = -0.2;
        rig.rightArmPivot.rotation.z = 0.08;
        rig.headGroup.rotation.z = Math.sin(agent.animTime * 3.5) * 0.12;
      } else {
        // Queasy patient clutching stomach & swaying dizzily
        rig.bodyPivot.rotation.x = 0.32;
        rig.bodyPivot.rotation.z = Math.sin(agent.animTime * 3.2) * 0.18;
        rig.leftArmPivot.rotation.x = -0.85;
        rig.leftArmPivot.rotation.z = 0.42;
        rig.rightArmPivot.rotation.x = -0.85;
        rig.rightArmPivot.rotation.z = -0.42;
        rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.6) * 0.28;
        rig.headGroup.rotation.z = Math.cos(agent.animTime * 3.2) * 0.18;
      }
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;

      if (dist < 22 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(PATIENT_WAIT_QUOTES), 'panic', false, 3.2, false);
      }
    }
  }

  private updateGrabbed(agent: PassengerAgent): void {
    const { rig } = agent;
    rig.beaconGroup.visible = false;
    rig.bodyPivot.position.y = 0;
    rig.bodyPivot.rotation.set(0, 0, 0);

    const t = agent.animTime * 16;
    rig.leftArmPivot.rotation.x = -2.2 + Math.sin(t) * 0.9;
    rig.rightArmPivot.rotation.x = -2.2 + Math.cos(t * 1.1) * 0.9;
    rig.leftArmPivot.rotation.z = -0.55;
    rig.rightArmPivot.rotation.z = 0.55;
    rig.leftLegPivot.rotation.x = Math.sin(t * 1.05) * 0.85;
    rig.rightLegPivot.rotation.x = -Math.sin(t * 1.05) * 0.85;
  }

  private updateTumbled(agent: PassengerAgent, dt: number): void {
    const { body } = agent.entity;
    const { rig } = agent;
    agent.tumbleTimer += dt;
    rig.beaconGroup.visible = true;
    rig.bodyPivot.position.y = 0;
    rig.bodyPivot.rotation.set(0, 0, 0);

    const t = agent.animTime * 10;
    rig.leftArmPivot.rotation.x = Math.sin(t) * 0.7;
    rig.rightArmPivot.rotation.x = Math.cos(t) * 0.7;
    rig.leftLegPivot.rotation.x = Math.cos(t) * 0.6;
    rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.6;

    // Stand back up once settled so player can still pick them up!
    if (agent.tumbleTimer > 1.7 && body.velocity.lengthSquared() < 0.8 && body.position.y < 1.5) {
      agent.state = 'waiting';
      body.angularFactor.set(0, 1, 0);
      body.angularVelocity.set(0, 0, 0);
      body.velocity.set(0, 1.2, 0);
      const halfH = agent.kind === 'school_child' ? 0.64 : 0.87;
      body.position.y = Math.max(body.position.y, halfH);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
    }
  }

  private updateHoppered(agent: PassengerAgent): void {
    const { rig } = agent;
    rig.beaconGroup.visible = false;
    rig.bodyPivot.position.y = 0;
    rig.bodyPivot.rotation.set(0, 0, 0);

    const health = agent.entity.mesh.userData.hopperHealth as string | undefined;
    if (health === 'incapacitated') {
      // Totally limp when knocked out by the compactor
      rig.leftArmPivot.rotation.set(0.2, 0, -0.7);
      rig.rightArmPivot.rotation.set(0.2, 0, 0.7);
      rig.leftLegPivot.rotation.x = 0.1;
      rig.rightLegPivot.rotation.x = -0.1;
      rig.headGroup.rotation.set(0.2, 0, 0.3);
      return;
    }

    const speed = health === 'injured' ? 6 : 12;
    const t = agent.animTime * speed;
    if (agent.kind === 'school_child') {
      rig.leftArmPivot.rotation.x = -2.5 + Math.sin(t) * 0.45;
      rig.rightArmPivot.rotation.x = -2.5 + Math.cos(t) * 0.45;
      rig.leftArmPivot.rotation.z = -0.35;
      rig.rightArmPivot.rotation.z = 0.35;
    } else {
      rig.leftArmPivot.rotation.x = -1.7 + Math.sin(t) * 0.35;
      rig.rightArmPivot.rotation.x = agent.variant === 'bandaged' ? -0.3 : -1.5 + Math.cos(t) * 0.3;
      rig.leftArmPivot.rotation.z = -0.25;
      rig.rightArmPivot.rotation.z = 0.25;
    }
    rig.leftLegPivot.rotation.x = 0.25;
    rig.rightLegPivot.rotation.x = -0.25;
  }
}
