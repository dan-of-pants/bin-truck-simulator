import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type AlpineShuttleDestId,
  type GrabbableEntity,
  type GrabbableKind,
  type HopperManifest,
  type HopperPassengerHealth,
  type SpeechBubbleSource,
  type TaxiDestinationId,
  type TruckVisualRig,
} from '../types';
import { createDismemberedPartsGroup } from '../world/gore';

export interface HopperCallbacks {
  onPassengerSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onCompactOutcome?: (result: {
    injured: number;
    incapacitated: number;
    totalPeople: number;
    hadNonBin: boolean;
  }) => void;
  onOfficerBinned?: (entityId: string) => void;
  onTipWorkerIncapacitated?: (entityId: string) => void;
  onNonJobEscaped?: (entity: GrabbableEntity, worldPos: THREE.Vector3) => void;
  onMechSpill?: (worldPos: THREE.Vector3, rubbishCount: number) => void;
  onWaterPolluted?: (worldPos: THREE.Vector3) => void;
  onPassengerDrowned?: (entity: GrabbableEntity) => void;
  onGoreCompactGush?: (
    hopperWorldPos: THREE.Vector3,
    peopleCount: number,
    incapacitatedCount: number
  ) => void;
  onItemShredded?: (info: {
    kind: 'wood' | 'gore' | 'clean' | 'metal' | 'rubbish';
    count: number;
    entity?: GrabbableEntity;
    accentHex?: number;
  }) => void;
  onDeadDumpedGore?: (pos: THREE.Vector3) => void;
  onCarShredBlocked?: (entity: GrabbableEntity) => void;
  onAlienBeamedUp?: (worldPos: THREE.Vector3) => void;
}

export type HopperDropOffJobKind =
  | 'school'
  | 'hospital'
  | 'lifeguard'
  | 'taxi'
  | 'ski_patrol'
  | 'alpine_shuttle'
  | 'launch_pad'
  | 'containment'
  | 'smuggle_drop'
  | 'security_drop';

export interface DropOffResult {
  jobKind: HopperDropOffJobKind;
  relevantCount: number;
  escapedCount: number;
  stuckCount: number;
  injuredCount: number;
  incapacitatedCount: number;
}

type OccupantState =
  | 'riding'
  | 'climbing_up'
  | 'slipping_back'
  | 'vaulting_out'
  | 'running_off'
  | 'beaming_up';

type CompactedMaterialMode = 'rubbish' | 'people' | 'mixed';

interface HopperRubbishPiece {
  mesh: THREE.Mesh;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  radius: number;
  baseScale: number;
  inertiaFactor: number;
  frictionFactor: number;
  age: number;
  templateIdx: number;
}

interface FloatingLitterPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  waterY: number;
  phase: number;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface HopperOccupant {
  entity: GrabbableEntity;
  isPerson: boolean;
  health: HopperPassengerHealth;
  taxiDestination?: TaxiDestinationId;
  vipDestination?: AlpineShuttleDestId;
  underwaterTimer: number;
  underwaterSpeechCooldown: number;
  isSubmerged: boolean;
  state: OccupantState;
  localPos: THREE.Vector3;
  localVel: THREE.Vector3;
  baseScale: THREE.Vector3;
  yaw: number;
  leanX: number;
  leanZ: number;
  flailPhase: number;
  speechTimer: number;
  activeBubble: SpeechBubbleSource | null;
  statusHalo: THREE.Group | null;
  statusHaloKind: 'none' | 'injured' | 'incapacitated';
  dismemberedGroup: THREE.Group | null;
  delivered: boolean;
  treatedAsNonPayingLocal: boolean;
  dropOffJobKind?: HopperDropOffJobKind;
  beamAuraMesh: THREE.Mesh | null;
  carCrushedToCube: boolean;
  crushedCubeMesh: THREE.Group | null;
  // Climb-out / escape animation fields
  stateTimer: number;
  stateDuration: number;
  startDelay: number;
  willEscape: boolean;
  isAutoEscape: boolean;
  escapeAttemptCooldown: number;
  climbStartLocal: THREE.Vector3;
  climbTargetLocal: THREE.Vector3;
  vaultWorldPos: THREE.Vector3;
  vaultWorldVel: THREE.Vector3;
  runDir: THREE.Vector3;
  flopTimer: number;
  runYaw: number;
  shredTimer: number;
}

interface DetachedSpeechBubble {
  bubble: SpeechBubbleSource;
  followMesh?: THREE.Object3D;
  yOffset: number;
}

interface EjectedCubeVisual {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: THREE.Vector3;
  floorY?: number;
}

const RUBBISH_POOL_SIZE = 96;
const HOPPER_MIN_X = -0.82;
const HOPPER_MAX_X = 0.82;
const HOPPER_FLOOR_Y = 1.12;
const HOPPER_TOP_Y = 2.48;
const HOPPER_MIN_Z = -0.45;
const HOPPER_MAX_Z = 2.75;

const QUOTES_RUBBISH_DUMPED = [
  'EW! GARBAGE IN MY HAIR!',
  "HEY! DON'T DUMP RUBBISH ON ME!",
  'MY GOOD SHOES!',
  'IS THAT A BANANA PEEL ON MY HEAD?!',
  'GROSS! WATCH THE TRASH!',
];

const QUOTES_COMPACT_SCREAM = [
  "WAIT—DON'T COMPACT ME!!",
  'STOP THE CRUSHER!!',
  "I'M A PAYING PASSENGER!!",
  'NOT THE HYDRAULIC PADDLE!!',
  'HEY! STOP SQUISHING ME!!',
];

const QUOTES_SMELLY_KID = [
  'MUM SAID TAKE THE REAL BUS!',
  'THIS BUS SMELLS WEIRD!',
  'EW! GARBAGE ON MY BACKPACK!',
  'IS THAT A ROTTEN FISH?!',
];

const QUOTES_SMELLY_PATIENT = [
  'THIS IS NOT A REAL AMBULANCE!',
  'IT REEKS IN HERE!',
  'IS THAT A ROTTEN FISH?!',
  'THE SMELL IS MAKING IT WORSE!',
];

const QUOTES_SMELLY_LOCAL = [
  'IT REEKS IN HERE!',
  'IS THAT A ROTTEN FISH?!',
  'MY GOOD CLOTHES ARE RUINED!',
  'GET THIS TRASH OFF ME!',
];

const QUOTES_RIDE_KID = [
  'ARE WE THERE YET?!',
  'THIS BUS SMELLS WEIRD!',
  'BEST SCHOOL BUS EVER!',
  'FASTER! BELL RINGS SOON!',
];

const QUOTES_RIDE_PATIENT = [
  'FASTER! MY APPENDIX!',
  'IS THAT THE HOSPITAL YET?!',
  'OW! WATCH THE SPEED BUMPS!',
  'I NEED A REAL DOCTOR!',
];

const QUOTES_RIDE_LOCAL = [
  'LET ME OUT OF THIS BIN TRUCK!',
  "YOU'RE IN SO MUCH TROUBLE!",
  'STOP THIS TRUCK RIGHT NOW!',
  'I PAY MY RATES FOR THIS?!',
];

const QUOTES_RIDE_COP = [
  'LET ME OUT OF THIS BIN TRUCK!',
  "YOU'RE IN SO MUCH TROUBLE!",
  'DISPATCH! I AM INSIDE THE HOPPER!',
  'PULL OVER IMMEDIATELY!',
];

const QUOTES_RIDE_TIP_WORKER = [
  'CRACKING PRANK, BOSS! GREAT VIEW FROM IN HERE!',
  "HAHA! FAIR PLAY, SHOULD'VE WATCHED WHERE I WAS STANDING!",
  'TOP-NOTCH SCOOP, MATE! STILL SMELLS LIKE WORK!',
];

const QUOTES_ESCAPE_HEALTHY_KID = [
  'THANKS BUS DRIVER!',
  'MADE IT BEFORE THE BELL!',
  'BEST RIDE EVER!',
];

const QUOTES_ESCAPE_HEALTHY_PATIENT = [
  'MADE IT TO ER!',
  'THANKS... I THINK!',
  'DOCTOR! OVER HERE!',
];

const QUOTES_ESCAPE_HEALTHY_OTHER = [
  "I'M OUTTA HERE!",
  'FREEDOM!',
  'NEVER AGAIN!',
];

const QUOTES_ESCAPE_INJURED = [
  'OUCH... MADE IT!',
  'MY RIBS... FREEDOM!',
  'OW! SOMEBODY HELP ME!',
];

const QUOTES_STUCK_SLIP = [
  "I CAN'T CLIMB OUT!",
  'MY LEG!',
  'TOO SLIPPERY! HELP!',
  'OW! I SLIPPED BACK IN!',
];

const QUOTES_AUTO_ESCAPE_INJURED_SLIP = [
  "MY BACK! CAN'T REACH!",
  'STUCK IN THIS BIN TRUCK!',
];

const QUOTES_MECH_TRANSFORM_EJECT = [
  "WHOA! IT'S TRANSFORMING!!",
  'ABORT! ABORT!',
];

const QUOTES_ILLEGAL_DUMP_EJECT = [
  'HEY! YOU DUMPED US IN THE STREET!!',
  'OW! WATCH THE RUBBISH!!',
  'ILLEGAL DUMPING!! CALL THE COUNCIL!!',
];

const QUOTES_UNDERWATER_GARBLED = [
  'BLUB-GLRGL-BLUB!!',
  'GLUB-MRPH-GLUB!!',
  'MMPH-BUBBLES-GLRBG!!',
  'GLRGL-HELP-BLUB!!',
];

const QUOTES_RIDE_SWIMMER = [
  'TAKE ME BACK TO THE BEACH!',
  'THANKS FOR THE RESCUE, MATE!',
  'MY ARMS WERE SO TIRED!',
  'IS THIS THE LIFEGUARD TRUCK?!',
];

const QUOTES_RIDE_TAXI = [
  '5 STARS IF WE MAKE IT ALIVE!',
  'THIS TAXI SMELLS LIKE BINS!',
  'KEEP THE METER RUNNING, MATE!',
  'DROPPING ME AT THE RIGHT SPOT?!',
];

const QUOTES_ESCAPE_SWIMMER = [
  'DRY LAND! THANK YOU!',
  'BEST LIFEGUARD TRUCK EVER!',
  'BACK ON THE SAND!',
];

const QUOTES_ESCAPE_TAXI = [
  '5 STARS! GREAT RIDE!',
  'KEEP THE CHANGE, DRIVER!',
  'MADE IT IN ONE PIECE!',
];

const QUOTES_RIDE_STRANDED_SKIER = [
  'MY SKI BINDING SNAPPED! GET ME TO SKI PATROL!',
  "I CAN'T FEEL MY TOES IN THIS BIN TRUCK!",
  "PIZZA'D WHEN I SHOULD'VE FRENCH-FRIED!",
  'THIS SNOW AMBULANCE SMELLS LIKE OLD CHIPS!',
];

const QUOTES_RIDE_VIP_SKIER = [
  'CHAUFFEUR! TO THE APRÈS-SKI LODGE, PRONTO!',
  'MY DESIGNER PUFFER JACKET IS TOUCHING RUBBISH!',
  'IS THERE HOT CHOCOLATE IN THIS HOPPER?!',
  'THIS IS NOT THE HELI-SKI SHUTTLE I BOOKED!',
];

const QUOTES_RIDE_SKIER = [
  'HEY! I WAS JUST SHREDDING THE POW!',
  'WATCH THE CARBON-FIBRE SKIS!',
  'DROP ME BACK AT THE CHAIRLIFT!',
];

const QUOTES_ESCAPE_STRANDED_SKIER = [
  'SKI PATROL! FINALLY SOME HOT COCOA!',
  'THANKS FOR THE MOUNTAIN RESCUE, MATE!',
  'MY ANKLE SURVIVED THE BIN TRUCK!',
];

const QUOTES_ESCAPE_VIP_SKIER = [
  'APRÈS-SKI TIME! FIVE-STAR RUBBISH LIMO!',
  'KEEP THE SKI PASS! CHAMPAGNE AWAITS!',
  'BEST VIP SHUTTLE ON THE MOUNTAIN!',
];

const QUOTES_RIDE_ALIEN = [
  'SMUGGLE ME TO THE LAUNCH PAD! 🛸',
  'DO NOT LET AGENT K SCAN THIS HOPPER!',
  'FASTER! MY MOTHERSHIP LEAVES AT NINE!',
  'THIS EARTH VESSEL HAS PRIMITIVE SUSPENSION!',
];

const QUOTES_SMELLY_ALIEN = [
  'FASCINATING! EARTHLING BIOMASS SMELLS LIKE PLUTONIUM!',
  'IS THIS EARTH GARBAGE EDIBLE?!',
  'HIDE ME UNDER THE BANANA PEELS — MIB ARE LOOKING!',
];

const QUOTES_ESCAPE_ALIEN = [
  'FREEDOM! BEAM ME UP, EARTHLING! 🛸',
  'FIVE GALACTIC STARS! SEE YOU AT ROSWELL!',
  'TELL AGENT K HE MISSED ME!',
];

const QUOTES_RIDE_HAZMAT = [
  'STRAIGHT TO CONTAINMENT BUNKER! ☢️',
  'WATCH THE BUMPS — THIS SPECIMEN IS GLOWING!',
  'IS THIS HOPPER RATED FOR BIOHAZARD LEVEL 4?!',
  "MY GEIGER COUNTER WON'T STOP CLICKING!",
];

const QUOTES_SMELLY_HAZMAT = [
  'MY SPECIMEN IS CONTAMINATING THE BIN JUICE!',
  'WAIT — THE RUBBISH IS STARTING TO GLOW GREEN!',
  'HOPE THIS BIN TRUCK IS LEAD-LINED!',
];

const QUOTES_ESCAPE_HAZMAT = [
  'SPECIMEN SECURED! THANKS DRIVER! ☢️',
  'MADE IT TO BIO-LAB BEFORE MELTDOWN!',
  'TOP-NOTCH HAZMAT COURIER SERVICE!',
];

const QUOTES_RIDE_NUTTER = [
  'KEEP LOW! THE SATELLITES ARE TRACKING THIS BIN TRUCK!',
  'GET ME PAST THE FENCE — I NEED PROOF FOR MY PODCAST!',
  "DON'T YOU DARE SNITCH TO BASE SECURITY, MATE!",
  'MY TINFOIL HAT IS PICKING UP ALIEN WIFI!',
];

const QUOTES_SMELLY_NUTTER = [
  'GREAT DISGUISE! NOBODY WILL CHECK UNDER THIS RUBBISH!',
  'WAIT — IS THIS GOVERNMENT MIND-CONTROL GARBAGE?!',
  'SMELLS LIKE CLASSIFIED COVER-UP IN HERE!',
];

const QUOTE_NUTTER_SMUGGLE_DELIVERED =
  "WHOA!! I'M INSIDE AREA 51! HERE'S YOUR CASH!";

const QUOTE_NUTTER_SECURITY_SNITCHED =
  'HEY!! YOU SOLD ME OUT TO THE MEN IN BLACK!!';

const MAX_FLOATING_LITTER = 36;
const WATER_POLLUTION_INTERVAL = 0.55;
const DROWN_DURATION_SECONDS = 9.0;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function isPersonKind(kind: GrabbableKind): boolean {
  return (
    kind === 'local' ||
    kind === 'police_officer' ||
    kind === 'school_child' ||
    kind === 'patient' ||
    kind === 'swimmer' ||
    kind === 'taxi_passenger' ||
    kind === 'sunbather' ||
    kind === 'cyclist' ||
    kind === 'skier' ||
    kind === 'stranded_skier' ||
    kind === 'vip_skier' ||
    kind === 'roswell_alien' ||
    kind === 'hazmat_scientist' ||
    kind === 'conspiracy_nutter' ||
    kind === 'tip_worker'
  );
}

function isNonJobPersonKind(kind: GrabbableKind): boolean {
  return (
    kind === 'local' ||
    kind === 'police_officer' ||
    kind === 'sunbather' ||
    kind === 'cyclist' ||
    kind === 'skier' ||
    kind === 'tip_worker'
  );
}

function makeFlatMat(
  color: number,
  roughness = 0.8,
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

function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

export class HopperContentsManager {
  private readonly scene: THREE.Scene;
  private readonly truckRig: TruckVisualRig;
  private readonly callbacks: HopperCallbacks;

  private readonly rubbishPool: HopperRubbishPiece[] = [];
  private readonly rubbishTemplates: Array<{
    geo: THREE.BufferGeometry;
    mat: THREE.MeshStandardMaterial;
  }> = [];
  private glowGreenRubbishMat!: THREE.MeshStandardMaterial;
  private glowCyanRubbishMat!: THREE.MeshStandardMaterial;
  private radioactiveSludgeMat!: THREE.MeshStandardMaterial;
  private readonly floatingLitter: FloatingLitterPiece[] = [];
  private nextRubbishIdx = 0;
  private waterPollutionTimer = 0;

  private readonly occupants: HopperOccupant[] = [];
  private readonly detachedBubbles: DetachedSpeechBubble[] = [];
  private readonly ejectedCubes: EjectedCubeVisual[] = [];
  private readonly compactedPeopleBumps: THREE.Group;
  private readonly goreStainGroup: THREE.Group;
  private readonly goreStainPatches: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
    baseScale: THREE.Vector3;
    baseOpacity: number;
  }> = [];

  private goreEnabled = false;
  private goreStainLevel = 0;
  private woodChipperActive = false;
  private woodChipperTier = 0;
  private shredTickTimer = 0;
  private carBlockCooldown = 0;

  private hasCompactedRubbish = false;
  private hasCompactedPeople = false;
  private currentFillMode: CompactedMaterialMode = 'rubbish';
  private lastFillGoreApplied = false;

  private readonly prevTruckVel = new THREE.Vector3();
  private hasPrevVel = false;
  private elapsed = 0;
  private stoppedTimer = 0;
  private globalSpeechCooldown = 0;
  private bubbleCounter = 0;

  // Scratch vectors / quaternions to minimize per-frame allocations
  private readonly tmpAccWorld = new THREE.Vector3();
  private readonly tmpForceLocal = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    truckRig: TruckVisualRig,
    callbacks: HopperCallbacks = {}
  ) {
    this.scene = scene;
    this.truckRig = truckRig;
    this.callbacks = callbacks;

    this.initRubbishPool();
    this.compactedPeopleBumps = this.buildCompactedPeopleBumps();
    this.compactedPeopleBumps.visible = false;
    this.truckRig.hopperFillMesh.add(this.compactedPeopleBumps);

    this.goreStainGroup = this.buildGoreStainGroup();
    this.goreStainGroup.visible = false;
    this.truckRig.bodyGroup.add(this.goreStainGroup);

    // Ensure initial rubbish palette is consistent
    this.applyCompactedFillPalette('rubbish');
  }

  public setGoreEnabled(enabled: boolean): void {
    this.goreEnabled = enabled;
    this.updateGoreStainVisuals();
    this.refreshCompactedFillMode();

    for (let i = 0; i < this.occupants.length; i++) {
      this.syncDismemberedVisual(this.occupants[i]);
    }
  }

  public setWoodChipperActive(active: boolean): void {
    this.woodChipperActive = active;
    if (!active) {
      this.shredTickTimer = 0;
    }
  }

  public setWoodChipperTier(tier: number): void {
    this.woodChipperTier = Math.max(0, Math.floor(tier));
  }

  public isWoodChipperActive(): boolean {
    return this.woodChipperActive;
  }

  public hasAnyOccupants(): boolean {
    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (!occ.delivered && occ.state !== 'beaming_up') return true;
    }
    return false;
  }

  /**
   * Returns the minimum hopperFill % occupied by items the active woodchipper CANNOT shred
   * (e.g. vehicles when Wood Chipper is Level 1). Prevents the chipper from falsely draining
   * hopper fill to 0% while unshreddable cars are still sitting inside!
   */
  public getUnshreddableFillFloor(capacityMultiplier = 1): number {
    if (!this.woodChipperActive) return 0;
    const capMult = Math.max(0.5, capacityMultiplier);
    let total = 0;
    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (occ.state !== 'riding' && occ.state !== 'slipping_back') continue;
      if (occ.entity.kind === 'vehicle' && this.woodChipperTier < 2) {
        total += Math.max(26, occ.entity.hopperFillValue / capMult);
      }
    }
    return clamp(total, 0, 100);
  }

  public drainHopperFillForChipper(): boolean {
    if (!this.woodChipperActive) return false;
    for (let i = 0; i < this.rubbishPool.length; i++) {
      if (this.rubbishPool[i].active) return true;
    }
    if (this.hasCompactedRubbish || this.hasCompactedPeople) return true;
    for (let i = 0; i < this.occupants.length; i++) {
      const st = this.occupants[i].state;
      if (st === 'riding' || st === 'slipping_back') return true;
    }
    return false;
  }

  private buildGoreStainGroup(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'HopperGoreStains';

    const splatGeo = new THREE.CircleGeometry(0.36, 10);
    const pos = splatGeo.getAttribute('position');
    for (let i = 1; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const a = Math.atan2(y, x);
      const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.2 + Math.cos(a * 5 - 0.7) * 0.12;
      pos.setXY(i, x * wobble, y * wobble);
    }
    splatGeo.computeVertexNormals();

    // 8 glossy crimson splatter patches on inside walls, floor & tailgate drip edge
    const specs: Array<{
      pos: [number, number, number];
      rot: [number, number, number];
      scale: [number, number, number];
      color: number;
      opacity: number;
    }> = [
      // Left interior hopper wall
      { pos: [-0.935, 1.86, 0.82], rot: [0, Math.PI / 2, 0.3], scale: [1.35, 1.05, 1], color: 0x8f0812, opacity: 0.9 },
      { pos: [-0.935, 1.62, 2.08], rot: [0, Math.PI / 2, -0.5], scale: [1.5, 1.15, 1], color: 0x76060e, opacity: 0.88 },
      // Right interior hopper wall
      { pos: [0.935, 1.92, 1.38], rot: [0, -Math.PI / 2, 0.4], scale: [1.4, 1.1, 1], color: 0x990a14, opacity: 0.9 },
      { pos: [0.935, 1.56, 0.25], rot: [0, -Math.PI / 2, -0.35], scale: [1.2, 0.95, 1], color: 0x73060d, opacity: 0.86 },
      // Hopper floor crimson pools
      { pos: [-0.14, 1.038, 1.18], rot: [-Math.PI / 2, 0, 0.45], scale: [1.85, 1.55, 1], color: 0x78060e, opacity: 0.92 },
      { pos: [0.24, 1.038, 2.26], rot: [-Math.PI / 2, 0, -0.6], scale: [1.65, 1.4, 1], color: 0x8a0811, opacity: 0.9 },
      // Rear tailgate interior splatter
      { pos: [0.06, 1.92, 2.875], rot: [0, Math.PI, 0.2], scale: [1.45, 1.15, 1], color: 0x960a14, opacity: 0.9 },
      // Rear tailgate exterior drip edge (clearly visible from chase camera!)
      { pos: [-0.16, 2.22, 3.122], rot: [0, 0, -0.15], scale: [1.15, 1.55, 1], color: 0x9b0914, opacity: 0.92 },
    ];

    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const mat = new THREE.MeshStandardMaterial({
        color: s.color,
        roughness: 0.16,
        metalness: 0.14,
        flatShading: true,
        transparent: true,
        opacity: s.opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const mesh = new THREE.Mesh(splatGeo, mat);
      mesh.position.set(s.pos[0], s.pos[1], s.pos[2]);
      mesh.rotation.set(s.rot[0], s.rot[1], s.rot[2]);
      mesh.scale.set(s.scale[0], s.scale[1], s.scale[2]);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);

      this.goreStainPatches.push({
        mesh,
        mat,
        baseScale: new THREE.Vector3(s.scale[0], s.scale[1], s.scale[2]),
        baseOpacity: s.opacity,
      });
    }

    return group;
  }

  private updateGoreStainVisuals(): void {
    const visible = this.goreEnabled && this.goreStainLevel > 0.001;
    this.goreStainGroup.visible = visible;
    if (!visible) return;

    const lvl = clamp(this.goreStainLevel, 0, 1);
    const scaleFactor = 0.52 + 0.48 * lvl;
    const opacityFactor = 0.45 + 0.55 * lvl;

    for (let i = 0; i < this.goreStainPatches.length; i++) {
      const patch = this.goreStainPatches[i];
      patch.mesh.scale.set(
        patch.baseScale.x * scaleFactor,
        patch.baseScale.y * scaleFactor,
        patch.baseScale.z
      );
      patch.mat.opacity = patch.baseOpacity * opacityFactor;
    }
  }

  private getDismemberedColorsForKind(kind: GrabbableKind): {
    shirt: number;
    pants: number;
    skin: number;
  } {
    switch (kind) {
      case 'police_officer':
        return { shirt: 0x1e3a8a, pants: 0x0f172a, skin: 0xf0be95 };
      case 'school_child':
        return { shirt: 0xfacc15, pants: 0x2563eb, skin: 0xf4c7a1 };
      case 'patient':
        return { shirt: 0x99f6e4, pants: 0x5eead4, skin: 0xf1c29b };
      case 'swimmer':
        return { shirt: 0x06b6d4, pants: 0xf97316, skin: 0xe6ad82 };
      case 'sunbather':
        return { shirt: 0xf43f5e, pants: 0xfbbf24, skin: 0xdfa074 };
      case 'taxi_passenger':
        return { shirt: 0x8b5cf6, pants: 0x334155, skin: 0xefbe96 };
      case 'cyclist':
        return { shirt: 0x22c55e, pants: 0x1e293b, skin: 0xf2c29b };
      case 'skier':
        return { shirt: 0x38bdf8, pants: 0x1e293b, skin: 0xf4c7a1 };
      case 'stranded_skier':
        return { shirt: 0xf97316, pants: 0x334155, skin: 0xf1c29b };
      case 'vip_skier':
        return { shirt: 0xd946ef, pants: 0xf8fafc, skin: 0xf3c6a0 };
      case 'roswell_alien':
        return { shirt: 0x94a3b8, pants: 0x64748b, skin: 0xcbd5e1 };
      case 'hazmat_scientist':
        return { shirt: 0xfacc15, pants: 0xeab308, skin: 0xf2c29b };
      case 'conspiracy_nutter':
        return { shirt: 0x4d7c0f, pants: 0x3f3f46, skin: 0xf1c29b };
      case 'tip_worker':
        return { shirt: 0xa3e635, pants: 0x1e293b, skin: 0xf1c29b };
      default:
        return { shirt: 0xe63946, pants: 0x2b59c3, skin: 0xf2c29b };
    }
  }

  private syncDismemberedVisual(occ: HopperOccupant): void {
    if (!occ.isPerson) return;

    const shouldShowDismembered =
      this.goreEnabled &&
      occ.health === 'incapacitated' &&
      (occ.state === 'riding' || occ.state === 'slipping_back');

    if (shouldShowDismembered) {
      if (!occ.dismemberedGroup) {
        const colors = this.getDismemberedColorsForKind(occ.entity.kind);
        const partsGroup = createDismemberedPartsGroup(
          colors.shirt,
          colors.pants,
          colors.skin
        );
        partsGroup.position.copy(occ.localPos);
        this.truckRig.bodyGroup.add(partsGroup);
        occ.dismemberedGroup = partsGroup;
      }
      if (occ.dismemberedGroup.parent !== this.truckRig.bodyGroup) {
        this.truckRig.bodyGroup.add(occ.dismemberedGroup);
      }
      occ.dismemberedGroup.visible = true;
      occ.entity.mesh.visible = false;
    } else {
      if (occ.dismemberedGroup) {
        occ.dismemberedGroup.visible = false;
      }
      if (occ.state === 'riding' || occ.state === 'climbing_up' || occ.state === 'slipping_back') {
        occ.entity.mesh.visible = true;
      }
    }
  }

  private initRubbishPool(): void {
    const templates: Array<{ geo: THREE.BufferGeometry; color: number; radius: number }> = [
      // Chunky tied garbage sacks (black & garden green — form visual bulk inside the hopper!)
      { geo: new THREE.DodecahedronGeometry(0.18, 0), color: 0x242a33, radius: 0.17 },
      { geo: new THREE.DodecahedronGeometry(0.16, 0), color: 0x3b4856, radius: 0.155 },
      { geo: new THREE.DodecahedronGeometry(0.17, 0), color: 0x4f7d3a, radius: 0.16 },
      // Cardboard boxes & takeout cartons
      { geo: new THREE.BoxGeometry(0.32, 0.18, 0.25), color: 0xb98b5b, radius: 0.165 },
      { geo: new THREE.BoxGeometry(0.26, 0.13, 0.30), color: 0xd99b52, radius: 0.155 },
      // Milk cartons & bundled newspapers
      { geo: new THREE.BoxGeometry(0.15, 0.28, 0.15), color: 0xe8edf0, radius: 0.135 },
      { geo: new THREE.BoxGeometry(0.24, 0.08, 0.20), color: 0xd4d8de, radius: 0.13 },
      // Soda cans & bottles
      { geo: new THREE.CylinderGeometry(0.08, 0.08, 0.21, 6), color: 0xe05246, radius: 0.115 },
      { geo: new THREE.CylinderGeometry(0.08, 0.08, 0.21, 6), color: 0x2a9fd6, radius: 0.115 },
      { geo: new THREE.CylinderGeometry(0.075, 0.075, 0.20, 6), color: 0x52b788, radius: 0.11 },
      // Banana peels / bright organic scraps
      { geo: new THREE.ConeGeometry(0.10, 0.27, 5), color: 0xf4c430, radius: 0.12 },
    ];

    const mats = templates.map((t) => makeFlatMat(t.color, 0.84, 0.06));
    for (let i = 0; i < templates.length; i++) {
      this.rubbishTemplates.push({ geo: templates[i].geo, mat: mats[i] });
    }
    this.glowGreenRubbishMat = makeFlatMat(0x39ff14, 0.25, 0.12, 0x22c55e, 1.35);
    this.glowCyanRubbishMat = makeFlatMat(0x22d3ee, 0.22, 0.25, 0x06b6d4, 1.35);
    this.radioactiveSludgeMat = makeFlatMat(0x39ff14, 0.28, 0.1, 0x39ff14, 0.7);

    for (let i = 0; i < RUBBISH_POOL_SIZE; i++) {
      const tIdx = i % templates.length;
      const tpl = templates[tIdx];
      const mesh = new THREE.Mesh(tpl.geo, mats[tIdx]);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.truckRig.bodyGroup.add(mesh);

      this.rubbishPool.push({
        mesh,
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        radius: tpl.radius,
        baseScale: 0.92 + (i % 5) * 0.09,
        inertiaFactor: 0.36 + ((i * 37) % 100) * 0.0034, // 0.36..0.70 unique per piece
        frictionFactor: 0.72 + ((i * 53) % 100) * 0.006, // 0.72..1.32 unique per piece
        age: 0,
        templateIdx: tIdx,
      });
    }
  }

  private buildCompactedPeopleBumps(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'CompactedPeopleBumps';

    const sneakerMat = makeFlatMat(0xfacc15, 0.7);
    const soleMat = makeFlatMat(0xf8fafc, 0.8);
    const capMat = makeFlatMat(0xe63946, 0.72);
    const denimMat = makeFlatMat(0x2b59c3, 0.85);
    const slipperMat = makeFlatMat(0xff8fab, 0.82);

    // Protruding yellow sneaker sticking out of mound top
    const sneaker = new THREE.Group();
    const shoeUpper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.28), sneakerMat);
    const shoeSole = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.04, 0.3), soleMat);
    shoeSole.position.y = -0.07;
    sneaker.add(shoeUpper, shoeSole);
    sneaker.position.set(-0.42, 1.18, -0.55);
    sneaker.rotation.set(0.65, 0.4, -0.5);
    group.add(sneaker);

    // Protruding baseball cap
    const cap = new THREE.Group();
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.13, 8), capMat);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.18), capMat);
    brim.position.set(0, -0.04, 0.16);
    cap.add(crown, brim);
    cap.position.set(0.36, 1.22, 0.28);
    cap.rotation.set(-0.35, -0.8, 0.42);
    group.add(cap);

    // Protruding denim fabric fold / knee lump
    const denimBump = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), denimMat);
    denimBump.scale.set(1.2, 0.7, 1.1);
    denimBump.position.set(0.05, 1.24, -0.15);
    group.add(denimBump);

    // Protruding pink slipper near rear edge
    const slipper = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.28), slipperMat);
    slipper.position.set(-0.28, 1.15, 0.92);
    slipper.rotation.set(0.45, 0.9, 0.3);
    group.add(slipper);

    return group;
  }

  private buildStatusHalo(kind: 'injured' | 'incapacitated', isChild: boolean): THREE.Group {
    const halo = new THREE.Group();
    const headY = isChild ? 0.62 : 0.86;

    if (kind === 'injured') {
      // Cartoon white head bandage wrap
      const bandageMat = makeFlatMat(0xf8fafc, 0.88);
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(isChild ? 0.19 : 0.235, isChild ? 0.19 : 0.235, 0.09, 8),
        bandageMat
      );
      band.position.y = isChild ? 0.48 : 0.66;
      band.rotation.z = 0.14;
      halo.add(band);

      // Spinning yellow cartoon stars above head
      const starRing = new THREE.Group();
      starRing.name = 'SpinningHalo';
      starRing.position.y = headY + 0.16;
      const starMat = makeFlatMat(0xfacc15, 0.3, 0.15, 0xf59e0b, 0.9);
      const starGeo = new THREE.OctahedronGeometry(0.075, 0);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const star = new THREE.Mesh(starGeo, starMat);
        star.position.set(Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24);
        starRing.add(star);
      }
      halo.add(starRing);
    } else {
      // Cartoon red X-halo spinning above squashed occupant
      const xRing = new THREE.Group();
      xRing.name = 'SpinningHalo';
      xRing.position.y = headY + 0.22;
      const redMat = makeFlatMat(0xef4444, 0.35, 0.1, 0xdc2626, 1.1);
      for (const offset of [-0.18, 0.18]) {
        const xGroup = new THREE.Group();
        xGroup.position.set(offset, 0, 0);
        const bar1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.045), redMat);
        bar1.rotation.z = Math.PI / 4;
        const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.045), redMat);
        bar2.rotation.z = -Math.PI / 4;
        xGroup.add(bar1, bar2);
        xRing.add(xGroup);
      }
      halo.add(xRing);
    }

    return halo;
  }

  private applyStatusVisual(occ: HopperOccupant): void {
    if (!occ.isPerson) return;

    const desiredKind: 'none' | 'injured' | 'incapacitated' =
      occ.health === 'healthy' ? 'none' : occ.health;

    if (occ.statusHaloKind !== desiredKind) {
      if (occ.statusHalo) {
        occ.entity.mesh.remove(occ.statusHalo);
        occ.statusHalo = null;
      }
      occ.statusHaloKind = desiredKind;
      if (desiredKind !== 'none') {
        const isChild = occ.entity.kind === 'school_child';
        const halo = this.buildStatusHalo(desiredKind, isChild);
        occ.entity.mesh.add(halo);
        occ.statusHalo = halo;
      }
    }

    // Store health flag in userData so SideJobsManager can sync limb posture cleanly
    occ.entity.mesh.userData.hopperHealth = occ.health;

    if (occ.health === 'incapacitated') {
      occ.entity.mesh.userData.isDead = true;
      occ.entity.mesh.scale.set(
        occ.baseScale.x * 1.15,
        occ.baseScale.y * 0.38,
        occ.baseScale.z * 1.15
      );
      occ.activeBubble = null;
    } else if (occ.health === 'injured') {
      occ.entity.mesh.scale.copy(occ.baseScale);
    } else {
      occ.entity.mesh.scale.copy(occ.baseScale);
    }

    this.syncDismemberedVisual(occ);
  }

  private static readonly compactedBaleTexCache = new Map<string, THREE.CanvasTexture>();

  private static getCompactedBaleTexture(
    mode: CompactedMaterialMode,
    useGore: boolean
  ): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = `${mode}|${useGore ? 'gore' : 'clean'}`;
    const cached = HopperContentsManager.compactedBaleTexCache.get(key);
    if (cached) return cached;

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    let seed = mode === 'people' ? 4421 : mode === 'mixed' ? 7717 : 1337;
    if (useGore) seed += 991;
    const rng = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    // Base compacted ground tone
    if (mode === 'people' && useGore) {
      ctx.fillStyle = '#5c070f';
    } else if (mode === 'mixed' && useGore) {
      ctx.fillStyle = '#3c1e1e';
    } else if (mode === 'people') {
      ctx.fillStyle = '#3f3d47';
    } else {
      ctx.fillStyle = '#2d333b';
    }
    ctx.fillRect(0, 0, size, size);

    const drawBlob = (cx: number, cy: number, rx: number, ry: number, col: string) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rng() * Math.PI);
      ctx.fillStyle = col;
      ctx.beginPath();
      const lobes = 7;
      for (let i = 0; i <= lobes; i++) {
        const a = (i / lobes) * Math.PI * 2;
        const sc = 0.72 + rng() * 0.45;
        const px = Math.cos(a) * rx * sc;
        const py = Math.sin(a) * ry * sc;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    if (mode === 'rubbish' || mode === 'mixed') {
      // Matted black bin bags, crushed damp cardboard, olive compost & grime folds
      const bagColors = [
        'rgba(34, 40, 48, 0.86)',
        'rgba(50, 58, 68, 0.8)',
        'rgba(104, 80, 54, 0.78)',
        'rgba(66, 82, 48, 0.74)',
        'rgba(78, 70, 58, 0.72)',
      ];
      for (let i = 0; i < 68; i++) {
        drawBlob(
          rng() * size,
          rng() * size,
          12 + rng() * 26,
          8 + rng() * 18,
          bagColors[Math.floor(rng() * bagColors.length)]
        );
      }
      // Subtle plastic bag crease highlights & compacted fold lines
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 42; i++) {
        const x0 = rng() * size;
        const y0 = rng() * size;
        ctx.strokeStyle =
          rng() < 0.5 ? 'rgba(20, 24, 28, 0.45)' : 'rgba(170, 182, 194, 0.16)';
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(
          x0 + (rng() - 0.5) * 36,
          y0 + (rng() - 0.5) * 36,
          x0 + (rng() - 0.5) * 52,
          y0 + (rng() - 0.5) * 52
        );
        ctx.stroke();
      }
    }

    if (mode === 'people' || mode === 'mixed') {
      if (useGore) {
        // Organic crimson gore clots, wet streaks & torn clothing shreds (zero blocky triangles!)
        const goreCount = mode === 'people' ? 84 : 46;
        const goreCols = [
          'rgba(128, 8, 16, 0.86)',
          'rgba(92, 5, 11, 0.88)',
          'rgba(164, 14, 24, 0.78)',
          'rgba(66, 4, 9, 0.86)',
          'rgba(148, 22, 28, 0.72)',
        ];
        for (let i = 0; i < goreCount; i++) {
          drawBlob(
            rng() * size,
            rng() * size,
            10 + rng() * 24,
            7 + rng() * 18,
            goreCols[Math.floor(rng() * goreCols.length)]
          );
        }
        // Embedded dark denim & fabric scraps tucked inside the gore
        const clothCols = ['rgba(36, 56, 98, 0.78)', 'rgba(54, 48, 62, 0.75)', 'rgba(140, 118, 86, 0.65)'];
        for (let i = 0; i < 16; i++) {
          drawBlob(
            rng() * size,
            rng() * size,
            8 + rng() * 14,
            5 + rng() * 10,
            clothCols[Math.floor(rng() * clothCols.length)]
          );
        }
        // Glossy wet arterial streaks & splatter flecks
        for (let i = 0; i < 48; i++) {
          const sx = rng() * size;
          const sy = rng() * size;
          ctx.fillStyle =
            rng() < 0.6 ? 'rgba(196, 22, 34, 0.58)' : 'rgba(42, 2, 6, 0.62)';
          ctx.beginPath();
          ctx.arc(sx, sy, 1.8 + rng() * 5.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Clean mode: matted denim, hoodies, wool & cloth folds (cohesive, never neon triangles!)
        const fabricCols = [
          'rgba(48, 74, 122, 0.82)',
          'rgba(84, 62, 92, 0.78)',
          'rgba(116, 74, 58, 0.76)',
          'rgba(62, 86, 76, 0.78)',
          'rgba(96, 88, 72, 0.76)',
          'rgba(52, 56, 68, 0.84)',
        ];
        const count = mode === 'people' ? 70 : 34;
        for (let i = 0; i < count; i++) {
          drawBlob(
            rng() * size,
            rng() * size,
            10 + rng() * 20,
            7 + rng() * 14,
            fabricCols[Math.floor(rng() * fabricCols.length)]
          );
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    HopperContentsManager.compactedBaleTexCache.set(key, tex);
    return tex;
  }

  private applyCompactedFillPalette(mode: CompactedMaterialMode): void {
    this.currentFillMode = mode;
    const useGoreCrimson = this.goreEnabled && this.hasCompactedPeople && mode !== 'rubbish';
    this.lastFillGoreApplied = useGoreCrimson;

    const fillMesh = this.truckRig.hopperFillMesh;
    const fillMat = fillMesh.material;
    if (fillMat instanceof THREE.MeshStandardMaterial) {
      const baleTex = HopperContentsManager.getCompactedBaleTexture(mode, useGoreCrimson);
      fillMat.vertexColors = false;
      fillMat.flatShading = false;
      if (baleTex) {
        fillMat.map = baleTex;
        fillMat.color.setHex(0xffffff);
      } else {
        fillMat.map = null;
        fillMat.color.setHex(
          useGoreCrimson ? 0x6e0810 : mode === 'people' ? 0x4b5563 : 0x353c45
        );
      }
      fillMat.roughness = useGoreCrimson ? 0.3 : 0.88;
      fillMat.metalness = useGoreCrimson ? 0.12 : 0.04;
      fillMat.needsUpdate = true;
    }
    this.compactedPeopleBumps.visible = mode === 'people' || mode === 'mixed';
  }

  private refreshCompactedFillMode(): void {
    const desired: CompactedMaterialMode =
      this.hasCompactedPeople && this.hasCompactedRubbish
        ? 'mixed'
        : this.hasCompactedPeople
          ? 'people'
          : 'rubbish';
    const desiredGore = this.goreEnabled && this.hasCompactedPeople && desired !== 'rubbish';
    if (desired !== this.currentFillMode || desiredGore !== this.lastFillGoreApplied) {
      this.applyCompactedFillPalette(desired);
    } else {
      this.compactedPeopleBumps.visible = desired === 'people' || desired === 'mixed';
    }
  }

  private triggerOccupantBubble(
    occ: HopperOccupant,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration = 3.0
  ): void {
    // Incapacitated occupants are completely silent
    if (occ.health === 'incapacitated') return;

    this.truckRig.root.updateMatrixWorld(true);
    occ.entity.mesh.getWorldPosition(this.tmpWorldPos);
    const bubble: SpeechBubbleSource = {
      id: `hopper_bubble_${++this.bubbleCounter}`,
      text,
      worldPos: new THREE.Vector3(
        this.tmpWorldPos.x,
        this.tmpWorldPos.y + (occ.entity.kind === 'school_child' ? 0.95 : 1.15),
        this.tmpWorldPos.z
      ),
      mood,
      ttl: duration,
      maxTtl: duration,
    };
    occ.activeBubble = bubble;
    this.callbacks.onPassengerSpeak?.(bubble, isPanic);
  }

  public addRubbishVisuals(count: number, isRadioactive = false): void {
    this.spawnRubbishVisualsInternal(
      count,
      isRadioactive ? this.radioactiveSludgeMat : null
    );
  }

  public addGlowingRubbishVisuals(count: number, variant: 'green' | 'cyan'): void {
    this.spawnRubbishVisualsInternal(
      count,
      variant === 'green' ? this.glowGreenRubbishMat : this.glowCyanRubbishMat
    );
  }

  private spawnRubbishVisualsInternal(
    count: number,
    overrideMat: THREE.MeshStandardMaterial | null
  ): void {
    const toSpawn = Math.max(0, Math.min(count, RUBBISH_POOL_SIZE));
    for (let n = 0; n < toSpawn; n++) {
      // Prefer inactive piece, else recycle round-robin
      let slot: HopperRubbishPiece | null = null;
      for (let k = 0; k < RUBBISH_POOL_SIZE; k++) {
        const idx = (this.nextRubbishIdx + k) % RUBBISH_POOL_SIZE;
        if (!this.rubbishPool[idx].active) {
          slot = this.rubbishPool[idx];
          this.nextRubbishIdx = (idx + 1) % RUBBISH_POOL_SIZE;
          break;
        }
      }
      if (!slot) {
        slot = this.rubbishPool[this.nextRubbishIdx];
        this.nextRubbishIdx = (this.nextRubbishIdx + 1) % RUBBISH_POOL_SIZE;
      }

      slot.active = true;
      slot.age = 0;
      slot.mesh.material = overrideMat ?? this.rubbishTemplates[slot.templateIdx].mat;
      slot.pos.set(
        (Math.random() - 0.5) * 1.24,
        2.28 + Math.random() * 0.34,
        0.05 + Math.random() * 1.95
      );
      slot.vel.set(
        (Math.random() - 0.5) * 1.6,
        -0.8 - Math.random() * 1.6,
        (Math.random() - 0.5) * 1.8
      );
      slot.rotVel.set(
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 11
      );
      slot.mesh.position.copy(slot.pos);
      slot.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      slot.mesh.scale.setScalar(slot.baseScale);
      slot.mesh.visible = true;
    }

    // Disgusted protest bubbles if conscious people are inside the hopper!
    let protested = 0;
    for (let i = 0; i < this.occupants.length && protested < 2; i++) {
      const occ = this.occupants[i];
      if (!occ.isPerson || occ.state !== 'riding' || occ.health === 'incapacitated') continue;
      this.triggerOccupantBubble(
        occ,
        pickRandom(QUOTES_RUBBISH_DUMPED),
        occ.entity.kind === 'police_officer' ? 'police' : 'furious',
        true,
        3.1
      );
      occ.speechTimer = 3.5 + Math.random() * 2.5;
      protested++;
    }
  }

  private extractCarPaintColor(root: THREE.Object3D): number {
    let fallbackColor: number | null = null;
    const hsl = { h: 0, s: 0, l: 0 };
    let vibrantColor: number | null = null;

    root.traverse((obj) => {
      if (vibrantColor !== null) return;
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!(mat instanceof THREE.MeshStandardMaterial)) return;
      if (mat.transparent && mat.opacity < 0.85) return;

      mat.color.getHSL(hsl);
      // Prefer saturated mid-tone body paint over dark rubber tyres, black trim, or sky-blue glass
      if (hsl.s > 0.28 && hsl.l > 0.18 && hsl.l < 0.82) {
        vibrantColor = mat.color.getHex();
      } else if (fallbackColor === null && hsl.l > 0.24 && hsl.l < 0.92) {
        fallbackColor = mat.color.getHex();
      }
    });

    return vibrantColor ?? fallbackColor ?? 0xdc2626;
  }

  private buildCrushedCarCube(paintColor: number): THREE.Group {
    const group = new THREE.Group();
    group.name = 'CrushedCarCube';

    // 1. Crinkled 1.15 x 0.88 x 1.15 low-poly scrap-metal cube in the car's paint color
    const cubeGeo = new THREE.BoxGeometry(1.15, 0.88, 1.15, 3, 2, 3);
    const pos = cubeGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const h1 = hash3(vx * 7.1 + 1.3, vy * 5.7, vz * 6.3) - 0.5;
      const h2 = hash3(vx * 4.9, vy * 8.3 + 2.1, vz * 5.1) - 0.5;
      const h3 = hash3(vx * 6.1, vy * 4.3, vz * 7.9 + 3.7) - 0.5;
      pos.setXYZ(i, vx + h1 * 0.11, vy + h2 * 0.08, vz + h3 * 0.11);
    }
    cubeGeo.computeVertexNormals();

    const paintMat = new THREE.MeshStandardMaterial({
      color: paintColor,
      roughness: 0.44,
      metalness: 0.58,
      flatShading: true,
    });
    const darkMetalMat = makeFlatMat(0x252a33, 0.55, 0.72);
    const chromeMat = makeFlatMat(0xdce4ee, 0.2, 0.88);
    const tireMat = makeFlatMat(0x14171d, 0.9, 0.06);
    const rimMat = makeFlatMat(0xcbd5e1, 0.28, 0.82);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      roughness: 0.16,
      metalness: 0.35,
      flatShading: true,
      transparent: true,
      opacity: 0.82,
    });
    const taillightMat = makeFlatMat(0xef4444, 0.3, 0.15, 0x991b1b, 0.25);
    const headlightMat = makeFlatMat(0xfef08a, 0.25, 0.2, 0xfde047, 0.25);

    const core = new THREE.Mesh(cubeGeo, paintMat);
    core.castShadow = true;
    core.receiveShadow = true;
    group.add(core);

    // 2. Compressed dark chassis fold layers & crumpled fender ribs
    const fold1 = new THREE.Mesh(new THREE.BoxGeometry(1.21, 0.11, 1.06), darkMetalMat);
    fold1.position.set(0, -0.24, 0.02);
    fold1.rotation.set(0.05, 0.04, -0.07);
    group.add(fold1);

    const fold2 = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.09, 1.2), darkMetalMat);
    fold2.position.set(0.02, 0.18, 0);
    fold2.rotation.set(-0.08, -0.05, 0.06);
    group.add(fold2);

    // 3. Flattened wheel rims embedded into the side & front faces
    const wheelSpecs: Array<{
      pos: [number, number, number];
      rot: [number, number, number];
    }> = [
      { pos: [-0.57, -0.14, 0.24], rot: [0.18, 0.08, Math.PI / 2] },
      { pos: [0.57, 0.08, -0.22], rot: [-0.22, -0.1, Math.PI / 2] },
      { pos: [-0.56, 0.2, -0.26], rot: [0.28, -0.12, Math.PI / 2] },
      { pos: [0.56, -0.22, 0.28], rot: [-0.14, 0.12, Math.PI / 2] },
    ];
    for (let w = 0; w < wheelSpecs.length; w++) {
      const ws = wheelSpecs[w];
      const wheelGrp = new THREE.Group();
      wheelGrp.position.set(ws.pos[0], ws.pos[1], ws.pos[2]);
      wheelGrp.rotation.set(ws.rot[0], ws.rot[1], ws.rot[2]);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.21, 0.11, 10), tireMat);
      tire.scale.set(1.08, 1, 0.84); // squashed oval tire!
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.13, 8), rimMat);
      rim.scale.set(1.05, 1, 0.85);
      wheelGrp.add(tire, rim);
      group.add(wheelGrp);
    }

    // 4. Crooked chrome bumper bars protruding across front & rear faces
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.11, 0.12), chromeMat);
    frontBumper.position.set(0.03, -0.28, 0.59);
    frontBumper.rotation.set(0.1, 0.06, -0.16);
    frontBumper.castShadow = true;
    group.add(frontBumper);

    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.1, 0.11), chromeMat);
    rearBumper.position.set(-0.04, 0.22, -0.59);
    rearBumper.rotation.set(-0.08, -0.09, 0.2);
    rearBumper.castShadow = true;
    group.add(rearBumper);

    // 5. Cracked windshield glass strips embedded into the top & front faces
    const glassStripTop = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.05, 0.44), glassMat);
    glassStripTop.position.set(-0.06, 0.445, 0.08);
    glassStripTop.rotation.set(0.08, 0.24, -0.06);
    group.add(glassStripTop);

    const glassStripFront = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.28, 0.05), glassMat);
    glassStripFront.position.set(0.08, 0.16, 0.585);
    glassStripFront.rotation.set(-0.08, -0.05, 0.14);
    group.add(glassStripFront);

    // Dark jagged crack lines across the glass strips
    const crack1 = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.02, 0.065), darkMetalMat);
    crack1.position.set(0.06, 0.17, 0.59);
    crack1.rotation.z = -0.45;
    const crack2 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.025), darkMetalMat);
    crack2.position.set(-0.05, 0.455, 0.1);
    crack2.rotation.y = 0.72;
    group.add(crack1, crack2);

    // 6. Squished headlight & taillight corners
    const headLamp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.08), headlightMat);
    headLamp.position.set(-0.38, -0.04, 0.58);
    headLamp.rotation.z = 0.22;
    const tailLamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.11, 0.08), taillightMat);
    tailLamp.position.set(0.36, -0.06, -0.58);
    tailLamp.rotation.z = -0.18;
    group.add(headLamp, tailLamp);

    return group;
  }

  public addEntity(
    entity: GrabbableEntity,
    initialHealth?: HopperPassengerHealth,
    taxiDestination?: TaxiDestinationId,
    vipDestination?: AlpineShuttleDestId
  ): void {
    // Avoid double-adding same entity
    if (this.occupants.some((o) => o.entity.id === entity.id)) {
      return;
    }

    // Park physics body safely away while riding inside the hopper
    entity.isInHopper = true;
    entity.isGrabbed = false;
    entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
    entity.body.collisionFilterMask = 0;
    entity.body.velocity.set(0, 0, 0);
    entity.body.angularVelocity.set(0, 0, 0);
    entity.body.force.set(0, 0, 0);
    entity.body.torque.set(0, 0, 0);
    entity.body.position.set(0, -60, 0);
    entity.body.sleep();

    const isPerson = isPersonKind(entity.kind);
    const isVehicle = entity.kind === 'vehicle';
    const alreadyDelivered = Boolean(entity.mesh.userData?.alreadyDelivered);
    const health: HopperPassengerHealth =
      initialHealth ??
      (!alreadyDelivered &&
      (entity.kind === 'patient' || entity.kind === 'stranded_skier')
        ? 'injured'
        : 'healthy');
    const resolvedTaxiDest: TaxiDestinationId | undefined = alreadyDelivered
      ? undefined
      : (taxiDestination ??
        (entity.mesh.userData?.taxiDestination as TaxiDestinationId | undefined));
    const resolvedVipDest: AlpineShuttleDestId | undefined = alreadyDelivered
      ? undefined
      : (vipDestination ??
        (entity.mesh.userData?.vipDestination as AlpineShuttleDestId | undefined));

    // Re-parent mesh into truckRig.bodyGroup while keeping it clearly visible!
    this.truckRig.bodyGroup.add(entity.mesh);
    entity.mesh.visible = true;

    const scaleFactor = isVehicle
      ? 0.56
      : isPerson
        ? entity.kind === 'school_child'
          ? 1.0
          : 0.92
        : 0.78;
    const baseScale = new THREE.Vector3(scaleFactor, scaleFactor, scaleFactor);
    entity.mesh.scale.copy(baseScale);

    // Spread occupants cleanly across the open hopper bed
    const slotIndex = this.occupants.filter((o) => o.state === 'riding').length;
    const col = slotIndex % 2 === 0 ? -1 : 1;
    const row = Math.floor(slotIndex / 2) % 3;
    const localX = isVehicle
      ? clamp((Math.random() - 0.5) * 0.24, -0.2, 0.2)
      : clamp(col * 0.34 + (Math.random() - 0.5) * 0.16, -0.58, 0.58);
    const localZ = isVehicle
      ? clamp(1.18 + (slotIndex % 2) * 0.42 + (Math.random() - 0.5) * 0.2, 0.75, 1.85)
      : clamp(0.45 + row * 0.78 + (Math.random() - 0.5) * 0.25, 0.05, 2.38);
    const localY = isVehicle ? 1.98 : isPerson ? 2.1 : 1.75;

    const occ: HopperOccupant = {
      entity,
      isPerson,
      health,
      taxiDestination: resolvedTaxiDest,
      vipDestination: resolvedVipDest,
      underwaterTimer: 0,
      underwaterSpeechCooldown: 0,
      isSubmerged: false,
      state: 'riding',
      localPos: new THREE.Vector3(localX, localY, localZ),
      localVel: new THREE.Vector3((Math.random() - 0.5) * 0.5, -1.2, (Math.random() - 0.5) * 0.5),
      baseScale,
      yaw: isVehicle
        ? (Math.random() - 0.5) * 0.24
        : Math.PI + (Math.random() - 0.5) * 0.7, // Roughly facing rear/camera so player sees faces!
      leanX: 0,
      leanZ: 0,
      flailPhase: Math.random() * Math.PI * 2,
      speechTimer: 2.8 + Math.random() * 3.0,
      activeBubble: null,
      statusHalo: null,
      statusHaloKind: 'none',
      dismemberedGroup: null,
      delivered: false,
      treatedAsNonPayingLocal: alreadyDelivered,
      dropOffJobKind: undefined,
      beamAuraMesh: null,
      carCrushedToCube: false,
      crushedCubeMesh: null,
      stateTimer: 0,
      stateDuration: 1,
      startDelay: 0,
      willEscape: false,
      isAutoEscape: false,
      escapeAttemptCooldown: 0,
      climbStartLocal: new THREE.Vector3(),
      climbTargetLocal: new THREE.Vector3(),
      vaultWorldPos: new THREE.Vector3(),
      vaultWorldVel: new THREE.Vector3(),
      runDir: new THREE.Vector3(),
      flopTimer: 0,
      runYaw: 0,
      shredTimer: 0,
    };

    this.applyStatusVisual(occ);
    occ.entity.mesh.position.copy(occ.localPos);
    occ.entity.mesh.rotation.set(isVehicle ? 0.32 : 0, occ.yaw, 0);

    this.occupants.push(occ);

    if (entity.kind === 'radioactive_barrel' || Boolean(entity.mesh.userData?.isRadioactive)) {
      this.addRubbishVisuals(8, true);
    } else if (entity.kind === 'mini_ufo') {
      this.addGlowingRubbishVisuals(8, 'cyan');
    }

    if (entity.kind === 'police_officer') {
      this.callbacks.onOfficerBinned?.(entity.id);
    }
  }

  public onCompactorTriggered(
    compactedFloor: number,
    hasRubbish: boolean,
    compactorTier = 0
  ): { injured: number; incapacitated: number; totalPeople: number } {
    const slabTopY = HOPPER_FLOOR_Y + clamp(compactedFloor / 100, 0, 1) * 0.85;

    // 1. Squish loose rubbish downward & absorb ~half of active loose pieces into compacted slab
    let activeCount = 0;
    let absorbed = 0;
    for (let i = 0; i < this.rubbishPool.length; i++) {
      const p = this.rubbishPool[i];
      if (!p.active) continue;
      activeCount++;
      if (activeCount % 2 === 0) {
        p.active = false;
        p.mesh.visible = false;
        absorbed++;
      } else {
        p.pos.y = Math.min(p.pos.y, slabTopY + p.radius + 0.12);
        p.pos.z = clamp(p.pos.z + 0.55, HOPPER_MIN_Z + p.radius, HOPPER_MAX_Z - p.radius);
        p.vel.set((Math.random() - 0.5) * 1.4, 0.8 + Math.random() * 1.2, 1.5);
        p.mesh.scale.set(p.baseScale * 1.15, p.baseScale * 0.65, p.baseScale * 1.15);
      }
    }

    if (hasRubbish || activeCount > 0 || absorbed > 0) {
      this.hasCompactedRubbish = true;
    }

    // 2. Process people, cars & props inside hopper
    let injured = 0;
    let incapacitated = 0;
    let totalPeople = 0;
    let hadNonBin = false;

    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (occ.state !== 'riding' && occ.state !== 'slipping_back') continue;

      if (!occ.entity.isBin) {
        hadNonBin = true;
      }

      // Push toward rear (+Z) by the compactor paddle
      occ.localPos.z = clamp(occ.localPos.z + 0.52, 0.25, HOPPER_MAX_Z - 0.32);
      occ.localVel.z += 1.6;
      occ.localVel.y += 1.0;

      // Vehicles crushed into compact scrap-metal cubes at compactorTier >= 1!
      if (occ.entity.kind === 'vehicle') {
        if (compactorTier >= 1 && !occ.carCrushedToCube) {
          const paintColor = this.extractCarPaintColor(occ.entity.mesh);
          const cube = this.buildCrushedCarCube(paintColor);
          cube.position.copy(occ.localPos);
          cube.rotation.set(0, occ.yaw, 0);
          this.truckRig.bodyGroup.add(cube);
          occ.crushedCubeMesh = cube;
          occ.carCrushedToCube = true;
          occ.entity.mesh.visible = false;
          hadNonBin = true;
        } else if (!occ.carCrushedToCube) {
          occ.baseScale.y = Math.max(0.32, occ.baseScale.y * 0.8);
          occ.baseScale.x = Math.min(0.68, occ.baseScale.x * 1.05);
          occ.baseScale.z = Math.min(0.68, occ.baseScale.z * 1.05);
          occ.entity.mesh.scale.copy(occ.baseScale);
        } else if (occ.crushedCubeMesh) {
          occ.crushedCubeMesh.scale.y = Math.max(0.76, occ.crushedCubeMesh.scale.y * 0.94);
        }
        continue;
      }

      if (!occ.isPerson) {
        occ.baseScale.y = Math.max(0.28, occ.baseScale.y * 0.68);
        occ.baseScale.x = Math.min(1.15, occ.baseScale.x * 1.08);
        occ.baseScale.z = Math.min(1.15, occ.baseScale.z * 1.08);
        occ.entity.mesh.scale.copy(occ.baseScale);
        continue;
      }

      totalPeople++;
      this.hasCompactedPeople = true;

      if (occ.health !== 'incapacitated') {
        const prevHealth = occ.health;
        const roll = Math.random();

        if (prevHealth === 'healthy') {
          if (roll < 0.55) {
            occ.health = 'injured';
            injured++;
          } else if (roll < 0.85) {
            occ.health = 'incapacitated';
            incapacitated++;
          }
          // Remaining 15% miraculously dodge!
        } else if (prevHealth === 'injured') {
          if (roll < 0.5) {
            occ.health = 'incapacitated';
            incapacitated++;
          }
        }

        if (occ.health === 'incapacitated' && occ.entity.kind === 'tip_worker') {
          this.callbacks.onTipWorkerIncapacitated?.(occ.entity.id);
        }

        // Panicked scream if still conscious; silent if knocked out
        if (occ.health !== 'incapacitated') {
          this.triggerOccupantBubble(
            occ,
            pickRandom(QUOTES_COMPACT_SCREAM),
            'panic',
            true,
            3.2
          );
          occ.speechTimer = 3.6 + Math.random() * 2.2;
        }
        this.applyStatusVisual(occ);
      }
    }

    // 3. Recolor compacted fill slab dynamically & trigger optional gore stains + blood gush
    if (this.goreEnabled && totalPeople > 0) {
      this.goreStainLevel = Math.min(1, this.goreStainLevel + 0.35 * totalPeople);
      this.updateGoreStainVisuals();

      this.truckRig.root.updateMatrixWorld(true);
      const hopperWorldPos = new THREE.Vector3(0, 2.2, 1.35);
      this.truckRig.bodyGroup.localToWorld(hopperWorldPos);
      this.callbacks.onGoreCompactGush?.(hopperWorldPos, totalPeople, incapacitated);
    }

    this.refreshCompactedFillMode();

    this.callbacks.onCompactOutcome?.({
      injured,
      incapacitated,
      totalPeople,
      hadNonBin,
    });

    return { injured, incapacitated, totalPeople };
  }

  private isMatchingJobPassenger(
    occ: HopperOccupant,
    jobKind: HopperDropOffJobKind,
    destId?: TaxiDestinationId | AlpineShuttleDestId
  ): boolean {
    if (
      occ.delivered ||
      occ.treatedAsNonPayingLocal ||
      Boolean(occ.entity.mesh.userData?.alreadyDelivered)
    ) {
      return false;
    }
    if (jobKind === 'school') return occ.entity.kind === 'school_child';
    if (jobKind === 'hospital') return occ.entity.kind === 'patient';
    if (jobKind === 'lifeguard') return occ.entity.kind === 'swimmer';
    if (jobKind === 'ski_patrol') return occ.entity.kind === 'stranded_skier';
    if (jobKind === 'launch_pad') return occ.entity.kind === 'roswell_alien';
    if (jobKind === 'containment') return occ.entity.kind === 'hazmat_scientist';
    if (jobKind === 'smuggle_drop' || jobKind === 'security_drop') {
      return occ.entity.kind === 'conspiracy_nutter';
    }
    if (jobKind === 'alpine_shuttle') {
      return (
        occ.entity.kind === 'vip_skier' &&
        (destId === undefined ||
          occ.vipDestination === undefined ||
          occ.vipDestination === destId)
      );
    }
    return (
      occ.entity.kind === 'taxi_passenger' &&
      (destId === undefined ||
        occ.taxiDestination === undefined ||
        occ.taxiDestination === destId)
    );
  }

  private startAlienBeamUp(occ: HopperOccupant): void {
    this.truckRig.root.updateMatrixWorld(true);
    occ.entity.mesh.getWorldPosition(occ.vaultWorldPos);
    this.scene.add(occ.entity.mesh);
    occ.entity.mesh.visible = true;
    occ.entity.mesh.position.copy(occ.vaultWorldPos);

    occ.state = 'beaming_up';
    occ.stateTimer = 0;
    occ.stateDuration = 2.4;
    occ.runYaw = occ.yaw;

    // Glowing ethereal tractor-beam aura around the ascending alien
    if (!occ.beamAuraMesh) {
      const auraGeo = new THREE.CylinderGeometry(0.46, 0.34, 1.55, 10, 1, true);
      const auraMat = new THREE.MeshBasicMaterial({
        color: 0x39ff14,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const aura = new THREE.Mesh(auraGeo, auraMat);
      aura.position.y = 0.25;
      occ.entity.mesh.add(aura);
      occ.beamAuraMesh = aura;
    }

    this.triggerOccupantBubble(
      occ,
      pickRandom(QUOTES_ESCAPE_ALIEN),
      'cheer',
      false,
      2.4
    );
    this.callbacks.onAlienBeamedUp?.(occ.vaultWorldPos.clone());
  }

  public attemptDropOff(
    jobKind: HopperDropOffJobKind,
    truckWorldPos: THREE.Vector3,
    truckQuat: THREE.Quaternion,
    destId?: TaxiDestinationId | AlpineShuttleDestId
  ): DropOffResult {
    let relevantCount = 0;
    let escapedCount = 0;
    let stuckCount = 0;
    let injuredCount = 0;
    let incapacitatedCount = 0;

    let staggerIndex = 0;

    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (!occ.isPerson || occ.state !== 'riding') continue;
      if (occ.delivered || Boolean(occ.entity.mesh.userData?.alreadyDelivered)) continue;

      const isRelevant = this.isMatchingJobPassenger(occ, jobKind, destId);
      // Non-relevant locals & cops also try to escape when stopped & honking;
      // keep non-matching job passengers (e.g., kids at hospital or wrong taxi stop) aboard!
      const isOpportunisticEscaper = isNonJobPersonKind(occ.entity.kind);

      if (!isRelevant && !isOpportunisticEscaper) continue;

      if (isRelevant) {
        relevantCount++;
        if (occ.health === 'injured') injuredCount++;
        if (occ.health === 'incapacitated') incapacitatedCount++;
      }

      if (occ.health === 'incapacitated') {
        // Does not move at all — stays squished inside the hopper (unpaid until dumped)!
        if (isRelevant) stuckCount++;
        continue;
      }

      const escapeChance = occ.health === 'healthy' ? 0.9 : 0.45;
      const willEscape = Math.random() < escapeChance;

      if (isRelevant) {
        if (willEscape) {
          escapedCount++;
          occ.delivered = true;
          occ.entity.mesh.userData.alreadyDelivered = true;
          occ.dropOffJobKind = jobKind;
        } else {
          stuckCount++;
        }
      }

      // Real Mothership Tractor Beam-Up for delivered Roswell Aliens at Launch Pad!
      if (
        isRelevant &&
        willEscape &&
        jobKind === 'launch_pad' &&
        occ.entity.kind === 'roswell_alien'
      ) {
        this.startAlienBeamUp(occ);
        staggerIndex++;
        continue;
      }

      occ.state = 'climbing_up';
      occ.willEscape = willEscape;
      occ.isAutoEscape = false;
      occ.stateTimer = 0;
      occ.startDelay = staggerIndex * 0.16;
      occ.stateDuration = willEscape
        ? 0.52 + Math.random() * 0.24
        : 0.48 + Math.random() * 0.18;
      occ.climbStartLocal.copy(occ.localPos);
      occ.climbTargetLocal.set(
        clamp(occ.localPos.x, -0.52, 0.52),
        2.68,
        2.92
      );
      occ.yaw = 0; // Face rearward (+Z) while scrambling over the tailgate

      // Pre-compute run-off direction away from rear of truck
      const rearDir = this.tmpVecA.set(0, 0, 1).applyQuaternion(truckQuat).normalize();
      const sideDir = this.tmpVecB.set(1, 0, 0).applyQuaternion(truckQuat).normalize();
      const lateralSign = staggerIndex % 2 === 0 ? 1 : -1;
      const spread = lateralSign * (0.45 + Math.random() * 0.65);
      occ.runDir
        .copy(rearDir)
        .addScaledVector(sideDir, spread)
        .setY(0)
        .normalize();
      occ.vaultWorldPos.copy(truckWorldPos);

      staggerIndex++;
    }

    return {
      jobKind,
      relevantCount,
      escapedCount,
      stuckCount,
      injuredCount,
      incapacitatedCount,
    };
  }

  public dumpDeliverMatchingPassengers(
    jobKind: HopperDropOffJobKind,
    destId?: TaxiDestinationId | AlpineShuttleDestId
  ): { deliveredCount: number; injuredCount: number; incapacitatedCount: number } {
    let deliveredCount = 0;
    let injuredCount = 0;
    let incapacitatedCount = 0;

    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (!occ.isPerson || occ.delivered || Boolean(occ.entity.mesh.userData?.alreadyDelivered)) {
        continue;
      }
      if (
        occ.state !== 'riding' &&
        occ.state !== 'slipping_back' &&
        !(occ.state === 'climbing_up' && !occ.willEscape)
      ) {
        continue;
      }
      if (!this.isMatchingJobPassenger(occ, jobKind, destId)) continue;

      occ.delivered = true;
      occ.entity.mesh.userData.alreadyDelivered = true;
      occ.dropOffJobKind = jobKind;
      deliveredCount++;
      if (occ.health === 'injured') injuredCount++;
      else if (occ.health === 'incapacitated') incapacitatedCount++;

      // Beam up conscious Roswell Aliens straight into the sky on Launch Pad dump-delivery too!
      if (
        jobKind === 'launch_pad' &&
        occ.entity.kind === 'roswell_alien' &&
        occ.health !== 'incapacitated'
      ) {
        this.startAlienBeamUp(occ);
      }
    }

    return {
      deliveredCount,
      injuredCount,
      incapacitatedCount,
    };
  }

  public clearAllAtTip(): void {
    // Clear loose rubbish pieces
    for (let i = 0; i < this.rubbishPool.length; i++) {
      const p = this.rubbishPool[i];
      p.active = false;
      p.mesh.visible = false;
    }

    // Hide & detach all occupants from hopper or scene
    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (occ.isPerson && occ.health === 'incapacitated') {
        occ.entity.mesh.userData.isDead = true;
        occ.entity.mesh.userData.hopperHealth = 'incapacitated';
      }
      if (occ.statusHalo) {
        occ.entity.mesh.remove(occ.statusHalo);
        occ.statusHalo = null;
      }
      if (occ.dismemberedGroup) {
        occ.dismemberedGroup.removeFromParent();
        occ.dismemberedGroup = null;
      }
      if (occ.crushedCubeMesh) {
        occ.crushedCubeMesh.removeFromParent();
        occ.crushedCubeMesh = null;
      }
      if (occ.beamAuraMesh) {
        occ.beamAuraMesh.removeFromParent();
        occ.beamAuraMesh = null;
      }
      occ.entity.mesh.visible = false;
      occ.entity.mesh.removeFromParent();
      occ.activeBubble = null;
    }
    this.occupants.length = 0;
    this.detachedBubbles.length = 0;
    this.stoppedTimer = 0;

    // Clear interior gore stains & reset compacted material composition back to rubbish-only
    this.goreStainLevel = 0;
    this.updateGoreStainVisuals();
    this.hasCompactedRubbish = false;
    this.hasCompactedPeople = false;
    this.applyCompactedFillPalette('rubbish');
  }

  /**
   * Called when the bin truck transforms into the Bipedal Bin-Mech!
   * Spills all loose/compacted rubbish out behind the tilting rear hopper
   * and ejects all riding people & props onto the road with panicked shouts.
   */
  public spillAllToRoad(
    truckWorldPos: THREE.Vector3,
    truckQuat: THREE.Quaternion
  ): { spilledRubbishCount: number; spilledPeopleCount: number } {
    const { rubbishCount, peopleCount } = this.ejectAllToRoad(
      truckWorldPos,
      truckQuat,
      true,
      QUOTES_MECH_TRANSFORM_EJECT
    );
    return {
      spilledRubbishCount: rubbishCount,
      spilledPeopleCount: peopleCount,
    };
  }

  public spillForMechTransform(
    truckWorldPos: THREE.Vector3,
    truckQuat: THREE.Quaternion
  ): { spilledRubbishCount: number; spilledPeopleCount: number } {
    return this.spillAllToRoad(truckWorldPos, truckQuat);
  }

  /**
   * Called for Illegal Dumping Anywhere!
   * Spills all active rubbish visuals & any riding passengers out the rear tailgate onto the street,
   * resets compacted rubbish state, and returns counts so physical rubbish obstacles can be spawned.
   */
  public dumpAllRubbishToRoad(
    worldOrigin: THREE.Vector3,
    truckQuat: THREE.Quaternion
  ): { rubbishCount: number; peopleCount: number } {
    return this.ejectAllToRoad(
      worldOrigin,
      truckQuat,
      false,
      QUOTES_ILLEGAL_DUMP_EJECT
    );
  }

  private ejectAllToRoad(
    worldOrigin: THREE.Vector3,
    truckQuat: THREE.Quaternion,
    fireMechSpillCallback: boolean,
    ejectQuotes: readonly string[]
  ): { rubbishCount: number; peopleCount: number } {
    const spillOrigin = new THREE.Vector3(0, 1.8, 2.2)
      .applyQuaternion(truckQuat)
      .add(worldOrigin);

    // 1. Deactivate all hopper rubbish pieces & optionally fire mech spill cascade callback
    let activeRubbishCount = 0;
    for (let i = 0; i < this.rubbishPool.length; i++) {
      const p = this.rubbishPool[i];
      if (p.active) {
        activeRubbishCount++;
        p.active = false;
        p.mesh.visible = false;
      }
    }
    const rubbishCount =
      activeRubbishCount + (this.hasCompactedRubbish ? 8 : 0);

    if (fireMechSpillCallback && rubbishCount > 0) {
      this.callbacks.onMechSpill?.(spillOrigin.clone(), rubbishCount);
    }

    // 2. Eject ALL riding people & props out onto the road with full dynamic physics & panicked shouts
    // Strictly SKIP any delivered occupant so they can NEVER be dropped back onto the road as grabbable!
    const rearDir = this.tmpVecA.set(0, 0, 1).applyQuaternion(truckQuat).normalize();
    const sideDir = this.tmpVecB.set(1, 0, 0).applyQuaternion(truckQuat).normalize();
    let peopleCount = 0;
    const remainingOccupants: HopperOccupant[] = [];

    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      const entity = occ.entity;

      if (occ.delivered || Boolean(entity.mesh.userData?.alreadyDelivered)) {
        // Keep active sky beam-up animation running to completion (already detached, parked & ungrabbable!)
        if (occ.state === 'beaming_up') {
          remainingOccupants.push(occ);
          continue;
        }
        // Cleanly retire delivered occupant without dropping back onto the road!
        if (occ.statusHalo) {
          entity.mesh.remove(occ.statusHalo);
          occ.statusHalo = null;
        }
        if (occ.dismemberedGroup) {
          occ.dismemberedGroup.removeFromParent();
          occ.dismemberedGroup = null;
        }
        if (occ.crushedCubeMesh) {
          occ.crushedCubeMesh.removeFromParent();
          occ.crushedCubeMesh = null;
        }
        if (occ.beamAuraMesh) {
          occ.beamAuraMesh.removeFromParent();
          occ.beamAuraMesh = null;
        }
        occ.activeBubble = null;
        entity.mesh.visible = false;
        entity.mesh.removeFromParent();
        entity.isInHopper = true;
        entity.isGrabbed = false;
        entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
        entity.body.collisionFilterMask = 0;
        entity.body.velocity.set(0, 0, 0);
        entity.body.angularVelocity.set(0, 0, 0);
        entity.body.position.set(0, -60, 0);
        entity.body.sleep();
        continue;
      }

      const isDeadPerson = occ.isPerson && occ.health === 'incapacitated';

      if (occ.isPerson) {
        peopleCount++;
      }

      if (occ.statusHalo) {
        entity.mesh.remove(occ.statusHalo);
        occ.statusHalo = null;
      }
      occ.activeBubble = null;

      const lateralOffset = (Math.random() - 0.5) * 1.4;
      const rearOffset = Math.random() * 0.9;
      const spawnX = spillOrigin.x + sideDir.x * lateralOffset + rearDir.x * rearOffset;
      const spawnY = Math.max(1.1, spillOrigin.y + (Math.random() - 0.3) * 0.6);
      const spawnZ = spillOrigin.z + sideDir.z * lateralOffset + rearDir.z * rearOffset;
      const outwardSpeed = 4.6 + Math.random() * 3.2;
      const lateralSpeed = (Math.random() - 0.5) * 5.2;
      const upSpeed = 3.2 + Math.random() * 2.6;

      // Squished / killed passengers MUST stay permanently dead when dumped!
      if (isDeadPerson) {
        entity.mesh.userData.isDead = true;
        entity.mesh.userData.ejectedDead = true;
        entity.mesh.userData.hopperHealth = 'incapacitated';

        if (occ.crushedCubeMesh) {
          occ.crushedCubeMesh.removeFromParent();
          occ.crushedCubeMesh = null;
        }

        if (this.goreEnabled) {
          let goreParts = occ.dismemberedGroup;
          occ.dismemberedGroup = null;
          if (!goreParts) {
            const colors = this.getDismemberedColorsForKind(entity.kind);
            goreParts = createDismemberedPartsGroup(
              colors.shirt,
              colors.pants,
              colors.skin
            );
          }
          this.scene.add(goreParts);
          goreParts.position.set(spawnX, spawnY, spawnZ);
          goreParts.visible = true;
          this.ejectedCubes.push({
            mesh: goreParts,
            vel: new THREE.Vector3(
              rearDir.x * outwardSpeed + sideDir.x * lateralSpeed,
              upSpeed,
              rearDir.z * outwardSpeed + sideDir.z * lateralSpeed
            ),
            rotVel: new THREE.Vector3(
              (Math.random() - 0.5) * 9,
              (Math.random() - 0.5) * 9,
              (Math.random() - 0.5) * 9
            ),
            age: 0,
            maxAge: 28.0,
            baseScale: goreParts.scale.clone(),
            floorY: 0.08,
          });

          entity.mesh.visible = false;
          entity.mesh.removeFromParent();
          entity.isInHopper = false;
          entity.isGrabbed = false;
          entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
          entity.body.collisionFilterMask = 0;
          entity.body.velocity.set(0, 0, 0);
          entity.body.angularVelocity.set(0, 0, 0);
          entity.body.position.set(0, -60, 0);
          entity.body.sleep();

          this.callbacks.onDeadDumpedGore?.(
            new THREE.Vector3(spawnX, Math.max(0.15, spawnY), spawnZ)
          );
          continue;
        } else {
          if (occ.dismemberedGroup) {
            occ.dismemberedGroup.removeFromParent();
            occ.dismemberedGroup = null;
          }
          // Non-gore mode: flop flattened dead body onto the road and NEVER revive!
          this.scene.add(entity.mesh);
          entity.mesh.visible = true;
          entity.mesh.scale.set(1.15, 0.38, 1.15);

          entity.isInHopper = false;
          entity.isGrabbed = false;
          entity.mesh.userData.ejectedFromHopper = true;

          entity.body.type = CANNON.Body.DYNAMIC;
          entity.body.mass = Math.max(8, entity.mass || 55);
          entity.body.updateMassProperties();
          entity.body.angularFactor.set(1, 1, 1);
          entity.body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
          entity.body.collisionFilterMask =
            COLLISION_GROUPS.GROUND |
            COLLISION_GROUPS.TRUCK |
            COLLISION_GROUPS.STATIC |
            COLLISION_GROUPS.PROP |
            COLLISION_GROUPS.LOCAL |
            COLLISION_GROUPS.VEHICLE;

          entity.body.position.set(spawnX, spawnY, spawnZ);
          entity.mesh.position.set(spawnX, spawnY, spawnZ);
          entity.body.quaternion.setFromEuler(1.35, Math.random() * Math.PI * 2, 0.2);
          entity.mesh.quaternion.set(
            entity.body.quaternion.x,
            entity.body.quaternion.y,
            entity.body.quaternion.z,
            entity.body.quaternion.w
          );

          entity.body.velocity.set(
            rearDir.x * outwardSpeed + sideDir.x * lateralSpeed,
            upSpeed * 0.85,
            rearDir.z * outwardSpeed + sideDir.z * lateralSpeed
          );
          entity.body.angularVelocity.set(
            (Math.random() - 0.5) * 7,
            (Math.random() - 0.5) * 7,
            (Math.random() - 0.5) * 7
          );
          entity.body.wakeUp();

          entity.onGrabEnd?.(false);
          // Re-assert flattened dead flags & scale after callback
          entity.mesh.userData.isDead = true;
          entity.mesh.userData.ejectedDead = true;
          entity.mesh.userData.hopperHealth = 'incapacitated';
          entity.mesh.scale.set(1.15, 0.38, 1.15);
          continue;
        }
      }

      if (occ.dismemberedGroup) {
        occ.dismemberedGroup.removeFromParent();
        occ.dismemberedGroup = null;
      }
      entity.mesh.userData.hopperHealth = undefined;

      // Crushed car cube: toss visual scrap-metal cube briefly onto the road & clean up cleanly!
      if (occ.carCrushedToCube && occ.crushedCubeMesh) {
        const cube = occ.crushedCubeMesh;
        occ.crushedCubeMesh = null;
        this.scene.add(cube);
        cube.position.set(spawnX, spawnY, spawnZ);
        cube.visible = true;
        this.ejectedCubes.push({
          mesh: cube,
          vel: new THREE.Vector3(
            rearDir.x * outwardSpeed + sideDir.x * lateralSpeed,
            upSpeed,
            rearDir.z * outwardSpeed + sideDir.z * lateralSpeed
          ),
          rotVel: new THREE.Vector3(
            (Math.random() - 0.5) * 8,
            (Math.random() - 0.5) * 8,
            (Math.random() - 0.5) * 8
          ),
          age: 0,
          maxAge: 10.0,
          baseScale: cube.scale.clone(),
        });
        entity.mesh.visible = false;
        entity.mesh.removeFromParent();
        continue;
      } else if (occ.crushedCubeMesh) {
        occ.crushedCubeMesh.removeFromParent();
        occ.crushedCubeMesh = null;
      }

      // Return mesh & physics body cleanly to the world
      this.scene.add(entity.mesh);
      entity.mesh.visible = true;
      entity.mesh.scale.set(1, 1, 1);

      entity.isInHopper = false;
      entity.isGrabbed = false;
      entity.mesh.userData.ejectedFromHopper = true;

      entity.body.type = CANNON.Body.DYNAMIC;
      entity.body.mass = Math.max(8, entity.mass || 55);
      entity.body.updateMassProperties();
      entity.body.angularFactor.set(1, 1, 1);
      entity.body.collisionFilterGroup = occ.isPerson
        ? COLLISION_GROUPS.LOCAL
        : entity.kind === 'vehicle'
          ? COLLISION_GROUPS.VEHICLE
          : COLLISION_GROUPS.PROP;
      entity.body.collisionFilterMask =
        COLLISION_GROUPS.GROUND |
        COLLISION_GROUPS.TRUCK |
        COLLISION_GROUPS.STATIC |
        COLLISION_GROUPS.PROP |
        COLLISION_GROUPS.LOCAL |
        COLLISION_GROUPS.VEHICLE;

      entity.body.position.set(spawnX, spawnY, spawnZ);
      entity.mesh.position.set(spawnX, spawnY, spawnZ);

      entity.body.velocity.set(
        rearDir.x * outwardSpeed + sideDir.x * lateralSpeed,
        upSpeed,
        rearDir.z * outwardSpeed + sideDir.z * lateralSpeed
      );
      entity.body.angularVelocity.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );
      entity.body.wakeUp();

      // Explicitly notify the entity's AI manager to exit hoppered/grabbed state into dynamic physics
      entity.onGrabEnd?.(false);

      // Panicked shouts from conscious ejected people
      if (occ.isPerson) {
        const yOff = entity.kind === 'school_child' ? 0.95 : 1.15;
        const duration = 3.2;
        const bubble: SpeechBubbleSource = {
          id: `hopper_bubble_${++this.bubbleCounter}`,
          text: pickRandom(ejectQuotes),
          worldPos: new THREE.Vector3(spawnX, spawnY + yOff, spawnZ),
          mood: 'panic',
          ttl: duration,
          maxTtl: duration,
        };
        this.detachedBubbles.push({
          bubble,
          followMesh: entity.mesh,
          yOffset: yOff,
        });
        this.callbacks.onPassengerSpeak?.(bubble, true);
      }
    }

    this.occupants.length = 0;
    for (let i = 0; i < remainingOccupants.length; i++) {
      this.occupants.push(remainingOccupants[i]);
    }
    this.stoppedTimer = 0;

    // 3. Reset compacted hopper fill state & visual mesh
    this.hasCompactedRubbish = false;
    this.hasCompactedPeople = false;
    this.applyCompactedFillPalette('rubbish');
    this.truckRig.hopperFillMesh.visible = false;
    this.truckRig.hopperFillMesh.scale.y = 0.001;

    return { rubbishCount, peopleCount };
  }

  public getManifest(): HopperManifest {
    let kids = 0;
    let patients = 0;
    let swimmers = 0;
    let taxiPassengers = 0;
    const taxiDestinations: string[] = [];
    let strandedSkiers = 0;
    let vipSkiers = 0;
    const vipDestinations: string[] = [];
    let roswellAliens = 0;
    let hazmatScientists = 0;
    let conspiracyNutters = 0;
    let locals = 0;
    let cops = 0;
    let injuredCount = 0;
    let incapacitatedCount = 0;

    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (!occ.isPerson) continue;
      if (occ.delivered) continue;
      // Count occupants still riding or stuck inside (exclude those already escaping/beaming up)
      const isEscaping =
        (occ.state === 'climbing_up' && occ.willEscape) ||
        occ.state === 'vaulting_out' ||
        occ.state === 'running_off' ||
        occ.state === 'beaming_up';
      if (isEscaping) continue;

      if (occ.treatedAsNonPayingLocal || Boolean(occ.entity.mesh.userData?.alreadyDelivered)) {
        locals++;
      } else if (occ.entity.kind === 'school_child') kids++;
      else if (occ.entity.kind === 'patient') patients++;
      else if (occ.entity.kind === 'swimmer') swimmers++;
      else if (occ.entity.kind === 'taxi_passenger') {
        taxiPassengers++;
        if (occ.taxiDestination && !taxiDestinations.includes(occ.taxiDestination)) {
          taxiDestinations.push(occ.taxiDestination);
        }
      } else if (occ.entity.kind === 'stranded_skier') {
        strandedSkiers++;
      } else if (occ.entity.kind === 'vip_skier') {
        vipSkiers++;
        if (occ.vipDestination && !vipDestinations.includes(occ.vipDestination)) {
          vipDestinations.push(occ.vipDestination);
        }
      } else if (occ.entity.kind === 'roswell_alien') {
        roswellAliens++;
      } else if (occ.entity.kind === 'hazmat_scientist') {
        hazmatScientists++;
      } else if (occ.entity.kind === 'conspiracy_nutter') {
        conspiracyNutters++;
      } else if (occ.entity.kind === 'police_officer') cops++;
      else if (isNonJobPersonKind(occ.entity.kind)) locals++;

      if (occ.health === 'injured') injuredCount++;
      else if (occ.health === 'incapacitated') incapacitatedCount++;
    }

    return {
      kids,
      patients,
      swimmers,
      taxiPassengers,
      taxiDestinations,
      strandedSkiers,
      vipSkiers,
      vipDestinations,
      roswellAliens,
      hazmatScientists,
      conspiracyNutters,
      locals,
      cops,
      injuredCount,
      incapacitatedCount,
    };
  }

  public hasRelevantPassengers(
    jobKind: HopperDropOffJobKind,
    destId?: TaxiDestinationId | AlpineShuttleDestId
  ): boolean {
    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      if (
        occ.state === 'riding' &&
        !occ.delivered &&
        !occ.entity.mesh.userData?.alreadyDelivered &&
        this.isMatchingJobPassenger(occ, jobKind, destId)
      ) {
        return true;
      }
    }
    return false;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.occupants.length; i++) {
      const b = this.occupants[i].activeBubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    for (let i = 0; i < this.detachedBubbles.length; i++) {
      const b = this.detachedBubbles[i].bubble;
      if (b.ttl > 0) {
        out.push(b);
      }
    }
    return out;
  }

  public update(
    dt: number,
    truckVel: THREE.Vector3,
    truckQuat: THREE.Quaternion,
    hopperFill: number,
    compactedFloor: number,
    waterSurfaceY?: number | null
  ): void {
    const stepDt = clamp(dt, 0.0005, 0.05);
    this.elapsed += stepDt;
    if (this.globalSpeechCooldown > 0) {
      this.globalSpeechCooldown = Math.max(0, this.globalSpeechCooldown - stepDt);
    }

    // Track stopped duration for non-job rider auto-escape
    const horizSpeed = Math.hypot(truckVel.x, truckVel.z);
    if (horizSpeed < 0.7) {
      this.stoppedTimer += stepDt;
    } else {
      this.stoppedTimer = 0;
    }

    if (this.stoppedTimer >= 1.0 && !this.woodChipperActive) {
      this.tryAutoEscapeNonJobRiders(truckQuat);
    }

    // Age & track any detached speech bubbles (e.g., from mech-transform spills)
    for (let i = this.detachedBubbles.length - 1; i >= 0; i--) {
      const entry = this.detachedBubbles[i];
      entry.bubble.ttl -= stepDt;
      if (entry.bubble.ttl <= 0) {
        this.detachedBubbles.splice(i, 1);
      } else if (entry.followMesh && entry.followMesh.visible) {
        entry.followMesh.getWorldPosition(this.tmpWorldPos);
        entry.bubble.worldPos.set(
          this.tmpWorldPos.x,
          this.tmpWorldPos.y + entry.yOffset,
          this.tmpWorldPos.z
        );
      }
    }

    // 1. Compute truck acceleration in truck local frame for realistic inertial jostling!
    if (this.hasPrevVel) {
      const invDt = 1 / stepDt;
      this.tmpAccWorld.set(
        clamp((truckVel.x - this.prevTruckVel.x) * invDt, -28, 28),
        clamp((truckVel.y - this.prevTruckVel.y) * invDt, -28, 28),
        clamp((truckVel.z - this.prevTruckVel.z) * invDt, -28, 28)
      );
    } else {
      this.tmpAccWorld.set(0, 0, 0);
      this.hasPrevVel = true;
    }
    this.prevTruckVel.copy(truckVel);

    // Effective acceleration inside non-inertial truck body frame: g - a_truck
    this.tmpInvQuat.copy(truckQuat).invert();
    this.tmpForceLocal
      .set(-this.tmpAccWorld.x, -14.5 - this.tmpAccWorld.y, -this.tmpAccWorld.z)
      .applyQuaternion(this.tmpInvQuat);

    // Dynamic floor heights based on compacted slab & overall fill
    const slabSurfaceY = HOPPER_FLOOR_Y + clamp(compactedFloor / 100, 0, 1) * 0.85;
    const fillSurfaceY = HOPPER_FLOOR_Y + clamp(hopperFill / 100, 0, 1) * 0.92;

    // 2. Step physical rubbish pieces inside the open hopper
    this.updateRubbishPieces(stepDt, slabSurfaceY);

    // 3. Handle ocean submersion above hopper rim (floating rubbish pollution, underwater panic & drowning)
    this.updateOceanSubmersion(stepDt, hopperFill, waterSurfaceY);

    // 4. Step visible people & props riding / climbing out of the hopper
    this.updateOccupants(stepDt, truckQuat, hopperFill, fillSurfaceY);

    // 4b. Wood Chipper continuous shredding of loose rubbish, compacted slab & riding occupants
    if (this.woodChipperActive) {
      this.updateWoodChipperShredding(stepDt, hopperFill);
    }

    // 5. Bob and drift any ocean-surface floating litter pieces & decay ejected crushed car cubes
    this.updateFloatingLitter(stepDt);
    this.updateEjectedCubes(stepDt);
  }

  private updateWoodChipperShredding(dt: number, hopperFill: number): void {
    if (this.carBlockCooldown > 0) {
      this.carBlockCooldown = Math.max(0, this.carBlockCooldown - dt);
    }
    const shredDelay = this.woodChipperTier >= 2 ? 0.14 : 0.22;

    // 1. Rapidly shred riding/slipping occupants (Lv1 CANNOT shred cars; Lv2 shreds cars + faster!)
    for (let i = this.occupants.length - 1; i >= 0; i--) {
      const occ = this.occupants[i];
      if (occ.delivered) continue;
      if (occ.state !== 'riding' && occ.state !== 'slipping_back') continue;

      if (occ.entity.kind === 'vehicle' && this.woodChipperTier < 2) {
        // Level 1 blades spark & clang off heavy vehicle steel without shredding it!
        occ.entity.mesh.position.set(
          occ.localPos.x + (Math.random() - 0.5) * 0.05,
          occ.localPos.y + (Math.random() - 0.5) * 0.04,
          occ.localPos.z
        );
        if (this.carBlockCooldown <= 0) {
          this.carBlockCooldown = 3.0;
          this.callbacks.onCarShredBlocked?.(occ.entity);
        }
        continue;
      }

      occ.shredTimer += dt;
      // Visually draw the item inward & jitter between the spinning shredder drums
      occ.localPos.x *= Math.max(0, 1 - dt * 6);
      occ.localPos.y += (1.65 - occ.localPos.y) * Math.min(1, dt * 8);
      occ.entity.mesh.position.set(
        occ.localPos.x + (Math.random() - 0.5) * 0.08,
        occ.localPos.y + (Math.random() - 0.5) * 0.08,
        occ.localPos.z
      );

      if (occ.shredTimer < shredDelay) continue;

      const entity = occ.entity;
      let kind: 'wood' | 'gore' | 'clean' | 'metal' | 'rubbish' = 'rubbish';
      let count = 18;
      let accentHex: number | undefined;

      if (entity.mesh.userData?.chipperMaterial === 'wood') {
        kind = 'wood';
        count = 22;
      } else if (occ.isPerson) {
        entity.mesh.userData.isDead = true;
        entity.mesh.userData.hopperHealth = 'incapacitated';
        if (entity.kind === 'police_officer') {
          this.callbacks.onOfficerBinned?.(entity.id);
        } else if (entity.kind === 'tip_worker') {
          this.callbacks.onTipWorkerIncapacitated?.(entity.id);
        }
        kind = this.goreEnabled ? 'gore' : 'clean';
        count = 28;
        if (this.goreEnabled) {
          this.goreStainLevel = Math.min(1, this.goreStainLevel + 0.35);
          this.updateGoreStainVisuals();
        }
      } else if (entity.kind === 'radioactive_barrel') {
        kind = 'metal';
        count = 24;
        accentHex = 0x39ff14;
      } else if (entity.kind === 'mini_ufo') {
        kind = 'metal';
        count = 24;
        accentHex = 0x22d3ee;
      } else if (
        entity.kind === 'vehicle' ||
        entity.mesh.userData?.chipperMaterial === 'metal'
      ) {
        kind = 'metal';
        count = 26;
        if (entity.kind === 'vehicle') {
          accentHex = this.extractCarPaintColor(entity.mesh);
        }
      }

      if (occ.statusHalo) {
        entity.mesh.remove(occ.statusHalo);
        occ.statusHalo = null;
      }
      if (occ.dismemberedGroup) {
        occ.dismemberedGroup.removeFromParent();
        occ.dismemberedGroup = null;
      }
      if (occ.crushedCubeMesh) {
        occ.crushedCubeMesh.removeFromParent();
        occ.crushedCubeMesh = null;
      }
      occ.activeBubble = null;

      entity.mesh.visible = false;
      entity.mesh.removeFromParent();
      entity.isInHopper = true;
      entity.isGrabbed = false;
      entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
      entity.body.collisionFilterMask = 0;
      entity.body.velocity.set(0, 0, 0);
      entity.body.angularVelocity.set(0, 0, 0);
      entity.body.position.set(0, -60, 0);
      entity.body.sleep();

      this.occupants.splice(i, 1);
      this.callbacks.onItemShredded?.({ kind, count, entity, accentHex });
    }

    // 2. Fast shred tick (~0.14s) for loose rubbish pieces & compacted slab
    this.shredTickTimer += dt;
    while (this.shredTickTimer >= 0.14) {
      this.shredTickTimer -= 0.14;

      const maxToShred = 3 + Math.floor(Math.random() * 3); // 3..5 pieces per tick
      let shreddedLoose = 0;
      for (let i = 0; i < this.rubbishPool.length && shreddedLoose < maxToShred; i++) {
        const p = this.rubbishPool[i];
        if (!p.active) continue;
        p.active = false;
        p.mesh.visible = false;
        shreddedLoose++;
      }

      if (shreddedLoose > 0) {
        this.callbacks.onItemShredded?.({
          kind: 'rubbish',
          count: shreddedLoose * 3,
        });
      } else if (
        this.hasCompactedRubbish ||
        this.hasCompactedPeople ||
        hopperFill > this.getUnshreddableFillFloor(1) + 0.8
      ) {
        if (hopperFill <= this.getUnshreddableFillFloor(1) + 0.8) {
          this.hasCompactedRubbish = false;
          this.hasCompactedPeople = false;
          this.applyCompactedFillPalette('rubbish');
        } else {
          const slabKind: 'rubbish' | 'gore' | 'clean' =
            this.hasCompactedPeople && Math.random() < 0.45
              ? this.goreEnabled
                ? 'gore'
                : 'clean'
              : 'rubbish';
          this.callbacks.onItemShredded?.({
            kind: slabKind,
            count: 6,
          });
        }
      }
    }
  }

  private updateEjectedCubes(dt: number): void {
    for (let i = this.ejectedCubes.length - 1; i >= 0; i--) {
      const c = this.ejectedCubes[i];
      c.age += dt;
      if (c.age >= c.maxAge) {
        c.mesh.removeFromParent();
        this.ejectedCubes.splice(i, 1);
        continue;
      }

      c.vel.y -= 16.5 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);

      const floorY = c.floorY ?? 0.44;
      if (c.mesh.position.y < floorY) {
        c.mesh.position.y = floorY;
        if (c.vel.y < -1.2) {
          c.vel.y = -c.vel.y * 0.3;
        } else {
          c.vel.y = 0;
        }
        const damp = Math.max(0, 1 - 6.0 * dt);
        c.vel.x *= damp;
        c.vel.z *= damp;
        c.rotVel.multiplyScalar(Math.max(0, 1 - 7.0 * dt));
      }

      c.mesh.rotation.x += c.rotVel.x * dt;
      c.mesh.rotation.y += c.rotVel.y * dt;
      c.mesh.rotation.z += c.rotVel.z * dt;

      const timeLeft = c.maxAge - c.age;
      if (timeLeft < 1.8) {
        const s = clamp(timeLeft / 1.8, 0.01, 1);
        c.mesh.scale.copy(c.baseScale).multiplyScalar(s);
      }
    }
  }

  private updateOceanSubmersion(
    dt: number,
    hopperFill: number,
    waterSurfaceY?: number | null
  ): void {
    let isHopperSubmerged = false;
    let surfaceY = 0;

    if (waterSurfaceY !== undefined && waterSurfaceY !== null) {
      this.truckRig.root.updateMatrixWorld(true);
      this.truckRig.bodyGroup.getWorldPosition(this.tmpWorldPos);
      const hopperRimY = this.tmpWorldPos.y + 2.45;
      if (waterSurfaceY > hopperRimY - 0.15) {
        isHopperSubmerged = true;
        surfaceY = waterSurfaceY;
      }
    }

    if (isHopperSubmerged) {
      // 1. Loose rubbish drifts up & pollutes the ocean surface every ~0.55s
      this.waterPollutionTimer += dt;
      while (this.waterPollutionTimer >= WATER_POLLUTION_INTERVAL) {
        this.waterPollutionTimer -= WATER_POLLUTION_INTERVAL;
        const toPop = 1 + (Math.random() < 0.5 ? 1 : 0);
        let popped = 0;

        for (let i = 0; i < this.rubbishPool.length && popped < toPop; i++) {
          const p = this.rubbishPool[i];
          if (!p.active) continue;

          p.mesh.getWorldPosition(this.tmpVecA);
          p.active = false;
          p.mesh.visible = false;

          this.spawnFloatingLitter(
            this.tmpVecA.x + (Math.random() - 0.5) * 0.45,
            surfaceY,
            this.tmpVecA.z + (Math.random() - 0.5) * 0.45,
            p.templateIdx,
            p.baseScale
          );
          this.callbacks.onWaterPolluted?.(
            new THREE.Vector3(this.tmpVecA.x, surfaceY, this.tmpVecA.z)
          );
          popped++;
        }

        // If hopper still holds compacted waste even after loose pool empties, still leak floating litter!
        if (popped === 0 && hopperFill > 5 && this.rubbishTemplates.length > 0) {
          this.tmpVecA.set(
            (Math.random() - 0.5) * 1.1,
            2.35,
            0.4 + Math.random() * 1.6
          );
          this.truckRig.bodyGroup.localToWorld(this.tmpVecA);
          const tplIdx = Math.floor(Math.random() * this.rubbishTemplates.length);
          this.spawnFloatingLitter(
            this.tmpVecA.x,
            surfaceY,
            this.tmpVecA.z,
            tplIdx,
            0.95 + Math.random() * 0.25
          );
          this.callbacks.onWaterPolluted?.(
            new THREE.Vector3(this.tmpVecA.x, surfaceY, this.tmpVecA.z)
          );
        }
      }

      // 2. Conscious passengers panic underwater with garbled bubbles & eventually drown at 9.0s
      for (let i = 0; i < this.occupants.length; i++) {
        const occ = this.occupants[i];
        if (!occ.isPerson) continue;
        if (
          occ.state !== 'riding' &&
          occ.state !== 'slipping_back' &&
          occ.state !== 'climbing_up'
        ) {
          occ.isSubmerged = false;
          continue;
        }
        if (occ.health === 'incapacitated') {
          occ.isSubmerged = true;
          continue;
        }

        occ.isSubmerged = true;
        occ.underwaterTimer += dt;
        occ.underwaterSpeechCooldown -= dt;

        const hasUnderwaterBubble =
          occ.activeBubble !== null &&
          QUOTES_UNDERWATER_GARBLED.includes(occ.activeBubble.text);

        if (!hasUnderwaterBubble || occ.underwaterSpeechCooldown <= 0) {
          occ.underwaterSpeechCooldown = 2.0 + Math.random() * 0.85;
          this.triggerOccupantBubble(
            occ,
            pickRandom(QUOTES_UNDERWATER_GARBLED),
            'panic',
            true,
            2.4
          );
        }

        if (occ.underwaterTimer >= DROWN_DURATION_SECONDS) {
          occ.health = 'incapacitated';
          occ.activeBubble = null;
          this.applyStatusVisual(occ);
          if (occ.entity.kind === 'tip_worker') {
            this.callbacks.onTipWorkerIncapacitated?.(occ.entity.id);
          }
          this.callbacks.onPassengerDrowned?.(occ.entity);
        }
      }
    } else {
      this.waterPollutionTimer = Math.max(0, this.waterPollutionTimer - dt);
      for (let i = 0; i < this.occupants.length; i++) {
        const occ = this.occupants[i];
        occ.isSubmerged = false;
        if (occ.underwaterTimer > 0) {
          occ.underwaterTimer = Math.max(0, occ.underwaterTimer - dt * 2.0);
        }
        occ.underwaterSpeechCooldown = 0;
      }
    }
  }

  private spawnFloatingLitter(
    worldX: number,
    waterSurfaceY: number,
    worldZ: number,
    templateIdx: number,
    baseScale: number
  ): void {
    if (this.rubbishTemplates.length === 0) return;

    // Recycle oldest floating piece when pool reaches cap
    if (this.floatingLitter.length >= MAX_FLOATING_LITTER) {
      const oldest = this.floatingLitter.shift();
      if (oldest) {
        oldest.mesh.removeFromParent();
      }
    }

    const tpl = this.rubbishTemplates[templateIdx % this.rubbishTemplates.length];
    const mesh = new THREE.Mesh(tpl.geo, tpl.mat);
    mesh.position.set(worldX, waterSurfaceY + 0.04, worldZ);
    mesh.rotation.set(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2
    );
    mesh.scale.setScalar(baseScale);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed = 0.65 + Math.random() * 1.15;

    this.floatingLitter.push({
      mesh,
      vel: new THREE.Vector3(
        Math.cos(driftAngle) * driftSpeed,
        0,
        Math.sin(driftAngle) * driftSpeed
      ),
      rotVel: new THREE.Vector3(
        (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 1.8,
        (Math.random() - 0.5) * 1.4
      ),
      waterY: waterSurfaceY,
      phase: Math.random() * Math.PI * 2,
      age: 0,
      maxAge: 42 + Math.random() * 12,
      baseScale,
    });
  }

  private updateFloatingLitter(dt: number): void {
    for (let i = this.floatingLitter.length - 1; i >= 0; i--) {
      const f = this.floatingLitter[i];
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.mesh.removeFromParent();
        this.floatingLitter.splice(i, 1);
        continue;
      }

      // Gentle ocean surface drift with drag
      const drag = Math.exp(-0.55 * dt);
      f.vel.x *= drag;
      f.vel.z *= drag;
      f.mesh.position.x += (f.vel.x + Math.sin(this.elapsed * 0.7 + f.phase) * 0.14) * dt;
      f.mesh.position.z += (f.vel.z + Math.cos(this.elapsed * 0.6 + f.phase) * 0.14) * dt;
      f.mesh.position.y =
        f.waterY + 0.03 + Math.sin(this.elapsed * 2.5 + f.phase) * 0.075;

      f.mesh.rotation.x += f.rotVel.x * dt;
      f.mesh.rotation.y += f.rotVel.y * dt;
      f.mesh.rotation.z += f.rotVel.z * dt;

      // Shrink away smoothly in the last 3 seconds
      const timeLeft = f.maxAge - f.age;
      if (timeLeft < 3.0) {
        f.mesh.scale.setScalar(f.baseScale * clamp(timeLeft / 3.0, 0.02, 1));
      }
    }
  }

  private updateRubbishPieces(dt: number, slabSurfaceY: number): void {
    const baseFx = this.tmpForceLocal.x;
    const fy = this.tmpForceLocal.y;
    const baseFz = this.tmpForceLocal.z;
    const activeIndices: number[] = [];

    // 1. Integrate individual velocity & gravity with per-piece inertia/friction variation
    for (let i = 0; i < this.rubbishPool.length; i++) {
      const p = this.rubbishPool[i];
      if (!p.active) continue;
      activeIndices.push(i);

      p.age += dt;
      p.vel.x += baseFx * p.inertiaFactor * dt;
      p.vel.y += fy * dt;
      p.vel.z += baseFz * p.inertiaFactor * dt;

      // Air drag
      const drag = Math.max(0, 1 - 1.15 * dt);
      p.vel.multiplyScalar(drag);
      p.pos.addScaledVector(p.vel, dt);
    }

    // 2. Fast pairwise 3D soft-sphere separation so loose rubbish piles & stacks naturally
    // instead of converging into a single overlapping point after taking corners!
    const nActive = activeIndices.length;
    for (let a = 0; a < nActive; a++) {
      const p = this.rubbishPool[activeIndices[a]];
      for (let b = a + 1; b < nActive; b++) {
        const q = this.rubbishPool[activeIndices[b]];
        const dx = q.pos.x - p.pos.x;
        const dy = q.pos.y - p.pos.y;
        const dz = q.pos.z - p.pos.z;
        const minDist = (p.radius + q.radius) * 1.12;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq >= minDist * minDist) continue;

        let nx: number;
        let ny: number;
        let nz: number;
        let dist: number;
        if (distSq > 0.00001) {
          dist = Math.sqrt(distSq);
          nx = dx / dist;
          ny = dy / dist;
          nz = dz / dist;
        } else {
          // Deterministic radial nudge + upward stacking if coincident
          const angle = (a * 2.39996 + b * 1.17) % (Math.PI * 2);
          nx = Math.cos(angle) * 0.72;
          ny = 0.45;
          nz = Math.sin(angle) * 0.72;
          dist = 0;
        }

        const overlap = (minDist - dist) * 0.48;
        // Slight vertical stacking bias when horizontally very close so pieces heap up cleanly!
        const horizSq = dx * dx + dz * dz;
        const stackLift = horizSq < (minDist * 0.45) * (minDist * 0.45) ? overlap * 0.35 : 0;

        p.pos.x -= nx * overlap;
        p.pos.y -= ny * overlap;
        p.pos.z -= nz * overlap;
        q.pos.x += nx * overlap;
        q.pos.y += ny * overlap + stackLift;
        q.pos.z += nz * overlap;

        // Gentle normal velocity impulse to keep piles loose and lively without jitter
        const rvx = q.vel.x - p.vel.x;
        const rvy = q.vel.y - p.vel.y;
        const rvz = q.vel.z - p.vel.z;
        const relAlongNormal = rvx * nx + rvy * ny + rvz * nz;
        if (relAlongNormal < 0) {
          const imp = -relAlongNormal * 0.38;
          p.vel.x -= nx * imp;
          p.vel.y -= ny * imp;
          p.vel.z -= nz * imp;
          q.vel.x += nx * imp;
          q.vel.y += ny * imp;
          q.vel.z += nz * imp;
        }
      }
    }

    // 3. Enforce hopper floor, rim, and wall bounds + sync mesh transforms
    for (let a = 0; a < nActive; a++) {
      const p = this.rubbishPool[activeIndices[a]];

      const minX = HOPPER_MIN_X + p.radius;
      const maxX = HOPPER_MAX_X - p.radius;
      const minZ = HOPPER_MIN_Z + p.radius;
      const maxZ = HOPPER_MAX_Z - p.radius;
      const nx = p.pos.x / 0.82;
      const nz = (p.pos.z - 1.15) / 1.6;
      const domeOffset =
        slabSurfaceY > HOPPER_FLOOR_Y + 0.04
          ? Math.max(0, 1 - 0.32 * (nx * nx + nz * nz)) * 0.12
          : 0;
      const floorY = slabSurfaceY + domeOffset + p.radius;

      // Floor collision & varied per-piece friction
      if (p.pos.y < floorY) {
        p.pos.y = floorY;
        if (p.vel.y < -0.65) {
          p.vel.y = -p.vel.y * 0.32;
          p.rotVel.x += (Math.random() - 0.5) * 4;
          p.rotVel.z += (Math.random() - 0.5) * 4;
        } else {
          p.vel.y = 0;
        }
        const groundFriction = Math.max(0, 1 - 6.8 * p.frictionFactor * dt);
        p.vel.x *= groundFriction;
        p.vel.z *= groundFriction;
        p.rotVel.multiplyScalar(Math.max(0, 1 - 7.5 * dt));

        // Subtle rolling spin when sliding across bed/heap
        p.rotVel.z -= p.vel.x * 2.2 * dt;
        p.rotVel.x += p.vel.z * 2.2 * dt;
      }

      // Soft upper rim bounce so rubbish stays inside the hopper
      if (p.pos.y > HOPPER_TOP_Y + 0.15) {
        p.pos.y = HOPPER_TOP_Y + 0.15;
        if (p.vel.y > 0) p.vel.y = -p.vel.y * 0.25;
      }

      // Wall bounces
      if (p.pos.x < minX) {
        p.pos.x = minX;
        p.vel.x = Math.abs(p.vel.x) * 0.36;
      } else if (p.pos.x > maxX) {
        p.pos.x = maxX;
        p.vel.x = -Math.abs(p.vel.x) * 0.36;
      }

      if (p.pos.z < minZ) {
        p.pos.z = minZ;
        p.vel.z = Math.abs(p.vel.z) * 0.36;
      } else if (p.pos.z > maxZ) {
        p.pos.z = maxZ;
        p.vel.z = -Math.abs(p.vel.z) * 0.36;
      }

      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
    }
  }

  private tryAutoEscapeNonJobRiders(truckQuat: THREE.Quaternion): void {
    let staggerIndex = 0;

    for (let i = 0; i < this.occupants.length; i++) {
      const occ = this.occupants[i];
      const isNonJobPerson =
        isNonJobPersonKind(occ.entity.kind) || occ.treatedAsNonPayingLocal;
      if (!isNonJobPerson) continue;
      if (occ.state !== 'riding') continue;
      if (occ.health === 'incapacitated') continue;
      if (occ.escapeAttemptCooldown > 0) continue;

      occ.escapeAttemptCooldown = 6.0;
      const escapeChance = occ.health === 'healthy' ? 0.88 : 0.4;
      const willEscape = Math.random() < escapeChance;

      occ.state = 'climbing_up';
      occ.willEscape = willEscape;
      occ.isAutoEscape = true;
      occ.stateTimer = 0;
      occ.startDelay = staggerIndex * 0.18;
      occ.stateDuration = willEscape
        ? 0.52 + Math.random() * 0.24
        : 0.48 + Math.random() * 0.18;
      occ.climbStartLocal.copy(occ.localPos);
      occ.climbTargetLocal.set(clamp(occ.localPos.x, -0.52, 0.52), 2.68, 2.92);
      occ.yaw = 0;

      const rearDir = this.tmpVecA.set(0, 0, 1).applyQuaternion(truckQuat).normalize();
      const sideDir = this.tmpVecB.set(1, 0, 0).applyQuaternion(truckQuat).normalize();
      const lateralSign = staggerIndex % 2 === 0 ? 1 : -1;
      const spread = lateralSign * (0.45 + Math.random() * 0.65);
      occ.runDir
        .copy(rearDir)
        .addScaledVector(sideDir, spread)
        .setY(0)
        .normalize();

      staggerIndex++;
    }
  }

  private updateOccupants(
    dt: number,
    truckQuat: THREE.Quaternion,
    hopperFill: number,
    fillSurfaceY: number
  ): void {
    const accelX = this.tmpForceLocal.x;
    const accelZ = this.tmpForceLocal.z;
    const isSmelly = hopperFill > 12;

    for (let i = this.occupants.length - 1; i >= 0; i--) {
      const occ = this.occupants[i];
      occ.flailPhase += dt;
      if (occ.escapeAttemptCooldown > 0) {
        occ.escapeAttemptCooldown = Math.max(0, occ.escapeAttemptCooldown - dt);
      }

      // Spin cartoon status halo if present
      if (occ.statusHalo) {
        const spinner = occ.statusHalo.getObjectByName('SpinningHalo');
        if (spinner) {
          spinner.rotation.y += dt * (occ.health === 'injured' ? 4.2 : 2.8);
        }
      }

      if (occ.state === 'riding') {
        this.updateRidingOccupant(occ, dt, accelX, accelZ, fillSurfaceY, isSmelly);
      } else if (occ.state === 'climbing_up') {
        this.updateClimbingOccupant(occ, dt, truckQuat);
      } else if (occ.state === 'slipping_back') {
        this.updateSlippingOccupant(occ, dt, fillSurfaceY);
      } else if (occ.state === 'vaulting_out') {
        this.updateVaultingOccupant(occ, dt);
      } else if (occ.state === 'beaming_up') {
        const finished = this.updateBeamingUpOccupant(occ, dt);
        if (finished) {
          const beamedEntity = occ.entity;
          if (occ.statusHalo) {
            beamedEntity.mesh.remove(occ.statusHalo);
            occ.statusHalo = null;
          }
          if (occ.dismemberedGroup) {
            occ.dismemberedGroup.removeFromParent();
            occ.dismemberedGroup = null;
          }
          if (occ.beamAuraMesh) {
            occ.beamAuraMesh.removeFromParent();
            occ.beamAuraMesh = null;
          }
          beamedEntity.mesh.scale.copy(occ.baseScale);
          beamedEntity.mesh.visible = false;
          beamedEntity.mesh.removeFromParent();
          beamedEntity.isInHopper = true;
          occ.activeBubble = null;
          this.occupants.splice(i, 1);
          continue;
        }
      } else if (occ.state === 'running_off') {
        const finished = this.updateRunningOffOccupant(occ, dt);
        if (finished) {
          const escapedEntity = occ.entity;
          const exitWorldPos = occ.vaultWorldPos.clone();
          const isNonJobPerson = isNonJobPersonKind(escapedEntity.kind);

          if (occ.statusHalo) {
            escapedEntity.mesh.remove(occ.statusHalo);
            occ.statusHalo = null;
          }
          if (occ.dismemberedGroup) {
            occ.dismemberedGroup.removeFromParent();
            occ.dismemberedGroup = null;
          }
          escapedEntity.mesh.scale.copy(occ.baseScale);
          escapedEntity.mesh.visible = false;
          escapedEntity.mesh.removeFromParent();
          // Keep delivered job passengers parked & ungrabbable so they can never be re-collected!
          if (!occ.delivered && !escapedEntity.mesh.userData?.alreadyDelivered) {
            escapedEntity.isInHopper = false;
          }
          occ.activeBubble = null;
          this.occupants.splice(i, 1);

          if (isNonJobPerson) {
            this.callbacks.onNonJobEscaped?.(escapedEntity, exitWorldPos);
          }
          continue;
        }
      }

      // Age & track active speech bubble in world space
      if (occ.activeBubble) {
        occ.activeBubble.ttl -= dt;
        if (occ.activeBubble.ttl <= 0) {
          occ.activeBubble = null;
        } else {
          occ.entity.mesh.getWorldPosition(this.tmpWorldPos);
          occ.activeBubble.worldPos.set(
            this.tmpWorldPos.x,
            this.tmpWorldPos.y + (occ.entity.kind === 'school_child' ? 0.95 : 1.15),
            this.tmpWorldPos.z
          );
        }
      }
    }

    // Gentle pairwise XZ separation between riding occupants so people/props don't merge into one spot!
    for (let a = 0; a < this.occupants.length; a++) {
      const occA = this.occupants[a];
      if (occA.state !== 'riding') continue;
      for (let b = a + 1; b < this.occupants.length; b++) {
        const occB = this.occupants[b];
        if (occB.state !== 'riding') continue;
        const dx = occB.localPos.x - occA.localPos.x;
        const dz = occB.localPos.z - occA.localPos.z;
        const minSep =
          occA.entity.kind === 'vehicle' || occB.entity.kind === 'vehicle' ? 0.72 : 0.48;
        const dSq = dx * dx + dz * dz;
        if (dSq >= minSep * minSep) continue;
        let nx: number;
        let nz: number;
        let d: number;
        if (dSq > 0.0001) {
          d = Math.sqrt(dSq);
          nx = dx / d;
          nz = dz / d;
        } else {
          const ang = (a * 2.1 + b * 1.3) % (Math.PI * 2);
          nx = Math.cos(ang);
          nz = Math.sin(ang);
          d = 0;
        }
        const push = (minSep - d) * 0.42;
        occA.localPos.x = clamp(occA.localPos.x - nx * push, HOPPER_MIN_X + 0.22, HOPPER_MAX_X - 0.22);
        occA.localPos.z = clamp(occA.localPos.z - nz * push, HOPPER_MIN_Z + 0.35, HOPPER_MAX_Z - 0.35);
        occB.localPos.x = clamp(occB.localPos.x + nx * push, HOPPER_MIN_X + 0.22, HOPPER_MAX_X - 0.22);
        occB.localPos.z = clamp(occB.localPos.z + nz * push, HOPPER_MIN_Z + 0.35, HOPPER_MAX_Z - 0.35);
        occA.entity.mesh.position.copy(occA.localPos);
        occB.entity.mesh.position.copy(occB.localPos);
      }
    }
  }

  private updateRidingOccupant(
    occ: HopperOccupant,
    dt: number,
    accelX: number,
    accelZ: number,
    fillSurfaceY: number,
    isSmelly: boolean
  ): void {
    // Ensure parent stays truckRig.bodyGroup & respect dismembered gore / crushed cube visibility
    if (occ.entity.mesh.parent !== this.truckRig.bodyGroup) {
      this.truckRig.bodyGroup.add(occ.entity.mesh);
    }
    const showingDismembered =
      this.goreEnabled &&
      occ.isPerson &&
      occ.health === 'incapacitated' &&
      occ.dismemberedGroup !== null;
    occ.entity.mesh.visible = !showingDismembered && !occ.carCrushedToCube;

    // Inertial jostling inside hopper
    const slideFactor = occ.isPerson ? 0.34 : 0.45;
    occ.localVel.x += accelX * slideFactor * dt;
    occ.localVel.y += this.tmpForceLocal.y * dt;
    occ.localVel.z += accelZ * slideFactor * dt;

    occ.localPos.addScaledVector(occ.localVel, dt);

    // Standing height so heads & shoulders clearly peek above the hopper rim!
    let targetFloorY: number;
    if (occ.isPerson) {
      if (occ.health === 'incapacitated') {
        targetFloorY = Math.max(HOPPER_FLOOR_Y + 0.25, fillSurfaceY + 0.16);
      } else if (occ.entity.kind === 'school_child') {
        // Kids stand on a crate/rubbish pile so their caps & backpacks peek clearly over the rim
        targetFloorY = Math.max(2.02, fillSurfaceY + 0.64);
      } else {
        // Adults stand on hopper floor/heap with heads/shoulders peeking over rim
        targetFloorY = Math.max(2.04, fillSurfaceY + 0.78);
      }
    } else if (occ.entity.kind === 'vehicle') {
      targetFloorY = occ.carCrushedToCube
        ? Math.max(HOPPER_FLOOR_Y + 0.44, fillSurfaceY + 0.26)
        : Math.max(HOPPER_FLOOR_Y + 0.56, fillSurfaceY + 0.38);
    } else {
      targetFloorY = Math.max(HOPPER_FLOOR_Y + 0.38, fillSurfaceY + 0.32);
    }

    if (occ.localPos.y < targetFloorY) {
      occ.localPos.y = targetFloorY;
      if (occ.localVel.y < -0.9) {
        occ.localVel.y = -occ.localVel.y * 0.25;
      } else {
        occ.localVel.y = 0;
      }
      const floorDamp = Math.max(0, 1 - 6.8 * dt);
      occ.localVel.x *= floorDamp;
      occ.localVel.z *= floorDamp;
    }

    if (occ.localPos.y > HOPPER_TOP_Y + 0.45) {
      occ.localPos.y = HOPPER_TOP_Y + 0.45;
      if (occ.localVel.y > 0) occ.localVel.y = 0;
    }

    const padX =
      occ.entity.kind === 'vehicle'
        ? occ.carCrushedToCube
          ? 0.32
          : 0.24
        : occ.isPerson
          ? 0.26
          : 0.28;
    const padZ =
      occ.entity.kind === 'vehicle'
        ? occ.carCrushedToCube
          ? 0.45
          : 0.68
        : occ.isPerson
          ? 0.28
          : 0.32;
    if (occ.localPos.x < HOPPER_MIN_X + padX) {
      occ.localPos.x = HOPPER_MIN_X + padX;
      occ.localVel.x = Math.abs(occ.localVel.x) * 0.3;
    } else if (occ.localPos.x > HOPPER_MAX_X - padX) {
      occ.localPos.x = HOPPER_MAX_X - padX;
      occ.localVel.x = -Math.abs(occ.localVel.x) * 0.3;
    }
    if (occ.localPos.z < HOPPER_MIN_Z + padZ) {
      occ.localPos.z = HOPPER_MIN_Z + padZ;
      occ.localVel.z = Math.abs(occ.localVel.z) * 0.3;
    } else if (occ.localPos.z > HOPPER_MAX_Z - padZ) {
      occ.localPos.z = HOPPER_MAX_Z - padZ;
      occ.localVel.z = -Math.abs(occ.localVel.z) * 0.3;
    }

    // Smooth leaning with driving inertia
    const targetLeanZ = clamp(-accelX * 0.025, -0.35, 0.35);
    const targetLeanX = clamp(accelZ * 0.025, -0.35, 0.35);
    occ.leanX += (targetLeanX - occ.leanX) * Math.min(1, dt * 8);
    occ.leanZ += (targetLeanZ - occ.leanZ) * Math.min(1, dt * 8);

    // Apply transform to mesh (always overwriting so it stays locked in hopper!)
    if (occ.isPerson) {
      if (occ.health === 'incapacitated') {
        occ.entity.mesh.position.copy(occ.localPos);
        this.tmpEuler.set(0.35 + occ.leanX * 0.4, occ.yaw, 1.28 + occ.leanZ * 0.4, 'YXZ');
        occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);

        if (this.goreEnabled && occ.dismemberedGroup) {
          if (occ.dismemberedGroup.parent !== this.truckRig.bodyGroup) {
            this.truckRig.bodyGroup.add(occ.dismemberedGroup);
          }
          occ.dismemberedGroup.visible = true;
          occ.dismemberedGroup.position.set(
            occ.localPos.x,
            occ.localPos.y + 0.08,
            occ.localPos.z
          );
          this.tmpEuler.set(occ.leanX * 0.65, occ.yaw, occ.leanZ * 0.65, 'YXZ');
          occ.dismemberedGroup.quaternion.setFromEuler(this.tmpEuler);

          // Animate individual detached bloody parts tumbling/jostling as the truck bounces!
          const jostleEnergy = Math.min(
            1.4,
            Math.hypot(occ.localVel.x, occ.localVel.y, occ.localVel.z) * 0.22 +
              Math.hypot(accelX, accelZ) * 0.035
          );
          const children = occ.dismemberedGroup.children;
          for (let c = 0; c < children.length; c++) {
            const part = children[c];
            const meta = part.userData.gorePart as
              | { basePos: THREE.Vector3; baseRot: THREE.Euler; phase: number }
              | undefined;
            if (!meta) continue;
            const bounce =
              Math.abs(Math.sin(occ.flailPhase * 6.5 + meta.phase)) * (0.018 + jostleEnergy * 0.08);
            const tumble =
              Math.sin(occ.flailPhase * 5.2 + meta.phase * 1.3) * (0.08 + jostleEnergy * 0.42);
            part.position.set(
              meta.basePos.x + Math.sin(occ.flailPhase * 3.4 + meta.phase) * jostleEnergy * 0.04,
              meta.basePos.y + bounce,
              meta.basePos.z + Math.cos(occ.flailPhase * 3.1 + meta.phase) * jostleEnergy * 0.04
            );
            part.rotation.set(
              meta.baseRot.x + tumble,
              meta.baseRot.y + tumble * 0.7,
              meta.baseRot.z - tumble * 0.85
            );
          }
        }
      } else if (occ.health === 'injured') {
        const wobble = Math.sin(occ.flailPhase * 4.5) * 0.06;
        occ.entity.mesh.position.set(
          occ.localPos.x,
          occ.localPos.y + Math.abs(Math.sin(occ.flailPhase * 3.2)) * 0.04,
          occ.localPos.z
        );
        this.tmpEuler.set(0.28 + occ.leanX + wobble, occ.yaw, 0.24 + occ.leanZ, 'YXZ');
        occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
      } else {
        const bob = Math.abs(Math.sin(occ.flailPhase * 7.5)) * 0.08;
        const wiggle = Math.sin(occ.flailPhase * 9.5) * 0.09;
        occ.entity.mesh.position.set(
          occ.localPos.x,
          occ.localPos.y + bob,
          occ.localPos.z
        );
        this.tmpEuler.set(occ.leanX + wiggle * 0.5, occ.yaw + wiggle * 0.6, occ.leanZ + wiggle, 'YXZ');
        occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
      }

      // Ongoing commentary while riding (suppressed when underwater so garbled panic bubbles take priority)!
      if (occ.health !== 'incapacitated' && !occ.isSubmerged) {
        occ.speechTimer -= dt;
        if (occ.speechTimer <= 0 && this.globalSpeechCooldown <= 0) {
          occ.speechTimer = 4.5 + Math.random() * 4.5;
          this.globalSpeechCooldown = 2.4;
          const { text, mood, isPanic } = this.pickRidingQuote(occ.entity.kind, isSmelly);
          this.triggerOccupantBubble(occ, text, mood, isPanic, 3.0);
        }
      }
    } else if (occ.entity.kind === 'vehicle') {
      if (occ.carCrushedToCube && occ.crushedCubeMesh) {
        if (occ.crushedCubeMesh.parent !== this.truckRig.bodyGroup) {
          this.truckRig.bodyGroup.add(occ.crushedCubeMesh);
        }
        occ.crushedCubeMesh.visible = true;
        occ.crushedCubeMesh.position.copy(occ.localPos);
        this.tmpEuler.set(0.08 + occ.leanX * 0.5, occ.yaw, 0.06 + occ.leanZ * 0.5, 'YXZ');
        occ.crushedCubeMesh.quaternion.setFromEuler(this.tmpEuler);
      } else {
        // Crammed intact car tilted slightly nose-up inside the hopper bed!
        occ.entity.mesh.position.copy(occ.localPos);
        this.tmpEuler.set(0.32 + occ.leanX * 0.5, occ.yaw, 0.08 + occ.leanZ * 0.5, 'YXZ');
        occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
      }
    } else {
      occ.entity.mesh.position.copy(occ.localPos);
      this.tmpEuler.set(0.22 + occ.leanX, occ.yaw, 0.18 + occ.leanZ, 'YXZ');
      occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
    }
  }

  private pickRidingQuote(
    kind: GrabbableKind,
    isSmelly: boolean
  ): { text: string; mood: SpeechBubbleSource['mood']; isPanic: boolean } {
    if (kind === 'tip_worker') {
      return { text: pickRandom(QUOTES_RIDE_TIP_WORKER), mood: 'cheer', isPanic: false };
    }
    if (isSmelly && Math.random() < 0.65) {
      if (kind === 'school_child') {
        return { text: pickRandom(QUOTES_SMELLY_KID), mood: 'annoyed', isPanic: false };
      }
      if (kind === 'patient') {
        return { text: pickRandom(QUOTES_SMELLY_PATIENT), mood: 'panic', isPanic: true };
      }
      if (kind === 'roswell_alien') {
        return { text: pickRandom(QUOTES_SMELLY_ALIEN), mood: 'cheer', isPanic: false };
      }
      if (kind === 'hazmat_scientist') {
        return { text: pickRandom(QUOTES_SMELLY_HAZMAT), mood: 'panic', isPanic: true };
      }
      if (kind === 'conspiracy_nutter') {
        return { text: pickRandom(QUOTES_SMELLY_NUTTER), mood: 'cheer', isPanic: false };
      }
      return {
        text: pickRandom(QUOTES_SMELLY_LOCAL),
        mood: kind === 'police_officer' ? 'police' : 'furious',
        isPanic: false,
      };
    }

    if (kind === 'school_child') {
      return { text: pickRandom(QUOTES_RIDE_KID), mood: 'cheer', isPanic: false };
    }
    if (kind === 'patient') {
      return { text: pickRandom(QUOTES_RIDE_PATIENT), mood: 'panic', isPanic: true };
    }
    if (kind === 'swimmer') {
      return { text: pickRandom(QUOTES_RIDE_SWIMMER), mood: 'cheer', isPanic: false };
    }
    if (kind === 'taxi_passenger') {
      return { text: pickRandom(QUOTES_RIDE_TAXI), mood: 'annoyed', isPanic: false };
    }
    if (kind === 'stranded_skier') {
      return { text: pickRandom(QUOTES_RIDE_STRANDED_SKIER), mood: 'panic', isPanic: true };
    }
    if (kind === 'vip_skier') {
      return { text: pickRandom(QUOTES_RIDE_VIP_SKIER), mood: 'annoyed', isPanic: false };
    }
    if (kind === 'roswell_alien') {
      return { text: pickRandom(QUOTES_RIDE_ALIEN), mood: 'cheer', isPanic: false };
    }
    if (kind === 'hazmat_scientist') {
      return { text: pickRandom(QUOTES_RIDE_HAZMAT), mood: 'panic', isPanic: true };
    }
    if (kind === 'conspiracy_nutter') {
      return { text: pickRandom(QUOTES_RIDE_NUTTER), mood: 'annoyed', isPanic: false };
    }
    if (kind === 'skier') {
      return { text: pickRandom(QUOTES_RIDE_SKIER), mood: 'furious', isPanic: false };
    }
    if (kind === 'police_officer') {
      return { text: pickRandom(QUOTES_RIDE_COP), mood: 'police', isPanic: false };
    }
    return { text: pickRandom(QUOTES_RIDE_LOCAL), mood: 'furious', isPanic: false };
  }

  private updateClimbingOccupant(
    occ: HopperOccupant,
    dt: number,
    truckQuat: THREE.Quaternion
  ): void {
    if (occ.startDelay > 0) {
      occ.startDelay -= dt;
      occ.entity.mesh.position.copy(occ.localPos);
      this.tmpEuler.set(occ.leanX, occ.yaw, occ.leanZ, 'YXZ');
      occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
      return;
    }

    occ.stateTimer += dt;
    const t = clamp(occ.stateTimer / occ.stateDuration, 0, 1);
    const ease = t * t * (3 - 2 * t);

    // Scramble up toward the rear tailgate rim
    const maxReach = occ.willEscape ? 1.0 : 0.78;
    const prog = ease * maxReach;
    occ.localPos.lerpVectors(occ.climbStartLocal, occ.climbTargetLocal, prog);
    const scrambleWobble = Math.sin(this.elapsed * 22 + occ.flailPhase) * 0.14;

    occ.entity.mesh.position.copy(occ.localPos);
    this.tmpEuler.set(0.32 + scrambleWobble * 0.5, occ.yaw, scrambleWobble, 'YXZ');
    occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);

    if (t >= 1) {
      if (occ.willEscape) {
        // Vault over the rear tailgate into world space!
        this.truckRig.root.updateMatrixWorld(true);
        occ.entity.mesh.getWorldPosition(occ.vaultWorldPos);
        this.scene.add(occ.entity.mesh);
        occ.entity.mesh.position.copy(occ.vaultWorldPos);

        const rearWorldDir = this.tmpVecA
          .set(0, 0, 1)
          .applyQuaternion(truckQuat)
          .normalize();
        const lateralSpeed = (Math.random() - 0.5) * 2.6;
        const sideWorldDir = this.tmpVecB
          .set(1, 0, 0)
          .applyQuaternion(truckQuat)
          .normalize();

        const outwardSpeed = occ.health === 'healthy' ? 4.4 : 3.2;
        occ.vaultWorldVel.set(
          rearWorldDir.x * outwardSpeed + sideWorldDir.x * lateralSpeed,
          occ.health === 'healthy' ? 3.8 : 2.3,
          rearWorldDir.z * outwardSpeed + sideWorldDir.z * lateralSpeed
        );

        occ.state = 'vaulting_out';
        occ.stateTimer = 0;
        occ.stateDuration = 0.65;
        occ.runYaw = Math.atan2(occ.runDir.x, occ.runDir.z);
      } else {
        // Slip back down onto the rubbish heap groaning!
        occ.state = 'slipping_back';
        occ.stateTimer = 0;
        occ.stateDuration = 0.45;
        occ.climbStartLocal.copy(occ.localPos);
        occ.climbTargetLocal.set(
          clamp(occ.localPos.x, -0.55, 0.55),
          2.02,
          1.95
        );
        this.triggerOccupantBubble(
          occ,
          pickRandom(
            occ.isAutoEscape && occ.health === 'injured'
              ? QUOTES_AUTO_ESCAPE_INJURED_SLIP
              : QUOTES_STUCK_SLIP
          ),
          'panic',
          true,
          3.2
        );
      }
    }
  }

  private updateSlippingOccupant(
    occ: HopperOccupant,
    dt: number,
    fillSurfaceY: number
  ): void {
    occ.stateTimer += dt;
    const t = clamp(occ.stateTimer / occ.stateDuration, 0, 1);
    const ease = t * t; // accelerating slide down

    occ.climbTargetLocal.y = Math.max(2.02, fillSurfaceY + 0.68);
    occ.localPos.lerpVectors(occ.climbStartLocal, occ.climbTargetLocal, ease);

    occ.entity.mesh.position.copy(occ.localPos);
    this.tmpEuler.set(-0.65 * Math.sin(t * Math.PI), occ.yaw, 0.45 * Math.sin(t * Math.PI), 'YXZ');
    occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);

    if (t >= 1) {
      occ.state = 'riding';
      occ.localVel.set(0, -1.0, -0.8);
      occ.speechTimer = 3.5 + Math.random() * 2.5;
    }
  }

  private updateVaultingOccupant(occ: HopperOccupant, dt: number): void {
    occ.stateTimer += dt;
    occ.vaultWorldVel.y -= 14.5 * dt;
    occ.vaultWorldPos.addScaledVector(occ.vaultWorldVel, dt);

    const groundY = occ.entity.kind === 'school_child' ? 0.62 : 0.85;
    occ.entity.mesh.position.copy(occ.vaultWorldPos);

    if (occ.health === 'injured') {
      this.tmpEuler.set(occ.stateTimer * 5.2, occ.runYaw, 0.55, 'YXZ');
    } else {
      this.tmpEuler.set(0.35 * Math.sin(occ.stateTimer * 7), occ.runYaw, 0, 'YXZ');
    }
    occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);

    if (occ.vaultWorldPos.y <= groundY) {
      occ.vaultWorldPos.y = groundY;
      occ.entity.mesh.position.copy(occ.vaultWorldPos);
      occ.state = 'running_off';
      occ.stateTimer = 0;
      occ.stateDuration = 2.4;
      occ.flopTimer = occ.health === 'injured' ? 0.42 : 0;

      if (occ.entity.kind === 'conspiracy_nutter' && occ.dropOffJobKind === 'security_drop') {
        this.triggerOccupantBubble(
          occ,
          QUOTE_NUTTER_SECURITY_SNITCHED,
          'furious',
          true,
          3.2
        );
      } else if (occ.entity.kind === 'conspiracy_nutter' && occ.dropOffJobKind === 'smuggle_drop') {
        this.triggerOccupantBubble(
          occ,
          QUOTE_NUTTER_SMUGGLE_DELIVERED,
          'cheer',
          false,
          3.2
        );
      } else if (occ.health === 'injured') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_INJURED),
          'annoyed',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'school_child') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_HEALTHY_KID),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'patient') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_HEALTHY_PATIENT),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'swimmer') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_SWIMMER),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'taxi_passenger') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_TAXI),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'stranded_skier') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_STRANDED_SKIER),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'vip_skier') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_VIP_SKIER),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'roswell_alien') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_ALIEN),
          'cheer',
          false,
          2.6
        );
      } else if (occ.entity.kind === 'hazmat_scientist') {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_HAZMAT),
          'cheer',
          false,
          2.6
        );
      } else {
        this.triggerOccupantBubble(
          occ,
          pickRandom(QUOTES_ESCAPE_HEALTHY_OTHER),
          'cheer',
          false,
          2.6
        );
      }
    }
  }

  private updateRunningOffOccupant(occ: HopperOccupant, dt: number): boolean {
    occ.stateTimer += dt;
    const groundY = occ.entity.kind === 'school_child' ? 0.62 : 0.85;

    if (occ.flopTimer > 0) {
      // Brief comedic flop on the pavement before limping off
      occ.flopTimer -= dt;
      occ.entity.mesh.position.set(occ.vaultWorldPos.x, groundY * 0.55, occ.vaultWorldPos.z);
      this.tmpEuler.set(1.15, occ.runYaw, 0.4, 'YXZ');
      occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
    } else {
      const runSpeed = occ.health === 'injured' ? 2.1 : 4.2;
      occ.vaultWorldPos.x += occ.runDir.x * runSpeed * dt;
      occ.vaultWorldPos.z += occ.runDir.z * runSpeed * dt;
      const bounce = Math.abs(Math.sin(occ.stateTimer * (occ.health === 'injured' ? 7 : 13))) * 0.16;
      occ.entity.mesh.position.set(occ.vaultWorldPos.x, groundY + bounce, occ.vaultWorldPos.z);

      const limpTilt = occ.health === 'injured' ? 0.25 + Math.sin(occ.stateTimer * 7) * 0.14 : 0;
      this.tmpEuler.set(0.12, occ.runYaw, limpTilt, 'YXZ');
      occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);
    }

    // Smoothly shrink/fade cleanly in the final 0.55s
    const timeLeft = occ.stateDuration - occ.stateTimer;
    if (timeLeft < 0.55) {
      const s = clamp(timeLeft / 0.55, 0.01, 1);
      occ.entity.mesh.scale.copy(occ.baseScale).multiplyScalar(s);
    }

    return occ.stateTimer >= occ.stateDuration;
  }

  private updateBeamingUpOccupant(occ: HopperOccupant, dt: number): boolean {
    occ.stateTimer += dt;
    // Float straight UP into the Mothership tractor beam at +8.5 m/s while gently spinning & glowing!
    occ.vaultWorldPos.y += 8.5 * dt;
    occ.runYaw += dt * 4.2;

    occ.entity.mesh.position.copy(occ.vaultWorldPos);
    this.tmpEuler.set(
      Math.sin(occ.stateTimer * 5.0) * 0.14,
      occ.runYaw,
      Math.cos(occ.stateTimer * 4.3) * 0.14,
      'YXZ'
    );
    occ.entity.mesh.quaternion.setFromEuler(this.tmpEuler);

    if (occ.beamAuraMesh) {
      occ.beamAuraMesh.rotation.y -= dt * 6.5;
      const pulse = 0.88 + Math.sin(occ.stateTimer * 14.0) * 0.16;
      occ.beamAuraMesh.scale.set(pulse, 1.0 + Math.sin(occ.stateTimer * 9.0) * 0.08, pulse);
      const auraMat = occ.beamAuraMesh.material;
      if (auraMat instanceof THREE.MeshBasicMaterial) {
        const fade = clamp((occ.stateDuration - occ.stateTimer) / 0.5, 0, 1);
        auraMat.opacity = (0.34 + 0.16 * Math.sin(occ.stateTimer * 12.0)) * fade;
      }
    }

    const timeLeft = occ.stateDuration - occ.stateTimer;
    if (timeLeft < 0.45) {
      const s = clamp(timeLeft / 0.45, 0.01, 1);
      occ.entity.mesh.scale.copy(occ.baseScale).multiplyScalar(s);
    }

    return occ.stateTimer >= occ.stateDuration;
  }
}
