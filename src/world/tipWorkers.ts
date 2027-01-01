import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  GrabbableEntity,
  NeighborhoodId,
  SpeechBubbleSource,
  SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface TipWorkerCallbacks {
  onWorkerSpeak?: (bubble: SpeechBubbleSource) => void;
  onWorkerGrabbed?: (entity: GrabbableEntity) => void;
  onWorkerHoppered?: (entity: GrabbableEntity) => void;
}

type TipWorkerState =
  | 'idle'
  | 'waving'
  | 'dodging'
  | 'tidying'
  | 'tumbled'
  | 'grabbed'
  | 'hoppered'
  | 'incapacitated';

type TipWorkerTheme = 'sunnyvale' | 'bayside' | 'alpine' | 'area51';
type TipToolKind = 'broom' | 'rake' | 'beach_rake' | 'snow_shovel' | 'geiger_wand';

interface TipWorkerPersona {
  name: string;
  theme: TipWorkerTheme;
  shirtColor: number;
  accentColor: number;
  shortsOrPantsColor: number;
  bootColor: number;
  skinColor: number;
  hatColor: number;
  zincColor?: number;
  goggleLensColor?: number;
  toolKind: TipToolKind;
  sideOffset: number;
  zOffset?: number;
}

interface TipWorkerVisualRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  toolGroup: THREE.Group;
  koHaloGroup: THREE.Group;
}

interface TipWorkerAgent {
  id: string;
  persona: TipWorkerPersona;
  entity: GrabbableEntity;
  rig: TipWorkerVisualRig;
  state: TipWorkerState;
  homePos: THREE.Vector3;
  tidyTarget: THREE.Vector3;
  tidyTimer: number;
  waveTimer: number;
  dodgeTimer: number;
  dodgeCooldown: number;
  dodgeDirX: number;
  dodgeDirZ: number;
  tumbleTimer: number;
  truckGreetCooldown: number;
  onFootChatCooldown: number;
  speechCooldown: number;
  animTime: number;
  yaw: number;
  hp: number;
  maxHp: number;
  incapacitated: boolean;
  isDead: boolean;
  incapacitatedNotified: boolean;
  activeBubble: SpeechBubbleSource | null;
}

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

const TIP_WORKER_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const QUOTES_DODGE = [
  'WHOA! NICE TRY, MATE!',
  'TOO QUICK FOR YA, BOSS!',
  'STILL GOT THE FOOTWORK!',
  'AHA! LIGHT ON ME FEET TODAY!',
];

const QUOTES_WAVE_TRUCK = [
  "G'DAY MATE! BACK IT RIGHT IN!",
  'LOVELY DAY FOR A TIP RUN!',
  'RIGHT ON TIME, LEGEND! DROP IT IN THE BAY!',
  'HEAPS OF ROOM IN THE PIT TODAY, MATE!',
];

const QUOTES_ON_FOOT_CHAT = [
  "HOW'S THE RUN GOING, CHAMP?",
  'GRABBED A PIE AT THE SERVO YET?',
  'BINS ARE PACKED TODAY, EH?',
  'CRACKING WEATHER FOR A BIN RUN, MATE!',
  'KEEP UP THE RIPPER WORK, BOSS!',
];

const QUOTES_BUMP_LAUGH = [
  "HAHA! MY BAD, SHOULD'VE BEEN WATCHING WHERE I WAS GOING!",
  'FAIR PLAY, WALKED RIGHT INTO THAT ONE!',
  'WHOA-HAHA! NICE BUMPER CHECK, MATE!',
  'ALL GOOD BOSS, BOUNCED RIGHT BACK!',
];

const QUOTES_GRAB_LAUGH = [
  'CRACKING PRANK, MATE! HAHA!',
  'WHEEE! TOP-NOTCH LIFTING TECHNIQUE, BOSS!',
  'CLASSIC BIN TRUCK BANTER!',
];

const QUOTES_YEET_LAUGH = [
  'WOOHOO! WHAT A LAUNCH, MATE! HAHA!',
  'TEN OUT OF TEN FOR HANG TIME, BOSS!',
  'CRACKING PRANK, MATE! HAHA!',
];

const QUOTES_HOPPER_LAUGH = [
  'CRACKING PRANK, MATE! HAHA!',
  'NICE ONE BOSS, GREAT VIEW FROM THE HOPPER!',
  'CLASSIC BIN TRUCK BANTER!',
  'FREE LIFT TO THE SMOKO SHED, BEAUTY!',
];

const QUOTES_PUNCH_LAUGH = [
  'HAHA! SOLID RIGHT HOOK, MATE! ALMOST SPILLT ME TEA!',
  'OOF-HAHA! FAIR PLAY, BOSS, GOOD CHIN CHECK!',
  'CLASSIC SMOKO HORSEPLAY! HAHA!',
];

const QUOTES_SICKIE = [
  "OH COME ON, HE'S JUST CHUCKING A SICKIE!",
  'FAKING IT TO SLACK OFF AGAIN, CLASSIC!',
  "BET HE'S ALREADY FILLING OUT THE COMPO FORMS!",
  "DON'T FALL FOR IT BOSS, HE JUST WANTS AN EARLY SMOKO!",
];

const QUOTES_TIDY = [
  "CHEERS MATE! WE'LL TAKE IT FROM HERE!",
  'BEAUTY! LEAVE THE SORTING TO US!',
  'RIPPER DUMP, BOSS! WE GOT THE BROOMS READY!',
];

const QUOTES_AREA51_DODGE = [
  'WHOA! MUTANT REFLEXES STILL SHARP, MATE!',
  'TOO QUICK! MUST BE THE GLOWING SMOKO COFFEE!',
  'AHA! EXTRA TOES GIVE ME ELITE FOOTWORK!',
  'NICE TRY, BOSS! MY GEIGER COUNTER WARNED ME!',
];

const QUOTES_AREA51_WAVE_TRUCK = [
  "G'DAY MATE! BACK THAT GLOWING BIN JUICE RIGHT IN!",
  "DON'T MIND THE EXTRA FINGER, BOSS — HELPS ME GRIP THE BROOM!",
  "GEIGER COUNTER'S SINGING LIKE A MAGPIE! DROP IT IN!",
  'LOVELY DAY FOR RADIOACTIVE RUBBISH, LEGEND!',
];

const QUOTES_AREA51_ON_FOOT_CHAT = [
  'COUNTED ELEVEN FINGERS THIS MORNING — TOP FOR TYPING!',
  'BIN JUICE IS GLOWING BRIGHTER THAN ME HIGH-BEAMS, MATE!',
  "TASTE METAL? NAH, THAT'S JUST THE SPICY BIN JUICE!",
  'THREE ARMS WOULD BE HANDY FOR SORTING THESE UFO PARTS, EH?',
  'THIS GLOWING SLUDGE KEEPS MY COFFEE WARM ALL SHIFT!',
];

const QUOTES_AREA51_BUMP_LAUGH = [
  "HAHA! HAZMAT SUIT'S STILL AIRTIGHT, ALL GOOD BOSS!",
  'FAIR PLAY! BOUNCED RIGHT OFF ME LEAD-LINED APRON!',
  'WHOA-HAHA! BARELY REGISTERED 3.6 ROENTGEN!',
];

const QUOTES_AREA51_GRAB_LAUGH = [
  "CAREFUL BOSS, DON'T POP MY HAZMAT SEAL! HAHA!",
  'WHEEE! ZERO-GRAVITY CONTAINMENT TEST!',
  'CLASSIC SECTOR 51 SMOKO BANTER! HAHA!',
];

const QUOTES_AREA51_YEET_LAUGH = [
  'WOOHOO! HIGH-ALTITUDE RADIATION TEST! HAHA!',
  'TEN OUT OF TEN ORBITAL LAUNCH, BOSS!',
  'CRACKING PRANK, MATE! GLOWING ALL THE WAY UP!',
];

const QUOTES_AREA51_HOPPER_LAUGH = [
  'NICE ONE BOSS! LOVELY GREEN GLOW IN THIS HOPPER!',
  'FREE LIFT TO THE DECON SHOWER, BEAUTY!',
  'HAHA! SMELLS LIKE PURE CLASSIFIED BIN JUICE IN HERE!',
];

const QUOTES_AREA51_PUNCH_LAUGH = [
  'HAHA! SOLID HOOK! BARELY DENTED ME RESPIRATOR!',
  'OOF-HAHA! FAIR PLAY BOSS, GOOD DECON CHECK!',
  'CLASSIC HAZMAT HORSEPLAY! HAHA!',
];

const QUOTES_AREA51_SICKIE = [
  "OH COME ON, HE'S JUST CHUCKING A RADIATION SICKIE!",
  'GROWING AN EXTRA FINGER IS NO EXCUSE FOR SKIPPING SMOKO!',
  "BET HE'S ALREADY CLAIMING HAZARD COMPO, CLASSIC!",
  "HE'S FINE BOSS, JUST HAVING A LITTLE RADIOACTIVE NAP!",
];

const QUOTES_AREA51_TIDY = [
  "CHEERS BOSS! WE'LL MOP UP THIS GLOWING BIN JUICE!",
  'BEAUTY! ONLY 3.6 ROENTGEN — NOT GREAT, NOT TERRIBLE!',
  'LEAVE THE MUTANT RUBBISH TO US, LEGEND!',
];

function flatMat(color: number, roughness = 0.85, metalness = 0.04): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shortestAngleDiff(current: number, target: number): number {
  let diff = (target - current + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

function getPersonasForNeighborhood(neighborhoodId: NeighborhoodId): TipWorkerPersona[] {
  if (neighborhoodId === 'area51') {
    return [
      {
        name: 'Dr. Glow',
        theme: 'area51',
        shirtColor: 0xfacc15, // Bright yellow biohazard suit
        accentColor: 0x18181b, // Black hazard seam & tape
        shortsOrPantsColor: 0xeab308, // Full yellow hazmat trousers
        bootColor: 0x18181b, // Heavy black rubber hazmat boots
        skinColor: 0xf4c29f,
        hatColor: 0xfacc15, // Sealed yellow hazmat hood
        toolKind: 'geiger_wand',
        sideOffset: -1.05,
        zOffset: -2.0,
      },
      {
        name: 'Hazmat Kev',
        theme: 'area51',
        shirtColor: 0xfde047, // Bright fluoro-yellow biohazard suit
        accentColor: 0x1f2937, // Dark charcoal hazard stripes
        shortsOrPantsColor: 0xfacc15, // Full yellow hazmat trousers
        bootColor: 0x111827, // Black rubber boots
        skinColor: 0xe8b18a,
        hatColor: 0xfde047, // Sealed yellow hazmat hood
        toolKind: 'geiger_wand',
        sideOffset: 1.05,
        zOffset: -2.0,
      },
      {
        name: 'Geiger Dave',
        theme: 'area51',
        shirtColor: 0xfbbf24, // Amber-yellow hazmat disposal suit
        accentColor: 0x18181b, // Black hazard trim
        shortsOrPantsColor: 0xeab308, // Full yellow hazmat trousers
        bootColor: 0x18181b, // Black rubber boots
        skinColor: 0xe6ad82,
        hatColor: 0xfbbf24, // Sealed yellow hazmat hood
        toolKind: 'broom',
        sideOffset: -1.45,
        zOffset: 1.6,
      },
    ];
  }

  if (neighborhoodId === 'bayside') {
    return [
      {
        name: 'Kev',
        theme: 'bayside',
        shirtColor: 0x00e5ff, // Bright aqua coastal hi-vis rashie
        accentColor: 0xc6ff00, // Fluoro lime trim
        shortsOrPantsColor: 0x0284c7, // Boardshorts
        bootColor: 0xfacc15, // Thongs
        skinColor: 0xe6ad82,
        hatColor: 0xf3d58d, // Straw beach hat
        toolKind: 'beach_rake',
        sideOffset: -1,
      },
      {
        name: 'Surfie Trev',
        theme: 'bayside',
        shirtColor: 0xff5c5c, // Bright coral coastal hi-vis rashie
        accentColor: 0xfef08a, // Sunny yellow trim
        shortsOrPantsColor: 0x14b8a6, // Teal boardshorts
        bootColor: 0x38bdf8, // Aqua thongs
        skinColor: 0xdda174,
        hatColor: 0xeac878, // Straw beach hat
        toolKind: 'beach_rake',
        sideOffset: 1,
      },
    ];
  }

  if (neighborhoodId === 'alpine') {
    return [
      {
        name: 'Frosty Dave',
        theme: 'alpine',
        shirtColor: 0xff6b00, // Hi-vis orange snow parka
        accentColor: 0xe2e8f0, // Reflective tape + snow fur trim
        shortsOrPantsColor: 0x1e293b, // Snow pants
        bootColor: 0x111827, // Heavy snow boots
        skinColor: 0xf4c29f,
        hatColor: 0x1d4ed8, // Knit ski beanie
        goggleLensColor: 0x38bdf8,
        toolKind: 'snow_shovel',
        sideOffset: -1,
      },
      {
        name: 'Snowball Mick',
        theme: 'alpine',
        shirtColor: 0xfacc15, // Hi-vis yellow snow parka
        accentColor: 0xf8fafc, // Reflective tape + snow fur trim
        shortsOrPantsColor: 0x334155, // Snow pants
        bootColor: 0x1f2937, // Heavy snow boots
        skinColor: 0xf2be9b,
        hatColor: 0xdc2626, // Red knit ski beanie
        goggleLensColor: 0xf97316,
        toolKind: 'snow_shovel',
        sideOffset: 1,
      },
    ];
  }

  // Default: 'sunnyvale' — Classic Aussie Baz & Shaz
  return [
    {
      name: 'Baz',
      theme: 'sunnyvale',
      shirtColor: 0xc6ff00, // Classic fluoro lime hi-vis singlet
      accentColor: 0xe5e7eb, // Reflective silver stripes
      shortsOrPantsColor: 0x263238, // Work shorts
      bootColor: 0x5d4037, // Steel-cap boots
      skinColor: 0xe8b18a,
      hatColor: 0xc9a86a, // Broad-brimmed Aussie bush hat
      zincColor: 0xffffff, // White zinc nose
      toolKind: 'broom',
      sideOffset: -1,
    },
    {
      name: 'Shaz',
      theme: 'sunnyvale',
      shirtColor: 0xff6d00, // Classic fluoro orange hi-vis singlet
      accentColor: 0xe5e7eb, // Reflective silver stripes
      shortsOrPantsColor: 0x1e293b, // Work shorts
      bootColor: 0x4e342e, // Steel-cap boots
      skinColor: 0xf4c29f,
      hatColor: 0x1d4ed8, // Bucket hat
      zincColor: 0xff9ec7, // Pink zinc sunscreen nose
      toolKind: 'rake',
      sideOffset: 1,
    },
  ];
}

function createToolMesh(kind: TipToolKind): THREE.Group {
  const tool = new THREE.Group();
  const handleMat = flatMat(kind === 'snow_shovel' ? 0x94a3b8 : 0xb07d4f, 0.72);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 1.38, 6), handleMat);
  handle.position.y = 0.05;
  tool.add(handle);

  if (kind === 'broom') {
    const headBlock = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.1), flatMat(0xd97706, 0.8));
    headBlock.position.y = -0.64;
    const bristles = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.19, 0.12), flatMat(0xf59e0b, 0.85));
    bristles.position.y = -0.76;
    tool.add(headBlock, bristles);
  } else if (kind === 'rake' || kind === 'beach_rake') {
    const barColor = kind === 'beach_rake' ? 0x06b6d4 : 0x475569;
    const barMat = flatMat(barColor, 0.7, 0.1);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.06), barMat);
    bar.position.y = -0.65;
    tool.add(bar);
    for (let t = -2; t <= 2; t++) {
      const tine = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.04), barMat);
      tine.position.set(t * 0.095, -0.74, 0.02);
      tool.add(tine);
    }
  } else if (kind === 'geiger_wand') {
    // Hazmat Geiger/decon wand with glowing neon-green radiation sensor head!
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.055, 0.055), flatMat(0x18181b, 0.7));
    grip.position.y = 0.68;
    const sensorHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.14, 0.12),
      flatMat(0x1f2937, 0.65, 0.15)
    );
    sensorHousing.position.y = -0.66;
    const glowBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.09, 0.14),
      new THREE.MeshStandardMaterial({
        color: 0x39ff14,
        emissive: 0x22c55e,
        emissiveIntensity: 1.25,
        roughness: 0.25,
        metalness: 0.1,
        flatShading: true,
      })
    );
    glowBar.position.y = -0.76;
    tool.add(grip, sensorHousing, glowBar);
  } else {
    // Snow shovel
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.045), flatMat(0x1e293b, 0.7));
    grip.position.y = 0.74;
    const scoop = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.34, 0.06),
      flatMat(0x0ea5e9, 0.65, 0.1)
    );
    scoop.position.set(0, -0.7, 0.03);
    scoop.rotation.x = -0.18;
    const metalEdge = new THREE.Mesh(
      new THREE.BoxGeometry(0.47, 0.045, 0.065),
      flatMat(0xe2e8f0, 0.65, 0.1)
    );
    metalEdge.position.set(0, -0.86, 0.055);
    tool.add(grip, scoop, metalEdge);
  }

  mergeStaticChildren(tool, { castShadow: false, receiveShadow: true });

  // Position comfortably in right hand angled slightly forward
  tool.position.set(0.05, -0.45, 0.14);
  tool.rotation.set(0.32, 0, -0.08);
  return tool;
}

function createTipWorkerMesh(persona: TipWorkerPersona): TipWorkerVisualRig {
  const root = new THREE.Group();
  const shirtMat = flatMat(persona.shirtColor, persona.theme === 'alpine' ? 0.68 : 0.78);
  const accentMat = flatMat(persona.accentColor, 0.65, 0.1);
  const pantsMat = flatMat(persona.shortsOrPantsColor, 0.85);
  const bootMat = flatMat(persona.bootColor, 0.82);
  const skinMat = flatMat(persona.skinColor, 0.82);
  const hatMat = flatMat(persona.hatColor, 0.84);
  const darkMat = flatMat(0x161b22, 0.72);

  // Torso (chunkier insulated snow parka in Alpine; sealed biohazard suit in Area 51; athletic singlet/rashie in Sunnyvale/Bayside)
  const isBulkySuit = persona.theme === 'alpine' || persona.theme === 'area51';
  const torsoW = isBulkySuit ? 0.56 : 0.48;
  const torsoD = isBulkySuit ? 0.36 : 0.28;
  const torsoH = isBulkySuit ? 0.68 : 0.6;
  const torso = new THREE.Mesh(new THREE.BoxGeometry(torsoW, torsoH, torsoD), shirtMat);
  torso.position.y = 0.07;
  torso.castShadow = true;
  torso.receiveShadow = true;
  root.add(torso);

  // Hi-vis reflective bands across chest/waist
  for (const ry of [-0.08, 0.12]) {
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(torsoW + 0.025, 0.065, torsoD + 0.025),
      accentMat
    );
    stripe.position.y = ry;
    root.add(stripe);
  }

  // Area 51 glowing green canister backpack & radiation badge / Alpine collar / Sunnyvale lower trim
  if (persona.theme === 'area51') {
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0x39ff14,
      emissive: 0x22c55e,
      emissiveIntensity: 1.35,
      roughness: 0.2,
      metalness: 0.1,
      flatShading: true,
    });
    const canisterFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.46, 0.12),
      darkMat
    );
    canisterFrame.position.set(0, 0.1, -0.24);
    const canisterCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.38, 8),
      glowMat
    );
    canisterCore.position.set(0, 0.1, -0.32);
    const canisterCapTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.125, 0.125, 0.05, 8),
      darkMat
    );
    canisterCapTop.position.set(0, 0.3, -0.32);
    const canisterCapBot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.125, 0.125, 0.05, 8),
      darkMat
    );
    canisterCapBot.position.set(0, -0.1, -0.32);
    // Glowing green dosimeter badge on chest
    const chestBadge = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.04), glowMat);
    chestBadge.position.set(0.12, 0.22, 0.19);
    root.add(canisterFrame, canisterCore, canisterCapTop, canisterCapBot, chestBadge);
  } else if (persona.theme === 'alpine') {
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.28, 0.13, 8),
      flatMat(0xf8fafc, 0.85)
    );
    collar.position.y = 0.42;
    root.add(collar);
  } else if (persona.theme === 'sunnyvale') {
    const lowerBand = new THREE.Mesh(
      new THREE.BoxGeometry(torsoW + 0.015, 0.18, torsoD + 0.015),
      flatMat(0x1f2937, 0.85)
    );
    lowerBand.position.y = -0.15;
    root.add(lowerBand);
  }

  // Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.58, 0);

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.37, 0.37, 0.37),
    persona.theme === 'area51' ? hatMat : skinMat
  );
  headGroup.add(head);

  // Friendly smiling eyes (unless wearing wraparound sunnies, ski goggles, or Area 51 hazmat hood/respirator)
  if (persona.theme === 'area51') {
    // Full yellow biohazard hood dome + dark reflective visor + dual-filter dark respirator mask!
    const hoodDome = new THREE.Mesh(
      new THREE.BoxGeometry(0.43, 0.42, 0.42),
      hatMat
    );
    hoodDome.position.set(0, 0.03, -0.01);
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: 0x052e16,
      emissiveIntensity: 0.35,
      roughness: 0.12,
      metalness: 0.78,
      flatShading: true,
    });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.15, 0.06), visorMat);
    visor.position.set(0, 0.07, 0.195);

    // Dark respirator snout + twin filter pods with glowing green seal ring
    const maskSnout = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.12), darkMat);
    maskSnout.position.set(0, -0.09, 0.22);
    const filterMat = flatMat(0x1f2937, 0.65, 0.2);
    const glowLedMat = new THREE.MeshStandardMaterial({
      color: 0x39ff14,
      emissive: 0x22c55e,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.1,
      flatShading: true,
    });
    for (const fx of [-0.125, 0.125]) {
      const filterPod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 7), filterMat);
      filterPod.rotation.z = Math.PI / 2;
      filterPod.position.set(fx, -0.1, 0.23);
      headGroup.add(filterPod);
    }
    const maskLed = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.03), glowLedMat);
    maskLed.position.set(0, -0.08, 0.285);
    headGroup.add(hoodDome, visor, maskSnout, maskLed);
  } else if (persona.theme === 'sunnyvale') {
    for (const ex of [-0.085, 0.085]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.03), darkMat);
      eye.position.set(ex, 0.03, 0.185);
      headGroup.add(eye);
    }
    // Iconic Aussie zinc sunscreen nose!
    const zincMat = flatMat(persona.zincColor ?? 0xffffff, 0.65);
    const zinc = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.065, 0.055), zincMat);
    zinc.position.set(0, -0.02, 0.195);
    headGroup.add(zinc);

    // Broad-brimmed Aussie bush / bucket hat
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.39, 0.045, 10), hatMat);
    brim.position.y = 0.17;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, 0.17, 10), hatMat);
    crown.position.y = 0.26;
    const hatBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.228, 0.235, 0.04, 10),
      flatMat(0x1f2937, 0.85)
    );
    hatBand.position.y = 0.2;
    headGroup.add(brim, crown, hatBand);
  } else if (persona.theme === 'bayside') {
    // Wraparound sport sunnies
    const frameMat = flatMat(0x0f172a, 0.65, 0.1);
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0369a1,
      emissiveIntensity: 0.25,
      roughness: 0.15,
      metalness: 0.65,
      flatShading: true,
    });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.095, 0.07), frameMat);
    visor.position.set(0, 0.03, 0.175);
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.065, 0.04), lensMat);
    lens.position.set(0, 0.03, 0.196);
    headGroup.add(visor, lens);

    // Wide straw beach hat with coastal ribbon
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.44, 0.04, 12), hatMat);
    brim.position.y = 0.17;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.16, 10), hatMat);
    crown.position.y = 0.25;
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.235, 0.242, 0.045, 10),
      flatMat(persona.shirtColor, 0.7)
    );
    ribbon.position.y = 0.2;
    headGroup.add(brim, crown, ribbon);
  } else {
    // Alpine: Knit ski beanie with pom-pom + reflective ski goggles
    const goggleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.08), darkMat);
    goggleFrame.position.set(0, 0.04, 0.175);
    const goggleLens = new THREE.Mesh(
      new THREE.BoxGeometry(0.33, 0.085, 0.04),
      new THREE.MeshStandardMaterial({
        color: persona.goggleLensColor ?? 0x38bdf8,
        emissive: persona.goggleLensColor ?? 0x38bdf8,
        emissiveIntensity: 0.3,
        roughness: 0.12,
        metalness: 0.7,
        flatShading: true,
      })
    );
    goggleLens.position.set(0, 0.04, 0.2);
    headGroup.add(goggleFrame, goggleLens);

    const beanieCuff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.225, 0.225, 0.09, 10),
      flatMat(0xf8fafc, 0.85)
    );
    beanieCuff.position.y = 0.16;
    const beanieCrown = new THREE.Mesh(new THREE.SphereGeometry(0.21, 9, 7), hatMat);
    beanieCrown.position.y = 0.22;
    beanieCrown.scale.set(1.04, 0.95, 1.04);
    const pom = new THREE.Mesh(new THREE.DodecahedronGeometry(0.075, 0), flatMat(0xf8fafc, 0.85));
    pom.position.y = 0.42;
    headGroup.add(beanieCuff, beanieCrown, pom);
  }

  // Cheerful grin (hidden behind sealed Area 51 hazmat respirator)
  if (persona.theme !== 'area51') {
    const smile = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.032, 0.025), flatMat(0xffffff, 0.72));
    smile.position.set(0, -0.09, 0.184);
    headGroup.add(smile);
  }

  // Spinning dizzy star halo when KO'd (hidden by default)
  const koHaloGroup = new THREE.Group();
  koHaloGroup.position.set(0, 0.48, 0);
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
  mergeStaticChildren(koHaloGroup, { castShadow: false, receiveShadow: false });
  headGroup.add(koHaloGroup);

  mergeStaticChildren(headGroup, {
    castShadow: false,
    receiveShadow: true,
    skip: (obj) => obj === koHaloGroup,
  });
  root.add(headGroup);

  // Arms
  const armOffsetX = isBulkySuit ? 0.35 : 0.31;
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * armOffsetX, 0.28, 0);
    if (persona.theme === 'sunnyvale') {
      // Bare tanned arms below singlet shoulder
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.44, 0.13), skinMat);
      upper.position.y = -0.2;
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.115, 0.115), skinMat);
      fist.position.y = -0.45;
      pivot.add(upper, fist);
    } else if (persona.theme === 'bayside') {
      // Short-sleeve rashie upper + tanned forearm
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.2, 0.145), shirtMat);
      sleeve.position.y = -0.09;
      const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.12), skinMat);
      forearm.position.y = -0.3;
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
      fist.position.y = -0.46;
      pivot.add(sleeve, forearm, fist);
    } else {
      // Alpine insulated sleeves + warm gloves
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.44, 0.165), shirtMat);
      sleeve.position.y = -0.2;
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.13), darkMat);
      glove.position.y = -0.46;
      pivot.add(sleeve, glove);
    }
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);

  const toolGroup = createToolMesh(persona.toolKind);
  rightArmPivot.add(toolGroup);

  mergeStaticChildren(leftArmPivot, { castShadow: false, receiveShadow: true });
  mergeStaticChildren(rightArmPivot, {
    castShadow: false,
    receiveShadow: true,
    skip: (obj) => obj === toolGroup,
  });
  root.add(leftArmPivot, rightArmPivot);

  // Legs
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, -0.24, 0);
    if (persona.theme === 'alpine' || persona.theme === 'area51') {
      // Full snow pants / hazmat suit trousers + heavy boots
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.52, 0.165), pantsMat);
      leg.position.y = -0.26;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.27), bootMat);
      boot.position.set(0, -0.55, 0.05);
      pivot.add(leg, boot);
    } else {
      // Shorts / boardshorts + bare lower leg + boots (Sunnyvale) or thongs (Bayside)
      const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.27, 0.16), pantsMat);
      shorts.position.y = -0.13;
      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.12), skinMat);
      shin.position.y = -0.38;
      pivot.add(shorts, shin);

      if (persona.theme === 'bayside') {
        // Flip-flop thong sole + bare foot top
        const footTop = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.22), skinMat);
        footTop.position.set(0, -0.53, 0.04);
        const sole = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.045, 0.25), bootMat);
        sole.position.set(0, -0.57, 0.045);
        pivot.add(footTop, sole);
      } else {
        // Chunky steel-cap Aussie work boots
        const boot = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.13, 0.26), bootMat);
        boot.position.set(0, -0.55, 0.05);
        pivot.add(boot);
      }
    }
    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  root.add(leftLegPivot, rightLegPivot);

  // Merge static torso children directly on root into 1 shadow-casting mesh per tip worker!
  mergeStaticChildren(root, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) =>
      obj === headGroup ||
      obj === leftArmPivot ||
      obj === rightArmPivot ||
      obj === leftLegPivot ||
      obj === rightLegPivot ||
      obj === toolGroup ||
      obj === koHaloGroup,
  });

  return {
    root,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    toolGroup,
    koHaloGroup,
  };
}

export class TipWorkersManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly walkMaterial: CANNON.Material;
  private readonly callbacks: TipWorkerCallbacks;

  private readonly workers: TipWorkerAgent[] = [];
  private readonly grabbables: GrabbableEntity[] = [];
  private bubbleCounter = 0;

  public constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks?: TipWorkerCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks ?? {};

    this.walkMaterial = new CANNON.Material('tip_worker_walk');
    const groundBody = this.world.bodies.find(
      (b) => (b.collisionFilterGroup & COLLISION_GROUPS.GROUND) !== 0
    );
    const groundMat = groundBody?.material ?? this.world.defaultMaterial;
    if (groundMat) {
      this.world.addContactMaterial(
        new CANNON.ContactMaterial(groundMat, this.walkMaterial, {
          friction: 0.0,
          restitution: 0.05,
        })
      );
    }
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.propMaterial, this.walkMaterial, {
        friction: 0.12,
        restitution: 0.15,
      })
    );

    this.spawnTipWorkers();
  }

  private get isArea51(): boolean {
    return this.layout.neighborhoodId === 'area51';
  }

  private pickThemedQuote(standard: readonly string[], area51: readonly string[]): string {
    return pickRandom(this.isArea51 ? area51 : standard);
  }

  private getGroundY(x: number, z: number): number {
    return this.layout.getTerrainHeightAt ? this.layout.getTerrainHeightAt(x, z) : 0;
  }

  private spawnTipWorkers(): void {
    const personas = getPersonasForNeighborhood(this.layout.neighborhoodId);
    const center = this.layout.tipZone.center;

    for (let i = 0; i < personas.length; i++) {
      const persona = personas[i];
      const spawnX = center.x + persona.sideOffset * 5.2;
      const spawnZ = center.z + (persona.zOffset ?? -2.0);
      const spawnY = this.getGroundY(spawnX, spawnZ) + 0.86;
      const homePos = new THREE.Vector3(spawnX, spawnY, spawnZ);

      // Face slightly inward toward the Tip entrance (-Z toward road)
      const initialYaw = Math.atan2(-persona.sideOffset * 0.45, -1);

      const rig = createTipWorkerMesh(persona);
      rig.root.position.copy(homePos);
      rig.root.rotation.y = initialYaw;
      this.scene.add(rig.root);

      const body = new CANNON.Body({
        mass: 65,
        material: this.walkMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.3, 0.85, 0.24)),
        position: new CANNON.Vec3(homePos.x, homePos.y, homePos.z),
        linearDamping: 0.08,
        angularDamping: 0.4,
        allowSleep: false,
        collisionFilterGroup: COLLISION_GROUPS.LOCAL,
        collisionFilterMask: TIP_WORKER_COLLISION_MASK,
      });
      body.angularFactor.set(0, 1, 0);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), initialYaw);
      this.world.addBody(body);

      const id = `tip_worker_${i}`;
      const entity: GrabbableEntity = {
        id,
        kind: 'tip_worker',
        label: `Tip Worker ${persona.name}`,
        body,
        mesh: rig.root,
        mass: 65,
        hopperFillValue: 16,
        cashValue: 0,
        menaceValue: 0, // Zero menace — good-humoured mates!
        isBin: false,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex: -1,
        grabOffsetY: 0.1,
      };

      const agent: TipWorkerAgent = {
        id,
        persona,
        entity,
        rig,
        state: 'idle',
        homePos,
        tidyTarget: homePos.clone(),
        tidyTimer: 0,
        waveTimer: 0,
        dodgeTimer: 0,
        dodgeCooldown: 0,
        dodgeDirX: 0,
        dodgeDirZ: 0,
        tumbleTimer: 0,
        truckGreetCooldown: i * 1.5,
        onFootChatCooldown: i * 1.2,
        speechCooldown: 0,
        animTime: i * 1.7,
        yaw: initialYaw,
        hp: 95,
        maxHp: 95,
        incapacitated: false,
        isDead: false,
        incapacitatedNotified: false,
        activeBubble: null,
      };

      // Good-humoured bump / tumble reaction (ZERO anger!)
      body.addEventListener('collide', (ev: CollideEventLike) => {
        if (
          agent.state === 'grabbed' ||
          agent.state === 'hoppered' ||
          agent.incapacitated ||
          this.isEntityDead(agent)
        ) {
          return;
        }
        const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
        const hitByVehicle = (ev.body.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0;
        if (!hitByTruck && !hitByVehicle) return;

        const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
        if (impact > 2.6) {
          agent.state = 'tumbled';
          agent.tumbleTimer = 0;
          body.material = this.propMaterial;
          body.linearDamping = 0.35;
          body.angularFactor.set(1, 1, 1);
          body.wakeUp();
          this.speak(
            agent,
            this.pickThemedQuote(QUOTES_BUMP_LAUGH, QUOTES_AREA51_BUMP_LAUGH),
            'cheer',
            3.4,
            true
          );
        } else if (impact > 1.0 && agent.speechCooldown <= 0) {
          this.speak(
            agent,
            this.pickThemedQuote(QUOTES_BUMP_LAUGH, QUOTES_AREA51_BUMP_LAUGH),
            'cheer',
            2.8,
            false
          );
        }
      });

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        agent.state = 'grabbed';
        body.material = this.propMaterial;
        body.linearDamping = 0.28;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        if (this.isEntityDead(agent)) {
          this.markWorkerDead(agent);
        } else if (!agent.incapacitated) {
          this.speak(
            agent,
            this.pickThemedQuote(QUOTES_GRAB_LAUGH, QUOTES_AREA51_GRAB_LAUGH),
            'cheer',
            3.2,
            true
          );
        }
        this.callbacks.onWorkerGrabbed?.(entity);
      };

      entity.onGrabEnd = (wasYeeted: boolean) => {
        entity.isGrabbed = false;
        const ejectedFromHopper = Boolean(entity.mesh.userData.ejectedFromHopper);
        if (agent.state === 'hoppered' && !ejectedFromHopper && entity.isInHopper) return;
        entity.mesh.userData.ejectedFromHopper = false;
        entity.isInHopper = false;

        if (this.isEntityDead(agent)) {
          this.markWorkerDead(agent);
          agent.state = 'incapacitated';
        } else {
          agent.state = agent.incapacitated ? 'incapacitated' : 'tumbled';
        }

        agent.tumbleTimer = 0;
        body.type = CANNON.Body.DYNAMIC;
        body.material = this.propMaterial;
        body.linearDamping = 0.35;
        body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
        body.collisionFilterMask = TIP_WORKER_COLLISION_MASK;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        if (wasYeeted && !agent.incapacitated && !agent.isDead) {
          this.speak(
            agent,
            this.pickThemedQuote(QUOTES_YEET_LAUGH, QUOTES_AREA51_YEET_LAUGH),
            'cheer',
            3.2,
            true
          );
        }
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isGrabbed = false;
        agent.state = 'hoppered';
        if (this.isEntityDead(agent)) {
          this.markWorkerDead(agent);
        } else if (!agent.incapacitated) {
          this.speak(
            agent,
            this.pickThemedQuote(QUOTES_HOPPER_LAUGH, QUOTES_AREA51_HOPPER_LAUGH),
            'cheer',
            4.0,
            true
          );
        }
        this.callbacks.onWorkerHoppered?.(entity);
      };

      this.workers.push(agent);
      this.grabbables.push(entity);
    }
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.workers.length; i++) {
      const b = this.workers[i].activeBubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    return out;
  }

  public notifyRubbishDumpedAtTip(dumpPos: THREE.Vector3): void {
    let spokeIndex = 0;
    for (let i = 0; i < this.workers.length; i++) {
      const worker = this.workers[i];
      if (
        worker.incapacitated ||
        worker.state === 'grabbed' ||
        worker.state === 'hoppered' ||
        worker.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      // Offset slightly left/right of the dump spot so the two workers sweep side-by-side cleanly
      const offsetX = worker.persona.sideOffset * 1.9;
      const offsetZ = (i % 2 === 0 ? -0.9 : 0.9);
      const tx = dumpPos.x + offsetX;
      const tz = dumpPos.z + offsetZ;
      worker.tidyTarget.set(tx, this.getGroundY(tx, tz) + 0.86, tz);
      worker.tidyTimer = 12.0;
      worker.state = 'tidying';

      const tidyLines = this.isArea51 ? QUOTES_AREA51_TIDY : QUOTES_TIDY;
      const line = tidyLines[spokeIndex % tidyLines.length];
      spokeIndex++;
      this.speak(worker, line, 'cheer', 3.8, true);
    }
  }

  private isEntityDead(agent: TipWorkerAgent): boolean {
    const ud = agent.entity.mesh.userData;
    return Boolean(
      agent.isDead || ud.isDead || ud.ejectedDead || ud.hopperHealth === 'incapacitated'
    );
  }

  private markWorkerDead(agent: TipWorkerAgent): void {
    agent.isDead = true;
    agent.incapacitated = true;
    agent.hp = 0;
    agent.activeBubble = null;
    agent.rig.koHaloGroup.visible = false;
    if (!agent.incapacitatedNotified) {
      this.notifyWorkerIncapacitated(agent.id);
    }
  }

  public notifyWorkerIncapacitated(entityId: string): void {
    const victim = this.workers.find((w) => w.id === entityId || w.entity.id === entityId);
    if (victim) {
      if (victim.incapacitatedNotified) return;
      victim.incapacitated = true;
      victim.incapacitatedNotified = true;
      victim.hp = 0;
      if (victim.state !== 'hoppered' && victim.state !== 'grabbed') {
        victim.state = 'incapacitated';
      }
      if (this.isEntityDead(victim)) {
        victim.isDead = true;
        victim.activeBubble = null;
        victim.rig.koHaloGroup.visible = false;
      } else {
        victim.rig.koHaloGroup.visible = true;
      }
    }

    // Any surviving conscious coworker jokes about them chucking a sickie / claiming compo!
    for (let i = 0; i < this.workers.length; i++) {
      const buddy = this.workers[i];
      if (buddy === victim) continue;
      if (
        buddy.incapacitated ||
        buddy.state === 'hoppered' ||
        buddy.rig.root.userData.blackHoleAbsorbed
      ) {
        continue;
      }

      if (victim) {
        const dx = victim.entity.body.position.x - buddy.entity.body.position.x;
        const dz = victim.entity.body.position.z - buddy.entity.body.position.z;
        if (dx * dx + dz * dz > 0.04) {
          buddy.yaw = Math.atan2(dx, dz);
        }
      }
      buddy.waveTimer = Math.max(buddy.waveTimer, 2.2);
      this.speak(
        buddy,
        this.pickThemedQuote(QUOTES_SICKIE, QUOTES_AREA51_SICKIE),
        'cheer',
        4.6,
        true
      );
    }
  }

  public applyPlayerPunch(
    hitPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    damage: number,
    knockback: number
  ): { hitCount: number; koCount: number } {
    const rawLen = Math.hypot(forwardDir.x, forwardDir.z);
    const fwdX = rawLen > 0.001 ? forwardDir.x / rawLen : 0;
    const fwdZ = rawLen > 0.001 ? forwardDir.z / rawLen : 1;

    let hitCount = 0;
    let koCount = 0;

    for (let i = 0; i < this.workers.length; i++) {
      const worker = this.workers[i];
      if (
        this.isEntityDead(worker) ||
        worker.rig.root.userData.blackHoleAbsorbed ||
        worker.state === 'hoppered' ||
        worker.state === 'grabbed' ||
        worker.entity.isInHopper ||
        worker.entity.isGrabbed
      ) {
        continue;
      }

      const { body } = worker.entity;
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
      worker.hp = Math.max(0, worker.hp - damage);

      body.material = this.propMaterial;
      body.linearDamping = 0.25;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      body.velocity.set(fwdX * knockback, 4.4 + knockback * 0.2, fwdZ * knockback);
      body.angularVelocity.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 10
      );

      if (worker.hp <= 0 && !worker.incapacitated) {
        koCount++;
        worker.incapacitated = true;
        worker.state = 'incapacitated';
        worker.rig.koHaloGroup.visible = true;
        this.speak(worker, 'ALRIGHT... RECKON I EARNED A LIE DOWN...', 'cheer', 3.8, true);
        this.notifyWorkerIncapacitated(worker.id);
      } else if (!worker.incapacitated) {
        worker.state = 'tumbled';
        worker.tumbleTimer = 0;
        this.speak(
          worker,
          this.pickThemedQuote(QUOTES_PUNCH_LAUGH, QUOTES_AREA51_PUNCH_LAUGH),
          'cheer',
          3.2,
          true
        );
      }
    }

    return { hitCount, koCount };
  }

  public update(
    dt: number,
    truckBody: CANNON.Body,
    onFootPos?: THREE.Vector3 | null
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);

    // Collect active threat vehicles (Bin Truck + any moving nearby traffic/hijacked vehicles)
    const threatBodies: CANNON.Body[] = [truckBody];
    for (let i = 0; i < this.world.bodies.length; i++) {
      const b = this.world.bodies[i];
      if (
        b !== truckBody &&
        b.type === CANNON.Body.DYNAMIC &&
        (b.collisionFilterGroup & COLLISION_GROUPS.VEHICLE) !== 0
      ) {
        const spdSq = b.velocity.x * b.velocity.x + b.velocity.z * b.velocity.z;
        if (spdSq > 4.0) {
          threatBodies.push(b);
        }
      }
    }

    for (let i = 0; i < this.workers.length; i++) {
      const worker = this.workers[i];
      worker.animTime += safeDt;

      // Detect black-hole absorption automatically so surviving buddy drops the "chucking a sickie" quip
      if (worker.rig.root.userData.blackHoleAbsorbed) {
        if (!worker.incapacitatedNotified) {
          this.notifyWorkerIncapacitated(worker.id);
        }
        this.tickBubble(worker, safeDt);
        continue;
      }

      if (worker.speechCooldown > 0) worker.speechCooldown -= safeDt;
      if (worker.dodgeCooldown > 0) worker.dodgeCooldown -= safeDt;
      if (worker.truckGreetCooldown > 0) worker.truckGreetCooldown -= safeDt;
      if (worker.onFootChatCooldown > 0) worker.onFootChatCooldown -= safeDt;
      if (worker.waveTimer > 0) worker.waveTimer -= safeDt;

      this.tickBubble(worker, safeDt);

      const { body } = worker.entity;

      // Defensive recovery for hopper ejection (ensures ejected workers leave 'hoppered' cleanly)
      if (
        worker.state === 'hoppered' &&
        (!worker.entity.isInHopper || Boolean(worker.rig.root.userData.ejectedFromHopper))
      ) {
        worker.rig.root.userData.ejectedFromHopper = false;
        worker.entity.isInHopper = false;
        if (this.isEntityDead(worker)) {
          this.markWorkerDead(worker);
          worker.state = 'incapacitated';
        } else {
          worker.state = worker.incapacitated ? 'incapacitated' : 'tumbled';
          worker.tumbleTimer = 0;
        }
        body.type = CANNON.Body.DYNAMIC;
        body.material = this.propMaterial;
        body.linearDamping = 0.35;
        body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
        body.collisionFilterMask = TIP_WORKER_COLLISION_MASK;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
      }

      // Permanent death guard: silence victim, notify coworker, and never recover upright!
      if (this.isEntityDead(worker)) {
        this.markWorkerDead(worker);
        if (worker.state !== 'hoppered' && worker.state !== 'grabbed') {
          worker.state = 'incapacitated';
          body.material = this.propMaterial;
          body.angularFactor.set(1, 1, 1);
        }
      }

      // Grabbed or Hoppered: physics/arm controls mesh transform directly
      if (worker.state === 'grabbed' || worker.state === 'hoppered') {
        this.syncMeshToBody(worker, true);
        this.animateWorker(worker, safeDt, 0);
        continue;
      }

      // Incapacitated: stay slumped (spinning dizzy stars only when punched KO, hidden when dead)
      if (worker.incapacitated || worker.state === 'incapacitated') {
        if (worker.isDead) {
          worker.rig.koHaloGroup.visible = false;
          worker.activeBubble = null;
        } else {
          worker.rig.koHaloGroup.visible = true;
          worker.rig.koHaloGroup.rotation.y += safeDt * 3.8;
        }
        this.syncMeshToBody(worker, true);
        this.animateWorker(worker, safeDt, 0);
        continue;
      }

      // Tumbled recovery: bounce back up cheerfully after ~2.1s
      if (worker.state === 'tumbled') {
        worker.tumbleTimer += safeDt;
        this.syncMeshToBody(worker, true);
        this.animateWorker(worker, safeDt, 0);

        const speedSq =
          body.velocity.x * body.velocity.x +
          body.velocity.y * body.velocity.y +
          body.velocity.z * body.velocity.z;
        if (worker.tumbleTimer > 2.1 || (worker.tumbleTimer > 1.0 && speedSq < 0.35)) {
          this.recoverUpright(worker);
        }
        continue;
      }

      // 1. Deft Vehicle Dodging Check (highest priority!)
      if (worker.state !== 'dodging' && worker.dodgeCooldown <= 0) {
        const dodged = this.tryDeftDodge(worker, threatBodies);
        if (dodged) {
          this.syncMeshToBody(worker, false);
          this.animateWorker(worker, safeDt, 4.5);
          continue;
        }
      }

      // 2. Execute active acrobatic dodge hop
      if (worker.state === 'dodging') {
        worker.dodgeTimer -= safeDt;
        // Maintain crisp sideways velocity while mid-hop
        body.velocity.x = THREE.MathUtils.lerp(body.velocity.x, worker.dodgeDirX * 8.2, safeDt * 5);
        body.velocity.z = THREE.MathUtils.lerp(body.velocity.z, worker.dodgeDirZ * 8.2, safeDt * 5);
        if (worker.dodgeTimer <= 0) {
          worker.state = worker.tidyTimer > 0 ? 'tidying' : 'idle';
          body.velocity.x *= 0.25;
          body.velocity.z *= 0.25;
        }
        this.syncMeshToBody(worker, false);
        this.animateWorker(worker, safeDt, 5.0);
        continue;
      }

      // 3. Rubbish Tidy-Up Sweeping Routine
      if (worker.state === 'tidying') {
        worker.tidyTimer -= safeDt;
        if (worker.tidyTimer <= 0) {
          worker.state = 'idle';
        } else {
          const dx = worker.tidyTarget.x - body.position.x;
          const dz = worker.tidyTarget.z - body.position.z;
          const dist = Math.hypot(dx, dz);

          if (dist > 1.35) {
            const walkSpeed = 2.45;
            const dirX = dx / dist;
            const dirZ = dz / dist;
            body.velocity.x = dirX * walkSpeed;
            body.velocity.z = dirZ * walkSpeed;
            const desiredYaw = Math.atan2(dirX, dirZ);
            worker.yaw += shortestAngleDiff(worker.yaw, desiredYaw) * Math.min(1, safeDt * 8);
            this.syncMeshToBody(worker, false);
            this.animateWorker(worker, safeDt, walkSpeed);
          } else {
            // Sweep gently back & forth around the dumped rubbish pile!
            const sweepOffset = Math.sin(worker.animTime * 1.9 + i * 2.1) * 0.75;
            const targetX = worker.tidyTarget.x + sweepOffset;
            const sdx = targetX - body.position.x;
            body.velocity.x = THREE.MathUtils.clamp(sdx * 2.2, -1.35, 1.35);
            body.velocity.z = THREE.MathUtils.clamp(dz * 2.0, -1.0, 1.0);
            const lookCenterYaw = Math.atan2(
              this.layout.tipZone.center.x - body.position.x,
              this.layout.tipZone.center.z - body.position.z
            );
            worker.yaw += shortestAngleDiff(worker.yaw, lookCenterYaw) * Math.min(1, safeDt * 6);
            this.syncMeshToBody(worker, false);
            this.animateWorker(worker, safeDt, Math.abs(body.velocity.x));
          }
          continue;
        }
      }

      // 4. Idle / Return to Tip Post + Friendly Wave & Chat Pleasantries
      const distToHome = Math.hypot(
        worker.homePos.x - body.position.x,
        worker.homePos.z - body.position.z
      );

      let moveSpeed = 0;
      let focusX: number | null = null;
      let focusZ: number | null = null;

      // On-foot friendly banter within 7m
      if (onFootPos) {
        const footDist = Math.hypot(
          onFootPos.x - body.position.x,
          onFootPos.z - body.position.z
        );
        if (footDist <= 7.0) {
          focusX = onFootPos.x;
          focusZ = onFootPos.z;
          worker.waveTimer = Math.max(worker.waveTimer, 0.8);
          if (worker.onFootChatCooldown <= 0 && worker.speechCooldown <= 0) {
            worker.onFootChatCooldown = 11.0 + Math.random() * 4.0;
            this.speak(
              worker,
              this.pickThemedQuote(QUOTES_ON_FOOT_CHAT, QUOTES_AREA51_ON_FOOT_CHAT),
              'cheer',
              3.6,
              false
            );
          }
        }
      }

      // Bin Truck warm wave & greeting within 18m of Tip
      const truckDist = Math.hypot(
        truckBody.position.x - body.position.x,
        truckBody.position.z - body.position.z
      );
      if (focusX === null && truckDist <= 18.0) {
        focusX = truckBody.position.x;
        focusZ = truckBody.position.z;
        worker.waveTimer = Math.max(worker.waveTimer, 0.8);
        if (worker.truckGreetCooldown <= 0 && worker.speechCooldown <= 0) {
          worker.truckGreetCooldown = 15.0 + Math.random() * 5.0;
          this.speak(
            worker,
            this.pickThemedQuote(QUOTES_WAVE_TRUCK, QUOTES_AREA51_WAVE_TRUCK),
            'cheer',
            3.6,
            false
          );
        }
      }

      if (distToHome > 1.25 && (!onFootPos || Math.hypot(onFootPos.x - body.position.x, onFootPos.z - body.position.z) > 4.5)) {
        const dirX = (worker.homePos.x - body.position.x) / distToHome;
        const dirZ = (worker.homePos.z - body.position.z) / distToHome;
        moveSpeed = 1.9;
        body.velocity.x = dirX * moveSpeed;
        body.velocity.z = dirZ * moveSpeed;
        const walkYaw = Math.atan2(dirX, dirZ);
        worker.yaw += shortestAngleDiff(worker.yaw, walkYaw) * Math.min(1, safeDt * 7);
      } else {
        body.velocity.x *= 0.8;
        body.velocity.z *= 0.8;
        const desiredYaw =
          focusX !== null && focusZ !== null
            ? Math.atan2(focusX - body.position.x, focusZ - body.position.z)
            : Math.atan2(-worker.persona.sideOffset * 0.45, -1);
        worker.yaw += shortestAngleDiff(worker.yaw, desiredYaw) * Math.min(1, safeDt * 6);
      }

      worker.state = worker.waveTimer > 0 && moveSpeed < 0.2 ? 'waving' : 'idle';
      this.syncMeshToBody(worker, false);
      this.animateWorker(worker, safeDt, moveSpeed);
    }
  }

  private tryDeftDodge(worker: TipWorkerAgent, threatBodies: CANNON.Body[]): boolean {
    const wx = worker.entity.body.position.x;
    const wz = worker.entity.body.position.z;

    let closestThreat: CANNON.Body | null = null;
    let closestDist = 9.5;

    for (let i = 0; i < threatBodies.length; i++) {
      const veh = threatBodies[i];
      const vx = veh.velocity.x;
      const vz = veh.velocity.z;
      const speed = Math.hypot(vx, vz);
      if (speed <= 2.0) continue;

      const toWorkerX = wx - veh.position.x;
      const toWorkerZ = wz - veh.position.z;
      const dist = Math.hypot(toWorkerX, toWorkerZ);
      if (dist > 9.5 || dist < 0.1) continue;

      // Closing speed: positive when vehicle is heading toward the worker
      const invDist = 1 / dist;
      const invSpeed = 1 / speed;
      const alignment = (toWorkerX * invDist) * (vx * invSpeed) + (toWorkerZ * invDist) * (vz * invSpeed);
      const closingSpeed = alignment * speed;

      if (alignment > 0.25 || closingSpeed > 1.8 || dist < 4.5) {
        if (dist < closestDist) {
          closestDist = dist;
          closestThreat = veh;
        }
      }
    }

    if (!closestThreat) return false;

    const vx = closestThreat.velocity.x;
    const vz = closestThreat.velocity.z;
    const vLen = Math.max(0.001, Math.hypot(vx, vz));
    const vnX = vx / vLen;
    const vnZ = vz / vLen;

    // Two perpendicular sidestep directions
    const perpRightX = -vnZ;
    const perpRightZ = vnX;
    const toWorkerX = wx - closestThreat.position.x;
    const toWorkerZ = wz - closestThreat.position.z;

    // Pick whichever perpendicular side moves cleanly AWAY from the vehicle's centerline
    const sideDot = toWorkerX * perpRightX + toWorkerZ * perpRightZ;
    const sign = sideDot >= 0 ? 1 : -1;
    let dodgeX = perpRightX * sign + (toWorkerX / Math.max(1, closestDist)) * 0.25;
    let dodgeZ = perpRightZ * sign + (toWorkerZ / Math.max(1, closestDist)) * 0.25;
    const dLen = Math.max(0.001, Math.hypot(dodgeX, dodgeZ));
    dodgeX /= dLen;
    dodgeZ /= dLen;

    const body = worker.entity.body;
    body.material = this.walkMaterial;
    body.angularFactor.set(0, 1, 0);
    body.wakeUp();
    body.velocity.set(dodgeX * 8.6, 4.4, dodgeZ * 8.6);

    worker.state = 'dodging';
    worker.dodgeTimer = 0.44;
    worker.dodgeCooldown = 0.95;
    worker.dodgeDirX = dodgeX;
    worker.dodgeDirZ = dodgeZ;
    worker.yaw = Math.atan2(-toWorkerX, -toWorkerZ); // Face the vehicle playfully as they sidestep!

    this.speak(
      worker,
      this.pickThemedQuote(QUOTES_DODGE, QUOTES_AREA51_DODGE),
      'cheer',
      2.8,
      true
    );
    return true;
  }

  private recoverUpright(worker: TipWorkerAgent): void {
    if (worker.incapacitated || this.isEntityDead(worker)) return;
    const body = worker.entity.body;
    const groundY = this.getGroundY(body.position.x, body.position.z);
    body.material = this.walkMaterial;
    body.linearDamping = 0.08;
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.velocity.set(0, 0, 0);
    body.position.y = Math.max(body.position.y, groundY + 0.86);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), worker.yaw);
    worker.state = worker.tidyTimer > 0 ? 'tidying' : 'idle';
  }

  private syncMeshToBody(worker: TipWorkerAgent, useFullQuaternion: boolean): void {
    const { body } = worker.entity;
    worker.rig.root.position.set(body.position.x, body.position.y, body.position.z);
    if (useFullQuaternion) {
      worker.rig.root.quaternion.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );
    } else {
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), worker.yaw);
      body.angularVelocity.set(0, 0, 0);
      worker.rig.root.rotation.set(0, worker.yaw, 0);
      // Playful acrobatic lean during dodge hop
      if (worker.state === 'dodging') {
        worker.rig.root.rotation.z = Math.sin(worker.animTime * 18) * 0.24;
      }
    }
  }

  private animateWorker(worker: TipWorkerAgent, dt: number, walkSpeed: number): void {
    const { rig, animTime, state } = worker;
    const blend = Math.min(1, dt * 12);

    if (state === 'incapacitated' || worker.incapacitated || worker.isDead) {
      rig.leftArmPivot.rotation.set(0.3, 0, -0.55);
      rig.rightArmPivot.rotation.set(0.2, 0, 0.55);
      rig.leftLegPivot.rotation.set(0.15, 0, -0.1);
      rig.rightLegPivot.rotation.set(-0.1, 0, 0.12);
      return;
    }

    if (state === 'grabbed' || state === 'tumbled') {
      // Playful flailing limbs while laughing
      const flail = Math.sin(animTime * 16) * 0.9;
      rig.leftArmPivot.rotation.set(-2.2 + flail * 0.4, 0, -0.45);
      rig.rightArmPivot.rotation.set(-2.0 - flail * 0.4, 0, 0.45);
      rig.leftLegPivot.rotation.set(flail * 0.55, 0, 0);
      rig.rightLegPivot.rotation.set(-flail * 0.55, 0, 0);
      return;
    }

    if (state === 'dodging') {
      // Acrobatic hop pose: arms flared out, legs tucked cleanly
      rig.leftArmPivot.rotation.set(-0.75, 0, -1.05);
      rig.rightArmPivot.rotation.set(-0.6, 0, 0.95);
      rig.leftLegPivot.rotation.set(0.65, 0, 0);
      rig.rightLegPivot.rotation.set(-0.45, 0, 0);
      return;
    }

    if (state === 'tidying') {
      // Cheerful broom/shovel sweeping motion!
      const sweep = Math.sin(animTime * 6.5);
      rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
        rig.rightArmPivot.rotation.x,
        -0.75 + sweep * 0.48,
        blend
      );
      rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
        rig.rightArmPivot.rotation.z,
        0.15 + sweep * 0.32,
        blend
      );
      rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
        rig.leftArmPivot.rotation.x,
        -0.55 - sweep * 0.25,
        blend
      );
      rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, 0.12, blend);

      const stride = walkSpeed > 0.25 ? Math.sin(animTime * 8.5) * 0.45 : sweep * 0.14;
      rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, stride, blend);
      rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, -stride, blend);
      return;
    }

    // Standard walking / waving / idle pose
    const walkSwing = walkSpeed > 0.2 ? Math.sin(animTime * 8.5) * 0.55 : 0;
    rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, walkSwing, blend);
    rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, -walkSwing, blend);

    // Right arm holds broom/rake/shovel casually upright
    rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
      rig.rightArmPivot.rotation.x,
      -0.28 - walkSwing * 0.35,
      blend
    );
    rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, 0.08, blend);

    // Left arm waves warmly when greeting truck or driver on foot!
    if (worker.waveTimer > 0) {
      const wave = Math.sin(animTime * 11.5) * 0.42;
      rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, -2.55, blend);
      rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
        rig.leftArmPivot.rotation.z,
        -0.35 + wave,
        blend
      );
      rig.headGroup.rotation.z = THREE.MathUtils.lerp(
        rig.headGroup.rotation.z,
        Math.sin(animTime * 5.5) * 0.1,
        blend
      );
    } else {
      rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
        rig.leftArmPivot.rotation.x,
        walkSwing * 0.5,
        blend
      );
      rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, -0.08, blend);
      rig.headGroup.rotation.z = THREE.MathUtils.lerp(rig.headGroup.rotation.z, 0, blend);
    }
  }

  private speak(
    worker: TipWorkerAgent,
    text: string,
    mood: SpeechBubbleSource['mood'],
    duration: number,
    force: boolean
  ): void {
    if (this.isEntityDead(worker)) return;
    if (!force && worker.speechCooldown > 0) return;

    worker.speechCooldown = Math.max(1.6, duration * 0.65);
    const bubble: SpeechBubbleSource = {
      id: `tip_worker_bubble_${this.bubbleCounter++}`,
      text,
      worldPos: new THREE.Vector3(
        worker.entity.body.position.x,
        worker.entity.body.position.y + 1.38,
        worker.entity.body.position.z
      ),
      mood,
      ttl: duration,
      maxTtl: duration,
    };
    worker.activeBubble = bubble;
    this.callbacks.onWorkerSpeak?.(bubble);
  }

  private tickBubble(worker: TipWorkerAgent, dt: number): void {
    if (!worker.activeBubble) return;
    worker.activeBubble.ttl -= dt;
    worker.activeBubble.worldPos.set(
      worker.entity.body.position.x,
      worker.entity.body.position.y + 1.38,
      worker.entity.body.position.z
    );
    if (worker.activeBubble.ttl <= 0) {
      worker.activeBubble = null;
    }
  }

  public dispose(): void {
    for (const worker of this.workers) {
      this.scene.remove(worker.rig.root);
      this.world.removeBody(worker.entity.body);
    }
    this.workers.length = 0;
    this.grabbables.length = 0;
  }
}
