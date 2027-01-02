import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  GrabbableEntity,
  HousePlot,
  SpeechBubbleSource,
  SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface LocalsCallbacks {
  onLocalSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onLocalGrabbed?: (entity: GrabbableEntity) => void;
  onLocalHoppered?: (entity: GrabbableEntity) => void;
  onProjectileHitTruck?: (pos: THREE.Vector3, damageBounce: number) => void;
  onProjectileThrown?: (localLabel: string) => void;
  onAttackPlayer?: (damage: number, attackerLabel: string, pos: THREE.Vector3) => void;
  onCouncilReportStarted?: (witnessLabel: string, pos: THREE.Vector3) => void;
  onCouncilReportCompleted?: (fineAmount: number, witnessLabel: string, pos: THREE.Vector3) => void;
  onCouncilReportCancelled?: (reason: 'punched' | 'hit' | 'grabbed' | 'bribed', witnessLabel: string) => void;
  onOfficerKnockedOut?: (entityId: string, pos: THREE.Vector3) => void;
  onLocalPunched?: (entity: GrabbableEntity, damage: number, knockedOut: boolean, pos: THREE.Vector3) => void;
  onLocalRunOver?: (pos: THREE.Vector3, entity: GrabbableEntity, byTruck: boolean, impactSpeed: number) => void;
  onSecurityFireWeapon?: (
    origin: THREE.Vector3,
    targetPos: THREE.Vector3,
    weapon: 'rifle' | 'plasma' | 'rocket'
  ) => void;
}

export interface SpawnAngryLocalOptions {
  label: string;
  quote: string;
  truckPos: THREE.Vector3;
  isPoliceOfficer?: boolean;
  houseIndex?: number;
}

type LocalAIState = 'idle' | 'annoyed' | 'grabbed' | 'tumbled' | 'hoppered' | 'dead';
type LocalRole = 'home' | 'sidewalk' | 'park' | 'shop';
type YardRoutine = 'stand' | 'water_garden' | 'check_mail' | 'grill_bbq' | 'stroll';
type DisturbanceReason = 'bin_tipped' | 'lawn_driven' | 'prop_stolen' | 'horn';
type HeadwearStyle =
  | 'sunhat'
  | 'beanie'
  | 'curlers'
  | 'bald'
  | 'cap'
  | 'police_cap'
  | 'tactical_helmet'
  | 'tinfoil'
  | 'mib_shades';
type ProjectileKind = 'rock' | 'brick' | 'bag' | 'slipper';

interface LocalPersona {
  name: string;
  houseIndex: number;
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hatColor: number;
  headwear: HeadwearStyle;
  isBathrobe: boolean;
  isHiVis: boolean;
  isPolice?: boolean;
  isMIB?: boolean;
  isBaseSecurity?: boolean;
  weaponKind?: 'rifle' | 'plasma';
  hasBinoculars?: boolean;
  isFenceConspiracy?: boolean;
  isLabCoat?: boolean;
}

interface AmbientTownLocalSpec {
  persona: LocalPersona;
  role: 'sidewalk' | 'park' | 'shop';
  walkSpeed: number;
  waypoints: Array<[number, number]>;
  pauseAtIndices?: number[];
  lookAtPoints?: Record<number, [number, number]>;
}

interface LocalVisualRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  wateringCan: THREE.Group;
  phoneMesh: THREE.Group;
  koHaloGroup: THREE.Group;
}

interface LocalAgent {
  id: string;
  persona: LocalPersona;
  role: LocalRole;
  entity: GrabbableEntity;
  rig: LocalVisualRig;
  state: LocalAIState;
  homeHouse: HousePlot;
  homeSpot: THREE.Vector3;
  mailSpot: THREE.Vector3;
  routine: YardRoutine;
  routineTimer: number;
  mailSubPhase: 'to_kerb' | 'checking' | 'returning';
  mailPauseTimer: number;
  walkSpeed: number;
  waypoints: THREE.Vector3[];
  pauseAtIndices?: Set<number>;
  lookAtPoints?: Map<number, THREE.Vector3>;
  waypointIndex: number;
  pauseTimer: number;
  angerTimer: number;
  angerLevel: number;
  annoyedElapsed: number;
  throwCooldown: number;
  throwWindup: number;
  throwFollowThrough: number;
  fireCooldown: number;
  fireAnimTimer: number;
  meleeCooldown: number;
  meleeSwingTimer: number;
  isDynamicSpawn: boolean;
  tumbleTimer: number;
  speechCooldown: number;
  panicSpeakTimer: number;
  animTime: number;
  yaw: number;
  prevPosX: number;
  prevPosZ: number;
  smoothedMovedSpeed: number;
  stuckTimer: number;
  activeBubble: SpeechBubbleSource | null;
  hp: number;
  maxHp: number;
  knockedOut: boolean;
  isDead: boolean;
  koTimer: number;
  mulchAnnoyCooldown: number;
  isReportingDump: boolean;
  reportTimer: number;
  reportDuration: number;
  pendingFineAmount: number;
  reportDumpPos: THREE.Vector3;
  reportLastWholeSec: number;
  isDistanceCulled: boolean;
  fireTimer: number;
  fireFlameGroup?: THREE.Group;
  fireTickAccum: number;
  fireZigzagTimer: number;
  fireRunYaw: number;
}

interface PooledProjectile {
  active: boolean;
  hitTruck: boolean;
  hitPlayer: boolean;
  throwerLabel: string;
  kind: ProjectileKind;
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

const MAX_ACTIVE_LOCALS = 30;
const MAX_PROJECTILES = 24;
const PROJECTILE_GRAVITY = 14.5;
const YARD_ROUTINES: readonly YardRoutine[] = [
  'stand',
  'water_garden',
  'check_mail',
  'grill_bbq',
  'stroll',
];

const LOCAL_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const PERSONAS: LocalPersona[] = [
  {
    name: 'Grumpy Bruce',
    houseIndex: 0,
    shirtColor: 0x3b6e8c,
    pantsColor: 0x2d3a4b,
    skinColor: 0xf4c29f,
    hatColor: 0xd4a373,
    headwear: 'sunhat',
    isBathrobe: true,
    isHiVis: false,
  },
  {
    name: 'Brenda in Curlers',
    houseIndex: 2,
    shirtColor: 0xe57a9b,
    pantsColor: 0xd96b8c,
    skinColor: 0xffd5b8,
    hatColor: 0xff8fab,
    headwear: 'curlers',
    isBathrobe: true,
    isHiVis: false,
  },
  {
    name: 'Hi-Vis Kev',
    houseIndex: 4,
    shirtColor: 0xd4ff00,
    pantsColor: 0x2b303a,
    skinColor: 0xe8b490,
    hatColor: 0x1d3557,
    headwear: 'cap',
    isBathrobe: false,
    isHiVis: true,
  },
  {
    name: 'Old Man Arthur',
    houseIndex: 6,
    shirtColor: 0x8d6e63,
    pantsColor: 0x4e4a47,
    skinColor: 0xf5cba7,
    hatColor: 0xdcdcdc,
    headwear: 'bald',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Nanna Marge',
    houseIndex: 8,
    shirtColor: 0x805ad5,
    pantsColor: 0x4c3f6e,
    skinColor: 0xfad3b8,
    hatColor: 0xf6ad55,
    headwear: 'sunhat',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Slipper Stan',
    houseIndex: 10,
    shirtColor: 0x2a9d8f,
    pantsColor: 0x264653,
    skinColor: 0xe5b18c,
    hatColor: 0xe63946,
    headwear: 'beanie',
    isBathrobe: true,
    isHiVis: false,
  },
  {
    name: 'Furious Fran',
    houseIndex: 11,
    shirtColor: 0xe76f51,
    pantsColor: 0x354f52,
    skinColor: 0xf7caa8,
    hatColor: 0x2b2d42,
    headwear: 'beanie',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Tradie Gaz',
    houseIndex: 13,
    shirtColor: 0xff7b00,
    pantsColor: 0x243447,
    skinColor: 0xe9b893,
    hatColor: 0x1b263b,
    headwear: 'cap',
    isBathrobe: false,
    isHiVis: true,
  },
  {
    name: 'Yoga Cheryl',
    houseIndex: 15,
    shirtColor: 0x14b8a6,
    pantsColor: 0x1e293b,
    skinColor: 0xf6c7a4,
    hatColor: 0xfde68a,
    headwear: 'sunhat',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Lawn-Proud Barry',
    houseIndex: 17,
    shirtColor: 0x38a169,
    pantsColor: 0x5c5346,
    skinColor: 0xf2c19d,
    hatColor: 0xd9d9d9,
    headwear: 'bald',
    isBathrobe: false,
    isHiVis: false,
  },
];

// 8 Ambient Town Locals: 3 Sidewalk Walkers, 3 Park Strollers, 2 Shop Patrons
const AMBIENT_TOWN_SPECS: AmbientTownLocalSpec[] = [
  // --- 3 Sidewalk Walkers (concrete footpaths around Central Ave, Mid St, East Ave) ---
  {
    persona: {
      name: 'Jogger Jaz',
      houseIndex: -1,
      shirtColor: 0xec4899,
      pantsColor: 0x1e293b,
      skinColor: 0xf4c29f,
      hatColor: 0xfef08a,
      headwear: 'cap',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'sidewalk',
    walkSpeed: 2.05,
    // Central Ave west footpath (-7.2) & Mid St north footpath (-7.2) looping the NW block smoothly
    waypoints: [
      [-7.2, -62],
      [-7.2, -7.2],
      [-64, -7.2],
      [-64, -64],
    ],
    pauseAtIndices: [1, 3],
  },
  {
    persona: {
      name: 'Power-Walk Pete',
      houseIndex: -1,
      shirtColor: 0x0ea5e9,
      pantsColor: 0x334155,
      skinColor: 0xe8b490,
      hatColor: 0xf97316,
      headwear: 'cap',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'sidewalk',
    walkSpeed: 1.75,
    // Central Ave east footpath (+7.2), Mid St south footpath (+7.2), & East Ave inner footpath (+68.8)
    waypoints: [
      [7.2, 64],
      [7.2, 7.2],
      [68.8, 7.2],
      [68.8, 64],
    ],
    pauseAtIndices: [1, 2],
  },
  {
    persona: {
      name: 'Strolling Sue',
      houseIndex: -1,
      shirtColor: 0xa855f7,
      pantsColor: 0x3b2f5e,
      skinColor: 0xffd5b8,
      hatColor: 0xfde68a,
      headwear: 'sunhat',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'sidewalk',
    walkSpeed: 1.48,
    // East Ave outer concrete footpath (+82.7) turning smoothly onto South outer footpath (+82.7)
    waypoints: [
      [82.7, 56],
      [82.7, 4],
      [82.7, -56],
      [82.7, 4],
      [82.7, 82.7],
      [54, 82.7],
      [82.7, 82.7],
    ],
    pauseAtIndices: [1, 2, 5],
  },

  // --- 3 Park Strollers (NW Sunny Park cross paths x=-38 / z=-38, gazebo & duck pond) ---
  {
    persona: {
      name: 'Birdwatcher Bob',
      houseIndex: -1,
      shirtColor: 0x65a30d,
      pantsColor: 0x57534e,
      skinColor: 0xf5cba7,
      hatColor: 0xd4a373,
      headwear: 'sunhat',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'park',
    walkSpeed: 1.25,
    // North-South park cross path (x=-38) circling the central gazebo at (-38, -38)
    waypoints: [
      [-38, -62],
      [-38, -44.2],
      [-32.2, -38],
      [-38, -31.8],
      [-43.8, -38],
      [-38, -44.2],
    ],
    pauseAtIndices: [0, 2, 4],
    lookAtPoints: {
      2: [-38, -38],
      4: [-38, -38],
    },
  },
  {
    persona: {
      name: 'Duck-Feeder Dot',
      houseIndex: -1,
      shirtColor: 0xf59e0b,
      pantsColor: 0x475569,
      skinColor: 0xfbd3b6,
      hatColor: 0xf9a8d4,
      headwear: 'curlers',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'park',
    walkSpeed: 1.2,
    // South park path (x=-38) to the Duck Pond rim around (-22, -21), pausing to watch the ducks!
    waypoints: [
      [-38, -12],
      [-38, -31.2],
      [-31.6, -28.8],
      [-22, -29.4],
      [-12.4, -21],
      [-22, -12.6],
      [-31.6, -16.8],
    ],
    pauseAtIndices: [3, 4, 5],
    lookAtPoints: {
      3: [-22, -21],
      4: [-22, -21],
      5: [-22, -21],
    },
  },
  {
    persona: {
      name: 'Tai-Chi Terry',
      houseIndex: -1,
      shirtColor: 0x14b8a6,
      pantsColor: 0x1f2937,
      skinColor: 0xf2c19d,
      hatColor: 0xe2e8f0,
      headwear: 'bald',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'park',
    walkSpeed: 1.22,
    // East-West park cross path (z=-38) gliding around the gazebo plaza
    waypoints: [
      [-62, -38],
      [-44.2, -38],
      [-38, -44.2],
      [-31.8, -38],
      [-14, -38],
      [-31.8, -38],
      [-38, -31.8],
      [-44.2, -38],
    ],
    pauseAtIndices: [1, 4, 6],
    lookAtPoints: {
      1: [-38, -38],
      6: [-38, -38],
    },
  },

  // --- 2 Business / Shop Patrons (SW Corner Shops Plaza: BIN MART, SUNNY CAFE, SUBURB SERVO) ---
  {
    persona: {
      name: 'Latte Laura',
      houseIndex: -1,
      shirtColor: 0xe11d48,
      pantsColor: 0x1e293b,
      skinColor: 0xffd5b8,
      hatColor: 0xfbbf24,
      headwear: 'beanie',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'shop',
    walkSpeed: 1.32,
    // Strolls between BIN MART (-50, 23.3), SUNNY CAFE (-38, 23.3), and shop forecourt
    waypoints: [
      [-49.5, 23.3],
      [-39.2, 23.3],
      [-39.0, 26.2],
      [-46.5, 26.2],
    ],
    pauseAtIndices: [0, 1, 2],
    lookAtPoints: {
      0: [-50, 21.5],
      1: [-38, 21.5],
      2: [-35, 26.2],
    },
  },
  {
    persona: {
      name: 'Pie-Lover Paul',
      houseIndex: -1,
      shirtColor: 0x2563eb,
      pantsColor: 0x334155,
      skinColor: 0xe9b893,
      hatColor: 0x1e3a5f,
      headwear: 'cap',
      isBathrobe: false,
      isHiVis: false,
    },
    role: 'shop',
    walkSpeed: 1.3,
    // Strolls between SUBURB SERVO (-26, 23.3), SUNNY CAFE (-36.5, 23.3), and forecourt chat spot
    waypoints: [
      [-26.2, 23.3],
      [-36.2, 23.3],
      [-35.8, 26.2],
      [-28.0, 26.2],
    ],
    pauseAtIndices: [0, 1, 2],
    lookAtPoints: {
      0: [-26, 21.5],
      1: [-38, 21.5],
      2: [-39, 26.2],
    },
  },
];

const QUOTES_BY_REASON: Record<DisturbanceReason, string[]> = {
  bin_tipped: [
    'HEY! MY BIN!',
    'PICK THAT RUBBISH UP!',
    'YOU KNOCKED ME WHEELIE OVER!',
    'BLOODY COUNCIL!',
  ],
  lawn_driven: [
    'GET OFF MY LAWN!',
    'WATCH THE PETUNIAS!',
    'ME PRIZE BUFFALO GRASS!',
    'OI! THAT IS NOT A ROAD!',
  ],
  prop_stolen: [
    'BRING BACK MY GNOME!',
    'OI! GIVE THAT BACK!',
    'STOP THIEF!',
    'MY FRONT YARD!',
  ],
  horn: [
    'QUIET WITH THAT HORN!',
    'SOME OF US ARE NAPPING!',
    'BLOODY RACKET!',
    'TURN IT DOWN!',
  ],
};

const QUOTES_ANNOYED_GENERIC = [
  'BLOODY COUNCIL!',
  'I PAY MY RATES!',
  "I'M WRITING TO THE MAYOR!",
  'YOU MENACE!',
];

const QUOTES_MULCH_SPRAY = [
  'HEY! WOODCHIPS IN MY COFFEE!',
  'STOP SPRAYING MULCH ON ME!',
  "OI! MY HAIR'S FULL OF SAWDUST!",
  'WATCH THE CHIPPER CHUTE, MATE!',
];

const QUOTES_PANIC = [
  'OI! PUT ME DOWN!',
  "I'M CALLING THE COUNCIL!",
  'MY SLIPPERS!',
  'UNHAND ME YOU MENACE!',
  "THIS ISN'T RECYCLING!",
];

const QUOTES_YEET = [
  'WHOAAAA! MY SLIPPERS!',
  "I'M SUING THE COUNCIL!",
  'MY HIIIIP!',
];

const QUOTES_HOPPERED = [
  'NOT THE COMPACTOR!',
  "YOU'LL HEAR FROM MY LAWYER!",
  'I PAY MY RATES FOR THIS?!',
];

const QUOTES_THROW = [
  'COP THIS!',
  'TAKE YOUR RUBBISH BACK!',
  'EAT BRICK!',
  'HAVE A SHOE!',
];

const QUOTES_POLICE_THROW = [
  'STOP THE TRUCK NOW!',
  'PULL OVER, MENACE!',
  'COP THIS CITATION!',
];

const QUOTES_MELEE_LOCAL = [
  'TAKE THAT, MENACE!',
  'COP A KNUCKLE SANDWICH!',
  'STAY OFF MY STREET!',
];

const QUOTES_MELEE_POLICE = [
  'STOP RESISTING!',
  'UNDER ARREST, MENACE!',
  'FREEZE, GARBO!',
];

const QUOTES_LOST_PLAYER = [
  "WHERE'D THEY GO?!",
  'COME OUT, COWARD!',
  'MUST HAVE DUCKED BEHIND A BUSH...',
];

const QUOTES_SHORE_POLICE = [
  'GET BACK TO SHORE RIGHT NOW!',
  "YOU CAN'T SWIM FOREVER, GARBO!",
  'COME OUT OF THE WATER, MENACE!',
];

const QUOTES_SHORE_LOCAL = [
  'GET BACK HERE, YOU COWARD!',
  'SWIMMING AWAY, EH?!',
  'COME BACK TO THE BEACH!',
];

const QUOTES_MIB_DEPLOY = [
  'LOOK RIGHT AT THE RED LIGHT, CITIZEN!',
  'NOTHING TO SEE HERE!',
  'CLASSIFIED MEMORY WIPE IN PROGRESS!',
];

const QUOTES_MIB_THROW = [
  'LOOK RIGHT AT THE RED LIGHT, CITIZEN!',
  'NOTHING TO SEE HERE!',
  'CLASSIFIED MEMORY WIPE IN PROGRESS!',
];

const QUOTES_MIB_MELEE = [
  'LOOK RIGHT AT THE RED LIGHT, CITIZEN!',
  'CLASSIFIED MEMORY WIPE IN PROGRESS!',
  'NOTHING TO SEE HERE!',
];

const QUOTES_MIB_ANNOYED = [
  'NOTHING TO SEE HERE!',
  'LOOK RIGHT AT THE RED LIGHT, CITIZEN!',
  'CLASSIFIED MEMORY WIPE IN PROGRESS!',
  'THAT WAS JUST SWAMP GAS, CITIZEN!',
];

const QUOTES_AREA51_LOCAL = [
  'I HAVE LEVEL-9 CLEARANCE!',
  'KEEP YOUR CLAW OFF MY TINFOIL HAT!',
  'CALLING THE PENTAGON!',
  'THIS SECTOR IS TOP SECRET!',
  'MY ALIEN SIGNALS ARE SCRAMBLED!',
];

const QUOTES_AREA51_SECURITY_FIRE = [
  'OPEN FIRE! CONTAIN THE BIN TRUCK!',
  'DEPLOYING PLASMA RIFLES!',
  'AUTHORIZED LETHAL FORCE!',
];

const QUOTES_FENCE_CONSPIRACY = [
  'I SAW A SAUCER!',
  "THEY'RE HIDING BLACK HOLES IN THERE!",
  'LOOK AT HANGAR 18 THROUGH THESE BINOCULARS!',
  'THE TRUTH IS BEHIND THAT FENCE!',
];

const AREA51_PERSONAS: LocalPersona[] = [
  {
    name: 'Sergeant Gripe',
    houseIndex: 0,
    shirtColor: 0x4b5b38,
    pantsColor: 0x3b482c,
    skinColor: 0xf4c29f,
    hatColor: 0x3f4e2e,
    headwear: 'cap',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Dr. Redacted',
    houseIndex: 2,
    shirtColor: 0xf1f5f9,
    pantsColor: 0x334155,
    skinColor: 0xffd5b8,
    hatColor: 0xd0d4d8,
    headwear: 'bald',
    isBathrobe: false,
    isHiVis: false,
    isLabCoat: true,
  },
  {
    name: 'Tinfoil Trev',
    houseIndex: 4,
    shirtColor: 0x8b6f47,
    pantsColor: 0x2b303a,
    skinColor: 0xe8b490,
    hatColor: 0xdce4ee,
    headwear: 'tinfoil',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Corporal Grump',
    houseIndex: 6,
    shirtColor: 0x556340,
    pantsColor: 0x3b482c,
    skinColor: 0xf5cba7,
    hatColor: 0x465434,
    headwear: 'cap',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Prof. Probe',
    houseIndex: 8,
    shirtColor: 0xf8fafc,
    pantsColor: 0x1e293b,
    skinColor: 0xfad3b8,
    hatColor: 0x475569,
    headwear: 'beanie',
    isBathrobe: false,
    isHiVis: false,
    isLabCoat: true,
  },
  {
    name: 'Truth-Seeker Terry',
    houseIndex: 10,
    shirtColor: 0x2a9d8f,
    pantsColor: 0x264653,
    skinColor: 0xe5b18c,
    hatColor: 0xdce4ee,
    headwear: 'tinfoil',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Major Nitpick',
    houseIndex: 11,
    shirtColor: 0x465434,
    pantsColor: 0x364227,
    skinColor: 0xf7caa8,
    hatColor: 0x3a472a,
    headwear: 'cap',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Lab Tech Lenny',
    houseIndex: 13,
    shirtColor: 0xf1f5f9,
    pantsColor: 0x243447,
    skinColor: 0xe9b893,
    hatColor: 0x64748b,
    headwear: 'bald',
    isBathrobe: false,
    isHiVis: false,
    isLabCoat: true,
  },
  {
    name: 'Roswell Ron',
    houseIndex: 15,
    shirtColor: 0x6b7280,
    pantsColor: 0x1e293b,
    skinColor: 0xf6c7a4,
    hatColor: 0xdce4ee,
    headwear: 'tinfoil',
    isBathrobe: false,
    isHiVis: false,
  },
  {
    name: 'Private Moan',
    houseIndex: 17,
    shirtColor: 0x526040,
    pantsColor: 0x3d492e,
    skinColor: 0xf2c19d,
    hatColor: 0x435133,
    headwear: 'cap',
    isBathrobe: false,
    isHiVis: false,
  },
];

const DYNAMIC_SHIRT_COLORS = [0x3b82f6, 0xef4444, 0x10b981, 0xf59e0b, 0x8b5cf6, 0xec4899];
const DYNAMIC_PANTS_COLORS = [0x1f2937, 0x334155, 0x3f3f46, 0x1e3a5f];
const DYNAMIC_SKIN_COLORS = [0xf4c29f, 0xffd5b8, 0xe8b490, 0xc68642, 0xf7caa8];
const DYNAMIC_HEADWEAR: HeadwearStyle[] = ['cap', 'beanie', 'sunhat', 'bald'];

const QUOTES_ON_FIRE: readonly string[] = [
  "I'M ON FIRE!! AHHH!!",
  'STOP DROP AND ROLL!!',
  'MY PANTS ARE MELTING!!',
  'HOT!! HOT!! TOO HOT!!',
];

const SHARED_FLAME_OUTER_GEO = new THREE.ConeGeometry(0.24, 0.76, 5);
const SHARED_FLAME_MID_GEO = new THREE.ConeGeometry(0.18, 0.58, 5);
const SHARED_FLAME_INNER_GEO = new THREE.ConeGeometry(0.12, 0.44, 5);
const SHARED_FLAME_OUTER_MAT = new THREE.MeshBasicMaterial({
  color: 0xff5500,
  transparent: true,
  opacity: 0.88,
});
const SHARED_FLAME_MID_MAT = new THREE.MeshBasicMaterial({
  color: 0xff9900,
  transparent: true,
  opacity: 0.92,
});
const SHARED_FLAME_INNER_MAT = new THREE.MeshBasicMaterial({
  color: 0xffe066,
  transparent: true,
  opacity: 0.96,
});

function createLocalFlameGroup(): THREE.Group {
  const group = new THREE.Group();
  group.position.set(0, 0.08, 0);

  const outer = new THREE.Mesh(SHARED_FLAME_OUTER_GEO, SHARED_FLAME_OUTER_MAT);
  outer.position.set(0, 0.28, 0);
  outer.castShadow = false;
  outer.receiveShadow = false;

  const mid = new THREE.Mesh(SHARED_FLAME_MID_GEO, SHARED_FLAME_MID_MAT);
  mid.position.set(-0.12, 0.22, 0.11);
  mid.rotation.set(0.18, 0.4, 0.2);
  mid.castShadow = false;
  mid.receiveShadow = false;

  const inner = new THREE.Mesh(SHARED_FLAME_INNER_GEO, SHARED_FLAME_INNER_MAT);
  inner.position.set(0.11, 0.24, -0.09);
  inner.rotation.set(-0.15, -0.5, -0.18);
  inner.castShadow = false;
  inner.receiveShadow = false;

  group.add(outer, mid, inner);
  return group;
}

function flatMat(color: number, roughness = 0.82): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.04,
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

function createLocalMesh(persona: LocalPersona): LocalVisualRig {
  const root = new THREE.Group();

  const shirtMat = flatMat(persona.shirtColor, 0.85);
  const pantsMat = flatMat(persona.pantsColor, 0.88);
  const skinMat = flatMat(persona.skinColor, 0.78);
  const hatMat = flatMat(persona.hatColor, 0.78);
  const darkMat = flatMat(0x1f2228, 0.8);
  const slipperMat = flatMat(
    persona.isPolice ? 0x14171d : persona.isBathrobe ? 0xffb703 : 0x3a2e28,
    0.88
  );

  // Physics body center is at y = 0.85 (height = 1.70), so local feet sit at y = -0.85
  // Torso
  const torsoH = persona.isBathrobe || persona.isLabCoat ? 0.72 : 0.56;
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(
      0.24,
      persona.isBathrobe || persona.isLabCoat ? 0.29 : 0.23,
      torsoH,
      8
    ),
    shirtMat
  );
  torso.position.y = persona.isBathrobe || persona.isLabCoat ? -0.02 : 0.06;
  torso.castShadow = true;
  torso.receiveShadow = true;
  root.add(torso);

  // Men in Black jet-black suit, Lab Coat, Bathrobe sash, Hi-Vis reflective stripes, or Police uniform details
  if (persona.isMIB) {
    // Crisp white shirt V front + sleek black tie + subtle silver lapel pocket square
    const whiteShirtMat = flatMat(0xf8fafc, 0.72);
    const blackTieMat = flatMat(0x050608, 0.55);
    const silverTrimMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.22,
      metalness: 0.82,
      flatShading: true,
    });
    const shirtV = new THREE.Mesh(new THREE.ConeGeometry(0.115, 0.26, 4), whiteShirtMat);
    shirtV.rotation.x = Math.PI;
    shirtV.rotation.y = Math.PI * 0.25;
    shirtV.position.set(0, 0.21, 0.22);
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.3, 0.03), blackTieMat);
    tie.position.set(0, 0.13, 0.242);
    const pocketSquare = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.028, 0.025), silverTrimMat);
    pocketSquare.position.set(0.11, 0.16, 0.235);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.242, 0.242, 0.06, 8), blackTieMat);
    belt.position.y = -0.17;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.055, 0.035), silverTrimMat);
    buckle.position.set(0, -0.17, 0.242);
    root.add(shirtV, tie, pocketSquare, belt, buckle);
  } else if (persona.isBaseSecurity) {
    // Olive-black tactical Base Security armor vest, pouches & shoulder radio!
    const vestMat = flatMat(0x181c20, 0.72);
    const pouchMat = flatMat(0x3a4630, 0.78);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.46), vestMat);
    plate.position.set(0, 0.08, 0.01);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.258, 0.258, 0.08, 8), vestMat);
    belt.position.y = -0.16;
    const pouchL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.07), pouchMat);
    pouchL.position.set(-0.11, -0.04, 0.245);
    const pouchR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.07), pouchMat);
    pouchR.position.set(0.11, -0.04, 0.245);
    const patch = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.03), flatMat(0xfacc15, 0.5));
    patch.position.set(0.1, 0.18, 0.245);
    root.add(plate, belt, pouchL, pouchR, patch);
  } else if (persona.isPolice) {
    const badgeMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.28,
      metalness: 0.72,
      flatShading: true,
    });
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.03), badgeMat);
    badge.position.set(0.09, 0.16, 0.24);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.252, 0.252, 0.08, 8), darkMat);
    belt.position.y = -0.17;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 0.04), badgeMat);
    buckle.position.set(0, -0.17, 0.25);
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.28, 0.03), darkMat);
    tie.position.set(0, 0.11, 0.235);
    root.add(badge, belt, buckle, tie);
  } else if (persona.isLabCoat) {
    // Inner teal/blue shirt seam + Level-9 clearance ID lanyard badge + pocket pens
    const innerShirt = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.03), flatMat(0x2563eb, 0.78));
    innerShirt.position.set(0, 0.12, 0.245);
    const idBadge = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.03), flatMat(0x22c55e, 0.45));
    idBadge.position.set(0.11, 0.12, 0.252);
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.03), flatMat(0xe2e8f0, 0.8));
    pocket.position.set(-0.11, 0.13, 0.248);
    root.add(innerShirt, idBadge, pocket);
  } else if (persona.isBathrobe) {
    const sash = new THREE.Mesh(
      new THREE.CylinderGeometry(0.275, 0.285, 0.09, 8),
      flatMat(0xf8f9fa, 0.85)
    );
    sash.position.y = -0.04;
    root.add(sash);
  } else if (persona.isHiVis) {
    const stripeMat = flatMat(0xeef4f8, 0.65);
    const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.252, 0.248, 0.07, 8), stripeMat);
    band1.position.y = -0.04;
    const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.07, 8), stripeMat);
    band2.position.y = 0.14;
    root.add(band1, band2);
  }

  // Head group (faces +Z in local space!)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), skinMat);
  headGroup.add(head);

  // Grumpy face (+Z is forward)
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.08, 0.09), flatMat(0xe5989b, 0.7));
  nose.position.set(0, -0.01, 0.22);
  headGroup.add(nose);

  for (const ex of [-0.075, 0.075]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.03), darkMat);
    eye.position.set(ex, 0.04, 0.2);
    headGroup.add(eye);

    // Angled V-shaped angry eyebrows!
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.028, 0.04), darkMat);
    brow.position.set(ex, 0.095, 0.205);
    brow.rotation.z = ex < 0 ? -0.34 : 0.34;
    headGroup.add(brow);
  }

  // Grumpy frown
  const frown = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.03), darkMat);
  frown.position.set(0, -0.085, 0.2);
  headGroup.add(frown);

  // Headwear / Hair
  if (persona.headwear === 'sunhat') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.04, 10), hatMat);
    brim.position.y = 0.15;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.16, 10), hatMat);
    crown.position.y = 0.24;
    headGroup.add(brim, crown);
  } else if (persona.headwear === 'beanie') {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.23, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), hatMat);
    dome.position.y = 0.06;
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.065, 0), flatMat(0xffffff, 0.85));
    pom.position.y = 0.31;
    headGroup.add(dome, pom);
  } else if (persona.headwear === 'curlers') {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.225, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), flatMat(0xc9c9c9, 0.85));
    hair.position.y = 0.04;
    headGroup.add(hair);
    const curlerOffsets: [number, number, number][] = [
      [-0.16, 0.18, 0.08],
      [0.16, 0.18, 0.08],
      [0, 0.24, 0.06],
      [-0.18, 0.12, -0.08],
      [0.18, 0.12, -0.08],
    ];
    for (const [cx, cy, cz] of curlerOffsets) {
      const curler = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.11, 6), hatMat);
      curler.rotation.z = Math.PI / 2;
      curler.position.set(cx, cy, cz);
      headGroup.add(curler);
    }
  } else if (persona.headwear === 'cap') {
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.22, 0.14, 8), hatMat);
    crown.position.y = 0.17;
    const peak = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.035, 0.22), hatMat);
    peak.position.set(0, 0.13, 0.2);
    headGroup.add(crown, peak);
  } else if (persona.headwear === 'police_cap') {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.08, 10), flatMat(0xf1f5f9, 0.72));
    band.position.y = 0.16;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.22, 0.13, 10), hatMat);
    crown.position.y = 0.25;
    const peak = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.035, 0.22), darkMat);
    peak.position.set(0, 0.13, 0.21);
    peak.rotation.x = 0.12;
    const capBadge = new THREE.Mesh(
      new THREE.BoxGeometry(0.065, 0.065, 0.03),
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.28,
        metalness: 0.72,
        flatShading: true,
      })
    );
    capBadge.position.set(0, 0.22, 0.245);
    headGroup.add(band, crown, peak, capBadge);
  } else if (persona.headwear === 'mib_shades') {
    // Slicked-back dark MIB hair + sleek dark wrap-around sunglasses!
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.225, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.54),
      flatMat(0x111318, 0.6)
    );
    hair.position.y = 0.05;
    const shadesMat = new THREE.MeshStandardMaterial({
      color: 0x05070c,
      roughness: 0.1,
      metalness: 0.72,
      flatShading: true,
    });
    const shadesBar = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.095, 0.09), shadesMat);
    shadesBar.position.set(0, 0.045, 0.19);
    const leftTemple = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.24), shadesMat);
    leftTemple.position.set(-0.21, 0.055, 0.08);
    const rightTemple = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.24), shadesMat);
    rightTemple.position.set(0.21, 0.055, 0.08);
    headGroup.add(hair, shadesBar, leftTemple, rightTemple);
  } else if (persona.headwear === 'tactical_helmet') {
    // Olive-black tactical combat helmet with dark visor goggles & comms boom!
    const helmetMat = flatMat(0x283222, 0.62);
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1017,
      roughness: 0.14,
      metalness: 0.68,
      flatShading: true,
    });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.245, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
      helmetMat
    );
    dome.position.y = 0.05;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.252, 0.26, 0.055, 9), darkMat);
    rim.position.y = 0.11;
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.09), visorMat);
    goggles.position.set(0, 0.05, 0.195);
    const commsMic = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.18), darkMat);
    commsMic.position.set(-0.21, -0.02, 0.14);
    headGroup.add(dome, rim, goggles, commsMic);
  } else if (persona.headwear === 'tinfoil') {
    // Shiny crinkled metallic silver Tinfoil Conspiracy Hat!
    const foilMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.22,
      metalness: 0.86,
      flatShading: true,
    });
    const foilCone = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.34, 7), foilMat);
    foilCone.position.set(0, 0.29, -0.01);
    foilCone.rotation.z = 0.08;
    const foilBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.06, 7), foilMat);
    foilBrim.position.y = 0.14;
    const foilTip = new THREE.Mesh(new THREE.DodecahedronGeometry(0.05, 0), foilMat);
    foilTip.position.set(-0.02, 0.46, -0.01);
    headGroup.add(foilCone, foilBrim, foilTip);
  } else {
    // Bald shiny dome with grey side tufts
    const tuftMat = flatMat(0xd0d4d8, 0.85);
    for (const tx of [-0.21, 0.21]) {
      const tuft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.16), tuftMat);
      tuft.position.set(tx, 0.04, -0.02);
      headGroup.add(tuft);
    }
  }

  // Spinning dizzy star halo above head when knocked out (initially hidden)
  const koHaloGroup = new THREE.Group();
  koHaloGroup.position.set(0, 0.44, 0);
  const starMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xfacc15,
    emissiveIntensity: 0.75,
    roughness: 0.25,
    metalness: 0.15,
    flatShading: true,
  });
  for (let s = 0; s < 3; s++) {
    const angle = (s / 3) * Math.PI * 2;
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), starMat);
    star.position.set(Math.cos(angle) * 0.24, Math.sin(angle * 2) * 0.03, Math.sin(angle) * 0.24);
    koHaloGroup.add(star);
  }
  koHaloGroup.visible = false;
  headGroup.add(koHaloGroup);

  mergeStaticChildren(headGroup, {
    castShadow: false,
    receiveShadow: true,
    skip: (obj) => obj === koHaloGroup,
  });

  root.add(headGroup);

  // Arms (pivoted at shoulder)
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.31, 0.28, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.44, 0.13), shirtMat);
    sleeve.position.y = -0.2;
    const fist = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
    fist.position.y = -0.46;
    pivot.add(sleeve, fist);
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);

  // Dark binoculars for ambient Area 51 fence conspiracy nutters!
  if (persona.hasBinoculars) {
    const binos = new THREE.Group();
    const binoMat = flatMat(0x181c24, 0.55);
    const lensMat = flatMat(0x38bdf8, 0.25);
    binos.position.set(0.16, -0.44, 0.06);
    binos.rotation.set(Math.PI * 0.45, 0, 0);
    for (const bx of [-0.065, 0.065]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.05, 0.18, 8), binoMat);
      tube.position.set(bx, 0, 0);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.02, 8), lensMat);
      lens.position.set(bx, 0.092, 0);
      binos.add(tube, lens);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.065, 0.042), binoMat);
    binos.add(bridge);
    leftArmPivot.add(binos);
  }

  // Visible Assault Rifle or glowing cyan Plasma Energy Rifle for armed Area 51 security!
  if (persona.weaponKind === 'plasma') {
    const plasmaRifle = new THREE.Group();
    // Oriented along -Y so when rightArmPivot aims forward (rotation.x ≈ -PI/2), muzzle points straight +Z!
    plasmaRifle.position.set(-0.02, -0.46, 0.05);
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x151d28,
      roughness: 0.35,
      metalness: 0.62,
      flatShading: true,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x00f5ff,
      emissive: 0x00e5ff,
      emissiveIntensity: 1.9,
      roughness: 0.15,
      metalness: 0.2,
      flatShading: true,
    });
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.1), chassisMat);
    stock.position.set(0, 0.14, 0.01);
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.13), chassisMat);
    receiver.position.set(0, -0.1, 0.02);
    const coreCell = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.18, 0.07), cyanGlowMat);
    coreCell.position.set(0, -0.12, 0.04);
    const barrelUpper = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.36, 0.045), chassisMat);
    barrelUpper.position.set(0, -0.38, 0.05);
    const plasmaCoil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.32, 8),
      cyanGlowMat
    );
    plasmaCoil.position.set(0, -0.38, 0.0);
    const muzzleEmitter = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), cyanGlowMat);
    muzzleEmitter.position.set(0, -0.57, 0.02);
    plasmaRifle.add(stock, receiver, coreCell, barrelUpper, plasmaCoil, muzzleEmitter);
    rightArmPivot.add(plasmaRifle);
  } else if (persona.weaponKind === 'rifle') {
    const assaultRifle = new THREE.Group();
    // Oriented along -Y so when rightArmPivot aims forward (rotation.x ≈ -PI/2), muzzle points straight +Z!
    assaultRifle.position.set(-0.02, -0.46, 0.05);
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x20252d,
      roughness: 0.45,
      metalness: 0.55,
      flatShading: true,
    });
    const gripMat = flatMat(0x14171c, 0.8);
    const oliveGuardMat = flatMat(0x3a4630, 0.72);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.24, 0.11), gripMat);
    stock.position.set(0, 0.15, 0.01);
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.32, 0.1), gunmetalMat);
    receiver.position.set(0, -0.08, 0.02);
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.095), oliveGuardMat);
    handguard.position.set(0, -0.32, 0.02);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.024, 0.32, 7),
      gunmetalMat
    );
    barrel.position.set(0, -0.52, 0.025);
    const magazine = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.1, 0.17), gripMat);
    magazine.position.set(0, -0.14, -0.09);
    magazine.rotation.x = 0.22;
    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.11, 0.055), gripMat);
    optic.position.set(0, -0.06, 0.09);
    assaultRifle.add(stock, receiver, handguard, barrel, magazine, optic);
    rightArmPivot.add(assaultRifle);
  } else if (persona.isMIB) {
    // Tiny silver Neuralyzer pen with glowing red tip held by unarmed MIB Agents
    const neuralyzer = new THREE.Group();
    const silverMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.18,
      metalness: 0.9,
      flatShading: true,
    });
    const redTipMat = new THREE.MeshStandardMaterial({
      color: 0xff2233,
      emissive: 0xff1122,
      emissiveIntensity: 2.5,
      roughness: 0.15,
      metalness: 0.1,
      flatShading: true,
    });
    const penBody = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.22, 7), silverMat);
    const penTip = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 5), redTipMat);
    penTip.position.y = 0.12;
    neuralyzer.add(penBody, penTip);
    neuralyzer.position.set(0, -0.47, 0.11);
    neuralyzer.rotation.x = Math.PI * 0.45;
    rightArmPivot.add(neuralyzer);
  }

  // Sleek low-poly smartphone prop held in right hand when calling council (initially hidden)
  const phoneMesh = new THREE.Group();
  const phoneBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.145, 0.018),
    flatMat(0x161b22, 0.35)
  );
  const phoneScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.062, 0.12, 0.006),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.95,
      roughness: 0.15,
      metalness: 0.1,
      flatShading: true,
    })
  );
  phoneScreen.position.set(0, 0, -0.009);
  phoneMesh.add(phoneBody, phoneScreen);
  phoneMesh.position.set(-0.04, -0.49, 0.04);
  phoneMesh.rotation.set(0.25, 0.3, 0.12);
  phoneMesh.visible = false;
  mergeStaticChildren(phoneMesh, { castShadow: false, receiveShadow: false });
  rightArmPivot.add(phoneMesh);

  // Cute tiny low-poly blue watering can (toggled visible during 'water_garden' routine)
  const wateringCan = new THREE.Group();
  const canBlueMat = flatMat(0x2196f3, 0.55);
  const canTrimMat = flatMat(0x90e0ef, 0.45);
  const canBody = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.115, 0.21, 8), canBlueMat);
  const canSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.036, 0.22, 6), canBlueMat);
  canSpout.position.set(0, 0.04, 0.15);
  canSpout.rotation.x = Math.PI * 0.34;
  const canRose = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.022, 0.045, 7), canTrimMat);
  canRose.position.set(0, 0.11, 0.245);
  canRose.rotation.x = Math.PI * 0.34;
  const canHandleTop = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.16), canTrimMat);
  canHandleTop.position.set(0, 0.145, -0.02);
  const canHandleBack = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.03), canTrimMat);
  canHandleBack.position.set(0, 0.06, -0.1);
  wateringCan.add(canBody, canSpout, canRose, canHandleTop, canHandleBack);
  wateringCan.position.set(0, -0.5, 0.1);
  wateringCan.rotation.x = 0.42;
  wateringCan.visible = false;
  mergeStaticChildren(wateringCan, { castShadow: false, receiveShadow: true });
  rightArmPivot.add(wateringCan);

  mergeStaticChildren(leftArmPivot, { castShadow: false, receiveShadow: true });
  mergeStaticChildren(rightArmPivot, {
    castShadow: false,
    receiveShadow: true,
    skip: (obj) => obj === phoneMesh || obj === wateringCan,
  });

  root.add(leftArmPivot, rightArmPivot);

  // Legs (pivoted at hip)
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, -0.24, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.14), pantsMat);
    leg.position.y = -0.26;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.24), slipperMat);
    foot.position.set(0, -0.55, 0.05);
    pivot.add(leg, foot);
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  root.add(leftLegPivot, rightLegPivot);

  // Merge static torso/uniform meshes directly on root (single shadow caster per local!)
  mergeStaticChildren(root, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot ||
      obj === koHaloGroup ||
      obj === phoneMesh ||
      obj === wateringCan,
  });

  return {
    root,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    wateringCan,
    phoneMesh,
    koHaloGroup,
  };
}

function createProjectileMesh(kind: ProjectileKind): THREE.Object3D {
  if (kind === 'rock') {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), flatMat(0x7c8594, 0.92));
    rock.castShadow = false;
    return rock;
  }
  if (kind === 'brick') {
    const brick = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.13, 0.15), flatMat(0xb94a38, 0.88));
    brick.castShadow = false;
    return brick;
  }
  if (kind === 'bag') {
    const group = new THREE.Group();
    const bagMat = flatMat(0x232930, 0.76);
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 0), bagMat);
    body.scale.set(1.0, 1.15, 0.95);
    const knot = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.14, 6), flatMat(0x4a5568, 0.82));
    knot.position.y = 0.23;
    knot.rotation.x = Math.PI;
    group.add(body, knot);
    mergeStaticChildren(group, { castShadow: false, receiveShadow: true });
    return group;
  }
  // 'slipper'
  const group = new THREE.Group();
  const slipperMat = flatMat(0xffb703, 0.86);
  const sole = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.32), flatMat(0x523a28, 0.86));
  const upper = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.09, 0.19), slipperMat);
  upper.position.set(0, 0.06, 0.05);
  group.add(sole, upper);
  mergeStaticChildren(group, { castShadow: false, receiveShadow: true });
  return group;
}

const PROJECTILE_KINDS: readonly ProjectileKind[] = ['rock', 'brick', 'bag', 'slipper'];

export class LocalsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly isArea51: boolean;
  private readonly propMaterial: CANNON.Material;
  private readonly localWalkMaterial: CANNON.Material;
  private readonly callbacks: LocalsCallbacks;

  private readonly agents: LocalAgent[] = [];
  private readonly grabbables: GrabbableEntity[] = [];
  private readonly projectiles: PooledProjectile[] = [];
  private readonly lastTruckPos = new THREE.Vector3();
  private readonly estimatedTruckVel = new THREE.Vector3();
  private hasTruckSample = false;
  private elapsedTime = 0;
  private bubbleCounter = 0;
  private localCounter = 0;
  private area51SecurityCounter = 0;

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks?: LocalsCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.isArea51 = layout.neighborhoodId === 'area51';
    this.propMaterial = propMaterial;
    this.callbacks = callbacks ?? {};
    this.lastTruckPos.copy(layout.truckSpawnPos);

    // Dedicated zero-ground-friction walking material so ground friction never stalls walking locals
    this.localWalkMaterial = new CANNON.Material('local_walk');
    const groundBody = this.world.bodies.find(
      (b) => (b.collisionFilterGroup & COLLISION_GROUPS.GROUND) !== 0
    );
    const groundMat = groundBody?.material ?? this.world.defaultMaterial;
    if (groundMat) {
      this.world.addContactMaterial(
        new CANNON.ContactMaterial(groundMat, this.localWalkMaterial, {
          friction: 0.0,
          restitution: 0.05,
        })
      );
    }
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.propMaterial, this.localWalkMaterial, {
        friction: 0.12,
        restitution: 0.15,
      })
    );

    this.initProjectilePool();
    this.spawnLocals();
  }

  private initProjectilePool(): void {
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const kind = PROJECTILE_KINDS[i % PROJECTILE_KINDS.length];
      const mesh = createProjectileMesh(kind);
      mesh.visible = false;
      this.scene.add(mesh);
      this.projectiles.push({
        active: false,
        hitTruck: false,
        hitPlayer: false,
        throwerLabel: 'Angry Local',
        kind,
        mesh,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        age: 0,
        maxAge: 4.0,
      });
    }
  }

  private spawnLocals(): void {
    const homePersonas = this.isArea51 ? AREA51_PERSONAS : PERSONAS;

    // 1. Spawn home-yard suburban locals (or Area 51 barracks personnel / lab techs / tinfoil conspiracy buffs)
    if (this.layout.houses.length > 0) {
      for (let i = 0; i < homePersonas.length; i++) {
        const persona = homePersonas[i];
        const house = this.layout.houses[persona.houseIndex % this.layout.houses.length];
        const spawnPos = house.lawnCenter
          .clone()
          .addScaledVector(house.lotNormal, -0.8)
          .addScaledVector(house.streetTangent, 0.8);
        spawnPos.y = 0.86;

        // Face toward street initially
        const initialYaw = Math.atan2(-house.lotNormal.x, -house.lotNormal.z);
        this.createAgent(persona, house, spawnPos, initialYaw, false, {
          role: 'home',
          initialRoutine: YARD_ROUTINES[i % YARD_ROUTINES.length],
        });
      }
    }

    // 2. Spawn ambient town/base locals
    if (this.isArea51) {
      const fenceZ = this.layout.area51?.securityFenceZ ?? -40;
      const checkpointX = this.layout.area51?.checkpointPos?.x ?? 0;

      const baseSpecs: Array<{
        persona: LocalPersona;
        walkSpeed: number;
        waypoints: Array<[number, number]>;
        lookAtPoints?: Record<number, [number, number]>;
      }> = [
        {
          persona: {
            name: 'Patrol Corporal Mac',
            houseIndex: -1,
            shirtColor: 0x4b5b38,
            pantsColor: 0x3b482c,
            skinColor: 0xf4c29f,
            hatColor: 0x3d4c2d,
            headwear: 'cap',
            isBathrobe: false,
            isHiVis: false,
          },
          walkSpeed: 1.65,
          waypoints: [
            [-7.2, fenceZ - 36],
            [-7.2, fenceZ - 12],
            [-54, fenceZ - 12],
            [-7.2, fenceZ - 12],
          ],
        },
        {
          persona: {
            name: 'Dr. Geiger',
            houseIndex: -1,
            shirtColor: 0xf1f5f9,
            pantsColor: 0x334155,
            skinColor: 0xffd5b8,
            hatColor: 0xd0d4d8,
            headwear: 'bald',
            isBathrobe: false,
            isHiVis: false,
            isLabCoat: true,
          },
          walkSpeed: 1.4,
          waypoints: [
            [7.2, 54],
            [7.2, 7.2],
            [62, 7.2],
            [7.2, 7.2],
          ],
        },
        {
          persona: {
            name: 'Scientist Sylvia',
            houseIndex: -1,
            shirtColor: 0xf8fafc,
            pantsColor: 0x1e293b,
            skinColor: 0xf7caa8,
            hatColor: 0x475569,
            headwear: 'beanie',
            isBathrobe: false,
            isHiVis: false,
            isLabCoat: true,
          },
          walkSpeed: 1.38,
          waypoints: [
            [-68.8, fenceZ - 32],
            [-68.8, fenceZ - 10],
            [-40, fenceZ - 10],
            [-68.8, fenceZ - 10],
          ],
        },
        // 4 Ambient Conspiracy Nutters hanging out along the South side of securityFenceZ with tinfoil hats & binoculars!
        {
          persona: {
            name: 'Conspiracy Carl',
            houseIndex: -1,
            shirtColor: 0x8d7b54,
            pantsColor: 0x263238,
            skinColor: 0xe8b490,
            hatColor: 0xdce4ee,
            headwear: 'tinfoil',
            isBathrobe: false,
            isHiVis: false,
            hasBinoculars: true,
            isFenceConspiracy: true,
          },
          walkSpeed: 1.25,
          waypoints: [
            [checkpointX - 24, fenceZ + 6.4],
            [checkpointX - 18, fenceZ + 6.4],
            [checkpointX - 21, fenceZ + 8.6],
          ],
          lookAtPoints: {
            0: [checkpointX - 22, fenceZ - 18],
            1: [checkpointX - 18, fenceZ - 18],
            2: [checkpointX - 21, fenceZ - 18],
          },
        },
        {
          persona: {
            name: 'Tinfoil Tina',
            houseIndex: -1,
            shirtColor: 0x9c8b63,
            pantsColor: 0x334155,
            skinColor: 0xffd5b8,
            hatColor: 0xdce4ee,
            headwear: 'tinfoil',
            isBathrobe: false,
            isHiVis: false,
            hasBinoculars: true,
            isFenceConspiracy: true,
          },
          walkSpeed: 1.22,
          waypoints: [
            [checkpointX + 18, fenceZ + 6.6],
            [checkpointX + 24.5, fenceZ + 6.6],
            [checkpointX + 21, fenceZ + 8.8],
          ],
          lookAtPoints: {
            0: [checkpointX + 18, fenceZ - 18],
            1: [checkpointX + 24, fenceZ - 18],
            2: [checkpointX + 21, fenceZ - 18],
          },
        },
        {
          persona: {
            name: 'Saucer Sam',
            houseIndex: -1,
            shirtColor: 0x7c6a46,
            pantsColor: 0x2b303a,
            skinColor: 0xf4c29f,
            hatColor: 0xdce4ee,
            headwear: 'tinfoil',
            isBathrobe: false,
            isHiVis: false,
            hasBinoculars: true,
            isFenceConspiracy: true,
          },
          walkSpeed: 1.18,
          waypoints: [
            [-42, fenceZ + 7.2],
            [-34, fenceZ + 7.2],
            [-38, fenceZ + 9.4],
          ],
          lookAtPoints: {
            0: [-42, fenceZ - 20],
            1: [-34, fenceZ - 20],
            2: [-38, fenceZ - 20],
          },
        },
        {
          persona: {
            name: 'UFO Ursula',
            houseIndex: -1,
            shirtColor: 0x847451,
            pantsColor: 0x1e293b,
            skinColor: 0xf7caa8,
            hatColor: 0xdce4ee,
            headwear: 'tinfoil',
            isBathrobe: false,
            isHiVis: false,
            hasBinoculars: true,
            isFenceConspiracy: true,
          },
          walkSpeed: 1.2,
          waypoints: [
            [36, fenceZ + 7.5],
            [45, fenceZ + 7.5],
            [40.5, fenceZ + 9.8],
          ],
          lookAtPoints: {
            0: [36, fenceZ - 20],
            1: [45, fenceZ - 20],
            2: [40.5, fenceZ - 20],
          },
        },
      ];

      for (let i = 0; i < baseSpecs.length; i++) {
        const spec = baseSpecs[i];
        // Strictly keep all Earth ambient walkers on Earth (z > -180, never near the Alien Planet z < -300!)
        const waypoints = spec.waypoints.map(
          ([wx, wz]) => new THREE.Vector3(wx, 0.86, Math.max(-172, wz))
        );
        const startWp = waypoints[0];
        const nextWp = waypoints[1 % waypoints.length];
        const spawnPos = startWp.clone();
        const initialYaw = Math.atan2(nextWp.x - startWp.x, nextWp.z - startWp.z);
        const nearestHouse = this.findNearestHouse(spawnPos);
        let lookAtPoints: Map<number, THREE.Vector3> | undefined;
        if (spec.lookAtPoints) {
          lookAtPoints = new Map<number, THREE.Vector3>();
          for (const [key, coords] of Object.entries(spec.lookAtPoints)) {
            lookAtPoints.set(Number(key), new THREE.Vector3(coords[0], 0.86, coords[1]));
          }
        }
        this.createAgent(spec.persona, nearestHouse, spawnPos, initialYaw, false, {
          role: 'sidewalk',
          customWaypoints: waypoints,
          walkSpeed: spec.walkSpeed,
          pauseAtIndices: spec.persona.isFenceConspiracy
            ? new Set<number>([0, 1, 2])
            : new Set<number>([0, 2]),
          lookAtPoints,
        });
      }
      return;
    }

    for (let i = 0; i < AMBIENT_TOWN_SPECS.length; i++) {
      const spec = AMBIENT_TOWN_SPECS[i];
      const waypoints = spec.waypoints.map(([wx, wz]) => new THREE.Vector3(wx, 0.86, wz));
      const startWp = waypoints[0];
      const nextWp = waypoints[1 % waypoints.length];
      const spawnPos = startWp.clone();
      const initialYaw = Math.atan2(nextWp.x - startWp.x, nextWp.z - startWp.z);
      const nearestHouse = this.findNearestHouse(spawnPos);

      const pauseAtIndices = spec.pauseAtIndices ? new Set<number>(spec.pauseAtIndices) : undefined;
      let lookAtPoints: Map<number, THREE.Vector3> | undefined;
      if (spec.lookAtPoints) {
        lookAtPoints = new Map<number, THREE.Vector3>();
        for (const [key, coords] of Object.entries(spec.lookAtPoints)) {
          lookAtPoints.set(Number(key), new THREE.Vector3(coords[0], 0.86, coords[1]));
        }
      }

      this.createAgent(spec.persona, nearestHouse, spawnPos, initialYaw, false, {
        role: spec.role,
        customWaypoints: waypoints,
        walkSpeed: spec.walkSpeed,
        pauseAtIndices,
        lookAtPoints,
      });
    }
  }

  private createAgent(
    persona: LocalPersona,
    house: HousePlot,
    spawnPos: THREE.Vector3,
    initialYaw: number,
    isDynamicSpawn: boolean,
    config?: {
      role?: LocalRole;
      initialRoutine?: YardRoutine;
      customWaypoints?: THREE.Vector3[];
      walkSpeed?: number;
      pauseAtIndices?: Set<number>;
      lookAtPoints?: Map<number, THREE.Vector3>;
    }
  ): LocalAgent {
    const idx = this.localCounter++;
    const role: LocalRole = config?.role ?? 'home';
    const rig = createLocalMesh(persona);
    rig.root.position.copy(spawnPos);
    rig.root.rotation.y = initialYaw;
    this.scene.add(rig.root);

    const body = new CANNON.Body({
      mass: 65,
      material: this.localWalkMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.3, 0.85, 0.24)),
      position: new CANNON.Vec3(spawnPos.x, spawnPos.y, spawnPos.z),
      linearDamping: 0.08,
      angularDamping: 0.4,
      allowSleep: false,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: LOCAL_COLLISION_MASK,
    });
    body.angularFactor.set(0, 1, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), initialYaw);
    this.world.addBody(body);

    const isPolice = Boolean(persona.isPolice);
    const id = isPolice ? `police_officer_${idx}` : `local_${idx}`;

    const homeSpot = spawnPos.clone();
    const mailSpot = house.kerbPos
      .clone()
      .addScaledVector(house.lotNormal, 1.85)
      .addScaledVector(house.streetTangent, 1.35);
    mailSpot.y = 0.86;

    const waypoints: THREE.Vector3[] = config?.customWaypoints ?? [
      house.lawnCenter.clone().addScaledVector(house.streetTangent, -2.0),
      house.lawnCenter
        .clone()
        .addScaledVector(house.lotNormal, -2.2)
        .addScaledVector(house.streetTangent, 0.6),
      house.drivewayPos.clone().addScaledVector(house.lotNormal, 1.3),
    ];

    const entity: GrabbableEntity = {
      id,
      kind: isPolice ? 'police_officer' : 'local',
      label: persona.name,
      body,
      mesh: rig.root,
      mass: 65,
      hopperFillValue: isPolice ? 20 : 18,
      cashValue: isPolice ? 75 : 0,
      menaceValue: isPolice ? 40 : 25,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: role === 'home' ? house.index : -1,
      grabOffsetY: 0.1,
    };

    const initialRoutine: YardRoutine = config?.initialRoutine ?? 'stand';
    const maxHp = isPolice ? 110 : 80;

    const agent: LocalAgent = {
      id,
      persona,
      role,
      entity,
      rig,
      state: 'idle',
      homeHouse: house,
      homeSpot,
      mailSpot,
      routine: initialRoutine,
      routineTimer: 4.0 + Math.random() * 5.0,
      mailSubPhase: 'to_kerb',
      mailPauseTimer: 2.2,
      walkSpeed: config?.walkSpeed ?? 1.45,
      waypoints,
      pauseAtIndices: config?.pauseAtIndices,
      lookAtPoints: config?.lookAtPoints,
      waypointIndex: role === 'home' ? idx % waypoints.length : 1 % waypoints.length,
      pauseTimer: role === 'home' ? 1.0 + (idx % 3) * 0.7 : 0.4 + (idx % 3) * 0.6,
      angerTimer: 0,
      angerLevel: 0,
      annoyedElapsed: 0,
      throwCooldown: 1.8 + Math.random() * 1.5,
      throwWindup: 0,
      throwFollowThrough: 0,
      fireCooldown: 1.0 + Math.random() * 0.8,
      fireAnimTimer: 0,
      meleeCooldown: 0,
      meleeSwingTimer: 0,
      isDynamicSpawn,
      tumbleTimer: 0,
      speechCooldown: 0,
      panicSpeakTimer: 0,
      animTime: idx * 1.3,
      yaw: initialYaw,
      prevPosX: spawnPos.x,
      prevPosZ: spawnPos.z,
      smoothedMovedSpeed: 0,
      stuckTimer: 0,
      activeBubble: null,
      hp: maxHp,
      maxHp,
      knockedOut: false,
      isDead: false,
      koTimer: 0,
      mulchAnnoyCooldown: 0,
      isReportingDump: false,
      reportTimer: 0,
      reportDuration: 6.5,
      pendingFineAmount: 0,
      reportDumpPos: new THREE.Vector3(),
      reportLastWholeSec: 7,
      isDistanceCulled: false,
      fireTimer: 0,
      fireFlameGroup: undefined,
      fireTickAccum: 0,
      fireZigzagTimer: 0,
      fireRunYaw: initialYaw,
    };

    // Ragdoll tumble if bumped hard by the truck or traffic vehicle!
    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (
        this.isPermanentlyDead(agent) ||
        agent.state === 'dead' ||
        agent.state === 'grabbed' ||
        agent.state === 'hoppered'
      ) {
        return;
      }
      const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
      const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
      if (!hitByTruck && !hitByVehicle) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      const tumbleThreshold = agent.isReportingDump ? 2.0 : 3.2;
      if (impact > tumbleThreshold) {
        const wasAlreadyTumbled = agent.state === 'tumbled' && agent.tumbleTimer < 0.45;
        if (agent.isReportingDump) {
          this.cancelWitnessReport(agent, 'hit');
        }
        agent.state = 'tumbled';
        agent.tumbleTimer = 0;
        agent.throwWindup = 0;
        agent.angerLevel = Math.min(100, agent.angerLevel + 45);
        body.material = this.propMaterial;
        body.linearDamping = 0.35;
        body.wakeUp();
        body.angularFactor.set(1, 1, 1);
        if (!wasAlreadyTumbled) {
          this.callbacks.onLocalRunOver?.(
            new THREE.Vector3(body.position.x, Math.max(0.4, body.position.y), body.position.z),
            entity,
            hitByTruck,
            impact
          );
        }
        if (!agent.knockedOut) {
          this.speak(agent, pickRandom(QUOTES_YEET), 'panic', true, 2.8, true);
        }
      } else if (
        hitByTruck &&
        !agent.knockedOut &&
        !agent.isReportingDump &&
        agent.state === 'idle' &&
        (this.elapsedTime >= 5.0 || impact > 1.2)
      ) {
        agent.state = 'annoyed';
        agent.angerTimer = 12;
        agent.angerLevel = Math.min(100, Math.max(agent.angerLevel + 45, 50));
        agent.annoyedElapsed = 0;
        this.speak(
          agent,
          persona.isMIB
            ? pickRandom(QUOTES_MIB_ANNOYED)
            : isPolice
              ? 'HEY! WATCH THE UNIFORM!'
              : this.isArea51
                ? pickRandom(QUOTES_AREA51_LOCAL)
                : 'OI! WATCH WHERE YOU ARE GOING!',
          isPolice ? 'police' : 'annoyed',
          false,
          3.0,
          false
        );
      }
    });

    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      agent.state = 'grabbed';
      agent.throwWindup = 0;
      if (agent.isReportingDump) {
        this.cancelWitnessReport(agent, 'grabbed');
      }
      body.material = this.propMaterial;
      body.linearDamping = 0.28;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      if (this.isPermanentlyDead(agent)) {
        this.markPermanentlyDead(agent);
      } else {
        agent.angerLevel = 100;
        agent.panicSpeakTimer = 2.1;
        if (!agent.knockedOut) {
          this.speak(
            agent,
            persona.isMIB
              ? 'UNHAND A CLASSIFIED AGENT!'
              : isPolice
                ? 'UNHAND AN OFFICER OF THE LAW!'
                : this.isArea51
                  ? 'KEEP YOUR CLAW OFF MY TINFOIL HAT!'
                  : pickRandom(QUOTES_PANIC),
            'panic',
            true,
            2.6,
            true
          );
        }
      }
      this.callbacks.onLocalGrabbed?.(entity);
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      const ejectedFromHopper = Boolean(entity.mesh.userData.ejectedFromHopper);
      if (agent.state === 'hoppered' && !ejectedFromHopper && entity.isInHopper) return;
      entity.mesh.userData.ejectedFromHopper = false;
      entity.isInHopper = false;
      body.type = CANNON.Body.DYNAMIC;
      body.material = this.propMaterial;
      body.linearDamping = 0.35;
      body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
      body.collisionFilterMask = LOCAL_COLLISION_MASK;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      if (this.isPermanentlyDead(agent)) {
        this.markPermanentlyDead(agent);
        agent.state = 'dead';
        agent.tumbleTimer = 0;
        return;
      }
      agent.state = 'tumbled';
      agent.tumbleTimer = 0;
      if (wasYeeted && !agent.knockedOut) {
        this.speak(agent, pickRandom(QUOTES_YEET), 'panic', true, 2.8, true);
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      agent.state = 'hoppered';
      agent.throwWindup = 0;
      if (agent.isReportingDump) {
        this.cancelWitnessReport(agent, 'grabbed');
      }
      if (this.isPermanentlyDead(agent)) {
        this.markPermanentlyDead(agent);
      } else if (!agent.knockedOut) {
        this.speak(
          agent,
          persona.isMIB
            ? 'AGENT K! REQUESTING NEURALYZER EXTRACTION FROM HOPPER!'
            : isPolice
              ? 'CALLING FOR BACKUP FROM THE HOPPER!'
              : this.isArea51
                ? 'CALLING THE PENTAGON FROM THIS HOPPER!'
                : pickRandom(QUOTES_HOPPERED),
          isPolice ? 'police' : 'furious',
          true,
          4.2,
          true
        );
      }
      this.callbacks.onLocalHoppered?.(entity);
    };

    this.agents.push(agent);
    this.grabbables.push(entity);
    return agent;
  }

  private evictOldestLocalIfAtCap(): void {
    if (this.agents.length < MAX_ACTIVE_LOCALS) return;

    // Prefer evicting an older dynamic spawn that isn't currently grabbed/hoppered,
    // otherwise fall back to the oldest non-grabbed agent.
    let evictIndex = -1;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.isDynamicSpawn && a.state !== 'grabbed' && a.state !== 'hoppered') {
        evictIndex = i;
        break;
      }
    }
    if (evictIndex === -1) {
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (a.state !== 'grabbed') {
          evictIndex = i;
          break;
        }
      }
    }
    if (evictIndex === -1) return;

    const [evicted] = this.agents.splice(evictIndex, 1);
    evicted.entity.isInHopper = true;
    evicted.entity.mesh.visible = false;
    this.scene.remove(evicted.rig.root);
    this.world.removeBody(evicted.entity.body);

    const gIdx = this.grabbables.indexOf(evicted.entity);
    if (gIdx !== -1) {
      this.grabbables.splice(gIdx, 1);
    }
  }

  private findNearestHouse(pos: THREE.Vector3): HousePlot {
    let best = this.layout.houses[0];
    let bestDistSq = Infinity;
    for (let i = 0; i < this.layout.houses.length; i++) {
      const h = this.layout.houses[i];
      const dx = h.housePos.x - pos.x;
      const dz = h.housePos.z - pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = h;
      }
    }
    return best;
  }

  public spawnAngryLocal(
    pos: THREE.Vector3,
    options: SpawnAngryLocalOptions
  ): GrabbableEntity {
    this.evictOldestLocalIfAtCap();

    const isPolice = Boolean(options.isPoliceOfficer);
    const isArea51Security = isPolice && this.isArea51;
    const isBaseTrooper = isArea51Security && this.area51SecurityCounter++ % 2 === 1;
    const isMIB = isArea51Security && !isBaseTrooper;
    const resolvedLabel = isBaseTrooper
      ? 'Base Security Trooper'
      : isMIB
        ? 'Agent M.I.B.'
        : options.label;
    const house =
      options.houseIndex !== undefined &&
      options.houseIndex >= 0 &&
      options.houseIndex < this.layout.houses.length
        ? this.layout.houses[options.houseIndex]
        : this.findNearestHouse(pos);

    let persona: LocalPersona;
    if (isMIB) {
      persona = {
        name: resolvedLabel,
        houseIndex: house.index,
        shirtColor: 0x0d0f14,
        pantsColor: 0x090b0f,
        skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
        hatColor: 0x0a0c10,
        headwear: 'mib_shades',
        isBathrobe: false,
        isHiVis: false,
        isPolice: true,
        isMIB: true,
        weaponKind: 'plasma',
      };
    } else if (isBaseTrooper) {
      persona = {
        name: resolvedLabel,
        houseIndex: house.index,
        shirtColor: 0x2f3b28,
        pantsColor: 0x1b2024,
        skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
        hatColor: 0x252e20,
        headwear: 'tactical_helmet',
        isBathrobe: false,
        isHiVis: false,
        isPolice: true,
        isBaseSecurity: true,
        weaponKind: 'rifle',
      };
    } else if (isPolice) {
      persona = {
        name: resolvedLabel,
        houseIndex: house.index,
        shirtColor: 0x1a3052,
        pantsColor: 0x101d34,
        skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
        hatColor: 0x142442,
        headwear: 'police_cap',
        isBathrobe: false,
        isHiVis: false,
        isPolice: true,
      };
    } else if (this.isArea51) {
      const styleRoll = this.localCounter % 3;
      if (styleRoll === 0) {
        persona = {
          name: resolvedLabel,
          houseIndex: house.index,
          shirtColor: 0x4b5b38,
          pantsColor: 0x3b482c,
          skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
          hatColor: 0x3d4c2d,
          headwear: 'cap',
          isBathrobe: false,
          isHiVis: false,
        };
      } else if (styleRoll === 1) {
        persona = {
          name: resolvedLabel,
          houseIndex: house.index,
          shirtColor: 0xf1f5f9,
          pantsColor: 0x334155,
          skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
          hatColor: 0xd0d4d8,
          headwear: 'bald',
          isBathrobe: false,
          isHiVis: false,
          isLabCoat: true,
        };
      } else {
        persona = {
          name: resolvedLabel,
          houseIndex: house.index,
          shirtColor: 0x7c6346,
          pantsColor: 0x2b303a,
          skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
          hatColor: 0xdce4ee,
          headwear: 'tinfoil',
          isBathrobe: false,
          isHiVis: false,
        };
      }
    } else {
      persona = {
        name: resolvedLabel,
        houseIndex: house.index,
        shirtColor: pickRandom(DYNAMIC_SHIRT_COLORS),
        pantsColor: pickRandom(DYNAMIC_PANTS_COLORS),
        skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
        hatColor: pickRandom(DYNAMIC_SHIRT_COLORS),
        headwear: pickRandom(DYNAMIC_HEADWEAR),
        isBathrobe: false,
        isHiVis: false,
        isPolice: false,
      };
    }

    const spawnPos = new THREE.Vector3(pos.x, Math.max(pos.y, 0.86), pos.z);
    const initialYaw = Math.atan2(
      options.truckPos.x - spawnPos.x,
      options.truckPos.z - spawnPos.z
    );

    const agent = this.createAgent(persona, house, spawnPos, initialYaw, true);
    agent.state = 'annoyed';
    agent.angerTimer = isArea51Security ? 24.0 : 18.0;
    agent.angerLevel = 75;
    agent.annoyedElapsed = 1.6;
    agent.throwCooldown = 1.3 + Math.random() * 1.1;
    agent.fireCooldown = 0.8 + Math.random() * 0.6;

    const resolvedQuote = isBaseTrooper
      ? 'AUTHORIZED LETHAL FORCE! CONTAIN THE BIN TRUCK!'
      : isMIB
        ? pickRandom(QUOTES_MIB_DEPLOY)
        : options.quote;

    this.speak(
      agent,
      resolvedQuote,
      isPolice ? 'police' : 'furious',
      false,
      3.6,
      true
    );

    return agent.entity;
  }

  private isPermanentlyDead(agent: LocalAgent): boolean {
    const ud = agent.entity.mesh.userData;
    return Boolean(
      agent.isDead || ud.isDead || ud.ejectedDead || ud.hopperHealth === 'incapacitated'
    );
  }

  private markPermanentlyDead(agent: LocalAgent): void {
    agent.isDead = true;
    agent.hp = 0;
    agent.knockedOut = true;
    agent.koTimer = 0;
    agent.angerLevel = 0;
    agent.angerTimer = 0;
    agent.throwWindup = 0;
    agent.throwFollowThrough = 0;
    agent.meleeSwingTimer = 0;
    agent.activeBubble = null;
    agent.rig.koHaloGroup.visible = false;
    agent.rig.phoneMesh.visible = false;
    agent.rig.wateringCan.visible = false;
    agent.fireTimer = 0;
    if (agent.fireFlameGroup) {
      agent.fireFlameGroup.visible = false;
    }
    if (agent.isReportingDump) {
      this.cancelWitnessReport(agent, 'hit');
    }
  }

  public igniteLocalsNear(pos: THREE.Vector3, radius: number): number {
    const radiusSq = radius * radius;
    let ignited = 0;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        this.isPermanentlyDead(agent) ||
        agent.state === 'dead' ||
        agent.knockedOut ||
        agent.state === 'hoppered' ||
        agent.entity.isInHopper ||
        agent.state === 'grabbed' ||
        agent.entity.isGrabbed ||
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
        agent.fireFlameGroup = createLocalFlameGroup();
        agent.rig.root.add(agent.fireFlameGroup);
      }
      agent.fireFlameGroup.visible = true;
      agent.fireFlameGroup.scale.set(1, 1, 1);

      const wasBurning = agent.fireTimer > 0;
      agent.fireTimer = 6.5;

      if (agent.isReportingDump) {
        this.cancelWitnessReport(agent, 'hit');
      }
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;
      agent.meleeSwingTimer = 0;
      agent.fireAnimTimer = 0;

      if (agent.isDistanceCulled) {
        agent.rig.root.visible = true;
        agent.isDistanceCulled = false;
      }

      if (!wasBurning) {
        const awayYaw =
          dx * dx + dz * dz > 0.04
            ? Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.1
            : Math.random() * Math.PI * 2;
        agent.fireRunYaw = awayYaw;
        agent.fireZigzagTimer = 0.35 + Math.random() * 0.4;
        agent.fireTickAccum = 0;
        if (agent.state === 'idle') {
          agent.state = 'annoyed';
          agent.angerTimer = Math.max(agent.angerTimer, 10.0);
        }
        this.speak(agent, pickRandom(QUOTES_ON_FIRE), 'panic', true, 2.4, true);
      }

      ignited++;
    }

    return ignited;
  }

  private speak(
    agent: LocalAgent,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration = 3.2,
    force = false
  ): void {
    if (this.isPermanentlyDead(agent)) return;
    if (!force && agent.speechCooldown > 0) return;

    agent.speechCooldown = isPanic ? 1.8 : 3.6;
    const isHoppered = agent.state === 'hoppered';
    const worldPos = isHoppered
      ? new THREE.Vector3(
          this.lastTruckPos.x,
          this.lastTruckPos.y + 3.4,
          this.lastTruckPos.z
        )
      : new THREE.Vector3(
          agent.entity.body.position.x,
          agent.entity.body.position.y + 1.3,
          agent.entity.body.position.z
        );
    const bubble: SpeechBubbleSource = {
      id: `bubble_${++this.bubbleCounter}`,
      text,
      worldPos,
      mood,
      ttl: duration,
      maxTtl: duration,
    };
    agent.activeBubble = bubble;
    this.callbacks.onLocalSpeak?.(bubble, isPanic);
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public notifyDisturbance(
    houseIndex: number,
    reason: DisturbanceReason,
    truckPos: THREE.Vector3
  ): void {
    const truckSpeed = Math.hypot(this.estimatedTruckVel.x, this.estimatedTruckVel.z);
    if (reason === 'lawn_driven' && (this.elapsedTime < 5.0 || truckSpeed <= 1.5)) {
      return;
    }

    const quotes = QUOTES_BY_REASON[reason];
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        this.isPermanentlyDead(agent) ||
        agent.knockedOut ||
        agent.isReportingDump ||
        agent.state === 'dead' ||
        agent.state === 'grabbed' ||
        agent.state === 'hoppered' ||
        agent.state === 'tumbled' ||
        agent.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      const dx = truckPos.x - agent.entity.body.position.x;
      const dz = truckPos.z - agent.entity.body.position.z;
      const distSq = dx * dx + dz * dz;

      const isHomeMatch =
        agent.role === 'home' && houseIndex >= 0 && agent.homeHouse.index === houseIndex;
      const withinNearbyRadius = distSq <= 16 * 16;
      const withinHomeRadius = isHomeMatch && distSq <= 22 * 22;

      if (!withinNearbyRadius && !withinHomeRadius) continue;

      const wasIdle = agent.state === 'idle';
      agent.state = 'annoyed';
      agent.angerTimer = 13.0;
      const angerGain =
        reason === 'prop_stolen' ? 55 : reason === 'bin_tipped' ? 48 : reason === 'lawn_driven' ? 42 : 28;
      agent.angerLevel = Math.min(100, agent.angerLevel + angerGain);
      if (wasIdle) {
        agent.annoyedElapsed = 0;
      }

      const mood: SpeechBubbleSource['mood'] = agent.persona.isPolice
        ? 'police'
        : reason === 'prop_stolen' || reason === 'bin_tipped'
          ? 'furious'
          : 'annoyed';
      const disturbanceQuote = agent.persona.isMIB
        ? pickRandom(QUOTES_MIB_ANNOYED)
        : this.isArea51
          ? pickRandom(QUOTES_AREA51_LOCAL)
          : pickRandom(quotes);
      this.speak(agent, disturbanceQuote, mood, false, 3.3, wasIdle);
    }
  }

  public notifyMulchSpray(
    origin: THREE.Vector3,
    sprayDir: THREE.Vector3,
    range = 10.5
  ): number {
    const dirLenXZ = Math.hypot(sprayDir.x, sprayDir.z);
    const sx = dirLenXZ > 0.001 ? sprayDir.x / dirLenXZ : 0;
    const sz = dirLenXZ > 0.001 ? sprayDir.z / dirLenXZ : 1;
    const rangeSq = range * range;
    let annoyedCount = 0;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        this.isPermanentlyDead(agent) ||
        agent.knockedOut ||
        agent.isReportingDump ||
        agent.state === 'dead' ||
        agent.state === 'grabbed' ||
        agent.state === 'hoppered' ||
        agent.state === 'tumbled' ||
        agent.entity.isGrabbed ||
        agent.entity.isInHopper ||
        agent.rig.root.userData.blackHoleAbsorbed ||
        agent.mulchAnnoyCooldown > 0
      ) {
        continue;
      }

      const { body } = agent.entity;
      const dx = body.position.x - origin.x;
      const dy = body.position.y - origin.y;
      const dz = body.position.z - origin.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > rangeSq) continue;

      const dist = Math.sqrt(distSq);
      const distXZ = Math.hypot(dx, dz);
      const dot = distXZ > 0.001 ? (dx / distXZ) * sx + (dz / distXZ) * sz : 1;
      if (dot <= 0.35 && dist > 3.2) continue;

      agent.mulchAnnoyCooldown = 3.5;

      // Turn toward the chipper chute and wave annoyed — explicitly NO council report!
      const faceYaw = Math.atan2(origin.x - body.position.x, origin.z - body.position.z);
      agent.yaw = faceYaw;
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

      const wasIdle = agent.state === 'idle';
      agent.state = 'annoyed';
      agent.angerTimer = Math.max(agent.angerTimer, 9.0);
      agent.angerLevel = Math.min(100, Math.max(agent.angerLevel + 25, 35));
      if (wasIdle) {
        agent.annoyedElapsed = 0;
      }
      agent.rig.wateringCan.visible = false;
      agent.rig.rightArmPivot.rotation.x = -2.55;
      agent.rig.rightArmPivot.rotation.z = 0.25;

      this.speak(
        agent,
        pickRandom(QUOTES_MULCH_SPRAY),
        agent.persona.isPolice ? 'police' : 'annoyed',
        false,
        3.2,
        true
      );
      annoyedCount++;
    }

    return annoyedCount;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    const result: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.agents.length; i++) {
      const b = this.agents[i].activeBubble;
      if (b && b.ttl > 0) {
        result.push(b);
      }
    }
    return result;
  }

  private cancelWitnessReport(
    agent: LocalAgent,
    reason: 'punched' | 'hit' | 'grabbed' | 'bribed'
  ): void {
    if (!agent.isReportingDump) return;
    agent.isReportingDump = false;
    agent.reportTimer = 0;
    agent.pendingFineAmount = 0;
    agent.rig.phoneMesh.visible = false;
    this.callbacks.onCouncilReportCancelled?.(reason, agent.entity.label);
  }

  public applyPlayerPunch(
    hitPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    damage: number,
    knockback: number
  ): { hitCount: number; policeHitCount: number; koCount: number } {
    const rawFwdLen = Math.hypot(forwardDir.x, forwardDir.z);
    const fwdX = rawFwdLen > 0.001 ? forwardDir.x / rawFwdLen : 0;
    const fwdZ = rawFwdLen > 0.001 ? forwardDir.z / rawFwdLen : 1;

    let hitCount = 0;
    let policeHitCount = 0;
    let koCount = 0;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        this.isPermanentlyDead(agent) ||
        agent.state === 'dead' ||
        agent.rig.root.userData.blackHoleAbsorbed ||
        agent.state === 'hoppered' ||
        agent.state === 'grabbed' ||
        agent.entity.isInHopper ||
        agent.entity.isGrabbed
      ) {
        continue;
      }

      const { body } = agent.entity;
      const dx = body.position.x - hitPos.x;
      const dz = body.position.z - hitPos.z;
      const dy = Math.abs(body.position.y - hitPos.y);
      if (dy > 2.4) continue;

      const distXZ = Math.hypot(dx, dz);
      const along = dx * fwdX + dz * fwdZ;
      const perp = Math.abs(-dx * fwdZ + dz * fwdX);
      const withinHitZone =
        distXZ <= 2.75 || (along >= -0.35 && along <= 2.9 && perp <= 1.35);
      if (!withinHitZone) continue;

      hitCount++;
      if (agent.persona.isPolice) {
        policeHitCount++;
      }

      agent.hp = Math.max(0, agent.hp - damage);
      if (agent.isReportingDump) {
        this.cancelWitnessReport(agent, 'punched');
      }

      body.material = this.propMaterial;
      body.linearDamping = 0.25;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      body.velocity.set(
        fwdX * knockback,
        4.6 + knockback * 0.22,
        fwdZ * knockback
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 11
      );

      agent.state = 'tumbled';
      agent.tumbleTimer = 0;
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;
      agent.meleeSwingTimer = 0;

      const pos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);

      if (agent.hp <= 0 && !agent.knockedOut) {
        agent.knockedOut = true;
        agent.koTimer = 999;
        koCount++;
        agent.rig.koHaloGroup.visible = true;
        this.speak(agent, '*GROAN*... UGH...', 'panic', true, 4.5, true);
        if (agent.persona.isPolice) {
          this.callbacks.onOfficerKnockedOut?.(agent.entity.id, pos);
        }
      } else if (!agent.knockedOut) {
        agent.angerLevel = 100;
        agent.angerTimer = Math.max(agent.angerTimer, 16.0);
        this.speak(
          agent,
          agent.persona.isMIB
            ? pickRandom(QUOTES_MIB_DEPLOY)
            : agent.persona.isPolice
              ? 'ASSAULTING AN OFFICER!'
              : this.isArea51
                ? pickRandom(QUOTES_AREA51_LOCAL)
                : 'OW! WATCH IT, MATE!',
          agent.persona.isPolice ? 'police' : 'furious',
          false,
          3.0,
          true
        );
      }

      this.callbacks.onLocalPunched?.(agent.entity, damage, agent.knockedOut, pos);
    }

    return { hitCount, policeHitCount, koCount };
  }

  public notifyIllegalDump(dumpPos: THREE.Vector3, dumpedFill: number): number {
    const fine = Math.round(35 + Math.min(100, Math.max(0, dumpedFill)) * 1.25);
    const maxRadiusSq = 30 * 30;
    const candidates: Array<{ agent: LocalAgent; distSq: number }> = [];

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        this.isPermanentlyDead(agent) ||
        agent.knockedOut ||
        agent.persona.isPolice ||
        agent.isReportingDump ||
        agent.state === 'dead' ||
        agent.state === 'hoppered' ||
        agent.state === 'grabbed' ||
        agent.state === 'tumbled' ||
        agent.entity.isInHopper ||
        agent.entity.isGrabbed ||
        agent.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      const { body } = agent.entity;
      const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
      if (water && water.inWater && water.depth > 0.85) continue;

      const dx = body.position.x - dumpPos.x;
      const dz = body.position.z - dumpPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= maxRadiusSq) {
        candidates.push({ agent, distSq });
      }
    }

    candidates.sort((a, b) => a.distSq - b.distSq);
    const chosen = candidates.slice(0, 2);

    for (let i = 0; i < chosen.length; i++) {
      const { agent } = chosen[i];
      const { body } = agent.entity;
      agent.isReportingDump = true;
      agent.reportDuration = 6.5;
      agent.reportTimer = 6.5;
      agent.reportLastWholeSec = 7;
      agent.pendingFineAmount = fine;
      agent.reportDumpPos.copy(dumpPos);
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;
      agent.meleeSwingTimer = 0;
      agent.rig.wateringCan.visible = false;
      agent.rig.phoneMesh.visible = true;

      // Face dump site and raise phone to ear immediately
      agent.yaw = Math.atan2(dumpPos.x - body.position.x, dumpPos.z - body.position.z);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
      agent.rig.rightArmPivot.rotation.set(-2.35, 0, -0.35);

      const pos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);
      this.speak(
        agent,
        this.isArea51
          ? 'ILLEGAL DUMPING IN SECTOR 51! CALLING THE PENTAGON! 📞'
          : "ILLEGAL DUMPING!! I'M CALLING THE COUNCIL! 📞",
        'furious',
        false,
        2.2,
        true
      );
      this.callbacks.onCouncilReportStarted?.(agent.entity.label, pos);
    }

    return chosen.length;
  }

  public findNearestReportingWitness(
    playerPos: THREE.Vector3,
    maxDist = 4.2
  ): { label: string; pos: THREE.Vector3 } | null {
    const found = this.findNearestReportingWitnessAgent(playerPos, maxDist);
    if (!found) return null;
    const { body } = found.entity;
    return {
      label: found.entity.label,
      pos: new THREE.Vector3(body.position.x, body.position.y, body.position.z),
    };
  }

  public bribeNearestWitness(playerPos: THREE.Vector3, maxDist = 4.2): boolean {
    const agent = this.findNearestReportingWitnessAgent(playerPos, maxDist);
    if (!agent) return false;
    agent.isReportingDump = false;
    agent.reportTimer = 0;
    agent.pendingFineAmount = 0;
    agent.rig.phoneMesh.visible = false;
    agent.state = 'idle';
    agent.angerLevel = 0;
    agent.angerTimer = 0;
    this.speak(
      agent,
      "*POCKETS CASH* I DIDN'T SEE NOTHING, MATE!",
      'cheer',
      false,
      3.6,
      true
    );
    this.callbacks.onCouncilReportCancelled?.('bribed', agent.entity.label);
    return true;
  }

  public getActiveWitnessCount(): number {
    let count = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        agent.isReportingDump &&
        !agent.knockedOut &&
        !agent.rig.root.userData.blackHoleAbsorbed
      ) {
        count++;
      }
    }
    return count;
  }

  private findNearestReportingWitnessAgent(
    playerPos: THREE.Vector3,
    maxDist: number
  ): LocalAgent | null {
    const maxDistSq = maxDist * maxDist;
    let best: LocalAgent | null = null;
    let bestDistSq = maxDistSq;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        !agent.isReportingDump ||
        agent.knockedOut ||
        agent.state === 'hoppered' ||
        agent.state === 'grabbed' ||
        agent.state === 'tumbled' ||
        agent.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }
      const { body } = agent.entity;
      if (Math.abs(body.position.y - playerPos.y) > 3.0) continue;
      const dx = body.position.x - playerPos.x;
      const dz = body.position.z - playerPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = agent;
      }
    }

    return best;
  }

  public update(
    dt: number,
    truckPos: THREE.Vector3,
    onFootTarget?: { pos: THREE.Vector3; active: boolean; isHidden: boolean },
    cullDist = 130
  ): void {
    const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsedTime += clampedDt;
    if (this.hasTruckSample) {
      const invDt = 1 / clampedDt;
      const instVx = THREE.MathUtils.clamp((truckPos.x - this.lastTruckPos.x) * invDt, -22, 22);
      const instVz = THREE.MathUtils.clamp((truckPos.z - this.lastTruckPos.z) * invDt, -22, 22);
      this.estimatedTruckVel.x = THREE.MathUtils.lerp(this.estimatedTruckVel.x, instVx, 0.35);
      this.estimatedTruckVel.y = 0;
      this.estimatedTruckVel.z = THREE.MathUtils.lerp(this.estimatedTruckVel.z, instVz, 0.35);
    } else {
      this.hasTruckSample = true;
    }
    this.lastTruckPos.copy(truckPos);
    const lawnHouseIndex = this.layout.getHouseLawnAt(truckPos.x, truckPos.z);
    const truckSpeed = Math.hypot(this.estimatedTruckVel.x, this.estimatedTruckVel.z);
    const targetingPlayer = Boolean(onFootTarget?.active);
    const isPlayerHidden = Boolean(targetingPlayer && onFootTarget?.isHidden);
    const activeTargetPos = targetingPlayer && onFootTarget ? onFootTarget.pos : truckPos;
    const cullDistSq = cullDist > 0 ? cullDist * cullDist : Infinity;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      const { body } = agent.entity;
      const { rig } = agent;

      if (rig.root.userData.blackHoleAbsorbed) {
        if (agent.isReportingDump) {
          this.cancelWitnessReport(agent, 'hit');
        }
        agent.activeBubble = null;
        continue;
      }

      if (rig.root.userData.blackHolePulled) {
        if (agent.isReportingDump) {
          this.cancelWitnessReport(agent, 'hit');
        }
        if (agent.isDistanceCulled) {
          rig.root.visible = true;
          agent.isDistanceCulled = false;
        }
        rig.root.userData.blackHolePulled = false;
        agent.animTime += clampedDt;
        const flail = Math.sin(agent.animTime * 22);
        rig.leftArmPivot.rotation.set(-2.6 + flail * 0.5, 0, -0.5);
        rig.rightArmPivot.rotation.set(-2.6 - flail * 0.5, 0, 0.5);
        rig.leftLegPivot.rotation.x = flail * 0.8;
        rig.rightLegPivot.rotation.x = -flail * 0.8;
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      // Defensive recovery for Mech-ejected hopper passengers (prevents hovering in 'hoppered')
      if (
        agent.state === 'hoppered' &&
        (!agent.entity.isInHopper || Boolean(rig.root.userData.ejectedFromHopper))
      ) {
        if (rig.root.visible) {
          rig.root.userData.ejectedFromHopper = false;
          agent.entity.isInHopper = false;
          agent.entity.isGrabbed = false;
          if (this.isPermanentlyDead(agent)) {
            this.markPermanentlyDead(agent);
            agent.state = 'dead';
          } else {
            agent.state = 'tumbled';
          }
          agent.tumbleTimer = 0;
          body.type = CANNON.Body.DYNAMIC;
          body.material = this.propMaterial;
          body.linearDamping = 0.25;
          body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
          body.collisionFilterMask = LOCAL_COLLISION_MASK;
          body.angularFactor.set(1, 1, 1);
          body.wakeUp();
        } else {
          // Escaped & despawned from hopper — keep parked harmlessly
          agent.activeBubble = null;
          continue;
        }
      }

      // Permanent death guard: never allow dead locals to revive into idle/annoyed/tumbled
      if (this.isPermanentlyDead(agent)) {
        if (!agent.isDead) {
          this.markPermanentlyDead(agent);
        }
        if (agent.state !== 'hoppered' && agent.state !== 'grabbed' && agent.state !== 'dead') {
          agent.state = 'dead';
          body.material = this.propMaterial;
          body.linearDamping = 0.35;
          body.angularFactor.set(1, 1, 1);
        }
      }

      // Distance culling for far-away non-active locals (keeps physics/positions intact, skips animation)
      const canDistanceCull =
        !agent.entity.isGrabbed &&
        !agent.entity.isInHopper &&
        agent.state !== 'grabbed' &&
        agent.state !== 'hoppered' &&
        !agent.isReportingDump &&
        !agent.persona.isPolice &&
        agent.fireTimer <= 0;

      if (canDistanceCull) {
        const cdx = body.position.x - activeTargetPos.x;
        const cdz = body.position.z - activeTargetPos.z;
        if (cdx * cdx + cdz * cdz > cullDistSq) {
          if (!agent.isDistanceCulled) {
            rig.root.visible = false;
            agent.isDistanceCulled = true;
          }
          if (agent.state === 'idle' || agent.state === 'annoyed') {
            this.dampStandingVelocity(body, clampedDt);
          }
          agent.prevPosX = body.position.x;
          agent.prevPosZ = body.position.z;
          if (agent.speechCooldown > 0) {
            agent.speechCooldown = Math.max(0, agent.speechCooldown - clampedDt);
          }
          if (agent.mulchAnnoyCooldown > 0) {
            agent.mulchAnnoyCooldown = Math.max(0, agent.mulchAnnoyCooldown - clampedDt);
          }
          if (agent.activeBubble) {
            agent.activeBubble.ttl -= clampedDt;
            if (agent.activeBubble.ttl <= 0) {
              agent.activeBubble = null;
            }
          }
          continue;
        }
      }

      if (agent.isDistanceCulled) {
        rig.root.visible = true;
        agent.isDistanceCulled = false;
      }

      // Measure true horizontal ground speed from position delta (fixes walking-in-place!)
      const rawMovedSpeed =
        Math.hypot(body.position.x - agent.prevPosX, body.position.z - agent.prevPosZ) / clampedDt;
      agent.prevPosX = body.position.x;
      agent.prevPosZ = body.position.z;
      if (rawMovedSpeed < 0.01) {
        agent.smoothedMovedSpeed *= Math.exp(-16 * clampedDt);
        if (agent.smoothedMovedSpeed < 0.01) agent.smoothedMovedSpeed = 0;
      } else {
        const speedAlpha = 1 - Math.exp(-18 * clampedDt);
        agent.smoothedMovedSpeed += (rawMovedSpeed - agent.smoothedMovedSpeed) * speedAlpha;
      }
      const movedSpeed = agent.smoothedMovedSpeed;

      agent.animTime += clampedDt;
      if (agent.speechCooldown > 0) {
        agent.speechCooldown = Math.max(0, agent.speechCooldown - clampedDt);
      }
      if (agent.mulchAnnoyCooldown > 0) {
        agent.mulchAnnoyCooldown = Math.max(0, agent.mulchAnnoyCooldown - clampedDt);
      }
      if (agent.throwCooldown > 0) {
        agent.throwCooldown = Math.max(0, agent.throwCooldown - clampedDt);
      }
      if (agent.fireCooldown > 0) {
        agent.fireCooldown = Math.max(0, agent.fireCooldown - clampedDt);
      }
      if (agent.fireAnimTimer > 0) {
        agent.fireAnimTimer = Math.max(0, agent.fireAnimTimer - clampedDt);
      }
      if (agent.meleeCooldown > 0) {
        agent.meleeCooldown = Math.max(0, agent.meleeCooldown - clampedDt);
      }
      if (agent.meleeSwingTimer > 0) {
        agent.meleeSwingTimer = Math.max(0, agent.meleeSwingTimer - clampedDt);
      }

      // Passive lawn-intrusion check (calm start: suppressed during first 5.0s and requires moving truck > 1.5 m/s)
      if (
        this.elapsedTime >= 5.0 &&
        truckSpeed > 1.5 &&
        !agent.knockedOut &&
        !agent.isReportingDump &&
        agent.role === 'home' &&
        agent.state === 'idle' &&
        lawnHouseIndex === agent.homeHouse.index
      ) {
        const ldx = truckPos.x - body.position.x;
        const ldz = truckPos.z - body.position.z;
        if (ldx * ldx + ldz * ldz < 9.5 * 9.5) {
          agent.state = 'annoyed';
          agent.angerTimer = 12.0;
          agent.angerLevel = Math.min(100, agent.angerLevel + 45);
          agent.annoyedElapsed = 0;
          this.speak(agent, pickRandom(QUOTES_BY_REASON.lawn_driven), 'annoyed', false, 3.2, true);
        }
      }

      // Hide watering can by default unless actively in home 'water_garden' idle routine
      rig.wateringCan.visible = false;

      // Witness illegal-dumping phone call interruption checks
      if (agent.isReportingDump) {
        if (agent.state === 'grabbed' || agent.state === 'hoppered') {
          this.cancelWitnessReport(agent, 'grabbed');
        } else if (agent.state === 'tumbled' || agent.knockedOut) {
          this.cancelWitnessReport(agent, 'hit');
        } else if (body.velocity.length() > 4.5) {
          agent.state = 'tumbled';
          agent.tumbleTimer = 0;
          agent.throwWindup = 0;
          body.material = this.propMaterial;
          body.linearDamping = 0.35;
          body.angularFactor.set(1, 1, 1);
          body.wakeUp();
          this.cancelWitnessReport(agent, 'hit');
          this.speak(agent, pickRandom(QUOTES_YEET), 'panic', true, 2.8, true);
        }
      }

      if (!agent.isReportingDump) {
        rig.phoneMesh.visible = false;
      }

      // Burning / On-Fire visual & burn damage tick
      let isBurningPanic = false;
      if (agent.fireTimer > 0) {
        if (
          agent.state === 'dead' ||
          agent.state === 'hoppered' ||
          agent.entity.isInHopper
        ) {
          agent.fireTimer = 0;
          if (agent.fireFlameGroup) agent.fireFlameGroup.visible = false;
        } else if (agent.knockedOut) {
          // Linger & fizzle out for 1.2s after fire knockout
          agent.fireTimer = Math.max(0, agent.fireTimer - clampedDt);
          if (agent.fireFlameGroup) {
            if (agent.fireTimer > 0) {
              const fade = Math.min(1, agent.fireTimer / 1.2);
              this.animateFlameGroup(agent.fireFlameGroup, agent.animTime, fade);
            } else {
              agent.fireFlameGroup.visible = false;
            }
          }
        } else {
          const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
          if (water && water.inWater && water.depth > 0.45) {
            agent.fireTimer = 0;
            if (agent.fireFlameGroup) agent.fireFlameGroup.visible = false;
            this.speak(agent, 'PHEW!! WATER!!', 'panic', false, 2.2, true);
          } else {
            agent.fireTimer = Math.max(0, agent.fireTimer - clampedDt);
            if (agent.fireFlameGroup) {
              if (agent.fireTimer > 0) {
                this.animateFlameGroup(agent.fireFlameGroup, agent.animTime, 1.0);
              } else {
                agent.fireFlameGroup.visible = false;
              }
            }

            // Deal ~8.5 HP/sec burn damage
            agent.hp = Math.max(0, agent.hp - 8.5 * clampedDt);
            agent.fireTickAccum += clampedDt;

            if (agent.hp <= 0) {
              // Knock out / incapacitate cleanly and extinguish flames after 1.2s
              agent.knockedOut = true;
              agent.koTimer = 999;
              agent.state = 'tumbled';
              agent.tumbleTimer = 0;
              agent.throwWindup = 0;
              agent.throwFollowThrough = 0;
              agent.meleeSwingTimer = 0;
              agent.fireAnimTimer = 0;
              agent.fireTimer = 1.2;
              rig.koHaloGroup.visible = true;
              body.material = this.propMaterial;
              body.linearDamping = 0.25;
              body.angularFactor.set(1, 1, 1);
              body.wakeUp();
              body.velocity.set(body.velocity.x * 0.35, 1.5, body.velocity.z * 0.35);
              body.angularVelocity.set(
                (Math.random() - 0.5) * 4.5,
                (Math.random() - 0.5) * 2.5,
                (Math.random() - 0.5) * 4.5
              );
              const koPos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);
              this.speak(agent, '*COUGH*... TOASTED...', 'panic', true, 3.8, true);
              if (agent.persona.isPolice) {
                this.callbacks.onOfficerKnockedOut?.(agent.entity.id, koPos);
              }
            } else if (
              agent.fireTimer > 0 &&
              (agent.state === 'idle' || agent.state === 'annoyed')
            ) {
              isBurningPanic = true;
            }
          }
        }
      }

      // State machine
      if (agent.state === 'dead') {
        this.updateDead(agent, clampedDt);
      } else if (isBurningPanic) {
        this.updateOnFirePanic(agent, clampedDt, movedSpeed);
      } else if (agent.isReportingDump && (agent.state === 'idle' || agent.state === 'annoyed')) {
        this.updateReportingDump(agent, clampedDt, movedSpeed);
      } else if (agent.state === 'idle') {
        agent.angerLevel = Math.max(0, agent.angerLevel - 6 * clampedDt);
        this.updateIdle(agent, clampedDt, movedSpeed, activeTargetPos);
      } else if (agent.state === 'annoyed') {
        this.updateAnnoyed(
          agent,
          clampedDt,
          activeTargetPos,
          targetingPlayer,
          isPlayerHidden,
          movedSpeed
        );
      } else if (agent.state === 'grabbed') {
        this.updateGrabbed(agent, clampedDt);
      } else if (agent.state === 'tumbled') {
        this.updateTumbled(agent, clampedDt);
      } else if (agent.state === 'hoppered') {
        this.updateHoppered(agent);
      }

      // Sync physics body -> visual mesh (skip while riding inside hopper where HopperManager owns transform)
      if (agent.state !== 'hoppered') {
        rig.root.position.set(body.position.x, body.position.y, body.position.z);
        rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
      }

      // Update active speech bubble TTL & world position above head (or above truck hopper)
      if (agent.activeBubble) {
        agent.activeBubble.ttl -= clampedDt;
        if (agent.activeBubble.ttl <= 0) {
          agent.activeBubble = null;
        } else if (agent.state === 'hoppered') {
          agent.activeBubble.worldPos.set(
            truckPos.x,
            truckPos.y + 3.4,
            truckPos.z
          );
        } else {
          agent.activeBubble.worldPos.set(
            body.position.x,
            body.position.y + 1.28,
            body.position.z
          );
        }
      }
    }

    this.updateProjectiles(clampedDt, truckPos, onFootTarget);
  }

  private launchProjectileFrom(
    agent: LocalAgent,
    targetPos: THREE.Vector3,
    isTargetingOnFoot: boolean
  ): void {
    // Grab an inactive pooled projectile (or recycle the oldest active one)
    let slot: PooledProjectile | null = null;
    let oldest: PooledProjectile | null = null;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) {
        slot = p;
        break;
      }
      if (!oldest || p.age > oldest.age) {
        oldest = p;
      }
    }
    const proj = slot ?? oldest;
    if (!proj) return;

    const { body } = agent.entity;
    const fwdX = Math.sin(agent.yaw);
    const fwdZ = Math.cos(agent.yaw);

    // Release from raised right hand
    proj.pos.set(
      body.position.x + fwdX * 0.35 + fwdZ * 0.25,
      body.position.y + 0.58,
      body.position.z + fwdZ * 0.35 - fwdX * 0.25
    );

    const rawDist = Math.hypot(targetPos.x - proj.pos.x, targetPos.z - proj.pos.z);
    const flightTime = THREE.MathUtils.clamp(rawDist / 13.5, 0.38, 1.35);

    // Lead along truck velocity when targeting truck; aim straight with slight scatter for on-foot player
    const leadScale = isTargetingOnFoot ? 0 : 0.42;
    const scatter = isTargetingOnFoot ? 0.35 : 0.7;
    const aimX =
      targetPos.x +
      this.estimatedTruckVel.x * flightTime * leadScale +
      (Math.random() - 0.5) * scatter;
    const aimY = isTargetingOnFoot
      ? Math.max(targetPos.y, 0.2) + 0.95 + Math.random() * 0.25
      : targetPos.y + 1.45 + Math.random() * 0.45;
    const aimZ =
      targetPos.z +
      this.estimatedTruckVel.z * flightTime * leadScale +
      (Math.random() - 0.5) * scatter;

    const vx = (aimX - proj.pos.x) / flightTime;
    const vz = (aimZ - proj.pos.z) / flightTime;
    const vy = (aimY - proj.pos.y + 0.5 * PROJECTILE_GRAVITY * flightTime * flightTime) / flightTime;

    proj.vel.set(vx, vy, vz);
    proj.angVel.set(
      (Math.random() - 0.5) * 14 + 5,
      (Math.random() - 0.5) * 12,
      (Math.random() - 0.5) * 14 - 4
    );
    proj.active = true;
    proj.hitTruck = false;
    proj.hitPlayer = false;
    proj.throwerLabel = agent.entity.label;
    proj.age = 0;
    proj.maxAge = 4.2;
    proj.mesh.position.copy(proj.pos);
    proj.mesh.visible = true;

    this.callbacks.onProjectileThrown?.(agent.entity.label);
  }

  private updateProjectiles(
    dt: number,
    truckPos: THREE.Vector3,
    onFootTarget?: { pos: THREE.Vector3; active: boolean; isHidden: boolean }
  ): void {
    const checkOnFoot = Boolean(onFootTarget?.active);
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      // Gravity & ballistic step
      p.vel.y -= PROJECTILE_GRAVITY * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;

      // Ground bounce
      if (p.pos.y < 0.16) {
        p.pos.y = 0.16;
        if (p.vel.y < -0.8) {
          p.vel.y = -p.vel.y * 0.42;
        } else {
          p.vel.y = 0;
        }
        p.vel.x *= 0.7;
        p.vel.z *= 0.7;
        p.angVel.multiplyScalar(0.7);
      }

      // Proximity collision check against the on-foot player (distXZ < 1.0 && y < 2.1 -> 10 damage)
      if (checkOnFoot && onFootTarget && !p.hitPlayer) {
        const pdx = p.pos.x - onFootTarget.pos.x;
        const pdz = p.pos.z - onFootTarget.pos.z;
        const pDistXZ = Math.hypot(pdx, pdz);
        if (pDistXZ < 1.0 && p.pos.y < 2.1) {
          p.hitPlayer = true;
          const invDist = pDistXZ > 0.05 ? 1 / pDistXZ : 1;
          const outX = pDistXZ > 0.05 ? pdx * invDist : Math.random() - 0.5;
          const outZ = pDistXZ > 0.05 ? pdz * invDist : Math.random() - 0.5;
          p.vel.set(outX * 3.8, 3.2 + Math.random() * 1.4, outZ * 3.8);
          p.age = Math.max(p.age, p.maxAge - 1.2);
          this.callbacks.onAttackPlayer?.(10, p.throwerLabel, onFootTarget.pos.clone());
        }
      }

      // Proximity collision check against the truck cab/hopper bounding box
      if (!p.hitTruck) {
        const dx = p.pos.x - truckPos.x;
        const dz = p.pos.z - truckPos.z;
        const distXZ = Math.hypot(dx, dz);
        if (distXZ < 2.2 && p.pos.y > 0.2 && p.pos.y < 3.2) {
          p.hitTruck = true;

          // Wild ricochet bounce off the cab/hopper
          const invDist = distXZ > 0.05 ? 1 / distXZ : 1;
          const outX = distXZ > 0.05 ? dx * invDist : Math.random() - 0.5;
          const outZ = distXZ > 0.05 ? dz * invDist : Math.random() - 0.5;
          const ricochetSpeed = 5.5 + Math.random() * 3.0;
          p.vel.set(
            outX * ricochetSpeed + (Math.random() - 0.5) * 2.5,
            4.5 + Math.random() * 2.8,
            outZ * ricochetSpeed + (Math.random() - 0.5) * 2.5
          );
          p.angVel.set(
            (Math.random() - 0.5) * 24,
            (Math.random() - 0.5) * 24,
            (Math.random() - 0.5) * 24
          );
          p.age = Math.max(p.age, p.maxAge - 1.8);

          this.callbacks.onProjectileHitTruck?.(p.pos.clone(), 0.45);
        }
      }

      // Sync visual mesh transform & spin
      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += p.angVel.x * dt;
      p.mesh.rotation.y += p.angVel.y * dt;
      p.mesh.rotation.z += p.angVel.z * dt;
    }
  }

  private dampStandingVelocity(body: CANNON.Body, dt: number): void {
    const damp = Math.exp(-14 * dt);
    body.velocity.x *= damp;
    body.velocity.z *= damp;
    if (Math.abs(body.velocity.x) < 0.03) body.velocity.x = 0;
    if (Math.abs(body.velocity.z) < 0.03) body.velocity.z = 0;
  }

  private animateLegsFromSpeed(
    agent: LocalAgent,
    movedSpeed: number,
    dt: number,
    freq: number,
    amp: number
  ): void {
    const { rig } = agent;
    if (movedSpeed < 0.25) {
      const legDamp = Math.exp(-14 * dt);
      rig.leftLegPivot.rotation.x *= legDamp;
      rig.rightLegPivot.rotation.x *= legDamp;
      if (Math.abs(rig.leftLegPivot.rotation.x) < 0.002) rig.leftLegPivot.rotation.x = 0;
      if (Math.abs(rig.rightLegPivot.rotation.x) < 0.002) rig.rightLegPivot.rotation.x = 0;
    } else {
      const speedScale = THREE.MathUtils.clamp(movedSpeed / 1.45, 0.45, 1.3);
      const swing = Math.sin(agent.animTime * freq) * amp * Math.min(1, speedScale);
      rig.leftLegPivot.rotation.x = swing;
      rig.rightLegPivot.rotation.x = -swing;
    }
  }

  private pickNextHomeRoutine(agent: LocalAgent): void {
    const candidates = YARD_ROUTINES.filter((r) => r !== agent.routine);
    agent.routine = pickRandom(candidates);
    agent.routineTimer = 4.0 + Math.random() * 5.0;
    agent.stuckTimer = 0;
    if (agent.routine === 'check_mail') {
      agent.mailSubPhase = 'to_kerb';
      agent.mailPauseTimer = 2.0 + Math.random() * 1.2;
    } else if (agent.routine === 'stroll') {
      agent.pauseTimer = 0.25;
      agent.waypointIndex = (agent.waypointIndex + 1) % agent.waypoints.length;
    }
  }

  private updateSwimToShore(
    agent: LocalAgent,
    dt: number,
    water:
      | { inWater: boolean; depth: number; surfaceY: number; floorY: number; isOcean: boolean }
      | undefined
  ): boolean {
    if (!water || !water.inWater || water.depth <= 0.85) return false;

    const { body } = agent.entity;
    const { rig } = agent;
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.wakeUp();

    // Float buoyantly at water surface
    body.position.y += (water.surfaceY - 0.12 - body.position.y) * Math.min(1, dt * 8);
    body.velocity.y = THREE.MathUtils.clamp(body.velocity.y * Math.exp(-8 * dt), -0.5, 0.5);

    // Clear any attack animations while swimming back to shore
    agent.throwWindup = 0;
    agent.throwFollowThrough = 0;
    agent.meleeSwingTimer = 0;
    rig.wateringCan.visible = false;

    // Steer steadily BACK toward dry shore
    let dirX = -1;
    let dirZ = 0;
    if (water.isOcean || (this.layout.ocean?.enabled && body.position.x > this.layout.ocean.shoreX)) {
      const shoreX = this.layout.ocean?.shoreX ?? 108;
      const targetShoreX = shoreX - 3;
      const toShoreX = targetShoreX - body.position.x;
      dirX = toShoreX < -0.1 ? -1 : toShoreX > 0.1 ? 1 : -1;
      dirZ = 0;
    } else {
      const pdx = body.position.x - this.layout.pondZone.center.x;
      const pdz = body.position.z - this.layout.pondZone.center.z;
      const pLen = Math.hypot(pdx, pdz);
      if (pLen > 0.05) {
        dirX = pdx / pLen;
        dirZ = pdz / pLen;
      } else {
        dirX = 1;
        dirZ = 0;
      }
    }

    const swimSpeed = agent.persona.isPolice ? 2.6 : 2.3;
    body.velocity.x = dirX * swimSpeed;
    body.velocity.z = dirZ * swimSpeed;

    const desiredYaw = Math.atan2(dirX, dirZ);
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 7);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Animate swimming strokes & kicking legs
    const stroke = agent.animTime * 7.5;
    rig.leftArmPivot.rotation.x = -1.6 + Math.sin(stroke) * 1.1;
    rig.rightArmPivot.rotation.x = -1.6 - Math.sin(stroke) * 1.1;
    rig.leftArmPivot.rotation.z = -0.45 - Math.cos(stroke) * 0.25;
    rig.rightArmPivot.rotation.z = 0.45 + Math.cos(stroke) * 0.25;
    rig.leftLegPivot.rotation.x = Math.sin(stroke * 1.5) * 0.65;
    rig.rightLegPivot.rotation.x = -Math.sin(stroke * 1.5) * 0.65;
    rig.headGroup.rotation.y = Math.sin(stroke * 0.5) * 0.22;

    if (agent.speechCooldown <= 0 && agent.state === 'annoyed') {
      this.speak(
        agent,
        agent.persona.isPolice ? 'TOO DEEP! SWIMMING BACK TO SHORE!' : 'WHOA! TOO DEEP! BACK TO SHORE!',
        agent.persona.isPolice ? 'police' : 'panic',
        false,
        2.5,
        false
      );
    }

    return true;
  }

  private updateReportingDump(agent: LocalAgent, dt: number, movedSpeed: number): void {
    const { body } = agent.entity;
    const { rig } = agent;

    const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
    if (water && water.inWater && water.depth > 0.85) {
      this.cancelWitnessReport(agent, 'hit');
      this.updateSwimToShore(agent, dt, water);
      return;
    }

    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    rig.wateringCan.visible = false;
    rig.phoneMesh.visible = true;

    const dx = agent.reportDumpPos.x - body.position.x;
    const dz = agent.reportDumpPos.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    // Face the dump site while calling council
    const desiredYaw = Math.atan2(dx, dz);
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 8);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Slowly back away if standing right next to the dump site (without stepping into deep water)
    if (dist > 0.4 && dist < 7.5) {
      const backX = -dx / dist;
      const backZ = -dz / dist;
      const probeWater = this.layout.getWaterDepthAt?.(
        body.position.x + backX * 1.2,
        body.position.z + backZ * 1.2
      );
      if (!probeWater || !probeWater.inWater || probeWater.depth <= 0.6) {
        body.wakeUp();
        body.velocity.x = backX * 0.85;
        body.velocity.z = backZ * 0.85;
      } else {
        this.dampStandingVelocity(body, dt);
      }
    } else {
      this.dampStandingVelocity(body, dt);
    }

    this.animateLegsFromSpeed(agent, movedSpeed, dt, 6.2, 0.45);

    // Hold smartphone to right ear and gesture angrily with left hand
    rig.rightArmPivot.rotation.x = -2.35 + Math.sin(agent.animTime * 4.0) * 0.04;
    rig.rightArmPivot.rotation.z = -0.35;
    rig.leftArmPivot.rotation.x = -0.85 + Math.sin(agent.animTime * 7.5) * 0.28;
    rig.leftArmPivot.rotation.z = -0.22;
    rig.headGroup.rotation.y = Math.sin(agent.animTime * 5.0) * 0.14;

    agent.reportTimer -= dt;

    if (agent.reportTimer <= 0) {
      const fine = agent.pendingFineAmount;
      agent.isReportingDump = false;
      agent.reportTimer = 0;
      agent.pendingFineAmount = 0;
      rig.phoneMesh.visible = false;
      agent.state = 'idle';
      const pos = new THREE.Vector3(body.position.x, body.position.y, body.position.z);
      this.speak(
        agent,
        this.isArea51
          ? 'PENTAGON IS ON IT! ENJOY YOUR CLASSIFIED FINE!'
          : "COUNCIL'S ON IT! ENJOY YOUR FINE!",
        'furious',
        false,
        3.8,
        true
      );
      this.callbacks.onCouncilReportCompleted?.(fine, agent.entity.label, pos);
      return;
    }

    // Countdown bubble once initial shout finishes (~1.4s in)
    if (agent.reportTimer <= 5.1) {
      const wholeSec = Math.max(1, Math.ceil(agent.reportTimer));
      if (wholeSec !== agent.reportLastWholeSec || !agent.activeBubble) {
        agent.reportLastWholeSec = wholeSec;
        const text = this.isArea51
          ? `📞 CALLING PENTAGON... (${wholeSec}s)`
          : `📞 CALLING COUNCIL... (${wholeSec}s)`;
        if (agent.activeBubble && agent.activeBubble.ttl > 0.1) {
          agent.activeBubble.text = text;
          agent.activeBubble.ttl = Math.max(agent.activeBubble.ttl, 1.3);
        } else {
          this.speak(agent, text, 'furious', false, 1.35, true);
        }
      }
    }
  }

  private updateIdle(
    agent: LocalAgent,
    dt: number,
    movedSpeed: number,
    focusPos: THREE.Vector3
  ): void {
    const { body } = agent.entity;
    const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
    if (this.updateSwimToShore(agent, dt, water)) return;

    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);

    if (agent.role === 'home') {
      this.updateHomeIdle(agent, dt, movedSpeed);
    } else {
      this.updateAmbientIdle(agent, dt, movedSpeed, focusPos);
    }
  }

  private updateHomeIdle(agent: LocalAgent, dt: number, movedSpeed: number): void {
    const { body } = agent.entity;
    const { rig } = agent;
    const house = agent.homeHouse;
    const armDamp = Math.exp(-10 * dt);
    const streetYaw = Math.atan2(-house.lotNormal.x, -house.lotNormal.z);

    agent.routineTimer -= dt;
    if (agent.routine !== 'check_mail' && agent.routineTimer <= 0) {
      this.pickNextHomeRoutine(agent);
    } else if (agent.routine === 'check_mail' && agent.routineTimer <= -6.0) {
      // Safety fallback in case a car or prop blocks the driveway
      this.pickNextHomeRoutine(agent);
    }

    let wantsToMove = false;

    if (agent.routine === 'stand') {
      this.dampStandingVelocity(body, dt);
      agent.yaw += shortestAngleDiff(agent.yaw, streetYaw) * Math.min(1, dt * 4);
      rig.leftArmPivot.rotation.x *= armDamp;
      rig.rightArmPivot.rotation.x *= armDamp;
      rig.leftArmPivot.rotation.z *= armDamp;
      rig.rightArmPivot.rotation.z *= armDamp;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.15) * 0.42;
    } else if (agent.routine === 'water_garden') {
      this.dampStandingVelocity(body, dt);
      rig.wateringCan.visible = true;
      agent.yaw += shortestAngleDiff(agent.yaw, streetYaw + 0.35) * Math.min(1, dt * 4);
      rig.leftArmPivot.rotation.x *= armDamp;
      rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, -0.14, Math.min(1, dt * 8));
      rig.rightArmPivot.rotation.x = -0.92 + Math.sin(agent.animTime * 2.2) * 0.12;
      rig.rightArmPivot.rotation.z = 0.16 + Math.sin(agent.animTime * 1.85) * 0.28;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.85) * 0.25;
    } else if (agent.routine === 'grill_bbq') {
      this.dampStandingVelocity(body, dt);
      const yardYaw = Math.atan2(house.streetTangent.x, house.streetTangent.z);
      agent.yaw += shortestAngleDiff(agent.yaw, yardYaw) * Math.min(1, dt * 4);
      rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, -0.35, Math.min(1, dt * 8));
      rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, -0.14, Math.min(1, dt * 8));
      rig.rightArmPivot.rotation.x = -1.05 + Math.sin(agent.animTime * 5.2) * 0.2;
      rig.rightArmPivot.rotation.z = 0.1 + Math.sin(agent.animTime * 2.6) * 0.1;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.35) * 0.22;
    } else if (agent.routine === 'check_mail') {
      if (agent.mailSubPhase === 'to_kerb') {
        const dx = agent.mailSpot.x - body.position.x;
        const dz = agent.mailSpot.z - body.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.7) {
          this.dampStandingVelocity(body, dt);
          agent.mailSubPhase = 'checking';
          agent.mailPauseTimer = 2.0 + Math.random() * 1.2;
        } else {
          wantsToMove = true;
          body.wakeUp();
          const desiredYaw = Math.atan2(dx, dz);
          agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
          body.velocity.x = (dx / dist) * agent.walkSpeed;
          body.velocity.z = (dz / dist) * agent.walkSpeed;
        }
      } else if (agent.mailSubPhase === 'checking') {
        this.dampStandingVelocity(body, dt);
        agent.yaw += shortestAngleDiff(agent.yaw, streetYaw) * Math.min(1, dt * 5);
        rig.leftArmPivot.rotation.x *= armDamp;
        rig.leftArmPivot.rotation.z *= armDamp;
        rig.rightArmPivot.rotation.x = -1.25 + Math.sin(agent.animTime * 3.0) * 0.12;
        rig.rightArmPivot.rotation.z = 0.12;
        rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.8) * 0.2;
        agent.mailPauseTimer -= dt;
        if (agent.mailPauseTimer <= 0) {
          agent.mailSubPhase = 'returning';
        }
      } else {
        const dx = agent.homeSpot.x - body.position.x;
        const dz = agent.homeSpot.z - body.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.75) {
          this.dampStandingVelocity(body, dt);
          this.pickNextHomeRoutine(agent);
        } else {
          wantsToMove = true;
          body.wakeUp();
          const desiredYaw = Math.atan2(dx, dz);
          agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
          body.velocity.x = (dx / dist) * agent.walkSpeed;
          body.velocity.z = (dz / dist) * agent.walkSpeed;
        }
      }
    } else {
      // 'stroll' — walks smoothly between clear lawn waypoints, pausing still between moves
      const target = agent.waypoints[agent.waypointIndex];
      const dx = target.x - body.position.x;
      const dz = target.z - body.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.7) {
        this.dampStandingVelocity(body, dt);
        agent.pauseTimer -= dt;
        if (agent.pauseTimer <= 0) {
          agent.waypointIndex = (agent.waypointIndex + 1) % agent.waypoints.length;
          agent.pauseTimer = 1.6 + Math.random() * 2.0;
        }
      } else {
        wantsToMove = true;
        body.wakeUp();
        const desiredYaw = Math.atan2(dx, dz);
        agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
        body.velocity.x = (dx / dist) * agent.walkSpeed;
        body.velocity.z = (dz / dist) * agent.walkSpeed;
      }
    }

    // If obstructed while trying to walk, skip to next waypoint/routine instead of wedging forever
    if (wantsToMove && movedSpeed < 0.15) {
      agent.stuckTimer += dt;
      if (agent.stuckTimer > 3.0) {
        agent.stuckTimer = 0;
        if (agent.routine === 'stroll') {
          agent.waypointIndex = (agent.waypointIndex + 1) % agent.waypoints.length;
        } else {
          this.pickNextHomeRoutine(agent);
        }
      }
    } else {
      agent.stuckTimer = 0;
    }

    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Drive legs strictly from true position-delta ground speed
    this.animateLegsFromSpeed(agent, movedSpeed, dt, 6.5, 0.55);

    // Arm swing for walking routines (stroll & check_mail walking phases)
    const isRoutineWalkingPose =
      agent.routine === 'stroll' ||
      (agent.routine === 'check_mail' && agent.mailSubPhase !== 'checking');
    if (isRoutineWalkingPose) {
      if (movedSpeed < 0.25) {
        rig.leftArmPivot.rotation.x *= armDamp;
        rig.rightArmPivot.rotation.x *= armDamp;
        rig.leftArmPivot.rotation.z *= armDamp;
        rig.rightArmPivot.rotation.z *= armDamp;
        rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.3) * 0.35;
      } else {
        const swing = Math.sin(agent.animTime * 6.5) * 0.55;
        rig.leftArmPivot.rotation.x = -swing * 0.7;
        rig.rightArmPivot.rotation.x = swing * 0.7;
        rig.leftArmPivot.rotation.z = 0;
        rig.rightArmPivot.rotation.z = 0;
        rig.headGroup.rotation.y *= armDamp;
      }
    }
  }

  private updateAmbientIdle(
    agent: LocalAgent,
    dt: number,
    movedSpeed: number,
    focusPos: THREE.Vector3
  ): void {
    const { body } = agent.entity;
    const { rig } = agent;
    const armDamp = Math.exp(-10 * dt);

    const target = agent.waypoints[agent.waypointIndex];
    const dx = target.x - body.position.x;
    const dz = target.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    let wantsToMove = false;
    let isChatting = false;

    if (dist < 0.8) {
      this.dampStandingVelocity(body, dt);
      const shouldPauseHere =
        !agent.pauseAtIndices || agent.pauseAtIndices.has(agent.waypointIndex);

      if (shouldPauseHere && agent.pauseTimer > 0) {
        agent.pauseTimer -= dt;

        // Orient toward scenic point (duck pond, gazebo, storefront) or nearby shop patron
        const lookPoint = agent.lookAtPoints?.get(agent.waypointIndex);
        if (lookPoint) {
          const lx = lookPoint.x - body.position.x;
          const lz = lookPoint.z - body.position.z;
          const lookYaw = Math.atan2(lx, lz);
          agent.yaw += shortestAngleDiff(agent.yaw, lookYaw) * Math.min(1, dt * 4.5);
        }

        if (agent.role === 'shop') {
          // Check if another shop patron is standing nearby for a relaxed plaza chat!
          for (let i = 0; i < this.agents.length; i++) {
            const other = this.agents[i];
            if (other === agent || other.role !== 'shop' || other.state !== 'idle') continue;
            const ox = other.entity.body.position.x - body.position.x;
            const oz = other.entity.body.position.z - body.position.z;
            if (ox * ox + oz * oz < 5.0 * 5.0) {
              const chatYaw = Math.atan2(ox, oz);
              agent.yaw += shortestAngleDiff(agent.yaw, chatYaw) * Math.min(1, dt * 5);
              isChatting = true;
              break;
            }
          }
        }
      } else {
        agent.waypointIndex = (agent.waypointIndex + 1) % agent.waypoints.length;
        agent.pauseTimer =
          agent.role === 'park'
            ? 3.0 + Math.random() * 2.5
            : agent.role === 'shop'
              ? 3.2 + Math.random() * 2.6
              : 1.4 + Math.random() * 1.8;
      }
    } else {
      wantsToMove = true;
      body.wakeUp();
      const desiredYaw = Math.atan2(dx, dz);
      agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
      body.velocity.x = (dx / dist) * agent.walkSpeed;
      body.velocity.z = (dz / dist) * agent.walkSpeed;
    }

    if (wantsToMove && movedSpeed < 0.15) {
      agent.stuckTimer += dt;
      if (agent.stuckTimer > 3.0) {
        agent.stuckTimer = 0;
        agent.waypointIndex = (agent.waypointIndex + 1) % agent.waypoints.length;
      }
    } else {
      agent.stuckTimer = 0;
    }

    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Drive legs strictly from true position-delta ground speed
    const walkFreq = agent.walkSpeed > 1.8 ? 8.2 : 6.4;
    this.animateLegsFromSpeed(agent, movedSpeed, dt, walkFreq, 0.55);

    if (movedSpeed < 0.25) {
      if (agent.persona.isFenceConspiracy) {
        // Peer over the Area 51 fence through binoculars & mutter conspiracy theories!
        rig.leftArmPivot.rotation.x = -2.18 + Math.sin(agent.animTime * 2.1) * 0.05;
        rig.leftArmPivot.rotation.z = 0.34;
        rig.rightArmPivot.rotation.x = -0.35 + Math.sin(agent.animTime * 1.9) * 0.08;
        rig.rightArmPivot.rotation.z = 0.12;
        rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.8) * 0.28;

        const fdx = focusPos.x - body.position.x;
        const fdz = focusPos.z - body.position.z;
        if (fdx * fdx + fdz * fdz < 24 * 24 && agent.speechCooldown <= 0) {
          this.speak(agent, pickRandom(QUOTES_FENCE_CONSPIRACY), 'cheer', false, 3.4, false);
        }
      } else {
        rig.leftArmPivot.rotation.x *= armDamp;
        rig.leftArmPivot.rotation.z *= armDamp;
        if (isChatting) {
          rig.rightArmPivot.rotation.x = -0.52 + Math.sin(agent.animTime * 3.6) * 0.18;
          rig.rightArmPivot.rotation.z = 0.14 + Math.sin(agent.animTime * 2.2) * 0.08;
          rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.1) * 0.22;
        } else {
          rig.rightArmPivot.rotation.x *= armDamp;
          rig.rightArmPivot.rotation.z *= armDamp;
          rig.headGroup.rotation.y = Math.sin(agent.animTime * 1.1) * 0.36;
        }
      }
    } else {
      const swing = Math.sin(agent.animTime * walkFreq) * 0.55;
      rig.leftArmPivot.rotation.x = -swing * 0.7;
      rig.rightArmPivot.rotation.x = swing * 0.7;
      rig.leftArmPivot.rotation.z = 0;
      rig.rightArmPivot.rotation.z = 0;
      rig.headGroup.rotation.y *= armDamp;
    }
  }

  private updateAnnoyed(
    agent: LocalAgent,
    dt: number,
    targetPos: THREE.Vector3,
    isTargetingOnFoot: boolean,
    isPlayerHidden: boolean,
    movedSpeed: number
  ): void {
    const { body } = agent.entity;
    const { rig } = agent;
    const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
    if (this.updateSwimToShore(agent, dt, water)) return;

    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);

    // When on-foot player is hidden, anger drains 3x faster so stealth behind houses/bushes works!
    agent.angerTimer -= isPlayerHidden ? dt * 3.0 : dt;
    agent.annoyedElapsed += dt;
    if (!isPlayerHidden) {
      agent.angerLevel = Math.min(100, agent.angerLevel + 10 * dt);
    }

    const dx = targetPos.x - body.position.x;
    const dz = targetPos.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    // Calm down if timer expires or target gets far away (armed Area 51 security holds aggro up to 44m)
    const isArmedSecurity = Boolean(this.isArea51 && agent.persona.weaponKind);
    const maxChaseDist = isArmedSecurity ? 44 : 28;
    if (agent.angerTimer <= 0 || (!isPlayerHidden && dist > maxChaseDist)) {
      agent.state = 'idle';
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;
      agent.fireAnimTimer = 0;
      agent.meleeSwingTimer = 0;
      return;
    }

    // Never wade into deep ocean water chasing a swimming player: stop at the shoreline & shout warnings!
    const targetWater = this.layout.getWaterDepthAt?.(targetPos.x, targetPos.z);
    if (targetWater?.isOcean && targetWater.depth > 0.95) {
      const shoreX = this.layout.ocean?.shoreX ?? 108;
      const maxShoreX = shoreX + 1.5;

      const faceYaw = Math.atan2(dx, dz);
      agent.yaw += shortestAngleDiff(agent.yaw, faceYaw) * Math.min(1, dt * 8);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;
      agent.meleeSwingTimer = 0;

      if (body.position.x > maxShoreX) {
        body.wakeUp();
        body.velocity.x = -2.2;
        body.velocity.z = 0;
      } else if (body.position.x < shoreX + 0.5) {
        // Jog down toward the shoreline edge without crossing into deep water
        const sdx = Math.min(targetPos.x, shoreX + 0.8) - body.position.x;
        const sdz = targetPos.z - body.position.z;
        const sDist = Math.hypot(sdx, sdz);
        if (sDist > 1.2) {
          body.wakeUp();
          const speed = agent.persona.isPolice ? 3.5 : 3.1;
          body.velocity.x = (sdx / sDist) * speed;
          body.velocity.z = (sdz / sDist) * speed;
        } else {
          this.dampStandingVelocity(body, dt);
        }
      } else {
        this.dampStandingVelocity(body, dt);
      }

      this.animateLegsFromSpeed(agent, movedSpeed, dt, 11, 0.75);
      rig.leftArmPivot.rotation.x = -0.35;
      rig.leftArmPivot.rotation.z = -0.25;
      rig.rightArmPivot.rotation.x = -2.55 + Math.sin(agent.animTime * 16) * 0.42;
      rig.rightArmPivot.rotation.z = 0.25;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 8) * 0.14;

      if (agent.speechCooldown <= 0) {
        this.speak(
          agent,
          agent.persona.isPolice
            ? pickRandom(QUOTES_SHORE_POLICE)
            : pickRandom(QUOTES_SHORE_LOCAL),
          agent.persona.isPolice ? 'police' : 'furious',
          false,
          3.0,
          false
        );
      }
      return;
    }

    // Stealth check: if player is hidden and beyond 8m, angry locals/officers lose sight!
    if (isPlayerHidden && dist > 8.0) {
      this.dampStandingVelocity(body, dt);
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;

      this.animateLegsFromSpeed(agent, movedSpeed, dt, 10, 0.7);

      const armDamp = Math.exp(-8 * dt);
      rig.leftArmPivot.rotation.x *= armDamp;
      rig.rightArmPivot.rotation.x *= armDamp;
      rig.leftArmPivot.rotation.z = -0.2;
      rig.rightArmPivot.rotation.z = 0.2;
      rig.headGroup.rotation.y = Math.sin(agent.animTime * 2.8) * 0.65;
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

      if (agent.speechCooldown <= 0) {
        this.speak(
          agent,
          agent.persona.isPolice ? 'SUSPECT LOST! SEARCH THE AREA!' : pickRandom(QUOTES_LOST_PLAYER),
          agent.persona.isPolice ? 'police' : 'annoyed',
          false,
          2.6,
          false
        );
      }
      return;
    }

    // Face the active target (truck or on-foot player)
    const desiredYaw = Math.atan2(dx, dz);
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 9);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // On-foot melee attack when catching up within 2.1m (1.4s cooldown)
    if (
      isTargetingOnFoot &&
      dist <= 2.1 &&
      agent.meleeCooldown <= 0 &&
      agent.throwWindup <= 0
    ) {
      agent.meleeCooldown = 1.4;
      agent.meleeSwingTimer = 0.34;
      const damage = agent.persona.isPolice ? 16 : 11;
      this.callbacks.onAttackPlayer?.(damage, agent.entity.label, targetPos.clone());
      if (agent.speechCooldown <= 0) {
        this.speak(
          agent,
          agent.persona.isMIB
            ? pickRandom(QUOTES_MIB_MELEE)
            : agent.persona.isPolice
              ? pickRandom(QUOTES_MELEE_POLICE)
              : this.isArea51
                ? pickRandom(QUOTES_AREA51_LOCAL)
                : pickRandom(QUOTES_MELEE_LOCAL),
          agent.persona.isPolice ? 'police' : 'furious',
          false,
          2.4,
          false
        );
      }
    }

    // Armed Area 51 Security: fire Assault Rifle or Plasma Energy Rifle at 9m..36m (cooldown 1.6..2.4s)!
    if (
      isArmedSecurity &&
      !isPlayerHidden &&
      agent.persona.weaponKind &&
      dist >= 9.0 &&
      dist <= 36.0 &&
      agent.fireCooldown <= 0 &&
      agent.meleeSwingTimer <= 0
    ) {
      const fwdX = Math.sin(agent.yaw);
      const fwdZ = Math.cos(agent.yaw);
      const rightX = Math.cos(agent.yaw);
      const rightZ = -Math.sin(agent.yaw);
      const muzzlePos = new THREE.Vector3(
        body.position.x + fwdX * 0.85 + rightX * 0.24,
        body.position.y + 0.32,
        body.position.z + fwdZ * 0.85 + rightZ * 0.24
      );
      const aimTarget = new THREE.Vector3(
        targetPos.x,
        targetPos.y + (isTargetingOnFoot ? 0.95 : 1.35),
        targetPos.z
      );
      const isPlasma = agent.persona.weaponKind === 'plasma';
      this.callbacks.onSecurityFireWeapon?.(muzzlePos, aimTarget, isPlasma ? 'plasma' : 'rifle');
      agent.fireCooldown = 1.6 + Math.random() * 0.8;
      agent.fireAnimTimer = 0.45;
      if (agent.speechCooldown <= 0) {
        const fireLine = isPlasma
          ? Math.random() < 0.55
            ? 'DEPLOYING PLASMA RIFLES!'
            : pickRandom(QUOTES_AREA51_SECURITY_FIRE)
          : pickRandom(QUOTES_AREA51_SECURITY_FIRE);
        this.speak(agent, fireLine, 'police', false, 2.8, false);
      }
    }

    // Trigger projectile throw windup when angry enough and within range (unarmed locals/cops)
    const minThrowDist = isTargetingOnFoot ? 3.5 : 2.8;
    const maxThrowDist = isPlayerHidden ? 8.0 : 24.0;
    const readyToThrow =
      !isArmedSecurity &&
      agent.throwWindup <= 0 &&
      agent.throwFollowThrough <= 0 &&
      agent.throwCooldown <= 0 &&
      agent.meleeSwingTimer <= 0 &&
      (agent.angerLevel >= 40 || agent.annoyedElapsed > 1.8) &&
      dist >= minThrowDist &&
      dist <= maxThrowDist;

    if (readyToThrow) {
      agent.throwWindup = 0.36;
      const line = agent.persona.isMIB
        ? pickRandom(QUOTES_MIB_THROW)
        : agent.persona.isPolice
          ? pickRandom(QUOTES_POLICE_THROW)
          : this.isArea51
            ? pickRandom(QUOTES_AREA51_LOCAL)
            : pickRandom(QUOTES_THROW);
      this.speak(
        agent,
        line,
        agent.persona.isPolice ? 'police' : 'furious',
        false,
        2.6,
        true
      );
    }

    // Chase target (armed Area 51 security holds firing range ~12m against the truck!)
    const stopDist = isTargetingOnFoot ? 1.55 : isArmedSecurity ? 12.0 : 4.6;
    const wantsToStomp = dist > stopDist && agent.throwWindup <= 0;
    if (wantsToStomp) {
      body.wakeUp();
      const speed = agent.persona.isPolice ? 3.7 : 3.35;
      body.velocity.x = (dx / dist) * speed;
      body.velocity.z = (dz / dist) * speed;
    } else {
      this.dampStandingVelocity(body, dt);
      // Occasional follow-up grumble while shaking fist / holding weapon aim
      if (
        agent.speechCooldown <= 0 &&
        agent.throwWindup <= 0 &&
        agent.fireAnimTimer <= 0 &&
        agent.meleeSwingTimer <= 0
      ) {
        this.speak(
          agent,
          isArmedSecurity
            ? pickRandom(QUOTES_AREA51_SECURITY_FIRE)
            : agent.persona.isMIB
              ? pickRandom(QUOTES_MIB_ANNOYED)
              : agent.persona.isPolice
                ? isTargetingOnFoot
                  ? 'FREEZE RIGHT THERE!'
                  : 'STEP OUT OF THE CAB!'
                : this.isArea51
                  ? pickRandom(QUOTES_AREA51_LOCAL)
                  : pickRandom(QUOTES_ANNOYED_GENERIC),
          agent.persona.isPolice ? 'police' : 'annoyed',
          false,
          3.0,
          false
        );
      }
    }

    // Drive legs strictly from true position-delta ground speed
    this.animateLegsFromSpeed(agent, movedSpeed, dt, 13, 0.85);

    const stompArmSwing = movedSpeed >= 0.25 ? Math.sin(agent.animTime * 13) * 0.85 : 0;
    rig.leftArmPivot.rotation.x = -stompArmSwing * 0.6;
    rig.leftArmPivot.rotation.z = -0.25;

    if (agent.meleeSwingTimer > 0) {
      // Energetic forward melee punch/swing!
      const swingProgress = 1 - Math.max(0, agent.meleeSwingTimer / 0.34);
      const punchCurve = Math.sin(swingProgress * Math.PI);
      rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-2.35, -1.35, punchCurve);
      rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(0.28, -0.18, punchCurve);
    } else if (isArmedSecurity) {
      // Tactical weapon aiming pose with sharp recoil kick on fire!
      const recoil =
        agent.fireAnimTimer > 0.22
          ? Math.sin(((agent.fireAnimTimer - 0.22) / 0.23) * Math.PI) * 0.24
          : 0;
      rig.rightArmPivot.rotation.x = -Math.PI * 0.49 - recoil;
      rig.rightArmPivot.rotation.z = -0.08;
      rig.leftArmPivot.rotation.x = -Math.PI * 0.38 - recoil * 0.5;
      rig.leftArmPivot.rotation.z = 0.32;
    } else if (agent.throwWindup > 0) {
      agent.throwWindup -= dt;
      const windProgress = 1 - Math.max(0, agent.throwWindup / 0.36);
      rig.rightArmPivot.rotation.x = -2.2 - windProgress * 1.45;
      rig.rightArmPivot.rotation.z = 0.38;
      if (agent.throwWindup <= 0) {
        this.launchProjectileFrom(agent, targetPos, isTargetingOnFoot);
        agent.throwFollowThrough = 0.28;
        agent.throwCooldown = 3.0 + Math.random() * 2.2;
      }
    } else if (agent.throwFollowThrough > 0) {
      agent.throwFollowThrough -= dt;
      const followProgress = 1 - Math.max(0, agent.throwFollowThrough / 0.28);
      rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-3.5, -0.65, followProgress);
      rig.rightArmPivot.rotation.z = 0.2;
    } else {
      rig.rightArmPivot.rotation.x = -2.55 + Math.sin(agent.animTime * 17) * 0.42;
      rig.rightArmPivot.rotation.z = 0.25;
    }
    rig.headGroup.rotation.y = Math.sin(agent.animTime * 10) * 0.14;
  }

  private animateFlameGroup(group: THREE.Group, animTime: number, intensity = 1.0): void {
    group.visible = true;
    const f1 = Math.sin(animTime * 27.0);
    const f2 = Math.cos(animTime * 34.0);
    group.rotation.y = animTime * 6.5 + f1 * 0.35;
    group.scale.set(
      (0.88 + 0.22 * Math.abs(f2)) * intensity,
      (0.82 + 0.52 * (0.5 + 0.5 * f1)) * intensity,
      (0.88 + 0.22 * Math.abs(f1)) * intensity
    );
    for (let c = 0; c < group.children.length; c++) {
      const cone = group.children[c];
      const wave = Math.sin(animTime * (24 + c * 7) + c * 2.1);
      cone.scale.y = 0.78 + 0.45 * (0.5 + 0.5 * wave);
      cone.rotation.y = animTime * (4.5 + c * 2.0) * (c % 2 === 0 ? 1 : -1);
    }
  }

  private updateOnFirePanic(agent: LocalAgent, dt: number, movedSpeed: number): void {
    const { body } = agent.entity;
    const { rig } = agent;
    const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
    if (this.updateSwimToShore(agent, dt, water)) return;

    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.wakeUp();

    agent.fireZigzagTimer -= dt;
    const hitObstacle = movedSpeed < 1.35 && agent.fireZigzagTimer < 0.35;
    const limit = Math.max(85, this.layout.worldHalfExtent - 10);
    const outOfBounds =
      Math.abs(body.position.x) > limit ||
      body.position.z > limit ||
      body.position.z < (this.isArea51 ? -175 : -limit);

    if (outOfBounds) {
      agent.fireRunYaw = Math.atan2(-body.position.x, (this.isArea51 ? -40 : 0) - body.position.z);
      agent.fireZigzagTimer = 0.6;
    } else if (hitObstacle) {
      agent.fireRunYaw += Math.PI * (0.65 + Math.random() * 0.7);
      agent.fireZigzagTimer = 0.42 + Math.random() * 0.4;
    } else if (agent.fireZigzagTimer <= 0) {
      const turnDir = Math.random() < 0.5 ? -1 : 1;
      agent.fireRunYaw += turnDir * (0.65 + Math.random() * 1.15);
      agent.fireZigzagTimer = 0.4 + Math.random() * 0.5;
    }

    agent.yaw += shortestAngleDiff(agent.yaw, agent.fireRunYaw) * Math.min(1, dt * 13);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    const panicSpeed = 6.2;
    body.velocity.x = Math.sin(agent.yaw) * panicSpeed;
    body.velocity.z = Math.cos(agent.yaw) * panicSpeed;

    // Frantic sprinting legs & wild overhead flailing arms!
    this.animateLegsFromSpeed(agent, Math.max(movedSpeed, 4.8), dt, 18, 1.05);
    const flail = agent.animTime * 22.0;
    rig.leftArmPivot.rotation.x = -2.75 + Math.sin(flail) * 0.65;
    rig.rightArmPivot.rotation.x = -2.75 + Math.cos(flail * 1.13) * 0.65;
    rig.leftArmPivot.rotation.z = -0.58 + Math.sin(flail * 0.7) * 0.35;
    rig.rightArmPivot.rotation.z = 0.58 + Math.cos(flail * 0.75) * 0.35;
    rig.headGroup.rotation.y = Math.sin(flail * 0.6) * 0.45;

    if (agent.fireTickAccum >= 2.1) {
      agent.fireTickAccum = 0;
      this.speak(agent, pickRandom(QUOTES_ON_FIRE), 'panic', true, 2.2, true);
    }
  }

  private updateGrabbed(agent: LocalAgent, dt: number): void {
    const { rig } = agent;
    if (this.isPermanentlyDead(agent)) {
      rig.koHaloGroup.visible = false;
      rig.phoneMesh.visible = false;
      rig.wateringCan.visible = false;
      agent.activeBubble = null;
      rig.leftArmPivot.rotation.set(0.2, 0, -0.7);
      rig.rightArmPivot.rotation.set(0.2, 0, 0.7);
      rig.leftLegPivot.rotation.x = 0.1;
      rig.rightLegPivot.rotation.x = -0.1;
      rig.headGroup.rotation.y = 0.25;
      return;
    }
    if (agent.knockedOut) {
      rig.koHaloGroup.visible = true;
      rig.koHaloGroup.rotation.y += dt * 5.2;
      rig.leftArmPivot.rotation.set(0.15, 0, -0.35);
      rig.rightArmPivot.rotation.set(0.15, 0, 0.35);
      rig.leftLegPivot.rotation.x = 0.12;
      rig.rightLegPivot.rotation.x = -0.12;
      rig.headGroup.rotation.y = 0.25;
      return;
    }

    // Wild limb flailing at ~18 rad/s!
    const t = agent.animTime * 18;
    rig.leftArmPivot.rotation.x = -2.1 + Math.sin(t) * 1.1;
    rig.rightArmPivot.rotation.x = -2.1 + Math.cos(t * 1.13) * 1.1;
    rig.leftArmPivot.rotation.z = -0.65 + Math.sin(t * 0.8) * 0.45;
    rig.rightArmPivot.rotation.z = 0.65 + Math.cos(t * 0.85) * 0.45;
    rig.leftLegPivot.rotation.x = Math.sin(t * 1.08) * 1.05;
    rig.rightLegPivot.rotation.x = -Math.sin(t * 1.08) * 1.05;
    rig.headGroup.rotation.y = Math.sin(t * 0.9) * 0.45;

    agent.panicSpeakTimer -= dt;
    if (agent.panicSpeakTimer <= 0) {
      agent.panicSpeakTimer = 2.1 + Math.random() * 0.8;
      this.speak(agent, pickRandom(QUOTES_PANIC), 'panic', true, 2.4, true);
    }
  }

  private updateDead(agent: LocalAgent, dt: number): void {
    const { body } = agent.entity;
    const { rig } = agent;

    rig.koHaloGroup.visible = false;
    rig.phoneMesh.visible = false;
    rig.wateringCan.visible = false;
    agent.activeBubble = null;

    const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
    if (water && water.inWater && water.depth > 0.85) {
      body.position.y += (water.surfaceY - 0.22 - body.position.y) * Math.min(1, dt * 6);
      body.velocity.y = THREE.MathUtils.clamp(body.velocity.y * Math.exp(-6 * dt), -0.8, 0.8);
      body.velocity.x *= Math.exp(-2.5 * dt);
      body.velocity.z *= Math.exp(-2.5 * dt);
    }

    const limpDamp = Math.min(1, dt * 8);
    rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, 0.15, limpDamp);
    rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, 0.15, limpDamp);
    rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, -0.78, limpDamp);
    rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, 0.82, limpDamp);
    rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, 0.08, limpDamp);
    rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, -0.08, limpDamp);
    rig.headGroup.rotation.y = THREE.MathUtils.lerp(rig.headGroup.rotation.y, 0.28, limpDamp);
  }

  private updateTumbled(agent: LocalAgent, dt: number): void {
    if (this.isPermanentlyDead(agent)) {
      this.markPermanentlyDead(agent);
      agent.state = 'dead';
      this.updateDead(agent, dt);
      return;
    }

    const { body } = agent.entity;
    const { rig } = agent;
    agent.tumbleTimer += dt;

    const water = this.layout.getWaterDepthAt?.(body.position.x, body.position.z);
    const inDeepWater = Boolean(water && water.inWater && water.depth > 0.85);
    if (inDeepWater && water) {
      // Gentle water buoyancy while tumbling or KO'd in deep water
      const targetY = agent.knockedOut ? water.surfaceY - 0.22 : water.surfaceY - 0.12;
      body.position.y += (targetY - body.position.y) * Math.min(1, dt * 6);
      body.velocity.y = THREE.MathUtils.clamp(body.velocity.y * Math.exp(-6 * dt), -0.8, 0.8);
      body.velocity.x *= Math.exp(-2.5 * dt);
      body.velocity.z *= Math.exp(-2.5 * dt);
    }

    const speedSq = body.velocity.lengthSquared();

    // Knocked-out agents stay down on the ground with spinning dizzy stars!
    if (agent.knockedOut) {
      agent.koTimer = Math.max(0, agent.koTimer - dt);
      rig.koHaloGroup.visible = true;
      rig.koHaloGroup.rotation.y += dt * 5.2;

      if (speedSq < 1.2) {
        const limpDamp = Math.min(1, dt * 7);
        rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, -0.2, limpDamp);
        rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, -0.15, limpDamp);
        rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, -0.78, limpDamp);
        rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, 0.82, limpDamp);
        rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, 0.08, limpDamp);
        rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, -0.08, limpDamp);
        rig.headGroup.rotation.y = THREE.MathUtils.lerp(rig.headGroup.rotation.y, 0.25, limpDamp);
      } else {
        const t = agent.animTime * 10;
        rig.leftArmPivot.rotation.x = Math.sin(t) * 0.6;
        rig.rightArmPivot.rotation.x = Math.cos(t) * 0.6;
        rig.leftArmPivot.rotation.z = -0.6;
        rig.rightArmPivot.rotation.z = 0.6;
        rig.leftLegPivot.rotation.x = Math.cos(t) * 0.45;
        rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.45;
        rig.headGroup.rotation.y = 0;
      }
      return;
    }

    rig.koHaloGroup.visible = false;

    // Flail lightly while tumbling through the air
    const t = agent.animTime * 12;
    rig.leftArmPivot.rotation.x = Math.sin(t) * 0.9;
    rig.rightArmPivot.rotation.x = Math.cos(t) * 0.9;
    rig.leftArmPivot.rotation.z = -0.5;
    rig.rightArmPivot.rotation.z = 0.5;
    rig.leftLegPivot.rotation.x = Math.cos(t) * 0.7;
    rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.7;
    rig.headGroup.rotation.y = 0;

    // Recover upright furious once settled on the ground (or ready to swim back from deep water)!
    const settledOnGround = agent.tumbleTimer > 1.6 && speedSq < 0.85 && body.position.y < 1.55;
    const readyToSwim = inDeepWater && agent.tumbleTimer > 1.1;
    if (settledOnGround || readyToSwim) {
      agent.state = 'annoyed';
      agent.angerTimer = 14.0;
      agent.angerLevel = Math.min(100, Math.max(agent.angerLevel + 35, 65));
      agent.annoyedElapsed = 1.2;
      body.material = this.localWalkMaterial;
      body.linearDamping = 0.08;
      body.wakeUp();
      body.angularFactor.set(0, 1, 0);
      body.angularVelocity.set(0, 0, 0);
      if (!inDeepWater) {
        body.velocity.set(0, 1.8, 0);
        body.position.y = Math.max(body.position.y, 0.9);
      }
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
      if (!inDeepWater) {
        this.speak(
          agent,
          agent.persona.isMIB
            ? 'CLASSIFIED MEMORY WIPE IN PROGRESS!'
            : agent.persona.isPolice
              ? 'THAT IS ASSAULTING AN OFFICER!'
              : this.isArea51
                ? pickRandom(QUOTES_AREA51_LOCAL)
                : 'RIGHT! THAT DOES IT!',
          agent.persona.isPolice ? 'police' : 'furious',
          false,
          3.2,
          true
        );
      }
    }
  }

  private updateHoppered(agent: LocalAgent): void {
    const { rig } = agent;
    if (this.isPermanentlyDead(agent)) {
      rig.koHaloGroup.visible = false;
      rig.phoneMesh.visible = false;
      rig.wateringCan.visible = false;
      agent.activeBubble = null;
      rig.leftArmPivot.rotation.set(0.2, 0, -0.7);
      rig.rightArmPivot.rotation.set(0.2, 0, 0.7);
      rig.leftLegPivot.rotation.x = 0.1;
      rig.rightLegPivot.rotation.x = -0.1;
      rig.headGroup.rotation.y = 0.25;
      return;
    }
    // Waving fists inside the hopper!
    const t = agent.animTime * 14;
    rig.leftArmPivot.rotation.x = -2.6 + Math.sin(t) * 0.5;
    rig.rightArmPivot.rotation.x = -2.6 + Math.cos(t) * 0.5;
    rig.leftArmPivot.rotation.z = -0.35;
    rig.rightArmPivot.rotation.z = 0.35;
    rig.leftLegPivot.rotation.x = 0.4;
    rig.rightLegPivot.rotation.x = -0.4;
  }
}
