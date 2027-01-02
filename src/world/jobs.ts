import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type AlpineShuttleDestId,
  type GrabbableEntity,
  type HousePlot,
  type SpeechBubbleSource,
  type SuburbLayout,
  type TaxiDestinationId,
  type TaxiZoneInfo,
  type TipZoneInfo,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface SideJobsCallbacks {
  onPassengerSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onPassengerPickedUp?: (entity: GrabbableEntity) => void;
  onRoswellAlienDelivered?: (entity: GrabbableEntity, reward: number) => void;
}

type PassengerKind =
  | 'school_child'
  | 'patient'
  | 'swimmer'
  | 'taxi_passenger'
  | 'stranded_skier'
  | 'vip_skier'
  | 'roswell_alien'
  | 'hazmat_scientist'
  | 'conspiracy_nutter';
type PassengerState =
  | 'waiting'
  | 'grabbed'
  | 'tumbled'
  | 'hoppered'
  | 'going_home'
  | 'went_home'
  | 'homeless_angry'
  | 'dead';
type PatientVariant = 'bandaged' | 'queasy';
type TaxiOutfitVariant = 'hawaiian' | 'resort' | 'gym';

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

interface SwimmerStyle {
  name: string;
  rashieColor: number;
  shortsColor: number;
  skinColor: number;
  hairColor: number;
  goggleColor: number;
}

interface TaxiStyle {
  name: string;
  variant: TaxiOutfitVariant;
  topColor: number;
  accentColor: number;
  bottomColor: number;
  skinColor: number;
  hairColor: number;
  hatColor: number | null;
}

interface StrandedSkierStyle {
  name: string;
  jacketColor: number;
  pantsColor: number;
  beanieColor: number;
  skiColor: number;
  goggleColor: number;
  skinColor: number;
}

interface VipSkierStyle {
  name: string;
  parkaColor: number;
  furColor: number;
  pantsColor: number;
  beanieColor: number;
  mugColor: number;
  skinColor: number;
}

interface RoswellAlienStyle {
  skinColor: number;
  bodyColor: number;
  glowColor: number;
}

interface HazmatScientistStyle {
  suitColor: number;
  trimColor: number;
  specimenColor: number;
}

interface ConspiracyNutterStyle {
  vestColor: number;
  shirtColor: number;
  pantsColor: number;
  packColor: number;
  skinColor: number;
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
  splashRing?: THREE.Mesh;
  haloGroup?: THREE.Group;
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
  kind: PassengerKind;
  variant?: PatientVariant;
  taxiDestId?: TaxiDestinationId;
  taxiDestLabel?: string;
  vipDestId?: AlpineShuttleDestId;
  vipDestLabel?: string;
  entity: GrabbableEntity;
  rig: PassengerRig;
  spot: SpawnSpot;
  state: PassengerState;
  yaw: number;
  animTime: number;
  speechCooldown: number;
  tumbleTimer: number;
  walkHomeTimer: number;
  activeBubble: SpeechBubbleSource | null;
  deliveredSpoken?: boolean;
  isDead: boolean;
  isBuriedInDrift?: boolean;
  buriedDriftMesh?: THREE.Group | null;
  isDistanceCulled: boolean;
  hp: number;
  fireTimer: number;
  fireFlameGroup?: THREE.Group;
  fireTickAccum: number;
  fireZigzagTimer: number;
  fireRunYaw: number;
}

interface SnowPopParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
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
const TARGET_WAITING_SWIMMERS = 3;
const TARGET_WAITING_TAXIS = 3;
const TARGET_WAITING_STRANDED_SKIERS = 3;
const TARGET_WAITING_VIP_SKIERS = 3;
const TARGET_WAITING_ROSWELL_ALIENS = 4;
const TARGET_WAITING_HAZMAT_SCIENTISTS = 3;
const TARGET_WAITING_CONSPIRACY_NUTTERS = 4;
const RESPAWN_DELAY_SEC = 10.0;

const PASSENGER_FIRE_QUOTES: readonly string[] = [
  "I'M ON FIRE!! AHHH!!",
  'STOP DROP AND ROLL!!',
  'HOT!! HOT!! TOO HOT!!',
  'MY SUIT IS MELTING!!',
];

const SHARED_PASSENGER_FLAME_OUTER_GEO = new THREE.ConeGeometry(0.22, 0.7, 5);
const SHARED_PASSENGER_FLAME_MID_GEO = new THREE.ConeGeometry(0.16, 0.54, 5);
const SHARED_PASSENGER_FLAME_INNER_GEO = new THREE.ConeGeometry(0.11, 0.4, 5);
const SHARED_PASSENGER_FLAME_OUTER_MAT = new THREE.MeshBasicMaterial({
  color: 0xff5500,
  transparent: true,
  opacity: 0.88,
});
const SHARED_PASSENGER_FLAME_MID_MAT = new THREE.MeshBasicMaterial({
  color: 0xff9900,
  transparent: true,
  opacity: 0.92,
});
const SHARED_PASSENGER_FLAME_INNER_MAT = new THREE.MeshBasicMaterial({
  color: 0xffe066,
  transparent: true,
  opacity: 0.96,
});

function createPassengerFlameGroup(isChild: boolean): THREE.Group {
  const group = new THREE.Group();
  group.position.set(0, isChild ? 0.04 : 0.08, 0);

  const outer = new THREE.Mesh(
    SHARED_PASSENGER_FLAME_OUTER_GEO,
    SHARED_PASSENGER_FLAME_OUTER_MAT
  );
  outer.position.set(0, 0.25, 0);
  outer.castShadow = false;
  outer.receiveShadow = false;

  const mid = new THREE.Mesh(
    SHARED_PASSENGER_FLAME_MID_GEO,
    SHARED_PASSENGER_FLAME_MID_MAT
  );
  mid.position.set(-0.11, 0.2, 0.1);
  mid.rotation.set(0.16, 0.4, 0.2);
  mid.castShadow = false;
  mid.receiveShadow = false;

  const inner = new THREE.Mesh(
    SHARED_PASSENGER_FLAME_INNER_GEO,
    SHARED_PASSENGER_FLAME_INNER_MAT
  );
  inner.position.set(0.1, 0.22, -0.08);
  inner.rotation.set(-0.14, -0.5, -0.18);
  inner.castShadow = false;
  inner.receiveShadow = false;

  group.add(outer, mid, inner);
  if (isChild) {
    group.scale.setScalar(0.82);
  }
  return group;
}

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

const SWIMMER_STYLES: SwimmerStyle[] = [
  {
    name: 'Splashy Steve (Swimmer)',
    rashieColor: 0xff5a1f,
    shortsColor: 0x0ea5e9,
    skinColor: 0xf4c29f,
    hairColor: 0x5c3a21,
    goggleColor: 0xfacc15,
  },
  {
    name: 'Wavy Wendy (Swimmer)',
    rashieColor: 0xec4899,
    shortsColor: 0x14b8a6,
    skinColor: 0xffd7ba,
    hairColor: 0x92400e,
    goggleColor: 0x38bdf8,
  },
  {
    name: 'Floaty Frank (Swimmer)',
    rashieColor: 0x22c55e,
    shortsColor: 0x1d4ed8,
    skinColor: 0xe2a882,
    hairColor: 0x1f2937,
    goggleColor: 0xf97316,
  },
  {
    name: 'Tidal Tina (Swimmer)',
    rashieColor: 0x06b6d4,
    shortsColor: 0xf43f5e,
    skinColor: 0xd49a6a,
    hairColor: 0x3b2314,
    goggleColor: 0xfde047,
  },
];

const TAXI_STYLES: TaxiStyle[] = [
  {
    name: 'Tourist Terry',
    variant: 'hawaiian',
    topColor: 0xff6b6b,
    accentColor: 0xfef08a,
    bottomColor: 0xd6bfa2,
    skinColor: 0xf5c6a5,
    hairColor: 0x6b4423,
    hatColor: 0xf4d58d,
  },
  {
    name: 'Resort Brenda',
    variant: 'resort',
    topColor: 0x06b6d4,
    accentColor: 0xffffff,
    bottomColor: 0x0891b2,
    skinColor: 0xffd8be,
    hairColor: 0xb45309,
    hatColor: 0xfde68a,
  },
  {
    name: 'Flexing Brad',
    variant: 'gym',
    topColor: 0x84cc16,
    accentColor: 0x1e293b,
    bottomColor: 0x1f2937,
    skinColor: 0xe6ad84,
    hairColor: 0x292524,
    hatColor: null,
  },
  {
    name: 'Holiday Helen',
    variant: 'hawaiian',
    topColor: 0xa855f7,
    accentColor: 0x38bdf8,
    bottomColor: 0xf8fafc,
    skinColor: 0xc98a5b,
    hairColor: 0x1c1917,
    hatColor: 0xf472b6,
  },
];

const SWIMMER_WAIT_QUOTES = [
  'HELP! CRAMP!',
  "I'M DROWNING!",
  'SAVE ME, BIN TRUCK!',
  'SHARK?! OH, SEAWEED!',
];

const SWIMMER_GRAB_QUOTES = [
  'MY HERO! BIG METAL CLAW!',
  'THANK GOODNESS! WATCH MY FLIPPERS!',
  'BEST LIFEGUARD TRUCK EVER!',
];

const SWIMMER_HOPPER_QUOTES = [
  'DROP ME AT THE LIFEGUARD TOWER!',
  'I SWALLOWED SO MUCH SALTWATER!',
  'NEVER SWIMMING AFTER A MEAT PIE AGAIN!',
];

const TAXI_GRAB_QUOTES = [
  'OH! FANCY VALET SERVICE!',
  "DON'T CRUSH MY SUNNIES!",
  'FIVE STARS FOR SPEED!',
];

const TAXI_DEST_QUOTES: Record<TaxiDestinationId, readonly string[]> = {
  hotel: [
    'TAKE ME TO BAYSIDE GRAND HOTEL!',
    'BAYSIDE GRAND HOTEL, STEP ON IT!',
  ],
  bar: [
    'SUNSET BEACH BAR, PLEASE!',
    'TAKE ME TO SUNSET BEACH BAR!',
  ],
  gym: [
    'DROP ME AT BAYSIDE GYM!',
    'BAYSIDE GYM — LEG DAY!',
  ],
  cafe: [
    'BEACHSIDE CAFE, STEP ON IT!',
    'TAKE ME TO BEACHSIDE CAFE!',
  ],
};

const FALLBACK_TAXI_ZONES: TaxiZoneInfo[] = [
  {
    id: 'hotel',
    label: 'Bayside Grand Hotel',
    badge: 'H',
    center: new THREE.Vector3(-42, 0, -42),
    radius: 10,
  },
  {
    id: 'cafe',
    label: 'Beachside Cafe',
    badge: 'C',
    center: new THREE.Vector3(78, 0, -52),
    radius: 9,
  },
  {
    id: 'bar',
    label: 'Sunset Beach Bar',
    badge: 'B',
    center: new THREE.Vector3(78, 0, 56),
    radius: 9,
  },
  {
    id: 'gym',
    label: 'Bayside Gym',
    badge: 'G',
    center: new THREE.Vector3(-42, 0, 42),
    radius: 10,
  },
];

const STRANDED_SKIER_STYLES: StrandedSkierStyle[] = [
  {
    name: 'Stranded Skier',
    jacketColor: 0xff5a1f,
    pantsColor: 0x1e293b,
    beanieColor: 0xfacc15,
    skiColor: 0x06b6d4,
    goggleColor: 0x38bdf8,
    skinColor: 0xf4c29f,
  },
  {
    name: 'Stranded Skier',
    jacketColor: 0xec4899,
    pantsColor: 0x0f172a,
    beanieColor: 0x38bdf8,
    skiColor: 0xfacc15,
    goggleColor: 0xffbe0b,
    skinColor: 0xffd7ba,
  },
  {
    name: 'Stranded Skier',
    jacketColor: 0x14b8a6,
    pantsColor: 0x312e81,
    beanieColor: 0xef4444,
    skiColor: 0xff2a85,
    goggleColor: 0x39ff14,
    skinColor: 0xe8b490,
  },
  {
    name: 'Stranded Skier',
    jacketColor: 0xfacc15,
    pantsColor: 0x1f2937,
    beanieColor: 0xa855f7,
    skiColor: 0xef4444,
    goggleColor: 0x00f5ff,
    skinColor: 0xd49a6a,
  },
];

const VIP_SKIER_STYLES: VipSkierStyle[] = [
  {
    name: 'VIP Skier',
    parkaColor: 0x881337,
    furColor: 0xfef3c7,
    pantsColor: 0x18181b,
    beanieColor: 0xfacc15,
    mugColor: 0xef4444,
    skinColor: 0xffd8be,
  },
  {
    name: 'VIP Skier',
    parkaColor: 0x1e3a8a,
    furColor: 0xf8fafc,
    pantsColor: 0x1e293b,
    beanieColor: 0x38bdf8,
    mugColor: 0xf59e0b,
    skinColor: 0xf5c6a5,
  },
  {
    name: 'VIP Skier',
    parkaColor: 0x065f46,
    furColor: 0xfde68a,
    pantsColor: 0x111827,
    beanieColor: 0xf43f5e,
    mugColor: 0x06b6d4,
    skinColor: 0xc98a5b,
  },
  {
    name: 'VIP Skier',
    parkaColor: 0xf1f5f9,
    furColor: 0xd6bfa2,
    pantsColor: 0x334155,
    beanieColor: 0xa855f7,
    mugColor: 0xec4899,
    skinColor: 0xe6ad84,
  },
];

const STRANDED_SKIER_WAIT_QUOTES = [
  "I'M BURIED IN SNOW! PULL ME OUT WITH THE ARM!",
  'STUCK WAIST-DEEP IN A DRIFT! HELP!',
  'MY ANKLE! SKI PATROL!!',
  'HEEEELP! NEED FIRST AID!',
];

const STRANDED_SKIER_GRAB_QUOTES = [
  'THANK GOODNESS! SKI PATROL CLAW!',
  'EASY ON MY TWISTED SKI!',
  'BEST MOUNTAIN RESCUE EVER!',
];

const STRANDED_SKIER_HOPPER_QUOTES = [
  'TO THE SKI PATROL FIRST AID HUT!',
  'GET ME SOME ICE AND A BANDAGE!',
  'NEVER DOING A BLACK DIAMOND AGAIN!',
];

const VIP_SKIER_SUMMIT_QUOTES = [
  'TAKE ME TO THE SUMMIT LODGE! 🏔️',
  'DOES THIS TRUCK TAKE THE SKI LIFT?!',
];

const VIP_SKIER_CHALET_QUOTES = [
  'CHALET FONDUE, DRIVER! ☕',
  'DOES THIS TRUCK TAKE THE SKI LIFT?!',
];

const VIP_SKIER_GRAB_QUOTES = [
  "DON'T SPILL MY HOT CHOCOLATE!",
  'LUXURY CLAW SHUTTLE! FIVE STARS!',
  'SO GLAMOROUS! UP TO THE LODGE!',
];

const ROSWELL_ALIEN_STYLES: RoswellAlienStyle[] = [
  { skinColor: 0xc5ced6, bodyColor: 0xaeb9c4, glowColor: 0x39ff14 },
  { skinColor: 0xbac6d0, bodyColor: 0x9aa7b4, glowColor: 0x4ade80 },
  { skinColor: 0xd0d9e1, bodyColor: 0xb4c0cb, glowColor: 0x22c55e },
  { skinColor: 0xb2bec8, bodyColor: 0x94a3b8, glowColor: 0x39ff14 },
];

const HAZMAT_SCIENTIST_STYLES: HazmatScientistStyle[] = [
  { suitColor: 0xfacc15, trimColor: 0x18181b, specimenColor: 0x39ff14 },
  { suitColor: 0xfde047, trimColor: 0x1f2937, specimenColor: 0x4ade80 },
  { suitColor: 0xfbbf24, trimColor: 0x111827, specimenColor: 0x22c55e },
];

const ALIEN_WAIT_QUOTES = [
  "SMUGGLE ME THROUGH HANGAR 51'S STARGATE!",
  "THE GUARDS WON'T LET ME NEAR THE PORTAL!",
  'TAKE ME HOME TO XENON-9!',
];

const ALIEN_GRAB_QUOTES = [
  'WHOA! EARTHLING CLAW TECHNOLOGY!',
  'HIDE ME UNDER THE BIN BAGS!',
  'HEAD STRAIGHT FOR HANGAR 51!',
];

const ALIEN_HOPPER_QUOTES = [
  'KEEP DRIVING — STRAIGHT INTO HANGAR 51!',
  'ACT CASUAL AT THE GATE CHECKPOINT!',
];

export const ALIEN_DELIVERY_QUOTES = [
  "HOME SWEET XENON-9!! HERE'S $260!",
  'BEST INTERGALACTIC GARBAGE UBER EVER!',
] as const;

const HAZMAT_WAIT_QUOTES = [
  'CONTAINMENT BREACH! RUSH ME TO THE BIO-LAB!',
  'MY SPECIMEN IS GLOWING — DRIVE!',
  'DROP ME AT CONTAINMENT BUNKER!',
  'GEIGER COUNTER IS PEGGED — HURRY!',
];

const HAZMAT_GRAB_QUOTES = [
  'CAREFUL WITH THE SPECIMEN CASE!',
  'IS THIS CLAW RADIATION-SHIELDED?!',
  "DON'T SHAKE THE CONTAINMENT VIAL!",
];

const HAZMAT_HOPPER_QUOTES = [
  'DROP ME AT CONTAINMENT BUNKER! ☢️',
  'MY SPECIMEN IS HUMMING LOUDER — DRIVE!',
  'HOPE THIS BIN TRUCK IS LEAD-LINED!',
];

const CONSPIRACY_NUTTER_STYLES: ConspiracyNutterStyle[] = [
  {
    vestColor: 0x9c8b63,
    shirtColor: 0x2f3b32,
    pantsColor: 0x334155,
    packColor: 0x5c4b32,
    skinColor: 0xf4c29f,
  },
  {
    vestColor: 0x8d7b54,
    shirtColor: 0x1e293b,
    pantsColor: 0x4b5563,
    packColor: 0x4a5d3c,
    skinColor: 0xffd7ba,
  },
  {
    vestColor: 0xa69265,
    shirtColor: 0x3f2e26,
    pantsColor: 0x293548,
    packColor: 0x6b583a,
    skinColor: 0xe8b490,
  },
  {
    vestColor: 0x847451,
    shirtColor: 0x2b3a4a,
    pantsColor: 0x374151,
    packColor: 0x526142,
    skinColor: 0xd9a176,
  },
];

const CONSPIRACY_WAIT_QUOTES = [
  'PSST! SMUGGLE ME PAST THE GATE FOR $220!',
  'THE TRUTH IS IN HANGAR 18! BIN ME!',
  "I'LL PAY BIG TO GET INSIDE AREA 51!",
  "DON'T SNITCH ME OUT TO SECURITY!",
];

const CONSPIRACY_GRAB_QUOTES = [
  'SHHH! KEEP ME HIDDEN FROM THE CAMERAS!',
  'GET ME PAST THAT SECURITY FENCE!',
  'WATCH MY TINFOIL HAT — IT BLOCKS MIND RAYS!',
];

const CONSPIRACY_HOPPER_QUOTES = [
  'PSST! SMUGGLE ME PAST THE GATE FOR $220! 🕵️',
  "DON'T SNITCH ME OUT TO SECURITY!",
  'THE TRUTH IS IN HANGAR 18 — STEP ON IT!',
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
  g.add(pole);

  // Bright yellow bus stop signboard at top
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.74, 0.09), poleMat);
  signBoard.position.y = 2.55;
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

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true });

  return g;
}

function createSchoolChildRig(style: KidStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const jumperMat = flatMat(style.jumperColor, 0.85);
  const shortsMat = flatMat(style.shortsColor, 0.85);
  const skinMat = flatMat(style.skinColor, 0.78);
  const packMat = flatMat(style.backpackColor, 0.74);
  const hatMat = flatMat(style.hatColor, 0.76);
  const hairMat = flatMat(style.hairColor, 0.85);
  const darkMat = flatMat(0x1f2228, 0.8);
  const whiteMat = flatMat(0xf8fafc, 0.82);

  // Shorter ~0.72x child proportions (physics half-height = 0.62, feet at y = -0.62)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 0.42, 8), jumperMat);
  torso.position.y = 0.02;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Crisp white school collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.07, 8), whiteMat);
  collar.position.y = 0.22;
  bodyPivot.add(collar);

  // Chunky colorful school backpack on back (-Z local)
  const backpack = new THREE.Group();
  backpack.position.set(0, 0.05, -0.22);
  const packMain = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.18), packMat);
  const packPocket = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.16, 0.07),
    flatMat(0xf8fafc, 0.8)
  );
  packPocket.position.set(0, -0.06, -0.1);
  const packHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.05), darkMat);
  packHandle.position.set(0, 0.2, 0);
  backpack.add(packMain, packPocket, packHandle);
  mergeStaticChildren(backpack, { castShadow: false, receiveShadow: true });
  bodyPivot.add(backpack);

  // Head (+Z is forward)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.4, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 1), skinMat);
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
    const peak = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.18), hatMat);
    peak.position.set(0, 0.11, 0.17);
    headGroup.add(crown, peak);
  }

  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.23, 0.17, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.31, 0.1), jumperMat);
    sleeve.position.y = -0.14;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.085), skinMat);
    hand.position.y = -0.32;
    pivot.add(sleeve, hand);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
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
    pivot.add(shortLeg, lowerLeg, shoe);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === backpack ||
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot,
  });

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

function createSwimmerRig(style: SwimmerStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const rashieMat = flatMat(style.rashieColor, 0.65);
  const shortsMat = flatMat(style.shortsColor, 0.72);
  const skinMat = flatMat(style.skinColor, 0.7);
  const hairMat = flatMat(style.hairColor, 0.8);
  const goggleMat = flatMat(style.goggleColor, 0.3, 0.25);
  const lensMat = flatMat(0x0ea5e9, 0.15, 0.4);
  const darkMat = flatMat(0x1f2228, 0.8);
  const whiteMat = flatMat(0xf8fafc, 0.65);

  // Swimwear torso (adult proportions, half-height = 0.8)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.54, 8), rashieMat);
  torso.position.y = 0.06;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Bright coastal stripe across rashie chest
  const chestStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.12, 8), whiteMat);
  chestStripe.position.y = 0.1;
  bodyPivot.add(chestStripe);

  // Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.52, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 1), skinMat);
  headGroup.add(head);

  // Wet hair cap
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.218, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5),
    hairMat
  );
  hair.position.y = 0.04;
  headGroup.add(hair);

  // Swim goggles perched on forehead / eyes
  const goggleStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.05, 10), goggleMat);
  goggleStrap.position.y = 0.05;
  headGroup.add(goggleStrap);
  for (const gx of [-0.075, 0.075]) {
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 8), goggleMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(gx, 0.045, 0.195);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.045, 8), lensMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(gx, 0.045, 0.205);
    headGroup.add(rim, lens);
  }

  // Panicked open mouth ("HELP!")
  const mouth = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.03, 8), darkMat);
  mouth.rotation.x = Math.PI / 2;
  mouth.position.set(0, -0.07, 0.195);
  headGroup.add(mouth);

  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms (bare forearms + rashie sleeves)
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.28, 0.26, 0);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.12), rashieMat);
    upper.position.y = -0.08;
    const fore = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.24, 0.105), skinMat);
    fore.position.y = -0.29;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.11), skinMat);
    hand.position.y = -0.44;
    pivot.add(upper, fore, hand);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Swim shorts + bare legs
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.12, -0.21, 0);
    const shortSeg = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.22, 0.145), shortsMat);
    shortSeg.position.y = -0.11;
    const lowerLeg = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.32, 0.11), skinMat);
    lowerLeg.position.y = -0.37;
    pivot.add(shortSeg, lowerLeg);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot,
  });

  // Foamy white splash collar around swimmer when thrashing in water
  const splashRing = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.62, 14),
    new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    })
  );
  splashRing.rotation.x = -Math.PI / 2;
  splashRing.position.y = 0.02;
  root.add(splashRing);

  // Bright pulsing ORANGE-AND-WHITE LIFEBUOY RING hovering overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.55, 0);

  const buoyOrangeMat = flatMat(0xff5a1f, 0.28, 0.08, 0xff4500, 0.85);
  const buoyWhiteMat = flatMat(0xffffff, 0.25, 0.05, 0xe0f2fe, 0.55);

  const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.095, 8, 16), buoyOrangeMat);
  beaconGroup.add(ringMesh);

  // 4 crisp white reflective bands around the lifebuoy ring
  for (let b = 0; b < 4; b++) {
    const angle = (b / 4) * Math.PI * 2;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.21, 0.21), buoyWhiteMat);
    band.position.set(Math.cos(angle) * 0.32, Math.sin(angle) * 0.32, 0);
    band.rotation.z = angle;
    beaconGroup.add(band);
  }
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
    splashRing,
  };
}

function createTaxiPassengerRig(style: TaxiStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const topMat = flatMat(style.topColor, 0.8);
  const accentMat = flatMat(style.accentColor, 0.75);
  const bottomMat = flatMat(style.bottomColor, 0.84);
  const skinMat = flatMat(style.skinColor, 0.75);
  const hairMat = flatMat(style.hairColor, 0.85);
  const shadesMat = flatMat(0x0f172a, 0.18, 0.55);
  const shoeMat = flatMat(0x334155, 0.8);

  // Stylish coastal outfit torso
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.23, 0.56, 8), topMat);
  torso.position.y = 0.06;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  if (style.variant === 'hawaiian') {
    // Tropical Hawaiian shirt collar + bright floral accent patches
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.26), accentMat);
    collar.position.set(0, 0.31, 0.04);
    const floral1 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.04), accentMat);
    floral1.position.set(-0.09, 0.14, 0.215);
    const floral2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.04), accentMat);
    floral2.position.set(0.1, -0.03, 0.22);
    bodyPivot.add(collar, floral1, floral2);
  } else if (style.variant === 'resort') {
    // Breezy resort dress flared skirt hem + white waist sash
    const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.08, 8), accentMat);
    sash.position.y = -0.14;
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.34, 0.34, 8), bottomMat);
    skirt.position.y = -0.32;
    bodyPivot.add(sash, skirt);
  } else {
    // Gym singlet with bold athletic side stripe & duffle strap
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.47), accentMat);
    stripe.position.y = 0.06;
    const headband = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.06, 8), topMat);
    headband.position.y = 0.62;
    bodyPivot.add(stripe, headband);
  }

  // Head + Sunglasses!
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 1), skinMat);
  headGroup.add(head);

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.218, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
    hairMat
  );
  hair.position.y = 0.04;
  headGroup.add(hair);

  // Stylish dark wraparound sunglasses
  const shadesBridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.065, 0.06), shadesMat);
  shadesBridge.position.set(0, 0.04, 0.195);
  headGroup.add(shadesBridge);

  // Friendly smile
  const smile = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.025), flatMat(0xffffff, 0.6));
  smile.position.set(0, -0.065, 0.198);
  headGroup.add(smile);

  if (style.hatColor !== null) {
    const hatMat = flatMat(style.hatColor, 0.78);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.36, 0.035, 10), hatMat);
    brim.position.y = 0.16;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.13, 10), hatMat);
    crown.position.y = 0.23;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.212, 0.212, 0.04, 10), accentMat);
    band.position.y = 0.185;
    headGroup.add(brim, crown, band);
  }

  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms (bare arms for gym/resort, short sleeves for Hawaiian)
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.29, 0.27, 0);
    if (style.variant === 'hawaiian') {
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.18, 0.13), topMat);
      sleeve.position.y = -0.08;
      const fore = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.28, 0.105), skinMat);
      fore.position.y = -0.3;
      pivot.add(sleeve, fore);
      mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    } else {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.44, 0.11), skinMat);
      arm.position.y = -0.21;
      arm.receiveShadow = true;
      pivot.add(arm);
    }
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.125, -0.23, 0);
    const upper = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.24, 0.14),
      style.variant === 'resort' ? skinMat : bottomMat
    );
    upper.position.y = -0.12;
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.28, 0.115), skinMat);
    lower.position.y = -0.37;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.22), shoeMat);
    shoe.position.set(0, -0.54, 0.04);
    pivot.add(upper, lower, shoe);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot,
  });

  // Bright pulsing YELLOW-CHECKERED TAXI DIAMOND BEACON overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.56, 0);

  const taxiYellowMat = flatMat(0xfacc15, 0.22, 0.18, 0xf59e0b, 1.05);
  const checkBlackMat = flatMat(0x111827, 0.35, 0.1);
  const checkWhiteMat = flatMat(0xffffff, 0.25, 0.05, 0xfef9c3, 0.5);

  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.27, 0), taxiYellowMat);
  diamond.scale.set(0.95, 1.28, 0.95);
  beaconGroup.add(diamond);

  // Checkered black-and-white TAXI band around the diamond waist
  for (let c = 0; c < 8; c++) {
    const angle = (c / 8) * Math.PI * 2;
    const tile = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.095, 0.06),
      c % 2 === 0 ? checkBlackMat : checkWhiteMat
    );
    tile.position.set(Math.sin(angle) * 0.26, 0, Math.cos(angle) * 0.26);
    tile.rotation.y = angle;
    beaconGroup.add(tile);
  }

  // Mini glowing yellow roof-sign bar on top of diamond
  const roofBar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.12), taxiYellowMat);
  roofBar.position.y = 0.42;
  beaconGroup.add(roofBar);

  mergeStaticChildren(beaconGroup, { castShadow: false, receiveShadow: false });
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
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), skinMat);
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

  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms
  const makeArm = (sideX: number, withCast: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.3, 0.27, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.42, 0.13), shirtMat);
    sleeve.position.y = -0.19;
    pivot.add(sleeve);

    if (withCast) {
      // Bulky white plaster arm cast held in a blue sling across chest!
      const castForearm = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.38), bandageMat);
      castForearm.position.set(-0.08, -0.35, 0.16);
      castForearm.rotation.y = -0.5;
      const slingStrap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.12), slingMat);
      slingStrap.position.set(-0.08, -0.22, 0.15);
      slingStrap.rotation.z = 0.45;
      pivot.add(castForearm, slingStrap);
    } else {
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), skinMat);
      hand.position.y = -0.44;
      pivot.add(hand);
    }

    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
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
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.24), darkMat);
    foot.position.set(0, -0.55, 0.05);
    pivot.add(leg, foot);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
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

function createStrandedSkierRig(style: StrandedSkierStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const jacketMat = flatMat(style.jacketColor, 0.65);
  const pantsMat = flatMat(style.pantsColor, 0.78);
  const beanieMat = flatMat(style.beanieColor, 0.84);
  const skiMat = flatMat(style.skiColor, 0.35, 0.25);
  const goggleMat = flatMat(style.goggleColor, 0.18, 0.6);
  const skinMat = flatMat(style.skinColor, 0.78);
  const whiteMat = flatMat(0xf8fafc, 0.8);
  const darkMat = flatMat(0x18181b, 0.75);
  const redCrossMat = flatMat(0xff2a2a, 0.25, 0.05, 0xff1111, 1.3);
  const poleMat = flatMat(0xdbeafe, 0.35, 0.6);

  // Bright ski jacket torso (adult proportions, half-height = 0.85)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.56, 8), jacketMat);
  torso.position.y = 0.06;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Reflective chest stripe
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.26, 0.11, 8), whiteMat);
  stripe.position.y = 0.1;
  bodyPivot.add(stripe);

  // Head + Goggles + Beanie + Wincing Face
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 1), skinMat);
  headGroup.add(head);

  // Crooked ski goggles
  const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.095, 0.09), goggleMat);
  goggles.position.set(0, 0.05, 0.185);
  goggles.rotation.z = 0.14;
  headGroup.add(goggles);

  const mouth = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 8), darkMat);
  mouth.rotation.x = Math.PI * 0.5;
  mouth.position.set(0, -0.07, 0.195);
  headGroup.add(mouth);

  const beanie = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.54),
    beanieMat
  );
  beanie.position.y = 0.06;
  const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 0), whiteMat);
  pom.position.set(0, 0.3, -0.03);
  headGroup.add(beanie, pom);

  // Spinning red-cross / bandage dizzy halo around head!
  const haloGroup = new THREE.Group();
  haloGroup.position.set(0, 0.42, 0);
  const haloRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.26, 0.03, 6, 14),
    flatMat(0xffffff, 0.4, 0.05, 0xfef2f2, 0.6)
  );
  haloRing.rotation.x = Math.PI * 0.5;
  haloGroup.add(haloRing);
  for (const side of [-1, 1] as const) {
    const miniV = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.14, 0.045), redCrossMat);
    const miniH = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.045), redCrossMat);
    miniV.position.set(side * 0.26, 0.04, 0);
    miniH.position.set(side * 0.26, 0.04, 0);
    haloGroup.add(miniV, miniH);
  }
  headGroup.add(haloGroup);

  mergeStaticChildren(headGroup, {
    castShadow: false,
    receiveShadow: true,
    skip: (obj) => obj === haloGroup,
  });
  bodyPivot.add(headGroup);

  // Arms — right hand waves a ski pole overhead for Ski Patrol rescue!
  const makeArm = (sideX: number, withWavePole: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.3, 0.27, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.14), jacketMat);
    sleeve.position.y = -0.19;
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), darkMat);
    glove.position.y = -0.43;
    pivot.add(sleeve, glove);

    if (withWavePole) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.15, 5), poleMat);
      pole.position.set(0, -0.82, 0.05);
      const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.02, 8), redCrossMat);
      basket.position.set(0, -1.28, 0.05);
      pivot.add(pole, basket);
    }
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftArmPivot = makeArm(-1, false);
  const rightArmPivot = makeArm(1, true);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs + Crooked Splayed Skis (twisted awkwardly in a snowdrift!)
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.14, -0.23, 0);
    const pant = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.44, 0.15), pantsMat);
    pant.position.y = -0.22;

    // Bandaged ankle wrap on right leg!
    if (sideX > 0) {
      const bandage = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.18, 8), whiteMat);
      bandage.position.y = -0.42;
      pivot.add(bandage);
    }

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.15, 0.25), darkMat);
    boot.position.set(0, -0.52, 0.04);

    // Crooked splayed ski
    const ski = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.036, 1.62), skiMat);
    ski.position.set(sideX * 0.06, -0.6, 0.1);
    ski.rotation.y = sideX * 0.58;
    ski.rotation.z = sideX * 0.14;

    pivot.add(pant, boot, ski);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot ||
      obj === haloGroup,
  });

  // Pulsing red-and-white SKI PATROL CROSS BEACON overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.58, 0);

  const backingPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.62, 0.08),
    flatMat(0xffffff, 0.25, 0.05, 0xf8fafc, 0.65)
  );
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.48, 0.13), redCrossMat);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.17, 0.13), redCrossMat);
  const borderRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.45, 0.05, 6, 16),
    redCrossMat
  );
  beaconGroup.add(backingPlate, crossV, crossH, borderRing);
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
    haloGroup,
  };
}

function createVipSkierRig(style: VipSkierStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const parkaMat = flatMat(style.parkaColor, 0.68, 0.06);
  const furMat = flatMat(style.furColor, 0.85, 0.02);
  const pantsMat = flatMat(style.pantsColor, 0.78);
  const beanieMat = flatMat(style.beanieColor, 0.85);
  const skinMat = flatMat(style.skinColor, 0.76);
  const goldMat = flatMat(0xfacc15, 0.2, 0.72, 0xd97706, 0.35);
  const lensMat = flatMat(0xf59e0b, 0.14, 0.8);
  const mugMat = flatMat(style.mugColor, 0.35, 0.15);
  const creamMat = flatMat(0xfffbeb, 0.8);
  const steamMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
  });
  const bootMat = flatMat(0x451a03, 0.8);

  // Plush luxury winter parka torso + fluffy faux-fur collar & hem!
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.29, 0.62, 8), parkaMat);
  torso.position.y = 0.04;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  const furCollar = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.085, 6, 12), furMat);
  furCollar.rotation.x = Math.PI * 0.5;
  furCollar.position.y = 0.34;
  bodyPivot.add(furCollar);

  const furHem = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.06, 6, 12), furMat);
  furHem.rotation.x = Math.PI * 0.5;
  furHem.position.y = -0.25;
  bodyPivot.add(furHem);

  // Gold luxury zipper trim down center front
  const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.56, 0.04), goldMat);
  zipper.position.set(0, 0.04, 0.265);
  bodyPivot.add(zipper);

  // Head + Golden Ski Goggles + Beanie
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.55, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 1), skinMat);
  headGroup.add(head);

  // Golden ski goggles perched over eyes
  const goggleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.085), goldMat);
  goggleFrame.position.set(0, 0.05, 0.185);
  const goggleLens = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.075, 0.095), lensMat);
  goggleLens.position.set(0, 0.05, 0.19);
  headGroup.add(goggleFrame, goggleLens);

  const smile = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.025), creamMat);
  smile.position.set(0, -0.065, 0.198);
  headGroup.add(smile);

  const beanie = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.54),
    beanieMat
  );
  beanie.position.y = 0.06;
  const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.085, 0), furMat);
  pom.position.set(0, 0.31, -0.02);
  headGroup.add(beanie, pom);

  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms — left hand holds a steaming hot chocolate mug!
  const makeArm = (sideX: number, withHotChoc: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.3, 0.27, 0);

    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.42, 0.145), parkaMat);
    sleeve.position.y = -0.19;
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 8), furMat);
    cuff.position.y = -0.39;
    const mitten = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.11), beanieMat);
    mitten.position.y = -0.46;
    pivot.add(sleeve, cuff, mitten);

    if (withHotChoc) {
      const mugGroup = new THREE.Group();
      mugGroup.position.set(0, -0.46, 0.12);
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.068, 0.16, 8), mugMat);
      const cream = new THREE.Mesh(new THREE.SphereGeometry(0.072, 7, 5), creamMat);
      cream.position.y = 0.08;
      const steam1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.036, 0), steamMat);
      steam1.position.set(0.02, 0.19, 0);
      const steam2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.044, 0), steamMat);
      steam2.position.set(-0.02, 0.28, 0.02);
      mugGroup.add(mug, cream, steam1, steam2);
      pivot.add(mugGroup);
    }
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftArmPivot = makeArm(-1, true);
  const rightArmPivot = makeArm(1, false);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs + Cozy Fur-Lined Snow Boots
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, -0.24, 0);
    const pant = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.44, 0.145), pantsMat);
    pant.position.y = -0.22;
    const bootTop = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.08, 8), furMat);
    bootTop.position.y = -0.44;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.15, 0.24), bootMat);
    boot.position.set(0, -0.54, 0.04);
    pivot.add(pant, bootTop, boot);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot,
  });

  // Pulsing GOLD / CYAN ALPINE DIAMOND BEACON overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.58, 0);

  const beaconGoldMat = flatMat(0xfacc15, 0.2, 0.25, 0xf59e0b, 1.15);
  const beaconCyanMat = flatMat(0x22d3ee, 0.2, 0.2, 0x06b6d4, 1.25);

  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.27, 0), beaconGoldMat);
  diamond.scale.set(0.95, 1.32, 0.95);

  const cyanRing = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.055, 6, 16), beaconCyanMat);
  cyanRing.rotation.x = Math.PI * 0.5;

  const peakCrown = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.22, 4), beaconCyanMat);
  peakCrown.position.y = 0.46;

  beaconGroup.add(diamond, cyanRing, peakCrown);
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

function createRoswellAlienRig(style: RoswellAlienStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Smooth pale-grey Roswell skin & slender silver-grey limbs
  const craniumMat = new THREE.MeshStandardMaterial({
    color: style.skinColor,
    roughness: 0.42,
    metalness: 0.14,
    flatShading: false,
  });
  const bodyMat = flatMat(style.bodyColor, 0.56, 0.16);
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x05070a,
    roughness: 0.06,
    metalness: 0.48,
    flatShading: false,
  });
  const glintMat = new THREE.MeshBasicMaterial({ color: 0xe2f8ff });
  const neonGreenMat = flatMat(style.glowColor, 0.2, 0.15, 0x22c55e, 1.4);

  // Slender tapered silver-grey torso (physics half-height = 0.80)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.105, 0.52, 8), bodyMat);
  torso.position.y = 0.02;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Narrow slender neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.15, 7), craniumMat);
  neck.position.y = 0.34;
  bodyPivot.add(neck);

  // Oversized smooth pale-grey Roswell cranium + huge glossy black angled almond eyes!
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.6, 0);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.29, 14, 10), craniumMat);
  cranium.scale.set(1.0, 1.18, 1.04);
  cranium.position.set(0, 0.09, -0.01);
  headGroup.add(cranium);

  // Tapered classic Grey alien jawline / chin
  const chin = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.26, 10), craniumMat);
  chin.rotation.x = Math.PI;
  chin.position.set(0, -0.14, 0.04);
  headGroup.add(chin);

  // Huge glossy black angled almond eyes (+Z forward)
  for (const side of [-1, 1] as const) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), eyeMat);
    eye.scale.set(1.22, 0.68, 0.42);
    eye.position.set(side * 0.115, -0.01, 0.235);
    eye.rotation.z = side * 0.44;
    eye.rotation.y = side * 0.32;
    headGroup.add(eye);

    // Subtle specular eye glint
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 5), glintMat);
    glint.position.set(side * 0.135, 0.025, 0.278);
    headGroup.add(glint);
  }

  // Tiny alien mouth slit
  const mouth = new THREE.Mesh(
    new THREE.BoxGeometry(0.065, 0.014, 0.02),
    flatMat(0x475569, 0.7)
  );
  mouth.position.set(0, -0.165, 0.165);
  headGroup.add(mouth);

  bodyPivot.add(headGroup);

  // Slender waving silver-grey arms with elongated alien hands
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.19, 0.24, 0);
    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.48, 7), bodyMat);
    upperArm.position.y = -0.22;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.04), craniumMat);
    hand.position.y = -0.49;
    pivot.add(upperArm, hand);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Slender silver-grey legs
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.085, -0.22, 0);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.04, 0.5, 7), bodyMat);
    leg.position.y = -0.25;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.18), bodyMat);
    foot.position.set(0, -0.52, 0.04);
    pivot.add(leg, foot);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  // Glowing NEON-GREEN pulsing alien UFO pickup beacon overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.62, 0);

  const alienDiamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), neonGreenMat);
  alienDiamond.scale.set(0.9, 1.25, 0.9);
  const saucerRing = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.05, 6, 16), neonGreenMat);
  saucerRing.rotation.x = Math.PI * 0.5;
  const beaconRing = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.42, 16),
    new THREE.MeshBasicMaterial({
      color: 0x39ff14,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    })
  );
  beaconRing.rotation.x = Math.PI * 0.5;
  beaconGroup.add(alienDiamond, saucerRing, beaconRing);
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

function createHazmatScientistRig(style: HazmatScientistStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const suitMat = flatMat(style.suitColor, 0.66, 0.06);
  const trimMat = flatMat(style.trimColor, 0.72, 0.14);
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    emissive: 0x064e3b,
    emissiveIntensity: 0.3,
    roughness: 0.1,
    metalness: 0.82,
    flatShading: true,
  });
  const specimenGlowMat = flatMat(style.specimenColor, 0.18, 0.1, 0x22c55e, 1.5);
  const amberBeaconMat = flatMat(0xf59e0b, 0.22, 0.18, 0xd97706, 1.35);
  const caseMat = flatMat(0x27272a, 0.42, 0.55);

  // Bulky bright yellow hazmat torso (adult proportions, half-height = 0.85)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.6, 8), suitMat);
  torso.position.y = 0.05;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Black biohazard seam zipper + belt + air-scrubber pack on back
  const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.58, 0.04), trimMat);
  zipper.position.set(0, 0.05, 0.26);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.278, 0.278, 0.075, 8), trimMat);
  belt.position.y = -0.14;
  const airPack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.14), trimMat);
  airPack.position.set(0, 0.08, -0.25);
  const packGauge = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.04), specimenGlowMat);
  packGauge.position.set(0, 0.12, -0.33);
  bodyPivot.add(zipper, belt, airPack, packGauge);

  // Yellow hazmat hood + dark reflective visor!
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.55, 0);

  const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 1), suitMat);
  hood.scale.set(1.02, 1.08, 1.04);
  const hoodCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.26, 0.12, 8), suitMat);
  hoodCollar.position.y = -0.16;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.19, 0.08), visorMat);
  visor.position.set(0, 0.03, 0.205);
  const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.05), trimMat);
  visorFrame.position.set(0, 0.03, 0.19);
  headGroup.add(hood, hoodCollar, visorFrame, visor);
  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms — black heavy gloves; left hand carries a glowing green specimen briefcase!
  const makeArm = (sideX: number, withBriefcase: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.32, 0.26, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.42, 0.145), suitMat);
    sleeve.position.y = -0.19;
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.125, 0.125), trimMat);
    glove.position.y = -0.45;
    pivot.add(sleeve, glove);

    if (withBriefcase) {
      const briefcase = new THREE.Group();
      briefcase.position.set(0, -0.66, 0.05);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.16), trimMat);
      handle.position.y = 0.17;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.28, 0.38), caseMat);
      const glowWindow = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.15, 0.24), specimenGlowMat);
      const latch1 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.04, 0.04), amberBeaconMat);
      latch1.position.set(0, 0.11, -0.11);
      const latch2 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.04, 0.04), amberBeaconMat);
      latch2.position.set(0, 0.11, 0.11);
      briefcase.add(handle, body, glowWindow, latch1, latch2);
      pivot.add(briefcase);
    }
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftArmPivot = makeArm(-1, true);
  const rightArmPivot = makeArm(1, false);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs — yellow hazmat trousers + black boots
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.135, -0.24, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.46, 0.155), suitMat);
    leg.position.y = -0.23;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.14, 0.25), trimMat);
    boot.position.set(0, -0.53, 0.045);
    pivot.add(leg, boot);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot,
  });

  // Pulsing AMBER BIOHAZARD pickup beacon overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.58, 0);

  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.09, 8), trimMat);
  core.rotation.x = Math.PI * 0.5;
  beaconGroup.add(core);
  // Three glowing amber biohazard trefoil lobes around center
  for (let k = 0; k < 3; k++) {
    const angle = (k / 3) * Math.PI * 2 + Math.PI * 0.5;
    const lobe = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.042, 6, 12), amberBeaconMat);
    lobe.position.set(Math.cos(angle) * 0.14, Math.sin(angle) * 0.14, 0);
    beaconGroup.add(lobe);
  }
  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.045, 6, 16), amberBeaconMat);
  beaconGroup.add(outerRing);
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

function createConspiracyNutterRig(style: ConspiracyNutterStyle): PassengerRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const vestMat = flatMat(style.vestColor, 0.82);
  const shirtMat = flatMat(style.shirtColor, 0.85);
  const pantsMat = flatMat(style.pantsColor, 0.86);
  const packMat = flatMat(style.packColor, 0.82);
  const skinMat = flatMat(style.skinColor, 0.76);
  const darkMat = flatMat(0x181c24, 0.65, 0.25);
  const lensMat = flatMat(0x38bdf8, 0.15, 0.7, 0x0ea5e9, 0.35);
  const foilMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.18,
    metalness: 0.88,
    flatShading: true,
  });
  const violetGlowMat = flatMat(0xa855f7, 0.2, 0.22, 0x9333ea, 1.45);
  const violetTrimMat = flatMat(0xd8b4fe, 0.22, 0.18, 0xa855f7, 1.15);

  // Undershirt + Khaki Cargo Vest torso (adult proportions, half-height = 0.85)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.23, 0.56, 8), shirtMat);
  torso.position.y = 0.05;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Khaki multi-pocket cargo vest shell
  const vestBody = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.255, 0.48, 8), vestMat);
  vestBody.position.y = 0.05;
  bodyPivot.add(vestBody);

  // Utility cargo pockets on front chest & waist (+Z forward)
  for (const px of [-0.11, 0.11]) {
    const chestPocket = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.05), vestMat);
    chestPocket.position.set(px, 0.14, 0.24);
    const hipPocket = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.13, 0.055), vestMat);
    hipPocket.position.set(px, -0.06, 0.245);
    bodyPivot.add(chestPocket, hipPocket);
  }
  const zipperLine = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.48, 0.03), darkMat);
  zipperLine.position.set(0, 0.05, 0.255);
  bodyPivot.add(zipperLine);

  // Conspiracy hiking backpack on back (-Z) with rolled UFO blueprint tube & mini antenna!
  const pack = new THREE.Group();
  pack.position.set(0, 0.07, -0.28);
  const packMain = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.2), packMat);
  const packTop = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.18), vestMat);
  packTop.position.set(0, 0.24, 0);
  const mapRoll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.048, 0.048, 0.44, 7),
    flatMat(0xfef3c7, 0.8)
  );
  mapRoll.rotation.z = Math.PI * 0.5;
  mapRoll.position.set(0, 0.31, 0.02);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.38, 5), foilMat);
  antenna.position.set(0.14, 0.38, -0.02);
  pack.add(packMain, packTop, mapRoll, antenna);
  mergeStaticChildren(pack, { castShadow: false, receiveShadow: true });
  bodyPivot.add(pack);

  // Head + Shiny Silver Conical Tinfoil Hat!
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 1), skinMat);
  headGroup.add(head);

  // Wide paranoid eyes + sneaky smirk
  for (const ex of [-0.072, 0.072]) {
    const eyeWhite = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.05, 0.03),
      flatMat(0xf8fafc, 0.7)
    );
    eyeWhite.position.set(ex, 0.04, 0.19);
    const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 0.035), darkMat);
    pupil.position.set(ex, 0.04, 0.2);
    headGroup.add(eyeWhite, pupil);
  }
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.024, 0.028), darkMat);
  mouth.position.set(0, -0.07, 0.195);
  headGroup.add(mouth);

  // Shiny metallic silver conical Tinfoil Hat with crinkled brim & twisted tip!
  const foilBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.29, 0.065, 7), foilMat);
  foilBrim.position.y = 0.14;
  const foilCone = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.42, 7), foilMat);
  foilCone.position.set(0, 0.34, -0.01);
  foilCone.rotation.z = 0.07;
  const foilTip = new THREE.Mesh(new THREE.DodecahedronGeometry(0.055, 0), foilMat);
  foilTip.position.set(-0.025, 0.56, -0.01);
  headGroup.add(foilBrim, foilCone, foilTip);

  mergeStaticChildren(headGroup, { castShadow: false, receiveShadow: true });
  bodyPivot.add(headGroup);

  // Arms — left arm grips dark binoculars (held right up to eyes while spying on Area 51!)
  const makeArm = (sideX: number, withBinoculars: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.3, 0.26, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.38, 0.13), shirtMat);
    sleeve.position.y = -0.17;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.105, 0.105), skinMat);
    hand.position.y = -0.4;
    pivot.add(sleeve, hand);

    if (withBinoculars) {
      const binos = new THREE.Group();
      // Positioned so when leftArmPivot raises to x ≈ -2.15, z ≈ 0.35, binoculars sit right over eyes!
      binos.position.set(0.16, -0.44, 0.06);
      binos.rotation.set(Math.PI * 0.45, 0, 0);
      for (const bx of [-0.065, 0.065]) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.18, 8), darkMat);
        tube.position.set(bx, 0, 0);
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.02, 8), lensMat);
        lens.position.set(bx, 0.092, 0);
        binos.add(tube, lens);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.07, 0.045), darkMat);
      binos.add(bridge);
      pivot.add(binos);
    }

    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftArmPivot = makeArm(-1, true);
  const rightArmPivot = makeArm(1, false);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Legs + hiking boots
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, -0.24, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.48, 0.145), pantsMat);
    leg.position.y = -0.24;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.24), darkMat);
    boot.position.set(0, -0.53, 0.045);
    pivot.add(leg, boot);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  mergeStaticChildren(bodyPivot, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === pack ||
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot,
  });

  // Pulsing VIOLET 🕵️ detective/smuggle pickup beacon overhead!
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(0, 1.62, 0);

  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), violetGlowMat);
  diamond.scale.set(0.9, 1.25, 0.9);
  const spyRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.048, 6, 16), violetTrimMat);
  spyRing.rotation.x = Math.PI * 0.5;
  // Mini violet detective fedora crown silhouette atop the beacon!
  const fedoraBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.035, 10), violetGlowMat);
  fedoraBrim.position.y = 0.38;
  const fedoraCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.12, 8), violetTrimMat);
  fedoraCrown.position.y = 0.45;
  beaconGroup.add(diamond, spyRing, fedoraBrim, fedoraCrown);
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

function createBuriedSnowdriftMesh(skiColor: number): THREE.Group {
  const drift = new THREE.Group();
  drift.name = 'BuriedSkierSnowdrift';

  const snowBrightMat = flatMat(0xf8fafc, 0.9, 0.02);
  const snowMidMat = flatMat(0xe2f1fb, 0.92, 0.02);
  const snowIceMat = flatMat(0xdbeafe, 0.86, 0.04);
  const skiMat = flatMat(skiColor, 0.35, 0.25);

  // Fluffy stacked white icosahedron snowbank wrapping the skier's lower half
  const puffs: Array<{
    pos: [number, number, number];
    scale: [number, number, number];
    radius: number;
    mat: THREE.MeshStandardMaterial;
  }> = [
    { pos: [0, 0.34, 0], scale: [1.35, 0.86, 1.3], radius: 0.62, mat: snowBrightMat },
    { pos: [-0.46, 0.26, 0.24], scale: [1.12, 0.78, 1.08], radius: 0.48, mat: snowMidMat },
    { pos: [0.48, 0.28, 0.18], scale: [1.15, 0.82, 1.05], radius: 0.5, mat: snowBrightMat },
    { pos: [0.06, 0.24, -0.46], scale: [1.22, 0.76, 1.02], radius: 0.48, mat: snowIceMat },
    { pos: [-0.32, 0.22, -0.34], scale: [1.0, 0.72, 1.0], radius: 0.44, mat: snowBrightMat },
    { pos: [0.34, 0.2, -0.32], scale: [1.05, 0.7, 0.96], radius: 0.42, mat: snowMidMat },
    { pos: [0.0, 0.56, 0.16], scale: [1.08, 0.62, 1.02], radius: 0.44, mat: snowBrightMat },
  ];

  for (let i = 0; i < puffs.length; i++) {
    const p = puffs[i];
    const mound = new THREE.Mesh(new THREE.IcosahedronGeometry(p.radius, 1), p.mat);
    mound.position.set(p.pos[0], p.pos[1], p.pos[2]);
    mound.scale.set(p.scale[0], p.scale[1], p.scale[2]);
    mound.rotation.set(i * 0.6, i * 1.1, i * 0.4);
    mound.castShadow = false;
    mound.receiveShadow = true;
    drift.add(mound);
  }

  // Crooked ski tips poking dramatically UP out of the snowdrift mound!
  const skiTipL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 1.15), skiMat);
  skiTipL.position.set(-0.44, 0.68, 0.36);
  skiTipL.rotation.set(-0.92, 0.38, 0.28);
  skiTipL.castShadow = false;
  drift.add(skiTipL);

  const skiTipR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 1.18), skiMat);
  skiTipR.position.set(0.46, 0.74, 0.28);
  skiTipR.rotation.set(-1.08, -0.45, -0.24);
  skiTipR.castShadow = false;
  drift.add(skiTipR);

  mergeStaticChildren(drift, { castShadow: false, receiveShadow: true });

  return drift;
}

export class SideJobsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: SideJobsCallbacks;

  private readonly busStopSpots: SpawnSpot[] = [];
  private readonly patientSpots: SpawnSpot[] = [];
  private readonly swimmerSpots: SpawnSpot[] = [];
  private readonly taxiSpots: SpawnSpot[] = [];
  private readonly strandedSkierSpots: SpawnSpot[] = [];
  private readonly vipSkierSpots: SpawnSpot[] = [];
  private readonly roswellAlienSpots: SpawnSpot[] = [];
  private readonly hazmatScientistSpots: SpawnSpot[] = [];
  private readonly conspiracyNutterSpots: SpawnSpot[] = [];
  private readonly agents: PassengerAgent[] = [];
  private readonly grabbables: GrabbableEntity[] = [];
  private readonly snowPopParticles: SnowPopParticle[] = [];
  private readonly snowPopGeo = new THREE.IcosahedronGeometry(0.16, 0);
  private readonly snowPopMat = flatMat(0xf8fafc, 0.88, 0.02);

  private nextBusStopCursor = 0;
  private nextPatientSpotCursor = 0;
  private nextSwimmerSpotCursor = 0;
  private nextTaxiSpotCursor = 0;
  private nextStrandedSkierCursor = 0;
  private nextVipSkierCursor = 0;
  private nextRoswellAlienCursor = 0;
  private nextHazmatScientistCursor = 0;
  private nextConspiracyNutterCursor = 0;
  private passengerCounter = 0;
  private bubbleCounter = 0;
  private elapsed = 0;
  private lastIsEvening = false;

  private schoolRespawnTimer = -1;
  private hospitalRespawnTimer = -1;
  private lifeguardRespawnTimer = -1;
  private taxiRespawnTimer = -1;
  private skiPatrolRespawnTimer = -1;
  private alpineShuttleRespawnTimer = -1;
  private launchPadRespawnTimer = -1;
  private containmentRespawnTimer = -1;
  private smuggleRespawnTimer = -1;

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
      (!this.layout.hasSchool || checkZone(this.layout.schoolZone)) &&
      (!this.layout.hasHospital || checkZone(this.layout.hospitalZone)) &&
      checkZone(this.layout.lifeguardZone) &&
      checkZone(this.layout.skiPatrolZone) &&
      checkZone(this.layout.summitLodgeZone) &&
      checkZone(this.layout.chaletShuttleZone) &&
      checkZone(this.layout.launchPadZone) &&
      checkZone(this.layout.area51?.alienPlanet?.alienDropZone) &&
      checkZone(this.layout.containmentZone) &&
      checkZone(this.layout.area51?.smuggleDropZone) &&
      checkZone(this.layout.area51?.securityDropZone) &&
      checkZone(this.layout.servoZone)
    );
  }

  private getHouseByIndex(houseIndex: number): HousePlot | undefined {
    for (let i = 0; i < this.layout.houses.length; i++) {
      if (this.layout.houses[i].index === houseIndex) {
        return this.layout.houses[i];
      }
    }
    return undefined;
  }

  private buildCandidateSpots(): void {
    const isAlpine = this.layout.neighborhoodId === 'alpine';
    const isArea51 = this.layout.neighborhoodId === 'area51';

    // 1. Kerbside Bus Stop spots (ONLY when layout.hasSchool and NOT alpine/area51!)
    if (!isAlpine && !isArea51 && this.layout.hasSchool) {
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
    }

    // 2. Injured / Ill Patient kerbside verge spots (ONLY when layout.hasHospital and NOT alpine/area51!)
    if (!isAlpine && !isArea51 && this.layout.hasHospital) {
      const rawPatientSpots: Array<{ x: number; z: number; nx: number; nz: number }> = [
        { x: -28, z: -6.75, nx: 0, nz: 1 },
        { x: -6.75, z: 26, nx: 1, nz: 0 },
        { x: -6.75, z: -24, nx: 1, nz: 0 },
        { x: -46, z: 6.75, nx: 0, nz: -1 },
        { x: 26, z: 6.75, nx: 0, nz: -1 },
        { x: 6.75, z: -38, nx: -1, nz: 0 },
        { x: -69.25, z: -28, nx: -1, nz: 0 },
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

    // 3. Bayside Heights Exclusive Side Jobs: Swimmers + Taxi Passengers!
    if (this.layout.neighborhoodId === 'bayside') {
      const waterY = this.layout.ocean?.waterSurfaceY ?? 0.1;

      // 3A. Struggling Swimmers in shallow Bayside ocean (x ≈ 118..123, z ≈ -32, +8, +46 first!)
      const rawSwimmerCoords: ReadonlyArray<[number, number]> = [
        [120.0, -32],
        [119.5, 8],
        [122.0, 46],
        [119.0, -12],
        [121.5, 28],
        [120.5, -50],
      ];
      for (const [sx, sz] of rawSwimmerCoords) {
        const roadNormal = new THREE.Vector3(-1, 0, 0); // face back toward the sandy beach
        this.swimmerSpots.push({
          pos: new THREE.Vector3(sx, waterY, sz),
          roadNormal,
          yaw: Math.atan2(roadNormal.x, roadNormal.z),
          houseIndex: -1,
        });
      }

      // 3B. Kerbside Taxi Fare spots spread around Bayside Heights
      const rawTaxiSpots: Array<{ x: number; z: number; nx: number; nz: number }> = [
        // East Ave coastal boardwalk verge (super visible near spawn!)
        { x: 82.6, z: -18, nx: -1, nz: 0 },
        // Mid St south verge near central crossing
        { x: 24, z: 6.75, nx: 0, nz: -1 },
        // West Ave verge near coastal shops/blocks
        { x: -69.25, z: -14, nx: -1, nz: 0 },
        // Central Ave verge south
        { x: -6.75, z: 30, nx: 1, nz: 0 },
        // East Ave boardwalk verge north
        { x: 82.6, z: -48, nx: -1, nz: 0 },
        // Mid St west verge
        { x: -26, z: -6.75, nx: 0, nz: 1 },
        // East Ave boardwalk verge south
        { x: 82.6, z: 26, nx: -1, nz: 0 },
        // Central Ave verge north
        { x: 6.75, z: -26, nx: -1, nz: 0 },
        // South St verge
        { x: -22, z: 69.25, nx: 0, nz: 1 },
        // West Ave south verge
        { x: -69.25, z: 22, nx: -1, nz: 0 },
      ];

      for (const spec of rawTaxiSpots) {
        if (!this.isClearOfZones(spec.x, spec.z)) continue;
        const roadNormal = new THREE.Vector3(spec.nx, 0, spec.nz).normalize();
        this.taxiSpots.push({
          pos: new THREE.Vector3(spec.x, 0, spec.z),
          roadNormal,
          yaw: Math.atan2(roadNormal.x, roadNormal.z),
          houseIndex: -1,
        });
      }

      // Fallback from house kerbs if needed
      if (this.taxiSpots.length < 4) {
        for (let i = 0; i < this.layout.houses.length; i += 3) {
          const h = this.layout.houses[i];
          const pos = h.kerbPos.clone().addScaledVector(h.streetTangent, -4.0);
          if (!this.isClearOfZones(pos.x, pos.z)) continue;
          const roadNormal = h.lotNormal.clone().negate().normalize();
          this.taxiSpots.push({
            pos,
            roadNormal,
            yaw: Math.atan2(roadNormal.x, roadNormal.z),
            houseIndex: h.index,
          });
        }
      }
    }

    // 4. Alpine Ski Resort Exclusive Side Jobs: Ski Patrol Stranded Skiers + VIP Après-Ski Shuttle!
    if (isAlpine) {
      // 4A. Stranded Skiers partially buried in snowdrifts across the longer, steeper ski slope!
      const rawStrandedCoords: ReadonlyArray<[number, number]> = [
        [118, -22],
        [146, 18],
        [174, -16],
        [198, 14],
        [158, -34],
        [130, 26],
      ];
      for (const [sx, sz] of rawStrandedCoords) {
        const groundY = this.layout.getTerrainHeightAt?.(sx, sz) ?? 0;
        const roadNormal = new THREE.Vector3(-1, 0, 0); // face downhill toward village/truck
        this.strandedSkierSpots.push({
          pos: new THREE.Vector3(sx, groundY, sz),
          roadNormal,
          yaw: Math.atan2(roadNormal.x, roadNormal.z),
          houseIndex: -1,
        });
      }

      // 4B. VIP Après-Ski Shuttle Passengers near village chalets & the Ski Lift Base!
      const rawVipSpecs: Array<{ x: number; z: number; nx: number; nz: number }> = [
        // Right by the Ski Lift Base plaza (super visible!)
        { x: 84.5, z: -18, nx: -1, nz: 0 },
        // Village east chalet verge near lift approach
        { x: 84.5, z: 16, nx: -1, nz: 0 },
        // Central alpine village chalet kerb
        { x: 22, z: -6.75, nx: 0, nz: 1 },
        // West-central chalet kerb
        { x: -24, z: 6.75, nx: 0, nz: -1 },
        // North village chalet kerb
        { x: 6.75, z: -28, nx: -1, nz: 0 },
        // West chalet avenue kerb
        { x: -69.25, z: -18, nx: -1, nz: 0 },
        // South village chalet kerb
        { x: 6.75, z: 28, nx: -1, nz: 0 },
        // North ski village verge
        { x: 84.5, z: -44, nx: -1, nz: 0 },
      ];
      for (const spec of rawVipSpecs) {
        if (!this.isClearOfZones(spec.x, spec.z)) continue;
        const groundY = this.layout.getTerrainHeightAt?.(spec.x, spec.z) ?? 0;
        const roadNormal = new THREE.Vector3(spec.nx, 0, spec.nz).normalize();
        this.vipSkierSpots.push({
          pos: new THREE.Vector3(spec.x, groundY, spec.z),
          roadNormal,
          yaw: Math.atan2(roadNormal.x, roadNormal.z),
          houseIndex: -1,
        });
      }

      // Fallback from house kerbs if needed
      if (this.vipSkierSpots.length < 3) {
        for (let i = 0; i < this.layout.houses.length; i += 2) {
          const h = this.layout.houses[i];
          const pos = h.kerbPos.clone().addScaledVector(h.streetTangent, -3.8);
          pos.y = this.layout.getTerrainHeightAt?.(pos.x, pos.z) ?? 0;
          const roadNormal = h.lotNormal.clone().negate().normalize();
          this.vipSkierSpots.push({
            pos,
            roadNormal,
            yaw: Math.atan2(roadNormal.x, roadNormal.z),
            houseIndex: h.index,
          });
        }
      }
    }

    // 5. Area 51 (Sector 51) Exclusive Side Jobs:
    //    - Tightened Classified North Base tarmac concourses (z = -28..-138, x = -92..+92): Roswell Grey Aliens + Hazmat Scientists
    //    - Outer Frontage Road South of Security Fence (z = +18..+22, x = -65..+65, clear of x = -16..+16): Conspiracy Nutters!
    if (isArea51) {
      const hangars = this.layout.area51?.hangars ?? [];
      const isInsideAnyHangar = (x: number, z: number, margin = 3.2): boolean => {
        for (let i = 0; i < hangars.length; i++) {
          const h = hangars[i];
          const halfX = (h.roadAxis === 'x' ? h.length : h.width) * 0.5 + margin;
          const halfZ = (h.roadAxis === 'x' ? h.width : h.length) * 0.5 + margin;
          if (Math.abs(x - h.centerX) <= halfX && Math.abs(z - h.centerZ) <= halfZ) {
            return true;
          }
        }
        return false;
      };

      const isClearOfArea51Pads = (x: number, z: number): boolean => {
        const a51 = this.layout.area51;
        if (!a51) return true;
        const pads: Array<{ pos: THREE.Vector3 | undefined; r: number }> = [
          { pos: a51.antiGravPadPos, r: 8.5 },
          { pos: a51.blackHoleGenPos, r: 8.5 },
          { pos: a51.energyBeamPos, r: 7.5 },
          { pos: a51.hangar51CheckpointPos, r: 7.5 },
          { pos: a51.checkpointPos, r: 9.0 },
        ];
        for (let i = 0; i < pads.length; i++) {
          const p = pads[i].pos;
          if (!p) continue;
          const dx = x - p.x;
          const dz = z - p.z;
          if (dx * dx + dz * dz < pads[i].r * pads[i].r) return false;
        }
        return true;
      };

      const addUniqueSpot = (
        target: SpawnSpot[],
        pos: THREE.Vector3,
        roadNormal: THREE.Vector3,
        houseIndex = -1,
        minSep = 10,
        requireNorthBase = false
      ): void => {
        if (pos.z < -300) return; // NEVER spawn on Planet Xenon-9!
        if (requireNorthBase) {
          if (pos.z > -28 || pos.z < -138 || Math.abs(pos.x) > 92) return;
          if (isInsideAnyHangar(pos.x, pos.z, 3.2)) return;
          if (!isClearOfArea51Pads(pos.x, pos.z)) return;
        }
        if (!this.isClearOfZones(pos.x, pos.z)) return;
        for (let k = 0; k < target.length; k++) {
          const dx = target[k].pos.x - pos.x;
          const dz = target[k].pos.z - pos.z;
          if (dx * dx + dz * dz < minSep * minSep) return;
        }
        const norm =
          roadNormal.lengthSq() > 0.001
            ? roadNormal.clone().normalize()
            : new THREE.Vector3(0, 0, 1);
        target.push({
          pos: new THREE.Vector3(
            pos.x,
            this.layout.getTerrainHeightAt?.(pos.x, pos.z) ?? 0,
            pos.z
          ),
          roadNormal: norm,
          yaw: Math.atan2(norm.x, norm.z),
          houseIndex,
        });
      };

      // 5A. Roswell Grey Aliens inside the tightened Classified North Base tarmac concourses (z = -28..-138, x = -92..+92)
      for (let i = 0; i < hangars.length; i++) {
        const h = hangars[i];
        if (h.centerZ > -20 || h.centerZ < -150) continue;
        if (h.roadAxis === 'x') {
          addUniqueSpot(
            this.roswellAlienSpots,
            new THREE.Vector3(h.centerX - h.length * 0.5 - 4.2, 0, h.centerZ + 6.9),
            new THREE.Vector3(0, 0, -1),
            -1,
            10,
            true
          );
          addUniqueSpot(
            this.roswellAlienSpots,
            new THREE.Vector3(h.centerX + h.length * 0.5 + 4.2, 0, h.centerZ - 6.9),
            new THREE.Vector3(0, 0, 1),
            -1,
            10,
            true
          );
        } else {
          addUniqueSpot(
            this.roswellAlienSpots,
            new THREE.Vector3(h.centerX + 6.9, 0, h.centerZ - h.length * 0.5 - 4.2),
            new THREE.Vector3(-1, 0, 0),
            -1,
            10,
            true
          );
          addUniqueSpot(
            this.roswellAlienSpots,
            new THREE.Vector3(h.centerX - 6.9, 0, h.centerZ + h.length * 0.5 + 4.2),
            new THREE.Vector3(1, 0, 0),
            -1,
            10,
            true
          );
        }
      }

      const northBaseAlienConcourses: Array<{ x: number; z: number; nx: number; nz: number }> = [
        { x: -12, z: -32, nx: 1, nz: 0 },
        { x: 12, z: -36, nx: -1, nz: 0 },
        { x: -34, z: -48, nx: 0, nz: 1 },
        { x: 34, z: -50, nx: 0, nz: -1 },
        { x: -78, z: -44, nx: 1, nz: 0 },
        { x: 78, z: -48, nx: -1, nz: 0 },
        { x: -16, z: -76, nx: 1, nz: 0 },
        { x: 16, z: -82, nx: -1, nz: 0 },
        { x: -42, z: -96, nx: 0, nz: 1 },
        { x: 42, z: -98, nx: 0, nz: -1 },
        { x: -84, z: -106, nx: 1, nz: 0 },
        { x: 84, z: -108, nx: -1, nz: 0 },
        { x: -20, z: -124, nx: 1, nz: 0 },
        { x: 20, z: -128, nx: -1, nz: 0 },
        { x: -58, z: -134, nx: 0, nz: 1 },
        { x: 58, z: -134, nx: 0, nz: 1 },
      ];
      for (const spec of northBaseAlienConcourses) {
        addUniqueSpot(
          this.roswellAlienSpots,
          new THREE.Vector3(spec.x, 0, spec.z),
          new THREE.Vector3(spec.nx, 0, spec.nz),
          -1,
          10,
          true
        );
      }

      // 5B. Hazmat Scientists inside the tightened Classified North Base tarmac concourses (z = -28..-138, x = -92..+92)
      for (let i = 0; i < hangars.length; i++) {
        const h = hangars[i];
        if (h.centerZ > -20 || h.centerZ < -150) continue;
        if (h.roadAxis === 'x') {
          addUniqueSpot(
            this.hazmatScientistSpots,
            new THREE.Vector3(h.centerX + h.length * 0.5 + 4.4, 0, h.centerZ + 6.9),
            new THREE.Vector3(0, 0, -1),
            -1,
            10,
            true
          );
          addUniqueSpot(
            this.hazmatScientistSpots,
            new THREE.Vector3(h.centerX - h.length * 0.5 - 4.4, 0, h.centerZ - 6.9),
            new THREE.Vector3(0, 0, 1),
            -1,
            10,
            true
          );
        } else {
          addUniqueSpot(
            this.hazmatScientistSpots,
            new THREE.Vector3(h.centerX - 6.9, 0, h.centerZ - h.length * 0.5 - 4.4),
            new THREE.Vector3(1, 0, 0),
            -1,
            10,
            true
          );
          addUniqueSpot(
            this.hazmatScientistSpots,
            new THREE.Vector3(h.centerX + 6.9, 0, h.centerZ + h.length * 0.5 + 4.4),
            new THREE.Vector3(-1, 0, 0),
            -1,
            10,
            true
          );
        }
      }

      const northBaseHazmatConcourses: Array<{ x: number; z: number; nx: number; nz: number }> = [
        { x: 12, z: -30, nx: -1, nz: 0 },
        { x: -12, z: -42, nx: 1, nz: 0 },
        { x: 32, z: -44, nx: 0, nz: 1 },
        { x: -36, z: -56, nx: 0, nz: 1 },
        { x: 82, z: -42, nx: -1, nz: 0 },
        { x: -82, z: -54, nx: 1, nz: 0 },
        { x: 18, z: -72, nx: -1, nz: 0 },
        { x: -18, z: -86, nx: 1, nz: 0 },
        { x: 44, z: -90, nx: 0, nz: 1 },
        { x: -44, z: -104, nx: 0, nz: 1 },
        { x: 86, z: -98, nx: -1, nz: 0 },
        { x: -86, z: -116, nx: 1, nz: 0 },
        { x: 24, z: -120, nx: -1, nz: 0 },
        { x: -24, z: -132, nx: 1, nz: 0 },
        { x: 52, z: -132, nx: 0, nz: 1 },
        { x: -52, z: -132, nx: 0, nz: 1 },
      ];
      for (const spec of northBaseHazmatConcourses) {
        addUniqueSpot(
          this.hazmatScientistSpots,
          new THREE.Vector3(spec.x, 0, spec.z),
          new THREE.Vector3(spec.nx, 0, spec.nz),
          -1,
          10,
          true
        );
      }

      // 5C. Conspiracy Nutters cleanly along the Outer Frontage Road (z = +18..+22, x = -65..+65, clear of x = -16..+16 checkpoint driveway!), peering North at the fence!
      const conspiracySpecs: Array<{ x: number; z: number; nx: number; nz: number }> = [
        { x: -20, z: 18.5, nx: 0.1, nz: -1 },
        { x: 20, z: 18.8, nx: -0.1, nz: -1 },
        { x: -34, z: 19.8, nx: 0, nz: -1 },
        { x: 34, z: 20.0, nx: 0, nz: -1 },
        { x: -48, z: 19.2, nx: 0, nz: -1 },
        { x: 48, z: 19.6, nx: 0, nz: -1 },
        { x: -62, z: 21.4, nx: 0, nz: -1 },
        { x: 62, z: 21.6, nx: 0, nz: -1 },
      ];
      for (const spec of conspiracySpecs) {
        addUniqueSpot(
          this.conspiracyNutterSpots,
          new THREE.Vector3(spec.x, 0, spec.z),
          new THREE.Vector3(spec.nx, 0, spec.nz),
          -1,
          8,
          false
        );
      }
    }
  }

  private spawnInitialPassengers(): void {
    if (this.layout.neighborhoodId === 'area51') {
      if (this.roswellAlienSpots.length > 0) {
        this.ensureWaitingCount('roswell_alien', TARGET_WAITING_ROSWELL_ALIENS);
      }
      if (this.hazmatScientistSpots.length > 0) {
        this.ensureWaitingCount('hazmat_scientist', TARGET_WAITING_HAZMAT_SCIENTISTS);
      }
      if (this.conspiracyNutterSpots.length > 0) {
        this.ensureWaitingCount('conspiracy_nutter', TARGET_WAITING_CONSPIRACY_NUTTERS);
      }
      return;
    }

    if (this.layout.neighborhoodId === 'alpine') {
      if (this.strandedSkierSpots.length > 0) {
        this.ensureWaitingCount('stranded_skier', TARGET_WAITING_STRANDED_SKIERS);
      }
      if (this.vipSkierSpots.length > 0) {
        this.ensureWaitingCount('vip_skier', TARGET_WAITING_VIP_SKIERS);
      }
      return;
    }

    if (this.layout.hasSchool && this.busStopSpots.length > 0) {
      this.ensureWaitingCount('school_child', TARGET_WAITING_KIDS);
    }
    if (this.layout.hasHospital && this.patientSpots.length > 0) {
      this.ensureWaitingCount('patient', TARGET_WAITING_PATIENTS);
    }
    if (this.layout.neighborhoodId === 'bayside') {
      if (this.swimmerSpots.length > 0) {
        this.ensureWaitingCount('swimmer', TARGET_WAITING_SWIMMERS);
      }
      if (this.taxiSpots.length > 0) {
        this.ensureWaitingCount('taxi_passenger', TARGET_WAITING_TAXIS);
      }
    }
  }

  private pickUnusedSpot(kind: PassengerKind): SpawnSpot {
    const list =
      kind === 'school_child'
        ? this.busStopSpots
        : kind === 'patient'
          ? this.patientSpots
          : kind === 'swimmer'
            ? this.swimmerSpots
            : kind === 'taxi_passenger'
              ? this.taxiSpots
              : kind === 'stranded_skier'
                ? this.strandedSkierSpots
                : kind === 'vip_skier'
                  ? this.vipSkierSpots
                  : kind === 'roswell_alien'
                    ? this.roswellAlienSpots
                    : kind === 'conspiracy_nutter'
                      ? this.conspiracyNutterSpots
                      : this.hazmatScientistSpots;

    const occupiedSpots = new Set<SpawnSpot>();
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.state === 'waiting' || a.state === 'tumbled') {
        occupiedSpots.add(a.spot);
      }
    }

    const startCursor =
      kind === 'school_child'
        ? this.nextBusStopCursor
        : kind === 'patient'
          ? this.nextPatientSpotCursor
          : kind === 'swimmer'
            ? this.nextSwimmerSpotCursor
            : kind === 'taxi_passenger'
              ? this.nextTaxiSpotCursor
              : kind === 'stranded_skier'
                ? this.nextStrandedSkierCursor
                : kind === 'vip_skier'
                  ? this.nextVipSkierCursor
                  : kind === 'roswell_alien'
                    ? this.nextRoswellAlienCursor
                    : kind === 'conspiracy_nutter'
                      ? this.nextConspiracyNutterCursor
                      : this.nextHazmatScientistCursor;

    const setCursor = (next: number): void => {
      if (kind === 'school_child') this.nextBusStopCursor = next;
      else if (kind === 'patient') this.nextPatientSpotCursor = next;
      else if (kind === 'swimmer') this.nextSwimmerSpotCursor = next;
      else if (kind === 'taxi_passenger') this.nextTaxiSpotCursor = next;
      else if (kind === 'stranded_skier') this.nextStrandedSkierCursor = next;
      else if (kind === 'vip_skier') this.nextVipSkierCursor = next;
      else if (kind === 'roswell_alien') this.nextRoswellAlienCursor = next;
      else if (kind === 'conspiracy_nutter') this.nextConspiracyNutterCursor = next;
      else this.nextHazmatScientistCursor = next;
    };

    for (let offset = 0; offset < list.length; offset++) {
      const idx = (startCursor + offset) % list.length;
      if (!occupiedSpots.has(list[idx])) {
        setCursor((idx + 1) % list.length);
        return list[idx];
      }
    }

    const fallback = list[startCursor % list.length];
    setCursor((startCursor + 1) % list.length);
    return fallback;
  }

  private pickVipDestination(): { id: AlpineShuttleDestId; label: string } {
    let waitingSummit = 0;
    let waitingChalet = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.kind === 'vip_skier' && (a.state === 'waiting' || a.state === 'tumbled')) {
        if (a.vipDestId === 'summit') waitingSummit++;
        else if (a.vipDestId === 'chalet') waitingChalet++;
      }
    }
    // Always guarantee at least 2 VIPs requesting Summit Lodge and 1 requesting Hot Choc Chalet!
    if (waitingSummit < 2) {
      return { id: 'summit', label: 'Summit Lodge' };
    }
    if (waitingChalet < 1) {
      return { id: 'chalet', label: 'Hot Choc Chalet' };
    }
    return Math.random() < 0.67
      ? { id: 'summit', label: 'Summit Lodge' }
      : { id: 'chalet', label: 'Hot Choc Chalet' };
  }

  private pickFarTaxiDestination(fromPos: THREE.Vector3): TaxiZoneInfo {
    const zones =
      this.layout.taxiZones && this.layout.taxiZones.length > 0
        ? this.layout.taxiZones
        : FALLBACK_TAXI_ZONES;

    const ranked = zones
      .map((z) => ({
        zone: z,
        distSq:
          (z.center.x - fromPos.x) * (z.center.x - fromPos.x) +
          (z.center.z - fromPos.z) * (z.center.z - fromPos.z),
      }))
      .sort((a, b) => b.distSq - a.distSq);

    // Prefer destinations at least 55m away; otherwise pick from the top 2 farthest
    const far = ranked.filter((r) => r.distSq >= 55 * 55);
    const pool = far.length > 0 ? far : ranked.slice(0, Math.min(2, ranked.length));
    return pool[Math.floor(Math.random() * pool.length)].zone;
  }

  private ensureWaitingCount(kind: PassengerKind, targetCount: number): void {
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
      if (a.kind === 'school_child' && (a.state === 'waiting' || a.state === 'tumbled')) {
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

  private spawnPassenger(kind: PassengerKind): PassengerAgent {
    const idx = this.passengerCounter++;
    const spot = this.pickUnusedSpot(kind);

    const isChild = kind === 'school_child';
    const isSwimmer = kind === 'swimmer';
    const isTaxi = kind === 'taxi_passenger';
    const isStrandedSkier = kind === 'stranded_skier';
    const isVipSkier = kind === 'vip_skier';
    const isRoswellAlien = kind === 'roswell_alien';
    const isHazmatScientist = kind === 'hazmat_scientist';
    const isConspiracyNutter = kind === 'conspiracy_nutter';

    const halfH = isChild ? 0.62 : isSwimmer || isRoswellAlien ? 0.8 : 0.85;
    const terrainY = this.layout.getTerrainHeightAt?.(spot.pos.x, spot.pos.z) ?? spot.pos.y;
    const spawnY = isSwimmer
      ? (this.layout.ocean?.waterSurfaceY ?? 0.1)
      : isStrandedSkier
        ? terrainY + halfH - 0.18
        : terrainY + halfH + 0.02;

    let label: string;
    let rig: PassengerRig;
    let variant: PatientVariant | undefined;
    let taxiDestId: TaxiDestinationId | undefined;
    let taxiDestLabel: string | undefined;
    let vipDestId: AlpineShuttleDestId | undefined;
    let vipDestLabel: string | undefined;
    let buriedDriftMesh: THREE.Group | null = null;

    if (isChild) {
      const style = KID_STYLES[idx % KID_STYLES.length];
      label = style.name;
      rig = createSchoolChildRig(style);
    } else if (kind === 'patient') {
      const style = PATIENT_STYLES[idx % PATIENT_STYLES.length];
      label = style.name;
      variant = style.variant;
      rig = createPatientRig(style);
    } else if (isSwimmer) {
      const style = SWIMMER_STYLES[idx % SWIMMER_STYLES.length];
      label = style.name;
      rig = createSwimmerRig(style);
    } else if (isTaxi) {
      const style = TAXI_STYLES[idx % TAXI_STYLES.length];
      const dest = this.pickFarTaxiDestination(spot.pos);
      taxiDestId = dest.id;
      taxiDestLabel = dest.label;
      label = `Taxi Fare (→ ${dest.label})`;
      rig = createTaxiPassengerRig(style);
      rig.root.userData.taxiDestination = dest.id;
      rig.root.userData.taxiDestinationLabel = dest.label;
    } else if (isStrandedSkier) {
      const style = STRANDED_SKIER_STYLES[idx % STRANDED_SKIER_STYLES.length];
      label = 'Buried Skier';
      rig = createStrandedSkierRig(style);
      buriedDriftMesh = createBuriedSnowdriftMesh(style.skiColor);
      buriedDriftMesh.position.set(spot.pos.x, terrainY - 0.04, spot.pos.z);
      buriedDriftMesh.rotation.y = spot.yaw;
      this.scene.add(buriedDriftMesh);
    } else if (isVipSkier) {
      const style = VIP_SKIER_STYLES[idx % VIP_SKIER_STYLES.length];
      const dest = this.pickVipDestination();
      vipDestId = dest.id;
      vipDestLabel = dest.label;
      label = `VIP Skier (→ ${dest.label})`;
      rig = createVipSkierRig(style);
      rig.root.userData.vipDestination = dest.id;
      rig.root.userData.vipDestinationLabel = dest.label;
    } else if (isRoswellAlien) {
      const style = ROSWELL_ALIEN_STYLES[idx % ROSWELL_ALIEN_STYLES.length];
      label = 'Roswell Alien (→ Xenon-9)';
      rig = createRoswellAlienRig(style);
    } else if (isConspiracyNutter) {
      const style = CONSPIRACY_NUTTER_STYLES[idx % CONSPIRACY_NUTTER_STYLES.length];
      label = 'Conspiracy Nutter';
      rig = createConspiracyNutterRig(style);
    } else {
      const style = HAZMAT_SCIENTIST_STYLES[idx % HAZMAT_SCIENTIST_STYLES.length];
      label = 'Hazmat Scientist';
      rig = createHazmatScientistRig(style);
    }

    rig.root.position.set(spot.pos.x, spawnY, spot.pos.z);
    rig.root.rotation.y = spot.yaw;
    this.scene.add(rig.root);

    const mass = isChild
      ? 36
      : isRoswellAlien
        ? 48
        : isSwimmer || isConspiracyNutter
          ? 58
          : isTaxi || isVipSkier || isHazmatScientist
            ? 62
            : 60;
    const body = new CANNON.Body({
      mass: isStrandedSkier ? 0 : mass,
      type: isStrandedSkier ? CANNON.Body.KINEMATIC : CANNON.Body.DYNAMIC,
      material: this.propMaterial,
      shape: new CANNON.Box(
        isChild ? new CANNON.Vec3(0.24, halfH, 0.22) : new CANNON.Vec3(0.3, halfH, 0.24)
      ),
      position: new CANNON.Vec3(spot.pos.x, spawnY, spot.pos.z),
      linearDamping: isSwimmer ? 0.45 : 0.32,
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
      mass,
      hopperFillValue: isChild
        ? 10
        : isSwimmer ||
            isTaxi ||
            isVipSkier ||
            isRoswellAlien ||
            isHazmatScientist ||
            isConspiracyNutter
          ? 12
          : 14,
      cashValue: isChild
        ? 45
        : isSwimmer
          ? 80
          : isStrandedSkier
            ? 85
            : isVipSkier
              ? 90
              : isTaxi
                ? 75
                : isConspiracyNutter
                  ? 220
                  : isRoswellAlien
                    ? 260
                    : isHazmatScientist
                      ? 195
                      : 65,
      menaceValue: isConspiracyNutter
        ? 10
        : isChild || isRoswellAlien
          ? 6
          : isSwimmer || isStrandedSkier || isHazmatScientist
            ? 0
            : 4,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: spot.houseIndex,
      grabOffsetY: isChild ? 0.08 : isSwimmer ? 0.22 : isStrandedSkier ? 0.24 : 0.1,
    };

    const agent: PassengerAgent = {
      id,
      kind,
      variant,
      taxiDestId,
      taxiDestLabel,
      vipDestId,
      vipDestLabel,
      entity,
      rig,
      spot,
      state: 'waiting',
      yaw: spot.yaw,
      animTime: idx * 1.1,
      speechCooldown: 1.5 + Math.random() * 2.5,
      tumbleTimer: 0,
      walkHomeTimer: 0,
      activeBubble: null,
      isDead: false,
      isBuriedInDrift: isStrandedSkier,
      buriedDriftMesh,
      isDistanceCulled: false,
      hp: 65,
      fireTimer: 0,
      fireFlameGroup: undefined,
      fireTickAccum: 0,
      fireZigzagTimer: 0,
      fireRunYaw: spot.yaw,
    };

    // Ragdoll tumble if bumped by the truck, then recover upright so they stay scoopable!
    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (
        this.isEntityDead(agent) ||
        agent.state === 'dead' ||
        agent.state === 'grabbed' ||
        agent.state === 'hoppered' ||
        agent.state === 'went_home'
      ) {
        return;
      }
      const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
      if (!hitByTruck) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 3.0) {
        if (agent.isBuriedInDrift) {
          this.speak(
            agent,
            "I'M BURIED IN SNOW! PULL ME OUT WITH THE ARM!",
            'panic',
            true,
            2.8,
            true
          );
          return;
        }
        agent.state = 'tumbled';
        agent.tumbleTimer = 0;
        body.angularFactor.set(1, 1, 1);
        const bumpQuote = isChild
          ? 'WHOA! WATCH OUT BUS!'
          : isSwimmer
            ? 'BLUB! WATCH THE BUMPER!'
            : isTaxi
              ? 'HEY! SLOW DOWN CABBIE!'
              : isStrandedSkier
                ? 'OW!! MY OTHER ANKLE!!'
                : isVipSkier
                  ? 'HEY! MY HOT CHOCOLATE!!'
                  : isRoswellAlien
                    ? 'ACK! WATCH MY BIG CRANIUM!'
                    : isConspiracyNutter
                      ? 'HEY! ARE YOU WITH THE MEN IN BLACK?!'
                      : isHazmatScientist
                        ? 'WHOA! WATCH THE RADIOACTIVE CASE!'
                        : 'OW!! MY OTHER LEG!!';
        this.speak(agent, bumpQuote, 'panic', true, 2.6, true);
      }
    });

    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      agent.state = 'grabbed';
      rig.beaconGroup.visible = false;
      if (rig.splashRing) rig.splashRing.visible = false;
      if (agent.isBuriedInDrift) {
        agent.isBuriedInDrift = false;
        if (agent.buriedDriftMesh) {
          const burstPos = agent.buriedDriftMesh.position.clone();
          burstPos.y += 0.45;
          agent.buriedDriftMesh.visible = false;
          this.spawnSnowPopBurst(burstPos);
        }
        // Restore full dynamic gravity & mass the instant the arm yanks them out of the snowdrift!
        body.type = CANNON.Body.DYNAMIC;
        body.mass = mass;
        body.updateMassProperties();
      }
      body.collisionFilterMask = PASSENGER_COLLISION_MASK;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      if (this.isEntityDead(agent)) {
        this.markPassengerDead(agent);
        this.poseLimbsLifeless(rig);
      } else {
        const grabQuote = isChild
          ? pickRandom(KID_GRAB_QUOTES)
          : isSwimmer
            ? pickRandom(SWIMMER_GRAB_QUOTES)
            : isTaxi
              ? pickRandom(TAXI_GRAB_QUOTES)
              : isStrandedSkier
                ? pickRandom(STRANDED_SKIER_GRAB_QUOTES)
                : isVipSkier
                  ? pickRandom(VIP_SKIER_GRAB_QUOTES)
                  : isRoswellAlien
                    ? pickRandom(ALIEN_GRAB_QUOTES)
                    : isConspiracyNutter
                      ? pickRandom(CONSPIRACY_GRAB_QUOTES)
                      : isHazmatScientist
                        ? pickRandom(HAZMAT_GRAB_QUOTES)
                        : pickRandom(PATIENT_GRAB_QUOTES);
        this.speak(
          agent,
          grabQuote,
          isChild || isTaxi || isVipSkier || isRoswellAlien || isConspiracyNutter
            ? 'cheer'
            : 'panic',
          !isTaxi && !isVipSkier && !isRoswellAlien && !isConspiracyNutter,
          2.5,
          true
        );
      }
      this.callbacks.onPassengerPickedUp?.(entity);
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      const ejectedFromHopper = Boolean(entity.mesh.userData.ejectedFromHopper);
      if (agent.state === 'went_home') return;
      if (agent.state === 'hoppered' && !ejectedFromHopper && entity.isInHopper) return;
      entity.mesh.userData.ejectedFromHopper = false;
      entity.isInHopper = false;

      if (this.isEntityDead(agent)) {
        this.markPassengerDead(agent);
        agent.state = 'dead';
        agent.tumbleTimer = 0;
        body.type = CANNON.Body.DYNAMIC;
        body.mass = mass;
        body.updateMassProperties();
        body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
        body.collisionFilterMask = PASSENGER_COLLISION_MASK;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        this.poseLimbsLifeless(rig);
        return;
      }

      agent.state = 'tumbled';
      agent.tumbleTimer = 0;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      if (wasYeeted) {
        const yeetQuote = isChild
          ? 'WEEEEEEE!!'
          : isSwimmer
            ? 'NOT BACK INTO THE OCEAN!!'
            : isTaxi
              ? 'ONE STAR REVIEW!!'
              : isStrandedSkier
                ? 'NOT DOWN THE BLACK DIAMOND!!'
                : isVipSkier
                  ? 'MY FUR PARKA!! ONE STAR!!'
                  : isRoswellAlien
                    ? 'NOT BACK INTO ORBIT!!'
                    : isConspiracyNutter
                      ? 'MY BINOCULARS!! COVER-UP!!'
                      : isHazmatScientist
                        ? 'CONTAINMENT FAILURE!! MY SPECIMEN!!'
                        : 'NOT THIS WAY TO THE HOSPITAL!!';
        this.speak(agent, yeetQuote, 'panic', true, 2.6, true);
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      agent.state = 'hoppered';
      rig.beaconGroup.visible = false;
      if (rig.splashRing) rig.splashRing.visible = false;
      this.syncBusStopPoleVisibility();
      if (this.isEntityDead(agent)) {
        this.markPassengerDead(agent);
        this.poseLimbsLifeless(rig);
        return;
      }
      const hopperQuote = isChild
        ? pickRandom(KID_HOPPER_QUOTES)
        : isSwimmer
          ? pickRandom(SWIMMER_HOPPER_QUOTES)
          : isTaxi
            ? `TO ${(taxiDestLabel ?? 'TOWN').toUpperCase()}!`
            : isStrandedSkier
              ? pickRandom(STRANDED_SKIER_HOPPER_QUOTES)
              : isVipSkier
                ? vipDestId === 'summit'
                  ? 'UP THE SKI LIFT TO SUMMIT LODGE! 🏔️'
                  : 'TO THE HOT CHOC CHALET, DRIVER! ☕'
                : isRoswellAlien
                  ? pickRandom(ALIEN_HOPPER_QUOTES)
                  : isConspiracyNutter
                    ? pickRandom(CONSPIRACY_HOPPER_QUOTES)
                    : isHazmatScientist
                      ? pickRandom(HAZMAT_HOPPER_QUOTES)
                      : pickRandom(PATIENT_HOPPER_QUOTES);
      this.speak(
        agent,
        hopperQuote,
        isChild || isTaxi || isVipSkier || isRoswellAlien || isConspiracyNutter
          ? 'cheer'
          : 'panic',
        !isChild && !isTaxi && !isVipSkier && !isRoswellAlien && !isConspiracyNutter,
        3.2,
        true
      );
    };

    this.agents.push(agent);
    this.grabbables.push(entity);
    return agent;
  }

  private isEntityDead(agent: PassengerAgent): boolean {
    const ud = agent.entity.mesh.userData;
    return Boolean(
      agent.isDead || ud.isDead || ud.ejectedDead || ud.hopperHealth === 'incapacitated'
    );
  }

  private markPassengerDead(agent: PassengerAgent): void {
    agent.isDead = true;
    agent.activeBubble = null;
    agent.rig.beaconGroup.visible = false;
    if (agent.rig.splashRing) agent.rig.splashRing.visible = false;
    if (agent.rig.haloGroup) agent.rig.haloGroup.visible = false;
    if (agent.isBuriedInDrift) {
      agent.isBuriedInDrift = false;
      if (agent.buriedDriftMesh) {
        agent.buriedDriftMesh.visible = false;
      }
    }
    this.syncBusStopPoleVisibility();
  }

  public ignitePassengersNear(pos: THREE.Vector3, radius: number): number {
    const radiusSq = radius * radius;
    let ignited = 0;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        this.isEntityDead(agent) ||
        agent.state === 'dead' ||
        agent.state === 'hoppered' ||
        agent.state === 'grabbed' ||
        agent.state === 'went_home' ||
        agent.entity.isInHopper ||
        agent.entity.isGrabbed ||
        agent.kind === 'swimmer' ||
        agent.isBuriedInDrift ||
        agent.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      const { body } = agent.entity;
      if (Math.abs(body.position.y - pos.y) > 5.0) continue;

      const dx = body.position.x - pos.x;
      const dz = body.position.z - pos.z;
      if (dx * dx + dz * dz > radiusSq) continue;

      if (!agent.fireFlameGroup) {
        agent.fireFlameGroup = createPassengerFlameGroup(agent.kind === 'school_child');
        agent.rig.bodyPivot.add(agent.fireFlameGroup);
      }
      agent.fireFlameGroup.visible = true;

      const wasBurning = agent.fireTimer > 0;
      agent.fireTimer = 6.0;

      if (agent.isDistanceCulled) {
        agent.rig.root.visible = true;
        agent.isDistanceCulled = false;
      }

      if (!wasBurning) {
        agent.fireRunYaw =
          dx * dx + dz * dz > 0.04
            ? Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.0
            : Math.random() * Math.PI * 2;
        agent.fireZigzagTimer = 0.4 + Math.random() * 0.4;
        agent.fireTickAccum = 0;
        this.speak(agent, pickRandom(PASSENGER_FIRE_QUOTES), 'panic', true, 2.4, true);
      }

      ignited++;
    }

    return ignited;
  }

  private poseLimbsLifeless(rig: PassengerRig): void {
    rig.beaconGroup.visible = false;
    if (rig.splashRing) rig.splashRing.visible = false;
    if (rig.haloGroup) rig.haloGroup.visible = false;
    rig.bodyPivot.position.y = 0;
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.leftArmPivot.rotation.set(0.2, 0, -0.7);
    rig.rightArmPivot.rotation.set(0.2, 0, 0.7);
    rig.leftLegPivot.rotation.set(0.1, 0, 0);
    rig.rightLegPivot.rotation.set(-0.1, 0, 0);
    rig.headGroup.rotation.set(0.2, 0, 0.3);
  }

  private speak(
    agent: PassengerAgent,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration = 3.0,
    force = false
  ): void {
    if (this.isEntityDead(agent)) return;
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

  public getRoswellAlienDropZone(): TipZoneInfo | undefined {
    return this.layout.area51?.alienPlanet?.alienDropZone ?? this.layout.launchPadZone;
  }

  public isInRoswellAlienDropZone(x: number, z: number): boolean {
    const zone = this.getRoswellAlienDropZone();
    if (!zone) return false;
    const dx = x - zone.center.x;
    const dz = z - zone.center.z;
    return dx * dx + dz * dz <= zone.radius * zone.radius;
  }

  public getRoswellAlienDeliveryQuote(): string {
    return pickRandom(ALIEN_DELIVERY_QUOTES);
  }

  public speakRoswellAlienDelivered(entity: GrabbableEntity, worldPos?: THREE.Vector3): void {
    const agent = this.agents.find((a) => a.entity === entity);
    if (agent) {
      agent.deliveredSpoken = true;
      this.speak(agent, pickRandom(ALIEN_DELIVERY_QUOTES), 'cheer', false, 3.8, true);
      return;
    }
    if (worldPos) {
      const bubble: SpeechBubbleSource = {
        id: `job_bubble_${++this.bubbleCounter}`,
        text: pickRandom(ALIEN_DELIVERY_QUOTES),
        worldPos: worldPos.clone().add(new THREE.Vector3(0, 2.2, 0)),
        mood: 'cheer',
        ttl: 3.8,
        maxTtl: 3.8,
      };
      this.callbacks.onPassengerSpeak?.(bubble, false);
    }
  }

  public getWaitingMinimapMarkers(): Array<{
    x: number;
    z: number;
    kind:
      | 'school_child'
      | 'patient'
      | 'swimmer'
      | 'taxi_passenger'
      | 'stranded_skier'
      | 'vip_skier'
      | 'roswell_alien'
      | 'hazmat_scientist'
      | 'conspiracy_nutter';
  }> {
    const markers: Array<{
      x: number;
      z: number;
      kind:
        | 'school_child'
        | 'patient'
        | 'swimmer'
        | 'taxi_passenger'
        | 'stranded_skier'
        | 'vip_skier'
        | 'roswell_alien'
        | 'hazmat_scientist'
        | 'conspiracy_nutter';
    }> = [];
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (this.isEntityDead(a)) continue;
      if (a.kind === 'school_child' && this.lastIsEvening) continue;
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

  public scheduleRespawn(
    jobKind:
      | 'school'
      | 'hospital'
      | 'lifeguard'
      | 'taxi'
      | 'ski_patrol'
      | 'alpine_shuttle'
      | 'launch_pad'
      | 'containment'
      | 'smuggle'
  ): void {
    const isArea51 = this.layout.neighborhoodId === 'area51';
    if (jobKind === 'school') {
      if (this.layout.neighborhoodId !== 'alpine' && !isArea51 && this.layout.hasSchool && !this.lastIsEvening) {
        this.schoolRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'hospital') {
      if (this.layout.neighborhoodId !== 'alpine' && !isArea51 && this.layout.hasHospital) {
        this.hospitalRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'lifeguard') {
      if (this.layout.neighborhoodId === 'bayside') {
        this.lifeguardRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'taxi') {
      if (this.layout.neighborhoodId === 'bayside') {
        this.taxiRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'ski_patrol') {
      if (this.layout.neighborhoodId === 'alpine') {
        this.skiPatrolRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'alpine_shuttle') {
      if (this.layout.neighborhoodId === 'alpine') {
        this.alpineShuttleRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'launch_pad') {
      if (isArea51) {
        this.launchPadRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'containment') {
      if (isArea51) {
        this.containmentRespawnTimer = RESPAWN_DELAY_SEC;
      }
    } else if (jobKind === 'smuggle') {
      if (isArea51) {
        this.smuggleRespawnTimer = RESPAWN_DELAY_SEC;
      }
    }
  }

  private spawnSnowPopBurst(origin: THREE.Vector3): void {
    const count = 16;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.snowPopGeo, this.snowPopMat);
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const radialSpeed = 2.4 + Math.random() * 4.4;
      const upSpeed = 3.8 + Math.random() * 4.2;
      const baseScale = 0.65 + Math.random() * 1.15;
      mesh.position.set(
        origin.x + Math.cos(angle) * (0.15 + Math.random() * 0.35),
        origin.y + Math.random() * 0.3,
        origin.z + Math.sin(angle) * (0.15 + Math.random() * 0.35)
      );
      mesh.scale.setScalar(baseScale);
      this.scene.add(mesh);
      this.snowPopParticles.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * radialSpeed,
          upSpeed,
          Math.sin(angle) * radialSpeed
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9
        ),
        age: 0,
        maxAge: 0.72 + Math.random() * 0.35,
        baseScale,
      });
    }
  }

  private updateSnowPopParticles(dt: number): void {
    for (let i = this.snowPopParticles.length - 1; i >= 0; i--) {
      const p = this.snowPopParticles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.mesh.removeFromParent();
        this.snowPopParticles.splice(i, 1);
        continue;
      }
      p.vel.y -= 13.5 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
      const lifeLeft = Math.max(0.01, 1 - p.age / p.maxAge);
      p.mesh.scale.setScalar(p.baseScale * lifeLeft);
    }
  }

  private pruneFinishedAgents(): void {
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      if (
        (a.state === 'hoppered' || a.state === 'went_home' || a.state === 'dead') &&
        !a.entity.mesh.visible &&
        a.entity.mesh.parent === null &&
        a.activeBubble === null
      ) {
        if (a.buriedDriftMesh) {
          a.buriedDriftMesh.removeFromParent();
          a.buriedDriftMesh = null;
        }
        this.world.removeBody(a.entity.body);
        const gIdx = this.grabbables.indexOf(a.entity);
        if (gIdx !== -1) {
          this.grabbables.splice(gIdx, 1);
        }
        this.agents.splice(i, 1);
      }
    }
  }

  public update(
    dt: number,
    focusPos: THREE.Vector3,
    isEvening = false,
    isHouseIntact?: (houseIndex: number) => boolean,
    cullDist = 145
  ): void {
    const stepDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsed += stepDt;
    this.lastIsEvening = isEvening;
    if (this.snowPopParticles.length > 0) {
      this.updateSnowPopParticles(stepDt);
    }

    const animCullDistSq = cullDist > 0 ? cullDist * cullDist : Infinity;
    const hideCullDist = cullDist + 30;
    const hideCullDistSq = cullDist > 0 ? hideCullDist * hideCullDist : Infinity;

    // 0. School Bus Evening Curfew (in Sunnyvale when layout.hasSchool)
    if (isEvening && this.layout.hasSchool && this.layout.neighborhoodId !== 'area51') {
      // Cancel/pause any pending school bus respawns!
      this.schoolRespawnTimer = -1;
      let sentAnyHome = false;
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (a.kind === 'school_child' && a.state === 'waiting') {
          a.state = 'going_home';
          a.walkHomeTimer = 0;
          a.rig.beaconGroup.visible = false;
          // Keep ground + truck collisions while walking home so fences don't trap them
          a.entity.body.collisionFilterMask = COLLISION_GROUPS.GROUND | COLLISION_GROUPS.TRUCK;
          this.speak(a, "SCHOOL'S OVER! GOING HOME!", 'cheer', false, 3.6, true);
          sentAnyHome = true;
        }
      }
      if (sentAnyHome) {
        this.syncBusStopPoleVisibility();
      }
    }

    // 1. Step respawn timers for fresh endless moonlighting runs
    if (this.schoolRespawnTimer > 0 && !isEvening && this.layout.hasSchool) {
      this.schoolRespawnTimer -= stepDt;
      if (this.schoolRespawnTimer <= 0) {
        this.schoolRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('school_child', TARGET_WAITING_KIDS);
      }
    }
    if (this.hospitalRespawnTimer > 0 && this.layout.hasHospital) {
      this.hospitalRespawnTimer -= stepDt;
      if (this.hospitalRespawnTimer <= 0) {
        this.hospitalRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('patient', TARGET_WAITING_PATIENTS);
      }
    }
    if (this.lifeguardRespawnTimer > 0 && this.layout.neighborhoodId === 'bayside') {
      this.lifeguardRespawnTimer -= stepDt;
      if (this.lifeguardRespawnTimer <= 0) {
        this.lifeguardRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('swimmer', TARGET_WAITING_SWIMMERS);
      }
    }
    if (this.taxiRespawnTimer > 0 && this.layout.neighborhoodId === 'bayside') {
      this.taxiRespawnTimer -= stepDt;
      if (this.taxiRespawnTimer <= 0) {
        this.taxiRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('taxi_passenger', TARGET_WAITING_TAXIS);
      }
    }
    if (this.skiPatrolRespawnTimer > 0 && this.layout.neighborhoodId === 'alpine') {
      this.skiPatrolRespawnTimer -= stepDt;
      if (this.skiPatrolRespawnTimer <= 0) {
        this.skiPatrolRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('stranded_skier', TARGET_WAITING_STRANDED_SKIERS);
      }
    }
    if (this.alpineShuttleRespawnTimer > 0 && this.layout.neighborhoodId === 'alpine') {
      this.alpineShuttleRespawnTimer -= stepDt;
      if (this.alpineShuttleRespawnTimer <= 0) {
        this.alpineShuttleRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('vip_skier', TARGET_WAITING_VIP_SKIERS);
      }
    }
    if (this.launchPadRespawnTimer > 0 && this.layout.neighborhoodId === 'area51') {
      this.launchPadRespawnTimer -= stepDt;
      if (this.launchPadRespawnTimer <= 0) {
        this.launchPadRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('roswell_alien', TARGET_WAITING_ROSWELL_ALIENS);
      }
    }
    if (this.containmentRespawnTimer > 0 && this.layout.neighborhoodId === 'area51') {
      this.containmentRespawnTimer -= stepDt;
      if (this.containmentRespawnTimer <= 0) {
        this.containmentRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('hazmat_scientist', TARGET_WAITING_HAZMAT_SCIENTISTS);
      }
    }
    if (this.smuggleRespawnTimer > 0 && this.layout.neighborhoodId === 'area51') {
      this.smuggleRespawnTimer -= stepDt;
      if (this.smuggleRespawnTimer <= 0) {
        this.smuggleRespawnTimer = -1;
        this.pruneFinishedAgents();
        this.ensureWaitingCount('conspiracy_nutter', TARGET_WAITING_CONSPIRACY_NUTTERS);
      }
    }

    // 2. Animate all side-job passengers
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      const { body } = agent.entity;
      const { rig } = agent;

      if (rig.root.userData.blackHoleAbsorbed) {
        agent.activeBubble = null;
        rig.beaconGroup.visible = false;
        if (agent.buriedDriftMesh) {
          agent.buriedDriftMesh.visible = false;
        }
        continue;
      }

      if (rig.root.userData.blackHolePulled) {
        if (agent.isDistanceCulled) {
          rig.root.visible = true;
          agent.isDistanceCulled = false;
        }
        rig.root.userData.blackHolePulled = false;
        agent.animTime += stepDt;
        const flail = Math.sin(agent.animTime * 22);
        rig.leftArmPivot.rotation.set(-2.5 + flail * 0.5, 0, -0.4);
        rig.rightArmPivot.rotation.set(-2.5 - flail * 0.5, 0, 0.4);
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      // If ejected from hopper (e.g. Mech transform or illegal dump), transition out of hoppered!
      if (
        agent.state === 'hoppered' &&
        (!agent.entity.isInHopper || Boolean(rig.root.userData.ejectedFromHopper))
      ) {
        rig.root.userData.ejectedFromHopper = false;
        agent.entity.isInHopper = false;
        if (this.isEntityDead(agent)) {
          this.markPassengerDead(agent);
          agent.state = 'dead';
          this.poseLimbsLifeless(rig);
        } else {
          agent.state = 'tumbled';
          agent.tumbleTimer = 0;
        }
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
      }

      // Permanent death guard: never allow dead passengers to revive or stand back up
      if (
        this.isEntityDead(agent) &&
        agent.state !== 'hoppered' &&
        agent.state !== 'grabbed' &&
        agent.state !== 'went_home'
      ) {
        if (!agent.isDead || agent.state !== 'dead') {
          this.markPassengerDead(agent);
          agent.state = 'dead';
          body.angularFactor.set(1, 1, 1);
        }
      }

      // Distance culling for far-away non-grabbed / non-hoppered passengers
      const canDistanceCull =
        !agent.entity.isGrabbed &&
        !agent.entity.isInHopper &&
        agent.state !== 'grabbed' &&
        agent.state !== 'hoppered' &&
        agent.state !== 'went_home' &&
        agent.state !== 'going_home' &&
        agent.fireTimer <= 0;

      if (canDistanceCull) {
        const cdx = body.position.x - focusPos.x;
        const cdz = body.position.z - focusPos.z;
        const distSq = cdx * cdx + cdz * cdz;

        if (distSq > hideCullDistSq) {
          if (!agent.isDistanceCulled) {
            rig.root.visible = false;
            rig.beaconGroup.visible = false;
            if (agent.buriedDriftMesh) {
              agent.buriedDriftMesh.visible = false;
            }
            agent.isDistanceCulled = true;
          }
          if (agent.state === 'waiting') {
            if (agent.kind === 'swimmer') {
              const surfaceY = this.layout.ocean?.waterSurfaceY ?? 0.1;
              body.position.set(agent.spot.pos.x, surfaceY, agent.spot.pos.z);
              body.velocity.set(0, 0, 0);
            } else if (!agent.isBuriedInDrift) {
              body.velocity.x *= 0.8;
              body.velocity.z *= 0.8;
            }
          }
          if (agent.speechCooldown > 0) {
            agent.speechCooldown = Math.max(0, agent.speechCooldown - stepDt);
          }
          if (agent.activeBubble) {
            agent.activeBubble.ttl -= stepDt;
            if (agent.activeBubble.ttl <= 0) {
              agent.activeBubble = null;
            }
          }
          continue;
        }

        if (agent.isDistanceCulled) {
          rig.root.visible = true;
          if (agent.state === 'waiting') {
            rig.beaconGroup.visible = true;
          }
          if (agent.isBuriedInDrift && agent.buriedDriftMesh) {
            agent.buriedDriftMesh.visible = true;
          }
          agent.isDistanceCulled = false;
        }

        if (distSq > animCullDistSq && (agent.state === 'waiting' || agent.state === 'homeless_angry')) {
          if (agent.kind === 'swimmer') {
            const surfaceY = this.layout.ocean?.waterSurfaceY ?? 0.1;
            body.position.set(agent.spot.pos.x, surfaceY, agent.spot.pos.z);
            body.velocity.set(0, 0, 0);
          } else if (!agent.isBuriedInDrift) {
            body.velocity.x *= 0.8;
            body.velocity.z *= 0.8;
          }
          rig.root.position.set(body.position.x, body.position.y, body.position.z);
          rig.root.quaternion.set(
            body.quaternion.x,
            body.quaternion.y,
            body.quaternion.z,
            body.quaternion.w
          );
          if (agent.speechCooldown > 0) {
            agent.speechCooldown = Math.max(0, agent.speechCooldown - stepDt);
          }
          if (agent.activeBubble) {
            agent.activeBubble.ttl -= stepDt;
            if (agent.activeBubble.ttl <= 0) {
              agent.activeBubble = null;
            }
          }
          continue;
        }
      } else if (agent.isDistanceCulled && agent.state !== 'went_home') {
        rig.root.visible = true;
        if (agent.isBuriedInDrift && agent.buriedDriftMesh) {
          agent.buriedDriftMesh.visible = true;
        }
        agent.isDistanceCulled = false;
      }

      agent.animTime += stepDt;
      if (agent.speechCooldown > 0) {
        agent.speechCooldown = Math.max(0, agent.speechCooldown - stepDt);
      }

      // Burning / On-Fire panic & burn damage on active ground passengers
      let isBurningPanic = false;
      if (agent.fireTimer > 0) {
        if (
          agent.state === 'hoppered' ||
          agent.state === 'went_home' ||
          agent.entity.isInHopper
        ) {
          agent.fireTimer = 0;
          if (agent.fireFlameGroup) agent.fireFlameGroup.visible = false;
        } else if (agent.state === 'dead') {
          agent.fireTimer = Math.max(0, agent.fireTimer - stepDt);
          if (agent.fireFlameGroup) {
            if (agent.fireTimer > 0) {
              const fade = Math.min(1, agent.fireTimer / 1.2);
              this.animatePassengerFlame(agent.fireFlameGroup, agent.animTime, fade);
            } else {
              agent.fireFlameGroup.visible = false;
            }
          }
        } else {
          const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
          if (water && water.inWater && water.depth > 0.45) {
            agent.fireTimer = 0;
            if (agent.fireFlameGroup) agent.fireFlameGroup.visible = false;
          } else {
            agent.fireTimer = Math.max(0, agent.fireTimer - stepDt);
            if (agent.fireFlameGroup) {
              if (agent.fireTimer > 0) {
                this.animatePassengerFlame(agent.fireFlameGroup, agent.animTime, 1.0);
              } else {
                agent.fireFlameGroup.visible = false;
              }
            }

            agent.hp = Math.max(0, agent.hp - 8.5 * stepDt);
            agent.fireTickAccum += stepDt;

            if (agent.hp <= 0) {
              this.markPassengerDead(agent);
              agent.state = 'dead';
              agent.fireTimer = 1.2;
              body.angularFactor.set(1, 1, 1);
              body.wakeUp();
              body.velocity.set(body.velocity.x * 0.3, 1.4, body.velocity.z * 0.3);
              body.angularVelocity.set(
                (Math.random() - 0.5) * 4,
                (Math.random() - 0.5) * 2,
                (Math.random() - 0.5) * 4
              );
              this.poseLimbsLifeless(rig);
            } else if (
              agent.fireTimer > 0 &&
              (agent.state === 'waiting' ||
                agent.state === 'homeless_angry' ||
                agent.state === 'going_home')
            ) {
              isBurningPanic = true;
            }
          }
        }
      }

      if (agent.state === 'dead') {
        this.poseLimbsLifeless(rig);
        agent.activeBubble = null;
      } else if (isBurningPanic) {
        this.updateBurningPanic(agent, stepDt);
      } else if (agent.state === 'waiting') {
        this.updateWaiting(agent, stepDt, focusPos);
      } else if (agent.state === 'going_home') {
        this.updateGoingHome(agent, stepDt, isHouseIntact);
      } else if (agent.state === 'homeless_angry') {
        this.updateHomelessAngry(agent, stepDt, focusPos);
      } else if (agent.state === 'grabbed') {
        this.updateGrabbed(agent);
      } else if (agent.state === 'tumbled') {
        this.updateTumbled(agent, stepDt, isEvening);
      } else if (agent.state === 'hoppered') {
        this.updateHoppered(agent);
      } else if (agent.state === 'went_home') {
        rig.root.visible = false;
        rig.beaconGroup.visible = false;
      }

      // Sync physics -> visual mesh ONLY when NOT riding inside the hopper or gone home
      // (HopperContentsManager directly owns mesh transform while hoppered!)
      if (agent.state !== 'hoppered' && agent.state !== 'went_home' && !agent.entity.isInHopper) {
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
          } else if (agent.state !== 'went_home') {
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

  private updateGoingHome(
    agent: PassengerAgent,
    dt: number,
    isHouseIntact?: (houseIndex: number) => boolean
  ): void {
    const { body } = agent.entity;
    const { rig } = agent;
    rig.beaconGroup.visible = false;
    agent.walkHomeTimer += dt;

    const homeHouse = this.getHouseByIndex(agent.spot.houseIndex);
    const targetPos = homeHouse ? homeHouse.housePos : agent.spot.pos;

    const dx = targetPos.x - body.position.x;
    const dz = targetPos.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist <= 4.5 || agent.walkHomeTimer > 22) {
      const hIdx = homeHouse ? homeHouse.index : agent.spot.houseIndex;
      const intact = isHouseIntact ? isHouseIntact(hIdx) : true;
      if (intact) {
        agent.state = 'went_home';
        rig.root.visible = false;
        rig.beaconGroup.visible = false;
        agent.entity.isInHopper = true;
        body.position.set(body.position.x, -60, body.position.z);
        body.velocity.set(0, 0, 0);
        body.angularVelocity.set(0, 0, 0);
        body.collisionFilterMask = 0;
        body.type = CANNON.Body.STATIC;
        body.mass = 0;
        body.updateMassProperties();
      } else {
        agent.state = 'homeless_angry';
        body.velocity.set(0, 0, 0);
        body.angularVelocity.set(0, 0, 0);
        body.collisionFilterMask = PASSENGER_COLLISION_MASK;
        this.speak(agent, 'HEY! WHO WRECKED MY HOUSE?!', 'furious', true, 4.5, true);
      }
      return;
    }

    const dirX = dx / dist;
    const dirZ = dz / dist;
    const desiredYaw = Math.atan2(dirX, dirZ);
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 7);

    body.wakeUp();
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    const walkSpeed = 2.6;
    body.velocity.x += (dirX * walkSpeed - body.velocity.x) * Math.min(1, dt * 6);
    body.velocity.z += (dirZ * walkSpeed - body.velocity.z) * Math.min(1, dt * 6);

    // Smooth walking cycle
    const stride = Math.sin(agent.animTime * 9.5);
    rig.bodyPivot.position.y = Math.abs(stride) * 0.05;
    rig.bodyPivot.rotation.set(0.06, 0, 0);
    rig.leftLegPivot.rotation.x = stride * 0.65;
    rig.rightLegPivot.rotation.x = -stride * 0.65;
    rig.leftArmPivot.rotation.x = -stride * 0.55;
    rig.rightArmPivot.rotation.x = stride * 0.55;
    rig.leftArmPivot.rotation.z = -0.1;
    rig.rightArmPivot.rotation.z = 0.1;
    rig.headGroup.rotation.set(0, Math.sin(agent.animTime * 3.0) * 0.12, 0);
  }

  private updateHomelessAngry(
    agent: PassengerAgent,
    dt: number,
    truckPos: THREE.Vector3
  ): void {
    const { body } = agent.entity;
    const { rig } = agent;
    rig.beaconGroup.visible = false;

    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.velocity.x *= 0.72;
    body.velocity.z *= 0.72;

    // Face the truck if nearby, otherwise glare at the ruined house
    const homeHouse = this.getHouseByIndex(agent.spot.houseIndex);
    const dxTruck = truckPos.x - body.position.x;
    const dzTruck = truckPos.z - body.position.z;
    const distTruck = Math.hypot(dxTruck, dzTruck);
    let desiredYaw = agent.yaw;
    if (distTruck < 26) {
      desiredYaw = Math.atan2(dxTruck, dzTruck);
    } else if (homeHouse) {
      desiredYaw = Math.atan2(
        homeHouse.housePos.x - body.position.x,
        homeHouse.housePos.z - body.position.z
      );
    }
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Furious arms waving in the air & stomping!
    const t = agent.animTime * 13;
    rig.bodyPivot.position.y = Math.abs(Math.sin(t * 0.5)) * 0.08;
    rig.bodyPivot.rotation.set(-0.06, 0, Math.sin(t * 0.5) * 0.08);
    rig.leftArmPivot.rotation.x = -2.65 + Math.sin(t) * 0.5;
    rig.rightArmPivot.rotation.x = -2.65 + Math.cos(t * 1.05) * 0.5;
    rig.leftArmPivot.rotation.z = -0.45;
    rig.rightArmPivot.rotation.z = 0.45;
    rig.leftLegPivot.rotation.x = 0;
    rig.rightLegPivot.rotation.x = 0;
    rig.headGroup.rotation.set(0, Math.sin(t * 0.7) * 0.3, 0);

    if (distTruck < 22 && agent.speechCooldown <= 0) {
      this.speak(agent, 'HEY! WHO WRECKED MY HOUSE?!', 'furious', false, 3.6, false);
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

    // Face the approaching truck when within 24m, else face the road / shore
    const desiredYaw = dist < 24 ? Math.atan2(dx, dz) : agent.spot.yaw;
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Bob & rotate floating overhead beacon
    rig.beaconGroup.visible = true;
    const baseBeaconY =
      agent.kind === 'school_child' ? 1.32 : agent.kind === 'patient' ? 1.48 : 1.58;
    rig.beaconGroup.position.y = baseBeaconY + Math.sin(this.elapsed * 3.8 + agent.animTime) * 0.14;
    rig.beaconGroup.rotation.y += dt * (agent.kind === 'school_child' ? 2.4 : 2.2);
    if (
      agent.kind === 'patient' ||
      agent.kind === 'swimmer' ||
      agent.kind === 'taxi_passenger' ||
      agent.kind === 'stranded_skier' ||
      agent.kind === 'vip_skier' ||
      agent.kind === 'roswell_alien' ||
      agent.kind === 'hazmat_scientist' ||
      agent.kind === 'conspiracy_nutter'
    ) {
      const pulse = 1 + Math.sin(this.elapsed * 6.5 + agent.animTime) * 0.14;
      rig.beaconGroup.scale.setScalar(pulse);
    }
    if (rig.haloGroup) {
      rig.haloGroup.rotation.y += dt * 4.5;
    }

    if (agent.kind === 'school_child') {
      const excited = dist < 22;
      const bounce = excited ? Math.abs(Math.sin(agent.animTime * 9.5)) * 0.1 : 0;
      rig.bodyPivot.position.y = bounce;
      rig.bodyPivot.rotation.set(0, 0, 0);

      // Animated excited waving arm!
      const waveRate = excited ? 12 : 4.5;
      rig.rightArmPivot.rotation.x = excited ? -2.75 : -1.9;
      rig.rightArmPivot.rotation.z =
        0.35 + Math.sin(agent.animTime * waveRate) * (excited ? 0.55 : 0.25);
      rig.leftArmPivot.rotation.x = excited ? -0.5 + Math.cos(agent.animTime * waveRate) * 0.35 : 0;
      rig.leftArmPivot.rotation.z = -0.15;
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.5) * 0.2;

      if (dist < 18 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(KID_APPROACH_QUOTES), 'cheer', false, 3.0, false);
      }
    } else if (agent.kind === 'swimmer') {
      // Struggling swimmer bobbing right at the Bayside ocean surface (y ≈ 0.1)
      const surfaceY = this.layout.ocean?.waterSurfaceY ?? 0.1;
      const waveBob = Math.sin(this.elapsed * 3.8 + agent.animTime * 1.4) * 0.13;
      const targetY = surfaceY + waveBob;
      body.wakeUp();
      body.velocity.y = (targetY - body.position.y) * 9.5;
      // Gently tether near spawn spot so waves/bumps don't wash them into deep ocean
      body.velocity.x += (agent.spot.pos.x - body.position.x) * 1.5 * dt;
      body.velocity.z += (agent.spot.pos.z - body.position.z) * 1.5 * dt;

      rig.bodyPivot.position.y = 0;
      rig.bodyPivot.rotation.set(
        Math.sin(agent.animTime * 5.2) * 0.14,
        0,
        Math.cos(agent.animTime * 4.4) * 0.16
      );

      // Frantic raised arms waving & splashing for rescue!
      const panicRate = dist < 26 ? 15.5 : 10.5;
      rig.leftArmPivot.rotation.x = -2.6 + Math.sin(agent.animTime * panicRate) * 0.72;
      rig.rightArmPivot.rotation.x = -2.6 + Math.cos(agent.animTime * panicRate * 1.07) * 0.72;
      rig.leftArmPivot.rotation.z = -0.52 + Math.sin(agent.animTime * panicRate * 0.5) * 0.25;
      rig.rightArmPivot.rotation.z = 0.52 - Math.cos(agent.animTime * panicRate * 0.5) * 0.25;
      rig.leftLegPivot.rotation.x = Math.sin(agent.animTime * 12) * 0.75;
      rig.rightLegPivot.rotation.x = -Math.sin(agent.animTime * 12) * 0.75;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 6.0) * 0.32;

      if (rig.splashRing) {
        rig.splashRing.visible = true;
        const sPulse = 0.88 + Math.sin(agent.animTime * 11.0) * 0.22;
        rig.splashRing.scale.set(sPulse, sPulse, 1);
      }

      if (dist < 28 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(SWIMMER_WAIT_QUOTES), 'panic', true, 3.2, false);
      }
    } else if (agent.kind === 'taxi_passenger') {
      // Stylish coastal tourist hailing a cab!
      const eager = dist < 24;
      rig.bodyPivot.position.y = eager ? Math.abs(Math.sin(agent.animTime * 7.5)) * 0.05 : 0;
      rig.bodyPivot.rotation.set(0, 0, Math.sin(agent.animTime * 2.2) * 0.04);

      const waveRate = eager ? 11.5 : 5.5;
      rig.rightArmPivot.rotation.x = -2.55;
      rig.rightArmPivot.rotation.z =
        0.38 + Math.sin(agent.animTime * waveRate) * (eager ? 0.5 : 0.25);
      rig.leftArmPivot.rotation.x = -0.25;
      rig.leftArmPivot.rotation.z = -0.24;
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.4) * 0.22;

      if (dist < 24 && agent.speechCooldown <= 0) {
        const destQuotes = agent.taxiDestId ? TAXI_DEST_QUOTES[agent.taxiDestId] : undefined;
        const quote = destQuotes
          ? pickRandom(destQuotes)
          : `TAKE ME TO ${(agent.taxiDestLabel ?? 'THE BEACH').toUpperCase()}!`;
        this.speak(agent, quote, 'cheer', false, 3.4, false);
      }
    } else if (agent.kind === 'stranded_skier') {
      if (agent.isBuriedInDrift) {
        // Partially buried waist-deep in snowdrift: torso & both arms waving frantically above snow!
        rig.bodyPivot.position.y = -0.14;
        rig.bodyPivot.rotation.set(0.14, 0, Math.sin(agent.animTime * 4.2) * 0.14);

        const waveRate = dist < 28 ? 14.5 : 8.5;
        rig.rightArmPivot.rotation.x = -2.85 + Math.sin(agent.animTime * waveRate) * 0.32;
        rig.rightArmPivot.rotation.z = 0.28 + Math.sin(agent.animTime * waveRate) * 0.48;
        rig.leftArmPivot.rotation.x = -2.55 + Math.cos(agent.animTime * waveRate * 1.05) * 0.4;
        rig.leftArmPivot.rotation.z = -0.32 - Math.cos(agent.animTime * waveRate) * 0.38;
        // Tuck legs angled inside the snowdrift while buried
        rig.leftLegPivot.rotation.x = -0.35;
        rig.rightLegPivot.rotation.x = -0.45;
        rig.headGroup.rotation.y = Math.sin(agent.animTime * 4.4) * 0.3;

        // Anchored gently in the snowdrift until yanked free by the Bin Truck Arm!
        const terrainY =
          this.layout.getTerrainHeightAt?.(agent.spot.pos.x, agent.spot.pos.z) ?? agent.spot.pos.y;
        body.position.set(agent.spot.pos.x, terrainY + 0.67, agent.spot.pos.z);
        body.velocity.set(0, 0, 0);
        body.angularVelocity.set(0, 0, 0);
        if (agent.buriedDriftMesh) {
          agent.buriedDriftMesh.visible = true;
          agent.buriedDriftMesh.position.set(agent.spot.pos.x, terrainY - 0.04, agent.spot.pos.z);
        }
      } else {
        // Already popped free out of the snowdrift (e.g. dropped nearby) — hobbling/waving for pickup!
        rig.bodyPivot.position.y = -0.06;
        rig.bodyPivot.rotation.set(0.18, 0, Math.sin(agent.animTime * 2.8) * 0.12);

        const waveRate = dist < 26 ? 12.0 : 6.0;
        rig.rightArmPivot.rotation.x = -2.85;
        rig.rightArmPivot.rotation.z = 0.25 + Math.sin(agent.animTime * waveRate) * 0.45;
        rig.leftArmPivot.rotation.x = -0.65;
        rig.leftArmPivot.rotation.z = 0.22;
        rig.leftLegPivot.rotation.x = 0.18;
        rig.rightLegPivot.rotation.x = -0.22;
        rig.headGroup.rotation.y = Math.sin(agent.animTime * 3.4) * 0.25;

        const terrainY =
          this.layout.getTerrainHeightAt?.(body.position.x, body.position.z) ?? agent.spot.pos.y;
        body.velocity.x *= 0.85;
        body.velocity.z *= 0.85;
        if (body.position.y < terrainY + 0.85) {
          body.position.y = terrainY + 0.85;
          if (body.velocity.y < 0) body.velocity.y = 0;
        }
      }

      if (dist < 28 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(STRANDED_SKIER_WAIT_QUOTES), 'panic', true, 3.2, false);
      }
    } else if (agent.kind === 'vip_skier') {
      // Glamorous VIP Après-Ski guest holding steaming hot chocolate & hailing the shuttle!
      const eager = dist < 24;
      rig.bodyPivot.position.y = eager ? Math.abs(Math.sin(agent.animTime * 7.0)) * 0.045 : 0;
      rig.bodyPivot.rotation.set(0, 0, Math.sin(agent.animTime * 2.0) * 0.04);

      // Right arm waves elegantly; left arm cradles hot chocolate mug
      const waveRate = eager ? 10.5 : 5.0;
      rig.rightArmPivot.rotation.x = -2.5;
      rig.rightArmPivot.rotation.z =
        0.35 + Math.sin(agent.animTime * waveRate) * (eager ? 0.45 : 0.22);
      rig.leftArmPivot.rotation.x = -0.78;
      rig.leftArmPivot.rotation.z = -0.1;
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.2) * 0.2;

      if (dist < 24 && agent.speechCooldown <= 0) {
        const quote =
          agent.vipDestId === 'summit'
            ? pickRandom(VIP_SKIER_SUMMIT_QUOTES)
            : pickRandom(VIP_SKIER_CHALET_QUOTES);
        this.speak(agent, quote, 'cheer', false, 3.4, false);
      }
    } else if (agent.kind === 'roswell_alien') {
      // Charming Roswell Grey Alien peering around for MIB & waving both slender arms!
      const eager = dist < 26;
      rig.bodyPivot.position.y = eager ? Math.abs(Math.sin(agent.animTime * 8.0)) * 0.06 : 0;
      rig.bodyPivot.rotation.set(0, 0, Math.sin(agent.animTime * 2.6) * 0.06);

      const waveRate = eager ? 13.0 : 6.0;
      rig.rightArmPivot.rotation.x = -2.65;
      rig.rightArmPivot.rotation.z =
        0.42 + Math.sin(agent.animTime * waveRate) * (eager ? 0.52 : 0.28);
      rig.leftArmPivot.rotation.x = eager ? -2.4 : -1.85;
      rig.leftArmPivot.rotation.z =
        -0.42 - Math.cos(agent.animTime * waveRate * 1.05) * (eager ? 0.45 : 0.22);
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      // Nervous wide-eyed scan for Men in Black!
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 3.4) * 0.36;
      rig.headGroup.rotation.z = Math.cos(agent.animTime * 2.2) * 0.1;

      if (dist < 24 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(ALIEN_WAIT_QUOTES), 'cheer', false, 3.4, false);
      }
    } else if (agent.kind === 'hazmat_scientist') {
      // Nervous Hazmat Scientist cradling glowing specimen briefcase & frantically flagging truck!
      const urgent = dist < 26;
      rig.bodyPivot.position.y = urgent ? Math.abs(Math.sin(agent.animTime * 7.5)) * 0.045 : 0;
      rig.bodyPivot.rotation.set(0.08, 0, Math.sin(agent.animTime * 3.5) * 0.06);

      const waveRate = urgent ? 12.5 : 6.5;
      rig.rightArmPivot.rotation.x = -2.6;
      rig.rightArmPivot.rotation.z =
        0.35 + Math.sin(agent.animTime * waveRate) * (urgent ? 0.5 : 0.25);
      // Left arm clutches the glowing specimen briefcase tightly at side
      rig.leftArmPivot.rotation.x = -0.35 + Math.sin(agent.animTime * 4.5) * 0.08;
      rig.leftArmPivot.rotation.z = -0.18;
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 4.2) * 0.26;

      if (dist < 24 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(HAZMAT_WAIT_QUOTES), 'panic', false, 3.4, false);
      }
    } else if (agent.kind === 'conspiracy_nutter') {
      // Shifty Conspiracy Nutter peering through binoculars toward Area 51 & beckoning the truck!
      const eager = dist < 26;
      rig.bodyPivot.position.y = eager ? Math.abs(Math.sin(agent.animTime * 6.5)) * 0.04 : 0;
      rig.bodyPivot.rotation.set(0.06, 0, Math.sin(agent.animTime * 2.4) * 0.05);

      // Left arm holds dark binoculars up to eyes; right arm waves furtively ("PSST! BIN ME!")
      rig.leftArmPivot.rotation.x = -2.18 + Math.sin(agent.animTime * 2.2) * 0.06;
      rig.leftArmPivot.rotation.z = 0.34;
      const waveRate = eager ? 11.5 : 5.2;
      rig.rightArmPivot.rotation.x = eager ? -2.35 : -1.55;
      rig.rightArmPivot.rotation.z =
        0.3 + Math.sin(agent.animTime * waveRate) * (eager ? 0.45 : 0.22);
      rig.leftLegPivot.rotation.x = 0;
      rig.rightLegPivot.rotation.x = 0;
      // Scanning back and forth along the Area 51 fence line!
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.4) * 0.32;
      rig.headGroup.rotation.z = Math.cos(agent.animTime * 1.9) * 0.06;

      if (dist < 26 && agent.speechCooldown <= 0) {
        this.speak(agent, pickRandom(CONSPIRACY_WAIT_QUOTES), 'cheer', false, 3.6, false);
      }
    } else {
      // Patient waiting animations (Bandaged hunched wince vs Queasy clutching stomach sway)
      rig.bodyPivot.position.y = 0;
      if (agent.variant === 'bandaged') {
        rig.bodyPivot.rotation.x = 0.24 + Math.sin(agent.animTime * 2.8) * 0.05;
        rig.bodyPivot.rotation.z = Math.sin(agent.animTime * 2.1) * 0.09;
        // Healthy left arm waves weakly for help; cast right arm stays cradled in sling
        rig.leftArmPivot.rotation.x =
          dist < 22 ? -2.2 + Math.sin(agent.animTime * 5.5) * 0.35 : -0.4;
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

  private animatePassengerFlame(group: THREE.Group, animTime: number, intensity = 1.0): void {
    group.visible = true;
    const f1 = Math.sin(animTime * 26.0);
    const f2 = Math.cos(animTime * 33.0);
    group.rotation.y = animTime * 6.2 + f1 * 0.35;
    group.scale.set(
      (0.88 + 0.22 * Math.abs(f2)) * intensity,
      (0.82 + 0.5 * (0.5 + 0.5 * f1)) * intensity,
      (0.88 + 0.22 * Math.abs(f1)) * intensity
    );
    for (let c = 0; c < group.children.length; c++) {
      const cone = group.children[c];
      const wave = Math.sin(animTime * (24 + c * 7) + c * 2.1);
      cone.scale.y = 0.78 + 0.45 * (0.5 + 0.5 * wave);
      cone.rotation.y = animTime * (4.5 + c * 2.0) * (c % 2 === 0 ? 1 : -1);
    }
  }

  private updateBurningPanic(agent: PassengerAgent, dt: number): void {
    const { body } = agent.entity;
    const { rig } = agent;
    rig.beaconGroup.visible = false;
    if (rig.splashRing) rig.splashRing.visible = false;

    body.wakeUp();
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);

    agent.fireZigzagTimer -= dt;
    const limit = Math.max(85, this.layout.worldHalfExtent - 10);
    const isArea51 = this.layout.neighborhoodId === 'area51';
    const alienPlanet = isArea51 ? this.layout.area51?.alienPlanet : undefined;
    const onAlienPlanet = Boolean(alienPlanet && body.position.z < -300);
    const outOfBounds = onAlienPlanet && alienPlanet
      ? Math.abs(body.position.x - alienPlanet.centerX) > alienPlanet.halfExtent - 8 ||
        Math.abs(body.position.z - alienPlanet.centerZ) > alienPlanet.halfExtent - 8
      : Math.abs(body.position.x) > limit ||
        body.position.z > limit ||
        body.position.z < (isArea51 ? -138 : -limit);

    if (outOfBounds) {
      const centerX = onAlienPlanet && alienPlanet ? alienPlanet.centerX : 0;
      const centerZ = onAlienPlanet && alienPlanet ? alienPlanet.centerZ : isArea51 ? -65 : 0;
      agent.fireRunYaw = Math.atan2(centerX - body.position.x, centerZ - body.position.z);
      agent.fireZigzagTimer = 0.55;
    } else if (agent.fireZigzagTimer <= 0) {
      const turnDir = Math.random() < 0.5 ? -1 : 1;
      agent.fireRunYaw += turnDir * (0.65 + Math.random() * 1.15);
      agent.fireZigzagTimer = 0.4 + Math.random() * 0.5;
    }

    agent.yaw += shortestAngleDiff(agent.yaw, agent.fireRunYaw) * Math.min(1, dt * 12);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    const runSpeed = 5.6;
    body.velocity.x = Math.sin(agent.yaw) * runSpeed;
    body.velocity.z = Math.cos(agent.yaw) * runSpeed;

    const flail = agent.animTime * 21.0;
    const stride = Math.sin(agent.animTime * 17.0);
    rig.bodyPivot.position.y = Math.abs(stride) * 0.06;
    rig.bodyPivot.rotation.set(0.12, 0, 0);
    rig.leftLegPivot.rotation.x = stride * 0.95;
    rig.rightLegPivot.rotation.x = -stride * 0.95;
    rig.leftArmPivot.rotation.x = -2.75 + Math.sin(flail) * 0.65;
    rig.rightArmPivot.rotation.x = -2.75 + Math.cos(flail * 1.12) * 0.65;
    rig.leftArmPivot.rotation.z = -0.55 + Math.sin(flail * 0.7) * 0.3;
    rig.rightArmPivot.rotation.z = 0.55 + Math.cos(flail * 0.75) * 0.3;
    rig.headGroup.rotation.set(0, Math.sin(flail * 0.6) * 0.42, 0);

    if (agent.fireTickAccum >= 2.1) {
      agent.fireTickAccum = 0;
      this.speak(agent, pickRandom(PASSENGER_FIRE_QUOTES), 'panic', true, 2.2, true);
    }
  }

  private updateGrabbed(agent: PassengerAgent): void {
    const { rig } = agent;
    if (this.isEntityDead(agent)) {
      this.poseLimbsLifeless(rig);
      agent.activeBubble = null;
      return;
    }
    rig.beaconGroup.visible = false;
    if (rig.splashRing) rig.splashRing.visible = false;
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

  private updateTumbled(agent: PassengerAgent, dt: number, isEvening: boolean): void {
    if (this.isEntityDead(agent)) {
      this.markPassengerDead(agent);
      agent.state = 'dead';
      this.poseLimbsLifeless(agent.rig);
      return;
    }
    const { body } = agent.entity;
    const { rig } = agent;
    agent.tumbleTimer += dt;
    rig.beaconGroup.visible = !(agent.kind === 'school_child' && isEvening);
    if (rig.splashRing) rig.splashRing.visible = false;
    rig.bodyPivot.position.y = 0;
    rig.bodyPivot.rotation.set(0, 0, 0);

    const t = agent.animTime * 10;
    rig.leftArmPivot.rotation.x = Math.sin(t) * 0.7;
    rig.rightArmPivot.rotation.x = Math.cos(t) * 0.7;
    rig.leftLegPivot.rotation.x = Math.cos(t) * 0.6;
    rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.6;

    // Stand back up once settled so player can still pick them up!
    const groundY = this.layout.getTerrainHeightAt?.(body.position.x, body.position.z) ?? 0;
    if (
      agent.kind === 'roswell_alien' &&
      !agent.entity.mesh.userData.alreadyDelivered &&
      this.callbacks.onRoswellAlienDelivered &&
      this.isInRoswellAlienDropZone(body.position.x, body.position.z)
    ) {
      agent.entity.mesh.userData.alreadyDelivered = true;
      agent.deliveredSpoken = true;
      agent.state = 'went_home';
      rig.beaconGroup.visible = false;
      this.speak(agent, pickRandom(ALIEN_DELIVERY_QUOTES), 'cheer', false, 3.8, true);
      this.scheduleRespawn('launch_pad');
      this.callbacks.onRoswellAlienDelivered(agent.entity, 260);
      return;
    }
    if (
      agent.tumbleTimer > 1.7 &&
      body.velocity.lengthSquared() < 0.8 &&
      body.position.y < groundY + 1.5
    ) {
      if (agent.kind === 'school_child' && isEvening) {
        agent.state = 'going_home';
        agent.walkHomeTimer = 0;
        rig.beaconGroup.visible = false;
        body.collisionFilterMask = COLLISION_GROUPS.GROUND | COLLISION_GROUPS.TRUCK;
      } else {
        agent.state = 'waiting';
      }
      body.angularFactor.set(0, 1, 0);
      body.angularVelocity.set(0, 0, 0);
      body.velocity.set(0, 1.2, 0);
      const halfH =
        agent.kind === 'school_child'
          ? 0.64
          : agent.kind === 'swimmer'
            ? (this.layout.ocean?.waterSurfaceY ?? 0.1)
            : groundY + 0.87;
      body.position.y = Math.max(body.position.y, halfH);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
    }
  }

  private updateHoppered(agent: PassengerAgent): void {
    const { rig } = agent;
    rig.beaconGroup.visible = false;
    if (rig.splashRing) rig.splashRing.visible = false;
    rig.bodyPivot.position.y = 0;
    rig.bodyPivot.rotation.set(0, 0, 0);

    if (
      agent.kind === 'roswell_alien' &&
      Boolean(agent.entity.mesh.userData.alreadyDelivered) &&
      !agent.deliveredSpoken &&
      !this.isEntityDead(agent)
    ) {
      agent.deliveredSpoken = true;
      this.speak(agent, pickRandom(ALIEN_DELIVERY_QUOTES), 'cheer', false, 3.8, true);
    }

    const health = agent.entity.mesh.userData.hopperHealth as string | undefined;
    if (this.isEntityDead(agent) || health === 'incapacitated') {
      // Totally limp when knocked out / killed by the compactor
      this.poseLimbsLifeless(rig);
      agent.activeBubble = null;
      return;
    }

    const speed = health === 'injured' ? 6 : 12;
    const t = agent.animTime * speed;
    if (
      agent.kind === 'school_child' ||
      agent.kind === 'taxi_passenger' ||
      agent.kind === 'vip_skier' ||
      agent.kind === 'roswell_alien' ||
      agent.kind === 'conspiracy_nutter'
    ) {
      rig.leftArmPivot.rotation.x = -2.5 + Math.sin(t) * 0.45;
      rig.rightArmPivot.rotation.x = -2.5 + Math.cos(t) * 0.45;
      rig.leftArmPivot.rotation.z = -0.35;
      rig.rightArmPivot.rotation.z = 0.35;
    } else if (
      agent.kind === 'swimmer' ||
      agent.kind === 'stranded_skier' ||
      agent.kind === 'hazmat_scientist'
    ) {
      rig.leftArmPivot.rotation.x = -2.0 + Math.sin(t) * 0.5;
      rig.rightArmPivot.rotation.x = -2.0 + Math.cos(t) * 0.5;
      rig.leftArmPivot.rotation.z = -0.4;
      rig.rightArmPivot.rotation.z = 0.4;
    } else {
      rig.leftArmPivot.rotation.x = -1.7 + Math.sin(t) * 0.35;
      rig.rightArmPivot.rotation.x =
        agent.variant === 'bandaged' ? -0.3 : -1.5 + Math.cos(t) * 0.3;
      rig.leftArmPivot.rotation.z = -0.25;
      rig.rightArmPivot.rotation.z = 0.25;
    }
    rig.leftLegPivot.rotation.x = 0.25;
    rig.rightLegPivot.rotation.x = -0.25;
  }
}
