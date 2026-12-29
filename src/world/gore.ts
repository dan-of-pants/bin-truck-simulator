import * as THREE from 'three';

const DROPLET_POOL = 96;
const PUDDLE_POOL = 36;
const TIRE_TRACK_POOL = 140;
const SPILLED_PARTS_POOL = 10;

const PUDDLE_Y = 0.036;
const TIRE_TRACK_Y = 0.032;
const DROPLET_GRAVITY = 18.5;

let cachedTireTreadTexture: THREE.CanvasTexture | null = null;
let cachedPartsGeos: {
  headGeo: THREE.BoxGeometry;
  hairGeo: THREE.BoxGeometry;
  eyeBarGeo: THREE.BoxGeometry;
  neckStumpGeo: THREE.CylinderGeometry;
  torsoGeo: THREE.BoxGeometry;
  torsoCutGeo: THREE.BoxGeometry;
  boneGeo: THREE.CylinderGeometry;
  armGeo: THREE.BoxGeometry;
  armStumpGeo: THREE.CylinderGeometry;
  legGeo: THREE.BoxGeometry;
  shoeGeo: THREE.BoxGeometry;
  meatGeo: THREE.DodecahedronGeometry;
  splatPatchGeo: THREE.DodecahedronGeometry;
} | null = null;

function getTireTreadTexture(): THREE.CanvasTexture | null {
  if (cachedTireTreadTexture) return cachedTireTreadTexture;
  if (typeof document === 'undefined') return null;

  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    // Subtle smeared crimson base film across the tire contact patch
    const baseGrad = ctx.createLinearGradient(0, 0, w, 0);
    baseGrad.addColorStop(0.0, 'rgba(130, 8, 16, 0.0)');
    baseGrad.addColorStop(0.14, 'rgba(150, 10, 18, 0.55)');
    baseGrad.addColorStop(0.5, 'rgba(165, 12, 22, 0.65)');
    baseGrad.addColorStop(0.86, 'rgba(150, 10, 18, 0.55)');
    baseGrad.addColorStop(1.0, 'rgba(130, 8, 16, 0.0)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(4, 2, w - 8, h - 4);

    // Chunky twin-row heavy truck tread lugs
    ctx.fillStyle = 'rgba(185, 10, 20, 0.96)';
    const rows = 7;
    const rowH = h / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH + 3;
      // Left lug block
      ctx.fillRect(6, y, 21, rowH * 0.54);
      // Right lug block (staggered slightly for truck-tire look)
      ctx.fillRect(w - 27, y + rowH * 0.22, 21, rowH * 0.54);
    }

    // Soft longitudinal fade at the very front & rear edges so sequential tracks blend seamlessly
    ctx.globalCompositeOperation = 'destination-in';
    const edgeGrad = ctx.createLinearGradient(0, 0, 0, h);
    edgeGrad.addColorStop(0.0, 'rgba(255,255,255,0.15)');
    edgeGrad.addColorStop(0.15, 'rgba(255,255,255,1.0)');
    edgeGrad.addColorStop(0.85, 'rgba(255,255,255,1.0)');
    edgeGrad.addColorStop(1.0, 'rgba(255,255,255,0.15)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  cachedTireTreadTexture = tex;
  return tex;
}

function getDismemberedPartsGeometries() {
  if (cachedPartsGeos) return cachedPartsGeos;
  cachedPartsGeos = {
    headGeo: new THREE.BoxGeometry(0.24, 0.24, 0.24),
    hairGeo: new THREE.BoxGeometry(0.255, 0.09, 0.255),
    eyeBarGeo: new THREE.BoxGeometry(0.065, 0.018, 0.015),
    neckStumpGeo: new THREE.CylinderGeometry(0.075, 0.09, 0.07, 7),
    torsoGeo: new THREE.BoxGeometry(0.32, 0.26, 0.19),
    torsoCutGeo: new THREE.BoxGeometry(0.3, 0.06, 0.175),
    boneGeo: new THREE.CylinderGeometry(0.022, 0.024, 0.09, 6),
    armGeo: new THREE.BoxGeometry(0.095, 0.3, 0.095),
    armStumpGeo: new THREE.CylinderGeometry(0.052, 0.052, 0.055, 6),
    legGeo: new THREE.BoxGeometry(0.11, 0.34, 0.11),
    shoeGeo: new THREE.BoxGeometry(0.12, 0.08, 0.19),
    meatGeo: new THREE.DodecahedronGeometry(0.085, 0),
    splatPatchGeo: new THREE.DodecahedronGeometry(0.065, 0),
  };
  return cachedPartsGeos;
}

function createOrganicPuddleGeometry(): THREE.CircleGeometry {
  const geo = new THREE.CircleGeometry(0.48, 14);
  const pos = geo.getAttribute('position');
  for (let i = 1; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const angle = Math.atan2(y, x);
    // Deterministic organic blob lobes so puddles never look like rigid geometric circles
    const wobble =
      1.0 +
      Math.sin(angle * 3.0 + 0.6) * 0.16 +
      Math.cos(angle * 5.0 - 0.9) * 0.11 +
      Math.sin(angle * 2.0 + 1.8) * 0.08;
    pos.setXY(i, x * wobble, y * wobble);
  }
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function makeBloodMat(color: number, roughness = 0.18, metalness = 0.12): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

/**
 * Builds a stylized low-poly cluster of detached bloody body parts for fully compacted people.
 * All tiny chunks have castShadow = false for high performance.
 */
export function createDismemberedPartsGroup(
  shirtColor = 0x3b82f6,
  pantsColor = 0x1e3a5f,
  skinColor = 0xf2c29b
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'DismemberedBodyParts';

  const g = getDismemberedPartsGeometries();

  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.78,
    metalness: 0.02,
    flatShading: true,
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtColor,
    roughness: 0.76,
    metalness: 0.04,
    flatShading: true,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: pantsColor,
    roughness: 0.84,
    metalness: 0.03,
    flatShading: true,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x3b2a20,
    roughness: 0.88,
    metalness: 0.02,
    flatShading: true,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x141418,
    roughness: 0.4,
    metalness: 0.05,
    flatShading: true,
  });
  const boneMat = new THREE.MeshStandardMaterial({
    color: 0xf5f1e6,
    roughness: 0.5,
    metalness: 0.05,
    flatShading: true,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: 0x262930,
    roughness: 0.82,
    metalness: 0.06,
    flatShading: true,
  });
  const bloodBrightMat = makeBloodMat(0x990a14, 0.16, 0.14);
  const bloodDarkMat = makeBloodMat(0x73060d, 0.18, 0.12);

  const registerPart = (
    part: THREE.Object3D,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    phase: number
  ): void => {
    part.position.set(px, py, pz);
    part.rotation.set(rx, ry, rz);
    part.userData.gorePart = {
      basePos: new THREE.Vector3(px, py, pz),
      baseRot: new THREE.Euler(rx, ry, rz),
      phase,
    };
    part.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = false;
        child.receiveShadow = true;
      }
    });
    group.add(part);
  };

  // 1. Detached tilted head with X-eyes & crimson neck stump
  const headCluster = new THREE.Group();
  const headMesh = new THREE.Mesh(g.headGeo, skinMat);
  headCluster.add(headMesh);

  const hairMesh = new THREE.Mesh(g.hairGeo, hairMat);
  hairMesh.position.y = 0.105;
  headCluster.add(hairMesh);

  // Cartoon X-eyes on front face (+Z)
  for (const ex of [-0.055, 0.055]) {
    const bar1 = new THREE.Mesh(g.eyeBarGeo, eyeMat);
    bar1.position.set(ex, 0.025, 0.124);
    bar1.rotation.z = Math.PI / 4;
    const bar2 = new THREE.Mesh(g.eyeBarGeo, eyeMat);
    bar2.position.set(ex, 0.025, 0.124);
    bar2.rotation.z = -Math.PI / 4;
    headCluster.add(bar1, bar2);
  }

  // Glossy crimson neck stump + blood smear on cheek
  const neckStump = new THREE.Mesh(g.neckStumpGeo, bloodBrightMat);
  neckStump.position.y = -0.14;
  headCluster.add(neckStump);

  const cheekSplat = new THREE.Mesh(g.splatPatchGeo, bloodDarkMat);
  cheekSplat.scale.set(0.85, 0.65, 0.35);
  cheekSplat.position.set(0.08, -0.05, 0.11);
  headCluster.add(cheekSplat);

  registerPart(headCluster, -0.22, 0.12, 0.18, 0.42, 0.85, -0.68, 0.4);

  // 2. Severed upper torso chunk with glossy crimson cross-section & tiny white rib/bone nubs
  const torsoCluster = new THREE.Group();
  const torsoMesh = new THREE.Mesh(g.torsoGeo, shirtMat);
  torsoCluster.add(torsoMesh);

  const torsoCut = new THREE.Mesh(g.torsoCutGeo, bloodBrightMat);
  torsoCut.position.y = -0.14;
  torsoCluster.add(torsoCut);

  // Tiny white cartoon rib / spine bone nubs poking out of the severed cross-section
  for (const bx of [-0.08, 0.0, 0.08]) {
    const bone = new THREE.Mesh(g.boneGeo, boneMat);
    bone.position.set(bx, -0.18, bx === 0 ? -0.02 : 0.03);
    bone.rotation.z = bx * 2.1;
    torsoCluster.add(bone);
  }

  // Glossy blood patches splashed over shirt
  const shirtBloodA = new THREE.Mesh(g.splatPatchGeo, bloodDarkMat);
  shirtBloodA.scale.set(1.45, 0.95, 0.45);
  shirtBloodA.position.set(0.06, -0.04, 0.09);
  torsoCluster.add(shirtBloodA);

  const shirtBloodB = new THREE.Mesh(g.splatPatchGeo, bloodBrightMat);
  shirtBloodB.scale.set(1.1, 0.85, 0.4);
  shirtBloodB.position.set(-0.08, 0.03, -0.09);
  torsoCluster.add(shirtBloodB);

  registerPart(torsoCluster, 0.06, 0.13, -0.05, 1.18, -0.45, 0.32, 1.7);

  // 3. Detached arm with bloody shoulder stump
  const armCluster = new THREE.Group();
  const armMesh = new THREE.Mesh(g.armGeo, shirtMat);
  armCluster.add(armMesh);

  const forearm = new THREE.Mesh(g.armGeo, skinMat);
  forearm.scale.set(0.86, 0.52, 0.86);
  forearm.position.y = -0.16;
  armCluster.add(forearm);

  const shoulderStump = new THREE.Mesh(g.armStumpGeo, bloodBrightMat);
  shoulderStump.position.y = 0.165;
  armCluster.add(shoulderStump);

  const armBlood = new THREE.Mesh(g.splatPatchGeo, bloodDarkMat);
  armBlood.scale.set(0.95, 0.8, 0.65);
  armBlood.position.set(0.02, 0.08, 0.04);
  armCluster.add(armBlood);

  registerPart(armCluster, 0.28, 0.08, 0.16, 1.38, 0.55, 0.92, 3.1);

  // 4. Severed leg with bloody hip stump, bone nub & shoe
  const legCluster = new THREE.Group();
  const legMesh = new THREE.Mesh(g.legGeo, pantsMat);
  legCluster.add(legMesh);

  const shoeMesh = new THREE.Mesh(g.shoeGeo, shoeMat);
  shoeMesh.position.set(0, -0.19, 0.04);
  legCluster.add(shoeMesh);

  const hipStump = new THREE.Mesh(g.armStumpGeo, bloodBrightMat);
  hipStump.scale.set(1.15, 1.0, 1.15);
  hipStump.position.y = 0.185;
  legCluster.add(hipStump);

  const femurNub = new THREE.Mesh(g.boneGeo, boneMat);
  femurNub.position.y = 0.23;
  legCluster.add(femurNub);

  const legBlood = new THREE.Mesh(g.splatPatchGeo, bloodDarkMat);
  legBlood.scale.set(1.0, 1.1, 0.7);
  legBlood.position.set(-0.03, 0.1, 0.04);
  legCluster.add(legBlood);

  registerPart(legCluster, -0.24, 0.09, -0.22, -1.24, -0.95, 0.48, 4.4);

  // 5 & 6. Two bloody meat / splatter chunks scattered loosely around ~0.35m radius
  const chunkA = new THREE.Group();
  const meatA = new THREE.Mesh(g.meatGeo, bloodDarkMat);
  meatA.scale.set(1.25, 0.72, 1.05);
  chunkA.add(meatA);
  const glossA = new THREE.Mesh(g.splatPatchGeo, bloodBrightMat);
  glossA.scale.set(0.9, 0.6, 0.9);
  glossA.position.set(0.04, 0.02, 0.03);
  chunkA.add(glossA);
  registerPart(chunkA, 0.24, 0.06, -0.24, 0.35, 1.2, -0.25, 5.2);

  const chunkB = new THREE.Group();
  const meatB = new THREE.Mesh(g.meatGeo, bloodBrightMat);
  meatB.scale.set(0.95, 0.65, 1.3);
  chunkB.add(meatB);
  const ribBit = new THREE.Mesh(g.boneGeo, boneMat);
  ribBit.scale.set(0.8, 0.75, 0.8);
  ribBit.position.set(-0.02, 0.04, 0.02);
  ribBit.rotation.set(0.7, 0.2, 0.9);
  chunkB.add(ribBit);
  registerPart(chunkB, -0.02, 0.06, 0.32, -0.28, 2.1, 0.44, 2.3);

  return group;
}

interface BloodDroplet {
  mesh: THREE.Mesh;
  active: boolean;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  spawnPuddleOnLand: boolean;
  puddleScale: number;
}

interface BloodPuddle {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  targetScaleX: number;
  targetScaleZ: number;
  baseOpacity: number;
}

interface BloodTireTrack {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  baseOpacity: number;
}

interface SpilledGorePart {
  group: THREE.Group;
  active: boolean;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
}

export class GoreEffectsManager {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();

  /** STRICTLY OFF BY DEFAULT! */
  private enabled = false;

  // Shared geometries & droplet materials
  private readonly dropletGeo: THREE.DodecahedronGeometry;
  private readonly dropletMatBright: THREE.MeshStandardMaterial;
  private readonly dropletMatDark: THREE.MeshStandardMaterial;
  private readonly puddleGeo: THREE.CircleGeometry;
  private readonly tireTrackGeo: THREE.PlaneGeometry;
  private readonly tireTreadTex: THREE.CanvasTexture | null;

  // Object pools
  private readonly droplets: BloodDroplet[] = [];
  private dropletCursor = 0;

  private readonly puddles: BloodPuddle[] = [];
  private puddleCursor = 0;

  private readonly tireTracks: BloodTireTrack[] = [];
  private tireTrackCursor = 0;

  private readonly spilledParts: SpilledGorePart[] = [];
  private spilledPartsCursor = 0;

  // Reusable scratch math objects
  private readonly tmpRearDir = new THREE.Vector3();
  private readonly tmpRightDir = new THREE.Vector3();
  private readonly tmpUpDir = new THREE.Vector3();
  private readonly tmpSpawnPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'GoreEffectsRoot';
    this.root.visible = false;
    this.scene.add(this.root);

    // 1. Pooled Blood Droplets (DROPLET_POOL = 96, castShadow = false)
    this.dropletGeo = new THREE.DodecahedronGeometry(0.09, 0);
    this.dropletMatBright = makeBloodMat(0x990a14, 0.18, 0.12);
    this.dropletMatDark = makeBloodMat(0x7a060e, 0.18, 0.12);

    for (let i = 0; i < DROPLET_POOL; i++) {
      const mat = i % 2 === 0 ? this.dropletMatBright : this.dropletMatDark;
      const mesh = new THREE.Mesh(this.dropletGeo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.root.add(mesh);

      this.droplets.push({
        mesh,
        active: false,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.2,
        baseScale: 1,
        spawnPuddleOnLand: false,
        puddleScale: 0.45,
      });
    }

    // 2. Pooled Road Blood Puddles (PUDDLE_POOL = 36, y = 0.036, castShadow = false)
    this.puddleGeo = createOrganicPuddleGeometry();
    for (let i = 0; i < PUDDLE_POOL; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? 0x8a0811 : 0x6f050c,
        roughness: 0.16,
        metalness: 0.14,
        flatShading: true,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const mesh = new THREE.Mesh(this.puddleGeo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.root.add(mesh);

      this.puddles.push({
        mesh,
        mat,
        active: false,
        age: 0,
        maxAge: 32,
        targetScaleX: 1,
        targetScaleZ: 1,
        baseOpacity: 0.9,
      });
    }

    // 3. Pooled Blood-Red Tire Tracks (TIRE_TRACK_POOL = 140, y = 0.032, castShadow = false)
    this.tireTrackGeo = new THREE.PlaneGeometry(1, 1);
    this.tireTrackGeo.rotateX(-Math.PI / 2);
    this.tireTreadTex = getTireTreadTexture();

    for (let i = 0; i < TIRE_TRACK_POOL; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 3 === 0 ? 0x880710 : 0xa30b16,
        map: this.tireTreadTex,
        roughness: 0.22,
        metalness: 0.1,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
      const mesh = new THREE.Mesh(this.tireTrackGeo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.root.add(mesh);

      this.tireTracks.push({
        mesh,
        mat,
        active: false,
        age: 0,
        maxAge: 22,
        baseOpacity: 0.85,
      });
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.root.visible = enabled;

    if (!enabled) {
      // Immediately hide & deactivate ALL active blood droplets, puddles, tire tracks, and spilled gore parts!
      for (let i = 0; i < this.droplets.length; i++) {
        this.droplets[i].active = false;
        this.droplets[i].mesh.visible = false;
      }
      for (let i = 0; i < this.puddles.length; i++) {
        this.puddles[i].active = false;
        this.puddles[i].mesh.visible = false;
      }
      for (let i = 0; i < this.tireTracks.length; i++) {
        this.tireTracks[i].active = false;
        this.tireTracks[i].mesh.visible = false;
      }
      for (let i = 0; i < this.spilledParts.length; i++) {
        this.spilledParts[i].active = false;
        this.spilledParts[i].group.visible = false;
      }
    }
  }

  private activateDroplet(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    spawnPuddleOnLand: boolean,
    puddleScale = 0.45
  ): void {
    const slot = this.droplets[this.dropletCursor];
    this.dropletCursor = (this.dropletCursor + 1) % DROPLET_POOL;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = 2.1 + Math.random() * 0.9;
    slot.baseScale = scale;
    slot.spawnPuddleOnLand = spawnPuddleOnLand;
    slot.puddleScale = puddleScale;
    slot.vel.set(vx, vy, vz);
    slot.rotVel.set(
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 14
    );

    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2
    );
    slot.mesh.scale.set(scale, scale * 1.15, scale);
    slot.mesh.visible = true;
  }

  public spawnBloodBurst(
    worldPos: THREE.Vector3,
    count = 14,
    spreadSpeed = 5.5
  ): void {
    if (!this.enabled || count <= 0) return;

    const clampedCount = Math.min(count, DROPLET_POOL);
    const puddleStride = Math.max(2, Math.floor(clampedCount / 4));

    for (let i = 0; i < clampedCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = (0.3 + Math.random() * 0.7) * spreadSpeed;
      const upSpeed = 2.0 + Math.random() * (spreadSpeed * 0.72);
      const scale = 0.68 + Math.random() * 0.78;
      const shouldPuddle = i % puddleStride === 0;

      this.activateDroplet(
        worldPos.x + (Math.random() - 0.5) * 0.35,
        Math.max(0.2, worldPos.y + (Math.random() - 0.5) * 0.3),
        worldPos.z + (Math.random() - 0.5) * 0.35,
        Math.cos(angle) * horizSpeed,
        upSpeed,
        Math.sin(angle) * horizSpeed,
        scale,
        shouldPuddle,
        0.38 + Math.random() * 0.34
      );
    }
  }

  /**
   * Dramatic horror-comedy crimson blood gush scaling with compacted people count:
   * - 1 person  -> ~18 droplets arching out top & dripping down tailgate + 1–2 road splatters
   * - 2 people  -> ~36 droplets in a taller dual-jet fountain + 3 road splatters
   * - 3+ people -> up to 65 droplets in an over-the-top geyser fountain + heavy road splatters
   */
  public spawnHopperBloodGush(
    hopperWorldPos: THREE.Vector3,
    truckQuat: THREE.Quaternion,
    peopleCount: number,
    incapacitatedCount: number
  ): void {
    if (!this.enabled || peopleCount <= 0) return;

    this.tmpRearDir.set(0, 0, 1).applyQuaternion(truckQuat).normalize();
    this.tmpRightDir.set(1, 0, 0).applyQuaternion(truckQuat).normalize();
    this.tmpUpDir.set(0, 1, 0).applyQuaternion(truckQuat).normalize();

    const extraIncapBoost = Math.min(2, Math.max(0, incapacitatedCount));

    let dropletCount: number;
    let roadSplatCount: number;
    let maxUpVel: number;
    let splatScaleBase: number;

    if (peopleCount === 1) {
      dropletCount = 18 + (extraIncapBoost > 0 ? 3 : 0);
      roadSplatCount = extraIncapBoost > 0 ? 2 : 1;
      maxUpVel = 6.4;
      splatScaleBase = 0.95;
    } else if (peopleCount === 2) {
      dropletCount = 36 + extraIncapBoost * 3;
      roadSplatCount = 3;
      maxUpVel = 9.2;
      splatScaleBase = 1.25;
    } else {
      dropletCount = Math.min(65, 52 + (peopleCount - 3) * 6 + extraIncapBoost * 3);
      roadSplatCount = Math.min(6, 4 + Math.min(2, peopleCount - 3));
      maxUpVel = 12.6;
      splatScaleBase = 1.55;
    }

    for (let i = 0; i < dropletCount; i++) {
      const frac = i / Math.max(1, dropletCount);
      let vx = 0;
      let vy = 0;
      let vz = 0;
      let sx = hopperWorldPos.x;
      let sy = hopperWorldPos.y + 0.28;
      let sz = hopperWorldPos.z;
      let scale = 0.8 + Math.random() * 0.85;

      if (frac < 0.28) {
        // Rear tailgate drip & backsplash stream pouring off the back lip
        const lateral = (Math.random() - 0.5) * 1.45;
        sx += this.tmpRearDir.x * 1.45 + this.tmpRightDir.x * lateral;
        sy += 0.15 + Math.random() * 0.25;
        sz += this.tmpRearDir.z * 1.45 + this.tmpRightDir.z * lateral;

        const backPush = 1.6 + Math.random() * (peopleCount >= 3 ? 4.4 : 2.8);
        const sideSpread = (Math.random() - 0.5) * 2.2;
        vx = this.tmpRearDir.x * backPush + this.tmpRightDir.x * sideSpread;
        vy = 1.2 + Math.random() * (maxUpVel * 0.42);
        vz = this.tmpRearDir.z * backPush + this.tmpRightDir.z * sideSpread;
        scale *= 1.15;
      } else if (peopleCount === 2) {
        // Dual-jet fountain arching left & right from the open hopper top
        const jetSign = i % 2 === 0 ? -1 : 1;
        const lateralOff = jetSign * (0.35 + Math.random() * 0.25);
        const longOff = (Math.random() - 0.5) * 1.2;
        sx += this.tmpRightDir.x * lateralOff + this.tmpRearDir.x * longOff;
        sy += 0.35 + Math.random() * 0.25;
        sz += this.tmpRightDir.z * lateralOff + this.tmpRearDir.z * longOff;

        const outSide = jetSign * (1.8 + Math.random() * 2.6);
        const backArc = 0.8 + Math.random() * 3.1;
        vx = this.tmpRightDir.x * outSide + this.tmpRearDir.x * backArc;
        vy = maxUpVel * (0.58 + Math.random() * 0.42);
        vz = this.tmpRightDir.z * outSide + this.tmpRearDir.z * backArc;
      } else if (peopleCount >= 3) {
        // Over-the-top horror-comedy geyser fountain blasting high out of the hopper!
        const angle = Math.random() * Math.PI * 2;
        const isCoreGeyser = frac < 0.65;
        const spread = isCoreGeyser ? 1.4 + Math.random() * 3.2 : 3.2 + Math.random() * 3.8;
        const longOff = (Math.random() - 0.5) * 1.4;
        const latOff = (Math.random() - 0.5) * 1.0;
        sx += this.tmpRearDir.x * longOff + this.tmpRightDir.x * latOff;
        sy += 0.35 + Math.random() * 0.35;
        sz += this.tmpRearDir.z * longOff + this.tmpRightDir.z * latOff;

        vx = Math.cos(angle) * spread + this.tmpRearDir.x * (1.0 + Math.random() * 2.4);
        vy = isCoreGeyser
          ? maxUpVel * (0.72 + Math.random() * 0.36)
          : maxUpVel * (0.45 + Math.random() * 0.38);
        vz = Math.sin(angle) * spread + this.tmpRearDir.z * (1.0 + Math.random() * 2.4);
        scale *= 1.18;
      } else {
        // 1 person: punchy crimson arc spraying over the hopper rim
        const angle = Math.random() * Math.PI * 2;
        const spread = 1.2 + Math.random() * 2.6;
        sx += (Math.random() - 0.5) * 0.9;
        sy += 0.3 + Math.random() * 0.2;
        sz += (Math.random() - 0.5) * 0.9;
        vx = Math.cos(angle) * spread + this.tmpRearDir.x * 1.2;
        vy = maxUpVel * (0.55 + Math.random() * 0.45);
        vz = Math.sin(angle) * spread + this.tmpRearDir.z * 1.2;
      }

      const spawnPuddle = i % Math.max(3, Math.floor(dropletCount / 6)) === 0;
      this.activateDroplet(
        sx,
        sy,
        sz,
        vx,
        vy,
        vz,
        scale,
        spawnPuddle,
        0.42 + Math.random() * (peopleCount >= 3 ? 0.58 : 0.35)
      );
    }

    // Immediate heavy crimson road splatters right behind the tailgate
    for (let s = 0; s < roadSplatCount; s++) {
      const backDist = 1.7 + s * 0.62 + Math.random() * 0.8;
      const sideSpread = (Math.random() - 0.5) * (1.5 + peopleCount * 0.45);
      this.tmpSpawnPos.set(
        hopperWorldPos.x + this.tmpRearDir.x * backDist + this.tmpRightDir.x * sideSpread,
        PUDDLE_Y,
        hopperWorldPos.z + this.tmpRearDir.z * backDist + this.tmpRightDir.z * sideSpread
      );
      this.spawnRoadBloodSplat(
        this.tmpSpawnPos,
        splatScaleBase * (0.72 + Math.random() * 0.52)
      );
    }
  }

  public spawnRoadBloodSplat(worldPos: THREE.Vector3, scale = 1.0): void {
    if (!this.enabled) return;

    const slot = this.puddles[this.puddleCursor];
    this.puddleCursor = (this.puddleCursor + 1) % PUDDLE_POOL;

    const clampedScale = THREE.MathUtils.clamp(scale, 0.25, 3.0);
    const ovalX = clampedScale * (0.85 + Math.random() * 0.4);
    const ovalZ = clampedScale * (0.8 + Math.random() * 0.42);
    const y = worldPos.y < -0.05 ? worldPos.y + PUDDLE_Y : PUDDLE_Y;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = 28 + Math.random() * 10;
    slot.targetScaleX = ovalX;
    slot.targetScaleZ = ovalZ;
    slot.baseOpacity = 0.84 + Math.random() * 0.12;

    slot.mat.opacity = slot.baseOpacity;
    slot.mesh.position.set(worldPos.x, y, worldPos.z);
    slot.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    slot.mesh.scale.set(ovalX * 0.24, 1, ovalZ * 0.24);
    slot.mesh.visible = true;
  }

  public spawnBloodTireTrack(
    worldPos: THREE.Vector3,
    yaw: number,
    width = 0.34,
    length = 0.95,
    opacity = 0.85
  ): void {
    if (!this.enabled) return;

    const slot = this.tireTracks[this.tireTrackCursor];
    this.tireTrackCursor = (this.tireTrackCursor + 1) % TIRE_TRACK_POOL;

    const clampedOpacity = THREE.MathUtils.clamp(opacity, 0.05, 0.96);
    const y =
      Math.abs(worldPos.y) < 0.01 || worldPos.y > 0.25 ? TIRE_TRACK_Y : worldPos.y;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = 20 + Math.random() * 5;
    slot.baseOpacity = clampedOpacity;

    slot.mat.opacity = clampedOpacity;
    slot.mesh.position.set(worldPos.x, y, worldPos.z);
    slot.mesh.rotation.set(0, yaw, 0);
    slot.mesh.scale.set(width, 1, length);
    slot.mesh.visible = true;
  }

  /**
   * Optional helper to spill dismembered bloody parts onto the road when gore is enabled.
   * Immediately hidden when setEnabled(false) is called.
   */
  public spawnSpilledGoreParts(
    worldPos: THREE.Vector3,
    shirtColor?: number,
    pantsColor?: number,
    skinColor?: number
  ): void {
    if (!this.enabled) return;

    let slot: SpilledGorePart;
    if (this.spilledParts.length < SPILLED_PARTS_POOL) {
      const group = createDismemberedPartsGroup(shirtColor, pantsColor, skinColor);
      this.root.add(group);
      slot = {
        group,
        active: true,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 26,
      };
      this.spilledParts.push(slot);
    } else {
      slot = this.spilledParts[this.spilledPartsCursor];
      this.spilledPartsCursor = (this.spilledPartsCursor + 1) % SPILLED_PARTS_POOL;
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 26;
    }

    slot.group.position.copy(worldPos);
    slot.group.rotation.set(0, Math.random() * Math.PI * 2, 0);
    slot.group.scale.setScalar(1);
    slot.group.visible = true;
    slot.vel.set((Math.random() - 0.5) * 4.2, 2.6 + Math.random() * 2.2, (Math.random() - 0.5) * 4.2);
    slot.rotVel.set((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 4);
  }

  public update(dt: number): void {
    if (!this.enabled) return;
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);

    // 1. Advance active blood droplets under gravity & splatter on y <= 0.05
    for (let i = 0; i < this.droplets.length; i++) {
      const d = this.droplets[i];
      if (!d.active) continue;

      d.age += safeDt;
      if (d.age >= d.maxAge) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }

      d.vel.y -= DROPLET_GRAVITY * safeDt;
      d.mesh.position.addScaledVector(d.vel, safeDt);
      d.mesh.rotation.x += d.rotVel.x * safeDt;
      d.mesh.rotation.y += d.rotVel.y * safeDt;
      d.mesh.rotation.z += d.rotVel.z * safeDt;

      // Subtle motion stretch along vertical travel
      const stretch = 1.0 + Math.min(0.65, Math.abs(d.vel.y) * 0.045);
      d.mesh.scale.set(d.baseScale, d.baseScale * stretch, d.baseScale);

      if (d.mesh.position.y <= 0.05) {
        if (d.spawnPuddleOnLand) {
          this.spawnRoadBloodSplat(d.mesh.position, d.puddleScale);
        }
        d.active = false;
        d.mesh.visible = false;
      }
    }

    // 2. Expand & fade pooled road blood puddles
    for (let i = 0; i < this.puddles.length; i++) {
      const p = this.puddles[i];
      if (!p.active) continue;

      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      // Smooth juicy impact expansion during the first 0.26 seconds
      if (p.age < 0.28) {
        const expandT = Math.min(1, p.age / 0.26);
        const eased = 1 - (1 - expandT) * (1 - expandT);
        const factor = 0.24 + 0.76 * eased;
        p.mesh.scale.set(p.targetScaleX * factor, 1, p.targetScaleZ * factor);
      }

      const timeLeft = p.maxAge - p.age;
      if (timeLeft < 4.5) {
        p.mat.opacity = p.baseOpacity * Math.max(0, timeLeft / 4.5);
      }
    }

    // 3. Fade out old blood-red tire tracks cleanly
    for (let i = 0; i < this.tireTracks.length; i++) {
      const t = this.tireTracks[i];
      if (!t.active) continue;

      t.age += safeDt;
      if (t.age >= t.maxAge) {
        t.active = false;
        t.mesh.visible = false;
        continue;
      }

      const timeLeft = t.maxAge - t.age;
      if (timeLeft < 5.0) {
        t.mat.opacity = t.baseOpacity * Math.max(0, timeLeft / 5.0);
      }
    }

    // 4. Advance any spilled gore parts
    for (let i = 0; i < this.spilledParts.length; i++) {
      const s = this.spilledParts[i];
      if (!s.active) continue;

      s.age += safeDt;
      if (s.age >= s.maxAge) {
        s.active = false;
        s.group.visible = false;
        continue;
      }

      if (s.group.position.y > 0.08 || s.vel.y > 0) {
        s.vel.y -= DROPLET_GRAVITY * safeDt;
        s.group.position.addScaledVector(s.vel, safeDt);
        s.group.rotation.x += s.rotVel.x * safeDt;
        s.group.rotation.y += s.rotVel.y * safeDt;
        s.group.rotation.z += s.rotVel.z * safeDt;

        if (s.group.position.y <= 0.08) {
          s.group.position.y = 0.08;
          s.vel.multiplyScalar(0.25);
          s.vel.y = 0;
          s.rotVel.multiplyScalar(0.2);
          s.group.rotation.x = 0;
          s.group.rotation.z = 0;
          this.spawnRoadBloodSplat(s.group.position, 0.95);
        }
      }

      const timeLeft = s.maxAge - s.age;
      if (timeLeft < 2.5) {
        s.group.scale.setScalar(Math.max(0.02, timeLeft / 2.5));
      }
    }
  }

  public clear(): void {
    const wasEnabled = this.enabled;
    this.setEnabled(false);
    this.enabled = wasEnabled;
    this.root.visible = wasEnabled;
  }

  public dispose(): void {
    this.scene.remove(this.root);
    this.dropletGeo.dispose();
    this.dropletMatBright.dispose();
    this.dropletMatDark.dispose();
    this.puddleGeo.dispose();
    for (let i = 0; i < this.puddles.length; i++) {
      this.puddles[i].mat.dispose();
    }
    this.tireTrackGeo.dispose();
    for (let i = 0; i < this.tireTracks.length; i++) {
      this.tireTracks[i].mat.dispose();
    }
  }
}
