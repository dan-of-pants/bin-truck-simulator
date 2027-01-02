import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  GrabbableEntity,
  GrabbableKind,
  SuburbLayout,
} from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export interface PropsCallbacks {
  onBinTipped?: (entity: GrabbableEntity, causedByPlayer: boolean) => void;
  onPropStolen?: (entity: GrabbableEntity) => void;
  onRubbishSpilled?: (pos: THREE.Vector3, count: number) => void;
  onClatter?: (intensity: number) => void;
}

const PROP_COLLISION_MASK =
  COLLISION_GROUPS.GROUND |
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.STATIC |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

const TIP_ANGLE_RAD = (64 * Math.PI) / 180;
const RUBBISH_POOL_SIZE = 200;
const SLUDGE_POOL_SIZE = 72;
const MAX_ILLEGAL_DUMP_PIECES = 48;

interface IllegalDumpPiece {
  mesh: THREE.Group;
  body: CANNON.Body;
}

interface BinRecord {
  entity: GrabbableEntity;
  lidPivot: THREE.Group;
  lidAngle: number;
  shakeOpenTimer: number;
  lastTouchedByPlayerTime: number;
  isRadioactive: boolean;
  isParkedHidden?: boolean;
}

interface RubbishParticle {
  templateIdx: number;
  instanceIdx: number;
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: number;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  resting: boolean;
}

interface CollideEventLike {
  body?: CANNON.Body;
  contact: CANNON.ContactEquation;
}

function flatMat(
  color: number,
  roughness = 0.8,
  metalness = 0.08
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

const SHARED_TROLLEY_BASKET_MAT = new THREE.MeshStandardMaterial({
  color: 0xcfd8e3,
  roughness: 0.35,
  metalness: 0.6,
  wireframe: true,
});
const SHARED_TROLLEY_BASKET_GEO = new THREE.BoxGeometry(0.58, 0.44, 0.82, 4, 3, 5);
const SHARED_RADIOACTIVE_OOZE_MAT = new THREE.MeshStandardMaterial({
  color: 0x39ff14,
  emissive: 0x39ff14,
  emissiveIntensity: 0.85,
  roughness: 0.32,
  metalness: 0.08,
  flatShading: true,
});

function createWheelieBinMesh(
  kind: 'bin_red' | 'bin_yellow' | 'bin_green',
  isRadioactive = false
): {
  root: THREE.Group;
  lidPivot: THREE.Group;
} {
  const palette: Record<
    'bin_red' | 'bin_yellow' | 'bin_green',
    { lid: number; body: number; stripe: number }
  > = {
    bin_red: { lid: 0xe63946, body: 0x3b424c, stripe: 0xe63946 },
    bin_yellow: { lid: 0xf9c74f, body: 0x3b424c, stripe: 0xf9c74f },
    bin_green: { lid: 0x43aa8b, body: 0x2f523a, stripe: 0x52b788 },
  };
  const colors = palette[kind];
  const root = new THREE.Group();

  const bodyMat = flatMat(colors.body, 0.72, 0.08);
  const lidMat = flatMat(colors.lid, 0.58, 0.08);
  const darkMat = flatMat(0x1f2328, 0.85, 0.08);
  const stripeMat = flatMat(colors.stripe, 0.68, 0.08);

  // Tapered boxy wheelie bin body (centered vertically around y = 0 for physics body halfH = 0.52)
  const bodyGeo = new THREE.CylinderGeometry(0.36, 0.27, 0.96, 4);
  bodyGeo.rotateY(Math.PI / 4);
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.position.y = -0.02;
  bodyMesh.scale.set(1.12, 1.0, 1.18);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // Colored rim collar & front stripe so bin type reads clearly from afar
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, 0.64), stripeMat);
  collar.position.y = 0.43;
  collar.castShadow = true;
  root.add(collar);

  const frontBadge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.04), stripeMat);
  frontBadge.position.set(0, 0.08, -0.31);
  root.add(frontBadge);

  // Rear handle bar (at +Z side)
  const handleBar = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.06, 0.08), darkMat);
  handleBar.position.set(0, 0.44, 0.35);
  root.add(handleBar);

  // Two tiny wheels at bottom rear (+Z)
  for (const wx of [-0.26, 0.26]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 8), darkMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, -0.42, 0.24);
    wheel.castShadow = true;
    root.add(wheel);
  }

  // Hinged lid pivot at top-rear edge (+Z, +Y)
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, 0.48, 0.3);

  const lidSlab = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.11, 0.66), lidMat);
  lidSlab.position.set(0, 0.055, -0.3);
  lidSlab.castShadow = false;
  lidPivot.add(lidSlab);

  const lidCrown = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), lidMat);
  lidCrown.position.set(0, 0.125, -0.3);
  lidPivot.add(lidCrown);

  root.add(lidPivot);

  // Subtle glowing neon-green radioactive ooze lip & bubbling drips peeking from under the lid rim!
  if (isRadioactive) {
    const oozeLip = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.048, 0.67),
      SHARED_RADIOACTIVE_OOZE_MAT
    );
    oozeLip.position.set(0, 0.476, 0);
    oozeLip.castShadow = false;
    oozeLip.receiveShadow = false;
    root.add(oozeLip);

    const bubbleSpecs: Array<[number, number, number, number]> = [
      [-0.22, 0.495, -0.33, 0.058],
      [0.14, 0.49, -0.335, 0.068],
      [0.32, 0.49, -0.1, 0.052],
      [-0.32, 0.49, 0.08, 0.055],
    ];
    for (const [bx, by, bz, br] of bubbleSpecs) {
      const bubble = new THREE.Mesh(
        new THREE.IcosahedronGeometry(br, 0),
        SHARED_RADIOACTIVE_OOZE_MAT
      );
      bubble.position.set(bx, by, bz);
      bubble.castShadow = false;
      root.add(bubble);
    }

    const drip1 = new THREE.Mesh(
      new THREE.BoxGeometry(0.065, 0.16, 0.032),
      SHARED_RADIOACTIVE_OOZE_MAT
    );
    drip1.position.set(-0.16, 0.39, -0.326);
    const drip2 = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.11, 0.032),
      SHARED_RADIOACTIVE_OOZE_MAT
    );
    drip2.position.set(0.2, 0.415, -0.326);
    root.add(drip1, drip2);
  }

  // Merge static body parts & lid parts separately so each bin is just 2 draw calls
  mergeStaticChildren(root, {
    castShadow: true,
    receiveShadow: true,
    freezeMatrix: true,
    skip: (o) => o === lidPivot,
  });
  mergeStaticChildren(lidPivot, {
    castShadow: false,
    receiveShadow: true,
    freezeMatrix: true,
  });

  return { root, lidPivot };
}

function createGnomeMesh(): THREE.Group {
  const g = new THREE.Group();
  const hatMat = flatMat(0xd62828, 0.7);
  const skinMat = flatMat(0xffcdb2, 0.75);
  const beardMat = flatMat(0xf8f9fa, 0.85);
  const tunicMat = flatMat(0x277da1, 0.8);
  const bootMat = flatMat(0x2b2d42, 0.85);

  // Boots & base (body center y=0, total height ~0.86 => bottom at -0.43)
  const boots = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.24), bootMat);
  boots.position.y = -0.36;
  g.add(boots);

  // Chunky blue tunic
  const tunic = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.34, 7), tunicMat);
  tunic.position.y = -0.14;
  g.add(tunic);

  // Belt
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.2, 0.06, 7), bootMat);
  belt.position.y = -0.18;
  g.add(belt);

  // Head
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 0), skinMat);
  head.position.y = 0.1;
  g.add(head);

  // Rosy nose
  const nose = new THREE.Mesh(new THREE.IcosahedronGeometry(0.055, 0), flatMat(0xf28482, 0.68));
  nose.position.set(0, 0.09, -0.15);
  g.add(nose);

  // Fluffy white beard
  const beard = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.26, 6), beardMat);
  beard.rotation.x = Math.PI;
  beard.position.set(0, -0.05, -0.1);
  g.add(beard);

  // Tall pointy red hat
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.42, 7), hatMat);
  hat.position.y = 0.36;
  hat.rotation.x = 0.1;
  g.add(hat);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createLetterboxMesh(boxColor: number): THREE.Group {
  const g = new THREE.Group();
  const postMat = flatMat(0x8d6346, 0.78, 0.08);
  const boxMat = flatMat(boxColor, 0.68, 0.1);
  const flagMat = flatMat(0xe63946, 0.68, 0.08);
  const darkMat = flatMat(0x22252a, 0.78, 0.08);

  // Wooden post (center y=0, total height ~1.24 -> bottom at -0.62)
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.96, 0.14), postMat);
  post.position.y = -0.14;
  g.add(post);

  // Base collar
  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.26), postMat);
  foot.position.y = -0.58;
  g.add(foot);

  // Mailbox rectangular lower + arched top
  const lower = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.52), boxMat);
  lower.position.set(0, 0.42, 0);
  g.add(lower);

  const arch = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.52, 8), boxMat);
  arch.rotation.x = Math.PI / 2;
  arch.position.set(0, 0.54, 0);
  g.add(arch);

  // Mail slot
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.04), darkMat);
  slot.position.set(0, 0.48, -0.26);
  g.add(slot);

  // Red side flag
  const flagArm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.04), flagMat);
  flagArm.position.set(0.19, 0.52, -0.06);
  g.add(flagArm);
  const flagTip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.09, 0.12), flagMat);
  flagTip.position.set(0.19, 0.61, -0.1);
  g.add(flagTip);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createFlamingoMesh(): THREE.Group {
  const g = new THREE.Group();
  const pinkMat = flatMat(0xff5ca8, 0.52, 0.06);
  const wireMat = flatMat(0xcfd8dc, 0.5, 0.1);
  const beakMat = flatMat(0x222222, 0.58, 0.08);

  // Thin wire legs (bottom at -0.52)
  const leg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.58, 5), wireMat);
  leg1.position.set(-0.06, -0.23, 0);
  g.add(leg1);
  const leg2 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.58, 5), wireMat);
  leg2.position.set(0.06, -0.23, 0.04);
  g.add(leg2);

  // Small lawn stake foot
  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.2), wireMat);
  foot.position.y = -0.5;
  g.add(foot);

  // Bright pink oval body
  const body = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), pinkMat);
  body.scale.set(0.85, 0.9, 1.5);
  body.position.set(0, 0.08, 0);
  g.add(body);

  // S-curved neck (2 angled segments)
  const neck1 = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.05, 0.26, 6), pinkMat);
  neck1.position.set(0, 0.26, -0.18);
  neck1.rotation.x = 0.35;
  g.add(neck1);

  const neck2 = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.24, 6), pinkMat);
  neck2.position.set(0, 0.44, -0.14);
  neck2.rotation.x = -0.28;
  g.add(neck2);

  // Head & curved black beak
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 0), pinkMat);
  head.position.set(0, 0.54, -0.2);
  g.add(head);

  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.14, 5), beakMat);
  beak.position.set(0, 0.49, -0.28);
  beak.rotation.x = -2.1;
  g.add(beak);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createLawnmowerMesh(): THREE.Group {
  const g = new THREE.Group();
  const deckMat = flatMat(0xd62828, 0.52, 0.22);
  const engineMat = flatMat(0x2b2d42, 0.58, 0.24);
  const metalMat = flatMat(0xb8c2cc, 0.48, 0.28);
  const bagMat = flatMat(0x3a3f47, 0.6, 0.18);

  // Chunky red deck (bottom at -0.35)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.78), deckMat);
  deck.position.set(0, -0.18, -0.05);
  g.add(deck);

  // Engine block on top
  const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.22, 7), engineMat);
  engine.position.set(0, -0.01, -0.08);
  g.add(engine);

  // Grass catcher bag on rear
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.26, 0.36), bagMat);
  bag.position.set(0, -0.08, 0.42);
  g.add(bag);

  // 4 mini wheels
  for (const [wx, wz] of [
    [-0.34, -0.3],
    [0.34, -0.3],
    [-0.34, 0.22],
    [0.34, 0.22],
  ]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 8), engineMat);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, -0.24, wz);
    g.add(w);
  }

  // Push handle rails + grip
  for (const hx of [-0.24, 0.24]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.92, 6), metalMat);
    bar.position.set(hx, 0.24, 0.46);
    bar.rotation.x = 0.55;
    g.add(bar);
  }
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.54, 6), engineMat);
  grip.rotation.z = Math.PI / 2;
  grip.position.set(0, 0.62, 0.7);
  g.add(grip);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createTrolleyMesh(): THREE.Group {
  const g = new THREE.Group();
  const metalMat = flatMat(0xd1d8e0, 0.48, 0.26);
  const redMat = flatMat(0xe63946, 0.52, 0.18);
  const wheelMat = flatMat(0x26292e, 0.6, 0.16);

  // Lower frame
  const baseFrame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.05, 0.86), metalMat);
  baseFrame.position.y = -0.34;
  g.add(baseFrame);

  // 4 caster wheels (bottom at -0.48)
  for (const [wx, wz] of [
    [-0.24, -0.35],
    [0.24, -0.35],
    [-0.24, 0.35],
    [0.24, 0.35],
  ]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 8), wheelMat);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, -0.41, wz);
    g.add(w);
  }

  // Rear upright struts
  for (const sx of [-0.26, 0.26]) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.82, 6), metalMat);
    strut.position.set(sx, 0.05, 0.38);
    strut.rotation.x = 0.14;
    g.add(strut);
  }

  // Slatted wireframe-style basket (keep separate so wireframe material is preserved!)
  const basketWire = new THREE.Mesh(SHARED_TROLLEY_BASKET_GEO, SHARED_TROLLEY_BASKET_MAT);
  basketWire.position.set(0, 0.16, -0.02);
  basketWire.castShadow = false;
  basketWire.receiveShadow = false;
  g.add(basketWire);

  // Solid rim bars so the silhouette pops cleanly
  const topRimF = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.04), metalMat);
  topRimF.position.set(0, 0.38, -0.43);
  const topRimL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.84), metalMat);
  topRimL.position.set(-0.29, 0.38, -0.02);
  const topRimR = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.84), metalMat);
  topRimR.position.set(0.29, 0.38, -0.02);
  g.add(topRimF, topRimL, topRimR);

  // Bright red push handle & front corner bumpers
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.62, 7), redMat);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(0, 0.46, 0.46);
  g.add(handle);

  for (const bx of [-0.28, 0.28]) {
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), redMat);
    bumper.position.set(bx, 0.38, -0.43);
    g.add(bumper);
  }

  mergeStaticChildren(g, {
    castShadow: false,
    receiveShadow: true,
    freezeMatrix: true,
    skip: (o) => o === basketWire,
  });
  return g;
}

function createTrafficConeMesh(): THREE.Group {
  const g = new THREE.Group();
  const orangeMat = flatMat(0xff6b00, 0.55);
  const whiteMat = flatMat(0xf8f9fa, 0.45);

  // Square base (total height ~0.72, bottom at -0.36)
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.07, 0.46), orangeMat);
  base.position.y = -0.325;
  g.add(base);

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.66, 8), orangeMat);
  cone.position.y = 0.03;
  g.add(cone);

  // Two crisp reflective white bands
  const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.125, 0.11, 8), whiteMat);
  band1.position.y = 0.08;
  const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.08, 8), whiteMat);
  band2.position.y = 0.22;
  g.add(band1, band2);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createIllegalDumpBagMesh(): THREE.Group {
  const g = new THREE.Group();
  const bagMat = flatMat(0x212529, 0.72, 0.12);
  const highlightMat = flatMat(0x2f353b, 0.72, 0.12);
  const tieMat = flatMat(0xe63946, 0.65, 0.08);

  const sack = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), bagMat);
  sack.scale.set(1.08, 0.82, 1.02);
  sack.position.y = -0.04;
  g.add(sack);

  const lump = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), highlightMat);
  lump.position.set(0.18, -0.08, 0.12);
  g.add(lump);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.08, 6), tieMat);
  collar.position.y = 0.28;
  g.add(collar);

  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.2, 5), bagMat);
  earL.position.set(-0.08, 0.36, 0);
  earL.rotation.z = 0.48;
  g.add(earL);

  const earR = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.2, 5), bagMat);
  earR.position.set(0.08, 0.36, 0.02);
  earR.rotation.z = -0.52;
  g.add(earR);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createIllegalDumpBoxMesh(): THREE.Group {
  const g = new THREE.Group();
  const cardboardMat = flatMat(0xc99762, 0.85, 0.04);
  const innerMat = flatMat(0x8c6239, 0.85, 0.04);
  const tapeMat = flatMat(0xded2b8, 0.78, 0.05);
  const trashRedMat = flatMat(0xe63946, 0.75, 0.06);
  const trashYellowMat = flatMat(0xffd166, 0.75, 0.06);

  const box = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.62), cardboardMat);
  box.position.y = -0.02;
  g.add(box);

  // Crushed top flaps splayed out
  const flapL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.6), cardboardMat);
  flapL.position.set(-0.32, 0.24, 0);
  flapL.rotation.z = 0.42;
  g.add(flapL);

  const flapR = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.6), innerMat);
  flapR.position.set(0.28, 0.23, 0.02);
  flapR.rotation.z = -0.35;
  g.add(flapR);

  const tape = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.08, 0.12), tapeMat);
  tape.position.set(0, 0.04, 0.26);
  g.add(tape);

  // Junk peeking out of the crushed box
  const junkA = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.18), trashRedMat);
  junkA.position.set(-0.1, 0.22, -0.06);
  junkA.rotation.set(0.3, 0.5, 0.2);
  g.add(junkA);

  const junkB = new THREE.Mesh(new THREE.DodecahedronGeometry(0.12, 0), trashYellowMat);
  junkB.position.set(0.12, 0.23, 0.08);
  g.add(junkB);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

function createIllegalDumpMoundMesh(): THREE.Group {
  const g = new THREE.Group();
  const grimeMat = flatMat(0x5c5848, 0.85, 0.05);
  const darkBagMat = flatMat(0x282c30, 0.78, 0.08);
  const cardMat = flatMat(0xb88b58, 0.85, 0.04);
  const greenMat = flatMat(0x52b788, 0.82, 0.05);
  const canMat = flatMat(0x00b4d8, 0.7, 0.12);

  const base = new THREE.Mesh(new THREE.DodecahedronGeometry(0.52, 0), grimeMat);
  base.scale.set(1.22, 0.62, 1.12);
  base.position.y = -0.06;
  g.add(base);

  const subBag = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), darkBagMat);
  subBag.scale.set(1.1, 0.8, 1.0);
  subBag.position.set(-0.26, 0.04, 0.14);
  g.add(subBag);

  const slab = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.09, 0.34), cardMat);
  slab.position.set(0.22, 0.14, -0.1);
  slab.rotation.set(0.22, 0.6, -0.25);
  g.add(slab);

  const foliage = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 0), greenMat);
  foliage.position.set(0.04, 0.2, 0.18);
  g.add(foliage);

  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.2, 6), canMat);
  can.position.set(-0.1, 0.22, -0.16);
  can.rotation.set(0.7, 0.3, 0.4);
  g.add(can);

  mergeStaticChildren(g, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  return g;
}

export class PropsManager {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly propMaterial: CANNON.Material;
  private readonly callbacks: PropsCallbacks;

  private readonly grabbables: GrabbableEntity[] = [];
  private readonly bins: BinRecord[] = [];
  private readonly illegalDumpPieces: IllegalDumpPiece[] = [];
  private nextIllegalDumpRecycleIdx = 0;
  private readonly propPlayerTouchTime = new Map<string, number>();
  private readonly stolenPropIds = new Set<string>();
  private readonly rubbishPool: RubbishParticle[] = [];
  private readonly rubbishInstancedMeshes: THREE.InstancedMesh[] = [];
  private readonly rubbishActiveCounts: number[] = [];
  private readonly rubbishDirty: boolean[] = [];
  private nextRubbishIndex = 0;

  private readonly sludgePool: RubbishParticle[] = [];
  private readonly sludgeInstancedMeshes: THREE.InstancedMesh[] = [];
  private readonly sludgeActiveCounts: number[] = [];
  private readonly sludgeDirty: boolean[] = [];
  private nextSludgeIndex = 0;

  // High-visibility uncollected bin indicators (2 InstancedMesh draw calls total!)
  private binRingInstancedMesh!: THREE.InstancedMesh;
  private binBeaconInstancedMesh!: THREE.InstancedMesh;

  private lastGlobalClatterTime = 0;
  private elapsedTime = 0;
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMouthPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly tmpIndicatorPos = new THREE.Vector3();
  private readonly tmpIndicatorQuat = new THREE.Quaternion();
  private readonly tmpIndicatorScale = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly identityQuat = new THREE.Quaternion();

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    propMaterial: CANNON.Material,
    callbacks?: PropsCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.propMaterial = propMaterial;
    this.callbacks = callbacks ?? {};

    this.initRubbishPool();
    this.initSludgePool();
    this.spawnWheelieBins(layout);
    this.initBinIndicators();
    this.spawnMischiefProps(layout);
  }

  private initRubbishPool(): void {
    const templates: { geo: THREE.BufferGeometry; color: number }[] = [
      // Soda cans
      { geo: new THREE.CylinderGeometry(0.055, 0.055, 0.15, 6), color: 0xe63946 },
      { geo: new THREE.CylinderGeometry(0.055, 0.055, 0.15, 6), color: 0x00b4d8 },
      // Cardboard boxes
      { geo: new THREE.BoxGeometry(0.22, 0.12, 0.18), color: 0xd4a373 },
      { geo: new THREE.BoxGeometry(0.18, 0.07, 0.24), color: 0xf4a261 },
      // Banana peels
      { geo: new THREE.ConeGeometry(0.08, 0.22, 5), color: 0xffd60a },
      // Milk cartons
      { geo: new THREE.BoxGeometry(0.1, 0.22, 0.1), color: 0xf1faee },
      // Crumpled paper / green garden bits
      { geo: new THREE.IcosahedronGeometry(0.09, 0), color: 0xe9ecef },
      { geo: new THREE.IcosahedronGeometry(0.095, 0), color: 0x52b788 },
    ];

    const materials = templates.map((t) => flatMat(t.color, 0.8));
    const perTemplateCapacity = Math.ceil(RUBBISH_POOL_SIZE / templates.length);
    const assignedCounts = new Array<number>(templates.length).fill(0);

    for (let t = 0; t < templates.length; t++) {
      const im = new THREE.InstancedMesh(templates[t].geo, materials[t], perTemplateCapacity);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.visible = false;
      for (let j = 0; j < perTemplateCapacity; j++) {
        im.setMatrixAt(j, this.zeroMat4);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
      this.rubbishInstancedMeshes.push(im);
      this.rubbishActiveCounts.push(0);
      this.rubbishDirty.push(false);
    }

    for (let i = 0; i < RUBBISH_POOL_SIZE; i++) {
      const templateIdx = i % templates.length;
      const instanceIdx = assignedCounts[templateIdx]++;
      this.rubbishPool.push({
        templateIdx,
        instanceIdx,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: 1,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 16,
        resting: false,
      });
    }
  }

  private writeRubbishMatrix(p: RubbishParticle): void {
    this.tmpQuat.setFromEuler(p.rot);
    this.tmpScale.setScalar(p.scale);
    this.tmpMat4.compose(p.pos, this.tmpQuat, this.tmpScale);
    this.rubbishInstancedMeshes[p.templateIdx].setMatrixAt(p.instanceIdx, this.tmpMat4);
    this.rubbishDirty[p.templateIdx] = true;
  }

  private flushRubbishInstances(): void {
    for (let t = 0; t < this.rubbishInstancedMeshes.length; t++) {
      if (this.rubbishDirty[t]) {
        this.rubbishInstancedMeshes[t].instanceMatrix.needsUpdate = true;
        this.rubbishDirty[t] = false;
      }
      this.rubbishInstancedMeshes[t].visible = this.rubbishActiveCounts[t] > 0;
    }
  }

  private initSludgePool(): void {
    const templates: { geo: THREE.BufferGeometry; color: number; emissiveIntensity: number }[] = [
      { geo: new THREE.IcosahedronGeometry(0.098, 0), color: 0x39ff14, emissiveIntensity: 0.92 },
      { geo: new THREE.IcosahedronGeometry(0.078, 0), color: 0x84cc16, emissiveIntensity: 0.85 },
    ];

    const perTemplateCapacity = Math.ceil(SLUDGE_POOL_SIZE / templates.length);
    const assignedCounts = new Array<number>(templates.length).fill(0);

    for (let t = 0; t < templates.length; t++) {
      const mat = new THREE.MeshStandardMaterial({
        color: templates[t].color,
        emissive: templates[t].color,
        emissiveIntensity: templates[t].emissiveIntensity,
        roughness: 0.28,
        metalness: 0.08,
        flatShading: true,
      });
      const im = new THREE.InstancedMesh(templates[t].geo, mat, perTemplateCapacity);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.visible = false;
      for (let j = 0; j < perTemplateCapacity; j++) {
        im.setMatrixAt(j, this.zeroMat4);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
      this.sludgeInstancedMeshes.push(im);
      this.sludgeActiveCounts.push(0);
      this.sludgeDirty.push(false);
    }

    for (let i = 0; i < SLUDGE_POOL_SIZE; i++) {
      const templateIdx = i % templates.length;
      const instanceIdx = assignedCounts[templateIdx]++;
      this.sludgePool.push({
        templateIdx,
        instanceIdx,
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: 1,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 10,
        resting: false,
      });
    }
  }

  private writeSludgeMatrix(p: RubbishParticle): void {
    this.tmpQuat.setFromEuler(p.rot);
    this.tmpScale.setScalar(p.scale);
    this.tmpMat4.compose(p.pos, this.tmpQuat, this.tmpScale);
    this.sludgeInstancedMeshes[p.templateIdx].setMatrixAt(p.instanceIdx, this.tmpMat4);
    this.sludgeDirty[p.templateIdx] = true;
  }

  private flushSludgeInstances(): void {
    for (let t = 0; t < this.sludgeInstancedMeshes.length; t++) {
      if (this.sludgeDirty[t]) {
        this.sludgeInstancedMeshes[t].instanceMatrix.needsUpdate = true;
        this.sludgeDirty[t] = false;
      }
      this.sludgeInstancedMeshes[t].visible = this.sludgeActiveCounts[t] > 0;
    }
  }

  public spawnRadioactiveSludgeBurst(pos: THREE.Vector3, count: number, spread = 2.4): void {
    const safeCount = Math.min(count, SLUDGE_POOL_SIZE);
    for (let i = 0; i < safeCount; i++) {
      const p = this.sludgePool[this.nextSludgeIndex];
      this.nextSludgeIndex = (this.nextSludgeIndex + 1) % SLUDGE_POOL_SIZE;

      if (!p.active) {
        this.sludgeActiveCounts[p.templateIdx]++;
      }
      p.active = true;
      p.resting = false;
      p.age = 0;
      p.maxAge = 7.5 + Math.random() * 4.5;

      p.pos.set(
        pos.x + (Math.random() - 0.5) * 0.42,
        Math.max(0.24, pos.y + (Math.random() - 0.25) * 0.35),
        pos.z + (Math.random() - 0.5) * 0.42
      );
      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = (0.35 + Math.random() * 0.65) * spread;
      p.vel.set(
        Math.cos(angle) * horizSpeed,
        1.8 + Math.random() * 3.1,
        Math.sin(angle) * horizSpeed
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 11
      );
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.scale = 0.85 + Math.random() * 0.55;
      this.writeSludgeMatrix(p);
    }
    this.flushSludgeInstances();
  }

  private initBinIndicators(): void {
    const count = Math.max(1, this.bins.length);

    // 1. Glowing golden ground rings around every uncollected bin base
    const ringGeo = new THREE.RingGeometry(0.62, 0.84, 16);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.binRingInstancedMesh = new THREE.InstancedMesh(ringGeo, ringMat, count);
    this.binRingInstancedMesh.name = 'UncollectedBinRings';
    this.binRingInstancedMesh.castShadow = false;
    this.binRingInstancedMesh.receiveShadow = false;
    this.binRingInstancedMesh.frustumCulled = false;
    this.scene.add(this.binRingInstancedMesh);

    // 2. Hovering bobbing golden beacon diamonds ~2.1m above every uncollected bin
    const beaconGeo = new THREE.OctahedronGeometry(0.24, 0);
    beaconGeo.scale(0.85, 1.48, 0.85);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xffd43b,
      emissive: 0xffb703,
      emissiveIntensity: 1.5,
      flatShading: true,
    });
    this.binBeaconInstancedMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, count);
    this.binBeaconInstancedMesh.name = 'UncollectedBinBeacons';
    this.binBeaconInstancedMesh.castShadow = false;
    this.binBeaconInstancedMesh.receiveShadow = false;
    this.binBeaconInstancedMesh.frustumCulled = false;
    this.scene.add(this.binBeaconInstancedMesh);

    this.updateBinIndicators();
  }

  private updateBinIndicators(): void {
    let activeCount = 0;
    const t = this.elapsedTime;

    for (let i = 0; i < this.bins.length; i++) {
      const record = this.bins[i];
      const entity = record.entity;
      const show =
        !record.isParkedHidden && !entity.isEmptied && !entity.isInHopper && !entity.isGrabbed;

      if (!show) {
        this.binRingInstancedMesh.setMatrixAt(i, this.zeroMat4);
        this.binBeaconInstancedMesh.setMatrixAt(i, this.zeroMat4);
        continue;
      }

      activeCount++;
      const px = entity.body.position.x;
      const py = entity.body.position.y;
      const pz = entity.body.position.z;

      // Ground ring pulsing cleanly around the base
      const ringPulse = 1.0 + 0.1 * Math.sin(t * 3.8 + i * 0.7);
      this.tmpIndicatorPos.set(px, Math.max(0.06, py - 0.46), pz);
      this.tmpIndicatorScale.set(ringPulse, 1, ringPulse);
      this.tmpMat4.compose(this.tmpIndicatorPos, this.identityQuat, this.tmpIndicatorScale);
      this.binRingInstancedMesh.setMatrixAt(i, this.tmpMat4);

      // Hovering bobbing + spinning golden diamond ~2.1m above bin
      const bob = Math.sin(t * 3.3 + i * 0.9) * 0.22;
      const beaconPulse = 1.0 + 0.08 * Math.sin(t * 4.5 + i * 0.5);
      this.tmpIndicatorPos.set(px, Math.max(0.54, py) + 1.62 + bob, pz);
      this.tmpIndicatorQuat.setFromAxisAngle(this.upAxis, t * 2.1 + i * 0.5);
      this.tmpIndicatorScale.setScalar(beaconPulse);
      this.tmpMat4.compose(this.tmpIndicatorPos, this.tmpIndicatorQuat, this.tmpIndicatorScale);
      this.binBeaconInstancedMesh.setMatrixAt(i, this.tmpMat4);
    }

    this.binRingInstancedMesh.visible = activeCount > 0;
    this.binBeaconInstancedMesh.visible = activeCount > 0;
    this.binRingInstancedMesh.instanceMatrix.needsUpdate = true;
    this.binBeaconInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private attachClatterListener(body: CANNON.Body, onPlayerTouch?: () => void): void {
    let lastBodyClatter = 0;
    body.addEventListener('collide', (ev: CollideEventLike) => {
      const otherBody =
        ev.body ?? (ev.contact.bi === body ? ev.contact.bj : ev.contact.bi);
      if (otherBody && otherBody.collisionFilterGroup === COLLISION_GROUPS.TRUCK) {
        onPlayerTouch?.();
      }
      if (this.elapsedTime < 3.0) return;
      if (!this.callbacks.onClatter) return;
      const now = performance.now();
      if (now - lastBodyClatter < 220 || now - this.lastGlobalClatterTime < 85) {
        return;
      }
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (impact > 2.2) {
        lastBodyClatter = now;
        this.lastGlobalClatterTime = now;
        const intensity = Math.min(1, Math.max(0.18, impact / 11));
        this.callbacks.onClatter(intensity);
      }
    });
  }

  private spawnWheelieBins(layout: SuburbLayout): void {
    const kinds: ('bin_red' | 'bin_yellow' | 'bin_green')[] = [
      'bin_red',
      'bin_yellow',
      'bin_green',
    ];
    const labels: Record<'bin_red' | 'bin_yellow' | 'bin_green', string> = {
      bin_red: 'Red Wheelie Bin',
      bin_yellow: 'Yellow Recycling Bin',
      bin_green: 'Green Garden Bin',
    };

    const isArea51 = layout.neighborhoodId === 'area51';
    const secureBounds = isArea51 ? layout.area51?.secureZoneBounds : undefined;
    const isInsideSecureZone = (x: number, z: number): boolean =>
      Boolean(
        secureBounds &&
          x >= secureBounds.minX &&
          x <= secureBounds.maxX &&
          z >= secureBounds.minZ &&
          z <= secureBounds.maxZ
      );
    // Hangar 23 houses the Helio-Vortex Garbage Incinerator; its regular full bins fuel it clearly!
    const isInsideHangar23 = (x: number, z: number): boolean =>
      x >= -52 && x <= -20 && z >= -126 && z <= -84;

    let binIndex = 0;

    const registerWheelieBin = (
      kind: 'bin_red' | 'bin_yellow' | 'bin_green',
      spawnPos: THREE.Vector3,
      yaw: number,
      isRadioactive: boolean,
      homeHouseIndex: number,
      labelOverride?: string,
      opts?: { idOverride?: string; parkedHidden?: boolean }
    ): GrabbableEntity => {
      const currentBinIdx = binIndex++;
      const { root, lidPivot } = createWheelieBinMesh(kind, isRadioactive);
      if (isRadioactive) {
        root.userData.isRadioactiveBin = true;
      }
      const isParkedHidden = Boolean(opts?.parkedHidden);
      if (isParkedHidden) {
        root.userData.parkedHidden = true;
        root.visible = false;
      }
      root.position.copy(spawnPos);
      root.rotation.y = yaw;
      this.scene.add(root);

      const body = new CANNON.Body({
        mass: isParkedHidden ? 0 : 14,
        type: isParkedHidden ? CANNON.Body.KINEMATIC : CANNON.Body.DYNAMIC,
        material: this.propMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.31, 0.52, 0.32)),
        position: new CANNON.Vec3(spawnPos.x, spawnPos.y, spawnPos.z),
        linearDamping: 0.14,
        angularDamping: 0.22,
        allowSleep: true,
        sleepSpeedLimit: 0.15,
        sleepTimeLimit: 0.8,
        collisionFilterGroup: COLLISION_GROUPS.PROP,
        collisionFilterMask: isParkedHidden ? 0 : PROP_COLLISION_MASK,
      });
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
      if (isParkedHidden) {
        body.sleep();
      }
      this.world.addBody(body);

      const id = opts?.idOverride ?? `bin_${currentBinIdx}`;
      const entity: GrabbableEntity = {
        id,
        kind,
        label:
          labelOverride ??
          (isRadioactive ? `${labels[kind]} (Radioactive)` : labels[kind]),
        body,
        mesh: root,
        mass: 14,
        hopperFillValue: 14,
        cashValue: 25,
        menaceValue: 5,
        isBin: true,
        isEmptied: false,
        isTipped: false,
        isInHopper: false,
        isGrabbed: false,
        homeHouseIndex,
        grabOffsetY: 0.05,
      };

      const record: BinRecord = {
        entity,
        lidPivot,
        lidAngle: 0,
        shakeOpenTimer: 0,
        lastTouchedByPlayerTime: -999,
        isRadioactive,
        isParkedHidden,
      };

      this.attachClatterListener(body, () => {
        record.lastTouchedByPlayerTime = this.elapsedTime;
      });

      entity.onGrabStart = () => {
        entity.isGrabbed = true;
        record.lastTouchedByPlayerTime = this.elapsedTime;
        body.wakeUp();
      };

      entity.onGrabEnd = () => {
        entity.isGrabbed = false;
        record.lastTouchedByPlayerTime = this.elapsedTime;
        body.wakeUp();
      };

      entity.onShakeOverHopper = (hopperWorldPos: THREE.Vector3): number => {
        record.shakeOpenTimer = 0.75;
        if (entity.isEmptied) {
          if (isRadioactive) {
            this.spawnRadioactiveSludgeBurst(hopperWorldPos, 3, 1.0);
          } else {
            this.spawnRubbishBurst(hopperWorldPos, 2, 0.9);
          }
          return 0;
        }
        entity.isEmptied = true;
        const dropPos = hopperWorldPos.clone();
        dropPos.y += 0.6;
        if (isRadioactive) {
          this.spawnRadioactiveSludgeBurst(dropPos, 14, 1.5);
        } else {
          this.spawnRubbishBurst(dropPos, 12, 1.3);
        }
        this.callbacks.onRubbishSpilled?.(dropPos, 12);
        return entity.hopperFillValue;
      };

      entity.onHoppered = () => {
        entity.isInHopper = true;
        entity.isEmptied = true;
        record.shakeOpenTimer = 0.8;
      };

      this.bins.push(record);
      this.grabbables.push(entity);
      return entity;
    };

    // 1. Kerbside house / barracks wheelie bins
    // (In Sector 51, outer barracks bins are NORMAL; only bins strictly inside secureZoneBounds and outside Hangar 23 are radioactive!)
    for (const house of layout.houses) {
      // Every 4th house (0, 4, 8, 12, 16, 20) gets 2 bins; others get 1 => 28 bins across 22 houses
      const count = house.index % 4 === 0 ? 2 : 1;
      const yaw = Math.atan2(house.lotNormal.x, house.lotNormal.z);

      for (let b = 0; b < count; b++) {
        const kind = kinds[(house.index + b) % kinds.length];
        const offsetAlongStreet = count === 2 ? (b === 0 ? -0.75 : 0.75) : -0.4;

        const spawnPos = house.kerbPos
          .clone()
          .addScaledVector(house.streetTangent, offsetAlongStreet);
        const groundY = layout.getTerrainHeightAt?.(spawnPos.x, spawnPos.z) ?? 0;
        spawnPos.y = groundY + 0.54;

        const isRadioactive =
          isArea51 &&
          isInsideSecureZone(spawnPos.x, spawnPos.z) &&
          !isInsideHangar23(spawnPos.x, spawnPos.z);
        registerWheelieBin(kind, spawnPos, yaw, isRadioactive, house.index);
      }
    }

    // 2. Dedicated Facility Wheelie Bins inside Sector 51's Classified Secure Facility
    //    (Radioactive everywhere inside Secure Base EXCEPT Hangar 23's regular garbage fuel bins!)
    const facilitySpawns = isArea51 ? layout.area51?.facilityBinSpawns : undefined;
    if (facilitySpawns && facilitySpawns.length > 0) {
      for (let i = 0; i < facilitySpawns.length; i++) {
        const sp = facilitySpawns[i];
        const isHangar23FuelBin = isInsideHangar23(sp.x, sp.z);
        const isRadioactive = !isHangar23FuelBin;
        const kind: 'bin_red' | 'bin_green' | 'bin_yellow' = isHangar23FuelBin
          ? 'bin_red'
          : i % 2 === 0
            ? 'bin_green'
            : 'bin_yellow';
        const groundY = layout.getTerrainHeightAt?.(sp.x, sp.z) ?? 0;
        registerWheelieBin(
          kind,
          new THREE.Vector3(sp.x, groundY + 0.54, sp.z),
          sp.yaw,
          isRadioactive,
          -1,
          isHangar23FuelBin ? 'Red Wheelie Bin (Incinerator Fuel)' : undefined
        );
      }
    }

    // 2b. Floating Anti-Gravity Field Wheelie Bin (floated cleanly by area51.ts!)
    const antiGravBinSpawn = isArea51 ? layout.area51?.antiGravBinSpawn : undefined;
    if (antiGravBinSpawn) {
      const groundY = layout.getTerrainHeightAt?.(antiGravBinSpawn.x, antiGravBinSpawn.z) ?? 0;
      const antiGravEntity = registerWheelieBin(
        'bin_yellow',
        new THREE.Vector3(antiGravBinSpawn.x, groundY + 1.4, antiGravBinSpawn.z),
        0,
        true,
        -1,
        'Anti-Grav Wheelie Bin (Radioactive)'
      );
      antiGravEntity.mesh.userData.antiGravBin = true;
    }

    // 2c. Special Alien Containment Lab Cthulhu Tank Bin (counts in totalTownBins from shift start,
    //     parked asleep underground until wheeled out of the Alien Lab interior!)
    if (isArea51) {
      registerWheelieBin(
        'bin_green',
        new THREE.Vector3(0, -250, 0),
        0,
        true,
        -1,
        'Containment Tank Bin (Radioactive)',
        { idOverride: 'area51_cthulhu_tank_bin', parkedHidden: true }
      );
    }

    // 3. Collectible Wheelie Bins on the Alien Planet (reachable via Hangar 51 Stargate!)
    const alienBinSpawns = isArea51 ? layout.area51?.alienPlanet?.binSpawns : undefined;
    if (alienBinSpawns && alienBinSpawns.length > 0) {
      for (let i = 0; i < alienBinSpawns.length; i++) {
        const sp = alienBinSpawns[i];
        const kind = kinds[i % kinds.length];
        const groundY = layout.getTerrainHeightAt?.(sp.x, sp.z) ?? 0;
        registerWheelieBin(
          kind,
          new THREE.Vector3(sp.x, groundY + 0.54, sp.z),
          sp.yaw,
          false,
          -1,
          `Alien ${labels[kind]}`
        );
      }
    }
  }

  private addMischiefProp(opts: {
    id: string;
    kind: GrabbableKind;
    label: string;
    mesh: THREE.Group;
    pos: THREE.Vector3;
    yaw: number;
    halfExtents: [number, number, number];
    mass: number;
    hopperFillValue: number;
    menaceValue: number;
    homeHouseIndex: number;
    grabOffsetY?: number;
    startSleeping?: boolean;
  }): void {
    opts.mesh.position.copy(opts.pos);
    opts.mesh.rotation.y = opts.yaw;
    this.scene.add(opts.mesh);

    const body = new CANNON.Body({
      mass: opts.mass,
      material: this.propMaterial,
      shape: new CANNON.Box(
        new CANNON.Vec3(opts.halfExtents[0], opts.halfExtents[1], opts.halfExtents[2])
      ),
      position: new CANNON.Vec3(opts.pos.x, opts.pos.y, opts.pos.z),
      linearDamping: 0.14,
      angularDamping: 0.24,
      allowSleep: true,
      sleepSpeedLimit: 0.15,
      sleepTimeLimit: 0.6,
      collisionFilterGroup: COLLISION_GROUPS.PROP,
      collisionFilterMask: PROP_COLLISION_MASK,
    });
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), opts.yaw);
    if (opts.startSleeping) {
      body.sleep();
    }
    this.world.addBody(body);
    this.propPlayerTouchTime.set(opts.id, -999);
    this.attachClatterListener(body, () => {
      this.propPlayerTouchTime.set(opts.id, this.elapsedTime);
    });

    const markStolen = (entity: GrabbableEntity) => {
      if (this.elapsedTime < 3.0) return;
      if (!this.stolenPropIds.has(entity.id)) {
        this.stolenPropIds.add(entity.id);
        this.callbacks.onPropStolen?.(entity);
      }
    };

    const entity: GrabbableEntity = {
      id: opts.id,
      kind: opts.kind,
      label: opts.label,
      body,
      mesh: opts.mesh,
      mass: opts.mass,
      hopperFillValue: opts.hopperFillValue,
      cashValue: 0,
      menaceValue: opts.menaceValue,
      isBin: false,
      isEmptied: false,
      isTipped: false,
      isInHopper: false,
      isGrabbed: false,
      homeHouseIndex: opts.homeHouseIndex,
      grabOffsetY: opts.grabOffsetY ?? 0,
      onGrabStart: () => {
        entity.isGrabbed = true;
        this.propPlayerTouchTime.set(opts.id, this.elapsedTime);
        body.wakeUp();
        markStolen(entity);
      },
      onGrabEnd: () => {
        entity.isGrabbed = false;
        this.propPlayerTouchTime.set(opts.id, this.elapsedTime);
        body.wakeUp();
      },
      onHoppered: () => {
        entity.isInHopper = true;
        markStolen(entity);
      },
    };

    this.grabbables.push(entity);
  }

  private spawnMischiefProps(layout: SuburbLayout): void {
    const houses = layout.houses;

    // 1. 10 Garden Gnomes across front lawns
    const gnomeHouses = [0, 2, 4, 6, 8, 10, 13, 15, 18, 20];
    gnomeHouses.forEach((hIdx, idx) => {
      const h = houses[hIdx % houses.length];
      const yaw = Math.atan2(-h.lotNormal.x, -h.lotNormal.z);
      const pos = h.lawnCenter
        .clone()
        .addScaledVector(h.lotNormal, -1.8)
        .addScaledVector(h.streetTangent, idx % 2 === 0 ? -1.4 : 0.8);
      pos.y = 0.44;
      this.addMischiefProp({
        id: `gnome_${idx}`,
        kind: 'gnome',
        label: 'Garden Gnome',
        mesh: createGnomeMesh(),
        pos,
        yaw,
        halfExtents: [0.22, 0.43, 0.22],
        mass: 8,
        hopperFillValue: 8,
        menaceValue: 15,
        homeHouseIndex: h.index,
        grabOffsetY: 0.05,
        startSleeping: true,
      });
    });

    // 2. 10 Letterboxes near driveways (sleep upright until grabbed or rammed!)
    const letterboxHouses = [0, 1, 3, 5, 7, 9, 11, 14, 17, 21];
    const mailboxColors = [0xf8f9fa, 0xe63946, 0x2a9d8f, 0x457b9d, 0xf4a261, 0x6a4c93];
    letterboxHouses.forEach((hIdx, idx) => {
      const h = houses[hIdx % houses.length];
      const yaw = Math.atan2(h.lotNormal.x, h.lotNormal.z);
      const pos = h.kerbPos
        .clone()
        .addScaledVector(h.lotNormal, 1.35)
        .addScaledVector(h.streetTangent, 2.0);
      pos.y = 0.63;
      this.addMischiefProp({
        id: `letterbox_${idx}`,
        kind: 'letterbox',
        label: 'Letterbox',
        mesh: createLetterboxMesh(mailboxColors[idx % mailboxColors.length]),
        pos,
        yaw,
        halfExtents: [0.24, 0.62, 0.28],
        mass: 12,
        hopperFillValue: 10,
        menaceValue: 18,
        homeHouseIndex: h.index,
        grabOffsetY: 0.15,
        startSleeping: true,
      });
    });

    // 3. 8 Plastic Flamingos on lawns
    const flamingoHouses = [1, 3, 5, 8, 11, 14, 16, 19];
    flamingoHouses.forEach((hIdx, idx) => {
      const h = houses[hIdx % houses.length];
      const yaw = Math.atan2(-h.lotNormal.x, -h.lotNormal.z) + (idx % 2 === 0 ? 0.35 : -0.35);
      const pos = h.lawnCenter
        .clone()
        .addScaledVector(h.lotNormal, -1.2)
        .addScaledVector(h.streetTangent, -0.6);
      pos.y = 0.53;
      this.addMischiefProp({
        id: `flamingo_${idx}`,
        kind: 'flamingo',
        label: 'Plastic Flamingo',
        mesh: createFlamingoMesh(),
        pos,
        yaw,
        halfExtents: [0.22, 0.52, 0.24],
        mass: 4,
        hopperFillValue: 6,
        menaceValue: 14,
        homeHouseIndex: h.index,
        grabOffsetY: 0.1,
        startSleeping: true,
      });
    });

    // 4. 5 Lawnmowers on lawns
    const mowerHouses = [2, 6, 12, 16, 20];
    mowerHouses.forEach((hIdx, idx) => {
      const h = houses[hIdx % houses.length];
      const yaw = Math.atan2(h.streetTangent.x, h.streetTangent.z) + 0.4;
      const pos = h.lawnCenter.clone().addScaledVector(h.lotNormal, 0.6);
      pos.y = 0.36;
      this.addMischiefProp({
        id: `lawnmower_${idx}`,
        kind: 'lawnmower',
        label: 'Lawnmower',
        mesh: createLawnmowerMesh(),
        pos,
        yaw,
        halfExtents: [0.36, 0.35, 0.54],
        mass: 22,
        hopperFillValue: 15,
        menaceValue: 20,
        homeHouseIndex: h.index,
        grabOffsetY: 0.05,
        startSleeping: true,
      });
    });

    // 5. 5 Shopping Trolleys on verges & SW Corner Shops sidewalk
    const trolleySpecs: [THREE.Vector3, number, number][] = [
      [new THREE.Vector3(83.2, 0.5, 29.0), 0.3, 0],
      [new THREE.Vector3(-83.2, 0.5, -34.0), -0.4, 8],
      [new THREE.Vector3(10.0, 0.5, -83.2), 1.2, -1],
      [new THREE.Vector3(-44.0, 0.5, 25.4), 0.15, -1],
      [new THREE.Vector3(-26.0, 0.5, 25.4), -0.35, -1],
    ];
    trolleySpecs.forEach(([pos, yaw, homeIdx], idx) => {
      this.addMischiefProp({
        id: `trolley_${idx}`,
        kind: 'trolley',
        label: 'Shopping Trolley',
        mesh: createTrolleyMesh(),
        pos,
        yaw,
        halfExtents: [0.32, 0.48, 0.46],
        mass: 16,
        hopperFillValue: 14,
        menaceValue: 16,
        homeHouseIndex: homeIdx,
        grabOffsetY: 0.1,
        startSleeping: true,
      });
    });

    // 6. 10 Traffic Cones framing Tip Depot entrance, shop plaza & intersection verges
    const conePositions: [number, number][] = [
      [28.2, 83.0],
      [47.8, 83.0],
      [-18.0, 7.8],
      [-56.0, 68.4],
      [68.6, -68.6],
      [66.8, -68.6],
      [-68.6, 68.6],
      [-66.8, 68.6],
      [7.6, -7.6],
      [-7.6, 7.6],
    ];
    conePositions.forEach(([cx, cz], idx) => {
      this.addMischiefProp({
        id: `cone_${idx}`,
        kind: 'cone',
        label: 'Traffic Cone',
        mesh: createTrafficConeMesh(),
        pos: new THREE.Vector3(cx, 0.37, cz),
        yaw: idx * 0.8,
        halfExtents: [0.23, 0.36, 0.23],
        mass: 5,
        hopperFillValue: 5,
        menaceValue: 8,
        homeHouseIndex: -1,
        grabOffsetY: 0,
        startSleeping: true,
      });
    });
  }

  public getGrabbables(): GrabbableEntity[] {
    return this.grabbables;
  }

  public findBinById(id: string): GrabbableEntity | null {
    for (let i = 0; i < this.bins.length; i++) {
      if (this.bins[i].entity.id === id) {
        return this.bins[i].entity;
      }
    }
    return null;
  }

  public releaseSpecialBinAt(id: string, pos: THREE.Vector3): GrabbableEntity | null {
    let record: BinRecord | undefined;
    for (let i = 0; i < this.bins.length; i++) {
      if (this.bins[i].entity.id === id) {
        record = this.bins[i];
        break;
      }
    }
    if (!record) return null;

    const { entity } = record;
    record.isParkedHidden = false;
    entity.mesh.userData.parkedHidden = false;
    entity.mesh.visible = true;
    entity.isTipped = false;

    const { body } = entity;
    body.type = CANNON.Body.DYNAMIC;
    body.mass = entity.mass;
    body.updateMassProperties();
    body.collisionFilterGroup = COLLISION_GROUPS.PROP;
    body.collisionFilterMask = PROP_COLLISION_MASK;
    body.position.set(pos.x, pos.y, pos.z);
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.quaternion.set(0, 0, 0, 1);
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
    body.wakeUp();

    entity.mesh.position.copy(pos);
    entity.mesh.quaternion.identity();
    this.updateBinIndicators();
    return entity;
  }

  public markBinCollectedExternally(entity: GrabbableEntity): boolean {
    if (!entity.isBin || entity.isEmptied) {
      return false;
    }
    entity.isEmptied = true;
    for (let i = 0; i < this.bins.length; i++) {
      if (this.bins[i].entity === entity) {
        this.bins[i].shakeOpenTimer = 0.65;
        this.bins[i].isParkedHidden = false;
        entity.mesh.userData.parkedHidden = false;
        break;
      }
    }
    this.updateBinIndicators();
    return true;
  }

  public isEntityRadioactive(entity: GrabbableEntity): boolean {
    if (entity.kind === 'radioactive_barrel') {
      return true;
    }
    for (let i = 0; i < this.bins.length; i++) {
      if (this.bins[i].entity === entity) {
        return this.bins[i].isRadioactive;
      }
    }
    return Boolean(entity.mesh.userData?.isRadioactiveBin);
  }

  public spawnIllegalDumpPile(worldPos: THREE.Vector3, fillAmount: number): number {
    const count = Math.max(5, Math.min(18, Math.round(fillAmount * 0.22)));

    for (let i = 0; i < count; i++) {
      const variant = (this.illegalDumpPieces.length + i) % 3;
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.7;
      const radius = 0.4 + Math.random() * 2.1;
      const spawnX = worldPos.x + Math.cos(angle) * radius;
      const spawnY = Math.max(0.55, worldPos.y) + 0.25 + Math.random() * 1.15;
      const spawnZ = worldPos.z + Math.sin(angle) * radius;
      const yaw = Math.random() * Math.PI * 2;
      const pitch = (Math.random() - 0.5) * 0.5;
      const roll = (Math.random() - 0.5) * 0.5;

      const outSpeed = 1.1 + Math.random() * 2.6;
      const vx = Math.cos(angle) * outSpeed;
      const vy = 1.2 + Math.random() * 2.4;
      const vz = Math.sin(angle) * outSpeed;
      const wx = (Math.random() - 0.5) * 6.5;
      const wy = (Math.random() - 0.5) * 6.5;
      const wz = (Math.random() - 0.5) * 6.5;

      let piece: IllegalDumpPiece;
      if (this.illegalDumpPieces.length < MAX_ILLEGAL_DUMP_PIECES) {
        let mesh: THREE.Group;
        let halfExtents: [number, number, number];
        let mass: number;

        if (variant === 0) {
          mesh = createIllegalDumpBagMesh();
          halfExtents = [0.42, 0.34, 0.4];
          mass = 18 + Math.random() * 8; // 18..26
        } else if (variant === 1) {
          mesh = createIllegalDumpBoxMesh();
          halfExtents = [0.39, 0.25, 0.32];
          mass = 16 + Math.random() * 6; // 16..22
        } else {
          mesh = createIllegalDumpMoundMesh();
          halfExtents = [0.56, 0.32, 0.52];
          mass = 24 + Math.random() * 8; // 24..32
        }

        mesh.position.set(spawnX, spawnY, spawnZ);
        this.scene.add(mesh);

        const body = new CANNON.Body({
          mass,
          material: this.propMaterial,
          shape: new CANNON.Box(
            new CANNON.Vec3(halfExtents[0], halfExtents[1], halfExtents[2])
          ),
          position: new CANNON.Vec3(spawnX, spawnY, spawnZ),
          linearDamping: 0.24,
          angularDamping: 0.34,
          allowSleep: true,
          sleepSpeedLimit: 0.16,
          sleepTimeLimit: 0.9,
          collisionFilterGroup: COLLISION_GROUPS.PROP,
          collisionFilterMask: PROP_COLLISION_MASK,
        });

        let lastVehicleSlowTime = 0;
        body.addEventListener('collide', (ev: CollideEventLike) => {
          const otherBody =
            ev.body ?? (ev.contact.bi === body ? ev.contact.bj : ev.contact.bi);
          if (otherBody && otherBody.collisionFilterGroup === COLLISION_GROUPS.VEHICLE) {
            const now = performance.now();
            if (now - lastVehicleSlowTime > 160) {
              lastVehicleSlowTime = now;
              otherBody.velocity.x *= 0.86;
              otherBody.velocity.z *= 0.86;
            }
          }
        });
        this.attachClatterListener(body);

        this.world.addBody(body);
        piece = { mesh, body };
        this.illegalDumpPieces.push(piece);
      } else {
        piece = this.illegalDumpPieces[this.nextIllegalDumpRecycleIdx];
        this.nextIllegalDumpRecycleIdx =
          (this.nextIllegalDumpRecycleIdx + 1) % MAX_ILLEGAL_DUMP_PIECES;
        piece.body.wakeUp();
        piece.body.position.set(spawnX, spawnY, spawnZ);
        piece.body.force.set(0, 0, 0);
        piece.body.torque.set(0, 0, 0);
      }

      piece.body.quaternion.setFromEuler(pitch, yaw, roll);
      piece.body.velocity.set(vx, vy, vz);
      piece.body.angularVelocity.set(wx, wy, wz);
      piece.mesh.position.set(spawnX, spawnY, spawnZ);
      piece.mesh.quaternion.set(
        piece.body.quaternion.x,
        piece.body.quaternion.y,
        piece.body.quaternion.z,
        piece.body.quaternion.w
      );
    }

    this.spawnRubbishBurst(worldPos, Math.min(20, count * 2), 3.0);
    return count;
  }

  public spawnRubbishBurst(pos: THREE.Vector3, count: number, spread = 2.5): void {
    const safeCount = Math.min(count, RUBBISH_POOL_SIZE);
    for (let i = 0; i < safeCount; i++) {
      const p = this.rubbishPool[this.nextRubbishIndex];
      this.nextRubbishIndex = (this.nextRubbishIndex + 1) % RUBBISH_POOL_SIZE;

      if (!p.active) {
        this.rubbishActiveCounts[p.templateIdx]++;
      }
      p.active = true;
      p.resting = false;
      p.age = 0;
      p.maxAge = 14 + Math.random() * 6;

      p.pos.set(
        pos.x + (Math.random() - 0.5) * 0.45,
        Math.max(0.25, pos.y + (Math.random() - 0.3) * 0.35),
        pos.z + (Math.random() - 0.5) * 0.45
      );
      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = (0.35 + Math.random() * 0.65) * spread;
      p.vel.set(
        Math.cos(angle) * horizSpeed,
        1.6 + Math.random() * 2.8,
        Math.sin(angle) * horizSpeed
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );

      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.scale = 1;
      this.writeRubbishMatrix(p);
    }
    this.flushRubbishInstances();
  }

  public update(dt: number, focusPos?: THREE.Vector3, cullDist = 120): void {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsedTime += clampedDt;

    const cullDistSq = focusPos ? cullDist * cullDist : 0;
    const emptiedBinCullDistSq = focusPos ? (cullDist + 20) * (cullDist + 20) : 0;
    const fx = focusPos ? focusPos.x : 0;
    const fz = focusPos ? focusPos.z : 0;

    // 1. Sync physics bodies -> Three.js meshes for all props, bins & illegal dump obstacles
    for (let i = 0; i < this.grabbables.length; i++) {
      const entity = this.grabbables[i];
      entity.mesh.position.set(
        entity.body.position.x,
        entity.body.position.y,
        entity.body.position.z
      );
      entity.mesh.quaternion.set(
        entity.body.quaternion.x,
        entity.body.quaternion.y,
        entity.body.quaternion.z,
        entity.body.quaternion.w
      );
      if (entity.mesh.userData.parkedHidden) {
        entity.mesh.visible = false;
        continue;
      }
      if (focusPos && !entity.isInHopper) {
        if (entity.isGrabbed) {
          entity.mesh.visible = true;
        } else if (entity.isBin) {
          if (!entity.isEmptied) {
            entity.mesh.visible = true;
          } else {
            const dx = entity.body.position.x - fx;
            const dz = entity.body.position.z - fz;
            entity.mesh.visible = dx * dx + dz * dz <= emptiedBinCullDistSq;
          }
        } else {
          const dx = entity.body.position.x - fx;
          const dz = entity.body.position.z - fz;
          entity.mesh.visible = dx * dx + dz * dz <= cullDistSq;
        }
      }
    }
    for (let i = 0; i < this.illegalDumpPieces.length; i++) {
      const piece = this.illegalDumpPieces[i];
      piece.mesh.position.set(
        piece.body.position.x,
        piece.body.position.y,
        piece.body.position.z
      );
      piece.mesh.quaternion.set(
        piece.body.quaternion.x,
        piece.body.quaternion.y,
        piece.body.quaternion.z,
        piece.body.quaternion.w
      );
      if (focusPos) {
        const dx = piece.body.position.x - fx;
        const dz = piece.body.position.z - fz;
        piece.mesh.visible = dx * dx + dz * dz <= cullDistSq;
      }
    }

    // 2. Update wheelie bin lids & tipping detection
    for (let i = 0; i < this.bins.length; i++) {
      const record = this.bins[i];
      if (record.isParkedHidden) continue;
      const { entity, lidPivot } = record;

      if (record.shakeOpenTimer > 0) {
        record.shakeOpenTimer = Math.max(0, record.shakeOpenTimer - clampedDt);
      }

      this.tmpQuat.set(
        entity.body.quaternion.x,
        entity.body.quaternion.y,
        entity.body.quaternion.z,
        entity.body.quaternion.w
      );
      this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat);
      const tiltAngle = Math.acos(Math.max(-1, Math.min(1, this.tmpUp.y)));

      // Determine target lid swing angle
      let targetLidAngle = 0;
      if (record.shakeOpenTimer > 0) {
        targetLidAngle = 1.95;
      } else if (tiltAngle > TIP_ANGLE_RAD) {
        // Lid swings open as bin tilts past 64 deg or flips upside down over hopper
        const overTilt = Math.min(1, (tiltAngle - TIP_ANGLE_RAD) / (Math.PI - TIP_ANGLE_RAD));
        targetLidAngle = 0.75 + overTilt * 1.2;
      }

      const lidLerp = Math.min(1, clampedDt * 9);
      record.lidAngle += (targetLidAngle - record.lidAngle) * lidLerp;
      lidPivot.rotation.x = record.lidAngle;

      // Detect ground tip-over spill (suppressed during initial 3.0s settle grace window)
      if (
        this.elapsedTime >= 3.0 &&
        !entity.isTipped &&
        !entity.isEmptied &&
        !entity.isGrabbed &&
        !entity.isInHopper &&
        tiltAngle > TIP_ANGLE_RAD
      ) {
        entity.isTipped = true;
        this.tmpMouthPos
          .set(0, 0.52, 0)
          .applyQuaternion(this.tmpQuat)
          .add(entity.mesh.position);
        const spillCount = 10;
        if (record.isRadioactive) {
          this.spawnRadioactiveSludgeBurst(this.tmpMouthPos, spillCount + 2, 2.7);
        } else {
          this.spawnRubbishBurst(this.tmpMouthPos, spillCount, 2.7);
        }
        entity.onTipped?.();
        const causedByPlayer = this.elapsedTime - record.lastTouchedByPlayerTime < 3.5;
        this.callbacks.onBinTipped?.(entity, causedByPlayer);
        this.callbacks.onRubbishSpilled?.(this.tmpMouthPos.clone(), spillCount);
      }
    }

    // Subtle neon-green radioactive ooze pulse across all Area 51 sludge bins
    SHARED_RADIOACTIVE_OOZE_MAT.emissiveIntensity =
      0.85 + Math.sin(this.elapsedTime * 4.4) * 0.14;

    // 2b. Update glowing rings & hovering beacon diamonds for uncollected bins
    this.updateBinIndicators();

    // 3. Update lightweight pooled rubbish & radioactive sludge particles (instanced)
    const gravity = -14.5;
    for (let i = 0; i < this.rubbishPool.length; i++) {
      const p = this.rubbishPool[i];
      if (!p.active) continue;

      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.rubbishActiveCounts[p.templateIdx] = Math.max(
          0,
          this.rubbishActiveCounts[p.templateIdx] - 1
        );
        this.rubbishInstancedMeshes[p.templateIdx].setMatrixAt(p.instanceIdx, this.zeroMat4);
        this.rubbishDirty[p.templateIdx] = true;
        continue;
      }

      let moved = false;
      if (!p.resting) {
        p.vel.y += gravity * clampedDt;
        p.pos.addScaledVector(p.vel, clampedDt);

        if (p.pos.y <= 0.08) {
          p.pos.y = 0.08;
          if (Math.abs(p.vel.y) < 0.75 && p.vel.x * p.vel.x + p.vel.z * p.vel.z < 0.16) {
            p.vel.set(0, 0, 0);
            p.rotVel.set(0, 0, 0);
            p.resting = true;
          } else {
            p.vel.y = -p.vel.y * 0.34;
            p.vel.x *= 0.72;
            p.vel.z *= 0.72;
            p.rotVel.multiplyScalar(0.65);
          }
        }

        p.rot.x += p.rotVel.x * clampedDt;
        p.rot.y += p.rotVel.y * clampedDt;
        p.rot.z += p.rotVel.z * clampedDt;
        moved = true;
      }

      // Gently shrink out during final 1.2s of lifetime
      const timeLeft = p.maxAge - p.age;
      if (timeLeft < 1.2) {
        p.scale = Math.max(0.01, timeLeft / 1.2);
        moved = true;
      }

      if (moved) {
        this.writeRubbishMatrix(p);
      }
    }
    this.flushRubbishInstances();

    for (let i = 0; i < this.sludgePool.length; i++) {
      const p = this.sludgePool[i];
      if (!p.active) continue;

      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.sludgeActiveCounts[p.templateIdx] = Math.max(
          0,
          this.sludgeActiveCounts[p.templateIdx] - 1
        );
        this.sludgeInstancedMeshes[p.templateIdx].setMatrixAt(p.instanceIdx, this.zeroMat4);
        this.sludgeDirty[p.templateIdx] = true;
        continue;
      }

      let moved = false;
      if (!p.resting) {
        p.vel.y += gravity * clampedDt;
        p.pos.addScaledVector(p.vel, clampedDt);

        if (p.pos.y <= 0.08) {
          p.pos.y = 0.08;
          if (Math.abs(p.vel.y) < 0.7 && p.vel.x * p.vel.x + p.vel.z * p.vel.z < 0.14) {
            p.vel.set(0, 0, 0);
            p.rotVel.set(0, 0, 0);
            p.resting = true;
          } else {
            p.vel.y = -p.vel.y * 0.28;
            p.vel.x *= 0.65;
            p.vel.z *= 0.65;
            p.rotVel.multiplyScalar(0.6);
          }
        }

        p.rot.x += p.rotVel.x * clampedDt;
        p.rot.y += p.rotVel.y * clampedDt;
        p.rot.z += p.rotVel.z * clampedDt;
        moved = true;
      }

      const timeLeft = p.maxAge - p.age;
      if (timeLeft < 1.2) {
        p.scale = Math.max(0.01, timeLeft / 1.2);
        moved = true;
      }

      if (moved) {
        this.writeSludgeMatrix(p);
      }
    }
    this.flushSludgeInstances();
  }
}
