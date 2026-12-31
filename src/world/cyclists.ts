import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type RoadNode,
  type SpeechBubbleSource,
  type SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface CyclistsCallbacks {
  onCyclistSpeak?: (bubble: SpeechBubbleSource, isPanic: boolean) => void;
  onCyclistHit?: (entity: GrabbableEntity, causedByPlayer: boolean) => void;
  onCyclistHoppered?: (entity: GrabbableEntity) => void;
}

type CyclistAIState = 'riding' | 'tumbled' | 'grabbed' | 'hoppered' | 'dead';

interface CollideEventLike {
  body: CANNON.Body;
  contact: CANNON.ContactEquation;
}

interface CyclistVisualRig {
  root: THREE.Group;
  leanGroup: THREE.Group;
  frontWheelPivot: THREE.Group;
  rearWheelPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

interface PelotonSlot {
  lat: number; // +right from peloton center
  fwd: number; // +forward along peloton travel direction
}

interface PelotonPack {
  id: number;
  prevNodeId: number;
  targetNodeId: number;
  centerPos: THREE.Vector3;
  forwardDir: THREE.Vector3;
  yaw: number;
  cruiseSpeed: number;
  packShoutCooldown: number;
}

interface CyclistAgent {
  id: string;
  packIndex: number;
  slotIndex: number;
  entity: GrabbableEntity;
  rig: CyclistVisualRig;
  state: CyclistAIState;
  yaw: number;
  leanAngle: number;
  wheelSpin: number;
  pedalPhase: number;
  tumbleTimer: number;
  hitCooldown: number;
  speechCooldown: number;
  activeBubble: SpeechBubbleSource | null;
  isDead: boolean;
  isDistanceCulled: boolean;
}

interface CyclistPalette {
  frameColor: number;
  jerseyColor: number;
  helmetColor: number;
  accentColor: number;
  skinColor: number;
}

const CYCLIST_MASS = 58;
const BODY_HALF_HEIGHT = 0.72;
const WHEEL_RADIUS = 0.34;
const CYCLIST_LANE_OFFSET = 3.05;
const TRUCK_SHOUT_RADIUS = 14.0;
const TUMBLE_DURATION = 5.0;

const CYCLIST_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

// Staggered 2x2+1 peloton formation (5 riders per pack)
const PELOTON_SLOTS: readonly PelotonSlot[] = [
  { lat: 0.0, fwd: 2.3 },    // Point / lead rider (+1)
  { lat: -0.74, fwd: 0.65 }, // Row 1 left
  { lat: 0.74, fwd: 0.25 },  // Row 1 right (staggered)
  { lat: -0.74, fwd: -1.3 }, // Row 2 left
  { lat: 0.74, fwd: -1.7 },  // Row 2 right (staggered)
];

const CYCLIST_PALETTES: readonly CyclistPalette[] = [
  { frameColor: 0x39ff14, jerseyColor: 0x16db65, helmetColor: 0xffffff, accentColor: 0x0b132b, skinColor: 0xf4c29f },
  { frameColor: 0x00f5ff, jerseyColor: 0x00bbf9, helmetColor: 0x111827, accentColor: 0xffe600, skinColor: 0xe8b490 },
  { frameColor: 0xff2a85, jerseyColor: 0xf72585, helmetColor: 0xf8fafc, accentColor: 0x00f5d4, skinColor: 0xffd5b8 },
  { frameColor: 0xffe600, jerseyColor: 0xffbe0b, helmetColor: 0x1e293b, accentColor: 0xff006e, skinColor: 0xe5b18c },
  { frameColor: 0xff5400, jerseyColor: 0x00f5d4, helmetColor: 0xff2a85, accentColor: 0x111827, skinColor: 0xf6c7a4 },
];

const INDIGNANT_QUOTES: readonly string[] = [
  'ON YOUR LEFT!',
  'SHARE THE ROAD!',
  'THIS BIKE COSTS $8,000!',
  'MY STRAVA SEGMENT!',
  'KEEP 1.5 METRES, MATE!',
  'CARBON FIBRE COMING THROUGH!',
];

const PANIC_HIT_QUOTES: readonly string[] = [
  'MY CARBON FRAME!!',
  'MY $8,000 BIKE!!',
  'MY STRAVA RECORD IS RUINED!!',
  'CALL AN AMBULANCE FOR MY WHEELS!!',
  'NOT THE LYCRA!!',
];

const GRAB_PANIC_QUOTES: readonly string[] = [
  'HEY! UNHAND MY PELOTON!',
  'PUT MY CARBON BIKE DOWN!!',
  'THIS IS NOT ON THE STRAVA ROUTE!!',
  'MY CLEATS ARE CLIPPED IN!!',
];

const HOPPERED_QUOTES: readonly string[] = [
  'THIS IS RUINING MY CADENCE!!',
  'GET ME OUT—MY BIKE IS $8,000!!',
  'REPORTING THIS TO THE CYCLING CLUB!!',
];

function flatMat(
  color: number,
  roughness = 0.72,
  metalness = 0.12
): THREE.MeshStandardMaterial {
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

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function shortestAngleDiff(from: number, to: number): number {
  return wrapAngleRad(to - from);
}

/**
 * Adds a thin cylinder tube between two 3D points (used for the racing bike frame).
 */
function addFrameTube(
  parent: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.MeshStandardMaterial
): void {
  const delta = new THREE.Vector3().subVectors(b, a);
  const len = delta.length();
  if (len < 0.001) return;
  const tube = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, len, 6),
    mat
  );
  tube.position.copy(a).add(b).multiplyScalar(0.5);
  tube.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    delta.normalize()
  );
  tube.castShadow = false;
  parent.add(tube);
}

/**
 * Builds a low-poly racing bike + forward-leaning Lycra cyclist with aero helmet,
 * sunglasses, spinning wheels, and articulated pumping legs.
 * Merges static frame, rider head/arms, torso (single shadow caster), wheels, and legs
 * into 6 lean draw calls per cyclist via mergeStaticChildren().
 */
function createCyclistMesh(palette: CyclistPalette): CyclistVisualRig {
  const root = new THREE.Group();
  const leanGroup = new THREE.Group();
  // Shift down by BODY_HALF_HEIGHT so model y = 0 sits right on the road surface
  leanGroup.position.y = -BODY_HALF_HEIGHT;
  root.add(leanGroup);

  const staticGroup = new THREE.Group();
  const torsoGroup = new THREE.Group();
  leanGroup.add(staticGroup, torsoGroup);

  // Unified roughness/metalness buckets per merged group so each group collapses to 1 draw call!
  const frameMat = flatMat(palette.frameColor, 0.55, 0.08);
  const darkMetalMat = flatMat(0x1f242d, 0.55, 0.08);
  const tireMat = flatMat(0x181a1f, 0.5, 0.25);
  const rimMat = flatMat(0xdbe2ea, 0.45, 0.25);
  const wheelHubMat = flatMat(0x1f242d, 0.45, 0.25);
  const lycraShortsMat = flatMat(0x161922, 0.58, 0.08);
  const jerseyMat = flatMat(palette.jerseyColor, 0.58, 0.08);
  const accentMat = flatMat(palette.accentColor, 0.55, 0.08);
  const helmetMat = flatMat(palette.helmetColor, 0.52, 0.08);
  const visorMat = flatMat(0x00e5ff, 0.52, 0.08);
  const skinMat = flatMat(palette.skinColor, 0.62, 0.04);

  // --- Racing Bike Static Frame (+Z is forward!) ---
  const rearAxle = new THREE.Vector3(0, WHEEL_RADIUS, -0.58);
  const frontAxle = new THREE.Vector3(0, WHEEL_RADIUS, 0.58);
  const bottomBracket = new THREE.Vector3(0, 0.31, -0.06);
  const seatCluster = new THREE.Vector3(0, 0.84, -0.24);
  const headTop = new THREE.Vector3(0, 0.84, 0.4);
  const headBot = new THREE.Vector3(0, 0.68, 0.44);

  // Main diamond triangle
  addFrameTube(staticGroup, bottomBracket, seatCluster, 0.024, frameMat);
  addFrameTube(staticGroup, seatCluster, headTop, 0.022, frameMat);
  addFrameTube(staticGroup, bottomBracket, headBot, 0.028, frameMat);
  addFrameTube(staticGroup, headBot, headTop, 0.026, frameMat);

  // Rear stays (left & right forks to rear axle)
  for (const sx of [-0.045, 0.045]) {
    const axleSide = new THREE.Vector3(sx, rearAxle.y, rearAxle.z);
    addFrameTube(staticGroup, seatCluster, axleSide, 0.015, frameMat);
    addFrameTube(staticGroup, bottomBracket, axleSide, 0.017, frameMat);

    // Front fork blades
    const frontSide = new THREE.Vector3(sx, frontAxle.y, frontAxle.z);
    addFrameTube(staticGroup, headBot, frontSide, 0.018, frameMat);
  }

  // Seatpost & slim racing saddle
  const saddlePos = new THREE.Vector3(0, 0.96, -0.27);
  addFrameTube(staticGroup, seatCluster, saddlePos, 0.016, darkMetalMat);
  const saddle = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.045, 0.28),
    darkMetalMat
  );
  saddle.position.set(0, 0.97, -0.26);
  staticGroup.add(saddle);

  // Stem & Drop Handlebars
  const stemTip = new THREE.Vector3(0, 0.91, 0.51);
  addFrameTube(staticGroup, headTop, stemTip, 0.018, darkMetalMat);

  const barTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.46, 6),
    darkMetalMat
  );
  barTop.rotation.z = Math.PI * 0.5;
  barTop.position.copy(stemTip);
  staticGroup.add(barTop);

  // Curved drop hooks on left & right of handlebars
  for (const sx of [-0.22, 0.22]) {
    const hood = new THREE.Mesh(
      new THREE.BoxGeometry(0.036, 0.06, 0.11),
      accentMat
    );
    hood.position.set(sx, stemTip.y - 0.01, stemTip.z + 0.05);
    const drop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.14, 6),
      accentMat
    );
    drop.position.set(sx, stemTip.y - 0.075, stemTip.z + 0.07);
    drop.rotation.x = 0.28;
    const lowerGrip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.11, 6),
      accentMat
    );
    lowerGrip.rotation.x = Math.PI * 0.5;
    lowerGrip.position.set(sx, stemTip.y - 0.13, stemTip.z + 0.02);
    staticGroup.add(hood, drop, lowerGrip);
  }

  // Tiny bidon water bottle on the down tube
  const bottle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.036, 0.18, 6),
    accentMat
  );
  bottle.position.set(0, 0.52, 0.16);
  bottle.rotation.x = 0.65;
  staticGroup.add(bottle);

  // --- Forward-Leaning Lycra Cyclist (Torso casts shadow; Head, Helmet, Arms & Bike do not) ---
  const hips = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.16, 0.24),
    lycraShortsMat
  );
  hips.position.set(0, 1.03, -0.25);
  torsoGroup.add(hips);

  // Torso pitched forward ~44 degrees into an aggressive aero tuck!
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 1.08, -0.22);
  torsoPivot.rotation.x = 0.78;

  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.48, 0.2),
    jerseyMat
  );
  torso.position.set(0, 0.24, 0);
  torsoPivot.add(torso);

  // Bright racing stripe across jersey back/chest
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.33, 0.11, 0.21),
    accentMat
  );
  stripe.position.set(0, 0.28, 0);
  torsoPivot.add(stripe);
  torsoGroup.add(torsoPivot);

  // Head tilted upward so rider looks straight ahead along +Z (positioned inside matching pitch frame)
  const headPitchRef = new THREE.Group();
  headPitchRef.position.set(0, 1.08, -0.22);
  headPitchRef.rotation.x = 0.78;

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.57, 0.03);
  headGroup.rotation.x = -0.62;

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.145, 1), skinMat);
  headGroup.add(head);

  // Sleek wrap-around cycling sunglasses
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.075, 0.09),
    visorMat
  );
  visor.position.set(0, 0.02, 0.12);
  headGroup.add(visor);

  // Streamlined Aero Helmet (dome + swept rear aero tail!)
  const helmetShell = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.14, 0.34),
    helmetMat
  );
  helmetShell.position.set(0, 0.11, -0.02);
  const aeroTail = new THREE.Mesh(
    new THREE.ConeGeometry(0.11, 0.26, 5),
    helmetMat
  );
  aeroTail.rotation.x = -Math.PI * 0.54;
  aeroTail.position.set(0, 0.11, -0.26);
  const helmetStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.05, 0.35),
    frameMat
  );
  helmetStripe.position.set(0, 0.175, -0.03);
  headGroup.add(helmetShell, aeroTail, helmetStripe);

  headPitchRef.add(headGroup);
  staticGroup.add(headPitchRef);

  // Arms reaching from pitched shoulders down to handlebar hoods
  const leftShoulder = new THREE.Vector3(-0.18, 1.38, 0.09);
  const rightShoulder = new THREE.Vector3(0.18, 1.38, 0.09);
  const leftGrip = new THREE.Vector3(-0.22, stemTip.y + 0.01, stemTip.z + 0.02);
  const rightGrip = new THREE.Vector3(0.22, stemTip.y + 0.01, stemTip.z + 0.02);

  addFrameTube(staticGroup, leftShoulder, leftGrip, 0.044, jerseyMat);
  addFrameTube(staticGroup, rightShoulder, rightGrip, 0.044, jerseyMat);

  // Cycling gloves on the hoods
  for (const grip of [leftGrip, rightGrip]) {
    const glove = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.07, 0.08),
      lycraShortsMat
    );
    glove.position.copy(grip);
    staticGroup.add(glove);
  }

  // Merge torso into 1 shadow-casting mesh, and bike frame + head + arms into 1 non-shadow mesh!
  mergeStaticChildren(torsoGroup, { castShadow: true, receiveShadow: true });
  mergeStaticChildren(staticGroup, { castShadow: false, receiveShadow: true });

  // --- Spinning Thin Racing Wheels (1 merged non-shadow mesh per wheel) ---
  const makeWheel = (pos: THREE.Vector3): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.copy(pos);

    const tire = new THREE.Mesh(
      new THREE.TorusGeometry(WHEEL_RADIUS - 0.025, 0.028, 6, 16),
      tireMat
    );
    tire.rotation.y = Math.PI * 0.5;
    pivot.add(tire);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(WHEEL_RADIUS - 0.052, 0.014, 5, 16),
      rimMat
    );
    rim.rotation.y = Math.PI * 0.5;
    pivot.add(rim);

    // 4 slim spokes so wheel spin is clearly visible!
    for (let s = 0; s < 4; s++) {
      const spoke = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, (WHEEL_RADIUS - 0.05) * 2, 0.014),
        rimMat
      );
      spoke.rotation.x = (s * Math.PI) / 4;
      pivot.add(spoke);
    }

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.08, 6),
      wheelHubMat
    );
    hub.rotation.z = Math.PI * 0.5;
    pivot.add(hub);

    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };

  const frontWheelPivot = makeWheel(frontAxle);
  const rearWheelPivot = makeWheel(rearAxle);
  leanGroup.add(frontWheelPivot, rearWheelPivot);

  // --- Articulated Pumping Legs (1 merged non-shadow mesh per leg pivot) ---
  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.13, 0.96, -0.22);

    // Thigh (Lycra shorts upper + bare knee)
    const thigh = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.34, 0.12),
      lycraShortsMat
    );
    thigh.position.set(0, -0.15, 0.1);
    thigh.rotation.x = -0.58;

    // Lower shin
    const shin = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.34, 0.095),
      skinMat
    );
    shin.position.set(0, -0.42, 0.14);
    shin.rotation.x = 0.25;

    // Bright cycling shoe clipped to pedal
    const shoe = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.075, 0.18),
      frameMat
    );
    shoe.position.set(0, -0.59, 0.15);
    pivot.add(thigh, shin, shoe);

    mergeStaticChildren(pivot, { castShadow: false, receiveShadow: true });
    return pivot;
  };

  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  leanGroup.add(leftLegPivot, rightLegPivot);

  return {
    root,
    leanGroup,
    frontWheelPivot,
    rearWheelPivot,
    leftLegPivot,
    rightLegPivot,
  };
}

/**
 * Spawns and updates 2 peloton packs of 5 Lycra cyclists (10 total) in Bayside Heights.
 * Lightweight no-op when layout.neighborhoodId !== 'bayside'.
 */
export class CyclistsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: CyclistsCallbacks;

  private readonly enabled: boolean;
  private readonly cyclistRideMaterial: CANNON.Material | null = null;
  private readonly nodeMap = new Map<number, RoadNode>();
  private readonly packs: PelotonPack[] = [];
  private readonly agents: CyclistAgent[] = [];
  private readonly grabbables: GrabbableEntity[] = [];

  private bubbleCounter = 0;

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpLeft = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks?: CyclistsCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks ?? {};

    // Lightweight no-op outside Bayside Heights!
    this.enabled =
      layout.neighborhoodId === 'bayside' && layout.roadNodes.length >= 2;
    if (!this.enabled) {
      return;
    }

    for (let i = 0; i < layout.roadNodes.length; i++) {
      const node = layout.roadNodes[i];
      this.nodeMap.set(node.id, node);
    }

    // Zero-friction ground contact material so riding cyclists glide smoothly
    this.cyclistRideMaterial = new CANNON.Material('cyclist_ride');
    const groundBody = this.world.bodies.find(
      (b) => (b.collisionFilterGroup & COLLISION_GROUPS.GROUND) !== 0
    );
    const groundMat = groundBody?.material ?? this.world.defaultMaterial;
    if (groundMat) {
      this.world.addContactMaterial(
        new CANNON.ContactMaterial(groundMat, this.cyclistRideMaterial, {
          friction: 0.0,
          restitution: 0.05,
        })
      );
    }
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.propMaterial, this.cyclistRideMaterial, {
        friction: 0.1,
        restitution: 0.12,
      })
    );

    this.spawnPelotons();
  }

  private pickStartEdge(packIndex: number): { from: RoadNode; to: RoadNode } {
    const nodes = this.layout.roadNodes;
    const startIdx =
      packIndex === 0
        ? 0
        : Math.floor(nodes.length * 0.5) % nodes.length;

    // Find a node with at least 1 neighbor starting near startIdx
    for (let offset = 0; offset < nodes.length; offset++) {
      const from = nodes[(startIdx + offset) % nodes.length];
      if (from.neighbors.length > 0) {
        const neighborId = from.neighbors[packIndex % from.neighbors.length];
        const to = this.nodeMap.get(neighborId);
        if (to) return { from, to };
      }
    }

    // Fallback: first two nodes
    return { from: nodes[0], to: nodes[1] };
  }

  private spawnPelotons(): void {
    const packSpeeds = [7.4, 7.7];

    for (let pIdx = 0; pIdx < 2; pIdx++) {
      const { from, to } = this.pickStartEdge(pIdx);
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      const fwdX = dx / len;
      const fwdZ = dz / len;
      const yaw = Math.atan2(fwdX, fwdZ);

      // Start 35% along the initial road segment
      const startT = 0.35;
      const centerPos = new THREE.Vector3(
        from.x + dx * startT,
        0,
        from.z + dz * startT
      );

      const pack: PelotonPack = {
        id: pIdx,
        prevNodeId: from.id,
        targetNodeId: to.id,
        centerPos,
        forwardDir: new THREE.Vector3(fwdX, 0, fwdZ),
        yaw,
        cruiseSpeed: packSpeeds[pIdx],
        packShoutCooldown: 1.5 + pIdx * 1.2,
      };
      this.packs.push(pack);

      // Left-hand kerb offset: left of (fwdX, fwdZ) in Y-up XZ plane is (fwdZ, -fwdX)
      const leftX = fwdZ;
      const leftZ = -fwdX;

      for (let sIdx = 0; sIdx < PELOTON_SLOTS.length; sIdx++) {
        const slot = PELOTON_SLOTS[sIdx];
        const riderIdx = pIdx * PELOTON_SLOTS.length + sIdx;
        const palette = CYCLIST_PALETTES[riderIdx % CYCLIST_PALETTES.length];

        const sx =
          centerPos.x + leftX * (CYCLIST_LANE_OFFSET + slot.lat) + fwdX * slot.fwd;
        const sz =
          centerPos.z + leftZ * (CYCLIST_LANE_OFFSET + slot.lat) + fwdZ * slot.fwd;

        this.createCyclist(riderIdx, pIdx, sIdx, palette, sx, sz, yaw);
      }
    }
  }

  private createCyclist(
    idx: number,
    packIndex: number,
    slotIndex: number,
    palette: CyclistPalette,
    spawnX: number,
    spawnZ: number,
    initialYaw: number
  ): void {
    const rig = createCyclistMesh(palette);
    rig.root.position.set(spawnX, BODY_HALF_HEIGHT, spawnZ);
    rig.root.rotation.y = initialYaw;
    this.scene.add(rig.root);

    const body = new CANNON.Body({
      mass: CYCLIST_MASS,
      material: this.cyclistRideMaterial ?? this.propMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.3, BODY_HALF_HEIGHT, 0.74)),
      position: new CANNON.Vec3(spawnX, BODY_HALF_HEIGHT, spawnZ),
      linearDamping: 0.08,
      angularDamping: 0.35,
      allowSleep: false,
      collisionFilterGroup: COLLISION_GROUPS.LOCAL,
      collisionFilterMask: CYCLIST_COLLISION_MASK,
    });
    body.angularFactor.set(0, 1, 0);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), initialYaw);
    this.world.addBody(body);

    const id = `cyclist_${idx}`;
    const entity: GrabbableEntity = {
      id,
      kind: 'cyclist',
      label: 'Lycra Cyclist',
      body,
      mesh: rig.root,
      mass: CYCLIST_MASS,
      hopperFillValue: 14,
      cashValue: 0,
      menaceValue: 10,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: -1,
      grabOffsetY: 0.1,
    };

    const agent: CyclistAgent = {
      id,
      packIndex,
      slotIndex,
      entity,
      rig,
      state: 'riding',
      yaw: initialYaw,
      leanAngle: 0,
      wheelSpin: 0,
      pedalPhase: idx * 1.15,
      tumbleTimer: 0,
      hitCooldown: 0,
      speechCooldown: 1.0 + (idx % 5) * 0.5,
      activeBubble: null,
      isDead: false,
      isDistanceCulled: false,
    };

    // Hard bump by truck (or vehicle) triggers tumbled ragdoll scatter!
    body.addEventListener('collide', (ev: CollideEventLike) => {
      if (
        this.isEntityDead(agent) ||
        agent.state === 'dead' ||
        agent.state === 'grabbed' ||
        agent.state === 'hoppered'
      ) {
        return;
      }

      const otherGroup = ev.body.collisionFilterGroup;
      const hitByTruck = (otherGroup & COLLISION_GROUPS.TRUCK) !== 0;
      const hitByVehicle = (otherGroup & COLLISION_GROUPS.VEHICLE) !== 0;
      if (!hitByTruck && !hitByVehicle) return;

      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 3.0) {
        const wasRiding = agent.state === 'riding';
        this.enterRagdollTumble(agent);

        if (wasRiding || agent.hitCooldown <= 0) {
          agent.hitCooldown = 1.5;
          this.speak(agent, pickRandom(PANIC_HIT_QUOTES), 'panic', true, 3.0, true);
          this.callbacks.onCyclistHit?.(entity, hitByTruck);
        }
      }
    });

    entity.onGrabStart = () => {
      entity.isGrabbed = true;
      agent.state = 'grabbed';
      body.material = this.propMaterial;
      body.linearDamping = 0.26;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      if (this.isEntityDead(agent)) {
        this.markCyclistDead(agent);
      } else {
        this.speak(agent, pickRandom(GRAB_PANIC_QUOTES), 'panic', true, 2.8, true);
      }
    };

    entity.onGrabEnd = (wasYeeted: boolean) => {
      entity.isGrabbed = false;
      const ejectedFromHopper = Boolean(entity.mesh.userData.ejectedFromHopper);
      if (agent.state === 'hoppered' && !ejectedFromHopper && entity.isInHopper) return;
      entity.mesh.userData.ejectedFromHopper = false;
      entity.isInHopper = false;

      if (this.isEntityDead(agent)) {
        this.markCyclistDead(agent);
        agent.state = 'dead';
        agent.tumbleTimer = 0;
        body.type = CANNON.Body.DYNAMIC;
        body.material = this.propMaterial;
        body.linearDamping = 0.28;
        body.angularDamping = 0.25;
        body.collisionFilterGroup = COLLISION_GROUPS.LOCAL;
        body.collisionFilterMask = CYCLIST_COLLISION_MASK;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
        return;
      }

      this.enterRagdollTumble(agent);
      if (wasYeeted) {
        this.speak(agent, pickRandom(PANIC_HIT_QUOTES), 'panic', true, 3.0, true);
      }
    };

    entity.onHoppered = () => {
      entity.isInHopper = true;
      entity.isGrabbed = false;
      agent.state = 'hoppered';
      if (this.isEntityDead(agent)) {
        this.markCyclistDead(agent);
      } else {
        this.speak(agent, pickRandom(HOPPERED_QUOTES), 'furious', true, 4.0, true);
      }
      this.callbacks.onCyclistHoppered?.(entity);
    };

    this.agents.push(agent);
    this.grabbables.push(entity);
  }

  private isEntityDead(agent: CyclistAgent): boolean {
    const ud = agent.entity.mesh.userData;
    return Boolean(
      agent.isDead || ud.isDead || ud.ejectedDead || ud.hopperHealth === 'incapacitated'
    );
  }

  private markCyclistDead(agent: CyclistAgent): void {
    agent.isDead = true;
    agent.activeBubble = null;
    agent.entity.isTipped = true;
  }

  private enterRagdollTumble(agent: CyclistAgent): void {
    if (this.isEntityDead(agent)) {
      this.markCyclistDead(agent);
      agent.state = 'dead';
      const body = agent.entity.body;
      body.material = this.propMaterial;
      body.linearDamping = 0.28;
      body.angularDamping = 0.25;
      body.angularFactor.set(1, 1, 1);
      body.wakeUp();
      return;
    }
    const body = agent.entity.body;
    agent.state = 'tumbled';
    agent.tumbleTimer = 0;
    agent.entity.isTipped = true;
    body.material = this.propMaterial;
    body.linearDamping = 0.28;
    body.angularDamping = 0.25;
    body.angularFactor.set(1, 1, 1);
    body.wakeUp();
  }

  private remountBike(agent: CyclistAgent, pack: PelotonPack): void {
    if (this.isEntityDead(agent)) return;
    const body = agent.entity.body;
    agent.state = 'riding';
    agent.tumbleTimer = 0;
    agent.entity.isTipped = false;
    agent.yaw = pack.yaw;
    agent.leanAngle = 0;

    body.material = this.cyclistRideMaterial ?? this.propMaterial;
    body.linearDamping = 0.08;
    body.angularDamping = 0.35;
    body.angularFactor.set(0, 1, 0);
    body.angularVelocity.set(0, 0, 0);
    body.position.y = Math.max(body.position.y, BODY_HALF_HEIGHT + 0.05);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
    body.wakeUp();
  }

  private speak(
    agent: CyclistAgent,
    text: string,
    mood: SpeechBubbleSource['mood'],
    isPanic: boolean,
    duration: number,
    force = false
  ): void {
    if (this.isEntityDead(agent)) return;
    if (!force && agent.speechCooldown > 0) return;

    agent.speechCooldown = isPanic ? 2.4 : 4.5 + Math.random() * 2.5;
    const bubble: SpeechBubbleSource = {
      id: `cyclist_bubble_${this.bubbleCounter++}`,
      text,
      worldPos: new THREE.Vector3(
        agent.entity.body.position.x,
        agent.entity.body.position.y + 1.45,
        agent.entity.body.position.z
      ),
      mood,
      ttl: duration,
      maxTtl: duration,
    };
    agent.activeBubble = bubble;
    this.callbacks.onCyclistSpeak?.(bubble, isPanic);
  }

  private pickNextRoadNode(pack: PelotonPack, currentNode: RoadNode): number {
    const neighbors = currentNode.neighbors;
    if (neighbors.length === 0) return currentNode.id;
    if (neighbors.length === 1) return neighbors[0];

    // Prefer continuing straight or making a smooth right/left turn instead of U-turning
    const candidates: Array<{ id: number; score: number }> = [];
    for (let i = 0; i < neighbors.length; i++) {
      const nid = neighbors[i];
      if (nid === pack.prevNodeId) continue;
      const nextNode = this.nodeMap.get(nid);
      if (!nextNode) continue;

      const dx = nextNode.x - currentNode.x;
      const dz = nextNode.z - currentNode.z;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      const dot = (dx / len) * pack.forwardDir.x + (dz / len) * pack.forwardDir.z;
      // Straight gets slightly higher weight, turns keep packs circulating around the neighborhood
      candidates.push({
        id: nid,
        score: dot * 0.45 + Math.random() * 0.85,
      });
    }

    if (candidates.length === 0) {
      return pack.prevNodeId;
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].id;
  }

  private updatePelotonPack(pack: PelotonPack, dt: number): void {
    if (pack.packShoutCooldown > 0) {
      pack.packShoutCooldown = Math.max(0, pack.packShoutCooldown - dt);
    }

    const targetNode = this.nodeMap.get(pack.targetNodeId);
    if (!targetNode) return;

    const toX = targetNode.x - pack.centerPos.x;
    const toZ = targetNode.z - pack.centerPos.z;
    const dist = Math.hypot(toX, toZ);

    if (dist < 4.5) {
      const nextId = this.pickNextRoadNode(pack, targetNode);
      pack.prevNodeId = targetNode.id;
      pack.targetNodeId = nextId;
    }

    const activeTarget = this.nodeMap.get(pack.targetNodeId);
    if (!activeTarget) return;

    const segX = activeTarget.x - pack.centerPos.x;
    const segZ = activeTarget.z - pack.centerPos.z;
    const segDist = Math.max(0.001, Math.hypot(segX, segZ));
    const desiredYaw = Math.atan2(segX / segDist, segZ / segDist);

    const yawDiff = shortestAngleDiff(pack.yaw, desiredYaw);
    const turnRate = 3.2;
    pack.yaw = wrapAngleRad(
      pack.yaw + THREE.MathUtils.clamp(yawDiff, -turnRate * dt, turnRate * dt)
    );
    pack.forwardDir.set(Math.sin(pack.yaw), 0, Math.cos(pack.yaw));

    pack.centerPos.x += pack.forwardDir.x * pack.cruiseSpeed * dt;
    pack.centerPos.z += pack.forwardDir.z * pack.cruiseSpeed * dt;
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    if (!this.enabled) return [];
    const active: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.agents.length; i++) {
      const bubble = this.agents[i].activeBubble;
      if (bubble && bubble.ttl > 0) {
        active.push(bubble);
      }
    }
    return active;
  }

  public update(dt: number, focusPos: THREE.Vector3, cullDist = 130): void {
    if (!this.enabled) return;
    const safeDt = Math.min(dt, 0.05);
    const cullDistSq = cullDist > 0 ? cullDist * cullDist : Infinity;

    // 1. Advance both peloton leaders along Bayside roadNodes
    for (let i = 0; i < this.packs.length; i++) {
      this.updatePelotonPack(this.packs[i], safeDt);
    }

    // 2. Update each cyclist's physics, formation steering, animations & speech bubbles
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      const body = agent.entity.body;
      const pack = this.packs[agent.packIndex];

      if (agent.rig.root.userData.blackHoleAbsorbed) {
        agent.activeBubble = null;
        continue;
      }

      if (agent.rig.root.userData.blackHolePulled) {
        if (agent.isDistanceCulled) {
          agent.rig.root.visible = true;
          agent.isDistanceCulled = false;
        }
        agent.rig.root.userData.blackHolePulled = false;
        agent.rig.root.position.set(body.position.x, body.position.y, body.position.z);
        agent.rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      if (agent.hitCooldown > 0) {
        agent.hitCooldown = Math.max(0, agent.hitCooldown - safeDt);
      }
      if (agent.speechCooldown > 0) {
        agent.speechCooldown = Math.max(0, agent.speechCooldown - safeDt);
      }

      // Tick speech bubble
      if (agent.activeBubble) {
        agent.activeBubble.ttl -= safeDt;
        agent.activeBubble.worldPos.set(
          body.position.x,
          body.position.y + 1.45,
          body.position.z
        );
        if (agent.activeBubble.ttl <= 0) {
          agent.activeBubble = null;
        }
      }

      // If ejected from hopper (e.g. Mech transform or illegal dump), transition out of hoppered!
      if (
        agent.state === 'hoppered' &&
        (!agent.entity.isInHopper || Boolean(agent.rig.root.userData.ejectedFromHopper))
      ) {
        agent.rig.root.userData.ejectedFromHopper = false;
        agent.entity.isInHopper = false;
        if (this.isEntityDead(agent)) {
          this.markCyclistDead(agent);
          agent.state = 'dead';
        } else {
          agent.state = 'tumbled';
          agent.tumbleTimer = 0;
        }
        body.material = this.propMaterial;
        body.linearDamping = 0.28;
        body.angularDamping = 0.25;
        body.angularFactor.set(1, 1, 1);
        body.wakeUp();
      }

      // Permanent death guard: never allow dead cyclists to remount or rejoin the peloton
      if (this.isEntityDead(agent) && agent.state !== 'hoppered' && agent.state !== 'grabbed') {
        if (!agent.isDead || agent.state !== 'dead') {
          this.markCyclistDead(agent);
          agent.state = 'dead';
          body.material = this.propMaterial;
          body.linearDamping = 0.28;
          body.angularDamping = 0.25;
          body.angularFactor.set(1, 1, 1);
        }
      }

      if (agent.state === 'hoppered') {
        if (agent.isDistanceCulled) {
          agent.rig.root.visible = true;
          agent.isDistanceCulled = false;
        }
        if (this.isEntityDead(agent)) {
          agent.activeBubble = null;
        }
        agent.rig.root.position.set(body.position.x, body.position.y, body.position.z);
        agent.rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      if (agent.state === 'grabbed') {
        if (agent.isDistanceCulled) {
          agent.rig.root.visible = true;
          agent.isDistanceCulled = false;
        }
        if (this.isEntityDead(agent)) {
          agent.activeBubble = null;
          agent.rig.leanGroup.rotation.z *= 0.9;
        } else {
          // Frantic airborne leg pedaling while held by the hydraulic claw!
          agent.pedalPhase += safeDt * 18.0;
          agent.rig.leftLegPivot.rotation.x = Math.sin(agent.pedalPhase) * 0.52;
          agent.rig.rightLegPivot.rotation.x = Math.sin(agent.pedalPhase + Math.PI) * 0.52;
          agent.rig.frontWheelPivot.rotation.x += safeDt * 10.0;
          agent.rig.rearWheelPivot.rotation.x += safeDt * 14.0;
          agent.rig.leanGroup.rotation.z *= 0.9;
        }

        agent.rig.root.position.set(body.position.x, body.position.y, body.position.z);
        agent.rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      // Distance culling for far-away non-grabbed / non-hoppered cyclists
      const cdx = body.position.x - focusPos.x;
      const cdz = body.position.z - focusPos.z;
      if (cdx * cdx + cdz * cdz > cullDistSq) {
        if (!agent.isDistanceCulled) {
          agent.rig.root.visible = false;
          agent.isDistanceCulled = true;
        }
        if (agent.state === 'dead') {
          agent.activeBubble = null;
        } else if (agent.state === 'tumbled') {
          agent.tumbleTimer += safeDt;
          if (agent.tumbleTimer >= TUMBLE_DURATION) {
            this.remountBike(agent, pack);
          }
        } else {
          // Keep riding cyclist synced with their peloton slot without animation or peer math
          const slot = PELOTON_SLOTS[agent.slotIndex];
          this.tmpLeft.set(pack.forwardDir.z, 0, -pack.forwardDir.x);
          const sx =
            pack.centerPos.x +
            this.tmpLeft.x * (CYCLIST_LANE_OFFSET + slot.lat) +
            pack.forwardDir.x * slot.fwd;
          const sz =
            pack.centerPos.z +
            this.tmpLeft.z * (CYCLIST_LANE_OFFSET + slot.lat) +
            pack.forwardDir.z * slot.fwd;
          body.position.set(sx, BODY_HALF_HEIGHT, sz);
          body.velocity.set(
            pack.forwardDir.x * pack.cruiseSpeed,
            0,
            pack.forwardDir.z * pack.cruiseSpeed
          );
          body.angularVelocity.set(0, 0, 0);
          agent.yaw = pack.yaw;
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);
        }
        continue;
      }

      if (agent.isDistanceCulled) {
        agent.rig.root.visible = true;
        agent.isDistanceCulled = false;
      }

      if (agent.state === 'dead') {
        agent.activeBubble = null;
        agent.rig.leanGroup.rotation.z *= 0.92;
        agent.rig.root.position.set(body.position.x, body.position.y, body.position.z);
        agent.rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );
        continue;
      }

      if (agent.state === 'tumbled') {
        if (this.isEntityDead(agent)) {
          this.markCyclistDead(agent);
          agent.state = 'dead';
          continue;
        }
        agent.tumbleTimer += safeDt;
        agent.rig.leanGroup.rotation.z *= 0.92;

        // Free spinning rear wheel after crash
        agent.rig.rearWheelPivot.rotation.x += safeDt * Math.max(0, 6.0 - agent.tumbleTimer * 1.2);

        agent.rig.root.position.set(body.position.x, body.position.y, body.position.z);
        agent.rig.root.quaternion.set(
          body.quaternion.x,
          body.quaternion.y,
          body.quaternion.z,
          body.quaternion.w
        );

        // Hop back onto the bike after 5 seconds!
        if (agent.tumbleTimer >= TUMBLE_DURATION) {
          this.remountBike(agent, pack);
        }
        continue;
      }

      // If launched airborne by an explosion / sky-drop blast, transition into ragdoll scatter!
      if (body.velocity.y > 5.5 || body.position.y > 2.4) {
        this.enterRagdollTumble(agent);
        if (agent.hitCooldown <= 0) {
          agent.hitCooldown = 1.5;
          this.speak(agent, pickRandom(PANIC_HIT_QUOTES), 'panic', true, 3.0, true);
          this.callbacks.onCyclistHit?.(agent.entity, true);
        }
        continue;
      }

      // --- 'riding' state: Track assigned staggered 2x2+1 formation slot (left-hand kerb) ---
      const slot = PELOTON_SLOTS[agent.slotIndex];
      this.tmpLeft.set(pack.forwardDir.z, 0, -pack.forwardDir.x);

      this.tmpTargetPos.set(
        pack.centerPos.x +
          this.tmpLeft.x * (CYCLIST_LANE_OFFSET + slot.lat) +
          pack.forwardDir.x * slot.fwd,
        BODY_HALF_HEIGHT,
        pack.centerPos.z +
          this.tmpLeft.z * (CYCLIST_LANE_OFFSET + slot.lat) +
          pack.forwardDir.z * slot.fwd
      );

      const dx = this.tmpTargetPos.x - body.position.x;
      const dz = this.tmpTargetPos.z - body.position.z;
      const distToSlot = Math.hypot(dx, dz);

      let desiredVelX: number;
      let desiredVelZ: number;

      if (distToSlot < 22.0) {
        // Blend peloton cruise velocity with formation-keeping spring
        const catchupGain = 2.1;
        desiredVelX = pack.forwardDir.x * pack.cruiseSpeed + dx * catchupGain;
        desiredVelZ = pack.forwardDir.z * pack.cruiseSpeed + dz * catchupGain;
        const speed = Math.hypot(desiredVelX, desiredVelZ);
        const maxSpeed = 12.2;
        if (speed > maxSpeed) {
          desiredVelX = (desiredVelX / speed) * maxSpeed;
          desiredVelZ = (desiredVelZ / speed) * maxSpeed;
        }
      } else {
        // Sprint back to rejoin the peloton after a ragdoll tumble
        const sprintSpeed = 11.5;
        desiredVelX = (dx / distToSlot) * sprintSpeed;
        desiredVelZ = (dz / distToSlot) * sprintSpeed;
      }

      // Gentle peer separation within the same pack so riders never tangle on corners
      for (let j = 0; j < this.agents.length; j++) {
        if (j === i) continue;
        const other = this.agents[j];
        if (other.state !== 'riding') continue;
        const ox = body.position.x - other.entity.body.position.x;
        const oz = body.position.z - other.entity.body.position.z;
        const od = Math.hypot(ox, oz);
        if (od > 0.01 && od < 1.15) {
          const push = (1.15 - od) * 3.8;
          desiredVelX += (ox / od) * push;
          desiredVelZ += (oz / od) * push;
        }
      }

      // Apply smooth arcade riding velocity while preserving vertical gravity
      const velBlend = 1 - Math.exp(-7.5 * safeDt);
      body.velocity.x += (desiredVelX - body.velocity.x) * velBlend;
      body.velocity.z += (desiredVelZ - body.velocity.z) * velBlend;

      // Keep cyclist grounded if bumped slightly off flat road
      const horizSpeed = Math.hypot(body.velocity.x, body.velocity.z);
      let targetYaw = pack.yaw;
      if (horizSpeed > 0.8) {
        targetYaw = Math.atan2(body.velocity.x, body.velocity.z);
      }

      const yawDelta = shortestAngleDiff(agent.yaw, targetYaw);
      const yawStep = THREE.MathUtils.clamp(yawDelta, -6.0 * safeDt, 6.0 * safeDt);
      agent.yaw = wrapAngleRad(agent.yaw + yawStep);

      body.angularVelocity.set(0, 0, 0);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), agent.yaw);

      // Visual cornering lean angle into turns
      const targetLean = THREE.MathUtils.clamp(-yawDelta * 0.45, -0.26, 0.26);
      agent.leanAngle += (targetLean - agent.leanAngle) * (1 - Math.exp(-9.0 * safeDt));
      agent.rig.leanGroup.rotation.z = agent.leanAngle;

      // Spin wheels & pump articulated legs proportionally to riding speed
      const wheelAngularVel = horizSpeed / WHEEL_RADIUS;
      agent.wheelSpin += wheelAngularVel * safeDt;
      agent.rig.frontWheelPivot.rotation.x = agent.wheelSpin;
      agent.rig.rearWheelPivot.rotation.x = agent.wheelSpin;

      agent.pedalPhase += Math.max(2.0, horizSpeed * 1.45) * safeDt;
      agent.rig.leftLegPivot.rotation.x = Math.sin(agent.pedalPhase) * 0.48;
      agent.rig.rightLegPivot.rotation.x = Math.sin(agent.pedalPhase + Math.PI) * 0.48;

      // Sync mesh transform from physics body
      agent.rig.root.position.set(body.position.x, body.position.y, body.position.z);
      agent.rig.root.quaternion.set(
        body.quaternion.x,
        body.quaternion.y,
        body.quaternion.z,
        body.quaternion.w
      );

      // Shout indignant cyclist lines when the bin truck gets within 14m!
      const distToTruck = Math.hypot(
        body.position.x - focusPos.x,
        body.position.z - focusPos.z
      );
      if (
        distToTruck < TRUCK_SHOUT_RADIUS &&
        agent.speechCooldown <= 0 &&
        pack.packShoutCooldown <= 0
      ) {
        pack.packShoutCooldown = 2.6 + Math.random() * 1.6;
        this.speak(agent, pickRandom(INDIGNANT_QUOTES), 'annoyed', false, 2.8, false);
      }
    }
  }
}
