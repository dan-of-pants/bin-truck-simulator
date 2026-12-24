import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  GrabbableEntity,
  HousePlot,
  SpeechBubbleSource,
  SuburbLayout,
} from '../types';

export interface LocalsCallbacks {
  onLocalSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onLocalGrabbed?: (entity: GrabbableEntity) => void;
  onLocalHoppered?: (entity: GrabbableEntity) => void;
  onProjectileHitTruck?: (pos: THREE.Vector3, damageBounce: number) => void;
  onProjectileThrown?: (localLabel: string) => void;
}

export interface SpawnAngryLocalOptions {
  label: string;
  quote: string;
  truckPos: THREE.Vector3;
  isPoliceOfficer?: boolean;
  houseIndex?: number;
}

type LocalAIState = 'idle' | 'annoyed' | 'grabbed' | 'tumbled' | 'hoppered';
type DisturbanceReason = 'bin_tipped' | 'lawn_driven' | 'prop_stolen' | 'horn';
type HeadwearStyle = 'sunhat' | 'beanie' | 'curlers' | 'bald' | 'cap' | 'police_cap';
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
}

interface LocalVisualRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

interface LocalAgent {
  id: string;
  persona: LocalPersona;
  entity: GrabbableEntity;
  rig: LocalVisualRig;
  state: LocalAIState;
  homeHouse: HousePlot;
  waypoints: THREE.Vector3[];
  waypointIndex: number;
  pauseTimer: number;
  angerTimer: number;
  angerLevel: number;
  annoyedElapsed: number;
  throwCooldown: number;
  throwWindup: number;
  throwFollowThrough: number;
  isDynamicSpawn: boolean;
  tumbleTimer: number;
  speechCooldown: number;
  panicSpeakTimer: number;
  animTime: number;
  yaw: number;
  activeBubble: SpeechBubbleSource | null;
}

interface PooledProjectile {
  active: boolean;
  hitTruck: boolean;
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

const MAX_ACTIVE_LOCALS = 18;
const MAX_PROJECTILES = 24;
const PROJECTILE_GRAVITY = 14.5;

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
  {
    name: 'Bingo Beryl',
    houseIndex: 19,
    shirtColor: 0xa855f7,
    pantsColor: 0x4c1d95,
    skinColor: 0xfbd3b6,
    hatColor: 0xf9a8d4,
    headwear: 'curlers',
    isBathrobe: true,
    isHiVis: false,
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

const DYNAMIC_SHIRT_COLORS = [0x3b82f6, 0xef4444, 0x10b981, 0xf59e0b, 0x8b5cf6, 0xec4899];
const DYNAMIC_PANTS_COLORS = [0x1f2937, 0x334155, 0x3f3f46, 0x1e3a5f];
const DYNAMIC_SKIN_COLORS = [0xf4c29f, 0xffd5b8, 0xe8b490, 0xc68642, 0xf7caa8];
const DYNAMIC_HEADWEAR: HeadwearStyle[] = ['cap', 'beanie', 'sunhat', 'bald'];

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
  const torsoH = persona.isBathrobe ? 0.72 : 0.56;
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, persona.isBathrobe ? 0.3 : 0.23, torsoH, 8),
    shirtMat
  );
  torso.position.y = persona.isBathrobe ? -0.02 : 0.06;
  torso.castShadow = true;
  root.add(torso);

  // Bathrobe sash, Hi-Vis reflective stripes, or Police uniform details
  if (persona.isPolice) {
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
  } else if (persona.isBathrobe) {
    const sash = new THREE.Mesh(
      new THREE.CylinderGeometry(0.275, 0.285, 0.09, 8),
      flatMat(0xf8f9fa, 0.9)
    );
    sash.position.y = -0.04;
    root.add(sash);
  } else if (persona.isHiVis) {
    const stripeMat = flatMat(0xeef4f8, 0.35);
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
  head.castShadow = true;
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
    brim.castShadow = true;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.16, 10), hatMat);
    crown.position.y = 0.24;
    crown.castShadow = true;
    headGroup.add(brim, crown);
  } else if (persona.headwear === 'beanie') {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.23, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), hatMat);
    dome.position.y = 0.06;
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.065, 0), flatMat(0xffffff, 0.9));
    pom.position.y = 0.31;
    headGroup.add(dome, pom);
  } else if (persona.headwear === 'curlers') {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.225, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), flatMat(0xc9c9c9, 0.9));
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
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.08, 10), flatMat(0xf1f5f9, 0.6));
    band.position.y = 0.16;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.22, 0.13, 10), hatMat);
    crown.position.y = 0.25;
    crown.castShadow = true;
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
  } else {
    // Bald shiny dome with grey side tufts
    const tuftMat = flatMat(0xd0d4d8, 0.9);
    for (const tx of [-0.21, 0.21]) {
      const tuft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.16), tuftMat);
      tuft.position.set(tx, 0.04, -0.02);
      headGroup.add(tuft);
    }
  }

  root.add(headGroup);

  // Arms (pivoted at shoulder)
  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.31, 0.28, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.44, 0.13), shirtMat);
    sleeve.position.y = -0.2;
    sleeve.castShadow = true;
    const fist = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
    fist.position.y = -0.46;
    pivot.add(sleeve, fist);
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  root.add(leftArmPivot, rightArmPivot);

  // Legs (pivoted at hip)
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, -0.24, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.14), pantsMat);
    leg.position.y = -0.26;
    leg.castShadow = true;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.24), slipperMat);
    foot.position.set(0, -0.55, 0.05);
    foot.castShadow = true;
    pivot.add(leg, foot);
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  root.add(leftLegPivot, rightLegPivot);

  return {
    root,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
  };
}

function createProjectileMesh(kind: ProjectileKind): THREE.Object3D {
  if (kind === 'rock') {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), flatMat(0x7c8594, 0.92));
    rock.castShadow = true;
    return rock;
  }
  if (kind === 'brick') {
    const brick = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.13, 0.15), flatMat(0xb94a38, 0.88));
    brick.castShadow = true;
    return brick;
  }
  if (kind === 'bag') {
    const group = new THREE.Group();
    const bagMat = flatMat(0x232930, 0.76);
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 0), bagMat);
    body.scale.set(1.0, 1.15, 0.95);
    body.castShadow = true;
    const knot = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.14, 6), flatMat(0x4a5568, 0.82));
    knot.position.y = 0.23;
    knot.rotation.x = Math.PI;
    group.add(body, knot);
    return group;
  }
  // 'slipper'
  const group = new THREE.Group();
  const slipperMat = flatMat(0xffb703, 0.86);
  const sole = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.32), flatMat(0x523a28, 0.9));
  const upper = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.09, 0.19), slipperMat);
  upper.position.set(0, 0.06, 0.05);
  sole.castShadow = true;
  upper.castShadow = true;
  group.add(sole, upper);
  return group;
}

const PROJECTILE_KINDS: readonly ProjectileKind[] = ['rock', 'brick', 'bag', 'slipper'];

export class LocalsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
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
    this.propMaterial = propMaterial;
    this.callbacks = callbacks ?? {};
    this.lastTruckPos.copy(layout.truckSpawnPos);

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
    for (let i = 0; i < PERSONAS.length; i++) {
      const persona = PERSONAS[i];
      const house = this.layout.houses[persona.houseIndex % this.layout.houses.length];
      const spawnPos = house.lawnCenter
        .clone()
        .addScaledVector(house.lotNormal, -0.8)
        .addScaledVector(house.streetTangent, 0.8);
      spawnPos.y = 0.86;

      // Face toward street initially
      const initialYaw = Math.atan2(-house.lotNormal.x, -house.lotNormal.z);
      this.createAgent(persona, house, spawnPos, initialYaw, false);
    }
  }

  private createAgent(
    persona: LocalPersona,
    house: HousePlot,
    spawnPos: THREE.Vector3,
    initialYaw: number,
    isDynamicSpawn: boolean
  ): LocalAgent {
    const idx = this.localCounter++;
    const rig = createLocalMesh(persona);
    rig.root.position.copy(spawnPos);
    rig.root.rotation.y = initialYaw;
    this.scene.add(rig.root);

    const body = new CANNON.Body({
      mass: 65,
      material: this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.3, 0.85, 0.24)),
      position: new CANNON.Vec3(spawnPos.x, spawnPos.y, spawnPos.z),
      linearDamping: 0.28,
      angularDamping: 0.4,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: LOCAL_COLLISION_MASK,
    });
    body.angularFactor.set(0, 1, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), initialYaw);
    this.world.addBody(body);

    const isPolice = Boolean(persona.isPolice);
    const id = isPolice ? `police_officer_${idx}` : `local_${idx}`;
    const waypoints: THREE.Vector3[] = [
      house.lawnCenter.clone().addScaledVector(house.streetTangent, -2.0),
      house.lawnCenter
        .clone()
        .addScaledVector(house.lotNormal, -2.4)
        .addScaledVector(house.streetTangent, 0.5),
      house.drivewayPos.clone().addScaledVector(house.lotNormal, 1.2),
      house.lawnCenter.clone().addScaledVector(house.lotNormal, 1.4),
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
      homeHouseIndex: house.index,
      grabOffsetY: 0.1,
    };

    const agent: LocalAgent = {
      id,
      persona,
      entity,
      rig,
      state: 'idle',
      homeHouse: house,
      waypoints,
      waypointIndex: idx % waypoints.length,
      pauseTimer: 1.0 + (idx % 3) * 0.7,
      angerTimer: 0,
      angerLevel: 0,
      annoyedElapsed: 0,
      throwCooldown: 1.8 + Math.random() * 1.5,
      throwWindup: 0,
      throwFollowThrough: 0,
      isDynamicSpawn,
      tumbleTimer: 0,
      speechCooldown: 0,
      panicSpeakTimer: 0,
      animTime: idx * 1.3,
      yaw: initialYaw,
      activeBubble: null,
    };

    // Ragdoll tumble if bumped hard by the truck!
    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (agent.state === 'grabbed' || agent.state === 'hoppered') return;
      const hitByTruck = (ev.body.collisionFilterGroup & COLLISION_GROUPS.TRUCK) !== 0;
      if (!hitByTruck) return;
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 3.2) {
        agent.state = 'tumbled';
        agent.tumbleTimer = 0;
        agent.throwWindup = 0;
        agent.angerLevel = Math.min(100, agent.angerLevel + 45);
        body.angularFactor.set(1, 1, 1);
        this.speak(agent, pickRandom(QUOTES_YEET), 'panic', true, 2.8, true);
      } else if (agent.state === 'idle') {
        agent.state = 'annoyed';
        agent.angerTimer = 12;
        agent.angerLevel = Math.min(100, Math.max(agent.angerLevel + 45, 50));
        agent.annoyedElapsed = 0;
        this.speak(
          agent,
          isPolice ? 'HEY! WATCH THE UNIFORM!' : 'OI! WATCH WHERE YOU ARE GOING!',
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
      agent.angerLevel = 100;
      agent.panicSpeakTimer = 2.1;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      this.speak(
        agent,
        isPolice ? 'UNHAND AN OFFICER OF THE LAW!' : pickRandom(QUOTES_PANIC),
        'panic',
        true,
        2.6,
        true
      );
      this.callbacks.onLocalGrabbed?.(entity);
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      if (agent.state === 'hoppered') return;
      agent.state = 'tumbled';
      agent.tumbleTimer = 0;
      body.wakeUp();
      body.angularFactor.set(1, 1, 1);
      if (wasYeeted) {
        this.speak(agent, pickRandom(QUOTES_YEET), 'panic', true, 2.8, true);
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      agent.state = 'hoppered';
      agent.throwWindup = 0;
      this.speak(
        agent,
        isPolice ? 'CALLING FOR BACKUP FROM THE HOPPER!' : pickRandom(QUOTES_HOPPERED),
        isPolice ? 'police' : 'furious',
        true,
        4.2,
        true
      );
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
    const house =
      options.houseIndex !== undefined &&
      options.houseIndex >= 0 &&
      options.houseIndex < this.layout.houses.length
        ? this.layout.houses[options.houseIndex]
        : this.findNearestHouse(pos);

    const persona: LocalPersona = isPolice
      ? {
          name: options.label,
          houseIndex: house.index,
          shirtColor: 0x1a3052,
          pantsColor: 0x101d34,
          skinColor: pickRandom(DYNAMIC_SKIN_COLORS),
          hatColor: 0x142442,
          headwear: 'police_cap',
          isBathrobe: false,
          isHiVis: false,
          isPolice: true,
        }
      : {
          name: options.label,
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

    const spawnPos = new THREE.Vector3(pos.x, Math.max(pos.y, 0.86), pos.z);
    const initialYaw = Math.atan2(
      options.truckPos.x - spawnPos.x,
      options.truckPos.z - spawnPos.z
    );

    const agent = this.createAgent(persona, house, spawnPos, initialYaw, true);
    agent.state = 'annoyed';
    agent.angerTimer = 18.0;
    agent.angerLevel = 75;
    agent.annoyedElapsed = 1.6;
    agent.throwCooldown = 1.3 + Math.random() * 1.1;

    this.speak(
      agent,
      options.quote,
      isPolice ? 'police' : 'furious',
      false,
      3.6,
      true
    );

    return agent.entity;
  }

  private speak(
    agent: LocalAgent,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration = 3.2,
    force = false
  ): void {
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
    const quotes = QUOTES_BY_REASON[reason];
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (
        agent.state === 'grabbed' ||
        agent.state === 'hoppered' ||
        agent.state === 'tumbled'
      ) {
        continue;
      }

      const dx = truckPos.x - agent.entity.body.position.x;
      const dz = truckPos.z - agent.entity.body.position.z;
      const distSq = dx * dx + dz * dz;

      const isHomeMatch = houseIndex >= 0 && agent.homeHouse.index === houseIndex;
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
      this.speak(agent, pickRandom(quotes), mood, false, 3.3, wasIdle);
    }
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

  public update(dt: number, truckPos: THREE.Vector3): void {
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

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      const { body } = agent.entity;
      const { rig } = agent;

      agent.animTime += clampedDt;
      if (agent.speechCooldown > 0) {
        agent.speechCooldown = Math.max(0, agent.speechCooldown - clampedDt);
      }
      if (agent.throwCooldown > 0) {
        agent.throwCooldown = Math.max(0, agent.throwCooldown - clampedDt);
      }

      // Passive lawn-intrusion check (suppressed during initial 3.5s grace & requires truck close on their lawn)
      if (
        this.elapsedTime >= 3.5 &&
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

      // State machine
      if (agent.state === 'idle') {
        agent.angerLevel = Math.max(0, agent.angerLevel - 6 * clampedDt);
        this.updateIdle(agent, clampedDt);
      } else if (agent.state === 'annoyed') {
        this.updateAnnoyed(agent, clampedDt, truckPos);
      } else if (agent.state === 'grabbed') {
        this.updateGrabbed(agent, clampedDt);
      } else if (agent.state === 'tumbled') {
        this.updateTumbled(agent, clampedDt);
      } else if (agent.state === 'hoppered') {
        this.updateHoppered(agent);
      }

      // Sync physics body -> visual mesh
      rig.root.position.set(body.position.x, body.position.y, body.position.z);
      rig.root.quaternion.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );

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

    this.updateProjectiles(clampedDt, truckPos);
  }

  private launchProjectileFrom(agent: LocalAgent, truckPos: THREE.Vector3): void {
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

    const rawDist = Math.hypot(truckPos.x - proj.pos.x, truckPos.z - proj.pos.z);
    const flightTime = THREE.MathUtils.clamp(rawDist / 13.5, 0.42, 1.35);

    // Slight lead along estimated truck velocity + minor organic throw scatter
    const leadScale = 0.42;
    const aimX =
      truckPos.x + this.estimatedTruckVel.x * flightTime * leadScale + (Math.random() - 0.5) * 0.7;
    const aimY = truckPos.y + 1.45 + Math.random() * 0.45;
    const aimZ =
      truckPos.z + this.estimatedTruckVel.z * flightTime * leadScale + (Math.random() - 0.5) * 0.7;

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
    proj.age = 0;
    proj.maxAge = 4.2;
    proj.mesh.position.copy(proj.pos);
    proj.mesh.visible = true;

    this.callbacks.onProjectileThrown?.(agent.entity.label);
  }

  private updateProjectiles(dt: number, truckPos: THREE.Vector3): void {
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

  private updateIdle(agent: LocalAgent, dt: number): void {
    const { body } = agent.entity;
    const { rig } = agent;
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);

    const target = agent.waypoints[agent.waypointIndex];
    const dx = target.x - body.position.x;
    const dz = target.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    let isWalking = false;
    if (dist < 0.7) {
      body.velocity.x *= 0.8;
      body.velocity.z *= 0.8;
      agent.pauseTimer -= dt;
      if (agent.pauseTimer <= 0) {
        agent.waypointIndex = (agent.waypointIndex + 1) % agent.waypoints.length;
        agent.pauseTimer = 1.6 + Math.random() * 2.2;
      }
    } else {
      isWalking = true;
      const desiredYaw = Math.atan2(dx, dz);
      agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 6);
      const speed = 1.45;
      body.velocity.x = (dx / dist) * speed;
      body.velocity.z = (dz / dist) * speed;
    }

    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Gentle stroll animation
    const swing = isWalking ? Math.sin(agent.animTime * 6.5) * 0.55 : 0;
    rig.leftLegPivot.rotation.x = swing;
    rig.rightLegPivot.rotation.x = -swing;
    rig.leftArmPivot.rotation.x = -swing * 0.7;
    rig.rightArmPivot.rotation.x = swing * 0.7;
    rig.leftArmPivot.rotation.z = 0;
    rig.rightArmPivot.rotation.z = 0;
    rig.headGroup.rotation.y = isWalking ? 0 : Math.sin(agent.animTime * 1.4) * 0.35;
  }

  private updateAnnoyed(agent: LocalAgent, dt: number, truckPos: THREE.Vector3): void {
    const { body } = agent.entity;
    const { rig } = agent;
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);

    agent.angerTimer -= dt;
    agent.annoyedElapsed += dt;
    agent.angerLevel = Math.min(100, agent.angerLevel + 10 * dt);

    const dx = truckPos.x - body.position.x;
    const dz = truckPos.z - body.position.z;
    const dist = Math.hypot(dx, dz);

    // Calm down if timer expires or truck drives far away
    if (agent.angerTimer <= 0 || dist > 28) {
      agent.state = 'idle';
      agent.throwWindup = 0;
      agent.throwFollowThrough = 0;
      return;
    }

    // Face the truck
    const desiredYaw = Math.atan2(dx, dz);
    agent.yaw += shortestAngleDiff(agent.yaw, desiredYaw) * Math.min(1, dt * 9);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

    // Trigger projectile throw windup when angry enough and within 2.8m..24m
    const readyToThrow =
      agent.throwWindup <= 0 &&
      agent.throwFollowThrough <= 0 &&
      agent.throwCooldown <= 0 &&
      (agent.angerLevel >= 40 || agent.annoyedElapsed > 1.8) &&
      dist >= 2.8 &&
      dist <= 24.0;

    if (readyToThrow) {
      agent.throwWindup = 0.36;
      const line = agent.persona.isPolice
        ? pickRandom(QUOTES_POLICE_THROW)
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

    // Pause stomping briefly during throw windup for clean silhouette
    const isStomping = dist > 4.6 && agent.throwWindup <= 0;
    if (isStomping) {
      const speed = agent.persona.isPolice ? 3.7 : 3.35;
      body.velocity.x = (dx / dist) * speed;
      body.velocity.z = (dz / dist) * speed;
    } else {
      body.velocity.x *= 0.75;
      body.velocity.z *= 0.75;
      // Occasional follow-up grumble while shaking fist
      if (agent.speechCooldown <= 0 && agent.throwWindup <= 0) {
        this.speak(
          agent,
          agent.persona.isPolice ? 'STEP OUT OF THE CAB!' : pickRandom(QUOTES_ANNOYED_GENERIC),
          agent.persona.isPolice ? 'police' : 'annoyed',
          false,
          3.0,
          false
        );
      }
    }

    // Angry stomp + throw windup / follow-through / raised fist shake!
    const stompSwing = isStomping ? Math.sin(agent.animTime * 13) * 0.85 : 0;
    rig.leftLegPivot.rotation.x = stompSwing;
    rig.rightLegPivot.rotation.x = -stompSwing;
    rig.leftArmPivot.rotation.x = -stompSwing * 0.6;
    rig.leftArmPivot.rotation.z = -0.25;

    if (agent.throwWindup > 0) {
      agent.throwWindup -= dt;
      const windProgress = 1 - Math.max(0, agent.throwWindup / 0.36);
      rig.rightArmPivot.rotation.x = -2.2 - windProgress * 1.45;
      rig.rightArmPivot.rotation.z = 0.38;
      if (agent.throwWindup <= 0) {
        this.launchProjectileFrom(agent, truckPos);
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

  private updateGrabbed(agent: LocalAgent, dt: number): void {
    const { rig } = agent;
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

  private updateTumbled(agent: LocalAgent, dt: number): void {
    const { body } = agent.entity;
    const { rig } = agent;
    agent.tumbleTimer += dt;

    // Flail lightly while tumbling through the air
    const t = agent.animTime * 12;
    rig.leftArmPivot.rotation.x = Math.sin(t) * 0.9;
    rig.rightArmPivot.rotation.x = Math.cos(t) * 0.9;
    rig.leftArmPivot.rotation.z = -0.5;
    rig.rightArmPivot.rotation.z = 0.5;
    rig.leftLegPivot.rotation.x = Math.cos(t) * 0.7;
    rig.rightLegPivot.rotation.x = -Math.cos(t) * 0.7;
    rig.headGroup.rotation.y = 0;

    // Recover upright furious once settled on the ground!
    const speedSq = body.velocity.lengthSquared();
    if (agent.tumbleTimer > 1.6 && speedSq < 0.85 && body.position.y < 1.55) {
      agent.state = 'annoyed';
      agent.angerTimer = 14.0;
      agent.angerLevel = Math.min(100, Math.max(agent.angerLevel + 35, 65));
      agent.annoyedElapsed = 1.2;
      body.angularFactor.set(0, 1, 0);
      body.angularVelocity.set(0, 0, 0);
      body.velocity.set(0, 1.8, 0);
      body.position.y = Math.max(body.position.y, 0.9);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
      this.speak(
        agent,
        agent.persona.isPolice ? 'THAT IS ASSAULTING AN OFFICER!' : 'RIGHT! THAT DOES IT!',
        agent.persona.isPolice ? 'police' : 'furious',
        false,
        3.2,
        true
      );
    }
  }

  private updateHoppered(agent: LocalAgent): void {
    const { rig } = agent;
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
